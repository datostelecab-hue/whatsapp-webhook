// ============================================================
// LOS ASISTENTES DE IA ENTRAN CON EL USUARIO DE CADA UNO: EL ACCESO (OAuth 2.1, db/327)
// ============================================================
// Lo que tiene que cumplirse para que Claude Code o Codex puedan conectarse al
// ERP con el usuario de una persona y con nada más: los metadatos que leen los
// programas, la pantalla de «Permitir» (de verdad, con layout-auth), el canje
// del código por los pases, renovar, y que todo lo que corta a una persona
// (bloquearla, quitarle la llave, cortarle las sesiones) corta también a su IA.
//
// Un express pequeño con los dos routers del módulo y, en medio, lo que pone
// app.js: el contexto, la CSP con su nonce, la sesión (aquí, la de la prueba) y
// protegido / forzarCambio / controlAcceso. Las peticiones, de una en una:
// comparten la conexión de la transacción del test.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const http = require('http');
const path = require('path');
const express = require('express');
const expressLayouts = require('express-ejs-layouts');

// La dirección base sale del Host (local) solo si no hay dominio ni Render.
delete process.env.DOMINIO_ERP;
delete process.env.RENDER_EXTERNAL_URL;

const contexto = require('../services/contexto');
const sesion = require('../services/sesion');
const permisos = require('../services/permisos');
const limite = require('../services/limiteIntentos');
const usuarios = require('../modules/Usuarios/usuarios.service');
const oauth = require('../modules/IA/oauth.service');

const RAIZ = path.join(__dirname, '..');
const CLAUDE = 'https://claude.ai/oauth/claude-code-client-metadata';
const CODEX = 'https://chatgpt.com/oauth/codex/client.json';
const VUELTA = 'http://localhost:53682/callback';
const CSP_DE_APP = "frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'; "
  + "script-src 'self' 'nonce-nonce-de-prueba' https://cdnjs.cloudflare.com; worker-src 'self' blob:";

// ── El montaje ──────────────────────────────────────────────────────────────

let sesionActual = null;   // lo que pondría cargarSesion a partir de la cookie

function montar(routers = {}) {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use((req, res, next) => {   // lo que hace app.js con las cabeceras
    res.locals.nonce = 'nonce-de-prueba';
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Content-Security-Policy', CSP_DE_APP);
    res.setHeader('Content-Security-Policy-Report-Only', "default-src 'self'; frame-ancestors 'self'; form-action 'self'");
    next();
  });
  app.use(expressLayouts);
  app.set('view engine', 'ejs');
  app.set('views', [path.join(RAIZ, 'views'), path.join(RAIZ, 'modules', 'IA', 'vistas'), path.join(RAIZ, 'modules', 'Usuarios', 'vistas')]);
  app.set('layout', 'layout-gestion');
  app.locals.est = r => r;
  app.use(contexto.middleware);
  app.use(routers.oauth || require('../modules/IA/oauth.controller'));
  app.use((req, res, next) => {
    req.usuario = sesionActual;
    res.locals.usuario = sesionActual;
    // «Sin permiso» y el login se pintan con layouts que aquí no hacen falta.
    const pintar = res.render.bind(res);
    res.render = (vista, datos) => (['sin-permiso', 'login'].includes(vista) ? res.json({ vista, ...datos }) : pintar(vista, datos));
    next();
  });
  if (routers.auth) app.use(routers.auth);
  app.use(sesion.protegido, sesion.forzarCambio, sesion.controlAcceso);
  app.use('/ia', require('../modules/IA/autorizar.controller'));
  const srv = app.listen(0);
  return { srv, url: `http://127.0.0.1:${srv.address().port}` };
}

async function conServidor(fn, routers) {
  const { srv, url } = montar(routers);
  try { return await fn(url); } finally { srv.close(); sesionActual = null; }
}

// ── Ayudas ──────────────────────────────────────────────────────────────────

const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const desescapar = s => s.replace(/&#34;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const ocultos = html => Object.fromEntries([...html.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)]
  .map(m => [m[1], desescapar(m[2])]));
const consultaDe = location => Object.fromEntries(new URL(location).searchParams);

/** Los fallos del canje se cuentan por IP y en memoria: cada prueba empieza limpia. */
function olvidarFallos() {
  for (const ip of ['127.0.0.1', '::ffff:127.0.0.1', '::1']) limite.limpiar('ia-token-ip:' + ip);
}

async function persona(fabrica, consulta, { rol = 'oficina', llave = true } = {}) {
  const u = await fabrica.usuario({ rol });
  if (llave) await consulta('INSERT INTO usuario_permiso (usuario_id, clave) VALUES ($1, $2)', [u.id, '/ia']);
  return { ...u, rol };   // la fila trae rol_id; la sesión lleva el código
}

function entrarComo(u, sid) {
  sesionActual = { id: u.id, email: u.email, nombre: u.nombre, apellidos: u.apellidos, rol: u.rol || 'oficina',
    sid: sid || 'sid-de-prueba-' + u.id, debe_cambiar: false };
}

function pkce() {
  const verificador = crypto.randomBytes(32).toString('base64url');
  return { verificador, reto: crypto.createHash('sha256').update(verificador).digest('base64url') };
}

