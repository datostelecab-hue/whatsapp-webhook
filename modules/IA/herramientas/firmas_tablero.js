// ============================================================
// LA IA · FIRMAS Y TABLERO — la cola de firmas, mis tareas y una tarea (etapa 1)
// ============================================================
// Tres preguntas de la oficina que hoy se contestan abriendo dos pantallas:
//
//   · estado_firmas — «¿se le mandó la carta a fulano?», «¿qué queda por
//     aprobar?». Es la pantalla /firmas (firmas.lista y firmas.ficha), con su
//     llave: '/firmas'. firmas.puede deja mirar también, por rol, al
//     superadmin y al desarrollador: por eso se le pasa el rol.
//   · mis_tareas — «¿qué tengo pendiente?», «¿qué lleva mi gente?». Es «Mi
//     tablero» (tablero.listar). El tablero no tiene llave: lo que ve cada uno
//     lo decide Organización (la lleva, la pidió, colabora, es de su equipo, lo
//     ve todo o reparte), y la herramienta hereda esa misma visibilidad, ni más
//     ni menos.
//   · ver_tarea — «¿en qué quedó la tarea 123?». Es la ficha lateral del
//     tablero (tablero.ficha), con su historia y sus comentarios.
//
// LISTA BLANCA, CAMPO A CAMPO. Lo que NO sale, y por qué:
//   · De Firmas: el `detalle` (lleva el DNI, los hechos y la sanción de una
//     carta, los días de baja o de suspensión de la carta de horas), la `nota`
//     (texto libre: motivos de descarte, errores de Mensatek con el número), el
//     email, el móvil y el DNI del firmante, y la solicitud de YouTrust (su
//     número y su enlace). Para «¿por qué no se puede aprobar?» basta decir QUÉ
//     falta, sin su valor: firmas.faltaParaAprobar, la misma regla que aprobar.
//   · Del tablero, las tarjetas SENSIBLES (bajas médicas, sanciones,
//     finiquitos, firmas, cartas de horas, altas, cierre y proforma de nómina,
//     caja, multas, tickets de baja o de cambio de cuenta) salen como en la
//     notificación al móvil (services/tablero.js, avisar): con su TIPO en vez del
//     título, que lleva el nombre de la persona y el contexto de salud o
//     disciplinario, y sin descripción, motivos, comentarios ni nombres de
//     ficheros. La pantalla sí los enseña a quien ve la tarjeta; mandarlos a un
//     proveedor de IA es otra cosa.
//   · La nota de cierre de la tarjeta de un TICKET es la resolución que se
//     escribió en la Ticketera (modules/Ticketera/tarjetas.js, alCambiar): no
//     sale, porque puede llevar salud o nómina. El ticket se mira en su bandeja,
//     con su llave.
//   · El mensaje del chat del que nace una tarea: su texto, solo si quien
//     pregunta puede abrir ese canal. La ficha del tablero lo enseña también a
//     quien no está en un privado (por diseño, para quien la lleva); a la IA no.
//   · En el texto libre que sí sale (descripciones, comentarios, motivos), los
//     DNI y NIE, las cuentas (IBAN) y los NAF se tapan, como en el aviso del chat.
//   · Ni `puede` ni nada de lo que haría falta para escribir: la etapa 1 es de
//     lectura.
//
// NADA QUE ESCRIBA NI QUE SALGA FUERA. Nada de firmas.delBot (lo usa el agente
// que manda por YouTrust: sus `pendientes` traen email y móvil sin mirar
// permisos, y `bot()` crea un usuario), ni de crear, mover, cerrar o comentar
// tarjetas, ni los GIF de KLIPY. Y el estado de Firmas es el que apunta el ERP:
// no se le pregunta a YouTrust.
//
// SEDES. Ni Firmas ni el tablero distinguen sede. Las entradas automáticas de
// Firmas nacen de flujos de Madrid (altas, bajas voluntarias, finiquitos,
// sanciones, cartas de horas), pero una preparada a mano para una ficha de
// Barcelona sale igual. El tablero va por usuario, en las dos oficinas, y sus
// plazos se cuentan con el calendario laboral de Madrid (services/tablero.js).
'use strict';

const firmas = require('../../RRHH/firmas.service');
const tablero = require('../../../services/tablero');
const { fallo, recortar, dia, normalizar } = require('./apoyo');

