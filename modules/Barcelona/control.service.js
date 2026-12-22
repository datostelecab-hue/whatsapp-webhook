// ============================================================
// BARCELONA · CONTROL · SERVICIO — lee lo de Barcelona y arma «En directo»
// ============================================================
// Camilo, 21/12/2026: la primera versión del Control de Barcelona, «En directo»
// más la llamada y el «No saldrá». Aquí solo se lee y se comprueba; las
// cuentas, en barcelona.control.js (puro), con las reglas del cockpit de Madrid.
//
//   directo()   el plan de hoy contra los apuntes de BOLT, con las marcas y las
//               llamadas de la jornada (las de Barcelona: db/335) y de cuándo
//               son los datos (BOLT de Barcelona entra cada 10 minutos)
//   ahora()     qué hace cada cuenta ahora, con la forma de control.ahora de Madrid
//   apuntarLlamada, marcarNoSale, quitarNoSale, historialLlamadas
//               los de Madrid (modules/Control/control.service) con la sede de
//               aquí, después de comprobar que la persona es de Barcelona
//   historico, historicoExcel, historicoPdf (21/12/2026)
//               el parte de un día con la cuenta de Madrid: el «En directo» de
//               aquí de ese día y las llamadas de aquí, por el servicio de Control
//
// LAS LLAMADAS Y EL «NO SALDRÁ» LLEVAN SU SEDE (db/335). Barcelona entra por el
// servicio de Control de Madrid, nunca por sus repositorios (regla de capas).
// Sin db/335 se ve todo (sin marcas ni llamadas) y al apuntar sale el aviso de
// Control tal cual: «Falta aplicar db/335…».
//
// UNA LECTURA PARA TODOS. El resultado de directo() se guarda 20 s y, mientras
// se lee, quien llega espera a la misma lectura: varias personas con la
// pantalla abierta no repiten las consultas. Cada escritura lo vacía.

const repo = require('./barcelona.repo');
const B = require('./barcelona.service');
const H = require('./barcelona.horas');
const C = require('./barcelona.control');
const plantilla = require('./plantilla.repo');
const R = require('../../services/flotaViva/repartoTurnos');
// Quién está conectado ahora, por la API v2 de BOLT: el sondeo de la sede.
const enLinea = require('../../services/flotaViva/enLinea');
// La puerta de Control de Madrid: las marcas, las llamadas y sus catálogos.
const control = require('../Control/control.service');

const SEDE = 'barcelona';
const DE_LA_SEDE = { sede: SEDE };
const MS_DIA = 86400000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
// Los ratos que hacen falta: el trabajo (las horas) y el descanso (aparte).
const CON_DESCANSO = new Set(['viaje', 'espera', 'descanso']);
// Lo que se guarda directo() y el ahora.
const MEMORIA_MS = 20000;
const MEMORIA_AHORA_MS = 15000;

/** Un error que la pantalla enseña tal cual: un 400 que no ensucia el registro. */
function aviso(texto) {
  const e = new Error(texto);
  e.estado = 400;
  return e;
}

/** Sin una de las lecturas, la pantalla sale igual con lo demás (y lo dice). */
const sinEsto = (que, vacio) => e => {
  console.error(`⚠️  [Barcelona · Control] ${que}: ${e.message}`);
  return vacio;
};

// ── Lo que hace falta para pintar la pantalla ──────────────────────────────

const BASE = '/barcelona/control';
// Del menú de Control, lo que hay aquí: «En directo» y, desde el 21/12/2026, el
// «Histórico». El resto de pestañas de Madrid no existe en Barcelona.
const PESTANAS_NAV = ['directo', 'historico'];

/**
 * LA PANTALLA DE MADRID, COLGADA DE /barcelona/control (etapa 2 del plan): los
 * catálogos de Control (los mismos motivos de «No saldrá» y el mismo buzón de
 * resultados) y lo de Barcelona. Sin J, −J, Slack, trazos ni avisos del coche;
 * sin las columnas de km ni la de aceptados; sin TodoTurno; el ahora cada 60 s
 * (BOLT de Barcelona entra cada 10 minutos) y del menú de Control «En directo»
 * e «Histórico».
 */
