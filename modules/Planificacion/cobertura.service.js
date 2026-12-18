// ============================================================
// COBERTURA · SERVICIO — la semana, y el aviso de turnos
// ============================================================
// Qué plazas quedan sin cubrir esta semana, y el WhatsApp que le dice a cada
// conductor cuándo trabaja. Lee del TABLERO del planificador: cero hojas, lo
// que se ve aquí es exactamente lo que hay en el cuadrante.
//
// ── LAS CINCO COSAS QUE HAY QUE SABER ───────────────────────────────────────
//
// 1. EL APUNTE NUNCA TUMBA EL ENVÍO. Si el registro del aviso falla, el
//    WhatsApp sale igual y el fallo se queda en el log. Al revés —no avisar a
//    nadie porque no se pudo escribir una fila— sería cambiar un problema de
//    contabilidad por uno de operación.
//
// 2. SE MANDA LA PLANTILLA, NO EL DETALLE. El mensaje lleva un botón; el
//    conductor lo pulsa y es el BOT quien le cuenta sus turnos: los de HOY a 7
//    días, contados desde el momento en que pulsa (28/09/2026). Antes se
//    apuntaba la semana avisada para enseñarle esa; ya no hace falta.
//
// 3. UN ENVÍO A LA VEZ, Y LOS DEMÁS ESPERAN (cola desde el 12/11/2026). Dos a
//    la vez se pisarían el contador y duplicarían mensajes; antes el segundo
//    recibía un 409 y no salía. Ahora hace cola y sale después (ver «Los envíos
//    hacen cola», más abajo).
//
// 4. 1,2 SEGUNDOS ENTRE MENSAJES. Son ~50/min, por debajo de los límites de
//    Meta. Un bulk de 200 personas son cuatro minutos: por eso va en segundo
//    plano y no colgado de la petición.
//
// 5. SOLO SE AVISA A QUIEN TRABAJA. Quien libra toda la semana no recibe nada;
//    quien no tiene teléfono en su ficha se apunta como 'sin-telefono' —que es
//    un dato para RRHH— en vez de contarse como error de envío.

const cob = require('./cobertura.repo');
const avisos = require('./avisos.repo');
const { enviarAvisoTurnos, enviarTexto, ventanaAbierta } = require('../../services/whatsapp');

const TZ = 'Europe/Madrid';

/** La semana pedida: 0 = esta, 1 = la que viene… Tope de 8 para no pedir el año. */
const semanaDe = v => Math.max(0, Math.min(8, parseInt(v, 10) || 0));

const hoyMadrid = () => new Intl.DateTimeFormat('en-CA',
  { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

/** Un día cualquiera de la semana pedida (hoy + N semanas), para el tablero. */
function diaDeSemana(semana) {
  const [y, m, d] = hoyMadrid().split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d, 12) + Number(semana || 0) * 7 * 86400000);
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}

