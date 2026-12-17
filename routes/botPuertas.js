const express = require('express');
const router = express.Router();

const PHONE_NUMBER_ID = '1256923474160518';
const fichajeBot = require('../services/fichajeBot');
const puertas = require('../services/puertasBot');
const lavado = require('../services/lavadoBallenoil');
const { SEDE_FLOTA } = require('../services/nucleo');
const firmaMeta = require('../services/firmaMeta');
const modoPruebas = require('../services/modoPruebas');

// ¿QUIÉN LLEVA CADA CONVERSACIÓN? (28/09/2026)
//
//   · Un CONDUCTOR DE ALTA: services/fichajeBot. Saludo → matrícula → su turno
//     en ese coche, con sus botones de siempre. Todo lo suyo pasa por allí.
//   · Alguien de OFICINA con «coge coches» (desde db/224, todos): también allí,
//     y desde el 29/10/2026 con la misma conversación que el conductor —la
//     matrícula empieza su viaje—, sin turnos.
//   · El panel de puertas de este fichero (escribe una matrícula y abre o
//     cierra, sin viaje) queda para la oficina con el permiso /puertas cuando
//     el coche es de Barcelona o lo lleva otra persona ahora mismo (lo decide
//     fichajeBot.antesDelViaje), y para quien tenga el permiso sin «coge
//     coches». Coches de Madrid y de Barcelona (02/10/2026).
//   · Un CONDUCTOR DE BARCELONA (02/10/2026, sin ficha: por su cuenta de BOLT):
//     como uno de Madrid, en services/fichajeBot, con coches de Barcelona.

const sesiones = {};

// Meta REENVÍA un mensaje si no le contestamos a tiempo, y ahora un mensaje
// puede abrir un turno o dar un código de lavado: procesarlo dos veces no es
// inocuo. Se contesta 200 al momento y se recuerdan los ids ya vistos.
const VISTOS_MAX = 500;
const vistos = new Set();
function yaVisto(id) {
  if (!id) return false;
  if (vistos.has(id)) return true;
  vistos.add(id);
  if (vistos.size > VISTOS_MAX) vistos.delete(vistos.values().next().value);
  return false;
}

// ============================================================
// RECIBIR MENSAJES
// ============================================================
router.post('/', async (req, res) => {
  // ── AUTENTICAR A META ANTES DE PROCESAR NADA (X-Hub-Signature-256) ─────────
  // El bot hace acciones físicas (desbloquear motor, abrir puertas) según el
  // teléfono del remitente; el webhook está expuesto a internet. Si no viene
  // firmado con el App Secret, no es de Meta y no se toca. Ver services/firmaMeta.js.
  if (firmaMeta.configurada()) {
    const f = firmaMeta.comprobar(req);
    if (!f.ok) {
      console.warn(`🚫 [WEBHOOK] Firma de Meta no válida (${f.motivo}): rechazado`);
      return res.status(403).end();
    }
  } else if (modoPruebas.ACTIVO) {
    // En local/lab sin secreto se procesa igual, para poder probar sin una app de
    // Meta. El objetivo de pentest SÍ pone META_APP_SECRET, así que ahí se exige.
    console.warn('⚠️  [WEBHOOK] META_APP_SECRET no configurada (MODO_PRUEBAS): se procesa sin verificar firma.');
  } else {
    // Producción sin secreto: se CIERRA. Mejor el bot caído y ruidoso que un
    // webhook abierto a cualquiera. Pon META_APP_SECRET en Render.
    console.error('🚨 [WEBHOOK] META_APP_SECRET no configurada en producción: rechazado. Defínela en Render.');
    return res.status(403).end();
  }

  console.log('\n=== WEBHOOK RECIBIDO ===');
  console.log(JSON.stringify(req.body, null, 2));
  res.status(200).end();

  try {
    const value = req.body?.entry?.[0]?.changes?.[0]?.value;
    if (deOtroNumero(value)) return;
    if (value?.statuses?.length) await apuntarEstados(value.statuses);

    const message = value?.messages?.[0];
    if (!message) return;
    if (yaVisto(message.id)) {
      console.log(`↩️ Mensaje repetido ${message.id}: ya se atendió`);
      return;
    }

    const from = message.from;

    // EL CHAT (db/185): todo lo que entra se guarda, también fotos, audios y
    // ubicaciones, que el bot no atiende. Y si la oficina está hablando con esta
    // persona (pausa del bot), lo que escriba solo va al chat: el bot no le
    // contesta. Los botones (los del turno) los atiende siempre.
    if (!(await guardarYVerSiAtiende(message, value))) {
      console.log(`🤫 Bot en pausa con ${from}: el mensaje queda en el chat de /whatsapp`);
      return;
    }

    if (message.type === 'interactive' && message.interactive?.type === 'button_reply') {
      const buttonId = message.interactive.button_reply.id;
      console.log(`Botón: ${buttonId} de ${from}`);
      await handleButton(from, buttonId);
    } else if (message.type === 'button') {
      // Botón de una PLANTILLA (quick reply) → llega como type:button con button.text/payload.
      const label = (message.button?.payload || message.button?.text || '').trim();
      console.log(`Botón plantilla: "${label}" de ${from}`);
      // `context.id` es el mensaje al que contesta: con él se sabe de qué cita
      // del taller es el «Confirmo» sin adivinarlo por el teléfono.
      await handleTemplateButton(from, label, message.context?.id || null);
    } else {
      const text = message.text?.body?.trim() || '';
      console.log(`Texto: "${text}" de ${from}`);
      await handleText(from, text);
    }
  } catch (error) {
    console.error('Error:', error);
  }
});

