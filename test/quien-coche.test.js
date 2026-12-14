// ============================================================
// ¿QUIÉN TENÍA EL COCHE? (Administración, 02/12/2026)
// ============================================================
// Un coche a una hora: lo que dice cada fuente (BOLT, cuadrante con el bot de
// los planificados, turnos del bot, puertas y motor, Mapon, excesos), la
// propuesta de Multas, lo último que se sabe antes, Mapon en el momento, el
// justificante en PDF y la llave.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

const svc = require('../modules/Administracion/quienCoche.service');
const repo = require('../modules/Administracion/quienCoche.repo');
const mapon = require('../services/mapon');
const permisos = require('../services/permisos');
const calendario = require('../services/calendario');

// Una hora de Madrid como instante ISO.
const a = (fecha, hora) => { const [h, m] = hora.split(':').map(Number); return calendario.instante(fecha, h * 60 + m).toISOString(); };
const DIA = '2026-11-12';

/**
 * El 12/11: ANA es la fija de día del 9001QCX y BETO el fijo de noche (la del
 * 11). ANA conduce en BOLT de 06:00 a 10:30 y BETO se queda el coche
 * desconectado hasta las 12:00. ANA ficha el turno con el coche y abre sus
 * puertas; BETO, la noche anterior, fichó con OTRO coche.
 */
async function escenario(consulta, fabrica) {
  const ana = await fabrica.conductor({ nombre: 'ANA', apellidos: 'PRUEBA' });
  const beto = await fabrica.conductor({ nombre: 'BETO', apellidos: 'PRUEBA' });
  const v = await fabrica.vehiculo({ matricula: '9001QCX' });
  const dia = (await consulta('INSERT INTO plaza (vehiculo_id, slot) VALUES ($1, 0) RETURNING id', [v.id])).rows[0];
  const noche = (await consulta('INSERT INTO plaza (vehiculo_id, slot) VALUES ($1, 1) RETURNING id', [v.id])).rows[0];
  await consulta('INSERT INTO asignacion (plaza_id, conductor_id, desde) VALUES ($1, $2, $3)', [dia.id, ana.id, '2026-10-01']);
  await consulta('INSERT INTO asignacion (plaza_id, conductor_id, desde) VALUES ($1, $2, $3)', [noche.id, beto.id, '2026-10-01']);

  // BOLT
  await consulta(`INSERT INTO fv_vehiculo (uuid, matricula, mapon_unit) VALUES ('veh-qcx', '9001 QCX', 777)`);
  for (const [uuid, c] of [['drv-ana', ana], ['drv-beto', beto]]) {
    await consulta(`INSERT INTO fv_conductor (uuid) VALUES ($1)`, [uuid]);
    await consulta(`INSERT INTO conductor_externo (sistema, externo_id, externo_nombre, estado_externo, conductor_id, enlazado_at)
                    VALUES ('bolt', $1, $2, 'active', $3, now())`, [uuid, c.nombre, c.id]);
  }
  const tramo = (uuid, sit, d, h) => consulta(
    `INSERT INTO fv_tramo (vehiculo_uuid, conductor_uuid, situacion, desde, hasta, senal_at) VALUES ('veh-qcx', $1, $2, $3, $4, $4)`,
    [uuid, sit, a(DIA, d), a(DIA, h)]);
  await tramo('drv-ana', 'viaje', '06:00', '09:00');
  await tramo('drv-ana', 'espera', '09:00', '10:30');
  await tramo('drv-beto', 'desconectado', '10:30', '12:00');

  // El bot: ANA con este coche; BETO, la noche anterior, con otro.
  await consulta(`INSERT INTO fichaje_turno (referencia, telefono, conductor_id, nombre, matricula, mapon_driver_id, inicio, fin, estado)
                  VALUES ('T-ANA', '+34600444001', $1, 'ANA', '9001QCX', '55', $2, $3, 'cerrado')`, [ana.id, a(DIA, '05:50'), a(DIA, '12:10')]);
  await consulta(`INSERT INTO fichaje_turno (referencia, telefono, conductor_id, nombre, matricula, inicio, fin, estado)
                  VALUES ('T-BETO', '+34600444002', $1, 'BETO', '9002QCX', $2, $3, 'cerrado')`, [beto.id, a('2026-11-11', '18:00'), a(DIA, '04:00')]);

  // Puertas y motor.
  await consulta(`INSERT INTO puerta_comando (pedido_at, telefono, conductor_id, conductor, matricula, comando, ok)
                  VALUES ($1, '+34600444001', $2, 'ANA', '9001QCX', 'open_doors', true)`, [a(DIA, '05:55'), ana.id]);
  await consulta(`INSERT INTO fichaje_orden_motor (matricula, accion, motivo, hecho, creado_at)
                  VALUES ('9001QCX', 'soltar', 'Empieza su turno: ANA', true, $1)`, [a(DIA, '05:56')]);

  // Mapon guardado: un trayecto con el conductor de Mapon de ANA.
  await consulta(`INSERT INTO fv_ruta (unit_id, route_id, matricula, inicio, fin, metros, driver_id) VALUES (777, 'r1', '9001QCX', $1, $2, 12000, 55)`,
    [a(DIA, '07:00'), a(DIA, '07:40')]);
  // Un exceso de velocidad.
  await consulta(`INSERT INTO velocidad_exceso (clave, ocurrido_at, placa, conductor_id, conductor, velocidad, limite, estado)
                  VALUES ('qcx-1', $1, '9001QCX', $2, 'ANA', 95, 50, 'simulado')`, [a(DIA, '08:20'), ana.id]);
  return { ana, beto, v };
}