// Lo que cabe en una respuesta: el núcleo rechaza las de más de 40.000
// caracteres. Se deja margen, y si una lista no cabe se recorta y se dice.
const TOPE_RESPUESTA = 36000;

// ── Ayudas ──────────────────────────────────────────────────────────────────

/**
 * Un error de un servicio. Los 4xx son los que su pantalla enseña tal cual
 * («No existe ese envío», «No tienes permiso para esto»): a la IA también. Lo
 * demás (un fallo de la base) sigue su camino y el núcleo lo esconde.
 */
function deServicio(e) {
  if (e && !e.paraLaIA && Number(e.status) >= 400 && Number(e.status) < 500) return fallo(e.message);
  return e;
}

/** Quita lo vacío de un objeto: lo que no se sabe no se manda (respuestas más cortas). */
const sinVacios = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== ''));

// Lo que se tapa en el texto libre que sí sale. Las dos primeras son las del
// aviso del chat (modules/Chat/chat.service.js, vistaPrevia); además, la cuenta
// sin el «ES» delante (CCC, o 16-24 cifras seguidas) y el NAF (12 cifras).
const TAPAR = [
  /\b[XYZ]?\d{7,8}[-\s]?[A-Z]\b/gi,                       // DNI y NIE
  /\b[A-Z]{2}\d{2}(?:[\s-]?\d{4}){4,6}\b/gi,               // IBAN
  /\b\d{4}[\s-]?\d{4}[\s-]?\d{2}[\s-]?\d{10}\b/g,          // cuenta (CCC)
  /\b\d{4}(?:[\s-]?\d{4}){3,5}\b/g,                         // cuenta en grupos de 4
  /\b\d{16,24}\b/g,                                         // cuenta de corrido
  /\b\d{2}[\s/-]?\d{8}[\s/-]?\d{2}\b/g,                     // NAF
];

/** Texto libre para la IA: con lo de arriba tapado, en una línea y con tope. */
function limpiar(v, max) {
  if (v == null) return null;
  let t = String(v);
  for (const re of TAPAR) t = t.replace(re, '•••');
  t = t.replace(/\s+/g, ' ').trim();
  if (!t) return null;
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

// Un instante (TIMESTAMPTZ) en la hora de Madrid, que es la que ve la oficina
// (el servidor de Render va en UTC): AAAA-MM-DD HH:MM.
const EN_MADRID = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
function momento(v) {
  if (v == null || v === '') return null;
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  const p = Object.fromEntries(EN_MADRID.formatToParts(d).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

/**
 * Las fechas de Firmas llegan ya en hora de Madrid y como las pinta la
 * pantalla, «DD/MM/AAAA HH:MI» (firmas.repo, `fecha`). → «AAAA-MM-DD HH:MI».
 */
function deFirmas(s) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})(?: (\d{2}):(\d{2}))?$/.exec(String(s || '').trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}${m[4] ? ` ${m[4]}:${m[5]}` : ''}` : null;
}

/** Cuántos hay de cada valor, en el orden de `orden` y sin los que no hay. */
function cuantosPor(lista, clave, orden, etiqueta) {
  const n = new Map();
  lista.forEach(x => n.set(x[clave], (n.get(x[clave]) || 0) + 1));
  const claves = [...orden.filter(k => n.has(k)), ...[...n.keys()].filter(k => !orden.includes(k))];
  return claves.map(k => ({ [clave]: k, etiqueta: etiqueta(k), n: n.get(k) }));
}

/**
 * Si la respuesta no cabe, quita filas de `lista` (del final, o del principio
 * con `desdeElPrincipio`: las más antiguas) hasta que quepa. → si quitó alguna.
 */
function hastaQueQuepa(respuesta, lista, { desdeElPrincipio = false } = {}) {
  let quito = false;
  while (lista.length > 1 && JSON.stringify(respuesta).length > TOPE_RESPUESTA) {
    if (desdeElPrincipio) lista.shift(); else lista.pop();
    quito = true;
  }
  return quito;
}

// ── Firmas ──────────────────────────────────────────────────────────────────

const ESTADOS_FIRMA = Object.keys(firmas.ESTADOS);
const TIPOS_FIRMA = Object.keys(firmas.TIPOS);
// «Pendiente» = lo que aún no ha acabado: por aprobar, aprobado sin enviar,
// enviado sin firmar y lo que dio error al enviar (vuelve a Diana).
const PENDIENTES = ['borrador', 'aprobado', 'enviado', 'error'];
const MAX_ENVIOS = 50;
const AVISO_FIRMAS = 'El estado es el último apuntado en el ERP: «enviado» no se contrasta en vivo con YouTrust, '
  + 'que se pone al día a mano. Esta herramienta no da el contenido del documento ni el email, el móvil o el DNI de la persona.';

const etiquetaEstadoFirma = e => (firmas.ESTADOS[e] || {}).etiqueta || e;

/** Un envío a firma, solo con lo de la lista blanca. */
function envio(f) {
  const como = firmas.comoSe(f);
  return {
    id: Number(f.id),
    tipo: f.tipo, tipo_etiqueta: firmas.TIPOS[f.tipo] || f.tipo,
    titulo: limpiar(f.titulo, 200),
    estado: f.estado, estado_etiqueta: etiquetaEstadoFirma(f.estado),
    canal: f.canal || 'youtrust', origen: f.origen,
    persona: sinVacios({ conductor_id: Number(f.conductor_id), nombre: f.nombre, legajo: f.legajo }),
    fechas: sinVacios({ creado: deFirmas(f.creado), aprobado: deFirmas(f.aprobado), enviado: deFirmas(f.enviado), cerrado: deFirmas(f.cerrado) }),
    quien: sinVacios({
      creado_por: f.creado_por_nombre, aprobado_por: f.aprobado_por_nombre, en_nombre_de: f.en_nombre_de_nombre,
      enviado_por: f.enviado_por_nombre, cerrado_por: f.cerrado_por_nombre,
    }),
    tiene_pdf: Number(f.documentos) > 0, tiene_firmado: Number(f.firmados) > 0,
    es_plantilla: !!como.plantilla, pide_codigo_sms: !!como.sms,
    enlace: `/firmas#${f.id}`,
  };
}

