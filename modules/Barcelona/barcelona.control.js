// ============================================================
// BARCELONA · CONTROL — el «En directo» de Madrid con los datos de Barcelona
// ============================================================
// Camilo, 21/12/2026: la primera versión del Control de Barcelona. Eligió «En
// directo» más apuntar la llamada y el «No saldrá»; la llave de Control de
// Madrid; los horarios de Madrid (el día se reclama desde las 05:00 y acaba a
// las 17:00, la noche de 17:00 a 05:00, jornada de 8 h); y los datos de BOLT
// como entran (cada 10 minutos), diciendo de cuándo son.
//
// Puro, como barcelona.plan.js: no lee nada ni mira el reloj. El servicio
// (control.service.js) le da el plan, los ratos, el ahora, las cuentas, las
// fichas, los promedios y las marcas, y la hora (`ahoraMs`); aquí se arma
// EL MISMO CONTRATO que modules/Control/cockpit.service.js enDirecto, porque
// la pantalla es la de Madrid (controlDirecto.ejs con su `base`).
//
// LAS REGLAS NO SE COPIAN:
//   · ¿Salió?, la proyección y los avisos de horas: salidaDe, proyectar y
//     avisosDe del cockpit de Madrid, tal cual.
//   · Quién trabaja hoy y dónde: barcelona.plan (planDelDia: los fijos que no
//     libran y la persona de cada casilla de CT en la plaza que coge hoy).
//   · Las horas de cada turno: repartoTurnos.repartir con planDesde, la misma
//     cuenta que el reporte de horas (barcelona.horas.informe). Día de 00:00 a
//     24:00; noche de 12:00 a 12:00. Cuenta el trabajo (viaje + espera); el
//     descanso va aparte y no suma.
//
// Lo que Barcelona no tiene (km, trazos de Mapon, rechazos, J, Slack, avisos
// del coche, coches sin dueño, TodoTurno) va vacío con la forma de Madrid: la
// pantalla ya sabe pintar esos vacíos, y lo que ni se pinta lo apaga `puede`.

const R = require('../../services/flotaViva/repartoTurnos');
const H = require('./barcelona.horas');
const { salidaDe, proyectar, avisosDe } = require('../Control/cockpit.service');

const TURNOS = ['dia', 'noche'];
const ETQ_TURNO = { dia: 'Día', noche: 'Noche' };
// Conectado es estar en BOLT trabajando o en descanso: lo mismo que entiende
// la pantalla al aplicar el ahora (CONECTADO de controlDirecto.js).
const CONECTADAS = new Set(['viaje', 'espera', 'descanso']);
const PESO_SALIDA = { no_salio: 0, pendiente: 1, descanso: 2, conectado: 3, salio: 4 };

