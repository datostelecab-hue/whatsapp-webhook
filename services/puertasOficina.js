// ============================================================
// PUERTAS DESDE EL ERP — la oficina abre y cierra un coche (27/11/2026)
// ============================================================
// Camilo: «hazme el botón de puertas en el ERP». Hasta hoy la oficina solo podía
// abrir un coche desde el bot de WhatsApp (escribiendo la matrícula, con el
// permiso de puertas). Ahora también desde la ficha del coche en Vehículos.
//
//   · QUIÉN: igual que en el bot. El rol desarrollador o quien tenga la llave
//     '/puertas' dada a mano. El superadmin no por serlo: una puerta es física
//     y se da persona a persona (services/permisos.js).
//   · CÓMO: la misma orden que el bot y el portal (puertasBot.ejecutar: Mapon
//     directo, la fila por equipo, el doble toque) y apuntada igual en
//     `puerta_comando`, con «ERP · nombre» como quien la dio. Sin comprobar la
//     sede, como la oficina en el bot.
//   · Si alguien lleva ese coche vinculado, se dice (no se impide: muchas veces
//     es para abrírselo a él).
'use strict';

const db = require('./db');
const permisos = require('./permisos');
const puertas = require('./puertasBot');

const norm = s => String(s == null ? '' : s).toUpperCase().replace(/[^A-Z0-9]/g, '');
const error = (msg, status = 400) => Object.assign(new Error(msg), { status });

/** ¿Puede abrir y cerrar coches desde el ERP? El desarrollador, o la llave '/puertas'. */
async function puede(usuario) {
  if (!usuario || !usuario.id) return false;
  if (usuario.rol === 'desarrollador') return true;
  try { return (await permisos.clavesDe(usuario.id)).has('/puertas'); } catch (_) { return false; }
}

/**
 * LO QUE SE MIRA ANTES DE MANDAR NADA (15/12/2026): quién la pide, la matrícula,
 * el coche y quién lo lleva vinculado ahora. Es el principio de `orden`, sacado
 * aparte para que el asistente de IA (modules/IA/herramientas/flota_cambios.js)
 * pueda enseñar la orden ANTES de que la persona la confirme. Solo lee la base:
 * no habla con Mapon. Los mismos errores, en el mismo orden.
 * → { vehiculo: { id, matricula }, lleva: turno | null, maponDisponible }
 */
async function comprobar({ matricula, abrir } = {}, usuario = {}) {
  if (!await puede(usuario)) throw error('Abrir y cerrar coches es de quien tiene el permiso de puertas', 403);
  const m = norm(matricula);
  if (m.length < 5) throw error('Falta la matrícula');
  if (typeof abrir !== 'boolean') throw error('Di si se abre o se cierra');
  const v = (await db.consulta(
    `SELECT id, matricula FROM vehiculo WHERE matricula_norm = $1 AND baja_at IS NULL LIMIT 1`, [m])).rows[0];
  if (!v) throw error(`El ${m} no está en Vehículos (o está de baja)`, 404);
  // Quién lo lleva ahora mismo, para decirlo.
  const fichaje = require('./fichaje');
  const lleva = await fichaje.abiertoDeCoche(v.matricula, null).catch(() => null);
  return { vehiculo: v, lleva, maponDisponible: fichaje.maponDisponible() };
}

/**
 * LA ORDEN: abrir (`abrir: true`) o cerrar un coche por su matrícula.
 * → { ok, titulo, texto, lleva }
 */
async function orden({ matricula, abrir } = {}, usuario = {}) {
  const { vehiculo: v, lleva } = await comprobar({ matricula, abrir }, usuario);
  const nombre = [usuario.nombre, usuario.apellidos].filter(Boolean).join(' ').trim() || `Usuario ${usuario.id}`;
  const r = await puertas.ejecutar({
    telefono: `erp:${usuario.id}`, conductorId: null, nombre: `ERP · ${nombre}`.slice(0, 120),
    matricula: v.matricula, unitId: '', abrir, sede: null,
  });
  const que = abrir ? 'abrir' : 'cerrar';
  const quien = lleva ? ` Lo lleva vinculado ${lleva.nombre}.` : '';
  if (r.ok) {
    return { ok: true, lleva: lleva ? lleva.nombre : null, titulo: `Orden de ${que} enviada`,
      texto: `${v.matricula}: Mapon ha aceptado la orden (no confirma que el coche la haya hecho). Si en unos segundos no responde, vuelve a pulsar una vez.${quien}` };
  }
  return { ok: false, lleva: lleva ? lleva.nombre : null,
    titulo: r.motivo === 'sin-respuesta' ? 'Sin confirmación de Mapon' : `No se ha podido ${que}`,
    texto: `${v.matricula}: ${puertas.textoFallo(r, abrir)}${quien}` };
}

module.exports = { orden, comprobar, puede };
