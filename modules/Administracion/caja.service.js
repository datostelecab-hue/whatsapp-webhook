// ============================================================
// LA CAJA — LA PUERTA (ítem 12 de la hoja de ruta, db/314, 30/11/2026)
// ============================================================
// Ignacio («Roadmap del ERP Telecab — Camilo», ítem 12):
//   · Reciben efectivo Daiane, Ignacio y, solo como suplente, Fernando. Cada
//     cobro registra quién lo recibió, importe, conductor y fecha, y emite un
//     comprobante para el conductor. → `receptores`, `validarReceptor` (los usa
//     Recaudación al apuntar) y `comprobante` (PDF y portal, Camilo).
//   · Cada lunes Daiane cuenta la caja y la compara con el saldo del ERP
//     (recaudado, atesorado y disponible). Firman ella e Ignacio. Si Ignacio
//     recibió efectivo esa semana, firma como testigo Fernando o Angie. → `contar`,
//     `firmar`, `testigo`.
//   · Arqueo mensual de Ignacio con Angie, con la validación de Angie registrada.
//     → `contar({ tipo: 'mensual' })` y `validar`.
//   · Una diferencia crea una tarea de investigación para Daiane y un aviso
//     urgente a Ignacio. Cualquier céntimo (Camilo).
// Quién es quién sale de las FUNCIONES de la organización (ningún nombre aquí):
// 'caja_receptor', 'caja_arqueo' (cuenta el lunes), 'caja_firma' (firma y hace
// el mensual) y 'caja_testigo'. Angie no tiene usuario: su firma la apunta otro,
// con su nombre. Solo Madrid.
'use strict';

const repo = require('./caja.repo');
const recaudacionRepo = require('./recaudacion.repo');
const libro = require('../../services/libro');
const permisos = require('../../services/permisos');
const contadores = require('../../services/contadores');
const tablero = require('../../services/tablero');
const avisos = require('../../services/avisos');
const organizacion = require('../../services/organizacion');
const calendario = require('../../services/calendario');
const parametros = require('../../services/parametros');
const tareasProgramadas = require('../../services/tareasProgramadas');

const CLAVE_VER = '/caja';
const CLAVE_CONTAR = '/caja/contar';
const CLAVE_FIRMAR = '/caja/firmar';
const TOTAL = ['superadmin', 'desarrollador'];
const T_CONTAR = 'caja_contar';
const T_MENSUAL = 'caja_mensual';
const T_FIRMAR = 'caja_firmar';
const T_TESTIGO = 'caja_testigo';
const T_INVESTIGAR = 'caja_investigar';
const A_DESCUADRE = 'caja_descuadre';
const DESDE = '2026-12-01';
const DEN = [50000, 20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 20, 10, 5, 2, 1];

const ESTADOS = {
  contado: { etiqueta: 'Por firmar', tono: 'gold' },
  firmado: { etiqueta: 'Firmado', tono: 'green' },
  anulado: { etiqueta: 'Anulado', tono: 'muted' },
};
const TIPOS = { semanal: 'Conteo del lunes', mensual: 'Arqueo mensual' };

const error = (msg, status = 400) => Object.assign(new Error(msg), { status });
const texto = (v, max = 2000) => String(v == null ? '' : v).trim().slice(0, max);
const r2 = n => Math.round(n * 100) / 100;
const eur = n => `${(Number(n) || 0).toFixed(2).replace('.', ',')} €`;
const dmy = iso => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');

async function puede(quien, llave) {
  if (!quien || !quien.usuarioId) return false;
  if (TOTAL.includes(quien.rol) && llave === CLAVE_VER) return true;
  try { return (await permisos.clavesDe(quien.usuarioId)).has(llave); } catch (_) { return false; }
}
const exigir = async (quien, llave, que) => { if (!await puede(quien, llave)) throw error(que || 'No tienes permiso para esto', 403); };
async function puedes(quien) {
  const [contar, firmar, testigo] = await Promise.all([
    puede(quien, CLAVE_CONTAR), puede(quien, CLAVE_FIRMAR),
    quien && quien.usuarioId ? organizacion.tiene(quien.usuarioId, 'caja_testigo').catch(() => false) : false,
  ]);
  return { contar, firmar, testigo };
}
const ids = async funcion => (await organizacion.quienes(funcion).catch(() => [])).map(p => Number(p.id));
const primero = async (funcion, { conSuplentes = false } = {}) => {
  const t = await organizacion.quienes(funcion, { conSuplentes }).catch(() => []);
  return t.length ? t[0].id : null;
};

