// ============================================================
// EL CONTROL DE BARCELONA (21/12/2026)
// ============================================================
// Camilo eligió «En directo» más la llamada y el «No saldrá», con la llave de
// Control de Madrid, los horarios de Madrid y los datos de BOLT como entran. Lo
// que se prueba: las reglas (sin base, con un reloj fijo), que las horas son las
// del reporte, que lo apuntado en una sede no sale en la otra, que desde aquí
// no se apunta a quien no es de Barcelona, las llaves y que lo demás de Control
// no existe aquí. Datos inventados.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('http');

const R = require('../services/flotaViva/repartoTurnos');
const H = require('../modules/Barcelona/barcelona.horas');
const C = require('../modules/Barcelona/barcelona.control');
const ctl = require('../modules/Barcelona/control.service');
const bcn = require('../modules/Barcelona/barcelona.service');
const control = require('../modules/Control/control.service');
const columnas = require('../services/repo/columnas');
const permisos = require('../services/permisos');
const sedes = require('../services/sedes');

// ── Sin base: las reglas, con datos de mentira y un reloj fijo ─────────────

const D = '2026-12-15';                 // martes (ISODOW 2)
const AYER = '2026-12-14';
const t = (fecha, hhmm) => { const [h, m] = hhmm.split(':').map(Number); return R.instante(fecha, h + m / 60); };
const CATALOGO = new Map([['waiting_orders', 'espera'], ['has_order', 'viaje'], ['busy', 'descanso'], ['offline', 'desconectado']]);
const situacionDe = e => CATALOGO.get(e) || 'otro';
const ap = (uuid, estado, fecha, hhmm, veh = '1111TST') => ({ uuid, estado, t: t(fecha, hhmm), veh });
const fijo = (uuid, matricula, turno) => ({ id: uuid + turno, uuid, matricula, turno, rol: 'fijo', dias: null, desde: '2026-12-01', hasta: null });
const conductores = [
  { uuid: 'U-DIA', nombre: 'Dia Inventado', telefono: '+34600000001' },
  { uuid: 'U-NOCHE', nombre: 'Noche Inventada', telefono: '+34600000002' },
  { uuid: 'U-CT', nombre: 'Correturnos Inventado', telefono: '+34600000003' },
];

/** El «En directo» de esos apuntes a esa hora, con las cuentas de BOLT de lo que dé el plan. */
function directo({ plan, apuntes = [], ahoraMs, dia = D, fichaDe, marcas }) {
  const iniMs = R.instante(R.sumarDias(dia, -1), R.INICIO.noche);
  const finMs = Math.min(ahoraMs, R.cierreDe(dia));
  return C.armar({
    dia, ahoraMs, plan,
    ivs: H.intervalos(apuntes, situacionDe, iniMs, finMs, { situaciones: new Set(['viaje', 'espera', 'descanso']) }),
    ahora: H.estadoAhora(apuntes, situacionDe, ahoraMs),
    conductores, coches: [], fichaDe, marcas,
  });
}
const planDe = (asignaciones, extra = {}) => ({ asignaciones, descansos: [], casillas: [], cochesCuadrante: [], cts: [], ...extra });
const filaDe = (d, turno, uuid) => d.porTurno[turno].find(f => (f.cuentas || []).includes(uuid));

test('el de día: a las 04:00 sin apuntes, «todavía no le toca»; a las 06:00, «no ha salido»', () => {
  const plan = planDe([fijo('U-DIA', '1111TST', 'dia')]);
  assert.equal(filaDe(directo({ plan, ahoraMs: t(D, '04:00') }), 'dia', 'U-DIA').salida, 'pendiente');
  const d = directo({ plan, ahoraMs: t(D, '06:00') });
  assert.equal(filaDe(d, 'dia', 'U-DIA').salida, 'no_salio');
  assert.equal(d.ventanas.dia.empezada, true);
  assert.equal(d.ventanas.noche.empezada, false);
  assert.deepEqual(d.porTurno.todoturno, []);
  assert.deepEqual([d.hayCuadrante, d.hayFlotaViva, d.hayActividad], [true, true, true]);
});

