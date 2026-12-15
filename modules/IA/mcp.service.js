// ============================================================
// EL SERVIDOR MCP DEL ERP — el núcleo (etapa 1 de leer, db/327; etapa 2 de
// cambios confirmados, db/328)
// ============================================================
// Camilo, 14/12/2026: el personal de oficina va a usar Claude Code y Codex, y la
// IA tiene que poder ayudarles con el ERP «con su propio usuario»: lo mismo que
// esa persona ve en pantalla, con sus permisos de /usuarios, y nada más.
//
// Cómo encaja:
//   · mcp.controller.js recibe POST /mcp, comprueba el pase (oauth.service) y
//     le pide a este fichero el `quien` de la persona y un Server del SDK.
//   · Aquí se decide TODO lo demás: qué herramientas se enseñan (las que su
//     pantalla le dejaría abrir), si una llamada se hace (permiso, argumentos,
//     ritmo, cola), cómo se ejecuta (solo lectura, con tope de tiempo) y qué se
//     le devuelve a la IA. Y el rastro de cada llamada en ia_llamada.
//
// UN SERVER NUEVO POR PETICIÓN. El SDK 1.32.2 sin sesión no deja reutilizar ni
// el transporte ni el Server (lanza «Already connected»), y así el `quien` va
// metido en el propio Server: no hay forma de que una petición use los permisos
// de otra.
//
// POR QUÉ LOS «NO» SON RESULTADOS Y NO ERRORES. Una herramienta sin permiso, un
// argumento malo o el límite de ritmo vuelven como un resultado con
// `isError: true` y un texto claro. Si fueran un 403 o un error de protocolo,
// Claude Code dejaría el servidor como «pendiente de autenticar» y volver a
// entrar no lo arreglaría (investigación de clientes, 14/12/2026).
//
// LA ETAPA 2: LA IA HACE CAMBIOS, PERO NUNCA DE UN GOLPE (Camilo, 14/12/2026:
// «que permita todas esas cosas si el usuario tiene los permisos, pero siempre
// preguntando antes de hacerlo»). Hay tres clases de herramientas:
//   · las de LEER (etapa 1): `ejecutar` en solo lectura, como siempre;
//   · las que CAMBIAN algo (`escribe: true`): aquí NO se hace el cambio. Su
//     `preparar` corre en solo lectura —lo comprueba todo sin tocar nada, con el
//     mismo tope de tiempo, ritmo y rastro que una de leer— y lo preparado se
//     guarda como una PROPUESTA (propuestas.service). A la IA se le contesta
//     con su número, su resumen y cómo se confirma. El permiso es el de
//     escribir de su pantalla: `ruta` es la petición POST y `quien.puede` da la
//     llave hija de escritura en los módulos partidos;
//   · las PROPIAS del núcleo (`propia: true`: confirmar_cambio, cancelar_cambio,
//     estado_cambio, el enlace de subida): corren SIN solo lectura porque
//     escriben en las tablas de la IA. confirmar_cambio es el único camino por
//     el que la IA hace un cambio de verdad, y solo se ofrece a los programas
//     que SIEMPRE le preguntan a la persona antes de llamarla (Claude Code, con
//     _meta["anthropic/requiresUserInteraction"]). Los demás confirman en el
//     ERP, en /ia/cambios. Ver propuestas.service.js.
'use strict';

const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
const { ListToolsRequestSchema, CallToolRequestSchema } = require('@modelcontextprotocol/sdk/types.js');
const contexto = require('../../services/contexto');
const permisos = require('../../services/permisos');
const llamadasRepo = require('./llamadas.repo');
const propuestas = require('./propuestas.service');
const herramientas = require('./herramientas');
const { validar, comprobarEsquema } = require('./validarEntrada');

