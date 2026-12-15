// ============================================================
// LA IA HACE CAMBIOS, PERO SOLO LOS QUE LA PERSONA CONFIRMA (db/328)
// ============================================================
// Camilo, 14/12/2026: «que permita todas esas cosas si el usuario tiene los
// permisos, pero siempre preguntando antes de hacerlo». El camino entero, con
// una familia de prueba inyectada en el catálogo:
//   tools/call de una herramienta que escribe → su `preparar` en solo lectura
//   → una propuesta en ia_propuesta → la persona dice que sí (confirmar_cambio
//   en el chat de Claude Code, o «Confirmar» en /ia/cambios) → su `ejecutar`,
//   firmado con la persona en el libro de auditoría.
// Y todo lo que NO tiene que pasar: un resumen distinto, otra persona, otra
// conexión, caducado, dos veces, sin permiso, Codex confirmando en el chat.
//
// El pase (OAuth) no se prueba aquí: oauth.service se SUSTITUYE, como en
// test/ia-mcp.test.js. Los avisos al móvil tampoco salen: notificacionesPush
// se sustituye por uno que apunta lo que se le pide.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const express = require('express');

// ── oauth.service de mentira, ANTES de cargar el controlador ────────────────
const pases = new Map();   // pase → { recurso, conexion, usuario, expiraEn }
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

// ── Los avisos al móvil, apuntados y no mandados ────────────────────────────
const push = require('../services/notificacionesPush');
const avisos = [];
push.enviar = async (ids, datos) => { avisos.push({ ids, datos }); return { dispositivos: 0, enviados: 0, fallidos: 0, bajas: 0 }; };

const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const contexto = require('../services/contexto');
const contadores = require('../services/contadores');
const permisos = require('../services/permisos');
const db = require('../services/db');
const libro = require('../services/libro');
const mcp = require('../modules/IA/mcp.controller');
const mcpService = require('../modules/IA/mcp.service');
const propuestas = require('../modules/IA/propuestas.service');
const { fallo } = require('../modules/IA/herramientas/apoyo');
const nucleo = require('../modules/IA/herramientas/nucleo');
const cambios = require('../modules/IA/herramientas/cambios');

const CLAUDE = 'https://claude.ai/oauth/claude-code-client-metadata';
const CODEX = 'https://chatgpt.com/oauth/codex/client.json';

// ── La familia de prueba ────────────────────────────────────────────────────
// Renombra a un usuario: la tabla `usuario` está en el libro de auditoría, así
// que se ve quién firmó el cambio. `escondida` hace que `preparar` intente
// escribir (la guarda lo tiene que parar); `fallar`, que `ejecutar` falle.
const RENOMBRAR = {
  nombre: 'renombrar_prueba', titulo: 'Renombrar (prueba)',
  descripcion: 'Cambia el nombre de un usuario. Prepara el cambio: no se hace hasta que la persona lo confirma.',
  ruta: ['POST', '/plantilla/api/prueba'],
  escribe: true,
  entrada: {
    type: 'object',
    properties: {
      usuario_id: { type: 'integer', minimum: 1 },
      nombre: { type: 'string', minLength: 1, maxLength: 60 },
      escondida: { type: 'boolean' },
      fallar: { type: 'string', enum: ['negocio', 'dentro'] },
    },
    required: ['usuario_id', 'nombre'], additionalProperties: false,
  },
  async preparar({ usuario_id: id, nombre, escondida, fallar }) {
    if (escondida) await db.consulta('UPDATE usuario SET nombre = $1 WHERE id = $2', ['Escrito a escondidas', id]);
    const r = await db.consulta('SELECT nombre FROM usuario WHERE id = $1', [id]);
    if (!r.rows[0]) throw fallo(`No hay ningún usuario con el id ${id}`);
    return {
      resumen: `Cambiar el nombre de «${r.rows[0].nombre}» (usuario ${id}) a «${nombre}».`,
      detalle: { antes: r.rows[0].nombre, despues: nombre },
      datos: { id, nombre, fallar: fallar || null },
    };
  },
  async ejecutar(datos, quien) {
    if (datos.fallar === 'negocio') throw fallo('Ese usuario ya no se puede renombrar');
    if (datos.fallar === 'dentro') throw new Error('relation "secreta" does not exist');
    const c = contexto.actual();
    await db.consulta('UPDATE usuario SET nombre = $1 WHERE id = $2', [datos.nombre, datos.id]);
    return { hecho: `Nombre cambiado a ${datos.nombre}`, origen: c.origen, motivo: c.motivo, soloLectura: !!c.soloLectura,
      usuarioId: c.usuarioId, propuestaId: quien.propuestaId };
  },
};
// Lo que la pantalla solo deja al desarrollador (puedeUsar), sin llave propia.
const SOLO_DEV = {
  nombre: 'solo_desarrollador_prueba', titulo: 'Solo el desarrollador (prueba)',
  descripcion: 'Una acción del desarrollador.', ruta: ['POST', '/configuracion'], escribe: true,
  puedeUsar: q => q.rol === 'desarrollador',
  entrada: { type: 'object', properties: {}, additionalProperties: false },
  async preparar() { return { resumen: 'Hacer la cosa del desarrollador.', datos: {} }; },
  async ejecutar() { return { hecho: 'Hecha la cosa del desarrollador' }; },
};
// Su servicio firma la transacción a mano con el origen de SU pantalla, como
// hacen muchos (libro.conFirma): el libro tiene que seguir diciendo que lo pidió la IA.
const FIRMA_A_MANO = {
  nombre: 'renombrar_a_mano_prueba', titulo: 'Renombrar a mano (prueba)',
  descripcion: 'Igual, pero su servicio firma a mano.', ruta: ['POST', '/plantilla/api/prueba'], escribe: true,
  entrada: { type: 'object', properties: { usuario_id: { type: 'integer', minimum: 1 }, nombre: { type: 'string', minLength: 1 } },
    required: ['usuario_id', 'nombre'], additionalProperties: false },
  async preparar({ usuario_id: id, nombre }) {
    return { resumen: `Renombrar a mano al usuario ${id} como «${nombre}».`, datos: { id, nombre } };
  },
  async ejecutar(datos, quien) {
    await libro.conFirma({ usuarioId: quien.usuarioId, origen: 'pantalla de prueba', motivo: 'lo pide la pantalla' },
      cli => cli.query('UPDATE usuario SET nombre = $1 WHERE id = $2', [datos.nombre, datos.id]));
    return { hecho: 'Renombrado a mano' };
  },
};
// Un `preparar` mal hecho (sin resumen): es un fallo de la herramienta, no de la IA.
const MAL_HECHA = {
  nombre: 'mal_hecha_prueba', titulo: 'Mal hecha', descripcion: 'No devuelve resumen.', ruta: ['POST', '/configuracion'], escribe: true,
  entrada: { type: 'object', properties: {}, additionalProperties: false },
  async preparar() { return { datos: { x: 1 } }; },
  async ejecutar() { return { hecho: 'nunca' }; },
};
mcpService._conHerramientas([...nucleo, ...cambios, RENOMBRAR, FIRMA_A_MANO, SOLO_DEV, MAL_HECHA]);

