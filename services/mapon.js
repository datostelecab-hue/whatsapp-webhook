/**
 * Alertas de Mapon para el departamento de Operaciones.
 *
 * Mapon NO tiene webhook: sus canales de entrega son email, SMS y pop-up en su
 * plataforma. La única forma de traerse los eventos es consultarlos con
 * alert/list.json, que devuelve lo YA disparado por los setups configurados en
 * Mapon (los de la cuenta se ven con listarSetups()).
 *
 * El setup de exceso de velocidad está a 130 km/h, así que todo lo que pase de
 * 150 ya viene incluido en la respuesta; el umbral de aquí solo marca cuáles
 * son graves, NO hace falta tocar la configuración de Mapon para cambiarlo.
 *
 * Este servicio es la única puerta a la API de Mapon del módulo: cuando se
 * añada el aviso por WhatsApp, el cron llamará a leerAlertas() igual que la
 * pantalla, sin duplicar la lógica de normalización.
 */

const API = 'https://mapon.com/api/v1';

// La clave vive en la variable de entorno MAPON_API_KEY (Render). Ya no se guarda
// en el código: si falta, las alertas de Mapon simplemente no se piden.
const KEY = process.env.MAPON_API_KEY || '';

// Velocidad a partir de la cual una alerta se considera grave (la que en su día
// disparará el aviso por WhatsApp). Ajustable sin tocar código.
// Un valor que no es un número positivo vuelve a 150: con NaN ninguna velocidad
// lo superaría (no saldría ni un exceso), y por JSON viajaría como null.
const UMBRAL = (n => (Number.isFinite(n) && n > 0 ? n : 150))(Number(process.env.MAPON_UMBRAL_VELOCIDAD));

// Tipos de alerta que la cuenta tiene habilitados (alert/setup_types.json), con
// su presentación. Si Mapon devuelve uno que no esté aquí se pinta igualmente
// con el texto que manda la propia API.
const TIPOS = {
  speeding:       { titulo: 'Exceso de velocidad',      icono: 'fa-gauge-high' },
  in_object:      { titulo: 'Entrada/Salida de zona',   icono: 'fa-location-dot' },
  // El tipo MÁS frecuente de la cuenta (102 de 193 alertas en una semana) y no
  // estaba en la lista: salía en pantalla con su código crudo, `not_in_obj`.
  not_in_obj:     { titulo: 'Fuera de zona',            icono: 'fa-location-crosshairs' },
  no_power:       { titulo: 'Alimentación OFF',         icono: 'fa-plug-circle-xmark' },
  supply_voltage: { titulo: 'Voltaje de suministro',    icono: 'fa-car-battery' },
  battery_level:  { titulo: 'Nivel de batería',         icono: 'fa-battery-quarter' },
  moving:         { titulo: 'Vehículo en movimiento',   icono: 'fa-car-side' }
};

// Límites de la API de Mapon: ventana máxima de 31 días y 150 resultados por
// página. El tope de páginas evita que un rango largo dispare 25 peticiones
// seguidas (la cuenta admite 5 concurrentes).
const MAX_DIAS = 31;
const POR_PAGINA = 150;
const MAX_PAGINAS = 10;

const ZONA = 'Europe/Madrid';

const txt = v => String(v == null ? '' : v).trim();

// ============================================================
// FECHAS
// ============================================================

