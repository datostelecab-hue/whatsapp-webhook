// ============================================================
// BITÁCORA · EL MODO NÓMINA (28/12/2026) — lo puro
// ============================================================
// Camilo: «en Bitácora que haya dos modos, el modo mensual y el modo nómina (…)
// del 26 al 25 del otro mes. Y en el modo nómina, las horas calculadas ya al 75 %».
//
//   · MENSUAL es la bitácora de siempre: del 1 al último día, con las horas de
//     BOLT tal cual (viaje + espera).
//   · NÓMINA parte los días por el corte (`nomina.dia_corte`, el 25) y a las
//     horas de BOLT les quita la espera que les quita la nómina.
//
// EL RECORTE ES EL DE LA NÓMINA, no otro parecido: `nominas.esperaQuitada`, con
// el umbral y la exigida de `nomina_config`. Se mira EL PERIODO ENTERO, como
// allí: quien llega al 75 % de utilización entre el 26 y el 25 no pierde nada,
// aunque un día suelto se quedara en el 50.
//
// CÓMO SE REPARTE POR DÍAS. La nómina solo da el total del periodo, y aquí hay
// una casilla por día. Se quita a cada día la misma proporción de SU espera
// (como ya hace la nómina con las nocturnas): los días suman justo el total, el
// viaje no se toca nunca y a un día sin espera no se le quita nada.
//
// LOS DÍAS SIGUEN SIENDO LOS DE LA BITÁCORA (el turno de cada uno). La nómina
// parte por día natural, así que a quien trabaja de noche el total le puede
// bailar unas horas: las de la madrugada del 26. No es un fallo; está medido
// (nómina de noviembre de 2026: 0 h en la mediana, 6,8 h el que más).
'use strict';

const MS_DIA = 86400000;
const pad = n => String(n).padStart(2, '0');

/**
 * Los meses de nómina de una rejilla de `nDias` que empieza en `inicio`
 * ({ y, m, d }, el mes en base 0). Cada uno lleva el nombre del mes en que CIERRA:
 * del 26 de noviembre al 25 de diciembre es la de diciembre. El primero y el
 * último salen recortados por la rejilla. Un corte de 31 es el mes natural.
 *
 * → [{ mes: 'AAAA-MM', y, mo (base 0), start (índice de día), len }]
 */
function periodos(inicio, nDias, corte = 25) {
  const out = [];
  for (let i = 0; i < nDias; i++) {
    const f = new Date(Date.UTC(inicio.y, inicio.m, inicio.d) + i * MS_DIA);
    let y = f.getUTCFullYear(), mo = f.getUTCMonth();
    // En un mes que no tiene ese día (corte 30 en febrero), el corte es el último.
    const ultimo = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
    if (f.getUTCDate() > Math.min(corte, ultimo)) { mo++; if (mo > 11) { mo = 0; y++; } }
    const mes = `${y}-${pad(mo + 1)}`;
    const p = out[out.length - 1];
    if (p && p.mes === mes) p.len++;
    else out.push({ mes, y, mo, start: i, len: 1 });
  }
  return out;
}

/**
 * Las horas de una persona en un periodo, ya con el recorte.
 *
 *   horas    [h de BOLT de cada día, o 0]   las que enseña la bitácora
 *   viajes   [{ seg, viaje } o null]        de los segundos de ese día, los de viaje
 *   hasta    cuántos días cuentan para la utilización (hoy no: va a medias)
 *   quitar   nominas.esperaQuitada
 *
 * De cada día se usa la PARTE de viaje, no los segundos: lo cerrado está sellado
 * y puede diferir por minutos de lo que sale hoy al recalcular. Y un día sellado
 * del que hoy no sale nada (una cuenta de BOLT que se desenlazó) no se sabe
 * cuánto fue viaje: se deja como está y no entra en la cuenta. Tomarlo como todo
 * espera le quitaría horas por un dato que falta.
 *
 * → { horas: [h con dos decimales], quitadas, utilizacion (0..1 o null) }
 */
function recortar({ horas, viajes, hasta = horas.length, cfg, quitar }) {
  const partes = horas.map((h, i) => {
    const x = viajes[i];
    if (!(h > 0) || !x || !(x.seg > 0)) return null;
    const viaje = h * Math.min(1, Math.max(0, x.viaje / x.seg));
    return { viaje, espera: h - viaje };
  });
  // El primer día del periodo solo existe hoy: entonces, con lo que lleve.
  const sirven = partes.slice(0, hasta).some(Boolean) ? partes.slice(0, hasta) : partes;
  const viaje = sirven.reduce((t, p) => t + (p ? p.viaje : 0), 0);
  const espera = sirven.reduce((t, p) => t + (p ? p.espera : 0), 0);
  const fuera = quitar(viaje, espera, viaje + espera, cfg);
  const factor = espera > 0 ? Math.min(1, fuera / espera) : 0;
  const nuevas = horas.map((h, i) => (partes[i] ? Math.round((h - partes[i].espera * factor) * 100) / 100 : h));
  return {
    horas: nuevas,
    quitadas: Math.round(fuera * 100) / 100,
    utilizacion: viaje + espera > 0 ? viaje / (viaje + espera) : null,
  };
}

module.exports = { periodos, recortar };
