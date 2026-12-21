// ============================================================
// LOS AVISOS DE CONTROL Y EN DIRECTO PARA TODOS (21/12/2026)
// ============================================================
// Camilo eligió: «no ha salido» a la media hora de su hora; en la campana, uno
// por conductor; al móvil, uno por tanda con el total; la espera larga, una por
// conductor. Y que En directo de Madrid se calcule una vez para todos. Lo que
// se prueba: las reglas (sin base, con un reloj fijo), que los avisos nacen y
// se cierran solos en la base de pruebas, que una sede que no se puede leer no
// cierra nada, y que En directo se comparte y se vacía al apuntar. Datos
// inventados.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

const R = require('../services/flotaViva/repartoTurnos');
const avisos = require('../services/avisos');
const control = require('../modules/Control/control.service');
const A = require('../modules/Control/avisosControl');

const D = '2026-12-15';
const t = (fecha, hhmm) => { const [h, m] = hhmm.split(':').map(Number); return R.instante(fecha, h + m / 60); };
const MAD = A.SEDES.find(s => s.sede === 'madrid');
const fila = (extra) => ({ conductor: 'Persona', matriculas: ['1111TST'], cuadrante: 'C1', salida: 'no_salio', avisos: [], ...extra });
const directo = (porTurno, llamadas = {}) => ({ dia: D, hayCuadrante: true, hayActividad: true,
  porTurno: { dia: [], noche: [], todoturno: [], nn: [], ...porTurno }, llamadas });

// ── Sin base: las reglas ───────────────────────────────────────────────────

test('«no ha salido»: a la media hora de su hora y hasta que acaba su turno', () => {
  const d = directo({
    dia: [
      fila({ conductorId: 1, conductor: 'Uno' }),
      fila({ conductorId: 2, conductor: 'Dos', noSale: { etiqueta: 'Asuntos propios' } }),
      fila({ conductorId: 3, conductor: 'Tres' }),
      fila({ conductorId: 4, conductor: 'Cuatro', salida: 'salio' }),
      fila({ uuid: 'uuid-cinco', conductor: 'Cinco', sinFicha: true }),
    ],
    noche: [fila({ conductorId: 6, conductor: 'Seis' })],
  }, { 3: { n: 1, ultima: { at: new Date(t(D, '05:10')).toISOString(), resultado: 'No contesta' } } });

  assert.deepEqual(A.pendientesNoSalio(d, MAD, t(D, '05:29')), [], 'antes de las 05:30, nada');
  const a = A.pendientesNoSalio(d, MAD, t(D, '05:30'));
  assert.deepEqual(a.map(x => x.nombre), ['Uno', 'Cinco'], 'ni con «No saldrá», ni llamado, ni el que salió');
  assert.equal(a[0].origenId, 'madrid|20261215|d|c1');
  assert.equal(a[1].origenId, 'madrid|20261215|d|uuuid-cinco');
  assert.equal(a[0].titulo, 'Uno no ha salido');
  assert.match(a[0].texto, /Madrid · turno de día · 1111TST · C1\. Le tocaba desde las 05:00\./);
  assert.match(a[1].texto, /no tiene ficha/);
  assert.equal(a[0].caducaAt.getTime(), t(D, '17:00'), 'caduca al acabar su turno');
  assert.equal(a.every(x => x.origenId.length <= 64), true, 'cabe en origen_id');

  // La noche, desde las 17:30; el día ya acabó a las 17:00.
  assert.deepEqual(A.pendientesNoSalio(d, MAD, t(D, '17:20')), []);
  assert.deepEqual(A.pendientesNoSalio(d, MAD, t(D, '17:30')).map(x => x.nombre), ['Seis']);
  // A las 03:00 la jornada sigue siendo la de ayer: la noche sigue viva.
  assert.deepEqual(A.pendientesNoSalio(d, MAD, t(R.sumarDias(D, 1), '03:00')).map(x => x.nombre), ['Seis']);
  // Una llamada de ANTES de su turno no cuenta.
  const antes = directo({ dia: [fila({ conductorId: 7, conductor: 'Siete' })] },
    { 7: { n: 1, ultima: { at: new Date(t(D, '04:00')).toISOString() } } });
  assert.deepEqual(A.pendientesNoSalio(antes, MAD, t(D, '06:00')).map(x => x.nombre), ['Siete']);
});

