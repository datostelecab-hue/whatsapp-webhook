// ============================================================
// LAS DOS APROBACIONES DE LAS J (db/334, 18/12/2026)
// ============================================================
// La primera la da quien tiene «Aprueba las J de <tipo>» y con ella la J
// cuenta; la segunda, la reaprobación, quien tiene «Reaprueba las J» (o la de
// RR. HH.). La de quien la aprueba nace aprobada; quien reaprueba puede aprobar
// directamente; una aprobada solo la rechaza quien la reaprueba; y las de antes
// del 01/12/2026 no se reaprueban.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

const aprobacionJ = require('../services/aprobacionJ');
const justificantes = require('../modules/Control/justificantes.service');

const DIC = '2026-12-10';
const NOV = '2026-11-20';

async function oficina({ consulta, fabrica }, nombre, funciones = []) {
  const u = await fabrica.usuario({ rol: 'oficina', nombre });
  for (const f of funciones) {
    await consulta(`INSERT INTO usuario_funcion (usuario_id, funcion, nota) VALUES ($1, $2, 'prueba')`, [u.id, f]);
  }
  return u.id;
}

const fila = async (consulta, id) => (await consulta(
  `SELECT aprobado_at IS NOT NULL AS aprobada, aprobado_por, reaprobado_at IS NOT NULL AS reaprobada, reaprobado_por,
          anulado_at IS NOT NULL AS anulada
     FROM justificante WHERE id = $1`, [id])).rows[0];

const poner = (conductorId, dia, usuarioId, extra = {}) => aprobacionJ.guardar({
  conductorId, diaIso: dia, horas: 4, observacion: 'Prueba de las dos aprobaciones', tipo: 'trafico',
  usuarioId, origen: 'prueba', ...extra,
});

