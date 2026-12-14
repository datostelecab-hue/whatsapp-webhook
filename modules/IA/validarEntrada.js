// ============================================================
// LOS ARGUMENTOS DE LA IA, COMPROBADOS ANTES DE EJECUTAR (14/12/2026)
// ============================================================
// Cada herramienta declara su `entrada` en JSON Schema (ver herramientas/
// apoyo.js) y el núcleo (mcp.service.js) la comprueba AQUÍ antes de llamar a
// ejecutar(). Así ninguna herramienta recibe un número donde esperaba un texto
// ni un campo que no conoce, y no tiene que repetir esas comprobaciones.
//
// PROPIO Y PEQUEÑO, A PROPÓSITO. El SDK trae ajv, pero sus mensajes salen en
// inglés y con rutas de JSON Pointer, y quien los lee es el modelo: con
// «"desde" tiene que ser una fecha AAAA-MM-DD» se corrige solo; con
// «must match pattern» a veces no. Y las herramientas usan una parte muy pequeña
// de JSON Schema.
//
// LO QUE NO SABE COMPROBAR, NO LO DA POR BUENO. `comprobarEsquema` repasa cada
// `entrada` al cargar el catálogo y rechaza la que use una palabra que este
// validador no entiende (oneOf, format: email…): si no, parecería validado lo
// que no lo está. Para añadir una palabra: aquí, con su comprobación.
//
// DOS DIFERENCIAS CON JSON SCHEMA:
//   · lo que no está en `properties` no se admite nunca, diga lo que diga
//     `additionalProperties` (el contrato pide false). Un argumento inventado por
//     el modelo es casi siempre un error suyo, y callarlo le haría creer que se
//     aplicó un filtro que no existe;
//   · los `default` se ponen en el primer nivel (los argumentos de la
//     herramienta), que es donde los usan; dentro de un objeto anidado, no.
'use strict';

const { esDia } = require('./herramientas/apoyo');

const TIPOS = new Set(['string', 'integer', 'number', 'boolean', 'array', 'object', 'null']);
const PALABRAS = new Set([
  'type', 'enum', 'const', 'default',
  'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum',
  'minLength', 'maxLength', 'pattern', 'format',
  'items', 'minItems', 'maxItems', 'uniqueItems',
  'properties', 'required', 'additionalProperties',
  // Las que solo explican: no se comprueban, se enseñan al modelo.
  'description', 'title', 'examples', '$comment',
]);
const FORMATOS = new Set(['date']);   // AAAA-MM-DD que exista de verdad

const patrones = new WeakMap();       // esquema → RegExp compilada una vez
const esObjetoPlano = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const tiposDe = e => (Array.isArray(e.type) ? e.type : e.type === undefined ? [] : [e.type]);

/**
 * Repasa un esquema entero y lanza si usa algo que este validador no sabe
 * comprobar. Se llama al cargar el catálogo: un esquema malo rompe el arranque
 * (y las pruebas), no la llamada de la IA.
 */
function comprobarEsquema(esquema, donde = 'entrada') {
  if (!esObjetoPlano(esquema)) throw new Error(`${donde}: el esquema tiene que ser un objeto`);
  for (const k of Object.keys(esquema)) {
    if (!PALABRAS.has(k)) throw new Error(`${donde}: «${k}» no lo sabe comprobar el validador de la IA (modules/IA/validarEntrada.js)`);
  }
  for (const t of tiposDe(esquema)) if (!TIPOS.has(t)) throw new Error(`${donde}: tipo «${t}» desconocido`);
  if (esquema.format !== undefined && !FORMATOS.has(esquema.format)) throw new Error(`${donde}: format «${esquema.format}» no se sabe comprobar (solo «date»)`);
  if (esquema.enum !== undefined && (!Array.isArray(esquema.enum) || !esquema.enum.length)) throw new Error(`${donde}: enum tiene que ser una lista con algo`);
  if (esquema.pattern !== undefined) {
    try { patrones.set(esquema, new RegExp(esquema.pattern)); } catch (e) { throw new Error(`${donde}: pattern no válido (${e.message})`); }
  }
  if (esquema.properties !== undefined) {
    if (!esObjetoPlano(esquema.properties)) throw new Error(`${donde}: properties tiene que ser un objeto`);
    for (const [k, sub] of Object.entries(esquema.properties)) comprobarEsquema(sub, `${donde}.${k}`);
  }
  if (esquema.required !== undefined) {
    if (!Array.isArray(esquema.required)) throw new Error(`${donde}: required tiene que ser una lista`);
    for (const r of esquema.required) {
      if (!esquema.properties || !(r in esquema.properties)) throw new Error(`${donde}: «${r}» es obligatorio pero no está en properties`);
    }
  }
  if (esquema.items !== undefined) comprobarEsquema(esquema.items, `${donde}[]`);
  if (esquema.default !== undefined) {
    const r = comprobarValor(esquema, esquema.default, `${donde} (default)`);
    if (r) throw new Error(`${donde}: el default no cumple su propio esquema (${r})`);
  }
}

const QUE_ES = v => (v === null ? 'nada (null)' : Array.isArray(v) ? 'una lista'
  : typeof v === 'string' ? 'un texto' : typeof v === 'number' ? 'un número'
  : typeof v === 'boolean' ? 'un sí/no' : 'un objeto');
const NOMBRE_TIPO = { string: 'un texto', integer: 'un número entero', number: 'un número', boolean: 'true o false',
  array: 'una lista', object: 'un objeto', null: 'null' };