// ── Quién recibe y el comprobante (los usa Recaudación) ────────────────────
/** Quienes pueden recibir efectivo: los titulares primero, el suplente después. */
const receptores = () => organizacion.quienes('caja_receptor').catch(() => []);

/** Que quien recibió el dinero sea de los que reciben. → id */
async function validarReceptor(recibidoPor) {
  const id = Number(recibidoPor);
  if (!Number.isInteger(id) || id <= 0) throw error('Di quién recibió el efectivo: un cobro no se apunta sin receptor');
  const r = await receptores();
  if (!r.some(p => Number(p.id) === id)) throw error('Quien recibió el efectivo tiene que tener la función «Recibe efectivo» (Organización)');
  return id;
}

/**
 * El COMPROBANTE de un cobro en mano, en PDF. Desde el portal, `conductorId`
 * dice de quién tiene que ser (y uno anulado no se da).
 */
async function comprobante(movimientoId, { conductorId = null } = {}) {
  const m = await repo.movimiento(movimientoId);
  if (!m || m.tipo !== 'presencial' || !m.conductor_id) return null;
  if (conductorId != null && (String(m.conductor_id) !== String(conductorId) || m.anulado)) return null;
  const pdf = require('./comprobante.pdf');
  return { buffer: Buffer.from(await pdf.generar(m)), nombre: pdf.nombreFichero(m), mime: 'application/pdf' };
}

// ── Lo que dice el ERP ahora mismo ─────────────────────────────────────────
/**
 * RECAUDADO: lo cobrado en mano desde el último conteo. ATESORADO: lo que
 * debería haber en el cajón (el efectivo del cuadre de Recaudación). DISPONIBLE:
 * lo atesorado menos el fondo fijo de cambio.
 */
async function cifras(cli = null) {
  const [cuadre, ultimo, fondo] = await Promise.all([recaudacionRepo.cuadre(), repo.ultimo(cli), parametros.valor('caja.fondo_cambio')]);
  // Sin conteo anterior, lo de la última semana.
  const desde = ultimo ? ultimo.contado_at : new Date(Date.now() - 7 * 86400000);
  const rec = await repo.recaudadoDesde(cli, desde);
  const f = r2(Number(fondo) || 0);
  return { atesorado: r2(cuadre.efectivo), recaudado: r2(rec.total), cobros: rec.n, fondo: f, disponible: r2(cuadre.efectivo - f),
    ultimo: ultimo ? { id: ultimo.id, tipo: ultimo.tipo, fecha: ultimo.fecha } : null };
}

/** Lo contado: el recuento de billetes y monedas, en céntimos. */
function contarDesglose(desglose) {
  const d = {};
  let centimos = 0;
  for (const c of DEN) {
    const n = Number((desglose || {})[String(c)] || 0);
    if (!Number.isInteger(n) || n < 0) throw error('Cada billete y cada moneda va en un número entero, cero o más');
    if (n) { d[String(c)] = n; centimos += c * n; }
  }
  return { desglose: d, centimos };
}

// ── Las tarjetas y el aviso ────────────────────────────────────────────────
tablero.registrarTipo(T_CONTAR, { etiqueta: 'Contar la caja del lunes', abrir: 'Contar la caja', cierreManual: false });
tablero.registrarTipo(T_MENSUAL, { etiqueta: 'Arqueo mensual de la caja', abrir: 'Hacer el arqueo', cierreManual: false });
tablero.registrarTipo(T_FIRMAR, { etiqueta: 'Firmar el conteo de la caja', abrir: 'Firmar', cierreManual: false });
tablero.registrarTipo(T_TESTIGO, { etiqueta: 'Firmar como testigo de la caja', abrir: 'Firmar como testigo', cierreManual: false });
// La investigación la cierra quien investiga, con lo que encontró.
tablero.registrarTipo(T_INVESTIGAR, { etiqueta: 'Diferencia en la caja', abrir: 'Investigar la diferencia', cierreManual: true });
avisos.registrarTipo(A_DESCUADRE, { etiqueta: 'La caja no cuadra', modulo: 'caja', icono: 'fa-cash-register', urgente: true });

