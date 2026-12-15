// ============================================================
// LAS MULTAS — LA PUERTA (ítems 10 y 11 de la hoja de ruta, db/313, 30/11/2026)
// ============================================================
// Ignacio («Roadmap del ERP Telecab — Camilo», ítem 10):
//   · Las multas llegan de Angie (Formentera) por correo y DAIANE LAS SUBE al
//     ERP (Camilo, 30/11/2026: a mano; leer el correo, más adelante).
//   · La lista se ordena por fecha límite. Es URGENTE si faltan menos de 5 días
//     hábiles al subirla: plazo de respuesta de 24 horas hábiles. Si no, Daiane
//     la identifica al menos 5 días hábiles antes del vencimiento, y el ERP le
//     avisa cuando faltan 10. (Los cuatro números, en Parámetros.)
//   · Si no se puede identificar, Daiane la ESCALA a Angie y a Ignacio. Angie
//     no tiene usuario: le llega a Ignacio. El responsable POR DESCARTE es el
//     titular del coche en ese turno —el planificado (Camilo)—, con la
//     evidencia guardada.
//   · Diana ve el listado completo con su estado hasta el cierre.
//   · Se mide si Daiane valida en plazo, no cuántas multas se identifican.
// Ítem 11: el ERP propone el conductor (multas.sugerencia.js) y Daiane confirma.
// Solo constancia (Camilo): no se descuenta nada desde aquí.
'use strict';

const repo = require('./multas.repo');
const sugerencia = require('./multas.sugerencia');
const libro = require('../../services/libro');
const permisos = require('../../services/permisos');
const contadores = require('../../services/contadores');
const tablero = require('../../services/tablero');
const avisos = require('../../services/avisos');
const organizacion = require('../../services/organizacion');
const adjuntos = require('../../services/adjuntos');
const calendario = require('../../services/calendario');
const parametros = require('../../services/parametros');
const tareasProgramadas = require('../../services/tareasProgramadas');

const CLAVE_VER = '/multas';
const CLAVE_GESTIONAR = '/multas/gestionar';
const CLAVE_ESCALADO = '/multas/escalado';
const TOTAL = ['superadmin', 'desarrollador'];
const T_IDENTIFICAR = 'multa_identificar';
const T_ESCALADA = 'multa_escalada';
const A_PLAZO = 'multa_plazo';
const FICHERO = 'multa';
// Las que se suben antes de esto no avisan (el día que entra el módulo).
const DESDE = '2026-12-01';

const ESTADOS = {
  pendiente: { etiqueta: 'Por identificar', tono: 'gold' },
  escalada: { etiqueta: 'Escalada', tono: 'warn' },
  atribuida: { etiqueta: 'Atribuida', tono: 'green' },
  anulada: { etiqueta: 'Anulada', tono: 'muted' },
};
const RESULTADOS = { identificada: 'Identificada', descarte: 'Por descarte (titular del turno)' };

const error = (msg, status = 400) => Object.assign(new Error(msg), { status });
const texto = (v, max = 2000) => String(v == null ? '' : v).trim().slice(0, max);
const esIso = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const dmy = iso => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
const eur = n => `${Number(n || 0).toFixed(2).replace('.', ',')} €`;

async function puede(quien, llave) {
  if (!quien || !quien.usuarioId) return false;
  if (TOTAL.includes(quien.rol) && llave === CLAVE_VER) return true;
  try { return (await permisos.clavesDe(quien.usuarioId)).has(llave); } catch (_) { return false; }
}
const exigir = async (quien, llave, que) => { if (!await puede(quien, llave)) throw error(que || 'No tienes permiso para esto', 403); };
async function puedes(quien) {
  const [gestionar, escalado] = await Promise.all([puede(quien, CLAVE_GESTIONAR), puede(quien, CLAVE_ESCALADO)]);
  return { gestionar, escalado };
}

async function cargar(cli, id) {
  const m = await repo.porId(String(id), cli);
  if (!m) throw error('No existe esa multa', 404);
  return m;
}

// ── Los plazos (puro, con el calendario y los parámetros que se le pasen) ───
/**
 * Los plazos de una multa al subirla.
 *   cal: calendario de Madrid; p: { urgenteSi, horasUrgente, avisoDias, identificarDias }
 * → { urgente, quedan, responderAntes (Date|null), identificarAntes, avisarDesde }
 */
