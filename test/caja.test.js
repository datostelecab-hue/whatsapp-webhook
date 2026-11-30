// ============================================================
// LA CAJA (ítem 12 de la hoja de ruta, db/314, 30/11/2026)
// ============================================================
// Los criterios de aceptación de Ignacio:
//   · no se puede registrar un cobro sin conductor ni receptor;
//   · un conteo del lunes que no cuadra genera la tarea y el aviso.
// Y lo demás del ítem: el comprobante, las firmas, el testigo si quien firma
// recibió efectivo esa semana, y el arqueo mensual con su validación.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

const caja = require('../modules/Administracion/caja.service');
const recaudacion = require('../modules/Administracion/recaudacion.service');
const tablero = require('../services/tablero');

test('el recuento: billetes y monedas en céntimos, sin decimales raros', () => {
  const { desglose, centimos } = caja.contarDesglose({ 5000: 2, 1000: '1', 10: 3, 999: 4 });
  assert.deepEqual([centimos, desglose], [11030, { 5000: 2, 1000: 1, 10: 3 }]);
  assert.throws(() => caja.contarDesglose({ 2000: -1 }), /entero/);
  assert.throws(() => caja.contarDesglose({ 2000: 1.5 }), /entero/);
});

const persona = async (consulta, fabrica, nombre, claves, funciones = []) => {
  const u = await fabrica.usuario({ rol: 'oficina', nombre });
  for (const k of claves) await consulta(`INSERT INTO usuario_permiso (usuario_id, clave) VALUES ($1, $2)`, [u.id, k]);
  for (const [f, suplente] of funciones) {
    await consulta(`INSERT INTO usuario_funcion (usuario_id, funcion, suplente, creado_por) VALUES ($1, $2, $3, $1)`, [u.id, f, !!suplente]);
  }
  return { usuarioId: u.id, rol: 'oficina' };
};

test('un cobro sin receptor no entra; con él, lleva su comprobante, también en el portal', () => conBase(async ({ consulta, fabrica }) => {
  const daiane = await persona(consulta, fabrica, 'Daiane', ['/recaudacion', '/caja', '/caja/contar'], [['caja_receptor'], ['caja_arqueo']]);
  const otro = await persona(consulta, fabrica, 'Otro', ['/recaudacion']);
  const c = await fabrica.conductor({ nombre: 'PACO', apellidos: 'EFECTIVO' });
  const c2 = await fabrica.conductor({ nombre: 'OTRO', apellidos: 'CONDUCTOR' });
  const cobro = extra => recaudacion.anotar({ conductorId: String(c.id), tipo: 'presencial', desglose: { 5000: 2 }, importe: '100', ...extra },
    { rol: 'oficina' }, otro.usuarioId);

  await assert.rejects(cobro({}), /receptor/, 'sin receptor no se apunta');
  await assert.rejects(cobro({ recibidoPor: String(otro.usuarioId) }), /Recibe efectivo/, 'el receptor tiene que tener la función');
  const r = await cobro({ recibidoPor: String(daiane.usuarioId) });
  assert.equal(r.recibidoPor, String(daiane.usuarioId));
  const m = (await consulta('SELECT usuario_id, recibido_por FROM recaudacion_movimiento WHERE id = $1', [r.id])).rows[0];
  assert.deepEqual([Number(m.usuario_id), Number(m.recibido_por)], [otro.usuarioId, daiane.usuarioId], 'lo apunta uno y lo recibió otro');

  // El cambio no lleva receptor (no es un cobro).
  await recaudacion.anotar({ conductorId: String(c.id), tipo: 'cambio', desglose: { 1000: 1 }, importe: '10' }, { rol: 'oficina' }, otro.usuarioId);

  const pdf = await caja.comprobante(r.id);
  assert.equal(pdf.buffer.slice(0, 4).toString(), '%PDF');
  assert.match(pdf.nombre, /Comprobante .* PACO EFECTIVO/);
  assert.ok(await caja.comprobante(r.id, { conductorId: String(c.id) }), 'el suyo, en el portal');
  assert.equal(await caja.comprobante(r.id, { conductorId: String(c2.id) }), null, 'el de otro, no');
  const ext = await recaudacion.extractoDe(String(c.id));
  const mov = ext.quincenas.flatMap(q => q.movimientos).find(x => x.id === r.id);
  assert.equal(mov.comprobante, true);
}));

