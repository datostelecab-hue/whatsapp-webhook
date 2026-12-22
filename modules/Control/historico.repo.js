// ============================================================
// HISTÓRICO DE CONTROL — repositorio
// ============================================================
// El SQL del parte, y nada más. Lo que se hace con estas filas —cruzarlas con
// el cockpit, con las J y con las alertas de franja— vive en `historico.service`.

const db = require('../../services/db');
// Cada Histórico lee las llamadas de SU sede (db/335, 21/12/2026); sin sede,
// las de Madrid. Antes de aplicar la migración no hay columna: Madrid lee todas,
// como siempre, y otra sede ninguna (las suyas aún no se pueden apuntar).
const { SEDE_MADRID, modoSede } = require('../../services/repo/llamadas');

/** Todas las llamadas de una jornada de una sede, con lo que se contestó de cada alerta. */
async function llamadasDelDia(dia, { sede = SEDE_MADRID } = {}) {
  const s = String(sede || '').trim().toLowerCase() || SEDE_MADRID;
  const modo = await modoSede('llamada_seguimiento', s);
  if (modo === 'nada') return [];
  const porSede = modo === 'columna';
  const r = await db.consulta(
    `SELECT l.id, l.conductor_id, l.tipo, l.resultado, l.nota, l.origen, l.turno,
            l.creado_at,
            to_char(l.creado_at AT TIME ZONE 'Europe/Madrid', 'HH24:MI') AS hora,
            COALESCE(u.nombre, '(sin usuario)') AS agente,
            COALESCE(
              (SELECT json_agg(json_build_object(
                        'alerta', a.alerta, 'etiqueta', a.etiqueta, 'comentario', a.comentario)
                      ORDER BY a.id)
                 FROM llamada_alerta a WHERE a.llamada_id = l.id), '[]'::json) AS alertas
       FROM llamada_seguimiento l
       LEFT JOIN usuario u ON u.id = l.usuario_id
      WHERE l.dia_operativo = $1::date${porSede ? ' AND l.sede = $2' : ''}
      ORDER BY l.creado_at`, porSede ? [dia, s] : [dia]);
  return r.rows.map(x => ({
    id: String(x.id), conductorId: String(x.conductor_id), hora: x.hora, at: x.creado_at,
    agente: x.agente, tipo: x.tipo || '', resultado: x.resultado || '',
    nota: x.nota || '', origen: x.origen || '', turno: x.turno || '',
    alertas: x.alertas || [],
  }));
}

/**
 * EL NOMBRE DE LA FICHA de unas personas. Hace falta para la celda del plan que
 * trae el id y no el nombre: la de alguien que ya no está en la plantilla del
 * planificador (una baja voluntaria del mismo día, p. ej.).
 */
async function nombres(ids) {
  if (!ids.length) return new Map();
  const r = await db.consulta(
    `SELECT c.id,
            COALESCE(NULLIF(btrim(c.nombre_bolt), ''), btrim(c.nombre || ' ' || COALESCE(c.apellidos, ''))) AS nombre
       FROM conductor c
      WHERE c.id = ANY($1::bigint[])`, [ids.map(Number)]);
  return new Map(r.rows.map(x => [String(x.id), x.nombre || '']));
}

module.exports = { llamadasDelDia, nombres };
