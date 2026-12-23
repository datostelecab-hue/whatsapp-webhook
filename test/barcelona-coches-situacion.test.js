// ============================================================
// LA SITUACIÓN DE LOS COCHES EN BARCELONA (23/12/2026)
// ============================================================
// Camilo: «Y las situaciones de los coches también, que se vea en el
// planificador de Barcelona la situación del coche y que avise si hay que
// cambiar conductores». Lo que se prueba: las reglas (sin base), que se cambia
// desde el planificador y queda en el historial de Vehículos, que el tablero la
// enseña y avisa de a quién mover y a dónde, que no toca las plazas, y que los
// reportes y el promedio no lo cuentan como «No salió». Datos inventados.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

const P = require('../modules/Barcelona/barcelona.plan');
const H = require('../modules/Barcelona/barcelona.horas');
const C = require('../modules/Barcelona/barcelona.control');
const bcn = require('../modules/Barcelona/barcelona.service');
const R = require('../services/flotaViva/repartoTurnos');

const BCN = 329430;   // la flota de Barcelona de la base de pruebas
const HOY = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const mas = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// ── Sin base: las reglas ────────────────────────────────────────────────────
//   C1 · A (fijo día Ana, libra el lunes; fijo noche Nil) · B (fijo día Bea)
//   casilla de CT de día: Ct
const L = '2026-12-14', M = '2026-12-15', X = '2026-12-16', V = '2026-12-18';   // lunes, martes, miércoles, viernes
const fijo = (uuid, matricula, turno) => ({ id: uuid, uuid, matricula, turno, rol: 'fijo', dias: null, desde: '2026-12-01', hasta: null });
const PLAN = {
  asignaciones: [fijo('ana', 'A', 'dia'), fijo('nil', 'A', 'noche'), fijo('bea', 'B', 'dia')],
  descansos: [{ matricula: 'A', turno: 'dia', dias: [1], desde: '2026-12-01', hasta: null }],
  casillas: [{ id: '1', cuadranteId: '1', jornada: 'dia', uuid: 'ct', desde: '2026-12-01', hasta: null }],
  cochesCuadrante: ['A', 'B'].map(matricula => ({ matricula, cuadranteId: '1', desde: '2026-12-01', hasta: null })), cts: [],
};
const TALLER = { matricula: 'A', estado: 'X', etiqueta: 'En taller', desde: M, hasta: V };
const VACAS = (uuid, desde, hasta) => ({ uuid, estado: 'vacaciones', etiqueta: 'Vacaciones', desde, hasta });
const avisos = (r, dia) => r.avisosDelDia(dia).map(a => [a.motivo, a.uuid, a.matricula, a.turno]);

test('sin situaciones, todo como antes', () => {
  const r = P.crear(PLAN);
  assert.deepEqual([L, M].map(d => [r.estadoDelTurno('A', 'dia', d), r.estadoDelTurno('A', 'noche', d)]), [['cubre-ct', 'trabaja'], ['trabaja', 'trabaja']]);
  assert.deepEqual([avisos(r, L), avisos(r, M)], [[], []]);
});

test('coche en taller: sus turnos no salen, sus conductores siguen en el plan y se avisa', () => {
  const r = P.crear({ ...PLAN, parados: [TALLER] });
  assert.deepEqual([L, M, V, mas(V, 1)].map(d => r.estadoDelTurno('A', 'dia', d)), ['cubre-ct', 'parado', 'parado', 'trabaja']);
  assert.equal(r.estadoDelTurno('B', 'dia', M), 'trabaja');
  assert.deepEqual(r.planDelDia(M).map(a => a.uuid).sort(), ['ana', 'bea', 'nil']);
  assert.deepEqual(avisos(r, M), [['coche', 'ana', 'A', 'dia'], ['coche', 'nil', 'A', 'noche']]);
  assert.deepEqual(avisos(r, L), []);
});

test('un fijo fuera es un hueco aunque haya casilla; la de CT solo cubre libranzas, y si es ella la que está fuera, también', () => {
  const r = P.crear({ ...PLAN, ausencias: [VACAS('ana', M, V), VACAS('ct', L, L)] });
  assert.equal(r.estadoDelTurno('A', 'dia', M), 'hueco');
  assert.deepEqual(avisos(r, M), [['persona', 'ana', 'A', 'dia']]);
  assert.equal(r.estadoDelTurno('A', 'dia', L), 'hueco');
  assert.deepEqual(avisos(r, L), [['persona', 'ct', 'A', 'dia']]);
  // Coche parado y persona fuera a la vez: no hay a quién mover.
  assert.deepEqual(avisos(P.crear({ ...PLAN, ausencias: [VACAS('ana', M, V)], parados: [TALLER] }), M), [['coche', 'nil', 'A', 'noche']]);
});