test('con un viaje abierto, conectado; en busy, descanso; trabajó y se fue, «salió»', () => {
  const plan = planDe([fijo('U-DIA', '1111TST', 'dia')]);
  const a10 = t(D, '10:00');
  const enViaje = directo({ plan, ahoraMs: a10, apuntes: [ap('U-DIA', 'waiting_orders', D, '07:00'), ap('U-DIA', 'has_order', D, '09:30')] });
  const f = filaDe(enViaje, 'dia', 'U-DIA');
  assert.equal(f.salida, 'conectado');
  assert.equal(f.actividad.situacion, 'viaje');
  assert.equal(f.actividad.minutos, 180);
  assert.deepEqual(f.actividad.matriculas, ['1111TST']);
  assert.equal(enViaje.resumen.conectados, 1, 'la jornada de ahora: cuenta en «conectados» de arriba');

  const enBusy = directo({ plan, ahoraMs: a10, apuntes: [ap('U-DIA', 'waiting_orders', D, '07:00'), ap('U-DIA', 'busy', D, '09:00')] });
  assert.equal(filaDe(enBusy, 'dia', 'U-DIA').salida, 'descanso');
  assert.equal(filaDe(enBusy, 'dia', 'U-DIA').actividad.minDescanso, 60, 'el descanso va aparte');
  assert.equal(filaDe(enBusy, 'dia', 'U-DIA').actividad.minutos, 120, 'y no suma');

  const seFue = directo({ plan, ahoraMs: a10, apuntes: [ap('U-DIA', 'waiting_orders', D, '07:00'), ap('U-DIA', 'offline', D, '08:00')] });
  const g = filaDe(seFue, 'dia', 'U-DIA');
  assert.equal(g.salida, 'salio');
  assert.equal(g.salidaSinConexion, 'salio');
  assert.equal(g.vivoAplica, true);
});

test('una espera sin más apuntes desde hace 7 h es desconectado: el tope de 6 h', () => {
  const apuntes = [ap('U-DIA', 'waiting_orders', D, '06:00')];
  const ahora = H.estadoAhora(apuntes, situacionDe, t(D, '13:00'));
  assert.deepEqual(ahora.get('U-DIA'), { situacion: 'desconectado', desde: t(D, '12:00'), veh: '1111TST' });
  assert.equal(H.estadoAhora(apuntes, situacionDe, t(D, '11:00')).get('U-DIA').situacion, 'espera');
  assert.equal(H.estadoAhora(apuntes, situacionDe, t(D, '05:00')).size, 0, 'lo de después de ahora no cuenta');
  // Dos apuntes en el mismo segundo: el desempate de la casa (gana el descanso).
  const empate = [ap('U-DIA', 'busy', D, '08:00'), ap('U-DIA', 'waiting_orders', D, '08:00')];
  assert.equal(H.estadoAhora(empate, situacionDe, t(D, '09:00')).get('U-DIA').situacion, 'descanso');

  const f = filaDe(directo({ plan: planDe([fijo('U-DIA', '1111TST', 'dia')]), apuntes, ahoraMs: t(D, '13:00') }), 'dia', 'U-DIA');
  assert.equal(f.salida, 'salio', 'trabajó sus 6 h y ya no está');
  assert.equal(f.actividad.minutos, 360, 'el rato se corta en el tope, como en el reporte');
  assert.equal(f.actividad.conectado, false);
});

test('el de noche: a las 13:00 no se le reclama; a las 18:00, sí', () => {
  const plan = planDe([fijo('U-NOCHE', '2222TST', 'noche')]);
  assert.equal(filaDe(directo({ plan, ahoraMs: t(D, '13:00') }), 'noche', 'U-NOCHE').salida, 'pendiente');
  assert.equal(filaDe(directo({ plan, ahoraMs: t(D, '18:00') }), 'noche', 'U-NOCHE').salida, 'no_salio');
  // Lo que empieza antes de su hora ya cuenta: a las 16:00 conectado es «salió».
  const pronto = directo({ plan, ahoraMs: t(D, '16:00'), apuntes: [ap('U-NOCHE', 'waiting_orders', D, '15:00', '2222TST')] });
  assert.equal(filaDe(pronto, 'noche', 'U-NOCHE').salida, 'conectado');
});

