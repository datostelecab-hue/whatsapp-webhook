// ============================================================
// HISTÓRICO DE CONTROL — qué pasó ese día y qué se hizo
// ============================================================
// Sustituye al histórico de Flota Viva, que contaba los partes de un sistema de
// alertas apagado desde el 08/09. Lo que de verdad hace falta saber al día
// siguiente —y sobre todo a fin de mes— es POR QUÉ no se cumplieron los
// horarios, y eso no vive en las incidencias del coche: vive en la jornada de
// cada persona y en lo que se habló con ella.
//
// Se arma de tres sitios, y ninguno es una foto guardada:
//
//   · EL DÍA        de cada conductor, recalculado con `enDirecto({dia})`: si
//                   salió, cuántas horas hizo, qué alertas levantó. La jornada
//                   ya está cerrada, así que el cálculo es estable.
//   · LAS LLAMADAS  de `llamada_seguimiento` + `llamada_alerta`: quién llamó, a
//                   qué hora, de qué tipo, qué contestó el conductor y —una a
//                   una— qué dijo de CADA alerta.
//   · LAS J         con su estado: presuntas (pendientes), aprobadas (las
//                   únicas que cuentan) y rechazadas, con el motivo del rechazo.
//
// Cruzarlo aquí y no en la pantalla es lo que permite que el Excel y la web
// cuenten exactamente lo mismo.
//
// UNA CUENTA PARA LAS DOS SEDES (21/12/2026). El parte se arma en `armar`, con
// lo leído; cada sede lee lo suyo. Madrid (`parte`): su cockpit, sus llamadas,
// sus J y las alertas de franja. Otra sede (`parteDeSede`): su «En directo» de
// ese día, que da el mismo contrato que el cockpit (lo trae quien llama, p. ej.
// modules/Barcelona/control.service.js), y sus llamadas; sin J ni franjas. Lo
// que esa sede no tiene lo dice `puede`, que viaja en su parte para que la
// pantalla, el Excel y el PDF lo apaguen. El parte de Madrid no lleva `puede`
// ni `sede`: sale igual que antes.

const repo = require('./historico.repo');

/** Etiquetas de los grupos de salida, para que el informe se lea sin código. */
const SALIDA = {
  conectado: 'Conectado', salio: 'Salió', descanso: 'En descanso',
  no_salio: 'AUSENCIA', pendiente: 'No le tocaba aún',
};

/**
 * El nombre FIJO de cada alerta. El chip de la pantalla lleva el número dentro
 * ("14 viajes rechazados"), y eso no se puede agrupar: cada persona tendría su
 * propia categoría. Aquí manda el código.
 */
const ALERTA = {
  km_parado: 'Km rodando fuera de la app',
  j_rechazada: 'Justificación rechazada',
  j_presunta: 'Llega solo con horas presuntas',
  no_llego: 'No llegó a su jornada',
  no_llegara: 'No llegará a su jornada',
  se_fue_pronto: 'Se desconectó antes de tiempo',
  rechazo_directo: 'Viajes rechazados a dedo',
  sin_respuesta: 'Ofertas sin contestar',
  aceptacion_baja: 'Tasa de aceptación baja',
  espera_larga: 'Más de media hora en espera',
};
const nombreAlerta = (codigo, etq) => ALERTA[codigo] || String(etq || codigo || '');

// LO QUE EL PARTE NO COPIA DEL COCKPIT. Las dos de franja se reconstruyen aparte
// (`alertasDeFranja`, las dos franjas del día). La espera larga (21/12/2026) es
// de un momento —sale mientras dura y se va cuando entra un viaje— y un día
// cerrado no la puede reconstruir: si se copiara, el parte de hoy diría una
// cosa y el de mañana otra. Lo que se contestó de ella sigue en las llamadas.
const FUERA_DEL_PARTE = ['km_parado', 'sin_respuesta', 'espera_larga'];

