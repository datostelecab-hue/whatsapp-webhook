// ============================================================
// HERRAMIENTAS DE LA IA — el núcleo de los cambios (etapa 2, db/328)
// ============================================================
// Camilo, 14/12/2026: «que permita todas esas cosas si el usuario tiene los
// permisos, pero siempre preguntando antes de hacerlo». Las herramientas que
// cambian algo (poner_vacaciones, mandar un SMS…) NO lo hacen: lo PREPARAN y
// dejan una propuesta con su número y su resumen (mcp.service +
// propuestas.service). Estas tres son lo que viene después:
//
//   · confirmar_cambio — la persona ha dicho que sí EN EL CHAT. Solo se ofrece
//     a los programas que siempre le preguntan antes de llamarla (hoy, Claude
//     Code: su `_meta["anthropic/requiresUserInteraction"]` hace que enseñe la
//     llamada con el resumen y pida aprobarla en CADA llamada, también en modo
//     automático o «bypass», sin «no volver a preguntar»; comprobado en su
//     documentación el 15/12/2026). El resumen tiene que ser el EXACTO que se
//     preparó: lo que la persona aprueba en esa ventana es lo que se hace. Con
//     los demás programas (Codex) no se puede garantizar esa pregunta, así que
//     ni la ven: la persona confirma en el ERP, en /ia/cambios.
//   · cancelar_cambio — la persona ha dicho que no (o ya no hace falta).
//   · estado_cambio — cómo va un cambio, o los últimos: la IA no da nada por
//     hecho hasta que esto (o confirmar_cambio) dice «hecha».
//
// Son PROPIAS (`propia: true`): corren fuera del solo lectura porque escriben en
// ia_propuesta (confirmar, rechazar, caducar las vencidas). Lo que se escribe
// en el ERP al confirmar lo escribe el `ejecutar` de la herramienta que preparó
// el cambio, firmado con la persona (propuestas.service.confirmar).
//
// Su llave es la de los asistentes ('/ia'): quien está conectado ya la tiene (o
// el acceso total), y cada uno solo ve y toca SUS cambios.
'use strict';

const propuestas = require('../propuestas.service');

const NUMERO = {
  type: 'integer', minimum: 1,
  description: 'El propuesta_id que devolvió la herramienta que preparó el cambio.',
};

// Que estén siempre a mano (sin buscarlas): sin ellas, un cambio preparado no
// se puede ni confirmar ni seguir.
const SIEMPRE = Object.freeze({ 'anthropic/alwaysLoad': true });

const confirmarCambio = {
  nombre: 'confirmar_cambio',
  titulo: 'Confirmar un cambio preparado',
  descripcion: 'HACE de verdad un cambio que otra herramienta ha preparado (te dio su propuesta_id y su resumen), '
    + 'cuando la persona ha dicho que sí. Llámala SOLO después de enseñarle el resumen y de que diga que sí, '
    + 'con el resumen EXACTO que te dio la herramienta: si no es idéntico, no se hace. Claude Code le pedirá a la persona '
    + 'que apruebe esta llamada: esa aprobación es la confirmación. Devuelve estado «hecha» y lo que hizo el ERP, '
    + 'o un error con el motivo (y entonces NO se ha hecho). Un cambio se confirma una sola vez, desde la conversación que '
    + 'lo preparó, y caduca a los 15 min. Nunca la llames por tu cuenta ni para un cambio que la persona no ha visto.',
  ruta: ['POST', '/ia/cambios'],
  propia: true,
  coste: 'bajo',
  // Solo los programas que preguntan SIEMPRE antes de llamarla (ver la cabecera).
  puedeUsar: quien => quien.confirmaEnElChat === true,
  anotaciones: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  meta: { 'anthropic/requiresUserInteraction': true, ...SIEMPRE },
  entrada: {
    type: 'object',
    properties: {
      propuesta_id: NUMERO,
      resumen: {
        type: 'string', minLength: 1, maxLength: 400,
        description: 'El resumen EXACTO del cambio, copiado letra a letra de lo que devolvió la herramienta que lo preparó.',
      },
    },
    required: ['propuesta_id', 'resumen'],
    additionalProperties: false,
  },
  async ejecutar({ propuesta_id: propuestaId, resumen }, quien) {
    return propuestas.confirmar({ propuestaId, canal: 'chat', quien, resumen });
  },
};

const cancelarCambio = {
  nombre: 'cancelar_cambio',
  titulo: 'Cancelar un cambio preparado',
  descripcion: 'La persona ha dicho que NO a un cambio preparado (o ya no hace falta): lo cancela y ya no se puede confirmar '
    + 'ni en el chat ni en el ERP. Solo vale para los que siguen pendientes: NO deshace un cambio ya hecho (para eso habría '
    + 'que preparar el cambio contrario). Llámala siempre que la persona diga que no, para que no se quede esperando en su pantalla.',
  ruta: ['POST', '/ia/cambios'],
  propia: true,
  coste: 'bajo',
  anotaciones: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  meta: SIEMPRE,
  entrada: {
    type: 'object',
    properties: { propuesta_id: NUMERO },
    required: ['propuesta_id'],
    additionalProperties: false,
  },
  async ejecutar({ propuesta_id: propuestaId }, quien) {
    const r = await propuestas.rechazar({ propuestaId, usuarioId: quien.usuarioId, canal: 'chat' });
    return { ...r, nota: 'Cancelado: no se ha hecho nada.' };
  },
};

const estadoCambio = {
  nombre: 'estado_cambio',
  titulo: 'Cómo va un cambio',
  descripcion: 'Cómo va un cambio preparado: pendiente (por confirmar, con su enlace del ERP y los minutos que le quedan), '
    + 'ejecutando, hecha (con lo que hizo el ERP), fallida (con el motivo: no se hizo), rechazada o caducada. '
    + 'Sin propuesta_id, los últimos cambios de la persona (los pendientes primero). Úsala después de que la persona confirme '
    + 'en el ERP, y antes de decir que algo está hecho: solo «hecha» es hecho. No cambia nada.',
  ruta: ['GET', '/ia/cambios'],
  propia: true,
  coste: 'bajo',
  // Lee; lo único que escribe es la limpieza de las caducadas (sus tablas).
  anotaciones: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  meta: SIEMPRE,
  entrada: {
    type: 'object',
    properties: {
      propuesta_id: NUMERO,
      cuantos: { type: 'integer', minimum: 1, maximum: 30, default: 10, description: 'Sin propuesta_id: cuántos de los últimos (como mucho 30).' },
    },
    additionalProperties: false,
  },
  async ejecutar({ propuesta_id: propuestaId, cuantos }, quien) {
    if (propuestaId) return propuestas.estado({ propuestaId, usuarioId: quien.usuarioId, base: quien.base });
    const cambios = await propuestas.recientes({ usuarioId: quien.usuarioId, cuantos, base: quien.base });
    return {
      cambios,
      nota: cambios.length ? 'Los pendientes primero; después los de los últimos 30 días, del más nuevo al más viejo.'
        : 'No hay ningún cambio de los últimos 30 días.',
    };
  },
};

module.exports = [confirmarCambio, cancelarCambio, estadoCambio];
