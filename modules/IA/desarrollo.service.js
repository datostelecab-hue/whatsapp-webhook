// ============================================================
// LA IA DEL DESARROLLADOR — migraciones, libro, SQL y cuentas de BOLT
// ============================================================
// Etapa 2 de los asistentes de IA (15/12/2026). Camilo, el desarrollador, mira
// a menudo la base de producción para contestar preguntas («¿está aplicada la
// 328?», «¿quién cambió esto?», «¿cuántas cuentas de BOLT activas hay?») y para
// eso tenía la URL de la base en su ordenador. Con estas cuatro herramientas se
// lo pregunta a su IA, que entra por el ERP con SU usuario y SOLO LEE:
//
//   · estadoMigraciones — lo aplicado, lo pendiente y lo modificado, con la
//     misma huella que el corredor (services/migraciones.estado, sin crear su
//     tabla). Aplicar sigue siendo cosa de /migraciones: aquí no se aplica nada.
//   · libro — el libro de auditoría (db/245) por tabla y registro, por persona
//     o por fechas, con tope de filas y sin secretos.
//   · consulta — SQL de solo lectura, con los frenos de abajo.
//   · cuentasBolt — las cuentas de BOLT por sede y estado, con su última
//     actividad (por las puertas de Conductores y de Barcelona).
//
// SOLO EL DESARROLLADOR (rol 'desarrollador', como requiereDesarrollador en
// /migraciones y /explorador; el superadmin no). Lo dice el `puedeUsar` de las
// herramientas y, por si acaso, cada función de aquí.
//
// LOS FRENOS DE LA CONSULTA SQL (la herramienta más peligrosa de la etapa: el
// 12/11/2026 una consulta pesada tumbó producción, y «solo lectura» no
// significa «inofensiva»). Uno detrás de otro, y cada uno basta por sí solo
// para lo suyo:
//   1. UNA sentencia: el texto se parte respetando comillas, $$, comentarios e
//      identificadores; un «;» fuera de ellos (salvo el último) la rechaza. Y
//      la base lo vuelve a exigir: va por el protocolo extendido, que no admite
//      dos (desarrollo.repo).
//   2. SOLO SELECT o WITH: lo demás (INSERT, DDL, EXPLAIN ANALYZE, que ejecuta)
//      no pasa. Dentro, ni INSERT/UPDATE/DELETE/MERGE en un WITH, ni SELECT …
//      INTO, ni FOR UPDATE/SHARE, ni las funciones que actúan fuera de la
//      transacción o del ERP (matar conexiones, candados de sesión, set_config,
//      leer ficheros del servidor, dblink, *_to_xml que ejecutan SQL dentro de
//      una cadena…). Más la guarda de solo lectura de la casa (soloLectura.js).
//   3. TRANSACCIÓN READ ONLY de PostgreSQL: lo que se colara de lo anterior lo
//      rechaza la base (25006). Y se DESHACE siempre, también si sale bien.
//   4. COSTE ESTIMADO: antes de ejecutarla, EXPLAIN (sin ANALYZE: no la
//      ejecuta) y, si el coste total pasa del parámetro 'ia.sql_coste_max'
//      (2.000.000 de serie; /parametros), no se ejecuta. Para lo que se ve venir.
//   5. TIEMPO: statement_timeout de 15 s y lock_timeout de 3 s, puestos en la
//      propia transacción. Para lo que el planificador estima mal (el 12/11
//      estimaba 1 fila y eran millones): la base la corta sola.
//   6. UNA A LA VEZ en todo el ERP: una segunda espera su turno con un «ocupada».
//      La base de Render tiene una CPU; dos consultas pesadas a la vez no.
//   7. LO QUE VUELVE: como mucho 500 filas (se leen con un cursor: nunca más
//      de las que se enseñan) y unos 38.000 caracteres (el núcleo corta a los
//      40.000). Cada celda, 1.000 caracteres; un bytea, solo su tamaño; las
//      columnas de secretos (contraseñas, huellas de pases, IBAN cifrado,
//      PIN…), «oculto». Esto último es contra un descuido (un SELECT * de
//      usuario), no contra quien lo busque a propósito: el desarrollador ya
//      tiene la base.
'use strict';

