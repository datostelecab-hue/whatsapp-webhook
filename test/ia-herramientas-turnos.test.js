// ============================================================
// LA IA · TURNOS — turnos_de_persona y cuadrante_del_dia (MCP, etapa 1)
// ============================================================
// Las dos herramientas del cuadrante, llamadas como las llama el núcleo: con un
// `quien` (la persona que conectó su programa) y los argumentos ya validados,
// dentro del contexto de solo lectura. Lo que se prueba es lo que la oficina
// tiene que poder creerse: cada día de una persona dice lo mismo que el
// planificador (trabaja, libra, de vacaciones, relevada, sin plaza; el día de un
// evento, con la ausencia al lado), el cuadrante de un día dice quién lleva cada
// coche o por qué no sale, Madrid y Barcelona por sus propios planificadores, y
// lo que no tiene que salir hacia un programa de fuera no sale: teléfonos, para
// quién es una plaza reservada, el texto libre de una ausencia o de un relevo,
// las cuentas de BOLT.
//
// Además, ninguna escribe: se ejecutan con `soloLectura` (la guarda de
// services/db) y con un espía que apunta cualquier INSERT/UPDATE/DELETE o
// transacción que se cuele.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

const db = require('../services/db');
const contexto = require('../services/contexto');
const permisos = require('../services/permisos');
const familia = require('../modules/IA/herramientas/turnos');

const herramienta = nombre => familia.find(h => h.nombre === nombre);

// ── Fechas: la semana que viene, de lunes a domingo ──────────────────────────
const hoyMadrid = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date());
function sumar(iso, n) {
  const [a, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d + n)).toISOString().slice(0, 10);
}
const isodow = iso => ((new Date(iso + 'T12:00:00Z').getUTCDay() + 6) % 7) + 1;
const lunesQueViene = () => sumar(hoyMadrid(), 8 - isodow(hoyMadrid()));
const ddmmaaaa = iso => iso.split('-').reverse().join('/');

// ── Quién pregunta y cómo se ejecuta ─────────────────────────────────────────

/** Un `quien` como el del núcleo: con sus llaves, la misma lógica que controlAcceso. */
function quienCon(u, claves = [], { accesoTotal = false } = {}) {
  return {
    usuarioId: u.id, nombre: u.nombre, rol: 'oficina', accesoTotal,
    puede: (path, metodo = 'GET') => {
      if (accesoTotal) return true;
      const k = permisos.claveDeRuta(path, metodo);
      return !k || claves.includes(k);
    },
  };
}

