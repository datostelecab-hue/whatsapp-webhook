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
const nominas = require('../modules/Nominas/nominas.service');

const H = 3600 * 1000;
const T0 = Date.parse('2026-11-24T06:00:00Z');   // vinculó a las 07:00 de Madrid
const t = (fecha, hora) => R.instante(fecha, hora);

const rutas = require('../services/flotaViva/rutas');

test('los km del coche (01/12/2026): la cuenta de la casa, no el odómetro apuntado en el tramo', () => {
  const tr = (a, b, efectivo) => ({ ini: T0 + a * H, fin: T0 + b * H, efectivo });
  const tramos = [tr(-0.5, 0.5, true), tr(0.5, 2, true), tr(2, 2.5, false), tr(2.5, 3, false)];
  // El odómetro del cuadro, con su hora: 10 km de 06:30 a 07:30 (5 caen dentro), 30 de viaje, 3 en descanso.
  const can = [
    { ini: T0 - 0.5 * H, fin: T0 + 0.5 * H, metros: 10000 },
    { ini: T0 + 0.5 * H, fin: T0 + 2 * H, metros: 30000 },
    { ini: T0 + 2 * H, fin: T0 + 2.5 * H, metros: 3000 },
    // Sin ningún tramo de BOLT encima (nadie conectado): también es fuera.
    { ini: T0 + 3.2 * H, fin: T0 + 3.4 * H, metros: 2000 },
  ];
  const gps = can.map(x => ({ ...x, metros: Math.round(x.metros * 0.96) }));
  assert.deepEqual(rutas.kmDeUnCoche({ can, gps, tramos, iniMs: T0, finMs: T0 + 4 * H }), { kmBolt: 35, kmFuera: 5, fuente: 'can' });
  // El CAN calló un rato (se queda muy por debajo del GPS): manda el GPS.
  const calla = can.slice(0, 1);
  const r = rutas.kmDeUnCoche({ can: calla, gps, tramos, iniMs: T0, finMs: T0 + 4 * H });
  assert.deepEqual([r.fuente, r.kmBolt, r.kmFuera], ['gps', 33.6, 4.8]);
  // Lo que fallaba (30/11): los km de un viaje que el odómetro del tramo echaba a la espera de
  // después. Aquí cada trozo cae donde pasó, por su hora: el viaje se queda los suyos.
  const viajeYEspera = rutas.kmDeUnCoche({
    can: [{ ini: T0, fin: T0 + 0.5 * H, metros: 12000 }, { ini: T0 + 0.5 * H, fin: T0 + H, metros: 1000 }],
    tramos: [tr(0, 0.5, true), tr(0.5, 1, true), tr(1, 2, false)], iniMs: T0, finMs: T0 + 2 * H,
  });
  assert.deepEqual([viajeYEspera.kmBolt, viajeYEspera.kmFuera], [13, 0]);
});

