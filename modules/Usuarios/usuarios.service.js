// ============================================================
// USUARIOS — cuentas de acceso, ya en PostgreSQL (adiós a la hoja USUARIOS)
// ============================================================
// No hay auto-registro: SOLO el superadmin crea usuarios. Al crear uno se genera
// una contraseña PROVISIONAL que se envía por correo; en su primer acceso la
// plataforma le obliga a poner la suya. Las contraseñas van HASHEADAS (scrypt,
// irreversible); la del BUZÓN de correo va CIFRADA (AES, reversible) porque hay
// que poder usarla contra el SMTP.
//
// La API es LA MISMA que tenía la versión de hoja (por email, con `debe_cambiar`
// como 'si'/'' y las fechas como texto dd/mm/aaaa hh:mm): login, configuración y
// correo no se enteran del cambio. Lo nuevo: cada usuario trae su `id` de la
// base (por fin las acciones se firman) y al crearlo se le siembran los permisos
// típicos de su rol (services/permisos.js), que luego se afinan en /usuarios.

const crypto = require('crypto');
const cripto = require('../../services/cripto');   // cifrado reversible (AES) para la contraseña de correo
const db = require('../../services/db');
const libro = require('../../services/libro');   // firma de lo que cambia en `usuario` (db/248)
const permisos = require('../../services/permisos');

const TZ = 'Europe/Madrid';
const ESTADOS_U = { PROVISIONAL: 'provisional', ACTIVO: 'activo', BLOQUEADO: 'bloqueado' };

// ── LOS ROLES SALEN DE LA BASE ──────────────────────────────────────────────
// Antes eran una lista escrita a mano aquí (`['superadmin','desarrollador',
// 'oficina','trafico']`) y otra copia con sus nombres bonitos en cada vista.
// Añadir un rol obligaba a acordarse de los tres sitios, y el que se olvidara
// dejaba un rol que existe en la tabla pero que nadie puede elegir.
//
// Con caché corta porque esto se pregunta en cada carga de /usuarios y la
// tabla cambia una vez al año.
const TTL_ROLES = 60 * 1000;
let cacheRoles = null;

async function roles() {
  if (cacheRoles && Date.now() - cacheRoles.ts < TTL_ROLES) return cacheRoles.lista;
  const r = await db.consulta('SELECT codigo, etiqueta, acceso_total FROM rol ORDER BY id');
  const lista = r.rows.map(x => ({ codigo: x.codigo, etiqueta: x.etiqueta, accesoTotal: !!x.acceso_total }));
  cacheRoles = { lista, ts: Date.now() };
  return lista;
}

/** ¿Existe ese rol? Lo que sustituye a `ROLES.includes(...)`. */
async function esRol(codigo) {
  return (await roles()).some(r => r.codigo === codigo);
}

function fmt(ts) {
  if (!ts) return '';
  const p = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
  }).formatToParts(new Date(ts));
  const g = t => (p.find(x => x.type === t) || {}).value || '';
  return `${g('day')}/${g('month')}/${g('year')} ${g('hour')}:${g('minute')}`;
}

// ── Hashing de contraseñas (scrypt nativo; el formato "saltHex:hashHex" es el
// de siempre, así que los hashes migrados de la hoja siguen valiendo) ─────────
function hashPassword(pwd) {
  const salt = crypto.randomBytes(16);
  const dk = crypto.scryptSync(String(pwd), salt, 32);
  return salt.toString('hex') + ':' + dk.toString('hex');
}
function verificarHash(pwd, almacenado) {
  const [saltHex, hashHex] = String(almacenado || '').split(':');
  if (!saltHex || !hashHex) return false;
  let dk;
  try { dk = crypto.scryptSync(String(pwd), Buffer.from(saltHex, 'hex'), 32); }
  catch (_) { return false; }
  const guardado = Buffer.from(hashHex, 'hex');
  return guardado.length === dk.length && crypto.timingSafeEqual(guardado, dk);
}

// Contraseña provisional legible (sin caracteres ambiguos: 0/O, 1/I/L).
function generarPasswordProvisional() {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const b = crypto.randomBytes(9);
  let s = '';
  for (let i = 0; i < 9; i++) s += abc[b[i] % abc.length];
  return `${s.slice(0, 3)}-${s.slice(3, 6)}-${s.slice(6, 9)}`;
}

const normalizarEmail = e => String(e || '').trim().toLowerCase();
const esEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizarEmail(e));

