// ============================================================
// SELECCIÓN · SERVICIO — de un teléfono a una ficha de alta
// ============================================================
// El recorrido de un candidato: entra por un número de teléfono, se le va
// llenando la ficha, se le piden los papeles y, si llega al final, se le abre
// contrato y pasa a RRHH.
//
// La clave es el ID DE LA CANDIDATURA. El teléfono sirve para BUSCAR a alguien
// —es lo que se sabe de un candidato antes que nada— pero no identifica: una
// persona puede cambiar de número y haber tenido dos procesos.
//
// LA SEDE (db/320, 02/12/2026): Barcelona tiene esta misma Selección en
// /barcelona/seleccion. Lo que lista o abre lleva su `sede` ('madrid' por
// omisión); lo que va por el id de una candidatura lo comprueba el controlador
// (una de la otra sede «no existe» aquí), y la ficha de alta pone lo de la sede
// de la persona (`fijosDe`).
//
// Aquí vive lo que el controlador tenía dentro y no le tocaba:
//   · el CATÁLOGO de documentos que hay que pedir,
//   · el RESUMEN del embudo,
//   · y las dos orquestaciones largas, la de subir un documento y la de armar
//     la ficha de alta en PDF con sus adjuntos.

const cand = require('./candidaturas.service');
// Por la PUERTA del módulo de Documentos, nunca por su repositorio.
const docs = require('../Documentos/documentos.service');
const { generarFichaPDF } = require('../../services/fichaAlta');
const { opcionalEn } = require('./exigencia.repo');
const { geocodificar, geocodificarEstructurado } = require('../../services/geocoding');

/**
 * Los documentos que pide la ficha de alta.
 *
 * La pantalla dice "carné" y el catálogo de la base dice "permiso de conducir".
 * La traducción vive AQUÍ y en ningún otro sitio: cuando estaba repartida entre
 * la vista y la ruta, añadir un documento eran dos ficheros y olvidarse de uno
 * dejaba un papel que se pedía pero no se guardaba.
 */
const DOCUMENTOS = [
  { key: 'dni',            tipo: 'dni',             label: 'DNI/NIE (frente)' },
  { key: 'dni_reverso',    tipo: 'dni_reverso',     label: 'DNI/NIE (reverso)', opcional: true },
  { key: 'carnet',         tipo: 'permiso',         label: 'Carné de conducir (frente)' },
  { key: 'carnet_reverso', tipo: 'permiso_reverso', label: 'Carné de conducir (reverso)', opcional: true },
  { key: 'bancario',       tipo: 'cuenta',          label: 'Certificado bancario' },
  { key: 'seg_social',     tipo: 'vida_laboral',    label: 'Vida laboral / certificado SS' },
  { key: 'penales',        tipo: 'penales',         label: 'Certificado de delitos sexuales' },
];

// LOS REVERSOS SON OPCIONALES Y LOS FRENTES NO.
//
// El frente del DNI y del carné llevan lo que la gestoría necesita —número,
// nombre, fechas—; el reverso a veces no se puede conseguir, y bloquear un alta
// entera por la cara de atrás de un carné era parar a alguien que ya está listo
// para trabajar. Se piden igual en la pantalla: lo que cambia es que no impiden.

/**
 * Lo que le falta a una candidatura para que su ficha de alta se pueda generar.
 *
 * La ficha es lo que se manda a la gestoría para dar de alta en la Seguridad
 * Social: si sale con huecos, no sirve, y el hueco se descubre allí y no aquí.
 * Por eso se comprueba antes de generarla y no después.
 *
 * Se mira lo que la ficha IMPRIME —no la lista general de contratación—, que es
 * justo lo que el papel necesita para valer.
 */
