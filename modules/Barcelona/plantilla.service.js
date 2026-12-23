// ============================================================
// LA PLANTILLA DE BARCELONA — lo que se puede y lo que no (02/12/2026, db/319)
// ============================================================
// Camilo: «Vamos a crear el módulo de selección para Barcelona. Que sea igual
// al de Madrid, allá también hay ETT (…) Gi Group. El resto están dados de alta
// como propia en Barcelona. Los que no están planificados están despedidos.»
//
// La ficha es la de siempre (`conductor`, con `sede = 'barcelona'`); el
// contrato va aparte (`sede_contrato`) para que nada de lo que cuenta «los de
// alta» en Madrid (nóminas, gestoría, portal, vacaciones, el bot) lo vea.
//
//   · Alta, baja (con su causa, las de Madrid) y corregir un contrato.
//   · Las fechas que sacó la migración de BOLT y del planificador quedan «por
//     confirmar» hasta que alguien las corrige o las confirma (aquí o con el
//     Excel de altas de RRHH).
//   · Los datos personales, con los mismos campos que Madrid
//     (conductores.repo.actualizar) y el IBAN cifrado.
//   · Una ficha de MADRID que tiene un contrato de Barcelona (gente que pasó de
//     una sede a otra) sale aquí con su contrato, pero sus datos se cambian en
//     la Plantilla de Madrid: aquí solo se ven.
//
//   · Su SITUACIÓN (vacaciones, baja médica, un permiso…): las mismas que en
//     Madrid y por su mismo servicio (23/12/2026). Ver «SU SITUACIÓN», abajo.
//
// Lo contractual y lo personal es de RR. HH.: Tráfico lo ve y no lo toca, como
// en Madrid. La situación, como allí, la pone quien entra en la Plantilla, menos
// las vacaciones y los permisos, que tienen su llave.
'use strict';

const db = require('../../services/db');
const repo = require('./plantilla.repo');
const con = require('../Conductores/conductores.repo');
const { FALTA_DOCUMENTO, EN_SU_FICHA } = con;
const largos = require('../../services/repo/largos');

const SEDE = repo.SEDE;
const ETT_DE_SIEMPRE = 'GiGroup';   // la de Madrid y la de Barcelona (Camilo: «Es la misma Gi Group»)
const CAUSAS = {
  voluntaria: 'Baja voluntaria', prueba: 'No supera el periodo de prueba', no_incorpora: 'No se incorpora',
  despido_disciplinario: 'Despido disciplinario', despido_objetivo: 'Despido objetivo', fin_contrato: 'Fin de contrato', otra: 'Otra',
};
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const hoy = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });

/** Un error con su código HTTP (400 por defecto). */
const fallo = (msg, estado = 400, extra = {}) => Object.assign(new Error(msg), { estado, status: estado }, extra);

const esRRHH = q => ((q && q.rol) || '') !== 'trafico';
function exigeRRHH(q, que) {
  if (!esRRHH(q)) throw fallo(`${que} es cosa de RR. HH.`, 403);
}

/** Lo que dice PostgreSQL, en cristiano. Los avisos de los disparadores (db/319) ya vienen en español. */
function legible(e) {
  if (!e || !e.code) return e;
  if (e.code === '23P01') return fallo('Ese contrato se pisa en fechas con otro contrato suyo en Barcelona');
  if (e.code === 'P0001') return fallo(e.message);
  if (e.code === '23505' && /sede_conductor_bolt/.test(e.constraint || '')) return fallo('Esa cuenta de BOLT ya es de otra ficha');
  if (e.code === '23505' && /tel/.test(e.constraint || '')) return fallo('Ese teléfono ya es de otra ficha');
  if (e.code === '23505' && /dni/.test(e.constraint || '')) return fallo('Ese DNI ya es de otra ficha');
  if (e.code === '23514') return fallo('Ese contrato no cuadra (las fechas, la causa de la baja o la jornada)');
  return e;
}

/** En una transacción, con los errores de la base traducidos. */
async function enTransaccion(fn) {
  try { return await db.transaccion(fn); } catch (e) { throw legible(e); }
}

/**
 * Las fechas y el tipo de un contrato, comprobados. Lanza diciendo qué falta.
 * `d`: { tipo, ettNombre, alta, baja, causa, motivo, jornadaHoras }.
 */
function contratoEnLimpio(d) {
  const tipo = !d.tipo || d.tipo === 'propia' ? 'propia' : d.tipo === 'ett' ? 'ett' : null;
  if (!tipo) throw fallo('El tipo de contrato es plantilla propia o ETT');
  const ettNombre = tipo === 'ett' ? (String(d.ettNombre || '').trim() || ETT_DE_SIEMPRE).slice(0, 120) : null;
  const alta = String(d.alta || '');
  if (!ISO.test(alta)) throw fallo('Falta la fecha de alta');
  const baja = d.baja ? String(d.baja) : null;
  if (baja && !ISO.test(baja)) throw fallo('La fecha de baja no es válida');
  if (baja && baja < alta) throw fallo('La baja no puede ser antes del alta');
  const causa = baja ? String(d.causa || '') : null;
  if (baja && !CAUSAS[causa]) throw fallo('Di la causa de la baja');
  const motivo = baja ? (String(d.motivo || '').trim() || CAUSAS[causa]).slice(0, 255) : null;
  let jornadaHoras = null;
  if (d.jornadaHoras !== undefined && d.jornadaHoras !== null && String(d.jornadaHoras).trim() !== '') {
    jornadaHoras = Number(String(d.jornadaHoras).replace(',', '.'));
    if (!Number.isFinite(jornadaHoras) || jornadaHoras <= 0 || jornadaHoras > 40) throw fallo('La jornada son las horas a la semana: de 1 a 40');
  }
  return { tipo, ettNombre, alta, baja, causa, motivo, jornadaHoras };
}

const nombreContrato = c => (c.tipo === 'ett' ? `ETT ${c.ett_nombre || c.ettNombre || ''}`.trim() : 'Plantilla propia');

/** La persona de la sede, o 404. */
async function laPersona(id) {
  if (!/^\d+$/.test(String(id || ''))) throw fallo('Ficha no válida');
  const p = await repo.persona(id);
  if (!p) throw fallo('Esa persona no está en la plantilla de Barcelona', 404);
  return p;
}

// ── LEER ───────────────────────────────────────────────────────────────────

async function lista(quien) {
  const puede = { rrhh: esRRHH(quien) };
  if (!await repo.hayTablas()) return { filas: [], sinTabla: true, causas: CAUSAS, puede };
  const filas = (await repo.lista()).map(f => ({ ...f, faltan: huecosDe(f) }));
  return { filas, causas: CAUSAS, ett: ETT_DE_SIEMPRE, puede, hoy: hoy() };
}

// ── BUSCAR A ALGUIEN (14/12/2026, asistentes de IA) ────────────────────────
// Son unas 80 fichas: se filtra EN MEMORIA la misma lista de la pantalla, con
// las pistas de la búsqueda de Madrid (`pistasEnLimpio` y su texto sin tildes,
// por la puerta de su Plantilla: la misma regla, no una copia), y por qué casó
// cada uno con los mismos nombres. Sale solo lo que hace falta para elegir: ni
// el DNI, ni el teléfono, ni los datos personales que la lista lleva para la
// pantalla. El legajo no se mira: la gestoría de Barcelona aún no está en el ERP.
const plantillaMadrid = () => require('../Conductores/plantilla.service');
const ORDEN_SITUACION = { alta: 0, por_empezar: 1, baja: 2, sin_contrato: 3 };
const POR = { 1: 'ficha', 2: 'dni', 3: 'telefono', 5: 'matricula', 6: 'nombre', 7: 'nombre_parcial' };

