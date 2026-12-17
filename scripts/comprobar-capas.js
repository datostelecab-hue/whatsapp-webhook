// ============================================================
// COMPROBADOR DE CAPAS — que el dibujo de la arquitectura sea verdad
// ============================================================
//   node scripts/comprobar-capas.js            los incumplimientos
//   node scripts/comprobar-capas.js --todo     además, la foto completa
//   node scripts/comprobar-capas.js --medir    solo los números, sin juzgar
//
// El orden es:
//
//   Petición HTTP → Controlador → Servicio → Repositorio → Base de datos
//
// Y la regla que de verdad importa: EL CONTROLADOR NO DECIDE NADA. Traduce
// HTTP a una llamada y la respuesta a HTTP. Si un controlador sabe que una
// baja cierra la asignación y además avisa por WhatsApp, esa regla vive en el
// sitio donde nadie la va a encontrar: en una ruta.
//
// Un dibujo en un documento no lo cumple nadie a los tres meses. Esto lo
// comprueba, y por eso están aquí las reglas y no en un PDF.
//
// LO QUE SE MIRA, Y POR QUÉ ESTAS COSAS Y NO OTRAS:
//
//   · SQL en el controlador          saltarse dos capas de golpe
//   · el pool de la base importado   lo mismo, por la puerta de atrás
//   · manejadores largos             donde se esconde la lógica de negocio
//   · un repositorio llamando a un servicio   la flecha al revés
//   · una herramienta de la IA (modules/*/herramientas/*.js) que no entra
//     por un .service: SQL, el pool, un repositorio, un controlador o una API
//     de fuera (14/12/2026, ver «Revisar una herramienta» abajo)
//
// No pretende ser un analizador de verdad: no hay árbol sintáctico, se leen
// los ficheros con expresiones regulares después de quitar comentarios y
// cadenas. Se equivoca por defecto hacia NO acusar.

const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const args = process.argv.slice(2);
const TODO = args.includes('--todo');
const SOLO_MEDIR = args.includes('--medir');

// Un manejador más largo que esto casi siempre lleva dentro una decisión. No es
// una ley: es el punto a partir del cual merece la pena mirarlo.
const LINEAS_MANEJADOR = 25;
// Llamar a dos módulos de dominio en una ruta es normal (leer dos cosas para
// pintar una pantalla). A partir de tres, eso es orquestar, y orquestar es
// lógica de negocio.
const MODULOS_POR_MANEJADOR = 3;

// ── Leer el código sin comentarios ni cadenas ──────────────────────────────
// Sin esto, cualquier SELECT dentro de un comentario explicativo —y aquí hay
// muchos— saldría como una infracción. Se sustituyen por espacios en vez de
// borrarlos para que los números de línea no se muevan.
function desnudar(src) {
  let fuera = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (c === '/' && d === '/') { while (i < n && src[i] !== '\n') { fuera += ' '; i++; } continue; }
    if (c === '/' && d === '*') {
      fuera += '  '; i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { fuera += src[i] === '\n' ? '\n' : ' '; i++; }
      fuera += '  '; i += 2; continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const cierre = c;
      fuera += c; i++;
      while (i < n) {
        if (src[i] === '\\') { fuera += '  '; i += 2; continue; }
        if (src[i] === cierre) break;
        fuera += src[i] === '\n' ? '\n' : ' ';
        i++;
      }
      fuera += cierre; i++; continue;
    }
    fuera += c; i++;
  }
  return fuera;
}

/**
 * Solo sin comentarios: las cadenas se quedan enteras.
 *
 * Hace falta porque `desnudar` vacía también el contenido de las cadenas, y la
 * ruta de un `require` ES una cadena. Sustituye carácter a carácter, así que
 * las posiciones siguen valiendo para el fichero original.
 */
function sinComentarios(src) {
  let fuera = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (c === '/' && d === '/') { while (i < n && src[i] !== '\n') { fuera += ' '; i++; } continue; }
    if (c === '/' && d === '*') {
      fuera += '  '; i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { fuera += src[i] === '\n' ? '\n' : ' '; i++; }
      fuera += '  '; i += 2; continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const cierre = c;
      fuera += c; i++;
      while (i < n) {
        if (src[i] === '\\') { fuera += src[i] + (src[i + 1] || ''); i += 2; continue; }
        if (src[i] === cierre) break;
        fuera += src[i]; i++;
      }
      fuera += cierre; i++; continue;
    }
    fuera += c; i++;
  }
  return fuera;
}

