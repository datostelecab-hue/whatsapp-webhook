// ============================================================
// ¿QUIÉN TENÍA EL COCHE? — el SQL (Administración, 02/12/2026)
// ============================================================
// Una consulta por fuente, todas sobre la matrícula NORMALIZADA (mayúsculas,
// sin espacios ni guiones) y con las horas en segundos UTC (`*_ts`): el
// servicio las pone en hora de Madrid y las ordena juntas. Solo lectura.
//
// Las fuentes: los tramos de BOLT (`fv_tramo`), el cuadrante (`f_cobertura`),
// los turnos del bot (`fichaje_turno`), las puertas (`puerta_comando`), las
// órdenes de motor (`fichaje_orden_motor`), los trayectos guardados de Mapon
// (`fv_ruta`) y sus zonas (`mapon_zona_evento`), los repostajes y los excesos
// de velocidad.
'use strict';

const db = require('../../services/db');

// La matrícula de una columna, normalizada igual que la que llega.
const MAT = col => `upper(regexp_replace(COALESCE(${col}, ''), '[^A-Za-z0-9]', '', 'g'))`;
const NOMBRE = a => `NULLIF(btrim(COALESCE(${a}.apellidos || ', ', '') || COALESCE(${a}.nombre, '')), '')`;
const TS = col => `EXTRACT(EPOCH FROM ${col})::bigint`;
const DIA_MADRID = col => `(${col} AT TIME ZONE 'Europe/Madrid')::date`;

/** El coche: de la flota (si está) y lo que BOLT y Mapon saben de esa matrícula. */
async function coche(mat) {
  const r = await db.consulta(
    `SELECT v.id, v.matricula, v.sede, v.marca_modelo, to_char(v.baja_at AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD') AS baja,
            (SELECT f.mapon_unit FROM fv_vehiculo f WHERE ${MAT('f.matricula')} = $1 AND f.mapon_unit IS NOT NULL
              ORDER BY f.visto_at DESC NULLS LAST LIMIT 1)::text AS unit_bolt,
            (SELECT t.unit_id FROM fichaje_turno t WHERE ${MAT('t.matricula')} = $1 AND NULLIF(t.unit_id, '') IS NOT NULL
              ORDER BY t.inicio DESC LIMIT 1) AS unit_bot,
            EXISTS (SELECT 1 FROM fv_vehiculo f WHERE ${MAT('f.matricula')} = $1) AS en_bolt
       FROM (SELECT 1) z
       -- Una matrícula puede tener una ficha viva y otras dadas de baja (el índice
       -- único es solo de las vivas): manda la viva y, si no, la última (revisión,
       -- 02/12/2026; como combustible.repo.cocheDe).
       LEFT JOIN LATERAL (SELECT * FROM vehiculo x WHERE x.matricula_norm = $1
                           ORDER BY (x.baja_at IS NULL) DESC, x.id DESC LIMIT 1) v ON TRUE`, [mat]);
  const x = r.rows[0] || {};
  return {
    id: x.id ? Number(x.id) : null, matricula: x.matricula || mat, sede: x.sede || null,
    marca: x.marca_modelo || null, baja: x.baja || null, enBolt: !!x.en_bolt,
    unidadMapon: x.unit_bolt || x.unit_bot || null,
  };
}

/**
 * El equipo de Mapon que llevaba el coche ESE día: el de sus trayectos o sus
 * turnos del bot más cercanos a esa hora (dos días a cada lado). El de hoy
 * (`coche().unidadMapon`) puede ser otro si se le cambió el equipo (revisión,
 * 02/12/2026). Nada si no se sabe.
 */
