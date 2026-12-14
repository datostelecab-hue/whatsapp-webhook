// ============================================================
// LA IA · PERSONAS — buscar a alguien de la plantilla y leer su ficha
// ============================================================
// Lo primero que pregunta la oficina es «¿quién es?» y «¿cómo está?». La IA no
// conoce los números de ficha, así que todo empieza por buscar_persona, y con
// el número que da se abre ficha_conductor (y las herramientas de las demás
// familias, que piden ese mismo id).
//
// EL NOMBRE NO IDENTIFICA (Conductores.md: hay homónimos en el padrón). La
// búsqueda devuelve CANDIDATOS y nunca elige: si sale más de uno, la IA tiene
// que preguntar cuál es. Por eso cada candidato dice por qué casó.
//
// DOS SEDES, DOS PLANTILLAS. Las fichas de Barcelona (db/319) tienen su
// contrato en sede_contrato: leídas por las funciones de Madrid saldrían todas
// «Baja en la empresa». Cada sede se lee por su servicio y cada resultado dice
// de cuál es. La llave es la misma ('/plantilla' abre las dos pantallas), pero
// se comprueba cada una por su ruta por si un día se separan.
//
// LISTA BLANCA, NO «TODO MENOS». La fila de Plantilla trae el DNI, el NAF, la
// dirección y más, porque la pantalla los enseña; aquí sale solo lo que está
// escrito abajo campo a campo. La búsqueda no da ni DNI, ni teléfono, ni
// correo; la ficha sí da teléfono, correo y DNI/NIE (para eso se abre), y nunca
// IBAN, NAF, domicilio, nacimiento, nacionalidad, motivos (médicos, de baja,
// de una suspensión), partes, papeles de nómina ni el historial de ausencias.
// Esos se leen en sus pantallas, con sus llaves.
//
// SOLO HOY. La ficha no admite fecha: `listar({ momento })` calcula la
// situación con el contrato de HOY (empleo_vigente), y alguien que hoy está de
// baja saldría de baja también en una fecha en la que trabajaba.
'use strict';

const { fallo, recortar, hoyMadrid, diasEntre, normalizar } = require('./apoyo');

// Por la puerta de cada módulo, y al usarlas: cargar el catálogo no levanta nada.
const madrid = () => require('../../Conductores/plantilla.service');
const barcelona = () => require('../../Barcelona/plantilla.service');

// Las peticiones de las pantallas equivalentes: su llave es la que se exige.
const RUTA_LISTA = '/plantilla/api/lista';
const RUTA_LISTA_BCN = '/barcelona/plantilla/api/lista';
const RUTA_FICHA = '/plantilla/api/ficha/:id';
const RUTA_FICHA_BCN = '/barcelona/plantilla/api/ficha/:id';

const ORDEN_ESTADO = { de_alta: 0, por_empezar: 1, baja: 2, sin_contrato: 3 };
const ORDEN_COINCIDE = ['ficha', 'dni', 'telefono', 'legajo', 'matricula', 'nombre', 'nombre_parcial', 'telefono_anterior'];
const ESTADO_BCN = { alta: 'de_alta', por_empezar: 'por_empezar', baja: 'baja', sin_contrato: 'sin_contrato' };
// Plantilla pinta como «Baja en la empresa» a quien NUNCA tuvo contrato; aquí se dice lo que es.
const SIN_CONTRATO = 'Sin contrato: nunca se le ha dado de alta';
const DIAS_AVISO_PAPELES = 30;

// ── Ayudas ─────────────────────────────────────────────────────────────────

/**
 * Una fecha de la base en AAAA-MM-DD. Un DATE llega como Date a medianoche
 * LOCAL: nunca toISOString, que en Madrid da el día anterior (Trampas
 * conocidas), y nunca String(fecha).slice, que da «Fri Sep 11».
 */
function isoDe(v) {
  if (!v) return null;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    const p = n => String(n).padStart(2, '0');
    return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
  }
  const s = String(v);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