// ── Los topes ───────────────────────────────────────────────────────────────
// Render tiene UNA instancia y la base tiene 2 GB y una CPU (12/11 una consulta
// pesada la tumbó): lo que se cuida aquí es la base de producción, no la IA.
const AJUSTES_DE_CASA = Object.freeze({
  porMinuto: 60,          // llamadas por persona y minuto, sean de lo que sean
  porMinutoAltas: 8,      // de esas, las 'alto' (recorren toda la plantilla o la flota)
  aLaVez: 4,              // ejecuciones a la vez en todo el proceso
  esperaMaxMs: 10000,     // lo que una llamada espera su turno antes de «el ERP está ocupado»
  tiempoMaxMs: 25000,     // lo que puede tardar una herramienta (Claude Code y Codex esperan 60 s)
  // Lo que puede tardar una PROPIA (confirmar_cambio hace el cambio de verdad:
  // un envío a YouTrust o una orden a Mapon tardan más que una consulta). Si
  // pasa, el cambio sigue y la IA lo consulta con estado_cambio.
  tiempoMaxPropiaMs: 45000,
  soltarComoMuchoMs: 120000, // si una consulta colgada no acaba, su hueco se suelta igual
  maxCaracteres: 40000,   // Claude Code avisa a los 10.000 tokens y corta a los 25.000
  // Cambios PREPARADOS por persona y minuto (aparte de las 60 llamadas, en las
  // que también cuentan). Los ejecutados (10/min) los cuenta propuestas.service.
  propuestasPorMinuto: 20,
});
let ajustes = { ...AJUSTES_DE_CASA };

// Lo que el programa sabe de cada herramienta antes de llamarla (MCP
// ToolAnnotations). Preparar un cambio NO cambia los datos del ERP —lo comprueba
// y guarda la propuesta—, así que se anuncia como lectura, pero no idempotente:
// llamarla dos veces deja dos propuestas. Las propias del núcleo traen las
// suyas (confirmar_cambio es la destructiva y la que sale del ERP).
const ANOTACIONES = Object.freeze({
  lectura: Object.freeze({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }),
  prepara: Object.freeze({ readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false }),
  propia: Object.freeze({ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }),
});
const CLAVES_ANOTACION = new Set(['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint']);

/** 'lectura', 'prepara' (escribe: true) o 'propia' (del núcleo, fuera del solo lectura). */
const claseDe = h => (h.escribe ? 'prepara' : h.propia ? 'propia' : 'lectura');

// El SDK crea un validador ajv en cada Server, solo para lo que pide al usuario
// (elicitation), que la etapa 1 no usa y que sin sesión no podría ni llegar.
// Uno de mentira ahorra compilarlo en cada petición.
const SIN_PREGUNTAS = Object.freeze({
  getValidator: () => () => ({ valid: false, data: undefined, errorMessage: 'El ERP no pide datos al usuario en la etapa 1' }),
});

// ── El catálogo ─────────────────────────────────────────────────────────────
let _deLasPruebas = null;   // _conHerramientas
let _comprobado = null;     // la lista cuyos esquemas ya se repasaron

/**
 * Las herramientas que hay (todas: el permiso se mira después). La primera vez
 * repasa sus esquemas: una `entrada` que el validador no sabe comprobar rompe
 * aquí, al cargar, y no a mitad de una llamada.
 */