async function unidadEn(mat, ts) {
  const r = await db.consulta(
    `SELECT unit FROM (
       SELECT r.unit_id::text AS unit, abs(${TS('r.inicio')} - $2) AS d FROM fv_ruta r
        WHERE r.matricula = $1 AND r.inicio BETWEEN to_timestamp($2) - interval '2 days' AND to_timestamp($2) + interval '2 days'
       UNION ALL
       SELECT NULLIF(t.unit_id, ''), abs(${TS('t.inicio')} - $2) FROM fichaje_turno t
        WHERE ${MAT('t.matricula')} = $1 AND NULLIF(t.unit_id, '') IS NOT NULL
          AND t.inicio BETWEEN to_timestamp($2) - interval '2 days' AND to_timestamp($2) + interval '2 days') x
      ORDER BY d LIMIT 1`, [mat, ts]);
  return r.rows[0] ? r.rows[0].unit : null;
}

/** El estado del coche ese día en Vehículos (operativo, taller…). */
async function estadoDelDia(vehiculoId, dia) {
  if (!vehiculoId) return null;
  const r = await db.consulta(
    `SELECT h.estado_codigo AS codigo, ce.etiqueta, to_char(h.desde, 'YYYY-MM-DD') AS desde, to_char(h.hasta, 'YYYY-MM-DD') AS hasta
       FROM vehiculo_estado_hist h JOIN cat_estado_vehiculo ce ON ce.codigo = h.estado_codigo
      WHERE h.vehiculo_id = $1 AND h.desde <= $2::date AND (h.hasta IS NULL OR h.hasta >= $2::date)
      ORDER BY h.desde DESC, h.id DESC LIMIT 1`, [vehiculoId, dia]);
  return r.rows[0] || null;
}

// La persona de una cuenta de BOLT ese día: la de la ficha o, si la cuenta
// estaba prestada (cuenta fantasma), quien la usaba.
const PERSONA_BOLT = `
       LEFT JOIN conductor_externo e ON e.sistema = 'bolt' AND e.externo_id = t.conductor_uuid
       LEFT JOIN LATERAL (
         SELECT f.conductor_id FROM cuenta_fantasma f
          WHERE f.cuenta_id = e.id AND f.anulado_at IS NULL
            AND f.desde <= ${DIA_MADRID('t.desde')} AND (f.hasta IS NULL OR f.hasta >= ${DIA_MADRID('t.desde')})
          ORDER BY f.desde DESC LIMIT 1) pr ON TRUE
       LEFT JOIN conductor c ON c.id = COALESCE(pr.conductor_id, e.conductor_id)`;
const COLS_BOLT = `t.id, t.conductor_uuid, t.situacion, COALESCE(cs.etiqueta, t.situacion) AS situacion_txt,
            COALESCE(cs.conectado, FALSE) AS conectado,
            ${TS('t.desde')} AS desde_ts, ${TS('COALESCE(t.hasta, t.senal_at, t.desde)')} AS hasta_ts, (t.hasta IS NULL) AS abierto,
            COALESCE(pr.conductor_id, e.conductor_id) AS conductor_id, (pr.conductor_id IS NOT NULL) AS prestada,
            COALESCE(${NOMBRE('c')}, e.externo_nombre, 'Cuenta de BOLT sin ficha') AS nombre`;
const VEH_BOLT = `WITH veh AS (SELECT uuid FROM fv_vehiculo WHERE ${MAT('matricula')} = $1)`;

/** Los tramos de BOLT de ese coche que tocan la ventana. */
async function tramosBolt(mat, desdeTs, hastaTs) {
  const r = await db.consulta(
    `${VEH_BOLT}
     SELECT ${COLS_BOLT}
       FROM fv_tramo t JOIN veh ON veh.uuid = t.vehiculo_uuid
       LEFT JOIN fv_cat_situacion cs ON cs.codigo = t.situacion
       ${PERSONA_BOLT}
      WHERE t.conductor_uuid IS NOT NULL
        -- El suelo deja al índice (vehiculo_uuid, desde) mirar solo unos días: un
        -- tramo que empezara antes y siguiera abierto lo da ultimoBolt.
        AND t.desde > to_timestamp($2) - interval '3 days'
        AND t.desde < to_timestamp($3) AND COALESCE(t.hasta, t.senal_at, t.desde) > to_timestamp($2)
      ORDER BY t.desde, t.id`, [mat, desdeTs, hastaTs]);
  return r.rows;
}

