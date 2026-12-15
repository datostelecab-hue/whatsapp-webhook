// ============================================================
// RECAUDACIÓN · SERVICIO — el dinero que el conductor debe a la casa
// ============================================================
// BOLT le paga al conductor todo lo que factura, incluido lo que cobró EN
// EFECTIVO y ya tiene en el bolsillo. Ese efectivo es una deuda con la empresa,
// y este módulo la lleva: cuánto debe cada uno, qué ha entregado y por dónde.
//
// ── LAS CINCO COSAS QUE HAY QUE SABER ───────────────────────────────────────
//
// 1. DOS PERMISOS, NO UNO. Entrar y cobrar EN MANO es '/recaudacion'; apuntar
//    lo que se descuenta POR NÓMINA es '/recaudacion/nomina', y eso es de RRHH:
//    quien cobra en ventanilla no tiene por qué poder tocar la nómina de nadie.
//    Ninguno viene sembrado en ningún rol — el módulo nace apagado y los reparte
//    el jefe a mano.
//
// 2. EL PERMISO SE COMPRUEBA AQUÍ, NO SOLO EN EL MENÚ. Esconder un botón no es
//    una autorización: quien conozca la URL la llama igual. Por eso
//    `puedeNomina` se vuelve a preguntar al apuntar, y no solo al pintar.
//
// 3. QUIÉN ES CADA UNO SALE DE LA SESIÓN, NUNCA DEL CUERPO DE LA PETICIÓN. En
//    un módulo de caja, "lo apuntó Fulano" tiene que ser verdad.
//
// 4. LA CIFRA DE BOLT NO SE TECLEA: SE CALCULA Y SE CONGELA. Lo anterior al
//    corte lo manda el Excel que se importó, y el repositorio se niega a
//    tocarlo — si no, un recálculo reescribiría un histórico que ya se cuadró
//    con la gente.
//
// 5. EL CUADRO ES EL ACUMULADO, SIN QUINCENAS. La quincena sigue existiendo por
//    dentro (es la caja donde se guarda cada cierre de BOLT) pero ya no se
//    navega: lo que se pregunta de alguien es cuánto debe EN TOTAL.

const repoMadrid = require('./recaudacion.repo');
const permisos = require('../../services/permisos');

const ADMIN_TOTAL = ['superadmin', 'desarrollador'];

