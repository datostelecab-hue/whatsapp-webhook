// ============================================================
// LAS LLAMADAS Y EL «NO SALDRÁ» LLEVAN SU SEDE (db/335, 21/12/2026)
// ============================================================
// El Control de Barcelona apunta en las mismas tablas que el de Madrid. Lo que
// se prueba: lo de una sede no sale en las lecturas de la otra; Madrid, sin
// pasar sede, sigue siendo Madrid; el «De baja en la empresa» de Barcelona sale
// de su contrato; y entre subir el código y aplicar db/335 Madrid funciona como
// siempre y Barcelona no puede apuntar. Datos inventados.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

const llamadas = require('../services/repo/llamadas');
const columnas = require('../services/repo/columnas');
const marcas = require('../modules/Control/marcas.repo');
const historico = require('../modules/Control/historico.repo');
const control = require('../modules/Control/control.service');

const DIA = '2026-12-20';
const AYER = '2026-12-19';
const FALTA = 'Falta aplicar db/335: las llamadas y el «No saldrá» de otra sede no se pueden apuntar todavía.';

/** Una ficha de Barcelona con su contrato en la sede (abierto, o cerrado en `baja`). */
async function deBarcelona(consulta, { nombre = 'Bea Pruebas Bcn', alta = '2026-10-01', baja = null } = {}) {
  const id = Number((await consulta(
    `INSERT INTO conductor (nombre, nombre_bolt, sede) VALUES ($1, $1, 'barcelona') RETURNING id`, [nombre])).rows[0].id);
  await consulta(
    `INSERT INTO sede_contrato (sede, conductor_id, tipo, alta, baja, causa_baja, origen)
     VALUES ('barcelona', $1, 'propia', $2, $3, $4, 'manual')`,
    [id, alta, baja, baja ? 'voluntaria' : null]);
  return id;
}

/**
 * Finge que falta db/335: columnas.hay dice que no hay `sede` en las dos tablas.
 * Sin tocar el esquema (21/12/2026): un ALTER TABLE … DROP COLUMN en la base de
 * pruebas compartida se interbloqueaba con los otros ficheros que corren a la
 * vez. Sin la columna, el código no la nombra, así que corre igual contra la
 * tabla que sí la tiene. Devuelve con qué dejarlo como estaba.
 */
function sinDb335() {
  const deVerdad = columnas.hay;
  columnas.hay = async (tabla, columna) =>
    (columna === 'sede' && ['llamada_seguimiento', 'control_no_sale'].includes(tabla)) ? false : deVerdad(tabla, columna);
  columnas._olvidar();
  return () => { columnas.hay = deVerdad; columnas._olvidar(); };
}

/** La ventana del Call Center: la última hora (las llamadas de la prueba se crean ahora). */
const ventana = extra => ({ desde: Math.floor(Date.now() / 1000) - 3600, ...extra });
const ids = filas => filas.map(x => String(x.conductorId));

