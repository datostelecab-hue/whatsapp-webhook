// ============================================================
// EL ENVÍO A FIRMA — LA PUERTA (módulo 6, db/293, 25/11/2026)
// ============================================================
// Camilo: «Diana verá si se hace o no … esperará a que te mandemos a ti a
// enviar los documentos, pero a nombre de Diana ya que ella es lo que lo
// aprueba, siempre debe de ser un humano». Plan Plus de YouTrust (la
// aplicación: firmas ilimitadas y autenticación por SMS); sin la API.
//
//   · LA COLA: un documento (PDF) para una persona. Entra a mano (una carta de
//     suspensión, un descuento…) o solo: al aprobarse un finiquito, a falta del
//     finiquito de la gestoría.
//   · DIANA APRUEBA (llave '/firmas/aprobar'): con el PDF subido, el email y el
//     móvil del firmante. O lo descarta, con motivo. Le nace una tarjeta por
//     cada borrador.
//   · CLAUDE LO MANDA: los aprobados esperan. Cuando una persona lo pide en el
//     chat y dice que sí a la tanda, Claude los manda por la aplicación de
//     YouTrust en la cuenta de Diana (firma simple con código por SMS) y los
//     apunta con `scripts/firmas/bot.js`: «enviado por Bot telecab, en nombre
//     de Diana». Esas funciones (`delBot`) solo las usa el usuario Bot telecab:
//     no tienen ruta.
//   · FIRMADO: con el PDF firmado adjunto (lo sube Diana) o lo apunta el bot
//     con el enlace de YouTrust. Si era un finiquito, el finiquito queda firmado.
'use strict';

const repo = require('./firmas.repo');
const libro = require('../../services/libro');
const permisos = require('../../services/permisos');
const contadores = require('../../services/contadores');
const tablero = require('../../services/tablero');
const organizacion = require('../../services/organizacion');
const adjuntos = require('../../services/adjuntos');

const CLAVE_VER = '/firmas';
const CLAVE_APROBAR = '/firmas/aprobar';
const TOTAL = ['superadmin', 'desarrollador'];
const T_APROBAR = 'firma_aprobar';
const DOC = 'firma_envio';        // el PDF que se manda a firmar
const FIRMADO = 'firma_firmada';  // el PDF firmado

const TIPOS = {
  finiquito: 'Finiquito', suspension: 'Suspensión de empleo y sueldo', sancion: 'Carta de sanción',
  descuento: 'Descuento en nómina', contrato: 'Contrato',
  comunicacion: 'Comunicación de horas (ausencias)', baja_voluntaria: 'Carta de baja voluntaria',
  incorporacion: 'Carta de incorporación', informativo: 'Documento informativo del contrato', otro: 'Otro documento',
};
// Cómo se manda cada tipo. `plantilla`: el documento es una plantilla de
// YouTrust (no se sube PDF); `sms`: la firma lleva código por SMS (hace falta
// el móvil). Camilo (25/11/2026), de las comunicaciones de horas: «sin SMS de
// autenticación, directo a su correo electrónico».
// La plantilla de YouTrust de las comunicaciones (creada el 25/11/2026):
// firmante de marcador «Conductor» (firma simple, sin código) y los textos de
// solo lectura «Incidencias» y «Total». Va sin espacio de trabajo: al crear la
// solicitud hay que decir el de la cuenta («Datos telecab»).
// `huecos`: el campo de la plantilla → la clave de `detalle` que lo rellena.
// La CARTA DE SANCIÓN (módulo 3, db/295) va por su origen, no por su tipo: una
// suspensión preparada a mano lleva su PDF; la que sale de Sanciones, la
// plantilla «Carta de sanción», con código por SMS.
const WORKSPACE = '8cca36ee-1d49-4385-985c-d0d98930707a';
const COMO = {
  comunicacion: {
    // 26/11/2026, Camilo: «que sean todos con SMS certificado» (antes, sin código).
    plantilla: 'Comunicación al trabajador', sms: true,
    plantillaId: '4dd646df-3e2d-455a-b363-664b032c446c', workspaceId: WORKSPACE,
    huecos: { Incidencias: 'incidencias', Total: 'total' },
  },
  // La carta de BAJA VOLUNTARIA (db/297, 26/11/2026): la plantilla de YouTrust
  // «Carta de baja voluntaria», firmante «Trabajador», con código por SMS
  // (Camilo, 26/11/2026: «que sean todos con SMS certificado»).
  // Desde el 30/11/2026, la PLANTILLA OFICIAL de la empresa («Formato general de
  // baja voluntaria», Camilo): el DNI dos veces, «En Madrid, a <día> de <mes> de
  // <año>» (la fecha de la carta), el recuadro «Recibido por la empresa» (nombre,
  // cargo y fecha, en Parámetros; sin firma) y «con efectos desde el día
  // __/__/____», que NO pone el ERP: Diana se lo dice a quien la manda (Camilo).
  baja_voluntaria: {
    plantilla: 'Carta de baja voluntaria', sms: true,
    plantillaId: '7b79d63e-c1a8-4794-8de0-2bf85539c3d2', workspaceId: WORKSPACE,
    huecos: { DNI: 'dni', 'DNI pie': 'dni', Lugar: 'lugar', Dia: 'dia', Mes: 'mes', Ano: 'ano',
      'Recibe nombre': 'recibeNombre', 'Recibe cargo': 'recibeCargo', 'Recibe fecha': 'recibeFecha',
      'Efectos dia': 'efectosDia', 'Efectos mes': 'efectosMes', 'Efectos ano': 'efectosAno' },
    // Los que tiene que decir una persona al mandarla (no salen del ERP).
    preguntar: { 'Efectos dia': 'el día', 'Efectos mes': 'el mes', 'Efectos ano': 'el año' },
  },
  // La CARTA DE INCORPORACIÓN (módulo 8, db/304, 26/11/2026): el conductor
  // confirma por firma su fecha de incorporación. Plantilla de YouTrust
  // «Carta de incorporación» (creada el 26/11/2026): firmante «Trabajador» con
  // código por SMS; su nombre lo pone YouTrust y desde aquí, Fecha, DNI y
  // Fecha de incorporacion.
  incorporacion: {
    plantilla: 'Carta de incorporación', sms: true, plantillaId: '24eebfef-409f-4816-b4fd-9505a9f0f2e1', workspaceId: WORKSPACE,
    huecos: { DNI: 'dni', Fecha: 'fecha', 'Fecha de incorporacion': 'incorporacion' },
  },
  // EL DOCUMENTO INFORMATIVO DEL CONTRATO (módulo 8, db/308, 26/11/2026): el
  // modelo oficial del SEPE (RD 723/2026) con el texto fijo de Tibus; plantilla
  // de YouTrust «Documento informativo del contrato», firmante «Trabajador»
  // con SMS, una sola firma al final. Desde aquí, lo de cada persona.
  informativo: {
    plantilla: 'Documento informativo del contrato', sms: true, plantillaId: '33e44e87-9e62-49e3-adfe-baad91ffe005', workspaceId: WORKSPACE,
    huecos: { DNI: 'dni', 'Tipo de relacion': 'tipo', 'Fecha de inicio': 'inicio', Dia: 'dia', Mes: 'mes', Ano: 'ano' },
  },
  // La CARTA DE SANCIÓN (módulo 3, db/295): plantilla de YouTrust «Carta de
  // sanción» (creada el 26/11/2026), firmante «Trabajador» con código por SMS;
  // Hechos, Calificación y Sanción van en cajas del ancho del párrafo.
  carta_sancion: {
    plantilla: 'Carta de sanción', sms: true, plantillaId: 'f63c8d2b-b9c2-405d-ab75-34749d1a6aaf', workspaceId: WORKSPACE,
    huecos: { Fecha: 'fecha', Hechos: 'hechos', 'Calificación': 'calificacion', 'Sanción': 'sancion' },
  },
};
/** Cómo se manda: por el tipo, o por el origen (la carta de Sanciones). Acepta el envío entero o su tipo. */
const comoSe = (tipo, origen) => {
  const t = tipo && typeof tipo === 'object' ? tipo : { tipo, origen };
  return { plantilla: null, sms: true, ...(COMO[t.origen === 'sancion' ? 'carta_sancion' : t.tipo] || {}) };
};
const ESTADOS = {
  borrador: { etiqueta: 'Por aprobar', tono: 'warn' },
  aprobado: { etiqueta: 'Aprobado, por enviar', tono: 'gold' },
  enviado: { etiqueta: 'Enviado, sin firmar', tono: 'azul' },
  firmado: { etiqueta: 'Firmado', tono: 'green' },
  // Salió por SMS certificado (db/317) y Mensatek certificó la entrega.
  notificado: { etiqueta: 'Notificado por SMS', tono: 'green' },
  rechazado: { etiqueta: 'No lo firmó', tono: 'red' },
  caducado: { etiqueta: 'Caducado', tono: 'red' },
  descartado: { etiqueta: 'Descartado', tono: 'muted' },
  error: { etiqueta: 'Error al enviar', tono: 'red' },
};

