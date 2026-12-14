// ============================================================
// ¿QUIÉN TENÍA EL COCHE? (Administración, 02/12/2026)
// ============================================================
// Camilo: «un módulo nuevo en Madrid para administración, en la cual compruebe
// por hora y fecha quién pudo haber tenido el coche. Quién fue el último que
// tenía el coche, quién estaba planificado, quién estaba o no en el bot, quién
// estaba conectado en BOLT con dicha matrícula, etc.»
//
// Lo que decidió al preguntarle: una LLAVE PROPIA que se da persona a persona;
// preguntar a MAPON en el momento (dónde estaba el coche y a quién le atribuyó el
// trayecto); y un JUSTIFICANTE EN PDF con quién consultó y cuándo.
//
// Se pone una matrícula, un día y una hora, y sale lo que dice CADA fuente en
// una ventana alrededor (12 h antes y 3 h después):
//   · BOLT: quién estaba conectado con el coche (los tramos de `fv_tramo`, con
//     las cuentas prestadas).
//   · El cuadrante: quién estaba planificado en ese turno y en el de antes, y si
//     cada uno abrió turno en el bot (con este coche, con otro o con ninguno).
//   · El bot: los turnos y viajes fichados con el coche.
//   · Las puertas y el motor: quién los abrió, cerró, bloqueó o soltó.
//   · Mapon: dónde estaba el coche (en marcha o parado) y a quién atribuyó cada
//     trayecto; y las entradas y salidas de sus zonas.
//   · Los repostajes (la persona de la tarjeta) y los excesos de velocidad.
// Arriba, la misma propuesta que haría Multas (`multas.sugerencia`: BOLT,
// cuadrante y fichaje, con su regla de dudosa) y lo último que se sabe de
// quién lo tenía antes de esa hora.
//
// Cada fuente se lee por su lado: la que falla (Mapon caído, por ejemplo) sale
// con su error y las demás salen igual. Solo lectura: no escribe nada.
'use strict';

const repo = require('./quienCoche.repo');
const sugerencia = require('./multas.sugerencia');
const calendario = require('../../services/calendario');
const mapon = require('../../services/mapon');
const { HORA_DIA, HORA_NOCHE } = require('../../services/nucleo');

const VENTANA = { antes: 12, despues: 3 };          // horas alrededor de la consultada
const MAPON = { antes: 120, despues: 60 };         // minutos que se le piden a Mapon en el momento

