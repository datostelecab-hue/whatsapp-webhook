// ============================================================
// EL CALL CENTER DE BARCELONA (21/12/2026)
// ============================================================
// Camilo eligió «Ver y analizar sus llamadas»: el Call Center de Madrid con las
// llamadas del Control de Barcelona (llamada_seguimiento con su sede, db/335),
// sin registrar ni resolver (llamada_cc no tiene sede) y con la llave del de
// Madrid. Lo que se prueba: cada sede cuenta solo las suyas, Barcelona no ve
// llamada_cc ni sus pendientes, la pantalla no pinta el formulario, no hay
// ninguna ruta POST, la historia de alguien de Madrid da 400, y las llaves (sin
// la de '/callcenter', 403). Datos inventados.
'use strict';

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'secreto-de-las-pruebas';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('http');
const path = require('path');
const ejs = require('ejs');

const cc = require('../modules/Control/callcenter.service');
const llamadas = require('../services/repo/llamadas');
const columnas = require('../services/repo/columnas');
const permisos = require('../services/permisos');
const sedes = require('../services/sedes');
const sesion = require('../services/sesion');

// ── Sin base: las llaves, la pantalla y el menú ────────────────────────────

test('las llaves: /barcelona/callcenter es el Call Center de Madrid', () => {
  assert.ok(sedes.MODULOS.includes('/callcenter'));
  assert.equal(sedes.rutaDeMadrid('/barcelona/callcenter/api/datos'), '/callcenter/api/datos');
  for (const [ruta, metodo] of [['/barcelona/callcenter', 'GET'], ['/barcelona/callcenter/api/datos', 'GET'],
    ['/barcelona/callcenter/api/por-conductor', 'GET'], ['/barcelona/callcenter/api/historia/12', 'GET'],
    ['/barcelona/callcenter/api/registrar', 'POST']]) {
    assert.equal(permisos.claveDeRuta(ruta, metodo), '/callcenter', `${metodo} ${ruta}`);
  }
  assert.equal(permisos.claveDeRuta('/callcenter/api/datos', 'GET'), '/callcenter', 'Madrid, igual');
  assert.equal(permisos.claveDeRuta('/barcelona/callcenterx', 'GET'), null);
});