const sello = () => new Intl.DateTimeFormat('es-ES',
  { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date());
const sleep = ms => new Promise(r => setTimeout(r, ms));

const RITMO_MS = 1200;   // ~50/min, por debajo de los límites de Meta

// ── La pantalla ────────────────────────────────────────────────────────────

const paraLaPantalla = () => ({ diasSem: cob.DIAS_SEM, turnos: cob.TURNOS });

/**
 * La semana pedida. En la ACTUAL viene además `proximos`: cada conductor de hoy
 * a 7 días, que es lo que enseña la pestaña «Por conductor» y lo que verá él al
 * pulsar «Ver mis turnos». Las semanas que vienen se siguen viendo de lunes a
 * domingo: sirven para planificar, y ahí el lunes todavía no ha pasado.
 */
async function datos(semana) {
  const s = semanaDe(semana);
  const [d, proximos] = await Promise.all([
    cob.datos({ offsetSemana: s }),
    s === 0 ? cob.proximos() : null,
  ]);
  return proximos ? { ...d, proximos } : d;
}

/** A quién se le puede avisar: la ventana de hoy a 7 días en la actual, la semana en las demás. */
async function listaDeAvisos(s) {
  if (s === 0) return (await cob.proximos()).porConductor;
  return (await cob.datos({ offsetSemana: s })).porConductor;
}

/**
 * QUIÉN ES, por su teléfono. Lo usa el bot de las puertas: el sufijo de 9
 * dígitos identifica solo, y autoriza a quien está DE ALTA —quien ya causó baja
 * deja de abrir puertas—.
 *
 * Está en la puerta del módulo y no en su repositorio porque el bot vive fuera:
 * es la única forma de que este módulo pueda cambiar por dentro sin romperlo.
 */
const conductorPorTelefono = telefono => cob.conductorPorTelefono(telefono);

const estadoDeAvisos = semana => avisos.estadoSemana({ dia: diaDeSemana(semanaDe(semana)) });

const informeDeAvisos = dia =>
  avisos.informeDia({ dia: /^\d{4}-\d{2}-\d{2}$/.test(String(dia || '')) ? dia : null });

// ── El aviso de turnos ─────────────────────────────────────────────────────

/** Ver la nota 1: el registro se intenta, y si falla se llora en el log. */
async function apuntar(datos) {
  try { await avisos.registrar(datos); }
  catch (e) { console.error('⚠️ [Turnos] no se pudo registrar el aviso:', e.message); }
}

/**
 * EL AVISO DE TURNOS, SIN PAGAR LA PLANTILLA SI SE PUEDE (19/10/2026). Camilo:
 * «si William o cualquiera le manda la plantilla de los turnos a alguien que
 * tiene la ventana abierta entonces no mandemos petición de plantilla a Meta
 * … que mande los turnos directamente sin la plantilla del principio, si hay
 * cambios entonces que diga "Cambios en tus turnos" y el texto que siempre
 * mandamos, sino entonces simplemente el texto».
 *
 * Desde el 01/10/2026 Meta cobra CADA plantilla, también con la ventana
 * abierta; el texto libre entra en los 1.000 mensajes gratis del mes. Así que:
 *
 *   · VENTANA ABIERTA (con 5 min por delante): sus turnos directamente, en
 *     texto —lo mismo que le llegaría al pulsar «Ver mis turnos»—. Si ya se le
 *     avisó esa semana y su huella ha cambiado desde entonces, encabezados por
 *     «Cambios en tus turnos». Un mensaje en vez de dos, y sin pulsar nada.
 *   · VENTANA CERRADA, o si algo no cuadra (el teléfono no es de esta persona,
 *     no se le encuentra, Meta no acepta el texto): la plantilla de siempre.
 *
 * Devuelve { ok, error, via: 'texto' | 'plantilla', cambio }.
 */
async function avisarTurnos(entrada, { lunes, huella }) {
  if (await ventanaAbierta(entrada.telefono).catch(() => false)) {
    try {
      // Que el teléfono sea de ESTA persona: el texto se arma por el teléfono.
      const p = await cob.conductorPorTelefono(entrada.telefono).catch(() => null);
      const t = p && String(p.conductorId) === String(entrada.id)
        ? await require('./turnos.service').textoTurnos({ phone: entrada.telefono })
        : null;
      if (t && t.texto && (t.nombre || t.como === 'evento')) {
        const antes = await avisos.huellaAvisada({ conductorId: entrada.id, lunes }).catch(() => null);
        const cambio = antes != null && antes !== (huella || '');
        const r = await enviarTexto(entrada.telefono, (cambio ? '*Cambios en tus turnos*\n\n' : '') + t.texto, { origen: 'turnos' });
        if (r.ok) return { ok: true, via: 'texto', cambio };
        console.error(`⚠️ [Turnos] el texto a ${entrada.nombre} no salió (${r.error}): va la plantilla`);
      }
    } catch (e) {
      console.error(`⚠️ [Turnos] texto con la ventana abierta a ${entrada.nombre}: ${e.message}; va la plantilla`);
    }
  }
  const r = await enviarAvisoTurnos(entrada.telefono, entrada.nombre);
  return { ...r, via: 'plantilla', cambio: false };
}
// Lo que queda en el libro de avisos: por dónde salió (para contar lo ahorrado).
const detalleDe = r => (r.ok ? (r.via === 'texto' ? (r.cambio ? 'texto (ventana abierta) · cambios' : 'texto (ventana abierta)') : null) : r.error);

// ── EL AVISO EN EL PORTAL (db/333, 18/12/2026) ─────────────────────────────
// Camilo: los turnos llegan también como aviso del portal de conductores; por
// ahora por las dos vías, y a quien entró desde el 18/12/2026, SOLO por el
// portal (modules/Portal/canal.service.js). El aviso dice lo mismo que el
// WhatsApp —que tiene sus turnos, o que han cambiado— y lleva a «Mis turnos».
const canal = require('../Portal/canal.service');
const push = require('../../services/notificacionesPush');

const ddmm = iso => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '');