const error = (msg, status = 400) => Object.assign(new Error(msg), { status });
const normMat = m => String(m || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const dmy = iso => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
// Sin los segundos: con Math.round, 09:59:45 salía «09:60» (revisión, 02/12/2026).
const hm = min => { const m = Math.floor(Number(min) || 0); return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
const partes = ts => calendario.partesMadrid(new Date(Number(ts) * 1000));
const n1 = v => (Math.round(Number(v) * 10) / 10).toLocaleString('es-ES');
const euros = v => `${(Number(v) || 0).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

// ── La hora, en Madrid ──────────────────────────────────────────────────────

/** Un instante con su día delante solo si no es el día consultado: «14:35» o «01/12 23:10». */
function reloj(dia) {
  const corto = ts => {
    if (ts == null) return '';
    const p = partes(ts);
    return p.fecha === dia ? hm(p.min) : `${p.fecha.slice(8, 10)}/${p.fecha.slice(5, 7)} ${hm(p.min)}`;
  };
  return {
    corto,
    largo: ts => (ts == null ? '' : `${dmy(partes(ts).fecha)} ${hm(partes(ts).min)}`),
    tramo: (a, b) => `${corto(a)} – ${b != null ? corto(b) : 'sigue'}`,
  };
}

/** El día de un turno y su ventana: día de 05:00 a 17:00; noche de 17:00 a 05:00 del día siguiente. */
function ventanaTurno(dia, turno) {
  const ini = turno === 'dia' ? calendario.instante(dia, HORA_DIA * 60) : calendario.instante(dia, HORA_NOCHE * 60);
  const fin = turno === 'dia' ? calendario.instante(dia, HORA_NOCHE * 60) : calendario.instante(calendario.sumarDias(dia, 1), HORA_DIA * 60);
  return { desde: Math.floor(ini.getTime() / 1000), hasta: Math.floor(fin.getTime() / 1000) };
}
const turnoAnterior = t => (t.turno === 'dia' ? { dia: calendario.sumarDias(t.dia, -1), turno: 'noche' } : { dia: t.dia, turno: 'dia' });
const nombreTurno = t => `turno de ${t.turno === 'dia' ? 'día' : 'noche'} del ${dmy(t.dia)}`;

/** Lo que llega de la pantalla: matrícula, día (aaaa-mm-dd) y hora (hh:mm). */
function leer({ matricula, fecha, hora } = {}) {
  const mat = normMat(matricula);
  if (!mat || mat.length < 4) throw error('Escribe la matrícula');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fecha || ''))) throw error('Elige el día');
  // Que exista (un 31/11 se iba al 1/12 y el justificante decía el 31) y no sea absurda.
  const d = new Date(`${fecha}T12:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== fecha || fecha < '2020-01-01') throw error('Ese día no existe: elige otro');
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hora || '').trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw error('Escribe la hora (hh:mm)');
  const instante = calendario.instante(fecha, Number(m[1]) * 60 + Number(m[2]));
  if (instante.getTime() > Date.now() + 60 * 1000) throw error('Esa hora todavía no ha llegado');
  return { mat, fecha, hora: `${m[1].padStart(2, '0')}:${m[2]}`, instante, ts: Math.floor(instante.getTime() / 1000) };
}

// ── Cada fuente, en filas ───────────────────────────────────────────────────
// Una sección: { id, titulo, icono, resumen, filas: [{ cuando, quien, que, ahora, despues }], notas, error }.
// `ahora`: la fila cubre el instante consultado. `despues`: es posterior.

const fila = (r, ts, { desde, hasta = desde }, quien, que) => ({
  cuando: hasta != null && hasta !== desde ? r.tramo(desde, hasta) : r.corto(desde),
  quien: quien || '—', que: que || '',
  ahora: desde <= ts && (hasta == null || hasta >= ts),
  despues: desde > ts,
  desdeTs: desde,
});