const CAMPOS_FICHA = [
  ['nombre', 'Nombre'], ['apellidos', 'Apellidos'], ['dni', 'DNI/NIE'],
  ['direccion', 'Dirección'], ['codigo_postal', 'Código postal'],
  ['fecha_nacimiento', 'Fecha de nacimiento'], ['estado_civil', 'Estado civil'],
  ['num_seg_social', 'Nº de Seguridad Social'], ['telefono', 'Teléfono'],
  ['iban', 'Nº de cuenta bancaria'], ['email', 'Correo'],
  ['carnet_expedicion', 'Fecha de expedición del carné'],
  ['carnet_caducidad', 'Fecha de caducidad del carné'],
  ['fecha_inicio', 'Fecha de inicio'],
];

function faltaParaLaFicha(datos, ficha) {
  const vacio = v => !String(v == null ? '' : v).trim();
  const faltan = CAMPOS_FICHA.filter(([k]) => vacio(datos[k])).map(([, etq]) => etq);
  const puestos = new Set((ficha.documentos || []).filter(x => x.vigente).map(x => x.tipo));
  // Lo que la sede de la persona no exige tampoco falta aquí: en Barcelona, el
  // de delitos sexuales (exigencia.repo, 11/12/2026). Si lo tiene, va adjunto.
  const sede = datos.sede || 'madrid';
  DOCUMENTOS.filter(d => !d.opcional && !opcionalEn(sede, d.tipo) && !puestos.has(d.tipo))
    .forEach(d => faltan.push('Documento: ' + d.label));
  return faltan;
}

// ── Lo que hace falta para pintar la pantalla ──────────────────────────────

/**
 * Lo que necesita la pantalla al abrirse. Ninguna de las dos consultas puede
 * tumbar la página: si las vacantes fallan se recluta igual, y sin catálogos se
 * ve la lista aunque los desplegables salgan vacíos.
 */
async function paraLaPantalla(sede = 'madrid') {
  const vacio = { estados: [], canales: [], turnos: [], zonas: [], funnel: [] };
  // Las vacantes se fueron el 23/11/2026: la plaza se reserva en el planificador.
  const c = await cand.catalogos(sede).catch(e => { console.error('❌ [Selección] catálogos:', e.message); return vacio; });
  return { catalogos: c, documentos: DOCUMENTOS };
}

/**
 * La lista con su resumen: cuántos hay en cada etapa del embudo.
 *
 * Los contadores se calculan sobre las filas que ya se han traído: son decenas,
 * no hace falta otra consulta. Y el embudo sale del catálogo, en su orden y con
 * su etiqueta, para que la pantalla no lleve su propia copia de las etapas —que
 * es como acaban discrepando.
 */
async function lista({ incluirCerradas } = {}, sede = 'madrid') {
  const [filas, { estados, funnel }] = await Promise.all([
    cand.listar({ incluirCerradas: !!incluirCerradas, sede }),
    cand.catalogos(sede),
  ]);

  const porEstado = {};
  filas.forEach(f => { porEstado[f.estado] = (porEstado[f.estado] || 0) + 1; });

  return {
    filas,
    resumen: {
      total: filas.length,
      enFunnel: filas.filter(f => f.en_funnel).length,
      porEstado,
      funnel: funnel.map(c => {
        const e = estados.find(x => x.codigo === c) || {};
        return { codigo: c, etiqueta: e.etiqueta, cuantos: porEstado[c] || 0 };
      }),
    },
  };
}

/** La ficha entera, con lo que le falta y los papeles que hay que pedirle. */
async function ficha(id) {
  const f = await cand.ficha(Number(id));
  if (!f) throw new Error('No existe esa candidatura');
  return { ...f, faltan: await cand.faltantes(f.id), documentosPedidos: DOCUMENTOS };
}

// ── La foto de la persona ──────────────────────────────────────────────────
// La misma que ve Plantilla: es de la PERSONA, no de la candidatura, igual que
// el DNI. Quien vuelve seis meses despues no tiene que hacerse otra. OPCIONAL:
// no entra en lo que se le pide para contratar.
async function conductorDe(id) {
  const f = await cand.ficha(Number(id));
  if (!f) throw new Error('No existe esa candidatura');
  return f.conductor_id;
}
const foto = async id => docs.foto(await conductorDe(id));
const subirFoto = async (id, datos, quien) => docs.subirFoto(await conductorDe(id), datos || {}, quien || {});