// ── Lectura ─────────────────────────────────────────────────────────────────
const SELECT = `
  SELECT u.id, u.email, u.nombre, COALESCE(u.apellidos, '') AS apellidos,
         COALESCE(u.telefono, '') AS telefono, r.codigo AS rol, r.acceso_total,
         u.pass_hash AS hash, u.estado, u.debe_cambiar,
         COALESCE(u.token_reset, '') AS token_reset, u.token_expira,
         convert_from(COALESCE(u.pass_correo_cifrada, ''::bytea), 'UTF8') AS pass_correo,
         COALESCE(u.tema, '') AS tema,
         u.ficha_obligatorio, u.ficha_coche, u.sesiones_desde,
         COALESCE(cp.email, '') AS creado_por,
         u.creado_at, u.ultimo_acceso
    FROM usuario u
    JOIN rol r ON r.id = u.rol_id
    LEFT JOIN usuario cp ON cp.id = u.creado_por`;

function aObjeto(x) {
  if (!x) return null;
  return {
    id: Number(x.id),
    email: x.email, nombre: x.nombre, apellidos: x.apellidos, telefono: x.telefono,
    rol: x.rol, accesoTotal: !!x.acceso_total,
    hash: x.hash, estado: x.estado,
    debe_cambiar: x.debe_cambiar ? 'si' : '',
    token_reset: x.token_reset || '',
    token_expira: x.token_expira ? String(new Date(x.token_expira).getTime()) : '',
    pass_correo: x.pass_correo || '', tema: x.tema || '',
    // Si esta persona tiene que fichar su jornada. Se elige una a una.
    fichaObligatorio: !!x.ficha_obligatorio,
    // Si puede coger un coche por WhatsApp: un VIAJE que suelta el motor al
    // empezar y lo bloquea al terminar (db/148). No es fichar la jornada.
    fichaCoche: !!x.ficha_coche,
    // Corte de sesiones: las emitidas antes de esta marca ya no valen.
    sesionesDesde: x.sesiones_desde ? new Date(x.sesiones_desde).getTime() : null,
    creado_por: x.creado_por || '',
    fecha_creacion: fmt(x.creado_at), ultimo_acceso: fmt(x.ultimo_acceso),
  };
}

async function leerUsuarios() {
  const r = await db.consulta(SELECT + ' ORDER BY u.creado_at');
  return { lista: r.rows.map(aObjeto), filas: r.rows.length };
}

async function buscarUsuario(email) {
  const e = normalizarEmail(email);
  if (!e) return null;
  const r = await db.consulta(SELECT + ' WHERE lower(u.email) = $1', [e]);
  return aObjeto(r.rows[0]);
}

/**
 * El usuario que tiene ESTE telefono, o null.
 *
 * Por los ULTIMOS NUEVE digitos, como en el resto del sistema: el mismo numero
 * esta escrito de cuatro maneras distintas (con +34, con 0034, con espacios) y
 * comparar cadenas enteras solo acierta por casualidad.
 *
 * La usa el fichaje por WhatsApp para saber a quien esta saludando cuando quien
 * ficha no es un conductor sino alguien de oficina.
 */
async function buscarUsuarioPorTelefono(telefono) {
  const t9 = String(telefono == null ? '' : telefono).replace(/\D/g, '').slice(-9);
  if (t9.length !== 9) return null;
  const r = await db.consulta(
    SELECT + " WHERE right(regexp_replace(COALESCE(u.telefono, ''), '[^0-9]', '', 'g'), 9) = $1"
    + ' ORDER BY u.id LIMIT 1', [t9]);
  return aObjeto(r.rows[0]);
}

/**
 * El mismo usuario, pero buscado por id.
 *
 * Hace falta porque la sesion lleva el id, no el email: pedirlo por email
 * obligaria a quien ya tiene el id a dar un rodeo. Se cachea unos segundos
 * porque la barra de fichaje lo pregunta en CADA pantalla.
 */
const _porId = new Map();
const TTL_POR_ID = 20 * 1000;
async function buscarUsuarioPorId(id) {
  const k = Number(id);
  if (!Number.isInteger(k) || k <= 0) return null;
  const c = _porId.get(k);
  if (c && c.hasta > Date.now()) return c.u;
  const r = await db.consulta(SELECT + ' WHERE u.id = $1', [k]);
  const u = aObjeto(r.rows[0]);
  _porId.set(k, { u, hasta: Date.now() + TTL_POR_ID });
  return u;
}

