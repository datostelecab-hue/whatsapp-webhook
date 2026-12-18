/**
 * La conversación del COCHE en WhatsApp: el turno del conductor y el viaje de la
 * gente de la empresa (capa de mensajes; la lógica está en services/fichaje.js).
 *
 * Vive aparte del bot para que el enganche en routes/botPuertas.js sea de unas pocas
 * líneas: manejarTexto/manejarBoton devuelven `true` si se han hecho cargo del
 * mensaje, y `false` si no es cosa suya (entonces sigue el panel de puertas).
 *
 * EL CONDUCTOR (desde el 28/09/2026, lo pidió Camilo así, en este orden):
 *   1. Un saludo cálido, solo con su nombre de pila.
 *   2. Que escriba la matrícula del coche que va a llevar, todo junto.
 *   3. Con la matrícula EMPIEZA SU TURNO en ese coche (se le desbloquea el motor)
 *      y le salen SIEMPRE los mismos botones, en dos mensajes:
 *        · Abrir puertas · Cerrar puertas · Entregar coche
 *        · Código de lavado (hasta el 15/10) · Ver mis turnos · Terminar turno
 *   Es para TODO conductor de alta: escribir la matrícula es la puerta de entrada
 *   al coche. El bloqueo del motor al terminar sí se enciende persona a persona.
 *   Si el coche figura con otro, SE LO QUEDA quien escribe la matrícula (29/09):
 *   al otro se le cierra el turno y se le avisa (ver fichaje.iniciar).
 *
 * LA OFICINA (quien tenga «coge coches» encendido en /usuarios; desde db/224,
 * todos) hace VIAJES, y desde el 29/10/2026 con la MISMA conversación que el
 * conductor. Camilo: «que tengan algo parecido a los conductores, todo igual,
 * hasta el código de lavado, pero turnos no» y «que cuando mande la matrícula
 * automáticamente empiece el viaje, nada de saludar». Escribe la matrícula →
 * empieza el viaje → los mismos botones, sin «Ver mis turnos». Solo coches de
 * Madrid. Si el coche lo lleva otra persona en ese momento, antes se pregunta
 * (ver `antesDelViaje`).
 *
 * BARCELONA (02/10/2026): sus conductores, sin ficha y reconocidos por su cuenta
 * activa de BOLT de Barcelona, hacen turnos como los de Madrid con coches de
 * Barcelona (ver `deOtraSede` abajo y services/fichaje.participa).
 *
 * PALABRAS: al conductor no se le dice «fichar» ni «fichaje». Esto no es el
 * registro de jornada (ese es /fichaje): es quién lleva qué coche y cuántos km
 * hace. Si se llamara igual, un turno abierto por WhatsApp y sin trabajar se
 * podría hacer pasar por horas fichadas.
 */

const fichaje = require('./fichaje');
const { enviarTexto, enviarBotones } = require('./whatsapp');
const puertas = require('./puertasBot');
const lavado = require('./lavadoBallenoil');
const otraSede = require('./otraSede');
const { SEDE_FLOTA, nombreDePila } = require('./nucleo');

// LOS CONDUCTORES DE BARCELONA (02/10/2026) hacen lo mismo que los de Madrid
// —matrícula, turno, puertas, entregar, terminar—. Lo que cambia: no se les
// promete el motor (el de Barcelona no se toca), y no ven «Ver mis turnos» ni
// «Código de lavado», porque Barcelona aún no tiene planificador ni Ballenoil.
// Si escriben «turnos» o «lavado», se les dice que por el momento no está
// disponible (Camilo, 02/10/2026).
const deOtraSede = p => !!(p && p.sede && p.sede !== SEDE_FLOTA);

// CON MAPON CAÍDO (05/10/2026, la cuenta suspendida por un pago) el turno se
// apunta solo en nuestra base: ni motor ni puertas. Se dice al empezar, sin
// tecnicismos, y con cada error se manda a Tráfico (Camilo).
const avisoSinMapon = w => '\n🔧 Ahora mismo no puedo tocar el motor ni las puertas por un problema con un proveedor externo, ' +
  `ajeno a Telecab. ${w.apuntadoIgual} Si el coche no arranca o no puedes entrar, comunícate con Tráfico.`;
const NO_DISPONIBLE = falta => `ℹ️ Por el momento esta opción no está disponible: Barcelona aún no tiene ${falta}.`;

// QUIEN YA USA EL PORTAL (17/12/2026). Camilo: «si el conductor ha entrado al
// portal de conductores, ya no puede volver a vincular vehículos o desvincular
// por medio de WhatsApp. El WhatsApp le va a decir que se vaya a su portal y allá
// haga todas las gestiones, que él ya no tiene habilitado nada en el bot».
//   · Basta con haber entrado UNA vez (una sesión en portal_sesion).
//   · VA POR EL TELÉFONO: si el número es de un conductor que ha entrado al portal
//     y todavía puede entrar, se le manda allí aunque ese número sea también de
//     alguien de la oficina con «coge coches». Camilo, probándolo con su número:
//     «yo no necesito ningún botón de apagar coches; que automáticamente vea que
//     ya inicié sesión en el portal y me diga váyase para el portal».
//   · Siguen con el bot quien no tiene ficha (la oficina, Barcelona) y quien solo
//     tiene que cerrar algo (ya de baja: el portal no le deja entrar).
//   · Lo ÚNICO que se le sigue atendiendo es «Sigo en el coche», la respuesta a la
//     pregunta de las 14 h: el portal no lo tiene, y sin contestar el coche se le
//     desvincularía y se le bloquearía el motor (Camilo, 17/12/2026).
//   · Lo que escribe sigue llegando al chat de /whatsapp: la oficina lo ve.
const PORTAL = (process.env.PORTAL_URL || 'https://conductorestelecab.es').replace(/\/+$/, '');

// QUIEN ENTRA EN LA EMPRESA DESDE EL 18/12/2026 (db/333). Camilo: «solamente
// portal de conductores, a ellos no se les va a habilitar el WhatsApp» (eligió
// «ni turnos ni bot»). Van por el mismo camino que quien ya usa el portal —con
// la misma excepción de «Sigo en el coche»—, aunque todavía no hayan entrado.
// La regla está en modules/Portal/canal.service.js.
//
// Devuelve 'entro' (ha entrado al portal), 'nuevo' (va solo por el portal) o false.
async function usaElPortal(telefono, p) {
  if (!p || p.soloCerrar) return false;
  try {
    if (await require('../modules/Portal/portal.repo').haEntradoPorTelefono(telefono)) return 'entro';
    if (await require('../modules/Portal/canal.service').soloPortalPorTelefono(telefono)) return 'nuevo';
    return false;
  } catch (e) {
    // Ante la duda, el bot como siempre: que nadie se quede sin poder coger un coche.
    console.error('⚠️ [FICHAJE] no se pudo saber si usa el portal:', e.message);
    return false;
  }
}

const textoAlPortal = (p, motivo) => `👋 ${p && p.pila ? `¡Hola, ${p.pila}! ` : '¡Hola! '}` +
  (motivo === 'nuevo'
    ? 'Tú trabajas con el *portal de conductores*: por WhatsApp no tienes nada habilitado.\n\n' +
      'Entra con tu DNI y el código que te llega al correo, y activa los avisos para recibir tus turnos en el móvil. ' +
      'Allí haces todo: vincular y desvincular el vehículo, abrir y cerrar las puertas, entregar el coche, ' +
      `el código de lavado, tus turnos y tus horas.\n\n👉 ${PORTAL}\n\n`
    : 'Ya usas el *portal de conductores*, así que por WhatsApp ya no tienes nada habilitado.\n\n' +
      'Todas tus gestiones se hacen allí: vincular y desvincular el vehículo, abrir y cerrar las puertas, ' +
      `entregar el coche, el código de lavado, tus turnos y tus horas.\n\n👉 ${PORTAL}\n\n`) +
  'Si tienes algún problema, comunícate con Tráfico.';

/** Si ese número es de alguien que ya usa el portal (o va solo por él), se le manda allí. Devuelve true si se le ha mandado. */
async function alPortalSiLoUsa(telefono, p) {
  const quien = p === undefined ? await fichaje.participa(telefono) : p;
  const motivo = await usaElPortal(telefono, quien);
  if (!motivo) return false;
  await enviarTexto(telefono, textoAlPortal(quien, motivo));
  return true;
}

// Los botones del panel del conductor llevan LOS MISMOS ids que el panel de
// puertas de siempre: un botón de un mensaje viejo del chat sigue valiendo.
const BTN_ABRIR = 'abrir_puertas';
const BTN_CERRAR = 'cerrar_puertas';
const BTN_LAVADO = 'codigo_lavado';
const BTN_TURNOS = 'ver_turnos';
const BTN_CAMBIAR = 'cambiar_matricula';
const DEL_PANEL = new Set([BTN_ABRIR, BTN_CERRAR, BTN_LAVADO, BTN_TURNOS, BTN_CAMBIAR]);
// LOS MISMOS BOTONES EN EL VIAJE DE LA OFICINA (29/10/2026), con ids propios: los
// de arriba los usa también el panel de puertas de oficina (routes/botPuertas.js)
// con el coche que se escribió allí, y un mismo id no puede querer decir dos cosas.
const BTN_V_ABRIR = 'turno_abrir';
const BTN_V_CERRAR = 'turno_cerrar';
const BTN_V_LAVADO = 'turno_lavado';