// Express casa '/barcelona//callcenter' al montar los routers: la llave tiene
// que ser la misma que con una sola barra, aquí y en Madrid (22/12/2026).
test('las llaves no dependen de cuántas barras lleve la ruta', () => {
  for (const [ruta, metodo] of [['/barcelona/callcenter/api/datos', 'GET'], ['/barcelona/control/historico', 'GET'],
    ['/barcelona/control/api/llamada', 'POST'], ['/barcelona/inspecciones/api/importar', 'POST'], ['/barcelona/plantilla', 'GET'],
    ['/barcelona/seleccion', 'GET'], ['/barcelona/ett', 'GET'], ['/barcelona/recaudacion', 'GET'],
    ['/control/historico', 'GET'], ['/callcenter', 'GET'], ['/planificador/api/x', 'POST']]) {
    const clave = permisos.claveDeRuta(ruta, metodo);
    assert.ok(clave, `${ruta} tiene llave`);
    const n = (ruta.match(/\//g) || []).length;
    for (let i = 0; i < n; i++) {
      let k = -1;
      const rara = ruta.replace(/\//g, b => (++k === i ? '///' : b));
      assert.equal(permisos.claveDeRuta(rara, metodo), clave, `${metodo} ${rara}`);
    }
  }
});

test('lo que la pantalla sabe de su sede: Madrid lo de siempre; Barcelona solo mira', () => {
  assert.deepEqual(cc.paraLaPantalla(), { base: '/callcenter', sedeNombre: '', puede: { registrar: true } });
  assert.deepEqual(cc.paraLaPantalla({ sede: 'barcelona' }),
    { base: '/barcelona/callcenter', sedeNombre: 'Barcelona', puede: { registrar: false } });
  assert.throws(() => cc.paraLaPantalla({ sede: 'valencia' }), /Sede desconocida/);
});

const VISTA = path.join(__dirname, '..', 'modules', 'Control', 'vistas', 'callCenter.ejs');
const pintarVista = locales => ejs.renderFile(VISTA, { json: v => JSON.stringify(v), est: r => r, ...locales });
const datosDe = html => JSON.parse(/<script type="application\/json" id="datos-servidor">([\s\S]*?)<\/script>/.exec(html)[1]);

test('la vista: en Barcelona, sin formulario, sin pendientes ni resolver, y pregunta a su base', async () => {
  const bcn = await pintarVista({ ...cc.paraLaPantalla({ sede: 'barcelona' }), abrirConductor: '', verWhatsapp: false });
  for (const id of ['form-llamada', 'modal-resolver', 'caja-pendientes', 'k-pendientes', 'fil-fuente', 'fil-estado', 'data-tab="registrar"']) {
    assert.ok(!bcn.includes(id), `Barcelona no pinta ${id}`);
  }
  assert.match(bcn, /Call Center · Barcelona/);
  assert.deepEqual(datosDe(bcn), { verWhatsapp: false, abrirConductor: '', base: '/barcelona/callcenter', puede: { registrar: false } });

  // Madrid, sin mandar nada: la de siempre.
  const mad = await pintarVista({ abrirConductor: '', verWhatsapp: true });
  for (const id of ['form-llamada', 'modal-resolver', 'caja-pendientes', 'k-pendientes', 'fil-fuente', 'fil-estado', 'data-tab="registrar"']) {
    assert.ok(mad.includes(id), `Madrid pinta ${id}`);
  }
  assert.deepEqual(datosDe(mad), { verWhatsapp: true, abrirConductor: '', base: '/callcenter', puede: { registrar: true } });
});

test('el menú de Barcelona lleva «Call Center» solo a quien tiene su llave', async () => {
  const VISTAS = path.join(__dirname, '..', 'views');
  const pintar = claves => ejs.renderFile(path.join(VISTAS, 'layout-gestion.ejs'), {
    body: '<p>contenido</p>', titulo: 'Prueba', seccion: 'bcn-callcenter', nonce: 'n', v: '1', tema: '', ayudas: true, sesionHuella: '',
    usuario: { nombre: 'Prueba', email: 'prueba@ejemplo.test', rol: 'oficina' }, rol: 'oficina', permisos: claves,
    sede: 'barcelona', sedeMenu: sesion.sedeDeLaPagina('/barcelona/callcenter'),
  }, { views: [VISTAS] });
  assert.ok((await pintar(['/callcenter'])).includes('href="/barcelona/callcenter"'));
  assert.ok(!(await pintar(['/control'])).includes('href="/barcelona/callcenter"'), 'sin la llave, no sale');
});

// ── Con la base de pruebas ─────────────────────────────────────────────────

// Las llamadas de la prueba se crean ahora: la ventana va de ayer a mañana.
const diaMadrid = desplazamiento => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' })
  .format(new Date(Date.now() + desplazamiento * 86400000));
const PERIODO = { desde: diaMadrid(-1), hasta: diaMadrid(1) };

/** Una ficha de Barcelona, una de Madrid, una llamada del Control de cada sede y dos del Call Center (llamada_cc). */
async function sembrar(consulta, fabrica) {
  const u = await fabrica.usuario();
  const bcn = Number((await consulta(
    `INSERT INTO conductor (nombre, nombre_bolt, sede) VALUES ('Bea Pruebas Bcn', 'Bea Pruebas Bcn', 'barcelona') RETURNING id`)).rows[0].id);
  const mad = (await fabrica.conductor({ nombre: 'Mario Pruebas' })).id;
  const deBcn = await llamadas.registrar({ conductorId: bcn, dia: diaMadrid(0), turno: 'dia', resultado: 'Retoma actividad', tipo: 'alerta',
    usuarioId: u.id, sede: 'barcelona', alertas: [{ codigo: 'espera_larga', etiqueta: 'En espera · 45 min', comentario: 'Dice que vuelve a la zona' }] });
  const deMad = await llamadas.registrar({ conductorId: mad, dia: diaMadrid(0), turno: 'noche', resultado: 'No contesta', usuarioId: u.id });
  // Del Call Center, pendientes las dos: también la de la persona de Barcelona.
  const deLaTabla = conductorId => cc.registrar({
    conductor: 'Nombre Inventado', conductorId, cluster: 'Vehículo', subcluster: 'Avería', motivo: 'Problema con el coche',
    resultado: 'Cita con taller', estado: 'pendiente',
  }, 'Agente Inventado', { usuarioId: u.id });
  const ccMad = await deLaTabla(mad);
  const ccBcn = await deLaTabla(bcn);
  return { u, bcn: String(bcn), mad: String(mad), deBcn: `ct-${deBcn.id}`, deMad: `ct-${deMad.id}`, ccMad: ccMad.clave, ccBcn: ccBcn.clave };
}

test('cada sede cuenta solo las suyas, y Barcelona no ve llamada_cc ni sus pendientes', () => conBase(async ({ consulta, fabrica }) => {
  columnas._olvidar();
  const s = await sembrar(consulta, fabrica);

  const pb = await cc.panelDelPeriodo({ ...PERIODO, sede: 'barcelona' });
  assert.deepEqual(pb.llamadas.map(x => x.clave), [s.deBcn], 'solo la de su Control');
  assert.equal(pb.kpis.total, 1);
  assert.equal(pb.kpis.deControl, 1);
  assert.equal(pb.kpis.delCallCenter, 0);
  assert.deepEqual(pb.pendientes, [], 'las pendientes son de llamada_cc');
  assert.deepEqual(pb.kpis.porCluster.map(x => x.nombre), ['Operativa'], 'el cluster, el de la espera larga');
  assert.equal(pb.llamadas[0].motivo, 'Espera extendida');
  assert.match(pb.llamadas[0].notas, /En espera · 45 min: Dice que vuelve a la zona/);

  // Madrid: la de su Control y las de llamada_cc, nunca la del Control de Barcelona.
  const pm = await cc.panelDelPeriodo(PERIODO);
  const claves = pm.llamadas.map(x => x.clave);
  for (const k of [s.deMad, s.ccMad, s.ccBcn]) assert.ok(claves.includes(k), `Madrid ve ${k}`);
  assert.equal(claves.includes(s.deBcn), false, 'Madrid no ve la de Barcelona');
  const pend = pm.pendientes.map(x => x.clave);
  assert.ok(pend.includes(s.ccMad) && pend.includes(s.ccBcn));

  // «Por conductor», igual.
  const cb = await cc.porConductor({ ...PERIODO, sede: 'barcelona' });
  assert.deepEqual(cb.conductores.map(c => c.conductorId), [s.bcn]);
  assert.deepEqual([cb.conductores[0].n, cb.conductores[0].deControl, cb.conductores[0].delCallCenter], [1, 1, 0]);
  const cm = await cc.porConductor(PERIODO);
  assert.equal(cm.conductores.find(c => c.conductorId === s.mad).n, 2, 'Madrid: su Control y su llamada_cc');
  assert.equal(cm.conductores.find(c => c.conductorId === s.bcn).deControl, 0, 'la de Barcelona no cuenta en Madrid');

  await assert.rejects(cc.panelDelPeriodo({ ...PERIODO, sede: 'valencia' }), /Sede desconocida/);
  await assert.rejects(cc.porConductor({ ...PERIODO, sede: 'valencia' }), /Sede desconocida/);
}));

test('por HTTP: sin la llave, 403; con ella solo se lee, ningún POST, y la historia de alguien de Madrid da 400', () => conBase(async ({ consulta, fabrica }) => {
  columnas._olvidar();
  const s = await sembrar(consulta, fabrica);
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.usuario = { id: s.u.id, nombre: 'Prueba', rol: 'oficina' }; next(); });
  app.use(sesion.controlAcceso);
  app.use('/barcelona', require('../modules/Barcelona/barcelona.controller'));
  const srv = http.createServer(app);
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${srv.address().port}/barcelona/callcenter`;
  const q = `?desde=${PERIODO.desde}&hasta=${PERIODO.hasta}`;
  const post = (ruta, cuerpo) => fetch(url + ruta, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
  try {
    permisos.invalidar(s.u.id);
    assert.equal((await fetch(`${url}/api/datos${q}`)).status, 403, 'sin la llave del Call Center');

    await consulta(`INSERT INTO usuario_permiso (usuario_id, clave) VALUES ($1, '/callcenter')`, [s.u.id]);
    permisos.invalidar(s.u.id);
    const d = await (await fetch(`${url}/api/datos${q}`)).json();
    assert.equal(d.status, 'ok');
    assert.deepEqual(d.llamadas.map(x => x.clave), [s.deBcn]);
    assert.deepEqual(d.pendientes, []);
    const c = await (await fetch(`${url}/api/por-conductor${q}`)).json();
    assert.deepEqual(c.conductores.map(x => x.conductorId), [s.bcn]);
    const cat = await (await fetch(`${url}/api/catalogo`)).json();
    assert.ok(cat.catalogo.some(x => x.cluster === 'Operativa'));

    const h = await fetch(`${url}/api/historia/${s.bcn}`);
    assert.equal(h.status, 200);
    assert.ok((await h.json()).llamadas.some(x => x.clave === s.deBcn));
    const ajena = await fetch(`${url}/api/historia/${s.mad}`);
    assert.equal(ajena.status, 400);
    assert.equal((await ajena.json()).msg, 'Esa persona no es de Barcelona.');

    // Ninguna ruta para escribir, ni la lista del formulario.
    for (const ruta of ['/api/registrar', '/api/resolver']) {
      assert.equal((await post(ruta, { clave: s.ccBcn, resolucion: 'Hecho' })).status, 404, `POST ${ruta} no existe en Barcelona`);
    }
    assert.equal((await fetch(`${url}/api/conductores`)).status, 404);
    const ahora = (await consulta(`SELECT count(*)::int AS n FROM llamada_cc WHERE estado = 'pendiente' AND clave = ANY($1)`, [[s.ccMad, s.ccBcn]])).rows[0].n;
    assert.equal(ahora, 2, 'nada se resolvió');
  } finally {
    await new Promise(ok => srv.close(ok));
    permisos.invalidar(s.u.id);
  }
}));