/** Por qué casa una fila de la lista con unas pistas en limpio (el número de POR), o null. */
function casaCon(f, p, dia) {
  if (p.ficha && Number(f.id) === p.ficha) return 1;
  const doc = String(f.dni_nie || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (p.dni && doc.replace(/^0+(?=.)/, '') === p.dni) return 2;
  if (p.dniCifras && doc.replace(/\D/g, '').replace(/^0+(?=.)/, '') === p.dniCifras) return 2;
  if (p.telefono && String(f.telefono || '').replace(/\D/g, '').slice(-9) === p.telefono) return 3;
  // La matrícula, la del coche de HOY (la lista trae también la plaza que empieza más adelante).
  if (p.matricula && f.plaza_desde && f.plaza_desde <= dia
      && String(f.plaza_matricula || '').toUpperCase().replace(/[^A-Z0-9]/g, '') === p.matricula) return 5;
  if (p.palabras.length) {
    const texto = ` ${plantillaMadrid().textoDeBusqueda([f.nombre, f.nombre_legal, f.bolt_nombre, f.nombre_ss].filter(Boolean).join(' '))} `;
    if (p.palabras.every(w => texto.includes(' ' + w))) return 6;
    if (p.palabras.every(w => texto.includes(w))) return 7;
  }
  return null;
}

/**
 * Los candidatos de Barcelona para unas pistas ({ nombre, dni, telefono, ficha,
 * matricula }; vale con que case una), los de alta primero. Como mucho
 * `limite` + 1 (la de más dice que hay más).
 */
async function buscar(pistas, { incluirBajas = true, limite = 10 } = {}) {
  const p = plantillaMadrid().pistasEnLimpio(pistas);
  if (!p || !await repo.hayTablas()) return [];
  const dia = hoy();
  const tope = Math.min(Math.max(Number(limite) || 10, 1), 50);
  return (await repo.lista())
    .filter(f => incluirBajas !== false || f.situacion === 'alta' || f.situacion === 'por_empezar')
    .map(f => ({ f, por: casaCon(f, p, dia) }))
    .filter(x => x.por)
    .sort((a, b) => a.por - b.por
      || (ORDEN_SITUACION[a.f.situacion] ?? 9) - (ORDEN_SITUACION[b.f.situacion] ?? 9)
      || String(a.f.nombre || '').localeCompare(String(b.f.nombre || ''), 'es'))
    .slice(0, tope + 1)
    .map(({ f, por }) => ({
      id: Number(f.id), nombre: f.nombre, nombre_legal: f.nombre_legal, sede_ficha: f.sede_ficha,
      situacion: f.situacion, baja_programada: !!f.baja_programada,
      tipo: f.tipo || null, ett_nombre: f.ett_nombre || null, alta: f.alta || null, baja: f.baja || null,
      plaza_clase: f.plaza_clase || null, plaza_matricula: f.plaza_matricula || null, plaza_turno: f.plaza_turno || null,
      plaza_cuadrante: f.plaza_cuadrante || null, plaza_desde: f.plaza_desde || null,
      coincide_por: POR[por],
    }));
}

// ── QUÉ LE FALTA A CADA FICHA, COMO EN MADRID (02/12/2026) ─────────────────
// Camilo: «Deja a todos con los datos que faltan (…) que luego podamos editar
// la fecha de alta, las fichas, documentos y datos que falten». Para ir
// completándolas hay que ver qué le falta a cada una, y la regla es LA DE
// MADRID (`conductores.repo.faltantesDe`), no una copia: cuenta de BOLT (y
// activa), teléfono, dos plazas a la vez, DNI, y a la plantilla propia el
// nombre de la Seguridad Social y el correo; más los papeles obligatorios
// (v_documento_falta_persona). El legajo no se pide: la gestoría de Barcelona
// todavía no está en el ERP. A quien ya no está no se le exige nada.
const BOLT_ESTADO = { blocked: 'bloqueada', suspended: 'suspendida', deactivated: 'desactivada', inactive: 'inactiva', no_vista: 'que BOLT ya no da' };
function huecosDe(f) {
  return con.faltantesDe({
    empleo_vigente: f.situacion === 'alta' || f.situacion === 'por_empezar',
    bolt_id: f.driver_uuid || null, bolt_estado: f.bolt_estado || null,
    telefono: f.telefono, plazas_abiertas: f.plazas_hoy || 0, dni_nie: f.dni_nie,
    empleo_tipo: f.tipo, nombre_ss: f.nombre_ss, email: f.email,
    docs_faltan: f.docs_faltan || [],
  }).map(x => x.replace(/^cuenta de BOLT (\w+)$/, (m, e) => `cuenta de BOLT ${BOLT_ESTADO[e] || e}`));
}

const documentosSvc = () => require('../Documentos/documentos.service');
const seleccion = () => require('../Seleccion/seleccion.service');

/** Un DATE de la base a AAAA-MM-DD (nunca toISOString: en Madrid da el día anterior). */
const isoDe = v => {
  if (!v) return null;
  if (v instanceof Date) {
    const p = n => String(n).padStart(2, '0');
    return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
  }
  return String(v).slice(0, 10);
};
/** Un instante, en hora de Madrid: AAAA-MM-DD HH:MM. */
const enMadrid = v => (v ? new Date(v).toLocaleString('sv-SE', { timeZone: 'Europe/Madrid' }).slice(0, 16) : null);

// Lo que viaja a la pantalla de la ficha: los campos de siempre y nada más (ni
// el IBAN cifrado, ni el PIN de la gasolinera).
const DE_LA_FICHA = ['id', 'sede', 'nombre_completo', 'nombre_legal', 'nombre_bolt', 'telefono', 'naf', 'direccion', 'tuvo_madrid', 'alta_en_madrid'];

async function ficha(id, quien) {
  const p = await laPersona(id);
  const deAqui = p.sede === SEDE;
  const [contratos, cuentas, plazas, madrid, docsFaltan, plazasHoy, papeles, situaciones, cat, paraFichaAlta] = await Promise.all([
    repo.contratos(id), repo.cuentasDe(id), repo.plazasDe(id), p.tuvo_madrid ? repo.periodosMadrid(id) : [],
    repo.docsQueFaltan(id), repo.plazasDeHoy(id),
    documentosSvc().listar('conductor', Number(id)).catch(() => []),
    plantillaMadrid().historialDeSituaciones(id), plantillaMadrid().catalogos(),
    // Lo que le falta a su ficha de alta, ANTES de pulsar el botón. La de una
    // ficha de Madrid se genera allí.
    deAqui ? seleccion().faltaParaFichaDeConductor(Number(id)).catch(e => {
      console.error(`⚠️  [PLANTILLA BCN] ficha de alta de ${id}: ${e.message}`);
      return null;
    }) : null,
  ]);
  const out = {};
  for (const k of [...DE_LA_FICHA, ...Object.keys(con.CAMPOS)]) out[k] = p[k] === undefined ? null : p[k];
  const h = hoy();
  const manda = contratos.find(c => c.vigente) || contratos.find(c => c.alta > h) || contratos[0] || null;
  const situacion = !manda ? 'sin_contrato' : manda.alta > h ? 'por_empezar' : manda.baja && manda.baja < h ? 'baja' : 'alta';
  // Su cuenta de BOLT para los huecos: la última que se vio, como en la lista.
  const cuenta = [...cuentas].sort((a, b) => String(b.ultimo || '').localeCompare(String(a.ultimo || '')))[0] || null;
  const vigente = papeles.filter(x => x.vigente);
  const permiso = vigente.find(x => x.tipo === 'permiso');
  const fotoDoc = vigente.find(x => x.tipo === 'foto');
  const abierto = manda && (!manda.baja || manda.baja >= h) ? manda : null;
  const ausencia = ausenciaDe(situaciones, cat.situaciones, h);
  return {
    ficha: {
      ...out,
      iban_guardado: con.ibanEnmascarado(p.iban_cifrado),
      contratos, cuentas, plazas, madrid,
      contrato: manda, situacion,
      // Su situación de hoy (vacaciones, baja médica…) y el historial entero.
      situaciones, ausencia, situacion_hoy: ausencia ? ausencia.estado : 'activo',
      baja_programada: !!(manda && manda.baja && manda.baja >= h && manda.alta <= h),
      de_madrid: p.sede !== SEDE,
      // Qué le falta (la regla de Madrid) y qué le falta a su ficha de alta.
      faltan: huecosDe({ situacion, driver_uuid: cuenta && cuenta.driver_uuid, bolt_estado: cuenta && cuenta.estado,
        telefono: p.telefono, plazas_hoy: plazasHoy, dni_nie: p.dni_nie, tipo: manda && manda.tipo,
        nombre_ss: p.nombre_ss, email: p.email, docs_faltan: docsFaltan }),
      para_ficha_alta: paraFichaAlta,
      tiene_ficha_alta: vigente.some(x => x.tipo === 'ficha_alta'),
      // La foto va como el id de su documento: la pantalla la pide aparte.
      foto_id: fotoDoc ? String(fotoDoc.id) : null,
      // Las fechas del carné viven en su documento (como en Madrid).
      carnet_expedicion: permiso ? isoDe(permiso.fecha_emision) : null,
      carnet_caducidad: permiso ? isoDe(permiso.fecha_caduca) : null,
      puede: { rrhh: esRRHH(quien), datos: esRRHH(quien) && p.sede === SEDE, operativo: p.sede === SEDE,
        aPropia: esRRHH(quien) && !!(abierto && abierto.tipo === 'ett' && !abierto.baja),
        // Cambiar su situación: con contrato abierto aquí y sin estar de alta en Madrid.
        situacion: !!abierto && !p.alta_en_madrid },
      causas: CAUSAS, ett: ETT_DE_SIEMPRE, hoy: h,
    },
  };
}

/**
 * Los campos de la ficha que se pueden editar: LOS DE MADRID, la misma función
 * (02/12/2026), con las fechas del carné detrás del estado civil y el IBAN con
 * la Seguridad Social. Así un campo nuevo en Madrid sale aquí sin tocar nada.
 */
const campos = rol => require('../Conductores/plantilla.service').campos(rol);

const cuentasLibres = q => repo.cuentasLibres(q).then(cuentas => ({ cuentas }));

// ── ESCRIBIR ───────────────────────────────────────────────────────────────

/** Cambia los datos de la ficha. Solo las fichas DE Barcelona: las de Madrid, en su plantilla. */
async function actualizar(id, campos, quien) {
  const p = await laPersona(id);
  if (p.sede !== SEDE) throw fallo('Es una ficha de Madrid: sus datos se cambian en la Plantilla de Madrid');
  const { iban, carnet_expedicion: exp, carnet_caducidad: cad, ...resto } = campos || {};
  // LAS FECHAS DEL CARNÉ van en su documento (Documentos.prepararFechasCarne,
  // la de Madrid). Se comprueban ANTES de guardar nada: si no valen, o no hay
  // carné subido, el formulario entero se queda sin guardar.
  const conValor = v => v !== undefined && v !== null && String(v).trim() !== '';
  let fechasCarne = null;
  if (conValor(exp) || conValor(cad)) {
    exigeRRHH(quien, 'Las fechas del carné');
    try { fechasCarne = await documentosSvc().prepararFechasCarne(Number(id), { expedicion: exp, caducidad: cad }); } catch (e) { throw fallo(e.message); }
  }
  // Mientras esté de alta no se vacía (16/12/2026): el contrato de Barcelona no
  // es el de Madrid, así que `con.actualizar` no lo ve y se mira aquí.
  if (Object.prototype.hasOwnProperty.call(resto, 'dni_nie') && !conValor(resto.dni_nie)
      && conValor(p.dni_nie) && await repo.contratoAbierto(id)) {
    throw fallo('El DNI o NIE no se puede dejar vacío mientras esté de alta: si está mal, escribe el bueno.');
  }
  if (resto.dni_nie) {
    const [otro] = (await repo.choques({ dni: resto.dni_nie }, Number(id))).filter(c => c.campo === 'DNI');
    if (otro) throw fallo(`Ese DNI ya es de ${otro.nombre} (ficha ${otro.id}${otro.sede !== SEDE ? ', de Madrid' : ''})`);
  }
  const hecho = [];
  if (iban !== undefined && String(iban).trim()) {
    exigeRRHH(quien, 'El IBAN');
    await con.guardarIban(Number(id), iban, quien);
    hecho.push('iban');
  }
  if (Object.keys(resto).length) {
    try { await con.actualizar(Number(id), resto, quien); } catch (e) { throw legible(e); }
    hecho.push(...Object.keys(resto));
  }
  if (fechasCarne) {
    await fechasCarne.aplicar(quien);
    hecho.push('carnet');
  }
  if (!hecho.length) throw fallo('No se ha recibido ningún cambio');
  return { campos: hecho };
}

/** El teléfono principal (con su historial, como en Madrid). */
async function telefono(id, e164, quien) {
  const p = await laPersona(id);
  if (p.sede !== SEDE) throw fallo('Es una ficha de Madrid: su teléfono se cambia en la Plantilla de Madrid');
  try { return { telefono: await con.guardarTelefono(Number(id), e164, { usuarioId: quien.usuarioId }) }; } catch (e) { throw legible(e); }
}

/**
 * Una persona nueva en Barcelona: la ficha, su contrato y, si se elige, su
 * cuenta de BOLT. El DNI y el teléfono se miran antes: si ya son de alguien
 * (de cualquier sede) se dice de quién, en vez de crear un duplicado.
 */
async function crear(datos, quien) {
  exigeRRHH(quien, 'Dar de alta');
  const d = datos || {};
  const nombre = String(d.nombre || '').trim();
  if (!nombre) throw fallo('Falta el nombre');
  // Sin DNI o NIE no hay alta (16/12/2026), como en Madrid (conductores.repo.exigirDocumento).
  if (!String(d.dni || '').trim()) throw fallo(FALTA_DOCUMENTO);
  const c = contratoEnLimpio({ ...d, baja: null });
  const choques = await repo.choques({ dni: d.dni, telefono: d.telefono });
  if (choques.length) {
    const x = choques[0];
    // Un candidato de Selección (db/320) no sale en la lista: se le da de alta desde allí.
    const donde = x.candidato && x.sede === SEDE
      ? 'Es un candidato de Selección: dale de alta desde Selección o la ETT de Barcelona.'
      : 'Búscala en la lista en vez de crear otra.';
    throw fallo(`Ese ${x.campo} ya es de ${x.nombre} (ficha ${x.id}${x.sede !== SEDE ? ', de Madrid' : ''}). ${donde}`,
      409, { conflicto: { id: x.id, nombre: x.nombre, sede: x.sede, campo: x.campo, candidato: !!x.candidato } });
  }
  let cuenta = null;
  if (d.driverUuid) {
    cuenta = await repo.cuentaDeLaSede(d.driverUuid);
    if (!cuenta) throw fallo('Esa cuenta de BOLT no es de Barcelona');
    if (cuenta.conductor_id) throw fallo('Esa cuenta de BOLT ya es de otra ficha');
  }
  const id = await enTransaccion(async cli => {
    const nuevo = await repo.crearFicha(cli, { nombre, apellidos: d.apellidos, dni: d.dni, telefono: d.telefono });
    await repo.abrirContrato(cli, nuevo, c, { usuarioId: quien.usuarioId });
    if (cuenta) await repo.enlazar(cli, nuevo, cuenta.driver_uuid, { usuarioId: quien.usuarioId });
    return nuevo;
  });
  return { id };
}

/** Un contrato nuevo a quien no tiene ninguno abierto (vuelve, o no lo tenía). */
async function darDeAlta(id, datos, quien) {
  exigeRRHH(quien, 'Dar de alta');
  const p = await laPersona(id);
  const abierto = await repo.contratoAbierto(id);
  if (abierto) throw fallo(`Ya tiene un contrato abierto desde el ${dmy(abierto.alta)}`);
  if (!String(p.dni_nie || '').trim()) throw fallo(FALTA_DOCUMENTO + EN_SU_FICHA);
  const c = contratoEnLimpio({ ...(datos || {}), baja: null });
  const contratoId = await enTransaccion(async cli => {
    const kid = await repo.abrirContrato(cli, id, c, { usuarioId: quien.usuarioId });
    await repo.cerrarSituaciones(cli, id);
    return kid;
  });
  await candidaturaAlContratar(id, c.alta, quien);
  return { contratoId };
}

/**
 * Si tenía una candidatura viva en Selección (volvió a presentarse), queda en
 * «alta», como cuando se le da de alta desde allí (db/320). Nunca tumba el alta.
 */
async function candidaturaAlContratar(id, alta, quien) {
  try {
    await require('../Seleccion/seleccion.service').alContratarEnOtraSede(Number(id), { alta }, quien);
  } catch (e) {
    console.error(`⚠️  [PLANTILLA BCN] candidatura no actualizada al dar de alta la ficha ${id}: ${e.message}`);
  }
}

/**
 * La baja: el último día de contrato y su causa. Con fecha futura queda
 * programada: sigue de alta hasta ese día.
 */
async function darDeBaja(id, datos, quien) {
  exigeRRHH(quien, 'Dar de baja');
  await laPersona(id);
  const abierto = await repo.contratoAbierto(id);
  if (!abierto) throw fallo('No tiene ningún contrato abierto en Barcelona');
  const d = datos || {};
  const fecha = ISO.test(String(d.fecha || '')) ? String(d.fecha) : hoy();
  if (fecha < abierto.alta) throw fallo(`La baja no puede ser antes de su alta (${dmy(abierto.alta)})`);
  const causa = String(d.causa || '');
  if (!CAUSAS[causa]) throw fallo('Di la causa de la baja');
  const motivo = (String(d.motivo || '').trim() || CAUSAS[causa]).slice(0, 255);
  await enTransaccion(async cli => {
    await repo.cerrarContrato(cli, abierto.id, { fecha, causa, motivo }, { usuarioId: quien.usuarioId });
    await repo.cerrarSituaciones(cli, id);
  });
  if (fecha < hoy()) alCambiarSituacion(fecha);
  return { fecha, programada: fecha >= hoy() };
}

/** Quita una baja que aún no ha llegado (la programada que al final no va). */
async function cancelarBaja(id, quien) {
  exigeRRHH(quien, 'Cancelar una baja');
  await laPersona(id);
  const abierto = await repo.contratoAbierto(id);
  if (!abierto || !abierto.baja) throw fallo('No tiene ninguna baja programada');
  await enTransaccion(cli => repo.reabrirContrato(cli, abierto.id, { usuarioId: quien.usuarioId }));
  return { contratoId: Number(abierto.id) };
}

/**
 * Corrige un contrato (tipo, fechas, causa, jornada) o confirma sus fechas tal
 * cual: en los dos casos deja de estar «por confirmar». Queda en el libro.
 */
async function corregirContrato(contratoId, datos, quien) {
  exigeRRHH(quien, 'Corregir un contrato');
  const antes = await repo.contrato(contratoId);
  if (!antes) throw fallo('Ese contrato no es de Barcelona', 404);
  const d = { tipo: antes.tipo, ettNombre: antes.ett_nombre, alta: antes.alta, baja: antes.baja, causa: antes.causa_baja,
    motivo: antes.motivo_baja, jornadaHoras: antes.jornada_horas, ...(datos || {}) };
  if (d.baja === '') d.baja = null;
  const c = contratoEnLimpio(d);
  await enTransaccion(async cli => {
    await repo.cambiarContrato(cli, contratoId, c, { usuarioId: quien.usuarioId, confirma: true });
    await repo.cerrarSituaciones(cli, antes.conductor_id);
  });
  return { conductorId: Number(antes.conductor_id) };
}

// ── SU SITUACIÓN: VACACIONES, BAJAS, PERMISOS… (23/12/2026) ────────────────
// Camilo: «Agrega las situaciones en Barcelona de los conductores en su ficha,
// los mismos que hay en Madrid, vacaciones, bajas médicas, etc».
//
// Es la MISMA tabla (`conductor_estado_hist`), el mismo catálogo y el mismo
// servicio que en Madrid (Conductores/plantilla.service): las fechas, los tramos
// que se pisan, «Corregir» y «Borrar», y las llaves de aprobar vacaciones y
// permisos. Aquí solo se mira que la persona sea de Barcelona y se dice la sede
// (`quien.sede`), que es lo que deja fuera lo que sale del convenio de MADRID:
// lo que da cada permiso, el banco de asuntos propios, la capacidad de la flota
// y los días que libra en vacaciones. Barcelona tiene otro convenio.
//
// «Baja en la empresa» no es una situación: es el final del contrato, y va por
// `darDeBaja`, que pide la causa.
//
// El planificador, los reportes y el Control de Barcelona leen estos mismos
// tramos (barcelona.repo.planEntre): quien está fuera no trabaja y su turno
// queda en hueco.

/** La ausencia de un día en su historial, según el catálogo, con las fechas en texto; o null si trabaja. */
function ausenciaDe(situaciones, catalogo, dia) {
  const fuera = new Set(catalogo.filter(c => c.es_ausencia && !c.es_fin_contrato).map(c => c.codigo));
  const x = (situaciones || []).find(s => fuera.has(s.estado) && isoDe(s.desde) <= dia && (!s.hasta || isoDe(s.hasta) >= dia));
  return x ? { estado: x.estado, etiqueta: x.etiqueta || x.estado, desde: isoDe(x.desde), hasta: isoDe(x.hasta) } : null;
}

/** Lo que necesita la pantalla para los diálogos: el catálogo y si quien mira aprueba vacaciones. */
async function situacionesParaLaPantalla(quien) {
  const m = plantillaMadrid();
  const [cat, vac] = await Promise.all([m.catalogos(), m.vacacionesParaLaPantalla(quien)]);
  return {
    // La baja en la empresa, solo a quien puede darla. Los tipos de permiso, sin
    // lo que da cada uno: esos días son del convenio de Madrid.
    situaciones: cat.situaciones.filter(x => esRRHH(quien) || !x.es_fin_contrato),
    tiposPermiso: (cat.tiposPermiso || []).map(({ codigo, etiqueta }) => ({ codigo, etiqueta })),
    vacaciones: { puede: vac.puede },
  };
}

/** El error de una regla de la Plantilla de Madrid, con su código, para que salga tal cual en pantalla. */
async function porMadrid(fn) {
  try { return await fn(); } catch (e) {
    const x = legible(e);
    if (!x.estado && !x.code && x.constructor === Error) x.estado = x.status || 400;
    throw x;
  }
}

/**
 * La persona, si su situación se lleva desde aquí. Quien hoy está de alta en
 * Madrid la lleva Madrid. Y `fecha`: a quien trabajó antes en Madrid no se le
 * toca desde aquí nada de aquellos días, que cuentan en su nómina y sus
 * vacaciones de allí. `abierto`: hace falta un contrato que siga (para poner
 * algo nuevo; corregir lo que hay se puede siempre).
 */
async function paraSuSituacion(id, { fecha = null, abierto = false } = {}) {
  const p = await laPersona(id);
  if (p.alta_en_madrid) throw fallo('Está de alta en Madrid: su situación se cambia en la Plantilla de Madrid');
  const suyos = await repo.contratos(id);
  if (abierto && !suyos.some(c => !c.baja || c.baja >= hoy())) throw fallo('No está de alta en Barcelona: no hay situación que cambiar');
  if (fecha && p.tuvo_madrid) {
    const desde = suyos.map(c => c.alta).sort()[0];
    if (!desde || fecha < desde) {
      throw fallo(`Esos días son de cuando estaba en Madrid${desde ? ` (en Barcelona entró el ${dmy(desde)})` : ''}: se cambian en la Plantilla de Madrid`);
    }
  }
  return p;
}
const conSede = quien => ({ ...(quien || {}), sede: SEDE });
const diaDe = v => { if (v && !ISO.test(String(v))) throw fallo('La fecha no es válida'); return v ? String(v) : null; };

/** «Situación»: la abre desde un día y cierra la que tuviera. */
async function cambiarSituacion(id, datos, quien) {
  const d = datos || {};
  const desde = diaDe(d.desde) || hoy();
  diaDe(d.hastaPrevisto);
  if (d.estado === 'baja_empresa') throw fallo('La baja en la empresa se da con «Dar de baja»: pide la causa');
  await paraSuSituacion(id, { fecha: desde, abierto: true });
  const r = await porMadrid(() => plantillaMadrid().cambiarSituacion(id, { ...d, desde }, conSede(quien)));
  alCambiarSituacion(desde);
  return { vigencia: Number(r.vigencia.id) };
}

/** «Añadir tramo»: apunta unos días sin tocar lo que ya hay. */
async function anadirAusencia(id, datos, quien) {
  const d = datos || {};
  const desde = diaDe(d.desde);
  diaDe(d.hasta);
  await paraSuSituacion(id, { fecha: desde, abierto: true });
  const r = await porMadrid(() => plantillaMadrid().anadirAusencia(id, d, conSede(quien)));
  alCambiarSituacion(desde);
  return { anadida: Number(r.anadida.id), solapes: r.solapes };
}

/** El tramo que se corrige o se borra, si es suyo. */
async function suTramo(id, filaId) {
  const t = /^\d+$/.test(String(filaId || '')) ? await con.ausenciaDe(Number(id), Number(filaId)) : null;
  if (!t) throw fallo('Esa ausencia no existe (o no es de esta persona)', 404);
  return t;
}

async function editarAusencia(id, filaId, datos, quien) {
  const d = datos || {};
  await paraSuSituacion(id);
  const t = await suTramo(id, filaId);
  const nueva = diaDe(d.desde);
  diaDe(d.hasta);
  const desde = nueva && nueva < t.desde ? nueva : t.desde;
  await paraSuSituacion(id, { fecha: desde });
  const r = await porMadrid(() => plantillaMadrid().editarAusencia(id, filaId, d, conSede(quien)));
  alCambiarSituacion(desde);
  return { sinCambios: !!r.sinCambios };
}

async function borrarAusencia(id, filaId, quien) {
  await paraSuSituacion(id);
  const t = await suTramo(id, filaId);
  await paraSuSituacion(id, { fecha: t.desde });
  await porMadrid(() => plantillaMadrid().borrarAusencia(id, filaId, conSede(quien)));
  alCambiarSituacion(t.desde);
  return { borrada: Number(filaId) };
}

/** Los promedios del planificador se guardan unos minutos: si cambia un día que ya pasó, se rehacen. */
function alCambiarSituacion(desde) {
  require('./barcelona.service').olvidarPromediosSi(desde);
}

// ── SELECCIÓN DE BARCELONA (db/320, 02/12/2026) ────────────────────────────
// Selección y la ETT son las de Madrid sobre las mismas tablas; lo que saben de
// fichas, contratos y cuentas de Barcelona lo preguntan aquí, por esta puerta.

/**
 * El contrato abierto de una ficha en Barcelona, con la forma del de Madrid
 * (`conductores.contratoAbierto`): para que Selección compruebe que la
 * candidatura y el contrato dicen el mismo tipo.
 */
async function contratoAbiertoDe(id) {
  const k = await repo.contratoAbierto(id);
  return k ? { id: Number(k.id), tipo: k.tipo, ettNombre: k.ett_nombre || null, alta: k.alta } : null;
}

/** Los casos de un teléfono, los de Madrid (`repo/alta`) con el de la otra sede dicho desde aquí. */
const CASOS_TELEFONO = () => ({
  ...require('../../services/repo/alta').CASOS,
  otra_sede: {
    titulo: 'Es de la plantilla de Madrid',
    explica: 'Ese teléfono es de una ficha de Madrid. Desde la Selección de Barcelona no se le abre un proceso.',
    accion: null,
  },
});

/**
 * Qué hay detrás de un teléfono, con la MISMA forma que
 * `services/repo/alta.porTelefono` (la pantalla de Selección es la misma):
 * el caso, la ficha (y de qué sede es), si está de alta aquí, y la cuenta de
 * BOLT de Barcelona con ese número.
 */
async function situacionPorTelefono(telefono) {
  const s9 = String(telefono || '').replace(/\D/g, '').slice(-9);
  if (s9.length !== 9) throw fallo('El teléfono debe tener al menos 9 dígitos');
  const f = await repo.porTelefono(s9);
  const hayFicha = Boolean(f.conductor_id);
  const hayBolt = Boolean(f.driver_uuid);
  const caso = hayFicha && f.sede !== SEDE ? 'otra_sede'
             : f.vigente ? 'ya_trabaja'
             : hayFicha && hayBolt ? 'restauracion'
             : hayFicha ? 'restauracion_sin_bolt'
             : hayBolt ? 'alta_con_bolt'
             : 'alta_nueva';
  const avisos = [];
  if (hayBolt && f.estado_bolt !== 'active') {
    avisos.push(`La cuenta de BOLT existe pero está "${f.estado_bolt}". Hay que reactivarla antes de que empiece.`);
  }
  if (hayBolt && f.enlazada_con && Number(f.enlazada_con) !== Number(f.conductor_id)) {
    avisos.push(`Esa cuenta de BOLT ya está enlazada a ${f.enlazada_quien}. ` +
                'Dos personas no pueden compartir cuenta: hay que deshacer ese enlace o usar otro número.');
  }
  if (hayFicha && !f.tel_vigente) {
    avisos.push('Ese número figura como un teléfono ANTIGUO suyo, no el actual. Conviene confirmarlo con la persona.');
  }
  return {
    telefono: String(telefono).trim(), sufijo9: s9, caso, ...CASOS_TELEFONO()[caso],
    nombreSugerido: f.quien || f.nombre_bolt || null,
    ficha: hayFicha ? {
      id: f.conductor_id, quien: f.quien, dniNie: f.dni_nie, sede: f.sede,
      empleoVigente: !!f.vigente, situacion: f.vigente ? 'Activo' : null,
      telefonoVigente: f.tel_vigente, telefono: f.tel_e164, baja: f.baja, motivoBaja: f.motivo_baja,
    } : null,
    bolt: hayBolt ? {
      uuid: f.driver_uuid, nombre: f.nombre_bolt, telefono: f.telefono_bolt, estado: f.estado_bolt,
      activa: f.estado_bolt === 'active', enlazadaCon: f.enlazada_con, enlazadaQuien: f.enlazada_quien,
    } : null,
    avisos,
  };
}

/**
 * EL ALTA DE UN CANDIDATO de la Selección de Barcelona: su contrato de aquí
 * (origen 'seleccion') y, si hay una cuenta de BOLT de Barcelona con su
 * teléfono que no es de nadie, enlazada sola, como hace Madrid al contratar.
 * Todo en una transacción, firmado en el libro por quien lo hace.
 *
 * El candidato aún no es de la plantilla (no sale en `laPersona`): aquí se mira
 * que la ficha sea de Barcelona y que no tenga ya un contrato abierto.
 */
async function contratarCandidato(id, datos, quien) {
  exigeRRHH(quien, 'Dar de alta');
  if (!/^\d+$/.test(String(id || ''))) throw fallo('Ficha no válida');
  const p = (await db.consulta(
    `SELECT c.sede, (SELECT t.sufijo9 FROM conductor_telefono t
                      WHERE t.conductor_id = c.id AND t.vigente_hasta IS NULL
                      ORDER BY t.principal DESC, t.id DESC LIMIT 1) AS s9
       FROM conductor c WHERE c.id = $1`, [Number(id)])).rows[0];
  if (!p || p.sede !== SEDE) throw fallo('Esa ficha no es de Barcelona');
  const abierto = await repo.contratoAbierto(id);
  if (abierto) throw fallo(`Ya tiene un contrato abierto desde el ${dmy(abierto.alta)}`);
  const c = contratoEnLimpio({ ...(datos || {}), baja: null });

  const t = p.s9 ? await repo.porTelefono(p.s9) : {};
  const cuenta = t.driver_uuid ? { driver_uuid: t.driver_uuid, nombre: t.nombre_bolt, telefono: t.telefono_bolt, estado: t.estado_bolt } : null;
  const libre = cuenta && !t.enlazada_con;
  const suya = cuenta && Number(t.enlazada_con) === Number(id);
  const avisos = [];
  if (cuenta && !libre && !suya) {
    avisos.push(`La cuenta de BOLT con su teléfono ya está enlazada a ${t.enlazada_quien}: no se ha tocado.`);
  }
  if (cuenta && (libre || suya) && cuenta.estado !== 'active') {
    avisos.push(`Su cuenta de BOLT está "${cuenta.estado}": hay que reactivarla antes de que empiece.`);
  }
  const contratoId = await enTransaccion(async cli => {
    const kid = await repo.abrirContrato(cli, id, c, { usuarioId: quien.usuarioId, origen: 'seleccion' });
    await repo.cerrarSituaciones(cli, id);
    if (libre) await repo.enlazar(cli, id, cuenta.driver_uuid, { usuarioId: quien.usuarioId, origen: 'seleccion' });
    return kid;
  });
  return { contratoId, cuenta: libre || suya ? cuenta : null, boltEnlazada: !!libre, avisos };
}

// ── LOS DOCUMENTOS DE LA FICHA (02/12/2026) ─────────────────────────────────
// Camilo: «los documentos que encuentres en el fichero que nos compartieron
// súbelos». Los papeles de una ficha de Barcelona van al mismo archivo que los
// de Madrid (Documentos, genérico: el índice en la base y los bytes en el
// almacén), por su puerta. Desde aquí solo se tocan los de la gente de la
// plantilla de Barcelona; subir y retirar es de RR. HH., como lo contractual.
// Retirar no borra el archivo: lo deja como no vigente (papeles laborales).
//
// Para subir muchos de una vez («Subir documentos»), cada fichero dice en su
// nombre de quién es y qué es: «<DNI o NIE> - <tipo>[ - exp dd-mm-aaaa][ - cad
// dd-mm-aaaa][ - lo que sea].<ext>», por ejemplo «X1234567L - carné - exp
// 07-10-2019 - cad 07-10-2029.jpeg». `casarDocumentos` lo lee y dice a qué ficha
// va cada uno, antes de subir nada.

const DOC_MAX_MB = 20;

async function tiposDocumento() { return { tipos: await documentosSvc().tipos('conductor') }; }

async function documentos(id) {
  await laPersona(id);
  const lista = await documentosSvc().listar('conductor', Number(id));
  // Las fechas, en texto: un DATE viaja como Date y en JSON es un instante de
  // UTC (en Madrid, el día anterior). Y dónde está el archivo en Drive no hace
  // falta en la pantalla: se ve por /descargar.
  return { documentos: lista.map(({ externo_id: _e, enlace: _l, ...x }) => ({ ...x,
    fecha_emision: isoDe(x.fecha_emision), fecha_caduca: isoDe(x.fecha_caduca), subido_at: enMadrid(x.subido_at) })) };
}

/** Un documento de una ficha de la plantilla. → { documento } */
async function subirDocumento(datos, quien) {
  exigeRRHH(quien, 'Subir un documento');
  const d = datos || {};
  const id = Number(d.conductorId);
  await laPersona(id);
  const tipos = await documentosSvc().tipos('conductor');
  if (!tipos.some(t => t.codigo === d.tipo)) throw fallo('Ese tipo de documento no existe');
  const base64 = String(d.base64 || '').replace(/^data:[^,]*,/, '');
  if (!base64) throw fallo('No ha llegado el fichero');
  if (base64.length * 0.75 > DOC_MAX_MB * 1024 * 1024) throw fallo(`El fichero pasa de ${DOC_MAX_MB} MB`);
  const fecha = v => (v && ISO.test(String(v)) ? String(v) : null);
  const documento = await documentosSvc().subir('conductor', id, {
    tipo: d.tipo, nombre: String(d.nombre || 'documento').slice(0, 200), mime: d.mime || null, base64,
    fechaEmision: fecha(d.fechaEmision), fechaCaduca: fecha(d.fechaCaduca),
  }, quien);
  return { documento: { id: Number(documento.id), tipo: documento.tipo, nombre: documento.nombre_archivo } };
}

/** El documento de alguien de la plantilla, o 404. */
async function delaPlantilla(docId) {
  const d = await repo.duenoDocumento(docId);
  if (!d || !d.de_la_sede) throw fallo('Ese documento no es de la plantilla de Barcelona', 404);
  return d;
}

async function retirarDocumento(docId, quien) {
  exigeRRHH(quien, 'Retirar un documento');
  await delaPlantilla(docId);
  return { retirado: await documentosSvc().retirar(Number(docId), { borrarArchivo: false, ...quien }) };
}

async function descargarDocumento(docId) {
  await delaPlantilla(docId);
  return documentosSvc().descargar(Number(docId));
}

/**
 * CORREGIR UN DOCUMENTO YA SUBIDO (02/12/2026): qué es y sus fechas. Si pasa a
 * ser de un tipo del que ya tenía otro vigente, aquel pasa al historial (solo
 * hay uno vigente por tipo). Las fechas no se borran: se cambian.
 */
async function corregirDocumento(docId, datos, quien) {
  exigeRRHH(quien, 'Corregir un documento');
  const d = await delaPlantilla(docId);
  const v = datos || {};
  const fecha = (x, que) => {
    if (x === undefined || x === null || String(x).trim() === '') return null;
    if (!ISO.test(String(x))) throw fallo(`La fecha de ${que} no es válida`);
    return String(x);
  };
  const emision = fecha(v.fechaEmision, 'expedición');
  const caduca = fecha(v.fechaCaduca, 'caducidad');
  const e = emision || d.fecha_emision, c = caduca || d.fecha_caduca;
  if (e && c && c < e) throw fallo('La caducidad no puede ser anterior a la expedición');
  const tipo = v.tipo ? String(v.tipo) : null;
  let sustituido = null;
  if (tipo && tipo !== d.tipo) {
    const tipos = await documentosSvc().tipos('conductor');
    if (!tipos.some(t => t.codigo === tipo)) throw fallo('Ese tipo de documento no existe');
    ({ sustituido } = await documentosSvc().cambiarTipo(Number(docId), tipo, quien));
  }
  if (emision || caduca) await documentosSvc().actualizar(Number(docId), { fechaEmision: emision, fechaCaduca: caduca }, quien);
  return { documento: Number(docId), sustituido };
}

// ── LA FOTO (02/12/2026) ────────────────────────────────────────────────────
// La de Madrid (Documentos.subirFoto): un documento más, de tipo `foto`. Es dato
// personal: la cambia RR. HH., y la de una ficha de Madrid, en Madrid.

async function foto(id) {
  await laPersona(id);
  return documentosSvc().foto(Number(id));
}

async function subirFoto(id, datos, quien) {
  exigeRRHH(quien, 'La foto');
  const p = await laPersona(id);
  if (p.sede !== SEDE) throw fallo('Es una ficha de Madrid: su foto se cambia en la Plantilla de Madrid');
  try { return await documentosSvc().subirFoto(Number(id), datos || {}, quien); } catch (e) { throw fallo(e.message); }
}

// ── LA FICHA DE ALTA EN PDF (02/12/2026) ────────────────────────────────────
// La de Selección (`fichaPDFDeConductor`), que ya sabe hacer la de Barcelona:
// sin centro, con la localidad de la persona y 1.500 € con 40 h (db/320). Se
// guarda en sus documentos. Como en Madrid, la fecha de alta se elige al
// generarla: en plantilla propia, si cambia, cambia también en su contrato (y
// queda confirmada); en la ETT es la de su paso a propia y solo va en la ficha.
// Lo que le falta se mira ANTES de tocar el contrato: si no se puede generar,
// no se cambia nada.

async function fichaDeAlta(id, { fechaInicio } = {}, quien) {
  exigeRRHH(quien, 'La ficha de alta');
  const p = await laPersona(id);
  if (p.sede !== SEDE) throw fallo('Es una ficha de Madrid: su ficha de alta se genera en la Plantilla de Madrid');
  const dia = fechaInicio ? String(fechaInicio).slice(0, 10) : null;
  if (dia && !ISO.test(dia)) throw fallo('La fecha de alta no es válida');
  const faltan = (await seleccion().faltaParaFichaDeConductor(Number(id)))
    .filter(x => !(dia && x === 'Fecha de inicio'));
  if (faltan.length) throw fallo(`La ficha no está completa: falta ${faltan.join(', ')}`, 400, { faltan });

  let soloFicha = null, altaCambiada = null;
  if (dia) {
    const abierto = await repo.contratoAbierto(id);
    if (abierto && abierto.tipo === 'propia') {
      if (abierto.alta !== dia) {
        await corregirContrato(abierto.id, { alta: dia }, quien);
        altaCambiada = { antes: abierto.alta, ahora: dia };
      }
    } else soloFicha = dia;
  }
  let r;
  try { r = await seleccion().fichaPDFDeConductor(Number(id), { guardar: true, fechaInicio: soloFicha }, quien); }
  catch (e) { throw fallo(e.message, 400, e.faltan ? { faltan: e.faltan } : {}); }
  return { docId: r.docId, nombre: r.nombre, adjuntos: r.adjuntos, altaCambiada };
}

// ── DE LA ETT A PLANTILLA PROPIA (02/12/2026) ──────────────────────────────
// Como en Madrid (`repo/alta.convertirAPropia`): no es una baja seguida de un
// alta. El contrato de la ETT acaba la VÍSPERA («Fin de contrato · Pasa a
// plantilla propia») y el propio empieza ese día, en la misma transacción. Y
// aquí sí se exige el expediente entero (`faltaPara(…, 'propia')`, la regla de
// Madrid): la relación laboral pasa a ser nuestra, y con ella sus papeles.

async function aPropia(id, { desde, jornadaHoras } = {}, quien) {
  exigeRRHH(quien, 'Pasar a plantilla propia');
  await laPersona(id);
  const abierto = await repo.contratoAbierto(id);
  if (!abierto) throw fallo('No tiene ningún contrato abierto en Barcelona');
  if (abierto.tipo !== 'ett') throw fallo('Su contrato abierto ya es de plantilla propia');
  if (abierto.baja) throw fallo(`Tiene la baja programada el ${dmy(abierto.baja)}: cancélala antes de pasarle a propia`);
  const dia = ISO.test(String(desde || '')) ? String(desde) : hoy();
  if (dia <= abierto.alta) throw fallo(`El paso a plantilla propia tiene que ser después del alta en la ETT (${dmy(abierto.alta)})`);
  const faltan = await seleccion().faltaPara(Number(id), 'propia');
  if (faltan.length) throw fallo(`Antes de pasarle a plantilla propia falta: ${faltan.join(', ')}`, 400, { faltan });
  const k = await repo.contrato(abierto.id);
  const horas = jornadaHoras !== undefined && jornadaHoras !== null && String(jornadaHoras).trim() !== '' ? jornadaHoras : k.jornada_horas;
  const c = contratoEnLimpio({ tipo: 'propia', alta: dia, jornadaHoras: horas });
  const vispera = new Date(Date.parse(`${dia}T12:00:00Z`) - 86400000).toISOString().slice(0, 10);
  const contratoId = await enTransaccion(async cli => {
    await repo.cerrarContrato(cli, abierto.id, { fecha: vispera, causa: 'fin_contrato', motivo: 'Pasa a plantilla propia' }, { usuarioId: quien.usuarioId });
    return repo.abrirContrato(cli, id, c, { usuarioId: quien.usuarioId });
  });
  return { contratoId, desde: dia, ettHasta: vispera };
}

// ── LO QUE SE LE HA CAMBIADO (02/12/2026) ──────────────────────────────────
// El libro de auditoría de su ficha, sus teléfonos, sus papeles, sus contratos
// de Barcelona y sus cuentas de BOLT, contado para leerlo: quién, cuándo, qué y
// de qué a qué. Solo los campos que tienen nombre: lo técnico no se enseña.

const CAMPOS_CONTRATO = {
  tipo: 'Contrato', ett_nombre: 'ETT', alta: 'Alta', baja: 'Baja', causa_baja: 'Causa de la baja',
  motivo_baja: 'Motivo', jornada_horas: 'Jornada (h/semana)', fechas_de_bolt: 'Fechas por confirmar',
};
const CAMPOS_SITUACION = { estado: 'Situación', desde: 'Desde', hasta: 'Hasta' };
const CAMPOS_DOCUMENTO = { tipo: 'Qué es', fecha_emision: 'Expedición', fecha_caduca: 'Caducidad', notas: 'Notas', vigente: 'Vigente' };

async function historial(id) {
  await laPersona(id);
  const [{ libro, iban }, tipos, cat] = await Promise.all([repo.historial(id), documentosSvc().tipos('conductor').catch(() => []),
    plantillaMadrid().catalogos()]);
  const etqSit = new Map(cat.situaciones.map(x => [x.codigo, x.etiqueta]));
  const etqDoc = new Map(tipos.map(t => [t.codigo, t.etiqueta]));
  const etqConductor = { ...Object.fromEntries(Object.entries(con.CAMPOS).map(([k, d]) => [k, d.etiqueta])),
    nombre_bolt: 'Nombre en BOLT', observaciones: 'Observaciones' };
  const valor = (campo, x) => {
    if (x === null || x === undefined || x === '') return '';
    if (typeof x === 'boolean') return x ? 'sí' : 'no';
    if (campo === 'tipo' && (x === 'propia' || x === 'ett')) return x === 'ett' ? 'ETT' : 'Plantilla propia';
    if (campo === 'causa_baja') return CAUSAS[x] || String(x);
    return String(x);
  };
  const cambiosDe = (cambios, etiquetas, conv = valor) => Object.entries(cambios || {})
    .filter(([campo]) => etiquetas[campo])
    .map(([campo, [antes, despues]]) => ({ campo: etiquetas[campo], antes: conv(campo, antes), despues: conv(campo, despues) }));

  const filas = [];
  for (const a of libro) {
    const fila = a.despues || a.antes || {};
    const alta = !a.antes, borrado = !a.despues;
    let que = null, cambios = [];
    if (a.tabla === 'conductor') {
      if (alta) que = 'Ficha creada';
      else { que = 'Datos personales'; cambios = cambiosDe(a.cambios, etqConductor); if (!cambios.length) continue; }
    } else if (a.tabla === 'conductor_telefono') {
      if (alta) que = `Teléfono nuevo: ${fila.e164 || ''}`;
      else if (a.cambios && a.cambios.vigente_hasta && a.cambios.vigente_hasta[1]) que = `Deja de ser su teléfono: ${fila.e164 || ''}`;
      else continue;
    } else if (a.tabla === 'documento') {
      const etq = etqDoc.get(fila.tipo) || fila.tipo;
      if (alta) que = `Documento subido: ${etq}`;
      else if (borrado) que = `Documento borrado: ${etq}`;
      else {
        const sale = a.cambios && a.cambios.vigente && a.cambios.vigente[0] === true && a.cambios.vigente[1] === false;
        que = sale ? `Documento retirado o sustituido: ${etq}` : `Documento corregido: ${etq}`;
        cambios = cambiosDe(a.cambios, CAMPOS_DOCUMENTO, (campo, x) => (campo === 'tipo' ? (etqDoc.get(x) || x || '') : valor(campo, x)))
          .filter(c => c.campo !== 'Vigente');
        if (!sale && !cambios.length) continue;
      }
    } else if (a.tabla === 'sede_contrato') {
      const nombre = `${fila.tipo === 'ett' ? `ETT ${fila.ett_nombre || ''}`.trim() : 'plantilla propia'} del ${dmy(fila.alta)}`;
      if (alta) que = `Contrato abierto: ${nombre}`;
      else if (borrado) que = `Contrato borrado: ${nombre}`;
      else { que = `Contrato ${nombre}`; cambios = cambiosDe(a.cambios, CAMPOS_CONTRATO); if (!cambios.length) continue; }
    } else if (a.tabla === 'sede_conductor_bolt') {
      const cuenta = a.bolt_nombre || a.registro;
      que = borrado ? `Cuenta de BOLT soltada: ${cuenta}` : `Cuenta de BOLT enlazada: ${cuenta}`;
    } else if (a.tabla === 'conductor_estado_hist') {
      // Sin el motivo: el de una baja médica es texto libre y puede llevar un diagnóstico.
      const nombre = `${etqSit.get(fila.estado) || fila.estado} del ${dmy(fila.desde)}${fila.hasta ? ` al ${dmy(fila.hasta)}` : ''}`;
      if (alta) que = `Situación puesta: ${nombre}`;
      else if (borrado) que = `Situación borrada: ${nombre}`;
      else {
        que = `Situación corregida: ${nombre}`;
        cambios = cambiosDe(a.cambios, CAMPOS_SITUACION, (campo, x) => (campo === 'estado' ? (etqSit.get(x) || x || '') : valor(campo, x)));
        if (!cambios.length) continue;
      }
    } else continue;
    filas.push({ en: a.en, quien: a.quien || 'el sistema', que, cambios, motivo: a.motivo || null });
  }
  for (const x of iban) {
    filas.push({ en: x.en, quien: x.quien || 'el sistema', que: 'Datos personales',
      cambios: [{ campo: 'IBAN', antes: x.valor_antes || '', despues: x.valor_ahora || '' }], motivo: null });
  }
  filas.sort((a, b) => String(b.en).localeCompare(String(a.en)));
  return { cambios: filas };
}

// Qué tipo dice el nombre de un fichero. El orden importa: «dni reverso» antes
// que «dni», «carné reverso» antes que «carné». «Permiso de residencia» es el
// NIE, no el carné.
const TIPOS_POR_NOMBRE = [
  [/\b(dni|nie)\s*(-\s*)?(reverso|detras|atras|trasera)\b/, 'dni_reverso'],
  [/\b(carne|carnet|permiso)\s*(de\s*conducir\s*)?(-\s*)?(reverso|detras|atras|trasera)\b/, 'permiso_reverso'],
  [/\b(carne|carnet|permiso\s*de\s*conducir|permiso\b(?!\s*de\s*residencia))/, 'permiso'],
  [/\b(dni|nie|residencia)\b/, 'dni'],
  [/\b(cuenta|banco|iban|titularidad)\b/, 'cuenta'],
  [/\b(vida\s*laboral|seguridad\s*social|nss|naf)\b/, 'vida_laboral'],
  [/\b(delitos|penales)\b/, 'penales'],
  [/\b(ficha)\b/, 'ficha_alta'],
  [/\b(foto|selfie)\b/, 'foto'],
  [/\b(vtc)\b/, 'vtc'],
  [/\b(contrato)\b/, 'contrato'],
  [/\b(otro|otros)\b/, 'otro_conductor'],
];
const DNI_EN_NOMBRE = /(?:^|[^A-Z0-9])([XYZ]\d{7}[A-Z]|\d{8}[A-Z])(?![A-Z0-9])/i;
// `plano` cambia guiones, puntos y barras por espacios: la fecha llega como «exp 07 10 2019».
const FECHA_EN_NOMBRE = etiqueta => new RegExp(`\\b${etiqueta}\\s+(\\d{1,2})\\s+(\\d{1,2})\\s+(\\d{4})\\b`);

/** Lo que dice el nombre de un fichero (puro): { dni, tipo, fechaEmision, fechaCaduca }. */
function leerNombreDocumento(nombre) {
  const base = String(nombre || '').replace(/\.[a-z0-9]{1,5}$/i, '');
  const m = DNI_EN_NOMBRE.exec(base);
  const sinDni = base.replace(m ? m[1] : '', ' ');
  const resto = plano(sinDni);
  // El tipo es el del primer trozo que diga uno («X - dni - … - permiso de
  // residencia» es un dni): lo de detrás es una nota.
  const tipoDe = t => (TIPOS_POR_NOMBRE.find(([re]) => re.test(t)) || [null, null])[1];
  const tipo = sinDni.split(/\s+-\s+/).map(plano).filter(Boolean).map(tipoDe).find(Boolean) || null;
  const fecha = etq => {
    const f = FECHA_EN_NOMBRE(etq).exec(resto);
    if (!f) return null;
    const iso = `${f[3]}-${f[2].padStart(2, '0')}-${f[1].padStart(2, '0')}`;
    const d = new Date(`${iso}T12:00:00Z`);
    return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? null : iso;
  };
  return { dni: m ? m[1].toUpperCase() : null, tipo, fechaEmision: fecha('exp'), fechaCaduca: fecha('cad') };
}

/**
 * ANTES DE SUBIR MUCHOS: de quién es cada fichero y qué es, por su nombre. No
 * sube nada. → { filas: [{ fichero, conductorId, persona, tipo, tipoEtiqueta,
 * fechaEmision, fechaCaduca, error, aviso }] }
 */
async function casarDocumentos({ ficheros } = {}, quien) {
  exigeRRHH(quien, 'Subir documentos');
  const nombres = (Array.isArray(ficheros) ? ficheros : []).map(f => String((f && f.nombre) || f || '')).filter(Boolean);
  if (!nombres.length) throw fallo('No has elegido ningún fichero');
  if (nombres.length > 200) throw fallo('Como mucho 200 ficheros de una vez');
  const tipos = new Map((await documentosSvc().tipos('conductor')).map(t => [t.codigo, t.etiqueta]));
  const porDni = new Map();
  const filas = [];
  for (const fichero of nombres) {
    const l = leerNombreDocumento(fichero);
    const fila = { fichero, conductorId: null, persona: null, tipo: l.tipo, tipoEtiqueta: tipos.get(l.tipo) || null,
      fechaEmision: l.fechaEmision, fechaCaduca: l.fechaCaduca, error: null, aviso: null };
    if (!l.dni) fila.error = 'El nombre no lleva el DNI o NIE de su dueño';
    else if (!l.tipo || !tipos.has(l.tipo)) fila.error = 'El nombre no dice qué documento es (dni, dni reverso, carné, carné reverso, cuenta, vida laboral, delitos, ficha, foto, otro…)';
    else {
      if (!porDni.has(l.dni)) porDni.set(l.dni, await repo.fichasPorDni(l.dni));
      const fichas = porDni.get(l.dni);
      if (!fichas.length) fila.error = `Nadie en la plantilla de Barcelona tiene el documento ${l.dni}`;
      else if (fichas.length > 1) fila.error = `El documento ${l.dni} está en ${fichas.length} fichas: súbelo desde la suya`;
      else { fila.conductorId = Number(fichas[0].id); fila.persona = fichas[0].nombre; }
    }
    filas.push(fila);
  }
  // Dos del mismo tipo para la misma persona: solo el último queda vigente.
  const vistos = new Map();
  for (const f of filas.filter(x => !x.error)) {
    const k = `${f.conductorId}|${f.tipo}`;
    if (vistos.has(k)) f.aviso = `Ya va otro «${f.tipoEtiqueta}» suyo (${vistos.get(k)}): quedará vigente este y el otro, en el historial`;
    vistos.set(k, f.fichero);
  }
  return { filas };
}

async function enlazarCuenta(id, driverUuid, quien) {
  exigeRRHH(quien, 'Enlazar una cuenta de BOLT');
  await laPersona(id);
  const cuenta = await repo.cuentaDeLaSede(driverUuid);
  if (!cuenta) throw fallo('Esa cuenta de BOLT no es de Barcelona');
  if (cuenta.conductor_id) throw fallo(Number(cuenta.conductor_id) === Number(id) ? 'Esa cuenta ya es suya' : 'Esa cuenta de BOLT ya es de otra ficha');
  await enTransaccion(cli => repo.enlazar(cli, id, cuenta.driver_uuid, { usuarioId: quien.usuarioId }));
  return { driverUuid: cuenta.driver_uuid };
}

async function soltarCuenta(id, driverUuid, quien) {
  exigeRRHH(quien, 'Soltar una cuenta de BOLT');
  await laPersona(id);
  const n = await enTransaccion(cli => repo.soltar(cli, id, driverUuid));
  if (!n) throw fallo('Esa cuenta no es suya');
  return { soltada: true };
}

const dmy = iso => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');

// ============================================================
// EL EXCEL DE ALTAS DE RR. HH.
// ============================================================
// RR. HH. lleva las altas de Barcelona en un Excel («Nombre y apellidos»,
// «Empresa», «Fecha de alta», «DNI NIE», «Fecha nacimiento», «Dirección
// completa», «Código postal», «Correo electrónico», «Teléfono», «Iban
// bancario», «NºSS», «Nacionalidad»). Se sube tal cual; admite además las
// columnas de la plantilla que se descarga aquí (tipo, ETT, baja y su causa,
// jornada, cuenta de BOLT…).
//
// PRIMERO SE ENSEÑA, LUEGO SE PONE: la previa dice, fila a fila, a quién casa
// (por la cuenta de BOLT, el teléfono, el DNI o, si no, el nombre), qué cambia y
// qué no cuadra. Una fila con un error no se toca entera; un aviso no la para.
// Lo que no se puede casar con nadie es una persona NUEVA (ficha y contrato).
//
// Lo vacío no borra nada: solo se escribe lo que trae el fichero.

const plano = t => String(t == null ? '' : t).normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[º°ª.\/_()-]/g, ' ').replace(/\s+/g, ' ').trim();

