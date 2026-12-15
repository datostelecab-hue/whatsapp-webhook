// ============================================================
// LA IA · ADMINISTRACIÓN — el dinero, la nómina, las cuentas y la organización
// (MCP, etapa 2: la IA PREPARA, la persona CONFIRMA, db/328)
// ============================================================
// Camilo, 14/12/2026: «que permita todas esas cosas si el usuario tiene los
// permisos, pero siempre preguntando antes de hacerlo». Lo que la oficina de
// administración hace cada día en el ERP, pedido a la IA:
//
//   RECAUDACIÓN (Madrid y Barcelona, cada una con su llave y sus tablas)
//     ver_recaudacion[_barcelona]               lo que debe alguien, sus movimientos, las salidas
//     apuntar_cobro[_barcelona]                 en mano (billete a billete), transferencia, cambio
//     apuntar_salida_caja[_barcelona]           banco, gastos, caja chica, nóminas
//     anular_movimiento_recaudacion[_barcelona] con su motivo (no se borra)
//     ver_remesas · apuntar_remesa (con el comprobante subido) · cambiar_estado_remesa · anular_remesa (Madrid)
//   CAJA (solo Madrid)
//     estado_caja · contar_caja · firmar_conteo_caja · anular_conteo_caja
//   NÓMINA Y GESTORÍA
//     cerrar_nomina_mes                         congelar la variable del mes (/nominas)
//     reabrir_nomina_mes                        descongelarla (borrarla): solo el desarrollador
//     ver_cierre_nomina · marcar_etapa_cierre_nomina · deshacer_etapa_cierre_nomina
//                                               «Nómina aprobada» es de UNA persona ('/gestoria/nomina')
//     ver_variables_nomina · apuntar_linea_variable · anular_linea_variable   las líneas a mano para A3
//     ver_altas_gestoria · marcar_alta_gestoria las altas ante la gestoría (pedida, confirmada…)
//   USUARIOS Y PERMISOS (solo quien gestiona usuarios: el desarrollador o la
//   llave '/usuarios'; el superadmin NO por serlo, como requiereGestorUsuarios)
//     ver_usuarios · catalogo_llaves · crear_usuario · cambiar_permisos_usuario
//     cambiar_rol_usuario · cambiar_estado_usuario · restablecer_contrasena
//     cerrar_sesiones_usuario
//   PARÁMETROS (el desarrollador o la llave '/parametros', como su pantalla)
//     ver_parametros · cambiar_parametro
//   ORGANIZACIÓN (los mismos que Usuarios, como su pantalla)
//     ver_organizacion · cambiar_puesto · dar_funcion · quitar_funcion
//
// CÓMO ESTÁ HECHA CADA UNA QUE CAMBIA ALGO. `preparar` corre en solo lectura y
// pregunta al servicio del módulo lo MISMO que comprobaría la pantalla antes de
// escribir (las funciones `comprobar…` de cada módulo, que repiten esas reglas
// sin escribir; las que comprueba el controlador de la pantalla, aquí o en
// `puedeUsar`). `ejecutar` llama a la MISMA función de servicio que la pantalla,
// con la persona como firma: el servicio lo vuelve a comprobar todo y, si algo
// cambió entre medias, falla con su mensaje.
//
// EL DINERO, AL CÉNTIMO. Todo resumen que mueve dinero dice el importe exacto y
// lo que pasa después (lo que le queda por entregar, lo que queda en la caja,
// la diferencia del conteo, el total de la nómina). La nómina congelada guarda
// lo que la persona vio: si al confirmar sale otra cifra, no se congela.
//
// LO QUE NO SALE NUNCA. Contraseñas (ni la provisional: va por correo a su
// dueño, como desde la pantalla), el uuid de BOLT (en Barcelona cada persona se
// nombra por el principio de su cuenta, como la pantalla: «Cuenta de BOLT
// 1a2b3c4d»), DNI, teléfonos, IBAN. De la nómina de cada persona, solo las
// líneas a mano de las variables para A3 (las que se apuntan y se anulan aquí);
// de lo demás, los totales.
//
// LO QUE QUEDA FUERA (15/12/2026), con su porqué, en el informe de la etapa 2:
// el cierre de BOLT (recalcular, ajustes, el informe de Bolt Fleet: un CSV, y
// las subidas solo admiten PDF e imágenes), editar una remesa, la configuración
// de la nómina, las discrepancias y la proforma de la gestoría (un .xls),
// «Preparar desde el ERP» las variables, y la fecha de alta, el fichaje y el
// coche de las cuentas de la oficina.
'use strict';

const { fallo, recortar, normalizar, hoyMadrid } = require('./apoyo');
const contexto = require('../../../services/contexto');

// Por la puerta de cada módulo, y al usarlas: cargar el catálogo no levanta nada.
const recaudacionMadrid = () => require('../../Administracion/recaudacion.service');
const recaudacionBarcelona = () => require('../../Barcelona/recaudacion.service');
const remesas = () => require('../../Administracion/remesas.service');
const caja = () => require('../../Administracion/caja.service');
const nominas = () => require('../../Nominas/nominas.service');
const cierre = () => require('../../Gestoria/cierre.service');
const altas = () => require('../../Gestoria/altas.service');
const usuarios = () => require('../../Usuarios/usuarios.service');
const permisos = () => require('../../../services/permisos');
const parametros = () => require('../../../services/parametros');
const organizacion = () => require('../../../services/organizacion');
// Los ficheros que la IA sube del disco (pedir_enlace_subida): `ver` al preparar, `tomar` al hacerlo.
const ficheros = () => require('../ficheros.service');

const PREPARA = 'Prepara el cambio: no se hace hasta que la persona lo confirma.';

// ── Ayudas ──────────────────────────────────────────────────────────────────

