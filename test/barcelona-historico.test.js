// ============================================================
// EL HISTÓRICO DE BARCELONA (21/12/2026)
// ============================================================
// Camilo eligió el parte de cada día como el de Madrid, con sus descargas en
// Excel y PDF. Es la misma cuenta (historico.service.armar) con el «En directo»
// de Barcelona de ese día y sus llamadas. Lo que se prueba: el parte de un día
// cerrado (sus filas, quién no salió, sus horas —las del directo y las del
// reporte—, sus llamadas con lo contestado a cada alerta y su «No saldrá»), que
// lo de Madrid no sale en Barcelona y al revés, que lo que Barcelona no tiene no
// sale, el Excel y el PDF, las rutas y las llaves. Datos inventados.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');

const ctl = require('../modules/Barcelona/control.service');
const C = require('../modules/Barcelona/barcelona.control');
const bcn = require('../modules/Barcelona/barcelona.service');
const control = require('../modules/Control/control.service');
const historicoRepo = require('../modules/Control/historico.repo');
const columnas = require('../services/repo/columnas');
const permisos = require('../services/permisos');

const DIA = '2026-11-10';   // martes, ya cerrado
const EMPRESA_BCN = 329430;
const NO_LLEGO = { codigo: 'no_llego', etiqueta: 'No llegó a su jornada', comentario: 'Dice que se quedó dormido' };

// ── Sin base: las llaves y lo que se le pasa a la pantalla ─────────────────

