// ============================================================
// LAS HORAS, PARA LA IA (MCP, etapa 1): las de una persona y las de la flota
// ============================================================
// Las dos preguntas de horas que la oficina hace cada día: «¿cuántas horas
// lleva X este mes?» y «¿cómo va la flota?». Se contestan con las MISMAS
// cifras que ya enseña una pantalla y sin ninguna cuenta nueva: si la IA
// contara a su manera, el día que no cuadrara con la pantalla nadie sabría a
// cuál creer.
//
//   · horas_del_mes     → la rejilla de la Bitácora y el promedio de horas de
//                         la casa (bitacora.service: datos, diasDe y
//                         promedioHoras), el que leen la ficha, la letra, el
//                         planificador y los reportes (docs/nucleo/Promedio de horas.md).
//   · horas_de_la_flota → el panel de Inicio por su caché (services/inicio),
//                         que son las cifras de Visibilidad.
//
// LAS HORAS DE LA CASA SON CUATRO Y NO SE MEZCLAN: la Bitácora (por turno desde
// el 06/10/2026, con las J aprobadas, hasta ayer), la nómina (día natural, con
// vacaciones y permisos), Visibilidad e Inicio (día natural en el mes, por
// turno en las tarjetas de turno) y el informe de jornada (el convenio). Cada
// descripción dice cuál es la suya para que el modelo no compare una con otra.
//
// LO QUE NO SALE. La rejilla de la Bitácora trae a TODA la plantilla de Madrid,
// con teléfonos: se busca a la persona pedida y de ella se copia solo la lista
// blanca de abajo. Ni el texto de las J ni el motivo de las rechazadas (pueden
// llevar salud: «urgencias», «médico»), ni quién las aprobó o puso la libranza
// (nombres de la oficina, no son horas), ni el nombre de la cuenta prestada (es
// el de BOLT de OTRA persona: basta saber que fue prestada), ni las −J (otra
// familia, disciplinaria). Del panel de Inicio, ni la gente de cada turno
// (nombres y la matrícula que lleva cada uno) ni los kilómetros.
//
// LO QUE CUESTAN. Las dos leen una caché que comparten con su pantalla: 3 min
// la Bitácora y de 5 a 30 min Inicio. En frío, la Bitácora rehace la rejilla de
// toda la plantilla (lo mismo que abrir /bitacora o una ficha de Plantilla) y
// el panel lanza sus ~20 consultas (lo mismo que abrir /inicio): por eso las dos
// son de coste 'alto'. El panel se pide SIEMPRE sin `forzar`: forzar se salta la
// caché y recalcula de verdad, y eso solo lo hace quien pulsa «Actualizar».
//
// ESCRIBEN SIN QUERER, Y ESTÁ PERMITIDO. Leer la rejilla sella las jornadas
// cerradas que el cron no llegó a sellar (bitacora_horas, bitacora_sello) y el
// panel rehace la foto de un día que falte (visibilidad_dia). Es la sanación de
// siempre, idempotente, y lo hace igual la pantalla: services/db.js lo deja
// pasar en solo lectura (PERMITIDAS_EN_LECTURA).
'use strict';

const bitacora = require('../../Operaciones/bitacora.service');
const inicio = require('../../../services/inicio');
const { fallo, dia, rango, mesARango, recortar } = require('./apoyo');

// Como mucho dos meses por llamada: lo que se pregunta («este mes», «el mes
// pasado», «del 3 al 20») cabe de sobra, y día a día no pasa de unos 10 KB.
const MAX_DIAS = 62;

const MARCAS_SIN_HORAS = ['V', 'B', 'P', 'N', 'L'];

const REGLA_BITACORA =
  'Horas efectivas de BOLT (viaje + espera; el descanso nunca cuenta), por el turno de cada conductor ' +
  'desde el 06/10/2026 (su turno de día de 00:00 a 24:00 más su turno de noche de 12:00 a 12:00 del día ' +
  'siguiente; antes, por jornada de 05:00 a 05:00), más las horas de las J aprobadas (una J pendiente cuenta ' +
  'el día pero no sus horas). Cortan en ayer: hoy no cuenta, y ayer puede crecer hasta las 12:00 de hoy por ' +
  'el turno de noche. Promedio = horas ÷ (días que salió + ausencias). Las libranzas, vacaciones, bajas, ' +
  'permisos, los días sin plaza y los de fuera de contrato no cuentan.';

