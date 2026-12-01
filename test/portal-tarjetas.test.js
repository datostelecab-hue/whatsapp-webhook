// ============================================================
// PORTAL — LAS TARJETAS DE «MIS HORAS» (01/12/2026, db/315)
// ============================================================
// Camilo: «De viaje mostrando KM (de BOLT) · De espera (en la M-30) y (fuera de
// la M-30) con KM y viajes rechazados o no contestados · Descanso/Desconectado
// KM por fuera. Que cada tarjeta se pueda desplegar con los detalles».
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

const m30 = require('../services/flotaViva/m30Conductor');
const tj = require('../modules/Portal/portal.tarjetas');
const { dentroDeM30 } = require('../modules/Mapa/m30');

const M = 60000;
const SOL = [40.4168, -3.7038];        // Puerta del Sol: dentro de la M-30
const GETAFE = [40.3057, -3.7329];     // fuera

test('el polígono: Sol dentro, Getafe fuera', () => {
  assert.equal(dentroDeM30(...SOL), true);
  assert.equal(dentroDeM30(...GETAFE), false);
});

test('los ratos de la M-30: se abre al verle, sigue mientras no cruza, se cierra al cruzar o al dejar de verle', () => {
  let r = m30.paso(new Map(), [{ uuid: 'a', dentro: true }, { uuid: 'b', dentro: null }], 0);
  assert.deepEqual([r.abrir, r.cerrar], [[{ uuid: 'a', dentro: true, desde: 0 }], []], 'sin posición buena no se abre nada');
  r = m30.paso(r.estado, [{ uuid: 'a', dentro: true }], 60000);
  assert.deepEqual([r.seguir, r.abrir.length, r.estado.get('a').visto], [['a'], 0, 60000]);
  // Cruza: el de dentro se cierra en esta vuelta y empieza el de fuera.
  r = m30.paso(r.estado, [{ uuid: 'a', dentro: false }], 65000);
  assert.deepEqual([r.cerrar, r.abrir], [[{ uuid: 'a', hasta: 65000 }], [{ uuid: 'a', dentro: false, desde: 65000 }]]);
  // Deja de salir: hasta que pase el hueco no se cierra; luego, donde se le vio por última vez.
  assert.equal(m30.paso(r.estado, [], 65000 + m30.HUECO_MS).cerrar.length, 0);
  const fuera = m30.paso(r.estado, [], 65000 + m30.HUECO_MS + 1);
  assert.deepEqual([fuera.cerrar, fuera.estado.size], [[{ uuid: 'a', hasta: 65000 }], 0]);
  // Vuelve tras un hueco, al mismo lado: el viejo se cierra donde se le vio y empieza otro.
  const vuelve = m30.paso(r.estado, [{ uuid: 'a', dentro: false }], 65000 + 10 * M);
  assert.deepEqual([vuelve.cerrar, vuelve.abrir.map(x => x.desde)], [[{ uuid: 'a', hasta: 65000 }], [65000 + 10 * M]]);
});