const eur = n => `${Number(n || 0).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const dmy = iso => (iso ? `${String(iso).slice(8, 10)}/${String(iso).slice(5, 7)}/${String(iso).slice(0, 4)}` : '');
/** Un texto de una línea, cortado: un nombre o un motivo dentro de un resumen. */
const corto = (s, n = 50) => {
  const t = String(s == null ? '' : s).trim().replace(/\s+/g, ' ');
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
/** El resumen es UNA frase de 300 como mucho (propuestas.service lo exige). */
const frase = t => (t.length > 300 ? `${t.slice(0, 299)}…` : t);
/** Quien hace el cambio, como lo piden los servicios: de su pase, nunca de los argumentos. */
const yo = quien => ({ usuarioId: quien.usuarioId, rol: quien.rol });
/**
 * La firma de lo que se escribe con firma propia (libro.conFirma, que manda
 * sobre la del contexto): el origen «ia · <herramienta>», como el del cambio
 * confirmado, y el motivo que propuestas.service pone en el contexto («Pedido a
 * la IA… · propuesta N»), para que el libro diga que fue la IA y qué propuesta.
 */
function firmaIA(quien, nombre) {
  const c = contexto.actual() || {};
  return { usuarioId: quien.usuarioId, origen: `ia · ${nombre}`.slice(0, 40), ...(c.motivo ? { motivo: c.motivo } : {}) };
}

/**
 * Los servicios lanzan `Error` con el mensaje de la pantalla («Ese movimiento no
 * existe o ya estaba anulado»): eso se le puede decir a la IA. Lo que no es un
 * Error de esos (de la base, con su código; la guarda de solo lectura; un fallo
 * de programación) se queda escondido, como manda el núcleo.
 */
function comoFallo(e) {
  if (!e || e.paraLaIA) return e;
  if (e.constructor !== Error || e.code || /^Solo lectura/.test(String(e.message))) return e;
  return fallo(e.message);
}
async function legible(fn) {
  try { return await fn(); } catch (e) { throw comoFallo(e); }
}

/** El desarrollador, o quien tiene la llave en sus filas de verdad (no el acceso total del superadmin). */
const desarrolladorOLlave = llave => quien => quien.rol === 'desarrollador' || (!quien.accesoTotal && quien.puede(llave));
const gestorDeUsuarios = desarrolladorOLlave('/usuarios');

/** En `preparar`, la misma regla con las llaves de la base (por si el pase es viejo). */
async function exigirGestor(quien) {
  if (!await usuarios().puedeGestionarUsuarios(yo(quien))) {
    throw fallo('Usuarios y permisos es del desarrollador o de quien tiene la llave «/usuarios».');
  }
}

// ── El dinero contado: billetes y monedas ───────────────────────────────────
const VALORES = [500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01];
const ESQUEMA_BILLETES = {
  type: 'array', minItems: 1, maxItems: 15,
  description: 'El recuento, billete a billete y moneda a moneda: [{ "valor": 50, "cantidad": 3 }, { "valor": 0.5, "cantidad": 2 }]. ' +
    'Valores en euros: 500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01.',
  items: {
    type: 'object', additionalProperties: false, required: ['valor', 'cantidad'],
    properties: {
      valor: { type: 'number', enum: VALORES, description: 'El billete o la moneda, en euros.' },
      cantidad: { type: 'integer', minimum: 1, maximum: 100000, description: 'Cuántos hay.' },
    },
  },
};
/** [{ valor, cantidad }] → { '5000': 3 } en céntimos, como los guarda la casa. */
function aDesglose(billetes) {
  const d = {};
  for (const b of billetes || []) {
    const c = String(Math.round(Number(b.valor) * 100));
    if (d[c]) throw fallo(`El billete o la moneda de ${eur(b.valor)} sale dos veces en el recuento: pon una sola línea con la cantidad total.`);
    d[c] = Number(b.cantidad);
  }
  return d;
}
/** { '5000': 3, '50': 2 } → «3 × 50 €, 2 × 0,50 €» */
function desgloseEnTexto(d) {
  return Object.entries(d || {}).sort((a, b) => Number(b[0]) - Number(a[0]))
    .map(([c, n]) => `${n} × ${Number(c) >= 100 ? `${Number(c) / 100} €` : eur(Number(c) / 100)}`).join(', ');
}
/** El recuento para un resumen: entero si es corto; si no, cuántas clases (el detalle lo lleva entero). */
function recuentoCorto(d) {
  const t = desgloseEnTexto(d);
  return t.length <= 60 ? t : `${Object.keys(d || {}).length} clases de billetes y monedas`;
}
/** Un importe de la IA (número) con dos decimales como mucho, como texto para el servicio. */
function importeDe(n, campo = 'importe') {
  const c = Math.round(Number(n) * 100);
  if (!Number.isFinite(Number(n)) || c <= 0 || Math.abs(Number(n) * 100 - c) > 1e-6) {
    throw fallo(`«${campo}» tiene que ser un importe en euros mayor que cero, con dos decimales como mucho (llegó ${n})`);
  }
  return (c / 100).toFixed(2);
}

// ============================================================================
// RECAUDACIÓN — una fábrica para las dos sedes
// ============================================================================
// Madrid y Barcelona tienen la misma recaudación con sus tablas y sus llaves
// propias (db/230): quien lleva una caja no tiene por qué llevar la otra. Por
// eso cada sede tiene sus herramientas, cada una con la ruta de su pantalla.
// Madrid nombra a cada persona por su ficha (conductor_id, el de buscar_persona);
// Barcelona no tiene fichas en su recaudación: cada persona es su cuenta de BOLT
// de la empresa de allí, y se nombra por el principio de su identificador, como
// la enseña la pantalla («Cuenta de BOLT 1a2b3c4d»), nunca el uuid entero.

const QUE = {
  presencial: 'Cobro en mano', nomina: 'Descuento de nómina', transferencia: 'Transferencia', remesa: 'Remesa (gasto devuelto)',
  entrega: 'Devuelto al conductor', cambio: 'Cambio entregado', salida_banco: 'Salida al banco', salida_gastos: 'Salida a gastos de empresa',
  salida_caja_chica: 'Salida a caja chica', salida_nomina: 'Salida para nóminas', salida_apertura: 'Traspaso de apertura',
};
// Lo que pasa al anular cada tipo (los signos de recaudacion.repo TIPOS: caja y deuda).
const AL_ANULAR = {
  presencial: 'la caja deja de contarlo y vuelve a deberlo',
  nomina: 'vuelve a deberlo',
  transferencia: 'vuelve a deberlo (y su ID de transferencia queda libre)',
  entrega: 'la caja lo vuelve a contar y vuelve a deberse como entregado',
  cambio: 'la caja lo vuelve a contar y deja de deber ese cambio',
};
const FORMAS = { en_mano: 'presencial', transferencia: 'transferencia', cambio: 'cambio', nomina: 'nomina' };
const DESTINOS = { banco: 'salida_banco', gastos_empresa: 'salida_gastos', caja_chica: 'salida_caja_chica', nomina: 'salida_nomina' };
const PREFIJO = 8;

function fabricaRecaudacion(sede) {
  const MADRID = sede === 'madrid';
  const svc = MADRID ? recaudacionMadrid : recaudacionBarcelona;
  const BASE = MADRID ? '/recaudacion' : '/barcelona/recaudacion';
  const SUF = MADRID ? '' : '_barcelona';
  const NOMBRE = MADRID ? 'Madrid' : 'Barcelona';
  const usuarioDe = quien => ({ rol: quien.rol });

  // ── Quién: la ficha (Madrid) o la cuenta de BOLT (Barcelona) ─────────────
  const ESQUEMA_PERSONA = MADRID
    ? { conductor_id: { type: 'integer', minimum: 1, description: 'El nº de ficha del conductor (el id de buscar_persona o de ver_recaudacion).' } }
    : { cuenta: { type: 'string', pattern: '^[0-9a-fA-F-]{8,36}$', description: 'La cuenta de BOLT de la persona: los 8 primeros caracteres que da ver_recaudacion_barcelona.' } };
  const CAMPO_PERSONA = MADRID ? 'conductor_id' : 'cuenta';

  /** El identificador de la cuenta de Barcelona que empieza así, si es una sola. */
  async function cuentaDe(ref) {
    const r = String(ref || '').trim().toLowerCase();
    const todas = (await svc().candidatos()).conductores;
    const casan = todas.filter(c => String(c.id).toLowerCase().startsWith(r));
    if (!casan.length) throw fallo(`No hay ninguna cuenta de BOLT de Barcelona que empiece por «${r}»: búscala con ver_recaudacion_barcelona.`);
    if (casan.length > 1) throw fallo(`Hay ${casan.length} cuentas que empiezan por «${r}»: da más caracteres.`);
    return casan[0].id;
  }
  /** La persona y lo que debe hoy. → { clave (para el servicio), nombre, etiqueta, pendiente, enPlantilla } */
  async function persona(args) {
    const clave = MADRID ? String(args.conductor_id) : await cuentaDe(args.cuenta);
    const f = await svc().ficha(clave).catch(e => {
      if (/no existe|Falta/.test(e.message)) throw fallo(MADRID ? `No hay ningún conductor con la ficha ${args.conductor_id} en la recaudación.` : 'Esa cuenta no está en la recaudación de Barcelona.');
      throw e;
    });
    const nombre = corto(f.conductor.nombre || 'Sin nombre', 45);
    return { clave, ficha: f, nombre, etiqueta: MADRID ? `${nombre} (ficha ${args.conductor_id})` : `${nombre} (cuenta ${clave.slice(0, PREFIJO)})`,
      pendiente: Number(f.total.pendiente) || 0, enPlantilla: !!f.conductor.enPlantilla };
  }

  const movimientoParaLaIA = m => ({
    movimiento_id: Number(m.id), fecha: m.fecha, tipo: m.tipo, que: QUE[m.tipo] || m.tipo, importe: m.importe,
    ...(m.tipo === 'transferencia' ? { id_transferencia: m.referencia || null } : {}),
    observacion: corto(m.observacion, 80) || null, anulado: !!m.anulado,
    ...(m.anulado ? { motivo_anulacion: corto(m.anuladoMotivo, 80) || null } : {}),
  });

  // ── Leer ─────────────────────────────────────────────────────────────────
  const ver = {
    nombre: `ver_recaudacion${SUF}`,
    titulo: `Recaudación de ${NOMBRE}: lo que debe alguien y sus movimientos`,
    descripcion:
      `Lee la recaudación del efectivo de ${NOMBRE} (lo que cada conductor debe a la casa por lo que cobró en efectivo en BOLT). ` +
      (MADRID
        ? 'Con «buscar» (un nombre) da los conductores de la recaudación con su nº de ficha; con «conductor_id», lo que debe hoy '
        : 'Con «buscar» (un nombre) da las cuentas de BOLT de Barcelona con su «cuenta» (los 8 primeros caracteres); con «cuenta», lo que debe hoy ') +
      'en total (pendiente = lo de BOLT + el cambio que se le dio − lo entregado), lo entregado y sus últimos movimientos con su movimiento_id ' +
      '(para anularlos); con «salidas»: true, el efectivo que hay en la caja y las últimas salidas de caja. ' +
      (MADRID ? 'También dice quién puede recibir efectivo (recibido_por de apuntar_cobro). ' : '') +
      'Solo lee. No da teléfonos, DNI ni quién apuntó cada cosa.',
    ruta: ['GET', `${BASE}/api/cuadro`],
    entrada: {
      type: 'object', additionalProperties: false,
      properties: {
        buscar: { type: 'string', minLength: 2, maxLength: 60, description: 'Parte del nombre (sin tildes da igual).' },
        ...ESQUEMA_PERSONA,
        salidas: { type: 'boolean', description: 'true: el efectivo de la caja y las últimas salidas.' },
        movimientos: { type: 'integer', minimum: 1, maximum: 40, default: 12, description: 'Cuántos movimientos de la persona, los más nuevos. Por omisión 12.' },
      },
    },
    async ejecutar(args) {
      if (!args.buscar && !args[CAMPO_PERSONA] && !args.salidas) {
        throw fallo(`Dime qué miro: «buscar» (un nombre), «${CAMPO_PERSONA}» o «salidas»: true.`);
      }
      return legible(async () => {
        const out = { sede: sede };
        if (args.buscar) {
          const palabras = normalizar(args.buscar).split(' ').filter(Boolean);
          const todos = (await svc().candidatos()).conductores
            .filter(c => palabras.every(p => normalizar(c.nombre).includes(p)))
            .map(c => (MADRID ? { conductor_id: Number(c.id), nombre: c.nombre, en_plantilla: !!c.enPlantilla }
              : { cuenta: String(c.id).slice(0, PREFIJO), nombre: c.nombre, activa: !!c.enPlantilla }));
          out.encontrados = recortar(todos, 20);
          if (out.encontrados.total > 1) out.aviso = 'Hay varios: pregunta cuál es antes de apuntar nada.';
        }
        if (args[CAMPO_PERSONA]) {
          const p = await persona(args);
          const movs = p.ficha.quincenas.flatMap(q => q.movimientos)
            .sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : Number(b.id) - Number(a.id)));
          out.persona = {
            ...(MADRID ? { conductor_id: args.conductor_id } : { cuenta: p.clave.slice(0, PREFIJO) }),
            nombre: p.ficha.conductor.nombre, en_plantilla: p.enPlantilla,
            pendiente: p.pendiente, total_bolt: p.ficha.total.deuda, entregado: p.ficha.total.recaudado, cambio_dado: p.ficha.total.cambio,
          };
          out.movimientos = recortar(movs.map(movimientoParaLaIA), args.movimientos);
        }
        if (args.salidas) {
          const [c, s] = await Promise.all([svc().cuadre(), svc().salidas({ limite: 20 })]);
          out.caja = { efectivo: c.efectivo, cambio_en_la_calle: c.cambio, pendiente_de_todos: c.pendiente };
          out.salidas = recortar(s.map(movimientoParaLaIA), 20);
        }
        if (MADRID && (args[CAMPO_PERSONA] || args.buscar)) {
          out.reciben_efectivo = (await caja().receptores()).map(r => ({ usuario_id: Number(r.id), nombre: r.nombre, suplente: !!r.suplente }));
        }
        return out;
      });
    },
  };

  // ── Apuntar un cobro ─────────────────────────────────────────────────────
  const formas = MADRID ? ['en_mano', 'transferencia', 'cambio'] : ['en_mano', 'transferencia', 'cambio', 'nomina'];
  const cobro = {
    nombre: `apuntar_cobro${SUF}`,
    titulo: `Apuntar un cobro en la recaudación de ${NOMBRE}`,
    descripcion:
      `Apunta dinero de un conductor en la recaudación de ${NOMBRE}, como «Cobrar» de su pantalla: ` +
      '«en_mano» (lo trae en efectivo: entra en la caja y baja lo que debe; mejor con el recuento de billetes, que manda sobre el importe' +
      (MADRID ? ', y con quién lo recibió —recibido_por, de los que «reciben efectivo»; si no se dice y quien pide es de ellos, es quien pide—' : '') + '), ' +
      '«transferencia» (baja lo que debe sin tocar la caja; el ID de la transferencia es obligatorio y no se repite), ' +
      '«cambio» (se le da suelto para trabajar: sale de la caja y le sube lo que debe)' +
      (MADRID ? '. Un descuento de NÓMINA en Madrid no va aquí: va por Descuentos en nómina.' : ', «nomina» (descuento de nómina: solo con la llave de descuentos de nómina de Barcelona).') +
      ' No admite fechas futuras. El resumen dice el importe exacto y lo que le quedará por entregar. ' + PREPARA,
    ruta: ['POST', `${BASE}/api/movimiento`],
    escribe: true,
    entrada: {
      type: 'object', additionalProperties: false, required: [CAMPO_PERSONA, 'forma'],
      properties: {
        ...ESQUEMA_PERSONA,
        forma: { type: 'string', enum: formas, description: 'Cómo llega el dinero.' },
        billetes: ESQUEMA_BILLETES,
        importe: { type: 'number', exclusiveMinimum: 0, maximum: 1000000, description: 'En euros, con dos decimales como mucho. Con billetes, tiene que cuadrar con ellos.' },
        ...(MADRID ? { recibido_por: { type: 'integer', minimum: 1, description: 'El usuario que recibió el efectivo (solo en mano): uno de reciben_efectivo de ver_recaudacion.' } } : {}),
        id_transferencia: { type: 'string', minLength: 1, maxLength: 100, description: 'El ID de la transferencia (obligatorio en «transferencia»).' },
        fecha: { type: 'string', format: 'date', description: 'AAAA-MM-DD; por omisión hoy. Nunca futura.' },
        observacion: { type: 'string', maxLength: 255, description: 'Opcional: p. ej. «entrega de la quincena».' },
      },
    },
    async preparar(args, quien) {
      const tipo = FORMAS[args.forma];
      if ((tipo === 'transferencia' || tipo === 'nomina') && args.billetes) throw fallo('Una transferencia o un descuento de nómina no lleva billetes: solo «importe».');
      if (!args.billetes && args.importe == null) throw fallo('Falta el dinero: «billetes» (el recuento) o «importe».');
      if (tipo !== 'transferencia' && args.id_transferencia) throw fallo('«id_transferencia» es solo para «transferencia».');
      if (MADRID && tipo !== 'presencial' && args.recibido_por) throw fallo('«recibido_por» es solo para lo cobrado en mano.');
      return legible(async () => {
        const p = await persona(args);
        let recibidoPor = MADRID && tipo === 'presencial' ? args.recibido_por : undefined;
        const receptores = MADRID && tipo === 'presencial' ? await caja().receptores() : [];
        if (MADRID && tipo === 'presencial' && !recibidoPor) {
          // Como la pantalla: viene marcado quien apunta, si es de los que reciben.
          if (receptores.some(r => Number(r.id) === Number(quien.usuarioId))) recibidoPor = quien.usuarioId;
          else if (receptores.length) {
            throw fallo(`Di quién recibió el efectivo («recibido_por»): ${receptores.map(r => `${r.nombre} (${r.id})`).join(', ')}.`);
          }
        }
        const c = await svc().comprobarAnotacion({
          conductorId: p.clave, tipo, fecha: args.fecha, observacion: args.observacion,
          importe: args.importe != null ? importeDe(args.importe) : undefined,
          desglose: args.billetes ? aDesglose(args.billetes) : undefined,
          referencia: args.id_transferencia, recibidoPor: recibidoPor != null ? String(recibidoPor) : undefined,
        }, usuarioDe(quien), quien.usuarioId);
        const sube = tipo === 'cambio';
        const queda = Math.round((p.pendiente + (sube ? c.importe : -c.importe)) * 100) / 100;
        const receptor = c.recibidoPor ? (receptores.find(r => String(r.id) === c.recibidoPor) || {}).nombre : null;
        const recuento = c.desglose ? ` (${recuentoCorto(c.desglose)})` : '';
        const que = {
          presencial: `un cobro en mano de ${eur(c.importe)}${recuento} de`,
          transferencia: `una transferencia de ${eur(c.importe)} (ID ${corto(c.referencia, 30)}) de`,
          cambio: `${eur(c.importe)} de cambio entregado${recuento} a`,
          nomina: `un descuento de nómina de ${eur(c.importe)} a`,
        }[tipo];
        const resumen = frase(`Apuntar en la recaudación de ${NOMBRE} ${que} ${p.etiqueta}, con fecha ${dmy(c.fecha)}` +
          `${receptor ? `, recibido por ${corto(receptor, 30)}` : ''}: le quedarán ${eur(queda)} por entregar.`);
        return {
          resumen,
          detalle: { sede, persona: p.ficha.conductor.nombre, tipo: QUE[tipo], importe: c.importe, fecha: c.fecha, recuento: c.desglose ? desgloseEnTexto(c.desglose) : null,
            id_transferencia: c.referencia || null, recibido_por: receptor || null, pendiente_ahora: p.pendiente, pendiente_despues: queda,
            ...(p.enPlantilla ? {} : { aviso: 'Ya no está en la plantilla.' }) },
          datos: { conductorId: p.clave, tipo, importe: c.importe.toFixed(2), desglose: c.desglose, fecha: c.fecha,
            observacion: args.observacion || '', referencia: c.referencia, recibidoPor: c.recibidoPor },
        };
      });
    },
    async ejecutar(d, quien) {
      const r = await legible(() => svc().anotar(d, usuarioDe(quien), quien.usuarioId));
      const out = { hecho: `${QUE[d.tipo]} apuntado: ${eur(r.importe)} con fecha ${dmy(r.fecha)} (movimiento ${r.id}).`, movimiento_id: Number(r.id) };
      if (MADRID && d.tipo === 'presencial') out.comprobante = `${BASE}/api/movimiento/${r.id}/comprobante`;
      return out;
    },
  };

  // ── Sacar dinero de la caja ──────────────────────────────────────────────
  const salida = {
    nombre: `apuntar_salida_caja${SUF}`,
    titulo: `Apuntar una salida de la caja de ${NOMBRE}`,
    descripcion:
      `Apunta dinero que SALE de la caja de efectivo de ${NOMBRE} («Salida de caja» de su pantalla): al banco, a gastos de la empresa, ` +
      'a la caja chica o para pagar nóminas. Baja el efectivo de la caja y NO cambia lo que deben los conductores. La observación es obligatoria ' +
      '(a qué va el dinero: es lo que se mira cuando la caja no cuadra). El resumen dice el importe y cómo queda la caja. ' + PREPARA,
    ruta: ['POST', `${BASE}/api/movimiento`],
    escribe: true,
    entrada: {
      type: 'object', additionalProperties: false, required: ['destino', 'importe', 'observacion'],
      properties: {
        destino: { type: 'string', enum: Object.keys(DESTINOS), description: 'A dónde va el dinero.' },
        importe: { type: 'number', exclusiveMinimum: 0, maximum: 1000000, description: 'En euros, con dos decimales como mucho.' },
        fecha: { type: 'string', format: 'date', description: 'AAAA-MM-DD; por omisión hoy. Nunca futura.' },
        observacion: { type: 'string', minLength: 3, maxLength: 255, description: 'A qué va ese dinero.' },
      },
    },
    async preparar(args, quien) {
      return legible(async () => {
        const tipo = DESTINOS[args.destino];
        const c = await svc().comprobarAnotacion({ tipo, importe: importeDe(args.importe), fecha: args.fecha, observacion: args.observacion },
          usuarioDe(quien), quien.usuarioId);
        const ahora = Number((await svc().cuadre()).efectivo) || 0;
        const despues = Math.round((ahora - c.importe) * 100) / 100;
        return {
          resumen: frase(`Sacar ${eur(c.importe)} de la caja de ${NOMBRE} (${c.etiqueta.toLowerCase()}) con fecha ${dmy(c.fecha)}, ` +
            `por «${corto(args.observacion, 60)}»: el efectivo de la caja pasa de ${eur(ahora)} a ${eur(despues)}.`),
          detalle: { sede, destino: c.etiqueta, importe: c.importe, fecha: c.fecha, efectivo_ahora: ahora, efectivo_despues: despues,
            ...(despues < 0 ? { aviso: 'La caja quedaría en negativo: comprueba el importe.' } : {}) },
          datos: { tipo, importe: c.importe.toFixed(2), fecha: c.fecha, observacion: args.observacion },
        };
      });
    },
    async ejecutar(d, quien) {
      const r = await legible(() => svc().anotar(d, usuarioDe(quien), quien.usuarioId));
      return { hecho: `Salida de caja apuntada: ${eur(r.importe)} con fecha ${dmy(r.fecha)} (movimiento ${r.id}).`, movimiento_id: Number(r.id) };
    },
  };

  // ── Anular un movimiento ─────────────────────────────────────────────────
  const anular = {
    nombre: `anular_movimiento_recaudacion${SUF}`,
    titulo: `Anular un movimiento de la recaudación de ${NOMBRE}`,
    descripcion:
      `Anula un movimiento de la recaudación de ${NOMBRE} (un cobro, una transferencia, un cambio o una salida de caja) con su motivo. ` +
      'No se borra: queda anulado, con quién y por qué. El movimiento_id sale de ver_recaudacion' + SUF + '. El de una remesa no se anula aquí. ' +
      'El resumen dice qué era, el importe y lo que cambia. ' + PREPARA,
    ruta: ['POST', `${BASE}/api/movimiento/:id/anular`],
    escribe: true,
    entrada: {
      type: 'object', additionalProperties: false, required: ['movimiento_id', 'motivo'],
      properties: {
        movimiento_id: { type: 'integer', minimum: 1, description: 'El movimiento (de ver_recaudacion' + SUF + ').' },
        motivo: { type: 'string', minLength: 3, maxLength: 255, description: 'Por qué se anula: es dinero.' },
      },
    },
    async preparar(args) {
      return legible(async () => {
        const m = await svc().comprobarAnulacion(args.movimiento_id, args.motivo);
        const quien_ = m.conductor ? `, de ${corto(m.conductor, 40)}` : '';
        const efecto = AL_ANULAR[m.tipo] || (m.tipo.startsWith('salida_') ? 'la caja vuelve a contar ese dinero' : 'deja de contar');
        return {
          resumen: frase(`Anular en la recaudación de ${NOMBRE} el movimiento ${m.id} (${(QUE[m.tipo] || m.tipo).toLowerCase()} de ${eur(m.importe)} ` +
            `del ${dmy(m.fecha)}${quien_}), por «${corto(args.motivo, 60)}»: ${efecto}.`),
          detalle: { sede, movimiento_id: Number(m.id), tipo: QUE[m.tipo] || m.tipo, importe: m.importe, fecha: m.fecha, persona: m.conductor || null,
            ...(m.tipo === 'transferencia' ? { id_transferencia: m.referencia || null } : {}) },
          datos: { id: m.id, motivo: args.motivo },
        };
      });
    },
    async ejecutar(d, quien) {
      await legible(() => svc().anular(d.id, quien.usuarioId, d.motivo));
      return { hecho: `Movimiento ${d.id} anulado.` };
    },
  };

  return [ver, cobro, salida, anular];
}

// ============================================================================
// LAS REMESAS (Madrid): el gasto que pagó el conductor y se le devuelve
// ============================================================================
// Apuntarla es de quien entra en Recaudación (queda pendiente de aprobación);
// aprobarla, cambiar el estado de una aprobada y anularla, de la llave
// '/recaudacion/remesas/aprobar' (y el superadmin y el desarrollador, como en
// toda la caja: remesas.service.puedeAprobar). «Pagada con efectivo de BOLT»
// le baja lo que debe entregar. Sin comprobante de pago no se apunta ni se le
// cambia el estado: la IA lo sube del disco (pedir_enlace_subida) y lo da como
// fichero_id. Nunca sale el IBAN, ni enmascarado.

const ctxRemesa = quien => ({ usuario: { rol: quien.rol }, usuarioId: quien.usuarioId });
const ESTADOS_REMESA = ['pendiente_aprobacion', 'pendiente_pago', 'efectivo_bolt', 'nomina', 'cuenta'];
const remesaParaLaIA = r => ({
  remesa_id: Number(r.id), conductor_id: r.conductorId ? Number(r.conductorId) : null, conductor: r.conductor || r.beneficiario || null,
  fecha: r.fecha, concepto: r.concepto || null, importe: r.importe, estado: r.estado, estado_texto: r.estadoTexto,
  comprobantes: r.comprobantes || 0, pagada_con_su_efectivo: !!r.conMovimiento, pendiente_de_entregar_del_conductor: r.pendienteConductor,
});
const QUEDA = {
  pendiente_aprobacion: 'queda pendiente de aprobación (avisa a quien aprueba)',
  pendiente_pago: 'queda aprobada y pendiente de pago',
  efectivo_bolt: 'se paga con su efectivo de BOLT',
  nomina: 'se paga en su nómina',
  cuenta: 'se paga por transferencia a su cuenta',
};

const verRemesas = {
  nombre: 'ver_remesas',
  titulo: 'Las remesas de los conductores',
  descripcion:
    'Las remesas de Madrid (Recaudación › Remesas): los gastos que pagó un conductor (combustible, ITV, lavado, parking…) y se le devuelven, con ' +
    'su remesa_id, conductor, fecha, concepto, importe, estado (pendiente de aprobación, de pago, pagada con su efectivo, en nómina, en su cuenta), ' +
    'si tienen comprobante y lo que le queda por entregar al conductor. Filtra por «conductor_id» y por «estado». Sin IBAN. Solo lee.',
  ruta: ['GET', '/recaudacion/api/remesas'],
  entrada: {
    type: 'object', additionalProperties: false,
    properties: {
      conductor_id: { type: 'integer', minimum: 1 },
      estado: { type: 'string', enum: ESTADOS_REMESA },
    },
  },
  async ejecutar(args, quien) {
    return legible(async () => {
      const l = await remesas().lista(ctxRemesa(quien));
      if (l.sinMigracion) return { sin_remesas: true, aviso: 'Las remesas aún no están en esta base (falta la migración 266).' };
      const filas = l.filas.filter(r => (!args.conductor_id || Number(r.conductorId) === args.conductor_id) && (!args.estado || r.estado === args.estado));
      return { puedes_aprobar: !!l.puedeAprobar, remesas: recortar(filas.map(remesaParaLaIA), 40) };
    });
  },
};

const apuntarRemesa = {
  nombre: 'apuntar_remesa',
  titulo: 'Apuntar una remesa (un gasto que se le devuelve al conductor)',
  descripcion:
    'Apunta una remesa en Recaudación › Remesas (Madrid): un gasto que pagó el conductor y la casa le devuelve. El comprobante de pago (ticket o ' +
    'factura, foto o PDF) es OBLIGATORIO: súbelo antes con pedir_enlace_subida y pasa su fichero_id. Quien no aprueba remesas la deja pendiente de ' +
    'aprobación; quien aprueba puede elegir el estado, y si no lo elige, con efectivo por entregar se paga con él (le baja lo que debe) y si no, ' +
    'queda pendiente de pago. «cuenta» necesita el IBAN en su ficha. El resumen dice el importe y cómo queda. ' + PREPARA,
  ruta: ['POST', '/recaudacion/api/remesas'],
  escribe: true,
  entrada: {
    type: 'object', additionalProperties: false, required: ['conductor_id', 'importe', 'concepto', 'fichero_id'],
    properties: {
      conductor_id: { type: 'integer', minimum: 1, description: 'La ficha del conductor.' },
      importe: { type: 'number', exclusiveMinimum: 0, maximum: 5000, description: 'En euros, dos decimales como mucho.' },
      concepto: { type: 'string', minLength: 2, maxLength: 200, description: 'Qué pagó: combustible, ITV, lavado, parking…' },
      fichero_id: { type: 'integer', minimum: 1, description: 'El comprobante de pago subido con pedir_enlace_subida.' },
      fecha: { type: 'string', format: 'date', description: 'AAAA-MM-DD; por omisión hoy. Nunca futura.' },
      fecha_documento: { type: 'string', format: 'date', description: 'La fecha del ticket o la factura.' },
      cif: { type: 'string', maxLength: 30 },
      numero_documento: { type: 'string', maxLength: 80 },
      notas: { type: 'string', maxLength: 1000 },
      estado: { type: 'string', enum: ESTADOS_REMESA, description: 'Solo quien aprueba: cómo queda al apuntarla.' },
    },
  },
  async preparar(args, quien) {
    return legible(async () => {
      const f = await ficheros().ver(args.fichero_id, quien);
      const d = { conductorId: args.conductor_id, importe: importeDe(args.importe), concepto: args.concepto, fecha: args.fecha,
        fechaDocumento: args.fecha_documento, cif: args.cif, numeroDocumento: args.numero_documento, notas: args.notas, estado: args.estado };
      if (args.estado && !await remesas().puedeAprobar(ctxRemesa(quien))) throw fallo('Elegir el estado es de quien aprueba las remesas: sin él, queda pendiente de aprobación.');
      const c = await remesas().comprobarAlta(d, ctxRemesa(quien));
      const dinero = c.estado === 'efectivo_bolt'
        ? `le baja ${eur(c.importe)} de lo que debe entregar (ahora ${eur(c.pendiente)})` : QUEDA[c.estado];
      return {
        resumen: frase(`Apuntar una remesa de ${eur(c.importe)} (${corto(c.concepto, 40)}) a ${corto(c.conductor, 45)} (ficha ${args.conductor_id}) ` +
          `con el comprobante «${corto(f.nombre, 40)}»: ${dinero}.`),
        detalle: { conductor: c.conductor, importe: c.importe, concepto: c.concepto, fecha: c.fecha, estado: c.etiqueta, comprobante: f.nombre },
        datos: { remesa: d, ficheroId: args.fichero_id },
      };
    });
  },
  async ejecutar(d, quien) {
    return legible(async () => {
      const f = await ficheros().tomar(d.ficheroId, quien);
      const r = await remesas().crearConComprobante(d.remesa, f, ctxRemesa(quien));
      return { hecho: `Remesa ${r.id} apuntada: ${QUEDA[r.estado] || r.estado}.`, remesa_id: Number(r.id), estado: r.estado };
    });
  },
};

const cambiarEstadoRemesa = {
  nombre: 'cambiar_estado_remesa',
  titulo: 'Aprobar una remesa o cambiar cómo se paga',
  descripcion:
    'Cambia el estado de una remesa de Madrid: aprobarla (sacarla de «pendiente_aprobacion») o volverla a ella es de quien aprueba las remesas; ' +
    '«efectivo_bolt» la paga con el efectivo que tiene por entregar (le baja lo que debe), salir de ahí se lo vuelve a subir; «nomina», ' +
    '«cuenta» (necesita IBAN en su ficha) y «pendiente_pago». Sin comprobante no se cambia. El remesa_id sale de ver_remesas. ' + PREPARA,
  ruta: ['POST', '/recaudacion/api/remesas/:id/estado'],
  escribe: true,
  entrada: {
    type: 'object', additionalProperties: false, required: ['remesa_id', 'estado'],
    properties: {
      remesa_id: { type: 'integer', minimum: 1 },
      estado: { type: 'string', enum: ESTADOS_REMESA },
      nota: { type: 'string', maxLength: 300 },
    },
  },
  async preparar(args, quien) {
    return legible(async () => {
      const c = await remesas().comprobarEstado(args.remesa_id, { estado: args.estado }, ctxRemesa(quien));
      const r = c.remesa;
      const dinero = c.dinero === 'baja' ? `: le baja ${eur(r.importe)} de lo que debe entregar`
        : c.dinero === 'vuelve' ? `: deja de pagarse con su efectivo y vuelve a deber ${eur(r.importe)}` : '';
      const verbo = c.antes === 'pendiente_aprobacion' ? 'Aprobar' : 'Cambiar';
      return {
        resumen: frase(`${verbo} la remesa ${r.id} de ${eur(r.importe)} (${corto(r.concepto, 40)}) de ${corto(r.conductor || r.beneficiario, 45)}: ` +
          `pasa de «${r.estadoTexto}» a «${(remesas().ESTADOS.find(e => e.codigo === c.estado) || {}).etiqueta}»${dinero}.`),
        detalle: { remesa: remesaParaLaIA(r) },
        datos: { id: r.id, estado: c.estado, nota: args.nota || '' },
      };
    });
  },
  async ejecutar(d, quien) {
    const r = await legible(() => remesas().cambiarEstado(d.id, { estado: d.estado, nota: d.nota }, ctxRemesa(quien)));
    return { hecho: `Remesa ${d.id}: ${QUEDA[r.estado] || r.estado}.`, estado: r.estado };
  },
};

const anularRemesa = {
  nombre: 'anular_remesa',
  titulo: 'Anular una remesa',
  descripcion:
    'Anula una remesa de Madrid con su motivo (no se borra). Si estaba pagada con su efectivo, el descuento se anula y vuelve a deberlo. La anula ' +
    'quien aprueba las remesas, o quien la apuntó mientras espera aprobación. ' + PREPARA,
  ruta: ['POST', '/recaudacion/api/remesas/:id/anular'],
  escribe: true,
  entrada: {
    type: 'object', additionalProperties: false, required: ['remesa_id', 'motivo'],
    properties: { remesa_id: { type: 'integer', minimum: 1 }, motivo: { type: 'string', minLength: 3, maxLength: 500 } },
  },
  async preparar(args, quien) {
    return legible(async () => {
      const c = await remesas().comprobarAnulacion(args.remesa_id, { motivo: args.motivo }, ctxRemesa(quien));
      const r = c.remesa;
      return {
        resumen: frase(`Anular la remesa ${r.id} de ${eur(r.importe)} (${corto(r.concepto, 40)}) de ${corto(r.conductor || r.beneficiario, 45)}, ` +
          `por «${corto(args.motivo, 60)}»${c.conMovimiento ? `: se anula su descuento y vuelve a deber ${eur(r.importe)}` : ''}.`),
        detalle: { remesa: remesaParaLaIA(r) },
        datos: { id: r.id, motivo: args.motivo },
      };
    });
  },
  async ejecutar(d, quien) {
    await legible(() => remesas().anular(d.id, { motivo: d.motivo }, ctxRemesa(quien)));
    return { hecho: `Remesa ${d.id} anulada.` };
  },
};

// ============================================================================
// LA CAJA (Madrid): el conteo del lunes, el arqueo mensual y sus firmas
// ============================================================================
// Llaves: '/caja' para verla, '/caja/contar' y '/caja/firmar' para lo suyo
// (solo las filas de verdad: el superadmin cuenta o firma solo si se las dieron;
// caja.service.puede). El testigo, por la función «Testigo del arqueo de caja».

const ETIQ_CONTEO = { semanal: 'el conteo del lunes', mensual: 'el arqueo mensual' };
const conteoParaLaIA = (a, quien) => ({
  conteo_id: Number(a.id), tipo: a.tipo, fecha: a.fecha, contado: a.contado, el_erp_decia: a.atesorado, diferencia: a.diferencia,
  estado: a.estado, contado_por_mi: Number(a.contado_por) === Number(quien.usuarioId),
  firmado: !!a.firmado_el, requiere_testigo: !!a.requiere_testigo, con_testigo: !!a.testigo, validado: !!a.validado_externo,
});

const estadoCaja = {
  nombre: 'estado_caja',
  titulo: 'La caja de efectivo: lo que dice el ERP y los conteos',
  descripcion:
    'Lo que dice el ERP de la caja de efectivo de Madrid ahora (atesorado = lo que debería haber en el cajón; recaudado desde el último conteo; ' +
    'fondo fijo de cambio y disponible) y los últimos conteos (el del lunes y el arqueo mensual) con su conteo_id, lo contado, la diferencia y ' +
    'lo que les falta (firma, testigo, validación). También dice qué puedes hacer tú (contar, firmar, ser testigo). Solo lee.',
  ruta: ['GET', '/caja/api/lista'],
  entrada: {
    type: 'object', additionalProperties: false,
    properties: { conteos: { type: 'integer', minimum: 1, maximum: 30, default: 8, description: 'Cuántos conteos, los más nuevos. Por omisión 8.' } },
  },
  async ejecutar(args, quien) {
    return legible(async () => {
      const l = await caja().lista(yo(quien));
      if (l.sinTabla) return { sin_caja: true, aviso: 'La caja aún no está en esta base (falta la migración 314).' };
      const a = l.ahora;
      return {
        ahora: { atesorado: a.atesorado, recaudado_desde_el_ultimo_conteo: a.recaudado, cobros: a.cobros, fondo_de_cambio: a.fondo, disponible: a.disponible,
          ultimo_conteo: a.ultimo ? { conteo_id: Number(a.ultimo.id), tipo: a.ultimo.tipo, fecha: a.ultimo.fecha } : null },
        puedes: { contar: !!l.puede.contar, firmar: !!l.puede.firmar, ser_testigo: !!l.puede.testigo },
        conteos: recortar(l.filas.map(x => conteoParaLaIA(x, quien)), args.conteos),
      };
    });
  },
};

const contarCaja = {
  nombre: 'contar_caja',
  titulo: 'Contar la caja (el lunes o el arqueo mensual)',
  descripcion:
    'Apunta el conteo de la caja de efectivo de Madrid, billete a billete («Contar la caja»): el del lunes (llave «Caja · contar») o el arqueo ' +
    'mensual (además, la de firmar). Se guarda lo contado y lo que dice el ERP en ese momento. Si no cuadra al céntimo, crea la tarea de ' +
    'investigación para quien cuenta y un aviso urgente a quien firma; si quien firma recibió efectivo esa semana, hará falta testigo. Uno de cada ' +
    'tipo por día. El resumen dice lo contado, lo que dice el ERP y la diferencia. ' + PREPARA,
  ruta: ['POST', '/caja/api/arqueo'],
  escribe: true,
  puedeUsar: quien => quien.puede('/caja/contar'),
  entrada: {
    type: 'object', additionalProperties: false, required: ['billetes'],
    properties: {
      tipo: { type: 'string', enum: ['semanal', 'mensual'], default: 'semanal', description: '«semanal» (el del lunes) o «mensual» (el arqueo).' },
      billetes: ESQUEMA_BILLETES,
      nota: { type: 'string', maxLength: 500, description: 'Opcional.' },
    },
  },
  async preparar(args, quien) {
    return legible(async () => {
      const c = await caja().comprobarConteo({ tipo: args.tipo, desglose: aDesglose(args.billetes) }, yo(quien));
      const dif = c.diferencia === 0 ? 'cuadra al céntimo'
        : `${c.diferencia > 0 ? 'sobran' : 'faltan'} ${eur(Math.abs(c.diferencia))} (crea la tarea de investigación y avisa a quien firma)`;
      return {
        resumen: frase(`Apuntar ${ETIQ_CONTEO[c.tipo]} de la caja de hoy ${dmy(c.fecha)}: contado ${eur(c.contado)} (${recuentoCorto(c.desglose)}); ` +
          `el ERP dice ${eur(c.atesorado)}: ${dif}${c.requiereTestigo ? '. Hará falta testigo' : ''}.`),
        detalle: { tipo: c.etiqueta, fecha: c.fecha, contado: c.contado, recuento: desgloseEnTexto(c.desglose), el_erp_dice: c.atesorado,
          recaudado: c.recaudado, fondo: c.fondo, disponible: c.disponible, diferencia: c.diferencia, requiere_testigo: c.requiereTestigo },
        datos: { tipo: c.tipo, desglose: c.desglose, nota: args.nota || '' },
      };
    });
  },
  async ejecutar(d, quien) {
    const r = await legible(() => caja().contar({ tipo: d.tipo, desglose: d.desglose, nota: d.nota }, yo(quien)));
    return {
      hecho: `Conteo apuntado (nº ${r.id}): contado ${eur(r.contado)}, el ERP decía ${eur(r.atesorado)}${r.diferencia ? `, diferencia de ${eur(r.diferencia)}` : ': cuadra'}.`,
      conteo_id: Number(r.id), diferencia: r.diferencia, requiere_testigo: !!r.requiereTestigo,
    };
  },
};

const ACCION_CONTEO = {
  firmar: (a, q) => `Firmar ${ETIQ_CONTEO[a.tipo]} de la caja del ${dmy(a.fecha)} (contado ${eur(a.contado)}, el ERP decía ${eur(a.atesorado)})${q === 'firmado' ? ': queda firmado' : ': queda a falta del testigo'}.`,
  testigo: (a, q, ext) => `${ext ? `Apuntar a ${corto(ext, 40)} como testigo (sin usuario) de` : 'Firmar como testigo'} ${ETIQ_CONTEO[a.tipo]} de la caja del ${dmy(a.fecha)} (contado ${eur(a.contado)})${q === 'firmado' ? ': queda firmado' : ': aún falta la firma'}.`,
  validar: (a, q, ext) => `Registrar que ${corto(ext, 40)} validó el arqueo mensual de la caja del ${dmy(a.fecha)} (contado ${eur(a.contado)}, el ERP decía ${eur(a.atesorado)}): queda firmado.`,
};

const firmarConteo = {
  nombre: 'firmar_conteo_caja',
  titulo: 'Firmar un conteo de la caja (firma, testigo o validación)',
  descripcion:
    'Cierra un conteo de la caja de Madrid: «firmar» el del lunes (llave «Caja · firmar»; no lo firma quien lo contó), «testigo» (quien tiene ' +
    'la función de testigo firma con su usuario; o quien cuenta o firma apunta la firma de un testigo SIN usuario, con su nombre en «externo») o ' +
    '«validar» el arqueo mensual (quien firma apunta quién lo validó, en «externo»). El conteo_id sale de estado_caja. ' + PREPARA,
  ruta: ['POST', '/caja/api/arqueo/:id/firmar'],
  escribe: true,
  entrada: {
    type: 'object', additionalProperties: false, required: ['conteo_id', 'accion'],
    properties: {
      conteo_id: { type: 'integer', minimum: 1, description: 'El conteo (de estado_caja).' },
      accion: { type: 'string', enum: ['firmar', 'testigo', 'validar'] },
      externo: { type: 'string', minLength: 2, maxLength: 80, description: 'El nombre del testigo sin usuario, o de quien validó el arqueo mensual.' },
      nota: { type: 'string', maxLength: 300, description: 'Opcional (testigo o validación).' },
    },
  },
  async preparar(args, quien) {
    if (args.accion === 'firmar' && args.externo) throw fallo('Para firmar no hace falta «externo»: firma quien pide, con su usuario.');
    if (args.accion === 'validar' && !args.externo) throw fallo('Di quién validó el arqueo mensual («externo»).');
    return legible(async () => {
      const r = await caja().comprobarCierre(args.accion, args.conteo_id, { externo: args.externo }, yo(quien));
      return {
        resumen: frase(ACCION_CONTEO[args.accion](r.arqueo, r.quedara, args.externo)),
        detalle: { conteo: conteoParaLaIA(r.arqueo, quien), quedara: r.quedara },
        datos: { accion: args.accion, id: r.arqueo.id, externo: args.externo || '', nota: args.nota || '' },
      };
    });
  },
  async ejecutar(d, quien) {
    const c = caja();
    const r = await legible(() => (d.accion === 'firmar' ? c.firmar(d.id, yo(quien))
      : d.accion === 'testigo' ? c.testigo(d.id, { externo: d.externo, nota: d.nota }, yo(quien))
        : c.validar(d.id, { externo: d.externo, nota: d.nota }, yo(quien))));
    return { hecho: `Conteo ${d.id}: ${r.estado === 'firmado' ? 'firmado' : 'apuntado; aún le falta algo para quedar firmado'}.`, estado: r.estado };
  },
};

const anularConteo = {
  nombre: 'anular_conteo_caja',
  titulo: 'Anular un conteo de la caja',
  descripcion:
    'Anula un conteo de la caja de Madrid que se contó mal (no se borra: queda anulado con su motivo, y las tarjetas de firma y testigo que ' +
    'esperaban se cierran). Lo hace quien cuenta o firma la caja. Después se puede volver a contar ese día. ' + PREPARA,
  ruta: ['POST', '/caja/api/arqueo/:id/anular'],
  escribe: true,
  entrada: {
    type: 'object', additionalProperties: false, required: ['conteo_id', 'motivo'],
    properties: {
      conteo_id: { type: 'integer', minimum: 1, description: 'El conteo (de estado_caja).' },
      motivo: { type: 'string', minLength: 3, maxLength: 300, description: 'Por qué se anula.' },
    },
  },
  async preparar(args, quien) {
    return legible(async () => {
      const r = await caja().comprobarCierre('anular', args.conteo_id, { motivo: args.motivo }, yo(quien));
      const a = r.arqueo;
      return {
        resumen: frase(`Anular ${ETIQ_CONTEO[a.tipo]} de la caja del ${dmy(a.fecha)} (contado ${eur(a.contado)}, nº ${a.id}), por «${corto(args.motivo, 80)}»: se podrá volver a contar.`),
        detalle: { conteo: conteoParaLaIA(a, quien) },
        datos: { id: a.id, motivo: args.motivo },
      };
    });
  },
  async ejecutar(d, quien) {
    await legible(() => caja().anular(d.id, { motivo: d.motivo }, yo(quien)));
    return { hecho: `Conteo ${d.id} anulado.` };
  },
};

// ============================================================================
// LA NÓMINA: congelar la variable del mes, y el cierre ante la gestoría
// ============================================================================

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const ESQUEMA_MES = (que) => ({ type: 'string', pattern: '^\\d{4}-(0[1-9]|1[0-2])$', description: `AAAA-MM: ${que}` });
function mesAno(s) {
  const [ano, mes] = String(s).split('-').map(Number);
  if (!(ano >= 2024 && ano <= 2100)) throw fallo('Mes o año no válidos');
  return { mes, ano, texto: `${MESES[mes - 1]} de ${ano}` };
}

const cerrarNomina = {
  nombre: 'cerrar_nomina_mes',
  titulo: 'Congelar la nómina (variable) de un mes',
  descripcion:
    'Congela la nómina variable de un mes en /nominas («Congelar»): se guardan los números de cada conductor tal cual y ya no se recalculan ' +
    '(es lo que se paga). «mes» es el mes de PAGO (desde noviembre de 2026, sus variables van del 26 del mes anterior al 25). Calcula primero ' +
    'el mes: el resumen dice cuántos conductores y el total exacto. Si al confirmar los números ya no son esos, no se congela. No congela un mes ' +
    'que ya lo está (reabrirlo es del desarrollador). ' + PREPARA,
  ruta: ['POST', '/nominas/congelar'],
  escribe: true,
  coste: 'alto',
  entrada: {
    type: 'object', additionalProperties: false, required: ['mes'],
    properties: { mes: ESQUEMA_MES('el mes de pago de la nómina, p. ej. 2026-12.') },
  },
  async preparar(args) {
    const { mes, ano, texto } = mesAno(args.mes);
    return legible(async () => {
      const ya = (await nominas().mesesCongelados()).find(x => Number(x.mes) === mes && Number(x.ano) === ano);
      if (ya) throw fallo(`La nómina de ${texto} ya está congelada (${ya.conductores} conductores, ${eur(ya.total)}). Reabrirla es del desarrollador.`);
      const r = await nominas().calcular(mes, ano);
      if (!r.filas.length) throw fallo('No hay nadie con horas en el mes de trabajo: no hay nada que congelar');
      const total = Math.round(Number(r.totales.total) * 100) / 100;
      return {
        resumen: frase(`Congelar la nómina de ${texto} (${r.periodoTexto}): ${r.filas.length} conductores y ${eur(total)} en total. ` +
          'Ya no se recalcula; reabrirla es del desarrollador.'),
        detalle: { mes_de_pago: texto, periodo: r.periodoTexto, conductores: r.filas.length, total, sin_dni: (r.avisos || {}).sinDni || 0 },
        // La huella de cada fila: si al confirmar sale otra cosa, no se congela.
        datos: { mes, ano, conductores: r.filas.length, total, huella: nominas().huella(r) },
      };
    });
  },
  async ejecutar(d, quien) {
    const r = await legible(() => nominas().congelar(d.mes, d.ano, quien.usuarioId, { esperado: { conductores: d.conductores, total: d.total, huella: d.huella } }));
    return { hecho: `Nómina de ${MESES[d.mes - 1]} de ${d.ano} congelada: ${r.conductores} conductores, ${eur(r.total)}.`, conductores: r.conductores, total: r.total };
  },
};

const reabrirNomina = {
  nombre: 'reabrir_nomina_mes',
  titulo: 'Descongelar (borrar) la nómina congelada de un mes',
  descripcion:
    'BORRA la nómina congelada de un mes en /nominas («Descongelar») y el mes vuelve a calcularse con los datos de hoy: si ya se pagó, los ' +
    'números pueden salir distintos de lo pagado. Solo el desarrollador (el mismo candado que las migraciones). «mes» es el mes de PAGO. ' +
    'El resumen dice cuántos conductores y qué total se borran. ' + PREPARA,
  ruta: ['POST', '/nominas/descongelar'],
  escribe: true,
  puedeUsar: quien => quien.rol === 'desarrollador',
  entrada: {
    type: 'object', additionalProperties: false, required: ['mes'],
    properties: { mes: ESQUEMA_MES('el mes de pago de la nómina congelada, p. ej. 2026-11.') },
  },
  async preparar(args) {
    const { mes, ano, texto } = mesAno(args.mes);
    return legible(async () => {
      const ya = (await nominas().mesesCongelados()).find(x => Number(x.mes) === mes && Number(x.ano) === ano);
      if (!ya) throw fallo(`La nómina de ${texto} no está congelada: no hay nada que descongelar.`);
      return {
        resumen: frase(`BORRAR la nómina congelada de ${texto} (${ya.conductores} conductores, ${eur(ya.total)}): el mes vuelve a calcularse con los ` +
          'datos de hoy y, si ya se pagó, puede salir distinto de lo pagado.'),
        detalle: { mes_de_pago: texto, conductores: ya.conductores, total: ya.total },
        datos: { mes, ano },
      };
    });
  },
  async ejecutar(d, quien) {
    if (quien.rol !== 'desarrollador') throw fallo('Descongelar una nómina es solo del desarrollador.');
    const borrada = await legible(() => nominas().descongelar(d.mes, d.ano));
    if (!borrada) throw fallo(`La nómina de ${MESES[d.mes - 1]} de ${d.ano} ya no estaba congelada.`);
    return { hecho: `Nómina de ${MESES[d.mes - 1]} de ${d.ano} descongelada: vuelve a calcularse en vivo.` };
  },
};

const ETAPAS_A_MANO = ['variables', 'borrador', 'aprobada'];
const puedeCierre = quien => quien.puede('/gestoria/gestionar') || quien.puede('/gestoria/nomina');

const verCierre = {
  nombre: 'ver_cierre_nomina',
  titulo: 'El cierre de la nómina de un mes ante la gestoría',
  descripcion:
    'Las cuatro etapas del cierre de la nómina de un mes (Gestoría › Cierre del mes): proforma revisada, variables y descuentos enviados, borrador ' +
    'revisado y nómina aprobada, con su fecha, si está hecha, quién y cuándo, y si va con retraso; lo que falta antes de mandar las variables; el ' +
    'panel del mes (bruto, líquido y coste de la proforma de A3, líneas de variables, descuentos) y si la variable está congelada en Nóminas. ' +
    '«mes» es el mes de nómina (del 26 del anterior al 25). Solo lee.',
  ruta: ['GET', '/gestoria/api/cierre'],
  entrada: {
    type: 'object', additionalProperties: false,
    properties: { mes: ESQUEMA_MES('el mes de nómina; por omisión, el que está en curso.') },
  },
  async ejecutar(args, quien) {
    return legible(async () => {
      const c = cierre();
      const periodo = args.mes || await c.periodoDe(hoyMadrid());
      const { mes, ano } = mesAno(periodo);
      const [e, r, cong] = await Promise.all([c.estado(periodo, yo(quien)), c.resumenDe(periodo), nominas().mesesCongelados()]);
      const p = r.proforma;
      return {
        mes: periodo, texto: e.mes, desde: e.desde, hasta: e.hasta, cerrado: e.cerrado,
        etapas: e.etapas.map(x => ({ etapa: x.clave, titulo: x.titulo, se_marca_a_mano: !x.sola, fecha: x.venceEl, hecha: x.hecha, retraso: x.retraso,
          cuando: x.cuando || null, por: x.por || null, ...(x.detalle ? { detalle: x.detalle } : {}),
          ...(x.requisitos ? { requisitos: x.requisitos.map(q => ({ ok: q.ok, texto: q.texto })) } : {}) })),
        variable_congelada_en_nominas: cong.some(x => Number(x.mes) === mes && Number(x.ano) === ano),
        proforma: p ? { trabajadores: p.trabajadores, bruto: p.bruto, liquido: p.liquido, coste_empresa: p.coste, casos_por_decidir: p.quedan } : null,
        variables_para_a3: r.lineas || null,
        descuentos: r.descuentos || null,
      };
    });
  },
};

const marcarEtapa = {
  nombre: 'marcar_etapa_cierre_nomina',
  titulo: 'Marcar una etapa del cierre de la nómina (o aprobarla)',
  descripcion:
    'Marca hecha una etapa del cierre de la nómina de un mes ante la gestoría: «variables» (variables y descuentos enviados; si falta algo —la ' +
    'variable congelada, los descuentos cerrados, las líneas de A3— hace falta decir por qué en la nota), «borrador» (borrador revisado, después de ' +
    'las variables) o «aprobada» (nómina aprobada: SOLO quien tiene la llave «Gestoría · aprobar la nómina del mes», con las tres anteriores hechas). ' +
    'La proforma se marca sola. Cierra la tarjeta de esa etapa. ' + PREPARA,
  ruta: ['POST', '/gestoria/api/cierre/marcar'],
  escribe: true,
  puedeUsar: puedeCierre,
  entrada: {
    type: 'object', additionalProperties: false, required: ['mes', 'etapa'],
    properties: {
      mes: ESQUEMA_MES('el mes de nómina, p. ej. 2026-12.'),
      etapa: { type: 'string', enum: ETAPAS_A_MANO },
      nota: { type: 'string', maxLength: 2000, description: 'Obligatoria si se mandan las variables sin estar todo (di por qué).' },
    },
  },
  async preparar(args, quien) {
    mesAno(args.mes);
    return legible(async () => {
      const r = await cierre().comprobarMarcar({ periodo: args.mes, etapa: args.etapa, nota: args.nota }, yo(quien));
      let dinero = '';
      if (args.etapa === 'aprobada') {
        const p = (await cierre().resumenDe(args.mes)).proforma;
        if (p) dinero = `: según la proforma de A3, ${p.trabajadores} trabajadores, bruto ${eur(p.bruto)} y líquido ${eur(p.liquido)}`;
      }
      const verbo = args.etapa === 'aprobada' ? 'Aprobar la nómina' : `Marcar «${r.ya.titulo}» en el cierre de la nómina`;
      return {
        resumen: frase(`${verbo} de ${r.estado.mes} (del ${r.estado.desde} al ${r.estado.hasta})${dinero}.`),
        detalle: { etapa: r.ya.titulo, fecha_prevista: r.ya.vence, ...(r.ya.requisitos ? { requisitos: r.ya.requisitos.map(q => ({ ok: q.ok, texto: q.texto })) } : {}),
          ...(r.n ? { nota: r.n } : {}) },
        datos: { periodo: args.mes, etapa: args.etapa, nota: r.n },
      };
    });
  },
  async ejecutar(d, quien) {
    const r = await legible(() => cierre().marcar(d, yo(quien)));
    const e = r.estado.etapas.find(x => x.clave === d.etapa);
    return { hecho: `«${e.titulo}» marcada en el cierre de ${r.estado.mes}.`, cerrado: r.estado.cerrado };
  },
};

const deshacerEtapa = {
  nombre: 'deshacer_etapa_cierre_nomina',
  titulo: 'Deshacer una etapa del cierre de la nómina (o reabrir la aprobada)',
  descripcion:
    'Deshace una etapa marcada del cierre de la nómina de un mes, con motivo, de la última hacia atrás (no se deshacen las variables con el ' +
    'borrador marcado). Reabrir la aprobada es de quien la aprueba. Queda en la historia del mes. ' + PREPARA,
  ruta: ['POST', '/gestoria/api/cierre/deshacer'],
  escribe: true,
  puedeUsar: puedeCierre,
  entrada: {
    type: 'object', additionalProperties: false, required: ['mes', 'etapa', 'motivo'],
    properties: {
      mes: ESQUEMA_MES('el mes de nómina.'),
      etapa: { type: 'string', enum: ETAPAS_A_MANO },
      motivo: { type: 'string', minLength: 3, maxLength: 2000 },
    },
  },
  async preparar(args, quien) {
    mesAno(args.mes);
    return legible(async () => {
      const r = await cierre().comprobarDeshacer({ periodo: args.mes, etapa: args.etapa, motivo: args.motivo }, yo(quien));
      const e = r.estado.etapas.find(x => x.clave === args.etapa);
      if (!e.hecha) throw fallo('Esa etapa no está marcada');
      return {
        resumen: frase(`${args.etapa === 'aprobada' ? 'Reabrir la nómina aprobada' : `Deshacer «${e.titulo}» en el cierre de la nómina`} de ${r.estado.mes}, ` +
          `por «${corto(args.motivo, 80)}».`),
        detalle: { etapa: e.titulo, marcada: e.cuando, por: e.por },
        datos: { periodo: args.mes, etapa: args.etapa, motivo: r.m },
      };
    });
  },
  async ejecutar(d, quien) {
    const r = await legible(() => cierre().deshacer(d, yo(quien)));
    return { hecho: `Etapa deshecha en el cierre de ${r.estado.mes}.` };
  },
};

// ── Las variables para A3: las líneas a mano del mes ────────────────────────
// Lo que no sale del ERP (dietas, plus de calidad, festivos, una regularización,
// que puede ir en negativo) se apunta a mano en Gestoría › Variables, con su
// concepto de A3 y su motivo. Quien gestiona la gestoría; con las variables del
// mes ya marcadas enviadas en el cierre, el mes no se toca.
const variables = () => require('../../Gestoria/variables.service');

const verVariables = {
  nombre: 'ver_variables_nomina',
  titulo: 'Las variables para A3 de un mes (y el catálogo de conceptos)',
  descripcion:
    'Las líneas APUNTADAS A MANO en las variables de la nómina para A3 de un mes (Gestoría › Variables): persona, concepto de A3, importe, ' +
    'motivo y su linea_id (para anular_linea_variable); cuántas líneas salen del ERP (la variable y los descuentos, sin sus importes: se ' +
    'miran en la pantalla). Con «conductor_id», solo las suyas. Y el catálogo de conceptos (código, nombre, si paga o descuenta). Solo lee.',
  ruta: ['GET', '/gestoria/api/variables/lista'],
  entrada: {
    type: 'object', additionalProperties: false,
    properties: { mes: ESQUEMA_MES('el mes de nómina; por omisión, el que está en curso.'), conductor_id: { type: 'integer', minimum: 1 } },
  },
  async ejecutar(args, quien) {
    return legible(async () => {
      const l = await variables().lista(yo(quien));
      if (l.sinTabla) return { sin_variables: true, aviso: 'Las variables de A3 aún no están en esta base (falta la migración 300).' };
      const periodo = args.mes || l.actual;
      // Los importes de nómina de cada persona no salen, salvo los que se apuntaron a mano (los que la IA puede anular).
      const delMes = l.filas.filter(f => f.periodo === periodo && (!args.conductor_id || Number(f.conductor_id) === args.conductor_id));
      const aMano = delMes.filter(f => f.origen === 'manual');
      return {
        mes: periodo, puedes_apuntar: !!l.puedeGestionar, lineas_del_erp: delMes.length - aMano.length,
        lineas_a_mano: recortar(aMano.map(f => ({ linea_id: Number(f.id), conductor_id: Number(f.conductor_id), persona: f.nombre, concepto: f.concepto,
          que: f.concepto_nombre, importe: f.importe, motivo: corto(f.motivo, 100) })), 60),
        conceptos: (l.conceptos || []).filter(c => c.activo).map(c => ({ concepto: c.codigo, que: c.nombre, tipo: c.tipo, origen: c.origen })),
      };
    });
  },
};

const apuntarLinea = {
  nombre: 'apuntar_linea_variable',
  titulo: 'Apuntar a mano una línea de las variables para A3',
  descripcion:
    'Apunta a mano una línea de las variables de la nómina de un mes para A3 (Gestoría › Variables): una persona, un concepto del catálogo ' +
    '(ver_variables_nomina), el importe (en negativo para una regularización) y el motivo. Lo que sale del ERP (la variable, los descuentos) no ' +
    'se apunta así: se rehace con «Preparar desde el ERP». Con las variables del mes ya enviadas, no. El resumen dice el importe exacto. ' + PREPARA,
  ruta: ['POST', '/gestoria/api/variables/linea'],
  escribe: true,
  entrada: {
    type: 'object', additionalProperties: false, required: ['mes', 'conductor_id', 'concepto', 'importe', 'motivo'],
    properties: {
      mes: ESQUEMA_MES('el mes de nómina.'),
      conductor_id: { type: 'integer', minimum: 1 },
      concepto: { type: 'string', pattern: '^\\d{1,4}$', description: 'El código de A3 del concepto, p. ej. «066».' },
      importe: { type: 'number', minimum: -100000, maximum: 100000, description: 'En euros, dos decimales; negativo para descontar o regularizar.' },
      motivo: { type: 'string', minLength: 3, maxLength: 2000, description: 'Por qué: es lo que verá quien revise la nómina.' },
    },
  },
  async preparar(args, quien) {
    if (Math.abs(Math.round(args.importe * 100) - args.importe * 100) > 1e-6) throw fallo('«importe» va con dos decimales como mucho');
    return legible(async () => {
      const c = await variables().comprobarLinea({ periodo: args.mes, conductorId: args.conductor_id, concepto: args.concepto,
        importe: args.importe, motivo: args.motivo }, yo(quien));
      return {
        resumen: frase(`Apuntar a mano en las variables de ${c.mes} para A3 ${eur(c.importe)} de «${c.concepto.codigo} ${corto(c.concepto.nombre, 40)}» ` +
          `a ${corto(c.persona, 45)} (ficha ${c.conductorId}), por «${corto(c.motivo, 60)}».`),
        detalle: c,
        datos: { periodo: c.periodo, conductorId: c.conductorId, concepto: c.concepto.codigo, importe: c.importe, motivo: c.motivo },
      };
    });
  },
  async ejecutar(d, quien) {
    const r = await legible(() => variables().apuntar(d, yo(quien)));
    return { hecho: `Línea apuntada (nº ${r.id}): ${eur(d.importe)} del concepto ${d.concepto}.`, linea_id: Number(r.id) };
  },
};

const anularLinea = {
  nombre: 'anular_linea_variable',
  titulo: 'Anular una línea a mano de las variables para A3',
  descripcion:
    'Anula, con motivo, una línea apuntada A MANO en las variables de la nómina para A3 (las del ERP no: se rehacen). Con las variables del mes ' +
    'ya enviadas, no. El linea_id sale de ver_variables_nomina. ' + PREPARA,
  ruta: ['POST', '/gestoria/api/variables/linea/:id/anular'],
  escribe: true,
  entrada: {
    type: 'object', additionalProperties: false, required: ['linea_id', 'motivo'],
    properties: { linea_id: { type: 'integer', minimum: 1 }, motivo: { type: 'string', minLength: 3, maxLength: 2000 } },
  },
  async preparar(args, quien) {
    return legible(async () => {
      const l = await variables().comprobarAnulacion(args.linea_id, { motivo: args.motivo }, yo(quien));
      return {
        resumen: frase(`Anular la línea a mano de ${eur(l.importe)} de «${l.concepto} ${corto(l.concepto_nombre, 40)}» de ${corto(l.nombre, 45)} ` +
          `en las variables de ${l.mes}, por «${corto(args.motivo, 60)}».`),
        detalle: { linea_id: Number(l.id), persona: l.nombre, concepto: l.concepto, importe: l.importe, mes: l.mes },
        datos: { id: l.id, motivo: args.motivo },
      };
    });
  },
  async ejecutar(d, quien) {
    await legible(() => variables().anular(d.id, { motivo: d.motivo }, yo(quien)));
    return { hecho: `Línea ${d.id} anulada.` };
  },
};

// ── Las altas ante la gestoría ──────────────────────────────────────────────
const ACCION_ALTA = { pedida: 'solicitar', confirmada: 'confirmar', anulada: 'anular', sin_pedir: 'reabrir' };
const altaParaLaIA = a => ({
  alta_id: Number(a.id), conductor_id: Number(a.conductor_id), nombre: a.nombre, fecha_alta: a.fecha_alta, de_alta: !!a.de_alta,
  estado: a.estado, situacion: a.situacion ? a.situacion.etiqueta : null, primer_dia: a.primer_dia || null,
  dias_cotizados: a.dias_cotizados || 0, coste_estimado: a.coste == null ? null : a.coste,
});

const verAltas = {
  nombre: 'ver_altas_gestoria',
  titulo: 'Las altas nuevas ante la gestoría',
  descripcion:
    'Las altas de los contratos de plantilla propia nuevos ante la gestoría (Gestoría › Altas): de quién, desde cuándo, cómo van (sin pedir, ' +
    'pedida, confirmada, anulada; urgente si empieza sin el alta; no se presentó), su primer día con turno y los días cotizados. Con «conductor_id», ' +
    'solo las suyas. Las de los contratos dados de alta en la última hora pueden no salir aún. Sin DNI. Solo lee.',
  ruta: ['GET', '/gestoria/api/altas'],
  entrada: {
    type: 'object', additionalProperties: false,
    properties: {
      conductor_id: { type: 'integer', minimum: 1, description: 'Solo las de esta ficha.' },
      estado: { type: 'string', enum: ['pendiente', 'solicitada', 'confirmada', 'anulada'], description: 'Solo las que están así.' },
    },
  },
  async ejecutar(args, quien) {
    return legible(async () => {
      const l = await altas().listaSinSincronizar(yo(quien));
      if (l.sinTabla) return { sin_altas: true, aviso: 'Las altas ante la gestoría aún no están en esta base (falta la migración 304).' };
      const filas = l.filas.filter(a => (!args.conductor_id || Number(a.conductor_id) === args.conductor_id) && (!args.estado || a.estado === args.estado));
      return { altas: recortar(filas.map(altaParaLaIA), 40) };
    });
  },
};

const marcarAlta = {
  nombre: 'marcar_alta_gestoria',
  titulo: 'Marcar cómo va un alta ante la gestoría',
  descripcion:
    'Cambia cómo va un alta ante la gestoría (Gestoría › Altas): «pedida» (se le pidió a la gestoría), «confirmada» (la gestoría la confirmó: ' +
    'hace falta su justificante, ya adjunto en la pantalla o subido ahora con pedir_enlace_subida y dado como fichero_id; sin el alta ' +
    'confirmada no vincula coche), «anulada» (no llegó a empezar; nota ' +
    'obligatoria) o «sin_pedir» (se marcó por error; nota obligatoria). Lo hace quien gestiona la gestoría. Cierra la tarjeta y los avisos que ' +
    'tocan. El alta_id sale de ver_altas_gestoria. ' + PREPARA,
  ruta: ['POST', '/gestoria/api/altas/:id/solicitar'],
  escribe: true,
  entrada: {
    type: 'object', additionalProperties: false, required: ['alta_id', 'estado'],
    properties: {
      alta_id: { type: 'integer', minimum: 1 },
      estado: { type: 'string', enum: Object.keys(ACCION_ALTA), description: 'Cómo queda.' },
      nota: { type: 'string', maxLength: 2000, description: 'Obligatoria para anular o volver a sin pedir.' },
      fichero_id: { type: 'integer', minimum: 1, description: 'Solo al confirmarla: el justificante de la gestoría (el PDF del alta), subido con pedir_enlace_subida.' },
    },
  },
  async preparar(args, quien) {
    const accion = ACCION_ALTA[args.estado];
    if (args.fichero_id && accion !== 'confirmar') throw fallo('«fichero_id» (el justificante) es solo para confirmarla.');
    return legible(async () => {
      const f = args.fichero_id ? await ficheros().ver(args.fichero_id, quien) : null;
      const r = await altas().comprobarAccion(accion, String(args.alta_id), { nota: args.nota, traeJustificante: !!f }, yo(quien));
      const a = r.alta;
      const que = { solicitar: 'como pedida a la gestoría',
        confirmar: `como confirmada por la gestoría${f ? `, con «${corto(f.nombre, 40)}» como justificante` : ''} (ya podrá vincular coche)`,
        anular: `como anulada, por «${corto(args.nota, 60)}»`, reabrir: `otra vez sin pedir, por «${corto(args.nota, 60)}»` }[accion];
      return {
        resumen: frase(`Marcar el alta de ${corto(a.nombre, 45)} (ficha ${a.conductor_id}, alta del ${dmy(a.fecha_alta)}) ${que}.`),
        detalle: { alta: altaParaLaIA(a) },
        datos: { accion, id: String(a.id), nota: args.nota || '', ficheroId: args.fichero_id || null },
      };
    });
  },
  async ejecutar(d, quien) {
    const r = await legible(async () => (d.ficheroId
      ? altas().confirmarConJustificante(d.id, { nota: d.nota }, await ficheros().tomar(d.ficheroId, quien), yo(quien))
      : altas()[d.accion](d.id, { nota: d.nota }, yo(quien))));
    return { hecho: `Alta ${d.id}: ${altas().ESTADOS[r.estado] ? altas().ESTADOS[r.estado].etiqueta.toLowerCase() : r.estado}.`, estado: r.estado };
  },
};

// ============================================================================
// USUARIOS Y PERMISOS — solo quien gestiona usuarios
// ============================================================================
// Como /usuarios (sesion.requiereGestorUsuarios): el desarrollador, o quien
// tiene la llave '/usuarios' en sus filas (Ignacio). El superadmin NO entra por
// serlo. Y quien entra por la llave no da el rol de desarrollador, no toca la
// cuenta del desarrollador y no se quita su propia llave (usuarios.service,
// comprobar…). Nunca sale una contraseña: la provisional va por correo a su
// dueño, como desde la pantalla.

const ESQUEMA_USUARIO = { type: 'integer', minimum: 1, description: 'El usuario (el usuario_id de ver_usuarios).' };
const nombreDe = u => corto([u.nombre, u.apellidos].filter(Boolean).join(' '), 45);
const etiquetaDeLlave = () => {
  const m = new Map();
  for (const g of permisos().CATALOGO) {
    for (const i of g.items) {
      m.set(i.clave, { etiqueta: i.etiqueta, grupo: g.grupo });
      for (const h of i.hijos || []) m.set(h.clave, { etiqueta: h.etiqueta, grupo: g.grupo });
    }
  }
  return m;
};

const verUsuarios = {
  nombre: 'ver_usuarios',
  titulo: 'Las cuentas del ERP (Usuarios y permisos)',
  descripcion:
    'Las cuentas de la oficina en el ERP, como /usuarios: id, nombre, correo, rol, estado (activo, provisional, bloqueado) y último acceso. ' +
    'Con «usuario_id», además sus llaves (permisos) con su nombre. Con «buscar», solo las que casan por nombre o correo. Para gestores de usuarios. ' +
    'Solo lee: ni contraseñas ni teléfonos.',
  ruta: ['GET', '/usuarios/api/datos'],
  puedeUsar: gestorDeUsuarios,
  entrada: {
    type: 'object', additionalProperties: false,
    properties: {
      buscar: { type: 'string', minLength: 2, maxLength: 60 },
      usuario_id: ESQUEMA_USUARIO,
      con_bloqueados: { type: 'boolean', default: false, description: 'true: también las bloqueadas.' },
    },
  },
  async ejecutar(args, quien) {
    await exigirGestor(quien);
    return legible(async () => {
      const { lista } = await usuarios().leerUsuarios();
      const roles = new Map((await usuarios().roles()).map(r => [r.codigo, r.etiqueta]));
      const n = normalizar(args.buscar || '');
      const filas = lista.filter(u => (args.con_bloqueados || u.estado !== 'bloqueado' || u.id === args.usuario_id)
        && (!args.usuario_id || u.id === args.usuario_id)
        && (!n || normalizar(`${u.nombre} ${u.apellidos} ${u.email}`).includes(n)));
      if (args.usuario_id && !filas.length) throw fallo(`No hay ningún usuario con el id ${args.usuario_id}.`);
      const out = { usuarios: recortar(filas.map(u => ({ usuario_id: u.id, nombre: nombreDe(u), email: u.email, rol: u.rol, rol_texto: roles.get(u.rol) || u.rol,
        acceso_total: !!u.accesoTotal, estado: u.estado, debe_cambiar_contrasena: u.debe_cambiar === 'si', ultimo_acceso: u.ultimo_acceso || null })), 40),
      // Los roles que se pueden dar (crear_usuario, cambiar_rol_usuario).
      roles: (await usuarios().roles()).map(r => ({ rol: r.codigo, que: r.etiqueta, acceso_total: !!r.accesoTotal })) };
      if (args.usuario_id) {
        const u = filas[0];
        if (u.accesoTotal) out.llaves = 'Acceso total por su rol: entra a todo y no lleva llaves.';
        else {
          const etq = etiquetaDeLlave();
          out.llaves = [...await permisos().clavesDe(u.id)].sort().map(c => ({ llave: c, que: (etq.get(c) || {}).etiqueta || c }));
        }
      }
      return out;
    });
  },
};

const catalogoLlaves = {
  nombre: 'catalogo_llaves',
  titulo: 'El catálogo de llaves (permisos) del ERP',
  descripcion:
    'Las llaves que se pueden dar en /usuarios, con su grupo y lo que abren (p. ej. «/caja/contar»: «Caja · contar (el lunes)»). Con «buscar», ' +
    'solo las que casan. Para cambiar_permisos_usuario. Solo lee.',
  ruta: ['GET', '/usuarios/api/datos'],
  puedeUsar: gestorDeUsuarios,
  entrada: {
    type: 'object', additionalProperties: false,
    properties: { buscar: { type: 'string', minLength: 2, maxLength: 60, description: 'Parte del nombre, del grupo o de la llave.' } },
  },
  async ejecutar(args, quien) {
    await exigirGestor(quien);
    const n = normalizar(args.buscar || '');
    const filas = [...etiquetaDeLlave().entries()].map(([llave, x]) => ({ llave, que: x.etiqueta, grupo: x.grupo }))
      .filter(x => !n || normalizar(`${x.llave} ${x.que} ${x.grupo}`).includes(n));
    return { llaves: recortar(filas, 80), de_una_sola_persona: ['/fichaje/revisar', '/usuarios', '/vacaciones/aprobar'] };
  },
};

/** Las cuatro acciones sobre una cuenta que ya existe comparten forma. */
function deCuenta({ nombre, titulo, descripcion, ruta, entrada, comprobar, resumen, hacer }) {
  return {
    nombre, titulo, descripcion: `${descripcion} Solo para quien gestiona usuarios; la cuenta del desarrollador solo la toca él. ${PREPARA}`,
    ruta, escribe: true, puedeUsar: gestorDeUsuarios,
    entrada: { type: 'object', additionalProperties: false, required: ['usuario_id', ...(entrada.required || [])],
      properties: { usuario_id: ESQUEMA_USUARIO, ...entrada.properties } },
    async preparar(args, quien) {
      await exigirGestor(quien);
      return legible(async () => {
        const c = await comprobar(args, quien);
        return { resumen: frase(resumen(c, args)), detalle: c.detalle || null, datos: { usuarioId: c.objetivo.id, ...c.datos } };
      });
    },
    async ejecutar(d, quien) {
      await exigirGestor(quien);
      return legible(() => hacer(d, quien));
    },
  };
}

const crearUsuario = {
  nombre: 'crear_usuario',
  titulo: 'Crear una cuenta del ERP',
  descripcion:
    'Crea una cuenta de la oficina en el ERP («Crear usuario» de /usuarios): con el rol que se diga y las llaves típicas de ese rol (se afinan ' +
    'después con cambiar_permisos_usuario). Le manda por correo una contraseña PROVISIONAL, que tendrá que cambiar al entrar; la contraseña ' +
    'nunca se le da a la IA. Si el correo no sale, se restablece desde /usuarios, que la enseña en pantalla. Solo quien gestiona usuarios; ' +
    'el rol de desarrollador solo lo da el desarrollador. ' + PREPARA,
  ruta: ['POST', '/usuarios/crear'],
  escribe: true,
  puedeUsar: gestorDeUsuarios,
  entrada: {
    type: 'object', additionalProperties: false, required: ['email', 'nombre', 'apellidos', 'telefono', 'rol'],
    properties: {
      email: { type: 'string', minLength: 5, maxLength: 120, description: 'Su correo: con él entra y ahí le llega la provisional.' },
      nombre: { type: 'string', minLength: 1, maxLength: 60 },
      apellidos: { type: 'string', minLength: 1, maxLength: 80 },
      telefono: { type: 'string', minLength: 6, maxLength: 30 },
      rol: { type: 'string', minLength: 2, maxLength: 40, description: 'El código del rol (p. ej. «oficina», «trafico»): los da ver_usuarios en «roles».' },
    },
  },
  async preparar(args, quien) {
    await exigirGestor(quien);
    return legible(async () => {
      const d = await usuarios().comprobarAlta(args, yo(quien));
      const rol = (await usuarios().roles()).find(r => r.codigo === d.rol);
      return {
        resumen: frase(`Crear la cuenta de ${corto(`${d.nombre} ${d.apellidos}`, 50)} con el rol «${rol.etiqueta}»${rol.accesoTotal ? ' (acceso total)' : ' y las llaves típicas de su rol'}, ` +
          'y mandarle por correo su contraseña provisional.'),
        detalle: { email: d.email, rol: rol.etiqueta, acceso_total: !!rol.accesoTotal, ...(rol.accesoTotal ? {} : { llaves: permisos().semillaDeRol(d.rol) }) },
        datos: d,
      };
    });
  },
  async ejecutar(d, quien) {
    await exigirGestor(quien);
    return legible(async () => {
      const u = usuarios();
      await u.comprobarAlta(d, yo(quien));
      const gestor = await u.buscarUsuarioPorId(quien.usuarioId);
      const { usuario, passwordProvisional } = await u.crearUsuario({ ...d, creado_por: gestor ? gestor.email : '' }, firmaIA(quien, 'crear_usuario'));
      const r = await u.mandarAcceso('alta', { email: usuario.email, nombre: usuario.nombre, provisional: passwordProvisional });
      console.log(`👤 [Usuarios] ${usuario.email} creado (${d.rol}) por el usuario ${quien.usuarioId} con la IA`);
      return {
        hecho: r.enviado ? `Cuenta creada (usuario ${usuario.id}) y contraseña provisional mandada a su correo.`
          : `Cuenta creada (usuario ${usuario.id}), pero el correo NO salió: restablece su contraseña desde /usuarios, que la enseña en pantalla.`,
        usuario_id: usuario.id, correo_enviado: !!r.enviado,
      };
    });
  },
};

const cambiarPermisos = deCuenta({
  nombre: 'cambiar_permisos_usuario',
  titulo: 'Dar o quitar llaves (permisos) a una cuenta',
  descripcion:
    'Da y quita llaves a una cuenta de la oficina (la matriz de /usuarios): «dar» y «quitar» son listas de llaves del catálogo (catalogo_llaves). ' +
    'Las demás que tenga se quedan como están. Las de acceso total no llevan llaves. Tres llaves son de UNA sola persona (aprobar fichajes, ' +
    'Usuarios y permisos, aprobar vacaciones): si ya la tiene otra, primero hay que quitársela a ella. Quien entra por la llave «/usuarios» no se ' +
    'la puede quitar a sí mismo.',
  ruta: ['POST', '/usuarios/permisos'],
  entrada: {
    properties: {
      dar: { type: 'array', maxItems: 40, uniqueItems: true, items: { type: 'string', pattern: '^/', maxLength: 80 }, description: 'Llaves que se le dan.' },
      quitar: { type: 'array', maxItems: 40, uniqueItems: true, items: { type: 'string', pattern: '^/', maxLength: 80 }, description: 'Llaves que se le quitan.' },
    },
  },
  async comprobar(args, quien) {
    const dar = args.dar || [];
    const quitar = args.quitar || [];
    if (!dar.length && !quitar.length) throw fallo('Di qué llaves se le dan («dar») o se le quitan («quitar»).');
    if (dar.some(c => quitar.includes(c))) throw fallo('Una misma llave no se puede dar y quitar a la vez.');
    const r = await usuarios().comprobarPermisos(args.usuario_id, { dar, quitar }, yo(quien));
    const etq = etiquetaDeLlave();
    const lista = cs => cs.map(c => (etq.get(c) || {}).etiqueta || c);
    return { objetivo: r.objetivo, dadas: lista(r.dadas), quitadas: lista(r.quitadas),
      detalle: { dadas: r.dadas.map(c => ({ llave: c, que: (etq.get(c) || {}).etiqueta || c })), quitadas: r.quitadas.map(c => ({ llave: c, que: (etq.get(c) || {}).etiqueta || c })),
        llaves_despues: r.claves.length },
      datos: { dar, quitar } };
  },
  resumen(c) {
    const parte = (verbo, l) => (l.length ? `${verbo} ${l.length} ${l.length === 1 ? 'llave' : 'llaves'} (${corto(l.join(', '), 90)})` : '');
    const texto = [parte('darle', c.dadas), parte('quitarle', c.quitadas)].filter(Boolean).join(' y ');
    return `${texto.charAt(0).toUpperCase()}${texto.slice(1)} a ${nombreDe(c.objetivo)} (usuario ${c.objetivo.id}).`;
  },
  async hacer(d, quien) {
    // Lo de ahora (otra persona pudo cambiarle algo entre medias), con lo pedido encima.
    const r = await usuarios().comprobarPermisos(d.usuarioId, { dar: d.dar, quitar: d.quitar }, yo(quien));
    const g = await permisos().guardar(r.objetivo.id, r.claves, { usuarioMod: quien.usuarioId });
    console.log(`🔐 [Usuarios] Permisos de ${r.objetivo.email}: ${g.claves.length} módulo(s) — por el usuario ${quien.usuarioId} con la IA`);
    return { hecho: `Llaves de ${nombreDe(r.objetivo)} cambiadas: +${r.dadas.length} / −${r.quitadas.length} (tiene ${g.claves.length}).`, llaves: g.claves.length };
  },
});

const cambiarRol = deCuenta({
  nombre: 'cambiar_rol_usuario',
  titulo: 'Cambiar el rol de una cuenta',
  descripcion:
    'Cambia el rol de una cuenta de la oficina (/usuarios). Si pasa de un rol de acceso total a uno normal y no tiene llaves, se le ponen las ' +
    'típicas de su rol nuevo. El de desarrollador solo lo da el desarrollador, y él no se lo quita a sí mismo.',
  ruta: ['POST', '/usuarios/rol'],
  entrada: { required: ['rol'], properties: { rol: { type: 'string', minLength: 2, maxLength: 40, description: 'El código del rol nuevo.' } } },
  async comprobar(args, quien) {
    const r = await usuarios().comprobarRol(args.usuario_id, args.rol, yo(quien));
    return { objetivo: r.objetivo, rol: r.rol, siembra: r.siembra, datos: { rol: r.rol.codigo }, detalle: { rol_antes: r.objetivo.rol, rol_nuevo: r.rol.etiqueta } };
  },
  resumen: c => `Cambiar el rol de ${nombreDe(c.objetivo)} (usuario ${c.objetivo.id}) de «${c.objetivo.rol}» a «${c.rol.etiqueta}»` +
    `${c.rol.accesoTotal ? ': entrará a todo (acceso total)' : c.siembra ? ' y ponerle las llaves típicas de su rol si no tiene' : ''}.`,
  async hacer(d, quien) {
    const u = usuarios();
    const r = await u.comprobarRol(d.usuarioId, d.rol, yo(quien));
    const actualizado = await u.actualizarUsuario(r.objetivo.email, { rol: d.rol }, firmaIA(quien, 'cambiar_rol_usuario'));
    if (r.objetivo.accesoTotal && !actualizado.accesoTotal) await permisos().sembrar(actualizado.id, d.rol);
    u.olvidarUsuario(actualizado.id);
    return { hecho: `${nombreDe(actualizado)} tiene ahora el rol «${r.rol.etiqueta}».` };
  },
});

const cambiarEstado = deCuenta({
  nombre: 'cambiar_estado_usuario',
  titulo: 'Bloquear o activar una cuenta',
  descripcion:
    'Bloquea o vuelve a activar una cuenta de la oficina (/usuarios). Bloquear la echa YA de todos sus dispositivos y corta sus asistentes de IA. ' +
    'Nadie se bloquea a sí mismo, y siempre queda al menos un administrador activo.',
  ruta: ['POST', '/usuarios/estado'],
  entrada: { required: ['estado'], properties: { estado: { type: 'string', enum: ['bloqueado', 'activo'] } } },
  async comprobar(args, quien) {
    const r = await usuarios().comprobarEstado(args.usuario_id, args.estado, yo(quien));
    return { objetivo: r.objetivo, estado: r.estado, datos: { estado: r.estado } };
  },
  resumen: c => (c.estado === 'bloqueado'
    ? `Bloquear la cuenta de ${nombreDe(c.objetivo)} (usuario ${c.objetivo.id}): se le cierran ya todas las sesiones y sus asistentes de IA.`
    : `Activar otra vez la cuenta de ${nombreDe(c.objetivo)} (usuario ${c.objetivo.id}).`),
  async hacer(d, quien) {
    const u = usuarios();
    const r = await u.comprobarEstado(d.usuarioId, d.estado, yo(quien));
    const firma = firmaIA(quien, 'cambiar_estado_usuario');
    await u.actualizarUsuario(r.objetivo.email, { estado: r.estado }, firma);
    // BLOQUEAR TIENE QUE ECHARLE YA (como la pantalla): el corte mata su cookie.
    if (r.estado === u.ESTADOS_U.BLOQUEADO) { await u.cortarSesiones(r.objetivo.id, firma); u.olvidarCorte(r.objetivo.id); }
    u.olvidarUsuario(r.objetivo.id);
    console.log(`🚦 [Usuarios] ${r.objetivo.email}: ${r.estado} — por el usuario ${quien.usuarioId} con la IA`);
    return { hecho: `Cuenta de ${nombreDe(r.objetivo)}: ${r.estado}.` };
  },
});

const restablecer = deCuenta({
  nombre: 'restablecer_contrasena',
  titulo: 'Restablecer la contraseña de una cuenta',
  descripcion:
    'Restablece la contraseña de una cuenta de la oficina (/usuarios): le llega por correo una provisional nueva, tendrá que cambiarla al entrar, ' +
    'y se le cierran todas las sesiones (también las de sus asistentes de IA). La contraseña nunca se le da a la IA.',
  ruta: ['POST', '/usuarios/reset'],
  entrada: { properties: {} },
  async comprobar(args, quien) {
    const objetivo = await usuarios().comprobarCuentaAjena(args.usuario_id, yo(quien));
    return { objetivo, datos: {} };
  },
  resumen: c => `Restablecer la contraseña de ${nombreDe(c.objetivo)} (usuario ${c.objetivo.id}): se le manda una provisional por correo y se le cierran todas las sesiones.`,
  async hacer(d, quien) {
    const u = usuarios();
    const objetivo = await u.comprobarCuentaAjena(d.usuarioId, yo(quien));
    const firma = firmaIA(quien, 'restablecer_contrasena');
    const prov = u.generarPasswordProvisional();
    await u.actualizarUsuario(objetivo.email, { hash: u.hashPassword(prov), debe_cambiar: 'si' }, firma);
    const r = await u.mandarAcceso('reset', { email: objetivo.email, provisional: prov });
    await u.cortarSesiones(objetivo.id, firma);
    u.olvidarCorte(objetivo.id);
    u.olvidarUsuario(objetivo.id);
    console.log(`🔑 [Usuarios] Reset de ${objetivo.email} — por el usuario ${quien.usuarioId} con la IA`);
    return {
      hecho: r.enviado ? `Contraseña de ${nombreDe(objetivo)} restablecida: le ha llegado una provisional por correo.`
        : `Contraseña de ${nombreDe(objetivo)} restablecida, pero el correo NO salió: hazlo otra vez desde /usuarios, que enseña la provisional en pantalla.`,
      correo_enviado: !!r.enviado,
    };
  },
});

const cerrarSesiones = deCuenta({
  nombre: 'cerrar_sesiones_usuario',
  titulo: 'Cerrar todas las sesiones de una cuenta',
  descripcion:
    'Echa a una persona de todos sus dispositivos sin bloquearle la cuenta (lo que se hace cuando se dejó la sesión abierta en un ordenador ' +
    'ajeno). También corta sus asistentes de IA: tendrá que volver a pulsar «Permitir».',
  ruta: ['POST', '/usuarios/cerrar-sesiones'],
  entrada: { properties: {} },
  async comprobar(args, quien) {
    const objetivo = await usuarios().comprobarCuentaAjena(args.usuario_id, yo(quien));
    return { objetivo, datos: {} };
  },
  resumen: c => `Cerrar todas las sesiones de ${nombreDe(c.objetivo)} (usuario ${c.objetivo.id}), también las de sus asistentes de IA, sin bloquearle la cuenta.`,
  async hacer(d, quien) {
    const u = usuarios();
    const objetivo = await u.comprobarCuentaAjena(d.usuarioId, yo(quien));
    await u.cortarSesiones(objetivo.id, firmaIA(quien, 'cerrar_sesiones_usuario'));
    u.olvidarCorte(objetivo.id);
    console.log(`🔒 [Usuarios] Sesiones de ${objetivo.email} cerradas — por el usuario ${quien.usuarioId} con la IA`);
    return { hecho: `Sesiones de ${nombreDe(objetivo)} cerradas.` };
  },
});

// ============================================================================
// PARÁMETROS — el desarrollador o la llave '/parametros' (no el superadmin)
// ============================================================================
const puedeParametros = desarrolladorOLlave('/parametros');
const verParametros = {
  nombre: 'ver_parametros',
  titulo: 'Los parámetros de negocio',
  descripcion:
    'Los números de las reglas del ERP (/parametros): plazos, topes, días del mes, importes, el horario de la oficina… cada uno con su clave, ' +
    'módulo, valor de hoy, valor por omisión, si está en uso y su último cambio. Con «buscar», solo los que casan. Solo lee.',
  ruta: ['GET', '/parametros/api/lista'],
  puedeUsar: puedeParametros,
  entrada: {
    type: 'object', additionalProperties: false,
    properties: { buscar: { type: 'string', minLength: 2, maxLength: 60, description: 'Parte de la clave, del nombre o del módulo.' } },
  },
  async ejecutar(args) {
    const n = normalizar(args.buscar || '');
    const filas = (await legible(() => parametros().lista()))
      .filter(p => !n || normalizar(`${p.clave} ${p.etiqueta} ${p.modulo}`).includes(n))
      .map(p => ({ clave: p.clave, modulo: p.modulo, que: p.etiqueta, valor: corto(p.texto, 120), tipo: p.tipo, minimo: p.min ?? null, maximo: p.max ?? null,
        por_omision: corto(p.textoDefecto, 120), es_el_de_omision: p.esDefecto, en_uso: p.enUso,
        ultimo_cambio: p.ultimo ? { cuando: p.ultimo.cuando, motivo: corto(p.ultimo.motivo, 120) } : null }));
    return { parametros: recortar(filas, 80) };
  },
};

const cambiarParametro = {
  nombre: 'cambiar_parametro',
  titulo: 'Cambiar un parámetro de negocio',
  descripcion:
    'Cambia un parámetro de negocio desde ahora (/parametros), con su motivo, que queda en su historia. El valor va como texto en la forma del ' +
    'parámetro: un entero («5»), un importe («99,50»), un decimal («1,84»), un texto, o un horario en JSON ' +
    '(«{"dias":[1,2,3,4,5],"desde":"09:00","hasta":"18:00"}»). Respeta su mínimo y su máximo. Solo el desarrollador o quien tiene la llave ' +
    '«/parametros». ' + PREPARA,
  ruta: ['POST', '/parametros/api/cambiar/:clave'],
  escribe: true,
  puedeUsar: puedeParametros,
  entrada: {
    type: 'object', additionalProperties: false, required: ['clave', 'valor', 'motivo'],
    properties: {
      clave: { type: 'string', minLength: 3, maxLength: 80, description: 'La clave del parámetro (de ver_parametros), p. ej. «caja.fondo_cambio».' },
      valor: { type: 'string', minLength: 1, maxLength: 500 },
      motivo: { type: 'string', minLength: 3, maxLength: 500, description: 'Por qué se cambia.' },
    },
  },
  async preparar(args) {
    return legible(async () => {
      const p = parametros();
      const def = p.definicion(args.clave);
      const nuevo = p.validar(def.clave, args.valor);
      const actual = await p.valor(def.clave);
      if (JSON.stringify(nuevo) === JSON.stringify(actual)) throw fallo('Ese ya es el valor que tiene');
      return {
        resumen: frase(`Cambiar «${corto(def.etiqueta, 80)}» de ${corto(p.formatear(def.clave, actual), 50)} a ${corto(p.formatear(def.clave, nuevo), 50)} desde ahora, ` +
          `por «${corto(args.motivo, 60)}».`),
        detalle: { clave: def.clave, modulo: def.modulo, antes: p.formatear(def.clave, actual), despues: p.formatear(def.clave, nuevo) },
        datos: { clave: def.clave, valor: args.valor, motivo: args.motivo },
      };
    });
  },
  async ejecutar(d, quien) {
    const f = await legible(() => parametros().cambiar(d.clave, d.valor, { usuarioId: quien.usuarioId, motivo: d.motivo }));
    return { hecho: `«${f.etiqueta}» vale ahora ${corto(f.texto, 120)}.` };
  },
};

// ============================================================================
// ORGANIZACIÓN — los mismos que Usuarios (su pantalla pide requiereGestorUsuarios)
// ============================================================================
const verOrganizacion = {
  nombre: 'ver_organizacion',
  titulo: 'La organización: puestos, áreas, superiores y funciones',
  descripcion:
    'La organización de la oficina (/organizacion): cada persona con su puesto, área, superior y funciones (con el asignacion_id de las dadas a ' +
    'mano, para quitarlas; las que vienen del puesto se quitan cambiando el puesto); el catálogo de puestos (con quién los ocupa) y el de ' +
    'funciones (y cuáles no tiene nadie). Con «usuario_id», solo esa persona. Solo lee.',
  ruta: ['GET', '/organizacion/api/lista'],
  puedeUsar: gestorDeUsuarios,
  entrada: {
    type: 'object', additionalProperties: false,
    properties: {
      usuario_id: ESQUEMA_USUARIO,
      catalogos: { type: 'boolean', default: true, description: 'false: sin los catálogos de puestos y funciones.' },
    },
  },
  async ejecutar(args, quien) {
    await exigirGestor(quien);
    return legible(async () => {
      const o = await organizacion().organigrama();
      const personas = o.personas.filter(p => !args.usuario_id || p.id === args.usuario_id);
      if (args.usuario_id && !personas.length) throw fallo(`No hay nadie con el id ${args.usuario_id} en la organización (o está bloqueado).`);
      const out = {
        personas: recortar(personas.map(p => ({ usuario_id: p.id, nombre: p.nombre, puesto: p.puesto, puesto_nombre: p.puestoNombre, area: p.areaEtiqueta,
          superior: p.superior, responsable_de: p.responsableDe,
          funciones: p.funciones.map(f => ({ funcion: f.codigo, que: f.etiqueta, suplente: !!f.suplente, ...(f.dePuesto ? { del_puesto: f.puesto } : { asignacion_id: Number(f.id) }) })) })), 60),
      };
      if (args.catalogos) {
        out.puestos = o.puestos.map(x => ({ puesto: x.codigo, nombre: x.nombre, area: x.areaEtiqueta, reporta_a: x.reportaANombre, ocupan: x.ocupan.map(y => y.nombre) }));
        out.funciones = o.funciones.map(f => ({ funcion: f.codigo, que: f.etiqueta, de_varias_personas: !!f.varias }));
        out.funciones_sin_nadie = o.sinNadie.map(f => f.codigo);
      }
      return out;
    });
  },
};

const cambiarPuesto = {
  nombre: 'cambiar_puesto',
  titulo: 'Cambiar el puesto de una persona de la oficina',
  descripcion:
    'Pone (o quita, con puesto null) el puesto de una persona en /organizacion. Del puesto le vienen su área, su superior y sus funciones; lo ' +
    'puesto a mano se queda. No deja cerrar un círculo de superiores. ' + PREPARA,
  ruta: ['POST', '/organizacion/api/puesto/:id'],
  escribe: true,
  puedeUsar: gestorDeUsuarios,
  entrada: {
    type: 'object', additionalProperties: false, required: ['usuario_id', 'puesto'],
    properties: { usuario_id: ESQUEMA_USUARIO, puesto: { type: ['string', 'null'], maxLength: 60, description: 'El código del puesto (de ver_organizacion), o null para quitarlo.' } },
  },
  async preparar(args, quien) {
    await exigirGestor(quien);
    return legible(async () => {
      const r = await organizacion().comprobarPuesto(args.usuario_id, args.puesto);
      return {
        resumen: frase(r.puesto
          ? `Poner a ${corto(r.persona.nombre, 45)} el puesto «${corto(r.puesto.nombre, 60)}»${r.antes ? ` (ahora «${corto(r.antes, 50)}»)` : ''}: le vienen su área, su superior y sus funciones.`
          : `Quitarle el puesto a ${corto(r.persona.nombre, 45)} (ahora «${corto(r.antes, 50)}»): pierde lo que le venía de él.`),
        detalle: r,
        datos: { usuarioId: r.persona.id, puesto: r.puesto ? r.puesto.codigo : null },
      };
    });
  },
  async ejecutar(d, quien) {
    await exigirGestor(quien);
    const f = await legible(() => organizacion().ponerPuesto(d.usuarioId, d.puesto, { quien: quien.usuarioId }));
    return { hecho: `${f.nombre}: ${f.puestoNombre ? `puesto «${f.puestoNombre}»` : 'sin puesto'}.` };
  },
};

const darFuncion = {
  nombre: 'dar_funcion',
  titulo: 'Dar una función a una persona de la oficina',
  descripcion:
    'Da a mano una función de la organización a una persona (/organizacion), como titular o suplente: «Recibe efectivo», «Testigo del arqueo de ' +
    'caja», «Lleva las J de Tráfico»… (el catálogo, en ver_organizacion). Si es de una sola persona y ya la tiene otra activa, hay que quitársela ' +
    'antes o darla como suplente; si su titular está bloqueado, pasa a esta. ' + PREPARA,
  ruta: ['POST', '/organizacion/api/funcion/:id'],
  escribe: true,
  puedeUsar: gestorDeUsuarios,
  entrada: {
    type: 'object', additionalProperties: false, required: ['usuario_id', 'funcion'],
    properties: {
      usuario_id: ESQUEMA_USUARIO,
      funcion: { type: 'string', minLength: 2, maxLength: 60, description: 'El código de la función (de ver_organizacion).' },
      suplente: { type: 'boolean', default: false },
      nota: { type: 'string', maxLength: 500 },
    },
  },
  async preparar(args, quien) {
    await exigirGestor(quien);
    return legible(async () => {
      const r = await organizacion().comprobarFuncion(args.usuario_id, args.funcion, { suplente: args.suplente });
      return {
        resumen: frase(`Dar a ${corto(r.persona.nombre, 45)} la función «${corto(r.funcion.etiqueta, 80)}»${args.suplente ? ' como suplente' : ''}` +
          `${r.pasaDe.length ? ` (se le quita a ${corto(r.pasaDe.join(', '), 50)}, que está bloqueado)` : ''}.`),
        detalle: r,
        datos: { usuarioId: r.persona.id, funcion: r.funcion.codigo, suplente: !!args.suplente, nota: args.nota || '' },
      };
    });
  },
  async ejecutar(d, quien) {
    await exigirGestor(quien);
    const f = await legible(() => organizacion().darFuncion(d.usuarioId, d.funcion, { suplente: d.suplente, nota: d.nota }, { quien: quien.usuarioId }));
    return { hecho: `${f.nombre} tiene ahora «${(f.funciones.find(x => x.codigo === d.funcion) || {}).etiqueta || d.funcion}».` };
  },
};

const quitarFuncion = {
  nombre: 'quitar_funcion',
  titulo: 'Quitar una función dada a mano',
  descripcion:
    'Quita (anula, con motivo) una función que se le dio a mano a una persona en /organizacion. El asignacion_id sale de ver_organizacion. Las ' +
    'que vienen del puesto no se quitan así: se cambia el puesto. ' + PREPARA,
  ruta: ['POST', '/organizacion/api/funcion/:id/quitar'],
  escribe: true,
  puedeUsar: gestorDeUsuarios,
  entrada: {
    type: 'object', additionalProperties: false, required: ['asignacion_id', 'motivo'],
    properties: {
      asignacion_id: { type: 'integer', minimum: 1 },
      motivo: { type: 'string', minLength: 3, maxLength: 500 },
    },
  },
  async preparar(args, quien) {
    await exigirGestor(quien);
    return legible(async () => {
      const r = await organizacion().comprobarQuitarFuncion(args.asignacion_id, args.motivo);
      return {
        resumen: frase(`Quitar a ${corto(r.persona.nombre, 45)} la función «${corto(r.funcion.etiqueta, 80)}», por «${corto(args.motivo, 60)}».`),
        detalle: r,
        datos: { id: args.asignacion_id, motivo: args.motivo },
      };
    });
  },
  async ejecutar(d, quien) {
    await exigirGestor(quien);
    const f = await legible(() => organizacion().quitarFuncion(d.id, d.motivo, { quien: quien.usuarioId }));
    return { hecho: f ? `Función quitada a ${f.nombre}.` : 'Función quitada.' };
  },
};

module.exports = [
  ...fabricaRecaudacion('madrid'),
  ...fabricaRecaudacion('barcelona'),
  verRemesas, apuntarRemesa, cambiarEstadoRemesa, anularRemesa,
  estadoCaja, contarCaja, firmarConteo, anularConteo,
  cerrarNomina, reabrirNomina, verCierre, marcarEtapa, deshacerEtapa, verVariables, apuntarLinea, anularLinea, verAltas, marcarAlta,
  verUsuarios, catalogoLlaves, crearUsuario, cambiarPermisos, cambiarRol, cambiarEstado, restablecer, cerrarSesiones,
  verParametros, cambiarParametro,
  verOrganizacion, cambiarPuesto, darFuncion, quitarFuncion,
];
