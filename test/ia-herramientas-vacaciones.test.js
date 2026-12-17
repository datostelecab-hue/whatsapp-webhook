// ============================================================
// LAS HERRAMIENTAS DE LA IA · VACACIONES (MCP, etapa 1: solo lectura)
// ============================================================
// Lo que tiene que cumplir la familia (modules/IA/herramientas/vacaciones.js):
//   · cada herramienta exige la llave de su pantalla: '/vacaciones' el saldo y
//     el simulador, '/bitacora' quién está de vacaciones, y ninguna las mías;
//   · el saldo de un conductor es el de la ficha de /vacaciones, con su
//     desglose, y NUNCA el DNI, los motivos de los tramos, quién los puso, el
//     tipo de permiso ni el saldo de permisos del convenio;
//   · ETT, Barcelona y sin contrato son una respuesta normal; un id que no es de
//     nadie, un fallo legible;
//   · el simulador da las cifras sin el día a día (que diría «baja médica»);
//   · quién está de vacaciones: el rango, la persona, la zona, sin teléfonos;
//   · las mías: solo las de quien pregunta, sin notas ni ids;
//   · y todo corre con el contexto en solo lectura (la guarda de services/db).
// Todo con datos inventados: nombres de prueba, DNI de mentira, correos .invalid.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

const contexto = require('../services/contexto');
const permisos = require('../services/permisos');
const familia = require('../modules/IA/herramientas/vacaciones');
const { hoyMadrid } = require('../modules/IA/herramientas/apoyo');

// ── Ayudas ──────────────────────────────────────────────────────────────────

const herramienta = nombre => {
  const h = familia.find(x => x.nombre === nombre);
  assert.ok(h, `falta la herramienta ${nombre}`);
  return h;
};

/** Un `quien` como el que monta el núcleo: sus llaves y la misma regla que la pantalla. */
function quienDe(u, claves = [], { rol = 'oficina', accesoTotal = false } = {}) {
  const tiene = new Set(claves);
  return {
    usuarioId: u.id, nombre: u.nombre, rol, accesoTotal,
    puede(path, metodo = 'GET') {
      if (accesoTotal) return true;
      const c = permisos.claveDeRuta(path, metodo);
      return !c || tiene.has(c);
    },
  };
}

/** Llama a la herramienta como el núcleo: con el contexto en solo lectura. */
const llamar = (nombre, args, quien) => contexto.correr(
  { usuarioId: quien.usuarioId, origen: 'ia · prueba', soloLectura: true },
  () => herramienta(nombre).ejecutar(args, quien));

/** Un fallo de los que ve la IA (con `paraLaIA`) y su texto. */
const falloIA = re => e => (e && e.paraLaIA === true && re.test(e.message)) || assert.fail(`se esperaba un fallo para la IA ${re}, llegó: ${e && e.message}`);

const DIA = 86400000;
const mas = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * DIA).toISOString().slice(0, 10);
/** El primer lunes desde `d + n` días: un tramo de semanas enteras siempre en el futuro. */
function lunesDesde(d, n) {
  let x = mas(d, n);
  while (new Date(x + 'T12:00:00Z').getUTCDay() !== 1) x = mas(x, 1);
  return x;
}

const situacion = (consulta, cid, estado, desde, hasta, extra = {}) => consulta(
  `INSERT INTO conductor_estado_hist (conductor_id, estado, desde, hasta, motivo, libra_dias, usuario_id)
   VALUES ($1, $2, $3, $4, $5, $6::smallint[], $7)`,
  [cid, estado, desde, hasta, extra.motivo || null, extra.libra || null, extra.usuarioId || null]);

const horas = (consulta, cid, dias, segundos) => consulta(
  `INSERT INTO bitacora_horas (conductor_id, dia_operativo, horas_seg)
   SELECT $1, d::date, $3 FROM unnest($2::text[]) AS d`, [cid, dias, segundos]);

const DNI_FALSO = '00000000T';
const MOTIVO_SENSIBLE = 'Operación de menisco (texto de prueba)';

/**
 * Un conductor de plantilla propia de Madrid con lo justo para un saldo que se
 * cuenta a mano: 10 días de 5 h y 2 de 3 h en octubre de 2026, una semana de
 * vacaciones en octubre (libra sábado y domingo: gasta 5), tres días de baja
 * médica en noviembre y otra semana de vacaciones programada.
 *   generadas = 10 × 0,084 + 3 × 0,084 = 1,09 · disfrutadas 5 · programadas 5
 */
