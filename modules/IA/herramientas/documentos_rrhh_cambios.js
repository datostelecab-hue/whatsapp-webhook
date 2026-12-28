// ============================================================
// LA IA · RR. HH. DOCUMENTAL — firmas, SMS certificado, comunicados, sanciones,
// finiquitos, descuentos y la Ticketera de RR. HH. (etapa 2: la IA hace cambios)
// ============================================================
// Camilo, 14/12/2026: «que permita todas esas cosas si el usuario tiene los
// permisos, pero siempre preguntando antes de hacerlo». Esto es lo que la
// oficina de RR. HH. hace cada día en estas pantallas, para pedírselo a la IA:
//
//   /firmas      aprobar_firmas · descartar_firma · devolver_firma_a_borrador ·
//                preparar_envio_firma · cerrar_firma · personalizar_carta_horas ·
//                (leer) ver_carta_horas
//   /sms         preparar_sms_certificado · preparar_sms_desde ·
//                mandar_sms_certificado · anular_sms_certificado · (leer) ver_sms_certificados
//   /comunicados preparar_comunicado · pedir_aprobacion_comunicado ·
//                aprobar_comunicado · devolver_comunicado · anular_comunicado ·
//                (leer) ver_comunicados
//   /disciplina  abrir_sancion · abrir_propuesta_sancion · aprobar_sancion ·
//                descartar_sancion · mandar_carta_sancion · (leer) ver_sanciones,
//                catalogo_faltas
//   /finiquitos  recalcular_finiquito · revisar_finiquito · aprobar_finiquito ·
//                devolver_finiquito · anular_finiquito · (leer) ver_finiquitos
//   /descuentos  proponer_descuento · aprobar_descuento · aplazar_descuento ·
//                anular_descuento · cerrar_mes_descuentos · (leer) ver_descuentos
//   /ticketera   cambiar_estado_ticket · apuntar_en_ticket · hacerse_cargo_ticket ·
//                (leer) tickets_rrhh
//
// CÓMO ESCRIBE (ver apoyo.js y la especificación de la etapa 2). Cada cambio va
// en dos pasos: `preparar` corre en solo lectura y comprueba TODO lo que miran
// el controlador y el servicio de su pantalla, con las funciones `comprobar…`
// de cada servicio (las mismas reglas y los mismos mensajes, sin escribir); y
// `ejecutar`, cuando la persona lo ha confirmado, llama a la MISMA función de
// servicio que la pantalla, con su `quien` (la firma del libro es la suya).
//
// LAS LLAVES. La `ruta` es la petición POST de su pantalla, pero en estos
// módulos esa ruta solo pide la llave de mirar ('/firmas', '/sms'…): la de
// hacer cada cosa ('/comunicados/aprobar', '/sms/enviar'…) la exige el
// servicio. Por eso cada herramienta lleva `puedeUsar` con esa llave: a quien
// no la tiene ni se le ofrece. Y como varios servicios NO la dan por el rol
// (Firmas, Sanciones, Finiquitos y Descuentos solo dejan MIRAR al superadmin y al
// desarrollador), `preparar` pregunta además al servicio, que dice lo de su
// pantalla («Aprobar envíos a firma es de quien tiene la llave…»).
//
// LO QUE SALE FUERA DEL ERP, y el resumen lo dice siempre:
//   · mandar un SMS certificado (y aprobar un envío de Firmas por SMS): sale por
//     Mensatek al móvil de cada persona y gasta créditos;
//   · aprobar un comunicado: sale en el portal y les llega un correo a todos;
//   · aprobar un finiquito: el PDF y el Excel, por correo a la gestoría o a la ETT.
//   Lo de YouTrust NO lo hace la IA de la oficina: aprobar deja el envío «por
//   enviar» y lo manda después el agente (scripts/firmas/bot.js), como siempre.
//
// LOS DATOS QUE NO SALEN (las mismas reglas que la etapa 1). Ni el contenido de
// los documentos, ni el `detalle` de una carta, ni los hechos de una sanción, ni
// el texto que escribió el conductor en un ticket ni su resolución, ni los
// importes de un finiquito, ni el email, el móvil o el DNI de nadie: solo si lo
// tiene (para decir «3 sin móvil»). Los tickets de baja médica y de nómina, solo
// a quien tiene su llave ('/ticketera/salud', '/ticketera/nomina'), como en su
// bandeja. Los importes de los DESCUENTOS sí salen: son lo que se aprueba.
//
// LOS FICHEROS (un PDF para firmar o para el SMS, las pruebas de una sanción o
// de un descuento) llegan con `fichero_id`, de una subida (pedir_enlace_subida,
// modules/IA/ficheros.service): `preparar` lo mira con `ver` y `ejecutar` lo
// toma con `tomar` y lo sube con la MISMA función que la pantalla (el almacén
// de adjuntos, con el permiso de adjuntar de su dueño). Si la subida falla
// después de crear el envío, el envío queda hecho y se dice qué falta.
//
// SEDES. Todo esto es de Madrid (las cartas, los SMS, los finiquitos y los
// descuentos salen de flujos de Madrid). Una ficha de Barcelona elegida a mano
// sale igual, como en la pantalla.
'use strict';

const firmas = require('../../RRHH/firmas.service');
const sms = require('../../RRHH/sms.service');
const comunicados = require('../../RRHH/comunicados.service');
const sanciones = require('../../RRHH/sanciones.service');
const finiquitos = require('../../RRHH/finiquitos.service');
const descuentos = require('../../RRHH/descuentos.service');
const ticketera = require('../../Ticketera/ticketera.service');
const { fallo, recortar } = require('./apoyo');

// ── Ayudas ──────────────────────────────────────────────────────────────────

const AL_CONFIRMAR = 'Prepara el cambio: no se hace hasta que la persona lo confirma.';
const MAX_RESUMEN = 300;
const TOPE_RESPUESTA = 36000;   // el núcleo rechaza más de 40.000 caracteres

/** El `quien` que piden los servicios de RR. HH. (el de sus controladores). */
const enPantalla = q => ({ usuarioId: q.usuarioId, rol: q.rol });
/** El de la Ticketera, que además apunta el nombre en la historia del ticket. */
const enTicketera = q => ({ usuarioId: q.usuarioId, nombre: q.nombre || '', rol: q.rol });

/**
 * Un error de un servicio. Los 4xx son los que su pantalla enseña tal cual
 * («Solo se aprueba el que está por aprobar», «No tienes permiso para esto»): a
 * la IA también. Lo demás (un fallo de la base) sigue su camino y el núcleo lo
 * esconde.
 */
function deServicio(e) {
  if (e && !e.paraLaIA && Number(e.status) >= 400 && Number(e.status) < 500) return fallo(e.message);
  return e;
}
async function servicio(fn) {
  try { return await fn(); } catch (e) { throw deServicio(e); }
}

/**
 * La Ticketera lanza sus «no» como Error a secas, sin estado ('No existe ese
 * ticket', 'Las vacaciones solo las aprueba…'). Un error de la base lleva
 * siempre su código de PostgreSQL: ese no se enseña.
 */
async function deTicketera(fn) {
  try { return await fn(); } catch (e) {
    if (e && !e.paraLaIA && !e.code && !e.status && e.message) throw fallo(e.message);
    throw deServicio(e);
  }
}

/** Texto en una línea y con tope. */
function corto(v, max) {
  const t = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/** El resumen cabe en 300 caracteres: se acorta lo del medio (títulos, nombres), nunca lo que pasará. */
function encajar(antes, medio, despues = '') {
  const m = String(medio == null ? '' : medio);
  // Los espacios de los bordes del medio son parte de la frase: se respetan.
  const [, izq, dcha] = /^(\s*)[\s\S]*?(\s*)$/.exec(m);
  const sitio = MAX_RESUMEN - antes.length - despues.length - izq.length - dcha.length;
  const texto = corto(m, Math.max(12, sitio));
  return `${antes}${texto ? `${izq ? ' ' : ''}${texto}${dcha ? ' ' : ''}` : ''}${despues}`.slice(0, MAX_RESUMEN);
}

/** 'AAAA-MM-DD' → 'dd/mm/aaaa' (lo que lee la persona). */
const dmy = iso => (/^\d{4}-\d{2}-\d{2}/.test(String(iso || '')) ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');

/** «DD/MM/AAAA HH:MI» (como lo dan los repos de RR. HH.) → «AAAA-MM-DD HH:MI», que la IA no confunde. */
function iso(s) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})(?: (\d{2}):(\d{2}))?$/.exec(String(s || '').trim());
  if (m) return `${m[3]}-${m[2]}-${m[1]}${m[4] ? ` ${m[4]}:${m[5]}` : ''}`;
  return /^\d{4}-\d{2}-\d{2}/.test(String(s || '')) ? String(s) : null;
}

const euros = n => `${(Number(n) || 0).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
/** «Pérez, Juan (ficha 57)» */
const conFicha = (nombre, id) => `${corto(nombre, 60)} (ficha ${id})`;

/** Quita lo vacío de un objeto: lo que no se sabe no se manda. */
const sinVacios = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== ''));

// Lo que se tapa en el poco texto libre que sí sale (motivos de un descuento,
// el texto de un comunicado o de un SMS): DNI y NIE, cuentas y NAF, como en la
// etapa 1 (herramientas/firmas_tablero.js).
const TAPAR = [
  /\b[XYZ]?\d{7,8}[-\s]?[A-Z]\b/gi,
  /\b[A-Z]{2}\d{2}(?:[\s-]?\d{4}){4,6}\b/gi,
  /\b\d{4}[\s-]?\d{4}[\s-]?\d{2}[\s-]?\d{10}\b/g,
  /\b\d{4}(?:[\s-]?\d{4}){3,5}\b/g,
  /\b\d{16,24}\b/g,
  /\b\d{2}[\s/-]?\d{8}[\s/-]?\d{2}\b/g,
];
function limpio(v, max) {
  if (v == null) return null;
  let t = String(v);
  for (const re of TAPAR) t = t.replace(re, '•••');
  t = t.replace(/[ \t]+/g, ' ').trim();
  if (!t) return null;
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/** Si la respuesta no cabe, quita filas del final de `lista` hasta que quepa. → si quitó alguna. */
function hastaQueQuepa(respuesta, lista) {
  let quito = false;
  while (lista.length > 1 && JSON.stringify(respuesta).length > TOPE_RESPUESTA) { lista.pop(); quito = true; }
  return quito;
}

/** Una lista de estados pedida, o la de por defecto, validada contra las que hay. */
function estadosPedidos(pedidos, todos, porDefecto) {
  if (!pedidos || !pedidos.length) return porDefecto;
  const malos = pedidos.filter(e => !todos.includes(e));
  if (malos.length) throw fallo(`Estado desconocido: ${malos.join(', ')} (valen: ${todos.join(', ')})`);
  return pedidos;
}

// ── Los ficheros subidos (modules/IA/ficheros.service) ──────────────────────
// Pedido al usarlo: así esta familia carga aunque las subidas no estén.
function ficheros() {
  try { return require('../ficheros.service'); } catch (e) {
    if (e && e.code === 'MODULE_NOT_FOUND') throw fallo('Subir ficheros a la IA aún no está disponible en este ERP: adjúntalo en su pantalla.');
    throw e;
  }
}
const ES_PDF = f => /pdf/i.test(String(f && f.mime));

/** Para `preparar`: el fichero, subido y sin usar (y PDF si se pide). → { id, nombre, mime } */
async function verFichero(ficheroId, quien, { soloPdf = false } = {}) {
  const f = await servicio(() => ficheros().ver(ficheroId, quien));
  if (soloPdf && !ES_PDF(f)) throw fallo(`«${f.nombre}» no es un PDF: aquí solo vale un PDF.`);
  return { id: Number(f.id), nombre: f.nombre, mime: f.mime };
}

/**
 * Para `ejecutar`: toma el fichero y lo sube con la función de la pantalla
 * (`subir(contenido)`). No lanza: lo que ya se hizo antes (crear el envío) está
 * hecho, y lo que falte se dice. → null si fue bien, o el aviso.
 */
async function subirFichero(ficheroId, quien, subir) {
  try {
    const f = await ficheros().tomar(ficheroId, quien, quien.propuestaId);
    await subir({ nombre: f.nombre, mime: f.mime, contenido: f.contenido });
    return null;
  } catch (e) {
    const x = deServicio(e);
    if (!x.paraLaIA) console.error(`❌ [IA] No se pudo adjuntar el fichero ${ficheroId}:`, e && e.message);
    return `El fichero ${ficheroId} no se pudo adjuntar${x.paraLaIA ? `: ${x.message}` : ''}. Súbelo en su pantalla.`;
  }
}

// ════════════════════════════════════════════════════════════════════════════
// FIRMAS (/firmas)
// ════════════════════════════════════════════════════════════════════════════
// Diana prepara, aprueba y descarta (llave «Firmas · aprobar»); lo aprobado
// para YouTrust lo manda después el agente. Por SMS certificado sale al
// aprobar, y para eso hace falta además «SMS certificado · enviar».

const LLAVE_FIRMAS = '/firmas/aprobar';
const envioLegible = f => `«${corto(f.titulo, 70)}» (envío ${f.id} · ${corto(f.nombre, 40)})`;

const herramientas = [];

herramientas.push({
  nombre: 'aprobar_firmas',
  titulo: 'Aprobar envíos a firma',
  descripcion: 'Aprueba uno o varios envíos de la cola de Firmas que están «Por aprobar» (lo de «Aprobar» y «Aprobar marcadas» de /firmas). '
    + 'Con canal «youtrust» (lo normal) quedan «Aprobado, por enviar» en nombre de la persona y los manda después el agente por YouTrust '
    + '(firma con código por SMS): aquí no sale nada. Con canal «sms» salen YA como SMS certificado de Mensatek al móvil de su ficha, con '
    + 'su PDF (las cartas de plantilla de YouTrust no pueden ir por SMS), y gastan créditos. Comprueba lo mismo que la pantalla: el PDF '
    + '(si no es una plantilla), el email, el móvil y, en las cartas que lo llevan, el DNI de la ficha; los que no pueden se dicen y se '
    + 'quedan como están. Los ids salen de estado_firmas. No descarta, no personaliza la carta de horas ni manda nada por YouTrust. '
    + AL_CONFIRMAR,
  ruta: ['POST', '/firmas/api/aprobar-varias'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_FIRMAS, 'POST'),
  entrada: {
    type: 'object',
    properties: {
      ids: { type: 'array', items: { type: 'integer', minimum: 1 }, minItems: 1, maxItems: 50, uniqueItems: true,
        description: 'Los envíos a aprobar (su id de estado_firmas).' },
      canal: { type: 'string', enum: ['youtrust', 'sms'], default: 'youtrust',
        description: '«youtrust»: a firma (lo manda después el agente). «sms»: sale ya por SMS certificado, sin firma (Mensatek certifica la entrega).' },
      nota: { type: 'string', maxLength: 500, description: 'Solo con un envío: una nota que queda en él.' },
    },
    required: ['ids'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const canal = args.canal || 'youtrust';
    const ids = [...new Set(args.ids.map(Number))];
    const nota = corto(args.nota, 500);
    if (nota && ids.length > 1) throw fallo('La nota va con un solo envío: apruébalo aparte con su nota.');
    const q = enPantalla(quien);
    const valen = [], noValen = [];
    for (const id of ids) {
      try {
        const { envio, pdf } = await firmas.comprobarAprobar(String(id), { canal }, q);
        valen.push(sinVacios({ id, titulo: corto(envio.titulo, 120), persona: envio.nombre, pdf }));
      } catch (e) {
        const x = deServicio(e);
        // Sin la llave no es cosa de un envío: es de quien pide. Y lo que no es de negocio, tampoco.
        if (!x.paraLaIA || Number(e.status) === 403) throw x;
        noValen.push({ id, motivo: Number(e.status) === 404 ? 'No existe ese envío' : x.message });
      }
    }
    if (!valen.length) throw fallo(`No se puede aprobar ninguno: ${noValen.slice(0, 5).map(x => `${x.id}: ${x.motivo}`).join('; ')}`);
    const cuantos = valen.length === 1 ? `«${corto(valen[0].titulo, 90)}» (envío ${valen[0].id})` : `${valen.length} envíos: `;
    const lista = valen.length === 1 ? '' : valen.map(v => corto(v.persona, 30)).join(', ');
    const fuera = noValen.length ? ` (${noValen.length} no se pueden y se quedan como están)` : '';
    const resumen = canal === 'sms'
      ? encajar(`Aprobar y mandar YA por SMS certificado ${cuantos}`, lista,
        `${fuera}: ${valen.length === 1 ? 'sale' : 'salen'} por Mensatek al móvil de su ficha con su PDF y gasta${valen.length === 1 ? '' : 'n'} créditos (unos ${9 * valen.length}).`)
      : encajar(`Aprobar para firma por YouTrust ${cuantos}`, lista,
        `${fuera}: ${valen.length === 1 ? 'queda' : 'quedan'} «aprobado, por enviar» en tu nombre y lo${valen.length === 1 ? '' : 's'} manda después el agente.`);
    return {
      resumen,
      detalle: sinVacios({ canal, aprobar: valen, no_se_pueden: noValen.length ? noValen : null }),
      datos: { ids: valen.map(v => v.id), canal, nota: nota || null },
    };
  },
  async ejecutar(datos, quien) {
    const q = enPantalla(quien);
    if (datos.ids.length === 1) {
      const id = datos.ids[0];
      const r = await servicio(() => firmas.aprobar(String(id), { canal: datos.canal, ...(datos.nota ? { nota: datos.nota } : {}) }, q));
      return {
        hecho: r.estado === 'enviado' ? `Envío ${id} aprobado y mandado por SMS certificado.` : `Envío ${id} aprobado: queda por enviar (lo manda el agente por YouTrust).`,
        aprobados: 1, estado: r.estado, enlace: `/firmas#${id}`,
      };
    }
    const r = await servicio(() => firmas.aprobarVarias({ ids: datos.ids.map(String), canal: datos.canal }, q));
    const fallos = (r.fallos || []).map(f => ({ id: Number(f.id), motivo: corto(f.motivo, 200) }));
    if (!r.aprobadas) throw fallo(`No se aprobó ninguno: ${fallos.slice(0, 5).map(f => `${f.id}: ${f.motivo}`).join('; ')}`);
    return sinVacios({
      hecho: `Aprobados ${r.aprobadas} de ${datos.ids.length}${datos.canal === 'sms' ? ' y mandados por SMS certificado' : ': quedan por enviar (los manda el agente por YouTrust)'}.`,
      aprobados: r.aprobadas, no_se_pudieron: fallos.length ? fallos : null,
    });
  },
});