/**
 * Guarda el mensaje en el chat y dice si lo atiende el bot. Nunca lanza: si el
 * chat falla, el bot contesta como siempre.
 */
async function guardarYVerSiAtiende(message, value) {
  try {
    const W = require('../services/whatsappChat');
    const chat = require('../services/repo/whatsappChat');
    const perfil = (value?.contacts || []).find(c => c.wa_id === message.from) || (value?.contacts || [])[0];
    const d = W.describirEntrante(message);
    const id = await chat.guardar({
      wamid: message.id, telefono: message.from, sentido: 'entrante', origen: 'conductor', ...d,
      ocurridoAt: Number(message.timestamp) > 0 ? new Date(Number(message.timestamp) * 1000) : null,
      nombrePerfil: perfil?.profile?.name || null,
    });
    // Una foto, un audio, un documento: Meta solo lo guarda 30 días, así que se
    // baja ya (db/186). Aparte, sin esperar: el bot no tiene por qué tardar más.
    if (id && d.detalle && d.detalle.media_id) {
      setImmediate(() => require('../modules/WhatsApp/whatsapp.service').bajarAdjunto(id, d.detalle).catch(() => {}));
    }
    return W.botAtiende(message.type, await chat.pausaDe(message.from));
  } catch (e) {
    console.error('⚠️ [WhatsApp] El chat no pudo guardar el mensaje:', e.message);
    return true;
  }
}

// ============================================================
// SOLO SE ATIENDE LO QUE LLEGA A NUESTRO NÚMERO
// ============================================================
// La app de WhatsApp tiene más de un número colgado y Meta manda aquí los
// mensajes de todos. Sin esto, quien escribiera a otro número recibiría el
// saludo del bot de conductores. Vale también para los avisos de estado: los de
// otro número no son nuestros.
function deOtroNumero(value) {
  const phoneNumberId = value?.metadata?.phone_number_id;
  if (!phoneNumberId || phoneNumberId === PHONE_NUMBER_ID) return false;
  if (value?.messages) console.log(`📵 Mensaje a otro número (${phoneNumberId}): no es del bot de Telecab, no se contesta`);
  return true;
}

// ============================================================
// LO QUE META DICE DE NUESTROS ENVÍOS (05/10/2026)
// ============================================================
// Un envío aceptado no es un envío entregado: si la cuenta está bloqueada (un
// pago pendiente, error 131042), Meta acepta el mensaje y lo da por FALLIDO
// después, en estos avisos. Antes se tiraban y el ERP daba por avisado a quien no
// recibió nada. Ver services/repo/whatsappEnvios.js.
async function apuntarEstados(statuses) {
  await require('../services/whatsapp').registrarEstados(statuses);
}

