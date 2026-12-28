// ============================================================
// BITÁCORA · SERVICIO — el calendario de quién trabajó cada día
// ============================================================
// La plantilla entera contra el año entero: qué hizo cada persona cada día,
// cuántas horas, si libró y si hay una J puesta. Nació de una hoja de Excel y
// hoy sale de PostgreSQL.
//
// ── LAS CUATRO COSAS QUE HAY QUE SABER ──────────────────────────────────────
//
// 1. LAS DOS PANTALLAS LEEN EL MISMO `/api/datos`. La del día a día y la
//    general son dos formas de mirar la MISMA rejilla, ya resuelta para toda la
//    plantilla y todos los días. Dos consultas distintas del mismo dato
//    acabarían pintando distinto, y el día que no cuadraran nadie sabría cuál
//    creer.
//
// 2. SE CACHEA TRES MINUTOS, Y SE INVALIDA AL ESCRIBIR. La rejilla se rehace en
//    cada carga y es cara; refrescar la pantalla no puede repetirla entera. Pero
//    al poner una J o una libranza la caché se tira, para que el cambio salga YA
//    y no dentro de tres minutos — que es cuando quien lo hizo ya se ha ido.
//    Y TAMBIÉN cuando la J cambia en otra pantalla (21/10/2026): aprobarla o
//    rechazarla en /justificantes, o ponerla desde Control. El repositorio de
//    las J avisa (`justificantes.avisarCambios`).
//
// 3. LO PASADO ESTÁ SELLADO. `bitacora_horas` guarda el histórico ya calculado,
//    y por eso un mes cerrado sigue diciendo lo mismo mañana. Resellar es la
//    salida para cuando cambia algo que afecta al pasado A PROPÓSITO —se enlaza
//    una cuenta de BOLT que faltaba, se corrige un id mal puesto—, y por eso es
//    del desarrollador: reescribe histórico.
//
// 4. JUSTIFICAR AQUÍ ES CON HORAS EXACTAS, no con las 8 fijas. Va por
//    `conductor_id`, que es lo que trae la vista: el nombre no identifica.

const repo = require('./bitacora.repo');
const justificantes = require('../../services/repo/justificantes');
// Poner la J con las aprobaciones de quien la pone (db/334): la de quien la aprueba nace aprobada.
const aprobacionJ = require('../../services/aprobacionJ');
const llamadas = require('../../services/repo/llamadas');
const menosJ = require('../../services/repo/menosJ');
const modoNomina = require('./bitacora.nomina');

// Tres minutos: lo bastante para que un refresco no repita la consulta, y lo
// bastante poco para que nadie esté mirando una foto de ayer.
const TTL = 3 * 60 * 1000;

let cache = null, ts = 0;
let cacheVac = null, tsVac = 0;

/** Que la próxima carga muestre lo que se acaba de escribir. Ver la nota 2. */
const olvidar = () => { cache = null; };
// Una J que cambia en otra pantalla también la tira (nota 2). Y una −J.
justificantes.avisarCambios(olvidar);
menosJ.avisarCambios(olvidar);

/** LA REJILLA. Ver la nota 1: la misma para las dos pantallas. */
async function datos() {
  if (!cache || Date.now() - ts > TTL) {
    const b = await repo.leerBitacora();
    // LAS −J (db/227), aparte de la rejilla: no son una marca del día ni
    // tocan horas. { conductorId: { 'AAAA-MM-DD': [−J…] } }, con su estado.
    // Todas: empezaron el 30/10/2026 y son pocas.
    const [mj, corte, cfg] = await Promise.all([
      menosJ.porConductorYDia('2000-01-01', '2100-12-31'), corteDeNomina(), configDeNomina(),
    ]);
    // EL MODO NÓMINA (28/12/2026): los periodos del 26 al 25 y el recorte. Las
    // horas ya recortadas se piden aparte, periodo a periodo (`horasDeNomina`).
    cache = { ...b, menosJ: mj, nomina: {
      corte, umbral: cfg.utilUmbral, exigida: cfg.utilExigida,
      periodos: modoNomina.periodos(b.inicio, DIAS_REJILLA, corte),
    } };
    ts = Date.now();
  }
  return cache;
}