/** BOLT: los tramos seguidos de la misma persona y el mismo estado se juntan en una fila. */
function seccionBolt({ tramos, ultimo, frescura }, ts, r) {
  const juntos = [];
  for (const t of tramos) {
    const prev = juntos[juntos.length - 1];
    const d = Number(t.desde_ts), h = t.abierto ? null : Number(t.hasta_ts);
    // La misma cuenta y la MISMA persona: una cuenta prestada cambia de dueño a
    // medianoche, y juntarlas daba la noche entera al primero (revisión, 02/12/2026).
    if (prev && prev.uuid === t.conductor_uuid && String(prev.conductorId) === String(t.conductor_id) && prev.prestada === !!t.prestada
        && prev.conectado === !!t.conectado && prev.hasta != null && d - prev.hasta <= 60) {
      prev.hasta = h; prev.situaciones.add(t.situacion_txt);
      if (h == null) prev.hastaVisto = Number(t.hasta_ts);
    } else {
      juntos.push({ uuid: t.conductor_uuid, conductorId: t.conductor_id, nombre: t.nombre, conectado: !!t.conectado, desde: d, hasta: h,
        hastaVisto: h == null ? Number(t.hasta_ts) : null, situaciones: new Set([t.situacion_txt]), prestada: !!t.prestada });
    }
  }
  const filas = juntos.map(j => {
    const que = (j.conectado ? `Conectado (${[...j.situaciones].join(', ').toLowerCase()})` : 'Desconectado de BOLT: fue el último con el coche')
      + (j.prestada ? '. Con una cuenta prestada' : '')
      + (j.hasta == null ? `. Sigue abierto (última señal: ${r.corto(j.hastaVisto)})` : '');
    const f = fila(r, ts, { desde: j.desde, hasta: j.hasta }, j.nombre, que);
    // Un tramo ABIERTO no llega hasta hoy: llega hasta su última señal, con la
    // media hora de Multas. Si no, con la ingesta parada o un tramo huérfano, se
    // daba por «conectado a esa hora» a quien BOLT no veía desde hacía horas.
    if (j.hasta == null) f.ahora = j.desde <= ts && ts <= j.hastaVisto + sugerencia.VENTANA_BOLT_SEG;
    return { ...f,
      estado: j.conectado ? `estaba conectado con el coche (${[...j.situaciones].join(', ').toLowerCase()})` : 'tenía el coche, desconectado de BOLT' };
  });
  const notas = [];
  if (frescura != null && frescura < ts) notas.push(`BOLT solo tiene datos hasta las ${r.largo(frescura)}: lo de después todavía no ha llegado.`);
  let resumen;
  const aHora = filas.find(f => f.ahora);
  if (aHora) resumen = `A esa hora, ${aHora.quien} ${aHora.estado}.`;
  else if (ultimo) {
    const fin = Math.min(Number(ultimo.hasta_ts), ts);
    resumen = `A esa hora nadie estaba conectado con este coche. El último fue ${ultimo.nombre}, hasta las ${r.largo(fin)} (hace ${Math.round((ts - fin) / 60)} min).`;
  } else resumen = 'BOLT no tiene a nadie con este coche antes de esa hora.';
  return { id: 'bolt', titulo: 'BOLT', icono: 'fa-mobile-screen', resumen, filas, notas };
}

/** El cuadrante del turno de esa hora y del de antes, y si cada uno estaba en el bot. */
function seccionCuadrante({ plan, botDe, turno, previo, coche }, ts, r, mat) {
  const turnos = [{ ...previo, ...ventanaTurno(previo.dia, previo.turno) }, { ...turno, ...ventanaTurno(turno.dia, turno.turno) }];
  const filas = [];
  for (const t of turnos) {
    const gente = plan.filter(p => p.dia === t.dia && p.turno === t.turno);
    for (const p of gente) {
      const suyos = botDe.filter(b => Number(b.conductor_id) === Number(p.conductor_id)
        && Number(b.desde_ts) < t.hasta && (b.hasta_ts == null ? true : Number(b.hasta_ts) > t.desde));
      const conEste = suyos.filter(b => normMat(b.matricula) === mat);
      const conOtro = suyos.filter(b => normMat(b.matricula) !== mat);
      let bot;
      if (conEste.length) bot = `en el bot con este coche (${conEste.map(b => r.tramo(Number(b.desde_ts), b.hasta_ts == null ? null : Number(b.hasta_ts))).join(', ')})`;
      else if (conOtro.length) bot = `en el bot con OTRO coche: ${[...new Set(conOtro.map(b => b.matricula))].join(', ')}`;
      else bot = 'no abrió turno en el bot';
      const que = `${p.rol === 'CT' ? 'Correturnos' : 'Fijo'} del ${nombreTurno(t)}`
        + (p.ausente ? `. No trabajaba ese día: ${String(p.motivo || 'libraba').toLowerCase()}` : '') + `. ${bot.charAt(0).toUpperCase()}${bot.slice(1)}.`;
      filas.push({ cuando: `${t.turno === 'dia' ? 'Día' : 'Noche'} del ${dmy(t.dia)}`, quien: p.nombre, que,
        ahora: t.dia === turno.dia && t.turno === turno.turno && !p.ausente, despues: false, desdeTs: t.desde });
    }
  }
  const delTurno = plan.filter(p => p.dia === turno.dia && p.turno === turno.turno && !p.ausente);
  const notas = [];
  if (!coche.id) notas.push('Esa matrícula no está en Vehículos: no tiene cuadrante.');
  else if (coche.baja) notas.push(`El coche está dado de baja desde el ${dmy(coche.baja)}: el cuadrante solo ve las plazas vivas.`);
  const resumen = delTurno.length
    ? `En el ${nombreTurno(turno)} le tocaba a ${delTurno.map(p => `${p.nombre} (${p.rol === 'CT' ? 'correturnos' : 'fijo'})`).join(' y ')}.`
    : `Nadie tenía este coche planificado en el ${nombreTurno(turno)}.`;
  return { id: 'cuadrante', titulo: 'Cuadrante y bot de los planificados', icono: 'fa-table-cells-large', resumen, filas, notas };
}

