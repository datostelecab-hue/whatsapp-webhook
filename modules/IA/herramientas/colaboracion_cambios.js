// ============================================================
// LA IA · COLABORACIÓN — el tablero, el chat, los avisos, Control y WhatsApp (etapa 2)
// ============================================================
// Lo que más gente de la oficina hace cada día en el ERP, para pedírselo a la
// IA (Camilo, 14/12/2026: «si la persona puede hacerlo en su pantalla, su IA
// puede prepararlo, y se hace cuando la persona lo confirma»):
//
//   · EL TABLERO (services/tablero.js): crear una tarea, asignarla, pasarla a
//     otra persona, cambiarle el plazo, moverla, comentarla, cerrarla, anularla
//     y quién colabora. Sin llave, como su pantalla: quién puede qué lo decide
//     el tablero con Organización, y `tablero.previa` lo comprueba sin escribir.
//   · EL CHAT INTERNO (modules/Chat): escribir en un canal, en un hilo o por
//     directo, y convertir un mensaje en tarea. Solo la oficina.
//   · LOS AVISOS DE LA CAMPANA (services/avisos.js): darlos por resueltos.
//   · CONTROL (llave '/control'): poner y quitar el «No saldrá», la «Traza por
//     Slack» y apuntar las llamadas (la de seguimiento del cockpit, la de quien
//     se incorpora y la de una cita del taller). Solo Madrid, como el cockpit.
//   · WHATSAPP (llave '/whatsapp/escribir'): contestar con la ventana de 24 h
//     abierta (gratis) y mandar una plantilla (la COBRA Meta: el resumen lo dice).
//   Y cinco de LEER que hacen falta para escribir bien: buscar_companero (el id
//   de alguien de la oficina), carga_del_equipo (quién tiene hueco antes de
//   repartir), mis_canales_chat, mis_avisos y plantillas_whatsapp.
//
// CADA CAMBIO EN DOS PASOS (ver apoyo.js y modules/IA/propuestas.service.js):
//   · preparar(args, quien) corre en SOLO LECTURA: comprueba lo mismo que la
//     pantalla antes de escribir, con la función de lectura de su módulo
//     (tablero.previa, avisos.previaResolver, chat.prepararMensaje y
//     prepararTarea, control.delConductor, whatsapp.conversacion,
//     comprobarTexto y comprobarPlantilla), y devuelve { resumen, detalle, datos }.
//   · ejecutar(datos, quien) corre SOLO cuando la persona lo ha confirmado, y
//     llama a la MISMA función de servicio que su pantalla, con la persona como
//     actor. Esa función lo vuelve a comprobar todo: si algo cambió entre
//     preparar y confirmar, falla con su error y no se hace nada.
//
// LO QUE SALE HACIA LA IA. En el resumen, nombres, la ficha o el número de la
// tarea y las cifras que importan; nunca un teléfono. Las tarjetas SENSIBLES
// del tablero (bajas médicas, sanciones, finiquitos, nómina, firmas…) se nombran
// por su TIPO, como en la notificación al móvil y en mis_tareas (etapa 1), y
// los avisos de módulos con salud, nómina o caja, por su etiqueta. El texto que
// se va a mandar o a escribir sí va entero en el detalle: es lo que la persona
// tiene que aprobar.
//
// LOS EFECTOS FUERA DEL ERP, dichos en el resumen: las notificaciones al móvil
// de la oficina (tablero, chat) las manda cada servicio como en la pantalla; el
// WhatsApp le llega de verdad al conductor (texto gratis dentro de la ventana,
// plantilla de pago) y pausa el bot 30 min con él.
'use strict';

const tablero = require('../../../services/tablero');
const avisos = require('../../../services/avisos');
const chat = require('../../Chat/chat.service');
const control = require('../../Control/control.service');
const whatsapp = require('../../WhatsApp/whatsapp.service');
const { fallo, recortar, normalizar } = require('./apoyo');

// Pedidos al usarlos: Plantilla y la Ticketera son módulos grandes, y solo
// hacen falta para Control y para cerrar la tarjeta de un ticket.
const plantilla = () => require('../../Conductores/plantilla.service');
const ticketera = () => require('../../Ticketera/ticketera.service');

const AVISO_CONFIRMAR = 'Prepara el cambio: no se hace hasta que la persona lo confirma.';
const MAX_RESUMEN = 300;   // lo que admite propuestas.service

// ── Ayudas ──────────────────────────────────────────────────────────────────

/**
 * Un error de un servicio con su status (tablero, chat, avisos): los 4xx son
 * los que su pantalla enseña tal cual, y le llegan a la IA. Lo demás sigue su
 * camino y el núcleo lo esconde.
 */
function deServicio(e) {
  if (e && !e.paraLaIA && Number(e.status) >= 400 && Number(e.status) < 500) return fallo(e.message);
  return e;
}

/**
 * Un error de Control o de WhatsApp: sus controladores enseñan el mensaje de
 * CUALQUIER error («Elige por qué no saldrá.», «La ventana de 24 h está
 * cerrada…»), porque sus servicios no ponen status. Se esconden solo los de la
 * base (llevan su código de PostgreSQL) y los 5xx.
 */
function deServicioLlano(e) {
  if (!e || e.paraLaIA) return e;
  if (Number(e.status) >= 500 || (e.code && /^[0-9A-Z]{5}$/.test(String(e.code)))) return e;
  // Un fallo de programación no es un mensaje para nadie.
  if (e instanceof TypeError || e instanceof ReferenceError || e instanceof SyntaxError || e instanceof RangeError) return e;
  return fallo(e.message);
}

/** Corre `fn` y traduce sus errores de negocio. */
async function con(traducir, fn) {
  try { return await fn(); } catch (e) { throw traducir(e); }
}

