const express = require('express');
const path = require('path');
const crypto = require('crypto');
const expressLayouts = require('express-ejs-layouts');
const cron = require('node-cron');
const app = express();

// La cabecera `X-Powered-By: Express` que Express pone sola no ayuda a nadie de
// dentro y sí a quien audita desde fuera: le dice el framework de un vistazo y
// le acota los exploits que probar. Se quita.
app.disable('x-powered-by');

// ── DETRÁS DE UN PROXY: la IP de verdad ─────────────────────────────────────
// Render pone su proxy delante, así que la IP del socket es siempre la suya y
// la del cliente viaja en `X-Forwarded-For`. Sin esto, quien quisiera leerla
// tenía que abrir la cabecera a mano y quedarse con el PRIMER valor — que es
// justamente el que puede escribir el propio cliente: basta con mandar tu
// `X-Forwarded-For` para aparecer con la IP que te dé la gana.
//
// Con `trust proxy = 1` Express cuenta UN salto de confianza (el de Render) y
// `req.ip` devuelve el que de verdad entró, ignorando lo que el cliente haya
// metido delante. Son dos cosas las que dependen de ello y las dos importan:
//
//   · el freno de fuerza bruta del login, que cuenta fallos POR IP y hasta
//     ahora se esquivaba cambiando esa cabecera en cada intento;
//   · el libro de las cuentas fantasma, que apunta desde dónde se mueven las
//     horas de una persona a otra.
//
// SON DOS SALTOS, NO UNO. Se puso 1 y se comprobó contra la realidad: una
// acción hecha desde la oficina —IP pública 80.103.26.249— quedó apuntada como
// 188.114.111.197, que es el proxy de delante. Con 1 se estaba guardando la IP
// de ese proxy, la misma para todo el mundo, y eso convertía el libro en un
// campo inútil y el freno del login en un contador compartido por la empresa
// entera.
//
// No es `true`: eso se fía de la cadena entera, que es lo mismo que no fiarse de
// nada, porque el cliente puede escribir por delante lo que quiera. Con un
// número, Express cuenta desde la derecha —donde solo escriben los proxies— y lo
// que el cliente se invente se queda siempre más a la izquierda.
//
// Si mañana cambia la infraestructura, el libro de cuentas fantasma guarda la
// cadena entera (db/136): se mira ahí y se ajusta este número, sin adivinar.
app.set('trust proxy', 2);

// COMPRIMIDO DESDE EL ORIGEN (03/11/2026). Cloudflare ya comprime hacia el
// navegador (erptelecab.es sale en Brotli), pero el tramo Render → Cloudflare
// iba en crudo: la lista de Plantilla son 818 KB que en gzip quedan en 82, y la
// bitácora 917. Va antes de los estáticos y de las rutas para que alcance a
// todo: HTML, JSON, JS y CSS. Lo que ya va comprimido (Excel, PDF, imágenes) lo
// deja pasar solo, por su tipo.
app.use(require('compression')());

// Parser JSON global (2mb). Las rutas que suben archivos en base64 (documentos de
// conductores y adjuntos de soporte) se SALTAN este parser y aplican su propio
// límite mayor dentro de su router; si no, este 2mb las capaba silenciosamente.
// `verify` guarda el CUERPO CRUDO en req.rawBody: lo necesita la comprobación de
// la firma del webhook de Meta (services/firmaMeta.js), que recalcula el HMAC
// sobre los bytes exactos que llegaron, no sobre el JSON re-serializado.
const jsonGlobal = express.json({ limit: '2mb', verify: (req, _res, buf) => { req.rawBody = buf; } });
// Rutas que suben archivos en base64 y ponen su PROPIO limite mas alto dentro
// de su router. Tienen que saltarse este parser: si corre antes, rechaza la
// peticion por tamano y el limite de dentro no llega a aplicarse nunca.
const SUBEN_ARCHIVOS = ['/documentos', '/soporte', '/plantilla/api/documento', '/facturas/api/pdf',
  '/inspecciones/api/importar', '/taller/api/citas/importar', '/combustible/api/importar',
  '/barcelona/mantenimientos/api/citas/importar', '/barcelona/inspecciones/api/importar', '/bitacora/caverel/api/importar',
  '/chat/slack/api/exportacion', '/chat/slack/api/ficheros',
  // Los ficheros que sube la IA (db/328): los bytes tal cual, con su express.raw
  // de 15 MB (modules/IA/subidas.controller.js).
  '/ia/subida/'];
app.use((req, res, next) => {
  if (SUBEN_ARCHIVOS.some(p => req.path.startsWith(p))) return next();
  return jsonGlobal(req, res, next);
});
// El de formularios tampoco con la subida de la IA: curl sin Content-Type manda
// «x-www-form-urlencoded», y este parser se comería el fichero (o lo cortaría a
// los 100 KB). Las demás rutas, como siempre.
const formularios = express.urlencoded({ extended: true });
app.use((req, res, next) => (req.path.startsWith('/ia/subida/') ? next() : formularios(req, res, next)));

// Cabeceras de seguridad en todas las respuestas (anti-clickjacking, anti MIME-sniffing…).
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  // Apaga funciones potentes del navegador que este ERP no usa (cámara, micro,
  // geolocalización): si un día se cuela un script ajeno, no puede pedirlas.
  //
  // MENOS LA CÁMARA EN EL PORTAL (24/11/2026). Las cinco fotos al desvincular
  // abren la cámara de la app (getUserMedia), y con `camera=()` el navegador ni
  // la pedía: fallaba al momento con «No se puede abrir la cámara» (Camilo: «El
  // sistema no le pide permisos de cámara al navegador»). En el dominio del
  // portal, la cámara para la propia página (`self`), nada de fuera; el ERP
  // sigue sin ella.
  const camara = require('./modules/Portal/portal.controller').esDelPortal(req) ? 'camera=(self)' : 'camera=()';
  res.setHeader('Permissions-Policy', `geolocation=(), microphone=(), ${camara}, payment=()`);

  // ── CONTENT-SECURITY-POLICY, EN DOS PARTES A PROPÓSITO ─────────────────────
  //
  // OBLIGATORIA: lo que cierra vectores reales sin riesgo de dejar la pantalla
  // en blanco. `frame-ancestors` es el anti-clickjacking moderno; `base-uri`,
  // `object-src` y `form-action` impiden robar la <base>, cargar plugins o
  // mandar un formulario a otro sitio.
  //
  // Y DESDE EL 03/11/2026, LOS SCRIPTS. Solo se ejecuta lo que viene de aquí, de
  // cdnjs o lleva el NONCE de esta petición: un valor aleatorio, nuevo en cada
  // respuesta, que va en la cabecera y en cada <script> de las vistas
  // (`<script nonce="<%= nonce %>">`). Un script colado en un dato no lo
  // conoce, así que no corre; tampoco un onclick="…" en el HTML. Antes iba en
  // observación con 'unsafe-inline', que es lo mismo que no tenerla.
  // `worker-src` va con ella: sin él, el navegador aplica script-src a los
  // workers, y el mapa (MapLibre dibuja en un worker desde un blob) se quedaría
  // en gris.
  //
  // VÁLVULA: CSP_SCRIPTS=observar en el entorno devuelve los scripts a
  // observación sin desplegar, por si algo se rompe en producción.
  const nonce = crypto.randomBytes(16).toString('base64');
  res.locals.nonce = nonce;
  const scripts = `script-src 'self' 'nonce-${nonce}' https://cdnjs.cloudflare.com; worker-src 'self' blob:`;
  const observarScripts = process.env.CSP_SCRIPTS === 'observar';
  res.setHeader('Content-Security-Policy',
    "frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'" +
    (observarScripts ? '' : '; ' + scripts));

  // EN OBSERVACIÓN (Report-Only NO bloquea nada): la política de recursos
  // completa. El navegador avisa en su consola de lo que incumpliría, para poder
  // pulirla antes de hacerla obligatoria. Lo que queda por pasar a obligatorio
  // son los estilos (style="…" en todas las vistas), las imágenes y las
  // conexiones: ahí romper algo no compensa.
  res.setHeader('Content-Security-Policy-Report-Only',
    "default-src 'self'; " +
    scripts + '; ' +
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com; " +
    "font-src 'self' https://fonts.gstatic.com https://cdnjs.cloudflare.com; " +
    // LOS MOSAICOS DEL MAPA. MapLibre pide los trozos del mapa por `fetch`, asi
    // que caen en `connect-src`, y los dibuja en un Worker creado desde un
    // blob. Sin estas dos, el mapa de flota se queda en gris.
    // OpenFreeMap: sin clave, sin cuenta y sin limite de vistas.
    // Las vistas de la rejilla de GIF del chat vienen de KLIPY (18/11/2026);
    // el GIF que se manda se guarda aquí (R2) y se sirve desde 'self'.
    "img-src 'self' data: blob: https://*.klipy.com; media-src 'self'; " +
    "connect-src 'self' https://tiles.openfreemap.org; " +
    "child-src 'self' blob:; " +
    "frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'");

  next();
});

// El CSS de Tailwind, compilado antes de servir nada (services/tailwind.js): en
// Render solo si el postinstall no lo dejó hecho; en local, siempre y vigilando
// las vistas para recompilar al cambiarlas.
require('./services/tailwind').alArrancar();

// Archivos estáticos (logo, vídeo de marca…). Se cachean un día: son
// inmutables en la práctica y no tiene sentido volver a pedirlos en cada página.
// EN LOCAL, SIN CACHÉ FIJA: la marca ?v= solo cambia al reiniciar, y el CSS de
// Tailwind se recompila sin reiniciar al guardar una vista. Con un día de
// caché, el navegador seguiría con el viejo; así revalida (un 304 si no cambió).
//
// UNA MARCA QUE NO ES LA MÍA NO SE GUARDA (17/11/2026). En un despliegue, Render
// tiene un rato las dos máquinas: la página nueva pide `telecab.css?v=NUEVA` y,
// si esa petición cae en la máquina vieja, se lleva el CSS VIEJO con la marca
// nueva, y el navegador lo guarda un día. Pasó con «Vacaciones por meses»: el
// script nuevo con el CSS viejo, la parrilla sin estilos hasta Ctrl+Mayús+R.
// Ahora, si la marca no es la de esta máquina, se sirve sin dejar guardarlo
// (`no-store`): la siguiente carga ya trae el bueno. `send` no pisa un
// Cache-Control puesto antes.
app.use('/assets', (req, res, next) => {
  if (req.query.v && req.query.v !== app.locals.v) res.set('Cache-Control', 'no-store');
  next();
}, express.static(path.join(__dirname, 'public', 'assets'), { maxAge: process.env.RENDER ? '1d' : 0 }));