/** Interpreta dd/mm/aaaa (o aaaa-mm-dd) y devuelve un Date, o null. */
function parseFecha(s) {
  const t = txt(s);
  if (!t) return null;
  let d, mes, a;
  let m = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (m) {
    d = +m[1]; mes = +m[2]; a = +(m[3].length === 2 ? '20' + m[3] : m[3]);
  } else if ((m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) {
    a = +m[1]; mes = +m[2]; d = +m[3];
  } else {
    return null;
  }
  const fecha = new Date(a, mes - 1, d);
  if (fecha.getFullYear() !== a || fecha.getMonth() !== mes - 1 || fecha.getDate() !== d) {
    return null;   // día/mes inexistente (p. ej. 32/13)
  }
  return fecha;
}

/** Date → 'aaaa-mm-ddTHH:MM:SSZ', que es el formato que exige Mapon. */
function aUTC(fecha) {
  return fecha.toISOString().slice(0, 19) + 'Z';
}

/**
 * Los eventos llegan en UTC pero Operaciones los mira en hora peninsular, que
 * en verano va +2. Se parte el formateo en fecha y hora porque la pantalla las
 * muestra en columnas separadas.
 */
function enLocal(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return { fecha: '', hora: '', orden: 0 };
  const partes = new Intl.DateTimeFormat('es-ES', {
    timeZone: ZONA, day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false
  }).formatToParts(d).reduce((o, p) => (o[p.type] = p.value, o), {});
  return {
    fecha: `${partes.day}/${partes.month}/${partes.year}`,
    hora: `${partes.hour}:${partes.minute}`,
    orden: d.getTime()
  };
}

// ============================================================
// UNIDADES (unit_id → matrícula)
// ============================================================
// Las alertas solo traen unit_id; la matrícula está en unit/list.json. Son 144
// unidades y cambian de Pascuas a Ramos, así que se cachean 10 minutos en vez
// de pedirlas en cada consulta.

let cacheUnidades = { ts: 0, mapa: new Map() };
// Ninguna llamada a Mapon puede quedarse esperando para siempre. El `fetch` de
// Node NO trae tiempo limite por defecto: si Mapon no contesta, la peticion se
// cuelga indefinidamente y con ella el cron o la pantalla que la lanzo. Ya
// paso una vez con el enlace de unidades.
const TIMEOUT_MAPON = Number(process.env.MAPON_TIMEOUT_MS) || 20000;

// ── ¿MAPON ESTÁ DISPONIBLE? (05/10/2026) ───────────────────────────────────
// Mapon suspende la cuenta si hay un pago pendiente: contesta a TODO con un
// error («Company suspended»). Ese día el bot respondía «No encuentro la
// matrícula» a cualquiera —el padrón de unidades se quedaba vacío y en caché— y
// nadie podía abrir turno. Camilo: «mientras Mapon esté fallando, que solo fiche
// en nuestra base de datos y deshabilitar lo de abrir y cerrar puertas».
//
// Se mira CADA respuesta de Mapon, aquí, por donde pasan todas: un error de
// cuenta la da por caída y la siguiente respuesta buena la levanta. La ingesta le
// pregunta cada minuto (alertas y zonas), así que el aviso está siempre al día.
// Solo cuentan los errores de cuenta: un «ese conductor ya existe» es un error de
// negocio y no dice nada de si Mapon funciona.
//
// `disponible()` se fía de la caída 5 minutos sin noticias; pasado eso deja
// intentarlo otra vez, por si la ingesta se ha parado y Mapon ya ha vuelto.
const ERROR_DE_CUENTA = /suspend|payment|unpaid|not paid|blocked|disabled|expired/i;
const REPROBAR_MS = 5 * 60 * 1000;
let caida = null;   // { desde, visto, motivo } mientras Mapon conteste con un error de cuenta

function apuntarCaida(motivo) {
  const ahora = Date.now();
  if (!caida) console.error(`🚫 [MAPON] No disponible: ${motivo}. El bot ficha solo en la base y no toca puertas ni motores`);
  caida = { desde: caida ? caida.desde : ahora, visto: ahora, motivo };
}
function apuntarVuelta() {
  if (!caida) return;
  console.log(`✅ [MAPON] Vuelve a responder (estuvo caído ${Math.round((Date.now() - caida.desde) / 60000)} min: ${caida.motivo})`);
  caida = null;
}
const disponible = () => !caida || Date.now() - caida.visto > REPROBAR_MS;
const estadoCaida = () => (caida ? { ...caida } : null);

/**
 * `extra.plazoMs`: otro plazo que el de siempre (las órdenes de puertas, que
 * tienen a alguien esperando delante del coche). `extra.caidaPorHttp: false`:
 * un 401/402/403 de ESTA llamada no da Mapon por caído (un comando sin permiso
 * no dice nada de la cuenta; sin esto, una sola orden rechazada apagaba bot,
 * motor y puertas de toda la flota hasta la siguiente respuesta buena). Los
 * errores de cuenta («suspended»…) siguen contando siempre.
 */
async function fetchMapon(url, opciones, extra = {}) {
  const plazo = Number(extra.plazoMs) || TIMEOUT_MAPON;
  const ac = new AbortController();
  const reloj = setTimeout(() => ac.abort(), plazo);
  try {
    const r = await fetch(url, { ...(opciones || {}), signal: ac.signal });
    // Se mira la respuesta sin gastarla: quien llama la lee entera después.
    try {
      const t = await r.clone().text();
      if (/^\s*\{\s*"error"/.test(t)) {
        const err = (JSON.parse(t) || {}).error || {};
        const motivo = String(err.msg || err.text || err.code || `HTTP ${r.status}`);
        if (ERROR_DE_CUENTA.test(motivo) || (extra.caidaPorHttp !== false && [401, 402, 403].includes(r.status))) apuntarCaida(motivo);
      } else if (r.ok) {
        apuntarVuelta();
      }
    } catch (_) { /* una respuesta rara no decide nada */ }
    return r;
  } catch (e) {
    if (e.name === 'AbortError') {
      const e2 = new Error(`Mapon no respondio en ${plazo / 1000}s (${String(url).split('?')[0]})`);
      e2.sinRespuesta = true;
      throw e2;
    }
    throw e;
  } finally {
    clearTimeout(reloj);
  }
}

const TTL_UNIDADES = 10 * 60 * 1000;

async function unidades() {
  if (cacheUnidades.mapa.size && Date.now() - cacheUnidades.ts < TTL_UNIDADES) {
    return cacheUnidades.mapa;
  }
  // include[]=can trae el ODOMETRO DE VERDAD (el del cuadro, por CAN bus). Sin
  // el, lo unico que hay es `mileage`, que NO es el odometro del coche.
  // include[]=relays dice que equipo lleva el rele de corte: con los dos hace
  // falta para elegir equipo cuando una matricula tiene dos (elegirEquipo).
  const r = await fetchMapon(`${API}/unit/list.json?key=${KEY}&include[]=can&include[]=relays`);
  const json = await r.json();
  const lista = (json && json.data && json.data.units) || [];
  if (!lista.length && cacheUnidades.mapa.size) return cacheUnidades.mapa;   // fallo puntual: se sigue con lo anterior
  // SIN UNIDADES Y SIN NADA ANTERIOR, ES UN ERROR, NO UN PADRÓN VACÍO. Antes se
  // guardaba el mapa vacío diez minutos y todas las matrículas «no existían»: el
  // 05/10/2026, con la cuenta suspendida, el bot contestaba «No encuentro la
  // matrícula» a todo el mundo.
  if (!lista.length) {
    const e = json && json.error;
    throw new Error(`Mapon (unit/list): ${(e && (e.msg || e.text || e.code)) || 'no devolvió ninguna unidad'}`);
  }

  const mapa = new Map();
  lista.forEach(u => {
    // El odometro real llega en can.odom, en KILOMETROS con decimal. Solo lo
    // dan los coches cuyo GPS lee el CAN: 90 de 144 en septiembre de 2026.
    const odomCan = u.can && u.can.odom ? Number(u.can.odom.value) : NaN;
    mapa.set(u.unit_id, {
      matricula: txt(u.number) || txt(u.label) || `#${u.unit_id}`,
      vehiculo: [txt(u.make), txt(u.model)].filter(Boolean).join(' ') || txt(u.label) || 'Vehículo',
      // 🚨 `mileage` NO es el odometro del coche, por mucho que lo parezca: son
      // los km recorridos DESDE QUE SE INSTALO EL DISPOSITIVO. Comprobado el
      // 09/09/2026 contra los km de la ultima revision del taller: 25 de 27
      // coches daban un imposible (5886LBZ: 30.723 contra 629.100 reales). El
      // odometro bueno es `odometroCanM`; este sirve para medir recorridos.
      odometroM: Number.isFinite(Number(u.mileage)) ? Math.round(Number(u.mileage)) : null,
      odometroCanM: Number.isFinite(odomCan) ? Math.round(odomCan * 1000) : null,
      odometroCanAt: u.can && u.can.odom ? txt(u.can.odom.gmt) || null : null,
      // `state` NO es una cadena: Mapon devuelve un objeto {name, start,
      // duration, debug_info}. Con txt() salia "[object Object]" en las 144
      // unidades. El nombre es lo unico que se usa aqui.
      estado: txt(u.state && typeof u.state === 'object' ? u.state.name : u.state) || null,
      // driving / standing / nodata / nogps / service
      ultimoDato: txt(u.last_update) || null,
      lat: Number(u.lat) || null, lng: Number(u.lng) || null,
      releCorte: tieneReleCorte(u)
    });
  });
  cacheUnidades = { ts: Date.now(), mapa };
  console.log(`🛰️  [MAPON] Padrón de unidades actualizado: ${mapa.size}`);
  return mapa;
}

// ============================================================
// NORMALIZACIÓN DE EVENTOS
// ============================================================

/**
 * alert_val cambia de forma según el tipo: en speeding y no_power es un JSON
 * metido dentro de un string, y en in_object es 'Zona|IN'. Se devuelve siempre
 * un objeto para que quien lo use no tenga que saber de qué tipo venía.
 */
function parseValor(alertVal) {
  const t = txt(alertVal);
  if (!t) return {};
  if (t.startsWith('{')) {
    try { return JSON.parse(t); } catch (e) { return {}; }
  }
  const trozos = t.split('|');
  return { zona: trozos[0] || '', sentido: trozos[1] || '' };
}

/**
 * 'alta'   → llega o supera el umbral (candidata al aviso por WhatsApp)
 * 'media'  → se pasa del límite en 10 km/h o más
 * 'baja'   → el resto de excesos y los demás tipos de alerta
 */
function severidad(tipo, velocidad, limite) {
  if (tipo !== 'speeding') return 'baja';
  if (velocidad >= UMBRAL) return 'alta';
  if (limite && velocidad - limite >= 10) return 'media';
  return 'baja';
}

function normalizar(evento, mapaUnidades) {
  const val = parseValor(evento.alert_val);
  const unidad = mapaUnidades.get(evento.unit_id) || {};
  const { fecha, hora, orden } = enLocal(evento.time);
  const tipo = txt(evento.alert_type);

  const velocidad = Number(val.speed) || null;
  const limite = Number(val.speed_limit) || null;

  return {
    // Los eventos NO traen id propio, así que la clave única es unidad + hora +
    // tipo. Es lo que evitará repetir avisos cuando el cron consulte con solape.
    id: `${evento.unit_id}|${evento.time}|${tipo}`,
    unitId: evento.unit_id,
    matricula: unidad.matricula || `#${evento.unit_id}`,
    vehiculo: unidad.vehiculo || '—',
    tipo,
    tipoTitulo: (TIPOS[tipo] && TIPOS[tipo].titulo) || tipo,
    icono: (TIPOS[tipo] && TIPOS[tipo].icono) || 'fa-circle-exclamation',
    fecha,
    hora,
    orden,
    iso: evento.time,
    velocidad,
    limite,
    exceso: velocidad && limite ? velocidad - limite : null,
    zona: val.zona || null,
    sentido: val.sentido || null,
    severidad: severidad(tipo, velocidad, limite),
    msg: txt(evento.msg)
  };
}

// ============================================================
// LECTURA DE ALERTAS
// ============================================================

/**
 * Trae las alertas disparadas en un rango.
 *
 *   desde / hasta  Date o texto dd/mm/aaaa. Por defecto, los últimos 7 días.
 *   tipo           'speeding', 'no_power'… o vacío para todas.
 *
 * Devuelve { alertas, total, umbral, desde, hasta, truncado } ordenado de más
 * reciente a más antiguo. `truncado` avisa de que había más páginas de las que
 * se piden, para no dar por completa una lista que no lo está.
 */
async function leerAlertas({ desde, hasta, tipo } = {}) {
  const fin = (desde || hasta) ? (parseFecha(hasta) || new Date()) : new Date();
  // El día final se toma completo: si Operaciones pide "hasta hoy", entran las
  // alertas de esta misma tarde y no solo las de hasta las 00:00.
  if (hasta) fin.setHours(23, 59, 59, 0);

  let ini = parseFecha(desde);
  if (!ini) { ini = new Date(fin); ini.setDate(ini.getDate() - 7); }
  ini.setHours(0, 0, 0, 0);

  if (ini > fin) throw new Error('La fecha inicial es posterior a la final');
  const dias = Math.round((fin - ini) / 86400000);
  if (dias > MAX_DIAS) throw new Error(`Mapon solo permite consultar ${MAX_DIAS} días seguidos (has pedido ${dias})`);

  const mapaUnidades = await unidades();

  const base = `${API}/alert/list.json?key=${KEY}`
    + `&from=${encodeURIComponent(aUTC(ini))}&till=${encodeURIComponent(aUTC(fin))}`
    + `&limit=${POR_PAGINA}`
    + (tipo ? `&alert_type=${encodeURIComponent(tipo)}` : '');

  const alertas = [];
  let pagina = 1, totalPaginas = 1, total = 0;

  while (pagina <= totalPaginas && pagina <= MAX_PAGINAS) {
    const r = await fetchMapon(`${base}&page=${pagina}`);
    const json = await r.json();

    if (json && json.error) {
      throw new Error(`Mapon: ${json.error.msg || json.error.text || 'error desconocido'}`);
    }

    (json.data || []).forEach(e => alertas.push(normalizar(e, mapaUnidades)));

    const meta = json._meta || {};
    totalPaginas = Number(meta.total_pages) || 1;
    total = Number(meta.total) || alertas.length;
    pagina++;
  }

  alertas.sort((a, b) => b.orden - a.orden);

  return {
    alertas,
    total,
    umbral: UMBRAL,
    desde: aUTC(ini),
    hasta: aUTC(fin),
    truncado: totalPaginas > MAX_PAGINAS
  };
}

/**
 * ALERTAS CRUDAS DE UNA VENTANA CORTA, con su id de Mapon.
 *
 * `leerAlertas` de arriba es para las pantallas: trabaja por DÍAS, normaliza a
 * la presentación y pide el padrón de unidades entero. Esto es para la ingesta,
 * que corre cada pocos minutos y necesita otra cosa:
 *
 *   · Una ventana de MINUTOS, no de días. Redondear a las 00:00 traería la
 *     jornada entera cada cinco minutos.
 *   · El `id` propio de la alerta, que hay que pedir con `include[]=id` y es lo
 *     que permite no duplicar cuando se consulta con solape. Sin él la clave
 *     sería unidad+hora+tipo, y dos salidas de zona del mismo coche en el mismo
 *     minuto se leerían como una.
 *   · La posición y la dirección, para poder decir DÓNDE se salió.
 *
 * `tipos` filtra en casa y no en la API a propósito: `alert_type` solo admite
 * uno, y pedir dos veces por dos tipos gasta el doble de cuota.
 */
async function leerAlertasCrudas({ desde, hasta, tipos = [] } = {}) {
  if (!KEY) return [];
  const fin = hasta instanceof Date ? hasta : new Date();
  const ini = desde instanceof Date ? desde : new Date(fin.getTime() - 3600000);
  const quiero = new Set(tipos);

  const mapaUnidades = await unidades();
  const base = `${API}/alert/list.json?key=${KEY}`
    + `&from=${encodeURIComponent(aUTC(ini))}&till=${encodeURIComponent(aUTC(fin))}`
    + `&limit=${POR_PAGINA}&include[]=id&include[]=location&include[]=address`;

  const fuera = [];
  let pagina = 1, totalPaginas = 1;
  while (pagina <= totalPaginas && pagina <= MAX_PAGINAS) {
    const r = await fetchMapon(`${base}&page=${pagina}`);
    const json = await r.json();
    if (json && json.error) {
      throw new Error(`Mapon: ${json.error.msg || json.error.text || 'error desconocido'}`);
    }
    (json.data || []).forEach(e => {
      const tipo = txt(e.alert_type);
      if (quiero.size && !quiero.has(tipo)) return;
      const val = parseValor(e.alert_val);
      const unidad = mapaUnidades.get(e.unit_id) || {};
      // 'location' llega como "40.46479,-3.63922".
      const [lat, lon] = txt(e.location).split(',').map(v => {
        const n = Number(v);
        return Number.isFinite(n) ? n : null;
      });
      fuera.push({
        maponId: e.id == null ? null : Number(e.id),
        unitId: e.unit_id,
        matricula: unidad.matricula || '',
        tipo,
        // En `not_in_obj` el valor ES el nombre de la zona, sin separador; en
        // `in_object` viene 'Zona|IN', y `parseValor` ya lo parte.
        zona: tipo === 'not_in_obj' ? txt(e.alert_val) : (val.zona || ''),
        sentido: val.sentido || '',
        iso: e.time,
        lat: lat == null ? null : lat,
        lon: lon == null ? null : lon,
        direccion: txt(e.address),
        msg: txt(e.msg),
      });
    });
    totalPaginas = Number((json._meta || {}).total_pages) || 1;
    pagina++;
  }
  return fuera;
}

// ============================================================
// AUDITORÍA DE FLOTA (Operaciones): combustible
// ============================================================

/** Resuelve el rango desde/hasta igual que leerAlertas (día final completo, tope 31 días). */
function resolverRango({ desde, hasta } = {}, porDefectoDias = 7) {
  const fin = (desde || hasta) ? (parseFecha(hasta) || new Date()) : new Date();
  if (hasta) fin.setHours(23, 59, 59, 0);
  let ini = parseFecha(desde);
  if (!ini) { ini = new Date(fin); ini.setDate(ini.getDate() - porDefectoDias); }
  ini.setHours(0, 0, 0, 0);
  if (ini > fin) throw new Error('La fecha inicial es posterior a la final');
  const dias = Math.round((fin - ini) / 86400000);
  if (dias > MAX_DIAS) throw new Error(`Mapon solo permite consultar ${MAX_DIAS} días seguidos (has pedido ${dias})`);
  return { ini, fin };
}

/** GET a la API de Mapon con control del formato de error {error:{code,msg}}. */
async function pedir(ruta, params, extra) {
  const r = await fetchMapon(`${API}/${ruta}?key=${KEY}&${params}`, undefined, extra);
  const json = await r.json();
  if (json && json.error) {
    const e = new Error(`Mapon (${ruta}): ${json.error.msg || json.error.code || 'error desconocido'}`);
    // El código de Mapon (1006, 1010, 1011…): con él se decide qué decirle a quien espera.
    e.codigo = Number(json.error.code) || null;
    throw e;
  }
  return json;
}

/**
 * POST a la API de Mapon (endpoints de escritura: driver/create, driver/update…).
 *
 * Los parámetros se mandan A LA VEZ en la query y en el cuerpo: la documentación de
 * Mapon los describe siempre como parámetros de la petición sin precisar dónde, y
 * según el endpoint lee unos u otros. Mandando ambos funciona en los dos casos.
 * El error se propaga con el cuerpo crudo, que es lo único que permite diagnosticar
 * (p. ej. una clave sin permiso de escritura).
 */
async function pedirPost(ruta, params, extra) {
  const qs = new URLSearchParams({ key: KEY });
  const body = new URLSearchParams();
  Object.entries(params || {}).forEach(([k, v]) => {
    if (v === undefined) return;
    const val = v === null ? '' : String(v);
    qs.append(k, val);
    body.append(k, val);
  });
  const r = await fetchMapon(`${API}/${ruta}?${qs}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  }, extra);
  const texto = await r.text();
  let json = null;
  try { json = JSON.parse(texto); } catch (e) { /* respuesta no-JSON: se ve en el error */ }
  if (!json) throw new Error(`Mapon (${ruta}) HTTP ${r.status}: ${texto.slice(0, 200)}`);
  if (json.error) {
    const e = json.error;
    const err = new Error(`Mapon (${ruta}) error ${e.code || '?'}: ${e.msg || e.text || JSON.stringify(e)}`);
    err.codigo = Number(e.code) || null;
    throw err;
  }
  return json;
}

// ── COMANDOS DE UNIDAD (unit_commands) ───────────────────────────────────────
// Vía confirmada por soporte de Mapon (correo de Omar Naboulsi, 18/08/2026) para
// mandar órdenes al vehículo. Es OTRA API distinta de `unit/change_relay`, que
// devolvía error 1006 ("Method not available") por falta de permisos.
//
// El catálogo de comandos lo define cada instalación: NO se adivinan los nombres,
// se preguntan con comandosDisponibles() y se ejecuta uno de esos exactamente.

// LAS ÓRDENES DE PUERTAS VAN POR AQUÍ (23/11/2026, sin el Apps Script). Lo que
// dice la documentación oficial (https://mapon.com/api, «Unit_commands»):
//   · get_available.json (GET; key, unit_id) → {"data": ["open_doors", …]};
//     un array VACÍO si esa unidad no admite comandos.
//   · execute.json (POST; key, unit_id, command) → {"data": {"status": "ok" |
//     "failed"}}. «ok» es que Mapon la ACEPTÓ: no hay id ni forma documentada de
//     saber si llegó al coche (en agosto, open_windows dio «ok» y no hizo nada).
//   · Errores {"error": {code, msg}}: 1010 «Error sending command to device»,
//     1011 «Request limit reached» (5 peticiones a la vez por clave), 1006
//     «Method not available», 1004/1005 la clave, 1012 cuenta suspendida…
const PLAZO_CATALOGO_MS = 8000;
const PLAZO_ORDEN_MS = 15000;
const catalogos = new Map();   // unitId → { nombres, ts } o { prom } mientras se pide
const VIDA_CATALOGO_MS = 12 * 60 * 60 * 1000;   // con comandos: cambian muy poco
const VIDA_CATALOGO_VACIO_MS = 10 * 60 * 1000;  // vacío: se vuelve a mirar pronto

/** Comandos que admite esa unidad. Devuelve la lista tal cual la da Mapon. */
async function comandosDisponibles(unitId) {
  const j = await pedir('unit_commands/get_available.json', `unit_id=${encodeURIComponent(unitId)}`,
    { plazoMs: PLAZO_CATALOGO_MS, caidaPorHttp: false });
  const d = (j && j.data) || {};
  // La documentación da una lista suelta de cadenas; se acepta también envuelta.
  const lista = Array.isArray(d) ? d
    : Array.isArray(d.commands) ? d.commands
    : Array.isArray(d.units) ? (d.units[0] || {}).commands || []
    : [];
  return {
    unitId: Number(unitId),
    comandos: lista.map(c => (typeof c === 'string' ? { command: c } : c)),
    crudo: d          // por si la forma cambia: así se ve sin tocar código
  };
}

/**
 * Los nombres de los comandos de una unidad, de la caché si están (y no se pide
 * `fresco`). Dos órdenes a la vez al mismo coche comparten la misma petición.
 * Un error no se guarda: la siguiente vez se vuelve a preguntar.
 */
async function nombresDeComandos(unitId, { fresco = false } = {}) {
  const k = String(unitId);
  const c = catalogos.get(k);
  if (!fresco && c) {
    if (c.prom) return c.prom;
    const vida = c.nombres.length ? VIDA_CATALOGO_MS : VIDA_CATALOGO_VACIO_MS;
    if (Date.now() - c.ts < vida) return { nombres: c.nombres, deCache: true };
  }
  const prom = comandosDisponibles(unitId).then(({ comandos }) => {
    const nombres = comandos.map(x => x.command || x.name || x.id).filter(Boolean).map(String);
    catalogos.set(k, { nombres, ts: Date.now() });
    return { nombres, deCache: false };
  }, e => { catalogos.delete(k); throw e; });
  catalogos.set(k, { prom });
  return prom;
}
const olvidarCatalogo = unitId => catalogos.delete(String(unitId));

/**
 * Ejecuta un comando en la unidad. `command` DEBE ser uno de los que devuelve
 * comandosDisponibles. `ok` es que Mapon contestó status «ok» (la ACEPTÓ); un
 * «failed», o una respuesta sin status, es `ok: false`. Con el servidor
 * saturado (1011) se reintenta UNA vez: esa orden no llegó a entrar. Nunca se
 * reintenta tras un plazo vencido o un 1010: podría estar ya en camino.
 */
async function ejecutarComando({ unitId, command }) {
  if (!unitId) throw new Error('Falta unit_id');
  if (!command) throw new Error('Falta el comando');
  let j, intentos = 0;
  for (;;) {
    intentos++;
    try {
      j = await pedirPost('unit_commands/execute.json', { unit_id: unitId, command }, { plazoMs: PLAZO_ORDEN_MS, caidaPorHttp: false });
      break;
    } catch (e) {
      if (e.codigo === 1011 && intentos === 1) { await new Promise(r => setTimeout(r, 1200 + Math.round(Math.random() * 1300))); continue; }
      e.intentos = intentos;
      // LA ORDEN PUDO SALIR: un plazo vencido, un corte de red o una respuesta que
      // no es de Mapon (un 502 de pasarela) con el POST ya mandado. No se sabe si
      // Mapon la aceptó. Un error CON código de Mapon sí es un «no» claro.
      if (!e.codigo) e.ordenEnVuelo = true;
      throw e;
    }
  }
  const datos = (j && j.data) || {};
  const status = String(datos.status || '').toLowerCase();
  // Sin estado no es un «no»: Mapon documenta ok | failed. Una respuesta sin él
  // (otra cosa que contestó por el camino) deja la orden en el aire.
  if (!status) {
    const e = new Error('Mapon (unit_commands/execute) contestó sin estado');
    e.intentos = intentos; e.ordenEnVuelo = true;
    throw e;
  }
  // El modo pruebas contesta {status:'ok', simulado:true}: nada salió hacia el coche.
  const ok = status === 'ok';
  return { ok, motivo: ok ? null : 'rechazada', status: datos.status || null, simulado: !!datos.simulado,
    unitId: Number(unitId), command, intentos, respuesta: datos };
}

/**
 * Comprueba que un comando existe en el catálogo de esa unidad ANTES de
 * mandarlo, y lo ejecuta. Si no está en el catálogo guardado, se pregunta otra
 * vez a Mapon (pudo cambiar) antes de decir que no.
 */
async function ejecutarComandoSeguro({ unitId, command }) {
  const buscar = nombres => nombres.find(n => n.toLowerCase() === String(command).toLowerCase());
  let { nombres, deCache } = await nombresDeComandos(unitId);
  let real = buscar(nombres);
  if (!real && deCache) {
    ({ nombres } = await nombresDeComandos(unitId, { fresco: true }));
    real = buscar(nombres);
  }
  if (!real) return { ok: false, motivo: 'comando-no-disponible', command, disponibles: nombres };
  try {
    return await ejecutarComando({ unitId, command: real });
  } catch (e) {
    // El catálogo ya no vale para esta unidad: la próxima vez se pregunta.
    if (e.codigo === 2 || e.codigo === 1006) olvidarCatalogo(unitId);
    throw e;
  }
}

// ── Conductores en Mapon (para enlazar quién lleva cada coche) ────────────────

const normMat = s => String(s == null ? '' : s).toUpperCase().replace(/[^A-Z0-9]/g, '');

// ── Matrículas con DOS equipos ────────────────────────────────────────────────
//
// Hay coches con dos equipos dados de alta en Mapon con la misma matrícula: el
// viejo, que se quedó en la cuenta al instalar el nuevo, y el bueno. Cada parte
// del ERP cogía uno distinto —el fichaje el PRIMERO de la lista, la ingesta el
// ÚLTIMO— y el 28/09/2026 el 5886LBZ fichaba y medía km con un equipo sin GPS
// ni CAN (898080) mientras el bueno (932730) rodaba al lado. Desde aquí todos
// usan la misma regla.

/** true si el equipo lleva relé de corte de motor; null si no se pidieron los relés. */
function tieneReleCorte(u) {
  if (!u || !Array.isArray(u.relays)) return null;
  return u.relays.some(r => r && r.type === 'engine_block');
}

/**
 * Lo que da un equipo, de más a menos importante: el odómetro del cuadro (CAN),
 * el relé de corte de motor y GPS vivo. Es un peso, no una suma de puntos: el
 * CAN solo ya gana a los otros dos juntos.
 */
function notaEquipo(u) {
  const gps = u.estado ? !['nogps', 'nodata'].includes(u.estado) : false;
  return (u.odometroCanM != null ? 4 : 0) + (u.releCorte ? 2 : 0) + (gps ? 1 : 0);
}

/**
 * De varios equipos con la misma matrícula, el que se usa. Cada candidato trae
 * {unitId, odometroCanM, releCorte, estado}.
 *
 * ESTABLE A PROPÓSITO: si `actual` (el equipo que ya se estaba usando) es tan
 * bueno como el mejor, se queda. El GPS es lo único que cambia de un momento a
 * otro —un parking subterráneo lo pone en 'nogps'— y sin esto dos equipos
 * iguales se turnarían. A igualdad sin actual, el de unit_id más alto, que es
 * el que se dio de alta después.
 */
function elegirEquipo(candidatos, { actual } = {}) {
  const lista = (candidatos || []).filter(Boolean);
  if (lista.length <= 1) return lista[0] || null;
  const mejorNota = Math.max(...lista.map(notaEquipo));
  const mejores = lista.filter(u => notaEquipo(u) === mejorNota);
  if (actual != null) {
    const sigue = mejores.find(u => String(u.unitId) === String(actual));
    if (sigue) return sigue;
  }
  return mejores.sort((a, b) => Number(b.unitId) - Number(a.unitId))[0];
}

/**
 * La unidad de una matrícula en el padrón cacheado. Devuelve {unitId,...} o null.
 * Si la matrícula tiene varios equipos, el de elegirEquipo, y en `otros` los que
 * se han dejado de lado.
 */
async function unidadPorMatricula(matricula, { actual } = {}) {
  const buscada = normMat(matricula);
  if (!buscada) return null;
  const mapa = await unidades();
  const candidatos = [];
  for (const [unitId, info] of mapa) {
    if (normMat(info.matricula) === buscada) candidatos.push({ unitId, ...info });
  }
  // `actual`: el equipo que ya se estaba usando (el del turno). Si es tan bueno
  // como el mejor, se queda: el motor y las puertas van al mismo.
  const elegido = elegirEquipo(candidatos, { actual });
  if (!elegido) return null;
  if (candidatos.length > 1) {
    elegido.otros = candidatos.filter(u => u !== elegido).map(u => u.unitId);
  }
  return elegido;
}

/**
 * Todos los conductores dados de alta en Mapon.
 *
 * Se pide `include[]=phone` a proposito. Sin el, esta cuenta devuelve los
 * conductores SIN telefono, y entonces no hay forma de reconocer al que ya
 * existe: se le crea otra vez y Mapon contesta 1002 "The phone has already been
 * taken" — que fue exactamente lo que dejo al fichaje sin enlace en Mapon el
 * 16/09/2026. Si la cuenta no admite el include, se repite la peticion pelada.
 */
async function listarConductores() {
  const saca = j => {
    const d = j && j.data;
    return (d && (d.drivers || (Array.isArray(d) ? d : null))) || [];
  };
  try {
    const lista = saca(await pedir('driver/list.json', incluir('phone')));
    if (lista.length) return lista;
  } catch (e) {
    console.error('\u26a0\ufe0f [MAPON] driver/list con include=phone:', e.message);
  }
  return saca(await pedir('driver/list.json', ''));
}

/** Crea un conductor. Mapon exige nombre Y apellidos. Devuelve su id. */
async function crearConductor({ nombre, apellidos, telefono, unitId }) {
  const j = await pedirPost('driver/create.json', {
    name: nombre, surname: apellidos || '-', phone: telefono || undefined,
    unit: unitId || undefined
  });
  const d = (j && j.data) || {};
  const id = d.driver_id || d.id || (d.driver && (d.driver.id || d.driver.driver_id)) || null;
  // Si Mapon dijo OK pero no encontramos el id, es que la respuesta tiene otra forma:
  // hay que verla, porque el conductor SÍ se ha creado y así no lo sabríamos.
  if (!id) throw new Error(`Mapon creó el conductor pero no reconozco su id en: ${JSON.stringify(j).slice(0, 200)}`);
  return id;
}

/** Asigna el coche al conductor (lo que hace visible su nombre en la unidad). */
const asignarConductor = (driverId, unitId) => pedirPost('driver/update.json', { driver_id: driverId, unit: unitId });

/** Le quita el coche (unit vacío = desasignar, según la doc de Mapon). */
const desasignarConductor = driverId => pedirPost('driver/update.json', { driver_id: driverId, unit: '' });

/**
 * Unidad que Mapon tiene asignada AHORA a un conductor, o null. Se necesita para
 * poder DEVOLVERLE su coche al terminar el turno: driver/update con `unit` mueve al
 * conductor, así que sin esto un fichaje de prueba dejaría a un conductor real sin
 * el vehículo que tenía puesto.
 */
async function unidadDeConductor(driverId) {
  if (!driverId) return null;
  const j = await pedir('unit/list.json', 'include=drivers');
  const id = String(driverId);
  for (const u of (j.data && j.data.units) || []) {
    const d = u.drivers || {};
    for (const k of ['driver1', 'driver2']) {
      const dr = d[k];
      if (dr && String(dr.id) === id) return { unitId: u.unit_id, matricula: txt(u.number), plaza: k };
    }
  }
  return null;
}

/** Conductores que Mapon tiene asignados AHORA a una unidad (include=drivers). */
async function conductoresDeUnidad(unitId) {
  const j = await pedir('unit/list.json', `unit_id=${encodeURIComponent(unitId)}&include=drivers`);
  const u = ((j.data && j.data.units) || [])[0] || {};
  return u.drivers || {};
}

/**
 * Relés instalados en la flota (include=relays). Es lo PRIMERO que hay que mirar antes
 * de plantearse cualquier corte de motor: si el vehículo no lleva el relé físico, la
 * lista viene vacía y no hay nada que activar por API.
 *
 * De cada relé interesa: `type` ('engine_block' = corte de motor), `relay_state` (si
 * está activo AHORA), `enabled` y `control_while_moving` (si el equipo permite o no
 * accionarlo en marcha — Mapon rechaza el corte con el coche en movimiento).
 */
async function relesDeFlota() {
  const j = await pedir('unit/list.json', incluir('relays', 'ignition'));
  const unidades = (j.data && j.data.units) || [];
  const filas = unidades.map(u => ({
    unitId: u.unit_id,
    matricula: txt(u.number) || `#${u.unit_id}`,
    estado: (u.state && u.state.name) || '',
    // El contacto y la velocidad viajan con el rele a proposito: es lo unico que
    // permite ver si un coche que figura BLOQUEADO esta en realidad andando, que
    // es como se descubre que el corte no corta.
    velocidad: Number(u.speed) || 0,
    ignicion: contactoPuesto(u.ignition),
    reles: (u.relays || []).map(r => ({
      relay_id: r.relay_id, tipo: r.type, titulo: txt(r.title),
      activo: r.relay_state, habilitado: r.enabled,
      invertido: r.inverted, controlEnMarcha: r.control_while_moving
    }))
  }));
  const conRele = filas.filter(f => f.reles.length);
  const conCorte = filas.filter(f => f.reles.some(r => r.tipo === 'engine_block'));
  return {
    totalVehiculos: filas.length,
    conAlgunRele: conRele.length,
    conCorteDeMotor: conCorte.length,
    // Si esto sale 0, la respuesta a "¿podemos bloquear el motor?" es NO por hardware.
    veredicto: conCorte.length
      ? `${conCorte.length} de ${filas.length} vehículos tienen relé de corte de motor`
      : 'NINGÚN vehículo reporta relé de corte de motor: haría falta instalarlo',
    vehiculos: conRele.length ? conRele : filas.slice(0, 10)
  };
}