/** Un envío por su id, con lo que le falta para aprobarse y cómo va su SMS. */
async function unEnvio(id, quien) {
  let f;
  try {
    f = await firmas.ficha(String(id), quien);
  } catch (e) {
    if (e && Number(e.status) === 404) throw fallo(`No hay ningún envío a firma con el id ${id}`);
    throw deServicio(e);
  }
  const salida = envio(f);
  // Solo lo que está por aprobar puede tener algo que le falte; sin los valores.
  if (f.estado === 'borrador') salida.faltan_para_aprobar = firmas.faltaParaAprobar(f, f.firmanteHoy);
  if (f.canal === 'sms' && f.sms) {
    salida.sms = sinVacios({
      estado: f.sms.estado, entregado: deFirmas(f.sms.entregado), certificado: deFirmas(f.sms.certificado),
      con_certificado: !!f.sms.con_certificado,
    });
  }
  return { envio: salida, aviso: AVISO_FIRMAS };
}

const estadoFirmas = {
  nombre: 'estado_firmas',
  titulo: 'Cola de Firmas',
  descripcion: 'Consulta la cola de Firmas del ERP: cartas y documentos que se mandan a firmar por YouTrust o por SMS '
    + 'certificado (cartas de horas, bajas voluntarias, incorporaciones, documento informativo del contrato, finiquitos, '
    + 'sanciones, suspensiones, descuentos…). Sin filtros devuelve lo PENDIENTE (borrador = «Por aprobar», aprobado sin '
    + 'enviar, enviado sin firmar y con error). Con conductor_id (el id de la ficha, de buscar_persona) o con persona (texto '
    + 'del nombre) devuelve TODOS los envíos de esa persona, acabados incluidos, salvo que se pida un estado. Con id, ese '
    + 'envío y qué le falta para poder aprobarse (PDF, DNI, email o móvil: dice qué falta, no su valor). Trae un resumen '
    + 'por estado de todo lo filtrado aunque la lista se corte. No da el contenido del documento, ni el email, el móvil o '
    + 'el DNI de la persona, ni los motivos o notas; no consulta YouTrust: el estado es el último apuntado en el ERP. No '
    + 'aprueba, no envía ni cambia nada. No distingue sede (en la práctica todo es de Madrid). Fechas en AAAA-MM-DD HH:MM, '
    + 'hora de Madrid.',
  ruta: ['GET', '/firmas/api/lista'],
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      id: { type: 'integer', minimum: 1, maximum: 2147483647, description: 'Un envío concreto (el número de /firmas#id). Con él se ignoran los demás filtros.' },
      conductor_id: { type: 'integer', minimum: 1, maximum: 2147483647, description: 'El id de la ficha de la persona (el que da buscar_persona).' },
      persona: { type: 'string', minLength: 2, maxLength: 80, description: 'Parte del nombre o los apellidos, sin importar tildes ni mayúsculas. Si casa con varias personas, se dicen cuáles.' },
      estado: {
        type: 'array', minItems: 1, maxItems: ESTADOS_FIRMA.length, items: { type: 'string', enum: ESTADOS_FIRMA },
        description: 'Solo estos estados. borrador = «Por aprobar»; aprobado = «Aprobado, por enviar»; enviado = «Enviado, sin firmar»; '
          + 'firmado; notificado = salió por SMS certificado y se certificó la entrega; rechazado = «No lo firmó»; caducado; descartado; error = «Error al enviar».',
      },
      tipo: { type: 'string', enum: TIPOS_FIRMA, description: 'Qué documento: comunicacion es la carta de horas (ausencias) de cada semana.' },
      desde: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Solo los creados ese día o después (AAAA-MM-DD).' },
      limite: { type: 'integer', minimum: 1, maximum: MAX_ENVIOS, default: 20, description: `Cuántos envíos devolver, como mucho ${MAX_ENVIOS} (los más recientes primero).` },
    },
    additionalProperties: false,
  },
  async ejecutar(args, quien) {
    const q = { usuarioId: quien.usuarioId, rol: quien.rol };
    if (args.id != null) return unEnvio(args.id, q);

    const pedidos = Array.isArray(args.estado) && args.estado.length ? args.estado : null;
    const raro = (pedidos || []).find(e => !ESTADOS_FIRMA.includes(e));
    if (raro) throw fallo(`El estado «${raro}» no existe. Los que hay: ${ESTADOS_FIRMA.join(', ')}`);
    if (args.tipo && !TIPOS_FIRMA.includes(args.tipo)) throw fallo(`El tipo «${args.tipo}» no existe. Los que hay: ${TIPOS_FIRMA.join(', ')}`);
    const desde = args.desde ? dia(args.desde, 'desde') : null;
    const porPersona = args.conductor_id != null || !!args.persona;
    const estados = pedidos || (porPersona ? ESTADOS_FIRMA : PENDIENTES);
    const limite = Math.min(Math.max(Number(args.limite) || 20, 1), MAX_ENVIOS);

    let r;
    try { r = await firmas.lista(q); } catch (e) { throw deServicio(e); }
    if (r.sinTabla) {
      return { resumen: { total: 0, por_estado: [] }, envios: [], total: 0, recortada: false,
        nota: 'La cola de Firmas todavía no existe en esta base (falta su migración).' };
    }

    // Lo mismo que filtra la pantalla, en memoria: firmas.lista trae la cola entera.
    const trozos = args.persona ? normalizar(String(args.persona).replace(/,/g, ' ')).split(' ').filter(Boolean) : null;
    const filas = r.filas.filter(f => {
      if (!estados.includes(f.estado)) return false;
      if (args.conductor_id != null && Number(f.conductor_id) !== Number(args.conductor_id)) return false;
      if (trozos) {
        const n = normalizar(String(f.nombre || '').replace(/,/g, ' '));
        if (!trozos.every(t => n.includes(t))) return false;
      }
      if (args.tipo && f.tipo !== args.tipo) return false;
      if (desde && (deFirmas(f.creado) || '').slice(0, 10) < desde) return false;
      return true;
    });

    const corte = recortar(filas, limite);
    const respuesta = {
      filtro: sinVacios({ estados, conductor_id: args.conductor_id, persona: args.persona, tipo: args.tipo, desde }),
      resumen: { total: filas.length, por_estado: cuantosPor(filas, 'estado', ESTADOS_FIRMA, etiquetaEstadoFirma) },
      envios: corte.filas.map(envio),
      total: corte.total,
      recortada: corte.recortada,
      aviso: AVISO_FIRMAS,
    };
    // Un nombre que casa con varias personas: se dicen, para que se pregunte cuál.
    if (trozos) {
      const personas = new Map();
      filas.forEach(f => {
        const p = personas.get(f.conductor_id) || { conductor_id: Number(f.conductor_id), nombre: f.nombre, envios: 0 };
        p.envios++;
        personas.set(f.conductor_id, p);
      });
      if (personas.size > 1) respuesta.personas_que_casan = [...personas.values()].slice(0, 20);
    }
    if (!filas.length) respuesta.nota = porPersona ? 'No hay envíos a firma de esa persona con esos filtros.' : 'No hay nada con esos filtros en Firmas.';
    if (hastaQueQuepa(respuesta, respuesta.envios)) respuesta.recortada = true;
    return respuesta;
  },
};