/** Un texto libre en una línea y con tope, para el resumen. */
function corto(v, max) {
  const t = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, Math.max(1, max - 1)).trimEnd()}…` : t;
}

/**
 * El resumen con un texto libre entre comillas, cortado para que la frase
 * entera no pase de MAX_RESUMEN. El texto entero va en el detalle.
 */
function resumenCon(antes, libre, despues = '') {
  const hueco = MAX_RESUMEN - antes.length - despues.length - 2;
  const r = `${antes}«${corto(libre, Math.max(24, hueco))}»${despues}`;
  return r.length <= MAX_RESUMEN ? r : `${r.slice(0, MAX_RESUMEN - 1)}…`;
}
const frase = r => (r.length <= MAX_RESUMEN ? r : `${r.slice(0, MAX_RESUMEN - 1)}…`);
/** El final de una frase con su punto, sin dos si ya acaba en uno («Laura B.»). */
const conPunto = s => (/\.$/.test(s) ? s : `${s}.`);

/** AAAA-MM-DD → dd/mm/aaaa (para la persona). */
const fecha = iso => (/^\d{4}-\d{2}-\d{2}/.test(String(iso || '')) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');

/** Una lista de nombres en español: «A», «A y B», «A, B y C». */
function lista(nombres) {
  const n = nombres.filter(Boolean);
  return n.length <= 1 ? (n[0] || '') : `${n.slice(0, -1).join(', ')} y ${n[n.length - 1]}`;
}

// ── Personas: compañeros de la oficina y conductores ────────────────────────

/**
 * Alguien de la oficina por su nombre: todas las palabras tienen que ser el
 * principio de una palabra de su nombre («laura b» → Laura Bermúdez). Las
 * personas son las que pueden llevar tarjetas (tablero.personas: ni bloqueadas
 * ni conductores). Varias → se dice cuáles, para que se elija por id.
 *   → id
 */
async function idDeCompanero(nombre, campo, campoId = `${campo}_id`) {
  const trozos = normalizar(nombre).split(' ').filter(Boolean);
  if (!trozos.length) throw fallo(`«${campo}» va vacío`);
  const gente = await tablero.personas();
  const casan = gente.filter(p => {
    const palabras = normalizar(p.nombre).split(' ');
    return trozos.every(t => palabras.some(w => w.startsWith(t)));
  });
  if (!casan.length) throw fallo(`No hay nadie en la oficina que se llame «${nombre}». Búscalo con buscar_companero.`);
  const exacto = casan.filter(p => normalizar(p.nombre) === normalizar(nombre));
  const elegidos = exacto.length === 1 ? exacto : casan;
  if (elegidos.length > 1) {
    throw fallo(`«${nombre}» casa con varias personas: ${elegidos.slice(0, 8).map(p => `${p.nombre} (id ${p.id})`).join(', ')}. `
      + `Di cuál con su id (${campoId}).`);
  }
  return Number(elegidos[0].id);
}

/** El id de usuario que se pide por id o por nombre (`<campo>_id` o `<campo>`); `porDefecto` si no viene ninguno. */
async function companero(args, campo, porDefecto = null) {
  if (args[`${campo}_id`] != null) return Number(args[`${campo}_id`]);
  if (args[campo]) return idDeCompanero(args[campo], campo);
  if (porDefecto != null) return porDefecto;
  throw fallo(`Di quién: ${campo}_id (su id de usuario, de buscar_companero) o ${campo} (su nombre).`);
}

/**
 * Un conductor de la plantilla de MADRID (Control es de Madrid), por su ficha o
 * por su nombre (solo los de alta). → { id, nombre, empleo_vigente }
 */
async function conductorDe(args) {
  if (args.conductor_id != null) {
    const id = Number(args.conductor_id);
    const r = await plantilla().buscar({ ficha: id }, { incluirBajas: true, limite: 1 });
    const c = r.find(x => Number(x.id) === id);
    if (!c) throw fallo(`No hay ninguna ficha de Madrid con el id ${id}`);
    return c;
  }
  if (args.conductor) {
    const r = await plantilla().buscar({ nombre: args.conductor }, { incluirBajas: false, limite: 6 });
    if (!r.length) throw fallo(`No hay nadie de alta en la plantilla de Madrid que se llame «${args.conductor}». Búscalo con buscar_persona y usa su id (conductor_id).`);
    // Si solo uno casa por el principio de sus palabras («ana» → Ana, no Mariana), ese.
    const fuertes = r.filter(x => x.coincide_por === 'nombre');
    const elegidos = fuertes.length === 1 ? fuertes : r;
    if (elegidos.length > 1) {
      throw fallo(`«${args.conductor}» casa con varias personas: ${elegidos.slice(0, 6).map(x => `${x.nombre} (ficha ${x.id})`).join(', ')}. Di cuál con conductor_id.`);
    }
    return elegidos[0];
  }
  throw fallo('Di a quién: conductor_id (el id de su ficha) o conductor (su nombre).');
}

const PROPIEDADES_CONDUCTOR = {
  conductor_id: { type: 'integer', minimum: 1, maximum: 2147483647, description: 'El id de la ficha del conductor (el de buscar_persona).' },
  conductor: { type: 'string', minLength: 2, maxLength: 80, description: 'O su nombre, si no se sabe la ficha: tiene que casar con una sola persona de alta.' },
};

// ── El tablero ──────────────────────────────────────────────────────────────

/** Cómo se nombra una tarjeta ante la persona: su título o, si es sensible, su tipo. */
const nombreTarjeta = t => (t.sensible ? t.tipoEtiqueta : corto(t.titulo, 70));
const tareaN = t => `la tarea ${t.id} («${nombreTarjeta(t)}»)`;
const enlaceTarea = id => `/tablero?tarjeta=${id}`;

/** El plazo, dicho para la persona: «hasta el 18/12/2026 (3 días hábiles)». */
function plazoTexto(p) {
  if (!p || !p.venceEl) return 'sin plazo';
  const n = Number(p.plazoDias);
  return `hasta el ${fecha(p.venceEl)} (${n === 1 ? '1 día hábil' : `${n} días hábiles`})`;
}

/** La tarjeta para el detalle: lo que la IA puede enseñar, con las sensibles recortadas. */
function tarjetaParaDetalle(t) {
  const d = {
    id: t.id, titulo: nombreTarjeta(t), tipo: t.tipoEtiqueta, estado: t.estadoEtiqueta, sensible: !!t.sensible,
    responsable: t.responsable ? t.responsable.nombre : null,
    pedida_por: t.creadaPor ? t.creadaPor.nombre : null,
    vence_el: t.plazo && t.plazo.venceEl ? t.plazo.venceEl : null,
    enlace: enlaceTarea(t.id),
  };
  return Object.fromEntries(Object.entries(d).filter(([, v]) => v != null));
}

/** tablero.previa con los errores de negocio para la IA. */
const previa = (quien, accion, id, cuerpo) => con(deServicio, () => tablero.previa(quien.usuarioId, accion, id, cuerpo));

/** Lo que devuelve una acción del tablero, en corto. */
const hechoTarjeta = (texto, t) => ({ hecho: texto, tarea_id: t.id, estado: t.estadoEtiqueta, enlace: enlaceTarea(t.id) });

const PROPIEDADES_PLAZO = {
  plazo_dias: { type: 'integer', minimum: 0, maximum: 365, description: 'El plazo en días HÁBILES desde hoy (hoy no cuenta; 0 = para hoy). O vence_el.' },
  vence_el: { type: 'string', format: 'date', description: 'O la fecha límite, AAAA-MM-DD (no antes de hoy).' },
};
const ID_TAREA = { type: 'integer', minimum: 1, maximum: 2147483647, description: 'El número de la tarea (el id de mis_tareas, o el de /tablero?tarjeta=ID).' };

const crearTarea = {
  nombre: 'crear_tarea',
  titulo: 'Crear una tarea en el tablero',
  descripcion: 'Crea una tarea a mano en el tablero del ERP, para otra persona de la oficina o para quien la pide, con su '
    + 'plazo en días hábiles (o una fecha límite). Le llega directamente a quien la hace, «Por hacer», sin aprobación, y '
    + 'le avisa con una notificación al móvil (si no es para uno mismo). El responsable va por responsable_id (id de '
    + 'USUARIO, de buscar_companero) o por responsable (su nombre); sin ninguno, la tarea es para quien la pide. El plazo '
    + 'es obligatorio. No crea tareas para conductores ni de los módulos (bajas, J, tickets…: esas nacen solas). '
    + AVISO_CONFIRMAR,
  ruta: ['POST', '/tablero/api/tarjetas'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      titulo: { type: 'string', minLength: 1, maxLength: 200, description: 'Qué hay que hacer, en una línea.' },
      descripcion: { type: 'string', maxLength: 4000, description: 'Lo que haga falta saber para hacerla.' },
      responsable_id: { type: 'integer', minimum: 1, maximum: 2147483647, description: 'Quién la hace: su id de usuario.' },
      responsable: { type: 'string', minLength: 2, maxLength: 80, description: 'O su nombre (tiene que casar con una sola persona).' },
      ...PROPIEDADES_PLAZO,
    },
    required: ['titulo'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const yo = Number(quien.usuarioId);
    const responsableId = await companero(args, 'responsable', yo);
    const p = await previa(quien, 'crear', null, { titulo: args.titulo, responsableId, plazoDias: args.plazo_dias, venceEl: args.vence_el });
    const paraSi = p.responsable.id === yo;
    const resumen = paraSi
      ? resumenCon('Crear una tarea para ti: ', p.titulo, `, con plazo ${plazoTexto(p.plazo)}.`)
      : resumenCon('Crear la tarea ', p.titulo, ` para ${p.responsable.nombre}, con plazo ${plazoTexto(p.plazo)}; le llega una notificación al móvil.`);
    return {
      resumen,
      detalle: {
        titulo: p.titulo, descripcion: args.descripcion || null, responsable: p.responsable.nombre,
        vence_el: p.plazo.venceEl, dias_habiles: p.plazo.plazoDias, estado_al_crearla: 'Por hacer',
      },
      // La fecha límite ya calculada: la que la persona ha visto es la que se pone.
      datos: { titulo: p.titulo, descripcion: args.descripcion || null, responsableId: p.responsable.id, venceEl: p.plazo.venceEl },
    };
  },
  async ejecutar(d, quien) {
    const t = await con(deServicio, () => tablero.crear(quien.usuarioId, {
      titulo: d.titulo, descripcion: d.descripcion, responsableId: d.responsableId, venceEl: d.venceEl,
    }));
    return hechoTarjeta(`Tarea ${t.id} creada para ${t.responsable ? t.responsable.nombre : 'su responsable'}, vence el ${fecha(t.plazo.venceEl)}.`, t);
  },
};

const asignarTarea = {
  nombre: 'asignar_tarea',
  titulo: 'Asignar una tarea por repartir',
  descripcion: 'Asigna una tarea del tablero que está «Por asignar» (las de los tickets, que reparte quien tiene la función '
    + 'de repartir tareas): le pone responsable y plazo, pasa a «Por hacer» y le llega una notificación. Si es la tarjeta '
    + 'de un ticket, el ticket queda a cargo de esa persona. Solo puede quien reparte las tarjetas. Para pasar a otra '
    + 'persona una tarea que ya tiene responsable, reasignar_tarea. ' + AVISO_CONFIRMAR,
  ruta: ['POST', '/tablero/api/tarjetas/1/asignar'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      id: ID_TAREA,
      responsable_id: { type: 'integer', minimum: 1, maximum: 2147483647, description: 'Quién la hace: su id de usuario.' },
      responsable: { type: 'string', minLength: 2, maxLength: 80, description: 'O su nombre.' },
      ...PROPIEDADES_PLAZO,
    },
    required: ['id'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const responsableId = await companero(args, 'responsable');
    const p = await previa(quien, 'asignar', args.id, { responsableId, plazoDias: args.plazo_dias, venceEl: args.vence_el });
    const t = p.tarjeta;
    const ticket = t.tipo === 'ticket' ? '; el ticket queda a su cargo' : '';
    // tablero.asignar avisa a quien la coge, salvo que se la asigne uno mismo.
    const aviso = p.responsable.id === Number(quien.usuarioId) ? '' : '; le llega una notificación al móvil';
    return {
      resumen: frase(`Asignar ${tareaN(t)} a ${p.responsable.nombre}, con plazo ${plazoTexto(p.plazo)}${ticket}${aviso}.`),
      detalle: { tarea: tarjetaParaDetalle(t), responsable: p.responsable.nombre, vence_el: p.plazo.venceEl, dias_habiles: p.plazo.plazoDias },
      datos: { id: t.id, responsableId: p.responsable.id, venceEl: p.plazo.venceEl },
    };
  },
  async ejecutar(d, quien) {
    const t = await con(deServicio, () => tablero.asignar(quien.usuarioId, d.id, { responsableId: d.responsableId, venceEl: d.venceEl }));
    return hechoTarjeta(`Tarea ${t.id} asignada a ${t.responsable.nombre}, vence el ${fecha(t.plazo.venceEl)}.`, t);
  },
};

const reasignarTarea = {
  nombre: 'reasignar_tarea',
  titulo: 'Pasar una tarea a otra persona',
  descripcion: 'Pasa a otra persona de la oficina una tarea del tablero que ya se está trabajando (por hacer, en curso o '
    + 'bloqueada), con el motivo, que queda en su historia. Se avisa a quien la deja y a quien la coge. Solo puede quien '
    + 'reparte las tarjetas. El plazo no cambia (para eso, cambiar_plazo_tarea). ' + AVISO_CONFIRMAR,
  ruta: ['POST', '/tablero/api/tarjetas/1/reasignar'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      id: ID_TAREA,
      responsable_id: { type: 'integer', minimum: 1, maximum: 2147483647, description: 'Quién la coge: su id de usuario.' },
      responsable: { type: 'string', minLength: 2, maxLength: 80, description: 'O su nombre.' },
      motivo: { type: 'string', minLength: 3, maxLength: 2000, description: 'Por qué se la pasa (queda en su historia).' },
    },
    required: ['id', 'motivo'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const responsableId = await companero(args, 'responsable');
    const p = await previa(quien, 'reasignar', args.id, { responsableId, motivo: args.motivo });
    const t = p.tarjeta;
    const de = t.responsable ? ` de ${t.responsable.nombre}` : '';
    // tablero.reasignar avisa a quien la coge y a quien la deja, nunca a quien lo hace.
    const avisados = [p.responsable, t.responsable].filter(x => x && Number(x.id) !== Number(quien.usuarioId));
    const aviso = avisados.length === 2 ? '; se avisa a los dos' : avisados.length ? `; se avisa a ${avisados[0].nombre}` : '';
    return {
      resumen: resumenCon(`Pasar ${tareaN(t)}${de} a ${p.responsable.nombre} (motivo: `, args.motivo, `)${aviso}.`),
      detalle: { tarea: tarjetaParaDetalle(t), de: t.responsable ? t.responsable.nombre : null, a: p.responsable.nombre, motivo: args.motivo },
      datos: { id: t.id, responsableId: p.responsable.id, motivo: args.motivo },
    };
  },
  async ejecutar(d, quien) {
    const t = await con(deServicio, () => tablero.reasignar(quien.usuarioId, d.id, { responsableId: d.responsableId, motivo: d.motivo }));
    return hechoTarjeta(`Tarea ${t.id} pasada a ${t.responsable.nombre}.`, t);
  },
};

const cambiarPlazoTarea = {
  nombre: 'cambiar_plazo_tarea',
  titulo: 'Cambiar el plazo de una tarea',
  descripcion: 'Cambia el plazo de una tarea del tablero que se está trabajando, en días hábiles desde hoy o con una fecha '
    + 'límite, con el motivo (queda en su historia). Se avisa a quien la lleva. Solo puede quien reparte las tarjetas. '
    + AVISO_CONFIRMAR,
  ruta: ['POST', '/tablero/api/tarjetas/1/plazo'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      id: ID_TAREA,
      ...PROPIEDADES_PLAZO,
      motivo: { type: 'string', minLength: 3, maxLength: 2000, description: 'Por qué cambia el plazo.' },
    },
    required: ['id', 'motivo'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const p = await previa(quien, 'plazo', args.id, { plazoDias: args.plazo_dias, venceEl: args.vence_el, motivo: args.motivo });
    const t = p.tarjeta;
    const antes = t.plazo && t.plazo.venceEl ? ` del ${fecha(t.plazo.venceEl)}` : '';
    return {
      resumen: resumenCon(`Cambiar el plazo de ${tareaN(t)}${antes} a ${plazoTexto(p.plazo)} (motivo: `, args.motivo, '); se avisa a quien la lleva.'),
      detalle: { tarea: tarjetaParaDetalle(t), vence_el_antes: t.plazo ? t.plazo.venceEl : null, vence_el: p.plazo.venceEl, dias_habiles: p.plazo.plazoDias, motivo: args.motivo },
      datos: { id: t.id, venceEl: p.plazo.venceEl, motivo: args.motivo },
    };
  },
  async ejecutar(d, quien) {
    const t = await con(deServicio, () => tablero.cambiarPlazo(quien.usuarioId, d.id, { venceEl: d.venceEl, motivo: d.motivo }));
    return hechoTarjeta(`Tarea ${t.id}: ahora vence el ${fecha(t.plazo.venceEl)}.`, t);
  },
};

const ESTADOS_MOVER = ['por_hacer', 'en_curso', 'bloqueada'];
const moverTarea = {
  nombre: 'mover_tarea',
  titulo: 'Mover una tarea (por hacer, en curso, bloqueada)',
  descripcion: 'Cambia el estado de una tarea del tablero entre «Por hacer», «En curso» y «Bloqueada». Para bloquearla hay '
    + 'que decir qué la bloquea, y se avisa a quien reparte las tareas. Puede quien la lleva o quien reparte. Para acabarla, '
    + 'cerrar_tarea. ' + AVISO_CONFIRMAR,
  ruta: ['POST', '/tablero/api/tarjetas/1/mover'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      id: ID_TAREA,
      estado: { type: 'string', enum: ESTADOS_MOVER, description: 'por_hacer, en_curso o bloqueada.' },
      motivo: { type: 'string', maxLength: 2000, description: 'Qué la bloquea (obligatorio para bloquearla).' },
    },
    required: ['id', 'estado'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const p = await previa(quien, 'mover', args.id, { estado: args.estado, motivo: args.motivo });
    const t = p.tarjeta;
    const a = tablero.ETIQUETA_ESTADO[args.estado];
    if (p.nada) throw fallo(`La tarea ${t.id} ya está «${a}»: no hay nada que cambiar.`);
    const resumen = args.estado === 'bloqueada'
      ? resumenCon(`Pasar ${tareaN(t)} de «${t.estadoEtiqueta}» a «${a}» (la bloquea: `, args.motivo, '); se avisa a quien reparte las tareas.')
      : frase(`Pasar ${tareaN(t)} de «${t.estadoEtiqueta}» a «${a}».`);
    return {
      resumen,
      detalle: { tarea: tarjetaParaDetalle(t), de: t.estadoEtiqueta, a, motivo: args.estado === 'bloqueada' ? args.motivo : null },
      datos: { id: t.id, estado: args.estado, motivo: args.estado === 'bloqueada' ? args.motivo : null },
    };
  },
  async ejecutar(d, quien) {
    const t = await con(deServicio, () => tablero.mover(quien.usuarioId, d.id, { estado: d.estado, motivo: d.motivo }));
    return hechoTarjeta(`Tarea ${t.id}: ${t.estadoEtiqueta}.`, t);
  },
};

const comentarTarea = {
  nombre: 'comentar_tarea',
  titulo: 'Comentar en una tarea',
  descripcion: 'Escribe un comentario en una tarea del tablero que quien pregunta puede ver (lo ven todos los que ven la '
    + 'tarea). Solo texto: los ficheros y los GIF se ponen desde la pantalla. ' + AVISO_CONFIRMAR,
  ruta: ['POST', '/tablero/api/tarjetas/1/comentarios'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      id: ID_TAREA,
      texto: { type: 'string', minLength: 1, maxLength: 4000, description: 'El comentario.' },
    },
    required: ['id', 'texto'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const p = await previa(quien, 'comentar', args.id, { texto: args.texto });
    const t = p.tarjeta;
    return {
      resumen: resumenCon(`Comentar en ${tareaN(t)}: `, args.texto, '.'),
      detalle: { tarea: tarjetaParaDetalle(t), comentario: args.texto },
      datos: { id: t.id, texto: args.texto },
    };
  },
  async ejecutar(d, quien) {
    const t = await con(deServicio, () => tablero.comentar(quien.usuarioId, d.id, { texto: d.texto }));
    return hechoTarjeta(`Comentario puesto en la tarea ${t.id}.`, t);
  },
};

// Cómo puede quedar el ticket al cerrar su tarjeta (los de la pantalla).
const COMO_QUEDA_TICKET = { ejecutado: 'Ejecutado', rechazado: 'Rechazado', no_procede: 'No procede' };

const cerrarTarea = {
  nombre: 'cerrar_tarea',
  titulo: 'Cerrar una tarea (hecha)',
  descripcion: 'Da por hecha una tarea del tablero, con una nota de en qué quedó (queda en su historia y se avisa a quien la '
    + 'pidió). Si ya venció, hay que decir por qué se cierra tarde (motivo_demora). Puede quien la lleva o quien reparte. '
    + 'La de un TICKET cierra también el ticket (como_queda_el_ticket: ejecutado, rechazado o no_procede; cerrar NO aplica '
    + 'vacaciones, bajas ni permisos en la ficha: eso se hace con «Aplicar» en su bandeja; los de vacaciones solo los cierra '
    + 'quien las aprueba). La que nació de un mensaje del chat responde en su hilo avisando a quien la pidió. Las de las '
    + 'colas (J, −J, fichajes) no se cierran aquí: se cierran solas al resolverlas en su pantalla. ' + AVISO_CONFIRMAR,
  ruta: ['POST', '/tablero/api/tarjetas/1/cerrar'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      id: ID_TAREA,
      nota: { type: 'string', minLength: 3, maxLength: 4000, description: 'En qué quedó.' },
      motivo_demora: { type: 'string', maxLength: 2000, description: 'Si ya venció: por qué se cierra tarde.' },
      como_queda_el_ticket: { type: 'string', enum: Object.keys(COMO_QUEDA_TICKET), description: 'Solo las tarjetas de un ticket: cómo queda (por defecto, ejecutado).' },
    },
    required: ['id', 'nota'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const p = await previa(quien, 'cerrar', args.id, { nota: args.nota, motivoDemora: args.motivo_demora });
    const t = p.tarjeta;
    const esTicket = t.tipo === 'ticket';
    if (args.como_queda_el_ticket && !esTicket) throw fallo(`La tarea ${t.id} no es la de un ticket: como_queda_el_ticket sobra.`);
    let ticket = null;
    let estadoOrigen = null;
    if (esTicket) {
      // Cerrar la tarjeta es cerrar el ticket (Ticketera/tarjetas.js, alCerrar →
      // ticketera.cambiarEstado): lo que comprueba la Ticketera, sin escribir
      // (comprobarEstado: las mismas reglas, como que los de vacaciones solo los
      // cierra quien las aprueba).
      estadoOrigen = args.como_queda_el_ticket || 'ejecutado';
      const { ticket: x } = await con(deServicioLlano, () => ticketera().comprobarEstado(Number(t.origenId),
        { estado: estadoOrigen, resolucion: args.nota }, { usuarioId: quien.usuarioId }));
      if (x.cerrado) throw fallo(`El ticket de la tarea ${t.id} ya está cerrado («${x.estadoEtiqueta}»).`);
      ticket = { codigo: x.codigo, abreAusencia: !!x.estadoAbre };
    }
    const efectos = [];
    if (ticket) efectos.push(`y el ticket ${ticket.codigo} como «${COMO_QUEDA_TICKET[estadoOrigen]}»${ticket.abreAusencia && estadoOrigen === 'ejecutado' ? ' (no aplica nada en su ficha)' : ''}`);
    if (t.tipo === 'mensaje') efectos.push('y responde en el hilo del mensaje del chat avisando a quien la pidió');
    const tarde = p.vencida ? ` Se cierra tarde: «${corto(args.motivo_demora, 60)}».` : '';
    return {
      resumen: resumenCon(`Cerrar ${tareaN(t)}${efectos.length ? ' ' + efectos.join(' ') : ''} con la nota `, args.nota, `.${tarde}`),
      detalle: {
        tarea: tarjetaParaDetalle(t), nota: args.nota, vencida: p.vencida, motivo_demora: p.vencida ? args.motivo_demora : null,
        ticket: ticket ? { codigo: ticket.codigo, como_queda: COMO_QUEDA_TICKET[estadoOrigen] } : null,
        aviso: ticket && ticket.abreAusencia && estadoOrigen === 'ejecutado'
          ? 'Cerrar el ticket no pone las vacaciones, la baja o el permiso en su ficha: eso se hace con «Aplicar» en su bandeja.' : null,
      },
      datos: { id: t.id, nota: args.nota, motivoDemora: p.vencida ? args.motivo_demora : null, estadoOrigen },
    };
  },
  async ejecutar(d, quien) {
    const t = await con(deServicioLlano, () => tablero.cerrar(quien.usuarioId, d.id, {
      nota: d.nota, motivoDemora: d.motivoDemora, estadoOrigen: d.estadoOrigen || undefined,
    }));
    return hechoTarjeta(`Tarea ${t.id} cerrada.`, t);
  },
};

const anularTarea = {
  nombre: 'anular_tarea',
  titulo: 'Anular una tarea',
  descripcion: 'Anula una tarea del tablero que no hay que hacer, con el motivo (queda en su historia; no se borra nada). '
    + 'Se avisa a quien la lleva y a quien la pidió. Puede quien reparte las tarjetas, o quien la pidió mientras espera '
    + 'aprobación. ' + AVISO_CONFIRMAR,
  ruta: ['POST', '/tablero/api/tarjetas/1/anular'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      id: ID_TAREA,
      motivo: { type: 'string', minLength: 3, maxLength: 2000, description: 'Por qué se anula.' },
    },
    required: ['id', 'motivo'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const p = await previa(quien, 'anular', args.id, { motivo: args.motivo });
    const t = p.tarjeta;
    return {
      resumen: resumenCon(`Anular ${tareaN(t)} (motivo: `, args.motivo, '); se avisa a quien la lleva y a quien la pidió.'),
      detalle: { tarea: tarjetaParaDetalle(t), motivo: args.motivo },
      datos: { id: t.id, motivo: args.motivo },
    };
  },
  async ejecutar(d, quien) {
    const t = await con(deServicio, () => tablero.anular(quien.usuarioId, d.id, { motivo: d.motivo }));
    return hechoTarjeta(`Tarea ${t.id} anulada.`, t);
  },
};

const colaboradorTarea = {
  nombre: 'colaborador_tarea',
  titulo: 'Añadir o quitar un colaborador de una tarea',
  descripcion: 'Añade a alguien de la oficina como colaborador de una tarea del tablero (la ve y la sigue; le llega una '
    + 'notificación) o, con quitar = true, lo quita. Puede quien la lleva o quien reparte, mientras se trabaja. '
    + AVISO_CONFIRMAR,
  ruta: ['POST', '/tablero/api/tarjetas/1/colaboradores'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      id: ID_TAREA,
      persona_id: { type: 'integer', minimum: 1, maximum: 2147483647, description: 'Su id de usuario.' },
      persona: { type: 'string', minLength: 2, maxLength: 80, description: 'O su nombre.' },
      quitar: { type: 'boolean', default: false, description: 'true para quitarlo.' },
    },
    required: ['id'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const usuarioId = await companero(args, 'persona');
    const quitar = !!args.quitar;
    const p = await previa(quien, 'colaborador', args.id, { usuarioId, quitar });
    const t = p.tarjeta;
    if (p.nada) throw fallo(`${p.persona.nombre} ${quitar ? 'no colabora' : 'ya colabora'} en la tarea ${t.id}: no hay nada que cambiar.`);
    const aviso = quitar || p.persona.id === Number(quien.usuarioId) ? '' : '; le llega una notificación al móvil';
    return {
      resumen: frase(quitar ? `Quitar a ${p.persona.nombre} de colaborar en ${tareaN(t)}.`
        : `Añadir a ${p.persona.nombre} como colaborador de ${tareaN(t)}${aviso}.`),
      detalle: { tarea: tarjetaParaDetalle(t), persona: p.persona.nombre, quitar },
      datos: { id: t.id, usuarioId: p.persona.id, quitar },
    };
  },
  async ejecutar(d, quien) {
    const t = await con(deServicio, () => tablero.colaborador(quien.usuarioId, d.id, { usuarioId: d.usuarioId, quitar: d.quitar }));
    return hechoTarjeta(d.quitar ? `Quitado de la tarea ${t.id}.` : `Añadido como colaborador de la tarea ${t.id}.`, t);
  },
};

const buscarCompanero = {
  nombre: 'buscar_companero',
  titulo: 'Buscar a alguien de la oficina',
  descripcion: 'Busca a personas de la OFICINA (usuarios del ERP que pueden llevar tareas: ni conductores ni bloqueados) por '
    + 'su nombre y devuelve su id de usuario y su nombre completo. Es el id que piden crear_tarea, asignar_tarea, '
    + 'reasignar_tarea, colaborador_tarea y mandar_mensaje_chat. Sin texto, toda la oficina (con tope). Para conductores, '
    + 'buscar_persona. No cambia nada.',
  ruta: ['GET', '/tablero/api/personas'],
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      nombre: { type: 'string', minLength: 1, maxLength: 80, description: 'Parte del nombre o los apellidos (sin importar tildes ni mayúsculas).' },
      limite: { type: 'integer', minimum: 1, maximum: 100, default: 20, description: 'Cuántas personas devolver como mucho.' },
    },
    additionalProperties: false,
  },
  async ejecutar(args, quien) {
    const gente = await tablero.personas();
    const trozos = normalizar(args.nombre || '').split(' ').filter(Boolean);
    const casan = gente.filter(p => {
      const palabras = normalizar(p.nombre).split(' ');
      return trozos.every(t => palabras.some(w => w.startsWith(t)));
    });
    const corte = recortar(casan, Number(args.limite) || 20);
    return {
      personas: corte.filas.map(p => ({ id: Number(p.id), nombre: p.nombre, soy_yo: Number(p.id) === Number(quien.usuarioId) })),
      total: corte.total, recortada: corte.recortada,
    };
  },
};

const cargaDelEquipo = {
  nombre: 'carga_del_equipo',
  titulo: 'Carga del equipo en el tablero',
  descripcion: 'Cuántas tareas LLEVA cada persona que quien pregunta puede ver en el tablero (él y su equipo; toda la oficina '
    + 'si lo ve todo o reparte), como la fila de la pestaña «Equipo»: por hacer, en curso, bloqueadas, vencidas, cerradas en '
    + 'los últimos 7 días y su próximo vencimiento. Para «¿quién tiene hueco?» o «¿quién va con retraso?» antes de asignar '
    + 'o pasar una tarea; da también su id de usuario. No da el contenido de las tareas (para eso, mis_tareas). No cambia nada.',
  ruta: ['GET', '/tablero/api/equipo'],
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      solo_con_vencidas: { type: 'boolean', default: false, description: 'Solo quien tiene alguna vencida.' },
    },
    additionalProperties: false,
  },
  async ejecutar(args, quien) {
    const [filas, yo] = await con(deServicio, () => Promise.all([tablero.carga(quien.usuarioId), tablero.quienSoy(quien.usuarioId)]));
    // Como la pantalla: más vencidas y más abiertas primero; quien no lleva nada, al final.
    const personas = filas.filter(p => !args.solo_con_vencidas || p.vencidas > 0)
      .sort((a, b) => b.vencidas - a.vencidas || b.abiertas - a.abiertas || String(a.nombre).localeCompare(String(b.nombre)));
    const corte = recortar(personas, 150);
    return {
      ve_a_toda_la_oficina: !!yo.todos, reparte: !!yo.asigna,
      personas: corte.filas.map(p => ({
        id: Number(p.id), nombre: p.nombre, por_hacer: p.porHacer, en_curso: p.enCurso, bloqueadas: p.bloqueadas,
        abiertas: p.abiertas, vencidas: p.vencidas, cerradas_7_dias: p.cerradas7, proximo_vencimiento: p.proximo || null,
        soy_yo: Number(p.id) === Number(quien.usuarioId),
      })),
      total: corte.total, recortada: corte.recortada,
      aviso: 'Vencida = pasó su último día hábil (calendario de Madrid). Cuenta solo lo que cada uno LLEVA.',
    };
  },
};

// ── El chat interno ─────────────────────────────────────────────────────────

/** Los ids de una lista que llega por id (`<campo>_ids`) y/o por nombre (`<campo>`). */
async function companeros(args, campo) {
  const ids = [...(args[`${campo}_ids`] || []).map(Number)];
  for (const n of args[campo] || []) ids.push(await idDeCompanero(n, campo, `${campo}_ids`));
  return [...new Set(ids)];
}

const mandarMensajeChat = {
  nombre: 'mandar_mensaje_chat',
  titulo: 'Mandar un mensaje por el chat interno',
  descripcion: 'Escribe un mensaje en el chat interno del ERP (el de la oficina, el que sustituyó a Slack) en nombre de '
    + 'quien pregunta. A dónde, una de tres: un canal (canal = su nombre, como «9-rrhh», o canal_id), un mensaje directo '
    + '(para / para_ids: de 1 a 8 personas de la oficina; se usa el directo que ya haya con ellas) o, con responder_a (el id '
    + 'de un mensaje), en el hilo de ese mensaje. mencionar / mencionar_ids pone una mención a esas personas al principio '
    + '(les llega una notificación) y avisar_al_canal = true menciona a todo el canal. Solo canales en los que se puede '
    + 'escribir (los públicos, o los privados y directos en los que está). Le llega como notificación al móvil a quien '
    + 'toque, como al escribirlo en la pantalla. Sin ficheros. Para ver sus canales, mis_canales_chat. ' + AVISO_CONFIRMAR,
  ruta: ['POST', '/chat/api/canales/1/mensajes'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      texto: { type: 'string', minLength: 1, maxLength: 7000, description: 'El mensaje (admite el formato del chat: *negrita*, _cursiva_, saltos de línea).' },
      canal: { type: 'string', minLength: 1, maxLength: 80, description: 'El nombre del canal, con o sin #.' },
      canal_id: { type: 'integer', minimum: 1, maximum: 2147483647, description: 'O su id (de mis_canales_chat).' },
      para: { type: 'array', minItems: 1, maxItems: 8, items: { type: 'string', minLength: 2, maxLength: 80 }, description: 'Mensaje directo: los nombres de las personas.' },
      para_ids: { type: 'array', minItems: 1, maxItems: 8, items: { type: 'integer', minimum: 1, maximum: 2147483647 }, description: 'O sus ids de usuario.' },
      responder_a: { type: 'integer', minimum: 1, maximum: 2147483647, description: 'El id de un mensaje (el número tras «mensaje=» en su enlace /chat?canal=…&mensaje=ID): se responde en su hilo.' },
      mencionar: { type: 'array', minItems: 1, maxItems: 10, items: { type: 'string', minLength: 2, maxLength: 80 }, description: 'Nombres de personas a mencionar.' },
      mencionar_ids: { type: 'array', minItems: 1, maxItems: 10, items: { type: 'integer', minimum: 1, maximum: 2147483647 }, description: 'O sus ids de usuario.' },
      avisar_al_canal: { type: 'boolean', default: false, description: 'Mencionar a todo el canal (@canal).' },
    },
    required: ['texto'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const aCanal = args.canal != null || args.canal_id != null;
    const directo = args.para != null || args.para_ids != null;
    if (aCanal && directo) throw fallo('O a un canal o por mensaje directo, no las dos cosas.');
    if (directo && args.responder_a != null) throw fallo('Para responder en un hilo basta responder_a (y, si acaso, el canal): sin «para».');
    if (args.canal != null && args.canal_id != null) throw fallo('Di el canal por su nombre o por su id, no los dos.');
    const usuarios = directo ? await companeros(args, 'para') : null;
    const menciones = await companeros(args, 'mencionar');
    // Las menciones van en el texto como las pone la pantalla: <@id> y <!canal>.
    const cabeza = [...menciones.map(id => `<@${id}>`), ...(args.avisar_al_canal ? ['<!canal>'] : [])].join(' ');
    const texto = cabeza ? `${cabeza} ${args.texto}` : args.texto;
    const m = await con(deServicio, () => chat.prepararMensaje(quien.usuarioId, {
      canalId: args.canal_id, canalNombre: args.canal, usuarios, padreId: args.responder_a, texto,
    }));
    if (menciones.length && m.menciones.usuarios.length < menciones.filter(id => id !== Number(quien.usuarioId)).length) {
      throw fallo('Alguien de los que mencionas no podría leerlo (no está en ese canal privado o directo): no se le puede mencionar ahí.');
    }
    const legible = await chat.textoLegible(m.texto);
    let donde;
    if (m.canal && m.canal.tipo !== 'directo') donde = `en #${m.canal.nombre}${m.canal.tipo === 'privado' ? ' (privado)' : ''}`;
    else donde = `por mensaje directo a ${lista(m.directoCon.map(x => x.nombre))}`;
    const hilo = m.padre ? `, en el hilo de un mensaje de ${m.padre.autor}` : '';
    const avisa = [];
    if (m.menciones.usuarios.length) avisa.push(`menciona a ${lista(m.menciones.usuarios.map(u => u.nombre))}`);
    if (m.menciones.todos) avisa.push('avisa a todo el canal');
    return {
      resumen: resumenCon(`Escribir ${donde}${hilo}: `, legible, conPunto(avisa.length ? `; ${avisa.join(' y ')}` : '')),
      detalle: {
        donde: m.canal && m.canal.tipo !== 'directo' ? `#${m.canal.nombre}` : 'Mensaje directo',
        tipo_de_canal: m.canal ? m.canal.tipo : 'directo (nuevo)',
        con: m.directoCon.length ? m.directoCon.map(x => x.nombre) : null,
        en_el_hilo_de: m.padre ? { mensaje_id: m.padre.id, autor: m.padre.autor } : null,
        texto: legible,
        menciona_a: m.menciones.usuarios.map(u => u.nombre),
        avisa_a_todo_el_canal: m.menciones.todos,
      },
      datos: {
        canalId: m.canal ? m.canal.id : null,
        usuarios: m.canal ? null : m.directoCon.map(x => x.id),
        padreId: m.padre ? m.padre.id : null,
        texto: m.texto,
      },
    };
  },
  async ejecutar(d, quien) {
    let canalId = d.canalId;
    // Un directo nuevo: se abre como en la pantalla (chat.directo) y se escribe en él.
    if (!canalId) canalId = (await con(deServicio, () => chat.directo(quien.usuarioId, { usuarios: d.usuarios }))).id;
    const r = await con(deServicio, () => chat.enviar(quien.usuarioId, canalId, { texto: d.texto, padreId: d.padreId }));
    const m = r.mensaje;
    return { hecho: 'Mensaje mandado.', mensaje_id: m.id, canal_id: m.canalId, enlace: `/chat?canal=${m.canalId}&mensaje=${m.id}` };
  },
};

const convertirMensajeEnTarea = {
  nombre: 'convertir_mensaje_en_tarea',
  titulo: 'Convertir un mensaje del chat en tarea',
  descripcion: 'Crea una tarea en el tablero a partir de un mensaje del chat interno, como «Convertir en tarea» de la '
    + 'pantalla: con título, responsable (de la oficina; sin él, quien lo pide) y plazo. Le llega directamente a quien la '
    + 'hace, con el enlace al mensaje, y el mensaje lleva su sello. Al cerrarla, la respuesta sale en el hilo del mensaje. '
    + 'Un mensaje solo puede ser una tarea. ' + AVISO_CONFIRMAR,
  ruta: ['POST', '/chat/api/mensajes/1/tarea'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      mensaje_id: { type: 'integer', minimum: 1, maximum: 2147483647, description: 'El id del mensaje del chat: el número tras «mensaje=» en su enlace (/chat?canal=…&mensaje=ID).' },
      titulo: { type: 'string', minLength: 1, maxLength: 200, description: 'Qué hay que hacer, en una línea.' },
      descripcion: { type: 'string', maxLength: 4000, description: 'Lo que haga falta saber.' },
      responsable_id: { type: 'integer', minimum: 1, maximum: 2147483647, description: 'Quién la hace: su id de usuario.' },
      responsable: { type: 'string', minLength: 2, maxLength: 80, description: 'O su nombre.' },
      ...PROPIEDADES_PLAZO,
    },
    required: ['mensaje_id', 'titulo'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const yo = Number(quien.usuarioId);
    const m = await con(deServicio, () => chat.prepararTarea(yo, args.mensaje_id));
    const responsableId = await companero(args, 'responsable', yo);
    const p = await previa(quien, 'crear', null, { titulo: args.titulo, responsableId, plazoDias: args.plazo_dias, venceEl: args.vence_el });
    const para = p.responsable.id === yo ? 'para ti' : `para ${p.responsable.nombre}`;
    const aviso = p.responsable.id === yo ? '.' : '; le llega una notificación al móvil.';
    return {
      resumen: resumenCon(`Convertir en tarea el mensaje de ${m.autor} en ${m.donde}: `, p.titulo, `, ${para}, con plazo ${plazoTexto(p.plazo)}${aviso}`),
      detalle: {
        mensaje: { id: m.id, autor: m.autor, donde: m.donde, texto: corto(m.texto, 500) },
        titulo: p.titulo, descripcion: args.descripcion || null, responsable: p.responsable.nombre,
        vence_el: p.plazo.venceEl, dias_habiles: p.plazo.plazoDias,
      },
      datos: { mensajeId: m.id, titulo: p.titulo, descripcion: args.descripcion || null, responsableId: p.responsable.id, venceEl: p.plazo.venceEl },
    };
  },
  async ejecutar(d, quien) {
    const r = await con(deServicio, () => chat.convertirEnTarea(quien.usuarioId, d.mensajeId, {
      titulo: d.titulo, descripcion: d.descripcion, responsableId: d.responsableId, venceEl: d.venceEl,
    }));
    return hechoTarjeta(`Tarea ${r.tarea.id} creada desde el mensaje ${d.mensajeId}.`, r.tarea);
  },
};

const misCanalesChat = {
  nombre: 'mis_canales_chat',
  titulo: 'Mis canales del chat',
  descripcion: 'Los canales y mensajes directos del chat interno en los que está quien pregunta, con lo que tiene sin leer y '
    + 'sus menciones: su id y su nombre (el que pide mandar_mensaje_chat). No da el texto de los mensajes. No cambia nada '
    + '(tampoco los marca como leídos).',
  ruta: ['GET', '/chat/api/canales'],
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      solo_sin_leer: { type: 'boolean', default: false, description: 'Solo los que tienen algo sin leer.' },
    },
    additionalProperties: false,
  },
  async ejecutar(args, quien) {
    const filas = await con(deServicio, () => chat.canalesParaLeer(quien.usuarioId));
    const vivos = filas.filter(c => !args.solo_sin_leer || Number(c.sinLeer) > 0 || Number(c.menciones) > 0);
    const corte = recortar(vivos, 150);
    return {
      canales: corte.filas.map(c => ({
        id: c.id, tipo: c.tipo, nombre: c.tipo === 'directo' ? null : c.nombre, titulo: c.titulo,
        sin_leer: Number(c.sinLeer) || 0, menciones: Number(c.menciones) || 0, personas: Number(c.miembros) || 0,
      })),
      total: corte.total, recortada: corte.recortada,
    };
  },
};

