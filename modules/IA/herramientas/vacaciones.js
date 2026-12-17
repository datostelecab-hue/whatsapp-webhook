// ============================================================
// LAS HERRAMIENTAS DE LA IA · VACACIONES (MCP, etapa 1: solo lectura)
// ============================================================
// Las cuatro preguntas de vacaciones que hace la oficina, cada una con la
// función que ya pinta su pantalla y con la llave de esa pantalla:
//
//   saldo_vacaciones        la ficha de /vacaciones de UN conductor     '/vacaciones'
//   simular_vacaciones      «Simular vacaciones» de esa ficha            '/vacaciones'
//   vacaciones_programadas  «Vacaciones por meses» de la bitácora        '/bitacora'
//   mis_vacaciones          /mis-vacaciones de quien pregunta            libre: cada uno lo suyo
//
// SOLO MADRID. El saldo de los conductores sale de conductor_periodo_empleo, y
// los contratos de Barcelona van aparte (sede_contrato, db/319) a propósito:
// allí el ERP no lleva vacaciones. Una ficha de Barcelona no da error: la
// herramienta dice que no lleva saldo y por qué (`vacaciones.sinSaldoPorque`),
// igual que con los de ETT o quien no tiene contrato este año. La bitácora
// también es solo de Madrid (empleo_vigente es de Madrid).
//
// LO QUE NO SALE, aunque la pantalla lo tenga (lista blanca en cada herramienta):
//   · el DNI, el motivo de la baja en la empresa y el motivo de cada tramo
//     (texto libre: puede llevar nombres, casos médicos o celdas del Excel);
//   · quién puso cada tramo o resolvió cada petición («textos sin nombres»);
//   · el TIPO de cada permiso del convenio (fallecimiento, hospitalización de un
//     familiar…) y el saldo de permisos del convenio: es de Plantilla
//     ('/plantilla'), no de vacaciones;
//   · de los solapes con una baja, las fechas de la baja y la nota: solo cuántos
//     días hay por decidir y cuántos se decidieron;
//   · en el simulador, el día a día (qué tenía puesto cada día diría «baja
//     médica»): solo las cifras y los festivos que caen;
//   · el teléfono y la lista de «quién no tiene vacaciones» de la bitácora;
//   · en las de la oficina, las notas de las peticiones y de los permisos (el
//     motivo de un permiso retribuido puede ser médico) y los ids para escribir.
// Los DÍAS de baja médica que generan vacaciones sí salen, como en la pantalla
// de /vacaciones con la misma llave: son la situación, no el motivo, y sin ellos
// la cuenta del saldo no se puede explicar.
//
// LO QUE SE DEJÓ FUERA DE LA FAMILIA (14/12/2026), y por qué:
//   · la capacidad de la flota (capacidad.revisar): por debajo SELLA la
//     bitácora (escribe) y es de las consultas que más pesan;
//   · los saldos de toda la plantilla y los de toda la oficina: para después
//     (la primera carga a todos de golpe; la segunda la usa una persona);
//   · las solicitudes de vacaciones aún pendientes de los conductores: son
//     tickets de la Ticketera, otra familia con sus subtipos sensibles.
'use strict';

const vacaciones = require('../../Vacaciones/vacaciones.service');
const bitacora = require('../../Operaciones/bitacora.service');
const oficina = require('../../VacacionesOficina/vacacionesOficina.service');
const { fallo, recortar, rango, diasEntre, normalizar } = require('./apoyo');