const error = (msg, status = 400) => Object.assign(new Error(msg), { status });
// La solicitud en la aplicación de YouTrust (el `url` que da su conector).
const YOUTRUST_APP = 'https://yousign.app/auth/workspace/requests/';
// Lo que dice YouTrust de una solicitud → cómo queda aquí.
const ESTADO_YOUTRUST = {
  done: { estado: 'firmado', nota: 'Firmado en YouTrust' },
  declined: { estado: 'rechazado', nota: 'No lo firmó (rechazado en YouTrust)' },
  expired: { estado: 'caducado', nota: 'Caducó en YouTrust' },
  canceled: { estado: 'caducado', nota: 'Cancelado en YouTrust' },
};
const texto = (v, max = 2000) => String(v == null ? '' : v).trim().slice(0, max);
const emailValido = e => /^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/.test(String(e || ''));

async function puede(quien, llave) {
  if (!quien || !quien.usuarioId) return false;
  if (TOTAL.includes(quien.rol) && llave === CLAVE_VER) return true;
  try { return (await permisos.clavesDe(quien.usuarioId)).has(llave); } catch (_) { return false; }
}
const exigir = async (quien, llave, que) => { if (!await puede(quien, llave)) throw error(que || 'No tienes permiso para esto', 403); };

async function cargar(cli, id) {
  const f = await repo.porId(String(id), cli);
  if (!f) throw error('No existe ese envío', 404);
  return f;
}

// ── La tarjeta de Diana ────────────────────────────────────────────────────
tablero.registrarTipo(T_APROBAR, { etiqueta: 'Documento para firma', abrir: 'Decidir si se manda', cierreManual: false });

async function tarjeta(cli, id, titulo) {
  const titulares = await organizacion.quienes('firmas_aprobar', { conSuplentes: false }).catch(() => []);
  await tablero.nacer(cli, {
    tipo: T_APROBAR, origenId: String(id), enlace: `/firmas#${id}`, sensible: true,
    titulo: `Para firma: ${titulo}`.slice(0, 200),
    descripcion: 'Sube el PDF si falta, comprueba el email y el móvil del firmante, y decide si se manda a firmar.',
    responsableId: titulares.length ? titulares[0].id : null, plazoDias: 1,
  });
}
const cerrarTarjeta = (cli, id, autorId, nota) => tablero.cerrarPorOrigen(cli, { tipo: T_APROBAR, origenId: String(id), autorId, nota });

// ── Entrar en la cola ──────────────────────────────────────────────────────
/** A mano: un documento para una persona. → { id } (el PDF se sube después, en su ficha). */
async function crear({ conductorId, tipo, titulo, nota } = {}, quien = {}) {
  await exigir(quien, CLAVE_APROBAR, 'Los envíos a firma los prepara quien los aprueba');
  if (!TIPOS[tipo]) throw error('Elige qué documento es');
  const firmante = await repo.firmanteDe(Number(conductorId));
  if (!firmante) throw error('No encuentro a esa persona');
  const t = texto(titulo, 200) || `${TIPOS[tipo]} de ${firmante.nombre}`;
  const r = await libro.conFirma({ usuarioId: quien.usuarioId, origen: 'firmas', accion: 'alta', motivo: 'Envío a firma preparado a mano' }, async cli => {
    const id = await repo.insertar(cli, { tipo, titulo: t, conductorId: Number(conductorId), firmante, nota: texto(nota), creadoPor: quien.usuarioId });
    await tarjeta(cli, id, t);
    return { id };
  });
  avisarCambio();
  return r;
}

/**
 * Solo, al aprobarse un finiquito: el envío nace en borrador, a falta de subir
 * el finiquito de la gestoría (es el documento que se firma, con los importes;
 * el resumen del ERP no lo es). No lanza: el finiquito ya está aprobado.
 */
async function desdeFiniquito(f) {
  try {
    if (!await repo.hayTabla()) return null;
    const bot = await repo.bot();
    const firmante = await repo.firmanteDe(Number(f.conductor_id));
    const titulo = `Finiquito de ${f.nombre} (baja el ${String(f.fecha_baja).split('-').reverse().join('/')})`;
    const r = await libro.conFirma({ usuarioId: bot, origen: 'firmas', accion: 'alta', motivo: 'Finiquito aprobado: a la cola de firmas' }, async cli => {
      if (await repo.deOrigen(cli, 'finiquito', f.id)) return null;
      const id = await repo.insertar(cli, { tipo: 'finiquito', titulo, origen: 'finiquito', origenId: f.id, conductorId: Number(f.conductor_id),
        firmante, nota: 'Sube el finiquito que prepare la gestoría (el documento con los importes) y apruébalo para mandarlo a firmar.', creadoPor: bot });
      await tarjeta(cli, id, titulo);
      return { id };
    });
    avisarCambio();
    return r;
  } catch (e) { console.error(`❌ [Firmas] el finiquito ${f.id} no entró en la cola: ${e.message}`); return null; }
}

/**
 * La CARTA DE UNA SANCIÓN (módulo 3, db/295): entra en borrador, con los huecos
 * de la plantilla en `detalle`. Va en la transacción de la sanción. → id
 */
