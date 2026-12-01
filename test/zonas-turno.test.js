// ============================================================
// CÓMO VA CADA ZONA, POR TURNO Y EN VIVO — Inicio (01/12/2026)
// ============================================================
// Camilo: «que no sea con proyecciones de mes, sino de los turnos en vivo,
// cuánto llevan y cuánto le faltan a las zonas por el turno actual (…) si hay
// coches con correturnos en una zona en ese turno, esa zona debe de hacer sí o
// sí 8 horas (…) si es un coche sin correturno, con dos fijos, en los días de
// libranza de dicho fijo esas 8 horas no cuentan». Pestañas: «durante el día,
// turno día, noche (pasada) y jornada completa anterior; en la noche, que a las
// 5 cambia: turno día (el que pasó), noche (actual) y jornada completa (pasada)».
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const rend = require('../modules/Control/rendimiento.service');
const R = require('../services/flotaViva/repartoTurnos');

test('las pestañas: a las 05:00 manda el día y a las 17:00 la noche; la jornada, siempre la anterior', () => {
  const a = (f, h) => {
    const t = rend.turnosDeAhora(R.instante(f, h));
    return [t.modo, ...t.pestanas.map(p => `${p.id}:${p.fecha}${p.enCurso ? '*' : ''}`)];
  };
  assert.deepEqual(a('2026-12-01', 10), ['dia', 'dia:2026-12-01*', 'noche:2026-11-30', 'jornada:2026-11-30']);
  assert.deepEqual(a('2026-12-01', 17), ['noche', 'dia:2026-12-01', 'noche:2026-12-01*', 'jornada:2026-11-30']);
  assert.deepEqual(a('2026-12-02', 4.9), ['noche', 'dia:2026-12-01', 'noche:2026-12-01*', 'jornada:2026-11-30'], 'de madrugada sigue la noche de ayer');
  assert.deepEqual(a('2026-12-02', 5), ['dia', 'dia:2026-12-02*', 'noche:2026-12-01', 'jornada:2026-12-01']);
});

test('cada rato va al coche en el que se hizo, en el turno de quien lo hizo', () => {
  const t = (f, h) => R.instante(f, h);
  const plan = new Map([['2026-12-01', new Set(['noche'])]]);
  const r = R.repartir([
    { persona: 'c1', situacion: 'viaje', ini: t('2026-12-01', 18), fin: t('2026-12-02', 2), matricula: '1111AAA' },
    // Sin plan: una sesión que empieza a las 09:00 es de día.
    { persona: 'c2', situacion: 'espera', ini: t('2026-12-01', 9), fin: t('2026-12-01', 11), matricula: '2222BBB' },
  ], (p, f) => (p === 'c1' ? plan.get(f) : null) || new Set());
  assert.equal(r.porVehiculo.get('2026-12-01|noche').get('1111AAA'), 8 * 3600);
  assert.equal(r.porVehiculo.get('2026-12-01|dia').get('2222BBB'), 2 * 3600);
});

test('zona a zona: con correturnos se piden los dos turnos; sin ellos, el del fijo que libra no; el taller no cuenta', () => {
  const D = '2026-12-01';   // martes
  const per = { ini: D, fin: '2026-12-02', dias: [D, '2026-12-02'], hoy: '2026-12-03', enCurso: true, diaPlan: '2026-12-02' };
  const r = rend.calcular({
    per,
    tablero: {
      coches: [
        { vehiculoId: 1, matricula: '1111AAA', cuadranteId: 10, operativo: true },   // con correturnos
        { vehiculoId: 2, matricula: '2222BBB', cuadranteId: 10, operativo: true },   // sin correturnos: el fijo de noche libra los martes
        { vehiculoId: 3, matricula: '3333CCC', cuadranteId: 20, operativo: true },   // en taller el 01/12
      ],
      cuadrantes: [{ id: 10, zona: 'Canillejas', numero: 1 }, { id: 20, zona: 'Getafe', numero: 2 }],
      zonas: ['Canillejas', 'Getafe'],
    },
    horas: new Map(),
    primera: new Map([['1', '2026-11-01'], ['2', '2026-11-01'], ['3', '2026-11-01']]),
    ultima: new Map(),
    parado: new Map([[`3|${D}`, 'En taller']]),
    descansos: [{ v: '2', t: 2, d: '2026-11-01', h: '9999-12-31', dias: [2] }],
    sinCt: [{ v: '2', d: '2026-11-01', h: '9999-12-31' }],
    // El coche 1 no tiene a nadie de noche: ese turno se pide igual.
    cubierto: new Set([`1|${D}|1`, `2|${D}|1`]),
  });
  const porVehiculo = new Map([
    [`${D}|dia`, new Map([['1111AAA', 6 * 3600], ['2222BBB', 7 * 3600], ['9999ZZZ', 2 * 3600]])],
    // Alguien sacó el 2222BBB la noche que libra su fijo: sus horas cuentan, pero no se pedían.
    [`${D}|noche`, new Map([['1111AAA', 3600], ['2222BBB', 3 * 3600]])],
  ]);
  const de = (turnos, hist = null) => rend.zonasDeTurno({ r, hist, porVehiculo, fecha: D, turnos });

  const dia = de(['dia']);
  const z = n => dia.zonas.find(x => x.zona === n);
  assert.deepEqual([z('Canillejas').debian, z('Canillejas').llevan, z('Canillejas').faltan, z('Canillejas').coches], [16, 13, 3, 2]);
  assert.deepEqual([z('Getafe').debian, z('Getafe').llevan, z('Getafe').parados], [0, 0, 1], 'en taller: ni se pide ni cuenta');
  assert.deepEqual([z('Cuadrantes libres').llevan, z('Cuadrantes libres').debian, z('Cuadrantes libres').fuera.horas], [2, 0, 2], 'sin plaza: solo horas');
  assert.deepEqual([dia.total.llevan, dia.total.debian], [15, 16]);

  const noche = de(['noche']).zonas.find(x => x.zona === 'Canillejas');
  assert.deepEqual([noche.debian, noche.llevan, noche.sinNadie, noche.perdidas, noche.coches], [8, 4, 1, 8, 1],
    'de noche solo se pide el coche con correturnos (sin nadie: 8 h que no se harán); el otro libra');

  const jornada = de(['dia', 'noche']).zonas.find(x => x.zona === 'Canillejas');
  assert.deepEqual([jornada.debian, jornada.llevan, jornada.sinNadie], [24, 17, 1], 'la jornada, su día y su noche');

  // Cada coche, en la zona que tenía ese día.
  const movido = de(['dia'], new Map([['2', [{ d: D, h: null, zona: 'Getafe' }]]]));
  assert.deepEqual(movido.zonas.map(x => [x.zona, x.debian]), [['Canillejas', 8], ['Getafe', 8], ['Cuadrantes libres', 0]]);
});