test('quien libra no sale; si trabaja, va a NN con su porqué', () => {
  const plan = planDe([fijo('U-DIA', '1111TST', 'dia')], { descansos: [{ matricula: '1111TST', turno: 'dia', dias: [2], desde: '2026-12-01', hasta: null }] });
  assert.equal(filaDe(directo({ plan, ahoraMs: t(D, '10:00') }), 'dia', 'U-DIA'), undefined);
  const d = directo({ plan, ahoraMs: t(D, '12:00'), apuntes: [ap('U-DIA', 'waiting_orders', D, '08:00'), ap('U-DIA', 'offline', D, '10:00')] });
  assert.equal(filaDe(d, 'dia', 'U-DIA'), undefined);
  const nn = d.porTurno.nn.find(f => f.cuentas.includes('U-DIA'));
  assert.ok(nn, 'trabajó en su libranza: NN');
  assert.equal(nn.turno, 'dia');
  assert.equal(nn.minutos, 120);
  assert.deepEqual(nn.situacion, { codigo: 'sin_plaza', etiqueta: 'Libra hoy · 1111TST' });
  assert.equal(nn.sinFicha, true);
  assert.equal(nn.conductorId, null);
  assert.equal(d.resumen.sinPlan, 1);

  // Y quien no tiene plaza ni ficha: «Solo en BOLT».
  const sinNada = directo({ plan: planDe([]), ahoraMs: t(D, '20:00'), apuntes: [ap('U-OTRA', 'waiting_orders', D, '13:00'), ap('U-OTRA', 'offline', D, '15:00')] });
  const o = sinNada.porTurno.nn[0];
  assert.equal(o.turno, 'noche', 'empezó a las 13:00: de noche, por su hora de inicio');
  assert.deepEqual(o.situacion, { codigo: 'sin_ficha', etiqueta: 'Solo en BOLT · sin ficha' });
});

test('la persona de una casilla de CT sale en la plaza que coge hoy', () => {
  const plan = planDe([fijo('U-DIA', '1111TST', 'dia'), fijo('U-DOS', '2222TST', 'dia')], {
    descansos: [{ matricula: '1111TST', turno: 'dia', dias: [2], desde: '2026-12-01', hasta: null },
      { matricula: '2222TST', turno: 'dia', dias: [3], desde: '2026-12-01', hasta: null }],
    casillas: [{ id: 1, cuadranteId: 7, jornada: 'dia', uuid: 'U-CT', desde: '2026-12-01', hasta: null }],
    cochesCuadrante: [{ matricula: '1111TST', cuadranteId: 7, desde: null, hasta: null }, { matricula: '2222TST', cuadranteId: 7, desde: null, hasta: null }],
  });
  const estructura = { cuadrantes: [{ id: 7, numero: 3, zonaId: 9 }], zonas: [{ id: 9, nombre: 'Zona Inventada' }] };
  const d = C.armar({ dia: D, ahoraMs: t(D, '09:00'), plan, ivs: [], ahora: new Map(), conductores, estructura });
  const ct = filaDe(d, 'dia', 'U-CT');
  assert.deepEqual(ct.matriculas, ['1111TST'], 'el martes libra el 1111TST: lo coge su CT');
  assert.equal(ct.rol, 'CT');
  assert.equal(ct.cuadrante, 'C3 · Zona Inventada');
  assert.equal(filaDe(d, 'dia', 'U-DOS').rol, 'FIJO');
  assert.equal(filaDe(d, 'dia', 'U-DIA'), undefined, 'el fijo que libra no tiene fila');
});

test('2 h hechas a las 15:00 de día: «No terminará la jornada»; con «No saldrá», no', () => {
  const plan = planDe([fijo('U-DIA', '1111TST', 'dia')]);
  const apuntes = [ap('U-DIA', 'waiting_orders', D, '07:00'), ap('U-DIA', 'offline', D, '09:00')];
  const fichaDe = new Map([['U-DIA', 7]]);
  const f = filaDe(directo({ plan, apuntes, ahoraMs: t(D, '15:00'), fichaDe }), 'dia', 'U-DIA');
  assert.equal(f.proyeccion.hechas, 2);
  assert.equal(f.proyeccion.restantes, 2, 'hasta las 17:00, el final de su turno');
  assert.ok(f.avisos.some(a => a.variante === 'no_terminara' && a.etq === 'No terminará la jornada'));
  assert.equal(f.conductorId, 7);
  assert.equal(f.sinFicha, false);

  const noSale = { noSale: new Map([['7', { motivo: 'caso_especifico', etiqueta: 'Caso específico', comentario: 'Coche en el taller' }]]) };
  const g = filaDe(directo({ plan, apuntes, ahoraMs: t(D, '15:00'), fichaDe, marcas: noSale }), 'dia', 'U-DIA');
  assert.equal(g.noSale.etiqueta, 'Caso específico');
  assert.deepEqual(g.avisos, [], 'con su porqué apuntado ya no hay aviso de horas');
  // Sin rechazos, sin km y sin J: lo de Madrid que no hay va vacío.
  assert.deepEqual([g.rechazos, g.kmFranja, g.justificante, g.slack, g.fantasma], [null, null, null, null, null]);
  assert.deepEqual(g.incidencias, []);
});