// ── Los avisos de la campana ────────────────────────────────────────────────

// Los módulos cuyos avisos llevan salud, nómina o dinero en el título («Vuelve
// de baja médica: …»): a la IA, solo su etiqueta. Los demás (citas del taller,
// multas, combustible…), con su título.
const MODULOS_SENSIBLES = new Set(['ausencias', 'gestoria', 'nominas', 'caja']);
const tituloAviso = a => (MODULOS_SENSIBLES.has(a.modulo) ? a.etiqueta : corto(a.titulo, 120));

const misAvisos = {
  nombre: 'mis_avisos',
  titulo: 'Mis avisos (la campana)',
  descripcion: 'Los avisos vivos de la campana de quien pregunta: los de su área de Organización y los que van a su nombre '
    + '(citas del taller por confirmar, multas a punto de vencer, cargas raras de combustible, quien vuelve de baja…), con '
    + 'su id, si están leídos y si son urgentes. Los de RR. HH., nómina y caja salen solo con su tipo. Para resolver uno, '
    + 'resolver_aviso. No cambia nada (tampoco los marca como leídos).',
  ruta: ['GET', '/avisos/api/mios'],
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      solo_sin_leer: { type: 'boolean', default: false, description: 'Solo los que no ha leído.' },
      limite: { type: 'integer', minimum: 1, maximum: 100, default: 30, description: 'Cuántos devolver como mucho.' },
    },
    additionalProperties: false,
  },
  async ejecutar(args, quien) {
    const r = await con(deServicio, () => avisos.mios(quien.usuarioId));
    const vivos = r.avisos.filter(a => !args.solo_sin_leer || !a.leido);
    const corte = recortar(vivos, Number(args.limite) || 30);
    return {
      sin_leer: r.sinLeer,
      avisos: corte.filas.map(a => ({
        id: a.id, tipo: a.etiqueta, titulo: tituloAviso(a),
        texto: MODULOS_SENSIBLES.has(a.modulo) ? null : corto(a.texto, 300) || null,
        para: a.paraMi ? 'para ti' : (a.areaEtiqueta || a.area), urgente: !!a.urgente, leido: !!a.leido,
        enlace: a.enlace || null,
      })),
      total: corte.total, recortada: corte.recortada,
    };
  },
};