test('la cuenta de las tarjetas: los km de BOLT del viaje, la espera partida por la M-30, las ofertas y los km por fuera', () => {
  const T = 1_000_000_000_000;
  const enCurso = {
    clave: 'x', iniMs: T, finMs: T + 24 * 60 * M, cuentas: ['u'],
    piezas: [
      { ini: T, fin: T + 30 * M, situacion: 'espera', matricula: '1111BBB' },
      { ini: T + 30 * M, fin: T + 60 * M, situacion: 'viaje', matricula: '1111BBB' },
      { ini: T + 60 * M, fin: T + 90 * M, situacion: 'espera', matricula: '1111BBB' },
    ],
    descansos: [{ ini: T + 90 * M, fin: T + 100 * M, matricula: '1111BBB' }],
    conectado: [{ ini: T, fin: T + 100 * M }],
  };
  // Dentro de la M-30 de 0 a 20; fuera de 20 a 80 (lo de 80 a 90, sin posición).
  const ratosM30 = [{ ini: T, fin: T + 20 * M, dentro: true }, { ini: T + 20 * M, fin: T + 80 * M, dentro: false }];
  const pedidos = [
    // El viaje de 30 a 60: 9 km con el cliente (de 35 a 60) y 1,5 km yendo a recogerle (de 30 a 35).
    { estado: 'finished', creado: T + 29 * M, aceptado: T + 30 * M, recogido: T + 35 * M, dejado: T + 60 * M, distancia_m: 9000, recogida_m: 1500 },
    // Uno de antes del turno (otro rato, sin trozos de viaje): no cuenta.
    { estado: 'finished', creado: T - 200 * M, aceptado: T - 199 * M, recogido: T - 195 * M, dejado: T - 180 * M, distancia_m: 5000, recogida_m: 800 },
    { estado: 'driver_rejected', creado: T + 10 * M },                                         // dentro (rato de la M-30)
    { estado: 'driver_did_not_respond', creado: T + 70 * M },                                  // fuera
    { estado: 'driver_did_not_respond', creado: T + 85 * M, origen_lat: SOL[0], origen_lng: SOL[1] },   // sin rato: por el cliente
    { estado: 'driver_rejected', creado: T + 86 * M },                                         // sin rato ni cliente
  ];
  // Vinculó el 2222CCC a mitad (de 80 a 120): lo de después de 80 va con ese coche.
  const vinculos = [{ ini: T + 80 * M, fin: T + 120 * M, matricula: '2222CCC' }];
  const ahoraMs = T + 120 * M;
  const { tarjetas: a, pedirKm } = tj.calcular({ enCurso, m30: ratosM30, pedidos, vinculos, ahoraMs });
  assert.deepEqual([a.viaje.seg, a.viaje.viajes, a.viaje.kmCliente, a.viaje.kmRecoger], [30 * 60, 1, 9, 1.5]);
  assert.deepEqual([a.esperaDentro.seg, a.esperaFuera.seg, a.esperaSinPosicion.seg], [20 * 60, 30 * 60, 10 * 60],
    'dentro de 0 a 20; fuera de 20 a 30 y de 60 a 80; sin posición de 80 a 90');
  assert.deepEqual([a.esperaDentro.rechazados, a.esperaDentro.sinContestar, a.esperaFuera.sinContestar], [1, 1, 1],
    'el de las 85 va por el cliente, que estaba en Sol');
  assert.deepEqual([a.esperaSinPosicion.rechazados, a.esperaSinPosicion.sinContestar], [1, 0]);
  assert.equal(a.descanso.seg, 10 * 60);
  // Qué km se piden a Mapon, coche a coche: la espera antes de vincular con el de BOLT, después con el vinculado.
  assert.deepEqual(Object.keys(pedirKm).sort(), ['1111BBB', '2222CCC']);
  assert.deepEqual(pedirKm['2222CCC'].sinPosicion, [{ ini: T + 80 * M, fin: T + 90 * M }]);
  assert.deepEqual(pedirKm['2222CCC'].descanso, [{ ini: T + 90 * M, fin: T + 100 * M }]);
  assert.deepEqual(pedirKm['2222CCC'].desconectado, [{ ini: T + 100 * M, fin: T + 120 * M }], 'vinculado y sin estar en BOLT');
  // Con los km ya pedidos, cada tarjeta suma los suyos.
  const km = { '1111BBB': { dentro: 2.5, fuera: 4 }, '2222CCC': { sinPosicion: 1, descanso: 0.5, desconectado: 7.2 } };
  const b = tj.calcular({ enCurso, m30: ratosM30, pedidos, vinculos, ahoraMs, km }).tarjetas;
  assert.deepEqual([b.esperaDentro.km, b.esperaFuera.km, b.esperaSinPosicion.km], [2.5, 4, 1]);
  assert.deepEqual([b.descanso.kmDescanso, b.descanso.kmDesconectado, b.descanso.kmFuera], [0.5, 7.2, 7.7]);
  // Sin db/315 aplicada no hay distancias: los km de viaje, «no se sabe».
  assert.equal(tj.calcular({ enCurso, m30: ratosM30, pedidos, vinculos, ahoraMs, conDistancias: false }).tarjetas.viaje.kmCliente, null);
});

