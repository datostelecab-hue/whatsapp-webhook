// ============================================================
// ASISTENTES DE IA · LA PANTALLA DE «PERMITIR» (GET y POST /ia/autorizar)
// ============================================================
// Adonde manda Claude Code o Codex el navegador para que la persona dé permiso.
// Es la cara del ERP ante la IA: dice qué programa pide entrar, con qué usuario,
// adónde vuelve y qué podrá hacer, y tiene «Permitir» y «No permitir».
//
// VA EN app.js DETRÁS DE cargarPermisos, como una pantalla más, y así hereda lo
// que ya hace la casa: sin sesión, `protegido` manda al login con `next` y se
// vuelve aquí al entrar; con la contraseña provisional, `forzarCambio` obliga a
// cambiarla; y `controlAcceso` exige la llave '/ia' (el superadmin y el
// desarrollador, por su acceso total). El servicio lo vuelve a mirar en la base.
//
// SIN JAVASCRIPT. layout-auth no carga los scripts de la casa, y aquí no hace
// falta ninguno: es un formulario de los de siempre con dos botones. La CSP de
// ESTA respuesta se cambia para que el formulario pueda acabar en el programa
// (ver oauth.service.politicaDeLaPantalla).
'use strict';

const express = require('express');
const router = express.Router();
const oauth = require('./oauth.service');

const LAYOUT = 'layout-auth';

/** Lo que diga el servicio, en HTTP: una vuelta al programa, un error o la pantalla. */
function responder(res, r) {
  // Ni la pantalla (lleva la firma del formulario) ni sus errores se guardan,
  // y su dirección (con el reto y el state) no se le pasa a nadie al salir.
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  if (r.redireccion) return res.redirect(302, r.redireccion);
  if (r.error) {
    return res.status(r.error.estado).render('autorizar-error', { titulo: 'Conectar un asistente', layout: LAYOUT, ...r.error });
  }
  const p = r.pantalla;
  res.set('X-Frame-Options', 'DENY');
  res.set('Content-Security-Policy',
    oauth.politicaDeLaPantalla(res.getHeader('Content-Security-Policy'), p.origenVuelta, res.locals.nonce));
  const observada = res.getHeader('Content-Security-Policy-Report-Only');
  if (observada) res.set('Content-Security-Policy-Report-Only', oauth.politicaDeLaPantalla(observada, p.origenVuelta));
  return res.render('autorizar', { titulo: 'Conectar un asistente', layout: LAYOUT, ...p });
}

function fallo(res, e) {
  console.error('❌ [IA] pantalla de permiso:', e.message);
  return responder(res, { error: { estado: 500, titulo: 'No se pudo completar',
    mensaje: 'Algo ha fallado en el ERP al preparar la conexión.', consejo: 'Vuelve al programa y empieza otra vez la conexión desde allí.' } });
}

router.get('/autorizar', async (req, res) => {
  try {
    responder(res, await oauth.pantallaDeConsentimiento({ base: oauth.baseDe(req), consulta: req.query, usuario: req.usuario }));
  } catch (e) { fallo(res, e); }
});

router.post('/autorizar', async (req, res) => {
  try {
    responder(res, await oauth.decidir({ base: oauth.baseDe(req), cuerpo: req.body, usuario: req.usuario, ip: req.ip }));
  } catch (e) { fallo(res, e); }
});

module.exports = router;
