// ============================================================
// LOS CAMBIOS DE LA IA — preparar, confirmar, rechazar (etapa 2, db/328)
// ============================================================
// Camilo, 14/12/2026: «que permita todas esas cosas si el usuario tiene los
// permisos, pero siempre preguntando antes de hacerlo». Nada queda prohibido
// por ser IA; lo que la persona puede hacer en su pantalla, su IA lo puede
// PREPARAR, y se hace cuando la persona lo CONFIRMA. Este fichero es la única
// puerta para las dos cosas.
//
// EL CAMINO DE UN CAMBIO
//   1. La IA llama a una herramienta que escribe (p. ej. poner_vacaciones).
//      mcp.service ejecuta su `preparar` en solo lectura —lo comprueba todo sin
//      tocar nada— y le pasa aquí lo preparado: `crear` lo guarda como una
//      propuesta pendiente, con su resumen y su caducidad (15 min).
//   2. La persona dice que sí, por uno de dos canales:
//        · 'chat' — en Claude Code, aprobando la llamada a confirmar_cambio, que
//          el programa le enseña SIEMPRE con el resumen (lleva
//          _meta["anthropic/requiresUserInteraction"]: ni el modo automático ni
//          una regla «permitir» se la saltan). Aquí se exige que el resumen sea
//          el guardado, que sea la misma persona y la MISMA conexión: lo que
//          aprobó es lo que se hace, y otra conversación no puede confirmarlo.
//        · 'erp' — pulsando «Confirmar» en /ia/cambios, con su sesión. Es la
//          única vía para los programas que no garantizan esa pregunta (Codex).
//   3. Solo entonces se vuelven a comprobar la persona, el permiso de la
//      pantalla y el `puedeUsar` de la herramienta, se toma la propuesta de UNA
//      vez (pendiente → ejecutando) y se llama a su `ejecutar` FUERA del solo
//      lectura, con el contexto firmado: lo que escriba queda en el libro de
//      auditoría con la persona, el origen «ia · <herramienta>» y el motivo
//      «Pedido a la IA (…) y confirmado por la persona (…) · propuesta N».
//   4. Acaba en 'hecha' o 'fallida', y `datos` se borra.
//
// LOS TOPES. Como mucho 10 cambios ejecutados por minuto y persona (los dos
// canales juntos): una IA que se desboca no puede encadenar confirmaciones más
// deprisa de lo que alguien las lee. El de las propuestas (20/min) lo pone
// mcp.service, que es por donde entran.
//
// LOS ERRORES. Un error de negocio legible (`fallo()` de herramientas/apoyo, o
// cualquier error con `paraLaIA`) llega tal cual a la IA y a la pantalla. Lo
// demás se apunta en el log y se dice uno genérico: los mensajes de dentro
// pueden llevar SQL o datos.
//
// mcp.service y este fichero se necesitan el uno al otro (el catálogo y el
// `quien` viven allí; crear y confirmar, aquí): este pide aquel DENTRO de las
// funciones, cuando los dos ya están cargados.
'use strict';

const repo = require('./propuestas.repo');
const contexto = require('../../services/contexto');
const contadores = require('../../services/contadores');
const permisos = require('../../services/permisos');
const push = require('../../services/notificacionesPush');
const usuarios = require('../Usuarios/usuarios.service');
const { fallo } = require('./herramientas/apoyo');

// Los programas que confirman en el chat: los que SIEMPRE le enseñan a la
// persona la llamada a confirmar_cambio con su resumen y le piden aprobarla
// (Claude Code con _meta["anthropic/requiresUserInteraction"], comprobado en
// su documentación el 14/12/2026: «shows that tool's permission prompt on every
// call … even in acceptEdits, auto, and bypassPermissions»). Los demás (Codex)
// confirman SOLO en el ERP: en ellos no podemos garantizar que pregunten.
const CONFIRMAN_EN_EL_CHAT = Object.freeze(['https://claude.ai/oauth/claude-code-client-metadata']);
const confirmaEnElChat = clienteId => CONFIRMAN_EN_EL_CHAT.includes(String(clienteId || ''));

const LLAVE = '/ia';

const AJUSTES_DE_CASA = Object.freeze({
  caducaMin: 15,            // lo que vive una propuesta sin confirmar
  ejecucionesPorMinuto: 10, // cambios hechos por persona y minuto (chat + ERP)
  maxResumen: 300,          // el resumen es UNA frase para una persona
  maxDetalle: 20000,        // lo que se enseña además del resumen
  maxDatos: 200000,         // lo que hace falta para ejecutar (ids, listas)
  maxResultado: 8000,       // lo que se guarda de lo que devolvió el cambio
});
let ajustes = { ...AJUSTES_DE_CASA };

