// ============================================================
// ASISTENTES DE IA · REPOSITORIO DEL ACCESO — programas, conexiones, códigos y pases
// ============================================================
// El SQL de la entrada por OAuth (db/327) y nada más: las reglas (qué programa
// se admite, cuándo vale un pase, qué se hace si uno se usa dos veces) viven en
// oauth.service.js, que es la única puerta. El rastro de las herramientas
// (ia_llamada) tiene su propio fichero, llamadas.repo.js.
//
// DE LOS SECRETOS SOLO LLEGA AQUÍ SU HUELLA (SHA-256 en hexadecimal). El código
// de un solo uso, el pase de acceso y el de renovar se le dan al programa y no
// se guardan: quien lea la base, o una copia de ella, no puede usarlos.
//
// LAS FECHAS LAS PONE LA BASE (now()), no Node. «Caduca en 10 minutos» y «¿ha
// caducado?» se miran con el mismo reloj; con dos relojes, un servidor que va
// un minuto adelantado daría por caducados pases recién hechos. Por eso las
// duraciones llegan en segundos y la cuenta se hace en SQL.
//
// LO QUE SE GASTA, SE GASTA DE UNA VEZ. Un código y un pase de renovar valen
// una sola vez, y «mirar si está libre y luego marcarlo» deja una ventana en la
// que dos peticiones a la vez lo usan las dos. Se marca con un UPDATE que solo
// casa si sigue libre (… AND usado_en IS NULL … RETURNING): de dos a la vez,
// una se lo lleva y la otra no encuentra nada.
'use strict';

const db = require('../../services/db');

// pg devuelve los BIGINT como texto y las TIMESTAMPTZ como Date: aquí salen como
// número y como milisegundos, que es como los compara el servicio.
const ms = v => (v === Infinity ? Infinity : (v ? new Date(v).getTime() : null));   // 'infinity' = sin caducidad
const num = v => (v === null || v === undefined ? null : Number(v));

/** Un pase con su conexión y su programa. */
function aPase(x) {
  if (!x) return null;
  return {
    tipo: x.tipo,
    conexionId: num(x.conexion_id),
    usado: !!x.usado,
    anulado: !!x.anulado,
    vigente: !!x.vigente,
    caducaEn: ms(x.caduca_en),
    usuarioId: num(x.usuario_id),
    clienteId: x.cliente_id,
    clienteNombre: x.cliente_nombre,
    recurso: x.recurso,
    creadaEn: ms(x.creada_en),
    cerrada: !!x.cerrada,
  };
}

function aConexion(x) {
  if (!x) return null;
  return {
    id: num(x.id),
    usuarioId: num(x.usuario_id),
    clienteId: x.cliente_id,
    clienteNombre: x.cliente_nombre,
    recurso: x.recurso,
    creadaEn: ms(x.creada_en),
    ultimoUso: ms(x.ultimo_uso),
    cerrada: !!x.cerrada_en,
  };
}

// ── El «Permitir» ───────────────────────────────────────────────────────────

/**
 * Lo que deja hecho el «Permitir», TODO o NADA: el programa (se apunta la
 * primera vez y se pone al día si su ficha cambió en el código), la conexión de
 * esta persona con este programa y el código de un solo uso que se le devuelve.
 * Si algo falla a medias no queda una conexión sin código ni un código sin
 * conexión. → { conexionId }
 */
