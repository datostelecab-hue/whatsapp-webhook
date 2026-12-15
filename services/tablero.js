// ============================================================
// EL TABLERO DE TAREAS — el lugar único del trabajo pendiente (db/251)
// ============================================================
// Ítem 1 de docs/Hoja de ruta.md, entrega 1a (16/11/2026). Una tarjeta es algo
// que alguien tiene que hacer, con su responsable, su plazo en días hábiles y
// su historia. Lo que decidieron Camilo e Ignacio el 16/11/2026:
//
//   · A MANO (o desde el chat): cualquiera la crea, para otro o para sí, y
//     espera a que la apruebe quien tiene la función «tareas_aprueba»
//     (Ignacio). El plazo cuenta desde que la aprueba.
//   · DE UN TICKET: cada ticket nuevo crea su tarjeta «por asignar», y quien
//     tiene «tareas_asigna» (Ignacio) le pone responsable y plazo a mano. Cerrar
//     la tarjeta cierra el ticket, y al revés (modules/Ticketera/tarjetas.js).
//   · CERRAR NO PIDE APROBACIÓN: pasa a «cerrada» y ya.
//
// LAS COLUMNAS: por aprobar → por asignar → por hacer → en curso → bloqueada →
// cerrada (y, sin columna, rechazada y anulada).
//
// LOS TIPOS de tarjeta los registra cada módulo (`registrarTipo`): si pide
// aprobación, si se puede cerrar a mano y qué hace al cerrarse en su origen.
// LAS COLAS (entrega 1c: J, −J, correcciones de fichaje) nacen ya asignadas y
// las cierra su origen: services/tableroColas.js.
//
// QUIÉN VE QUÉ: cada uno, las suyas (de las que es responsable, las que creó y
// en las que colabora); quien lleva un área o es superior, las de su gente
// (organizacion.equipo); quien tiene «ve_todos_los_tableros» o reparte
// («tareas_asigna»), todas; quien aprueba, las que esperan su aprobación.
//
// CADA CAMBIO, dentro de una transacción firmada en el libro (A4), deja su
// evento en la historia de la tarjeta, y después avisa: contadores (A9),
// tiempo real (A7) y, lo que importa, una notificación al móvil (A8).
'use strict';

const libro = require('./libro');
const calendario = require('./calendario');
const organizacion = require('./organizacion');
const repo = require('./repo/tablero');
const contadores = require('./contadores');
const tiempoReal = require('./tiempoReal');
const tareasProgramadas = require('./tareasProgramadas');
const adjuntos = require('./adjuntos');

const TRABAJANDO = ['por_hacer', 'en_curso', 'bloqueada'];
const ABIERTAS = ['por_aprobar', 'por_asignar', ...TRABAJANDO];
const FINALES = ['cerrada', 'rechazada', 'anulada'];
const ETIQUETA_ESTADO = {
  por_aprobar: 'Por aprobar', por_asignar: 'Por asignar', por_hacer: 'Por hacer', en_curso: 'En curso',
  bloqueada: 'Bloqueada', cerrada: 'Cerrada', rechazada: 'Rechazada', anulada: 'Anulada',
};
const URL_TABLERO = '/tablero';

function conEstado(e, status) { e.status = status; return e; }
const error = (msg, status = 400) => conEstado(new Error(msg), status);
const entero = v => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : null; };
const texto = (v, max) => String(v == null ? '' : v).trim().slice(0, max);

// ── Los tipos de tarjeta ───────────────────────────────────────────────────
const TIPOS = new Map();

/**
 * Un módulo dice cómo son sus tarjetas:
 *   aprobacion   true: nace «por aprobar» (las de a mano).
 *   cierreManual false: no se cierra desde el tablero; la cierra su origen (las
 *                colas de 1c: una J se cierra al aprobarla en su pantalla).
 *   alCerrar(tarea, { quien, nota, estadoOrigen }): lo que hace en su origen al
 *                cerrarla desde el tablero (un ticket: cerrar el ticket, que a
 *                su vez cierra la tarjeta). Sin él, se cierra aquí.
 *   alAsignar(tarea, { responsable, quien }): lo que hace en su origen.
 *   abrir        el texto del enlace a su origen en la ficha («Abrir la J»).
 *   verOrigen(tarea, usuarioId) → lo que la ficha enseña de su origen, para
 *                quien puede ver la tarjeta aunque no pueda abrir el origen
 *                (un mensaje de un canal privado, para quien aprueba), con
 *                `puedeAbrir`: si el enlace le sirve.
 */
function registrarTipo(tipo, { etiqueta, aprobacion = false, cierreManual = true, alCerrar = null, alAsignar = null, abrir = null, verOrigen = null } = {}) {
  if (!/^[a-z][a-z_]{0,23}$/.test(String(tipo || ''))) throw new Error(`Tipo de tarjeta no válido: «${tipo}»`);
  TIPOS.set(tipo, { tipo, etiqueta: etiqueta || tipo, aprobacion, cierreManual, alCerrar, alAsignar, abrir: abrir || 'Abrir', verOrigen });
}
const tipoDe = t => TIPOS.get(t) || { tipo: t, etiqueta: t, aprobacion: false, cierreManual: true, abrir: 'Abrir' };

// Sin aprobación desde el 04/12/2026 (Camilo: «todas las tareas que se crean no
// necesitan aprobación, directamente se va a la persona; cualquiera puede
// ponerle tareas a otro, desde el chat o desde el mismo tablero»).
registrarTipo('manual', { etiqueta: 'Tarea' });

// ── Quién es quién ─────────────────────────────────────────────────────────
/** Lo que hace falta saber de quien mira para decidir qué ve y qué puede hacer. */
async function contexto(usuarioId) {
  const id = entero(usuarioId);
  if (!id) throw error('Sesión requerida', 401);
  const [aprueba, asigna, equipo] = await Promise.all([
    organizacion.tiene(id, 'tareas_aprueba'), organizacion.tiene(id, 'tareas_asigna'), organizacion.equipo(id),
  ]);
  return { id, aprueba, asigna, todos: !!equipo.todos || asigna, equipo: new Set(equipo.personas.map(p => p.id)) };
}

function puedeVer(ctx, t) {
  if (ctx.todos) return true;
  if (ctx.aprueba && t.estado === 'por_aprobar') return true;
  // Quien la aprobó, la rechazó o la cerró la sigue viendo (17/11/2026: Carlos
  // rechazaba una y le salía «no existe», porque ya no estaba por aprobar).
  if (t.aprobada_por === ctx.id || t.cerrada_por === ctx.id) return true;
  if (t.responsable_id === ctx.id || t.creada_por === ctx.id || (t.colaboradores || []).includes(ctx.id)) return true;
  return !!(t.responsable_id && ctx.equipo.has(t.responsable_id));
}

/** Lo que puede hacer con ella quien mira (la pantalla enseña solo eso). */
function permisos(ctx, t) {
  const tipo = tipoDe(t.tipo);
  const lleva = t.responsable_id === ctx.id;
  const viva = !FINALES.includes(t.estado);
  return {
    aprobar: ctx.aprueba && t.estado === 'por_aprobar',
    asignar: ctx.asigna && t.estado === 'por_asignar',
    reasignar: ctx.asigna && TRABAJANDO.includes(t.estado),
    cambiarPlazo: ctx.asigna && TRABAJANDO.includes(t.estado),
    mover: (lleva || ctx.asigna) && TRABAJANDO.includes(t.estado),
    cerrar: (lleva || ctx.asigna) && TRABAJANDO.includes(t.estado) && tipo.cierreManual,
    anular: viva && (ctx.asigna || (t.creada_por === ctx.id && t.estado === 'por_aprobar')),
    comentar: puedeVer(ctx, t),
    // Los ficheros de la tarjeta (db/270): quien la ve, si no está rechazada ni anulada.
    adjuntar: puedeVer(ctx, t) && !['rechazada', 'anulada'].includes(t.estado),
    colaboradores: (lleva || ctx.asigna) && TRABAJANDO.includes(t.estado),
  };
}