test('a las 03:00 la jornada es la de ayer', () => {
  assert.equal(C.jornadaDe(t(D, '03:00')), AYER);
  assert.equal(C.jornadaDe(t(D, '05:00')), D);
  const plan = planDe([fijo('U-NOCHE', '2222TST', 'noche')]);
  const d = C.armar({ ahoraMs: t(D, '03:00'), plan, ivs: [], ahora: new Map(), conductores });
  assert.equal(d.dia, AYER);
  assert.equal(filaDe(d, 'noche', 'U-NOCHE').vivoAplica, true, 'la noche de ayer sigue viva hasta las 12:00');
  assert.equal(d.ventanas.dia.terminada, true);
});

test('las horas, la misma cuenta que el reporte de horas (H.informe)', () => {
  const plan = planDe([fijo('U-DIA', '1111TST', 'dia'), fijo('U-NOCHE', '2222TST', 'noche')]);
  const apuntes = [
    ap('U-DIA', 'waiting_orders', D, '04:30'), ap('U-DIA', 'has_order', D, '06:10'), ap('U-DIA', 'busy', D, '11:00'),
    ap('U-DIA', 'waiting_orders', D, '11:40'), ap('U-DIA', 'offline', D, '16:20'),
    ap('U-NOCHE', 'waiting_orders', D, '16:00', '2222TST'), ap('U-NOCHE', 'has_order', D, '20:00', '2222TST'),
    ap('U-NOCHE', 'offline', R.sumarDias(D, 1), '03:15', '2222TST'),
  ];
  const ahoraMs = t(R.sumarDias(D, 2), '09:00');   // el día ya cerró
  const iniMs = R.instante(AYER, R.INICIO.noche), finMs = Math.min(ahoraMs, R.cierreDe(D));
  const rep = H.informe({ desde: D, hasta: D, ivs: H.intervalos(apuntes, situacionDe, iniMs, finMs), ...plan, conductores, coches: [], ahoraMs });
  const d = directo({ plan, apuntes, ahoraMs });
  rep.filas.forEach(r => {
    const f = filaDe(d, r.turno, r.uuid);
    assert.equal(Math.round(f.actividad.minutos / 6) / 10, r.horas, `${r.turno}: las del reporte`);
    assert.equal(f.proyeccion.hechas, r.horas);
  });
  assert.equal(filaDe(d, 'dia', 'U-DIA').salida, 'salio');
});

test('chipRend pinta el promedio sin letra solo con `sinLetra`: lo de Madrid, igual', () => {
  const src = require('fs').readFileSync(require.resolve('../public/assets/js/vistas/Control/controlDirecto.js'), 'utf8');
  assert.match(src, /if \(r\.sinLetra\) return chipPromedio\(r\);/);
  assert.deepEqual(C.rendimientoDe({ horas: 7.4, total: 51.8, salio: 7, ausencias: 0, media: 7.4, etiqueta: 'diciembre', mesAnterior: false, ne: null }),
    { sinLetra: true, horas: 7.4, dias: 7, salio: 7, ausencias: 0, total: 51.8, media: 7.4, etiqueta: 'diciembre', mesAnterior: false, ne: null });
  assert.equal(C.rendimientoDe(null), null);
});

// ── Las llaves y el montaje ────────────────────────────────────────────────

test('las llaves: /barcelona/control es el Control de Madrid, también al escribir', () => {
  assert.equal(permisos.claveDeRuta('/barcelona/control', 'GET'), '/control');
  assert.equal(permisos.claveDeRuta('/barcelona/control/api/directo', 'GET'), '/control');
  assert.equal(permisos.claveDeRuta('/barcelona/control/api/llamada', 'POST'), '/control');
  assert.equal(permisos.claveDeRuta('/barcelona/control/api/no-saldra', 'POST'), '/control');
  assert.equal(permisos.claveDeRuta('/barcelona/control/api/historial-llamadas/12', 'GET'), '/control');
  assert.equal(permisos.claveDeRuta('/control/api/llamada', 'POST'), '/control', 'Madrid, igual');
  assert.equal(permisos.claveDeRuta('/barcelona/controlx', 'GET'), null);
  assert.equal(sedes.rutaDeMadrid('/barcelona/control/api/directo'), '/control/api/directo');
  assert.ok(sedes.MODULOS.includes('/control'));
  const p = ctl.paraLaPantalla();
  assert.equal(p.base, '/barcelona/control');
  assert.deepEqual(p.puede, { j: false, menosJ: false, slack: false, trazos: false, incidencias: false, historico: false, campanas: false });
  assert.deepEqual(p.pestanas, ['dia', 'noche', 'nn']);
  assert.equal(p.refrescoAhoraMs, 10000, 'cada 10 s, como Madrid: el ahora sale de la v2 (21/12/2026)');
  assert.ok(Array.isArray(p.motivosNoSale) && p.motivosNoSale.length === 6, 'los seis motivos de Madrid');
});