test('los km del coche, de la base: odómetro del cuadro y tramos de su coche, con quien sea en BOLT', () => conBase(async ({ consulta }) => {
  await consulta(`INSERT INTO fv_vehiculo (uuid, matricula, mapon_unit) VALUES ('veh-prueba', '1234 PRB', 9001), ('veh-otro', '9999ZZZ', 9002)`);
  await consulta(`INSERT INTO fv_conductor (uuid, nombre) VALUES ('cuenta-suya', 'Suya'), ('cuenta-otra', 'Otra')`);
  const iso = ms => new Date(ms).toISOString();
  await consulta(`INSERT INTO fv_tramo (vehiculo_uuid, conductor_uuid, situacion, desde, hasta) VALUES
    ('veh-prueba', 'cuenta-suya', 'viaje', $1, $2),
    ('veh-prueba', 'cuenta-otra', 'descanso', $2, $3),
    ('veh-otro', 'cuenta-suya', 'espera', $3, $4)`,
  [iso(T0 + 0.5 * H), iso(T0 + 1.5 * H), iso(T0 + 2 * H), iso(T0 + 2.5 * H)]);
  await consulta(`INSERT INTO fv_odometro (unit_id, inicio, fin, metros) VALUES
    (9001, $1, $2, 20000), (9001, $2, $3, 2000), (9002, $3, $4, 500)`,
  [iso(T0 + 0.5 * H), iso(T0 + 1.5 * H), iso(T0 + 2 * H), iso(T0 + 2.5 * H)]);
  const r = await rutas.kmDeCocheEnRato({ matricula: '1234PRB', iniMs: T0, finMs: T0 + 3 * H });
  assert.deepEqual(r, { kmBolt: 20, kmFuera: 2, fuente: 'can' }, 'lo de otro coche no cuenta; el descanso de otra cuenta en su coche, fuera');
  assert.deepEqual(await rutas.kmDeCocheEnRato({ matricula: '0000XXX', iniMs: T0, finMs: T0 + 3 * H }), { kmBolt: null, kmFuera: null, fuente: null },
    'un coche que no conocemos: no se sabe (la pantalla dice «—»)');
  // El «coche cambiado»: en BOLT va con otro coche, pero conduce este. Con sus cuentas, su rato cuenta con BOLT.
  await consulta(`INSERT INTO fv_vehiculo (uuid, matricula, mapon_unit) VALUES ('veh-fisico', '5555FIS', 9003)`);
  await consulta(`INSERT INTO fv_odometro (unit_id, inicio, fin, metros) VALUES (9003, $1, $2, 15000)`, [iso(T0 + 2 * H), iso(T0 + 2.5 * H)]);
  const cambiado = { matricula: '5555FIS', iniMs: T0, finMs: T0 + 3 * H };
  assert.deepEqual(await rutas.kmDeCocheEnRato(cambiado), { kmBolt: 0, kmFuera: 15, fuente: 'can' });
  assert.deepEqual(await rutas.kmDeCocheEnRato({ ...cambiado, cuentas: ['cuenta-suya'] }), { kmBolt: 15, kmFuera: 0, fuente: 'can' });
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
  // Para las tarjetas (01/12/2026): los trozos del turno con su hora y su coche, el descanso y lo conectado.
  const durPor = sit => r.piezas.filter(x => x.situacion === sit).reduce((sum, x) => sum + x.fin - x.ini, 0) / 1000;
  assert.deepEqual([durPor('viaje'), durPor('espera')], [10 * 60, 15 * 60], 'los mismos segundos que arriba');
  assert.ok(r.piezas.every(x => x.matricula === '1111HHH'), 'cada trozo con su coche');
  assert.deepEqual(r.descansos.map(x => [(x.fin - x.ini) / 1000, x.matricula]), [[3 * 60, '1111HHH']]);
  assert.equal(r.conectado.reduce((sum, x) => sum + x.fin - x.ini, 0) / 1000, 28 * 60, 'de -30 a -2: viaje, espera y descanso, sin la cuenta prestada a otro');
}));

