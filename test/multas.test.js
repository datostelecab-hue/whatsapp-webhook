// ============================================================
// LAS MULTAS (ítems 10 y 11 de la hoja de ruta, db/313, 30/11/2026)
// ============================================================
// Los criterios de aceptación de Ignacio:
//   · una multa con 4 días hábiles para vencer queda urgente, con 24 horas hábiles;
//   · la multa atribuida aparece en el historial del conductor (ítem 9);
//   · una multa dentro de un turno con un solo conductor asignado propone ese conductor;
//   · una multa en un cambio de turno queda dudosa.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { fijarAhora } = require('./apoyo/reloj');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const sug = require('../modules/Administracion/multas.sugerencia');
const multas = require('../modules/Administracion/multas.service');
const expediente = require('../modules/Conductores/expediente.service');
const calendario = require('../services/calendario');
const tablero = require('../services/tablero');

const madrid = (dia, hora) => new Date(`${dia}T${hora}:00+01:00`);   // noviembre: hora de invierno

test('el turno de una hora, y el cambio de turno', () => {
  assert.deepEqual(sug.turnoDe(madrid('2026-11-12', '10:00')), { dia: '2026-11-12', turno: 'dia', cambio: false, minutosAlCambio: 300, cambioA: '05:00' });
  const t = sug.turnoDe(madrid('2026-11-12', '17:20'));
  assert.deepEqual([t.dia, t.turno, t.cambio, t.minutosAlCambio, t.cambioA], ['2026-11-12', 'noche', true, 20, '17:00']);
  // De madrugada es la noche de la víspera; a las 04:30, cerca del relevo de las 05:00.
  const m = sug.turnoDe(madrid('2026-11-12', '04:30'));
  assert.deepEqual([m.dia, m.turno, m.cambio, m.cambioA], ['2026-11-11', 'noche', true, '05:00']);
  assert.equal(sug.turnoDe(madrid('2026-11-12', '00:30')).cambio, false, 'a medianoche no hay relevo');
  assert.equal(sug.turnoDe(madrid('2026-11-12', '17:20'), { ventanaMin: 15 }).cambio, false, 'la ventana es un parámetro');
});

test('la sugerencia: uno solo propone; dos, ninguno o un cambio de turno, dudosa', () => {
  const turno = sug.turnoDe(madrid('2026-11-12', '10:00'));
  const ana = { conductorId: '1', nombre: 'Ana', rol: 'FIJO' };
  // Un solo conductor asignado en ese turno: lo propone (criterio de Ignacio).
  const uno = sug.decidir({ turno, cuadrante: [ana] });
  assert.equal(uno.dudosa, false);
  assert.equal(uno.propuesto.conductorId, '1');
  assert.equal(uno.titular.conductorId, '1');
  // Las tres fuentes de acuerdo: un candidato con tres pruebas.
  const tres = sug.decidir({ turno, cuadrante: [ana], bolt: { conductorId: '1', nombre: 'Ana', texto: 'BOLT' }, fichaje: { conductorId: '1', nombre: 'Ana', texto: 'fichó' } });
  assert.deepEqual([tres.dudosa, tres.candidatos.length, tres.candidatos[0].fuentes.length], [false, 1, 3]);
  // BOLT dice otra persona: dudosa, con los dos; el titular sigue siendo el planificado.
  const dos = sug.decidir({ turno, cuadrante: [ana], bolt: { conductorId: '2', nombre: 'Berta', texto: 'BOLT' } });
  assert.deepEqual([dos.dudosa, dos.candidatos.length, dos.propuesto, dos.titular.nombre], [true, 2, null, 'Ana']);
  assert.match(dos.motivo, /no dicen la misma persona/);
  // Nadie: dudosa, sin titular.
  const nadie = sug.decidir({ turno, boltNota: 'BOLT no tiene a nadie' });
  assert.deepEqual([nadie.dudosa, nadie.titular, nadie.notas], [true, null, ['BOLT no tiene a nadie']]);
  // En un cambio de turno, dudosa aunque haya uno solo (criterio de Ignacio).
  const cambio = sug.decidir({ turno: sug.turnoDe(madrid('2026-11-12', '16:50')), cuadrante: [ana] });
  assert.equal(cambio.dudosa, true);
  assert.match(cambio.motivo, /cambio de turno: a 10 min de las 17:00/);
});