// ============================================================
// TEXTO RECIBIDO
// ============================================================
async function handleText(phone, text) {
  // Conductores y viajes de la empresa: va ANTES de la comprobación de puertas,
  // porque es su conversación entera (y alguien de la empresa puede coger un
  // coche sin tener el permiso de abrir puertas).
  if (await fichajeBot.manejarTexto(phone, text)) return;

  // ── ¿PUEDE ABRIR? ─────────────────────────────────────────────────────────
  // Lo decide `repo/puertas.quienPuedeAbrir`: un conductor abre por estar DE
  // ALTA —el número con el que se le dio de alta—, y la gente de oficina por
  // tener el permiso `/puertas`, que se da uno a uno en /usuarios.
  //
  // BOLT no entra aquí a propósito: ver la nota en `repo/puertas`.
  const acceso = await require('../services/repo/puertas').quienPuedeAbrir(phone)
    .catch(e => {
      console.error('❌ [Puertas] quienPuedeAbrir:', e.message);
      return { puede: false, motivo: 'error' };
    });

  if (!acceso.puede) {
    // Sin puertas pero con el fichaje encendido: se le lleva a lo suyo en vez
    // de contestarle «no tienes permiso».
    if (await fichajeBot.panelSiParticipa(phone).catch(() => false)) return;
    // SE DICE QUÉ FALTA. «No estás autorizado» a secas manda a la persona a
    // preguntar a tráfico, y tráfico a mirar la hoja: cada motivo tiene una
    // salida distinta y la más rápida es decirla.
    const PORQUE = {
      sin_numero:  '❌ No te reconozco por este número.',
      no_esta:     '❌ No estás autorizado. Tu número no está en la base de datos.',
      sin_alta:    '❌ No estás autorizado: no constas de alta ahora mismo. Habla con RRHH.',
      bloqueado:   '❌ Tu usuario está bloqueado.',
      sin_permiso: '❌ Tu usuario no tiene permiso para abrir puertas.',
      error:       '❌ Ahora mismo no puedo comprobar tu acceso. Inténtalo en un minuto.',
    };
    console.warn(`🚫 [Puertas] Sin autorizar …${String(phone).slice(-4)} (${acceso.motivo}` +
                 `${acceso.nombre ? ': ' + acceso.nombre : ''})`);
    await sendText(phone, PORQUE[acceso.motivo] || PORQUE.no_esta);
    return;
  }

  // Aquí llega la gente de OFICINA con el permiso de puertas (los conductores
  // ya se quedaron en su conversación). No hay conductorId y eso está bien: el
  // registro de la orden guardará su nombre y su número.
  const nombre = acceso.nombre;
  const conductorId = acceso.conductorId || null;

  // Palabra clave para ver los turnos (además del botón).
  if (/^(ver\s+)?(mis\s+)?turnos?$|^relevos?$/i.test(text.trim())) {
    await enviarTurnos(phone, nombre);
    return;
  }

  // QUE PAREZCA UNA MATRICULA DE VERDAD, no cualquier palabra corta.
  //
  // Con {4,8} y sin mas, "hola" era una matricula perfectamente valida: seis
  // letras o menos y a buscar en Mapon. Ignacio saludó al bot y le contestó
  // «Matrícula "HOLA" no encontrada» sin saludarle siquiera. Lo mismo con
  // "buenas", "gracias", "adios" o "vale".
  //
  // Toda matricula española lleva digitos y tiene entre 6 y 8 caracteres: la
  // moderna son 4 numeros y 3 letras; la antigua, provincia + 4 numeros +
  // letras. Exigir un digito basta para que ninguna palabra pase por coche.
  const matriculaRegex = /^(?=.*\d)[A-Za-z0-9]{6,8}$/;
  const posible = text.replace(/[\s.\-_]/g, '');

  if (matriculaRegex.test(posible)) {
    const matricula = posible.toUpperCase();
    console.log(`${nombre} busca matrícula: ${matricula}`);

    // Con Mapon caído (05/10/2026) ni se busca el coche: abrir y cerrar no está.
    if (!require('../services/fichaje').maponDisponible()) {
      await sendText(phone, puertas.SIN_SERVICIO);
      return;
    }
    const resultado = await buscarEnMapon(matricula);
    console.log(`📋 Resultado Mapon:`, JSON.stringify(resultado));

    // Si lo que ha fallado es Mapon (no contesta), se dice eso: la matrícula
    // puede estar bien.
    if (resultado && resultado.error) {
      await sendText(phone, '⚠️ Ahora mismo no he podido consultar Mapon. Prueba otra vez en un momento; si sigue igual, comunícate con Tráfico.');
      return;
    }
    if (!resultado || !resultado.encontrado) {
      const parecidas = (resultado && resultado.similares) || [];
      await sendText(phone, `❌ No encuentro la matrícula "${matricula}". Escríbela otra vez, todo junto (ejemplo: 1234ABC).` +
        (parecidas.length ? ` ¿Querías decir ${parecidas.join(', ')}?` : '') + ' Si es correcta, comunícate con Tráfico.');
      return;
    }
    // Un coche de otra sede que la suya no se abre desde aquí (services/otraSede.js).
    // Se dice al momento, no al pulsar «Abrir». La oficina con el permiso abre
    // los de todas las sedes (`acceso.sede` vacío, Camilo 02/10/2026). Si no se
    // puede saber la sede, sigue: lo para `puertas.ejecutar` al pulsar.
    if (acceso.sede !== null) {
      const sede = require('../services/otraSede');
      const suya = acceso.sede || SEDE_FLOTA;
      const delCoche = await sede.sedeDe({ matricula: resultado.matricula, unitId: resultado.unit_id })
        .then(s => s || SEDE_FLOTA, () => suya);
      if (delCoche !== suya) {
        await sendText(phone, `❌ El ${resultado.matricula} es un coche de ${sede.nombreSede(delCoche)}: por aquí no se abre ni se cierra. ` +
          'Revisa la matrícula y escríbela otra vez, todo junto (ejemplo: 1234ABC).');
        return;
      }
    }

    sesiones[phone] = {
      nombre,
      // De qué sede son los coches que puede tocar (null = todas).
      sede: acceso.sede === null ? null : (acceso.sede || SEDE_FLOTA),
      // La ficha viaja en la sesión: es lo que permite que el registro de
      // puertas diga QUIÉN abrió y no solo desde qué número.
      conductorId,
      matricula: resultado.matricula,
      unitId: resultado.unit_id,
      vehiculo: resultado.vehiculo,
      // La última orden que se mandó (null: ninguna todavía). No es el estado del
      // coche: Mapon no lo dice.
      estado: null
    };

    await sendButtonsEstado(phone, nombre, resultado.matricula, resultado.vehiculo, null);

  } else if (sesiones[phone]) {
    const s = sesiones[phone];
    await sendButtonsEstado(phone, s.nombre, s.matricula, s.vehiculo, s.estado || null);
  } else {
    // El ejemplo NO puede ser un coche de verdad: era el 1888LTJ, de Barcelona,
    // y la gente lo escribía tal cual (30/09/2026, ver services/otraSede.js).
    await sendText(phone, `👋 Hola ${nombre}, escribe la matrícula del vehículo que quieres abrir o cerrar, todo junto.\n\nEjemplo: 1234ABC`);
  }
}

