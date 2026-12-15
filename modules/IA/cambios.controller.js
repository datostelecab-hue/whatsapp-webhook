// ============================================================
// ASISTENTES DE IA · LOS CAMBIOS POR CONFIRMAR (/ia/cambios, db/328)
// ============================================================
// La IA de cada persona (Claude Code, Codex…) PREPARA cambios en el ERP con su
// usuario, y aquí es donde esa persona los ve y dice que sí o que no. Para los
// programas que no confirman en el chat (Codex) es la ÚNICA forma de hacerlos:
// la IA le da el enlace /ia/cambios/<id> y le llega un aviso al móvil o al
// ordenador. Para Claude Code es la otra forma, por si prefiere confirmarlo aquí.
//
//   GET  /ia/cambios                       la pantalla: los suyos (pendientes arriba)
//   GET  /ia/cambios/<id>                  la misma, con ese cambio destacado
//   GET  /ia/cambios/api/lista             los suyos, en JSON
//   GET  /ia/cambios/api/<id>              uno suyo
//   POST /ia/cambios/api/<id>/confirmar    lo HACE (propuestas.service.confirmar, canal 'erp')
//   POST /ia/cambios/api/<id>/rechazar     no lo hace, y ya no se puede confirmar
//
// VA EN app.js DETRÁS DE cargarPermisos, junto a la pantalla de «Permitir»: la
// sesión de la persona (cookie, SameSite=Lax) y la llave '/ia' que da
// controlAcceso. Lo demás —que el cambio sea SUYO, que siga pendiente, que
// todavía tenga el permiso de escribir de su pantalla— lo decide el servicio.
// Cada uno ve y confirma solo lo suyo: el número de un cambio de otro dice lo
// mismo que uno que no existe.
'use strict';

const express = require('express');
const router = express.Router();
const propuestas = require('./propuestas.service');

const yo = req => Number((req.usuario && req.usuario.id) || 0);

// Los «no» del servicio (fallo(): no es tuyo, ya está hecho, ya no tienes
// permiso, el cambio falló por esto…) se enseñan tal cual. Lo demás, genérico:
// el mensaje de dentro puede llevar SQL o datos.
function falla(res, req, e) {
  if (e && e.paraLaIA) return res.status(400).json({ status: 'error', msg: e.message });
  console.error('❌ [IA] /ia/cambios', req.method, req.path + ':', e && e.stack ? e.stack : e);
  return res.status(500).json({ status: 'error', msg: 'No se pudo completar en el ERP. Vuelve a intentarlo en un momento.' });
}
const responde = fn => async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try { res.json({ status: 'ok', ...(await fn(req)) }); } catch (e) { falla(res, req, e); }
};

function pantalla(req, res) {
  const destacado = req.params.id ? Number(req.params.id) : null;
  res.set('Cache-Control', 'no-store');
  res.render('ia-cambios', {
    titulo: 'Cambios de la IA', seccion: 'ia-cambios', layout: 'layout-gestion',
    destacado: Number.isSafeInteger(destacado) && destacado > 0 ? destacado : null,
  });
}

router.get('/cambios', pantalla);
router.get('/cambios/:id(\\d+)', pantalla);

router.get('/cambios/api/lista', responde(req => propuestas.lista(yo(req))));
router.get('/cambios/api/:id(\\d+)', responde(async req => ({ cambio: await propuestas.ficha(req.params.id, yo(req)) })));
router.post('/cambios/api/:id(\\d+)/confirmar', responde(req =>
  propuestas.confirmar({ propuestaId: req.params.id, canal: 'erp', usuarioId: yo(req) })));
router.post('/cambios/api/:id(\\d+)/rechazar', responde(req =>
  propuestas.rechazar({ propuestaId: req.params.id, usuarioId: yo(req), canal: 'erp' })));

module.exports = router;