const FIN = '9999-12-31';
const DIAS_SEMANA = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
const r1 = n => Math.round(Number(n || 0) * 10) / 10;
const r4 = n => Math.round(Number(n || 0) * 10000) / 10000;
// Un conductor libra en sus vacaciones de 2 a 6 días (17/12/2026, db/332); la oficina, dos.
const ESQUEMA_LIBRA = {
  type: 'array', items: { type: 'integer', minimum: 1, maximum: 7 }, minItems: vacaciones.LIBRA_MIN, maxItems: vacaciones.LIBRA_MAX, uniqueItems: true,
  description: `Los días de la semana que libra durante las vacaciones, de ${vacaciones.LIBRA_MIN} a ${vacaciones.LIBRA_MAX} (1 = lunes … 7 = domingo), p. ej. [6, 7] o [5, 6, 7].`,
};
const ESQUEMA_LIBRA_OFICINA = {
  type: 'array', items: { type: 'integer', minimum: 1, maximum: 7 }, minItems: 2, maxItems: 2, uniqueItems: true,
  description: 'Los dos días de la semana que libra durante las vacaciones (1 = lunes … 7 = domingo), p. ej. [6, 7].',
};

/**
 * Los días que libra: distintos, de 1 a 7, ordenados. Un conductor, de 2 a 6
 * (db/332); la oficina, exactamente dos (`{ min: 2, max: 2 }`).
 */
function diasLibra(libra, { min = vacaciones.LIBRA_MIN, max = vacaciones.LIBRA_MAX } = {}) {
  const lista = Array.isArray(libra) ? libra.map(Number) : [];
  const unicos = [...new Set(lista)];
  if (lista.length < min || lista.length > max || unicos.length !== lista.length || unicos.some(n => !Number.isInteger(n) || n < 1 || n > 7)) {
    throw fallo(min === max
      ? '«libra» son dos días distintos de la semana, de 1 (lunes) a 7 (domingo): por ejemplo [6, 7]'
      : `«libra» son de ${min} a ${max} días distintos de la semana, de 1 (lunes) a 7 (domingo): por ejemplo [6, 7] o [5, 6, 7]`);
  }
  return unicos.sort((a, b) => a - b);
}

// ── Conductores: la ficha, o por qué no la hay ──────────────────────────────

const SIN_SALDO = {
  barcelona: n => `${n} es de Barcelona: allí el ERP no lleva saldo de vacaciones (solo de la plantilla propia de Madrid).`,
  ett: n => `${n} es de ETT: sus vacaciones se las da la agencia, así que aquí no lleva saldo.`,
  sin_contrato: n => `${n} no tiene contrato este año (ni de alta ni dado de baja desde el 01/01/2026): no lleva saldo de vacaciones.`,
};

/**
 * Lee la ficha de vacaciones con `leer`. Si falla, pregunta por qué no lleva
 * saldo: una ficha de Barcelona, de ETT o sin contrato es una respuesta normal
 * (la pantalla también lo dice), una que no existe es un fallo para la IA y
 * cualquier otra cosa se queda como error (sin enseñarlo).
 * → { ficha } | { sinSaldo }
 */
async function fichaOMotivo(id, leer) {
  try {
    return { ficha: await leer() };
  } catch (e) {
    if (e && e.paraLaIA) throw e;
    let por = null;
    try { por = await vacaciones.sinSaldoPorque(id); } catch (_) { por = null; }
    if (!por) throw e;
    if (por.motivo === 'no_existe') {
      throw fallo(`No hay ninguna ficha de conductor con el id ${id}: búscala antes por su nombre (buscar_persona).`);
    }
    return { sinSaldo: { sede: 'madrid', conductorId: id, nombre: por.nombre, conSaldo: false, motivo: por.motivo, texto: SIN_SALDO[por.motivo](por.nombre) } };
  }
}

/** Los avisos que la IA tiene que decir con el saldo, para no darlo por lo que no es. */
function avisosDe(f) {
  const out = [];
  if (f.deBaja) out.push(`Se fue el ${f.baja}: el saldo es el de su baja (lo que entra en su finiquito) y no tiene nada programado.`);
  if (f.reglas && f.reglas.sinHistorico) out.push('Falta el historial de BOLT de enero a junio de 2026: los días trabajados solo cuentan desde julio.');
  if (f.festivosPendientes) out.push(`${f.festivosPendientes} festivo(s) aún sin las horas calculadas (o de hoy): cada uno puede sumar un día cuando se calcule.`);
  if (f.festivosSinDatos) out.push(`${f.festivosSinDatos} festivo(s) de antes de julio de 2026 sin datos de horas: no suman.`);
  if (f.deVacacionesHasta) out.push(`Hoy está de vacaciones, hasta el ${f.deVacacionesHasta}.`);
  return out;
}