const ddmm = iso => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const nombreContrato = (tipo, ett) => (tipo === 'ett' ? `ETT ${ett || ''}`.trim() : tipo === 'propia' ? 'Plantilla propia' : null);
// cat_slot.rol: 'FIJO' o 'CT'; con dos plazas, los dos ('CT, FIJO').
const rolLegible = rol => (rol ? String(rol).split(/,\s*/).map(r => (r === 'FIJO' ? 'Fijo' : r)).join(' y ') : null);
function puestoDe(roles) {
  const r = new Set((roles || []).map(x => String(x).toUpperCase()));
  if (r.has('FIJO') && r.has('CT')) return 'Fijo y correturnos (dos plazas a la vez)';
  if (r.has('FIJO')) return 'Conductor fijo';
  if (r.has('CT')) return 'Correturnos (CT)';
  return null;
}

/** Los papeles vigentes caducados y los que caducan en 30 días, para la ficha. */
function papeles(lista, dia) {
  const caducados = [];
  const pronto = [];
  for (const d of lista || []) {
    if (d.vigente === false) continue;
    const fc = isoDe(d.fecha_caduca);
    if (!fc) continue;
    const n = diasEntre(dia, fc);
    const tipo = d.tipo_etiqueta || d.tipo;
    if (n < 0) caducados.push({ tipo, caduco_el: fc, obligatorio: !!d.obligatorio });
    else if (n <= DIAS_AVISO_PAPELES) pronto.push({ tipo, caduca_el: fc, dias: n, obligatorio: !!d.obligatorio });
  }
  return { caducados, caducan_en_30_dias: pronto };
}
const carneDe = lista => isoDe(((lista || []).find(d => d.tipo === 'permiso' && d.vigente !== false) || {}).fecha_caduca);

/** El quien que esperan los servicios de Barcelona (solo mira el rol, para sus botones). */
const quienBcn = quien => ({ usuarioId: quien.usuarioId, rol: quien.rol || '', nombre: quien.nombre || '' });

// ── Qué es lo que se busca ─────────────────────────────────────────────────

/**
 * La consulta de la IA, convertida en pistas para los servicios
 * ({ nombre, dni, telefono, ficha, legajo, matricula }) y en `como` (cómo se
 * entendió, para decirlo en la respuesta). Con tipo 'auto':
 *   · solo cifras: 9 o más, teléfono (cuentan las 9 últimas); 7 u 8, un DNI sin
 *     letra; menos, nº de ficha Y legajo («57» puede ser cualquiera de los dos).
 *   · 7-8 cifras con letra (y X/Y/Z delante): DNI o NIE.
 *   · cifras y letras con forma de matrícula (1234ABC, M1234AB): matrícula.
 *   · lo demás, nombre.
 */
function pistasDe(consulta, tipo) {
  const s = String(consulta == null ? '' : consulta).trim();
  const cifras = s.replace(/\D/g, '');
  const compacto = s.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const corto = s.length > 40 ? `${s.slice(0, 40)}…` : s;
  if (!s) throw fallo('La consulta está vacía: di qué se sabe de la persona');
  // Un nombre de una letra lo casaría casi todo; un nº de ficha de una cifra, no.
  const nombre = () => {
    if (!/[a-z0-9]/.test(normalizar(s))) throw fallo(`«${corto}» no tiene letras ni cifras que buscar`);
    if (s.length < 2) throw fallo('Para buscar por nombre hacen falta al menos 2 letras');
    return { pistas: { nombre: s }, como: ['nombre'] };
  };
  switch (tipo || 'auto') {
    case 'nombre':
      return nombre();
    case 'dni':
      if (compacto.length < 5) throw fallo(`«${corto}» no parece un DNI o NIE`);
      return { pistas: { dni: compacto }, como: ['dni'] };
    case 'telefono':
      if (cifras.length < 9) throw fallo(`Un teléfono necesita al menos sus 9 últimas cifras (llegó «${corto}»)`);
      return { pistas: { telefono: cifras }, como: ['telefono'] };
    case 'ficha':
      if (!/^\d{1,9}$/.test(s) || Number(s) < 1) throw fallo(`El nº de ficha es un número entero (llegó «${corto}»)`);
      return { pistas: { ficha: Number(s) }, como: ['ficha'] };
    case 'legajo':
      if (!/^\d{1,6}$/.test(s)) throw fallo(`El legajo de la gestoría es un número de 1 a 6 cifras (llegó «${corto}»)`);
      return { pistas: { legajo: s }, como: ['legajo'] };
    case 'matricula':
      if (compacto.length < 4 || compacto.length > 12) throw fallo(`«${corto}» no parece una matrícula`);
      return { pistas: { matricula: compacto }, como: ['matricula'] };
    case 'auto':
      break;
    default:
      throw fallo(`«tipo» no vale: ${tipo}`);
  }
  if (/^\+?[\d\s.\-()]+$/.test(s) && cifras.length) {
    if (cifras.length >= 9) return { pistas: { telefono: cifras }, como: ['telefono'] };
    if (cifras.length >= 7) return { pistas: { dni: cifras }, como: ['dni'] };
    return { pistas: { ficha: Number(cifras), legajo: cifras }, como: ['ficha', 'legajo'] };
  }
  if (/^[XYZ]?\d{7,8}[A-Z]$/.test(compacto)) return { pistas: { dni: compacto }, como: ['dni'] };
  if (/^\d{4}[A-Z]{3}$/.test(compacto) || /^[A-Z]{1,2}\d{4}[A-Z]{1,2}$/.test(compacto)) {
    return { pistas: { matricula: compacto }, como: ['matricula'] };
  }
  return nombre();
}