// ── El tablero ──────────────────────────────────────────────────────────────

const ESTADOS_TAREA = Object.keys(tablero.ETIQUETA_ESTADO);
const GRUPOS_TAREA = [...tablero.GRUPOS.map(g => g.id), 'otras'];
const ETIQUETA_GRUPO = Object.fromEntries([...tablero.GRUPOS.map(g => [g.id, g.etiqueta]), ['otras', 'Otras']]);
const VISTAS = ['mias', 'equipo', 'pendientes', 'persona'];
const MAX_TARJETAS = 40;
// Las tarjetas cuya nota de cierre (y el motivo del evento «cerrada») es texto
// de la Ticketera: la resolución del ticket.
const CIERRE_DE_LA_TICKETERA = new Set(['ticket']);
const AVISO_TABLERO = 'Las tarjetas con datos sensibles (bajas médicas, sanciones, finiquitos, firmas, nómina, caja, multas, altas…) '
  + 'salen con su tipo en vez del título y sin textos: se abren en el ERP con su enlace. Los plazos van en días hábiles '
  + 'con el calendario laboral de Madrid.';

const esVencida = t => !!(t.plazo && t.plazo.semaforo === 'rojo');

/** Qué tiene que ver con la tarjeta quien pregunta. */
function papelDe(t, yo) {
  if (t.responsable && Number(t.responsable.id) === yo) return 'la llevo';
  if (t.creadaPor && Number(t.creadaPor.id) === yo) return 'la pedí';
  if ((t.colaboradores || []).map(Number).includes(yo)) return 'colaboro';
  if (t.estado === 'por_asignar') return 'por repartir';
  if (t.estado === 'por_aprobar') return 'por aprobar';
  return 'de mi equipo';
}