const BTN_INICIAR = 'turno_iniciar';          // saluda y pide la matrícula
const BTN_INICIAR_EN = 'turno_iniciar:';      // + matrícula: empieza en ese coche
const BTN_OTRO = 'turno_otro';                // no es el coche del cuadrante: pide la matrícula
const BTN_TERMINAR = 'turno_terminar';
const BTN_KM = 'turno_km';
const BTN_MOTOR = 'turno_motor';
// «Entregar coche». El id es el de «Voy al relevo», que es lo que era: así los
// botones que ya estén en los chats siguen funcionando.
const BTN_ENTREGAR = 'turno_relevo';
const BTN_ENTREGAR_NO = 'turno_relevo_no';
// Abre el panel sin salir de la conversación.
const BTN_PANEL = 'turno_panel';
// «Sigo en el coche»: la respuesta a la pregunta de las 14 h (db/219).
const BTN_SIGO = 'turno_sigo';
// «No tengo yo el coche» (16/11/2026): se le olvidó desvincularlo y el coche ya
// lo lleva otro. 20 letras justas: sin emoji (WhatsApp corta en 20).
const BTN_NOLOTENGO = 'turno_nolotengo';
// El botón lleva la matrícula (turno_nolotengo:1234ABC): uno de un mensaje de
// ayer no desvincula el coche de hoy. El que no la lleva (los primeros, del
// 16/11) vale para el coche que tenga.
const botonNoLoTengo = matricula => ({ id: `${BTN_NOLOTENGO}:${normMat(matricula)}`, titulo: 'No tengo yo el coche' });
const PISTA_NOLOTENGO = 'Si el coche ya lo lleva un compañero, pulsa *No tengo yo el coche*.';
// Escrito, con «el coche»: un «no tengo» a secas contestando a otra cosa no desvincula nada.
const NOLOTENGO_PALABRA = /^no\s+(lo\s+)?tengo(\s+yo)?\s+el\s+coche\.?$/i;

// Cómo dejó las puertas cada uno. En memoria y solo para enseñarlo: si Render
// reinicia no se dice nada, que es mejor que decir algo que no se sabe.
const puertasDe = new Map();   // tel9 -> { matricula, abierta }
const tel9 = t => String(t || '').replace(/\D/g, '').slice(-9);
const normMat = s => String(s == null ? '' : s).toUpperCase().replace(/[^A-Z0-9]/g, '');
// La misma regla que el bot de puertas: toda matrícula española lleva algún
// dígito. Sin él, «buenas» pasaba por matrícula.
const MAT = /^(?=.*\d)[A-Za-z0-9]{6,8}$/;
// Se le pide sin espacios ni guiones, pero si los pone se le entiende igual.
const comoMatricula = t => String(t || '').replace(/[\s.\-_]/g, '');
const TURNOS_PALABRA = /^(ver\s+)?(mis\s+)?turnos?$|^relevos?$/i;
const LAVADO_PALABRA = /^(c[oó]digo\s+(de\s+)?)?lavado$/i;

// UNA PREGUNTA POR SUS TURNOS (13/10/2026): «Cuales es mi turno», «¿qué turno
// tengo mañana?», «mi horario». Antes solo valía la palabra suelta, y a todo lo
// demás se le contestaba con el saludo. Lo que habla de EMPEZAR o ACABAR un
// turno («terminar turno», «iniciar turno») no es esto: eso es su panel.
const sinAcentos = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
function preguntaPorTurnos(texto) {
  const s = sinAcentos(texto);
  if (!/\bturnos?\b|\bhorarios?\b/.test(s)) return false;
  // Las órdenes, no las preguntas: «¿a qué hora empieza mi turno?» sí es esto.
  if (/\b(terminar|termino|iniciar|empezar|empiezo|comenzar|comienzo|cerrar|cierro|acabar|acabo|entregar|entrego|fichar|ficho)\b/.test(s)) return false;
  return /\b(cuales?|que|cuando|ver|tengo|toca|mis?)\b/.test(s) || s.includes('?');
}

// Solo la hora (12:46), para lo que pasa dentro del mismo turno. horaES da
// también el día (24/9, 12:46), que hace falta al empezar pero sobra aquí.
const hora = ts => fichaje.horaES(ts).split(', ').pop();

/**
 * LAS PALABRAS DE CADA FLUJO. La oficina hace VIAJES. El conductor VINCULA el
 * vehículo (13/11/2026; hasta ese día, «Iniciar turno» y «Terminar turno»).
 * Camilo: «los conductores piensan que esto es un fichaje que se las pagará así
 * estén 10 horas sin salir en BOLT». Por eso lo que lee el conductor sobre el
 * coche no dice «turno» —ni «fichar»—. «Ver mis turnos» sí: eso es su cuadrante.
 *
 * Cada frase va entera en los dos flujos: «Ya estás en turno con el X» no se
 * arregla cambiando una palabra. «Desvincular vehículo» va sin emoji porque
 * WhatsApp corta los botones a 20 letras y tiene justo 20; `boton` es el nombre
 * del botón tal y como se cita en un texto («pulsa *Desvincular vehículo*»).
 */
const PALABRAS = {
  viaje: {
    iniciar: '🟢 Iniciar viaje', terminar: '🔴 Terminar viaje', boton: 'Terminar viaje', mi: '🕑 Mi viaje',
    paraEmpezar: 'Para empezar, escríbeme la *matrícula* del coche que vas a llevar',
    desde: h => `🕐 En viaje desde las ${h}`,
    ya: m => `Ya estás en viaje con el *${m}*.`,
    sigues: m => `Sigues en viaje con el *${m}*.`,
    tienes: m => `Tienes el viaje abierto con el *${m}*.`,
    sinCerrar: 'Tienes un viaje sin cerrar.',
    ninguno: 'No tienes ningún viaje abierto.',
    yaTenias: 'Ya tenías un viaje abierto.',
    empezar: 'empezar tu viaje',
    terminarVerbo: 'terminar',
    iniciado: pila => `✅ *Viaje iniciado*${pila ? ` — ¡buen viaje, ${pila}!` : ''}`,
    apuntadoIgual: 'Tu viaje queda apuntado igual.',
    cierraDe: n => `se cierra el viaje de *${n}*`,
    suyoCerrado: 'su viaje queda cerrado',
    tuCerrado: 'Tu viaje queda cerrado',
    gracias: '¡Gracias y buen descanso! 👋',
    tramo: '🕐 Tu viaje',
    seCierraSolo: 'tu viaje se cierra solo',
    llevaDesde: h => `en viaje desde las ${h}`,
    seLeCierra: 'su viaje se cierra',
    conElAbierto: m => `con el viaje abierto en *${m}*`,
    abiertoAdj: 'abierto',
    cerrareTu: 'cerraré tu viaje',
    heCerrado: m => `he cerrado tu viaje en *${m}*`,
    cerrarEl: m => `cerrar tu viaje en *${m}*`,
    otraVez: 'y empiezas otro viaje',
    sigueOk: m => `sigue tu viaje en *${m}*`,
    loCerrare: 'lo cerraré',
    durante: d => `🕐 ${d} de viaje`,
    resumenSinKm: (m, d) => `📍 Viaje en ${m} · ${d}`,
    alAcabar: 'Al terminar',
    noTerminado: 'tu viaje no ha terminado',
    sigueAbierto: 'Tu viaje sigue abierto: no has perdido nada.',
    hastaProximo: 'hasta el próximo viaje',
    terminado: '🔴 *Viaje terminado*',
  },
  turno: {
    iniciar: '🟢 Vincular vehículo', terminar: 'Desvincular vehículo', boton: 'Desvincular vehículo', mi: '🚘 Mi vehículo',
    paraEmpezar: 'Para vincular el vehículo que vas a llevar, escríbeme su *matrícula*',
    desde: h => `🔗 Vinculado desde las ${h}`,
    ya: m => `Ya tienes vinculado el *${m}*.`,
    sigues: m => `Sigues con el *${m}* vinculado.`,
    tienes: m => `Tienes vinculado el *${m}*.`,
    sinCerrar: 'Tienes un vehículo sin desvincular.',
    ninguno: 'No tienes ningún vehículo vinculado.',
    yaTenias: 'Ya tenías un vehículo vinculado.',
    empezar: 'vincular el vehículo',
    terminarVerbo: 'desvincular el vehículo',
    iniciado: pila => `✅ *Vehículo vinculado*${pila ? ` — ¡todo listo, ${pila}!` : ''}`,
    apuntadoIgual: 'El vehículo queda vinculado igual.',
    cierraDe: n => `se desvincula de *${n}*`,
    suyoCerrado: 'ya no lo tiene vinculado',
    tuCerrado: 'Ya no lo tienes vinculado',
    gracias: '¡Gracias! 👋',
    tramo: '🔗 Vinculado',
    seCierraSolo: 'el coche se desvincula de ti solo',
    llevaDesde: h => `vinculado desde las ${h}`,
    seLeCierra: 'se le desvincula',
    conElAbierto: m => `con el *${m}* vinculado`,
    abiertoAdj: 'vinculado',
    cerrareTu: 'lo desvincularé',
    heCerrado: m => `he desvinculado el *${m}*`,
    cerrarEl: m => `desvincular el *${m}*`,
    otraVez: 'y lo vuelvo a vincular',
    sigueOk: m => `el *${m}* sigue vinculado`,
    loCerrare: 'lo desvincularé',
    durante: d => `🔗 ${d} vinculado`,
    resumenSinKm: (m, d) => `📍 ${m} vinculado · ${d}`,
    alAcabar: 'Al desvincularlo',
    noTerminado: 'no lo he desvinculado',
    sigueAbierto: 'El vehículo sigue vinculado: no has perdido nada.',
    hastaProximo: 'hasta que se vuelva a vincular',
    terminado: '🔴 *Vehículo desvinculado*',
  },
};
const W = tipo => (tipo === 'viaje' ? PALABRAS.viaje : PALABRAS.turno);
// Los botones de abrir, cerrar y lavado de cada uno (ver BTN_V_*).
const IDS = tipo => (tipo === 'viaje'
  ? { abrir: BTN_V_ABRIR, cerrar: BTN_V_CERRAR, lavado: BTN_V_LAVADO }
  : { abrir: BTN_ABRIR, cerrar: BTN_CERRAR, lavado: BTN_LAVADO });

