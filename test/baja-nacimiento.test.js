// ============================================================
// LA BAJA POR PATERNIDAD O MATERNIDAD (db/325, 11/12/2026)
// ============================================================
// Camilo: «Hay que crear un nuevo estado llamado baja por paternidad o
// maternidad». Eligió: cero horas en la nómina (la paga la Seguridad Social),
// sí genera vacaciones, libera la plaza, y las que ya estaban apuntadas con
// otra situación pasan a esta. La ley: 20 semanas por progenitor desde el Real
// Decreto-ley 42/2026 (nacidos desde el 26/11/2026), 19 antes.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

const vacaciones = require('../modules/Vacaciones/vacaciones.service');
const nominas = require('../modules/Nominas/nominas.service');
const repoNominas = require('../modules/Nominas/nominas.repo');
const permisos = require('../modules/Conductores/permisosConvenio');

const CFG = { ...nominas.DEFAULTS };
const r2 = n => Math.round(n * 100) / 100;
const estado = (consulta, cid, e, desde, hasta) => consulta(
  `INSERT INTO conductor_estado_hist (conductor_id, estado, desde, hasta) VALUES ($1, $2, $3, $4)`, [cid, e, desde, hasta]);

test('la situación: ausencia que libera la plaza, con fecha de vuelta, la «N» y su asiento del convenio', () => conBase(async ({ consulta }) => {
  const c = (await consulta(`SELECT etiqueta, es_ausencia, libera_plaza, fin_previsible, marca_bitacora, ledger_tipo
                               FROM cat_estado_conductor WHERE codigo = 'nacimiento'`)).rows[0];
  assert.deepEqual(c, { etiqueta: 'Baja por paternidad o maternidad', es_ausencia: true, libera_plaza: true,
    fin_previsible: true, marca_bitacora: 'N', ledger_tipo: 'BIRTH_CHILDCARE' });
  const t = (await consulta(`SELECT is_paid, obligation_effect FROM ledger_entry_type WHERE entry_type_code = 'BIRTH_CHILDCARE'`)).rows[0];
  assert.deepEqual(t, { is_paid: false, obligation_effect: 'REDUCES' }, 'no la paga la empresa y resta de la jornada');
}));

test('genera vacaciones: cada día, como uno trabajado, con el tope del mes', () => {
  const HOY = '2026-12-31';
  // Todo noviembre de paternidad: 30 × 0,084 = 2,52, que se queda en el tope de 1,85.
  const s = vacaciones._saldoDe({ alta: '2026-11-01' }, [{ estado: 'nacimiento', desde: '2026-11-01', hasta: '2026-11-30', fila: 1 }],
    [], new Map(), HOY, new Map());
  assert.equal(s.diasNacimiento, 30);
  const nov = s.detalle.meses.find(m => m.mes === '2026-11');
  assert.equal(nov.nacimientos, 30);
  assert.equal(nov.generadas, vacaciones.TOPE_MES);
  assert.equal(s.generadas, vacaciones.TOPE_MES, 'diciembre, sin nada, no genera');
  assert.equal(s.disfrutadas, 0, 'no gasta vacaciones');
  assert.equal(s.detalle.nacimientos.length, 1, 'y sale en la ficha');
});

