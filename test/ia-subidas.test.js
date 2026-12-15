// ============================================================
// LOS FICHEROS QUE SUBE LA IA (15/12/2026, db/328)
// ============================================================
// La IA pide un enlace de un solo uso (pedir_enlace_subida), el programa sube
// el fichero con curl (PUT /ia/subida/<enlace>) y las familias lo usan con
// ficheros.service.ver (al preparar) y tomar (al hacer el cambio confirmado).
// Aquí: el tipo por los bytes, el enlace de un solo uso y con caducidad, los
// topes, que lo de otro no existe, que un fichero sirve para UN cambio, la
// limpieza, el límite por IP y el camino entero por el servidor MCP.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const path = require('path');
const express = require('express');

// ── oauth.service de mentira (como test/ia-mcp.test.js), ANTES del controlador ──
const pases = new Map();
const RE_LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
const OAUTH = path.join(__dirname, '..', 'modules', 'IA', 'oauth.service.js');
require.cache[OAUTH] = {
  id: OAUTH, filename: OAUTH, loaded: true,
  exports: {
    baseDe: req => (RE_LOCAL.test(String(req.headers.host || '')) ? 'http://' + req.headers.host : null),
    verificarPase: async (token, recurso) => {
      const p = pases.get(token);
      return p && recurso === p.recurso ? p : null;
    },
  },
};

const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const contexto = require('../services/contexto');
const limiteIntentos = require('../services/limiteIntentos');
const ficheros = require('../modules/IA/ficheros.service');
const subidas = require('../modules/IA/herramientas/subidas');
const mcp = require('../modules/IA/mcp.controller');
const mcpService = require('../modules/IA/mcp.service');

// Solo esta familia en el catálogo: las demás las escriben otros a la vez.
mcpService._conHerramientas([...subidas]);

// ── El servidor: como app.js (la subida fuera del parser JSON) ──────────────
const app = express();
const json = express.json({ limit: '2mb' });
app.use((req, res, next) => (req.path.startsWith('/ia/subida/') ? next() : json(req, res, next)));
app.use(contexto.middleware);
app.use(require('../modules/IA/subidas.controller'));
app.use(mcp.router, mcp.cuerpoRoto);
const srv = app.listen(0);
const URL_BASE = `http://127.0.0.1:${srv.address().port}`;
const RECURSO = URL_BASE + '/mcp';
after(() => srv.close());

// ── Ficheros de mentira (solo sus primeros bytes importan) ──────────────────
const relleno = n => Buffer.alloc(n, 0x20);
const PDF = Buffer.from('%PDF-1.4\n%prueba de la IA\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');
const JPEG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), relleno(40)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), relleno(40)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x20, 0, 0, 0]), Buffer.from('WEBPVP8 '), relleno(40)]);
const HEIC = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic'), relleno(40)]);
const DOCX = Buffer.concat([Buffer.from([0x50, 0x4B, 0x03, 0x04]), relleno(60)]);   // un zip (Word)
const HTML = Buffer.from('<!doctype html><html><body>no</body></html>');

const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const enlaceDe = url => url.split('/ia/subida/')[1];
const subir = (url, cuerpo, tipo = 'application/pdf', metodo = 'PUT') =>
  fetch(url, { method: metodo, headers: tipo ? { 'Content-Type': tipo } : {}, body: cuerpo });

// limiteIntentos va en memoria y por IP: cada prueba empieza limpia.
function olvidarIp() {
  for (const ip of ['127.0.0.1', '::ffff:127.0.0.1', '::1']) limiteIntentos.limpiar('ia-subida-ip:' + ip);
}