// ── Los papeles ────────────────────────────────────────────────────────────

/**
 * Guarda un documento de la candidatura. Los bytes van a Drive; lo que queda
 * aquí es el índice, con su tipo y su caducidad.
 *
 * El documento es DE LA PERSONA, no de la candidatura: por eso se cuelga del
 * `conductor_id`. Alguien que se cae del proceso y vuelve seis meses después no
 * tiene que traer otra vez el DNI.
 */
async function subirDocumento(id, { tipo, emision, caduca, archivo }, quien) {
  const def = DOCUMENTOS.find(d => d.key === tipo);
  if (!def) throw new Error('Tipo de documento no válido');
  if (!archivo) throw new Error('No llegó ningún archivo');

  const f = await cand.ficha(Number(id));
  if (!f) throw new Error('No existe esa candidatura');

  const doc = await docs.subir('conductor', f.conductor_id, {
    tipo: def.tipo,
    nombre: `${def.label} — ${archivo.originalname}`,
    mime: archivo.mimetype,
    base64: archivo.buffer.toString('base64'),
    fechaEmision: emision || null,
    fechaCaduca: caduca || null,
  }, quien);

  return { doc, faltan: await cand.faltantes(Number(id)) };
}

const retirarDocumento = (docId, quien) =>
  docs.retirar(Number(docId), { borrarArchivo: true, ...quien });

/**
 * La FICHA DE ALTA en PDF, con los documentos ya subidos incrustados detrás, y
 * guardada como un DOCUMENTO de la persona (tipo 'ficha_alta', db/149).
 *
 * Antes se subía a su carpeta de Drive a pelo, sin apuntarla en el almacén de
 * documentos: se veía con el enlace del aviso que sale al generarla y, al
 * cerrarlo, no había forma de volver a ella desde el ERP. Ahora sale en los
 * documentos de Plantilla y de Selección, y generar otra deja la anterior como
 * no vigente en vez de pisarla.
 *
 * `guardar: false` solo la genera, para verla: es lo que usa RRHH, que la
 * enseña al momento con los datos de ahora. Guardarla cada vez que alguien la
 * mira llenaba la carpeta de copias.
 *
 * Un documento que no se puede bajar NO tumba la ficha: se anota y se sigue. La
 * ficha con seis adjuntos de siete sirve para firmar; un error 500 no sirve
 * para nada, y quien está delante del candidato no puede hacer nada con él.
 */
async function fichaPDF(id, opciones, quien) {
  const n = Number(id);
  const [datos, f] = await Promise.all([cand.paraFicha(n), cand.ficha(n)]);
  if (!f) throw new Error('No existe esa candidatura');
  return generarFicha(datos, f.documentos || [], opciones, quien);
}

/**
 * La misma ficha, pedida desde PLANTILLA: por la persona, tenga candidatura o
 * no. Es OPCIONAL —nadie la exige—, y sale igual de completa o no sale.
 */
async function fichaPDFDeConductor(conductorId, opciones, quien) {
  const cid = Number(conductorId);
  const [datos, documentos] = await Promise.all([
    cand.paraFichaDeConductor(cid), docs.listar('conductor', cid)]);
  return generarFicha(datos, documentos || [], opciones, quien);
}

/**
 * LO FIJO DE LA FICHA, el de la sede de la persona (db/320, 02/12/2026).
 *
 * La de Madrid lleva los de siempre (services/fichaAlta FIJOS: Alcobendas,
 * localidad «MADRID», 1.442,14 €). La de Barcelona, lo que eligió Camilo: como
 * sus fichas en Word nuevas, SIN centro de trabajo, la localidad y la provincia
 * de la persona, y 1.500 € brutos al mes con 40 h (la parte proporcional con
 * menos horas: 1.200 € con 32). Y la EMPRESA, «TIBUS S.A» (11/12/2026, Camilo:
 * «solo Barcelona, en Madrid es Luxury»).
 */