test('los plazos: con 4 días hábiles es urgente, con 24 horas hábiles; si no, 5 y 10 días antes', () => conBase(async () => {
  const cal = await calendario.de('madrid');
  const p = { urgenteSi: 5, horasUrgente: 24, avisoDias: 10, identificarDias: 5 };
  const ahora = madrid('2026-11-16', '09:00');   // lunes
  const hoy = '2026-11-16';
  const limite = cal.sumarDiasHabiles(hoy, 4);
  const u = multas.plazos({ cal, hoy, ahora, limite, p });
  assert.deepEqual([u.urgente, u.quedan], [true, 4]);
  assert.equal(u.responderAntes.getTime(), cal.sumarHorasHabiles(ahora, 24).getTime());
  assert.equal(u.identificarAntes, calendario.partesMadrid(u.responderAntes).fecha);
  assert.equal(u.avisarDesde, null);
  const n = multas.plazos({ cal, hoy, ahora, limite: '2026-12-18', p });
  assert.deepEqual([n.urgente, n.responderAntes], [false, null]);
  assert.equal(n.identificarAntes, cal.restarDiasHabiles('2026-12-18', 5));
  assert.equal(n.avisarDesde, cal.restarDiasHabiles('2026-12-18', 10));
  // En plazo: hasta su día (o su hora, si es urgente).
  assert.equal(multas.enPlazo({ urgente: false, identificar_antes: '2026-11-20' }, madrid('2026-11-20', '17:00')), true);
  assert.equal(multas.enPlazo({ urgente: false, identificar_antes: '2026-11-20' }, madrid('2026-11-21', '10:00')), false);
}));

test('los datos que se suben se validan', () => {
  const base = { organismo: 'DGT', expediente: 'E-1', matricula: '1234 ABC', fecha: '2026-11-12', hora: '10:15', importe: '200,50', limite: '2026-12-20' };
  const d = multas.leerDatos(base);
  assert.deepEqual([d.matricula, d.importe, d.infraccionAt.toISOString()], ['1234ABC', 200.5, '2026-11-12T09:15:00.000Z']);
  assert.throws(() => multas.leerDatos({ ...base, hora: '25:00' }), /hora/);
  assert.throws(() => multas.leerDatos({ ...base, limite: '2026-11-01' }), /anterior a la infracción/);
  assert.throws(() => multas.leerDatos({ ...base, importe: 'mucho' }), /importe/);
});

const conLlaves = async (consulta, fabrica, nombre, claves) => {
  const u = await fabrica.usuario({ rol: 'oficina', nombre });
  for (const k of claves) await consulta(`INSERT INTO usuario_permiso (usuario_id, clave) VALUES ($1, $2)`, [u.id, k]);
  return { usuarioId: u.id, rol: 'oficina' };
};