/** Olvida lo cacheado de alguien. Lo llama quien acaba de cambiarle algo. */
const olvidarUsuario = id => _porId.delete(Number(id));

async function rolId(codigo) {
  const r = await db.consulta('SELECT id FROM rol WHERE codigo = $1', [codigo]);
  if (!r.rows.length) throw new Error(`Rol no válido: "${codigo}"`);
  return r.rows[0].id;
}

// ── El libro de auditoría (db/248) ─────────────────────────────────────────
// Desde la 248 la tabla `usuario` está bajo el libro: cada alta y cada cambio
// (el rol, el estado, la contraseña, cortar sesiones…) deja su fila. Las
// escrituras de aquí aceptan una FIRMA opcional — { usuarioId, origen } — para
// que esa fila diga quién lo hizo y desde dónde; sin firma se apunta igual,
// pero «sin decir». Quien llama la saca de la sesión, nunca del cuerpo de la
// petición. Lo que no deja fila (el último acceso, el tema, las ayudas, la
// contraseña del correo) no hace falta firmarlo.
const escribir = (firma, sql, vals) => (firma
  ? libro.conFirma(firma, cli => cli.query(sql, vals))
  : db.consulta(sql, vals));

/** Da de alta un usuario y devuelve { usuario, passwordProvisional } (para el correo). */
async function crearUsuario({ email, nombre, apellidos, telefono, rol, creado_por }, firma = null) {
  const e = normalizarEmail(email);
  if (!esEmail(e)) throw new Error('Email no válido');
  if (!await esRol(rol)) throw new Error(`Rol no válido: "${rol}"`);
  if (!String(nombre || '').trim()) throw new Error('Falta el nombre');
  if (await buscarUsuario(e)) throw new Error('Ya existe un usuario con ese email');

  const provisional = generarPasswordProvisional();
  const creador = await buscarUsuario(creado_por);
  const r = await escribir(firma,
    `INSERT INTO usuario (email, nombre, apellidos, telefono, rol_id, pass_hash, estado, debe_cambiar, creado_por)
     VALUES ($1, $2, $3, $4, $5, $6, 'provisional', TRUE, $7)
     RETURNING id`,
    [e, String(nombre).trim(), String(apellidos || '').trim() || null,
     String(telefono || '').trim() || null, await rolId(rol),
     hashPassword(provisional), creador ? creador.id : null]);
  // Los permisos típicos de su rol, para que entre viendo lo que le toca; luego
  // se afinan uno a uno desde /usuarios.
  await permisos.sembrar(r.rows[0].id, rol, { usuarioMod: creador ? creador.id : null });
  return { usuario: await buscarUsuario(e), passwordProvisional: provisional };
}

// Qué campos del objeto "estilo hoja" van a qué columnas.
const CAMPO_COL = {
  nombre: 'nombre', apellidos: 'apellidos', telefono: 'telefono',
  hash: 'pass_hash', estado: 'estado', tema: 'tema', ayudas: 'ayudas', token_reset: 'token_reset',
};

/** Aplica cambios a un usuario existente (por email) y devuelve el actualizado. */
async function actualizarUsuario(email, cambios = {}, firma = null) {
  const e = normalizarEmail(email);
  const u = await buscarUsuario(e);
  if (!u) throw new Error('No existe ese usuario');

  const sets = [], vals = [];
  const pon = (col, v) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
  for (const [k, col] of Object.entries(CAMPO_COL)) {
    if (k in cambios) pon(col, cambios[k] === '' ? null : cambios[k]);
  }
  if ('rol' in cambios) pon('rol_id', await rolId(cambios.rol));
  if ('debe_cambiar' in cambios) pon('debe_cambiar', cambios.debe_cambiar === 'si' || cambios.debe_cambiar === true);
  if ('token_expira' in cambios) pon('token_expira', cambios.token_expira ? new Date(Number(cambios.token_expira)) : null);
  if ('pass_correo' in cambios) pon('pass_correo_cifrada', cambios.pass_correo ? Buffer.from(String(cambios.pass_correo), 'utf8') : null);
  if ('ultimo_acceso' in cambios) pon('ultimo_acceso', new Date());

  if (sets.length) {
    vals.push(u.id);
    await escribir(firma, `UPDATE usuario SET ${sets.join(', ')} WHERE id = $${vals.length}`, vals);
  }
  return buscarUsuario(e);
}

