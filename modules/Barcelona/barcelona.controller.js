// ============================================================
// BARCELONA — controlador
// ============================================================
// Traduce HTTP a llamadas al servicio. No decide nada.
//
//   /barcelona               el planificador (portada de la sede)
//   /barcelona/planificador/excel  el planificador de un día, en Excel
//   /barcelona/reportes      el reporte de horas (descargable)
//   /barcelona/visibilidad   las horas de la flota de Barcelona
//   /barcelona/mantenimientos  el taller de sus coches (mantenimientos.controller.js)
//   /barcelona/plantilla     sus fichas y contratos (plantilla.controller.js, db/319)
//   /barcelona/seleccion     su Selección y su ETT: las de Madrid con su sede
//   /barcelona/ett           (modules/Seleccion, db/320)
//   /barcelona/control       su Control «En directo» (control.controller.js, 21/12/2026)
//   /barcelona/callcenter    su Call Center, solo para mirar (callcenter.controller.js, 21/12/2026)
//
// Sin clave en el catálogo de permisos a propósito: cualquiera que entre con la
// sede de Barcelona lo usa (Camilo, 07/10/2026). Ver services/sesion.js (SEDES).

const express = require('express');
const router = express.Router();
const barcelona = require('./barcelona.service');
const visibilidad = require('./visibilidad.service');
const actor = require('../../services/repo/actor');   // quién firma

const LAYOUT = 'layout-gestion';

/** Envoltorio: recoge el error y lo devuelve legible. */
const responde = (fn, codigo = 500) => async (req, res) => {
  try {
    const r = await fn(req, res);
    if (!res.headersSent) res.json({ status: 'ok', ...(r && typeof r === 'object' ? r : {}) });
  } catch (e) {
    // Un error que ya dice su código (`estado`, el 400 de un parámetro que no vale)
    // lo lleva; los demás, el del envoltorio.
    if (!e.estado) console.error(`❌ [Barcelona] ${req.method} ${req.path}: ${e.stack || e.message}`);
    res.status(e.estado || codigo).json({ status: 'error', msg: e.message });
  }
};

/** Envoltorio de las descargas: el fichero, o el error legible. */
const descarga = (fn, mime) => async (req, res) => {
  try {
    const { bytes, nombre } = await fn(req);
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    res.send(bytes);
  } catch (e) {
    console.error(`❌ [Barcelona] ${req.path}: ${e.stack || e.message}`);
    res.status(400).json({ status: 'error', msg: e.message });
  }
};
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

// ── Las pantallas ──────────────────────────────────────────────────────────

router.get('/', (req, res) => {
  res.render('barcelona-planificador', { titulo: 'Barcelona · Planificador', seccion: 'bcn-planificador', layout: LAYOUT });
});

router.get('/reportes', (req, res) => {
  res.render('barcelona-reportes', { titulo: 'Barcelona · Reportes', seccion: 'bcn-reportes', layout: LAYOUT, hoy: barcelona.hoyMadrid() });
});

// LA VISIBILIDAD ES LA PANTALLA DE MADRID con sus datos: la misma vista, que
// pregunta a `api` en vez de a /visibilidad/api (ver visibilidad.service.js).
router.get('/visibilidad', (req, res) => {
  res.render('visibilidad', {
    titulo: 'Barcelona · Visibilidad', seccion: 'bcn-visibilidad', layout: LAYOUT,
    api: '/barcelona/api/visibilidad', sedeNombre: 'Barcelona',
  });
});

// MANTENIMIENTOS (04/11/2026): el taller de Madrid con los coches de Vehículos
// que tienen sede Barcelona. Sus rutas, en su fichero.
router.use('/mantenimientos', require('./mantenimientos.controller'));
// Su recaudación del efectivo (db/230): la de Madrid con sus tablas y su llave.
router.use('/recaudacion', require('./recaudacion.controller'));
// SU PLANTILLA (db/319, 02/12/2026): las fichas y los contratos de Barcelona,
// con la llave de la Plantilla de Madrid (RUTA_A_CLAVE). En su fichero.
router.use('/plantilla', require('./plantilla.controller'));
// SU SELECCIÓN Y SU ETT (db/320, 02/12/2026): las mismas pantallas de Madrid
// (modules/Seleccion) con la sede de Barcelona, y con las llaves de Madrid
// (RUTA_A_CLAVE): Camilo eligió «Las llaves de Madrid».
router.use('/seleccion', require('../Seleccion/seleccion.controller').crear({ sede: 'barcelona' }));
router.use('/ett', require('../Seleccion/ett.controller').crear({ sede: 'barcelona' }));
// INSPECCIÓN DE VEHÍCULOS (16/12/2026, db/331): la de Madrid con la sede de aquí y sus
// mismas llaves (services/sedes.MODULOS). Solo sus coches.
router.use('/inspecciones', require('../Vehiculos/inspeccion.controller').crear({ sede: 'barcelona' }));
// SU CONTROL (21/12/2026): «En directo» de Madrid con su plan y sus apuntes de
// BOLT, más la llamada y el «No saldrá». Con la llave de Control de Madrid
// (services/sedes.MODULOS). Sus rutas, en su fichero.
router.use('/control', require('./control.controller'));
// SU CALL CENTER (21/12/2026): el de Madrid con las llamadas de su Control, solo
// para verlas y analizarlas (sin registrar ni resolver). Con la llave del Call
// Center de Madrid (services/sedes.MODULOS). Sus rutas, en su fichero.
router.use('/callcenter', require('./callcenter.controller'));

