// ============================================================
// LOS COMUNICADOS A LA PLANTILLA — el SQL (módulos 6 y 9, db/305)
// ============================================================
// Lo de los fijos (db/336) se pregunta antes: el código llega antes que su
// migración, y hasta entonces los comunicados van como siempre.
'use strict';

const db = require('../../services/db');
const columnas = require('../../services/repo/columnas');
const pruebas = require('../../services/repo/fichaDePruebas');

const q = (cli, sql, p) => (cli ? cli.query(sql, p) : db.consulta(sql, p));
const nombre = a => `btrim(COALESCE(${a}.apellidos || ', ', '') || ${a}.nombre)`;
const hora = c => `to_char(${c} AT TIME ZONE 'Europe/Madrid', 'DD/MM/YYYY HH24:MI')`;

async function hayTabla(cli = null) {
  return (await q(cli, `SELECT to_regclass('public.comunicado') IS NOT NULL AS hay`)).rows[0].hay;
}

/** ¿Está ya db/336 (fijos unos días, a los nuevos y el vídeo)? Se mira la última columna que crea. */
const hayFijos = () => columnas.hay('comunicado_destinatario', 'video_at');

// El vídeo que se pone en el portal es un MP4: es lo que abren todos los móviles.
const VIDEO = 'video/mp4';
const DE_ESTE = `a.dueno_tipo = 'comunicado' AND a.dueno_id = m.id::text AND a.anulado_at IS NULL`;
const LLEVA_VIDEO = `EXISTS (SELECT 1 FROM adjunto a WHERE ${DE_ESTE} AND a.mime = '${VIDEO}')`;

const fila = fijos => `
  SELECT m.id::text AS id, m.titulo, m.cuerpo, m.alcance, m.personas::text[] AS personas, m.estado, m.nota,
         ${hora('m.creado_at')} AS creado, uc.nombre AS creado_por_nombre, m.creado_por,
         ${hora('m.pedido_at')} AS pedido, ${hora('m.aprobado_at')} AS aprobado, ua.nombre AS aprobado_por_nombre,
         ${hora('m.anulado_at')} AS anulado,
         to_char(m.aprobado_at AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD') AS enviado_dia,
         COALESCE(d.total, 0) AS total, COALESCE(d.leidos, 0) AS leidos, COALESCE(d.sin_correo, 0) AS sin_correo,
         COALESCE(d.correo_fallido, 0) AS correo_fallido, COALESCE(d.nuevos, 0) AS nuevos,
         ${fijos ? 'm.dias_fijo, m.a_nuevos' : 'NULL::smallint AS dias_fijo, false AS a_nuevos'}, ${LLEVA_VIDEO} AS lleva_video
    FROM comunicado m
    LEFT JOIN usuario uc ON uc.id = m.creado_por
    LEFT JOIN usuario ua ON ua.id = m.aprobado_por
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS total, count(*) FILTER (WHERE x.leido_at IS NOT NULL)::int AS leidos,
             count(*) FILTER (WHERE x.email IS NULL${fijos ? ' AND x.nuevo_at IS NULL' : ''})::int AS sin_correo,
             ${fijos ? 'count(x.nuevo_at)::int' : '0'} AS nuevos,
             count(*) FILTER (WHERE x.correo_error IS NOT NULL)::int AS correo_fallido
        FROM comunicado_destinatario x WHERE x.comunicado_id = m.id) d ON true`;

async function lista() {
  return (await db.consulta(`${fila(await hayFijos())} WHERE m.estado <> 'anulado' OR m.anulado_at > now() - interval '30 days' ORDER BY m.creado_at DESC`)).rows;
}

async function porId(cli, id) {
  return (await q(cli, `${fila(await hayFijos())} WHERE m.id = $1`, [id])).rows[0] || null;
}

async function insertar(cli, x) {
  const vals = [x.titulo, x.cuerpo, x.alcance, x.personas, x.creadoPor];
  const fijos = await hayFijos();
  if (fijos) vals.push(x.dias_fijo || null, !!x.a_nuevos);
  return (await q(cli,
    `INSERT INTO comunicado (titulo, cuerpo, alcance, personas, creado_por${fijos ? ', dias_fijo, a_nuevos' : ''})
     VALUES ($1, $2, $3, $4, $5${fijos ? ', $6, $7' : ''}) RETURNING id::text AS id`, vals)).rows[0].id;
}