const cerrar = (cli, tipo, origenId, autorId, nota) => tablero.cerrarPorOrigen(cli, { tipo, origenId: String(origenId), autorId, nota });

// ── Contar ─────────────────────────────────────────────────────────────────
/**
 * CONTAR la caja: el lunes (Daiane) o el arqueo mensual (Ignacio, con Angie).
 * Lo que dice el ERP queda congelado con el conteo. → { id, diferencia, requiereTestigo }
 */
async function contar({ tipo = 'semanal', desglose, nota } = {}, quien = {}) {
  if (!TIPOS[tipo]) throw error('El conteo es del lunes o el arqueo mensual');
  await exigir(quien, CLAVE_CONTAR, 'Contar la caja es de quien tiene la llave «Caja · contar»');
  if (tipo === 'mensual') await exigir(quien, CLAVE_FIRMAR, 'El arqueo mensual lo hace quien firma la caja');
  const { desglose: d, centimos } = contarDesglose(desglose);
  const hoy = calendario.hoy();
  const firmantes = await ids('caja_firma');
  const r = await libro.conFirma({ usuarioId: quien.usuarioId, origen: 'caja', accion: 'alta', motivo: `${TIPOS[tipo]}: ${eur(centimos / 100)}` }, async cli => {
    if (await repo.yaContado(cli, tipo, hoy)) throw error(`Hoy ya hay un ${TIPOS[tipo].toLowerCase()}: anúlalo si hay que repetirlo`, 409);
    const c = await cifras(cli);
    const contado = r2(centimos / 100);
    const diferencia = r2(contado - c.atesorado);
    // Si quien firma recibió efectivo desde el último lunes, hace falta testigo.
    const desdeLunes = (await repo.ultimoSemanal(cli)) || new Date(Date.now() - 7 * 86400000);
    const requiereTestigo = tipo === 'semanal' && await repo.recibieron(cli, firmantes, desdeLunes);
    const id = await repo.insertar(cli, { tipo, fecha: hoy, contado, desglose: d, recaudado: c.recaudado, atesorado: c.atesorado,
      fondo: c.fondo, disponible: c.disponible, diferencia, nota: texto(nota), contadoPor: quien.usuarioId, requiereTestigo });
    const enlace = `/caja#${id}`;
    if (tipo === 'semanal') {
      await cerrar(cli, T_CONTAR, hoy, quien.usuarioId, 'Contada');
      await tablero.nacer(cli, { tipo: T_FIRMAR, origenId: id, enlace, sensible: true, plazoDias: 1, responsableId: await primero('caja_firma'),
        titulo: `Firmar el conteo de la caja del ${dmy(hoy)}`,
        descripcion: `Contado ${eur(contado)}; el ERP decía ${eur(c.atesorado)}${diferencia ? ` (diferencia de ${eur(diferencia)})` : ': cuadra'}.` });
      if (requiereTestigo) {
        await tablero.nacer(cli, { tipo: T_TESTIGO, origenId: id, enlace, sensible: true, plazoDias: 1, responsableId: await primero('caja_testigo'),
          titulo: `Firmar como testigo el conteo de la caja del ${dmy(hoy)}`,
          descripcion: 'Quien firma la caja recibió efectivo esa semana: hace falta un testigo (o la firma de un testigo sin usuario, apuntada en el conteo).' });
      }
    } else {
      await cerrar(cli, T_MENSUAL, hoy.slice(0, 7), quien.usuarioId, 'Hecho');
    }
    // UNA DIFERENCIA: tarea de investigación y aviso urgente.
    if (diferencia !== 0) {
      await tablero.nacer(cli, { tipo: T_INVESTIGAR, origenId: id, enlace, sensible: true, plazoDias: 2, responsableId: await primero('caja_arqueo'),
        titulo: `La caja no cuadra: ${diferencia > 0 ? 'sobran' : 'faltan'} ${eur(Math.abs(diferencia))} (${dmy(hoy)})`,
        descripcion: `${TIPOS[tipo]} del ${dmy(hoy)}: contado ${eur(contado)}, el ERP decía ${eur(c.atesorado)}. Busca de dónde sale y ciérrala con lo que encuentres.` });
    }
    return { id, contado, atesorado: c.atesorado, diferencia, requiereTestigo };
  });
  if (r.diferencia !== 0) {
    for (const uid of firmantes) {
      await avisos.emitir({ tipo: A_DESCUADRE, origenId: `${r.id}|${uid}`, usuarioId: uid, enlace: `/caja#${r.id}`, urgente: true,
        titulo: `La caja no cuadra: ${r.diferencia > 0 ? 'sobran' : 'faltan'} ${eur(Math.abs(r.diferencia))}`,
        texto: `Contado ${eur(r.contado)}; el ERP decía ${eur(r.atesorado)}.`, autorId: quien.usuarioId }).catch(e => console.error('⚠️ [Caja] aviso:', e.message));
    }
  }
  avisarCambio();
  return r;
}

