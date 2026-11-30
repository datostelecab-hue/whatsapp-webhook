// ============================================================
// LAS MULTAS — el SQL (ítems 10 y 11, db/313)
// ============================================================
'use strict';

const db = require('../../services/db');
const pruebas = require('../../services/repo/fichaDePruebas');

const q = (cli, sql, p) => (cli ? cli.query(sql, p) : db.consulta(sql, p));
const fecha = c => `to_char(${c}, 'YYYY-MM-DD')`;
const madrid = c => `to_char(${c} AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD HH24:MI')`;
const nombreDe = a => `btrim(COALESCE(${a}.apellidos || ', ', '') || ${a}.nombre)`;
const usuarioDe = a => `NULLIF(btrim(COALESCE(${a}.nombre, '') || ' ' || COALESCE(${a}.apellidos, '')), '')`;

async function hayTabla() {
  const r = await db.consulta(`SELECT to_regclass('public.multa') IS NOT NULL AS hay`);
  return r.rows[0].hay;
}

const SELECT = `
  SELECT m.id::text AS id, m.organismo, m.expediente, m.matricula, m.vehiculo_id::text AS vehiculo_id,
         m.infraccion_at, ${madrid('m.infraccion_at')} AS infraccion,
         m.importe::float AS importe, ${fecha('m.limite')} AS limite, m.hecho,
         m.urgente, m.responder_antes, ${madrid('m.responder_antes')} AS responder,
         ${fecha('m.identificar_antes')} AS identificar_antes, ${fecha('m.avisar_desde')} AS avisar_desde,
         ${madrid('m.avisada_at')} AS avisada,
         m.sugerencia, m.dudosa, m.estado,
         m.conductor_id::text AS conductor_id, ${nombreDe('c')} AS conductor, c.legajo,
         m.resultado, m.evidencia, ${madrid('m.atribuida_at')} AS atribuida, ${usuarioDe('ua')} AS atribuida_por_nombre,
         ${madrid('m.escalada_at')} AS escalada, ${usuarioDe('ue')} AS escalada_por_nombre, m.escalada_motivo,
         ${madrid('m.gestionada_at')} AS gestionada, m.en_plazo,
         ${madrid('m.anulada_at')} AS anulada, ${usuarioDe('un')} AS anulada_por_nombre, m.anulada_motivo,
         ${madrid('m.creado_at')} AS creado, ${usuarioDe('us')} AS subida_por_nombre
    FROM multa m
    LEFT JOIN conductor c ON c.id = m.conductor_id
    LEFT JOIN usuario ua ON ua.id = m.atribuida_por
    LEFT JOIN usuario ue ON ue.id = m.escalada_por
    LEFT JOIN usuario un ON un.id = m.anulada_por
    LEFT JOIN usuario us ON us.id = m.subida_por`;

/** El listado: ordenado por fecha límite (lo que vence antes, arriba). */
async function lista() {
  const r = await db.consulta(`${SELECT} ORDER BY (m.estado IN ('pendiente', 'escalada')) DESC, m.limite, m.id`);
  return r.rows;
}

async function porId(id, cli) {
  const r = await q(cli, `${SELECT} WHERE m.id = $1`, [String(id)]);
  return r.rows[0] || null;
}

/** La misma denuncia ya subida (y sin anular). */
async function yaExiste(cli, organismo, expediente) {
  const r = await q(cli,
    `SELECT id::text AS id FROM multa
      WHERE lower(btrim(organismo)) = lower(btrim($1)) AND upper(btrim(expediente)) = upper(btrim($2)) AND estado <> 'anulada'`,
    [organismo, expediente]);
  return r.rows[0] ? r.rows[0].id : null;
}

/** El coche por su matrícula (también uno dado de baja: la multa puede ser de antes). */
async function vehiculoDe(matricula) {
  const r = await db.consulta(
    `SELECT id::text AS id, matricula, baja_at IS NOT NULL AS de_baja FROM vehiculo
      WHERE matricula_norm = upper(regexp_replace($1, '[^A-Za-z0-9]', '', 'g'))
      ORDER BY baja_at NULLS FIRST, id DESC LIMIT 1`, [matricula]);
  return r.rows[0] || null;
}