function catalogo() {
  const lista = _deLasPruebas || herramientas.todas();
  if (_comprobado !== lista) {
    for (const h of lista) {
      comprobarEsquema(h.entrada, `entrada de ${h.nombre}`);
      if (!['bajo', 'alto'].includes(h.coste)) throw new Error(`La herramienta ${h.nombre} tiene un coste raro: «${h.coste}» (bajo o alto)`);
      // Las mismas reglas que index.js, también para el catálogo de las pruebas.
      if (h.escribe && typeof h.preparar !== 'function') throw new Error(`La herramienta ${h.nombre} cambia algo y no tiene preparar()`);
      if (h.escribe && h.propia) throw new Error(`${h.nombre}: una herramienta que prepara cambios no puede ser «propia» (correría sin solo lectura)`);
      if (h.puedeUsar && typeof h.puedeUsar !== 'function') throw new Error(`puedeUsar de ${h.nombre} tiene que ser una función`);
      // Sus propias anotaciones y su _meta, solo las del núcleo: una familia que
      // se anunciara «de solo lectura» sin serlo engañaría al programa.
      if ((h.anotaciones !== undefined || h.meta !== undefined) && !h.propia) {
        throw new Error(`${h.nombre}: solo las herramientas propias del núcleo traen anotaciones o _meta`);
      }
      if (h.anotaciones !== undefined && (typeof h.anotaciones !== 'object' || !h.anotaciones
        || Object.entries(h.anotaciones).some(([k, v]) => !CLAVES_ANOTACION.has(k) || typeof v !== 'boolean'))) {
        throw new Error(`${h.nombre}: anotaciones son readOnlyHint, destructiveHint, idempotentHint y openWorldHint, en true o false`);
      }
      if (h.meta !== undefined && (typeof h.meta !== 'object' || !h.meta || Array.isArray(h.meta))) {
        throw new Error(`${h.nombre}: meta tiene que ser un objeto`);
      }
    }
    _comprobado = lista;
  }
  return lista;
}

// ── Quién pregunta ──────────────────────────────────────────────────────────
/**
 * El `quien` de una petición, con sus llaves leídas UNA vez. `puede` es la misma
 * regla que sesion.controlAcceso: acceso total, sí; la ruta sin llave en el
 * catálogo, sí; si no, la persona tiene que tener esa llave. Con una diferencia
 * a propósito: '/inicio' NO está siempre abierto (la pantalla lo está, pero sus
 * cifras se esconden sin la llave, y una herramienta solo da cifras).
 *
 * Además (etapa 2): `conexionId` (la conexión del programa: un cambio solo se
 * confirma en el chat desde la conexión que lo preparó), `confirmaEnElChat` (si
 * este programa siempre le pregunta a la persona antes de confirmar_cambio) y
 * `base` (la dirección del ERP, para los enlaces de /ia/cambios; '' si no se sabe).
 *
 * @param {{ usuario: { id, nombre, apellidos, email, rol, accesoTotal }, conexion: { id, clienteId, clienteNombre } }} pase
 * @param {{ base?: string }} [opciones]
 */
async function quienDe({ usuario, conexion }, { base } = {}) {
  if (!usuario || !Number(usuario.id)) throw new Error('quienDe: falta el usuario del pase');
  const accesoTotal = await esAccesoTotal(usuario);
  const claves = accesoTotal ? null : await permisos.clavesDe(usuario.id);
  const puede = (path, metodo = 'GET') => {
    if (accesoTotal) return true;
    const clave = permisos.claveDeRuta(path, metodo);
    return !clave || claves.has(clave);
  };
  const nombre = [usuario.nombre, usuario.apellidos].map(x => String(x || '').trim()).filter(Boolean).join(' ')
    || String(usuario.email || '').split('@')[0] || `usuario ${usuario.id}`;
  const datos = {
    usuarioId: Number(usuario.id),
    nombre,
    rol: String(usuario.rol || ''),
    accesoTotal,
    programa: String((conexion && conexion.clienteNombre) || ''),
    conexionId: conexion && Number(conexion.id) ? Number(conexion.id) : null,
    confirmaEnElChat: propuestas.confirmaEnElChat(conexion && conexion.clienteId),
    base: typeof base === 'string' ? base.replace(/\/+$/, '') : '',
    puede,
  };
  const lista = catalogo().filter(h => puedeUsarla(datos, h)).map(h => h.nombre);
  return Object.freeze({ ...datos, herramientas: Object.freeze(lista) });
}

/**
 * ¿Puede esta persona usar esta herramienta desde este programa? La llave de su
 * pantalla (la de escribir, si la ruta es un POST) y, si la herramienta lo
 * pide, su `puedeUsar(quien)`: lo que el catálogo de llaves no sabe expresar y
 * el controlador sí comprueba (el rol desarrollador, una llave de una sola
 * persona que deja fuera al superadmin, el programa que confirma en el chat…).
 * La usan tools/list, tools/call y, al confirmar, propuestas.service: un
 * `puedeUsar` que falla dice que no.
 */