/** El texto de las cadenas, aparte: ahí es donde vive el SQL de verdad. */
function cadenasDe(src) {
  const trozos = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (c === '/' && d === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && d === '*') { i += 2; while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i++; i += 2; continue; }
    if (c === '"' || c === "'" || c === '`') {
      const cierre = c; i++;
      let t = '';
      while (i < n) {
        if (src[i] === '\\') { t += src[i + 1] || ''; i += 2; continue; }
        if (src[i] === cierre) break;
        t += src[i]; i++;
      }
      trozos.push(t); i++; continue;
    }
    i++;
  }
  return trozos;
}

// Cuenta lineas de verdad: en un fichero con CRLF, partir solo por el salto
// de linea deja un retorno de carro suelto en cada una.
const nLineas = t => t.split(/\r?\n/).length;

const ES_SQL = /\b(SELECT\s+[\s\S]*\bFROM\b|INSERT\s+INTO\b|UPDATE\s+\w+\s+SET\b|DELETE\s+FROM\b)/i;

/**
 * A qué módulo pertenece un fichero, si es que pertenece a alguno.
 * 'modules/Vehiculos/vehiculos.repo' → 'Vehiculos'.
 */
const moduloDe = rel => { const m = /^modules\/([^/]+)\//.exec(rel || ''); return m ? m[1] : null; };

/**
 * LA REGLA QUE HACE QUE MODULARIZAR SIRVA DE ALGO: desde fuera de un módulo se
 * entra por su SERVICIO, nunca por su repositorio.
 *
 * Si el planificador lee directamente `vehiculos.repo`, entonces Vehículos ya
 * no puede cambiar por dentro sin romper al planificador — y poder cambiar por
 * dentro era justo lo que se iba a ganar agrupándolo. Una carpeta sin esta
 * regla es una carpeta, no un módulo.
 */
function invadeOtroModulo(ficheroPropio, rel) {
  const suyo = moduloDe(rel);
  if (!suyo || !/\.repo$/.test(rel)) return false;
  return moduloDe(ficheroPropio) !== suyo;
}

/**
 * ¿Es este fichero un REEXPORTADOR? O sea, todo su cuerpo es
 * `module.exports = require('…')` y nada más.
 *
 * Son los puentes que deja la Fase 2 en la ruta vieja cuando un módulo se muda,
 * para que una referencia que se haya escapado siga funcionando en vez de dar
 * un 500. Que un reexportador apunte al repositorio de un módulo NO es saltarse
 * la regla: es exactamente su trabajo, porque tiene que seguir ofreciendo la
 * misma puerta que ofrecía el fichero al que sustituye.
 *
 * No se callan: se listan aparte, porque son deuda con fecha de caducidad.
 */
function esReexportador(desnudo) {
  const cuerpo = desnudo.replace(/\s+/g, ' ').trim();
  return /^module\.exports\s*=\s*require\(\s*['"][^'"]+['"]\s*\)\s*;?$/.test(cuerpo);
}

// ── LA LISTA QUE HAY QUE DISCUTIR ──────────────────────────────────────────
// `services/` guarda hoy dos cosas que no se parecen en nada:
//
//   · ADAPTADORES: hablan con el mundo de fuera (WhatsApp, Drive, Sheets,
//     Mapon, BOLT, el correo) o son herramienta pura (cifrar, dar formato a un
//     Excel). NO saben nada del negocio. Cualquier capa puede usarlos, igual
//     que cualquiera puede usar `path` o `fs`: son el suelo, no una capa.
//
//   · SERVICIOS DE DOMINIO: saben qué es un turno, una libranza o una jornada.
//     Esos SÍ son una capa, y un repositorio no puede llamarlos: sería la capa
//     de datos dependiendo de las reglas, y entonces no se puede probar ni leer
//     una sin arrastrar la otra.
//
// La lista va escrita a mano y no adivinada: adivinar por el nombre acabaría
// tarde o temprano colando un servicio de dominio como adaptador, que es justo
// el error que esto tiene que cazar. Añadir uno aquí es una decisión, y como
// tal se ve en el commit.
const ADAPTADORES = new Set([
  'services/whatsapp',      // Cloud API de Meta
  'services/drive',         // Google Drive
  'services/sheets',        // Google Sheets
  'services/correo',        // IMAP/SMTP
  'services/mapon',         // telemetría
  'services/bolt',          // API de BOLT
  'services/cripto',        // cifrar/descifrar
  'services/geocoding',     // direcciones → coordenadas
  'services/excelEstilo',   // estilo común de los .xlsx
  'services/limiteIntentos',
  'services/configApp',
  'services/modoPruebas',
]);

// EL NÚCLEO: constantes y funciones puras (services/nucleo.js). Ni base, ni
// red, ni reglas. Lo puede usar cualquier capa por la misma razón que los
// adaptadores —es el suelo—, pero se distingue de ellos a propósito: un
// adaptador habla con el mundo de fuera y puede fallar; el núcleo no hace nada.
const NUCLEO = new Set(['services/nucleo']);

// Los pools de conexión: services/db y el propio de flota viva.
const esBase = rel => rel === 'services/db' || /\/db$/.test(rel);

// TRANSVERSALES: quién eres y qué puedes. Los usa todo el mundo y no son
// dominio, así que no cuentan al medir si un manejador está orquestando. Sin
// esto, `actor.idDe(req)` —que aparece en casi toda escritura— haría que
// cualquier ruta de dos pasos pareciera que orquesta tres módulos.
const TRANSVERSALES = new Set(['services/repo/actor', 'services/sesion', 'services/permisos']);

// EL NÚCLEO DE LA INGESTA (`services/flotaViva/`). Nació fuera del reparto de
// capas —en otra rama, con su propia variable de conexión— y por vivir en
// `services/` todo él contaba como "servicio de dominio". No lo es: de sus
// siete ficheros, dos son SQL puro sobre las tablas `fv_*` y dos no tocan la
// base siquiera.
//
// Esto importaba de verdad: `inicio` (entonces `repo/inicio`) y `reporteHoras.repo` salían acusados
// de llamar hacia arriba por pedirle los km a `flotaViva/rutas`, que es un
// repositorio con 16 consultas dentro. La acusación era del etiquetado, no del
// código.
//
// Va escrito fichero a fichero y no por carpeta, por la misma razón que la
// lista de arriba: una regla por carpeta colaría cualquier cosa que alguien
// deje ahí mañana.
const CAPA_DECLARADA = new Map([
  ['services/flotaViva/rutas',   'repositorio'],   // 16 consultas sobre fv_ruta / fv_tramo
  ['services/flotaViva/franjas', 'repositorio'],   // 12 consultas sobre fv_tramo
  ['services/flotaViva/fuentes', 'adaptador'],     // habla con BOLT y con Mapon
  ['services/flotaViva/formato', 'nucleo'],        // 19 líneas de formato, sin base ni red
  // De quién es cada hora (06/10/2026): una regla PURA (`repartir`) y las tres
  // lecturas que necesita (fv_tramo, las cuentas y f_cobertura). No llama a
  // ningún servicio y la usan repositorios —Bitácora, Reporte de horas— igual
  // que usan `rutas`: si fuera "servicio", ellos saldrían llamando hacia arriba.
  ['services/flotaViva/repartoTurnos', 'repositorio'],
  // Los km de fuera de BOLT con el fichaje (12/11/2026): una sola consulta
  // sobre fv_odometro / fv_ruta / fv_tramo / fichaje_turno, como `rutas`, y la
  // usa el reporte de horas, que es un repositorio.
  ['services/flotaViva/kmFichaje', 'repositorio'],
  // Mismo caso que `rutas`, y por el mismo motivo: ingiere de Mapon y guarda
  // en su tabla (`mapon_zona_alerta`). Es un repositorio con un adaptador
  // delante, no un servicio de dominio — no decide nada, solo trae y lee.
  ['services/zonasMapon',        'repositorio'],   // 2 consultas sobre mapon_zona_alerta
  // Las reglas del chat de WhatsApp (db/185, 07/10/2026): puras, sin base ni
  // red —qué es cada mensaje, la ventana de 24 h, la pausa del bot—. Las usan el
  // repositorio del chat, el webhook y el envío: es suelo, no un servicio que
  // decida, igual que `formato`.
  ['services/whatsappChat',      'nucleo'],
  // Leer un importe en euros tal como se teclea («620,54 €», «1.620,54») (17/12/2026):
  // una función pura, sin base ni red ni reglas de negocio. La usan repositorios
  // (Recaudación, Inventario, Taller) y servicios (Descuentos, Remesas): es suelo.
  ['services/importe',           'nucleo'],
]);

/** Los require() de un fichero, ya clasificados por capa. */
function importes(desnudo, desde) {
  const out = [];
  for (const m of desnudo.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    const spec = m[1];
    if (!spec.startsWith('.')) { out.push({ spec, capa: 'externo' }); continue; }
    const abs = path.resolve(path.dirname(desde), spec);
    const rel = path.relative(RAIZ, abs).replace(/\\/g, '/').replace(/\.js$/, '');
    let capa = 'otro';
    if (CAPA_DECLARADA.has(rel)) capa = CAPA_DECLARADA.get(rel);
    else if (esBase(rel)) capa = 'base';
    else if (NUCLEO.has(rel)) capa = 'nucleo';
    else if (ADAPTADORES.has(rel)) capa = 'adaptador';
    else if (rel.startsWith('services/repo/')) capa = 'repositorio';
    else if (rel.startsWith('services/')) capa = 'servicio';
    else if (rel.startsWith('routes/')) capa = 'controlador';
    // Dentro de modules/ la capa la dice el sufijo del fichero. Las mismas
    // reglas valen ahi: mudarse de carpeta no exime de nada.
    else if (/^modules\/[^/]+\/.*\.repo$/.test(rel)) capa = 'repositorio';
    else if (/^modules\/[^/]+\/.*\.service$/.test(rel)) capa = 'servicio';
    else if (/^modules\/[^/]+\/.*\.controller$/.test(rel)) capa = 'controlador';
    out.push({ spec, rel, capa });
  }
  return out;
}

/**
 * Los manejadores de un router, con su tamaño.
 *
 * Se localiza `router.verbo(` y se avanza contando paréntesis y llaves hasta
 * cerrar. No es un analizador sintáctico, pero sobre código que ya compila
 * (comprobar-modulos.js lo garantiza) cuenta bien.
 */
function manejadores(desnudo, conCadenas) {
  const out = [];
  const re = /\brouter\s*\.\s*(get|post|put|patch|delete|all|use)\s*\(/g;
  let m;
  while ((m = re.exec(desnudo))) {
    let i = m.index + m[0].length;
    let prof = 1;
    while (i < desnudo.length && prof > 0) {
      const c = desnudo[i];
      if (c === '(' || c === '{' || c === '[') prof++;
      else if (c === ')' || c === '}' || c === ']') prof--;
      i++;
    }
    const cuerpo = desnudo.slice(m.index, i);
    const linea = desnudo.slice(0, m.index).split('\n').length;
    // Las líneas que cuentan son las que hacen algo: ni vacías ni cerrar llaves.
    const utiles = cuerpo.split('\n').filter(l => l.trim() && !/^[\s})\];,]*$/.test(l.trim())).length;
    // La ruta se saca del texto CON cadenas: en `desnudo` está vaciada. Las
    // posiciones coinciden porque desnudar() sustituye carácter a carácter.
    const ruta = (conCadenas.slice(m.index, i).match(/^[^,]*?['"]([^'"]*)['"]/) || [])[1] || '?';
    out.push({ verbo: m[1], ruta, linea, lineas: utiles, cuerpo, cuerpoCadenas: conCadenas.slice(m.index, i) });
    re.lastIndex = i;
  }
  return out;
}