async function exigirPersona(id) {
  const p = entero(id) ? await repo.persona(entero(id)) : null;
  if (!p || p.estado === 'bloqueado' || p.rol === 'conductor') throw error('Esa persona no puede llevar tarjetas (no existe, está bloqueada o es un conductor)');
  return p;
}

// ── El plazo ───────────────────────────────────────────────────────────────
/**
 * El plazo que se pide: `{ dias }` (días hábiles desde hoy, el de hoy no
 * cuenta) o `{ venceEl: 'aaaa-mm-dd' }`. → { plazoDias, venceEl } ya calculado.
 */
async function plazoDe({ plazoDias, venceEl } = {}, { obligatorio = true } = {}) {
  const cal = await calendario.de('madrid');
  const hoy = calendario.hoy();
  if (venceEl != null && venceEl !== '') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(venceEl))) throw error('La fecha límite va como aaaa-mm-dd');
    if (venceEl < hoy) throw error('La fecha límite no puede ser anterior a hoy');
    return { plazoDias: Math.max(0, cal.diasHabilesEntre(hoy, venceEl)), venceEl: String(venceEl) };
  }
  if (plazoDias != null && plazoDias !== '') {
    const n = Number(plazoDias);
    if (!Number.isInteger(n) || n < 0 || n > 365) throw error('El plazo va en días hábiles, de 0 a 365');
    return { plazoDias: n, venceEl: n === 0 ? cal.habilEnODespues(hoy) : cal.sumarDiasHabiles(hoy, n) };
  }
  if (obligatorio) throw error('Falta el plazo: en días hábiles o con una fecha límite');
  return { plazoDias: null, venceEl: null };
}

/** El semáforo y lo que queda, para la pantalla. Sin plazo o acabada, nada. */
async function semaforoDe(t, cal, hoy) {
  if (!t.vence_el || FINALES.includes(t.estado) || !TRABAJANDO.includes(t.estado)) return null;
  return { color: cal.semaforo(t.vence_el, hoy), quedan: cal.diasHabilesEntre(hoy, t.vence_el) };
}

// ── Los grupos de tarjetas (27/11/2026) ───────────────────────────────────
// Camilo: «sepárale a Diana el tablero por tareas: altas, bajas, etc.; todo se
// le está acumulando». Cada tipo cae en un grupo por su nombre, y el tablero
// enseña una pestaña por grupo con su número. Lo que no casa con ninguno, «Otras».
const GRUPOS = [
  { id: 'altas', etiqueta: 'Altas', es: /^(alta_|gestoria_plantilla$)/ },
  { id: 'bajas', etiqueta: 'Bajas médicas', es: /^baja_/ },
  { id: 'ausencias', etiqueta: 'Ausencias', es: /^ausencias_/ },
  { id: 'nomina', etiqueta: 'Nómina', es: /^(nomina_|gestoria_proforma$)/ },
  { id: 'firmas', etiqueta: 'Firmas y cartas', es: /^(firma_|comunicaciones_)/ },
  { id: 'sanciones', etiqueta: 'Sanciones', es: /^sancion_/ },
  { id: 'multas', etiqueta: 'Multas', es: /^multa_/ },
  { id: 'caja', etiqueta: 'Caja', es: /^caja_/ },
  { id: 'salidas', etiqueta: 'Salidas y finiquitos', es: /^(salida_|finiquito_)/ },
  { id: 'comunicados', etiqueta: 'Comunicados', es: /^comunicado_/ },
  { id: 'j', etiqueta: 'J y −J', es: /^(j_|menos_j|km_)/ },
  { id: 'tickets', etiqueta: 'Tickets y mensajes', es: /^(ticket|mensaje)$/ },
];
const OTRAS = { id: 'otras', etiqueta: 'Otras' };
const grupoDe = tipo => GRUPOS.find(g => g.es.test(String(tipo || ''))) || OTRAS;

// ── Lo que ve la pantalla ──────────────────────────────────────────────────
function publica(ctx, t, sem) {
  const g = grupoDe(t.tipo);
  return {
    id: Number(t.id), tipo: t.tipo, tipoEtiqueta: tipoDe(t.tipo).etiqueta, origenId: t.origen_id,
    grupo: g.id, grupoEtiqueta: g.etiqueta,
    titulo: t.titulo, descripcion: t.sensible ? null : t.descripcion, enlace: t.enlace, sensible: t.sensible,
    // Lo que dice el enlace a su origen, y si se cierra allí (las colas).
    abrir: tipoDe(t.tipo).abrir, seCierraEnSuOrigen: !tipoDe(t.tipo).cierreManual,
    estado: t.estado, estadoEtiqueta: ETIQUETA_ESTADO[t.estado],
    responsable: t.responsable_id ? { id: t.responsable_id, nombre: t.responsable_nombre } : null,
    creadaPor: t.creada_por ? { id: t.creada_por, nombre: t.creada_por_nombre } : null,
    creadaAt: t.creada_at,
    plazo: { dias: t.plazo_dias, venceEl: t.vence_el, desde: t.plazo_desde, semaforo: sem ? sem.color : null, quedan: sem ? sem.quedan : null },
    bloqueoMotivo: t.bloqueo_motivo, cerradaAt: t.cerrada_at, cierreNota: t.cierre_nota, motivoDemora: t.motivo_demora,
    colaboradores: (t.colaboradores || []).map(Number), comentarios: t.comentarios, actualizadaAt: t.actualizada_at,
    puede: permisos(ctx, t),
  };
}

/**
 * Las tarjetas de una vista: 'mias' (de las que es responsable, creó o
 * colabora, y a quien aprueba, todas las que esperan aprobación), 'equipo'
 * (las de su gente; todas si ve todos los tableros), 'pendientes' (las que
 * esperan su aprobación o su asignación) o 'persona' (lo que lleva `persona`).
 */
async function listar(usuarioId, { vista = 'mias', acabadasDias = 14, persona = null } = {}) {
  const ctx = await contexto(usuarioId);
  const dias = Math.min(Math.max(Number(acabadasDias) || 14, 0), 90);
  let filas;
  // En «Mi tablero» de quien aprueba van también TODAS las que esperan su
  // aprobación: a él no le aprueba nadie, y son su trabajo (Camilo, 16/11/2026).
  if (vista === 'mias') filas = await repo.listar({ usuarioId: ctx.id, estados: ctx.aprueba ? ['por_aprobar'] : null, acabadasDias: dias });
  else if (vista === 'equipo') {
    filas = ctx.todos ? await repo.listar({ todas: true, acabadasDias: dias })
      : await repo.listar({ responsables: [...ctx.equipo], acabadasDias: dias });
  } else if (vista === 'pendientes') {
    const estados = [...(ctx.aprueba ? ['por_aprobar'] : []), ...(ctx.asigna ? ['por_asignar'] : [])];
    filas = estados.length ? await repo.listar({ estados, acabadasDias: 0 }) : [];
    filas = filas.filter(t => estados.includes(t.estado));
  } else if (vista === 'persona') {
    // El tablero de UNA persona (20/11/2026): solo lo que LLEVA ella, no lo que
    // pidió ni donde colabora. Se ve si es uno mismo, de su gente o lo ve todo;
    // si no, 404 como una tarjeta que no se ve: ni se sabe que existe.
    const pid = entero(persona);
    if (!pid || !(ctx.todos || pid === ctx.id || ctx.equipo.has(pid))) throw error('No existe ese tablero', 404);
    filas = (await repo.listar({ responsables: [pid], acabadasDias: dias })).filter(t => t.responsable_id === pid);
  } else throw error(`Vista desconocida: «${vista}»`);
  const cal = await calendario.de('madrid');
  const hoy = calendario.hoy();
  const visibles = filas.filter(t => puedeVer(ctx, t));
  return Promise.all(visibles.map(async t => publica(ctx, t, await semaforoDe(t, cal, hoy))));
}