test('las llaves: el Histórico de Barcelona y sus descargas son los de Madrid', () => {
  for (const ruta of ['/historico', '/api/historico', '/historico/excel', '/historico/pdf']) {
    assert.equal(permisos.claveDeRuta('/barcelona/control' + ruta, 'GET'), permisos.claveDeRuta('/control' + ruta, 'GET'), ruta);
    assert.equal(permisos.claveDeRuta('/barcelona/control' + ruta, 'GET'), '/control/historico', ruta);
  }
  const p = ctl.paraElHistorico();
  assert.equal(p.base, '/barcelona/control');
  assert.equal(p.sedeNombre, 'Barcelona');
  assert.deepEqual(p.puede, { j: false, slack: false, km: false, rechazos: false, trazos: false, franjas: false, sinConductor: false });
  assert.deepEqual(p.pestanasNav, ['directo', 'historico']);
  assert.match(p.hoy, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(ctl.paraLaPantalla().pestanasNav, ['directo', 'historico'], 'En directo enseña también la pestaña del Histórico');
});

test('la vista pregunta a su base: Madrid, como siempre; Barcelona, con la suya y sin lo que no tiene', () => {
  const ejs = require('ejs');
  const fichero = path.join(__dirname, '..', 'modules', 'Control', 'vistas', 'controlHistorico.ejs');
  const fuente = fs.readFileSync(fichero, 'utf8');
  const comun = { json: v => JSON.stringify(v), est: r => r, v: 'x', nonce: 'n', hoy: DIA };
  const datosDe = html => JSON.parse(/id="datos-servidor">([\s\S]*?)<\/script>/.exec(html)[1]);
  const enlaces = html => [...html.matchAll(/href="([^"]+)"/g)].map(m => m[1]);

  const madrid = ejs.render(fuente, comun, { filename: fichero });
  assert.equal(datosDe(madrid).base, '/control');
  assert.equal(datosDe(madrid).puede.j, true);
  assert.ok(enlaces(madrid).includes('/control/km'), 'el menú de Madrid, entero');
  assert.match(madrid, /justificaciones aprobadas/);

  const barcelona = ejs.render(fuente, { ...comun, ...ctl.paraElHistorico() }, { filename: fichero });
  assert.equal(datosDe(barcelona).base, '/barcelona/control');
  assert.equal(datosDe(barcelona).puede.trazos, false);
  assert.deepEqual(enlaces(barcelona), ['/barcelona/control', '/barcelona/control/historico']);
  assert.match(barcelona, /Histórico · Barcelona/);
  assert.doesNotMatch(barcelona, /justificaciones aprobadas/, 'sin J no se habla de J');
});

// ── Con la base de pruebas ─────────────────────────────────────────────────

/**
 * Cuatro plazas de Barcelona ese día: una que salió (con ficha), una que salió
 * sin ficha, una que no salió (con ficha) y una que avisó (con ficha); y una
 * cuenta que rodó sin plaza. Todo inventado.
 */
async function sembrar(consulta) {
  const cuenta = (uuid, nombre, tel) => consulta(
    `INSERT INTO conductor_externo (sistema, externo_id, externo_nombre, externo_telefono, estado_externo, bolt_company_id)
     VALUES ('bolt', $1, $2, $3, 'active', $4)`, [uuid, nombre, tel, EMPRESA_BCN]);
  await cuenta('uuid-his-dia', 'Dia Historico Bcn', '+34600000021');
  await cuenta('uuid-his-noche', 'Noche Historico Bcn', '+34600000022');
  await cuenta('uuid-his-falta', 'Falta Historico Bcn', '+34600000023');
  await cuenta('uuid-his-avisa', 'Avisa Historico Bcn', '+34600000024');
  await cuenta('uuid-his-nn', 'Suelto Historico Bcn', '+34600000025');
  const plaza = (mat, turno, uuid) => consulta(
    `INSERT INTO sede_asignacion (sede, matricula, turno, driver_uuid, desde, rol) VALUES ('barcelona', $1, $2, $3, '2026-11-01', 'fijo')`,
    [mat, turno, uuid]);
  await plaza('HIS1111', 'dia', 'uuid-his-dia');
  await plaza('HIS2222', 'noche', 'uuid-his-noche');
  await plaza('HIS3333', 'dia', 'uuid-his-falta');
  await plaza('HIS4444', 'dia', 'uuid-his-avisa');
  const apunte = (uuid, estado, cuando) => consulta(
    `INSERT INTO sede_bolt_state_log (sede, company_id, driver_uuid, estado, ocurrido_at) VALUES ('barcelona', $1, $2, $3, $4)`,
    [EMPRESA_BCN, uuid, estado, cuando]);
  await apunte('uuid-his-dia', 'waiting_orders', `${DIA} 07:00+01`);
  await apunte('uuid-his-dia', 'has_order', `${DIA} 09:00+01`);
  await apunte('uuid-his-dia', 'busy', `${DIA} 12:00+01`);
  await apunte('uuid-his-dia', 'waiting_orders', `${DIA} 12:30+01`);
  await apunte('uuid-his-dia', 'offline', `${DIA} 15:30+01`);
  await apunte('uuid-his-noche', 'waiting_orders', `${DIA} 18:00+01`);
  await apunte('uuid-his-noche', 'offline', '2026-11-11 01:00+01');
  await apunte('uuid-his-nn', 'waiting_orders', `${DIA} 09:00+01`);
  await apunte('uuid-his-nn', 'offline', `${DIA} 11:00+01`);
  const ficha = async (nombre, uuid) => {
    const id = Number((await consulta(
      `INSERT INTO conductor (nombre, nombre_bolt, sede) VALUES ($1, $1, 'barcelona') RETURNING id`, [nombre])).rows[0].id);
    await consulta(`INSERT INTO sede_conductor_bolt (driver_uuid, sede, conductor_id) VALUES ($1, 'barcelona', $2)`, [uuid, id]);
    return id;
  };
  return {
    dia: await ficha('Ficha Dia Historico', 'uuid-his-dia'),
    falta: await ficha('Ficha Falta Historico', 'uuid-his-falta'),
    avisa: await ficha('Ficha Avisa Historico', 'uuid-his-avisa'),
  };
}

/** Lo de Barcelona y lo de Madrid de ese día: una llamada y un «No saldrá» en cada sede. */
async function apuntar(fichas, fabrica) {
  const u = await fabrica.usuario({ nombre: 'Agente Pruebas' });
  const mad = (await fabrica.conductor({ nombre: 'Mario Pruebas' })).id;
  await ctl.apuntarLlamada({ conductorId: fichas.falta, dia: DIA, turno: 'dia', resultado: 'No contesta', alertas: [NO_LLEGO] }, { id: u.id });
  await ctl.marcarNoSale({ conductorId: fichas.avisa, dia: DIA, turno: 'dia', motivo: 'caso_especifico', comentario: 'Coche en el taller' }, { id: u.id });
  await control.apuntarLlamada({ conductorId: mad, dia: DIA, resultado: 'Buzón' }, { id: u.id });
  await control.marcarNoSale({ conductorId: mad, dia: DIA, motivo: 'asuntos_propios', comentario: 'Tiene un juicio' }, { id: u.id });
  return { mad };
}

const fila = (p, cid) => p.conductores.find(c => c.conductorId === String(cid));

test('el parte de un día cerrado: sus filas, quién no salió, sus horas, sus llamadas y su «No saldrá»', () => conBase(async ({ consulta, fabrica }) => {
  ctl._olvidar();
  columnas._olvidar();
  const fichas = await sembrar(consulta);
  const { mad } = await apuntar(fichas, fabrica);
  const p = await ctl.historico(DIA);

  assert.equal(p.dia, DIA);
  assert.equal(p.sede, 'barcelona');
  assert.equal(p.sedeNombre, 'Barcelona');
  assert.equal(p.hayActividad, true);
  assert.deepEqual(p.puede, ctl.paraElHistorico().puede);

  const salio = fila(p, fichas.dia);
  assert.equal(salio.salida, 'salio');
  assert.equal(salio.turno, 'dia');
  assert.equal(salio.horasBolt, 8, '07:00→15:30 sin la media hora de descanso');
  assert.equal(salio.horasFirmes, 8, 'sin J, las que cuentan son las de BOLT');
  assert.ok(salio.primera instanceof Date, 'la primera conexión, una fecha como en Madrid');
  assert.deepEqual(salio.matriculas, ['HIS1111']);

  // La cuenta sin ficha también es del plan: sale, sin llamadas ni «No saldrá».
  const sinFicha = p.conductores.find(c => c.sinFicha);
  assert.ok(sinFicha, 'la plaza de una cuenta sin ficha sale en el parte');
  assert.equal(sinFicha.conductorId, '');
  assert.equal(sinFicha.turno, 'noche');
  assert.equal(sinFicha.salida, 'salio');

  // Quien no salió: la ausencia, su alerta y lo que contestó en la llamada.
  const falta = fila(p, fichas.falta);
  assert.equal(falta.salida, 'no_salio');
  assert.equal(falta.llamadas.length, 1);
  assert.equal(falta.llamadas[0].resultado, 'No contesta');
  assert.equal(falta.llamadas[0].agente, 'Agente Pruebas');
  const alerta = falta.alertas.find(a => a.codigo === 'no_llego');
  assert.ok(alerta, 'no salió: «No llegó a su jornada»');
  assert.equal(alerta.contestada, true);
  assert.deepEqual(alerta.respuestas.map(r => r.comentario), [NO_LLEGO.comentario]);

  // Quien avisó: su «No saldrá», y sin alerta de horas.
  const avisa = fila(p, fichas.avisa);
  assert.equal(avisa.noSale.etiqueta, 'Caso específico');
  assert.equal(avisa.noSale.comentario, 'Coche en el taller');
  assert.deepEqual(avisa.alertas, []);

  assert.equal(p.resumen.conductores, 4);
  assert.equal(p.resumen.noSalieron, 2);
  assert.equal(p.resumen.noSaldra, 1);
  assert.equal(p.resumen.llamadas, 1);
  assert.equal(p.resumen.sinAtender, 0);
  assert.deepEqual(p.agentes.map(a => [a.agente, a.llamadas]), [['Agente Pruebas', 1]]);
  assert.ok(p.sinPlan.some(n => n.horasBolt === 2 && n.situacion), 'el que rodó sin plaza');

  // Lo de Madrid no sale aquí.
  assert.equal(fila(p, mad), undefined);
  assert.ok(p.conductores.every(c => c.llamadas.every(l => l.conductorId !== String(mad))));

  // Lo que Barcelona no tiene va vacío: sin J, sin Slack, sin km, sin coches sin conductor.
  assert.deepEqual(p.sinConductor, { dia: [], noche: [] });
  assert.ok(p.conductores.every(c => !c.justificante && !c.slack && !c.km && !c.rechazos));
  assert.equal(p.resumen.jAprobadas + p.resumen.jPendientes + p.resumen.jRechazadas, 0);
}));

// Los cuatro fallos que salieron al validarlo (22/12/2026).

test('quien tiene plaza de día y de noche: dos filas, cada una con sus horas, su salida y sus llamadas', () => conBase(async ({ consulta, fabrica }) => {
  ctl._olvidar();
  columnas._olvidar();
  const fichas = await sembrar(consulta);
  // Quien no salió de día tiene también la noche del mismo coche, y esa sí la hizo.
  await consulta(`INSERT INTO sede_asignacion (sede, matricula, turno, driver_uuid, desde, rol)
    VALUES ('barcelona', 'HIS3333', 'noche', 'uuid-his-falta', '2026-11-01', 'fijo')`);
  await consulta(`INSERT INTO sede_bolt_state_log (sede, company_id, driver_uuid, estado, ocurrido_at) VALUES
    ('barcelona', $1, 'uuid-his-falta', 'waiting_orders', '${DIA} 18:00+01'), ('barcelona', $1, 'uuid-his-falta', 'offline', '${DIA} 23:00+01')`, [EMPRESA_BCN]);
  const u = await fabrica.usuario({ nombre: 'Agente Pruebas' });
  await ctl.apuntarLlamada({ conductorId: fichas.falta, dia: DIA, turno: 'dia', resultado: 'No contesta', alertas: [NO_LLEGO] }, { id: u.id });
  await ctl.apuntarLlamada({ conductorId: fichas.falta, dia: DIA, turno: 'noche', resultado: 'Va de camino' }, { id: u.id });
  await ctl.marcarNoSale({ conductorId: fichas.falta, dia: DIA, turno: 'dia', motivo: 'caso_especifico', comentario: 'Solo hará la noche' }, { id: u.id });

  const [p, rep] = await Promise.all([ctl.historico(DIA), bcn.reporte({ desde: DIA, hasta: DIA })]);
  const suyas = p.conductores.filter(c => c.conductorId === String(fichas.falta));
  assert.deepEqual(suyas.map(c => c.turno).sort(), ['dia', 'noche']);
  const de = t => suyas.find(c => c.turno === t);
  assert.equal(de('dia').salida, 'no_salio');
  assert.equal(de('dia').horasBolt, 0);
  assert.equal(de('noche').salida, 'salio');
  assert.equal(de('noche').horasBolt, 5);
  suyas.forEach(c => assert.equal(c.horasBolt, rep.filas.find(r => r.uuid === 'uuid-his-falta' && r.turno === c.turno).horas, 'las del reporte'));
  // Cada llamada, en su turno y una sola vez; el «No saldrá» es del día y cuenta una.
  assert.deepEqual(de('dia').llamadas.map(l => l.resultado), ['No contesta']);
  assert.deepEqual(de('noche').llamadas.map(l => l.resultado), ['Va de camino']);
  assert.equal(p.resumen.llamadas, 2);
  assert.equal(p.resumen.noSaldra, 1);
  assert.equal(p.resumen.noSaldraPorMotivo.reduce((n, m) => n + m.n, 0), 1);
  assert.equal(p.resumen.conductores, 5, 'las cinco plazas');

  const { resumen } = require('../modules/Control/historico.pdf');
  assert.ok(resumen(p, 'noche').salieron.some(c => c.conductorId === String(fichas.falta)), 'en el PDF de noche, salió');
  assert.ok(resumen(p, 'dia').noSaldran.some(c => c.conductorId === String(fichas.falta)), 'en el de día, avisó');
}));

test('las cuentas sin ficha: ni sin comentar ni sin llamar, en ninguna de las salidas', () => conBase(async ({ consulta }) => {
  ctl._olvidar();
  columnas._olvidar();
  await sembrar(consulta);
  // Dos cuentas sin ficha que no salieron.
  for (const n of [1, 2]) {
    await consulta(`INSERT INTO conductor_externo (sistema, externo_id, externo_nombre, externo_telefono, estado_externo, bolt_company_id)
      VALUES ('bolt', $1, $2, $3, 'active', $4)`, [`uuid-his-sf${n}`, `Sin Ficha ${n}`, `+3460000003${n}`, EMPRESA_BCN]);
    await consulta(`INSERT INTO sede_asignacion (sede, matricula, turno, driver_uuid, desde, rol) VALUES ('barcelona', $1, 'dia', $2, '2026-11-01', 'fijo')`,
      [`HSF${n}111`, `uuid-his-sf${n}`]);
  }
  const p = await ctl.historico(DIA);
  const faltan = p.conductores.filter(c => c.salida === 'no_salio');
  assert.equal(faltan.filter(c => c.sinFicha).length, 2);
  const a = p.alertas.find(x => x.codigo === 'no_llego');
  assert.equal(a.sinFicha, 3, 'esas dos y la de noche, que no llegó a su jornada');
  assert.equal(a.conductores, a.n, 'cada cuenta sin ficha es una persona');
  assert.equal(a.n - a.contestadas - a.sinFicha, p.resumen.sinAtender, 'el panel y la tarjeta dicen lo mismo');

  const pdf = require('../modules/Control/historico.pdf');
  const r = pdf.resumen(p, 'dia');
  assert.equal(r.ausenciasSinFicha, 2);
  assert.equal(r.alertasTotal - r.alertasAtendidas, p.resumen.sinAtender);
  assert.match(pdf.frase(r), /\(2 sin ficha\)/);

  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load((await ctl.historicoExcel({ dia: DIA })).bytes);
  const valores = [];
  wb.getWorksheet('Alertas').eachRow(x => { if (/^Sin Ficha/.test(x.getCell(1).value || '')) valores.push(x.values.includes('Sin ficha')); });
  assert.ok(valores.length >= 2 && valores.every(Boolean), 'en la hoja de Alertas, «Sin ficha» y no «NO»');
  // La primera conexión, en hora de Madrid.
  let hora = null;
  wb.getWorksheet('Conductores').eachRow(x => { if (x.getCell(1).value === 'Ficha Dia Historico') hora = x.values.includes('07:00'); });
  assert.equal(hora, true, 'la hora de la primera conexión, y no un instante');
}));

test('sin poder leer BOLT no hay parte: se dice, en vez de dar a todos por ausentes', () => conBase(async ({ consulta }) => {
  const repoBcn = require('../modules/Barcelona/barcelona.repo');
  const deVerdad = repoBcn.apuntesEntre;
  ctl._olvidar();
  columnas._olvidar();
  await sembrar(consulta);
  repoBcn.apuntesEntre = async () => { throw new Error('sin conexión (prueba)'); };
  try {
    await assert.rejects(ctl.historico(DIA), /No se ha podido leer la actividad de BOLT/);
    await assert.rejects(ctl.historicoExcel({ dia: DIA }), /No se ha podido leer la actividad de BOLT/);
    await assert.rejects(ctl.historicoPdf({ dia: DIA, turno: 'dia' }), /No se ha podido leer la actividad de BOLT/);
  } finally {
    repoBcn.apuntesEntre = deVerdad;
    ctl._olvidar();
  }
}));

test('las horas del parte son las del directo de ese día y las del reporte de horas', () => conBase(async ({ consulta, fabrica }) => {
  ctl._olvidar();
  columnas._olvidar();
  const fichas = await sembrar(consulta);
  await apuntar(fichas, fabrica);
  const [p, d, rep] = await Promise.all([ctl.historico(DIA), ctl.directo({ dia: DIA }), bcn.reporte({ desde: DIA, hasta: DIA })]);
  ['dia', 'noche'].forEach(t => d.porTurno[t].filter(f => (f.cuentas || []).some(u => u.startsWith('uuid-his-'))).forEach(f => {
    const c = f.conductorId ? fila(p, f.conductorId) : p.conductores.find(x => x.sinFicha && x.turno === t);
    assert.ok(c, `${t}: la fila del directo está en el parte`);
    assert.equal(c.horasBolt, Math.round(((f.actividad || {}).minutos || 0) / 6) / 10, `${t}: las horas del directo`);
    assert.equal(c.salida, f.salida);
  }));
  const mias = rep.filas.filter(r => r.uuid.startsWith('uuid-his-'));
  assert.equal(mias.length, 4, 'las cuatro plazas: también las que no rodaron, con 0 h');
  mias.forEach(r => {
    const f = d.porTurno[r.turno].find(x => x.cuentas.includes(r.uuid));
    const c = f.conductorId ? fila(p, f.conductorId) : p.conductores.find(x => x.sinFicha && x.turno === r.turno);
    assert.equal(c.horasBolt, r.horas, `${r.uuid}: las del reporte`);
  });
}));

test('lo de Barcelona no sale en el Histórico de Madrid, y al revés', () => conBase(async ({ consulta, fabrica }) => {
  ctl._olvidar();
  columnas._olvidar();
  const fichas = await sembrar(consulta);
  const { mad } = await apuntar(fichas, fabrica);
  assert.deepEqual((await historicoRepo.llamadasDelDia(DIA)).map(l => l.conductorId), [String(mad)], 'sin sede, Madrid');
  assert.deepEqual((await historicoRepo.llamadasDelDia(DIA, { sede: 'barcelona' })).map(l => l.conductorId), [String(fichas.falta)]);
  const m = await control.historico(DIA);
  assert.equal(m.resumen.llamadas, 1, 'Madrid cuenta solo la suya');
  assert.equal(m.puede, undefined, 'el parte de Madrid no lleva `puede`');
  assert.equal(m.sede, undefined, 'ni `sede`');
  assert.equal(fila(m, fichas.falta), undefined);
}));

test('sin db/335: Madrid lee sus llamadas como siempre y Barcelona ninguna', () => conBase(async ({ fabrica }) => {
  const deVerdad = columnas.hay;
  columnas.hay = async (tabla, columna) =>
    (columna === 'sede' && ['llamada_seguimiento', 'control_no_sale'].includes(tabla)) ? false : deVerdad(tabla, columna);
  try {
    columnas._olvidar();
    const u = await fabrica.usuario();
    const mad = (await fabrica.conductor()).id;
    await control.apuntarLlamada({ conductorId: mad, dia: DIA, resultado: 'Buzón' }, { id: u.id });
    assert.deepEqual((await historicoRepo.llamadasDelDia(DIA)).map(l => l.conductorId), [String(mad)]);
    assert.deepEqual(await historicoRepo.llamadasDelDia(DIA, { sede: 'barcelona' }), []);
  } finally {
    columnas.hay = deVerdad;
    columnas._olvidar();
  }
}));

test('el Excel y el PDF: se generan, con el nombre de la sede y sin lo que no tiene', () => conBase(async ({ consulta, fabrica }) => {
  ctl._olvidar();
  columnas._olvidar();
  const fichas = await sembrar(consulta);
  await apuntar(fichas, fabrica);
  const x = await ctl.historicoExcel({ dia: DIA });
  assert.equal(x.nombre, `control-historico-barcelona-${DIA}.xlsx`);
  assert.equal(Buffer.from(x.bytes).subarray(0, 2).toString(), 'PK', 'un xlsx es un zip');

  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(x.bytes);
  const hojas = wb.worksheets.map(w => w.name);
  assert.deepEqual(hojas, ['Resumen', 'Conductores', 'Llamadas', 'Alertas', 'Sin plan'], 'sin la hoja de Justificantes');
  const cabecera = nombre => {
    let c = null;
    wb.getWorksheet(nombre).eachRow(r => { if (!c && r.getCell(1).value === 'Conductor') c = r.values.slice(1); });
    return c;
  };
  const cond = cabecera('Conductores');
  assert.ok(cond.includes('h BOLT') && cond.includes('¿Salió?') && cond.includes('No saldrá · motivo'));
  ['Traza por Slack', 'h que cuentan', 'J', 'Km', 'Km fuera app', 'Ofertas', '% aceptados'].forEach(t =>
    assert.ok(!cond.includes(t), `sin la columna «${t}»`));
  assert.ok(!cabecera('Alertas').includes('Franja'));
  assert.ok(!cabecera('Sin plan').includes('Km en BOLT'));

  // Varios días: el «hasta» que no ha llegado es hoy, y el tope son 7.
  const varios = await ctl.historicoExcel({ desde: DIA, hasta: '2099-01-01' });
  assert.equal(varios.nombre, `control-historico-barcelona-${DIA}-a-2026-11-16.xlsx`);

  const p = await ctl.historicoPdf({ dia: DIA, turno: 'dia' });
  assert.equal(p.nombre, `informe-salidas-barcelona-${DIA}-turno-dia.pdf`);
  assert.equal(Buffer.from(p.bytes).subarray(0, 5).toString(), '%PDF-');
  const { PDFDocument } = require('pdf-lib');
  const doc = await PDFDocument.load(p.bytes);
  assert.match(doc.getTitle(), /Barcelona/);
}));

test('por HTTP: el parte, el Excel y el PDF de Barcelona; sin trazos; un día que no ha llegado es hoy', () => conBase(async ({ consulta, fabrica }) => {
  ctl._olvidar();
  columnas._olvidar();
  const fichas = await sembrar(consulta);
  await apuntar(fichas, fabrica);
  const u = await fabrica.usuario();
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.usuario = { id: u.id, nombre: 'Prueba' }; next(); });
  app.use('/barcelona', require('../modules/Barcelona/barcelona.controller'));
  const srv = http.createServer(app);
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${srv.address().port}/barcelona/control`;
  try {
    const p = await (await fetch(`${url}/api/historico?dia=${DIA}`)).json();
    assert.equal(p.status, 'ok');
    assert.equal(p.dia, DIA);
    assert.equal(p.sede, 'barcelona');
    assert.ok(p.conductores.some(c => c.conductorId === String(fichas.falta) && c.salida === 'no_salio'));

    const hoy = C.jornadaDe(Date.now());
    for (const q of ['dia=2099-01-01', 'dia=2026-13-45', 'dia[]=' + DIA]) {
      const r = await fetch(`${url}/api/historico?${q}`);
      assert.equal(r.status, 200, q);
      assert.equal((await r.json()).dia, hoy, `${q}: la jornada en curso`);
    }

    const x = await fetch(`${url}/historico/excel?dia=${DIA}`);
    assert.equal(x.status, 200);
    assert.match(x.headers.get('content-type'), /spreadsheetml/);
    assert.match(x.headers.get('content-disposition'), /control-historico-barcelona-2026-11-10\.xlsx/);
    assert.equal(Buffer.from(await x.arrayBuffer()).subarray(0, 2).toString(), 'PK');

    const pdf = await fetch(`${url}/historico/pdf?dia=${DIA}&turno=noche`);
    assert.equal(pdf.status, 200);
    assert.match(pdf.headers.get('content-type'), /pdf/);
    assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');

    // Los trazos son de Mapon: en Barcelona no hay ruta.
    assert.equal((await fetch(`${url}/api/trazos/${fichas.dia}?dia=${DIA}`)).status, 404);
  } finally {
    await new Promise(ok => srv.close(ok));
  }
}));
