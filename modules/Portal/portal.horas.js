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
//   · HORAS TRABAJANDO, la utilización y el descanso:
//     LO QUE LLEVA EN SU TURNO EN CURSO, tenga o no coche vinculado. La ventana y
//     el reparto son los de todo el ERP (services/flotaViva/repartoTurnos.js,
//     `enCursoDe`): el de día de 00:00 a 24:00, el de noche de 12:00 a 12:00;
//     su turno sale del cuadrante y, sin plan, de la hora a la que empezó
//     (antes de las 12:00, día). Con sus cuentas de BOLT y las que tenga
//     prestadas; cada segundo una vez. Al acabar la ventana vuelve a cero.
//   · HORAS TRABAJANDO CON EL 75 % (02/12/2026). Camilo: «las otras tarjetas
//     (viaje, espera, espera fuera M-30, descanso/desconectado) queden con las
//     horas tal cual salen en BOLT, pero la principal debe de estar ya calculada
//     exigiendo al menos 75% de utilización y que ese sea su tiempo trabajando».
//     Es viaje + espera de BOLT MENOS la espera que la nómina le quitaría
//     (nominas.esperaQuitada, con utilUmbral y utilExigida de nomina_config):
//     con 2 h de viaje y 4 de espera, 2 h 40 min (= 2 / 0,75), no 6 h. Quien ya
//     llega al 75 % no pierde nada. El viaje, la espera, la utilización (la de
//     BOLT, viaje / (viaje + espera)), la barra y las tarjetas no cambian.
//   · LAS TARJETAS (01/12/2026, portal.tarjetas.js): viaje con sus km de BOLT,
//     espera dentro y fuera de la M-30 con sus km y las ofertas que no cogió, y
//     descanso/desconectado con los km por fuera. Del mismo turno.
//   · HORAS CON EL COCHE: desde que lo vinculó (el turno abierto de fichaje).
//   · Los KM van en las tarjetas, del turno (01/12/2026). Antes había un bloque
//     «Tus km con el coche» desde que lo vinculó (con BOLT y fuera); lo
//     sustituyen los km de cada tarjeta. Los de Mapon, con la cuenta de la casa
//     (rutas.kmDeCocheEnGrupos), nunca con el odómetro apuntado en cada tramo.
//   · EL ESTADO EN BOLT, el de ahora: de la foto del ahora (la misma que el
//     mapa y Control), de la cuenta suya más reciente.
'use strict';

const repo = require('./portal.repo');
const reparto = require('../../services/flotaViva/repartoTurnos');
const nominas = require('../Nominas/nominas.service');

const ddmm = iso => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/**
 * LAS HORAS DE SU TURNO, para la pantalla: el turno (nombre, ventana y cuándo
 * vuelve a cero), viaje, espera y descanso de BOLT, la utilización (la de BOLT),
 * `trabajando` con el recorte del 75 % de la nómina y `exigida` (ese 75, en %).
 * Puro: la config de la nómina se le pasa (sin ella, la de por defecto).
 */
function delTurno(t, cfg = nominas.DEFAULTS) {
  if (!t) return { turno: null };
  const noche = t.turno === 'noche';
  const sigue = reparto.sumarDias(t.fecha, 1);
  const viaje = t.viajeSeg || 0, espera = t.esperaSeg || 0;
  const enBolt = viaje + espera;
  const trabajando = Math.round(enBolt - nominas.esperaQuitada(viaje, espera, enBolt, cfg));
  return {
    turno: {
      clave: t.clave, turno: t.turno, fecha: t.fecha, nn: !!t.nn, iniMs: t.iniMs, finMs: t.finMs,
      nombre: noche ? 'Turno de noche' : 'Turno de día',
      ventana: noche ? `de las 12:00 del ${ddmm(t.fecha)} a las 12:00 del ${ddmm(sigue)}` : `del ${ddmm(t.fecha)}, de 00:00 a 23:59`,
      reinicio: noche ? `Vuelve a cero el ${ddmm(sigue)} a las 12:00.` : `Vuelve a cero a las 00:00 del ${ddmm(sigue)}.`,
    },
    viaje, espera, descanso: t.descansoSeg || 0, trabajando,
    utilizacion: enBolt > 0 ? Math.round((viaje / enBolt) * 100) : null,
    exigida: Math.round(cfg.utilExigida * 100),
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
 * descanso, trabajando, utilizacion, exigida, tarjetas } siempre (turno y tarjetas null
 * si no se han podido leer), y del coche { puede, vinculado, matricula, desde,
 * inicioMs, conCoche (s) }.
 */
async function cronometro(persona, { ahoraMs = Date.now() } = {}) {
  const [coche, enCurso, cfg] = await Promise.all([
    require('./portal.coche').estado(persona),
    reparto.enCursoDe(persona.id, { ahoraMs }).catch(e => { console.error('❌ [Portal] las horas del turno:', e.message); return null; }),
    // El 75 % es el del panel de Nóminas; si no se puede leer, el de por defecto.
    nominas.leerConfig().catch(e => { console.error('❌ [Portal] la config de la nómina:', e.message); return nominas.DEFAULTS; }),
  ]);
  const uuids = enCurso ? enCurso.cuentas : await repo.cuentasBolt(persona.id);
  const [bolt, tarjetas] = await Promise.all([
    estadoBolt(uuids),
    require('./portal.tarjetas').tarjetasDe(persona, enCurso, { ahoraMs })
      .catch(e => { console.error('❌ [Portal] las tarjetas de Mis horas:', e.message); return null; }),
  ]);
  const base = { ahoraMs, bolt, sinCuentaBolt: !uuids.length, ...delTurno(enCurso, cfg), tarjetas };
  if (!coche.puede) return { ...base, puede: false, aviso: coche.aviso };
  if (!coche.vinculado || !coche.inicioSeg) return { ...base, puede: true, vinculado: false };
  const inicioMs = coche.inicioSeg * 1000;
  return {
    ...base, puede: true, vinculado: true, matricula: coche.matricula, desde: coche.desde, oficina: !!coche.oficina,
    inicioMs, conCoche: Math.max(0, Math.round((ahoraMs - inicioMs) / 1000)),
  };
}

module.exports = { cronometro, delTurno, estadoBolt };