// ── Revisar un controlador ─────────────────────────────────────────────────
function revisarControlador(fichero) {
  const abs = path.join(RAIZ, fichero);
  const src = fs.readFileSync(abs, 'utf8');
  const desnudo = desnudar(src);
  const conCadenas = sinComentarios(src);
  const imps = importes(conCadenas, abs);
  const faltas = [], avisos = [];
  if (esReexportador(desnudo)) {
    return { fichero, capa: 'controlador', puente: true, faltas, avisos,
      manejadores: 0, lineas: nLineas(src), dominio: [],
      apuntaA: (imps[0] || {}).rel };
  }

  for (const rel of new Set(imps.filter(i => i.capa === 'base').map(i => i.rel))) {
    faltas.push({ que: 'importa el pool de la base', detalle: rel });
  }
  for (const s of cadenasDe(src)) {
    if (ES_SQL.test(s)) { faltas.push({ que: 'lleva SQL dentro', detalle: s.replace(/\s+/g, ' ').trim().slice(0, 70) + '…' }); break; }
  }
  for (const rel of new Set(imps.filter(i => invadeOtroModulo(fichero, i.rel)).map(i => i.rel))) {
    faltas.push({ que: 'entra al repositorio de OTRO modulo (se entra por su servicio)', detalle: rel });
  }

  // EL TRINQUETE. La cadena es Controlador → Servicio → Repositorio, así que un
  // controlador no debería hablar con un repositorio. Hoy lo hacen casi todos
  // los de routes/, y convertir eso en cuarenta infracciones no ayudaría a
  // nadie: se volvería ruido y en dos semanas nadie miraría la salida.
  //
  // Así que la regla aprieta solo hacia adelante: para lo que ya vive en
  // modules/ —donde la arquitectura nueva ya está decidida— es una FALTA; para
  // lo de routes/ es un aviso, y se irá cerrando según se mude cada módulo.
  //
  // `repo/actor` no cuenta: es transversal (quién eres), no datos de nadie.
  const repos = [...new Set(imps.filter(i => i.capa === 'repositorio' && !TRANSVERSALES.has(i.rel)).map(i => i.rel))];
  for (const rel of repos) {
    const aviso = { que: 'habla directamente con un repositorio (debería ir por el servicio)',
      detalle: rel, capaSaltada: true };
    if (fichero.startsWith('modules/')) faltas.push(aviso); else avisos.push(aviso);
  }

  // Nombres de los módulos de dominio que importa, para contarlos por manejador.
  const dominio = imps.filter(i => i.capa === 'repositorio' || i.capa === 'servicio').map(i => i.rel);
  const alias = new Map();
  for (const m of conCadenas.matchAll(/(?:const|let|var)\s+(?:\{([^}]*)\}|(\w+))\s*=\s*require\(\s*['"]([^'"]+)['"]/g)) {
    const spec = m[3];
    if (!spec.startsWith('.')) continue;
    const rel = path.relative(RAIZ, path.resolve(path.dirname(abs), spec)).replace(/\\/g, '/').replace(/\.js$/, '');
    if (!rel.startsWith('services/')) continue;
    if (m[2]) alias.set(m[2], rel);
    else for (const n of (m[1] || '').split(',')) { const k = n.split(':').pop().trim(); if (k) alias.set(k, rel); }
  }

  const manes = manejadores(desnudo, conCadenas);
  for (const h of manes) {
    if (h.lineas > LINEAS_MANEJADOR) {
      avisos.push({ que: `manejador de ${h.lineas} líneas`, detalle: `${h.verbo.toUpperCase()} ${h.ruta} (línea ${h.linea})` });
    }
    const usados = new Set();
    for (const [nombre, rel] of alias) {
      if (new RegExp(`\\b${nombre}\\s*\\.`).test(h.cuerpo)) usados.add(rel);
    }
    const cuerpoCadenas = conCadenas.slice(desnudo.indexOf(h.cuerpo) >= 0 ? desnudo.indexOf(h.cuerpo) : 0, 0) || h.cuerpoCadenas || '';
    for (const mm of (h.cuerpoCadenas || '').matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      if (mm[1].startsWith('.')) usados.add(path.relative(RAIZ, path.resolve(path.dirname(abs), mm[1])).replace(/\\/g, '/').replace(/\.js$/, ''));
    }
    for (const t of TRANSVERSALES) usados.delete(t);
    if (usados.size >= MODULOS_POR_MANEJADOR) {
      avisos.push({ que: `orquesta ${usados.size} módulos`, detalle: `${h.verbo.toUpperCase()} ${h.ruta} → ${[...usados].map(x => x.split('/').pop()).join(', ')}` });
    }
  }

  return { fichero, capa: 'controlador', faltas, avisos, manejadores: manes.length,
    lineas: nLineas(src), dominio: [...new Set(dominio)] };
}