// ── Corte de motor (relé) ─────────────────────────────────────────────────────
// El parámetro `include` de Mapon se manda como ARRAY (include[]=a&include[]=b). Con
// varios valores separados por comas no los interpreta y devuelve la unidad SIN esos
// bloques — que parece "no tiene relés" cuando en realidad no se los hemos pedido bien.
const incluir = (...vals) => vals.filter(Boolean).map(v => `include[]=${encodeURIComponent(v)}`).join('&');
// OJO: unit/change_relay solo confirma que la ORDEN salió, no que el relé cambiara.
// Para saber el estado real hay que volver a leer unit/list con include=relays; por eso
// todas las operaciones de aquí confirman después.

/** Segundos desde una marca de tiempo de Mapon, o null si no viene o no se entiende. */
function segundosDesde(v) {
  if (v == null || v === '') return null;
  // Puede venir en segundos epoch o como fecha ISO/'YYYY-MM-DD HH:MM:SS' en UTC.
  const n = Number(v);
  const t = Number.isFinite(n) && n > 1e9
    ? n * 1000
    : Date.parse(String(v).includes('T') ? String(v) : String(v).replace(' ', 'T') + 'Z');
  if (!Number.isFinite(t)) return null;
  const seg = Math.floor((Date.now() - t) / 1000);
  return seg >= 0 ? seg : 0;
}

