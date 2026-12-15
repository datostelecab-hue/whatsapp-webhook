// ============================================================
// ASISTENTES DE IA · EL ACCESO — OAuth 2.1 con el usuario de cada uno (db/327)
// ============================================================
// Camilo, 14/12/2026: que la oficina use Claude Code, Codex o la app de Claude
// con SU usuario del ERP. No hay una cuenta «de la IA» ni se guarda la
// contraseña de nadie: el programa abre en el navegador la pantalla del ERP
// (/ia/autorizar), la persona —ya dentro, con su sesión— pulsa «Permitir» y el
// programa recibe un pase que solo vale para /mcp. Desde ahí la IA puede lo
// mismo que esa persona en pantalla, con sus llaves de /usuarios, y nada más.
//
// Aquí vive TODA la regla del acceso; los dos controladores solo traducen HTTP:
//   · oauth.controller.js — lo que piden las máquinas, sin cookie: los
//     metadatos (/.well-known/*), POST /oauth/token y POST /oauth/revocar.
//   · autorizar.controller.js — la pantalla de consentimiento, con la sesión.
// Y el servidor MCP (mcp.controller.js) entra por `baseDe` y `verificarPase`.
//
// LO QUE SE DECIDIÓ, CON SU PORQUÉ
//
//   · LA DIRECCIÓN NO SE SACA DE LA PETICIÓN. El `issuer`, el recurso y las
//     direcciones de los metadatos salen del dominio del ERP (DOMINIO_ERP) o de
//     la dirección de Render. De la cabecera Host solo se fía en local, y solo
//     si es de este ordenador (localhost, 127.0.0.1, [::1], *.localhost): un
//     Host inventado pondría en los metadatos la dirección del atacante y el
//     programa le mandaría allí el código. Cualquier otro Host → 404.
//   · SOLO PROGRAMAS DE UNA LISTA. Los programas se identifican con la URL de
//     su ficha (CIMD, «client ID metadata document»), pero la ficha NO se
//     descarga en marcha: está copiada aquí abajo. Descargar la URL que manda
//     quien llama es abrirle la puerta a pedir direcciones internas desde el
//     servidor (SSRF), Render tendría que salir a internet en cada conexión, y
//     una ficha cambiada por fuera cambiaría a quién se le dan los pases. Sin
//     registro dinámico (DCR) en la etapa 1: está en desuso y dejaría a
//     cualquiera darse de alta como «Claude Code».
//   · LA VUELTA, A UN PROGRAMA DE ESTE ORDENADOR. Claude Code y Codex esperan
//     el código en http://localhost:PUERTO/callback con un puerto distinto cada
//     vez (RFC 8252 §7.3), así que en las direcciones de bucle local se compara
//     todo MENOS el puerto. Cualquier proceso del ordenador puede abrir un
//     puerto: por eso la pantalla lo dice y pide permitir solo lo que uno acaba
//     de pedir, y por eso el código no sirve sin el reto PKCE (S256).
//   · LOS SECRETOS, SOLO SU HUELLA. 32 bytes al azar con prefijo (tcia_cod_,
//     tcia_at_, tcia_rt_) para reconocerlos en un log o en un escáner de
//     secretos; en la base, su SHA-256. El de renovar cambia en cada uso, y si
//     vuelve uno ya usado, alguien lo ha copiado: se cierra la conexión entera.
//   · EL PASE NO VIVE MÁS QUE LA PERSONA. Cada uso se comprueba contra la base:
//     que no esté bloqueada, que tenga la llave '/ia' (o acceso total) y que no
//     le hayan cortado las sesiones después de conectar (bloquear, «Cerrar
//     sesiones» en /usuarios, el reset o cambiar su contraseña). Así los gestos
//     que ya existen cortan también a la IA, sin pantalla nueva.
//   · `iss` EN TODAS LAS VUELTAS (RFC 9207), también en las de error: lo exige
//     el documento de Codex, Claude Code lo comprueba y protege de que un
//     servidor de autorización se haga pasar por otro.
'use strict';

const crypto = require('crypto');
const repo = require('./ia.repo');
const dominioErp = require('../../services/dominioErp');
const sesion = require('../../services/sesion');
const permisos = require('../../services/permisos');
const limite = require('../../services/limiteIntentos');
const contexto = require('../../services/contexto');
const usuarios = require('../Usuarios/usuarios.service');

/** La llave del catálogo (services/permisos.js, grupo Sistema) que deja conectar un asistente. */
const LLAVE = '/ia';
/** El único alcance de la etapa 1: lo que la persona ve, sin escribir. */
const ALCANCE = 'erp';
const NOMBRE_RECURSO = 'ERP Telecab';

