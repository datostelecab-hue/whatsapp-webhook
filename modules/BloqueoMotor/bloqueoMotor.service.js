// ============================================================
// CICLO DE BLOQUEO DE MOTOR — el servicio
// ============================================================
// Camilo, 30/09/2026:
//   «Deisy coge el XXX4544 hoy, entonces al terminar turno se bloquea el
//   XXX4544; solo se desbloquea si va a volver a trabajar al otro día o si tiene
//   compañero correturno que lo vaya a coger —Lionar—: Lionar debe iniciar turno
//   también y así continúa el ciclo. Si alguien debe dejar el coche en el
//   taller, debe decírselo a Tráfico y desde el módulo nuevo soltarlo: ya no se
//   bloquea más hasta que nos lo entreguen de nuevo, un conductor inicie turno y
//   termine, y de nuevo empieza el ciclo. El sistema no bloquea nada sino que
//   suelta; los únicos que bloquearán son los conductores.»
//
// EL CICLO DE UN COCHE lo cuentan dos libros y Mapon:
//   · fichaje_turno        quién lo tiene ahora y quién lo dejó;
//   · fichaje_orden_motor  cada bloqueo y cada suelta: del conductor (sin
//                          usuario) al terminar y al empezar, o de Tráfico (con
//                          usuario) desde aquí;
//   · Mapon                cómo está el relé DE VERDAD ahora mismo.
//
// LOS ESTADOS (en `ESTADOS`, con el orden en que salen en la lista):
//   no-corta       Mapon lo da cortado y el coche se mueve sin turno: el relé no
//                  corta. Es de taller.
//   bloqueado      lo bloqueó quien terminó. Lo suelta el siguiente al empezar,
//                  o Tráfico desde aquí.
//   no-bloqueado   al terminar NO se pudo bloquear (sin cobertura, sin relé…).
//                  Está libre, y ya no hay repaso que lo reintente.
//   cortado-fuera  Mapon lo da cortado y no fue ningún conductor al terminar (el
//                  repaso que ya no existe, o alguien desde Mapon).
//   suelto-fuera   lo bloqueamos y Mapon lo da libre: lo soltaron por fuera.
//   en-turno       lo lleva alguien con el bloqueo (o un viaje): se bloqueará al
//                  terminar, o se quedará libre si un compañero no lo tiene.
//   fuera          lo soltó Tráfico (el taller): fuera del ciclo hasta que alguien
//                  vuelva a empezar y terminar un turno en él.
//   pendiente      un coche del PLANIFICADOR que no está en el ciclo (26/10/2026).
//
// TODOS LOS COCHES DEL PLANIFICADOR, DENTRO (Camilo, 26/10/2026): «mantén todos
// los coches disponibles del planificador dentro del ciclo; si alguno se va
// fuera, que aparezca como pendiente de entrar en el ciclo y el porqué». Los del
// cuadrante de hoy y mañana que no tienen nada en el libro salen como
// `pendiente`, y a todos los de fuera (o que se van a quedar fuera al terminar)
// se les pone `pendiente` con el porqué: sin relé de corte, alguien que lo lleva
// sin el bloqueo, o que todavía no lo ha terminado nadie con él (ese se arregla
// solo). El sistema no los bloquea por eso: entran al terminar un turno o en el
// cierre de las 14 h (services/fichaje.revisarTurnosLargos).
//
// Los coches de otra sede ni aparecen (services/otraSede.js).

const fichaje = require('../../services/fichaje');
const repo = require('../../services/repo/fichajeTurno');
const mapon = require('../../services/mapon');
const otraSede = require('../../services/otraSede');

const normMat = s => String(s == null ? '' : s).toUpperCase().replace(/[^A-Z0-9]/g, '');
const iso = seg => (seg ? new Date(seg * 1000).toISOString() : null);
// Cuánto sigue en la lista un coche que soltó Tráfico. Pasado eso, si nadie lo ha
// vuelto a coger, deja de ser noticia.
const FUERA_DIAS = 30;