/** El último tramo de BOLT de ese coche que empezó antes del instante (el de dentro, si lo hay). */
async function ultimoBolt(mat, ts) {
  // Coche a coche (LATERAL) para que vaya por el índice (vehiculo_uuid, desde):
  // con el ORDER BY de toda la tabla, PostgreSQL recorría hacia atrás todos los
  // tramos de la flota hasta dar con uno de este coche (medido en producción el
  // 02/12/2026), y uno que lleve meses parado los leería todos. Los cinco
  // últimos de cada uno, y fuera se desempata como en velocidad.repo
  // (los tramos de 0 segundos del mismo instante: gana el que llega más lejos).
  // El desempate va ENTERO también dentro: hay coches con hasta 8 tramos en el
  // mismo segundo (19/09/2026), y un LIMIT 5 solo por «desde» podía dejar fuera
  // el que llega más lejos (Trampas conocidas).
  const r = await db.consulta(
    `${VEH_BOLT}
     SELECT ${COLS_BOLT}
       FROM veh
       CROSS JOIN LATERAL (
         SELECT * FROM fv_tramo x
          WHERE x.vehiculo_uuid = veh.uuid AND x.conductor_uuid IS NOT NULL AND x.desde <= to_timestamp($2)
          ORDER BY x.desde DESC, COALESCE(x.hasta, x.senal_at, x.desde) DESC, x.id DESC
          LIMIT 5) t
       LEFT JOIN fv_cat_situacion cs ON cs.codigo = t.situacion
       ${PERSONA_BOLT}
      ORDER BY t.desde DESC, COALESCE(t.hasta, t.senal_at, t.desde) DESC, t.id DESC
      LIMIT 1`, [mat, ts]);
  return r.rows[0] || null;
}

/** Hasta cuándo tiene datos la ingesta de BOLT (en segundos). */
async function frescuraBolt() {
  const r = await db.consulta(`SELECT ${TS('max(GREATEST(desde, COALESCE(senal_at, desde)))')} AS ts FROM fv_tramo`);
  return r.rows[0] && r.rows[0].ts != null ? Number(r.rows[0].ts) : null;
}

/**
 * El cuadrante de ese coche esos días: quién era el titular de cada plaza (el
 * fijo, todos los días; el correturnos, los de su patrón) y si ese día trabajaba
 * (`f_cobertura`). Quien no trabajaba sale con `ausente` y su motivo: la
 * ausencia del día (vacaciones, baja…) o, si no, que libraba o lo relevaron.
 *
 * No vale pedir `f_cobertura(…, TRUE)`: ese interruptor solo devuelve a los
 * ausentes en las fechas de un evento operativo (db/203), así que fuera de un
 * evento el que estaba de vacaciones no salía nunca (revisión, 02/12/2026).
 */