/** El bot: los turnos y viajes fichados con este coche. */
function seccionBot({ turnos, ultimo }, ts, r) {
  const ESTADO = { abierto: ' (sin cerrar)', 'auto-cerrado': ' (lo cerró el sistema)', relevado: ' (relevado)' };
  const filas = turnos.map(t => fila(r, ts, { desde: Number(t.desde_ts), hasta: t.hasta_ts == null ? null : Number(t.hasta_ts) },
    t.nombre, `${t.tipo === 'viaje' ? 'Viaje de empresa' : 'Turno'}${ESTADO[t.estado] || ''}${t.km != null && Number(t.km) > 0 ? `, ${n1(t.km)} km` : ''}`));
  const aHora = filas.find(f => f.ahora);
  let resumen;
  if (aHora) resumen = `${aHora.quien} tenía fichado un ${aHora.que.toLowerCase().startsWith('viaje') ? 'viaje' : 'turno'} con este coche (${aHora.cuando}).`;
  else if (ultimo) {
    resumen = `A esa hora nadie tenía fichado este coche. El último fue ${ultimo.nombre}: de ${r.largo(Number(ultimo.desde_ts))}`
      + `${ultimo.hasta_ts != null ? ` a ${r.largo(Number(ultimo.hasta_ts))}` : ' (sin cerrar)'}.`;
  } else resumen = 'Nadie ha fichado nunca con este coche en el bot.';
  return { id: 'bot', titulo: 'Turnos del bot con este coche', icono: 'fa-whatsapp', marca: 'fa-brands', resumen, filas, notas: [] };
}

/** Las puertas (bot y ERP) y el motor. */
function seccionPuertas({ puertas, ultima, motor }, ts, r) {
  const filas = [
    ...puertas.map(p => fila(r, ts, { desde: Number(p.ts) }, p.quien,
      `${p.comando === 'open_doors' ? 'Abrió las puertas' : 'Cerró las puertas'}${p.ok ? '' : ' (la orden no salió)'}`)),
    ...motor.map(o => fila(r, ts, { desde: Number(o.ts) }, o.usuario || 'El bot',
      `${o.accion === 'bloquear' ? 'Bloquear el motor' : 'Soltar el motor'}${o.hecho ? '' : ' (no se hizo)'}${o.motivo ? `: ${o.motivo}` : ''}`)),
  ].sort((a, b) => a.desdeTs - b.desdeTs).map(f => ({ ...f, ahora: false }));
  const resumen = ultima
    ? `La última orden de puertas antes de esa hora: ${ultima.quien} ${ultima.comando === 'open_doors' ? 'abrió' : 'cerró'} las puertas el ${r.largo(Number(ultima.ts))}${ultima.ok ? '' : ' (no salió)'}.`
    : 'Nadie ha abierto ni cerrado este coche desde el bot o el ERP antes de esa hora.';
  return { id: 'puertas', titulo: 'Puertas y motor', icono: 'fa-key', resumen, filas, notas: [] };
}

/**
 * Mapon: dónde estaba el coche y a quién le atribuyó cada trayecto.
 * `enVivo` en false: no se le preguntó en el momento (ver consultar) y se dice.
 */