async function cambiar(cli, id, cambios) {
  const vals = [id];
  const sets = Object.entries(cambios).map(([k, v]) => {
    if (!/^[a-z_]+$/.test(k)) throw new Error(`Columna no válida: ${k}`);
    if (v === 'now') return `${k} = now()`;
    vals.push(v);
    return `${k} = $${vals.length}`;
  });
  return (await q(cli, `UPDATE comunicado SET ${sets.join(', ')}, actualizado_at = now() WHERE id = $1`, vals)).rowCount > 0;
}

/** A quién va: la plantilla de alta (sin la ficha de pruebas), filtrada por el alcance. */
async function destinatariosDe(cli, { alcance, personas }) {
  const filtro = {
    todos: '',
    propia: `AND EXISTS (SELECT 1 FROM conductor_periodo_empleo p WHERE p.conductor_id = c.id AND p.baja IS NULL AND p.tipo = 'propia')`,
    ett: `AND EXISTS (SELECT 1 FROM conductor_periodo_empleo p WHERE p.conductor_id = c.id AND p.baja IS NULL AND p.tipo = 'ett')`,
    personas: 'AND c.id = ANY($1::bigint[])',
  }[alcance];
  if (filtro == null) throw new Error(`Alcance no válido: ${alcance}`);
  const r = await q(cli,
    `SELECT c.id::text AS id, ${nombre('c')} AS nombre, NULLIF(btrim(c.email), '') AS email
       FROM conductor c
      WHERE NOT c.es_centinela AND c.empleo_vigente${await pruebas.fuera('c')} ${filtro}
      ORDER BY 2`, alcance === 'personas' ? [personas || []] : []);
  return r.rows;
}

async function guardarDestinatarios(cli, id, filas) {
  if (!filas.length) return 0;
  const r = await q(cli,
    `INSERT INTO comunicado_destinatario (comunicado_id, conductor_id, email)
     SELECT $1, x.id, x.email FROM json_to_recordset($2::json) AS x(id bigint, email text)
     ON CONFLICT (comunicado_id, conductor_id) DO NOTHING`, [id, JSON.stringify(filas.map(f => ({ id: Number(f.id), email: f.email })))]);
  return r.rowCount;
}

/**
 * A QUIEN ENTRÓ DESPUÉS (db/336): los comunicados ya mandados que son también
 * para los nuevos (`a_nuevos`) y todavía no tiene. Se le suman al abrir su
 * portal, sin correo. Con las reglas de `destinatariosDe` y su mismo alcance.
 */
async function sumarNuevos(conductorId) {
  if (!await hayFijos()) return 0;
  return (await db.consulta(
    `INSERT INTO comunicado_destinatario (comunicado_id, conductor_id, nuevo_at)
     SELECT m.id, c.id, now()
       FROM comunicado m
       JOIN conductor c ON c.id = $1 AND NOT c.es_centinela AND c.empleo_vigente${await pruebas.fuera('c')}
      WHERE m.estado = 'enviado' AND m.a_nuevos
        AND (m.alcance = 'todos' OR (m.alcance IN ('propia', 'ett') AND EXISTS (
              SELECT 1 FROM conductor_periodo_empleo p WHERE p.conductor_id = c.id AND p.baja IS NULL AND p.tipo::text = m.alcance)))
        AND NOT EXISTS (SELECT 1 FROM comunicado_destinatario d WHERE d.comunicado_id = m.id AND d.conductor_id = c.id)
     ON CONFLICT (comunicado_id, conductor_id) DO NOTHING`, [conductorId])).rowCount;
}