const persona = p => (p && p.id ? sinVacios({ id: Number(p.id), nombre: p.nombre }) : null);

/**
 * Una tarjeta (la `publica` de services/tablero.js), solo con lo de la lista
 * blanca y con las sensibles recortadas. `largo`: el tope de la descripción.
 */
function tarjeta(t, yo, { largo = 240 } = {}) {
  const s = !!t.sensible;
  const plazo = t.plazo && t.plazo.venceEl ? sinVacios({
    vence_el: t.plazo.venceEl, dias_habiles: t.plazo.dias, semaforo: t.plazo.semaforo, quedan_dias_habiles: t.plazo.quedan,
  }) : null;
  return sinVacios({
    id: Number(t.id),
    titulo: s ? t.tipoEtiqueta : limpiar(t.titulo, 200),
    tipo: t.tipoEtiqueta, grupo: t.grupoEtiqueta,
    estado: t.estado, estado_etiqueta: t.estadoEtiqueta,
    sensible: s,
    mi_papel: papelDe(t, yo),
    responsable: persona(t.responsable),
    pedida_por: persona(t.creadaPor),
    plazo, vencida: esVencida(t),
    descripcion: s ? null : limpiar(t.descripcion, largo),
    bloqueo_motivo: s ? null : limpiar(t.bloqueoMotivo, 300),
    cierre_nota: s || CIERRE_DE_LA_TICKETERA.has(t.tipo) ? null : limpiar(t.cierreNota, 300),
    comentarios: Number(t.comentarios) || 0,
    se_cierra_en_su_origen: !!t.seCierraEnSuOrigen,
    abrir: t.abrir,
    enlace: `/tablero?tarjeta=${t.id}`,
    enlace_origen: t.enlace,
    creada: momento(t.creadaAt), actualizada: momento(t.actualizadaAt), cerrada: momento(t.cerradaAt),
  });
}