const REGLA_FLOTA =
  'Horas efectivas = viaje + espera (el descanso no cuenta). «porDiaNatural» va de 00:00 a 24:00 y cuadra ' +
  'con los informes de BOLT; «porTurno» cuenta las horas de la gente de cada turno según el cuadrante (día ' +
  'de 00:00 a 24:00, noche de 12:00 a 12:00 del día siguiente; los NN, por su hora de inicio). Para la ' +
  'noche no cuadran entre sí, y es a propósito. Las horas no efectivas son lo que quedó sin hacer de quienes ' +
  'debían salir, con su jornada de referencia, por jornada ya cerrada.';

// ── Ayudas ──────────────────────────────────────────────────────────────────

const r1 = v => (v == null || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 10) / 10);
const pct = (horas, meta) => (meta > 0 && horas != null ? r1((Number(horas) / meta) * 100) : null);
const dos = n => String(n).padStart(2, '0');

/** Copia solo los campos de la lista, y solo los que vienen. */
function solo(obj, campos) {
  if (!obj) return null;
  const out = {};
  campos.forEach(k => { if (obj[k] !== undefined) out[k] = obj[k]; });
  return out;
}

/**
 * Los días de la rejilla ↔ su índice, con la misma cuenta que bitacora.service.
 * En UTC y desde el origen de la rejilla: no es un DATE de PostgreSQL (esos no
 * se pasan por toISOString, Trampas conocidas), así que no se corre de día.
 */
function calendarioDe(d) {
  const base = Date.UTC(d.inicio.y, d.inicio.m, d.inicio.d);
  return {
    idx: iso => Math.round((Date.parse(iso + 'T00:00:00Z') - base) / 86400000),
    iso: i => new Date(base + i * 86400000).toISOString().slice(0, 10),
  };
}

/** Una hora en Madrid, 'AAAA-MM-DD HH:MM'. */
function aMadrid(ms) {
  if (!Number.isFinite(Number(ms))) return null;
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(Number(ms)));
  const de = t => (p.find(x => x.type === t) || {}).value;
  return `${de('year')}-${de('month')}-${de('day')} ${de('hour')}:${de('minute')}`;
}

// ── horas_del_mes ───────────────────────────────────────────────────────────

/**
 * Lo que se puede saber del periodo ANTES de abrir la rejilla: un argumento
 * malo no cuesta ni una consulta. Lo que falte (el «ayer» de las cifras) se
 * completa después. → { desde, hasta } con null en lo que no vino.
 */
function periodoPedido(args) {
  const { mes, desde, hasta } = args;
  if (mes != null && (desde != null || hasta != null)) throw fallo('Usa «mes» o «desde»/«hasta», no los dos a la vez');
  if (mes != null) return mesARango(mes);
  if (desde != null && hasta != null) return rango(desde, hasta, MAX_DIAS);
  if (desde != null) return { desde: dia(desde, 'desde'), hasta: null };
  // Solo «hasta»: el mes corrido de esa fecha, como promedioHoras.
  if (hasta != null) { const h = dia(hasta, 'hasta'); return { desde: h.slice(0, 8) + '01', hasta: h }; }
  return { desde: null, hasta: null };
}

/** La situación sin marca (suspensión, pendiente de asignar…) de un día, si la hay. */
function situacionDe(c, i) {
  const t = (c.situaciones || []).find(([a, b]) => i >= a && i <= b);
  return t ? (t[2] || 'Situación sin marca') : null;
}

/**
 * UN DÍA, CON LA LISTA BLANCA. Lo que cuenta (horas, clase y marca) sale tal
 * cual de bitacora.diasDe; de la persona de la rejilla solo se añaden banderas
 * y cifras, nunca un texto libre ni un nombre.
 */