const paraLaPantalla = () => ({
  ...control.paraLaPantalla(),
  base: BASE,
  sedeNombre: 'Barcelona',
  // Sin campañas. Lo apuntado aquí sí sale en su Histórico y en su call center
  // (21/12/2026): los textos de la llamada y del «No saldrá» ya lo pueden decir.
  puede: { j: false, menosJ: false, slack: false, trazos: false, incidencias: false, historico: true, campanas: false },
  columnas: { km: false, aceptados: false },
  pestanas: ['dia', 'noche', 'nn'],
  // Cada 10 s, como Madrid: desde el 21/12/2026 el ahora sale de la v2 (en
  // directo). Sin ella sale de los apuntes, guardado 15 s: no carga la base.
  refrescoAhoraMs: 10000,
  pestanasNav: PESTANAS_NAV,
});

/**
 * LO QUE EL HISTÓRICO DE AQUÍ NO TIENE (21/12/2026), lo mismo para la
 * pantalla, el Excel y el PDF: ni J (horas presuntas ni aprobadas), ni Slack,
 * ni km ni trazos (el odómetro de Mapon no se ingiere para Barcelona), ni
 * rechazos, ni alertas de franja, ni coches sin conductor (salen de Flota viva).
 */
const PUEDE_HISTORICO = Object.freeze({
  j: false, slack: false, km: false, rechazos: false, trazos: false, franjas: false, sinConductor: false,
});

/** La pantalla del Histórico de Madrid (controlHistorico.ejs), colgada de aquí. */
const paraElHistorico = () => ({
  base: BASE,
  sedeNombre: 'Barcelona',
  puede: { ...PUEDE_HISTORICO },
  pestanasNav: PESTANAS_NAV,
  hoy: C.jornadaDe(Date.now()),
});

// ── El ahora: la API v2 si está al día; si no, los apuntes ─────────────────

/**
 * LAS CUENTAS DE LA SEDE, para comprobar que la lista de la v2 habla de ellas.
 * Se guardan unos minutos: el ahora se pide cada 10 s y no puede leer la base
 * cada vez. directo() las pone al día cada vez que las lee.
 */
const CUENTAS_MS = 10 * 60 * 1000;
let cuentasGuardadas = null;   // { t, set }
async function cuentasDeLaSede() {
  if (cuentasGuardadas && Date.now() - cuentasGuardadas.t < CUENTAS_MS) return cuentasGuardadas.set;
  const lista = await repo.conductores(SEDE);
  cuentasGuardadas = { t: Date.now(), set: new Set(lista.map(c => c.uuid)) };
  return cuentasGuardadas.set;
}

/**
 * EL AHORA DE BARCELONA (21/12/2026): de la API v2 de BOLT si su lista está al
 * día (su propio sondeo, cada 5 s), y si no, de sus apuntes, que entran cada 10
 * minutos (`deApuntes`, que solo se calcula si hace falta).
 *
 * Una comprobación antes de creerla: los uuid de la v2 son los mismos que los
 * de los apuntes (en Madrid se comprobó; en Barcelona se comprueba aquí). Si la
 * lista trae gente y NINGUNA es una cuenta de la sede, algo no cuadra: se avisa
 * en el log y se sigue con los apuntes, que es lo que había.
 * → { mapa: Map uuid → { situacion, desde, veh } | null, enDirecto }
 */
let avisoUuids = 0;
function ahoraDeLaSede(cuentas, deApuntes) {
  const v = enLinea.deSede(SEDE).vigente();
  if (v) {
    const mapa = H.estadoDeLaV2(v.porUuid);
    const conocidas = cuentas ? [...mapa.keys()].filter(u => cuentas.has(u)).length : mapa.size;
    if (mapa.size < 3 || conocidas > 0) return { mapa, enDirecto: true };
    if (Date.now() - avisoUuids > 15 * 60 * 1000) {
      avisoUuids = Date.now();
      console.warn(`⚠️  [Barcelona · Control] La v2 da ${mapa.size} conectados y ninguno es una cuenta de la sede: el ahora sigue con los apuntes.`);
    }
  }
  return { mapa: deApuntes(), enDirecto: false };
}

// ── De cuándo son los datos ────────────────────────────────────────────────

