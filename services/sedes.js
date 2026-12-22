// ============================================================
// LAS SEDES — lo que un módulo necesita saber para servir a Madrid y a Barcelona
// ============================================================
// Camilo, 16/12/2026: «Hagamos un plan para que Barcelona quede también con
// muchos módulos como Madrid». Eligió las VISTAS COMUNES (db/331): las tablas de
// Barcelona siguen aparte, y un módulo de Madrid sirve a Barcelona leyendo de
// las vistas y filtrando por su sede. Esto es la parte en JS de esa decisión:
//
//   · El CATÁLOGO de sedes (código, nombre y dónde cuelgan sus pantallas).
//   · Qué módulos están ya EN LAS DOS (`MODULOS`): con eso `permisos` sabe que
//     `/barcelona/inspecciones` es el módulo `/inspecciones`, con sus mismas
//     llaves de mirar y de escribir, y el comprobador (scripts/comprobar-sedes.js)
//     sabe qué ficheros no pueden leer ya las tablas de Madrid a pelo.
//   · La condición SQL «el coche es de esta sede» (`cocheDeLaSede`).
//
// La regla que no se toca: Madrid no cambia. Para Madrid, `cocheDeLaSede` es
// exactamente `nucleo.deLaFlotaVigilada` (en negativo: lo que no casa con
// ningún coche también se ve); para otra sede, el coche TIENE que ser suyo.
'use strict';

const { SEDE_FLOTA, deLaFlotaVigilada } = require('./nucleo');

const SEDES = {
  madrid: { codigo: 'madrid', nombre: 'Madrid', base: '' },
  barcelona: { codigo: 'barcelona', nombre: 'Barcelona', base: '/barcelona' },
};

/**
 * LOS MÓDULOS QUE YA ESTÁN EN LAS DOS SEDES, por su ruta de Madrid. En
 * Barcelona cuelgan de `/barcelona<ruta>` con las mismas llaves. Cada uno que
 * entra lleva su prueba (test/barcelona-<modulo>.test.js) y sus ficheros en el
 * comprobador.
 */
// '/control' desde el 21/12/2026: el Control de Barcelona («En directo», la
// llamada y el «No saldrá») con la llave de Control de Madrid. Sin esta línea
// /barcelona/control quedaría abierto a cualquiera con sesión.
// '/callcenter' desde el 21/12/2026: el Call Center de Barcelona (ver y analizar
// las llamadas de su Control) con la llave del de Madrid. Igual: sin esta línea
// /barcelona/callcenter quedaría abierto a cualquiera con sesión.
const MODULOS = ['/inspecciones', '/control', '/callcenter'];

/** La sede, comprobada: el código si existe; si no, un error. Va pegada a SQL: nunca sin pasar por aquí. */
function validar(sede) {
  const s = String(sede || '').toLowerCase();
  if (!SEDES[s]) throw new Error(`Sede desconocida: ${sede}`);
  return s;
}

const nombre = sede => SEDES[validar(sede)].nombre;

/** Dónde cuelga un módulo en esa sede: '/inspecciones' o '/barcelona/inspecciones'. */
const ruta = (sede, rutaMadrid) => SEDES[validar(sede)].base + rutaMadrid;

/**
 * La ruta de Madrid de una petición de otra sede, si es de un módulo que está en
 * las dos: '/barcelona/inspecciones/api/lista' → '/inspecciones/api/lista'. Si
 * no lo es, null. (En minúsculas: es como la compara `permisos`.)
 */
function rutaDeMadrid(path) {
  const p = String(path || '').toLowerCase();
  for (const s of Object.values(SEDES)) {
    if (!s.base || !(p === s.base || p.startsWith(s.base + '/'))) continue;
    const resto = p.slice(s.base.length);
    if (MODULOS.some(m => resto === m || resto.startsWith(m + '/'))) return resto;
  }
  return null;
}

/**
 * Condición SQL: la matrícula de `col` es de un coche de `sede`. Para Madrid, la
 * de siempre (`deLaFlotaVigilada`). `col` es SIEMPRE una columna escrita en el
 * código, y la sede pasa por `validar`: las dos van pegadas al SQL.
 */
function cocheDeLaSede(col, sede = SEDE_FLOTA) {
  const s = validar(sede);
  if (s === SEDE_FLOTA) return deLaFlotaVigilada(col);
  return `EXISTS (SELECT 1 FROM vehiculo vsede WHERE vsede.matricula_norm = ${col} AND vsede.sede = '${s}')`;
}

module.exports = { SEDES, MODULOS, validar, nombre, ruta, rutaDeMadrid, cocheDeLaSede };