/**
 * LAS ALERTAS DE FRANJA DE UN DÍA ENTERO, reconstruidas.
 *
 * El cockpit solo sabe de la franja EN CURSO: mirando un día cerrado no hay
 * "ahora" que vigilar, así que sus km rodando parado y sus ofertas sin
 * contestar desaparecían del parte — justo las dos alertas que más falta hacen
 * al día siguiente, cuando toca explicar por qué no se cumplieron los horarios.
 *
 * Aquí se recorren LAS DOS franjas del día, cerradas o no, con la misma
 * consulta que dispara los WhatsApps. Devuelve, por conductor, una alerta por
 * franja y tipo.
 */
async function alertasDeFranja(dia) {
  const AC = require('./alertas.repo');
  const cfg = await AC.leerConfig();
  if (cfg.sinTabla) return new Map();
  const franjas = (cfg.franjas || []).map(f => ({ ...f, dia }));
  const listas = await Promise.all(franjas.map(f =>
    AC.candidatos(f).catch(e => { console.error('⚠️ [HISTÓRICO] franja ' + f.codigo + ':', e.message); return []; })));

  const por = new Map();
  franjas.forEach((f, i) => {
    const horas = String(f.ini).padStart(2, '0') + ':00–' + String(f.fin).padStart(2, '0') + ':00';
    listas[i].forEach(c => {
      if (!c.conductorId) return;              // sin ficha no hay a quién llamar
      ['km_parado', 'sin_respuesta'].forEach(tipo => {
        const t = cfg.tipos[tipo];
        const v = c.valores[tipo];
        if (!t || !t.activo || !(v >= t.umbral)) return;
        const k = String(c.conductorId);
        if (!por.has(k)) por.set(k, []);
        por.get(k).push({
          codigo: tipo, tono: 'error', franja: f.codigo, franjaEtiqueta: f.etiqueta,
          etiqueta: tipo === 'km_parado'
            ? String(v).replace('.', ',') + ' km fuera de la app · ' + f.etiqueta
            : v + ' sin contestar · ' + f.etiqueta,
          nombre: ALERTA[tipo],
          valor: v,
          detalle: tipo === 'km_parado'
            ? 'Entre las ' + horas + ' rodó ' + String(v).replace('.', ',') +
              ' km en descanso o desconectado (umbral ' + t.umbral + ').'
            : 'Entre las ' + horas + ' dejó pasar ' + v + ' ofertas sin contestar de ' +
              c.ofertas + ' (umbral ' + t.umbral + ').',
        });
      });
    });
  });
  return por;
}

/**
 * LOS COCHES SIN CONDUCTOR de cada turno: los del plan, operativos, con la
 * celda vacía ese día. Una celda vacía no es el descanso del coche —ese día lo
 * cubre su correturnos—: es una plaza que nadie cubría. Pura.
 *
 * La celda del coche solo trae el NOMBRE, y hay celdas con persona y sin nombre
 * (quien ya no está en la plantilla del planificador): por eso también se mira
 * si alguien del plan de ese turno lleva el coche (`ocupados`).
 *
 * @param {Array} coches    las filas de `enDirecto().coches`
 * @param {Object} ocupados { dia: Set, noche: Set } de matrículas con alguien del plan
 */
