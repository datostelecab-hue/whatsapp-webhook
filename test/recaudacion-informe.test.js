// ============================================================
// RECAUDACIÓN — LA QUINCENA SE CIERRA CON EL INFORME DE BOLT FLEET (db/324)
// ============================================================
// La fórmula del ERP (ride_price − cash_discount + booking_fee) no da el
// «Efectivo recaudado» de Bolt Fleet, que es lo que BOLT descuenta a la empresa.
// Al terminar la quincena se sube el CSV «Ingresos por conductor» y la deuda de
// cada uno pasa a ser la suya. Aquí, con datos inventados en la base de pruebas:
//   · el CSV se lee por el nombre de sus columnas y se niega a lo que no es;
//   · sin confirmar no escribe; confirmado, pisa la quincena entera (a cero quien
//     no sale), respeta los ajustes y el recálculo ya no la toca;
//   · no se cierra una quincena a medias, ni con el informe de la otra empresa,
//     ni con un fichero de otras fechas;
//   · en Madrid va a la ficha, sumando las cuentas de la misma persona.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

const madrid = require('../modules/Administracion/recaudacion.repo');
const { leerInformeCsv, rangoDelFichero } = madrid;
const barcelona = require('../modules/Barcelona/recaudacion.service').repo;

// Uuids de mentira con la forma de los de BOLT.
const U = n => `0000000${n}-aaaa-4bbb-8ccc-00000000000${n}`;
const Q = { anio: 2026, mes: 11, quincena: 2 };          // 16–30 nov 2026: terminada
const FICHERO_Q = 'Ingresos por conductor-16 nov 2026-30 nov 2026-Tibus S_A_.csv';