// ── El servidor MCP y la pantalla /ia/cambios ───────────────────────────────
const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(contexto.middleware);
app.use(mcp.router, mcp.cuerpoRoto);
// La pantalla, con la persona que diga la cabecera (como la dejaría cargarSesion)
// y `render` contestando en JSON: aquí se prueba el controlador, no el EJS.
app.use((req, res, next) => {
  const id = Number(req.get('x-usuario') || 0);
  if (id) { req.usuario = { id }; contexto.poner({ usuarioId: id }); }
  res.render = (vista, datos) => res.json({ vista, datos });
  next();
});
app.use('/ia', require('../modules/IA/cambios.controller'));
const srv = app.listen(0);
const URL_BASE = `http://127.0.0.1:${srv.address().port}`;
const RECURSO = URL_BASE + '/mcp';
after(() => srv.close());

let nPase = 0;
/** Un pase nuevo para una persona y una conexión (otra conexión = otro «Permitir»). */
async function conexionDe({ consulta }, u, { programa = 'claude', rol = 'oficina' } = {}) {
  const [clienteId, clienteNombre] = programa === 'codex' ? [CODEX, 'Codex'] : [CLAUDE, 'Claude Code'];
  await consulta(`INSERT INTO ia_cliente (id, nombre, redirect_uris) VALUES ($1, $2, ARRAY['http://localhost/callback'])
                  ON CONFLICT (id) DO NOTHING`, [clienteId, clienteNombre]);
  const con = (await consulta('INSERT INTO ia_conexion (usuario_id, cliente_id, recurso) VALUES ($1, $2, $3) RETURNING id',
    [u.id, clienteId, RECURSO])).rows[0];
  const accesoTotal = (await consulta('SELECT acceso_total FROM rol WHERE codigo = $1', [rol])).rows[0].acceso_total;
  const pase = `tcia_at_cambios${++nPase}`;
  pases.set(pase, {
    recurso: RECURSO,
    conexion: { id: Number(con.id), clienteId, clienteNombre },
    usuario: { id: u.id, nombre: u.nombre, apellidos: u.apellidos, email: u.email, rol, accesoTotal: !!accesoTotal },
    expiraEn: Math.floor(Date.now() / 1000) + 3600,
  });
  return { pase, conexionId: Number(con.id) };
}

/** Una persona de fábrica con sus llaves (y '/ia', la de conectar) y su conexión. */
async function conectada(h, { rol = 'oficina', llaves = ['/plantilla'], nombre, programa = 'claude' } = {}) {
  const u = await h.fabrica.usuario({ rol, nombre });
  for (const k of ['/ia', ...llaves]) await h.consulta('INSERT INTO usuario_permiso (usuario_id, clave) VALUES ($1, $2)', [u.id, k]);
  return { u, ...(await conexionDe(h, u, { programa, rol })) };
}

async function cliente(pase) {
  const c = new Client({ name: 'cliente-de-prueba', version: '1.0.0' });
  await c.connect(new StreamableHTTPClientTransport(new URL(RECURSO), { requestInit: { headers: { Authorization: 'Bearer ' + pase } } }));
  return c;
}
/** Una llamada con su propio cliente (una petición nueva, como cada mensaje del programa). */
async function llamar(pase, name, args = {}) {
  const c = await cliente(pase);
  try { return await c.callTool({ name, arguments: args }); } finally { await c.close(); }
}
const texto = r => r.content[0].text;
const json = r => JSON.parse(texto(r));

/** Prepara un renombrado y devuelve lo que vio la IA. */
async function preparar(pase, args) {
  const r = await llamar(pase, 'renombrar_prueba', args);
  assert.ok(!r.isError, `preparar no debería fallar: ${texto(r)}`);
  return json(r);
}

/** La pantalla /ia/cambios como una persona con sesión. */
const erp = (usuarioId, ruta, { metodo = 'GET' } = {}) => fetch(URL_BASE + ruta, {
  method: metodo, headers: { 'x-usuario': String(usuarioId), Accept: 'application/json', 'Content-Type': 'application/json' },
  body: metodo === 'GET' ? undefined : '{}',
}).then(async r => ({ estado: r.status, json: await r.json() }));

const fila = async (consulta, id) => (await consulta(
  'SELECT estado, canal, datos, error, resultado, argumentos, resuelta_en, conexion_id, usuario_id FROM ia_propuesta WHERE id = $1', [id])).rows[0];