function plazos({ cal, hoy, ahora, limite, p }) {
  const quedan = cal.diasHabilesEntre(hoy, limite);
  if (quedan < p.urgenteSi) {
    const responderAntes = cal.sumarHorasHabiles(ahora, p.horasUrgente);
    const dia = calendario.partesMadrid(responderAntes).fecha;
    return { urgente: true, quedan, responderAntes, identificarAntes: dia, avisarDesde: null };
  }
  return { urgente: false, quedan, responderAntes: null,
    identificarAntes: cal.restarDiasHabiles(limite, p.identificarDias), avisarDesde: cal.restarDiasHabiles(limite, p.avisoDias) };
}

async function parametrosDe() {
  const [urgenteSi, horasUrgente, avisoDias, identificarDias, cambioTurno] = await Promise.all([
    parametros.valor('multas.urgente_si_quedan_dias_habiles'), parametros.valor('multas.urgente_respuesta_horas_habiles'),
    parametros.valor('multas.aviso_dias_habiles'), parametros.valor('multas.identificar_antes_dias_habiles'),
    parametros.valor('multas.cambio_turno_minutos'),
  ]);
  return { urgenteSi: Number(urgenteSi), horasUrgente: Number(horasUrgente), avisoDias: Number(avisoDias),
    identificarDias: Number(identificarDias), cambioTurno: Number(cambioTurno) };
}

/** Si la gestión de Daiane (identificarla o escalarla) llegó en plazo. */
function enPlazo(m, ahora = new Date()) {
  if (m.urgente && m.responder_antes) return ahora.getTime() <= new Date(m.responder_antes).getTime();
  return calendario.hoy(ahora) <= m.identificar_antes;
}

// ── Las tarjetas y el aviso ────────────────────────────────────────────────
tablero.registrarTipo(T_IDENTIFICAR, { etiqueta: 'Multa por identificar', abrir: 'Identificar al conductor', cierreManual: false });
tablero.registrarTipo(T_ESCALADA, { etiqueta: 'Multa escalada', abrir: 'Decidir quién es el responsable', cierreManual: false });
avisos.registrarTipo(A_PLAZO, { etiqueta: 'Multa a punto de vencer', modulo: 'multas', icono: 'fa-file-invoice' });

const primero = async funcion => {
  const t = await organizacion.quienes(funcion, { conSuplentes: false }).catch(() => []);
  return t.length ? t[0].id : null;
};
const titulo = m => `${m.organismo} · ${m.expediente} · ${m.matricula}`;
async function plazoDias(hasta) {
  const cal = await calendario.de('madrid');
  return Math.min(365, Math.max(0, cal.diasHabilesEntre(calendario.hoy(), hasta)));
}

// ── Subir ──────────────────────────────────────────────────────────────────
/** Lee y valida lo que se sube. */
function leerDatos({ organismo, expediente, matricula, fecha, hora, importe, limite, hecho } = {}) {
  const o = texto(organismo, 120), e = texto(expediente, 60), mat = texto(matricula, 15).toUpperCase().replace(/\s+/g, '');
  if (o.length < 2) throw error('Di el organismo (DGT, el ayuntamiento…)');
  if (e.length < 2) throw error('Di el número de expediente de la multa');
  if (!/^[A-Z0-9-]{4,15}$/.test(mat)) throw error('La matrícula no es válida');
  if (!esIso(fecha)) throw error('Di el día de la infracción');
  if (!/^\d{1,2}:\d{2}$/.test(String(hora || ''))) throw error('Di la hora de la infracción (hh:mm)');
  const [h, mi] = String(hora).split(':').map(Number);
  if (h > 23 || mi > 59) throw error('La hora de la infracción no es válida');
  const infraccionAt = calendario.instante(fecha, h * 60 + mi);
  if (infraccionAt.getTime() > Date.now()) throw error('La infracción no puede ser futura');
  const imp = Number(String(importe == null ? '' : importe).replace(',', '.'));
  if (!Number.isFinite(imp) || imp < 0 || imp > 100000) throw error('El importe no es válido');
  if (!esIso(limite)) throw error('Di la fecha límite para identificar al conductor');
  if (limite < fecha) throw error('La fecha límite no puede ser anterior a la infracción');
  return { organismo: o, expediente: e, matricula: mat, infraccionAt, importe: Math.round(imp * 100) / 100, limite, hecho: texto(hecho, 2000) || null };
}