const conCabecera = (cabecera, texto) => (cabecera ? `${cabecera}\n\n${texto}` : texto);

// ══════════════════════════════════════════════════════════════════════════
// EL CONDUCTOR, Y LA OFICINA CON LOS MISMOS BOTONES (29/10/2026)
// ══════════════════════════════════════════════════════════════════════════

// «Entregar coche», con las palabras exactas. Lo que importa es el MOMENTO: se
// pulsa al ARRANCAR hacia donde está el compañero, no al llegar. Desde esa hora
// se cuentan los km del trayecto de entrega, que es lo que se audita.
const AYUDA_ENTREGAR = '🚗 *Entregar coche*: púlsalo justo *antes de salir* hacia donde está tu compañero ' +
  'para darle el coche, no cuando ya se lo hayas dado.';

/**
 * El saludo. Con su nombre de pila y nada más: es lo primero que lee.
 *
 * CON EL BOTÓN «VER MIS TURNOS» (13/10/2026). Camilo: «déjales la opción
 * siempre de ver turnos sin necesidad de iniciar el turno o escribir alguna
 * matrícula, siempre y cuando estén en la base». Quien tiene ficha (los de
 * Madrid) los ve sin abrir turno; a los de Barcelona no se les ofrece, que aún
 * no tienen planificador. Ni a la oficina, que no hace turnos.
 */
async function bienvenida(telefono, p, cabecera) {
  const hola = p.pila ? `👋 ¡Hola, ${p.pila}! Qué gusto saludarte.` : '👋 ¡Hola! Qué gusto saludarte.';
  const conTurnos = p.tipo === 'turno' && !deOtraSede(p) && !!p.conductorId;
  const texto = conCabecera(cabecera, `${hola}\n\n` +
    `${W(p.tipo).paraEmpezar}${deOtraSede(p) ? '' : ' y te desbloqueo el motor'}.\n\n` +
    '✍️ Escríbela todo junto, *sin espacios ni guiones*. Ejemplo: *1234ABC*' +
    (conTurnos ? '\n\n📅 Si solo quieres ver tus turnos, pulsa *Ver mis turnos*: no hace falta vincular el vehículo.' : ''));
  if (conTurnos) await enviarBotones(telefono, texto, [{ id: BTN_TURNOS, titulo: '📅 Ver mis turnos' }]);
  else await enviarTexto(telefono, texto);
}

/** Primer mensaje del panel: el coche, desde cuándo, y las puertas. */
async function mensajePuertas(telefono, t, cabecera, vehiculo) {
  const pu = puertasDe.get(tel9(telefono));
  const estadoPuertas = pu && pu.matricula === t.matricula
    ? `\n${pu.abierta ? '🔓 Orden de abrir enviada' : '🔒 Orden de cerrar enviada'}` : '';
  const entrega = t.relevo
    ? `\n🚗 Saliste a entregar el coche a las ${hora(t.relevo)}`
    : `\n\n${AYUDA_ENTREGAR}`;
  const ids = IDS(t.tipo);
  await enviarBotones(telefono,
    conCabecera(cabecera, `🚘 *${t.matricula}*${vehiculo ? ` · ${vehiculo}` : ''}\n` +
      `${W(t.tipo).desde(hora(t.inicio))}${estadoPuertas}${entrega}`),
    [{ id: ids.abrir, titulo: '🔓 Abrir puertas' }, { id: ids.cerrar, titulo: '🔒 Cerrar puertas' },
     { id: BTN_ENTREGAR, titulo: '🚗 Entregar coche' }]);
}

/**
 * Segundo mensaje del panel. El lavado solo mientras queden días (hasta el
 * 15/10). A uno de Barcelona, solo «Terminar turno»: ni lavado ni turnos. A la
 * oficina, lavado y «Terminar viaje»: turnos no tiene.
 */
async function mensajeOpciones(telefono, texto = '📋 Más opciones:') {
  const p = await fichaje.participa(telefono);
  const bcn = deOtraSede(p);
  const tipo = p && p.tipo === 'viaje' ? 'viaje' : 'turno';
  await enviarBotones(telefono, texto, [
    ...(lavado.visible() && !bcn ? [{ id: IDS(tipo).lavado, titulo: '🧽 Código de lavado' }] : []),
    ...(bcn || tipo === 'viaje' ? [] : [{ id: BTN_TURNOS, titulo: '📅 Ver mis turnos' }]),
    { id: BTN_TERMINAR, titulo: W(tipo).terminar },
  ]);
}

/** El panel entero: siempre los mismos botones, en dos mensajes. */
async function panelTurno(telefono, t, cabecera, vehiculo) {
  await mensajePuertas(telefono, t, cabecera, vehiculo);
  await mensajeOpciones(telefono);
}

/**
 * Todo lo que escribe un conductor o alguien de la oficina. Se hace cargo
 * (devuelve true), salvo cuando la oficina escribe la matrícula de un coche que
 * es mejor llevar al panel de puertas (devuelve false: ver `antesDelViaje`).
 */
async function textoCoche(telefono, t, p) {
  const { abierto, turno } = await fichaje.estado(telefono);
  const w = W(abierto ? turno.tipo : p.tipo);

  if (p.soloCerrar) {
    if (abierto) await panelTurno(telefono, turno, w.sinCerrar);
    else await enviarTexto(telefono, w.ninguno);
    return true;
  }

  // Los turnos, solo el conductor: la oficina no los tiene.
  if (p.tipo === 'turno' && (TURNOS_PALABRA.test(t) || preguntaPorTurnos(t))) { await verTurnos(telefono, p, abierto); return true; }
  if (LAVADO_PALABRA.test(t)) { await codigoLavado(telefono, p, abierto); return true; }
  if (/^desbloquear$/i.test(t)) { await desbloquear(telefono); return true; }
  if (/^km$/i.test(t)) { await verKm(telefono); return true; }
  if (abierto && NOLOTENGO_PALABRA.test(t)) { await noLoTengo(telefono); return true; }

  const mat = comoMatricula(t);
  if (MAT.test(mat)) {
    const m = normMat(mat);
    if (!abierto) {
      if (p.tipo === 'viaje') {
        const antes = await antesDelViaje(telefono, m);
        if (antes !== null) return antes;
      }
      await abrir(telefono, m);
      return true;
    }
    if (normMat(turno.matricula) === m) {
      await panelTurno(telefono, turno, w.ya(turno.matricula));
      return true;
    }
    // OTRO COCHE CON EL TURNO ABIERTO: no se cambia solo. Cambiar de coche es
    // cerrar un turno —y quizá bloquear un motor— y abrir otro; que lo decida él.
    await enviarTexto(telefono,
      `⚠️ ${w.tienes(turno.matricula)}\n\n` +
      `Si has cambiado de coche, pulsa primero *${w.boton}* y luego escríbeme la matrícula del nuevo (*${m}*).`);
    await mensajeOpciones(telefono);
    return true;
  }

  if (abierto) {
    await panelTurno(telefono, turno, `👋 Hola${p.pila ? ', ' + p.pila : ''}. ${w.sigues(turno.matricula)}`);
  } else {
    await bienvenida(telefono, p);
  }
  return true;
}