/**
 * ¿Está el coche ENCENDIDO? true / false / null (no lo sabemos).
 *
 * Mapon no devuelve un 0 o un 1: devuelve `{ gmt: '…', value: 'on' }`. El código
 * hacía `!!Number(u.ignition)` sobre ese objeto — que da NaN, y NaN es false—,
 * así que el sistema creía SIEMPRE que el contacto estaba quitado. De ahí que
 * nunca frenara el corte por tener el coche encendido.
 *
 * Se aceptan las tres formas por si otro equipo la manda distinta, y lo que no
 * se entiende se devuelve como null: "no lo sé" nunca puede leerse como "no".
 */
function contactoPuesto(v) {
  if (v === undefined || v === null) return null;
  const s = typeof v === 'object' ? (v.value !== undefined ? v.value : v.state) : v;
  if (s === undefined || s === null || s === '') return null;
  if (typeof s === 'boolean') return s;
  if (typeof s === 'number') return !!s;
  const t = String(s).trim().toLowerCase();
  if (['on', '1', 'true', 'yes', 'ign_on'].includes(t)) return true;
  if (['off', '0', 'false', 'no', 'ign_off'].includes(t)) return false;
  return null;
}

/**
 * Cuánto lleva el contacto como está, en segundos (null si no se sabe).
 *
 * OJO: el `gmt` del contacto es la hora a la que SE ENCENDIÓ (o se apagó), no la
 * de la última lectura. Comprobado el 21/10/2026 en seis coches encendidos: todos
 * daban justo la hora de su encendido (`unit_data/ignitions.json`), el 0626MMZ la
 * de las 06:00 aunque mandaba datos al minuto. Si el dato es reciente lo dice
 * `last_update` (`segSinSenal`), no esto.
 */
