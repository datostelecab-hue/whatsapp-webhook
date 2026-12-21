// ============================================================
// EN DIRECTO — la fusión: plan del Cuadrante × realidad viva
// ============================================================
// El cockpit de tráfico. Junta tres cosas que hasta ahora vivían separadas:
//
//   PLAN      quién DEBÍA ir hoy en cada coche, turno de día y de noche.
//             Sale del Cuadrante (planificador V2, Postgres) vía `tablero()`.
//   REALIDAD  quién está conectado AHORA, en qué (viaje/espera/descanso), cuánto
//             lleva y cuántos km. Sale de Flota Viva (`fv_ahora`).
//   ALERTAS   lo que hay que llamar: las incidencias abiertas del coche, con sus
//             botones (Justificar / He llamado) y el teléfono.
//
// NO SE HACE JOIN EN SQL entre los dos mundos. El Cuadrante vive en la base
// principal y Flota Viva puede vivir en otra (FLOTA_VIVA_DB_URL). Se piden por
// separado —cada uno a su pool— y se cruzan aquí en JS por matrícula normalizada,
// que es lo único que comparten. Así funciona apunten donde apunten las dos.

const panel = require('./panel.service');
const { normMat } = require('../../services/flotaViva/fuentes');

const TZ = 'Europe/Madrid';

// LA JORNADA OPERATIVA de ahora mismo ('YYYY-MM-DD'): va de 05:00 a 05:00, así
// que de madrugada (00:00–05:00) seguimos en la de AYER, porque la noche que
// está rodando empezó la víspera. Es la MISMA regla que usan el telefonito y la
// J (repo/llamadas), y tiene que serlo: antes esto era la fecha de calendario y
// entre las 00:00 y las 05:00 el cockpit enseñaba el plan del día siguiente —la
// noche en curso no salía en ninguna pestaña, NN vacío, 0 personas— mientras
// las llamadas y las J se grababan en la jornada anterior. Cinco horas cada
// noche sin ver a quien estaba trabajando.
const { diaOperativoHoy } = require('../../services/repo/llamadas');
// De quién es cada hora: el turno del conductor, y los NN por su hora de inicio.
const reparto = require('../../services/flotaViva/repartoTurnos');