let nPase = 0;
/** Una persona con su conexión de IA (y un pase para el servidor MCP). */
async function conectada({ consulta, fabrica }, { rol = 'oficina', llaves = ['/ia'] } = {}) {
  const u = await fabrica.usuario({ rol });
  for (const k of llaves) await consulta('INSERT INTO usuario_permiso (usuario_id, clave) VALUES ($1, $2)', [u.id, k]);
  await consulta(`INSERT INTO ia_cliente (id, nombre, redirect_uris) VALUES ('https://programa.invalid/cliente', 'Programa de prueba',
                  ARRAY['http://localhost/callback']) ON CONFLICT (id) DO NOTHING`);
  const conexionId = Number((await consulta(
    `INSERT INTO ia_conexion (usuario_id, cliente_id, recurso) VALUES ($1, 'https://programa.invalid/cliente', $2) RETURNING id`,
    [u.id, RECURSO])).rows[0].id);
  const pase = `tcia_at_subidas${++nPase}`;
  pases.set(pase, {
    recurso: RECURSO,
    conexion: { id: conexionId, clienteId: 'https://programa.invalid/cliente', clienteNombre: 'Programa de prueba' },
    usuario: { id: u.id, nombre: u.nombre, apellidos: u.apellidos, email: u.email, rol, accesoTotal: false },
    expiraEn: Math.floor(Date.now() / 1000) + 3600,
  });
  // El `quien` que monta mcp.service para esta persona (lo justo para el servicio).
  const quien = { usuarioId: u.id, conexionId, base: URL_BASE, rol, nombre: u.nombre, puede: () => true };
  return { u, quien, conexionId, pase };
}

/** pedir_enlace_subida como la corre el núcleo: «propia», fuera del solo lectura. */
const pedir = (quien, args) => contexto.correr({ usuarioId: quien.usuarioId, origen: 'ia · pedir_enlace_subida' },
  () => subidas.find(h => h.nombre === 'pedir_enlace_subida').ejecutar(args, quien));
/** Como corre el `preparar` de una familia: en solo lectura. */
const enSoloLectura = (quien, fn) => contexto.correr({ usuarioId: quien.usuarioId, origen: 'ia · prueba', soloLectura: true }, fn);
/** Como corre el `ejecutar` de un cambio confirmado. */
const enCambio = (quien, fn) => contexto.correr({ usuarioId: quien.usuarioId, origen: 'ia · prueba' }, fn);

async function propuesta(consulta, { usuarioId, conexionId, estado = 'ejecutando' }) {
  return Number((await consulta(
    `INSERT INTO ia_propuesta (conexion_id, usuario_id, herramienta, resumen, caduca_en, estado)
     VALUES ($1, $2, 'subir_documento_prueba', 'Subir un documento de prueba', now() + interval '15 minutes', $3) RETURNING id`,
    [conexionId, usuarioId, estado])).rows[0].id);
}

// ── Las pruebas ─────────────────────────────────────────────────────────────