const resolverAviso = {
  nombre: 'resolver_aviso',
  titulo: 'Dar por resuelto un aviso',
  descripcion: 'Da por resuelto un aviso de la campana (uno de mis_avisos) con una nota de en qué quedó: desaparece para '
    + 'todos los que lo reciben (toda su área) y queda quién lo resolvió. Solo los avisos de quien pregunta. '
    + AVISO_CONFIRMAR,
  ruta: ['POST', '/avisos/api/1/resolver'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      id: { type: 'integer', minimum: 1, maximum: 2147483647, description: 'El id del aviso (de mis_avisos).' },
      nota: { type: 'string', minLength: 3, maxLength: 2000, description: 'En qué quedó (la leerán los demás).' },
    },
    required: ['id', 'nota'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const a = await con(deServicio, () => avisos.previaResolver(quien.usuarioId, args.id, { nota: args.nota }));
    const para = a.paraMi && !a.area ? 'deja de salirte' : `deja de salir a toda el área ${a.areaEtiqueta || a.area}`;
    return {
      resumen: resumenCon(`Dar por resuelto el aviso ${a.id} («${corto(tituloAviso(a), 70)}») con la nota `, args.nota, `: ${para}.`),
      detalle: { aviso: { id: a.id, tipo: a.etiqueta, titulo: tituloAviso(a), area: a.areaEtiqueta || null, urgente: !!a.urgente }, nota: args.nota },
      datos: { id: a.id, nota: args.nota },
    };
  },
  async ejecutar(d, quien) {
    await con(deServicio, () => avisos.resolver(quien.usuarioId, d.id, { nota: d.nota }));
    return { hecho: `Aviso ${d.id} resuelto.`, aviso_id: d.id };
  },
};

