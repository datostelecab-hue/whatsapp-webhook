// ============================================================
// PORTAL DE CONDUCTORES — servicio (conductorestelecab.es, 19/10/2026)
// ============================================================
// Lo que ve cada conductor de sí mismo, desde su móvil. Camilo: «la idea es que
// todavía no vean sus horas, solo turnos y la puntuación que llevan semana tras
// semana» y «el login es con su DNI y el sistema le enviará un código de
// verificación al email que fue dado de alta».
//
// EL ACCESO, SIN CONTRASEÑAS:
//   1. Escribe su DNI (o NIE). Si es de alguien con contrato y con email en su
//      ficha, se le manda un código de 6 cifras a ese email.
//   2. Escribe el código: 10 minutos, 5 intentos, un solo uso. Pedir otro anula
//      el anterior.
//   3. Queda dentro 30 días desde la última vez que entra. La sesión vive en la
//      base (db/211): al darle de baja deja de valer sola.
//
// LO QUE NO SE DICE: si un DNI está o no en la casa. A quien no se encuentra,
// a quien no tiene email y a quien no tiene contrato se le contesta lo mismo
// («habla con RRHH»), para que el formulario no sirva para averiguar quién
// trabaja aquí. Y se limita cuánto se puede pedir, por persona y por IP.

const crypto = require('crypto');
const repo = require('./portal.repo');
const correo = require('../../services/correo');
const cobertura = require('../Planificacion/cobertura.service');
const puntuacion = require('../../services/repo/puntuacionSemanal');
const nominas = require('../Nominas/nominas.service');
const recaudacion = require('../Administracion/recaudacion.service');
const { nombrePropio } = require('./formato');

const CODIGO_MINUTOS = 10;
const CODIGO_INTENTOS = 5;
// LA SESIÓN NO CADUCA (20/11/2026, Camilo: «que la sesión nunca expire: una vez
// que haya iniciado sesión, ya no se cierra a menos de que él apriete en salir»).
// En la base, cien años, que se renuevan con el uso; la baja la sigue cortando
// (PUEDE_ENTRAR). Antes eran 30 días desde el último uso.
const SESION_DIAS = 36500;
// La cookie no puede durar tanto: los navegadores la recortan a unos 400 días
// (Chrome). Por eso se vuelve a poner en cada visita (portal.controller): mientras
// abra el portal una vez al año, no se le cierra nunca.
const COOKIE_DIAS = 400;
// Cuántos códigos se pueden pedir en VENTANA minutos: por persona y por IP.
const VENTANA = 15, MAX_PERSONA = 3, MAX_IP = 10;
// Y cuántas búsquedas de DNI por IP y hora (las de DNIs que no existen no
// dejan código, así que se cuentan aquí, en memoria).
const MAX_BUSQUEDAS_HORA = 30;

// La llave de las huellas de los códigos. Sin PORTAL_SECRETO, la de las
// sesiones del ERP; sin ninguna, una de este arranque (un reinicio deja sin
// valor los códigos a medio usar, nada más).
const LLAVE = process.env.PORTAL_SECRETO || process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

const huellaCodigo = (conductorId, codigo) =>
  crypto.createHmac('sha256', LLAVE).update(`${conductorId}:${codigo}`).digest('hex');