const tramo = t => ({ desde: t.desde, hasta: t.hasta || null, dias: t.dias });

/** Las tablas de la ficha (fechas y días), sin motivos, sin quién y sin el tipo de permiso. */
function tramosDe(d) {
  const r = (lista, fn) => recortar((lista || []).map(fn), 60);
  return {
    vacaciones: r(d.vacaciones, v => ({ ...tramo(v), disfrutados: v.disfrutados, programados: v.programados,
      libranzas: v.libranzas, sinCuadrante: v.sinCuadrante, libraDias: v.libraDias || null,
      deAntesDe2026: !!v.deAntes, mantenidasEnUnaBaja: !!v.solape, ticket: v.ticket ? v.ticket.codigo || null : null })),
    festivos: r(d.festivos, x => ({ fecha: x.fecha, nombre: x.nombre, estado: x.estado, horas: r1(x.segundos / 3600) })),
    asuntosPropios: r(d.asuntos, x => ({ ...tramo(x), usados: x.usados, programados: x.programados })),
    permisos: r(d.permisos, x => ({ ...tramo(x), dentro: x.dentro, programados: x.programados })),
    paternidadMaternidad: r(d.nacimientos, x => ({ ...tramo(x), dentro: x.dentro, programados: x.programados })),
    libranzasExcepcionales: r(d.libranzasExc, x => ({ ...tramo(x), dentro: x.dentro, programados: x.programados })),
    suspensiones: r(d.suspensiones, x => ({ ...tramo(x), sinGenerar: x.sinGenerar })),
  };
}

/** De los solapes con una baja, solo las cifras: días por decidir y decididos. */
function solapesDe(lista) {
  const suma = estado => (lista || []).filter(x => x.estado === estado).reduce((t, x) => t + (Number(x.dias) || 0), 0);
  return { diasPorDecidir: suma('pendiente'), diasDevueltos: suma('devueltos'), diasMantenidos: suma('mantenidos') };
}