// ── El planificador ────────────────────────────────────────────────────────
// db/234 (06/11/2026): el de Madrid con los datos de Barcelona; db/236 (el
// mismo día): el CT es una casilla del cuadrante (día, noche o todoturno). Cada
// escritura devuelve { tablero } del día desde el que vale. Las de zonas y
// cuadrantes no tienen día: devuelven el tablero del día que se mire si se
// manda `fecha` (en el cuerpo o en ?fecha=); si no, la pantalla vuelve a pedir
// el suyo.

/** El cuerpo, con la `fecha` y el `desde` de la dirección si no vienen dentro (un DELETE puede no llevar cuerpo). */
const cuerpo = req => {
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const q = req.query || {};
  return {
    ...(q.fecha && !b.fecha ? { fecha: q.fecha } : {}),
    ...(q.desde && !b.desde ? { desde: q.desde } : {}),
    ...b,
  };
};

router.get('/api/tablero', responde(req => barcelona.tablero({ fecha: req.query.fecha })));

router.post('/api/asignar', responde(async req => barcelona.asignar(cuerpo(req), await actor.idDe(req)), 400));
router.post('/api/descanso', responde(async req => barcelona.fijarDescanso(cuerpo(req), await actor.idDe(req)), 400));
// La situación del coche (operativo, en taller…), la de Vehículos, desde hoy (23/12/2026).
router.post('/api/coche/estado', responde(async req => barcelona.estadoCoche(cuerpo(req), await actor.idDe(req)), 400));
// El CT por coche ya no existe (db/236): un 400 que dice dónde está ahora.
router.post('/api/ct', responde(() => barcelona.ctPorCoche(), 400));

router.post('/api/zonas', responde(async req => barcelona.crearZona(cuerpo(req), await actor.idDe(req)), 400));
router.put('/api/zonas/:id', responde(req => barcelona.cambiarZona(req.params.id, cuerpo(req)), 400));

router.post('/api/cuadrantes', responde(async req => barcelona.crearCuadrante(cuerpo(req), await actor.idDe(req)), 400));
router.put('/api/cuadrantes/:id', responde(req => barcelona.cambiarCuadrante(req.params.id, cuerpo(req)), 400));
router.delete('/api/cuadrantes/:id', responde(req => barcelona.borrarCuadrante(req.params.id, cuerpo(req)), 400));
router.post('/api/cuadrantes/:id/coche', responde(async req => barcelona.cocheEnCuadrante(req.params.id, cuerpo(req), await actor.idDe(req)), 400));
// Las casillas de CT del cuadrante: agregar una (vacía), poner/cambiar/vaciar a
// su persona, quitarla. El CT del cuadrante coche a coche ya no existe.
router.post('/api/cuadrantes/:id/casillas', responde(async req => barcelona.agregarCasilla(req.params.id, cuerpo(req), await actor.idDe(req)), 400));
router.post('/api/cuadrantes/:id/casillas/:jornada',
  responde(async req => barcelona.personaCasilla(req.params.id, req.params.jornada, cuerpo(req), await actor.idDe(req)), 400));
router.delete('/api/cuadrantes/:id/casillas/:jornada',
  responde(async req => barcelona.quitarCasilla(req.params.id, req.params.jornada, cuerpo(req), await actor.idDe(req)), 400));
router.post('/api/cuadrantes/:id/ct', responde(() => barcelona.ctPorCoche(), 400));

// EXPORTAR EL PLANIFICADOR A EXCEL (Camilo, 06/11/2026: «no necesitamos eso en
// PDF sino en excel»): el día, la zona abierta y el buscador, lo que se ve.
//   /barcelona/planificador/excel?fecha=2026-11-06&zona=3&q=ana
router.get('/planificador/excel', descarga(req => barcelona.planificadorExcel({
  fecha: req.query.fecha, zona: req.query.zona, q: req.query.q,
}), XLSX));

// ── La Visibilidad ─────────────────────────────────────────────────────────

router.get('/api/visibilidad/resumen', responde(() => visibilidad.resumen()));
// A esta hora: hoy contra ayer, anteayer y la semana pasada, a la misma hora (como Madrid).
router.get('/api/visibilidad/a-esta-hora', responde(() => visibilidad.aEstaHora()));
router.get('/api/visibilidad/serie', responde(req => visibilidad.serie(req.query.mes)));
// La tendencia (25/10/2026): las mismas tres que Madrid. Un parámetro que no vale es un 400.
router.get('/api/visibilidad/rango', responde(req => visibilidad.rango(req.query)));
router.get('/api/visibilidad/crecimiento', responde(() => visibilidad.crecimiento()));
router.get('/api/visibilidad/como-vamos', responde(req => visibilidad.comoVamos(req.query.mes)));
router.post('/api/visibilidad/config', responde(async req => ({ config: await visibilidad.guardarConfig(req.body || {}) }), 400));

// ── El reporte de horas ────────────────────────────────────────────────────
//   /barcelona/reporte/excel                          → ayer
//   /barcelona/reporte/excel?desde=2026-10-01&hasta=2026-10-07

router.get('/reporte/excel', descarga(req => barcelona.reporteExcel({ desde: req.query.desde, hasta: req.query.hasta }), XLSX));

// Las horas de una semana, por conductor (la que corre si no se dice).
//   /barcelona/reporte-semanal/excel?lunes=2026-10-05
router.get('/reporte-semanal/excel', descarga(req => barcelona.reporteSemanalExcel({ dia: req.query.lunes }), XLSX));

module.exports = router;