// ── Control: «No saldrá» y las llamadas ─────────────────────────────────────

const MOTIVOS_NO_SALE = control.paraLaPantalla().motivosNoSale;
const ETQ_MOTIVO = Object.fromEntries(MOTIVOS_NO_SALE.map(m => [m.codigo, m.etiqueta]));
const TURNOS = ['dia', 'noche', 'todoturno'];            // los del «No saldrá» (control.marcarNoSale)
const TURNOS_LLAMADA = ['dia', 'noche'];                 // la pestaña del cockpit desde la que se llama
const ETQ_TURNO = { dia: 'turno de día', noche: 'turno de noche', todoturno: 'todo turno' };

/** La jornada pedida (AAAA-MM-DD) o la operativa en curso (05→05), como el cockpit. */
const jornadaDe = dia => (dia ? String(dia) : control.diaOperativoHoy());
/** Quién es, para el resumen: «Ana Pérez (ficha 57)». */
const conductorTexto = c => `${c.nombre} (ficha ${c.id})`;

const marcarNoSaldra = {
  nombre: 'marcar_no_saldra',
  titulo: 'Marcar «No saldrá» a un conductor',
  descripcion: 'Apunta en Control (En directo) que un conductor de Madrid NO va a salir en una jornada, con uno de los seis '
    + `motivos (${MOTIVOS_NO_SALE.map(m => `${m.codigo} = ${m.etiqueta}`).join('; ')}) y un comentario obligatorio. Desde ese `
    + 'momento el cockpit no le pone alertas de horas y las campañas no le llaman. Si ya tenía uno esa jornada, lo sustituye. '
    + 'La jornada va de 05:00 a 05:00 (sin dia, la de ahora). No llama ni escribe a nadie. ' + AVISO_CONFIRMAR,
  ruta: ['POST', '/control/api/no-saldra'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      ...PROPIEDADES_CONDUCTOR,
      motivo: { type: 'string', enum: MOTIVOS_NO_SALE.map(m => m.codigo), description: 'Por qué no sale.' },
      comentario: { type: 'string', minLength: 5, maxLength: 500, description: 'En una frase, por qué no sale.' },
      dia: { type: 'string', format: 'date', description: 'La jornada (AAAA-MM-DD). Sin ella, la de ahora.' },
      turno: { type: 'string', enum: TURNOS, description: 'El turno que no hará (dia, noche o todoturno).' },
      matricula: { type: 'string', maxLength: 16, description: 'El coche que tenía, si se sabe.' },
    },
    required: ['motivo', 'comentario'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const c = await conductorDe(args);
    if (!ETQ_MOTIVO[args.motivo]) throw fallo('Elige por qué no saldrá.');
    const comentario = String(args.comentario || '').trim();
    if (comentario.length < 5) throw fallo('El comentario es obligatorio: cuenta en una frase por qué no sale.');
    const dia = jornadaDe(args.dia);
    const ya = await con(deServicioLlano, () => control.delConductor(c.id, dia));
    if (ya.noSale && ya.noSale.automatica) {
      throw fallo(`${conductorTexto(c)} ya sale como «${ya.noSale.etiqueta}» esa jornada (lo pone su contrato en Plantilla): no hace falta marcarlo.`);
    }
    const sustituye = ya.noSale ? `; sustituye al «${ya.noSale.etiqueta}» que puso ${ya.noSale.quien || 'alguien'} a las ${ya.noSale.hora}` : '';
    const turno = args.turno ? `, ${ETQ_TURNO[args.turno]}` : '';
    return {
      resumen: resumenCon(`Marcar «No saldrá» a ${conductorTexto(c)} en la jornada del ${fecha(dia)}${turno}: ${ETQ_MOTIVO[args.motivo]} — `, comentario,
        `${sustituye}. Control deja de perseguirle.`),
      detalle: {
        conductor: conductorTexto(c), jornada: dia, motivo: ETQ_MOTIVO[args.motivo], comentario, turno: args.turno || null,
        sustituye: ya.noSale ? { motivo: ya.noSale.etiqueta, quien: ya.noSale.quien, hora: ya.noSale.hora } : null,
        llamadas_de_esa_jornada: ya.llamadas,
        efecto: 'El cockpit no le pone alertas de horas («No llegará») y las campañas no le llaman.',
      },
      datos: {
        conductorId: c.id, dia, motivo: args.motivo, comentario,
        turno: args.turno || null, matricula: args.matricula ? String(args.matricula).trim().toUpperCase() : null,
      },
    };
  },
  async ejecutar(d, quien) {
    const r = await con(deServicioLlano, () => control.marcarNoSale(
      { conductorId: d.conductorId, motivo: d.motivo, comentario: d.comentario, dia: d.dia, turno: d.turno, matricula: d.matricula },
      { id: quien.usuarioId, nombre: quien.nombre }, quien.usuarioId));
    return { hecho: `«No saldrá» apuntado (${r.etiqueta}) en la jornada del ${fecha(r.dia)}.`, conductor_id: d.conductorId, jornada: r.dia };
  },
};