test('el tipo se decide por los bytes: PDF, JPEG, PNG, WEBP y HEIC sí; Word, HTML o nada, no', () => {
  assert.equal(ficheros.tipoPorBytes(PDF), 'application/pdf');
  assert.equal(ficheros.tipoPorBytes(JPEG), 'image/jpeg');
  assert.equal(ficheros.tipoPorBytes(PNG), 'image/png');
  assert.equal(ficheros.tipoPorBytes(WEBP), 'image/webp');
  assert.equal(ficheros.tipoPorBytes(HEIC), 'image/heic');
  assert.equal(ficheros.tipoPorBytes(Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmif1'), relleno(20)])), 'image/heif');
  assert.equal(ficheros.tipoPorBytes(Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypavif'), relleno(20)])), null, 'AVIF no');
  assert.equal(ficheros.tipoPorBytes(DOCX), null);
  assert.equal(ficheros.tipoPorBytes(HTML), null);
  assert.equal(ficheros.tipoPorBytes(Buffer.alloc(0)), null);
  assert.equal(ficheros.tipoPorBytes(Buffer.from('%PDF')), null, 'demasiado corto');
});

test('pedir el enlace: la fila guarda la HUELLA del enlace, no el enlace; comando listo y caducidades', () => conBase(async h => {
  ficheros._ajustar(null);
  const { u, quien, conexionId } = await conectada(h);
  const r = await pedir(quien, { nombre: 'C:\\Documentos\\dni prueba.pdf' });
  assert.equal(r.nombre, 'dni prueba.pdf', 'sin la carpeta');
  assert.equal(r.tipo, 'application/pdf');
  assert.ok(r.url.startsWith(`${URL_BASE}/ia/subida/tcia_sub_`), r.url);
  const enlace = enlaceDe(r.url);
  assert.match(enlace, /^tcia_sub_[A-Za-z0-9_-]{43}$/);
  assert.ok(r.comando.includes(`"${r.url}"`) && r.comando.includes('Content-Type: application/pdf') && r.comando.startsWith('curl -sS --fail -X PUT'));
  assert.ok(r.comando_powershell.startsWith('curl.exe '));
  assert.match(r.como, /no pasa por la conversación/);
  assert.match(r.caduca_en, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);

  const f = (await h.consulta('SELECT * FROM ia_fichero WHERE id = $1', [r.fichero_id])).rows[0];
  assert.equal(Number(f.usuario_id), u.id);
  assert.equal(Number(f.conexion_id), conexionId);
  assert.equal(f.huella_enlace, sha(enlace), 'solo la huella');
  assert.ok(!Object.values(f).some(v => String(v).includes(enlace)), 'el enlace no está en claro en ninguna columna');
  assert.equal(f.contenido, null);
  const horas = (await h.consulta('SELECT extract(epoch FROM caduca_en - creado_en) / 3600 AS h FROM ia_fichero WHERE id = $1', [r.fichero_id])).rows[0].h;
  assert.equal(Math.round(Number(horas)), 24, 'el fichero dura 24 h; el enlace, 15 min');

  // Un tipo que se sabe que no vale se dice antes de subir nada.
  await assert.rejects(pedir(quien, { nombre: 'contrato.docx' }), e => e.paraLaIA && /PDF, JPEG, PNG, WEBP o HEIC/.test(e.message));
  // Sin extensión, el comando va con octet-stream y el ERP decide por los bytes.
  assert.equal((await pedir(quien, { nombre: 'foto' })).tipo, 'application/octet-stream');
  assert.equal((await pedir(quien, { nombre: 'foto', tipo_mime: 'image/png' })).tipo, 'image/png');
}));

test('pedir el enlace escribe en ia_fichero: por eso es «propia» y en solo lectura no podría', () => conBase(async h => {
  ficheros._ajustar(null);
  const { quien } = await conectada(h);
  assert.equal(subidas.find(x => x.nombre === 'pedir_enlace_subida').propia, true);
  assert.equal(subidas.find(x => x.nombre === 'ver_fichero_subido').propia, undefined, 'ver solo lee');
  await assert.rejects(enSoloLectura(quien, () => ficheros.pedirEnlace({ quien, nombre: 'a.pdf' })), /Solo lectura/);
}));

test('la conexión tiene que ser suya y estar abierta; y hay un tope de ficheros a medias', () => conBase(async h => {
  const a = await conectada(h);
  const b = await conectada(h);
  await assert.rejects(pedir({ ...a.quien, conexionId: b.conexionId }, { nombre: 'a.pdf' }), /La conexión del programa ya no vale/);
  await h.consulta('UPDATE ia_conexion SET cerrada_en = now() WHERE id = $1', [b.conexionId]);
  await assert.rejects(pedir(b.quien, { nombre: 'a.pdf' }), /ya no vale/);

  ficheros._ajustar({ maxVivos: 2 });
  try {
    await pedir(a.quien, { nombre: 'uno.pdf' });
    await pedir(a.quien, { nombre: 'dos.pdf' });
    await assert.rejects(pedir(a.quien, { nombre: 'tres.pdf' }), e => e.paraLaIA && /el tope es 2/.test(e.message));
  } finally { ficheros._ajustar(null); }
}));

test('subir: un PDF entra con su tamaño, su tipo real y su huella; el enlace sirve UNA vez', () => conBase(async h => {
  ficheros._ajustar(null);
  olvidarIp();
  const { quien } = await conectada(h);
  const r = await pedir(quien, { nombre: 'parte.pdf' });
  // El tipo lo deciden los bytes, no la cabecera (aquí dice otra cosa).
  const res = await subir(r.url, PDF, 'application/octet-stream');
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.deepEqual([j.ok, j.fichero_id, j.mime, j.tamano, j.nombre], [true, r.fichero_id, 'application/pdf', PDF.length, 'parte.pdf']);
  const f = (await h.consulta('SELECT contenido, tamano, mime, huella, subido_en FROM ia_fichero WHERE id = $1', [r.fichero_id])).rows[0];
  assert.ok(Buffer.from(f.contenido).equals(PDF));
  assert.equal(f.huella, sha(PDF));
  assert.ok(f.subido_en);

  const otra = await subir(r.url, JPEG, 'image/jpeg');
  assert.equal(otra.status, 410);
  assert.match((await otra.json()).error, /ya se usó/);
  assert.ok(Buffer.from((await h.consulta('SELECT contenido FROM ia_fichero WHERE id = $1', [r.fichero_id])).rows[0].contenido).equals(PDF),
    'la segunda subida no pisa la primera');
}));

test('subir: tipos malos (415, el enlace sigue valiendo), demasiado grande (413), vacío, caducado, inventado y GET', () => conBase(async h => {
  ficheros._ajustar(null);
  olvidarIp();
  const { quien } = await conectada(h);
  const r = await pedir(quien, { nombre: 'dni.pdf' });

  for (const malo of [DOCX, HTML]) {
    const res = await subir(r.url, malo, 'application/pdf');
    assert.equal(res.status, 415);
    assert.match((await res.json()).error, /no es un PDF, JPEG, PNG, WEBP o HEIC/);
  }
  const vacio = await subir(r.url, Buffer.alloc(0));
  assert.equal(vacio.status, 400);
  // Sin Content-Type (lo que manda curl si se olvida -H): llegan los bytes igual.
  const sinTipo = await subir(r.url, PNG, null);
  assert.equal(sinTipo.status, 200, 'después de los malos, el enlace sigue valiendo para el bueno');
  assert.equal((await sinTipo.json()).mime, 'image/png');

  ficheros._ajustar({ maxBytes: 1000 });
  try {
    const r2 = await pedir(quien, { nombre: 'grande.pdf' });
    const grande = await subir(r2.url, Buffer.concat([PDF, relleno(2000)]));
    assert.equal(grande.status, 413);
    assert.match((await grande.json()).error, /pasa de/);
  } finally { ficheros._ajustar(null); }

  const r3 = await pedir(quien, { nombre: 'tarde.pdf' });
  await h.consulta(`UPDATE ia_fichero SET creado_en = now() - interval '16 minutes' WHERE id = $1`, [r3.fichero_id]);
  const tarde = await subir(r3.url, PDF);
  assert.equal(tarde.status, 410);
  assert.match((await tarde.json()).error, /caducó/);

  const inventado = await subir(`${URL_BASE}/ia/subida/tcia_sub_${'A'.repeat(43)}`, PDF);
  assert.equal(inventado.status, 404);
  const mal = await subir(`${URL_BASE}/ia/subida/cualquier-cosa`, PDF);
  assert.equal(mal.status, 404);
  const get = await fetch(r3.url);
  assert.equal(get.status, 405);
  assert.equal(get.headers.get('allow'), 'PUT');
  olvidarIp();
}));

test('subir: 8 enlaces que no valen desde una IP la bloquean 15 min (429)', () => conBase(async h => {
  ficheros._ajustar(null);
  olvidarIp();
  const { quien } = await conectada(h);
  const bueno = await pedir(quien, { nombre: 'bueno.pdf' });
  for (let i = 0; i < 8; i++) {
    const res = await subir(`${URL_BASE}/ia/subida/tcia_sub_${String(i).repeat(43)}`, PDF);
    assert.equal(res.status, 404);
  }
  const bloqueada = await subir(bueno.url, PDF);
  assert.equal(bloqueada.status, 429);
  assert.ok(Number(bloqueada.headers.get('retry-after')) > 0);
  assert.equal((await h.consulta('SELECT subido_en FROM ia_fichero WHERE id = $1', [bueno.fichero_id])).rows[0].subido_en, null);
  olvidarIp();
  assert.equal((await subir(bueno.url, PDF)).status, 200);
}));

test('ver (para preparar, en solo lectura) y tomar (para el cambio): solo lo suyo, UN cambio, y los fallos legibles', () => conBase(async h => {
  ficheros._ajustar(null);
  olvidarIp();
  const ana = await conectada(h);
  const otro = await conectada(h);
  const r = await pedir(ana.quien, { nombre: 'dni.pdf' });

  await assert.rejects(enSoloLectura(ana.quien, () => ficheros.ver(r.fichero_id, ana.quien)),
    e => e.paraLaIA && /todavía no se ha subido/.test(e.message));
  assert.equal((await subir(r.url, PDF)).status, 200);

  // ver corre en solo lectura (como el `preparar` de las familias): la guarda no salta.
  const v = await enSoloLectura(ana.quien, () => ficheros.ver(r.fichero_id, ana.quien));
  assert.deepEqual(Object.keys(v).sort(), ['id', 'mime', 'nombre', 'subido', 'tamano']);
  assert.deepEqual([v.id, v.nombre, v.mime, v.tamano], [r.fichero_id, 'dni.pdf', 'application/pdf', PDF.length]);
  assert.match(v.subido, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);

  // Lo de otra persona no existe (ni para verlo ni para tomarlo).
  await assert.rejects(ficheros.ver(r.fichero_id, otro.quien), e => e.paraLaIA && /No tienes ningún fichero subido con el número/.test(e.message));
  await assert.rejects(enCambio(otro.quien, () => ficheros.tomar(r.fichero_id, otro.quien, null)), /No tienes ningún fichero/);
  await assert.rejects(ficheros.ver('abc', ana.quien), /no es el número de un fichero/);

  // tomar: el contenido, y queda usado por ESE cambio.
  const p1 = await propuesta(h.consulta, { usuarioId: ana.u.id, conexionId: ana.conexionId });
  const t = await enCambio(ana.quien, () => ficheros.tomar(r.fichero_id, { ...ana.quien, propuestaId: p1 }));
  assert.ok(Buffer.isBuffer(t.contenido) && t.contenido.equals(PDF));
  assert.deepEqual([t.nombre, t.mime], ['dni.pdf', 'application/pdf']);
  const f = (await h.consulta('SELECT usado_en, propuesta_id FROM ia_fichero WHERE id = $1', [r.fichero_id])).rows[0];
  assert.ok(f.usado_en);
  assert.equal(Number(f.propuesta_id), p1, 'la propuesta sale de quien.propuestaId si no se da');
  // El mismo cambio puede volver a tomarlo (un reintento dentro de su ejecución)…
  assert.ok((await enCambio(ana.quien, () => ficheros.tomar(r.fichero_id, ana.quien, p1))).contenido.equals(PDF));
  // …otro cambio, no; y ver ya dice que se usó.
  const p2 = await propuesta(h.consulta, { usuarioId: ana.u.id, conexionId: ana.conexionId });
  await assert.rejects(enCambio(ana.quien, () => ficheros.tomar(r.fichero_id, ana.quien, p2)),
    e => e.paraLaIA && new RegExp(`ya se usó en el cambio ${p1}`).test(e.message));
  await assert.rejects(ficheros.ver(r.fichero_id, ana.quien), /ya se usó/);

  // Caducado: el fichero dura 24 h.
  const r2 = await pedir(ana.quien, { nombre: 'foto.jpg' });
  assert.equal((await subir(r2.url, JPEG, 'image/jpeg')).status, 200);
  await h.consulta(`UPDATE ia_fichero SET caduca_en = now() - interval '1 second' WHERE id = $1`, [r2.fichero_id]);
  await assert.rejects(ficheros.ver(r2.fichero_id, ana.quien), e => e.paraLaIA && /caducó/.test(e.message));
  await assert.rejects(enCambio(ana.quien, () => ficheros.tomar(r2.fichero_id, ana.quien, p2)), /caducó/);

  // Un enlace que caducó sin subirse.
  const r3 = await pedir(ana.quien, { nombre: 'nunca.pdf' });
  await h.consulta(`UPDATE ia_fichero SET creado_en = now() - interval '20 minutes' WHERE id = $1`, [r3.fichero_id]);
  await assert.rejects(ficheros.ver(r3.fichero_id, ana.quien), /nunca llegó a subirse/);
}));

test('la limpieza perezosa borra el contenido de lo caducado y de lo usado por un cambio ya terminado (no el de uno en marcha)', () => conBase(async h => {
  ficheros._ajustar(null);
  olvidarIp();
  const { u, quien, conexionId } = await conectada(h);
  const usadoTerminado = await pedir(quien, { nombre: 'a.pdf' });
  const usadoEnMarcha = await pedir(quien, { nombre: 'b.pdf' });
  const caducado = await pedir(quien, { nombre: 'c.pdf' });
  const vivo = await pedir(quien, { nombre: 'd.pdf' });
  for (const r of [usadoTerminado, usadoEnMarcha, caducado, vivo]) assert.equal((await subir(r.url, PDF)).status, 200);
  const hecha = await propuesta(h.consulta, { usuarioId: u.id, conexionId });
  const enMarcha = await propuesta(h.consulta, { usuarioId: u.id, conexionId });
  await enCambio(quien, () => ficheros.tomar(usadoTerminado.fichero_id, quien, hecha));
  await enCambio(quien, () => ficheros.tomar(usadoEnMarcha.fichero_id, quien, enMarcha));
  await h.consulta(`UPDATE ia_propuesta SET estado = 'hecha', datos = NULL WHERE id = $1`, [hecha]);
  await h.consulta(`UPDATE ia_fichero SET caduca_en = now() - interval '1 second' WHERE id = $1`, [caducado.fichero_id]);

  await pedir(quien, { nombre: 'e.pdf' });   // pedir un enlace limpia
  const tiene = async r => (await h.consulta('SELECT contenido IS NOT NULL AS t, nombre, tamano FROM ia_fichero WHERE id = $1', [r.fichero_id])).rows[0];
  assert.equal((await tiene(usadoTerminado)).t, false);
  assert.equal((await tiene(caducado)).t, false);
  assert.equal((await tiene(usadoEnMarcha)).t, true, 'el de un cambio que se está haciendo no se toca');
  assert.equal((await tiene(vivo)).t, true);
  const queda = await tiene(usadoTerminado);
  assert.deepEqual([queda.nombre, queda.tamano], ['a.pdf', PDF.length], 'la fila se queda: quién subió qué');
}));

test('por el servidor MCP: la IA pide el enlace, el programa sube con PUT y la IA ve que llegó; otra persona no lo ve', () => conBase(async h => {
  ficheros._ajustar(null);
  mcpService._ajustar(null);
  olvidarIp();
  const ana = await conectada(h);
  const sinLlave = await conectada(h, { llaves: [] });
  const otro = await conectada(h);
  const cliente = async pase => {
    const c = new Client({ name: 'cliente-de-prueba', version: '1.0.0' });
    await c.connect(new StreamableHTTPClientTransport(new URL(RECURSO), { requestInit: { headers: { Authorization: 'Bearer ' + pase } } }));
    return c;
  };
  let deAna = null;
  const c = await cliente(ana.pase);
  try {
    const lista = (await c.listTools()).tools.map(t => t.name).sort();
    assert.deepEqual(lista, ['pedir_enlace_subida', 'ver_fichero_subido']);
    const r1 = await c.callTool({ name: 'pedir_enlace_subida', arguments: { nombre: 'dni.pdf' } });
    assert.ok(!r1.isError, r1.content[0].text);
    const enlace = JSON.parse(r1.content[0].text);
    deAna = enlace.fichero_id;
    assert.ok(enlace.url.startsWith(`${URL_BASE}/ia/subida/`), 'la dirección por la que habla el programa');

    const sube = await subir(enlace.url, PDF);
    assert.equal(sube.status, 200);
    const r2 = await c.callTool({ name: 'ver_fichero_subido', arguments: { fichero_id: enlace.fichero_id } });
    assert.ok(!r2.isError, r2.content[0].text);
    const visto = JSON.parse(r2.content[0].text);
    assert.deepEqual([visto.listo, visto.mime, visto.tipo, visto.tamano], [true, 'application/pdf', 'PDF', PDF.length]);

    // El rastro guarda lo que pidió la IA, nunca el enlace.
    const rastro = (await h.consulta(`SELECT herramienta, resultado, argumentos::text AS a FROM ia_llamada WHERE usuario_id = $1 ORDER BY id`,
      [ana.u.id])).rows;
    assert.deepEqual(rastro.map(x => [x.herramienta, x.resultado]), [['pedir_enlace_subida', 'ok'], ['ver_fichero_subido', 'ok']]);
    assert.ok(!rastro.some(x => String(x.a).includes(enlaceDe(enlace.url))));
  } finally { await c.close(); }

  const co = await cliente(otro.pase);
  try {
    const ajeno = await co.callTool({ name: 'ver_fichero_subido', arguments: { fichero_id: deAna } });
    assert.ok(ajeno.isError);
    assert.match(ajeno.content[0].text, /No tienes ningún fichero subido/);
  } finally { await co.close(); }

  const cs = await cliente(sinLlave.pase);
  try {
    assert.deepEqual((await cs.listTools()).tools, [], 'sin la llave /ia no se ofrecen');
  } finally { await cs.close(); }
}));