test('«no ha salido» se cierra solo y dice por qué', () => {
  const ahora = t(D, '09:00');
  const d = directo({
    dia: [
      fila({ conductorId: 1, salida: 'conectado' }),
      fila({ conductorId: 2, noSale: { etiqueta: 'Baja médica justificada', quien: 'Ana' } }),
      fila({ conductorId: 3 }),
      fila({ conductorId: 4 }),
    ],
  }, { 3: { n: 1, ultima: { at: new Date(t(D, '08:40')).toISOString(), resultado: 'Confirma que sale ya', quien: 'Luis' } } });
  const m = A.comoAcaboNoSalio(['madrid|20261215|d|c1', 'madrid|20261215|d|c2', 'madrid|20261215|d|c3',
    'madrid|20261215|d|c4', 'madrid|20261215|d|c9', 'madrid|20261214|n|c5'], d, ahora);
  assert.deepEqual(m.get('madrid|20261215|d|c1'), { estado: 'resuelto', nota: 'Ya ha salido' });
  assert.deepEqual(m.get('madrid|20261215|d|c2'), { estado: 'resuelto', nota: 'No saldrá: Baja médica justificada (Ana)' });
  assert.deepEqual(m.get('madrid|20261215|d|c3'), { estado: 'resuelto', nota: 'Se le llamó a las 08:40: Confirma que sale ya (Luis)' });
  assert.deepEqual(m.get('madrid|20261215|d|c9'), { estado: 'anulado', nota: 'Ya no está en el plan de hoy' });
  assert.deepEqual(m.get('madrid|20261215|d|c5'), undefined);
  assert.deepEqual(m.get('madrid|20261214|n|c5'), { estado: 'caducado', nota: 'Terminó la jornada' });
  // Sin nada y con el turno acabado: caduca.
  assert.deepEqual(A.comoAcaboNoSalio(['madrid|20261215|d|c4'], d, t(D, '17:05')).get('madrid|20261215|d|c4'),
    { estado: 'caducado', nota: 'Terminó su turno sin salir' });
});

test('la espera larga: una por espera, hasta que se contesta o acaba', () => {
  const desde = new Date(t(D, '10:00')).toISOString();
  const espera = { codigo: 'espera_larga', tono: 'error', etq: 'En espera · 45 min', detalle: 'Lleva 45 min…', desde };
  const d = directo({
    dia: [fila({ conductorId: 1, conductor: 'Uno', salida: 'conectado', avisos: [espera] })],
    nn: [fila({ uuid: 'uuid-nn', conductor: 'Suelto', avisos: [espera] }),
      fila({ conductorId: 2, conductor: 'Dos', avisos: [espera] })],
  }, { 2: { n: 1, alertas: { espera_larga: { at: new Date(t(D, '10:40')).toISOString(), comentario: 'Zona parada' } } } });
  const p = A.pendientesEspera(d, MAD);
  const seg = Math.floor(t(D, '10:00') / 1000);
  assert.deepEqual(p.map(x => x.origenId), [`madrid|c1|${seg}`, `madrid|uuuid-nn|${seg}`], 'la contestada ya no');
  assert.equal(p[0].titulo, 'Uno: En espera · 45 min');
  assert.equal(p[0].texto, 'Madrid · Lleva 45 min…');

  // Una respuesta de ANTES de esta espera no la cierra.
  const vieja = directo({ dia: [fila({ conductorId: 2, conductor: 'Dos', avisos: [espera] })] },
    { 2: { n: 1, alertas: { espera_larga: { at: new Date(t(D, '09:00')).toISOString(), comentario: 'Otra' } } } });
  assert.equal(A.pendientesEspera(vieja, MAD).length, 1);

  const m = A.comoAcaboEspera([`madrid|c2|${seg}`, `madrid|c1|${seg - 600}`], d);
  assert.deepEqual(m.get(`madrid|c2|${seg}`), { estado: 'resuelto', nota: 'Contestada en la llamada: «Zona parada»' });
  assert.deepEqual(m.get(`madrid|c1|${seg - 600}`), { estado: 'resuelto', nota: 'Ya no está en espera' });
});

