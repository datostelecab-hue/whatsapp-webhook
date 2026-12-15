// ============================================================
// LOS FICHEROS QUE SUBE LA IA — el SQL de ia_fichero (db/328)
// ============================================================
// Un programa de IA no puede meter un PDF en la conversación (serían cientos de
// miles de letras), así que el ERP le da un enlace de un solo uso y el programa
// lo sube desde el disco. Aquí, solo el SQL; las reglas (qué tipos valen,
// cuánto dura cada cosa, quién puede usar qué) viven en ficheros.service.js.
//
// LAS FECHAS LAS PONE LA BASE (now()), no Node, como en propuestas.repo.js:
// «el enlace dura 15 minutos» y «¿ha caducado?» se miran con el mismo reloj.
//
// DOS CADUCIDADES DISTINTAS, a propósito:
//   · el ENLACE dura `enlaceMin` desde que se pide (creado_en): es la llave de
//     la subida y no debe quedarse viva;
//   · el FICHERO dura hasta `caduca_en` (24 h, db/328): tiene que aguantar a que
//     la IA prepare el cambio y la persona lo confirme, que puede ser más tarde.
//
// UN FICHERO SE SUBE UNA VEZ Y SE USA UNA VEZ. Subirlo y tomarlo son UPDATE que
// solo casan si sigue sin subir (o sin usar): de dos peticiones a la vez, una se
// lo lleva y la otra no encuentra nada.
//
// `contenido` NUNCA sale de aquí salvo en `tomar`: lo demás lee la fila sin él.
'use strict';

const db = require('../../services/db');

const num = v => (v === null || v === undefined ? null : Number(v));
const ms = v => (v ? new Date(v).getTime() : null);

// Lo que se lee de un fichero, sin el contenido, con lo que decide el reloj de
// la base: si su enlace sigue sirviendo y si el fichero ha caducado.
const COLUMNAS = `f.id, f.conexion_id, f.usuario_id, f.nombre, f.mime, f.tamano, f.huella,
       f.creado_en, f.subido_en, f.caduca_en, f.usado_en, f.propuesta_id,
       (f.contenido IS NOT NULL) AS con_contenido,
       (f.caduca_en <= now()) AS caducado,
       (f.creado_en <= now() - make_interval(mins => $2::int)) AS enlace_caducado`;

function aFichero(x) {
  if (!x) return null;
  return {
    id: num(x.id),
    conexionId: num(x.conexion_id),
    usuarioId: num(x.usuario_id),
    nombre: x.nombre,
    mime: x.mime || null,
    tamano: num(x.tamano),
    huella: x.huella || null,
    creadoEn: ms(x.creado_en),
    subidoEn: ms(x.subido_en),
    caducaEn: ms(x.caduca_en),
    usadoEn: ms(x.usado_en),
    propuestaId: num(x.propuesta_id),
    conContenido: !!x.con_contenido,
    caducado: !!x.caducado,
    enlaceCaducado: !!x.enlace_caducado,
  };
}

/**
 * Una fila nueva, sin contenido: la de un enlace recién pedido. El fichero
 * caduca a las `horas` desde ahora. → { id, creadoEn, caducaEn }
 */
async function crear({ conexionId, usuarioId, huellaEnlace, nombre, mime, horas }) {
  const r = await db.consulta(
    `INSERT INTO ia_fichero (conexion_id, usuario_id, huella_enlace, nombre, mime, caduca_en)
     VALUES ($1, $2, $3, $4, $5, now() + make_interval(hours => $6::int))
     RETURNING id, creado_en, caduca_en`,
    [conexionId, usuarioId, huellaEnlace, nombre, mime || null, horas]);
  const f = r.rows[0];
  return { id: num(f.id), creadoEn: ms(f.creado_en), caducaEn: ms(f.caduca_en) };
}

/** El fichero de un enlace (por su huella), sin contenido, o null. */
async function porEnlace(huellaEnlace, enlaceMin) {
  const r = await db.consulta(`SELECT ${COLUMNAS} FROM ia_fichero f WHERE f.huella_enlace = $1`, [huellaEnlace, enlaceMin]);
  return aFichero(r.rows[0]);
}