async function insertar(cli, x) {
  const r = await q(cli,
    `INSERT INTO multa (organismo, expediente, matricula, vehiculo_id, infraccion_at, importe, limite, hecho,
                        urgente, responder_antes, identificar_antes, avisar_desde, sugerencia, dudosa, subida_por)
     VALUES ($1, $2, $3, $4, $5::timestamptz, $6, $7::date, $8, $9, $10::timestamptz, $11::date, $12::date, $13::jsonb, $14, $15)
     RETURNING id::text AS id`,
    [x.organismo, x.expediente, x.matricula, x.vehiculoId || null, x.infraccionAt, x.importe, x.limite, x.hecho || null,
     !!x.urgente, x.responderAntes || null, x.identificarAntes, x.avisarDesde || null,
     x.sugerencia ? JSON.stringify(x.sugerencia) : null, x.sugerencia ? !!x.sugerencia.dudosa : null, x.subidaPor || null]);
  return r.rows[0].id;
}

const CAMPOS = new Set(['estado', 'conductor_id', 'resultado', 'evidencia', 'atribuida_at', 'atribuida_por', 'escalada_at', 'escalada_por',
  'escalada_motivo', 'gestionada_at', 'en_plazo', 'anulada_at', 'anulada_por', 'anulada_motivo', 'sugerencia', 'dudosa', 'avisada_at']);
/** Cambia lo que se diga (`now` = ahora). */
async function cambiar(cli, id, cambios) {
  const claves = Object.keys(cambios).filter(k => CAMPOS.has(k));
  if (!claves.length) return;
  const valores = [];
  const sets = claves.map(k => {
    if (cambios[k] === 'now') return `${k} = now()`;
    valores.push(k === 'sugerencia' && cambios[k] != null ? JSON.stringify(cambios[k]) : cambios[k]);
    return `${k} = $${valores.length + 1}${k === 'sugerencia' ? '::jsonb' : ''}`;
  });
  await q(cli, `UPDATE multa SET ${sets.join(', ')} WHERE id = $1`, [String(id), ...valores]);
}

/** Las que toca avisar hoy: sin resolver, con su día de aviso llegado y sin avisar. */
async function porAvisar(hoy) {
  const r = await db.consulta(
    `SELECT id::text AS id, organismo, expediente, matricula, ${fecha('limite')} AS limite, ${fecha('identificar_antes')} AS identificar_antes
       FROM multa WHERE estado = 'pendiente' AND avisada_at IS NULL AND avisar_desde IS NOT NULL AND avisar_desde <= $1::date
      ORDER BY limite`, [hoy]);
  return r.rows;
}

/** Para elegir a quién: quien está de alta y quien se fue en el último año. */
async function personas() {
  const r = await db.consulta(
    `SELECT c.id::text AS id, ${nombreDe('c')} AS nombre, c.empleo_vigente AS alta
       FROM conductor c
      WHERE NOT c.es_centinela${await pruebas.fuera('c')} AND (c.empleo_vigente OR EXISTS (
              SELECT 1 FROM conductor_periodo_empleo e WHERE e.conductor_id = c.id AND e.baja >= CURRENT_DATE - 365))
      ORDER BY 2`);
  return r.rows;
}

/** El historial de una persona (ítem 9): sus multas atribuidas, por fecha. */
async function deConductor(conductorId) {
  if (!await hayTabla()) return { lista: [], numero: 0, importe: 0 };
  const r = await db.consulta(
    `SELECT id::text AS id, organismo, expediente, matricula, ${madrid('infraccion_at')} AS infraccion,
            importe::float AS importe, resultado
       FROM multa WHERE conductor_id = $1 AND estado = 'atribuida'
      ORDER BY infraccion_at DESC, id DESC`, [String(conductorId)]);
  return { lista: r.rows.slice(0, 20), numero: r.rows.length, importe: Math.round(r.rows.reduce((s, x) => s + x.importe, 0) * 100) / 100 };
}

/** Las demás multas de esa persona (para la ficha de una multa). */
async function otrasDe(conductorId, sinId) {
  const r = await db.consulta(
    `SELECT id::text AS id, organismo, expediente, ${madrid('infraccion_at')} AS infraccion, importe::float AS importe
       FROM multa WHERE conductor_id = $1 AND estado = 'atribuida' AND id <> $2
      ORDER BY infraccion_at DESC LIMIT 20`, [String(conductorId), String(sinId)]);
  return r.rows;
}

/** El número del menú. */
async function cuantos() {
  const r = await db.consulta(
    `SELECT count(*) FILTER (WHERE estado = 'pendiente')::int AS pendientes,
            count(*) FILTER (WHERE estado = 'pendiente' AND urgente)::int AS urgentes,
            count(*) FILTER (WHERE estado = 'escalada')::int AS escaladas
       FROM multa`);
  return r.rows[0];
}

module.exports = { hayTabla, lista, porId, yaExiste, vehiculoDe, insertar, cambiar, porAvisar, personas, deConductor, otrasDe, cuantos };