async function desdeSancion(cli, { sancionId, conductorId, tipo, titulo, detalle, creadoPor }) {
  const firmante = await repo.firmanteDe(conductorId, cli);
  const id = await repo.insertar(cli, { tipo, titulo: texto(titulo, 200), origen: 'sancion', origenId: String(sancionId), conductorId,
    firmante, detalle, creadoPor, nota: null });
  await tarjeta(cli, id, titulo);
  avisarCambio();
  return id;
}

/**
 * LA CARTA DE BAJA VOLUNTARIA (db/297): al registrar una baja voluntaria de
 * plantilla propia (también programada), con los huecos de la plantilla: el
 * DNI, el día en que la comunicó, los días de preaviso hasta su último día y
 * ese último día. Una por persona y último día. No lanza: la baja ya está dada.
 */
const MESES_CARTA = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/**
 * Los huecos de la PLANTILLA OFICIAL de baja voluntaria (30/11/2026) que pone el
 * ERP: el lugar, el día, el mes y el año de la carta, y quién la recibe en la
 * empresa (Parámetros). Sirve también para las que ya estaban en la cola con la
 * carta de antes: se completan desde el día en que la comunicó.
 */
async function huecosBajaOficial(detalle = {}) {
  const d = { ...detalle };
  const dia = /^\d{4}-\d{2}-\d{2}$/.test(String(d.comunicada || '')) ? d.comunicada
    : new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date());
  const parametros = require('../../services/parametros');
  const [lugar, nombre, cargo] = await Promise.all(['firmas.baja_lugar', 'firmas.baja_recibe_nombre', 'firmas.baja_recibe_cargo']
    .map(k => parametros.valor(k).catch(() => '')));
  if (d.lugar == null) d.lugar = lugar || 'Madrid';
  if (d.dia == null) d.dia = String(Number(dia.slice(8, 10)));
  if (d.mes == null) d.mes = MESES_CARTA[Number(dia.slice(5, 7)) - 1];
  if (d.ano == null) d.ano = dia.slice(0, 4);
  if (d.recibeNombre == null) d.recibeNombre = nombre || '';
  if (d.recibeCargo == null) d.recibeCargo = cargo || '';
  if (d.recibeFecha == null) d.recibeFecha = dia.split('-').reverse().join('/');
  return d;
}

/** El detalle con el que se rellena la plantilla de un envío (lo que usa el Bot telecab). */
async function paraPlantilla(f) {
  return f && f.tipo === 'baja_voluntaria' ? huecosBajaOficial(f.detalle || {}) : (f && f.detalle) || {};
}

async function desdeBajaVoluntaria({ conductorId, ultimoDia, comunicada, creadoPor = null }) {
  try {
    if (!await repo.hayTabla()) return null;
    const { diaLargo } = require('./comunicaciones');
    const firmante = await repo.firmanteDe(Number(conductorId));
    if (!firmante) return null;
    const dias = Math.round((Date.parse(`${ultimoDia}T12:00:00Z`) - Date.parse(`${comunicada}T12:00:00Z`)) / 86400000);
    // Lo de la carta de antes (fecha, preaviso, último día) se guarda igual: es lo que pasó.
    const detalle = await huecosBajaOficial({ dni: firmante.dni || '', fecha: diaLargo(comunicada), preaviso: String(Math.max(0, dias)),
      ultimoDia: `${diaLargo(ultimoDia)}.`, comunicada, ultimo: ultimoDia });
    const titulo = `Carta de baja voluntaria: ${firmante.nombre} (último día ${ultimoDia.split('-').reverse().join('/')})`;
    const faltan = [!emailValido(firmante.email) ? 'el email' : '', !firmante.dni ? 'el DNI' : '',
      !/^\+\d{8,15}$/.test(String(firmante.movil || '')) ? 'el móvil' : ''].filter(Boolean);
    const autor = creadoPor || await repo.bot();
    const r = await libro.conFirma({ usuarioId: autor, origen: 'firmas', accion: 'alta', motivo: 'Baja voluntaria: su carta a la cola de firmas' }, async cli => {
      const origenId = `${conductorId}|${ultimoDia}`;
      if (await repo.deOrigen(cli, 'baja', origenId)) return null;
      const id = await repo.insertar(cli, { tipo: 'baja_voluntaria', titulo, origen: 'baja', origenId, conductorId: Number(conductorId),
        firmante, detalle, creadoPor: autor,
        nota: faltan.length ? `Falta ${faltan.join(' y ')} del trabajador: ponlo en su ficha (Plantilla) para poder mandársela.` : null });
      await tarjeta(cli, id, titulo);
      return { id };
    });
    avisarCambio();
    return r;
  } catch (e) { console.error(`❌ [Firmas] la carta de baja voluntaria de ${conductorId} no entró en la cola: ${e.message}`); return null; }
}

/**
 * Un ALTA NUEVA de plantilla propia (Gestoría › Altas, db/304): su carta de
 * incorporación a la cola de Firmas, por aprobar. Con `cli`, dentro de esa
 * transacción (ya firmada); si no, en la suya. Una por alta.
 */
async function desdeAlta({ cli = null, altaId, conductorId, fechaAlta, creadoPor = null }) {
  if (!await repo.hayTabla(cli)) return null;
  const { diaLargo } = require('./comunicaciones');
  const firmante = await repo.firmanteDe(Number(conductorId), cli);
  if (!firmante) return null;
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date());
  const detalle = { dni: firmante.dni || '', fecha: diaLargo(hoy), incorporacion: diaLargo(fechaAlta), alta: fechaAlta };
  const titulo = `Carta de incorporación: ${firmante.nombre} (entra el ${fechaAlta.split('-').reverse().join('/')})`;
  const faltan = [!emailValido(firmante.email) ? 'el email' : '', !firmante.dni ? 'el DNI' : '',
    !/^\+\d{8,15}$/.test(String(firmante.movil || '')) ? 'el móvil' : ''].filter(Boolean);
  const hacer = async c => {
    const autor = creadoPor || await repo.bot();
    if (await repo.deOrigen(c, 'alta', String(altaId))) return null;
    const id = await repo.insertar(c, { tipo: 'incorporacion', titulo, origen: 'alta', origenId: String(altaId), conductorId: Number(conductorId),
      firmante, detalle, creadoPor: autor,
      nota: faltan.length ? `Falta ${faltan.join(' y ')} del trabajador: ponlo en su ficha (Plantilla) para poder mandársela.` : null });
    await tarjeta(c, id, titulo);
    return { id };
  };
  const r = cli ? await hacer(cli)
    : await libro.conFirma({ usuarioId: creadoPor, origen: 'firmas', accion: 'alta', motivo: 'Alta nueva: su carta de incorporación a la cola de firmas' }, hacer);
  // Y el documento informativo del contrato (db/308), si la base ya lo admite.
  if (await admiteInformativo(cli)) {
    const info = async c => {
      const autor = creadoPor || await repo.bot();
      const origenId = `${altaId}|informativo`;
      if (await repo.deOrigen(c, 'alta', origenId)) return null;
      const db = require('../../services/db');
      const sql = `SELECT p.jornada_horas FROM alta_gestoria a JOIN conductor_periodo_empleo p ON p.id = a.periodo_id WHERE a.id = $1`;
      const p = (await (c ? c.query(sql, [altaId]) : db.consulta(sql, [altaId]))).rows[0] || {};
      const [y, m, d] = hoy.split('-');
      const tituloI = `Documento informativo del contrato: ${firmante.nombre} (desde el ${fechaAlta.split('-').reverse().join('/')})`;
      const id = await repo.insertar(c, { tipo: 'informativo', titulo: tituloI, origen: 'alta', origenId, conductorId: Number(conductorId), firmante,
        detalle: { dni: firmante.dni || '', tipo: tipoDeRelacion(p.jornada_horas), inicio: fechaAlta.split('-').reverse().join('/'),
          dia: String(Number(d)), mes: MESES_MAYUS[Number(m) - 1], ano: y, alta: fechaAlta },
        creadoPor: autor,
        nota: faltan.length ? `Falta ${faltan.join(' y ')} del trabajador: ponlo en su ficha (Plantilla) para poder mandársela.` : null });
      await tarjeta(c, id, tituloI);
      return { id };
    };
    if (cli) await info(cli);
    else await libro.conFirma({ usuarioId: creadoPor, origen: 'firmas', accion: 'alta', motivo: 'Alta nueva: su documento informativo a la cola de firmas' }, info);
    avisarCambio();
  }
  return r;
}