const ESTADOS = Object.freeze({
  pendiente: 'Por confirmar',
  ejecutando: 'Haciéndose',
  hecha: 'Hecho',
  fallida: 'Falló',
  rechazada: 'Rechazado',
  caducada: 'Caducado',
});

// mcp.service, pedido al usarlo (ver la cabecera).
const nucleo = () => require('./mcp.service');

// ── El ritmo de las ejecuciones, por persona y en memoria ────────────────────
// Ventana deslizante de un minuto, como la de mcp.service. Lo rechazado no
// cuenta. Render tiene una sola instancia: basta memoria.
const ritmo = new Map();   // usuarioId → [ms, …]

/** null si el cambio puede hacerse ya (y lo apunta), o el texto para la persona. */
function pasaElRitmo(usuarioId) {
  const ahora = Date.now();
  const lista = (ritmo.get(usuarioId) || []).filter(t => ahora - t < 60000);
  ritmo.set(usuarioId, lista);
  if (lista.length >= ajustes.ejecucionesPorMinuto) {
    const espera = Math.ceil((lista[0] + 60000 - ahora) / 1000);
    return `Has confirmado muchos cambios seguidos (como mucho ${ajustes.ejecucionesPorMinuto} por minuto): espera ${espera} s y vuelve a confirmarlo.`;
  }
  lista.push(ahora);
  return null;
}

// ── Ayudas ──────────────────────────────────────────────────────────────────
function idDe(v) {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n <= 0) throw fallo(`«${String(v).slice(0, 30)}» no es el número de un cambio`);
  return n;
}

// El resumen que se confirma tiene que ser el guardado. Se perdonan los
// espacios de los bordes y la forma de escribir las tildes (NFC/NFD, que el
// programa puede cambiar al pasarlo): el texto es el mismo letra a letra.
const mismoResumen = (a, b) => String(a || '').normalize('NFC').trim() === String(b || '').normalize('NFC').trim();

/** Un valor que se pueda pasar a JSON y volver igual; si no, el de la herramienta está mal hecho. */
function comoJson(valor, max, que) {
  let texto;
  try { texto = JSON.stringify(valor === undefined ? null : valor); } catch (e) { throw new Error(`${que}: no se puede guardar como JSON (${e.message})`); }
  if (texto.length > max) throw new Error(`${que}: ocupa ${texto.length} caracteres (como mucho ${max})`);
  return JSON.parse(texto);
}

/** «2026-12-14 15:32» en Madrid: así lo lee la IA sin confundir husos. */
function horaMadrid(msFecha) {
  if (!msFecha) return null;
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(msFecha));
  const v = t => (p.find(x => x.type === t) || {}).value;
  return `${v('year')}-${v('month')}-${v('day')} ${v('hour')}:${v('minute')}`;
}

const enlaceDe = id => `/ia/cambios/${id}`;

/** El número del menú de esa persona ha cambiado. Nunca lanza. */
const avisarContador = usuarioId => contadores.cambio('ia', { para: [usuarioId] });

/** Lo que el estado de una propuesta le impide a quien quiere confirmarla o rechazarla. */
function exigirPendiente(p) {
  if (p.estado === 'pendiente') return;
  const n = p.id;
  if (p.estado === 'hecha') throw fallo(`El cambio ${n} ya está hecho: no se hace dos veces.`);
  if (p.estado === 'ejecutando') throw fallo(`El cambio ${n} ya se está haciendo: consulta en un momento cómo acabó.`);
  if (p.estado === 'fallida') throw fallo(`El cambio ${n} ya se intentó y falló${p.error ? ` (${p.error})` : ''}: si hay que hacerlo, hay que prepararlo otra vez.`);
  if (p.estado === 'rechazada') throw fallo(`El cambio ${n} se rechazó: si hay que hacerlo, hay que prepararlo otra vez.`);
  if (p.estado === 'caducada') {
    throw fallo(`El cambio ${n} caducó sin confirmarse${p.error ? ` (${p.error})` : ''} (duran ${ajustes.caducaMin} min): hay que prepararlo otra vez.`);
  }
  throw fallo(`El cambio ${n} ya no está pendiente.`);
}

