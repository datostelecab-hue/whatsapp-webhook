// ============================================================
// BARCELONA · CALL CENTER — las rutas (21/12/2026)
// ============================================================
// Traduce HTTP a llamadas al servicio. No decide nada (ni la sede ni qué se
// pinta: lo fija modules/Control/callcenter.service.js).
//
//   /barcelona/callcenter                          la pantalla del Call Center de Madrid
//   /barcelona/callcenter/api/catalogo             los clusters, para pintar y filtrar
//   /barcelona/callcenter/api/datos                los KPIs y las llamadas del periodo
//   /barcelona/callcenter/api/por-conductor        una fila por persona llamada
//   /barcelona/callcenter/api/historia/:conductorId  toda su historia, si es de Barcelona
//
// Camilo, 21/12/2026: «Ver y analizar sus llamadas». Son las de SU Control
// (`llamada_seguimiento` con la sede de Barcelona, db/335). Solo se lee: no hay
// ninguna ruta POST, ni registrar ni resolver, porque lo que se teclea en el
// Call Center (`llamada_cc`) no tiene sede. La llave es la de Madrid,
// '/callcenter': services/sedes.MODULOS hace que permisos lea
// /barcelona/callcenter/... como /callcenter/....
//
// La historia de una persona entra por el Control de Barcelona
// (control.service.historialLlamadas), que comprueba antes que es de allí: la de
// alguien de Madrid da 400. Contesta con la misma forma que el de Madrid.

const express = require('express');
const router = express.Router();
const cc = require('../Control/callcenter.service');
const ctl = require('./control.service');

const SEDE = 'barcelona';
const DE_LA_SEDE = { sede: SEDE };

/** Envoltorio: el error, legible. Un error que dice su código (`estado`) lo lleva. */
const responde = (fn, codigo = 500) => async (req, res) => {
  try {
    const r = await fn(req);
    if (!res.headersSent) res.json({ status: 'ok', ...(r && typeof r === 'object' ? r : {}) });
  } catch (e) {
    if (!e.estado) console.error(`❌ [Barcelona · Call Center] ${req.method} ${req.path}: ${e.stack || e.message}`);
    res.status(e.estado || codigo).json({ status: 'error', msg: e.message });
  }
};

const rango = req => ({ desde: (req.query || {}).desde, hasta: (req.query || {}).hasta, ...DE_LA_SEDE });

router.get('/', (req, res) => {
  // ?conductor=<id> abre su historia, como en Madrid. El WhatsApp del bot es de
  // Madrid: desde aquí no se enlaza.
  const conductor = /^\d+$/.test(String(req.query.conductor || '')) ? String(req.query.conductor) : '';
  res.render('callCenter', {
    titulo: 'Barcelona · Call Center', seccion: 'bcn-callcenter', layout: 'layout-gestion',
    ...cc.paraLaPantalla(DE_LA_SEDE), abrirConductor: conductor, verWhatsapp: false,
  });
});

router.get('/api/catalogo', (req, res) =>
  res.json({ status: 'ok', catalogo: cc.CATALOGO, universales: cc.RESULTADOS_UNIVERSALES }));
router.get('/api/datos', responde(req => cc.panelDelPeriodo(rango(req))));
router.get('/api/por-conductor', responde(req => cc.porConductor(rango(req))));
router.get('/api/historia/:conductorId', responde(req => ctl.historialLlamadas(req.params.conductorId), 400));

module.exports = router;