/** Fija la contraseña definitiva del usuario (primer acceso o cambio). */
async function fijarPassword(email, nueva, firma = null) {
  const pwd = String(nueva || '');
  if (pwd.length < 8) throw new Error('La contraseña debe tener al menos 8 caracteres');
  return actualizarUsuario(email, {
    hash: hashPassword(pwd), estado: ESTADOS_U.ACTIVO,
    debe_cambiar: '', token_reset: '', token_expira: ''
  }, firma);
}

// «Olvidé mi contraseña» manda una contraseña PROVISIONAL por correo y obliga a
// cambiarla al entrar (`auth.controller`). El token de reseteo que había aquí
// (generarTokenReset / tokenResetValido) no lo usaba nadie y se quitó el
// 01/10/2026; `fijarPassword` sigue vaciando `token_reset` por si queda alguno.

async function registrarAcceso(email) {
  try { await actualizarUsuario(email, { ultimo_acceso: true }); } catch (_) {}
}

// ── La fecha de nacimiento (db/204) ─────────────────────────────────────────
// Para felicitar el cumpleaños a la gente de oficina (15/10/2026). Va en
// consultas APARTE y no en el SELECT general, que es el del inicio de sesión:
// si el código llega antes que la migración, nadie se queda sin entrar.

/** Su fecha de nacimiento, 'AAAA-MM-DD' o null. Sin la migración, null. */
async function fechaNacimientoDe(id) {
  try {
    const r = await db.consulta(
      `SELECT to_char(fecha_nacimiento, 'YYYY-MM-DD') AS f FROM usuario WHERE id = $1`, [Number(id)]);
    return (r.rows[0] || {}).f || null;
  } catch (e) {
    if (e.code === '42703') return null;   // sin db/204
    throw e;
  }
}

/**
 * Pone (o borra, con vacío) la fecha de nacimiento de alguien. 'AAAA-MM-DD'.
 * Entre 16 y 90 años: lo de fuera es una fecha mal tecleada.
 */
async function ponerFechaNacimiento(id, iso, firma = null) {
  const v = String(iso || '').trim();
  let fecha = null;
  if (v) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error('La fecha de nacimiento va como dd/mm/aaaa');
    const d = new Date(v + 'T12:00:00Z');
    if (isNaN(d) || d.toISOString().slice(0, 10) !== v) throw new Error('Esa fecha de nacimiento no existe');
    const hoy = new Date();
    const anios = (hoy - d) / (365.25 * 86400000);
    if (anios < 16 || anios > 90) throw new Error('Revisa la fecha de nacimiento: el año no parece el bueno');
    fecha = v;
  }
  try {
    await escribir(firma, 'UPDATE usuario SET fecha_nacimiento = $2 WHERE id = $1', [Number(id), fecha]);
  } catch (e) {
    if (e.code === '42703') throw new Error('Todavía no se puede guardar: falta aplicar la migración db/204');
    throw e;
  }
  return fecha;
}

// ── Contraseña de correo del usuario (CIFRADA, reversible) ──────────────────
async function guardarPassCorreo(email, passPlano) {
  const p = String(passPlano || '');
  if (!p) throw new Error('La contraseña de correo está vacía');
  if (!cripto.configurada()) throw new Error('Falta CRED_KEY en el servidor para cifrar la contraseña de correo');
  return actualizarUsuario(email, { pass_correo: cripto.cifrar(p) });
}
function descifrarPassCorreo(u) {
  return (u && u.pass_correo) ? cripto.descifrar(u.pass_correo) : null;
}
const tienePassCorreo = u => !!(u && u.pass_correo);


// ── Quién ficha ────────────────────────────────────────────────────────────
/**
 * Marca (o desmarca) que esta persona tiene que fichar su jornada.
 *
 * Va por usuario y no por rol a propósito: en cuanto haya un jefe de tráfico que
 * sí ficha y otro que no, la regla del rol se rompe y hay que inventar
 * excepciones. Aquí lo decide una persona marcando una casilla.
 */
async function fijarFichaObligatorio(id, debe, firma = null) {
  const r = await escribir(firma,
    'UPDATE usuario SET ficha_obligatorio = $2 WHERE id = $1 RETURNING email',
    [Number(id), !!debe]);
  if (!r.rowCount) throw new Error('No existe ese usuario');
  // Sin esto, la barra de fichaje tardaria hasta 20 s en enterarse de que a
  // alguien le acaban de activar el fichaje, y pareceria que no funciona.
  olvidarUsuario(id);
  return buscarUsuario(r.rows[0].email);
}