const SALARIO_40_BARCELONA = 1500;
function fijosDe(datos) {
  if (!datos || !datos.sede || datos.sede === 'madrid') return null;
  const horas = Number(String(datos.jornada || '40').replace(/\D/g, '')) || 40;
  const euros = (SALARIO_40_BARCELONA * Math.min(horas, 40)) / 40;
  return {
    empresa: 'TIBUS S.A',
    centro: '',
    localidad: datos.persona_localidad || '',
    provincia: datos.persona_provincia || '',
    salario: euros.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' }),
  };
}

/**
 * Lo que le falta a una persona para que su ficha de alta se pueda generar, SIN
 * generarla (02/12/2026): la Plantilla de Barcelona lo enseña en la ficha antes
 * de que nadie pulse el botón. Es la misma regla (`faltaParaLaFicha`) con los
 * mismos datos que usará `fichaPDFDeConductor`.
 */
async function faltaParaFichaDeConductor(conductorId) {
  const cid = Number(conductorId);
  const [datos, documentos] = await Promise.all([
    cand.paraFichaDeConductor(cid), docs.listar('conductor', cid)]);
  return faltaParaLaFicha(datos, { documentos: documentos || [] });
}

/**
 * Lo mismo, por la CANDIDATURA (14/12/2026, para los asistentes de IA): lo que
 * le falta a ESTA candidatura para que `fichaPDF(id)` la genere, sin generarla.
 *
 * No vale `faltaParaFichaDeConductor` para eso: va por la persona y mira su
 * ÚLTIMA candidatura (la fecha de inicio prevista, la jornada), y quien tiene
 * dos procesos vería lo que le falta al otro. Aquí van los mismos datos que lee
 * `fichaPDF` —`paraFicha` por el id y los documentos de la ficha—, así que lo
 * que se dice que falta es justo lo que la ficha pararía. Solo lee.
 */
async function faltaParaFichaDeCandidatura(id) {
  const n = Number(id);
  const [datos, f] = await Promise.all([cand.paraFicha(n), cand.ficha(n)]);
  if (!f) throw new Error('No existe esa candidatura');
  return faltaParaLaFicha(datos, { documentos: f.documentos || [] });
}

async function generarFicha(datos, documentos, { guardar = true, fechaInicio = null } = {}, quien = {}) {
  const f = { documentos };
  // LA FECHA QUE SE ELIGE AL GENERARLA (08/10/2026): la de alguien de la ETT que
  // pasa a plantilla propia —el primer día de su contrato propio— cuando la ficha
  // se hace antes del paso. Llega en ISO y la ficha la escribe en dd/mm/aaaa.
  if (fechaInicio && /^\d{4}-\d{2}-\d{2}$/.test(String(fechaInicio))) {
    datos = { ...datos, fecha_inicio: String(fechaInicio).split('-').reverse().join('/') };
  }

  // La ficha no sale a medias: o está completa o no se genera.
  const faltan = faltaParaLaFicha(datos, f);
  if (faltan.length) {
    const e = new Error('La ficha no está completa: falta ' + faltan.join(', '));
    e.faltan = faltan;
    throw e;
  }

  const adjuntos = [];
  for (const def of DOCUMENTOS) {
    const d = (f.documentos || []).find(x => x.tipo === def.tipo && x.vigente);
    if (!d) continue;
    try {
      const a = await docs.descargar(d.id);
      adjuntos.push({ label: def.label.toUpperCase(), bytes: a.bytes, mime: a.mime });
    } catch (e) {
      console.error(`❌ [Selección] no se pudo descargar ${def.key}: ${e.message}`);
    }
  }

  const pdf = await generarFichaPDF(datos, adjuntos, { fijos: fijosDe(datos) });
  const nombre = `FICHA DE ALTA - ${[datos.nombre, datos.apellidos].filter(Boolean).join(' ').trim() || datos.telefono || datos.conductorId}.pdf`;
  let doc = null;
  if (guardar) {
    doc = await docs.subir('conductor', Number(datos.conductorId), {
      tipo: 'ficha_alta', nombre, mime: 'application/pdf',
      base64: Buffer.from(pdf).toString('base64'),
    }, quien || {});
  }
  // Se devuelven TAMBIÉN los bytes. El PDF acaba de generarse aquí; que quien
  // quiere verlo tenga que volver a bajárselo de Drive es un viaje de más para
  // el mismo fichero que ya está en memoria.
  return { link: doc ? doc.enlace : null, docId: doc ? String(doc.id) : null, nombre,
           adjuntos: adjuntos.length, bytes: Buffer.from(pdf), mime: 'application/pdf' };
}