/** Sin Mapon en el momento (como si no hubiera clave), salvo que el test lo ponga. */
function sinMaponVivo(t) {
  const antes = mapon.configurado;
  mapon.configurado = () => false;
  t.after(() => { mapon.configurado = antes; });
}

test('a las 10:00: propone a la fija de día y cada fuente dice lo suyo', t => conBase(async ({ consulta, fabrica }) => {
  sinMaponVivo(t);
  const { ana } = await escenario(consulta, fabrica);
  const r = await svc.consultar({ matricula: '9001-qcx', fecha: DIA, hora: '10:00' }, {});
  assert.equal(r.consulta.matricula, '9001QCX');
  assert.equal(r.turno.turno, 'dia');
  assert.equal(r.propuesta.dudosa, false);
  assert.equal(r.propuesta.propuesto.conductorId, String(ana.id));

  const sec = id => r.secciones.find(s => s.id === id);
  // BOLT: los dos tramos de ANA, juntos; el de BETO, después y desconectado.
  const bolt = sec('bolt');
  assert.equal(bolt.filas.length, 2);
  assert.match(bolt.filas[0].quien, /ANA/);
  assert.match(bolt.filas[0].que, /Conectado \(en viaje, en espera\)/);
  assert.equal(bolt.filas[0].ahora, true);
  assert.equal(bolt.filas[1].despues, true);
  assert.match(bolt.filas[1].que, /Desconectado/);
  assert.match(bolt.resumen, /A esa hora, PRUEBA, ANA estaba conectado/);

  // El cuadrante: ANA de día con este coche; BETO, la noche anterior, en el bot con otro.
  const cu = sec('cuadrante');
  const filaAna = cu.filas.find(f => /ANA/.test(f.quien));
  assert.match(filaAna.que, /Fijo del turno de día del 12\/11\/2026\. En el bot con este coche/);
  assert.equal(filaAna.ahora, true);
  const filaBeto = cu.filas.find(f => /BETO/.test(f.quien));
  assert.match(filaBeto.que, /noche del 11\/11\/2026.*OTRO coche: 9002QCX/);
  assert.match(cu.resumen, /le tocaba a PRUEBA, ANA \(fijo\)/);

  // El bot, las puertas y el motor.
  assert.equal(sec('bot').filas.length, 1);
  assert.equal(sec('bot').filas[0].ahora, true);
  assert.match(sec('puertas').resumen, /ANA abrió las puertas el 12\/11\/2026 05:55/);
  assert.ok(sec('puertas').filas.some(f => /Soltar el motor: Empieza su turno/.test(f.que)));

  // Mapon guardado: el trayecto lleva el nombre de quien tenía ese conductor de Mapon.
  const m = sec('mapon');
  assert.equal(m.filas.length, 1);
  assert.match(m.filas[0].quien, /ANA/);
  assert.match(m.filas[0].que, /12 km/);
  assert.match(m.resumen, /probablemente estaba parado/);

  // El exceso, y lo último que se sabe antes de las 10:00: ANA.
  assert.ok(sec('otras').filas.some(f => /95 km\/h/.test(f.que)));
  assert.match(r.ultimos[0].quien, /ANA/);
  assert.ok(r.ultimos.some(u => u.fuente === 'Puertas'));
}));

