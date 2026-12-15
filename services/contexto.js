// ============================================================
// EL CONTEXTO DE CADA PETICIÓN: QUIÉN Y DESDE DÓNDE (23/11/2026)
// ============================================================
// Para que el libro de auditoría (db/245, db/278) sepa QUIÉN hizo cada cambio
// sin que cada función tenga que pasarlo a mano. Camilo: «que se guarde en
// base de datos y ya. Que yo te pregunte (…) quién le cambió este dato a X
// conductor».
//
// app.js abre el contexto al llegar cada petición (la ruta) y le pone el
// usuario en cuanto se carga la sesión; el portal, la ficha del conductor; una
// tarea programada, su clave. services/db.js lo lee al escribir y se lo pasa a
// la base (telecab.usuario_id, telecab.origen), que es lo que lee el
// disparador del libro. Lo que firma el código a mano (libro.conFirma) manda
// sobre esto: se escribe después.
'use strict';

const { AsyncLocalStorage } = require('async_hooks');

const almacen = new AsyncLocalStorage();

/** Ejecuta `fn` con este contexto: { usuarioId, origen }. */
const correr = (datos, fn) => almacen.run({ ...datos }, fn);

/** El contexto de ahora (o null fuera de una petición o tarea). */
const actual = () => almacen.getStore() || null;

/** Completa el contexto de ahora (p. ej. el usuario, cuando ya se sabe). */
function poner(datos) {
  const c = almacen.getStore();
  if (c) Object.assign(c, datos);
}

/** El middleware de Express: abre el contexto con la ruta. */
const middleware = (req, res, next) =>
  correr({ usuarioId: null, origen: `${req.method} ${String(req.originalUrl || req.url || '').split('?')[0]}`.slice(0, 60) }, next);

/**
 * EL PORQUÉ DE UN CAMBIO (24/11/2026). Lo que se escriba dentro de `fn` lleva
 * `motivo` en el libro (telecab.libro_motivo), con el mismo quién y desde dónde de
 * la petición. Para los cambios que se hacen por una razón que hay que poder
 * leer después: corregir unas vacaciones que ya pasaron.
 */
const conMotivo = (motivo, fn) => {
  const c = actual() || {};
  const suyo = String(motivo || '').slice(0, 2000);
  // Dentro de un cambio confirmado a la IA (db/328), el porqué de la IA no se
  // pierde: va detrás del de la pantalla (ver firmaDeLaIA).
  return correr({ ...c, motivo: c.iaCambio && c.iaMotivo ? `${suyo} · ${c.iaMotivo}`.slice(0, 2000) : suyo }, fn);
};

/**
 * LO QUE HACE LA IA, EN EL LIBRO (15/12/2026, db/328). Un cambio que la persona
 * le confirmó a su asistente de IA corre con `iaCambio` en el contexto, su
 * origen ('ia · <herramienta>') y su motivo, también en `iaMotivo` ('Pedido a
 * la IA (…) y confirmado por la persona (…) · propuesta N'), que pone
 * modules/IA/propuestas.service.js. Pero muchas funciones de servicio firman su
 * transacción a mano (libro.conFirma, la firma de las J) con el origen de SU
 * pantalla, y esa firma manda sobre la del contexto: el libro diría «tablero»
 * y se perdería que lo pidió la IA.
 *
 * Las que firman a mano pasan su origen y su motivo por aquí. Dentro de un
 * cambio de la IA, el origen es el de la IA y el motivo lleva los dos (el de la
 * pantalla primero, si lo hay); la persona y la acción siguen siendo las que
 * firmó la pantalla. Fuera de un cambio de la IA, devuelve lo mismo que recibe.
 */
function firmaDeLaIA({ origen, motivo } = {}) {
  const c = actual();
  if (!c || !c.iaCambio) return { origen, motivo };
  const deLaIA = c.iaMotivo || c.motivo || '';
  const suyo = String(motivo == null ? '' : motivo).trim();
  return { origen: c.origen, motivo: suyo ? `${suyo} · ${deLaIA}`.slice(0, 2000) : deLaIA };
}

module.exports = { correr, actual, poner, middleware, conMotivo, firmaDeLaIA };
