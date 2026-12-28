// ============================================================
// BITÁCORA: MODO MENSUAL Y MODO NÓMINA (28/12/2026)
// ============================================================
// Lo comparten /bitacora y /bitacora/general. Camilo: «que haya dos modos, el
// modo mensual y el modo nómina (…) del 26 al 25 del otro mes, y en el modo
// nómina las horas calculadas ya al 75 %».
//
//   MENSUAL   del 1 al último día, con las horas de BOLT. La bitácora de siempre.
//   NÓMINA    del 26 al 25, con las horas de BOLT menos la espera que quita la
//             nómina a quien no llega al 75 % de utilización.
//
// AQUÍ NO SE CALCULA NADA: los periodos vienen en /bitacora/api/datos y las horas
// recortadas las da /bitacora/api/nomina, un mes de nómina cada vez y solo cuando
// se mira. Al cambiar de modo se cambian las horas que hay en cada persona
// (`dias` y `horasBolt`), y la pantalla sigue haciendo sus cuentas igual.
//
// Uso:
//   BitacoraModo.usar(DATA)              cada vez que llega /api/datos
//   BitacoraModo.montar(input, alCambiar)  el selector de los dos modos
//   BitacoraModo.meses()                 los periodos del modo en que se está
//   BitacoraModo.faltan(a, b)            ¿quedan horas por pedir entre esos días?
//   BitacoraModo.asegurar(a, b, avance)  las pide (promesa)
//   BitacoraModo.bolt(c, d)              las horas de BOLT de verdad de ese día