const repo = require('./desarrollo.repo');
const migraciones = require('../../services/migraciones');
const parametros = require('../../services/parametros');
const soloLectura = require('../../services/soloLectura');
const conductores = require('../Conductores/conductores.service');
const { fallo, rango, hoyMadrid, recortar } = require('./herramientas/apoyo');

const barcelona = () => require('../Barcelona/plantilla.service');

const AJUSTES_DE_CASA = Object.freeze({
  tiempoMs: 15000,         // statement_timeout de la consulta
  candadoMs: 3000,         // lock_timeout: no esperar a una migración
  maxFilas: 500,
  maxCaracteres: 38000,    // lo que ocupan las filas en la respuesta (el núcleo corta a 40.000)
  maxCelda: 1000,          // una celda larga se corta
  costeMax: null,          // null = el parámetro 'ia.sql_coste_max'
  maxLibro: 200,           // filas del libro por llamada
  diasLibroSinFiltro: 30,  // sin registro ni persona, el libro mira los últimos 30 días
});
let ajustes = { ...AJUSTES_DE_CASA };

// ── Quién ───────────────────────────────────────────────────────────────────
function exigirDesarrollador(quien) {
  if (!quien || quien.rol !== 'desarrollador') throw fallo('Esto solo lo puede usar el desarrollador.');
}

// ── Los secretos que no salen aunque se pidan sin querer ────────────────────
// Por el NOMBRE de la columna (o de la clave dentro de un JSON): pass_hash,
// pass_huella, secreto_hash, huella (de pases y códigos), huella_enlace,
// iban_cifrado, pass_correo_cifrada, pin_ballenoil… Mirado en db/ el 15/12/2026.
const ES_SECRETO = /^(pass_|secreto|huella|pin_|contrasena|password|token)|(_hash|_cifrad[ao]|_token)$/i;
const OCULTO = '«oculto»';

function ocultarEnJson(v, prof = 0) {
  if (Array.isArray(v)) return prof > 6 ? v : v.map(x => ocultarEnJson(x, prof + 1));
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) o[k] = ES_SECRETO.test(k) && x != null ? OCULTO : ocultarEnJson(x, prof + 1);
    return o;
  }
  return v;
}

/** Un valor de la base, listo para la respuesta: corto, sin secretos, sin binarios. */
function celda(v, { bytea, secreta }) {
  if (v === null || v === undefined) return null;
  if (secreta) return OCULTO;
  if (bytea) return `«bytea de ${Math.max(0, Math.floor((String(v).length - 2) / 2))} bytes»`;
  if (typeof v === 'string') return v.length > ajustes.maxCelda ? `${v.slice(0, ajustes.maxCelda)}…` : v;
  if (typeof v === 'object') {
    const limpio = ocultarEnJson(v);
    const t = JSON.stringify(limpio);
    return t.length > ajustes.maxCelda ? `${t.slice(0, ajustes.maxCelda)}…` : limpio;
  }
  return v;
}

// ── 1. Una sola sentencia, de lectura ───────────────────────────────────────

/**
 * Parte la SQL como la partiría PostgreSQL: lo que hay dentro de comillas
 * ('…', E'…', "…", $tag$…$tag$) y de comentarios (--, /* … *\/ anidados) no
 * cuenta. → { limpio, puntos } con el texto sin comentarios y con las cadenas
 * vacías, y las posiciones (en el original) de cada «;» de verdad.
 */