/**
 * EL ÚLTIMO ACIERTO DE SU INGESTA (services/ingesta, tarea
 * state_logs_otras_sedes): lo que se ve es de esa pasada. Camilo eligió los
 * datos como están, diciendo la hora, y no tocar la ingesta.
 * → { at: ISO | null, minutos: hace cuántos | null }
 */
async function datosDeBolt(ahoraMs) {
  // Solo esa tarea, por su índice: leer el estado de todas costaba más que el
  // resto de directo() junto (21/12/2026).
  const u = await require('../../services/ingesta').ultimoAcierto('state_logs_otras_sedes');
  const at = u ? new Date(u).getTime() : null;
  return { at: at ? new Date(at).toISOString() : null, minutos: at ? Math.max(0, Math.round((ahoraMs - at) / 60000)) : null };
}

// ── En directo ─────────────────────────────────────────────────────────────

const guardados = new Map();   // dia → { t, datos }
const leyendo = new Map();     // dia → la lectura en curso
let vuelta = 0;                // sube con cada escritura: lo leído antes ya no vale

/**
 * EL DÍA QUE SE PIDE (21/12/2026): solo un texto que sea una fecha de verdad y
 * no posterior a la jornada en curso. Lo demás (una lista por `?dia[]=`, el
 * 2026-13-45, un día que no ha llegado) es la jornada en curso: antes daba un
 * 500 o se leía y se guardaba un día imposible. La pantalla nunca manda ?dia.
 */
function diaPedido(dia, ahoraMs) {
  const hoy = C.jornadaDe(ahoraMs);
  return typeof dia === 'string' && ISO.test(dia) && R.sumarDias(dia, 0) === dia && dia <= hoy ? dia : hoy;
}

/** Vacía lo guardado: después de escribir, la siguiente carga vuelve a leer. */
function olvidar() {
  vuelta++;
  guardados.clear();
  leyendo.clear();
}

/**
 * EN DIRECTO: el contrato de enDirecto de Madrid más las llamadas de la jornada
 * y de cuándo son los datos de BOLT. Sin día, la jornada operativa de ahora
 * (de madrugada, la de ayer).
 */
async function directo({ dia } = {}, { maxEdadMs = MEMORIA_MS } = {}) {
  const ahoraMs = Date.now();
  const d = diaPedido(dia, ahoraMs);
  const ya = guardados.get(d);
  // `maxEdadMs`: los avisos de Control aceptan un dato de un par de minutos.
  if (ya && ahoraMs - ya.t < maxEdadMs) return ya.datos;
  if (leyendo.has(d)) return leyendo.get(d);
  const v = vuelta;
  const p = leer(d, ahoraMs)
    .then(datos => {
      if (v === vuelta) {
        guardados.forEach((x, k) => { if (Date.now() - x.t >= MEMORIA_MS) guardados.delete(k); });
        guardados.set(d, { t: Date.now(), datos });
      }
      return datos;
    })
    .finally(() => { if (leyendo.get(d) === p) leyendo.delete(d); });
  leyendo.set(d, p);
  return p;
}

