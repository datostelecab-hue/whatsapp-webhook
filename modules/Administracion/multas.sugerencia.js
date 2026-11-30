// ============================================================
// QUIÉN LLEVABA EL COCHE: LA SUGERENCIA DE CONDUCTOR (ítem 11, db/313)
// ============================================================
// Ignacio: «Con la matrícula, la fecha y la hora de la multa, el ERP cruza el
// turno asignado y el servicio de Bolt, y propone el conductor con el dato que lo
// respalda. Si hay más de un candidato o ninguno, lo marca como dudoso».
//
// Camilo (30/11/2026) eligió las TRES fuentes, y que el titular «por descarte»
// sea el PLANIFICADO en ese turno:
//   · BOLT: quién estaba conectado con ese coche a esa hora (`fv_tramo`, con
//     las cuentas prestadas). Solo vale si el instante cae dentro de un tramo
//     conectado o a menos de media hora del último rastro: la misma regla que
//     los excesos de velocidad (más allá, el relevo pudo llevárselo otro).
//   · El cuadrante: a quién le tocaba ese coche en ese turno (`f_cobertura`,
//     sin quien estaba de vacaciones, de baja o librando).
//   · El fichaje del turno: quién fichó ese turno con esa matrícula.
//
// Dudosa si: la hora cae en un cambio de turno (a menos de N minutos de las
// 05:00 o de las 17:00), las fuentes no dicen la misma persona, o ninguna sabe.
//
// Lo de abajo está partido en dos: `decidir` y `turnoDe` son puros (se prueban
// sin base) y `sugerir` lee las tres fuentes.
'use strict';

const db = require('../../services/db');
const calendario = require('../../services/calendario');
const { HORA_DIA, HORA_NOCHE } = require('../../services/nucleo');

// La misma ventana que los excesos de velocidad (Sanciones de velocidad.md).
const VENTANA_BOLT_SEG = 30 * 60;
const FUENTES = { bolt: 'BOLT', cuadrante: 'Cuadrante', fichaje: 'Fichaje del turno' };