/** Empieza el turno (o el viaje de la oficina) en ese coche y enseña el panel. */
async function abrir(telefono, matricula) {
  const p = await fichaje.participa(telefono);
  const w = W(p && p.tipo);
  let r;
  try {
    // Sin el candado del alta de la gestoría (db/304): el bot sigue con el flujo
    // antiguo hasta que Camilo diga (27/11/2026).
    r = await fichaje.iniciar({ telefono, matricula, comprobarAlta: false });
  } catch (e) {
    console.error('❌ [FICHAJE] iniciar:', e.message);
    await enviarTexto(telefono, `❌ Ahora mismo no he podido ${w.empezar}. Vuelve a escribirme la matrícula en un momento; si sigue igual, comunícate con Tráfico.`);
    return;
  }
  if (!r.ok) {
    if (r.motivo === 'no-participa') {
      await enviarTexto(telefono, 'ℹ️ No tienes activado el uso de coches por aquí. Si crees que es un error, avisa a Tráfico.');
      return;
    }
    if (r.motivo === 'otra-sede') {
      await enviarTexto(telefono, `❌ El *${r.matricula}* es un coche de ${r.sede}: por aquí no se lleva. ` +
        'Revisa la matrícula y escríbemela otra vez, todo junto (ejemplo: *1234ABC*). Si es correcta, comunícate con Tráfico.');
      return;
    }
    // Un conductor de Barcelona con un coche que no está en Vehículos: no se
    // sabe de dónde es, y eso es lo que se le dice.
    if (r.motivo === 'coche-sin-sede') {
      await enviarTexto(telefono, `❌ El *${r.matricula}* no lo tengo como coche de ${r.sedePersona}. ` +
        'Revisa la matrícula y escríbemela otra vez, todo junto (ejemplo: *1234ABC*). Si es de allí, comunícate con Tráfico.');
      return;
    }
    if (r.motivo === 'sin-matricula') {
      await enviarTexto(telefono, `❌ No encuentro la matrícula *${matricula}*. Revísala y escríbemela otra vez, ` +
        'todo junto (ejemplo: *1234ABC*). Si es correcta, comunícate con Tráfico.');
      return;
    }
    // El coche tiene corte y al que lo tenía se le bloquearía: la misma regla
    // que «Terminar turno», parado y apagado antes de pasar de manos.
    if (r.motivo === 'ocupado-en-marcha') {
      await enviarTexto(telefono,
        `🚗 El *${r.turno.matricula}* está en marcha ahora mismo (${r.velocidad} km/h) y figura con *${r.turno.nombre}*.\n\n` +
        'Cuando esté parado y apagado, vuelve a escribirme la matrícula y el coche pasa a ser tuyo.');
      return;
    }
    if (r.motivo === 'ocupado-encendido') {
      await enviarTexto(telefono,
        `🔑 El *${r.turno.matricula}* tiene el contacto puesto. *Apágalo* y vuelve a escribirme la matrícula: ` +
        `${W(r.turno.tipo).cierraDe(r.turno.nombre)} y el coche pasa a ser tuyo.`);
      return;
    }
    // Solo si otro mensaje le ganó por milésimas al guardar: se reintenta y ya.
    if (r.motivo === 'coche-ocupado') {
      await enviarTexto(telefono,
        `⚠️ El *${r.turno.matricula}* figura todavía con *${r.turno.nombre}* desde las ${hora(r.turno.inicio)}.\n\n` +
        `Pídele que pulse *Entregar coche* o *${W(r.turno.tipo).boton}* y vuelve a escribirme la matrícula. ` +
        'Si no puedes localizarle, avisa a Tráfico.');
      return;
    }
    if (r.motivo === 'ya-abierto') { await panel(telefono, '⚠️ Ya tenías algo abierto.'); return; }
    await enviarTexto(telefono, `❌ No he podido ${w.empezar}. Comunícate con Tráfico.`);
    return;
  }

  const t = r.turno;
  const wt = W(t.tipo);
  // A quien tenía el coche se le dice que su turno se ha cerrado: si no, se
  // queda esperando a que alguien le confirme que ya puede irse. También cuando
  // quien lo coge es alguien de la oficina (un viaje).
  if (r.relevoDe) avisarAlQueEntrega(r.relevoDe, r.quien && r.quien.nombre).catch(() => {});

  // El estado del motor va DESTACADO: si no se pudo liberar, hay que saberlo antes de
  // subirse al coche, no descubrirlo al girar la llave. Y se distingue "lo he
  // desbloqueado" de "ya estaba libre": decir "desbloqueado" cuando no se ha tocado
  // nada enseña a no fiarse del mensaje.
  const m = r.motor || {};
  const sinMotor = r.bloqueoActivo && !m.hecho;
  const motor = !r.bloqueoActivo ? ''
    : m.hecho
      ? (m.yaEstaba ? '\n🔓 El motor ya está libre: puedes arrancar' : '\n🔓 *Motor desbloqueado*: ya puedes arrancar')
      : `\n🔒 *ATENCIÓN: el motor NO se ha desbloqueado*\n_${m.motivo || 'motivo desconocido'}_`;
  const suyo = r.relevoDe ? W(r.relevoDe.tipo).suyoCerrado : '';
  const relevo = !r.relevoDe ? ''
    : r.relevoDe.sinBoton
      ? `\n🔄 El coche figuraba con *${r.relevoDe.nombre}*: ${suyo} y desde ahora el responsable eres tú.`
      : `\n🔄 *${r.relevoDe.nombre}* te ha dado el coche: ${suyo}.`;
  // MAPON CAÍDO (05/10/2026): queda apuntado, pero ni motor ni puertas.
  const sinMapon = r.sinMapon ? avisoSinMapon(wt) : '';
  const cabecera = `${wt.iniciado(p && p.pila)}${motor}${sinMapon}${relevo}`;

  puertasDe.delete(tel9(telefono));
  if (sinMotor) {
    // Sin motor no hay turno que valga: el reintento va primero y a mano.
    await enviarBotones(telefono, `${cabecera}\n\nPulsa *Reintentar* en un momento; si sigue igual, avisa a Tráfico.`,
      [{ id: BTN_MOTOR, titulo: '🔓 Reintentar' }]);
    await panelTurno(telefono, t, null, r.vehiculo);
    return;
  }
  await panelTurno(telefono, t, cabecera, r.vehiculo);
}

/**
 * Al que tenía el coche: su turno (o su viaje) se ha cerrado porque otro lo ha
 * cogido. Si no pulsó «Entregar coche» se le dice quién lo tiene y que avise si
 * no se lo ha dado él: una matrícula mal escrita le quita el coche a otro, y
 * así se entera en el momento.
 */
/**
 * «NO TENGO YO EL COCHE» y el coche pasa a quien lo lleva en BOLT: a ese
 * compañero, su panel con por qué tiene el coche; y si el motor no se pudo
 * soltar, que lo sepa antes de girar la llave (como al vincular). Lo usa
 * también el portal de conductores (26/11/2026). `r` = lo de fichaje.noLoTengo.
 */
async function avisarAlQueRecibe(telefono, r) {
  if (!r || !r.pasa || !r.pasa.ok) return;
  const t = r.turno, m = r.pasa.motor || {};
  const pila = (await fichaje.participa(telefono) || {}).pila || 'Tu compañero';
  const porQue = `${pila} dice que no lo tiene y en BOLT ${(r.bolt && r.bolt.porque) === 'ahora' ? 'lo llevas tú' : 'fuiste el último con él'}`;
  try {
    // Si quien lo recibe ya usa el portal, sin los botones del bot.
    if (await usaElPortal(r.pasa.telefono, await fichaje.participa(r.pasa.telefono))) {
      const sinMotor = r.pasa.bloqueoActivo && !m.hecho
        ? `\n\n🔒 *ATENCIÓN: el motor NO se ha desbloqueado* (_${m.motivo || 'motivo desconocido'}_). Si no arranca, avisa a Tráfico.` : '';
      await enviarTexto(r.pasa.telefono, `🔗 *Te he vinculado el ${t.matricula}*: ${porQue}. Si no lo tienes tú, avisa a Tráfico.` +
        `${sinMotor}\n\nEl coche lo gestionas en tu portal: ${PORTAL}`);
      return;
    }
    if (r.pasa.bloqueoActivo && !m.hecho) {
      await enviarBotones(r.pasa.telefono,
        `🔒 *ATENCIÓN: el motor del ${t.matricula} NO se ha desbloqueado*\n_${m.motivo || 'motivo desconocido'}_\n\n` +
        'Pulsa *Reintentar* en un momento; si sigue igual, avisa a Tráfico.', [{ id: BTN_MOTOR, titulo: '🔓 Reintentar' }]);
    }
    await panelTurno(r.pasa.telefono, r.pasa.turno,
      `🔗 *Te he vinculado el ${t.matricula}*: ${porQue}. Si no lo tienes tú, avisa a Tráfico.`, r.pasa.vehiculo);
  } catch (e) { console.error('⚠️ [FICHAJE] no le llegó el aviso al compañero:', e.message); }
}

async function avisarAlQueEntrega(t, quienEntra) {
  if (!t || !t.telefono) return;
  const w = W(t.tipo);
  const quien = quienEntra || 'tu compañero';
  const km = t.km == null ? '' : `\n🛣️ ${t.km} km` + (t.kmRelevo == null ? '' : ` (${t.kmRelevo} del trayecto de entrega)`);
  const titulo = t.sinBoton ? `🔄 *${quien} ha cogido el ${t.matricula}*` : '🔄 *Coche entregado*';
  const pie = t.sinBoton
    ? `${w.tuCerrado} y el coche pasa a ser responsabilidad suya. Si no se lo has dado tú, avisa a Tráfico.`
    : `${w.tuCerrado}. ${w.gracias}`;
  await enviarTexto(t.telefono,
    `${titulo}\n\n🚘 ${t.matricula} → lo tiene *${quien}* desde las ${hora(t.fin)}\n` +
    `${w.tramo}: ${fichaje.horaES(t.inicio)} → ${fichaje.horaES(t.fin)} (${fichaje.duracion(t.fin - t.inicio)})${km}\n\n` + pie);
}