// ── Con la base de pruebas ─────────────────────────────────────────────────

const DIA = '2026-11-10';   // martes, ya cerrado
const EMPRESA_BCN = 329430;

/** Las cuentas, las plazas, los apuntes y una ficha enlazada, todo inventado. */
async function sembrar(consulta) {
  const cuenta = (uuid, nombre, tel) => consulta(
    `INSERT INTO conductor_externo (sistema, externo_id, externo_nombre, externo_telefono, estado_externo, bolt_company_id)
     VALUES ('bolt', $1, $2, $3, 'active', $4)`, [uuid, nombre, tel, EMPRESA_BCN]);
  await cuenta('uuid-ctl-dia', 'Dia Pruebas Bcn', '+34600000011');
  await cuenta('uuid-ctl-noche', 'Noche Pruebas Bcn', '+34600000012');
  await cuenta('uuid-ctl-nn', 'Suelto Pruebas Bcn', '+34600000013');
  const plaza = (mat, turno, uuid) => consulta(
    `INSERT INTO sede_asignacion (sede, matricula, turno, driver_uuid, desde, rol) VALUES ('barcelona', $1, $2, $3, '2026-11-01', 'fijo')`,
    [mat, turno, uuid]);
  await plaza('CTL1111', 'dia', 'uuid-ctl-dia');
  await plaza('CTL2222', 'noche', 'uuid-ctl-noche');
  const apunte = (uuid, estado, cuando) => consulta(
    `INSERT INTO sede_bolt_state_log (sede, company_id, driver_uuid, estado, ocurrido_at) VALUES ('barcelona', $1, $2, $3, $4)`,
    [EMPRESA_BCN, uuid, estado, cuando]);
  await apunte('uuid-ctl-dia', 'waiting_orders', `${DIA} 07:00+01`);
  await apunte('uuid-ctl-dia', 'has_order', `${DIA} 09:00+01`);
  await apunte('uuid-ctl-dia', 'busy', `${DIA} 12:00+01`);
  await apunte('uuid-ctl-dia', 'waiting_orders', `${DIA} 12:30+01`);
  await apunte('uuid-ctl-dia', 'offline', `${DIA} 15:30+01`);
  await apunte('uuid-ctl-noche', 'waiting_orders', `${DIA} 18:00+01`);
  await apunte('uuid-ctl-noche', 'offline', '2026-11-11 01:00+01');
  await apunte('uuid-ctl-nn', 'waiting_orders', `${DIA} 09:00+01`);
  await apunte('uuid-ctl-nn', 'offline', `${DIA} 11:00+01`);
  // La de día tiene ficha (con su teléfono, que manda); la de noche, no.
  const ficha = Number((await consulta(
    `INSERT INTO conductor (nombre, nombre_bolt, sede) VALUES ('Ficha Pruebas Bcn', 'Ficha Pruebas Bcn', 'barcelona') RETURNING id`)).rows[0].id);
  await consulta(`INSERT INTO sede_conductor_bolt (driver_uuid, sede, conductor_id) VALUES ('uuid-ctl-dia', 'barcelona', $1)`, [ficha]);
  await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal, vigente_desde) VALUES ($1, '+34600000099', 'manual', true, CURRENT_DATE)`, [ficha]);
  return { ficha };
}

test('un día cerrado: las filas, la ficha y sus horas, las mismas que el reporte de horas', () => conBase(async ({ consulta }) => {
  ctl._olvidar();
  columnas._olvidar();
  const { ficha } = await sembrar(consulta);
  const d = await ctl.directo({ dia: DIA });
  assert.equal(d.dia, DIA);
  assert.equal(d.hayCuadrante, true);
  assert.equal(d.hayActividad, true);
  const dia = d.porTurno.dia.find(f => f.cuentas.includes('uuid-ctl-dia'));
  assert.equal(dia.conductorId, ficha);
  assert.equal(dia.conductor, 'Ficha Pruebas Bcn');
  assert.equal(dia.telefono, '+34600000099', 'el teléfono de la ficha manda sobre el de BOLT');
  assert.equal(dia.salida, 'salio');
  const noche = d.porTurno.noche.find(f => f.cuentas.includes('uuid-ctl-noche'));
  assert.equal(noche.sinFicha, true);
  assert.equal(noche.conductorId, null);
  assert.equal(noche.telefono, '+34600000012');
  const nn = d.porTurno.nn.find(f => f.cuentas.includes('uuid-ctl-nn'));
  assert.ok(nn && nn.turno === 'dia' && nn.minutos === 120);

  const rep = await bcn.reporte({ desde: DIA, hasta: DIA });
  const mias = rep.filas.filter(f => f.uuid.startsWith('uuid-ctl-'));
  assert.equal(mias.length, 2);
  mias.forEach(r => {
    const f = d.porTurno[r.turno].find(x => x.cuentas.includes(r.uuid));
    assert.equal(Math.round(f.actividad.minutos / 6) / 10, r.horas, `${r.turno}: las horas del reporte`);
  });
  assert.equal(rep.filas.find(f => f.uuid === 'uuid-ctl-dia').horas, 8, '07:00→15:30 sin la media hora de descanso');
  assert.ok(rep.sinPlan.some(f => f.uuid === 'uuid-ctl-nn' && f.horas === 2));
}));

test('una llamada y un «No saldrá» de Barcelona no salen en Madrid, y al revés', () => conBase(async ({ consulta, fabrica }) => {
  ctl._olvidar();
  columnas._olvidar();
  const { ficha } = await sembrar(consulta);
  const u = await fabrica.usuario();
  const mad = (await fabrica.conductor({ nombre: 'Mario Pruebas' })).id;

  await ctl.apuntarLlamada({ conductorId: ficha, dia: DIA, turno: 'dia', resultado: 'No contesta' }, { id: u.id });
  await ctl.marcarNoSale({ conductorId: ficha, dia: DIA, turno: 'dia', motivo: 'caso_especifico', comentario: 'Coche en el taller' }, { id: u.id });
  await control.apuntarLlamada({ conductorId: mad, dia: DIA, resultado: 'Buzón' }, { id: u.id });
  await control.marcarNoSale({ conductorId: mad, dia: DIA, motivo: 'asuntos_propios', comentario: 'Tiene un juicio' }, { id: u.id });

  const d = await ctl.directo({ dia: DIA });
  assert.deepEqual(Object.keys(d.llamadas), [String(ficha)]);
  assert.equal(d.porTurno.dia.find(f => f.conductorId === ficha).noSale.etiqueta, 'Caso específico');
  assert.deepEqual(Object.keys(await control.llamadasDelDia(DIA)), [String(mad)], 'Madrid no ve la de Barcelona');
  const m = await control.marcasDelDia(DIA);
  assert.ok(m.noSale.has(String(mad)));
  assert.equal(m.noSale.has(String(ficha)), false);
  const sedesDe = (await consulta(`SELECT conductor_id::int AS c, sede FROM llamada_seguimiento WHERE dia_operativo = $1 ORDER BY id`, [DIA])).rows;
  assert.deepEqual(sedesDe, [{ c: ficha, sede: 'barcelona' }, { c: mad, sede: 'madrid' }]);

  // Quitarlo desde aquí quita el suyo.
  assert.equal((await ctl.quitarNoSale({ conductorId: ficha, dia: DIA }, { id: u.id })).quitados, 1);
}));

test('apuntar a quien no es de Barcelona: 400; y su historial tampoco se abre desde aquí', () => conBase(async ({ fabrica }) => {
  ctl._olvidar();
  columnas._olvidar();
  const u = await fabrica.usuario();
  const mad = (await fabrica.conductor()).id;
  await assert.rejects(ctl.apuntarLlamada({ conductorId: mad, dia: DIA, resultado: 'Buzón' }, { id: u.id }),
    e => e.estado === 400 && e.message === 'Esa persona no es de Barcelona.');
  await assert.rejects(ctl.marcarNoSale({ conductorId: mad, dia: DIA, motivo: 'caso_especifico', comentario: 'Coche en el taller' }, { id: u.id }),
    /no es de Barcelona/);
  await assert.rejects(ctl.historialLlamadas(mad), /no es de Barcelona/);
  await assert.rejects(ctl.apuntarLlamada({ dia: DIA }, { id: u.id }), /Falta el conductor/);
}));

test('sin db/335: se ve todo y al apuntar sale el aviso de Control tal cual', () => conBase(async ({ consulta, fabrica }) => {
  // Se finge que falta la columna sin tocar el esquema (21/12/2026): un DROP
  // COLUMN en la base de pruebas compartida se interbloqueaba con los otros
  // ficheros que corren a la vez.
  const deVerdad = columnas.hay;
  columnas.hay = async (tabla, columna) =>
    (columna === 'sede' && ['llamada_seguimiento', 'control_no_sale'].includes(tabla)) ? false : deVerdad(tabla, columna);
  try {
    ctl._olvidar();
    columnas._olvidar();
    const { ficha } = await sembrar(consulta);
    const u = await fabrica.usuario();
    const d = await ctl.directo({ dia: DIA });
    assert.ok(d.porTurno.dia.some(f => f.conductorId === ficha));
    assert.deepEqual(d.llamadas, {});
    await assert.rejects(ctl.apuntarLlamada({ conductorId: ficha, dia: DIA, resultado: 'Buzón' }, { id: u.id }),
      { message: 'Falta aplicar db/335: las llamadas y el «No saldrá» de otra sede no se pueden apuntar todavía.' });
  } finally {
    columnas.hay = deVerdad;
    columnas._olvidar();
  }
}));

test('por HTTP: /barcelona/control contesta como el de Madrid, no apunta a los de Madrid y lo demás de Control da 404', () => conBase(async ({ consulta, fabrica }) => {
  ctl._olvidar();
  columnas._olvidar();
  const { ficha } = await sembrar(consulta);
  const u = await fabrica.usuario();
  const mad = (await fabrica.conductor()).id;
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.usuario = { id: u.id, nombre: 'Prueba' }; next(); });
  app.use('/barcelona', require('../modules/Barcelona/barcelona.controller'));
  const srv = http.createServer(app);
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${srv.address().port}/barcelona/control`;
  const post = (ruta, cuerpo) => fetch(url + ruta, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
  try {
    const d = await (await fetch(`${url}/api/directo?dia=${DIA}`)).json();
    assert.equal(d.status, 'ok');
    assert.ok(d.porTurno.dia.some(f => f.conductorId === ficha));
    assert.deepEqual(Object.keys(d.datosDe).sort(), ['at', 'enDirecto', 'minutos']);
    assert.deepEqual(d.justificados, {});
    // Un ?dia que no es una fecha de verdad o que no ha llegado es la jornada
    // en curso (21/12/2026): antes, la lista daba un 500 y el resto se leía.
    const hoy = C.jornadaDe(Date.now());
    for (const q of ['dia[]=' + DIA, 'dia=2026-13-45', 'dia=2026-02-30', 'dia=2099-01-01']) {
      const r = await fetch(`${url}/api/directo?${q}`);
      assert.equal(r.status, 200, q);
      assert.equal((await r.json()).dia, hoy, `${q}: la jornada en curso`);
    }
    const a = await (await fetch(`${url}/api/directo/ahora`)).json();
    assert.equal(a.status, 'ok');
    assert.equal(typeof a.conductores, 'object');

    const ajena = await post('/api/llamada', { conductorId: mad, dia: DIA, resultado: 'Buzón' });
    assert.equal(ajena.status, 400);
    assert.equal((await ajena.json()).msg, 'Esa persona no es de Barcelona.');
    const suya = await post('/api/llamada', { conductorId: ficha, dia: DIA, turno: 'dia', resultado: 'No contesta' });
    assert.equal(suya.status, 200);
    assert.equal((await post('/api/no-saldra', { conductorId: ficha, dia: DIA, motivo: 'caso_especifico', comentario: 'Coche en el taller' })).status, 200);
    assert.equal((await post('/api/no-saldra/quitar', { conductorId: ficha, dia: DIA })).status, 200);
    assert.equal((await fetch(`${url}/api/historial-llamadas/${mad}`)).status, 400);
    assert.equal((await fetch(`${url}/api/historial-llamadas/${ficha}`)).status, 200);

    for (const ruta of ['/historico', '/api/historico', '/campanas', '/km', '/reportes', '/api/justificar-directo', '/api/traza-slack']) {
      const r = ruta.startsWith('/api/justificar') || ruta.startsWith('/api/traza') ? await post(ruta, {}) : await fetch(url + ruta);
      assert.equal(r.status, 404, `${ruta} no existe en Barcelona`);
    }
  } finally {
    await new Promise(ok => srv.close(ok));
  }
}));