/** Le avisa en el portal, si tiene los avisos activos. Nunca lanza. → { enviado, cambio } */
async function avisarPortal(entrada, { lunes, huella, semana }) {
  try {
    const antes = await avisos.huellaAvisada({ conductorId: entrada.id, lunes }).catch(() => null);
    const cambio = antes != null && antes !== (huella || '');
    const r = await push.enviarAConductores([entrada.id], {
      titulo: cambio ? 'Cambios en tus turnos' : 'Tus turnos',
      cuerpo: cambio ? 'Han cambiado tus turnos. Toca para verlos.'
        : semana === 0 ? 'Ya tienes tus turnos de los próximos días. Toca para verlos.'
          : `Ya tienes tus turnos de la semana del ${ddmm(lunes)}. Toca para verlos.`,
      url: '/turnos', etiqueta: 'turnos',
    });
    return { enviado: (r.porConductor.get(String(entrada.id)) || 0) > 0, cambio };
  } catch (e) {
    // Sin db/333 todavía, o el servicio de avisos caído: el WhatsApp sale igual.
    console.error(`⚠️ [Turnos] aviso del portal a ${entrada.nombre}: ${e.message}`);
    return { enviado: false, cambio: false };
  }
}

/** Quién va SOLO por el portal, de esa lista. Si no se puede saber, nadie (sale el WhatsApp de siempre). */
const soloPortalDe = ids => canal.soloPortal(ids).catch(e => {
  console.error('⚠️ [Turnos] no se pudo saber quién va solo por el portal:', e.message);
  return new Set();
});

/**
 * EL AVISO POR SUS CANALES. El del portal a quien lo tenga activo; el WhatsApp
 * (texto o plantilla, ver avisarTurnos) a quien tiene teléfono y no va solo por
 * el portal. Devuelve lo que se apunta en el libro de avisos:
 *   { ok, resultado: 'ok'|'error'|'sin-telefono'|'sin-portal', detalle, via, cambio, portal, error }
 */
async function avisarPorSusCanales(entrada, { lunes, huella, semana, soloPortal }) {
  const portal = await avisarPortal(entrada, { lunes, huella, semana });
  if (soloPortal) {
    return portal.enviado
      ? { ok: true, resultado: 'ok', detalle: 'solo portal' + (portal.cambio ? ' · cambios' : ''), via: 'portal', cambio: portal.cambio, portal: true }
      : { ok: false, resultado: 'sin-portal', detalle: 'solo portal: no tiene los avisos activados',
          error: `${entrada.nombre} solo recibe los turnos por el portal y no tiene los avisos activados`, portal: false };
  }
  if (!entrada.telefono) {
    return portal.enviado
      ? { ok: true, resultado: 'ok', detalle: 'portal (sin teléfono)', via: 'portal', cambio: portal.cambio, portal: true }
      : { ok: false, resultado: 'sin-telefono', error: 'Ese conductor no tiene teléfono en su ficha', portal: false };
  }
  const r = await avisarTurnos(entrada, { lunes, huella });
  const conPortal = d => [d, portal.enviado ? 'portal' : null].filter(Boolean).join(' · ') || null;
  if (r.ok) return { ...r, resultado: 'ok', detalle: conPortal(detalleDe(r) || 'plantilla'), portal: portal.enviado };
  // El WhatsApp falló, pero si el aviso del portal llegó, se ha enterado.
  if (portal.enviado) return { ...r, ok: true, resultado: 'ok', via: 'portal', detalle: `portal · WhatsApp: ${r.error}`.slice(0, 300), portal: true };
  return { ...r, resultado: 'error', detalle: detalleDe(r), portal: false };
}

