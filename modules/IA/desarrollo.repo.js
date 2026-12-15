// ============================================================
// LA IA DEL DESARROLLADOR — el SQL (etapa 2, 15/12/2026)
// ============================================================
// Para que Camilo deje de necesitar la URL de la base de producción en su
// ordenador: lo que miraba con ella (el libro de auditoría, una consulta
// suelta) se lo pide a su IA, que entra por el ERP con su usuario. Las reglas
// —quién, qué SQL vale, los topes— están en desarrollo.service.js; aquí, solo
// el SQL y LAS DOS PUERTAS DE LA BASE que la consulta libre no se puede saltar.
//
// LA CONSULTA LIBRE (`coste` y `filas`) corre SIEMPRE dentro de una transacción
// que:
//   · es READ ONLY: un INSERT, un DELETE, un DDL o un nextval() los rechaza
//     PostgreSQL, no un filtro nuestro (25006). Es el freno que no depende de
//     que las expresiones regulares acierten;
//   · lleva statement_timeout y lock_timeout PROPIOS (SET LOCAL): una consulta
//     que tarda la corta la base, y una que espera un candado (una migración
//     en marcha) no se queda esperando;
//   · se DESHACE siempre al acabar (también si sale bien): un set_config sin
//     «local», un candado de sesión o cualquier cosa que sobreviviera al COMMIT
//     se iría con la conexión al pool y la heredaría otra petición (el libro de
//     auditoría firmaría con otra persona);
//   · manda la SQL por el protocolo EXTENDIDO (queryMode: 'extended'): ahí
//     PostgreSQL solo admite UNA sentencia («cannot insert multiple commands
//     into a prepared statement»). Si el filtro del servicio dejara pasar un
//     «; DELETE …», la base no lo ejecutaría;
//   · lee las filas con un CURSOR (DECLARE … FETCH n+1): nunca se trae a Node
//     más de lo que se va a enseñar, aunque la consulta devuelva un millón.
// Las fechas, las horas y los bytea llegan como TEXTO (sin pasar por Date): un
// DATE con toISOString da el día anterior (Trampas conocidas), y el texto de
// PostgreSQL en hora de Madrid es exacto.
'use strict';

const { types: tiposPg } = require('pg');
const db = require('../../services/db');

// date, time, timestamp, timestamptz, timetz, interval y bytea: como texto.
const COMO_TEXTO = new Set([1082, 1083, 1114, 1184, 1266, 1186, 17]);
const TIPOS = Object.freeze({
  getTypeParser: (oid, formato) => (COMO_TEXTO.has(oid) ? v => v : tiposPg.getTypeParser(oid, formato)),
});
const OID_BYTEA = 17;

// Lo que lanza `enTransaccionQueSeDeshace` para que db.transaccion haga
// ROLLBACK: el resultado ya está leído y fuera.
const DESHACER = Object.freeze({ deshacer: true });

/**
 * Corre `fn(cli)` en una transacción de solo lectura, con sus topes y en hora
 * de Madrid, y la DESHACE siempre. → lo que devuelva fn.
 */
async function enTransaccionQueSeDeshace({ tiempoMs, candadoMs }, fn) {
  let fuera;
  try {
    await db.transaccion(async cli => {
      await cli.query('SET TRANSACTION READ ONLY');
      await cli.query(
        `SELECT set_config('statement_timeout', $1, true), set_config('lock_timeout', $2, true),
                set_config('TimeZone', 'Europe/Madrid', true)`,
        [String(Math.round(tiempoMs)), String(Math.round(candadoMs))]);
      fuera = await fn(cli);
      throw DESHACER;
    });
  } catch (e) {
    if (e !== DESHACER) throw e;
  }
  return fuera;
}

/** El coste total que estima el planificador para esa SQL (EXPLAIN sin ANALYZE: no la ejecuta). */
async function coste(sql, frenos) {
  return enTransaccionQueSeDeshace(frenos, async cli => {
    const r = await cli.query({ text: `EXPLAIN (FORMAT JSON) ${sql}`, queryMode: 'extended' });
    const plan = r.rows[0] && r.rows[0]['QUERY PLAN'];
    const raiz = Array.isArray(plan) && plan[0] && plan[0].Plan;
    if (!raiz || !Number.isFinite(Number(raiz['Total Cost']))) throw new Error('EXPLAIN no devolvió el coste');
    return Number(raiz['Total Cost']);
  });
}

/**
 * Las primeras `max` filas de esa SQL (y si había más). Filas como listas, en
 * el orden de `columnas`. → { columnas: [{ nombre, bytea }], filas, hayMas }
 */
async function filas(sql, max, frenos) {
  return enTransaccionQueSeDeshace(frenos, async cli => {
    await cli.query({ text: `DECLARE ia_consulta NO SCROLL CURSOR FOR ${sql}`, queryMode: 'extended' });
    const r = await cli.query({ text: `FETCH FORWARD ${Number(max) + 1} FROM ia_consulta`, rowMode: 'array', types: TIPOS });
    const columnas = (r.fields || []).map(f => ({ nombre: f.name, bytea: f.dataTypeID === OID_BYTEA }));
    return { columnas, filas: r.rows.slice(0, max), hayMas: r.rows.length > max };
  });
}

// ── El libro de auditoría (db/245) ──────────────────────────────────────────
// Lo más nuevo primero. Las condiciones que no se piden se apagan con
// `$n IS NULL`: la sentencia va sin nombre, así que PostgreSQL la planifica con
// los valores de verdad y usa el índice que toca (tabla+registro, usuario o
// fecha).
async function libro({ tabla, registro, usuarioId, desde, hasta, origen, accion, conFilas, limite }) {
  const r = await db.consulta(
    `SELECT a.id, a.tabla, a.registro, a.accion, a.usuario_id,
            NULLIF(btrim(COALESCE(u.nombre, '') || ' ' || COALESCE(u.apellidos, '')), '') AS quien,
            a.origen, a.motivo, a.cambios,
            CASE WHEN $8::boolean THEN a.antes END AS antes,
            CASE WHEN $8::boolean THEN a.despues END AS despues,
            a.detalle,
            to_char(a.en AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD HH24:MI:SS') AS en
       FROM auditoria a
       LEFT JOIN usuario u ON u.id = a.usuario_id
      WHERE ($1::text IS NULL OR a.tabla = $1)
        AND ($2::text IS NULL OR a.registro = $2)
        AND ($3::int IS NULL OR a.usuario_id = $3)
        AND ($4::date IS NULL OR a.en >= ($4::date::timestamp AT TIME ZONE 'Europe/Madrid'))
        AND ($5::date IS NULL OR a.en < (($5::date + 1)::timestamp AT TIME ZONE 'Europe/Madrid'))
        AND ($6::text IS NULL OR a.origen LIKE $6 || '%')
        AND ($7::text IS NULL OR a.accion = $7)
      ORDER BY a.en DESC, a.id DESC
      LIMIT $9`,
    [tabla || null, registro == null ? null : String(registro), usuarioId || null, desde || null, hasta || null,
      origen ? String(origen).replace(/[\\%_]/g, m => '\\' + m) : null, accion || null, !!conFilas, limite]);
  return r.rows;
}

module.exports = { coste, filas, libro };
