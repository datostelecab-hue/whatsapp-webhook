// ============================================================
// LA RELECTURA DE LOS PEDIDOS DE LAS QUINCENAS VIVAS (10/12/2026)
// ============================================================
// Un conductor de Barcelona debía 250,30 € en el ERP y 246,33 € en Bolt Fleet:
// la ingesta relee cada pedido solo 48 h y BOLT puede corregir una tarifa
// después. Ahora se releen en BOLT los días de las quincenas vivas, de uno en
// uno, y solo se escribe lo que cambió de dinero.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

const rel = require('../services/repo/relecturaPedidos');
const staging = require('../services/repo/staging');
const otrasSedes = require('../services/repo/otrasSedes');
const bolt = require('../services/bolt');
const ingesta = require('../services/ingesta');

const T = s => Math.floor(Date.parse(s) / 1000);
/** Un pedido como lo da getFleetOrders. */
const pedido = (driver, creado, { estado = 'finished', pago = 'cash', precio = 20, dto = 0, reserva = 0, neto = 15, tip = 0 } = {}) => ({
  id: `${driver}-${creado}`, driver_uuid: driver, order_created_timestamp: creado, order_finished_timestamp: creado + 1200,
  order_status: estado, payment_method: pago,
  order_price: { ride_price: precio, cash_discount: dto, booking_fee: reserva, net_earnings: neto, tip, toll_fee: 0 },
});

