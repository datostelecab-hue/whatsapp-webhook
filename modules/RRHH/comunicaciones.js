// ============================================================
// LA COMUNICACIÓN SEMANAL DE HORAS — la cuenta (pura) (db/294, 25/11/2026)
// ============================================================
// Camilo: «siempre es cuando el trabajador no cumple con las horas que debe de
// hacer en la semana: si faltó un día, pero hizo 41 horas en la semana, pues
// está bien, nada de carta». «Siempre son 8, pero se las mandamos con ausencias
// y horas que quedó debiendo por días».
//
//   · La semana va de lunes a domingo. Camilo (25/11/2026): «si tenía que
//     trabajar 8 horas, entonces debió de hacer 32 horas si tenía planificado
//     4 días para salir y 3 de descanso, sin importar el contrato». Se le piden
//     8 h por cada día que le tocaba trabajar: los días con contrato que no son
//     libranza, ni vacaciones, baja o permiso, ni una situación sin marca
//     (suspensión…), ni sin plaza en el planificador, ni que RR. HH. dio por
//     JUSTIFICADO en Ausencias. Lo que el cuadrante no le dio no se le pide.
//   · Hizo: las horas de la bitácora (BOLT de su turno + las J APROBADAS), la
//     misma cuenta del promedio de horas de la casa.
//   · Debe = lo pedido − lo hecho. Por debajo de 2 h no hay carta (Camilo).
//   · Los días de la carta: cada «Ausencia» (8 h) y cada día trabajado con
//     menos de 8 h (lo que le faltó). El total es lo que debe en la semana (lo
//     que se descuenta): un día largo compensa uno corto.
'use strict';

const HORAS_DIA = 8;
/** Por debajo de esto, no hay carta (Camilo, 25/11/2026: «2 horas»). */
const MINIMO = 2;
const r1 = n => Math.round(n * 10) / 10;
const NO_SE_PIDE = new Set(['V', 'B', 'P', 'N']);   // N: paternidad o maternidad (db/325)
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** 'AAAA-MM-DD' → «5 de noviembre de 2026». */
const diaLargo = iso => `${Number(iso.slice(8, 10))} de ${MESES[Number(iso.slice(5, 7)) - 1]} de ${iso.slice(0, 4)}`;
/** 5.3 → «5,3». */
const coma = n => String(r1(n)).replace('.', ',');

/**
 * La semana de una persona. `dias`: los 7 de la bitácora (`bitacora.diasDe`);
 * `alta`/`baja`: su contrato propio; `justificadas`: Set de días que RR. HH.
 * dio por justificados. → { objetivo, horas, debe, carta, lineas: [{ dia, tipo, horas, debe }] }
 * `carta`: debe al menos el mínimo.
 */
function calcular({ dias = [], alta, baja = null, justificadas = new Set() }) {
  const enContrato = dias.filter(d => !d.fuera && d.dia >= alta && (!baja || d.dia <= baja));
  // Un día en que trabajó (horas en la bitácora) cuenta como trabajado, caiga en
  // lo que caiga (una suspensión que empieza ese día, un justificado con su J):
  // no se le pedía y además sumaba sus horas (26/11/2026, el caso de Jeisson Hoyos).
  const libre = d => d.clase !== 'trabajado' && (NO_SE_PIDE.has(d.marca) || d.situacion || d.sinPlaza || justificadas.has(d.dia));
  // Le tocaba trabajar: la bitácora dice «trabajado» o «ausencia» (libranzas y
  // días fuera de plan salen sin clase).
  const deTrabajo = enContrato.filter(d => !libre(d) && (d.clase === 'trabajado' || d.clase === 'ausencia'));
  const objetivo = deTrabajo.length * HORAS_DIA;
  const horas = enContrato.reduce((s, d) => s + (Number(d.horas) || 0), 0);
  const debe = r1(Math.max(0, objetivo - horas));
  const lineas = [];
  if (debe > 0) {
    for (const d of deTrabajo) {
      if (d.clase === 'ausencia') lineas.push({ dia: d.dia, tipo: 'ausencia', horas: 0, debe: HORAS_DIA });
      else if (d.horas < HORAS_DIA) lineas.push({ dia: d.dia, tipo: 'menos', horas: r1(d.horas), debe: r1(HORAS_DIA - d.horas) });
    }
  }
  return { objetivo: r1(objetivo), horas: r1(horas), debe, carta: debe >= MINIMO, dias: deTrabajo.length, lineas };
}

/**
 * QUÉ FUE CADA DÍA de la semana, en palabras, para quien personaliza la carta:
 * lo mismo que mira `calcular` para pedir o no. `situaciones`: [{ desde, hasta,
 * estado, motivo }] de su ficha (conductor_estado_hist), para decir CUÁL.
 */