// ── EL MODO NÓMINA (28/12/2026) ─────────────────────────────────────────────
// Del 26 al 25 y con el recorte por utilización de la nómina. La cuenta, en
// bitacora.nomina.js; aquí, de dónde salen los datos.

const DIAS_REJILLA = 365;   // el año que pinta la pantalla (junio a mayo)

/** El día del corte (Parámetros). Sin leerlo, el 25 de siempre: la bitácora no se cae por esto. */
const corteDeNomina = async () => {
  try { return Number(await require('../../services/parametros').valor('nomina.dia_corte')) || 25; }
  catch (e) { console.error('❌ [Bitácora] el corte de la nómina:', e.message); return 25; }
};
/** El umbral y la exigida, los del panel de Nóminas. Sin leerlos, los de por defecto (como el portal). */
const configDeNomina = () => {
  const nominas = require('../Nominas/nominas.service');
  return nominas.leerConfig().catch(e => { console.error('❌ [Bitácora] la config de la nómina:', e.message); return nominas.DEFAULTS; });
};

// CUÁNTO FUE VIAJE CADA DÍA, guardado por día. Calcular un mes son un par de
// segundos de base, y lo cerrado ya no cambia: se calcula una vez. Los últimos
// días sí se mueven (BOLT entrega con retraso y el cron vuelve a sellar tres),
// así que esos caducan a los tres minutos, como la rejilla.
const viajes = new Map();         // 'AAAA-MM-DD' → { ts, firme, de: Map(cid → { seg, viaje }) }
let turnoViajes = Promise.resolve();
const olvidarViajes = (desde, hasta) => { for (const d of [...viajes.keys()]) if (d >= desde && d <= hasta) viajes.delete(d); };

/** El viaje de cada día entre dos índices de la rejilla. De una petición en una: dos a la vez no calculan lo mismo dos veces. */
function viajesDe(a, b) {
  const tarea = async () => {
    const dias = [];
    for (let i = a; i <= b; i++) dias.push(repo.isoDeIdx(i));
    const faltan = dias.filter(d => { const x = viajes.get(d); return !x || !(x.firme || Date.now() - x.ts < TTL); });
    if (faltan.length) {
      const hoy = Date.parse(repo.hoyMadridIso() + 'T00:00:00Z');
      const r = await repo.viajePorDia(faltan[0], faltan[faltan.length - 1]);
      faltan.forEach(d => viajes.set(d, {
        ts: Date.now(), firme: (hoy - Date.parse(d + 'T00:00:00Z')) / 86400000 > 4, de: r.get(d) || new Map(),
      }));
    }
    return dias.map(d => (viajes.get(d) || { de: new Map() }).de);
  };
  turnoViajes = turnoViajes.then(tarea, tarea);
  return turnoViajes;
}

/**
 * LAS HORAS DE BOLT DE UN MES DE NÓMINA, YA CON EL RECORTE: las que enseña la
 * bitácora en modo nómina. Solo las de BOLT; las J van aparte y no se recortan.
 *
 * → { mes, desde (índice de día), horas: { conductorId: [h de cada día, hasta hoy] } }
 */
