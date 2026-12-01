// ============================================================
// LA COMUNICACIÓN SEMANAL DE HORAS — la puerta (db/294, 25/11/2026)
// ============================================================
// Cada MARTES a las 09:00, la semana pasada (de lunes a domingo): a cada
// persona de plantilla propia que no llegó a sus horas, su carta entra en la
// cola de Firmas («Comunicación al trabajador», plantilla de YouTrust, sin SMS,
// por correo). Camilo: «cada martes, para que tráfico también pueda mandar
// solicitudes de justificantes y se aprueben». La cuenta, en ./comunicaciones.js.
//
// Diana las revisa en Firmas (una tarjeta por semana, que se cierra sola al no
// quedar ninguna por aprobar) y las aprueba; las manda Claude desde la
// plantilla. Sin email, se dice: «Falta el email del conductor».
'use strict';

const cuenta = require('./comunicaciones');
const repo = require('./comunicaciones.repo');
const firmasRepo = require('./firmas.repo');
const bitacora = require('../Operaciones/bitacora.service');
const libro = require('../../services/libro');
const calendario = require('../../services/calendario');
const tablero = require('../../services/tablero');
const organizacion = require('../../services/organizacion');
const tareasProgramadas = require('../../services/tareasProgramadas');

const T_SEMANA = 'comunicaciones_semana';
const dm = iso => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const SIN_EMAIL = 'Falta el email del conductor: ponlo en su ficha (Plantilla) para poder mandársela.';
// Firma con código por SMS (26/11/2026): sin móvil tampoco sale.
const SIN_MOVIL = 'Falta el móvil del conductor: ponlo en su ficha (Plantilla); la firma lleva un código por SMS.';

tablero.registrarTipo(T_SEMANA, { etiqueta: 'Comunicaciones de horas', abrir: 'Revisarlas en Firmas', cierreManual: false });

/**
 * Las cartas de una semana, sin guardar nada: quién debe horas y cuáles.
 * `dias`: para probarlo (Map de la bitácora); si no, se piden a la bitácora.
 * → [{ conductorId, alta, baja, objetivo, dias, horas, debe, lineas }] (solo las que llevan carta)
 */
async function calcularSemana(lunes, { dias = null } = {}) {
  const { domingo } = cuenta.semanaDe(lunes);
  const [contratos, justif, porDia] = await Promise.all([
    repo.propiaEnSemana(lunes, domingo), repo.justificadas(lunes, domingo),
    dias ? Promise.resolve(dias) : bitacora.diasDe({ desde: lunes, hasta: domingo }),
  ]);
  const out = [];
  const vistos = new Set();
  for (const k of contratos) {
    if (vistos.has(k.conductor_id)) continue;   // dos contratos propios en la semana: el primero (casi nunca)
    vistos.add(k.conductor_id);
    const c = cuenta.calcular({ dias: porDia.get(k.conductor_id) || [], alta: k.alta, baja: k.baja,
      justificadas: justif.get(k.conductor_id) || new Set() });
    if (c.carta) out.push({ conductorId: k.conductor_id, alta: k.alta, baja: k.baja, ...c });
  }
  return out;
}

/**
 * PREPARA LAS CARTAS de la semana de `lunes`: cada una, un envío por aprobar
 * en Firmas (una por persona y semana: repetirlo no duplica). → { nuevas, yaEstaban }
 */
async function prepararSemana(lunes, { cli = null, dias = null } = {}) {
  const { domingo } = cuenta.semanaDe(lunes);
  if (lunes !== cuenta.semanaDe(lunes).lunes) throw new Error('La semana empieza en lunes');
  const cartas = await calcularSemana(lunes, { dias });
  const bot = await firmasRepo.bot();
  const hacer = async c => {
    let nuevas = 0, yaEstaban = 0;
    for (const x of cartas) {
      if (await firmasRepo.deOrigen(c, 'semana', `${lunes}|${x.conductorId}`)) { yaEstaban++; continue; }
      const firmante = await firmasRepo.firmanteDe(Number(x.conductorId), c);
      await firmasRepo.insertar(c, {
        tipo: 'comunicacion', origen: 'semana', origenId: `${lunes}|${x.conductorId}`, conductorId: Number(x.conductorId),
        titulo: `Comunicación de horas: semana del ${dm(lunes)} al ${dm(domingo)}`,
        firmante, creadoPor: bot,
        detalle: { semana: { desde: lunes, hasta: domingo }, dias: x.dias, objetivo: x.objetivo, horas: x.horas,
          debe: x.debe, lineas: x.lineas, ...cuenta.textos(x) },
        nota: !firmante || !firmante.email ? SIN_EMAIL : (!firmante.movil ? SIN_MOVIL : null),
      });
      nuevas++;
    }
    if (nuevas) await tarjetaDeLaSemana(c, lunes, domingo);
    return { nuevas, yaEstaban, cartas: cartas.length };
  };
  const firma = { usuarioId: bot, origen: 'comunicaciones de horas', accion: 'alta', motivo: `Las de la semana del ${dm(lunes)} al ${dm(domingo)}` };
  return cli ? libro.firmar(cli, firma).then(() => hacer(cli)) : libro.conFirma(firma, hacer);
}