function diaParaLaIA(c, x, cal) {
  const out = { dia: x.dia, horas: x.horas, cuenta: x.clase || 'no cuenta' };
  if (x.marca) out.marca = x.marca;
  if (x.fuera) out.fueraDeContrato = true;
  if (x.sinPlaza) out.sinPlaza = true;
  if (x.situacion) out.situacion = situacionDe(c, cal.idx(x.dia)) || 'Situación sin marca';
  const j = x.marca === 'J' ? (c.justif || {})[x.dia] : null;
  // Del justificante, sus horas, su estado y a quién se mandó (el área). El
  // texto (`obs`), quién lo aprobó y los minutos de editar, no.
  if (j) out.j = { horas: j.horas == null ? null : j.horas, estado: j.estado, area: j.tipo || null };
  // Lo que hizo en BOLT un día con marca: con una J se suma; con V B P N L, no.
  const hb = (c.horasBolt || {})[x.dia];
  if (x.marca && hb != null) out.horasBolt = hb;
  if ((c.fantasma || {})[x.dia]) out.cuentaPrestada = true;
  if ((c.lManual || {})[x.dia]) out.libranzaAMano = true;
  if ((c.lQuitada || {})[x.dia]) out.libranzaQuitadaAMano = true;
  if ((c.jRechazadas || {})[x.dia]) out.jRechazada = true;
  return out;
}

function recuentoDe(dias) {
  const r = { trabajados: 0, ausencias: 0, V: 0, B: 0, P: 0, N: 0, L: 0,
              jAprobadas: 0, jPendientes: 0, diasSinPlaza: 0, situacionSinMarca: 0, fueraDeContrato: 0 };
  dias.forEach(x => {
    if (x.cuenta === 'trabajado') r.trabajados++;
    else if (x.cuenta === 'ausencia') r.ausencias++;
    if (MARCAS_SIN_HORAS.includes(x.marca)) r[x.marca]++;
    if (x.j) r[x.j.estado === 'aprobada' ? 'jAprobadas' : 'jPendientes']++;
    if (x.sinPlaza) r.diasSinPlaza++;
    if (x.situacion) r.situacionSinMarca++;
    if (x.fueraDeContrato) r.fueraDeContrato++;
  });
  return r;
}

