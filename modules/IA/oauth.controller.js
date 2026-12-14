// ============================================================
// ASISTENTES DE IA · LO QUE PIDEN LAS MÁQUINAS — metadatos, canje y revocación
// ============================================================
// Las rutas de OAuth que llaman los programas (Claude Code, Codex) por su
// cuenta, sin navegador ni cookie:
//
//   GET  /.well-known/oauth-protected-resource[/mcp]  dónde se pide permiso para /mcp (RFC 9728)
//   GET  /.well-known/oauth-authorization-server      qué sabe hacer el ERP con OAuth (RFC 8414)
//   POST /oauth/token                                 código → pases, y renovar (OAuth 2.1)
//   POST /oauth/revocar                               el programa se desconecta (RFC 7009)
//
// VA EN app.js ANTES DE cargarSesion, a propósito: aquí no puede colarse la
// persona de una cookie (un POST desde un navegador la traería) ni hace falta
// pagar la consulta de la sesión. Y antes de `protegido`, que a una máquina
// sin sesión le contestaría con un 401 que no le dice adónde ir. La pantalla
// de «Permitir», que sí necesita la sesión, es autorizar.controller.js.
//
// Solo traduce HTTP: la regla entera está en oauth.service.js. Si la dirección
// del ERP no se puede saber (un Host que no es el del ERP), todo da 404.
'use strict';

const express = require('express');
const router = express.Router();
const oauth = require('./oauth.service');

const noEncontrado = res => res.status(404).json({ error: 'not_found', error_description: 'Esta dirección no es la del ERP' });

// Los metadatos cambian solo con un despliegue: cinco minutos de caché ahorran
// la ida y vuelta de cada programa que arranca.
function metadatos(res, datos) {
  res.set('Cache-Control', 'public, max-age=300');
  return res.json(datos);
}

function recurso(req, res) {
  const base = oauth.baseDe(req);
  return base ? metadatos(res, oauth.metadatosRecurso(base)) : noEncontrado(res);
}
router.get('/.well-known/oauth-protected-resource/mcp', recurso);
router.get('/.well-known/oauth-protected-resource', recurso);

router.get('/.well-known/oauth-authorization-server', (req, res) => {
  const base = oauth.baseDe(req);
  return base ? metadatos(res, oauth.metadatosServidor(base)) : noEncontrado(res);
});

// Lo que lleva un pase no se guarda en ningún sitio por el camino (OAuth 2.1 §3.2.3).
const sinGuardar = res => res.set({ 'Cache-Control': 'no-store', Pragma: 'no-cache' });

router.post('/oauth/token', async (req, res) => {
  sinGuardar(res);
  if (!oauth.baseDe(req)) return noEncontrado(res);
  try {
    const r = await oauth.canjear({ cuerpo: req.body, ip: req.ip });
    if (r.reintentar) res.set('Retry-After', String(r.reintentar));
    return res.status(r.estado).json(r.json);
  } catch (e) {
    console.error('❌ [IA] canje de pases:', e.message);
    return res.status(500).json({ error: 'server_error', error_description: 'No se pudo completar. Inténtalo de nuevo.' });
  }
});

// Siempre 200, exista el pase o no: la respuesta no dice qué pases existen.
// Solo si la base no contesta se dice (503): el programa no debe creer que se
// desconectó cuando el pase sigue valiendo.
router.post('/oauth/revocar', async (req, res) => {
  sinGuardar(res);
  if (!oauth.baseDe(req)) return noEncontrado(res);
  try {
    await oauth.revocar({ cuerpo: req.body });
    return res.status(200).end();
  } catch (e) {
    console.error('❌ [IA] revocar un pase:', e.message);
    return res.status(503).json({ error: 'temporarily_unavailable', error_description: 'No se pudo desconectar. Inténtalo de nuevo.' });
  }
});

// Un GET a estas dos no es OAuth: sin esto caería en las pantallas y acabaría
// en el login.
router.all(['/oauth/token', '/oauth/revocar'], (req, res) => res.set('Allow', 'POST').status(405).json({
  error: 'invalid_request', error_description: 'Solo POST',
}));

module.exports = router;
