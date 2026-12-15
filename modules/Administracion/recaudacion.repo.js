// ============================================================
// RECAUDACIÓN — el efectivo que cobran en la calle y hay que ingresar
// ============================================================
// Dos columnas y una resta:
//
//   DEUDA     lo que BOLT dice que cobró en efectivo en la quincena (el cierre)
//   RECAUDADO lo que ha entregado: presencial + descontado de nómina +
//             transferencias, menos lo que se le haya devuelto
//   PENDIENTE deuda − recaudado
//
// El pendiente que importa es el ACUMULADO, no el de una quincena suelta: quien
// debe 300 € de julio y entrega 300 € en agosto está a cero, aunque la quincena
// de agosto salga con "recaudado" y sin deuda. Por eso cada cifra se da en las
// dos alturas —la quincena que se mira y el arrastre— y nunca se mezclan.
//
// LA DEUDA LA CALCULA BOLT, no se teclea. Cada pedido trae `payment_method` y su
// precio desglosado, así que el efectivo de una quincena es:
//
//     Σ (ride_price − cash_discount + booking_fee)  de los pedidos 'cash' 'finished'
//     − Σ cash_discount                            de los 'cash' que canceló el pasajero
//
// los terminados por el día de su hora de FIN (desde el 11/12/2026: es como cuenta
// el informe de Bolt Fleet; ver services/repo/efectivoBolt.js). Y al terminar la
// quincena, la deuda es la del propio informe (db/324, importarInforme).
//
// Comprobado contra el Excel que llevaban a mano en la quincena 1–15 de agosto:
// los 8 conductores mirados, al céntimo. Aun así la cifra se CONGELA en
// `recaudacion_cierre` cuando se calcula: se está cobrando dinero contra ella y
// no puede moverse sola porque BOLT corrija un viaje tres semanas después. Se
// recalcula cuando alguien lo pide, y se ve que cambió.

const dbModulo = require('../../services/db');
const sedeFicha = require('../../services/repo/sedeFicha');
// La fórmula del efectivo, la misma que la relectura de pedidos (11/12/2026).
const EF = require('../../services/repo/efectivoBolt');

// Los billetes y monedas del recibo, de mayor a menor. En CÉNTIMOS: con euros
// en coma flotante, 0.1 + 0.2 no da 0.3 y el recibo no cuadraría con su total.
const DENOMINACIONES = [50000, 20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 20, 10, 5, 2, 1];
const ETIQUETA_DEN = c => (c >= 100 ? String(c / 100) : '0,' + String(c).padStart(2, '0'));

// Cada movimiento tiene DOS efectos que NO van juntos, y confundirlos es lo
// que descuadra una caja:
//
//   caja   ¿entra o sale dinero físico del cajón?
//   deuda  ¿el conductor debe menos después de esto?
//
// Un descuento de nómina baja la deuda y no mete un billete en la caja. Una
// salida al banco vacía la caja y no cambia lo que nadie debe.
const TIPOS = [
  // `cuenta`: este dinero se CUENTA encima de la mesa, billete a billete, y el
  // recuento manda sobre el importe tecleado. Los demás movimientos son cifras
  // (una nómina, una transferencia al banco): no hay nada que contar.
  { codigo: 'presencial',        etiqueta: 'En mano',               caja: +1, deuda: +1, conductor: true, cuenta: true },
  { codigo: 'nomina',            etiqueta: 'Descontado de nómina',  caja:  0, deuda: +1, conductor: true },
  // LO QUE PAGA POR TRANSFERENCIA (db/208, 16/10/2026). Los signos de la
  // nómina: baja lo que debe y no entra en el cajón, que el dinero está en el
  // banco. `referencia`: lleva el ID de la transferencia, obligatorio y escrito
  // a mano, y la misma no se puede apuntar dos veces.
  { codigo: 'transferencia',     etiqueta: 'Transferencia',         caja:  0, deuda: +1, conductor: true, referencia: true },
  // UNA REMESA PAGADA CON SU EFECTIVO (db/266, 18/11/2026): un gasto que pagó él
  // (combustible, ITV, lavado…) y se le devuelve quedándose ese dinero de lo que
  // cobró en mano. Los signos de la nómina: baja lo que debe y no entra en el
  // cajón. Lo escribe y lo anula Remesas (remesas.service.js), nunca a mano:
  // `interno` lo deja fuera de los desplegables.
  { codigo: 'remesa',            etiqueta: 'Remesa (gasto devuelto)', caja: 0, deuda: +1, conductor: true, interno: true },
  { codigo: 'entrega',           etiqueta: 'Devuelto al conductor', caja: -1, deuda: -1, conductor: true },
  // EL CAMBIO QUE SE LE DA PARA TRABAJAR. Sale del cajón y ÉL LO DEBE: no es
  // suyo, es de la casa, y vuelve con la recaudación. Mismos signos que
  // 'entrega' —sale dinero, sube lo que debe— pero es otra cosa y por eso es
  // otro tipo: 'entrega' deshace un ingreso suyo, esto le presta dinero
  // nuestro. Mezclarlos haría imposible contestar «¿cuánto cambio tenemos en la
  // calle?», que es la pregunta por la que existe.
  { codigo: 'cambio',            etiqueta: 'Cambio entregado',      caja: -1, deuda: -1, conductor: true, cuenta: true },
  { codigo: 'salida_banco',      etiqueta: 'Banco',                 caja: -1, deuda:  0, conductor: false },
  { codigo: 'salida_gastos',     etiqueta: 'Gastos empresa',        caja: -1, deuda:  0, conductor: false },
  { codigo: 'salida_caja_chica', etiqueta: 'Caja chica',            caja: -1, deuda:  0, conductor: false },
  { codigo: 'salida_nomina',     etiqueta: 'Nómina',                caja: -1, deuda:  0, conductor: false },
  // El traspaso del Excel que llevaban a mano: todo lo que salió de la caja
  // ANTES de que existiera este módulo, sin desglosar porque no lo está en
  // ninguna parte. `interno` lo deja fuera del desplegable: es de un solo uso.
  { codigo: 'salida_apertura',   etiqueta: 'Traspaso de apertura',  caja: -1, deuda:  0, conductor: false, interno: true },
];
const TIPO = c => TIPOS.find(x => x.codigo === c) || null;
// Las cuatro bocas por las que sale el dinero de la caja, para el desplegable.
// El traspaso de apertura no está: no se elige, se hizo una vez.
const SALIDAS = TIPOS.filter(t => !t.conductor && !t.interno);
// Todas las salidas, incluida la de apertura, para leer y sumar.
const TODAS_SALIDAS = TIPOS.filter(t => !t.conductor);

// ── LA QUINCENA ────────────────────────────────────────────────────────────
// (año, mes, 1|2). La 1 es del 1 al 15; la 2 del 16 al último del mes, sea 28,
// 30 o 31. Se calcula siempre y no se guarda: dos filas con el corte escrito
// acabarían discrepando el día que alguien lo teclee mal.
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const ultimoDia = (anio, mes) => new Date(anio, mes, 0).getDate();

function quincenaDe(fecha) {
  const d = fecha instanceof Date ? fecha : new Date(String(fecha).slice(0, 10) + 'T12:00:00');
  return { anio: d.getFullYear(), mes: d.getMonth() + 1, quincena: d.getDate() <= 15 ? 1 : 2 };
}

/** El rango de días de una quincena, en ISO. */
function rangoQuincena({ anio, mes, quincena }) {
  const dd = n => String(n).padStart(2, '0');
  return quincena === 1
    ? { desde: `${anio}-${dd(mes)}-01`, hasta: `${anio}-${dd(mes)}-15` }
    : { desde: `${anio}-${dd(mes)}-16`, hasta: `${anio}-${dd(mes)}-${dd(ultimoDia(anio, mes))}` };
}

const etiquetaQuincena = q => `${q.quincena === 1 ? '1–15' : '16–' + ultimoDia(q.anio, q.mes)} ${MESES[q.mes - 1]} ${q.anio}`;
const cortaQuincena = q => `Q${q.quincena} ${MESES[q.mes - 1]} ${String(q.anio).slice(2)}`;

/**
 * EL CORTE. Antes de esta quincena la verdad la pone el Excel que llevaba el
 * taller a mano —está volcado en `recaudacion_cierre` con origen 'importado' o
 * 'manual'—; desde ella, la pone BOLT.
 *
 * No es una preferencia: antes del 1 de agosto de 2026 no guardábamos las
 * órdenes de BOLT con su método de pago, así que recalcular julio desde la API
 * daría cero y borraría de un plumazo el histórico que nos pasaron. El guardia
 * de calcularDesdeBolt() está para que eso no pueda ocurrir ni por accidente.
 */
const CORTE_MADRID = { anio: 2026, mes: 8, quincena: 1 };

// ── EL INFORME DE BOLT FLEET (10/12/2026, db/324) ──────────────────────────
// La fórmula de arriba (ride_price − cash_discount + booking_fee) NO da el
// «Efectivo recaudado» de Bolt Fleet, que es lo que BOLT le descuenta a la
// empresa en cada pago. Con el informe «Ingresos por conductor» del 1 al 10/12:
// en Barcelona cuadraban 6 de 20 (el ERP pedía 44,50 € de más) y en Madrid 7 de
// 22. La API v2 tampoco lo trae (su efectivo es esta fórmula más las tasas de
// cancelación cobradas en efectivo). Por eso, cuando una quincena termina, se
// sube ese CSV y la deuda de la quincena pasa a ser la suya, al céntimo
// (importarInforme). Mientras no se sube, la fórmula es la estimación.
//
// Del CSV solo se leen estas columnas, por su nombre (trae también correo y
// teléfono, que ni se leen ni se guardan).
const INFORME_COLUMNAS = {
  uuid: 'Identificador del conductor',
  nombre: 'Conductor/a',
  bruto: 'Ingresos brutos (pagos en efectivo)|€',
  descuento: 'Descuento en la comisión (efectivo)|€',
  recaudado: 'Efectivo recaudado|€',
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Las filas de un CSV con comillas (el de Bolt Fleet: comas, campos entre comillas, "" dentro). */
function filasCsv(texto) {
  const t = String(texto == null ? '' : texto).replace(/^﻿/, '');
  const filas = [];
  let fila = [], campo = '', dentro = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (dentro) {
      if (ch === '"') { if (t[i + 1] === '"') { campo += '"'; i++; } else dentro = false; } else campo += ch;
    } else if (ch === '"') dentro = true;
    else if (ch === ',') { fila.push(campo); campo = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && t[i + 1] === '\n') i++;
      fila.push(campo); filas.push(fila); fila = []; campo = '';
    } else campo += ch;
  }
  if (campo || fila.length) { fila.push(campo); filas.push(fila); }
  return filas.filter(f => f.some(x => String(x).trim()));
}

/**
 * Un importe del informe a euros con dos decimales. Bolt Fleet lo da con punto
 * ("246.33"); por si un día sale en formato español, también "1.246,33".
 */
function eurosDelInforme(v) {
  const s = String(v == null ? '' : v).trim().replace(/\s|€/g, '');
  if (!s) return 0;
  let n;
  if (/^-?\d+(\.\d+)?$/.test(s)) n = Number(s);
  else if (/^-?\d{1,3}(\.\d{3})*(,\d+)?$/.test(s) || /^-?\d+,\d+$/.test(s)) n = Number(s.replace(/\./g, '').replace(',', '.'));
  else throw new Error(`«${s.slice(0, 20)}» no es un importe`);
  return Math.round(n * 100) / 100;
}

/**
 * Lee el CSV «Ingresos por conductor» de Bolt Fleet: una fila por cuenta de BOLT,
 * con su bruto en efectivo, su descuento en efectivo y su «Efectivo recaudado».
 * Se niega a todo lo que no sea ese informe: sin sus columnas, con una cuenta
 * repetida o con un identificador que no lo es, no se adivina nada.
 */
function leerInformeCsv(texto) {
  const filas = filasCsv(texto);
  if (filas.length < 2) throw new Error('El fichero está vacío: no trae ningún conductor');
  const cab = filas[0].map(s => String(s).trim());
  const col = k => cab.indexOf(INFORME_COLUMNAS[k]);
  const falta = ['uuid', 'recaudado'].filter(k => col(k) < 0);
  if (falta.length) {
    throw new Error('Este no es el informe «Ingresos por conductor» de Bolt Fleet: le falta la columna «' +
      INFORME_COLUMNAS[falta[0]].split('|')[0] + '». Descárgalo tal cual sale, sin abrirlo en Excel.');
  }
  const [iU, iN, iB, iD, iR] = ['uuid', 'nombre', 'bruto', 'descuento', 'recaudado'].map(col);
  const vistos = new Set();
  const out = [];
  for (const f of filas.slice(1)) {
    const nombre = iN >= 0 ? String(f[iN] || '').trim().slice(0, 120) : '';
    const uuid = String(f[iU] || '').trim().toLowerCase();
    if (!UUID_RE.test(uuid)) throw new Error(`La fila de «${nombre || '¿?'}» no trae un identificador de conductor válido`);
    if (vistos.has(uuid)) throw new Error(`La cuenta de «${nombre || uuid.slice(0, 8)}» sale dos veces en el informe`);
    vistos.add(uuid);
    const importe = i => {
      if (i < 0) return 0;
      try { return eurosDelInforme(f[i]); } catch (e) { throw new Error(`En la fila de «${nombre || uuid.slice(0, 8)}»: ${e.message}`); }
    };
    out.push({ uuid, nombre, bruto: importe(iB), descuento: importe(iD), recaudado: importe(iR) });
  }
  if (out.length > 5000) throw new Error('Demasiadas filas para ser el informe de una empresa');
  return out;
}

/**
 * Las fechas que Bolt Fleet pone en el nombre del fichero:
 * «Ingresos por conductor-1 dic 2026-15 dic 2026-TIBUS ….csv» → 2026-12-01 / 2026-12-15.
 * null si el nombre no las trae (se renombró): entonces manda la quincena elegida.
 */