async function cuadrante(vehiculoId, desde, hasta) {
  if (!vehiculoId) return [];
  const [titulares, presentes] = await Promise.all([
    db.consulta(
      `SELECT to_char(g.dia, 'YYYY-MM-DD') AS dia, t.codigo AS turno, s.rol, p.slot, a.conductor_id,
              COALESCE(${NOMBRE('c')}, 'Ficha ' || a.conductor_id) AS nombre,
              (SELECT ce.etiqueta FROM conductor_estado_hist h JOIN cat_estado_conductor ce ON ce.codigo = h.estado
                WHERE h.conductor_id = a.conductor_id AND ce.es_ausencia
                  AND h.desde <= g.dia::date AND (h.hasta IS NULL OR h.hasta >= g.dia::date)
                ORDER BY h.desde DESC LIMIT 1) AS ausencia
         FROM generate_series($1::date, $2::date, interval '1 day') g(dia)
         JOIN asignacion a ON a.desde <= g.dia::date AND (a.hasta IS NULL OR a.hasta >= g.dia::date)
         JOIN plaza p ON p.id = a.plaza_id AND p.baja_at IS NULL AND p.vehiculo_id = $3
         JOIN cat_slot s ON s.slot = p.slot
         JOIN turno t ON t.id = s.turno_id
         JOIN conductor c ON c.id = a.conductor_id
        WHERE s.rol <> 'CT' OR EXISTS (SELECT 1 FROM asignacion_dia ad
                                        WHERE ad.asignacion_id = a.id AND ad.dia_semana = EXTRACT(ISODOW FROM g.dia)::smallint)
        ORDER BY g.dia, t.codigo, s.rol DESC, p.slot`, [desde, hasta, vehiculoId]),
    db.consulta(
      `SELECT to_char(f.dia, 'YYYY-MM-DD') AS dia, t.codigo AS turno, f.conductor_id
         FROM f_cobertura($1::date, $2::date) f JOIN turno t ON t.id = f.turno_id
        WHERE f.vehiculo_id = $3 AND f.conductor_id IS NOT NULL`, [desde, hasta, vehiculoId]),
  ]);
  const clave = x => `${x.dia}|${x.turno}|${x.conductor_id}`;
  const trabajan = new Set(presentes.rows.map(clave));
  const vistos = new Set();
  return titulares.rows.filter(x => !vistos.has(clave(x)) && vistos.add(clave(x)))
    .map(x => {
      const ausente = !trabajan.has(clave(x));
      return { dia: x.dia, turno: x.turno, rol: x.rol, slot: x.slot, conductor_id: Number(x.conductor_id), nombre: x.nombre,
        ausente, motivo: ausente ? (x.ausencia || 'libraba o lo relevaron') : null };
    });
}

const COLS_BOT = `ft.id, ft.conductor_id, COALESCE(${NOMBRE('c')}, ft.nombre, 'Sin nombre') AS nombre, ft.matricula, ft.tipo, ft.estado,
            ${TS('ft.inicio')} AS desde_ts, ${TS('ft.fin')} AS hasta_ts, ft.km`;

/** Los turnos (y viajes) del bot con ese coche que tocan la ventana. */
async function turnosBot(mat, desdeTs, hastaTs) {
  const r = await db.consulta(
    `SELECT ${COLS_BOT}
       FROM fichaje_turno ft LEFT JOIN conductor c ON c.id = ft.conductor_id
      WHERE ${MAT('ft.matricula')} = $1 AND ft.inicio < to_timestamp($3) AND COALESCE(ft.fin, now()) > to_timestamp($2)
      ORDER BY ft.inicio, ft.id`, [mat, desdeTs, hastaTs]);
  return r.rows;
}

/** El último turno del bot con ese coche que empezó antes del instante. */
async function ultimoBot(mat, ts) {
  const r = await db.consulta(
    `SELECT ${COLS_BOT}
       FROM fichaje_turno ft LEFT JOIN conductor c ON c.id = ft.conductor_id
      WHERE ${MAT('ft.matricula')} = $1 AND ft.inicio <= to_timestamp($2)
      ORDER BY ft.inicio DESC, ft.id DESC LIMIT 1`, [mat, ts]);
  return r.rows[0] || null;
}

/** Los turnos del bot de unas personas en una ventana (con el coche que fuera). */
async function turnosBotDe(conductorIds, desdeTs, hastaTs) {
  const ids = [...new Set((conductorIds || []).map(Number).filter(Number.isFinite))];
  if (!ids.length) return [];
  const r = await db.consulta(
    `SELECT ${COLS_BOT}
       FROM fichaje_turno ft LEFT JOIN conductor c ON c.id = ft.conductor_id
      WHERE ft.conductor_id = ANY($1::bigint[]) AND ft.inicio < to_timestamp($3) AND COALESCE(ft.fin, now()) > to_timestamp($2)
      ORDER BY ft.inicio, ft.id`, [ids, desdeTs, hastaTs]);
  return r.rows;
}

const COLS_PUERTA = `p.id, ${TS('p.pedido_at')} AS ts, p.comando, p.ok, p.conductor_id,
            COALESCE(${NOMBRE('c')}, NULLIF(btrim(p.conductor), ''), 'Desconocido') AS quien`;

