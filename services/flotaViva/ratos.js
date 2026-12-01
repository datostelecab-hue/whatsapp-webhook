// ============================================================
// RATOS DE TIEMPO — juntar, cruzar y restar intervalos (01/12/2026)
// ============================================================
// Las tarjetas de «Mis horas» del portal cruzan cosas que pasan en el tiempo: la
// espera con los ratos dentro o fuera de la M-30, el viaje con los pedidos, el
// coche vinculado con lo que estuvo conectado. Todo son intervalos [ini, fin) en
// milisegundos; aquí, las cuatro operaciones, puras y con nombre.
'use strict';

/** Juntos y ordenados: lo que se pisa cuenta una vez. [{ ini, fin }] */
function fundir(xs) {
  const o = (xs || []).filter(x => x && x.fin > x.ini).map(x => ({ ini: x.ini, fin: x.fin })).sort((a, b) => a.ini - b.ini);
  const out = [];
  o.forEach(x => {
    const u = out[out.length - 1];
    if (u && x.ini <= u.fin) u.fin = Math.max(u.fin, x.fin); else out.push(x);
  });
  return out;
}

/** Lo que tienen en común dos listas. */
function cruzar(a, b) {
  const A = fundir(a), B = fundir(b), out = [];
  let i = 0, j = 0;
  while (i < A.length && j < B.length) {
    const ini = Math.max(A[i].ini, B[j].ini), fin = Math.min(A[i].fin, B[j].fin);
    if (fin > ini) out.push({ ini, fin });
    if (A[i].fin < B[j].fin) i++; else j++;
  }
  return out;
}

/** Lo de `a` que no está en `b`. */
function restar(a, b) {
  const B = fundir(b), out = [];
  fundir(a).forEach(x => {
    let ini = x.ini;
    for (const y of B) {
      if (y.fin <= ini) continue;
      if (y.ini >= x.fin) break;
      if (y.ini > ini) out.push({ ini, fin: y.ini });
      ini = Math.max(ini, y.fin);
      if (ini >= x.fin) break;
    }
    if (ini < x.fin) out.push({ ini, fin: x.fin });
  });
  return out;
}

/** Cuánto duran, en ms (lo que se pisa, una vez). */
const largo = xs => fundir(xs).reduce((s, x) => s + (x.fin - x.ini), 0);

/** Cuánto de [ini, fin) cae dentro de la lista, en ms. */
const solape = (ini, fin, xs) => largo(cruzar([{ ini, fin }], xs));

module.exports = { fundir, cruzar, restar, largo, solape };