async function horasDeNomina(mes) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(mes || ''))) throw new Error('El mes va como AAAA-MM');
  const d = await datos();
  const p = d.nomina.periodos.find(x => x.mes === mes);
  if (!p) throw new Error('Ese mes no está en la bitácora');
  const fin = Math.min(p.start + p.len - 1, d.hoyIdx);
  if (fin < p.start) return { mes, desde: p.start, horas: {} };
  const deViaje = await viajesDe(p.start, fin);
  const cfg = { utilUmbral: d.nomina.umbral, utilExigida: d.nomina.exigida };
  const quitar = require('../Nominas/nominas.service').esperaQuitada;
  const isos = deViaje.map((_, k) => repo.isoDeIdx(p.start + k));
  const horas = {};
  d.conductores.forEach(c => {
    const suyas = isos.map((iso, k) => {
      const v = c.dias[p.start + k];
      return typeof v === 'number' ? v : (c.horasBolt[iso] || 0);
    });
    if (!suyas.some(h => h > 0)) return;
    horas[c.conductorId] = modoNomina.recortar({
      horas: suyas, viajes: deViaje.map(m => m.get(c.conductorId) || null), hasta: d.hoyIdx - p.start, cfg, quitar,
    }).horas;
  });
  return { mes, desde: p.start, horas };
}

/** Las vacaciones de la plantilla vigente (disfrutadas + programadas) por meses. */
async function vacaciones() {
  if (!cacheVac || Date.now() - tsVac > TTL) { cacheVac = await repo.leerVacaciones(); tsVac = Date.now(); }
  return cacheVac;
}

/**
 * «VACACIONES POR MESES» EN EXCEL (12/11/2026): el mismo calendario que la
 * pantalla, del mes pasado al último con vacaciones programadas
 * (bitacora.vacaciones.excel.js). { bytes, nombre }.
 */
async function vacacionesExcel() {
  const vac = await vacaciones();
  const bytes = await require('./bitacora.vacaciones.excel').generar(vac);
  return { bytes, nombre: `Vacaciones por meses ${vac.hoy.split('-').reverse().join('-')}.xlsx` };
}

/**
 * LAS LLAMADAS DE UN DÍA, con lo que contestó de cada alerta. Va aparte del
 * payload gordo —que se cachea entero para toda la plantilla y 365 días—:
 * esto solo se pide cuando alguien abre UN día de UNA persona.
 */
function llamadasDelDia(conductorId, dia) {
  const cid = Number(conductorId);
  if (!Number.isInteger(cid) || cid <= 0) throw new Error('Falta el conductor');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dia || ''))) throw new Error('Falta el día');
  return llamadas.delDia(cid, String(dia));
}

// A QUIÉN SE MANDA LA J (26/10/2026, Camilo: «cuando alguien va a justificar
// horas que tenga la opción de mandarlo a RRHH, taller o tráfico»). Es el tipo
// del justificante (db/73), que decide quién la aprueba en /justificantes.
// Desde aquí se ofrecen esas tres; BOLT y «por compañero» se ponen desde Control.
// Si no llega ninguno, Tráfico, como siempre. Al editar una J que vino de
// Control se respeta la suya (la vista la ofrece): por eso vale cualquiera de
// las cinco, y lo que no es ninguna se rechaza en vez de mandarlo a Tráfico a
// escondidas.
const DESTINOS = ['trafico', 'rrhh', 'taller'];
const ES_TIPO = new Set(justificantes.TIPOS_J.map(t => t.codigo));

/** Justificar un día con HORAS EXACTAS. Escribe el justificante y la 'J'. */
async function justificar({ conductorId, dia, horas, observacion, tipo }, usuarioId) {
  tipo = String(tipo == null ? '' : tipo).trim();
  if (tipo && !ES_TIPO.has(tipo)) throw new Error('Elige a quién se manda: Tráfico, RRHH o Taller.');
  const r = await aprobacionJ.guardar({
    conductorId, diaIso: dia,
    horas: (horas == null || horas === '') ? '' : Number(horas),
    observacion, tipo: tipo || 'trafico', usuarioId, origen: 'bitacora',
  });
  olvidar();
  console.log(`📝 [Bitácora] Justificante PG ${dia} · conductor ${r.conductorId}` +
    `${horas ? ` (${horas} h)` : ''} → ${tipo || 'trafico'}`);
  return r;
}

/**
 * PONER UNA −J desde el panel del día (30/10/2026, db/227): constancia de un
 * perjuicio a la empresa. Nace pendiente y se aprueba en /justificantes; no
 * toca horas, nómina ni letra. La caché la tira el aviso del repositorio.
 */