const quitarNoSaldra = {
  nombre: 'quitar_no_saldra',
  titulo: 'Quitar el «No saldrá» de un conductor',
  descripcion: 'Quita el «No saldrá» que se le puso a mano a un conductor de Madrid en una jornada (sin dia, la de ahora): '
    + 'vuelve a contar para las alertas del cockpit y para las campañas. El de «De baja en la empresa» no se quita aquí: '
    + 'lo pone su contrato en Plantilla. ' + AVISO_CONFIRMAR,
  ruta: ['POST', '/control/api/no-saldra/quitar'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      ...PROPIEDADES_CONDUCTOR,
      dia: { type: 'string', format: 'date', description: 'La jornada (AAAA-MM-DD). Sin ella, la de ahora.' },
    },
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const c = await conductorDe(args);
    const dia = jornadaDe(args.dia);
    const ya = await con(deServicioLlano, () => control.delConductor(c.id, dia));
    if (!ya.noSale) throw fallo(`${conductorTexto(c)} no tiene ningún «No saldrá» en la jornada del ${fecha(dia)}.`);
    if (ya.noSale.automatica) throw fallo(`El «${ya.noSale.etiqueta}» de ${conductorTexto(c)} lo pone su contrato: se cambia en Plantilla, no en Control.`);
    return {
      resumen: frase(`Quitar el «No saldrá» de ${conductorTexto(c)} en la jornada del ${fecha(dia)} («${ya.noSale.etiqueta}», puesto por ${ya.noSale.quien || 'alguien'} a las ${ya.noSale.hora}): vuelve a contar para las alertas y las campañas.`),
      detalle: { conductor: conductorTexto(c), jornada: dia, quita: { motivo: ya.noSale.etiqueta, comentario: ya.noSale.comentario, quien: ya.noSale.quien, hora: ya.noSale.hora } },
      datos: { conductorId: c.id, dia },
    };
  },
  async ejecutar(d, quien) {
    const r = await con(deServicioLlano, () => control.quitarNoSale({ conductorId: d.conductorId, dia: d.dia }, { id: quien.usuarioId, nombre: quien.nombre }, quien.usuarioId));
    if (!r.quitados) throw fallo('Ya no tenía ningún «No saldrá» esa jornada: no se ha quitado nada.');
    return { hecho: `«No saldrá» quitado de la jornada del ${fecha(r.dia)}.`, conductor_id: d.conductorId, jornada: r.dia };
  },
};

// El catálogo de llamadas de Control (services/repo/llamadas, por control.paraLaPantalla).
// «Alerta» no: sus casos son las alertas abiertas de ese momento, que pinta la pantalla.
const CATALOGO_LLAMADA = control.paraLaPantalla().catalogoLlamada.filter(t => t.codigo !== 'alerta' && t.casos.length);
const TIPOS_LLAMADA = CATALOGO_LLAMADA.map(t => t.codigo);

const apuntarLlamada = {
  nombre: 'apuntar_llamada',
  titulo: 'Apuntar una llamada de Control',
  descripcion: 'Apunta en Control la llamada que se le ha hecho a un conductor de Madrid (el «telefonito» del cockpit): el '
    + 'tipo (seguimiento, taller, rrhh o trafico) y su resultado, que tiene que ser uno de los de ese tipo: '
    + CATALOGO_LLAMADA.map(t => `${t.codigo} → ${t.casos.map(c => `«${c}»`).join(', ')}`).join('; ')
    + '. Y una nota opcional. Queda en su carta de En directo, en el Histórico y en el Call Center, y el resultado decide '
    + 'a qué cola va en la campaña siguiente. NO hace la llamada: solo la apunta. Sin dia, la jornada de ahora (05→05). '
    + AVISO_CONFIRMAR,
  ruta: ['POST', '/control/api/llamada'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      ...PROPIEDADES_CONDUCTOR,
      tipo: { type: 'string', enum: TIPOS_LLAMADA, default: 'seguimiento', description: 'Por dónde viene la llamada.' },
      resultado: { type: 'string', minLength: 2, maxLength: 60, description: 'Qué pasó: uno de los del tipo, con su texto exacto.' },
      nota: { type: 'string', maxLength: 300, description: 'Lo que contó, si hace falta.' },
      dia: { type: 'string', format: 'date', description: 'La jornada (AAAA-MM-DD). Sin ella, la de ahora.' },
      turno: { type: 'string', enum: TURNOS_LLAMADA, description: 'El turno de la carta desde la que se llama (dia o noche).' },
      matricula: { type: 'string', maxLength: 16, description: 'El coche que llevaba, si se sabe.' },
      campana: { type: 'integer', enum: [1, 2, 3], description: 'Si se apunta desde una de las tres campañas de la mañana.' },
    },
    required: ['resultado'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const c = await conductorDe(args);
    const tipo = CATALOGO_LLAMADA.find(t => t.codigo === (args.tipo || 'seguimiento'));
    if (!tipo) throw fallo(`El tipo «${args.tipo}» no existe: ${TIPOS_LLAMADA.join(', ')}`);
    const resultado = tipo.casos.find(x => normalizar(x) === normalizar(args.resultado));
    if (!resultado) throw fallo(`«${args.resultado}» no es un resultado de ${tipo.etiqueta}. Los que hay: ${tipo.casos.map(x => `«${x}»`).join(', ')}.`);
    const dia = jornadaDe(args.dia);
    const ya = await con(deServicioLlano, () => control.delConductor(c.id, dia));
    const antes = ya.llamadas.length ? ` (ya tiene ${ya.llamadas.length} esa jornada; la última, ${ya.llamadas[ya.llamadas.length - 1].hora})` : '';
    const nota = String(args.nota || '').trim();
    const base = `Apuntar una llamada a ${conductorTexto(c)} en la jornada del ${fecha(dia)}: ${tipo.etiqueta} · «${resultado}»`;
    return {
      resumen: nota ? resumenCon(`${base} — `, nota, `${antes}.`) : frase(`${base}${antes}.`),
      detalle: {
        conductor: conductorTexto(c), jornada: dia, tipo: tipo.etiqueta, resultado, nota: nota || null,
        llamadas_de_esa_jornada: ya.llamadas, no_saldra: ya.noSale ? ya.noSale.etiqueta : null,
      },
      datos: {
        conductorId: c.id, dia, tipo: tipo.codigo, resultado, nota: nota || null, turno: args.turno || null,
        matricula: args.matricula ? String(args.matricula).trim().toUpperCase() : null,
        origen: args.campana ? `campana${args.campana}` : 'control',
      },
    };
  },
  async ejecutar(d, quien) {
    const r = await con(deServicioLlano, () => control.apuntarLlamada(
      { conductorId: d.conductorId, dia: d.dia, tipo: d.tipo, resultado: d.resultado, nota: d.nota, turno: d.turno, matricula: d.matricula, origen: d.origen },
      { id: quien.usuarioId, nombre: quien.nombre }, quien.usuarioId));
    return { hecho: `Llamada apuntada en la jornada del ${fecha(r.dia)}: «${d.resultado}».`, llamada_id: r.id, conductor_id: d.conductorId };
  },
};

// Las otras dos llamadas de Control, con sus botones propios: la de quien entra
// mañana (Control → Próximas incorporaciones) y la de una cita del taller
// (Control → Citas del taller). Cada una con su catálogo de respuestas.
const incorporaciones = () => require('../../Control/incorporaciones.service');
const citasTaller = () => require('../../Vehiculos/citas.service');
const RESULTADOS_INCORPORACION = require('../../Control/incorporaciones.service').RESULTADOS_LLAMADA;
const RESULTADOS_CITA = require('../../Vehiculos/citas.service').RESULTADOS_LLAMADA;