/** SUBIR una multa (Daiane): sus datos; el PDF se sube después, a su ficha. → { id, urgente, dudosa } */
async function crear(datos = {}, quien = {}) {
  await exigir(quien, CLAVE_GESTIONAR, 'Subir multas es de quien tiene la llave «Multas · gestionar»');
  const d = leerDatos(datos);
  const [p, cal, veh] = await Promise.all([parametrosDe(), calendario.de('madrid'), repo.vehiculoDe(d.matricula)]);
  const ahora = new Date();
  const pl = plazos({ cal, hoy: calendario.hoy(ahora), ahora, limite: d.limite, p });
  const sug = await sugerencia.sugerir(d.matricula, d.infraccionAt, { ventanaMin: p.cambioTurno });
  const r = await libro.conFirma({ usuarioId: quien.usuarioId, origen: 'multas', accion: 'alta', motivo: `Multa subida: ${d.organismo} ${d.expediente}` }, async cli => {
    if (await repo.yaExiste(cli, d.organismo, d.expediente)) throw error('Esa multa ya está subida (mismo organismo y expediente)', 409);
    const id = await repo.insertar(cli, {
      ...d, infraccionAt: d.infraccionAt.toISOString(), vehiculoId: veh ? veh.id : null,
      urgente: pl.urgente, responderAntes: pl.responderAntes ? pl.responderAntes.toISOString() : null,
      identificarAntes: pl.identificarAntes, avisarDesde: pl.avisarDesde, sugerencia: sug, subidaPor: quien.usuarioId,
    });
    const m = { id, ...d };
    await tablero.nacer(cli, {
      tipo: T_IDENTIFICAR, origenId: id, enlace: `/multas#${id}`, sensible: true,
      titulo: `${pl.urgente ? 'URGENTE · ' : ''}Identificar la multa ${titulo(m)}`.slice(0, 200),
      descripcion: `${pl.urgente ? `Urgente: responder antes del ${dmy(pl.identificarAntes)}. ` : `Identificarla antes del ${dmy(pl.identificarAntes)}. `}`
        + `Fecha límite ante el organismo: ${dmy(d.limite)}. ${sug.propuesto ? `El ERP propone a ${sug.propuesto.nombre}.` : `Dudosa: ${sug.motivo}`}`,
      responsableId: await primero('multas'), plazoDias: await plazoDias(pl.identificarAntes),
    });
    return { id, urgente: pl.urgente, dudosa: sug.dudosa, deBaja: !!(veh && veh.de_baja), sinCoche: !veh };
  });
  avisarCambio();
  return r;
}

// ── Identificar, escalar, resolver ─────────────────────────────────────────
/** El conductor elegido, que exista. */
async function laPersona(conductorId) {
  const p = (await repo.personas()).find(x => x.id === String(conductorId));
  if (!p) throw error('No encuentro a esa persona');
  return p;
}

/**
 * ATRIBUIR a un conductor: Daiane la identifica (pendiente), o Ignacio decide
 * una escalada. Con la evidencia: la que propuso el ERP o lo que se escriba.
 */
async function atribuir(id, { conductorId, evidencia } = {}, quien = {}) {
  const pu = await puedes(quien);
  const ev = texto(evidencia);
  const r = await libro.conFirma({ usuarioId: quien.usuarioId, origen: 'multas', accion: 'cambio', motivo: 'Multa atribuida a un conductor' }, async cli => {
    const m = await cargar(cli, id);
    if (m.estado === 'pendiente' && !pu.gestionar) throw error('Identificar multas es de quien tiene la llave «Multas · gestionar»', 403);
    if (m.estado === 'escalada' && !pu.escalado) throw error('Una multa escalada la decide quien tiene la llave «Multas · escaladas»', 403);
    if (!['pendiente', 'escalada'].includes(m.estado)) throw error('Esta multa ya está resuelta', 409);
    const persona = await laPersona(conductorId);
    const s = m.sugerencia || {};
    const cand = (s.candidatos || []).find(c => c.conductorId === String(conductorId));
    // La evidencia: lo que respaldaba a esa persona, y lo que añada quien decide.
    const respaldo = cand ? cand.fuentes.map(f => `${sugerencia.FUENTES[f.fuente] || f.fuente}: ${f.texto}`).join(' ') : '';
    if (!respaldo && ev.length < 5) throw error('El ERP no tiene a esa persona como candidata: di por qué es ella (la evidencia)');
    const cambios = { estado: 'atribuida', conductor_id: Number(conductorId), resultado: 'identificada',
      evidencia: [respaldo, ev].filter(Boolean).join(' · '), atribuida_at: 'now', atribuida_por: quien.usuarioId };
    if (m.estado === 'pendiente') Object.assign(cambios, { gestionada_at: 'now', en_plazo: enPlazo(m) });
    await repo.cambiar(cli, m.id, cambios);
    await tablero.cerrarPorOrigen(cli, { tipo: m.estado === 'pendiente' ? T_IDENTIFICAR : T_ESCALADA, origenId: m.id, autorId: quien.usuarioId,
      nota: `Atribuida a ${persona.nombre}` });
    return { estado: 'atribuida', conductor: persona.nombre };
  });
  avisarCambio();
  return r;
}