/** Una tarjeta con su historia, sus comentarios y lo que se puede hacer con ella. */
async function ficha(usuarioId, id) {
  const ctx = await contexto(usuarioId);
  const t = entero(id) ? await repo.una(null, entero(id)) : null;
  if (!t || !puedeVer(ctx, t)) throw error('Esa tarjeta no existe o no es de las que puedes ver', 404);
  const cal = await calendario.de('madrid');
  const ver = tipoDe(t.tipo).verOrigen;
  const quien = { id: ctx.id };
  const [eventos, comentarios, origen, ficherosTarjeta] = await Promise.all([repo.eventos(t.id), repo.comentarios(t.id),
    ver && t.origen_id && !t.sensible ? Promise.resolve(ver(t, ctx.id)).catch(() => null) : null,
    adjuntos.lista('tarea', t.id, quien).catch(() => [])]);
  const ficherosComentarios = await Promise.all(comentarios.map(c => adjuntos.lista('tarea_comentario', c.id, quien).catch(() => [])));
  return {
    ...publica(ctx, t, await semaforoDe(t, cal, calendario.hoy())),
    origen: origen || null,
    adjuntos: ficherosTarjeta,
    yo: ctx.id,
    historia: eventos.map(e => ({ tipo: e.tipo, autor: e.autor_nombre, en: e.en, datos: e.datos, motivo: e.motivo })),
    comentariosLista: comentarios.map((c, i) => ({ id: Number(c.id), autor: c.autor_nombre, autorId: c.autor_id, texto: c.texto, en: c.creado_at, mio: c.autor_id === ctx.id,
      adjuntos: ficherosComentarios[i] })),
  };
}

// ── Avisar ─────────────────────────────────────────────────────────────────
tiempoReal.registrarCanal('tablero', { etiqueta: 'Tablero de tareas', puede: async q => !!(q && q.id) });

let _push = null;
const push = () => (_push || (_push = require('./notificacionesPush')));

/** Quiénes tienen que enterarse de un cambio en una tarjeta. */
async function interesados(t) {
  const ids = new Set([t.responsable_id, t.creada_por, ...(t.colaboradores || [])].filter(Boolean).map(Number));
  const funciones = [];
  if (t.estado === 'por_aprobar') funciones.push('tareas_aprueba');
  funciones.push('tareas_asigna');
  for (const f of funciones) (await organizacion.quienes(f)).forEach(p => ids.add(p.id));
  return [...ids];
}

/**
 * Después de cambiar (ya fuera de la transacción): el tiempo real y los
 * contadores a los interesados, y la notificación a quien toque. Nunca lanza:
 * un aviso que no sale no deshace el cambio.
 */
async function avisar(id, { notificar = [], aviso = null } = {}) {
  try {
    const t = await repo.una(null, id);
    if (!t) return;
    const para = await interesados(t);
    tiempoReal.publicar('tablero', { id: Number(id), estado: t.estado }, { para });
    contadores.cambio('tareas', { para });
    const a = [...new Set(notificar.filter(Boolean).map(Number))];
    if (aviso && a.length) {
      await push().enviar(a, {
        titulo: aviso.titulo,
        cuerpo: t.sensible ? `${tipoDe(t.tipo).etiqueta}` : t.titulo,
        url: `${URL_TABLERO}?tarjeta=${id}`,
        etiqueta: `tarea-${id}`,
      });
    }
  } catch (e) {
    console.error(`❌ [Tablero] aviso de la tarjeta ${id}:`, e.message);
  }
}

// Escribir: transacción firmada, la tarjeta cogida, el cambio y su evento.
async function escribir(ctx, id, { accion, motivo } = {}, fn) {
  return libro.conFirma({ usuarioId: ctx.id, origen: 'tablero', accion, motivo }, async cli => {
    const t = await repo.una(cli, id, { bloquear: true });
    if (!t || !puedeVer(ctx, t)) throw error('Esa tarjeta no existe o no es de las que puedes ver', 404);
    return fn(cli, t);
  });
}

// ── Crear ──────────────────────────────────────────────────────────────────
/**
 * Una tarea a mano: para otra persona o para uno mismo, con responsable y
 * plazo. Le llega DIRECTAMENTE a quien la hace, «por hacer», y el plazo cuenta
 * ya (04/12/2026, Camilo: «todas las tareas que se crean no necesitan
 * aprobación, directamente se va a la persona; cualquiera puede ponerle tareas
 * a otro, desde el chat o desde el mismo tablero»). Antes, la que era para otra
 * persona esperaba a «tareas_aprueba». Un mensaje del chat (2b) la crea igual,
 * con su `origenId` y el `enlace` al mensaje. Solo un tipo registrado con
 * `aprobacion` (hoy, ninguno) seguiría esperando.
 *   → la tarjeta
 */
async function crear(usuarioId, { titulo, descripcion, responsableId, plazoDias, venceEl } = {}, { tipo = 'manual', origenId = null, enlace = null } = {}) {
  const ctx = await contexto(usuarioId);
  const tit = texto(titulo, 200);
  if (!tit) throw error('Ponle un título a la tarea');
  const resp = await exigirPersona(responsableId);
  const plazo = await plazoDe({ plazoDias, venceEl });
  const paraSi = resp.id === ctx.id;
  const conAprobacion = tipoDe(tipo).aprobacion && !ctx.aprueba && !paraSi;
  const id = await libro.conFirma({ usuarioId: ctx.id, origen: 'tablero', accion: 'alta' }, async cli => {
    const nueva = await repo.insertar(cli, {
      tipo, origenId, titulo: tit, descripcion: texto(descripcion, 4000) || null, enlace,
      estado: conAprobacion ? 'por_aprobar' : 'por_hacer', responsableId: resp.id, creadaPor: ctx.id,
      // Por aprobar, el plazo queda pedido en días y cuenta al aprobarla.
      plazoDias: plazo.plazoDias, venceEl: conAprobacion ? null : plazo.venceEl, plazoDesde: conAprobacion ? null : new Date(),
      // Sin aprobación no hay quien la apruebe: solo si el tipo la pide y no la espera.
      aprobadaAt: !conAprobacion && tipoDe(tipo).aprobacion ? new Date() : null,
      aprobadaPor: !conAprobacion && tipoDe(tipo).aprobacion ? ctx.id : null,
    });
    await repo.evento(cli, nueva, { tipo: 'creada', autorId: ctx.id, datos: { responsable: resp.nombre, plazoDias: plazo.plazoDias, venceEl: plazo.venceEl } });
    // Con un tipo que aún pide aprobación, la que no la espera queda dicha.
    if (!conAprobacion && tipoDe(tipo).aprobacion) {
      await repo.evento(cli, nueva, { tipo: 'aprobada', autorId: ctx.id, datos: ctx.aprueba ? { porQuienLaCrea: true } : { paraSiMismo: true } });
    }
    return nueva;
  });
  if (conAprobacion) {
    const aprobadores = (await organizacion.quienes('tareas_aprueba')).map(p => p.id);
    await avisar(id, { notificar: aprobadores, aviso: { titulo: 'Tarea por aprobar' } });
  } else {
    await avisar(id, { notificar: resp.id !== ctx.id ? [resp.id] : [], aviso: { titulo: 'Tienes una tarea nueva' } });
  }
  return ficha(ctx.id, id);
}

/**
 * Una tarjeta que nace de otra cosa (un ticket, una J), sin pasar por nadie.
 * Va dentro de la transacción de quien la crea (`cli`). → { id, nueva, reabierta }
 *   · sin `responsableId`: «por asignar», sin plazo (la reparte quien asigna);
 *   · con él (las colas de la 1c y las vacaciones): «por hacer», a su nombre y
 *     con `plazoDias` hábiles desde hoy.
 * Si ya tiene una viva, esa. Si la tenía CERRADA y su origen vuelve a estar
 * pendiente (una J aprobada que se edita, un ticket que se reabre), se reabre
 * la misma: su historia sigue en un sitio. Si la anularon, no vuelve a nacer:
 * alguien decidió que eso no es una tarjeta (lo mira quien llama).
 */