test('una llamada de Barcelona no sale en las lecturas de Madrid, y al revés', () => conBase(async ({ consulta, fabrica }) => {
  columnas._olvidar();
  const u = await fabrica.usuario();
  const mad = String((await fabrica.conductor({ nombre: 'Mario Pruebas' })).id);
  const bcn = String(await deBarcelona(consulta));

  await llamadas.registrar({ conductorId: mad, dia: DIA, turno: 'dia', resultado: 'No contesta', usuarioId: u.id });
  await llamadas.registrar({ conductorId: bcn, dia: DIA, turno: 'dia', resultado: 'Buzón', usuarioId: u.id, sede: 'barcelona',
    alertas: [{ codigo: 'no_sale', etiqueta: 'No ha salido', comentario: 'Dice que llega tarde' }] });

  const sedes = (await consulta(`SELECT conductor_id::text AS c, sede FROM llamada_seguimiento WHERE dia_operativo = $1`, [DIA])).rows;
  assert.deepEqual(Object.fromEntries(sedes.map(x => [x.c, x.sede])), { [mad]: 'madrid', [bcn]: 'barcelona' },
    'sin sede, la llamada es de Madrid');

  // Madrid, sin pasar sede: solo la suya.
  assert.deepEqual(ids((await llamadas.listar({ desde: DIA, hasta: DIA })).llamadas), [mad]);
  assert.deepEqual(ids(await llamadas.paraCallCenter(ventana())), [mad]);
  assert.deepEqual(Object.keys(await llamadas.resumenHoy(DIA)), [mad]);
  const em = await llamadas.estadisticasHoy(DIA);
  assert.equal(em.total.llamadas, 1);
  assert.equal(em.total.conductores, 1);
  assert.deepEqual(ids(await historico.llamadasDelDia(DIA)), [mad], 'el Histórico es de Madrid');
  assert.deepEqual(Object.keys(await control.llamadasDelDia(DIA)), [mad]);

  // Barcelona, con su sede: solo la suya, con su respuesta a la alerta.
  assert.deepEqual(ids((await llamadas.listar({ desde: DIA, hasta: DIA, sede: 'barcelona' })).llamadas), [bcn]);
  assert.deepEqual(ids(await llamadas.paraCallCenter(ventana({ sede: 'barcelona' }))), [bcn]);
  const rb = await llamadas.resumenHoy(DIA, { sede: 'barcelona' });
  assert.deepEqual(Object.keys(rb), [bcn]);
  assert.equal(rb[bcn].ultima.resultado, 'Buzón');
  assert.ok(rb[bcn].alertas.no_sale, 'la respuesta a la alerta va con su llamada');
  assert.deepEqual(Object.keys(await llamadas.resumenHoy(DIA)).includes(bcn), false);
  const eb = await llamadas.estadisticasHoy(DIA, 'dia', { sede: 'barcelona' });
  assert.equal(eb.total.llamadas, 1);
  assert.deepEqual(Object.keys(await control.llamadasDelDia(DIA, { sede: 'barcelona' })), [bcn]);

  // La historia de UNA persona no se filtra: la abren los dos Controles.
  assert.deepEqual(ids(await llamadas.paraCallCenter({ conductorId: bcn })), [bcn]);
  assert.equal((await llamadas.delDia(bcn, DIA)).llamadas.length, 1);
}));

test('apuntar por el servicio lleva la sede; sin ella, Madrid', () => conBase(async ({ consulta, fabrica }) => {
  columnas._olvidar();
  const u = await fabrica.usuario();
  const mad = (await fabrica.conductor()).id;
  const bcn = await deBarcelona(consulta);
  await control.apuntarLlamada({ conductorId: mad, dia: DIA, resultado: 'No contesta' }, { id: u.id });
  await control.apuntarLlamada({ conductorId: bcn, dia: DIA, resultado: 'Buzón' }, { id: u.id }, null, { sede: 'barcelona' });
  const r = (await consulta(`SELECT conductor_id::int AS c, sede FROM llamada_seguimiento WHERE dia_operativo = $1 ORDER BY id`, [DIA])).rows;
  assert.deepEqual(r, [{ c: mad, sede: 'madrid' }, { c: bcn, sede: 'barcelona' }]);
}));

test('un «No saldrá» de Barcelona no sale en Madrid, y al revés; sin sede, Madrid', () => conBase(async ({ consulta, fabrica }) => {
  columnas._olvidar();
  const u = await fabrica.usuario();
  const mad = (await fabrica.conductor()).id;
  const bcn = await deBarcelona(consulta);

  await marcas.marcarNoSale({ conductorId: mad, dia: DIA, motivo: 'asuntos_propios', comentario: 'Tiene un juicio', usuarioId: u.id });
  await control.marcarNoSale({ conductorId: bcn, dia: DIA, motivo: 'caso_especifico', comentario: 'Coche en el taller' },
    { id: u.id }, null, { sede: 'barcelona' });

  const sedes = (await consulta(`SELECT conductor_id::int AS c, sede FROM control_no_sale WHERE dia_operativo = $1 ORDER BY id`, [DIA])).rows;
  assert.deepEqual(sedes, [{ c: mad, sede: 'madrid' }, { c: bcn, sede: 'barcelona' }]);

  const m = await marcas.delDia(DIA);
  assert.ok(m.noSale.has(String(mad)));
  assert.equal(m.noSale.has(String(bcn)), false, 'el de Barcelona no sale en Madrid');
  const b = await control.marcasDelDia(DIA, { sede: 'barcelona' });
  assert.ok(b.noSale.has(String(bcn)));
  assert.equal(b.noSale.has(String(mad)), false, 'el de Madrid no sale en Barcelona');
  assert.equal(b.noSale.get(String(bcn)).etiqueta, 'Caso específico');

  // La traza por Slack es solo de Madrid.
  await marcas.marcarSlack({ conductorId: bcn, dia: DIA, canales: ['11-control-de-trafico'], usuarioId: u.id });
  assert.equal((await marcas.delDia(DIA, { sede: 'barcelona' })).slack.size, 0);
  assert.ok((await marcas.delDia(DIA)).slack.has(String(bcn)));

  // Barcelona no quita el «No saldrá» de Madrid; el suyo, sí.
  assert.equal((await control.quitarNoSale({ conductorId: mad, dia: DIA }, { id: u.id }, null, { sede: 'barcelona' })).quitados, 0);
  assert.ok((await marcas.delDia(DIA)).noSale.has(String(mad)));
  assert.equal((await control.quitarNoSale({ conductorId: bcn, dia: DIA }, { id: u.id }, null, { sede: 'barcelona' })).quitados, 1);
  assert.equal((await control.marcasDelDia(DIA, { sede: 'barcelona' })).noSale.has(String(bcn)), false);
}));