/** Cambia el estado a «firmado» si ya tiene todo lo que le hace falta. */
function completo(a) {
  if (a.tipo === 'mensual') return !!a.validado_externo;
  return !!a.firmado_el && (!a.requiere_testigo || !!a.testigo);
}

/** FIRMAR el conteo del lunes (Ignacio). No lo firma quien lo contó. */
async function firmar(id, quien = {}) {
  await exigir(quien, CLAVE_FIRMAR, 'Firmar la caja es de quien tiene la llave «Caja · firmar»');
  const r = await libro.conFirma({ usuarioId: quien.usuarioId, origen: 'caja', accion: 'cambio', motivo: 'Conteo de caja firmado' }, async cli => {
    const a = await cargar(cli, id);
    if (a.tipo !== 'semanal') throw error('El arqueo mensual no se firma aquí: se registra su validación');
    if (a.estado !== 'contado' || a.firmado_el) throw error('Este conteo ya está firmado o anulado', 409);
    if (Number(a.contado_por) === Number(quien.usuarioId)) throw error('El conteo lo firma otra persona, no quien lo contó');
    await repo.cambiar(cli, a.id, { firmado_por: quien.usuarioId, firmado_at: 'now' });
    await cerrar(cli, T_FIRMAR, a.id, quien.usuarioId, 'Firmado');
    const b = await cargar(cli, id);
    if (completo(b)) await repo.cambiar(cli, a.id, { estado: 'firmado' });
    return { estado: completo(b) ? 'firmado' : 'contado', faltaTestigo: b.requiere_testigo && !b.testigo };
  });
  avisarCambio();
  return r;
}

/**
 * EL TESTIGO: quien tiene la función de testigo (Fernando) firma; o se apunta
 * la firma de alguien sin usuario (Angie), con su nombre.
 */
async function testigo(id, { externo, nota } = {}, quien = {}) {
  const pu = await puedes(quien);
  const ext = texto(externo, 80);
  if (ext && !pu.contar && !pu.firmar) throw error('Apuntar la firma de un testigo sin usuario es de quien cuenta o firma la caja', 403);
  if (!ext && !pu.testigo) throw error('Firmar como testigo es de quien tiene la función «Testigo del arqueo de caja»', 403);
  const r = await libro.conFirma({ usuarioId: quien.usuarioId, origen: 'caja', accion: 'cambio',
    motivo: ext ? `Testigo de la caja: ${ext}${texto(nota) ? ` (${texto(nota)})` : ''}` : 'Firmado como testigo de la caja' }, async cli => {
    const a = await cargar(cli, id);
    if (a.tipo !== 'semanal' || !a.requiere_testigo) throw error('Este conteo no necesita testigo');
    if (a.estado !== 'contado' || a.testigo) throw error('Este conteo ya tiene testigo, o está anulado', 409);
    if (!ext && [Number(a.contado_por)].includes(Number(quien.usuarioId))) throw error('El testigo no puede ser quien contó');
    await repo.cambiar(cli, a.id, ext
      ? { testigo_externo: ext, testigo_at: 'now', testigo_apuntado_por: quien.usuarioId }
      : { testigo_por: quien.usuarioId, testigo_at: 'now', testigo_apuntado_por: quien.usuarioId });
    await cerrar(cli, T_TESTIGO, a.id, quien.usuarioId, ext ? `Firmó ${ext}` : 'Firmado');
    const b = await cargar(cli, id);
    if (completo(b)) await repo.cambiar(cli, a.id, { estado: 'firmado' });
    return { estado: completo(b) ? 'firmado' : 'contado' };
  });
  avisarCambio();
  return r;
}