function seccionMapon({ vivo, vivoError, guardadas, nombres, posicion, zonas, unidad, enVivo = true }, ts, r) {
  const quienEs = id => (id ? (nombres.get(String(id)) || `Conductor de Mapon n.º ${id}`) : 'Sin conductor en Mapon');
  // Un trayecto guardado se cambia por el de Mapon en vivo solo si una RUTA en
  // vivo lo pisa: con una respuesta vacía, lo guardado se queda (revisión, 02/12/2026).
  const rutasVivo = (vivo || []).filter(s => s.tipo === 'ruta')
    .map(s => ({ d: Math.floor(s.desde / 1000), h: s.hasta == null ? Infinity : Math.floor(s.hasta / 1000) }));
  const pisada = g => {
    const d = Number(g.desde_ts), h = g.hasta_ts == null ? d : Number(g.hasta_ts);
    return rutasVivo.some(x => x.d < h && d < x.h);
  };
  const deGuardadas = guardadas
    .filter(g => !pisada(g))
    .map(g => fila(r, ts, { desde: Number(g.desde_ts), hasta: g.hasta_ts == null ? null : Number(g.hasta_ts) },
      quienEs(g.driver_id), `En marcha, ${n1((Number(g.metros) || 0) / 1000)} km`));
  const deVivo = (vivo || []).map(s => {
    const desde = Math.floor(s.desde / 1000), hasta = s.hasta == null ? null : Math.floor(s.hasta / 1000);
    const que = s.tipo === 'ruta'
      ? `En marcha, ${n1(s.metros / 1000)} km${s.inicio && s.inicio.direccion ? `, de ${s.inicio.direccion}` : ''}${s.fin && s.fin.direccion ? ` a ${s.fin.direccion}` : ''}`
      : `Parado${s.inicio && s.inicio.direccion ? ` en ${s.inicio.direccion}` : ''}`;
    return fila(r, ts, { desde, hasta }, s.tipo === 'ruta' ? quienEs(s.driverId) : '—', que);
  });
  const deZonas = zonas.map(z => fila(r, ts, { desde: Number(z.ts) }, '—',
    `${/sal|exit|out/i.test(z.sentido || '') ? 'Sale de' : 'Entra en'} la zona «${z.zona}»`)).map(f => ({ ...f, ahora: false }));
  const filas = [...deGuardadas, ...deVivo, ...deZonas].sort((a, b) => a.desdeTs - b.desdeTs);
  const notas = [];
  if (!unidad) notas.push('Este coche no tiene equipo de Mapon conocido.');
  else if (!enVivo) notas.push('Sin preguntar a Mapon en el momento: solo los trayectos guardados y las zonas, sin direcciones, paradas ni punto del GPS.');
  else if (vivoError) notas.push(`Mapon no ha contestado (${vivoError}): van los trayectos guardados, sin direcciones ni paradas.`);
  else if (vivo && !vivo.length) notas.push('Mapon no ha devuelto nada de ese equipo en esas horas: van los trayectos guardados.');
  const aHora = deVivo.find(f => f.ahora) || deGuardadas.find(f => f.ahora);
  let resumen;
  if (aHora) resumen = `A esa hora: ${aHora.que.charAt(0).toLowerCase()}${aHora.que.slice(1)}${aHora.quien !== '—' ? ` (conductor en Mapon: ${aHora.quien})` : ''}.`;
  else if (vivo && vivo.length) resumen = 'A esa hora estaba parado (no hay trayecto de Mapon que la cubra).';
  else if (unidad) resumen = 'Ningún trayecto guardado de Mapon cubre esa hora: probablemente estaba parado.';
  else resumen = 'Sin datos de Mapon.';
  if (posicion) notas.push(`Posición del GPS más cercana a esa hora (${r.largo(Math.floor(posicion.t / 1000))}): ${posicion.lat.toFixed(5)}, ${posicion.lng.toFixed(5)}.`);
  return { id: 'mapon', titulo: 'Mapon: dónde estaba y quién conducía', icono: 'fa-location-dot', resumen, filas, notas,
    mapa: posicion ? { lat: posicion.lat, lng: posicion.lng } : null };
}

