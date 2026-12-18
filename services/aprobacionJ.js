// ============================================================
// QUIÉN APRUEBA CADA J — las dos aprobaciones (db/334, 18/12/2026)
// ============================================================
// Camilo, 18/12/2026: las J que ponen los controladores (desde la bitácora o
// desde Control, da igual) las aprueba el jefe de control; las suyas nacen
// aprobadas por él; y después se reaprueban por encima (dirección de
// operaciones o jefe de planificación). En el chat: las de Taller y las de
// RR. HH. también las aprueba el jefe de control; las de RR. HH. las reaprueba
// administración de personal y nómina; la J cuenta con la primera aprobación.
//
// · LA PRIMERA APROBACIÓN es la de siempre (aprobado_at): con ella la J cuenta
//   en la bitácora y en la nómina. La hace quien tiene la función «Aprueba las J
//   de <tipo>» de Organización (j_trafico, j_bolt, j_companero, j_taller,
//   j_rrhh). Hoy, todas, uno de los dos jefes de control.
// · LA REAPROBACIÓN (reaprobado_at) es la de encima: confirma o rechaza una J
//   que ya cuenta (rechazada, sale de la bitácora y de la nómina). La hace quien
//   tiene «Reaprueba las J» (j_reaprueba: Tráfico, BOLT, Por compañero y
//   Taller; de su puesto, la dirección de operaciones y el jefe de
//   planificación) o «Reaprueba las J de RR. HH.» (j_reaprueba_rrhh;
//   administración de personal y nómina). Solo para las J
//   del 01/12/2026 en adelante (REAPROBAR_DESDE).
// · QUIEN LA PONE Y LA APRUEBA no espera a nadie en ese paso: la suya nace
//   aprobada. Lo mismo al editarla o al rehacerla.
// · QUIEN REAPRUEBA PUEDE APROBAR DIRECTAMENTE: si aprueba (o pone) una J de un
//   tipo que reaprueba, queda aprobada y reaprobada a la vez.
// · RECHAZAR: una pendiente, quien la aprueba; una ya aprobada, solo quien la
//   reaprueba.
//
// La llave '/justificantes' sigue diciendo quién ENTRA en la pantalla; lo que
// cada uno puede aprobar lo dice su función, también por el asistente de IA.
// Una función se mira EN LA PERSONA (services/organizacion.js): ni el
// superadmin ni el desarrollador la tienen por su rol.
'use strict';

const repo = require('./repo/justificantes');
const organizacion = require('./organizacion');

/** La primera aprobación de cada tipo de J: su función. */
const PRIMERA = { trafico: 'j_trafico', bolt: 'j_bolt', companero: 'j_companero', taller: 'j_taller', rrhh: 'j_rrhh' };
/** La reaprobación de cada tipo de J: su función. */
const REAPRUEBA = { trafico: 'j_reaprueba', bolt: 'j_reaprueba', companero: 'j_reaprueba', taller: 'j_reaprueba', rrhh: 'j_reaprueba_rrhh' };
const TIPOS = Object.keys(PRIMERA);

const error = (msg, status = 403) => Object.assign(new Error(msg), { status });
const etiqueta = tipo => (repo.TIPOS_J.find(t => t.codigo === tipo) || {}).etiqueta || tipo;
// Como guardarPorId: sin tipo válido, Tráfico.
const tipoDe = t => (TIPOS.includes(String(t || '').trim()) ? String(t).trim() : 'trafico');

/**
 * Lo que una persona puede hacer con las J: los tipos que aprueba (también los
 * que reaprueba: puede aprobar directamente) y los que reaprueba.
 * → { aprueba: ['trafico', …], reaprueba: [ … ] }
 */
async function quePuede(usuarioId) {
  const f = await organizacion.funcionesDe(usuarioId);
  return {
    aprueba: TIPOS.filter(t => f.has(PRIMERA[t]) || f.has(REAPRUEBA[t])),
    reaprueba: TIPOS.filter(t => f.has(REAPRUEBA[t])),
  };
}