async function conductorConSaldo({ consulta, fabrica }, futuro) {
  const pone = await fabrica.usuario({ nombre: 'Quienpone' });
  const c = await fabrica.conductor({ nombre: 'SALDO', alta: '2026-01-01' });
  await consulta('UPDATE conductor SET dni_nie = $2 WHERE id = $1', [c.id, DNI_FALSO]);
  await horas(consulta, c.id, ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05',
    '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-10'], 5 * 3600);
  await horas(consulta, c.id, ['2026-10-13', '2026-10-14'], 3 * 3600);
  await situacion(consulta, c.id, 'vacaciones', '2026-10-19', '2026-10-25', { motivo: MOTIVO_SENSIBLE, libra: [6, 7], usuarioId: pone.id });
  await situacion(consulta, c.id, 'baja_medica', '2026-11-02', '2026-11-04', { motivo: 'Diagnóstico de prueba' });
  await situacion(consulta, c.id, 'vacaciones', futuro, mas(futuro, 6), { libra: [6, 7], usuarioId: pone.id });
  return { c, pone };
}

// ── El catálogo ─────────────────────────────────────────────────────────────

test('las cuatro herramientas, bien formadas y con la llave de su pantalla', () => conBase(async ({ fabrica }) => {
  assert.deepEqual(familia.map(h => h.nombre), ['saldo_vacaciones', 'simular_vacaciones', 'vacaciones_programadas', 'mis_vacaciones']);
  for (const h of familia) {
    assert.ok(h.titulo && h.descripcion.length > 100, `${h.nombre}: título y descripción para el modelo`);
    assert.equal(h.entrada.type, 'object');
    assert.equal(h.entrada.additionalProperties, false, `${h.nombre}: no admite argumentos de más`);
    assert.ok(['bajo', 'alto'].includes(h.coste));
    assert.match(h.descripcion, /MADRID|OFICINA/, `${h.nombre}: dice qué cubre`);
  }
  const llave = n => permisos.claveDeRuta(herramienta(n).ruta[1], herramienta(n).ruta[0]);
  assert.equal(llave('saldo_vacaciones'), '/vacaciones');
  assert.equal(llave('simular_vacaciones'), '/vacaciones');
  assert.equal(llave('vacaciones_programadas'), '/bitacora');
  assert.equal(llave('mis_vacaciones'), null, 'las mías no piden llave: cada uno ve lo suyo');
  assert.equal(herramienta('vacaciones_programadas').coste, 'alto', 'lee las de toda la plantilla');

  // Las entradas las entiende el validador del núcleo (si ya está), con sus valores por defecto.
  const rutaValidador = require('path').join(__dirname, '..', 'modules', 'IA', 'validarEntrada.js');
  if (require('fs').existsSync(rutaValidador)) {
    const { validar, comprobarEsquema } = require(rutaValidador);
    for (const h of familia) comprobarEsquema(h.entrada, h.nombre);
    const ok = validar(herramienta('saldo_vacaciones').entrada, { conductor_id: 7 });
    assert.deepEqual(ok.valor, { conductor_id: 7, incluir_meses: true, incluir_tramos: false });
    assert.equal(validar(herramienta('saldo_vacaciones').entrada, {}).ok, false);
    assert.equal(validar(herramienta('simular_vacaciones').entrada, { conductor_id: 7, desde: '2027-02-30', hasta: '2027-03-01' }).ok, false);
    assert.equal(validar(herramienta('simular_vacaciones').entrada, { conductor_id: 7, desde: '2027-02-01', hasta: '2027-02-07', libra: [6, 6] }).ok, false);
    assert.equal(validar(herramienta('mis_vacaciones').entrada, { usuario_id: 3 }).ok, false, 'no hay forma de pedir las de otro');
  }

  const u = await fabrica.usuario();
  const sinLlaves = quienDe(u);
  assert.equal(sinLlaves.puede(...herramienta('saldo_vacaciones').ruta.slice().reverse()), false);
  assert.equal(sinLlaves.puede(...herramienta('mis_vacaciones').ruta.slice().reverse()), true);
  assert.equal(quienDe(u, ['/vacaciones']).puede(...herramienta('simular_vacaciones').ruta.slice().reverse()), true);
  assert.equal(quienDe(u, ['/vacaciones']).puede(...herramienta('vacaciones_programadas').ruta.slice().reverse()), false,
    'quien solo tiene /vacaciones no ve la bitácora, como en pantalla');
}));