/** Todas las lecturas de una jornada, a la vez, y el armado. */
async function leer(d, ahoraMs) {
  // Los ratos, como el reporte de horas: desde el mediodía de la víspera (la
  // noche de ayer) hasta ahora o el cierre del día (las 12:00 del siguiente).
  // Los apuntes, desde un día antes: el último dice cómo estaba cada uno.
  const iniMs = R.instante(R.sumarDias(d, -1), R.INICIO.noche);
  const finMs = Math.min(ahoraMs, R.cierreDe(d));
  const [bolt, plan, conductores, coches, fichaDe, estructura, promedioDe, marcas, llamadas, datosDe] = await Promise.all([
    Promise.all([repo.apuntesEntre(SEDE, iniMs - MS_DIA, finMs), repo.situaciones()]).catch(sinEsto('los apuntes de BOLT', null)),
    B.planParaHoras(R.sumarDias(d, -1), R.sumarDias(d, 1)).catch(sinEsto('el planificador', null)),
    repo.conductores(SEDE).catch(sinEsto('las cuentas de BOLT', [])),
    repo.coches(SEDE).catch(sinEsto('los coches', [])),
    repo.fichasDeCuentas(SEDE).catch(sinEsto('las fichas de las cuentas', new Map())),
    repo.estructura(SEDE).catch(sinEsto('los cuadrantes', null)),
    B.promedios().catch(sinEsto('los promedios', null)),
    control.marcasDelDia(d, DE_LA_SEDE).catch(sinEsto('las marcas', { noSale: new Map(), slack: new Map() })),
    control.llamadasDelDia(d, DE_LA_SEDE).catch(sinEsto('las llamadas', {})),
    datosDeBolt(ahoraMs).catch(sinEsto('de cuándo son los datos', { at: null, minutos: null })),
  ]);
  // El nombre y el teléfono de las fichas: el de la ficha manda sobre el de BOLT.
  const ids = [...new Set(fichaDe.values())];
  const filas = ids.length ? await plantilla.fichas(ids).catch(sinEsto('los teléfonos de las fichas', [])) : [];
  const fichas = new Map(filas.map(f => [Number(f.id), { nombre: String(f.nombre_completo || '').trim(), telefono: f.telefono || '' }]));

  // Las cuentas recién leídas, también para el ahora de cada 10 s.
  const cuentas = new Set((conductores || []).map(c => c.uuid));
  if ((conductores || []).length) cuentasGuardadas = { t: Date.now(), set: cuentas };

  // Las horas, de los apuntes (los del reporte). El ahora, de la v2 si está al
  // día; si no, de esos mismos apuntes.
  let ivs = null, deApuntes = () => null;
  if (bolt) {
    const [apuntes, mapa] = bolt;
    const situacionDe = e => mapa.get(e) || 'otro';
    ivs = H.intervalos(apuntes, situacionDe, iniMs, finMs, { situaciones: CON_DESCANSO });
    deApuntes = () => H.estadoAhora(apuntes, situacionDe, ahoraMs);
  }
  const { mapa: ahora, enDirecto } = ahoraDeLaSede(cuentas, deApuntes);
  const armado = C.armar({ dia: d, ahoraMs, plan, ivs, ahora, conductores, coches, fichaDe, fichas, promedioDe, marcas, estructura });
  // Las J no existen aquí todavía: `justificados` va vacío. `enDirecto` le dice
  // a la pantalla que el ahora es de BOLT al momento y que lo de los 10 minutos
  // es solo lo de las horas.
  return { ...armado, llamadas, justificados: {}, datosDe: { ...datosDe, enDirecto } };
}

// ── El ahora ───────────────────────────────────────────────────────────────

let ahoraGuardado = null;   // { t, datos }

/**
 * QUÉ HACE CADA CUENTA AHORA, para refrescar la pantalla sin pedirlo todo:
 * { at, conductores: { uuid: [situacion, desde] } }, como control.ahora de
 * Madrid. De los apuntes de las últimas horas (más allá del tope de 6 h, un
 * trabajo sin apuntes ya es desconectado: barcelona.horas.estadoAhora).
 */
async function ahora() {
  const ahoraMs = Date.now();
  // CON LA v2 AL DÍA (21/12/2026): de memoria, sin tocar la base. Si su lista no
  // habla de las cuentas de la sede, se sigue como antes, con los apuntes.
  if (enLinea.deSede(SEDE).vigente()) {
    const cuentas = await cuentasDeLaSede().catch(() => null);
    const { mapa, enDirecto } = ahoraDeLaSede(cuentas, () => null);
    if (enDirecto) {
      const conductores = {};
      mapa.forEach((x, uuid) => { conductores[uuid] = [x.situacion, x.desde != null ? new Date(x.desde).toISOString() : null]; });
      return { at: new Date(ahoraMs).toISOString(), conductores, enDirecto: true };
    }
  }
  if (ahoraGuardado && ahoraMs - ahoraGuardado.t < MEMORIA_AHORA_MS) return ahoraGuardado.datos;
  const [apuntes, mapa] = await Promise.all([
    repo.apuntesEntre(SEDE, ahoraMs - (H.TOPE_H + 1) * 3600000, ahoraMs + 1),
    repo.situaciones(),
  ]);
  const conductores = {};
  H.estadoAhora(apuntes, e => mapa.get(e) || 'otro', ahoraMs)
    .forEach((x, uuid) => { conductores[uuid] = [x.situacion, new Date(x.desde).toISOString()]; });
  const datos = { at: new Date(ahoraMs).toISOString(), conductores };
  ahoraGuardado = { t: ahoraMs, datos };
  return datos;
}