test('de cuándo son los datos: el último ACIERTO de la ingesta de otras sedes, aunque la última pasada fallara', () => conBase(async ({ consulta }) => {
  ctl._olvidar();
  const ingesta = require('../services/ingesta');
  await consulta(`DELETE FROM ingesta_ejecucion WHERE tarea = 'state_logs_otras_sedes'`);
  assert.equal(await ingesta.ultimoAcierto('state_logs_otras_sedes'), null);
  await consulta(
    `INSERT INTO ingesta_ejecucion (fuente, tarea, ok, empezada_at, error) VALUES
       ('bolt', 'state_logs_otras_sedes', true,  now() - interval '30 minutes', NULL),
       ('bolt', 'state_logs_otras_sedes', true,  now() - interval '20 minutes', NULL),
       ('bolt', 'state_logs_otras_sedes', false, now() - interval '10 minutes', 'BOLT no contesta'),
       ('bolt', 'pedidos_otras_sedes_x',  true,  now(), NULL)`);
  const t = await ingesta.ultimoAcierto('state_logs_otras_sedes');
  const hace = Math.round((Date.now() - new Date(t).getTime()) / 60000);
  assert.equal(hace, 20, 'el fallo de hace 10 min no cuenta');
  assert.equal(await ingesta.ultimoAcierto('no_existe'), null);
  const d = await ctl.directo({});
  assert.equal(d.datosDe.minutos, 20);
}));