const contactoDesde = v => (v && typeof v === 'object' && v.gmt) ? segundosDesde(v.gmt) : null;

/**
 * Relés y estado de marcha de UNA unidad.
 *
 * Devuelve además CUÁNTO lleva parada y si tiene el contacto puesto, porque
 * "velocidad 0" no significa que nadie esté usando el coche: un taxi parado
 * recogiendo a alguien va a 0 km/h y bloquearle el motor ahí es lo peor que
 * puede hacer este sistema.
 *
 * Cuando Mapon no da esos datos se devuelven en null a propósito, y quien
 * decida inmovilizar tiene que tratar el null como "no lo sé" y NO actuar.
 */
async function relesDeUnidad(unitId) {
  const j = await pedir('unit/list.json',
    `unit_id=${encodeURIComponent(unitId)}&${incluir('relays', 'ignition', 'in_state')}`);
  const u = ((j.data && j.data.units) || [])[0];
  if (!u) return null;

  const estado = (u.state && u.state.name) || '';       // driving / standing / nodata…
  // Mapon nombra esto de varias formas según el modelo de equipo; se prueban
  // todas y si ninguna viene, se dice que no se sabe en vez de suponer.
  const desdeCuando = (u.state && (u.state.start || u.state.since || u.state.from)) || null;
  const duracion = Number(u.state && (u.state.duration || u.state.seconds));
  const ign = u.ignition !== undefined ? u.ignition
    : (u.in_state && u.in_state.ignition !== undefined ? u.in_state.ignition : undefined);

  return {
    unitId: u.unit_id, matricula: txt(u.number),
    estado,
    enMarcha: estado === 'driving',
    velocidad: Number(u.speed) || 0,
    // Contacto: true / false / null (no lo sabemos).
    ignicion: contactoPuesto(ign),
    // Y cuánto lleva así. NO es la edad del dato (ver `contactoDesde`): hasta el
    // 21/10/2026 se tomó por eso y un coche encendido más de 10 minutos dejaba
    // terminar el turno.
    ignicionDesdeSeg: contactoDesde(ign),
    // Segundos que lleva en el estado actual. null = no lo sabemos.
    segParado: estado === 'driving' ? 0
      : (Number.isFinite(duracion) && duracion >= 0 ? Math.floor(duracion) : segundosDesde(desdeCuando)),
    // Cuándo se supo de él por última vez: con datos viejos no se decide nada.
    segSinSenal: segundosDesde(u.last_update || (u.state && u.state.last_update)),
    reles: (u.relays || []).map(r => ({
      relay_id: r.relay_id, tipo: r.type, titulo: txt(r.title),
      estado: r.relay_state, habilitado: r.enabled,
      invertido: r.inverted, controlEnMarcha: r.control_while_moving
    }))
  };
}