/** Cómo va cada persona de un comunicado. */
async function destinatarios(id) {
  const fijos = await hayFijos();
  return (await db.consulta(
    `SELECT d.conductor_id::text AS conductor_id, ${nombre('c')} AS nombre, c.legajo, d.email,
            ${hora('d.correo_at')} AS correo, d.correo_error, d.recordatorios, ${hora('d.recordado_at')} AS recordado,
            ${hora('d.visto_at')} AS visto, ${hora('d.leido_at')} AS leido, (d.leido_at IS NOT NULL) AS ha_leido,
            ${hora('d.pdf_at')} AS pdf,
            ${fijos ? `${hora('d.video_at')} AS video, ${hora('d.nuevo_at')} AS nuevo` : 'NULL::text AS video, NULL::text AS nuevo'}
       FROM comunicado_destinatario d JOIN conductor c ON c.id = d.conductor_id
      WHERE d.comunicado_id = $1
      ORDER BY (d.leido_at IS NOT NULL), 2`, [id])).rows;
}

/** Los correos por mandar de un comunicado (los que tienen email y aún no salieron). */
async function correosPorMandar(id) {
  return (await db.consulta(
    `SELECT d.id::text AS id, d.conductor_id::text AS conductor_id, d.email, c.nombre AS pila
       FROM comunicado_destinatario d JOIN conductor c ON c.id = d.conductor_id
      WHERE d.comunicado_id = $1 AND d.email IS NOT NULL AND d.correo_at IS NULL AND d.correo_error IS NULL`, [id])).rows;
}

async function apuntarCorreo(destId, { error = null, recordatorio = false } = {}) {
  if (recordatorio) {
    await db.consulta(`UPDATE comunicado_destinatario SET recordatorios = recordatorios + 1, recordado_at = now() WHERE id = $1`, [destId]);
  } else {
    await db.consulta(`UPDATE comunicado_destinatario SET correo_at = CASE WHEN $2::text IS NULL THEN now() END, correo_error = $2 WHERE id = $1`, [destId, error]);
  }
}

/** Los que no lo han leído y tienen correo, de los comunicados enviados: candidatos a recordatorio. */
async function sinLeer(cli) {
  return (await q(cli,
    `SELECT d.id::text AS id, d.comunicado_id::text AS comunicado_id, m.titulo, d.email, c.nombre AS pila, d.recordatorios,
            to_char(COALESCE(d.recordado_at, d.correo_at, m.aprobado_at) AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD') AS ultimo
       FROM comunicado_destinatario d
       JOIN comunicado m ON m.id = d.comunicado_id AND m.estado = 'enviado'
       JOIN conductor c ON c.id = d.conductor_id AND c.empleo_vigente
      WHERE d.leido_at IS NULL AND d.email IS NOT NULL AND d.correo_at IS NOT NULL`)).rows;
}

// ── Lo del portal ──────────────────────────────────────────────────────────
/**
 * Los suyos. `en_inicio`: si toca enseñarlo en su inicio. Uno de siempre, hasta
 * que lo lee; uno FIJO (db/336), sus días desde la primera vez que lo tuvo ahí,
 * lo confirme o no. `portada`: la foto que acompaña al vídeo.
 */
async function deConductor(conductorId) {
  const fijos = await hayFijos();
  return (await db.consulta(
    `SELECT m.id::text AS id, m.titulo, to_char(m.aprobado_at AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD') AS dia,
            (d.leido_at IS NOT NULL) AS leido, ${hora('d.leido_at')} AS leido_en, d.id::text AS dest_id,
            ${fijos ? 'm.dias_fijo IS NOT NULL' : 'false'} AS fijo,
            ${fijos ? `CASE WHEN m.dias_fijo IS NULL THEN d.leido_at IS NULL
                 ELSE d.mostrado_at IS NULL OR d.mostrado_at > now() - make_interval(days => m.dias_fijo) END` : 'd.leido_at IS NULL'} AS en_inicio,
            ${LLEVA_VIDEO} AS lleva_video,
            (SELECT a.id::text FROM adjunto a WHERE ${DE_ESTE} AND a.mime LIKE 'image/%' ORDER BY a.creado_at, a.id LIMIT 1) AS portada
       FROM comunicado_destinatario d JOIN comunicado m ON m.id = d.comunicado_id AND m.estado = 'enviado'
      WHERE d.conductor_id = $1
      ORDER BY (d.leido_at IS NOT NULL), m.aprobado_at DESC LIMIT 50`, [conductorId])).rows;
}