const SEGUNDOS_CODIGO = 10 * 60;
const SEGUNDOS_ACCESO = 60 * 60;
// LA CONEXIÓN NO CADUCA NUNCA (Camilo, 14/12/2026: «que no caduque nunca»). El
// pase de renovar no tiene fecha: la conexión dura hasta que la persona la
// desconecta, la bloquean, le cortan las sesiones, cambia la contraseña o le
// quitan la llave '/ia' (todo eso lo mira verificarPase y el canje). Lo que
// sigue caducando es el pase de ACCESO, a la hora: el programa lo renueva solo
// y la persona no lo nota (comprobado con Claude Code el 14/12), y así un pase
// copiado de un fichero deja de servir en una hora. Cada renovación sigue
// cambiando el pase de renovar (si uno usado vuelve a aparecer, se cierra la
// conexión entera). null = sin caducidad ('infinity' en la base, ia.repo).
const SEGUNDOS_RENOVAR = null;
const MS_PANTALLA = 10 * 60 * 1000;          // lo que vale la pantalla de «Permitir» abierta

const PREFIJO = { codigo: 'tcia_cod_', acceso: 'tcia_at_', renovar: 'tcia_rt_' };
// 32 bytes en base64url son 43 caracteres, sin relleno.
const FORMA = {
  codigo: /^tcia_cod_[A-Za-z0-9_-]{43}$/,
  acceso: /^tcia_at_[A-Za-z0-9_-]{43}$/,
  renovar: /^tcia_rt_[A-Za-z0-9_-]{43}$/,
};
const RE_RETO = /^[A-Za-z0-9_-]{43,128}$/;          // code_challenge: base64url
const RE_VERIFICADOR = /^[A-Za-z0-9\-._~]{43,128}$/; // code_verifier (RFC 7636 §4.1)
const MAX_ESTADO = 1000;

// ── LOS PROGRAMAS ADMITIDOS ─────────────────────────────────────────────────
// Copia de sus fichas CIMD, descargadas el 14/12/2026 con
//   curl -s https://claude.ai/oauth/claude-code-client-metadata
//   curl -s https://chatgpt.com/oauth/codex/client.json
// (client_name, client_uri y redirect_uris tal cual; las dos dicen además
// token_endpoint_auth_method «none», grant_types authorization_code y
// refresh_token, y response_types code). Si un programa cambia su ficha, se
// vuelve a descargar y se cambia AQUÍ, en un commit que se ve: eso es la lista
// blanca. Para añadir uno (la app de Claude o ChatGPT, que se conectan desde la
// nube y necesitan una dirección pública), su ficha con su URL.
const CLIENTES = Object.freeze([
  Object.freeze({
    id: 'https://claude.ai/oauth/claude-code-client-metadata',
    nombre: 'Claude Code',
    web: 'https://claude.ai',
    redirectUris: Object.freeze(['http://localhost/callback', 'http://127.0.0.1/callback']),
  }),
  Object.freeze({
    id: 'https://chatgpt.com/oauth/codex/client.json',
    nombre: 'Codex',
    web: 'https://chatgpt.com/codex',
    redirectUris: Object.freeze(['http://127.0.0.1/callback', 'http://localhost/callback']),
  }),
]);

/** El programa de esa ficha, si está en la lista. */
const clienteAdmitido = id => CLIENTES.find(c => c.id === id) || null;

// ── LA DIRECCIÓN BASE ───────────────────────────────────────────────────────

