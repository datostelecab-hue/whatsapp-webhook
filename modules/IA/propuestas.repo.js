// ============================================================
// LOS CAMBIOS QUE PREPARA LA IA — el SQL de ia_propuesta (db/328)
// ============================================================
// La IA nunca cambia nada de un golpe: prepara el cambio, el ERP lo guarda aquí
// como una PROPUESTA con su resumen, y solo se hace cuando la persona lo
// confirma (en el chat de Claude Code o en /ia/cambios). Las reglas —quién
// confirma qué, por qué canal, qué pasa si caduca— viven en
// propuestas.service.js; aquí, solo el SQL.
//
// LAS FECHAS LAS PONE LA BASE (now()), no Node, como en ia.repo.js: «caduca en
// 15 minutos» y «¿ha caducado?» se miran con el mismo reloj.
//
// UN CAMBIO SE HACE UNA SOLA VEZ. Pasar de «pendiente» a «ejecutando» es un
// UPDATE que solo casa si sigue pendiente, sin caducar y con su conexión
// abierta (… RETURNING): de dos confirmaciones a la vez (el chat y el ERP, o dos
// pestañas), una se lo lleva y la otra no encuentra nada.
//
// `datos` (lo que hace falta para ejecutar: ids, valores ya normalizados) puede
// llevar datos personales y solo sirve hasta que el cambio acaba: cualquier
// salida de «pendiente» o de «ejecutando» lo deja a NULL en la misma sentencia.
'use strict';

const db = require('../../services/db');

const num = v => (v === null || v === undefined ? null : Number(v));
const ms = v => (v ? new Date(v).getTime() : null);

// Lo que se lee de una propuesta, con su programa. NUNCA `datos` salvo en `tomar`.
const COLUMNAS = `p.id, p.conexion_id, p.usuario_id, p.herramienta, p.resumen, p.detalle, p.estado, p.canal,
       p.creada_en, p.caduca_en, p.resuelta_en, p.resultado, p.error,
       c.cliente_id, k.nombre AS cliente_nombre, c.creada_en AS conexion_creada_en,
       (c.cerrada_en IS NOT NULL) AS conexion_cerrada`;
const DESDE = `FROM ia_propuesta p
       JOIN ia_conexion c ON c.id = p.conexion_id
       JOIN ia_cliente k ON k.id = c.cliente_id`;

function aPropuesta(x) {
  if (!x) return null;
  return {
    id: num(x.id),
    conexionId: num(x.conexion_id),
    usuarioId: num(x.usuario_id),
    herramienta: x.herramienta,
    resumen: x.resumen,
    detalle: x.detalle === undefined ? null : x.detalle,
    estado: x.estado,
    canal: x.canal || null,
    creadaEn: ms(x.creada_en),
    caducaEn: ms(x.caduca_en),
    resueltaEn: ms(x.resuelta_en),
    resultado: x.resultado === undefined ? null : x.resultado,
    error: x.error || null,
    clienteId: x.cliente_id,
    clienteNombre: x.cliente_nombre,
    conexionCreadaEn: ms(x.conexion_creada_en),
    conexionCerrada: !!x.conexion_cerrada,
  };
}

/**
 * Guarda una propuesta nueva, pendiente y con su caducidad (en minutos desde
 * ahora, con el reloj de la base). → { id, creadaEn, caducaEn }
 */
async function crear({ conexionId, usuarioId, herramienta, argumentos, resumen, detalle, datos, minutos }) {
  const r = await db.consulta(
    `INSERT INTO ia_propuesta (conexion_id, usuario_id, herramienta, argumentos, resumen, detalle, datos, caduca_en)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6::jsonb, $7::jsonb, now() + make_interval(mins => $8::int))
     RETURNING id, creada_en, caduca_en`,
    [conexionId, usuarioId, String(herramienta).slice(0, 64),
      argumentos === undefined ? null : JSON.stringify(argumentos),
      resumen,
      detalle === undefined || detalle === null ? null : JSON.stringify(detalle),
      JSON.stringify(datos === undefined ? null : datos),
      minutos]);
  const f = r.rows[0];
  return { id: num(f.id), creadaEn: ms(f.creada_en), caducaEn: ms(f.caduca_en) };
}

/** Una propuesta con su programa (sin `datos`), o null. */
async function una(id) {
  const r = await db.consulta(`SELECT ${COLUMNAS} ${DESDE} WHERE p.id = $1`, [id]);
  return aPropuesta(r.rows[0]);
}

/**
 * La toma para hacerla: pendiente → ejecutando, de UNA vez. Solo casa si es de
 * esa persona, sigue pendiente, no ha caducado, su conexión sigue abierta y,
 * si se pide (`conexionId`, el chat), es de esa conexión. → { id, datos } o null.
 */