// ── LA FECHA DE ALTA (db/263, 17/11/2026) ────────────────────────────────────
// Desde cuándo trabaja en Telecab: desde ahí genera vacaciones (Mis vacaciones).
// La pone quien tiene la llave de Usuarios y permisos. VA APARTE DEL SELECT de
// siempre a propósito: ese lo usa el inicio de sesión, y si la columna aún no
// existe (la migración sin aplicar) nadie podría entrar. Aquí, sin la columna,
// se dice que falta la migración y ya.
const FALTA_ALTA = e => e && e.code === '42703' && /fecha_alta/.test(e.message || '');

/** Las fechas de alta de todos: { porId: Map(id → 'AAAA-MM-DD'), sinMigracion }. */
async function fechasDeAlta() {
  try {
    const r = await db.consulta(`SELECT id, to_char(fecha_alta, 'YYYY-MM-DD') AS alta FROM usuario WHERE fecha_alta IS NOT NULL`);
    return { porId: new Map(r.rows.map(x => [Number(x.id), x.alta])), sinMigracion: false };
  } catch (e) {
    if (FALTA_ALTA(e)) return { porId: new Map(), sinMigracion: true };
    throw e;
  }
}

/** Pone (o quita, con null) la fecha de alta de una persona. → 'AAAA-MM-DD' o null. */
async function fijarFechaAlta(id, fecha, firma = null) {
  const f = fecha == null || fecha === '' ? null : String(fecha).trim();
  if (f !== null && !/^\d{4}-\d{2}-\d{2}$/.test(f)) throw new Error('La fecha de alta va como día (aaaa-mm-dd)');
  if (f !== null && (f < '2000-01-01' || f > '2100-12-31')) throw new Error('Esa fecha de alta no tiene sentido');
  try {
    const r = await escribir(firma,
      `UPDATE usuario SET fecha_alta = $2::date WHERE id = $1 RETURNING to_char(fecha_alta, 'YYYY-MM-DD') AS alta`, [Number(id), f]);
    if (!r.rowCount) throw new Error('No existe ese usuario');
    return r.rows[0].alta || null;
  } catch (e) {
    if (FALTA_ALTA(e)) throw new Error('Falta aplicar la migración db/263 (la fecha de alta)');
    throw e;
  }
}

/**
 * Marca (o desmarca) que esta persona puede coger un coche por WhatsApp.
 *
 * Es el fichaje de COCHE, no el de la jornada: escribe al bot, dice la
 * matrícula, se le suelta el motor y al terminar se bloquea (db/148). Se da
 * persona a persona, como el otro.
 */
async function fijarFichaCoche(id, puede, firma = null) {
  const r = await escribir(firma,
    'UPDATE usuario SET ficha_coche = $2 WHERE id = $1 RETURNING email',
    [Number(id), !!puede]);
  if (!r.rowCount) throw new Error('No existe ese usuario');
  olvidarUsuario(id);
  // El bot guarda unos segundos quién participa: se le dice que lo olvide para
  // que el cambio valga desde el siguiente mensaje.
  try { require('../../services/fichaje').olvidar(); } catch (_) { /* caduca solo en 20 s */ }
  return buscarUsuario(r.rows[0].email);
}

/** Los que tienen que fichar. Pocos, y con índice propio. */
async function losQueFichan() {
  const r = await db.consulta(`
    SELECT u.id, u.email, btrim(u.nombre || ' ' || COALESCE(u.apellidos, '')) AS nombre, r.codigo AS rol
      FROM usuario u JOIN rol r ON r.id = u.rol_id
     WHERE u.ficha_obligatorio AND u.estado <> 'bloqueado'
     ORDER BY nombre`);
  return r.rows.map(x => ({ ...x, id: Number(x.id) }));
}

// ── Cortar sesiones ────────────────────────────────────────────────────────
/**
 * Invalida TODAS las sesiones abiertas de un usuario, aquí y ahora.
 *
 * Hace falta porque la sesión es una cookie firmada que el servidor no consulta
 * contra la base: mientras la firma sea válida, se entra. Con sesiones de 12 h
 * eso se aguantaba; con una de 30 días, bloquear a alguien no haría nada durante
 * un mes.
 *
 * No se guardan sesiones en ningún sitio: se guarda LA FECHA DEL CORTE, y toda
 * cookie emitida antes deja de valer. Una columna en vez de una tabla.
 */
