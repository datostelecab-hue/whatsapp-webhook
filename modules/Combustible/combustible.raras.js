// ============================================================
// COMBUSTIBLE · LAS CARGAS RARAS (ítem 13 de la hoja de ruta, db/316, 01/12/2026)
// ============================================================
// Ignacio: «Revisar solo las cargas raras, no todas. El ERP cruza cada carga
// con el turno y el servicio del coche a esa hora. Las que no coinciden (coche
// en servicio en otro lugar, fuera de turno, conductor dado de baja) le llegan
// a Ignacio como aviso. Una carga con el PIN de un conductor dado de baja genera
// aviso urgente».
//
// Decidido por Camilo (01/12/2026), con los datos de noviembre:
//   · Solo MADRID (Petroprix y Ballenoil). Barcelona fuera.
//   · Es RARA si (los umbrales, en Parámetros):
//       de_baja       la persona de la tarjeta no tenía contrato ese día. URGENTE.
//                     (Solo con tarjeta de una persona: Petroprix no dice quién.)
//       gps_lejos     el GPS pone el coche a 1.600 m o más de la gasolinera.
//       faltan_litros falta el 65 % o más de lo pagado en el depósito (la boya;
//                     con el aforador en su techo, el salto es un mínimo y no se
//                     juzga).
//       fuera_turno   a esa hora (±2 h) nadie estaba planificado con ese coche,
//                     ni la persona (la de la tarjeta, la de BOLT o la del bot)
//                     tenía turno, ni nadie trabajaba con el coche en BOLT
//                     (viaje, espera o descanso) ni lo tenía abierto en el bot.
//   · Cada rara le llega como AVISO, una a una y al momento, a quien tenga la
//     función «Recibe los avisos de cargas raras de combustible»
//     (avisos_combustible: Ignacio). Solo las cargas desde DESDE_AVISOS: lo de
//     antes se ve en el filtro, sin avisar.
//   · La REVISA (llave /combustible/revisar): justificada, a investigar o para
//     descontar, con nota. Revisarla cierra sus avisos.
//
// CUÁNDO SE JUZGA. En la pasada de cada 10 minutos, después de la auditoría con
// Mapon: las cargas nuevas y las que han cambiado desde la última vez (Mapon,
// BOLT o el bot las han vuelto a mirar). Se avisa cuando ya está todo mirado
// (la auditoría acabada y BOLT sin pendiente), salvo la urgente, que va al momento.
// Si una deja de ser rara antes de revisarse (otra pasada de Mapon), sus avisos
// se anulan.
'use strict';

const repo = require('./combustible.repo');
const boya = require('./combustible.boya');
const libro = require('../../services/libro');
const avisos = require('../../services/avisos');
const organizacion = require('../../services/organizacion');
const parametros = require('../../services/parametros');
const permisos = require('../../services/permisos');
const contadores = require('../../services/contadores');
const { SEDE_FLOTA, HORA_DIA, HORA_NOCHE } = require('../../services/nucleo');
const { instante } = require('../../services/flotaViva/repartoTurnos');

const DESDE_AVISOS = '2026-12-01';        // las de antes se juzgan (para el filtro) pero no avisan
const MIRAR_DIAS = 35;                    // cuánto hacia atrás se juzga
const T_AVISO = 'combustible_rara';
const CLAVE_REVISAR = '/combustible/revisar';
const MOTIVOS = {
  de_baja: 'Conductor dado de baja ese día',
  gps_lejos: 'Coche lejos de la gasolinera',
  faltan_litros: 'Faltan litros en el depósito',
  fuera_turno: 'Fuera de turno',
};
const RESULTADOS = { justificada: 'Justificada', investigar: 'A investigar', descontar: 'Para descontar' };
const TRABAJANDO = new Set(['viaje', 'espera', 'descanso']);
const AUDITORIA_ACABADA = new Set(['hecha', 'sin_datos']);

avisos.registrarTipo(T_AVISO, { etiqueta: 'Carga rara de combustible', modulo: 'combustible', icono: 'fa-gas-pump' });