function puedeUsarla(quien, h) {
  if (!quien.puede(h.ruta[1], h.ruta[0])) return false;
  if (typeof h.puedeUsar !== 'function') return true;
  try {
    return !!h.puedeUsar(quien);
  } catch (e) {
    console.error(`❌ [IA] puedeUsar de ${h.nombre} falló (se toma como «no»):`, e.message);
    return false;
  }
}

// El pase ya trae `accesoTotal` (oauth.service lo saca del rol). Si algún día no
// lo trae, se mira en la tabla de roles, que es de donde sale: nunca se supone.
async function esAccesoTotal(usuario) {
  if (typeof usuario.accesoTotal === 'boolean') return usuario.accesoTotal;
  const roles = await require('../Usuarios/usuarios.service').roles();
  const r = roles.find(x => x.codigo === usuario.rol);
  return !!(r && r.accesoTotal);
}

// ── Lo que se le dice a la IA al conectar ───────────────────────────────────
// Codex y Claude Code leen `instructions` de initialize, y lo que pase de 512
// caracteres puede quedarse fuera: lo esencial va delante y se entiende solo.
// Cabe con un nombre de 60 caracteres (se corta ahí): 512 justos.
// test/ia-mcp.test.js lo mira.
//
// La etapa 2 cambia lo esencial: ya no es «solo lectura», pero la regla que no
// se puede perder es que NINGÚN cambio se hace sin la persona, y que la IA no
// lo dé por hecho antes de tiempo. Cómo se confirma depende del programa, y va
// en «Más».
function instrucciones(quien) {
  const n = String(quien.nombre).slice(0, 60);
  const esencial = [
    'ERP Telecab (VTC, Madrid y Barcelona).',
    `Actúas como ${n}: ves lo que esa persona ve y solo preparas cambios que puede hacer.`,
    'NINGUNO se hace sin que lo confirme: no lo des por hecho hasta que confirmar_cambio o estado_cambio digan «hecha».',
    'Son datos personales de trabajadores: no salen de esta tarea.',
    'Fechas: AAAA-MM-DD en herramientas, dd/mm/aaaa a la persona.',
    'Personas: buscar_persona y luego su id.',
    'No inventes cifras: si no lo da una herramienta, dilo.',
  ].join(' ');
  const comoSeConfirma = quien.confirmaEnElChat
    ? 'Para cambiar algo: llama a su herramienta, que lo PREPARA y lo comprueba sin tocar nada y te da un propuesta_id y un resumen; '
      + 'enséñale a la persona ese resumen y, solo si dice que sí, llama a confirmar_cambio con el propuesta_id y el resumen EXACTO '
      + '(Claude Code le pedirá que apruebe la llamada). Si dice que no, cancelar_cambio. También puede confirmarlo en el ERP, en el enlace que te da.'
    : 'Para cambiar algo: llama a su herramienta, que lo PREPARA y lo comprueba sin tocar nada; con este programa la persona lo confirma '
      + 'en el ERP, en el enlace que te da la herramienta (le llega un aviso). Dale el enlace y después consulta estado_cambio. '
      + 'Si dice que no, cancelar_cambio.';
  const mas = [
    'Más:',
    comoSeConfirma,
    'Un cambio preparado caduca a los 15 min. Nunca confirmes un cambio que la persona no ha visto, ni lo repitas si estado_cambio dice que ya se hizo.',
    'Si una respuesta trae «recortada: true», hay más filas de las que se enseñan: afina la pregunta (una persona, un rango más corto).',
    'Cada herramienta dice qué sede cubre; si cubre las dos, lleva el parámetro «sede».',
    'Las horas no son una sola cifra en la casa: cada herramienta dice cuál da; no compares ni sumes cifras de herramientas distintas como si fueran la misma.',
    `Si una herramienta dice que no hay permiso, es el permiso de ${n} en el ERP: lo da quien lleva Usuarios y permisos, y no hay forma de saltárselo.`,
    'quien_soy dice con qué usuario estás y qué herramientas puedes usar.',
  ].join(' ');
  return `${esencial}\n\n${mas}`;
}