/** Las órdenes de abrir y cerrar las puertas de ese coche en la ventana (bot y ERP). */
async function puertas(mat, vehiculoId, desdeTs, hastaTs) {
  const r = await db.consulta(
    `SELECT ${COLS_PUERTA}
       FROM puerta_comando p LEFT JOIN conductor c ON c.id = p.conductor_id
      WHERE (p.matricula = $1 OR p.vehiculo_id = $2) AND p.pedido_at BETWEEN to_timestamp($3) AND to_timestamp($4)
      ORDER BY p.pedido_at, p.id`, [mat, vehiculoId, desdeTs, hastaTs]);
  return r.rows;
}

/** La última orden de puertas de ese coche antes del instante. */
async function ultimaPuerta(mat, vehiculoId, ts) {
  const r = await db.consulta(
    `SELECT ${COLS_PUERTA}
       FROM puerta_comando p LEFT JOIN conductor c ON c.id = p.conductor_id
      WHERE (p.matricula = $1 OR p.vehiculo_id = $2) AND p.pedido_at <= to_timestamp($3)
      ORDER BY p.pedido_at DESC, p.id DESC LIMIT 1`, [mat, vehiculoId, ts]);
  return r.rows[0] || null;
}

/** Las órdenes de motor (bloquear y soltar) de ese coche en la ventana. */
async function motor(mat, desdeTs, hastaTs) {
  const r = await db.consulta(
    `SELECT o.id, ${TS('o.creado_at')} AS ts, o.accion, o.motivo, o.hecho,
            NULLIF(btrim(COALESCE(u.nombre, '') || ' ' || COALESCE(u.apellidos, '')), '') AS usuario
       FROM fichaje_orden_motor o LEFT JOIN usuario u ON u.id = o.usuario_id
      WHERE o.matricula = $1 AND o.creado_at BETWEEN to_timestamp($2) AND to_timestamp($3)   -- se guarda normalizada
      ORDER BY o.creado_at, o.id`, [mat, desdeTs, hastaTs]);
  return r.rows;
}

/** Los trayectos de Mapon guardados (los de la ingesta) de ese coche en la ventana. */
async function rutasGuardadas(mat, unidad, desdeTs, hastaTs) {
  const r = await db.consulta(
    `SELECT r.route_id, ${TS('r.inicio')} AS desde_ts, ${TS('r.fin')} AS hasta_ts, r.metros, r.driver_id::text AS driver_id
       FROM fv_ruta r
      -- La matrícula se guarda normalizada (rutas.js): así van los índices
      -- (matricula, inicio) y (unit_id, …). Un trayecto no dura un día: el suelo.
      -- Por la matrícula; por el equipo, solo los trayectos sin matrícula: si no,
      -- entraría lo que ese equipo hizo montado en otro coche (revisión, 02/12/2026).
      WHERE (r.matricula = $1 OR (r.matricula IS NULL AND r.unit_id = $2::bigint))
        AND r.inicio > to_timestamp($3) - interval '1 day'
        AND r.inicio < to_timestamp($4) AND COALESCE(r.fin, r.inicio) > to_timestamp($3)
      ORDER BY r.inicio`, [mat, /^\d+$/.test(String(unidad || '')) ? String(unidad) : null, desdeTs, hastaTs]);
  return r.rows;
}

/**
 * Quién es cada conductor de Mapon: el último turno del bot que lo usó (el bot
 * le pone a cada persona su conductor de Mapon al empezar). → Map(driverId → nombre)
 */
async function nombresMapon(driverIds) {
  const ids = [...new Set((driverIds || []).filter(Boolean).map(String))];
  if (!ids.length) return new Map();
  const r = await db.consulta(
    `SELECT DISTINCT ON (ft.mapon_driver_id) ft.mapon_driver_id AS driver_id, COALESCE(${NOMBRE('c')}, ft.nombre) AS nombre
       FROM fichaje_turno ft LEFT JOIN conductor c ON c.id = ft.conductor_id
      WHERE ft.mapon_driver_id = ANY($1::text[])
      ORDER BY ft.mapon_driver_id, ft.inicio DESC`, [ids]);
  return new Map(r.rows.map(x => [String(x.driver_id), x.nombre]));
}

