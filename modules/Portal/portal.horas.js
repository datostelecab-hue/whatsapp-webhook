// ============================================================
// MIS HORAS: EL CRONÓMETRO DEL PORTAL (24/11/2026; por turno desde el 01/12/2026)
// ============================================================
// Camilo (24/11): «el cronómetro de horas en la app, pero desglosada, de viaje,
// en espera y la utilización total, además de sus KM, tanto por BOLT como por
// fuera (…) que diga "Horas con el coche" y "Horas trabajando". Que le diga su
// estado actual en BOLT».
// Camilo (01/12): «en los de espera y viaje, tiene que mostrarle siempre el
// tiempo que lleva en su turno: si es de turno día, de 00:00 a 23:59, y si es de
// noche, de 12pm a 12pm del otro día; de ahí se reinicia, pero él no tendrá
// histórico».
//
//   · HORAS TRABAJANDO (viaje + espera en BOLT), la utilización y el descanso:
//     LO QUE LLEVA EN SU TURNO EN CURSO, tenga o no coche vinculado. La ventana y
//     el reparto son los de todo el ERP (services/flotaViva/repartoTurnos.js,
//     `enCursoDe`): el de día de 00:00 a 24:00, el de noche de 12:00 a 12:00;
//     su turno sale del cuadrante y, sin plan, de la hora a la que empezó
//     (antes de las 12:00, día). Con sus cuentas de BOLT y las que tenga
//     prestadas; cada segundo una vez. Al acabar la ventana vuelve a cero.
//   · HORAS CON EL COCHE: desde que lo vinculó (el turno abierto de fichaje).
//   · KM con BOLT y fuera de BOLT: los de su coche vinculado desde que lo
//     vinculó, según la situación del tramo (viaje o espera = con BOLT;
//     descanso, desconectado o sin clasificar = fuera), sea quien sea el que
//     esté en BOLT con él (la regla del banco de KM). Salen del odómetro de cada
//     tramo de Flota Viva; un tramo a medias cuenta su parte. Es la cifra EN
//     VIVO: el banco de KM del día cierra con su propia cuenta.
//   · EL ESTADO EN BOLT, el de ahora: de la foto del ahora (la misma que el
//     mapa y Control), de la cuenta suya más reciente.
'use strict';

const repo = require('./portal.repo');
const reparto = require('../../services/flotaViva/repartoTurnos');

/**
 * LOS KM DEL COCHE, pura: de los tramos de su coche que tocan [iniMs, finMs),
 * los km con BOLT (situación efectiva) y fuera (con un decimal).
 */
function kmDe(tramos, iniMs, finMs) {
  let kmBolt = 0, kmFuera = 0;
  for (const t of tramos || []) {
    const a = Math.max(t.desdeMs, iniMs), b = Math.min(t.hastaMs, finMs);
    const dentro = Math.max(0, b - a);
    if (!dentro || t.odoIni == null || t.odoFin == null || !(t.odoFin > t.odoIni)) continue;
    const largo = t.hastaMs - t.desdeMs;
    const km = ((t.odoFin - t.odoIni) / 1000) * (largo > 0 ? dentro / largo : 1);
    if (t.efectivo) kmBolt += km; else kmFuera += km;
  }
  return { kmBolt: Math.round(kmBolt * 10) / 10, kmFuera: Math.round(kmFuera * 10) / 10 };
}

const ddmm = iso => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/**
 * LAS HORAS DE SU TURNO, para la pantalla: el turno (nombre, ventana y cuándo
 * vuelve a cero) y viaje, espera, descanso, trabajando y la utilización. Puro.
 */
function delTurno(t) {
  if (!t) return { turno: null };
  const noche = t.turno === 'noche';
  const sigue = reparto.sumarDias(t.fecha, 1);
  const trabajando = (t.viajeSeg || 0) + (t.esperaSeg || 0);
  return {
    turno: {
      clave: t.clave, turno: t.turno, fecha: t.fecha, nn: !!t.nn, iniMs: t.iniMs, finMs: t.finMs,
      nombre: noche ? 'Turno de noche' : 'Turno de día',
      ventana: noche ? `de las 12:00 del ${ddmm(t.fecha)} a las 12:00 del ${ddmm(sigue)}` : `del ${ddmm(t.fecha)}, de 00:00 a 23:59`,
      reinicio: noche ? `Vuelve a cero el ${ddmm(sigue)} a las 12:00.` : `Vuelve a cero a las 00:00 del ${ddmm(sigue)}.`,
    },
    viaje: t.viajeSeg || 0, espera: t.esperaSeg || 0, descanso: t.descansoSeg || 0, trabajando,
    utilizacion: trabajando > 0 ? Math.round(((t.viajeSeg || 0) / trabajando) * 100) : null,
  };
}

/** Su estado de BOLT de ahora: de sus cuentas, la de la noticia más reciente. */
async function estadoBolt(uuids) {
  if (!uuids.length) return null;
  let f;
  try { f = await require('../../services/flotaViva/ahora').foto(); }
  catch (e) { console.error('❌ [Portal] estado de BOLT:', e.message); return null; }
  const suyos = uuids.map(u => (f.porConductor || new Map()).get(u)).filter(Boolean);
  if (!suyos.length) return { situacion: 'desconectado', etiqueta: 'Desconectado', desdeMs: null };
  const t = x => (x.desde ? new Date(x.desde).getTime() : 0);
  const x = suyos.sort((a, b) => Number(!!b.conectado) - Number(!!a.conectado) || t(b) - t(a))[0];
  return { situacion: x.situacion || 'otro', etiqueta: x.etiqueta || 'Sin clasificar', desdeMs: x.desde ? t(x) : null };
}

/**
 * EL CRONÓMETRO: { ahoraMs, bolt, sinCuentaBolt, turno, viaje, espera,
 * descanso, trabajando, utilizacion } siempre (turno null si no se han podido
 * leer las horas), y del coche { puede, vinculado, matricula, desde, inicioMs,
 * conCoche (s), kmBolt, kmFuera }.
 */
async function cronometro(persona, { ahoraMs = Date.now() } = {}) {
  const [coche, enCurso] = await Promise.all([
    require('./portal.coche').estado(persona),
    reparto.enCursoDe(persona.id, { ahoraMs }).catch(e => { console.error('❌ [Portal] las horas del turno:', e.message); return null; }),
  ]);
  const uuids = enCurso ? enCurso.cuentas : await repo.cuentasBolt(persona.id);
  const base = { ahoraMs, bolt: await estadoBolt(uuids), sinCuentaBolt: !uuids.length, ...delTurno(enCurso) };
  if (!coche.puede) return { ...base, puede: false, aviso: coche.aviso };
  if (!coche.vinculado || !coche.inicioSeg) return { ...base, puede: true, vinculado: false };
  const inicioMs = coche.inicioSeg * 1000;
  const tramos = await repo.tramosDelCoche({ matricula: coche.matricula, desdeMs: inicioMs, hastaMs: ahoraMs });
  return {
    ...base, puede: true, vinculado: true, matricula: coche.matricula, desde: coche.desde, oficina: !!coche.oficina,
    inicioMs, conCoche: Math.max(0, Math.round((ahoraMs - inicioMs) / 1000)), ...kmDe(tramos, inicioMs, ahoraMs),
  };
}

module.exports = { cronometro, kmDe, delTurno, estadoBolt };