/** La propuesta de ESA persona, ya limpia de caducadas. Lo de otra no existe. */
async function suya(propuestaId, usuarioId) {
  const id = idDe(propuestaId);
  await repo.limpiar(usuarioId);
  const p = await repo.una(id);
  if (!p || p.usuarioId !== Number(usuarioId)) throw fallo(`No tienes ningún cambio con el número ${id}.`);
  return p;
}

/** ¿Puede esta persona usar esta herramienta? Lo mismo que tools/list (mcp.service). */
function puedeUsarla(quien, h) {
  return nucleo().puedeUsarla(quien, h);
}

// ── Lo que se enseña de una propuesta ───────────────────────────────────────
function titulo(nombre) {
  const h = nucleo().catalogo().find(x => x.nombre === nombre);
  return h ? h.titulo : nombre;
}

/** Para la IA: corto, sin datos para ejecutar, con las horas de Madrid. `base`, la dirección del ERP. */
function paraLaIA(p, base = '') {
  const r = {
    propuesta_id: p.id,
    herramienta: p.herramienta,
    resumen: p.resumen,
    estado: p.estado,
    creada_en: horaMadrid(p.creadaEn),
  };
  if (p.estado === 'pendiente') {
    r.caduca_en = horaMadrid(p.caducaEn);
    r.minutos_para_caducar = Math.max(0, Math.ceil((p.caducaEn - Date.now()) / 60000));
    r.enlace = `${base || ''}${enlaceDe(p.id)}`;
  } else {
    r.resuelta_en = horaMadrid(p.resueltaEn);
    if (p.canal) r.confirmada_en = p.canal === 'chat' ? 'el chat' : 'el ERP';
  }
  if (p.estado === 'hecha' && p.resultado != null) r.resultado = p.resultado;
  if (p.error) r.error = p.error;
  return r;
}

/**
 * Lo que recibe la IA al preparar un cambio (mcp.service, tools/call): el número,
 * el resumen, cuándo caduca y CÓMO se confirma con su programa. `quien.base` es
 * la dirección del ERP, para que el enlace se pueda abrir tal cual.
 */
function respuestaDePreparar(nueva, quien) {
  const enlace = `${(quien && quien.base) || ''}${nueva.enlace || enlaceDe(nueva.id)}`;
  const r = { propuesta_id: nueva.id, estado: 'pendiente', resumen: nueva.resumen };
  if (nueva.detalle != null) r.detalle = nueva.detalle;
  r.caduca_en = horaMadrid(nueva.caducaEn);
  r.minutos_para_caducar = Math.max(0, Math.ceil((nueva.caducaEn - Date.now()) / 60000));
  r.enlace = enlace;
  r.como_confirmar = nueva.confirmaEnElChat
    ? 'Todavía no se ha hecho nada. Enseña el resumen a la persona y, si dice que sí, llama a confirmar_cambio con propuesta_id '
      + 'y este resumen exacto: Claude Code le pedirá que lo apruebe. Si dice que no, llama a cancelar_cambio.'
    : `Todavía no se ha hecho nada. La persona tiene que confirmarlo en el ERP: ${enlace} (le ha llegado un aviso). `
      + 'Después consulta estado_cambio. Si dice que no, llama a cancelar_cambio.';
  return r;
}

/** Para la pantalla /ia/cambios: con el título de la acción y el programa. */
function paraLaPantalla(p) {
  const iso = v => (v ? new Date(v).toISOString() : null);
  return {
    id: p.id,
    herramienta: p.herramienta,
    accion: titulo(p.herramienta),
    programa: p.clienteNombre,
    resumen: p.resumen,
    detalle: p.detalle,
    estado: p.estado,
    estado_texto: ESTADOS[p.estado] || p.estado,
    canal: p.canal,
    creada: iso(p.creadaEn),
    caduca: iso(p.caducaEn),
    resuelta: iso(p.resueltaEn),
    resultado: p.resultado,
    error: p.error,
  };
}

// ── 1. Crear ────────────────────────────────────────────────────────────────
/**
 * Guarda lo que preparó una herramienta como una propuesta pendiente.
 * `preparado` = { resumen, detalle?, datos } (lo que devolvió su `preparar`).
 * Si el programa no confirma en el chat, le llega un aviso a la persona.
 * Lo que está mal formado es un error de la herramienta (no de la IA): lanza
 * un Error normal, que mcp.service esconde.
 *   → { id, resumen, detalle, creadaEn, caducaEn, enlace, confirmaEnElChat }
 */
