// ============================================================
// LA PLANTILLA DE BARCELONA — controlador (02/12/2026, db/319)
// ============================================================
// Traduce HTTP a llamadas al servicio. No decide nada.
//
//   /barcelona/plantilla                  la pantalla
//   /barcelona/plantilla/api/lista        → { filas, ... } (el Listado)
//   /barcelona/plantilla/api/ficha/:id    → { ficha }
//
// La llave es la de la Plantilla de Madrid ('/plantilla', por RUTA_A_CLAVE en
// services/permisos.js): quien lleva una lleva la otra. Lo contractual y lo
// personal, además, solo RR. HH. (lo mira el servicio).
'use strict';

const express = require('express');
const router = express.Router();
const plantilla = require('./plantilla.service');
const actor = require('../../services/repo/actor');

// El Excel de altas viaja en base64 dentro del JSON: con su propio límite.
router.use('/api/excel', express.json({ limit: '15mb' }));

const quien = async req => ({ usuarioId: await actor.idDe(req), rol: (req.usuario || {}).rol || '' });

const responde = fn => async (req, res) => {
  try {
    const r = await fn(req, res);
    if (!res.headersSent) res.json({ status: 'ok', ...(r && typeof r === 'object' ? r : {}) });
  } catch (e) {
    if (!e.estado) console.error(`❌ [Barcelona · Plantilla] ${req.method} ${req.path}: ${e.stack || e.message}`);
    res.status(e.estado || 400).json({ status: 'error', msg: e.message, conflicto: e.conflicto });
  }
};

router.get('/', async (req, res) => {
  const q = await quien(req).catch(() => ({ rol: (req.usuario || {}).rol || '' }));
  res.render('barcelona-plantilla', {
    titulo: 'Barcelona · Plantilla', seccion: 'bcn-plantilla', layout: 'layout-gestion',
    rol: q.rol,
  });
});

router.get('/api/lista', responde(async req => plantilla.lista(await quien(req))));
router.get('/api/ficha/:id', responde(async req => plantilla.ficha(req.params.id, await quien(req))));
router.get('/api/campos', responde(req => plantilla.campos((req.usuario || {}).rol)));
router.get('/api/bolt-libres', responde(req => plantilla.cuentasLibres(req.query.q)));

router.post('/api/conductor', responde(async req => plantilla.crear(req.body || {}, await quien(req))));
router.put('/api/conductor/:id', responde(async req => plantilla.actualizar(req.params.id, req.body || {}, await quien(req))));
router.post('/api/conductor/:id/telefono', responde(async req => plantilla.telefono(req.params.id, (req.body || {}).telefono, await quien(req))));
router.post('/api/conductor/:id/alta', responde(async req => plantilla.darDeAlta(req.params.id, req.body || {}, await quien(req))));
router.post('/api/conductor/:id/baja', responde(async req => plantilla.darDeBaja(req.params.id, req.body || {}, await quien(req))));
router.post('/api/conductor/:id/cancelar-baja', responde(async req => plantilla.cancelarBaja(req.params.id, await quien(req))));
router.post('/api/conductor/:id/bolt', responde(async req => plantilla.enlazarCuenta(req.params.id, (req.body || {}).driverUuid, await quien(req))));
router.delete('/api/conductor/:id/bolt/:uuid', responde(async req => plantilla.soltarCuenta(req.params.id, req.params.uuid, await quien(req))));
router.post('/api/contrato/:id', responde(async req => plantilla.corregirContrato(req.params.id, req.body || {}, await quien(req))));

router.post('/api/excel/previa', responde(async req => plantilla.previaExcel(req.body || {}, await quien(req))));
router.post('/api/excel/aplicar', responde(async req => plantilla.aplicarExcel(req.body || {}, await quien(req))));
router.get('/api/excel/modelo', async (req, res) => {
  try {
    const { bytes, nombre } = await plantilla.excelModelo();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(bytes);
  } catch (e) {
    console.error(`❌ [Barcelona · Plantilla] ${req.path}: ${e.stack || e.message}`);
    res.status(400).json({ status: 'error', msg: e.message });
  }
});

module.exports = router;