function queFue(d, { justificadas = new Set(), situaciones = [] } = {}) {
  if (d.fuera) return 'Sin contrato ese día';
  if (d.clase === 'trabajado') return `Trabajó ${coma(d.horas)} h`;
  if (d.marca === 'V') return 'Vacaciones';
  if (d.marca === 'B') return 'Baja médica';
  if (d.marca === 'P') return 'Permiso';
  if (d.marca === 'N') return 'Baja por paternidad o maternidad';
  if (d.situacion) {
    const s = situaciones.find(x => x.desde <= d.dia && (!x.hasta || x.hasta >= d.dia));
    if (!s) return 'En una situación de su ficha (suspensión…)';
    const que = String(s.estado || '').replace(/_/g, ' ');
    return `${que.charAt(0).toUpperCase()}${que.slice(1)}${s.motivo ? `: ${s.motivo}` : ''}`;
  }
  if (justificadas.has(d.dia)) return 'Justificado en Ausencias';
  if (d.sinPlaza) return 'Sin plaza en el planificador';
  if (d.clase === 'ausencia') return 'No salió (ausencia)';
  return 'Libra';
}

/**
 * LA CARTA PERSONALIZADA (01/12/2026). Camilo: «que se pueda personalizar la
 * carta: si fue suspendido, cuántos días quiero cobrarle, o cuántas horas de X
 * día». Quien la revisa dice, día a día, las horas que debe; lo que no se dice
 * (o 0) no va en la carta. El total es la suma: aquí no hay día largo que
 * compense, lo ha decidido una persona.
 *   dias     los 7 de la bitácora (para saber lo que hizo cada día)
 *   pedidos  { 'AAAA-MM-DD': horas que debe }
 * → { lineas, debe, carta } (carta: debe algo)
 */
function personalizar({ dias = [], pedidos = {} }) {
  const deLaSemana = new Map(dias.map(d => [d.dia, d]));
  const lineas = [];
  for (const [dia, valor] of Object.entries(pedidos || {})) {
    const d = deLaSemana.get(dia);
    if (!d) throw Object.assign(new Error(`El ${dia} no es de esa semana`), { status: 400 });
    const h = Number(valor);
    if (!Number.isFinite(h) || h < 0 || h > 24) throw Object.assign(new Error(`Las horas del ${diaLargo(dia)} van de 0 a 24`), { status: 400 });
    if (r1(h) <= 0) continue;
    const hizo = r1(Number(d.horas) || 0);
    lineas.push({ dia, tipo: hizo > 0 ? 'menos' : 'ausencia', horas: hizo, debe: r1(h) });
  }
  lineas.sort((a, b) => a.dia.localeCompare(b.dia));
  const debe = r1(lineas.reduce((s, l) => s + l.debe, 0));
  return { lineas, debe, carta: debe > 0 };
}

/**
 * POR CONTRATO: lo que le falta para llegar a su contrato esa semana (contrato −
 * lo que hizo), repartido a partes iguales entre los días que ya van en la
 * carta. Es la regla de las cartas del mes (40 h en 4 días = 10 h por día): el
 * punto de partida que se le propone a quien la personaliza, no la decisión.
 * → { 'AAAA-MM-DD': horas }
 */
function porContrato({ lineas = [], contrato, hizo }) {
  const falta = r1(Math.max(0, (Number(contrato) || 0) - (Number(hizo) || 0)));
  if (!lineas.length || !falta) return {};
  const cada = Math.floor((falta / lineas.length) * 10) / 10;
  const out = {};
  lineas.forEach((l, i) => { out[l.dia] = i === lineas.length - 1 ? r1(falta - cada * (lineas.length - 1)) : cada; });
  return out;
}

/** Lo que va en los huecos de la plantilla de YouTrust: los días y el total. */
function textos(c) {
  return {
    incidencias: c.lineas.map(l => `• ${diaLargo(l.dia)} – ${coma(l.debe)} horas`).join('\n'),
    total: `${coma(c.debe)} h`,
  };
}

/** El lunes de la semana de un día, y el domingo. */
function semanaDe(iso) {
  const d = new Date(iso + 'T12:00:00Z');
  const dow = (d.getUTCDay() + 6) % 7;   // 0 = lunes
  const lunes = new Date(d.getTime() - dow * 86400000).toISOString().slice(0, 10);
  const domingo = new Date(d.getTime() + (6 - dow) * 86400000).toISOString().slice(0, 10);
  return { lunes, domingo };
}

module.exports = { calcular, queFue, personalizar, porContrato, textos, semanaDe, diaLargo, coma, HORAS_DIA, MINIMO };
