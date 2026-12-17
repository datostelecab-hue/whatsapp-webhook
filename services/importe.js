'use strict';
/**
 * IMPORTES EN EUROS, como se escriben en una casilla: «620,54», «1.620,54»,
 * «620,54 €», «620.54», «1 620,54» o «620'54». Una sola pieza para toda la casa:
 * cada pantalla leía los euros a su manera, y algunas fallaban sin decir por qué
 * (con «€» o un espacio salía «el importe tiene que ser mayor que cero») o, peor,
 * se equivocaban en silencio («620.54,» se leía como 62.054 €).
 *
 * Reglas:
 *  - Fuera espacios, «€», «EUR», «euros» y los separadores que sobren al final.
 *  - Si hay coma y punto, el ÚLTIMO es el decimal y el otro separa miles, en
 *    grupos de tres («1.620,54» y «1,620.54» son lo mismo).
 *  - Con un solo separador: si lleva una o dos cifras detrás, es el decimal; un
 *    punto con tres cifras detrás separa miles («1.620» son 1620 €). Una coma con
 *    tres cifras no se adivina: se pide que lo escriban claro.
 *  - Dos decimales como mucho; si no se entiende, se dice qué se esperaba.
 *
 * Un número (de JS o de una celda de Excel) se redondea al céntimo.
 */

const error = msg => Object.assign(new Error(msg), { status: 400 });

/** ¿Viene vacía la casilla? */
const vacio = v => v == null || (typeof v === 'string' && v.trim() === '');

/**
 * Lo escrito → céntimos (entero). `null` si viene vacío; lanza si no se entiende.
 * `negativo`: si se admite un signo menos (un ajuste). `nombre`: cómo llamarlo
 * en el error («El importe», «El precio»…).
 */
function aCentimos(v, { negativo = false, nombre = 'El importe' } = {}) {
  if (vacio(v)) return null;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw error(`${nombre} no es un número`);
    if (v < 0 && !negativo) throw error(`${nombre} no puede ser negativo`);
    return Math.round(v * 100);
  }
  const original = String(v).trim();
  const noEntiendo = () => error(`${nombre} «${original}» no se entiende. Escríbelo así: 620,54`);

  let s = original
    .replace(/[\s  ]/g, '')          // espacios, también los que pega Excel
    .replace(/€|eur(os)?/gi, '')
    .replace(/['´’`]/g, ',');                  // «620'54»: el apóstrofo hace de coma
  let signo = 1;
  if (/^[-−]/.test(s)) { signo = -1; s = s.slice(1); }
  else if (s.startsWith('+')) s = s.slice(1);
  s = s.replace(/[.,]+$/, '');                 // «620.54,» o «620,»: lo que sobra al final
  if (!/^\d[\d.,]*$/.test(s)) throw noEntiendo();

  const ultimo = Math.max(s.lastIndexOf(','), s.lastIndexOf('.'));
  let entera = s, decimales = '';
  if (ultimo >= 0) {
    const sep = s[ultimo];
    const otro = sep === ',' ? '.' : ',';
    const detras = s.slice(ultimo + 1);
    const veces = s.split(sep).length - 1;
    if (s.includes(otro)) {
      // Los dos: el último es el decimal y el otro separa miles.
      entera = s.slice(0, ultimo);
      if (entera.includes(sep)) throw noEntiendo();
      if (!new RegExp(`^\\d{1,3}(\\${otro}\\d{3})*$`).test(entera)) throw noEntiendo();
      entera = entera.split(otro).join('');
      decimales = detras;
    } else if (veces > 1) {
      // Uno solo, varias veces: son miles («1.234.567»).
      if (!new RegExp(`^\\d{1,3}(\\${sep}\\d{3})+$`).test(s)) throw noEntiendo();
      entera = s.split(sep).join('');
    } else if (detras.length === 3) {
      if (sep === ',') throw error(`${nombre} «${original}»: ¿son ${s.replace(',', '.')} € o ${s.slice(0, ultimo)},${detras.slice(0, 2)} €? Escríbelo con dos decimales, como 620,54`);
      entera = s.split(sep).join('');            // «1.620»: miles
    } else {
      entera = s.slice(0, ultimo);
      decimales = detras;
    }
  }
  if (!/^\d+$/.test(entera) || !/^\d*$/.test(decimales)) throw noEntiendo();
  if (decimales.length > 2) throw error(`${nombre} «${original}» tiene más de dos decimales. Escríbelo así: 620,54`);

  const centimos = Number(entera) * 100 + Number((decimales + '00').slice(0, 2));
  if (!Number.isSafeInteger(centimos)) throw noEntiendo();
  if (signo < 0 && !negativo) throw error(`${nombre} no puede ser negativo`);
  return signo * centimos;
}

/** Lo escrito → euros con dos decimales (número). `null` si viene vacío. */
function aEuros(v, opciones) {
  const c = aCentimos(v, opciones);
  return c == null ? null : c / 100;
}

module.exports = { aCentimos, aEuros, vacio };