async function horasDelMes(args, _quien) {
  args = args || {};
  const id = Number(args.conductor_id);
  if (!Number.isInteger(id) || id <= 0) throw fallo('Falta el conductor_id (búscalo con buscar_persona)');
  const pedido = periodoPedido(args);

  // LA REJILLA, de la caché que comparte con /bitacora. promedioHoras y diasDe
  // la vuelven a pedir: ya está caliente y es el mismo objeto.
  const d = await bitacora.datos();
  const cal = calendarioDe(d);
  const primero = cal.iso(0), hoy = cal.iso(d.hoyIdx), ayer = cal.iso(d.hoyIdx - 1);

  // Sin fechas, el mes corrido: el mes de AYER entero, que las cifras cortan en
  // ayer (el día 1 sale el mes anterior entero), igual que promedioHoras. Con
  // solo «desde», hasta hoy.
  const desde = pedido.desde || ayer.slice(0, 8) + '01';
  if (desde < primero) throw fallo(`La bitácora empieza el ${primero}: no hay nada antes`);
  if (desde > ayer) {
    throw fallo(`Ese periodo todavía no tiene ningún día cerrado: las cifras cortan en ayer (${ayer}) y hoy no cuenta hasta mañana`);
  }
  const hasta = pedido.hasta || (pedido.desde ? hoy : mesARango(ayer.slice(0, 7)).hasta);
  rango(desde, hasta, MAX_DIAS);
  const hastaCifras = hasta > ayer ? ayer : hasta;

  // LA PERSONA, antes de nada más. La rejilla es solo de Madrid: una ficha de
  // Barcelona (conductor.sede = 'barcelona', db/319) o un id que no existe no están.
  const c = d.conductores.find(x => Number(x.conductorId) === id);
  if (!c) {
    throw fallo(`El conductor ${id} no está en la bitácora de Madrid: o no existe, o es una ficha de Barcelona (la bitácora solo cubre Madrid)`);
  }

  const [prom, porDia] = await Promise.all([
    bitacora.promedioHoras({ desde, hasta: hastaCifras }),
    bitacora.diasDe({ desde, hasta: hastaCifras }),
  ]);
  const p = prom.porId.get(String(id)) || { promedio: null, media: null, horas: 0, dias: 0, ausencias: 0 };
  const dias = (porDia.get(String(id)) || []).map(x => diaParaLaIA(c, x, cal));

  // HOY, aparte y avisado: la pantalla lo pinta («HOY», con lo que lleve) pero
  // no entra en ninguna cifra hasta mañana.
  let deHoy = null;
  if (hasta >= hoy) {
    const v = c.dias[d.hoyIdx];
    deHoy = {
      dia: hoy,
      horasHastaAhora: typeof v === 'number' ? v : null,
      marca: typeof v === 'string' ? v : null,
      nota: 'Hoy no cuenta todavía en ninguna cifra: entra mañana',
    };
  }

  // Las ausencias decididas que tocan el periodo pedido (también lo que queda de
  // él): explican por qué un día no cuenta. La situación sí (la enseña el
  // planificador); el motivo, no.
  const programadas = recortar((c.ausencias || [])
    .filter(a => a.desdeReal <= hasta && a.hasta >= desde)
    .map(a => ({ marca: a.marca, situacion: a.etiqueta, desde: a.desdeReal, hasta: a.abierta ? null : a.hasta })), 20);

  return {
    persona: {
      conductorId: id,
      nombre: c.id,                       // el de BOLT primero: el que usa toda la casa
      sede: 'madrid',
      contrato: c.tipo || null,           // propia | ett
      zona: c.zona || null,
      turno: c.turno || null,
      vigente: !!c.vigente,
      alta: c.alta || null,
      baja: c.baja || null,
      situacionHoy: c.estado || null,
    },
    periodo: {
      desde: prom.desde, hasta: prom.hasta,
      pedido: { desde, hasta },
      recortadoAAyer: hasta > ayer,
    },
    promedio: {
      promedio: p.promedio,               // EL número de la casa
      mediaDiasQueSalio: p.media,
      horas: p.horas,
      diasQueSalio: p.dias,
      ausencias: p.ausencias,
    },
    recuento: recuentoDe(dias),
    dias,
    hoy: deHoy,
    ausenciasProgramadas: programadas.filas,
    ...(programadas.recortada ? { ausenciasProgramadasRecortadas: true } : {}),
    regla: REGLA_BITACORA,
  };
}

// ── horas_de_la_flota ───────────────────────────────────────────────────────

const PREVISION = ['jornadaH', 'cumplen', 'faltan', 'faltanH', 'faltanConectados', 'siCompletan', 'todos'];
const EN_VIVO = ['debenSalir', 'hanSalido', 'conectados', 'planSinSalir'];
const POR_TURNO = ['horasEfectivas', 'viajeH', 'esperaH', 'utilizacion', 'conductores', 'horasNN', 'conductoresNN'];
const POR_DIA = ['horasEfectivas', 'utilizacion', 'conductores'];

/** Una tarjeta de turno, sin su gente. */
function tarjetaTurno(t, meta, { enCurso, abierto }) {
  if (!t) return null;
  return {
    etiqueta: t.etq || null,
    fecha: t.dia || null,
    enCurso,
    sigueSumando: enCurso || abierto,
    ...solo(t, POR_TURNO),
    meta: meta || null,
    pctMeta: pct(t.horasEfectivas, meta),
    prevision: solo(t.prevision, PREVISION),
    ...(enCurso && t.enVivo ? { enVivo: solo(t.enVivo, EN_VIVO) } : {}),
  };
}

const noEfectivasDe = x => (x ? {
  debidas: x.debidas, hechas: x.hechas, justificadas: x.justificadas, sinHacer: x.horas,
  porcentaje: x.porcentaje, personasDia: x.personasDia, sinSalir: x.sinSalir,
} : null);

