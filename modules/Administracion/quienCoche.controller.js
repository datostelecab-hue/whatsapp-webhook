// ============================================================
// ¿QUIÉN TENÍA EL COCHE? — las rutas (Administración, 02/12/2026)
// ============================================================
// Se monta en `/quien-tenia-el-coche`, con su llave propia (la que se da
// persona a persona en /usuarios: lo eligió Camilo). La llave la pone el
// catálogo de permisos por la ruta: aquí no se decide nada.
//
//   GET /                      la pantalla
//   GET /api/coches            las matrículas de la flota de Madrid, para elegir
//   GET /api/consulta          ?matricula=&fecha=aaaa-mm-dd&hora=hh:mm → lo que dice cada fuente
//   GET /api/justificante      lo mismo, en PDF
'use strict';

const express = require('express');
const router = express.Router();
const svc = require('./quienCoche.service');
const actor = require('../../services/repo/actor');

const quien = async req => ({ usuarioId: (req.usuario && req.usuario.id) || await actor.idDe(req), rol: (req.usuario || {}).rol || '' });
const falla = (res, req, e) => {
  console.error('❌ [¿Quién tenía el coche?]', req.method, req.path + ':', e.message);
  res.status(e.status && e.status < 500 ? e.status : 400).json({ status: 'error', msg: e.message });
};
const responde = fn => async (req, res) => {
  try { res.json({ status: 'ok', ...(await fn(req)) }); } catch (e) { falla(res, req, e); }
};

router.get('/', (req, res) => {
  res.render('quien-coche', { titulo: '¿Quién tenía el coche?', seccion: 'quien-coche', layout: 'layout-gestion' });
});

router.get('/api/coches', responde(async () => ({ coches: await svc.coches() })));
router.get('/api/consulta', responde(async req => svc.consultar(req.query || {}, await quien(req))));

// Una descarga: bytes, no JSON. Si falla, el error va en JSON y la pantalla lo enseña.
router.get('/api/justificante', async (req, res) => {
  try {
    const { bytes, nombre } = await svc.justificante(req.query || {}, await quien(req));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre.replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(nombre)}`);
    res.send(bytes);
  } catch (e) { falla(res, req, e); }
});

module.exports = router;
