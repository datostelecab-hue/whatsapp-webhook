// ============================================================
// EL CANAL DE CADA CONDUCTOR: WHATSAPP, PORTAL O LOS DOS (18/12/2026)
// ============================================================
// Camilo: «cuando nosotros mandemos los turnos ya no se manden por WhatsApp,
// sino al portal de conductores. Por el momento se van a enviar por las dos
// vías, hasta que todos los conductores estén en el portal. Los que estén de
// alta, sí o sí, tienen que estar en el portal. Todo aquel que esté de alta del
// 18 de diciembre en adelante, solamente portal de conductores, a ellos no se
// les va a habilitar el WhatsApp».
//
// Así que hay dos clases de conductor:
//
//   · SOLO PORTAL: quien trabaja con nosotros SIN CORTES desde el 18/12/2026 o
//     después. Los turnos le llegan solo como aviso del portal, y si escribe al
//     WhatsApp el bot no le atiende: le manda al portal, como a quien ya entró
//     (services/fichajeBot.js, «Quien ya usa el portal»), con la misma excepción
//     de «Sigo en el coche». Camilo eligió «ni turnos ni bot».
//   · LOS DEMÁS: los turnos por WhatsApp, como siempre, Y además el aviso del
//     portal si lo tienen activado.
//
// «SIN CORTES»: se cuenta desde el principio del contrato de ahora, juntándolo
// con los anteriores que no dejan hueco. Quien pasa de la ETT a plantilla propia
// cierra un contrato y abre otro el mismo día: no es nuevo y sigue con WhatsApp.
// Quien se fue y vuelve después del 18/12 sí cuenta como nuevo.
//
// Solo Madrid: los contratos son los de conductor_periodo_empleo. Barcelona no
// tiene portal todavía.
'use strict';

const repo = require('./canal.repo');

const SOLO_PORTAL_DESDE = '2026-12-18';
const PORTAL_URL = 'https://conductorestelecab.es';

const TZ = 'Europe/Madrid';
const hoyMadrid = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());

function diaAntes(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

/**
 * Desde cuándo trabaja SIN CORTES quien tiene esos contratos ([{ alta, baja }],
 * fechas AAAA-MM-DD): el alta del contrato de ahora, y si el anterior acabó la
 * víspera (o más tarde), el alta de ese, y así hacia atrás. Sin contrato
 * abierto (o que acabe hoy o después) → null. PURA.
 */
function inicioSinCortes(contratos, hoy = hoyMadrid()) {
  const ps = (contratos || []).filter(p => p && p.alta).slice().sort((a, b) => (a.alta < b.alta ? 1 : a.alta > b.alta ? -1 : 0));
  const vigente = ps.find(p => !p.baja || p.baja >= hoy);
  if (!vigente) return null;
  let inicio = vigente.alta;
  for (const p of ps) {
    if (p.alta >= inicio) continue;
    if (!p.baja || p.baja >= diaAntes(inicio)) inicio = p.alta;
    else break;
  }
  return inicio;
}

/** ¿Va solo por el portal quien empezó (sin cortes) ese día? PURA. */
const esSoloPortal = inicio => !!inicio && inicio >= SOLO_PORTAL_DESDE;

const idsDe = lista => [...new Set([].concat(lista || []).map(x => String(x == null ? '' : x).trim()).filter(x => /^\d+$/.test(x)))];

/** De esas fichas, las que van SOLO por el portal. → Set de ids en texto */
async function soloPortal(conductorIds) {
  const ids = idsDe(conductorIds);
  if (!ids.length) return new Set();
  const porId = new Map();
  for (const f of await repo.periodos(ids)) {
    if (!porId.has(f.id)) porId.set(f.id, []);
    porId.get(f.id).push(f);
  }
  const hoy = hoyMadrid();
  return new Set(ids.filter(id => esSoloPortal(inicioSinCortes(porId.get(id) || [], hoy))));
}

/** Si ese teléfono es de alguien que va SOLO por el portal: { id, pila }. Si no, null. Lo usa el bot. */
async function soloPortalPorTelefono(telefono) {
  const f = await repo.porTelefono(telefono);
  if (!f) return null;
  return (await soloPortal([f.id])).has(f.id) ? { id: f.id, pila: String(f.nombre || '').split(/\s+/)[0] || '' } : null;
}

/**
 * CÓMO ESTÁ CADA UNO CON EL PORTAL, para Plantilla. Por ficha:
 *   · estado: 'avisos' (le llegan los avisos), 'sin_avisos' (entra pero no los
 *     ha activado), 'sin_entrar' (no tiene la sesión abierta) o 'no_puede' (le
 *     falta el DNI o el correo, y sin ellos no puede entrar);
 *   · falta: 'DNI' o 'correo' si no puede; ultima: la última vez que entró;
 *     soloPortal: si los turnos le llegan solo por el portal.
 * → Map(id → { estado, falta, ultima, soloPortal })
 */
async function estadoPortal(conductorIds) {
  const ids = idsDe(conductorIds);
  if (!ids.length) return new Map();
  const [filas, solo] = await Promise.all([repo.estado(ids), soloPortal(ids)]);
  return new Map(filas.map(x => {
    const falta = !x.con_dni ? 'DNI' : !x.con_correo ? 'correo' : null;
    const estado = x.avisos ? 'avisos' : x.viva ? 'sin_avisos' : falta ? 'no_puede' : 'sin_entrar';
    return [x.id, { estado, falta, ultima: x.ultima_at || null, soloPortal: solo.has(x.id) }];
  }));
}

module.exports = {
  SOLO_PORTAL_DESDE, PORTAL_URL,
  soloPortal, soloPortalPorTelefono, estadoPortal,
  // Puras, para las pruebas:
  inicioSinCortes, esSoloPortal,
};