/** Un CSV como el de Bolt Fleet, con sus columnas (y las que no se leen). */
function csv(filas) {
  const cab = ['Conductor/a', 'Correo electrónico', 'Teléfono', 'Ingresos brutos (pagos en efectivo)|€',
    'Efectivo recaudado|€', 'Descuento en la comisión (efectivo)|€', 'Identificador del conductor'];
  const q = s => '"' + String(s).replace(/"/g, '""') + '"';
  return '﻿' + [cab, ...filas.map(f => [f.nombre, 'x@x.test', '+34600000000', f.bruto ?? f.recaudado,
    f.recaudado, f.descuento ?? 0, f.uuid])].map(l => l.map(q).join(',')).join('\n');
}

async function cuenta(consulta, uuid, { nombre, empresa, conductorId = null } = {}) {
  await consulta(
    `INSERT INTO conductor_externo (sistema, externo_id, externo_nombre, bolt_company_id, conductor_id, enlazado_at)
     VALUES ('bolt', $1, $2, $3, $4, CASE WHEN $4::bigint IS NULL THEN NULL ELSE now() END)`,
    [uuid, nombre, empresa, conductorId]);
}

let idPedido = 9_000_000;
async function pedidoBcn(consulta, uuid, precio, dto, dia = '2026-11-20') {
  await consulta(
    `INSERT INTO sede_bolt_order (sede, company_id, order_ref, driver_uuid, estado, creado_ts, metodo_pago, precio, dto_efectivo)
     VALUES ('barcelona', 329430, $1, $2, 'finished', $3::timestamptz, 'cash', $4, $5)`,
    ['p' + (++idPedido), uuid, dia + ' 12:00+01', precio, dto]);
}

const cierres = async (consulta, tabla = 'sede_recaudacion_cierre') => Object.fromEntries((await consulta(
  `SELECT COALESCE(conductor_id::text, bolt_uuid) AS k, importe::float AS importe, ajuste::float AS ajuste, origen
     FROM ${tabla} WHERE anio = 2026 AND mes = 11 AND quincena = 2`)).rows.map(r => [r.k, r]));

// ── El CSV y el nombre del fichero ───────────────────────────────────────────

test('lee el informe por el nombre de sus columnas, con comillas, BOM y formato español', () => {
  const filas = leerInformeCsv(csv([
    { nombre: 'Ana "la de BCN"', uuid: U(1).toUpperCase(), bruto: '284.13', recaudado: '246.33', descuento: '37.80' },
    { nombre: 'Pedro', uuid: U(2), recaudado: '1.246,30' },
    { nombre: 'Sin efectivo', uuid: U(3), recaudado: '0.00' },
  ]));
  assert.equal(filas.length, 3);
  assert.deepEqual(filas[0], { uuid: U(1), nombre: 'Ana "la de BCN"', bruto: 284.13, descuento: 37.8, recaudado: 246.33 },
    'el identificador en minúsculas, como lo guarda el ERP');
  assert.equal(filas[1].recaudado, 1246.3);
  assert.equal(filas[2].recaudado, 0);
});

test('no se traga lo que no es el informe', () => {
  assert.throws(() => leerInformeCsv(''), /vacío/);
  assert.throws(() => leerInformeCsv('"Nombre","Importe"\n"Ana","10"'), /no es el informe «Ingresos por conductor»/);
  assert.throws(() => leerInformeCsv(csv([{ nombre: 'Ana', uuid: 'no-soy-un-uuid', recaudado: '1' }])), /identificador/);
  assert.throws(() => leerInformeCsv(csv([{ nombre: 'Ana', uuid: U(1), recaudado: '1' }, { nombre: 'Ana', uuid: U(1), recaudado: '2' }])), /dos veces/);
  assert.throws(() => leerInformeCsv(csv([{ nombre: 'Ana', uuid: U(1), recaudado: 'diez' }])), /no es un importe/);
});

test('las fechas del nombre del fichero', () => {
  assert.deepEqual(rangoDelFichero('Ingresos por conductor-1 dic 2026-15 dic 2026-TIBUS LUXURY SERVICES, S_L_.csv'),
    { desde: '2026-12-01', hasta: '2026-12-15' });
  assert.deepEqual(rangoDelFichero('Ingresos por conductor-16 sept 2026-30 sept 2026-Tibus S_A_ (1).csv'),
    { desde: '2026-09-16', hasta: '2026-09-30' });
  assert.equal(rangoDelFichero('informe-bolt.csv'), null, 'renombrado: manda la quincena elegida');
});

// ── Barcelona: cada persona es su cuenta de BOLT ─────────────────────────────

test('Barcelona: vista previa sin escribir, y al confirmar la quincena es la del informe', () => conBase(async ({ consulta }) => {
  await cuenta(consulta, U(1), { nombre: 'Ana Prueba', empresa: 329430 });
  await cuenta(consulta, U(2), { nombre: 'Berta Prueba', empresa: 329430 });
  await cuenta(consulta, U(3), { nombre: 'Carla Prueba', empresa: 329430 });
  await pedidoBcn(consulta, U(1), 100, 10);     // la fórmula: 90
  await pedidoBcn(consulta, U(2), 50, 0);       // la fórmula: 50
  const calc = await barcelona.calcularDesdeBolt(Q);
  assert.equal(calc.total, 140);
  // Un arrastre puesto a mano en la cuenta de Ana: el informe no lo toca.
  await barcelona.ajustarCierre({ conductorId: U(1), ...Q, ajuste: '5', motivo: 'arrastre de prueba' });

  const texto = csv([
    { nombre: 'Ana Prueba', uuid: U(1), bruto: '95.50', descuento: '10', recaudado: '85.50' },
    { nombre: 'Carla Prueba', uuid: U(3), recaudado: '20' },
    { nombre: 'Berta Prueba', uuid: U(2), recaudado: '0' },
  ]);
  const vista = await barcelona.importarInforme({ ...Q, fichero: FICHERO_Q, texto });
  assert.equal(vista.guardado, false);
  assert.equal(vista.fechasDelFichero, true);
  assert.deepEqual([vista.total, vista.totalAntes, vista.diferencia, vista.personas, vista.iguales], [105.5, 140, -34.5, 2, 0]);
  assert.deepEqual(vista.cambios.map(c => [c.clave, c.antes, c.importe]),
    [[U(2), 50, 0], [U(3), 0, 20], [U(1), 90, 85.5]], 'de la diferencia más grande a la más pequeña');
  assert.equal((await cierres(consulta))[U(1)].importe, 90, 'la vista previa no escribe nada');

  const hecho = await barcelona.importarInforme({ ...Q, fichero: FICHERO_Q, texto, confirmar: true, usuarioId: null });
  assert.equal(hecho.guardado, true);
  const c = await cierres(consulta);
  assert.deepEqual([c[U(1)].importe, c[U(1)].ajuste, c[U(1)].origen], [85.5, 5, 'informe'], 'el importe del informe, el ajuste intacto');
  assert.deepEqual([c[U(2)].importe, c[U(2)].origen], [0, 'informe'], 'quien no tiene efectivo en el informe, a cero');
  assert.deepEqual([c[U(3)].importe, c[U(3)].origen], [20, 'informe']);
  const inf = (await consulta(`SELECT sede, personas, total::float AS total, total_erp::float AS total_erp, detalle FROM recaudacion_informe`)).rows;
  assert.equal(inf.length, 1);
  assert.deepEqual([inf[0].sede, inf[0].personas, inf[0].total, inf[0].total_erp], ['barcelona', 2, 105.5, 140]);
  assert.ok(!JSON.stringify(inf[0].detalle).includes('x@x.test') && !JSON.stringify(inf[0].detalle).includes('+34600'),
    'del CSV no se guardan correos ni teléfonos');

  // El recálculo (botón o cron) ya no toca esta quincena…
  await pedidoBcn(consulta, U(1), 300, 0, '2026-11-21');
  const otra = await barcelona.calcularDesdeBolt(Q);
  assert.ok(otra.informe, 'dice que está cerrada con el informe');
  assert.equal((await cierres(consulta))[U(1)].importe, 85.5);
  // …y «¿Cuadra?» la compara con el informe, no con la fórmula.
  const prueba = (await barcelona.comprobar()).pruebas.find(p => /Desde el corte/.test(p.titulo));
  assert.equal(prueba.ok, true, (prueba.gente || []).join(' | '));
  // La ficha dice de dónde sale la cifra.
  const ficha = await barcelona.ficha(U(1));
  assert.equal(ficha.quincenas.find(q => q.mes === 11 && q.quincena === 2).origen, 'informe');
  // El desplegable la da por cerrada.
  const lista = await barcelona.quincenasParaInforme();
  assert.ok(lista.find(q => q.mes === 11 && q.quincena === 2).informe);

  // Volver a subirlo: manda el último y queda el rastro del anterior.
  const otraVez = await barcelona.importarInforme({ ...Q, fichero: FICHERO_Q, texto: csv([{ nombre: 'Ana Prueba', uuid: U(1), recaudado: '80' }]), confirmar: true });
  assert.ok(otraVez.anterior, 'avisa de que ya estaba cerrada');
  const c2 = await cierres(consulta);
  assert.deepEqual([c2[U(1)].importe, c2[U(3)].importe], [80, 0]);
  assert.equal((await consulta(`SELECT count(*)::int n FROM recaudacion_informe`)).rows[0].n, 2);
}));

test('no se cierra a medias, con otras fechas ni con el informe de la otra empresa', () => conBase(async ({ consulta }) => {
  await cuenta(consulta, U(1), { nombre: 'Ana Prueba', empresa: 329430 });
  await cuenta(consulta, U(4), { nombre: 'Diego Madrid', empresa: 143626 });
  const texto = csv([{ nombre: 'Ana Prueba', uuid: U(1), recaudado: '10' }]);

  const hoy = barcelona.quincenaHoy();
  await assert.rejects(barcelona.importarInforme({ ...hoy, fichero: 'x.csv', texto }), /todavía no ha terminado/);
  await assert.rejects(barcelona.importarInforme({ ...Q, texto,
    fichero: 'Ingresos por conductor-1 nov 2026-15 nov 2026-Tibus S_A_.csv' }), /va del 01\/11\/2026 al 15\/11\/2026/);
  await assert.rejects(barcelona.importarInforme({ anio: 2026, mes: 10, quincena: 2, fichero: 'x.csv', texto }), /anterior al/);
  await assert.rejects(barcelona.importarInforme({ ...Q, fichero: FICHERO_Q,
    texto: csv([{ nombre: 'Diego Madrid', uuid: U(4), recaudado: '10' }]) }), /no es de Barcelona.*Madrid/);
  await assert.rejects(barcelona.importarInforme({ anio: 2026, mes: 13, quincena: 1, fichero: 'x.csv', texto }), /Elige la quincena/);
  assert.equal((await consulta(`SELECT count(*)::int n FROM recaudacion_informe`)).rows[0].n, 0);
}));

// ── Madrid: la deuda va a la ficha ───────────────────────────────────────────

test('Madrid: dos cuentas de la misma persona se suman en su ficha; una sin enlazar va por su cuenta', () => conBase(async ({ consulta, fabrica }) => {
  const c = await fabrica.conductor({ nombre: 'Elena' });
  await cuenta(consulta, U(5), { nombre: 'Elena De Prueba', empresa: 143626, conductorId: c.id });
  await cuenta(consulta, U(6), { nombre: 'Elena De Prueba', empresa: 63530, conductorId: c.id });
  await cuenta(consulta, U(7), { nombre: 'Fede Sin Ficha', empresa: 143626 });
  const texto = csv([
    { nombre: 'Elena De Prueba', uuid: U(5), recaudado: '100.10' },
    { nombre: 'Elena De Prueba', uuid: U(6), recaudado: '0.90' },
    { nombre: 'Fede Sin Ficha', uuid: U(7), recaudado: '30' },
  ]);
  const r = await madrid.importarInforme({ ...Q, fichero: 'Ingresos por conductor-16 nov 2026-30 nov 2026-TIBUS LUXURY SERVICES, S_L_.csv', texto, confirmar: true });
  assert.equal(r.total, 131);
  const cc = await cierres(consulta, 'recaudacion_cierre');
  assert.deepEqual([cc[String(c.id)].importe, cc[String(c.id)].origen], [101, 'informe']);
  assert.equal(cc[U(7)].importe, 30);
  // Barcelona no ve nada de esto: cada sede, sus informes.
  assert.equal((await barcelona.quincenasParaInforme()).find(q => q.mes === 11 && q.quincena === 2).informe, null);
}));

// ── La fórmula, la de Bolt Fleet (11/12/2026, services/repo/efectivoBolt.js) ──

test('la fórmula: por la hora de FIN, y el descuento de lo que canceló el pasajero resta', () => conBase(async ({ consulta }) => {
  await cuenta(consulta, U(1), { nombre: 'Ana Prueba', empresa: 329430 });
  const pedido = (estado, creado, fin, precio, dto) => consulta(
    `INSERT INTO sede_bolt_order (sede, company_id, order_ref, driver_uuid, estado, creado_ts, finalizado_ts, metodo_pago, precio, dto_efectivo)
     VALUES ('barcelona', 329430, $1, $2, $3, $4::timestamptz, $5::timestamptz, 'cash', $6, $7)`,
    ['p' + (++idPedido), U(1), estado, creado, fin, precio, dto]);
  // Pedido el 15/11 a las 23:50, terminado el 16 a las 00:20: es de la SEGUNDA quincena.
  await pedido('finished', '2026-11-15 23:50+01', '2026-11-16 00:20+01', 30, 0);
  // Uno normal de la segunda quincena.
  await pedido('finished', '2026-11-20 10:00+01', '2026-11-20 10:30+01', 20, 2);
  // El pasajero canceló y se le cobró la tasa por la app: le resta 8,59 € al conductor.
  await pedido('client_cancelled', '2026-11-21 09:00+01', null, 0, 8.59);
  // Un pedido que no aceptó el conductor, con un descuento colgado: no cuenta.
  await pedido('driver_did_not_respond', '2026-11-22 09:00+01', null, 25, 1.7);
  const q1 = await barcelona.efectivoBolt({ anio: 2026, mes: 11, quincena: 1 });
  const q2 = await barcelona.efectivoBolt({ anio: 2026, mes: 11, quincena: 2 });
  assert.equal((q1.find(x => x.boltUuid === U(1)) || { importe: 0 }).importe, 0, 'el de las 23:50 del 15 no es de la primera');
  const ana = q2.find(x => x.boltUuid === U(1));
  assert.equal(ana.importe, 39.41, '30 + (20 − 2) − 8,59');
  assert.equal(ana.viajes, 2, 'solo cuentan como viajes los terminados');
}));

