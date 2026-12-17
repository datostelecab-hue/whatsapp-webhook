// ============================================================
// LAS VACACIONES DE UN CONDUCTOR CON MÁS DE DOS DÍAS DE LIBRANZA (db/332)
// ============================================================
// Camilo, 17/12/2026: «que se puedan agregar más días de libranza en las
// vacaciones de los conductores, ya que muchos libran más de 2, y que se pueda
// simular y aprobar». De 2 a 6 días, distintos; la oficina sigue con dos.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

const vacaciones = require('../modules/Vacaciones/vacaciones.service');
const plantilla = require('../modules/Conductores/plantilla.service');

// Del lunes 16 al domingo 29/11/2026: 14 días naturales, dos semanas.
const DESDE = '2026-11-16', HASTA = '2026-11-29';

test('la base: de 2 a 6 días distintos, solo en vacaciones', () => conBase(async ({ consulta, fabrica }) => {
  const c = await fabrica.conductor({ alta: '2026-01-01' });
  const poner = dias => consulta(
    `INSERT INTO conductor_estado_hist (conductor_id, estado, desde, hasta, hasta_previsto, libra_dias)
     VALUES ($1, 'vacaciones', '2027-03-01', '2027-03-07', '2027-03-07', $2::smallint[]) RETURNING id`, [c.id, dias]);
  const deshacer = async r => consulta(`DELETE FROM conductor_estado_hist WHERE id = $1`, [r.rows[0].id]);
  await deshacer(await poner([5, 6, 7]));
  await deshacer(await poner([1, 2, 3, 4, 5, 6]));
  await deshacer(await poner([6, 7]));
  for (const malo of [[3], [1, 2, 3, 4, 5, 6, 7], [5, 5, 6], [0, 6], [6, 8]]) {
    await assert.rejects(
      consulta(`SAVEPOINT p; INSERT INTO conductor_estado_hist (conductor_id, estado, desde, hasta, hasta_previsto, libra_dias)
                VALUES (${Number(c.id)}, 'vacaciones', '2027-04-01', '2027-04-07', '2027-04-07', '{${malo.join(',')}}'::smallint[])`)
        .finally(() => consulta('ROLLBACK TO SAVEPOINT p').catch(() => {})),
      /ck_estado_libra_dias/, `no entra ${JSON.stringify(malo)}`);
  }
}));

test('con viernes, sábado y domingo: dos semanas gastan 8 días (no 10)', () => conBase(async ({ consulta, fabrica }) => {
  const c = await fabrica.conductor({ alta: '2026-01-01' });
  await consulta(
    `INSERT INTO conductor_estado_hist (conductor_id, estado, desde, hasta, hasta_previsto, motivo, libra_dias)
     VALUES ($1, 'vacaciones', $2, $3, $3, 'VACACIONES', ARRAY[5,6,7]::smallint[])`, [c.id, DESDE, HASTA]);
  const f = await vacaciones.ficha(c.id, { hoy: '2026-12-17' });
  const [v] = f.detalle.vacaciones;
  assert.deepEqual([v.dias, v.libranzas, v.disfrutados, v.libraDias], [14, 6, 8, [5, 6, 7]],
    'los tres días que libra cada semana no cuentan: 14 naturales, 6 libranzas y 8 de vacaciones');
}));

test('el simulador cuenta con los días que se le den, de 2 a 6', () => conBase(async ({ fabrica }) => {
  const c = await fabrica.conductor({ alta: '2026-01-01' });
  const tres = await vacaciones.simular(c.id, { desde: DESDE, hasta: HASTA, libra: '5,6,7' }, { hoy: '2026-11-01' });
  assert.deepEqual([tres.naturales, tres.libranzas, tres.cuentan, tres.libra, tres.diasQueLibra],
    [14, 6, 8, [5, 6, 7], ['viernes', 'sábado', 'domingo']]);
  const dos = await vacaciones.simular(c.id, { desde: DESDE, hasta: HASTA, libra: '6,7' }, { hoy: '2026-11-01' });
  assert.deepEqual([dos.libranzas, dos.cuentan], [4, 10], 'con dos, como siempre');
  await assert.rejects(vacaciones.simular(c.id, { desde: DESDE, hasta: HASTA, libra: '7' }, { hoy: '2026-11-01' }), /de 2 a 6/);
  await assert.rejects(vacaciones.simular(c.id, { desde: DESDE, hasta: HASTA, libra: '1,2,3,4,5,6,7' }, { hoy: '2026-11-01' }), /de 2 a 6/);
}));

test('Plantilla: pedir unas vacaciones con un solo día de libranza no entra', () => conBase(async ({ consulta, fabrica }) => {
  const u = await fabrica.usuario({ nombre: 'Aprueba' });
  await consulta(`INSERT INTO usuario_permiso (usuario_id, clave) VALUES ($1, '/vacaciones'), ($1, '/vacaciones/aprobar'), ($1, '/plantilla')`, [u.id]);
  const c = await fabrica.conductor({ alta: '2026-01-01' });
  await assert.rejects(
    plantilla.anadirAusencia(c.id, { estado: 'vacaciones', desde: '2027-02-01', hasta: '2027-02-07', libraDias: [7], motivoExceso: 'Prueba: la capacidad no es lo que se mira aquí' }, { usuarioId: u.id, rol: 'oficina' }),
    /de 2 a 6/);
}));