const MESES_MAYUS = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
/** El tipo de relación del documento informativo, por la jornada (el ERP no guarda si es temporal: todos indefinidos). */
const tipoDeRelacion = horas => (!horas || Number(horas) >= 40 ? 'INDEFINIDO A TIEMPO COMPLETO'
  : `INDEFINIDO A TIEMPO PARCIAL (${Number(horas)} HORAS SEMANALES)`);
let admite = false;
/** ¿La base ya admite el tipo 'informativo' (db/308)? Sin ella, no se intenta: rompería la transacción del alta. */
async function admiteInformativo(cli) {
  if (admite) return true;
  const db = require('../../services/db');
  const sql = `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'ck_firma_tipo'`;
  const r = await (cli ? cli.query(sql) : db.consulta(sql)).catch(() => ({ rows: [] }));
  admite = !!(r.rows[0] && /informativo/.test(r.rows[0].def));
  return admite;
}

/** Se canceló la baja programada: su carta de baja voluntaria, si aún no salió, se descarta. No lanza. */
async function alCancelarBaja({ conductorId, ultimoDia, quien = {} }) {
  try {
    if (!await repo.hayTabla()) return;
    const ya = await repo.deOrigen(null, 'baja', `${conductorId}|${ultimoDia}`);
    if (!ya || !['borrador', 'aprobado', 'error'].includes(ya.estado)) return;
    const autor = quien.usuarioId || await repo.bot();
    await libro.conFirma({ usuarioId: autor, origen: 'firmas', accion: 'cambio', motivo: 'Se canceló la baja programada' }, async cli => {
      await repo.cambiar(cli, ya.id, { estado: 'descartado', cerrado_at: 'now', cerrado_por: autor, nota: 'Descartado: se canceló la baja programada' });
      await cerrarTarjeta(cli, ya.id, autor, 'Se canceló la baja');
    });
    avisarCambio();
  } catch (e) { console.error(`❌ [Firmas] no se descartó la carta de baja de ${conductorId}: ${e.message}`); }
}

// ── Lo que decide Diana ────────────────────────────────────────────────────
/**
 * APROBAR: se manda. Hace falta el PDF y el email y el móvil del firmante (se
 * toman de su ficha en este momento: si estaban mal, se corrigen allí y se
 * vuelve a aprobar). Queda «en nombre de» quien lo aprueba.
 */
async function aprobar(id, { nota, canal } = {}, quien = {}) {
  await exigir(quien, CLAVE_APROBAR, 'Aprobar envíos a firma es de quien tiene la llave «Firmas · aprobar»');
  if (canal === 'sms') return aprobarPorSms(id, { nota }, quien);
  const r = await libro.conFirma({ usuarioId: quien.usuarioId, origen: 'firmas', accion: 'cambio', motivo: `Aprobado para firma${texto(nota) ? `: ${texto(nota)}` : ''}` }, async cli => {
    const f = await cargar(cli, id);
    await comprobarParaAprobar(cli, f);
    const p = await repo.firmanteDe(Number(f.conductor_id), cli);
    await repo.cambiar(cli, f.id, { estado: 'aprobado', aprobado_at: 'now', aprobado_por: quien.usuarioId, en_nombre_de: quien.usuarioId,
      firmante_nombre: p.nombre, firmante_email: p.email, firmante_movil: p.movil, ...(texto(nota) ? { nota: texto(nota) } : {}) });
    await cerrarTarjeta(cli, f.id, quien.usuarioId, 'Aprobado: espera a que se mande');
    if (f.origen === 'semana') await require('./comunicaciones.service').cerrarSiHecha(cli, f.origen_id, quien.usuarioId);
    return { estado: 'aprobado' };
  });
  avisarCambio();
  return r;
}

/** Lo que tiene que tener para aprobarse: el PDF (si no es plantilla), el email y, con SMS, el móvil. */
async function comprobarParaAprobar(cli, f) {
  const como = comoSe(f);
  if (f.estado !== 'borrador') throw error('Solo se aprueba el que está por aprobar', 409);
  if (!como.plantilla && !f.documentos) throw error('Falta el PDF que se va a firmar: súbelo en «Documento a firmar»', 409);
  const p = await repo.firmanteDe(Number(f.conductor_id), cli);
  if (['baja_voluntaria', 'incorporacion', 'informativo'].includes(f.tipo) && !p.dni) throw error(`${f.nombre}: falta el DNI del trabajador en su ficha (va en la carta)`, 409);
  if (!emailValido(p.email)) {
    throw error(['comunicacion', 'baja_voluntaria', 'incorporacion', 'informativo'].includes(f.tipo) ? `${f.nombre}: falta el email del conductor. Ponlo en su ficha (Plantilla) para poder mandársela.`
      : 'Falta el email de la persona (o está mal) en su ficha: YouTrust manda la invitación por correo', 409);
  }
  if (como.sms && !/^\+\d{8,15}$/.test(String(p.movil || ''))) throw error('Falta su móvil en la ficha: la firma lleva un código por SMS', 409);
}

/**
 * LO QUE LE FALTA PARA APROBARSE, sin lanzar y sin los valores (14/12/2026,
 * asistentes de IA, etapa 1). Es la misma regla que `comprobarParaAprobar`,
 * para quien solo mira: la IA de la oficina dice «falta el móvil» sin ver el
 * email, el móvil ni el DNI de nadie. Si cambia una, tiene que cambiar la otra:
 * test/ia-herramientas-firmas_tablero.test.js comprueba que las dos dicen lo
 * mismo. `firmante` es el de HOY (el `firmanteHoy` de `ficha`). No mira el
 * estado: solo tiene sentido en el que está por aprobar.
 *   → [] si se puede aprobar; si no, de entre 'PDF', 'DNI', 'email' y 'móvil'.
 */