async function nacer(cli, { tipo, origenId, titulo, enlace, sensible = false, descripcion = null, responsableId = null, plazoDias = null, creadaPor = null }) {
  const ya = await repo.porOrigen(cli, tipo, origenId);
  if (ya && ya.estado !== 'cerrada') return { id: Number(ya.id), nueva: false };
  const resp = entero(responsableId);
  const plazo = resp ? await plazoDe({ plazoDias: plazoDias == null ? 0 : plazoDias }) : { plazoDias: null, venceEl: null };
  const ahora = new Date();
  const reparto = resp
    ? { estado: 'por_hacer', responsable_id: resp, plazo_dias: plazo.plazoDias, vence_el: plazo.venceEl, plazo_desde: ahora, asignada_at: ahora }
    : { estado: 'por_asignar', responsable_id: null, plazo_dias: null, vence_el: null, plazo_desde: null, asignada_at: null };
  const datos = resp ? { responsable: (await repo.persona(resp) || {}).nombre || null, plazoDias: plazo.plazoDias, venceEl: plazo.venceEl } : {};
  if (ya) {
    await repo.cambiar(cli, ya.id, {
      ...reparto, asignada_por: null, cerrada_at: null, cerrada_por: null, cierre_nota: null, motivo_demora: null,
      bloqueo_motivo: null, vencida_avisada_at: null, titulo: texto(titulo, 200) || ya.titulo,
    });
    await repo.evento(cli, ya.id, { tipo: 'reabierta', datos: { porSuOrigen: true, ...datos } });
    return { id: Number(ya.id), nueva: false, reabierta: true };
  }
  const id = await repo.insertar(cli, {
    tipo, origenId, titulo: texto(titulo, 200) || tipoDe(tipo).etiqueta, enlace, sensible, descripcion,
    estado: reparto.estado, responsableId: resp, creadaPor: entero(creadaPor), plazoDias: plazo.plazoDias,
    venceEl: plazo.venceEl, plazoDesde: reparto.plazo_desde, asignadaAt: reparto.asignada_at,
  });
  await repo.evento(cli, id, { tipo: 'creada', datos: { origen: tipo, origenId: String(origenId), ...datos } });
  return { id, nueva: true };
}

/**
 * Su origen cambió mientras espera (una J pendiente que pasa de RRHH a
 * Tráfico): el título nuevo y, si nadie la ha repartido a mano, el responsable
 * que le toca ahora. Lo que repartió una persona no se pisa. → id si cambió.
 */
async function ajustarPorOrigen(cli, { tipo, origenId, titulo, responsableId = null }) {
  const t = await repo.porOrigen(cli, tipo, origenId);
  if (!t || FINALES.includes(t.estado)) return null;
  const cambios = {};
  const tit = texto(titulo, 200);
  if (tit && tit !== t.titulo) cambios.titulo = tit;
  const resp = entero(responsableId);
  let de = null;
  if (resp && !t.asignada_por && TRABAJANDO.includes(t.estado) && t.responsable_id !== resp) {
    de = t.responsable_nombre;
    cambios.responsable_id = resp;
    cambios.asignada_at = new Date();
  }
  if (!Object.keys(cambios).length) return null;
  await repo.cambiar(cli, t.id, cambios);
  if (cambios.responsable_id) {
    const a = (await repo.persona(resp) || {}).nombre || null;
    await repo.evento(cli, t.id, { tipo: 'reasignada', motivo: 'Cambió en su origen', datos: { de, a, porSuOrigen: true } });
  }
  return Number(t.id);
}

// ── Aprobar o rechazar (las de a mano) ─────────────────────────────────────
async function aprobar(usuarioId, id, { plazoDias, venceEl, responsableId } = {}) {
  const ctx = await contexto(usuarioId);
  let resp = null;
  const r = await escribir(ctx, entero(id), { accion: 'aprobacion' }, async (cli, t) => {
    if (!permisos(ctx, t).aprobar) throw error(t.estado === 'por_aprobar' ? 'Solo quien aprueba las tareas puede aprobarla' : `Ya no está por aprobar: está ${ETIQUETA_ESTADO[t.estado].toLowerCase()}`, 403);
    resp = responsableId ? await exigirPersona(responsableId) : await exigirPersona(t.responsable_id);
    // El plazo cuenta desde ahora: el pedido (en días), o el que ponga quien aprueba.
    const plazo = await plazoDe(plazoDias != null || venceEl ? { plazoDias, venceEl } : { plazoDias: t.plazo_dias });
    await repo.cambiar(cli, t.id, {
      estado: 'por_hacer', responsable_id: resp.id, plazo_dias: plazo.plazoDias, vence_el: plazo.venceEl,
      plazo_desde: new Date(), aprobada_at: new Date(), aprobada_por: ctx.id,
    });
    await repo.evento(cli, t.id, { tipo: 'aprobada', autorId: ctx.id, datos: { responsable: resp.nombre, plazoDias: plazo.plazoDias, venceEl: plazo.venceEl } });
    return t;
  });
  await avisar(r.id, { notificar: [resp.id, r.creada_por].filter(x => x !== ctx.id), aviso: { titulo: 'Tarea aprobada' } });
  return ficha(ctx.id, r.id);
}

async function rechazar(usuarioId, id, { motivo } = {}) {
  const ctx = await contexto(usuarioId);
  const m = texto(motivo, 2000);
  if (m.length < 3) throw error('Di por qué no se aprueba');
  const r = await escribir(ctx, entero(id), { accion: 'rechazo', motivo: m }, async (cli, t) => {
    if (!permisos(ctx, t).aprobar) throw error(t.estado === 'por_aprobar' ? 'Solo quien aprueba las tareas puede rechazarla' : `Ya no está por aprobar: está ${ETIQUETA_ESTADO[t.estado].toLowerCase()}`, 403);
    await repo.cambiar(cli, t.id, { estado: 'rechazada', cerrada_at: new Date(), cerrada_por: ctx.id, cierre_nota: m });
    await repo.evento(cli, t.id, { tipo: 'rechazada', autorId: ctx.id, motivo: m });
    return t;
  });
  await avisar(r.id, { notificar: [r.creada_por].filter(x => x && x !== ctx.id), aviso: { titulo: 'Tarea no aprobada' } });
  return ficha(ctx.id, r.id);
}

// ── Asignar y reasignar ────────────────────────────────────────────────────
/** La de un ticket (por asignar): responsable y plazo, los dos a mano y obligatorios. */
async function asignar(usuarioId, id, { responsableId, plazoDias, venceEl } = {}) {
  const ctx = await contexto(usuarioId);
  const resp = await exigirPersona(responsableId);
  const plazo = await plazoDe({ plazoDias, venceEl });
  const r = await escribir(ctx, entero(id), { accion: 'asignacion' }, async (cli, t) => {
    if (!permisos(ctx, t).asignar) throw error(t.estado === 'por_asignar' ? 'Solo quien reparte las tarjetas puede asignarla' : `Ya no está por asignar: está ${ETIQUETA_ESTADO[t.estado].toLowerCase()}`, 403);
    await repo.cambiar(cli, t.id, {
      estado: 'por_hacer', responsable_id: resp.id, plazo_dias: plazo.plazoDias, vence_el: plazo.venceEl,
      plazo_desde: new Date(), asignada_at: new Date(), asignada_por: ctx.id,
    });
    await repo.evento(cli, t.id, { tipo: 'asignada', autorId: ctx.id, datos: { responsable: resp.nombre, plazoDias: plazo.plazoDias, venceEl: plazo.venceEl } });
    return t;
  });
  const tipo = tipoDe(r.tipo);
  if (tipo.alAsignar) {
    try { await tipo.alAsignar(r, { responsable: resp, quien: ctx }); }
    catch (e) { console.error(`❌ [Tablero] al asignar la tarjeta ${r.id} en su origen:`, e.message); }
  }
  await avisar(r.id, { notificar: [resp.id].filter(x => x !== ctx.id), aviso: { titulo: 'Te han asignado una tarea' } });
  return ficha(ctx.id, r.id);
}

