// ============================================================
// EL SERVIDOR MCP DEL ERP (14/12/2026, db/327) — POST /mcp
// ============================================================
// La IA de cada persona entra con SU usuario: ve las herramientas que su
// pantalla le dejaría abrir y nada más, todo en solo lectura, con límites de
// ritmo y de tamaño, y cada llamada queda en ia_llamada. Lo que sale mal vuelve
// como un resultado con isError (nunca un 403: Claude Code dejaría el servidor
// «pendiente de autenticar»).
//
// El pase (OAuth) no se prueba aquí: oauth.service se SUSTITUYE por uno que
// conoce los pases que le da cada test. Así esto no depende de cómo se emiten
// los pases (eso es test/ia-oauth.test.js).
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const express = require('express');

// ── oauth.service de mentira, ANTES de cargar el controlador ────────────────
const pases = new Map();   // pase → { conexion, usuario, expiraEn }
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
const db = require('../services/db');
const mcp = require('../modules/IA/mcp.controller');
const mcpService = require('../modules/IA/mcp.service');
const { fallo } = require('../modules/IA/herramientas/apoyo');
const nucleo = require('../modules/IA/herramientas/nucleo');

// ── Herramientas de mentira ─────────────────────────────────────────────────
const espera = ms => new Promise(r => setTimeout(r, ms));
const FALSAS = [
  {
    nombre: 'eco_libre', titulo: 'Eco', descripcion: 'Devuelve lo que recibe.', ruta: ['GET', '/configuracion'],
    entrada: {
      type: 'object',
      properties: {
        texto: { type: 'string', minLength: 1, maxLength: 1000 },
        n: { type: 'integer', minimum: 1, maximum: 5, default: 2 },
        modo: { type: 'string', enum: ['a', 'b'] },
        dia: { type: 'string', format: 'date' },
      },
      required: ['texto'], additionalProperties: false,
    },
    async ejecutar(args, quien) { return { args, usuarioId: quien.usuarioId, origen: contexto.actual().origen }; },
  },
  {
    nombre: 'ver_plantilla_prueba', titulo: 'Plantilla de prueba', descripcion: 'Con la llave de Plantilla.',
    ruta: ['GET', '/plantilla/api/lista'], entrada: { type: 'object', properties: {}, additionalProperties: false },
    async ejecutar() { return { ok: true }; },
  },
  {
    nombre: 'ver_inicio_prueba', titulo: 'Inicio de prueba', descripcion: 'Con la llave de Inicio.',
    ruta: ['GET', '/inicio'], entrada: { type: 'object', properties: {}, additionalProperties: false },
    async ejecutar() { return { ok: true }; },
  },
  {
    nombre: 'gigante', titulo: 'Gigante', descripcion: 'Demasiado grande.', ruta: ['GET', '/configuracion'],
    entrada: { type: 'object', properties: {}, additionalProperties: false },
    async ejecutar() { return { x: 'a'.repeat(50000) }; },
  },
  {
    nombre: 'escribe', titulo: 'Escribe', descripcion: 'Intenta escribir.', ruta: ['GET', '/configuracion'],
    entrada: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'], additionalProperties: false },
    async ejecutar({ id }) {
      await db.consulta('UPDATE usuario SET nombre = $1 WHERE id = $2', ['Escrito por la IA', id]);
      return { escrito: true };
    },
  },
  {
    nombre: 'pesada', titulo: 'Pesada', descripcion: 'Recorre todo.', ruta: ['GET', '/configuracion'], coste: 'alto',
    entrada: { type: 'object', properties: {}, additionalProperties: false },
    async ejecutar() { return { ok: true }; },
  },
  {
    nombre: 'falla_para_ia', titulo: 'Falla', descripcion: 'Falla con un mensaje para la IA.', ruta: ['GET', '/configuracion'],
    entrada: { type: 'object', properties: {}, additionalProperties: false },
    async ejecutar() { throw fallo('No hay ninguna ficha con el id 9999'); },
  },
  {
    nombre: 'falla_por_dentro', titulo: 'Falla por dentro', descripcion: 'Un error interno.', ruta: ['GET', '/configuracion'],
    entrada: { type: 'object', properties: {}, additionalProperties: false },
    async ejecutar() { throw new Error('relation "secreta" does not exist'); },
  },
  {
    nombre: 'lenta', titulo: 'Lenta', descripcion: 'Tarda.', ruta: ['GET', '/configuracion'],
    entrada: { type: 'object', properties: { ms: { type: 'integer', minimum: 0, maximum: 5000 } }, required: ['ms'], additionalProperties: false },
    async ejecutar({ ms }) { await espera(ms); return { ok: true }; },
  },
];
mcpService._conHerramientas([...nucleo, ...FALSAS]);

