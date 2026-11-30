// ============================================================
// LA CAJA — las rutas (ítem 12, db/314)
// ============================================================
// Se monta en `/caja`. Llaves: '/caja' (ver), '/caja/contar' (contar el lunes)
// y '/caja/firmar' (firmar el conteo y el arqueo mensual). El testigo, por la
// función 'caja_testigo'. El comprobante de cada cobro va en Recaudación.
'use strict';

const express = require('express');
const router = express.Router();
const caja = require('./caja.service');
const actor = require('../../services/repo/actor');

const quien = async req => ({ usuarioId: (req.usuario && req.usuario.id) || await actor.idDe(req), rol: (req.usuario || {}).rol || '' });

const responde = fn => async (req, res) => {
  try { res.json({ status: 'ok', ...(await fn(req)) }); }
  catch (e) {
    console.error('❌ [Caja]', req.method, req.path + ':', e.message);
    res.status(e.status && e.status < 500 ? e.status : 400).json({ status: 'error', msg: e.message });
  }
};

router.get('/', async (req, res) => {
  const q = await quien(req);
  const [contar, firmar] = await Promise.all([caja.puede(q, caja.CLAVE_CONTAR), caja.puede(q, caja.CLAVE_FIRMAR)]);
  res.render('caja', { titulo: 'Caja', seccion: 'caja', layout: 'layout-gestion', puede: { contar, firmar } });
});

router.get('/api/lista', responde(async req => caja.lista(await quien(req))));
router.get('/api/arqueo/:id', responde(async req => ({ ficha: await caja.ficha(req.params.id, await quien(req)) })));
router.post('/api/arqueo', responde(async req => caja.contar(req.body || {}, await quien(req))));
router.post('/api/arqueo/:id/firmar', responde(async req => caja.firmar(req.params.id, await quien(req))));
router.post('/api/arqueo/:id/testigo', responde(async req => caja.testigo(req.params.id, req.body || {}, await quien(req))));
router.post('/api/arqueo/:id/validar', responde(async req => caja.validar(req.params.id, req.body || {}, await quien(req))));
router.post('/api/arqueo/:id/anular', responde(async req => caja.anular(req.params.id, req.body || {}, await quien(req))));

module.exports = router;