// Las pruebas de abajo llaman con el contexto en solo lectura: si alguna
// herramienta escribiera a escondidas (un sellado, una caché en tabla), la
// guarda de services/db la pararía y la prueba fallaría. Esto comprueba que la
// guarda está de verdad puesta mientras corren.
test('la guarda de solo lectura vigila estas pruebas', { skip: !require('fs').existsSync(require('path').join(__dirname, '..', 'services', 'soloLectura.js')) },
  () => conBase(async ({ fabrica }) => {
    const u = await fabrica.usuario();
    const db = require('../services/db');
    await assert.rejects(
      contexto.correr({ usuarioId: u.id, origen: 'ia · prueba', soloLectura: true },
        () => db.consulta(`UPDATE usuario SET nombre = 'Cambiado' WHERE id = $1`, [u.id])),
      /Solo lectura/);
  }));

// ── saldo_vacaciones ────────────────────────────────────────────────────────

test('saldo_vacaciones: el saldo de la ficha con su desglose, sin DNI, motivos ni quién lo puso', () => conBase(async h => {
  const futuro = lunesDesde(hoyMadrid(), 40);
  const { c, pone } = await conductorConSaldo(h, futuro);
  const q = quienDe(await h.fabrica.usuario(), ['/vacaciones']);

  const s = await llamar('saldo_vacaciones', { conductor_id: c.id, incluir_tramos: true }, q);
  assert.equal(s.conSaldo, true);
  assert.equal(s.sede, 'madrid');
  assert.equal(s.conductorId, c.id);
  assert.equal(s.contrato, 'Propia');
  assert.deepEqual([s.generadas, s.disfrutadas, s.programadas], [1.09, 5, 5], '13 días que generan, 5 gastados y 5 programados');
  assert.equal(s.saldo, Math.round((s.generadas + s.festivosSuman - s.disfrutadas) * 100) / 100);
  assert.equal(s.saldoTras, Math.round((s.saldo - 5) * 100) / 100);
  assert.deepEqual([s.diasLaborados, s.diasBaja, s.diasQueGeneran], [10, 3, 13], 'los días de baja generan, como en la pantalla');
  assert.equal(s.reglas.tasaPorDia, 0.084);
  assert.equal(s.reglas.topeMes, 1.85);
  assert.equal(s.deBaja, false);
  assert.equal(s.calculadoA, s.hoy, 'de alta: el saldo es a hoy');
  assert.deepEqual(s.solapesConUnaBaja, { diasPorDecidir: 0, diasDevueltos: 0, diasMantenidos: 0 });
  const oct = s.meses.find(m => m.mes === '2026-10');
  assert.deepEqual([oct.laborados, oct.cortos, oct.horas, oct.generadas, oct.disfrutadas], [10, 2, 56, 0.84, 5], 'el mes a mes, con las horas en horas');
  assert.equal(s.meses.find(m => m.mes === '2026-11').bajas, 3);
  // Los tramos: fechas y días, sin el motivo ni quién los puso.
  assert.equal(s.tramos.vacaciones.total, 2);
  const pasadas = s.tramos.vacaciones.filas.find(v => v.desde === '2026-10-19');
  assert.deepEqual([pasadas.hasta, pasadas.dias, pasadas.disfrutados, pasadas.libranzas, pasadas.libraDias], ['2026-10-25', 7, 5, 2, [6, 7]]);
  assert.equal(s.tramos.vacaciones.filas.find(v => v.desde === futuro).programados, 5);

  const texto = JSON.stringify(s);
  assert.ok(texto.length < 40000, 'cabe de sobra en lo que acepta el núcleo');
  for (const prohibido of [DNI_FALSO, 'dni', MOTIVO_SENSIBLE, 'Diagnóstico', 'motivo', pone.nombre, 'quien', 'permisosConvenio', 'editable', '"fila"']) {
    assert.ok(!texto.includes(prohibido), `no sale «${prohibido}»`);
  }

  // Sin el mes a mes ni los tramos, si no se piden.
  const corta = await llamar('saldo_vacaciones', { conductor_id: c.id, incluir_meses: false }, q);
  assert.equal(corta.meses, undefined);
  assert.equal(corta.tramos, undefined);
  assert.equal(corta.saldo, s.saldo);
}));