/** LA VALIDACIÓN DE ANGIE del arqueo mensual, apuntada por quien firma la caja. */
async function validar(id, { externo, nota } = {}, quien = {}) {
  await exigir(quien, CLAVE_FIRMAR, 'La validación del arqueo mensual la apunta quien firma la caja');
  const ext = texto(externo, 80);
  if (ext.length < 2) throw error('Di quién lo validó');
  const r = await libro.conFirma({ usuarioId: quien.usuarioId, origen: 'caja', accion: 'cambio',
    motivo: `Arqueo mensual validado por ${ext}${texto(nota) ? ` (${texto(nota)})` : ''}` }, async cli => {
    const a = await cargar(cli, id);
    if (a.tipo !== 'mensual') throw error('Solo se valida el arqueo mensual');
    if (a.estado !== 'contado') throw error('Este arqueo ya está validado o anulado', 409);
    await repo.cambiar(cli, a.id, { validado_externo: ext, validado_at: 'now', validado_apuntado_por: quien.usuarioId, estado: 'firmado' });
    return { estado: 'firmado' };
  });
  avisarCambio();
  return r;
}

/** ANULAR un conteo (mal contado): no se borra. Las tarjetas que esperaban, se cierran. */
async function anular(id, { motivo } = {}, quien = {}) {
  const pu = await puedes(quien);
  if (!pu.contar && !pu.firmar) throw error('Anular un conteo es de quien cuenta o firma la caja', 403);
  const mo = texto(motivo);
  if (mo.length < 3) throw error('Di por qué se anula');
  const r = await libro.conFirma({ usuarioId: quien.usuarioId, origen: 'caja', accion: 'cambio', motivo: `Conteo de caja anulado: ${mo}` }, async cli => {
    const a = await cargar(cli, id);
    if (a.estado === 'anulado') throw error('Ya está anulado', 409);
    await repo.cambiar(cli, a.id, { estado: 'anulado', anulado_at: 'now', anulado_por: quien.usuarioId, anulado_motivo: mo });
    for (const t of [T_FIRMAR, T_TESTIGO]) await cerrar(cli, t, a.id, quien.usuarioId, `Anulado: ${mo}`);
    return { estado: 'anulado' };
  });
  avisarCambio();
  return r;
}

async function cargar(cli, id) {
  const a = await repo.porId(String(id), cli);
  if (!a) throw error('No existe ese conteo', 404);
  return a;
}

// ── Comprobar sin escribir (la IA, etapa 2, db/328) ────────────────────────
// La IA PREPARA el conteo o la firma, se lo enseña a la persona y solo se hace
// cuando ella lo confirma. Para enseñarlo hay que saber si saldría bien sin
// tocar nada: estas dos repiten, en el mismo orden y con los mismos mensajes,
// lo que miran `contar`, `firmar`, `testigo`, `validar` y `anular` antes de
// escribir. Al confirmarse, la de verdad lo vuelve a mirar todo dentro de su
// transacción (otro pudo contar entre medias).

/**
 * Lo que saldría de CONTAR ahora: lo contado, lo que dice el ERP, la diferencia
 * y si hará falta testigo. → { tipo, etiqueta, fecha, contado, atesorado,
 * recaudado, fondo, disponible, diferencia, requiereTestigo, desglose }
 */