test('quien aprueba, quien reaprueba y la de quien la pone', () => conBase(async h => {
  const PRIMERA = ['j_trafico', 'j_bolt', 'j_companero', 'j_taller', 'j_rrhh'];
  const control = await oficina(h, 'Controlador');
  const jefe = await oficina(h, 'JefeControl', PRIMERA);
  const encima = await oficina(h, 'Encima', ['j_reaprueba']);
  const rrhh = await oficina(h, 'Rrhh', ['j_reaprueba_rrhh']);
  const c = await h.fabrica.conductor({ nombre: 'DOS', apellidos: 'APROBACIONES' });

  assert.deepEqual(await aprobacionJ.quePuede(jefe), { aprueba: ['trafico', 'bolt', 'companero', 'taller', 'rrhh'], reaprueba: [] });
  assert.deepEqual(await aprobacionJ.quePuede(encima), { aprueba: ['trafico', 'bolt', 'companero', 'taller'], reaprueba: ['trafico', 'bolt', 'companero', 'taller'] });
  assert.deepEqual(await aprobacionJ.quePuede(control), { aprueba: [], reaprueba: [] });

  // La pone el controlador: pendiente, y él no la aprueba.
  const j1 = (await poner(c.id, DIC, control)).justificanteId;
  assert.deepEqual(await fila(h.consulta, j1), { aprobada: false, aprobado_por: null, reaprobada: false, reaprobado_por: null, anulada: false });
  await assert.rejects(aprobacionJ.aprobar(j1, control), e => e.status === 403 && /no te toca/.test(e.message));
  // La reaprobación no se salta la primera.
  await assert.rejects(aprobacionJ.reaprobar(j1, encima), e => e.status === 400 && /no está por reaprobar/.test(e.message));

  // El jefe de control la aprueba: ya cuenta, y espera la reaprobación.
  await aprobacionJ.aprobar(j1, jefe);
  let f = await fila(h.consulta, j1);
  assert.deepEqual([f.aprobada, Number(f.aprobado_por), f.reaprobada], [true, jefe, false]);
  assert.equal((await justificantes.unaJ(j1)).porReaprobar, true);
  // Él no la reaprueba ni, ya aprobada, la rechaza.
  await assert.rejects(aprobacionJ.reaprobar(j1, jefe), e => e.status === 403);
  await assert.rejects(aprobacionJ.rechazar(j1, jefe, 'No'), e => e.status === 403 && /quien reaprueba/.test(e.message));
  // La cola, con sus cuentas y lo que puede cada uno.
  const cola = await justificantes.cola({ estado: 'reaprobar', desde: DIC, hasta: DIC }, { id: encima });
  assert.ok(cola.filas.some(x => x.id === String(j1) && x.porReaprobar));
  assert.equal(cola.porReaprobar.trafico >= 1, true);
  assert.deepEqual(cola.puede.reaprueba, ['trafico', 'bolt', 'companero', 'taller']);
  assert.equal(await aprobacionJ.cuantasPara(encima) >= 1, true);
  // La reaprueba quien está por encima.
  await aprobacionJ.reaprobar(j1, encima);
  f = await fila(h.consulta, j1);
  assert.deepEqual([f.reaprobada, Number(f.reaprobado_por)], [true, encima]);
  const libro = (await h.consulta(`SELECT accion, usuario_id FROM justificante_auditoria WHERE entidad = 'j' AND registro_id = $1 ORDER BY id`, [j1])).rows;
  assert.deepEqual(libro.map(x => x.accion), ['poner', 'aprobar', 'reaprobar']);
  assert.equal(Number(libro[2].usuario_id), encima);

  // La del jefe de control nace aprobada por él.
  const c2 = await h.fabrica.conductor({ nombre: 'DE', apellidos: 'ELJEFE' });
  const j2 = (await poner(c2.id, DIC, jefe)).justificanteId;
  f = await fila(h.consulta, j2);
  assert.deepEqual([f.aprobada, Number(f.aprobado_por), f.reaprobada], [true, jefe, false]);
  // Quien reaprueba la rechaza: sale, y la J de la bitácora con ella.
  await aprobacionJ.rechazar(j2, encima, 'No procede');
  assert.equal((await fila(h.consulta, j2)).anulada, true);
  assert.equal((await h.consulta(`SELECT count(*)::int AS n FROM bitacora_dia WHERE justificante_id = $1 AND marca = 'J'`, [j2])).rows[0].n, 0);

  // La de quien reaprueba nace aprobada y reaprobada; y aprobar directamente, igual.
  const c3 = await h.fabrica.conductor({ nombre: 'DE', apellidos: 'ENCIMA' });
  const j3 = (await poner(c3.id, DIC, encima)).justificanteId;
  f = await fila(h.consulta, j3);
  assert.deepEqual([f.aprobada, f.reaprobada, Number(f.reaprobado_por)], [true, true, encima]);
  const c4 = await h.fabrica.conductor({ nombre: 'DIRECTA', apellidos: 'PRUEBA' });
  const j4 = (await poner(c4.id, DIC, control)).justificanteId;
  assert.equal((await aprobacionJ.aprobar(j4, encima)).reaprobada, true);

  // Editarla quien no aprueba: vuelve a empezar. Editarla el jefe: aprobada por él.
  await poner(c4.id, DIC, control, { horas: 5 });
  f = await fila(h.consulta, j4);
  assert.deepEqual([f.aprobada, f.reaprobada], [false, false]);
  await poner(c4.id, DIC, jefe, { horas: 6 });
  f = await fila(h.consulta, j4);
  assert.deepEqual([f.aprobada, Number(f.aprobado_por), f.reaprobada], [true, jefe, false]);

  // RR. HH.: la aprueba el jefe de control y la reaprueba RR. HH., no Tráfico.
  const c5 = await h.fabrica.conductor({ nombre: 'DE', apellidos: 'RRHH' });
  const j5 = (await poner(c5.id, DIC, control, { tipo: 'rrhh' })).justificanteId;
  await assert.rejects(aprobacionJ.aprobar(j5, encima), e => e.status === 403);
  await aprobacionJ.aprobar(j5, jefe);
  await assert.rejects(aprobacionJ.reaprobar(j5, encima), e => e.status === 403);
  await aprobacionJ.reaprobar(j5, rrhh);
  assert.equal((await fila(h.consulta, j5)).reaprobada, true);

  // Antes del 01/12/2026 no hay reaprobación.
  const c6 = await h.fabrica.conductor({ nombre: 'DE', apellidos: 'NOVIEMBRE' });
  const j6 = (await poner(c6.id, NOV, encima)).justificanteId;
  f = await fila(h.consulta, j6);
  assert.deepEqual([f.aprobada, f.reaprobada], [true, false]);
  assert.equal((await justificantes.unaJ(j6)).porReaprobar, false);
  await assert.rejects(aprobacionJ.reaprobar(j6, encima), e => e.status === 400);
}));
