// ============================================================
// LAS HERRAMIENTAS DE LA IA: EL DESARROLLADOR (etapa 2, 15/12/2026)
// ============================================================
// Para que Camilo deje de necesitar la URL de la base de producción en su
// ordenador. Lo que miraba con ella se lo pide a su IA, que entra por el ERP
// con su usuario. Las cuatro SOLO LEEN:
//
//   · estado_migraciones — aplicadas, pendientes y modificadas (la huella del
//     corredor). Aplicar sigue siendo cosa de /migraciones.
//   · libro_auditoria — quién cambió qué y cuándo (db/245), sin secretos.
//   · consulta_sql — SQL de solo lectura con siete frenos (ver la cabecera de
//     modules/IA/desarrollo.service.js): una sentencia, SELECT/WITH, READ ONLY,
//     coste estimado con tope, 15 s, una a la vez, 500 filas.
//   · cuentas_bolt — las cuentas de BOLT de Madrid y Barcelona por estado, con
//     su última actividad.
//
// SOLO EL ROL DESARROLLADOR (`puedeUsar`), como /migraciones y /explorador
// (sesion.requiereDesarrollador: el superadmin no). A los demás ni se les
// ofrecen. El servicio lo vuelve a comprobar.
'use strict';

const desarrollo = require('../desarrollo.service');

const esDesarrollador = q => !!q && q.rol === 'desarrollador';

const estadoMigraciones = {
  nombre: 'estado_migraciones',
  titulo: 'Estado de las migraciones de la base',
  descripcion: 'Qué migraciones de db/ están aplicadas en la base de este ERP (las últimas N, con su fecha), cuáles están '
    + 'pendientes con el código desplegado y cuáles se modificaron después de aplicarse (la misma huella que el corredor, '
    + 'services/migraciones.js). Solo lee: no aplica nada (eso se hace en /migraciones). Solo para el desarrollador.',
  ruta: ['GET', '/migraciones/api/estado'],
  puedeUsar: esDesarrollador,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      ultimas: { type: 'integer', minimum: 1, maximum: 100, default: 10, description: 'Cuántas de las últimas aplicadas enseñar.' },
    },
    additionalProperties: false,
  },
  async ejecutar(args, quien) {
    return desarrollo.estadoMigraciones({ quien, ultimas: args.ultimas });
  },
};

const libroAuditoria = {
  nombre: 'libro_auditoria',
  titulo: 'Libro de auditoría: quién cambió qué',
  descripcion: 'El libro de auditoría del ERP (tabla auditoria, db/245): cada alta, cambio y borrado de las tablas vigiladas, '
    + 'con quién, desde dónde (origen: la pantalla, «ia · <herramienta>» para lo que hizo la IA, una tarea, una migración), '
    + 'el motivo y los campos que cambiaron. Lo más nuevo primero. Filtra por tabla (y registro: su id como texto), por '
    + 'persona (usuario_id), por origen (empieza por), por acción (alta, cambio, estado, aprobacion, anulacion, borrado…) y '
    + 'por fechas (AAAA-MM-DD, hasta 366 días). Sin registro ni persona, los últimos 30 días. con_filas añade la fila '
    + 'entera de antes y de después. Nunca saca contraseñas ni huellas. Solo lee. Solo para el desarrollador.',
  ruta: ['GET', '/explorador/api/datos'],
  puedeUsar: esDesarrollador,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      tabla: { type: 'string', pattern: '^[a-z_][a-z0-9_]{0,62}$', description: 'La tabla del registro (p. ej. «tarea», «usuario»).' },
      registro: { type: 'string', minLength: 1, maxLength: 80, description: 'Su clave, como texto (el id). Necesita tabla.' },
      usuario_id: { type: 'integer', minimum: 1, description: 'Lo que hizo esta persona (id de usuario del ERP).' },
      desde: { type: 'string', format: 'date', description: 'Desde este día (AAAA-MM-DD, hora de Madrid).' },
      hasta: { type: 'string', format: 'date', description: 'Hasta este día, incluido.' },
      origen: { type: 'string', minLength: 1, maxLength: 60, description: 'El origen empieza por esto (p. ej. «ia · » para lo que hizo la IA).' },
      accion: { type: 'string', pattern: '^[a-z_]{1,24}$', description: 'alta, cambio, estado, aprobacion, rechazo, anulacion, borrado, lectura…' },
      con_filas: { type: 'boolean', default: false, description: 'Añadir la fila entera de antes y de después (ocupa mucho).' },
      limite: { type: 'integer', minimum: 1, maximum: 200, default: 50, description: 'Cuántas filas como mucho.' },
    },
    additionalProperties: false,
  },
  async ejecutar(args, quien) {
    return desarrollo.libro({
      quien, tabla: args.tabla, registro: args.registro, usuarioId: args.usuario_id, desde: args.desde, hasta: args.hasta,
      origen: args.origen, accion: args.accion, conFilas: args.con_filas, limite: args.limite,
    });
  },
};

