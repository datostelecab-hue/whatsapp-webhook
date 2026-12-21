// ============================================================
// BARCELONA · CONTROL — las rutas
// ============================================================
// Traduce HTTP a llamadas al servicio. No decide nada (ni la sede ni qué se
// pinta: lo fija control.service.js).
//
//   /barcelona/control                         la pantalla «En directo» de Madrid
//   /barcelona/control/api/directo             el plan de hoy contra BOLT
//   /barcelona/control/api/directo/ahora       qué hace cada uno ahora
//   POST /barcelona/control/api/llamada        apuntar la llamada
//   POST /barcelona/control/api/no-saldra      apuntar el «No saldrá»
//   POST /barcelona/control/api/no-saldra/quitar
//   /barcelona/control/api/historial-llamadas/:conductorId
//
// Nada más (Camilo, 21/12/2026: «En directo» más la llamada y el «No saldrá»):
// el resto de Control (histórico, campañas, km, reportes, J) no existe aquí y
// da 404. La llave es la de Control de Madrid, '/control': services/sedes.MODULOS
// hace que permisos lea /barcelona/control/... como /control/..., también al
// escribir. Contesta con la misma forma que el controlador de Madrid.

const express = require('express');
const router = express.Router();
const ctl = require('./control.service');
const actor = require('../../services/repo/actor');   // quién firma

/** Envoltorio: el error, legible. Un error que dice su código (`estado`) lo lleva. */
const responde = (fn, codigo = 500) => async (req, res) => {
  try {
    const r = await fn(req, res);
    if (!res.headersSent) res.json({ status: 'ok', ...(r && typeof r === 'object' ? r : {}) });
  } catch (e) {
    if (!e.estado) console.error(`❌ [Barcelona · Control] ${req.method} ${req.path}: ${e.stack || e.message}`);
    res.status(e.estado || codigo).json({ status: 'error', msg: e.message });
  }
};

router.get('/', (req, res) => {
  res.render('controlDirecto', {
    titulo: 'Barcelona · Control', seccion: 'bcn-control', layout: 'layout-gestion',
    ...ctl.paraLaPantalla(),
  });
});

router.get('/api/directo', responde(req => ctl.directo({ dia: req.query.dia })));
router.get('/api/directo/ahora', responde(() => ctl.ahora()));
router.get('/api/historial-llamadas/:conductorId', responde(req => ctl.historialLlamadas(req.params.conductorId)));

router.post('/api/llamada', responde(async req =>
  ctl.apuntarLlamada(req.body || {}, req.usuario, await actor.idDe(req)), 400));
router.post('/api/no-saldra', responde(async req =>
  ctl.marcarNoSale(req.body || {}, req.usuario, await actor.idDe(req)), 400));
router.post('/api/no-saldra/quitar', responde(async req =>
  ctl.quitarNoSale(req.body || {}, req.usuario, await actor.idDe(req)), 400));

module.exports = router;
