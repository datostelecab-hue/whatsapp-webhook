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
// Un documento va de uno en uno, en base64 (hasta 20 MB de fichero).
router.use('/api/documento', express.json({ limit: '30mb' }));

const quien = async req => ({ usuarioId: await actor.idDe(req), rol: (req.usuario || {}).rol || '' });

const responde = fn => async (req, res) => {
  try {
    const r = await fn(req, res);
    if (!res.headersSent) res.json({ status: 'ok', ...(r && typeof r === 'object' ? r : {}) });
  } catch (e) {
    if (!e.estado) console.error(`❌ [Barcelona · Plantilla] ${req.method} ${req.path}: ${e.stack || e.message}`);
    // `pide`: lo que falta para poder guardarlo (un motivo). La pantalla lo pregunta y lo reenvía.
    res.status(e.estado || 400).json({ status: 'error', msg: e.message, conflicto: e.conflicto, pide: e.pide });
  }
};

router.get('/', async (req, res) => {
  const q = await quien(req).catch(() => ({ rol: (req.usuario || {}).rol || '' }));
  // Sin el catálogo la pantalla se ve igual: solo no se puede cambiar la situación de nadie.
  const catalogos = await plantilla.situacionesParaLaPantalla(q).catch(e => {
    console.error(`⚠️  [Barcelona · Plantilla] catálogo de situaciones: ${e.message}`);
    return { situaciones: [], tiposPermiso: [], vacaciones: { puede: false } };
  });
  res.render('barcelona-plantilla', {
    titulo: 'Barcelona · Plantilla', seccion: 'bcn-plantilla', layout: 'layout-gestion',
    rol: q.rol, catalogos,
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
// Su situación: vacaciones, bajas, permisos… Las mismas rutas que en Madrid (23/12/2026).
router.post('/api/conductor/:id/situacion', responde(async req => plantilla.cambiarSituacion(req.params.id, req.body || {}, await quien(req))));
router.post('/api/conductor/:id/ausencia', responde(async req => plantilla.anadirAusencia(req.params.id, req.body || {}, await quien(req))));
router.put('/api/conductor/:id/situacion/:filaId', responde(async req => plantilla.editarAusencia(req.params.id, req.params.filaId, req.body || {}, await quien(req))));
router.delete('/api/conductor/:id/situacion/:filaId', responde(async req => plantilla.borrarAusencia(req.params.id, req.params.filaId, await quien(req))));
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

// ── Los documentos de la ficha (02/12/2026) ────────────────────────────────
router.get('/api/tipos-documento', responde(() => plantilla.tiposDocumento()));
// Lo que se le ha cambiado, del libro de auditoría (02/12/2026).
router.get('/api/conductor/:id/historial', responde(req => plantilla.historial(req.params.id)));
// La ficha de alta en PDF, guardada en sus documentos (la de Barcelona: sin centro, 1.500 €).
router.post('/api/conductor/:id/ficha-alta', responde(async req => plantilla.fichaDeAlta(req.params.id, req.body || {}, await quien(req))));
// De la ETT a plantilla propia: la ETT acaba la víspera y abre el contrato propio.
router.post('/api/conductor/:id/a-propia', responde(async req => plantilla.aPropia(req.params.id, req.body || {}, await quien(req))));
router.post('/api/conductor/:id/foto', responde(async req => plantilla.subirFoto(req.params.id, req.body || {}, await quien(req))));
router.get('/api/conductor/:id/foto', async (req, res) => {
  try {
    const f = await plantilla.foto(req.params.id);
    if (!f) return res.status(404).send('Sin foto');
    res.set(require('../../services/adjuntos').cabecerasSeguras({ mime: f.mime || 'image/jpeg', nombre: 'foto' }));
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.send(f.bytes);
  } catch (e) {
    res.status(404).send('Sin foto');
  }
});
router.get('/api/conductor/:id/documentos', responde(req => plantilla.documentos(req.params.id)));
router.post('/api/documento', responde(async req => plantilla.subirDocumento(req.body || {}, await quien(req))));
router.delete('/api/documento/:id', responde(async req => plantilla.retirarDocumento(req.params.id, await quien(req))));
router.put('/api/documento/:id', responde(async req => plantilla.corregirDocumento(req.params.id, req.body || {}, await quien(req))));
// Muchos de una vez: primero de quién es cada uno (por su nombre); luego se suben de uno en uno.
router.post('/api/documentos/casar', responde(async req => plantilla.casarDocumentos(req.body || {}, await quien(req))));
// Se sirve por el ERP, con sus permisos: quien no entra en la Plantilla no lo ve.
router.get('/api/documento/:id/descargar', async (req, res) => {
  try {
    const d = await plantilla.descargarDocumento(req.params.id);
    res.set(require('../../services/adjuntos').cabecerasSeguras({ mime: d.mime, nombre: d.nombre }));
    res.send(d.bytes);
  } catch (e) {
    console.error(`❌ [PLANTILLA BCN] descargar ${req.params.id}: ${e.message}`);
    res.status(e.estado === 404 ? 404 : 400).send(e.estado === 404 ? 'No se encontró el documento' : e.message);
  }
});

module.exports = router;