// ── Un candidato, igual venga de donde venga ───────────────────────────────

function candidatoDeMadrid(x) {
  const estado = x.empleo_vigente ? (x.aun_no_empieza ? 'por_empezar' : 'de_alta') : (x.tuvo_contrato ? 'baja' : 'sin_contrato');
  const vigente = !!x.empleo_vigente;
  return {
    id: x.id,
    nombre: x.nombre,
    nombre_legal: x.nombre_legal || null,
    sede: 'madrid',
    estado,
    // listar() ya le pone «· se va el dd/mm» a la etiqueta; aquí se hace igual.
    situacion: estado === 'sin_contrato' ? SIN_CONTRATO
      : `${x.situacion_etiqueta}${x.baja_prevista ? ` · se va el ${ddmm(x.baja_prevista)}` : ''}`,
    contrato: vigente ? nombreContrato(x.tipo, x.ett_nombre) : nombreContrato(x.ultimo_tipo, x.ultimo_ett_nombre),
    fecha_alta: (vigente ? x.alta : x.ultimo_alta) || null,
    fecha_baja: (vigente ? (x.baja_prevista || x.baja) : x.fecha_baja) || null,
    coche_hoy: x.matricula ? { matricula: x.matricula, rol: rolLegible(x.rol), turno: x.turno || null } : null,
    coincide_por: x.coincide_por,
  };
}

function etiquetaBarcelona(situacion, alta, bajaProgramada) {
  if (situacion === 'alta') return `De alta${bajaProgramada ? ` · se va el ${ddmm(bajaProgramada)}` : ''}`;
  if (situacion === 'por_empezar') return alta ? `Entra el ${ddmm(alta)}` : 'Por empezar';
  if (situacion === 'baja') return 'Baja en la empresa';
  return SIN_CONTRATO;
}

const plazaLegible = p => ({
  matricula: p.matricula || null,
  rol: p.clase === 'fijo' ? 'Fijo' : 'CT',
  turno: p.turno || null,
  ...(p.cuadrante ? { cuadrante: p.cuadrante } : {}),
});

function candidatoDeBarcelona(x, dia) {
  const plazaHoy = x.plaza_desde && x.plaza_desde <= dia && (x.plaza_matricula || x.plaza_cuadrante);
  return {
    id: x.id,
    nombre: x.nombre,
    nombre_legal: x.nombre_legal || null,
    sede: 'barcelona',
    estado: ESTADO_BCN[x.situacion] || 'sin_contrato',
    situacion: etiquetaBarcelona(x.situacion, x.alta, x.baja_programada ? x.baja : null),
    contrato: nombreContrato(x.tipo, x.ett_nombre),
    fecha_alta: x.alta || null,
    fecha_baja: x.baja || null,
    coche_hoy: plazaHoy ? plazaLegible({ clase: x.plaza_clase, matricula: x.plaza_matricula, turno: x.plaza_turno, cuadrante: x.plaza_cuadrante }) : null,
    coincide_por: x.coincide_por,
  };
}

/**
 * Una ficha de Madrid que tiene además un contrato de Barcelona (gente que
 * pasó de una sede a otra) sale en las dos: se queda UNA, la de la sede donde
 * está más de alta, y se dice que también está en la otra.
 */