// ── UNA POR SEDE (05/11/2026) ─────────────────────────────────────────────
// La misma lógica para Madrid y Barcelona: cambia el repositorio (sus tablas,
// su corte, su efectivo) y la llave de la nómina. Madrid es la de siempre.
// `caja` (solo Madrid, db/314): cada cobro en mano lleva quién lo recibió, de
// entre quienes tienen la función «Recibe efectivo» (Camilo, 30/11/2026).
function crear({ repo, claveNomina = '/recaudacion/nomina', caja = false, sedeNombre = 'Madrid' }) {
  const laCaja = () => require('./caja.service');
  const conReceptor = async () => caja && await require('./caja.repo').hayReceptor().catch(() => false);

  /**
   * ¿Puede este usuario apuntar descuentos de nómina? Ver las notas 1 y 2.
   *
   * Si la consulta de permisos falla se responde que NO. En un módulo de caja, la
   * duda se resuelve cerrando: dejar pasar por un fallo de red sería peor que
   * hacerle repetir a alguien que sí podía.
   */
  async function puedeNomina(usuario, usuarioId) {
    if (ADMIN_TOTAL.includes((usuario || {}).rol)) return true;
    try {
      return usuarioId ? (await permisos.clavesDe(usuarioId)).has(claveNomina) : false;
    } catch (_) { return false; }
  }

  /** Lo que hace falta para pintar la pantalla: los catálogos y qué puede quien mira. */
  const paraLaPantalla = async (usuario, usuarioId) => ({
    denominaciones: repo.DENOMINACIONES.map(c => ({ centimos: c, etiqueta: repo.ETIQUETA_DEN(c) })),
    tiposMovimiento: repo.TIPOS,
    salidasCaja: repo.SALIDAS,
    // Para poner nombre a lo que YA está apuntado, incluido el traspaso de
    // apertura, que se lee pero no se elige.
    etiquetasSalida: repo.TODAS_SALIDAS,
    puedeNomina: await puedeNomina(usuario, usuarioId),
    // Quién puede recibir el efectivo (db/314), con quien mira primero si es de ellos.
    receptores: await conReceptor() ? (await laCaja().receptores()).map(p => ({ id: String(p.id), nombre: p.nombre, suplente: !!p.suplente })) : [],
    yo: usuarioId ? String(usuarioId) : null,
  });

  // ── Mirar ──────────────────────────────────────────────────────────────────

  /** EL CUADRO: quién debe cuánto, más la caja y sus salidas. Ver la nota 5. */
  async function cuadro(usuario, usuarioId) {
    const [datos, caja, salidas] = await Promise.all([repo.cuadro(), repo.cuadre(), repo.salidas()]);
    return {
      ...datos, caja, salidas,
      corte: repo.etiquetaQuincena(repo.CORTE),
      puedeNomina: await puedeNomina(usuario, usuarioId),
    };
  }

  /**
   * ¿CUADRA TODO? Diez comprobaciones que pueden fallar de verdad. No escribe
   * nada, así que se puede pulsar cuando se quiera.
   */
  const comprobar = () => repo.comprobar();

  /** La ficha de un conductor: su histórico entero por quincenas. */
  const ficha = id => repo.ficha(id);

  /**
   * LO QUE VE EL CONDUCTOR DE SU EFECTIVO, en su portal (19/10/2026). Camilo: «el
   * efectivo a recaudar, con todo su histórico, pero desde junio, con los datos
   * que tenemos en el módulo de recaudación del ERP».
   *
   * Es la MISMA ficha de la ventanilla —quincena a quincena, lo que BOLT dice que
   * cobró en efectivo, lo que ha entregado y el saldo acumulado—, recortada a lo
   * que es suyo de saber:
   *   · desde junio de 2026 (PORTAL_DESDE). Lo de antes entra como saldo de
   *     partida, que el 19/10/2026 era cero para todo el mundo: las dos personas
   *     con algo de mayo lo dejaron a cero el 31/05;
   *   · sin observaciones, sin quién lo apuntó, sin el desglose de billetes y sin
   *     los movimientos anulados;
   *   · de un ajuste de la oficina, la cifra, no el motivo.
   * El pendiente es el de la ventanilla, al céntimo.
   */
  const PORTAL_DESDE = { anio: 2026, mes: 6 };
  const PARA_EL_CONDUCTOR = {
    presencial: 'Entregado en mano', nomina: 'Descontado de tu nómina', transferencia: 'Transferencia',
    entrega: 'Te devolvimos', cambio: 'Cambio que te dimos',
    // db/266: un gasto suyo que se le devolvió quedándose ese dinero.
    remesa: 'Gasto que te devolvimos (remesa)',
  };
  // Lo que baja lo que debe (entrega él) y lo que lo sube (se le da dinero).
  const BAJA = new Set(['presencial', 'nomina', 'transferencia', 'remesa']);

  async function extractoDe(conductorId) {
    const f = await repo.ficha(conductorId);
    const hoy = repo.quincenaHoy();
    const n = q => q.anio * 12 + q.mes;
    const desde = q => n(q) >= n(PORTAL_DESDE);
    const antes = f.quincenas.filter(q => !desde(q));        // de la más nueva a la más vieja
    const saldoInicial = antes.length ? antes[0].saldo : 0;
    const vivas = f.quincenas.filter(desde);
    const quincenas = vivas.map((q, i) => ({
      etiqueta: q.etiqueta, anio: q.anio, mes: q.mes,   // el mes, para agruparlas (portal, 20/11/2026)
      enCurso: q.anio === hoy.anio && q.mes === hoy.mes && q.quincena === hoy.quincena,
      // Con lo que llegaba de la quincena anterior, la cuenta de cada una se hace
      // sola: arrastre + cobrado − entregado + lo que se le dio = saldo.
      arrastre: i + 1 < vivas.length ? vivas[i + 1].saldo : saldoInicial,
      cobrado: q.deuda, ajuste: q.ajuste || 0, saldo: q.saldo,
      // En orden de fecha, de la más vieja a la más nueva: se lee como pasó.
      movimientos: q.movimientos.filter(m => !m.anulado && PARA_EL_CONDUCTOR[m.tipo]).map(m => ({
        // El de un cobro en mano lleva su comprobante (db/314).
        id: m.id, comprobante: caja && m.tipo === 'presencial',
        fecha: m.fecha, que: PARA_EL_CONDUCTOR[m.tipo], importe: m.importe, baja: BAJA.has(m.tipo),
        referencia: m.tipo === 'transferencia' ? (m.referencia || '') : '',
      })).reverse(),
    }));
    const suma = fn => +quincenas.reduce((a, q) => a + fn(q), 0).toFixed(2);
    return {
      pendiente: f.total.pendiente,
      saldoInicial,
      cobrado: suma(q => q.cobrado),
      entregado: suma(q => q.movimientos.reduce((a, m) => a + (m.baja ? m.importe : 0), 0)),
      // El cambio y lo que se le devolvió: sin esto, cobrado − entregado no daría
      // el pendiente y el resumen no se podría comprobar.
      dado: suma(q => q.movimientos.reduce((a, m) => a + (m.baja ? 0 : m.importe), 0)),
      quincenas,
    };
  }

  /** El desplegable de "Nuevo ingreso". */
  const candidatos = async () => ({ conductores: await repo.candidatos() });

  /**
   * Lo que BOLT dice AHORA MISMO desde el corte, SIN congelar nada: para mirar
   * antes de tocar. Es la vista previa de lo que haría "calcular".
   */
  async function loQueDiceBolt() {
    let total = 0;
    const gente = new Set();
    for (const q of repo.quincenasDesdeCorte()) {
      for (const c of await repo.efectivoBolt(q)) {
        total += c.importe;
        gente.add(c.conductorId || c.boltUuid);
      }
    }
    return { desde: repo.etiquetaQuincena(repo.CORTE), conductores: gente.size, total: +total.toFixed(2) };
  }

  // ── Apuntar ────────────────────────────────────────────────────────────────

  /**
   * APUNTAR DINERO. Lo presencial lo hace quien entra; lo de nómina, solo quien
   * tenga su permiso, y se comprueba aquí (nota 2).
   *
   * Una TRANSFERENCIA (db/208) la apunta quien cobra, como lo presencial: es el
   * mismo dinero que llega por otro camino. Lleva `referencia`, el ID de la
   * transferencia, obligatorio y escrito a mano.
   */
  async function anotar(b, usuario, usuarioId) {
    return repo.anotar(await paraAnotar(b, usuario, usuarioId));
  }

  /**
   * Lo que comprueba `anotar` (el permiso de la nómina, el receptor y todo lo
   * del repositorio), SIN ESCRIBIR: lo usa la IA (etapa 2, db/328) para enseñar
   * el cobro antes de apuntarlo. → { tipo, etiqueta, importe, fecha, referencia,
   * desglose, recibidoPor }. Lanza con el mismo mensaje que daría `anotar`.
   */
  async function comprobarAnotacion(b, usuario, usuarioId) {
    const d = await paraAnotar(b, usuario, usuarioId);
    const c = await repo.comprobarAnotacion(d);
    return { tipo: d.tipo, etiqueta: c.def.etiqueta, importe: +(c.centimos / 100).toFixed(2), fecha: c.dia,
      referencia: c.ref, desglose: c.limpio, recibidoPor: d.recibidoPor ? String(d.recibidoPor) : null };
  }

  /** Las reglas de la puerta de `anotar`, las mismas para comprobar y para apuntar. */
  async function paraAnotar(b, usuario, usuarioId) {
    if (b.tipo === 'nomina' && !(await puedeNomina(usuario, usuarioId))) {
      throw new Error('Los descuentos de nómina los apunta RRHH; tú puedes apuntar lo que se cobra en mano.');
    }
    // UN COBRO EN MANO, CON SU RECEPTOR (ítem 12): «no se puede registrar un cobro sin conductor ni receptor».
    const recibidoPor = b.tipo === 'presencial' && await conReceptor() ? await laCaja().validarReceptor(b.recibidoPor) : null;
    return {
      conductorId: b.conductorId, fecha: b.fecha, tipo: b.tipo, importe: b.importe,
      desglose: b.desglose, observacion: b.observacion, referencia: b.referencia, usuarioId, recibidoPor,
    };
  }

  /** Anular un movimiento. Queda anulado con su motivo, no se borra. */
  // El movimiento de una remesa no se anula aquí: lo lleva su remesa (db/266).
  // Anulado a mano, la remesa seguiría «pagada con efectivo» sin descontar nada.
  const anular = async (id, usuarioId, motivo) => {
    if (repo.esDeRemesa && await repo.esDeRemesa(id)) {
      throw new Error('Ese descuento lo puso una remesa: se cambia o se anula en Recaudación › Remesas.');
    }
    return repo.anular(id, { usuarioId, motivo });
  };

  /** Un movimiento (qué, cuánto, de quién, si está anulado), o null. Solo lee. */
  const movimiento = id => repo.movimientoPorId(id);

  /**
   * Lo que comprueba `anular` antes de escribir, SIN escribir (la IA, etapa 2):
   * el motivo, que exista y siga vivo, y que no sea el de una remesa. → el
   * movimiento. Mismos mensajes que `anular`.
   */
  async function comprobarAnulacion(id, motivo) {
    if (repo.esDeRemesa && await repo.esDeRemesa(id)) {
      throw new Error('Ese descuento lo puso una remesa: se cambia o se anula en Recaudación › Remesas.');
    }
    if (!String(motivo || '').trim()) throw new Error('Hace falta decir por qué se anula: es dinero.');
    const m = await repo.movimientoPorId(id);
    if (!m || m.anulado) throw new Error('Ese movimiento no existe o ya estaba anulado');
    return m;
  }

  // ── El cierre de BOLT ──────────────────────────────────────────────────────

  /**
   * Poner al día lo que dice BOLT, de la quincena del corte hasta hoy. Ver la nota 4.
   *
   * Y DE VERDAD DESDE BOLT (10/12/2026): además de recalcular con los viajes
   * guardados, relee en BOLT, en segundo plano, los viajes de las quincenas
   * vivas de esta sede y al acabar vuelve a poner la deuda al día. Un viaje que
   * BOLT corrigió pasadas 48 h (la tarifa final de Bolt Fleet) entra así sin
   * esperar a la relectura de cada día. Ver services/repo/relecturaPedidos.js.
   */
  const recalcular = async usuarioId => {
    const r = await repo.recalcularTodo({ usuarioId });
    let relectura = null;
    try {
      relectura = require('../../services/repo/relecturaPedidos').releerYa(repo.SEDE,
        { alAcabar: () => repo.recalcularReciente({ usuarioId }) });
    } catch (e) {
      relectura = { error: e.message };
    }
    return { ...r, relectura };
  };

  /**
   * Lo mismo, pero SOLO las quincenas vivas (la de ahora y la anterior). Es lo que
   * corre cada media hora: recalcular el histórico entero treinta veces al día
   * sería trabajo tirado, y lo cerrado no cambia.
   */
  const recalcularReciente = opciones => repo.recalcularReciente(opciones || {});

  /** Un arrastre (o una corrección) sobre una quincena, con su motivo. */
  const ajustarCierre = (b, usuarioId) => repo.ajustarCierre({
    conductorId: b.conductorId, anio: b.anio, mes: b.mes, quincena: b.quincena,
    ajuste: b.ajuste, motivo: b.motivo, usuarioId,
  });

  /** El cierre de una quincena a mano, conductor a conductor. */
  const guardarCierre = (b, usuarioId) => repo.guardarCierre({
    conductorId: b.conductorId, anio: b.anio, mes: b.mes, quincena: b.quincena,
    importe: b.importe, origen: 'manual', usuarioId,
  });

  /** O pegando el cierre entero desde el Excel. */
  const importarCierre = (b, usuarioId) => repo.importarCierre({
    anio: b.anio, mes: b.mes, quincena: b.quincena, texto: b.texto, usuarioId,
  });

  /**
   * CERRAR UNA QUINCENA CON EL INFORME DE BOLT FLEET (db/324, 10/12/2026).
   * La fórmula del ERP no da el «Efectivo recaudado» de Bolt Fleet, que es lo que
   * BOLT descuenta a la empresa: al terminar la quincena se sube el CSV
   * «Ingresos por conductor» y la deuda de cada uno pasa a ser la suya. Sin
   * `confirmar`, solo enseña lo que cambiaría. Ver recaudacion.repo.importarInforme.
   */
  const importarInforme = (b, usuarioId) => repo.importarInforme({
    anio: b.anio, mes: b.mes, quincena: b.quincena, fichero: b.fichero, texto: b.texto,
    confirmar: b.confirmar === true, usuarioId,
  });

  /** Las quincenas terminadas que se pueden cerrar con el informe, y cuáles ya lo están. */
  const quincenasParaInforme = async () => ({ quincenas: await repo.quincenasParaInforme() });

  /**
   * EL EXCEL DE LO QUE DEBE CADA UNO (Barcelona 24/11/2026; Madrid 15/12/2026,
   * Camilo: «haz el botón en recaudación para descargar el excel de Madrid ya
   * que solo está en Barcelona»). Los números, los del cuadro de la pantalla;
   * por quincena, los cierres; y las entregas, apunte a apunte. Lo pinta
   * recaudacion.excel.js. Solo lee. → { bytes, nombre }
   */
  async function excelDeuda() {
    const [{ filas }, cierres, movs] = await Promise.all([
      repo.cuadro(), repo.cierresPorQuincena(), repo.movimientosVigentes(),
    ]);
    const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date());
    const bytes = await require('./recaudacion.excel').generar({ filas, cierres, movs, hoy, sede: sedeNombre });
    return { bytes, nombre: `Recaudacion ${sedeNombre} - lo que debe cada uno - ${hoy.split('-').reverse().join('-')}.xlsx` };
  }

  return {
    puedeNomina,
    paraLaPantalla,
    cuadro,
    comprobar,
    ficha,
    extractoDe,
    candidatos,
    loQueDiceBolt,
    anotar,
    anular,
    // Para la IA (etapa 2): lo mismo que anotar y anular comprueban, sin escribir.
    comprobarAnotacion,
    comprobarAnulacion,
    movimiento,
    // Lo que hay en la caja y sus últimas salidas, sin el cuadro entero (que
    // recorre a todos los conductores): la IA los lee para enseñar una salida o
    // para encontrar la que hay que anular.
    cuadre: () => repo.cuadre(),
    salidas: opciones => repo.salidas(opciones),
    recalcular,
    recalcularReciente,
    ajustarCierre,
    guardarCierre,
    importarCierre,
    importarInforme,
    quincenasParaInforme,
    excelDeuda,
  };
}

module.exports = { ...crear({ repo: repoMadrid, claveNomina: '/recaudacion/nomina', caja: true, sedeNombre: 'Madrid' }), crear };