test('a las 11:00: BOLT dice que BETO se quedó el coche desconectado; el bot, que ANA seguía', t => conBase(async ({ consulta, fabrica }) => {
  sinMaponVivo(t);
  await escenario(consulta, fabrica);
  const r = await svc.consultar({ matricula: '9001QCX', fecha: DIA, hora: '11:00' }, {});
  const bolt = r.secciones.find(s => s.id === 'bolt');
  assert.match(bolt.resumen, /BETO tenía el coche, desconectado de BOLT/);
  assert.equal(r.propuesta.dudosa, true, 'BOLT y el fichaje no dicen la misma persona');
}));

test('Mapon en el momento: dónde estaba, con su dirección y el punto del mapa', t => conBase(async ({ consulta, fabrica }) => {
  await escenario(consulta, fabrica);
  const orig = { configurado: mapon.configurado, recorridoUnidad: mapon.recorridoUnidad, posicionEn: mapon.posicionEn };
  t.after(() => Object.assign(mapon, orig));
  const pedido = [];
  const ms = hora => new Date(a(DIA, hora)).getTime();
  mapon.configurado = () => true;
  mapon.recorridoUnidad = async (unidad, desde, hasta) => {
    pedido.push({ unidad, desde, hasta });
    return [
      { tipo: 'ruta', desde: ms('09:10'), hasta: ms('09:30'), metros: 5300, driverId: '55', inicio: { direccion: 'Calle Uno 1' }, fin: { direccion: 'Calle Dos 2' } },
      { tipo: 'parada', desde: ms('09:30'), hasta: ms('10:20'), metros: 0, driverId: null, inicio: { direccion: 'Calle Dos 2' }, fin: null },
    ];
  };
  mapon.posicionEn = async () => ({ t: ms('10:00'), lat: 40.41, lng: -3.70 });
  const r = await svc.consultar({ matricula: '9001QCX', fecha: DIA, hora: '10:00' }, {});
  assert.equal(pedido[0].unidad, '777', 'se le pregunta por su equipo');
  const m = r.secciones.find(s => s.id === 'mapon');
  assert.match(m.resumen, /parado en Calle Dos 2/);
  assert.deepEqual(m.mapa, { lat: 40.41, lng: -3.70 });
  const ruta = m.filas.find(f => /Calle Uno 1/.test(f.que));
  assert.match(ruta.quien, /ANA/);
  // El trayecto guardado de las 08:00 cae fuera de lo pedido a Mapon: se queda.
  assert.ok(m.filas.some(f => /12 km/.test(f.que)));
}));

test('lo que no se puede consultar, se dice', t => conBase(async ({ fabrica }) => {
  sinMaponVivo(t);
  await assert.rejects(svc.consultar({ matricula: '0000ZZZ', fecha: DIA, hora: '10:00' }, {}), e => e.status === 404);
  await fabrica.vehiculo({ matricula: '9009BCN', sede: 'barcelona' });
  await assert.rejects(svc.consultar({ matricula: '9009BCN', fecha: DIA, hora: '10:00' }, {}), /Barcelona/);
  await assert.rejects(svc.consultar({ matricula: '9001QCX', fecha: DIA, hora: '25:00' }, {}), /hora/);
  await assert.rejects(svc.consultar({ matricula: '9001QCX', fecha: '2099-01-01', hora: '10:00' }, {}), /todavía no ha llegado/);
  await assert.rejects(svc.consultar({ matricula: '', fecha: DIA, hora: '10:00' }, {}), /matrícula/);
}));

test('el justificante en PDF, con quién lo consultó', t => conBase(async ({ consulta, fabrica }) => {
  sinMaponVivo(t);
  await escenario(consulta, fabrica);
  const u = await fabrica.usuario({ rol: 'oficina', nombre: 'Consulta', apellidos: 'Prueba' });
  const r = await svc.consultar({ matricula: '9001QCX', fecha: DIA, hora: '10:00' }, { usuarioId: u.id });
  assert.equal(r.consultado.por, 'Consulta Prueba');
  const pdf = await svc.justificante({ matricula: '9001QCX', fecha: DIA, hora: '10:00' }, { usuarioId: u.id });
  assert.equal(pdf.bytes.subarray(0, 4).toString(), '%PDF');
  assert.match(pdf.nombre, /9001QCX - 2026-11-12 10h00\.pdf$/);
}));