const ESTADOS = ['no-corta', 'bloqueado', 'no-bloqueado', 'cortado-fuera', 'suelto-fuera', 'pendiente', 'en-turno', 'fuera'];
// Los estados en los que el coche está FUERA del ciclo: si es del planificador,
// pendiente de entrar.
const FUERA = new Set(['no-bloqueado', 'cortado-fuera', 'suelto-fuera', 'fuera', 'pendiente']);

/**
 * Por qué un coche del planificador no está, o no va a estar, en el ciclo; o
 * null si nada lo impide. `llevan`: quién lo lleva hoy o mañana; `rel`: el relé
 * según Mapon (null si Mapon no contestó: entonces no se acusa al relé).
 */
function porQueFuera(llevan, rel, maponContesta) {
  if (maponContesta && (!rel || rel.cortado === null)) return 'No tiene relé de corte en Mapon: que lo mire el taller.';
  const sin = (llevan || []).filter(p => !p.fichaCoche).map(p => p.nombre);
  if (sin.length) {
    return `${sin.join(', ')} ${sin.length === 1 ? 'lo lleva' : 'lo llevan'} sin el bloqueo de motor: ` +
      'enciéndeselo en el planificador (Bloqueo de motor). Mientras, al terminar se queda libre.';
  }
  return null;
}

/** Cómo está el relé según Mapon, en palabras. */
function estadoRele(rel) {
  if (!rel) return 'sin datos';
  if (rel.cortado === null) return 'sin relé';
  return rel.cortado ? 'cortado' : 'libre';
}

/**
 * Los coches del ciclo, uno por fila. Pregunta a Mapon por el relé de toda la
 * flota una vez; si Mapon no contesta la lista sale igual, con el relé «sin
 * datos» y el aviso en `errorMapon`.
 */