async function ponerMenosJ(b, usuarioId) {
  const r = await menosJ.poner({ ...(b || {}), origen: 'bitacora', pantalla: 'bitacora', usuarioId });
  console.log(`➖ [Bitácora] −J · ${b.dia} · conductor ${b.conductorId}`);
  return r;
}

/** Quitar la J de un día. El registro queda ANULADO, no borrado, con quién y por qué. */
async function anularJustificante({ conductorId, dia, motivo }, usuarioId) {
  const r = await justificantes.anularPorId({ conductorId, diaIso: dia, motivo, usuarioId, origen: 'bitacora' });
  olvidar();
  console.log(`🗑️ [Bitácora] Justificante anulado · conductor ${conductorId} · ${dia}`);
  return r;
}

/**
 * Poner o QUITAR una libranza desde el panel del día. Vive en `bitacora_dia`;
 * el planificador NO se toca — el cuadrante dice lo que estaba planificado, y
 * esto lo que de verdad pasó.
 *
 * Quitar quita las DOS capas: la libranza que puso una persona y la que sale
 * del planificador. Quien pulsa «Quitar la libranza» dice que ese día no
 * libraba; no «quita la de arriba y enséñame la de debajo». Sin horas, el día
 * pasa a «Ausencia», que es lo que es un día de trabajo en que no se salió.
 *
 * La del planificador solo se quita de días que ya han llegado: una libranza
 * futura mal puesta se arregla en el cuadrante, que es de donde sale.
 */
async function libranza({ conductorId, dia, quitar }, usuarioId) {
  if (!quitar) {
    await repo.marcarLibranza(conductorId, dia, usuarioId);
    olvidar();
    console.log(`📓 [Bitácora] Libranza puesta a mano · conductor ${conductorId} · ${dia}`);
    return { msg: 'Marcado como libranza.' };
  }
  // Primero se mira todo y después se escribe: que el error del día futuro no
  // llegue con la libranza puesta a mano ya borrada.
  const delPlan = await repo.libraPorPlan(conductorId, dia);
  if (delPlan && String(dia) > repo.hoyMadridIso()) {
    throw new Error('Ese día todavía no ha llegado: la libranza del planificador se cambia en el planificador.');
  }
  const aMano = await repo.quitarLibranza(conductorId, dia);
  if (delPlan) await repo.quitarLibranzaDelPlan(conductorId, dia, usuarioId);
  if (!aMano && !delPlan) throw new Error('Ese día no tiene ninguna libranza que quitar.');
  olvidar();
  console.log(`📓 [Bitácora] Libranza quitada (${[aMano && 'a mano', delPlan && 'del planificador'].filter(Boolean).join(' y ')})` +
    ` · conductor ${conductorId} · ${dia}`);
  return { msg: delPlan
    ? 'Libranza quitada. Sin horas, ese día cuenta como «Ausencia». El planificador no se ha tocado.'
    : 'Libranza quitada.' };
}

/** REHACER el histórico sellado de un rango. Ver la nota 3. */
async function resellar({ desde, hasta }, quien) {
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  if (!ISO.test(desde || '') || !ISO.test(hasta || '')) {
    throw new Error('Hacen falta desde y hasta en formato AAAA-MM-DD');
  }
  const r = await repo.sellarHoras(desde, hasta);
  olvidar();
  olvidarViajes(desde, hasta);
  console.log(`📒 [Bitácora] Resellado a mano ${r.desde} → ${r.hasta}: ${r.filas} fila(s) · ${quien || ''}`);
  return r;
}