/** El panel de Inicio con la lista blanca: ni la gente de cada turno ni los km. */
function flotaParaLaIA(p) {
  const v = p.visibilidad || {};
  const cfg = v.config || {};
  const metaDia = Number(cfg.meta_turno_dia_h) || 0;
  const metaNoche = Number(cfg.meta_turno_noche_h) || 0;
  const metaMes = Number(cfg.meta) || 0;
  const enCurso = p.turnoActual === 'dia' ? 'dia' : 'noche';
  // Si el turno ANTERIOR aún suma: la noche hasta las 12:00 y el día hasta las
  // 24:00. La misma regla que su tarjeta de Inicio (vistas/inicio.js, pintarTurnos).
  const h = Number(p.horaMadrid);
  const anteriorAbierto = enCurso === 'dia' ? h < 12 : h >= 12;

  // El acumulado del mes frente al ideal, a cierre de AYER: el de hoy aún corre.
  const serie = p.mesSerie || {};
  const ayerSerie = serie.hoyDia > 1 ? (serie.dias || [])[serie.hoyDia - 2] : null;
  const mesIso = serie.anio && serie.mes ? `${serie.anio}-${dos(serie.mes)}` : null;
  const mes = v.mes || {};
  const ayerJ = v.ayerJornada || {};

  return {
    sede: 'madrid',
    foto: { calculadaA: aMadrid(p.calculadoAt), minutosDeAntiguedad: Math.round((Number(p.edadMs) || 0) / 60000) },
    hoy: p.hoy || null,
    horaMadrid: p.horaMadrid,
    jornadaEnCurso: p.jornadaEnCurso || null,
    jornadaH: p.jornadaH,
    porDiaNatural: {
      mes: {
        mes: mesIso,
        ...solo(mes, ['horasEfectivas', 'viajeH', 'esperaH', 'utilizacion', 'conductores', 'neto', 'viajes']),
        meta: metaMes || null,
        pctMeta: pct(mes.horasEfectivas, metaMes),
        idealDiario: r1(serie.idealDiario),
        aCierreDeAyer: ayerSerie && mesIso ? {
          dia: `${mesIso}-${dos(ayerSerie.dia)}`,
          acumulado: ayerSerie.acumulado, ideal: ayerSerie.ideal, brecha: ayerSerie.brecha,
        } : null,
      },
      hoy: solo(v.dia, POR_DIA),
      ayer: solo(v.ayer, POR_DIA),
      semana: solo(v.semana, POR_DIA),
    },
    porTurno: {
      enCurso,
      ventanas: p.turnos || null,
      dia: tarjetaTurno(v.turnoDia, metaDia, { enCurso: enCurso === 'dia', abierto: anteriorAbierto }),
      noche: tarjetaTurno(v.turnoNoche, metaNoche, { enCurso: enCurso === 'noche', abierto: anteriorAbierto }),
      jornadaDeAyer: {
        fecha: ayerJ.dia || null,
        abierta: !!ayerJ.parcial,
        ...solo(ayerJ, POR_TURNO),
        partes: solo(ayerJ.partes, ['dia', 'noche']),
        meta: (metaDia + metaNoche) || null,
        pctMeta: pct(ayerJ.horasEfectivas, metaDia + metaNoche),
        prevision: solo(ayerJ.prevision, PREVISION),
      },
    },
    noEfectivas: {
      jornadaCerrada: { fecha: p.jornadaCerrada || null, ...noEfectivasDe((p.noEfectivas || {}).cerrada) },
      mes: noEfectivasDe((p.noEfectivas || {}).mes),
    },
    regla: REGLA_FLOTA,
  };
}

async function horasDeLaFlota(_args, quien) {
  // /inicio se abre siempre (services/sesion.js, SIEMPRE_ABIERTO): lo que su
  // llave decide es si se VEN las cifras (routes/inicio.js, veCifras). El núcleo
  // ya la exige por la ruta; se mira otra vez aquí porque es la única barrera.
  if (!quien || typeof quien.puede !== 'function' || !quien.puede('/inicio/api/panel')) {
    throw fallo('Las cifras de la flota son las del panel de Inicio y hace falta su llave (/inicio)');
  }
  return flotaParaLaIA(await inicio.panel());
}