// ── Revisar un repositorio ─────────────────────────────────────────────────
function revisarRepositorio(fichero) {
  const abs = path.join(RAIZ, fichero);
  const src = fs.readFileSync(abs, 'utf8');
  const imps = importes(sinComentarios(src), abs);
  const faltas = [];
  if (esReexportador(desnudar(src))) {
    return { fichero, capa: 'repositorio', puente: true, faltas, avisos: [],
      lineas: nLineas(src), apuntaA: (imps[0] || {}).rel };
  }
  // La flecha va hacia abajo. Un repositorio que llama a un servicio de dominio
  // deja de ser la capa de datos: ya no se puede leer ni probar una sin la otra.
  // Los adaptadores no cuentan: son el suelo, no una capa de encima.
  for (const rel of new Set(imps.filter(i => i.capa === 'servicio').map(i => i.rel))) {
    faltas.push({ que: 'llama hacia ARRIBA, a un servicio de dominio', detalle: rel });
  }
  for (const rel of new Set(imps.filter(i => i.capa === 'controlador').map(i => i.rel))) {
    faltas.push({ que: 'llama a un controlador', detalle: rel });
  }
  for (const rel of new Set(imps.filter(i => invadeOtroModulo(fichero, i.rel)).map(i => i.rel))) {
    faltas.push({ que: 'entra al repositorio de OTRO modulo (se entra por su servicio)', detalle: rel });
  }
  return { fichero, capa: 'repositorio', faltas, avisos: [], lineas: nLineas(src) };
}

