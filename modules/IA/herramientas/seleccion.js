// ============================================================
// LA IA · SELECCIÓN — cómo va un candidato y cómo va el embudo (etapa 1)
// ============================================================
// Lo que pregunta quien lleva Selección a su asistente: «¿cómo va fulano?, ¿qué
// le falta para sacarle la ficha de alta?» y «¿cuántos hay en entrevista?,
// ¿quién empieza esta semana en Barcelona?». Es la misma pantalla de
// /seleccion (y /barcelona/seleccion), leída por la IA con la llave de la
// persona: '/seleccion', la misma en las dos sedes (services/permisos.js).
//
// POR QUÉ SE BUSCA EN MEMORIA. Selección no tiene un «buscar» en el servidor:
// la pantalla trae la lista de la sede (cientos de filas) y el componente
// Listado filtra en el navegador. Aquí se hace lo mismo con `seleccion.lista`,
// que es la misma consulta que abre la pantalla. Si un día son miles, la
// búsqueda tendrá que bajar a candidaturas.repo y salir por seleccion.service.
//
// LISTA BLANCA, NUNCA LA FILA. `seleccion.ficha` y `seleccion.lista` traen la
// fila entera de v_candidatura: DNI, NAF, dirección, coordenadas, correo,
// teléfono, el PIN de Ballenoil, el apto médico y las notas de la entrevista.
// Y los documentos llevan su enlace al almacén. De todo eso solo sale lo que
// está escrito aquí abajo campo a campo; los papeles, solo los 7 del catálogo
// de Selección y la ficha de alta (los de salud o nómina ni se nombran).
//
// LA SEDE LA COMPRUEBA EL CONTROLADOR, NO EL SERVICIO (seleccion.controller,
// router.param): con un id, aquí se repite con `seleccion.sedeDe`. Y en
// Barcelona el certificado de delitos sexuales es OPCIONAL (exigencia.repo,
// 11/12/2026): no falta ni para la ficha ni para dar de alta, como en su
// pantalla. Eso ya lo hacen las funciones del servicio; aquí solo se dice.
//
// NADA QUE ESCRIBA. Para «ver si existe» un teléfono vale `porTelefono`, que
// solo lee; `seleccion.abrir` NO, porque rellena huecos de la ficha aunque el
// proceso ya exista.
'use strict';

const seleccion = require('../../Seleccion/seleccion.service');
const { fallo, recortar, dia, rango, normalizar } = require('./apoyo');

const SEDES = ['madrid', 'barcelona'];
const NOMBRE_SEDE = { madrid: 'Madrid', barcelona: 'Barcelona' };
const MAX_CANDIDATOS = 10;     // varios que casan con la búsqueda: para elegir uno
const MAX_LISTA = 50;          // el embudo filtrado
const MAX_DIAS_INICIO = 366;   // el rango de la fecha de inicio prevista
// Las fichas de alta de antes de esta fecha no se guardaban como documento
// (db/149, docs/modulos/Seleccion.md): que no conste no quiere decir que no se hiciera.
const DESDE_FICHAS_GUARDADAS = '2026-09-24';

// ── Fechas ──────────────────────────────────────────────────────────────────

const p2 = n => String(n).padStart(2, '0');

/**
 * Un DATE de PostgreSQL a AAAA-MM-DD. Llega como un Date a medianoche LOCAL, y
 * toISOString lo tira al día anterior en Madrid (Trampas conocidas): se leen
 * los campos locales.
 */