async function comprobarConteo({ tipo = 'semanal', desglose } = {}, quien = {}) {
  if (!TIPOS[tipo]) throw error('El conteo es del lunes o el arqueo mensual');
  await exigir(quien, CLAVE_CONTAR, 'Contar la caja es de quien tiene la llave «Caja · contar»');
  if (tipo === 'mensual') await exigir(quien, CLAVE_FIRMAR, 'El arqueo mensual lo hace quien firma la caja');
  const { desglose: d, centimos } = contarDesglose(desglose);
  const hoy = calendario.hoy();
  if (await repo.yaContado(null, tipo, hoy)) throw error(`Hoy ya hay un ${TIPOS[tipo].toLowerCase()}: anúlalo si hay que repetirlo`, 409);
  const c = await cifras();
  const contado = r2(centimos / 100);
  const desdeLunes = (await repo.ultimoSemanal(null)) || new Date(Date.now() - 7 * 86400000);
  const requiereTestigo = tipo === 'semanal' && await repo.recibieron(null, await ids('caja_firma'), desdeLunes);
  return { tipo, etiqueta: TIPOS[tipo], fecha: hoy, contado, atesorado: c.atesorado, recaudado: c.recaudado, fondo: c.fondo,
    disponible: c.disponible, diferencia: r2(contado - c.atesorado), requiereTestigo, desglose: d };
}

/**
 * Lo que comprueban FIRMAR, el TESTIGO, VALIDAR y ANULAR un conteo, sin
 * escribir. `accion`: 'firmar' | 'testigo' | 'validar' | 'anular'; `datos`:
 * { externo, motivo } según la acción. → { arqueo, quedara } (el estado en que
 * quedaría: 'firmado', 'contado' si aún le falta algo, o 'anulado').
 */
async function comprobarCierre(accion, id, { externo, motivo } = {}, quien = {}) {
  if (accion === 'firmar') {
    await exigir(quien, CLAVE_FIRMAR, 'Firmar la caja es de quien tiene la llave «Caja · firmar»');
    const a = await cargar(null, id);
    if (a.tipo !== 'semanal') throw error('El arqueo mensual no se firma aquí: se registra su validación');
    if (a.estado !== 'contado' || a.firmado_el) throw error('Este conteo ya está firmado o anulado', 409);
    if (Number(a.contado_por) === Number(quien.usuarioId)) throw error('El conteo lo firma otra persona, no quien lo contó');
    return { arqueo: a, quedara: completo({ ...a, firmado_el: 'ahora' }) ? 'firmado' : 'contado' };
  }
  if (accion === 'testigo') {
    const pu = await puedes(quien);
    const ext = texto(externo, 80);
    if (ext && !pu.contar && !pu.firmar) throw error('Apuntar la firma de un testigo sin usuario es de quien cuenta o firma la caja', 403);
    if (!ext && !pu.testigo) throw error('Firmar como testigo es de quien tiene la función «Testigo del arqueo de caja»', 403);
    const a = await cargar(null, id);
    if (a.tipo !== 'semanal' || !a.requiere_testigo) throw error('Este conteo no necesita testigo');
    if (a.estado !== 'contado' || a.testigo) throw error('Este conteo ya tiene testigo, o está anulado', 409);
    if (!ext && Number(a.contado_por) === Number(quien.usuarioId)) throw error('El testigo no puede ser quien contó');
    return { arqueo: a, quedara: completo({ ...a, testigo: ext || 'firmado' }) ? 'firmado' : 'contado' };
  }
  if (accion === 'validar') {
    await exigir(quien, CLAVE_FIRMAR, 'La validación del arqueo mensual la apunta quien firma la caja');
    if (texto(externo, 80).length < 2) throw error('Di quién lo validó');
    const a = await cargar(null, id);
    if (a.tipo !== 'mensual') throw error('Solo se valida el arqueo mensual');
    if (a.estado !== 'contado') throw error('Este arqueo ya está validado o anulado', 409);
    return { arqueo: a, quedara: 'firmado' };
  }
  if (accion === 'anular') {
    const pu = await puedes(quien);
    if (!pu.contar && !pu.firmar) throw error('Anular un conteo es de quien cuenta o firma la caja', 403);
    if (texto(motivo).length < 3) throw error('Di por qué se anula');
    const a = await cargar(null, id);
    if (a.estado === 'anulado') throw error('Ya está anulado', 409);
    return { arqueo: a, quedara: 'anulado' };
  }
  throw error('Esa acción no existe en la caja');
}