// Las cabeceras que se entienden (ya en `plano`). La primera de cada lista es
// la de la plantilla que se descarga.
const CABECERAS = {
  nombre_completo: ['nombre y apellidos', 'apellidos y nombre', 'nombre completo', 'trabajador'],
  nombre: ['nombre'],
  apellidos: ['apellidos'],
  bolt: ['cuenta de bolt', 'cuenta bolt', 'nombre en bolt', 'bolt', 'driver uuid', 'uuid'],
  empresa: ['empresa'],
  tipo: ['tipo de contrato', 'tipo'],
  ett: ['ett', 'nombre de la ett'],
  alta: ['fecha de alta', 'alta', 'fecha alta'],
  baja: ['fecha de baja', 'baja', 'fecha baja', 'ultimo dia'],
  causa: ['causa de baja', 'causa', 'causa baja'],
  motivo: ['motivo de baja', 'motivo baja'],
  jornada: ['jornada horas semana', 'jornada', 'jornada horas', 'horas semanales', 'horas'],
  dni: ['dni nie', 'dni', 'nie', 'nif', 'dni o nie', 'documento', 'numero de documento'],
  dni_tipo: ['tipo de documento', 'tipo documento'],
  fecha_nacimiento: ['fecha nacimiento', 'fecha de nacimiento', 'nacimiento'],
  sexo: ['sexo'],
  estado_civil: ['estado civil'],
  nacionalidad: ['nacionalidad'],
  pais_nacimiento: ['pais de nacimiento'],
  naf: ['n ss', 'nss', 'naf', 'numero de la seguridad social', 'n seguridad social', 'numero seguridad social', 'seguridad social', 'num ss', 'numero ss'],
  direccion: ['direccion completa', 'direccion', 'domicilio'],
  via_tipo: ['tipo de via'],
  via_nombre: ['nombre de la via', 'calle', 'via'],
  via_numero: ['numero de la via', 'numero via', 'portal'],
  escalera: ['escalera'],
  piso: ['piso'],
  puerta: ['puerta'],
  codigo_postal: ['codigo postal', 'cp', 'c p'],
  localidad: ['localidad', 'municipio', 'poblacion', 'ciudad'],
  provincia: ['provincia'],
  pais: ['pais'],
  email: ['correo electronico', 'correo', 'email', 'e mail'],
  telefono: ['telefono', 'movil', 'telefono movil'],
  tel_emergencia: ['telefono de emergencia', 'contacto de emergencia'],
  iban: ['iban bancario', 'iban', 'cuenta bancaria', 'numero de cuenta'],
  observaciones: ['observaciones', 'notas'],
};
const DE_CABECERA = new Map();
for (const [campo, lista] of Object.entries(CABECERAS)) for (const h of lista) if (!DE_CABECERA.has(h)) DE_CABECERA.set(h, campo);
const IDENTIFICAN = ['nombre_completo', 'nombre', 'telefono', 'dni', 'bolt'];