herramientas.push({
  nombre: 'descartar_firma',
  titulo: 'Descartar un envío a firma',
  descripcion: 'Descarta un envío de la cola de Firmas que está por aprobar, aprobado sin enviar o con error: no se mandará. Pide el motivo '
    + '(queda en el envío y en el libro). Si era la carta de una sanción, la sanción vuelve a «carta por preparar». Uno ya enviado no se '
    + 'descarta. Hace falta la llave «Firmas · aprobar». No borra nada ni avisa a la persona. ' + AL_CONFIRMAR,
  ruta: ['POST', '/firmas/api/envio/:id/descartar'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_FIRMAS, 'POST'),
  entrada: {
    type: 'object',
    properties: {
      id: { type: 'integer', minimum: 1, description: 'El envío (su id de estado_firmas).' },
      motivo: { type: 'string', minLength: 3, maxLength: 500, description: 'Por qué no se manda.' },
    },
    required: ['id', 'motivo'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const motivo = corto(args.motivo, 500);
    const f = await servicio(() => firmas.comprobarDescartar(String(args.id), { nota: motivo }, enPantalla(quien)));
    const despues = f.origen === 'sancion' ? ' La sanción vuelve a «carta por preparar».' : '';
    return {
      resumen: encajar(`Descartar ${envioLegible(f)}: no se mandará. Motivo: «`, motivo, `».${despues}`),
      detalle: { envio: Number(f.id), estado_antes: (firmas.ESTADOS[f.estado] || {}).etiqueta || f.estado, motivo },
      datos: { id: Number(f.id), motivo },
    };
  },
  async ejecutar(datos, quien) {
    await servicio(() => firmas.descartar(String(datos.id), { nota: datos.motivo }, enPantalla(quien)));
    return { hecho: `Envío ${datos.id} descartado.`, enlace: `/firmas#${datos.id}` };
  },
});

herramientas.push({
  nombre: 'devolver_firma_a_borrador',
  titulo: 'Devolver un envío a firma a «Por aprobar»',
  descripcion: 'Vuelve a «Por aprobar» un envío de Firmas aprobado sin enviar o que dio error (lo de «Volver a borrador»), para corregir el '
    + 'PDF o los datos de la ficha y aprobarlo otra vez, eligiendo de nuevo el canal. Le vuelve a nacer la tarea de decidirlo. No descarta ni '
    + 'manda nada. Hace falta la llave «Firmas · aprobar». ' + AL_CONFIRMAR,
  ruta: ['POST', '/firmas/api/envio/:id/borrador'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_FIRMAS, 'POST'),
  entrada: {
    type: 'object',
    properties: {
      id: { type: 'integer', minimum: 1, description: 'El envío (su id de estado_firmas).' },
      nota: { type: 'string', maxLength: 500, description: 'Por qué vuelve (opcional; queda en el libro).' },
    },
    required: ['id'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const f = await servicio(() => firmas.comprobarABorrador(String(args.id), enPantalla(quien)));
    const estaba = (firmas.ESTADOS[f.estado] || {}).etiqueta || f.estado;
    return {
      resumen: encajar(`Volver a «Por aprobar» `, envioLegible(f), `, que estaba «${estaba}»: se podrá corregir y aprobar otra vez.`),
      detalle: { envio: Number(f.id), estado_antes: estaba },
      datos: { id: Number(f.id), nota: corto(args.nota, 500) || null },
    };
  },
  async ejecutar(datos, quien) {
    await servicio(() => firmas.aBorrador(String(datos.id), { nota: datos.nota || '' }, enPantalla(quien)));
    return { hecho: `Envío ${datos.id} otra vez por aprobar.`, enlace: `/firmas#${datos.id}` };
  },
});

herramientas.push({
  nombre: 'preparar_envio_firma',
  titulo: 'Preparar un envío a firma',
  descripcion: 'Mete en la cola de Firmas un documento para que lo firme una persona (lo de «Nuevo envío» de /firmas): una suspensión, '
    + 'una sanción, un descuento, un contrato… Pide la ficha (conductor_id, de buscar_persona), el tipo de documento y, si no es una plantilla '
    + 'de YouTrust, el PDF que se firma (fichero_id de una subida; si no va ahora, hay que subirlo en su ficha antes de aprobarlo). Queda '
    + '«Por aprobar» y le nace la tarea a quien decide: no se manda nada. Hace falta la llave «Firmas · aprobar». No aprueba ni manda. '
    + AL_CONFIRMAR,
  ruta: ['POST', '/firmas/api/envio'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_FIRMAS, 'POST'),
  entrada: {
    type: 'object',
    properties: {
      conductor_id: { type: 'integer', minimum: 1, description: 'La ficha de la persona que firma (de buscar_persona).' },
      tipo: { type: 'string', enum: Object.keys(firmas.TIPOS), description: `Qué documento es: ${Object.entries(firmas.TIPOS).map(([k, v]) => `${k} (${v})`).join(', ')}.` },
      titulo: { type: 'string', maxLength: 200, description: 'Cómo se verá en la cola (si no, «<tipo> de <persona>»).' },
      nota: { type: 'string', maxLength: 500, description: 'Una nota para quien lo aprueba.' },
      fichero_id: { type: 'integer', minimum: 1, description: 'El PDF que se firma, de pedir_enlace_subida.' },
    },
    required: ['conductor_id', 'tipo'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const c = await servicio(() => firmas.comprobarCrear({ conductorId: args.conductor_id, tipo: args.tipo, titulo: args.titulo }, enPantalla(quien)));
    const plantilla = firmas.comoSe(args.tipo).plantilla;
    let pdf = null;
    if (args.fichero_id) {
      if (plantilla) throw fallo(`«${firmas.TIPOS[args.tipo]}» es una plantilla de YouTrust: no lleva PDF. Quita el fichero.`);
      pdf = await verFichero(args.fichero_id, quien, { soloPdf: true });
    }
    const aviso = !plantilla && !pdf ? 'Sin el PDF no se podrá aprobar: súbelo en su ficha de /firmas (o prepáralo con fichero_id).' : null;
    return {
      resumen: encajar(`Preparar el envío a firma «`, c.titulo, `» para ${conFicha(c.nombre, args.conductor_id)}${pdf ? ` con el PDF «${corto(pdf.nombre, 40)}»` : ''}: queda por aprobar en Firmas; no se manda nada.`),
      detalle: sinVacios({ tipo: firmas.TIPOS[args.tipo], titulo: c.titulo, es_plantilla: !!plantilla, pdf: pdf ? pdf.nombre : null, aviso }),
      datos: sinVacios({ conductorId: args.conductor_id, tipo: args.tipo, titulo: args.titulo ? c.titulo : null, nota: corto(args.nota, 500) || null,
        ficheroId: pdf ? pdf.id : null }),
    };
  },
  async ejecutar(datos, quien) {
    const q = enPantalla(quien);
    const r = await servicio(() => firmas.crear({ conductorId: datos.conductorId, tipo: datos.tipo, titulo: datos.titulo, nota: datos.nota }, q));
    const aviso = datos.ficheroId ? await subirFichero(datos.ficheroId, quien, f => firmas.adjuntarDocumento(r.id, f, q)) : null;
    return sinVacios({
      hecho: `Envío a firma ${r.id} preparado${datos.ficheroId && !aviso ? ' con su PDF' : ''}: queda por aprobar.`,
      id: Number(r.id), enlace: `/firmas#${r.id}`, aviso,
    });
  },
});

const CIERRES = { firmado: 'Firmado', rechazado: 'No lo firmó', caducado: 'Caducado' };

herramientas.push({
  nombre: 'cerrar_firma',
  titulo: 'Cerrar un envío a firma (firmado, no lo firmó o caducado)',
  descripcion: 'Cierra un envío de Firmas que está «Enviado, sin firmar» con lo que pasó en YouTrust: firmado (hace falta el PDF firmado: '
    + 'el que ya se subió en «Firmado» o uno nuevo con fichero_id), rechazado (no lo firmó) o caducado. Al cerrarse: si era un finiquito, '
    + 'el finiquito queda firmado; si era la carta de una sanción, la sanción queda comunicada y, si es una suspensión, entra en su ficha '
    + '(y en el planificador) con sus fechas. No consulta YouTrust: lo dice la persona. Hace falta la llave «Firmas · aprobar». '
    + AL_CONFIRMAR,
  ruta: ['POST', '/firmas/api/envio/:id/cerrar'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_FIRMAS, 'POST'),
  entrada: {
    type: 'object',
    properties: {
      id: { type: 'integer', minimum: 1, description: 'El envío (su id de estado_firmas).' },
      estado: { type: 'string', enum: Object.keys(CIERRES), description: 'firmado, rechazado (no lo firmó) o caducado.' },
      nota: { type: 'string', maxLength: 500, description: 'Lo que se quiera apuntar (queda en el envío y en el libro).' },
      fichero_id: { type: 'integer', minimum: 1, description: 'Solo con firmado: el PDF firmado, de pedir_enlace_subida.' },
    },
    required: ['id', 'estado'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    if (args.fichero_id && args.estado !== 'firmado') throw fallo('El PDF firmado solo va con «firmado».');
    const f = await servicio(() => firmas.comprobarCerrar(String(args.id), { estado: args.estado }, enPantalla(quien), { conFirmado: !!args.fichero_id }));
    const pdf = args.fichero_id ? await verFichero(args.fichero_id, quien, { soloPdf: true }) : null;
    const despues = f.origen === 'finiquito' && args.estado === 'firmado' ? ' El finiquito queda firmado.'
      : f.origen === 'sancion' ? ' La sanción queda comunicada (y si es una suspensión, entra en su ficha).' : '';
    return {
      resumen: encajar('Cerrar ', envioLegible(f), ` como «${CIERRES[args.estado]}»${pdf ? ` con el PDF firmado «${corto(pdf.nombre, 30)}»` : ''}.${despues}`),
      detalle: sinVacios({ envio: Number(f.id), estado: CIERRES[args.estado], origen: f.origen, pdf_firmado: pdf ? pdf.nombre : null,
        nota: corto(args.nota, 500) || null }),
      datos: sinVacios({ id: Number(f.id), estado: args.estado, nota: corto(args.nota, 500) || null, ficheroId: pdf ? pdf.id : null }),
    };
  },
  async ejecutar(datos, quien) {
    const q = enPantalla(quien);
    if (datos.ficheroId) {
      const aviso = await subirFichero(datos.ficheroId, quien, f => firmas.adjuntarDocumento(datos.id, f, q, { firmado: true }));
      if (aviso) throw fallo(`${aviso} No se ha cerrado el envío.`);
    }
    const r = await servicio(() => firmas.cerrar(String(datos.id), { estado: datos.estado, nota: datos.nota || '' }, q));
    return { hecho: `Envío ${datos.id} cerrado: ${CIERRES[r.estado] || r.estado}.`, enlace: `/firmas#${datos.id}` };
  },
});

// LA CARTA DE HORAS de cada semana (la «Comunicación al trabajador»): se puede
// personalizar mientras está por aprobar (Camilo, 01/12/2026: «si fue
// suspendido, cuántos días quiero cobrarle, o cuántas horas de X día»).
// Lo que fue cada día sale sin el motivo de su situación (solo «Suspendido»,
// «Baja médica»…), como la situación del planificador.
const sinMotivo = que => String(que || '').split(':')[0].trim();
const horas = n => `${String(Math.round((Number(n) || 0) * 10) / 10).replace('.', ',')} h`;

herramientas.push({
  nombre: 'ver_carta_horas',
  titulo: 'Ver la semana de una carta de horas',
  descripcion: 'La semana de una carta de horas (la «Comunicación al trabajador» que nace cada martes en Firmas), para personalizarla: '
    + 'cada día qué fue (trabajó tantas horas, no salió, libra, vacaciones, baja, sin plaza, justificado…), lo que hizo y lo que debe en la '
    + 'carta; su contrato, lo que calculó el ERP y lo que sería «por contrato» (lo que le falta para su contrato, repartido entre los días '
    + 'de la carta). Hace falta la llave «Firmas · aprobar». No cambia nada.',
  ruta: ['GET', '/firmas/api/envio/:id/semana'],
  coste: 'alto',
  puedeUsar: q => q.puede(LLAVE_FIRMAS, 'POST'),
  entrada: {
    type: 'object',
    properties: { id: { type: 'integer', minimum: 1, description: 'La carta de horas (su id de estado_firmas).' } },
    required: ['id'],
    additionalProperties: false,
  },
  async ejecutar(args, quien) {
    let s;
    try { s = await firmas.semanaParaPersonalizar(String(args.id), enPantalla(quien)); } catch (e) {
      if (e && Number(e.status) === 404) throw fallo(`No hay ningún envío a firma con el id ${args.id}`);
      throw deServicio(e);
    }
    return sinVacios({
      semana: s.semana ? sinVacios({ desde: s.semana.desde, hasta: s.semana.hasta }) : null,
      contrato_horas: s.contrato, hizo_horas: s.hizo, debe_en_la_carta: s.debe,
      calculado_por_el_erp: s.calculado ? s.calculado.debe : null,
      por_contrato: s.porContrato && Object.keys(s.porContrato).length ? s.porContrato : null,
      personalizada: s.personalizada ? true : null,
      dias: (s.dias || []).map(d => ({ dia: d.dia, que: sinMotivo(d.que), hizo: d.hizo, debe: d.debe })),
    });
  },
});

herramientas.push({
  nombre: 'personalizar_carta_horas',
  titulo: 'Personalizar una carta de horas',
  descripcion: 'Cambia las horas que debe una carta de horas que está «Por aprobar» («Personalizar la carta» de su ficha en /firmas): se '
    + 'dice, día a día, las horas que debe (0 a 24; un día que no se diga no va en la carta) y el motivo, que queda en el libro. Lo que '
    + 'calculó el ERP no se pierde. Antes, ver_carta_horas (y su «por_contrato», si se parte de su contrato). Si ya está aprobada, hay que '
    + 'devolverla a borrador. Con 0 horas no hay carta: entonces se descarta. Hace falta la llave «Firmas · aprobar». No la aprueba ni la '
    + 'manda. ' + AL_CONFIRMAR,
  ruta: ['POST', '/firmas/api/envio/:id/personalizar'],
  escribe: true,
  coste: 'alto',
  puedeUsar: q => q.puede(LLAVE_FIRMAS, 'POST'),
  entrada: {
    type: 'object',
    properties: {
      id: { type: 'integer', minimum: 1, description: 'La carta de horas (su id de estado_firmas).' },
      dias: { type: 'array', minItems: 1, maxItems: 7, description: 'Los días que van en la carta, con las horas que debe cada uno.',
        items: { type: 'object', properties: { dia: { type: 'string', format: 'date' }, horas: { type: 'number', minimum: 0, maximum: 24 } },
          required: ['dia', 'horas'], additionalProperties: false } },
      motivo: { type: 'string', minLength: 3, maxLength: 500, description: 'Por qué se cambia (queda en el libro).' },
    },
    required: ['id', 'dias', 'motivo'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const pedidos = {};
    for (const d of args.dias) {
      if (d.dia in pedidos) throw fallo(`El ${dmy(d.dia)} está dos veces.`);
      pedidos[d.dia] = d.horas;
    }
    const motivo = corto(args.motivo, 500);
    const c = await servicio(() => firmas.comprobarPersonalizar(String(args.id), { dias: pedidos, motivo }, enPantalla(quien)));
    const cada = c.lineas.map(l => `${dmy(l.dia).slice(0, 5)} ${horas(l.debe)}`).join(', ');
    return {
      resumen: encajar(`Personalizar la carta de horas ${envioLegible(c.envio)}: pasa de ${horas(c.antes)} a ${horas(c.debe)} (`, cada,
        `); motivo «${corto(motivo, 60)}». Sigue por aprobar; no se manda nada.`),
      detalle: { envio: Number(c.envio.id), antes: c.antes, despues: c.debe, dias: c.lineas.map(l => ({ dia: l.dia, debe: l.debe })), motivo },
      datos: { id: Number(c.envio.id), dias: pedidos, motivo },
    };
  },
  async ejecutar(datos, quien) {
    const r = await servicio(() => firmas.personalizar(String(datos.id), { dias: datos.dias, motivo: datos.motivo }, enPantalla(quien)));
    return { hecho: `Carta de horas ${datos.id} personalizada: debe ${horas(r.debe)}. Sigue por aprobar.`, enlace: `/firmas#${datos.id}` };
  },
});

// ════════════════════════════════════════════════════════════════════════════
// SMS CERTIFICADO (/sms)
// ════════════════════════════════════════════════════════════════════════════
// Diana lo prepara y lo manda sola (llave «SMS certificado · enviar»). Mandarlo
// SALE FUERA: Mensatek lo entrega a cada móvil, certifica la entrega y cobra
// créditos (9 por persona hasta 160 caracteres; 3 más por cada trozo de 160).

const LLAVE_SMS = '/sms/enviar';
const PLANTILLAS_SMS = ['libre', 'requerimiento', 'sancion', 'suspension', 'finiquito'];
const MOTIVOS_REQ = sms.PLANTILLAS.requerimiento.motivos.map(m => m.clave);

/** Los créditos que gasta UNA persona con un texto de `largo` caracteres (la tarifa pública de Mensatek). */
const creditosPorPersona = largo => 9 + 3 * Math.max(0, Math.ceil((largo - 160) / 160));

/** Las personas de una previa, para enseñar: el nombre y si les llegará (sin el número ni el DNI). */
const personasDeLaPrevia = (p, max = 30) => p.personas.slice(0, max)
  .map(x => sinVacios({ conductor_id: x.id, nombre: x.nombre, sin_movil: x.movil ? null : true, abre_con_el_movil: x.dni ? null : true }));

herramientas.push({
  nombre: 'preparar_sms_certificado',
  titulo: 'Preparar un SMS certificado',
  descripcion: 'Prepara en BORRADOR un SMS certificado de Mensatek (lo de «Nuevo SMS certificado» de /sms): a unas personas (conductor_ids, '
    + 'de buscar_persona), a toda la plantilla de alta, a la propia o a la de ETT. Con una plantilla (requerimiento, sanción, suspensión, '
    + 'aviso de finiquito) o texto libre; el texto se rellena con {nombre}, {pila}, {dni} y {fecha} de cada uno, y las tildes salen sin tilde '
    + '(salvo la é). El requerimiento pide para qué (para_que: un motivo de la lista u «otro» con para_que_otro) y antes de qué fecha '
    + '(antes_del): se rellena como en la pantalla. Puede llevar UN PDF (fichero_id de una subida), que va en el SMS como enlace. Aquí NO '
    + 'sale nada: se manda después con mandar_sms_certificado. Hace falta la llave «SMS certificado · enviar». ' + AL_CONFIRMAR,
  ruta: ['POST', '/sms/api/envio'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_SMS, 'POST'),
  entrada: {
    type: 'object',
    properties: {
      plantilla: { type: 'string', enum: PLANTILLAS_SMS, default: 'libre',
        description: 'libre (asunto y mensaje los pones tú), requerimiento, sancion, suspension o finiquito (traen su asunto y su texto).' },
      asunto: { type: 'string', maxLength: 160, description: 'Para reconocerlo en la lista (con plantilla, si no se da, el suyo).' },
      mensaje: { type: 'string', minLength: 10, maxLength: 1500, description: 'El texto (con plantilla, si no se da, el suyo).' },
      para_que: { type: 'string', enum: [...MOTIVOS_REQ, 'otro'],
        description: `Solo el requerimiento: para qué se le requiere (${sms.PLANTILLAS.requerimiento.motivos.map(m => `${m.clave}: ${m.etiqueta}`).join('; ')}; u «otro»).` },
      para_que_otro: { type: 'string', maxLength: 120, description: 'Con para_que «otro»: completa «le requiere para …» (p. ej. «la entrega de su carné de conducir»).' },
      antes_del: { type: 'string', format: 'date', description: 'Solo el requerimiento: la fecha límite, AAAA-MM-DD (hoy o después).' },
      alcance: { type: 'string', enum: Object.keys(sms.ALCANCES), description: 'personas (unas personas), todos (la plantilla de alta), propia o ett.' },
      conductor_ids: { type: 'array', items: { type: 'integer', minimum: 1 }, maxItems: 300, uniqueItems: true,
        description: 'Con alcance «personas»: sus fichas.' },
      aceptacion_dias: { type: 'integer', enum: [0, 5, 10, 15], default: 0,
        description: 'Si tiene que aceptarla o rechazarla antes de verla, con cuántos días para hacerlo (0 = no).' },
      fichero_id: { type: 'integer', minimum: 1, description: 'Un PDF de pedir_enlace_subida (solo PDF, uno solo).' },
    },
    required: ['alcance'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const q = enPantalla(quien);
    if (!await sms.puede(q, sms.CLAVE_ENVIAR)) throw fallo('Mandar SMS certificados es de quien tiene la llave «SMS certificado · enviar»');
    const plantilla = args.plantilla || 'libre';
    let { asunto, mensaje } = args;
    if (plantilla === 'requerimiento') {
      if (!args.para_que || !args.antes_del) throw fallo('Un requerimiento dice para qué (para_que) y antes de qué fecha (antes_del).');
      const r = await servicio(async () => sms.requerimiento({ motivo: args.para_que, otro: args.para_que_otro, fecha: args.antes_del }));
      asunto = asunto || r.asunto;
      mensaje = mensaje || r.mensaje;
    } else if (plantilla !== 'libre') {
      asunto = asunto || sms.PLANTILLAS[plantilla].asunto;
      mensaje = mensaje || sms.PLANTILLAS[plantilla].texto;
    }
    if (args.alcance !== 'personas' && args.conductor_ids && args.conductor_ids.length) {
      throw fallo('conductor_ids va con alcance «personas»: con un grupo, va a todo el grupo.');
    }
    const b = await servicio(async () => sms.validarBorrador({ asunto, mensaje, plantilla, alcance: args.alcance,
      personas: args.alcance === 'personas' ? (args.conductor_ids || []) : [], aceptacion: args.aceptacion_dias || 0 }));
    const p = await servicio(() => sms.previa({ alcance: b.alcance, personas: b.personas, mensaje: b.mensaje }, q));
    if (p.noEstan.length) throw fallo(`No encuentro ${p.noEstan.length === 1 ? 'la ficha' : 'las fichas'} ${p.noEstan.join(', ')}: busca a la persona con buscar_persona.`);
    const pdf = args.fichero_id ? await verFichero(args.fichero_id, quien, { soloPdf: true }) : null;
    const a = p.total <= 3 && b.alcance === 'personas'
      ? `${p.personas.map(x => corto(x.nombre, 30)).join(', ')}` : `${plural(p.total, 'persona', 'personas')} (${sms.ALCANCES[b.alcance].toLowerCase()})`;
    const sinMovil = p.sinMovil ? `; ${p.sinMovil} sin móvil no lo recibirá${p.sinMovil === 1 ? '' : 'n'}` : '';
    return {
      resumen: encajar(`Preparar en borrador (sin mandarlo) el SMS certificado «${corto(b.asunto, 60)}» para `, a,
        `${sinMovil}${pdf ? `, con el PDF «${corto(pdf.nombre, 30)}»` : ''}: no sale nada hasta mandarlo.`),
      detalle: sinVacios({
        asunto: b.asunto, mensaje: b.mensaje, plantilla: sms.PLANTILLAS[b.plantilla].nombre, a_quien: sms.ALCANCES[b.alcance],
        personas: p.total, sin_movil: p.sinMovil, abren_con_el_movil: p.sinDni,
        aceptacion_dias: b.aceptacion || null, pdf: pdf ? pdf.nombre : null,
        lista: personasDeLaPrevia(p),
        aviso: p.total ? null : 'Así no iría a nadie: no hay nadie de alta en ese grupo.',
      }),
      datos: sinVacios({ borrador: b, ficheroId: pdf ? pdf.id : null }),
    };
  },
  async ejecutar(datos, quien) {
    const q = enPantalla(quien);
    const r = await servicio(() => sms.crear(datos.borrador, q));
    const aviso = datos.ficheroId ? await subirFichero(datos.ficheroId, quien, f => sms.adjuntarPdf(r.id, f, q)) : null;
    return sinVacios({
      hecho: `SMS certificado ${r.id} preparado en borrador${datos.ficheroId && !aviso ? ' con su PDF' : ''}: no ha salido nada. Se manda con mandar_sms_certificado (id ${r.id}).`,
      id: Number(r.id), enlace: `/sms#${r.id}`, aviso,
    });
  },
});

herramientas.push({
  nombre: 'preparar_sms_desde',
  titulo: 'Preparar el SMS certificado de una sanción, un finiquito o un comunicado',
  descripcion: 'Prepara en BORRADOR el SMS certificado que sale de otra pantalla (sus botones «Por SMS certificado»): el de una sanción '
    + '(plantilla de sanción o de suspensión) o de un finiquito («Aviso de finiquito»), a esa persona; o el de un comunicado ya enviado, a '
    + 'quienes aún no lo han leído, con su PDF copiado. A la sanción o al finiquito se le puede adjuntar el PDF (fichero_id). Si ya hay un '
    + 'borrador de eso, no se hace otro: dice cuál es. Aquí NO sale nada: se manda después con mandar_sms_certificado. Hace falta la llave '
    + '«SMS certificado · enviar». ' + AL_CONFIRMAR,
  ruta: ['POST', '/sms/api/desde'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_SMS, 'POST'),
  entrada: {
    type: 'object',
    properties: {
      origen: { type: 'string', enum: ['sancion', 'finiquito', 'comunicado'], description: 'De dónde sale.' },
      id: { type: 'integer', minimum: 1, description: 'La sanción (ver_sanciones), el finiquito (ver_finiquitos) o el comunicado (ver_comunicados).' },
      plantilla: { type: 'string', enum: ['sancion', 'suspension'], description: 'Solo la sanción: comunicación de sanción (por defecto) o suspensión.' },
      fichero_id: { type: 'integer', minimum: 1, description: 'Solo sanción o finiquito: el PDF que va en el SMS, de pedir_enlace_subida.' },
    },
    required: ['origen', 'id'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const q = enPantalla(quien);
    if (args.plantilla && args.origen !== 'sancion') throw fallo('La plantilla solo se elige en la de una sanción.');
    if (args.fichero_id && args.origen === 'comunicado') throw fallo('El de un comunicado lleva su propio PDF: no se adjunta otro.');
    const d = await servicio(() => sms.comprobarDesde({ origen: args.origen, origenId: String(args.id), plantilla: args.plantilla }, q));
    if (d.ya) throw fallo(`Ya hay un SMS certificado en borrador de eso: el ${d.ya}. Míralo con ver_sms_certificados y mándalo con mandar_sms_certificado.`);
    const pdf = args.fichero_id ? await verFichero(args.fichero_id, quien, { soloPdf: true }) : null;
    const de = args.origen === 'comunicado'
      ? `del comunicado «${corto(d.titulo, 70)}» para ${plural(d.personas, 'persona que aún no lo ha leído', 'personas que aún no lo han leído')}`
      : `${args.origen === 'sancion' ? `de la sanción ${args.id}` : `del finiquito ${args.id}`} para ${conFicha(d.nombre, d.conductorId)}`;
    return {
      resumen: encajar('Preparar en borrador (sin mandarlo) el SMS certificado ', de,
        ` con la plantilla «${sms.PLANTILLAS[d.plantilla].nombre}»${pdf ? ` y el PDF «${corto(pdf.nombre, 30)}»` : ''}: no sale nada hasta mandarlo.`),
      detalle: sinVacios({ origen: args.origen, id: args.id, plantilla: sms.PLANTILLAS[d.plantilla].nombre, personas: d.personas,
        pdf: pdf ? pdf.nombre : (args.origen === 'comunicado' ? 'el del comunicado, si lo lleva' : null),
        aviso: !pdf && args.origen !== 'comunicado' ? 'Sin PDF: se puede adjuntar en /sms antes de mandarlo.' : null }),
      datos: sinVacios({ origen: args.origen, id: args.id, plantilla: args.plantilla || null, ficheroId: pdf ? pdf.id : null }),
    };
  },
  async ejecutar(datos, quien) {
    const q = enPantalla(quien);
    const r = await servicio(() => sms.borradorDesde({ origen: datos.origen, origenId: String(datos.id), plantilla: datos.plantilla }, q));
    if (r.ya) return { hecho: `Ya había un borrador de ese SMS: el ${r.id}. No se ha hecho otro.`, id: Number(r.id), enlace: `/sms#${r.id}` };
    const aviso = datos.ficheroId ? await subirFichero(datos.ficheroId, quien, f => sms.adjuntarPdf(r.id, f, q)) : null;
    return sinVacios({
      hecho: `SMS certificado ${r.id} preparado en borrador: no ha salido nada. Se manda con mandar_sms_certificado (id ${r.id}).`,
      id: Number(r.id), enlace: `/sms#${r.id}`, aviso,
    });
  },
});

herramientas.push({
  nombre: 'mandar_sms_certificado',
  titulo: 'Mandar un SMS certificado',
  descripcion: 'MANDA YA un SMS certificado que está en borrador (el botón «Mandar» de /sms): sale por Mensatek, una petición por persona, '
    + 'al móvil de su ficha; cada uno lo abre con su DNI (o con su móvil, si no tiene un DNI válido), y Mensatek certifica la entrega. '
    + 'GASTA CRÉDITOS (unos 9 por persona; más si el texto pasa de 160 caracteres) y NO SE PUEDE DESHACER. Comprueba lo mismo que la '
    + 'pantalla: Mensatek y los datos de la empresa en Parámetros, que lleve como mucho un PDF, que no queden huecos [como este] sin '
    + 'rellenar y que vaya a alguien. Quien no tiene móvil no lo recibe ni gasta. Hace falta la llave «SMS certificado · enviar». ' + AL_CONFIRMAR,
  ruta: ['POST', '/sms/api/envio/:id/enviar'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_SMS, 'POST'),
  entrada: {
    type: 'object',
    properties: { id: { type: 'integer', minimum: 1, description: 'El SMS en borrador (de ver_sms_certificados).' } },
    required: ['id'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const c = await servicio(() => sms.comprobarParaMandar(String(args.id), enPantalla(quien)));
    const p = c.previa;
    const conMovil = p.total - p.sinMovil;
    if (!conMovil) throw fallo(`Ninguna de ${p.total === 1 ? 'la persona' : `las ${p.total} personas`} tiene móvil en su ficha: no le llegaría a nadie.`);
    const largo = String(p.ejemplo || c.envio.mensaje || '').length + (c.pdf ? 20 : 0);
    const creditos = creditosPorPersona(largo) * conMovil;
    const a = p.total <= 3 ? p.personas.map(x => corto(x.nombre, 30)).join(', ') : plural(p.total, 'persona', 'personas');
    const sinMovil = p.sinMovil ? ` (${p.sinMovil} sin móvil no lo recibirá${p.sinMovil === 1 ? '' : 'n'})` : '';
    return {
      resumen: encajar(`Mandar YA por Mensatek el SMS certificado ${args.id} «${corto(c.envio.asunto, 50)}» a `, a,
        `${sinMovil}${c.pdf ? ' con su PDF' : ''}: gasta unos ${creditos} créditos y no se puede deshacer.`),
      detalle: sinVacios({
        asunto: c.envio.asunto, mensaje: limpio(c.envio.mensaje, 1500), a_quien: c.envio.alcance_texto,
        personas: p.total, sin_movil: p.sinMovil, abren_con_el_movil: p.sinDni, pdf: c.pdf,
        aceptacion_dias: c.envio.aceptacion || null, creditos_aprox: creditos, lista: personasDeLaPrevia(p),
      }),
      datos: { id: Number(args.id) },
    };
  },
  async ejecutar(datos, quien) {
    const r = await servicio(() => sms.enviar(String(datos.id), enPantalla(quien)));
    return {
      hecho: `SMS certificado ${datos.id} saliendo por Mensatek a ${plural(r.personas - r.sinMovil, 'persona', 'personas')}`
        + `${r.sinMovil ? ` (${r.sinMovil} sin móvil, no)` : ''}. La entrega se ve en ver_sms_certificados.`,
      estado: r.estado, personas: r.personas, sin_movil: r.sinMovil, enlace: `/sms#${datos.id}`,
    };
  },
});

herramientas.push({
  nombre: 'anular_sms_certificado',
  titulo: 'Anular un SMS certificado en borrador',
  descripcion: 'Anula un SMS certificado que sigue en borrador (no ha salido): ya no se podrá mandar. Uno mandado no se anula: ya salió. '
    + 'Hace falta la llave «SMS certificado · enviar». No manda nada ni avisa a nadie. ' + AL_CONFIRMAR,
  ruta: ['POST', '/sms/api/envio/:id/anular'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_SMS, 'POST'),
  entrada: {
    type: 'object',
    properties: { id: { type: 'integer', minimum: 1, description: 'El SMS en borrador (de ver_sms_certificados).' } },
    required: ['id'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const e = await servicio(() => sms.comprobarAnular(String(args.id), enPantalla(quien)));
    return {
      resumen: encajar(`Anular el borrador del SMS certificado ${args.id} «`, e.asunto, '»: no saldrá; no se manda nada.'),
      detalle: { asunto: e.asunto, a_quien: e.alcance_texto },
      datos: { id: Number(args.id) },
    };
  },
  async ejecutar(datos, quien) {
    await servicio(() => sms.anular(String(datos.id), enPantalla(quien)));
    return { hecho: `SMS certificado ${datos.id} anulado: no saldrá.`, enlace: `/sms#${datos.id}` };
  },
});

herramientas.push({
  nombre: 'ver_sms_certificados',
  titulo: 'Ver los SMS certificados',
  descripcion: 'Los SMS certificados de /sms: sin id, la lista (por defecto los borradores y los que se están mandando o se mandaron en '
    + 'los últimos días), con a cuántos fue, cuántos se entregaron, se certificaron, se abrieron o fallaron; con id, uno, con su texto, a '
    + 'quién va (en un borrador: cuántos sin móvil) y cómo va cada persona. No da móviles ni DNI. No manda ni cambia nada.',
  ruta: ['GET', '/sms/api/lista'],
  entrada: {
    type: 'object',
    properties: {
      id: { type: 'integer', minimum: 1, description: 'Un envío concreto.' },
      estado: { type: 'array', items: { type: 'string', enum: Object.keys(sms.ESTADOS) }, uniqueItems: true,
        description: 'Filtrar por estado (borrador, enviando, enviado, error, anulado). Por defecto, todos menos los anulados.' },
      limite: { type: 'integer', minimum: 1, maximum: 100, default: 30 },
    },
    additionalProperties: false,
  },
  async ejecutar(args, quien) {
    const q = enPantalla(quien);
    const fila = e => sinVacios({
      id: Number(e.id), asunto: e.asunto, plantilla: e.plantilla_texto, a_quien: e.alcance_texto, origen: e.origen !== 'manual' ? e.origen : null,
      estado: e.estado, estado_etiqueta: (sms.ESTADOS[e.estado] || {}).etiqueta, creado: iso(e.creado), creado_por: e.creado_por_nombre,
      enviado: iso(e.enviado), enviado_por: e.enviado_por_nombre,
      personas: e.total || null, entregados: e.entregados || null, certificados: e.certificados || null, abiertos: e.abiertos || null,
      fallidos: e.fallidos || null, creditos: e.creditos || null, enlace: `/sms#${e.id}`,
    });
    if (args.id) {
      let f;
      try { f = await sms.ficha(String(args.id), q); } catch (e) {
        if (e && Number(e.status) === 404) throw fallo(`No hay ningún SMS certificado con el id ${args.id}`);
        throw deServicio(e);
      }
      const r = { envio: { ...fila(f), mensaje: limpio(f.mensaje, 1500), aceptacion_dias: f.aceptacion || null, pdfs: f.pdfs } };
      if (f.previa) r.envio.previa = { personas: f.previa.total, sin_movil: f.previa.sinMovil, abren_con_el_movil: f.previa.sinDni };
      if (f.noPdf && f.noPdf.length) r.envio.ficheros_que_no_son_pdf = f.noPdf.length;
      if (f.personas && f.personas.length) {
        // El texto de Mensatek puede llevar el número: se tapa.
        const sinNumeros = s => (s ? corto(s, 120).replace(/\+?\d[\d\s]{7,}\d/g, '•••') : null);
        const cada = f.personas.map(d => sinVacios({ conductor_id: Number(d.conductor_id), nombre: d.nombre,
          estado: d.error ? null : sinNumeros(d.estado_texto), no_salio: sinNumeros(d.error),
          entregado: iso(d.entregado), certificado: iso(d.certificado), abierto: iso(d.abierto),
          aceptado: iso(d.aceptado), rechazado: iso(d.rechazado) }));
        const rec = recortar(cada, 100);
        r.envio.cada_persona = rec.filas;
        if (rec.recortada) r.envio.cada_persona_total = rec.total;
        hastaQueQuepa(r, r.envio.cada_persona);
      }
      return r;
    }
    const l = await servicio(() => sms.lista(q));
    const estados = estadosPedidos(args.estado, Object.keys(sms.ESTADOS), Object.keys(sms.ESTADOS).filter(e => e !== 'anulado'));
    const filas = (l.filas || []).filter(e => estados.includes(e.estado)).map(fila);
    const rec = recortar(filas, args.limite || 30);
    const r = { filtro: { estados }, total: rec.total, recortada: rec.recortada, envios: rec.filas };
    if (l.faltaEmisor && l.faltaEmisor.length) r.aviso = `Falta ${l.faltaEmisor.join(' y ')} de la empresa en Parámetros: así no sale ninguno.`;
    if (hastaQueQuepa(r, r.envios)) r.recortada = true;
    return r;
  },
});

// ════════════════════════════════════════════════════════════════════════════
// COMUNICADOS (/comunicados)
// ════════════════════════════════════════════════════════════════════════════
// Lo prepara Diana («Comunicados · preparar») y NO sale hasta que lo aprueba
// otra persona («Comunicados · aprobar»; quien lo preparó no lo aprueba). Al
// aprobarse sale en el portal de cada uno y les llega un correo.

const LLAVE_COM_PREPARAR = '/comunicados/preparar';
const LLAVE_COM_APROBAR = '/comunicados/aprobar';
// Cuánto se queda en el inicio del portal y si le sale a los nuevos (db/336), o nada.
const fijoLegible = m => (m.dias_fijo ? `, fijo ${plural(m.dias_fijo, 'día', 'días')} en su inicio` : '') + (m.a_nuevos ? ', también a los nuevos' : '');
const comunicadoLegible = m => `«${corto(m.titulo, 80)}» (comunicado ${m.id})`;

herramientas.push({
  nombre: 'preparar_comunicado',
  titulo: 'Preparar un comunicado a la plantilla',
  descripcion: 'Prepara el BORRADOR de un comunicado con acuse (lo de «Nuevo comunicado» de /comunicados): título, texto (los saltos de '
    + 'línea se respetan), a quién va (toda la plantilla de alta, la propia, la de ETT o unas personas: conductor_ids de buscar_persona) y, '
    + 'si lleva, un PDF (fichero_id de una subida) que se abre en el portal. Puede quedarse FIJO unos días en el inicio del portal '
    + '(dias_fijo) y salirle también a quien entre en la empresa después (a_nuevos). Un vídeo se adjunta en la pantalla, con el borrador '
    + 'ya hecho. Dice a cuántos iría y cuántos no tienen correo. NO sale nada: '
    + 'después hay que pedir que se apruebe (pedir_aprobacion_comunicado) y lo aprueba otra persona. Hace falta la llave «Comunicados · '
    + 'preparar». ' + AL_CONFIRMAR,
  ruta: ['POST', '/comunicados/api/comunicado'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_COM_PREPARAR, 'POST'),
  entrada: {
    type: 'object',
    properties: {
      titulo: { type: 'string', minLength: 1, maxLength: 160 },
      texto: { type: 'string', minLength: 10, maxLength: 20000, description: 'El cuerpo del comunicado.' },
      alcance: { type: 'string', enum: Object.keys(comunicados.ALCANCES), description: 'todos (plantilla de alta), propia, ett o personas.' },
      conductor_ids: { type: 'array', items: { type: 'integer', minimum: 1 }, maxItems: 300, uniqueItems: true,
        description: 'Con alcance «personas»: sus fichas.' },
      fichero_id: { type: 'integer', minimum: 1, description: 'Un PDF (una circular, una norma) de pedir_enlace_subida.' },
      dias_fijo: { type: 'integer', minimum: 1, maximum: comunicados.DIAS_FIJO_MAX,
        description: 'Días que se queda fijo en el inicio del portal, lo confirme o no, desde que cada uno entra por primera vez. Sin él, hasta que lo lee.' },
      a_nuevos: { type: 'boolean', description: 'Que le salga también a quien entre después de mandarlo (no con «personas»).' },
    },
    required: ['titulo', 'texto', 'alcance'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    if (args.alcance !== 'personas' && args.conductor_ids && args.conductor_ids.length) {
      throw fallo('conductor_ids va con alcance «personas»: con un grupo, va a todo el grupo.');
    }
    const c = await servicio(() => comunicados.comprobarCrear({ titulo: args.titulo, cuerpo: args.texto, alcance: args.alcance,
      personas: args.alcance === 'personas' ? (args.conductor_ids || []) : [], dias_fijo: args.dias_fijo, a_nuevos: args.a_nuevos }, enPantalla(quien)));
    const pdf = args.fichero_id ? await verFichero(args.fichero_id, quien, { soloPdf: true }) : null;
    const b = c.borrador;
    const sinCorreo = c.previa.sinCorreo ? `, ${c.previa.sinCorreo} sin correo` : '';
    return {
      resumen: encajar('Preparar el borrador del comunicado «', b.titulo,
        `» para ${plural(c.previa.total, 'persona', 'personas')} (${comunicados.ALCANCES[b.alcance].toLowerCase()}${sinCorreo})`
        + `${pdf ? ` con el PDF «${corto(pdf.nombre, 30)}»` : ''}${fijoLegible(b)}: no sale nada hasta que lo apruebe otra persona.`),
      detalle: sinVacios({ titulo: b.titulo, texto: limpio(b.cuerpo, 4000), a_quien: comunicados.ALCANCES[b.alcance],
        personas: c.previa.total, sin_correo: c.previa.sinCorreo, pdf: pdf ? pdf.nombre : null,
        aviso: c.previa.total ? null : 'Así no iría a nadie: no hay nadie de alta en ese grupo (y no se podrá pedir que se apruebe).' }),
      datos: sinVacios({ borrador: b, ficheroId: pdf ? pdf.id : null }),
    };
  },
  async ejecutar(datos, quien) {
    const q = enPantalla(quien);
    const r = await servicio(() => comunicados.crear(datos.borrador, q));
    const aviso = datos.ficheroId ? await subirFichero(datos.ficheroId, quien, f => comunicados.adjuntarPdf(r.id, f, q)) : null;
    return sinVacios({
      hecho: `Comunicado ${r.id} preparado en borrador${datos.ficheroId && !aviso ? ' con su PDF' : ''}. Para que salga, pide que se apruebe (pedir_aprobacion_comunicado).`,
      id: Number(r.id), enlace: `/comunicados#${r.id}`, aviso,
    });
  },
});

herramientas.push({
  nombre: 'pedir_aprobacion_comunicado',
  titulo: 'Pedir que se apruebe un comunicado',
  descripcion: 'Pasa un comunicado en borrador a «Por aprobar» (el botón «Pedir que se apruebe»): le nace la tarea a quien tiene la llave '
    + 'de aprobar (nunca a quien lo preparó). No sale nada hasta que lo aprueben. Hace falta la llave «Comunicados · preparar». ' + AL_CONFIRMAR,
  ruta: ['POST', '/comunicados/api/comunicado/:id/pedir'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_COM_PREPARAR, 'POST'),
  entrada: {
    type: 'object',
    properties: { id: { type: 'integer', minimum: 1, description: 'El comunicado (de ver_comunicados).' } },
    required: ['id'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const c = await servicio(() => comunicados.comprobarPedir(String(args.id), enPantalla(quien)));
    const nadie = c.aprueban ? '' : ' (nadie más tiene la llave de aprobar: la tarea nacerá sin responsable)';
    return {
      resumen: encajar('Pedir que se apruebe ', comunicadoLegible(c.comunicado),
        `, que irá a ${plural(c.personas, 'persona', 'personas')}: le nace la tarea a quien aprueba${nadie}; no sale nada todavía.`),
      detalle: { comunicado: Number(args.id), personas: c.personas, pueden_aprobarlo: c.aprueban },
      datos: { id: Number(args.id) },
    };
  },
  async ejecutar(datos, quien) {
    await servicio(() => comunicados.pedir(String(datos.id), enPantalla(quien)));
    return { hecho: `Comunicado ${datos.id} por aprobar: ya tiene su tarea quien lo aprueba.`, enlace: `/comunicados#${datos.id}` };
  },
});

herramientas.push({
  nombre: 'aprobar_comunicado',
  titulo: 'Aprobar y mandar un comunicado',
  descripcion: 'APRUEBA un comunicado que está «Por aprobar» y lo MANDA: se hace la foto de a quién va (la plantilla de alta de su grupo en '
    + 'ese momento), sale en el portal de cada persona y les llega un CORREO con el enlace (a quien no tiene correo, solo en el portal); '
    + 'cada uno tiene que pulsar «Lo he leído» («Lo he visto», con vídeo) y hay recordatorios solos. NO se puede deshacer (solo anularlo, que lo quita del portal). '
    + 'Quien lo preparó no lo puede aprobar. Hace falta la llave «Comunicados · aprobar». ' + AL_CONFIRMAR,
  ruta: ['POST', '/comunicados/api/comunicado/:id/aprobar'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_COM_APROBAR, 'POST'),
  entrada: {
    type: 'object',
    properties: { id: { type: 'integer', minimum: 1, description: 'El comunicado (de ver_comunicados).' } },
    required: ['id'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const c = await servicio(() => comunicados.comprobarAprobar(String(args.id), enPantalla(quien)));
    const conCorreo = c.personas - c.sinCorreo;
    const correos = c.sinCorreo ? `y les llega un correo a ${conCorreo} (${c.sinCorreo} sin correo, solo el portal)` : 'y les llega un correo';
    return {
      resumen: encajar('Aprobar y mandar YA ', comunicadoLegible(c.comunicado),
        ` a ${plural(c.personas, 'persona', 'personas')}: sale en su portal${c.video ? ' con su vídeo' : c.pdf ? ' con su PDF' : ''}${fijoLegible(c.comunicado)} ${correos}. No se deshace.`),
      detalle: sinVacios({ titulo: c.comunicado.titulo, texto: limpio(c.comunicado.cuerpo, 4000), a_quien: c.comunicado.alcance_texto,
        personas: c.personas, sin_correo: c.sinCorreo, pdf: c.pdf || null, video: c.video || null, preparado_por: c.comunicado.creado_por_nombre }),
      datos: { id: Number(args.id) },
    };
  },
  async ejecutar(datos, quien) {
    const r = await servicio(() => comunicados.aprobar(String(datos.id), enPantalla(quien)));
    return {
      hecho: `Comunicado ${datos.id} aprobado y mandado a ${plural(r.personas, 'persona', 'personas')}: los correos salen ahora, uno a uno.`,
      personas: r.personas, sin_correo: r.sinCorreo, enlace: `/comunicados#${datos.id}`,
    };
  },
});

herramientas.push({
  nombre: 'devolver_comunicado',
  titulo: 'Devolver un comunicado al borrador',
  descripcion: 'Devuelve al borrador un comunicado que está «Por aprobar», para cambiarlo: quien aprueba tiene que decir qué hay que cambiar '
    + '(nota); quien lo preparó puede retirarlo sin nota. Se cierra la tarea de aprobarlo. No sale nada. Hace falta la llave de aprobar o la '
    + 'de preparar comunicados. ' + AL_CONFIRMAR,
  ruta: ['POST', '/comunicados/api/comunicado/:id/devolver'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_COM_APROBAR, 'POST') || q.puede(LLAVE_COM_PREPARAR, 'POST'),
  entrada: {
    type: 'object',
    properties: {
      id: { type: 'integer', minimum: 1, description: 'El comunicado (de ver_comunicados).' },
      nota: { type: 'string', maxLength: 2000, description: 'Qué hay que cambiar (obligatoria si quien lo devuelve es quien aprueba).' },
    },
    required: ['id'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const nota = corto(args.nota, 2000);
    const m = await servicio(() => comunicados.comprobarDevolver(String(args.id), { nota }, enPantalla(quien)));
    return {
      resumen: encajar('Devolver al borrador ', comunicadoLegible(m), `${nota ? ` con la nota «${corto(nota, 80)}»` : ''}: no sale; se podrá corregir.`),
      detalle: sinVacios({ comunicado: Number(args.id), nota: nota || null }),
      datos: { id: Number(args.id), nota },
    };
  },
  async ejecutar(datos, quien) {
    await servicio(() => comunicados.devolver(String(datos.id), { nota: datos.nota }, enPantalla(quien)));
    return { hecho: `Comunicado ${datos.id} devuelto al borrador.`, enlace: `/comunicados#${datos.id}` };
  },
});

herramientas.push({
  nombre: 'anular_comunicado',
  titulo: 'Anular un comunicado',
  descripcion: 'Anula un comunicado, con su motivo. Si es un borrador o está por aprobar, ya no saldrá; si ya se mandó, desaparece del '
    + 'portal de todos (eso solo lo hace quien tiene la llave de aprobar). Los correos que ya salieron no se pueden recoger. Hace falta la '
    + 'llave de aprobar o la de preparar comunicados. ' + AL_CONFIRMAR,
  ruta: ['POST', '/comunicados/api/comunicado/:id/anular'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_COM_APROBAR, 'POST') || q.puede(LLAVE_COM_PREPARAR, 'POST'),
  entrada: {
    type: 'object',
    properties: {
      id: { type: 'integer', minimum: 1, description: 'El comunicado (de ver_comunicados).' },
      motivo: { type: 'string', minLength: 3, maxLength: 2000, description: 'Por qué se anula (queda en el comunicado y en el libro).' },
    },
    required: ['id', 'motivo'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const motivo = corto(args.motivo, 2000);
    const m = await servicio(() => comunicados.comprobarAnular(String(args.id), { nota: motivo }, enPantalla(quien)));
    const efecto = m.estado === 'enviado'
      ? `: desaparece del portal de las ${m.total} personas a las que se mandó (los correos ya salieron). Motivo: «`
      : ': ya no saldrá. Motivo: «';
    return {
      resumen: encajar(`Anular ${comunicadoLegible(m)}${efecto}`, motivo, '».'),
      detalle: { comunicado: Number(args.id), estado_antes: (comunicados.ESTADOS[m.estado] || {}).etiqueta || m.estado, motivo },
      datos: { id: Number(args.id), motivo },
    };
  },
  async ejecutar(datos, quien) {
    await servicio(() => comunicados.anular(String(datos.id), { nota: datos.motivo }, enPantalla(quien)));
    return { hecho: `Comunicado ${datos.id} anulado.`, enlace: `/comunicados#${datos.id}` };
  },
});

herramientas.push({
  nombre: 'ver_comunicados',
  titulo: 'Ver los comunicados',
  descripcion: 'Los comunicados de /comunicados: sin id, la lista (por defecto los que no están anulados), con a cuántos fue y cuántos lo han '
    + 'leído; con id, uno, con su texto, a cuántos iría (si no ha salido) y, si ya salió, quién no lo ha leído aún (solo el nombre). '
    + 'No da correos. No manda ni cambia nada.',
  ruta: ['GET', '/comunicados/api/lista'],
  entrada: {
    type: 'object',
    properties: {
      id: { type: 'integer', minimum: 1, description: 'Un comunicado concreto.' },
      estado: { type: 'array', items: { type: 'string', enum: Object.keys(comunicados.ESTADOS) }, uniqueItems: true,
        description: 'Filtrar: borrador, por_aprobar, enviado, anulado. Por defecto, todos menos los anulados.' },
      limite: { type: 'integer', minimum: 1, maximum: 100, default: 30 },
    },
    additionalProperties: false,
  },
  async ejecutar(args, quien) {
    const q = enPantalla(quien);
    const fila = m => sinVacios({
      id: Number(m.id), titulo: m.titulo, estado: m.estado, estado_etiqueta: (comunicados.ESTADOS[m.estado] || {}).etiqueta,
      a_quien: m.alcance_texto, creado: iso(m.creado), creado_por: m.creado_por_nombre, pedido: iso(m.pedido),
      aprobado: iso(m.aprobado), aprobado_por: m.aprobado_por_nombre,
      con_video: m.lleva_video || null, dias_fijo: m.dias_fijo, a_nuevos: m.a_nuevos || null,
      personas: m.estado === 'enviado' ? m.total : null, leidos: m.estado === 'enviado' ? m.leidos : null,
      sin_leer: m.estado === 'enviado' ? m.sin_leer : null, enlace: `/comunicados#${m.id}`,
    });
    if (args.id) {
      let f;
      try { f = await comunicados.ficha(String(args.id), q); } catch (e) {
        if (e && Number(e.status) === 404) throw fallo(`No hay ningún comunicado con el id ${args.id}`);
        throw deServicio(e);
      }
      const r = { comunicado: { ...fila(f), texto: limpio(f.cuerpo, 6000), nota: limpio(f.nota, 500) } };
      if (f.previa) r.comunicado.iria_a = { personas: f.previa.total, sin_correo: f.previa.sinCorreo };
      if (f.estado === 'enviado') {
        const faltan = (f.personas || []).filter(p => !p.ha_leido).map(p => sinVacios({ conductor_id: Number(p.conductor_id), nombre: p.nombre,
          lo_abrio: p.visto ? true : null, recordatorios: p.recordatorios || null }));
        const rec = recortar(faltan, 100);
        r.comunicado.sin_leer_quienes = rec.filas;
        if (rec.recortada) r.comunicado.sin_leer_total = rec.total;
        hastaQueQuepa(r, r.comunicado.sin_leer_quienes);
      }
      return r;
    }
    const l = await servicio(() => comunicados.lista(q));
    const estados = estadosPedidos(args.estado, Object.keys(comunicados.ESTADOS), Object.keys(comunicados.ESTADOS).filter(e => e !== 'anulado'));
    const filas = (l.filas || []).filter(m => estados.includes(m.estado)).map(fila);
    const rec = recortar(filas, args.limite || 30);
    const r = { filtro: { estados }, total: rec.total, recortada: rec.recortada, comunicados: rec.filas };
    if (hastaQueQuepa(r, r.comunicados)) r.recortada = true;
    return r;
  },
});

// ════════════════════════════════════════════════════════════════════════════
// FALTAS Y SANCIONES (/disciplina)
// ════════════════════════════════════════════════════════════════════════════
// Abre la oficina («Sanciones · abrir»), aprueban Ángel, William o Ignacio
// («Sanciones · aprobar») dentro de la horquilla del convenio, y Diana manda la
// carta a la cola de Firmas («Sanciones · carta»). Ninguna llave la da el rol.
// LOS HECHOS NO SALEN hacia la IA (son datos disciplinarios): se escriben al
// abrirla, pero la lectura solo dice la falta del convenio y en qué punto está.

const LLAVE_SAN_ABRIR = '/disciplina/abrir';
const LLAVE_SAN_APROBAR = '/disciplina/aprobar';
const LLAVE_SAN_CARTA = '/disciplina/carta';
const GRAVEDADES = Object.keys(sanciones.GRAVEDAD);
const etiquetaGravedad = g => ((sanciones.GRAVEDAD[g] || {}).etiqueta || g || '').toLowerCase();
const sancionLegible = s => `la sanción ${s.id} de ${conFicha(s.nombre, s.conductor_id)}`;
const medidaLegible = (medida, dias) => (medida === 'suspension'
  ? `suspensión de empleo y sueldo de ${plural(Number(dias), 'día', 'días')}` : 'amonestación por escrito');

herramientas.push({
  nombre: 'abrir_sancion',
  titulo: 'Abrir una sanción',
  descripcion: 'Abre a mano una falta del art. 39 del convenio (lo de «Nueva sanción» de /disciplina): la persona (conductor_id de '
    + 'buscar_persona), la falta (regla: un código de catalogo_faltas; u «otra», con gravedad y su descripción en falta), el día de los hechos '
    + '(hoy o antes) y qué pasó (hechos: es lo que dirá la carta, escrito para la persona). Las pruebas (fotos, capturas, el parte) pueden '
    + 'ir como fichero_ids de subidas. Queda «Por aprobar» y le nace la tarea a quien aprueba sanciones: no se le comunica nada a la persona. '
    + 'Hace falta la llave «Sanciones · abrir». No aprueba ni manda la carta. ' + AL_CONFIRMAR,
  ruta: ['POST', '/disciplina/api/sancion'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_SAN_ABRIR, 'POST'),
  entrada: {
    type: 'object',
    properties: {
      conductor_id: { type: 'integer', minimum: 1, description: 'La ficha de la persona.' },
      regla: { type: 'string', maxLength: 20, description: 'El código de la falta en catalogo_faltas (p. ej. PERS_USE). Sin él, gravedad y falta.' },
      gravedad: { type: 'string', enum: GRAVEDADES, description: 'Solo si no hay regla: LEVE, GRAVE o MUY_GRAVE.' },
      falta: { type: 'string', minLength: 5, maxLength: 400, description: 'Solo si no hay regla: la falta, en una frase.' },
      fecha_hechos: { type: 'string', format: 'date', description: 'El día de los hechos, AAAA-MM-DD (hoy o antes).' },
      hechos: { type: 'string', minLength: 10, maxLength: 4000, description: 'Qué pasó: lo que dirá la carta.' },
      fichero_ids: { type: 'array', items: { type: 'integer', minimum: 1 }, maxItems: 5, uniqueItems: true,
        description: 'Las pruebas (fotos, capturas, el parte), de pedir_enlace_subida.' },
    },
    required: ['conductor_id', 'fecha_hechos', 'hechos'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    if (args.regla && (args.gravedad || args.falta)) throw fallo('Con regla, la gravedad y la falta las pone el catálogo: no las des.');
    const c = await servicio(() => sanciones.comprobarCrear({ conductorId: args.conductor_id, regla: args.regla, gravedad: args.gravedad,
      falta: args.falta, fechaHechos: args.fecha_hechos, hechos: args.hechos }, enPantalla(quien)));
    const pruebas = [];
    for (const id of args.fichero_ids || []) pruebas.push(await verFichero(id, quien));
    const f = c.falta;
    return {
      resumen: encajar(`Abrir una sanción a ${conFicha(c.persona.nombre, c.persona.id)}: falta ${etiquetaGravedad(f.gravedad)}${f.articulo ? ` (${f.articulo})` : ''}, «`,
        f.falta, `», hechos del ${dmy(args.fecha_hechos)}${pruebas.length ? ` con ${plural(pruebas.length, 'prueba', 'pruebas')}` : ''}: pasa a quien aprueba; no se le comunica nada.`),
      detalle: sinVacios({ persona: c.persona.nombre, falta: f.falta, gravedad: etiquetaGravedad(f.gravedad), articulo: f.articulo,
        horquilla: c.horquilla, fecha_hechos: args.fecha_hechos, pruebas: pruebas.length ? pruebas.map(p => p.nombre) : null }),
      datos: sinVacios({ conductorId: args.conductor_id, regla: args.regla || null, gravedad: args.regla ? null : args.gravedad,
        falta: args.regla ? null : args.falta, fechaHechos: args.fecha_hechos, hechos: args.hechos, ficheros: pruebas.map(p => p.id) }),
    };
  },
  async ejecutar(datos, quien) {
    const q = enPantalla(quien);
    const r = await servicio(() => sanciones.crear({ conductorId: datos.conductorId, regla: datos.regla, gravedad: datos.gravedad,
      falta: datos.falta, fechaHechos: datos.fechaHechos, hechos: datos.hechos }, q));
    const avisos = [];
    for (const id of datos.ficheros || []) {
      const a = await subirFichero(id, quien, f => sanciones.adjuntarPrueba(r.id, f, q));
      if (a) avisos.push(a);
    }
    return sinVacios({
      hecho: `Sanción ${r.id} abierta: queda por aprobar${(datos.ficheros || []).length ? `, con ${plural(datos.ficheros.length - avisos.length, 'prueba', 'pruebas')}` : ''}.`,
      id: Number(r.id), enlace: `/disciplina#${r.id}`, aviso: avisos.length ? avisos.join(' ') : null,
    });
  },
});

herramientas.push({
  nombre: 'abrir_propuesta_sancion',
  titulo: 'Abrir una falta que propuso el ERP',
  descripcion: 'Abre una falta que propuso el ERP (las ausencias injustificadas del mes o la reincidencia): pasa a «Por aprobar» y le nace '
    + 'la tarea a quien aprueba sanciones. Los hechos ya vienen escritos; si hay que corregirlos, en hechos. Para no abrirla, '
    + 'descartar_sancion. Hace falta la llave «Sanciones · abrir». No aprueba nada ni se le comunica a la persona. ' + AL_CONFIRMAR,
  ruta: ['POST', '/disciplina/api/sancion/:id/abrir'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_SAN_ABRIR, 'POST'),
  entrada: {
    type: 'object',
    properties: {
      id: { type: 'integer', minimum: 1, description: 'La sanción propuesta (de ver_sanciones).' },
      hechos: { type: 'string', minLength: 10, maxLength: 4000, description: 'Solo para corregir los hechos que escribió el ERP.' },
    },
    required: ['id'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const s = await servicio(() => sanciones.comprobarAbrir(String(args.id), { hechos: args.hechos }, enPantalla(quien)));
    return {
      resumen: encajar(`Abrir la falta ${etiquetaGravedad(s.gravedad)} que propuso el ERP: `, sancionLegible(s),
        `, hechos del ${dmy(s.fecha_hechos)}${args.hechos ? ', con los hechos corregidos' : ''}: pasa a quien aprueba; no se le comunica nada.`),
      detalle: sinVacios({ sancion: Number(s.id), falta: s.falta, gravedad: etiquetaGravedad(s.gravedad), articulo: s.articulo,
        horquilla: sanciones.horquilla(s.gravedad) }),
      datos: sinVacios({ id: Number(s.id), hechos: args.hechos || null }),
    };
  },
  async ejecutar(datos, quien) {
    await servicio(() => sanciones.abrir(String(datos.id), { hechos: datos.hechos || '' }, enPantalla(quien)));
    return { hecho: `Sanción ${datos.id} abierta: queda por aprobar.`, enlace: `/disciplina#${datos.id}` };
  },
});

herramientas.push({
  nombre: 'aprobar_sancion',
  titulo: 'Aprobar una sanción',
  descripcion: 'Aprueba una sanción «Por aprobar» dentro de la horquilla del convenio: leve, amonestación por escrito o suspensión de '
    + 'empleo y sueldo de 1 a 2 días; grave, suspensión de 3 a 30; muy grave, de 31 a 60 (el despido va aparte, con Legal). Desde ahí corre '
    + 'el plazo para comunicarla (días hábiles de Parámetros) y le nace a RR. HH. la tarea de la carta. Aquí no se le comunica nada a la '
    + 'persona ni se le pone la suspensión: eso pasa al cerrarse su carta en Firmas. Hace falta la llave «Sanciones · aprobar». ' + AL_CONFIRMAR,
  ruta: ['POST', '/disciplina/api/sancion/:id/aprobar'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_SAN_APROBAR, 'POST'),
  entrada: {
    type: 'object',
    properties: {
      id: { type: 'integer', minimum: 1, description: 'La sanción (de ver_sanciones).' },
      medida: { type: 'string', enum: Object.keys(sanciones.MEDIDAS), description: 'amonestacion (solo en las leves) o suspension.' },
      dias: { type: 'integer', minimum: 1, maximum: 60, description: 'Con suspension: los días, dentro de la horquilla.' },
      nota: { type: 'string', maxLength: 2000, description: 'Una nota de la decisión (queda en la sanción y en el libro).' },
    },
    required: ['id', 'medida'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    if (args.medida === 'amonestacion' && args.dias) throw fallo('Una amonestación no lleva días.');
    const c = await servicio(() => sanciones.comprobarAprobar(String(args.id), { medida: args.medida, dias: args.dias }, enPantalla(quien)));
    const s = c.sancion;
    return {
      resumen: encajar('Aprobar ', sancionLegible(s),
        ` (falta ${etiquetaGravedad(s.gravedad)}): ${medidaLegible(args.medida, c.dias)}; hay que comunicarla antes del ${dmy(c.comunicarAntes)} y le nace la carta a RR. HH.`),
      detalle: sinVacios({ sancion: Number(s.id), falta: s.falta, gravedad: etiquetaGravedad(s.gravedad), articulo: s.articulo,
        medida: sanciones.MEDIDAS[args.medida], dias: c.dias, comunicar_antes: c.comunicarAntes, horquilla: sanciones.horquilla(s.gravedad) }),
      datos: sinVacios({ id: Number(s.id), medida: args.medida, dias: c.dias, nota: corto(args.nota, 2000) || null }),
    };
  },
  async ejecutar(datos, quien) {
    const r = await servicio(() => sanciones.aprobar(String(datos.id), { medida: datos.medida, dias: datos.dias, nota: datos.nota || '' }, enPantalla(quien)));
    return { hecho: `Sanción ${datos.id} aprobada: hay que comunicarla antes del ${dmy(r.comunicarAntes)}.`, comunicar_antes: r.comunicarAntes,
      enlace: `/disciplina#${datos.id}` };
  },
});

herramientas.push({
  nombre: 'descartar_sancion',
  titulo: 'Descartar una sanción',
  descripcion: 'Descarta una sanción, con su motivo: una propuesta del ERP (lo hace quien abre sanciones) o una abierta o aprobada sin '
    + 'carta (lo hace quien las aprueba). Una con la carta en firma o ya comunicada no se descarta. Queda cerrada sin sanción. '
    + AL_CONFIRMAR,
  ruta: ['POST', '/disciplina/api/sancion/:id/descartar'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_SAN_ABRIR, 'POST') || q.puede(LLAVE_SAN_APROBAR, 'POST'),
  entrada: {
    type: 'object',
    properties: {
      id: { type: 'integer', minimum: 1, description: 'La sanción (de ver_sanciones).' },
      motivo: { type: 'string', minLength: 3, maxLength: 2000, description: 'Por qué se descarta.' },
    },
    required: ['id', 'motivo'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const motivo = corto(args.motivo, 2000);
    const s = await servicio(() => sanciones.comprobarDescartar(String(args.id), { nota: motivo }, enPantalla(quien)));
    const estaba = (sanciones.ESTADOS[s.estado] || {}).etiqueta || s.estado;
    return {
      resumen: encajar(`Descartar ${sancionLegible(s)} («${estaba}»): queda cerrada sin sanción. Motivo: «`, motivo, '».'),
      detalle: { sancion: Number(s.id), estado_antes: estaba, motivo },
      datos: { id: Number(s.id), motivo },
    };
  },
  async ejecutar(datos, quien) {
    await servicio(() => sanciones.descartar(String(datos.id), { nota: datos.motivo }, enPantalla(quien)));
    return { hecho: `Sanción ${datos.id} descartada.`, enlace: `/disciplina#${datos.id}` };
  },
});

herramientas.push({
  nombre: 'mandar_carta_sancion',
  titulo: 'Mandar la carta de una sanción a Firmas',
  descripcion: 'Prepara la carta de una sanción aprobada y la mete en la cola de Firmas como «Carta de sanción» (plantilla de YouTrust con '
    + 'código por SMS): si es una suspensión, con sus fechas (desde y hasta; empieza hoy o después). Si quien la manda tiene además la llave '
    + '«Firmas · aprobar», queda aprobada allí a la vez (si a la ficha le falta el email o el móvil, se queda por aprobar y se dice). La firma '
    + 'la manda después el agente por YouTrust: aquí no sale nada. Al cerrarse la firma, la sanción queda comunicada y la suspensión entra en '
    + 'su ficha. Hace falta la llave «Sanciones · carta». ' + AL_CONFIRMAR,
  ruta: ['POST', '/disciplina/api/sancion/:id/carta'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_SAN_CARTA, 'POST'),
  entrada: {
    type: 'object',
    properties: {
      id: { type: 'integer', minimum: 1, description: 'La sanción aprobada (de ver_sanciones).' },
      desde: { type: 'string', format: 'date', description: 'Solo la suspensión: el primer día, AAAA-MM-DD.' },
      hasta: { type: 'string', format: 'date', description: 'Solo la suspensión: el último día, AAAA-MM-DD.' },
    },
    required: ['id'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const c = await servicio(() => sanciones.comprobarCarta(String(args.id), { desde: args.desde, hasta: args.hasta }, enPantalla(quien)));
    const s = c.sancion;
    if (s.medida !== 'suspension' && (args.desde || args.hasta)) throw fallo('Una amonestación no lleva fechas.');
    const fechas = s.medida === 'suspension' ? ` del ${dmy(args.desde)} al ${dmy(args.hasta)}` : '';
    const queda = c.aprobaraEnFirmas ? 'queda aprobada a tu nombre, por enviar (la manda el agente)' : 'queda por aprobar en Firmas';
    return {
      resumen: encajar('Mandar a la cola de Firmas la carta de ', sancionLegible(s),
        ` (${medidaLegible(s.medida, s.dias)}${fechas}): ${queda}; aquí no sale nada.`),
      detalle: sinVacios({ sancion: Number(s.id), medida: sanciones.MEDIDAS[s.medida], dias: s.dias,
        desde: s.medida === 'suspension' ? args.desde : null, hasta: s.medida === 'suspension' ? args.hasta : null,
        comunicar_antes: s.comunicar_antes, aviso_nomina: c.avisoNomina }),
      datos: sinVacios({ id: Number(s.id), desde: s.medida === 'suspension' ? args.desde : null, hasta: s.medida === 'suspension' ? args.hasta : null }),
    };
  },
  async ejecutar(datos, quien) {
    const r = await servicio(() => sanciones.mandarAFirma(String(datos.id), { desde: datos.desde, hasta: datos.hasta }, enPantalla(quien)));
    return sinVacios({
      hecho: `Carta de la sanción ${datos.id} en la cola de Firmas (envío ${r.firmaId})${r.aprobada ? ', aprobada: la manda el agente' : ''}.`,
      firma_id: Number(r.firmaId), aprobada: r.aprobada, falta: r.aprobada ? null : corto(r.falta, 300), enlace: `/firmas#${r.firmaId}`,
    });
  },
});

const PENDIENTES_SANCION = ['propuesta', 'abierta', 'aprobada', 'en_firma'];
function sancionPublica(s) {
  return sinVacios({
    id: Number(s.id), estado: s.estado, estado_etiqueta: (sanciones.ESTADOS[s.estado] || {}).etiqueta,
    persona: sinVacios({ conductor_id: Number(s.conductor_id), nombre: s.nombre, legajo: s.legajo }),
    falta: corto(s.falta, 200), regla: s.regla, gravedad: etiquetaGravedad(s.gravedad), articulo: s.articulo,
    origen: s.origen === 'propuesta' ? 'propuesta por el ERP' : 'abierta a mano', fecha_hechos: s.fecha_hechos, prescribe: s.prescribe,
    medida: s.medida ? sanciones.MEDIDAS[s.medida] : null, dias: s.dias, comunicar_antes: s.comunicar_antes,
    suspension_desde: s.suspension_desde, suspension_hasta: s.suspension_hasta,
    carta: s.firma_envio_id ? sinVacios({ envio_firma: Number(s.firma_envio_id), estado: s.firma_estado }) : null,
    pruebas: s.pruebas || null, abierta_por: s.abierta_por_nombre, aprobada_por: s.aprobada_por_nombre,
    enlace: `/disciplina#${s.id}`,
  });
}

herramientas.push({
  nombre: 'ver_sanciones',
  titulo: 'Ver las sanciones',
  descripcion: 'Las faltas y sanciones de /disciplina: sin id, las pendientes (propuestas por el ERP, por aprobar, carta por preparar y carta '
    + 'en firma) o las de una persona (conductor_id) o unos estados; con id, una, con su horquilla y el aviso de nómina. Da la falta del '
    + 'convenio, la gravedad, los días, los plazos y en qué punto está, pero NO los hechos ni las notas (son datos disciplinarios: se leen en '
    + 'la pantalla). No cambia nada.',
  ruta: ['GET', '/disciplina/api/lista'],
  entrada: {
    type: 'object',
    properties: {
      id: { type: 'integer', minimum: 1, description: 'Una sanción concreta.' },
      conductor_id: { type: 'integer', minimum: 1, description: 'Las de una persona (todas, en cualquier estado salvo que se diga).' },
      estado: { type: 'array', items: { type: 'string', enum: Object.keys(sanciones.ESTADOS) }, uniqueItems: true,
        description: `Filtrar por estado: ${Object.entries(sanciones.ESTADOS).map(([k, v]) => `${k} (${v.etiqueta})`).join(', ')}.` },
      limite: { type: 'integer', minimum: 1, maximum: 100, default: 30 },
    },
    additionalProperties: false,
  },
  async ejecutar(args, quien) {
    const q = enPantalla(quien);
    if (args.id) {
      let s;
      try { s = await sanciones.ficha(String(args.id), q); } catch (e) {
        if (e && Number(e.status) === 404) throw fallo(`No hay ninguna sanción con el id ${args.id}`);
        throw deServicio(e);
      }
      return { sancion: sinVacios({ ...sancionPublica(s), horquilla: s.horquilla, aviso_nomina: s.avisoNomina,
        otras_de_la_persona: (s.historial || []).length || null }) };
    }
    const l = await servicio(() => sanciones.lista(q));
    const todos = Object.keys(sanciones.ESTADOS);
    const estados = estadosPedidos(args.estado, todos, args.conductor_id ? todos : PENDIENTES_SANCION);
    const filas = (l.filas || []).filter(s => estados.includes(s.estado) && (!args.conductor_id || Number(s.conductor_id) === args.conductor_id))
      .map(sancionPublica);
    const rec = recortar(filas, args.limite || 30);
    const r = { filtro: sinVacios({ estados, conductor_id: args.conductor_id }), total: rec.total, recortada: rec.recortada, sanciones: rec.filas };
    if (hastaQueQuepa(r, r.sanciones)) r.recortada = true;
    return r;
  },
});

herramientas.push({
  nombre: 'catalogo_faltas',
  titulo: 'El catálogo de faltas del convenio',
  descripcion: 'Las faltas del art. 39 del convenio que se pueden abrir con abrir_sancion: su código (regla), su gravedad, su artículo, '
    + 'la falta en palabras y la horquilla de la sanción. Para una falta que no está, se abre con gravedad y falta. No cambia nada.',
  ruta: ['GET', '/disciplina/api/catalogo'],
  puedeUsar: q => q.puede(LLAVE_SAN_ABRIR, 'POST'),
  entrada: { type: 'object', properties: {}, additionalProperties: false },
  async ejecutar(args, quien) {
    const c = await servicio(() => sanciones.catalogo(enPantalla(quien)));
    return { faltas: (c.reglas || []).map(r => sinVacios({ regla: r.codigo, gravedad: etiquetaGravedad(r.gravedad), articulo: r.articulo,
      falta: corto(r.falta, 300), horquilla: r.horquilla })) };
  },
});

// ════════════════════════════════════════════════════════════════════════════
// FINIQUITOS (/finiquitos)
// ════════════════════════════════════════════════════════════════════════════
// Diana revisa («Finiquitos · revisar»), Ignacio aprueba («Finiquitos ·
// aprobar»). Aprobar SALE FUERA: el PDF y el Excel van por correo a la gestoría
// (o a la ETT). Son datos de nómina: los importes no salen hacia la IA.

const LLAVE_FIN_REVISAR = '/finiquitos/revisar';
const LLAVE_FIN_APROBAR = '/finiquitos/aprobar';
const finiquitoLegible = f => `el finiquito de ${conFicha(f.nombre, f.conductor_id)} (baja el ${dmy(f.fecha_baja)})`;

herramientas.push({
  nombre: 'recalcular_finiquito',
  titulo: 'Preparar o recalcular un finiquito',
  descripcion: 'Prepara el finiquito de quien se fue (el botón «Finiquito» de su ficha) o, si ya lo tiene sin aprobar, lo recalcula con '
    + 'los datos de hoy (vacaciones, recaudación, extras y descuentos, cada uno de su módulo): queda «Por revisar» y le nace la tarea a '
    + 'quien revisa. Sin fecha_baja, la última baja que ya llegó. Uno aprobado ya no se recalcula. Hace falta la llave «Finiquitos · '
    + 'revisar». No manda nada. ' + AL_CONFIRMAR,
  ruta: ['POST', '/finiquitos/api/preparar'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_FIN_REVISAR, 'POST'),
  entrada: {
    type: 'object',
    properties: {
      conductor_id: { type: 'integer', minimum: 1, description: 'La ficha de quien se fue.' },
      fecha_baja: { type: 'string', format: 'date', description: 'La baja de la que es (si tuvo varias), AAAA-MM-DD.' },
    },
    required: ['conductor_id'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const c = await servicio(() => finiquitos.comprobarPreparar(args.conductor_id, { fechaBaja: args.fecha_baja || null }, enPantalla(quien)));
    const p = c.persona;
    const quien_ = `el finiquito de ${conFicha(p.nombre, p.conductorId)} (baja el ${dmy(p.baja)}${p.tipo === 'ett' ? ', ETT' : ''})`;
    return {
      resumen: encajar(c.ya ? 'Recalcular con los datos de hoy ' : 'Preparar ', quien_,
        c.ya ? ': vuelve a «Por revisar».' : ': se calcula y queda «Por revisar»; nace la tarea de revisarlo.'),
      detalle: sinVacios({ persona: p.nombre, baja: p.baja, tipo: p.tipo, finiquito: c.ya ? Number(c.ya.id) : null,
        estado_antes: c.ya ? (finiquitos.ESTADOS[c.ya.estado] || {}).etiqueta : null }),
      datos: { conductorId: args.conductor_id, fechaBaja: p.baja },
    };
  },
  async ejecutar(datos, quien) {
    const r = await servicio(() => finiquitos.preparar(datos.conductorId, { fechaBaja: datos.fechaBaja }, enPantalla(quien)));
    return { hecho: `Finiquito ${r.id} ${r.nuevo ? 'preparado' : 'recalculado'}: queda por revisar.`, id: Number(r.id), enlace: `/finiquitos#${r.id}` };
  },
});

herramientas.push({
  nombre: 'revisar_finiquito',
  titulo: 'Dar un finiquito por revisado',
  descripcion: 'Da por revisado un finiquito «Por revisar» (el de Diana): pasa a «Por aprobar» y le nace la tarea a quien aprueba. Si algún '
    + 'concepto no se pudo calcular, antes hay que recalcularlo (recalcular_finiquito). Hace falta la llave «Finiquitos · revisar». No '
    + 'aprueba ni manda nada. ' + AL_CONFIRMAR,
  ruta: ['POST', '/finiquitos/api/finiquito/:id/revisar'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_FIN_REVISAR, 'POST'),
  entrada: {
    type: 'object',
    properties: {
      id: { type: 'integer', minimum: 1, description: 'El finiquito (de ver_finiquitos).' },
      nota: { type: 'string', maxLength: 2000, description: 'Una nota para quien lo aprueba.' },
    },
    required: ['id'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const f = await servicio(() => finiquitos.comprobarRevisar(String(args.id), enPantalla(quien)));
    return {
      resumen: encajar('Dar por revisado ', finiquitoLegible(f), ': pasa a quien aprueba finiquitos; no se manda nada.'),
      detalle: sinVacios({ finiquito: Number(f.id), destino: f.resumen && f.resumen.destino }),
      datos: { id: Number(f.id), nota: corto(args.nota, 2000) || null },
    };
  },
  async ejecutar(datos, quien) {
    await servicio(() => finiquitos.revisar(String(datos.id), { nota: datos.nota || '' }, enPantalla(quien)));
    return { hecho: `Finiquito ${datos.id} revisado: queda por aprobar.`, enlace: `/finiquitos#${datos.id}` };
  },
});

herramientas.push({
  nombre: 'aprobar_finiquito',
  titulo: 'Aprobar un finiquito',
  descripcion: 'Aprueba un finiquito revisado (el de Ignacio). Al aprobarlo, solo: se guarda su PDF en los documentos de la persona, SE '
    + 'MANDA POR CORREO el PDF y el Excel de las variables a la gestoría (los de plantilla propia) o a la ETT (los de ETT), con el correo de '
    + 'Parámetros, y entra en la cola de Firmas a falta del finiquito de la gestoría. Sin correo en Parámetros queda «aprobado, sin enviar». '
    + 'Aprobado ya no se recalcula. Hace falta la llave «Finiquitos · aprobar». ' + AL_CONFIRMAR,
  ruta: ['POST', '/finiquitos/api/finiquito/:id/aprobar'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_FIN_APROBAR, 'POST'),
  entrada: {
    type: 'object',
    properties: { id: { type: 'integer', minimum: 1, description: 'El finiquito revisado (de ver_finiquitos).' } },
    required: ['id'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const c = await servicio(() => finiquitos.comprobarAprobar(String(args.id), enPantalla(quien)));
    const f = c.finiquito;
    const a = f.tipo === 'ett' ? 'la ETT' : 'la gestoría';
    const correo = c.correo
      ? `se le manda por correo a ${a} (${corto(c.correo, 60)}) con el PDF y el Excel`
      : `no hay correo de ${a} en Parámetros: quedará «aprobado, sin enviar»`;
    return {
      resumen: encajar('Aprobar ', finiquitoLegible(f), `: ${correo}; el PDF va a sus documentos y entra en la cola de Firmas.`),
      detalle: sinVacios({ finiquito: Number(f.id), tipo: f.tipo, destino: f.resumen && f.resumen.destino, correo: c.correo || null,
        revisado_por: f.revisado_por_nombre }),
      datos: { id: Number(f.id) },
    };
  },
  async ejecutar(datos, quien) {
    const r = await servicio(() => finiquitos.aprobar(String(datos.id), enPantalla(quien)));
    const aviso = r.aviso || {};
    return sinVacios({
      hecho: aviso.enviado ? `Finiquito ${datos.id} aprobado y mandado a ${aviso.a}.` : `Finiquito ${datos.id} aprobado, sin enviar: ${corto(aviso.motivo, 200)}.`,
      estado: r.estado, enlace: `/finiquitos#${datos.id}`,
    });
  },
});

herramientas.push({
  nombre: 'devolver_finiquito',
  titulo: 'Devolver un finiquito a revisión',
  descripcion: 'Devuelve a «Por revisar» un finiquito que estaba por aprobar, diciendo qué hay que mirar otra vez: le vuelve a nacer la '
    + 'tarea a quien revisa. Hace falta la llave «Finiquitos · aprobar». No manda nada. ' + AL_CONFIRMAR,
  ruta: ['POST', '/finiquitos/api/finiquito/:id/devolver'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_FIN_APROBAR, 'POST'),
  entrada: {
    type: 'object',
    properties: {
      id: { type: 'integer', minimum: 1, description: 'El finiquito (de ver_finiquitos).' },
      motivo: { type: 'string', minLength: 3, maxLength: 2000, description: 'Qué hay que mirar otra vez.' },
    },
    required: ['id', 'motivo'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const motivo = corto(args.motivo, 2000);
    const f = await servicio(() => finiquitos.comprobarDevolver(String(args.id), { nota: motivo }, enPantalla(quien)));
    return {
      resumen: encajar(`Devolver a revisión ${finiquitoLegible(f)}: «`, motivo, '».'),
      detalle: { finiquito: Number(f.id), motivo },
      datos: { id: Number(f.id), motivo },
    };
  },
  async ejecutar(datos, quien) {
    await servicio(() => finiquitos.devolver(String(datos.id), { nota: datos.motivo }, enPantalla(quien)));
    return { hecho: `Finiquito ${datos.id} devuelto a revisión.`, enlace: `/finiquitos#${datos.id}` };
  },
});

herramientas.push({
  nombre: 'anular_finiquito',
  titulo: 'Anular un finiquito',
  descripcion: 'Anula un finiquito que no procede (una baja que se anuló, uno repetido), con su motivo. Uno firmado no se anula. Si ya se '
    + 'mandó a la gestoría, el correo no se recoge: avísales. Hace falta la llave «Finiquitos · revisar». ' + AL_CONFIRMAR,
  ruta: ['POST', '/finiquitos/api/finiquito/:id/anular'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_FIN_REVISAR, 'POST'),
  entrada: {
    type: 'object',
    properties: {
      id: { type: 'integer', minimum: 1, description: 'El finiquito (de ver_finiquitos).' },
      motivo: { type: 'string', minLength: 3, maxLength: 2000, description: 'Por qué se anula.' },
    },
    required: ['id', 'motivo'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const motivo = corto(args.motivo, 2000);
    const f = await servicio(() => finiquitos.comprobarAnular(String(args.id), { nota: motivo }, enPantalla(quien)));
    const ojo = f.estado === 'enviado' ? ' Ya se mandó a la gestoría: el correo no se recoge.' : '';
    return {
      resumen: encajar(`Anular ${finiquitoLegible(f)}: «`, motivo, `».${ojo}`),
      detalle: { finiquito: Number(f.id), estado_antes: (finiquitos.ESTADOS[f.estado] || {}).etiqueta || f.estado, motivo },
      datos: { id: Number(f.id), motivo },
    };
  },
  async ejecutar(datos, quien) {
    await servicio(() => finiquitos.anular(String(datos.id), { nota: datos.motivo }, enPantalla(quien)));
    return { hecho: `Finiquito ${datos.id} anulado.`, enlace: `/finiquitos#${datos.id}` };
  },
});

const PENDIENTES_FINIQUITO = ['borrador', 'revisado', 'aprobado', 'enviado'];
function finiquitoPublico(f) {
  const errores = ((f.resumen && f.resumen.conceptos) || []).filter(c => c.error).map(c => c.titulo);
  return sinVacios({
    id: Number(f.id), estado: f.estado, estado_etiqueta: (finiquitos.ESTADOS[f.estado] || {}).etiqueta,
    persona: sinVacios({ conductor_id: Number(f.conductor_id), nombre: f.nombre, legajo: f.legajo }),
    fecha_baja: f.fecha_baja, tipo: f.tipo === 'ett' ? `ETT${f.ett_nombre ? ` (${f.ett_nombre})` : ''}` : 'plantilla propia',
    va_a: f.resumen && f.resumen.destino, conceptos_sin_calcular: errores.length ? errores : null,
    calculado: iso(f.calculado), revisado: iso(f.revisado), revisado_por: f.revisado_por_nombre,
    aprobado: iso(f.aprobado), aprobado_por: f.aprobado_por_nombre, enviado: iso(f.enviado), enviado_a: f.enviado_a,
    sin_enviar_porque: f.estado === 'aprobado' ? corto(f.envio_nota, 200) : null, firmado: iso(f.firmado),
    enlace: `/finiquitos#${f.id}`,
  });
}

herramientas.push({
  nombre: 'ver_finiquitos',
  titulo: 'Ver los finiquitos',
  descripcion: 'Los finiquitos de /finiquitos: sin id, los que están en marcha (por revisar, por aprobar, aprobados sin enviar y enviados '
    + 'sin firmar) o los de una persona; con id, uno. Dice en qué punto está, adónde va (gestoría o ETT), quién lo revisó y aprobó y qué '
    + 'conceptos no se pudieron calcular. NO da los importes ni los días (son datos de nómina: se ven en la pantalla). No cambia nada.',
  ruta: ['GET', '/finiquitos/api/lista'],
  entrada: {
    type: 'object',
    properties: {
      id: { type: 'integer', minimum: 1, description: 'Un finiquito concreto.' },
      conductor_id: { type: 'integer', minimum: 1, description: 'Los de una persona (en cualquier estado salvo que se diga).' },
      estado: { type: 'array', items: { type: 'string', enum: Object.keys(finiquitos.ESTADOS) }, uniqueItems: true,
        description: `Filtrar: ${Object.entries(finiquitos.ESTADOS).map(([k, v]) => `${k} (${v.etiqueta})`).join(', ')}.` },
      limite: { type: 'integer', minimum: 1, maximum: 100, default: 30 },
    },
    additionalProperties: false,
  },
  async ejecutar(args, quien) {
    const q = enPantalla(quien);
    if (args.id) {
      let f;
      try { f = await finiquitos.ficha(String(args.id), q); } catch (e) {
        if (e && Number(e.status) === 404) throw fallo(`No hay ningún finiquito con el id ${args.id}`);
        throw deServicio(e);
      }
      return { finiquito: finiquitoPublico(f) };
    }
    const l = await servicio(() => finiquitos.lista(q));
    const todos = Object.keys(finiquitos.ESTADOS);
    const estados = estadosPedidos(args.estado, todos, args.conductor_id ? todos : PENDIENTES_FINIQUITO);
    const filas = (l.filas || []).filter(f => estados.includes(f.estado) && (!args.conductor_id || Number(f.conductor_id) === args.conductor_id))
      .map(finiquitoPublico);
    const rec = recortar(filas, args.limite || 30);
    const r = { filtro: sinVacios({ estados, conductor_id: args.conductor_id }), total: rec.total, recortada: rec.recortada, finiquitos: rec.filas };
    if (l.correoGestoria === false) r.aviso_gestoria = 'No hay correo de la gestoría en Parámetros: los aprobados se quedan sin enviar.';
    if (hastaQueQuepa(r, r.finiquitos)) r.recortada = true;
    return r;
  },
});

// ════════════════════════════════════════════════════════════════════════════
// DESCUENTOS EN NÓMINA (/descuentos)
// ════════════════════════════════════════════════════════════════════════════
// Proponen Taller, Control y RR. HH. («Descuentos · proponer»; el efectivo
// también quien apunta la nómina en Recaudación) y aprueba quien tenga
// «Descuentos · aprobar», que también aplaza, anula y cierra el mes. Ningún
// descuento sin aprobar entra en la nómina. Aquí SÍ salen los importes: son lo
// que se decide.

const LLAVE_DES_PROPONER = '/descuentos/proponer';
const LLAVE_DES_APROBAR = '/descuentos/aprobar';
const LLAVE_RECAUDACION = '/recaudacion/nomina';
const ORIGENES_A_MANO = Object.keys(descuentos.ORIGENES).filter(o => o !== 'km');
const descuentoLegible = d => `el descuento ${d.id} de ${conFicha(d.nombre, d.conductor_id)} (${(descuentos.ORIGENES[d.origen] || {}).etiqueta || d.origen}`
  + `, ${euros(d.saldo != null ? d.saldo : d.importe)} por descontar)`;

herramientas.push({
  nombre: 'proponer_descuento',
  titulo: 'Proponer un descuento en nómina',
  descripcion: 'Apunta un descuento en la nómina de una persona (lo de «Nuevo descuento» de /descuentos): de dónde sale (efectivo sin '
    + 'entregar, siniestro por negligencia, sustracción de combustible u otro; los km salen solos del Banco de KM), el importe en euros, el '
    + 'día (por defecto hoy: decide el mes de nómina, que va del 26 al 25), el motivo y, si hay, las pruebas (fichero_ids: fotos, el ticket, '
    + 'el parte). Si quien lo apunta puede aprobar, sale ya aprobado (salvo el combustible, que pide el visto bueno de Legal); si no, queda '
    + 'por aprobar. Hace falta la llave «Descuentos · proponer» (el efectivo, también la de «Recaudación · nómina»). No le avisa a la '
    + 'persona. ' + AL_CONFIRMAR,
  ruta: ['POST', '/descuentos/api/descuento'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_DES_PROPONER, 'POST') || q.puede(LLAVE_RECAUDACION, 'POST'),
  entrada: {
    type: 'object',
    properties: {
      conductor_id: { type: 'integer', minimum: 1, description: 'La ficha de la persona.' },
      origen: { type: 'string', enum: ORIGENES_A_MANO, description: ORIGENES_A_MANO.map(o => `${o}: ${descuentos.ORIGENES[o].etiqueta}`).join('; ') },
      importe: { type: 'number', exclusiveMinimum: 0, maximum: 100000, description: 'En euros (p. ej. 45.5).' },
      fecha: { type: 'string', format: 'date', description: 'El día del hecho, AAAA-MM-DD (por defecto hoy).' },
      motivo: { type: 'string', minLength: 3, maxLength: 2000, description: 'Por qué se le descuenta.' },
      fichero_ids: { type: 'array', items: { type: 'integer', minimum: 1 }, maxItems: 5, uniqueItems: true,
        description: 'Las pruebas, de pedir_enlace_subida.' },
    },
    required: ['conductor_id', 'origen', 'importe', 'motivo'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const c = await servicio(() => descuentos.comprobarCrear({ conductorId: args.conductor_id, origen: args.origen, importe: args.importe,
      fecha: args.fecha, motivo: args.motivo }, enPantalla(quien)));
    const pruebas = [];
    for (const id of args.fichero_ids || []) pruebas.push(await verFichero(id, quien));
    const queda = c.estado === 'aprobado' ? 'sale ya aprobado (puedes aprobar)' : 'queda por aprobar';
    return {
      resumen: encajar(`Apuntar un descuento en nómina de ${euros(c.importe)} a ${conFicha(c.persona.nombre, c.persona.id)} por «`,
        `${c.etiqueta}: ${limpio(args.motivo, 200)}`, `», en la nómina de ${c.mes}${pruebas.length ? `, con ${plural(pruebas.length, 'prueba', 'pruebas')}` : ''}: ${queda}.`),
      detalle: sinVacios({ persona: c.persona.nombre, origen: c.etiqueta, importe: c.importe, fecha: c.fecha, nomina: c.mes,
        estado: c.estado === 'aprobado' ? 'Aprobado' : 'Por aprobar', motivo: limpio(args.motivo, 500),
        pruebas: pruebas.length ? pruebas.map(p => p.nombre) : null,
        aviso: args.origen === 'combustible' ? 'La sustracción de combustible no se aprueba sin el visto bueno de Legal.' : null }),
      datos: sinVacios({ conductorId: args.conductor_id, origen: args.origen, importe: c.importe, fecha: c.fecha, motivo: args.motivo,
        ficheros: pruebas.map(p => p.id) }),
    };
  },
  async ejecutar(datos, quien) {
    const q = enPantalla(quien);
    const r = await servicio(() => descuentos.crear({ conductorId: datos.conductorId, origen: datos.origen, importe: datos.importe,
      fecha: datos.fecha, motivo: datos.motivo }, q));
    const avisos = [];
    for (const id of datos.ficheros || []) {
      const a = await subirFichero(id, quien, f => descuentos.adjuntarPrueba(r.id, f, q));
      if (a) avisos.push(a);
    }
    return sinVacios({
      hecho: `Descuento ${r.id} de ${euros(datos.importe)} apuntado: ${r.estado === 'aprobado' ? 'aprobado' : 'queda por aprobar'}.`,
      id: Number(r.id), estado: r.estado, enlace: `/descuentos#${r.id}`, aviso: avisos.length ? avisos.join(' ') : null,
    });
  },
});

herramientas.push({
  nombre: 'aprobar_descuento',
  titulo: 'Aprobar un descuento en nómina',
  descripcion: 'Aprueba un descuento «Por aprobar»: entra en la nómina de su mes. Con «importe», se aprueba por esa cantidad y corrige la que '
    + 'se apuntó (por ejemplo, si en Recaudación se tecleó mal). La sustracción de combustible necesita el visto bueno de '
    + 'Legal (visto_legal: quién lo dio y cuándo). Hace falta la llave «Descuentos · aprobar». No descuenta nada todavía: eso es al cerrar '
    + 'el mes. ' + AL_CONFIRMAR,
  ruta: ['POST', '/descuentos/api/descuento/:id/aprobar'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_DES_APROBAR, 'POST'),
  entrada: {
    type: 'object',
    properties: {
      id: { type: 'integer', minimum: 1, description: 'El descuento (de ver_descuentos).' },
      importe: { type: 'number', exclusiveMinimum: 0, maximum: 100000, description: 'Opcional: el importe correcto en euros, si el apuntado está mal.' },
      visto_legal: { type: 'string', maxLength: 500, description: 'Solo el combustible: quién de Legal dio el visto bueno y cuándo.' },
      nota: { type: 'string', maxLength: 2000 },
    },
    required: ['id'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const d = await servicio(() => descuentos.comprobarAprobar(String(args.id), { vistoLegal: args.visto_legal, importe: args.importe }, enPantalla(quien)));
    return {
      resumen: encajar('Aprobar ', descuentoLegible(d),
        d.corregido ? `, corregido a ${euros(d.importeNuevo)}: entra en la nómina de ${d.mes}.` : `: entra en la nómina de ${d.mes}.`),
      detalle: sinVacios({ descuento: Number(d.id), importe: d.importe, importe_corregido: d.corregido ? d.importeNuevo : null,
        nomina: d.mes, motivo: limpio(d.motivo, 500), visto_legal: args.visto_legal || null }),
      datos: sinVacios({ id: Number(d.id), importe: d.corregido ? d.importeNuevo : null, vistoLegal: args.visto_legal || null,
        nota: corto(args.nota, 2000) || null }),
    };
  },
  async ejecutar(datos, quien) {
    const r = await servicio(() => descuentos.aprobar(String(datos.id),
      { vistoLegal: datos.vistoLegal || '', nota: datos.nota || '', importe: datos.importe == null ? null : datos.importe }, enPantalla(quien)));
    return { hecho: r && r.corregido ? `Descuento ${datos.id} aprobado por ${euros(r.importe)} (antes ${euros(r.antes)}).` : `Descuento ${datos.id} aprobado.`,
      enlace: `/descuentos#${datos.id}` };
  },
});

herramientas.push({
  nombre: 'aplazar_descuento',
  titulo: 'Aplazar un descuento en nómina',
  descripcion: 'Aplaza un descuento aprobado (sin tope): sin importe_este_mes, entero a la nómina siguiente; con él, este mes se le descuenta '
    + 'solo eso y el resto pasa al siguiente al cerrar el mes. Hace falta la llave «Descuentos · aprobar». ' + AL_CONFIRMAR,
  ruta: ['POST', '/descuentos/api/descuento/:id/aplazar'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_DES_APROBAR, 'POST'),
  entrada: {
    type: 'object',
    properties: {
      id: { type: 'integer', minimum: 1, description: 'El descuento (de ver_descuentos).' },
      importe_este_mes: { type: 'number', exclusiveMinimum: 0, maximum: 100000, description: 'Lo que sí se descuenta este mes (menos de lo que queda).' },
      nota: { type: 'string', maxLength: 2000 },
    },
    required: ['id'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const c = await servicio(() => descuentos.comprobarAplazar(String(args.id), { importe: args.importe_este_mes }, enPantalla(quien)));
    const d = c.descuento;
    const que = c.parte > 0
      ? `: este mes (${d.mes}) solo ${euros(c.parte)} y el resto (${euros(d.saldo - c.parte)}) a ${c.siguiente}.`
      : `: entero (${euros(d.saldo)}) a la nómina de ${c.siguiente}.`;
    return {
      resumen: encajar('Aplazar ', descuentoLegible(d), que),
      detalle: sinVacios({ descuento: Number(d.id), por_descontar: d.saldo, este_mes: c.parte || null, nomina: c.mes }),
      datos: sinVacios({ id: Number(d.id), importe: c.parte || null, nota: corto(args.nota, 2000) || null }),
    };
  },
  async ejecutar(datos, quien) {
    const r = await servicio(() => descuentos.aplazar(String(datos.id), { importe: datos.importe != null ? datos.importe : '', nota: datos.nota || '' }, enPantalla(quien)));
    return { hecho: `Descuento ${datos.id} aplazado${r.aDescontar ? `: este mes ${euros(r.aDescontar)}` : ` a la nómina de ${r.periodo}`}.`, enlace: `/descuentos#${datos.id}` };
  },
});

herramientas.push({
  nombre: 'anular_descuento',
  titulo: 'Anular un descuento en nómina',
  descripcion: 'Anula un descuento, con su motivo: quien aprueba, o quien lo propuso mientras siga por aprobar. Uno que ya tiene algo '
    + 'descontado no se anula (se aplaza o se deja que se descuente lo que queda). ' + AL_CONFIRMAR,
  ruta: ['POST', '/descuentos/api/descuento/:id/anular'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_DES_APROBAR, 'POST') || q.puede(LLAVE_DES_PROPONER, 'POST') || q.puede(LLAVE_RECAUDACION, 'POST'),
  entrada: {
    type: 'object',
    properties: {
      id: { type: 'integer', minimum: 1, description: 'El descuento (de ver_descuentos).' },
      motivo: { type: 'string', minLength: 3, maxLength: 2000, description: 'Por qué se anula.' },
    },
    required: ['id', 'motivo'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const motivo = corto(args.motivo, 2000);
    const d = await servicio(() => descuentos.comprobarAnular(String(args.id), { motivo }, enPantalla(quien)));
    return {
      resumen: encajar(`Anular ${descuentoLegible(d)}: no se le descontará. Motivo: «`, motivo, '».'),
      detalle: { descuento: Number(d.id), estado_antes: (descuentos.ESTADOS[d.estado] || {}).etiqueta || d.estado, motivo },
      datos: { id: Number(d.id), motivo },
    };
  },
  async ejecutar(datos, quien) {
    await servicio(() => descuentos.anular(String(datos.id), { motivo: datos.motivo }, enPantalla(quien)));
    return { hecho: `Descuento ${datos.id} anulado.`, enlace: `/descuentos#${datos.id}` };
  },
});

herramientas.push({
  nombre: 'cerrar_mes_descuentos',
  titulo: 'Cerrar los descuentos de un mes de nómina',
  descripcion: 'CIERRA LOS DESCUENTOS de una nómina (mes AAAA-MM, que va del 26 del anterior al 25): se descuenta lo aprobado o aplazado a '
    + 'ese mes (o su parte), lo que queda pasa al mes siguiente con su saldo, y el efectivo queda SALDADO EN RECAUDACIÓN (un movimiento '
    + '«nómina»). NO SE DESHACE. Hace falta la llave «Descuentos · aprobar». ' + AL_CONFIRMAR,
  ruta: ['POST', '/descuentos/api/cerrar-mes'],
  escribe: true,
  puedeUsar: q => q.puede(LLAVE_DES_APROBAR, 'POST'),
  entrada: {
    type: 'object',
    properties: { periodo: { type: 'string', pattern: '^\\d{4}-(0[1-9]|1[0-2])$', description: 'El mes de nómina, AAAA-MM.' } },
    required: ['periodo'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const c = await servicio(() => descuentos.comprobarCerrarMes({ periodo: args.periodo }, enPantalla(quien)));
    const extra = [c.efectivo ? `${c.efectivo} de efectivo saldan su deuda en Recaudación` : '', c.aplazaran ? `${c.aplazaran} pasan al mes siguiente con su saldo` : '']
      .filter(Boolean).join('; ');
    return {
      resumen: encajar(`Cerrar los descuentos de la nómina de ${c.mes}: se descuentan ${plural(c.descuentos, 'descuento', 'descuentos')} por ${euros(c.total)}`,
        extra ? ` (${extra})` : '', '. No se deshace.'),
      detalle: { nomina: c.mes, descuentos: c.descuentos, total: c.total, de_efectivo: c.efectivo, pasan_al_siguiente: c.aplazaran },
      datos: { periodo: args.periodo },
    };
  },
  async ejecutar(datos, quien) {
    const r = await servicio(() => descuentos.cerrarMes({ periodo: datos.periodo }, enPantalla(quien)));
    return { hecho: `Descuentos de ${datos.periodo} cerrados: ${r.descontados} descontados por ${euros(r.total)}${r.aplazados ? `, ${r.aplazados} con saldo al mes siguiente` : ''}.`,
      descontados: r.descontados, aplazados: r.aplazados, total: r.total };
  },
});

const PENDIENTES_DESCUENTO = ['pendiente', 'aprobado', 'aplazado'];
const descuentoPublico = d => sinVacios({
  id: Number(d.id), estado: d.estado, estado_etiqueta: (descuentos.ESTADOS[d.estado] || {}).etiqueta,
  persona: sinVacios({ conductor_id: Number(d.conductor_id), nombre: d.nombre, legajo: d.legajo, de_baja: d.de_alta === false ? true : null }),
  origen: (descuentos.ORIGENES[d.origen] || {}).etiqueta || d.origen, concepto_a3: d.concepto,
  importe: d.importe, por_descontar: d.saldo, este_mes: d.a_descontar, descontado: d.descontado || null,
  nomina: d.mes || d.periodo, periodo: d.periodo, fecha: d.fecha, motivo: limpio(d.motivo, 300),
  visto_legal: d.visto_legal ? true : null, pruebas: d.pruebas || null,
  propuesto_por: d.creado_por_nombre, aprobado_por: d.aprobado_por_nombre, enlace: `/descuentos#${d.id}`,
});

herramientas.push({
  nombre: 'ver_descuentos',
  titulo: 'Ver los descuentos en nómina',
  descripcion: 'Los descuentos de /descuentos: sin id, los vivos (por aprobar, aprobados y aplazados) o los de una persona o un mes de '
    + 'nómina; con id, uno, con lo que ya se le descontó. Da los importes, el mes de nómina, el motivo y quién lo propuso y aprobó. No '
    + 'cambia nada.',
  ruta: ['GET', '/descuentos/api/lista'],
  entrada: {
    type: 'object',
    properties: {
      id: { type: 'integer', minimum: 1, description: 'Un descuento concreto.' },
      conductor_id: { type: 'integer', minimum: 1, description: 'Los de una persona.' },
      periodo: { type: 'string', pattern: '^\\d{4}-(0[1-9]|1[0-2])$', description: 'Los de un mes de nómina, AAAA-MM.' },
      estado: { type: 'array', items: { type: 'string', enum: Object.keys(descuentos.ESTADOS) }, uniqueItems: true,
        description: `Filtrar: ${Object.entries(descuentos.ESTADOS).map(([k, v]) => `${k} (${v.etiqueta})`).join(', ')}.` },
      limite: { type: 'integer', minimum: 1, maximum: 100, default: 30 },
    },
    additionalProperties: false,
  },
  async ejecutar(args, quien) {
    const q = enPantalla(quien);
    if (args.id) {
      let d;
      try { d = await descuentos.ficha(String(args.id), q); } catch (e) {
        if (e && Number(e.status) === 404) throw fallo(`No hay ningún descuento con el id ${args.id}`);
        throw deServicio(e);
      }
      return { descuento: { ...descuentoPublico(d),
        aplicaciones: (d.aplicaciones || []).map(a => sinVacios({ nomina: a.periodo, importe: a.importe, cuando: iso(a.cuando), por: a.por })) } };
    }
    const l = await servicio(() => descuentos.lista(q));
    const todos = Object.keys(descuentos.ESTADOS);
    const estados = estadosPedidos(args.estado, todos, args.conductor_id || args.periodo ? todos : PENDIENTES_DESCUENTO);
    const filas = (l.filas || []).filter(d => estados.includes(d.estado)
      && (!args.conductor_id || Number(d.conductor_id) === args.conductor_id) && (!args.periodo || d.periodo === args.periodo)).map(descuentoPublico);
    const rec = recortar(filas, args.limite || 30);
    const r = { filtro: sinVacios({ estados, conductor_id: args.conductor_id, periodo: args.periodo }), mes_de_nomina_de_hoy: l.periodoActual,
      total: rec.total, recortada: rec.recortada, descuentos: rec.filas };
    if (hastaQueQuepa(r, r.descuentos)) r.recortada = true;
    return r;
  },
});

// ════════════════════════════════════════════════════════════════════════════
// LA TICKETERA DE RR. HH. (/ticketera)
// ════════════════════════════════════════════════════════════════════════════
// Lo que pide la gente por el formulario. Aquí, los tickets de la bandeja de
// RR. HH. (los de las otras bandejas, en las suyas). Con las MISMAS reglas que
// su controlador y su servicio:
//   · los de baja médica y los de nómina (cambio de cuenta, incidencia), solo
//     con su llave (ticketera.SENSIBLES): sin ella, para la IA no existen;
//   · cerrar uno de vacaciones es decidirlas: solo quien las aprueba;
//   · uno que abre una ausencia no se «aprueba»: se aplica (en su pantalla);
//   · cerrarlo pide decir en qué quedó.
// El texto que escribió el conductor, sus adjuntos, las observaciones y la
// resolución NO salen hacia la IA (pueden llevar salud o la cuenta): se leen en
// la bandeja. Lo que sí: el tipo, el estado, quién lo pide y las fechas.

const AREA_RRHH = 'RRHH';
const ESTADOS_TICKET = ['pendiente', 'en_curso', 'ejecutado', 'aprobado', 'rechazado', 'no_procede'];

/** Los tipos de ticket que esta persona no puede ver (los de salud y nómina sin su llave). */
function ticketsOcultos(quien) {
  const fuera = new Set();
  for (const s of ticketera.SENSIBLES) if (!quien.puede(s.clave, 'GET')) s.subtipos.forEach(x => fuera.add(x));
  return fuera;
}

/**
 * El ticket de RR. HH. por su código, si esta persona puede verlo y tocarlo.
 * Uno de salud o de nómina sin su llave es igual que uno que no existe.
 */
async function ticketDeRrhh(codigo, quien) {
  const t = await deTicketera(() => ticketera.porCodigo(codigo));
  if (!t || ticketsOcultos(quien).has(t.subtipoCodigo)) throw fallo(`No hay ningún ticket con el código ${corto(codigo, 40)} en tu bandeja de RR. HH.`);
  if (t.areaCodigo !== AREA_RRHH) throw fallo(`El ticket ${t.codigo} es de la bandeja de ${t.area}: aquí solo se cambian los de RR. HH.`);
  return t;
}
/**
 * Quién lo pide, sin datos de más: el nombre de la ficha o del usuario si está
 * identificado; si no, lo que escribió (tapado). Nunca su DNI ni su teléfono,
 * que es lo que la bandeja enseña cuando no hay otra cosa.
 */
const deQuien = t => (t.conductorId || t.usuarioId ? limpio(t.quien, 60) : (limpio(t.escribio, 60) || '(sin identificar)'));
const ticketLegible = t => `el ticket ${t.codigo} (${corto(t.subtipo, 40)} de ${deQuien(t)})`;

const CODIGO_TICKET = { type: 'string', minLength: 3, maxLength: 40, pattern: '^[A-Za-z]{1,6}-[0-9A-Za-z-]{1,32}$',
  description: 'El código del ticket, como sale en la bandeja (p. ej. RH-20261013-10650), de tickets_rrhh.' };

herramientas.push({
  nombre: 'cambiar_estado_ticket',
  titulo: 'Cambiar el estado de un ticket de RR. HH.',
  descripcion: 'Mueve un ticket de la bandeja de RR. HH. a otro estado: en_curso, o cerrarlo (ejecutado, aprobado, rechazado o no_procede) '
    + 'diciendo en qué quedó (resolucion; obligatoria al cerrar si no la tenía). Mismas reglas que la bandeja: un ticket de vacaciones solo '
    + 'lo cierra quien las aprueba; uno de vacaciones, baja o permiso no se «aprueba» (se aplica en su pantalla: esta herramienta no pone '
    + 'ausencias); los de baja médica y nómina, solo con su llave. Cerrar el ticket cierra también su tarea del tablero, y en uno de '
    + 'vacaciones el conductor ve la resolución en su portal. ' + AL_CONFIRMAR,
  ruta: ['POST', '/ticketera/estado'],
  escribe: true,
  entrada: {
    type: 'object',
    properties: {
      codigo: CODIGO_TICKET,
      estado: { type: 'string', enum: ESTADOS_TICKET, description: 'pendiente, en_curso, ejecutado, aprobado, rechazado o no_procede.' },
      resolucion: { type: 'string', maxLength: 2000, description: 'En qué quedó (al cerrar).' },
    },
    required: ['codigo', 'estado'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const t = await ticketDeRrhh(args.codigo, quien);
    const resolucion = corto(args.resolucion, 2000);
    const c = await deTicketera(() => ticketera.comprobarEstado(t.id, { estado: args.estado, resolucion }, enTicketera(quien)));
    if (t.estado === args.estado && !resolucion) throw fallo(`${t.codigo} ya está «${t.estadoEtiqueta}».`);
    const portal = c.estado.cierra && t.subtipoCodigo === 'VACACIONES' ? ' (el conductor ve la resolución en su portal)' : '';
    return {
      resumen: encajar(`Dejar ${ticketLegible(t)} en «${c.estado.etiqueta}»${resolucion ? ' con la resolución «' : ''}`,
        resolucion, `${resolucion ? '»' : ''}${portal}${c.estado.cierra ? '; se cierra también su tarea del tablero' : ''}.`),
      detalle: sinVacios({ ticket: t.codigo, tipo: t.subtipo, de: deQuien(t), estado_antes: t.estadoEtiqueta, estado: c.estado.etiqueta,
        resolucion: resolucion || null }),
      datos: sinVacios({ id: Number(t.id), codigo: t.codigo, estado: args.estado, resolucion: resolucion || null }),
    };
  },
  async ejecutar(datos, quien) {
    const t = await deTicketera(() => ticketera.cambiarEstado(datos.id, { estado: datos.estado, resolucion: datos.resolucion || '' }, enTicketera(quien)));
    return { hecho: `Ticket ${datos.codigo} en «${t.estadoEtiqueta}».`, enlace: `/ticketera?ticket=${encodeURIComponent(datos.codigo)}` };
  },
});

herramientas.push({
  nombre: 'apuntar_en_ticket',
  titulo: 'Apuntar algo en un ticket de RR. HH.',
  descripcion: 'Añade una línea a las observaciones de un ticket de la bandeja de RR. HH. (lo que se va apuntando: «llamado, manda el '
    + 'justificante mañana»), detrás de lo que ya tenía. Queda en su historia con quién lo hizo. No cambia el estado ni contesta al '
    + 'conductor. Los de baja médica y nómina, solo con su llave. ' + AL_CONFIRMAR,
  ruta: ['POST', '/ticketera/observaciones'],
  escribe: true,
  entrada: {
    type: 'object',
    properties: {
      codigo: CODIGO_TICKET,
      texto: { type: 'string', minLength: 3, maxLength: 1000, description: 'Lo que se apunta.' },
    },
    required: ['codigo', 'texto'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const t = await ticketDeRrhh(args.codigo, quien);
    const texto = String(args.texto).trim();
    return {
      resumen: encajar(`Apuntar en las observaciones de ${ticketLegible(t)}: «`, texto, '».'),
      detalle: { ticket: t.codigo, tipo: t.subtipo, de: deQuien(t), apunte: texto },
      datos: { id: Number(t.id), codigo: t.codigo, texto },
    };
  },
  async ejecutar(datos, quien) {
    // Detrás de lo que tenga AHORA (lo pudo cambiar otro entre preparar y confirmar).
    const { ticket } = await deTicketera(() => ticketera.ficha(datos.id));
    const antes = String(ticket.observaciones || '').trimEnd();
    await deTicketera(() => ticketera.observaciones(datos.id, antes ? `${antes}\n${datos.texto}` : datos.texto, enTicketera(quien)));
    return { hecho: `Apuntado en el ticket ${datos.codigo}.`, enlace: `/ticketera?ticket=${encodeURIComponent(datos.codigo)}` };
  },
});

herramientas.push({
  nombre: 'hacerse_cargo_ticket',
  titulo: 'Hacerse cargo de un ticket de RR. HH.',
  descripcion: 'Deja a nombre de la persona un ticket de la bandeja de RR. HH. (el «Me hago cargo»): si nadie lo había tocado pasa a «En '
    + 'curso», y su tarea del tablero pasa a ella. Los de baja médica y nómina, solo con su llave. No lo cierra. ' + AL_CONFIRMAR,
  ruta: ['POST', '/ticketera/asignar'],
  escribe: true,
  entrada: {
    type: 'object',
    properties: { codigo: CODIGO_TICKET },
    required: ['codigo'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const t = await ticketDeRrhh(args.codigo, quien);
    if (t.cerrado) throw fallo(`${t.codigo} ya está cerrado («${t.estadoEtiqueta}»).`);
    if (!String(quien.nombre || '').trim()) throw fallo('Tu usuario no tiene nombre: ponlo en Mi perfil para hacerte cargo.');
    const lleva = t.responsable ? ` (ahora lo lleva ${corto(t.responsable, 40)})` : '';
    return {
      resumen: encajar('Hacerte cargo de ', ticketLegible(t), `${lleva}: queda a tu nombre${t.estado === 'pendiente' ? ' y pasa a «En curso»' : ''}.`),
      detalle: sinVacios({ ticket: t.codigo, tipo: t.subtipo, de: deQuien(t), lo_llevaba: t.responsable || null }),
      datos: { id: Number(t.id), codigo: t.codigo },
    };
  },
  async ejecutar(datos, quien) {
    const t = await deTicketera(() => ticketera.asignar(datos.id, { responsable: quien.nombre }, enTicketera(quien)));
    return { hecho: `Ticket ${datos.codigo} a tu nombre («${t.estadoEtiqueta}»).`, enlace: `/ticketera?ticket=${encodeURIComponent(datos.codigo)}` };
  },
});

/** Un ticket, con lo que sale: nada del texto libre ni de los adjuntos. */
const ticketPublico = t => sinVacios({
  codigo: t.codigo, tipo: t.subtipo, tipo_codigo: t.subtipoCodigo, gestion: corto(t.gestion, 80), estado: t.estado, estado_etiqueta: t.estadoEtiqueta,
  cerrado: t.cerrado || null, de: deQuien(t), conductor_id: t.conductorId ? Number(t.conductorId) : null,
  sin_identificar: t.conductorId || t.usuarioId ? null : true,
  pedido: iso(t.pedido) || iso(t.creado), desde: t.fechaIniIso || null, hasta: t.fechaFinIso || null,
  responsable: t.responsable || null, horas_abierto: t.cerrado ? null : t.horas, resuelto: iso(t.resuelto),
  enlace: `/ticketera?ticket=${encodeURIComponent(t.codigo)}`,
});

herramientas.push({
  nombre: 'tickets_rrhh',
  titulo: 'Los tickets de RR. HH.',
  descripcion: 'La bandeja de tickets de RR. HH. (/ticketera): por defecto los abiertos pedidos desde el corte de la bandeja; se puede '
    + 'filtrar por tipo (VACACIONES, PERMISO_RETRIBUIDO, BAJA_AUSENCIA, INCIDENCIA_NOMINA, CAMBIO_CUENTA, CAMBIO_DOMICILIO, '
    + 'ACTUALIZACION_DOC, RECOMENDACION), por persona o los que llevo yo; con codigo, uno con su historia. Da el tipo, el estado, quién lo '
    + 'pide, las fechas que pide y quién lo lleva; NO el texto que escribió, sus adjuntos, las observaciones ni la resolución (se leen en la '
    + 'bandeja). Los de baja médica y nómina, solo con su llave. No cambia nada.',
  ruta: ['GET', '/ticketera/api/datos'],
  entrada: {
    type: 'object',
    properties: {
      codigo: { ...CODIGO_TICKET, description: 'Un ticket concreto, con su historia.' },
      tipo: { type: 'array', items: { type: 'string', maxLength: 40 }, maxItems: 10, uniqueItems: true, description: 'Los tipos (tipo_codigo).' },
      cerrados: { type: 'boolean', default: false, description: 'Incluir también los cerrados (del corte para acá).' },
      conductor_id: { type: 'integer', minimum: 1, description: 'Los de una persona.' },
      mios: { type: 'boolean', default: false, description: 'Solo los que llevo yo.' },
      limite: { type: 'integer', minimum: 1, maximum: 100, default: 40 },
    },
    additionalProperties: false,
  },
  async ejecutar(args, quien) {
    if (args.codigo) {
      const t = await ticketDeRrhh(args.codigo, quien);
      const { historia } = await deTicketera(() => ticketera.ficha(t.id));
      // La historia sin sus notas: la nota de un cierre ES la resolución.
      return { ticket: { ...ticketPublico(t), historia: (historia || []).slice(-30).map(h => sinVacios({ cuando: iso(h.cuando),
        de: h.estado_antes, a: h.estado_despues, quien: h.quien || null })) } };
    }
    const d = await deTicketera(() => ticketera.datos(AREA_RRHH, { cerrados: !!args.cerrados, recientes: true }));
    const ocultos = ticketsOcultos(quien);
    const tipos = args.tipo && args.tipo.length ? new Set(args.tipo.map(x => String(x).toUpperCase())) : null;
    const yo = String(quien.nombre || '').trim().toLowerCase();
    const filas = (d.tickets || []).filter(t => !ocultos.has(t.subtipoCodigo)
      && (!tipos || tipos.has(t.subtipoCodigo))
      && (!args.conductor_id || Number(t.conductorId) === args.conductor_id)
      && (!args.mios || (yo && String(t.responsable || '').trim().toLowerCase() === yo))).map(ticketPublico);
    const rec = recortar(filas, args.limite || 40);
    const r = sinVacios({ desde: d.desde ? iso(d.desde) : null, total: rec.total, recortada: rec.recortada, tickets: rec.filas,
      ocultos: ocultos.size ? 'Los tickets de baja médica o de nómina no salen: hace falta su llave.' : null });
    if (hastaQueQuepa(r, r.tickets)) r.recortada = true;
    return r;
  },
});

module.exports = herramientas;