/** A UN conductor. `idBolt` es como lo llama la pantalla desde siempre; hoy es su id. */
async function enviarAUno({ id, semana }, quienEs) {
  const conductorId = String(id || '').trim();
  if (!conductorId) throw new Error('Falta el conductor');
  const s = semanaDe(semana);

  const porConductor = await listaDeAvisos(s);
  const entrada = porConductor.find(e => String(e.id) === conductorId);
  if (!entrada) throw new Error(s === 0 ? 'Ese conductor no tiene turnos de hoy a 7 días' : 'Ese conductor no tiene turnos esa semana');

  const h = await avisos.huellas({ dia: diaDeSemana(s) });
  const base = {
    ...quienEs, conductorId, telefono: entrada.telefono || null,
    origen: 'cobertura', semanaLunes: h.lunes, huella: h.porConductor.get(conductorId) || '',
  };

  // A QUIEN YA NO ESTÁ NO SE LE MANDA NADA.
  //
  // Sigue saliendo en la pantalla porque sus turnos de esta semana ocurrieron y
  // sus relevos nombran a compañeros que sí están; pero mandarle el cuadrante a
  // alguien a quien has dado de baja no tiene ningún sentido. La pantalla apaga
  // el botón, y aquí se cierra la puerta de verdad: por URL también se dice que
  // no. Queda registrado, que para eso está el libro de avisos.
  if (entrada.deBaja) {
    await apuntar({ ...base, resultado: 'error', detalle: 'ya no está de alta' });
    throw new Error(`${entrada.nombre} ya no está de alta: no se le envían turnos`);
  }

  // Por sus canales (db/333): el portal a quien lo tenga activo; el WhatsApp a
  // quien tiene teléfono y no va solo por el portal.
  const soloPortal = (await soloPortalDe([conductorId])).has(conductorId);
  const r = await avisarPorSusCanales(entrada, { lunes: h.lunes, huella: base.huella, semana: s, soloPortal });
  await apuntar({ ...base, resultado: r.resultado, detalle: r.detalle || null });
  if (!r.ok) throw new Error(r.error);

  console.log(`📅 [Turnos] Aviso enviado a ${entrada.nombre} (semana ${s}, por ${r.via}${r.portal && r.via !== 'portal' ? ' y el portal' : ''})`);
  return { enviado: true, via: r.via, cambio: !!r.cambio, portal: !!r.portal, soloPortal };
}

// ── LOS ENVÍOS HACEN COLA (12/11/2026) ─────────────────────────────────────
// Camilo: «Haz la cola de envíos». Antes había UN envío a la vez y el segundo
// recibía un 409 («Ya hay un envío en marcha») sin que nada quedara apuntado.
// El 12/11 Ángel fue pulsando cuadrantes seguidos en el planificador y, cuando
// uno caía mientras otro seguía enviando, ese no salía: el chip del cuadrante
// seguía diciendo «Avisado» con lo del domingo y nadie se enteraba.
//
// Ahora cada botón deja un TRABAJO en la cola y los trabajos salen de uno en
// uno, con el mismo ritmo (nota 4): nunca hay dos envíos a la vez hablando con
// Meta ni pisándose el contador, que es lo que la regla de antes protegía.
//
//   · Cada trabajo lleva su número y su progreso; el botón que lo pidió sondea
//     el SUYO (`progreso(id)`), y mientras espera dice en qué puesto va.
//   · El mismo envío pedido dos veces (mismo cuadrante, misma gente, misma
//     semana) mientras espera o se está enviando es el MISMO trabajo: un doble
//     clic o un «por si acaso» no manda dos veces.
//   · La cola vive en memoria. Si el proceso se reinicia, lo que estaba
//     esperando se pierde (el botón lo dice y se puede volver a pulsar); lo que
//     ya salió está en `aviso_turnos`.
const _cola = [];
let _actual = null;
const _hechos = [];          // los últimos trabajos terminados, para que su botón vea cómo acabaron
const HECHOS_MAX = 50;
let _ultimoId = 0;

const progresoVacio = () => ({ total: 0, enviados: 0, errores: 0, sinTel: 0, porTexto: 0, porPortal: 0, sinPortal: 0, iniciado: null, fin: null, detalle: [] });

/** Lo que ve el botón de un trabajo. `activo` = todavía no ha acabado (esperando o enviando). */
function estadoDe(t) {
  if (!t) return { desconocido: true, activo: false, total: 0, enviados: 0, errores: 0, sinTel: 0, detalle: [] };
  const puesto = _cola.indexOf(t);
  return {
    trabajo: t.id,
    cuadrante: t.ctx.cuadrante || null,
    usuario: t.ctx.usuario || null,
    pedido: t.pedido,
    activo: !t.hecho,
    enCola: puesto >= 0 ? puesto + 1 : 0,
    ...t.prog,
    detalle: t.prog.detalle.slice(-15),
  };
}

