// ============================================================
// LOS AVISOS DE CONTROL — quien no ha salido y quien lleva media hora en espera
// ============================================================
// Camilo, 21/12/2026: que los avisos lleguen solos, sin estar mirando «En
// directo», en Madrid y en Barcelona. Lo que decidió:
//
//   · «NO HA SALIDO», A LA MEDIA HORA DE SU HORA: a las 05:30 (día y todo
//     turno) y a las 17:30 (noche), de quien siga sin salir.
//   · EN LA CAMPANA, UNO POR CONDUCTOR (services/avisos.js, área Control). AL
//     MÓVIL, UNO POR TANDA con el total: «Madrid · día: 6 sin salir». La espera
//     larga, una por conductor, porque son pocas.
//
// Sale de lo mismo que ve la pantalla: el `directo()` de cada sede, guardado.
// Si alguien tiene En directo abierto, el repaso no calcula nada.
//
// CADA AVISO SE CIERRA SOLO:
//   · no ha salido → cuando sale, se le apunta «No saldrá» o se le llama (una
//     llamada apuntada desde que empezó su turno). Si el turno acaba sin nada
//     de eso, caduca.
//   · espera larga → cuando deja de estar en espera, o se contesta esa alerta
//     en la llamada. Cada espera es su propio aviso: la de las 10:00 no tapa la
//     de las 16:00.
//
// UN TIPO POR SEDE. El repaso de avisos.js cierra lo que ya no sale como
// pendiente; si una sede no se pudiera leer y fuera el mismo tipo, cerraría
// los de esa sede como resueltos. Con un tipo por sede, la sede que falla no se
// repasa (lanza) y la otra sí.
//
// Se repasa cada 2 minutos (app.js) y en el repaso diario de los avisos. Se
// apaga con CONTROL_AVISOS=off.
'use strict';

const avisos = require('../../services/avisos');
const R = require('../../services/flotaViva/repartoTurnos');

const AREA = 'control';
// Cuánto después de su hora se avisa de quien no ha salido (Camilo: media hora).
const MARGEN_MIN = Number(process.env.CONTROL_AVISO_NO_SALIO_MIN || 30);
// Un En directo de hasta 2 min vale: es lo que tarda en volver el repaso.
const EDAD_MS = 2 * 60 * 1000;

const SEDES = [
  { sede: 'madrid', nombre: 'Madrid', enlace: '/control',
    directo: () => require('./control.service').directo({}, { maxEdadMs: EDAD_MS }) },
  { sede: 'barcelona', nombre: 'Barcelona', enlace: '/barcelona/control',
    directo: () => require('../Barcelona/control.service').directo({}, { maxEdadMs: EDAD_MS }) },
];
const TURNOS = ['dia', 'noche', 'todoturno'];
const ETQ_TURNO = { dia: 'día', noche: 'noche', todoturno: 'todo turno' };
const LETRA = { dia: 'd', noche: 'n', todoturno: 't' };
const TURNO_DE_LETRA = { d: 'dia', n: 'noche', t: 'todoturno' };

const tipoNoSalio = s => `control_no_salio_${s.sede}`;
const tipoEspera = s => `control_espera_larga_${s.sede}`;

// ── Lo que se calcula (puro: se prueba sin base) ────────────────────────────

/** Quién es la fila, en pocas letras: su ficha, o su cuenta de BOLT si no tiene. */
const idDe = f => (f.conductorId ? 'c' + f.conductorId
  : f.uuid ? 'u' + f.uuid
    : 'k' + String(f.clave || f.conductor || '').replace(/[^a-zA-Z0-9:]/g, '').slice(0, 30));
const compacto = dia => String(dia).replace(/-/g, '');
const hora = ms => new Date(ms).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' });

/** Cuándo empieza a reclamarse cada turno de una jornada y cuándo acaba. */
function horario(dia, turno) {
  const entra = R.instante(dia, turno === 'noche' ? R.ENTRA.noche : R.ENTRA.dia);
  const acaba = turno === 'dia' ? R.instante(dia, R.ENTRA.noche) : R.instante(R.sumarDias(dia, 1), R.ENTRA.dia);
  return { entra, acaba };
}

/** Las llamadas de la jornada de esa fila (solo con ficha: se apuntan a ella). */
const llamadaDe = (d, f) => (f.conductorId ? ((d.llamadas || {})[String(f.conductorId)] || null) : null);
const msDe = v => { const t = v ? new Date(v).getTime() : NaN; return Number.isFinite(t) ? t : null; };

/** «A», «A y B», «A, B y C», «A, B, C y 4 más». */
function nombres(lista) {
  const n = lista.filter(Boolean);
  if (n.length <= 1) return n.join('');
  if (n.length <= 3) return n.slice(0, -1).join(', ') + ' y ' + n[n.length - 1];
  return n.slice(0, 3).join(', ') + ' y ' + (n.length - 3) + ' más';
}