// El número del menú se guarda un minuto; al avisar o revisar se rehace ya.
let cuenta = null;
function avisarCambio() { cuenta = null; contadores.cambio('combustible'); }

const error = (msg, status = 400) => Object.assign(new Error(msg), { status });
const mas = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const km = m => `${(Number(m) / 1000).toFixed(1).replace('.', ',')} km`;

/** Los umbrales de Parámetros. */
async function umbrales() {
  const [gpsM, boyaPct, margenH] = await Promise.all([
    parametros.valor('combustible.rara_gps_m'), parametros.valor('combustible.rara_boya_pct'), parametros.valor('combustible.rara_margen_turno_h'),
  ]);
  return { gpsM: Number(gpsM), boyaPct: Number(boyaPct), margenH: Number(margenH) };
}

/**
 * ¿TENÍA TURNO A ESA HORA? Puro. `plan`: [{ dia, conductor_id, vehiculo_id,
 * turno }] de la víspera y del día. Con margen de `margenH` horas alrededor del
 * turno (el de día de 05:00 a 17:00, el de noche de 17:00 a 05:00). → true si
 * trabajaba con el coche (BOLT o el bot), si el coche tenía a alguien
 * planificado o si la persona tenía turno; false si no; null si no hay coche ni
 * persona con la que mirar.
 */
function teniaTurno(f, plan, margenH) {
  if (TRABAJANDO.has(f.bolt_situacion) || f.bot_estado === 'en_turno') return true;
  const personas = new Set([f.tarjeta_provisional ? null : f.conductor_id, f.bolt_conductor_id, f.bot_conductor_id].filter(Boolean).map(String));
  if (!f.vehiculo_id && !personas.size) return null;
  const m = margenH * 3600000;
  const ventana = p => (p.turno === 'dia'
    ? [instante(p.dia, HORA_DIA) - m, instante(p.dia, HORA_NOCHE) + m]
    : [instante(p.dia, HORA_NOCHE) - m, instante(mas(p.dia, 1), HORA_DIA) + m]);
  return plan.some(p => (String(p.vehiculo_id) === String(f.vehiculo_id) || personas.has(String(p.conductor_id)))
    && (([a, b]) => f.ms >= a && f.ms <= b)(ventana(p)));
}

/** ¿Estaba de baja (sin contrato) ese día la persona de la tarjeta? Puro. null si no hay persona. */
function deBaja(f, contratos) {
  if (!f.conductor_id || f.tarjeta_provisional) return null;
  const suyos = contratos.filter(c => String(c.conductor_id) === String(f.conductor_id));
  return !suyos.some(c => c.alta <= f.dia && (!c.baja || c.baja >= f.dia));
}

/**
 * EL JUICIO, puro: los motivos de una carga y si es urgente. `listo`: si ya
 * está todo mirado (la auditoría acabada, BOLT sin pendiente): hasta entonces
 * solo se juzga lo que no depende de eso (la baja).
 */
function juzgar(f, { u, plan = [], contratos = [] }) {
  const listoMapon = AUDITORIA_ACABADA.has(f.auditoria_estado);
  const listoBolt = f.bolt_estado !== 'pendiente' && f.bolt_estado != null && f.bot_estado != null;
  const motivos = [];
  const baja = deBaja(f, contratos);
  if (baja === true) motivos.push('de_baja');
  if (listoMapon && f.gps_distancia_m != null && Number(f.gps_distancia_m) >= u.gpsM) motivos.push('gps_lejos');
  const deficit = f.boya_error_pct == null ? null : Number(f.boya_error_pct);
  if (listoMapon && deficit != null && !boya.esMinimo(f) && deficit >= u.boyaPct) motivos.push('faltan_litros');
  const turno = listoBolt ? teniaTurno(f, plan, u.margenH) : null;
  if (turno === false) motivos.push('fuera_turno');
  return { motivos, urgente: baja === true, listo: listoMapon && listoBolt, deBaja: baja, enTurno: turno };
}