async function cortarSesiones(id, firma = null) {
  const r = await escribir(firma,
    'UPDATE usuario SET sesiones_desde = now() WHERE id = $1 RETURNING email, sesiones_desde',
    [Number(id)]);
  if (!r.rowCount) throw new Error('No existe ese usuario');
  console.log(`🔒 [USUARIOS] Sesiones cortadas para ${r.rows[0].email}`);
  return { email: r.rows[0].email, desde: new Date(r.rows[0].sesiones_desde).getTime() };
}

/**
 * ¿Sigue valiendo una sesión emitida en `iat` para el usuario `id`?
 *
 * Se cachea unos segundos porque esto se pregunta en CADA petición de una sesión
 * larga. El corte no es instantáneo al segundo, pero sí en menos de un minuto,
 * que para echar a alguien del sistema es de sobra — y evita una consulta por
 * cada imagen que pida el navegador.
 */
const _corte = new Map();   // id -> { valor, hasta }
const TTL_CORTE = 30 * 1000;

async function sesionSigueValiendo(id, iat) {
  if (!id || !iat) return true;
  const k = Number(id);
  const ahora = Date.now();
  let c = _corte.get(k);
  if (!c || c.hasta < ahora) {
    const r = await db.consulta('SELECT sesiones_desde FROM usuario WHERE id = $1', [k]);
    const v = r.rows[0] && r.rows[0].sesiones_desde ? new Date(r.rows[0].sesiones_desde).getTime() : 0;
    c = { valor: v, hasta: ahora + TTL_CORTE };
    _corte.set(k, c);
  }
  return iat >= c.valor;
}

/** Olvida lo cacheado de alguien: lo llama quien acaba de cortarle la sesión. */
const olvidarCorte = id => _corte.delete(Number(id));

// ── EL CORREO DE ACCESO (alta y contraseña restablecida) ───────────────────
// El que manda /usuarios al crear una cuenta o al restablecer su contraseña,
// con la provisional dentro. Vive aquí para que la pantalla y la IA (etapa 2,
// db/328) manden el MISMO texto. → { enviado, motivo? } (el de services/correo:
// nunca lanza; en pruebas no sale a nadie).
async function mandarAcceso(tipo, { email, nombre, provisional }) {
  const correo = require('../../services/correo');
  if (tipo === 'alta') {
    return correo.enviarCorreo({
      to: email, subject: 'Acceso a la plataforma Telecab',
      text: `Hola ${nombre},\n\nSe ha creado tu acceso a la plataforma Telecab.\n\nUsuario: ${email}\nContraseña provisional: ${provisional}\n\nEntra y el sistema te pedirá crear tu propia contraseña.`,
    });
  }
  if (tipo === 'reset') {
    return correo.enviarCorreo({
      to: email, subject: 'Nueva contraseña provisional — Telecab',
      text: `Se ha restablecido el acceso de ${email}.\n\nContraseña provisional: ${provisional}\n\nEntra y el sistema te pedirá crear una nueva.`,
    });
  }
  throw new Error(`Correo de acceso desconocido: «${tipo}»`);
}

// ── LAS REGLAS DE /usuarios, SIN ESCRIBIR (la IA, etapa 2, db/328) ─────────
// La IA PREPARA un cambio de cuentas, se lo enseña a quien la usa y solo se
// hace cuando esa persona lo confirma. Para enseñarlo hay que saber si saldría
// bien: estas funciones repiten, con los mismos mensajes, las reglas que
// usuarios.controller.js mira antes de escribir. `gestor` = { usuarioId, rol }
// de quien hace el cambio (de su sesión o de su pase, nunca de lo que pida la
// IA). Solo leen. Las tres reglas de quien entra por la llave '/usuarios' sin
// ser el desarrollador (db/168):
//   · no da el rol de desarrollador;
//   · no toca la cuenta del desarrollador (rol, estado, contraseña, sesiones,
//     permisos): no puede dejar el sistema sin quien lo mantiene;
//   · no se quita a sí mismo la llave '/usuarios' (se quedaría fuera).

const esDesarrolladorGestor = gestor => !!gestor && gestor.rol === 'desarrollador';