test('ocho tramos de BOLT en el mismo segundo: el último antes de la hora es el que llega más lejos', () => conBase(async ({ consulta }) => {
  // Como el 19/09/2026 en producción: siete de 0 segundos y el largo (2 h 07 min)
  // el ÚLTIMO, todos en el mismo instante y de la misma persona. Con un LIMIT 5
  // solo por «desde» dentro del LATERAL, el índice daba los cinco primeros que
  // entraron y el largo se quedaba fuera (comprobado: esta prueba fallaba).
  await consulta(`INSERT INTO fv_vehiculo (uuid, matricula) VALUES ('veh-qc8', '9003 QCY')`);
  await consulta(`INSERT INTO fv_conductor (uuid) VALUES ('drv-qc8')`);
  const T0 = a('2026-09-19', '02:41');
  const fin = new Date(Date.parse(T0) + 127 * 60000).toISOString();
  const tramo = (sit, hasta) => consulta(
    `INSERT INTO fv_tramo (vehiculo_uuid, conductor_uuid, situacion, desde, hasta, senal_at) VALUES ('veh-qc8', 'drv-qc8', $1, $2, $3, $3)`,
    [sit, T0, hasta]);
  for (let i = 0; i < 7; i++) await tramo(i % 2 ? 'espera' : 'descanso', T0);
  await tramo('descanso', fin);

  const ts = Date.parse(T0) / 1000 + 3600;   // una hora después: dentro del largo
  const u = await repo.ultimoBolt('9003QCY', ts);
  assert.equal(u.conductor_uuid, 'drv-qc8');
  assert.equal(u.situacion, 'descanso');
  assert.equal(Number(u.hasta_ts) - Number(u.desde_ts), 127 * 60, 'el de 2 h 07 min, no uno de 0 s');
}));

test('la llave es propia y no la reparte ningún rol', () => {
  assert.equal(permisos.claveDeRuta('/quien-tenia-el-coche/api/consulta', 'GET'), '/quien-tenia-el-coche');
  assert.equal(permisos.claveDeRuta('/quien-tenia-el-coche', 'GET'), '/quien-tenia-el-coche');
  for (const rol of ['oficina', 'trafico', 'jefe_trafico']) {
    assert.ok(!permisos.semillaDeRol(rol).includes('/quien-tenia-el-coche'), rol);
  }
});

// ── Lo que encontró la revisión (02/12/2026) ───────────────────────────────

test('el cuadrante enseña al planificado que estaba de vacaciones, con su motivo', t => conBase(async ({ consulta, fabrica }) => {
  sinMaponVivo(t);
  const { ana } = await escenario(consulta, fabrica);
  await consulta(`INSERT INTO conductor_estado_hist (conductor_id, estado, desde, hasta) VALUES ($1, 'vacaciones', '2026-11-10', '2026-11-20')`, [ana.id]);
  const r = await svc.consultar({ matricula: '9001QCX', fecha: DIA, hora: '10:00' }, {});
  const cu = r.secciones.find(s => s.id === 'cuadrante');
  const filaAna = cu.filas.find(f => /ANA/.test(f.quien) && /día del 12\/11/.test(f.que));
  assert.ok(filaAna, 'sale aunque no trabajara');
  assert.match(filaAna.que, /No trabajaba ese día: vacaciones/);
  assert.equal(filaAna.ahora, false);
  assert.match(cu.resumen, /Nadie tenía este coche planificado/);
}));

test('«lo último» dice desconectado cuando BOLT lo dice', t => conBase(async ({ consulta, fabrica }) => {
  sinMaponVivo(t);
  await escenario(consulta, fabrica);
  const r = await svc.consultar({ matricula: '9001QCX', fecha: DIA, hora: '11:00' }, {});
  const bolt = r.ultimos.find(u => u.fuente === 'BOLT');
  assert.match(bolt.quien, /BETO/);
  assert.equal(bolt.texto, 'Tenía el coche a esa hora, desconectado de BOLT');
}));