/**
 * LA MEDIA POR DÍA DEL MES CORRIDO, LAS DOS QUE ENSEÑA LA BITÁCORA (14/10/2026).
 *
 * Son las dos cifras de «Media por día» de la ficha de una persona, pero para
 * toda la plantilla y en el servidor: las pide el Excel de Plantilla. Las mismas
 * reglas que `resumen()` y `mediaKpi()` de vistas/bitacora.ejs, y si una cambia,
 * la otra también:
 *
 *   · Un día con horas de BOLT (más de 0) es un día trabajado, con esas horas.
 *   · Un día con J es un día trabajado, con sus horas justificadas APROBADAS más
 *     lo que hizo en BOLT ese día. Una J pendiente cuenta el día, pero no sus
 *     horas: todavía no las ha aprobado nadie.
 *   · Un día sin nada de eso ni de lo de abajo es una «Ausencia» (no salió).
 *   · Libranzas, vacaciones, bajas y permisos no entran en ninguna.
 *   · Antes de su alta, tras su baja o entre dos contratos, solo si trabajó.
 *     Quien no tiene NINGÚN contrato (una ficha que no llegó a entrar), igual.
 *
 * Tampoco son una ausencia los días de una situación sin marca —suspensión de
 * empleo y sueldo, retirada del permiso, pendiente de asignar— (14/10/2026:
 * cuatro suspendidos salían con 0 h y 13 ausencias de 13 días), ni los días sin
 * ninguna plaza (15/10/2026). Desde el 15/10 la rejilla trae los dos
 * (`situaciones`, `sinPlaza`) y la pantalla los pinta igual que los cuenta esto.
 *
 *   media     = horas ÷ días trabajados            (la grande de la ficha)
 *   conAus    = horas ÷ (trabajados + ausencias)   (la de «contando la ausencia»:
 *               cada día que no salió cuenta como un día de 0 h)
 *
 * El periodo va del día 1 a AYER: la jornada de hoy va a medias. El día 1 aún
 * no hay ninguna cerrada del mes y sale el mes anterior entero. Con `hasta`
 * (una fecha pasada), el mes corrido de esa fecha.
 *
 * Devuelve { desde, hasta, porId: Map(conductor_id → { media, conAus, horas,
 * dias, ausencias }) }, las medias a un decimal.
 */
async function mediaDelMes({ hasta } = {}) {
  return promedioHoras({ hasta });
}

/**
 * QUÉ FUE UN DÍA DE UNA PERSONA, para contar: 'trabajado', 'ausencia' o null
 * (no cuenta). LA REGLA DE LA «AUSENCIA», UNA SOLA VEZ (25/11/2026): la usan el
 * promedio de horas de la casa (abajo) y las ausencias que valida RR. HH.
 * (modules/RRHH/ausencias.service.js, módulo 1). Si fueran dos, la bandeja de
 * Diana y la letra de la persona dirían cosas distintas del mismo día.
 *
 *   · trabajado: horas de BOLT (más de 0), o una J.
 *   · null: fuera de contrato (antes del alta, tras la baja, entre dos), una
 *     libranza, vacaciones, baja o permiso (V B P L), una situación sin marca
 *     (suspensión…) o un día sin ninguna plaza.
 *   · ausencia: lo demás. Con plaza, le tocaba, y no salió sin nada que lo explique.
 *
 * `c` es una persona de la rejilla (`datos().conductores`) e `i`, el índice del día.
 */
const NO_CUENTA = new Set(['V', 'B', 'P', 'N', 'L']);   // N: paternidad o maternidad (db/325)
const enTramo = (tramos, i) => (tramos || []).some(([a, b]) => i >= a && i <= b);
function claseDelDia(c, i) {
  const v = c.dias[i];
  if (typeof v === 'number' && v > 0) return 'trabajado';
  if (c.altaIdx == null || i < c.altaIdx || (c.bajaIdx != null && i > c.bajaIdx) || enTramo(c.huecos, i)) return null;
  if (v === 'J') return 'trabajado';
  if (NO_CUENTA.has(v) || enTramo(c.situaciones, i) || enTramo(c.sinPlaza, i)) return null;
  return 'ausencia';
}