function faltaParaAprobar(f, firmante) {
  if (!f) return [];
  const como = comoSe(f);
  const p = firmante || {};
  return [
    !como.plantilla && !f.documentos ? 'PDF' : '',
    ['baja_voluntaria', 'incorporacion', 'informativo'].includes(f.tipo) && !p.dni ? 'DNI' : '',
    !emailValido(p.email) ? 'email' : '',
    como.sms && !/^\+\d{8,15}$/.test(String(p.movil || '')) ? 'móvil' : '',
  ].filter(Boolean);
}

/**
 * APROBAR VARIAS a la vez (las comunicaciones de la semana). Las que no se
 * pueden (sin email…) se quedan como estaban y se dice por qué.
 * → { aprobadas, fallos: [{ id, nombre, motivo }] }
 */
async function aprobarVarias({ ids, canal } = {}, quien = {}) {
  await exigir(quien, CLAVE_APROBAR, 'Aprobar envíos a firma es de quien tiene la llave «Firmas · aprobar»');
  const lista_ = [...new Set([].concat(ids || []).map(String).filter(x => /^\d+$/.test(x)))];
  if (!lista_.length) throw error('No hay ninguno marcado');
  let aprobadas = 0;
  const fallos = [];
  for (const id of lista_) {
    try { await aprobar(id, { canal }, quien); aprobadas++; }
    catch (e) { const f = await repo.porId(id).catch(() => null); fallos.push({ id, nombre: f ? f.nombre : '', motivo: e.message }); }
  }
  return { aprobadas, fallos };
}

async function descartar(id, { nota } = {}, quien = {}) {
  await exigir(quien, CLAVE_APROBAR, 'Descartar envíos a firma es de quien los aprueba');
  const n = texto(nota);
  if (n.length < 3) throw error('Di por qué no se manda');
  const r = await libro.conFirma({ usuarioId: quien.usuarioId, origen: 'firmas', accion: 'cambio', motivo: `Descartado: ${n}` }, async cli => {
    const f = await cargar(cli, id);
    if (!['borrador', 'aprobado', 'error'].includes(f.estado)) throw error('Ese ya se mandó: no se descarta', 409);
    await repo.cambiar(cli, f.id, { estado: 'descartado', cerrado_at: 'now', cerrado_por: quien.usuarioId, nota: `Descartado: ${n}` });
    await cerrarTarjeta(cli, f.id, quien.usuarioId, 'Descartado');
    if (f.origen === 'semana') await require('./comunicaciones.service').cerrarSiHecha(cli, f.origen_id, quien.usuarioId);
    if (f.origen === 'sancion') await require('./sanciones.service').alDescartarFirma(cli, f.origen_id, quien.usuarioId);
    return { estado: 'descartado' };
  });
  avisarCambio();
  return r;
}

/** Uno aprobado, o que dio error, vuelve a borrador (para corregir el PDF o los datos). */
async function aBorrador(id, { nota } = {}, quien = {}) {
  await exigir(quien, CLAVE_APROBAR);
  const r = await libro.conFirma({ usuarioId: quien.usuarioId, origen: 'firmas', accion: 'cambio', motivo: `Vuelve a borrador${texto(nota) ? `: ${texto(nota)}` : ''}` }, async cli => {
    const f = await cargar(cli, id);
    if (!['aprobado', 'error'].includes(f.estado)) throw error('Solo vuelve a borrador el aprobado sin enviar o el que dio error', 409);
    // Si salió por SMS y no llegó, vuelve sin canal: al aprobarla otra vez se elige.
    await repo.cambiar(cli, f.id, { estado: 'borrador', aprobado_at: null, aprobado_por: null, en_nombre_de: null,
      ...(await repo.hayCanal(cli) ? { canal: 'youtrust', sms_envio_id: null } : {}) });
    await tarjeta(cli, f.id, f.titulo);
    return { estado: 'borrador' };
  });
  avisarCambio();
  return r;
}

/** Cerrarlo por su resultado desde la pantalla: firmado (con el firmado adjunto), no lo firmó o caducado. */
async function cerrar(id, { estado, nota } = {}, quien = {}) {
  await exigir(quien, CLAVE_APROBAR);
  return cerrarComo(id, estado, texto(nota), quien);
}

async function cerrarComo(id, estado, nota, quien) {
  if (!['firmado', 'rechazado', 'caducado'].includes(estado)) throw error('Ese cierre no existe');
  const f0 = await cargar(null, id);
  if (estado === 'firmado' && !quien.bot && !f0.firmados) throw error('Sube antes el PDF firmado en «Firmado»', 409);
  const r = await libro.conFirma({ usuarioId: quien.usuarioId, origen: 'firmas', accion: 'cambio',
    motivo: `${ESTADOS[estado].etiqueta}${quien.bot && quien.enNombreDe ? ' (Bot telecab)' : ''}${nota ? `: ${nota}` : ''}` }, async cli => {
    const f = await cargar(cli, id);
    if (f.estado !== 'enviado') throw error('Solo se cierra el que está enviado', 409);
    await repo.cambiar(cli, f.id, { estado, cerrado_at: 'now', cerrado_por: quien.usuarioId, ...(nota ? { nota } : {}) });
    // Si era un finiquito, el finiquito queda firmado.
    if (estado === 'firmado' && f.origen === 'finiquito') {
      await require('./finiquitos.repo').cambiar(cli, f.origen_id, { estado: 'firmado', firmado_at: 'now', firmado_por: quien.usuarioId });
    }
    return { estado };
  });
  avisarCambio();
  // Si era la carta de una sanción, la sanción queda comunicada (y la suspensión, en su ficha).
  if (f0.origen === 'sancion') await require('./sanciones.service').alCerrarFirma(f0.origen_id, estado, quien);
  return r;
}

// ── Por SMS certificado (db/317, 01/12/2026) ───────────────────────────────
// Camilo: «que me deje escoger si lo apruebo para la gente o enviarlo
// directamente por Mensatek con el adjunto por PDF». Al aprobar se elige: la
// firma por YouTrust (queda aprobado y lo manda el agente) o el SMS certificado
// de Mensatek (db/306), que sale en ese momento con el PDF: el que se subió o,
// la carta de horas, el que hace el ERP con su texto. Hace falta, además, la
// llave de mandar SMS certificados. Cuando Mensatek certifica la entrega, queda
// «notificado»; si no llega, vuelve a Diana con «error».
async function puedeSms(quien) {
  const sms = require('./sms.service');
  return sms.puede(quien, sms.CLAVE_ENVIAR).catch(() => false);
}

/** El PDF que va dentro del SMS: el de la carta de horas (lo hace el ERP) o el que se subió. → { nombre, buffer } */
async function pdfParaSms(f) {
  if (f.tipo === 'comunicacion' && f.detalle && f.detalle.semana) return require('./comunicaciones.pdf').generar(f);
  const pdf = (await adjuntos.bytesDe(DOC, f.id).catch(() => [])).find(a => /pdf/i.test(a.mime));
  if (pdf) return { nombre: pdf.nombre, buffer: pdf.buffer };
  throw error(comoSe(f).plantilla
    ? `«${comoSe(f).plantilla}» es una plantilla de YouTrust: no hay PDF que mandar por SMS. Esta sale a firma.`
    : 'Falta el PDF que se va a mandar: súbelo en «Documento a firmar»', 409);
}

