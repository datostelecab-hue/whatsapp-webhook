// ============================================================
// PORTAL — MIS HORAS (24/11/2026; por turno desde el 01/12/2026)
// ============================================================
// 24/11: «el cronómetro de horas en la app, pero desglosada, de viaje, en
// espera y la utilización total, además de sus KM (…) "Horas con el coche" y
// "Horas trabajando". Que le diga su estado actual en BOLT».
// 01/12: «en los de espera y viaje, tiene que mostrarle siempre el tiempo que
// lleva en su turno: si es de turno día, de 00:00 a 23:59, y si es de noche, de
// 12pm a 12pm del otro día; de ahí se reinicia».
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

const horas = require('../modules/Portal/portal.horas');
const repo = require('../modules/Portal/portal.repo');
const coche = require('../modules/Portal/portal.coche');
const ahora = require('../services/flotaViva/ahora');
const R = require('../services/flotaViva/repartoTurnos');

const H = 3600 * 1000;
const T0 = Date.parse('2026-11-24T06:00:00Z');   // vinculó a las 07:00 de Madrid
const t = (fecha, hora) => R.instante(fecha, hora);

test('los km del coche, con y sin BOLT: un tramo a medias cuenta su parte', () => {
  const r = horas.kmDe([
    // Antes de vincular: solo cuenta la media hora que cae dentro.
    { situacion: 'espera', efectivo: true, desdeMs: T0 - 0.5 * H, hastaMs: T0 + 0.5 * H, odoIni: 0, odoFin: 10000 },
    { situacion: 'viaje', efectivo: true, desdeMs: T0 + 0.5 * H, hastaMs: T0 + 2 * H, odoIni: 10000, odoFin: 40000 },
    { situacion: 'descanso', efectivo: false, desdeMs: T0 + 2 * H, hastaMs: T0 + 2.5 * H, odoIni: 40000, odoFin: 43000 },
    { situacion: 'desconectado', efectivo: false, desdeMs: T0 + 2.5 * H, hastaMs: T0 + 3 * H, odoIni: 43000, odoFin: 45000 },
    { situacion: 'viaje', efectivo: true, desdeMs: T0 + 3 * H, hastaMs: T0 + 3.5 * H, odoIni: null, odoFin: 99000 },
  ], T0, T0 + 4 * H);
  assert.deepEqual([r.kmBolt, r.kmFuera], [35, 5], '5 de la espera (la mitad) + 30 del viaje; 3 en descanso + 2 desconectado');
});

test('los tramos del coche: solo los de su coche, con quien sea en BOLT', () => conBase(async ({ consulta }) => {
  await consulta(`INSERT INTO fv_vehiculo (uuid, matricula) VALUES ('veh-prueba', '1234 PRB'), ('veh-otro', '9999ZZZ')`);
  await consulta(`INSERT INTO fv_conductor (uuid, nombre) VALUES ('cuenta-suya', 'Suya'), ('cuenta-otra', 'Otra')`);
  const iso = ms => new Date(ms).toISOString();
  await consulta(`INSERT INTO fv_tramo (vehiculo_uuid, conductor_uuid, situacion, desde, hasta, odometro_ini_m, odometro_fin_m) VALUES
    ('veh-prueba', 'cuenta-suya', 'viaje', $1, $2, 1000, 21000),
    ('veh-prueba', 'cuenta-otra', 'descanso', $2, $3, 21000, 23000),
    ('veh-otro', 'cuenta-suya', 'espera', $3, $4, 0, 500)`,
  [iso(T0 + 0.5 * H), iso(T0 + 1.5 * H), iso(T0 + 2 * H), iso(T0 + 2.5 * H)]);
  const tr = await repo.tramosDelCoche({ matricula: '1234PRB', desdeMs: T0, hastaMs: T0 + 3 * H });
  assert.equal(tr.length, 2, 'lo suyo con otro coche no son km de este');
  assert.deepEqual(Object.values(horas.kmDe(tr, T0, T0 + 3 * H)), [20, 2]);
}));