test('en el reporte: «Coche parado» y «Vacaciones», no «No salió»; si trabajó, sus horas mandan', () => {
  const sit = e => ({ has_order: 'viaje', waiting_orders: 'espera' }[e] || 'desconectado');
  const t = (d, h) => R.instante(d, h);
  const conductores = ['ana', 'nil', 'bea', 'ct'].map(uuid => ({ uuid, nombre: uuid, estado: 'active' }));
  const base = { desde: X, hasta: X, ahoraMs: t(mas(X, 3), 12), conductores, coches: [],
    asignaciones: PLAN.asignaciones, descansos: PLAN.descansos, casillas: PLAN.casillas, cochesCuadrante: PLAN.cochesCuadrante, cts: [],
    parados: [TALLER], ausencias: [VACAS('bea', X, X)] };
  // Nil hace dos horas de viaje por la tarde con otro coche; Ana, nada.
  const apuntes = [{ uuid: 'nil', estado: 'has_order', t: t(X, 18), veh: 'B' }, { uuid: 'nil', estado: 'inactive', t: t(X, 20), veh: 'B' }];
  const inf = H.informe({ ...base, ivs: H.intervalos(apuntes, sit, t(X, 0), t(mas(X, 2), 0)) });
  const de = uuid => inf.filas.filter(f => f.uuid === uuid).map(f => f.estado);
  assert.deepEqual([de('ana'), de('bea')], [['sin_coche'], ['ausente']]);
  assert.ok(!de('nil').includes('sin_coche') && !de('nil').includes('no_salio'), JSON.stringify(de('nil')));
});

test('en Control: a quien tiene el coche parado se le dice; quien está fuera no tiene fila y, si trabaja, sale en NN', () => {
  const sit = e => ({ has_order: 'viaje', waiting_orders: 'espera' }[e] || 'desconectado');
  const ahoraMs = R.instante(M, 10);
  const armar = apuntes => C.armar({
    dia: M, ahoraMs, plan: { ...PLAN, parados: [TALLER], ausencias: [VACAS('bea', M, V)] },
    ivs: H.intervalos(apuntes, sit, R.instante(L, 17), ahoraMs, { situaciones: new Set(['viaje', 'espera', 'descanso']) }),
    ahora: H.estadoAhora(apuntes, sit, ahoraMs), conductores: ['ana', 'nil', 'bea', 'ct'].map(uuid => ({ uuid, nombre: uuid })), coches: [],
  });
  const fila = (d, turno, uuid) => d.porTurno[turno].find(f => (f.cuentas || []).includes(uuid));
  const d = armar([]);
  assert.deepEqual([fila(d, 'dia', 'ana').cocheParado, fila(d, 'dia', 'ana').salida, fila(d, 'dia', 'bea')], ['En taller', 'no_salio', undefined]);
  // Ana sale con otro coche y Bea trabaja estando de vacaciones.
  const e = armar(['ana', 'bea'].map(uuid => ({ uuid, estado: 'has_order', t: R.instante(M, 8), veh: 'B' })));
  assert.equal(fila(e, 'dia', 'ana').cocheParado, null);
  assert.equal(fila(e, 'nn', 'bea').situacion.etiqueta, 'Vacaciones');
});

// ── Con base: desde el planificador ─────────────────────────────────────────