/** Abrir o cerrar las puertas del coche del turno. */
async function puertasConductor(telefono, p, abrirlas) {
  const { abierto, turno } = await fichaje.estado(telefono);
  if (!abierto) {
    await bienvenida(telefono, p, 'Primero dime qué coche llevas.');
    return;
  }
  // Las de un coche de SU sede. Con un turno a medio cerrar (`soloCerrar`), el
  // coche de ese turno, que ya se miró al empezarlo.
  const r = await puertas.ejecutar({
    telefono, conductorId: turno.conductorId, nombre: turno.nombre,
    matricula: turno.matricula, unitId: turno.unitId, abrir: abrirlas,
    sede: p && p.soloCerrar ? null : ((p && p.sede) || SEDE_FLOTA),
  });
  if (!r.ok) {
    await enviarTexto(telefono, r.sinMapon ? puertas.SIN_SERVICIO : `${puertas.emojiFallo(r)} ${puertas.textoFallo(r, abrirlas)}`);
    return;
  }
  puertasDe.set(tel9(telefono), { matricula: turno.matricula, abierta: abrirlas });
  await mensajePuertas(telefono, turno);
}

/**
 * «Entregar coche», o deshacerlo si se pulsó sin querer. En el viaje de la
 * oficina también desde el 29/10/2026 (la base lo admite desde db/224).
 */
async function entregar(telefono, si) {
  const antes = await fichaje.estado(telefono);
  if (si && antes.abierto && antes.turno.relevo) {
    await enviarBotones(telefono,
      `🚗 Ya lo tenías anotado: saliste a entregar el coche a las ${hora(antes.turno.relevo)}.`,
      [{ id: BTN_ENTREGAR_NO, titulo: '↩️ Aún no he salido' }, { id: BTN_TERMINAR, titulo: W(antes.turno.tipo).terminar }]);
    return;
  }
  let r;
  try { r = await fichaje.marcarRelevo(telefono, si); }
  catch (e) {
    // En un viaje, con db/224 aún sin aplicar, la base no lo deja apuntar.
    console.error('❌ [FICHAJE] entregar coche:', e.message);
    await enviarTexto(telefono, '❌ Ahora mismo no he podido apuntarlo. Inténtalo en un momento; si sigue igual, comunícate con Tráfico.');
    return;
  }
  if (!r.ok) {
    const p = await fichaje.participa(telefono);
    return panel(telefono, W(p && p.tipo).ninguno);
  }
  const t = r.turno;
  const w = W(t.tipo);
  if (!si) {
    await mensajePuertas(telefono, t, `↩️ *Quitado.* ${w.sigues(t.matricula)}`);
    return;
  }
  await enviarBotones(telefono,
    `🚗 *Anotado: sales a entregar el coche* (${hora(t.relevo)}).\n` +
    'Desde ahora cuento los km hasta que se lo des.\n\n' +
    `Cuando llegues, tu compañero solo tiene que escribirme la matrícula: ${w.seCierraSolo}. ` +
    `Si no hay nadie a quien dárselo, *apaga el coche* y pulsa *${w.boton}*.\n\n` +
    '_Si lo has pulsado sin querer, pulsa *Aún no he salido*._',
    [{ id: BTN_ENTREGAR_NO, titulo: '↩️ Aún no he salido' }, { id: BTN_TERMINAR, titulo: w.terminar }]);
}

/** Sus turnos de hoy a 7 días. */
async function verTurnos(telefono, p, conTurno) {
  if (deOtraSede(p)) {
    await enviarTexto(telefono, NO_DISPONIBLE('planificador'));
    if (conTurno) await mensajeOpciones(telefono);
    return;
  }
  try {
    const { textoTurnos } = require('../modules/Planificacion/turnos.service');
    const r = await textoTurnos({ phone: telefono, nombreSesion: p && p.nombre });
    console.log(`📅 [Turnos] …${String(telefono).slice(-4)} → ${r.nombre || '?'} (por ${r.como})`);
    await enviarTexto(telefono, r.texto);
  } catch (e) {
    console.error('❌ [Turnos] textoTurnos:', e.message);
    await enviarTexto(telefono, 'No pude cargar tus turnos ahora mismo. Inténtalo en un momento, por favor.');
  }
  if (conTurno) await mensajeOpciones(telefono);
}

/** Un código de lavado Ballenoil (hasta el 15/10/2026). */
async function codigoLavado(telefono, p, conTurno) {
  if (deOtraSede(p)) {
    await enviarTexto(telefono, NO_DISPONIBLE('Ballenoil'));
  } else if (!lavado.visible()) {
    await enviarTexto(telefono, 'ℹ️ Los códigos de lavado ya no se reparten por aquí.');
  } else {
    let r = null;
    try { r = await lavado.solicitar({ telefono, conductorId: p && p.conductorId, idBolt: p && p.nombre }); }
    catch (e) { console.error('❌ [Lavado] solicitar:', e.message); }
    if (r) console.log(`🧽 [Lavado] …${String(telefono).slice(-4)} → ${r.codigo}${r.repetido ? ' (repetido)' : ''}`);
    await enviarTexto(telefono, lavado.mensaje(r));
  }
  if (conTurno) await mensajeOpciones(telefono);
}

/** Los botones del panel: los ids de siempre del conductor y los de la oficina (BTN_V_*). */
async function botonConductor(telefono, id, p) {
  const { abierto, turno } = await fichaje.estado(telefono);
  if (id === BTN_ABRIR || id === BTN_CERRAR || id === BTN_V_ABRIR || id === BTN_V_CERRAR) {
    return puertasConductor(telefono, p, id === BTN_ABRIR || id === BTN_V_ABRIR);
  }
  if (id === BTN_LAVADO || id === BTN_V_LAVADO) return codigoLavado(telefono, p, abierto);
  if (id === BTN_TURNOS) return verTurnos(telefono, p, abierto);
  if (id === BTN_CAMBIAR) {
    // De mensajes viejos: cambiar de coche es terminar el turno y empezar otro.
    if (abierto) {
      const w = W(turno.tipo);
      await enviarTexto(telefono, `${w.tienes(turno.matricula)} ` +
        `Para cambiar de coche, pulsa primero *${w.boton}* y luego escríbeme la nueva matrícula.`);
      return mensajeOpciones(telefono);
    }
    return bienvenida(telefono, p);
  }
}

// ══════════════════════════════════════════════════════════════════════════
// LA OFICINA: ANTES DE EMPEZAR EL VIAJE
// ══════════════════════════════════════════════════════════════════════════

/** ¿Tiene el permiso de puertas de oficina (el panel de routes/botPuertas.js)? */
async function puertasDeOficina(telefono) {
  const a = await require('./repo/puertas').quienPuedeAbrir(telefono).catch(() => null);
  return !!(a && a.puede && a.tipo === 'usuario');
}

/**
 * LA MATRÍCULA EMPIEZA EL VIAJE (29/10/2026), salvo en dos casos en los que a lo
 * mejor solo quería abrirle o cerrarle el coche a alguien, que la oficina con el
 * permiso de puertas también hace por aquí:
 *   · un coche de OTRA SEDE: los viajes son solo de Madrid. Con el permiso, al
 *     panel de puertas, como hasta ahora; sin él, `abrir` le dice de dónde es.
 *   · un coche que LLEVA OTRA PERSONA ahora mismo. Al conductor se le da sin
 *     preguntar —es su relevo—, pero cogerlo le cierra el turno al que lo lleva,
 *     y eso no puede pasar por escribir la matrícula para abrirle las puertas.
 *     Se dice quién lo lleva y se pregunta; con el permiso, además, el panel de
 *     puertas, que trae su «Iniciar viaje».
 * Devuelve null si se empieza ya; si no, true (contestado aquí) o false (sigue
 * el panel de puertas).
 */
async function antesDelViaje(telefono, matricula) {
  const ajena = await otraSede.sedeAjena({ matricula }).catch(() => null);
  if (ajena) return (await puertasDeOficina(telefono)) ? false : null;
  const otro = await fichaje.abiertoDeCoche(matricula, telefono).catch(() => null);
  if (!otro) return null;
  const wo = W(otro.tipo);
  const quien = `⚠️ El *${otro.matricula}* lo lleva *${otro.nombre}*, ${wo.llevaDesde(fichaje.horaES(otro.inicio))}.`;
  if (await puertasDeOficina(telefono)) {
    await enviarTexto(telefono, `${quien}\n\nSi solo quieres abrirle o cerrarle el coche, usa los botones de abajo. ` +
      `Si lo vas a coger tú, pulsa *Iniciar viaje*: ${wo.seLeCierra} y el coche pasa a ser tuyo.`);
    return false;
  }
  await enviarBotones(telefono,
    `${quien}\n\nSi lo vas a coger tú, pulsa *Coger el coche*: ${wo.seLeCierra} y el coche pasa a ser tuyo.`,
    [{ id: BTN_INICIAR_EN + normMat(matricula), titulo: '🟢 Coger el coche' }]);
  return true;
}