test('con la base (db/315): los ratos de la M-30, los pedidos con sus km y los km por grupos', () => conBase(async ({ consulta }) => {
  m30._reiniciar();
  const n = Date.now();
  // Vueltas cada 2 min (las de verdad son cada 5 s): dentro, dentro, cruza, fuera, fuera.
  const vuelta = (sitio, hace) => m30.apuntar([{ uuid: 'cuenta-m30', lat: sitio[0], lng: sitio[1] }], n - hace * M);
  await vuelta(SOL, 10); await vuelta(SOL, 8); await vuelta(GETAFE, 6); await vuelta(GETAFE, 4); await vuelta(GETAFE, 2);
  const filas = (await consulta(`SELECT dentro, hasta IS NULL AS abierto FROM conductor_m30 WHERE conductor_uuid = 'cuenta-m30' ORDER BY desde`)).rows;
  assert.deepEqual(filas.map(x => [x.dentro, x.abierto]), [[true, false], [false, true]]);
  const ratos = await m30.ratosDe(['cuenta-m30'], n - 30 * M, n);
  assert.deepEqual(ratos.map(x => [x.dentro, Math.round((x.fin - x.ini) / M)]), [[true, 4], [false, 6]],
    'dentro de -10 a -6; fuera desde -6 y, como se le vio hace dos minutos, hasta ahora');
  // Si no se le hubiera vuelto a ver, el rato de fuera no se estira hasta ahora.
  assert.deepEqual((await m30.ratosDe(['cuenta-m30'], n - 30 * M, n - 5 * M)).map(x => x.dentro), [true, false]);

  // Un pedido de la v1 con sus distancias y su recogida.
  const staging = require('../services/repo/staging');
  const s = Math.floor(n / 1000);
  await staging.guardarOrders([{
    driver_uuid: 'cuenta-m30', order_reference: 'R1', order_status: 'finished',
    order_created_timestamp: s - 3600, order_accepted_timestamp: s - 3590, order_pickup_timestamp: s - 3300,
    order_drop_off_timestamp: s - 2400, order_finished_timestamp: s - 2390, ride_distance: 8123, road_distance_at_matching: 1450,
    order_stops: [{ type: 'pickup', lat: SOL[0], lng: SOL[1] }, { type: 'dropoff', lat: GETAFE[0], lng: GETAFE[1] }],
    order_price: {},
  }]);
  const p = (await consulta(`SELECT distancia_m, recogida_m, aceptado_ts IS NOT NULL AS ac, recogido_ts IS NOT NULL AS rec, origen_lat FROM bolt_order WHERE driver_uuid = 'cuenta-m30'`)).rows[0];
  assert.deepEqual([p.distancia_m, p.recogida_m, p.ac, p.rec, Number(p.origen_lat)], [8123, 1450, true, true, SOL[0]]);

  // Los km de un coche en varios grupos, con el odómetro del cuadro.
  await consulta(`INSERT INTO fv_vehiculo (uuid, matricula, mapon_unit) VALUES ('veh-tj', '3333DDD', 9301)`);
  const iso = ms => new Date(ms).toISOString();
  await consulta(`INSERT INTO fv_odometro (unit_id, inicio, fin, metros) VALUES (9301, $1, $2, 6000), (9301, $2, $3, 3000)`,
    [iso(n - 60 * M), iso(n - 30 * M), iso(n)]);
  const rutas = require('../services/flotaViva/rutas');
  const g = await rutas.kmDeCocheEnGrupos({ matricula: '3333DDD', iniMs: n - 60 * M, finMs: n,
    grupos: { a: [{ ini: n - 60 * M, fin: n - 45 * M }], b: [{ ini: n - 30 * M, fin: n }] } });
  assert.deepEqual(g, { fuente: 'can', km: { a: 3, b: 3 } });
  assert.deepEqual((await rutas.kmDeCocheEnGrupos({ matricula: '0000ZZZ', iniMs: n - M, finMs: n, grupos: { a: [] } })).km, { a: null });
  m30._reiniciar();
}));