/** Un fichero por su número, sin contenido, o null. */
async function uno(id, enlaceMin) {
  const r = await db.consulta(`SELECT ${COLUMNAS} FROM ia_fichero f WHERE f.id = $1`, [id, enlaceMin]);
  return aFichero(r.rows[0]);
}

/**
 * Lo que una persona tiene «vivo»: ficheros sin usar ni caducar que o ya están
 * subidos o tienen el enlace abierto todavía. → { n, bytes } (bytes = lo subido)
 */
async function vivos(usuarioId, enlaceMin) {
  const r = await db.consulta(
    `SELECT count(*)::int AS n, COALESCE(sum(tamano), 0)::bigint AS bytes
       FROM ia_fichero
      WHERE usuario_id = $1 AND usado_en IS NULL AND caduca_en > now()
        AND (subido_en IS NOT NULL OR creado_en > now() - make_interval(mins => $2::int))`,
    [usuarioId, enlaceMin]);
  return { n: r.rows[0].n, bytes: Number(r.rows[0].bytes) };
}

/**
 * Guarda lo subido, de UNA vez: solo casa si el enlace sigue sin usar y sin
 * caducar. → { id, usuarioId, nombre, mime, tamano } o null si ya no se podía.
 */
async function guardarContenido({ huellaEnlace, enlaceMin, contenido, tamano, mime, huella }) {
  const r = await db.consulta(
    `UPDATE ia_fichero
        SET contenido = $3, tamano = $4, mime = $5, huella = $6, subido_en = now()
      WHERE huella_enlace = $1 AND subido_en IS NULL AND usado_en IS NULL
        AND creado_en > now() - make_interval(mins => $2::int) AND caduca_en > now()
      RETURNING id, usuario_id, nombre, mime, tamano`,
    [huellaEnlace, enlaceMin, contenido, tamano, mime, huella]);
  const f = r.rows[0];
  return f ? { id: num(f.id), usuarioId: num(f.usuario_id), nombre: f.nombre, mime: f.mime, tamano: num(f.tamano) } : null;
}

/**
 * Lo toma un cambio para usarlo: lo marca usado por esa propuesta y devuelve el
 * contenido. Solo si es de esa persona, está subido, no ha caducado y no lo usó
 * otro cambio (el MISMO cambio puede volver a tomarlo: un reintento dentro de
 * su ejecución). → { nombre, mime, contenido } o null.
 */
async function tomar({ id, usuarioId, propuestaId }) {
  const r = await db.consulta(
    `UPDATE ia_fichero
        SET usado_en = COALESCE(usado_en, now()), propuesta_id = COALESCE($3::bigint, propuesta_id)
      WHERE id = $1 AND usuario_id = $2 AND subido_en IS NOT NULL AND contenido IS NOT NULL
        AND caduca_en > now()
        AND (usado_en IS NULL OR ($3::bigint IS NOT NULL AND propuesta_id = $3::bigint))
      RETURNING nombre, mime, contenido`,
    [id, usuarioId, propuestaId == null ? null : propuestaId]);
  const f = r.rows[0];
  return f ? { nombre: f.nombre, mime: f.mime, contenido: f.contenido } : null;
}

/**
 * La limpieza perezosa (de todos, sin tarea programada): el contenido de lo que
 * ya no sirve se borra y la fila se queda (quién subió qué y para qué cambio).
 * Ya no sirve lo caducado y lo usado por un cambio que ya terminó (o que no
 * era de ninguno). Lo de un cambio que se está haciendo, no se toca.
 * → cuántos se vaciaron.
 */
async function limpiar() {
  const r = await db.consulta(
    `UPDATE ia_fichero f SET contenido = NULL
      WHERE f.contenido IS NOT NULL
        AND (f.caduca_en <= now()
             OR (f.usado_en IS NOT NULL
                 AND NOT EXISTS (SELECT 1 FROM ia_propuesta p WHERE p.id = f.propuesta_id AND p.estado = 'ejecutando')))
      RETURNING f.id`);
  return r.rows.length;
}

module.exports = { crear, porEnlace, uno, vivos, guardarContenido, tomar, limpiar };