test('con una ficha vieja de la misma matrícula (de baja, de Barcelona) manda la viva', t => conBase(async ({ consulta, fabrica }) => {
  sinMaponVivo(t);
  const vieja = await fabrica.vehiculo({ matricula: '9001QCX', sede: 'barcelona' });
  await consulta(`UPDATE vehiculo SET baja_at = '2026-05-01' WHERE id = $1`, [vieja.id]);
  const { ana } = await escenario(consulta, fabrica);
  const r = await svc.consultar({ matricula: '9001QCX', fecha: DIA, hora: '10:00' }, {});
  assert.equal(r.coche.baja, null);
  assert.equal(r.propuesta.propuesto.conductorId, String(ana.id));
  const lista = (await svc.coches()).filter(c => c.matricula === '9001QCX');
  assert.equal(lista.length, 1, 'la ficha muerta no se ofrece');
}));

test('Mapon: se pregunta por el equipo de ESE día, y una respuesta vacía no tapa lo guardado', t => conBase(async ({ consulta, fabrica }) => {
  await escenario(consulta, fabrica);
  await consulta(`UPDATE fv_vehiculo SET mapon_unit = 888 WHERE uuid = 'veh-qcx'`);   // hoy lleva otro equipo
  // Un trayecto guardado a esa hora, y otro del mismo equipo montado en otro coche.
  await consulta(`INSERT INTO fv_ruta (unit_id, route_id, matricula, inicio, fin, metros, driver_id) VALUES (777, 'r2', '9001QCX', $1, $2, 30000, 55)`,
    [a(DIA, '09:40'), a(DIA, '10:20')]);
  await consulta(`INSERT INTO fv_ruta (unit_id, route_id, matricula, inicio, fin, metros, driver_id) VALUES (777, 'r3', '9002QCX', $1, $2, 5000, 99)`,
    [a(DIA, '06:00'), a(DIA, '06:30')]);
  const orig = { configurado: mapon.configurado, recorridoUnidad: mapon.recorridoUnidad, posicionEn: mapon.posicionEn };
  t.after(() => Object.assign(mapon, orig));
  const pedido = [];
  mapon.configurado = () => true;
  mapon.recorridoUnidad = async unidad => { pedido.push(unidad); return []; };
  mapon.posicionEn = async () => null;
  const r = await svc.consultar({ matricula: '9001QCX', fecha: DIA, hora: '10:00' }, {});
  assert.equal(pedido[0], '777', 'el equipo que llevaba ese día, no el de hoy');
  const m = r.secciones.find(s => s.id === 'mapon');
  assert.ok(m.filas.some(f => f.ahora && /30 km/.test(f.que)), 'el trayecto guardado de esa hora sigue');
  assert.ok(!m.filas.some(f => /5 km/.test(f.que)), 'lo del equipo en otro coche no entra');
  assert.match(m.resumen, /en marcha, 30 km/);
  assert.ok(m.notas.some(n => /no ha devuelto nada/.test(n)));
}));

test('BOLT: las horas sin segundos, un tramo abierto vale hasta su última señal, y la cuenta prestada no junta personas', t => conBase(async ({ consulta, fabrica }) => {
  sinMaponVivo(t);
  const { beto } = await escenario(consulta, fabrica);
  await fabrica.vehiculo({ matricula: '9003QCX' });
  await consulta(`INSERT INTO fv_vehiculo (uuid, matricula) VALUES ('veh-3', '9003QCX')`);
  // 08:00:00 – 09:59:45: sale «09:59», no «09:60».
  await consulta(`INSERT INTO fv_tramo (vehiculo_uuid, conductor_uuid, situacion, desde, hasta, senal_at)
                  VALUES ('veh-3', 'drv-ana', 'viaje', $1, $2::timestamptz + interval '59 min 45 s', $2::timestamptz + interval '59 min 45 s')`,
  [a(DIA, '08:00'), a(DIA, '09:00')]);
  let r = await svc.consultar({ matricula: '9003QCX', fecha: DIA, hora: '10:30' }, {});
  assert.equal(r.secciones.find(s => s.id === 'bolt').filas[0].cuando, '08:00 – 09:59');

  // Un tramo abierto desde las 11:00 cuya última señal es de las 11:30: a las 17:50 no es «a esa hora».
  await consulta(`INSERT INTO fv_tramo (vehiculo_uuid, conductor_uuid, situacion, desde, senal_at) VALUES ('veh-3', 'drv-ana', 'viaje', $1, $2)`,
    [a(DIA, '11:00'), a(DIA, '11:30')]);
  r = await svc.consultar({ matricula: '9003QCX', fecha: DIA, hora: '17:50' }, {});
  const bolt = r.secciones.find(s => s.id === 'bolt');
  assert.ok(!bolt.filas.some(f => f.ahora), 'BOLT no la ve desde las 11:30');
  assert.match(bolt.resumen, /nadie estaba conectado con este coche\. El último fue PRUEBA, ANA, hasta las 12\/11\/2026 11:30/);
  await consulta(`UPDATE fv_tramo SET hasta = senal_at WHERE vehiculo_uuid = 'veh-3' AND hasta IS NULL`);

  // La cuenta de ANA, prestada a BETO desde el 13: a medianoche cambia la persona.
  const cuenta = (await consulta(`SELECT id FROM conductor_externo WHERE externo_id = 'drv-ana'`)).rows[0].id;
  await consulta(`INSERT INTO cuenta_fantasma (conductor_id, cuenta_id, desde, motivo) VALUES ($1, $2, '2026-11-13', 'prueba')`, [beto.id, cuenta]);
  await consulta(`INSERT INTO fv_tramo (vehiculo_uuid, conductor_uuid, situacion, desde, hasta, senal_at) VALUES ('veh-3', 'drv-ana', 'espera', $1, $2, $2)`,
    [a(DIA, '22:00'), a('2026-11-13', '00:00')]);
  await consulta(`INSERT INTO fv_tramo (vehiculo_uuid, conductor_uuid, situacion, desde, hasta, senal_at) VALUES ('veh-3', 'drv-ana', 'espera', $1, $2, $2)`,
    [a('2026-11-13', '00:00'), a('2026-11-13', '02:00')]);
  r = await svc.consultar({ matricula: '9003QCX', fecha: '2026-11-13', hora: '01:00' }, {});
  const noche = r.secciones.find(s => s.id === 'bolt').filas.filter(f => /22:00|00:00/.test(f.cuando));
  assert.equal(noche.length, 2, 'una fila por persona');
  assert.match(noche.find(f => f.ahora).quien, /BETO/);
}));