async function conectar({ cliente, usuarioId, recurso, ip, codigo, segundosCodigo }) {
  return db.transaccion(async cli => {
    // Solo se reescribe si algo cambió: autorizar no es motivo para tocar la fila.
    await cli.query(
      `INSERT INTO ia_cliente (id, nombre, redirect_uris, autenticacion, web, creado_ip)
       VALUES ($1, $2, $3, 'none', $4, $5)
       ON CONFLICT (id) DO UPDATE
          SET nombre = EXCLUDED.nombre, redirect_uris = EXCLUDED.redirect_uris, web = EXCLUDED.web
        WHERE (ia_cliente.nombre, ia_cliente.redirect_uris, ia_cliente.web)
              IS DISTINCT FROM (EXCLUDED.nombre, EXCLUDED.redirect_uris, EXCLUDED.web)`,
      [cliente.id, cliente.nombre, cliente.redirectUris, cliente.web || null, ip || null]);
    const con = await cli.query(
      `INSERT INTO ia_conexion (usuario_id, cliente_id, recurso, creada_ip)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [usuarioId, cliente.id, recurso, ip || null]);
    const conexionId = num(con.rows[0].id);
    await cli.query(
      `INSERT INTO ia_codigo (huella, conexion_id, redirect_uri, reto, caduca_en)
       VALUES ($1, $2, $3, $4, now() + make_interval(secs => $5))`,
      [codigo.huella, conexionId, codigo.redirectUri, codigo.reto, segundosCodigo]);
    return { conexionId };
  });
}

// ── El código de un solo uso ────────────────────────────────────────────────

/**
 * Gasta el código si sigue libre y sin caducar. → { conexionId, redirectUri,
 * reto } o null (no existe, caducó o ya se usó: para saber cuál, `codigo()`).
 */
async function gastarCodigo(huella) {
  const r = await db.consulta(
    `UPDATE ia_codigo SET usado_en = now()
      WHERE huella = $1 AND usado_en IS NULL AND caduca_en > now()
     RETURNING conexion_id, redirect_uri, reto`, [huella]);
  const x = r.rows[0];
  return x ? { conexionId: num(x.conexion_id), redirectUri: x.redirect_uri, reto: x.reto } : null;
}

/** El código tal como está, gastado o no. → { conexionId, usado } o null. */
async function codigo(huella) {
  const r = await db.consulta(
    'SELECT conexion_id, usado_en IS NOT NULL AS usado FROM ia_codigo WHERE huella = $1', [huella]);
  const x = r.rows[0];
  return x ? { conexionId: num(x.conexion_id), usado: !!x.usado } : null;
}

// ── Los pases ───────────────────────────────────────────────────────────────

/**
 * Mete el par de pases nuevos (acceso + renovar) con su caducidad. Sin
 * `segundosRenovar` (null), el de renovar no caduca: 'infinity', que
 * PostgreSQL compara bien con now() y pg devuelve como Infinity.
 */
function insertarPases(q, { conexionId, acceso, renovar, segundosAcceso, segundosRenovar }) {
  return q(
    `INSERT INTO ia_token (huella, conexion_id, tipo, caduca_en) VALUES
       ($1, $3, 'acceso',  now() + make_interval(secs => $4)),
       ($2, $3, 'renovar', CASE WHEN $5::int IS NULL THEN 'infinity'::timestamptz
                                ELSE now() + make_interval(secs => $5::int) END)`,
    [acceso, renovar, conexionId, segundosAcceso, segundosRenovar]);
}

/** El primer par de pases de una conexión, tras canjear su código. */
async function emitirPases(datos) {
  await insertarPases(db.consulta, datos);
}

/**
 * Cambia un pase de renovar por un par nuevo, en una transacción: o se gasta el
 * viejo Y se emiten los nuevos, o nada (si fallara entre medias, el programa se
 * quedaría sin ninguno y habría que conectar otra vez). → true, o false si el
 * viejo ya no estaba libre (otro lo gastó a la vez).
 */
async function rotar({ huellaVieja, ...nuevos }) {
  return db.transaccion(async cli => {
    const r = await cli.query(
      `UPDATE ia_token SET usado_en = now()
        WHERE huella = $1 AND conexion_id = $2 AND tipo = 'renovar'
          AND usado_en IS NULL AND anulado_en IS NULL AND caduca_en > now()
       RETURNING huella`, [huellaVieja, nuevos.conexionId]);
    if (!r.rowCount) return false;
    await insertarPases(cli.query.bind(cli), nuevos);
    return true;
  });
}

/**
 * Un pase (de cualquier tipo) con su conexión y su programa, diga lo que diga
 * de él la base: si está usado, anulado o caducado lo decide quien pregunta,
 * porque cada caso se trata distinto (un pase de renovar usado dos veces cierra
 * la conexión; uno caducado, no). → ver aPase, o null.
 */
async function pase(huella) {
  const r = await db.consulta(
    `SELECT t.tipo, t.conexion_id,
            t.usado_en IS NOT NULL AS usado, t.anulado_en IS NOT NULL AS anulado,
            t.caduca_en > now() AS vigente, t.caduca_en,
            c.usuario_id, c.cliente_id, k.nombre AS cliente_nombre, c.recurso, c.creada_en,
            c.cerrada_en IS NOT NULL AS cerrada
       FROM ia_token t
       JOIN ia_conexion c ON c.id = t.conexion_id
       JOIN ia_cliente k ON k.id = c.cliente_id
      WHERE t.huella = $1`, [huella]);
  return aPase(r.rows[0]);
}

// ── Las conexiones ──────────────────────────────────────────────────────────

async function conexion(id) {
  const r = await db.consulta(
    `SELECT c.id, c.usuario_id, c.cliente_id, k.nombre AS cliente_nombre, c.recurso,
            c.creada_en, c.ultimo_uso, c.cerrada_en
       FROM ia_conexion c JOIN ia_cliente k ON k.id = c.cliente_id
      WHERE c.id = $1`, [id]);
  return aConexion(r.rows[0]);
}

/**
 * Las conexiones de alguien que siguen VIVAS: sin cerrar y con algún pase que
 * aún sirve (uno de acceso sin caducar, o uno de renovar sin usar ni caducar).
 * Sin lo segundo, cada vez que alguien vuelve a conectar su programa —que deja
 * la conexión de antes sin cerrar, porque el programa tira sus pases y no avisa—
 * le saldría otra fila más en Configuración, para siempre.
 */
async function conexionesVivas(usuarioId) {
  const r = await db.consulta(
    `SELECT c.id, c.usuario_id, c.cliente_id, k.nombre AS cliente_nombre, c.recurso,
            c.creada_en, c.ultimo_uso, c.cerrada_en
       FROM ia_conexion c JOIN ia_cliente k ON k.id = c.cliente_id
      WHERE c.usuario_id = $1 AND c.cerrada_en IS NULL
        AND EXISTS (SELECT 1 FROM ia_token t
                     WHERE t.conexion_id = c.id AND t.anulado_en IS NULL AND t.caduca_en > now()
                       AND (t.tipo = 'acceso' OR t.usado_en IS NULL))
      ORDER BY c.creada_en DESC
      LIMIT 50`, [usuarioId]);
  return r.rows.map(aConexion);
}

/**
 * Cierra una conexión y anula todos sus pases, en una transacción. Cerrar una
 * ya cerrada no cambia su fecha ni su motivo (el primero es el que cuenta),
 * pero sí vuelve a anular: así nunca queda un pase vivo de una conexión
 * cerrada. → cuántas conexiones se cerraron ahora (0 o 1).
 */
async function cerrarConexion(id, { motivo, porUsuarioId = null }) {
  return db.transaccion(async cli => {
    const r = await cli.query(
      `UPDATE ia_conexion SET cerrada_en = now(), cerrada_por = $2, motivo_cierre = $3
        WHERE id = $1 AND cerrada_en IS NULL`,
      [id, porUsuarioId, String(motivo || '').slice(0, 200)]);
    await cli.query(
      'UPDATE ia_token SET anulado_en = now() WHERE conexion_id = $1 AND anulado_en IS NULL', [id]);
    return r.rowCount;
  });
}

/** Apunta que la conexión se acaba de usar (para «último uso» en Configuración). */
async function tocarConexion(id) {
  await db.consulta('UPDATE ia_conexion SET ultimo_uso = now() WHERE id = $1 AND cerrada_en IS NULL', [id]);
}

module.exports = {
  conectar, gastarCodigo, codigo,
  emitirPases, rotar, pase,
  conexion, conexionesVivas, cerrarConexion, tocarConexion,
};