/**
 * Baja un documento de la persona por la clave que usa la pantalla («carné» y
 * no «permiso»). La traducción es la del catálogo de arriba, que vive en un
 * solo sitio.
 */
async function descargarDocumento(id, key) {
  const def = DOCUMENTOS.find(d => d.key === key);
  if (!def) throw new Error('Tipo de documento no válido');
  const f = await cand.ficha(Number(id));
  if (!f) throw new Error('No existe esa candidatura');
  const d = (f.documentos || []).find(x => x.tipo === def.tipo && x.vigente);
  if (!d) throw new Error(`No tiene subido el ${def.label.toLowerCase()}`);
  return docs.descargar(d.id);
}
// ── El proceso ─────────────────────────────────────────────────────────────

const catalogos = (sede = 'madrid') => cand.catalogos(sede);
const porTelefono = (tel, sede = 'madrid') => cand.porTelefono(tel, sede);
const abrir = (telefono, datos, quien, sede = 'madrid') => cand.abrir(telefono, datos, quien, sede);
// De qué sede es una candidatura o el documento de una persona: el controlador
// no deja tocar desde una sede lo de la otra (db/320).
const sedeDe = id => cand.sedeDe(id);
const sedeDeDocumento = docId => cand.sedeDeDocumento(docId);
// ── Las fechas del carne ───────────────────────────────────────────────────
// No son de la persona sino del DOCUMENTO del permiso. La regla —dónde van, qué
// se comprueba— vive en Documentos, que la usa también Plantilla.

/**
 * Guarda una candidatura. Si trae fechas del carne, las aparta y las escribe en
 * el documento del permiso.
 *
 * SE COMPRUEBA ANTES DE GUARDAR NADA: si no hay carne subido, las fechas no
 * tienen donde ir, y es mejor decirlo sin haber tocado el resto que guardar
 * medio formulario y fallar despues.
 */
async function guardar(id, datos = {}, quien = {}) {
  const { carnet_expedicion: exp, carnet_caducidad: cad, ...resto } = datos || {};
  const hay = v => v !== undefined && v !== null && String(v).trim() !== '';
  let fechas = null;

  if (hay(exp) || hay(cad)) {
    const f = await cand.ficha(Number(id));
    if (!f) throw new Error('No existe esa candidatura');
    fechas = await docs.prepararFechasCarne(f.conductor_id, { expedicion: exp, caducidad: cad });
  }

  const r = Object.keys(resto).length ? await cand.guardar(Number(id), resto, quien) : null;
  if (fechas) await fechas.aplicar(quien);
  return r || {};
}
const cambiarEstado = (id, estado, motivo, quien) =>
  cand.cambiarEstado(Number(id), estado, { motivo, ...quien });
const eliminar = (id, quien) => cand.eliminar(Number(id), quien);

/** Selección termina: se le abre el contrato y pasa a RRHH. */
async function pasarARRHH(id, datos, quien) {
  const r = await cand.pasarARRHH(Number(id), datos, quien);
  console.log(`👤 [SELECCIÓN${r.sede && r.sede !== 'madrid' ? ' · ' + r.sede : ''}] ${r.quien} pasa a RRHH (ficha ${r.conductorId})` +
    (r.faltaBolt ? ' — SIN cuenta de BOLT' : ''));
  return r;
}

