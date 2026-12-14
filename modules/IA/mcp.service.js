// ============================================================
// EL SERVIDOR MCP DEL ERP — el núcleo (etapa 1, solo lectura, db/327)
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
// LA ETAPA 2 (escribir, «siempre preguntando antes»): el permiso será el mismo
// `quien.puede(ruta, 'POST')`, que ya da la llave de escritura; la herramienta
// irá con readOnlyHint: false y destructiveHint: true, y la escritura solo se
// hará tras una confirmación que el modelo no pueda darse solo. Hasta entonces,
// todo corre con el contexto en `soloLectura` (services/soloLectura.js).
'use strict';

const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
const { ListToolsRequestSchema, CallToolRequestSchema } = require('@modelcontextprotocol/sdk/types.js');
const contexto = require('../../services/contexto');
const permisos = require('../../services/permisos');
const llamadasRepo = require('./llamadas.repo');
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
  soltarComoMuchoMs: 120000, // si una consulta colgada no acaba, su hueco se suelta igual
  maxCaracteres: 40000,   // Claude Code avisa a los 10.000 tokens y corta a los 25.000
});
let ajustes = { ...AJUSTES_DE_CASA };

const ANOTACIONES = Object.freeze({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });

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
 * @param {{ usuario: { id, nombre, apellidos, email, rol, accesoTotal }, conexion: { id, clienteId, clienteNombre } }} pase
 */
async function quienDe({ usuario, conexion }) {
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
  const lista = catalogo().filter(h => puede(h.ruta[1], h.ruta[0])).map(h => h.nombre);
  return Object.freeze({
    usuarioId: Number(usuario.id),
    nombre,
    rol: String(usuario.rol || ''),
    accesoTotal,
    programa: String((conexion && conexion.clienteNombre) || ''),
    puede,
    herramientas: Object.freeze(lista),
  });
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
// Cabe con un nombre de 60 caracteres (se corta ahí); test/ia-mcp.test.js lo mira.
function instrucciones(quien) {
  const n = String(quien.nombre).slice(0, 60);
  const esencial = [
    'ERP Telecab: gestión de una empresa de VTC (Madrid y Barcelona).',
    `Actúas con el usuario de ${n} y solo ves lo que esa persona ve en el ERP, con sus permisos.`,
    'Es SOLO LECTURA: no puedes cambiar nada.',
    'Son datos personales de trabajadores: no los saques de esta tarea.',
    'Fechas: las herramientas usan AAAA-MM-DD; a la persona, dd/mm/aaaa.',
    'Para preguntar por alguien, primero buscar_persona y luego su id.',
    'No inventes cifras: si una herramienta no lo da, dilo.',
  ].join(' ');
  const mas = [
    'Más:',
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

/** null si la llamada entra (y la apunta), o el texto para la IA si no. */
function pasaElRitmo(usuarioId, coste) {
  const ahora = Date.now();
  const kG = `${usuarioId}:general`, kA = `${usuarioId}:alto`;
  const esperaG = hueco(kG, ajustes.porMinuto, ahora);
  if (esperaG) return `Has hecho muchas consultas seguidas (como mucho ${ajustes.porMinuto} por minuto): espera ${esperaG} s y vuelve a intentarlo.`;
  if (coste === 'alto') {
    const esperaA = hueco(kA, ajustes.porMinutoAltas, ahora);
    if (esperaA) return `Esta consulta recorre toda la plantilla o la flota y se puede hacer como mucho ${ajustes.porMinutoAltas} veces por minuto: espera ${esperaA} s, o pregunta por algo más concreto.`;
    ritmo.get(kA).push(ahora);
  }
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

/** Ejecuta con el contexto en solo lectura y con tope de tiempo. Suelta el turno al acabar de verdad. */
function ejecutarConTope(h, args, quien, soltar) {
  const trabajo = contexto.correr(
    { usuarioId: quien.usuarioId, origen: `ia · ${h.nombre}`.slice(0, 40), soloLectura: true },
    async () => h.ejecutar(args, quien));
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
    reloj = setTimeout(() => rechaza(Object.assign(new Error('tiempo'), { tiempoAgotado: true })), ajustes.tiempoMaxMs);
  });
  return Promise.race([trabajo, agotado]).finally(() => clearTimeout(reloj));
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
  const limite = pasaElRitmo(quien.usuarioId, h.coste);
  if (limite) {
    await rastro('limite', h.coste === 'alto' ? 'ritmo de las pesadas' : 'ritmo general');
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

  let texto;
  try {
    const objeto = await ejecutarConTope(h, v.valor, quien, soltar);
    texto = JSON.stringify(objeto === undefined ? null : objeto);
  } catch (e) {
    if (e && e.paraLaIA) {
      await rastro('error', e.message);
      return paraLaIA(e.message);
    }
    if (e && e.tiempoAgotado) {
      await rastro('error', `tiempo agotado (${ajustes.tiempoMaxMs / 1000} s)`);
      return paraLaIA(`La consulta tardó más de ${ajustes.tiempoMaxMs / 1000} s y se cortó: pregunta por menos (un rango más corto, una persona…).`);
    }
    // Lo de dentro no se le enseña a la IA: puede llevar SQL o datos.
    console.error(`❌ [IA] ${h.nombre} falló:`, e && e.stack ? e.stack : e);
    await rastro('error', `interno: ${String((e && e.message) || e).slice(0, 200)}`);
    return paraLaIA('No se pudo completar la consulta en el ERP.');
  }

  if (texto.length > ajustes.maxCaracteres) {
    await rastro('error', `respuesta de ${texto.length} caracteres`);
    return paraLaIA('La respuesta es demasiado grande: pregunta por menos (un rango más corto, una persona…).');
  }
  await rastro('ok', null);
  return { content: [{ type: 'text', text: texto }] };
}

/** tools/list: solo lo que su pantalla le dejaría abrir. */
function listar(quien) {
  return catalogo().filter(h => quien.puede(h.ruta[1], h.ruta[0])).map(h => ({
    name: h.nombre,
    title: h.titulo,
    description: h.descripcion,
    inputSchema: h.entrada,
    annotations: { title: h.titulo, ...ANOTACIONES },
  }));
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

module.exports = { quienDe, crearServidor, catalogo, _conHerramientas, _ajustar };