test('subir, proponer al planificado, atribuir y verlo en su expediente; escalar y decidir', t => conBase(async ({ consulta, fabrica }) => {
  fijarAhora(t, '2026-11-16T09:00:00+01:00');
  const daiane = await conLlaves(consulta, fabrica, 'Daiane', ['/multas', '/multas/gestionar']);
  const ignacio = await conLlaves(consulta, fabrica, 'Ignacio', ['/multas', '/multas/escalado']);
  const ana = await fabrica.conductor({ nombre: 'ANA', apellidos: 'MULTADA' });
  const v = await fabrica.vehiculo({ matricula: '1111MLT' });
  const p = (await consulta('INSERT INTO plaza (vehiculo_id, slot) VALUES ($1, 0) RETURNING id', [v.id])).rows[0];   // el fijo de día
  await consulta('INSERT INTO asignacion (plaza_id, conductor_id, desde) VALUES ($1, $2, $3)', [p.id, ana.id, '2026-10-01']);

  // Dentro del turno de día, con una sola persona asignada: la propone.
  const datos = { organismo: 'DGT', expediente: 'MLT-001', matricula: '1111 MLT', fecha: '2026-11-12', hora: '10:00', importe: '200', limite: '2026-12-18' };
  await assert.rejects(multas.crear(datos, ignacio), e => e.status === 403);
  const r = await multas.crear(datos, daiane);
  assert.deepEqual([r.urgente, r.dudosa], [false, false]);
  let f = await multas.ficha(r.id, daiane);
  assert.equal(f.sugerencia.propuesto.conductorId, String(ana.id));
  assert.equal(f.estado, 'pendiente');
  await assert.rejects(multas.crear(datos, daiane), e => e.status === 409, 'la misma denuncia no entra dos veces');

  // Daiane la identifica: queda atribuida, en plazo, y en su expediente.
  await multas.atribuir(r.id, { conductorId: String(ana.id) }, daiane);
  f = await multas.ficha(r.id, daiane);
  assert.deepEqual([f.estado, f.resultado, f.en_plazo], ['atribuida', 'identificada', true]);
  assert.match(f.evidencia, /Cuadrante: Le tocaba este coche/);
  const exp = await expediente.deUno(String(ana.id), { usuarioId: daiane.usuarioId, rol: 'oficina' });
  const sec = exp.secciones.find(s => s.id === 'multas');
  assert.deepEqual([sec.datos.numero, sec.datos.importe], [1, 200]);

  // En un cambio de turno: dudosa. No se puede identificar: se escala.
  const r2 = await multas.crear({ ...datos, expediente: 'MLT-002', hora: '17:10' }, daiane);
  assert.equal(r2.dudosa, true);
  await assert.rejects(multas.escalar(r2.id, { motivo: 'no' }, daiane), /por qué/);
  await multas.escalar(r2.id, { motivo: 'Cambio de turno sin fichaje' }, daiane);
  await assert.rejects(multas.descarte(r2.id, {}, daiane), e => e.status === 403, 'por descarte decide Ignacio');
  // La noche no tiene a nadie en el cuadrante: no hay titular por descarte; Ignacio elige con evidencia.
  await assert.rejects(multas.descarte(r2.id, {}, ignacio), /titular/);
  await multas.atribuir(r2.id, { conductorId: String(ana.id), evidencia: 'Ella entregó el coche a las 17:30' }, ignacio);
  f = await multas.ficha(r2.id, ignacio);
  assert.deepEqual([f.estado, f.resultado, f.escalada_motivo], ['atribuida', 'identificada', 'Cambio de turno sin fichaje']);

  // Escalada dentro del turno de día: por descarte va al planificado.
  const r3 = await multas.crear({ ...datos, expediente: 'MLT-003', hora: '12:00' }, daiane);
  await multas.escalar(r3.id, { motivo: 'El conductor lo niega' }, daiane);
  const d = await multas.descarte(r3.id, { nota: 'Sin otra prueba' }, ignacio);
  assert.equal(d.conductor, 'MULTADA, ANA');
  f = await multas.ficha(r3.id, ignacio);
  assert.equal(f.resultado, 'descarte');
  assert.match(f.evidencia, /Planificado con este coche/);

  // Anular: no se borra.
  const r4 = await multas.crear({ ...datos, expediente: 'MLT-004' }, daiane);
  await multas.anular(r4.id, { motivo: 'Subida dos veces' }, daiane);
  assert.equal((await multas.ficha(r4.id, daiane)).estado, 'anulada');
  // Y con la anterior anulada, la misma denuncia puede volver a entrar.
  await multas.crear({ ...datos, expediente: 'MLT-004' }, daiane);

  const l = await multas.lista(daiane);
  assert.deepEqual([l.medida.gestionadas, l.medida.enPlazo], [3, 3]);
  assert.equal((await expediente.deUno(String(ana.id), { usuarioId: daiane.usuarioId, rol: 'oficina' }))
    .secciones.find(s => s.id === 'multas').datos.numero, 3);
}));

test('el tablero: las tarjetas de multas, en su grupo', () => {
  assert.deepEqual([multas.T_IDENTIFICAR, multas.T_ESCALADA].map(x => tablero.grupoDe(x).id), ['multas', 'multas']);
});