/** El día anterior a una fecha 'YYYY-MM-DD'. */
function ayerDe(iso) {
  const [Y, M, D] = iso.split('-').map(Number);
  const d = new Date(Date.UTC(Y, M - 1, D - 1, 12));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

/** Índice del día en la semana del Cuadrante: 0=Lunes … 6=Domingo. */
function idxDiaSemana(iso) {
  const [Y, M, D] = iso.split('-').map(Number);
  const d = new Date(Date.UTC(Y, M - 1, D, 12));
  return (d.getUTCDay() + 6) % 7;
}

/** El nombre de una celda de cobertura (semana[]) o '' si no hay nadie. */
function nombreCelda(celda) {
  return celda && celda.nombre ? String(celda.nombre) : '';
}

/**
 * Normaliza un nombre para cruzar el plan (agenda) con quien trabajó (BOLT): en
 * minúsculas, sin acentos y con los tokens ordenados, así "Juan Perez Gomez" y
 * "Gomez, Juan Pérez" caen en la misma clave. Es la misma idea que normClave, pero
 * local para no acoplar Flota Viva a services/conductores.
 */
function normNombre(s) {
  return String(s || '').toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim().split(/\s+/).filter(Boolean).sort().join(' ');
}

/** Un plan vacío para `cubiertoPorElPlan`: los ids de ficha y los nombres (ya normalizados). */
const planVacio = () => ({ ids: new Set(), nombres: new Set() });

/**
 * ¿LO CUBRE EL PLAN? — quién NO es NN en un turno de hoy (04/11/2026).
 *
 *   quien   { id, nombre }: la ficha de la cuenta (si la tiene) y su nombre de BOLT
 *   turno   el del rato, por su HORA DE INICIO: 'dia' antes de las 12:00, 'noche'
 *           desde las 12:00 (repartoTurnos.etiquetaNN)
 *   plan    { hoy, nocheAyer }, cada uno { ids, nombres }: las plazas de hoy
 *           (día y noche) y las de la noche de ayer
 *
 * Las plazas de HOY cubren cualquier rato de hoy. La NOCHE DE AYER va de 12:00 a
 * 12:00 de hoy (la regla de los turnos), así que solo cubre lo que EMPEZÓ ANTES
 * DE LAS 12:00: rematar la noche pasadas las 05:00, o volver a conectarse un rato
 * de madrugada. Lo que empieza a partir de las 12:00 sin plaza esta noche es NN.
 *
 * Antes la noche de ayer cubría el día entero, y el fijo de noche que trabajaba
 * el PRIMER día de su libranza no salía ni en Noche (no tiene plaza) ni en NN (lo
 * daba por planificado): invisible. Le pasó a Haytam Ibn Taieb Zouitni el
 * 04/11/2026, fijo de noche del 0756MMZ (que libra X y J), conectado esa noche
 * con su coche: Inicio lo marcaba NN y Control no lo enseñaba en ninguna parte.
 */
function cubiertoPorElPlan({ id, nombre } = {}, turno, plan = {}) {
  const k = normNombre(nombre);
  const en = p => !!p && ((id != null && p.ids.has(Number(id))) || (!!k && p.nombres.has(k)));
  if (en(plan.hoy)) return true;
  return turno === 'dia' && en(plan.nocheAyer);
}

/**
 * El estado de un coche de un vistazo. Es lo que pinta el chip.
 *
 * Precedencia pensada para tráfico: primero lo que exige acción (una alerta
 * abierta manda sobre todo lo demás), luego lo que está roto (fuera de servicio),
 * luego lo que rueda, y al final lo que debía salir y no aparece.
 */
function calcEstado({ plan, vivo, nIncidencias, operativo }) {
  const debia = !!(plan.dia || plan.noche);
  if (nIncidencias > 0) {
    return { codigo: 'alerta', etiqueta: nIncidencias + (nIncidencias > 1 ? ' avisos' : ' aviso'), tono: 'error' };
  }
  if (!operativo) return { codigo: 'fuera', etiqueta: 'Fuera de servicio', tono: 'muted' };
  if (vivo && vivo.conectado) {
    if (vivo.situacion === 'descanso') {
      return vivo.km
        ? { codigo: 'descanso_rodando', etiqueta: 'En descanso · rodando', tono: 'aviso' }
        : { codigo: 'descanso', etiqueta: 'En descanso', tono: 'ok' };
    }
    return { codigo: 'trabajando', etiqueta: vivo.etiqueta || 'Conectado', tono: 'ok' };
  }
  if (debia) return { codigo: 'sin_conexion', etiqueta: 'Debía salir · sin conexión', tono: 'aviso' };
  if (vivo) return { codigo: 'desconectado', etiqueta: 'Desconectado', tono: 'muted' };
  return { codigo: 'idle', etiqueta: '—', tono: 'muted' };
}


/**
 * ¿HA SALIDO? Es LA pregunta del cockpit: a quién hay que llamar.
 *
 *   pendiente  su turno todavía no ha empezado (la noche, a las 09:00). No es lo
 *              mismo que "no ha salido": es que aún no le toca.
 *   conectado  está rodando ahora mismo.
 *   salio      trabajó dentro de SU ventana, aunque ahora esté parado.
 *   no_salio   la ventana corre y de esta persona no hay ni rastro. A llamar.
 *
 * Trabajar es viaje o espera. Los km rodados ESTANDO DESCONECTADO no cuentan:
 * son el coche moviéndose sin que la persona esté disponible en BOLT, casi
 * siempre porque el relevo ya se lo llevó. Contarlos era lo que ponía "Salió"
 * a quien había terminado su noche a las 03:51 — sus sobras cruzaban el corte
 * de las 05:00 y se le imputaban al turno de día.
 */
const UMBRAL_SALIDA_MIN = Number(process.env.CONTROL_UMBRAL_SALIDA_MIN || 0);

// La jornada que se espera de cada uno. Es el mismo 8 que usan la bitácora y la
// J sugerida; se puede mover sin tocar código.
const JORNADA_H = Number(process.env.CONTROL_JORNADA_H || 8);
// Rechazar viajes: a partir de aquí el aviso se pone rojo. Rechazar alguno es
// normal (va lejos, va a comer); rechazarlo casi todo es no estar trabajando.
const RECHAZOS_ROJO = Number(process.env.CONTROL_RECHAZOS_ROJO || 15);
const TASA_ROJA = Number(process.env.CONTROL_TASA_ACEPTACION_ROJA || 50);
// MÁS DE MEDIA HORA EN ESPERA (Camilo, 21/12/2026): conectado y disponible,
// pero sin que le entre un viaje. A partir de aquí, aviso en rojo.
const ESPERA_LARGA_MIN = Number(process.env.CONTROL_ESPERA_LARGA_MIN || 30);
// Y un techo: ninguna espera de verdad dura más que un turno. Una de más de 12 h
// es un dato que se ha quedado parado (el motor atascado, una copia vieja), no
// alguien esperando, y avisar de «En espera · 245 h» solo confunde.
const ESPERA_MAX_MIN = 12 * 60;

/** «42 min», «1 h», «1 h 12 min». */
function duracionTexto(min) {
  const m = Math.max(0, Math.floor(Number(min) || 0));
  if (m < 60) return m + ' min';
  return Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '');
}
/** La hora de un instante en Madrid, «15:58». */
const horaMadrid = v => new Date(v).toLocaleTimeString('es-ES',
  { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' });
function salidaDe(a, vent) {
  if (!vent) return 'pendiente';
  // MEDIR NO ES RECLAMAR. La ventana de la noche se abre a mediodía para que lo
  // que empiece antes de las 17:00 cuente, pero a quien entra a las 17:00 no se
  // le llama a las 12:30 por no estar: eso serían sesenta y dos falsas alarmas
  // cada tarde. Antes de su hora solo se dice algo de él si YA está rodando —y
  // entonces la respuesta es que sí, ha salido—. Lo mismo con el día desde el
  // 06/10/2026: se mide desde las 00:00, pero se reclama desde las 05:00.
  if (!vent.reclamable) {
    if (!a) return 'pendiente';
    if (a.conectadoAhora) return a.situacionAhora === 'descanso' ? 'descanso' : 'conectado';
    return (a.minutos > UMBRAL_SALIDA_MIN || a.km > 0) ? 'salio' : 'pendiente';
  }
  if (!a) return 'no_salio';
  // El DESCANSO ('busy' en BOLT) es estar con el coche y la app abierta pero NO
  // trabajando. Salió —el coche está con él— pero no es lo mismo que estar rodando,
  // así que se dice aparte y no se pinta de verde. Sus minutos nunca cuentan.
  if (a.conectadoAhora && a.situacionAhora === 'descanso') return 'descanso';
  if (a.conectadoAhora) return 'conectado';
  if (a.minutos > UMBRAL_SALIDA_MIN || a.km > 0) return 'salio';
  return 'no_salio';
}

// PROYECTAR Y AVISOSDE, FUERA DE `enDirecto` (21/12/2026). Vivían dentro y
// leían de él el reloj y los dos umbrales de alertas; ahora les llegan por
// parámetro y son puras. Es para el Control de Barcelona: con sus datos llama
// a estas mismas, y la regla de «No llegará» y «No terminará la jornada» vive
// en un solo sitio. Madrid las llama igual que antes y da lo mismo.

/**
 * ¿VA A TERMINAR SU JORNADA? La cuenta que decide si hay que llamar AHORA y no
 * mañana: lo que lleva hecho más lo que le queda de turno. Si eso no llega a
 * las 8 h, ya no llega — siga conectado o no—, y es el momento de preguntar
 * qué ha pasado: si estuvo dos horas en el taller, eso se justifica con una J
 * y la culpa es nuestra, no suya.
 */
function proyectar(act, vent, just, ahoraMs = Date.now()) {
  if (!vent || !vent.empezada) return null;
  const hechas = Math.round(((act && act.minutos) || 0) / 6) / 10;
  // Lo que queda es hasta el final ESTÁNDAR de su turno (17:00 o 05:00), no
  // hasta que cierra la ventana que mide (24:00 o 12:00): las horas de antes
  // y de después cuentan, pero el turno acaba a su hora.
  const fin = vent.finTurno || vent.finPlan;
  const finVentana = fin ? new Date(fin).getTime() : null;
  const restantes = finVentana
    ? Math.max(0, Math.round(((finVentana - ahoraMs) / 3600000) * 10) / 10)
    : 0;

  // LAS HORAS JUSTIFICADAS CUENTAN, Y HASTA AHORA NO CONTABAN NINGUNA.
  //
  // Este era el fallo gordo: la proyección sumaba BOLT + lo que queda de turno
  // y nada más, así que a alguien con tres horas de taller justificadas se le
  // seguía diciendo "no terminará la jornada" y se le volvía a llamar para
  // preguntarle lo que ya había contestado. No era el visto bueno lo que lo
  // frenaba: la J no entraba en la cuenta ni aprobada.
  //
  // Y no todas valen igual. Una APROBADA es una hora; una PENDIENTE es una
  // hora PRESUNTA —vale para no volver a llamar, pero si la rechazan el
  // agujero vuelve—, y por eso van separadas hasta arriba: la pantalla las
  // pinta en azul para que nadie las dé por buenas antes de tiempo.
  const j = just || {};
  const justificadas = j.estado === 'aprobada' ? (Number(j.horas) || 0) : 0;
  const presuntas = j.estado === 'pendiente' ? (Number(j.horas) || 0) : 0;
  const rechazadas = (j.rechazadas || []).length;

  const maximo = Math.round((hechas + restantes + justificadas + presuntas) * 10) / 10;
  const conFirmes = Math.round((hechas + restantes + justificadas) * 10) / 10;
  const faltan = Math.round(Math.max(0, JORNADA_H - maximo) * 10) / 10;
  return {
    hechas, restantes, justificadas, presuntas, rechazadas,
    maximo, objetivo: JORNADA_H,
    alcanza: maximo >= JORNADA_H,
    // Llega, PERO solo contando lo que aún no ha aprobado nadie. Si se rechaza
    // vuelve a faltarle, así que no es lo mismo que llegar de verdad.
    soloPresunto: maximo >= JORNADA_H && conFirmes < JORNADA_H,
    faltan,
    // El turno ya cerró: no es una previsión, es lo que pasó.
    cerrado: restantes <= 0,
  };
}

/**
 * LOS AVISOS DE UNA PERSONA. Sustituyen a las alertas de Flota Viva, que se
 * apagan: aquellas eran del COCHE (se desconectó la baliza, rueda en descanso)
 * y estas son de la PERSONA y de su jornada, que es lo que se llama por
 * teléfono. Cada uno trae ya su texto y su tono: la pantalla solo pinta.
 */
function avisosDe({ proy, rech, rechFranja, salida, just, kmFuera, noSale, espera },
  { umbralKmFranja = null, umbralSinRespuesta = null, umbralEsperaMin = ESPERA_LARGA_MIN } = {}) {
  const out = [];

  // MÁS DE MEDIA HORA EN ESPERA (Camilo, 21/12/2026, en Madrid y en
  // Barcelona). Está conectado y disponible, pero no le entra un viaje: o está
  // en una zona sin demanda, o le pasa algo a la app, o está parado sin
  // trabajar. Es de AHORA: `espera` = { desde, minutos } de la espera SEGUIDA
  // que lleva en este momento (quien la calcula es el que sabe el ahora), y en
  // cuanto entra un viaje, desaparece. `desde` viaja con el aviso para que la
  // pantalla sepa que una respuesta de antes de esta espera no vale para ella.
  if (espera && umbralEsperaMin && espera.minutos >= umbralEsperaMin && espera.minutos <= ESPERA_MAX_MIN) {
    const dura = duracionTexto(espera.minutos);
    out.push({
      codigo: 'espera_larga', tono: 'error',
      etq: 'En espera · ' + dura,
      detalle: 'Lleva ' + dura + ' seguidos en espera, sin viaje (desde las ' + horaMadrid(espera.desde) + '). ' +
        'Llámalo: puede estar en una zona sin demanda, tener la app mal o estar parado.',
      desde: espera.desde,
    });
  }

  // RUEDA CON LA APP APAGADA (o en descanso) DENTRO DE LA FRANJA. Es la
  // llamada más concreta que hay: "¿por qué has hecho 24 km fuera de BOLT
  // desde las ocho?". La respuesta —taller, un recado de tráfico, la oficina
  // de RRHH— se apunta en la llamada y ESO es la justificación de esos km.
  if (kmFuera && umbralKmFranja && kmFuera.km >= umbralKmFranja) {
    const desde = String(kmFuera.franja.ini).padStart(2, '0') + ':00';
    out.push({
      codigo: 'km_parado', tono: 'error',
      etq: String(kmFuera.km).replace('.', ',') + ' km fuera de la app',
      detalle: 'Desde las ' + desde + ' ha rodado ' + String(kmFuera.km).replace('.', ',') +
        ' km en descanso o desconectado' +
        (kmFuera.matriculas.length ? ' (' + kmFuera.matriculas.join(', ') + ')' : '') +
        '. Llámalo y apunta por qué: taller, un recado de tráfico, RRHH…',
    });
  }

  // UNA J RECHAZADA ES UNA LLAMADA NUEVA. Alguien miró el caso y dijo que no,
  // así que las horas que se daban por tapadas vuelven a faltar y hay que
  // volver a hablar con el conductor — con el motivo del rechazo delante,
  // que es lo que hay que contarle.
  ((just || {}).rechazadas || []).forEach(r => {
    out.push({
      codigo: 'j_rechazada', tono: 'error',
      etq: 'Justificación rechazada' + (r.horas ? ' · ' + String(r.horas).replace('.', ',') + ' h' : ''),
      detalle: (r.motivo ? '«' + r.motivo + '»' : 'Sin motivo apuntado')
        + (r.porQuien ? ' · la rechazó ' + r.porQuien : '')
        + '. Esas horas ya no cuentan: vuelve a llamarlo.',
    });
  });

  // Llega, pero solo porque se le cuenta una J que nadie ha aprobado todavía.
  // No es una alerta —no hay nada que llamar— pero tampoco es "todo bien".
  if (proy && proy.soloPresunto && salida !== 'pendiente') {
    out.push({
      codigo: 'j_presunta', tono: 'presunto',
      etq: 'Llega con ' + String(proy.presuntas).replace('.', ',') + ' h presuntas',
      detalle: 'Su justificante está PENDIENTE de aprobar. Si lo rechazan, le faltarán '
        + String(Math.round(Math.max(0, JORNADA_H - (proy.maximo - proy.presuntas)) * 10) / 10).replace('.', ',') + ' h.',
    });
  }

  // CON «NO SALDRÁ» NO HAY ALERTA DE HORAS. Camilo, 01/10/2026: «eso le
  // quitará también la alerta de "No llegará", ya que resolvimos el por qué no
  // va a salir». No llegar es justo lo que ya se sabe y está explicado; lo
  // demás (rechazos, km fuera de la app) sigue saliendo si pasa.
  if (proy && !proy.alcanza && salida !== 'pendiente' && !noSale) {
    const faltan = String(proy.faltan).replace('.', ',');
    if (proy.cerrado) {
      out.push({ codigo: 'no_llego', tono: 'error', etq: 'No llegó · faltan ' + faltan + ' h',
        detalle: 'Terminó su turno con ' + String(proy.hechas).replace('.', ',') + ' h de las ' + proy.objetivo + '.' });
    } else if (salida === 'no_salio') {
      out.push({ codigo: 'no_llegara', tono: 'error', etq: 'No llegará · faltan ' + faltan + ' h',
        detalle: 'Aunque saliera ahora mismo solo le da tiempo a ' + String(proy.maximo).replace('.', ',') + ' h. Llámalo.' });
    } else if (salida === 'conectado' || salida === 'descanso') {
      // `variante`: el mismo código que «No llegará» (el call center y el
      // histórico lo agrupan así), pero la pantalla tiene que poder filtrar
      // SOLO este caso: conectado y no le da el tiempo (06/10/2026).
      out.push({ codigo: 'no_llegara', variante: 'no_terminara', tono: 'error', etq: 'No terminará la jornada',
        detalle: 'Lleva ' + String(proy.hechas).replace('.', ',') + ' h y le quedan ' + String(proy.restantes).replace('.', ',') +
          ': aunque siga hasta el final se queda en ' + String(proy.maximo).replace('.', ',') + ' h. Llámalo y averigua qué pasó.' });
    } else {
      // Se desconectó antes de tiempo: es el caso que más se escapa. Y es UN
      // «NO TERMINARÁ LA JORNADA» MÁS (06/10/2026, Camilo, con Abdeslam: 0,1 h
      // a las 14:14 y salía «Se fue con 0,1 h», fuera del filtro): la cuenta ya
      // suma lo que le queda hasta el final de SU turno (17:00 de día, 05:00 de
      // noche), así que ni volviendo ahora llega a las 8 h. El código se queda
      // —el call center y el histórico lo separan así—; cambia lo que se lee.
      out.push({ codigo: 'se_fue_pronto', variante: 'no_terminara', tono: 'error', etq: 'No terminará la jornada',
        detalle: 'Se fue con ' + String(proy.hechas).replace('.', ',') + ' h y le quedan ' +
          String(proy.restantes).replace('.', ',') + ' h de turno: aunque vuelva ahora se queda en ' +
          String(proy.maximo).replace('.', ',') + ' h. Llámalo y averigua qué pasó.' });
    }
  }
  // LOS DOS RECHAZOS NO SON LA MISMA FALTA, y hasta ahora iban en un chip
  // común ("14 rechazos") que los sumaba. Se separan porque se miden distinto
  // y se llaman distinto:
  //
  //   RECHAZAR A DEDO no está permitido NUNCA —ni antes de ver el viaje ni
  //   después—, así que basta UNO y cuenta en toda la jornada, a la hora que
  //   sea.
  //
  //   NO RESPONDER aguanta hasta cinco y SOLO dentro de la franja: fuera está
  //   el cambio de turno, y ahí que se escape alguna oferta es lo normal. Se
  //   le pide ir conectado en espera, pero el reproche es en su franja.
  if (rech && rech.rechazados >= 1) {
    out.push({
      codigo: 'rechazo_directo', tono: 'error',
      etq: rech.rechazados + (rech.rechazados === 1 ? ' viaje rechazado' : ' viajes rechazados'),
      detalle: 'Los rechazó ÉL, con el dedo. No se puede rechazar un viaje, ni antes de verlo ni '
        + 'después de verlo. Llámalo y apunta qué dice.',
    });
  }
  if (rechFranja && rechFranja.sinResponder >= umbralSinRespuesta) {
    const desde = String(rechFranja.franja.ini).padStart(2, '0') + ':00';
    out.push({
      codigo: 'sin_respuesta', tono: 'error',
      etq: rechFranja.sinResponder + ' sin contestar',
      detalle: 'Desde las ' + desde + ' ha dejado pasar ' + rechFranja.sinResponder +
        ' ofertas sin contestar. Puede ser cobertura o el móvil: llámalo y mira si necesita algo.',
    });
  }
  // El resumen de lo demás (canceladas tras aceptar, tasa baja) sigue a la
  // vista pero en ámbar: es para mirar, no para llamar.
  if (rech && rech.ofertas > 0 && rech.tasa != null && rech.tasa < TASA_ROJA && !rech.rechazados) {
    out.push({
      codigo: 'aceptacion_baja', tono: 'aviso',
      etq: rech.tasa + ' % de aceptación',
      detalle: 'Aceptó ' + rech.aceptados + ' de ' + rech.ofertas + ' ofertas de su jornada · ' +
        rech.sinResponder + ' sin responder' +
        (rech.cancelados ? ' · ' + rech.cancelados + ' soltadas tras aceptar' : ''),
    });
  }
  return out;
}

/**
 * El cockpit entero.
 *
 * Una fila por coche que importe AHORA: los que estaban planificados hoy, los que
 * están conectados aunque no tocara, y los que tienen una alerta abierta. Cada
 * fila trae su plan, su realidad y sus alertas ya cruzados.
 */
async function enDirecto({ dia } = {}) {
  const hoy = (dia && String(dia).slice(0, 10)) || diaOperativoHoy();
  const ayer = ayerDe(hoy);
  const idx = idxDiaSemana(hoy);

  // Las tablas fv_* tienen que existir antes de consultarlas. Es idempotente y
  // se cachea: solo hace algo la primera vez tras arrancar.
  await require('../../services/flotaViva/db').preparar().catch(() => {});

  // Cada fuente a su pool. Si Flota Viva se cae, el plan se ve igual (y al revés).
  const plani = require('../Planificacion/tablero.service');   // la PUERTA de Planificación   // base principal (Cuadrante)
  const rutas = require('../../services/flotaViva/rutas');
  const repoRech = require('../../services/repo/rechazos');
  // TODO LO QUE NO DEPENDE DE NADIE VA EN LA MISMA TANDA.
  //
  // Antes esto eran dos bloques: esta tanda, y luego media docena de `await`
  // sueltos uno detrás de otro —rendimiento, rechazos, justificantes, la
  // configuración de alertas y los km sin dueño—. Ninguno necesitaba el
  // resultado del anterior, así que la pantalla esperaba en fila por gusto.
  //
  // Medido el 21/09/2026: la cola sumaba 2,7 s y 2,3 de ellos eran UNA consulta
  // (`kmSinDuenio`) que ahora corre a la vez que las demás y deja de contar.
  // Lo único que sigue después es lo que necesita la franja, porque para saber
  // cuál es hay que haber leído antes la configuración.
  const [tab, est, incHoy, incAyer, kmHoy, contac, actividades, tramosNN,
         rend, rechazos, rechazosNoche, rechazosDia, justificantes, cfgAlertas, sinDuenioTodos, marcasDia,
         fotoAhora] = await Promise.all([
    plani.tablero({ dia: hoy }).catch(e => { console.error('❌ [EN DIRECTO] Cuadrante:', e.message); return null; }),
    panel.estado().catch(e => { console.error('❌ [EN DIRECTO] Flota viva:', e.message); return null; }),
    // Las incidencias abiertas de hoy y de ayer: la franja de noche empieza hoy y
    // termina de madrugada con el día operativo de ayer, así que a las 02:00 lo
    // que sigue vivo es "de ayer". Se juntan las dos y se quitan duplicados.
    panel.incidencias({ dia: hoy }).catch(() => []),
    panel.incidencias({ dia: ayer }).catch(() => []),
    // Los km de hoy salen del NÚCLEO (fv_ruta, route/list), no del `mileage`
    // estancado. Si aún no se ha ingerido, sale vacío y el coche muestra 0.
    rutas.kmPorCoche(hoy).catch(() => new Map()),
    // EL TELÉFONO, del padrón. Tiene que salir SIEMPRE al lado del nombre: la pantalla
    // existe para llamar. Y no puede venir del trazo vivo, porque justo al que hay que
    // llamar —el que no ha salido— no le queda ni un tramo del que sacarlo.
    plani.contactos().catch(() => new Map()),
    // LA ACTIVIDAD DE CADA PERSONA, EN LA VENTANA DE SU TURNO. LAS CUATRO
    // VENTANAS, EN UNA SOLA PASADA DE KM.
    //
    // Una consulta por turno, no una sola del día operativo: el de noche que
    // terminó a las 03:51 y dejó el coche rodando hasta las 07:50 aparecía como
    // que había salido de DÍA, porque sus sobras cruzaban el corte de las 05:00.
    // La noche se mide desde MEDIODÍA (TURNOS.nocheControl): lo que hace un
    // conductor de noche a las 06:00 es la cola de su turno de ayer, y lo que
    // empieza a las 13:00 ya es de hoy. La jornada entera (05→05) es la del
    // resumen («personas que salieron»).
    //
    // Las cuatro se piden juntas porque los KILÓMETROS se leen una sola vez:
    // eran 20,9 s de los 31,7 s de SQL de esta pantalla, y lo caro no era
    // agrupar cuatro veces sino barrer `fv_odometro` cuatro veces. → rutas.js
    //
    // DESDE EL 06/10/2026 (Camilo): el DÍA cuenta de 00:00 a 24:00 —hay gente
    // de día que entra antes de las 05:00 y esas horas no salían— y la NOCHE de
    // 12:00 a 12:00 del día siguiente. Quien dobla, de 00:00 a 12:00 del
    // siguiente. La jornada (05→05) sigue para el resumen. Los NN ya no se
    // parten por el reloj: van por su hora de inicio (más abajo).
    rutas.actividadDeVariosTurnos(hoy, ['diaControl', 'nocheControl', 'operativo', 'todoturnoControl'])
      .catch(e => { console.error('❌ [EN DIRECTO] actividad:', e.message); return new Map(); }),
    // LOS TRAMOS DE TRABAJO, para repartir a los NN por su hora de inicio
    // (repartoTurnos.js, la misma regla que Visibilidad). Desde el mediodía de
    // la víspera, para saber si lo que hacen de madrugada es la cola de una
    // sesión que empezó la tarde anterior.
    reparto.intervalosEfectivos(reparto.instante(ayer, reparto.INICIO.noche),
      Math.min(Date.now(), reparto.instante(reparto.sumarDias(hoy, 1), reparto.INICIO.noche)))
      .catch(e => { console.error('⚠️  [EN DIRECTO] tramos de los NN:', e.message); return []; }),

    // ── Lo que antes iba en fila, detrás ──────────────────────────────────
    // El promedio de horas del mes y su letra, para que quien llama sepa a
    // quién tiene al otro lado. Sale del mismo sitio que en el planificador.
    require('../../services/repo/rendimiento').leer().catch(() => new Map()),
    // LOS RECHAZOS, EN LA VENTANA DE SU TURNO. Dos lecturas, no una:
    //   05:00→05:00  para el día, los TodoTurno y los NN de día.
    //   12:00→12:00  para la NOCHE, por la misma razón que la actividad: a un
    //                conductor de noche los viajes que dejó pasar a las 06:00
    //                son de su turno de AYER, y con la jornada 05→05 se le
    //                pintaban hoy. Le salía el aviso a las dos de la tarde por
    //                algo que hizo antes de irse a dormir.
    repoRech.porConductor(hoy).catch(e => {
      console.error('⚠️  [EN DIRECTO] rechazos:', e.message); return new Map();
    }),
    repoRech.porConductor(hoy, { hora: 12 }).catch(() => new Map()),
    //   00:00→24:00  para el DÍA, desde el 06/10/2026: es la ventana de su turno.
    //                La de 05→05 se queda para la aceptación de la jornada.
    repoRech.porConductor(hoy, { hora: 0 }).catch(() => new Map()),
    // Los justificantes de la jornada CON SU ESTADO. Los necesita la
    // proyección: sin ellos volvería a decirle "no terminará la jornada" a
    // quien tiene tres horas de taller justificadas.
    require('../../services/repo/llamadas').justificadosHoy(hoy).catch(e => {
      console.error('⚠️  [EN DIRECTO] justificantes:', e.message); return {};
    }),
    require('./alertas.repo').leerConfig().catch(() => null),
    // COCHES QUE RUEDAN SIN QUE NADIE ESTÉ CONECTADO. Era la consulta más lenta
    // de la cola —2,3 s ella sola— y no dependía de nada.
    rutas.kmSinDuenio(hoy, 'operativo')
      .catch(e => { console.error('⚠️  [EN DIRECTO] km sin dueño:', e.message); return []; }),
    // «NO SALDRÁ» Y «TRAZA POR SLACK» de la jornada (db/170). El «No saldrá»
    // decide avisos —quien ya tiene su porqué apuntado no tiene «No llegará»—,
    // así que tiene que estar antes de armarlos, no pegarse después.
    require('./marcas.repo').delDia(hoy).catch(e => {
      console.error('⚠️  [EN DIRECTO] marcas:', e.message); return { noSale: new Map(), slack: new Map() };
    }),
    // LA FOTO DEL AHORA (la misma que pide la pantalla cada 10 s): sabe desde
    // cuándo está cada uno en lo que está, y con ella sale la espera larga. Solo
    // en la jornada en curso: un día cerrado no tiene ahora. Va guardada unos
    // segundos y la actividad de arriba ya la ha pedido: no repite la lectura.
    hoy === diaOperativoHoy()
      ? require('../../services/flotaViva/ahora').foto().catch(e => {
        console.error('⚠️  [EN DIRECTO] foto del ahora:', e.message); return null;
      })
      : null,
  ]);
  const noSaleDe = cid => (cid ? marcasDia.noSale.get(String(cid)) || null : null);
  const slackDe = cid => (cid ? marcasDia.slack.get(String(cid)) || null : null);

  /**
   * LA ESPERA SEGUIDA QUE LLEVA AHORA una actividad (la de una persona, con la
   * cuenta conectada en `uuid`): { desde, minutos }, o null si no está en
   * espera. La actividad y la foto tienen que decir las dos «espera»: si no
   * coinciden, una de las dos va por detrás y no se avisa.
   */
  const esperaDe = a => {
    if (!fotoAhora || !a || !a.conectadoAhora || a.situacionAhora !== 'espera') return null;
    const x = fotoAhora.porConductor.get(a.uuid);
    if (!x || x.situacion !== 'espera' || !x.desde) return null;
    const desde = new Date(x.desde).getTime();
    if (!Number.isFinite(desde)) return null;
    return { desde: new Date(desde).toISOString(), minutos: Math.max(0, Math.floor((Date.now() - desde) / 60000)) };
  };

  // Con los mismos nombres de siempre, para que nada de abajo se entere.
  const actDia = actividades.get('diaControl') || null;
  const actNoche = actividades.get('nocheControl') || null;
  const actOper = actividades.get('operativo') || null;
  const actTodo = actividades.get('todoturnoControl') || null;

  // ── CUÁNDO SE PUEDE RECLAMAR CADA TURNO, Y CUÁNDO ACABA ────────────────────
  // MEDIR NO ES RECLAMAR NI ACABAR. Las ventanas se abren antes (el día a las
  // 00:00, la noche a mediodía) y cierran después (24:00 y 12:00) para que las
  // horas de quien entra antes o remata tarde CUENTEN. Pero las horas del
  // turno siguen siendo las estándar, 05:00→17:00 y 17:00→05:00:
  //   · `reclamable`: desde su hora de entrar se llama al que no está. Antes
  //     de eso solo se dice algo de quien ya está rodando.
  //   · `finTurno`: hasta dónde llega la proyección de «No terminará la
  //     jornada» y «En riesgo». Camilo, 06/10/2026: «esa sí es un estándar».
  // En un día pasado todo terminó, así que todo es reclamable.
  const manana = reparto.sumarDias(hoy, 1);
  const HORARIO = {
    dia:       { entra: reparto.instante(hoy, reparto.ENTRA.dia),   acaba: reparto.instante(hoy, reparto.ENTRA.noche) },
    noche:     { entra: reparto.instante(hoy, reparto.ENTRA.noche), acaba: reparto.instante(manana, reparto.ENTRA.dia) },
    todoturno: { entra: reparto.instante(hoy, reparto.ENTRA.dia),   acaba: reparto.instante(manana, reparto.ENTRA.dia) },
  };
  const marcarHorario = (vent, h) => {
    if (!vent) return vent;
    vent.reclamaAt = h.entra;
    vent.finTurno = new Date(h.acaba);
    vent.reclamable = !!vent.terminada || Date.now() >= h.entra;
    return vent;
  };
  marcarHorario(actDia, HORARIO.dia);
  marcarHorario(actNoche, HORARIO.noche);
  marcarHorario(actOper, HORARIO.todoturno);   // 05→05: su inicio YA es su hora
  marcarHorario(actTodo, HORARIO.todoturno);

  // ── Realidad viva: matrícula normalizada → su fila de fv_ahora ──────────────
  const vivos = new Map();
  if (est) {
    [].concat(est.conectados || [], est.recienCaidos || [], est.parados || [])
      .forEach(v => { if (v.matricula) vivos.set(normMat(v.matricula), v); });
  }

  // ── Alertas abiertas, por COCHE y por PERSONA ────────────────────────────────
  const porInc = new Map();
  const porIncCond = new Map();     // uuid de BOLT → [incidencias que provocó]
  const vistas = new Set();
  [].concat(incAyer || [], incHoy || []).forEach(i => {
    if (vistas.has(i.id)) return;      // hoy pisa a ayer si por lo que sea saliera en las dos
    vistas.add(i.id);
    const k = normMat(i.matricula);
    if (!porInc.has(k)) porInc.set(k, []);
    porInc.get(k).push(i);
    // Y por quien lo provocó. La incidencia guarda el conductor_uuid del que iba
    // al volante, así que el aviso viaja CON LA PERSONA: si hoy se han cambiado el
    // coche —pasa a diario— el aviso sigue siendo suyo y no se queda colgado en la
    // plaza del cuadrante, donde lo veía quien no tuvo nada que ver.
    if (i.conductorUuid) {
      if (!porIncCond.has(i.conductorUuid)) porIncCond.set(i.conductorUuid, []);
      porIncCond.get(i.conductorUuid).push(i);
    }
  });

  // ── El plan: una fila por coche del Cuadrante ───────────────────────────────
  const filas = [];
  const usadas = new Set();
  const coches = (tab && tab.coches) || [];

  // El cuadrante se etiqueta como en el planificador: por su POSICIÓN VIVA (1..N,
  // sin huecos), no por el nombre congelado en la BD (`v_plaza.cuadrante`), que se
  // desincroniza al borrar cuadrantes ("CUADRANTE 12" cuando ya es el 11). Se mapea
  // por cuadranteId contra `tab.cuadrantes` (la misma fuente que numera el plan).
  const etiquetaCuad = new Map();
  ((tab && tab.cuadrantes) || []).forEach(cu =>
    etiquetaCuad.set(String(cu.id), cu.nombre + (cu.zona ? ' · ' + cu.zona : '')));
  const cuadDe = c => etiquetaCuad.get(String(c.cuadranteId)) || c.cuadrante || '';

  coches.forEach(c => {
    const k = normMat(c.matricula);
    usadas.add(k);
    const plan = {
      dia: nombreCelda(c.semana && c.semana[idx * 2]),
      noche: nombreCelda(c.semana && c.semana[idx * 2 + 1]),
    };
    // Un coche sin correturnos el día que libra su fijo (db/203): ese turno no
    // sale y es lo planificado, no una plaza vacía.
    const libra = {
      dia: !!(c.semana && c.semana[idx * 2] && c.semana[idx * 2].libra),
      noche: !!(c.semana && c.semana[idx * 2 + 1] && c.semana[idx * 2 + 1].libra),
    };
    const vivo = vivos.get(k) || null;
    const incidencias = porInc.get(k) || [];
    const kmc = kmHoy.get(k) || {};
    filas.push({
      matricula: c.matricula, matriculaNorm: k,
      zona: c.zona || '', cuadrante: cuadDe(c),
      estadoVeh: c.estadoVeh || '', operativo: c.operativo !== false,
      plan, libra, sinCT: !!c.sinCT, vivo, incidencias,
      km: kmc.km || 0, viajes: kmc.viajes || 0,
      enPlan: true,
      estado: calcEstado({ plan, vivo, nIncidencias: incidencias.length, operativo: c.operativo !== false }),
    });
  });

  // ── Los que ruedan (o avisan) sin estar en el plan de hoy ───────────────────
  // Un coche conectado que hoy no tocaba, o con una alerta y sin plaza en el
  // Cuadrante. Tráfico tiene que verlos igual: son justo los que se escapan.
  const extra = new Set();
  vivos.forEach((v, k) => { if (!usadas.has(k) && v.conectado) extra.add(k); });
  porInc.forEach((_, k) => { if (!usadas.has(k)) extra.add(k); });
  extra.forEach(k => {
    const vivo = vivos.get(k) || null;
    const incidencias = porInc.get(k) || [];
    const kmc = kmHoy.get(k) || {};
    const plan = { dia: '', noche: '' };
    filas.push({
      matricula: (vivo && vivo.matricula) || (incidencias[0] && incidencias[0].matricula) || k,
      matriculaNorm: k,
      zona: '', cuadrante: '', estadoVeh: '', operativo: true,
      plan, vivo, incidencias,
      km: kmc.km || 0, viajes: kmc.viajes || 0,
      enPlan: false,
      estado: calcEstado({ plan, vivo, nIncidencias: incidencias.length, operativo: true }),
    });
  });

  // Orden: primero lo que pide acción (alertas), luego descanso rodando, luego el
  // resto; dentro de cada grupo, por matrícula.
  const peso = { alerta: 0, descanso_rodando: 1, sin_conexion: 2, descanso: 3, trabajando: 4, desconectado: 5, fuera: 6, idle: 7 };
  filas.sort((a, b) =>
    (peso[a.estado.codigo] ?? 9) - (peso[b.estado.codigo] ?? 9) ||
    a.matricula.localeCompare(b.matricula));

  // ── EL ENLACE PLAN ↔ TRAZO: por IDENTIFICADOR, no por nombre ────────────────
  // conductor_externo.externo_id ES el uuid del conductor en BOLT, el mismo que
  // guarda fv_tramo.conductor_uuid. Cruzar por ahí es exacto y no se rompe porque
  // el nombre de la plantilla y el de BOLT difieran ("Tukieth" vs "Yulieth"). El
  // nombre normalizado se deja de red, por si alguna cuenta vieja no trae el id.
  // Una persona puede tener VARIAS cuentas de BOLT (recontrataciones, altas
  // duplicadas): se guardan todas, la activa primero. Antes se quedaba con una
  // sola —la última del SELECT— y a 11 personas les tocaba justo la que no tenía
  // actividad: el cockpit decía "No ha salido" a quien estaba rodando con la otra.
  //
  // Y LAS PRESTADAS. Si a alguien le suspendieron su cuenta y hoy sale con la de
  // otro, ese trazo es SUYO: sin esto, el cockpit diría "no ha salido" de quien
  // está rodando, que es justo lo que llevó a hacer las cuentas fantasma.
  // Solo las vigentes HOY: el cockpit mira el día de hoy, no el histórico.
  const uuidsDeId = new Map();         // conductor_id (plan) → [uuid de BOLT, …]
  const idDeUuid = new Map();          // uuid de BOLT        → conductor_id (plan)
  const fantasmaDeId = new Map();      // conductor_id        → nombre de la cuenta prestada
  try {
    const rid = await require('../../services/db').consulta(
      // El orden importa: primero las SUYAS (y de esas, la activa), y después la
      // prestada. Así `fundirActividad` sigue viendo su cuenta de siempre como
      // la principal y la prestada como una más.
      `SELECT conductor_id, externo_id, NULL::text AS prestada, 0 AS propia,
              (estado_externo = 'active') AS activa, visto_at
         FROM conductor_externo
        WHERE sistema = 'bolt' AND conductor_id IS NOT NULL AND externo_id IS NOT NULL
       UNION ALL
       SELECT f.conductor_id, ce.externo_id,
              COALESCE(ce.externo_nombre, '(sin nombre en BOLT)'), 1,
              TRUE, ce.visto_at
         FROM cuenta_fantasma f
         JOIN conductor_externo ce ON ce.id = f.cuenta_id
        WHERE f.anulado_at IS NULL
          AND f.desde <= CURRENT_DATE
          AND (f.hasta IS NULL OR f.hasta >= CURRENT_DATE)
          AND ce.externo_id IS NOT NULL
        ORDER BY 1, 4, 5 DESC, 6 DESC NULLS LAST`);
    rid.rows.forEach(x => {
      const cid = Number(x.conductor_id);
      if (!uuidsDeId.has(cid)) uuidsDeId.set(cid, []);
      uuidsDeId.get(cid).push(String(x.externo_id));
      idDeUuid.set(String(x.externo_id), cid);
      if (x.prestada) fantasmaDeId.set(cid, String(x.prestada));
    });
  } catch (e) { console.error('⚠️  [EN DIRECTO] mapa BOLT→conductor:', e.message); }

  /** Una sola actividad a partir de las de varias cuentas de la misma persona. */
  function fundirActividad(lista) {
    if (lista.length === 1) return lista[0];
    const f = { ...lista[0], matriculas: [...(lista[0].matriculas || [])] };
    for (const a of lista.slice(1)) {
      f.minutos += a.minutos || 0;
      f.minDescanso += a.minDescanso || 0;
      f.minDesconectado += a.minDesconectado || 0;
      f.km = Math.round((f.km + (a.km || 0)) * 10) / 10;
      f.kmFuera = Math.round((f.kmFuera + (a.kmFuera || 0)) * 10) / 10;
      // Dos cuentas de la misma persona pueden ir con varas distintas: si una da
      // odómetro y la otra no, la fila es mixta y hay que decirlo.
      f.fuenteKm = f.fuenteKm === a.fuenteKm ? f.fuenteKm
        : (f.fuenteKm && a.fuenteKm ? 'mixta' : (f.fuenteKm || a.fuenteKm));
      if (a.primera && (!f.primera || a.primera < f.primera)) f.primera = a.primera;
      if (a.ultima && (!f.ultima || a.ultima > f.ultima)) f.ultima = a.ultima;
      // La cuenta que está conectada AHORA es la que manda (y la que se traza).
      if (a.conectadoAhora) { f.conectadoAhora = true; f.situacionAhora = a.situacionAhora; f.uuid = a.uuid; }
      (a.matriculas || []).forEach(m => { if (!f.matriculas.includes(m)) f.matriculas.push(m); });
      if (!f.nombre) f.nombre = a.nombre;
      if (!f.telefono) f.telefono = a.telefono;
    }
    f.matricula = f.matriculas[0] || null;
    return f;
  }

  /** La actividad de una persona del plan dentro de una ventana ya calculada. */
  function actividadDe(vent, conductorId, nombre) {
    if (!vent) return null;
    const con = (uuidsDeId.get(Number(conductorId)) || [])
      .filter(u => vent.porUuid.has(u)).map(u => vent.porUuid.get(u));
    if (con.length) return fundirActividad(con);
    const clave = normNombre(nombre);
    if (!clave) return null;
    for (const a of vent.porUuid.values()) if (normNombre(a.nombre) === clave) return a;
    return null;
  }

  /** La actividad, con los nombres que espera la pantalla. */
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

  // ── SALIERON FUERA DEL PLAN (NN) ────────────────────────────────────────────
  // TODO el que ha salido hoy —o rueda ahora— sin estar PINTADO en las pestañas
  // del plan (las celdas del cuadrante de hoy). Sin importar qué: de vacaciones,
  // de baja, en el banquillo o ni siquiera en la plataforma — si BOLT lo vio
  // rodar, aquí sale con su nombre de BOLT y su porqué. Antes se excluía a toda
  // la PLANTILLA (tab.conductores) y el de vacaciones que sí trabajó no salía
  // en NINGUNA pestaña: invisible. Se mira la jornada operativa entera (05→05)
  // porque un NN no tiene turno que mirar.
  // SOLO las celdas de HOY, más la NOCHE DE AYER (remata pasadas las 05:00 y
  // caería en NN sin ser nadie fuera del plan). Antes se recorría la semana
  // entera, y quien libraba hoy pero estaba pintado otro día —y salía a hacer
  // un doble— no aparecía en Día, ni en Noche, ni en NN: invisible.
  //
  // Van APARTE (04/11/2026): la noche de ayer solo cubre lo que empezó antes de
  // las 12:00 de hoy. El porqué, en `cubiertoPorElPlan`.
  const plan = { hoy: planVacio(), nocheAyer: planVacio() };
  const apunta = (p, cell) => {
    const n = Number(cell.id);
    if (n) p.ids.add(n);
    // En una celda con conflicto (dos personas en el mismo coche, turno y día)
    // tablero() solo guarda el NOMBRE de los demás: que no caigan en NN.
    [cell.nombre, ...(cell.otros || [])].forEach(x => { const k = normNombre(x); if (k) p.nombres.add(k); });
  };
  ((tab && tab.coches) || []).forEach(co => {
    const s = co.semana || [];
    [s[idx * 2], s[idx * 2 + 1]].filter(Boolean).forEach(cell => apunta(plan.hoy, cell));
    // idx 0 = lunes: la noche de ayer es de la semana anterior, que el tablero de
    // hoy no trae. Se acepta ese ruido una madrugada a la semana.
    if (idx > 0 && s[(idx - 1) * 2 + 1]) apunta(plan.nocheAyer, s[(idx - 1) * 2 + 1]);
  });

  const fundirRechazos = repoRech.fundir;
  /** El mapa de rechazos que le toca a una fila según su turno: la ventana de
   *  su turno (día 00→24, noche 12→12); quien dobla, la jornada 05→05. */
  const rechazosDe = turno => (turno === 'noche' ? rechazosNoche : turno === 'dia' ? rechazosDia : rechazos);
  // ── LOS KM FUERA DE LA APP, PERO SOLO LOS DE LA FRANJA DE VIGILANCIA ────────
  // La columna "Km fuera" cuenta la JORNADA entera (05→05) y eso incluye el
  // relevo, donde rodar fuera de BOLT es normal: ir a por el coche, la entrega,
  // volver a la base. Medido el 11/09: Irma llevaba 39,3 km fuera en la jornada
  // y 30,6 eran del relevo — no había nada que preguntarle. Por eso la alerta
  // mira SOLO desde que abre la franja (08:00 o 20:00): ahí rodar con la app
  // apagada o en descanso sí hay que explicarlo.
  //
  // Cambia el número por completo: con la jornada entera pasaban de 20 km 22
  // personas; con la franja, 6. Y esas 6 son llamadas de verdad.
  const franjaAhora = cfgAlertas
    ? require('./alertas.repo').franjaDe(cfgAlertas, new Date()) : null;
  // Solo tiene sentido en la jornada EN CURSO: mirando un día pasado no hay
  // "franja de ahora" que vigilar.
  const franjaViva = franjaAhora && franjaAhora.dia === hoy ? franjaAhora : null;
  const offFranja = franjaViva && franjaViva.fin > franjaViva.ini ? 0 : 1;
  // LA SEGUNDA TANDA, y la única que tiene que esperar: las dos miran la franja,
  // y para saber cuál es hay que haber leído antes la configuración. Entre ellas
  // no se deben nada, así que van juntas.
  const [kmFranja, rechFranjaMapa] = franjaViva
    ? await Promise.all([
        rutas.kmFueraEnVentana(hoy, String(franjaViva.ini), offFranja, String(franjaViva.fin))
          .catch(e => { console.error('⚠️  [EN DIRECTO] km de la franja:', e.message); return new Map(); }),
        repoRech.porVentana(hoy, String(franjaViva.ini), offFranja, String(franjaViva.fin))
          .catch(e => { console.error('⚠️  [EN DIRECTO] rechazos de la franja:', e.message); return new Map(); }),
      ])
    : [new Map(), new Map()];
  const UMBRAL_KM_FRANJA = (cfgAlertas && cfgAlertas.tipos.km_parado.activo)
    ? Number(cfgAlertas.tipos.km_parado.umbral) || 20 : null;

  // ── COCHES QUE RUEDAN SIN QUE NADIE ESTÉ CONECTADO ────────────────────────
  // La pregunta que el sistema nunca se hacía. Un coche solo avanza su línea de
  // estados cuando llega un apunte SUYO de BOLT; si nadie se conecta con él no
  // llega ninguno, y se queda "desconectado" para siempre — rodando, porque
  // Mapon sí lo ve. Así estuvo el 7550KYT 56 horas y 585 km.
  //
  // Antes esos km se le colgaban al último que lo condujo aunque llevara dos
  // días en otro coche. Ya no, y por eso hay que enseñarlos: unos kilómetros que
  // no son de nadie significan que alguien conduce sin fichar.
  const MIN_KM_SIN_DUENIO = Number(process.env.CONTROL_MIN_KM_SIN_DUENIO || 5);
  const sinDuenio = (sinDuenioTodos || []).filter(x => x.kmSinDuenio >= MIN_KM_SIN_DUENIO);

  // Y LOS "SIN CONTESTAR" DE LA FRANJA, por la misma razón que los km: fuera de
  // ella está el cambio de turno. La MISMA ventana que los kilómetros, que es lo
  // que se pidió.
  const UMBRAL_SIN_RESPUESTA = (cfgAlertas && cfgAlertas.tipos.sin_respuesta.activo)
    ? Number(cfgAlertas.tipos.sin_respuesta.umbral) || 5 : null;
  // Los dos umbrales, tal cual, para `avisosDe` (que ya no los lee de aquí).
  const UMBRALES_AVISOS = { umbralKmFranja: UMBRAL_KM_FRANJA, umbralSinRespuesta: UMBRAL_SIN_RESPUESTA };
  /** Los "sin contestar" de la franja de una persona, sumando sus cuentas. */
  const rechFranjaDe = cuentas => {
    if (!franjaViva || !UMBRAL_SIN_RESPUESTA) return null;
    const f = fundirRechazos(cuentas.filter(Boolean).map(u => rechFranjaMapa.get(u)));
    return f.ofertas > 0 ? { ...f, franja: franjaViva } : null;
  };

  /** Los km de la franja de una persona, sumando todas sus cuentas de BOLT. */
  const kmFranjaDe = cuentas => {
    if (!franjaViva) return null;
    const a = { km: 0, matriculas: [], franja: franjaViva };
    cuentas.filter(Boolean).forEach(u => {
      const k = kmFranja.get(u);
      if (!k) return;
      a.km = Math.round((a.km + k.kmFuera) * 10) / 10;
      k.matriculas.forEach(m => { if (!a.matriculas.includes(m)) a.matriculas.push(m); });
    });
    return a.km > 0 ? a : null;
  };

  // El porqué de cada uno: su situación en la plataforma (o que no está en ella).
  const gentePorId = new Map((((tab && tab.conductores) || [])).map(c => [Number(c.id), c]));
  const gentePorNombre = new Map((((tab && tab.conductores) || [])).map(c => [normNombre(c.nombre), c]));
  const situacionDe = uuid => {
    const cid = idDeUuid.get(uuid);
    if (!cid) return { codigo: 'sin_ficha', etiqueta: 'Solo en BOLT · sin ficha' };
    const ficha = gentePorId.get(cid);
    if (!ficha) return { codigo: 'baja_empresa', etiqueta: 'De baja en la empresa' };
    if (ficha.ausente) return { codigo: 'ausente', etiqueta: ficha.estado || 'Ausente' };
    return { codigo: 'sin_plaza', etiqueta: 'En plantilla · sin plaza hoy' };
  };

  // LOS NN, PARTIDOS EN DÍA Y NOCHE POR SU HORA DE INICIO.
  //
  // Antes salían de la jornada entera (05→05) en una sola lista, así que sus
  // horas no eran de ningún turno: iban a un saco aparte. Y a estas personas
  // hay que llamarlas igual que a las del plan, así que sus horas tienen que
  // sumar donde de verdad las hicieron.
  //
  // Hasta el 06/10/2026 el corte era el del reloj, las 17:00 en punto, y quien
  // seguía rodando a esa hora salía dos veces. Ahora (Camilo) manda la HORA DE
  // INICIO: quien empieza antes de las 12:00 es de día (8:00→15:00) y quien
  // empieza a partir de las 12:00 es de noche (12:30→20:00), con las ventanas
  // del turno (día 00→24, noche 12→12). Se cuenta por SESIONES —un rato de
  // trabajo seguido— con `repartoTurnos.js`, la misma regla que Visibilidad:
  // solo sale dos veces quien de verdad hizo dos ratos, uno de cada.
  //
  // Si lo cubre el plan, CON SU TURNO (04/11/2026): la noche de ayer solo cubre
  // el rato que empezó antes de las 12:00 (`cubiertoPorElPlan`).
  const esNN = (a, turno) => !cubiertoPorElPlan({ id: idDeUuid.get(a.uuid), nombre: a.nombre }, turno, plan)
    && (a.minutos > 0 || a.km > 0 || a.conectadoAhora);
  // Los segundos de cada cuenta en cada turno de hoy, por su hora de inicio.
  // Sin plan a propósito: solo se leen los de quien ya es NN.
  const SIN_PLAN = new Set();
  const segNN = reparto.repartir(
    (tramosNN || []).filter(iv => iv.uuid).map(iv => ({ ...iv, persona: iv.uuid })),
    () => SIN_PLAN).porPersona;
  const turnoAhoraNN = reparto.etiquetaNN(Date.now());
  /** Cuánto trabajó un NN en un turno de hoy; null si ese turno no es suyo. */
  const minutosNN = (a, turno) => {
    const suyos = segNN.get(a.uuid) || new Map();
    const x = suyos.get(reparto.clave(hoy, turno));
    if (x && x.seg > 0) return Math.floor(x.seg / 60);
    // Conectado pero aún sin un minuto de trabajo HOY (en descanso): es del
    // turno de ahora, por la misma regla. Si ya trabajó hoy, su rato de ahora
    // es el que ya tiene: no se le abre otra fila vacía en el otro turno.
    const trabajoHoy = ['dia', 'noche'].some(t => (suyos.get(reparto.clave(hoy, t)) || {}).seg > 0);
    if (a.conectadoAhora && !trabajoHoy && turnoAhoraNN.fecha === hoy && turnoAhoraNN.turno === turno) return 0;
    return null;
  };
  const ventanasNN = [
    { turno: 'dia', etq: 'Día', vent: actDia },
    { turno: 'noche', etq: 'Noche', vent: actNoche },
  ];
  const sinPlan = ventanasNN.flatMap(({ turno, etq, vent }) =>
    [...((vent && vent.porUuid) || new Map()).values()]
      .filter(a => esNN(a, turno))
      .map(a => ({ a, min: minutosNN(a, turno) }))
      .filter(x => x.min != null)
      // Las horas, las del reparto: la ventana del turno puede traer también un
      // rato del otro turno (la noche y el día se solapan de 12:00 a 24:00).
      .map(({ a, min }) => ({ ...a, minutos: min, _turno: turno, _turnoEtq: etq, _vivo: !!(vent && !vent.terminada) })))
    .map(a => ({
      // Una clave propia por FILA (la misma persona puede tener la de día y la
      // de noche): es lo que usan los botones de llamar y justificar para
      // encontrar su fila.
      clave: 'nn|' + a._turno + '|' + a.uuid,
      turno: a._turno, turnoEtiqueta: a._turnoEtq,
      conductor: a.nombre || ('#' + String(a.uuid).slice(0, 8)),
      telefono: a.telefono || '',
      conductorId: idDeUuid.get(a.uuid) || '',
      rendimiento: rend.get(idDeUuid.get(a.uuid)) || null,
      situacion: situacionDe(a.uuid),
      matricula: a.matricula, matriculas: a.matriculas,
      enBolt: a.km, desconectado: a.kmFuera, fuenteKm: a.fuenteKm || null,
      total: Math.round((a.km + a.kmFuera) * 10) / 10,
      minutos: a.minutos, conectadoAhora: a.conectadoAhora,
      // Para el ahora de cada 10 s, como las filas del plan.
      cuentas: [a.uuid], vivoAplica: a._vivo,
      primera: a.primera || null,
      // Sus avisos: los provocó él, aunque no esté en el plan. Antes se contaban
      // en la cabecera y no se podían ver en ninguna pestaña.
      incidencias: porIncCond.get(a.uuid) || [],
      // Con la ventana de SU turno, igual que los del plan.
      rechazos: rechazosDe(a._turno).get(a.uuid) || null,
      // Los km fuera de la app también aquí. Quien rueda con la app apagada SIN
      // estar en el plan es justo a quien más hay que preguntar, y antes se
      // quedaba fuera del aviso: hoy el que más lleva —119 km en la franja— es
      // de esta lista.
      kmFranja: kmFranjaDe([a.uuid]),
      avisos: avisosDe({ proy: null, rech: rechazosDe(a._turno).get(a.uuid) || null,
        rechFranja: rechFranjaDe([a.uuid]), salida: 'salio', kmFuera: kmFranjaDe([a.uuid]),
        espera: a._vivo ? esperaDe(a) : null }, UMBRALES_AVISOS),
      noSale: noSaleDe(idDeUuid.get(a.uuid)),
      slack: slackDe(idDeUuid.get(a.uuid)),
    }))
    .sort((a, b) =>
      (a.turno === b.turno ? 0 : a.turno === 'dia' ? -1 : 1) ||
      Number(b.conectadoAhora) - Number(a.conectadoAhora) || b.total - a.total);

  // Cuánta gente se ha conectado HOY a la plataforma (jornada 05→05), sea del
  // plan o no: el número que responde "¿cuántos han salido?" sin letra pequeña.
  // PERSONAS, no cuentas: dos cuentas de BOLT del mismo conductor son una.
  const personasSalieron = new Set([...((actOper && actOper.porUuid) || new Map()).values()]
    .filter(a => a.minutos > 0)
    .map(a => idDeUuid.get(a.uuid) || a.uuid)).size;

  const resumen = {
    coches: filas.length,
    enPlan: filas.filter(f => f.enPlan).length,
    conectados: filas.filter(f => f.vivo && f.vivo.conectado).length,
    enDescanso: filas.filter(f => f.estado.codigo === 'descanso' || f.estado.codigo === 'descanso_rodando').length,
    sinConexion: filas.filter(f => f.estado.codigo === 'sin_conexion').length,
    alertas: filas.reduce((s, f) => s + f.incidencias.length, 0),
    fueraDePlan: filas.filter(f => !f.enPlan).length,
    // Km de toda la flota hoy, del núcleo. Es el número que hoy salía en 0.
    kmHoy: Math.round(filas.reduce((s, f) => s + (f.km || 0), 0) * 10) / 10,
    // Conductores que trabajaron sin estar en el plan.
    sinPlan: sinPlan.length,
    // Personas distintas que se conectaron hoy (plan + fuera del plan).
    personasSalieron,
    // LAS J DE LA JORNADA, por estado. Arriba y a la vista, que es donde se
    // pidieron: las aprobadas ya son horas, las pendientes son una promesa que
    // alguien tiene que mirar, y las rechazadas son llamadas por hacer.
    justificantes: Object.values(justificantes).reduce((a, j) => {
      if (j.estado === 'aprobada') { a.aprobadas++; a.horasAprobadas += (j.horas || 0); }
      else if (j.estado === 'pendiente') { a.pendientes++; a.horasPendientes += (j.horas || 0); }
      a.rechazadas += (j.rechazadas || []).length;
      return a;
    }, { aprobadas: 0, pendientes: 0, rechazadas: 0, horasAprobadas: 0, horasPendientes: 0 }),
    // ACEPTACIÓN DE LA JORNADA. El número de la casa: de todo lo que BOLT ha
    // ofrecido a la flota entre las 05:00 y ahora, cuánto se ha cogido.
    //
    // Se suma sobre las CUENTAS de BOLT y no sobre las filas del cockpit, que
    // son coche-turno: un correturnos que pasa por dos coches saldría dos veces
    // y el porcentaje mentiría. Lo que cancela el cliente no entra ni arriba ni
    // abajo —no es del conductor—; lo que acepta y luego suelta sí resta, porque
    // el cliente ya estaba esperando.
    aceptacion: fundirRechazos([...rechazos.values()]),
  };

  // ── POR TURNO, POR CONDUCTOR (pestañas Día / Noche / TodoTurno / NN) ─────────
  // Cada fila es una PERSONA del cuadrante de hoy (la celda día/noche del tablero,
  // que trae conductor_id + nombre), con su trazo VIVO medido en LA VENTANA DE SU
  // TURNO: el de día contra 00→24, el de noche contra 12→12 (desde el
  // 06/10/2026; antes 05→17 y 17→05). Antes aún los dos se medían contra el día
  // operativo entero y se pisaban el uno al otro.
  const ventanaDe = { dia: actDia, noche: actNoche, todoturno: actTodo };
  const crudo = { dia: [], noche: [], todoturno: [] };
  coches.forEach(c => {
    const rolDe = new Map();
    (c.personas || []).forEach(p => { if (p && p.id) rolDe.set(String(p.id), p.rol || ''); });
    const cd = (c.semana && c.semana[idx * 2]) || {};       // quién cubre DÍA hoy
    const cn = (c.semana && c.semana[idx * 2 + 1]) || {};    // quién cubre NOCHE hoy
    const add = (cell, turno) => {
      if (!cell.id && !cell.nombre) return;                  // sin cubrir hoy → nadie
      const act = actividadDe(ventanaDe[turno], cell.id, cell.nombre);
      crudo[turno].push({
        conductorId: cell.id || '', conductor: cell.nombre || '', turno,
        telefono: (contac.get(String(cell.id)) || {}).telefono || (act && act.telefono) || '',
        uuid: (act && act.uuid) || (uuidsDeId.get(Number(cell.id)) || [])[0] || '',
        uuids: uuidsDeId.get(Number(cell.id)) || [],
        rol: rolDe.get(String(cell.id)) || '',
        matricula: c.matricula, cuadrante: cuadDe(c),
        actividad: act,
        incidencias: porInc.get(normMat(c.matricula)) || [],
        conflicto: !!cell.conflicto,
        // PLANIFICADO A LA FUERZA: hoy este coche no lo lleva el del cuadrante.
        // La cobertura ya pone aquí al que entra —por eso el nombre es el bueno—
        // pero hay que DECIRLO, que es justo lo que contesta al teléfono la
        // pregunta "¿y este quién es, si el cuadrante pone a otro?".
        relevo: cell.relevo || null,
      });
      // Los DEMÁS de una celda en conflicto también son del plan: tienen su fila
      // (tablero() solo guarda su nombre; se busca su id en la plantilla) para
      // que se vean y se les llame. Antes la segunda persona del solape no
      // existía para el cockpit, y si salía caía en NN "sin plaza".
      (cell.otros || []).forEach(nombre => {
        const g = gentePorNombre.get(normNombre(nombre));
        add({ id: g ? g.id : '', nombre, conflicto: true }, turno);
      });
    };
    add(cd, 'dia'); add(cn, 'noche');
    // TODOTURNO = quien hoy cubre el día Y la noche del mismo coche: está doblando.
    // Esta pestaña llevaba siempre 0/0 porque nadie la rellenaba nunca. Se mide
    // contra sus dos turnos juntos (00:00 → 12:00 del día siguiente), que es lo
    // que de verdad va a hacer.
    const mismoId = cd.id && cn.id && String(cd.id) === String(cn.id);
    if (mismoId) {
      const act = actividadDe(actTodo, cd.id, cd.nombre);
      crudo.todoturno.push({
        conductorId: cd.id, conductor: cd.nombre || '', turno: 'todoturno',
        telefono: (contac.get(String(cd.id)) || {}).telefono || (act && act.telefono) || '',
        uuid: (act && act.uuid) || (uuidsDeId.get(Number(cd.id)) || [])[0] || '',
        uuids: uuidsDeId.get(Number(cd.id)) || [],
        rol: rolDe.get(String(cd.id)) || '',
        matricula: c.matricula, cuadrante: cuadDe(c),
        actividad: act,
        incidencias: porInc.get(normMat(c.matricula)) || [],
      });
    }
  });
  const agrupaConductor = (plazas, vent) => {
    const m = new Map();
    plazas.forEach(p => {
      const clave = p.conductorId ? ('id:' + p.conductorId) : ('n:' + normNombre(p.conductor));
      if (!m.has(clave)) m.set(clave, { clave, conductorId: p.conductorId, conductor: p.conductor,
        uuid: p.uuid, uuids: p.uuids || [], telefono: p.telefono, turno: p.turno, roles: new Set(), matriculas: [], cuadrantes: new Set(),
        actividad: p.actividad, incidencias: [], conflicto: !!p.conflicto, relevos: [] });
      const f = m.get(clave);
      if (p.conflicto) f.conflicto = true;
      // Puede entrar a la fuerza en más de un coche el mismo día (dos plazas):
      // se guardan todos, que cada uno tiene su porqué.
      if (p.relevo && !f.relevos.some(r => r.id === p.relevo.id)) {
        f.relevos.push({ ...p.relevo, matricula: p.matricula });
      }
      if (p.rol) f.roles.add(p.rol);
      if (p.uuid && !f.uuid) f.uuid = p.uuid;
      if (p.telefono && !f.telefono) f.telefono = p.telefono;
      if (p.matricula && !f.matriculas.includes(p.matricula)) f.matriculas.push(p.matricula);
      if (p.cuadrante) f.cuadrantes.add(p.cuadrante);
      if (!f.actividad && p.actividad) f.actividad = p.actividad;
      (p.incidencias || []).forEach(i => { if (!f.incidencias.some(x => x.id === i.id)) f.incidencias.push(i); });
    });
    return [...m.values()].map(f => {
      // El coche a trazar: el que de verdad rodó (actividad), o el primero asignado.
      const trazoMat = (f.actividad && (f.actividad.matriculas || [])[0]) || f.matriculas[0] || '';
      // LOS AVISOS SON DE QUIEN LOS PROVOCÓ, no de la plaza del cuadrante. Se le
      // dan los suyos —los haya hecho en el coche que sea, que se cambian a diario—
      // más los del coche que tenía asignado que no tienen dueño (nadie conectado
      // en ese momento): esos no hay a quién dárselos y se quedan a la vista.
      // …de CUALQUIERA de sus cuentas de BOLT.
      const cuentas = [...new Set([f.uuid, ...(f.uuids || [])].filter(Boolean))];
      const suyos = [];
      cuentas.forEach(u =>
        (porIncCond.get(u) || []).forEach(i => { if (!suyos.some(x => x.id === i.id)) suyos.push(i); }));
      const huerfanos = f.incidencias.filter(i => !i.conductorUuid);
      const mios = suyos.concat(huerfanos.filter(h => !suyos.some(x => x.id === h.id)));
      // Un coche distinto al planificado no es un error, pero tráfico quiere verlo.
      const vivas = (f.actividad && f.actividad.matriculas) || [];
      const cocheCambiado = vivas.length > 0 && !vivas.some(m => f.matriculas.includes(m));
      const just = justificantes[String(f.conductorId)] || null;
      const proy = proyectar(f.actividad, vent, just);
      // Cada uno con la ventana de SU turno (la noche, desde mediodía).
      const mapaRech = rechazosDe(f.turno);
      const rech = fundirRechazos(cuentas.map(u => mapaRech.get(u)));
      const salida = salidaDe(f.actividad, vent);
      // Los km fuera de la app EN LA FRANJA, sumando todas sus cuentas de BOLT.
      //
      // Van en TODAS las filas de esa persona —igual que los rechazos—, no solo
      // en la del turno en curso. Se probó a atarlo a la ventana del turno para
      // no repetirlo y se perdían cuatro de los seis casos reales: la gente que
      // rueda fuera de la app a esas horas suele estar donde no toca, y filtrar
      // por turno la escondía. Y repetirlo no molesta: la llamada se apunta por
      // conductor, así que contestar una vez apaga todas sus filas a la vez.
      const kmF = kmFranjaDe(cuentas);
      const noSale = noSaleDe(f.conductorId);
      return {
        clave: f.clave, conductorId: f.conductorId, conductor: f.conductor, uuid: f.uuid, telefono: f.telefono || '',
        // Sale con SU nombre, pero hay que decir que está rodando con la cuenta
        // de otro: si no, quien lo busque en BOLT no lo encuentra y quien vea
        // ese nombre en BOLT creerá que es otra persona.
        fantasma: fantasmaDeId.get(Number(f.conductorId)) || null,
        rendimiento: rend.get(Number(f.conductorId)) || null,
        proyeccion: proy,
        justificante: just,
        // Km fuera de la app desde que abrió la franja de vigilancia (null fuera
        // de franja). La columna "Km fuera" sigue siendo la jornada entera.
        kmFranja: kmF,
        rechazos: rech.ofertas ? rech : null,
        avisos: avisosDe({ proy, rech: rech.ofertas ? rech : null, rechFranja: rechFranjaDe(cuentas),
          salida, just, kmFuera: kmF, noSale,
          // Solo con el turno vivo: en uno terminado no hay ningún ahora que mirar.
          espera: vent && !vent.terminada ? esperaDe(f.actividad) : null }, UMBRALES_AVISOS),
        // Las marcas del día (db/170): por qué no saldrá, y si quedó traza en Slack.
        noSale,
        slack: slackDe(f.conductorId),
        turno: f.turno,
        rol: f.roles.has('FIJO') ? 'FIJO' : (f.roles.has('CT') ? 'CT' : ''),
        matriculas: f.matriculas, trazoMat, matriculaNorm: trazoMat ? normMat(trazoMat) : '',
        cuadrante: [...f.cuadrantes][0] || '', cuadrantes: [...f.cuadrantes],
        actividad: paraPintar(f.actividad),
        salida,
        // PARA EL AHORA DE CADA 10 s (la pantalla lo aplica encima, sin volver a
        // pedir el turno entero): sus cuentas de BOLT, qué sería su «salió» si
        // se desconectara ahora mismo, y si su turno sigue vivo —en uno
        // terminado no hay ningún ahora que poner—.
        cuentas,
        salidaSinConexion: salidaDe(f.actividad ? { ...f.actividad, conectadoAhora: false } : null, vent),
        vivoAplica: !!(vent && !vent.terminada),
        incidencias: mios,
        avisosDelCoche: f.incidencias.length,
        cocheCambiado,
        conflicto: f.conflicto,
        // Entró a la fuerza: a quién se apartó y por qué. Es lo que hay que
        // tener delante al llamar, y lo que evita llamar al que no toca.
        relevos: f.relevos,
      };
    });
  };
  const porTurno = {
    dia: agrupaConductor(crudo.dia, actDia),
    noche: agrupaConductor(crudo.noche, actNoche),
    todoturno: agrupaConductor(crudo.todoturno, actTodo),
    nn: sinPlan,
  };
  const PESO_SALIDA = { no_salio: 0, pendiente: 1, descanso: 2, conectado: 3, salio: 4 };
  const ordena = arr => arr.sort((a, b) =>
    (a.cuadrante || '').localeCompare(b.cuadrante || '', undefined, { numeric: true }) ||
    ((PESO_SALIDA[a.salida] ?? 9) - (PESO_SALIDA[b.salida] ?? 9)) ||   // los que faltan, primero
    (a.conductor || '').localeCompare(b.conductor || ''));
  ordena(porTurno.dia); ordena(porTurno.noche); ordena(porTurno.todoturno);

  // CUMPLEAÑOS (15/10/2026): la fila de quien cumple hoy se pinta en azul, y si
  // tiene una alerta sin atender late en azul. Solo en el directo de hoy: un día
  // pasado (el histórico) no tiene cumpleaños que celebrar.
  if (hoy === diaOperativoHoy()) {
    const cumplen = await require('../Cumpleanos/cumpleanos.service').idsConductoresHoy().catch(() => new Set());
    ['dia', 'noche', 'todoturno', 'nn'].forEach(t => (porTurno[t] || []).forEach(f => {
      if (f.conductorId && cumplen.has(String(f.conductorId))) f.cumple = true;
    }));
  }

  // La cabecera decía "3 avisos" y no había forma de llegar a ellos: los de un
  // coche sin plaza o de alguien fuera del plan no caían en ninguna fila. Ahora
  // los NN llevan los suyos, y lo que aun así no tiene dueño se dice aparte.
  const atribuidos = new Set();
  ['dia', 'noche', 'todoturno', 'nn'].forEach(t =>
    (porTurno[t] || []).forEach(f => (f.incidencias || []).forEach(i => atribuidos.add(i.id))));
  resumen.alertas = vistas.size;
  resumen.alertasSinDueno = [...vistas].filter(id => !atribuidos.has(id)).length;

  return {
    dia: hoy,
    fecha: hoy.split('-').reverse().join('/'),
    hayCuadrante: !!tab,
    hayFlotaViva: !!est,
    // Si el núcleo no responde, salidaDe() devuelve 'pendiente' para todos y la
    // pantalla pintaba "0 por llamar" en verde, sin aviso. Ahora lo sabe.
    hayActividad: !!(actDia && actNoche && actOper),
    ultimaVuelta: est ? est.ultimaVuelta : null,
    resumen,
    coches: filas,
    sinPlan,
    // Al final de la lista: no es una persona, es un COCHE, y lo que se pregunta
    // no es "quién no ha salido" sino "quién lo está usando sin fichar".
    sinDuenio,
    porTurno,
    // La ventana de cada turno, para que la pantalla sepa si ya ha empezado. Un
    // turno que no ha arrancado no tiene a nadie "sin salir": no le toca a nadie.
    ventanas: {
      // `empezada` es lo que la pantalla lee para decir "este turno todavía no
      // ha empezado", y eso es la hora de ENTRAR, no la de empezar a medir: la
      // noche se mide desde mediodía pero su turno empieza a las 17:00, y el
      // día se mide desde las 00:00 pero empieza a las 05:00. `fin` es cuando
      // ACABA el turno (17:00 y 05:00), no cuando deja de medir.
      dia:   actDia   ? { ini: actDia.ini,   fin: actDia.finTurno,   empezada: !!actDia.reclamable,   terminada: actDia.terminada }   : null,
      noche: actNoche ? { ini: actNoche.ini, fin: actNoche.finTurno, empezada: !!actNoche.reclamable, terminada: actNoche.terminada } : null,
    },
  };
}

module.exports = { enDirecto, salidaDe, cubiertoPorElPlan, proyectar, avisosDe, JORNADA_H, ESPERA_LARGA_MIN };