function partir(sql) {
  const s = String(sql);
  const n = s.length;
  let limpio = '';
  const puntos = [];
  let i = 0;
  const sinCerrar = que => fallo(`La consulta tiene ${que} sin cerrar.`);
  while (i < n) {
    const c = s[i];
    const d = s[i + 1];
    if (c === '-' && d === '-') {
      const j = s.indexOf('\n', i);
      i = j < 0 ? n : j;
      limpio += ' ';
    } else if (c === '/' && d === '*') {
      let prof = 1;
      i += 2;
      while (i < n && prof) {
        if (s[i] === '/' && s[i + 1] === '*') { prof++; i += 2; } else if (s[i] === '*' && s[i + 1] === '/') { prof--; i += 2; } else i++;
      }
      if (prof) throw sinCerrar('un comentario /*');
      limpio += ' ';
    } else if (c === "'") {
      // E'…' admite \' dentro; '…' a secas, solo ''.
      const conBarras = /[eE]/.test(s[i - 1] || '') && !/[\w$]/.test(s[i - 2] || '');
      i++;
      let cerrada = false;
      while (i < n) {
        if (conBarras && s[i] === '\\') { i += 2; continue; }
        if (s[i] === "'") {
          if (s[i + 1] === "'") { i += 2; continue; }
          i++; cerrada = true; break;
        }
        i++;
      }
      if (!cerrada) throw sinCerrar('una comilla');
      limpio += "''";
    } else if (c === '"') {
      i++;
      let cerrada = false;
      while (i < n) {
        if (s[i] === '"') {
          if (s[i + 1] === '"') { i += 2; continue; }
          i++; cerrada = true; break;
        }
        i++;
      }
      if (!cerrada) throw sinCerrar('unas comillas dobles');
      limpio += '"x"';
    } else if (c === '$' && !/[\w$]/.test(s[i - 1] || '')) {
      const m = /^\$(?:[A-Za-z_\u0080-￿][\w\u0080-￿]*)?\$/.exec(s.slice(i, i + 70));
      if (m) {
        const j = s.indexOf(m[0], i + m[0].length);
        if (j < 0) throw sinCerrar(`un ${m[0]}`);
        i = j + m[0].length;
        limpio += "''";
      } else { limpio += c; i++; }
    } else if (c === ';') {
      puntos.push(i);
      limpio += ';';
      i++;
    } else {
      limpio += c;
      i++;
    }
  }
  return { limpio, puntos };
}