test('su turno en curso: el de día de 00:00 a 24:00, el de noche de 12:00 a 12:00, y vuelve a cero', () => {
  const plan = new Map([['2026-11-30', new Set(['noche'])], ['2026-12-02', new Set(['dia', 'noche'])]]);
  const planDe = (p, f) => plan.get(f) || new Set();
  const r = R.repartir([
    { persona: 'c1', situacion: 'espera', ini: t('2026-11-30', 16), fin: t('2026-11-30', 20) },
    { persona: 'c1', situacion: 'viaje', ini: t('2026-11-30', 20), fin: t('2026-12-01', 4) },
  ], planDe);
  const en = h => R.turnoDeAhora(r, 'c1', planDe, h);
  // La noche del 30: a las 03:00 y a las 10:00 del día 1 sigue siendo suya, con sus 12 h (de 16:00 a 04:00).
  for (const h of [t('2026-12-01', 3), t('2026-12-01', 10)]) {
    const et = en(h);
    assert.deepEqual([et.fecha, et.turno], ['2026-11-30', 'noche']);
    assert.equal(r.porPersona.get('c1').get(R.clave(et.fecha, et.turno)).seg, 12 * 3600);
  }
  // A las 12:30 del día 1 (sin turno ese día) ya es otra ventana: vuelve a cero.
  const luego = en(t('2026-12-01', 12.5));
  assert.equal(luego.fecha, '2026-12-01');
  assert.equal(r.porPersona.get('c1').get(R.clave(luego.fecha, luego.turno)), undefined);
  // Quien dobla día y noche: a las 16:00 es su día; a las 18:00, su noche.
  assert.equal(en(t('2026-12-02', 16)).turno, 'dia');
  assert.equal(en(t('2026-12-02', 18)).turno, 'noche');
  // Sin plan (NN): una sesión que empieza a las 11:00 es de día; si para, a las 17:00 ya es de noche.
  const nn = R.repartir([{ persona: 'c2', situacion: 'espera', ini: t('2026-12-03', 11), fin: t('2026-12-03', 14) }], () => new Set());
  const enNN = h => R.turnoDeAhora(nn, 'c2', () => new Set(), h);
  assert.deepEqual([enNN(t('2026-12-03', 15)).turno, enNN(t('2026-12-03', 15)).nn], ['dia', true]);
  assert.equal(enNN(t('2026-12-03', 17)).turno, 'noche');
  // Las ventanas, en hora de Madrid también el día del cambio de hora (25/10/2026: 25 h).
  const [a, b] = R.ventanaDe('2026-10-24', 'noche');
  assert.equal((b - a) / H, 25);
});

test('lo que lleva en su turno, de la base: sus cuentas y las prestadas, cada segundo una vez', () => conBase(async ({ consulta, fabrica }) => {
  const yo = await fabrica.conductor({ nombre: 'PORTAL', apellidos: 'HORAS' });
  const otro = await fabrica.conductor({ nombre: 'OTRO', apellidos: 'DUEÑO' });
  await consulta(`INSERT INTO fv_vehiculo (uuid, matricula) VALUES ('veh-h', '1111HHH')`);
  await consulta(`INSERT INTO fv_conductor (uuid, nombre) VALUES ('h-a', 'A'), ('h-b', 'B'), ('h-c', 'C'), ('h-d', 'D')`);
  const cuenta = async (cid, uuid) => (await consulta(
    `INSERT INTO conductor_externo (conductor_id, sistema, externo_id, enlazado_at) VALUES ($1, 'bolt', $2, now()) RETURNING id`, [cid, uuid])).rows[0].id;
  await cuenta(yo.id, 'h-a'); await cuenta(yo.id, 'h-b');
  const c = await cuenta(otro.id, 'h-c');       // de otro, prestada a mí
  const d = await cuenta(yo.id, 'h-d');         // mía, prestada a otro
  const hoy = R.enMadrid(Date.now()).fecha;
  await consulta(`INSERT INTO cuenta_fantasma (conductor_id, cuenta_id, desde, motivo) VALUES ($1, $2, $3::date - 1, 'prueba'), ($4, $5, $3::date - 1, 'prueba')`,
    [yo.id, c, hoy, otro.id, d]);
  const M = 60000, n = Date.now();
  const iso = ms => new Date(ms).toISOString();
  const tramo = (uuid, sit, de, a) => consulta(
    `INSERT INTO fv_tramo (vehiculo_uuid, conductor_uuid, situacion, desde, hasta) VALUES ('veh-h', $1, $2, $3, $4)`, [uuid, sit, iso(n - de * M), iso(n - a * M)]);
  await tramo('h-a', 'espera', 30, 20);
  await tramo('h-a', 'viaje', 20, 10);
  await tramo('h-b', 'espera', 25, 15);    // otra cuenta suya, pisando la primera: no suma dos veces
  await tramo('h-c', 'viaje', 10, 5);      // la prestada a él: suya
  await tramo('h-d', 'viaje', 9, 1);       // la suya prestada a otro: no
  await tramo('h-a', 'descanso', 5, 2);    // el descanso, aparte
  const r = await R.enCursoDe(yo.id, { ahoraMs: n });
  // 25 min trabajados, no 35: el rato pisado cuenta una vez. Con la regla de la casa
  // (repartir: «los solapes se funden»), el tramo que empezó antes se queda el rato:
  // la espera de la otra cuenta (de -20 a -15) gana a ese trozo del viaje.
  assert.deepEqual([r.viajeSeg, r.esperaSeg, r.seg, r.descansoSeg], [10 * 60, 15 * 60, 25 * 60, 3 * 60]);
  assert.equal(r.nn, true, 'sin cuadrante: por la hora a la que empezó');
  assert.ok(r.iniMs <= n - 30 * M && n < r.finMs, 'la ventana de su turno contiene ahora');
  assert.deepEqual([...r.cuentas].sort(), ['h-a', 'h-b', 'h-c']);
}));