async function crear({ quien, conexion, herramienta, argumentos, preparado }) {
  if (!preparado || typeof preparado !== 'object') throw new Error(`${herramienta}: preparar() no devolvió { resumen, datos }`);
  const resumen = typeof preparado.resumen === 'string' ? preparado.resumen.trim() : '';
  if (!resumen) throw new Error(`${herramienta}: preparar() no devolvió el resumen`);
  if (resumen.length > ajustes.maxResumen) throw new Error(`${herramienta}: el resumen tiene ${resumen.length} caracteres (como mucho ${ajustes.maxResumen})`);
  if (preparado.datos === undefined) throw new Error(`${herramienta}: preparar() no devolvió los datos para ejecutar`);
  const datos = comoJson(preparado.datos, ajustes.maxDatos, `${herramienta} · datos`);
  const detalle = preparado.detalle === undefined || preparado.detalle === null
    ? null : comoJson(preparado.detalle, ajustes.maxDetalle, `${herramienta} · detalle`);

  const p = await repo.crear({
    conexionId: conexion.id, usuarioId: quien.usuarioId, herramienta, argumentos,
    resumen, detalle, datos, minutos: ajustes.caducaMin,
  });
  avisarContador(quien.usuarioId);
  const enElChat = confirmaEnElChat(conexion.clienteId);
  if (!enElChat) {
    // Sin datos personales: el aviso sale en la pantalla bloqueada. No se
    // espera: la IA no tiene por qué aguardar a los servicios de avisos.
    push.enviar([quien.usuarioId], {
      titulo: 'Asistente de IA', cuerpo: 'Tienes un cambio por confirmar', url: enlaceDe(p.id), etiqueta: `ia-cambio-${p.id}`,
    }).catch(e => console.error('❌ [IA] aviso de un cambio por confirmar:', e.message));
  }
  console.log(`🤖 [IA] Propuesta ${p.id} de ${herramienta} para el usuario ${quien.usuarioId} (${enElChat ? 'chat' : 'ERP'})`);
  return { id: p.id, resumen, detalle, creadaEn: p.creadaEn, caducaEn: p.caducaEn, enlace: enlaceDe(p.id), confirmaEnElChat: enElChat };
}

// ── 2. Confirmar ────────────────────────────────────────────────────────────
/**
 * La persona que confirma en el ERP, leída de la base y no de la cookie (el
 * rol y el estado de la cookie son los de cuando entró). Lo mismo que exige
 * oauth.service para conectar: no bloqueada y con la llave '/ia' o acceso
 * total. Con su `quien` del núcleo, con las llaves de AHORA.
 */
async function quienDelErp(usuarioId, p) {
  const u = await usuarios.buscarUsuarioPorId(usuarioId);
  if (!u || u.estado === usuarios.ESTADOS_U.BLOQUEADO) throw fallo('Tu usuario no puede hacer cambios ahora mismo.');
  if (!u.accesoTotal && !(await permisos.clavesDe(u.id)).has(LLAVE)) {
    throw fallo('Ya no tienes el permiso de los asistentes de IA: este cambio no se puede confirmar.');
  }
  return nucleo().quienDe({
    usuario: { id: u.id, nombre: u.nombre, apellidos: u.apellidos, email: u.email, rol: u.rol, accesoTotal: !!u.accesoTotal },
    conexion: { id: p.conexionId, clienteId: p.clienteId, clienteNombre: p.clienteNombre },
  });
}

/**
 * Confirma y HACE un cambio. Una sola vez, por su persona y, en el chat, desde
 * la misma conexión y con el mismo resumen.
 *   · canal 'chat': `quien` es el del pase de esta petición (mcp.service) y
 *     `resumen` el que la persona aprobó en Claude Code.
 *   · canal 'erp': `usuarioId` el de la sesión.
 *   → { propuesta_id, estado: 'hecha', resumen, resultado }; si falla, lanza un
 *     fallo legible y la propuesta queda 'fallida' con ese texto.
 */