// ── El ahora en directo, por la API v2 (21/12/2026) ───────────────────────

test('el ahora en directo (API v2): si su lista habla de las cuentas de la sede, manda; si no, los apuntes', () => conBase(async ({ consulta }) => {
  const enLinea = require('../services/flotaViva/enLinea');
  const sondeo = enLinea.deSede('barcelona');
  const deVerdad = sondeo.vigente;
  const hace45 = new Date(Date.now() - 45 * 60000);
  const lista = uuids => ({ at: new Date(), porUuid: new Map(uuids.map((u, i) =>
    [u, { uuid: u, situacion: i ? 'viaje' : 'espera', desde: hace45, vehiculoUuid: null }])) });
  try {
    ctl._olvidar();
    await sembrar(consulta);

    // Con la lista al día: el ahora sale de ella, sin mirar los apuntes.
    sondeo.vigente = () => lista(['uuid-ctl-dia', 'uuid-ctl-nn', 'uuid-de-otro-sitio']);
    const a = await ctl.ahora();
    assert.equal(a.enDirecto, true);
    assert.deepEqual(a.conductores['uuid-ctl-dia'], ['espera', hace45.toISOString()]);
    assert.equal(a.conductores['uuid-ctl-nn'][0], 'viaje');
    const hoy = await ctl.directo();
    assert.equal(hoy.datosDe.enDirecto, true, 'la pantalla dice que el ahora es en directo');
    const fila = hoy.porTurno.dia.find(f => f.cuentas.includes('uuid-ctl-dia'));
    if (!hoy.ventanas.dia.terminada) {
      // El de día, en espera desde hace 45 min según BOLT: su aviso, con el desde de la v2.
      assert.equal(fila.salida, 'conectado');
      const espera = fila.avisos.find(x => x.codigo === 'espera_larga');
      assert.equal(espera && espera.etq, 'En espera · 45 min');
      assert.equal(espera.desde, hace45.toISOString());
    }

    // Una lista que no habla de NINGUNA cuenta de la sede no se cree: los apuntes.
    ctl._olvidar();
    sondeo.vigente = () => lista(['x-1', 'x-2', 'x-3']);
    const avisar = console.warn;
    console.warn = () => {};
    let b;
    try { b = await ctl.ahora(); } finally { console.warn = avisar; }
    assert.notEqual(b.enDirecto, true);
    assert.equal(b.conductores['x-1'], undefined);

    // Sin lista, como antes: los apuntes.
    ctl._olvidar();
    sondeo.vigente = () => null;
    assert.notEqual((await ctl.ahora()).enDirecto, true);
    assert.equal((await ctl.directo({ dia: DIA })).datosDe.enDirecto, false);
  } finally {
    sondeo.vigente = deVerdad;
    ctl._olvidar();
  }
}));

test('estadoDeLaV2: la lista de la v2 con la forma del ahora de los apuntes', () => {
  const desde = new Date('2026-12-21T15:09:00Z');
  const m = H.estadoDeLaV2(new Map([
    ['u1', { situacion: 'espera', desde, vehiculoUuid: 'v1' }],
    ['u2', { situacion: 'viaje', desde: null }],
    ['u3', { situacion: null }],
  ]));
  assert.deepEqual(m.get('u1'), { situacion: 'espera', desde: desde.getTime(), veh: 'v1' });
  assert.deepEqual(m.get('u2'), { situacion: 'viaje', desde: null, veh: null });
  assert.equal(m.has('u3'), false, 'sin situación no se sabe nada');
  assert.equal(H.estadoDeLaV2(null).size, 0);
});