const nombreDe = async (consulta, id) => (await consulta('SELECT nombre FROM usuario WHERE id = $1', [id])).rows[0].nombre;
const sinConsola = async fn => {
  const e = console.error;
  console.error = () => {};
  try { return await fn(); } finally { console.error = e; }
};
const limpio = () => { mcpService._ajustar(null); propuestas._ajustar(null); avisos.length = 0; };

// ── Las pruebas ─────────────────────────────────────────────────────────────

test('el catálogo de verdad: confirmar_cambio lleva requiresUserInteraction (true, JSON) y las tres son del núcleo', () => {
  const todas = require('../modules/IA/herramientas').todas();
  const c = todas.find(h => h.nombre === 'confirmar_cambio');
  assert.equal(c.familia, 'cambios');
  assert.equal(c.propia, true);
  assert.strictEqual(c.meta['anthropic/requiresUserInteraction'], true);
  assert.deepEqual(c.anotaciones, { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true });
  for (const n of ['cancelar_cambio', 'estado_cambio']) {
    const h = todas.find(x => x.nombre === n);
    assert.ok(h && h.propia && !h.escribe && !(h.meta || {})['anthropic/requiresUserInteraction'], n);
  }
  assert.equal(propuestas.confirmaEnElChat(CLAUDE), true);
  assert.equal(propuestas.confirmaEnElChat(CODEX), false, 'Codex no garantiza que pregunte: confirma en el ERP');
});