test('el lunes: no cuadra → tarea y aviso; cuadra → firma, testigo si quien firma recibió, y el mensual', () => conBase(async ({ consulta, fabrica }) => {
  const daiane = await persona(consulta, fabrica, 'Daiane', ['/recaudacion', '/caja', '/caja/contar'], [['caja_receptor'], ['caja_arqueo']]);
  const ignacio = await persona(consulta, fabrica, 'Ignacio', ['/recaudacion', '/caja', '/caja/contar', '/caja/firmar'], [['caja_receptor'], ['caja_firma']]);
  const fernando = await persona(consulta, fabrica, 'Fernando', ['/caja'], [['caja_testigo']]);
  const c = await fabrica.conductor({ nombre: 'PACO', apellidos: 'EFECTIVO' });
  // Ignacio recibe 150 € esta semana: el conteo necesitará testigo.
  await recaudacion.anotar({ conductorId: String(c.id), tipo: 'presencial', desglose: { 5000: 3 }, importe: '150', recibidoPor: String(ignacio.usuarioId) },
    { rol: 'oficina' }, daiane.usuarioId);
  const ahora = await caja.cifras();
  assert.equal(ahora.atesorado, 150);
  assert.equal(ahora.recaudado, 150);

  await assert.rejects(caja.contar({ desglose: { 5000: 3 } }, fernando), e => e.status === 403);
  // No cuadra: faltan 50 €. Tarea de investigación para quien cuenta y aviso urgente a quien firma.
  const mal = await caja.contar({ desglose: { 5000: 2 } }, daiane);
  assert.deepEqual([mal.contado, mal.atesorado, mal.diferencia, mal.requiereTestigo], [100, 150, -50, true]);
  const inv = (await consulta(`SELECT responsable_id FROM tarea WHERE tipo = $1 AND origen_id = $2`, [caja.T_INVESTIGAR, mal.id])).rows;
  assert.deepEqual(inv.map(x => Number(x.responsable_id)), [daiane.usuarioId]);
  const av = (await consulta(`SELECT usuario_id, urgente FROM aviso WHERE tipo = 'caja_descuadre'`)).rows;
  assert.deepEqual(av.map(x => [Number(x.usuario_id), x.urgente]), [[ignacio.usuarioId, true]]);
  await assert.rejects(caja.contar({ desglose: { 5000: 3 } }, daiane), e => e.status === 409, 'uno por día');
  await caja.anular(mal.id, { motivo: 'Contado mal: faltaba un sobre' }, daiane);

  // Cuadra: lo firma otra persona, y como recibió efectivo esa semana, también un testigo.
  const bien = await caja.contar({ desglose: { 5000: 3 } }, daiane);
  assert.equal(bien.diferencia, 0);
  await assert.rejects(caja.firmar(bien.id, daiane), e => e.status === 403);
  const f = await caja.firmar(bien.id, ignacio);
  assert.deepEqual([f.estado, f.faltaTestigo], ['contado', true]);
  await assert.rejects(caja.testigo(bien.id, {}, daiane), /Testigo/, 'sin la función no es testigo');
  const t = await caja.testigo(bien.id, {}, fernando);
  assert.equal(t.estado, 'firmado');
  const ficha = await caja.ficha(bien.id, ignacio);
  assert.deepEqual([ficha.estado, ficha.testigo, ficha.firmado_por_nombre.startsWith('Ignacio')], ['firmado', 'Fernando De Prueba', true]);

  // El arqueo mensual: lo hace quien firma, y se cierra con la validación de quien no tiene usuario.
  await assert.rejects(caja.contar({ tipo: 'mensual', desglose: { 5000: 3 } }, daiane), e => e.status === 403);
  const mes = await caja.contar({ tipo: 'mensual', desglose: { 5000: 3 } }, ignacio);
  await assert.rejects(caja.validar(mes.id, {}, ignacio), /quién lo validó/);
  assert.equal((await caja.validar(mes.id, { externo: 'Angie' }, ignacio)).estado, 'firmado');
  assert.equal((await caja.ficha(mes.id, ignacio)).validado_externo, 'Angie');

  const l = await caja.lista(ignacio);
  assert.equal(l.filas.length, 3);
}));

test('la tarjeta del lunes y la del primer lunes del mes, en el grupo Caja', () => conBase(async ({ consulta, fabrica }) => {
  const daiane = await persona(consulta, fabrica, 'Daiane', ['/caja', '/caja/contar'], [['caja_arqueo']]);
  const ignacio = await persona(consulta, fabrica, 'Ignacio', ['/caja', '/caja/firmar'], [['caja_firma']]);
  const r = await caja.abrirLunes({ cli: null, fecha: '2026-12-07' });
  assert.equal(r.tarjetas, 2, 'el primer lunes del mes: contar y el mensual');
  assert.equal((await caja.abrirLunes({ cli: null, fecha: '2026-12-14' })).tarjetas, 1);
  const t = (await consulta(`SELECT tipo, responsable_id FROM tarea WHERE tipo LIKE 'caja_%' ORDER BY id`)).rows;
  assert.deepEqual(t.map(x => [x.tipo, Number(x.responsable_id)]),
    [['caja_contar', daiane.usuarioId], ['caja_mensual', ignacio.usuarioId], ['caja_contar', daiane.usuarioId]]);
  assert.deepEqual([caja.T_CONTAR, caja.T_INVESTIGAR].map(x => tablero.grupoDe(x).id), ['caja', 'caja']);
}));