test('un día que no existe no se consulta, y el PDF translitera los nombres que no caben', () => {
  assert.throws(() => svc._leer({ matricula: '9001QCX', fecha: '2026-11-31', hora: '10:00' }), /no existe/);
  assert.throws(() => svc._leer({ matricula: '9001QCX', fecha: '1999-01-01', hora: '10:00' }), /no existe/);
  const L = require('../modules/Administracion/quienCoche.pdf')._texto;
  assert.equal(L('ȘTEFAN MĂDĂLIN'), 'STEFAN MADALIN');
  assert.equal(L('Šimić'), 'Šimic');
  assert.equal(L('A\u0081B'), 'A B');
});

// ── Sin Mapon en el momento, para la IA del ERP (14/12/2026) ───────────────

test('con enVivo en false no se le pregunta a Mapon, aunque haya clave, y la pantalla sigue preguntando', t => conBase(async ({ consulta, fabrica }) => {
  await escenario(consulta, fabrica);
  const orig = { configurado: mapon.configurado, recorridoUnidad: mapon.recorridoUnidad, posicionEn: mapon.posicionEn };
  t.after(() => Object.assign(mapon, orig));
  const pedido = [];
  mapon.configurado = () => true;
  mapon.recorridoUnidad = async unidad => { pedido.push(['recorrido', unidad]); return []; };
  mapon.posicionEn = async unidad => { pedido.push(['posicion', unidad]); return { t: Date.now(), lat: 40.41, lng: -3.70 }; };

  const r = await svc.consultar({ matricula: '9001QCX', fecha: DIA, hora: '10:00' }, {}, { enVivo: false });
  assert.deepEqual(pedido, [], 'ni el recorrido ni la posición');
  const m = r.secciones.find(s => s.id === 'mapon');
  assert.equal(m.mapa, null);
  assert.ok(m.notas.some(n => /Sin preguntar a Mapon en el momento/.test(n)));
  assert.ok(!m.notas.some(n => /sin clave|Posición del GPS/.test(n)));
  assert.ok(m.filas.some(f => /12 km/.test(f.que)), 'lo guardado sale igual');
  assert.equal(r.propuesta.dudosa, false, 'la propuesta no depende de Mapon');

  // Sin la opción, como siempre: se pregunta.
  const p = await svc.consultar({ matricula: '9001QCX', fecha: DIA, hora: '10:00' }, {});
  assert.deepEqual(pedido.map(x => x[0]).sort(), ['posicion', 'recorrido']);
  assert.deepEqual(p.secciones.find(s => s.id === 'mapon').mapa, { lat: 40.41, lng: -3.70 });
}));