/** GET /ia/autorizar con lo que mandaría Claude Code (o lo que se cambie). */
async function pedirPantalla(url, cambios = {}) {
  const { verificador, reto } = pkce();
  const q = { response_type: 'code', client_id: CLAUDE, redirect_uri: VUELTA, code_challenge: reto,
    code_challenge_method: 'S256', state: 'estado-123', scope: 'erp offline_access', resource: url + '/mcp', ...cambios };
  for (const k of Object.keys(q)) if (q[k] === undefined) delete q[k];
  const r = await fetch(`${url}/ia/autorizar?${new URLSearchParams(q)}`, { redirect: 'manual' });
  return { r, html: await r.text(), verificador, q };
}

const enviarCrudo = (url, ruta, datos) => fetch(url + ruta, { method: 'POST', redirect: 'manual',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(datos) });

// Tras «Permitir» o «No permitir» el ERP ya no contesta con un 302 al programa,
// sino con la página que vuelve sola (cabecera Refresh) y su enlace (15/12/2026,
// el PC de William). Para las pruebas de siempre, esa respuesta se lee como el
// 302 de antes: estado 302 y «location» = la dirección de la vuelta. La página
// en sí la mira su propia prueba («la vuelta al programa…»).
async function enviar(url, ruta, datos) {
  const r = await enviarCrudo(url, ruta, datos);
  const refresco = r.status === 200 ? r.headers.get('refresh') : null;
  if (!refresco) return r;
  const destino = refresco.replace(/^\s*\d+\s*;\s*url=/i, '');
  return { status: 302, headers: { get: k => (String(k).toLowerCase() === 'location' ? destino : r.headers.get(k)) },
    text: () => r.text(), json: () => r.json(), crudo: r };
}

async function canjear(url, datos) {
  const r = await enviar(url, '/oauth/token', datos);
  return { estado: r.status, json: await r.json().catch(() => null), r };
}

/** Todo el camino hasta tener pases: pantalla, «Permitir», canje. */
async function conectar(url, { clientId = CLAUDE, vuelta = VUELTA } = {}) {
  const p = await pedirPantalla(url, { client_id: clientId, redirect_uri: vuelta });
  assert.equal(p.r.status, 200, 'sale la pantalla');
  const r = await enviar(url, '/ia/autorizar', { ...ocultos(p.html), decision: 'permitir' });
  assert.equal(r.status, 302);
  const vuelto = consultaDe(r.headers.get('location'));
  const t = await canjear(url, { grant_type: 'authorization_code', code: vuelto.code, redirect_uri: vuelta,
    client_id: clientId, code_verifier: p.verificador, resource: url + '/mcp' });
  assert.equal(t.estado, 200, JSON.stringify(t.json));
  return { acceso: t.json.access_token, renovar: t.json.refresh_token, codigo: vuelto.code, verificador: p.verificador };
}

const conexionDe = async (consulta, usuarioId) => (await consulta(
  'SELECT * FROM ia_conexion WHERE usuario_id = $1 ORDER BY id DESC LIMIT 1', [usuarioId])).rows[0];

// ── Los metadatos y la dirección ────────────────────────────────────────────