/** Pasarla a otra persona: con motivo, y se avisa a los dos. */
async function reasignar(usuarioId, id, { responsableId, motivo } = {}) {
  const ctx = await contexto(usuarioId);
  const m = texto(motivo, 2000);
  if (m.length < 3) throw error('Di por qué se reasigna: queda en su historia');
  const resp = await exigirPersona(responsableId);
  let antes = null;
  const r = await escribir(ctx, entero(id), { accion: 'reasignacion', motivo: m }, async (cli, t) => {
    if (!permisos(ctx, t).reasignar) throw error('Solo quien reparte las tarjetas puede reasignarla', 403);
    if (t.responsable_id === resp.id) throw error('Ya la lleva esa persona');
    antes = { id: t.responsable_id, nombre: t.responsable_nombre };
    await repo.cambiar(cli, t.id, { responsable_id: resp.id, asignada_at: new Date(), asignada_por: ctx.id });
    await repo.evento(cli, t.id, { tipo: 'reasignada', autorId: ctx.id, motivo: m, datos: { de: antes.nombre, a: resp.nombre } });
    return t;
  });
  const tipo = tipoDe(r.tipo);
  if (tipo.alAsignar) {
    try { await tipo.alAsignar(r, { responsable: resp, quien: ctx }); }
    catch (e) { console.error(`❌ [Tablero] al reasignar la tarjeta ${r.id} en su origen:`, e.message); }
  }
  await avisar(r.id, { notificar: [resp.id, antes.id].filter(x => x && x !== ctx.id), aviso: { titulo: 'Tarea reasignada' } });
  return ficha(ctx.id, r.id);
}

/** Cambiar el plazo: quien reparte, con motivo. Cuenta desde ahora. */
async function cambiarPlazo(usuarioId, id, { plazoDias, venceEl, motivo } = {}) {
  const ctx = await contexto(usuarioId);
  const m = texto(motivo, 2000);
  if (m.length < 3) throw error('Di por qué cambia el plazo: queda en su historia');
  const plazo = await plazoDe({ plazoDias, venceEl });
  const r = await escribir(ctx, entero(id), { accion: 'plazo', motivo: m }, async (cli, t) => {
    if (!permisos(ctx, t).cambiarPlazo) throw error('Solo quien reparte las tarjetas puede cambiar el plazo', 403);
    await repo.cambiar(cli, t.id, { plazo_dias: plazo.plazoDias, vence_el: plazo.venceEl, plazo_desde: new Date(), vencida_avisada_at: null });
    await repo.evento(cli, t.id, { tipo: 'plazo', autorId: ctx.id, motivo: m, datos: { antes: t.vence_el, plazoDias: plazo.plazoDias, venceEl: plazo.venceEl } });
    return t;
  });
  await avisar(r.id, { notificar: [r.responsable_id].filter(x => x && x !== ctx.id), aviso: { titulo: 'Te han cambiado el plazo de una tarea' } });
  return ficha(ctx.id, r.id);
}

// ── Moverla (por hacer, en curso, bloqueada) ───────────────────────────────
async function mover(usuarioId, id, { estado, motivo } = {}) {
  const ctx = await contexto(usuarioId);
  if (!TRABAJANDO.includes(estado)) throw error('Se mueve a «Por hacer», «En curso» o «Bloqueada». Para acabarla, «Cerrar»');
  const m = texto(motivo, 2000);
  if (estado === 'bloqueada' && m.length < 3) throw error('Di qué la bloquea: así quien reparte puede desbloquearla');
  const r = await escribir(ctx, entero(id), { accion: 'estado', motivo: m || null }, async (cli, t) => {
    if (!permisos(ctx, t).mover) throw error('Solo quien la lleva, o quien reparte las tarjetas, puede moverla', 403);
    if (t.estado === estado) return t;
    await repo.cambiar(cli, t.id, { estado, bloqueo_motivo: estado === 'bloqueada' ? m : null });
    await repo.evento(cli, t.id, { tipo: 'estado', autorId: ctx.id, motivo: m || null, datos: { de: t.estado, a: estado } });
    return t;
  });
  const asignadores = estado === 'bloqueada' ? (await organizacion.quienes('tareas_asigna')).map(p => p.id) : [];
  await avisar(r.id, { notificar: asignadores.filter(x => x !== ctx.id), aviso: { titulo: 'Tarea bloqueada' } });
  return ficha(ctx.id, r.id);
}

// ── Cerrar ─────────────────────────────────────────────────────────────────
/**
 * Hecha: a «cerrada», sin aprobación. Pasado el plazo, hay que decir por qué
 * (motivo de demora: lo mide el ítem 22). La de un ticket cierra el ticket, y
 * es el ticket el que la cierra a ella (modules/Ticketera/tarjetas.js).
 */
async function cerrar(usuarioId, id, { nota, motivoDemora, estadoOrigen } = {}) {
  const ctx = await contexto(usuarioId);
  const n = texto(nota, 4000);
  const demora = texto(motivoDemora, 2000);
  const t0 = entero(id) ? await repo.una(null, entero(id)) : null;
  if (!t0 || !puedeVer(ctx, t0)) throw error('Esa tarjeta no existe o no es de las que puedes ver', 404);
  const tipo = tipoDe(t0.tipo);
  if (!tipo.cierreManual) throw error(`Una tarjeta de «${tipo.etiqueta}» no se cierra desde el tablero: se cierra sola al resolverla en su pantalla`, 409);
  if (!permisos(ctx, t0).cerrar) throw error('Solo quien la lleva, o quien reparte las tarjetas, puede cerrarla', 403);
  if (n.length < 3) throw error('Di en qué quedó: queda en su historia');
  const vencida = t0.vence_el && calendario.hoy() > t0.vence_el;
  if (vencida && demora.length < 3) throw error(`Venció el ${t0.vence_el}: di por qué se cierra tarde (motivo de demora)`);

  if (tipo.alCerrar) {
    // En su origen; el origen la cierra aquí (cerrarPorOrigen). Si falla, no se cierra.
    await tipo.alCerrar(t0, { quien: ctx, nota: n, estadoOrigen });
    if (vencida) await escribir(ctx, t0.id, { accion: 'demora', motivo: demora }, async cli => repo.cambiar(cli, t0.id, { motivo_demora: demora }));
    return ficha(ctx.id, t0.id);
  }
  const r = await escribir(ctx, t0.id, { accion: 'cierre', motivo: n }, async (cli, t) => {
    if (!TRABAJANDO.includes(t.estado)) throw error(`Ya está ${ETIQUETA_ESTADO[t.estado].toLowerCase()}`, 409);
    await repo.cambiar(cli, t.id, { estado: 'cerrada', bloqueo_motivo: null, cerrada_at: new Date(), cerrada_por: ctx.id, cierre_nota: n, motivo_demora: vencida ? demora : null });
    await repo.evento(cli, t.id, { tipo: 'cerrada', autorId: ctx.id, motivo: n, datos: vencida ? { tarde: true, motivoDemora: demora } : {} });
    return t;
  });
  await avisar(r.id, { notificar: [r.creada_por].filter(x => x && x !== ctx.id), aviso: { titulo: 'Tarea hecha' } });
  return ficha(ctx.id, r.id);
}

/**
 * La cierra su origen (el ticket se cerró, la J se aprobó). Va dentro de la
 * transacción del origen si la hay (`cli`). Si ya estaba acabada, nada.
 */