async function confirmar({ propuestaId, canal, quien, usuarioId, resumen }) {
  if (canal !== 'chat' && canal !== 'erp') throw new Error(`confirmar: canal raro «${canal}»`);
  const yo = Number(canal === 'chat' ? quien && quien.usuarioId : usuarioId);
  if (!Number.isSafeInteger(yo) || yo <= 0) throw new Error('confirmar: falta la persona');
  const p = await suya(propuestaId, yo);
  exigirPendiente(p);

  if (canal === 'chat') {
    if (!confirmaEnElChat(p.clienteId) || !quien.confirmaEnElChat) {
      throw fallo(`El cambio ${p.id} se confirma en el ERP, no en el chat: la persona tiene que pulsar «Confirmar» en ${enlaceDe(p.id)}.`);
    }
    if (p.conexionId !== Number(quien.conexionId)) {
      throw fallo(`El cambio ${p.id} lo preparó otra conexión: desde aquí no se puede confirmar. La persona puede confirmarlo en el ERP (${enlaceDe(p.id)}).`);
    }
    if (!mismoResumen(resumen, p.resumen)) {
      throw fallo(`El resumen no es el que se preparó, y lo que la persona aprueba tiene que ser lo que se hace. Enséñale el resumen exacto y vuelve a confirmar con él: «${p.resumen}»`);
    }
  } else if (!(await usuarios.sesionSigueValiendo(yo, p.conexionCreadaEn))) {
    // Le cortaron las sesiones (bloqueo, «Cerrar sesiones», cambio de
    // contraseña) DESPUÉS de conectar el programa: esa conexión ya no entra, y
    // lo que preparó tampoco se hace.
    await repo.cerrarPendiente(p.id, { usuarioId: yo, estado: 'caducada', error: 'La conexión del programa se cortó' });
    avisarContador(yo);
    throw fallo(`El cambio ${p.id} lo preparó una conexión que ya no vale (se cortaron tus sesiones después): hay que prepararlo otra vez.`);
  }

  const h = nucleo().catalogo().find(x => x.nombre === p.herramienta && x.escribe);
  if (!h) {
    await repo.cerrarPendiente(p.id, { usuarioId: yo, estado: 'fallida', canal, error: 'Esa acción ya no existe en el ERP' });
    avisarContador(yo);
    throw fallo(`La acción del cambio ${p.id} (${p.herramienta}) ya no existe en el ERP: no se ha hecho nada.`);
  }

  // El permiso se mira OTRA VEZ, con las llaves de ahora: se lo pueden haber
  // quitado entre preparar y confirmar.
  const persona = canal === 'chat' ? quien : await quienDelErp(yo, p);
  if (!puedeUsarla(persona, h)) {
    const error = `Ya no tienes permiso para «${h.titulo}»`;
    await repo.cerrarPendiente(p.id, { usuarioId: yo, estado: 'fallida', canal, error });
    avisarContador(yo);
    throw fallo(`${error}: el cambio ${p.id} no se ha hecho.`);
  }

  const espera = pasaElRitmo(yo);
  if (espera) throw fallo(espera);

  const tomada = await repo.tomar({ id: p.id, usuarioId: yo, canal, conexionId: canal === 'chat' ? p.conexionId : null });
  if (!tomada) {
    // Entre leerla y tomarla cambió (la otra pestaña, el chat, la caducidad).
    exigirPendiente((await repo.una(p.id)) || { ...p, estado: 'caducada' });
    throw fallo(`El cambio ${p.id} ya no está pendiente.`);
  }
  avisarContador(yo);

  const programa = p.clienteNombre || 'un programa';
  // `iaCambio`: las funciones que firman a mano su transacción (libro.conFirma,
  // las J) conservan así el origen y el motivo de la IA (contexto.firmaDeLaIA).
  const motivo = `Pedido a la IA (${programa}) y confirmado por la persona (${canal}) · propuesta ${p.id}`;
  const firma = {
    usuarioId: yo,
    origen: `ia · ${h.nombre}`.slice(0, 40),
    motivo,
    propuestaId: p.id,
    iaCambio: true,
    iaMotivo: motivo,
  };
  // `quien` con el número de la propuesta, para lo que lo necesite al hacerse
  // (los ficheros subidos se marcan usados por este cambio: ficheros.service).
  const quienDelCambio = Object.freeze({ ...persona, propuestaId: p.id });
  try {
    // SIN soloLectura: este es el único sitio donde la IA escribe de verdad.
    const r = await contexto.correr(firma, () => h.ejecutar(tomada.datos, quienDelCambio, { propuestaId: p.id, canal }));
    let resultado;
    try { resultado = comoJson(r === undefined ? null : r, ajustes.maxResultado, `${h.nombre} · resultado`); } catch (e) {
      // Hecho está: lo que no cabe es solo lo que se guarda de la respuesta.
      resultado = { hecho: r && typeof r.hecho === 'string' ? r.hecho.slice(0, 500) : 'Hecho', recortado: true };
    }
    await repo.terminar(p.id, { estado: 'hecha', resultado });
    console.log(`✅ [IA] Propuesta ${p.id} (${h.nombre}) hecha por el usuario ${yo}, confirmada en ${canal}`);
    return { propuesta_id: p.id, estado: 'hecha', resumen: p.resumen, resultado };
  } catch (e) {
    const texto = e && e.paraLaIA ? String(e.message).slice(0, 1000) : 'No se pudo hacer el cambio en el ERP.';
    if (!(e && e.paraLaIA)) console.error(`❌ [IA] Propuesta ${p.id} (${h.nombre}) falló:`, e && e.stack ? e.stack : e);
    await repo.terminar(p.id, { estado: 'fallida', error: texto })
      .catch(x => console.error(`❌ [IA] No se pudo apuntar que la propuesta ${p.id} falló:`, x.message));
    throw fallo(`El cambio ${p.id} no se ha hecho: ${texto}`);
  } finally {
    avisarContador(yo);
  }
}