/**
 * Volcado CRUDO de una unidad probando varias formas de pedir los extras, para saber
 * si el vehículo de verdad no tiene relé o es que no lo estamos pidiendo bien. Devuelve
 * las claves que trae cada variante, sin interpretar nada.
 */
async function crudoUnidad(unitId) {
  const variantes = {
    'include[]=relays': `unit_id=${encodeURIComponent(unitId)}&include[]=relays`,
    'include=relays': `unit_id=${encodeURIComponent(unitId)}&include=relays`,
    'include[]=relays&include[]=io_din': `unit_id=${encodeURIComponent(unitId)}&include[]=relays&include[]=io_din`,
    'sin include': `unit_id=${encodeURIComponent(unitId)}`
  };
  const out = {};
  for (const [etiqueta, params] of Object.entries(variantes)) {
    try {
      const j = await pedir('unit/list.json', params);
      const u = ((j.data && j.data.units) || [])[0] || {};
      out[etiqueta] = {
        claves: Object.keys(u),
        relays: u.relays !== undefined ? u.relays : '(ausente)',
        io_din: u.io_din !== undefined ? u.io_din : '(ausente)'
      };
    } catch (e) { out[etiqueta] = { error: e.message }; }
  }
  // Los comandos remotos son la OTRA vía posible de corte de motor (connected-car).
  try {
    const j = await pedir('unit_commands/get_available.json', `unit_id=${encodeURIComponent(unitId)}`);
    out.comandosDisponibles = j.data || j;
  } catch (e) { out.comandosDisponibles = { error: e.message }; }
  return out;
}

/**
 * El rele de CORTE DE MOTOR de una unidad, o null.
 *
 * Solo `engine_block`. Antes, si el coche no tenia ese tipo, se devolvia el
 * primer rele que hubiera — y eso es accionar a ciegas un rele desconocido de un
 * coche real (el bloqueo de puertas, una sirena, lo que el instalador pusiera
 * ahi). Un coche sin corte de motor tiene que decir que no tiene corte de motor,
 * no ofrecer otra cosa parecida.
 */
const releDeCorte = info => !info ? null
  : (info.reles.find(r => r.tipo === 'engine_block') || null);

/**
 * Manda la orden de cambio de relé.
 *
 * `unit/change_relay` es un método RESTRINGIDO: si la clave no lo tiene habilitado,
 * Mapon responde 1006 "Method not available" (no es un fallo del coche ni de los
 * parámetros). Solo lo puede activar el soporte de Mapon sobre la API key.
 */
async function cambiarRele({ unitId, relayId, estado }) {
  try {
    return await pedirPost('unit/change_relay.json', { unit_id: unitId, relay_id: relayId, relay_state: estado ? 1 : 0 });
  } catch (e) {
    if (/1006|method not available/i.test(e.message)) {
      throw new Error('La API key NO tiene habilitado el corte de motor (unit/change_relay, error 1006 "Method not available"). ' +
        'Hay que pedirle a soporte de Mapon que active ese método para la clave; desde la app sí funciona porque usa otra vía.');
    }
    throw e;
  }
}

/**
 * Prueba el cambio de relé por POST y por GET y devuelve QUÉ respondió cada uno, sin
 * interpretar. Sirve para distinguir tres cosas que se confunden:
 *   · "Invalid request path"  → la ruta está mal escrita (no es el caso si sale 1006)
 *   · error de parámetros      → mandamos mal los datos
 *   · 1006 "Method not available" → la ruta existe y los datos están bien, pero la
 *     clave NO tiene permiso para ese método (es lo que hay que resolver en Mapon)
 */
async function probarRele({ unitId, relayId, estado }) {
  const params = { unit_id: unitId, relay_id: relayId, relay_state: estado ? 1 : 0 };
  const out = {};
  try { out.POST = { ok: true, respuesta: await pedirPost('unit/change_relay.json', params) }; }
  catch (e) { out.POST = { ok: false, error: e.message }; }
  const qs = Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  try { out.GET = { ok: true, respuesta: await pedir('unit/change_relay.json', qs) }; }
  catch (e) { out.GET = { ok: false, error: e.message }; }
  // Una ruta inventada, como control: si ESTA da un error distinto al de change_relay,
  // confirma que change_relay existe de verdad y que el problema es de permiso.
  try { out.rutaInventada = { ok: true, respuesta: await pedir('unit/no_existe_de_verdad.json', '') }; }
  catch (e) { out.rutaInventada = { ok: false, error: e.message }; }
  return out;
}

/**
 * Cambia el relé y CONFIRMA leyendo el estado real. Devuelve
 * { ok, antes, despues, confirmado, intentos }. `ok:false` con `confirmado:false`
 * significa que la orden salió pero el equipo no la aplicó (sin cobertura, p. ej.).
 */
async function cambiarReleConfirmado({ unitId, relayId, estado, intentos = 5, esperaMs = 2000 }) {
  const previo = await relesDeUnidad(unitId);
  const rPrev = (previo && previo.reles.find(r => String(r.relay_id) === String(relayId))) || null;
  await cambiarRele({ unitId, relayId, estado });
  for (let i = 1; i <= intentos; i++) {
    await new Promise(r => setTimeout(r, esperaMs));
    const ahora = await relesDeUnidad(unitId);
    const rAhora = (ahora && ahora.reles.find(x => String(x.relay_id) === String(relayId))) || null;
    // `info`: cómo estaba el coche al confirmarse (contacto, marcha). El fichaje
    // lo mira para no dejar un corte que ha entrado con el coche encendido.
    if (rAhora && !!rAhora.estado === !!estado) {
      return { ok: true, confirmado: true, intentos: i, antes: rPrev, despues: rAhora, info: ahora };
    }
    if (i === intentos) return { ok: false, confirmado: false, intentos: i, antes: rPrev, despues: rAhora, info: ahora };
  }
}

/**
 * Km recorridos por una unidad en una ventana, y cuántos de esos trayectos vienen
 * ya atribuidos a un conductor por la propia Mapon (include=driver_id). Lo segundo
 * es la comprobación de si Mapon SELLA el conductor en el histórico o lo resuelve
 * al vuelo: hasta saberlo, la atribución buena es la de nuestro libro de turnos.
 */
async function kmEnVentana({ unitId, fromTs, tillTs }) {
  const j = await pedir('route/list.json',
    `from=${encodeURIComponent(aUTC(new Date(fromTs * 1000)))}` +
    `&till=${encodeURIComponent(aUTC(new Date(tillTs * 1000)))}` +
    `&unit_id=${encodeURIComponent(unitId)}&include=driver_id`);
  const u = ((j.data && j.data.units) || [])[0] || {};
  let metros = 0, trayectos = 0, conConductor = 0;
  const driversVistos = new Set();
  (u.routes || []).forEach(rt => {
    if (rt.type !== 'route') return;
    metros += Number(rt.distance) || 0;
    trayectos++;
    const d = Number(rt.driver_id) || 0;
    if (d > 0) { conConductor++; driversVistos.add(d); }
  });
  return { km: Math.round(metros / 100) / 10, trayectos, conConductor, drivers: [...driversVistos] };
}