/** Qué se le dice a Ignacio de una carga rara. */
function textoAviso(f, motivos, u) {
  const partes = motivos.map(m => (m === 'gps_lejos' ? `${MOTIVOS[m].toLowerCase()} (a ${km(f.gps_distancia_m)})`
    : m === 'faltan_litros' ? `${MOTIVOS[m].toLowerCase()} (falta el ${Math.round(Number(f.boya_error_pct))} %)`
      : m === 'fuera_turno' ? `fuera de turno (nadie lo tenía a esa hora, ±${u.margenH} h)` : MOTIVOS[m].toLowerCase()));
  const importe = f.importe != null ? `${Number(f.importe).toFixed(2).replace('.', ',')} €` : '';
  return {
    titulo: `${motivos.includes('de_baja') ? 'Carga con la tarjeta de alguien dado de baja' : 'Carga rara de combustible'}: ${f.matricula || 'sin matrícula'}, ${f.cuando}`,
    texto: `${[importe, f.estacion ? String(f.estacion).split('\n')[0] : ''].filter(Boolean).join(' en ')}. ${partes.join('; ')}.`.replace(/^\. /, ''),
  };
}

let enCurso = null;

/**
 * LA PASADA: juzga las cargas nuevas o cambiadas de Madrid, guarda el juicio y
 * avisa de las raras. Nunca lanza: va detrás de la auditoría en el cron.
 */
function juzgarPendientes({ ahoraMs = Date.now() } = {}) {
  if (enCurso) return enCurso;
  enCurso = (async () => {
    if (!(await repo.con316())) return { sin316: true };
    const u = await umbrales();
    const desde = new Date(ahoraMs - MIRAR_DIAS * 864e5).toISOString();
    const filas = await repo.paraJuzgar({ sede: SEDE_FLOTA, desde });
    if (!filas.length) return { juzgadas: 0, avisadas: 0 };
    const dias = filas.map(f => f.dia).sort();
    const [plan, contratos, destinos] = await Promise.all([
      repo.planEntre(mas(dias[0], -1), dias[dias.length - 1]),
      repo.contratosDe([...new Set(filas.map(f => f.conductor_id).filter(Boolean))]),
      organizacion.quienes('avisos_combustible', { conSuplentes: false }).catch(() => []),
    ]);
    const ids = destinos.map(p => Number(p.id)).filter(Boolean);
    let avisadas = 0, anuladas = 0;
    for (const f of filas) {
      const j = juzgar(f, { u, plan, contratos });
      const antes = (f.rara_detalle && f.rara_detalle.avisados) || [];
      let avisados = antes;
      let avisada = false;
      // Avisar: rara, desde el día de los avisos, sin revisar, aún sin avisar, y con todo mirado (la urgente, ya).
      if (j.motivos.length && f.dia >= DESDE_AVISOS && !f.revisada && !f.avisada && (j.listo || j.urgente) && ids.length) {
        const t = textoAviso(f, j.motivos, u);
        for (const uid of ids) {
          await avisos.emitir({ tipo: T_AVISO, origenId: `${f.id}|${uid}`, usuarioId: uid, urgente: j.urgente,
            titulo: t.titulo, texto: t.texto, enlace: `/combustible#${f.id}` }).catch(e => console.error('⚠️  [Combustible] aviso:', e.message));
        }
        avisados = ids; avisada = true; avisadas++;
      }
      // Dejó de ser rara antes de revisarla: sus avisos ya no hacen falta.
      if (!j.motivos.length && f.avisada && !f.revisada && antes.length) {
        for (const uid of antes) {
          await avisos.resolverPorOrigen({ tipo: T_AVISO, origenId: `${f.id}|${uid}`, estado: 'anulado',
            nota: 'Ya no es una carga rara (se volvió a auditar)' }).catch(() => null);
        }
        anuladas++;
      }
      await repo.guardarJuicio(f.id, {
        motivos: j.motivos, urgente: j.urgente, avisada,
        detalle: { listo: j.listo, deBaja: j.deBaja, enTurno: j.enTurno, umbrales: u, avisados,
          gpsM: f.gps_distancia_m == null ? null : Number(f.gps_distancia_m), boyaPct: f.boya_error_pct },
      });
    }
    if (avisadas || anuladas) avisarCambio();
    return { juzgadas: filas.length, avisadas, anuladas };
  })().catch(e => { console.error('❌ [Combustible] Las cargas raras:', e.message); return { error: e.message }; })
    .finally(() => { enCurso = null; });
  return enCurso;
}