const saldoVacaciones = {
  nombre: 'saldo_vacaciones',
  titulo: 'Saldo de vacaciones de un conductor',
  descripcion:
    'Devuelve el saldo de vacaciones de UN conductor de la plantilla propia de MADRID y de dónde sale cada número, como la ficha de /vacaciones: ' +
    'lo generado (0,084 días por cada día laborado —más de 4 h—, J aprobada, día de baja médica, de permiso o de paternidad, con un tope de 1,85 al mes), ' +
    'los festivos trabajados (más de 6 h) que suman un día cada uno, lo disfrutado (solo los días que le tocaba trabajar), lo programado y el saldo que le quedará, ' +
    'el banco aparte de asuntos propios (2 al año) y, si se pide, el mes a mes y las tablas de tramos. Las cifras son DÍAS de vacaciones, no horas. ' +
    'Úsala para «¿cuántos días le quedan a X?» o «¿por qué tiene ese saldo?». Necesita el id de su ficha: búscalo antes por el nombre (buscar_persona). ' +
    'Quien se fue tiene el saldo a la fecha de su baja. Los de ETT, Barcelona o sin contrato este año no llevan saldo: lo dice con conSaldo=false y el motivo. ' +
    'No sirve para la gente de oficina (mis_vacaciones). Solo lee: no pone, cambia ni aprueba vacaciones.',
  ruta: ['GET', '/vacaciones/api/ficha/:id'],
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      conductor_id: { type: 'integer', minimum: 1, description: 'El id de la ficha del conductor (el de buscar_persona).' },
      incluir_meses: { type: 'boolean', default: true, description: 'El mes a mes: lo que generó cada mes (con su tope), festivos, disfrutadas y el saldo al acabar el mes.' },
      incluir_tramos: { type: 'boolean', default: false, description: 'Las tablas de vacaciones, festivos, asuntos propios, permisos, paternidad, libranzas excepcionales y suspensiones (fechas y días).' },
    },
    required: ['conductor_id'],
    additionalProperties: false,
  },
  async ejecutar(args) {
    const id = args.conductor_id;
    const r = await fichaOMotivo(id, () => vacaciones.ficha(id, { permisosConvenio: false }));
    if (r.sinSaldo) return r.sinSaldo;
    const f = r.ficha;
    const g = f.reglas || {};
    const out = {
      sede: 'madrid', conSaldo: true,
      conductorId: Number(f.id), nombre: f.nombre, contrato: f.contrato, alta: f.alta, hoy: f.hoy,
      calculadoA: f.corte, deBaja: !!f.deBaja, baja: f.baja || null,
      inicio: f.inicio, desdeElAlta: !!f.desdeElAlta,
      saldo: f.saldo, generadas: f.generadas, festivosSuman: f.festivosSuman, disfrutadas: f.disfrutadas,
      programadas: f.programadas, saldoTras: f.saldoTras, deVacacionesHasta: f.deVacacionesHasta || null,
      diasNaturales: f.diasNaturales, diasQueGeneran: f.diasQueGeneran, diasLaborados: f.diasLaborados,
      diasJustificados: f.diasJustificados, diasBaja: f.diasBaja, diasBajaSupuestos: f.diasBajaSupuestos,
      diasPermiso: f.diasPermiso, diasNacimiento: f.diasNacimiento, diasSuspension: f.diasSuspension,
      festivosPendientes: f.festivosPendientes, festivosSinDatos: f.festivosSinDatos,
      asuntosPropios: {
        generados: f.asuntosPropios.generados, usados: f.asuntosPropios.usados, programados: f.asuntosPropios.programados,
        saldo: f.asuntosPropios.saldo, saldoTras: f.asuntosPropios.saldoTras, porAnio: f.asuntosPropios.porAnio,
      },
      solapesConUnaBaja: solapesDe(f.solapes),
      reglas: {
        tasaPorDia: g.tasa, topeMes: g.topeMes, cuentaDesde: g.desde, horasDiaLaborado: g.umbralLaborado,
        horasFestivo: g.umbralHoras, festivosPagadosHasta: g.festivosPagadosHasta,
        bajaSinPlaza: g.bajaSinPlaza, sinHistorico: !!g.sinHistorico,
      },
      avisos: avisosDe(f),
    };
    if (args.incluir_meses !== false) {
      out.meses = (f.detalle.meses || []).map(m => ({
        mes: m.mes, laborados: m.laborados, justificados: m.justificados, bajas: m.bajas, bajasSupuestas: m.bajasSupuestas,
        permisos: m.permisos, nacimientos: m.nacimientos, cortos: m.cortos, horas: r1(m.segundos / 3600),
        generan: m.generan, sinTope: m.sinTope, generadas: m.generadas, llegaAlTope: !!m.tope,
        festivos: m.festivos, disfrutadas: m.disfrutadas, saldoFin: m.saldoFin,
      }));
    }
    if (args.incluir_tramos === true) out.tramos = tramosDe(f.detalle);
    return out;
  },
};