// ── El tramo final: RRHH y Administración ──────────────────────────────────
// Lo que pasa DESPUÉS de «Listo para RRHH», y que hasta el 15/09/2026 vivía en
// `services/tickets.js` sobre una hoja, con su propio embudo en paralelo.
//
// Aquí no se da de alta a nadie: `pasarARRHH` ya lo hizo —abrió el contrato, puso
// el turno, enlazó BOLT—. Lo que queda es papeleo sobre alguien que YA existe.

/** Las tres bandejas del tramo final, listas para pintar. */
async function tramoFinal() {
  const filas = await cand.tramoFinal();
  const esETT = c => c.canal === 'bolsa_ett' || /ETT/i.test(c.canal_etiqueta || '');
  const preparar = c => ({
    id: String(c.id), conductorId: String(c.conductor_id),
    quien: c.quien, telefono: c.telefono || '', dni: c.dni_nie || '', email: c.email || '',
    naf: c.naf || '', turno: c.turno || '', zona: c.zona || '',
    canal: c.canal_etiqueta || '', ett: esETT(c),
    jornadaHoras: c.jornada_horas, tipoContrato: c.tipo_contrato || '',
    estado: c.estado, estadoEtiqueta: c.estado_etiqueta,
    excelAlta: c.excel_alta || '',
    // Qué papeles tiene, en el idioma de la pantalla («carné» y no «permiso»).
    documentos: DOCUMENTOS.map(d => ({ key: d.key, label: d.label,
      tiene: (c.docs || []).includes(d.tipo) })),
    inicioPrevisto: c.inicio_previsto, altaAt: c.alta_at, habilitadoAt: c.habilitado_at,
    empleoVigente: !!c.empleo_vigente, motivo: c.motivo || '',
  });
  const por = e => filas.filter(c => c.estado === e).map(preparar);
  return {
    porTramitar: por('listo_rrhh'),
    // `pendiente_pin` era la parada del PIN de Ballenoil, que ya no existe
    // (24/09/2026): quien se hubiera quedado ahí está de alta a todos los efectos.
    hechas: filas.filter(c => ['alta', 'asignado', 'pendiente_pin'].includes(c.estado)).map(preparar),
    noAlta: filas.filter(c => c.estado === 'no_alta' || c.estado === 'rechazado_rrhh').map(preparar),
  };
}

/**
 * El Excel de altas que se le manda a la gestoría, y la marca de que esas
 * fichas ya fueron en uno.
 *
 * Tres reglas, y las tres vienen de que la gestoría COBRA POR ALTA:
 *
 *   · Una ficha solo puede ir en UN Excel. Si ya está en otro, se dice en cuál.
 *   · La ETT no se mezcla con lo nuestro: todas las del Excel, del mismo tipo.
 *   · Y se marca DESPUÉS de generarlo: si el fichero falla, nadie se queda
 *     marcado como enviado sin haberlo estado.
 */