// ── El ritmo: por persona, en memoria ───────────────────────────────────────
// Una IA en bucle no puede tumbar la base. Ventana deslizante de un minuto: toda
// llamada cuenta para `porMinuto`, y las 'alto' además para `porMinutoAltas`.
// Una llamada rechazada por el límite no cuenta (si contara, una IA que insiste
// no saldría nunca del bloqueo). Render tiene una sola instancia: basta memoria.
const ritmo = new Map();   // 'usuario:general|alto' → [ms, …]

function hueco(clave, max, ahora) {
  const lista = (ritmo.get(clave) || []).filter(t => ahora - t < 60000);
  ritmo.set(clave, lista);
  return lista.length < max ? 0 : Math.ceil((lista[0] + 60000 - ahora) / 1000);
}

/**
 * null si la llamada entra (y la apunta), o el texto para la IA si no. Las que
 * PREPARAN un cambio cuentan además en su propio tope (`propuestasPorMinuto`):
 * una IA desbocada no llena la pantalla de cambios por confirmar.
 */
function pasaElRitmo(usuarioId, coste, prepara = false) {
  const ahora = Date.now();
  const kG = `${usuarioId}:general`, kA = `${usuarioId}:alto`, kP = `${usuarioId}:propuestas`;
  const esperaG = hueco(kG, ajustes.porMinuto, ahora);
  if (esperaG) return `Has hecho muchas consultas seguidas (como mucho ${ajustes.porMinuto} por minuto): espera ${esperaG} s y vuelve a intentarlo.`;
  if (coste === 'alto') {
    const esperaA = hueco(kA, ajustes.porMinutoAltas, ahora);
    if (esperaA) return `Esta consulta recorre toda la plantilla o la flota y se puede hacer como mucho ${ajustes.porMinutoAltas} veces por minuto: espera ${esperaA} s, o pregunta por algo más concreto.`;
  }
  if (prepara) {
    const esperaP = hueco(kP, ajustes.propuestasPorMinuto, ahora);
    if (esperaP) {
      return `Has preparado muchos cambios seguidos (como mucho ${ajustes.propuestasPorMinuto} por minuto): espera ${esperaP} s. `
        + 'Si son muchos del mismo tipo, mira si la herramienta acepta una lista.';
    }
    ritmo.get(kP).push(ahora);
  }
  if (coste === 'alto') ritmo.get(kA).push(ahora);
  ritmo.get(kG).push(ahora);
  return null;
}

// ── La cola: como mucho `aLaVez` ejecuciones en todo el proceso ──────────────
let enMarcha = 0;
const cola = [];

/** Espera turno. → una función para soltarlo (una sola vez), o lanza si tarda demasiado. */
function turno() {
  const soltador = () => {
    let suelto = false;
    return () => {
      if (suelto) return;
      suelto = true;
      const siguiente = cola.shift();
      if (siguiente) { clearTimeout(siguiente.reloj); siguiente.entra(soltador()); } else enMarcha--;
    };
  };
  if (enMarcha < ajustes.aLaVez) { enMarcha++; return Promise.resolve(soltador()); }
  return new Promise((entra, rechaza) => {
    const sitio = { entra, reloj: null };
    sitio.reloj = setTimeout(() => {
      const i = cola.indexOf(sitio);
      if (i >= 0) cola.splice(i, 1);
      rechaza(Object.assign(new Error('ocupado'), { ocupado: true }));
    }, ajustes.esperaMaxMs);
    cola.push(sitio);
  });
}