const simularVacaciones = {
  nombre: 'simular_vacaciones',
  titulo: 'Simular unas vacaciones de un conductor',
  descripcion:
    'Simula unas vacaciones de UN conductor de la plantilla propia de MADRID sin guardar nada, como el botón «Simular vacaciones» de su ficha: ' +
    'cuántos días naturales son, cuántos libra (sus días de libranza, de 2 a 6, no gastan), cuántos gastaría de verdad (lo que ya son vacaciones no se cuenta dos veces), ' +
    'qué festivos caen y el saldo que le quedaría. Si no se dan los días que libra, usa los del planificador cuando son de 2 a 6; ' +
    'si no, devuelve la propuesta (faltaLibra=true) para que la persona elija. OJO: «quedaria» parte del saldo de HOY y no suma lo que generará hasta esas fechas: ' +
    'no prometas días futuros. No mira la capacidad de la flota ni las fechas bloqueadas, y no pide ni aprueba nada. Necesita el id de la ficha (buscar_persona).',
  ruta: ['GET', '/vacaciones/api/simular/:id'],
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      conductor_id: { type: 'integer', minimum: 1, description: 'El id de la ficha del conductor (el de buscar_persona).' },
      desde: { type: 'string', format: 'date', description: 'Primer día de las vacaciones, AAAA-MM-DD.' },
      hasta: { type: 'string', format: 'date', description: 'Último día, AAAA-MM-DD; como mucho 366 días después del primero.' },
      libra: ESQUEMA_LIBRA,
    },
    required: ['conductor_id', 'desde', 'hasta'],
    additionalProperties: false,
  },
  async ejecutar(args) {
    const id = args.conductor_id;
    const { desde, hasta } = rango(args.desde, args.hasta, 366);
    let libra = args.libra == null ? null : diasLibra(args.libra);
    let libraDe = 'a_mano';
    let propuesta = null;
    if (!libra) {
      // Como paraDecidir: los del planificador, solo si son exactamente dos.
      propuesta = await vacaciones.libranzasSugeridas(id, desde);
      const n = (propuesta.propuestos || []).length;
      if (n >= vacaciones.LIBRA_MIN && n <= vacaciones.LIBRA_MAX) { libra = propuesta.propuestos.map(Number); libraDe = 'planificador'; }
    }
    if (!libra) {
      // Faltan los días que libra: el saldo de hoy y lo que dice el planificador, para que se elijan.
      const r = await fichaOMotivo(id, () => vacaciones.ficha(id, { permisosConvenio: false }));
      if (r.sinSaldo) return r.sinSaldo;
      const f = r.ficha;
      return {
        sede: 'madrid', conSaldo: true, conductorId: Number(f.id), nombre: f.nombre, desde, hasta, hoy: f.hoy,
        faltaLibra: true,
        propuesta: { segunPlanificador: propuesta.segunPlanificador || [], propuestos: propuesta.propuestos || [],
          texto: propuesta.texto, sinPlan: !!propuesta.sinPlan },
        saldo: f.saldo, programadas: f.programadas, saldoTras: f.saldoTras, deBaja: !!f.deBaja,
        texto: 'Para simular hacen falta los días que libra durante las vacaciones, de 2 a 6 (libra = [d, d, …], 1 = lunes … 7 = domingo).',
      };
    }
    const r = await fichaOMotivo(id, () => vacaciones.simular(id, { desde, hasta, libra: libra.join(',') }));
    if (r.sinSaldo) return r.sinSaldo;
    const s = r.ficha;
    const festivos = (s.dias || []).filter(d => d.festivo).map(d => ({ fecha: d.dia, nombre: d.festivo }));
    return {
      sede: 'madrid', conSaldo: true, conductorId: Number(s.id), nombre: s.nombre, desde: s.desde, hasta: s.hasta, hoy: s.hoy,
      naturales: s.naturales, cuentan: s.cuentan, libranzas: s.libranzas, nuevos: s.nuevos,
      yaDeVacaciones: s.yaDeVacaciones, otraAusencia: s.otraAusencia,
      libra: s.libra, diasQueLibra: s.diasQueLibra, libraDe, segunPlanificador: s.segunPlanificador || [], sinPlan: !!s.sinPlan,
      saldo: s.saldo, programadas: s.programadas, saldoTras: s.saldoTras, quedaria: s.quedaria, deBaja: !!s.deBaja,
      festivosDentro: recortar(festivos, 40).filas,
      ...(s.deBaja ? { aviso: 'Ya no está en la empresa: el saldo es el de su baja.' } : {}),
    };
  },
};

// ── La bitácora: quién está de vacaciones ───────────────────────────────────