test('saldo_vacaciones: quien se fue, a su baja; ETT, Barcelona y sin contrato no llevan saldo; un id de nadie es un fallo', () => conBase(async ({ consulta, fabrica }) => {
  const q = quienDe(await fabrica.usuario(), ['/vacaciones']);

  const fue = await fabrica.conductor({ nombre: 'SEFUE', alta: '2026-01-01', baja: '2026-06-30' });
  await consulta(`UPDATE conductor_periodo_empleo SET motivo_baja = 'Motivo de baja de prueba' WHERE conductor_id = $1`, [fue.id]);
  const s = await llamar('saldo_vacaciones', { conductor_id: fue.id }, q);
  assert.equal(s.conSaldo, true);
  assert.deepEqual([s.deBaja, s.baja, s.calculadoA, s.programadas], [true, '2026-06-30', '2026-06-30', 0]);
  assert.ok(s.avisos.some(a => /su baja/.test(a)), 'dice que el saldo es a su baja');
  assert.ok(!JSON.stringify(s).includes('Motivo de baja de prueba'), 'el motivo de la baja no sale');

  const ett = await fabrica.conductor({ nombre: 'DEETT', tipo: 'ett' });
  const e = await llamar('saldo_vacaciones', { conductor_id: ett.id }, q);
  assert.deepEqual([e.conSaldo, e.motivo], [false, 'ett']);
  assert.match(e.texto, /agencia/);

  const bcn = (await consulta(`INSERT INTO conductor (nombre, apellidos, sede) VALUES ('DEBCN', 'De Prueba', 'barcelona') RETURNING id`)).rows[0];
  const b = await llamar('saldo_vacaciones', { conductor_id: Number(bcn.id) }, q);
  assert.deepEqual([b.conSaldo, b.motivo], [false, 'barcelona']);
  assert.match(b.texto, /Barcelona/);

  const viejo = await fabrica.conductor({ nombre: 'DE2025', alta: '2025-01-01', baja: '2025-06-30' });
  const v = await llamar('saldo_vacaciones', { conductor_id: viejo.id }, q);
  assert.deepEqual([v.conSaldo, v.motivo], [false, 'sin_contrato']);

  await assert.rejects(llamar('saldo_vacaciones', { conductor_id: 99999999 }, q), falloIA(/No hay ninguna ficha de conductor con el id 99999999/));
}));

// ── simular_vacaciones ──────────────────────────────────────────────────────

test('simular_vacaciones: las cifras de la ficha sin el día a día; lo que ya son vacaciones no cuenta dos veces', () => conBase(async h => {
  const futuro = lunesDesde(hoyMadrid(), 40);
  const { c } = await conductorConSaldo(h, futuro);
  const q = quienDe(await h.fabrica.usuario(), ['/vacaciones']);
  const saldo = await llamar('saldo_vacaciones', { conductor_id: c.id, incluir_meses: false }, q);

  // Dos semanas: la primera ya son vacaciones programadas.
  const s = await llamar('simular_vacaciones', { conductor_id: c.id, desde: futuro, hasta: mas(futuro, 13), libra: [7, 6] }, q);
  assert.deepEqual([s.naturales, s.cuentan, s.libranzas, s.yaDeVacaciones, s.nuevos], [14, 10, 4, 7, 5]);
  assert.deepEqual([s.libra, s.diasQueLibra, s.libraDe], [[6, 7], ['sábado', 'domingo'], 'a_mano']);
  assert.equal(s.saldoTras, saldo.saldoTras, 'el mismo saldo que la ficha');
  assert.equal(s.quedaria, Math.round((saldo.saldoTras - 5) * 100) / 100);
  assert.equal(s.dias, undefined, 'el día a día no sale');
  assert.ok(Array.isArray(s.festivosDentro));

  // Unos días que pisan su baja: la cifra, sin decir qué es.
  const b = await llamar('simular_vacaciones', { conductor_id: c.id, desde: '2026-11-02', hasta: '2026-11-08', libra: [6, 7] }, q);
  assert.equal(b.otraAusencia, 3);
  assert.ok(b.festivosDentro.some(f => f.fecha === '2026-11-02'), 'el festivo que cae dentro');
  const texto = JSON.stringify(b);
  assert.ok(!/baja_medica|Diagnóstico/.test(texto), 'no dice que esos días tiene una baja médica');
}));