const apuntarLlamadaIncorporacion = {
  nombre: 'apuntar_llamada_incorporacion',
  titulo: 'Apuntar la llamada a quien se incorpora',
  descripcion: 'Apunta la llamada a un conductor de Madrid que entra (Control → Próximas incorporaciones: nuevo o de vuelta '
    + 'de vacaciones) para confirmar que viene: '
    + RESULTADOS_INCORPORACION.map(r => `${r.valor} = «${r.texto}»${r.notaObligatoria ? ' (con nota)' : ''}`).join('; ')
    + '. Con «otro_dia», dia = el día que entra. Queda en su historial de llamadas (Tráfico) y en la lista de '
    + 'incorporaciones. NO llama ni le manda nada: solo apunta lo que dijo. ' + AVISO_CONFIRMAR,
  ruta: ['POST', '/control/api/incorporaciones/1/llamada'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      ...PROPIEDADES_CONDUCTOR,
      resultado: { type: 'string', enum: RESULTADOS_INCORPORACION.map(r => r.valor), description: 'Qué ha dicho.' },
      nota: { type: 'string', maxLength: 240, description: 'Lo que contó (obligatoria si entra otro día o no va a entrar).' },
      dia: { type: 'string', format: 'date', description: 'Con «otro_dia»: el día que entra (AAAA-MM-DD).' },
    },
    required: ['resultado'],
    additionalProperties: false,
  },
  async preparar(args) {
    const c = await conductorDe(args);
    const res = RESULTADOS_INCORPORACION.find(x => x.valor === args.resultado);
    if (!res) throw fallo('Elige qué ha dicho');
    const nota = String(args.nota || '').trim();
    // Lo que exige incorporaciones.apuntarLlamada, con sus mensajes.
    if (res.notaObligatoria && nota.length < 3) {
      throw fallo(res.valor === 'otro_dia' ? 'Cuenta en la nota qué día entra' : 'Cuenta en la nota por qué no va a entrar');
    }
    const dia = res.valor === 'otro_dia' && args.dia ? args.dia : null;
    const cola = `${dia ? ` (entra el ${fecha(dia)})` : ''}; queda en su historial de llamadas.`;
    const base = `Apuntar la llamada de incorporación a ${conductorTexto(c)}: «${res.texto}»`;
    return {
      resumen: nota ? resumenCon(`${base} — `, nota, cola) : frase(`${base}${cola}`),
      detalle: { conductor: conductorTexto(c), resultado: res.texto, nota: nota || null, entra_el: dia },
      datos: { conductorId: c.id, resultado: res.valor, nota: nota || null, dia },
    };
  },
  async ejecutar(d, quien) {
    await con(deServicioLlano, () => incorporaciones().apuntarLlamada(d.conductorId, { resultado: d.resultado, nota: d.nota, dia: d.dia },
      { usuarioId: quien.usuarioId }));
    return { hecho: 'Llamada de incorporación apuntada.', conductor_id: d.conductorId };
  },
};

/** La próxima cita PENDIENTE de un coche de Madrid (las de Control → Citas del taller, 60 días). → id */
async function citaPorMatricula(matricula) {
  if (!matricula) throw fallo('Di qué cita: cita_id o la matrícula del coche.');
  const norm = v => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const m = norm(matricula);
  const { citas } = await citasTaller().proximas({ dias: 60 });
  const suyas = citas.filter(c => norm(c.matricula) === m && c.estado === 'pendiente');
  if (!suyas.length) throw fallo(`El ${m} no tiene ninguna cita del taller pendiente en los próximos 60 días (en Madrid).`);
  if (suyas.length > 1) {
    throw fallo(`El ${m} tiene ${suyas.length} citas pendientes: ${suyas.map(c => `la ${c.id} (${fecha(c.fecha)} a las ${c.hora})`).join(', ')}. Di cuál con cita_id.`);
  }
  return Number(suyas[0].id);
}

const apuntarLlamadaCitaTaller = {
  nombre: 'apuntar_llamada_cita_taller',
  titulo: 'Apuntar la llamada para confirmar una cita del taller',
  descripcion: 'Apunta la llamada a quien lleva el coche para confirmar una cita del taller de Madrid (Control → Citas del '
    + 'taller), por el id de la cita o por la matrícula (su próxima cita pendiente): '
    + RESULTADOS_CITA.map(r => `${r.valor} = «${r.texto}»`).join('; ')
    + ' (no_puede, con nota). Por defecto a quien lleva el coche en el turno de la cita según el planificador; si se llamó a '
    + 'otro, conductor_id. Queda en la cita (su confirmación) y en el historial de llamadas de Control, y el aviso de la '
    + 'cita en la campana de Control se da por resuelto. NO llama ni manda nada. ' + AVISO_CONFIRMAR,
  ruta: ['POST', '/control/api/citas-taller/1/llamada'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      cita_id: { type: 'integer', minimum: 1, maximum: 2147483647, description: 'El id de la cita.' },
      matricula: { type: 'string', minLength: 4, maxLength: 12, description: 'O la matrícula del coche: su próxima cita pendiente (60 días).' },
      resultado: { type: 'string', enum: RESULTADOS_CITA.map(r => r.valor), description: 'Qué ha dicho.' },
      nota: { type: 'string', maxLength: 300, description: 'Lo que contó (obligatoria si no puede ir).' },
      conductor_id: { type: 'integer', minimum: 1, maximum: 2147483647, description: 'A quién se llamó, si no es quien lleva el coche en el turno de la cita.' },
    },
    required: ['resultado'],
    additionalProperties: false,
  },
  async preparar(args) {
    const citaId = args.cita_id != null ? Number(args.cita_id) : await citaPorMatricula(args.matricula);
    // Solo las de Madrid: las de Barcelona son de agenda, sin llamadas (como la pantalla).
    const c = await con(deServicioLlano, () => citasTaller().ficha(citaId, { sede: 'madrid' }));
    const res = RESULTADOS_CITA.find(x => x.valor === args.resultado);
    if (!res) throw fallo('Elige qué ha dicho');
    const nota = String(args.nota || '').trim();
    if (res.valor === 'no_puede' && nota.length < 3) throw fallo('Cuenta en la nota por qué no puede ir');
    let quienEs;
    if (args.conductor_id != null) quienEs = conductorTexto(await conductorDe({ conductor_id: args.conductor_id }));
    else if (c.responsable) quienEs = `${c.responsable.nombre} (ficha ${c.responsable.conductorId})`;
    else throw fallo(`Nadie lleva el ${c.matricula} en el turno de la cita según el planificador: di a quién has llamado (conductor_id).`);
    const conductorId = args.conductor_id != null ? Number(args.conductor_id) : Number(c.responsable.conductorId);
    // Un «no contesta» no pisa una confirmación que ya había (citas.apuntarLlamada).
    const pisa = !(res.confirmacion === 'no_contesta' && ['confirmada', 'no_puede'].includes(c.confirmacion));
    const cita = `la cita del taller del ${c.matricula} (${fecha(c.fecha)} a las ${c.hora})`;
    const base = `Apuntar la llamada a ${quienEs} por ${cita}: «${res.texto}»`;
    return {
      resumen: nota ? resumenCon(`${base} — `, nota, '.') : frase(`${base}.`),
      detalle: {
        cita: { id: Number(c.id), matricula: c.matricula, fecha: c.fecha, hora: c.hora, estado: c.estadoEtiqueta, confirmacion: c.confirmacionEtiqueta || null },
        llamado: quienEs, resultado: res.texto, nota: nota || null,
        confirmacion_queda: pisa ? res.confirmacion : `${c.confirmacion} (un «no contesta» no pisa la confirmación que ya había)`,
      },
      datos: { citaId: Number(c.id), resultado: res.valor, nota: nota || null, conductorId },
    };
  },
  async ejecutar(d, quien) {
    await con(deServicioLlano, () => citasTaller().apuntarLlamada(d.citaId, { resultado: d.resultado, nota: d.nota, conductorId: d.conductorId },
      { usuarioId: quien.usuarioId }));
    return { hecho: 'Llamada de la cita apuntada.', cita_id: d.citaId };
  },
};

// «Traza por Slack»: en qué canales se dejó constancia de lo de un conductor esa jornada.
const CANALES_SLACK = control.paraLaPantalla().canalesSlack;

const marcarTrazaSlack = {
  nombre: 'marcar_traza_slack',
  titulo: 'Marcar «Traza por Slack» a un conductor',
  descripcion: 'Apunta en Control (En directo) en qué canales de la empresa se dejó constancia de lo de un conductor de '
    + 'Madrid en una jornada (uno o varios: ' + CANALES_SLACK.join(', ') + '). Si ya tenía una esa jornada, la sustituye; '
    + 'con quitar = true, la quita. Es solo la marca: no escribe en ningún canal (para eso, mandar_mensaje_chat). Sin dia, '
    + 'la jornada de ahora (05→05). ' + AVISO_CONFIRMAR,
  ruta: ['POST', '/control/api/traza-slack'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      ...PROPIEDADES_CONDUCTOR,
      canales: { type: 'array', minItems: 1, maxItems: CANALES_SLACK.length, uniqueItems: true, items: { type: 'string', enum: CANALES_SLACK }, description: 'Los canales, con su nombre exacto.' },
      quitar: { type: 'boolean', default: false, description: 'true para quitar la marca de esa jornada.' },
      dia: { type: 'string', format: 'date', description: 'La jornada (AAAA-MM-DD). Sin ella, la de ahora.' },
    },
    additionalProperties: false,
  },
  async preparar(args) {
    const c = await conductorDe(args);
    const dia = jornadaDe(args.dia);
    const ya = await con(deServicioLlano, () => control.delConductor(c.id, dia));
    const canalesTexto = cs => cs.map(x => `#${x}`).join(', ');
    if (args.quitar) {
      if (args.canales) throw fallo('Para quitar la marca no hacen falta canales.');
      if (!ya.slack) throw fallo(`${conductorTexto(c)} no tiene «Traza por Slack» en la jornada del ${fecha(dia)}.`);
      return {
        resumen: frase(`Quitar la «Traza por Slack» (${canalesTexto(ya.slack.canales)}) de ${conductorTexto(c)} en la jornada del ${fecha(dia)}.`),
        detalle: { conductor: conductorTexto(c), jornada: dia, quita: { canales: ya.slack.canales, quien: ya.slack.quien, hora: ya.slack.hora } },
        datos: { conductorId: c.id, dia, quitar: true },
      };
    }
    if (!args.canales || !args.canales.length) throw fallo('Elige al menos un canal de Slack.');
    // En el orden del catálogo y sin repetir, como lo guarda control.marcarSlack.
    const canales = CANALES_SLACK.filter(x => args.canales.includes(x));
    const sustituye = ya.slack ? `; sustituye a la de ${canalesTexto(ya.slack.canales)}` : '';
    return {
      resumen: frase(`Marcar «Traza por Slack» a ${conductorTexto(c)} en la jornada del ${fecha(dia)}: ${canalesTexto(canales)}${sustituye}.`),
      detalle: { conductor: conductorTexto(c), jornada: dia, canales, sustituye: ya.slack ? ya.slack.canales : null },
      datos: { conductorId: c.id, dia, canales, quitar: false },
    };
  },
  async ejecutar(d, quien) {
    const usuario = { id: quien.usuarioId, nombre: quien.nombre };
    if (d.quitar) {
      const r = await con(deServicioLlano, () => control.quitarSlack({ conductorId: d.conductorId, dia: d.dia }, usuario, quien.usuarioId));
      if (!r.quitados) throw fallo('Ya no tenía «Traza por Slack» esa jornada: no se ha quitado nada.');
      return { hecho: `«Traza por Slack» quitada de la jornada del ${fecha(r.dia)}.`, conductor_id: d.conductorId };
    }
    const r = await con(deServicioLlano, () => control.marcarSlack({ conductorId: d.conductorId, dia: d.dia, canales: d.canales }, usuario, quien.usuarioId));
    return { hecho: `«Traza por Slack» apuntada en la jornada del ${fecha(r.dia)}.`, conductor_id: d.conductorId };
  },
};