test('el cronómetro: las horas de su turno siempre; con coche, además las horas con el coche y sus km', async () => {
  const reales = { estado: coche.estado, tramos: repo.tramosDelCoche, foto: ahora.foto, enCurso: R.enCursoDe, cuentas: repo.cuentasBolt };
  try {
    repo.cuentasBolt = async () => ['cuenta-suya'];
    ahora.foto = async () => ({ porConductor: new Map([['cuenta-suya', { situacion: 'espera', etiqueta: 'En espera', conectado: true, desde: new Date(T0 + 3.9 * H) }]]) });
    R.enCursoDe = async () => ({ fecha: '2026-11-23', turno: 'noche', nn: false, clave: '2026-11-23|noche', iniMs: 0, finMs: 1,
      viajeSeg: 3 * 3600, esperaSeg: 3600, seg: 4 * 3600, descansoSeg: 600, cuentas: ['cuenta-suya'] });
    coche.estado = async () => ({ puede: true, vinculado: false });
    const sin = await horas.cronometro({ id: '1', telefono: '612345678' }, { ahoraMs: T0 + 4 * H });
    assert.deepEqual([sin.vinculado, sin.bolt.situacion, sin.trabajando, sin.utilizacion, sin.descanso], [false, 'espera', 4 * 3600, 75, 600],
      'sin coche también ve lo que lleva en su turno');
    assert.equal(sin.turno.ventana, 'de las 12:00 del 23/11 a las 12:00 del 24/11');
    assert.equal(sin.turno.reinicio, 'Vuelve a cero el 24/11 a las 12:00.');

    coche.estado = async () => ({ puede: false, aviso: { titulo: 'No tienes activado el uso de coches' } });
    assert.equal((await horas.cronometro({ id: '1' }, { ahoraMs: T0 + 4 * H })).trabajando, 4 * 3600, 'sin uso de coches, también');

    coche.estado = async () => ({ puede: true, vinculado: true, matricula: '1234PRB', inicioSeg: T0 / 1000, desde: 'desde las 07:00' });
    repo.tramosDelCoche = async () => [{ situacion: 'viaje', efectivo: true, desdeMs: T0, hastaMs: T0 + H, odoIni: 0, odoFin: 30000 }];
    const con = await horas.cronometro({ id: '1', telefono: '612345678' }, { ahoraMs: T0 + 4 * H });
    assert.equal(con.vinculado, true);
    assert.equal(con.conCoche, 4 * 3600, 'horas con el coche: desde que lo vinculó');
    assert.deepEqual([con.trabajando, con.kmBolt, con.kmFuera], [4 * 3600, 30, 0]);

    R.enCursoDe = async () => { throw new Error('caída'); };
    const caida = await horas.cronometro({ id: '1', telefono: '612345678' }, { ahoraMs: T0 + 4 * H });
    assert.equal(caida.turno, null, 'si no se pueden leer las horas, se dice; el coche sale igual');
    assert.equal(caida.vinculado, true);
  } finally {
    coche.estado = reales.estado; repo.tramosDelCoche = reales.tramos; ahora.foto = reales.foto; R.enCursoDe = reales.enCurso; repo.cuentasBolt = reales.cuentas;
  }
});