test('simular_vacaciones: sin los dos días, los del planificador si son dos; si no, la propuesta', () => conBase(async ({ consulta, fabrica }) => {
  const q = quienDe(await fabrica.usuario(), ['/vacaciones']);
  const futuro = lunesDesde(hoyMadrid(), 40);

  // Sin plaza: no se sabe qué libra.
  const sin = await fabrica.conductor({ nombre: 'SINPLAZA' });
  const r = await llamar('simular_vacaciones', { conductor_id: sin.id, desde: futuro, hasta: mas(futuro, 6) }, q);
  assert.equal(r.faltaLibra, true);
  assert.equal(r.propuesta.sinPlan, true);
  assert.match(r.propuesta.texto, /planificador/);
  assert.equal(typeof r.saldo, 'number', 'con el saldo de hoy, para decidir');

  // Con un coche que descansa miércoles y jueves: esos dos.
  const con = await fabrica.conductor({ nombre: 'CONPLAZA' });
  const v = await fabrica.vehiculo();
  const p = (await consulta('INSERT INTO plaza (vehiculo_id, slot) VALUES ($1, 0) RETURNING id', [v.id])).rows[0];
  await consulta(`INSERT INTO asignacion (plaza_id, conductor_id, desde) VALUES ($1, $2, '2026-01-01')`, [p.id, con.id]);
  const vd = (await consulta(`INSERT INTO vehiculo_descanso (vehiculo_id, desde) VALUES ($1, '2026-01-01') RETURNING id`, [v.id])).rows[0];
  await consulta('INSERT INTO vehiculo_descanso_dia (descanso_id, dia_semana) VALUES ($1, 3), ($1, 4)', [vd.id]);
  const s = await llamar('simular_vacaciones', { conductor_id: con.id, desde: futuro, hasta: mas(futuro, 6) }, q);
  assert.deepEqual([s.libra, s.libraDe, s.cuentan, s.libranzas], [[3, 4], 'planificador', 5, 2]);
}));

test('simular_vacaciones: lo que no vale es un fallo legible; ETT, sin saldo; un id de nadie, fallo', () => conBase(async ({ fabrica }) => {
  const q = quienDe(await fabrica.usuario(), ['/vacaciones']);
  const c = await fabrica.conductor({ nombre: 'FALLOS' });
  const base = { conductor_id: c.id, desde: '2027-02-01', hasta: '2027-02-07' };
  // De 2 a 6 días distintos desde el 17/12/2026 (db/332).
  await assert.rejects(llamar('simular_vacaciones', { ...base, libra: [6, 6] }, q), falloIA(/de 2 a 6 días distintos/));
  await assert.rejects(llamar('simular_vacaciones', { ...base, libra: [6] }, q), falloIA(/de 2 a 6 días distintos/));
  await assert.rejects(llamar('simular_vacaciones', { ...base, libra: [0, 8] }, q), falloIA(/de 2 a 6 días distintos/));
  await assert.rejects(llamar('simular_vacaciones', { ...base, libra: [1, 2, 3, 4, 5, 6, 7] }, q), falloIA(/de 2 a 6 días distintos/));
  await assert.rejects(llamar('simular_vacaciones', { ...base, hasta: '2027-01-20', libra: [6, 7] }, q), falloIA(/anterior/));
  await assert.rejects(llamar('simular_vacaciones', { ...base, desde: '2027-02-30', libra: [6, 7] }, q), falloIA(/fecha AAAA-MM-DD que exista/));
  await assert.rejects(llamar('simular_vacaciones', { ...base, hasta: '2028-02-03', libra: [6, 7] }, q), falloIA(/como mucho 366/));
  const ett = await fabrica.conductor({ nombre: 'SIMETT', tipo: 'ett' });
  const e = await llamar('simular_vacaciones', { ...base, conductor_id: ett.id, libra: [6, 7] }, q);
  assert.deepEqual([e.conSaldo, e.motivo], [false, 'ett']);
  await assert.rejects(llamar('simular_vacaciones', { ...base, conductor_id: 99999999, libra: [6, 7] }, q), falloIA(/No hay ninguna ficha/));
  await assert.rejects(llamar('simular_vacaciones', { ...base, conductor_id: 99999999 }, q), falloIA(/No hay ninguna ficha/), 'también sin los dos días');
}));

// ── vacaciones_programadas ──────────────────────────────────────────────────
// Un solo test: la bitácora guarda «Vacaciones por meses» tres minutos en
// memoria, y otro test vería lo de este (ya deshecho).