// ── WhatsApp de /whatsapp ───────────────────────────────────────────────────

const PROPIEDADES_WHATSAPP = {
  conductor_id: { type: 'integer', minimum: 1, maximum: 2147483647, description: 'El id de la ficha del conductor: se usa su teléfono vigente.' },
  telefono: { type: 'string', minLength: 9, maxLength: 20, pattern: '^[+0-9 ]+$', description: 'O el teléfono de la conversación (con o sin el 34).' },
};

/** Un instante (ms) en la hora de Madrid, para la persona: «15/12 a las 16:40». */
function cuandoMadrid(ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', day: '2-digit', month: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return `${p.day}/${p.month} a las ${p.hour}:${p.minute}`;
}

/** Con quién es una conversación, dicho sin su teléfono: «Ana Pérez (ficha 57)». */
function conQuien(c) {
  if (c.conductorId) return `${c.nombre} (ficha ${c.conductorId})`;
  // Sin ficha: su nombre (el de WhatsApp o el de su usuario) y las dos últimas cifras, para distinguirlo.
  return `${c.nombre} (no es un conductor de la plantilla; número acabado en ${String(c.telefono).slice(-2)})`;
}

/** La conversación (sin abrirla ni darla por leída) y el teléfono ya con su prefijo. */
async function conversacionDe(args) {
  if (args.conductor_id == null && !args.telefono) throw fallo('Di a quién: conductor_id (su ficha) o telefono.');
  const tel = await con(deServicioLlano, () => whatsapp.telefonoPara({ telefono: args.telefono, conductorId: args.conductor_id }));
  const c = await con(deServicioLlano, () => whatsapp.conversacion({ telefono: tel }));
  if (c.faltaMigracion) throw fallo(`El chat de WhatsApp todavía no existe en esta base (falta ${c.faltaMigracion}).`);
  return { tel, c };
}

const BOT_PAUSA = 'el bot se pausa 30 min con esa persona';
const BOT_PAUSA_PORQUE = `${BOT_PAUSA} para que lo que conteste llegue a la oficina`;

const contestarWhatsapp = {
  nombre: 'contestar_whatsapp',
  titulo: 'Contestar por WhatsApp (ventana de 24 h)',
  descripcion: 'Manda un mensaje de texto por el WhatsApp de Telecab (el chat de /whatsapp) a alguien que ha escrito en las '
    + 'últimas 24 horas (la ventana abierta: gratis). Por conductor_id (su teléfono vigente) o por telefono. El mensaje le '
    + 'llega DE VERDAD a esa persona, queda en el chat firmado por quien lo pide, el bot se pausa 30 min con ella y, si la '
    + 'conversación no la llevaba nadie, pasa a quien escribe. Con la ventana cerrada no se puede: hay que mandar una '
    + 'plantilla (mandar_plantilla_whatsapp), que cuesta dinero. ' + AVISO_CONFIRMAR,
  ruta: ['POST', '/whatsapp/api/enviar'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      ...PROPIEDADES_WHATSAPP,
      texto: { type: 'string', minLength: 1, maxLength: 4096, description: 'El mensaje, tal cual le llegará.' },
    },
    required: ['texto'],
    additionalProperties: false,
  },
  async preparar(args) {
    const { tel, c } = await conversacionDe(args);
    if (!c.existe) throw fallo(`Con ${conQuien(c)} no hay conversación todavía: la primera vez es con una plantilla (mandar_plantilla_whatsapp), que cobra Meta.`);
    if (!c.ventana.abierta) {
      throw fallo(`La ventana de 24 h con ${conQuien(c)} está cerrada: solo se le puede escribir cuando haya mandado algo en las últimas 24 horas. `
        + 'Fuera de ella, con una plantilla (mandar_plantilla_whatsapp), que cobra Meta.');
    }
    const texto = await con(deServicioLlano, () => whatsapp.comprobarTexto(args.texto));
    const hasta = cuandoMadrid(c.ventana.cierraAt);
    return {
      resumen: resumenCon(`Contestar por WhatsApp a ${conQuien(c)}: `, texto, ` (gratis: la ventana sigue abierta hasta el ${hasta}); ${BOT_PAUSA}.`),
      detalle: {
        a: conQuien(c), texto, ventana_abierta_hasta: hasta, gratis: true,
        lleva_la_conversacion: c.asignado || null, bot_pausado_hasta: c.botPausadoHasta ? cuandoMadrid(new Date(c.botPausadoHasta).getTime()) : null,
        efecto: `Le llega por WhatsApp; ${BOT_PAUSA_PORQUE}.`,
      },
      datos: { telefono: tel, texto },
    };
  },
  async ejecutar(d, quien) {
    await con(deServicioLlano, () => whatsapp.enviar({ telefono: d.telefono, texto: d.texto }, quien.usuarioId));
    return { hecho: 'Mensaje de WhatsApp mandado.' };
  },
};

const mandarPlantillaWhatsapp = {
  nombre: 'mandar_plantilla_whatsapp',
  titulo: 'Mandar una plantilla de WhatsApp (de pago)',
  descripcion: 'Manda una plantilla aprobada por Meta por el WhatsApp de Telecab: es la única forma de escribir a alguien con '
    + 'la ventana de 24 h cerrada o que nunca ha escrito (un conductor con teléfono en su ficha). CUESTA DINERO: Meta cobra '
    + 'cada plantilla aunque no conteste. Por conductor_id o telefono; la plantilla por su nombre (de plantillas_whatsapp) y '
    + 'el valor de cada variable. Solo las que se pueden mandar desde la oficina (sin foto en la cabecera ni botones con '
    + 'datos). Le llega DE VERDAD, el bot se pausa 30 min con esa persona y la conversación pasa a quien la manda si no la '
    + 'llevaba nadie. Si la ventana está abierta, mejor contestar_whatsapp (gratis). ' + AVISO_CONFIRMAR,
  ruta: ['POST', '/whatsapp/api/plantilla'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      ...PROPIEDADES_WHATSAPP,
      plantilla: { type: 'string', minLength: 1, maxLength: 120, description: 'El nombre de la plantilla en Meta.' },
      idioma: { type: 'string', maxLength: 10, description: 'Su idioma (es, es_ES…), si hay varias con el mismo nombre.' },
      valores: {
        type: 'array', maxItems: 20,
        items: {
          type: 'object',
          properties: {
            variable: { type: 'string', minLength: 1, maxLength: 60, description: 'La variable, sin llaves: «1» o «nombre».' },
            valor: { type: 'string', minLength: 1, maxLength: 1000, description: 'Lo que va en ella.' },
          },
          required: ['variable', 'valor'],
          additionalProperties: false,
        },
        description: 'El valor de cada {{variable}} del texto.',
      },
    },
    required: ['plantilla'],
    additionalProperties: false,
  },
  async preparar(args) {
    const { tel, c } = await conversacionDe(args);
    const valores = Object.fromEntries((args.valores || []).map(v => [String(v.variable).replace(/[{}\s]/g, ''), v.valor]));
    const p = await con(deServicioLlano, () => whatsapp.comprobarPlantilla({ telefono: tel, nombre: args.plantilla, idioma: args.idioma, valores }));
    const sistema = p.delSistema ? ` Ojo: es la plantilla de ${p.delSistema}.` : '';
    const abierta = c.existe && c.ventana.abierta ? ' La ventana está abierta: un texto (contestar_whatsapp) sería gratis.' : '';
    return {
      resumen: resumenCon(`Mandar por WhatsApp la plantilla «${p.nombre}» a ${conQuien(c)}: `, p.texto,
        `. La cobra Meta aunque no conteste; ${BOT_PAUSA}.`),
      detalle: {
        a: conQuien(c), plantilla: p.nombre, idioma: p.idioma, categoria: p.categoria, texto: p.texto,
        de_pago: true, del_sistema: p.delSistema || null,
        aviso: `${sistema}${abierta}`.trim() || null,
        efecto: `Le llega por WhatsApp (de pago); ${BOT_PAUSA_PORQUE}.`,
      },
      datos: { telefono: tel, nombre: p.nombre, idioma: p.idioma, valores: p.valores },
    };
  },
  async ejecutar(d, quien) {
    await con(deServicioLlano, () => whatsapp.enviarPlantilla({ telefono: d.telefono, nombre: d.nombre, idioma: d.idioma, valores: d.valores }, quien.usuarioId));
    return { hecho: `Plantilla «${d.nombre}» mandada por WhatsApp.` };
  },
};

const plantillasWhatsapp = {
  nombre: 'plantillas_whatsapp',
  titulo: 'Plantillas de WhatsApp',
  descripcion: 'Las plantillas de WhatsApp aprobadas por Meta, con su texto, sus variables y si se pueden mandar desde la '
    + 'oficina (y si no, por qué). Con conductor_id o telefono, propone el valor de la variable del nombre. Las que usa el '
    + 'propio sistema (avisos de velocidad, de turnos, alertas) lo dicen. Recuerda: cada plantilla que se manda la cobra Meta. '
    + 'No manda nada.',
  ruta: ['GET', '/whatsapp/api/plantillas'],
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: { ...PROPIEDADES_WHATSAPP },
    additionalProperties: false,
  },
  async ejecutar(args) {
    let telefono = null;
    if (args.conductor_id != null || args.telefono) {
      telefono = await con(deServicioLlano, () => whatsapp.telefonoPara({ telefono: args.telefono, conductorId: args.conductor_id }));
    }
    const r = await con(deServicioLlano, () => whatsapp.plantillas({ telefono }));
    return {
      plantillas: r.plantillas.slice(0, 60).map(p => ({
        nombre: p.nombre, idioma: p.idioma, categoria: p.categoria || null,
        se_puede_mandar: !!p.usable, por_que_no: p.usable ? null : p.motivo || null,
        del_sistema: p.delSistema || null, texto: corto(p.cuerpo, 1000), variables: p.variables,
        valores_propuestos: telefono ? p.sugeridos : null,
      })),
      total: r.plantillas.length,
      aviso: 'Meta cobra cada plantilla que se manda, aunque no conteste.',
    };
  },
};

module.exports = [
  // El tablero
  crearTarea, asignarTarea, reasignarTarea, cambiarPlazoTarea, moverTarea, comentarTarea, cerrarTarea, anularTarea,
  colaboradorTarea, buscarCompanero, cargaDelEquipo,
  // El chat
  mandarMensajeChat, convertirMensajeEnTarea, misCanalesChat,
  // Los avisos
  misAvisos, resolverAviso,
  // Control
  marcarNoSaldra, quitarNoSaldra, apuntarLlamada, apuntarLlamadaIncorporacion, apuntarLlamadaCitaTaller, marcarTrazaSlack,
  // WhatsApp
  contestarWhatsapp, mandarPlantillaWhatsapp, plantillasWhatsapp,
];