/** Repostajes y excesos: dos pistas más de quién lo llevaba. */
function seccionOtras({ repostajes, excesos }, ts, r) {
  const filas = [
    ...repostajes.map(x => fila(r, ts, { desde: Number(x.ts) }, x.tarjeta || 'Tarjeta sin persona',
      `Repostó en ${[x.proveedor, x.estacion].filter(Boolean).join(' ') || 'una gasolinera'}: ${x.litros != null ? `${n1(x.litros)} L, ` : ''}${euros(x.importe)}`
      + `${x.bot_nombre ? `. En el bot: ${x.bot_nombre}` : ''}${x.bolt_nombre ? `. En BOLT: ${x.bolt_nombre}` : ''}`)),
    ...excesos.map(x => fila(r, ts, { desde: Number(x.ts) }, x.quien || 'Sin conductor',
      `Exceso de velocidad: ${Math.round(Number(x.velocidad))} km/h${x.limite ? ` donde el límite es ${Math.round(Number(x.limite))}` : ''}`)),
  ].sort((a, b) => a.desdeTs - b.desdeTs).map(f => ({ ...f, ahora: false }));
  const resumen = filas.length ? `${repostajes.length} repostaje(s) y ${excesos.length} exceso(s) de velocidad en la ventana.` : 'Ni repostajes ni excesos de velocidad en la ventana.';
  return { id: 'otras', titulo: 'Repostajes y excesos de velocidad', icono: 'fa-gas-pump', resumen, filas, notas: [] };
}

/**
 * LO ÚLTIMO QUE SE SABE antes de esa hora, fuente a fuente: quién y cuándo.
 * El primero de la lista es lo más reciente.
 */
function ultimos({ bolt, bot, puerta, maponUlt }, ts, r) {
  const out = [];
  if (bolt) {
    const fin = Math.min(Number(bolt.hasta_ts), ts);
    out.push({ fuente: 'BOLT', quien: bolt.nombre, ts: fin,
      texto: fin >= ts ? (bolt.conectado ? 'Conectado con el coche a esa hora' : 'Tenía el coche a esa hora, desconectado de BOLT')
        : `Con el coche en BOLT hasta las ${r.largo(fin)}` });
  }
  if (bot) {
    const fin = bot.hasta_ts == null ? ts : Math.min(Number(bot.hasta_ts), ts);
    out.push({ fuente: 'Bot', quien: bot.nombre, ts: fin, texto: fin >= ts ? 'Tenía el turno abierto con el coche a esa hora' : `Fichó con el coche hasta las ${r.largo(fin)}` });
  }
  if (puerta) out.push({ fuente: 'Puertas', quien: puerta.quien, ts: Number(puerta.ts), texto: `${puerta.comando === 'open_doors' ? 'Abrió' : 'Cerró'} las puertas el ${r.largo(Number(puerta.ts))}` });
  if (maponUlt) out.push({ fuente: 'Mapon', quien: maponUlt.quien, ts: maponUlt.ts, texto: maponUlt.ts >= ts ? 'Conducía el coche a esa hora, según Mapon' : `Su último trayecto acabó a las ${r.largo(maponUlt.ts)}` });
  return out.sort((a, b) => b.ts - a.ts);
}

// ── La consulta ─────────────────────────────────────────────────────────────

/**
 * Todo lo que se sabe de quién pudo tener ese coche a esa hora. Solo lectura.
 * `quien` es quien consulta: sale en el justificante.
 *
 * `enVivo` (14/12/2026, la IA del ERP): con false NO se le pregunta a Mapon en
 * el momento; salen solo los trayectos guardados y las zonas, con una nota que
 * lo dice. Es para quien no es la pantalla: una IA no puede salir a una API de
 * fuera (la regla de la ingesta) ni sacar el punto del GPS de una persona. No
 * vale apagar `mapon.configurado` como hacen las pruebas: es de todo el proceso
 * y apagaría Mapon a la vez en la pantalla de otro. Por defecto, como siempre:
 * la pantalla y el justificante no lo pasan.
 */
