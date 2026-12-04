// ============================================================
// FLOTA VIVA · LA MATRÍCULA DE CADA COCHE DE BOLT, CON FECHAS (04/12/2026)
// ============================================================
// El 26/11/2026 a las 09:35 BOLT le cambió la matrícula a dos de sus coches: el
// identificador que era el 5646MDM pasó a llamarse «5631LBW», y el del 2903LZH,
// «9753LNT». El padrón pisaba la matrícula en `fv_vehiculo` y, como todo lee el
// coche de un tramo por su identificador, el PASADO entero de esos dos coches
// pasó a leerse con la matrícula nueva. Camilo vio la cuenta en el banco de KM:
// un conductor con 1.013 km fuera de BOLT (eran ~190) y otro con 1,6 (eran ~210).
//
// LO QUE SE HACE AHORA. Cuando el padrón ve que BOLT ha cambiado la matrícula de
// un identificador (`cambiosDe`), antes de guardar la nueva:
//
//   · Se crea un coche ARCHIVO, `<uuid>@<aaaammddhhmm en UTC>`, con la
//     matrícula y el equipo de Mapon DE ANTES (`partir`).
//   · Los tramos CERRADOS que empezaron antes del cambio pasan a él, y también
//     las incidencias y los cortes de días anteriores.
//   · Queda apuntado en `fv_vehiculo_cambio`, y Operaciones recibe una tarjeta
//     en el tablero (`avisar`): si los conductores siguen eligiendo ese coche en
//     la app de BOLT con la matrícula que no es, sus viajes caen en otro coche.
//
// Por qué un archivo y no una tabla con fechas que cada consulta mire: hay más
// de veinte consultas que leen el coche de un tramo por su identificador
// (`JOIN fv_vehiculo ON uuid = vehiculo_uuid`), algunas de las más cargadas del
// ERP. Con el archivo, todas siguen igual y ven la matrícula que el coche tenía
// cuando se hizo el tramo. Lo que cruza los km de Mapon con los coches POR
// EQUIPO (`mapon_unit`) ya no puede contar dos filas del mismo coche: va por
// `rutas.COCHE_DE_EQUIPO` (una fila por equipo).
//
// EL TRAMO ABIERTO no se parte: se queda con el identificador y, por tanto, con
// la matrícula nueva. Son como mucho unas horas y partirlo tocaría el estado del
// motor en caliente.
//
// Un archivo no lo mira el motor (`pasada`), no sale en el ahora y el padrón no
// lo toca: BOLT no lo conoce.
'use strict';

const db = require('./db');

const TIPO_TARJETA = 'coche_bolt_matricula';