/** ESCALAR (Daiane): no se puede identificar. Le llega a Ignacio (y Angie, sin usuario, por correo aparte). */
async function escalar(id, { motivo } = {}, quien = {}) {
  await exigir(quien, CLAVE_GESTIONAR, 'Escalar multas es de quien tiene la llave «Multas · gestionar»');
  const mo = texto(motivo);
  if (mo.length < 5) throw error('Di por qué no se puede identificar');
  const r = await libro.conFirma({ usuarioId: quien.usuarioId, origen: 'multas', accion: 'cambio', motivo: `Multa escalada: ${mo}` }, async cli => {
    const m = await cargar(cli, id);
    if (m.estado !== 'pendiente') throw error('Solo se escala una multa por identificar', 409);
    await repo.cambiar(cli, m.id, { estado: 'escalada', escalada_at: 'now', escalada_por: quien.usuarioId, escalada_motivo: mo,
      gestionada_at: 'now', en_plazo: enPlazo(m) });
    await tablero.cerrarPorOrigen(cli, { tipo: T_IDENTIFICAR, origenId: m.id, autorId: quien.usuarioId, nota: 'Escalada: no se puede identificar' });
    const t = (m.sugerencia || {}).titular;
    await tablero.nacer(cli, {
      tipo: T_ESCALADA, origenId: m.id, enlace: `/multas#${m.id}`, sensible: true,
      titulo: `Multa escalada: ${titulo(m)}`.slice(0, 200),
      descripcion: `No se puede identificar: ${mo}. Fecha límite ante el organismo: ${dmy(m.limite)}. `
        + (t ? `Por descarte sería el planificado en ese turno, ${t.nombre}.` : 'El cuadrante no tiene a nadie en ese turno: hay que elegir a mano.'),
      responsableId: await primero('multas_escalado'), plazoDias: await plazoDias(m.limite > calendario.hoy() ? m.limite : calendario.hoy()),
    });
    return { estado: 'escalada' };
  });
  avisarCambio();
  return r;
}

/** POR DESCARTE (Ignacio): el responsable es el titular del coche en ese turno (el planificado). */
async function descarte(id, { nota } = {}, quien = {}) {
  await exigir(quien, CLAVE_ESCALADO, 'Decidir una multa escalada es de quien tiene la llave «Multas · escaladas»');
  const r = await libro.conFirma({ usuarioId: quien.usuarioId, origen: 'multas', accion: 'cambio', motivo: 'Multa atribuida por descarte al titular del turno' }, async cli => {
    const m = await cargar(cli, id);
    if (m.estado !== 'escalada') throw error('Por descarte solo se resuelve una multa escalada', 409);
    const t = (m.sugerencia || {}).titular;
    if (!t) throw error('El cuadrante no tiene un titular en ese turno: elige al conductor a mano');
    await repo.cambiar(cli, m.id, { estado: 'atribuida', conductor_id: Number(t.conductorId), resultado: 'descarte',
      evidencia: [`Cuadrante: ${t.texto}`, `Escalada: ${m.escalada_motivo}`, texto(nota)].filter(Boolean).join(' · '),
      atribuida_at: 'now', atribuida_por: quien.usuarioId });
    await tablero.cerrarPorOrigen(cli, { tipo: T_ESCALADA, origenId: m.id, autorId: quien.usuarioId, nota: `Por descarte: ${t.nombre}` });
    return { estado: 'atribuida', conductor: t.nombre };
  });
  avisarCambio();
  return r;
}