/**
 * El progreso de UN trabajo (el que pidió ese botón) o, sin número, el del que
 * se está enviando ahora —o el último que acabó— y cuántos esperan detrás.
 */
function progreso(id) {
  if (id != null && id !== '') {
    const n = Number(id);
    const t = (_actual && _actual.id === n && _actual) || _cola.find(x => x.id === n) || _hechos.find(x => x.id === n);
    return estadoDe(t);
  }
  const t = _actual || _hechos[_hechos.length - 1] || null;
  return { ...(t ? estadoDe(t) : estadoDe(null)), desconocido: false, activo: !!_actual || _cola.length > 0, enEspera: _cola.length };
}


/**
 * A TODOS los que trabajan esa semana, o a UNA LISTA (un cuadrante del
 * planificador). Misma maquinaria y mismo ritmo; cada trabajo, su progreso.
 *
 * `cuadrante` viene del botón del planificador y se queda en el registro:
 * "William avisó al cuadrante X".
 */
async function enviarABastantes(t) {
  const { semana: s, soloIds, ctx, prog } = t;
  prog.iniciado = sello();
  try {
    const porConductor = await listaDeAvisos(s);
    // La foto de lo que se está avisando, para el registro y el semáforo. Si no
    // puede armarse, el envío sale igual (huella vacía).
    const h = await avisos.huellas({ dia: diaDeSemana(s) })
      .catch(e => { console.error('⚠️ [Turnos] sin huellas:', e.message); return { lunes: null, porConductor: new Map() }; });

    const apunte = (e, resultado, detalle) => h.lunes && apuntar({
      usuarioId: ctx.usuarioId, usuario: ctx.usuario, conductorId: e.id,
      telefono: e.telefono || null, cuadrante: ctx.cuadrante || null,
      origen: ctx.origen, semanaLunes: h.lunes,
      huella: h.porConductor.get(String(e.id)) || '', resultado, detalle,
    });

    // Solo los que trabajan; con `soloIds`, además, solo los pedidos.
    // `!e.deBaja`: quien causó baja a mitad de semana conserva sus turnos hechos
    // y por eso sigue en la lista, pero no se le avisa de nada.
    const lista = porConductor.filter(e =>
      (!soloIds || soloIds.has(String(e.id))) && !e.deBaja && e.dias.some(d => d.trabaja));
    prog.total = lista.length;
    // Quién va SOLO por el portal (db/333): a esos no se les manda WhatsApp.
    const solo = await soloPortalDe(lista.map(e => e.id));

    for (const e of lista) {
      const soloPortal = solo.has(String(e.id));
      const r = await avisarPorSusCanales(e, { lunes: h.lunes, huella: h.porConductor.get(String(e.id)) || '', semana: s, soloPortal });
      if (r.portal) prog.porPortal++;
      if (r.ok) { prog.enviados++; if (r.via === 'texto') prog.porTexto++; }
      else if (r.resultado === 'sin-telefono') { prog.sinTel++; prog.detalle.push(`${e.nombre}: sin teléfono`); }
      else if (r.resultado === 'sin-portal') { prog.sinPortal++; prog.detalle.push(`${e.nombre}: solo portal, sin los avisos activados`); }
      else { prog.errores++; prog.detalle.push(`${e.nombre}: ${r.error}`); }
      await apunte(e, r.resultado, r.detalle || null);
      // El ritmo es por Meta: a quien solo va por el portal no se le manda WhatsApp.
      if (!soloPortal && e.telefono) await sleep(RITMO_MS);
    }
  } finally {
    prog.fin = sello();
  }
  console.log(`📅 [Turnos] Envío ${t.id}${ctx.cuadrante ? ' (' + ctx.cuadrante + ')' : ''} de ${ctx.usuario || '¿?'}, semana ${s}: ` +
    `${prog.enviados} enviados (${prog.porTexto} por texto, sin plantilla; ${prog.porPortal} con aviso del portal) · ` +
    `${prog.errores} err · ${prog.sinTel} sin tel · ${prog.sinPortal} solo portal sin avisos`);
}

