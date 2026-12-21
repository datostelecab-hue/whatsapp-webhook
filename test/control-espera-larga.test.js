// ============================================================
// MÁS DE MEDIA HORA EN ESPERA (21/12/2026)
// ============================================================
// Camilo: una alarma nueva en Madrid y en Barcelona, en rojo, cuando un
// conductor lleva más de media hora en espera. La regla vive en avisosDe del
// cockpit y la usan las dos sedes. Lo que se prueba: el umbral, el texto, que
// sin espera no cambia nada, que en Barcelona la espera se cuenta desde el
// principio de la racha (aunque BOLT repita el estado) y que su fila la lleva.
// Sin base: datos inventados y un reloj fijo.
'use strict';

require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { avisosDe, ESPERA_LARGA_MIN } = require('../modules/Control/cockpit.service');
const R = require('../services/flotaViva/repartoTurnos');
const H = require('../modules/Barcelona/barcelona.horas');
const C = require('../modules/Barcelona/barcelona.control');

const D = '2026-12-15';
const t = (fecha, hhmm) => { const [h, m] = hhmm.split(':').map(Number); return R.instante(fecha, h + m / 60); };
const iso = ms => new Date(ms).toISOString();
const espera = (desdeMs, ahoraMs) => ({ desde: iso(desdeMs), minutos: Math.floor((ahoraMs - desdeMs) / 60000) });
const deEspera = av => av.filter(a => a.codigo === 'espera_larga');

test('el umbral es media hora: con 29 min no hay aviso, con 30 sí, en rojo', () => {
  assert.equal(ESPERA_LARGA_MIN, 30);
  const ahora = t(D, '16:30');
  assert.deepEqual(deEspera(avisosDe({ salida: 'conectado', espera: espera(t(D, '16:01'), ahora) })), []);
  const [a] = deEspera(avisosDe({ salida: 'conectado', espera: espera(t(D, '16:00'), ahora) }));
  assert.equal(a.tono, 'error');
  assert.equal(a.etq, 'En espera · 30 min');
  assert.match(a.detalle, /desde las 16:00/);
  assert.equal(a.desde, iso(t(D, '16:00')), 'lleva su principio: una respuesta de antes no vale para ella');
});

test('pasada la hora se dice en horas y minutos', () => {
  const ahora = t(D, '17:12');
  const [a] = deEspera(avisosDe({ salida: 'conectado', espera: espera(t(D, '16:00'), ahora) }));
  assert.equal(a.etq, 'En espera · 1 h 12 min');
  const [b] = deEspera(avisosDe({ salida: 'conectado', espera: espera(t(D, '15:00'), t(D, '17:00')) }));
  assert.equal(b.etq, 'En espera · 2 h');
});

test('sin espera, los avisos son los de siempre; con «No saldrá», la espera sigue avisando', () => {
  assert.deepEqual(avisosDe({ salida: 'conectado' }), []);
  assert.deepEqual(avisosDe({ salida: 'conectado', espera: null }), []);
  const noSale = { motivo: 'asuntos_propios', etiqueta: 'Asuntos propios' };
  assert.equal(deEspera(avisosDe({ salida: 'conectado', noSale, espera: espera(t(D, '10:00'), t(D, '11:00')) })).length, 1);
  // El umbral se puede mover por parámetro (y apagar con 0).
  assert.equal(deEspera(avisosDe({ salida: 'conectado', espera: espera(t(D, '10:00'), t(D, '10:20')) }, { umbralEsperaMin: 15 })).length, 1);
  assert.equal(deEspera(avisosDe({ salida: 'conectado', espera: espera(t(D, '10:00'), t(D, '11:00')) }, { umbralEsperaMin: 0 })).length, 0);
});

test('una espera de más de 12 h es un dato parado, no alguien esperando: no avisa', () => {
  assert.equal(deEspera(avisosDe({ salida: 'conectado', espera: { desde: iso(t(D, '04:00')), minutos: 12 * 60 } })).length, 1);
  assert.equal(deEspera(avisosDe({ salida: 'conectado', espera: { desde: iso(t(D, '04:00')), minutos: 12 * 60 + 1 } })).length, 0);
  assert.equal(deEspera(avisosDe({ salida: 'conectado', espera: { desde: iso(t('2026-12-05', '10:00')), minutos: 245 * 60 } })).length, 0);
});

// ── Barcelona ──────────────────────────────────────────────────────────────