const ESCRIBE = /\b(INSERT\s+INTO|UPDATE\s+[\w."]+\s+SET|DELETE\s+FROM|MERGE\s+INTO|TRUNCATE|nextval\s*\()/i;

/**
 * Ejecuta una herramienta como el núcleo: solo si quien pregunta tiene la llave
 * de su ruta, dentro de `soloLectura`, y con un espía en services/db que apunta
 * cualquier escritura o transacción (por si la guarda aún no existe).
 */
async function ejecutar(nombre, args, quien) {
  const h = herramienta(nombre);
  assert.ok(quien.puede(h.ruta[1], h.ruta[0]), `quien pregunta tiene la llave de ${nombre}`);
  const escrituras = [];
  const consulta0 = db.consulta;
  const transaccion0 = db.transaccion;
  db.consulta = (sql, p) => {
    if (ESCRIBE.test(String(sql))) escrituras.push(String(sql).trim().slice(0, 80));
    return consulta0(sql, p);
  };
  db.transaccion = fn => { escrituras.push('transaccion()'); return transaccion0(fn); };
  try {
    return await contexto.correr({ usuarioId: quien.usuarioId, origen: 'ia · prueba', soloLectura: true },
      () => h.ejecutar(args, quien));
  } finally {
    db.consulta = consulta0;
    db.transaccion = transaccion0;
    assert.deepEqual(escrituras, [], `${nombre} no escribe nada`);
  }
}

/** Un error para la IA (fallo de apoyo.js), con ese texto. */
const paraLaIA = re => e => e.paraLaIA === true && re.test(e.message);

/** Lo que no puede salir hacia la IA, en ningún sitio de la respuesta. */
function nadaDe(r, prohibidos) {
  const txt = JSON.stringify(r);
  for (const p of prohibidos) assert.ok(!txt.includes(p), `no sale «${p}»`);
}

// ── El cuadrante de Madrid, inventado ────────────────────────────────────────
//
//   Cuadrante 1 · Getafe Prueba Turnos
//     TUR1PRB  descansa L M (el común)  fijo día Ana · fijo noche Bea · CT1 día Carla (L M)
//     TUR4PRB  EN TALLER, sin nadie
//   Cuadrante 2 · Alcobendas Prueba Turnos
//     TUR2PRB  fijo día y fijo noche Dani (TodoTurno)
//     TUR3PRB  fijo día Eva (de vacaciones X-V) · noche vacía, reservada para «Futura»
//
//   El jueves, un relevo aparta a Bea de la noche del TUR1PRB (entra Carla).
//   El viernes es día de evento: la ausencia de Eva no la quita.
//   Gil no tiene plaza; Pruebas es la ficha de pruebas (db/281).
async function montarMadrid({ consulta, fabrica }) {
  const L = lunesQueViene();
  const desde = sumar(L, -14);
  const una = async (sql, p) => (await consulta(sql, p)).rows[0];
  const zona = async nombre => (await una(`INSERT INTO base_zona (nombre, lat, lng) VALUES ($1, 40.3, -3.7) RETURNING id`, [nombre])).id;
  const cuadrante = async z => (await una(`INSERT INTO cuadrante (nombre, base_zona_id) VALUES ('Cuadrante de prueba', $1) RETURNING id`, [z])).id;
  const c1 = await cuadrante(await zona('Getafe Prueba Turnos'));
  const c2 = await cuadrante(await zona('Alcobendas Prueba Turnos'));

  async function coche(matricula, cu, estado = 'O') {
    const v = await fabrica.vehiculo({ matricula, estado });
    await consulta('UPDATE vehiculo SET cuadrante_id = $2 WHERE id = $1', [v.id, cu]);
    const plaza = {};
    for (const slot of [0, 1, 2, 3]) {
      plaza[slot] = (await una('INSERT INTO plaza (vehiculo_id, slot) VALUES ($1, $2) RETURNING id', [v.id, slot])).id;
    }
    return { id: v.id, matricula, plaza };
  }
  const A = await coche('TUR1PRB', c1);
  const B = await coche('TUR2PRB', c2);
  const C = await coche('TUR3PRB', c2);
  await coche('TUR4PRB', c1, 'X');

  const persona = async (nombre, apellidos = 'Turnos Prueba') => (await fabrica.conductor({ nombre, apellidos })).id;
  const ana = await persona('Ana');
  const bea = await persona('Bea');
  const carla = await persona('Carla');
  const dani = await persona('Dani');
  const eva = await persona('Eva');
  const gil = await persona('Gil');
  const futura = await persona('Futura', 'Reservada Secreta');
  const deMentira = await persona('Ficha', 'De Pruebas');
  await consulta('UPDATE conductor SET es_prueba = TRUE WHERE id = $1', [deMentira]);
  // Un teléfono que salidasPorCoche trae y que no tiene que salir.
  await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal, vigente_desde)
                  VALUES ($1, '+34600987123', 'manual', TRUE, '2026-01-01')`, [ana]);

  async function poner(plazaId, conductorId, dias = null) {
    const a = await una('INSERT INTO asignacion (plaza_id, conductor_id, desde) VALUES ($1, $2, $3) RETURNING id', [plazaId, conductorId, desde]);
    for (const d of dias || []) await consulta('INSERT INTO asignacion_dia (asignacion_id, dia_semana) VALUES ($1, $2)', [a.id, d]);
  }
  await poner(A.plaza[0], ana);
  await poner(A.plaza[1], bea);
  await poner(A.plaza[2], carla, [1, 2]);          // CT1 de día, lunes y martes
  await poner(B.plaza[0], dani);
  await poner(B.plaza[1], dani);
  await poner(C.plaza[0], eva);
  const d = await una('INSERT INTO vehiculo_descanso (vehiculo_id, desde) VALUES ($1, $2) RETURNING id', [A.id, desde]);
  for (const x of [1, 2]) await consulta('INSERT INTO vehiculo_descanso_dia (descanso_id, dia_semana) VALUES ($1, $2)', [d.id, x]);

  await consulta(`INSERT INTO conductor_estado_hist (conductor_id, estado, desde, hasta, motivo)
                  VALUES ($1, 'vacaciones', $2, $3, 'Texto libre de salud de prueba')`, [eva, sumar(L, 2), sumar(L, 4)]);
  await consulta(`INSERT INTO plan_relevo (dia, turno_id, vehiculo_id, conductor_sale, conductor_entra, motivo_codigo, motivo)
                  VALUES ($1, 2, $2, $3, $4, 'otro', 'Motivo de relevo de prueba')`, [sumar(L, 3), A.id, bea, carla]);
  await consulta(`INSERT INTO evento_operativo (nombre, desde, hasta) VALUES ('Evento de prueba turnos', $1, $1)`, [sumar(L, 4)]);
  await consulta('INSERT INTO plaza_reserva (plaza_id, conductor_id, nota) VALUES ($1, $2, $3)',
    [C.plaza[1], futura, 'Nota de la reserva de prueba']);

  return { L, ids: { ana, bea, carla, dani, eva, gil, futura, deMentira } };
}

const NO_SALE_NUNCA = ['600987123', 'Futura', 'Reservada Secreta', 'Nota de la reserva', 'Texto libre de salud', 'Motivo de relevo'];

// ── Lo común ────────────────────────────────────────────────────────────────

test('las dos piden la llave del planificador para MIRAR, y en el catálogo están bien formadas', () => {
  for (const nombre of ['turnos_de_persona', 'cuadrante_del_dia']) {
    const h = herramienta(nombre);
    assert.ok(h, `existe ${nombre}`);
    assert.equal(permisos.claveDeRuta(h.ruta[1], h.ruta[0]), '/planificador', `${nombre}: la llave de mirar, no la de editar`);
    assert.equal(h.entrada.additionalProperties, false);
    assert.ok(h.descripcion.length > 200 && /PLAN/.test(h.descripcion), 'la descripción dice que es el plan');
  }
  assert.equal(herramienta('turnos_de_persona').coste, 'bajo', 'una persona');
  assert.equal(herramienta('cuadrante_del_dia').coste, 'alto', 'la flota entera de un día');
  const nombres = require('../modules/IA/herramientas').todas().map(h => h.nombre);
  assert.ok(nombres.includes('turnos_de_persona') && nombres.includes('cuadrante_del_dia'), 'el catálogo las carga');
  // Sin la llave, el núcleo no la deja usar; con acceso total, sí.
  const sinLlave = quienCon({ id: 1, nombre: 'Sin' }, ['/vacaciones']);
  assert.equal(sinLlave.puede(...herramienta('cuadrante_del_dia').ruta.slice().reverse()), false);
  assert.equal(quienCon({ id: 1 }, [], { accesoTotal: true }).puede('/planificador-v2/api/tablero'), true);
});

// ── turnos_de_persona (Madrid) ──────────────────────────────────────────────

test('turnos_de_persona: trabaja, libra, CT por sus días, TodoTurno, de vacaciones, relevada y sin plaza', () => conBase(async h => {
  const { L, ids } = await montarMadrid(h);
  const u = await h.fabrica.usuario();
  const quien = quienCon(u, ['/planificador']);
  const semana = id => ejecutar('turnos_de_persona', { conductor_id: id, desde: L, hasta: sumar(L, 6) }, quien);
  const estados = r => r.dias.map(x => x.estado);

  const ana = await semana(ids.ana);
  assert.deepEqual(ana.conductor, { id: ids.ana, nombre: 'Ana Turnos Prueba', sede: 'madrid' });
  assert.equal(ana.desde, L);
  assert.equal(ana.hasta, sumar(L, 6));
  assert.deepEqual(estados(ana), ['libra', 'libra', 'trabaja', 'trabaja', 'trabaja', 'trabaja', 'trabaja'], 'el coche descansa L M');
  assert.deepEqual(ana.dias[0], { fecha: L, dia_semana: 'Lunes', estado: 'libra' }, 'un día que libra no lleva más');
  assert.deepEqual(ana.dias[2].turnos, [{ turno: 'dia', horario: '05:00–17:00', matricula: 'TUR1PRB', plaza: 'Fijo',
    cuadrante: 1, zona: 'Getafe Prueba Turnos', sede: 'madrid' }]);
  assert.deepEqual(ana.resumen, { trabaja: 5, relevado: 0, ausente: 0, libra: 2, sin_plaza: 0 });

  const carla = await semana(ids.carla);
  assert.deepEqual(estados(carla), ['trabaja', 'trabaja', 'libra', 'libra', 'libra', 'libra', 'libra'], 'el CT, solo sus días');
  assert.equal(carla.dias[0].turnos[0].plaza, 'CT1');

  const dani = await semana(ids.dani);
  assert.ok(dani.dias.every(x => x.todo_turno === true && x.turnos.length === 2), 'día y noche del mismo coche');
  assert.equal(dani.dias[0].turnos[1].horario, '17:00–05:00 del día siguiente');
  assert.equal(dani.dias[0].turnos[0].cuadrante, 2);

  const eva = await semana(ids.eva);
  assert.deepEqual(estados(eva), ['trabaja', 'trabaja', 'ausente', 'ausente', 'trabaja', 'trabaja', 'trabaja']);
  assert.deepEqual(eva.dias[2].ausencia, { situacion: 'Vacaciones', desde: sumar(L, 2), hasta: sumar(L, 4) },
    'la situación del planificador, con sus fechas');
  assert.equal(eva.dias[4].evento, 'Evento de prueba turnos', 'el viernes es día de evento…');
  assert.equal(eva.dias[4].ausencia.situacion, 'Vacaciones', '…y sale trabajando, con su ausencia al lado');
  assert.deepEqual(eva.eventos, [{ nombre: 'Evento de prueba turnos', desde: sumar(L, 4), hasta: sumar(L, 4) }]);
  assert.ok(eva.avisos.some(a => /evento/.test(a)));

  const bea = await semana(ids.bea);
  assert.deepEqual(estados(bea), ['libra', 'libra', 'trabaja', 'relevado', 'trabaja', 'trabaja', 'trabaja']);
  assert.deepEqual(bea.dias[3].relevado, [{ turno: 'noche', matricula: 'TUR1PRB', lo_lleva: 'Carla Turnos Prueba' }]);

  const gil = await semana(ids.gil);
  assert.deepEqual(estados(gil), Array(7).fill('sin_plaza'));
  assert.deepEqual(gil.avisos.length, 1, 'solo el del evento: una ficha de Madrid no lleva el aviso de Barcelona');

  nadaDe([ana, carla, dani, eva, bea, gil], NO_SALE_NUNCA);
}));

test('turnos_de_persona: fechas por omisión (hoy operativo + 7), el tope de 31 días, fechas imposibles y fichas que no valen', () => conBase(async h => {
  const { L, ids } = await montarMadrid(h);
  const quien = quienCon(await h.fabrica.usuario(), [], { accesoTotal: true });
  const hoy = familia._diaOperativo();

  const r = await ejecutar('turnos_de_persona', { conductor_id: ids.ana }, quien);
  assert.equal(r.desde, hoy, 'hoy, el día operativo');
  assert.equal(r.hasta, sumar(hoy, 7), 'una semana: ocho días');
  assert.equal(r.dias.length, 8);

  const soloHasta = await ejecutar('turnos_de_persona', { conductor_id: ids.ana, hasta: sumar(hoy, -3) }, quien);
  assert.deepEqual([soloHasta.desde, soloHasta.hasta], [sumar(hoy, -10), sumar(hoy, -3)], 'la semana que acaba ese día');

  const mes = await ejecutar('turnos_de_persona', { conductor_id: ids.ana, desde: L, hasta: sumar(L, 30) }, quien);
  assert.equal(mes.dias.length, 31, 'un mes, el tope, cabe');
  await assert.rejects(ejecutar('turnos_de_persona', { conductor_id: ids.ana, desde: L, hasta: sumar(L, 31) }, quien),
    paraLaIA(/32 días: como mucho 31/));
  await assert.rejects(ejecutar('turnos_de_persona', { conductor_id: ids.ana, desde: '2026-02-30' }, quien),
    paraLaIA(/«desde».*que exista/));
  await assert.rejects(ejecutar('turnos_de_persona', { conductor_id: ids.ana, desde: L, hasta: sumar(L, -1) }, quien),
    paraLaIA(/no puede ser anterior/));
  await assert.rejects(ejecutar('turnos_de_persona', { conductor_id: 987654321 }, quien),
    paraLaIA(/No hay ninguna ficha de conductor con el id 987654321/));
  await assert.rejects(ejecutar('turnos_de_persona', { conductor_id: ids.deMentira }, quien),
    paraLaIA(/No hay ninguna ficha/), 'la ficha de pruebas no es gente del cuadrante');
  // Las puertas nuevas de los módulos tienen su propia red: nada de rangos al revés ni de años.
  const tablero = require('../modules/Planificacion/tablero.service');
  const barcelona = require('../modules/Barcelona/barcelona.service');
  await assert.rejects(tablero.turnosDe({ conductorId: ids.ana, desde: L, hasta: sumar(L, -1) }), /fechas AAAA-MM-DD/);
  await assert.rejects(tablero.turnosDe({ conductorId: ids.ana, desde: L, hasta: sumar(L, 400) }), /como mucho un año/);
  await assert.rejects(barcelona.turnosDe({ conductorId: ids.ana, desde: 'ayer', hasta: L }), /fechas AAAA-MM-DD/);
  assert.equal(await barcelona.turnosDe({ conductorId: ids.ana, desde: L, hasta: L }), null, 'sin cuentas de Barcelona, nada');
  const centinela = (await h.consulta('SELECT id FROM conductor WHERE es_centinela LIMIT 1')).rows[0];
  if (centinela) {
    await assert.rejects(ejecutar('turnos_de_persona', { conductor_id: Number(centinela.id) }, quien),
      paraLaIA(/No hay ninguna ficha/), 'ni el centinela «(sin mapear)»');
  }
}));

// ── cuadrante_del_dia (Madrid) ──────────────────────────────────────────────

test('cuadrante_del_dia: coche a coche y por turno, quién lo lleva o por qué no sale, con su resumen', () => conBase(async h => {
  const { L, ids } = await montarMadrid(h);
  const quien = quienCon(await h.fabrica.usuario(), ['/planificador']);
  const r = await ejecutar('cuadrante_del_dia', { dia: L }, quien);

  assert.equal(r.sede, 'madrid');
  assert.equal(r.dia, L);
  assert.equal(r.evento, undefined, 'el lunes no es día de evento');
  assert.deepEqual(r.turnos.map(t => [t.turno, t.etiqueta, t.horario]),
    [['dia', 'Día', '05:00–17:00'], ['noche', 'Noche', '17:00–05:00 del día siguiente']]);
  const [dia, noche] = r.turnos;
  const de = (t, mat) => t.coches.find(c => c.matricula === mat);

  assert.equal(dia.coches_operativos, 3, 'el del taller no cuenta');
  assert.equal(dia.salen, 3);
  assert.ok(!dia.coches.some(c => c.matricula === 'TUR4PRB'), 'por omisión, solo los operativos');
  assert.deepEqual(de(dia, 'TUR1PRB'), { matricula: 'TUR1PRB', zona: 'Getafe Prueba Turnos', cuadrante: 1, grupo: 'sale',
    conductor: 'Carla Turnos Prueba', conductor_id: ids.carla, plaza: 'CT1' }, 'libra el fijo y lo coge el CT');
  assert.deepEqual(de(dia, 'TUR2PRB'), { matricula: 'TUR2PRB', zona: 'Alcobendas Prueba Turnos', cuadrante: 2, grupo: 'sale',
    conductor: 'Dani Turnos Prueba', conductor_id: ids.dani, plaza: 'Fijo', todo_turno: true });
  assert.equal(de(dia, 'TUR3PRB').conductor_id, ids.eva);

  assert.equal(noche.salen, 1);
  assert.equal(noche.resumen.sin_nadie, 2);
  assert.deepEqual(de(noche, 'TUR1PRB'), { matricula: 'TUR1PRB', zona: 'Getafe Prueba Turnos', cuadrante: 1, grupo: 'sin_nadie',
    motivo: 'El coche descansa hoy (L M) y no tiene correturnos', descanso: 'L M' });
  assert.deepEqual(de(noche, 'TUR3PRB'), { matricula: 'TUR3PRB', zona: 'Alcobendas Prueba Turnos', cuadrante: 2, grupo: 'sin_nadie',
    motivo: 'Plaza sin asignar', plaza_reservada: true }, 'reservada, sin decir para quién');
  assert.equal(r.grupos.vacaciones, 'Planificado pero de VACACIONES');
  assert.deepEqual(r.filtros, {});

  // El miércoles Eva está de vacaciones: planificada pero ausente, con la vuelta.
  const x = await ejecutar('cuadrante_del_dia', { dia: sumar(L, 2), turno: 'dia', cuadrante: 2 }, quien);
  const tur3 = de(x.turnos[0], 'TUR3PRB');
  assert.equal(tur3.grupo, 'vacaciones');
  assert.equal(tur3.conductor, 'Eva Turnos Prueba');
  assert.equal(tur3.motivo, `Vacaciones · vuelve el ${ddmmaaaa(sumar(L, 4))}`);
  assert.equal(x.turnos[0].resumen.vacaciones, 1);

  // El jueves relevan a Bea de la noche: le tocaba y no sale.
  const j = await ejecutar('cuadrante_del_dia', { dia: sumar(L, 3), turno: 'noche', zona: 'Getafe Prueba Turnos' }, quien);
  assert.deepEqual(j.turnos[0].coches.map(c => [c.matricula, c.grupo, c.conductor, c.motivo]),
    [['TUR1PRB', 'ausente', 'Bea Turnos Prueba', 'No cubre']]);

  // El viernes es día de evento: se avisa, y Eva sale aunque esté de vacaciones.
  const v = await ejecutar('cuadrante_del_dia', { dia: sumar(L, 4), turno: 'dia' }, quien);
  assert.equal(v.evento.nombre, 'Evento de prueba turnos');
  assert.match(v.evento.aviso, /las ausencias no quitan a nadie/);
  assert.equal(de(v.turnos[0], 'TUR3PRB').grupo, 'sale');

  nadaDe([r, x, j, v], NO_SALE_NUNCA);
  nadaDe([r], ['telefono', 'vehiculoId', '"otros"', '"reserva"']);
}));

test('cuadrante_del_dia: filtros por zona (sin tildes ni mayúsculas), turno, cuadrante y solo los que no salen; lo que no existe, se dice', () => conBase(async h => {
  const { L } = await montarMadrid(h);
  const quien = quienCon(await h.fabrica.usuario(), ['/planificador']);
  const matriculas = t => t.coches.map(c => c.matricula).sort();

  const getafe = await ejecutar('cuadrante_del_dia', { dia: L, zona: 'getafe prueba turnos' }, quien);
  assert.deepEqual(getafe.turnos.map(matriculas), [['TUR1PRB'], ['TUR1PRB']]);
  assert.deepEqual(getafe.filtros, { zona: 'getafe prueba turnos' });

  const conTaller = await ejecutar('cuadrante_del_dia', { dia: L, zona: 'Getafe Prueba Turnos', incluir_no_operativos: true }, quien);
  const taller = conTaller.turnos[0].coches.find(c => c.matricula === 'TUR4PRB');
  assert.equal(taller.estado_coche, 'En taller');
  assert.equal(taller.motivo, 'Coche no operativo: En taller');
  assert.equal(conTaller.turnos[0].coches_operativos, 1, 'el resumen cuenta los operativos');

  const noche = await ejecutar('cuadrante_del_dia', { dia: L, turno: 'noche' }, quien);
  assert.deepEqual(noche.turnos.map(t => t.turno), ['noche']);

  const dos = await ejecutar('cuadrante_del_dia', { dia: L, cuadrante: 2 }, quien);
  assert.deepEqual(dos.turnos.map(matriculas), [['TUR2PRB', 'TUR3PRB'], ['TUR2PRB', 'TUR3PRB']]);

  const noSalen = await ejecutar('cuadrante_del_dia', { dia: L, solo_no_salen: true }, quien);
  assert.deepEqual(noSalen.turnos.map(matriculas), [[], ['TUR1PRB', 'TUR3PRB']]);
  assert.equal(noSalen.turnos[0].salen, 3, 'el resumen sigue siendo el de todos');

  await assert.rejects(ejecutar('cuadrante_del_dia', { dia: L, zona: 'Marte' }, quien),
    paraLaIA(/No hay ninguna zona «Marte» en el cuadrante de Madrid\. Las que hay: Alcobendas Prueba Turnos, Getafe Prueba Turnos/));
  await assert.rejects(ejecutar('cuadrante_del_dia', { dia: L, cuadrante: 9 }, quien),
    paraLaIA(/No hay ningún cuadrante con el número 9\. Los que tienen coches: 1, 2/));
  await assert.rejects(ejecutar('cuadrante_del_dia', { dia: '2026-13-01' }, quien), paraLaIA(/«dia».*que exista/));
  await assert.rejects(ejecutar('cuadrante_del_dia', { dia: sumar(hoyMadrid(), 400) }, quien), paraLaIA(/un año/));

  // Sin día, hoy operativo.
  const hoy = await ejecutar('cuadrante_del_dia', {}, quien);
  assert.equal(hoy.dia, familia._diaOperativo());
}));

test('cuadrante_del_dia: la flota entera cabe por debajo del tope del núcleo y lo que no cabe sale «recortada»', () => conBase(async h => {
  const { consulta } = h;
  const L = lunesQueViene();
  const N = familia._MAX_COCHES_POR_TURNO + 5;
  const zona = (await consulta(`INSERT INTO base_zona (nombre, lat, lng) VALUES ('Zona Larga De Prueba Turnos', 40.3, -3.7) RETURNING id`)).rows[0].id;
  const cu = (await consulta(`INSERT INTO cuadrante (nombre, base_zona_id) VALUES ('Cuadrante de prueba', $1) RETURNING id`, [zona])).rows[0].id;
  await consulta(`INSERT INTO vehiculo (matricula, estado_operativo, marca_modelo, sede, cuadrante_id)
                  SELECT 'Z' || lpad(g::text, 3, '0') || 'PRB', 'O', 'Toyota Corolla', 'madrid', $2
                    FROM generate_series(1, $1::int) g`, [N, cu]);
  await consulta(`INSERT INTO plaza (vehiculo_id, slot)
                  SELECT v.id, s.slot FROM vehiculo v CROSS JOIN (VALUES (0::smallint), (1::smallint)) s(slot)
                   WHERE v.matricula ~ '^Z[0-9]{3}PRB$'`);
  // Una persona por plaza, con nombres más largos que los de verdad.
  await consulta(
    `WITH p AS (SELECT p.id, row_number() OVER (ORDER BY p.id) AS n
                  FROM plaza p JOIN vehiculo v ON v.id = p.vehiculo_id WHERE v.matricula ~ '^Z[0-9]{3}PRB$'),
          c AS (INSERT INTO conductor (nombre, apellidos)
                SELECT 'Persona De Prueba ' || n, 'Apellido Largo Otro Apellido' FROM p RETURNING id),
          cn AS (SELECT id, row_number() OVER (ORDER BY id) AS n FROM c)
     INSERT INTO asignacion (plaza_id, conductor_id, desde)
     SELECT p.id, cn.id, $1::date FROM p JOIN cn USING (n)`, [sumar(L, -14)]);

  const quien = quienCon(await h.fabrica.usuario(), ['/planificador']);
  const r = await ejecutar('cuadrante_del_dia', { dia: L }, quien);
  for (const t of r.turnos) {
    assert.equal(t.total, N);
    assert.equal(t.coches.length, familia._MAX_COCHES_POR_TURNO);
    assert.equal(t.recortada, true, 'dice que hay más, para que filtre');
    assert.equal(t.salen, N, 'el resumen es de todos');
  }
  const largo = JSON.stringify(r).length;
  assert.ok(largo < 40000, `la respuesta cabe en el tope del núcleo (${largo} caracteres)`);
}));

// ── Barcelona ───────────────────────────────────────────────────────────────
//
//   Zona Hospitalet Prueba Turnos · cuadrante 71, con una casilla de CT de día (Hugo)
//     TUB1PRB  fijo día Fede (libra el lunes) · fijo noche Gema
//   TUB2PRB    sin cuadrante y sin nadie
//
//   Fede tiene ficha de Barcelona; Hugo, de Madrid (pasó de una a otra, db/319);
//   Gema no tiene ficha. Y otra ficha de Barcelona sin cuenta de BOLT.
const BCN = 329430;   // la flota de Barcelona de la base de pruebas

async function montarBarcelona({ consulta, fabrica }) {
  const L = lunesQueViene();
  const desde = sumar(L, -14);
  const una = async (sql, p) => (await consulta(sql, p)).rows[0];
  const cuenta = (uuid, nombre, tel) => consulta(
    `INSERT INTO conductor_externo (sistema, externo_id, externo_nombre, estado_externo, externo_telefono, bolt_company_id)
     VALUES ('bolt', $1, $2, 'active', $3, $4)`, [uuid, nombre, tel, BCN]);
  await cuenta('U-TURNOS-FEDE', 'Fede Bcn Prueba', '+34600555111');
  await cuenta('U-TURNOS-GEMA', 'Gema Bcn Prueba', '+34600555222');
  await cuenta('U-TURNOS-HUGO', 'Hugo Bcn Prueba', '+34600555333');
  const fichaBcn = async nombre => Number((await una(
    `INSERT INTO conductor (nombre, nombre_bolt, sede) VALUES ($1, $1, 'barcelona') RETURNING id`, [nombre])).id);
  const fede = await fichaBcn('Fede Bcn Prueba');
  const sinCuenta = await fichaBcn('Sin Cuenta Bcn Prueba');
  const hugo = (await fabrica.conductor({ nombre: 'Hugo', apellidos: 'De Madrid A Barcelona' })).id;
  await consulta(`INSERT INTO sede_conductor_bolt (driver_uuid, sede, conductor_id, origen)
                  VALUES ('U-TURNOS-FEDE', 'barcelona', $1, 'manual'), ('U-TURNOS-HUGO', 'barcelona', $2, 'manual')`, [fede, hugo]);

  for (const [uuid, mat] of [['V-TURNOS-1', 'TUB1PRB'], ['V-TURNOS-2', 'TUB2PRB']]) {
    await consulta(`INSERT INTO sede_bolt_vehiculo (uuid, sede, company_id, matricula, modelo, estado_bolt)
                    VALUES ($1, 'barcelona', $2, $3, 'Toyota Corolla', 'active')`, [uuid, BCN, mat]);
  }
  const zona = (await una(`INSERT INTO sede_zona (sede, nombre) VALUES ('barcelona', 'Hospitalet Prueba Turnos') RETURNING id`)).id;
  const q = (await una(`INSERT INTO sede_cuadrante (sede, numero, zona_id) VALUES ('barcelona', 71, $1) RETURNING id`, [zona])).id;
  await consulta(`INSERT INTO sede_coche_cuadrante (sede, matricula, cuadrante_id, desde) VALUES ('barcelona', 'TUB1PRB', $1, $2)`, [q, desde]);
  await consulta(`INSERT INTO sede_coche (sede, matricula, cuadrante_id) VALUES ('barcelona', 'TUB1PRB', $1)`, [q]);
  await consulta(`INSERT INTO sede_asignacion (sede, matricula, turno, driver_uuid, desde, rol)
                  VALUES ('barcelona', 'TUB1PRB', 'dia', 'U-TURNOS-FEDE', $1, 'fijo'),
                         ('barcelona', 'TUB1PRB', 'noche', 'U-TURNOS-GEMA', $1, 'fijo')`, [desde]);
  await consulta(`INSERT INTO sede_descanso (sede, matricula, turno, dias, desde) VALUES ('barcelona', 'TUB1PRB', 'dia', '{1}', $1)`, [desde]);
  await consulta(`INSERT INTO sede_cuadrante_ct (sede, cuadrante_id, jornada, driver_uuid, desde)
                  VALUES ('barcelona', $1, 'dia', 'U-TURNOS-HUGO', $2)`, [q, desde]);
  return { L, ids: { fede, hugo, sinCuenta } };
}

const NO_SALE_DE_BARCELONA = ['600555', 'U-TURNOS', 'V-TURNOS', 'promedio', 'telefono', 'uuid'];

test('cuadrante_del_dia en Barcelona: su planificador, en la misma forma; el CT de la casilla y quién no tiene ficha', () => conBase(async h => {
  const { L, ids } = await montarBarcelona(h);
  const quien = quienCon(await h.fabrica.usuario(), ['/planificador']);
  const r = await ejecutar('cuadrante_del_dia', { dia: L, sede: 'barcelona' }, quien);
  assert.equal(r.sede, 'barcelona');
  assert.match(r.aviso, /horario de cada turno no es fijo/);
  const [dia, noche] = r.turnos;
  assert.equal(dia.horario, undefined, 'en Barcelona el horario no es fijo');
  const de = (t, mat) => t.coches.find(c => c.matricula === mat);

  assert.deepEqual(de(dia, 'TUB1PRB'), { matricula: 'TUB1PRB', zona: 'Hospitalet Prueba Turnos', cuadrante: 71, grupo: 'sale',
    conductor: 'Hugo Bcn Prueba', conductor_id: ids.hugo, plaza: 'CT' }, 'libra Fede y lo coge la casilla de CT');
  assert.deepEqual(de(noche, 'TUB1PRB'), { matricula: 'TUB1PRB', zona: 'Hospitalet Prueba Turnos', cuadrante: 71, grupo: 'sale',
    conductor: 'Gema Bcn Prueba', plaza: 'Fijo' }, 'una cuenta sin ficha: sin conductor_id');
  assert.deepEqual(de(dia, 'TUB2PRB'), { matricula: 'TUB2PRB', zona: null, cuadrante: null, grupo: 'sin_nadie', motivo: 'Plaza sin fijo' });
  // La base de pruebas ya trae coches de Barcelona (de Vehículos, sin nadie): el resumen cuenta todos.
  assert.deepEqual([dia.resumen.sale, dia.resumen.libra], [1, 0]);
  assert.equal(dia.resumen.sin_nadie, dia.coches.filter(c => c.grupo === 'sin_nadie').length);

  const martes = await ejecutar('cuadrante_del_dia', { dia: sumar(L, 1), sede: 'barcelona', zona: 'HOSPITALET prueba turnos', turno: 'dia' }, quien);
  assert.deepEqual(martes.turnos[0].coches.map(c => [c.matricula, c.conductor_id, c.plaza]), [['TUB1PRB', ids.fede, 'Fijo']]);
  await assert.rejects(ejecutar('cuadrante_del_dia', { dia: L, sede: 'barcelona', zona: 'Getafe' }, quien),
    paraLaIA(/en el cuadrante de Barcelona\. Las que hay: Hospitalet Prueba Turnos/));

  nadaDe([r, martes], NO_SALE_DE_BARCELONA);
}));

test('turnos_de_persona en Barcelona: la ficha va a su planificador por sus cuentas; quien pasó de Madrid, también', () => conBase(async h => {
  const { L, ids } = await montarBarcelona(h);
  const quien = quienCon(await h.fabrica.usuario(), ['/planificador']);
  const semana = id => ejecutar('turnos_de_persona', { conductor_id: id, desde: L, hasta: sumar(L, 6) }, quien);

  const fede = await semana(ids.fede);
  assert.deepEqual(fede.conductor, { id: ids.fede, nombre: 'Fede Bcn Prueba', sede: 'barcelona' });
  assert.deepEqual(fede.dias.map(x => x.estado), ['libra', 'trabaja', 'trabaja', 'trabaja', 'trabaja', 'trabaja', 'trabaja']);
  assert.deepEqual(fede.dias[1].turnos, [{ turno: 'dia', matricula: 'TUB1PRB', plaza: 'Fijo', cuadrante: 71,
    zona: 'Hospitalet Prueba Turnos', sede: 'barcelona' }], 'sin horario: allí no es fijo');
  assert.equal(fede.avisos, undefined, 'sus ausencias salen en su día: no hace falta avisar de nada');

  const hugo = await semana(ids.hugo);
  assert.equal(hugo.conductor.sede, 'madrid', 'su ficha sigue siendo de Madrid…');
  assert.deepEqual(hugo.dias.map(x => x.estado), ['trabaja', 'libra', 'libra', 'libra', 'libra', 'libra', 'libra'],
    '…y su plan es el de Barcelona: la casilla de CT coge el lunes, cuando libra Fede');
  assert.deepEqual(hugo.dias[0].turnos.map(t => [t.turno, t.matricula, t.plaza, t.sede]), [['dia', 'TUB1PRB', 'CT', 'barcelona']]);

  const sinCuenta = await semana(ids.sinCuenta);
  assert.ok(sinCuenta.dias.every(x => x.estado === 'sin_plaza'));
  assert.ok(sinCuenta.avisos.some(a => /sin ninguna cuenta de BOLT/.test(a)));

  nadaDe([fede, hugo, sinCuenta], NO_SALE_DE_BARCELONA);
}));