const dmy = iso => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
const hm = min => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(Math.round(min % 60)).padStart(2, '0')}`;
const normMat = m => String(m || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * El turno al que pertenece un instante, y si cae en un cambio de turno.
 * Día: de las 05:00 a las 17:00; noche: de las 17:00 a las 05:00 del día
 * siguiente (la de madrugada es la noche de la víspera).
 * → { dia: 'aaaa-mm-dd', turno: 'dia'|'noche', cambio: bool, minutosAlCambio, cambioA: 'hh:mm' }
 */
function turnoDe(instante, { ventanaMin = 60 } = {}) {
  const { fecha, min } = calendario.partesMadrid(instante);
  const D = HORA_DIA * 60, N = HORA_NOCHE * 60;
  let dia = fecha, turno;
  if (min >= D && min < N) turno = 'dia';
  else if (min >= N) turno = 'noche';
  else { turno = 'noche'; dia = calendario.sumarDias(fecha, -1); }
  // La distancia al relevo más cercano (05:00 o 17:00), también cruzando la medianoche.
  const distancias = [D, N, D + 1440, N - 1440].map(c => ({ c, d: Math.abs(min - c) }));
  const cerca = distancias.reduce((a, b) => (b.d < a.d ? b : a));
  return { dia, turno, cambio: cerca.d <= ventanaMin, minutosAlCambio: Math.round(cerca.d), cambioA: hm((cerca.c + 1440) % 1440) };
}

/**
 * Junta lo que dice cada fuente y decide (puro).
 *   entrada: { turno: turnoDe(...), cuadrante: [{ conductorId, nombre, rol }], bolt: { conductorId, nombre, texto } | null,
 *              boltNota: texto | null, fichaje: { conductorId, nombre, texto } | null, cuadranteTexto }
 * → { candidatos: [{ conductorId, nombre, fuentes: [{ fuente, texto }] }], propuesto, titular, dudosa, motivo, notas }
 */
function decidir({ turno, cuadrante = [], bolt = null, boltNota = null, fichaje = null } = {}) {
  const porId = new Map();
  const suma = (conductorId, nombre, fuente, texto) => {
    if (!conductorId) return;
    const k = String(conductorId);
    if (!porId.has(k)) porId.set(k, { conductorId: k, nombre: nombre || '', fuentes: [] });
    const c = porId.get(k);
    if (!c.nombre && nombre) c.nombre = nombre;
    c.fuentes.push({ fuente, texto });
  };
  const etTurno = turno ? `el turno de ${turno.turno === 'dia' ? 'día' : 'noche'} del ${dmy(turno.dia)}` : 'ese turno';
  for (const p of cuadrante) {
    suma(p.conductorId, p.nombre, 'cuadrante', `Le tocaba este coche en ${etTurno} (${p.rol === 'CT' ? 'correturnos' : 'fijo'}).`);
  }
  if (bolt) suma(bolt.conductorId, bolt.nombre, 'bolt', bolt.texto);
  if (fichaje) suma(fichaje.conductorId, fichaje.nombre, 'fichaje', fichaje.texto);

  const candidatos = [...porId.values()]
    .sort((a, b) => b.fuentes.length - a.fuentes.length || a.nombre.localeCompare(b.nombre, 'es'));
  // El titular «por descarte»: el planificado en ese turno, si hay uno solo.
  const titular = cuadrante.length === 1
    ? { conductorId: String(cuadrante[0].conductorId), nombre: cuadrante[0].nombre, texto: `Planificado con este coche en ${etTurno}.` }
    : null;

  let motivo = null;
  if (turno && turno.cambio) motivo = `Cae en un cambio de turno: a ${turno.minutosAlCambio} min de las ${turno.cambioA}.`;
  else if (!candidatos.length) motivo = 'Ninguna fuente sabe quién llevaba el coche a esa hora.';
  else if (candidatos.length > 1) motivo = `Las fuentes no dicen la misma persona: ${candidatos.length} candidatos.`;
  const dudosa = !!motivo;
  const notas = [];
  if (boltNota) notas.push(boltNota);
  if (cuadrante.length > 1) notas.push(`El cuadrante tenía ${cuadrante.length} personas con este coche en ${etTurno}.`);
  return {
    candidatos, titular, dudosa, motivo, notas,
    propuesto: dudosa ? null : { conductorId: candidatos[0].conductorId, nombre: candidatos[0].nombre },
  };
}

// ── Lo que dice cada fuente ─────────────────────────────────────────────────

/** El cuadrante: quién tenía ese coche en ese turno (sin ausentes ni libranzas). */
async function delCuadrante(matricula, turno) {
  const r = await db.consulta(
    `SELECT f.conductor_id::text AS "conductorId", f.rol,
            btrim(COALESCE(c.apellidos || ', ', '') || c.nombre) AS nombre
       FROM f_cobertura($1::date, $1::date) f
       JOIN vehiculo v ON v.id = f.vehiculo_id
       JOIN turno t    ON t.id = f.turno_id
       JOIN conductor c ON c.id = f.conductor_id
      WHERE v.matricula_norm = $2 AND t.codigo = $3
      ORDER BY f.rol DESC, f.slot`, [turno.dia, normMat(matricula), turno.turno]);
  return r.rows;
}

/** El fichaje del turno: quién fichó con esa matrícula a esa hora. */
async function delFichaje(matricula, instante) {
  const f = await require('../../services/repo/fichajeTurno').quienLlevaba(normMat(matricula), Math.floor(instante.getTime() / 1000));
  if (!f || !f.conductorId) return null;
  const hora = s => (s ? hm(calendario.partesMadrid(new Date(s * 1000)).min) : null);
  return { conductorId: f.conductorId, nombre: f.nombre,
    texto: `Fichó el turno con este coche${f.inicio ? ` a las ${hora(f.inicio)}` : ''}${f.fin ? ` y lo cerró a las ${hora(f.fin)}` : ' y no lo había cerrado'}.` };
}

/**
 * BOLT: quién estaba conectado con ese coche. Con la cuenta prestada, la persona
 * que la usaba ese día. → { bolt, boltNota }
 */
async function deBolt(matricula, instante) {
  const vrepo = require('../Operaciones/velocidad.repo');
  const fresca = await vrepo.frescuraIngesta();
  if (!fresca || fresca.getTime() < instante.getTime()) return { bolt: null, boltNota: 'BOLT todavía no tiene datos de esa hora.' };
  const m = await vrepo.quienConducia(matricula, instante.toISOString());
  if (!m) return { bolt: null, boltNota: 'BOLT no tiene a nadie con este coche antes de esa hora.' };
  const dia = calendario.partesMadrid(instante).fecha;
  const r = await db.consulta(
    `SELECT COALESCE(pr.conductor_id, e.conductor_id)::text AS "conductorId",
            (pr.conductor_id IS NOT NULL) AS prestada,
            btrim(COALESCE(c.apellidos || ', ', '') || c.nombre) AS nombre
       FROM conductor_externo e
       LEFT JOIN LATERAL (SELECT f.conductor_id FROM cuenta_fantasma f
                           WHERE f.cuenta_id = e.id AND f.desde <= $2::date AND (f.hasta IS NULL OR f.hasta >= $2::date)
                           ORDER BY f.desde DESC LIMIT 1) pr ON TRUE
       LEFT JOIN conductor c ON c.id = COALESCE(pr.conductor_id, e.conductor_id)
      WHERE e.sistema = 'bolt' AND e.externo_id = $1
      LIMIT 1`, [m.driverUuid, dia]);
  const x = r.rows[0];
  if (!x || !x.conductorId) return { bolt: null, boltNota: 'La cuenta de BOLT que llevaba el coche no está enlazada con ninguna ficha.' };
  const tramo = `${m.desde ? m.desde.slice(11) : '?'}–${m.hasta ? m.hasta.slice(11) : 'sigue'}`;
  if (!m.dentro && m.antiguedadSeg > VENTANA_BOLT_SEG) {
    return { bolt: null, boltNota: `En BOLT, el último con este coche fue ${x.nombre}, pero hacía ${Math.round(m.antiguedadSeg / 60)} min (${m.desconectado ? 'desconectado' : 'sin rastro'}): no sirve de prueba.` };
  }
  return {
    bolt: { conductorId: x.conductorId, nombre: x.nombre,
      texto: m.dentro
        ? `Estaba conectado en BOLT con este coche (tramo ${tramo})${x.prestada ? ', con una cuenta prestada' : ''}.`
        : `Fue el último en BOLT con este coche, ${Math.round(m.antiguedadSeg / 60)} min antes${x.prestada ? ', con una cuenta prestada' : ''}.` },
    boltNota: null,
  };
}

/**
 * LA SUGERENCIA de una multa: lee las tres fuentes y decide. Una fuente que
 * falla no tumba las otras: queda como nota.
 */
async function sugerir(matricula, instante, { ventanaMin = 60 } = {}) {
  const t = instante instanceof Date ? instante : new Date(instante);
  const turno = turnoDe(t, { ventanaMin });
  const notas = [];
  const intenta = async (nombre, fn, porDefecto) => {
    try { return await fn(); } catch (e) { notas.push(`${FUENTES[nombre]}: no se pudo leer (${e.message}).`); return porDefecto; }
  };
  const [cuadrante, b, fichaje] = await Promise.all([
    intenta('cuadrante', () => delCuadrante(matricula, turno), []),
    intenta('bolt', () => deBolt(matricula, t), { bolt: null, boltNota: null }),
    intenta('fichaje', () => delFichaje(matricula, t), null),
  ]);
  const d = decidir({ turno, cuadrante, bolt: b.bolt, boltNota: b.boltNota, fichaje });
  return { ...d, notas: [...d.notas, ...notas], turno, calculada: new Date().toISOString() };
}

module.exports = { turnoDe, decidir, sugerir, FUENTES, VENTANA_BOLT_SEG };
