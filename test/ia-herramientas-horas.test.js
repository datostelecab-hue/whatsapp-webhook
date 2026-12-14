// ============================================================
// LAS HERRAMIENTAS DE HORAS DE LA IA (MCP, etapa 1)
// ============================================================
// horas_del_mes da las horas de UNA persona de Madrid con la rejilla de la
// Bitácora y el promedio de la casa, sin una cuenta nueva y sin sacar nada de
// la lista blanca (ni teléfono, ni el texto de las J, ni quién las aprobó, ni la
// cuenta prestada, ni a los demás de la rejilla). horas_de_la_flota da el panel
// de Inicio por su caché, sin la gente de cada turno ni los km, y solo con la
// llave /inicio.
//
// Se llama a cada herramienta como la llamará el núcleo: dentro de un contexto
// en solo lectura, para que la guarda de services/db.js avise si alguna escribe
// algo que no debe.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fijarAhora } = require('./apoyo/reloj');

const contexto = require('../services/contexto');
const permisos = require('../services/permisos');
const bitacora = require('../modules/Operaciones/bitacora.service');
const inicio = require('../services/inicio');
const familia = require('../modules/IA/herramientas/horas');

const herramienta = nombre => familia.find(h => h.nombre === nombre);

/** Un «quien» inventado con la misma regla que el núcleo: la llave de la ruta, o acceso total. */
function quienCon(usuarioId, llaves = [], { accesoTotal = false, rol = 'oficina' } = {}) {
  return {
    usuarioId, nombre: 'Prueba', rol, accesoTotal,
    puede(path, metodo = 'GET') {
      if (accesoTotal) return true;
      const clave = permisos.claveDeRuta(path, metodo);
      return !clave || llaves.includes(clave);
    },
  };
}

const ejecutar = (nombre, args, quien) => contexto.correr(
  { usuarioId: quien.usuarioId, origen: 'ia · prueba', soloLectura: true },
  () => herramienta(nombre).ejecutar(args, quien));

/** Rechaza con un fallo que se le puede enseñar a la IA, y con ese texto. */
const falloParaLaIA = re => e => {
  assert.equal(e.paraLaIA, true, `tenía que ser un fallo para la IA: ${e.message}`);
  assert.match(e.message, re);
  return true;
};

// ── El catálogo ─────────────────────────────────────────────────────────────

test('la familia: las dos herramientas, con la llave de su pantalla y de coste alto', () => {
  assert.deepEqual(familia.map(h => h.nombre), ['horas_del_mes', 'horas_de_la_flota']);
  const llave = h => permisos.claveDeRuta(h.ruta[1], h.ruta[0]);
  assert.equal(llave(herramienta('horas_del_mes')), '/bitacora');
  assert.equal(llave(herramienta('horas_de_la_flota')), '/inicio');
  familia.forEach(h => {
    assert.equal(h.coste, 'alto', `${h.nombre} recorre la plantilla o la flota en frío`);
    assert.equal(h.entrada.additionalProperties, false);
    assert.match(h.descripcion, /Barcelona/, 'dice qué sede cubre');
  });
  assert.deepEqual(herramienta('horas_del_mes').entrada.required, ['conductor_id']);
  assert.deepEqual(Object.keys(herramienta('horas_de_la_flota').entrada.properties), []);
});

// ── horas_del_mes ───────────────────────────────────────────────────────────

test('horas_del_mes: un argumento malo es un fallo legible y no toca la base', async () => {
  const yo = quienCon(1, ['/bitacora']);
  // Fuera de conBase: si alguna de estas abriera la rejilla, la consulta
  // fallaría con un error que no es para la IA.
  await assert.rejects(ejecutar('horas_del_mes', { conductor_id: 5, mes: '2026-11', desde: '2026-11-01' }, yo), falloParaLaIA(/no los dos/));
  await assert.rejects(ejecutar('horas_del_mes', { conductor_id: 5, mes: '2026-13' }, yo), falloParaLaIA(/AAAA-MM/));
  await assert.rejects(ejecutar('horas_del_mes', { conductor_id: 5, desde: '2026-02-30', hasta: '2026-03-02' }, yo), falloParaLaIA(/que exista/));
  await assert.rejects(ejecutar('horas_del_mes', { conductor_id: 5, desde: '2026-11-10', hasta: '2026-11-01' }, yo), falloParaLaIA(/anterior/));
  await assert.rejects(ejecutar('horas_del_mes', { conductor_id: 5, desde: '2026-07-01', hasta: '2026-10-01' }, yo), falloParaLaIA(/como mucho 62/));
  await assert.rejects(ejecutar('horas_del_mes', { conductor_id: 5, hasta: '2026-11-31' }, yo), falloParaLaIA(/que exista/));
  await assert.rejects(ejecutar('horas_del_mes', {}, yo), falloParaLaIA(/conductor_id/));
});