function cochesSinConductor(coches, ocupados = {}) {
  const sin = { dia: [], noche: [] };
  const norm = m => String(m || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  (coches || []).forEach(c => {
    if (!c.enPlan || c.operativo === false) return;
    ['dia', 'noche'].forEach(t => {
      if ((c.plan || {})[t] || (ocupados[t] && ocupados[t].has(norm(c.matricula)))) return;
      // El día que libra el fijo de un coche sin correturnos (db/203) no es un hueco.
      if ((c.libra || {})[t]) return;
      sin[t].push({ matricula: c.matricula, cuadrante: c.cuadrante || '' });
    });
  });
  const orden = (a, b) => a.cuadrante.localeCompare(b.cuadrante, 'es', { numeric: true }) ||
    a.matricula.localeCompare(b.matricula);
  sin.dia.sort(orden); sin.noche.sort(orden);
  return sin;
}

/** Las matrículas que lleva alguien del plan en ese turno (quien dobla, en los dos). */
function matriculasDelPlan(porT, turno) {
  const s = new Set();
  [...(porT[turno] || []), ...(porT.todoturno || [])].forEach(f =>
    (f.matriculas || []).forEach(m => s.add(String(m || '').toUpperCase().replace(/[^0-9A-Z]/g, ''))));
  return s;
}

/**
 * EL PARTE DE UN DÍA DE MADRID.
 *
 * @param {string} dia jornada operativa 'AAAA-MM-DD'
 */
async function parte(dia) {
  const { enDirecto } = require('./cockpit.service');
  const llamadasRepo = require('../../services/repo/llamadas');
  const d = /^\d{4}-\d{2}-\d{2}$/.test(String(dia || '')) ? dia : llamadasRepo.diaOperativoHoy();

  const [vivo, llamadas, justis, franjas] = await Promise.all([
    enDirecto({ dia: d }).catch(e => { console.error('⚠️ [HISTÓRICO] en directo:', e.message); return null; }),
    repo.llamadasDelDia(d).catch(() => []),
    llamadasRepo.justificadosHoy(d).catch(() => ({})),
    alertasDeFranja(d).catch(e => { console.error('⚠️ [HISTÓRICO] franjas:', e.message); return new Map(); }),
  ]);
  return armar({ dia: d, vivo, llamadas, justis, franjas });
}

/**
 * EL PARTE DE UN DÍA DE OTRA SEDE (21/12/2026): su «En directo» de ese día
 * (`directo(dia)`, con el contrato de enDirecto) y sus llamadas, con la misma
 * cuenta que Madrid. Sin J ni alertas de franja: no las tiene. El día ya llega
 * comprobado por quien llama (solo días cerrados o el de hoy).
 *
 * @param {string} dia jornada operativa 'AAAA-MM-DD'
 * @param {{ sede: string, directo: (dia: string) => Promise<Object>, puede?: Object }} o
 */
async function parteDeSede(dia, { sede, directo, puede } = {}) {
  if (typeof directo !== 'function') throw new Error('Falta cómo se lee el «En directo» de la sede');
  const [vivo, llamadas] = await Promise.all([
    directo(dia).catch(e => { console.error(`⚠️ [HISTÓRICO · ${sede}] en directo:`, e.message); return null; }),
    repo.llamadasDelDia(dia, { sede }).catch(() => []),
  ]);
  // Sin los apuntes de BOLT, un día cerrado daría a todos por ausentes; sin el
  // planificador, a nadie con plaza. Mejor decirlo que dar un parte que no es
  // (22/12/2026): la pantalla lo enseña y el Excel contesta con el motivo.
  if (!vivo || !vivo.hayActividad) throw new Error('No se ha podido leer la actividad de BOLT de ese día. Vuelve a intentarlo en un momento.');
  if (vivo.hayCuadrante === false) throw new Error('No se ha podido leer el planificador de ese día. Vuelve a intentarlo en un momento.');
  return armar({ dia, vivo, llamadas, justis: {}, franjas: new Map(), sede, puede: puede || {} });
}

/**
 * EL PARTE, ARMADO CON LO LEÍDO: lo mismo para las dos sedes.
 *
 *   vivo      el «En directo» del día (enDirecto o el de la sede), o null
 *   llamadas  las de la jornada, de su sede (repo.llamadasDelDia)
 *   justis    las J del día por conductor ({} si la sede no tiene)
 *   franjas   las alertas de franja por conductor (Map vacío si no tiene)
 *   sede, puede  solo otra sede: van en su parte; el de Madrid no los lleva
 */
async function armar({ dia: d, vivo, llamadas, justis, franjas, sede, puede }) {
  const porT = (vivo && vivo.porTurno) || {};
  // UNA FILA POR PERSONA, no por pestaña.
  //
  // El cockpit pinta a quien dobla en tres sitios (día, noche y TodoTurno) a
  // propósito: cada pestaña es una cola de llamadas. Un informe no: si se
  // vuelcan las tres, ese señor cuenta tres veces en "no salió" y sus rechazos
  // se triplican. Se queda la fila de TodoTurno —que mide la jornada entera, que
  // es lo que de verdad hizo— y si no la hay, la del turno que cubrió.
  //
  // UNA CUENTA SIN FICHA (`sinFicha`, Barcelona, 21/12/2026) también es una
  // persona del plan: tiene que salir, y si no sale es una ausencia. Va por su
  // clave, sin llamadas ni «No saldrá» (se apuntan a una ficha). Madrid nunca
  // manda `sinFicha`: sus filas sin conductorId se quedan fuera, como siempre.
  //
  // EN OTRA SEDE, UNA FILA POR PERSONA Y TURNO (22/12/2026): su «En directo» no
  // tiene la fila de TodoTurno que mide la jornada entera, así que juntar a quien
  // tiene plaza de día y de noche se quedaba con las horas del día y tiraba las
  // de la noche. Sus dos turnos son dos filas, las del reporte de horas.
  const porPersona = new Map();
  ['todoturno', 'dia', 'noche'].forEach(t => (porT[t] || []).forEach(f => {
    if (!f.conductorId && !f.sinFicha) return;
    const k = (f.conductorId ? String(f.conductorId) : 'clave:' + f.clave) + (sede ? '|' + t : '');
    const ya = porPersona.get(k);
    if (!ya) {
      porPersona.set(k, { ...f, turnoPlan: t, turnos: [t],
        avisos: [...(f.avisos || [])], matriculas: [...(f.matriculas || [])] });
      return;
    }
    if (!ya.turnos.includes(t)) ya.turnos.push(t);
    // Las alertas se juntan por si un turno vio algo que el otro no (los avisos
    // de jornada son los mismos, pero los de proyección son de cada ventana).
    (f.avisos || []).forEach(a => { if (!ya.avisos.some(x => x.codigo === a.codigo)) ya.avisos.push(a); });
    (f.matriculas || []).forEach(m => { if (!(ya.matriculas || []).includes(m)) ya.matriculas.push(m); });
  }));
  const filas = [...porPersona.values()];

  // Quien está en el plan sin nombre en la celda (ya no está en la plantilla
  // del planificador): el nombre de su ficha, para que no salga en blanco.
  const sinNombre = filas.filter(f => f.conductorId && !String(f.conductor || '').trim()).map(f => String(f.conductorId));
  if (sinNombre.length) {
    const deFicha = await repo.nombres(sinNombre).catch(() => new Map());
    filas.forEach(f => { if (!String(f.conductor || '').trim()) f.conductor = deFicha.get(String(f.conductorId)) || ''; });
  }

  const llamPorCond = new Map();
  llamadas.forEach(l => {
    if (!llamPorCond.has(l.conductorId)) llamPorCond.set(l.conductorId, []);
    llamPorCond.get(l.conductorId).push(l);
  });
  // Las llamadas de una fila. Con dos filas (otra sede, día y noche), cada
  // llamada va a la del turno en que se apuntó y, si no lo dice, a la primera:
  // una llamada se cuenta una vez. Con una sola fila, todas son suyas.
  const turnosDe = new Map();
  filas.forEach(f => {
    const cid = f.conductorId ? String(f.conductorId) : '';
    if (cid) turnosDe.set(cid, [...(turnosDe.get(cid) || []), f.turnoPlan]);
  });
  const llamadasDe = (cid, turno) => {
    const todas = llamPorCond.get(cid) || [];
    const turnos = turnosDe.get(cid) || [];
    if (turnos.length < 2) return todas;
    return todas.filter(l => (turnos.includes(l.turno) ? l.turno : turnos[0]) === turno);
  };

  const conductores = filas.map(f => {
    const cid = f.conductorId ? String(f.conductorId) : '';
    const j = justis[cid] || null;
    const a = f.actividad || {};
    const suyas = llamadasDe(cid, f.turnoPlan);
    const horasBolt = Math.round(((a.minutos || 0) / 60) * 10) / 10;
    const jAprobadas = j && j.estado === 'aprobada' ? (j.horas || 0) : 0;
    const jPresuntas = j && j.estado === 'pendiente' ? (j.horas || 0) : 0;
    const jRechazadas = (j && j.rechazadas) || [];
    return {
      conductorId: cid,
      conductor: f.conductor,
      telefono: f.telefono || '',
      turno: f.turnos.length > 1 ? 'todoturno' : f.turnoPlan,
      turnoEtiqueta: f.turnos.length > 1 ? 'TodoTurno'
        : (f.turnoPlan === 'noche' ? 'Noche' : f.turnoPlan === 'dia' ? 'Día' : 'TodoTurno'),
      rol: f.rol || '',
      cuadrante: f.cuadrante || '',
      matriculas: (a.matriculas && a.matriculas.length ? a.matriculas : f.matriculas) || [],
      salida: f.salida,
      salidaEtiqueta: SALIDA[f.salida] || f.salida,
      // Una fecha, como la del cockpit de Madrid (un Date de la base): el «En
      // directo» de otra sede la trae en texto ISO, y el Excel y el PDF la
      // tienen que leer igual (21/12/2026).
      primera: (typeof a.primera === 'string' ? new Date(a.primera) : a.primera) || null,
      horasBolt,
      // Las horas que CUENTAN (BOLT + J aprobadas) y las que solo serían si se
      // aprueba lo pendiente. Son dos números distintos a propósito.
      horasFirmes: Math.round((horasBolt + jAprobadas) * 10) / 10,
      horasPresuntas: Math.round((horasBolt + jAprobadas + jPresuntas) * 10) / 10,
      km: a.km || 0, kmFuera: a.kmFuera || 0,
      // Con qué vara se midieron: odómetro del coche ('can') o estimación del
      // GPS ('gps'), que es lo único que hay en los coches que no leen el CAN.
      fuenteKm: a.fuenteKm || null,
      rechazos: f.rechazos || null,
      // Las alertas que levantó ese día, con lo que se contestó de cada una.
      //
      // Las dos de franja vienen de `alertasDeFranja` —las DOS franjas del día,
      // cerradas o no— y no del cockpit, que solo conoce la que está en curso.
      // Por eso se quitan de la lista del cockpit antes de juntarlas: si no,
      // la de la mañana saldría dos veces mientras sigue siendo de hoy.
      alertas: (f.avisos || []).filter(a => !FUERA_DEL_PARTE.includes(a.codigo))
        .concat(franjas.get(cid) || []).map(av => {
        const dicha = suyas.flatMap(l => (l.alertas || [])
          .filter(x => x.alerta === av.codigo)
          .map(x => ({ comentario: x.comentario, hora: l.hora, agente: l.agente })));
        return { codigo: av.codigo, tono: av.tono, etiqueta: av.etq || av.etiqueta,
          nombre: av.nombre || nombreAlerta(av.codigo, av.etq), franja: av.franja || '',
          detalle: av.detalle || '', respuestas: dicha, contestada: dicha.length > 0 };
      }),
      llamadas: suyas,
      // Las marcas del día (db/170): por qué no salió, dicho por Control con su
      // motivo, y en qué canal de Slack quedó la traza.
      noSale: f.noSale ? {
        motivo: f.noSale.motivo, etiqueta: f.noSale.etiqueta, comentario: f.noSale.comentario,
        quien: f.noSale.quien || '', hora: f.noSale.hora || '',
      } : null,
      slack: f.slack ? { canales: f.slack.canales || [], quien: f.slack.quien || '', hora: f.slack.hora || '' } : null,
      justificante: j ? {
        horas: j.horas, estado: j.estado, obs: j.obs, quien: j.quien, tipo: j.tipo,
        aprobadaPor: j.aprobadaPor || '',
      } : null,
      jRechazadas: jRechazadas.map(r => ({
        horas: r.horas, obs: r.obs, motivo: r.motivo, porQuien: r.porQuien, at: r.at,
      })),
      // Solo las cuentas sin ficha lo llevan: la pantalla dice por qué no hay llamadas.
      ...(f.sinFicha ? { sinFicha: true } : {}),
    };
  }).sort((x, y) =>
    // Primero lo que no se cumplió, que es de lo que va el parte.
    (Number(y.salida === 'no_salio') - Number(x.salida === 'no_salio')) ||
    (y.alertas.length - x.alertas.length) ||
    x.conductor.localeCompare(y.conductor, 'es'));

  const noSalieron = conductores.filter(c => c.salida === 'no_salio');
  const conAlerta = conductores.filter(c => c.alertas.some(a => a.tono === 'error'));
  // Sin ficha no se puede apuntar la respuesta (como en En directo): no cuenta
  // como alerta sin atender. Madrid nunca manda `sinFicha`.
  const sinAtender = conAlerta.filter(c => !c.sinFicha && c.alertas.some(a => a.tono === 'error' && !a.contestada));

  // Por AGENTE: cuántas llamó, a cuántos distintos y con qué resultados.
  const porAgente = {};
  llamadas.forEach(l => {
    const a = porAgente[l.agente] || (porAgente[l.agente] = {
      agente: l.agente, llamadas: 0, conductores: new Set(), porTipo: {}, alertasContestadas: 0,
    });
    a.llamadas++;
    a.conductores.add(l.conductorId);
    const t = l.tipo || '(sin tipo)';
    a.porTipo[t] = (a.porTipo[t] || 0) + 1;
    a.alertasContestadas += (l.alertas || []).length;
  });
  const agentes = Object.values(porAgente)
    .map(a => ({ ...a, conductores: a.conductores.size }))
    .sort((x, y) => y.llamadas - x.llamadas);

  // Por TIPO de alerta: cuántas saltaron y cuántas se contestaron.
  const porAlerta = {};
  conductores.forEach(c => c.alertas.forEach(a => {
    const x = porAlerta[a.codigo] || (porAlerta[a.codigo] = {
      codigo: a.codigo, etiqueta: a.nombre, n: 0, contestadas: 0, tono: a.tono,
      conductores: new Set(),
    });
    x.n++;
    // Cada cuenta sin ficha es una persona, y a ninguna se le puede apuntar la
    // respuesta: van aparte de las que quedan sin comentar.
    x.conductores.add(c.conductorId || 'sin ficha:' + c.conductor);
    if (a.contestada) x.contestadas++;
    else if (c.sinFicha) x.sinFicha = (x.sinFicha || 0) + 1;
  }));

  const js = Object.values(justis);
  // LOS «NO SALDRÁ», POR MOTIVO: es para lo que se pidieron los motivos —poder
  // contar cuántas veces no sale alguien por asuntos propios o por un error de
  // planificación nuestro—. En el orden del catálogo, también los que están a 0.
  const { MOTIVOS_NO_SALE } = require('./marcas.repo');
  // La marca es de la persona y del día: quien tiene dos filas cuenta una vez.
  const conNoSale = [...new Map(conductores.filter(c => c.noSale).map(c => [c.conductorId, c])).values()];
  const noSaldraPorMotivo = MOTIVOS_NO_SALE.map(m => ({
    motivo: m.codigo, etiqueta: m.etiqueta, n: conNoSale.filter(c => c.noSale.motivo === m.codigo).length,
  }));
  // Y los que estaban en el cuadrante ya de baja (marca automática, 19/10/2026),
  // solo si hay: no es un motivo que se elija.
  const { MOTIVO_BAJA } = require('./marcas.repo');
  const nBaja = conNoSale.filter(c => c.noSale.motivo === MOTIVO_BAJA.codigo).length;
  if (nBaja) noSaldraPorMotivo.push({ motivo: MOTIVO_BAJA.codigo, etiqueta: MOTIVO_BAJA.etiqueta, n: nBaja });
  return {
    dia: d,
    // Si el núcleo no respondió, el cockpit pone a todos «pendiente» y el día
    // parecería vacío: quien lo pinte o lo imprima tiene que poder saberlo.
    hayActividad: !!(vivo && vivo.hayActividad),
    resumen: {
      conductores: conductores.length,
      noSalieron: noSalieron.length,
      noSaldra: conNoSale.length,
      noSaldraPorMotivo,
      trazasSlack: conductores.filter(c => c.slack).length,
      conAlerta: conAlerta.length,
      sinAtender: sinAtender.length,
      llamadas: llamadas.length,
      llamados: new Set(llamadas.map(l => l.conductorId)).size,
      respuestasPorAlerta: llamadas.reduce((n, l) => n + (l.alertas || []).length, 0),
      jAprobadas: js.filter(j => j.estado === 'aprobada').length,
      jPendientes: js.filter(j => j.estado === 'pendiente').length,
      jRechazadas: js.reduce((n, j) => n + (j.rechazadas || []).length, 0),
      horasJAprobadas: Math.round(js.filter(j => j.estado === 'aprobada')
        .reduce((n, j) => n + (j.horas || 0), 0) * 10) / 10,
      horasJPendientes: Math.round(js.filter(j => j.estado === 'pendiente')
        .reduce((n, j) => n + (j.horas || 0), 0) * 10) / 10,
    },
    agentes,
    // Las plazas del plan que nadie cubría, por turno (la cuarta cifra del PDF).
    sinConductor: cochesSinConductor(vivo && vivo.coches, {
      dia: matriculasDelPlan(porT, 'dia'), noche: matriculasDelPlan(porT, 'noche'),
    }),
    alertas: Object.values(porAlerta)
      .map(a => ({ ...a, conductores: a.conductores.size }))
      .sort((a, b) => b.n - a.n),
    conductores,
    // Los que rodaron sin estar en el plan. También se les llama, así que llevan
    // sus llamadas igual que los del plan: lo que contaron es la mitad del parte.
    sinPlan: (porT.nn || []).map(n => {
      const cid = String(n.conductorId || '');
      const suyas = llamPorCond.get(cid) || [];
      return {
        conductorId: cid,
        conductor: n.conductor, telefono: n.telefono || '',
        turno: n.turno || '', turnoEtiqueta: n.turnoEtiqueta || '',
        horasBolt: Math.round(((n.minutos || 0) / 60) * 10) / 10,
        km: n.enBolt || 0, kmFuera: n.desconectado || 0, fuenteKm: n.fuenteKm || null,
        matriculas: n.matriculas || [],
        situacion: (n.situacion || {}).etiqueta || '',
        // Un NN tiene DOS filas (día y noche) a propósito, así que cada una se
        // queda con la franja de su turno: la de mañana es del día y la de las
        // 20:00 es de la noche. Si no, el mismo aviso saldría en las dos.
        alertas: (n.avisos || []).filter(a => !FUERA_DEL_PARTE.includes(a.codigo))
          .concat((franjas.get(cid) || []).filter(a =>
            (a.franja === 'manana' ? 'dia' : 'noche') === (n.turno || 'dia'))).map(av => {
            const dicha = suyas.flatMap(l => (l.alertas || [])
              .filter(x => x.alerta === av.codigo)
              .map(x => ({ comentario: x.comentario, hora: l.hora, agente: l.agente })));
            return { codigo: av.codigo, tono: av.tono, etiqueta: av.etq || av.etiqueta,
              nombre: av.nombre || nombreAlerta(av.codigo, av.etq), franja: av.franja || '',
              detalle: av.detalle || '', respuestas: dicha, contestada: dicha.length > 0 };
          }),
        llamadas: suyas,
        ...(sede && n.sinFicha ? { sinFicha: true } : {}),
      };
    }),
    // Otra sede: cuál es y lo que no tiene (J, Slack, km, rechazos, trazos,
    // franjas, coches sin conductor), para que la pantalla, el Excel y el PDF
    // no pinten ceros que no son. El de Madrid no lleva nada de esto.
    ...(sede ? { sede, sedeNombre: nombreDeSede(sede), puede: { ...puede } } : {}),
  };
}

/** El nombre de una sede para los títulos ('Barcelona'); si no se conoce, el código. */
function nombreDeSede(sede) {
  try { return require('../../services/sedes').nombre(sede); } catch (e) { return String(sede); }
}

module.exports = { parte, parteDeSede, armar, cochesSinConductor, SALIDA, ALERTA, nombreAlerta };