async function tomar({ id, usuarioId, canal, conexionId }) {
  const r = await db.consulta(
    `UPDATE ia_propuesta p SET estado = 'ejecutando', canal = $3
      WHERE p.id = $1 AND p.usuario_id = $2 AND p.estado = 'pendiente' AND p.caduca_en > now()
        AND ($4::bigint IS NULL OR p.conexion_id = $4::bigint)
        AND EXISTS (SELECT 1 FROM ia_conexion c WHERE c.id = p.conexion_id AND c.cerrada_en IS NULL)
      RETURNING p.id, p.datos`,
    [id, usuarioId, canal, conexionId == null ? null : conexionId]);
  const f = r.rows[0];
  return f ? { id: num(f.id), datos: f.datos } : null;
}

/** Ejecutando → hecha o fallida, con lo que devolvió o su error. `datos` se borra. */
async function terminar(id, { estado, resultado, error }) {
  await db.consulta(
    `UPDATE ia_propuesta SET estado = $2, resultado = $3::jsonb, error = $4, datos = NULL, resuelta_en = now()
      WHERE id = $1 AND estado = 'ejecutando'`,
    [id, estado, resultado === undefined || resultado === null ? null : JSON.stringify(resultado),
      error ? String(error).slice(0, 1000) : null]);
}

/**
 * Cierra una pendiente sin hacerla (rechazada, caducada o fallida), de una vez:
 * solo si sigue pendiente y es de esa persona. `datos` se borra. → true si la cerró.
 */
async function cerrarPendiente(id, { usuarioId, estado, canal, error }) {
  const r = await db.consulta(
    `UPDATE ia_propuesta SET estado = $3, canal = COALESCE($4, canal), error = $5, datos = NULL, resuelta_en = now()
      WHERE id = $1 AND usuario_id = $2 AND estado = 'pendiente'
      RETURNING id`,
    [id, usuarioId, estado, canal || null, error ? String(error).slice(0, 1000) : null]);
  return r.rows.length > 0;
}

/**
 * La limpieza perezosa de una persona, antes de leer sus cambios:
 *   · las pendientes que pasaron de su hora, o cuya conexión se cerró (se
 *     desconectó el programa, o se cerró por un pase copiado), → caducadas;
 *   · las que se quedaron «ejecutando» hace más de una hora (el proceso se
 *     reinició a mitad) → fallidas, diciendo que hay que mirarlo en su pantalla.
 * Sin tarea programada: nadie necesita la limpieza hasta que mira. → cuántas.
 */
async function limpiar(usuarioId) {
  const a = await db.consulta(
    `UPDATE ia_propuesta p SET estado = 'caducada', datos = NULL, resuelta_en = now(),
            error = CASE WHEN p.caduca_en <= now() THEN NULL ELSE 'Se desconectó el programa antes de confirmarlo' END
      WHERE p.usuario_id = $1 AND p.estado = 'pendiente'
        AND (p.caduca_en <= now()
             OR EXISTS (SELECT 1 FROM ia_conexion c WHERE c.id = p.conexion_id AND c.cerrada_en IS NOT NULL))
      RETURNING p.id`, [usuarioId]);
  const b = await db.consulta(
    `UPDATE ia_propuesta SET estado = 'fallida', datos = NULL, resuelta_en = now(),
            error = 'Se cortó mientras se hacía: mira en su pantalla si llegó a hacerse'
      WHERE usuario_id = $1 AND estado = 'ejecutando' AND creada_en < now() - interval '1 hour'
      RETURNING id`, [usuarioId]);
  return a.rows.length + b.rows.length;
}

/**
 * Los cambios de una persona para su pantalla: los pendientes y los que se
 * están haciendo, arriba; después los de los últimos 30 días, del más nuevo al
 * más viejo. Con tope.
 */
async function deUsuario(usuarioId, { limite = 60 } = {}) {
  const r = await db.consulta(
    `SELECT ${COLUMNAS} ${DESDE}
      WHERE p.usuario_id = $1
        AND (p.estado IN ('pendiente', 'ejecutando') OR p.creada_en > now() - interval '30 days')
      ORDER BY (p.estado IN ('pendiente', 'ejecutando')) DESC, p.creada_en DESC
      LIMIT $2`, [usuarioId, limite]);
  return r.rows.map(aPropuesta);
}

/** Cuántos cambios tiene por confirmar (los que de verdad se pueden confirmar). */
async function pendientes(usuarioId) {
  const r = await db.consulta(
    `SELECT count(*)::int AS n
       FROM ia_propuesta p JOIN ia_conexion c ON c.id = p.conexion_id
      WHERE p.usuario_id = $1 AND p.estado = 'pendiente' AND p.caduca_en > now() AND c.cerrada_en IS NULL`,
    [usuarioId]);
  return r.rows[0] ? r.rows[0].n : 0;
}

module.exports = { crear, una, tomar, terminar, cerrarPendiente, limpiar, deUsuario, pendientes };