/**
 * QUIÉN NO HA SALIDO, media hora después de su hora y hasta que acaba su turno,
 * sin «No saldrá» y sin una llamada apuntada desde que empezó el turno.
 * → [{ origenId, titulo, texto, enlace, caducaAt, turno, nombre }]
 */
function pendientesNoSalio(d, s, ahoraMs, margenMin = MARGEN_MIN) {
  const out = [];
  const vistos = new Set();
  TURNOS.forEach(turno => {
    const { entra, acaba } = horario(d.dia, turno);
    if (ahoraMs < entra + margenMin * 60000 || ahoraMs >= acaba) return;
    ((d.porTurno || {})[turno] || []).forEach(f => {
      if (f.salida !== 'no_salio' || f.noSale) return;
      const ll = llamadaDe(d, f);
      const llamado = ll && ll.ultima ? msDe(ll.ultima.at) : null;
      if (llamado != null && llamado >= entra) return;
      const origenId = [s.sede, compacto(d.dia), LETRA[turno], idDe(f)].join('|');
      if (vistos.has(origenId)) return;
      vistos.add(origenId);
      const donde = [(f.matriculas || []).join(', '), f.cuadrante].filter(Boolean).join(' · ');
      out.push({
        origenId,
        titulo: `${f.conductor || 'Sin nombre'} no ha salido`,
        texto: `${s.nombre} · turno de ${ETQ_TURNO[turno]}${donde ? ' · ' + donde : ''}. Le tocaba desde las ${hora(entra)}. ` +
          (f.sinFicha ? 'Su cuenta de BOLT no tiene ficha: llámale y enlázala en la Plantilla.'
            : 'Llámale y apunta la llamada o el «No saldrá».'),
        enlace: s.enlace,
        caducaAt: new Date(acaba),
        turno,
        nombre: f.conductor || '',
      });
    });
  });
  return out;
}

/** Por qué se cerró un «no ha salido». → Map origenId → { estado, nota } */
function comoAcaboNoSalio(ids, d, ahoraMs) {
  const m = new Map();
  ids.forEach(id => {
    const [, diaC, l, clave] = String(id).split('|');
    const turno = TURNO_DE_LETRA[l];
    if (!d || !turno || diaC !== compacto(d.dia)) { m.set(id, { estado: 'caducado', nota: 'Terminó la jornada' }); return; }
    const f = ((d.porTurno || {})[turno] || []).find(x => idDe(x) === clave);
    const { entra, acaba } = horario(d.dia, turno);
    const ll = f ? llamadaDe(d, f) : null;
    const llamado = ll && ll.ultima ? msDe(ll.ultima.at) : null;
    if (!f) m.set(id, { estado: 'anulado', nota: 'Ya no está en el plan de hoy' });
    else if (f.noSale) m.set(id, { estado: 'resuelto', nota: `No saldrá: ${f.noSale.etiqueta || 'apuntado'}${f.noSale.quien ? ' (' + f.noSale.quien + ')' : ''}` });
    else if (f.salida !== 'no_salio') m.set(id, { estado: 'resuelto', nota: 'Ya ha salido' });
    else if (llamado != null && llamado >= entra) {
      const u = ll.ultima;
      m.set(id, { estado: 'resuelto', nota: `Se le llamó a las ${hora(llamado)}${u.resultado ? ': ' + u.resultado : ''}${u.quien ? ' (' + u.quien + ')' : ''}` });
    } else if (ahoraMs >= acaba) m.set(id, { estado: 'caducado', nota: 'Terminó su turno sin salir' });
    else m.set(id, { estado: 'resuelto', nota: 'Ya no está pendiente' });
  });
  return m;
}

/** Las esperas de más de media hora sin contestar (cockpit.avisosDe, `espera_larga`). */
function pendientesEspera(d, s) {
  const out = [];
  const vistos = new Set();
  ['dia', 'noche', 'todoturno', 'nn'].forEach(t => ((d.porTurno || {})[t] || []).forEach(f => {
    const a = (f.avisos || []).find(x => x.codigo === 'espera_larga');
    const desde = a ? msDe(a.desde) : null;
    if (desde == null) return;
    const ll = llamadaDe(d, f);
    const dicha = ll && ll.alertas ? ll.alertas.espera_larga : null;
    if (dicha && msDe(dicha.at) != null && msDe(dicha.at) >= desde) return;
    const origenId = [s.sede, idDe(f), Math.floor(desde / 1000)].join('|');
    if (vistos.has(origenId)) return;
    vistos.add(origenId);
    out.push({
      origenId,
      titulo: `${f.conductor || 'Sin nombre'}: ${a.etq}`,
      texto: `${s.nombre} · ${a.detalle}`,
      enlace: s.enlace,
    });
  }));
  return out;
}