// ── Las tarjetas del lunes y del mes ───────────────────────────────────────
/** El lunes: la tarjeta de contar; el primer lunes del mes, además la del arqueo mensual. */
async function abrirLunes({ cli, fecha }) {
  if (!await repo.hayTabla()) return { tarjetas: 0 };
  if (!cli) return libro.conFirma({ usuarioId: null, origen: 'caja', accion: 'alta', motivo: 'Tarjetas de la caja del lunes' }, c => abrirLunes({ cli: c, fecha }));
  let n = 0;
  if (!await repo.yaContado(cli, 'semanal', fecha)) {
    await tablero.nacer(cli, { tipo: T_CONTAR, origenId: fecha, enlace: '/caja', sensible: true, plazoDias: 0,
      responsableId: await primero('caja_arqueo'), titulo: `Contar la caja (lunes ${dmy(fecha)})`,
      descripcion: 'Cuenta el efectivo, billete a billete, y compáralo con lo que dice el ERP. Luego la firma quien firma la caja.' });
    n++;
  }
  if (Number(fecha.slice(8, 10)) <= 7) {
    await tablero.nacer(cli, { tipo: T_MENSUAL, origenId: fecha.slice(0, 7), enlace: '/caja', sensible: true, plazoDias: 5,
      responsableId: await primero('caja_firma'), titulo: `Arqueo mensual de la caja (${fecha.slice(5, 7)}/${fecha.slice(0, 4)})`,
      descripcion: 'Cuenta la caja con quien lo valida y apunta su validación en el arqueo.' });
    n++;
  }
  return { tarjetas: n };
}

tareasProgramadas.registrar({
  clave: 'caja.lunes',
  descripcion: 'Cada lunes a las 09:00: la tarjeta de contar la caja y, el primer lunes del mes, la del arqueo mensual',
  desde: DESDE,
  toca: ahora => tareasProgramadas.cuando.semanal(ahora, { dia: 1, hora: '09:00' }),
  hacer: ({ cli, periodo }) => abrirLunes({ cli, fecha: periodo }),
});

// ── Leer ───────────────────────────────────────────────────────────────────
async function lista(quien) {
  await exigir(quien, CLAVE_VER);
  const base = { estados: ESTADOS, tipos: TIPOS, denominaciones: DEN };
  if (!await repo.hayTabla()) return { filas: [], sinTabla: true, ...base };
  const [filas, ahora, pu] = await Promise.all([repo.lista(), cifras(), puedes(quien)]);
  return { filas, ahora, sinTabla: false, ...base, puede: pu };
}

async function ficha(id, quien) {
  await exigir(quien, CLAVE_VER);
  const [a, pu] = await Promise.all([cargar(null, id), puedes(quien)]);
  return { ...a, puede: pu };
}

// ── El número del menú ─────────────────────────────────────────────────────
let cuenta = null;
function avisarCambio() { cuenta = null; contadores.cambio('caja'); }
contadores.registrarFuente('caja', {
  async contar(q) {
    const tiene = c => q && (q.permisos === null || (Array.isArray(q.permisos) && q.permisos.includes(c)));
    if (!tiene(CLAVE_FIRMAR) && !tiene(CLAVE_CONTAR)) return {};
    if (!cuenta || Date.now() - cuenta.en > 60000) {
      cuenta = { en: Date.now(), valor: repo.hayTabla().then(h => (h ? repo.porFirmar() : 0)) };
      cuenta.valor.catch(() => { cuenta = null; });
    }
    const n = await cuenta.valor;
    return { 'caja.pendientes': { n, tono: 'aviso', titulo: `${n} ${n === 1 ? 'conteo' : 'conteos'} de caja por firmar` } };
  },
});

module.exports = {
  receptores, validarReceptor, comprobante, cifras, contar, firmar, testigo, validar, anular, abrirLunes, lista, ficha, puede,
  comprobarConteo, comprobarCierre,
  contarDesglose, ESTADOS, TIPOS, CLAVE_VER, CLAVE_CONTAR, CLAVE_FIRMAR, T_CONTAR, T_FIRMAR, T_TESTIGO, T_INVESTIGAR, T_MENSUAL,
};