async function montar({ consulta, fabrica }) {
  const hoy = HOY();
  for (const [uuid, nombre] of [['U-COCHE-1', 'Uno Coche Prueba'], ['U-COCHE-2', 'Dos Coche Prueba']]) {
    await consulta(`INSERT INTO conductor_externo (sistema, externo_id, externo_nombre, estado_externo, bolt_company_id) VALUES ('bolt', $1, $2, 'active', $3)`, [uuid, nombre, BCN]);
  }
  for (const m of ['CO1PRB', 'CO2PRB', 'CO3PRB']) {
    await consulta(`INSERT INTO sede_bolt_vehiculo (uuid, sede, company_id, matricula, modelo, estado_bolt) VALUES ($1, 'barcelona', $2, $1, 'Toyota Corolla', 'active')`, [m, BCN]);
  }
  // En Vehículos, los dos primeros: en Barcelona viven en «Baja» y trabajan.
  const v = await fabrica.vehiculo({ matricula: 'CO1PRB', sede: 'barcelona', estado: 'B' });
  await fabrica.vehiculo({ matricula: 'CO2PRB', sede: 'barcelona', estado: 'B' });
  await consulta(`INSERT INTO sede_asignacion (sede, matricula, turno, driver_uuid, desde, rol)
                  VALUES ('barcelona', 'CO1PRB', 'dia', 'U-COCHE-1', $1, 'fijo'), ('barcelona', 'CO2PRB', 'noche', 'U-COCHE-2', $1, 'fijo')`, [mas(hoy, -30)]);
  return { hoy, vehiculoId: v.id, usuarioId: (await fabrica.usuario()).id };
}
const coche = (t, m) => t.coches.find(c => c.matricula === m);

test('se pone en taller desde el planificador: se ve, avisa, dice a dónde moverle y no toca su plaza', () => conBase(async h => {
  const { hoy, vehiculoId, usuarioId } = await montar(h);
  const t0 = await bcn.tablero({ fecha: hoy });
  assert.deepEqual([coche(t0, 'CO1PRB').parado, coche(t0, 'CO1PRB').turnos.dia], [null, 'trabaja'], '«Baja» en Barcelona es trabajando');

  const r = await bcn.estadoCoche({ matricula: 'co1 prb', estado: 'X', fecha: hoy }, usuarioId);
  assert.equal(r.cambio, true);
  const c = coche(r.tablero, 'CO1PRB');
  assert.deepEqual([c.parado, c.turnos], [{ estado: 'X', etiqueta: 'En taller', desde: hoy, hasta: null }, { dia: 'parado', noche: 'parado' }]);
  assert.equal(c.plazas.fijoDia.uuid, 'U-COCHE-1', 'su conductor conserva la plaza');
  assert.deepEqual([r.tablero.resumen.parados - t0.resumen.parados, r.tablero.resumen.turnos - t0.resumen.turnos], [1, -2]);
  const a = r.tablero.cambios.find(x => x.uuid === 'U-COCHE-1');
  assert.deepEqual([a.motivo, a.matricula, a.turno, a.rol, a.por.etiqueta], ['coche', 'CO1PRB', 'dia', 'fijo', 'En taller']);
  // Con la plaza de día libre y en Vehículos: el CO2. El suyo no, ni el CO3, que no está en Vehículos.
  assert.ok(a.libres.includes('CO2PRB') && !a.libres.includes('CO1PRB') && !a.libres.includes('CO3PRB'));

  // Ayer trabajaba, y queda en el historial de Vehículos.
  assert.equal(coche(await bcn.tablero({ fecha: mas(hoy, -1) }), 'CO1PRB').turnos.dia, 'trabaja');
  const hist = (await h.consulta(`SELECT estado_codigo, to_char(desde, 'YYYY-MM-DD') AS desde, hasta FROM vehiculo_estado_hist WHERE vehiculo_id = $1 ORDER BY desde`, [vehiculoId])).rows;
  assert.deepEqual(hist.map(x => x.estado_codigo), ['B', 'X']);

  // Se le mueve al CO2 de día: ya no hay aviso suyo.
  const m = await bcn.asignar({ matricula: 'CO2PRB', turno: 'dia', rol: 'fijo', uuid: 'U-COCHE-1', desde: hoy }, usuarioId);
  assert.equal(m.tablero.cambios.some(x => x.uuid === 'U-COCHE-1'), false);

  // De nuevo operativo: vuelve a «Baja», como viven allí, y no sale en el cuadrante de Madrid.
  const o = await bcn.estadoCoche({ matricula: 'CO1PRB', estado: 'operativo', fecha: hoy }, usuarioId);
  assert.equal(coche(o.tablero, 'CO1PRB').parado, null);
  assert.equal((await h.consulta('SELECT estado_operativo FROM vehiculo WHERE id = $1', [vehiculoId])).rows[0].estado_operativo, 'B');
  assert.equal((await bcn.estadoCoche({ matricula: 'CO1PRB', estado: 'operativo', fecha: hoy }, usuarioId)).cambio, false);
}));