/** ¿Puede revisar? La llave /combustible/revisar (o superadmin/desarrollador). */
async function puedeRevisar(quien = {}) {
  if (['superadmin', 'desarrollador'].includes(quien.rol)) return true;
  if (!quien.usuarioId) return false;
  try { return (await permisos.clavesDe(quien.usuarioId)).has(CLAVE_REVISAR); } catch (_) { return false; }
}

/** REVISAR una carga rara: justificada, a investigar o para descontar, con nota. Cierra sus avisos. */
async function revisar(id, { resultado, nota } = {}, quien = {}) {
  if (!(await puedeRevisar(quien))) throw error('No tienes permiso para revisar cargas', 403);
  if (!(await repo.con316())) throw error('Falta aplicar la migración db/316 en Migraciones');
  if (!/^\d+$/.test(String(id || ''))) throw error('Repostaje no válido');
  if (!RESULTADOS[resultado]) throw error('Elige qué fue: justificada, a investigar o para descontar');
  const txt = String(nota || '').trim();
  if (txt.length < 3) throw error('Di qué se miró o por qué');
  const f = await repo.paraRevisar(id);
  if (!f) throw error('Ese repostaje no existe', 404);
  if (!f.rara_motivos || !f.rara_motivos.length) throw error('Esta carga no es rara: no hay nada que revisar', 409);
  await libro.conFirma({ usuarioId: quien.usuarioId, origen: 'combustible', accion: 'revision',
    motivo: `Carga rara ${f.matricula || id}: ${RESULTADOS[resultado]}` }, async cli => {
    await repo.guardarRevision(cli, { id, resultado, nota: txt.slice(0, 2000), usuarioId: quien.usuarioId });
  });
  const avisados = (f.rara_detalle && f.rara_detalle.avisados) || [];
  for (const uid of avisados) {
    await avisos.resolverPorOrigen({ tipo: T_AVISO, origenId: `${id}|${uid}`, autorId: quien.usuarioId,
      nota: `Revisada: ${RESULTADOS[resultado]}. ${txt}`.slice(0, 2000) }).catch(() => null);
  }
  avisarCambio();
  return { ok: true };
}

// ── El número del menú: las raras sin revisar (desde el día de los avisos) ──
contadores.registrarFuente('combustible', {
  async contar(q) {
    const tiene = c => q && (q.permisos === null || (Array.isArray(q.permisos) && q.permisos.includes(c)));
    if (!tiene(CLAVE_REVISAR)) return {};
    if (!cuenta || Date.now() - cuenta.en > 60000) {
      cuenta = { en: Date.now(), valor: repo.con316().then(h => (h ? repo.rarasSinRevisar({ sede: SEDE_FLOTA, desde: `${DESDE_AVISOS}T00:00:00+01:00` }) : { n: 0, urgentes: 0 })) };
      cuenta.valor.catch(() => { cuenta = null; });
    }
    const x = await cuenta.valor;
    return { 'combustible.raras': { n: x.n, tono: 'aviso',
      titulo: `${x.n} ${x.n === 1 ? 'carga rara' : 'cargas raras'} de combustible por revisar${x.urgentes ? ` (${x.urgentes} urgente${x.urgentes === 1 ? '' : 's'})` : ''}` } };
  },
});
module.exports = { juzgar, teniaTurno, deBaja, juzgarPendientes, revisar, puedeRevisar, MOTIVOS, RESULTADOS, DESDE_AVISOS, T_AVISO, CLAVE_REVISAR };