test('los metadatos: el recurso /mcp y el servidor de autorización, con su caché; un Host de fuera da 404', () => conServidor(async url => {
  for (const ruta of ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource']) {
    const r = await fetch(url + ruta);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /application\/json/);
    assert.equal(r.headers.get('cache-control'), 'public, max-age=300');
    assert.deepEqual(await r.json(), { resource: url + '/mcp', authorization_servers: [url], scopes_supported: ['erp'],
      bearer_methods_supported: ['header'], resource_name: 'ERP Telecab' });
  }
  const r = await fetch(url + '/.well-known/oauth-authorization-server');
  assert.equal(r.headers.get('cache-control'), 'public, max-age=300');
  const m = await r.json();
  assert.deepEqual(m, {
    issuer: url, authorization_endpoint: url + '/ia/autorizar', token_endpoint: url + '/oauth/token',
    revocation_endpoint: url + '/oauth/revocar', response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'], revocation_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ['erp', 'offline_access'], client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  });
  assert.ok(!('registration_endpoint' in m), 'sin registro dinámico en la etapa 1');

  // fetch no deja cambiar el Host: a mano.
  const conHost = (ruta, host) => new Promise((ok, ko) => {
    const u = new URL(url + ruta);
    http.get({ hostname: u.hostname, port: u.port, path: u.pathname, headers: { host } }, res => {
      let b = ''; res.on('data', d => { b += d; }); res.on('end', () => ok({ estado: res.statusCode, cuerpo: b }));
    }).on('error', ko);
  });
  assert.equal((await conHost('/.well-known/oauth-authorization-server', 'erp.ejemplo.invalid')).estado, 404);
  assert.equal((await conHost('/.well-known/oauth-protected-resource/mcp', 'localhost.ejemplo.invalid:80')).estado, 404);
  const local = await conHost('/.well-known/oauth-authorization-server', 'localhost:3000');
  assert.equal(JSON.parse(local.cuerpo).issuer, 'http://localhost:3000');
}));

test('baseDe: el dominio del ERP, si no la dirección de Render y, en local, solo un Host de este ordenador', () => {
  const req = host => ({ headers: { host } });
  try {
    assert.equal(oauth.baseDe(req('localhost:3000')), 'http://localhost:3000');
    assert.equal(oauth.baseDe(req('127.0.0.1:8080')), 'http://127.0.0.1:8080');
    assert.equal(oauth.baseDe(req('[::1]:3000')), 'http://[::1]:3000');
    assert.equal(oauth.baseDe(req('erp.localhost')), 'http://erp.localhost');
    assert.equal(oauth.baseDe(req('LOCALHOST:3000')), 'http://localhost:3000');
    for (const malo of ['erptelecab.es', 'localhost.ejemplo.invalid', 'localhost:99999', 'localhost:3000/x', '', '127.0.0.2:3000']) {
      assert.equal(oauth.baseDe(req(malo)), null, malo);
    }
    process.env.RENDER_EXTERNAL_URL = 'https://erp-pruebas.onrender.com';
    assert.equal(oauth.baseDe(req('ataque.invalid')), 'https://erp-pruebas.onrender.com', 'en Render no se mira el Host');
    process.env.RENDER_EXTERNAL_URL = 'http://erp-pruebas.onrender.com';
    assert.equal(oauth.baseDe(req('ataque.invalid')), null, 'la de Render tiene que ser https');
    process.env.DOMINIO_ERP = 'erp.ejemplo.invalid';
    assert.equal(oauth.baseDe(req('localhost:3000')), 'https://erp.ejemplo.invalid', 'el dominio manda');
  } finally {
    delete process.env.DOMINIO_ERP;
    delete process.env.RENDER_EXTERNAL_URL;
  }
});

// ── El camino entero ────────────────────────────────────────────────────────

test('el flujo entero: pantalla → Permitir → código → pases → renovar, y en la base solo huellas', () => conBase(async ({ consulta, fabrica }) => {
  olvidarFallos();
  const u = await persona(fabrica, consulta);
  entrarComo(u);
  await conServidor(async url => {
    const p = await pedirPantalla(url);
    assert.equal(p.r.status, 200);
    // Lo que dice la pantalla, con layout-auth.
    assert.match(p.html, /Claude Code quiere entrar al ERP con tu usuario/);
    assert.ok(p.html.includes(u.email) && p.html.includes(u.nombre), 'con qué usuario');
    assert.match(p.html, /un programa de este ordenador/);
    // Etapa 2 (db/328): prepara cambios, y ninguno se hace sin confirmarlo.
    assert.match(p.html, /Puede preparar cambios que tú puedas hacer; ninguno se hace sin que lo confirmes/);
    assert.match(p.html, /Configuración/);
    assert.match(p.html, /name="decision" value="permitir"[^>]*>Permitir</);
    assert.match(p.html, /name="decision" value="denegar"[^>]*>No permitir</);
    assert.match(p.html, /class="tarjeta-acceso"/, 'dentro de layout-auth');
    // Sin JavaScript: el único script es el del tema del layout, con su nonce.
    const scripts = [...p.html.matchAll(/<script\b[^>]*>/g)].map(m => m[0]);
    assert.deepEqual(scripts, ['<script nonce="nonce-de-prueba">']);
    // La CSP de ESTA respuesta: el origen exacto de la vuelta, sin marcos, y el nonce de app.js intacto.
    const csp = p.r.headers.get('content-security-policy');
    assert.match(csp, /form-action 'self' http:\/\/localhost:53682(;|$)/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /script-src 'self' 'nonce-nonce-de-prueba' https:\/\/cdnjs\.cloudflare\.com/);
    assert.match(csp, /base-uri 'self'/);
    assert.ok(!/frame-ancestors 'self'/.test(csp));
    assert.match(p.r.headers.get('content-security-policy-report-only'), /form-action 'self' http:\/\/localhost:53682/);
    assert.equal(p.r.headers.get('x-frame-options'), 'DENY');
    assert.equal(p.r.headers.get('cache-control'), 'no-store');

    const campos = ocultos(p.html);
    assert.equal(campos.client_id, CLAUDE);
    assert.equal(campos.redirect_uri, VUELTA);
    assert.ok(campos.csrf, 'lleva la firma del formulario');

    const r = await enviar(url, '/ia/autorizar', { ...campos, decision: 'permitir' });
    assert.equal(r.status, 302);
    const loc = r.headers.get('location');
    assert.ok(loc.startsWith(VUELTA + '?'), loc);
    const vuelto = consultaDe(loc);
    assert.match(vuelto.code, /^tcia_cod_[A-Za-z0-9_-]{43}$/);
    assert.equal(vuelto.state, 'estado-123');
    assert.equal(vuelto.iss, url);

    const cli = (await consulta('SELECT * FROM ia_cliente WHERE id = $1', [CLAUDE])).rows[0];
    assert.equal(cli.nombre, 'Claude Code');
    assert.deepEqual(cli.redirect_uris, ['http://localhost/callback', 'http://127.0.0.1/callback']);
    const con = await conexionDe(consulta, u.id);
    assert.equal(con.cliente_id, CLAUDE);
    assert.equal(con.recurso, url + '/mcp');
    assert.equal(con.cerrada_en, null);
    const cod = (await consulta('SELECT * FROM ia_codigo WHERE conexion_id = $1', [con.id])).rows[0];
    assert.equal(cod.huella, sha(vuelto.code), 'del código, solo su huella');
    assert.equal(cod.redirect_uri, VUELTA);

    const t = await canjear(url, { grant_type: 'authorization_code', code: vuelto.code, redirect_uri: VUELTA,
      client_id: CLAUDE, code_verifier: p.verificador, resource: url + '/mcp' });
    assert.equal(t.estado, 200, JSON.stringify(t.json));
    assert.equal(t.r.headers.get('cache-control'), 'no-store');
    assert.equal(t.r.headers.get('pragma'), 'no-cache');
    assert.deepEqual(Object.keys(t.json).sort(), ['access_token', 'expires_in', 'refresh_token', 'scope', 'token_type']);
    assert.match(t.json.access_token, /^tcia_at_[A-Za-z0-9_-]{43}$/);
    assert.match(t.json.refresh_token, /^tcia_rt_[A-Za-z0-9_-]{43}$/);
    assert.equal(t.json.token_type, 'Bearer');
    assert.equal(t.json.expires_in, 3600);
    assert.equal(t.json.scope, 'erp');
    const pases = (await consulta('SELECT huella, tipo FROM ia_token WHERE conexion_id = $1 ORDER BY tipo', [con.id])).rows;
    assert.deepEqual(pases, [{ huella: sha(t.json.access_token), tipo: 'acceso' }, { huella: sha(t.json.refresh_token), tipo: 'renovar' }]);

    // Lo que usará /mcp.
    const v = await oauth.verificarPase(t.json.access_token, url + '/mcp');
    assert.deepEqual(v.conexion, { id: Number(con.id), clienteId: CLAUDE, clienteNombre: 'Claude Code' });
    assert.deepEqual(v.usuario, { id: u.id, nombre: u.nombre, apellidos: u.apellidos, email: u.email, rol: 'oficina', accesoTotal: false });
    assert.ok(Number.isInteger(v.expiraEn) && v.expiraEn > Date.now() / 1000);
    assert.equal(await oauth.verificarPase(t.json.access_token, 'http://otro.invalid/mcp'), null, 'un pase solo vale para su recurso');
    assert.equal(await oauth.verificarPase(t.json.refresh_token, url + '/mcp'), null, 'el de renovar no abre /mcp');
    assert.equal(await oauth.verificarPase('tcia_at_' + 'x'.repeat(43), url + '/mcp'), null);
    assert.ok((await conexionDe(consulta, u.id)).ultimo_uso, 'apunta el último uso');

    // Renovar: un par nuevo, y el nuevo de acceso vale.
    const t2 = await canjear(url, { grant_type: 'refresh_token', refresh_token: t.json.refresh_token, client_id: CLAUDE, resource: url + '/mcp' });
    assert.equal(t2.estado, 200, JSON.stringify(t2.json));
    assert.notEqual(t2.json.refresh_token, t.json.refresh_token);
    assert.notEqual(t2.json.access_token, t.json.access_token);
    assert.ok(await oauth.verificarPase(t2.json.access_token, url + '/mcp'));
    // La conexión no caduca nunca (Camilo, 14/12/2026): los de renovar no tienen fecha;
    // el de acceso, una hora.
    const fechas = (await consulta(`SELECT tipo, caduca_en = 'infinity'::timestamptz AS nunca,
      round(extract(epoch FROM caduca_en - emitido_en)) AS seg FROM ia_token WHERE huella IN ($1, $2) ORDER BY tipo`, [sha(t2.json.access_token), sha(t2.json.refresh_token)])).rows;
    assert.deepEqual(fechas.map(f => [f.tipo, f.nunca]), [['acceso', false], ['renovar', true]]);
    assert.equal(Number(fechas[0].seg), 3600);

    // La tarjeta de Configuración la ve conectada.
    const mias = await oauth.conexionesDe(u.id);
    assert.equal(mias.length, 1);
    assert.equal(mias[0].programa, 'Claude Code');
    assert.ok(mias[0].creadaEn && mias[0].ultimoUso);
  });
}));

test('Codex, por 127.0.0.1 con su puerto, y un desarrollador sin la llave: entran', () => conBase(async ({ consulta, fabrica }) => {
  olvidarFallos();
  const dev = await persona(fabrica, consulta, { rol: 'desarrollador', llave: false });
  entrarComo(dev);
  await conServidor(async url => {
    const p = await pedirPantalla(url, { client_id: CODEX, redirect_uri: 'http://127.0.0.1:1455/callback' });
    assert.equal(p.r.status, 200, 'controlAcceso le deja pasar por su acceso total');
    assert.match(p.html, /Codex quiere entrar al ERP con tu usuario/);
    assert.match(p.r.headers.get('content-security-policy'), /form-action 'self' http:\/\/127\.0\.0\.1:1455(;|$)/);
    const { acceso } = await conectar(url, { clientId: CODEX, vuelta: 'http://127.0.0.1:1455/callback' });
    const v = await oauth.verificarPase(acceso, url + '/mcp');
    assert.equal(v.usuario.rol, 'desarrollador');
    assert.equal(v.usuario.accesoTotal, true);
    assert.equal(v.conexion.clienteNombre, 'Codex');
  });
}));

// ── La vuelta y el programa ─────────────────────────────────────────────────

test('la vuelta: otro puerto vale; otra ruta, otro host, un fragmento o un programa desconocido → pantalla de error, nunca redirección', () => conBase(async ({ consulta, fabrica }) => {
  const u = await persona(fabrica, consulta);
  entrarComo(u);
  await conServidor(async url => {
    const bueno = await pedirPantalla(url, { redirect_uri: 'http://localhost:61999/callback' });
    assert.equal(bueno.r.status, 200);
    assert.match(bueno.r.headers.get('content-security-policy'), /form-action 'self' http:\/\/localhost:61999(;|$)/);
    assert.equal((await pedirPantalla(url, { redirect_uri: 'http://127.0.0.1/callback' })).r.status, 200, 'la de la ficha, tal cual');

    const malas = ['http://localhost:53682/otra', 'http://localhost:53682/callback/', 'http://evil.invalid/callback',
      'https://localhost:53682/callback', 'http://localhost:53682/callback#x', 'http://localhost:53682/callback?x=1',
      'http://usuario@localhost:53682/callback', 'http://[::1]:53682/callback', 'nada'];
    for (const vuelta of malas) {
      const p = await pedirPantalla(url, { redirect_uri: vuelta });
      assert.equal(p.r.status, 400, vuelta);
      assert.equal(p.r.headers.get('location'), null, `${vuelta}: sin redirección`);
      assert.match(p.html, /La dirección de vuelta no es válida/);
    }
    for (const clientId of ['https://ejemplo.invalid/cliente.json', '', 'https://claude.ai/oauth/claude-code-client-metadata/']) {
      const p = await pedirPantalla(url, { client_id: clientId });
      assert.equal(p.r.status, 400, clientId);
      assert.equal(p.r.headers.get('location'), null);
      assert.match(p.html, /Programa no admitido/);
    }
    // Repetido (?client_id=a&client_id=b) tampoco.
    const r = await fetch(`${url}/ia/autorizar?client_id=${encodeURIComponent(CLAUDE)}&client_id=x&redirect_uri=${encodeURIComponent(VUELTA)}`, { redirect: 'manual' });
    assert.equal(r.status, 400);
    assert.equal(r.headers.get('location'), null);
  });
}));

test('iss en todas las vueltas, también en las de error; resource de otro servidor → invalid_target', () => conBase(async ({ consulta, fabrica }) => {
  olvidarFallos();
  const u = await persona(fabrica, consulta);
  entrarComo(u);
  await conServidor(async url => {
    const errorDe = async (cambios, error, conEstado = true) => {
      const p = await pedirPantalla(url, cambios);
      assert.equal(p.r.status, 302, JSON.stringify(cambios));
      const loc = p.r.headers.get('location');
      assert.ok(loc.startsWith(VUELTA + '?'));
      const q = consultaDe(loc);
      assert.equal(q.error, error, JSON.stringify(cambios));
      assert.ok(q.error_description);
      assert.equal(q.iss, url, 'iss también en los errores');
      if (conEstado) assert.equal(q.state, 'estado-123');
      assert.ok(!q.code);
    };
    await errorDe({ code_challenge_method: 'plain' }, 'invalid_request');
    await errorDe({ code_challenge_method: undefined }, 'invalid_request');
    await errorDe({ code_challenge: 'corto' }, 'invalid_request');
    await errorDe({ code_challenge: undefined }, 'invalid_request');
    await errorDe({ response_type: 'token' }, 'unsupported_response_type');
    await errorDe({ response_type: undefined }, 'invalid_request');
    await errorDe({ resource: 'http://otro.invalid/mcp' }, 'invalid_target');
    await errorDe({ resource: url + '/otra' }, 'invalid_target');
    await errorDe({ state: 'x'.repeat(1001) }, 'invalid_request', false);

    // El resource se compara en su forma canónica; sin resource, el de siempre.
    assert.equal((await pedirPantalla(url, { resource: url.replace('http://', 'HTTP://') + '/mcp/' })).r.status, 200);
    assert.equal((await pedirPantalla(url, { resource: undefined, scope: undefined, state: undefined })).r.status, 200);

    // «No permitir»: access_denied, con state e iss, y no se crea nada.
    const p = await pedirPantalla(url);
    const r = await enviar(url, '/ia/autorizar', { ...ocultos(p.html), decision: 'denegar' });
    assert.equal(r.status, 302);
    const q = consultaDe(r.headers.get('location'));
    assert.deepEqual([q.error, q.state, q.iss, q.code], ['access_denied', 'estado-123', url, undefined]);
    assert.equal(await conexionDe(consulta, u.id), undefined);

    // Sin state: la vuelta no se inventa uno.
    const sinEstado = await pedirPantalla(url, { state: undefined });
    const r2 = await enviar(url, '/ia/autorizar', { ...ocultos(sinEstado.html), decision: 'permitir' });
    const q2 = consultaDe(r2.headers.get('location'));
    assert.ok(q2.code && q2.iss === url && !('state' in q2));

    // En el canje: un resource que no es el de la conexión.
    const p3 = await pedirPantalla(url);
    const r3 = await enviar(url, '/ia/autorizar', { ...ocultos(p3.html), decision: 'permitir' });
    const t = await canjear(url, { grant_type: 'authorization_code', code: consultaDe(r3.headers.get('location')).code,
      redirect_uri: VUELTA, client_id: CLAUDE, code_verifier: p3.verificador, resource: 'http://otro.invalid/mcp' });
    assert.equal(t.estado, 400);
    assert.equal(t.json.error, 'invalid_target');
  });
}));

// ── Los códigos y los pases que se usan dos veces ───────────────────────────

test('PKCE: un code_verifier que no casa da invalid_grant, y el código ya no vale ni con el bueno', () => conBase(async ({ consulta, fabrica }) => {
  olvidarFallos();
  const u = await persona(fabrica, consulta);
  entrarComo(u);
  await conServidor(async url => {
    const p = await pedirPantalla(url);
    const r = await enviar(url, '/ia/autorizar', { ...ocultos(p.html), decision: 'permitir' });
    const code = consultaDe(r.headers.get('location')).code;
    const base = { grant_type: 'authorization_code', code, redirect_uri: VUELTA, client_id: CLAUDE };
    const malo = await canjear(url, { ...base, code_verifier: pkce().verificador });
    assert.equal(malo.estado, 400);
    assert.equal(malo.json.error, 'invalid_grant');
    const forma = await canjear(url, { ...base, code_verifier: 'corto' });
    assert.equal(forma.json.error, 'invalid_request', 'un verifier sin la forma de PKCE');
    const bueno = await canjear(url, { ...base, code_verifier: p.verificador });
    assert.equal(bueno.json.error, 'invalid_grant', 'el código se gastó en el intento malo');
  });
}));

test('un código usado dos veces cierra la conexión y anula sus pases', () => conBase(async ({ consulta, fabrica }) => {
  olvidarFallos();
  const u = await persona(fabrica, consulta);
  entrarComo(u);
  await conServidor(async url => {
    const c = await conectar(url);
    assert.ok(await oauth.verificarPase(c.acceso, url + '/mcp'));
    const otra = await canjear(url, { grant_type: 'authorization_code', code: c.codigo, redirect_uri: VUELTA,
      client_id: CLAUDE, code_verifier: c.verificador });
    assert.equal(otra.estado, 400);
    assert.equal(otra.json.error, 'invalid_grant');
    const con = await conexionDe(consulta, u.id);
    assert.ok(con.cerrada_en);
    assert.equal(con.motivo_cierre, 'código usado dos veces');
    assert.equal(await oauth.verificarPase(c.acceso, url + '/mcp'), null);
    const renovar = await canjear(url, { grant_type: 'refresh_token', refresh_token: c.renovar, client_id: CLAUDE });
    assert.equal(renovar.json.error, 'invalid_grant');
    const vivos = await consulta('SELECT count(*)::int AS n FROM ia_token WHERE conexion_id = $1 AND anulado_en IS NULL', [con.id]);
    assert.equal(vivos.rows[0].n, 0);
  });
}));

test('un pase de renovar usado dos veces cierra la conexión entera', () => conBase(async ({ consulta, fabrica }) => {
  olvidarFallos();
  const u = await persona(fabrica, consulta);
  entrarComo(u);
  await conServidor(async url => {
    const c = await conectar(url);
    const t2 = await canjear(url, { grant_type: 'refresh_token', refresh_token: c.renovar, client_id: CLAUDE });
    assert.equal(t2.estado, 200);
    const otra = await canjear(url, { grant_type: 'refresh_token', refresh_token: c.renovar, client_id: CLAUDE });
    assert.equal(otra.estado, 400);
    assert.equal(otra.json.error, 'invalid_grant');
    const con = await conexionDe(consulta, u.id);
    assert.equal(con.motivo_cierre, 'pase de renovar usado dos veces');
    assert.equal(await oauth.verificarPase(t2.json.access_token, url + '/mcp'), null, 'el par nuevo también cae');
    const nuevo = await canjear(url, { grant_type: 'refresh_token', refresh_token: t2.json.refresh_token, client_id: CLAUDE });
    assert.equal(nuevo.json.error, 'invalid_grant');
    // De otro programa, o caducado, no cierra nada: solo no vale.
    const d = await conectar(url);
    const ajeno = await canjear(url, { grant_type: 'refresh_token', refresh_token: d.renovar, client_id: CODEX });
    assert.equal(ajeno.json.error, 'invalid_grant');
    await consulta("UPDATE ia_token SET caduca_en = now() - interval '1 second' WHERE huella = $1", [sha(d.renovar)]);
    const caducado = await canjear(url, { grant_type: 'refresh_token', refresh_token: d.renovar, client_id: CLAUDE });
    assert.equal(caducado.json.error, 'invalid_grant');
    assert.equal((await conexionDe(consulta, u.id)).cerrada_en, null);
    assert.ok(await oauth.verificarPase(d.acceso, url + '/mcp'));
  });
}));

// ── La persona ──────────────────────────────────────────────────────────────

test('la persona bloqueada, sin la llave /ia o con las sesiones cortadas: su pase no vale y renovar da invalid_grant', () => conBase(async ({ consulta, fabrica }) => {
  olvidarFallos();
  const [bloqueada, sinLlave, cortada] = [await persona(fabrica, consulta), await persona(fabrica, consulta), await persona(fabrica, consulta)];
  await conServidor(async url => {
    const pases = new Map();
    for (const u of [bloqueada, sinLlave, cortada]) {
      entrarComo(u);
      pases.set(u.id, await conectar(url));
      assert.ok(await oauth.verificarPase(pases.get(u.id).acceso, url + '/mcp'));
    }
    sesionActual = null;

    await consulta("UPDATE usuario SET estado = 'bloqueado' WHERE id = $1", [bloqueada.id]);
    usuarios.olvidarUsuario(bloqueada.id);

    await consulta("DELETE FROM usuario_permiso WHERE usuario_id = $1 AND clave = '/ia'", [sinLlave.id]);
    permisos.invalidar(sinLlave.id);

    // En el test todo va en UNA transacción y now() no avanza: la conexión y el
    // corte tendrían la misma hora. Se lleva la conexión un minuto atrás, que es
    // lo que pasa de verdad (se conecta antes de que alguien corte).
    await consulta("UPDATE ia_conexion SET creada_en = creada_en - interval '1 minute' WHERE usuario_id = $1", [cortada.id]);
    await usuarios.cortarSesiones(cortada.id, { usuarioId: cortada.id, origen: 'acceso' });
    usuarios.olvidarCorte(cortada.id);

    for (const u of [bloqueada, sinLlave, cortada]) {
      const c = pases.get(u.id);
      assert.equal(await oauth.verificarPase(c.acceso, url + '/mcp'), null, `usuario ${u.id}`);
      const r = await canjear(url, { grant_type: 'refresh_token', refresh_token: c.renovar, client_id: CLAUDE });
      assert.equal(r.estado, 400);
      assert.equal(r.json.error, 'invalid_grant');
      olvidarFallos();
    }
    assert.deepEqual(await oauth.conexionesDe(cortada.id), [], 'la cortada ya no sale como conectada');

    // Sin la llave ni se ve la pantalla: controlAcceso, y el servicio por si acaso.
    entrarComo(sinLlave);
    const p = await pedirPantalla(url);
    assert.equal(p.r.status, 403);
    assert.equal(JSON.parse(p.html).vista, 'sin-permiso');
    const base = url;
    const sinPantalla = await oauth.pantallaDeConsentimiento({ base, usuario: sesionActual, consulta: {
      response_type: 'code', client_id: CLAUDE, redirect_uri: VUELTA, code_challenge: pkce().reto, code_challenge_method: 'S256' } });
    assert.equal(sinPantalla.error.estado, 403);
  });
}));

test('sin sesión, al login con la vuelta; y el login de Barcelona respeta /ia/autorizar', () => conBase(async ({ fabrica }) => {
  const u = await fabrica.usuario({ email: 'ia-barcelona@telecab.invalid' });
  await usuarios.fijarPassword('ia-barcelona@telecab.invalid', 'una-de-prueba-1', { origen: 'acceso' });
  await conServidor(async url => {
    const p = await pedirPantalla(url);
    assert.equal(p.r.status, 302);
    const loc = p.r.headers.get('location');
    assert.ok(loc.startsWith('/login?next='), loc);
    const next = decodeURIComponent(loc.slice('/login?next='.length));
    assert.ok(next.startsWith('/ia/autorizar?'), next);

    const entrar = (sede, n) => enviar(url, '/login', { email: 'ia-barcelona@telecab.invalid', password: 'una-de-prueba-1', sede, next: n });
    assert.equal((await entrar('barcelona', next)).headers.get('location'), next, 'Barcelona vuelve a la pantalla de permiso');
    assert.equal((await entrar('barcelona', '/inicio')).headers.get('location'), '/barcelona', 'lo demás de Madrid, como siempre');
    assert.equal((await entrar('madrid', next)).headers.get('location'), next);
    void u;
  }, { auth: require('../modules/Usuarios/auth.controller') });
}));

// ── La firma del formulario ─────────────────────────────────────────────────

test('la firma del «Permitir»: de otra persona, de otra sesión, con un parámetro cambiado o caducada → 400 y nada creado', () => conBase(async ({ consulta, fabrica }) => {
  olvidarFallos();
  const ana = await persona(fabrica, consulta);
  const otra = await persona(fabrica, consulta);
  await conServidor(async url => {
    entrarComo(ana, 'sid-ana');
    const p = await pedirPantalla(url);
    const campos = ocultos(p.html);
    const rechazada = async (datos, quien) => {
      sesionActual = quien;
      const r = await enviar(url, '/ia/autorizar', { ...datos, decision: 'permitir' });
      assert.equal(r.status, 400);
      assert.equal(r.headers.get('location'), null);
      assert.match(await r.text(), /Esta pantalla ya no vale/);
    };
    const comoAna = { ...sesionActual };
    await rechazada(campos, { ...comoAna, id: otra.id, email: otra.email });
    await rechazada(campos, { ...comoAna, sid: 'sid-de-otro-navegador' });
    await rechazada({ ...campos, state: 'otro-estado' }, comoAna);
    await rechazada({ ...campos, code_challenge: pkce().reto }, comoAna);
    await rechazada({ ...campos, csrf: 'inventado.xxx' }, comoAna);
    const { csrf, ...sinFirma } = campos;
    await rechazada(sinFirma, comoAna);
    const datos = JSON.parse(Buffer.from(csrf.split('.')[0], 'base64url').toString());
    await rechazada({ ...campos, csrf: sesion.firmarDato({ ...datos, exp: Date.now() - 1 }) }, comoAna);
    assert.equal(await conexionDe(consulta, ana.id), undefined);
    assert.equal(await conexionDe(consulta, otra.id), undefined);

    // Con la buena, sí.
    sesionActual = comoAna;
    const r = await enviar(url, '/ia/autorizar', { ...campos, decision: 'permitir' });
    assert.equal(r.status, 302);
  });
}));

// ── Desconectar ─────────────────────────────────────────────────────────────

test('revocar: el programa se desconecta; un pase inventado o de otro programa no cambia nada; siempre 200', () => conBase(async ({ consulta, fabrica }) => {
  olvidarFallos();
  const u = await persona(fabrica, consulta);
  entrarComo(u);
  await conServidor(async url => {
    const c = await conectar(url);
    for (const datos of [{ token: 'tcia_rt_' + 'a'.repeat(43) }, { token: 'cualquier-cosa' }, {},
      { token: c.renovar, client_id: CODEX }]) {
      const r = await enviar(url, '/oauth/revocar', datos);
      assert.equal(r.status, 200, JSON.stringify(datos));
    }
    assert.ok(await oauth.verificarPase(c.acceso, url + '/mcp'), 'sigue conectado');
    const r = await enviar(url, '/oauth/revocar', { token: c.renovar, token_type_hint: 'refresh_token', client_id: CLAUDE });
    assert.equal(r.status, 200);
    assert.equal((await conexionDe(consulta, u.id)).motivo_cierre, 'desconectado desde el programa');
    assert.equal(await oauth.verificarPase(c.acceso, url + '/mcp'), null);
    assert.equal((await fetch(url + '/oauth/revocar')).status, 405);
  });
}));

test('Configuración: cada uno ve y desconecta solo lo suyo, y lo que ya no tiene pases vivos no sale', () => conBase(async ({ consulta, fabrica }) => {
  olvidarFallos();
  const ana = await persona(fabrica, consulta);
  const otra = await persona(fabrica, consulta);
  entrarComo(ana);
  await conServidor(async url => {
    const c1 = await conectar(url);
    await conectar(url, { clientId: CODEX, vuelta: 'http://127.0.0.1:1455/callback' });
    // Un «Permitir» cuyo código nadie canjeó: no tiene pases y no sale.
    const p = await pedirPantalla(url);
    await enviar(url, '/ia/autorizar', { ...ocultos(p.html), decision: 'permitir' });

    const mias = await oauth.conexionesDe(ana.id);
    assert.deepEqual(mias.map(x => x.programa).sort(), ['Claude Code', 'Codex']);
    assert.deepEqual(Object.keys(mias[0]).sort(), ['creadaEn', 'id', 'programa', 'ultimoUso']);
    assert.deepEqual(await oauth.conexionesDe(otra.id), []);

    const claude = mias.find(x => x.programa === 'Claude Code');
    await assert.rejects(oauth.desconectar({ usuarioId: otra.id, conexionId: claude.id }), /Esa conexión no es tuya/);
    await assert.rejects(oauth.desconectar({ usuarioId: ana.id, conexionId: 'x' }), /Esa conexión no es tuya/);
    assert.ok(await oauth.verificarPase(c1.acceso, url + '/mcp'));

    assert.deepEqual(await oauth.desconectar({ usuarioId: ana.id, conexionId: claude.id }), { cerrada: true });
    assert.deepEqual(await oauth.desconectar({ usuarioId: ana.id, conexionId: claude.id }), { cerrada: false, yaEstaba: true });
    assert.equal(await oauth.verificarPase(c1.acceso, url + '/mcp'), null);
    const fila = (await consulta('SELECT cerrada_por, motivo_cierre FROM ia_conexion WHERE id = $1', [claude.id])).rows[0];
    assert.deepEqual(fila, { cerrada_por: ana.id, motivo_cierre: 'desconectado en Configuración' });
    assert.deepEqual((await oauth.conexionesDe(ana.id)).map(x => x.programa), ['Codex']);
  });
}));

// ── El canje, por fuera ─────────────────────────────────────────────────────

test('el canje: programa desconocido → 401 invalid_client; grant_type raro → unsupported_grant_type; ocho fallos y la IP espera (429)', () => conBase(async () => {
  olvidarFallos();
  await conServidor(async url => {
    const desconocido = await canjear(url, { grant_type: 'refresh_token', refresh_token: 'tcia_rt_' + 'a'.repeat(43), client_id: 'https://ejemplo.invalid/c.json' });
    assert.equal(desconocido.estado, 401);
    assert.equal(desconocido.json.error, 'invalid_client');
    const raro = await canjear(url, { grant_type: 'password', client_id: CLAUDE });
    assert.equal(raro.json.error, 'unsupported_grant_type');
    const sin = await canjear(url, {});
    assert.equal(sin.json.error, 'invalid_request');
    // En JSON también (lo admite el parser global de app.js).
    const r = await fetch(url + '/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ grant_type: 'authorization_code', client_id: CLAUDE }) });
    assert.equal((await r.json()).error, 'invalid_request');
    assert.equal((await fetch(url + '/oauth/token')).status, 405);

    // Van cuatro fallos; cuatro más y se frena.
    for (let i = 0; i < 4; i++) assert.equal((await canjear(url, { grant_type: 'nada' })).estado, 400);
    const frenado = await canjear(url, { grant_type: 'nada' });
    assert.equal(frenado.estado, 429);
    assert.equal(frenado.json.error, 'temporarily_unavailable');
    assert.ok(Number(frenado.r.headers.get('retry-after')) > 0);
    olvidarFallos();
  });
}));

// ── La vuelta al programa (15/12/2026) ──────────────────────────────────────

test('la vuelta al programa tras «Permitir» es una página que salta sola, con su enlace, y solo deja ir a ese programa', () => conBase(async ({ consulta, fabrica }) => {
  olvidarFallos();
  const u = await persona(fabrica, consulta);
  entrarComo(u);
  await conServidor(async url => {
    const p = await pedirPantalla(url, { client_id: CODEX, redirect_uri: 'http://127.0.0.1:46719/callback' });
    assert.equal(p.r.status, 200);
    const r = await enviarCrudo(url, '/ia/autorizar', { ...ocultos(p.html), decision: 'permitir' });
    assert.equal(r.status, 200, 'ya no es un 302 desde el formulario');
    const refresco = r.headers.get('refresh');
    assert.match(refresco, /^1; url=http:\/\/127\.0\.0\.1:46719\/callback\?code=tcia_cod_/);
    const html = await r.text();
    assert.match(html, /Volver a Codex/);
    assert.ok(html.includes('href="http://127.0.0.1:46719/callback?code='), 'el enlace para pulsarlo');
    assert.match(r.headers.get('content-security-policy'), /form-action 'self' http:\/\/127\.0\.0\.1:46719/);
    assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer');

    const p2 = await pedirPantalla(url, { client_id: CODEX, redirect_uri: 'http://127.0.0.1:46719/callback' });
    const no = await enviarCrudo(url, '/ia/autorizar', { ...ocultos(p2.html), decision: 'denegar' });
    assert.equal(no.status, 200);
    assert.match(no.headers.get('refresh'), /error=access_denied/);
    assert.match(await no.text(), /No se ha conectado nada/);
  });
}));