// ══════════════════════════════════════════════════════════════════════════
// COMÚN
// ══════════════════════════════════════════════════════════════════════════

/**
 * El panel: según haya algo abierto o no, unos botones u otros. Devuelve false
 * si ese número no participa (y entonces no se le ha mandado nada).
 */
async function panel(telefono, cabecera) {
  const p = await fichaje.participa(telefono);
  if (!p) return false;
  const { abierto, turno } = await fichaje.estado(telefono);
  // El conductor y la oficina, igual (29/10/2026): con algo abierto, sus
  // botones; sin nada, el saludo que pide la matrícula.
  if (abierto) await panelTurno(telefono, turno, cabecera);
  else if (p.soloCerrar) await enviarTexto(telefono, conCabecera(cabecera, W(p.tipo).ninguno));
  else await bienvenida(telefono, p, cabecera);
  return true;
}

/**
 * Texto recibido. Devuelve true si esta conversación se ha ocupado del mensaje.
 *
 * El conductor y la oficina: todo lo suyo pasa por aquí, sea lo que sea que
 * escriba. Hasta el 29/10/2026 la oficina solo entraba con sus palabras
 * («viaje», «km»…) y a una matrícula le contestaban «indica la matrícula»: la
 * tenía que escribir dos veces.
 */
async function manejarTexto(telefono, texto) {
  const p = await fichaje.participa(telefono);
  if (!p) return false;
  if (await alPortalSiLoUsa(telefono, p)) return true;
  return textoCoche(telefono, String(texto || '').trim(), p);
}

/**
 * Enseña el panel si ese número participa. Lo usa el bot de puertas cuando
 * alguien de la empresa con el fichaje encendido NO tiene el permiso de
 * puertas: en vez de «no tienes permiso», se le lleva a lo suyo.
 */
const panelSiParticipa = async telefono => ((await fichaje.participa(telefono)) ? panel(telefono) : false);

/**
 * El botón del VIAJE para el panel de PUERTAS de la gente de oficina, o null.
 * Con una matrícula ya elegida y nada abierto, el botón EMPIEZA el viaje en ese
 * coche. Los conductores no pasan por ese panel: tienen el suyo.
 */
async function botonDeTurno(telefono, matricula) {
  const p = await fichaje.participa(telefono);
  if (!p || p.tipo === 'turno') return null;
  const boton = (id, title) => ({ type: 'reply', reply: { id, title: String(title).slice(0, 20) } });
  const { abierto, turno } = await fichaje.estado(telefono);
  if (abierto) return boton(BTN_PANEL, W(turno.tipo).mi);
  if (p.soloCerrar) return null;
  const w = W(p.tipo);
  // Los viajes son de coches de Madrid: con uno de Barcelona, la oficina abre
  // y cierra las puertas, pero no se le ofrece empezar un viaje.
  if (matricula && (await otraSede.sedeAjena({ matricula }).catch(() => null))) return null;
  return matricula ? boton(BTN_INICIAR_EN + normMat(matricula), w.iniciar) : boton(BTN_PANEL, w.mi);
}

/** Botón pulsado. Devuelve true si era de esta conversación. */
async function manejarBoton(telefono, buttonId) {
  const id = String(buttonId || '');
  const delPanel = DEL_PANEL.has(id);
  if (!id.startsWith('turno_') && !delPanel) return false;
  const p = await fichaje.participa(telefono);

  // Quien ya usa el portal: todo allí, menos «Sigo en el coche» (ver arriba).
  if (id !== BTN_SIGO && (await alPortalSiLoUsa(telefono, p))) return true;

  // Con los ids de siempre, abrir/cerrar, lavado y turnos son del conductor; la
  // oficina los pulsa en el panel de puertas, con el coche que escribió allí.
  // Los de su viaje llevan los suyos (BTN_V_*, más abajo).
  if (delPanel) {
    if (!p || p.tipo !== 'turno') return false;
    await botonConductor(telefono, id, p);
    return true;
  }

  if (!p) {
    await enviarTexto(telefono, 'ℹ️ No tienes activado el uso de coches por aquí. Si crees que es un error, avisa a Tráfico.');
    return true;
  }
  if (id === BTN_V_ABRIR || id === BTN_V_CERRAR || id === BTN_V_LAVADO) { await botonConductor(telefono, id, p); return true; }
  if (id.startsWith(BTN_INICIAR_EN)) { await abrir(telefono, id.slice(BTN_INICIAR_EN.length)); return true; }
  if (id === BTN_INICIAR || id === BTN_OTRO) {
    const { abierto } = await fichaje.estado(telefono);
    if (abierto) { await panel(telefono, `⚠️ ${W(p.tipo).yaTenias}`); return true; }
    await bienvenida(telefono, p);
    return true;
  }
  if (id === BTN_PANEL) { await panel(telefono); return true; }
  if (id === BTN_SIGO) { await sigo(telefono); return true; }
  if (id === BTN_NOLOTENGO || id.startsWith(BTN_NOLOTENGO + ':')) {
    await noLoTengo(telefono, id.slice(BTN_NOLOTENGO.length + 1));
    return true;
  }
  if (id === BTN_TERMINAR) { await cerrar(telefono); return true; }
  if (id === BTN_KM) { await verKm(telefono); return true; }
  if (id === BTN_MOTOR) { await desbloquear(telefono); return true; }
  if (id === BTN_ENTREGAR) { await entregar(telefono, true); return true; }
  if (id === BTN_ENTREGAR_NO) { await entregar(telefono, false); return true; }
  return false;
}

// ── EL CIERRE DE LAS 14 H (26/10/2026, db/219) ──────────────────────────────
// La lógica está en fichaje.revisarTurnosLargos; aquí, lo que se le dice.

const pilaDe = t => nombreDePila({ nombre: t && t.nombre }) || '';
const PREGUNTA_PORQUE = {
  'en-marcha': ' y el coche está en marcha',
  encendido: ' y el coche está encendido',
  'parado-poco': '',
};

/**
 * La pregunta de las 14 h. `a`: { turno, porque, sinMotor, portal }. A quien ya
 * usa el portal (`portal`), solo «Sigo en el coche»: lo demás, en el portal.
 */
function textoPregunta(a) {
  const t = a.turno;
  const pila = pilaDe(t);
  const w = W(t.tipo);
  const siAcabaste = a.portal
    ? `Si ya has acabado, o el coche no lo tienes tú, desvincúlalo en tu portal: ${PORTAL}`
    : `Si ya has acabado, aparca, apaga el coche y pulsa *${w.boton}*.${a.sinNoLoTengo ? '' : ' ' + PISTA_NOLOTENGO}`;
  return `👋 ${pila ? pila + ', l' : 'L'}levas más de ${fichaje.MAX_HORAS_TURNO} h ${w.conElAbierto(t.matricula)}` +
    `${PREGUNTA_PORQUE[a.porque] || ''}. ¿Sigues en el coche?\n\n` +
    `Si sigues, pulsa *Sigo en el coche* y lo dejo como está. ${siAcabaste}\n\n` +
    `Si no contestas y el coche se queda parado y apagado, ${w.cerrareTu}${a.sinMotor ? '' : ' y bloquearé el motor'}.`;
}

/** Cómo se vuelve a coger el coche: por aquí, o en el portal si ya lo usa. */
const otraVezEn = (w, portal) => (portal ? `vuelve a vincularlo en tu portal: ${PORTAL}` : `escríbeme la matrícula ${w.otraVez}`);

/** Lo que se le dice cuando el repaso le ha cerrado el turno. `a`: { turno, motor, sinSaber, tope, portal }. */
function textoCerrado(a) {
  const t = a.turno;
  const pila = pilaDe(t);
  const w = W(t.tipo);
  const m = a.motor;
  const motor = !m || m.sinControl || m.seQuedaLibre || m.otraSede || m.motivo === 'desactivado' ? ''
    : m.hecho ? ' El motor ha quedado bloqueado.'
      : ' No he podido bloquear el motor: avisa a Tráfico si lo dejas aquí.';
  const porque = a.tope ? `llevaba más de 24 h ${w.abiertoAdj}`
    : a.sinSaber ? `llevaba más de ${fichaje.MAX_HORAS_TURNO} h ${w.abiertoAdj}`
      : `llevaba más de ${fichaje.MAX_HORAS_TURNO} h ${w.abiertoAdj} y el coche estaba parado y apagado`;
  const he = w.heCerrado(t.matricula);
  return `🔴 ${pila ? pila + ', ' + he : he.charAt(0).toUpperCase() + he.slice(1)}: ${porque}.${motor}\n\n` +
    `Si sigues con él, ${otraVezEn(w, a.portal)}.`;
}

/**
 * El repaso de cada 5 minutos (app.js): cierra o pregunta (fichaje) y se lo
 * dice a cada uno. Que un mensaje no salga (la ventana de 24 h cerrada, Meta
 * caído) no para a los demás ni deshace nada.
 */