const CATALOGO = new Map([['waiting_orders', 'espera'], ['has_order', 'viaje'], ['busy', 'descanso'], ['offline', 'desconectado']]);
const situacionDe = e => CATALOGO.get(e) || 'otro';
const ap = (uuid, estado, hhmm, veh = '1111TST') => ({ uuid, estado, t: t(D, hhmm), veh });
const fijo = (uuid, matricula, turno) => ({ id: uuid + turno, uuid, matricula, turno, rol: 'fijo', dias: null, desde: '2026-12-01', hasta: null });
const planDe = asignaciones => ({ asignaciones, descansos: [], casillas: [], cochesCuadrante: [], cts: [] });

function directo({ plan, apuntes, ahoraMs }) {
  const iniMs = R.instante(R.sumarDias(D, -1), R.INICIO.noche);
  const finMs = Math.min(ahoraMs, R.cierreDe(D));
  return C.armar({
    dia: D, ahoraMs, plan,
    ivs: H.intervalos(apuntes, situacionDe, iniMs, finMs, { situaciones: new Set(['viaje', 'espera', 'descanso']) }),
    ahora: H.estadoAhora(apuntes, situacionDe, ahoraMs),
    conductores: [{ uuid: 'U-1', nombre: 'Uno Inventado', telefono: '+34600000011' },
      { uuid: 'U-2', nombre: 'Dos Inventado', telefono: '+34600000012' }],
    coches: [],
  });
}
const filaDe = (d, turno, uuid) => d.porTurno[turno].find(f => (f.cuentas || []).includes(uuid));

test('Barcelona: la espera cuenta desde el principio de la racha, aunque BOLT repita el estado', () => {
  const apuntes = [ap('U-1', 'has_order', '08:00'), ap('U-1', 'waiting_orders', '09:00'), ap('U-1', 'waiting_orders', '09:40')];
  const x = H.estadoAhora(apuntes, situacionDe, t(D, '10:00')).get('U-1');
  assert.equal(x.situacion, 'espera');
  assert.equal(x.desde, t(D, '09:00'), 'el apunte repetido de las 09:40 no la reinicia');
  // Un viaje en medio sí la corta: la espera nueva empieza después.
  const conViaje = apuntes.concat([ap('U-1', 'has_order', '09:50'), ap('U-1', 'waiting_orders', '10:05')]);
  assert.equal(H.estadoAhora(conViaje, situacionDe, t(D, '10:20')).get('U-1').desde, t(D, '10:05'));
  // El tope de 6 h se sigue midiendo desde el último apunte.
  const largo = [ap('U-1', 'waiting_orders', '06:00'), ap('U-1', 'waiting_orders', '09:00')];
  assert.equal(H.estadoAhora(largo, situacionDe, t(D, '14:00')).get('U-1').situacion, 'espera');
  assert.equal(H.estadoAhora(largo, situacionDe, t(D, '15:30')).get('U-1').situacion, 'desconectado');
});

test('Barcelona: la fila del plan lleva el aviso con media hora en espera, y no en viaje', () => {
  const plan = planDe([fijo('U-1', '1111TST', 'dia'), fijo('U-2', '2222TST', 'dia')]);
  const apuntes = [
    ap('U-1', 'has_order', '08:00'), ap('U-1', 'waiting_orders', '09:00'),
    ap('U-2', 'waiting_orders', '09:00'), ap('U-2', 'has_order', '09:20'),
  ];
  const d = directo({ plan, apuntes, ahoraMs: t(D, '09:45') });
  const [a] = deEspera(filaDe(d, 'dia', 'U-1').avisos);
  assert.equal(a.etq, 'En espera · 45 min');
  assert.equal(a.desde, iso(t(D, '09:00')));
  assert.deepEqual(deEspera(filaDe(d, 'dia', 'U-2').avisos), [], 'en viaje no hay aviso');
  // A los 20 minutos todavía no.
  assert.deepEqual(deEspera(filaDe(directo({ plan, apuntes, ahoraMs: t(D, '09:20') }), 'dia', 'U-1').avisos), []);
});

test('Barcelona: un día cerrado no tiene ahora, y quien no tiene plaza también avisa', () => {
  const apuntes = [ap('U-1', 'waiting_orders', '09:00')];
  // Mirado al día siguiente: el turno de día terminó, no hay espera que avisar.
  const cerrado = directo({ plan: planDe([fijo('U-1', '1111TST', 'dia')]), apuntes, ahoraMs: t(R.sumarDias(D, 1), '13:00') });
  assert.deepEqual(deEspera(filaDe(cerrado, 'dia', 'U-1').avisos), []);
  // Sin plaza hoy (NN): conectado en espera desde hace una hora.
  const nn = directo({ plan: planDe([]), apuntes, ahoraMs: t(D, '10:00') });
  const fila = nn.porTurno.nn.find(f => (f.cuentas || []).includes('U-1'));
  assert.ok(fila, 'sale en NN');
  assert.equal(deEspera(fila.avisos).length, 1);
});