// ── 3. Rechazar, mirar, listar ──────────────────────────────────────────────
/** La persona dice que no (en el chat, por la IA, o en el ERP). → { propuesta_id, estado } */
async function rechazar({ propuestaId, usuarioId, canal }) {
  if (canal !== 'chat' && canal !== 'erp') throw new Error(`rechazar: canal raro «${canal}»`);
  const yo = Number(usuarioId);
  const p = await suya(propuestaId, yo);
  exigirPendiente(p);
  if (!(await repo.cerrarPendiente(p.id, { usuarioId: yo, estado: 'rechazada', canal }))) {
    exigirPendiente((await repo.una(p.id)) || p);
    throw fallo(`El cambio ${p.id} ya no está pendiente.`);
  }
  avisarContador(yo);
  return { propuesta_id: p.id, estado: 'rechazada', resumen: p.resumen };
}

/** Cómo va un cambio, para la IA. */
async function estado({ propuestaId, usuarioId, base }) {
  return paraLaIA(await suya(propuestaId, Number(usuarioId)), base);
}

/** Los cambios recientes de una persona, para la IA: los pendientes y los últimos. */
async function recientes({ usuarioId, cuantos = 10, base }) {
  const yo = Number(usuarioId);
  await repo.limpiar(yo);
  const filas = await repo.deUsuario(yo, { limite: Math.max(1, Math.min(30, cuantos)) });
  return filas.map(p => paraLaIA(p, base));
}

/** La pantalla /ia/cambios: los de quien mira. */
async function lista(usuarioId) {
  const yo = Number(usuarioId);
  await repo.limpiar(yo);
  const filas = (await repo.deUsuario(yo, { limite: 100 })).map(paraLaPantalla);
  return { filas, estados: ESTADOS, caducaMin: ajustes.caducaMin };
}

/** Un cambio de quien mira, para su ficha en /ia/cambios. */
async function ficha(propuestaId, usuarioId) {
  return paraLaPantalla(await suya(propuestaId, Number(usuarioId)));
}

// ── El número del menú: cuántos tengo por confirmar ─────────────────────────
// Solo a quien puede conectar un asistente (la llave '/ia' o acceso total).
// Solo LEE (los vencidos no cuentan): contar no limpia.
contadores.registrarFuente('ia', {
  async contar(q) {
    if (!q || !q.id) return {};
    const tiene = q.permisos === null || (Array.isArray(q.permisos) && q.permisos.includes(LLAVE));
    if (!tiene) return {};
    const n = await repo.pendientes(q.id);
    return { 'ia.pendientes': { n, tono: 'aviso', titulo: `${n} ${n === 1 ? 'cambio' : 'cambios'} de la IA por confirmar` } };
  },
});

// ── Ganchos de prueba (solo test/) ──────────────────────────────────────────
/** Cambia los topes (null = los de la casa) y olvida el ritmo de todos. */
function _ajustar(cambios) {
  ajustes = cambios ? { ...AJUSTES_DE_CASA, ...cambios } : { ...AJUSTES_DE_CASA };
  ritmo.clear();
}

module.exports = {
  CONFIRMAN_EN_EL_CHAT, confirmaEnElChat, ESTADOS,
  crear, respuestaDePreparar, confirmar, rechazar, estado, recientes, lista, ficha,
  _ajustar,
};