test('al móvil, uno por tanda: el total del turno y quiénes son los nuevos', () => {
  assert.equal(A.nombres(['A']), 'A');
  assert.equal(A.nombres(['A', 'B']), 'A y B');
  assert.equal(A.nombres(['A', 'B', 'C']), 'A, B y C');
  assert.equal(A.nombres(['A', 'B', 'C', 'D', 'E']), 'A, B, C y 2 más');
  const m = A.textoMovil(MAD, 'dia', [{ nombre: 'Uno' }, { nombre: 'Dos' }], 6);
  assert.deepEqual(m, { titulo: 'Madrid · día: 6 sin salir', cuerpo: 'Nuevos: Uno y Dos', url: '/control',
    etiqueta: 'control-no-salio-madrid-dia', urgente: true });
  assert.equal(A.textoMovil(MAD, 'noche', [{ nombre: 'Uno' }], 1).cuerpo, 'Uno', 'si son todos, sin «Nuevos»');
});

// ── Con la base de pruebas ──────────────────────────────────────────────────

test('los avisos nacen en la campana de Control y se cierran solos; una sede sin leer no cierra nada', () => conBase(async ({ consulta }) => {
  const tipo = A.tipoNoSalio(MAD);
  const deVerdad = MAD.directo;
  // Con la hora fijada: el día D a las 09:00, en su turno de día.
  A._conReloj(() => t(D, '09:00'));
  const conTurno = filas => ({ dia: filas, noche: [], todoturno: [], nn: [] });
  const vivo = { dia: D, hayCuadrante: true, hayActividad: true, llamadas: {},
    porTurno: conTurno([fila({ conductorId: 901, conductor: 'Uno Pruebas' })]) };
  try {
    MAD.directo = async () => vivo;
    const r = await avisos.sincronizar(tipo);
    assert.equal(r.emitidos, 1);
    assert.deepEqual(r.nuevos.map(x => x.nombre), ['Uno Pruebas'], 'el repaso dice cuáles son nuevos');
    const a = (await consulta(`SELECT estado, area_codigo, titulo, urgente FROM aviso WHERE tipo = $1`, [tipo])).rows;
    assert.deepEqual(a, [{ estado: 'abierto', area_codigo: 'control', titulo: 'Uno Pruebas no ha salido', urgente: false }]);
    assert.equal((await avisos.sincronizar(tipo)).emitidos, 0, 'no se repite');

    // Sin poder leer En directo, no se repasa: el aviso sigue abierto.
    MAD.directo = async () => ({ ...vivo, hayCuadrante: false, porTurno: conTurno([]) });
    await assert.rejects(() => avisos.sincronizar(tipo), /no ha salido entero/);
    assert.equal((await consulta(`SELECT estado FROM aviso WHERE tipo = $1`, [tipo])).rows[0].estado, 'abierto');

    // Sale: se cierra solo, con el porqué.
    MAD.directo = async () => ({ ...vivo, porTurno: conTurno([fila({ conductorId: 901, salida: 'conectado' })]) });
    assert.equal((await avisos.sincronizar(tipo)).cerrados, 1);
    assert.deepEqual((await consulta(`SELECT estado, nota FROM aviso WHERE tipo = $1`, [tipo])).rows,
      [{ estado: 'resuelto', nota: 'Ya ha salido' }]);
  } finally {
    MAD.directo = deVerdad;
    A._conReloj(null);
  }
}));

test('En directo de Madrid: una lectura para todos, y lo que se apunta la vacía', () => conBase(async ({ fabrica }) => {
  control._olvidarDirecto();
  const dia = '2026-12-10';
  const a = await control.directo({ dia });
  const [b, c] = await Promise.all([control.directo({ dia }), control.directo({ dia })]);
  assert.equal(a, b, 'la segunda pantalla recibe la misma lectura');
  assert.equal(b, c);
  // Con un dato más viejo de lo que se acepta, se vuelve a leer.
  assert.notEqual(await control.directo({ dia }, { maxEdadMs: 0 }), a);

  const u = await fabrica.usuario();
  const p = await fabrica.conductor({ nombre: 'Llamado Pruebas' });
  const antes = await control.directo({ dia });
  await control.apuntarLlamada({ conductorId: p.id, resultado: 'No contesta', dia }, { id: u.id, nombre: 'Pruebas' }, u.id);
  const despues = await control.directo({ dia });
  assert.notEqual(despues, antes, 'después de apuntar, se lee de nuevo');
  assert.equal(despues.llamadas[String(p.id)].n, 1, 'y ya trae la llamada');
  control._olvidarDirecto();
}));