/** Saca los trabajos de la cola de uno en uno. Si ya está sacando, no hace nada. */
async function correrCola() {
  if (_actual) return;
  while (_cola.length) {
    _actual = _cola.shift();
    try {
      await enviarABastantes(_actual);
    } catch (e) {
      _actual.prog.errores++;
      _actual.prog.detalle.push(`El envío se cortó: ${e.message}`);
      console.error(`❌ [Turnos] envío ${_actual.id}:`, e.message);
    } finally {
      _actual.hecho = true;
      _hechos.push(_actual);
      if (_hechos.length > HECHOS_MAX) _hechos.shift();
      _actual = null;
    }
  }
}

/**
 * Deja un envío en la cola y vuelve enseguida: son minutos (ver la nota 4) y la
 * petición se cortaría. Devuelve su estado, con su número para sondearlo.
 */
function lanzarMasivo(semana, soloIds, ctx = {}) {
  const s = semanaDe(semana);
  const clave = [s, ctx.cuadrante || '', soloIds ? [...soloIds].sort().join(',') : '*'].join('|');
  // El mismo envío, pedido otra vez mientras espera o se está enviando: el mismo trabajo.
  const igual = [_actual, ..._cola].find(x => x && x.clave === clave);
  if (igual) return { ...estadoDe(igual), repetido: true };
  const t = { id: ++_ultimoId, clave, semana: s, soloIds, ctx, pedido: sello(), prog: progresoVacio(), hecho: false };
  _cola.push(t);
  // Primero se arranca (si no había nada saliendo, este sale ya y deja la cola)
  // y DESPUÉS se mira su puesto: si no, decía «en cola» uno que ya salía.
  correrCola().catch(e => console.error('❌ [Turnos] cola:', e.message));
  return estadoDe(t);
}

/**
 * LOS TURNOS DE CADA UNO DE HOY A 7 DÍAS, con el texto EXACTO que le enseña el
 * bot al pulsar «Ver mis turnos» (15/10/2026). Lo pide Control → Próximas
 * incorporaciones: quien llama a alguien que entra mañana tiene que ver lo mismo
 * que verá él en WhatsApp, y explicárselo. `pilaDe(id)` da el nombre de pila del
 * saludo, como el bot.
 *
 * Devuelve Map(conductor_id → { texto }).
 */
async function proximosDeCadaUno(pilaDe = () => '') {
  const { mensajeProximos } = require('./turnos.service');
  const v = await cob.proximos();
  return new Map((v.porConductor || []).map(e =>
    [String(e.id), { texto: mensajeProximos(e, { ...v, pila: pilaDe(String(e.id)) || '' }) }]));
}

/**
 * LOS PRÓXIMOS DÍAS DE UNA PERSONA, para su portal (conductorestelecab.es,
 * 19/10/2026): de hoy a 7 días, lo mismo que le contesta el bot a «Ver mis
 * turnos», y el evento que esté en marcha si lo hay (esos días el cuadrante es
 * un apaño temporal y conviene decirlo).
 *
 * La ventana de toda la flota se guarda un minuto: la piden doscientas personas
 * desde el móvil y es la misma para todas. Devuelve { desde, hasta, entrada,
 * evento } — `entrada` es null si no le toca nada en la ventana.
 */
let _proximos = null;
async function proximosDe(conductorId) {
  if (!_proximos || Date.now() - _proximos.ts > 60 * 1000) {
    _proximos = { ts: Date.now(), v: cob.proximos() };
    _proximos.v.catch(() => { _proximos = null; });
  }
  const v = await _proximos.v;
  const evento = await require('./eventos.repo').vigenteEn(v.desde).catch(() => null);
  return {
    desde: v.desde, hasta: v.hasta,
    entrada: (v.porConductor || []).find(e => String(e.id) === String(conductorId)) || null,
    evento: evento ? { nombre: evento.nombre, desde: evento.desde, hasta: evento.hasta } : null,
  };
}

module.exports = {
  proximosDeCadaUno, proximosDe,
  paraLaPantalla, datos, conductorPorTelefono, estadoDeAvisos, informeDeAvisos,
  enviarAUno, lanzarMasivo, progreso,
  semanaDe, diaDeSemana,
  // Para las pruebas (db/333): el aviso de una persona por sus canales.
  avisarPorSusCanales,
};