/** El día del rango con más personas de vacaciones a la vez (días naturales). */
function masALaVez(filas, desde, hasta) {
  let mejor = null;
  const n = diasEntre(desde, hasta);
  for (let i = 0; i <= n; i++) {
    const d = new Date(Date.parse(desde + 'T12:00:00Z') + i * 86400000).toISOString().slice(0, 10);
    const gente = new Set(filas.filter(f => f.desde <= d && (f.hasta || FIN) >= d).map(f => f.conductorId)).size;
    if (gente && (!mejor || gente > mejor.personas)) mejor = { dia: d, personas: gente };
  }
  return mejor;
}

const distintos = lista => [...new Set(lista.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));

const vacacionesProgramadas = {
  nombre: 'vacaciones_programadas',
  titulo: 'Quién está de vacaciones en unas fechas',
  descripcion:
    'Lista quién de la plantilla de MADRID tiene vacaciones puestas en su ficha (ya aprobadas) que pisan un rango de fechas, con su zona y su turno, ' +
    'como «Vacaciones por meses» de la bitácora; opcionalmente de una sola persona, una zona o un turno. Cada tramo dice si está en curso, programado o ya pasó, ' +
    'y cuántos días naturales pisa del rango; arriba, cuántas personas distintas y el día con más gente fuera a la vez. ' +
    'Úsala para «¿quién está de vacaciones la semana que viene?» o «¿quién coincide con X?». Cuenta días NATURALES (no descuenta libranzas: para los días que ' +
    'gasta alguien, saldo_vacaciones o simular_vacaciones), no incluye bajas, permisos ni solicitudes aún pendientes en la Ticketera, solo ve tramos desde el ' +
    '01/06/2026 y solo a quien sigue en la empresa. Lo recién puesto puede tardar hasta 3 minutos en salir.',
  ruta: ['GET', '/bitacora/api/vacaciones'],
  // Lee las vacaciones de toda la plantilla de una vez (con la caché de la bitácora).
  coste: 'alto',
  entrada: {
    type: 'object',
    properties: {
      desde: { type: 'string', format: 'date', description: 'Primer día del rango, AAAA-MM-DD.' },
      hasta: { type: 'string', format: 'date', description: 'Último día, AAAA-MM-DD; si falta, solo «desde». Como mucho 366 días.' },
      conductor_id: { type: 'integer', minimum: 1, description: 'Solo las de esta persona (el id de buscar_persona).' },
      zona: { type: 'string', minLength: 1, maxLength: 80, description: 'Solo las de esta zona (vale un trozo del nombre).' },
      turno: { type: 'string', minLength: 1, maxLength: 40, description: 'Solo las de este turno (vale un trozo del nombre).' },
    },
    required: ['desde'],
    additionalProperties: false,
  },
  async ejecutar(args) {
    const { desde, hasta } = rango(args.desde, args.hasta || args.desde, 366);
    const v = await bitacora.vacaciones();
    const hoy = v.hoy;
    const zona = args.zona ? normalizar(args.zona) : null;
    const turno = args.turno ? normalizar(args.turno) : null;
    const pisan = (v.periodos || []).filter(p => p.desde <= hasta && (p.hasta || FIN) >= desde);
    const filas = pisan
      .filter(p => args.conductor_id == null || Number(p.conductorId) === Number(args.conductor_id))
      .filter(p => !zona || normalizar(p.zona).includes(zona))
      .filter(p => !turno || normalizar(p.turno).includes(turno))
      .map(p => {
        const a = p.desde > desde ? p.desde : desde;
        const b = (p.hasta || FIN) < hasta ? p.hasta : hasta;
        return {
          conductorId: Number(p.conductorId), nombre: p.nombre, zona: p.zona || null, turno: p.turno || null,
          desde: p.desde, hasta: p.hasta || null, sinFechaDeVuelta: !!p.abierta,
          momento: p.hasta && p.hasta < hoy ? 'ya_pasaron' : p.desde > hoy ? 'programadas' : 'en_curso',
          diasEnElRango: diasEntre(a, b) + 1,
        };
      });
    const r = recortar(filas, 120);
    const out = {
      sede: 'madrid', hoy, desde, hasta,
      personas: new Set(filas.map(f => f.conductorId)).size,
      tramos: r.total, recortada: r.recortada,
      masALaVez: masALaVez(filas, desde, hasta),
      vacaciones: r.filas,
    };
    // Una zona o un turno que no casa con nada: los que hay, para volver a preguntar.
    if (!filas.length && pisan.length && (zona || turno)) {
      if (zona) out.zonasEnElRango = distintos(pisan.map(p => p.zona));
      if (turno) out.turnosEnElRango = distintos(pisan.map(p => p.turno));
    }
    if (r.recortada) out.aviso = `Hay ${r.total} tramos y solo salen ${r.filas.length}: pregunta por un rango más corto, una zona o un turno.`;
    return out;
  },
};