test('avisa con 7 días: lo que empieza después, con su primer día; y nada de un día pasado', () => conBase(async h => {
  const { hoy, vehiculoId } = await montar(h);
  // El CO1 entra en taller dentro de 3 días (solo uno) y el contrato del Dos acaba dentro de 2.
  await h.consulta(`UPDATE vehiculo_estado_hist SET hasta = $2 WHERE vehiculo_id = $1`, [vehiculoId, mas(hoy, 2)]);
  await h.consulta(`INSERT INTO vehiculo_estado_hist (vehiculo_id, estado_codigo, desde, hasta) VALUES ($1, 'X', $2, $2)`, [vehiculoId, mas(hoy, 3)]);
  const id = Number((await h.consulta(`INSERT INTO conductor (nombre, sede) VALUES ('Dos Coche Prueba', 'barcelona') RETURNING id`)).rows[0].id);
  await h.consulta(`INSERT INTO sede_conductor_bolt (driver_uuid, sede, conductor_id, origen) VALUES ('U-COCHE-2', 'barcelona', $1, 'manual')`, [id]);
  await h.consulta(`INSERT INTO sede_contrato (sede, conductor_id, tipo, alta, baja, causa_baja, origen) VALUES ('barcelona', $1, 'propia', '2026-10-01', $2, 'voluntaria', 'manual')`, [id, mas(hoy, 2)]);
  const suyos = l => l.filter(a => /^U-COCHE/.test(a.uuid)).map(a => [a.motivo, a.uuid, a.fecha, a.dias]);

  const t = await bcn.tablero({ fecha: hoy });
  assert.deepEqual(suyos(t.cambios), []);
  assert.deepEqual(suyos(t.cambiosProximos).sort(), [['baja', 'U-COCHE-2', mas(hoy, 3), 5], ['coche', 'U-COCHE-1', mas(hoy, 3), 1]]);
  // Ese día ya es de hoy, y no se repite abajo.
  const d = await bcn.tablero({ fecha: mas(hoy, 3) });
  assert.deepEqual(suyos(d.cambios).map(a => a.slice(0, 2)).sort(), [['baja', 'U-COCHE-2'], ['coche', 'U-COCHE-1']]);
  assert.deepEqual(suyos(d.cambiosProximos), []);
  assert.deepEqual((await bcn.tablero({ fecha: mas(hoy, -1) })).cambiosProximos, []);
}));

test('lo que no se puede: otra situación, un coche de Madrid o uno que no está en Vehículos', () => conBase(async h => {
  const { hoy, usuarioId } = await montar(h);
  const mad = await h.fabrica.vehiculo();
  const pon = (matricula, estado) => bcn.estadoCoche({ matricula, estado, fecha: hoy }, usuarioId);
  for (const e of ['O', 'R', 'T', 'B', '', 'zz']) await assert.rejects(pon('CO1PRB', e), /Elige una situación/, e);
  await assert.rejects(pon(mad.matricula, 'X'), /no está en Vehículos como coche de Barcelona/);
  await assert.rejects(pon('CO3PRB', 'X'), /no está en Vehículos como coche de Barcelona/);
  assert.equal((await h.consulta('SELECT estado_operativo FROM vehiculo WHERE id = $1', [mad.id])).rows[0].estado_operativo, 'O');
}));

test('los dos Excel de Barcelona se hacen con coches parados y gente fuera', () => conBase(async h => {
  const { hoy, usuarioId } = await montar(h);
  await bcn.estadoCoche({ matricula: 'CO1PRB', estado: 'S', fecha: hoy }, usuarioId);
  const id = Number((await h.consulta(`INSERT INTO conductor (nombre, sede) VALUES ('Dos Coche Prueba', 'barcelona') RETURNING id`)).rows[0].id);
  await h.consulta(`INSERT INTO sede_conductor_bolt (driver_uuid, sede, conductor_id, origen) VALUES ('U-COCHE-2', 'barcelona', $1, 'manual')`, [id]);
  await h.consulta(`INSERT INTO conductor_estado_hist (conductor_id, estado, desde) VALUES ($1, 'vacaciones', $2)`, [id, mas(hoy, -3)]);
  for (const hacer of [() => bcn.planificadorExcel({ fecha: hoy }), () => bcn.reporteExcel({ desde: mas(hoy, -2), hasta: hoy }), () => bcn.reporteSemanalExcel({ dia: hoy })]) {
    const x = await hacer();
    assert.ok(x && (x.buffer || x.length || Object.keys(x).length), 'sale un fichero');
  }
}));