test('lo de dinero de un pedido, y el estado cortado solo donde la columna lo corta', () => {
  const o = pedido('d1', 1000, { estado: 'driver_cancelled_after_accept', precio: null });
  assert.equal(rel._dineroDe(o).estado, 'driver_cancelled_after_accept', 'Madrid lo guarda entero (TEXT)');
  assert.equal(rel._dineroDe(o, { estadoMax: 24 }).estado, 'driver_cancelled_after_a', 'Barcelona, a 24');
  assert.equal(rel._dineroDe(o).precio, null, 'un cancelado viene sin precio: NULL, no cero');
  assert.equal(rel._dineroDe({ order_price: {} }), null, 'sin conductor ni hora no es un pedido');
  const dias = rel._diasVivos([{ x: 1 }], () => ({ desde: '2026-11-16' }), '2026-11-19');
  assert.deepEqual(dias, ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19']);
});

test('con la base (Madrid): solo escribe lo que cambió, dice cuánto efectivo se movió y guarda lo que faltaba', () => conBase(async ({ consulta }) => {
  const t = T('2026-12-04T22:25:00Z');
  const a = pedido('drv-a', t, { precio: 107.95, dto: 20 });                    // 87,95 € en mano
  const b = pedido('drv-a', t + 3600, { precio: 14.15, dto: 2.55 });            // 11,60 € en mano
  const c = pedido('drv-b', t + 60, { pago: 'in_app', precio: 30, neto: 22 });
  await staging.guardarOrders([a, b, c]);

  // Lo mismo otra vez: no toca nada.
  const igual = await rel.ponerAlDia('madrid', { id: 143626 }, [a, b, c]);
  assert.deepEqual([igual.traidos, igual.cambiados, igual.nuevos], [3, 0, 0]);

  // BOLT corrigió la tarifa del primero (3,97 € menos), una propina llegó tarde al
  // tercero, y hay uno que la ingesta no llegó a ver.
  const a2 = pedido('drv-a', t, { precio: 103.98, dto: 20 });
  const c2 = pedido('drv-b', t + 60, { pago: 'in_app', precio: 30, neto: 24, tip: 2 });
  const nuevo = pedido('drv-c', t + 120, { precio: 9.4, dto: 1.2 });
  const r = await rel.ponerAlDia('madrid', { id: 143626 }, [a2, b, c2, nuevo]);
  assert.deepEqual([r.traidos, r.cambiados, r.nuevos], [4, 2, 1]);
  assert.deepEqual(r.efectivo, { pedidos: 1, antes: 87.95, ahora: 83.98 }, 'el efectivo que cambió, antes y ahora');
  const fila = (await consulta(`SELECT precio::float, propina::float, neto::float FROM bolt_order WHERE driver_uuid = 'drv-a' AND creado_ts = to_timestamp($1)`, [t])).rows[0];
  assert.deepEqual(fila, { precio: 103.98, propina: 0, neto: 15 });
  const prop = (await consulta(`SELECT propina::float FROM bolt_order WHERE driver_uuid = 'drv-b'`)).rows[0].propina;
  assert.equal(prop, 2, 'la propina de después también entra');
  assert.equal((await consulta(`SELECT count(*)::int AS n FROM bolt_order WHERE driver_uuid = 'drv-c'`)).rows[0].n, 1, 'el que faltaba, guardado');
}));

test('con la base (Barcelona): la misma cuenta en sede_bolt_order, sin tocar la de Madrid', () => conBase(async ({ consulta }) => {
  const t = T('2026-12-04T22:25:00Z');
  const a = pedido('bcn-a', t, { precio: 107.95, dto: 20, estado: 'finished' });
  const x = pedido('bcn-b', t + 60, { estado: 'driver_cancelled_after_accept', pago: 'cash', precio: null });
  await otrasSedes.guardarPedidos('barcelona', 329430, [a, x]);
  const igual = await rel.ponerAlDia('barcelona', { id: 329430, sede: 'barcelona' }, [a, x]);
  assert.equal(igual.cambiados, 0, 'el estado largo, cortado como lo corta su puerta: no es un cambio');
  const r = await rel.ponerAlDia('barcelona', { id: 329430, sede: 'barcelona' }, [pedido('bcn-a', t, { precio: 103.98, dto: 20 }), x]);
  assert.deepEqual([r.cambiados, r.efectivo.antes, r.efectivo.ahora], [1, 87.95, 83.98]);
  assert.equal((await consulta(`SELECT precio::float FROM sede_bolt_order WHERE driver_uuid = 'bcn-a'`)).rows[0].precio, 103.98);
  assert.equal((await consulta(`SELECT count(*)::int AS n FROM bolt_order WHERE driver_uuid LIKE 'bcn-%'`)).rows[0].n, 0);
}));

test('la pasada de la ingesta: un día cada vez, el que lleva más sin releerse, y no lo repite en 20 h', () => conBase(async ({ consulta }) => {
  const original = bolt.fetchAllPaginated;
  const pedidas = [];
  const t = T('2026-12-04T22:25:00Z');
  await staging.guardarOrders([pedido('drv-p', t, { precio: 50, dto: 0 })]);
  bolt.fetchAllPaginated = async (ruta, params) => {
    pedidas.push({ company: params.company_id, desde: params.start_ts, hasta: params.end_ts });
    return params.company_id === 143626 ? [pedido('drv-p', t, { precio: 46, dto: 0 })] : [];
  };
  try {
    const r1 = await ingesta.ejecutar(rel.TAREA, { forzar: true });
    assert.equal(r1.ok, true, JSON.stringify(r1));
    assert.ok(r1.detalle.dia, 'releyó un día');
    assert.equal(r1.detalle.sede, 'madrid', 'Madrid primero en el empate');
    assert.ok(pedidas.every(p => p.hasta - p.desde >= 82800 && p.hasta - p.desde <= 90000), 'un día entero, de 00:00 a 00:00 de Madrid');
    assert.equal((await consulta(`SELECT precio::float FROM bolt_order WHERE driver_uuid = 'drv-p'`)).rows[0].precio, 46);
    const r2 = await ingesta.ejecutar(rel.TAREA, { forzar: true });
    assert.ok(!(r2.detalle.dia === r1.detalle.dia && r2.detalle.sede === r1.detalle.sede), 'el mismo día y sede no se repiten');
  } finally { bolt.fetchAllPaginated = original; }
}));

test('«Recalcular desde BOLT» sin flota no relee nada', () => {
  assert.deepEqual(rel.releerYa('valencia'), { sinFlota: true });
});