// ── Lo que se apunta ───────────────────────────────────────────────────────

/**
 * ¿ES DE BARCELONA? Tiene una cuenta de BOLT de la sede enlazada a su ficha, o
 * su ficha es de la sede. Si no, desde aquí no se le apunta nada: el Control de
 * Barcelona no escribe en las personas de Madrid. → el id de la ficha
 */
async function deBarcelona(conductorId) {
  const id = Number(conductorId);
  if (!Number.isInteger(id) || id <= 0) throw aviso('Falta el conductor');
  const [cuentas, fichas] = await Promise.all([repo.cuentasDeFicha(SEDE, id), plantilla.fichas([id])]);
  if (cuentas.length || (fichas[0] && fichas[0].sede === SEDE)) return id;
  throw aviso('Esa persona no es de Barcelona.');
}

/** La llamada, en llamada_seguimiento con la sede de Barcelona. */
async function apuntarLlamada(b = {}, usuario, usuarioId) {
  await deBarcelona(b.conductorId);
  const r = await control.apuntarLlamada(b, usuario, usuarioId, DE_LA_SEDE);
  olvidar();
  return r;
}

/** El «No saldrá» (los seis motivos de Madrid y el comentario), con la sede de Barcelona. */
async function marcarNoSale(b = {}, usuario, usuarioId) {
  await deBarcelona(b.conductorId);
  const r = await control.marcarNoSale(b, usuario, usuarioId, DE_LA_SEDE);
  olvidar();
  return r;
}

/** Quita el «No saldrá» de Barcelona de esa persona (el de Madrid no se toca desde aquí). */
async function quitarNoSale(b = {}, usuario, usuarioId) {
  await deBarcelona(b.conductorId);
  const r = await control.quitarNoSale(b, usuario, usuarioId, DE_LA_SEDE);
  olvidar();
  return r;
}

/** Toda su historia de llamadas: la de una persona no se filtra por sede (db/335). */
async function historialLlamadas(conductorId) {
  return control.historialLlamadas(await deBarcelona(conductorId));
}

// ── El Histórico (21/12/2026) ──────────────────────────────────────────────
// La cuenta del parte es la de Madrid (modules/Control/historico.service.armar):
// aquí solo se le dice de dónde sale el «En directo» de un día (el de aquí, que
// ya acepta días cerrados y da el contrato del cockpit) y lo que no hay. Las
// llamadas las lee el servicio de Control con la sede de aquí (db/335).
const DEL_HISTORICO = Object.freeze({ ...DE_LA_SEDE, directo: d => directo({ dia: d }), puede: PUEDE_HISTORICO });

/** El parte de un día cerrado o del de hoy (otro día pedido es el de hoy, como en directo()). */
const historico = dia => control.historico(diaPedido(dia, Date.now()), DEL_HISTORICO);

/**
 * El Excel del Histórico: un día, o de `desde` a `hasta` (como mucho 7, el tope
 * de Madrid). Cada fecha, comprobada como un día de directo(): la que no ha
 * llegado es la de hoy.
 */
function historicoExcel({ dia, desde, hasta } = {}) {
  const ahoraMs = Date.now();
  const arranque = diaPedido(desde || dia, ahoraMs);
  const fin = hasta ? diaPedido(hasta, ahoraMs) : arranque;
  return control.historicoExcel({ desde: arranque, hasta: fin }, DEL_HISTORICO);
}

/** El informe de salidas en PDF de un turno (dia, noche o todo). */
const historicoPdf = ({ dia, turno } = {}) =>
  control.historicoPdf({ dia: diaPedido(dia, Date.now()), turno }, DEL_HISTORICO);

module.exports = {
  SEDE, paraLaPantalla, paraElHistorico, directo, ahora, apuntarLlamada, marcarNoSale, quitarNoSale, historialLlamadas,
  historico, historicoExcel, historicoPdf,
  // Para las pruebas: vaciar lo guardado entre una y otra.
  _olvidar: () => { olvidar(); ahoraGuardado = null; cuentasGuardadas = null; avisoUuids = 0; },
};