// Los datos personales que se pasan a la ficha tal cual (ya en limpio).
const PERSONALES = ['nombre', 'apellidos', 'dni_tipo', 'fecha_nacimiento', 'sexo', 'estado_civil', 'nacionalidad', 'pais_nacimiento',
  'naf_provincia', 'naf_numero', 'naf_control', 'via_tipo', 'via_nombre', 'via_numero', 'escalera', 'piso', 'puerta',
  'codigo_postal', 'localidad', 'provincia', 'pais', 'email', 'tel_emergencia', 'observaciones'];

/** El valor crudo de una celda de ExcelJS: texto, número o fecha. */
function crudo(c) {
  let v = c && c.value;
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if (v.result !== undefined) v = v.result;
    else if (v.richText) v = v.richText.map(t => t.text).join('');
    else if (v.text !== undefined) v = typeof v.text === 'object' && v.text.richText ? v.text.richText.map(t => t.text).join('') : v.text;
    else v = null;
  }
  return v;
}
const texto = v => (v == null ? '' : v instanceof Date ? fechaDe(v) || '' : String(v)).trim();

/** Una fecha de lo que venga: Date de Excel, número de serie, «dd/mm/aaaa» o «aaaa-mm-dd». null si no se entiende. */
function fechaDe(v) {
  if (v == null || v === '') return null;
  const de = (a, m, d) => {
    const f = new Date(Date.UTC(a, m - 1, d));
    if (f.getUTCFullYear() !== a || f.getUTCMonth() !== m - 1 || f.getUTCDate() !== d || a < 1900 || a > 2100) return null;
    return `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  };
  if (v instanceof Date) {
    if (isNaN(v)) return null;
    // ExcelJS da la fecha a medianoche UTC; si viene con la hora de aquí
    // (00:00 o 02:00 de Madrid), se redondea al día más cercano.
    const r = new Date(Math.round(v.getTime() / 86400000) * 86400000);
    return de(r.getUTCFullYear(), r.getUTCMonth() + 1, r.getUTCDate());
  }
  if (typeof v === 'number' || /^\d{5}(\.\d+)?$/.test(String(v).trim())) {
    const n = Math.floor(Number(v));
    if (n < 2 || n > 80000) return null;
    const r = new Date(Date.UTC(1899, 11, 30) + n * 86400000);
    return de(r.getUTCFullYear(), r.getUTCMonth() + 1, r.getUTCDate());
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return de(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (m) {
    let a = +m[3];
    if (a < 100) a += a > 50 ? 1900 : 2000;
    return de(a, +m[2], +m[1]);
  }
  return null;
}

/** «611 22 33 44», 611223344 o «0034…» → «+34611223344». null si no tiene 9 cifras. */
function telefonoDe(v) {
  let s = texto(v).replace(/[^\d+]/g, '');
  if (s.startsWith('00')) s = '+' + s.slice(2);
  const d = s.replace(/\D/g, '');
  if (d.length < 9) return null;
  if (s.startsWith('+')) return '+' + d;
  if (d.length === 9) return '+34' + d;
  if (d.length === 11 && d.startsWith('34')) return '+' + d;
  return '+' + d;
}

const dniDe = v => texto(v).replace(/[\s.-]/g, '').toUpperCase();
const tipoDocumento = dni => (/^[XYZ]\d{7}[A-Z]$/.test(dni) ? 'NIE' : /^\d{8}[A-Z]$/.test(dni) ? 'DNI' : null);

/** El IBAN, comprobado con su dígito de control. null si no vale. */
function ibanDe(v) {
  const s = texto(v).replace(/[\s.-]+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s)) return null;
  if (s.startsWith('ES') && s.length !== 24) return null;
  const reordenado = (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, ch => String(ch.charCodeAt(0) - 55));
  let resto = 0;
  for (const ch of reordenado) resto = (resto * 10 + Number(ch)) % 97;
  return resto === 1 ? s : null;
}

function sexoDe(v) {
  const s = plano(texto(v));
  if (!s) return { valor: null };
  if (['h', 'hombre', 'masculino', 'varon', 'male'].includes(s)) return { valor: 'Hombre' };
  if (['mujer', 'femenino', 'f', 'female'].includes(s)) return { valor: 'Mujer' };
  if (s === 'otro') return { valor: 'Otro' };
  return { aviso: `Sexo «${texto(v)}»: no se entiende (Hombre, Mujer u Otro); no se pone` };
}

function causaDe(v) {
  const s = plano(texto(v)).replace(/ /g, '_');
  if (!s) return null;
  if (CAUSAS[s]) return s;
  const p = plano(texto(v));
  if (/no se incorpora|no incorpora|no entro|no empezo/.test(p)) return 'no_incorpora';
  if (/voluntari/.test(p)) return 'voluntaria';
  if (/prueba/.test(p)) return 'prueba';
  if (/disciplinari/.test(p)) return 'despido_disciplinario';
  if (/objetiv/.test(p)) return 'despido_objetivo';
  if (/fin de contrato|fin contrato/.test(p)) return 'fin_contrato';
  if (p === 'otra' || p === 'otro') return 'otra';
  return undefined;   // no se entiende
}

const fichaTexto = p => `${p.nombre} (ficha ${p.id}${p.sede && p.sede !== SEDE ? ', de Madrid' : ''})`;
const fichero = base64 => {
  const buf = Buffer.from(String(base64 || ''), 'base64');
  if (!buf.length) throw fallo('Falta el fichero');
  return buf;
};

/** Lee TODAS las hojas con una cabecera que se entienda. → { hojas, filas: [{ donde, v: {campo: crudo} }] } */
async function leerExcel(buffer) {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buffer); } catch (e) { throw fallo('No se puede abrir: tiene que ser un Excel (.xlsx)'); }
  const hojas = [];
  const filas = [];
  const vistas = [];
  for (const ws of wb.worksheets) {
    for (let n = 1; n <= Math.min(10, ws.rowCount); n++) {
      const cols = {};
      const row = ws.getRow(n);
      row.eachCell({ includeEmpty: false }, (c, k) => {
        const crudoH = texto(crudo(c));
        const campo = DE_CABECERA.get(plano(crudoH));
        if (n <= 2 && crudoH) vistas.push(`«${crudoH}»`);
        if (campo && !cols[campo]) cols[campo] = k;
      });
      if (Object.keys(cols).length >= 3 && IDENTIFICAN.some(k => cols[k])) {
        hojas.push({ hoja: ws.name, cabecera: n, columnas: Object.keys(cols) });
        for (let i = n + 1; i <= ws.rowCount; i++) {
          const r = ws.getRow(i);
          const v = {};
          for (const [campo, k] of Object.entries(cols)) v[campo] = crudo(r.getCell(k));
          if (!IDENTIFICAN.some(k => texto(v[k]))) continue;
          filas.push({ donde: `${ws.name} · fila ${i}`, v });
        }
        break;
      }
    }
  }
  if (!hojas.length) {
    throw fallo('No encuentro la cabecera: hace falta una fila con al menos tres columnas que se entiendan, una de ellas el nombre, el teléfono, el DNI o la cuenta de BOLT.'
      + (vistas.length ? ` He visto: ${[...new Set(vistas)].slice(0, 12).join(', ')}.` : ' El Excel parece vacío.'));
  }
  return { hojas, filas };
}

/** Las palabras de un nombre, sin tildes ni mayúsculas, para casar. */
const palabras = t => new Set(plano(t).replace(/,/g, ' ').split(' ').filter(x => x.length > 1));
function casanNombres(a, b) {
  if (!a.size || !b.size) return false;
  let comunes = 0;
  for (const x of a) if (b.has(x)) comunes++;
  const menor = Math.min(a.size, b.size);
  return comunes === menor && comunes >= 2;
}

/**
 * Lo que dice cada fila, en limpio: los datos personales, el contrato y cómo
 * identificarla. Los valores que no se entienden van a `avisos` (no se ponen)
 * o a `errores` (la fila no se toca).
 */
function limpiarFila(v) {
  const out = { personales: {}, avisos: [], errores: [] };
  const t = k => texto(v[k]);

  // Quién es
  out.nombreFichero = t('nombre') ? `${t('nombre')} ${t('apellidos')}`.trim() : t('nombre_completo');
  if (t('nombre')) out.personales.nombre = t('nombre');
  if (t('apellidos')) out.personales.apellidos = t('apellidos');
  out.dni = t('dni') ? dniDe(v.dni) : null;
  if (out.dni && !tipoDocumento(out.dni) && !t('dni_tipo')) out.avisos.push(`El documento «${out.dni}» no tiene la forma de un DNI ni de un NIE: revísalo`);
  if (t('dni_tipo')) {
    const op = ['DNI', 'NIE', 'Pasaporte', 'Pasaporte/NIE'].find(o => plano(o) === plano(t('dni_tipo')));
    if (op) out.personales.dni_tipo = op; else out.avisos.push(`Tipo de documento «${t('dni_tipo')}»: no se entiende; no se pone`);
  } else if (out.dni && tipoDocumento(out.dni)) out.personales.dni_tipo = tipoDocumento(out.dni);
  out.telefono = null;
  if (t('telefono')) {
    out.telefono = telefonoDe(v.telefono);
    if (!out.telefono) out.avisos.push(`Teléfono «${t('telefono')}»: no tiene 9 cifras; no se usa`);
  }
  out.bolt = t('bolt') || null;

  // Datos personales
  if (t('fecha_nacimiento')) {
    const f = fechaDe(v.fecha_nacimiento);
    if (f) out.personales.fecha_nacimiento = f; else out.avisos.push(`Fecha de nacimiento «${t('fecha_nacimiento')}»: no se entiende; no se pone`);
  }
  if (t('sexo')) {
    const s = sexoDe(v.sexo);
    if (s.valor) out.personales.sexo = s.valor; else out.avisos.push(s.aviso);
  }
  for (const k of ['estado_civil', 'nacionalidad', 'pais_nacimiento', 'via_tipo', 'via_nombre', 'via_numero', 'escalera', 'piso', 'puerta',
    'localidad', 'provincia', 'pais', 'tel_emergencia', 'observaciones']) {
    if (t(k)) out.personales[k] = t(k);
  }
  // La dirección de una pieza va al nombre de la vía, como en Selección:
  // partirla a ojo inventaría portales y pisos.
  if (t('direccion') && !t('via_nombre')) out.personales.via_nombre = t('direccion');
  if (t('email')) {
    const e = t('email').replace(/^mailto:/i, '');
    if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) out.personales.email = e.toLowerCase();
    else out.avisos.push(`Correo «${e}»: no parece un correo; no se pone`);
  }
  if (t('codigo_postal')) {
    const cp = t('codigo_postal').replace(/\D/g, '');
    // Un 08014 que Excel guardó como número pierde el cero de delante.
    if (cp.length === 4 || cp.length === 5) out.personales.codigo_postal = cp.padStart(5, '0');
    else out.avisos.push(`Código postal «${t('codigo_postal')}»: no tiene 5 cifras; no se pone`);
  }
  if (t('naf')) {
    let n = t('naf').replace(/\D/g, '');
    if (n.length === 11) n = '0' + n;   // el 08 de Barcelona, sin su cero
    if (n.length === 12) {
      out.personales.naf_provincia = n.slice(0, 2);
      out.personales.naf_numero = n.slice(2, 10);
      out.personales.naf_control = n.slice(10);
    } else out.avisos.push(`Nº de la Seguridad Social «${t('naf')}»: no tiene 12 cifras; no se pone`);
  }
  out.iban = null;
  if (t('iban')) {
    out.iban = ibanDe(v.iban);
    const crudoIban = t('iban').replace(/[\s.-]+/g, '');
    if (!out.iban) out.avisos.push(`IBAN «${crudoIban.slice(0, 4)}… ${crudoIban.slice(-4)}» (${crudoIban.length} caracteres): no es válido; no se pone`);
  }

  // El contrato
  const c = {};
  if (t('ett')) { c.tipo = 'ett'; c.ettNombre = /gi\s*group/i.test(t('ett')) ? ETT_DE_SIEMPRE : t('ett'); }
  if (t('tipo')) {
    const p = plano(t('tipo'));
    if (/ett|gi ?group/.test(p)) { c.tipo = 'ett'; c.ettNombre = c.ettNombre || ETT_DE_SIEMPRE; }
    else if (/propia|plantilla|empresa/.test(p)) c.tipo = 'propia';
    else out.errores.push(`Tipo de contrato «${t('tipo')}»: tiene que ser Propia o ETT`);
  }
  if (t('empresa') && !c.tipo) {
    if (/gi ?group|ett/.test(plano(t('empresa')))) { c.tipo = 'ett'; c.ettNombre = ETT_DE_SIEMPRE; } else c.tipo = 'propia';
  }
  if (t('alta')) {
    c.alta = fechaDe(v.alta);
    if (!c.alta) out.errores.push(`Fecha de alta «${t('alta')}»: no se entiende`);
  }
  if (t('baja')) {
    c.baja = fechaDe(v.baja);
    if (!c.baja) out.errores.push(`Fecha de baja «${t('baja')}»: no se entiende`);
  }
  if (t('causa')) {
    c.causa = causaDe(v.causa);
    if (c.causa === undefined) out.errores.push(`Causa de baja «${t('causa')}»: no es ninguna de las de siempre (${Object.values(CAUSAS).join(', ')})`);
  }
  if (t('motivo')) c.motivo = t('motivo');
  if (t('jornada')) {
    const j = Number(t('jornada').replace(',', '.').replace(/[^\d.]/g, ''));
    if (Number.isFinite(j) && j > 0 && j <= 40) c.jornadaHoras = j;
    else out.errores.push(`Jornada «${t('jornada')}»: son las horas a la semana, de 1 a 40`);
  }
  out.contrato = c;
  return out;
}

/**
 * EL CRUCE: cada fila, contra las fichas de la sede, sus cuentas de BOLT y
 * (para no duplicar a nadie) los DNI y teléfonos de todas las fichas.
 * → [{ donde, nombre, accion: 'nueva'|'cambia'|'igual'|'error', ficha, como, cambios, avisos, error, plan }]
 */
async function cruzar(filas) {
  const [{ gente, cuentas }, todos, maxs] = await Promise.all([repo.paraCasar(), repo.todosLosChoques(), largos.de('conductor')]);
  const porId = new Map(gente.map(g => [Number(g.id), g]));
  const ids = [...porId.keys()];
  const completas = new Map((await repo.fichas(ids)).map(f => [Number(f.id), f]));
  const porTel = new Map(); const porDni = new Map();
  for (const g of todos.tels) if (g.tel9) porTel.set(g.tel9, g);
  for (const g of todos.dnis) if (g.dni) porDni.set(g.dni, g);
  const cuentaPorUuid = new Map(cuentas.map(c => [c.driver_uuid, c]));
  const cuentasPorTel = new Map();
  for (const c of cuentas) if (c.tel9) (cuentasPorTel.get(c.tel9) || cuentasPorTel.set(c.tel9, []).get(c.tel9)).push(c);
  const nombresGente = gente.map(g => ({ id: Number(g.id), claves: [g.nombre_bolt, g.nombre_legal, `${g.nombre_pila || ''} ${g.apellidos || ''}`].filter(Boolean).map(palabras) }));
  const nombresCuentas = cuentas.map(c => ({ c, claves: [palabras(c.nombre)] }));
  const yaVista = new Map();
  const h = hoy();
  const etiqueta = k => (con.CAMPOS[k] && con.CAMPOS[k].etiqueta) || k;

  const out = [];
  for (const f of filas) {
    const l = limpiarFila(f.v);
    const r = { donde: f.donde, nombre: l.nombreFichero || l.dni || l.telefono || '', cambios: [], avisos: [...l.avisos], errores: [...l.errores], plan: {} };
    out.push(r);

    // ¿Quién es? Por la cuenta de BOLT, el teléfono, el DNI y, si nada, el nombre.
    const pistas = [];
    let cuenta = null;
    if (l.bolt) {
      cuenta = cuentaPorUuid.get(l.bolt) || null;
      if (!cuenta) {
        const casan = nombresCuentas.filter(x => x.claves.some(k => casanNombres(k, palabras(l.bolt))));
        if (casan.length === 1) cuenta = casan[0].c;
        else r.avisos.push(casan.length ? `Cuenta de BOLT «${l.bolt}»: casa con ${casan.length} cuentas; no se usa` : `Cuenta de BOLT «${l.bolt}»: no está entre las de Barcelona`);
      }
      if (cuenta && cuenta.conductor_id) pistas.push({ id: Number(cuenta.conductor_id), como: 'la cuenta de BOLT' });
    }
    const t9 = l.telefono ? l.telefono.replace(/\D/g, '').slice(-9) : null;
    if (t9 && porTel.has(t9)) pistas.push({ id: Number(porTel.get(t9).id), como: 'el teléfono', de: porTel.get(t9) });
    if (l.dni && porDni.has(l.dni)) pistas.push({ id: Number(porDni.get(l.dni).id), como: 'el DNI', de: porDni.get(l.dni) });
    if (t9 && !cuenta) {
      const cs = (cuentasPorTel.get(t9) || []);
      if (cs.length === 1) {
        cuenta = cs[0];
        if (cuenta.conductor_id) pistas.push({ id: Number(cuenta.conductor_id), como: 'el teléfono de su cuenta de BOLT' });
      }
    }
    const distintos = [...new Set(pistas.map(p => p.id))];
    if (distintos.length > 1) {
      const quien = id => { const g = porId.get(id) || (pistas.find(p => p.id === id) || {}).de || { id, nombre: '?' }; return fichaTexto({ ...g, id }); };
      r.errores.push(`No cuadra: ${pistas.map(p => `${p.como} es de ${quien(p.id)}`).join(', y ')}`);
    }
    let id = distintos.length === 1 ? distintos[0] : null;
    let como = id ? pistas.find(p => p.id === id).como : null;
    if (!id && !distintos.length && r.nombre) {
      const mias = palabras(r.nombre);
      const casan = [...new Set(nombresGente.filter(g => g.claves.some(k => casanNombres(k, mias))).map(g => g.id))];
      if (casan.length === 1) { id = casan[0]; como = 'el nombre'; r.avisos.push('Casada solo por el nombre: comprueba que es esa persona'); }
      else if (casan.length > 1) r.errores.push(`El nombre casa con ${casan.length} fichas (${casan.slice(0, 4).map(x => fichaTexto(porId.get(x))).join(', ')}): pon su teléfono o su DNI`);
    }

    // Una ficha que no es de esta plantilla (de Madrid, sin nada en Barcelona).
    let ficha = id ? (porId.get(id) || null) : null;
    let completa = id ? (completas.get(id) || null) : null;
    if (id && !ficha) {
      const de = pistas.find(p => p.id === id).de;
      ficha = { id, nombre: de.nombre, sede: de.sede };
      completa = (await repo.fichas([id]))[0] || null;
      if (completa) ficha.sede = completa.sede;
      // Una ficha de Barcelona que no está en la plantilla es un candidato de
      // Selección (db/320): se le da de alta desde allí, no desde el Excel.
      if (ficha.sede === SEDE) r.errores.push('Es un candidato de Selección: dale de alta desde Selección o la ETT de Barcelona');
    }
    if (id) {
      if (yaVista.has(id)) r.errores.push(`Es la misma persona que ${yaVista.get(id)}`);
      else yaVista.set(id, f.donde);
    }
    if (r.errores.length) { r.accion = 'error'; r.ficha = ficha ? { id: ficha.id, nombre: ficha.nombre } : null; continue; }

    const largo = Object.entries({ ...l.personales }).filter(([k, x]) => maxs.has(k) && String(x).length > maxs.get(k));
    for (const [k, x] of largo) { r.avisos.push(`«${etiqueta(k)}» admite ${maxs.get(k)} caracteres y «${x}» tiene ${String(x).length}: no se pone`); delete l.personales[k]; }

    // ── Una persona nueva ──
    if (!id) {
      const c = l.contrato;
      const nombre = l.personales.nombre || r.nombre;
      if (!nombre) { r.accion = 'error'; r.errores.push('Sin nombre: no se puede crear la ficha'); continue; }
      if (!c.alta) { r.accion = 'error'; r.errores.push('Nadie en Barcelona tiene ese teléfono, ese DNI ni ese nombre, y sin fecha de alta no se puede crear su ficha'); continue; }
      let contrato;
      try { contrato = contratoEnLimpio({ ...c, causa: c.causa || null }); } catch (e) { r.accion = 'error'; r.errores.push(e.message); continue; }
      // Sin DNI o NIE no hay alta (16/12/2026). Un contrato ya cerrado (historia) sí entra.
      if (!contrato.baja && !l.dni) { r.accion = 'error'; r.errores.push('Sin DNI o NIE: queda de alta, y sin él no se puede dar de alta'); continue; }
      r.accion = 'nueva';
      r.plan = { nueva: { nombre, apellidos: l.personales.apellidos || null, dni: l.dni, telefono: l.telefono },
        contrato, personales: sinNombre(l.personales), iban: l.iban, cuenta: cuenta && !cuenta.conductor_id ? cuenta.driver_uuid : null };
      r.cambios.push({ campo: 'Ficha', antes: null, ahora: `Nueva: ${nombre}${l.personales.apellidos ? ' ' + l.personales.apellidos : ''}` });
      r.cambios.push({ campo: 'Contrato', antes: null, ahora: contratoTexto(contrato) });
      for (const [k, x] of Object.entries(r.plan.personales)) r.cambios.push({ campo: etiqueta(k), antes: null, ahora: k === 'fecha_nacimiento' ? dmy(x) : x });
      if (l.dni) r.cambios.push({ campo: 'Número de documento', antes: null, ahora: l.dni });
      if (l.telefono) r.cambios.push({ campo: 'Teléfono', antes: null, ahora: l.telefono });
      if (l.iban) r.cambios.push({ campo: 'IBAN', antes: null, ahora: '•••• ' + l.iban.slice(-4) });
      if (r.plan.cuenta) r.cambios.push({ campo: 'Cuenta de BOLT', antes: null, ahora: cuenta.nombre });
      if (!l.telefono && !l.dni) r.avisos.push('Sin teléfono ni DNI: si ya existe con otro nombre, saldrá repetida');
      continue;
    }

    // ── Una persona que ya está ──
    r.ficha = { id: ficha.id, nombre: ficha.nombre };
    r.como = como;
    const deBarcelona = (completa ? completa.sede : ficha.sede) === SEDE;
    const plan = { id, personales: {}, iban: null, telefono: null, contrato: null, cuenta: null };

    if (!deBarcelona) {
      // De alta en Madrid: un contrato de Barcelona se le pisaría con el de allí.
      if (completa && completa.empleo_vigente && Object.keys(l.contrato).length) {
        r.errores.push('Está de alta en Madrid: para que trabaje en Barcelona, primero se le da de baja allí');
      }
      const hay = Object.keys(l.personales).length || l.iban || l.dni || l.telefono;
      if (hay) r.avisos.push('Es una ficha de Madrid: sus datos personales se cambian en la Plantilla de Madrid; aquí solo su contrato de Barcelona');
    } else if (completa) {
      for (const [k, x] of Object.entries(l.personales)) {
        const antes = completa[k] == null ? '' : String(completa[k]);
        if (k === 'observaciones' && antes && antes !== x) { r.avisos.push('Ya tiene observaciones: las del fichero no las pisan'); continue; }
        if (k === 'nombre' || k === 'apellidos') {
          // El nombre que puso la migración es el de BOLT: el del fichero (el
          // legal) lo sustituye. Uno ya puesto a mano no se pisa.
          if (antes && antes !== x && antes !== completa.nombre_bolt) { r.avisos.push(`Ya tiene ${k === 'nombre' ? 'nombre' : 'apellidos'} «${antes}»: no se cambia por «${x}»`); continue; }
        }
        if (antes !== x) {
          plan.personales[k] = x;
          const ver = v => (k === 'fecha_nacimiento' ? dmy(v) : v);
          r.cambios.push({ campo: etiqueta(k), antes: antes ? ver(antes) : null, ahora: ver(x) });
        }
      }
      if (l.dni) {
        const antes = dniDe(completa.dni_nie);
        if (!antes) { plan.personales.dni_nie = l.dni; r.cambios.push({ campo: 'Número de documento', antes: null, ahora: l.dni }); }
        else if (antes !== l.dni) r.avisos.push(`Tiene otro documento en la ficha (${antes}): no se cambia por ${l.dni}`);
      }
      if (l.telefono) {
        const antes = completa.telefono;
        if (!antes) {
          const otro = porTel.get(t9);
          if (otro && Number(otro.id) !== id) r.avisos.push(`El teléfono ${l.telefono} es de ${fichaTexto(otro)}: no se pone`);
          else { plan.telefono = l.telefono; r.cambios.push({ campo: 'Teléfono', antes: null, ahora: l.telefono }); }
        } else if (String(antes).replace(/\D/g, '').slice(-9) !== t9) r.avisos.push(`En la ficha tiene otro teléfono (${antes}): se cambia en su ficha, que lleva historial`);
      }
      if (l.iban) {
        let antes = null;
        try { antes = completa.iban_cifrado ? require('../../services/cripto').descifrar(completa.iban_cifrado) : null; } catch (_) { antes = 'ilegible'; }
        if (antes !== l.iban) { plan.iban = l.iban; r.cambios.push({ campo: 'IBAN', antes: antes ? (antes === 'ilegible' ? 'guardado' : '•••• ' + String(antes).slice(-4)) : null, ahora: '•••• ' + l.iban.slice(-4) }); }
      }
    }

    // Su contrato
    const c = l.contrato;
    const k = ficha.contrato_id ? ficha : null;   // el contrato que manda (de paraCasar)
    if (Object.keys(c).length) {
      try {
        if (!k || (k.baja && c.alta && c.alta > k.baja && !k.fechas_de_bolt)) {
          // Sin contrato en Barcelona, o vuelve después de una baja confirmada:
          // uno nuevo. Si el que hay salió de BOLT (sus fechas son aproximadas,
          // o sin rastro: 30/09→30/09), se corrige ese en vez de dejarlo al lado.
          if (!c.alta) throw fallo(k ? 'Para un contrato nuevo hace falta su fecha de alta' : 'No tiene contrato en Barcelona y el fichero no trae su fecha de alta');
          const nuevo = contratoEnLimpio({ ...c, causa: c.causa || null });
          // Sin DNI o NIE no hay alta (16/12/2026): ni en su ficha ni en el fichero.
          if (!nuevo.baja && !(completa && String(completa.dni_nie || '').trim()) && !l.dni) {
            throw fallo('Sin DNI o NIE (ni en su ficha ni en el fichero): sin él no se le puede abrir un contrato');
          }
          plan.contrato = { nuevo };
          r.cambios.push({ campo: 'Contrato', antes: k ? contratoTexto(enCamel(k)) : null, ahora: `Nuevo: ${contratoTexto(nuevo)}` });
        } else {
          const antes = enCamel(k);
          const despues = contratoEnLimpio({
            tipo: c.tipo || antes.tipo, ettNombre: c.tipo ? c.ettNombre : antes.ettNombre,
            alta: c.alta || antes.alta, baja: c.baja !== undefined ? c.baja : antes.baja,
            causa: c.causa || antes.causa,
            motivo: c.motivo || (c.causa && c.causa !== antes.causa ? null : antes.motivo),
            jornadaHoras: c.jornadaHoras !== undefined ? c.jornadaHoras : antes.jornadaHoras,
          });
          const distinto = ['tipo', 'ettNombre', 'alta', 'baja', 'causa', 'jornadaHoras'].some(x => (despues[x] || null) !== (antes[x] || null));
          // Quedan confirmadas si el fichero trae el alta y, si hay baja, también la baja.
          const confirma = !!c.alta && (!despues.baja || !!c.baja);
          if (distinto || (confirma && k.fechas_de_bolt)) {
            plan.contrato = { corrige: Number(k.contrato_id), datos: despues, confirma };
            const sigue = k.fechas_de_bolt && !confirma ? (c.alta ? ' (la baja sigue por confirmar: salió de BOLT)' : ' (sigue por confirmar)') : '';
            r.cambios.push({ campo: 'Contrato', antes: contratoTexto(antes) + (k.fechas_de_bolt ? ' (fechas por confirmar)' : ''),
              ahora: (distinto ? contratoTexto(despues) : 'Las mismas fechas, ya confirmadas') + sigue });
          }
          if (despues.baja && despues.baja >= h && !antes.baja) r.avisos.push(`La baja (${dmy(despues.baja)}) aún no ha llegado: queda programada`);
        }
      } catch (e) { r.errores.push(e.message); }
    }
    if (cuenta && !cuenta.conductor_id && !cuentas.some(x => Number(x.conductor_id) === id)) {
      plan.cuenta = cuenta.driver_uuid;
      r.cambios.push({ campo: 'Cuenta de BOLT', antes: null, ahora: cuenta.nombre });
    }
    if (r.errores.length) { r.accion = 'error'; continue; }
    r.plan = plan;
    r.accion = r.cambios.length ? 'cambia' : 'igual';
  }
  return out;
}

const sinNombre = p => Object.fromEntries(Object.entries(p).filter(([k]) => k !== 'nombre' && k !== 'apellidos'));
const enCamel = k => ({ tipo: k.tipo, ettNombre: k.ett_nombre, alta: k.alta, baja: k.baja, causa: k.causa_baja, motivo: k.motivo_baja, jornadaHoras: k.jornada_horas });
function contratoTexto(c) {
  const partes = [c.tipo === 'ett' ? `ETT ${c.ettNombre || ''}`.trim() : 'Propia', `alta ${dmy(c.alta)}`];
  if (c.baja) partes.push(`baja ${dmy(c.baja)} (${CAUSAS[c.causa] || c.causa || 'sin causa'})`);
  if (c.jornadaHoras) partes.push(`${c.jornadaHoras} h/semana`);
  return partes.join(', ');
}

/** Lo que se le enseña a la pantalla de cada fila (sin el plan, que lleva el IBAN entero). */
const paraVer = r => ({ donde: r.donde, nombre: r.nombre, accion: r.accion, ficha: r.ficha || null, como: r.como || null,
  cambios: r.cambios, avisos: r.avisos, errores: r.errores });

function resumen(filas) {
  const n = a => filas.filter(r => r.accion === a).length;
  return { leidas: filas.length, nuevas: n('nueva'), cambian: n('cambia'), iguales: n('igual'), errores: n('error') };
}

/** La previa: qué haría el fichero, sin tocar nada. */
async function previaExcel({ base64 } = {}, quien) {
  exigeRRHH(quien, 'Importar el Excel de altas');
  if (!await repo.hayTablas()) throw fallo('Falta aplicar la migración db/319 en Migraciones');
  const { hojas, filas } = await leerExcel(fichero(base64));
  const cruce = await cruzar(filas);
  return { hojas, resumen: resumen(cruce), filas: cruce.map(paraVer) };
}

/**
 * Lo pone. Se vuelve a cruzar el fichero (por si alguien cambió algo entre la
 * previa y el «sí») y cada fila va por su lado: una que falla no para las demás.
 */
async function aplicarExcel({ base64 } = {}, quien) {
  exigeRRHH(quien, 'Importar el Excel de altas');
  if (!await repo.hayTablas()) throw fallo('Falta aplicar la migración db/319 en Migraciones');
  const { filas } = await leerExcel(fichero(base64));
  const cruce = await cruzar(filas);
  const hechas = [];
  for (const r of cruce) {
    if (r.accion !== 'nueva' && r.accion !== 'cambia') continue;
    try {
      const p = r.plan;
      if (r.accion === 'nueva') {
        const id = await enTransaccion(async cli => {
          const nuevo = await repo.crearFicha(cli, p.nueva);
          await repo.abrirContrato(cli, nuevo, p.contrato, { usuarioId: quien.usuarioId, origen: 'excel' });
          if (p.cuenta) await repo.enlazar(cli, nuevo, p.cuenta, { usuarioId: quien.usuarioId, origen: 'excel' });
          return nuevo;
        });
        if (Object.keys(p.personales).length) await con.actualizar(id, p.personales, quien);
        if (p.iban) await con.guardarIban(id, p.iban, quien);
        r.ficha = { id, nombre: p.nueva.nombre };
      } else {
        if (Object.keys(p.personales).length) await con.actualizar(p.id, p.personales, quien);
        if (p.iban) await con.guardarIban(p.id, p.iban, quien);
        if (p.telefono) await con.guardarTelefono(p.id, p.telefono, { usuarioId: quien.usuarioId });
        if (p.contrato || p.cuenta) {
          await enTransaccion(async cli => {
            if (p.contrato && p.contrato.nuevo) await repo.abrirContrato(cli, p.id, p.contrato.nuevo, { usuarioId: quien.usuarioId, origen: 'excel' });
            // (su candidatura viva, si la tenía, se pone en «alta» después: abajo)
            if (p.contrato && p.contrato.corrige) {
              await repo.cambiarContrato(cli, p.contrato.corrige, p.contrato.datos, { usuarioId: quien.usuarioId, confirma: p.contrato.confirma });
            }
            if (p.contrato) await repo.cerrarSituaciones(cli, p.id);
            if (p.cuenta) await repo.enlazar(cli, p.id, p.cuenta, { usuarioId: quien.usuarioId, origen: 'excel' });
          });
          if (p.contrato && p.contrato.nuevo && !p.contrato.nuevo.baja) await candidaturaAlContratar(p.id, p.contrato.nuevo.alta, quien);
        }
      }
      hechas.push(r);
    } catch (e) {
      r.accion = 'error';
      r.errores.push(`No se pudo poner: ${legible(e).message}`);
    }
  }
  return { resumen: { ...resumen(cruce), hechas: hechas.length }, filas: cruce.map(paraVer) };
}

/** La plantilla del Excel, con las columnas que se entienden y cómo se rellenan. */
async function excelModelo() {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Altas');
  const cols = [
    ['Nombre', 18], ['Apellidos', 24], ['Teléfono', 14], ['DNI NIE', 13], ['Cuenta de BOLT', 26],
    ['Tipo de contrato', 15], ['ETT', 12], ['Fecha de alta', 13], ['Fecha de baja', 13], ['Causa de baja', 22], ['Jornada (horas semana)', 12],
    ['Fecha nacimiento', 14], ['Sexo', 9], ['Nacionalidad', 14], ['NºSS', 15], ['Dirección completa', 34], ['Código postal', 11],
    ['Localidad', 16], ['Provincia', 14], ['Correo electrónico', 28], ['Iban bancario', 30], ['Observaciones', 30],
  ];
  ws.columns = cols.map(([header, width]) => ({ header, width }));
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ['A', 'B', 'C', 'D', 'O', 'Q', 'U'].forEach(col => { ws.getColumn(col).numFmt = '@'; });
  ['H', 'I', 'L'].forEach(col => { ws.getColumn(col).numFmt = 'dd/mm/yyyy'; });
  const ayuda = wb.addWorksheet('Cómo se rellena');
  ayuda.columns = [{ header: 'Columna', width: 24 }, { header: 'Qué va', width: 100 }];
  ayuda.getRow(1).font = { bold: true };
  [
    ['Cómo se casa', 'Cada fila se busca por la cuenta de BOLT, el teléfono, el DNI y, si nada de eso, por el nombre. Si no es nadie, es una persona nueva: se le crea la ficha y el contrato (hace falta la fecha de alta).'],
    ['Lo vacío', 'No borra nada: solo se escribe lo que trae el fichero.'],
    ['Teléfono', 'Con o sin +34. Es lo que mejor identifica a cada uno.'],
    ['Cuenta de BOLT', 'El nombre que tiene en BOLT (o su identificador). Si ya tiene ficha, no hace falta.'],
    ['Tipo de contrato', `Propia o ETT. Si es ETT y no se dice cuál, ${ETT_DE_SIEMPRE}. También vale la columna «Empresa» del Excel de altas: Gi Group es ETT; cualquier otra, propia.`],
    ['Fecha de alta', 'El primer día de contrato. Corrige la que sacó el ERP de BOLT y del planificador.'],
    ['Fecha de baja', 'El ÚLTIMO día de contrato. Con fecha futura queda programada.'],
    ['Causa de baja', Object.values(CAUSAS).join(', ') + '. Obligatoria si hay fecha de baja.'],
    ['NºSS', 'Las 12 cifras (provincia, número y control), con o sin barras.'],
    ['Iban bancario', 'Se comprueba el dígito de control y se guarda cifrado.'],
  ].forEach(x => ayuda.addRow(x));
  ayuda.getColumn(2).alignment = { wrapText: true, vertical: 'top' };
  return { bytes: Buffer.from(await wb.xlsx.writeBuffer()), nombre: 'altas-barcelona.xlsx' };
}

module.exports = {
  CAUSAS, ETT_DE_SIEMPRE,
  lista, ficha, campos, cuentasLibres,
  // La búsqueda de los asistentes de IA (14/12/2026).
  buscar,
  // Todas las cuentas de BOLT de la sede, para la IA del desarrollador (15/12/2026).
  cuentasBolt: (filtros = {}) => repo.cuentasBolt(filtros),
  actualizar, telefono, crear, darDeAlta, darDeBaja, cancelarBaja, corregirContrato, enlazarCuenta, soltarCuenta,
  // Para la Selección y la ETT de Barcelona (db/320).
  situacionPorTelefono, contratarCandidato, contratoAbiertoDe,
  // Su situación: vacaciones, bajas, permisos… (23/12/2026).
  situacionesParaLaPantalla, cambiarSituacion, anadirAusencia, editarAusencia, borrarAusencia,
  // Los documentos de la ficha (02/12/2026).
  tiposDocumento, documentos, subirDocumento, retirarDocumento, descargarDocumento, casarDocumentos,
  _leerNombreDocumento: leerNombreDocumento,
  // Las fichas como las de Madrid (02/12/2026).
  corregirDocumento, foto, subirFoto, fichaDeAlta, aPropia, historial, _huecosDe: huecosDe,
  previaExcel, aplicarExcel, excelModelo,
  // Para las pruebas
  _limpiarFila: limpiarFila, _fechaDe: fechaDe, _ibanDe: ibanDe, _telefonoDe: telefonoDe, _casanNombres: casanNombres, _palabras: palabras,
};