/** En qué pasos nace aprobada una J de este tipo que pone esta persona. */
async function alPoner(usuarioId, tipo) {
  if (!usuarioId) return { primera: false, reaprueba: false };
  const p = await quePuede(usuarioId);
  const t = tipoDe(tipo);
  return { primera: p.aprueba.includes(t), reaprueba: p.reaprueba.includes(t) };
}

/**
 * PONER (o editar) la J de un día: lo que antes era repo.guardarPorId, con las
 * aprobaciones de quien la pone. Lo usan la bitácora, Control y Ausencias.
 */
async function guardar(datos) {
  const aprueba = await alPoner(datos && datos.usuarioId, datos && datos.tipo);
  return repo.guardarPorId({ ...datos, aprueba });
}

async function laJ(id) {
  const j = await repo.una(id);
  if (!j) throw error('Esa J no existe', 404);
  return j;
}

/** La primera aprobación. Quien también la reaprueba la deja aprobada del todo. */
async function aprobar(id, usuarioId, origen = 'justificantes') {
  const j = await laJ(id);
  if (j.estado !== 'pendiente') throw error('Esa J no está pendiente (ya se aprobó, se rechazó, o no existe)', 400);
  const p = await quePuede(usuarioId);
  if (!p.aprueba.includes(j.tipo)) {
    throw error(`Aprobar las J de ${etiqueta(j.tipo)} no te toca: es de quien tiene esa función en Organización.`);
  }
  return repo.aprobar(id, { usuarioId, origen, tipo: j.tipo, reaprobar: p.reaprueba.includes(j.tipo) });
}

/** La reaprobación: confirma una J que ya cuenta. */
async function reaprobar(id, usuarioId, origen = 'justificantes') {
  const j = await laJ(id);
  if (!j.porReaprobar) {
    throw error('Esa J no está por reaprobar (aún no se aprobó, ya se reaprobó, se rechazó, o es de antes del 01/12/2026)', 400);
  }
  const p = await quePuede(usuarioId);
  if (!p.reaprueba.includes(j.tipo)) {
    throw error(`Reaprobar las J de ${etiqueta(j.tipo)} no te toca: es de quien tiene esa función en Organización.`);
  }
  return repo.reaprobar(id, { usuarioId, origen, tipo: j.tipo });
}

/** Rechazarla: una pendiente, quien la aprueba; una ya aprobada, quien la reaprueba. */
async function rechazar(id, usuarioId, motivo, origen = 'justificantes') {
  const j = await laJ(id);
  if (j.estado === 'rechazada') throw error('Esa J ya está rechazada', 400);
  const p = await quePuede(usuarioId);
  if (j.estado === 'pendiente' ? !p.aprueba.includes(j.tipo) : !p.reaprueba.includes(j.tipo)) {
    throw error(j.estado === 'pendiente'
      ? `Rechazar las J de ${etiqueta(j.tipo)} no te toca: es de quien las aprueba.`
      : `Esta J ya está aprobada: rechazarla es de quien reaprueba las J de ${etiqueta(j.tipo)}.`);
  }
  return repo.rechazar(id, { usuarioId, motivo, origen, tipo: j.tipo });
}

/** Rehacer una rechazada: nace otra, con las aprobaciones de quien la rehace. */
const rehacer = (id, usuarioId, datos) =>
  repo.rehacer(id, { ...(datos || {}), usuarioId, aprueba: tipo => alPoner(usuarioId, tipo) });

/** Cuántas J le esperan a esta persona: el número del menú. */
async function cuantasPara(usuarioId) {
  const p = await quePuede(usuarioId);
  return repo.cuantasPara(p);
}

module.exports = {
  PRIMERA, REAPRUEBA, REAPROBAR_DESDE: repo.REAPROBAR_DESDE,
  quePuede, alPoner, guardar, aprobar, reaprobar, rechazar, rehacer, cuantasPara,
};