async function lista() {
  const [ordenes, ultimos, abiertos, sedes, flota] = await Promise.all([
    repo.ultimaOrdenPorCoche(), repo.ultimoTurnoPorCoche(), repo.abiertos(),
    otraSede.cochesDeOtraSede(),
    mapon.relesDeFlota().catch(e => ({ error: e.message, vehiculos: [] })),
  ]);
  const ajena = x => otraSede.sedeAjenaEn(sedes, x);

  // El relé de verdad, por equipo y por matrícula. Con dos equipos para una
  // matrícula manda el que tiene relé.
  const porUnit = new Map(), porMat = new Map();
  (flota.vehiculos || []).forEach(v => {
    const r = (v.reles || []).find(x => x.tipo === 'engine_block' && x.habilitado);
    const rel = {
      unitId: String(v.unitId), matricula: v.matricula,
      cortado: r ? Number(r.activo) === fichaje.RELE_BLOQUEADO : null,
      anda: v.estado === 'driving' || Number(v.velocidad) > 0,
      velocidad: Number(v.velocidad) || 0,
    };
    porUnit.set(rel.unitId, rel);
    const m = normMat(v.matricula);
    if (!porMat.has(m) || (rel.cortado !== null && porMat.get(m).cortado === null)) porMat.set(m, rel);
  });
  const releDe = x => porUnit.get(String(x.unitId || '')) || porMat.get(normMat(x.matricula)) || null;
  const ultimoDe = new Map(ultimos.map(t => [normMat(t.matricula), t]));

  const filas = new Map();
  const poner = f => {
    const rel = releDe(f);
    f.rele = estadoRele(rel);
    // UN CORTE QUE NO CORTA: el relé dice cortado y el coche anda sin nadie en
    // turno. Es la instalación, y no hay orden que lo arregle: se nombra.
    if (rel && rel.cortado === true && rel.anda && f.estado !== 'en-turno') {
      f.estado = 'no-corta';
      f.detalle = `Mapon lo da con el motor cortado y va a ${rel.velocidad} km/h: el corte no corta. Que lo mire el taller.`;
    }
    filas.set(normMat(f.matricula), f);
  };

  // 1 · En turno ahora, de quien tiene el bloqueo o de un viaje. Los demás
  // turnos no entran: al terminarlos no se bloquea nada.
  const decisiones = await Promise.all(abiertos.map(t => (ajena(t) ? null : fichaje.decidirBloqueo(t))));
  abiertos.forEach((t, i) => {
    const dec = decisiones[i];
    if (!dec || dec.sinControl) return;
    poner({
      matricula: t.matricula, unitId: t.unitId, estado: 'en-turno', desde: iso(t.inicio),
      quien: t.nombre, tipo: t.tipo,
      detalle: dec.bloquear
        ? `Al terminar ${t.tipo === 'viaje' ? 'el viaje' : 'su turno'} se bloqueará.`
        : `Al terminar se quedará libre: ${dec.faltan.join(', ')} también lo lleva y no tiene el bloqueo.`,
      puedeSoltar: false,
    });
  });

  // 2 · Lo demás lo dice la última orden de cada coche.
  const limiteFuera = Date.now() - FUERA_DIAS * 864e5;
  for (const o of ordenes) {
    const m = normMat(o.matricula);
    if (filas.has(m) || ajena(o)) continue;
    const rel = releDe(o);
    const t = ultimoDe.get(m);
    const base = { matricula: o.matricula, unitId: o.unitId, desde: o.cuando, quien: t ? t.nombre : '' };
    if (o.accion === 'bloquear' && o.hecho) {
      if (rel && rel.cortado === false) {
        poner({ ...base, estado: 'suelto-fuera', puedeSoltar: false,
          detalle: 'Se bloqueó al terminar y Mapon lo da libre: lo soltaron fuera del ERP. Está fuera del ciclo hasta que alguien vuelva a terminar un turno en él.' });
      } else {
        poner({ ...base, estado: 'bloqueado', puedeSoltar: true,
          detalle: 'Lo suelta quien empiece el siguiente turno. Si se queda en el taller, se suelta desde aquí.' });
      }
    } else if (o.accion === 'bloquear') {
      poner({ ...base, estado: 'no-bloqueado', puedeSoltar: !!(rel && rel.cortado === true),
        detalle: `Al terminar no se pudo bloquear (${o.respuesta || 'sin respuesta'}). Está libre.` });
    } else if (o.deTrafico && Date.parse(o.cuando) >= limiteFuera) {
      poner({ ...base, estado: 'fuera', quien: o.usuario || 'Tráfico', puedeSoltar: !!(rel && rel.cortado === true),
        detalle: `Lo soltó ${o.usuario || 'Tráfico'}: ${o.motivo}. No se vuelve a bloquear hasta que alguien empiece y termine un turno en él.` });
    }
    // Una suelta del conductor al empezar sin nada detrás: se cerró sin bloquear
    // (no tenía el bloqueo). Ese coche no está en el ciclo.
  }

  // 3 · Lo que Mapon da cortado y no está en el ciclo.
  for (const rel of porUnit.values()) {
    if (rel.cortado !== true || ajena(rel) || filas.has(normMat(rel.matricula))) continue;
    poner({ matricula: rel.matricula, unitId: rel.unitId, estado: 'cortado-fuera', desde: null, quien: '',
      puedeSoltar: true,
      detalle: 'Mapon lo da con el motor cortado y no lo cortó ningún conductor al terminar: el repaso que ya no existe, o alguien desde Mapon.' });
  }

  // 4 · Quién lo coge hoy o mañana, para los que esperan a alguien.
  const esperan = [...filas.values()].filter(f => f.estado === 'bloqueado' || f.estado === 'no-bloqueado');
  const cogen = await Promise.all(esperan.map(f => repo.quienesLlevan(f.matricula).catch(() => null)));
  esperan.forEach((f, i) => { f.cogen = cogen[i]; });

  // 5 · LOS COCHES DEL PLANIFICADOR (26/10/2026): todos tienen que estar dentro.
  // El que no tiene nada en el libro sale como pendiente; al que está fuera, o
  // se va a quedar libre al terminar, se le dice por qué.
  let delPlan = [], errorPlan = null;
  try { delPlan = await repo.cochesDelCuadrante(); }
  catch (e) { errorPlan = e.message; }
  const maponContesta = !flota.error;
  for (const c of delPlan) {
    if (ajena(c)) continue;
    const m = normMat(c.matricula);
    const rel = releDe(c);
    const porque = porQueFuera(c.llevan, rel, maponContesta);
    const f = filas.get(m);
    if (!f) {
      poner({
        matricula: c.matricula, unitId: rel ? rel.unitId : '', estado: 'pendiente', desde: null, quien: '',
        cogen: c.llevan, puedeSoltar: false, delPlanificador: true,
        pendiente: porque || 'Todavía no lo ha terminado nadie con el bloqueo: entra en el ciclo en cuanto alguien termine su turno en él.',
        seArreglaSolo: !porque,
        detalle: porque || 'Todavía no lo ha terminado nadie con el bloqueo: entra en el ciclo en cuanto alguien termine su turno en él (o en el cierre de las 14 h, con el coche detenido).',
      });
      continue;
    }
    f.delPlanificador = true;
    if (!f.cogen) f.cogen = c.llevan;
    // Dentro y sin nada que lo vaya a sacar: no hay nada que decir.
    if (!porque && !FUERA.has(f.estado)) continue;
    f.pendiente = porque || 'Está fuera del ciclo: vuelve a entrar en cuanto alguien termine su turno en él.';
    f.seArreglaSolo = !porque;
    // En turno ya lo dice («al terminar se quedará libre: X no tiene el bloqueo»).
    if (porque && f.estado !== 'en-turno' && !String(f.detalle || '').includes(porque)) {
      f.detalle = `${f.detalle ? f.detalle + ' ' : ''}Pendiente de entrar en el ciclo: ${porque}`;
    }
  }

  const orden = e => { const i = ESTADOS.indexOf(e); return i < 0 ? 99 : i; };
  return {
    filas: [...filas.values()].sort((a, b) => orden(a.estado) - orden(b.estado)
      || (!!a.seArreglaSolo === !!b.seArreglaSolo ? 0 : a.seArreglaSolo ? 1 : -1)
      || String(a.matricula).localeCompare(String(b.matricula))),
    bloqueoActivo: fichaje.BLOQUEO_ACTIVO,
    errorMapon: flota.error || null,
    errorPlan,
  };
}