async function repasarTurnosLargos() {
  const acciones = await fichaje.revisarTurnosLargos();
  const c = { preguntados: 0, cerrados: 0, bloqueados: 0, sinMensaje: 0 };
  for (const a of acciones) {
    let r = null;
    try {
      const portal = await usaElPortal(a.turno.telefono, await fichaje.participa(a.turno.telefono));
      if (a.tipo === 'preguntar') {
        c.preguntados++;
        // «No tengo yo el coche», solo en los coches de Madrid: de Barcelona no hay BOLT aquí.
        const ajena = await otraSede.sedeAjena({ matricula: a.turno.matricula, unitId: a.turno.unitId }).catch(() => null);
        const sigoBoton = { id: BTN_SIGO, titulo: '✅ Sigo en el coche' };
        r = await enviarBotones(a.turno.telefono, textoPregunta({ ...a, sinNoLoTengo: !!ajena, portal }),
          portal ? [sigoBoton]
            : [sigoBoton, { id: BTN_TERMINAR, titulo: W(a.turno.tipo).terminar },
              ...(ajena ? [] : [botonNoLoTengo(a.turno.matricula)])]);
      } else {
        c.cerrados++;
        if (a.motor && a.motor.hecho) c.bloqueados++;
        r = await enviarTexto(a.turno.telefono, textoCerrado({ ...a, portal }));
      }
    } catch (e) { r = { ok: false, error: e.message }; }
    if (r && r.ok === false) {
      c.sinMensaje++;
      console.error(`⚠️ [FICHAJE] No le llegó el aviso de las ${fichaje.MAX_HORAS_TURNO} h a ${a.turno.nombre}: ${r.error}`);
    }
  }
  if (acciones.length) {
    console.log(`⏱️ [FICHAJE] Turnos de más de ${fichaje.MAX_HORAS_TURNO} h: ${c.preguntados} pregunta(s), ` +
      `${c.cerrados} cerrado(s) (${c.bloqueados} con el motor bloqueado)${c.sinMensaje ? `, ${c.sinMensaje} sin mensaje` : ''}`);
  }
  return c;
}

/** Ha pulsado «Sigo en el coche». */
async function sigo(telefono) {
  let r;
  try { r = await fichaje.confirmarSigue(telefono); }
  catch (e) {
    console.error('❌ [FICHAJE] sigo en el coche:', e.message);
    await enviarTexto(telefono, '❌ Ahora mismo no he podido apuntarlo. Inténtalo de nuevo en un momento.');
    return;
  }
  // Quien ya usa el portal pulsa esto (es lo único que el bot le atiende), pero
  // lo que se le contesta no lleva los botones del bot: lo demás, en el portal.
  const p = await fichaje.participa(telefono);
  const portal = await usaElPortal(telefono, p);
  if (!r.ok && r.motivo === 'cerrando') {
    const wc = W(r.turno.tipo);
    return enviarTexto(telefono, `🔴 Justo acabo de ${wc.cerrarEl(r.turno.matricula)}: ` +
      `el coche estaba parado y apagado. Si sigues con él, ${otraVezEn(wc, portal)}.`);
  }
  if (!r.ok) {
    if (portal) return enviarTexto(telefono, textoAlPortal(p, portal));
    return panel(telefono, `${W(p && p.tipo).ninguno} Si vas a coger el coche, escríbeme la matrícula.`);
  }
  // Lo que pasa al acabar la prórroga, tal cual: en marcha se le vuelve a
  // preguntar, pero parado y apagado se cierra sin preguntar más.
  const w = W(r.turno.tipo);
  const ok = `👍 Perfecto, ${w.sigueOk(r.turno.matricula)}. ` +
    `Dentro de ${r.horas} h, si sigue ${w.abiertoAdj}: con el coche en marcha te lo volveré a preguntar, ` +
    `y con el coche parado y apagado ${w.loCerrare}.`;
  if (portal) return enviarTexto(telefono, `${ok} Cuando acabes, desvincúlalo en tu portal: ${PORTAL}`);
  return panel(telefono, `${ok} Cuando acabes, pulsa *${w.boton}*.`);
}

/**
 * «NO TENGO YO EL COCHE» (16/11/2026): se desvincula SIN tocar el motor y el
 * coche pasa a quien lo lleva en BOLT ahora (o al último que salió con él desde
 * que lo vinculó). Ver fichaje.noLoTengo. A quien se le pasa se le dice, con su
 * panel: si no está dentro de las 24 h de WhatsApp no le llega, y no pasa nada.
 * `matricula`: la del botón pulsado; si ya no es la de su coche, no se toca nada.
 */
async function noLoTengo(telefono, matricula) {
  const { abierto, turno } = await fichaje.estado(telefono);
  if (abierto && matricula && normMat(matricula) !== normMat(turno.matricula)) {
    await enviarBotones(telefono,
      `Ese botón era del *${matricula}*, y ahora tienes vinculado el *${turno.matricula}*. ` +
      `Si el *${turno.matricula}* no lo tienes tú, pulsa aquí:`, [botonNoLoTengo(turno.matricula)]);
    return;
  }
  let r;
  try { r = await fichaje.noLoTengo(telefono); }
  catch (e) {
    console.error('❌ [FICHAJE] no tengo el coche:', e.message);
    await enviarTexto(telefono, '❌ Ahora mismo no he podido desvincularlo. Inténtalo de nuevo en un momento; si sigue igual, comunícate con Tráfico.');
    return;
  }
  if (!r.ok) {
    if (r.motivo === 'cerrando') {
      const wc = W(r.turno.tipo);
      return enviarTexto(telefono, `🔴 Justo acabo de ${wc.cerrarEl(r.turno.matricula)}: ` +
        `el coche estaba parado y apagado. Si sigues con él, escríbeme la matrícula ${wc.otraVez}.`);
    }
    if (r.motivo === 'en-curso') return enviarTexto(telefono, '⏳ Un momento: ya lo estoy desvinculando.');
    if (r.motivo === 'lo-llevas-tu') {
      // En BOLT va él conduciendo con este coche: no se desvincula (revisión del 16/11).
      const wl = W(r.turno.tipo);
      return enviarBotones(telefono,
        `🚗 En BOLT sales tú conectado con el *${r.turno.matricula}*${r.bolt.situacion === 'viaje' ? ', en un viaje' : ''}.\n\n` +
        `Si lo llevas tú, aparca, apágalo y pulsa *${wl.boton}*. ` +
        'Si no lo llevas tú, desconéctate de BOLT y vuelve a pulsar *No tengo yo el coche*, o avisa a Tráfico.',
        [{ id: BTN_TERMINAR, titulo: wl.terminar }, botonNoLoTengo(r.turno.matricula)]);
    }
    const p = await fichaje.participa(telefono);
    return panel(telefono, W(p && p.tipo).ninguno);
  }
  const t = r.turno;
  const w = W(t.tipo);
  puertasDe.delete(tel9(telefono));
  const tramo = `${w.tramo}: ${fichaje.horaES(t.inicio)} → ${fichaje.horaES(t.fin)} (${fichaje.duracion(t.fin - t.inicio)})`;
  const quien = (r.otro && r.otro.nombre) || (r.bolt && r.bolt.nombre) || '';
  const comoBolt = r.bolt && r.bolt.porque === 'ahora' ? 'lo lleva ahora en BOLT' : 'fue el último en BOLT con él';

  if (r.yaLoTiene) {
    await enviarTexto(telefono,
      `🔄 *Coche desvinculado*\n\n🚘 ${t.matricula} → ya lo tiene vinculado *${r.yaLoTiene}*\n${tramo}\n\n` +
      `${w.tuCerrado}. El motor no se ha tocado. ${w.gracias}`);
    return;
  }
  if (r.pasa && r.pasa.ok) {
    const m = r.pasa.motor || {};
    const motor = m.hecho && !m.yaEstaba ? `El motor estaba cortado: se ha soltado para ${quien}.` : 'El motor no se ha tocado.';
    await enviarTexto(telefono,
      `🔄 *Coche desvinculado*\n\n🚘 ${t.matricula} → ahora lo tiene vinculado *${quien}*, que ${comoBolt}\n${tramo}\n\n` +
      `${w.tuCerrado}. ${motor} ${w.gracias}`);
    await avisarAlQueRecibe(telefono, r);
    return;
  }

  // Se queda sin nadie: se dice por qué.
  let porque;
  const enBolt = r.bolt && (r.bolt.porque === 'ahora'
    ? `En BOLT lo lleva *${quien || 'una cuenta sin nombre'}*`
    : `En BOLT, el último con este coche fue *${quien || 'una cuenta sin nombre'}*`);
  const razon = {
    'sin-ficha': 'esa cuenta de BOLT no está enlazada a ninguna ficha',
    'de-baja': 'está de baja',
    'sin-telefono': 'no tiene un teléfono en su ficha con el que use el bot',
  }[r.porQueNo] || 'algo ha fallado al vincularlo';
  if (r.otraSede) porque = `De los coches de ${r.otraSede} no compruebo quién lo lleva en BOLT: si lo lleva un compañero, que me escriba la matrícula.`;
  else if (!r.bolt) porque = 'Nadie ha salido en BOLT con este coche desde que lo vinculaste.';
  else if (r.esEl) porque = r.bolt.porque === 'ahora' ? '⚠️ Ojo: en BOLT sigues conectado con este coche.' : 'En BOLT, el último con este coche fuiste tú.';
  else if (r.porQueNo === 'otro-coche') porque = `${enBolt}, pero tiene vinculado el *${r.otro.matriculaSuya}*: avisa a Tráfico.`;
  else porque = `${enBolt}, pero no se lo he podido vincular (${razon}): avisa a Tráfico.`;
  await enviarTexto(telefono,
    `${w.terminado}\n\n🚘 ${t.matricula}\n${tramo}\n\n${porque}\n\n` +
    `${w.tuCerrado} y ahora no lo tiene nadie. El motor no se ha tocado.\nCuando vuelvas a coger un coche, escríbeme su matrícula.`);
}