(function (global) {
  'use strict';

  const LS = 'telecab-bitacora-modo';
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const DIAS = 365;   // el año que pinta la bitácora
  const leer = () => { try { return localStorage.getItem(LS) === 'nomina' ? 'nomina' : 'mensual'; } catch (e) { return 'mensual'; } };
  const guardar = m => { try { localStorage.setItem(LS, m); } catch (e) { /* sin almacenamiento: solo esta vez */ } };

  let modo = leer();
  let datos = null;
  let listas = { mensual: [], nomina: [] };
  let pedidos = new Map();   // mes → promesa; al llegar datos nuevos se empieza de cero
  let puestos = new Set();   // meses de nómina con sus horas ya puestas

  const esNomina = () => modo === 'nomina';
  const fechaDe = i => new Date(Date.UTC(datos.inicio.y, datos.inicio.m, datos.inicio.d + i));
  const isoDe = i => fechaDe(i).toISOString().slice(0, 10);
  const ddmm = i => { const f = fechaDe(i); return String(f.getUTCDate()).padStart(2, '0') + '/' + String(f.getUTCMonth() + 1).padStart(2, '0'); };
  /** El 75, para los textos. */
  const pct = () => Math.round(((datos && datos.nomina && datos.nomina.exigida) || 0.75) * 100);

  // ── Los periodos ──────────────────────────────────────────────────────────
  // { y, mo, label, corto, rango, start, len } en los dos modos, para que la
  // pantalla no tenga que saber en cuál está.
  function construir() {
    const mensual = [];
    for (let d = 0; d < DIAS; d++) {
      const f = fechaDe(d), y = f.getUTCFullYear(), mo = f.getUTCMonth(), u = mensual[mensual.length - 1];
      if (u && u.y === y && u.mo === mo) u.len++;
      else mensual.push({ y, mo, label: MESES[mo] + ' ' + y, corto: MESES[mo].slice(0, 3) + ' ' + String(y).slice(2), rango: '', start: d, len: 1 });
    }
    const nomina = ((datos.nomina && datos.nomina.periodos) || []).map(p => ({
      mes: p.mes, y: p.y, mo: p.mo, start: p.start, len: p.len,
      label: 'nómina de ' + MESES[p.mo] + ' ' + p.y, corto: MESES[p.mo].slice(0, 3) + ' ' + String(p.y).slice(2),
      rango: ddmm(p.start) + ' – ' + ddmm(p.start + p.len - 1),
    }));
    listas = { mensual, nomina };
  }
  const meses = () => (esNomina() ? listas.nomina : listas.mensual);
  const indiceDe = d => Math.max(0, meses().findIndex(m => d >= m.start && d < m.start + m.len));

  // ── Las horas ─────────────────────────────────────────────────────────────
  // Cada persona guarda las dos: `_bolt` (lo que vino) y `_nomina` (una copia
  // donde se van poniendo las recortadas). Las que usa la pantalla son las del modo.
  function repartir() {
    if (!datos) return;
    datos.conductores.forEach(c => {
      if (!c._bolt) c._bolt = { dias: c.dias, horasBolt: c.horasBolt || {} };
      if (esNomina() && !c._nomina) c._nomina = { dias: c._bolt.dias.slice(), horasBolt: { ...c._bolt.horasBolt } };
      const x = esNomina() ? c._nomina : c._bolt;
      c.dias = x.dias; c.horasBolt = x.horasBolt;
    });
  }
  function poner(r) {
    datos.conductores.forEach(c => {
      const suyas = r.horas[c.conductorId];
      if (!suyas) return;
      suyas.forEach((h, k) => {
        const d = r.desde + k, iso = isoDe(d);
        if (typeof c._nomina.dias[d] === 'number') c._nomina.dias[d] = h;
        else if (c._nomina.horasBolt[iso] != null) c._nomina.horasBolt[iso] = h;
      });
    });
  }

  function usar(DATA) {
    datos = DATA; pedidos = new Map(); puestos = new Set();
    construir(); repartir();
  }

  /** Los meses de nómina de ese tramo cuyas horas aún no han llegado (en mensual, ninguno). */
  function faltan(a, b) {
    if (!esNomina() || !datos) return [];
    const fin = Math.min(b, datos.hoyIdx);
    return listas.nomina.filter(p => p.start <= fin && p.start + p.len > a && !puestos.has(p.mes));
  }
  function pedir(p) {
    const de = datos;
    if (!pedidos.has(p.mes)) {
      const promesa = fetch('/bitacora/api/nomina?mes=' + encodeURIComponent(p.mes)).then(r => r.json()).then(r => {
        if (r.status !== 'ok') throw new Error(r.msg || 'No se pudieron calcular las horas de la nómina');
        // Si mientras tanto llegaron datos nuevos, esto ya no es de nadie.
        if (de === datos) { poner(r); puestos.add(p.mes); }
      });
      pedidos.set(p.mes, promesa);
      promesa.catch(() => { if (de === datos) pedidos.delete(p.mes); });
    }
    return pedidos.get(p.mes);
  }
  /** Pide las que falten, de una en una (cada mes es una cuenta de verdad). `avance(hechos, total)`. */
  async function asegurar(a, b, avance) {
    const lista = faltan(a, b);
    for (let i = 0; i < lista.length; i++) {
      if (avance) avance(i, lista.length);
      await pedir(lista[i]);
    }
  }

  /** Las horas de BOLT de ese día, sin recorte, se esté en el modo que se esté. */
  function bolt(c, d) {
    const x = c._bolt || c, v = x.dias[d];
    return typeof v === 'number' ? v : ((x.horasBolt || {})[isoDe(d)] || 0);
  }
  /** Lo que se le ha quitado entre esos días (sin hoy, que aún no cuenta). */
  function quitadas(c, a, b) {
    if (!esNomina() || !c._nomina) return 0;
    let t = 0;
    for (let d = Math.max(0, a); d <= Math.min(b, datos.hoyIdx - 1); d++) {
      const v = c._nomina.dias[d];
      t += bolt(c, d) - (typeof v === 'number' ? v : (c._nomina.horasBolt[isoDe(d)] || 0));
    }
    return t > 0.05 ? t : 0;
  }

  /** El selector: un input oculto con su .tc-selector. Recuerda el modo en este navegador. */
  function montar(input, alCambiar) {
    input.value = modo;
    if (global.Selector) global.Selector.montar();
    input.addEventListener('change', () => {
      const nuevo = input.value === 'nomina' ? 'nomina' : 'mensual';
      if (nuevo === modo) return;
      modo = nuevo; guardar(modo); repartir();
      if (datos) alCambiar();
    });
  }

  global.BitacoraModo = { usar, montar, esNomina, pct, meses, indiceDe, faltan, asegurar, bolt, quitadas };
})(window);