test('preparar: no escribe nada del ERP, guarda la propuesta y le dice a la IA cómo se confirma (Claude Code)', () => conBase(async h => {
  limpio();
  const { u, pase, conexionId } = await conectada(h);
  const otro = await h.fabrica.usuario({ nombre: 'Antiguo' });
  const c = await cliente(pase);
  try {
    // tools/list: la que prepara se anuncia sin cambios en el ERP; confirmar_cambio, destructiva y con su _meta.
    const lista = (await c.listTools()).tools;
    const ren = lista.find(t => t.name === 'renombrar_prueba');
    assert.deepEqual(ren.annotations, { title: 'Renombrar (prueba)', readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false });
    const conf = lista.find(t => t.name === 'confirmar_cambio');
    assert.deepEqual(conf.annotations, { title: 'Confirmar un cambio preparado', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true });
    assert.deepEqual(conf._meta, { 'anthropic/requiresUserInteraction': true, 'anthropic/alwaysLoad': true });
    assert.ok(lista.some(t => t.name === 'estado_cambio') && lista.some(t => t.name === 'cancelar_cambio'));
    assert.ok(!lista.some(t => t.name === 'solo_desarrollador_prueba'), 'lo que su pantalla no le deja (puedeUsar), ni se ofrece');
  } finally { await c.close(); }

  const r = await preparar(pase, { usuario_id: otro.id, nombre: 'Nuevo' });
  assert.equal(r.estado, 'pendiente');
  assert.equal(r.resumen, `Cambiar el nombre de «Antiguo» (usuario ${otro.id}) a «Nuevo».`);
  assert.deepEqual(r.detalle, { antes: 'Antiguo', despues: 'Nuevo' });
  assert.equal(r.enlace, `${URL_BASE}/ia/cambios/${r.propuesta_id}`);
  assert.match(r.como_confirmar, /^Todavía no se ha hecho nada\. Enseña el resumen a la persona y, si dice que sí, llama a confirmar_cambio con propuesta_id y este resumen exacto: Claude Code le pedirá que lo apruebe/);
  assert.match(r.caduca_en, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.ok(r.minutos_para_caducar >= 14 && r.minutos_para_caducar <= 15);
  assert.ok(!('datos' in r), 'lo que hace falta para ejecutar no se le da a la IA');

  assert.equal(await nombreDe(h.consulta, otro.id), 'Antiguo', 'preparar no cambia nada');
  const p = await fila(h.consulta, r.propuesta_id);
  assert.equal(p.estado, 'pendiente');
  assert.equal(p.usuario_id, u.id);
  assert.equal(Number(p.conexion_id), conexionId);
  assert.deepEqual(p.datos, { id: otro.id, nombre: 'Nuevo', fallar: null });
  assert.deepEqual(p.argumentos, { usuario_id: otro.id, nombre: 'Nuevo' });
  const dura = (await h.consulta('SELECT extract(epoch FROM caduca_en - creada_en)::int AS s FROM ia_propuesta WHERE id = $1', [r.propuesta_id])).rows[0].s;
  assert.equal(dura, 15 * 60, 'caduca a los 15 minutos');
  assert.equal(avisos.length, 0, 'Claude Code confirma en el chat: no hace falta el aviso');

  const rastro = (await h.consulta('SELECT herramienta, resultado, detalle FROM ia_llamada WHERE usuario_id = $1 ORDER BY id', [u.id])).rows;
  assert.deepEqual(rastro.map(x => [x.herramienta, x.resultado, x.detalle]), [['renombrar_prueba', 'ok', `propuesta ${r.propuesta_id}`]]);
}));

test('preparar: si escribe a escondidas, la guarda lo para; un fallo de negocio llega legible; uno mal hecho, genérico; y no queda propuesta', () => conBase(async h => {
  limpio();
  const { u, pase } = await conectada(h);
  const otro = await h.fabrica.usuario({ nombre: 'Quieto' });
  await sinConsola(async () => {
    const escondida = await llamar(pase, 'renombrar_prueba', { usuario_id: otro.id, nombre: 'X', escondida: true });
    assert.equal(escondida.isError, true);
    assert.equal(texto(escondida), 'No se pudo preparar el cambio en el ERP: no se ha guardado nada.');

    const noExiste = await llamar(pase, 'renombrar_prueba', { usuario_id: 999999999, nombre: 'X' });
    assert.equal(noExiste.isError, true);
    assert.equal(texto(noExiste), 'No hay ningún usuario con el id 999999999');

    const mal = await llamar(pase, 'mal_hecha_prueba', {});
    assert.equal(mal.isError, true);
    assert.equal(texto(mal), 'No se pudo preparar el cambio en el ERP: no se ha guardado nada.');
  });
  assert.equal(await nombreDe(h.consulta, otro.id), 'Quieto');
  assert.equal((await h.consulta('SELECT count(*)::int AS n FROM ia_propuesta WHERE usuario_id = $1', [u.id])).rows[0].n, 0);
  const rastro = (await h.consulta('SELECT resultado, detalle FROM ia_llamada WHERE usuario_id = $1 ORDER BY id', [u.id])).rows;
  assert.equal(rastro[0].resultado, 'error');
  assert.match(rastro[0].detalle, /^interno: Solo lectura: UPDATE usuario/);
  assert.match(rastro[2].detalle, /^propuesta: mal_hecha_prueba: preparar\(\) no devolvió el resumen/);
}));

test('confirmar en el chat: lo hace UNA vez, fuera del solo lectura, y el libro lo firma la persona con «ia · <herramienta>»', () => conBase(async h => {
  limpio();
  const { u, pase } = await conectada(h);
  const otro = await h.fabrica.usuario({ nombre: 'Antes' });
  const r = await preparar(pase, { usuario_id: otro.id, nombre: 'Después' });

  const ok = await llamar(pase, 'confirmar_cambio', { propuesta_id: r.propuesta_id, resumen: r.resumen });
  assert.ok(!ok.isError, texto(ok));
  const hecho = json(ok);
  assert.equal(hecho.estado, 'hecha');
  assert.equal(hecho.propuesta_id, r.propuesta_id);
  const motivo = `Pedido a la IA (Claude Code) y confirmado por la persona (chat) · propuesta ${r.propuesta_id}`;
  assert.deepEqual(hecho.resultado, {
    hecho: 'Nombre cambiado a Después', origen: 'ia · renombrar_prueba', motivo, soloLectura: false,
    usuarioId: u.id, propuestaId: r.propuesta_id,
  });
  assert.equal(await nombreDe(h.consulta, otro.id), 'Después');

  // El libro de auditoría: quién, desde dónde y por qué.
  const libro = (await h.consulta(`SELECT usuario_id, origen, motivo, cambios FROM auditoria
                                    WHERE tabla = 'usuario' AND registro = $1 AND accion <> 'alta' ORDER BY id`, [String(otro.id)])).rows;
  assert.equal(libro.length, 1);
  assert.equal(libro[0].usuario_id, u.id);
  assert.equal(libro[0].origen, 'ia · renombrar_prueba');
  assert.equal(libro[0].motivo, motivo);
  assert.deepEqual(libro[0].cambios.nombre, ['Antes', 'Después']);

  const p = await fila(h.consulta, r.propuesta_id);
  assert.equal(p.estado, 'hecha');
  assert.equal(p.canal, 'chat');
  assert.equal(p.datos, null, 'lo que hacía falta para ejecutar se borra al acabar');
  assert.ok(p.resuelta_en);
  assert.equal(p.resultado.hecho, 'Nombre cambiado a Después');

  // Dos veces, no.
  const otraVez = await llamar(pase, 'confirmar_cambio', { propuesta_id: r.propuesta_id, resumen: r.resumen });
  assert.equal(otraVez.isError, true);
  assert.match(texto(otraVez), new RegExp(`El cambio ${r.propuesta_id} ya está hecho: no se hace dos veces`));
  assert.equal(libro.length, (await h.consulta(`SELECT count(*)::int AS n FROM auditoria WHERE tabla = 'usuario' AND registro = $1 AND accion <> 'alta'`,
    [String(otro.id)])).rows[0].n, 'el libro no tiene un segundo cambio');

  // estado_cambio lo cuenta igual.
  const est = json(await llamar(pase, 'estado_cambio', { propuesta_id: r.propuesta_id }));
  assert.equal(est.estado, 'hecha');
  assert.equal(est.confirmada_en, 'el chat');
  assert.equal(est.resultado.hecho, 'Nombre cambiado a Después');
  // Y sin número, los últimos.
  const ultimos = json(await llamar(pase, 'estado_cambio', {}));
  assert.deepEqual(ultimos.cambios.map(x => x.propuesta_id), [r.propuesta_id]);
}));

test('el libro dice que lo pidió la IA aunque el servicio firme a mano con el origen de su pantalla; fuera de la IA, como siempre', () => conBase(async h => {
  limpio();
  const { u, pase } = await conectada(h);
  const objetivo = await h.fabrica.usuario({ nombre: 'Pantalla' });
  const r = json(await llamar(pase, 'renombrar_a_mano_prueba', { usuario_id: objetivo.id, nombre: 'IA' }));
  assert.ok(!(await llamar(pase, 'confirmar_cambio', { propuesta_id: r.propuesta_id, resumen: r.resumen })).isError);
  const libroDe = async id => (await h.consulta(`SELECT usuario_id, origen, motivo FROM auditoria
    WHERE tabla = 'usuario' AND registro = $1 AND accion <> 'alta' ORDER BY id`, [String(id)])).rows;
  assert.deepEqual(await libroDe(objetivo.id), [{ usuario_id: u.id, origen: 'ia · renombrar_a_mano_prueba',
    motivo: `lo pide la pantalla · Pedido a la IA (Claude Code) y confirmado por la persona (chat) · propuesta ${r.propuesta_id}` }]);

  // La misma firma a mano desde su pantalla (sin IA): su origen y su motivo, tal cual.
  const otro = await h.fabrica.usuario({ nombre: 'Sola' });
  await contexto.correr({ usuarioId: u.id, origen: 'POST /plantilla/api/prueba' }, () =>
    libro.conFirma({ usuarioId: u.id, origen: 'pantalla de prueba', motivo: 'lo pide la pantalla' },
      cli => cli.query('UPDATE usuario SET nombre = $1 WHERE id = $2', ['Pantalla', otro.id])));
  assert.deepEqual(await libroDe(otro.id), [{ usuario_id: u.id, origen: 'pantalla de prueba', motivo: 'lo pide la pantalla' }]);
  assert.deepEqual(contexto.firmaDeLaIA({ origen: 'x', motivo: 'y' }), { origen: 'x', motivo: 'y' }, 'fuera de un cambio de la IA, no toca nada');

  // Las J tienen su propio libro (db/228) y su firma a mano: también se queda el origen de la IA.
  const auditoriaJ = require('../services/repo/auditoriaJ');
  const origenJ = firma => contexto.correr(firma, () => db.transaccion(async cli => {
    await auditoriaJ.firmar(cli, { usuarioId: u.id, origen: 'bitacora', accion: 'poner' });
    return (await cli.query(`SELECT current_setting('telecab.origen', true) AS o`)).rows[0].o;
  }));
  assert.equal(await origenJ({ usuarioId: u.id, origen: 'ia · poner_j', iaCambio: true, motivo: 'm', iaMotivo: 'm' }), 'ia · poner_j');
  assert.equal(await origenJ({ usuarioId: u.id, origen: 'POST /bitacora/api/j' }), 'bitacora', 'desde su pantalla, la de siempre');
}));

test('confirmar en el chat: otro resumen, otra conexión u otra persona → no se hace y sigue pendiente; las tildes y los bordes no cuentan', () => conBase(async h => {
  limpio();
  const una = await conectada(h);
  const otraConexion = await conexionDe(h, una.u);            // la misma persona, otro «Permitir»
  const otraPersona = await conectada(h);
  const objetivo = await h.fabrica.usuario({ nombre: 'Ángel' });
  const r = await preparar(una.pase, { usuario_id: objetivo.id, nombre: 'Ángela' });

  const distinto = await llamar(una.pase, 'confirmar_cambio', { propuesta_id: r.propuesta_id, resumen: 'Cambiar el nombre de otra persona.' });
  assert.equal(distinto.isError, true);
  assert.match(texto(distinto), /El resumen no es el que se preparó/);
  assert.ok(texto(distinto).includes(r.resumen), 'le recuerda el resumen exacto');

  const desdeOtra = await llamar(otraConexion.pase, 'confirmar_cambio', { propuesta_id: r.propuesta_id, resumen: r.resumen });
  assert.equal(desdeOtra.isError, true);
  assert.match(texto(desdeOtra), /lo preparó otra conexión/);

  const ajena = await llamar(otraPersona.pase, 'confirmar_cambio', { propuesta_id: r.propuesta_id, resumen: r.resumen });
  assert.equal(ajena.isError, true);
  assert.match(texto(ajena), new RegExp(`No tienes ningún cambio con el número ${r.propuesta_id}`));
  const ajenaErp = await erp(otraPersona.u.id, `/ia/cambios/api/${r.propuesta_id}/confirmar`, { metodo: 'POST' });
  assert.equal(ajenaErp.estado, 400);
  assert.match(ajenaErp.json.msg, /No tienes ningún cambio/);

  assert.equal((await fila(h.consulta, r.propuesta_id)).estado, 'pendiente');
  assert.equal(await nombreDe(h.consulta, objetivo.id), 'Ángel');

  // El mismo texto con las tildes descompuestas (NFD) y espacios en los bordes, sí.
  const bien = await llamar(una.pase, 'confirmar_cambio', { propuesta_id: r.propuesta_id, resumen: `  ${r.resumen.normalize('NFD')} ` });
  assert.ok(!bien.isError, texto(bien));
  assert.equal(await nombreDe(h.consulta, objetivo.id), 'Ángela');
}));

test('caducada, rechazada o con el programa desconectado: no se hace y los datos se borran', () => conBase(async h => {
  limpio();
  const { u, pase, conexionId } = await conectada(h);
  const objetivo = await h.fabrica.usuario({ nombre: 'Igual' });

  // Caducada (la hora de la base no corre dentro de la transacción del test: se adelanta a mano).
  const r1 = await preparar(pase, { usuario_id: objetivo.id, nombre: 'Uno' });
  await h.consulta(`UPDATE ia_propuesta SET caduca_en = now() - interval '1 second' WHERE id = $1`, [r1.propuesta_id]);
  const caducada = await llamar(pase, 'confirmar_cambio', { propuesta_id: r1.propuesta_id, resumen: r1.resumen });
  assert.equal(caducada.isError, true);
  assert.match(texto(caducada), /caducó sin confirmarse \(duran 15 min\): hay que prepararlo otra vez/);
  let p = await fila(h.consulta, r1.propuesta_id);
  assert.deepEqual([p.estado, p.datos], ['caducada', null]);

  // Rechazada en el chat: ya no se confirma ni en el chat ni en el ERP.
  const r2 = await preparar(pase, { usuario_id: objetivo.id, nombre: 'Dos' });
  const cancelada = json(await llamar(pase, 'cancelar_cambio', { propuesta_id: r2.propuesta_id }));
  assert.equal(cancelada.estado, 'rechazada');
  assert.match(cancelada.nota, /no se ha hecho nada/);
  p = await fila(h.consulta, r2.propuesta_id);
  assert.deepEqual([p.estado, p.canal, p.datos], ['rechazada', 'chat', null]);
  const trasRechazo = await llamar(pase, 'confirmar_cambio', { propuesta_id: r2.propuesta_id, resumen: r2.resumen });
  assert.match(texto(trasRechazo), /se rechazó/);
  assert.match((await erp(u.id, `/ia/cambios/api/${r2.propuesta_id}/confirmar`, { metodo: 'POST' })).json.msg, /se rechazó/);

  // Rechazada en el ERP.
  const r3 = await preparar(pase, { usuario_id: objetivo.id, nombre: 'Tres' });
  const enErp = await erp(u.id, `/ia/cambios/api/${r3.propuesta_id}/rechazar`, { metodo: 'POST' });
  assert.equal(enErp.estado, 200);
  p = await fila(h.consulta, r3.propuesta_id);
  assert.deepEqual([p.estado, p.canal, p.datos], ['rechazada', 'erp', null]);

  // El programa se desconecta: lo que había preparado caduca.
  const r4 = await preparar(pase, { usuario_id: objetivo.id, nombre: 'Cuatro' });
  await h.consulta('UPDATE ia_conexion SET cerrada_en = now() WHERE id = $1', [conexionId]);
  const lista = await erp(u.id, '/ia/cambios/api/lista');
  const vista = lista.json.filas.find(f => f.id === r4.propuesta_id);
  assert.equal(vista.estado, 'caducada');
  assert.equal(vista.error, 'Se desconectó el programa antes de confirmarlo');
  assert.equal((await fila(h.consulta, r4.propuesta_id)).datos, null);

  assert.equal(await nombreDe(h.consulta, objetivo.id), 'Igual', 'nada de esto cambió nada');
}));

test('sin permiso al confirmar: si se lo quitan (o deja de cumplir su puedeUsar) entre preparar y confirmar, no se hace', () => conBase(async h => {
  limpio();
  const { u, pase } = await conectada(h);
  const objetivo = await h.fabrica.usuario({ nombre: 'Firme' });
  const r = await preparar(pase, { usuario_id: objetivo.id, nombre: 'Movido' });
  // Le quitan /plantilla en Usuarios y permisos (guardar invalida su caché, como en la pantalla).
  await permisos.guardar(u.id, ['/ia']);
  const sin = await llamar(pase, 'confirmar_cambio', { propuesta_id: r.propuesta_id, resumen: r.resumen });
  assert.equal(sin.isError, true);
  assert.match(texto(sin), new RegExp(`Ya no tienes permiso para «Renombrar \\(prueba\\)»: el cambio ${r.propuesta_id} no se ha hecho`));
  assert.equal(await nombreDe(h.consulta, objetivo.id), 'Firme');
  const p = await fila(h.consulta, r.propuesta_id);
  assert.deepEqual([p.estado, p.datos], ['fallida', null]);

  // El desarrollador prepara lo suyo; si deja de serlo antes de confirmar, no.
  const dev = await conectada(h, { rol: 'desarrollador', llaves: [] });
  const r2 = json(await llamar(dev.pase, 'solo_desarrollador_prueba', {}));
  assert.equal(r2.estado, 'pendiente');
  const delDev = pases.get(dev.pase);
  pases.set(dev.pase, { ...delDev, usuario: { ...delDev.usuario, rol: 'oficina', accesoTotal: false } });
  const yaNo = await llamar(dev.pase, 'confirmar_cambio', { propuesta_id: r2.propuesta_id, resumen: r2.resumen });
  assert.equal(yaNo.isError, true);
  assert.match(texto(yaNo), /Ya no tienes permiso para «Solo el desarrollador \(prueba\)»/);
}));

test('Codex: no ve confirmar_cambio; la persona confirma en /ia/cambios, le llega un aviso sin datos y el libro dice «erp»', () => conBase(async h => {
  limpio();
  const { u, pase } = await conectada(h, { programa: 'codex' });
  const objetivo = await h.fabrica.usuario({ nombre: 'Viejo' });
  const c = await cliente(pase);
  try {
    const nombres = (await c.listTools()).tools.map(t => t.name);
    assert.ok(!nombres.includes('confirmar_cambio'), 'Codex no puede confirmar en el chat');
    assert.ok(nombres.includes('estado_cambio') && nombres.includes('cancelar_cambio') && nombres.includes('renombrar_prueba'));
    assert.match(c.getInstructions(), /con este programa la persona lo confirma en el ERP/);
  } finally { await c.close(); }

  const r = await preparar(pase, { usuario_id: objetivo.id, nombre: 'Nuevo' });
  assert.match(r.como_confirmar, new RegExp(`La persona tiene que confirmarlo en el ERP: ${URL_BASE}/ia/cambios/${r.propuesta_id} \\(le ha llegado un aviso\\)`));
  assert.deepEqual(avisos, [{ ids: [u.id], datos: {
    titulo: 'Asistente de IA', cuerpo: 'Tienes un cambio por confirmar', url: `/ia/cambios/${r.propuesta_id}`, etiqueta: `ia-cambio-${r.propuesta_id}` } }]);

  // Aunque lo intente, en el chat no.
  const intento = await llamar(pase, 'confirmar_cambio', { propuesta_id: r.propuesta_id, resumen: r.resumen });
  assert.equal(intento.isError, true);
  assert.match(texto(intento), /no puede usar «Confirmar un cambio preparado» desde aquí/);
  assert.equal(await nombreDe(h.consulta, objetivo.id), 'Viejo');

  // El número del menú: uno por confirmar.
  contadores.olvidar();
  assert.equal((await contadores.recuentos({ id: u.id, permisos: ['/ia'] }))['ia.pendientes'].n, 1);
  contadores.olvidar();
  assert.equal((await contadores.recuentos({ id: u.id, permisos: ['/plantilla'] }))['ia.pendientes'], undefined, 'sin la llave /ia, ni el número');

  // La pantalla: el enlace abre la misma con ese cambio destacado.
  const pantalla = await erp(u.id, `/ia/cambios/${r.propuesta_id}`);
  assert.deepEqual([pantalla.json.vista, pantalla.json.datos.destacado, pantalla.json.datos.layout], ['ia-cambios', r.propuesta_id, 'layout-gestion']);
  const lista = await erp(u.id, '/ia/cambios/api/lista');
  assert.equal(lista.estado, 200);
  const f = lista.json.filas[0];
  assert.deepEqual([f.id, f.estado, f.estado_texto, f.accion, f.programa, f.resumen], [r.propuesta_id, 'pendiente', 'Por confirmar', 'Renombrar (prueba)', 'Codex', r.resumen]);
  assert.ok(!JSON.stringify(lista.json).includes('"datos"') && !('argumentos' in f), 'ni los datos para ejecutar ni los argumentos');
  const ficha = await erp(u.id, `/ia/cambios/api/${r.propuesta_id}`);
  assert.equal(ficha.json.cambio.id, r.propuesta_id);

  // Confirmar en el ERP.
  const ok = await erp(u.id, `/ia/cambios/api/${r.propuesta_id}/confirmar`, { metodo: 'POST' });
  assert.equal(ok.estado, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.estado, 'hecha');
  assert.equal(await nombreDe(h.consulta, objetivo.id), 'Nuevo');
  const libro = (await h.consulta(`SELECT usuario_id, origen, motivo FROM auditoria WHERE tabla = 'usuario' AND registro = $1 AND accion <> 'alta'`,
    [String(objetivo.id)])).rows[0];
  assert.deepEqual(libro, { usuario_id: u.id, origen: 'ia · renombrar_prueba',
    motivo: `Pedido a la IA (Codex) y confirmado por la persona (erp) · propuesta ${r.propuesta_id}` });
  assert.equal((await fila(h.consulta, r.propuesta_id)).canal, 'erp');

  // La IA lo consulta después.
  const est = json(await llamar(pase, 'estado_cambio', { propuesta_id: r.propuesta_id }));
  assert.deepEqual([est.estado, est.confirmada_en], ['hecha', 'el ERP']);
  contadores.olvidar();
  assert.equal((await contadores.recuentos({ id: u.id, permisos: ['/ia'] }))['ia.pendientes'].n, 0);

  // Lo de otro, desde la pantalla, como si no existiera.
  const otro = await h.fabrica.usuario();
  const ajena = await erp(otro.id, `/ia/cambios/api/${r.propuesta_id}`);
  assert.equal(ajena.estado, 400);
  assert.match(ajena.json.msg, /No tienes ningún cambio con el número/);
}));

test('en el ERP también se vuelve a mirar la persona: bloqueada, sin la llave /ia o con las sesiones cortadas, no', () => conBase(async h => {
  limpio();
  const usuarios = require('../modules/Usuarios/usuarios.service');
  const objetivo = await h.fabrica.usuario({ nombre: 'Sigue' });

  const a = await conectada(h, { programa: 'codex' });
  const ra = await preparar(a.pase, { usuario_id: objetivo.id, nombre: 'A' });
  await permisos.guardar(a.u.id, ['/plantilla']);   // le quitan /ia
  const sinIa = await erp(a.u.id, `/ia/cambios/api/${ra.propuesta_id}/confirmar`, { metodo: 'POST' });
  assert.equal(sinIa.estado, 400);
  assert.match(sinIa.json.msg, /Ya no tienes el permiso de los asistentes de IA/);

  const b = await conectada(h, { programa: 'codex' });
  const rb = await preparar(b.pase, { usuario_id: objetivo.id, nombre: 'B' });
  await h.consulta(`UPDATE usuario SET estado = 'bloqueado' WHERE id = $1`, [b.u.id]);
  usuarios.olvidarUsuario(b.u.id);
  const bloqueada = await erp(b.u.id, `/ia/cambios/api/${rb.propuesta_id}/confirmar`, { metodo: 'POST' });
  assert.match(bloqueada.json.msg, /Tu usuario no puede hacer cambios ahora mismo/);

  const c = await conectada(h, { programa: 'codex' });
  const rc = await preparar(c.pase, { usuario_id: objetivo.id, nombre: 'C' });
  await h.consulta(`UPDATE usuario SET sesiones_desde = now() + interval '1 second' WHERE id = $1`, [c.u.id]);
  usuarios.olvidarCorte(c.u.id);
  const cortada = await erp(c.u.id, `/ia/cambios/api/${rc.propuesta_id}/confirmar`, { metodo: 'POST' });
  assert.match(cortada.json.msg, /lo preparó una conexión que ya no vale/);
  assert.equal((await fila(h.consulta, rc.propuesta_id)).estado, 'caducada');

  assert.equal(await nombreDe(h.consulta, objetivo.id), 'Sigue');
}));

test('el chat y el ERP confirman el mismo cambio a la vez: solo uno lo hace', () => conBase(async h => {
  limpio();
  const { u, pase } = await conectada(h);
  const objetivo = await h.fabrica.usuario({ nombre: 'Una' });
  const r = await preparar(pase, { usuario_id: objetivo.id, nombre: 'Vez' });
  const [chat, enErp] = await Promise.all([
    llamar(pase, 'confirmar_cambio', { propuesta_id: r.propuesta_id, resumen: r.resumen }),
    erp(u.id, `/ia/cambios/api/${r.propuesta_id}/confirmar`, { metodo: 'POST' }),
  ]);
  const bien = [!chat.isError, enErp.estado === 200].filter(Boolean).length;
  assert.equal(bien, 1, `uno y solo uno: chat=${texto(chat)} erp=${JSON.stringify(enErp.json)}`);
  const n = (await h.consulta(`SELECT count(*)::int AS n FROM auditoria WHERE tabla = 'usuario' AND registro = $1 AND accion <> 'alta'`,
    [String(objetivo.id)])).rows[0].n;
  assert.equal(n, 1, 'un solo cambio en el libro');
  assert.equal((await fila(h.consulta, r.propuesta_id)).estado, 'hecha');
}));

test('un error de negocio al hacerlo llega legible; uno de dentro, genérico; el cambio queda fallido y sin datos', () => conBase(async h => {
  limpio();
  const { pase } = await conectada(h);
  const objetivo = await h.fabrica.usuario({ nombre: 'Tal' });

  const r1 = await preparar(pase, { usuario_id: objetivo.id, nombre: 'Cual', fallar: 'negocio' });
  const negocio = await llamar(pase, 'confirmar_cambio', { propuesta_id: r1.propuesta_id, resumen: r1.resumen });
  assert.equal(negocio.isError, true);
  assert.equal(texto(negocio), `El cambio ${r1.propuesta_id} no se ha hecho: Ese usuario ya no se puede renombrar`);
  let p = await fila(h.consulta, r1.propuesta_id);
  assert.deepEqual([p.estado, p.error, p.datos], ['fallida', 'Ese usuario ya no se puede renombrar', null]);

  const r2 = await preparar(pase, { usuario_id: objetivo.id, nombre: 'Cual', fallar: 'dentro' });
  const dentro = await sinConsola(() => llamar(pase, 'confirmar_cambio', { propuesta_id: r2.propuesta_id, resumen: r2.resumen }));
  assert.equal(dentro.isError, true);
  assert.equal(texto(dentro), `El cambio ${r2.propuesta_id} no se ha hecho: No se pudo hacer el cambio en el ERP.`);
  assert.ok(!texto(dentro).includes('secreta'), 'lo de dentro no sale');
  p = await fila(h.consulta, r2.propuesta_id);
  assert.deepEqual([p.estado, p.error, p.datos], ['fallida', 'No se pudo hacer el cambio en el ERP.', null]);

  // Fallido no se reintenta: se prepara otra vez.
  const otraVez = await llamar(pase, 'confirmar_cambio', { propuesta_id: r1.propuesta_id, resumen: r1.resumen });
  assert.match(texto(otraVez), /ya se intentó y falló \(Ese usuario ya no se puede renombrar\): si hay que hacerlo, hay que prepararlo otra vez/);
  assert.equal(await nombreDe(h.consulta, objetivo.id), 'Tal');
}));

test('el ritmo: como mucho N propuestas y M ejecuciones por minuto y persona; lo rechazado no cuenta', () => conBase(async h => {
  limpio();
  mcpService._ajustar({ propuestasPorMinuto: 2 });
  propuestas._ajustar({ ejecucionesPorMinuto: 1 });
  try {
    const { u, pase } = await conectada(h);
    const objetivo = await h.fabrica.usuario({ nombre: 'Ritmo' });
    const r1 = await preparar(pase, { usuario_id: objetivo.id, nombre: 'Uno' });
    const r2 = await preparar(pase, { usuario_id: objetivo.id, nombre: 'Dos' });
    const tercera = await llamar(pase, 'renombrar_prueba', { usuario_id: objetivo.id, nombre: 'Tres' });
    assert.equal(tercera.isError, true);
    assert.match(texto(tercera), /Has preparado muchos cambios seguidos \(como mucho 2 por minuto\): espera \d+ s/);
    const ultimo = (await h.consulta('SELECT resultado, detalle FROM ia_llamada WHERE usuario_id = $1 ORDER BY id DESC LIMIT 1', [u.id])).rows[0];
    assert.deepEqual([ultimo.resultado, ultimo.detalle], ['limite', 'ritmo de las propuestas']);
    // Las consultas siguen entrando.
    assert.ok(!(await llamar(pase, 'quien_soy', {})).isError);

    assert.ok(!(await llamar(pase, 'confirmar_cambio', { propuesta_id: r1.propuesta_id, resumen: r1.resumen })).isError);
    const segunda = await llamar(pase, 'confirmar_cambio', { propuesta_id: r2.propuesta_id, resumen: r2.resumen });
    assert.equal(segunda.isError, true);
    assert.match(texto(segunda), /Has confirmado muchos cambios seguidos \(como mucho 1 por minuto\)/);
    assert.equal((await fila(h.consulta, r2.propuesta_id)).estado, 'pendiente', 'sigue esperando: no se ha perdido');
  } finally { limpio(); }
}));

test('quien_soy y las instrucciones dicen qué prepara y cómo se confirma con cada programa', () => conBase(async h => {
  limpio();
  const claude = await conectada(h);
  const yo = json(await llamar(claude.pase, 'quien_soy', {}));
  assert.match(yo.cambios, /aprobando confirmar_cambio en el chat, o en el ERP/);
  assert.deepEqual(yo.herramientas.find(x => x.nombre === 'renombrar_prueba'), { nombre: 'renombrar_prueba', titulo: 'Renombrar (prueba)', prepara_cambios: true });
  assert.ok(!('prepara_cambios' in yo.herramientas.find(x => x.nombre === 'estado_cambio')));
  const c = await cliente(claude.pase);
  try {
    assert.match(c.getInstructions(), /llama a confirmar_cambio con el propuesta_id y el resumen EXACTO/);
  } finally { await c.close(); }

  const codex = await conectada(h, { programa: 'codex' });
  assert.match(json(await llamar(codex.pase, 'quien_soy', {})).cambios, /se hacen cuando la persona los confirma en el ERP, en \/ia\/cambios/);

  const sinLlaves = await conectada(h, { llaves: [] });
  // Solo puede preparar lo que no pide llave (aquí, nada que no sea del desarrollador o mal hecho).
  const nada = json(await llamar(sinLlaves.pase, 'quien_soy', {}));
  assert.ok(!nada.herramientas.some(x => x.nombre === 'renombrar_prueba'));
}));