/** Lo que ha pasado con un coche, en una sola línea de tiempo: turnos y motor. */
function lineaDeTiempo({ ordenes, turnos }) {
  const ev = [];
  // El cerrado desde el ERP (27/10/2026, `fichaje.cerrarDesdeOficina`) también es
  // `auto-cerrado` —no lo cerró él—, pero no fue solo: lo dice su nota.
  const desdeElErp = t => /Cerrado desde el ERP por /.test(t.notas || '');
  const alCerrar = t => (t.estado === 'auto-cerrado' && desdeElErp(t) ? 'Se lo cierra la oficina' : {
    cerrado: t.tipo === 'viaje' ? 'Termina el viaje' : 'Termina el turno',
    relevado: 'Se lo queda otro (relevo)',
    'auto-cerrado': 'Se cierra solo (14 h)',
  }[t.estado] || t.estado);
  turnos.forEach(t => {
    ev.push({ cuando: iso(t.inicio), que: t.tipo === 'viaje' ? 'Empieza un viaje' : 'Empieza el turno', quien: t.nombre, nota: '' });
    if (t.fin) ev.push({ cuando: iso(t.fin), que: alCerrar(t), quien: t.nombre, nota: t.notas || '' });
  });
  // El cierre de las 14 h (db/219) también va sin usuario, pero no lo hizo el
  // conductor: lo hizo el sistema, y se dice (si no, la ficha le culparía a él).
  const delCierre = o => !o.deTrafico && /^Cierre automático/.test(o.motivo || '');
  ordenes.forEach(o => ev.push({
    cuando: o.cuando,
    que: o.accion === 'bloquear' ? (o.hecho ? 'Motor bloqueado' : 'No se pudo bloquear')
      : (o.hecho ? 'Motor suelto' : 'No se pudo soltar'),
    quien: o.deTrafico ? (o.usuario || 'Tráfico') : delCierre(o) ? 'el cierre de las 14 h' : 'el conductor',
    nota: o.deTrafico || delCierre(o) ? [o.motivo, o.hecho ? '' : o.respuesta].filter(Boolean).join(' · ') : (o.hecho ? '' : o.respuesta),
    motor: true,
  }));
  return ev.filter(e => e.cuando).sort((a, b) => b.cuando.localeCompare(a.cuando)).slice(0, 40);
}