test('el «De baja en la empresa» de Barcelona sale de su contrato en la sede', () => conBase(async ({ consulta, fabrica }) => {
  columnas._olvidar();
  const dadaDeBaja = await deBarcelona(consulta, { nombre: 'Baja Pruebas Bcn', baja: AYER });
  const deAlta = await deBarcelona(consulta, { nombre: 'Alta Pruebas Bcn' });
  const mad = await fabrica.conductor({ baja: AYER });

  const b = await marcas.delDia(DIA, { sede: 'barcelona' });
  const auto = b.noSale.get(String(dadaDeBaja));
  assert.ok(auto, 'su contrato cerró ayer: lleva el «No saldrá» automático');
  assert.equal(auto.automatica, true);
  assert.equal(auto.motivo, 'baja_empresa');
  assert.equal(auto.quien, '');
  assert.match(auto.comentario, /19\/12\/2026/);
  assert.equal(b.noSale.has(String(deAlta)), false, 'con el contrato abierto, no');
  assert.equal(b.noSale.has(String(mad.id)), false, 'la baja de Madrid no sale en Barcelona');

  const m = await marcas.delDia(DIA);
  assert.ok(m.noSale.has(String(mad.id)), 'en Madrid, la de siempre');
  assert.equal(m.noSale.has(String(dadaDeBaja)), false, 'la de Barcelona no sale en Madrid');

  // Como en Madrid, el día de la baja ya cuenta; la víspera, no.
  assert.ok((await marcas.delDia(AYER, { sede: 'barcelona' })).noSale.has(String(dadaDeBaja)));
  assert.equal((await marcas.delDia('2026-12-18', { sede: 'barcelona' })).noSale.has(String(dadaDeBaja)), false);
}));