/** ANULAR (Daiane): subida por error o retirada por el organismo. Nada se borra. */
async function anular(id, { motivo } = {}, quien = {}) {
  await exigir(quien, CLAVE_GESTIONAR, 'Anular multas es de quien tiene la llave «Multas · gestionar»');
  const mo = texto(motivo);
  if (mo.length < 3) throw error('Di por qué se anula');
  const r = await libro.conFirma({ usuarioId: quien.usuarioId, origen: 'multas', accion: 'cambio', motivo: `Multa anulada: ${mo}` }, async cli => {
    const m = await cargar(cli, id);
    if (m.estado === 'anulada') throw error('Ya está anulada', 409);
    await repo.cambiar(cli, m.id, { estado: 'anulada', anulada_at: 'now', anulada_por: quien.usuarioId, anulada_motivo: mo });
    for (const tipo of [T_IDENTIFICAR, T_ESCALADA]) {
      await tablero.cerrarPorOrigen(cli, { tipo, origenId: m.id, autorId: quien.usuarioId, nota: `Anulada: ${mo}` });
    }
    return { estado: 'anulada' };
  });
  avisarCambio();
  return r;
}

/** VOLVER A CALCULAR la sugerencia (por ejemplo, si BOLT aún no tenía datos). */
async function recalcular(id, quien = {}) {
  const pu = await puedes(quien);
  if (!pu.gestionar && !pu.escalado) throw error('No tienes permiso para esto', 403);
  const m = await cargar(null, id);
  if (!['pendiente', 'escalada'].includes(m.estado)) throw error('Esta multa ya está resuelta', 409);
  const p = await parametrosDe();
  const sug = await sugerencia.sugerir(m.matricula, new Date(m.infraccion_at), { ventanaMin: p.cambioTurno });
  await libro.conFirma({ usuarioId: quien.usuarioId, origen: 'multas', accion: 'cambio', motivo: 'Sugerencia de conductor recalculada' },
    cli => repo.cambiar(cli, m.id, { sugerencia: sug, dudosa: sug.dudosa }));
  return { dudosa: sug.dudosa };
}

// ── El aviso a 10 días hábiles ─────────────────────────────────────────────
async function avisarPlazos({ hoy = calendario.hoy() } = {}) {
  if (!await repo.hayTabla()) return { avisadas: 0 };
  const lista = await repo.porAvisar(hoy);
  if (!lista.length) return { avisadas: 0 };
  const destino = await primero('multas');
  let n = 0;
  for (const m of lista) {
    await avisos.emitir({
      tipo: A_PLAZO, origenId: m.id, usuarioId: destino, area: destino ? null : 'administracion', enlace: `/multas#${m.id}`,
      titulo: `Multa ${m.expediente} (${m.matricula}): vence el ${dmy(m.limite)}`,
      texto: `Hay que identificarla antes del ${dmy(m.identificar_antes)}.`,
    });
    await libro.conFirma({ usuarioId: null, origen: 'multas', accion: 'cambio', motivo: 'Aviso de plazo enviado' },
      cli => repo.cambiar(cli, m.id, { avisada_at: 'now' }));
    n++;
  }
  avisarCambio();
  return { avisadas: n };
}

tareasProgramadas.registrar({
  clave: 'multas.avisos',
  descripcion: 'Cada día a las 08:30: aviso a quien identifica las multas de las que llegan a 10 días hábiles de su fecha límite',
  desde: DESDE,
  toca: ahora => tareasProgramadas.cuando.diaria(ahora, { hora: '08:30' }),
  hacer: ({ periodo }) => avisarPlazos({ hoy: periodo }),
});

// ── Leer ───────────────────────────────────────────────────────────────────
function conSemaforo(m, cal, hoy) {
  const abierta = ['pendiente', 'escalada'].includes(m.estado);
  return { ...m, semaforo: abierta && esIso(m.identificar_antes) ? cal.semaforo(m.identificar_antes, hoy) : null };
}

async function lista(quien) {
  await exigir(quien, CLAVE_VER);
  const base = { estados: ESTADOS, resultados: RESULTADOS };
  if (!await repo.hayTabla()) return { filas: [], sinTabla: true, ...base };
  const [filas, cal, pu] = await Promise.all([repo.lista(), calendario.de('madrid'), puedes(quien)]);
  const hoy = calendario.hoy();
  // Lo que se mide: de las que Daiane ya gestionó, cuántas en plazo.
  const gestionadas = filas.filter(m => m.en_plazo !== null && m.estado !== 'anulada');
  return {
    filas: filas.map(m => { const { sugerencia: s, ...resto } = conSemaforo(m, cal, hoy); return { ...resto, propuesto: s && s.propuesto ? s.propuesto.nombre : null }; }),
    sinTabla: false, ...base, puede: pu,
    medida: { gestionadas: gestionadas.length, enPlazo: gestionadas.filter(m => m.en_plazo).length },
  };
}