/** La matrícula sin espacios ni guiones y en mayúsculas: «5646 MDM» y «5646MDM» son la misma. */
const norm = m => String(m || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** El identificador del archivo: el de BOLT, «@» y el minuto del cambio en UTC (aaaammddhhmm). */
function idArchivo(uuid, cuando) {
  const d = new Date(cuando);
  if (Number.isNaN(+d)) throw new Error('idArchivo: la hora del cambio no se entiende');
  const p = n => String(n).padStart(2, '0');
  return `${uuid}@${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}`;
}

/**
 * Los cambios de matrícula que trae un padrón. Puro.
 *   previos  [{ uuid, matricula }] lo que había en la base (solo coches de BOLT, sin archivos)
 *   nuevos   [{ uuid, matricula }] lo que dice BOLT ahora
 * → [{ uuid, de, a }]. Una matrícula que falta en uno de los dos no es un
 * cambio (el padrón ya se queda con la de antes), y tampoco lo es la misma
 * escrita de otra forma.
 */
function cambiosDe(previos, nuevos) {
  const antes = new Map((previos || []).map(v => [v.uuid, v.matricula]));
  const vistos = new Set();
  const out = [];
  for (const v of nuevos || []) {
    if (!v || !v.uuid || vistos.has(v.uuid)) continue;
    vistos.add(v.uuid);
    const de = antes.get(v.uuid);
    if (de && v.matricula && norm(de) !== norm(v.matricula)) out.push({ uuid: v.uuid, de, a: v.matricula });
  }
  return out;
}

/**
 * GUARDA LO DE ANTES DE UN CAMBIO DE MATRÍCULA, dentro de `cli` (una transacción
 * del pool de la flota viva): el archivo con la matrícula y el equipo de antes,
 * y con él los tramos cerrados que empezaron antes de `cuando` y las incidencias
 * y cortes de los días anteriores. Hay que llamarlo ANTES de guardar la
 * matrícula nueva: el equipo de Mapon que se copia es el que tenía.
 * → { id, uuid, de, a, cuando, archivo, tramos } o null si el coche no estaba.
 */
async function partir(cli, { uuid, de, a, cuando = new Date(), origen = 'padron' }) {
  const v = (await cli.query(
    `SELECT uuid, flota_id, mapon_unit FROM fv_vehiculo WHERE uuid = $1 AND archivo_de IS NULL FOR UPDATE`, [uuid])).rows[0];
  if (!v) return null;
  const archivo = idArchivo(uuid, cuando);
  const hora = new Date(cuando).toISOString();
  await cli.query(
    `INSERT INTO fv_vehiculo (uuid, matricula, flota_id, mapon_unit, visto_at, archivo_de, archivo_hasta)
     VALUES ($1, $2, $3, $4, $5::timestamptz, $6, $5::timestamptz)
     ON CONFLICT (uuid) DO NOTHING`,
    [archivo, String(de).slice(0, 15), v.flota_id, v.mapon_unit, hora, uuid]);
  const t = await cli.query(
    `UPDATE fv_tramo SET vehiculo_uuid = $2
      WHERE vehiculo_uuid = $1 AND hasta IS NOT NULL AND desde < $3::timestamptz`, [uuid, archivo, hora]);
  // Las incidencias y los cortes son de un coche y un día: los de antes del día
  // del cambio, con la matrícula de antes.
  for (const tabla of ['fv_incidencia', 'fv_corte']) {
    await cli.query(
      `UPDATE ${tabla} SET vehiculo_uuid = $2
        WHERE vehiculo_uuid = $1 AND dia_operativo < ($3::timestamptz AT TIME ZONE 'Europe/Madrid')::date`, [uuid, archivo, hora]);
  }
  const c = await cli.query(
    `INSERT INTO fv_vehiculo_cambio (uuid, de_matricula, a_matricula, cuando, archivo, tramos, origen)
     VALUES ($1, $2, $3, $4::timestamptz, $5, $6, $7) RETURNING id`,
    [uuid, String(de).slice(0, 15), String(a).slice(0, 15), hora, archivo, t.rowCount || 0, origen]);
  return { id: Number(c.rows[0].id), uuid, de, a, cuando: hora, archivo, tramos: t.rowCount || 0 };
}

/**
 * VUELVE A PONER EN SU ARCHIVO los tramos cerrados que están en un coche de BOLT
 * pero empezaron antes de un cambio de matrícula suyo: los que el backfill
 * reconstruye desde los apuntes de BOLT, que solo saben del identificador. Cada
 * tramo va al primer archivo cuyo cambio es posterior a él. → cuántos movió.
 */
async function reaplicar(cli = null) {
  const sql = `
    UPDATE fv_tramo t SET vehiculo_uuid = a.uuid
      FROM fv_vehiculo a
     WHERE a.archivo_de = t.vehiculo_uuid
       AND t.hasta IS NOT NULL AND t.desde < a.archivo_hasta
       AND NOT EXISTS (SELECT 1 FROM fv_vehiculo b
                        WHERE b.archivo_de = a.archivo_de AND b.archivo_hasta < a.archivo_hasta
                          AND t.desde < b.archivo_hasta)`;
  const r = await (cli ? cli.query(sql) : db.consulta(sql));
  return r.rowCount || 0;
}

/** Cuándo, en hora de Madrid, para el texto de la tarjeta. */
const enMadrid = iso => new Date(iso).toLocaleString('es-ES', {
  timeZone: 'Europe/Madrid', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

/** El texto de la tarjeta de un cambio. Puro. */
function textoTarjeta({ de, a, cuando, tramos }) {
  return {
    titulo: `BOLT le cambió la matrícula a un coche: era ${norm(de)} y ahora dice ${norm(a)}`.slice(0, 200),
    descripcion: `Desde el ${enMadrid(cuando)}, BOLT llama ${norm(a)} al coche que hasta entonces era el ${norm(de)}. `
      + 'Lo de antes se ha guardado con la matrícula de antes'
      + (tramos ? ` (${tramos} tramo${tramos === 1 ? '' : 's'})` : '') + '. '
      + `Comprueba en la flota de BOLT que el ${norm(de)} y el ${norm(a)} tienen cada uno su ficha y su matrícula: `
      + 'mientras los conductores elijan en la app un coche con la matrícula que no es, sus viajes caen en otro coche '
      + 'y el banco de KM y los km por coche salen mal.',
  };
}

let tipoRegistrado = false;
/** El tipo de tarjeta, en el tablero (una vez por proceso). */
function registrarTarjeta() {
  if (tipoRegistrado) return;
  try {
    require('../tablero').registrarTipo(TIPO_TARJETA, { etiqueta: 'Coche cambiado en BOLT', abrir: 'Abrir los vehículos' });
    tipoRegistrado = true;
  } catch (e) {
    console.warn('⚠️  [FLOTA VIVA] El tipo de tarjeta de los cambios de matrícula no se registró:', e.message);
  }
}

/**
 * EL AVISO A OPERACIONES: una tarjeta en el tablero por cambio, a quien sube a
 * BOLT la documentación de los coches (la función «documentacion_vehiculos»);
 * sin nadie, «por asignar». Va DESPUÉS de guardar el cambio y nunca lanza: un
 * aviso que no sale no deshace el archivo.
 */
async function avisar(cambio) {
  console.warn(`🔁 [FLOTA VIVA] BOLT cambió la matrícula del coche ${cambio.uuid}: ${cambio.de} → ${cambio.a}. `
    + `Lo de antes (${cambio.tramos} tramos) queda en ${cambio.archivo}.`);
  try {
    registrarTarjeta();
    const tablero = require('../tablero');
    const principal = require('../db');
    const quienes = await require('../organizacion').quienes('documentacion_vehiculos', { conSuplentes: false }).catch(() => []);
    const { titulo, descripcion } = textoTarjeta(cambio);
    await principal.transaccion(cli => tablero.nacer(cli, {
      tipo: TIPO_TARJETA, origenId: String(cambio.id), enlace: '/vehiculos', titulo, descripcion,
      responsableId: quienes.length ? quienes[0].id : null, plazoDias: 1,
    }));
  } catch (e) {
    console.error('⚠️  [FLOTA VIVA] El aviso del cambio de matrícula no salió:', e.message);
  }
}

registrarTarjeta();

module.exports = { norm, idArchivo, cambiosDe, partir, reaplicar, avisar, textoTarjeta, TIPO_TARJETA };