test('sin db/335: Madrid lee y escribe como siempre; otra sede lee vacío y no apunta', () => conBase(async ({ consulta, fabrica }) => {
  const restaurar = sinDb335();
  try {
    const u = await fabrica.usuario();
    const mad = (await fabrica.conductor()).id;
    const bcn = await deBarcelona(consulta, { nombre: 'Sin Columna Bcn', baja: AYER });

    assert.equal(llamadas.FALTA_DB335, FALTA);

    // Madrid escribe y lee.
    await llamadas.registrar({ conductorId: mad, dia: DIA, resultado: 'No contesta', usuarioId: u.id });
    await control.marcarNoSale({ conductorId: mad, dia: DIA, motivo: 'asuntos_propios', comentario: 'Tiene un juicio' }, { id: u.id });
    assert.deepEqual(ids((await llamadas.listar({ desde: DIA, hasta: DIA })).llamadas), [String(mad)]);
    assert.deepEqual(ids(await llamadas.paraCallCenter(ventana())), [String(mad)]);
    assert.deepEqual(Object.keys(await llamadas.resumenHoy(DIA)), [String(mad)]);
    assert.equal((await llamadas.estadisticasHoy(DIA)).total.llamadas, 1);
    assert.deepEqual(ids(await historico.llamadasDelDia(DIA)), [String(mad)]);
    assert.ok((await marcas.delDia(DIA)).noSale.has(String(mad)));
    assert.equal((await control.quitarNoSale({ conductorId: mad, dia: DIA }, { id: u.id })).quitados, 1);

    // Otra sede lee vacío (menos la baja automática, que sale de su contrato)...
    assert.deepEqual((await llamadas.listar({ desde: DIA, hasta: DIA, sede: 'barcelona' })).llamadas, []);
    assert.deepEqual(await llamadas.paraCallCenter(ventana({ sede: 'barcelona' })), []);
    assert.deepEqual(await llamadas.resumenHoy(DIA, { sede: 'barcelona' }), {});
    assert.equal((await llamadas.estadisticasHoy(DIA, undefined, { sede: 'barcelona' })).total.llamadas, 0);
    const b = await marcas.delDia(DIA, { sede: 'barcelona' });
    assert.deepEqual([...b.noSale.keys()], [String(bcn)]);
    assert.equal(b.noSale.get(String(bcn)).automatica, true);

    // ... y al escribir, el aviso.
    await assert.rejects(llamadas.registrar({ conductorId: bcn, dia: DIA, resultado: 'Buzón', sede: 'barcelona' }), { message: FALTA });
    await assert.rejects(control.apuntarLlamada({ conductorId: bcn, dia: DIA }, { id: u.id }, null, { sede: 'barcelona' }), { message: FALTA });
    await assert.rejects(marcas.marcarNoSale({ conductorId: bcn, dia: DIA, motivo: 'caso_especifico', comentario: 'Coche en el taller', sede: 'barcelona' }),
      { message: FALTA });
    await assert.rejects(control.marcarNoSale({ conductorId: bcn, dia: DIA, motivo: 'caso_especifico', comentario: 'Coche en el taller' },
      { id: u.id }, null, { sede: 'barcelona' }), { message: FALTA });
    await assert.rejects(control.quitarNoSale({ conductorId: bcn, dia: DIA }, { id: u.id }, null, { sede: 'barcelona' }), { message: FALTA });
  } finally {
    // Lo que se recordó sin la columna no puede pasar a la prueba siguiente.
    restaurar();
  }
}));

test('una ficha de Madrid con cuenta en Barcelona: cada Control marca y quita SU «No saldrá»', () => conBase(async ({ fabrica }) => {
  columnas._olvidar();
  const u = await fabrica.usuario();
  // Una sola ficha, de Madrid; lo que importa es que los dos Controles apuntan a ella.
  const cid = (await fabrica.conductor({ nombre: 'Doble Pruebas' })).id;
  const k = String(cid);
  const deMadrid = async () => (await control.marcasDelDia(DIA)).noSale.get(k);
  const deBcn = async () => (await control.marcasDelDia(DIA, { sede: 'barcelona' })).noSale.get(k);
  const enBcn = { sede: 'barcelona' };

  // Madrid apunta y Barcelona apunta encima: siguen los dos.
  await control.marcarNoSale({ conductorId: cid, dia: DIA, motivo: 'asuntos_propios', comentario: 'Tiene un juicio' }, { id: u.id });
  await control.marcarNoSale({ conductorId: cid, dia: DIA, motivo: 'caso_especifico', comentario: 'Coche en el taller' }, { id: u.id }, null, enBcn);
  assert.equal((await deMadrid()).etiqueta, 'Asuntos propios', 'apuntar en Barcelona no anula el de Madrid');
  assert.equal((await deBcn()).etiqueta, 'Caso específico');

  // Madrid vuelve a apuntar: sustituye el suyo y deja el de Barcelona.
  await control.marcarNoSale({ conductorId: cid, dia: DIA, motivo: 'error_planificacion', comentario: 'No le tocaba hoy' }, { id: u.id });
  assert.equal((await deMadrid()).etiqueta, 'Error de planificación');
  assert.equal((await deBcn()).etiqueta, 'Caso específico', 'apuntar en Madrid no anula el de Barcelona');

  // Quitar en Madrid quita solo el de Madrid, y al revés.
  assert.equal((await control.quitarNoSale({ conductorId: cid, dia: DIA }, { id: u.id })).quitados, 1);
  assert.equal(await deMadrid(), undefined);
  assert.ok(await deBcn(), 'quitar en Madrid no quita el de Barcelona');
  await control.marcarNoSale({ conductorId: cid, dia: DIA, motivo: 'asuntos_propios', comentario: 'Tiene un juicio' }, { id: u.id });
  assert.equal((await control.quitarNoSale({ conductorId: cid, dia: DIA }, { id: u.id }, null, enBcn)).quitados, 1);
  assert.equal(await deBcn(), undefined);
  assert.equal((await deMadrid()).etiqueta, 'Asuntos propios', 'quitar en Barcelona no quita el de Madrid');
}));