/** ¿Puede gestionar usuarios? El desarrollador, o quien tiene la llave '/usuarios' DE VERDAD (el superadmin no por serlo). */
async function puedeGestionarUsuarios(gestor) {
  if (esDesarrolladorGestor(gestor)) return true;
  const id = Number(gestor && gestor.usuarioId);
  if (!Number.isInteger(id) || id <= 0) return false;
  try { return (await permisos.clavesDe(id)).has('/usuarios'); } catch (_) { return false; }
}

/** La cuenta de la que se habla, por su id, o el error de la pantalla. */
async function cuentaDe(usuarioId) {
  const id = Number(usuarioId);
  const u = Number.isInteger(id) && id > 0 ? (await leerUsuarios()).lista.find(x => x.id === id) : null;
  if (!u) throw new Error('No existe ese usuario');
  return u;
}

function noDaDesarrollador(gestor, rol) {
  if (!esDesarrolladorGestor(gestor) && rol === 'desarrollador') throw new Error('El rol de desarrollador solo lo da el desarrollador.');
}
function noEsDelDesarrollador(gestor, objetivo) {
  if (!esDesarrolladorGestor(gestor) && objetivo && objetivo.rol === 'desarrollador') {
    throw new Error('Esa es la cuenta del desarrollador: solo la toca él.');
  }
}

/** Crear una cuenta: lo que exigen la pantalla y crearUsuario. → los datos limpios. */
async function comprobarAlta({ email, nombre, apellidos, telefono, rol } = {}, gestor) {
  if (!String(apellidos || '').trim()) throw new Error('Faltan los apellidos');
  if (!String(telefono || '').trim()) throw new Error('Falta el teléfono');
  noDaDesarrollador(gestor, rol);
  const e = normalizarEmail(email);
  if (!esEmail(e)) throw new Error('Email no válido');
  if (!await esRol(rol)) throw new Error(`Rol no válido: "${rol}"`);
  if (!String(nombre || '').trim()) throw new Error('Falta el nombre');
  if (await buscarUsuario(e)) throw new Error('Ya existe un usuario con ese email');
  return { email: e, nombre: String(nombre).trim(), apellidos: String(apellidos).trim(), telefono: String(telefono).trim(), rol };
}

/** Cambiar el rol. → { objetivo, rol (el nuevo, de la tabla), siembra (si pierde el acceso total y le toca la matriz de su rol) } */
async function comprobarRol(usuarioId, rol, gestor) {
  const lista = await roles();
  const nuevo = lista.find(r => r.codigo === rol);
  if (!nuevo) throw new Error(`Rol no válido: "${rol}"`);
  noDaDesarrollador(gestor, rol);
  const objetivo = await cuentaDe(usuarioId);
  noEsDelDesarrollador(gestor, objetivo);
  if (esDesarrolladorGestor(gestor) && objetivo.id === Number(gestor.usuarioId) && rol !== 'desarrollador') {
    throw new Error('No puedes quitarte a ti mismo el rol de desarrollador');
  }
  if (objetivo.rol === rol) throw new Error(`Ya tiene el rol «${nuevo.etiqueta}»`);
  return { objetivo, rol: nuevo, siembra: objetivo.accesoTotal && !nuevo.accesoTotal };
}

/** Bloquear o activar. → { objetivo, estado } */
async function comprobarEstado(usuarioId, estado, gestor) {
  const objetivo = await cuentaDe(usuarioId);
  const e = estado === 'bloqueado' ? ESTADOS_U.BLOQUEADO : ESTADOS_U.ACTIVO;
  noEsDelDesarrollador(gestor, objetivo);
  if (objetivo.id === Number(gestor && gestor.usuarioId) && e === ESTADOS_U.BLOQUEADO) throw new Error('No puedes desactivarte a ti mismo');
  // Nunca dejar el sistema sin nadie con acceso total activo.
  if (e === ESTADOS_U.BLOQUEADO && objetivo.accesoTotal) {
    const { lista } = await leerUsuarios();
    if (lista.filter(u => u.accesoTotal && u.estado !== ESTADOS_U.BLOQUEADO).length <= 1) throw new Error('Debe quedar al menos un administrador activo');
  }
  // La pantalla lo deja pasar sin más; aquí se dice, para no confirmar un cambio que no cambia nada.
  if (e === ESTADOS_U.BLOQUEADO && objetivo.estado === ESTADOS_U.BLOQUEADO) throw new Error('Ya está bloqueado');
  if (e === ESTADOS_U.ACTIVO && objetivo.estado === ESTADOS_U.ACTIVO) throw new Error('Ya está activo');
  return { objetivo, estado: e };
}