/**
 * Reintenta el desbloqueo con el turno ya abierto.
 *
 * Si el primer intento falló —el coche estaba sin cobertura, o rodando— el
 * conductor se queda con el motor cortado y sin nada que pulsar. Antes solo
 * quedaba cerrar el turno y volver a abrirlo, y eso ensucia el libro.
 */
async function desbloquear(telefono) {
  const { abierto, turno } = await fichaje.estado(telefono);
  if (!abierto) return panel(telefono, 'No tienes nada abierto.');
  // El de otra sede no se toca desde aquí (02/10/2026): se dice, en vez de
  // un «sigue sin desbloquearse» que invita a insistir.
  const ajena = await otraSede.sedeAjena({ matricula: turno.matricula, unitId: turno.unitId }).catch(() => null);
  if (ajena) {
    return panel(telefono, `🔑 El motor de los coches de ${otraSede.nombreSede(ajena)} no se lleva por aquí. Si no arranca, comunícate con Tráfico.`);
  }
  // Con Mapon caído no hay motor que tocar (05/10/2026).
  if (!fichaje.maponDisponible()) {
    return panel(telefono, '🔧 Ahora mismo no puedo tocar el motor: hay un problema con un proveedor externo, ajeno a Telecab. ' +
      'Comunícate con Tráfico.');
  }

  const antes = await fichaje.estadoMotor(turno.unitId);
  if (!fichaje.BLOQUEO_ACTIVO) {
    return panel(telefono, `🔓 El motor de *${turno.matricula}* está libre: puedes arrancar.`);
  }
  if (antes.sabemos && !antes.bloqueado) {
    return panel(telefono, `🔓 El motor de *${turno.matricula}* ya está libre.`);
  }
  const r = await fichaje.liberarMotor(turno.unitId);
  if (r.hecho) return panel(telefono, `🔓 *Motor desbloqueado* en ${turno.matricula}. Ya puedes arrancar.`);
  await enviarBotones(telefono,
    `🔒 Sigue sin desbloquearse.\n_${r.motivo}_\n\nVuelve a intentarlo en un minuto; si no, avisa a Tráfico.`,
    [{ id: BTN_MOTOR, titulo: '🔓 Reintentar' }]);
}

async function verKm(telefono) {
  const { abierto, turno } = await fichaje.estado(telefono);
  if (!abierto) return panel(telefono, 'No tienes nada abierto.');
  const km = await fichaje.kmDelTurno(turno);
  const dur = fichaje.duracion(Math.floor(Date.now() / 1000) - turno.inicio);
  const w = W(turno.tipo);
  const texto = km ? `📍 *Llevas ${km.km} km* en ${turno.matricula}\n${w.durante(dur)} · ${km.trayectos} trayecto(s)`
    : `${w.resumenSinKm(turno.matricula, dur)}\n(No he podido leer los km ahora mismo)`;
  await enviarTexto(telefono, texto);
  await mensajeOpciones(telefono);
}

async function cerrar(telefono) {
  const p = await fichaje.participa(telefono);
  let r;
  try {
    r = await fichaje.terminar(telefono);
  } catch (e) {
    console.error('❌ [FICHAJE] terminar:', e.message);
    await enviarTexto(telefono, `❌ Ahora mismo no he podido ${W(p && p.tipo).terminarVerbo}. ` +
      'Inténtalo de nuevo en un momento; si sigue igual, comunícate con Tráfico.');
    return;
  }
  const abiertoAhora = r.turno || {};
  const w = W(abiertoAhora.tipo);
  // Con «No tengo yo el coche»: si va en marcha o encendido porque lo lleva un
  // compañero, este es justo el mensaje que le dejaba atrapado (16/11/2026).
  const deNuevo = [{ id: BTN_TERMINAR, titulo: w.terminar }, botonNoLoTengo(abiertoAhora.matricula)];
  // Va conduciendo. Se queda ABIERTO a propósito: terminar es lo que corta el
  // motor, y hacerlo rodando lo inmovilizaría donde quiera que pare.
  if (!r.ok && r.motivo === 'coche-en-marcha') {
    await enviarBotones(telefono,
      `🚗 *Estás en marcha* (${r.velocidad} km/h).\n\n` +
      `${w.alAcabar} se bloquea el motor, así que *primero aparca* en un sitio seguro y apaga el coche. ` +
      `Cuando estés parado, vuelve a pulsar *${w.boton}*.\n\n` +
      `${PISTA_NOLOTENGO}\n\n` +
      `_${w.sigueAbierto}_`, deNuevo);
    return;
  }
  // PARADO PERO ENCENDIDO: NO SE TERMINA, Y NO HAY ATAJO.
  //
  // Terminar aquí corta el motor con el contacto puesto, y entonces el coche ya no
  // se deja apagar —arranca, anda, y el botón de apagado deja de responder—. Es
  // peor que no bloquearlo. Hubo un botón de "ya lo apagué" para saltarse esto y
  // se quitó a propósito: con el coche encendido no ha terminado.
  if (!r.ok && r.motivo === 'coche-encendido') {
    await enviarBotones(telefono,
      '🔑 *Apaga el coche primero*\n\n' +
      `Tienes el contacto puesto, así que ${w.noTerminado}. ${w.alAcabar} se ` +
      'bloquea el motor, y si lo hago ahora *te quedas sin poder apagarlo*.\n\n' +
      `Apágalo del todo y vuelve a pulsar *${w.boton}*.\n\n` +
      `${PISTA_NOLOTENGO}\n\n` +
      `_${w.sigueAbierto}_`, deNuevo);
    return;
  }
  if (!r.ok) return panel(telefono, '⚠️ No tenías nada abierto.');

  const t = r.turno;
  puertasDe.delete(tel9(telefono));
  const dur = fichaje.duracion(t.fin - t.inicio);
  const entrega = t.relevo
    ? `\n🚗 Entrega: ${t.kmRelevo == null ? '—' : t.kmRelevo} km desde las ${hora(t.relevo)}` : '';
  const faltan = (r.faltan || []).map(n => `*${n}*`).join(', ');
  const m = r.motor || {};
  const motor = !r.bloqueoActivo || m.sinControl ? ''
    : m.seQuedaLibre
      ? `\n🔓 El motor se queda *libre*: este coche también lo lleva ${faltan || 'otra persona'}.`
      : m.sinMapon
        ? '\n🔧 El motor no se ha podido bloquear: hay un problema con un proveedor externo, ajeno a Telecab. Comunícate con Tráfico.'
      // Su compañero ya ha abierto turno en el coche (11/10/2026): es suyo, y se
      // le deja libre. Si el corte llegó a entrar y no se pudo soltar, que avise.
      : m.cogidoPor && (!m.deshecho || m.suelto)
        ? `\n🔓 El motor se queda *libre*: el coche ya lo tiene *${m.cogidoPor}*.`
      : m.hecho
        ? (m.yaEstaba ? '\n🔒 El motor ya estaba bloqueado' : `\n🔒 Motor bloqueado ${w.hastaProximo}`) +
          (faltan ? `\n⚠️ Ojo: este coche lo lleva ${faltan}, sin el bloqueo encendido. Si lo necesita, Tráfico se lo suelta desde el planificador.` : '')
        // Desde el 30/09 no hay repaso: nadie lo reintenta. Lo ve Tráfico en el
        // ciclo de bloqueo de motor (21/10/2026; antes decía «se reintentará»).
        : `\n⚠️ El motor NO se ha bloqueado (_${m.motivo || 'motivo desconocido'}_)` +
          (m.reintentable ? '\n_Queda apuntado para Tráfico: no tienes que hacer nada más._' : '');
  const resumen = `${w.terminado}\n\n🚘 ${t.matricula}\n🕐 ${fichaje.horaES(t.inicio)} → ${fichaje.horaES(t.fin)} (${dur})\n` +
    `🛣️ *${t.km == null ? '—' : t.km} km* recorridos${entrega}${motor}`;

  // Sin «¡Buen descanso!» desde el 13/11/2026: desvincular el coche no es
  // acabar la jornada (ver PALABRAS).
  await enviarTexto(telefono, `${resumen}\n\nGracias${p && p.pila ? ', ' + p.pila : ''}. 👋\n` +
    'Cuando vuelvas a coger un coche, escríbeme su matrícula.');
}

// avisarAlQueEntrega: también cuando el coche se vincula desde el portal de conductores (20/11/2026).
// avisarAlQueRecibe: también desde el portal, en «No tengo yo el coche» (26/11/2026).
module.exports = { manejarTexto, manejarBoton, panel, panelSiParticipa, botonDeTurno, repasarTurnosLargos, textoPregunta, textoCerrado, avisarAlQueEntrega, avisarAlQueRecibe, alPortalSiLoUsa, PORTAL };