async function cerrarPorOrigen(cli, { tipo, origenId, autorId = null, nota }) {
  const t = await repo.porOrigen(cli, tipo, origenId);
  if (!t || FINALES.includes(t.estado)) return null;
  const n = texto(nota, 4000) || 'Se resolvió en su origen';
  await repo.cambiar(cli, t.id, {
    estado: 'cerrada', bloqueo_motivo: null, cerrada_at: new Date(), cerrada_por: autorId || null, cierre_nota: n,
    // Sin responsable (por asignar, por aprobar): queda como lo cerró quien lo resolvió.
    responsable_id: t.responsable_id || autorId || null,
  });
  await repo.evento(cli, t.id, { tipo: 'cerrada', autorId, motivo: n, datos: { porSuOrigen: true } });
  return Number(t.id);
}

/**
 * La asigna su origen (alguien se hizo cargo del ticket en su bandeja): si
 * estaba por asignar, pasa a esa persona, sin plazo (lo pone quien reparte).
 */
async function asignarPorOrigen(cli, { tipo, origenId, responsableId, autorId = null }) {
  const t = await repo.porOrigen(cli, tipo, origenId);
  if (!t || t.estado !== 'por_asignar' || !responsableId) return null;
  await repo.cambiar(cli, t.id, { estado: 'por_hacer', responsable_id: responsableId, asignada_at: new Date(), asignada_por: autorId || null });
  await repo.evento(cli, t.id, { tipo: 'asignada', autorId, datos: { porSuOrigen: true } });
  return Number(t.id);
}

/** Anular: quien reparte, o quien la pidió mientras espera aprobación. Con motivo. */
async function anular(usuarioId, id, { motivo } = {}) {
  const ctx = await contexto(usuarioId);
  const m = texto(motivo, 2000);
  if (m.length < 3) throw error('Di por qué se anula: queda en su historia');
  const r = await escribir(ctx, entero(id), { accion: 'anulacion', motivo: m }, async (cli, t) => {
    if (!permisos(ctx, t).anular) throw error('Solo quien reparte las tarjetas (o quien la pidió, mientras espera aprobación) puede anularla', 403);
    await repo.cambiar(cli, t.id, { estado: 'anulada', bloqueo_motivo: null, cerrada_at: new Date(), cerrada_por: ctx.id, cierre_nota: m });
    await repo.evento(cli, t.id, { tipo: 'anulada', autorId: ctx.id, motivo: m });
    return t;
  });
  await avisar(r.id, { notificar: [r.responsable_id, r.creada_por].filter(x => x && x !== ctx.id), aviso: { titulo: 'Tarea anulada' } });
  return ficha(ctx.id, r.id);
}

// ── Comentarios y colaboradores ────────────────────────────────────────────
async function comentar(usuarioId, id, { texto: t, borrador = null } = {}) {
  const ctx = await contexto(usuarioId);
  const tx = texto(t, 4000);
  // Los ficheros y el GIF que ya se subieron a un borrador de quien escribe.
  const b = borrador ? borradorValido(borrador, ctx.id) : null;
  if (borrador && !b) throw error('Esos ficheros no son tuyos', 403);
  if (!tx && !b) throw error('Escribe el comentario o adjunta algo');
  const r = await escribir(ctx, entero(id), { accion: 'comentario' }, async (cli, tarea) => {
    const ficheros = b ? await repo.ficherosDeBorrador(cli, b, ctx.id) : 0;
    if (!tx && !ficheros) throw error('Escribe el comentario: los ficheros no han llegado a subirse');
    const cid = await repo.comentar(cli, tarea.id, ctx.id, tx, ficheros > 0);
    if (ficheros) await repo.pasarBorrador(cli, b, ctx.id, 'tarea_comentario', cid);
    return tarea;
  });
  await avisar(r.id);
  return ficha(ctx.id, r.id);
}

async function anularComentario(usuarioId, comentarioId, { motivo } = {}) {
  const ctx = await contexto(usuarioId);
  const m = texto(motivo, 500) || 'Lo quitó quien lo escribió';
  const c = entero(comentarioId) ? await repo.comentario(null, entero(comentarioId)) : null;
  if (!c || c.anulado_at) throw error('Ese comentario no existe', 404);
  if (c.autor_id !== ctx.id) throw error('Solo quien lo escribió puede quitarlo', 403);
  await escribir(ctx, Number(c.tarea_id), { accion: 'anulacion', motivo: m }, async cli => repo.anularComentario(cli, c.id, { por: ctx.id, motivo: m }));
  await avisar(Number(c.tarea_id));
  return ficha(ctx.id, Number(c.tarea_id));
}

async function colaborador(usuarioId, id, { usuarioId: otro, quitar = false } = {}) {
  const ctx = await contexto(usuarioId);
  const p = await exigirPersona(otro);
  const r = await escribir(ctx, entero(id), { accion: quitar ? 'baja' : 'alta' }, async (cli, t) => {
    if (!permisos(ctx, t).colaboradores) throw error('Solo quien la lleva, o quien reparte las tarjetas, decide quién colabora', 403);
    const hecho = quitar ? await repo.quitarColaborador(cli, t.id, p.id, ctx.id) : await repo.ponerColaborador(cli, t.id, p.id, ctx.id);
    if (hecho) await repo.evento(cli, t.id, { tipo: quitar ? 'colaborador_fuera' : 'colaborador', autorId: ctx.id, datos: { persona: p.nombre } });
    return t;
  });
  await avisar(r.id, { notificar: quitar || p.id === ctx.id ? [] : [p.id], aviso: { titulo: 'Te han añadido a una tarea' } });
  return ficha(ctx.id, r.id);
}

/**
 * LA CARGA DEL EQUIPO (20/11/2026, Camilo: «tableros por persona para que la
 * gestión del equipo sea más sencilla»; cuenta solo lo que cada uno LLEVA).
 * Una fila por persona que se puede ver —todas si reparte o lo ve todo; si no,
 * uno mismo y su gente—, también las que no llevan nada: así se ve quién tiene
 * hueco antes de repartir. → [{ id, nombre, porHacer, enCurso, bloqueadas,
 * abiertas, vencidas, cerradas7, proximo }] (proximo: el vencimiento más
 * cercano de lo abierto, aaaa-mm-dd o null). Vencida = su último día hábil ya
 * pasó, como en los números del menú.
 */
async function carga(usuarioId) {
  const ctx = await contexto(usuarioId);
  const gente = await repo.personas();
  const ves = ctx.todos ? gente : gente.filter(p => p.id === ctx.id || ctx.equipo.has(p.id));
  if (!ves.length) return [];
  const filas = ctx.todos ? await repo.listar({ todas: true, acabadasDias: 7 })
    : await repo.listar({ responsables: ves.map(p => p.id), acabadasDias: 7 });
  const hoy = calendario.hoy();
  const porId = new Map(ves.map(p => [p.id, {
    id: p.id, nombre: p.nombre || `#${p.id}`, porHacer: 0, enCurso: 0, bloqueadas: 0, abiertas: 0, vencidas: 0, cerradas7: 0, proximo: null,
  }]));
  filas.forEach(t => {
    const c = porId.get(t.responsable_id);
    if (!c) return;
    if (t.estado === 'cerrada') { c.cerradas7++; return; }
    if (!TRABAJANDO.includes(t.estado)) return;
    c.abiertas++;
    if (t.estado === 'por_hacer') c.porHacer++;
    else if (t.estado === 'en_curso') c.enCurso++;
    else c.bloqueadas++;
    if (t.vence_el && t.vence_el < hoy) c.vencidas++;
    else if (t.vence_el && (!c.proximo || t.vence_el < c.proximo)) c.proximo = t.vence_el;
  });
  return [...porId.values()];
}