/**
 * LAS «AUSENCIAS» DE UN TRAMO, día a día: [{ conductorId, dia }]. Las de la
 * regla de arriba, de toda la rejilla, hasta AYER como mucho (hoy va a medias).
 */
async function ausenciasEntre({ desde, hasta } = {}) {
  const d = await datos();
  const base = Date.UTC(d.inicio.y, d.inicio.m, d.inicio.d);
  const idx = iso => Math.round((Date.parse(iso + 'T00:00:00Z') - base) / 86400000);
  const iso = i => new Date(base + i * 86400000).toISOString().slice(0, 10);
  const ini = Math.max(0, idx(desde));
  const fin = Math.min(d.hoyIdx - 1, hasta ? idx(hasta) : d.hoyIdx - 1);
  const out = [];
  d.conductores.forEach(c => {
    for (let i = ini; i <= fin; i++) if (claseDelDia(c, i) === 'ausencia') out.push({ conductorId: String(c.conductorId), dia: iso(i) });
  });
  return out;
}

/**
 * DÍA A DÍA DE UN TRAMO, por persona (25/11/2026, la comunicación semanal de
 * horas de RR. HH.): por cada día, qué fue (`claseDelDia`), las horas que
 * cuentan (las de BOLT de su turno y, con una J, las APROBADAS más lo que hizo
 * en BOLT: la cuenta del promedio de horas) y la marca de la rejilla (V B P L
 * J). `fuera`: antes del alta, tras la baja o entre contratos. Hasta AYER.
 * → Map(conductorId → [{ dia, clase, horas, marca, fuera, situacion, sinPlaza }])
 */
async function diasDe({ desde, hasta } = {}) {
  const d = await datos();
  const base = Date.UTC(d.inicio.y, d.inicio.m, d.inicio.d);
  const idx = iso => Math.round((Date.parse(iso + 'T00:00:00Z') - base) / 86400000);
  const iso = i => new Date(base + i * 86400000).toISOString().slice(0, 10);
  const ini = Math.max(0, idx(desde));
  const fin = Math.min(d.hoyIdx - 1, hasta ? idx(hasta) : d.hoyIdx - 1);
  const out = new Map();
  d.conductores.forEach(c => {
    const dias = [];
    for (let i = ini; i <= fin; i++) {
      const v = c.dias[i], dia = iso(i);
      let horas = 0;
      if (typeof v === 'number') horas = v;
      else if (v === 'J') {
        const j = c.justif[dia] || {};
        horas = (j.estado === 'aprobada' ? (j.horas || 0) : 0) + ((c.horasBolt || {})[dia] || 0);
      }
      dias.push({
        dia, clase: claseDelDia(c, i), horas: Math.round(horas * 100) / 100,
        marca: typeof v === 'string' ? v : null,
        fuera: c.altaIdx == null || i < c.altaIdx || (c.bajaIdx != null && i > c.bajaIdx) || enTramo(c.huecos, i),
        situacion: enTramo(c.situaciones, i), sinPlaza: enTramo(c.sinPlaza, i),
      });
    }
    out.set(String(c.conductorId), dias);
  });
  return out;
}

/**
 * EL PROMEDIO DE HORAS DE LA CASA (15/10/2026). Camilo: «la letra debe de
 * calcularse igual en todas partes, pon lo del cálculo de las horas como un
 * estándar en todas partes, hasta en los reportes». Es ESTE, y lo demás lo lee
 * de aquí: la calificación —y con ella la letra, el planificador, Control, el
 * reporte de horas y el de asistencia—, la ficha de cada persona y el Excel de
 * Plantilla. La pantalla de la bitácora hace la misma cuenta (`resumen()` y
 * `mediaKpi()` en vistas/bitacora.ejs) sobre la misma rejilla.
 *
 *   · Las horas de un día: las de BOLT de su turno (las de la rejilla, que son
 *     las selladas en bitacora_horas) más las J APROBADAS.
 *   · Cuentan los días que salió (con horas o con J) y las «Ausencias», a 0 h:
 *     días con plaza en los que le tocaba y no salió sin nada que lo explique.
 *   · No cuentan: libranzas, vacaciones, bajas, permisos, situaciones sin marca
 *     (suspensión…), días sin plaza y los de fuera de contrato (salvo que
 *     trabajara).
 *   · Hasta AYER: hoy va a medias y entra mañana.
 *
 *   promedio = horas ÷ (días que salió + ausencias)   ← EL número
 *   media    = horas ÷ días que salió                 (solo de detalle)
 *
 * Por omisión, el mes corrido hasta ayer. Con `hasta`, el mes corrido de esa
 * fecha; con `desde` también, ese tramo. Devuelve { desde, hasta, porId:
 * Map(conductor_id → { promedio, conAus (= promedio), media, horas, dias,
 * ausencias }) }, a un decimal.
 */