/** Por qué se cerró una espera larga. → Map origenId → { estado, nota } */
function comoAcaboEspera(ids, d) {
  const m = new Map();
  ids.forEach(id => {
    const [, clave, seg] = String(id).split('|');
    let nota = 'Ya no está en espera';
    ['dia', 'noche', 'todoturno', 'nn'].forEach(t => ((d && d.porTurno && d.porTurno[t]) || []).forEach(f => {
      if (idDe(f) !== clave) return;
      const a = (f.avisos || []).find(x => x.codigo === 'espera_larga');
      if (!a || String(Math.floor(msDe(a.desde) / 1000)) !== seg) return;
      const ll = llamadaDe(d, f);
      const dicha = ll && ll.alertas ? ll.alertas.espera_larga : null;
      if (dicha) nota = `Contestada en la llamada: «${dicha.comentario || ''}»`;
    }));
    m.set(id, { estado: 'resuelto', nota });
  });
  return m;
}

/** El aviso al móvil de una tanda: el total del turno, y quiénes son los nuevos. */
function textoMovil(s, turno, nuevos, total) {
  return {
    titulo: `${s.nombre} · ${ETQ_TURNO[turno]}: ${total} sin salir`,
    cuerpo: (nuevos.length < total ? 'Nuevos: ' : '') + nombres(nuevos.map(x => x.nombre)),
    url: s.enlace,
    // Una tanda nueva del mismo turno sustituye a la anterior en el móvil.
    etiqueta: `control-no-salio-${s.sede}-${turno}`,
    urgente: true,
  };
}

// ── Lo que se lee y se manda ────────────────────────────────────────────────

/** En directo de la sede, solo si ha salido entero. Si no, no se repasa (y no se cierra nada). */
async function leer(s) {
  const d = await s.directo();
  if (!d || !d.dia || !d.hayCuadrante || d.hayActividad === false) {
    throw new Error(`En directo de ${s.nombre} no ha salido entero: no se repasan sus avisos`);
  }
  return d;
}

const ultimos = new Map();   // tipo → lo pendiente en el último repaso (para el total de la tanda)
// El reloj, para que las pruebas puedan fijar la hora.
let reloj = () => Date.now();

SEDES.forEach(s => {
  avisos.registrarTipo(tipoNoSalio(s), {
    etiqueta: 'No ha salido', modulo: 'control', icono: 'fa-user-clock', area: AREA,
    // Al móvil va uno por tanda (repasar), no uno por conductor.
    urgente: false,
    async abiertos() {
      const items = pendientesNoSalio(await leer(s), s, reloj());
      ultimos.set(tipoNoSalio(s), items);
      return items;
    },
    async comoAcabaron(ids) { return comoAcaboNoSalio(ids, await leer(s), reloj()); },
  });
  avisos.registrarTipo(tipoEspera(s), {
    etiqueta: 'Media hora en espera', modulo: 'control', icono: 'fa-hourglass-half', area: AREA,
    urgente: true,
    async abiertos() { return pendientesEspera(await leer(s), s); },
    async comoAcabaron(ids) { return comoAcaboEspera(ids, await leer(s)); },
  });
});

/** El aviso al móvil de los nuevos «no ha salido», uno por turno, al área Control. */
async function avisarAlMovil(s, nuevos) {
  if (!nuevos.length) return;
  const para = await require('../../services/organizacion').deArea(AREA);
  if (!para.length) return;
  const todos = ultimos.get(tipoNoSalio(s)) || nuevos;
  for (const turno of TURNOS) {
    const suyos = nuevos.filter(x => x.turno === turno);
    if (!suyos.length) continue;
    const total = todos.filter(x => x.turno === turno).length || suyos.length;
    await require('../../services/notificacionesPush').enviar(para, textoMovil(s, turno, suyos, total));
  }
}

/** El repaso de cada 2 min: las dos sedes, cada una por su lado. Nunca lanza. */
async function repasar() {
  if (process.env.CONTROL_AVISOS === 'off') return null;
  const salida = {};
  for (const s of SEDES) {
    const r = await avisos.pedir(tipoNoSalio(s));
    if (r && r.nuevos && r.nuevos.length) {
      await avisarAlMovil(s, r.nuevos).catch(e => console.error(`❌ [Control · avisos] al móvil (${s.nombre}): ${e.message}`));
    }
    const e = await avisos.pedir(tipoEspera(s));
    salida[s.sede] = {
      noSalio: r ? { emitidos: r.emitidos, cerrados: r.cerrados } : null,
      espera: e ? { emitidos: e.emitidos, cerrados: e.cerrados } : null,
    };
  }
  return salida;
}

module.exports = {
  repasar, SEDES, tipoNoSalio, tipoEspera,
  // Para las pruebas: fijar la hora (sin argumento, la de verdad).
  _conReloj: fn => { reloj = fn || (() => Date.now()); },
  // Puras, para las pruebas.
  pendientesNoSalio, comoAcaboNoSalio, pendientesEspera, comoAcaboEspera, textoMovil, nombres, horario, idDe,
};