// Un Host de este ordenador, con cualquier puerto: el ERP en local o las pruebas.
const RE_HOST_LOCAL = /^(localhost|127\.0\.0\.1|\[::1\]|(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+localhost)(?::(\d{1,5}))?$/;

/** La dirección de Render (RENDER_EXTERNAL_URL), si es una https limpia. */
function direccionDeRender() {
  const v = String(process.env.RENDER_EXTERNAL_URL || '').trim();
  if (!v) return null;
  let u;
  try { u = new URL(v); } catch (_) { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash || u.pathname !== '/') return null;
  return u.origin;
}

/**
 * La dirección del ERP para OAuth y /mcp: 'https://host' sin barra final, o
 * null si esta petición no puede saberla (y entonces las rutas dan 404).
 * Primero el dominio del ERP; si no, la dirección de Render; y solo en local,
 * el Host de la petición si es de este ordenador.
 */
function baseDe(req) {
  const d = dominioErp.dominio();
  if (d) return 'https://' + d;
  const render = direccionDeRender();
  if (render) return render;
  const host = String((req && req.headers && req.headers.host) || '').trim().toLowerCase();
  const m = RE_HOST_LOCAL.exec(host);
  if (!m || (m[2] !== undefined && Number(m[2]) > 65535)) return null;
  return 'http://' + host;
}

/** El recurso MCP de esa base: lo que tiene que decir cada pase. */
const recursoDe = base => base + '/mcp';

// ── LOS METADATOS ───────────────────────────────────────────────────────────

/** RFC 9728: dónde está el servidor de autorización de /mcp. */
function metadatosRecurso(base) {
  return {
    resource: recursoDe(base),
    authorization_servers: [base],
    scopes_supported: [ALCANCE],
    bearer_methods_supported: ['header'],
    resource_name: NOMBRE_RECURSO,
  };
}

/**
 * RFC 8414: lo que sabe hacer el servidor de autorización. Sin
 * `registration_endpoint`: no hay registro dinámico (ver la cabecera).
 * `offline_access` va aquí y no en el recurso: es lo que hace que Claude Code
 * lo pida y reciba el pase de renovar.
 */
function metadatosServidor(base) {
  return {
    issuer: base,
    authorization_endpoint: base + '/ia/autorizar',
    token_endpoint: base + '/oauth/token',
    revocation_endpoint: base + '/oauth/revocar',
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    scopes_supported: [ALCANCE, 'offline_access'],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  };
}

// ── AYUDAS ──────────────────────────────────────────────────────────────────

const huella = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const nuevoSecreto = tipo => PREFIJO[tipo] + crypto.randomBytes(32).toString('base64url');
const retoDe = verificador => crypto.createHash('sha256').update(verificador).digest('base64url');

/** Dos textos iguales, sin que el tiempo de la comparación diga cuánto se parecen. */
function igualSeguro(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/**
 * Un parámetro como texto. Ausente → ''. Repetido (?a=1&a=2) o con forma de
 * objeto (?a[b]=1, que el parser de Express convierte) → null: OAuth 2.1 no
 * deja repetir parámetros y lo raro no se interpreta. Un número o un booleano
 * de un cuerpo JSON se toma como texto.
 */
function param(fuente, nombre) {
  const v = fuente && Object.prototype.hasOwnProperty.call(fuente, nombre) ? fuente[nombre] : undefined;
  if (v === undefined || v === null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return null;
}

/**
 * Un recurso (RFC 8707) en su forma canónica: esquema y host en minúsculas, sin
 * el puerto por defecto, sin fragmento y sin barra final. → texto o null.
 */
function normalizarRecurso(s) {
  const t = String(s || '');
  if (!t || t.includes('#')) return null;
  let u;
  try { u = new URL(t); } catch (_) { return null; }
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return null;
  const ruta = u.pathname.length > 1 ? u.pathname.replace(/\/+$/, '') : '';
  return u.origin + ruta + u.search;
}

// Los nombres de host de bucle local tal como los da `new URL()`.
const HOSTS_BUCLE = new Set(['localhost', '127.0.0.1', '[::1]']);
const esBucle = u => u.protocol === 'http:' && HOSTS_BUCLE.has(u.hostname);

/**
 * La dirección de vuelta si es una de las de la ficha del programa: igual
 * letra a letra, o —si la de la ficha es de bucle local— igual en esquema, host,
 * ruta y consulta, con CUALQUIER puerto. Sin fragmento y sin usuario. → URL o null.
 */
function vueltaAdmitida(cliente, valor) {
  if (!valor || valor.length > 2000 || valor.includes('#')) return null;
  let u;
  try { u = new URL(valor); } catch (_) { return null; }
  if (u.username || u.password) return null;
  for (const r of cliente.redirectUris) {
    if (valor === r) return u;
    const d = new URL(r);
    if (esBucle(d) && u.protocol === d.protocol && u.hostname === d.hostname
        && u.pathname === d.pathname && u.search === d.search) return u;
  }
  return null;
}

/**
 * La dirección de vuelta con los datos detrás, RESPETANDO la consulta que ya
 * traiga (se añade, no se reescribe). Lo vacío no se pone.
 */
function urlDeVuelta(redirectUri, datos) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(datos)) if (v !== undefined && v !== null && v !== '') q.append(k, String(v));
  return redirectUri + (redirectUri.includes('?') ? '&' : '?') + q.toString();
}

const pantallaDeError = (estado, titulo, mensaje, consejo) => ({ error: { estado, titulo, mensaje, consejo } });
const EMPEZAR_DE_NUEVO = 'Vuelve al programa y empieza otra vez la conexión desde allí.';

// Los parámetros de la petición de autorización que viajan por la pantalla.
// Su huella va firmada en el formulario: si cambia uno solo, el «Permitir» no vale.
const PARAMETROS = ['response_type', 'client_id', 'redirect_uri', 'code_challenge',
  'code_challenge_method', 'state', 'scope', 'resource'];

const huellaDeParametros = p => huella(JSON.stringify(PARAMETROS.map(k => param(p, k) || '')));

// ── LA PERSONA ──────────────────────────────────────────────────────────────

/**
 * La persona, leída de la base (no de la cookie: el rol y el estado de la
 * cookie se quedan como estaban al entrar), si puede conectar un asistente:
 * no está bloqueada y tiene la llave '/ia' o acceso total. → usuario o null.
 */
async function quienPuedeConectar(usuarioId) {
  const u = await usuarios.buscarUsuarioPorId(usuarioId);
  if (!u || u.estado === usuarios.ESTADOS_U.BLOQUEADO) return null;
  if (u.accesoTotal) return u;
  return (await permisos.clavesDe(u.id)).has(LLAVE) ? u : null;
}

/**
 * ¿Sigue valiendo la persona de una conexión abierta en `creadaEnMs`? Lo de
 * arriba y, además, que no le hayan cortado las sesiones después.
 */
async function personaVale(usuarioId, creadaEnMs) {
  const u = await quienPuedeConectar(usuarioId);
  if (!u) return null;
  return (await usuarios.sesionSigueValiendo(u.id, creadaEnMs)) ? u : null;
}

function iniciales(u) {
  const letras = [u.nombre, u.apellidos].map(s => String(s || '').trim().charAt(0)).join('');
  return (letras || '?').toUpperCase();
}

// ── LA PETICIÓN DE AUTORIZACIÓN (GET y POST /ia/autorizar) ──────────────────

/**
 * Revisa la petición entera, en el orden que manda OAuth: primero el programa
 * y la dirección de vuelta (si fallan, NUNCA se redirige: sería mandar a
 * alguien a una dirección que nadie ha comprobado), y lo demás vuelve al
 * programa con su error. → { ok, cliente, redirectUri, destino, reto, estado,
 * recurso } · { error } (pantalla) · { redireccion } (error para el programa).
 */
function revisarPeticion(base, p) {
  if (!base) return pantallaDeError(404, 'Esta dirección no es la del ERP', 'Abre la conexión desde la dirección del ERP.', EMPEZAR_DE_NUEVO);
  const clientId = param(p, 'client_id');
  const cliente = clientId ? clienteAdmitido(clientId) : null;
  if (!cliente) {
    return pantallaDeError(400, 'Programa no admitido',
      'Este programa no está en la lista de los que pueden conectarse al ERP. Hoy son Claude Code y Codex.',
      'Si crees que debería poder, pídeselo a quien lleva el ERP.');
  }
  const redirectUri = param(p, 'redirect_uri');
  const destino = redirectUri ? vueltaAdmitida(cliente, redirectUri) : null;
  if (!destino) {
    return pantallaDeError(400, 'La dirección de vuelta no es válida',
      `${cliente.nombre} ha pedido devolver la conexión a una dirección que no es la suya.`, EMPEZAR_DE_NUEVO);
  }

  const estado = param(p, 'state');
  const estadoValido = estado !== null && estado.length <= MAX_ESTADO;
  const mal = (error, descripcion) => ({ redireccion: urlDeVuelta(redirectUri,
    { error, error_description: descripcion, state: estadoValido ? estado : '', iss: base }) });

  if (!estadoValido) return mal('invalid_request', `state tiene que ser un texto de ${MAX_ESTADO} caracteres como mucho`);
  const tipo = param(p, 'response_type');
  if (tipo !== 'code') return mal(tipo ? 'unsupported_response_type' : 'invalid_request', 'response_type tiene que ser code');
  if (param(p, 'code_challenge_method') !== 'S256') return mal('invalid_request', 'Hace falta PKCE con code_challenge_method=S256');
  const reto = param(p, 'code_challenge');
  if (!reto || !RE_RETO.test(reto)) return mal('invalid_request', 'code_challenge tiene que ser base64url de 43 a 128 caracteres');
  // El alcance se ignora (siempre es «erp»), pero repetido no se acepta.
  if (param(p, 'scope') === null) return mal('invalid_request', 'scope repetido');
  const pedido = param(p, 'resource');
  const recurso = recursoDe(base);
  if (pedido === null) return mal('invalid_target', 'Solo se admite un resource');
  if (pedido && normalizarRecurso(pedido) !== recurso) return mal('invalid_target', `Este servidor solo da pases para ${recurso}`);

  return { ok: true, cliente, redirectUri, destino, reto, estado, recurso };
}

/**
 * GET /ia/autorizar: la pantalla de «Permitir», o por qué no se puede.
 * → { pantalla } · { error } · { redireccion }
 */
async function pantallaDeConsentimiento({ base, consulta, usuario }) {
  const r = revisarPeticion(base, consulta);
  if (!r.ok) return r;
  const u = usuario && usuario.id ? await quienPuedeConectar(usuario.id) : null;
  if (!u) {
    return pantallaDeError(403, 'Tu usuario no puede conectar asistentes',
      'Para conectar un asistente de IA hace falta la llave «Asistentes de IA» en Usuarios y permisos.',
      'Pídesela a quien lleva Usuarios y permisos.');
  }
  const local = esBucle(r.destino);
  const csrf = sesion.firmarDato({
    u: u.id, s: usuario.sid || null, h: huellaDeParametros(consulta), exp: Date.now() + MS_PANTALLA,
  });
  return {
    pantalla: {
      programa: r.cliente.nombre,
      persona: { nombre: [u.nombre, u.apellidos].filter(Boolean).join(' '), email: u.email, iniciales: iniciales(u) },
      destino: { local, host: r.destino.hostname },
      // Los campos ocultos del formulario: lo que llegó, tal cual, más la firma.
      campos: [...PARAMETROS.map(k => [k, param(consulta, k) || '']).filter(([, v]) => v), ['csrf', csrf]],
      // El origen exacto de la vuelta: la CSP de la pantalla tiene que dejar que el
      // formulario acabe allí (ver politicaDeLaPantalla).
      origenVuelta: r.destino.origin,
    },
  };
}

/** ¿Es este «Permitir» el de la pantalla que se le enseñó a esta persona, en esta sesión? */
function firmaValida(csrf, usuario, cuerpo) {
  const d = typeof csrf === 'string' ? sesion.verificarDato(csrf) : null;   // comprueba firma y caducidad
  if (!d || !usuario || !usuario.id) return false;
  return Number(d.u) === Number(usuario.id)
    && (d.s || null) === (usuario.sid || null)
    && igualSeguro(d.h, huellaDeParametros(cuerpo));
}

/**
 * POST /ia/autorizar: «Permitir» o «No permitir». Se vuelve a revisar TODO (lo
 * que llega es un formulario, y un formulario se puede escribir a mano) y la
 * firma tiene que ser de esta persona, esta sesión y estos mismos parámetros.
 * → { vuelta: { url, programa, permitido } } · { error }
 *
 * LA VUELTA NO ES UN 302 (15/12/2026). Con el 302 directo al programa, en el PC
 * de William (Codex, 127.0.0.1) el navegador se quedó en «la página no se
 * permite» en dos de tres intentos: un salto desde un formulario de
 * https://erptelecab.es a una dirección de este ordenador depende de cómo lo
 * trate cada navegador (form-action, redes locales…). Ahora el controlador
 * pinta una página «Volviendo a <programa>» que salta sola (meta refresh, que
 * no es un envío de formulario) y trae el enlace para pulsarlo o copiarlo.
 */
async function decidir({ base, cuerpo, usuario, ip }) {
  const previa = revisarPeticion(base, cuerpo);
  if (previa.error) return previa;
  if (!firmaValida(param(cuerpo, 'csrf'), usuario, cuerpo)) {
    return pantallaDeError(400, 'Esta pantalla ya no vale',
      'La pantalla de permiso ha caducado, es de otra sesión o se ha cambiado algo en ella.', EMPEZAR_DE_NUEVO);
  }
  if (!previa.ok) return previa;
  const r = previa;
  const decision = param(cuerpo, 'decision');
  if (decision === 'denegar') {
    return { vuelta: { programa: r.cliente.nombre, permitido: false, url: urlDeVuelta(r.redirectUri, {
      error: 'access_denied', error_description: 'La persona no ha dado permiso', state: r.estado, iss: base }) } };
  }
  if (decision !== 'permitir') {
    return pantallaDeError(400, 'No se ha elegido nada', 'Pulsa «Permitir» o «No permitir».', EMPEZAR_DE_NUEVO);
  }
  const u = await quienPuedeConectar(usuario.id);
  if (!u) {
    return pantallaDeError(403, 'Tu usuario no puede conectar asistentes',
      'Para conectar un asistente de IA hace falta la llave «Asistentes de IA» en Usuarios y permisos.',
      'Pídesela a quien lleva Usuarios y permisos.');
  }
  const codigo = nuevoSecreto('codigo');
  const { conexionId } = await repo.conectar({
    cliente: r.cliente, usuarioId: u.id, recurso: r.recurso, ip,
    codigo: { huella: huella(codigo), redirectUri: r.redirectUri, reto: r.reto },
    segundosCodigo: SEGUNDOS_CODIGO,
  });
  console.log(`🤖 [IA] Usuario ${u.id} conecta ${r.cliente.nombre} (conexión ${conexionId})`);
  return { vuelta: { programa: r.cliente.nombre, permitido: true,
    url: urlDeVuelta(r.redirectUri, { code: codigo, state: r.estado, iss: base }) } };
}

/**
 * La CSP de la pantalla de «Permitir», a partir de la que puso app.js.
 *
 * `form-action 'self'` NO basta aquí: Chrome (y Safari) aplican form-action
 * también a la redirección que sigue al envío, y el «Permitir» acaba en un 302
 * a http://localhost:PUERTO/callback. Con 'self' a secas el navegador lo para y
 * el programa se queda esperando. Se añade el ORIGEN EXACTO de la vuelta, ya
 * comprobado contra la ficha del programa, y nada más. Y `frame-ancestors
 * 'none'`: la pantalla de dar permiso no se puede meter en un marco de nadie
 * (ni siquiera del propio ERP), que es como se engaña a alguien para pulsar.
 * Lo demás (los scripts con el nonce de esta respuesta, base-uri, object-src)
 * se queda como lo puso app.js.
 */
function politicaDeLaPantalla(politica, origen, nonce) {
  const partes = String(politica || '').split(';').map(s => s.trim()).filter(Boolean);
  const resto = partes.filter(p => !['form-action', 'frame-ancestors'].includes(p.split(/\s+/)[0].toLowerCase()));
  // Sin la de app.js (un montaje de pruebas), lo mínimo que esta pantalla necesita.
  if (!partes.length) {
    resto.push("base-uri 'self'", "object-src 'none'");
    if (nonce) resto.push(`script-src 'self' 'nonce-${nonce}' https://cdnjs.cloudflare.com`);
  }
  return [`frame-ancestors 'none'`, `form-action 'self' ${origen}`, ...resto].join('; ');
}

// ── EL CANJE (POST /oauth/token) ────────────────────────────────────────────

const malPase = (estado, error, descripcion) => ({ estado, json: { error, error_description: descripcion } });

async function cerrarPor(conexionId, motivo) {
  const n = await repo.cerrarConexion(conexionId, { motivo });
  if (n) console.warn(`🔒 [IA] Conexión ${conexionId} cerrada: ${motivo}`);
}

function nuevosPases(conexionId) {
  const acceso = nuevoSecreto('acceso');
  const renovar = nuevoSecreto('renovar');
  return {
    acceso, renovar,
    huellas: { conexionId, acceso: huella(acceso), renovar: huella(renovar),
      segundosAcceso: SEGUNDOS_ACCESO, segundosRenovar: SEGUNDOS_RENOVAR },
  };
}

const respuestaConPases = ({ acceso, renovar }) => ({
  estado: 200,
  json: { access_token: acceso, token_type: 'Bearer', expires_in: SEGUNDOS_ACCESO, refresh_token: renovar, scope: ALCANCE },
});

/** El recurso que pide el canje: '' si no viene, null si no vale. */
function recursoPedido(c) {
  const v = param(c, 'resource');
  if (v === null) return null;
  return v ? normalizarRecurso(v) : '';
}

async function conCodigo(c) {
  const clientId = param(c, 'client_id');
  if (!clientId || !clienteAdmitido(clientId)) return malPase(401, 'invalid_client', 'Programa no admitido');
  const codigo = param(c, 'code'), redirectUri = param(c, 'redirect_uri'), verificador = param(c, 'code_verifier');
  if (!codigo || !redirectUri || !verificador) return malPase(400, 'invalid_request', 'Faltan code, redirect_uri o code_verifier');
  if (!RE_VERIFICADOR.test(verificador)) return malPase(400, 'invalid_request', 'code_verifier no tiene la forma de PKCE');
  const recurso = recursoPedido(c);
  if (recurso === null) return malPase(400, 'invalid_target', 'resource no válido');
  if (!FORMA.codigo.test(codigo)) return malPase(400, 'invalid_grant', 'El código no vale');

  const h = huella(codigo);
  const gastado = await repo.gastarCodigo(h);
  if (!gastado) {
    // Un código que vuelve después de usarse lo tiene alguien más: fuera todo.
    const previo = await repo.codigo(h);
    if (previo && previo.usado) await cerrarPor(previo.conexionId, 'código usado dos veces');
    return malPase(400, 'invalid_grant', 'El código no vale: ha caducado o ya se usó');
  }
  const con = await repo.conexion(gastado.conexionId);
  if (!con || con.cerrada) return malPase(400, 'invalid_grant', 'La conexión ya está cerrada');
  if (con.clienteId !== clientId) return malPase(400, 'invalid_grant', 'El código es de otro programa');
  if (gastado.redirectUri !== redirectUri) return malPase(400, 'invalid_grant', 'redirect_uri no es la de la autorización');
  if (!igualSeguro(retoDe(verificador), gastado.reto)) return malPase(400, 'invalid_grant', 'code_verifier no casa con el reto (PKCE)');
  if (recurso && recurso !== con.recurso) return malPase(400, 'invalid_target', `El pase solo vale para ${con.recurso}`);
  if (!await personaVale(con.usuarioId, con.creadaEn)) return malPase(400, 'invalid_grant', 'La persona ya no puede usar asistentes');

  const nuevos = nuevosPases(con.id);
  await repo.emitirPases(nuevos.huellas);
  return respuestaConPases(nuevos);
}

async function conRenovar(c) {
  const clientId = param(c, 'client_id');
  if (!clientId || !clienteAdmitido(clientId)) return malPase(401, 'invalid_client', 'Programa no admitido');
  const token = param(c, 'refresh_token');
  if (!token) return malPase(400, 'invalid_request', 'Falta refresh_token');
  const recurso = recursoPedido(c);
  if (recurso === null) return malPase(400, 'invalid_target', 'resource no válido');
  if (!FORMA.renovar.test(token)) return malPase(400, 'invalid_grant', 'El pase de renovar no vale');

  const h = huella(token);
  const p = await repo.pase(h);
  if (!p || p.tipo !== 'renovar' || p.cerrada || p.anulado || !p.vigente) {
    return malPase(400, 'invalid_grant', 'El pase de renovar no vale: caducado, anulado o de una conexión cerrada');
  }
  if (p.usado) {
    await cerrarPor(p.conexionId, 'pase de renovar usado dos veces');
    return malPase(400, 'invalid_grant', 'El pase de renovar ya se usó: la conexión se ha cerrado');
  }
  if (p.clienteId !== clientId) return malPase(400, 'invalid_grant', 'El pase es de otro programa');
  if (recurso && recurso !== p.recurso) return malPase(400, 'invalid_target', `El pase solo vale para ${p.recurso}`);
  if (!await personaVale(p.usuarioId, p.creadaEn)) return malPase(400, 'invalid_grant', 'La persona ya no puede usar asistentes');

  const nuevos = nuevosPases(p.conexionId);
  if (!await repo.rotar({ huellaVieja: h, ...nuevos.huellas })) {
    // Otro lo gastó entre medias: también es usarlo dos veces.
    await cerrarPor(p.conexionId, 'pase de renovar usado dos veces');
    return malPase(400, 'invalid_grant', 'El pase de renovar ya se usó: la conexión se ha cerrado');
  }
  return respuestaConPases(nuevos);
}

/**
 * POST /oauth/token. Cada fallo cuenta para el freno por IP (el de login,
 * services/limiteIntentos): 8 seguidos en 15 minutos y esa IP espera 15. Un
 * acierto lo limpia, como en el login. → { estado, json, reintentar? }
 */
async function canjear({ cuerpo, ip }) {
  const clave = 'ia-token-ip:' + (ip || 'ip?');
  const espera = limite.segundosBloqueo(clave);
  if (espera > 0) {
    return { estado: 429, reintentar: espera,
      json: { error: 'temporarily_unavailable', error_description: `Demasiados intentos fallidos: espera ${Math.ceil(espera / 60)} min` } };
  }
  const c = cuerpo && typeof cuerpo === 'object' ? cuerpo : {};
  const tipo = param(c, 'grant_type');
  let r;
  if (tipo === 'authorization_code') r = await conCodigo(c);
  else if (tipo === 'refresh_token') r = await conRenovar(c);
  else r = malPase(400, tipo ? 'unsupported_grant_type' : 'invalid_request',
    'grant_type tiene que ser authorization_code o refresh_token');
  if (r.estado >= 400) limite.registrarFallo(clave);
  else limite.limpiar(clave);
  return r;
}

// ── DESCONECTAR ─────────────────────────────────────────────────────────────

/**
 * POST /oauth/revocar (RFC 7009): el programa avisa de que tira un pase. Se
 * cierra la conexión entera, no solo ese pase: lo que quiere quien desconecta
 * es que ese programa deje de entrar. Un pase que no existe o es de otro
 * programa no cambia nada, y la respuesta es la misma (no se dice qué pases
 * existen).
 */
async function revocar({ cuerpo }) {
  const c = cuerpo && typeof cuerpo === 'object' ? cuerpo : {};
  const token = param(c, 'token');
  if (!token || !(FORMA.acceso.test(token) || FORMA.renovar.test(token))) return;
  const p = await repo.pase(huella(token));
  if (!p) return;
  const clientId = param(c, 'client_id');
  if (clientId && clientId !== p.clienteId) return;
  await cerrarPor(p.conexionId, 'desconectado desde el programa');
}

// ── LO QUE USA /mcp ─────────────────────────────────────────────────────────

// «Último uso», como mucho una vez por minuto por conexión: es un dato de
// cortesía para Configuración y no merece una escritura en cada llamada.
const _usos = new Map();
const CADA_USO_MS = 60 * 1000;
function apuntarUso(conexionId) {
  const ahora = Date.now();
  const previo = _usos.get(conexionId);
  if (previo && ahora - previo < CADA_USO_MS) return;
  _usos.set(conexionId, ahora);
  if (_usos.size > 2000) for (const [k, t] of _usos) if (ahora - t >= CADA_USO_MS) _usos.delete(k);
  // En un contexto propio y sin esperar: /mcp corre las herramientas en solo
  // lectura, y nadie debería esperar por esta línea para recibir su respuesta.
  contexto.correr({ usuarioId: null, origen: 'ia · uso del pase' }, () => repo.tocarConexion(conexionId))
    .catch(e => console.error('❌ [IA] no se pudo apuntar el último uso:', e.message));
}

/**
 * ¿Vale este pase de acceso para este recurso? Lo usa /mcp en CADA petición.
 * El pase tiene que existir, no estar anulado ni caducado, ser de una conexión
 * abierta hecha para ESTE recurso (un pase de otro servidor no se acepta nunca)
 * y de un programa que siga en la lista, y la persona tiene que seguir valiendo
 * (personaVale). → { conexion: { id,
 * clienteId, clienteNombre }, usuario: { id, nombre, apellidos, email, rol,
 * accesoTotal }, expiraEn (segundos desde 1970, para req.auth) } o null.
 * Si la base no contesta, LANZA: eso no es un pase malo y no debe mandar al
 * programa a pedir permiso otra vez.
 */
async function verificarPase(token, recurso) {
  if (typeof token !== 'string' || !FORMA.acceso.test(token) || !recurso) return null;
  const p = await repo.pase(huella(token));
  if (!p || p.tipo !== 'acceso' || p.anulado || !p.vigente || p.cerrada) return null;
  if (p.recurso !== recurso) return null;
  // La lista blanca manda también sobre lo ya conectado: un programa que se
  // quita de CLIENTES deja de entrar con el siguiente despliegue.
  if (!clienteAdmitido(p.clienteId)) return null;
  const u = await personaVale(p.usuarioId, p.creadaEn);
  if (!u) return null;
  apuntarUso(p.conexionId);
  return {
    conexion: { id: p.conexionId, clienteId: p.clienteId, clienteNombre: p.clienteNombre },
    usuario: { id: u.id, nombre: u.nombre, apellidos: u.apellidos, email: u.email, rol: u.rol, accesoTotal: !!u.accesoTotal },
    expiraEn: Math.floor(p.caducaEn / 1000),
  };
}

// ── LAS CONEXIONES DE CADA UNO (la tarjeta de Configuración) ────────────────

const iso = msFecha => (msFecha ? new Date(msFecha).toISOString() : null);

/**
 * Las conexiones abiertas de alguien que todavía sirven: con algún pase vivo
 * (ia.repo.conexionesVivas) y sin un corte de sesiones posterior. Las cortadas
 * ya no entran, así que enseñarlas como «conectadas» sería mentir.
 * → [{ id, programa, creadaEn, ultimoUso }] (fechas ISO con hora).
 */
async function conexionesDe(usuarioId) {
  const filas = await repo.conexionesVivas(Number(usuarioId));
  const out = [];
  for (const f of filas) {
    if (!await usuarios.sesionSigueValiendo(f.usuarioId, f.creadaEn)) continue;
    out.push({ id: f.id, programa: f.clienteNombre, creadaEn: iso(f.creadaEn), ultimoUso: iso(f.ultimoUso) });
  }
  return out;
}

/**
 * Desconecta una conexión suya: se cierra y se anulan sus pases. Nunca la de
 * otra persona, aunque se sepa su número.
 */
async function desconectar({ usuarioId, conexionId }) {
  const id = Number(conexionId);
  const con = Number.isInteger(id) && id > 0 ? await repo.conexion(id) : null;
  if (!con || con.usuarioId !== Number(usuarioId)) throw new Error('Esa conexión no es tuya');
  if (con.cerrada) return { cerrada: false, yaEstaba: true };
  await repo.cerrarConexion(id, { motivo: 'desconectado en Configuración', porUsuarioId: Number(usuarioId) });
  console.log(`🔒 [IA] Usuario ${usuarioId} desconecta ${con.clienteNombre} (conexión ${id})`);
  return { cerrada: true };
}

/**
 * La dirección que se le da a Claude Code o a Codex para conectar (la tarjeta
 * de Configuración). Es la de /mcp de esta misma base, salvo en local: el ERP
 * se abre en erptelecab.localhost, pero en Windows los programas de Node no
 * encuentran los *.localhost (comprobado el 14/12/2026: ENOTFOUND), así que se
 * les da localhost con el mismo puerto. → 'https://…/mcp', o null.
 */
function direccionParaProgramas(req) {
  const base = baseDe(req);
  if (!base) return null;
  return base.replace(/^http:\/\/[a-z0-9-]+\.localhost(?=[:/]|$)/i, 'http://localhost') + '/mcp';
}

module.exports = {
  baseDe, direccionParaProgramas, metadatosRecurso, metadatosServidor,
  pantallaDeConsentimiento, decidir, politicaDeLaPantalla,
  canjear, revocar,
  verificarPase,
  conexionesDe, desconectar,
};