// LAS NOTIFICACIONES AL DISPOSITIVO (A8, db/250). El service worker va en la
// RAÍZ: desde /assets solo controlaría /assets. No guarda nada en caché ni
// intercepta peticiones: solo enseña las notificaciones (public/sw.js). Y el
// manifiesto, que hace el ERP instalable: en el iPhone las notificaciones solo
// llegan con la web instalada. Los dos sin sesión: el navegador los pide solo.
// El portal de conductores tiene los suyos (db/333): en su dominio se dejan pasar.
const { esDelPortal } = require('./modules/Portal/portal.controller');
app.get('/sw.js', (req, res, next) => {
  if (esDelPortal(req)) return next();
  res.set({ 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' });
  res.sendFile(path.join(__dirname, 'public', 'sw.js'));
});
const MANIFIESTO = JSON.stringify({
  id: '/',
  name: 'Telecab · Gestión de flota',
  short_name: 'Telecab',
  lang: 'es',
  start_url: '/inicio',
  scope: '/',
  display: 'standalone',
  background_color: '#080c18',
  theme_color: '#080c18',
  icons: [
    { src: '/assets/iconos/icono-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/assets/iconos/icono-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/assets/iconos/icono-mascara-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
});
app.get('/manifest.webmanifest', (req, res, next) => {
  if (esDelPortal(req)) return next();
  res.set({ 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
  res.send(MANIFIESTO);
});

// Configurar EJS con layouts
app.use(expressLayouts);
app.set('view engine', 'ejs');
// DOS raices de vistas, no una. Express busca en orden, asi que un modulo ya
// mudado puede llevarse su .ejs dentro (modules/Vehiculos/vistas/) sin que
// `res.render('vehiculos')` cambie ni una letra, y el layout comun sigue
// encontrandose en views/. Durante la Fase 2 conviven las dos casas.
const RAICES_VISTAS = [path.join(__dirname, 'views')];
for (const m of require('fs').readdirSync(path.join(__dirname, 'modules'), { withFileTypes: true })) {
  if (!m.isDirectory()) continue;
  const v = path.join(__dirname, 'modules', m.name, 'vistas');
  if (require('fs').existsSync(v)) RAICES_VISTAS.push(v);
}
app.set('views', RAICES_VISTAS);
// El layout por defecto es el de gestión (01/10/2026). Todas las pantallas dicen el
// suyo; el viejo `views/layout.ejs` (oscuro, de julio) ya no lo usaba ninguna y se
// borró. Así, una que se olvide de decirlo sale con el de la casa y no sin ninguno.
app.set('layout', 'layout-gestion');

// Marca de version para los estaticos. Los archivos de /assets se cachean un
// dia; sin esto, un despliegue que cambia el CSS o un script deja a la gente
// con la copia vieja hasta el dia siguiente, y "no funciona" sin que se vea por
// que. En Render cada despliegue trae un commit distinto, asi que la URL cambia
// sola y el navegador vuelve a pedir el archivo.
app.locals.v = (process.env.RENDER_GIT_COMMIT || '').slice(0, 8) || String(Date.now());

// `est()` pone esa marca. Las vistas lo usan para TODO lo que pueda cambiar
// (hojas de estilo y scripts); el logo y el video se quedan sin ella porque no
// cambian nunca y asi se siguen cacheando de verdad.
app.locals.est = ruta => ruta + (ruta.indexOf('?') === -1 ? '?v=' : '&v=') + app.locals.v;

// LA MARCA QUE TOCA HOY (services/marca.js): el logo real de Telecab, con gorro
// de Papá Noel del 1/12 al 6/1. `marcaCasa.logo()` para las pantallas
// (partials/marca.ejs) y `marcaCasa.favicon()` para la pestaña.
app.locals.marcaCasa = require('./services/marca');

// DATOS DEL SERVIDOR DENTRO DE UN <script>: `<%- json(x) %>`, nunca
// `<%- JSON.stringify(x) %>` (03/11/2026). JSON.stringify no escapa «<», y un
// nombre de vacante o de documento que lleve «</script>» cerraría el bloque y
// dejaría la pantalla rota para todos. Cada «<» sale como su escape unicode
// (barra, u, 003c): es el mismo carácter para JSON y para JavaScript, pero el
// navegador ya no lo lee como etiqueta. Los separadores de línea U+2028 y
// U+2029, igual, por los navegadores viejos (se construyen con fromCharCode:
// escritos tal cual en el fuente romperían la propia expresión regular). Sin
// valor (undefined) sale vacío, igual que antes.
const SEP_LINEA = new RegExp(String.fromCharCode(0x2028), 'g');
const SEP_PARRAFO = new RegExp(String.fromCharCode(0x2029), 'g');
app.locals.json = v => {
  const s = JSON.stringify(v);
  if (s === undefined) return '';
  return s.replace(/</g, '\\u003c').replace(SEP_LINEA, '\\u2028').replace(SEP_PARRAFO, '\\u2029');
};

const port = process.env.PORT || 3000;
const verifyToken = process.env.VERIFY_TOKEN;

// ============================================================
// RED DE SEGURIDAD
// ============================================================
// Node mata el proceso ante una promesa rechazada sin capturar, y en Render
// eso reinicia la instancia: cualquier tarea larga en marcha (el backfill del
// histórico) moriría sin dejar rastro del motivo. Aquí se registra la causa y
// se deja el proceso vivo.
process.on('unhandledRejection', (motivo) => {
  console.error('❌ PROMESA RECHAZADA SIN CAPTURAR — el proceso sigue vivo');
  console.error(motivo instanceof Error ? motivo.stack : motivo);
});

process.on('uncaughtException', (error) => {
  console.error('❌ EXCEPCIÓN NO CAPTURADA — el proceso sigue vivo');
  console.error(error.stack || error);
});

// Si Render corta el contenedor (memoria, redespliegue), esto queda escrito
// justo antes y sabremos que fue una parada externa y no un fallo del código.
['SIGTERM', 'SIGINT'].forEach(senal => {
  process.on(senal, () => {
    const mb = Math.round(process.memoryUsage().rss / 1024 / 1024);
    console.error(`🛑 Recibida ${senal}: el contenedor se está deteniendo (RSS ${mb} MB)`);
    // Las pantallas con el tiempo real abierto se enteran de que es un apagado
    // y vuelven solas al servidor nuevo (A7).
    try { require('./services/tiempoReal').cerrarTodas('apagado'); } catch (_) { /* sin tiempo real */ }
    process.exit(0);
  });
});

// Importar rutas
const botPuertas = require('./routes/botPuertas');
// Planificador legacy (Google Sheets) ELIMINADO. /planificador sirve ahora el
// tablero PostgreSQL (modules/Planificacion), el mismo que /planificador-v2.
const coberturaRoutes = require('./modules/Planificacion/cobertura.controller');
const vehiculosRoutes = require('./modules/Vehiculos/vehiculos.controller');
const plantillaRoutes = require('./modules/Conductores/plantilla.controller');
const documentosRoutes = require('./modules/Documentos/documentos.controller');
const controlRoutes = require('./modules/Control/control.controller');
const seleccionRoutes = require('./modules/Seleccion/seleccion.controller');
const ettRoutes = require('./modules/Seleccion/ett.controller');
const rrhhRoutes = require('./routes/rrhh');
const soporteRoutes = require('./routes/soporte');
const ticketsTelecabRoutes = require('./routes/ticketsTelecab');
const reportesRoutes = require('./routes/reportes');
const nominasRoutes = require('./modules/Nominas/nominas.controller');
const convenioRoutes = require('./modules/RRHH/convenio.controller');
const vacacionesRoutes = require('./modules/Vacaciones/vacaciones.controller');
const bitacoraRoutes = require('./modules/Operaciones/bitacora.controller');
const configuracionRoutes = require('./routes/configuracion');
const notificacionesRoutes = require('./routes/notificaciones');
const pendientesRoutes = require('./modules/RRHH/pendientes.controller');
const operacionesRoutes = require('./modules/Operaciones/operaciones.controller');
const sancionesRoutes = require('./modules/Operaciones/sanciones.controller');
const authRoutes = require('./modules/Usuarios/auth.controller');
const usuariosRoutes = require('./modules/Usuarios/usuarios.controller');
const sesion = require('./services/sesion');

// LA DIRECCIÓN DE RENDER (whatsapp-webhook-g7wa.onrender.com) manda a las
// personas a erptelecab.es (26/10/2026), y deja pasar al webhook de Meta y a
// cualquier otra máquina. Apagado hasta que exista DOMINIO_ERP en Render. Ver
// services/dominioErp.js.
// EL CONTEXTO DE CADA PETICIÓN (23/11/2026): la ruta y, en cuanto se sabe, el
// usuario. Lo lee services/db.js al escribir para que el libro de auditoría
// sepa quién hizo cada cambio (db/278). Ver services/contexto.js.
app.use(require('./services/contexto').middleware);

app.use(require('./services/dominioErp').aLaDireccionBuena);

// EL PORTAL DE CONDUCTORES (conductorestelecab.es, 19/10/2026) va ANTES que todo
// lo del ERP: las peticiones de su dominio se quedan en él (con su página, su
// 404 o su error) y no llegan a ninguna pantalla del ERP, ni a su sesión. Ver
// modules/Portal/portal.controller.js.
app.use(require('./modules/Portal/portal.controller').porDominio);

// LOS ASISTENTES DE IA (MCP, db/327, 14/12/2026): lo que piden los programas
// (Claude Code, Codex) por su cuenta, SIN COOKIE. Va antes de cargarSesion para
// que no se cuele la persona de una cookie ni se pague su consulta, y antes de
// `protegido`, que a una máquina le daría un 401 sin decirle adónde ir.
// Los metadatos OAuth, el canje de pases y la revocación:
app.use(require('./modules/IA/oauth.controller'));
// La subida de un fichero para un cambio de la IA (db/328): PUT /ia/subida/<enlace>,
// con el enlace de un solo uso como llave y sin cookie (por eso aquí y no detrás
// de cargarSesion).
app.use(require('./modules/IA/subidas.controller'));
// El servidor MCP (POST /mcp, solo con su pase), y al lado lo que contesta en
// JSON-RPC a un cuerpo que no es JSON (el parser global lo corta antes):
const mcpIA = require('./modules/IA/mcp.controller');
app.use(mcpIA.router, mcpIA.cuerpoRoto);

// Carga la sesión (si hay cookie) en req.usuario / res.locals para todas las peticiones.
app.use(sesion.cargarSesion);
app.use((req, res, next) => {
  if (req.usuario && req.usuario.id) require('./services/contexto').poner({ usuarioId: req.usuario.id });
  next();
});

// ============================================================
// VERIFICACIÓN DEL WEBHOOK (Meta) + ENTRADA A LA APP
// ============================================================
app.get('/', (req, res) => {
  const { 'hub.mode': mode, 'hub.challenge': challenge, 'hub.verify_token': token } = req.query;

  if (mode === 'subscribe' && token === verifyToken) {
    console.log('WEBHOOK VERIFIED');
    return res.status(200).send(challenge);
  }

  // Si no es verificación de Meta, a la app: con sesión al INICIO, si no al login.
  //
  // Antes iba a /pendientes tuviera uno permiso o no, y quien no lo tenía se
  // comía un "Sin permiso" nada más entrar: más de uno creyó que la web se había
  // caído. /inicio no se bloquea nunca; ya decide él qué enseñar.
  // Con la sede de Barcelona (el selector del login), su portada: el planificador.
  if (req.usuario && req.usuario.sede === 'barcelona') return res.redirect('/barcelona');
  return res.redirect(req.usuario ? '/inicio' : '/login');
});

// ============================================================
// RUTAS
// ============================================================
app.post('/', botPuertas);

// El receptor de estados del SMS certificado de Mensatek (módulo 9, db/306): sin
// sesión, con su propio usuario y contraseña (modules/RRHH/sms.receptor.js).
app.use('/mensatek', require('./modules/RRHH/sms.receptor'));

// ── Autenticación (rutas públicas): login, logout, cambio y recuperación ──────
app.use('/', authRoutes);

// ── A partir de aquí TODO exige sesión + rol (el webhook y /assets quedan arriba,
//    públicos). Sin sesión → redirige a /login; API → 401. ─────────────────────
app.use(sesion.protegido);
app.use(sesion.forzarCambio);
app.use(sesion.controlAcceso);
app.use(sesion.cargarPermisos);
// La pantalla de «Permitir» un asistente de IA (db/327): con sesión, la llave '/ia'
// y la contraseña ya cambiada, que es lo que dan las tres de arriba.
app.use('/ia', require('./modules/IA/autorizar.controller'));
// Los cambios que prepara la IA de cada uno, para confirmarlos o rechazarlos
// (db/328): con su sesión y la misma llave '/ia'. Cada uno, solo los suyos.
app.use('/ia', require('./modules/IA/cambios.controller'));
// Qué cuadros de tickets pinta la barra de arriba (los de las bandejas que puede
// abrir). Después de los permisos, que es de donde sale.
app.use(require('./modules/Ticketera/ticketera.controller').enLaBarra);
// Los errores de JavaScript que nadie captura en el navegador (public/assets/js/api.js).
app.use('/cliente-error', require('./routes/clienteError'));
app.use('/inicio', require('./routes/inicio'));
app.use('/justificantes', require('./modules/Control/justificantes.controller'));
app.use('/recaudacion', require('./modules/Administracion/recaudacion.controller'));
// La tarjeta del efectivo activo sin entregar nunca (27/10/2026): solo para quien
// tenga la llave '/avisos/efectivo' (Víctor y Daiane, db/220).
app.use('/avisos/efectivo', require('./modules/Administracion/avisoEfectivo.controller'));
app.use('/usuarios', usuariosRoutes);
// Los parámetros de negocio (db/243, convención 4 de la hoja de ruta): el
// desarrollador o quien tenga la llave '/parametros' (de inicio, Ignacio).
app.use('/parametros', require('./modules/Parametros/parametros.controller'));
// La organización (db/248, pieza A5): áreas, superiores y funciones. Los mismos
// que entran en Usuarios y permisos: el desarrollador o la llave '/usuarios'.
app.use('/organizacion', require('./modules/Organizacion/organizacion.controller'));
// Los adjuntos de cualquier dueño (db/249, pieza A6): subir por trozos, servir con
// Range y anular. Quién ve y quién adjunta lo dice cada módulo dueño.
app.use('/adjuntos', require('./modules/Adjuntos/adjuntos.controller'));
// El tiempo real (pieza A7): la conexión que la pantalla deja abierta para que
// el servidor le avise. Quién oye cada canal lo dice el módulo que lo abre.
app.use('/tiempo-real', require('./modules/TiempoReal/tiempoReal.controller'));
// Las notificaciones al dispositivo (db/250, pieza A8): cada uno activa, confirma
// y quita las suyas. Mandarlas es cosa de cada módulo, desde el servidor.
app.use('/push', require('./modules/NotificacionesPush/notificacionesPush.controller'));
// Los contadores del menú y de la barra (pieza A9): todos los números en una
// petición. Cada módulo registra su fuente (services/contadores.js).
app.use('/contadores', require('./modules/Contadores/contadores.controller'));
// El tablero de tareas (ítem 1, db/251): el lugar único del trabajo pendiente.
// Quién ve y quién puede qué lo deciden las funciones de Organización (A5).
app.use('/tablero', require('./modules/Tablero/tablero.controller'));
// Las novedades de cada versión (V3, db/253): la ventana, una vez por persona.
app.use('/novedades', require('./modules/Novedades/novedades.controller'));
// Los avisos entre módulos (ítem 3, db/254): la bandeja de la campana.
app.use('/avisos', require('./modules/Avisos/avisos.controller'));
// El chat interno (ítem 2, db/256): canales, directos, hilos y menciones.
app.use('/chat', require('./modules/Chat/chat.controller'));
// Las vacaciones de la oficina (db/263): cada uno las suyas; quien lleva Usuarios y permisos, todas.
app.use('/mis-vacaciones', require('./modules/VacacionesOficina/vacacionesOficina.controller'));

app.use('/planificador', require('./modules/Planificacion/tablero.controller'));
app.use('/planificador-v2', require('./modules/Planificacion/tablero.controller'));   // alias (el front llama a /planificador-v2/api/*)
app.use('/cobertura', coberturaRoutes);
app.use('/vehiculos', vehiculosRoutes);
app.use('/taller', require('./modules/Vehiculos/taller.controller'));
// Inspección de vehículos: el primer submódulo de taller (db/150).
app.use('/inspecciones', require('./modules/Vehiculos/inspeccion.controller'));
app.use('/facturas', require('./modules/Vehiculos/facturas.controller'));
// El inventario del taller (db/241): recambios sin matrícula y sus movimientos.
app.use('/inventario', require('./modules/Vehiculos/inventario.controller'));
// La revisión de las fotos del portal (db/282): cada lote contra el anterior del mismo coche.
// El envío a firma por YouTrust (módulo 6 del plan de RR. HH., db/293).
app.use('/firmas', require('./modules/RRHH/firmas.controller'));
// Las multas: subirlas, la sugerencia de conductor y la escalada (ítems 10 y 11, db/313).
app.use('/multas', require('./modules/Administracion/multas.controller'));
// La caja: conteos del lunes con sus firmas, arqueo mensual y el comprobante de cada cobro (ítem 12, db/314).
app.use('/caja', require('./modules/Administracion/caja.controller'));
// ¿Quién tenía el coche?: una matrícula a una hora, todas las fuentes y el justificante (02/12/2026).
app.use('/quien-tenia-el-coche', require('./modules/Administracion/quienCoche.controller'));
// Los comunicados a la plantilla, con su «Lo he leído» en el portal (módulos 6 y 9, db/305).
app.use('/comunicados', require('./modules/RRHH/comunicados.controller'));
// El SMS certificado de Mensatek, con su certificado en el expediente (módulo 9, db/306).
app.use('/sms', require('./modules/RRHH/sms.controller'));
// Las faltas y sanciones (módulo 3 del plan de RR. HH., db/295). `/sanciones` es la de velocidad.
app.use('/disciplina', require('./modules/RRHH/sanciones.controller'));
// Los descuentos en nómina (módulo 4.2 del plan de RR. HH., db/298).
app.use('/descuentos', require('./modules/RRHH/descuentos.controller'));
// Los finiquitos (módulo 7 del plan de RR. HH., db/291).
app.use('/finiquitos', require('./modules/RRHH/finiquitos.controller'));
// Las ausencias que valida RR. HH. (módulo 1 del plan de RR. HH., db/289).
app.use('/ausencias', require('./modules/RRHH/ausencias.controller'));
// La plantilla de la gestoría (módulo 8 del plan de RR. HH., db/287).
app.use('/gestoria', require('./modules/Gestoria/gestoria.controller'));
app.use('/revision-fotos', require('./modules/Vehiculos/revisionFotos.controller'));
// Los repostajes que llegan por correo (Ballenoil DNI & GO, db/212): el cron de
// abajo lee el buzón y esto los enseña. Ver modules/Combustible.
app.use('/combustible', require('./modules/Combustible/combustible.controller'));
app.use('/fichaje', require('./modules/Fichaje/fichaje.controller'));
// El ciclo de bloqueo de motor: lo que bloquean los conductores al terminar y
// lo que suelta Tráfico (30/09/2026). No es /fichaje, que es la jornada.
app.use('/bloqueo-motor', require('./modules/BloqueoMotor/bloqueoMotor.controller'));
// Abrir y cerrar un coche desde el ERP (27/11/2026): la llave '/puertas', como en el bot.
app.use('/puertas', require('./modules/Vehiculos/puertas.controller'));
app.use('/plantilla', plantillaRoutes);
// La pantalla se llamo /conductores mientras se construia. Quien tenga ese
// enlace guardado no se encuentra un 404.
app.get('/conductores', (req, res) => res.redirect(301, '/plantilla'));
app.use('/documentos', documentosRoutes);
app.use('/control', controlRoutes);
app.use('/visibilidad', require('./routes/visibilidad'));
// Barcelona: su planificador, su reporte de horas y su Visibilidad (07/10/2026).
// Se entra eligiendo la sede en el login; ver modules/Barcelona.
app.use('/barcelona', require('./modules/Barcelona/barcelona.controller'));
app.use('/mapa', require('./modules/Mapa/mapa.controller'));   // piloto: la flota en el mapa
app.use('/alertas', require('./modules/Control/alertas.controller'));
app.use('/bi', require('./routes/bi'));   // inteligencia de negocio (solo dirección)
// Las vacantes y «Generar vacantes» se fueron el 23/11/2026 (db/277): la plaza se
// reserva desde el planificador. Un enlace viejo lleva allí.
app.get(['/vacantes', '/generador'], (req, res) => res.redirect(302, '/planificador'));
app.use('/seleccion', seleccionRoutes);
app.use('/ett', ettRoutes);
app.use('/rrhh', rrhhRoutes);
// /administracion ERA el PIN de Ballenoil y los códigos de lavado. Los dos se
// quitaron el 24/09/2026 —ya no se trabaja con Ballenoil—, y lo que queda de
// Administración son sus tickets. La llave `/administracion` se queda: es la que
// cierra también `/administracion/tickets`, por el prefijo.
app.get('/administracion', (req, res) => res.redirect('/administracion/tickets'));
// La exportacion a Excel de la Plantilla vieja no se perdio: se generalizo aqui
// y ahora la usa cualquier listado.
app.use('/exportar', require('./routes/exportar'));
// ── LA TICKETERA: cinco bandejas, un solo módulo ────────────────────────────
// Lo que piden los conductores por el formulario, repartido por áreas. Cada
// bandeja cuelga del módulo al que pertenece el trabajo, así que el permiso sale
// del prefijo y no hace falta ninguna clave nueva.
//
// La de OPERACIONES es la que no existía: el Apps Script mandaba a RRHH todo lo
// que no encajaba con ninguna regla y ahí se perdía entre trescientos tickets.
// Son justo los que hay que mirar.
const ticketera = require('./modules/Ticketera/ticketera.controller');
// Los pendientes de este mes de cada bandeja, para los cuadros de la barra.
app.use('/bandejas', ticketera.resumen());
app.use('/ticketera', ticketera.para('RRHH', {
  titulo: 'Ticketera RRHH', seccion: 'ticketera',
  subtitulo: 'Vacaciones, bajas, permisos, nóminas, cuentas y papeles. Al aplicar una ausencia se abre el tramo en la ficha de la persona.' }));
app.use('/administracion/tickets', ticketera.para('ADMIN', {
  titulo: 'Tickets de Administración', seccion: 'administracion',
  subtitulo: 'Ballenoil y reintegros de gastos.' }));
app.use('/planificador/tickets', ticketera.para('TRAFICO', {
  titulo: 'Tickets de Tráfico', seccion: 'planificador',
  subtitulo: 'Cambios de libranza que piden los conductores.' }));
app.use('/taller/tickets', ticketera.para('TALLER', {
  titulo: 'Tickets del taller', seccion: 'taller',
  subtitulo: 'Incidencias del vehículo que avisan los conductores.' }));
app.use('/operaciones/sin-traza', ticketera.para('OPERACIONES', {
  titulo: 'Tickets sin traza', seccion: 'operaciones',
  subtitulo: 'Los que el reparto automático no supo clasificar. Cada uno es o algo que no habíamos previsto, o una regla que se quedó corta: al moverlo a su bandeja se ve cuál de las dos.' }));
app.use('/soporte', soporteRoutes);
app.use('/tickets-telecab', ticketsTelecabRoutes);
app.use('/reportes', reportesRoutes);
app.use('/nominas', nominasRoutes);
app.use('/convenio', convenioRoutes);
// El informe de jornada para el SMAC (módulo 5 del plan de RR. HH.), desde la ficha del conductor.
app.use('/informe-jornada', require('./modules/RRHH/informeJornada.controller'));
app.use('/vacaciones', vacacionesRoutes);
app.use('/bitacora', bitacoraRoutes);
// El módulo /incorporaciones se ELIMINÓ: su alerta vive en el planificador
// (banner de incorporaciones, tabla `incorporacion`) y en Pendientes.
app.use('/configuracion', configuracionRoutes);
// Los cumpleaños de hoy: libre para cualquiera de dentro (no está en el catálogo).
app.use('/cumpleanos', require('./modules/Cumpleanos/cumpleanos.controller'));
app.use('/notificaciones', notificacionesRoutes);
app.use('/pendientes', pendientesRoutes);
app.use('/operaciones', operacionesRoutes);
app.use('/sanciones', sancionesRoutes);
app.use('/callcenter', require('./modules/Control/callcenter.controller'));
// El chat del número del bot (db/185): qué les manda y qué escriben, y escribirles.
app.use('/whatsapp', require('./modules/WhatsApp/whatsapp.controller'));
app.use('/migraciones', require('./routes/migraciones'));
app.use('/explorador', require('./routes/explorador'));

// Diagnóstico del servidor de pruebas: qué se ha bloqueado y qué crons no corren.
app.get('/modo-pruebas', (req, res) => {
  res.json({ status: 'ok', ...pruebas.estado(), cronsOmitidos: _cronsOmitidos });
});

// ── ¿DESDE DÓNDE ME VE EL SISTEMA? ──────────────────────────────────────────
// Para saber con qué IP entra un dispositivo hay que preguntárselo AL PROPIO
// SISTEMA, no a una página de fuera: son dos conexiones distintas y pueden
// salir por caminos distintos —pasó con un móvil que en ipinfo daba la IP de la
// oficina y aquí llegaba con la del operador—. Abriendo esto en el mismo
// navegador y en el mismo momento, no hay nada que interpretar.
//
// Sirve además para dar de alta una red nueva: se abre desde allí, se copia la
// IP y se añade a REDES_EMPRESA.
//
// No lleva permiso: no enseña nada que quien está dentro no pueda ver de sí
// mismo, y el día que haga falta comprobarlo siempre es con prisa.
app.get('/mi-red', (req, res) => {
  const red = require('./services/redEmpresa');
  const ip = req.ip || req.socket.remoteAddress || null;
  res.json({
    status: 'ok',
    ip,
    enLaEmpresa: ip ? red.esDeLaEmpresa(ip) : null,
    // La prueba, no solo la conclusión: si el número de saltos de `trust proxy`
    // se quedara corto otra vez, aquí se ve en la cadena.
    cadena: req.headers['x-forwarded-for'] || null,
    ipCliente: req.headers['cf-connecting-ip'] || null,
    // El valor de verdad, no uno escrito a mano: si alguien lo cambia, aquí se ve.
    saltosDeConfianza: app.get('trust proxy'),
    redesDeLaEmpresa: red.REDES,
    equipo: /Android|iPhone|iPad|Mobile/i.test(req.headers['user-agent'] || '') ? 'móvil' : 'ordenador',
    agente: req.headers['user-agent'] || null,
    quien: (req.usuario || {}).nombre || null,
  });
});

// ── FLOTA VIVA: qué está haciendo ahora mismo cada coche de BOLT ────────────
// Módulo nuevo y aparte. Todo lo suyo vive en services/flotaViva/, sus tablas
// empiezan por `fv_` y su conexión es propia (FLOTA_VIVA_DB_URL). Aquí solo se
// engancha.
app.use('/flota-viva', require('./modules/Control/flota.controller'));

// ============================================================
// CRON
// ============================================================
// `programar` sustituye a cron.schedule: en el servidor de pruebas no arranca
// ninguno. Los crons escriben en las hojas de PRODUCCIÓN y comparten con el
// servidor real la cuota de Sheets (60/min), que ya tumbó el ERP una vez.
const pruebas = require('./services/modoPruebas');
pruebas.instalarCortafuegos();

function programar(expresion, tarea, opciones) {
  if (pruebas.ACTIVO) { _cronsOmitidos.push(expresion); return null; }
  return cron.schedule(expresion, tarea, opciones);
}
const _cronsOmitidos = [];
if (pruebas.ACTIVO) {
  // Se imprime al final del arranque, cuando ya se sabe cuántos se omitieron.
  process.nextTick(() => console.log(
    `🧪 [PRUEBAS] MODO_PRUEBAS=1 — ${_cronsOmitidos.length} cron(s) NO arrancados, ` +
    'escrituras de Sheets/WhatsApp/Mapon bloqueadas. Detalle en /modo-pruebas'));
}

// (Aquí vivían los crons que rellenaban la hoja Datos_API y el libro de resumen
// de flotas, con su interruptor HOJAS_CRONS. La tubería entera se borró el
// 15/09/2026: las horas están en PostgreSQL y las miran Visibilidad, la
// Bitácora y el reporte de Control.)

// (Aquí corría cada media hora un cron que cruzaba los tickets «Pendiente en
// BOLT» con el padrón. Se borró el 15/09/2026 al pasar Selección a PostgreSQL:
// ese estado está marcado OBSOLETO en el catálogo —`cat_estado_candidatura`— y
// el enlace con la cuenta de BOLT lo hace ya `pasarARRHH`, que la busca por
// teléfono y la ata sola, más la pasada del padrón de la ingesta. El cron
// vigilaba un paso del embudo que ya no existe.)

// ── LA INGESTA ──────────────────────────────────────────────────────────────
// El latido: cada 5 minutos se mira qué toca traer de BOLT y de Mapon.
//
// Es la UNICA puerta por la que entran datos externos. Ninguna pantalla llama a
// una API para pintarse: leen de PostgreSQL, que es lo que las hace rapidas y
// lo que hace que una caida de Mapon no se note en RRHH.
//
// ── BOLT EN DIRECTO: cada 10 segundos ──────────────────────────────────────
// Los apuntes de estado de los ultimos cinco minutos, para que el mapa y En
// directo digan "en viaje, hace 4 s" y no "hace 7 min". Medido: BOLT publica el
// cambio casi al momento y no protesta a este ritmo. Ver `estadosAlDia` en
// services/ingesta.js.
//
// Se apaga con BOLT_DIRECTO=off sin tocar codigo. Y `programar` lo apaga solo
// con MODO_PRUEBAS=1, como a todo lo que sale fuera.
//
// CON LA v2 AL DÍA, UNA VEZ POR MINUTO (28/10/2026). El ahora de las pantallas
// ya sale de la v2 (más abajo); esto solo hace falta para que el motor tenga
// los apuntes pronto y para el destino del viaje recién terminado. Y cada
// pasada reescribe cinco minutos de apuntes: cada 10 s era la base trabajando
// para nada (Camilo: «la base de datos es la que más está trabajando ahora
// mismo»). Si la v2 cae, vuelve sola a cada 10 s. Lo histórico no cambia: la
// tarea de cinco minutos sigue guardando todos los apuntes.
if (process.env.BOLT_DIRECTO !== 'off') {
  const DIRECTO_CON_V2_MS = (Number(process.env.BOLT_DIRECTO_CON_V2_S) || 60) * 1000;
  let ultimoDirecto = 0;
  programar('*/10 * * * * *', async () => {
    try {
      if (require('./services/flotaViva/enLinea').vigente() && Date.now() - ultimoDirecto < DIRECTO_CON_V2_MS) return;
      ultimoDirecto = Date.now();
      const r = await require('./services/ingesta').estadosAlDia();
      // Si ha entrado algo, la foto del AHORA ya no vale (services/flotaViva/
      // ahora.js): la siguiente pantalla que pregunte —el mapa, En directo— la
      // rehace una vez para todas. El mapa se entera solo, está apuntado.
      if (r && r.nuevos) require('./services/flotaViva/ahora').invalidar('directo');
    } catch (error) {
      console.error(`❌ [BOLT DIRECTO] ${error.message}`);
    }
  }, { timezone: 'Europe/Madrid' });
}

// ── QUIÉN ESTÁ CONECTADO, POR LA API v2: cada 5 segundos (28/10/2026) ───────
// `getOnlineDrivers` dice de una vez quién está conectado, en qué y con qué
// coche, y se queda en memoria (services/flotaViva/enLinea.js). La foto del
// AHORA se hace con eso mientras esté fresco; el mapa, En directo e Inicio lo
// leen de ahí, sin llamar a BOLT. Solo el directo: las horas y los tramos
// siguen saliendo de la ingesta de la v1.
//
// Sin CLIENT_ID_BOLT y CLIENT_SECRET_BOLT en el entorno no hace nada y todo
// sigue con la base. Se apaga con BOLT_V2_DIRECTO=off.
//
// Cada 5 s y no cada 10 para que las pantallas que se refrescan cada 10 (mapa,
// En directo, Inicio) nunca enseñen algo de hace más de quince. Es UNA pregunta
// por vuelta (solo la 143626) y getOnlineDrivers admite 20 por segundo.
// Que se sepa al arrancar si la v2 está fuera de juego: sin esta línea, un log
// callado no distinguía «va bien» de «no tiene credenciales».
if (process.env.BOLT_V2_DIRECTO === 'off') {
  console.log('⏸️ [BOLT v2] BOLT_V2_DIRECTO=off: el ahora sigue con la base y la ingesta de la v1 cada 10 s');
} else if (!require('./services/bolt').v2Configurada()) {
  console.log('⏸️ [BOLT v2] Sin CLIENT_ID_BOLT / CLIENT_SECRET_BOLT: el ahora sigue con la base y la ingesta de la v1 cada 10 s');
}
if (process.env.BOLT_V2_DIRECTO !== 'off') {
  programar('*/5 * * * * *', async () => {
    try {
      const enLinea = require('./services/flotaViva/enLinea');
      const r = await enLinea.refrescar();
      if (r && r.cambio) require('./services/flotaViva/ahora').invalidar('v2');
      // Dentro o fuera de la M-30, cada rato (db/315): con la lista que vale.
      // No lanza; sin db/315 no hace nada. Se apaga con M30_CONDUCTOR=off.
      const v = enLinea.vigente();
      if (v) require('./services/flotaViva/m30Conductor').apuntar([...v.porUuid.values()], v.at.getTime());
    } catch (error) {
      console.error(`❌ [BOLT v2] ${error.message}`);
    }
  }, { timezone: 'Europe/Madrid' });
}

// ── Y BARCELONA, EN SU PROPIA PREGUNTA (21/12/2026) ─────────────────────────
// Camilo quiso su Control tan en directo como el de Madrid. Va en un sondeo
// APARTE (enLinea.deSede): con una sola lista, un fallo de Barcelona dejaría a
// Madrid sin su ahora. Una pregunta más cada 5 s (la 329430); getOnlineDrivers
// admite 20 por segundo. Solo el ahora del Control de Barcelona: sus horas
// siguen saliendo de la ingesta. Se apaga con BOLT_V2_BARCELONA=off.
if (process.env.BOLT_V2_DIRECTO !== 'off' && process.env.BOLT_V2_BARCELONA !== 'off') {
  programar('*/5 * * * * *', async () => {
    try {
      await require('./services/flotaViva/enLinea').deSede('barcelona').refrescar();
    } catch (error) {
      console.error(`❌ [BOLT v2 · Barcelona] ${error.message}`);
    }
  }, { timezone: 'Europe/Madrid' });
}

// ── LOS AVISOS DE CONTROL, cada 2 minutos (21/12/2026) ──────────────────────
// Quien no ha salido a la media hora de su hora y quien lleva media hora en
// espera, en Madrid y en Barcelona: a la campana del área Control y al móvil
// (modules/Control/avisosControl.js). Lee el En directo guardado de cada sede:
// con alguien mirando la pantalla, no calcula nada. CONTROL_AVISOS=off lo apaga.
programar('*/2 * * * *', async () => {
  try {
    await require('./modules/Control/avisosControl').repasar();
  } catch (error) {
    console.error(`❌ [Control · avisos] ${error.message}`);
  }
}, { timezone: 'Europe/Madrid' });

// Cada tarea decide cada cuanto tiene sentido repetirla (services/ingesta.js):
// el padron de conductores no cambia cada cinco minutos y pedirlo asi son
// cientos de paginas por hora. El latido es de UNO; la cadencia, de cada tarea.
//
// Era de cinco. Se bajo a uno el 23/09/2026 para que los apuntes de estado de
// BOLT entren cada minuto en vez de cada diez: de ahi sale lo que enseñan el
// mapa y En directo, y llegaban con 7 min 26 s de retraso de media. Las demas
// tareas no cambian nada -siguen con su `cadaMin` de 10, 60 o 360-, y el latido
// lleva anti-solape para que un BOLT lento no apile peticiones.
programar('* * * * *', async () => {
  try {
    await require('./services/ingesta').latido();
  } catch (error) {
    console.error(`❌ [INGESTA] El latido falló entero: ${error.message}`);
  }
}, { timezone: 'Europe/Madrid' });

// La ingesta se poda A DIARIO a las 00:00. Lo que pesa es el PAYLOAD CRUDO en JSON
// de cada descarga (ingesta_descarga.payload): con ventanas que se solapan a
// propósito (state_logs 2h/10min, orders 48h/60min) el mismo dato se re-guarda
// docenas de veces → ~90-250 MB/día. Nadie RE-LEE ese crudo (la maduración de una
// orden se RE-DESCARGA de BOLT, no se lee del JSON viejo), así que vaciarlo pronto
// es seguro. El dato bueno (bolt_state_log, bolt_order, mapon_zona_evento, fv_*) NO
// se toca: son tablas aparte, idempotentes. Retención del crudo configurable con
// INGESTA_CRUDO_DIAS (1 por defecto; súbela a 2 si el disco lo permite, para cubrir
// la ventana de 48h de maduración de órdenes en depuración manual).
programar('0 0 * * *', async () => {
  try {
    const bd = require('./services/db');
    if (!bd.HAY_BD) return;
    const crudoDias = Number(process.env.INGESTA_CRUDO_DIAS) || 1;
    const d = await bd.consulta('SELECT purgar_descargas($1) AS n', [crudoDias]);
    if (d.rows[0].n) console.log(`🧹 [INGESTA] Vaciado el crudo de ${d.rows[0].n} descarga(s) (>${crudoDias}d)`);
    // El registro de ejecuciones (ingesta_ejecucion) es metadato ligero, no presiona
    // disco: se conservan 7 días (28 los fallos). Sin agresividad aquí.
    const r = await bd.consulta('SELECT purgar_ingesta(7) AS n');
    if (r.rows[0].n) console.log(`🧹 [INGESTA] Purgadas ${r.rows[0].n} filas del registro`);
    // El chat de WhatsApp (db/185): son mensajes de personas y no se guardan
    // para siempre. WHATSAPP_RETENCION_DIAS, 180 por defecto.
    try {
      const diasChat = Number(process.env.WHATSAPP_RETENCION_DIAS) || 180;
      const nChat = await require('./services/repo/whatsappChat').purgar(diasChat);
      if (nChat) console.log(`🧹 [WhatsApp] Borrados ${nChat} mensajes del chat (>${diasChat}d)`);
    } catch (e) { /* sin db/185 todavía: nada que borrar */ }
    // VACUUM normal (NO bloquea lecturas/escrituras, al contrario que VACUUM FULL):
    // acelera reutilizar el hueco muerto del TOAST que deja el vaciado, para que la
    // marca de agua de la tabla no suba en un plan pequeño. Encoger el fichero de
    // verdad es VACUUM FULL (con lock), que solo hace falta una vez tras un backlog.
    try { await bd.consulta('VACUUM ingesta_descarga'); } catch (e) { /* no crítico */ }
  } catch (error) {
    console.error(`⚠️  [INGESTA] Purga: ${error.message}`);
  }
}, { timezone: 'Europe/Madrid' });

// ── VISIBILIDAD ─────────────────────────────────────────────────────────────
// Foto diaria de horas de flota para el visor (reemplaza al "VISOR EN VIVO" de la
// hoja). Solo LEE del núcleo, así que es barato: refresca hoy+ayer cada 20 min (el
// pasado ya está sellado) y sana el mes entero una vez al día, ya cerrada la jornada.
programar('8,28,48 * * * *', async () => {
  try {
    const bd = require('./services/db');
    if (!bd.HAY_BD) return;
    await require('./services/visibilidad').capturaCorriente();
  } catch (error) {
    console.error(`⚠️  [Visibilidad] captura hoy/ayer: ${error.message}`);
  }
}, { timezone: 'Europe/Madrid' });

// ── BI ──────────────────────────────────────────────────────────────────────
// Los hechos del cuadro de mando (horas, ingresos, km) son vistas materializadas.
//
// UNA VEZ AL DÍA, A LAS 04:30 (30/09/2026). Se refrescaban cada hora, en el
// minuto 15, y no tardaba «unos segundos»: `bi_hecho_km_dia` sola se lleva 27 s
// de media y hasta 63 (pg_stat_statements, 121 veces desde el 25/09). En una
// base de 1 CPU eso ponía la CPU al 100 % cada hora y todo lo demás esperaba:
// quien abría una pantalla a y cuarto la veía colgada. CONCURRENTLY no bloquea
// las lecturas, pero la CPU es la misma. Camilo: «que el BI se refresque de
// madrugada».
//
// Las tres cuentan por DÍA NATURAL, así que a las 04:30 el día anterior ya está
// entero; y como se recalculan enteras, lo que BOLT entregue tarde entra en la
// de la noche siguiente. A esa hora no se pisa con las tareas de las 00:00 ni
// con las de las 05:00-05:50. Quien necesite lo de hoy tiene el botón de
// refrescar en /bi.
programar('30 4 * * *', async () => {
  try {
    const bd = require('./services/db');
    if (!bd.HAY_BD) return;
    const r = await require('./services/bi').refrescar();
    console.log('📊 [BI] refresco: ' + r.vistas.map(v => v.vista.replace('bi_hecho_', '') + ' ' + v.ms + ' ms').join(' · '));
  } catch (error) {
    console.error(`⚠️  [BI] refresco: ${error.message}`);
  }
}, { timezone: 'Europe/Madrid' });

// A LAS 05:30, NO A LAS 03:25. La jornada va de 05:00 a 05:00, así que a las 03:25
// el turno de noche todavía está rodando: sellar ahí guardaba la foto a medias.
programar('30 5 * * *', async () => {
  try {
    const bd = require('./services/db');
    if (!bd.HAY_BD) return;
    const r = await require('./services/visibilidad').backfillMesActual();
    console.log(`📸 [Visibilidad] Backfill del mes: ${r.dias} día(s)`);
  } catch (error) {
    console.error(`⚠️  [Visibilidad] backfill del mes: ${error.message}`);
  }
}, { timezone: 'Europe/Madrid' });

// ── RENDIMIENTO ─────────────────────────────────────────────────────────────
// EL CUADRANTE VUELVE A LA NORMALIDAD DESPUÉS DE UN EVENTO.
//
// Cada apaño de evento ya nace con fecha de fin y con la vuelta del desalojado
// puesta, así que el cuadrante se recompone solo. Esto es el REPASO: cerrar el
// evento y reconciliar contra la foto de antes por si algo quedó torcido. A las
// 05:10, justo después de que muera el último turno de noche (05:00) y antes de
// que nadie mire el tablero.
programar('10 5 * * *', async () => {
  try {
    const bd = require('./services/db');
    if (!bd.HAY_BD) return;
    const r = await require('./modules/Planificacion/tablero.service').repasarEventos();
    if (r.devueltos) {
      console.log(`🎪 [Eventos] ${r.devueltos} evento(s) devueltos a la normalidad ` +
        `(${r.hechos.reduce((n, h) => n + h.arreglos.length, 0)} plaza(s) recolocadas)`);
    }
  } catch (error) {
    console.error(`⚠️  [Eventos] repaso diario: ${error.message}`);
  }
}, { timezone: 'Europe/Madrid' });

// LAS TAREAS PROGRAMADAS DE NEGOCIO (13/11/2026, db/246, pieza A10 de la hoja
// de ruta). Una sola vuelta cada diez minutos hace las que tengan su vez
// pendiente, una vez cada una aunque haya dos procesos, y recupera la que se
// perdió por una caída. Se registran en services/tareasProgramadas.js.
// Las que no cuelgan de ninguna pantalla se cargan aquí para que se registren:
// las tareas al irse alguien (ítem 8) y los pendientes de nómina del día 20 (ítem 7).
require('./modules/RRHH/salidas.service');
require('./modules/RRHH/pendientesNomina.service');
require('./modules/Gestoria/altasChat.service');
require('./services/tareasProgramadas').arrancar(programar);

// LAS BAJAS PROGRAMADAS (db/191, 13/10/2026). Quien se da de baja con fecha
// futura sigue de alta y en su plaza hasta ese día; cuando la jornada de ese
// día termina (05:00 del siguiente, por los turnos de noche), se le da de baja
// aquí. Cada hora y no una vez al día: si un despliegue se come la vuelta de
// las 05:15, la siguiente la recoge.
programar('15 * * * *', async () => {
  try {
    const bd = require('./services/db');
    if (!bd.HAY_BD) return;
    const r = await require('./modules/Conductores/plantilla.service').aplicarBajasProgramadas();
    r.hechas.forEach(b => console.log(`👋 [Plantilla] Baja programada aplicada: conductor ${b.conductorId}, último día ${b.fecha}`));
    r.fallos.forEach(b => console.error(`⚠️  [Plantilla] Baja programada de ${b.conductorId} (${b.fecha}) sin aplicar: ${b.error}`));
  } catch (error) {
    console.error(`⚠️  [Plantilla] bajas programadas: ${error.message}`);
  }
}, { timezone: 'Europe/Madrid' });

// LAS HORAS DE LOS FESTIVOS para el saldo de vacaciones (db/197, 14/10/2026):
// cada festivo en el que alguien trabaja más de 6 h le suma un día. Se calculan
// desde fv_tramo con la cuenta de la nómina y se rehacen unos días, porque BOLT
// manda tramos con retraso. Cada hora: si no hay nada que hacer, es una consulta.
programar('20 * * * *', async () => {
  try {
    const bd = require('./services/db');
    if (!bd.HAY_BD) return;
    const r = await require('./modules/Vacaciones/vacaciones.service').sellarFestivos();
    r.hechos.forEach(h => console.log(`🏖️  [Vacaciones] Festivo ${h.fecha}: horas de ${h.personas} persona(s), ${h.masDe6} con más de 6 h`));
  } catch (error) {
    console.error(`⚠️  [Vacaciones] horas de los festivos: ${error.message}`);
  }
}, { timezone: 'Europe/Madrid' });

// Dos cosas que se calculan juntas porque dependen de lo mismo: el promedio de
// horas del mes corrido (`conductor_rendimiento`, que usa el reporte de
// asistencia) y la CALIFICACIÓN A-D del MES CORRIDO (`conductor_calificacion`), que
// es la letra que se pinta al lado del nombre en el planificador y en Control. A las 05:40, DESPUÉS de que
// la bitácora selle la jornada (05:35): si se calculara antes, el último día
// entraría a medias.
programar('40 5 * * *', async () => {
  try {
    const bd = require('./services/db');
    if (!bd.HAY_BD) return;
    // Los dos con el promedio de horas de la casa (bitacora.service.promedioHoras).
    const { rendimiento: r, calificacion: c } =
      await require('./modules/Operaciones/bitacora.service').recalcularPromedios();
    console.log(`⭐ [Rendimiento] ${r.filas} persona(s) · mes ${r.mes} hasta ${r.hasta}`);
    console.log(`⚖️  [Calificación] ${c.guardadas} persona(s) · ${c.periodoInicio} → ${c.periodoFin}` +
      (c.telemetria.completa ? '' : ` · OJO: telemetría incompleta, ${c.telemetria.dias} día(s) con datos`) +
      (c.mesAnterior ? ` · rehecho ${c.mesAnterior.periodoInicio} → ${c.mesAnterior.periodoFin} con el modelo nuevo` : ''));
  } catch (error) {
    console.error(`⚠️  [Rendimiento] recálculo diario: ${error.message}`);
  }
}, { timezone: 'Europe/Madrid' });

// Y A LAS 12:00 OTRA VEZ, ahora TODOS.
//
// Antes aquí solo se recalculaban los TodoTurno, porque su jornada no cierra a
// las 05:00 sino al mediodía. Pero al turno de NOCHE le pasa lo mismo: a las
// 05:40 lo suyo aún se está cerrando, y salían con horas de menos. Al mediodía
// la jornada anterior está cerrada para TODO EL MUNDO, sin excepciones, así que
// esta pasada deja el promedio bueno para todos.
//
// La de las 05:40 se queda: da una cifra utilizable a primera hora, cuando
// Tráfico empieza a colocar gente. Esta la corrige. Son 200 filas sobre
// histórico ya sellado: no le cuesta nada al servidor y es idempotente.
//
// Y ANTES DE ESO SE VUELVE A SELLAR AYER (06/10/2026). Desde que la noche cuenta
// de 12:00 a 12:00 (repartoTurnos.js), el día de ayer no está cerrado del todo
// hasta ahora: el sellado de las 05:35 lo deja a falta de la cola de la noche.
programar('0 12 * * *', async () => {
  try {
    const bd = require('./services/db');
    if (!bd.HAY_BD) return;
    try {
      const enCurso = require('./services/repo/llamadas').diaOperativoHoy();
      const menos = n => new Date(Date.parse(enCurso + 'T12:00:00Z') - n * 86400000).toISOString().slice(0, 10);
      const s = await require('./modules/Operaciones/bitacora.service').sellarHoras(menos(2), menos(1));
      console.log(`📒 [Bitácora] Resellado del mediodía: ${s.filas} fila(s) · ${s.desde} → ${s.hasta}`);
    } catch (e) {
      // Si el sellado falla, el promedio se calcula igual con lo de las 05:35.
      console.error(`⚠️  [Bitácora] resellado del mediodía: ${e.message}`);
    }
    const { rendimiento: r, calificacion: c } =
      await require('./modules/Operaciones/bitacora.service').recalcularPromedios();
    console.log(`⭐ [Rendimiento] mediodía (todos): ${r.filas} persona(s) · mes ${r.mes} hasta ${r.hasta}`);
    console.log(`⚖️  [Calificación] mediodía: ${c.guardadas} persona(s) · ${c.periodoInicio} → ${c.periodoFin}` +
      (c.mesAnterior ? ` · rehecho ${c.mesAnterior.periodoInicio} → ${c.mesAnterior.periodoFin} con el modelo nuevo` : ''));
    // Y LA PUNTUACIÓN DE LA SEMANA (db/210, el portal de conductores): el lunes
    // sella la que acabó ayer; los demás días solo recoge una que se quedara sin
    // sellar. La primera vez rellena todas desde el 01/09/2026.
    try {
      const s = await require('./modules/Operaciones/bitacora.service').sellarPuntuacionSemanal();
      s.selladas.forEach(x => console.log(`🗓️  [Puntuación semanal] semana del ${x.lunes}: ${x.filas} persona(s) sellada(s)` +
        (x.filas ? `, ${x.conLetra} con nota` : '') + (x.filas && !x.telemetriaCompleta ? ' · OJO: telemetría incompleta' : '')));
      if (s.quedan) console.log(`🗓️  [Puntuación semanal] quedan ${s.quedan} semana(s) para la próxima pasada`);
    } catch (e) {
      console.error(`⚠️  [Puntuación semanal] sellado: ${e.message}`);
    }
  } catch (error) {
    console.error(`⚠️  [Rendimiento] recálculo del mediodía: ${error.message}`);
  }
}, { timezone: 'Europe/Madrid' });

// ── CONVENIO: EL REGISTRO DE JORNADA DEL ART. 18.9 ──────────────────────────
// A las 05:50 se deriva AYER: los cambios de estado de BOLT se convierten en
// asientos del convenio (art. 18.6) y en el registro diario de jornada, que es
// una obligación legal literal y no un informe nuestro.
//
// AYER Y NO HOY: la jornada de hoy no ha terminado, y la de un turno de noche ni
// siquiera ha empezado a cerrarse. Derivar un día a medias no rompe nada —es
// idempotente— pero deja un registro que dice menos horas de las que hubo.
//
// Va DESPUÉS del sellado de la bitácora (05:35) a propósito: las dos leen lo
// mismo y no hay razón para que se pisen en el pool.
//
// El primer día de cada mes, además, se abren los contratos que falten y se
// publican los objetivos del mes que entra. Los objetivos se COMUNICAN por
// anticipado (art. 18.1), así que tienen que existir el día 1, no el 30.
programar('50 5 * * *', async () => {
  try {
    const bd = require('./services/db');
    if (!bd.HAY_BD) return;
    const convenio = require('./modules/RRHH/convenio.service');

    const hoy = new Intl.DateTimeFormat('en-CA',
      { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    if (hoy.slice(8, 10) === '01') {
      await convenio.sincronizarContratos({});
      await convenio.publicarObjetivos({ anio: Number(hoy.slice(0, 4)), mes: Number(hoy.slice(5, 7)) });
    }

    const r = await convenio.derivarAyer();
    if (r && r.nuevos) {
      console.log(`[CRON Convenio] ${r.desde}: ${r.conductores} conductor(es) · ${r.nuevos} asiento(s) nuevo(s)`);
    }
  } catch (error) {
    console.error(`[Convenio] derivación diaria: ${error.message}`);
  }
}, { timezone: 'Europe/Madrid' });

// ── BITÁCORA ────────────────────────────────────────────────────────────────
// Al cerrar la jornada se SELLAN las horas de los días que ya terminaron
// (bitacora_horas). A partir de ahí la bitácora los lee de ahí y no vuelve a
// calcularlos: el pasado no se mueve porque hoy se enlace una cuenta de BOLT o
// se cambie una plaza. Se sellan los TRES últimos días cerrados, no solo uno,
// porque BOLT entrega tramos con retraso y el de anteayer puede haber crecido.
programar('35 5 * * *', async () => {
  try {
    const bd = require('./services/db');
    if (!bd.HAY_BD) return;
    const bit = require('./modules/Operaciones/bitacora.service');
    const enCurso = require('./services/repo/llamadas').diaOperativoHoy();
    const menos = n => new Date(Date.parse(enCurso + 'T12:00:00Z') - n * 86400000).toISOString().slice(0, 10);
    const r = await bit.sellarHoras(menos(3), menos(1));
    console.log(`📒 [Bitácora] Selladas ${r.filas} fila(s) de horas · ${r.desde} → ${r.hasta}`);
  } catch (error) {
    console.error(`⚠️  [Bitácora] sellado de horas: ${error.message}`);
  }
}, { timezone: 'Europe/Madrid' });

// (Los odometros de Mapon ya no tienen cron propio: son una tarea mas de la
// ingesta, con su cadencia y su registro de si funciono.)

// ── LO QUE VINO DE PRODUCCION ───────────────────────────────────────────────
// Estos dos crons nacieron en `main` con `cron.schedule` directo. Aqui van por
// `programar()` como todo lo demas, y NO es cosmetico: `programar` es lo que los
// apaga con MODO_PRUEBAS=1.
//
// (El segundo era el repaso de bloqueos, que inmovilizaba coches de verdad; se
// quito el 30/09/2026, ver mas abajo.)

// Flota viva: cada 5 minutos, que dice BOLT del conductor y Mapon del coche.
//
// No arranca sin `FLOTA_VIVA_DB_URL`: sin base no tiene donde guardar los tramos,
// y sin tramos no puede contestar "cuanto lleva asi", que es todo el modulo.
if (process.env.FLOTA_VIVA_DB_URL || process.env.DATABASE_URL) {
  programar('*/5 * * * *', async () => {
    try {
      await require('./services/flotaViva/motor').pasada();
    } catch (error) {
      console.error(`❌ [FLOTA VIVA] La vuelta falló: ${error.message}`);
    }
  }, { timezone: 'Europe/Madrid' });
} else {
  console.log('⏸️  [FLOTA VIVA] Sin FLOTA_VIVA_DB_URL: el módulo no arranca');
}

// NO HAY REPASO DEL CORTE DE MOTOR (30/09/2026). Hubo un cron que cada diez
// minutos cortaba todo coche parado de los que habian pasado alguna vez por el
// fichaje; asi se quedo cortado dias el 1888LTJ, de Barcelona. Camilo: «no
// quiero ningun repaso; los unicos que bloquearan son los conductores cuando
// inicien turnos y terminen». El ciclo se ve y se suelta en /bloqueo-motor.

// EL CIERRE DE LAS 14 H, CON EL COCHE DELANTE (26/10/2026, db/219). La unica
// excepcion a lo de arriba, y solo con turnos que nadie ha cerrado en 14 h:
// coche detenido (quieto 20 min, apagado y con señal) → se cierra el turno y se
// bloquea el motor con las reglas de «Terminar turno»; coche en marcha o
// encendido → sigue abierto y se le pregunta por WhatsApp si sigue en el coche.
// No es el repaso de antes: no mira ningun coche sin un turno abierto de mas de
// 14 h. Sin db/219 cierra como siempre, sin tocar el motor; y con
// FICHAJE_CIERRE_14H=off no corre (el cierre vuelve a ser el de siempre, al
// escribir al bot). Una pasada cada vez.
let repasando14h = false;
programar('2-59/5 * * * *', async () => {
  if (process.env.FICHAJE_CIERRE_14H === 'off' || repasando14h) return;
  repasando14h = true;
  try {
    await require('./services/fichajeBot').repasarTurnosLargos();
  } catch (error) {
    console.error(`❌ [FICHAJE] El repaso de los turnos de más de 14 h falló: ${error.message}`);
  } finally {
    repasando14h = false;
  }
}, { timezone: 'Europe/Madrid' });

// ── LA DEUDA DE EFECTIVO, AL DÍA ────────────────────────────────────────────
// Cada media hora se vuelve a medir lo que BOLT dice que cobró en mano cada
// conductor, desde el corte hasta hoy.
//
// POR QUÉ EXISTE ESTE CRON. La deuda solo se recalculaba cuando alguien pulsaba
// el botón de la pantalla, y eso se hizo por última vez el 10 de septiembre. El
// día 14, Elián Fernando Bonilla vino a entregar dinero y la pantalla le pedía
// 289,05 € cuando debía 773,75: le faltaban los 484,70 € que había cobrado en
// efectivo del 10 al 14, porque la quincena EN CURSO sigue viva y nadie la
// volvía a mirar. No era el único: 44 personas y 6.140,40 € sin apuntar.
//
// Las quincenas ya cerradas estaban perfectas al céntimo, así que el cálculo
// nunca estuvo mal; lo que faltaba era que alguien lo ejecutara. La ingesta trae
// los pedidos cada 5 minutos y la deuda no los seguía.
//
// ES SEGURO AUTOMATIZARLO, y esa es la razón de poder hacerlo sin supervisión:
//   · No toca nada anterior al corte, donde la verdad es el Excel y no BOLT:
//     `calcularDesdeBolt` se niega en redondo.
//   · No pisa JAMÁS los ajustes hechos a mano, que viven en otra columna y
//     llevan su motivo escrito. Solo reescribe el importe medido por BOLT.
//   · Es idempotente: dos pasadas seguidas dejan lo mismo.
//   · Las cuentas sin ficha que se parecen a alguien de la plantilla se quedan
//     fuera, para no apuntarle la deuda dos veces a la misma persona.
//
// CADA MEDIA HORA. La ingesta trae los pedidos cada cinco minutos, pero no hay
// ninguna prisa en que un viaje tarde media hora en convertirse en deuda: quien
// viene a la ventanilla ve, como mucho, media hora de retraso.
//
// Y solo mira LAS QUINCENAS QUE PUEDEN CAMBIAR —la de hoy y la anterior—, no
// todas desde el corte como hace el boton. Eso no es por la frecuencia sino
// porque la lista de quincenas crece para siempre: recorrerla entera costaria
// 42 s por pasada dentro de un ano y 83 s dentro de dos, rehaciendo una cuenta
// que ya estaba hecha. Mirando solo lo vivo cuesta 3 s, hoy y siempre.
programar('7,37 * * * *', async () => {
  try {
    const bd = require('./services/db');
    if (!bd.HAY_BD) return;
    const r = await require('./modules/Administracion/recaudacion.service').recalcularReciente({});
    // Solo se escribe cuando algo se movió: un cron que habla cada media hora
    // para decir "nada" es ruido que acaba tapando el aviso que sí importa.
    const cambios = (r.cambios || []).length, nuevos = (r.nuevos || []).length;
    if (cambios || nuevos) {
      console.log(`💶 [CRON Recaudación] Deuda al día: ${nuevos} nuevo(s), ${cambios} cambio(s)`);
    }
    // Esto sí se dice siempre que pase: es una cuenta de BOLT sin enlazar que se
    // llama como alguien de la plantilla, y hasta que alguien la enlace esa
    // deuda no se le está reclamando a nadie.
    if ((r.sospechosas || []).length) {
      console.warn(`⚠️  [CRON Recaudación] ${r.sospechosas.length} cuenta(s) de BOLT sin enlazar que ` +
        'se parecen a gente de la plantilla: ' +
        r.sospechosas.slice(0, 5).map(x => `${x.nombre} ≈ ${x.pareceA}`).join(' · '));
    }
  } catch (error) {
    console.error(`❌ [CRON Recaudación] No se pudo poner la deuda al día: ${error.message}`);
  }
  // BARCELONA (db/230): lo mismo con su efectivo y sus tablas. Aparte, para que
  // un fallo de una no deje sin poner al día a la otra. Sin db/230 sus tablas no
  // existen y se calla: no es un fallo, es que falta aplicarla.
  try {
    const bd = require('./services/db');
    if (!bd.HAY_BD) return;
    const r = await require('./modules/Barcelona/recaudacion.service').recalcularReciente({});
    const cambios = (r.cambios || []).length, nuevos = (r.nuevos || []).length;
    if (cambios || nuevos) {
      console.log(`💶 [CRON Recaudación Barcelona] Deuda al día: ${nuevos} nuevo(s), ${cambios} cambio(s)`);
    }
  } catch (error) {
    if (error && (error.code === '42P01' || error.code === '42703')) return;
    console.error(`❌ [CRON Recaudación Barcelona] No se pudo poner la deuda al día: ${error.message}`);
  }
}, { timezone: 'Europe/Madrid' });

// Diagnóstico de plantillas de WhatsApp: nombre, IDIOMA y estado exactos tal como los
// tiene Meta. Es lo que resuelve el error #132001 ("Template name does not exist in the
// translation"), que casi siempre es un idioma distinto del que se pide (es vs es_ES).
app.get('/whatsapp/plantillas', async (req, res) => {
  try {
    const { listarPlantillas, estadoCuenta } = require('./services/whatsapp');
    // ?cuenta=1 → estado del número y de la empresa propietaria (límites de mensajes).
    if (req.query.cuenta) return res.json(await estadoCuenta());
    res.json(await listarPlantillas((req.query.nombre || '').toString().trim() || undefined));
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message });
  }
});

// TICKETERA: YA NO HAY CRON AQUÍ (25/09/2026). Los tickets entran por la ingesta
// (services/ingesta.js → tickets_formulario), cada 10 min y leyendo solo las
// filas nuevas. Este cron cada dos horas era el que los traía de verdad,
// porque la tarea de la ingesta estaba mal anidada y no corría nunca.

// Auditoría de flota: a las 5:00 (poco tráfico) procesa el día de AYER, ya cerrado.
// Es la tarea más cara que hay —una llamada a Mapon por coche, unos 20 segundos—
// y por eso va una sola vez al día.
//
// El cron solo pone la HORA: el trabajo lo hace la ingesta, que es quien lleva
// la cuenta de lo que corrió, cuánto tardó y si falló. Antes esto era un cron
// mudo, y si dejaba de funcionar nadie se enteraba hasta que alguien echaba en
// falta un día en la pantalla. Si a las 5 falla, el latido lo reintenta solo
// —con una hora de espera entre intentos, que para 144 llamadas a Mapon es la
// diferencia entre reintentar y machacar.
programar('0 5 * * *', async () => {
  console.log('⏰ [CRON Auditoría] lanzando la tarea de ingesta...');
  await require('./services/ingesta').ejecutar('auditoria_flota', { forzar: true });
}, { timezone: 'Europe/Madrid' });

// CITAS DEL TALLER (db/187): DOS DÍAS ANTES se avisa por WhatsApp a quien lleva
// el coche ese día según el planificador, con la plantilla de la cita. Empieza a
// las 10:00 y, si a alguno no le sale (sin teléfono, nadie en el turno, Meta
// dice que no), lo reintenta cada hora hasta las 20:00. Lo de mañana y lo de hoy
// NO lo manda solo: se avisa a mano desde Mantenimientos o el chat.
//
// Se apaga con CITAS_TALLER_AVISOS=off sin tocar código.
if (process.env.CITAS_TALLER_AVISOS !== 'off') {
  programar('0 10-20 * * *', async () => {
    try {
      const bd = require('./services/db');
      if (!bd.HAY_BD) return;
      const r = await require('./modules/Vehiculos/citas.service').avisarLasDeDentroDeDos();
      if (r.avisadas || r.fallos.length) {
        console.log(`🔧 [CRON Citas taller] ${r.fecha}: ${r.avisadas} avisada(s)` +
          (r.fallos.length ? ` · sin avisar ${r.fallos.length}: ${r.fallos.slice(0, 5).join(' · ')}` : ''));
      }
    } catch (error) {
      console.error(`❌ [CRON Citas taller] ${error.message}`);
    }
  }, { timezone: 'Europe/Madrid' });
}

// COMBUSTIBLE (db/212, 22/10/2026): cada repostaje con la tarjeta DNI & GO de
// Ballenoil llega como un correo a datos@telecab.es. Cada 10 minutos se lee ese
// buzón en SOLO LECTURA —es el de Camilo en Thunderbird: no se marca, mueve ni
// borra nada— y lo nuevo se guarda en `repostaje`. Cada pasada deja su fila en
// `repostaje_lectura`, también si no pudo entrar (y la pantalla lo dice en rojo).
//
// NO VA DENTRO DEL LATIDO DE LA INGESTA, a propósito: el latido es de minuto y va
// en serie, y un DonDominio colgado (15 s para conectar, 60 de socket) retrasaría
// los apuntes de BOLT de los que viven el mapa y En directo. Aquí lleva su propia
// bandera: una lectura lenta hace que la siguiente se salte sola (y lo dice en el
// log), y una que pasa de 8 minutos se da por muerta. Si el servidor rechaza la
// contraseña del buzón, el cron no la reintenta hasta que cambie en su ficha.
//
// En el minuto 4 de cada diez, para no coincidir con lo que salta en punto.
// `programar` no lo arranca con MODO_PRUEBAS=1, como a todo cron: en pruebas el
// buzón se lee con el botón «Leer el buzón ahora», y el log dice que es el real.
// Se apaga con COMBUSTIBLE_CORREO=off sin tocar código.
//
// DESPUÉS DEL BUZÓN, LA AUDITORÍA CON MAPON (db/213): los repostajes que ya
// tienen 45 minutos se miran en Mapon, en solo lectura (dónde estaba el coche y
// cuánto subió el aforador), y los que quedaron a medias se reintentan. Va
// detrás y aparte: un Mapon caído no toca la lectura del correo, y un buzón que
// no entra no impide auditar lo que ya está guardado. Se apaga sola con
// COMBUSTIBLE_AUDITORIA=off.
//
// LAS DOS BANDERAS SON INDEPENDIENTES (db/215, 23/10/2026). Los repostajes del
// Excel de Petroprix no llegan por correo: apagar el buzón (un problema de
// DonDominio) no puede dejarlos sin auditar ni esperando a BOLT para siempre.
// Con el correo apagado, el cron hace los repasos que no son del correo
// (combustible.repasar: BOLT pendiente, el bot) y la auditoría.
const COMBUSTIBLE_CORREO = process.env.COMBUSTIBLE_CORREO !== 'off';
const COMBUSTIBLE_AUDITORIA = process.env.COMBUSTIBLE_AUDITORIA !== 'off';
if (COMBUSTIBLE_CORREO || COMBUSTIBLE_AUDITORIA) {
  programar('4,14,24,34,44,54 * * * *', async () => {
    const bd = require('./services/db');
    if (!bd.HAY_BD) return;
    const combustible = require('./modules/Combustible/combustible.service');
    try {
      if (COMBUSTIBLE_CORREO) await combustible.leerBuzon({ origen: 'cron' });
      else await combustible.repasar();
    } catch (error) {
      // leerBuzon y repasar no lanzan; esto es por si revienta antes de entrar.
      console.error(`❌ [CRON Combustible] ${error.stack || error.message}`);
    }
    if (!COMBUSTIBLE_AUDITORIA) return;
    try {
      await combustible.auditarPendientes({ origen: 'cron' });
    } catch (error) {
      // auditarPendientes tampoco lanza.
      console.error(`❌ [CRON Combustible · auditoría] ${error.stack || error.message}`);
    }
    // Las cargas raras (ítem 13, db/316): con la auditoría ya hecha, se juzgan y se avisa a Ignacio. No lanza.
    const r = await require('./modules/Combustible/combustible.raras').juzgarPendientes();
    if (r && (r.avisadas || r.anuladas)) console.log(`⛽ [CRON Combustible · raras] ${JSON.stringify(r)}`);
  }, { timezone: 'Europe/Madrid' });
}

// SANCIONES DE VELOCIDAD: cada 15 min (con desfase) busca excesos en Mapon, resuelve el
// conductor y registra/avisa. APAGADO por defecto: se activa con SANCIONES_CRON=on cuando
// esté verificado (y SANCIONES_MODO=live para que envíe de verdad; si no, solo simula).
if (process.env.SANCIONES_CRON === 'on') {
  programar('3,18,33,48 * * * *', async () => {
    try {
      const sanciones = require('./modules/Operaciones/sanciones.service');
      const r = await sanciones.procesar();
      if (r && r.nuevas) console.log(`🚦 [CRON Velocidad] ${JSON.stringify({ modo: r.modo, nuevas: r.nuevas, avisos: r.avisos, sinConductor: r.sinConductor, dudosas: r.dudosas, errores: r.errores })}`);
    } catch (error) {
      console.error(`❌ [CRON Sanciones] ${error.stack || error.message}`);
    }
  });
  console.log('🚦 [Sanciones] Cron de velocidad ACTIVADO (cada 15 min)');
}

// ALERTAS DE CONTROL: cada 5 minutos DENTRO de las franjas de vigilancia
// (08:00-13:00 y 20:00-01:00, más el margen de cortesía). Fuera de ellas el
// propio módulo no hace nada, pero no se programa a todas horas para no
// preguntar 288 veces al día lo que solo importa en diez.
//
// Nace en modo PRUEBAS (registra las alertas y no manda nada) y sin
// destinatarios: hasta que no se elija a alguien en /alertas, no sale un solo
// WhatsApp por mucho que alguien rechace.
programar('*/5 8-13,20-23,0-1 * * *', async () => {
  try {
    const r = await require('./modules/Control/alertas.service').revisar({});
    if (r && r.nuevas) {
      console.log(`🔔 [CRON Alertas] franja ${r.franja} · ${r.pasan} por encima del umbral · ` +
        `${r.nuevas} nueva(s) · ${r.enviadas} envío(s)${r.modo !== 'live' ? ' (PRUEBAS)' : ''}` +
        `${r.cortadas ? ` · ${r.cortadas} cortadas por el tope` : ''}`);
    }
  } catch (error) {
    console.error(`❌ [CRON Alertas] ${error.stack || error.message}`);
  }
}, { timezone: 'Europe/Madrid' });

// ============================================================
// MAPA EN VIVO — la posicion de la flota, cada 30 segundos (PILOTO)
// ============================================================
// SEIS CAMPOS, no cinco: el primero son los segundos. Es la tarea mas rapida
// del sistema, y va aparte del motor de Flota viva a proposito — ese corre cada
// 5 minutos porque eso es lo que vale para medir horas y km, y arrastrarlo
// entero cada 30 segundos seria diez veces el trabajo para el mismo resultado.
// Esta hace UNA llamada a Mapon y UNA escritura.
//
// POR QUE 30 Y NO 5 SEGUNDOS: mas rapido no da mas verdad. Medido el 21/09/2026
// pidiendo dos veces con un minuto de diferencia, el equipo del coche renueva
// cada ~67 s de media. Preguntar cada 5 s serian 17.280 llamadas al dia para
// recibir lo mismo.
//
// APAGADO POR DEFECTO. Se enciende con MAPA_CRON=on, igual que las sanciones:
// es un piloto, y lo primero que hay que poder hacer con un piloto es pararlo
// sin desplegar nada.
//
// EL TRY/CATCH NO ES DECORATIVO: node-cron captura el rechazo de la promesa y
// lo emite como 'task-failed' sobre un EventEmitter que nadie escucha, asi que
// sin esto un fallo desaparece sin dejar una sola linea en el log.
if (process.env.MAPA_CRON === 'on') {
  programar('*/30 * * * * *', async () => {
    try {
      const bd = require('./services/db');
      if (!bd.HAY_BD) return;
      const r = await require('./services/flotaViva/posiciones').refrescar();
      // Que se salte una vuelta no es un error: es el anti-solape haciendo su
      // trabajo cuando Mapon ha tardado mas de 30 s en contestar.
      if (r.saltado) return;
      require('./modules/Mapa/mapa.service').olvidar();

      // Y EL AVISO, EN LA MISMA VUELTA. Aqui es donde "al momento" significa
      // algo: en cuanto un coche lleva tres minutos rodando sin nadie
      // conectado, suena. Que no se repita lo garantiza el indice unico de
      // db/145, no este bucle.
      const alertas = require('./modules/Control/alertas.service');
      await alertas.avisarSueltos({ sedes: ['madrid'] });
      // Y quien dejó al pasajero fuera de la M-30 y no vuelve (29/09/2026). Va
      // en su propio try: si falla, el aviso del coche suelto ya ha salido y la
      // vuelta siguiente lo vuelve a intentar. Detrás de `avisarSueltos` a
      // propósito: la foto del mapa que acaba de hacer le vale.
      try {
        await alertas.avisarNoVuelven({ sedes: ['madrid'] });
      } catch (error) {
        console.error(`❌ [CRON Mapa · no vuelve] ${error.stack || error.message}`);
      }
    } catch (error) {
      console.error(`❌ [CRON Mapa] ${error.stack || error.message}`);
    }
  }, { timezone: 'Europe/Madrid' });
  console.log('🗺️  [Mapa] Posiciones cada 30 s ACTIVADO');
} else {
  console.log('⏸️  [Mapa] Sin MAPA_CRON=on: el mapa enseñara la ultima posicion guardada');
}

// ============================================================
// INICIAR SERVIDOR
// ============================================================
const servidor = app.listen(port, () => {
  console.log(`🚀 Servidor escuchando en puerto ${port}`);
  console.log(`   Dashboard: http://localhost:${port}/dashboard`);
  console.log(`   Bot puertas: POST /`);
  console.log(`   Horas: GET /horas/procesar`);
  console.log(`   Resumen: POST /resumen/todo`);
  console.log(`   Cron: Cada hora (minuto 0)`);
  // Siembra el primer superadmin si SUPERADMIN_EMAIL está definido y aún no existe.
  sesion.sembrarSuperadmin();

  // Comprobaciones de arranque. Las dos existían con un comentario que decía
  // "se llama al arrancar" y NADIE las llamaba: un mapa desalineado no daba la
  // cara hasta que alguien abría la pantalla concreta que lo usaba.
  const bd = require('./services/db');
  if (bd.HAY_BD) {
    // ¿Sigue cuadrando el mapa de vigencias con las tablas reales?
    require('./services/repo/vigencia').comprobarMapa().catch(e =>
      console.error('⚠️  [VIGENCIA] No se pudo comprobar: ' + e.message));
    // (Aquí se comprobaba que el constructor de filas de la agenda cubriera
    //  todas las columnas de la hoja. Ese constructor murió con el motor viejo
    //  el 15/09/2026: ya no hay filas de hoja que construir.)
  }
});
// UNA SUBIDA LENTA NO SE CORTA A LOS 5 MINUTOS (16/11/2026). Node corta con un
// 408 la petición cuyo cuerpo no ha llegado entero en `requestTimeout` (300 s de
// serie): un vídeo de 90 MB desde un 4G flojo (1-2 Mbit/s) tarda 6-12 minutos.
// Las cabeceras siguen teniendo 60 s (headersTimeout). Ver docs/nucleo/Adjuntos.md.
servidor.requestTimeout = 15 * 60 * 1000;