async function promedioHoras({ desde, hasta } = {}) {
  const d = await datos();
  const base = Date.UTC(d.inicio.y, d.inicio.m, d.inicio.d);
  const idx = iso => Math.round((Date.parse(iso + 'T00:00:00Z') - base) / 86400000);
  const iso = i => new Date(base + i * 86400000).toISOString().slice(0, 10);
  const esIso = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '').slice(0, 10));
  let fin = d.hoyIdx - 1;
  if (esIso(hasta)) fin = Math.min(fin, idx(String(hasta).slice(0, 10)));
  const hastaIso = iso(fin);
  const desdeIso = esIso(desde) ? String(desde).slice(0, 10) : hastaIso.slice(0, 8) + '01';
  const ini = Math.max(0, idx(desdeIso));

  const r1 = x => Math.round(x * 10) / 10;
  const porId = new Map();
  d.conductores.forEach(c => {
    let horas = 0, dias = 0, ausencias = 0;
    for (let i = ini; i <= fin; i++) {
      const k = claseDelDia(c, i);
      if (k === 'trabajado') {
        const v = c.dias[i];
        if (typeof v === 'number') horas += v;
        else {
          const dia = iso(i), j = c.justif[dia] || {};
          horas += (j.estado === 'aprobada' ? (j.horas || 0) : 0) + ((c.horasBolt || {})[dia] || 0);
        }
        dias++;
      } else if (k === 'ausencia') ausencias++;
    }
    if (dias || ausencias) {
      const promedio = r1(horas / (dias + ausencias));
      porId.set(String(c.conductorId), {
        promedio, conAus: promedio, media: dias ? r1(horas / dias) : null,
        horas: r1(horas), dias, ausencias,
      });
    }
  });
  return { desde: desdeIso, hasta: hastaIso, porId };
}

/**
 * RECALCULA LO QUE SALE DEL PROMEDIO DE HORAS: el rendimiento del mes
 * (`conductor_rendimiento`) y la CALIFICACIÓN A–D (`conductor_calificacion`),
 * los dos con el promedio de la casa (`promedioHoras`). Es por donde entran los
 * crons de las 05:40 y de las 12:00 y quien rehace horas (cuentas fantasma):
 * así la letra no puede calcular las horas de otra manera que la bitácora.
 *
 * La rejilla se lee de nuevo antes (la caché puede ser de antes del sellado).
 */
async function recalcularPromedios({ hasta } = {}) {
  olvidar();
  const fuente = (desde, h) => promedioHoras({ desde, hasta: h });
  const rendimiento = await require('../../services/repo/rendimiento').recalcular({ hasta, promedioHoras: fuente });
  const calificacion = await require('../../services/repo/calificacion').recalcular({ hasta, promedioHoras: fuente });
  return { rendimiento, calificacion };
}

/**
 * SELLA LA PUNTUACIÓN DE LAS SEMANAS CERRADAS que falten (db/210, el portal de
 * conductores), con el mismo promedio de la casa que la letra. Solo desde la
 * pasada del mediodía: es cuando la jornada de ayer está cerrada para todos, y
 * una semana sellada ya no cambia. Ver services/repo/puntuacionSemanal.js.
 */