/** La ficha de un coche: dónde está en el ciclo y lo que ha pasado. */
async function ficha(matricula) {
  const m = normMat(matricula);
  if (!m) throw new Error('Falta la matrícula');
  const ajena = await otraSede.sedeAjena({ matricula: m });
  if (ajena) throw new Error(`El ${m} es de ${otraSede.nombreSede(ajena)}: no está en el ciclo`);
  const [l, h] = await Promise.all([lista(), repo.historiaDelCoche(m)]);
  const fila = l.filas.find(f => normMat(f.matricula) === m) || {
    matricula: m, estado: 'sin-ciclo', puedeSoltar: false, rele: '',
    detalle: 'No está en el ciclo: nadie con el bloqueo ha terminado un turno en él, o ya se soltó y nadie lo ha vuelto a coger.',
  };
  return { ...fila, historia: lineaDeTiempo(h), errorMapon: l.errorMapon };
}

/** Soltar a mano: el coche sale del ciclo hasta que alguien empiece y termine un turno. */
async function soltar({ matricula, motivo } = {}, quien = {}) {
  if (!normMat(matricula)) throw new Error('Falta la matrícula');
  return fichaje.soltarCoche({ matricula: normMat(matricula), motivo }, quien);
}

/**
 * El instante de un día y una hora DE MADRID ('2026-10-27', '05:24'), en
 * segundos. La hora de Madrid cambia de distancia con UTC dos veces al año: se
 * pregunta cuánta hay ese día en vez de suponerla.
 */
function instanteMadrid(dia, hora) {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dia || ''));
  const h = /^(\d{1,2}):(\d{2})$/.exec(String(hora || '').trim());
  if (!d || !h || Number(h[1]) > 23 || Number(h[2]) > 59) return null;
  const comoUTC = Date.UTC(+d[1], +d[2] - 1, +d[3], +h[1], +h[2]);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Madrid', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(comoUTC)).map(x => [x.type, x.value]));
  const desfase = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - comoUTC;
  return Math.floor((comoUTC - desfase) / 1000);
}

/**
 * Cerrar el turno de quien se olvidó de cerrarlo al entregar el coche
 * (27/10/2026): a la hora de la entrega y sin tocar el motor. Ver
 * `fichaje.cerrarDesdeOficina`.
 */
async function cerrarTurno({ matricula, dia, hora, motivo } = {}, quien = {}) {
  if (!normMat(matricula)) throw new Error('Falta la matrícula');
  const fin = instanteMadrid(dia, hora);
  if (fin == null) throw new Error('Pon el día y la hora de la entrega (por ejemplo 05:24)');
  return fichaje.cerrarDesdeOficina({ matricula: normMat(matricula), fin, motivo }, quien);
}

// ── LO QUE SE MIRA ANTES DE TOCAR NADA (15/12/2026) ─────────────────────────
// El asistente de IA (modules/IA/herramientas/flota_cambios.js) prepara «soltar»
// y «cerrar el turno» y se los enseña a la persona ANTES de que los confirme.
// Para eso hace falta comprobar lo mismo que `soltar` y `cerrarTurno` sin
// escribir y SIN PREGUNTAR A MAPON: estas tres solo leen la base (el libro del
// ciclo y los turnos). Lo que solo sabe Mapon —el relé de ahora, si tiene equipo—
// lo comprueba `fichaje` al hacerlo, como siempre.

const enSegundos = v => (v ? Math.floor(Number(v)) : 0);

/**
 * El ciclo de un coche según el LIBRO, sin Mapon: quién lo tiene en turno ahora,
 * la última orden de motor y lo último que ha pasado. → { matricula, ajena,
 * turno: { id, nombre, tipo, inicio, relevo } | null, ultimaOrden, historia }
 */