const normMat = v => String(v || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
const iso = ms => (ms == null ? null : new Date(ms).toISOString());

/**
 * LA JORNADA OPERATIVA de un instante: va de 05:00 a 05:00, así que de
 * madrugada sigue siendo la de ayer (la noche que rueda empezó la víspera). La
 * misma regla que repo/llamadas.diaOperativoHoy de Madrid, con el reloj por
 * parámetro.
 */
function jornadaDe(ahoraMs) {
  const { fecha, hora } = R.enMadrid(ahoraMs);
  return hora >= R.ENTRA.dia ? fecha : R.sumarDias(fecha, -1);
}

/**
 * LA VENTANA DE UN TURNO, con los campos de una de Madrid (la actividad de
 * services/flotaViva/rutas.js más lo que le pone marcarHorario en el cockpit):
 *   ini, finPlan, fin      lo que MIDE: día 00→24, noche 12→12 (fin, recortado a ahora)
 *   empezada, terminada    si ya mide y si ya cerró
 *   reclamaAt, reclamable  desde cuándo se llama al que no está: 05:00 y 17:00
 *   finTurno               cuando ACABA el turno (17:00 y 05:00): hasta ahí
 *                          llega la proyección de «No terminará la jornada»
 */
function ventanaDelTurno(dia, turno, ahoraMs) {
  const [ini, finPlan] = R.ventanaDe(dia, turno);
  const entra = R.instante(dia, R.ENTRA[turno]);
  const acaba = turno === 'dia' ? R.instante(dia, R.ENTRA.noche) : R.instante(R.sumarDias(dia, 1), R.ENTRA.dia);
  const terminada = ahoraMs >= finPlan;
  return {
    dia, turno,
    ini: new Date(ini), finPlan: new Date(finPlan), fin: new Date(Math.min(ahoraMs, finPlan)),
    empezada: ahoraMs > ini, terminada,
    reclamaAt: entra, finTurno: new Date(acaba), reclamable: terminada || ahoraMs >= entra,
  };
}

/** Agrupa una lista por `uuid`: Map uuid → [elementos]. */
function porUuid(lista) {
  const m = new Map();
  (lista || []).forEach(x => { if (!m.has(x.uuid)) m.set(x.uuid, []); m.get(x.uuid).push(x); });
  return m;
}

/**
 * El promedio de Barcelona (barcelona.horas.promedios) con la forma que pinta
 * chipRend en controlDirecto.js. Sin letra (Camilo, 06/11/2026): `sinLetra`
 * le dice a la pantalla que pinte las horas solas.
 */
function rendimientoDe(p) {
  if (!p) return null;
  return {
    sinLetra: true, horas: p.horas, dias: p.salio || 0, salio: p.salio || 0, ausencias: p.ausencias || 0,
    total: p.total, media: p.media, etiqueta: p.etiqueta || '', mesAnterior: !!p.mesAnterior, ne: p.ne || null,
  };
}

/** La actividad con los nombres que espera la pantalla (paraPintar del cockpit). */
function paraPintar(a) {
  if (!a) return null;
  return {
    minutos: a.minutos, km: a.km, kmFuera: a.kmFuera, fuenteKm: a.fuenteKm || null,
    minDescanso: a.minDescanso, minDesconectado: a.minDesconectado,
    conectado: a.conectadoAhora, situacion: a.situacionAhora,
    primera: a.primera, ultima: a.ultima,
    matriculas: a.matriculas || [], uuid: a.uuid,
  };
}

/**
 * EL «EN DIRECTO» DE BARCELONA, con el contrato de enDirecto de Madrid.
 *
 *   dia          la jornada operativa (sin ella, la de `ahoraMs`)
 *   ahoraMs      la hora a la que se mira
 *   plan         lo de planParaHoras (de la víspera al día siguiente), o null
 *                si no se ha podido leer (hayCuadrante: false)
 *   ivs          los ratos de viaje, espera y descanso (barcelona.horas.
 *                intervalos) desde el mediodía de la víspera hasta ahora (o el
 *                cierre del día), o null si no se han podido leer
 *   ahora        Map uuid → { situacion, desde, veh } (barcelona.horas.estadoAhora)
 *   conductores  las cuentas de BOLT de la sede [{ uuid, nombre, telefono }]
 *   coches       [{ uuid, matricula }] para decir en qué coche fue cada rato
 *   fichaDe      Map uuid → conductorId (sede_conductor_bolt, db/319)
 *   fichas       Map conductorId → { nombre, telefono }: el de la ficha manda
 *   promedioDe   uuid → promedio (barcelona.horas.promedios)
 *   marcas       { noSale: Map(conductorId → …) } de la jornada, con su sede
 *   estructura   { cuadrantes, zonas } para rotular el cuadrante de cada plaza
 */
function armar({ dia, ahoraMs, plan, ivs, ahora, conductores, coches, fichaDe, fichas, promedioDe, marcas, estructura } = {}) {
  const hoy = dia || jornadaDe(ahoraMs);
  const ayer = R.sumarDias(hoy, -1);
  const reglas = plan ? H.reglasDe(plan) : null;
  const planDe = reglas ? H.planDesde(reglas) : () => new Set();
  const vivo = ahora || new Map();
  const deFicha = fichaDe || new Map();
  const ficha = fichas || new Map();

  // LAS HORAS, LA MISMA CUENTA QUE EL REPORTE: el reparto por turnos con el
  // plan del día, por cuenta de BOLT (barcelona.horas.informe).
  const trabajo = (ivs || []).filter(x => H.EFECTIVAS.has(x.situacion));
  const { porPersona } = R.repartir(trabajo.map(x => ({ ...x, persona: x.uuid })), planDe);
  const segDe = (uuid, turno) => (((porPersona.get(uuid) || new Map()).get(R.clave(hoy, turno))) || {}).seg || 0;
  const trabajoDe = porUuid(trabajo);
  const descansoDe = porUuid((ivs || []).filter(x => x.situacion === 'descanso'));

  // LAS PERSONAS. Una ficha puede tener varias cuentas de BOLT: se funden en
  // una fila, como fundirActividad en el cockpit. Sin ficha, la persona es su
  // cuenta.
  const cuenta = new Map((conductores || []).map(c => [c.uuid, c]));
  const cuentasDeFicha = new Map();
  deFicha.forEach((cid, u) => {
    if (!cuentasDeFicha.has(cid)) cuentasDeFicha.set(cid, []);
    cuentasDeFicha.get(cid).push(u);
  });
  const fichaDeCuenta = uuid => deFicha.get(uuid) || null;
  const personaDe = uuid => (fichaDeCuenta(uuid) ? 'id:' + fichaDeCuenta(uuid) : 'u:' + uuid);
  const cuentasDe = uuid => {
    const cid = fichaDeCuenta(uuid);
    return cid ? [uuid, ...(cuentasDeFicha.get(cid) || []).filter(u => u !== uuid).sort()] : [uuid];
  };
  const nombreDe = uuid => {
    const f = ficha.get(fichaDeCuenta(uuid));
    return (f && f.nombre) || (cuenta.get(uuid) || {}).nombre || `Cuenta ${String(uuid).slice(0, 8)}`;
  };
  const telefonoDe = uuid => {
    const f = ficha.get(fichaDeCuenta(uuid));
    return (f && f.telefono) || (cuenta.get(uuid) || {}).telefono || '';
  };
  const noSaleDe = cid => (cid && marcas && marcas.noSale ? marcas.noSale.get(String(cid)) || null : null);
  const rendimiento = uuid => rendimientoDe(promedioDe ? promedioDe(uuid) : null);
  const matDe = new Map((coches || []).filter(c => c.uuid).map(c => [c.uuid, c.matricula]));
  const matricula = veh => (veh ? matDe.get(veh) || veh : null);
  const conectadaAhora = u => { const y = vivo.get(u); return !!y && CONECTADAS.has(y.situacion); };

  // El cuadrante de cada plaza, rotulado «C3 · Zona», el de ESE día (db/237).
  const est = estructura || {};
  const zonaDe = new Map((est.zonas || []).map(z => [String(z.id), z.nombre]));
  const cuadDe = new Map((est.cuadrantes || []).map(q => [String(q.id), q]));
  const rotulo = q => (q ? `C${q.numero}` + (q.zonaId && zonaDe.get(String(q.zonaId)) ? ' · ' + zonaDe.get(String(q.zonaId)) : '') : '');
  const cuadranteDe = mat => (reglas ? rotulo(cuadDe.get(String(reglas.cuadranteDe(mat, hoy)))) : '');

  const ventanas = { dia: ventanaDelTurno(hoy, 'dia', ahoraMs), noche: ventanaDelTurno(hoy, 'noche', ahoraMs) };

  /**
   * LA ACTIVIDAD DE UNA PERSONA EN UN TURNO, con la forma de la de Madrid
   * (rutas.actividadPorConductor): los minutos de trabajo de SU turno (el
   * reparto), el descanso aparte, la primera y la última hora de trabajo en la
   * ventana, las matrículas de BOLT (la de más minutos primero) y si está
   * conectada ahora (solo con el turno vivo). Sin km: el odómetro de Mapon no
   * se ingiere para Barcelona. null si no hay nada de nada.
   */
  function actividad(cuentas, turno) {
    const vent = ventanas[turno];
    const ini = vent.ini.getTime(), fin = Math.min(vent.finPlan.getTime(), ahoraMs);
    let seg = 0, segDescanso = 0, primera = null, ultima = null, sitAhora = null, uuidAhora = null, desdeAhora = null;
    const porMat = new Map();
    cuentas.forEach(u => {
      seg += segDe(u, turno);
      (trabajoDe.get(u) || []).forEach(x => {
        const a = Math.max(x.ini, ini), b = Math.min(x.fin, fin);
        if (!(b > a)) return;
        if (primera == null || a < primera) primera = a;
        if (ultima == null || b > ultima) ultima = b;
        const m = matricula(x.veh);
        if (m) porMat.set(m, (porMat.get(m) || 0) + (b - a));
      });
      (descansoDe.get(u) || []).forEach(x => {
        const a = Math.max(x.ini, ini), b = Math.min(x.fin, fin);
        if (b > a) segDescanso += (b - a) / 1000;
      });
      // La cuenta que está conectada AHORA es la que manda, como en Madrid.
      if (!vent.terminada && !uuidAhora && conectadaAhora(u)) {
        uuidAhora = u; sitAhora = vivo.get(u).situacion; desdeAhora = vivo.get(u).desde;
      }
    });
    if (!(seg > 0) && !(segDescanso > 0) && !uuidAhora) return null;
    const matriculas = [...porMat.entries()].sort((a, b) => b[1] - a[1]).map(x => x[0]);
    return {
      uuid: uuidAhora || cuentas[0], nombre: nombreDe(cuentas[0]), telefono: telefonoDe(cuentas[0]),
      // Los minutos SIN redondear: así las horas de la fila (y las de la
      // proyección) son las mismas que las del reporte de horas.
      minutos: seg / 60, minDescanso: Math.round(segDescanso / 60), minDesconectado: 0,
      km: 0, kmFuera: 0, fuenteKm: null,
      primera: iso(primera), ultima: iso(ultima),
      conectadoAhora: !!uuidAhora, situacionAhora: sitAhora || (vent.terminada ? null : 'desconectado'),
      // Desde cuándo está en lo que está (el principio de la racha): para la
      // espera larga. No se pinta.
      desdeAhora: uuidAhora ? desdeAhora : null,
      matriculas, matricula: matriculas[0] || null,
    };
  }

  /**
   * LA ESPERA SEGUIDA QUE LLEVA AHORA (21/12/2026): { desde, minutos } si está
   * conectado en espera, o null. Con los datos de BOLT como entran: si le ha
   * entrado un viaje después de la última pasada, aún sale en espera; la
   * pantalla dice de cuándo son los datos.
   */
  const esperaDe = act => (act && act.conectadoAhora && act.situacionAhora === 'espera' && act.desdeAhora != null
    ? { desde: iso(act.desdeAhora), minutos: Math.max(0, Math.floor((ahoraMs - act.desdeAhora) / 60000)) }
    : null);

  // ── EL PLAN DE HOY: una fila por persona y turno ──────────────────────────
  // Quien TRABAJA hoy según su planificador: los fijos que no libran y la
  // persona de cada casilla de CT en la plaza que coge hoy. Quien libra no
  // tiene fila (si trabaja, va a NN).
  const delDia = reglas ? reglas.planDelDia(hoy) : [];
  const porTurno = { dia: [], noche: [], todoturno: [], nn: [] };
  TURNOS.forEach(turno => {
    const vent = ventanas[turno];
    const grupos = new Map();
    delDia.filter(a => a.turno === turno).forEach(a => {
      const k = personaDe(a.uuid);
      if (!grupos.has(k)) grupos.set(k, { uuid: a.uuid, roles: new Set(), matriculas: [] });
      const g = grupos.get(k);
      g.roles.add(a.rol);
      if (a.matricula && !g.matriculas.includes(a.matricula)) g.matriculas.push(a.matricula);
    });
    grupos.forEach((g, clave) => {
      const cid = fichaDeCuenta(g.uuid);
      const cuentas = cuentasDe(g.uuid);
      const act = actividad(cuentas, turno);
      const proy = proyectar(act, vent, null, ahoraMs);
      const salida = salidaDe(act, vent);
      const noSale = noSaleDe(cid);
      const vivas = (act && act.matriculas) || [];
      const trazoMat = vivas[0] || g.matriculas[0] || '';
      const cuadrantes = [...new Set(g.matriculas.map(cuadranteDe).filter(Boolean))];
      porTurno[turno].push({
        clave, conductorId: cid, conductor: nombreDe(g.uuid), uuid: (act && act.uuid) || g.uuid, telefono: telefonoDe(g.uuid),
        fantasma: null,
        rendimiento: rendimiento(g.uuid),
        proyeccion: proy,
        justificante: null,
        kmFranja: null,
        rechazos: null,
        // Sin rechazos, sin km y sin J: salen los avisos de horas y la espera larga.
        avisos: avisosDe({ proy, rech: null, rechFranja: null, salida, just: null, kmFuera: null, noSale, espera: esperaDe(act) }),
        noSale,
        slack: null,
        turno,
        rol: g.roles.has('fijo') ? 'FIJO' : (g.roles.has('ct') ? 'CT' : ''),
        matriculas: g.matriculas, trazoMat, matriculaNorm: trazoMat ? normMat(trazoMat) : '',
        cuadrante: cuadrantes[0] || '', cuadrantes,
        actividad: paraPintar(act),
        salida,
        cuentas,
        salidaSinConexion: salidaDe(act ? { ...act, conectadoAhora: false } : null, vent),
        vivoAplica: !vent.terminada,
        incidencias: [],
        avisosDelCoche: 0,
        cocheCambiado: vivas.length > 0 && !vivas.some(m => g.matriculas.includes(m)),
        // SU COCHE ESTÁ PARADO (taller, siniestro…) y no ha salido con otro: se le
        // sigue llamando, pero para darle coche.
        cocheParado: vivas.length ? null : (g.matriculas.map(m => reglas.paradoDe(m, hoy)).find(Boolean) || {}).etiqueta || null,
        conflicto: false,
        relevos: [],
        // UNA CUENTA SIN FICHA: se ve, con su estado y sus horas, pero la
        // llamada y el «No saldrá» se apuntan a una ficha y no se ofrecen.
        sinFicha: !cid,
      });
    });
  });

  // ── NN: quien trabaja hoy sin trabajar en ninguna plaza ───────────────────
  // Sin plaza, o en su día de libranza. Partidos en día y noche por su hora de
  // inicio, que es lo que ya hace el reparto (repartoTurnos.etiquetaNN), como
  // informe.sinPlan. Con la regla de Madrid (cubiertoPorElPlan): quien tiene
  // plaza hoy no es NN, y la noche de ayer cubre lo de antes de las 12:00.
  const conPlanHoy = new Set(delDia.map(a => personaDe(a.uuid)));
  const nocheAyer = new Set((reglas ? reglas.planDelDia(ayer) : []).filter(a => a.turno === 'noche').map(a => personaDe(a.uuid)));
  const libra = new Map();   // persona → ['1234ABC', 'CT del C3']
  const apuntaLibra = (uuid, que) => {
    const k = personaDe(uuid);
    if (!libra.has(k)) libra.set(k, []);
    if (!libra.get(k).includes(que)) libra.get(k).push(que);
  };
  if (reglas) {
    reglas.vigentesEn(hoy).filter(a => reglas.libra(a, hoy)).forEach(a => apuntaLibra(a.uuid, a.matricula));
    reglas.casillasVigentes(hoy).filter(c => c.uuid && !reglas.ctDeLaCasilla(c, hoy))
      .forEach(c => { const q = cuadDe.get(String(c.cuadranteId)); apuntaLibra(c.uuid, q ? `CT del C${q.numero}` : 'CT'); });
  }
  // Quien está fuera hoy según su ficha (vacaciones, baja, permiso): no tiene fila
  // en su turno —no se le reclama— y, si trabaja, sale en NN diciéndolo.
  const fueraHoy = new Map();
  if (reglas) {
    (plan.ausencias || []).forEach(x => {
      const aus = reglas.ausenciaDe(x.uuid, hoy);
      if (aus) fueraHoy.set(personaDe(x.uuid), aus);
    });
  }
  const vistas = new Map();   // persona → Set de sus cuentas con algo hoy
  [...porPersona.keys(), ...[...vivo.keys()].filter(conectadaAhora)].forEach(u => {
    const k = personaDe(u);
    if (!vistas.has(k)) vistas.set(k, new Set());
    vistas.get(k).add(u);
  });
  const turnoAhoraNN = R.etiquetaNN(ahoraMs);
  vistas.forEach((suyas, k) => {
    if (conPlanHoy.has(k)) return;
    const todas = [...new Set([...suyas, ...cuentasDe([...suyas][0])])];
    const trabajoHoy = todas.some(u => segDe(u, 'dia') > 0 || segDe(u, 'noche') > 0);
    TURNOS.forEach(turno => {
      const vent = ventanas[turno];
      const seg = todas.reduce((s, u) => s + segDe(u, turno), 0);
      if (!(seg > 0)) {
        // Conectado pero aún sin un minuto de trabajo HOY (en descanso): es del
        // turno de ahora, como en Madrid (minutosNN). Si ya trabajó, su rato de
        // ahora es el que ya tiene; y de día, lo cubre su noche de ayer.
        const conectado = !vent.terminada && todas.some(conectadaAhora);
        if (!conectado || trabajoHoy || turnoAhoraNN.fecha !== hoy || turnoAhoraNN.turno !== turno) return;
        if (turno === 'dia' && nocheAyer.has(k)) return;
      }
      // La cuenta de la fila: la que más trabajó en el turno (o la conectada).
      const cuentas = todas.slice().sort((a, b) => (segDe(b, turno) - segDe(a, turno))
        || (Number(conectadaAhora(b)) - Number(conectadaAhora(a))) || a.localeCompare(b));
      const act = actividad(cuentas, turno);
      if (!act) return;
      const uuid = cuentas[0];
      const cid = fichaDeCuenta(uuid);
      const situacion = fueraHoy.has(k)
        ? { codigo: 'ausente', etiqueta: fueraHoy.get(k).etiqueta }
        : libra.has(k)
        ? { codigo: 'sin_plaza', etiqueta: 'Libra hoy · ' + libra.get(k).join(', ') }
        : cid
          ? { codigo: 'sin_plaza', etiqueta: 'En plantilla · sin plaza hoy' }
          : { codigo: 'sin_ficha', etiqueta: 'Solo en BOLT · sin ficha' };
      porTurno.nn.push({
        clave: 'nn|' + turno + '|' + uuid,
        turno, turnoEtiqueta: ETQ_TURNO[turno],
        conductor: nombreDe(uuid),
        telefono: telefonoDe(uuid),
        conductorId: cid,
        rendimiento: rendimiento(uuid),
        situacion,
        matricula: act.matricula, matriculas: act.matriculas,
        enBolt: 0, desconectado: 0, fuenteKm: null, total: 0,
        minutos: act.minutos, conectadoAhora: act.conectadoAhora,
        cuentas, vivoAplica: !vent.terminada,
        primera: act.primera,
        incidencias: [],
        rechazos: null,
        kmFranja: null,
        avisos: avisosDe({ proy: null, rech: null, rechFranja: null, salida: 'salio', kmFuera: null, espera: esperaDe(act) }),
        noSale: noSaleDe(cid),
        slack: null,
        sinFicha: !cid,
      });
    });
  });

  const ordena = arr => arr.sort((a, b) =>
    (a.cuadrante || '').localeCompare(b.cuadrante || '', undefined, { numeric: true }) ||
    ((PESO_SALIDA[a.salida] ?? 9) - (PESO_SALIDA[b.salida] ?? 9)) ||
    (a.conductor || '').localeCompare(b.conductor || ''));
  ordena(porTurno.dia); ordena(porTurno.noche);
  porTurno.nn.sort((a, b) =>
    (a.turno === b.turno ? 0 : a.turno === 'dia' ? -1 : 1) ||
    Number(b.conectadoAhora) - Number(a.conectadoAhora) || b.minutos - a.minutos ||
    (a.conductor || '').localeCompare(b.conductor || ''));

  // ── EL RESUMEN: las claves que lee la pantalla ────────────────────────────
  // «Personas que salieron» es la jornada entera (05→05), como en Madrid; los
  // conectados, solo mirando la jornada en curso (es el ahora).
  const iniOper = R.instante(hoy, R.ENTRA.dia);
  const finOper = Math.min(ahoraMs, R.instante(R.sumarDias(hoy, 1), R.ENTRA.dia));
  const personasSalieron = new Set(trabajo.filter(x => x.ini < finOper && x.fin > iniOper).map(x => personaDe(x.uuid))).size;
  const enCurso = hoy === jornadaDe(ahoraMs);
  const ahoraDe = sit => (enCurso ? new Set([...vivo].filter(([, y]) => sit(y.situacion)).map(([u]) => personaDe(u))).size : 0);
  const resumen = {
    coches: 0, enPlan: 0,
    conectados: ahoraDe(s => CONECTADAS.has(s)),
    enDescanso: ahoraDe(s => s === 'descanso'),
    sinConexion: 0, alertas: 0, alertasSinDueno: 0, fueraDePlan: 0, kmHoy: 0,
    sinPlan: porTurno.nn.length,
    personasSalieron,
    justificantes: { aprobadas: 0, pendientes: 0, rechazadas: 0, horasAprobadas: 0, horasPendientes: 0 },
    aceptacion: null,
  };

  return {
    dia: hoy,
    fecha: hoy.split('-').reverse().join('/'),
    hayCuadrante: !!plan,
    hayFlotaViva: !!ahora,
    hayActividad: !!ivs,
    ultimaVuelta: null,
    resumen,
    coches: [],
    sinPlan: porTurno.nn,
    sinDuenio: [],
    porTurno,
    ventanas: {
      dia: { ini: ventanas.dia.ini, fin: ventanas.dia.finTurno, empezada: ventanas.dia.reclamable, terminada: ventanas.dia.terminada },
      noche: { ini: ventanas.noche.ini, fin: ventanas.noche.finTurno, empezada: ventanas.noche.reclamable, terminada: ventanas.noche.terminada },
    },
  };
}

module.exports = { armar, jornadaDe, ventanaDelTurno, rendimientoDe, CONECTADAS };