async function consultar(datos = {}, quien = {}, { enVivo = true } = {}) {
  const q = leer(datos);
  const coche = await repo.coche(q.mat);
  if (!coche.id && !coche.enBolt) throw error('Esa matrícula no está ni en Vehículos ni en BOLT', 404);
  if (coche.sede && coche.sede !== 'madrid') throw error('Es un coche de Barcelona: aquí solo está la flota de Madrid');

  const ts = q.ts;
  const desde = ts - VENTANA.antes * 3600, hasta = ts + VENTANA.despues * 3600;
  const r = reloj(q.fecha);
  const turno = sugerencia.turnoDe(q.instante);
  const previo = turnoAnterior(turno);
  const vTurnos = [ventanaTurno(previo.dia, previo.turno), ventanaTurno(turno.dia, turno.turno)];

  const errores = {};
  const intenta = async (k, fn, porDefecto) => {
    try { return await fn(); } catch (e) {
      console.error(`⚠️  [¿Quién tenía el coche?] ${k}: ${e.message}`);
      errores[k] = e.message; return porDefecto;
    }
  };
  // El equipo de Mapon de ESE día (el de hoy puede ser otro); si no se sabe, el de hoy.
  const unidad = (await repo.unidadEn(q.mat, q.ts).catch(() => null)) || coche.unidadMapon;
  const preguntarMapon = enVivo && !!unidad && mapon.configurado();
  const [propuesta, estado, tramos, ultBolt, frescura, plan, turnosBot, ultBot, puertas, ultPuerta, motor,
    guardadas, zonas, repostajes, excesos, vivo, posicion, consultor] = await Promise.all([
    intenta('propuesta', () => sugerencia.sugerir(q.mat, q.instante), null),
    intenta('estado', () => repo.estadoDelDia(coche.id, q.fecha), null),
    intenta('bolt', () => repo.tramosBolt(q.mat, desde, hasta), []),
    intenta('bolt', () => repo.ultimoBolt(q.mat, ts), null),
    intenta('bolt', () => repo.frescuraBolt(), null),
    intenta('cuadrante', () => repo.cuadrante(coche.id, previo.dia, turno.dia), []),
    intenta('bot', () => repo.turnosBot(q.mat, desde, hasta), []),
    intenta('bot', () => repo.ultimoBot(q.mat, ts), null),
    intenta('puertas', () => repo.puertas(q.mat, coche.id, desde, hasta), []),
    intenta('puertas', () => repo.ultimaPuerta(q.mat, coche.id, ts), null),
    intenta('puertas', () => repo.motor(q.mat, desde, hasta), []),
    intenta('mapon', () => repo.rutasGuardadas(q.mat, unidad, desde, hasta), []),
    intenta('mapon', () => repo.zonas(unidad, desde, hasta), []),
    intenta('otras', () => repo.repostajes(q.mat, coche.id, desde, hasta), []),
    intenta('otras', () => repo.excesos(q.mat, desde, hasta), []),
    // Mapon en el momento (Camilo: «Sí, preguntarle»). Sin equipo o sin clave, no
    // se pregunta; con enVivo en false, tampoco.
    preguntarMapon ? mapon.recorridoUnidad(unidad, (ts - MAPON.antes * 60) * 1000, (ts + MAPON.despues * 60) * 1000)
      .catch(e => { errores.maponVivo = e.message; return null; }) : Promise.resolve(null),
    preguntarMapon ? mapon.posicionEn(unidad, ts * 1000).catch(() => null) : Promise.resolve(null),
    intenta('usuario', () => repo.nombreUsuario(quien.usuarioId), null),
  ]);

  // Quién de los planificados estaba en el bot (con este coche, con otro o con ninguno).
  const botDe = await intenta('cuadrante', () => repo.turnosBotDe(plan.map(p => p.conductor_id),
    Math.min(...vTurnos.map(v => v.desde)), Math.max(...vTurnos.map(v => v.hasta))), []);
  const nombres = await intenta('mapon', () => repo.nombresMapon([...guardadas.map(g => g.driver_id), ...(vivo || []).map(s => s.driverId)]), new Map());

  const conError = (s, ...claves) => {
    const e = claves.map(k => errores[k]).filter(Boolean);
    return e.length ? { ...s, error: `No se pudo leer todo: ${e.join('; ')}` } : s;
  };
  const secciones = [
    conError(seccionBolt({ tramos, ultimo: ultBolt, frescura }, ts, r), 'bolt'),
    conError(seccionCuadrante({ plan, botDe, turno, previo, coche }, ts, r, q.mat), 'cuadrante'),
    conError(seccionBot({ turnos: turnosBot, ultimo: ultBot }, ts, r), 'bot'),
    conError(seccionPuertas({ puertas, ultima: ultPuerta, motor }, ts, r), 'puertas'),
    conError(seccionMapon({ vivo, vivoError: errores.maponVivo || (enVivo && unidad && !mapon.configurado() ? 'sin clave de Mapon' : null),
      guardadas, nombres, posicion, zonas, unidad, enVivo }, ts, r), 'mapon'),
    conError(seccionOtras({ repostajes, excesos }, ts, r), 'otras'),
  ];

  // El último trayecto de Mapon con conductor antes de esa hora (de lo que se tiene).
  const trayectos = [
    ...(vivo || []).filter(s => s.tipo === 'ruta' && s.driverId).map(s => ({ d: Math.floor(s.desde / 1000), h: s.hasta == null ? ts : Math.floor(s.hasta / 1000), id: s.driverId })),
    ...guardadas.filter(g => g.driver_id).map(g => ({ d: Number(g.desde_ts), h: g.hasta_ts == null ? ts : Number(g.hasta_ts), id: g.driver_id })),
  ].filter(x => x.d <= ts).sort((a, b) => b.d - a.d);
  const maponUlt = trayectos[0] ? { quien: nombres.get(String(trayectos[0].id)) || `Conductor de Mapon n.º ${trayectos[0].id}`, ts: Math.min(trayectos[0].h, ts) } : null;

  const ahora = new Date();
  return {
    consulta: { matricula: coche.matricula, fecha: q.fecha, hora: q.hora, texto: `${dmy(q.fecha)} a las ${q.hora}`,
      ventana: `de ${r.largo(desde)} a ${r.largo(hasta)}` },
    coche: { matricula: coche.matricula, marca: coche.marca, baja: coche.baja, enFlota: !!coche.id, enBolt: coche.enBolt,
      conMapon: !!unidad, estado: estado ? { etiqueta: estado.etiqueta, desde: estado.desde } : null },
    turno: { ...turno, texto: nombreTurno(turno) },
    propuesta: propuesta ? { propuesto: propuesta.propuesto, dudosa: propuesta.dudosa, motivo: propuesta.motivo,
      candidatos: propuesta.candidatos, titular: propuesta.titular, notas: propuesta.notas } : null,
    ultimos: ultimos({ bolt: ultBolt, bot: ultBot, puerta: ultPuerta, maponUlt }, ts, r),
    secciones,
    consultado: { por: consultor || 'Desconocido', cuando: `${dmy(calendario.partesMadrid(ahora).fecha)} ${hm(calendario.partesMadrid(ahora).min)}` },
  };
}

/** El justificante en PDF de una consulta. */
async function justificante(datos, quien) {
  const r = await consultar(datos, quien);
  const pdf = require('./quienCoche.pdf');
  return { bytes: Buffer.from(await pdf.generar(r)), nombre: pdf.nombreFichero(r) };
}

/** Las matrículas de la flota de Madrid, para elegir el coche. */
async function coches() {
  return (await repo.coches()).map(c => ({ matricula: c.matricula, marca: c.marca_modelo || '', deBaja: !!c.de_baja }));
}

module.exports = { consultar, justificante, coches, VENTANA, _leer: leer, _ventanaTurno: ventanaTurno };
