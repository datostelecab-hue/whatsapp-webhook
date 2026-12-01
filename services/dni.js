// ============================================================
// EL DNI O NIE DE VERDAD (con su letra de control)
// ============================================================
// Estaba en Selección (candidaturas.service.js, el alta a mano). Desde el 01/12/2026 lo usa también el SMS
// certificado: con un documento que no es un DNI o NIE válido (un pasaporte, o el teléfono que lleva la ficha de
// pruebas como documento), la página de Mensatek no deja abrir la notificación, así que se abre con el móvil.
'use strict';

const LETRAS_DNI = 'TRWAGMYFPDXBNJZSQVHLCKE';

/** ¿Es un DNI o NIE de verdad (con su letra de control)? → normalizado (mayúsculas, sin espacios ni guiones) o null. Puro. */
function dniValido(v) {
  const s = String(v == null ? '' : v).toUpperCase().replace(/[^0-9A-Z]/g, '');
  let m = s.match(/^(\d{8})([A-Z])$/);
  if (m) return LETRAS_DNI[Number(m[1]) % 23] === m[2] ? s : null;
  m = s.match(/^([XYZ])(\d{7})([A-Z])$/);
  if (m) return LETRAS_DNI[Number('XYZ'.indexOf(m[1]) + m[2]) % 23] === m[3] ? s : null;
  return null;
}

module.exports = { dniValido, LETRAS_DNI };