test('en la nómina no suma horas, y esos días salen del objetivo y del tope', () => {
  // Del 26/11 al 25/12 (30 días): 10 días de paternidad, del 01/12 al 10/12.
  const nac = Array.from({ length: 10 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`);
  const v = { desde: '2026-11-26', cierre: '2026-12-25', hasta: '2026-12-25', diasPeriodo: 30 };
  const b = nominas._filaBase({ jornada: 40, alta: '2026-01-01', horas: 100, viajeH: 100, esperaH: 0, nacimiento: nac }, CFG, v);
  assert.equal(b.horasBase, 100, 'la paternidad no suma horas');
  assert.equal(b.diasNacimiento, 10);
  assert.equal(b.diasContrato, 20, 'el tope es el de los otros 20 días');
  assert.equal(b.tope, r2(CFG.sueldoBase40 * 20 / 30));

  const indice = iso => Math.round((Date.parse(iso) - Date.parse('2026-11-26')) / 864e5) + 1;
  const fila = nominas._calcularFila({ conductorId: 1, nombre: 'X', alta: '2026-01-01', jornada: 40, horas: 100, viajeH: 100, esperaH: 0,
    nacDias: nac, utilPct: 100, neto: 0, propinas: 0, peajes: 0 }, 30, CFG, 12, 2026, { desde: '2026-11-26', hasta: '2026-12-25', indice });
  assert.equal(fila.diasNacimiento, 10);
  assert.equal(fila.horasObjetivo, r2(CFG.horasMetaMes40 * 20 / 30), 'el objetivo es el de 20 de 30 días');
  assert.equal(fila.deltaHoras, r2(100 - CFG.horasMetaMes40 * 20 / 30), 'y no salen como horas no justificadas');
});

test('la nómina lee sus días aparte, sin sumarlos a nada', () => conBase(async ({ consulta, fabrica }) => {
  const a = await fabrica.conductor({ alta: '2026-01-01' });
  await estado(consulta, a.id, 'nacimiento', '2026-12-01', '2026-12-03');
  const r = (await repoNominas.ausenciasDelPeriodo('2026-11-26', '2026-12-25', { conductorId: a.id })).get(Number(a.id));
  assert.deepEqual(r, { vacaciones: [], permiso: [], baja: [], nacimiento: ['2026-12-01', '2026-12-02', '2026-12-03'] });
}));

test('pasar de las semanas que da la ley pide un motivo: 20 desde el 26/11/2026, 19 antes', () => conBase(async ({ consulta, fabrica }) => {
  const a = await fabrica.conductor({ alta: '2025-01-01' });
  // 20 semanas justas (140 días) desde el 01/12/2026: cabe.
  assert.equal(await permisos.revisarNacimiento(a.id, { desde: '2026-12-01', hasta: '2027-04-19' }), null);
  // Con 6 semanas ya cogidas y otras 15 ahora (21): pide el motivo.
  await estado(consulta, a.id, 'nacimiento', '2026-12-01', '2027-01-11');
  await assert.rejects(permisos.revisarNacimiento(a.id, { desde: '2027-02-01', hasta: '2027-05-16' }),
    e => e.status === 409 && e.pide && e.pide.campo === 'motivoExceso' && /20 semanas/.test(e.message));
  // Con su motivo se guarda, y el motivo lo cuenta.
  const nota = await permisos.revisarNacimiento(a.id, { desde: '2027-02-01', hasta: '2027-05-16' }, 'Familia monoparental');
  assert.match(nota, /Familia monoparental/);
  // Antes del 26/11/2026 eran 19 semanas (133 días): 134 ya se pasa.
  const b = await fabrica.conductor({ alta: '2025-01-01' });
  assert.equal(await permisos.revisarNacimiento(b.id, { desde: '2026-01-05', hasta: '2026-05-17' }), null, 'las 19 de la ficha 23');
  await assert.rejects(permisos.revisarNacimiento(b.id, { desde: '2026-01-05', hasta: '2026-05-18' }), /19 semanas/);
}));


test('desde la Plantilla: añadirla sin fecha de vuelta no vale, y pasada de semanas pide el motivo', () => conBase(async ({ consulta, fabrica }) => {
  const plantilla = require('../modules/Conductores/plantilla.service');
  const a = await fabrica.conductor({ alta: '2025-01-01' });
  const q = { usuarioId: (await fabrica.usuario({ rol: 'oficina' })).id, rol: 'oficina' };
  await assert.rejects(plantilla.anadirAusencia(a.id, { estado: 'nacimiento', desde: '2026-12-01' }, q), /fecha de vuelta/);
  await assert.rejects(plantilla.anadirAusencia(a.id, { estado: 'nacimiento', desde: '2026-12-01', hasta: '2027-05-31' }, q),
    e => e.status === 409 && e.pide && e.pide.tipo === 'exceso_nacimiento');
  const r = await plantilla.anadirAusencia(a.id, { estado: 'nacimiento', desde: '2026-12-01', hasta: '2027-05-31',
    motivoExceso: 'Familia monoparental' }, q);
  assert.equal(r.anadida.estado, 'nacimiento');
  assert.match(r.anadida.motivo, /Familia monoparental/);
}));