const huellaTestigo = t => crypto.createHash('sha256').update(String(t)).digest('hex');
const iguales = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** «12.345.678-z» → «12345678Z». Vale para DNI, NIE y pasaporte. */
const normalizarDni = s => String(s || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
const pareceDni = s => /^[0-9A-Z]{5,20}$/.test(s);
const pareceEmail = s => /^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/.test(String(s || '').trim());

/** «camilo.bedoya@gmail.com» → «ca•••@gmail.com»: lo justo para que sepa a qué buzón mirar. */
function ocultarEmail(email) {
  const [u, d] = String(email || '').trim().split('@');
  if (!d) return '';
  return `${u.slice(0, Math.min(2, Math.max(1, u.length - 1)))}•••@${d}`;
}

/** «JUAN CARLOS» → «Juan»: el nombre de pila del saludo. */
function pilaDe(nombre) {
  const p = String(nombre || '').trim().split(/\s+/)[0] || '';
  return p ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : '';
}

// ── Cuántas búsquedas por IP (en memoria: un solo proceso) ───────────────────
const _busquedas = new Map();   // ip -> [ms, ...]
function busquedaPermitida(ip) {
  const ahora = Date.now(), hora = 3600 * 1000;
  const lista = (_busquedas.get(ip) || []).filter(t => ahora - t < hora);
  if (lista.length >= MAX_BUSQUEDAS_HORA) { _busquedas.set(ip, lista); return false; }
  lista.push(ahora);
  _busquedas.set(ip, lista);
  if (_busquedas.size > 5000) _busquedas.clear();   // que no crezca sin fin
  return true;
}

// ── El correo con el código ──────────────────────────────────────────────────
function correoDelCodigo(pila, codigo) {
  const saludo = pila ? `Hola, ${pila}:` : 'Hola:';
  const text = [
    saludo, '',
    `Tu código para entrar en el portal de conductores de Telecab es: ${codigo}`, '',
    `Caduca en ${CODIGO_MINUTOS} minutos y solo sirve una vez.`,
    'Si no lo has pedido tú, no hagas nada: sin el código nadie puede entrar.', '',
    'Telecab',
  ].join('\n');
  const html = `<!doctype html><html lang="es"><body style="margin:0;padding:0;background:#f4f5f7;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;padding:32px 16px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:440px;background:#ffffff;border:1px solid #dee2e7;border-radius:12px;font-family:'IBM Plex Sans',Segoe UI,Helvetica,Arial,sans-serif;color:#181c22;">
<tr><td style="padding:28px 28px 8px;font-size:18px;font-weight:600;letter-spacing:-.01em;">Tele<span style="color:#966a00;">cab</span></td></tr>
<tr><td style="padding:8px 28px 0;font-size:15px;line-height:1.5;">${saludo}<br>este es tu código para entrar en el portal de conductores.</td></tr>
<tr><td style="padding:20px 28px;">
<div style="font-size:34px;font-weight:600;letter-spacing:.32em;text-align:center;padding:16px 0 16px .32em;border:1px solid #dee2e7;border-radius:10px;background:#f4f5f7;font-variant-numeric:tabular-nums;">${codigo}</div>
</td></tr>
<tr><td style="padding:0 28px 28px;font-size:13px;line-height:1.55;color:#626a76;">Caduca en ${CODIGO_MINUTOS} minutos y solo sirve una vez. Si no lo has pedido tú, no hagas nada: sin el código nadie puede entrar.</td></tr>
</table>
</td></tr></table></body></html>`;
  return { subject: `Tu código de Telecab: ${codigo}`, text, html };
}

// ── El acceso ────────────────────────────────────────────────────────────────

/**
 * PASO 1: el DNI. Devuelve { ok: true, email } (oculto) si se mandó el código,
 * o { ok: false, motivo } con 'dni' (no parece un documento), 'no-podemos'
 * (no está, sin contrato o sin email: se contesta lo mismo), 'espera'
 * (demasiados intentos) o 'correo' (el correo no salió).
 */
// LOS CÓDIGOS, A UN SOLO BUZÓN MIENTRAS SE PRUEBA EN PRODUCCIÓN (20/11/2026,
// Camilo: «quema mi correo para que todos los códigos de inicio de sesión me
// lleguen a mí en datostelecab@gmail.com para probar en producción; por el
// momento ellos no van a usarlo hasta que lo tengamos listo al 100%»). Mientras
// tenga una dirección, TODO código va ahí, sea de quien sea (también de quien no
// tiene email en su ficha), y el asunto dice de qué ficha es.
// APAGADO EL 20/11/2026 (Camilo, ya probado: «desactiva lo del correo para mí,
// que vaya al correo de la persona del DNI/NIE que pide el código»). Cada código
// va al email de su ficha, sin copia. Para volver a probar: PORTAL_CODIGOS_A con
// el buzón en Render (y PORTAL_CODIGOS_CC para la copia).
const CODIGOS_A = String(process.env.PORTAL_CODIGOS_A || '').trim();
// Y CON COPIA A IGNACIO (Camilo, el mismo día: «con copia a Ignacio por cada
// correo»). La dirección que dio va en PORTAL_CODIGOS_CC (Render), no aquí: el
// repositorio es público. Sin ella, el email de su usuario (el 1), leído al
// mandar. Solo con el buzón de pruebas.
const CODIGOS_CC_USUARIO = 1;
async function copiaDePruebas() {
  if (!CODIGOS_A) return null;
  const fija = String(process.env.PORTAL_CODIGOS_CC || '').trim();
  if (fija) return pareceEmail(fija) ? fija : null;
  try {
    const r = await require('../../services/db').consulta(
      `SELECT NULLIF(btrim(email), '') AS email FROM usuario WHERE id = $1 AND estado <> 'bloqueado'`, [CODIGOS_CC_USUARIO]);
    const e = r.rows[0] && r.rows[0].email;
    return pareceEmail(e) && e.toLowerCase() !== CODIGOS_A.toLowerCase() ? e : null;
  } catch (err) { console.error('❌ [Portal] la copia de los códigos:', err.message); return null; }
}

async function pedirCodigo({ dni, ip }) {
  const doc = normalizarDni(dni);
  if (!pareceDni(doc)) return { ok: false, motivo: 'dni' };
  if (!busquedaPermitida(ip || '')) return { ok: false, motivo: 'espera' };

  const p = await repo.porDni(doc);
  const destino = p ? (CODIGOS_A || p.email) : null;
  if (!p || !pareceEmail(destino)) return { ok: false, motivo: 'no-podemos' };

  const n = await repo.codigosRecientes({ conductorId: p.id, ip, minutos: VENTANA });
  if (n.persona >= MAX_PERSONA || n.ip >= MAX_IP) return { ok: false, motivo: 'espera' };

  const codigo = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const id = await repo.nuevoCodigo({
    conductorId: p.id, huella: huellaCodigo(p.id, codigo), email: destino, minutos: CODIGO_MINUTOS, ip,
  });
  const mensaje = correoDelCodigo(pilaDe(p.nombre), codigo);
  if (CODIGOS_A) mensaje.subject = `[Portal en pruebas] Código de ${nombrePropio(p.nombre_completo || p.nombre)} (ficha ${p.id}): ${codigo}`;
  const cc = await copiaDePruebas();
  const envio = await correo.enviarCorreo({ to: destino, ...(cc ? { cc } : {}), ...mensaje });
  if (!envio.enviado) {
    console.error(`❌ [Portal] el código de la ficha ${p.id} no salió: ${envio.motivo}`);
    return { ok: false, motivo: 'correo' };
  }
  await repo.marcarEnviado(id);
  console.log(`🔑 [Portal] código de la ficha ${p.id} mandado a ${ocultarEmail(destino)}${CODIGOS_A ? ' (buzón de pruebas)' : ''}`);
  return { ok: true, email: ocultarEmail(destino) };
}

/**
 * PASO 2: el código. Devuelve { ok: true, testigo } —lo que va en la cookie— o
 * { ok: false, motivo: 'codigo', quedan } / 'caducado' / 'agotado'.
 */
async function entrar({ dni, codigo, ip, agente }) {
  const doc = normalizarDni(dni);
  const cod = String(codigo || '').replace(/\D/g, '');
  const p = pareceDni(doc) ? await repo.porDni(doc) : null;
  const vivo = p ? await repo.codigoVivo(p.id) : null;
  if (!vivo) return { ok: false, motivo: 'caducado' };

  const acierta = cod.length === 6 && iguales(huellaCodigo(p.id, cod), vivo.huella);
  const r = await repo.intentar(vivo.id, acierta, CODIGO_INTENTOS);
  if (!r) return { ok: false, motivo: 'caducado' };
  if (!acierta || !r.usado) {
    return r.anulado ? { ok: false, motivo: 'agotado' } : { ok: false, motivo: 'codigo', quedan: CODIGO_INTENTOS - r.intentos };
  }

  const testigo = crypto.randomBytes(32).toString('base64url');
  await repo.nuevaSesion({ conductorId: p.id, huella: huellaTestigo(testigo), dias: SESION_DIAS, ip, agente });
  console.log(`🔓 [Portal] entra la ficha ${p.id}`);
  return { ok: true, testigo };
}

/** La persona de una cookie, o null. Alarga la sesión una vez al día. */
async function quienEs(testigo) {
  if (!testigo || String(testigo).length < 20) return null;
  const s = await repo.sesion(huellaTestigo(testigo));
  if (!s) return null;
  if (s.renovar) await repo.renovar(s.sesion_id, SESION_DIAS).catch(() => {});
  // `sesionId`: los avisos del móvil (db/333) van con la sesión con que se activaron.
  return { id: s.id, nombre: nombrePropio(s.nombre_completo), pila: pilaDe(s.nombre), telefono: s.telefono || null, sesionId: s.sesion_id };
}

async function salir(testigo) {
  if (testigo) await repo.cerrar(huellaTestigo(testigo));
}

// ── Lo que ve ────────────────────────────────────────────────────────────────

/** Sus turnos de hoy a 7 días (lo mismo que «Ver mis turnos» en WhatsApp). */
async function turnos(persona) {
  const t = await cobertura.proximosDe(persona.id);
  return {
    desde: t.desde, hasta: t.hasta, evento: t.evento,
    dias: t.entrada ? t.entrada.dias.map(d => ({
      fecha: d.fecha, hoy: !!d.hoy, trabaja: !!d.trabaja, sinPlan: !!d.sinPlan,
      turno: d.turno || '', matricula: d.matricula || '',
      recibeDe: d.recibeDe ? { nombre: nombrePropio(d.recibeDe.nombre), telefono: d.recibeDe.telefono || '', fecha: d.recibeDe.fecha, directo: !!d.recibeDe.directo } : null,
      entregaA: d.entregaA ? { nombre: nombrePropio(d.entregaA.nombre), telefono: d.entregaA.telefono || '', fecha: d.entregaA.fecha, directo: !!d.entregaA.directo } : null,
    })) : [],
  };
}

/** Sus semanas, de la más reciente a la más antigua, y cómo se calcula la nota. */
async function semanas(persona) {
  const M = puntuacion.MODELO;
  return {
    semanas: await puntuacion.semanasDe(persona.id),
    modelo: {
      pesos: { horas: Math.round(M.pesos.horas * 100), utilizacion: Math.round(M.pesos.utilizacion * 100), velocidad: Math.round(M.pesos.velocidad * 100) },
      bandas: M.bandas.filter(b => Number.isFinite(b.desde)).map(b => ({ letra: b.letra, desde: b.desde })),
      minDias: M.minDiasTrabajados,
    },
  };
}

// ── Tu mes: del 26 al 25, a mes en curso (02/12/2026) ──────────────────────
//
// Camilo: «tenemos que editar la fecha de facturación, que no sea del 1 al 30,
// sino del 26 al 25. De ahora en adelante, las variables se van a pagar a mes en
// curso, entonces ellos tienen que ver cuánto llevan en su facturación del 26 al
// 25 y además las propinas y peajes. También su plus de nocturnidad. Las horas
// justificadas con su respectiva revisión».
//
//   · EL PERIODO es el de la nómina base: del 26 del mes anterior al 25 del de
//     pago, y se cobra en la nómina de ese mes (nominas.periodoDeVariables).
//   · LOS NÚMEROS SON LOS DE LA NÓMINA, no otra copia: su fila de `calcular`
//     con esa ventana, hasta hoy, y solo él (nominas.variablesDe). Facturación,
//     propinas y peajes por día natural; la nocturnidad con el recorte del 75 %;
//     las horas justificadas que cuentan (aprobadas, sin las de días con marca).
//   · LA BARRA, contra el umbral del MBO FAS de su jornada (como desde el
//     19/10/2026: 40 h → 4.750, 32 h → 3.750). La ETT no la ve (el MBO es solo
//     de plantilla propia) y la nocturnidad la ve en horas: su plus se lo paga
//     la agencia, con su tarifa.
//   · SUS J, día a día, con su revisión (portal.repo.justificantesDe).
//   · SU NÓMINA HASTA HOY (11/12/2026, Camilo: «un simulador de nómina (…) que
//     ellos vean cuánto han generado hasta el momento (…) sin mostrar horas, solo
//     euros»): nominas.simuladorDe, la nómina real de esa persona hasta hoy, en
//     bruto. Solo plantilla propia.
//   · EL MES PASADO (28/12/2026, Camilo: «que se pueda ver la del mes pasado,
//     pero solo un mes anterior»): `anterior`, lo mismo con el periodo de antes,
//     entero. Ni uno más atrás. A quien entró después no se le ofrece.

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto',
  'septiembre', 'octubre', 'noviembre', 'diciembre'];