test('el cronómetro: las horas de su turno y sus tarjetas siempre; con coche, además las horas con el coche', async () => {
  const tarjetas = require('../modules/Portal/portal.tarjetas');
  const reales = { estado: coche.estado, tj: tarjetas.tarjetasDe, foto: ahora.foto, enCurso: R.enCursoDe, cuentas: repo.cuentasBolt, cfg: nominas.leerConfig };
  try {
    nominas.leerConfig = async () => nominas.DEFAULTS;
    repo.cuentasBolt = async () => ['cuenta-suya'];
    tarjetas.tarjetasDe = async (persona, enCurso) => (enCurso ? { viaje: { seg: 3 * 3600, viajes: 9, kmCliente: 61.2 } } : null);
    ahora.foto = async () => ({ porConductor: new Map([['cuenta-suya', { situacion: 'espera', etiqueta: 'En espera', conectado: true, desde: new Date(T0 + 3.9 * H) }]]) });
    R.enCursoDe = async () => ({ fecha: '2026-11-23', turno: 'noche', nn: false, clave: '2026-11-23|noche', iniMs: 0, finMs: 1,
      viajeSeg: 3 * 3600, esperaSeg: 3600, seg: 4 * 3600, descansoSeg: 600, cuentas: ['cuenta-suya'] });
    coche.estado = async () => ({ puede: true, vinculado: false });
    const sin = await horas.cronometro({ id: '1', telefono: '612345678' }, { ahoraMs: T0 + 4 * H });
    assert.deepEqual([sin.vinculado, sin.bolt.situacion, sin.trabajando, sin.utilizacion, sin.descanso], [false, 'espera', 4 * 3600, 75, 600],
      'sin coche también ve lo que lleva en su turno');
    assert.equal(sin.turno.ventana, 'de las 12:00 del 23/11 a las 12:00 del 24/11');
    assert.equal(sin.turno.reinicio, 'Vuelve a cero el 24/11 a las 12:00.');
    assert.deepEqual([sin.tarjetas.viaje.viajes, sin.tarjetas.viaje.kmCliente], [9, 61.2], 'y sus tarjetas');

    coche.estado = async () => ({ puede: false, aviso: { titulo: 'No tienes activado el uso de coches' } });
    assert.equal((await horas.cronometro({ id: '1' }, { ahoraMs: T0 + 4 * H })).trabajando, 4 * 3600, 'sin uso de coches, también');

    coche.estado = async () => ({ puede: true, vinculado: true, matricula: '1234PRB', inicioSeg: T0 / 1000, desde: 'desde las 07:00' });
    const con = await horas.cronometro({ id: '1', telefono: '612345678' }, { ahoraMs: T0 + 4 * H });
    assert.equal(con.vinculado, true);
    assert.equal(con.conCoche, 4 * 3600, 'horas con el coche: desde que lo vinculó');
    assert.equal(con.trabajando, 4 * 3600);

    tarjetas.tarjetasDe = async () => { throw new Error('caída de las tarjetas'); };
    assert.equal((await horas.cronometro({ id: '1', telefono: '612345678' }, { ahoraMs: T0 + 4 * H })).tarjetas, null,
      'sin tarjetas, las horas salen igual');

    R.enCursoDe = async () => { throw new Error('caída'); };
    const caida = await horas.cronometro({ id: '1', telefono: '612345678' }, { ahoraMs: T0 + 4 * H });
    assert.equal(caida.turno, null, 'si no se pueden leer las horas, se dice; el coche sale igual');
    assert.equal(caida.vinculado, true);
  } finally {
    coche.estado = reales.estado; tarjetas.tarjetasDe = reales.tj; ahora.foto = reales.foto; R.enCursoDe = reales.enCurso; repo.cuentasBolt = reales.cuentas;
    nominas.leerConfig = reales.cfg;
  }
});