// ============================================================
// BOTÓN PULSADO
// ============================================================
async function handleButton(phone, buttonId) {
  // Los del conductor y los del viaje: no dependen de la sesión de puertas.
  if (await fichajeBot.manejarBoton(phone, buttonId)) return;

  const sesion = sesiones[phone];

  if (buttonId === 'ver_turnos') {
    await enviarTurnos(phone, sesion && sesion.nombre);
    if (sesion) await sendButtonsEstado(phone, sesion.nombre, sesion.matricula, sesion.vehiculo, sesion.estado || null);
    return;
  }

  if (!sesion) {
    await sendText(phone, '⚠️ Primero escribe una matrícula (ej: 1234ABC).');
    return;
  }

  if (buttonId === 'abrir_puertas' || buttonId === 'cerrar_puertas') {
    const abrir = buttonId === 'abrir_puertas';
    // SE VUELVE A MIRAR SI PUEDE (23/11/2026): la sesión vive en memoria, y quien
    // causó baja o perdió el permiso seguía abriendo con los botones de un
    // mensaje viejo. Ante la duda (la base no contesta), no se abre.
    const acceso = await require('../services/repo/puertas').quienPuedeAbrir(phone).catch(() => null);
    if (!acceso || !acceso.puede) {
      delete sesiones[phone];
      await sendText(phone, '❌ Ahora mismo no puedes abrir ni cerrar coches desde aquí. Si crees que es un error, comunícate con Tráfico.');
      return;
    }
    const r = await puertas.ejecutar({
      telefono: phone, conductorId: sesion.conductorId, nombre: sesion.nombre,
      matricula: sesion.matricula, unitId: sesion.unitId, abrir, sede: sesion.sede,
    });
    if (r.ok) {
      sesion.estado = abrir ? 'abierta' : 'cerrada';
      await sendButtonsEstado(phone, sesion.nombre, sesion.matricula, sesion.vehiculo, sesion.estado);
    } else {
      await sendText(phone, r.otraSede
        ? `❌ El ${sesion.matricula} es un coche de ${require('../services/otraSede').nombreSede(r.otraSede)}: por aquí no se abre ni se cierra.`
        : r.sinMapon ? puertas.SIN_SERVICIO
        : `${puertas.emojiFallo(r)} ${puertas.textoFallo(r, abrir)}`);
    }

  } else if (buttonId === 'cambiar_matricula') {
    delete sesiones[phone];
    await sendText(phone, '🔄 Escribe la nueva matrícula (ej: 1234ABC):');

  } else if (buttonId === 'codigo_lavado') {
    // Los códigos de lavado, mientras haya tanda (services/lavadoBallenoil, LAVADO_HASTA).
    if (!lavado.visible()) {
      await sendText(phone, 'ℹ️ Los códigos de lavado ya no se reparten por aquí.');
    } else {
      let r = null;
      try { r = await lavado.solicitar({ telefono: phone, conductorId: sesion.conductorId, idBolt: sesion.nombre }); }
      catch (e) { console.error('❌ [Lavado] solicitar:', e.message); }
      await sendText(phone, lavado.mensaje(r));
    }
    await sendButtonsEstado(phone, sesion.nombre, sesion.matricula, sesion.vehiculo, sesion.estado || null);
  }
}