async function tarjetaDeLaSemana(cli, lunes, domingo) {
  const n = await repo.porAprobarDe(cli, lunes);
  if (!n) return;
  const titulares = await organizacion.quienes('firmas_aprobar', { conSuplentes: false }).catch(() => []);
  const titulo = `Revisar ${n} ${n === 1 ? 'comunicación' : 'comunicaciones'} de horas (semana del ${dm(lunes)} al ${dm(domingo)})`;
  const t = await tablero.nacer(cli, {
    tipo: T_SEMANA, origenId: lunes, enlace: '/firmas', sensible: true, titulo,
    descripcion: 'Quien no llegó a las horas de su contrato la semana pasada. Revisa cada una en Firmas (sus días y lo que debe) y apruébala o descártala; las aprobadas se mandan desde la plantilla de YouTrust, por correo y con código por SMS.',
    responsableId: titulares.length ? titulares[0].id : null, plazoDias: 1,
  });
  if (!t.nueva) await tablero.ajustarPorOrigen(cli, { tipo: T_SEMANA, origenId: lunes, titulo });
}

/** Si ya no queda ninguna de esa semana por aprobar, su tarjeta se cierra. */
async function cerrarSiHecha(cli, origenId, autorId = null) {
  const lunes = String(origenId || '').split('|')[0];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(lunes)) return;
  if (await repo.porAprobarDe(cli, lunes)) return;
  await tablero.cerrarPorOrigen(cli, { tipo: T_SEMANA, origenId: lunes, autorId, nota: 'Revisadas todas las de la semana' });
}

// ── PERSONALIZAR UNA CARTA (01/12/2026) ────────────────────────────────────
// Camilo, con un conductor suspendido de empleo y sueldo unos días y sin plaza
// otros: la carta solo le pedía 8 h por los días que el cuadrante le dio. «Que
// se pueda personalizar la carta: si fue suspendido, cuántos días quiero
// cobrarle, o cuántas horas de X día». Quien la aprueba dice, día a día, lo que
// debe; queda lo calculado (`personalizada.calculado`) y por qué se cambió.
const r1 = n => Math.round(n * 10) / 10;
const error = (msg, status = 400) => Object.assign(new Error(msg), { status });

async function diasDeLaCarta(f) {
  const x = f.detalle || {};
  if (f.tipo !== 'comunicacion' || !x.semana) throw error('Solo se personaliza la carta de horas', 409);
  const { desde, hasta } = x.semana;
  const [porDia, persona, justif] = await Promise.all([
    bitacora.diasDe({ desde, hasta }), repo.deLaPersona(f.conductor_id, desde, hasta), repo.justificadasDe(f.conductor_id, desde, hasta),
  ]);
  return { x, dias: porDia.get(String(f.conductor_id)) || [], persona, justif };
}

/**
 * LA SEMANA DE UNA CARTA, para personalizarla: cada día con lo que fue, lo que
 * hizo y lo que debe ahora en la carta; su contrato y lo que sería por contrato.
 */
async function semanaDeLaCarta(f) {
  const { x, dias, persona, justif } = await diasDeLaCarta(f);
  const enCarta = new Map((x.lineas || []).map(l => [l.dia, l.debe]));
  const hizo = r1(dias.filter(d => !d.fuera).reduce((s, d) => s + (Number(d.horas) || 0), 0));
  return {
    semana: x.semana,
    dias: dias.map(d => ({ dia: d.dia, que: cuenta.queFue(d, { justificadas: justif, situaciones: persona.situaciones }),
      hizo: r1(Number(d.horas) || 0), debe: enCarta.get(d.dia) || 0 })),
    contrato: persona.contrato, hizo, debe: x.debe,
    calculado: x.personalizada ? x.personalizada.calculado : { debe: x.debe, objetivo: x.objetivo },
    porContrato: persona.contrato ? cuenta.porContrato({ lineas: x.lineas || [], contrato: persona.contrato, hizo }) : {},
    personalizada: x.personalizada || null,
  };
}

/** El `detalle` nuevo de una carta personalizada: las líneas, el total y los huecos de la plantilla. */
async function detallePersonalizado(f, { pedidos, motivo, usuarioId }) {
  const { x, dias } = await diasDeLaCarta(f);
  const p = cuenta.personalizar({ dias, pedidos });
  if (!p.carta) throw error('Con 0 horas no hay carta: si no se le manda, descártala');
  const calculado = x.personalizada ? x.personalizada.calculado
    : { debe: x.debe, objetivo: x.objetivo, lineas: x.lineas || [] };
  return { ...x, lineas: p.lineas, debe: p.debe, ...cuenta.textos(p),
    personalizada: { calculado, motivo, por: usuarioId || null, cuando: new Date().toISOString() } };
}

// Cada martes a las 09:00, la semana pasada (de lunes a domingo).
tareasProgramadas.registrar({
  clave: 'comunicaciones.semana',
  descripcion: 'Cada martes a las 09:00, las comunicaciones de horas de la semana pasada (a la cola de Firmas)',
  desde: '2026-12-01',
  toca: ahora => tareasProgramadas.cuando.semanal(ahora, { dia: 2, hora: '09:00' }),
  hacer: ({ periodo, cli }) => prepararSemana(calendario.sumarDias(periodo, -8), { cli }),
});

module.exports = { calcularSemana, prepararSemana, cerrarSiHecha, semanaDeLaCarta, detallePersonalizado, SIN_EMAIL, SIN_MOVIL };