async function excelDeAltas({ ids, fecha, tipo }) {
  const esEtt = tipo === 'ett';
  if (!Array.isArray(ids) || !ids.length) throw new Error('No hay fichas seleccionadas');
  if (!String(fecha || '').trim()) throw new Error('Elige la fecha del grupo de altas');

  const todas = await cand.tramoFinal();
  const pedidas = new Set(ids.map(String));
  const fichas = todas.filter(c => pedidas.has(String(c.id)));
  if (!fichas.length) throw new Error('No se encontraron esas fichas');

  const deEtt = c => c.canal === 'bolsa_ett' || /ETT/i.test(c.canal_etiqueta || '');
  const noCoincide = fichas.filter(c => deEtt(c) !== esEtt);
  if (noCoincide.length) {
    throw new Error(`Estas no son de ${esEtt ? 'ETT' : 'nuestras'}: ` +
      noCoincide.map(c => c.quien).join(', '));
  }

  // La etiqueta lleva «ETT» delante para distinguir los grupos —y para que
  // Plantilla los separe—.
  const etiqueta = (esEtt ? 'ETT ' : '') + String(fecha).trim();
  const enOtro = fichas.filter(c => c.excel_alta && String(c.excel_alta).trim() !== etiqueta);
  if (enOtro.length) {
    throw new Error('Ya están en otro Excel: ' +
      enOtro.map(c => `${c.quien} (${c.excel_alta})`).join(', '));
  }

  const datos = await cand.paraAltasExcel(fichas.map(c => c.id));
  const { generarAltasExcel } = require('../../services/altasExcel');
  const buffer = await generarAltasExcel(datos, fecha);

  await cand.marcarExcelAlta(
    fichas.filter(c => String(c.excel_alta || '').trim() !== etiqueta).map(c => c.id), etiqueta);

  const nombre = 'Altas' + (esEtt ? ' ETT' : '') + ' ' +
    (String(fecha).replace(/\//g, '-') || 'grupo') + '.xlsx';
  console.log(`📄 [RRHH] Excel de altas «${etiqueta}» con ${fichas.length} ficha(s)`);
  return { buffer: Buffer.from(buffer), nombre };
}
/** RRHH tramita el alta: la ficha queda de alta. Ya no hay parada del PIN de Ballenoil. */
const tramitarAlta = (id, datos, quien) => cand.tramitarAlta(Number(id), datos, quien);

/** Apunta en qué Excel de altas fue cada ficha. */
const marcarExcelAlta = (ids, referencia) => cand.marcarExcelAlta(ids, referencia);

// ── La dirección ───────────────────────────────────────────────────────────
// Se queda como estaba: es un servicio externo que no tiene que ver con dónde
// se guarden los datos. Con la vía puesta se pregunta por campos, que acierta
// mucho más que mandar la dirección entera en una línea.
const direccion = b => ((b.via && b.via.trim())
  ? geocodificarEstructurado({
    via: b.via, numero: b.numero, tipoVia: b.tipoVia,
    codigoPostal: b.codigo_postal, localidad: b.localidad, provincia: b.provincia,
  })
  : geocodificar(b.direccion));

/**
 * AL CONTRATAR A ALGUIEN POR OTRA PUERTA: que su candidatura lo diga.
 *
 * La usa el alta desde la ficha de Plantilla. Aqui no se abre proceso a quien
 * no lo tiene —eso seria inventarse un candidato—: solo se adelanta el que ya
 * estaba a medias. Quien no tenga ninguna se queda como esta.
 */
const alContratar = (conductorId, { alta } = {}, quien = {}) =>
  cand.abrirContratada(Number(conductorId), { alta, soloSiExiste: true }, quien);

/** Lo mismo desde la Plantilla de Barcelona (db/320): su candidatura viva queda en «alta». */
const alContratarEnOtraSede = (conductorId, { alta } = {}, quien = {}) =>
  cand.contratadaEnOtraSede(Number(conductorId), { alta }, quien);

/**
 * Qué le falta a una persona para un tipo de contrato (`propia` o `ett`). Es el
 * listón de Selección (`exigencia.repo`), y Conductores lo pide al pasar a
 * alguien de la ETT a plantilla propia: por aquí, no por el repositorio.
 */
const faltaPara = (conductorId, via) => require('./exigencia.repo').faltaPara(conductorId, via);

// ── PARA LOS ASISTENTES DE IA (14/12/2026) ─────────────────────────────────
// La IA prepara cada cambio de Selección sin tocar nada y solo lo hace cuando
// la persona lo confirma (modules/IA/herramientas/seleccion_cambios.js, db/328).
// Para comprobarlo TODO antes, como hacen `abrir`, `guardar`, `pasarARRHH` y
// `eliminar` al escribir, necesita estas lecturas. Ninguna escribe; ninguna
// cambia lo que hace la pantalla. Las reglas son las de siempre, por su puerta.

/** ¿Conocemos a alguien con este DNI/NIE? (la misma consulta que la tabla de la ETT). */
const personaPorDni = dni => cand.personaPorDni(dni);
/** La candidatura viva de una ficha, si la tiene (solo puede haber una: uq_cand_viva). */
const vivaDeFicha = conductorId => cand.vivaDeFicha(conductorId);
/** Lo que `eliminar` miraría: quién es, si ha trabajado aquí y si tiene otras candidaturas. */
const paraEliminar = id => cand.paraEliminar(id);
/** Lo que `abrir` rellenaría de una ficha que ya existe (solo nombres de campos). */
const huecosQueRellena = (conductorId, datos) => cand.huecosQueRellena(conductorId, datos);
/** Barcelona necesita db/320: lo dice igual que lo diría al abrir. */
const comprobarSede = sede => cand.exigeSede(sede);
/** La jornada como la entiende Contratar («40x5», «40x4», «32»…) → { horas, dias }. Lanza si no vale. */
const leerJornada = valor => require('../Conductores/jornada').parseJornada(valor);
/** El DNI/NIE con su letra de control, normalizado; null si no lo es. */
const dniValido = v => cand.dniValido(v);
/** Si el servidor puede guardar un IBAN (va cifrado: sin clave, `guardar` se niega). */
const cifradoListo = () => require('../../services/cripto').configurada();
/** Las filas que se leerían de la tabla del correo de la ETT (puro: no abre nada). */
const parsearMatriz = texto => cand.parsearMatriz(texto);
/** Qué pasaría con una fila de la ETT (nueva, vuelve, ya estaba, ya trabaja), sin tocar nada. */
const queSeHariaConLaFila = (f, sede = 'madrid') => cand.decidirFila(f, sede);
/** Lo que exige el «Alta a mano», comprobado sin escribir (puro). → la fila. */
const comprobarAltaAMano = datos => cand.comprobarAltaAMano(datos);
/** Si guardar estos datos chocaría con el contrato abierto de la ficha (null si no). */
const contratoQueChoca = (id, datos) => cand.contratoQueChoca(Number(id), datos || {});
/** Los campos de la persona que este rol no puede escribir (Tráfico: solo lo operativo). */
const camposQueNoPuede = (rol, claves) => cand.camposQueNoPuede(rol, claves);
/** De qué sede es una tanda de la agencia (null si no existe). */
const sedeDeSolicitud = id => cand.sedeDeSolicitud(id);

/**
 * No pasa, y por qué (lo que hace «No pasa» en la ETT, por la puerta de
 * Selección): el MOTIVO del catálogo decide el estado —no presentarse no es no
 * superar la entrevista— y se guarda su código para contarlo. Es la misma
 * función que usa la pantalla de la ETT (`ett.descartar`).
 */
const descartar = (id, { motivoCodigo, detalle } = {}, quien = {}) =>
  cand.descartar(Number(id), { motivoCodigo, detalle, ...quien });

module.exports = {
  // Los asistentes de IA: lecturas para comprobar un cambio antes de hacerlo.
  personaPorDni, vivaDeFicha, paraEliminar, huecosQueRellena, comprobarSede, leerJornada, dniValido,
  cifradoListo, parsearMatriz, queSeHariaConLaFila, comprobarAltaAMano, contratoQueChoca, camposQueNoPuede,
  sedeDeSolicitud, descartar,
  DOCUMENTOS, faltaPara, faltaParaLaFicha, faltaParaFichaDeConductor, faltaParaFichaDeCandidatura,
  // Si un papel del catálogo es opcional en una sede (el de delitos sexuales en
  // Barcelona). La regla vive en exigencia.repo; se ofrece por aquí para que quien
  // enseña el catálogo desde fuera del módulo (los asistentes de IA) diga lo mismo
  // que la pantalla sin entrar por el repositorio.
  opcionalEn,
  sedeDe, sedeDeDocumento, _fijosDe: fijosDe,
  paraLaPantalla, lista, ficha, catalogos, porTelefono,
  abrir, guardar, cambiarEstado, pasarARRHH, eliminar, alContratar, alContratarEnOtraSede,
  tramoFinal, tramitarAlta, marcarExcelAlta, excelDeAltas,
  subirDocumento, retirarDocumento, descargarDocumento, fichaPDF, fichaPDFDeConductor, foto, subirFoto,
  direccion,
};