/** Para la pantalla: qué hace quien mira (si aprueba, si reparte, si lo ve todo). */
async function quienSoy(usuarioId) {
  const ctx = await contexto(usuarioId);
  return { id: ctx.id, aprueba: ctx.aprueba, asigna: ctx.asigna, todos: ctx.todos, equipo: ctx.equipo.size };
}

// ── Los números del menú (A9) ──────────────────────────────────────────────
contadores.registrarFuente('tareas', {
  async contar(quien) {
    if (!quien || !quien.id) return {};
    const [c, aprueba, asigna] = await Promise.all([
      repo.cuentas(quien.id, calendario.hoy()),
      organizacion.tiene(quien.id, 'tareas_aprueba'), organizacion.tiene(quien.id, 'tareas_asigna'),
    ]);
    const salida = {
      'tareas.mias': { n: c.mias, tono: c.vencidas ? 'aviso' : 'info',
        titulo: `${c.mias} ${c.mias === 1 ? 'tarea tuya' : 'tareas tuyas'}${c.vencidas ? `, ${c.vencidas} ${c.vencidas === 1 ? 'vencida' : 'vencidas'}` : ''}` },
    };
    if (aprueba) salida['tareas.por_aprobar'] = { n: c.por_aprobar, titulo: `${c.por_aprobar} por aprobar` };
    if (asigna) salida['tareas.por_asignar'] = { n: c.por_asignar, titulo: `${c.por_asignar} por asignar` };
    // La entrada «Tablero» del menú: las suyas y, a quien reparte o aprueba, lo
    // que espera por él. En rojo si hay algo vencido o esperándole.
    const espera = (aprueba ? c.por_aprobar : 0) + (asigna ? c.por_asignar : 0);
    salida['tareas.menu'] = {
      n: c.mias + espera, tono: c.vencidas || espera ? 'aviso' : 'info',
      titulo: [salida['tareas.mias'].titulo, espera ? `${espera} esperando que las apruebes o las repartas` : ''].filter(Boolean).join(' · '),
    };
    return salida;
  },
});

// ── Las que vencen: aviso al responsable y a su superior (A10) ─────────────
/**
 * Cada día hábil a las 09:00, las tarjetas que vencieron (pasó su último día
 * hábil) y aún no se avisaron: notificación al responsable y a sus superiores
 * (organizacion.superioresDe: los dos jefes de Control, si son dos), y su evento. Una vez por tarjeta; si se le cambia
 * el plazo, vuelve a poder avisarse.
 *
 * Y A QUIEN TENGA LA LLAVE '/tablero/vencidas' (25/11/2026, plan de RR. HH.:
 * «las vencidas avisan a Ignacio»; Camilo: «Programa que le lleguen a Ignacio»).
 * Una llave y no un nombre: se da o se quita en /usuarios.
 */
const CLAVE_VENCIDAS = '/tablero/vencidas';
async function avisarVencidas({ periodo, cli }) {
  const cal = await calendario.de('madrid');
  if (!cal.esHabil(periodo)) return { saltada: 'no es hábil' };
  const filas = await repo.vencidasSinAviso(cli, periodo);
  for (const t of filas) {
    await repo.cambiar(cli, t.id, { vencida_avisada_at: new Date() });
    await repo.evento(cli, t.id, { tipo: 'vencida', datos: { venceEl: t.vence_el } });
  }
  // Lo que sale fuera de la base, al final (la vez queda hecha con lo de arriba).
  let avisos = 0;
  const siempre = filas.length ? await repo.conLlave(null, CLAVE_VENCIDAS).catch(() => []) : [];
  for (const t of filas) {
    const sups = t.responsable_id ? await organizacion.superioresDe(t.responsable_id).catch(() => []) : [];
    const para = [...new Set([t.responsable_id, ...sups.map(x => x.id), ...siempre].filter(Boolean).map(Number))];
    if (!para.length) continue;
    await push().enviar(para, {
      titulo: 'Tarea vencida', cuerpo: t.sensible ? `Venció el ${t.vence_el}` : `${t.titulo} · venció el ${t.vence_el}`,
      url: `${URL_TABLERO}?tarjeta=${t.id}`, etiqueta: `tarea-${t.id}`, urgente: true,
    }).catch(e => console.error('❌ [Tablero] aviso de vencida:', e.message));
    avisos++;
  }
  if (filas.length) contadores.cambio('tareas');
  return { vencidas: filas.length, avisos };
}

tareasProgramadas.registrar({
  clave: 'tablero.vencidas',
  descripcion: 'Avisa al responsable, a su superior y a quien tenga /tablero/vencidas de las tarjetas que han vencido',
  desde: '2026-11-17',
  toca: ahora => tareasProgramadas.cuando.diaria(ahora, { hora: '09:00' }),
  hacer: avisarVencidas,
});

// ── Los ficheros de la tarjeta y de sus comentarios (db/270, 18/11/2026) ─────
// Van al servicio de adjuntos, que los guarda y los sirve. Aquí se dice quién
// puede qué con cada uno: quien ve la tarjeta ve sus ficheros; un comentario
// lleva los suyos y se quitan por quien lo escribió (o quien reparte); lo que se
// sube antes de comentar va a un borrador de quien escribe, igual que el chat.
const BORRADOR_TAB = /^(\d{1,9})-[a-z0-9]{8,40}$/;
/** El borrador, si es de esa persona; si no, null. */
function borradorValido(v, usuarioId) {
  const s2 = String(v || '').trim().toLowerCase();
  const m = BORRADOR_TAB.exec(s2);
  return m && Number(m[1]) === Number(usuarioId) ? s2 : null;
}
/** La tarjeta de un fichero, si quien pregunta puede verla. */
async function tarjetaDeFichero(quien, id) {
  if (!quien || !quien.id) return null;
  const ctx = await contexto(quien.id);
  const t = entero(id) ? await repo.una(null, entero(id)) : null;
  return t && puedeVer(ctx, t) ? { ctx, t } : null;
}
/** El comentario de un fichero, si existe. */
async function comentarioDeFichero(id) {
  const n = entero(id);
  return n ? repo.comentario(null, n) : null;
}

adjuntos.registrarDueno('tarea', {
  etiqueta: 'Tarjeta del tablero',
  ver: async (quien, id) => !!(await tarjetaDeFichero(quien, id)),
  adjuntar: async (quien, id) => {
    const v = await tarjetaDeFichero(quien, id);
    return !!v && !['rechazada', 'anulada'].includes(v.t.estado);
  },
  // Quitar un fichero de la tarjeta: quien la lleva, quien la creó o quien reparte.
  anular: async (quien, id) => {
    const v = await tarjetaDeFichero(quien, id);
    return !!v && (v.ctx.asigna || v.t.responsable_id === v.ctx.id || v.t.creada_por === v.ctx.id);
  },
});

adjuntos.registrarDueno('tarea_comentario', {
  etiqueta: 'Comentario de una tarjeta',
  ver: async (quien, id) => {
    const c = await comentarioDeFichero(id);
    return !!c && !c.anulado_at && !!(await tarjetaDeFichero(quien, c.tarea_id));
  },
  // Los ficheros de un comentario entran con él (desde su borrador): no se suben a uno ya mandado.
  adjuntar: async () => false,
  anular: async (quien, id) => {
    const c = await comentarioDeFichero(id);
    if (!c || c.anulado_at || !quien || !quien.id) return false;
    if (Number(c.autor_id) === Number(quien.id)) return true;
    return (await contexto(quien.id)).asigna;
  },
});

adjuntos.registrarDueno('tarea_borrador', {
  etiqueta: 'Fichero de un comentario sin mandar',
  ver: async (quien, id) => !!borradorValido(id, quien && quien.id),
  adjuntar: async (quien, id) => !!borradorValido(id, quien && quien.id),
  anular: async (quien, id) => !!borradorValido(id, quien && quien.id),
});

/** Los GIF de KLIPY para el comentario (la misma búsqueda que el chat). */
function buscarGifs(usuarioId, { q, pagina } = {}) {
  return require('../modules/Chat/gifs.service').buscar(usuarioId, { q, pagina });
}