/** La carta de horas en PDF, para verla antes de mandarla por SMS. */
async function cartaPdf(id, quien) {
  await exigir(quien, CLAVE_VER);
  const f = await cargar(null, id);
  if (f.tipo !== 'comunicacion' || !f.detalle || !f.detalle.semana) throw error('Solo la carta de horas se hace en PDF aquí', 409);
  return require('./comunicaciones.pdf').generar(f);
}

async function aprobarPorSms(id, { nota } = {}, quien = {}) {
  const sms = require('./sms.service');
  if (!await puedeSms(quien)) throw error('Mandarlo por SMS certificado es de quien tiene la llave «SMS certificado · enviar»', 403);
  if (!await repo.hayCanal()) throw error('Falta aplicar la migración db/317 en Migraciones para mandarlo por SMS', 409);
  const f = await cargar(null, id);
  if (f.estado !== 'borrador') throw error('Solo se aprueba el que está por aprobar', 409);
  const p = await repo.firmanteDe(Number(f.conductor_id));
  if (!/^\+\d{8,15}$/.test(String((p && p.movil) || ''))) throw error(`${f.nombre}: falta su móvil en la ficha (Plantilla): el SMS certificado va a su móvil`, 409);
  const pdf = await pdfParaSms(f);

  // 1. El SMS, con su PDF dentro (Mensatek lo custodia con el certificado).
  const { id: smsId } = await sms.crear({ asunto: texto(f.titulo, 160), mensaje: sms.PLANTILLAS.firma.texto, plantilla: 'firma',
    alcance: 'personas', personas: [f.conductor_id], origen: 'firma', origenId: String(f.id) }, quien);
  const { Readable } = require('stream');
  await adjuntos.subirDelSistema({ tipo: sms.DUENO_PDF, duenoId: String(smsId), nombre: pdf.nombre, mime: 'application/pdf',
    cuerpo: Readable.from(pdf.buffer), firmante: null, creadoPor: quien.usuarioId || null, origen: 'sms · desde Firmas' });
  // 2. Sale. Si no puede (Mensatek sin configurar, falta el CIF…), el SMS se anula y se dice por qué.
  try { await sms.enviar(smsId, quien); }
  catch (e) { await sms.anular(smsId, quien).catch(() => {}); throw e; }
  // 3. Este envío, mandado por SMS en nombre de quien lo aprueba.
  const r = await libro.conFirma({ usuarioId: quien.usuarioId, origen: 'firmas', accion: 'cambio',
    motivo: `Aprobado y mandado por SMS certificado${texto(nota) ? `: ${texto(nota)}` : ''}` }, async cli => {
    const f1 = await cargar(cli, id);
    await repo.cambiar(cli, f1.id, { estado: 'enviado', canal: 'sms', sms_envio_id: smsId, aprobado_at: 'now', aprobado_por: quien.usuarioId,
      en_nombre_de: quien.usuarioId, enviado_at: 'now', enviado_por: quien.usuarioId,
      firmante_nombre: p.nombre, firmante_email: p.email, firmante_movil: p.movil, ...(texto(nota) ? { nota: texto(nota) } : {}) });
    await cerrarTarjeta(cli, f1.id, quien.usuarioId, 'Mandado por SMS certificado');
    if (f1.origen === 'semana') await require('./comunicaciones.service').cerrarSiHecha(cli, f1.origen_id, quien.usuarioId);
    return { estado: 'enviado', canal: 'sms', smsId };
  });
  avisarCambio();
  return r;
}

/**
 * Lo que dice Mensatek del SMS con el que salió (lo llama sms.service): con la
 * entrega certificada, «notificado»; si no llegó, «error» y vuelve a Diana. No lanza.
 */
async function alCambiarSms(smsEnvioId, { certificado = false, fallo = null } = {}) {
  try {
    if (!await repo.hayCanal()) return;
    const f = await repo.porSms(smsEnvioId);
    if (!f || f.estado !== 'enviado') return;
    const bot = await repo.bot();
    if (certificado) {
      await libro.conFirma({ usuarioId: bot, origen: 'firmas · SMS', accion: 'cambio', motivo: 'Entregado y certificado por Mensatek' }, cli =>
        repo.cambiar(cli, f.id, { estado: 'notificado', cerrado_at: 'now', cerrado_por: bot, nota: 'Entregado y certificado por SMS (Mensatek)' }));
    } else if (fallo) {
      await libro.conFirma({ usuarioId: bot, origen: 'firmas · SMS', accion: 'cambio', motivo: `El SMS certificado no llegó: ${texto(fallo, 300)}` }, async cli => {
        await repo.cambiar(cli, f.id, { estado: 'error', nota: `El SMS certificado no llegó: ${texto(fallo, 300)}` });
        await tarjeta(cli, f.id, f.titulo);
      });
    } else return;
    avisarCambio();
  } catch (e) { console.error(`❌ [Firmas] el SMS ${smsEnvioId}: ${e.message}`); }
}

// ── Personalizar la carta de horas (01/12/2026) ────────────────────────────
// Camilo: «que se pueda personalizar la carta: si fue suspendido, cuántos días
// quiero cobrarle, o cuántas horas de X día». Solo la que está por aprobar.
async function semanaParaPersonalizar(id, quien = {}) {
  await exigir(quien, CLAVE_APROBAR, 'Personalizar la carta es de quien la aprueba');
  return require('./comunicaciones.service').semanaDeLaCarta(await cargar(null, id));
}

async function personalizar(id, { dias, motivo } = {}, quien = {}) {
  await exigir(quien, CLAVE_APROBAR, 'Personalizar la carta es de quien la aprueba');
  const m = texto(motivo, 500);
  if (m.length < 3) throw error('Di por qué se cambia (queda en el libro)');
  const f0 = await cargar(null, id);
  if (f0.tipo !== 'comunicacion' || !f0.detalle || !f0.detalle.semana) throw error('Solo se personaliza la carta de horas', 409);
  if (f0.estado !== 'borrador') throw error('Solo se personaliza la que está por aprobar: si ya está aprobada, vuélvela a borrador', 409);
  const detalle = await require('./comunicaciones.service').detallePersonalizado(f0, { pedidos: dias || {}, motivo: m, usuarioId: quien.usuarioId });
  const r = await libro.conFirma({ usuarioId: quien.usuarioId, origen: 'firmas', accion: 'cambio',
    motivo: `Carta de horas personalizada: de ${detalle.personalizada.calculado.debe} h a ${detalle.debe} h (${m})` }, async cli => {
    const f = await cargar(cli, id);
    if (f.estado !== 'borrador') throw error('Ya no está por aprobar', 409);
    await repo.cambiarDetalle(cli, f.id, detalle);
    return { debe: detalle.debe, total: detalle.total };
  });
  avisarCambio();
  return r;
}