/**
 * Una persona de Madrid con su plaza (el coche descansa el domingo) y un mes de
 * noviembre con un poco de todo; «hoy» es el 20/11/2026 a las 10:00. Y otra
 * persona, dueña de la cuenta que la primera llevó un día.
 */
async function prepararMes({ consulta, fabrica }) {
  // Lo cerrado ya está sellado, menos el 01 y el 02/06: esos se sellan al leer
  // la rejilla, y así esa sanación pasa también por la guarda de solo lectura.
  await consulta(
    `INSERT INTO bitacora_sello (dia_operativo, filas)
     SELECT g::date, 0 FROM generate_series('2026-06-03'::date, '2026-11-18'::date, interval '1 day') g
     ON CONFLICT DO NOTHING`);
  const ofi = await fabrica.usuario({ nombre: 'Aprobadora', apellidos: 'Reservada' });
  const a = await fabrica.conductor({ nombre: 'HORAS', alta: '2026-10-01' });
  const otro = await fabrica.conductor({ nombre: 'PRESTADOR', alta: '2026-10-01' });
  await consulta(
    `INSERT INTO conductor_externo (conductor_id, sistema, externo_id, externo_nombre, enlazado_at)
     VALUES ($1, 'bolt', 'prb-uuid-horas-a', 'Horas Prueba Bolt', now()), ($2, 'bolt', 'prb-uuid-prestada', 'Cuenta Ajena Bolt', now())`,
    [a.id, otro.id]);
  const cuenta = (await consulta(`SELECT id FROM conductor_externo WHERE externo_id = 'prb-uuid-prestada'`)).rows[0].id;
  await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal) VALUES ($1, '+34699000111', 'manual', TRUE)`, [a.id]);

  // Su plaza, desde el alta, en un coche que descansa el domingo.
  const v = await fabrica.vehiculo();
  const plaza = (await consulta('INSERT INTO plaza (vehiculo_id, slot) VALUES ($1, 0) RETURNING id', [v.id])).rows[0].id;
  await consulta(`INSERT INTO asignacion (plaza_id, conductor_id, desde) VALUES ($1, $2, '2026-10-01')`, [plaza, a.id]);
  const vd = (await consulta(`INSERT INTO vehiculo_descanso (vehiculo_id, desde) VALUES ($1, '2026-01-01') RETURNING id`, [v.id])).rows[0].id;
  await consulta('INSERT INTO vehiculo_descanso_dia (descanso_id, dia_semana) VALUES ($1, 7)', [vd]);

  // Las horas selladas de BOLT (segundos).
  const horas = [['2026-11-02', 28800], ['2026-11-03', 23400], ['2026-11-04', 3600],
                 ['2026-11-10', 7200], ['2026-11-14', 18000], ['2026-11-17', 25200]];
  for (const [d, s] of horas) {
    await consulta('INSERT INTO bitacora_horas (conductor_id, dia_operativo, horas_seg) VALUES ($1, $2, $3)', [a.id, d, s]);
  }
  // Las J: aprobada (con 1 h de BOLT ese día), pendiente, rechazada y la de hoy.
  await consulta(
    `INSERT INTO justificante (conductor_id, dia_operativo, horas_seg_momento, observacion, tipo, aprobado_at, aprobado_por)
     VALUES ($1, '2026-11-04', 28800, 'urgencias del hospital', 'rrhh', now(), $2)`, [a.id, ofi.id]);
  await consulta(
    `INSERT INTO justificante (conductor_id, dia_operativo, horas_seg_momento, observacion, tipo)
     VALUES ($1, '2026-11-05', 14400, 'cita con el especialista', 'trafico'),
            ($1, '2026-11-20', 3600, 'nota de hoy reservada', 'taller')`, [a.id]);
  await consulta(
    `INSERT INTO justificante (conductor_id, dia_operativo, horas_seg_momento, observacion, tipo, anulado_at, anulado_por, anulado_motivo)
     VALUES ($1, '2026-11-16', 28800, 'otra nota reservada', 'trafico', now(), $2, 'motivo de salud reservado')`, [a.id, ofi.id]);
  // Una libranza puesta a mano, unas vacaciones en el mes y otras en diciembre.
  await consulta(
    `INSERT INTO bitacora_dia (conductor_id, dia_operativo, marca, marca_manual, marcado_por, marcado_at)
     VALUES ($1, '2026-11-07', 'L', TRUE, $2, now())`, [a.id, ofi.id]);
  await consulta(
    `INSERT INTO conductor_estado_hist (conductor_id, estado, desde, hasta, motivo)
     VALUES ($1, 'vacaciones', '2026-11-09', '2026-11-13', 'motivo privado de vacaciones'),
            ($1, 'vacaciones', '2026-12-21', '2026-12-31', NULL)`, [a.id]);
  // El 14 trabajó con la cuenta del otro.
  await consulta(
    `INSERT INTO cuenta_fantasma (conductor_id, cuenta_id, desde, hasta, motivo) VALUES ($1, $2, '2026-11-14', '2026-11-14', 'prestada')`,
    [a.id, cuenta]);
  return { ofi, a, otro };
}

test('horas_del_mes: el mes de una persona, con las cifras de la bitácora y la lista blanca', t => conBase(async h => {
  fijarAhora(t, '2026-11-20T10:00:00+01:00');
  const { ofi, a } = await prepararMes(h);
  const yo = quienCon(ofi.id, ['/bitacora']);

  // La guarda de solo lectura está puesta en el contexto con el que se llama a
  // la herramienta: si no, esta prueba no podría avisar de una escritura escondida.
  await assert.rejects(contexto.correr({ usuarioId: ofi.id, origen: 'ia · prueba', soloLectura: true },
    () => h.consulta('UPDATE conductor SET nombre = nombre WHERE id = $1', [a.id])), /Solo lectura/);

  // La primera lectura rehace la rejilla y sella el 01 y el 02/06 sin sello:
  // eso sí se deja (services/soloLectura.js, PERMITIDAS_EN_LECTURA).
  const r = await ejecutar('horas_del_mes', { conductor_id: a.id, mes: '2026-11' }, yo);

  // La persona, con el nombre de BOLT y sin nada de su ficha que no sea de horas.
  assert.equal(r.persona.conductorId, a.id);
  assert.equal(r.persona.nombre, 'Horas Prueba Bolt');
  assert.equal(r.persona.sede, 'madrid');
  assert.equal(r.persona.contrato, 'propia');
  assert.equal(r.persona.alta, '2026-10-01');

  // El periodo corta en ayer; hoy va aparte y no cuenta.
  assert.deepEqual(r.periodo, { desde: '2026-11-01', hasta: '2026-11-19',
    pedido: { desde: '2026-11-01', hasta: '2026-11-30' }, recortadoAAyer: true });
  assert.equal(r.dias.length, 19);
  assert.equal(r.dias.some(x => x.dia === '2026-11-20'), false, 'hoy no entra en los días');
  assert.equal(r.hoy.dia, '2026-11-20');
  assert.equal(r.hoy.marca, 'J');
  assert.match(r.hoy.nota, /no cuenta/);

  // EL PROMEDIO DE LA CASA, el mismo número que bitacora.promedioHoras.
  const ref = (await bitacora.promedioHoras({ desde: '2026-11-01', hasta: '2026-11-19' })).porId.get(String(a.id));
  assert.deepEqual(r.promedio, { promedio: ref.promedio, mediaDiasQueSalio: ref.media, horas: ref.horas,
    diasQueSalio: ref.dias, ausencias: ref.ausencias });
  // 8 + 6,5 + (8 de J aprobada + 1 de BOLT) + 0 (J pendiente) + 5 + 7, en 6 días, y 4 ausencias.
  assert.equal(r.promedio.horas, 35.5);
  assert.equal(r.promedio.diasQueSalio, 6);
  assert.equal(r.promedio.ausencias, 4);
  assert.deepEqual(r.recuento, { trabajados: 6, ausencias: 4, V: 5, B: 0, P: 0, N: 0, L: 4,
    jAprobadas: 1, jPendientes: 1, diasSinPlaza: 0, situacionSinMarca: 0, fueraDeContrato: 0 });

  // Día a día.
  const de = d => r.dias.find(x => x.dia === d);
  assert.deepEqual(de('2026-11-02'), { dia: '2026-11-02', horas: 8, cuenta: 'trabajado' });
  assert.deepEqual(de('2026-11-04'), { dia: '2026-11-04', horas: 9, cuenta: 'trabajado', marca: 'J',
    j: { horas: 8, estado: 'aprobada', area: 'rrhh' }, horasBolt: 1 });
  assert.deepEqual(de('2026-11-05'), { dia: '2026-11-05', horas: 0, cuenta: 'trabajado', marca: 'J',
    j: { horas: 4, estado: 'pendiente', area: 'trafico' } });
  assert.deepEqual(de('2026-11-06'), { dia: '2026-11-06', horas: 0, cuenta: 'ausencia' });
  assert.deepEqual(de('2026-11-07'), { dia: '2026-11-07', horas: 0, cuenta: 'no cuenta', marca: 'L', libranzaAMano: true });
  assert.deepEqual(de('2026-11-08'), { dia: '2026-11-08', horas: 0, cuenta: 'no cuenta', marca: 'L' });
  assert.deepEqual(de('2026-11-10'), { dia: '2026-11-10', horas: 0, cuenta: 'no cuenta', marca: 'V', horasBolt: 2 });
  assert.deepEqual(de('2026-11-14'), { dia: '2026-11-14', horas: 5, cuenta: 'trabajado', cuentaPrestada: true });
  assert.deepEqual(de('2026-11-16'), { dia: '2026-11-16', horas: 0, cuenta: 'ausencia', jRechazada: true });
  assert.deepEqual(de('2026-11-19'), { dia: '2026-11-19', horas: 0, cuenta: 'ausencia' });

  // Las ausencias decididas que tocan el mes (la de diciembre, no), sin motivo.
  assert.deepEqual(r.ausenciasProgramadas, [{ marca: 'V', situacion: 'Vacaciones', desde: '2026-11-09', hasta: '2026-11-13' }]);
  assert.match(r.regla, /viaje \+ espera/);

  // LO QUE NO SALE: ni de esta persona ni de las demás de la rejilla. Que la
  // prueba no esté vacía: la fila de la rejilla SÍ lo trae, y por eso se filtra.
  const crudo = JSON.stringify((await bitacora.datos()).conductores.find(c => c.conductorId === a.id));
  for (const lleva of ['699000111', 'urgencias', 'Aprobadora', 'Cuenta Ajena', 'motivo de salud reservado']) {
    assert.ok(crudo.includes(lleva), `la rejilla trae «${lleva}»`);
  }
  const texto = JSON.stringify(r);
  for (const prohibido of ['699000111', 'prb-uuid', 'urgencias', 'especialista', 'reservad', 'motivo privado',
    'Aprobadora', 'Cuenta Ajena', 'PRESTADOR', 'De Prueba, HORAS', 'telefono', 'menosJ', 'obs', 'porQuien']) {
    assert.equal(texto.includes(prohibido), false, `no puede salir «${prohibido}»`);
  }
  assert.ok(texto.length < 40000);
}));

test('horas_del_mes: los periodos (por omisión, desde/hasta, solo uno de los dos) y los que no valen', t => conBase(async h => {
  // Cinco minutos después que el anterior: la rejilla de la bitácora se guarda
  // tres, y así esta prueba no ve la que dejó la otra (ya deshecha en la base).
  fijarAhora(t, '2026-11-20T10:05:00+01:00');
  const { ofi, a } = await prepararMes(h);
  const yo = quienCon(ofi.id, ['/bitacora']);
  const horas = args => ejecutar('horas_del_mes', { conductor_id: a.id, ...args }, yo);

  // Sin fechas: el mes corrido, igual que pedir el mes.
  const porOmision = await horas({});
  assert.deepEqual(porOmision.periodo, { desde: '2026-11-01', hasta: '2026-11-19',
    pedido: { desde: '2026-11-01', hasta: '2026-11-30' }, recortadoAAyer: true });
  assert.equal(porOmision.promedio.horas, 35.5);
  assert.ok(porOmision.hoy, 'el mes corrido trae la casilla de hoy');

  // Un tramo cerrado: sin hoy y sin recortar.
  const tramo = await horas({ desde: '2026-11-02', hasta: '2026-11-04' });
  assert.deepEqual(tramo.periodo, { desde: '2026-11-02', hasta: '2026-11-04',
    pedido: { desde: '2026-11-02', hasta: '2026-11-04' }, recortadoAAyer: false });
  assert.deepEqual([tramo.promedio.horas, tramo.promedio.diasQueSalio, tramo.promedio.ausencias, tramo.promedio.promedio], [23.5, 3, 0, 7.8]);
  assert.equal(tramo.hoy, null);
  assert.deepEqual(tramo.ausenciasProgramadas, []);

  // Solo «desde»: hasta hoy. Solo «hasta»: el mes corrido de esa fecha.
  const desde = await horas({ desde: '2026-11-10' });
  assert.deepEqual([desde.periodo.desde, desde.periodo.hasta, desde.periodo.pedido.hasta], ['2026-11-10', '2026-11-19', '2026-11-20']);
  assert.ok(desde.hoy);
  const hasta = await horas({ hasta: '2026-11-05' });
  assert.deepEqual([hasta.periodo.desde, hasta.periodo.hasta, hasta.dias.length], ['2026-11-01', '2026-11-05', 5]);

  // Antes del alta: fuera de contrato y sin plaza, no cuenta.
  const antes = await horas({ desde: '2026-09-25', hasta: '2026-10-02' });
  assert.equal(antes.recuento.fueraDeContrato, 6);
  assert.deepEqual(antes.dias[0], { dia: '2026-09-25', horas: 0, cuenta: 'no cuenta', fueraDeContrato: true, sinPlaza: true });

  // Lo que no vale, con un fallo que la IA puede leer.
  await assert.rejects(horas({ mes: '2026-12' }), falloParaLaIA(/ningún día cerrado/));
  await assert.rejects(horas({ desde: '2026-11-20' }), falloParaLaIA(/hoy no cuenta/));
  await assert.rejects(horas({ desde: '2026-05-25', hasta: '2026-06-05' }), falloParaLaIA(/empieza el 2026-06-01/));
  await assert.rejects(horas({ desde: '2026-08-01' }), falloParaLaIA(/como mucho 62/));
  await assert.rejects(ejecutar('horas_del_mes', { conductor_id: 99999999 }, yo), falloParaLaIA(/no está en la bitácora de Madrid/));
}));

test('horas_del_mes: una ficha de Barcelona no está en la bitácora de Madrid', t => conBase(async ({ consulta, fabrica }) => {
  fijarAhora(t, '2026-11-21T10:00:00+01:00');
  const ofi = await fabrica.usuario();
  const bcn = (await consulta(
    `INSERT INTO conductor (nombre, apellidos, sede) VALUES ('BCN', 'De Prueba', 'barcelona') RETURNING id`)).rows[0];
  const madrid = await fabrica.conductor({ nombre: 'MADRID', alta: '2026-10-01' });
  const yo = quienCon(ofi.id, ['/bitacora']);
  await assert.rejects(ejecutar('horas_del_mes', { conductor_id: Number(bcn.id) }, yo), falloParaLaIA(/Barcelona/));
  // La de Madrid, en la misma rejilla, sí (sin plaza: sin ausencias).
  const r = await ejecutar('horas_del_mes', { conductor_id: madrid.id, mes: '2026-11' }, yo);
  assert.deepEqual([r.persona.sede, r.promedio.promedio, r.promedio.ausencias, r.recuento.diasSinPlaza], ['madrid', null, 0, 20]);
}));

// ── horas_de_la_flota ───────────────────────────────────────────────────────

/** Un panel de Inicio de mentira, con lo que NO puede salir: la gente y los km. */
function panelDePrueba() {
  const turno = (etq, dia, extra = {}) => ({
    horasEfectivas: 300, viajeH: 180, esperaH: 120, utilizacion: 60, conductores: 70, horasNN: 10, conductoresNN: 3,
    etq, dia,
    gente: [{ nombre: 'Persona Reservada Uno', h: 5.2, salio: true, nn: false, plan: true, ahora: { situacion: 'viaje', matricula: '1234PRB' } }],
    prevision: { jornadaH: 8, cumplen: 10, faltan: 60, faltanH: 200, faltanConectados: 40, siCompletan: 500, todos: 70 },
    ...extra,
  });
  const dias = Array.from({ length: 30 }, (_, i) => ({ dia: i + 1, total: 800, ideal: Math.round(938.6 * (i + 1)),
    acumulado: 800 * (i + 1), brecha: Math.round((800 * (i + 1) - 938.6 * (i + 1)) * 10) / 10 }));
  return {
    hoy: '2026-11-20', jornadaEnCurso: '2026-11-20', jornadaCerrada: '2026-11-19', jornadaH: 8,
    turnoActual: 'dia', horaMadrid: 10.5, turnos: { dia: [5, 17], noche: [17, 5] },
    visibilidad: {
      hoyISO: '2026-11-20',
      mes: { horasEfectivas: 15000, viajeH: 9000, esperaH: 6000, descansoH: 900, utilizacion: 60, conductores: 210,
        neto: 250000, viajes: 30000, eurosHora: 16.67, viajesHora: 2, etq: 'Este mes' },
      dia: { horasEfectivas: 400, utilizacion: 58, conductores: 90, neto: 6000, etq: 'Hoy' },
      ayer: { horasEfectivas: 820, utilizacion: 61, conductores: 140, neto: 12000, etq: 'Ayer' },
      semana: { horasEfectivas: 3200, utilizacion: 60, conductores: 180, neto: 50000, etq: 'Esta semana' },
      turnoDia: turno('Turno día · hoy', '2026-11-20', { enVivo: { debenSalir: 72, hanSalido: 70, conectados: 50, planSinSalir: 5 } }),
      turnoNoche: turno('Turno noche · anoche', '2026-11-19'),
      ayerJornada: turno('Ayer · jornada (se cierra a las 12:00)', '2026-11-19', { horasEfectivas: 900, parcial: true, partes: { dia: 450, noche: 450 } }),
      config: { meta: 28157, meta_turno_dia_h: 500, meta_turno_noche_h: 500, capacidad_diaria_h: 16, vehiculos: 73 },
    },
    mesSerie: { anio: 2026, mes: 11, diasMes: 30, hoyDia: 20, ultimoConDatos: 20, idealDiario: 938.5667, dias },
    noEfectivas: {
      cerrada: { personasDia: 140, sinSalir: 6, horas: 300.5, hechas: 819.5, justificadas: 12, debidas: 1120, porcentaje: 26.8 },
      mes: { personasDia: 2600, sinSalir: 90, horas: 5000, hechas: 15800, justificadas: 300, debidas: 20800, porcentaje: 24 },
    },
    km: { dia: { conPasajero: 1234.5, etq: 'Turno día' }, noche: { conPasajero: 999, etq: 'Turno noche' }, ayer: { conPasajero: 2000, etq: 'Ayer' } },
    calculadoAt: Date.parse('2026-11-20T10:25:00+01:00'), edadMs: 5 * 60000,
  };
}

test('horas_de_la_flota: el panel de Inicio por su caché, sin la gente de cada turno ni los km', async () => {
  const panel = panelDePrueba();
  const copia = structuredClone(panel);
  const pedidas = [];
  const original = inicio.panel;
  inicio.panel = async (...a) => { pedidas.push(a); return panel; };
  try {
    const r = await ejecutar('horas_de_la_flota', {}, quienCon(1, ['/inicio']));

    // Por su caché: NUNCA forzado.
    assert.equal(pedidas.length, 1);
    assert.ok(!pedidas[0].some(x => x && x.forzar), 'el panel no se pide con forzar');
    assert.deepEqual(panel, copia, 'la caché del panel no se toca');

    assert.equal(r.sede, 'madrid');
    assert.deepEqual(r.foto, { calculadaA: '2026-11-20 10:25', minutosDeAntiguedad: 5 });
    const mes = r.porDiaNatural.mes;
    assert.deepEqual(mes, { mes: '2026-11', horasEfectivas: 15000, viajeH: 9000, esperaH: 6000, utilizacion: 60,
      conductores: 210, neto: 250000, viajes: 30000, meta: 28157, pctMeta: 53.3, idealDiario: 938.6,
      aCierreDeAyer: { dia: '2026-11-19', acumulado: 15200, ideal: panel.mesSerie.dias[18].ideal, brecha: panel.mesSerie.dias[18].brecha } });
    assert.deepEqual(r.porDiaNatural.hoy, { horasEfectivas: 400, utilizacion: 58, conductores: 90 });

    // El turno en curso con su «en vivo»; el anterior, sin él y diciendo si aún suma.
    const { dia, noche, jornadaDeAyer } = r.porTurno;
    assert.equal(r.porTurno.enCurso, 'dia');
    assert.deepEqual([dia.enCurso, dia.sigueSumando, dia.meta, dia.pctMeta], [true, true, 500, 60]);
    assert.deepEqual(dia.enVivo, { debenSalir: 72, hanSalido: 70, conectados: 50, planSinSalir: 5 });
    assert.deepEqual(dia.prevision, { jornadaH: 8, cumplen: 10, faltan: 60, faltanH: 200, faltanConectados: 40, siCompletan: 500, todos: 70 });
    assert.deepEqual([noche.enCurso, noche.sigueSumando, 'enVivo' in noche], [false, true, false], 'a las 10:30 la noche aún suma');
    assert.deepEqual([jornadaDeAyer.fecha, jornadaDeAyer.abierta, jornadaDeAyer.meta, jornadaDeAyer.pctMeta], ['2026-11-19', true, 1000, 90]);
    assert.deepEqual(jornadaDeAyer.partes, { dia: 450, noche: 450 });
    assert.deepEqual(r.noEfectivas.jornadaCerrada, { fecha: '2026-11-19', debidas: 1120, hechas: 819.5, justificadas: 12,
      sinHacer: 300.5, porcentaje: 26.8, personasDia: 140, sinSalir: 6 });

    // LO QUE NO SALE: la gente (nombres y matrículas), los km y la serie entera.
    const texto = JSON.stringify(r);
    for (const prohibido of ['Persona Reservada', '1234PRB', '"gente"', '"km"', 'conPasajero', 'descansoH', 'eurosHora', '"dias"']) {
      assert.equal(texto.includes(prohibido), false, `no puede salir «${prohibido}»`);
    }
    assert.ok(texto.length < 40000);

    // A las 13:00 con el turno de día en curso, la noche de anoche ya no suma.
    inicio.panel = async () => ({ ...panel, horaMadrid: 13 });
    const tarde = await ejecutar('horas_de_la_flota', {}, quienCon(1, ['/inicio']));
    assert.equal(tarde.porTurno.noche.sigueSumando, false);
  } finally {
    inicio.panel = original;
  }
});

test('horas_de_la_flota: sin la llave /inicio no se ven las cifras (y el panel ni se pide)', async () => {
  const original = inicio.panel;
  let pedido = false;
  inicio.panel = async () => { pedido = true; return panelDePrueba(); };
  try {
    await assert.rejects(ejecutar('horas_de_la_flota', {}, quienCon(1, ['/bitacora'])), falloParaLaIA(/\/inicio/));
    assert.equal(pedido, false);
    // Con acceso total, sí.
    const r = await ejecutar('horas_de_la_flota', {}, quienCon(1, [], { accesoTotal: true, rol: 'desarrollador' }));
    assert.equal(r.porDiaNatural.mes.horasEfectivas, 15000);
  } finally {
    inicio.panel = original;
  }
});

test('horas_de_la_flota: con el panel de verdad sobre la base de pruebas, la forma y nada de la gente', () => conBase(async ({ fabrica }) => {
  const u = await fabrica.usuario();
  const r = await ejecutar('horas_de_la_flota', {}, quienCon(u.id, ['/inicio']));
  assert.equal(r.sede, 'madrid');
  assert.ok(['dia', 'noche'].includes(r.porTurno.enCurso));
  assert.equal(typeof r.porDiaNatural.mes.horasEfectivas, 'number');
  assert.equal(r.porTurno[r.porTurno.enCurso].enCurso, true);
  assert.match(r.foto.calculadaA, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  const texto = JSON.stringify(r);
  assert.equal(texto.includes('"gente"'), false);
  assert.equal(texto.includes('"km"'), false);
}));