const consultaSql = {
  nombre: 'consulta_sql',
  titulo: 'Consulta SQL de solo lectura',
  descripcion: 'Ejecuta UNA consulta SQL de solo lectura (que empiece por SELECT o WITH) contra la base de este ERP y devuelve '
    + 'sus columnas y filas. Frenos: una sola sentencia; nada que escriba ni bloquee; transacción READ ONLY que se deshace; '
    + 'antes se estima su coste (EXPLAIN) y si pasa del tope no se ejecuta; 15 s como mucho; una a la vez en todo el ERP; '
    + 'como mucho 500 filas y unos 38.000 caracteres. Las fechas y horas llegan como texto en hora de Madrid; un bytea, '
    + 'solo su tamaño; las columnas de secretos (contraseñas, huellas, IBAN cifrado, PIN), ocultas. Úsala con WHERE por '
    + 'columnas con índice, rangos de fechas cortos y agregados (count, sum, group by) en vez de traer filas. Si dice que '
    + 'es cara o que tardó, afínala; no la repitas igual. Solo para el desarrollador.',
  ruta: ['POST', '/explorador/api/consulta'],
  puedeUsar: esDesarrollador,
  coste: 'alto',
  entrada: {
    type: 'object',
    properties: {
      sql: { type: 'string', minLength: 1, maxLength: 20000, description: 'La consulta (SELECT o WITH), sin parámetros $1.' },
      max_filas: { type: 'integer', minimum: 1, maximum: 500, default: 200, description: 'Cuántas filas devolver como mucho.' },
    },
    required: ['sql'],
    additionalProperties: false,
  },
  async ejecutar(args, quien) {
    return desarrollo.consulta({ quien, sql: args.sql, maxFilas: args.max_filas });
  },
};

const cuentasBolt = {
  nombre: 'cuentas_bolt',
  titulo: 'Cuentas de BOLT por sede y estado',
  descripcion: 'Las cuentas de BOLT de Madrid y de Barcelona (las de las empresas de cada sede): cuántas hay por estado '
    + '(activa, desactivada, suspendida, bloqueada, inactiva, «que BOLT ya no da») y la lista con el nombre en BOLT, el '
    + 'estado, la ficha enlazada (si la hay), la última actividad (el último cambio de estado que trajo la ingesta) y la '
    + 'última vez que el padrón la vio. Filtra por sede, estado, si está enlazada a una ficha y un trozo del nombre. Lo '
    + 'más reciente primero. Sin uuid, teléfono ni correo. Solo lee. Solo para el desarrollador.',
  ruta: ['GET', '/plantilla/api/bolt/estado'],
  puedeUsar: esDesarrollador,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      sede: { type: 'string', enum: ['madrid', 'barcelona', 'las_dos'], default: 'las_dos' },
      estado: { type: 'string', enum: Object.keys(desarrollo.ESTADO_DE), description: 'Solo las de este estado.' },
      enlazada: { type: 'boolean', description: 'true: solo las enlazadas a una ficha; false: solo las libres.' },
      buscar: { type: 'string', minLength: 2, maxLength: 60, description: 'Un trozo del nombre en BOLT.' },
      limite: { type: 'integer', minimum: 1, maximum: 200, default: 50, description: 'Cuántas cuentas por sede como mucho.' },
    },
    additionalProperties: false,
  },
  async ejecutar(args, quien) {
    return desarrollo.cuentasBolt({
      quien, sede: args.sede, estado: args.estado, enlazada: args.enlazada, buscar: args.buscar, limite: args.limite,
    });
  },
};

module.exports = [estadoMigraciones, libroAuditoria, consultaSql, cuentasBolt];