// Sus turnos de hoy a 7 días (o el mensaje del evento, si hay uno en marcha).
async function enviarTurnos(phone, nombreSesion) {
  try {
    const { textoTurnos } = require('../modules/Planificacion/turnos.service');
    const r = await textoTurnos({ phone, nombreSesion });
    console.log(`📅 [Turnos] …${String(phone).slice(-4)} → ${r.nombre || '?'} (por ${r.como})`);
    await sendText(phone, r.texto);
  } catch (e) {
    console.error('❌ [Turnos] enviarTurnos:', e.message);
    await sendText(phone, 'No pude cargar tus turnos ahora mismo. Inténtalo en un momento, por favor.');
  }
}

// Botón de una PLANTILLA (quick reply).
async function handleTemplateButton(phone, label, contextoId = null) {
  // LA CITA DEL TALLER (db/187): «Confirmo» o «No puedo ir» del aviso de dos
  // días antes. Queda en la cita y se le contesta. Si no hay cita para ese
  // botón, sigue como cualquier otro.
  try {
    const cita = await require('../modules/Vehiculos/citas.service')
      .respuestaDelConductor({ telefono: phone, etiqueta: label, wamid: contextoId });
    if (cita) { await sendText(phone, cita.texto); return; }
  } catch (e) {
    console.error('❌ [Citas taller] respuesta del conductor:', e.message);
  }
  const l = (label || '').toUpperCase();
  // Se acepta cualquier etiqueta razonable del botón ("Ver mis turnos", "Ver detalle",
  // "Ver horario"…) para no depender del texto exacto con el que se aprobó la plantilla.
  if (/TURNO|DETALLE|HORARIO|SEMANA/.test(l)) {
    // Quien ya usa el portal ve sus turnos allí (17/12/2026, services/fichajeBot.js).
    if (await fichajeBot.alPortalSiLoUsa(phone).catch(() => false)) return;
    // Botón "Ver mis turnos" del aviso → se manda el detalle en TEXTO LIBRE (bien formateado).
    console.log(`📅 [Turnos] Botón "ver turnos" de ${phone}`);
    await enviarTurnos(phone);
  } else if (l.includes('PIN') || l.includes('BALLENOIL')) {
    // EL PIN DE REPOSTAJE DE BALLENOIL YA NO SE USA (24/09/2026). El botón puede
    // seguir llegando de bienvenidas viejas: se le dice, y se le deja el menú.
    await sendText(phone, 'ℹ️ El PIN de repostaje de Ballenoil ya no se usa.');
    await handleText(phone, '');
  } else {
    await handleText(phone, '');   // etiqueta desconocida → saludo/menú normal
  }
}