/**
 * Como kmEnVentana pero RECORTANDO al intervalo. route/list devuelve ENTERO
 * cualquier trayecto que toque la ventana, así que un tramo de conducción que
 * venía de antes contaba completo (caso 0348MMZ: "60,7 km en descanso" que en
 * realidad eran de toda la mañana; Mapon daba ~2 km reales tras las 11:41).
 * Aquí un trayecto solo aporta los metros de sus puntos GPS que caen dentro de
 * [fromTs, tillTs]:
 *   · trayecto entero dentro  → su odómetro Mapon (más fiel que la traza);
 *   · trayecto que cruza      → suma haversine de los segmentos interiores;
 *   · sin traza (raro)        → solo cuenta si EMPEZÓ dentro de la ventana.
 */
function haversineKmMapon(a, b) {
  const R = 6371, r = x => x * Math.PI / 180;
  const dlat = r(b.lat - a.lat), dln = r(b.lng - a.lng);
  const q = Math.sin(dlat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dln / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(q));
}

async function kmEnVentanaExacto({ unitId, fromTs, tillTs }) {
  const { trips } = await leerRecorridoUnidad({ unitId, fromTs, tillTs });
  let km = 0, trayectos = 0;
  for (const tr of trips) {
    const pts = tr.puntos || [];
    if (!pts.length) {
      if (tr.inicioTs != null && tr.inicioTs >= fromTs && tr.inicioTs <= tillTs) {
        km += (tr.distancia || 0) / 1000;
        if (tr.distancia > 0) trayectos++;
      }
      continue;
    }
    const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
    if (t0 >= fromTs && t1 <= tillTs) {           // entero dentro
      km += (tr.distancia || 0) / 1000;
      if (tr.distancia > 0) trayectos++;
      continue;
    }
    let dentro = 0;                                // cruza el borde: se recorta
    for (let i = 1; i < pts.length; i++) {
      if (pts[i - 1].t >= fromTs && pts[i].t <= tillTs) {
        dentro += haversineKmMapon(pts[i - 1], pts[i]);
      }
    }
    if (dentro > 0.05) trayectos++;
    km += dentro;
  }
  return { km: Math.round(km * 10) / 10, trayectos };
}

/** gmt de Mapon ('Y-m-d H:i:s' o ISO, siempre UTC) → unix segundos. */
function tsUTC(g) {
  let s = String(g == null ? '' : g).trim().replace(' ', 'T');
  if (!/[zZ]|[+-]\d\d:?\d\d$/.test(s)) s += 'Z';   // sin zona → es UTC
  const t = Date.parse(s);
  return isNaN(t) ? null : Math.floor(t / 1000);
}

/**
 * Recorrido punto a punto de UNA unidad (route/list con include=decoded_route).
 * Devuelve sus trayectos con la distancia Mapon (metros) y la traza GPS con hora,
 * para poder repartir cada metro según en qué estado estaba el conductor (BOLT).
 * `decoded_route` solo lo da Mapon pidiendo una única unidad, de ahí una llamada
 * por coche (pesado: se hace en el cron de la auditoría, no en cada consulta).
 *
 *   fromTs / tillTs   unix (segundos), UTC.
 */
async function leerRecorridoUnidad({ unitId, fromTs, tillTs }) {
  const from = aUTC(new Date(fromTs * 1000));
  const till = aUTC(new Date(tillTs * 1000));
  const json = await pedir('route/list.json',
    `from=${encodeURIComponent(from)}&till=${encodeURIComponent(till)}` +
    `&unit_id=${encodeURIComponent(unitId)}&include=decoded_route`);
  const u = ((json.data && json.data.units) || [])[0] || {};
  const trips = (u.routes || [])
    .filter(rt => rt.type === 'route')
    .map(rt => ({
      distancia: Number(rt.distance) || 0,               // metros (odómetro Mapon del tramo)
      inicioTs: rt.start && rt.start.time ? tsUTC(rt.start.time) : null,
      puntos: ((rt.decoded_route && rt.decoded_route.points) || [])
        .map(p => ({ t: tsUTC(p.gmt), lat: Number(p.lat), lng: Number(p.lng) }))
        .filter(p => p.t != null && Number.isFinite(p.lat) && Number.isFinite(p.lng))
    }));
  return { unitId, trips };
}

/**
 * Auditoría de combustible de toda la flota en una pasada:
 *   eventos  repostajes (subida de nivel) y caídas (bajada brusca: posible robo)
 *            de fuel/changes.json, con lugar y nivel previo.
 *   resumen  litros repostados/drenados/consumidos por unidad de fuel/summary.json.
 *
 * Cada dato viene por duplicado desde la fuente 'sensor' (varilla) y 'can'
 * (centralita). En turismos sin varillas la fuente real es el CAN, así que se
 * prefiere can y se cae a sensor si el CAN no trae nada.
 */
async function leerCombustible({ desde, hasta } = {}) {
  const { ini, fin } = resolverRango({ desde, hasta });
  const rango = `from=${encodeURIComponent(aUTC(ini))}&till=${encodeURIComponent(aUTC(fin))}`;
  const [cambios, resumenRaw, mapaUnidades] = await Promise.all([
    pedir('fuel/changes.json', rango),
    pedir('fuel/summary.json', rango),
    unidades()
  ]);

  const eventos = [];
  (cambios.data || []).forEach(u => {
    const unidad = mapaUnidades.get(u.unit_id) || {};
    const matricula = txt(u.number) || unidad.matricula || `#${u.unit_id}`;
    ['can', 'sensor'].forEach(fuente => {
      (u[fuente] || []).forEach(e => {
        const litros = Math.round((Number(e.fuel_change) || 0) * 10) / 10;
        if (!litros) return;
        const { fecha, hora, orden } = enLocal(e.gmt);
        eventos.push({
          unitId: u.unit_id,
          matricula,
          vehiculo: unidad.vehiculo || '—',
          tipo: litros > 0 ? 'repostaje' : 'caida',
          litros,
          nivelAntes: e.fuel_before != null ? Math.round(Number(e.fuel_before) * 10) / 10 : null,
          fecha, hora, orden,
          lat: e.lat != null ? Number(e.lat) : null,
          lng: e.lng != null ? Number(e.lng) : null,
          direccion: txt(e.address),
          fuente
        });
      });
    });
  });
  eventos.sort((a, b) => b.orden - a.orden);

  const num = v => (v == null || v === '' ? null : Math.round(Number(v) * 10) / 10);
  const resumen = (resumenRaw.data || []).map(u => {
    const can = u.can || {}, sensor = u.sensor || {};
    const conDatos = o => o && [o.fueled, o.total_consumed, o.drained, o.start, o.end]
      .some(v => v != null && v !== '');
    const fuente = conDatos(can) ? 'can' : (conDatos(sensor) ? 'sensor' : null);
    const d = fuente === 'can' ? can : sensor;
    const unidad = mapaUnidades.get(u.unit_id) || {};
    return {
      unitId: u.unit_id,
      matricula: unidad.matricula || `#${u.unit_id}`,
      vehiculo: unidad.vehiculo || '—',
      fuente,
      repostado: fuente ? num(d.fueled) : null,
      drenado: fuente ? num(d.drained) : null,
      consumido: fuente ? num(d.total_consumed) : null,
      consumoMedio: fuente ? num(d.avg_consumption) : null,
      medida: txt(u.fuel_consumption_measurement) || 'l/100km'
    };
  }).sort((a, b) => a.matricula.localeCompare(b.matricula));

  return { eventos, resumen, desde: aUTC(ini), hasta: aUTC(fin) };
}

// ============================================================
// UN REPOSTAJE, VISTO DESDE MAPON (22/10/2026) — SOLO LECTURA
// ============================================================
// Lo que necesita la auditoría de Combustible (modules/Combustible/
// combustible.auditoria.js) para un coche alrededor de una hora: el aforador,
// el gastado y los km, dónde estaba parado y dónde estaba en un instante. Todo
// son GET de lectura, de UNA unidad y en ventanas de pocos días (el tope de
// Mapon es 31). Lo que se sabe de cada serie, en docs/integraciones/Mapon.md,
// «Combustible». Las horas van y vienen en milisegundos UTC.

const rangoMs = (desdeMs, hastaMs) =>
  `from=${encodeURIComponent(aUTC(new Date(desdeMs)))}&till=${encodeURIComponent(aUTC(new Date(hastaMs)))}`;