async function cicloGuardado(matricula) {
  const m = normMat(matricula);
  if (!m) throw new Error('Falta la matrícula');
  const [ajena, abiertos, h] = await Promise.all([
    otraSede.sedeAjena({ matricula: m }), repo.abiertos(), repo.historiaDelCoche(m, 10),
  ]);
  const t = abiertos.find(x => normMat(x.matricula) === m) || null;
  const o = (h.ordenes || [])[0] || null;
  return {
    matricula: m,
    ajena: ajena || null,
    turno: t ? { id: t.id, nombre: t.nombre, tipo: t.tipo, inicio: iso(t.inicio), relevo: t.relevo ? iso(t.relevo) : null } : null,
    turnosAbiertos: abiertos.filter(x => normMat(x.matricula) === m).length,
    ultimaOrden: o ? {
      accion: o.accion, hecho: !!o.hecho, cuando: o.cuando,
      quien: o.deTrafico ? (o.usuario || 'Tráfico') : 'el conductor', motivo: o.motivo || '',
    } : null,
    historia: lineaDeTiempo(h).slice(0, 5),
  };
}

/** Lo que `soltar` exige antes de llamar a Mapon: el motivo, quién y que el coche no sea de otra sede. */
async function comprobarSoltar({ matricula, motivo } = {}, quien = {}) {
  if (!normMat(matricula)) throw new Error('Falta la matrícula');
  if (!String(motivo || '').trim()) throw new Error('Di por qué se suelta el motor: queda escrito');
  if (!quien.usuarioId) throw new Error('No sé quién eres: vuelve a entrar en el ERP y repite');
  const c = await cicloGuardado(matricula);
  if (c.ajena) throw new Error(`El ${c.matricula} es de ${otraSede.nombreSede(c.ajena)}: su motor no se toca desde aquí. Si hace falta, desde Mapon.`);
  return c;
}

/**
 * Lo que `cerrarTurno` (fichaje.cerrarDesdeOficina) exige, comprobado sin
 * cerrar nada: el motivo, quién, UN turno abierto en ese coche y una hora de
 * entrega que no sea futura, ni antes de que empezara, ni antes de su «Entregar
 * coche». Las mismas reglas y los mismos textos; al hacerlo se vuelven a mirar.
 * → { turno: { id, nombre, tipo, inicio, relevo }, fin (ISO), matricula }
 */
async function comprobarCierre({ matricula, dia, hora, motivo } = {}, quien = {}) {
  if (!normMat(matricula)) throw new Error('Falta la matrícula');
  const fin = instanteMadrid(dia, hora);
  if (fin == null) throw new Error('Pon el día y la hora de la entrega (por ejemplo 05:24)');
  if (!String(motivo || '').trim()) throw new Error('Di por qué se cierra: queda escrito');
  if (!quien.usuarioId) throw new Error('No sé quién eres: vuelve a entrar en el ERP y repite');
  const m = normMat(matricula);
  const abiertos = (await repo.abiertos()).filter(x => normMat(x.matricula) === m);
  if (!abiertos.length) throw new Error(`Nadie tiene un turno abierto en el ${m}`);
  if (abiertos.length > 1) throw new Error(`Hay ${abiertos.length} turnos abiertos en el ${m} (${abiertos.map(x => x.nombre).join(', ')}): avisa a desarrollo`);
  const t = abiertos[0];
  if (fin > Math.floor(Date.now() / 1000) + 60) throw new Error('La hora de la entrega no puede ser en el futuro');
  if (fin <= enSegundos(t.inicio)) throw new Error(`Su turno empezó el ${fichaje.horaES(t.inicio)}: la entrega tiene que ser después`);
  if (t.relevo && fin < enSegundos(t.relevo)) throw new Error(`Pulsó «Entregar coche» el ${fichaje.horaES(t.relevo)}: la entrega no puede ser antes`);
  return {
    matricula: t.matricula || m,
    turno: { id: t.id, nombre: t.nombre, tipo: t.tipo, inicio: iso(t.inicio), relevo: t.relevo ? iso(t.relevo) : null },
    fin: iso(fin),
  };
}

module.exports = {
  lista, ficha, soltar, cerrarTurno, instanteMadrid, ESTADOS, lineaDeTiempo, porQueFuera,
  cicloGuardado, comprobarSoltar, comprobarCierre,
};