// 02/12/2026, Camilo: «las otras tarjetas (viaje, espera, espera fuera M-30,
// descanso/desconectado) queden con las horas tal cual salen en BOLT, pero la
// principal debe de estar ya calculada exigiendo al menos 75% de utilización y
// que ese sea su tiempo trabajando».
test('horas trabajando con el 75 % de la nómina; viaje, espera, utilización y tarjetas, las de BOLT', async () => {
  const cfg = { ...nominas.DEFAULTS, utilUmbral: 0.75, utilExigida: 0.75 };
  const turno = (viajeH, esperaH) => ({ fecha: '2026-12-02', turno: 'dia', nn: false, clave: '2026-12-02|dia', iniMs: 0, finMs: 1,
    viajeSeg: viajeH * 3600, esperaSeg: esperaH * 3600, seg: (viajeH + esperaH) * 3600, descansoSeg: 1800, cuentas: ['cuenta-suya'] });

  // El caso que lo pidió: 2 h de viaje y 4 de espera son 6 h en BOLT, pero trabajando, 2 h 40 min (2 / 0,75).
  const bajo = horas.delTurno(turno(2, 4), cfg);
  assert.deepEqual([bajo.trabajando, bajo.viaje, bajo.espera, bajo.descanso, bajo.utilizacion, bajo.exigida],
    [2 * 3600 + 40 * 60, 2 * 3600, 4 * 3600, 1800, 33, 75], 'solo cambia trabajando; lo demás, como en BOLT');
  // Es la misma pieza que la nómina: lo que no cuenta es la espera que ella le quitaría.
  assert.equal(6 * 3600 - bajo.trabajando, Math.round(nominas.esperaQuitada(2, 4, 6, cfg) * 3600));
  // Quien ya pasa del 75 %, o se queda justo en él, no cambia.
  assert.equal(horas.delTurno(turno(3, 0.5), cfg).trabajando, 3.5 * 3600, 'un 86 %: lo de BOLT');
  assert.equal(horas.delTurno(turno(3, 1), cfg).trabajando, 4 * 3600, 'justo el 75 %: lo de BOLT');
  // Solo espera, sin un viaje: nada trabajado (la misma cuenta que la nómina).
  assert.equal(horas.delTurno(turno(0, 1), cfg).trabajando, 0);
  // Manda el parámetro del panel de Nóminas: con un 80 %, 3 h de viaje y 1 de espera son 3 h 45 min.
  const al80 = horas.delTurno(turno(3, 1), { ...cfg, utilUmbral: 0.8, utilExigida: 0.8 });
  assert.deepEqual([al80.trabajando, al80.exigida, al80.utilizacion], [3.75 * 3600, 80, 75]);

  // Por el cronómetro: la config se lee de la nómina y las tarjetas salen tal cual.
  const tarjetas = require('../modules/Portal/portal.tarjetas');
  const reales = { estado: coche.estado, tj: tarjetas.tarjetasDe, foto: ahora.foto, enCurso: R.enCursoDe, cfg: nominas.leerConfig };
  try {
    const tj = { viaje: { seg: 2 * 3600, viajes: 5, kmCliente: 40 }, esperaDentro: { seg: 3 * 3600 }, esperaFuera: { seg: 3600 }, descanso: { seg: 1800 } };
    tarjetas.tarjetasDe = async () => tj;
    ahora.foto = async () => ({ porConductor: new Map() });
    coche.estado = async () => ({ puede: true, vinculado: false });
    R.enCursoDe = async () => turno(2, 4);
    nominas.leerConfig = async () => cfg;
    const r = await horas.cronometro({ id: '1' }, { ahoraMs: T0 });
    assert.deepEqual([r.trabajando, r.viaje, r.espera, r.utilizacion], [2 * 3600 + 40 * 60, 2 * 3600, 4 * 3600, 33]);
    assert.deepEqual(r.tarjetas, tj, 'las tarjetas, tal cual salen en BOLT');
    nominas.leerConfig = async () => ({ ...cfg, utilUmbral: 0.8, utilExigida: 0.8 });
    assert.equal((await horas.cronometro({ id: '1' }, { ahoraMs: T0 })).trabajando, 2.5 * 3600, 'lo guardado en el panel manda');
    nominas.leerConfig = async () => { throw new Error('caída de nomina_config'); };
    assert.equal((await horas.cronometro({ id: '1' }, { ahoraMs: T0 })).trabajando, 2 * 3600 + 40 * 60,
      'sin la config, el 75 % de por defecto');
  } finally {
    coche.estado = reales.estado; tarjetas.tarjetasDe = reales.tj; ahora.foto = reales.foto; R.enCursoDe = reales.enCurso;
    nominas.leerConfig = reales.cfg;
  }
});