const misTareas = {
  nombre: 'mis_tareas',
  titulo: 'Mis tareas del tablero',
  descripcion: 'Devuelve las tareas del tablero del ERP de quien pregunta, igual que su pantalla «Mi tablero»: las que lleva, '
    + 'las que pidió y donde colabora (vista mias, la de por defecto), con su estado, su plazo en días hábiles y si están '
    + 'vencidas. Si Organización le da equipo, vista equipo = lo que lleva su gente (todo, si lo ve todo o reparte) y vista '
    + 'persona = lo que LLEVA una persona de su equipo, con persona_id = su id de USUARIO de oficina (no el de un conductor: '
    + 'sale en responsable.id de la vista equipo). Vista pendientes = lo que está por asignar o por aprobar, solo para quien '
    + 'reparte o aprueba. Por defecto solo las abiertas; las acabadas, con cerradas_ultimos_dias o pidiendo su estado. Trae '
    + 'un resumen (abiertas, vencidas, por estado y por grupo) de todo lo filtrado aunque la lista se corte. Las tarjetas '
    + 'con datos sensibles (bajas médicas, sanciones, finiquitos, firmas, nómina, caja, multas, altas…) salen sin título ni '
    + 'textos: solo su tipo, su plazo y el enlace para abrirlas en el ERP. Para los comentarios y la historia de una, '
    + 'ver_tarea. No crea, mueve, cierra ni comenta tareas. Vale para Madrid y Barcelona (va por usuario); los plazos se '
    + 'cuentan con el calendario de Madrid. Fechas en AAAA-MM-DD (instantes con hora de Madrid).',
  ruta: ['GET', '/tablero/api/tarjetas'],
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      vista: { type: 'string', enum: VISTAS, default: 'mias', description: 'mias (Mi tablero), equipo, pendientes (por repartir o por aprobar) o persona.' },
      persona_id: { type: 'integer', minimum: 1, maximum: 2147483647, description: 'Con vista persona: el id de USUARIO de esa persona de tu equipo.' },
      solo_las_que_llevo: { type: 'boolean', default: false, description: 'Solo las que lleva quien pregunta (fuera las que pidió o donde colabora).' },
      estado: {
        type: 'array', minItems: 1, maxItems: ESTADOS_TAREA.length, items: { type: 'string', enum: ESTADOS_TAREA },
        description: 'Solo estos estados. Por defecto, las abiertas (por_aprobar, por_asignar, por_hacer, en_curso, bloqueada).',
      },
      solo_vencidas: { type: 'boolean', default: false, description: 'Solo las que ya pasaron su último día hábil.' },
      vence_hasta: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Solo las que vencen ese día o antes (AAAA-MM-DD).' },
      grupo: { type: 'string', enum: GRUPOS_TAREA, description: 'Como las pestañas de la pantalla: altas, bajas (médicas), ausencias, nomina, firmas, sanciones, multas, caja, salidas (y finiquitos), comunicados, j, tickets (y mensajes) u otras.' },
      cerradas_ultimos_dias: { type: 'integer', minimum: 0, maximum: 90, description: 'Incluir también las acabadas en esos últimos días (0 = ninguna, lo de por defecto).' },
      limite: { type: 'integer', minimum: 1, maximum: MAX_TARJETAS, default: 25, description: `Cuántas tarjetas devolver, como mucho ${MAX_TARJETAS} (las que vencen antes, primero).` },
    },
    additionalProperties: false,
  },
  async ejecutar(args, quien) {
    const yo = Number(quien.usuarioId);
    const vista = args.vista || 'mias';
    if (!VISTAS.includes(vista)) throw fallo(`La vista «${vista}» no existe: ${VISTAS.join(', ')}`);
    if (vista === 'persona' && args.persona_id == null) {
      throw fallo('Con la vista «persona» hace falta persona_id: el id de USUARIO de esa persona (sale en responsable.id de la vista «equipo»).');
    }
    const estados = Array.isArray(args.estado) && args.estado.length ? args.estado : null;
    const raro = (estados || []).find(e => !ESTADOS_TAREA.includes(e));
    if (raro) throw fallo(`El estado «${raro}» no existe. Los que hay: ${ESTADOS_TAREA.join(', ')}`);
    if (args.grupo && !GRUPOS_TAREA.includes(args.grupo)) throw fallo(`El grupo «${args.grupo}» no existe. Los que hay: ${GRUPOS_TAREA.join(', ')}`);
    const venceHasta = args.vence_hasta ? dia(args.vence_hasta, 'vence_hasta') : null;
    // Las acabadas: las de esos días; si se pide un estado final sin decir cuántos, los 14 de la pantalla.
    const cerradas = args.cerradas_ultimos_dias != null ? Number(args.cerradas_ultimos_dias)
      : (estados && estados.some(e => tablero.FINALES.includes(e)) ? 14 : 0);
    const limite = Math.min(Math.max(Number(args.limite) || 25, 1), MAX_TARJETAS);

    let lista;
    let yoEn;
    try {
      // listar convierte 0 en 14 (`|| 14`): sin acabadas se piden las de 1 día y se quitan aquí.
      lista = await tablero.listar(yo, { vista, acabadasDias: cerradas || 1, persona: args.persona_id });
      yoEn = await tablero.quienSoy(yo);
    } catch (e) {
      if (e && Number(e.status) === 404 && vista === 'persona') {
        throw fallo(`No puedes ver el tablero del usuario ${args.persona_id}: solo el tuyo, el de la gente de tu equipo o, si lo ves todo, el de cualquiera.`);
      }
      throw deServicio(e);
    }

    const filas = lista.filter(t => {
      if (estados) { if (!estados.includes(t.estado)) return false; }
      else if (tablero.FINALES.includes(t.estado) && !cerradas) return false;
      if (args.solo_las_que_llevo && !(t.responsable && Number(t.responsable.id) === yo)) return false;
      if (args.solo_vencidas && !esVencida(t)) return false;
      if (venceHasta && !(t.plazo && t.plazo.venceEl && t.plazo.venceEl <= venceHasta)) return false;
      if (args.grupo && t.grupo !== args.grupo) return false;
      return true;
    });

    const corte = recortar(filas, limite);
    const respuesta = {
      vista,
      yo: { aprueba: !!yoEn.aprueba, reparte: !!yoEn.asigna, ve_todo: !!yoEn.todos, personas_de_mi_equipo: Number(yoEn.equipo) || 0 },
      resumen: {
        total: filas.length,
        abiertas: filas.filter(t => !tablero.FINALES.includes(t.estado)).length,
        vencidas: filas.filter(esVencida).length,
        por_estado: cuantosPor(filas, 'estado', ESTADOS_TAREA, e => tablero.ETIQUETA_ESTADO[e] || e),
        por_grupo: cuantosPor(filas, 'grupo', GRUPOS_TAREA, g => ETIQUETA_GRUPO[g] || g),
      },
      tarjetas: corte.filas.map(t => tarjeta(t, yo)),
      total: corte.total,
      recortada: corte.recortada,
      aviso: AVISO_TABLERO,
    };
    if (vista === 'pendientes' && !yoEn.asigna && !yoEn.aprueba) {
      respuesta.nota = 'Quien pregunta no reparte ni aprueba tareas: la vista «pendientes» no tiene nada para él.';
    } else if (vista === 'equipo' && !yoEn.todos && !yoEn.equipo) {
      respuesta.nota = 'Organización no le da equipo a quien pregunta: en la vista «equipo» no hay nadie.';
    }
    if (hastaQueQuepa(respuesta, respuesta.tarjetas)) respuesta.recortada = true;
    return respuesta;
  },
};