// ── La oficina: las mías ────────────────────────────────────────────────────

/**
 * Las funciones de la oficina avisan con un código HTTP (404 «no es de la
 * oficina», 409 «sin fecha de alta»…) y un texto pensado para la persona: ese
 * texto vale para la IA. Lo que no trae código es un fallo de verdad y no se
 * enseña.
 */
async function deLaOficina(fn) {
  try {
    return await fn();
  } catch (e) {
    if (e && e.paraLaIA) throw e;
    if (e && e.status >= 400 && e.status < 500) {
      if (/no es de la oficina/i.test(e.message || '')) {
        throw fallo('Tu usuario no es de la oficina (los conductores no tienen /mis-vacaciones): no hay vacaciones de oficina que enseñar.');
      }
      throw fallo(e.message);
    }
    throw e;
  }
}

const misVacaciones = {
  nombre: 'mis_vacaciones',
  titulo: 'Mis vacaciones (oficina)',
  descripcion:
    'Las vacaciones de la persona de OFICINA que está usando el asistente, como /mis-vacaciones: lo que tiene para usar hoy (saldo), lo generado ' +
    '(1,84 por cada mes completo y el promedio por día del horario el mes en curso), lo gastado, lo programado y lo pedido, sus peticiones con su estado ' +
    'y su previsión, lo que tendrá al cierre del año (solo informativo) y, si se pide, su banco de asuntos propios y sus permisos (asuntos propios, ' +
    'teletrabajo, retribuidos). Con desde y hasta, además simula unas vacaciones sin pedirlas: lo que gastaría (sin sus dos días de libranza ni festivos), ' +
    'lo que tendrá el día que se va (sumando lo que generará hasta entonces) y lo que le quedará al volver. Solo lo de quien pregunta: no da las de otra ' +
    'persona. No es para conductores (saldo_vacaciones). No pide, retira ni aprueba nada: eso se hace en /mis-vacaciones.',
  ruta: ['GET', '/mis-vacaciones/api/mias'],
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      incluir_permisos: { type: 'boolean', default: true, description: 'Añade el banco de asuntos propios y el histórico de sus permisos.' },
      desde: { type: 'string', format: 'date', description: 'Para simular: primer día de las vacaciones, AAAA-MM-DD (va con «hasta»).' },
      hasta: { type: 'string', format: 'date', description: 'Para simular: último día, AAAA-MM-DD; como mucho 366 días después.' },
      libra: { ...ESQUEMA_LIBRA_OFICINA, description: 'Para simular: sus dos días de libranza (1 = lunes … 7 = domingo). Por defecto, sábado y domingo.' },
    },
    additionalProperties: false,
  },
  async ejecutar(args, quien) {
    // El servicio decide quién ve qué con { id, rol }: el «acceso total» del
    // asistente no le da a nadie las vacaciones de otro.
    const q = { id: quien.usuarioId, rol: quien.rol };
    const simula = args.desde != null || args.hasta != null;
    if (simula && (args.desde == null || args.hasta == null)) throw fallo('Para simular hacen falta las dos fechas: «desde» y «hasta».');
    if (!simula && args.libra != null) throw fallo('«libra» es para simular: dale también «desde» y «hasta».');
    const fechas = simula ? rango(args.desde, args.hasta, 366) : null;
    const libra = args.libra == null ? null : diasLibra(args.libra, { min: 2, max: 2 });

    const m = await deLaOficina(() => oficina.mias(q));
    if (m.sinMigracion) return { sinMigracion: true, texto: 'Las vacaciones de la oficina aún no están en esta base (falta la migración db/263).' };
    const [p, sim] = await Promise.all([
      args.incluir_permisos === false ? null : deLaOficina(() => oficina.permisosMios(q)),
      fechas ? deLaOficina(() => oficina.simular(q, { desde: fechas.desde, hasta: fechas.hasta, ...(libra ? { libra } : {}) })) : null,
    ]);

    const peticiones = [...(m.vacaciones || [])].sort((a, b) => (a.desde < b.desde ? 1 : a.desde > b.desde ? -1 : 0)).map(v => ({
      desde: v.desde, hasta: v.hasta, estado: v.estado, libra: v.libraTexto, dias: v.dias, pasados: v.pasados, futuros: v.futuros,
      ...(['rechazada', 'anulada'].includes(v.estado) && v.resueltaNota ? { respuesta: String(v.resueltaNota).slice(0, 300) } : {}),
      ...(v.prevision ? { prevision: { alIrse: v.prevision.alIrse, gasta: v.prevision.gasta, alVolver: v.prevision.alVolver,
        generaDurante: v.prevision.generaDurante, sePasa: !!v.prevision.sePasa } } : {}),
    }));
    const g = m.reglas || {};
    const out = {
      nombre: m.nombre, alta: m.alta || null, inicio: m.inicio || null, hoy: m.hoy,
      saldo: m.saldo, generadas: m.generadas, disfrutadas: m.disfrutadas, programadas: m.programadas, pedidas: m.pedidas, saldoTras: m.saldoTras,
      cierreAno: m.cierreAno ? { ano: m.cierreAno.ano, generadas: m.cierreAno.generadas, gastadas: m.cierreAno.gastadas, quedaran: m.cierreAno.quedaran } : null,
      meses: (m.meses || []).map(x => ({ mes: x.mes, dias: x.dias, completo: !!x.completo, generadas: x.generadas, gastadas: x.gastadas })),
      vacaciones: recortar(peticiones, 60),
      reglas: { tasaPorDia: r4(g.tasa), diasMes: g.diasMes, topeMes: g.tope, cuentaDesde: g.desde, horario: g.laborablesTexto,
        libraPorDefecto: (g.libraPorDefecto || []).map(n => DIAS_SEMANA[n - 1]) },
      apruebaLasDeLaOficina: !!m.aprueba,
    };
    if (!m.alta) out.aviso = 'Aún no tiene fecha de alta: no genera vacaciones hasta que la ponga quien lleva Usuarios y permisos.';
    if (p && !p.sinMigracion) {
      const b = p.banco || {};
      out.asuntosPropios = { generados: b.generados, usados: b.usados, programados: b.programados, pedidos: b.pedidos,
        saldo: b.saldo, saldoTras: b.saldoTras, alAno: b.alAno, desdeElAno: b.anoInicio };
      out.permisos = recortar((p.permisos || []).map(x => ({
        tipo: x.etiquetaTipo, fraccion: x.etiquetaFraccion, estado: x.etiquetaEstado,
        desde: x.desde, hasta: x.hasta, dias: (x.dias || []).length, valor: x.valor,
      })), 60);
    }
    if (sim) {
      out.simulacion = {
        desde: sim.desde, hasta: sim.hasta, libra: sim.libraTexto,
        naturales: sim.naturales, cuentan: sim.cuentan, nuevos: sim.nuevos, libranzas: sim.libranzas, festivos: sim.festivos,
        yaAprobadas: sim.yaAprobadas, yaPedidas: sim.yaPedidas,
        saldoHoy: sim.saldoHoy, generaraHastaEntonces: sim.generaraHastaEntonces, programadas: sim.programadas,
        disponibleAlIrse: sim.disponible, quedaria: sim.quedaria, alVolver: sim.alVolver, generaDurante: sim.generaDurante,
      };
    }
    return out;
  },
};

module.exports = [saldoVacaciones, simularVacaciones, vacacionesProgramadas, misVacaciones];