// ── Revisar una herramienta de la IA ───────────────────────────────────────
// Las herramientas del servidor MCP (modules/IA/herramientas/, db/327) son la
// IA leyendo el ERP con el usuario de una persona. Son capa de SERVICIO, pero
// con una regla más dura que la de cualquier servicio, porque lo que hace una
// herramienta lo decide un modelo y no una pantalla:
//   · ni SQL ni el pool: si leyera la base por su cuenta, se saltaría lo que
//     cada módulo esconde o filtra al leer (los partes de baja, por ejemplo);
//   · ni NINGÚN repositorio, tampoco el de su propio módulo: se entra por el
//     .service del módulo dueño del dato, que es donde viven esos filtros;
//   · ni un controlador (lo que el controlador decide sobre la respuesta, como
//     esconder papeles según la llave, hay que bajarlo a un servicio);
//   · ni nada que hable con fuera: BOLT, Mapon, Google, WhatsApp, el correo,
//     las puertas, el motor… En la etapa 1 la IA SOLO lee lo que ya está en la
//     base; una orden a un coche no la para la guarda de solo lectura.
// Los ficheros de la carpeta, uno a uno (sin subcarpetas): apoyo.js e index.js
// también, que son de la misma capa.
const HABLAN_FUERA = new Set([
  'services/whatsapp', 'services/drive', 'services/sheets', 'services/correo', 'services/mapon',
  'services/bolt', 'services/geocoding', 'services/mensatek', 'services/almacen',
  'services/notificacionesPush', 'services/videosWhatsapp', 'services/dkim',
  'services/ingesta',            // la única puerta a BOLT y Mapon
  'services/puertasBot', 'services/puertasOficina',
  'services/flotaViva/fuentes',
  'modules/BloqueoMotor/bloqueoMotor.service',
  'modules/Combustible/combustible.auditoria',
  'modules/Operaciones/mapon.diagnostico',
]);
// LA ETAPA 2 (db/328, 15/12/2026): la IA PREPARA cambios y la persona los
// confirma. Dos pantallas mandan una orden fuera —abrir o cerrar un coche, y
// soltar su motor— y su familia (flota_cambios.js) tiene que llamar a la MISMA
// puerta que la pantalla, con todas sus reglas (quién, la sede, la fila de
// órdenes por coche, MODO_PRUEBAS). Solo esas dos y solo en esa familia: las
// llama su `ejecutar`, que corre cuando la persona lo ha confirmado; su
// `preparar` usa las funciones de esas puertas que solo leen la base.
const ORDENES_CONFIRMADAS = new Map([
  ['modules/IA/herramientas/flota_cambios.js', new Set(['services/puertasOficina', 'modules/BloqueoMotor/bloqueoMotor.service'])],
]);
const PAQUETES_DE_FUERA = new Set(['pg', 'http', 'https', 'http2', 'net', 'tls', 'dgram', 'child_process',
  'axios', 'node-fetch', 'undici', 'ws', 'nodemailer', 'imapflow', 'googleapis', 'web-push', '@aws-sdk/client-s3']);