// ── El servidor y los pases ─────────────────────────────────────────────────
const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(contexto.middleware);
app.use(mcp.router, mcp.cuerpoRoto);
const srv = app.listen(0);
const URL_BASE = `http://127.0.0.1:${srv.address().port}`;
const RECURSO = URL_BASE + '/mcp';
after(() => srv.close());

let nPase = 0;
/** Una persona de fábrica con su conexión de IA y un pase que vale. */
async function conectada({ consulta, fabrica }, { rol = 'oficina', llaves = [], nombre } = {}) {
  const u = await fabrica.usuario({ rol, nombre });
  for (const k of llaves) await consulta('INSERT INTO usuario_permiso (usuario_id, clave) VALUES ($1, $2)', [u.id, k]);
  await consulta(`INSERT INTO ia_cliente (id, nombre, redirect_uris) VALUES ('https://programa.invalid/cliente', 'Programa de prueba',
                  ARRAY['http://localhost/callback']) ON CONFLICT (id) DO NOTHING`);
  const con = (await consulta(`INSERT INTO ia_conexion (usuario_id, cliente_id, recurso) VALUES ($1, 'https://programa.invalid/cliente', $2)
                               RETURNING id`, [u.id, RECURSO])).rows[0];
  const accesoTotal = (await consulta('SELECT acceso_total FROM rol WHERE codigo = $1', [rol])).rows[0].acceso_total;
  const pase = `tcia_at_prueba${++nPase}`;
  pases.set(pase, {
    recurso: RECURSO,
    conexion: { id: Number(con.id), clienteId: 'https://programa.invalid/cliente', clienteNombre: 'Programa de prueba' },
    usuario: { id: u.id, nombre: u.nombre, apellidos: u.apellidos, email: u.email, rol, accesoTotal: !!accesoTotal },
    expiraEn: Math.floor(Date.now() / 1000) + 3600,
  });
  return { u, pase, conexionId: Number(con.id) };
}

async function cliente(pase) {
  const c = new Client({ name: 'cliente-de-prueba', version: '1.0.0' });
  await c.connect(new StreamableHTTPClientTransport(new URL(RECURSO), { requestInit: { headers: { Authorization: 'Bearer ' + pase } } }));
  return c;
}
const nombres = r => r.tools.map(t => t.name).sort();
const textoDe = r => r.content[0].text;
const rastro = (consulta, usuarioId) => consulta(
  'SELECT herramienta, resultado, argumentos, detalle FROM ia_llamada WHERE usuario_id = $1 ORDER BY id', [usuarioId]).then(r => r.rows);

/** Un mensaje JSON-RPC a mano, como lo manda un programa. */
const postear = (cuerpo, cabeceras = {}) => fetch(RECURSO, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...cabeceras },
  body: typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo),
});
const INIT = { jsonrpc: '2.0', id: 1, method: 'initialize',
  params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'a-mano', version: '1' } } };
const llamada = (name, args, id = 7) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });

// ── Las pruebas ─────────────────────────────────────────────────────────────