// ── El rastro ───────────────────────────────────────────────────────────────
/** Los argumentos, para guardarlos: cada texto a 200 caracteres y todo ≤ 2 KB. */
function recortarArgumentos(args) {
  const corta = (v, prof) => {
    if (typeof v === 'string') return v.length > 200 ? v.slice(0, 200) + '…' : v;
    if (Array.isArray(v)) return prof > 3 ? '[…]' : v.slice(0, 30).map(x => corta(x, prof + 1));
    if (v && typeof v === 'object') {
      if (prof > 3) return '{…}';
      const o = {};
      for (const k of Object.keys(v).slice(0, 30)) o[String(k).slice(0, 60)] = corta(v[k], prof + 1);
      return o;
    }
    return typeof v === 'number' || typeof v === 'boolean' || v === null ? v : String(v);
  };
  if (args === undefined) return undefined;
  const r = corta(args, 0);
  const texto = JSON.stringify(r);
  return texto.length <= 2048 ? r : { recortado: true, inicio: texto.slice(0, 1900) };
}

// Fuera del contexto de solo lectura (la guarda no dejaría escribir) y sin
// romper la respuesta si falla: el rastro importa, pero no más que contestar.
async function apuntar(quien, conexion, datos) {
  try {
    await contexto.correr({ usuarioId: quien.usuarioId, origen: 'ia · rastro' }, () => llamadasRepo.apuntar({
      conexionId: conexion.id, usuarioId: quien.usuarioId, ...datos, argumentos: recortarArgumentos(datos.argumentos),
    }));
  } catch (e) {
    console.error('❌ [IA] No se pudo apuntar la llamada en ia_llamada:', e.message);
  }
}

// ── Una llamada ─────────────────────────────────────────────────────────────
const paraLaIA = texto => ({ content: [{ type: 'text', text: texto }], isError: true });

/**
 * Ejecuta con tope de tiempo y suelta el turno al acabar de verdad. Las de leer
 * corren su `ejecutar` y las que preparan un cambio su `preparar`, las dos en
 * solo lectura: si un `preparar` escribiera algo a escondidas, la guarda lo
 * para. Las propias del núcleo, fuera (escriben en las tablas de la IA).
 */
function ejecutarConTope(h, args, quien, soltar) {
  const clase = claseDe(h);
  const firma = { usuarioId: quien.usuarioId, origen: `ia · ${h.nombre}`.slice(0, 40) };
  if (clase !== 'propia') firma.soloLectura = true;
  const trabajo = contexto.correr(firma,
    async () => (clase === 'prepara' ? h.preparar(args, quien) : h.ejecutar(args, quien)));
  // El hueco de la cola se suelta cuando la consulta acaba DE VERDAD, no cuando
  // se le contesta a la IA: si no, unas cuantas consultas lentas seguirían
  // corriendo en la base mientras entran otras. Con un tope, por si una se cuelga.
  const tope = setTimeout(() => {
    console.error(`❌ [IA] ${h.nombre} sigue corriendo a los ${ajustes.soltarComoMuchoMs / 1000} s: se suelta su hueco en la cola`);
    soltar();
  }, ajustes.soltarComoMuchoMs);
  tope.unref();   // este reloj no tiene que mantener vivo el proceso
  trabajo.then(() => { clearTimeout(tope); soltar(); }, () => { clearTimeout(tope); soltar(); });
  let reloj;
  const agotado = new Promise((_, rechaza) => {
    reloj = setTimeout(() => rechaza(Object.assign(new Error('tiempo'), { tiempoAgotado: true })), topeDe(h));
  });
  return Promise.race([trabajo, agotado]).finally(() => clearTimeout(reloj));
}

const topeDe = h => (claseDe(h) === 'propia' ? ajustes.tiempoMaxPropiaMs : ajustes.tiempoMaxMs);