function revisarHerramienta(fichero) {
  const abs = path.join(RAIZ, fichero);
  const src = fs.readFileSync(abs, 'utf8');
  const desnudo = desnudar(src);
  const imps = importes(sinComentarios(src), abs);
  const faltas = [];
  for (const s of cadenasDe(src)) {
    if (ES_SQL.test(s)) { faltas.push({ que: 'lleva SQL dentro', detalle: s.replace(/\s+/g, ' ').trim().slice(0, 70) + '…' }); break; }
  }
  const una = (que, lista) => { for (const d of new Set(lista)) faltas.push({ que, detalle: d }); };
  una('importa el pool de la base', imps.filter(i => i.capa === 'base').map(i => i.rel));
  una('entra en un repositorio (una herramienta solo entra por el .service del módulo)',
    imps.filter(i => i.capa === 'repositorio').map(i => i.rel));
  una('llama a un controlador (lo que decide sobre la respuesta, a un servicio)',
    imps.filter(i => i.capa === 'controlador').map(i => i.rel));
  una('habla con fuera (en la etapa 1 la IA solo lee lo que ya está en la base)', [
    // Y por el nombre, lo que no es un servicio (un .service con «Bolt» en el
    // nombre puede leer de la base lo que la ingesta ya trajo; eso vale).
    ...imps.filter(i => i.rel && !(ORDENES_CONFIRMADAS.get(fichero) || new Set()).has(i.rel)
      && (HABLAN_FUERA.has(i.rel)
      || (['otro', 'adaptador'].includes(i.capa) && /mapon|bolt/i.test(i.rel)))).map(i => i.rel),
    ...imps.filter(i => i.capa === 'externo' && PAQUETES_DE_FUERA.has(i.spec.replace(/^node:/, ''))).map(i => i.spec),
    ...(/\bfetch\s*\(/.test(desnudo) ? ['fetch()'] : []),
  ]);
  return { fichero, capa: 'herramienta', faltas, avisos: [], lineas: nLineas(src) };
}

// ── Arranque ───────────────────────────────────────────────────────────────
// Se miran los dos sitios A LA VEZ: `routes/` y `services/repo/` (la casa
// vieja) y `modules/*/` (la nueva). Durante la Fase 2 conviven, y un modulo ya
// mudado que se escape del comprobador seria justo la forma de perder lo
// ganado en la Fase 1 sin enterarse.
const dir = p => { try { return fs.readdirSync(path.join(RAIZ, p)); } catch (e) { return []; } };

const rutas = dir('routes').filter(f => f.endsWith('.js')).sort().map(f => 'routes/' + f);
const repos = dir('services/repo').filter(f => f.endsWith('.js')).sort().map(f => 'services/repo/' + f);

const herramientas = [];
for (const m of dir('modules')) {
  for (const f of dir('modules/' + m).sort()) {
    if (f.endsWith('.controller.js')) rutas.push(`modules/${m}/${f}`);
    else if (f.endsWith('.repo.js')) repos.push(`modules/${m}/${f}`);
  }
  for (const f of dir(`modules/${m}/herramientas`).filter(x => x.endsWith('.js')).sort()) {
    herramientas.push(`modules/${m}/herramientas/${f}`);
  }
}

const infC = rutas.map(revisarControlador);
const infR = repos.map(revisarRepositorio);
const infH = herramientas.map(revisarHerramienta);
const todos = [...infC, ...infR, ...infH];

const nFaltas = todos.reduce((a, x) => a + x.faltas.length, 0);
const nAvisos = todos.reduce((a, x) => a + x.avisos.length, 0);

if (!SOLO_MEDIR) {
  console.log('\n═══ INCUMPLIMIENTOS (hay que arreglarlos) ═══');
  let hubo = false;
  for (const x of todos) {
    if (!x.faltas.length) continue;
    hubo = true;
    console.log(`\n  ${x.fichero}`);
    x.faltas.forEach(f => console.log(`      x ${f.que}: ${f.detalle}`));
  }
  if (!hubo) console.log('  ninguno');

  // Los dos tipos de aviso NO son lo mismo, y mezclarlos ahoga al pequeño.
  // Saltarse la capa de servicio lo hacen casi todos los controladores viejos:
  // es UNA deuda conocida que se cierra sola al mudar cada módulo, y listarla
  // cuarenta veces tapa lo otro. Así que se resume. La lógica escondida en un
  // manejador hay que mirarla una a una, y esa sí se detalla.
  const saltanCapa = infC.filter(x => x.avisos.some(a => a.capaSaltada));
  if (saltanCapa.length) {
    console.log('\n═══ SE SALTAN LA CAPA DE SERVICIO (deuda de la Fase 2) ═══');
    console.log(`  ${saltanCapa.length} controlador(es) de routes/ hablan directamente con un repositorio.`);
    console.log('  Se cierra al mudar cada módulo; dentro de modules/ ya es infracción.');
    if (TODO) saltanCapa.forEach(x => console.log(`      · ${x.fichero.replace('routes/', '')}`));
    else console.log('  Con --todo, la lista.');
  }

  console.log('\n═══ PARA MIRAR (probable lógica de negocio en el controlador) ═══');
  const conAvisos = infC.filter(x => x.avisos.some(a => !a.capaSaltada));
  if (!conAvisos.length) console.log('  ninguno');
  for (const x of conAvisos) {
    console.log(`\n  ${x.fichero}  (${x.lineas} líneas, ${x.manejadores} rutas)`);
    x.avisos.filter(a => !a.capaSaltada).forEach(a => console.log(`      · ${a.que}: ${a.detalle}`));
  }
}

const puentes = todos.filter(x => x.puente);
if (!SOLO_MEDIR && puentes.length) {
  console.log('\n═══ REEXPORTADORES (la ruta vieja, viva a propósito) ═══');
  console.log('  Los que solo eran el nombre viejo se borraron el 01/10/2026. Los que quedan tapan que');
  console.log('  un repositorio entra en el de OTRO módulo (el traspaso Selección → Conductores):');
  console.log('  se borran cuando eso pase por un servicio, no antes; si no, salen como incumplimiento.');
  for (const x of puentes) console.log(`  · ${x.fichero}  →  ${x.apuntaA}`);
}

console.log('\n═══ LA FOTO ═══');
const conServicio = infC.filter(x => x.dominio.some(d => !d.startsWith('services/repo/'))).length;
const soloRepo = infC.filter(x => x.dominio.length && x.dominio.every(d => d.startsWith('services/repo/'))).length;
const sinNada = infC.filter(x => !x.dominio.length).length;
console.log(`  ${infC.length} controladores · ${infC.reduce((a, x) => a + x.manejadores, 0)} rutas · ${infC.reduce((a, x) => a + x.lineas, 0)} líneas`);
console.log(`     ${soloRepo} van directos al repositorio (sin capa de servicio)`);
console.log(`     ${conServicio} pasan por algún servicio`);
console.log(`     ${sinNada} no tocan dominio (pantallas sueltas, redirecciones)`);
console.log(`  ${infR.length} repositorios · ${infR.reduce((a, x) => a + x.lineas, 0)} líneas`);
console.log(`  ${infH.length} ficheros de herramientas de la IA (solo por .service)`);
console.log(`\n  ${nFaltas} incumplimiento(s) · ${nAvisos} aviso(s)`);

if (TODO) {
  console.log('\n═══ DE QUÉ COME CADA CONTROLADOR ═══');
  for (const x of infC) {
    console.log(`  ${x.fichero.replace('routes/', '').padEnd(24)} ${String(x.manejadores).padStart(3)} rutas  ${x.dominio.map(d => d.replace('services/', '')).join(', ') || '—'}`);
  }
}

// Los avisos NO tumban la comprobación: son deuda conocida, no un error nuevo.
process.exit(nFaltas ? 1 : 0);