async function sellarPuntuacionSemanal() {
  olvidar();
  const hoy = llamadas.diaOperativoHoy();
  const ayer = new Date(Date.parse(hoy + 'T12:00:00Z') - 86400000).toISOString().slice(0, 10);
  return require('../../services/repo/puntuacionSemanal').sellar({
    promedioHoras: (desde, h) => promedioHoras({ desde, hasta: h }),
    ultimoDiaCerrado: ayer,
  });
}

// ── PARA PREPARAR UNA J SIN PONERLA (15/12/2026, los asistentes de IA) ──────
// La IA dice lo que va a pasar y la persona lo confirma: esto SOLO LEE y lanza
// los mismos errores que `justificar` y `guardarPorId` antes de escribir.

/**
 * «Justificar» comprobado: el destino, la observación, las horas (0 a 24, «7,5»
 * vale) y que el día no esté marcado a mano como libranza. Dice además si ya
 * tenía J (se sustituye) y si estaba aprobada (vuelve a pendiente si cambia).
 * → { tipo, horas, antes: { horas, tipo, estado } | null }
 */
async function comprobarJ({ conductorId, dia, horas, observacion, tipo } = {}) {
  tipo = String(tipo == null ? '' : tipo).trim();
  if (tipo && !ES_TIPO.has(tipo)) throw new Error('Elige a quién se manda: Tráfico, RRHH o Taller.');
  if (!String(observacion || '').trim()) throw new Error('La observación es obligatoria para justificar');
  const cid = Number(conductorId);
  if (!Number.isInteger(cid) || cid <= 0) throw new Error('Falta el conductor');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dia || ''))) throw new Error('Falta la fecha (AAAA-MM-DD)');
  let h = null;
  if (horas != null && String(horas).trim() !== '') {
    h = Number(String(horas).trim().replace(',', '.'));
    if (!Number.isFinite(h) || h < 0 || h > 24) throw new Error('Horas no válidas: entre 0 y 24, por ejemplo 7,5');
  }
  const d = await justificantes.delDia(cid, String(dia));
  if (d.libranzaManual) throw new Error('Ese día está marcado a mano como libranza (L). Quita la libranza antes de justificarlo.');
  return { tipo: tipo || 'trafico', horas: h, antes: d.j };
}

/** La J viva de un día de una persona (sin la observación), o null. */
const jDelDia = async (conductorId, dia) => (await justificantes.delDia(Number(conductorId), String(dia))).j;

/** «Poner una −J» comprobado, sin base: los mismos errores que `ponerMenosJ`. → { cid, casuistica, motivo, comp, minutos } */
const comprobarMenosJ = b => menosJ.entradaDe(b || {});

module.exports = {
  comprobarJ, jDelDia, comprobarMenosJ,
  mediaDelMes, promedioHoras, recalcularPromedios, sellarPuntuacionSemanal, claseDelDia, ausenciasEntre, diasDe,
  datos, horasDeNomina, vacaciones, vacacionesExcel, llamadasDelDia,
  justificar, anularJustificante, libranza, resellar, DESTINOS, ponerMenosJ,
  CASUISTICAS_MENOS_J: menosJ.CASUISTICAS,
  // El cron nocturno sella lo de ayer por su cuenta: entra por aquí, no por el
  // repositorio, que es lo que deja cambiar esto por dentro.
  // Y la rejilla en caché se tira: lo sellado cambia lo que enseña.
  sellarHoras: async (desde, hasta) => { const r = await repo.sellarHoras(desde, hasta); olvidar(); olvidarViajes(desde, hasta); return r; },
  // Las horas de UNA jornada, por persona. Las pide el reporte de la ETT: si
  // las contara por su cuenta, dos pantallas dirían cosas distintas del mismo
  // día y una de ellas se le manda a un tercero.
  horasDeJornada: diaIso => repo.horasDeJornada(diaIso),
};