// Lo que dentro de un SELECT cambia algo o actúa fuera de la transacción.
const VETADAS = [
  [/\b(insert|update|delete|merge)\b/i, 'escribe en la base (INSERT, UPDATE, DELETE o MERGE, también dentro de un WITH o con FOR UPDATE)'],
  [/\binto\b/i, 'SELECT … INTO crea una tabla'],
  [/\bfor\s+(key\s+)?share\b/i, 'FOR SHARE bloquea filas'],
  [/\b(pg_terminate_backend|pg_cancel_backend|pg_reload_conf|pg_rotate_logfile|pg_promote|pg_switch_wal|pg_create_restore_point)\s*\(/i,
    'actúa sobre el servidor o sobre otras conexiones'],
  [/\bpg_(try_)?advisory\w*\s*\(/i, 'los candados de sesión sobreviven a la transacción'],
  [/\bset_config\s*\(/i, 'set_config cambia la configuración de la conexión'],
  [/\b(dblink\w*|lo_\w+|pg_read_file|pg_read_binary_file|pg_ls_\w+|pg_stat_file|pg_file_\w+)\s*\(/i, 'sale de la base (ficheros del servidor u otras bases)'],
  [/\b\w*_to_xml\w*\s*\(|\b(query|cursor)_to_\w+\s*\(/i, 'ejecuta SQL escondido en una cadena'],
  [/\bpg_(logical|replication)_\w+\s*\(|\bpg_\w*slot\w*\s*\(/i, 'toca la replicación'],
  [/\bpg_stat_reset\w*\s*\(|\bpg_notify\s*\(/i, 'cambia el estado del servidor'],
];

/**
 * Comprueba que la SQL es UNA sentencia de lectura (SELECT o WITH) y la
 * devuelve lista para ejecutar (sin el «;» final). Lanza un fallo legible.
 */
function revisarSql(sql) {
  const original = String(sql == null ? '' : sql);
  if (!original.trim()) throw fallo('Falta la consulta.');
  const { limpio, puntos } = partir(original);
  let texto = original;
  if (puntos.length) {
    // Un «;» al final (y detrás, solo espacios o comentarios) se perdona; otro, no.
    const ultimo = puntos[puntos.length - 1];
    const detras = partir(original.slice(ultimo + 1)).limpio;
    if (puntos.length > 1 || detras.trim()) {
      throw fallo('Solo se admite UNA sentencia: quita los «;» de en medio (o haz las consultas de una en una).');
    }
    texto = original.slice(0, ultimo);
  }
  const primera = (/^[\s(]*([A-Za-z]+)/.exec(limpio) || [])[1];
  const verbo = String(primera || '').toLowerCase();
  if (verbo === 'explain') {
    throw fallo('EXPLAIN no se admite (con ANALYZE ejecuta la consulta): manda la consulta tal cual y la respuesta trae su coste estimado.');
  }
  if (verbo !== 'select' && verbo !== 'with') {
    throw fallo(`Solo se admiten consultas de lectura (SELECT o WITH); esta empieza por «${String(primera || '').slice(0, 20)}».`);
  }
  for (const [re, porque] of VETADAS) {
    if (re.test(limpio)) throw fallo(`Esa consulta no se puede hacer desde aquí: ${porque}.`);
  }
  const vetada = soloLectura.escrituraVetada(limpio);
  if (vetada) throw fallo(`Esa consulta no se puede hacer desde aquí: ${vetada} escribe en la base.`);
  return texto;
}

// ── 2. La consulta ──────────────────────────────────────────────────────────
let ocupada = false;

/** El error de PostgreSQL, legible para la IA. `desfase`: lo que se añadió delante de la SQL. */
function traducir(e, desfase) {
  if (e && e.paraLaIA) return e;
  if (e && e.soloLectura) return fallo('Esa consulta escribe en la base: solo se admiten consultas de lectura.');
  const codigo = e && typeof e.code === 'string' ? e.code : '';
  if (codigo === '57014') {
    return fallo(`La consulta tardó más de ${ajustes.tiempoMs / 1000} s y la base la cortó. Afínala: un WHERE por una columna con índice, `
      + 'un rango de fechas más corto, menos JOIN o un LIMIT.');
  }
  if (codigo === '55P03') return fallo('Una tabla de la consulta está bloqueada ahora mismo (¿una migración en marcha?): prueba en un momento.');
  if (codigo === '25006') return fallo(`La base no deja escribir desde aquí (la consulta va en una transacción de solo lectura): ${e.message}`);
  if (/^[0-9A-Z]{5}$/.test(codigo)) {
    const pos = Number(e.position) > desfase ? ` (hacia el carácter ${Number(e.position) - desfase})` : '';
    return fallo(`PostgreSQL: ${String(e.message).slice(0, 500)}${pos}`);
  }
  return e;
}

/**
 * Ejecuta una consulta de SOLO LECTURA del desarrollador, con todos los frenos
 * de la cabecera. → { columnas, filas, filas_devueltas, recortada, … }
 */
async function consulta({ quien, sql, maxFilas }) {
  exigirDesarrollador(quien);
  const texto = revisarSql(sql);
  const max = Math.max(1, Math.min(ajustes.maxFilas, Number(maxFilas) || 200));
  if (ocupada) throw fallo('Ya hay otra consulta SQL de la IA en marcha (van de una en una): espera unos segundos y vuelve a mandarla.');
  ocupada = true;
  try {
    const costeMax = ajustes.costeMax != null ? ajustes.costeMax : Number(await parametros.valor('ia.sql_coste_max'));
    const frenos = { tiempoMs: ajustes.tiempoMs, candadoMs: ajustes.candadoMs };
    const t0 = Date.now();
    let coste;
    try { coste = await repo.coste(texto, frenos); } catch (e) { throw traducir(e, 'EXPLAIN (FORMAT JSON) '.length); }
    if (coste > costeMax) {
      throw fallo(`No se ejecuta: PostgreSQL estima un coste de ${Math.round(coste).toLocaleString('es-ES')} y el tope es `
        + `${Math.round(costeMax).toLocaleString('es-ES')} (para no tumbar la base). Afínala: un WHERE por una columna con índice, `
        + 'un rango de fechas, un LIMIT, o agrega en la base (count, sum) en vez de traer filas.');
    }
    let r;
    try { r = await repo.filas(texto, max, frenos); } catch (e) { throw traducir(e, 'DECLARE ia_consulta NO SCROLL CURSOR FOR '.length); }
    const ms = Date.now() - t0;

    const cols = r.columnas.map(c => ({ ...c, secreta: ES_SECRETO.test(c.nombre) }));
    const filas = [];
    let usados = 0;
    let porCaracteres = false;
    for (const fila of r.filas) {
      const f = fila.map((v, i) => celda(v, cols[i] || {}));
      const largo = JSON.stringify(f).length + 1;
      if (usados + largo > ajustes.maxCaracteres) { porCaracteres = true; break; }
      usados += largo;
      filas.push(f);
    }
    const recortada = porCaracteres || r.hayMas;
    const out = {
      columnas: cols.map(c => c.nombre),
      filas,
      filas_devueltas: filas.length,
      recortada,
    };
    if (recortada) {
      out.por_que = porCaracteres
        ? `Las filas pasaban de ${ajustes.maxCaracteres.toLocaleString('es-ES')} caracteres: pide menos columnas o menos filas (LIMIT, WHERE).`
        : `Hay más de ${max} filas: afina con WHERE, agrega (count, group by) o sube max_filas (hasta ${ajustes.maxFilas}).`;
    }
    const ocultas = cols.filter(c => c.secreta).map(c => c.nombre);
    if (ocultas.length) out.columnas_ocultas = ocultas;
    out.coste_estimado = Math.round(coste);
    out.coste_maximo = Math.round(costeMax);
    out.ms = ms;
    console.log(`🔎 [IA] consulta_sql del usuario ${quien.usuarioId}: ${filas.length} fila(s), coste ${Math.round(coste)}, ${ms} ms`);
    return out;
  } finally {
    ocupada = false;
  }
}

// ── 3. Las migraciones ──────────────────────────────────────────────────────
const horaMadrid = v => (v ? new Date(v).toLocaleString('sv-SE', { timeZone: 'Europe/Madrid' }).slice(0, 16) : null);

/**
 * Lo aplicado (las `ultimas`), lo pendiente y lo modificado, con la huella del
 * corredor. Sin escribir nada (ni la tabla del registro).
 */
async function estadoMigraciones({ quien, ultimas = 10 }) {
  exigirDesarrollador(quien);
  const e = await migraciones.estado({ soloLeer: true });
  if (!e.configurada) throw fallo('Este ERP no tiene base de datos configurada.');
  const n = Math.max(1, Math.min(100, Number(ultimas) || 10));
  const enDisco = migraciones.ficheros();
  return {
    registro: e.sinRegistro ? 'No existe la tabla _migracion: no se ha aplicado ninguna con el corredor.' : 'ok',
    ultima_en_el_codigo: enDisco[enDisco.length - 1] || null,
    aplicadas_total: e.aplicadas.length,
    ultimas_aplicadas: e.aplicadas.slice(-n).map(a => ({ fichero: a.fichero, aplicada_en: horaMadrid(a.aplicada_at), ms: a.duracion_ms })),
    pendientes: e.pendientes.slice(0, 60).map(p => p.fichero),
    pendientes_total: e.pendientes.length,
    modificadas: e.modificadas.slice(0, 60).map(m => ({ fichero: m.fichero, huella_al_aplicarla: m.aplicadaCon, huella_ahora: m.ahora })),
    nota: 'Pendiente = lo que el corredor aplicaría con el código desplegado. Modificada = un .sql ya aplicado que cambió después '
      + '(no se vuelve a ejecutar). Aplicar se hace en /migraciones, nunca desde aquí.',
  };
}

// ── 4. El libro de auditoría ────────────────────────────────────────────────
/** Un JSON del libro, sin secretos y con tope: si no cabe, sus claves. */
function jsonDelLibro(v, max = 4000) {
  if (v === null || v === undefined) return null;
  const limpio = ocultarEnJson(v);
  const t = JSON.stringify(limpio);
  if (t.length <= max) return limpio;
  return { recortado: true, claves: limpio && typeof limpio === 'object' ? Object.keys(limpio).slice(0, 80) : [] };
}

/**
 * El libro de auditoría (db/245), lo más nuevo primero. Por tabla (y
 * registro), por persona (usuario_id), por origen (p. ej. «ia · » para lo que
 * hizo la IA) o por acción, en un rango de fechas (≤ 366 días). Sin registro
 * ni persona, los últimos 30 días si no se dice otra cosa.
 */
async function libro({ quien, tabla, registro, usuarioId, desde, hasta, origen, accion, conFilas = false, limite = 50 }) {
  exigirDesarrollador(quien);
  if (registro != null && registro !== '' && !tabla) throw fallo('Para buscar un registro hace falta su tabla.');
  // Un día AAAA-MM-DD menos `n` días (las cuentas, en UTC a mediodía: sin husos).
  const menos = (dia, n) => { const x = new Date(`${dia}T12:00:00Z`); x.setUTCDate(x.getUTCDate() - n); return x.toISOString().slice(0, 10); };
  let d = desde || null;
  let h = hasta || null;
  if (d || h) {
    // Solo «desde»: hasta hoy. Solo «hasta»: los 30 días de antes.
    const r = rango(d || menos(h, ajustes.diasLibroSinFiltro - 1), h || hoyMadrid(), 366);
    d = r.desde; h = r.hasta;
  } else if ((registro == null || registro === '') && !usuarioId) {
    h = hoyMadrid();
    d = menos(h, ajustes.diasLibroSinFiltro - 1);
  }
  const n = Math.max(1, Math.min(ajustes.maxLibro, Number(limite) || 50));
  const filas = await repo.libro({
    tabla: tabla || null, registro: registro == null || registro === '' ? null : String(registro),
    usuarioId: usuarioId || null, desde: d, hasta: h, origen: origen || null, accion: accion || null, conFilas: !!conFilas, limite: n + 1,
  });
  const salida = [];
  let usados = 0;
  let porCaracteres = false;
  for (const f of filas.slice(0, n)) {
    const x = {
      id: Number(f.id), tabla: f.tabla, registro: f.registro, accion: f.accion, en: f.en,
      usuario_id: f.usuario_id == null ? null : Number(f.usuario_id), quien: f.quien, origen: f.origen, motivo: f.motivo,
      cambios: jsonDelLibro(f.cambios),
    };
    if (conFilas) { x.antes = jsonDelLibro(f.antes); x.despues = jsonDelLibro(f.despues); }
    if (f.detalle != null) x.detalle = jsonDelLibro(f.detalle, 2000);
    const largo = JSON.stringify(x).length + 1;
    if (usados + largo > ajustes.maxCaracteres) { porCaracteres = true; break; }
    usados += largo;
    salida.push(x);
  }
  const recortada = porCaracteres || filas.length > n;
  return {
    filtros: {
      tabla: tabla || null, registro: registro == null || registro === '' ? null : String(registro), usuario_id: usuarioId || null,
      desde: d, hasta: h, origen: origen || null, accion: accion || null, con_filas: !!conFilas,
    },
    filas: salida,
    devueltas: salida.length,
    recortada,
    ...(recortada ? { por_que: porCaracteres ? 'No cabían más en la respuesta: pide menos (sin con_filas, menos días).' : `Hay más de ${n}: afina los filtros o el rango.` } : {}),
  };
}

// ── 5. Las cuentas de BOLT ──────────────────────────────────────────────────
// El estado de BOLT, en español, como lo dicen las pantallas (Barcelona,
// plantilla.service BOLT_ESTADO).
const ESTADOS_BOLT = Object.freeze({
  active: 'activa', deactivated: 'desactivada', suspended: 'suspendida', blocked: 'bloqueada', inactive: 'inactiva',
  no_vista: 'que BOLT ya no da',
});
const ESTADO_DE = Object.freeze({
  activa: 'active', desactivada: 'deactivated', suspendida: 'suspended', bloqueada: 'blocked', inactiva: 'inactive', no_vista: 'no_vista',
});

/**
 * Las cuentas de BOLT de una sede o de las dos, por estado, con la última
 * actividad de cada una. `estado` en español (activa, desactivada…).
 */
async function cuentasBolt({ quien, sede = 'las_dos', estado, enlazada, buscar, limite = 50 }) {
  exigirDesarrollador(quien);
  const filtros = {
    estado: estado ? ESTADO_DE[estado] || null : null,
    enlazada: typeof enlazada === 'boolean' ? enlazada : null,
    buscar: buscar ? String(buscar).trim().slice(0, 60) : null,
    limite: Math.max(1, Math.min(200, Number(limite) || 50)),
  };
  if (estado && !filtros.estado) throw fallo(`Estado desconocido: «${estado}».`);
  const sedes = sede === 'las_dos' ? ['madrid', 'barcelona'] : [sede];
  const salida = [];
  for (const s of sedes) {
    const r = s === 'madrid' ? await conductores.cuentasBolt(filtros) : await barcelona().cuentasBolt(filtros);
    const resumen = {};
    let total = 0;
    let padron = null;
    for (const x of r.resumen) {
      resumen[ESTADOS_BOLT[x.estado] || x.estado || 'sin estado'] = x.n;
      total += x.n;
      if (x.padron && (!padron || x.padron > padron)) padron = x.padron;
    }
    const lista = recortar(r.cuentas, filtros.limite);
    salida.push({
      sede: s,
      resumen: { ...resumen, total },
      padron_visto: padron,
      cuentas: lista.filas.map(c => ({
        cuenta_id: Number(c.cuenta_id),
        nombre_en_bolt: c.nombre_bolt,
        estado: ESTADOS_BOLT[c.estado] || c.estado,
        ficha: c.conductor_id ? { id: Number(c.conductor_id), nombre: c.ficha_nombre } : null,
        ultima_actividad: c.ultima_actividad,
        visto_en_el_padron: c.visto,
      })),
      con_estos_filtros: r.total,
      recortada: r.total > lista.filas.length,
    });
  }
  return {
    sedes: salida,
    nota: 'ultima_actividad = el último cambio de estado que trajo la ingesta de BOLT (en viaje, en espera, desconectado…). '
      + 'visto_en_el_padron = la última vez que el padrón (cada hora) vio la cuenta en BOLT. Sin uuid, teléfono ni correo.',
  };
}

// ── Ganchos de prueba (solo test/) ──────────────────────────────────────────
/** Cambia los topes (null = los de la casa). */
function _ajustar(cambios) {
  ajustes = cambios ? { ...AJUSTES_DE_CASA, ...cambios } : { ...AJUSTES_DE_CASA };
}

module.exports = {
  ESTADO_DE,
  consulta, estadoMigraciones, libro, cuentasBolt,
  _ajustar,
};