function diaDe(v) {
  if (!v) return null;
  if (v instanceof Date) {
    return Number.isNaN(v.getTime()) ? null : `${v.getFullYear()}-${p2(v.getMonth() + 1)}-${p2(v.getDate())}`;
  }
  const m = String(v).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

// Un instante (TIMESTAMPTZ) en la hora de Madrid, que es la que ve la oficina:
// el servidor de Render va en UTC.
const EN_MADRID = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
function enMadrid(v, { conHora = true } = {}) {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  const p = Object.fromEntries(EN_MADRID.formatToParts(d).map(x => [x.type, x.value]));
  const fecha = `${p.year}-${p.month}-${p.day}`;
  return conHora ? `${fecha} ${p.hour}:${p.minute}` : fecha;
}
const diaEnMadrid = v => enMadrid(v, { conHora: false });

// ── La búsqueda ─────────────────────────────────────────────────────────────

const soloCifras = s => String(s == null ? '' : s).replace(/\D/g, '');
/** Los nueve últimos dígitos: así se comparan los teléfonos en la casa (repo/alta.sufijo9). */
const sufijo9 = s => { const d = soloCifras(s); return d.length >= 9 ? d.slice(-9) : null; };
const limpiarDni = s => String(s == null ? '' : s).toUpperCase().replace(/[\s.\-]/g, '');
const RE_DNI = /^[XYZ]?\d{7,8}[A-Z]$/;
const RE_SOLO_TELEFONO = /^[\d\s+().\-]+$/;

/**
 * Qué escribió quien pregunta: un teléfono, un DNI/NIE o un nombre. El DNI y el
 * teléfono se comparan enteros (el teléfono por sus nueve últimas cifras): un
 * trozo de DNI no identifica a nadie y abre la puerta a ir probando.
 */
function queBusca(texto) {
  const t = String(texto || '').trim();
  if (RE_SOLO_TELEFONO.test(t)) {
    const s9 = sufijo9(t);
    if (!s9) throw fallo('Un teléfono necesita 9 cifras como mínimo (o busca por el nombre o por el DNI/NIE completo)');
    return { tipo: 'telefono', s9, telefono: t };
  }
  const dni = limpiarDni(t);
  if (RE_DNI.test(dni)) return { tipo: 'dni', dni };
  const limpio = normalizar(t);
  if (limpio.replace(/[^a-z]/g, '').length < 3) {
    throw fallo('Para buscar por nombre hacen falta 3 letras como mínimo; también vale el DNI/NIE completo o un teléfono de 9 cifras');
  }
  return { tipo: 'nombre', palabras: limpio.split(' ').filter(Boolean) };
}

/** Si una fila de v_candidatura casa con lo buscado. Todas las palabras, en cualquier orden. */
function casa(f, b) {
  if (b.tipo === 'telefono') return sufijo9(f.telefono) === b.s9;
  if (b.tipo === 'dni') return limpiarDni(f.dni_nie) === b.dni;
  const nombre = normalizar(`${f.nombre || ''} ${f.apellidos || ''}`);
  return b.palabras.every(p => nombre.includes(p));
}

/**
 * Lo que dice la casa de un teléfono antes de abrir nada (si hay ficha, si
 * trabaja, si tiene cuenta de BOLT). De BOLT solo si existe, si está activa y si
 * está enlazada a OTRA persona: ni su uuid, ni su nombre, ni su número, ni los
 * avisos (llevan el nombre de esa otra persona).
 */
function situacionDelTelefono(s, sede) {
  const ficha = s.ficha || null;
  const bolt = s.bolt || null;
  const enlazadaCon = bolt ? bolt.enlazadaCon : null;
  return {
    sede_consultada: sede,
    caso: s.caso,
    titulo: s.titulo || null,
    explica: s.explica || null,
    ficha: ficha ? {
      conductor_id: String(ficha.id),
      quien: ficha.quien || null,
      sede: ficha.sede || null,
      trabaja_ahora: !!ficha.empleoVigente,
      es_su_telefono_actual: ficha.telefonoVigente !== false,
    } : null,
    bolt: bolt ? {
      existe: true,
      activa: !!bolt.activa,
      enlazada_a_otra_persona: enlazadaCon != null && (!ficha || String(enlazadaCon) !== String(ficha.id)),
    } : { existe: false },
  };
}

/** Una candidatura en la lista para elegir: lo justo para distinguir a dos homónimos. */
const candidatoEnLista = (f, sede) => ({
  candidatura_id: String(f.id),
  quien: f.quien,
  sede,
  estado: f.estado_etiqueta || f.estado,
  canal: f.canal_etiqueta || f.canal || null,
  creada: diaEnMadrid(f.creado_at),
  cerrada: !!f.cerrado_at,
});

// ── La ficha de un candidato ────────────────────────────────────────────────

// La vía por la que se le contrataría: la misma regla que candidaturas.repo
// `faltantes` (quien viene de la bolsa de la ETT o tiene contrato de ETT, por ETT).
const viaDe = f => ((f.canal === 'bolsa_ett' || /ETT/i.test(f.tipo_contrato || '')) ? 'ett' : 'propia');

/**
 * El candidato con lo que le falta. Todo con funciones del servicio que ya usa
 * la pantalla: `ficha` (y su `faltan`, lo que pide dar de alta según la vía) y
 * `faltaParaFichaDeCandidatura`, la misma regla que corre `fichaPDF` antes de
 * generar la ficha.
 */
async function detalle(id, sede) {
  const [f, faltaFicha, cat] = await Promise.all([
    seleccion.ficha(id),
    seleccion.faltaParaFichaDeCandidatura(id),
    seleccion.catalogos(sede),
  ]);

  const vigentes = (f.documentos || []).filter(d => d.vigente);
  const documentos = seleccion.DOCUMENTOS.map(def => {
    const d = vigentes.find(x => x.tipo === def.tipo);
    return {
      clave: def.key,
      etiqueta: def.label,
      entregado: !!d,
      obligatorio_para_la_ficha: !def.opcional && !seleccion.opcionalEn(sede, def.tipo),
      caducado: d ? !!d.caducado : null,
      dias_para_caducar: d && d.dias_caduca != null ? Number(d.dias_caduca) : null,
    };
  });
  const fichaAlta = vigentes.find(x => x.tipo === 'ficha_alta') || null;

  const funnel = cat.funnel || [];
  const paso = funnel.indexOf(f.estado);

  const avisos = [];
  if (sede !== 'madrid') {
    avisos.push('En Barcelona el certificado de delitos sexuales es opcional: se pide, pero no falta para la ficha ni para dar de alta.');
  }
  documentos.filter(d => d.entregado && d.caducado).forEach(d => {
    avisos.push(`${d.etiqueta}: está caducado. Para la ficha cuenta como entregado, pero conviene pedir uno en vigor.`);
  });
  const alta = diaEnMadrid(f.alta_at);
  if (!fichaAlta && alta && alta < DESDE_FICHAS_GUARDADAS) {
    avisos.push('Se dio de alta antes del 24/09/2026, cuando las fichas de alta no se guardaban en el ERP: que no conste no quiere decir que no se hiciera.');
  }

  return {
    candidatura_id: String(f.id),
    conductor_id: String(f.conductor_id),
    quien: f.quien,
    sede,
    estado: {
      codigo: f.estado,
      etiqueta: f.estado_etiqueta,
      etapa: f.etapa_etiqueta || f.etapa || null,
      en_el_embudo: !!f.en_funnel,
      es_salida: !!f.es_salida,
      paso_del_embudo: paso >= 0 ? { numero: paso + 1, de: funnel.length } : null,
    },
    proceso_cerrado: !!f.cerrado_at,
    canal: f.canal_etiqueta || f.canal || null,
    tanda_ett: f.solicitud_referencia || null,
    tipo_contrato: f.tipo_contrato ? String(f.tipo_contrato).slice(0, 40) : null,
    jornada_horas: f.jornada_horas != null ? Number(f.jornada_horas) : null,
    turno: f.turno || null,
    zona: f.zona || null,
    fechas: {
      creada: diaEnMadrid(f.creado_at),
      entrevista: enMadrid(f.entrevista_at),
      inicio_previsto: diaDe(f.inicio_previsto),
      alta,
      cerrada: diaEnMadrid(f.cerrado_at),
    },
    trabaja_ahora: !!f.empleo_vigente,
    documentos,
    falta_para_la_ficha: faltaFicha,
    falta_para_dar_de_alta: { via: viaDe(f), faltan: Array.isArray(f.faltan) ? f.faltan : [] },
    ficha_de_alta: { generada: !!fichaAlta, generada_el: fichaAlta ? enMadrid(fichaAlta.subido_at) : null },
    avisos,
  };
}

// ── estado_candidato ────────────────────────────────────────────────────────

async function estadoCandidato(args) {
  const a = args || {};
  const pedida = a.sede || null;

  // Un candidato concreto, por su id (lo normal después de una búsqueda con varios).
  if (a.candidatura_id) {
    const id = String(a.candidatura_id);
    if (!/^\d+$/.test(id)) throw fallo('«candidatura_id» son solo cifras');
    const suya = await seleccion.sedeDe(id);
    if (!suya) throw fallo(`No hay ninguna candidatura con el id ${id}`);
    if (pedida && suya !== pedida) {
      throw fallo(`La candidatura ${id} es de ${NOMBRE_SEDE[suya] || suya}, no de ${NOMBRE_SEDE[pedida] || pedida}: pídela sin sede o con sede «${suya}»`);
    }
    return detalle(id, suya);
  }

  if (!a.consulta) throw fallo('Di a quién buscar: «consulta» (nombre, DNI/NIE o teléfono) o «candidatura_id»');
  const busca = queBusca(a.consulta);
  const incluirCerradas = a.incluir_cerradas === true;
  const sedes = pedida ? [pedida] : SEDES;

  const porSede = await Promise.all(sedes.map(async sede => {
    const [{ filas }, tel] = await Promise.all([
      seleccion.lista({ incluirCerradas }, sede),
      busca.tipo === 'telefono' ? seleccion.porTelefono(busca.telefono, sede) : null,
    ]);
    const halladas = filas.filter(f => casa(f, busca));
    // Por teléfono, también la candidatura viva de quien tuvo ese número antes:
    // la lista solo casa con el teléfono de ahora.
    if (tel && tel.candidatura && !halladas.some(f => String(f.id) === String(tel.candidatura.id))) {
      halladas.push(tel.candidatura);
    }
    return { sede, halladas, tel };
  }));

  const coincidencias = porSede.flatMap(({ sede, halladas }) => halladas.map(f => ({ f, sede })));
  let situacion = null;
  if (busca.tipo === 'telefono') {
    // Buscando en las dos sedes, la de la otra sede («es de Barcelona») sobra:
    // la otra respuesta ya dice lo que hay.
    situacion = porSede
      .filter(({ tel }) => tel && tel.situacion && (sedes.length === 1 || tel.situacion.caso !== 'otra_sede'))
      .map(({ sede, tel }) => situacionDelTelefono(tel.situacion, sede));
  }
  const conTelefono = r => (situacion ? { ...r, situacion_telefono: situacion } : r);

  if (coincidencias.length === 1) {
    const { f, sede } = coincidencias[0];
    return conTelefono({ coincidencias: 1, candidato: await detalle(f.id, sede) });
  }
  if (!coincidencias.length) {
    return conTelefono({
      coincidencias: 0,
      candidatos: [],
      aviso: `No hay ningún candidato ${incluirCerradas ? '' : 'con el proceso abierto '}que case en ${sedes.map(s => NOMBRE_SEDE[s]).join(' ni en ')}.` +
        (incluirCerradas ? '' : ' Prueba con incluir_cerradas: true para ver también los descartados y las bajas.') +
        ' Si es alguien que ya trabaja aquí, búscalo con buscar_persona.',
    });
  }
  const lista = recortar(coincidencias.map(({ f, sede }) => candidatoEnLista(f, sede)), MAX_CANDIDATOS);
  return conTelefono({
    coincidencias: coincidencias.length,
    candidatos: lista,
    aviso: 'Hay varios: pregunta cuál es y vuelve a llamar con su candidatura_id.' +
      (lista.recortada ? ` Solo salen ${MAX_CANDIDATOS}: afina la búsqueda (nombre y apellidos, o el DNI).` : ''),
  });
}

// ── embudo_seleccion ────────────────────────────────────────────────────────

/** Cuenta por una clave, en el orden en que aparece cada valor por primera vez. */
function contar(filas, clave, ficha) {
  const m = new Map();
  for (const f of filas) {
    const k = clave(f);
    if (!m.has(k)) m.set(k, { ...ficha(f), cuantos: 0 });
    m.get(k).cuantos++;
  }
  return [...m.values()];
}

/** Por estado, en el orden del catálogo (estado_orden). */
const porEstado = filas => contar(
  [...filas].sort((x, y) => Number(x.estado_orden || 0) - Number(y.estado_orden || 0)),
  f => f.estado,
  f => ({ codigo: f.estado, etiqueta: f.estado_etiqueta, etapa: f.etapa_etiqueta || f.etapa || null, en_el_embudo: !!f.en_funnel }));

const candidatoDelEmbudo = f => ({
  candidatura_id: String(f.id),
  quien: f.quien,
  estado: f.estado_etiqueta || f.estado,
  etapa: f.etapa_etiqueta || f.etapa || null,
  canal: f.canal_etiqueta || f.canal || null,
  creada: diaEnMadrid(f.creado_at),
  entrevista: enMadrid(f.entrevista_at),
  inicio_previsto: diaDe(f.inicio_previsto),
  turno: f.turno || null,
  zona: f.zona || null,
  jornada_horas: f.jornada_horas != null ? Number(f.jornada_horas) : null,
  tanda_ett: f.solicitud_referencia || null,
});

async function embudoSeleccion(args) {
  const a = args || {};
  const sede = a.sede || 'madrid';
  const incluirCerradas = a.incluir_cerradas === true;

  // Las fechas antes de leer nada: un rango mal puesto no cuesta ninguna consulta.
  let desde = null, hasta = null;
  if (a.inicio_desde && a.inicio_hasta) {
    ({ desde, hasta } = rango(a.inicio_desde, a.inicio_hasta, MAX_DIAS_INICIO, ['inicio_desde', 'inicio_hasta']));
  } else if (a.inicio_desde) desde = dia(a.inicio_desde, 'inicio_desde');
  else if (a.inicio_hasta) hasta = dia(a.inicio_hasta, 'inicio_hasta');

  const [{ filas, resumen }, cat] = await Promise.all([
    seleccion.lista({ incluirCerradas }, sede),
    seleccion.catalogos(sede),
  ]);

  // Un estado o un canal que no existe es casi siempre una errata del modelo:
  // se dice cuáles valen en vez de contestar «0» como si fuera un dato.
  const estados = cat.estados || [];
  if (a.estado && !estados.some(e => e.codigo === a.estado) && !filas.some(f => f.estado === a.estado)) {
    throw fallo(`No hay ningún estado «${a.estado}». Los que hay: ${estados.map(e => `${e.codigo} (${e.etiqueta})`).join(', ')}`);
  }
  const canales = cat.canales || [];
  if (a.canal && !canales.some(c => c.codigo === a.canal) && !filas.some(f => f.canal === a.canal)) {
    throw fallo(`No hay ningún canal «${a.canal}». Los que hay: ${canales.map(c => `${c.codigo} (${c.etiqueta})`).join(', ')}`);
  }

  const salida = {
    sede,
    incluye_cerradas: incluirCerradas,
    resumen: {
      total: resumen.total,
      en_el_embudo: resumen.enFunnel,
      // Lo de después del embudo (Listo para RRHH, alta, asignado…): va aparte
      // para que no infle la pregunta «¿cuántos hay en proceso?».
      fuera_del_embudo: resumen.total - resumen.enFunnel,
      embudo: (resumen.funnel || []).map(x => ({ codigo: x.codigo, etiqueta: x.etiqueta, cuantos: x.cuantos })),
      por_estado: porEstado(filas),
      por_canal: contar(filas, f => f.canal || '', f => ({ codigo: f.canal || null, etiqueta: f.canal_etiqueta || (f.canal ? f.canal : 'Sin canal') }))
        .sort((x, y) => y.cuantos - x.cuantos),
    },
  };

  const hayFiltro = a.estado || a.canal || desde || hasta;
  if (!hayFiltro) return salida;

  let elegidas = filas.filter(f =>
    (!a.estado || f.estado === a.estado) &&
    (!a.canal || f.canal === a.canal));
  if (desde || hasta) {
    elegidas = elegidas
      .map(f => ({ f, inicio: diaDe(f.inicio_previsto) }))
      .filter(({ inicio }) => inicio && (!desde || inicio >= desde) && (!hasta || inicio <= hasta))
      .sort((x, y) => (x.inicio < y.inicio ? -1 : x.inicio > y.inicio ? 1 : String(x.f.quien).localeCompare(String(y.f.quien), 'es')))
      .map(({ f }) => f);
  }

  const avisos = [];
  const def = estados.find(e => e.codigo === a.estado);
  if (def && def.es_salida && !incluirCerradas && !elegidas.length) {
    avisos.push(`«${def.etiqueta}» es una salida del proceso: esas candidaturas están cerradas. Vuelve a pedirlo con incluir_cerradas: true.`);
  }

  return {
    ...salida,
    filtro: { estado: a.estado || null, canal: a.canal || null, inicio_desde: desde, inicio_hasta: hasta },
    seleccion_filtrada: {
      total: elegidas.length,
      por_estado: porEstado(elegidas),
    },
    candidatos: recortar(elegidas.map(candidatoDelEmbudo), MAX_LISTA),
    ...(avisos.length ? { avisos } : {}),
  };
}

// ── El catálogo ─────────────────────────────────────────────────────────────

const SEDE = {
  type: 'string', enum: SEDES,
  description: 'madrid o barcelona. Cada sede tiene sus candidatos; la llave es la misma.',
};

module.exports = [
  {
    nombre: 'estado_candidato',
    titulo: 'Cómo va un candidato de Selección',
    descripcion:
      'Busca a un candidato de Selección (Madrid y Barcelona) por nombre, DNI/NIE completo o teléfono, y dice ' +
      'en qué etapa del proceso está, qué papeles ha entregado, qué le falta para generar su ficha de alta y ' +
      'para darle de alta (por la vía propia o la de la ETT), y si la ficha de alta ya se generó. Úsala cuando ' +
      'pregunten por un candidato concreto o por qué no se puede sacar su ficha. Sin sede busca en las dos. ' +
      'Si casan varios, devuelve la lista (hasta 10) para elegir uno: vuelve a llamarla con su candidatura_id. ' +
      'Buscando por teléfono dice además qué hay detrás de ese número (si ya tiene ficha, si trabaja, si tiene ' +
      'cuenta de BOLT). En Barcelona el certificado de delitos sexuales es opcional, como en su pantalla. ' +
      'Solo procesos abiertos salvo incluir_cerradas. Fechas en AAAA-MM-DD (las horas, de Madrid). ' +
      'Solo lee: no crea candidatos, no sube papeles ni genera la ficha, y no devuelve DNI, teléfono, correo, ' +
      'dirección, nº de Seguridad Social, cuenta bancaria, notas de la entrevista ni el apto médico. ' +
      'Para quien ya trabaja aquí (no candidato) usa buscar_persona.',
    ruta: ['GET', '/seleccion/api/ficha/:id'],
    coste: 'bajo',
    entrada: {
      type: 'object',
      properties: {
        consulta: {
          type: 'string', minLength: 3, maxLength: 100,
          description: 'Nombre y/o apellidos (3 letras como mínimo, sin importar tildes ni mayúsculas), DNI/NIE completo o teléfono (9 cifras como mínimo). Obligatoria si no viene candidatura_id.',
        },
        candidatura_id: {
          type: 'string', pattern: '^[0-9]{1,12}$',
          description: 'El id de una candidatura (lo da una búsqueda anterior). Si viene, se abre esa y se ignora la consulta.',
        },
        sede: SEDE,
        incluir_cerradas: {
          type: 'boolean', default: false,
          description: 'true para buscar también entre los descartados, los no presentados y las bajas.',
        },
      },
      additionalProperties: false,
    },
    ejecutar: estadoCandidato,
  },
  {
    nombre: 'embudo_seleccion',
    titulo: 'El embudo de Selección',
    descripcion:
      'Resume el embudo de Selección de UNA sede (Madrid por omisión, o Barcelona): cuántos candidatos hay ' +
      'en cada etapa del embudo, cuántos hay después (Listo para RRHH, alta…), por estado y por canal de origen. ' +
      'Con estado, canal o un rango de fecha de inicio prevista (inicio_desde/inicio_hasta, AAAA-MM-DD) dice ' +
      'además quiénes son (hasta 50, con su etapa, canal, entrevista, inicio previsto, turno y zona). ' +
      'Úsala para preguntas de conjunto («¿cuántos hay en entrevista?», «¿quién empieza esta semana en ' +
      'Barcelona?», «¿cuántos vienen de la ETT?»). Para un candidato concreto, estado_candidato. ' +
      'Solo procesos abiertos salvo incluir_cerradas. Solo lee y no devuelve datos personales más allá del nombre.',
    ruta: ['GET', '/seleccion/api/lista'],
    coste: 'bajo',
    entrada: {
      type: 'object',
      properties: {
        sede: { ...SEDE, default: 'madrid' },
        estado: {
          type: 'string', pattern: '^[a-z_]{2,24}$',
          description: 'Código del estado (p. ej. preseleccion, coord_entrevista, entrevistado, rec_medico, listo_rrhh, alta, descartado). Si no existe, el error dice los que hay.',
        },
        canal: {
          type: 'string', pattern: '^[a-z0-9_]{2,24}$',
          description: 'Código del canal de origen (p. ej. bolsa_ett, infojobs, referido). Si no existe, el error dice los que hay.',
        },
        inicio_desde: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Fecha de inicio prevista desde este día (AAAA-MM-DD).' },
        inicio_hasta: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Fecha de inicio prevista hasta este día (AAAA-MM-DD). Con las dos, como mucho 366 días.' },
        incluir_cerradas: { type: 'boolean', default: false, description: 'true para contar también las candidaturas cerradas (descartes, bajas).' },
      },
      additionalProperties: false,
    },
    ejecutar: embudoSeleccion,
  },
];
