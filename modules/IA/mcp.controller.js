// ============================================================
// ASISTENTES DE IA · POST /mcp — la puerta del servidor MCP (db/327)
// ============================================================
// Por aquí entra todo lo que pide la IA (Claude Code, Codex…) una vez
// conectada: cada mensaje del protocolo es un POST con su pase en
// `Authorization: Bearer`. Este fichero solo traduce HTTP:
//   1. la dirección del ERP (oauth.service.baseDe); si no se sabe, 404;
//   2. un Origin que no es el del ERP → 403 (lo exige MCP: una página web
//      cualquiera no puede hablar con /mcp desde el navegador de nadie);
//   3. el pase: solo en la cabecera. Sin pase, o con uno que no vale → 401 con
//      WWW-Authenticate, que es lo que hace que el programa abra el «Permitir»
//      (Claude Code no lo arranca sin un 401). Los pases malos cuentan por IP;
//   4. un Server y un transporte del SDK NUEVOS para esta petición (sin sesión y
//      contestando en JSON), con el `quien` de la persona dentro. Lo demás
//      —qué herramientas, permisos, ritmo, solo lectura, los cambios que se
//      preparan y se confirman— lo deciden mcp.service y propuestas.service.
//
// VA EN app.js ANTES DE cargarSesion, junto al de OAuth: /mcp se autentica SOLO
// con el pase. Con la cookie detrás, un POST desde un navegador con la sesión
// abierta traería a su persona puesta (CSRF).
//
// GET y DELETE /mcp → 405. Sin sesión no hay stream de avisos (GET) ni sesión
// que cerrar (DELETE), y el transporte del SDK no lo contesta solo.
'use strict';

const express = require('express');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const contexto = require('../../services/contexto');
const limiteIntentos = require('../../services/limiteIntentos');
const oauthService = require('./oauth.service');
const mcpService = require('./mcp.service');

const router = express.Router();

/** Un error con forma de JSON-RPC (sin id: no se sabe a qué mensaje contesta). */
function errorRpc(res, estado, codigo, mensaje, cabeceras) {
  if (cabeceras) res.set(cabeceras);
  return res.status(estado).json({ jsonrpc: '2.0', error: { code: codigo, message: mensaje }, id: null });
}

/**
 * El 401 que pone a buscar permiso al programa: dónde están los metadatos del
 * recurso (RFC 9728) y qué scope pedir. Con `invalido`, además, que el pase que
 * trajo no vale (RFC 6750; el texto va sin tildes porque la cabecera es ASCII).
 */
function pedirPase(res, base, invalido) {
  const partes = [`resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`, 'scope="erp"'];
  if (invalido) partes.push('error="invalid_token"', 'error_description="El pase no vale o ha caducado"');
  return errorRpc(res, 401, -32001,
    invalido ? 'El pase no vale o ha caducado: hay que volver a conectar el programa con el ERP'
      : 'Hace falta conectar el programa con tu usuario del ERP',
    { 'WWW-Authenticate': 'Bearer ' + partes.join(', ') });
}

async function atenderMcp(req, res) {
  // Lo que contesta /mcp son datos de personas: que no se guarde en ningún sitio.
  res.set('Cache-Control', 'no-store');
  const base = oauthService.baseDe(req);
  if (!base) return errorRpc(res, 404, -32000, 'Esta dirección no es la del ERP');

  const origen = req.get('origin');
  if (origen && origen !== new URL(base).origin) return errorRpc(res, 403, -32000, 'Origen no permitido');
  if (req.query && req.query.access_token !== undefined) {
    return errorRpc(res, 400, -32600, 'El pase va en la cabecera Authorization: Bearer, nunca en la dirección');
  }

  const claveIp = 'ia-mcp-ip:' + req.ip;
  const espera = limiteIntentos.segundosBloqueo(claveIp);
  if (espera) {
    return errorRpc(res, 429, -32000, `Demasiados pases que no valen desde esta conexión: espera ${Math.ceil(espera / 60)} min`,
      { 'Retry-After': String(espera) });
  }
  const m = /^Bearer[ ]+([^\s]+)[ ]*$/i.exec(req.get('authorization') || '');
  // Sin pase no es un fallo: es la primera llamada de todo programa nuevo.
  if (!m) return pedirPase(res, base, false);

  let pase;
  try {
    pase = await oauthService.verificarPase(m[1], base + '/mcp');
  } catch (e) {
    // La base no contesta: eso no es un pase malo, y un 401 mandaría al programa
    // a pedir permiso otra vez para nada.
    console.error('❌ [IA] /mcp no pudo comprobar el pase:', e.message);
    return errorRpc(res, 503, -32000, 'El ERP no puede comprobar el pase ahora: vuelve a intentarlo en un momento');
  }
  if (!pase) {
    limiteIntentos.registrarFallo(claveIp);
    return pedirPase(res, base, true);
  }
  limiteIntentos.limpiar(claveIp);
  contexto.poner({ usuarioId: pase.usuario.id });

  // Lo que el SDK le pasa a cada manejador como extra.authInfo.
  req.auth = {
    token: m[1],
    clientId: pase.conexion.clienteId,
    scopes: ['erp'],
    expiresAt: pase.expiraEn,
    resource: new URL(base + '/mcp'),
    extra: { usuarioId: pase.usuario.id, conexionId: pase.conexion.id },
  };

  // Con la dirección del ERP: los cambios que prepare la IA llevan el enlace de
  // /ia/cambios donde la persona los confirma.
  const quien = await mcpService.quienDe(pase, { base });
  const servidor = mcpService.crearServidor(quien, pase.conexion);
  const transporte = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => {
    transporte.close().catch(() => {});
    servidor.close().catch(() => {});
  });
  await servidor.connect(transporte);
  await transporte.handleRequest(req, res, req.body);
}

router.post('/mcp', async (req, res) => {
  try {
    await atenderMcp(req, res);
  } catch (e) {
    console.error('❌ [IA] /mcp:', e && e.stack ? e.stack : e);
    if (!res.headersSent) errorRpc(res, 500, -32603, 'No se pudo atender la petición en el ERP');
  }
});

// Ni stream de avisos (GET) ni sesión que cerrar (DELETE): solo POST.
router.all('/mcp', (req, res) => {
  res.set('Allow', 'POST');
  return errorRpc(res, 405, -32000, 'Solo POST');
});

/**
 * UN CUERPO QUE NO ES JSON. El parser global de app.js lo corta antes de llegar
 * aquí con su 400 en HTML; a un programa MCP le sirve más un error de JSON-RPC
 * (-32700). Es un manejador de errores de Express y va al lado del router en
 * app.js: el router no lo puede llevar dentro, porque los errores de lo que va
 * antes (el parser) se saltan los routers. Cualquier otra ruta, como siempre.
 */
function cuerpoRoto(err, req, res, next) {
  if (req.path !== '/mcp' || res.headersSent || !err) return next(err);
  if (err.type === 'entity.parse.failed') return errorRpc(res, 400, -32700, 'El cuerpo no es JSON válido');
  if (err.type === 'entity.too.large') return errorRpc(res, 413, -32600, 'El mensaje es demasiado grande');
  return next(err);
}

module.exports = { router, cuerpoRoto };