const MESES_FICHERO = { ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, sept: 9, set: 9, oct: 10, nov: 11, dic: 12 };
function rangoDelFichero(nombre) {
  const m = String(nombre || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .match(/(\d{1,2})\s+([a-z]{3,4})\.?\s+(\d{4})\s*-\s*(\d{1,2})\s+([a-z]{3,4})\.?\s+(\d{4})/);
  if (!m || !MESES_FICHERO[m[2]] || !MESES_FICHERO[m[5]]) return null;
  const dd = n => String(n).padStart(2, '0');
  return {
    desde: `${m[3]}-${dd(MESES_FICHERO[m[2]])}-${dd(m[1])}`,
    hasta: `${m[6]}-${dd(MESES_FICHERO[m[5]])}-${dd(m[4])}`,
  };
}

// ── UNA RECAUDACIÓN POR SEDE (05/11/2026) ──────────────────────────────────
// Barcelona lleva su recaudación con la MISMA lógica pero en sus tablas
// (sede_recaudacion_cierre y sede_recaudacion_movimiento, db/230) y con su
// efectivo de sus pedidos (sede_bolt_order). Todo lo que depende del corte, de
// las tablas o de cómo se identifica a la gente vive dentro de `crear(cfg)`;
// Madrid es `crear(MADRID)` y exporta lo mismo de siempre.
//
//   cfg.sede          'madrid' | 'barcelona'
//   cfg.corte         la primera quincena que manda BOLT
//   cfg.tablas        { cierre, mov }
//   cfg.ordenes       { tabla, filtro }: de dónde sale el efectivo de BOLT
//   cfg.soloCuentas   true en Barcelona: no hay fichas, cada persona es su
//                     cuenta de BOLT (bolt_uuid) y solo las de su empresa
function crear(cfg) {
  const CORTE = cfg.corte;
  const TC = cfg.tablas.cierre;
  const TM = cfg.tablas.mov;
  const ORDENES = cfg.ordenes;
  const SOLO_CUENTAS = !!cfg.soloCuentas;
  // La base: la de siempre, o una de prueba (scripts/comprobar-recaudacion-sedes.js).
  const db = cfg.db || dbModulo;
  // La sede va DENTRO del SQL (es una constante del código, no algo que llegue de
  // una petición), así que se exige que sea una palabra y nada más.
  if (!/^[a-z]+$/.test(String(cfg.sede || ''))) throw new Error('Recaudación: sede no válida');
  // Las cuentas de BOLT de la sede: las de las empresas de BOLT que son suyas.
  const CUENTAS_SEDE = `SELECT e.externo_id, e.externo_nombre, e.efectivo_activo, e.efectivo_at, e.estado_externo
       FROM conductor_externo e
       JOIN flota f ON f.company_id = e.bolt_company_id
      WHERE e.sistema = 'bolt' AND f.sede = '${cfg.sede}'`;
  // Barcelona no tiene histórico anterior al corte —ni Excel ni nada que
  // traspasar—: su deuda la pone BOLT desde el primer día. Lo que en Madrid
  // sirve para volcar el Excel de antes, aquí no tiene nada que volcar.
  function sinHistoricoAMano(que) {
    if (SOLO_CUENTAS) {
      throw new Error(`Aquí la deuda la pone BOLT desde el ${etiquetaQuincena(CORTE)}, y no hay histórico ` +
        `anterior que cargar: no se puede ${que}. Para corregir una cifra, usa un ajuste.`);
    }
  }


  const nQuincena = q => (q.anio * 12 + (q.mes - 1)) * 2 + (q.quincena - 1);
  const antesDelCorte = q => nQuincena(q) < nQuincena(CORTE);

  /** La quincena de hoy, y moverse por ellas sin pelearse con los meses. */
  const quincenaHoy = () => quincenaDe(new Date());
  function mueveQuincena(q, pasos) {
    let n = (q.anio * 12 + (q.mes - 1)) * 2 + (q.quincena - 1) + pasos;
    const quincena = (n % 2) + 1;
    n = Math.floor(n / 2);
    return { anio: Math.floor(n / 12), mes: (n % 12) + 1, quincena };
  }

  /**
   * Desde el corte, el importe lo pone BOLT y nadie lo teclea. Lo que sí se puede
   * es AJUSTARLO: el ajuste va aparte, obliga a escribir un motivo y ningún
   * recálculo lo toca. Escribir a mano el importe de una quincena que BOLT va a
   * recalcular sería trabajo que se borra solo en la siguiente pasada.
   */
  function exigeAntesDelCorte(q, que) {
    if (!antesDelCorte(q)) {
      throw new Error(
        `${etiquetaQuincena(q)} va desde el corte (${etiquetaQuincena(CORTE)}): ahí el importe lo pone BOLT. ` +
        `Para ${que} tendría que ser una quincena anterior; si lo que quieres es corregir esa cifra, ` +
        `usa un ajuste, que lleva su motivo y no se pierde en el siguiente recálculo.`);
    }
  }

  /** Todas las quincenas del corte a hoy, que son las que manda BOLT. */
  function quincenasDesdeCorte() {
    const fin = nQuincena(quincenaHoy());
    const out = [];
    for (let n = nQuincena(CORTE); n <= fin; n++) {
      out.push(mueveQuincena(CORTE, n - nQuincena(CORTE)));
    }
    return out;
  }

  /** Normaliza lo que llega por la URL; si no vale, la quincena de hoy. */
  function quincenaValida(x) {
    const anio = Number((x || {}).anio), mes = Number((x || {}).mes), quincena = Number((x || {}).quincena);
    if (!Number.isInteger(anio) || anio < 2020 || anio > 2100) return quincenaHoy();
    if (!Number.isInteger(mes) || mes < 1 || mes > 12) return quincenaHoy();
    if (quincena !== 1 && quincena !== 2) return quincenaHoy();
    return { anio, mes, quincena };
  }

  // ── EL RECIBO ──────────────────────────────────────────────────────────────
  /**
   * Cuenta el desglose de billetes y monedas y devuelve el total EN CÉNTIMOS.
   * Devuelve también el desglose limpio (solo lo que tiene cantidad), que es lo
   * que se guarda: un recibo con quince ceros no dice nada que no diga el total.
   */
  function cuentaDesglose(desglose) {
    const limpio = {};
    let centimos = 0;
    for (const c of DENOMINACIONES) {
      // SOLO por céntimos. Antes había un apaño que aceptaba además la etiqueta
      // en euros —`desglose['500']` para los billetes de 500— y esa etiqueta es
      // LA MISMA CLAVE que 500 céntimos, o sea la moneda de 5 €. Resultado: los
      // billetes de 5 se contaban como billetes de 500, y un recibo de 250 €
      // sumaba 2250. Lo mismo con los de 2 € ('200') y los de 1 € ('100').
      //
      // La pantalla manda céntimos y en céntimos se guarda: no hay dos formas de
      // nombrar esto, así que tampoco puede haber dos lecturas.
      const n = Number((desglose || {})[String(c)] || 0);
      if (!Number.isInteger(n) || n < 0) throw new Error(`La cantidad de ${ETIQUETA_DEN(c)} € tiene que ser un número entero de billetes o monedas`);
      if (n > 100000) throw new Error(`¿${n} unidades de ${ETIQUETA_DEN(c)} €? Revisa el recuento`);
      if (n > 0) { limpio[String(c)] = n; centimos += c * n; }
    }
    return { centimos, desglose: Object.keys(limpio).length ? limpio : null };
  }

  /** Euros (texto del formulario o número) a céntimos, sin sustos de coma flotante. */
  function aCentimos(v) {
    const s = String(v == null ? '' : v).trim().replace(',', '.');
    if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new Error('El importe tiene que ser un número de euros, con dos decimales como mucho');
    return Math.round(Number(s) * 100);
  }

  // ── LECTURA ────────────────────────────────────────────────────────────────
  /**
   * El cuadro de una quincena: cada conductor con su deuda, lo entregado y lo
   * que le queda, más el ARRASTRE de todo lo anterior.
   *
   * Sale un conductor si tiene deuda en la quincena, movimiento en ella, o
   * arrastre distinto de cero: los que no deben nada ni han traído nada no
   * ensucian la lista.
   */
  /**
   * EL CUADRO: una línea por conductor, con el ACUMULADO de todo lo habido.
   *
   * Ya no va por quincenas. La quincena sigue existiendo por dentro —es la caja
   * donde se guarda cada cierre de BOLT— pero aquí no se mira: lo que hace falta
   * saber de alguien es cuánto ha generado en total, cuánto ha entregado en total
   * y cuánto le queda. Que eso venga de seis quincenas o de una no cambia lo que
   * hay que pedirle.
   *
   * Las cinco columnas y de dónde sale cada una:
   *
   *   Conductor          su nombre de BOLT si lo tiene, que es el operativo
   *   Efectivo activado  del padrón de BOLT, que la ingesta refresca cada hora
   *   Total en mano      lo que ha entregado en ventanilla, menos lo devuelto
   *   Total en BOLT      todo lo que cobró en efectivo: el Excel hasta el corte
   *                      y BOLT desde el corte
   *   Total a recaudar   lo de BOLT menos lo entregado (en mano y por nómina)
   *
   * La nómina no tiene columna propia porque casi nadie la usa, pero SÍ resta en
   * "a recaudar": si no, la cuenta no cerraría y alguien pediría dos veces el
   * mismo dinero. Va como dato aparte en cada fila para poder enseñarla al lado.
   * La transferencia, igual (db/208).
   */
  async function cuadro() {
    // Las dos consultas son la misma cuenta sobre dos formas de identificar a
    // alguien: por ficha (conductor_id) o por cuenta de BOLT (bolt_uuid), para
    // quien cobró en efectivo y nunca tuvo ficha. `quien` es la clave común.
    const cuentas = clave => `
       WITH cierre AS (
         SELECT ${clave} AS quien, sum(importe + ajuste) AS bolt
           FROM ${TC} WHERE ${clave} IS NOT NULL GROUP BY 1),
       mov AS (
         SELECT ${clave} AS quien,
                COALESCE(sum(importe) FILTER (WHERE tipo = 'presencial'), 0) AS presencial,
                COALESCE(sum(importe) FILTER (WHERE tipo = 'nomina'), 0)     AS nomina,
                COALESCE(sum(importe) FILTER (WHERE tipo = 'transferencia'), 0) AS transferencia,
                COALESCE(sum(importe) FILTER (WHERE tipo = 'remesa'), 0)     AS remesa,
                COALESCE(sum(importe) FILTER (WHERE tipo = 'entrega'), 0)    AS entrega,
                COALESCE(sum(importe) FILTER (WHERE tipo = 'cambio'), 0)     AS cambio,
                -- La última vez que ESTE dinero bajó de verdad. 'entrega' es lo
                -- contrario —dinero que se le devolvió— así que no cuenta: si
                -- contara, devolverle 20 € parecería que acaba de pagar.
                max(fecha) FILTER (WHERE tipo IN ('presencial', 'nomina', 'transferencia')) AS ultima_entrega
           FROM ${TM}
          WHERE anulado_at IS NULL AND ${clave} IS NOT NULL
          GROUP BY 1)`;

    // En una sede sin fichas (Barcelona) no hay primera consulta: cada persona es
    // su cuenta de BOLT, y la de las fichas sacaría a la plantilla de Madrid.
    const [r, rb] = await Promise.all([
      SOLO_CUENTAS ? Promise.resolve({ rows: [] }) : db.consulta(`${cuentas('conductor_id')},
       -- ¿Le deja BOLT cobrar en mano? Sale del padrón, que la ingesta refresca
       -- cada hora. Un conductor puede tener varias cuentas: basta que UNA lo
       -- tenga activado para que pueda cobrar en efectivo.
       efectivo AS (
         SELECT conductor_id, bool_or(efectivo_activo) AS activo, max(efectivo_at) AS visto
           FROM conductor_externo
          WHERE sistema = 'bolt' AND conductor_id IS NOT NULL
          GROUP BY 1)
       SELECT c.id::text AS quien, NULL::text AS bolt_uuid,
              COALESCE(NULLIF(btrim(c.nombre_bolt), ''), trim(c.nombre || ' ' || COALESCE(c.apellidos, ''))) AS conductor,
              c.empleo_vigente,
              ef.activo AS efectivo_activo, ef.visto AS efectivo_at,
              COALESCE(ci.bolt, 0)      AS bolt,
              COALESCE(m.presencial, 0) AS presencial,
              COALESCE(m.nomina, 0)     AS nomina,
              COALESCE(m.transferencia, 0) AS transferencia,
              COALESCE(m.remesa, 0)     AS remesa,
              COALESCE(m.entrega, 0)    AS entrega,
              COALESCE(m.cambio, 0)     AS cambio,
              m.ultima_entrega
         FROM conductor c
         LEFT JOIN cierre   ci ON ci.quien = c.id
         LEFT JOIN mov      m  ON m.quien  = c.id
         LEFT JOIN efectivo ef ON ef.conductor_id = c.id
        WHERE NOT c.es_centinela
          AND (ci.quien IS NOT NULL OR m.quien IS NOT NULL
               -- Y TAMBIÉN quien tiene el efectivo activado y es (o fue) de la
               -- casa, aunque hoy no deba nada: si puede cobrar en mano, mañana
               -- deberá, y a quien ya no trabaja aquí hay que quitárselo.
               OR (ef.activo AND EXISTS (
                     SELECT 1 FROM conductor_periodo_empleo pe WHERE pe.conductor_id = c.id)))`),

      // Los que no tienen ficha. El nombre sale del padrón de BOLT.
      // En Barcelona entran también las cuentas de su empresa con el efectivo
      // activado aunque hoy no deban nada (como en Madrid quien tiene ficha), y
      // «en plantilla» es que la cuenta no esté desactivada en BOLT.
      db.consulta(`${cuentas('bolt_uuid')},
       gente AS (SELECT quien FROM cierre UNION SELECT quien FROM mov${SOLO_CUENTAS ? `
                 UNION SELECT s.externo_id FROM (${CUENTAS_SEDE}) s
                  WHERE s.efectivo_activo AND s.estado_externo IS DISTINCT FROM 'deactivated'` : ''})
       SELECT g.quien, g.quien AS bolt_uuid,
              COALESCE(e.externo_nombre, 'Cuenta de BOLT ' || left(g.quien, 8)) AS conductor,
              ${SOLO_CUENTAS ? "(e.estado_externo IS DISTINCT FROM 'deactivated')" : 'NULL::boolean'} AS empleo_vigente,
              e.efectivo_activo, e.efectivo_at,
              COALESCE(ci.bolt, 0)      AS bolt,
              COALESCE(m.presencial, 0) AS presencial,
              COALESCE(m.nomina, 0)     AS nomina,
              COALESCE(m.transferencia, 0) AS transferencia,
              COALESCE(m.remesa, 0)     AS remesa,
              COALESCE(m.entrega, 0)    AS entrega,
              COALESCE(m.cambio, 0)     AS cambio,
              m.ultima_entrega
         FROM gente g
         LEFT JOIN conductor_externo e ON e.sistema = 'bolt' AND e.externo_id = g.quien
         LEFT JOIN cierre ci ON ci.quien = g.quien
         LEFT JOIN mov    m  ON m.quien  = g.quien`),
    ]);
    r.rows = r.rows.concat(rb.rows).sort((a, b) => a.conductor.localeCompare(b.conductor));

    const hoy = hoyIso();
    const filas = r.rows.map(x => {
      const bolt = Number(x.bolt);
      const presencial = Number(x.presencial), nomina = Number(x.nomina), entrega = Number(x.entrega);
      // Lo que pagó por transferencia: como la nómina, baja lo que debe sin pasar
      // por la ventanilla, así que tampoco va dentro de «en mano».
      const transferencia = Number(x.transferencia);
      // Las remesas pagadas con su efectivo (db/266): igual, bajan lo que debe.
      const remesa = Number(x.remesa) || 0;
      // El cambio que se le dio y aún no ha vuelto. SUMA a lo que debe, encima de
      // lo que diga BOLT: BOLT no sabe nada de este dinero —lo ponemos nosotros—.
      const cambio = Number(x.cambio);
      // Lo devuelto sale de la caja y deshace una entrega: resta de lo entregado
      // en mano, no suma a la deuda.
      const enMano = +(presencial - entrega).toFixed(2);
      const ultimaEntrega = diaIso(x.ultima_entrega);
      return {
        ultimaEntrega,
        // Cuántos días lleva sin pasar por ventanilla. `null` = no ha entregado
        // NUNCA, que no es lo mismo que cero y de hecho es lo más urgente: la
        // pantalla lo pinta como "nunca" y lo ordena por delante de todos.
        diasSinEntregar: ultimaEntrega ? diasEntre(ultimaEntrega, hoy) : null,
        // `conductorId` sigue siendo la clave con la que trabaja la pantalla; en
        // los de BOLT es su uuid, y `sinFicha` es lo que la pinta en rojo.
        conductorId: String(x.quien), conductor: x.conductor,
        sinFicha: !!x.bolt_uuid,
        enPlantilla: !!x.empleo_vigente,
        // null = el padrón aún no lo ha dicho de esa cuenta; no es lo mismo que
        // "no lo tiene".
        efectivoActivo: x.efectivo_activo == null ? null : !!x.efectivo_activo,
        efectivoAt: x.efectivo_at || null,
        bolt: +bolt.toFixed(2),
        enMano, nomina: +nomina.toFixed(2), entrega: +entrega.toFixed(2),
        transferencia: +transferencia.toFixed(2),
        remesa: +remesa.toFixed(2),
        cambio: +cambio.toFixed(2),
        aRecaudar: +(bolt + cambio - enMano - nomina - transferencia - remesa).toFixed(2),
      };
    });

    const suma = campo => +filas.reduce((a, f) => a + f[campo], 0).toFixed(2);
    return {
      filas,
      total: {
        gente: filas.length,
        bolt: suma('bolt'), enMano: suma('enMano'), nomina: suma('nomina'),
        transferencia: suma('transferencia'),
        remesa: suma('remesa'),
        cambio: suma('cambio'),
        aRecaudar: suma('aRecaudar'),
        // A cuántos les falta algo: es el número por el que preguntan.
        conDeuda: filas.filter(f => f.aRecaudar > 0.005).length,
        // Y de esos, a cuántos hace más de una semana que no se les ve. Debe
        // dinero mucha gente todos los días; el que lleva diez días sin aparecer
        // es otra cosa. Solo cuenta a quien DEBE: quien está al día y no viene es
        // que no tiene nada que traer.
        rezagados: filas.filter(f => f.aRecaudar > 0.005 &&
          (f.diasSinEntregar === null || f.diasSinEntregar > DIAS_REZAGADO)).length,
        // Cuántos pueden cobrar en efectivo ahora mismo, y de esos cuántos ya no
        // trabajan aquí: eso último es un grifo abierto.
        conEfectivo: filas.filter(f => f.efectivoActivo).length,
        efectivoFuera: filas.filter(f => f.efectivoActivo && !f.enPlantilla).length,
      },
    };
  }

  /**
   * EFECTIVO ACTIVO Y NUNCA UNA ENTREGA (27/10/2026), para el aviso de Víctor y
   * Daiane (modules/Administracion/avisoEfectivo.service.js). Camilo: «salgan
   * las personas con efectivo activo, desestima a los que ya entregaron efectivo
   * así sea una vez en recaudación».
   *
   * Las personas con ficha que son o fueron de la casa (como el cuadro de arriba)
   * y que tienen el efectivo activado en alguna cuenta de BOLT, sin UNA SOLA
   * entrega en ventanilla ('presencial', sin anular). La entrega cuenta esté
   * apuntada a la ficha o a cualquiera de sus cuentas de BOLT: lo que se apuntó a
   * la cuenta antes de tener ficha también es suyo. Pagar por nómina o por
   * transferencia no es «entregar efectivo en recaudación».
   *
   * Las cuentas de BOLT sin ficha no entran: no son una persona a la que llamar
   * (el 23/10/2026 eran 83 con el efectivo activado, y taparían lo demás).
   *
   * NI LAS CUENTAS DESACTIVADAS EN BOLT (27/10/2026, Camilo: «a los perfiles
   * desactivados también desestímalos»): con la cuenta desactivada no se cobra
   * nada, aunque el efectivo siga marcado. El efectivo solo cuenta en una cuenta
   * que no esté 'deactivated' (la suspendida sí: puede volver). Las ENTREGAS, en
   * cambio, cuentan en todas sus cuentas, también en las ya desactivadas. Ese día
   * dejó la tarjeta en 1 persona de 9: las otras 8 ya no trabajaban aquí y tenían
   * la cuenta desactivada.
   */
  async function conEfectivoSinEntregar() {
    const r = await db.consulta(
      `WITH ef AS (
         SELECT conductor_id,
                bool_or(efectivo_activo AND estado_externo IS DISTINCT FROM 'deactivated') AS activo,
                array_agg(externo_id) AS cuentas
           FROM conductor_externo
          WHERE sistema = 'bolt' AND conductor_id IS NOT NULL
          GROUP BY 1)
       SELECT c.id::text AS id,
              COALESCE(NULLIF(btrim(c.nombre_bolt), ''), btrim(c.nombre || ' ' || COALESCE(c.apellidos, ''))) AS nombre,
              c.empleo_vigente AS en_plantilla,
              (SELECT t.e164 FROM conductor_telefono t
                WHERE t.conductor_id = c.id AND t.vigente_hasta IS NULL
                ORDER BY t.principal DESC, t.vigente_desde DESC LIMIT 1) AS telefono,
              (SELECT pe.tipo FROM conductor_periodo_empleo pe
                WHERE pe.conductor_id = c.id ORDER BY pe.alta DESC LIMIT 1) AS tipo,
              (SELECT to_char(max(pe.baja), 'YYYY-MM-DD') FROM conductor_periodo_empleo pe
                WHERE pe.conductor_id = c.id) AS baja
         FROM conductor c
         JOIN ef ON ef.conductor_id = c.id
        WHERE ef.activo AND NOT c.es_centinela
          AND EXISTS (SELECT 1 FROM conductor_periodo_empleo pe WHERE pe.conductor_id = c.id)
          AND NOT EXISTS (
                SELECT 1 FROM ${TM} m
                 WHERE m.anulado_at IS NULL AND m.tipo = 'presencial'
                   AND (m.conductor_id = c.id OR m.bolt_uuid = ANY (ef.cuentas)))`);
    return r.rows.map(x => ({
      id: x.id, nombre: x.nombre, enPlantilla: !!x.en_plantilla, telefono: x.telefono || null,
      ett: x.tipo === 'ett',
      // La baja solo dice algo de quien ya no está: el que sigue tiene su
      // contrato abierto y la de antes sería de otro periodo.
      baja: x.en_plantilla ? null : (x.baja || null),
    }));
  }

  /**
   * EL CUADRE DE CAJA, de todo lo habido hasta hoy. Son las dos cifras que se
   * miran al abrir:
   *
   *   EFECTIVO ACTUAL     lo que tiene que haber físicamente en el cajón:
   *                       lo cobrado en mano, menos lo devuelto, menos lo que
   *                       salió al banco, a gastos, a caja chica o a nóminas.
   *   PENDIENTE DE COBRO  lo que los conductores deben en total: toda la deuda
   *                       de BOLT menos todo lo recaudado, por la vía que sea.
   *
   * Van juntas y no se suman: una es dinero que está, la otra dinero que falta.
   */
  async function cuadre() {
    const r = await db.consulta(
      `SELECT
         (SELECT COALESCE(sum(importe + ajuste), 0) FROM ${TC}) AS deuda,
         COALESCE(sum(importe) FILTER (WHERE tipo = 'presencial'), 0)        AS presencial,
         COALESCE(sum(importe) FILTER (WHERE tipo = 'nomina'), 0)            AS nomina,
         COALESCE(sum(importe) FILTER (WHERE tipo = 'transferencia'), 0)     AS transferencia,
         COALESCE(sum(importe) FILTER (WHERE tipo = 'remesa'), 0)            AS remesa,
         COALESCE(sum(importe) FILTER (WHERE tipo = 'entrega'), 0)           AS entrega,
         COALESCE(sum(importe) FILTER (WHERE tipo = 'cambio'), 0)            AS cambio,
         COALESCE(sum(importe) FILTER (WHERE tipo = 'salida_banco'), 0)      AS banco,
         COALESCE(sum(importe) FILTER (WHERE tipo = 'salida_gastos'), 0)     AS gastos,
         COALESCE(sum(importe) FILTER (WHERE tipo = 'salida_caja_chica'), 0) AS caja_chica,
         COALESCE(sum(importe) FILTER (WHERE tipo = 'salida_nomina'), 0)     AS nominas_pagadas,
         COALESCE(sum(importe) FILTER (WHERE tipo = 'salida_apertura'), 0)   AS apertura,
         -- Lo que deben los que no tienen ficha, aparte: es la cifra que hay que
         -- mirar aunque no se le pueda reclamar a una nómina.
         (SELECT COALESCE(sum(importe + ajuste), 0) FROM ${TC} WHERE bolt_uuid IS NOT NULL) AS deuda_sin_ficha
       FROM ${TM} WHERE anulado_at IS NULL`);
    const x = r.rows[0];
    const n = k => Number(x[k]) || 0;
    const salidas = n('banco') + n('gastos') + n('caja_chica') + n('nominas_pagadas') + n('apertura');
    const dosDec = v => +v.toFixed(2);
    return {
      // Lo que debe haber en el cajón ahora mismo.
      // El cambio también salió del cajón: si no se resta, la caja dice que tiene
      // un dinero que está en el bolsillo de un conductor.
      efectivo: dosDec(n('presencial') - n('entrega') - n('cambio') - salidas),
      // Lo que queda por cobrarle a la gente, incluido el cambio que se le prestó.
      // La transferencia lo baja y, como la nómina, no toca el cajón: el efectivo
      // de arriba no la lleva.
      // Las remesas pagadas con su efectivo (db/266), como la transferencia.
      pendiente: dosDec(n('deuda') + n('cambio') - (n('presencial') + n('nomina') + n('transferencia') + n('remesa') - n('entrega'))),
      deuda: dosDec(n('deuda')),
      entradas: dosDec(n('presencial')),
      nomina: dosDec(n('nomina')),
      transferencia: dosDec(n('transferencia')),
      remesa: dosDec(n('remesa')),
      devuelto: dosDec(n('entrega')),
      // Cuánto cambio nuestro hay ahora mismo en la calle.
      cambio: dosDec(n('cambio')),
      salidas: dosDec(salidas),
      deudaSinFicha: dosDec(n('deuda_sin_ficha')),
      porSalida: {
        salida_banco: dosDec(n('banco')), salida_gastos: dosDec(n('gastos')),
        salida_caja_chica: dosDec(n('caja_chica')), salida_nomina: dosDec(n('nominas_pagadas')),
        salida_apertura: dosDec(n('apertura')),
      },
    };
  }

  /**
   * Las salidas de caja, las últimas primero. Ya no se cortan por quincena: el
   * dinero del cajón no se reinicia el día 16, y la pregunta que se hace mirando
   * esta lista —"¿de dónde ha salido lo que falta?"— tampoco.
   */
  async function salidas({ limite = 60 } = {}) {
    const r = await db.consulta(
      `SELECT m.id, m.fecha, m.tipo, m.importe, m.observacion, m.anulado_at, m.anulado_motivo,
              u.nombre AS quien, a.nombre AS anulo
         FROM ${TM} m
         LEFT JOIN usuario u ON u.id = m.usuario_id
         LEFT JOIN usuario a ON a.id = m.anulado_por
        -- Una salida de caja no es de nadie: ni ficha NI cuenta de BOLT. Con
        -- solo la ficha entraba aquí lo de las cuentas sin ficha (un descuento
        -- de nómina de 145 € en Madrid; en Barcelona, todo).
        WHERE m.conductor_id IS NULL AND m.bolt_uuid IS NULL
        ORDER BY m.fecha DESC, m.id DESC
        LIMIT $1`, [Math.min(Number(limite) || 60, 500)]);
    return r.rows.map(m => ({
      id: String(m.id), fecha: diaIso(m.fecha), tipo: m.tipo, importe: Number(m.importe),
      observacion: m.observacion || '', quien: m.quien || '¿?',
      anulado: !!m.anulado_at, anuladoMotivo: m.anulado_motivo || '', anuladoPor: m.anulo || '',
    }));
  }

  /**
   * La ficha de un conductor: su histórico entero, quincena a quincena, con los
   * movimientos de cada una. Es lo que se mira antes de cobrarle.
   */
  async function ficha(conductorId) {
    // La clave puede ser un id de la plantilla o el uuid de una cuenta de BOLT
    // sin ficha. Un uuid trae guiones, así que distinguirlos es mirar si es un
    // número.
    const esUuid = !/^\d+$/.test(String(conductorId || '').trim());
    const id = esUuid ? String(conductorId).trim() : Number(conductorId);
    if (!esUuid && (!Number.isInteger(id) || id <= 0)) throw new Error('Falta el conductor');
    if (SOLO_CUENTAS && (!esUuid || !id)) throw new Error('Falta la cuenta de BOLT');
    const col = esUuid ? 'bolt_uuid' : 'conductor_id';

    const [c, cierres, movs] = await Promise.all([
      esUuid
        ? db.consulta(
          `SELECT externo_id AS id, externo_nombre AS conductor, NULL::boolean AS empleo_vigente,
                  NULL::text AS telefono
             FROM conductor_externo WHERE sistema = 'bolt' AND externo_id = $1`, [id])
        : db.consulta(
          `SELECT id, COALESCE(NULLIF(btrim(nombre_bolt), ''), trim(nombre || ' ' || COALESCE(apellidos, ''))) AS conductor, empleo_vigente,
                  (SELECT e164 FROM conductor_telefono t WHERE t.conductor_id = c.id
                    AND t.vigente_hasta IS NULL
                    ORDER BY principal DESC NULLS LAST, id LIMIT 1) AS telefono
             FROM conductor c WHERE id = $1`, [id]),
      db.consulta(
        `SELECT anio, mes, quincena, importe, ajuste, ajuste_motivo, origen
           FROM ${TC}
          WHERE ${col} = $1 ORDER BY anio, mes, quincena`, [id]),
      db.consulta(
        `SELECT m.id, m.fecha, m.tipo, m.importe, m.desglose, m.observacion, m.creado_at,
                m.anulado_at, m.anulado_motivo,
                -- Por la fila entera y no por la columna: así la ficha se sigue
                -- abriendo antes de aplicar db/208, cuando aún no existe.
                to_jsonb(m) ->> 'referencia' AS referencia,
                u.nombre AS quien, a.nombre AS anulo
           FROM ${TM} m
           LEFT JOIN usuario u ON u.id = m.usuario_id
           LEFT JOIN usuario a ON a.id = m.anulado_por
          WHERE m.${col} = $1 ORDER BY m.fecha DESC, m.id DESC`, [id]),
    ]);
    if (!c.rows[0]) throw new Error('Ese conductor no existe');

    const movimientos = movs.rows.map(m => ({
      id: String(m.id), fecha: String(m.fecha).slice(0, 10) === 'Invalid' ? null : diaIso(m.fecha),
      tipo: m.tipo, importe: Number(m.importe), desglose: m.desglose || null,
      observacion: m.observacion || '', referencia: m.referencia || '', quien: m.quien || '¿?',
      creadoAt: m.creado_at,
      anulado: !!m.anulado_at, anuladoMotivo: m.anulado_motivo || '', anuladoPor: m.anulo || '',
    }));

    // Todas las quincenas que tienen algo, de la más nueva a la más vieja, con su
    // deuda y sus movimientos dentro.
    const clave = q => `${q.anio}-${q.mes}-${q.quincena}`;
    const mapa = new Map();
    const meter = q => {
      const k = clave(q);
      if (!mapa.has(k)) mapa.set(k, { ...q, etiqueta: etiquetaQuincena(q), corta: cortaQuincena(q),
        deuda: 0, bolt: 0, ajuste: 0, ajusteMotivo: '', movimientos: [] });
      return mapa.get(k);
    };
    cierres.rows.forEach(x => {
      const q = { anio: x.anio, mes: x.mes, quincena: x.quincena };
      const f = meter(q);
      f.deuda = Number(x.importe) + (Number(x.ajuste) || 0);
      f.bolt = Number(x.importe);
      f.ajuste = Number(x.ajuste) || 0;
      f.ajusteMotivo = x.ajuste_motivo || '';
      // De dónde sale la cifra: 'informe' es el de Bolt Fleet (db/324), la buena.
      f.origen = x.origen || '';
    });
    movimientos.forEach(m => { if (m.fecha) meter(quincenaDe(m.fecha)).movimientos.push(m); });

    const lista = [...mapa.values()].sort((a, b) =>
      (b.anio - a.anio) || (b.mes - a.mes) || (b.quincena - a.quincena));

    // El saldo se acumula de lo VIEJO a lo nuevo, así que se recorre al revés y
    // luego se le da la vuelta: cada quincena enseña el saldo con el que se cierra.
    let acumulado = 0;
    [...lista].reverse().forEach(q => {
      const vivos = q.movimientos.filter(m => !m.anulado);
      q.presencial = +vivos.filter(m => m.tipo === 'presencial').reduce((a, m) => a + m.importe, 0).toFixed(2);
      q.nomina = +vivos.filter(m => m.tipo === 'nomina').reduce((a, m) => a + m.importe, 0).toFixed(2);
      q.transferencia = +vivos.filter(m => m.tipo === 'transferencia').reduce((a, m) => a + m.importe, 0).toFixed(2);
      q.remesa = +vivos.filter(m => m.tipo === 'remesa').reduce((a, m) => a + m.importe, 0).toFixed(2);
      q.entrega = +vivos.filter(m => m.tipo === 'entrega').reduce((a, m) => a + m.importe, 0).toFixed(2);
      // El cambio va APARTE de lo entregado, no restandolo. Es dinero nuestro que
      // se le presta: sube lo que debe sin tocar lo que ha traido. Metido dentro
      // de `recaudado` la ficha ensenaria "entregado 300" a quien entrego 500 y se
      // llevo 200 de suelto, que es mentira por los dos lados.
      q.cambio = +vivos.filter(m => m.tipo === 'cambio').reduce((a, m) => a + m.importe, 0).toFixed(2);
      q.recaudado = +(q.presencial + q.nomina + q.transferencia + q.remesa - q.entrega).toFixed(2);
      acumulado = +(acumulado + q.deuda + q.cambio - q.recaudado).toFixed(2);
      q.saldo = acumulado;
    });

    return {
      conductor: { id: String(c.rows[0].id), nombre: c.rows[0].conductor,
        telefono: c.rows[0].telefono || '', enPlantilla: !!c.rows[0].empleo_vigente,
        sinFicha: esUuid },
      quincenas: lista,
      total: {
        deuda: +lista.reduce((a, q) => a + q.deuda, 0).toFixed(2),
        recaudado: +lista.reduce((a, q) => a + q.recaudado, 0).toFixed(2),
        cambio: +lista.reduce((a, q) => a + q.cambio, 0).toFixed(2),
        pendiente: acumulado,
      },
    };
  }

  // Más de una semana sin pasar por ventanilla es lo que se considera ir con
  // retraso. Sale de cómo se entrega de verdad: los recibos van de semana en
  // semana, así que ocho días ya es haberse saltado una vuelta.
  const DIAS_REZAGADO = 7;

  /** Hoy en Madrid, "AAAA-MM-DD". */
  const hoyIso = () => new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());

  /**
   * Días enteros entre dos "AAAA-MM-DD".
   *
   * Con Date.UTC a propósito: restar dos fechas locales cruza dos cambios de hora
   * al año y devuelve 6,958 días donde hay 7. En UTC todos los días miden lo
   * mismo y la resta es exacta.
   */
  function diasEntre(desdeIso, hastaIso) {
    const t = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
      return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null; };
    const a = t(desdeIso), b = t(hastaIso);
    if (a == null || b == null) return null;
    return Math.round((b - a) / 86400000);
  }

  /** Las fechas de PostgreSQL a "AAAA-MM-DD" por sus componentes locales. */
  function diaIso(v) {
    if (!v) return null;
    const dd = n => String(n).padStart(2, '0');
    if (v instanceof Date) {
      return Number.isNaN(v.getTime()) ? null
        : `${v.getFullYear()}-${dd(v.getMonth() + 1)}-${dd(v.getDate())}`;
    }
    // Una cadena se lee POR COMPONENTES, nunca con new Date(). Dos motivos:
    //   · "10/09/2026" es el 10 de septiembre aquí y el 9 de octubre para
    //     new Date(), que la lee a la inglesa. El calendario de la casa escribe
    //     justo en ese formato, así que sin esto un recibo del día 10 entraría
    //     con fecha de octubre y caería en otra quincena.
    //   · new Date('2026-09-10') es medianoche UTC, que en Madrid es el día 9.
    const s = String(v).trim();
    let m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);          // dd/mm/aaaa
    if (m) return `${m[3]}-${dd(+m[2])}-${dd(+m[1])}`;
    m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);                             // aaaa-mm-dd
    if (m) return `${m[1]}-${dd(+m[2])}-${dd(+m[3])}`;
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null
      : `${d.getFullYear()}-${dd(d.getMonth() + 1)}-${dd(d.getDate())}`;
  }

  /** Los conductores a los que se les puede cobrar, para el desplegable. */
  async function candidatos() {
    // Barcelona: las cuentas de BOLT de su empresa. Las desactivadas solo si ya
    // tienen algo apuntado (para poder cobrarles lo que se dejaron).
    if (SOLO_CUENTAS) {
      const s = await db.consulta(
        `SELECT s.externo_id AS id,
                COALESCE(s.externo_nombre, 'Cuenta de BOLT ' || left(s.externo_id, 8)) AS conductor,
                (s.estado_externo IS DISTINCT FROM 'deactivated') AS activa
           FROM (${CUENTAS_SEDE}) s
          WHERE s.estado_externo IS DISTINCT FROM 'deactivated'
             OR EXISTS (SELECT 1 FROM ${TC} r WHERE r.bolt_uuid = s.externo_id)
             OR EXISTS (SELECT 1 FROM ${TM} m WHERE m.bolt_uuid = s.externo_id)
          ORDER BY 2`);
      return s.rows.map(x => ({ id: String(x.id), nombre: x.conductor, enPlantilla: !!x.activa }));
    }
    const r = await db.consulta(
      `SELECT c.id, COALESCE(NULLIF(btrim(c.nombre_bolt), ''), trim(c.nombre || ' ' || COALESCE(c.apellidos, ''))) AS conductor, c.empleo_vigente
         FROM conductor c WHERE NOT c.es_centinela
          AND (c.empleo_vigente OR EXISTS (SELECT 1 FROM ${TC} r WHERE r.conductor_id = c.id)
               OR EXISTS (SELECT 1 FROM ${TM} m WHERE m.conductor_id = c.id))
        ORDER BY 2`);
    return r.rows.map(x => ({ id: String(x.id), nombre: x.conductor, enPlantilla: !!x.empleo_vigente }));
  }

  // ── ESCRITURA ──────────────────────────────────────────────────────────────
  /**
   * ¿Ya hay una transferencia VIVA con ese ID? Se compara sin mayúsculas ni
   * espacios, como el índice único de db/208: «ES12 34» y «es1234» son la misma.
   */
  const sinEspacios = s => String(s || '').replace(/\s+/g, '').toUpperCase();
  async function transferenciaConId(referencia) {
    const r = await db.consulta(
      `SELECT m.id, m.fecha, m.importe,
              COALESCE(NULLIF(btrim(c.nombre_bolt), ''), trim(c.nombre || ' ' || COALESCE(c.apellidos, '')),
                       e.externo_nombre) AS conductor
         FROM ${TM} m
         LEFT JOIN conductor c ON c.id = m.conductor_id
         LEFT JOIN conductor_externo e ON e.sistema = 'bolt' AND e.externo_id = m.bolt_uuid
        WHERE m.tipo = 'transferencia' AND m.anulado_at IS NULL
          AND upper(regexp_replace(m.referencia, '[[:space:]]', '', 'g')) = $1
        LIMIT 1`, [sinEspacios(referencia)]);
    return r.rows[0] || null;
  }

  /** ¿Está aplicada db/208? Sin su columna no se puede guardar el ID. */
  async function hayReferencia() {
    const r = await db.consulta(
      `SELECT 1 FROM pg_attribute
        WHERE attrelid = to_regclass('${TM}') AND attname = 'referencia' AND NOT attisdropped`);
    return r.rows.length > 0;
  }

  /**
   * Apunta una entrega de dinero. `desglose` solo en lo presencial, y su recuento
   * tiene que CUADRAR con el importe: un recibo cuyo total no sale de sus billetes
   * es un recibo que alguien tendrá que explicar.
   *
   * Una TRANSFERENCIA lleva `referencia`, el ID de la transferencia: obligatorio,
   * y una transferencia viva con ese mismo ID no deja apuntar otra. Lo vuelve a
   * mirar la base (db/208), por si dos personas la apuntan a la vez.
   */
  async function anotar({ conductorId, fecha, tipo, importe, desglose, observacion, referencia, usuarioId, recibidoPor = null } = {}) {
    const { id, colPersona, obs, dia, ref, centimos, limpio } =
      await comprobarAnotacion({ conductorId, fecha, tipo, importe, desglose, observacion, referencia });

    const valores = [id, dia, tipo, (centimos / 100).toFixed(2), limpio ? JSON.stringify(limpio) : null,
      obs.slice(0, 255) || null, usuarioId || null];
    let r;
    try {
      // La columna `referencia` solo se nombra si hay transferencia: así lo demás
      // se sigue apuntando igual antes de aplicar db/208.
      r = ref
        ? await db.consulta(
          `INSERT INTO ${TM} (${colPersona}, fecha, tipo, importe, desglose, observacion, usuario_id, referencia)
           VALUES ($1, $2::date, $3, $4, $5, $6, $7, $8) RETURNING id`, [...valores, ref])
        : await db.consulta(
          `INSERT INTO ${TM} (${colPersona}, fecha, tipo, importe, desglose, observacion, usuario_id)
           VALUES ($1, $2::date, $3, $4, $5, $6, $7) RETURNING id`, valores);
    } catch (e) {
      // Dos personas apuntando la misma transferencia a la vez: la segunda la
      // para el índice único de db/208.
      if (e.code === '23505' && ref) throw new Error(`Esa transferencia (ID ${ref}) ya está apuntada.`);
      throw e;
    }
    // QUIÉN LO RECIBIÓ (db/314): aparte, para que lo de antes de la migración se siga apuntando igual.
    if (recibidoPor) await db.consulta(`UPDATE ${TM} SET recibido_por = $2 WHERE id = $1`, [r.rows[0].id, Number(recibidoPor)]);
    return { id: String(r.rows[0].id), importe: +(centimos / 100).toFixed(2), fecha: dia, tipo, referencia: ref, recibidoPor: recibidoPor ? String(recibidoPor) : null };
  }

  /**
   * TODO LO QUE `anotar` COMPRUEBA ANTES DE ESCRIBIR, sin escribir nada (la IA,
   * etapa 2, db/328: prepara el cobro, se lo enseña a la persona y solo lo apunta
   * cuando ella lo confirma). Las mismas reglas, en el mismo orden y con los
   * mismos mensajes, porque `anotar` las pasa por aquí. → los valores ya
   * normalizados: { def, id, colPersona, obs, dia, ref, centimos, limpio }.
   */
  async function comprobarAnotacion({ conductorId, fecha, tipo, importe, desglose, observacion, referencia } = {}) {
    const def = TIPO(tipo);
    if (!def) throw new Error('Ese tipo de movimiento no existe');

    // Lo de un conductor lleva conductor; una salida de caja, no. En Barcelona el
    // conductor es su cuenta de BOLT, y tiene que ser de la empresa de la sede.
    let id = null;
    if (def.conductor) {
      if (SOLO_CUENTAS) {
        id = String(conductorId || '').trim();
        if (!id) throw new Error('Falta la cuenta de BOLT');
        const ok = await db.consulta(`SELECT 1 FROM (${CUENTAS_SEDE}) s WHERE s.externo_id = $1`, [id]);
        if (!ok.rows.length) throw new Error('Esa cuenta de BOLT no es de esta sede');
      } else {
        id = Number(conductorId);
        if (!Number.isInteger(id) || id <= 0) throw new Error('Falta el conductor');
      }
    }
    // A qué columna va la persona: la ficha en Madrid, la cuenta en Barcelona.
    const colPersona = SOLO_CUENTAS ? 'bolt_uuid' : 'conductor_id';
    const obs = (observacion || '').trim();
    if (!def.conductor && !obs) {
      throw new Error('Di a qué va ese dinero: una salida de caja sin explicación no vale.');
    }
    const dia = diaIso(fecha) || diaIso(new Date());
    if (dia > diaIso(new Date())) throw new Error('No se puede apuntar dinero con fecha futura');

    let ref = null;
    if (def.referencia) {
      ref = String(referencia || '').trim().replace(/\s+/g, ' ');
      if (!ref) throw new Error('Falta el ID de la transferencia: es obligatorio, y es lo que se busca en el extracto del banco.');
      if (ref.length > 100) throw new Error('El ID de la transferencia es demasiado largo (100 caracteres como mucho).');
      if (!(await hayReferencia())) {
        throw new Error('Para apuntar transferencias falta aplicar la migración db/208 en /migraciones.');
      }
      const ya = await transferenciaConId(ref);
      if (ya) {
        throw new Error(`Esa transferencia (ID ${ref}) ya está apuntada: ${(Number(ya.importe)).toFixed(2).replace('.', ',')} € ` +
          `a ${ya.conductor || 'otro conductor'} el ${String(diaIso(ya.fecha) || '').split('-').reverse().join('/')}. ` +
          'Si aquella estaba mal, anúlala primero.');
      }
    }

    let centimos, limpio = null;
    if (def.cuenta) {
      const cuenta = cuentaDesglose(desglose);
      limpio = cuenta.desglose;
      // Si vino el desglose, MANDA él: es lo que se contó encima de la mesa.
      // Si no vino (un ingreso viejo que se apunta sin recibo), vale el importe.
      centimos = cuenta.centimos > 0 ? cuenta.centimos : aCentimos(importe);
      if (cuenta.centimos > 0 && importe != null && String(importe).trim() !== '' &&
          aCentimos(importe) !== cuenta.centimos) {
        throw new Error(`El recuento suma ${(cuenta.centimos / 100).toFixed(2)} € y el importe dice ` +
          `${(aCentimos(importe) / 100).toFixed(2)} €. Cuadra los billetes antes de guardar.`);
      }
    } else {
      centimos = aCentimos(importe);
    }
    if (centimos <= 0) throw new Error('El importe tiene que ser mayor que cero');
    return { def, id, colPersona, obs, dia, ref, centimos, limpio };
  }

  /**
   * UN MOVIMIENTO, para enseñarlo antes de anularlo (la IA, etapa 2): qué es, de
   * cuánto, de quién y si ya está anulado. Solo lee. → null si no existe.
   */
  async function movimientoPorId(movimientoId) {
    const n = Number(movimientoId);
    if (!Number.isSafeInteger(n) || n <= 0) return null;
    const r = await db.consulta(
      `SELECT m.id, to_char(m.fecha, 'YYYY-MM-DD') AS fecha, m.tipo, m.importe, m.observacion,
              m.anulado_at IS NOT NULL AS anulado, to_jsonb(m) ->> 'referencia' AS referencia,
              m.${SOLO_CUENTAS ? 'bolt_uuid' : 'conductor_id'}::text AS persona,
              COALESCE(${SOLO_CUENTAS ? 'NULL::text' : `NULLIF(btrim(c.nombre_bolt), ''), trim(c.nombre || ' ' || COALESCE(c.apellidos, ''))`},
                       e.externo_nombre) AS conductor
         FROM ${TM} m
         ${SOLO_CUENTAS ? '' : 'LEFT JOIN conductor c ON c.id = m.conductor_id'}
         LEFT JOIN conductor_externo e ON e.sistema = 'bolt' AND e.externo_id = m.bolt_uuid
        WHERE m.id = $1`, [n]);
    const x = r.rows[0];
    if (!x) return null;
    return { id: String(x.id), fecha: x.fecha, tipo: x.tipo, importe: Number(x.importe), observacion: x.observacion || '',
      anulado: !!x.anulado, referencia: x.referencia || '', persona: x.persona || null, conductor: x.conductor || null };
  }

  /** ¿Es el movimiento de una remesa? (db/266). Sin la tabla, o en otra sede, no. */
  async function esDeRemesa(movimientoId) {
    try {
      const r = await db.consulta(`SELECT tipo FROM ${TM} WHERE id = $1`, [Number(movimientoId)]);
      return !!r.rows[0] && r.rows[0].tipo === 'remesa';
    } catch (_) { return false; }
  }

  /** Anula un movimiento. No se borra: el dinero deja rastro o no vale de nada. */
  async function anular(movimientoId, { usuarioId, motivo } = {}) {
    const m = (motivo || '').trim();
    if (!m) throw new Error('Hace falta decir por qué se anula: es dinero.');
    const r = await db.consulta(
      `UPDATE ${TM}
          SET anulado_at = now(), anulado_por = $2, anulado_motivo = $3
        WHERE id = $1 AND anulado_at IS NULL RETURNING id`,
      [Number(movimientoId), usuarioId || null, m.slice(0, 255)]);
    if (!r.rows[0]) throw new Error('Ese movimiento no existe o ya estaba anulado');
    return { anulado: String(r.rows[0].id) };
  }

  /**
   * Pone (o corrige) la deuda de una quincena. Se PISA la cifra anterior en vez
   * de sumarla: el cierre de BOLT se vuelve a cargar a menudo y sumar dos cargas
   * duplicaría la deuda de todo el mundo en silencio.
   */
  async function guardarCierre({ conductorId, anio, mes, quincena, importe, origen, usuarioId } = {}) {
    sinHistoricoAMano('teclear un cierre a mano');
    const id = Number(conductorId);
    if (!Number.isInteger(id) || id <= 0) throw new Error('Falta el conductor');
    const q = quincenaValida({ anio, mes, quincena });
    if (q.anio !== Number(anio) || q.mes !== Number(mes) || q.quincena !== Number(quincena)) {
      throw new Error('Esa quincena no es válida');
    }
    exigeAntesDelCorte(q, 'teclear un importe a mano');
    const centimos = aCentimos(importe);
    const r = await db.consulta(
      `INSERT INTO ${TC} (conductor_id, anio, mes, quincena, importe, origen, usuario_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       -- El índice es PARCIAL (WHERE conductor_id IS NOT NULL): sin repetir aquí
       -- su condición, Postgres no encuentra a qué índice agarrarse y la escritura
       -- entera falla con "no unique or exclusion constraint matching".
       ON CONFLICT (conductor_id, anio, mes, quincena) WHERE conductor_id IS NOT NULL DO UPDATE
          SET importe = EXCLUDED.importe, origen = EXCLUDED.origen,
              usuario_id = EXCLUDED.usuario_id, actualizado_at = now()
       RETURNING id, importe`,
      [id, q.anio, q.mes, q.quincena, (centimos / 100).toFixed(2),
        origen === 'importado' ? 'importado' : 'manual', usuarioId || null]);
    return { id: String(r.rows[0].id), importe: Number(r.rows[0].importe) };
  }

  /**
   * EL EFECTIVO DE UNA QUINCENA SEGÚN BOLT, sin tocar nada: cuánto dinero en mano
   * cobró cada conductor. Es lo que se propone congelar como deuda.
   *
   * Va por `creado_ts` como la ingesta, y en hora de Madrid: una carrera de las
   * 00:30 del día 16 es de la segunda quincena, no de la primera.
   */
  async function efectivoBolt(q) {
    const { desde, hasta } = rangoQuincena(q);
    return efectivoEntre(desde, hasta);
  }

  /** Lo cobrado en efectivo en BOLT del día `desde` al `hasta` (las dos incluidas), por cuenta o por conductor. */
  async function efectivoEntre(desde, hasta) {
    // Se agrupa por CUENTA de BOLT y no por conductor: hay cuentas que rodaron y
    // cobraron en efectivo sin estar enlazadas con nadie de la plantilla, y esas
    // eran justo las que se perdían en silencio. Cada una trae su conductor si lo
    // tiene, y si no, su nombre de BOLT.
    // LA FÓRMULA, LA DE BOLT FLEET (11/12/2026, services/repo/efectivoBolt.js):
    // los terminados en efectivo por el día de su hora de FIN (el informe cuenta
    // por la tarifa final) y, restando, el descuento de los pedidos que canceló el
    // pasajero. La ventana por `creado_ts` (dos días antes) es solo para que la
    // consulta use el índice: un viaje acaba como mucho horas después de pedirse.
    const r = await db.consulta(
      `SELECT o.driver_uuid::text AS uuid, e.conductor_id, e.externo_nombre,
              count(*) FILTER (WHERE o.estado = 'finished')::int AS viajes,
              sum(${EF.efectivoDe('o')})::numeric(12,2) AS efectivo
         FROM ${ORDENES.tabla} o
         LEFT JOIN conductor_externo e ON e.sistema = 'bolt' AND e.externo_id = o.driver_uuid::text
        WHERE ${EF.cuentaDe('o')}
          AND o.creado_ts >= ($1::date - 2)::timestamp AT TIME ZONE 'Europe/Madrid'
          AND o.creado_ts <  ($2::date + 1)::timestamp AT TIME ZONE 'Europe/Madrid'
          AND ${EF.diaDe('o')} BETWEEN $1::date AND $2::date
          ${ORDENES.filtro}
        GROUP BY 1, 2, 3
        HAVING sum(${EF.efectivoDe('o')}) > 0`,
      [desde, hasta]);

    // Varias cuentas del mismo conductor se suman en una sola línea suya.
    const porConductor = new Map();
    const sinFicha = [];
    r.rows.forEach(x => {
      const importe = Number(x.efectivo);
      // Sin fichas (Barcelona), cada línea es su cuenta aunque esté enlazada.
      if (x.conductor_id && !SOLO_CUENTAS) {
        const k = String(x.conductor_id);
        const a = porConductor.get(k) || { conductorId: k, viajes: 0, importe: 0 };
        a.viajes += x.viajes; a.importe = +(a.importe + importe).toFixed(2);
        porConductor.set(k, a);
      } else {
        sinFicha.push({ boltUuid: x.uuid, nombre: x.externo_nombre || ('Cuenta ' + x.uuid.slice(0, 8)),
          viajes: x.viajes, importe });
      }
    });
    return [...porConductor.values(), ...sinFicha];
  }

  /**
   * PARA EL EXCEL DE LO QUE DEBE CADA UNO (24/11/2026, Barcelona). Lo que el
   * cuadro da sumado, quincena a quincena: el efectivo de BOLT de cada persona
   * en cada cierre (con su ajuste). `quien` es la misma clave que el cuadro (la
   * ficha o, sin ficha, la cuenta de BOLT).
   */
  async function cierresPorQuincena() {
    const r = await db.consulta(`
      SELECT COALESCE(conductor_id::text, bolt_uuid) AS quien, anio, mes, quincena,
             sum(importe + ajuste)::float AS bolt
        FROM ${TC}
       WHERE conductor_id IS NOT NULL OR bolt_uuid IS NOT NULL
       GROUP BY 1, 2, 3, 4
       ORDER BY 2, 3, 4`);
    return r.rows;
  }

  /** Lo que nos han dado, apunte a apunte y sin anulados (el mismo Excel). */
  async function movimientosVigentes() {
    const r = await db.consulta(`
      SELECT to_char(m.fecha, 'YYYY-MM-DD') AS fecha, m.tipo, m.importe::float AS importe,
             m.observacion, m.referencia,
             COALESCE(NULLIF(btrim(c.nombre_bolt), ''), btrim(c.nombre || ' ' || COALESCE(c.apellidos, '')),
                      e.externo_nombre, 'Cuenta de BOLT ' || left(m.bolt_uuid, 8)) AS conductor
        FROM ${TM} m
        LEFT JOIN conductor c ON c.id = m.conductor_id
        LEFT JOIN conductor_externo e ON e.sistema = 'bolt' AND e.externo_id = m.bolt_uuid
       WHERE m.anulado_at IS NULL
       ORDER BY m.fecha, m.id`);
    return r.rows;
  }

  /**
   * POR FECHAS, DE X A Y (23/11/2026, Camilo: «en Barcelona la recaudación se
   * pueda elegir de fecha X a fecha Y, para elegir los montos correspondientes
   * por rango de fechas, solo en Barcelona»). Una consulta, no un cierre: no
   * congela nada ni toca las quincenas. Por cada persona (su cuenta de BOLT en
   * Barcelona), en esos días:
   *   cobrado    lo cobrado en efectivo en BOLT (sus pedidos, como el cierre);
   *   entregado  lo que bajó lo que debe: en mano, nómina, transferencia, remesa;
   *   dado       lo que se le dio: cambio y devoluciones;
   *   diferencia cobrado + dado − entregado (lo que quedó sin entregar de esos días).
   * Desde el corte de la sede y hasta hoy; como mucho, un año.
   */
  async function porFechas({ desde, hasta } = {}) {
    const d = diaIso(desde), h = diaIso(hasta);
    if (!d || !h) throw new Error('Elige las dos fechas: desde y hasta');
    if (h < d) throw new Error('La fecha «hasta» no puede ser anterior a «desde»');
    const hoy = diaIso(new Date());
    if (d > hoy) throw new Error('Las fechas no pueden ser futuras');
    const corte = rangoQuincena(CORTE).desde;
    if (h < corte) throw new Error(`Aquí no hay nada antes del ${corte.split('-').reverse().join('/')}`);
    const ini = d < corte ? corte : d, fin = h > hoy ? hoy : h;
    if (diasEntre(ini, fin) > 370) throw new Error('Como mucho, un año de una vez');
    const colPersona = SOLO_CUENTAS ? 'bolt_uuid' : 'conductor_id';
    const BAJA = TIPOS.filter(t => t.conductor && t.deuda > 0).map(t => t.codigo);
    const SUBE = TIPOS.filter(t => t.conductor && t.deuda < 0).map(t => t.codigo);
    const [cobros, movs, nombres] = await Promise.all([
      efectivoEntre(ini, fin),
      db.consulta(
        `SELECT ${colPersona}::text AS persona,
                sum(importe) FILTER (WHERE tipo = ANY($3::text[]))::numeric(12,2) AS entregado,
                sum(importe) FILTER (WHERE tipo = ANY($4::text[]))::numeric(12,2) AS dado,
                count(*) FILTER (WHERE tipo = ANY($3::text[]))::int AS entregas
           FROM ${TM}
          WHERE anulado_at IS NULL AND ${colPersona} IS NOT NULL AND fecha BETWEEN $1::date AND $2::date
          GROUP BY 1`, [ini, fin, BAJA, SUBE]),
      SOLO_CUENTAS
        ? db.consulta(`SELECT externo_id AS id, externo_nombre AS nombre FROM (${CUENTAS_SEDE}) s`)
        : db.consulta(`SELECT id::text AS id, btrim(nombre || ' ' || COALESCE(apellidos, '')) AS nombre FROM conductor`),
    ]);
    const nombreDe = new Map(nombres.rows.map(x => [String(x.id), x.nombre]));
    const filas = new Map();
    const fila = id => {
      if (!filas.has(id)) filas.set(id, { id, nombre: nombreDe.get(id) || ('Cuenta ' + id.slice(0, 8)), viajes: 0, cobrado: 0, entregado: 0, dado: 0, entregas: 0 });
      return filas.get(id);
    };
    cobros.forEach(x => {
      const f = fila(String(x.boltUuid || x.conductorId));
      if (x.nombre && !nombreDe.get(f.id)) f.nombre = x.nombre;
      f.viajes += x.viajes; f.cobrado = +(f.cobrado + x.importe).toFixed(2);
    });
    movs.rows.forEach(x => {
      const f = fila(String(x.persona));
      f.entregado = +Number(x.entregado || 0).toFixed(2);
      f.dado = +Number(x.dado || 0).toFixed(2);
      f.entregas = x.entregas;
    });
    const lista = [...filas.values()]
      .map(f => ({ ...f, diferencia: +(f.cobrado + f.dado - f.entregado).toFixed(2) }))
      .filter(f => f.cobrado || f.entregado || f.dado)
      .sort((a, b) => b.diferencia - a.diferencia || String(a.nombre).localeCompare(String(b.nombre), 'es'));
    const suma = k => +lista.reduce((t, f) => t + f[k], 0).toFixed(2);
    return {
      desde: ini, hasta: fin, recortado: ini !== d || fin !== h,
      filas: lista,
      total: { viajes: lista.reduce((t, f) => t + f.viajes, 0), cobrado: suma('cobrado'), entregado: suma('entregado'), dado: suma('dado'), diferencia: suma('diferencia') },
    };
  }

  // ── LAS PIEZAS QUE COMPARTEN EL CÁLCULO Y EL INFORME ───────────────────────

  /**
   * RED DE SEGURIDAD. Una cuenta sin enlazar cuyo nombre es EL MISMO que el de
   * alguien de la plantilla casi siempre es esa persona con el enlace sin hacer;
   * darla de alta por su cuenta le apuntaría la deuda DOS VECES, una por su ficha
   * y otra por su cuenta. Se deja fuera y se avisa para que alguien enlace la
   * cuenta, que es el arreglo de verdad.
   *
   * La plantilla sirve además para los nombres. Sin fichas (Barcelona) no hay a
   * quién parecerse: la de Madrid sacaría como «sospechosa» a cualquier cuenta de
   * Barcelona con un nombre igual.
   *
   * `lista`: líneas como las de efectivoEntre ({ conductorId } o { boltUuid, nombre },
   * con su importe). A cada una le pone su `clave`: la ficha si la tiene, y si no
   * su cuenta de BOLT.
   */
  async function separarSospechosas(lista) {
    const conductores = SOLO_CUENTAS ? [] : (await db.consulta(
      `SELECT id, COALESCE(NULLIF(btrim(nombre_bolt), ''), trim(nombre || ' ' || COALESCE(apellidos, ''))) AS n
         FROM conductor WHERE TRUE${await sedeFicha.deMadrid('conductor')}`)).rows;
    const nombres = new Map(conductores.map(x => [String(x.id), x.n]));
    const llave = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
      .toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
    const porNombre = new Map();
    conductores.forEach(c => { const k = llave(c.n); porNombre.set(k, porNombre.has(k) ? null : c); });
    const sospechosas = [];
    lista.forEach(c => { c.clave = c.conductorId || c.boltUuid; });
    const seguras = lista.filter(c => {
      if (!c.boltUuid) return true;
      const p = porNombre.get(llave(c.nombre));
      if (p) { sospechosas.push({ ...c, pareceA: p.n, conductorId: String(p.id) }); return false; }
      return true;
    });
    return { seguras, sospechosas, nombres };
  }

  /**
   * Escribe el importe de una línea en el cierre de la quincena, PISANDO el que
   * hubiera (nunca sumando) y sin tocar su ajuste. Dos índices únicos, uno por
   * ficha y otro por cuenta: el ON CONFLICT tiene que apuntar al que toca.
   */
  async function escribirCierre(cli, q, c, origen, usuarioId) {
    const [col, id] = c.conductorId ? ['conductor_id', c.conductorId] : ['bolt_uuid', c.boltUuid];
    await cli.query(
      `INSERT INTO ${TC} (${col}, anio, mes, quincena, importe, origen, usuario_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (${col}, anio, mes, quincena) WHERE ${col} IS NOT NULL
       DO UPDATE SET importe = EXCLUDED.importe, origen = EXCLUDED.origen,
                     usuario_id = EXCLUDED.usuario_id, actualizado_at = now()`,
      [id, q.anio, q.mes, q.quincena, c.importe.toFixed(2), origen, usuarioId || null]);
  }

  // ── EL INFORME DE BOLT FLEET (db/324) ──────────────────────────────────────
  // Ver INFORME_COLUMNAS arriba: cuando una quincena termina, su deuda es el
  // «Efectivo recaudado» del informe «Ingresos por conductor» de Bolt Fleet.

  // Un candado por sede para escribir cierres: la subida del informe y el
  // recálculo (el del botón y el del cron) no se pisan.
  const LLAVE_CIERRE = `recaudacion-cierre:${cfg.sede}`;
  const SEDE_NOMBRE = cfg.sede.charAt(0).toUpperCase() + cfg.sede.slice(1);
  const ddmm = iso => String(iso).split('-').reverse().join('/');
  const diaSiguiente = iso => new Date(Date.parse(iso + 'T12:00:00Z') + 864e5).toISOString().slice(0, 10);
  // Antes de aplicar db/324 la tabla no existe: no hay informes y todo sigue como antes.
  const sinTabla = e => e && e.code === '42P01';

  /** El informe que manda en una quincena (el último subido), o null. */
  async function informeVigente(q) {
    try {
      const r = await db.consulta(
        `SELECT i.id, i.fichero, i.personas, i.total::float AS total, i.total_erp::float AS total_erp,
                i.detalle, i.hecho_at, u.nombre AS quien
           FROM recaudacion_informe i
           LEFT JOIN usuario u ON u.id = i.usuario_id
          WHERE i.sede = $1 AND i.anio = $2 AND i.mes = $3 AND i.quincena = $4
          ORDER BY i.hecho_at DESC, i.id DESC LIMIT 1`,
        [cfg.sede, q.anio, q.mes, q.quincena]);
      return r.rows[0] || null;
    } catch (e) { if (sinTabla(e)) return null; throw e; }
  }

  /** Lo mismo dentro de una transacción, sin romperla si la tabla aún no existe. */
  async function hayInforme(cli, q) {
    const t = await cli.query(`SELECT to_regclass('public.recaudacion_informe') IS NOT NULL AS hay`);
    if (!t.rows[0].hay) return false;
    const r = await cli.query(
      `SELECT 1 FROM recaudacion_informe WHERE sede = $1 AND anio = $2 AND mes = $3 AND quincena = $4 LIMIT 1`,
      [cfg.sede, q.anio, q.mes, q.quincena]);
    return r.rows.length > 0;
  }

  /** Lo que devuelve el cálculo de una quincena que ya cerró el informe: nada que cambiar. */
  const cerradaConInforme = (q, inf) => ({
    quincena: { ...q, etiqueta: etiquetaQuincena(q) },
    conductores: inf ? inf.personas : 0,
    total: inf ? +Number(inf.total).toFixed(2) : 0,
    nuevos: [], cambios: [], sospechosas: [], sinFicha: 0,
    informe: inf ? { hechoAt: inf.hecho_at, quien: inf.quien || '' } : true,
  });

  /** Lo que tiene que haber guardado en una quincena cerrada con su informe, por clave. */
  function esperadoDelInforme(inf) {
    const m = new Map();
    ((inf.detalle || {}).filas || []).forEach(f => {
      if (!f.clave || f.fuera) return;
      m.set(String(f.clave), +((m.get(String(f.clave)) || 0) + Math.max(0, Number(f.recaudado) || 0)).toFixed(2));
    });
    return m;
  }

  /**
   * Las quincenas que se pueden cerrar con el informe —las terminadas desde el
   * corte, de la más nueva a la más vieja, doce como mucho— y de cada una si ya
   * se cerró, cuándo y quién. Es el desplegable del botón.
   */
  async function quincenasParaInforme() {
    const hoy = hoyIso();
    const lista = quincenasDesdeCorte().filter(q => rangoQuincena(q).hasta < hoy).reverse().slice(0, 12);
    let subidos = [];
    try {
      subidos = (await db.consulta(
        `SELECT DISTINCT ON (i.anio, i.mes, i.quincena) i.anio, i.mes, i.quincena, i.hecho_at,
                i.total::float AS total, i.personas, u.nombre AS quien
           FROM recaudacion_informe i
           LEFT JOIN usuario u ON u.id = i.usuario_id
          WHERE i.sede = $1
          ORDER BY i.anio, i.mes, i.quincena, i.hecho_at DESC, i.id DESC`, [cfg.sede])).rows;
    } catch (e) { if (!sinTabla(e)) throw e; }
    const clave = q => `${q.anio}-${q.mes}-${q.quincena}`;
    const porQ = new Map(subidos.map(s => [clave(s), s]));
    return lista.map(q => {
      const s = porQ.get(clave(q));
      return {
        ...q, etiqueta: etiquetaQuincena(q), ...rangoQuincena(q),
        informe: s ? { hechoAt: s.hecho_at, quien: s.quien || '', total: s.total, personas: s.personas } : null,
      };
    });
  }

  /**
   * CERRAR UNA QUINCENA CON EL INFORME DE BOLT FLEET.
   *
   * `texto` es el CSV «Ingresos por conductor» tal cual sale de Bolt Fleet, de
   * esa quincena exacta y de la empresa de esta sede. Sin `confirmar` no escribe
   * nada: devuelve lo que pasaría (persona a persona, lo que hay y lo que
   * quedaría). Con `confirmar`, en una sola transacción:
   *   · la deuda de cada persona en esa quincena pasa a ser su «Efectivo
   *     recaudado» (origen 'informe'), con la misma red de seguridad que el
   *     cálculo para las cuentas sin enlazar que se parecen a alguien;
   *   · quien tenía deuda en la quincena y no sale en el informe se queda a cero:
   *     el informe es la quincena entera;
   *   · los ajustes no se tocan;
   *   · queda apuntado en `recaudacion_informe` (si se vuelve a subir, manda el
   *     último) y desde entonces el recálculo no toca esa quincena.
   *
   * Solo quincenas TERMINADAS: a medias, Bolt Fleet todavía suma viajes y la
   * cifra se quedaría corta.
   */
  async function importarInforme({ anio, mes, quincena, fichero, texto, usuarioId, confirmar = false } = {}) {
    const q = quincenaValida({ anio, mes, quincena });
    if (q.anio !== Number(anio) || q.mes !== Number(mes) || q.quincena !== Number(quincena)) {
      throw new Error('Elige la quincena del informe');
    }
    const etq = etiquetaQuincena(q);
    if (antesDelCorte(q)) {
      throw new Error(`${etq} es anterior al ${etiquetaQuincena(CORTE)}: ahí la deuda no sale de BOLT y no se cierra con su informe.`);
    }
    const { desde, hasta } = rangoQuincena(q);
    if (hasta >= hoyIso()) {
      throw new Error(`${etq} todavía no ha terminado: Bolt Fleet seguirá sumando viajes hasta el ${ddmm(hasta)}. ` +
        `Súbelo a partir del ${ddmm(diaSiguiente(hasta))}.`);
    }
    const nombreFichero = String(fichero || '').trim().slice(0, 255);
    const rango = rangoDelFichero(nombreFichero);
    if (rango && (rango.desde !== desde || rango.hasta !== hasta)) {
      throw new Error(`Ese informe va del ${ddmm(rango.desde)} al ${ddmm(rango.hasta)}, y ${etq} es del ${ddmm(desde)} ` +
        `al ${ddmm(hasta)}. En Bolt Fleet, saca «Ingresos por conductor» justo de esos días.`);
    }
    if (String(texto || '').length > 3e6) throw new Error('Ese fichero es demasiado grande para ser el informe de una quincena');
    const filas = leerInformeCsv(texto);

    // ¿ES DE ESTA SEDE? Sus cuentas tienen que ser de las empresas de BOLT de
    // aquí: el de la otra empresa cerraría la quincena con la gente equivocada.
    const cuentas = (await db.consulta(
      `SELECT e.externo_id, e.conductor_id::text AS conductor_id, e.externo_nombre, f.sede
         FROM conductor_externo e
         LEFT JOIN flota f ON f.company_id = e.bolt_company_id
        WHERE e.sistema = 'bolt' AND e.externo_id = ANY($1::text[])`, [filas.map(f => f.uuid)])).rows;
    const deOtra = cuentas.filter(c => c.sede && c.sede !== cfg.sede);
    if (deOtra.length) {
      throw new Error(`Este informe no es de ${SEDE_NOMBRE}: ${deOtra.length} de sus cuentas son de la empresa de ` +
        `${deOtra[0].sede.charAt(0).toUpperCase() + deOtra[0].sede.slice(1)}. Sube el de la empresa de ${SEDE_NOMBRE}.`);
    }
    const porUuid = new Map(cuentas.map(c => [c.externo_id, c]));

    // Las líneas, como las del cálculo: varias cuentas de la misma ficha, sumadas.
    // Un «Efectivo recaudado» negativo no es deuda: se queda en cero y se avisa.
    const porConductor = new Map(), sinFicha = [], negativos = [];
    let sinPadron = 0;
    for (const f of filas) {
      if (f.recaudado < -0.005) negativos.push({ conductor: f.nombre || ('Cuenta ' + f.uuid.slice(0, 8)), importe: f.recaudado });
      if (f.recaudado < 0.005) continue;
      const c = porUuid.get(f.uuid);
      if (!c) sinPadron++;
      if (c && c.conductor_id && !SOLO_CUENTAS) {
        const a = porConductor.get(c.conductor_id) || { conductorId: c.conductor_id, importe: 0 };
        a.importe = +(a.importe + f.recaudado).toFixed(2);
        porConductor.set(c.conductor_id, a);
      } else {
        sinFicha.push({ boltUuid: f.uuid, nombre: (c && c.externo_nombre) || f.nombre || ('Cuenta ' + f.uuid.slice(0, 8)), importe: f.recaudado });
      }
    }
    const { seguras, sospechosas, nombres } = await separarSospechosas([...porConductor.values(), ...sinFicha]);

    // Lo que hay ahora en la quincena, con su nombre, para enseñar qué cambia.
    const previos = new Map((await db.consulta(
      `SELECT COALESCE(t.conductor_id::text, t.bolt_uuid) AS quien, t.importe::float AS importe,
              COALESCE(NULLIF(btrim(co.nombre_bolt), ''), NULLIF(btrim(co.nombre || ' ' || COALESCE(co.apellidos, '')), ''),
                       e.externo_nombre, 'Cuenta ' || left(t.bolt_uuid, 8)) AS nombre
         FROM ${TC} t
         LEFT JOIN conductor co ON co.id = t.conductor_id
         LEFT JOIN conductor_externo e ON e.sistema = 'bolt' AND e.externo_id = t.bolt_uuid
        WHERE t.anio = $1 AND t.mes = $2 AND t.quincena = $3`,
      [q.anio, q.mes, q.quincena])).rows.map(x => [String(x.quien), x]));

    const dos = n => +Number(n).toFixed(2);
    const cambios = [];
    let iguales = 0;
    for (const c of seguras) {
      const antes = previos.has(String(c.clave)) ? previos.get(String(c.clave)).importe : 0;
      const conductor = (previos.get(String(c.clave)) || {}).nombre || nombreDe(c, nombres);
      if (Math.abs(antes - c.importe) < 0.005) { iguales++; continue; }
      cambios.push({ clave: String(c.clave), conductor, antes: dos(antes), importe: dos(c.importe), diferencia: dos(c.importe - antes) });
    }
    const claves = new Set(seguras.map(c => String(c.clave)));
    previos.forEach((p, k) => {
      if (claves.has(k) || Math.abs(p.importe) < 0.005) return;
      cambios.push({ clave: k, conductor: p.nombre, antes: dos(p.importe), importe: 0, diferencia: dos(-p.importe) });
    });
    cambios.sort((a, b) => Math.abs(b.diferencia) - Math.abs(a.diferencia) || String(a.conductor).localeCompare(String(b.conductor), 'es'));

    const total = dos(seguras.reduce((a, c) => a + c.importe, 0));
    const totalAntes = dos([...previos.values()].reduce((a, p) => a + p.importe, 0));
    const anterior = await informeVigente(q);
    const resumen = {
      quincena: { ...q, etiqueta: etq, desde, hasta },
      fichero: nombreFichero,
      fechasDelFichero: !!rango,
      personas: seguras.length,
      total, totalAntes, diferencia: dos(total - totalAntes),
      iguales, cambios,
      sospechosas: sospechosas.map(s => ({ conductor: s.nombre, pareceA: s.pareceA, importe: dos(s.importe) })),
      sinPadron, negativos,
      anterior: anterior ? { hechoAt: anterior.hecho_at, quien: anterior.quien || '', total: anterior.total } : null,
    };
    if (!confirmar) return { ...resumen, guardado: false };

    const fuera = new Set(sospechosas.map(s => s.boltUuid));
    const claveDe = uuid => {
      if (fuera.has(uuid)) return null;
      const c = porUuid.get(uuid);
      return c && c.conductor_id && !SOLO_CUENTAS ? c.conductor_id : uuid;
    };
    const detalle = {
      filas: filas.filter(f => f.bruto || f.descuento || f.recaudado).map(f => ({
        uuid: f.uuid, nombre: f.nombre, bruto: f.bruto, descuento: f.descuento, recaudado: f.recaudado,
        clave: claveDe(f.uuid), fuera: fuera.has(f.uuid) || undefined,
      })),
      cambios: cambios.map(c => ({ clave: c.clave, antes: c.antes, importe: c.importe })),
    };
    await db.transaccion(async cli => {
      await cli.query('SELECT pg_advisory_xact_lock(hashtext($1))', [LLAVE_CIERRE]);
      for (const c of seguras) await escribirCierre(cli, q, c, 'informe', usuarioId);
      // Quien no sale en el informe no cobró nada en efectivo esa quincena.
      await cli.query(
        `UPDATE ${TC} SET importe = 0, origen = 'informe', usuario_id = $5, actualizado_at = now()
          WHERE anio = $1 AND mes = $2 AND quincena = $3
            AND NOT (COALESCE(conductor_id::text, bolt_uuid) = ANY($4::text[]))
            AND (importe <> 0 OR origen <> 'informe')`,
        [q.anio, q.mes, q.quincena, [...claves], usuarioId || null]);
      await cli.query(
        `INSERT INTO recaudacion_informe (sede, anio, mes, quincena, fichero, personas, total, total_erp, detalle, usuario_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)`,
        [cfg.sede, q.anio, q.mes, q.quincena, nombreFichero || null, seguras.length,
          total.toFixed(2), totalAntes.toFixed(2), JSON.stringify(detalle), usuarioId || null]);
    });
    return { ...resumen, guardado: true };
  }

  /**
   * Congela en `recaudacion_cierre` lo que dice BOLT de esa quincena.
   *
   * Devuelve lo que CAMBIÓ respecto a lo que había, no solo lo que hay: si una
   * cifra contra la que ya se cobró se mueve, eso hay que verlo, no enterarse
   * cuando no cuadre la caja.
   */
  async function calcularDesdeBolt(q, { usuarioId } = {}) {
    // Antes del corte la verdad es el Excel, no BOLT. Recalcular julio desde una
    // API que no tiene esos datos pondría ceros donde hay dinero cobrado.
    if (antesDelCorte(q)) {
      throw new Error(
        `${etiquetaQuincena(q)} es anterior al ${etiquetaQuincena(CORTE)}: eso lo manda el Excel, no BOLT.`);
    }
    // CERRADA CON EL INFORME DE BOLT FLEET (db/324): esa quincena ya tiene la
    // cifra buena, la del informe, y la fórmula no la vuelve a pisar.
    const informe = await informeVigente(q);
    if (informe) return cerradaConInforme(q, informe);

    const calculado = await efectivoBolt(q);
    const previos = new Map((await db.consulta(
      `SELECT COALESCE(conductor_id::text, bolt_uuid) AS quien, importe, origen
         FROM ${TC} WHERE anio = $1 AND mes = $2 AND quincena = $3`,
      [q.anio, q.mes, q.quincena]))
      .rows.map(x => [String(x.quien), { importe: Number(x.importe), origen: x.origen }]));

    // DESDE EL CORTE, EL IMPORTE ES EL DE BOLT Y NO SE NEGOCIA.
    //
    // Antes esta función respetaba cualquier fila puesta a mano. Tenía sentido
    // cuando el importe era el único sitio donde apuntar una corrección, pero
    // dejaba el módulo diciendo una cosa y haciendo otra: de 108 cierres desde
    // agosto, 103 eran 'manual' y BOLT no llegaba a tocarlos, así que faltaban
    // 1.060,85 € que los conductores sí habían cobrado.
    //
    // Ahora el reparto es limpio: el IMPORTE es lo que midió BOLT, y toda
    // corrección humana vive en el AJUSTE, que esta función no toca jamás y que
    // además obliga a escribir un motivo. Antes del corte no se llega aquí: el
    // guardia de arriba lo impide.
    const cambios = [], nuevos = [];
    // Las cuentas sin ficha que se parecen a alguien de la plantilla, fuera.
    const { seguras, sospechosas, nombres } = await separarSospechosas(calculado);

    for (const c of seguras) {
      const antes = previos.get(c.clave);
      if (!antes) nuevos.push({ ...c, conductor: nombreDe(c, nombres) });
      else if (Math.abs(antes.importe - c.importe) > 0.005) {
        cambios.push({ ...c, conductor: nombreDe(c, nombres), antes: antes.importe, origen: antes.origen });
      }
    }

    const aGuardar = seguras;
    if (aGuardar.length) {
      let cerrada = false;
      await db.transaccion(async cli => {
        // El mismo candado que la subida del informe: si alguien la está subiendo
        // justo ahora, se espera a que acabe y, si la quincena quedó cerrada con
        // ella, no se pisa (el cron pasa cada media hora por la quincena anterior,
        // que es justo la que se cierra).
        await cli.query('SELECT pg_advisory_xact_lock(hashtext($1))', [LLAVE_CIERRE]);
        if (await hayInforme(cli, q)) { cerrada = true; return; }
        for (const c of aGuardar) await escribirCierre(cli, q, c, 'bolt', usuarioId);
      });
      if (cerrada) return cerradaConInforme(q, await informeVigente(q));
    }
    return {
      quincena: { ...q, etiqueta: etiquetaQuincena(q) },
      conductores: seguras.length,
      total: +seguras.reduce((a, c) => a + c.importe, 0).toFixed(2),
      nuevos, cambios,
      // Las que no se han tocado por parecerse a alguien de la plantilla.
      sospechosas,
      sinFicha: seguras.filter(c => c.boltUuid).length,
    };
  }

  /**
   * Recalcula DE UNA VEZ todas las quincenas desde el corte hasta hoy.
   *
   * Es lo que hace el botón de la pantalla ahora que la quincena no se ve: quien
   * lo pulsa no está pensando "recalcúlame la segunda de septiembre", está
   * pensando "ponme al día lo que dice BOLT". Los avisos de las quincenas se
   * juntan en uno solo, con su etiqueta delante para saber de dónde sale cada uno.
   */
  async function recalcularTodo({ usuarioId } = {}) {
    return recalcularEstas(quincenasDesdeCorte(), { usuarioId });
  }

  /**
   * Las quincenas que TODAVIA PUEDEN CAMBIAR: la de hoy y la anterior.
   *
   * Es lo que corre el cron, y la anterior va dentro por dos motivos:
   *   · Una orden de BOLT MADURA. Nace pendiente y su precio no se cierra hasta
   *     el final; la ingesta la re-descarga hasta 48 h despues. Un viaje del dia
   *     15 a las 23:50 puede cambiar de importe el 17.
   *   · Los primeros dias de una quincena nueva, la anterior es justo la que se
   *     esta cobrando en ventanilla.
   *
   * Una quincena mas vieja que esas dos ya no se mueve sola: sus ordenes estan
   * cerradas. Si alguna vez hiciera falta rehacerla —un backfill de un mes
   * antiguo— esta el boton de la pantalla, que sigue recorriendolas TODAS.
   */
  function quincenasVivas() {
    const hoy = quincenaHoy();
    return [mueveQuincena(hoy, -1), hoy].filter(q => !antesDelCorte(q));
  }

  /**
   * Lo mismo que el boton, pero solo sobre lo que puede cambiar. Es lo que se
   * deja corriendo solo, y por eso tiene que costar LO MISMO dentro de dos anos
   * que hoy.
   *
   * `recalcularTodo` recorre todas las quincenas desde el corte, y esa lista
   * crece para siempre: hoy son 3 y tarda 5 s, en un ano serian 24 y 42 s. A mano
   * da igual —se pulsa una vez al dia— pero cada cinco minutos serian 3,3 horas
   * diarias de base de datos haciendo una cuenta que ya estaba hecha.
   */
  async function recalcularReciente({ usuarioId } = {}) {
    return recalcularEstas(quincenasVivas(), { usuarioId });
  }

  /** El motor de los dos: recorre las quincenas que se le den y junta los avisos. */
  async function recalcularEstas(quincenas, { usuarioId } = {}) {
    const junta = { nuevos: [], cambios: [], sospechosas: [] };
    let total = 0, conductores = 0;
    for (const q of quincenas) {
      const r = await calcularDesdeBolt(q, { usuarioId });
      total += r.total;
      conductores = Math.max(conductores, r.conductores);
      ['nuevos', 'cambios', 'sospechosas'].forEach(k =>
        junta[k].push(...(r[k] || []).map(x => ({ ...x, quincena: etiquetaQuincena(q) }))));
    }
    return {
      ...junta,
      desde: quincenas.length ? etiquetaQuincena(quincenas[0]) : etiquetaQuincena(CORTE),
      quincenas: quincenas.length,
      conductores,
      total: +total.toFixed(2),
    };
  }

  /**
   * ¿CUADRA TODO? Diez comprobaciones que pueden fallar de verdad.
   *
   * No repite la misma cuenta dos veces para darse la razón: cada una compara
   * dos caminos independientes hasta el mismo número. Si los dos coinciden es
   * porque el dato está bien, no porque la fórmula sea la misma.
   *
   * Se puede llamar cuando se quiera y no escribe nada.
   */
  async function comprobar() {
    const dosDec = v => +Number(v).toFixed(2);
    const casi = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;
    const pruebas = [];
    const mete = (titulo, ok, detalle, gente) =>
      pruebas.push({ titulo, ok, detalle, gente: gente && gente.length ? gente : undefined });

    const [tabla, caja] = await Promise.all([cuadro(), cuadre()]);
    const suma = c => dosDec(tabla.filas.reduce((a, f) => a + f[c], 0));

    // 1. La TABLA contra la CAJA. Son dos consultas distintas sobre las mismas
    //    tablas: la tabla agrupa por persona y la caja suma en bloque. Si una
    //    fila se queda fuera del listado —un centinela, un cierre huérfano— los
    //    dos números dejan de coincidir y aquí se ve.
    mete('La deuda de la tabla es la misma que la de la caja',
      casi(suma('bolt'), caja.deuda),
      `tabla ${suma('bolt')} € · caja ${caja.deuda} €`);
    mete('Lo entregado en mano cuadra entre tabla y caja',
      casi(suma('enMano'), dosDec(caja.entradas - caja.devuelto)),
      `tabla ${suma('enMano')} € · caja ${dosDec(caja.entradas - caja.devuelto)} €`);
    mete('El cambio en la calle cuadra entre tabla y caja',
      casi(suma('cambio'), caja.cambio),
      `tabla ${suma('cambio')} € · caja ${caja.cambio} €`);
    mete('Lo pagado por transferencia cuadra entre tabla y caja',
      casi(suma('transferencia'), caja.transferencia),
      `tabla ${suma('transferencia')} € · caja ${caja.transferencia} €`);
    mete('Las remesas pagadas con su efectivo cuadran entre tabla y caja',
      casi(suma('remesa'), caja.remesa || 0),
      `tabla ${suma('remesa')} € · caja ${caja.remesa || 0} €`);
    mete('Lo que queda por recaudar cuadra entre tabla y caja',
      casi(suma('aRecaudar'), caja.pendiente),
      `tabla ${suma('aRecaudar')} € · caja ${caja.pendiente} €`);

    // 2. Desde el corte, el importe TIENE que ser el de BOLT. Si alguien lo
    //    tecleó por otra vía, o un recálculo se quedó a medias, aquí sale.
    //    En una quincena cerrada con el informe de Bolt Fleet (db/324), el que
    //    manda es el informe: se compara con lo que se subió.
    const desviados = [];
    for (const q of quincenasDesdeCorte()) {
      const informe = await informeVigente(q);
      const api = informe ? esperadoDelInforme(informe)
        : new Map((await efectivoBolt(q)).map(c => [String(c.conductorId || c.boltUuid), c.importe]));
      const quien = informe ? 'el informe de Bolt Fleet' : 'BOLT';
      const guard = (await db.consulta(
        `SELECT COALESCE(conductor_id::text, bolt_uuid) AS k, importe
           FROM ${TC} WHERE anio = $1 AND mes = $2 AND quincena = $3`,
        [q.anio, q.mes, q.quincena])).rows;
      guard.forEach(g => {
        const dice = api.get(String(g.k)) || 0;
        if (!casi(dice, g.importe)) {
          desviados.push(`${etiquetaQuincena(q)} · ${g.k}: guardado ${dosDec(g.importe)} € y ${quien} dice ${dosDec(dice)} €`);
        }
        api.delete(String(g.k));
      });
      api.forEach((v, k) => desviados.push(`${etiquetaQuincena(q)} · ${k}: ${quien} dice ${dosDec(v)} € y no hay cierre`));
    }
    mete('Desde el corte, cada importe es el que dice BOLT (o su informe de Bolt Fleet)', !desviados.length,
      desviados.length ? `${desviados.length} fila(s) desviadas` : 'todas coinciden', desviados);

    // 3. Antes del corte manda el Excel: ahí no puede haber nada venido de BOLT.
    const intrusos = (await db.consulta(
      `SELECT count(*)::int n FROM ${TC}
        WHERE (anio, mes, quincena) < ($1, $2, $3) AND origen = 'bolt'`,
      [CORTE.anio, CORTE.mes, CORTE.quincena])).rows[0].n;
    mete('Antes del corte no hay nada calculado desde BOLT', intrusos === 0,
      intrusos ? `${intrusos} fila(s) de BOLT en periodos que manda el Excel` : 'ninguna');

    // 4. LA TRAMPA CARA: la misma persona cobrada dos veces en la misma quincena,
    //    una por su ficha y otra por una cuenta de BOLT ya enlazada con ella.
    const dobles = (await db.consulta(
      `SELECT e.conductor_id, u.anio, u.mes, u.quincena, u.bolt_uuid, u.importe
         FROM ${TC} u
         JOIN conductor_externo e ON e.sistema = 'bolt' AND e.externo_id = u.bolt_uuid
                                 AND e.conductor_id IS NOT NULL
         JOIN ${TC} c ON c.conductor_id = e.conductor_id
                                 AND (c.anio, c.mes, c.quincena) = (u.anio, u.mes, u.quincena)
        WHERE u.bolt_uuid IS NOT NULL`)).rows;
    mete('Nadie está cobrado a la vez por su ficha y por su cuenta de BOLT', !dobles.length,
      dobles.length ? `${dobles.length} caso(s)` : 'ninguno',
      dobles.map(d => `conductor ${d.conductor_id} · ${etiquetaQuincena(d)} · cuenta ${String(d.bolt_uuid).slice(0, 8)} por ${dosDec(d.importe)} €`));

    // 5. En la caja no puede haber salido más dinero del que entró.
    mete('El efectivo de la caja no es negativo', caja.efectivo >= -0.005,
      `${caja.efectivo} €`);

    // 6. Un ajuste suele ser un ARRASTRE: lo que faltó en una quincena se cobra
    //    en la siguiente, así que el par suma cero y el total sigue siendo el de
    //    BOLT. Cuando los ajustes de alguien NO suman cero, se le está cobrando
    //    (o perdonando) algo que BOLT no dice. Puede estar perfectamente
    //    justificado, así que esto no es un fallo: es una lista que hay que
    //    repasar, sobre todo después de un recálculo, porque un arrastre puede
    //    quedarse obsoleto justo cuando su quincena de origen se corrige.
    const descuadres = (await db.consulta(
      `SELECT COALESCE(c.conductor_id::text, c.bolt_uuid) AS k,
              COALESCE(NULLIF(btrim(co.nombre_bolt), ''),
                       trim(co.nombre || ' ' || COALESCE(co.apellidos, ''))) AS nombre,
              sum(c.ajuste)::numeric(12,2) AS ajuste,
              string_agg(DISTINCT c.ajuste_motivo, ' | ') AS motivos
         FROM ${TC} c
         LEFT JOIN conductor co ON co.id = c.conductor_id
        GROUP BY 1, 2 HAVING sum(c.ajuste) <> 0 ORDER BY 2`)).rows;
    pruebas.push({
      titulo: 'Los ajustes de cada persona se compensan entre sí',
      ok: true,
      revisar: descuadres.length > 0,
      detalle: descuadres.length
        ? `${descuadres.length} persona(s) con un saldo de ajustes distinto de cero`
        : 'todos suman cero',
      gente: descuadres.length
        ? descuadres.map(d => `${d.nombre || d.k}: ${dosDec(d.ajuste)} € — ${d.motivos || 'sin motivo'}`)
        : undefined,
    });

    return {
      ok: pruebas.every(p => p.ok),
      revisar: pruebas.some(p => p.revisar),
      pruebas,
      cifras: {
        deuda: caja.deuda, enMano: suma('enMano'), aRecaudar: caja.pendiente,
        efectivo: caja.efectivo, gente: tabla.filas.length,
      },
    };
  }

  /** El nombre de una línea: el de su ficha, o el que da BOLT si no la tiene. */
  function nombreDe(c, nombres) {
    return c.conductorId ? (nombres.get(c.conductorId) || '?') : (c.nombre || '?');
  }

  /**
   * Suma (o resta) un ajuste a una quincena, con su motivo.
   *
   * Es lo que se usa para arrastrar lo que se cerró mal en la quincena anterior:
   * el importe de BOLT se queda como está —que es la verdad de esos viajes— y el
   * arrastre va aparte, explicado. Un recálculo desde BOLT no lo toca.
   *
   * `ajuste` reemplaza al que hubiera, no se acumula: llamar dos veces por el
   * mismo motivo no puede cobrar dos veces.
   */
  async function ajustarCierre({ conductorId, anio, mes, quincena, ajuste, motivo, usuarioId } = {}) {
    // En Barcelona la persona es su cuenta de BOLT, y va a su columna y su índice.
    const id = SOLO_CUENTAS ? String(conductorId || '').trim() : Number(conductorId);
    if (SOLO_CUENTAS ? !id : (!Number.isInteger(id) || id <= 0)) throw new Error('Falta el conductor');
    const col = SOLO_CUENTAS ? 'bolt_uuid' : 'conductor_id';
    const q = quincenaValida({ anio, mes, quincena });
    const m = (motivo || '').trim();
    const signo = String(ajuste).trim().startsWith('-') ? -1 : 1;
    const centimos = signo * aCentimos(String(ajuste).replace('-', ''));
    if (centimos !== 0 && !m) throw new Error('Di por qué se ajusta: un número sin explicación no vale.');

    const r = await db.consulta(
      `INSERT INTO ${TC} (${col}, anio, mes, quincena, importe, ajuste, ajuste_motivo, origen, usuario_id)
       VALUES ($1, $2, $3, $4, 0, $5, $6, 'manual', $7)
       -- El índice es PARCIAL (WHERE conductor_id IS NOT NULL): sin repetir aquí
       -- su condición, Postgres no encuentra a qué índice agarrarse y la escritura
       -- entera falla con "no unique or exclusion constraint matching".
       ON CONFLICT (${col}, anio, mes, quincena) WHERE ${col} IS NOT NULL DO UPDATE
          SET ajuste = EXCLUDED.ajuste, ajuste_motivo = EXCLUDED.ajuste_motivo,
              actualizado_at = now()
       RETURNING importe, ajuste`,
      [id, q.anio, q.mes, q.quincena, (centimos / 100).toFixed(2),
        // Un ajuste que se pone a CERO conserva su motivo si se da uno. Es dinero:
        // que una corrección desaparezca sin dejar dicho por qué es justo lo que
        // no puede pasar. Un cero con motivo se lee como "aquí hubo un ajuste y
        // esta es la razón de que ya no esté".
        m ? m.slice(0, 255) : null, usuarioId || null]);
    return { importe: Number(r.rows[0].importe), ajuste: Number(r.rows[0].ajuste),
      quincena: { ...q, etiqueta: etiquetaQuincena(q) } };
  }

  /**
   * Carga el cierre de BOLT de una quincena pegando el Excel tal cual: una línea
   * por conductor, "nombre <tab> importe". Se deja por si un mes hay que meterlo
   * a mano —un histórico viejo, una hoja que mandan de fuera—, pero lo normal es
   * `calcularDesdeBolt`, que no se equivoca escribiendo.
   */
  async function importarCierre({ anio, mes, quincena, texto, usuarioId } = {}) {
    sinHistoricoAMano('pegar un cierre del Excel');
    const q = quincenaValida({ anio, mes, quincena });
    exigeAntesDelCorte(q, 'pegar un cierre del Excel');
    const lineas = String(texto || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (!lineas.length) throw new Error('No has pegado nada');
    if (lineas.length > 2000) throw new Error('Demasiadas líneas de golpe (máximo 2000)');

    const padron = (await db.consulta(
      `SELECT c.id, COALESCE(NULLIF(btrim(c.nombre_bolt), ''), trim(c.nombre || ' ' || COALESCE(c.apellidos, ''))) AS nombre
         FROM conductor c WHERE NOT c.es_centinela${await sedeFicha.deMadrid('c')}`)).rows;
    // Se compara sin tildes, sin dobles espacios y en minúsculas: el cierre de
    // BOLT escribe los nombres a su manera y así casan igual.
    const llave = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
    const porNombre = new Map();
    padron.forEach(c => {
      const k = llave(c.nombre);
      // Un nombre repetido no se adivina: se deja fuera y se avisa.
      porNombre.set(k, porNombre.has(k) ? null : c);
    });

    const casados = [], sinCasar = [], ambiguos = [];
    for (const linea of lineas) {
      // "Nombre <tab|;|,| 2+ espacios> importe". El importe es lo último.
      const m = linea.match(/^(.*?)[\t;]\s*([-\d.,]+)\s*€?$/) || linea.match(/^(.*?)\s{2,}([-\d.,]+)\s*€?$/)
             || linea.match(/^(.*?)\s+([-\d.,]+)\s*€?$/);
      if (!m) { sinCasar.push({ linea, porque: 'no se ve el importe' }); continue; }
      const nombre = m[1].trim();
      let importe;
      try { importe = aCentimos(m[2].replace(/\.(?=\d{3}\b)/g, '').replace(',', '.')); }
      catch (_) { sinCasar.push({ linea, porque: 'el importe no se entiende' }); continue; }
      const c = porNombre.get(llave(nombre));
      if (c === null) { ambiguos.push({ linea, porque: 'hay dos conductores con ese nombre' }); continue; }
      if (!c) { sinCasar.push({ linea, porque: 'ese nombre no está en la plantilla' }); continue; }
      casados.push({ conductorId: c.id, nombre: c.nombre, importe: +(importe / 100).toFixed(2) });
    }

    // Se guarda TODO junto o nada: media carga es peor que ninguna, porque nadie
    // sabría por dónde se quedó.
    if (casados.length) {
      await db.transaccion(async cli => {
        for (const c of casados) {
          await cli.query(
            `INSERT INTO ${TC} (conductor_id, anio, mes, quincena, importe, origen, usuario_id)
             VALUES ($1, $2, $3, $4, $5, 'importado', $6)
             -- El índice es PARCIAL (WHERE conductor_id IS NOT NULL): sin repetir aquí
       -- su condición, Postgres no encuentra a qué índice agarrarse y la escritura
       -- entera falla con "no unique or exclusion constraint matching".
       ON CONFLICT (conductor_id, anio, mes, quincena) WHERE conductor_id IS NOT NULL DO UPDATE
                SET importe = EXCLUDED.importe, origen = 'importado',
                    usuario_id = EXCLUDED.usuario_id, actualizado_at = now()`,
            [c.conductorId, q.anio, q.mes, q.quincena, c.importe.toFixed(2), usuarioId || null]);
        }
      });
    }
    return {
      quincena: { ...q, etiqueta: etiquetaQuincena(q) },
      guardados: casados.length,
      total: +casados.reduce((a, c) => a + c.importe, 0).toFixed(2),
      sinCasar: [...sinCasar, ...ambiguos],
    };
  }

  return {
    porFechas,
    cierresPorQuincena,
    movimientosVigentes,
    DIAS_REZAGADO,
    recalcularReciente,
    quincenasVivas,
    DENOMINACIONES,
    ETIQUETA_DEN,
    TIPOS,
    TIPO,
    SALIDAS,
    TODAS_SALIDAS,
    CORTE,
    cuadre,
    salidas,
    quincenaDe,
    quincenaHoy,
    quincenaValida,
    rangoQuincena,
    mueveQuincena,
    etiquetaQuincena,
    cortaQuincena,
    quincenasDesdeCorte,
    antesDelCorte,
    cuadro,
    conEfectivoSinEntregar,
    ficha,
    candidatos,
    comprobar,
    anotar,
    comprobarAnotacion, movimientoPorId,
    anular, esDeRemesa,
    guardarCierre,
    importarCierre,
    importarInforme,
    quincenasParaInforme,
    informeVigente,
    efectivoBolt,
    calcularDesdeBolt,
    recalcularTodo,
    ajustarCierre,
    SEDE: cfg.sede, SOLO_CUENTAS,
  };
}

// Madrid, como siempre: sus tablas, el efectivo de bolt_order y el corte de agosto.
const MADRID = {
  sede: 'madrid',
  corte: CORTE_MADRID,
  tablas: { cierre: 'recaudacion_cierre', mov: 'recaudacion_movimiento' },
  ordenes: { tabla: 'bolt_order', filtro: '' },
  soloCuentas: false,
};

module.exports = { ...crear(MADRID), crear, leerInformeCsv, rangoDelFichero };