// ── El catálogo de la familia ───────────────────────────────────────────────

module.exports = [
  {
    nombre: 'horas_del_mes',
    titulo: 'Horas de un conductor en un mes',
    descripcion:
      'Las horas de UN conductor de Madrid en un mes o un tramo corto (como mucho 62 días), tal como las enseña la ' +
      'Bitácora. Día a día: sus horas efectivas de BOLT (viaje + espera, nunca el descanso), contadas por el turno de ' +
      'cada conductor desde el 06/10/2026 (antes, de 05:00 a 05:00), más las horas de las J aprobadas; la marca del ' +
      'día (V vacaciones, B baja médica, P permiso, N paternidad o maternidad, L libranza, J justificado) y si cuenta ' +
      'como trabajado, como «ausencia» (le tocaba salir y no salió) o no cuenta. Trae el promedio de horas de la casa, ' +
      'horas ÷ (días que salió + ausencias): el mismo de la ficha, la letra y los reportes. Las cifras cortan en AYER: ' +
      'hoy no cuenta (va aparte, en curso) y ayer puede crecer hasta las 12:00 de hoy por el turno de noche. Una J ' +
      'pendiente cuenta el día pero todavía no sus horas. Son las horas de la Bitácora: NO son las de la nómina (día ' +
      'natural, con vacaciones y permisos) ni las de Visibilidad o Inicio (día natural); no las compares. Sin mes ni ' +
      'fechas, el mes corrido (del día 1 a ayer). La bitácora empieza el 01/06/2026 y las horas de BOLT, el 01/07/2026. ' +
      'Solo Madrid: no sirve para Barcelona. Necesita el conductor_id (búscalo antes con buscar_persona). No da dinero, ' +
      'ni el texto de las J, ni quién las aprobó.',
    ruta: ['GET', '/bitacora/api/datos'],
    coste: 'alto',
    entrada: {
      type: 'object',
      properties: {
        conductor_id: { type: 'integer', minimum: 1, description: 'El id de la ficha del conductor (el de buscar_persona)' },
        mes: { type: 'string', pattern: '^\\d{4}-\\d{2}$', description: 'Mes AAAA-MM. Sin mes ni fechas, el mes corrido' },
        desde: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Primer día AAAA-MM-DD, en vez de «mes»' },
        hasta: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Último día AAAA-MM-DD; lo que pase de ayer se corta en ayer' },
      },
      required: ['conductor_id'],
      additionalProperties: false,
    },
    ejecutar: horasDelMes,
  },
  {
    nombre: 'horas_de_la_flota',
    titulo: 'Cómo va la flota ahora',
    descripcion:
      'Cómo va AHORA la flota de Madrid, con las mismas cifras del panel de Inicio (las de Visibilidad). Por día ' +
      'natural (00:00 a 24:00): las horas efectivas del mes (viaje + espera) contra la meta del mes y contra el ideal ' +
      'a cierre de ayer (brecha: + por delante, − por detrás), y las de hoy (a medias), ayer y la semana. Por turno ' +
      '(la gente de cada turno según el cuadrante; día de 00:00 a 24:00 y noche de 12:00 a 12:00 del día siguiente): ' +
      'el turno en curso y el anterior contra la meta de su turno, cuántos debían salir y cuántos han salido, cuántos ' +
      'llevan ya su jornada y cuántas horas les faltan; y la jornada de ayer (su día más su noche, se cierra a las ' +
      '12:00). Y las horas no efectivas (lo que quedó sin hacer de quienes debían salir) de la última jornada cerrada ' +
      'y del mes. Es una foto que puede tener hasta 30 minutos: mira «foto». Por día natural y por turno no cuadran ' +
      'para la noche, y es a propósito. No da datos de ningún conductor (para eso, horas_del_mes) ni de Barcelona. ' +
      'Sin parámetros.',
    ruta: ['GET', '/inicio/api/panel'],
    coste: 'alto',
    entrada: { type: 'object', properties: {}, additionalProperties: false },
    ejecutar: horasDeLaFlota,
  },
];
