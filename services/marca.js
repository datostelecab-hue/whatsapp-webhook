// LA MARCA DE TELECAB EN EL ERP (16/12/2026): el logo REAL de la empresa, la
// insignia redonda (disco negro, aro de oro, pin y carretera, «tele» en plata y
// «cab» en oro). Sustituye al pin plano que se dibujaba en SVG desde el 27/09:
// Camilo pidió volver al original, «que no sea un logo de ERP sino el logo real
// de Telecab».
//
// EN NAVIDAD, CON GORRO: del 1 de diciembre al 6 de enero (Reyes) sale la misma
// insignia con un gorro de Papá Noel, y el favicon también. El resto del año, la
// de siempre. La fecha es la de MADRID: el servidor de Render va en UTC, y la
// noche del 30/11 a las 23:30 de aquí ya es 1 de diciembre.
//
// Los iconos de la app instalada (public/assets/iconos/) también son la insignia
// real, pero sin gorro: se los queda el teléfono al instalarla y no cambian por
// temporada.

const LOGO = '/assets/marca/telecab.webp';
const LOGO_NAVIDAD = '/assets/marca/telecab-navidad.webp';
const FAVICON = '/assets/logo-sinfondo-256.png';
const FAVICON_NAVIDAD = '/assets/marca/telecab-navidad-favicon.png';

const DIA_MADRID = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', month: '2-digit', day: '2-digit' });

/** ¿Es Navidad en Madrid? Del 1/12 al 6/1, los dos incluidos. */
function esNavidad(fecha = new Date()) {
  const partes = Object.fromEntries(DIA_MADRID.formatToParts(fecha).map(p => [p.type, p.value]));
  const mmdd = `${partes.month}-${partes.day}`;
  return mmdd >= '12-01' || mmdd <= '01-06';
}

/** La imagen del logo que toca hoy, para las pantallas. */
function logo(fecha) { return esNavidad(fecha) ? LOGO_NAVIDAD : LOGO; }

/** El icono de la pestaña que toca hoy. */
function favicon(fecha) { return esNavidad(fecha) ? FAVICON_NAVIDAD : FAVICON; }

module.exports = { esNavidad, logo, favicon };