async function unoDeConductor(conductorId, id) {
  return (await db.consulta(
    `SELECT m.id::text AS id, m.titulo, m.cuerpo, to_char(m.aprobado_at AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD') AS dia,
            (d.leido_at IS NOT NULL) AS leido, ${hora('d.leido_at')} AS leido_en, d.id::text AS dest_id
       FROM comunicado_destinatario d JOIN comunicado m ON m.id = d.comunicado_id AND m.estado = 'enviado'
      WHERE d.conductor_id = $1 AND m.id = $2`, [conductorId, id])).rows[0] || null;
}

/** Lo tiene en su inicio: la primera vez cuenta sus días si es fijo (db/336). */
async function mostrado(destIds) {
  if (!destIds.length || !await hayFijos()) return;
  await db.consulta(`UPDATE comunicado_destinatario SET mostrado_at = now() WHERE id = ANY($1::bigint[]) AND mostrado_at IS NULL`, [destIds]);
}

/** Puso el vídeo (la primera vez es la que queda). → si es la primera */
async function videoPuesto(destId) {
  if (!await hayFijos()) return false;
  return (await db.consulta(
    `UPDATE comunicado_destinatario SET video_at = now(), visto_at = COALESCE(visto_at, now()) WHERE id = $1 AND video_at IS NULL`, [destId])).rowCount > 0;
}

/** Abrió el PDF en el portal (la primera vez es la que queda). */
async function pdfAbierto(destId) {
  return (await db.consulta(
    `UPDATE comunicado_destinatario SET pdf_at = now(), visto_at = COALESCE(visto_at, now()) WHERE id = $1 AND pdf_at IS NULL`, [destId])).rowCount > 0;
}

/** Quién no lo ha leído todavía (para el SMS certificado). → [conductorId] */
async function sinLeerDe(id) {
  return (await db.consulta(
    `SELECT conductor_id::text AS id FROM comunicado_destinatario WHERE comunicado_id = $1 AND leido_at IS NULL ORDER BY conductor_id`, [id]))
    .rows.map(x => x.id);
}

async function visto(destId) {
  await db.consulta(`UPDATE comunicado_destinatario SET visto_at = COALESCE(visto_at, now()) WHERE id = $1`, [destId]);
}

async function leido(destId, { ip, agente }) {
  return (await db.consulta(
    `UPDATE comunicado_destinatario SET leido_at = now(), visto_at = COALESCE(visto_at, now()), leido_ip = $2, leido_agente = $3
      WHERE id = $1 AND leido_at IS NULL`, [destId, ip || null, agente || null])).rowCount > 0;
}

/** Para el expediente: los comunicados que se le mandaron y si los leyó. */
async function expediente(conductorId) {
  return (await db.consulta(
    `SELECT m.id::text AS id, m.titulo, to_char(m.aprobado_at AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD') AS dia,
            to_char(d.leido_at AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD') AS leido
       FROM comunicado_destinatario d JOIN comunicado m ON m.id = d.comunicado_id AND m.estado = 'enviado'
      WHERE d.conductor_id = $1 ORDER BY m.aprobado_at DESC LIMIT 20`, [conductorId])).rows;
}

async function conLlave(cli, clave) {
  return (await q(cli,
    `SELECT p.usuario_id AS id FROM usuario_permiso p JOIN usuario u ON u.id = p.usuario_id
      WHERE p.clave = $1 AND u.estado = 'activo' ORDER BY p.usuario_id`, [clave])).rows.map(x => Number(x.id));
}

module.exports = {
  hayTabla, lista, porId, insertar, cambiar, destinatariosDe, guardarDestinatarios, destinatarios, correosPorMandar, apuntarCorreo,
  sinLeer, deConductor, unoDeConductor, visto, leido, expediente, conLlave, pdfAbierto, sinLeerDe,
  hayFijos, sumarNuevos, mostrado, videoPuesto, VIDEO,
};