/** Restablecer la contraseña o cerrar sus sesiones: la cuenta existe y no es la del desarrollador. → objetivo */
async function comprobarCuentaAjena(usuarioId, gestor) {
  const objetivo = await cuentaDe(usuarioId);
  noEsDelDesarrollador(gestor, objetivo);
  return objetivo;
}

/**
 * Los permisos de una cuenta, con lo que se da y lo que se quita. → { objetivo,
 * antes, claves (la lista final, como la guarda permisos.guardar), dadas,
 * quitadas }. Las de una sola persona que ya tiene otra se dicen aquí, con quién.
 */
async function comprobarPermisos(usuarioId, { dar = [], quitar = [] } = {}, gestor) {
  const objetivo = await cuentaDe(usuarioId);
  if (objetivo.accesoTotal) throw new Error(`${objetivo.nombre} tiene acceso total por su rol: no lleva matriz`);
  noEsDelDesarrollador(gestor, objetivo);
  const valida = new Set(permisos.CLAVES);
  const raras = [...dar, ...quitar].filter(c => !valida.has(c));
  if (raras.length) throw new Error(`No existe esa llave: ${raras.map(c => `«${c}»`).join(', ')}`);
  const antes = await permisos.clavesDe(objetivo.id);
  const claves = new Set(antes);
  dar.forEach(c => claves.add(c));
  quitar.forEach(c => claves.delete(c));
  // Quien entra por la llave no se la quita a sí mismo: se quedaría fuera.
  if (!esDesarrolladorGestor(gestor) && objetivo.id === Number(gestor && gestor.usuarioId) && !claves.has('/usuarios')) {
    if (quitar.includes('/usuarios')) throw new Error('No puedes quitarte a ti mismo la llave de Usuarios y permisos: te quedarías fuera.');
    claves.add('/usuarios');
  }
  const dadas = [...claves].filter(c => !antes.has(c));
  const quitadas = [...antes].filter(c => !claves.has(c));
  if (!dadas.length && !quitadas.length) throw new Error('Con eso no cambia nada: ya tiene esas llaves (o no tiene las que se quitan)');
  // LAS LLAVES DE UNA SOLA PERSONA (db/159): permisos.guardar lo para la base;
  // aquí se dice antes, y quién la tiene.
  const deUna = dadas.filter(x => LLAVES_DE_UNA.includes(x));
  if (deUna.length) {
    const { lista } = await leerUsuarios();
    for (const c of deUna) {
      for (const u of lista) {
        if (u.id === objetivo.id || !(await permisos.clavesDe(u.id)).has(c)) continue;
        throw new Error(`La llave «${c}» solo la puede tener una persona, y ya la tiene ${[u.nombre, u.apellidos].filter(Boolean).join(' ')}. ` +
          'Quítasela primero y luego dásela a quien quieras.');
      }
    }
  }
  return { objetivo, antes: [...antes], claves: [...claves], dadas, quitadas };
}
// Las de una sola persona: un índice único en la base (db/159, db/168, db/285).
const LLAVES_DE_UNA = ['/fichaje/revisar', '/usuarios', '/vacaciones/aprobar'];

module.exports = {
  fechaNacimientoDe, ponerFechaNacimiento,
  roles, esRol, ESTADOS_U,
  leerUsuarios, buscarUsuario, buscarUsuarioPorId, buscarUsuarioPorTelefono,
  olvidarUsuario, crearUsuario, actualizarUsuario,
  fijarPassword, registrarAcceso,
  guardarPassCorreo, descifrarPassCorreo, tienePassCorreo,
  hashPassword, verificarHash, generarPasswordProvisional,
  normalizarEmail, esEmail,
  fijarFichaObligatorio, losQueFichan, fijarFichaCoche, fechasDeAlta, fijarFechaAlta,
  cortarSesiones, sesionSigueValiendo, olvidarCorte,
  // El correo de acceso y las reglas de /usuarios sin escribir (la IA, etapa 2).
  mandarAcceso, puedeGestionarUsuarios, comprobarAlta, comprobarRol, comprobarEstado, comprobarCuentaAjena, comprobarPermisos,
};