test('vacaciones_programadas: quién pisa el rango, por persona y por zona; sin teléfonos ni quien no tiene vacaciones', () => conBase(async ({ consulta, fabrica }) => {
  const q = quienDe(await fabrica.usuario(), ['/bitacora']);
  const hoy = hoyMadrid();
  const futuro = lunesDesde(hoy, 40);

  const zona = (await consulta(
    `INSERT INTO base_zona (nombre, lat, lng) VALUES ('Zona Prueba Norte', 40.5, -3.6) RETURNING id`)).rows[0];
  const a = await fabrica.conductor({ nombre: 'PROGA' });
  const v = await fabrica.vehiculo();
  await consulta('UPDATE vehiculo SET base_zona_id = $2 WHERE id = $1', [v.id, zona.id]);
  const p = (await consulta('INSERT INTO plaza (vehiculo_id, slot) VALUES ($1, 0) RETURNING id', [v.id])).rows[0];
  await consulta(`INSERT INTO asignacion (plaza_id, conductor_id, desde) VALUES ($1, $2, '2026-01-01')`, [p.id, a.id]);
  await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal) VALUES ($1, '+34600000917', 'manual', TRUE)`, [a.id]);
  await situacion(consulta, a.id, 'vacaciones', '2026-07-06', '2026-07-12');
  await situacion(consulta, a.id, 'vacaciones', futuro, mas(futuro, 6));
  const b = await fabrica.conductor({ nombre: 'PROGB' });
  await situacion(consulta, b.id, 'vacaciones', mas(futuro, 3), mas(futuro, 9));
  const c = await fabrica.conductor({ nombre: 'PROGC' });
  await situacion(consulta, c.id, 'vacaciones', '2026-11-30', null);          // sin fecha de vuelta
  const fue = await fabrica.conductor({ nombre: 'PROGFUE', alta: '2026-01-01', baja: '2026-06-30' });
  await situacion(consulta, fue.id, 'vacaciones', futuro, mas(futuro, 6));    // ya no está: no sale
  const baja = await fabrica.conductor({ nombre: 'PROGBAJA' });
  await situacion(consulta, baja.id, 'baja_medica', futuro, mas(futuro, 6));  // una baja no son vacaciones
  await fabrica.conductor({ nombre: 'PROGNADA' });                            // sin vacaciones: no sale

  const r = await llamar('vacaciones_programadas', { desde: futuro, hasta: mas(futuro, 9) }, q);
  assert.equal(r.sede, 'madrid');
  assert.equal(r.personas, 3);
  const de = id => r.vacaciones.filter(x => x.conductorId === id);
  assert.deepEqual(de(a.id).map(x => [x.desde, x.momento, x.diasEnElRango, x.zona]), [[futuro, 'programadas', 7, 'Zona Prueba Norte']]);
  assert.deepEqual(de(b.id).map(x => [x.diasEnElRango, x.zona]), [[7, null]]);
  assert.deepEqual(de(c.id).map(x => [x.hasta, x.sinFechaDeVuelta, x.momento, x.diasEnElRango]), [[null, true, 'en_curso', 10]]);
  assert.equal(de(fue.id).length + de(baja.id).length, 0, 'ni quien se fue ni una baja');
  assert.deepEqual(r.masALaVez, { dia: mas(futuro, 3), personas: 3 });
  const texto = JSON.stringify(r);
  assert.ok(!/600000917|telefono|sinVacaciones|PROGNADA/.test(texto), 'sin teléfonos ni la lista de quien no tiene vacaciones');

  // Una persona, una zona, una zona que no existe.
  const solo = await llamar('vacaciones_programadas', { desde: futuro, hasta: mas(futuro, 9), conductor_id: a.id }, q);
  assert.deepEqual(solo.vacaciones.map(x => x.conductorId), [a.id]);
  const norte = await llamar('vacaciones_programadas', { desde: futuro, hasta: mas(futuro, 9), zona: 'prueba NORTE' }, q);
  assert.deepEqual(norte.vacaciones.map(x => x.conductorId), [a.id], 'la zona por un trozo, sin mirar mayúsculas');
  const nada = await llamar('vacaciones_programadas', { desde: futuro, hasta: mas(futuro, 9), zona: 'Atlantida' }, q);
  assert.equal(nada.personas, 0);
  assert.ok(nada.zonasEnElRango.includes('Zona Prueba Norte'), 'dice qué zonas hay');

  // Un solo día y lo que ya pasó.
  const unDia = await llamar('vacaciones_programadas', { desde: mas(futuro, 1) }, q);
  assert.equal(unDia.hasta, mas(futuro, 1));
  assert.deepEqual(unDia.vacaciones.map(x => x.conductorId).sort(), [a.id, c.id].sort());
  const julio = await llamar('vacaciones_programadas', { desde: '2026-07-01', hasta: '2026-07-31' }, q);
  assert.deepEqual(julio.vacaciones.map(x => [x.conductorId, x.momento]), [[a.id, 'ya_pasaron']]);

  await assert.rejects(llamar('vacaciones_programadas', { desde: '2026-01-01', hasta: '2027-06-30' }, q), falloIA(/como mucho 366/));
  await assert.rejects(llamar('vacaciones_programadas', { desde: '2026-13-01' }, q), falloIA(/fecha AAAA-MM-DD/));
}));

// ── mis_vacaciones ──────────────────────────────────────────────────────────

const NOTA_SENSIBLE = 'Cita médica (texto de prueba)';

/** Dos personas de oficina, con fecha de alta y sus vacaciones y permisos. */
async function oficina({ consulta, fabrica }) {
  const ana = await fabrica.usuario({ nombre: 'Ana' });
  const luis = await fabrica.usuario({ nombre: 'Luis' });
  await consulta(`UPDATE usuario SET fecha_alta = '2026-01-01' WHERE id = ANY($1::int[])`, [[ana.id, luis.id]]);
  const pedida = lunesDesde(hoyMadrid(), 40);
  // Resuelta (todo lo que no es «pedida»): con su fecha, como manda la base.
  const vac = (u, desde, hasta, estado, extra = {}) => consulta(
    `INSERT INTO oficina_vacacion (usuario_id, desde, hasta, libra_dias, nota, estado, pedida_por, resuelta_nota, resuelta_por, resuelta_at)
     VALUES ($1, $2, $3, '{6,7}', $4, $5::varchar, $1, $6, $7, CASE WHEN $5::varchar = 'pedida' THEN NULL ELSE now() END)`,
    [u.id, desde, hasta, extra.nota || null, estado, extra.respuesta || null, extra.por || null]);
  await vac(ana, '2026-03-02', '2026-03-08', 'aprobada', { nota: NOTA_SENSIBLE, por: luis.id });
  await vac(ana, '2026-05-04', '2026-05-08', 'rechazada', { respuesta: 'Coincide con el cierre del mes', por: luis.id });
  await vac(ana, pedida, mas(pedida, 4), 'pedida', { nota: NOTA_SENSIBLE });
  await vac(luis, '2026-09-07', '2026-09-13', 'aprobada');
  const permiso = (u, grupo, tipo, fecha, nota) => consulta(
    `INSERT INTO oficina_permiso (grupo, usuario_id, tipo, fecha, fraccion, nota, estado, pedido_por, resuelto_nota, resuelto_at)
     VALUES ($1, $2, $3, $4, 'dia', $5, 'aprobado', $2, $5, now())`, [grupo, u.id, tipo, fecha, nota]);
  await permiso(ana, 990001, 'retribuido', '2026-04-15', NOTA_SENSIBLE);
  await permiso(ana, 990002, 'asuntos_propios', '2026-06-10', '');
  return { ana, luis, pedida };
}

test('mis_vacaciones: las de quien pregunta, con sus peticiones y permisos; sin notas, ids ni nombres de quien resolvió', () => conBase(async h => {
  const { ana, luis, pedida } = await oficina(h);
  const q = quienDe(ana);   // sin ninguna llave

  const m = await llamar('mis_vacaciones', {}, q);
  assert.match(m.nombre, /^Ana/);
  assert.equal(m.alta, '2026-01-01');
  assert.equal(m.disfrutadas, 5, 'la semana de marzo sin sábado y domingo');
  assert.equal(m.pedidas, m.vacaciones.filas.find(v => v.estado === 'pedida').dias, 'lo pedido, aparte: no resta');
  assert.equal(m.saldo, Math.round((m.generadas - 5) * 100) / 100);
  assert.equal(m.vacaciones.total, 3, 'solo las suyas');
  const [primera] = m.vacaciones.filas;
  assert.deepEqual([primera.desde, primera.estado, primera.libra], [pedida, 'pedida', 'sábado y domingo'], 'las más nuevas primero');
  assert.equal(typeof primera.prevision.alVolver, 'number', 'la pedida, con su previsión');
  assert.equal(m.vacaciones.filas.find(v => v.estado === 'rechazada').respuesta, 'Coincide con el cierre del mes');
  assert.equal(m.apruebaLasDeLaOficina, false);
  assert.ok(m.meses.length >= 1 && m.meses[0].mes === '2026-01');
  assert.equal(m.asuntosPropios.usados, 1);
  assert.deepEqual(m.permisos.filas.map(p => p.tipo).sort(), ['Asuntos propios', 'Permiso retribuido']);
  assert.equal(m.simulacion, undefined, 'sin fechas no simula');

  const texto = JSON.stringify(m);
  for (const prohibido of [NOTA_SENSIBLE, 'Luis', '2026-09-07', '"id"', 'grupo', 'resueltaPor', 'pedidoPor', 'nota']) {
    assert.ok(!texto.includes(prohibido), `no sale «${prohibido}»`);
  }

  const sinPermisos = await llamar('mis_vacaciones', { incluir_permisos: false }, q);
  assert.equal(sinPermisos.permisos, undefined);
  assert.equal(sinPermisos.asuntosPropios, undefined);

  // Ni el acceso total da las de otro: cada uno, lo suyo.
  const jefe = quienDe(luis, [], { rol: 'superadmin', accesoTotal: true });
  const deLuis = await llamar('mis_vacaciones', { usuario_id: ana.id }, jefe);
  assert.match(deLuis.nombre, /^Luis/);
  assert.equal(deLuis.vacaciones.total, 1);
}));

test('mis_vacaciones: con desde y hasta simula sin pedir nada; lo que no vale es un fallo legible', () => conBase(async h => {
  const { ana, pedida } = await oficina(h);
  const q = quienDe(ana);
  const antes = (await h.consulta('SELECT count(*)::int AS n FROM oficina_vacacion WHERE usuario_id = $1', [ana.id])).rows[0].n;

  const m = await llamar('mis_vacaciones', { desde: pedida, hasta: mas(pedida, 13), incluir_permisos: false }, q);
  const s = m.simulacion;
  assert.deepEqual([s.desde, s.hasta, s.naturales, s.libra], [pedida, mas(pedida, 13), 14, 'sábado y domingo']);
  assert.equal(s.cuentan, s.naturales - s.libranzas - s.festivos);
  assert.equal(s.yaPedidas, 5, 'la semana ya pedida');
  assert.equal(s.quedaria, Math.round((s.disponibleAlIrse - s.nuevos) * 100) / 100);
  assert.equal(s.dias, undefined, 'el banco día a día no sale');
  const otra = await llamar('mis_vacaciones', { desde: pedida, hasta: mas(pedida, 6), libra: [1, 2], incluir_permisos: false }, q);
  assert.equal(otra.simulacion.libra, 'lunes y martes');
  const despues = (await h.consulta('SELECT count(*)::int AS n FROM oficina_vacacion WHERE usuario_id = $1', [ana.id])).rows[0].n;
  assert.equal(despues, antes, 'simular no pide nada');

  await assert.rejects(llamar('mis_vacaciones', { desde: pedida }, q), falloIA(/las dos fechas/));
  await assert.rejects(llamar('mis_vacaciones', { libra: [6, 7] }, q), falloIA(/es para simular/));
  await assert.rejects(llamar('mis_vacaciones', { desde: pedida, hasta: mas(pedida, 2), libra: [5, 5] }, q), falloIA(/dos días distintos/));
  await assert.rejects(llamar('mis_vacaciones', { desde: mas(pedida, 2), hasta: pedida }, q), falloIA(/anterior/));

  // Sin fecha de alta: no genera, y el simulador lo dice.
  const nueva = await h.fabrica.usuario({ nombre: 'Sinalta' });
  const n = await llamar('mis_vacaciones', {}, quienDe(nueva));
  assert.deepEqual([n.alta, n.generadas], [null, 0]);
  assert.match(n.aviso, /fecha de alta/);
  await assert.rejects(llamar('mis_vacaciones', { desde: pedida, hasta: mas(pedida, 4) }, quienDe(nueva)), falloIA(/fecha de alta/));

  // Quien no es de la oficina (aquí, un usuario bloqueado): un fallo legible.
  const fuera = await h.fabrica.usuario({ nombre: 'Bloqueado', estado: 'bloqueado' });
  await assert.rejects(llamar('mis_vacaciones', {}, quienDe(fuera)), falloIA(/no es de la oficina/));
}));
