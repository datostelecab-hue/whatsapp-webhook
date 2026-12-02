// ============================================================
// LAS MULTAS — las rutas (ítems 10 y 11, db/313)
// ============================================================
// Se monta en `/multas`. Llaves: '/multas' (mirar: Daiane, Ignacio, Diana),
// '/multas/gestionar' (Daiane: subir, identificar, escalar, anular) y
// '/multas/escalado' (Ignacio: decidir las escaladas).
'use strict';

const express = require('express');
const router = express.Router();
const multas = require('./multas.service');
const actor = require('../../services/repo/actor');

const quien = async req => ({ usuarioId: (req.usuario && req.usuario.id) || await actor.idDe(req), rol: (req.usuario || {}).rol || '' });

const responde = fn => async (req, res) => {
  try { res.json({ status: 'ok', ...(await fn(req)) }); }
  catch (e) {
    console.error('❌ [Multas]', req.method, req.path + ':', e.message);
    res.status(e.status && e.status < 500 ? e.status : 400).json({ status: 'error', msg: e.message });
  }
};

router.get('/', async (req, res) => {
  const q = await quien(req);
  const [gestionar, escalado] = await Promise.all([multas.puede(q, multas.CLAVE_GESTIONAR), multas.puede(q, multas.CLAVE_ESCALADO)]);
  // «¿Quién tenía el coche?» (02/12/2026): el enlace desde la multa, para quien tenga su llave.
  let coche = ['superadmin', 'desarrollador'].includes(q.rol);
  if (!coche && q.usuarioId) {
    try { coche = (await require('../../services/permisos').clavesDe(q.usuarioId)).has('/quien-tenia-el-coche'); } catch (_) { coche = false; }
  }
  res.render('multas', { titulo: 'Multas', seccion: 'multas', layout: 'layout-gestion', puede: { gestionar, escalado, coche } });
});

router.get('/api/lista', responde(async req => multas.lista(await quien(req))));
router.get('/api/personas', responde(async req => multas.personas(await quien(req))));
router.get('/api/multa/:id', responde(async req => ({ ficha: await multas.ficha(req.params.id, await quien(req)) })));
router.post('/api/multa', responde(async req => multas.crear(req.body || {}, await quien(req))));
router.post('/api/multa/:id/atribuir', responde(async req => multas.atribuir(req.params.id, req.body || {}, await quien(req))));
router.post('/api/multa/:id/escalar', responde(async req => multas.escalar(req.params.id, req.body || {}, await quien(req))));
router.post('/api/multa/:id/descarte', responde(async req => multas.descarte(req.params.id, req.body || {}, await quien(req))));
router.post('/api/multa/:id/anular', responde(async req => multas.anular(req.params.id, req.body || {}, await quien(req))));
router.post('/api/multa/:id/recalcular', responde(async req => multas.recalcular(req.params.id, await quien(req))));

module.exports = router;