function casaTipo(t, v) {
  switch (t) {
    case 'string': return typeof v === 'string';
    case 'integer': return Number.isInteger(v);
    case 'number': return typeof v === 'number' && Number.isFinite(v);
    case 'boolean': return typeof v === 'boolean';
    case 'array': return Array.isArray(v);
    case 'object': return esObjetoPlano(v);
    case 'null': return v === null;
    default: return false;
  }
}

const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Comprueba un valor contra su esquema. → null si vale, o el motivo en español. */
function comprobarValor(e, v, campo) {
  const tipos = tiposDe(e);
  if (tipos.length && !tipos.some(t => casaTipo(t, v))) {
    return `«${campo}» tiene que ser ${tipos.map(t => NOMBRE_TIPO[t]).join(' o ')} (llegó ${QUE_ES(v)})`;
  }
  if (e.const !== undefined && !igual(e.const, v)) return `«${campo}» solo puede ser ${JSON.stringify(e.const)}`;
  if (e.enum && !e.enum.some(x => igual(x, v))) {
    return `«${campo}» tiene que ser uno de: ${e.enum.map(x => JSON.stringify(x)).join(', ')} (llegó ${JSON.stringify(v)})`;
  }
  if (typeof v === 'number') {
    if (e.minimum !== undefined && v < e.minimum) return `«${campo}» tiene que ser ${e.minimum} o más (llegó ${v})`;
    if (e.maximum !== undefined && v > e.maximum) return `«${campo}» tiene que ser ${e.maximum} o menos (llegó ${v})`;
    if (e.exclusiveMinimum !== undefined && v <= e.exclusiveMinimum) return `«${campo}» tiene que ser más de ${e.exclusiveMinimum} (llegó ${v})`;
    if (e.exclusiveMaximum !== undefined && v >= e.exclusiveMaximum) return `«${campo}» tiene que ser menos de ${e.exclusiveMaximum} (llegó ${v})`;
  }
  if (typeof v === 'string') {
    const n = [...v].length;
    if (e.minLength !== undefined && n < e.minLength) return `«${campo}» tiene que tener al menos ${e.minLength} caracteres`;
    if (e.maxLength !== undefined && n > e.maxLength) return `«${campo}» puede tener como mucho ${e.maxLength} caracteres (tiene ${n})`;
    if (e.pattern !== undefined) {
      const re = patrones.get(e) || new RegExp(e.pattern);
      if (!re.test(v)) return `«${campo}» no tiene la forma que se pide (${e.description || e.pattern})`;
    }
    if (e.format === 'date' && !esDia(v)) return `«${campo}» tiene que ser una fecha AAAA-MM-DD que exista (llegó «${v.slice(0, 40)}»)`;
  }
  if (Array.isArray(v)) {
    if (e.minItems !== undefined && v.length < e.minItems) return `«${campo}» tiene que llevar al menos ${e.minItems} elemento(s)`;
    if (e.maxItems !== undefined && v.length > e.maxItems) return `«${campo}» puede llevar como mucho ${e.maxItems} elementos (lleva ${v.length})`;
    if (e.uniqueItems && new Set(v.map(x => JSON.stringify(x))).size !== v.length) return `«${campo}» tiene elementos repetidos`;
    if (e.items) {
      for (let i = 0; i < v.length; i++) {
        const r = comprobarValor(e.items, v[i], `${campo}[${i}]`);
        if (r) return r;
      }
    }
  }
  if (esObjetoPlano(v) && (e.properties || tiposDe(e).includes('object'))) {
    const r = comprobarObjeto(e, v, campo);
    if (r.error) return r.error;
  }
  return null;
}

/** Un objeto: obligatorios, los que sobran, cada campo y sus valores por defecto. */
function comprobarObjeto(e, obj, campo) {
  const props = e.properties || {};
  const prefijo = campo ? `${campo}.` : '';
  const sobran = Object.keys(obj).filter(k => !Object.prototype.hasOwnProperty.call(props, k));
  if (sobran.length) {
    const valen = Object.keys(props);
    return { error: `«${prefijo}${sobran[0]}» no es un argumento de esta herramienta` +
      (valen.length ? ` (valen: ${valen.join(', ')})` : ' (no lleva ninguno)') };
  }
  const valor = {};
  for (const [k, sub] of Object.entries(props)) {
    if (obj[k] !== undefined) valor[k] = obj[k];
    else if (sub.default !== undefined) valor[k] = structuredClone(sub.default);
  }
  for (const r of e.required || []) {
    if (valor[r] === undefined) return { error: `Falta «${prefijo}${r}», que es obligatorio` };
  }
  for (const [k, v] of Object.entries(valor)) {
    const r = comprobarValor(props[k], v, `${prefijo}${k}`);
    if (r) return { error: r };
  }
  return { valor };
}

/**
 * Los argumentos de una llamada contra la `entrada` de su herramienta.
 * → { ok: true, valor } (con los valores por defecto puestos) o { ok: false, error }.
 */
function validar(esquema, args) {
  const a = args === undefined || args === null ? {} : args;
  if (!esObjetoPlano(a)) return { ok: false, error: `Los argumentos tienen que ser un objeto (llegó ${QUE_ES(a)})` };
  const r = comprobarObjeto(esquema || {}, a, '');
  return r.error ? { ok: false, error: r.error } : { ok: true, valor: r.valor };
}

module.exports = { validar, comprobarEsquema };