function juntar(lista) {
  const porId = new Map();
  for (const c of lista) {
    const ya = porId.get(c.id);
    if (!ya) { porId.set(c.id, c); continue; }
    const [prim, otra] = ORDEN_ESTADO[c.estado] < ORDEN_ESTADO[ya.estado] ? [c, ya] : [ya, c];
    const coincide = ORDEN_COINCIDE.indexOf(c.coincide_por) < ORDEN_COINCIDE.indexOf(ya.coincide_por) ? c.coincide_por : ya.coincide_por;
    porId.set(c.id, { ...prim, coincide_por: coincide, tambien_en: { sede: otra.sede, estado: otra.estado } });
  }
  return [...porId.values()].sort((a, b) =>
    ORDEN_COINCIDE.indexOf(a.coincide_por) - ORDEN_COINCIDE.indexOf(b.coincide_por)
    || ORDEN_ESTADO[a.estado] - ORDEN_ESTADO[b.estado]
    || String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es'));
}

// ── La ficha ───────────────────────────────────────────────────────────────

/** La ficha de Madrid (plantilla.service.fichaDeConsulta), en lista blanca. */
function fichaDeMadrid(f, dia) {
  const x = f.fila;
  const empleos = f.empleos || [];
  const vigente = x.empleo_vigente === true;
  const estado = vigente ? (x.aun_no_empieza ? 'por_empezar' : 'de_alta') : (empleos.length ? 'baja' : 'sin_contrato');
  const causas = madrid().CAUSAS_BAJA || {};
  let contrato = null;
  if (vigente) {
    // El periodo abierto es el de la fila (mismo alta): de él, lo que la fila no trae.
    const e = empleos.find(p => isoDe(p.alta) === isoDe(x.alta)) || {};
    contrato = {
      vigente: true,
      tipo: x.empleo_tipo || null,
      ett: x.ett_nombre || null,
      alta: isoDe(x.alta),
      baja: isoDe(x.baja),
      jornada_horas: x.jornada_horas == null ? null : Number(x.jornada_horas),
      jornada_dias: x.jornada_dias == null ? null : Number(x.jornada_dias),
      antiguedad: isoDe(x.antiguedad),
      fin_periodo_prueba: isoDe(e.fin_periodo_prueba),
    };
  } else if (estado === 'baja') {
    const e = empleos.find(p => isoDe(p.baja) && isoDe(p.baja) === isoDe(x.fecha_baja)) || {};
    contrato = {
      vigente: false,
      tipo: x.ultimo_tipo || null,
      ett: x.ultimo_ett_nombre || null,
      alta: isoDe(x.ultimo_alta),
      baja: isoDe(x.fecha_baja),
      jornada_horas: x.ultimo_jornada_horas == null ? null : Number(x.ultimo_jornada_horas),
      // La causa es de una lista; el motivo es texto libre y se queda fuera.
      causa_baja: e.causa_baja || null,
      causa_baja_texto: e.causa_baja ? (causas[e.causa_baja] || null) : null,
      baja_dada_por: x.baja_iniciales || null,
    };
  }
  return {
    id: Number(x.id),
    nombre: x.nombre_completo,
    nombre_legal: x.nombre_legal || null,
    sede: 'madrid',
    dni_nie: x.dni_nie || null,
    telefono: x.telefono || null,
    correo: x.email || null,
    estado,
    situacion: {
      codigo: estado === 'sin_contrato' ? 'sin_contrato' : x.situacion,
      etiqueta: estado === 'sin_contrato' ? SIN_CONTRATO : x.situacion_etiqueta,
      desde: isoDe(x.situacion_desde),
      hasta_previsto: isoDe(x.hasta_previsto),
      es_ausencia: !!x.ausente,
    },
    baja_prevista: isoDe(x.baja_prevista),
    contrato,
    puesto: puestoDe(String(x.rol || '').split(/,\s*/).filter(Boolean)),
    coche_hoy: x.matricula ? { matricula: x.matricula, rol: rolLegible(x.rol), turno: x.turno || null, zona_base: x.zona || null } : null,
    turno: x.turno || null,
    plazas_abiertas: Number(x.plazas_abiertas) || 0,
    libranzas: x.libranzas ? { dias: x.libranzas, de: x.libranzas_del_cuadrante ? 'cuadrante' : 'apuntadas a mano' } : null,
    calificacion: x.calificacion ? { letra: x.calificacion, hasta: isoDe(x.calificacion_hasta) } : null,
    cuenta_bolt: { tiene: !!x.bolt_id, estado: x.bolt_estado || null },
    tiene_legajo: !!x.tiene_legajo,
    faltan: Array.isArray(x.faltan) ? x.faltan.map(String) : [],
    documentos: papeles(f.documentos, dia),
    carne_caduca: carneDe(f.documentos),
  };
}

/** Lo de Barcelona de una ficha (Barcelona/plantilla.service.ficha), en lista blanca. */
function contratoDeBarcelona(fb) {
  const k = fb.contrato;
  if (!k) return null;
  const causas = barcelona().CAUSAS || {};
  const estado = ESTADO_BCN[fb.situacion] || 'sin_contrato';
  return {
    vigente: estado === 'de_alta' || estado === 'por_empezar',
    tipo: k.tipo || null,
    ett: k.ett_nombre || null,
    alta: isoDe(k.alta),
    baja: isoDe(k.baja),
    jornada_horas: k.jornada_horas == null ? null : Number(k.jornada_horas),
    causa_baja: k.causa_baja || null,
    causa_baja_texto: k.causa_baja ? (causas[k.causa_baja] || null) : null,
    // Las que sacó la migración de BOLT y del planificador, hasta que alguien las confirma.
    fechas_por_confirmar: !!k.fechas_de_bolt,
  };
}

function plazasDeBarcelona(fb, dia) {
  const plazas = fb.plazas || [];
  const hoy = plazas.filter(p => p.desde && p.desde <= dia && (!p.hasta || p.hasta >= dia));
  const proxima = plazas.find(p => p.desde && p.desde > dia);
  return { hoy, proxima };
}

function fichaDeBarcelona(fb, documentos, dia) {
  const estado = ESTADO_BCN[fb.situacion] || 'sin_contrato';
  const contrato = contratoDeBarcelona(fb);
  const { hoy, proxima } = plazasDeBarcelona(fb, dia);
  // Su cuenta de BOLT: la última que se vio, como en su lista (sin el uuid).
  const cuenta = [...(fb.cuentas || [])].sort((a, b) => String(b.ultimo || '').localeCompare(String(a.ultimo || '')))[0];
  return {
    id: Number(fb.id),
    nombre: fb.nombre_completo,
    nombre_legal: fb.nombre_legal || null,
    sede: 'barcelona',
    dni_nie: fb.dni_nie || null,
    telefono: fb.telefono || null,
    correo: fb.email || null,
    estado,
    situacion: { codigo: fb.situacion, etiqueta: etiquetaBarcelona(fb.situacion, contrato && contrato.alta, fb.baja_programada && contrato ? contrato.baja : null) },
    baja_prevista: fb.baja_programada && contrato ? contrato.baja : null,
    contrato,
    puesto: puestoDe(hoy.map(p => (p.clase === 'fijo' ? 'FIJO' : 'CT'))),
    coche_hoy: hoy[0] ? plazaLegible(hoy[0]) : null,
    plazas_abiertas: hoy.length,
    ...(!hoy.length && proxima ? { proxima_plaza: { desde: proxima.desde, ...plazaLegible(proxima) } } : {}),
    cuenta_bolt: { tiene: !!cuenta, estado: cuenta ? cuenta.estado || null : null },
    faltan: Array.isArray(fb.faltan) ? fb.faltan.map(String) : [],
    documentos: papeles(documentos, dia),
    carne_caduca: isoDe(fb.carnet_caducidad) || carneDe(documentos),
  };
}

/** La ficha de Barcelona de un id, o null si no está en su plantilla (su servicio da 404). */
async function leerDeBarcelona(id, quien) {
  try {
    return (await barcelona().ficha(id, quienBcn(quien))).ficha;
  } catch (e) {
    if (e && e.estado === 404) return null;
    throw e;
  }
}

// ── Las herramientas ───────────────────────────────────────────────────────

const buscarPersona = {
  nombre: 'buscar_persona',
  titulo: 'Buscar a una persona de la plantilla',
  descripcion: 'Busca personas de la plantilla de conductores de Telecab (Madrid y Barcelona) por nombre o apellidos '
    + '(vale una parte y da igual tildes y mayúsculas), DNI/NIE, teléfono (cuentan las 9 últimas cifras), nº de ficha, '
    + 'legajo de la gestoría o matrícula del coche que llevan HOY. Devuelve unos pocos candidatos con su nº de ficha (id), '
    + 'sede, estado (de_alta, por_empezar, baja o sin_contrato), situación de hoy, contrato, coche de hoy y por qué casó. '
    + 'NO elige: el nombre no identifica (hay homónimos), así que si sale más de uno, pregunta al usuario cuál es antes de '
    + 'seguir. Úsala antes de ficha_conductor o de cualquier herramienta que pida el id de una persona. Por omisión salen '
    + 'también los que ya se fueron, detrás de los de alta. Con un número corto conviene decir el tipo: «57» puede ser la '
    + 'ficha 57 o el legajo 000057. No busca usuarios de la oficina ni candidatos de Selección sin ficha, y no devuelve '
    + 'DNI, teléfonos, correos ni direcciones (eso está en ficha_conductor).',
  ruta: ['GET', RUTA_LISTA],
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      consulta: { type: 'string', minLength: 1, maxLength: 80,
        description: 'Lo que se sabe de la persona: nombre o apellidos (parcial), DNI/NIE, teléfono, nº de ficha, legajo o matrícula.' },
      tipo: { type: 'string', enum: ['auto', 'nombre', 'dni', 'telefono', 'ficha', 'legajo', 'matricula'], default: 'auto',
        description: 'Qué es la consulta. Por omisión «auto» (se deduce de su forma).' },
      incluir_bajas: { type: 'boolean', default: true,
        description: 'Si salen también los que ya no trabajan aquí. Por omisión sí, detrás de los de alta.' },
      sede: { type: 'string', enum: ['todas', 'madrid', 'barcelona'], default: 'todas',
        description: 'En qué plantilla buscar. Por omisión, en las dos.' },
      limite: { type: 'integer', minimum: 1, maximum: 20, default: 10,
        description: 'Cuántos candidatos como mucho. Por omisión 10.' },
    },
    required: ['consulta'],
    additionalProperties: false,
  },

  async ejecutar(args, quien) {
    const { pistas, como } = pistasDe(args.consulta, args.tipo);
    const sede = args.sede || 'todas';
    const limite = Math.min(Math.max(Number(args.limite) || 10, 1), 20);
    const incluirBajas = args.incluir_bajas !== false;
    const enMadrid = sede !== 'barcelona' && quien.puede(RUTA_LISTA);
    const enBarcelona = sede !== 'madrid' && quien.puede(RUTA_LISTA_BCN);
    if (sede === 'madrid' && !enMadrid) throw fallo('No tienes permiso para ver la plantilla de Madrid');
    if (sede === 'barcelona' && !enBarcelona) throw fallo('No tienes permiso para ver la plantilla de Barcelona');
    if (!enMadrid && !enBarcelona) throw fallo('No tienes permiso para ver ninguna plantilla');

    const dia = hoyMadrid();
    const opciones = { incluirBajas, limite };
    const [deMadrid, deBarcelona] = await Promise.all([
      enMadrid ? madrid().buscar(pistas, opciones) : [],
      // El legajo es de la gestoría de Madrid: Barcelona no lo tiene.
      enBarcelona && !(como.length === 1 && como[0] === 'legajo') ? barcelona().buscar(pistas, opciones) : [],
    ]);
    const todos = juntar([...deMadrid.map(candidatoDeMadrid), ...deBarcelona.map(x => candidatoDeBarcelona(x, dia))]);
    const r = recortar(todos, limite);
    const hayMas = r.recortada || deMadrid.length > limite || deBarcelona.length > limite;
    const out = {
      buscado_como: como,
      sedes: [enMadrid && 'madrid', enBarcelona && 'barcelona'].filter(Boolean),
      candidatos: r.filas,
      hay_mas: hayMas,
    };
    if (!r.filas.length) {
      out.aviso = `Nadie casa con «${String(args.consulta).trim().slice(0, 40)}»${incluirBajas ? '' : ' entre los que están de alta'}. `
        + 'Prueba con otra parte del nombre, con los apellidos, o con el DNI o el teléfono.';
    } else if (hayMas) {
      out.aviso = `Hay más de ${limite}: afina la búsqueda (apellidos, DNI o teléfono) antes de elegir.`;
    } else if (r.filas.length > 1) {
      out.aviso = 'Hay varios candidatos: pregunta al usuario cuál es antes de seguir.';
    }
    return out;
  },
};