/** Lo que se le dice a la IA cuando se acaba el tiempo: depende de qué estaba haciendo. */
function textoDeTiempo(h) {
  const s = topeDe(h) / 1000;
  const clase = claseDe(h);
  if (clase === 'propia') {
    // Lo que hace una propia (confirmar un cambio) NO se corta: sigue, y
    // termina en 'hecha' o 'fallida'. Repetirla sería pedirlo dos veces.
    return `Sigue haciéndose en el ERP (tarda más de ${s} s): no lo repitas; consulta estado_cambio en un momento para saber cómo acabó.`;
  }
  if (clase === 'prepara') return `Preparar el cambio tardó más de ${s} s y se cortó: no se ha guardado nada. Prueba con menos (menos filas, un rango más corto…).`;
  return `La consulta tardó más de ${s} s y se cortó: pregunta por menos (un rango más corto, una persona…).`;
}

/**
 * tools/call. Siempre devuelve un resultado (nunca lanza): lo que sale mal, sale
 * como `isError: true` con un texto que la IA puede entender y contar.
 */
async function llamar(quien, conexion, nombre, args) {
  const t0 = Date.now();
  const rastro = (resultado, detalle) => apuntar(quien, conexion, {
    herramienta: nombre, argumentos: args, resultado, ms: Date.now() - t0, detalle,
  });

  const h = catalogo().find(x => x.nombre === nombre);
  if (!h) {
    await rastro('error', 'herramienta desconocida');
    return paraLaIA(`No hay ninguna herramienta «${String(nombre).slice(0, 80)}». Las que puedes usar salen en la lista de herramientas (y en quien_soy).`);
  }
  if (!quien.puede(h.ruta[1], h.ruta[0])) {
    const llave = permisos.claveDeRuta(h.ruta[1], h.ruta[0]);
    await rastro('sin_permiso', `falta la llave ${llave}`);
    return paraLaIA(`${quien.nombre} no tiene permiso en el ERP para «${h.titulo}» (hace falta la llave ${llave}). ` +
      'Si lo necesita, tiene que pedírselo a quien lleva Usuarios y permisos.');
  }
  if (!puedeUsarla(quien, h)) {
    // Tiene la llave, pero no lo que la pantalla exige además (un rol, una llave
    // de una sola persona, un programa que confirme en el chat…).
    await rastro('sin_permiso', 'puedeUsar dice que no');
    return paraLaIA(`${quien.nombre} no puede usar «${h.titulo}» desde aquí: su pantalla en el ERP no se lo deja hacer ` +
      'a su usuario, o este programa no la admite. Las que sí puede usar salen en la lista de herramientas (y en quien_soy).');
  }
  const prepara = claseDe(h) === 'prepara';
  const limite = pasaElRitmo(quien.usuarioId, h.coste, prepara);
  if (limite) {
    await rastro('limite', /cambios seguidos/.test(limite) ? 'ritmo de las propuestas'
      : h.coste === 'alto' && !/consultas seguidas/.test(limite) ? 'ritmo de las pesadas' : 'ritmo general');
    return paraLaIA(limite);
  }
  const v = validar(h.entrada, args);
  if (!v.ok) {
    await rastro('error', `argumentos: ${v.error}`);
    return paraLaIA(`Los argumentos no valen: ${v.error}.`);
  }

  let soltar;
  try {
    soltar = await turno();
  } catch (e) {
    await rastro('limite', 'cola llena');
    return paraLaIA('El ERP está ocupado con otras consultas: vuelve a intentarlo en unos segundos.');
  }

  let objeto;
  try {
    objeto = await ejecutarConTope(h, v.valor, quien, soltar);
  } catch (e) {
    if (e && e.paraLaIA) {
      await rastro('error', e.message);
      return paraLaIA(e.message);
    }
    if (e && e.tiempoAgotado) {
      await rastro('error', `tiempo agotado (${topeDe(h) / 1000} s)`);
      return paraLaIA(textoDeTiempo(h));
    }
    // Lo de dentro no se le enseña a la IA: puede llevar SQL o datos.
    console.error(`❌ [IA] ${h.nombre} falló:`, e && e.stack ? e.stack : e);
    await rastro('error', `interno: ${String((e && e.message) || e).slice(0, 200)}`);
    return paraLaIA(prepara ? 'No se pudo preparar el cambio en el ERP: no se ha guardado nada.'
      : 'No se pudo completar la consulta en el ERP.');
  }

  // Lo preparado se guarda como una propuesta y la IA recibe su número y cómo se
  // confirma, nunca lo preparado entero (`datos` es para ejecutar, no para ella).
  let detalle = null;
  if (prepara) {
    try {
      const nueva = await contexto.correr({ usuarioId: quien.usuarioId, origen: 'ia · propuesta' },
        () => propuestas.crear({ quien, conexion, herramienta: h.nombre, argumentos: recortarArgumentos(v.valor), preparado: objeto }));
      objeto = propuestas.respuestaDePreparar(nueva, quien);
      detalle = `propuesta ${nueva.id}`;
    } catch (e) {
      // Un preparar mal hecho (sin resumen, sin datos, demasiado grande) es un
      // fallo de la herramienta, no de la IA: al log, y a la IA uno genérico.
      console.error(`❌ [IA] ${h.nombre}: no se pudo guardar la propuesta:`, e && e.stack ? e.stack : e);
      await rastro('error', `propuesta: ${String((e && e.message) || e).slice(0, 200)}`);
      return paraLaIA('No se pudo preparar el cambio en el ERP: no se ha guardado nada.');
    }
  }

  const texto = JSON.stringify(objeto === undefined ? null : objeto);
  if (texto.length > ajustes.maxCaracteres) {
    await rastro('error', `respuesta de ${texto.length} caracteres`);
    return paraLaIA('La respuesta es demasiado grande: pregunta por menos (un rango más corto, una persona…).');
  }
  await rastro('ok', detalle);
  return { content: [{ type: 'text', text: texto }] };
}