// El panel de puertas de la gente de OFICINA (los conductores tienen el suyo).
async function sendButtonsEstado(to, nombre, matricula, vehiculo, estado) {
  // La ÚLTIMA ORDEN mandada, no el estado del coche: Mapon solo dice que la
  // aceptó (23/11/2026). Sin orden todavía, qué hacer.
  const emoji = estado === 'abierta' ? '🔓' : estado === 'cerrada' ? '🔒' : '🚪';
  const textoEstado = estado === 'abierta' ? 'Orden de abrir enviada'
    : estado === 'cerrada' ? 'Orden de cerrar enviada' : 'Elige: abrir o cerrar';

  // El botón del viaje, si esa persona lo tiene encendido. Con la matrícula ya
  // elegida EMPIEZA el viaje en este coche: «indica la matrícula → inicia». Si
  // falla, el panel de puertas sale igual, sin él.
  const botonViaje = await fichajeBot.botonDeTurno(to, matricula).catch(e => {
    console.error('⚠️ [Puertas] botón del viaje:', e.message);
    return null;
  });
  await enviarInteractivo(to, `🚗 ${nombre}\n🚘 ${vehiculo} (${matricula})\n${emoji} ${textoEstado}`, [
    { type: 'reply', reply: { id: 'abrir_puertas', title: '🔓 Abrir' } },
    { type: 'reply', reply: { id: 'cerrar_puertas', title: '🔒 Cerrar' } },
    ...(botonViaje ? [botonViaje] : []),
  ]);
  // Segundo mensaje con las opciones extra (WhatsApp permite hasta 3 botones por mensaje).
  await enviarInteractivo(to, '🔧 Otras opciones', [
    ...(lavado.visible() ? [{ type: 'reply', reply: { id: 'codigo_lavado', title: '🧽 Código de lavado' } }] : []),
    { type: 'reply', reply: { id: 'cambiar_matricula', title: '🔄 Cambiar matrícula' } },
  ]);
  console.log(`📱 Botones enviados: ${textoEstado}`);
}

// Los dos envíos del bot de puertas pasan por services/whatsapp (07/10/2026):
// mandan exactamente lo mismo que antes y, además, quedan en el chat (db/185).
async function enviarInteractivo(to, texto, buttons) {
  await require('../services/whatsapp').enviarBotonesCrudos(to, texto, buttons);
}

// ============================================================
// ENVIAR TEXTO
// ============================================================
async function sendText(to, text) {
  await require('../services/whatsapp').enviarTexto(to, text);
}

// ============================================================
// BUSCAR LA MATRÍCULA EN MAPON
// ============================================================
// EXACTA, con el padrón de Mapon del ERP (23/11/2026): la misma búsqueda que el
// fichaje, con su plazo, la detección de caída y, si la matrícula tiene dos
// equipos, el bueno (mapon.elegirEquipo). Antes este panel hacía su propia
// petición y se quedaba con el PRIMER equipo de esa matrícula —en los coches con
// dos, podía ser el viejo—, y si no había una exacta cogía una PARCIAL o por
// etiqueta: con una unidad sin matrícula, cualquier cosa mal escrita «casaba».
// Ahora lo parecido solo se SUGIERE; la orden va siempre a la matrícula exacta.
async function buscarEnMapon(matricula) {
  const mapon = require('../services/mapon');
  const norm = v => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  try {
    const u = await mapon.unidadPorMatricula(matricula);
    if (u) return { encontrado: true, unit_id: u.unitId, vehiculo: u.vehiculo || 'Vehículo', matricula: u.matricula };
    const limpia = norm(matricula);
    const mapa = await mapon.unidades();
    const similares = limpia.length < 4 ? [] : [...new Set([...mapa.values()].map(x => x.matricula)
      .filter(m => norm(m).length >= 4 && (norm(m).includes(limpia.slice(0, 4)) || norm(m).includes(limpia.slice(-3)))))].slice(0, 5);
    return { encontrado: false, similares };
  } catch (error) {
    console.error('❌ [Puertas] buscando en Mapon:', error.message);
    return { encontrado: false, error: error.message };
  }
}

module.exports = router;