// Una hora de Mapon que no se entiende es NaN, no 0: tsUTC da null, y null × 1000
// es 0, una lectura «de 1970» que pasaría todos los filtros de número.
const msUTC = g => { const s = tsUTC(g); return s == null ? NaN : s * 1000; };
const serieMs = arr => (arr || []).map(p => ({ t: msUTC(p.gmt), v: p.value })).filter(p => Number.isFinite(p.t));

/**
 * El nivel del depósito según el aforador (litros enteros): `fuel/data.json`,
 * con `unit_id` SIN corchetes. Los Ford mandan aquí ceros: su nivel va en %
 * por `nivelPorcentaje`.
 */
async function nivelDeposito(unitId, desdeMs, hastaMs) {
  const j = await pedir('fuel/data.json', `unit_id=${encodeURIComponent(unitId)}&${rangoMs(desdeMs, hastaMs)}`);
  return serieMs(j && j.data && j.data.can && j.data.can.values);
}

/** Lo que da `unit_data/can_period.json` de una unidad con esos `include`, por clave. */
async function canPeriodo(unitId, desdeMs, hastaMs, claves) {
  const j = await pedir('unit_data/can_period.json',
    `unit_id=${encodeURIComponent(unitId)}&${rangoMs(desdeMs, hastaMs)}&${incluir(...claves)}`);
  const u = ((j && j.data && j.data.units) || [])[0] || {};
  return Object.fromEntries(claves.map(k => [k, serieMs(u[k])]));
}

/** El nivel en % del depósito (los Ford Mondeo): `can_period` con `fuel_level`. */
async function nivelPorcentaje(unitId, desdeMs, hastaMs) {
  return (await canPeriodo(unitId, desdeMs, hastaMs, ['fuel_level'])).fuel_level;
}

/**
 * El gastado de la centralita (`total_fuel`, L acumulados: solo 38 Corolla) y el
 * odómetro (`total_distance`, km) en la misma llamada.
 */
async function gastadoYKm(unitId, desdeMs, hastaMs) {
  const r = await canPeriodo(unitId, desdeMs, hastaMs, ['total_fuel', 'total_distance']);
  return { gastado: r.total_fuel, km: r.total_distance };
}

/**
 * Las paradas de una unidad (`route/list.json`, lo que no es `route`): dónde y
 * de cuándo a cuándo estuvo parado. Una parada sin fin sigue abierta.
 *
 * `siguiente`: dónde y cuándo empezó la ruta que la sigue ({ t, lat, lng }), o
 * null si lo que viene detrás no es una ruta (la misma parada, partida a
 * medianoche) o no entra en lo pedido. Un coche aparcado arranca donde paró: si
 * la ruta empieza lejos, el coche se movió dentro de la «parada» y su GPS no lo
 * vio (combustible.auditoria, revisión del 26/10/2026).
 */
async function paradasUnidad(unitId, desdeMs, hastaMs) {
  const j = await pedir('route/list.json', `unit_id=${encodeURIComponent(unitId)}&${rangoMs(desdeMs, hastaMs)}`);
  const rutas = ((j && j.data && j.data.units && j.data.units[0]) || {}).routes || [];
  const orden = rutas.filter(r => r.start && Number.isFinite(msUTC(r.start.time)))
    .sort((a, b) => msUTC(a.start.time) - msUTC(b.start.time));
  return orden.map((r, i) => {
    if (r.type === 'route') return null;
    const sig = orden[i + 1];
    const siguiente = sig && sig.type === 'route' ? { t: msUTC(sig.start.time), lat: Number(sig.start.lat), lng: Number(sig.start.lng) } : null;
    return {
      desde: msUTC(r.start.time),
      hasta: r.end && r.end.time ? msUTC(r.end.time) : null,
      lat: Number(r.start.lat), lng: Number(r.start.lng),
      direccion: txt(r.start.address) || null,
      siguiente: siguiente && Number.isFinite(siguiente.lat) && Number.isFinite(siguiente.lng) ? siguiente : null,
    };
  }).filter(p => p && Number.isFinite(p.desde) && Number.isFinite(p.lat) && Number.isFinite(p.lng));
}

/**
 * Dónde estaba una unidad en un instante: `unit_data/history_point.json` con
 * `include[]=position` y nada más (con otros `include` contesta «Invalid or
 * missing include»). Ojo: devuelve el punto MÁS CERCANO, que puede ser de
 * después; su hora viene en `t`. → { t, lat, lng } o null.
 */
async function posicionEn(unitId, ms) {
  const j = await pedir('unit_data/history_point.json',
    `unit_id=${encodeURIComponent(unitId)}&datetime=${encodeURIComponent(aUTC(new Date(ms)))}&include[]=position`);
  const p = ((j && j.data && j.data.units && j.data.units[0]) || {}).position;
  if (!p || !p.value) return null;
  const lat = Number(p.value.lat), lng = Number(p.value.lng);
  // La isla nula: un GPS sin cobertura no manda «no sé», manda 0,0.
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return null;
  const t = msUTC(p.gmt);
  return Number.isFinite(t) ? { t, lat, lng } : null;
}

/**
 * EL RECORRIDO DE UNA UNIDAD alrededor de una hora: sus trayectos y sus paradas
 * (`route/list.json` con `include=driver_id`), en orden, con la dirección y el
 * conductor que Mapon atribuyó a cada trayecto. Lo usa «¿Quién tenía el
 * coche?» (Administración, 02/12/2026). Una sola llamada de lectura.
 * → [{ tipo: 'ruta'|'parada', desde, hasta (ms UTC; null si sigue), metros,
 *      driverId, inicio: { lat, lng, direccion }, fin: { … } | null }]
 */
async function recorridoUnidad(unitId, desdeMs, hastaMs) {
  const j = await pedir('route/list.json', `unit_id=${encodeURIComponent(unitId)}&${rangoMs(desdeMs, hastaMs)}&include=driver_id`);
  const rutas = ((j && j.data && j.data.units && j.data.units[0]) || {}).routes || [];
  const punto = p => {
    if (!p) return null;
    const lat = Number(p.lat), lng = Number(p.lng);
    const vale = Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0);   // la isla nula
    return { lat: vale ? lat : null, lng: vale ? lng : null, direccion: txt(p.address) || null };
  };
  return rutas
    .filter(r => r.start && Number.isFinite(msUTC(r.start.time)))
    .map(r => ({
      tipo: r.type === 'route' ? 'ruta' : 'parada',
      desde: msUTC(r.start.time),
      hasta: r.end && r.end.time && Number.isFinite(msUTC(r.end.time)) ? msUTC(r.end.time) : null,
      metros: r.type === 'route' ? Math.round(Number(r.distance) || 0) : 0,
      driverId: r.driver_id != null && r.driver_id !== '' ? String(r.driver_id) : null,
      inicio: punto(r.start),
      fin: r.type === 'route' ? punto(r.end) : null,
    }))
    .sort((a, b) => a.desde - b.desde);
}

/** La capacidad del depósito si está puesta en Mapon (`fuel_tank`; el 22/10/2026, solo el 3035LTX). */
async function capacidadDeposito(unitId) {
  const j = await pedir('unit/list.json', `unit_id=${encodeURIComponent(unitId)}&include[]=fuel_tank`);
  const u = ((j && j.data && j.data.units) || [])[0] || {};
  const v = u.fuel_tank && Number(u.fuel_tank.total_vol);
  return Number.isFinite(v) && v > 0 ? v : null;
}

/** Setups configurados en Mapon (diagnóstico: con qué límite está avisando). */
async function listarSetups() {
  const r = await fetchMapon(`${API}/alert/list_setups.json?key=${KEY}`);
  const json = await r.json();
  return (json.setups || []).map(s => ({
    setupId: s.setup_id,
    tipo: s.alert_type,
    titulo: s.title,
    activo: !!s.active,
    caducado: !!s.expired
  }));
}

module.exports = {
  TIPOS, UMBRAL, MAX_DIAS,
  leerAlertas, leerAlertasCrudas, listarSetups,
  leerCombustible, leerRecorridoUnidad,
  nivelDeposito, nivelPorcentaje, gastadoYKm, paradasUnidad, posicionEn, capacidadDeposito, recorridoUnidad,
  unidadPorMatricula, elegirEquipo, tieneReleCorte, listarConductores, crearConductor,
  asignarConductor, desasignarConductor, conductoresDeUnidad, unidadDeConductor, kmEnVentana, kmEnVentanaExacto,
  comandosDisponibles, ejecutarComando, ejecutarComandoSeguro, olvidarCatalogo,
  relesDeFlota, relesDeUnidad, releDeCorte, contactoPuesto, cambiarRele, cambiarReleConfirmado, crudoUnidad, probarRele,
  unidades, parseFecha, parseValor, normalizar,
  disponible, estadoCaida,
  // ¿Hay clave? Sin MAPON_API_KEY no se llama a Mapon (el resto del sistema sigue).
  configurado: () => !!KEY,
};