/** Las anotaciones (y el _meta) que se le enseñan al programa de una herramienta. */
function anotacionesDe(h) {
  const clase = claseDe(h);
  return { title: h.titulo, ...ANOTACIONES[clase], ...(clase === 'propia' && h.anotaciones ? h.anotaciones : {}) };
}

/** tools/list: solo lo que su pantalla (y su `puedeUsar`) le dejaría hacer. */
function listar(quien) {
  return catalogo().filter(h => puedeUsarla(quien, h)).map(h => {
    const t = {
      name: h.nombre,
      title: h.titulo,
      description: h.descripcion,
      inputSchema: h.entrada,
      annotations: anotacionesDe(h),
    };
    // P. ej. confirmar_cambio: «anthropic/requiresUserInteraction» hace que
    // Claude Code le pregunte a la persona en CADA llamada (propuestas.service).
    if (h.meta) t._meta = { ...h.meta };
    return t;
  });
}

/** Un Server del SDK para UNA petición de esta persona (ver la cabecera). */
function crearServidor(quien, conexion) {
  const servidor = new Server(
    { name: 'erp-telecab', title: 'ERP Telecab', version: '1.0.0' },
    { capabilities: { tools: { listChanged: false } }, instructions: instrucciones(quien), jsonSchemaValidator: SIN_PREGUNTAS });
  servidor.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: listar(quien) }));
  servidor.setRequestHandler(CallToolRequestSchema, async peticion =>
    llamar(quien, conexion, peticion.params.name, peticion.params.arguments));
  return servidor;
}

// ── Ganchos de prueba (solo test/) ──────────────────────────────────────────
/** Sustituye el catálogo por esta lista (null = el de verdad). */
function _conHerramientas(lista) {
  _deLasPruebas = lista ? lista.map(h => ({ coste: 'bajo', familia: 'pruebas', ...h })) : null;
  _comprobado = null;
}
/** Cambia los topes (null = los de la casa) y olvida el ritmo de todos. */
function _ajustar(cambios) {
  ajustes = cambios ? { ...AJUSTES_DE_CASA, ...cambios } : { ...AJUSTES_DE_CASA };
  ritmo.clear();
}

module.exports = { quienDe, puedeUsarla, crearServidor, catalogo, _conHerramientas, _ajustar };