test('conectar: initialize con las instrucciones (lo esencial en los primeros 512) y tools/list de solo lectura', () => conBase(async h => {
  mcpService._ajustar(null);
  // Un nombre de 60 caracteres con los apellidos: el tope que se mete en las instrucciones.
  const nombre = 'Nombrelarguísimo Con Varios Nombres Y Más Cosas Y';
  assert.equal(`${nombre} De Prueba`.length, 59);
  const { pase } = await conectada(h, { rol: 'desarrollador', nombre });
  const c = await cliente(pase);
  try {
    assert.equal(c.getServerVersion().name, 'erp-telecab');
    const ins = c.getInstructions();
    const corto = ins.slice(0, 512);
    assert.ok(ins.indexOf('\n\n') <= 512, 'lo esencial entero cabe en 512');
    // Etapa 2 (db/328): ya no es «solo lectura», pero lo esencial dice que
    // ningún cambio se hace sin la persona y que no se da por hecho antes.
    for (const trozo of ['ERP Telecab', 'VTC', 'Madrid y Barcelona', `${nombre} De Prueba`, 'solo preparas cambios que puede hacer',
      'NINGUNO se hace sin que lo confirme', 'confirmar_cambio', 'estado_cambio', '«hecha»',
      'datos personales', 'dd/mm/aaaa', 'AAAA-MM-DD', 'buscar_persona', 'No inventes cifras']) {
      assert.ok(corto.includes(trozo), `«${trozo}» tiene que ir en los primeros 512 caracteres`);
    }
    assert.ok(!/SOLO LECTURA/.test(ins), 'ya no dice que no puede cambiar nada');
    // Este programa no es Claude Code: se le dice que se confirma en el ERP.
    assert.match(ins.slice(ins.indexOf('\n\n')), /la persona lo confirma en el ERP/);
    const lista = await c.listTools();
    const eco = lista.tools.find(t => t.name === 'eco_libre');
    assert.equal(eco.title, 'Eco');
    assert.deepEqual(eco.annotations, { title: 'Eco', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
    assert.deepEqual(eco.inputSchema.required, ['texto']);
  } finally { await c.close(); }
}));

test('tools/list filtrado por permisos: oficina sin llaves solo lo libre; con /plantilla, más; /inicio exige su llave; el desarrollador, todo', () => conBase(async h => {
  mcpService._ajustar(null);
  const libres = ['eco_libre', 'escribe', 'falla_para_ia', 'falla_por_dentro', 'gigante', 'lenta', 'pesada', 'quien_soy'];
  const sinLlaves = await conectada(h);
  const conPlantilla = await conectada(h, { llaves: ['/plantilla'] });
  const conInicio = await conectada(h, { llaves: ['/inicio'] });
  const dev = await conectada(h, { rol: 'desarrollador' });
  for (const [quien, esperadas] of [
    [sinLlaves, libres],
    [conPlantilla, [...libres, 'ver_plantilla_prueba'].sort()],
    [conInicio, [...libres, 'ver_inicio_prueba'].sort()],
    [dev, [...libres, 'ver_inicio_prueba', 'ver_plantilla_prueba'].sort()],
  ]) {
    const c = await cliente(quien.pase);
    try { assert.deepEqual(nombres(await c.listTools()), esperadas); } finally { await c.close(); }
  }
}));

test('quien_soy: nombre, rol, programa y sus herramientas con título; ni correo ni ids', () => conBase(async h => {
  mcpService._ajustar(null);
  const { pase, u } = await conectada(h, { llaves: ['/plantilla'], nombre: 'Pruebina' });
  const c = await cliente(pase);
  try {
    const r = await c.callTool({ name: 'quien_soy', arguments: {} });
    assert.ok(!r.isError);
    const yo = JSON.parse(textoDe(r));
    assert.equal(yo.nombre, 'Pruebina De Prueba');
    assert.equal(yo.programa, 'Programa de prueba');
    assert.equal(yo.accesoTotal, false);
    // Sin ninguna herramienta que prepare cambios (etapa 2), solo consulta.
    assert.match(yo.cambios, /no puedes preparar ningún cambio: solo consultar/);
    assert.ok(yo.rol && yo.rol !== '');
    assert.deepEqual(yo.herramientas.find(x => x.nombre === 'ver_plantilla_prueba'), { nombre: 'ver_plantilla_prueba', titulo: 'Plantilla de prueba' });
    assert.ok(!yo.herramientas.some(x => x.nombre === 'ver_inicio_prueba'), 'lo que no puede usar no sale');
    const texto = textoDe(r);
    assert.ok(!texto.includes(u.email) && !/"(id|usuarioId|email)"/.test(texto), 'ni correo ni ids');
    // Y queda en el rastro.
    assert.deepEqual((await rastro(h.consulta, u.id)).map(x => [x.herramienta, x.resultado]), [['quien_soy', 'ok']]);
  } finally { await c.close(); }
}));

test('tools/call: sin permiso, desconocida y argumentos malos vuelven como isError (no como error del protocolo), y quedan en el rastro', () => conBase(async h => {
  mcpService._ajustar(null);
  const { pase, u } = await conectada(h, { nombre: 'Sinllaves' });
  const c = await cliente(pase);
  try {
    const sinPermiso = await c.callTool({ name: 'ver_plantilla_prueba', arguments: {} });
    assert.equal(sinPermiso.isError, true);
    assert.match(textoDe(sinPermiso), /Sinllaves De Prueba no tiene permiso en el ERP para «Plantilla de prueba» \(hace falta la llave \/plantilla\)/);

    const desconocida = await c.callTool({ name: 'borrar_todo', arguments: {} });
    assert.equal(desconocida.isError, true);
    assert.match(textoDe(desconocida), /No hay ninguna herramienta «borrar_todo»/);

    const casos = [
      [{}, /Falta «texto», que es obligatorio/],
      [{ texto: 5 }, /«texto» tiene que ser un texto \(llegó un número\)/],
      [{ texto: 'hola', sobra: 1 }, /«sobra» no es un argumento de esta herramienta \(valen: texto, n, modo, dia\)/],
      [{ texto: 'hola', modo: 'c' }, /«modo» tiene que ser uno de: "a", "b"/],
      [{ texto: 'hola', n: 9 }, /«n» tiene que ser 5 o menos/],
      [{ texto: 'hola', n: 1.5 }, /«n» tiene que ser un número entero/],
      [{ texto: '' }, /al menos 1 caracteres/],
      [{ texto: 'hola', dia: '2026-02-30' }, /«dia» tiene que ser una fecha AAAA-MM-DD que exista/],
    ];
    for (const [args, re] of casos) {
      const r = await c.callTool({ name: 'eco_libre', arguments: args });
      assert.equal(r.isError, true, JSON.stringify(args));
      assert.match(textoDe(r), re);
    }
    // Bien, con el valor por defecto puesto y el origen de la IA en el contexto.
    const bien = await c.callTool({ name: 'eco_libre', arguments: { texto: 'x'.repeat(500) } });
    assert.ok(!bien.isError);
    const eco = JSON.parse(textoDe(bien));
    assert.equal(eco.args.n, 2);
    assert.equal(eco.usuarioId, u.id);
    assert.equal(eco.origen, 'ia · eco_libre');

    const filas = await rastro(h.consulta, u.id);
    assert.deepEqual(filas.slice(0, 2).map(x => [x.herramienta, x.resultado, x.detalle]), [
      ['ver_plantilla_prueba', 'sin_permiso', 'falta la llave /plantilla'],
      ['borrar_todo', 'error', 'herramienta desconocida'],
    ]);
    assert.equal(filas.filter(x => x.herramienta === 'eco_libre' && x.resultado === 'error').length, casos.length);
    const ultima = filas[filas.length - 1];
    assert.equal(ultima.resultado, 'ok');
    assert.equal(ultima.argumentos.texto.length, 201, 'cada texto del rastro, a 200 (y la marca)');
  } finally { await c.close(); }
}));

test('lo que falla dentro: el fallo para la IA llega tal cual; el interno, genérico; demasiado grande, rechazado', () => conBase(async h => {
  mcpService._ajustar(null);
  const { pase, u } = await conectada(h, { rol: 'desarrollador' });
  const c = await cliente(pase);
  const errorDeConsola = console.error;
  console.error = () => {};
  try {
    const paraIA = await c.callTool({ name: 'falla_para_ia', arguments: {} });
    assert.equal(paraIA.isError, true);
    assert.equal(textoDe(paraIA), 'No hay ninguna ficha con el id 9999');

    const interno = await c.callTool({ name: 'falla_por_dentro', arguments: {} });
    assert.equal(interno.isError, true);
    assert.equal(textoDe(interno), 'No se pudo completar la consulta en el ERP.');
    assert.ok(!textoDe(interno).includes('secreta'), 'lo de dentro no se le enseña a la IA');

    const grande = await c.callTool({ name: 'gigante', arguments: {} });
    assert.equal(grande.isError, true);
    assert.match(textoDe(grande), /La respuesta es demasiado grande: pregunta por menos/);

    const filas = await rastro(h.consulta, u.id);
    assert.deepEqual(filas.map(x => x.resultado), ['error', 'error', 'error']);
    assert.match(filas[1].detalle, /^interno: relation "secreta"/);
    assert.match(filas[2].detalle, /^respuesta de 500\d\d caracteres$/);
  } finally { console.error = errorDeConsola; await c.close(); }
}));

test('una herramienta que intenta escribir falla por la guarda de solo lectura y la base no cambia', () => conBase(async h => {
  mcpService._ajustar(null);
  const { pase, u } = await conectada(h, { nombre: 'Intocable' });
  const c = await cliente(pase);
  const errorDeConsola = console.error;
  console.error = () => {};
  try {
    const r = await c.callTool({ name: 'escribe', arguments: { id: u.id } });
    assert.equal(r.isError, true);
    assert.equal(textoDe(r), 'No se pudo completar la consulta en el ERP.');
  } finally { console.error = errorDeConsola; await c.close(); }
  assert.equal((await h.consulta('SELECT nombre FROM usuario WHERE id = $1', [u.id])).rows[0].nombre, 'Intocable');
  const [fila] = await rastro(h.consulta, u.id);
  assert.equal(fila.resultado, 'error');
  assert.match(fila.detalle, /^interno: Solo lectura: UPDATE usuario/);
}));

test('el ritmo por persona: el general y el de las pesadas; lo rechazado no cuenta y otra persona no lo nota', () => conBase(async h => {
  mcpService._ajustar({ porMinuto: 4, porMinutoAltas: 2 });
  try {
    const una = await conectada(h, { rol: 'desarrollador' });
    const otra = await conectada(h, { rol: 'desarrollador' });
    const c = await cliente(una.pase);
    try {
      assert.ok(!(await c.callTool({ name: 'pesada', arguments: {} })).isError);
      assert.ok(!(await c.callTool({ name: 'pesada', arguments: {} })).isError);
      const pesada = await c.callTool({ name: 'pesada', arguments: {} });
      assert.equal(pesada.isError, true);
      assert.match(textoDe(pesada), /como mucho 2 veces por minuto: espera \d+ s/);
      // Las ligeras siguen entrando hasta el tope general (2 pesadas + 2 ligeras = 4).
      assert.ok(!(await c.callTool({ name: 'quien_soy', arguments: {} })).isError);
      assert.ok(!(await c.callTool({ name: 'quien_soy', arguments: {} })).isError);
      const general = await c.callTool({ name: 'quien_soy', arguments: {} });
      assert.equal(general.isError, true);
      assert.match(textoDe(general), /muchas consultas seguidas \(como mucho 4 por minuto\): espera \d+ s/);
    } finally { await c.close(); }
    const c2 = await cliente(otra.pase);
    try { assert.ok(!(await c2.callTool({ name: 'quien_soy', arguments: {} })).isError, 'el límite es de cada persona'); } finally { await c2.close(); }
    const filas = await rastro(h.consulta, una.u.id);
    assert.deepEqual(filas.map(x => x.resultado), ['ok', 'ok', 'limite', 'ok', 'ok', 'limite']);
  } finally { mcpService._ajustar(null); }
}));

test('el tope de tiempo y la cola: lo lento se corta; con la cola llena, «el ERP está ocupado»', () => conBase(async h => {
  mcpService._ajustar({ tiempoMaxMs: 150, aLaVez: 1, esperaMaxMs: 100 });
  try {
    const { pase, u } = await conectada(h, { rol: 'desarrollador' });
    const lenta = await (await postear(llamada('lenta', { ms: 400 }), { Authorization: 'Bearer ' + pase })).json();
    assert.equal(lenta.result.isError, true);
    assert.match(lenta.result.content[0].text, /tardó más de 0.15 s y se cortó/);
    await espera(400);   // que acabe de verdad y suelte su hueco

    // Dos a la vez con hueco para una: la segunda llega cuando la primera ya
    // tiene el hueco, espera 150 ms y se rinde (la primera tarda 600).
    mcpService._ajustar({ tiempoMaxMs: 2000, aLaVez: 1, esperaMaxMs: 150 });
    const [a, b] = await Promise.all([
      postear(llamada('lenta', { ms: 600 }, 1), { Authorization: 'Bearer ' + pase }).then(r => r.json()),
      espera(100).then(() => postear(llamada('lenta', { ms: 0 }, 2), { Authorization: 'Bearer ' + pase })).then(r => r.json()),
    ]);
    assert.ok(!a.result.isError);
    assert.equal(b.result.isError, true);
    assert.match(b.result.content[0].text, /El ERP está ocupado/);
    // Suelto el hueco, la siguiente entra.
    const c = await (await postear(llamada('lenta', { ms: 0 }, 3), { Authorization: 'Bearer ' + pase })).json();
    assert.ok(!c.result.isError);
    const filas = await rastro(h.consulta, u.id);
    assert.deepEqual(filas.map(x => [x.resultado, x.detalle]), [
      ['error', 'tiempo agotado (0.15 s)'], ['limite', 'cola llena'], ['ok', null], ['ok', null]]);
  } finally { mcpService._ajustar(null); }
}));

test('la puerta HTTP: sin pase o con uno malo, 401 con WWW-Authenticate; Origin ajeno, 403; GET y DELETE, 405; pase en la URL, 400; JSON roto, -32700', () => conBase(async h => {
  mcpService._ajustar(null);
  const { pase } = await conectada(h, { rol: 'desarrollador' });
  const metadatos = `resource_metadata="${URL_BASE}/.well-known/oauth-protected-resource/mcp"`;

  const sin = await postear(INIT);
  assert.equal(sin.status, 401);
  const w1 = sin.headers.get('www-authenticate');
  assert.ok(w1.startsWith('Bearer ') && w1.includes(metadatos) && w1.includes('scope="erp"'));
  assert.ok(!w1.includes('error='), 'sin pase no es un pase malo');
  assert.equal((await sin.json()).jsonrpc, '2.0');

  const malo = await postear(INIT, { Authorization: 'Bearer tcia_at_inventado' });
  assert.equal(malo.status, 401);
  const w2 = malo.headers.get('www-authenticate');
  assert.ok(w2.includes('error="invalid_token"') && w2.includes(metadatos));

  // Un pase para otro recurso no vale aquí.
  pases.set('tcia_at_de_otro', { ...pases.get(pase), recurso: 'http://otro.invalid/mcp' });
  assert.equal((await postear(INIT, { Authorization: 'Bearer tcia_at_de_otro' })).status, 401);

  const ajeno = await postear(INIT, { Authorization: 'Bearer ' + pase, Origin: 'https://malvado.invalid' });
  assert.equal(ajeno.status, 403);
  const propio = await postear(INIT, { Authorization: 'Bearer ' + pase, Origin: URL_BASE });
  assert.equal(propio.status, 200, 'el origen del propio ERP, sí');

  for (const method of ['GET', 'DELETE']) {
    const r = await fetch(RECURSO, { method, headers: { Authorization: 'Bearer ' + pase } });
    assert.equal(r.status, 405, method);
    assert.equal(r.headers.get('allow'), 'POST');
  }

  const enUrl = await fetch(RECURSO + '?access_token=' + pase, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify(INIT) });
  assert.equal(enUrl.status, 400);

  const roto = await postear('{"jsonrpc": "2.0", "id": 1, "method": ', { Authorization: 'Bearer ' + pase });
  assert.equal(roto.status, 400);
  assert.equal((await roto.json()).error.code, -32700);

  // Con pase bueno, sin cookie de por medio, contesta en JSON y sin guardarse.
  const bien = await postear(INIT, { Authorization: 'Bearer ' + pase });
  assert.equal(bien.status, 200);
  assert.match(bien.headers.get('content-type'), /application\/json/);
  assert.equal(bien.headers.get('cache-control'), 'no-store');
  assert.equal((await bien.json()).result.serverInfo.name, 'erp-telecab');
}));

test('los pases malos cuentan por IP: a los 8, 429 aunque luego llegue uno bueno', () => conBase(async h => {
  mcpService._ajustar(null);
  const { pase } = await conectada(h, { rol: 'desarrollador' });
  const ips = ['ia-mcp-ip:127.0.0.1', 'ia-mcp-ip:::ffff:127.0.0.1'];
  try {
    // Uno bueno borra los fallos de antes.
    for (let i = 0; i < 7; i++) assert.equal((await postear(INIT, { Authorization: 'Bearer tcia_at_malo' + i })).status, 401);
    assert.equal((await postear(INIT, { Authorization: 'Bearer ' + pase })).status, 200);
    for (let i = 0; i < 7; i++) assert.equal((await postear(INIT, { Authorization: 'Bearer tcia_at_malo' + i })).status, 401);
    assert.equal((await postear(INIT, { Authorization: 'Bearer tcia_at_malo_8' })).status, 401);
    const bloqueado = await postear(INIT, { Authorization: 'Bearer ' + pase });
    assert.equal(bloqueado.status, 429);
    assert.ok(Number(bloqueado.headers.get('retry-after')) > 0);
  } finally {
    ips.forEach(k => limiteIntentos.limpiar(k));
  }
}));