// ── Lo que hace Claude (el usuario Bot telecab), sin ruta ─────────────────
async function comoBot() {
  const id = await repo.bot();
  if (!id) throw error('No existe el usuario Bot telecab: falta aplicar la migración db/293');
  return { usuarioId: id, bot: true };
}

const delBot = {
  /** Los aprobados, con todo lo que hace falta para mandarlos. */
  async pendientes() {
    return repo.porEstado('aprobado');
  },
  /**
   * Mandado por YouTrust: el número de la solicitud (`ref`, el de su conector)
   * y su enlace (si no se da, el de la aplicación). En nombre de quien lo aprobó.
   */
  async enviado(id, { url, ref } = {}) {
    const bot = await comoBot();
    const r0 = texto(ref, 120);
    if (!/^[0-9a-f-]{36}$/i.test(r0)) throw error('Falta el número de la solicitud de YouTrust');
    const u = texto(url, 500) || `${YOUTRUST_APP}${r0}`;
    if (!/^https:\/\//.test(u)) throw error('El enlace de la solicitud no es válido');
    const r = await libro.conFirma({ usuarioId: bot.usuarioId, origen: 'firmas · Bot telecab', accion: 'cambio', motivo: `Enviado a firma por YouTrust: ${u}` }, async cli => {
      const f = await cargar(cli, id);
      if (f.estado !== 'aprobado') throw error(`Está «${ESTADOS[f.estado].etiqueta}»: solo se manda el aprobado`, 409);
      await repo.cambiar(cli, f.id, { estado: 'enviado', enviado_at: 'now', enviado_por: bot.usuarioId, proveedor_url: u, proveedor_ref: r0 });
      return { estado: 'enviado', enNombreDe: f.aprobado_por_nombre };
    });
    avisarCambio();
    return r;
  },
  /** No se pudo mandar (vuelve a Diana para corregir). */
  async error(id, { motivo } = {}) {
    const bot = await comoBot();
    const m = texto(motivo);
    if (m.length < 3) throw error('Di qué pasó');
    const r = await libro.conFirma({ usuarioId: bot.usuarioId, origen: 'firmas · Bot telecab', accion: 'cambio', motivo: `Error al enviar: ${m}` }, async cli => {
      const f = await cargar(cli, id);
      if (f.estado !== 'aprobado') throw error('Solo da error el que se iba a mandar', 409);
      await repo.cambiar(cli, f.id, { estado: 'error', nota: `Error al enviar: ${m}` });
      await tarjeta(cli, f.id, f.titulo);
      return { estado: 'error' };
    });
    avisarCambio();
    return r;
  },
  /** Firmado, no lo firmó o caducó, según YouTrust. */
  async cerrar(id, { estado, nota } = {}) {
    return cerrarComo(id, estado, texto(nota), await comoBot());
  },
  /** Los enviados, con el número de su solicitud: lo que hay que consultar en YouTrust. */
  async enviados() {
    return repo.porEstado('enviado');
  },
  /**
   * PONERLO AL DÍA con lo que dice YouTrust de su solicitud (el `status` de
   * get-signature-request del conector): done → firmado, declined → no lo
   * firmó, expired o canceled → caducado. Lo demás (ongoing…) no cambia nada.
   * → { estado } o { sinCambios: true }
   */
  async sincronizar(id, { estado: suyo, cuando, motivo } = {}) {
    const a = ESTADO_YOUTRUST[String(suyo || '')];
    if (!a) return { sinCambios: true, youtrust: suyo || null };
    const nota = [a.nota, cuando ? `el ${new Date(cuando).toLocaleString('es-ES', { timeZone: 'Europe/Madrid' })}` : '', texto(motivo)]
      .filter(Boolean).join(' ');
    return cerrarComo(id, a.estado, nota, await comoBot());
  },
};

// ── Leer ───────────────────────────────────────────────────────────────────
async function lista(quien) {
  await exigir(quien, CLAVE_VER);
  if (!await repo.hayTabla()) return { filas: [], sinTabla: true, estados: ESTADOS, tipos: TIPOS };
  return { filas: await repo.lista(), sinTabla: false, estados: ESTADOS, tipos: TIPOS, como: COMO, puedeAprobar: await puede(quien, CLAVE_APROBAR),
    puedeSms: await puedeSms(quien) };
}

async function ficha(id, quien) {
  await exigir(quien, CLAVE_VER);
  const f = await cargar(null, id);
  // El firmante de HOY, para ver si cambió en la ficha desde que se preparó.
  const hoy = await repo.firmanteDe(Number(f.conductor_id));
  // Si salió por SMS certificado, cómo va.
  const sms = f.sms_envio_id ? await repo.smsDe(f.sms_envio_id).catch(() => null) : null;
  return { ...f, firmanteHoy: hoy, sms, puedeAprobar: await puede(quien, CLAVE_APROBAR), puedeSms: await puedeSms(quien) };
}

async function personas(quien) {
  await exigir(quien, CLAVE_APROBAR);
  return { personas: await repo.personas() };
}

// ── Para los asistentes de IA: comprobar sin escribir (etapa 2, 15/12/2026) ─
// La IA PREPARA un cambio de Firmas y la persona lo confirma (modules/IA). Antes
// de confirmar tiene que saberse si se podrá hacer, con lo que miran `crear`,
// `aprobar` (por YouTrust o por SMS), `descartar` y `aBorrador` antes de
// escribir: las MISMAS reglas, en el mismo orden y con los mismos mensajes, sin
// tocar nada. Si cambia una regla de arriba, cambia aquí (las pruebas de
// test/ia-herramientas-documentos_rrhh.test.js comparan las dos).

/** Lo que mira `crear`. → { nombre, titulo } (el título que pondría). */
async function comprobarCrear({ conductorId, tipo, titulo } = {}, quien = {}) {
  await exigir(quien, CLAVE_APROBAR, 'Los envíos a firma los prepara quien los aprueba');
  if (!TIPOS[tipo]) throw error('Elige qué documento es');
  const firmante = await repo.firmanteDe(Number(conductorId));
  if (!firmante) throw error('No encuentro a esa persona');
  return { nombre: firmante.nombre, titulo: texto(titulo, 200) || `${TIPOS[tipo]} de ${firmante.nombre}` };
}

/** El PDF que iría en el SMS, sin hacerlo ni leerlo: lo que mira `pdfParaSms`. → su nombre */
async function pdfParaSmsSinLeer(f) {
  if (f.tipo === 'comunicacion' && f.detalle && f.detalle.semana) return 'la carta de horas en PDF (la hace el ERP)';
  const pdf = (await adjuntos.delDueno(DOC, f.id).catch(() => [])).find(a => /pdf/i.test(a.mime));
  if (pdf) return pdf.nombre;
  throw error(comoSe(f).plantilla
    ? `«${comoSe(f).plantilla}» es una plantilla de YouTrust: no hay PDF que mandar por SMS. Esta sale a firma.`
    : 'Falta el PDF que se va a mandar: súbelo en «Documento a firmar»', 409);
}

/**
 * Lo que mira `aprobar` antes de escribir, por el canal elegido: por YouTrust,
 * `comprobarParaAprobar`; por SMS certificado, lo de `aprobarPorSms` y lo que
 * pide Mensatek para mandar (sms.comprobarEmisor). → { envio, pdf }
 */
async function comprobarAprobar(id, { canal } = {}, quien = {}) {
  await exigir(quien, CLAVE_APROBAR, 'Aprobar envíos a firma es de quien tiene la llave «Firmas · aprobar»');
  if (canal === 'sms') {
    if (!await puedeSms(quien)) throw error('Mandarlo por SMS certificado es de quien tiene la llave «SMS certificado · enviar»', 403);
    if (!await repo.hayCanal()) throw error('Falta aplicar la migración db/317 en Migraciones para mandarlo por SMS', 409);
    const f = await cargar(null, id);
    if (f.estado !== 'borrador') throw error('Solo se aprueba el que está por aprobar', 409);
    const p = await repo.firmanteDe(Number(f.conductor_id));
    if (!/^\+\d{8,15}$/.test(String((p && p.movil) || ''))) throw error(`${f.nombre}: falta su móvil en la ficha (Plantilla): el SMS certificado va a su móvil`, 409);
    const pdf = await pdfParaSmsSinLeer(f);
    await require('./sms.service').comprobarEmisor();
    return { envio: f, pdf };
  }
  const f = await cargar(null, id);
  await comprobarParaAprobar(null, f);
  return { envio: f, pdf: null };
}

/** Lo que mira `descartar`. → el envío */
async function comprobarDescartar(id, { nota } = {}, quien = {}) {
  await exigir(quien, CLAVE_APROBAR, 'Descartar envíos a firma es de quien los aprueba');
  if (texto(nota).length < 3) throw error('Di por qué no se manda');
  const f = await cargar(null, id);
  if (!['borrador', 'aprobado', 'error'].includes(f.estado)) throw error('Ese ya se mandó: no se descarta', 409);
  return f;
}

/** Lo que mira `aBorrador`. → el envío */
async function comprobarABorrador(id, quien = {}) {
  await exigir(quien, CLAVE_APROBAR);
  const f = await cargar(null, id);
  if (!['aprobado', 'error'].includes(f.estado)) throw error('Solo vuelve a borrador el aprobado sin enviar o el que dio error', 409);
  return f;
}

/**
 * Lo que mira `personalizar`, y cómo quedaría la carta (la misma cuenta,
 * `detallePersonalizado`, sin guardarla). → { envio, antes, debe, lineas }
 */
async function comprobarPersonalizar(id, { dias, motivo } = {}, quien = {}) {
  await exigir(quien, CLAVE_APROBAR, 'Personalizar la carta es de quien la aprueba');
  const m = texto(motivo, 500);
  if (m.length < 3) throw error('Di por qué se cambia (queda en el libro)');
  const f0 = await cargar(null, id);
  if (f0.tipo !== 'comunicacion' || !f0.detalle || !f0.detalle.semana) throw error('Solo se personaliza la carta de horas', 409);
  if (f0.estado !== 'borrador') throw error('Solo se personaliza la que está por aprobar: si ya está aprobada, vuélvela a borrador', 409);
  const detalle = await require('./comunicaciones.service').detallePersonalizado(f0, { pedidos: dias || {}, motivo: m, usuarioId: quien.usuarioId });
  return { envio: f0, antes: f0.detalle.debe, debe: detalle.debe, lineas: detalle.lineas };
}

/**
 * Lo que mira `cerrar` (firmado, no lo firmó o caducado). `conFirmado`: el PDF
 * firmado se va a subir justo antes de cerrarlo, así que aún no hace falta
 * tenerlo. → el envío
 */
async function comprobarCerrar(id, { estado } = {}, quien = {}, { conFirmado = false } = {}) {
  await exigir(quien, CLAVE_APROBAR);
  if (!['firmado', 'rechazado', 'caducado'].includes(estado)) throw error('Ese cierre no existe');
  const f = await cargar(null, id);
  if (estado === 'firmado' && !conFirmado && !f.firmados) throw error('Sube antes el PDF firmado en «Firmado»', 409);
  if (f.estado !== 'enviado') throw error('Solo se cierra el que está enviado', 409);
  return f;
}

/**
 * SUBIR EL DOCUMENTO QUE SE FIRMA, como la pantalla («Documento a firmar»), o
 * con `firmado` el PDF firmado («Firmado»): por el almacén de adjuntos, con su
 * permiso de adjuntar (la llave de aprobar). `contenido` es un Buffer. → el adjunto
 */
async function adjuntarDocumento(id, { nombre, mime, contenido } = {}, quien = {}, { firmado = false } = {}) {
  const { Readable } = require('stream');
  return adjuntos.subir({ tipo: firmado ? FIRMADO : DOC, duenoId: String(id), nombre, mime, cuerpo: Readable.from(contenido),
    quien: { id: quien.usuarioId, rol: quien.rol } });
}

// ── Los PDF: el que se firma y el firmado ──────────────────────────────────
const quienDe = q => ({ usuarioId: q && (q.usuarioId || q.id), rol: q && q.rol });
adjuntos.registrarDueno(DOC, {
  etiqueta: 'Documento a firmar',
  ver: async q => puede(quienDe(q), CLAVE_VER),
  adjuntar: async q => puede(quienDe(q), CLAVE_APROBAR),
});
adjuntos.registrarDueno(FIRMADO, {
  etiqueta: 'Documento firmado',
  ver: async q => puede(quienDe(q), CLAVE_VER),
  adjuntar: async q => puede(quienDe(q), CLAVE_APROBAR),
});

// ── El número del menú ─────────────────────────────────────────────────────
let cuenta = null;
function avisarCambio() { cuenta = null; contadores.cambio('firmas'); }
contadores.registrarFuente('firmas', {
  async contar(q) {
    const tiene = c => q && (q.permisos === null || (Array.isArray(q.permisos) && q.permisos.includes(c)));
    if (!tiene(CLAVE_APROBAR)) return {};
    if (!cuenta || Date.now() - cuenta.en > 60000) {
      cuenta = { en: Date.now(), valor: repo.hayTabla().then(h => (h ? repo.cuantos() : { borradores: 0 })) };
      cuenta.valor.catch(() => { cuenta = null; });
    }
    const n = (await cuenta.valor).borradores;
    return { 'firmas.pendientes': { n, tono: 'aviso', titulo: `${n} ${n === 1 ? 'documento' : 'documentos'} para firma por decidir` } };
  },
});

module.exports = {
  crear, desdeFiniquito, desdeSancion, desdeBajaVoluntaria, paraPlantilla, huecosBajaOficial, desdeAlta, alCancelarBaja, aprobar, aprobarVarias, comoSe, descartar, aBorrador, cerrar, lista, ficha, personas, puede, delBot,
  semanaParaPersonalizar, personalizar, cartaPdf, alCambiarSms, faltaParaAprobar,
  comprobarCrear, comprobarAprobar, comprobarDescartar, comprobarABorrador, comprobarPersonalizar, comprobarCerrar, adjuntarDocumento,
  TIPOS, ESTADOS, CLAVE_VER, CLAVE_APROBAR, DOC, FIRMADO,
};