// Lo que se cuenta de cada evento de la historia (sus `datos`), y nada más: el
// motivo de demora es texto libre y el id del origen no le sirve a nadie.
const DATOS_DE_EVENTO = ['responsable', 'de', 'a', 'persona', 'antes', 'plazoDias', 'venceEl', 'tarde', 'porSuOrigen'];
function detalleDe(datos) {
  if (!datos || typeof datos !== 'object') return null;
  const d = {};
  for (const k of DATOS_DE_EVENTO) {
    const v = datos[k];
    if (v == null || v === '') continue;
    d[k] = typeof v === 'string' ? limpiar(v, 120) : (typeof v === 'number' || typeof v === 'boolean' ? v : null);
    if (d[k] == null) delete d[k];
  }
  return Object.keys(d).length ? d : null;
}

/** Los `n` últimos de una lista, diciendo cuántos había. */
const ultimos = (lista, n) => ({ total: lista.length, recortada: lista.length > n, lista: lista.slice(-n) });
const vivos = adjuntos => (adjuntos || []).filter(a => a && !a.anulado);

const verTarea = {
  nombre: 'ver_tarea',
  titulo: 'Ver una tarea del tablero',
  descripcion: 'Abre una tarea concreta del tablero del ERP por su id (el de mis_tareas o el del enlace /tablero?tarjeta=ID): '
    + 'estado, plazo, quién la lleva y quién la pidió, su historia (creada, asignada, movida, bloqueada, cerrada…, con quién '
    + 'y cuándo), sus comentarios y sus ficheros; si nació de un mensaje del chat, también ese mensaje (el texto solo si '
    + 'quien pregunta puede abrir ese canal). Solo abre las tareas que quien pregunta puede ver en su tablero; si no, dice '
    + 'que no existe o no se puede ver, sin distinguir. En las tareas con datos sensibles (bajas médicas, sanciones, '
    + 'finiquitos, firmas, nómina…) no da el título, la descripción, los comentarios, los motivos ni los nombres de los '
    + 'ficheros: solo el tipo, las fechas y quién hizo cada cosa. De la historia y los comentarios da los más recientes. '
    + 'No cambia nada. Fechas en AAAA-MM-DD HH:MM, hora de Madrid.',
  ruta: ['GET', '/tablero/api/tarjetas/:id'],
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      id: { type: 'integer', minimum: 1, maximum: 2147483647, description: 'El id de la tarea.' },
    },
    required: ['id'],
    additionalProperties: false,
  },
  async ejecutar({ id }, quien) {
    const yo = Number(quien.usuarioId);
    let t;
    try {
      t = await tablero.ficha(yo, id);
    } catch (e) {
      // El mismo texto exista o no: que no se sepa que hay una tarjeta que no se ve.
      if (e && Number(e.status) === 404) throw fallo(`La tarea ${id} no existe o no es de las que puedes ver en tu tablero.`);
      throw deServicio(e);
    }
    const s = !!t.sensible;
    const deTicketera = CIERRE_DE_LA_TICKETERA.has(t.tipo);

    const historia = (t.historia || []).map(e => sinVacios({
      que: e.tipo, quien: e.autor || 'el ERP (automático)', cuando: momento(e.en),
      detalle: s ? null : detalleDe(e.datos),
      motivo: s || (deTicketera && e.tipo === 'cerrada') ? null : limpiar(e.motivo, 300),
    }));
    const comentarios = (t.comentariosLista || []).map(c => sinVacios({
      quien: c.autor, cuando: momento(c.en),
      texto: s ? null : limpiar(c.texto, 800),
      ficheros: vivos(c.adjuntos).length || null,
    }));
    const ficheros = vivos(t.adjuntos);

    const respuesta = {
      tarjeta: tarjeta(t, yo, { largo: 1500 }),
      historia: ultimos(historia, 40),
      comentarios: ultimos(comentarios, 20),
      ficheros: sinVacios({
        total: ficheros.length,
        lista: s || !ficheros.length ? null : ficheros.slice(0, 20).map(a => sinVacios({ nombre: limpiar(a.nombre, 120), clase: a.clase })),
      }),
    };
    // El mensaje del chat del que nació (lo da su `verOrigen`; en las sensibles no llega).
    const o = t.origen;
    if (o && o.tipo === 'mensaje') {
      respuesta.origen = sinVacios({
        que: 'Un mensaje del chat', donde: o.donde, autor: o.autor, cuando: momento(o.creadoAt),
        privado: !!o.privado, anulado: !!o.anulado, con_ficheros: !!o.conFicheros,
        texto: o.puedeAbrir && !o.anulado ? limpiar(o.texto, 1500) : null,
        nota: o.puedeAbrir ? null : 'Es de un canal privado o un mensaje directo en el que no está quien pregunta: el texto no se da aquí.',
      });
    }
    if (s) respuesta.aviso = 'Es una tarjeta con datos sensibles: sin título, textos ni nombres de ficheros. Se abre en el ERP con su enlace.';
    else if (deTicketera) respuesta.aviso = 'La resolución del ticket no se da aquí: se mira en su bandeja de la Ticketera.';
    // Si no cabe, fuera primero los comentarios más antiguos y después la historia más antigua.
    if (hastaQueQuepa(respuesta, respuesta.comentarios.lista, { desdeElPrincipio: true })) respuesta.comentarios.recortada = true;
    if (hastaQueQuepa(respuesta, respuesta.historia.lista, { desdeElPrincipio: true })) respuesta.historia.recortada = true;
    return respuesta;
  },
};

module.exports = [estadoFirmas, misTareas, verTarea];