/** Un GIF que se acaba de enseñar, traído al borrador de quien comenta. */
async function gifABorrador(usuarioId, { gifId, borrador } = {}) {
  const b = borradorValido(borrador, usuarioId);
  if (!b) throw error('Esos ficheros no son tuyos', 403);
  const adjunto = await require('../modules/Chat/gifs.service').aBorrador(usuarioId, gifId, 'tarea_borrador', b);
  return { adjunto };
}

// ── PARA LOS ASISTENTES DE IA: comprobar sin escribir (15/12/2026, db/328) ──
// La IA PREPARA un cambio del tablero y la persona lo confirma después
// (modules/IA/herramientas/colaboracion_cambios.js). Al preparar, la base está
// en solo lectura, así que no se puede «probar» la acción. Aquí se comprueba lo
// MISMO que cada acción antes de escribir —la persona, el plazo, el motivo,
// quién puede—, en el mismo orden y con los mismos mensajes, sin tocar nada. Al
// confirmarse, la herramienta llama a la acción de siempre (crear, asignar,
// mover…), que lo vuelve a comprobar todo dentro de su transacción: si algo
// cambió entre medias, falla con su error. Las acciones no se tocan.
const ACCIONES_PREVIA = ['crear', 'asignar', 'reasignar', 'plazo', 'mover', 'cerrar', 'anular', 'comentar', 'colaborador'];
const MOTIVO_FALTA = {
  reasignar: 'Di por qué se reasigna: queda en su historia',
  plazo: 'Di por qué cambia el plazo: queda en su historia',
  anular: 'Di por qué se anula: queda en su historia',
};

/**
 * Lo que comprobaría `accion` (una de ACCIONES_PREVIA) sobre la tarjeta `id`
 * con ese cuerpo (el mismo que recibe la acción), sin escribir. Lanza el mismo
 * error que la acción. Si pasa:
 *   → { tarjeta (como la ve quien mira; null al crear), titulo?, responsable?: { id, nombre },
 *       plazo?: { plazoDias, venceEl }, persona?: { id, nombre }, vencida?, cierraEnSuOrigen?,
 *       nada? (no cambiaría nada: moverla al estado que ya tiene, un colaborador que ya estaba o no estaba) }
 */
async function previa(usuarioId, accion, id = null, cuerpo = {}) {
  if (!ACCIONES_PREVIA.includes(accion)) throw new Error(`previa: acción desconocida «${accion}»`);
  const ctx = await contexto(usuarioId);
  const b = cuerpo || {};
  const persona = p => ({ id: Number(p.id), nombre: p.nombre });

  if (accion === 'crear') {
    const tit = texto(b.titulo, 200);
    if (!tit) throw error('Ponle un título a la tarea');
    const resp = await exigirPersona(b.responsableId);
    const plazo = await plazoDe({ plazoDias: b.plazoDias, venceEl: b.venceEl });
    return { tarjeta: null, titulo: tit, responsable: persona(resp), plazo,
      conAprobacion: tipoDe('manual').aprobacion && !ctx.aprueba && resp.id !== ctx.id };
  }

  // Lo que cada acción mira ANTES de coger la tarjeta, en su orden.
  const salida = {};
  const m = texto(b.motivo, 2000);
  if (MOTIVO_FALTA[accion] && m.length < 3) throw error(MOTIVO_FALTA[accion]);
  if (accion === 'asignar') {
    salida.responsable = persona(await exigirPersona(b.responsableId));
    salida.plazo = await plazoDe({ plazoDias: b.plazoDias, venceEl: b.venceEl });
  } else if (accion === 'reasignar') {
    salida.responsable = persona(await exigirPersona(b.responsableId));
  } else if (accion === 'plazo') {
    salida.plazo = await plazoDe({ plazoDias: b.plazoDias, venceEl: b.venceEl });
  } else if (accion === 'mover') {
    if (!TRABAJANDO.includes(b.estado)) throw error('Se mueve a «Por hacer», «En curso» o «Bloqueada». Para acabarla, «Cerrar»');
    if (b.estado === 'bloqueada' && m.length < 3) throw error('Di qué la bloquea: así quien reparte puede desbloquearla');
  } else if (accion === 'comentar') {
    if (!texto(b.texto, 4000)) throw error('Escribe el comentario o adjunta algo');
  } else if (accion === 'colaborador') {
    salida.persona = persona(await exigirPersona(b.usuarioId));
  }

  const t = entero(id) ? await repo.una(null, entero(id)) : null;
  if (!t || !puedeVer(ctx, t)) throw error('Esa tarjeta no existe o no es de las que puedes ver', 404);
  const p = permisos(ctx, t);
  const tipo = tipoDe(t.tipo);
  const estadoEn = () => ETIQUETA_ESTADO[t.estado].toLowerCase();

  if (accion === 'asignar' && !p.asignar) {
    throw error(t.estado === 'por_asignar' ? 'Solo quien reparte las tarjetas puede asignarla' : `Ya no está por asignar: está ${estadoEn()}`, 403);
  }
  if (accion === 'reasignar') {
    if (!p.reasignar) throw error('Solo quien reparte las tarjetas puede reasignarla', 403);
    if (t.responsable_id === salida.responsable.id) throw error('Ya la lleva esa persona');
  }
  if (accion === 'plazo' && !p.cambiarPlazo) throw error('Solo quien reparte las tarjetas puede cambiar el plazo', 403);
  if (accion === 'mover') {
    if (!p.mover) throw error('Solo quien la lleva, o quien reparte las tarjetas, puede moverla', 403);
    if (t.estado === b.estado) salida.nada = true;
  }
  if (accion === 'cerrar') {
    if (!tipo.cierreManual) throw error(`Una tarjeta de «${tipo.etiqueta}» no se cierra desde el tablero: se cierra sola al resolverla en su pantalla`, 409);
    if (!p.cerrar) throw error('Solo quien la lleva, o quien reparte las tarjetas, puede cerrarla', 403);
    if (texto(b.nota, 4000).length < 3) throw error('Di en qué quedó: queda en su historia');
    const vencida = !!(t.vence_el && calendario.hoy() > t.vence_el);
    if (vencida && texto(b.motivoDemora, 2000).length < 3) throw error(`Venció el ${t.vence_el}: di por qué se cierra tarde (motivo de demora)`);
    salida.vencida = vencida;
    salida.cierraEnSuOrigen = !!tipo.alCerrar;
  }
  if (accion === 'anular' && !p.anular) {
    throw error('Solo quien reparte las tarjetas (o quien la pidió, mientras espera aprobación) puede anularla', 403);
  }
  if (accion === 'colaborador') {
    if (!p.colaboradores) throw error('Solo quien la lleva, o quien reparte las tarjetas, decide quién colabora', 403);
    const ya = (t.colaboradores || []).map(Number).includes(salida.persona.id);
    if (ya === !b.quitar) salida.nada = true;
  }
  const cal = await calendario.de('madrid');
  return { tarjeta: publica(ctx, t, await semaforoDe(t, cal, calendario.hoy())), ...salida };
}

module.exports = {
  grupoDe, GRUPOS,
  TRABAJANDO, ABIERTAS, FINALES, ETIQUETA_ESTADO,
  registrarTipo, listar, ficha, crear, nacer, ajustarPorOrigen, aprobar, rechazar, asignar, reasignar, cambiarPlazo, mover,
  cerrar, cerrarPorOrigen, asignarPorOrigen, anular, comentar, anularComentario, colaborador, avisar,
  buscarGifs, gifABorrador,
  personas: () => repo.personas(), quienSoy, carga,
  // Para los asistentes de IA (solo lee: ver «PARA LOS ASISTENTES DE IA», arriba).
  previa,
  // Para las pruebas:
  plazoDe, avisarVencidas, contexto, permisos,
};