/** Las entradas y salidas de zonas de Mapon de ese coche en la ventana. */
async function zonas(unidad, desdeTs, hastaTs) {
  if (!unidad) return [];
  const r = await db.consulta(
    `SELECT z.id, ${TS('z.ocurrido_at')} AS ts, z.zona, z.sentido
       FROM mapon_zona_evento z
      WHERE z.unit_id = $1 AND z.ocurrido_at BETWEEN to_timestamp($2) AND to_timestamp($3)
      ORDER BY z.ocurrido_at, z.id`, [String(unidad), desdeTs, hastaTs]);
  return r.rows;
}

/** Los repostajes de ese coche en la ventana, con la persona de la tarjeta. */
async function repostajes(mat, vehiculoId, desdeTs, hastaTs) {
  const r = await db.consulta(
    `SELECT r.id, ${TS('r.repostaje_at')} AS ts, r.proveedor, r.estacion, r.litros, r.importe,
            COALESCE(${NOMBRE('c')}, NULLIF(btrim(r.conductor_texto), '')) AS tarjeta, r.bot_nombre, r.bolt_nombre
       FROM repostaje r LEFT JOIN conductor c ON c.id = r.conductor_id
      WHERE (r.matricula_norm = $1 OR r.vehiculo_id = $2) AND r.repetido_de IS NULL
        AND r.repostaje_at BETWEEN to_timestamp($3) AND to_timestamp($4)
      ORDER BY r.repostaje_at, r.id`, [mat, vehiculoId, desdeTs, hastaTs]);
  return r.rows;
}

/** Los excesos de velocidad de ese coche en la ventana, con quién conducía. */
async function excesos(mat, desdeTs, hastaTs) {
  const r = await db.consulta(
    `SELECT x.clave, ${TS('x.ocurrido_at')} AS ts, x.velocidad, x.limite, x.estado,
            COALESCE(${NOMBRE('c')}, NULLIF(btrim(x.conductor), '')) AS quien
       FROM velocidad_exceso x LEFT JOIN conductor c ON c.id = x.conductor_id
      WHERE ${MAT('x.placa')} = $1 AND x.ocurrido_at BETWEEN to_timestamp($2) AND to_timestamp($3)
      ORDER BY x.ocurrido_at`, [mat, desdeTs, hastaTs]);
  return r.rows;
}

/** El nombre de quien consulta, para el justificante. */
async function nombreUsuario(usuarioId) {
  if (!usuarioId) return null;
  const r = await db.consulta(
    `SELECT NULLIF(btrim(COALESCE(nombre, '') || ' ' || COALESCE(apellidos, '')), '') AS n, email FROM usuario WHERE id = $1`, [usuarioId]);
  return r.rows[0] ? (r.rows[0].n || r.rows[0].email) : null;
}

/** Las matrículas de la flota de Madrid, para elegir el coche. */
async function coches() {
  const r = await db.consulta(
    `SELECT v.matricula, v.marca_modelo, (v.baja_at IS NOT NULL) AS de_baja
       FROM vehiculo v WHERE COALESCE(v.sede, 'madrid') = 'madrid'
        -- La ficha muerta de una matrícula que tiene otra viva no se ofrece.
        AND (v.baja_at IS NULL OR NOT EXISTS (SELECT 1 FROM vehiculo o WHERE o.matricula_norm = v.matricula_norm AND o.baja_at IS NULL))
      ORDER BY (v.baja_at IS NOT NULL), v.matricula`);
  return r.rows;
}

module.exports = {
  coche, unidadEn, estadoDelDia, tramosBolt, ultimoBolt, frescuraBolt, cuadrante,
  turnosBot, ultimoBot, turnosBotDe, puertas, ultimaPuerta, motor,
  rutasGuardadas, nombresMapon, zonas, repostajes, excesos, nombreUsuario, coches,
};