const hoyMadrid = () => new Intl.DateTimeFormat('en-CA',
  { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
// Quién responde de cada J (db/73), dicho para el conductor.
const AREA_J = { trafico: 'Tráfico', rrhh: 'RR. HH.', bolt: 'BOLT', taller: 'Taller', companero: 'Por un compañero' };

async function mes(persona, hoy = hoyMadrid(), { anterior = false } = {}) {
  const actual = nominas.periodoDeVariables(hoy);
  const previo = nominas.periodoPasado(hoy);
  const contratoPrevio = await repo.contratoEn(persona.id, previo.desde, previo.hasta);
  if (anterior && !contratoPrevio) return mes(persona, hoy);
  const periodo = anterior ? previo : actual;
  const hasta = hoy < periodo.hasta ? hoy : periodo.hasta;
  const [c, v, js] = await Promise.all([
    anterior ? contratoPrevio : repo.contrato(persona.id),
    nominas.variablesDe(persona.id, { hoy, anterior }),
    repo.justificantesDe(persona.id, periodo.desde, hasta),
  ]);
  const ett = !c || c.tipo === 'ett';
  // SU NÓMINA HASTA HOY (11/12/2026): la de la nómina real, en euros y sin horas.
  // Solo plantilla propia: a la ETT la paga la agencia.
  const nomina = ett ? null : await nominas.simuladorDe(persona.id, { hoy, anterior });
  const f = v.fila || {};
  const n = k => Number(f[k]) || 0;
  const jus = js.map(j => ({ ...j, area: AREA_J[j.tipo] || '' })).reverse();   // lo más nuevo arriba
  return {
    ett, hoy, nomina, anterior,
    // Para cambiar de uno a otro: las fechas de los dos, o null si el mes pasado no estaba.
    meses: contratoPrevio ? { este: { desde: actual.desde, hasta: actual.hasta }, pasado: { desde: previo.desde, hasta: previo.hasta } } : null,
    periodo: { desde: periodo.desde, hasta: periodo.hasta, hastaHoy: hasta, cobro: MESES[periodo.pago.mes - 1] },
    objetivo: ett ? null : await nominas.umbralFASDe(c.jornada),
    neto: n('neto'), propinas: n('propinas'), peajes: n('peajes'),
    nocturnas: { horas: n('nocturnasHoras'), quitadas: n('nocturnasHorasQuitadas'), euros: ett ? null : n('nocturnas'),
      exigida: Math.round(((v.config && v.config.utilExigida) || nominas.DEFAULTS.utilExigida) * 100) },
    justificadas: {
      lista: jus,
      // Las que cuentan para la nómina: aprobadas, desde su alta, sin las de un
      // día de vacaciones, permiso o baja. Es el número de su fila.
      horasQueCuentan: n('horasJustificadas'),
      aprobadas: jus.filter(j => j.estado === 'aprobada' && !j.marca).length,
      pendientes: jus.filter(j => j.estado === 'pendiente').length,
      rechazadas: jus.filter(j => j.estado === 'rechazada').length,
    },
  };
}

/**
 * SU EFECTIVO: lo que ha cobrado en efectivo en BOLT y lo que ha entregado,
 * quincena a quincena desde junio, de la ficha de Recaudación
 * (recaudacion.extractoDe). Quien no tiene ficha allí, sin nada.
 */
const r2 = n => Math.round(n * 100) / 100;

/**
 * SU EFECTIVO EN DOS COLUMNAS (20/11/2026, Camilo: «un desglose más de ingresos
 * y egresos: en una columna lo que ha recibido durante los meses y en otra las
 * veces que ha venido a dejar dinero, algo más limpio y no tan complicado»).
 * Del extracto de Recaudación (el mismo de la ventanilla, al céntimo):
 *   · porMes: lo que RECIBIÓ cada mes: lo cobrado en efectivo en BOLT (con la
 *     corrección de la oficina, si la hubo) y el dinero que se le dio (cambio,
 *     devoluciones), de lo más nuevo a lo más viejo;
 *   · entregas: cada vez que DEJÓ dinero (en mano, nómina, transferencia o un
 *     gasto suyo devuelto), de la más nueva a la más vieja.
 * recibido − entregado + lo que traía de antes de junio = el pendiente.
 */
function enDosColumnas(e) {
  const meses = new Map();
  const entregas = [];
  for (const q of e.quincenas) {
    const k = `${q.anio}-${String(q.mes).padStart(2, '0')}`;
    if (!meses.has(k)) meses.set(k, { clave: k, nombre: `${MESES[q.mes - 1]} ${q.anio}`, cobrado: 0, dado: 0, enCurso: false });
    const m = meses.get(k);
    m.cobrado = r2(m.cobrado + q.cobrado);
    if (q.enCurso) m.enCurso = true;
    for (const mv of q.movimientos) {
      if (mv.baja) entregas.push({ fecha: mv.fecha, que: mv.que, importe: mv.importe, referencia: mv.referencia, comprobante: mv.comprobante ? mv.id : null });
      else m.dado = r2(m.dado + mv.importe);
    }
  }
  const porMes = [...meses.values()].filter(m => m.cobrado || m.dado).sort((a, b) => b.clave.localeCompare(a.clave));
  entregas.sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
  return { ...e, recibido: r2(e.cobrado + e.dado), porMes, entregas };
}

async function efectivo(persona) {
  try { return enDosColumnas(await recaudacion.extractoDe(persona.id)); }
  catch (e) {
    if (/no existe/.test(e.message)) return { pendiente: 0, saldoInicial: 0, cobrado: 0, entregado: 0, dado: 0, recibido: 0, quincenas: [], porMes: [], entregas: [] };
    throw e;
  }
}

// ── Sus vacaciones, con el simulador (02/12/2026) ──────────────────────────
// Camilo: «Las vacaciones con el simulador de vacaciones y el número de días
// que llevan generadas desde su fecha de alta». Lo mismo que la ficha de
// /vacaciones (vacaciones.service.ficha) y su simulador (`simular`), contado
// para él. Solo plantilla propia: a la ETT se las da la agencia.

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const DIAS_SEMANA = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
const enLista = xs => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`);

async function vacacionesPagina(persona, consulta = {}, hoy = hoyMadrid()) {
  const vac = require('../Vacaciones/vacaciones.service');
  const [c, sol, ficha] = await Promise.all([
    repo.contrato(persona.id),
    require('../Ticketera/ticketera.service').vacacionesDelConductor(persona.id).catch(() => []),
    vac.ficha(persona.id, { hoy }).catch(() => null),
  ]);
  const ett = !!c && c.tipo === 'ett';
  const base = { hoy, ett, solicitudes: sol };
  if (!ficha) return { ...base, saldo: null };

  const saldo = {
    inicio: ficha.inicio, desdeElAlta: !!ficha.desdeElAlta, alta: ficha.alta,
    generadas: ficha.generadas, festivos: ficha.festivosSuman, disfrutadas: ficha.disfrutadas,
    saldo: ficha.saldo, programadas: ficha.programadas, saldoTras: ficha.saldoTras,
    diasQueGeneran: ficha.diasQueGeneran, deVacacionesHasta: ficha.deVacacionesHasta,
  };

  // EL SIMULADOR: el primer y el último día y los días que libra en ellas (de 2
  // a 6 desde db/332, 17/12/2026; antes siempre dos). Se proponen los de su cuadrante.
  const MIN = vac.LIBRA_MIN || 2, MAX = vac.LIBRA_MAX || 6;
  const q = consulta || {};
  const libra = [].concat(q.libra || []).map(Number).filter(x => Number.isInteger(x) && x >= 1 && x <= 7);
  const desde = String(q.desde || ''), hasta = String(q.hasta || '');
  let sim = null, error = null;
  if (q.desde !== undefined || q.hasta !== undefined) {
    if (!ISO.test(desde) || !ISO.test(hasta)) error = 'Pon el primer y el último día de tus vacaciones.';
    else if (desde < hoy) error = 'Elige días desde hoy.';
    else {
      try { sim = await vac.simular(persona.id, { desde, hasta, libra: libra.join(',') }, { hoy }); }
      catch (e) { error = /días que libra|dos días/.test(e.message) ? `Marca los días que libras durante las vacaciones: de ${MIN} a ${MAX}.` : e.message; }
    }
  }
  const sugeridas = await vac.libranzasSugeridas(persona.id, ISO.test(desde) ? desde : hoy, { hoy }).catch(() => null);
  const segun = sugeridas ? sugeridas.segunPlanificador || [] : [];
  const cuadrante = !sugeridas || sugeridas.sinPlan ? `Tu cuadrante no dice qué días libras: márcalos (de ${MIN} a ${MAX}).`
    : !segun.length ? `Según tu cuadrante no libras ningún día esa semana: marca los que libras (de ${MIN} a ${MAX}).`
      : segun.length < MIN ? `Según tu cuadrante libras el ${DIAS_SEMANA[segun[0] - 1]}: marca al menos otro.`
        : segun.length <= MAX ? `Según tu cuadrante libras ${enLista(segun.map(d => DIAS_SEMANA[d - 1]))}.`
          : `Según tu cuadrante no trabajas esa semana: marca los días que libras en tus vacaciones (de ${MIN} a ${MAX}).`;
  return {
    ...base, saldo,
    simulador: {
      desde, hasta, error, cuadrante,
      marcados: libra.length ? libra : (sugeridas ? sugeridas.propuestos || [] : []),
      resultado: sim && {
        desde: sim.desde, hasta: sim.hasta, naturales: sim.naturales, cuentan: sim.cuentan, libranzas: sim.libranzas,
        nuevos: sim.nuevos, yaDeVacaciones: sim.yaDeVacaciones, otraAusencia: sim.otraAusencia,
        diasQueLibra: enLista(sim.diasQueLibra || []), saldoTras: sim.saldoTras, quedaria: sim.quedaria,
        dias: sim.dias.map(d => ({ dia: d.dia, dow: d.dow, cuenta: !!d.cuenta, festivo: d.festivo || null, ya: d.ya || null })),
      },
    },
  };
}

/**
 * SUS VACACIONES: la última solicitud (y las de antes, hasta cinco en 120 días)
 * con lo que se decidió, y su saldo de hoy (solo plantilla propia: a la ETT se
 * las da la agencia). Null si no ha pedido nada ni tiene saldo que enseñar.
 */
async function vacacionesDe(persona) {
  const solicitudes = await require('../Ticketera/ticketera.service').vacacionesDelConductor(persona.id);
  let saldo = null;
  try { saldo = (await require('../Vacaciones/vacaciones.service').ficha(persona.id)).saldoTras; }
  catch (_) { /* ETT o sin contrato este año: sin saldo */ }
  if (!solicitudes.length && saldo == null) return null;
  return { solicitudes, ultima: solicitudes[0] || null, saldo };
}

/** La portada: el coche, el próximo turno, el dinero del mes, el efectivo y la última nota. */
async function inicio(persona) {
  // Si el dinero, el efectivo o el coche no se pueden leer, la portada sale igual, sin esa tarjeta.
  const fallo = que => e => { console.error(`❌ [Portal] ${que}:`, e.message); return null; };
  const [t, s, d, ef, co, hor] = await Promise.all([
    turnos(persona), puntuacion.semanasDe(persona.id),
    mes(persona).catch(fallo('mes')),
    efectivo(persona).catch(fallo('efectivo')),
    // El coche vinculado, para el resumen (require aquí: portal.coche usa este módulo).
    require('./portal.coche').estado(persona).catch(fallo('coche')),
    // Mis horas (24/11/2026): su estado en BOLT y, con coche, el cronómetro.
    require('./portal.horas').cronometro(persona).catch(fallo('horas')),
  ]);
  // Sus vacaciones (módulo 2 de RR. HH., 25/11/2026): lo que se decidió de lo
  // que pidió, y su saldo. Es el aviso de que se aprobaron o se rechazaron.
  const vac = await vacacionesDe(persona).catch(fallo('vacaciones'));
  // Los comunicados (db/305): arriba del todo, los fijos (db/336) y la tarjeta de los sin leer.
  const com = await require('../RRHH/comunicados.service').enInicio(persona).catch(fallo('comunicados')) || { fijos: [], sinLeer: [] };
  return {
    hoy: t.desde, hasta: t.hasta, mes: d, efectivo: ef, coche: co, horas: hor, vacaciones: vac, comunicados: com.sinLeer, comunicadosFijos: com.fijos,
    proximo: t.dias.find(d => d.trabaja) || null,
    hayPlan: t.dias.some(d => !d.sinPlan),
    evento: t.evento,
    ultima: s[0] || null,
    anterior: s[1] || null,
  };
}

module.exports = {
  pedirCodigo, entrar, quienEs, salir, inicio, turnos, semanas, mes, efectivo, vacacionesDe, vacacionesPagina,
  SESION_DIAS, COOKIE_DIAS,
  // Para el comprobador.
  _normalizarDni: normalizarDni, _ocultarEmail: ocultarEmail, _pilaDe: pilaDe, _correoDelCodigo: correoDelCodigo, _enDosColumnas: enDosColumnas,
};
