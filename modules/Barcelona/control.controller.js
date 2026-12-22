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
//   /barcelona/control/historico               el Histórico de Madrid (21/12/2026)
//   /barcelona/control/api/historico?dia=      el parte de un día
//   /barcelona/control/historico/excel?dia=    (o ?desde=&hasta=, hasta 7 días)
//   /barcelona/control/historico/pdf?dia=&turno=
//
// Nada más (Camilo, 21/12/2026: «En directo» más la llamada y el «No saldrá»;
// ese mismo día, su Histórico con el Excel y el PDF): el resto de Control
// (campañas, km, reportes, J, trazos) no existe aquí y da 404. La llave es la
// de Control de Madrid: services/sedes.MODULOS hace que permisos lea
// /barcelona/control/... como /control/..., también al escribir, y el Histórico
// con la suya ('/control/historico'). Contesta con la misma forma que el
// controlador de Madrid.

const express = require('express');
const router = express.Router();
const ctl = require('./control.service');
const actor = require('../../services/repo/actor');   // quién firma

/** Un descargable: el servicio dice los bytes y el nombre, aquí solo se sirven. */
const descarga = (fn, mime) => async (req, res) => {
  try {
    const { bytes, nombre } = await fn(req);
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(bytes);
  } catch (e) {
    console.error(`❌ [Barcelona · Control] ${req.path}: ${e.stack || e.message}`);
    res.status(400).json({ status: 'error', msg: e.message });
  }
};
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PDF = 'application/pdf';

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

// EL HISTÓRICO (21/12/2026): la pantalla de Madrid con su `base`, y sus descargas.
router.get('/historico', (req, res) => {
  res.render('controlHistorico', {
    titulo: 'Barcelona · Control · Histórico', seccion: 'bcn-control', layout: 'layout-gestion',
    ...ctl.paraElHistorico(),
  });
});
router.get('/api/historico', responde(req => ctl.historico(req.query.dia)));
router.get('/historico/excel', descarga(req =>
  ctl.historicoExcel({ dia: req.query.dia, desde: req.query.desde, hasta: req.query.hasta }), XLSX));
router.get('/historico/pdf', descarga(req =>
  ctl.historicoPdf({ dia: req.query.dia, turno: req.query.turno }), PDF));

module.exports = router;