async function ficha(id, quien) {
  await exigir(quien, CLAVE_VER);
  const [m, cal, pu] = await Promise.all([cargar(null, id), calendario.de('madrid'), puedes(quien)]);
  const otras = m.conductor_id ? await repo.otrasDe(m.conductor_id, m.id) : [];
  return { ...conSemaforo(m, cal, calendario.hoy()), otras, puede: pu };
}

async function personas(quien) {
  const pu = await puedes(quien);
  if (!pu.gestionar && !pu.escalado) throw error('No tienes permiso para esto', 403);
  return { personas: await repo.personas() };
}

/** El historial de una persona, para su expediente (ítem 9): número e importe. */
const deConductor = id => repo.deConductor(id);

// ── El PDF de la multa ─────────────────────────────────────────────────────
const quienDe = q => ({ usuarioId: q && (q.usuarioId || q.id), rol: q && q.rol });
adjuntos.registrarDueno(FICHERO, {
  etiqueta: 'Multa',
  ver: async q => puede(quienDe(q), CLAVE_VER),
  adjuntar: async q => puede(quienDe(q), CLAVE_GESTIONAR),
});

// ── El número del menú ─────────────────────────────────────────────────────
let cuenta = null;
function avisarCambio() { cuenta = null; contadores.cambio('multas'); }
contadores.registrarFuente('multas', {
  async contar(q) {
    const tiene = c => q && (q.permisos === null || (Array.isArray(q.permisos) && q.permisos.includes(c)));
    const gestiona = tiene(CLAVE_GESTIONAR), escala = tiene(CLAVE_ESCALADO);
    if (!gestiona && !escala) return {};
    if (!cuenta || Date.now() - cuenta.en > 60000) {
      cuenta = { en: Date.now(), valor: repo.hayTabla().then(h => (h ? repo.cuantos() : { pendientes: 0, urgentes: 0, escaladas: 0 })) };
      cuenta.valor.catch(() => { cuenta = null; });
    }
    const c = await cuenta.valor;
    const n = (gestiona ? c.pendientes : 0) + (escala ? c.escaladas : 0);
    const urgente = gestiona && c.urgentes > 0;
    return { 'multas.pendientes': { n, tono: 'aviso', titulo: `${n} ${n === 1 ? 'multa' : 'multas'} por resolver${urgente ? ` (${c.urgentes} urgentes)` : ''}` } };
  },
});

// ── LO QUE HARÍA «SUBIR», SIN SUBIR NADA (15/12/2026) ───────────────────────
// El asistente de IA (modules/IA/herramientas/flota_cambios.js) enseña la multa
// ANTES de que la persona confirme subirla: si será urgente, hasta cuándo hay
// para identificarla, si ya estaba subida y a quién propone el ERP. Las mismas
// comprobaciones y los mismos cálculos que `crear`, sin escribir; al subirla,
// `crear` los vuelve a hacer.
async function previaAlta(datos = {}, quien = {}) {
  await exigir(quien, CLAVE_GESTIONAR, 'Subir multas es de quien tiene la llave «Multas · gestionar»');
  const d = leerDatos(datos);
  const [p, cal, veh, ya] = await Promise.all([parametrosDe(), calendario.de('madrid'), repo.vehiculoDe(d.matricula),
    repo.yaExiste(null, d.organismo, d.expediente)]);
  if (ya) throw error('Esa multa ya está subida (mismo organismo y expediente)', 409);
  const ahora = new Date();
  const pl = plazos({ cal, hoy: calendario.hoy(ahora), ahora, limite: d.limite, p });
  const sug = await sugerencia.sugerir(d.matricula, d.infraccionAt, { ventanaMin: p.cambioTurno });
  return {
    datos: d, urgente: pl.urgente, identificarAntes: pl.identificarAntes,
    responderAntes: pl.responderAntes ? pl.responderAntes.toISOString() : null,
    sinCoche: !veh, deBaja: !!(veh && veh.de_baja),
    propuesto: sug.propuesto ? sug.propuesto.nombre : null, dudosa: !!sug.dudosa, motivo: sug.motivo || null,
  };
}

module.exports = {
  previaAlta,
  crear, atribuir, escalar, descarte, anular, recalcular, avisarPlazos, lista, ficha, personas, deConductor, puede,
  plazos, enPlazo, leerDatos, ESTADOS, RESULTADOS, CLAVE_VER, CLAVE_GESTIONAR, CLAVE_ESCALADO, T_IDENTIFICAR, T_ESCALADA, eur,
};
