// ============================================================
// EL CATÁLOGO DE HERRAMIENTAS DE LA IA — todas las familias juntas
// ============================================================
// Una familia por fichero (la forma de cada herramienta, en apoyo.js). Para
// añadir una familia: crear su fichero aquí al lado y apuntarlo en FAMILIAS.
// El núcleo (mcp.service.js) lee esta lista UNA vez y comprueba al arrancar que
// los nombres no se repiten y que cada herramienta trae lo que tiene que traer:
// una herramienta mal formada no se ofrece a medias, rompe el arranque de las
// pruebas.
'use strict';

const fs = require('fs');
const path = require('path');

const FAMILIAS = [
  'nucleo',        // quién soy y qué puedo hacer
  'personas',      // buscar a una persona, su ficha
  'vacaciones',    // saldo, simular, quién está de vacaciones, las mías
  'horas',         // las horas del mes de una persona, las de la flota
  'turnos',        // los turnos de una persona, el cuadrante de un día
  'vehiculos',     // quién tenía el coche, la ficha de un coche
  'firmas_tablero', // envíos a firma, mis tareas
  'seleccion',     // candidatos y el embudo
];

const CAMPOS = ['nombre', 'titulo', 'descripcion', 'ruta', 'entrada', 'ejecutar'];

function cargar() {
  const todas = [];
  const vistos = new Set();
  for (const f of FAMILIAS) {
    // Una familia que todavía no existe no tumba a las demás; una que existe y
    // falla al cargarse, sí: eso es un error de verdad.
    if (!fs.existsSync(path.join(__dirname, `${f}.js`))) continue;
    const lista = require(`./${f}`);
    if (!Array.isArray(lista)) throw new Error(`La familia ${f} tiene que exportar una lista de herramientas`);
    for (const h of lista) {
      for (const c of CAMPOS) {
        if (h[c] === undefined || h[c] === null || h[c] === '') throw new Error(`Herramienta de la IA sin «${c}» en la familia ${f}`);
      }
      if (!/^[a-z][a-z0-9_]{2,63}$/.test(h.nombre)) throw new Error(`Nombre de herramienta no válido: ${h.nombre}`);
      if (vistos.has(h.nombre)) throw new Error(`Herramienta de la IA repetida: ${h.nombre}`);
      if (!Array.isArray(h.ruta) || h.ruta.length !== 2 || !/^[A-Z]+$/.test(h.ruta[0]) || !String(h.ruta[1]).startsWith('/')) {
        throw new Error(`La herramienta ${h.nombre} necesita ruta: ['GET', '/la/ruta/de/su/pantalla']`);
      }
      if (!h.entrada || h.entrada.type !== 'object') throw new Error(`La entrada de ${h.nombre} tiene que ser un objeto JSON Schema`);
      if (typeof h.ejecutar !== 'function') throw new Error(`La herramienta ${h.nombre} no tiene ejecutar()`);
      vistos.add(h.nombre);
      todas.push({ coste: 'bajo', familia: f, ...h });
    }
  }
  return todas;
}

let _todas = null;
/** Todas las herramientas, cargadas una vez. */
const todas = () => (_todas || (_todas = cargar()));

module.exports = { todas, FAMILIAS };