const fichaConductor = {
  nombre: 'ficha_conductor',
  titulo: 'La ficha de una persona de la plantilla',
  descripcion: 'La ficha de hoy de una persona de la plantilla por su nº de ficha (el id de buscar_persona), de Madrid o '
    + 'de Barcelona (lo dice «sede»): estado (de_alta, por_empezar, baja, sin_contrato) y situación de hoy (Activo, '
    + 'Vacaciones, Baja médica…, sin diagnóstico ni motivo, con su «hasta_previsto»), baja programada, contrato vigente o '
    + 'el último si ya se fue (propia o ETT, jornada en horas a la semana, alta, baja y su causa), puesto (fijo o '
    + 'correturnos), coche, turno y libranzas de hoy (letras L M X J V S D; X es miércoles), cuenta de BOLT (si tiene y su '
    + 'estado), calificación, lo que le falta a la ficha, los papeles caducados o que caducan en 30 días, y su teléfono, '
    + 'correo y DNI/NIE. Si no tienes el nº de ficha, usa antes buscar_persona. Solo da el día de hoy. No da IBAN, NAF, '
    + 'dirección, fecha de nacimiento, nacionalidad, motivos médicos, de baja ni disciplinarios, partes de baja, papeles de '
    + 'nómina ni el historial de ausencias: esos se miran en sus pantallas, con sus permisos.',
  ruta: ['GET', RUTA_FICHA],
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      id: { type: 'integer', minimum: 1, description: 'Nº de ficha de la persona (el id que da buscar_persona).' },
    },
    required: ['id'],
    additionalProperties: false,
  },

  async ejecutar(args, quien) {
    const id = Number(args.id);
    if (!Number.isSafeInteger(id) || id < 1) throw fallo('«id» es el nº de ficha: un número entero positivo');
    const f = await madrid().fichaDeConsulta(id);
    if (!f) throw fallo(`No hay ninguna ficha con el nº ${id}. Si no sabes el número, búscala con buscar_persona.`);
    const dia = hoyMadrid();

    if (f.sede === 'barcelona') {
      if (!quien.puede(RUTA_FICHA_BCN)) throw fallo(`La ficha ${id} es de Barcelona y no tienes permiso para ver esa plantilla`);
      const fb = await leerDeBarcelona(id, quien);
      if (!fb) throw fallo(`La ficha ${id} es de Barcelona pero no está en su plantilla (puede ser un candidato de Selección sin contrato)`);
      const { documentos } = await barcelona().documentos(id);
      return fichaDeBarcelona(fb, documentos, dia);
    }
    if (f.sede !== 'madrid') throw fallo(`La ficha ${id} es de otra sede (${f.sede}) y todavía no se puede leer desde aquí`);
    if (!quien.puede(RUTA_FICHA)) throw fallo('No tienes permiso para ver la plantilla de Madrid');

    const out = fichaDeMadrid(f, dia);
    // ¿Trabaja (o trabajó) además en Barcelona? Gente que pasó de una sede a
    // otra: su ficha sigue siendo de Madrid y su contrato nuevo está allí. Si
    // esto falla, la ficha de Madrid sale igual.
    if (quien.puede(RUTA_FICHA_BCN)) {
      const fb = await leerDeBarcelona(id, quien).catch(e => {
        console.error(`⚠️  [IA · ficha_conductor] Barcelona de la ficha ${id}: ${e.message}`);
        return null;
      });
      if (fb) {
        const { hoy } = plazasDeBarcelona(fb, dia);
        out.en_barcelona = {
          estado: ESTADO_BCN[fb.situacion] || 'sin_contrato',
          contrato: contratoDeBarcelona(fb),
          coche_hoy: hoy[0] ? plazaLegible(hoy[0]) : null,
        };
        if (out.estado !== 'de_alta' && out.en_barcelona.estado === 'de_alta') {
          out.aviso = 'No tiene contrato vigente en Madrid, pero está de alta en Barcelona (ver en_barcelona).';
        }
      }
    }
    return out;
  },
};

module.exports = [buscarPersona, fichaConductor];
