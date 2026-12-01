// modules/Combustible/vistas/combustible.ejs — el JavaScript de esta pantalla, sacado de la vista tal cual
// (FRO-4, 04/11/2026). Lo que le deja el servidor llega por Casa.datos(), del bloque
// <script type="application/json" id="datos-servidor"> de la vista.

(() => {
  const DEL_SERVIDOR = Casa.datos();
  const { esc, etiqueta, hace } = Listado.fmt;
  const PUEDE = DEL_SERVIDOR.puedeLeer;
  // LAS CARGAS RARAS (ítem 13, db/316, 01/12/2026): por qué es rara cada una y
  // quién puede revisarlas (la llave /combustible/revisar: Ignacio).
  const PUEDE_REVISAR = !!DEL_SERVIDOR.puedeRevisar;
  const MOTIVO_RARA = {
    de_baja: 'Conductor dado de baja ese día',
    gps_lejos: 'Coche lejos de la gasolinera',
    faltan_litros: 'Faltan litros en el depósito',
    fuera_turno: 'Fuera de turno',
  };
  const RESULTADO_RARA = { justificada: 'Justificada', investigar: 'A investigar', descontar: 'Para descontar' };
  const esRara = f => Array.isArray(f.rara_motivos) && f.rara_motivos.length > 0;
  const rarasTexto = f => (f.rara_motivos || []).map(m => MOTIVO_RARA[m] || m).join(' · ');
  // La marca de la fila: roja si es urgente (alguien de baja), ámbar si es rara
  // sin revisar, gris si ya se revisó. Siempre con su palabra, no solo el color.
  const marcaRara = f => (!esRara(f) ? ''
    : f.revision_resultado
      ? ` <span class="tc-pastilla" title="${esc('Carga rara, revisada: ' + RESULTADO_RARA[f.revision_resultado] + '\n' + rarasTexto(f))}">Revisada</span>`
      : ` <span class="tc-pastilla ${f.rara_urgente ? 'tc-pastilla--rojo' : 'tc-pastilla--aviso'}" title="${esc('Carga rara sin revisar: ' + rarasTexto(f))}">${f.rara_urgente ? 'Urgente' : 'Rara'}</span>`);
  // Quien entra con la sede de Barcelona ve de entrada sus repostajes; el resto,
  // los de todas, con la sede en su columna.
  const SEDE_SESION = DEL_SERVIDOR.sede;

  // ── Las fechas: dd/mm/aaaa en pantalla, ISO hacia el servidor ─────────────
  const aIso = v => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(v || '').trim()); return m ? `${m[3]}-${m[2]}-${m[1]}` : ''; };
  const aDdmm = v => (v ? v.split('-').reverse().join('/') : '');
  const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date());
  // Se camina desde el mediodía UTC: restar 24 h se salta un día con el cambio de hora.
  const menos = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') - n * 864e5).toISOString().slice(0, 10);
  const fDesde = document.getElementById('f-desde');
  const fHasta = document.getElementById('f-hasta');
  fHasta.value = aDdmm(hoy());
  fDesde.value = aDdmm(menos(hoy(), 29));

  // ── Cómo se escribe cada cosa ─────────────────────────────────────────────
  const num = (v, dec) => (v == null || v === '' ? '' : Number(v).toLocaleString('es-ES', { minimumFractionDigits: dec, maximumFractionDigits: dec }));
  const eur = v => (v == null ? '' : num(v, 2) + ' €');
  // Los litros con los TRES decimales del correo («24,405L»): la ficha enseña el
  // correo justo debajo, y en una pantalla para auditar tienen que decir lo mismo.
  // La suma de arriba, con dos.
  const lit = (v, dec = 3) => (v == null ? '' : num(v, dec) + ' L');
  const pl = v => (v == null ? '' : num(v, 3) + ' €/L');
  // Lo de la boya va en litros enteros o con un decimal: no tiene más precisión.
  const litB = v => (v == null ? '' : num(v, Number.isInteger(Number(v)) ? 0 : 1) + ' L');
  // En metros hasta los 10 km y el error con su decimal: redondeados, el borde
  // de un color no se leería («1,6 km» serían 1.599 m, amarillo, y 1.600, rojo;
  // «35 %», un 34,6 verde y un 35,3 amarillo).
  const metros = m => (m == null ? '' : m < 10000 ? `${num(m, 0)} m` : `${num(m / 1000, 1)} km`);
  const pct = v => (v == null ? '' : num(v, v < 100 ? 1 : 0) + ' %');
  const horaMadrid = ms => (ms == null ? '' : new Date(ms).toLocaleTimeString('es-ES', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit' }));
  // La matrícula como la escribe la gente: «8997LDK», «8997 LDK», «8997-LDK».
  const matriculas = f => {
    const m = String(f.matricula_norm || f.matricula || '');
    const p = /^(\d{4})([A-Z]{3})$/.exec(m) || /^([A-Z]{1,2})(\d{4})([A-Z]{0,2})$/.exec(m);
    return p ? [m, p.slice(1).filter(Boolean).join(' '), p.slice(1).filter(Boolean).join('-')].join(' ') : m;
  };
  const NADA = '<span class="text-telecab-muted">—</span>';
  const SEDES = { madrid: 'Madrid', barcelona: 'Barcelona' };
  const PROVEEDORES = { ballenoil: 'Ballenoil', petroprix: 'Petroprix' };
  const SITUACION = { viaje: 'en viaje', espera: 'en espera', descanso: 'en descanso', desconectado: 'desconectado', otro_coche: 'ya con otro coche' };
  const COMO = { exacto: 'el mismo nombre', parecido: 'nombre parecido (unas palabras contienen a las otras)',
    ambiguo: 'el nombre vale para más de una persona: no se enlaza', nadie: 'no casa con nadie del ERP' };

  const antiguedad = min => (min == null ? '' : min < 60 ? `${min} min` : min < 1440 ? `${Math.floor(min / 60)} h ${min % 60 ? (min % 60) + ' min' : ''}`.trim() : `${Math.round(min / 1440)} días`);

  // ── La auditoría con Mapon: colores, GPS y boya ───────────────────────────
  // Los colores los calcula el servidor con los umbrales de Camilo
  // (combustible.semaforo.js) y llegan en cada fila: gps_color, boya_color y
  // color (el peor de los dos). Aquí solo se pintan, y nunca solos: siempre van
  // con su cifra, cada color con su FORMA (un visto, un triángulo de aviso, un
  // aspa: con daltonismo rojo-verde el punto de color no se distinguía) y su
  // nombre para el lector de pantalla (revisión del 23/10/2026).
  const COLORES = {
    verde:    { texto: 'Verde',    tono: 'green', icono: 'fa-circle-check' },
    amarillo: { texto: 'Amarillo', tono: 'warn',  icono: 'fa-triangle-exclamation' },
    rojo:     { texto: 'Rojo',     tono: 'red',   icono: 'fa-circle-xmark' },
  };
  let UMBRALES = { gpsM: [700, 1600], boyaPct: [35, 65] };
  const reglaGps = () => `Verde a menos de ${num(UMBRALES.gpsM[0], 0)} m, amarillo a menos de ${num(UMBRALES.gpsM[1], 0)} m y rojo desde ahí.`;
  // La boya solo cuenta lo que FALTA (23/10/2026): subir de más no penaliza.
  const reglaBoya = () => `Solo cuenta lo que falta para lo pagado: verde si falta menos del ${UMBRALES.boyaPct[0]} %, amarillo menos del ${UMBRALES.boyaPct[1]} % y rojo desde ahí; si subió lo pagado o más, verde (el aforador se equivoca hasta un 33 % sin calibrar).`;
  // `dicho`: el nombre del color ya va escrito al lado; el lector no lo repite.
  // El nombre va en el propio icono (role="img" + aria-label), no en un
  // `sr-only`: ese es absoluto, y dentro de la rejilla que se desplaza las filas
  // de abajo lo sacaban fuera y la página entera ganaba 480 px de barra.
  const punto = (color, dicho) => {
    const c = COLORES[color];
    const clase = c ? `fa-solid ${c.icono} text-telecab-${c.tono}` : 'fa-regular fa-circle text-telecab-muted/70';
    const dice = dicho ? 'aria-hidden="true"' : `role="img" aria-label="${c ? c.texto : 'Sin color'}"`;
    return `<i class="${clase} text-[12px] leading-none shrink-0" ${dice}></i>`;
  };
  // El fondo de la fila: suave, para que se lea igual en oscuro y en claro. Los
  // tres al 10 %: el verde al 5 % apenas se distinguía de una fila sin color.
  const FONDO = { rojo: 'bg-telecab-red/10', amarillo: 'bg-telecab-warn/10', verde: 'bg-telecab-green/10' };
  // Lo pequeño de las celdas del GPS y la boya, más oscuro que el gris de
  // siempre: sobre una fila teñida, el gris se quedaba por debajo de 4,5:1.
  const SUAVE = 'text-telecab-text/75';
  const nombreGas = n => String(n || '').replace(/^(Ballenoil|Petroprix)\s+/i, '');
  // La celda «Gasolinera» de Petroprix trae el nombre y, debajo, la dirección:
  // en la lista va el nombre; la dirección, en la ayuda y en la ficha.
  const primeraLinea = t => String(t || '').split('\n')[0];
  const enUnaLinea = t => String(t || '').replace(/\s*\n\s*/g, ' · ');
  const deExcel = f => f.origen === 'excel';
  const PRECISION = { geocodificada: 'coordenadas sacadas de la dirección (aproximadas)', aproximada: 'coordenadas aproximadas (carretera o número sin localizar)', sin: 'sin coordenadas en la lista' };
  // Cuándo se audita: uno del correo, a los 45 minutos; uno del Excel entra en
  // la cola con los demás (los de los dos últimos días primero) y, si es de hace
  // días, en el atraso, al ritmo de la auditoría (RITMO, de la lista). Decirle
  // «a los 45 minutos» a uno de hace tres semanas no era verdad.
  let RITMO = { porPasada: 60, cadaMin: 10 };
  // Lo que db/216 devolvió a la cola para medir otra vez la boya con la ventana
  // fija (`boya_otra_vez`) no espera a nada: va con los demás, y el GPS se queda.
  const espera = f => (f && f.boya_otra_vez
    ? `Se vuelve a medir la boya con la regla del 23/10/2026 (el nivel 15 minutos antes y 30 minutos después de la hora ${deExcel(f) ? 'del Excel' : 'del correo'}); el GPS se queda como estaba. Va en la cola con los demás, unos ${RITMO.porPasada} cada ${RITMO.cadaMin} minutos.`
    : f && deExcel(f)
      ? `Se audita sola: los de los dos últimos días primero y luego el atraso, unos ${RITMO.porPasada} cada ${RITMO.cadaMin} minutos.`
      : 'Se audita sola a los 45 minutos del repostaje, cuando ya hay lecturas de después de las T + 30.');
  const sinAuditar = f => f.auditoria_estado === 'pendiente';
  // El aforador acabó en su techo y no se pudo corregir: lo que subió es un
  // MÍNIMO (lo dice el servidor, combustible.boya.esMinimo), y se escribe con
  // «≥». Un mínimo que ya llega a lo pagado es verde: como poco entró lo pagado
  // (la boya solo cuenta lo que falta, 23/10/2026); uno que no llega va sin color.
  const ge = f => (f.boya_minimo ? '≥ ' : '');
  // Lo que falta o sobra, en litros: con un decimal, o con dos si con uno
  // saldría 0,0 (combustible.boya.diferencia nunca da 0 si el % no es 0).
  const litD = v => (v == null ? '' : Number(v) > 0 && Number(v) < 0.1 ? num(v, 2) + ' L' : litB(v));

  /** Lo que se dice cuando el GPS no da metros, en dos o tres palabras. */
  function gpsCorto(f) {
    const m = f.gps_motivo || '';
    if (/no está en Mapon/.test(m)) return 'sin Mapon';
    // Una «parada» que no es de verdad (el aforador se movía, o el depósito subió
    // en ella lejos de la gasolinera): el GPS no valía (combustible.auditoria).
    if (/su GPS no lo vio/.test(m)) return 'GPS sin señal';
    if (!f.gasolinera_id) return f.gasolinera_como === 'ambiguo' ? 'gasolinera dudosa' : 'gasolinera sin casar';
    if (f.gasolinera_precision === 'sin') return 'sin coordenadas';
    if (/no contestó/.test(m)) return 'Mapon no contestó';
    return 'sin posición';
  }

  function pintaGps(f) {
    if (sinAuditar(f) && f.gps_distancia_m == null) {
      return `<span class="text-xs ${SUAVE}" title="${esc(espera(f))}">por auditar</span>`;
    }
    if (f.gps_distancia_m != null) {
      const c = COLORES[f.gps_color];
      const ayuda = `${c ? c.texto + ': ' : ''}el coche estaba a ${metros(f.gps_distancia_m)} de ${nombreGas(f.gasolinera_nombre)}` +
        (f.gps_fuente === 'parada' ? ', parado allí según Mapon.' : ', según su posición de Mapon a esa hora (no estaba parado).') +
        (PRECISION[f.gasolinera_precision] ? `\nOjo: ${PRECISION[f.gasolinera_precision]}.` : '') + '\n' + reglaGps();
      return `<span class="inline-flex items-center gap-1.5 whitespace-nowrap" title="${esc(ayuda)}">${punto(f.gps_color)}<span class="tabular-nums">${esc(metros(f.gps_distancia_m))}</span>` +
        (PRECISION[f.gasolinera_precision] ? `<span class="${SUAVE} text-xs">≈</span>` : '') + '</span>';
    }
    const cerca = f.gps_cercana_nombre ? `\nLa más cercana de la lista: ${nombreGas(f.gps_cercana_nombre)}, a ${metros(f.gps_cercana_m)}.` : '';
    // Sin dato, la frase puede partirse en dos líneas («sin coordenadas»): la
    // columna no se ensancha por lo que no es una cifra.
    return `<span class="inline-flex items-center gap-1.5 text-xs ${SUAVE} leading-tight" title="${esc((f.gps_motivo || 'Sin dato') + cerca)}">${punto(null)}<span>${esc(gpsCorto(f))}</span></span>`;
  }

  /**
   * Lo que dice la boya frente a lo pagado, en pocas palabras: «faltan 3,1 L»,
   * «+3,5 L de más» o «lo pagado». Subir de más no penaliza (23/10/2026). Un
   * mínimo (el aforador en su techo, sin corregir) que ya llega a lo pagado:
   * «≥ +3,5 L de más».
   */
  const boyaCorto = f => (f.boya_faltan > 0 ? `faltan ${litD(f.boya_faltan)}`
    : f.boya_de_mas > 0 ? `${ge(f)}+${litD(f.boya_de_mas)} de más` : f.boya_minimo ? 'como poco lo pagado' : 'lo pagado');
  const pagadoDe = f => (f.boya_pagados != null ? f.boya_pagados : f.litros);
  /** La frase entera, para la ayuda y la ficha: «faltan X L (Y %)» o «subió X L más de lo pagado». */
  function boyaFrase(f) {
    const pagado = `${lit(pagadoDe(f), deExcel(f) ? 2 : 3)}${f.boya_pagados != null ? ' (con el otro repostaje de entre las dos lecturas)' : ''}`;
    // Un depósito que baja se dice así, no «subió −1 L».
    const subio = f.boya_litros < 0 ? `el depósito bajó ${litB(-f.boya_litros)}` : `la boya subió ${litB(f.boya_litros)}`;
    if (f.boya_faltan > 0) return `Faltan ${litD(f.boya_faltan)} (${pct(f.boya_error_pct)}): ${subio} y se pagaron ${pagado}.`;
    if (f.boya_de_mas > 0) return `Subió ${f.boya_minimo ? 'al menos ' : ''}${litD(f.boya_de_mas)} más de lo pagado (${f.boya_minimo ? 'como poco ' : ''}${litB(f.boya_litros)} frente a ${pagado}): lo de más no cuenta, no falta nada.`;
    return `Subió ${f.boya_minimo ? 'al menos ' : ''}lo pagado (${litB(f.boya_litros)} frente a ${pagado}): no falta nada.`;
  }

  function pintaBoya(f) {
    if (f.boya_error_pct != null) {
      const c = COLORES[f.boya_color];
      const ayuda = (c ? c.texto + ': ' : '') + boyaFrase(f) +
        (f.boya_corregida ? ` Corregido el techo del aforador: el salto fue de ${litB(f.boya_salto)}.` : ` El aforador fue de ${litB(f.boya_antes)} a ${litB(f.boya_despues)}.`) +
        (f.boya_motivo ? `\n${f.boya_motivo}.` : '') + '\n' + reglaBoya();
      // Dos líneas: el % (lo que tiene color) y, debajo, lo que falta o sobra.
      return `<span class="inline-flex flex-col leading-tight" title="${esc(ayuda)}">` +
        `<span class="inline-flex items-center gap-1.5 whitespace-nowrap">${punto(f.boya_color)}<span class="tabular-nums">${esc(pct(f.boya_error_pct))}</span></span>` +
        `<span class="${f.boya_faltan > 0 ? 'text-telecab-text' : SUAVE} text-xs tabular-nums whitespace-nowrap">${esc(boyaCorto(f))}</span></span>`;
    }
    if (sinAuditar(f)) return `<span class="text-xs ${SUAVE}" title="${esc(espera(f))}">por auditar</span>`;
    const corto = f.boya_tipo === 'sin' ? 'sin aforador'
      : f.boya_tipo === 'porcentaje' && f.boya_salto != null ? `+${num(f.boya_salto, 0)} % depósito`
        // Topó en el techo y no se ha podido corregir: lo que subió es un mínimo.
        : f.boya_litros != null && f.boya_minimo ? `≥ ${litB(f.boya_litros)} · techo`
        : /no está en Mapon/.test(f.boya_motivo || '') ? 'sin Mapon'
          : f.auditoria_estado === 'incompleta' ? 'esperando lecturas' : 'sin dato';
    return `<span class="inline-flex items-center gap-1.5 text-xs ${SUAVE} leading-tight" title="${esc(f.boya_motivo || 'Sin dato')}">${punto(null)}<span>${esc(corto)}</span></span>`;
  }

  /** El color de la fila, dicho: «Rojo por el GPS», «Amarillo por la boya»… */
  function colorFrase(f) {
    if (!f.color) return sinAuditar(f) ? 'Por auditar con Mapon' : 'Sin color: ni el GPS ni la boya dan dato';
    const por = [f.gps_color === f.color ? 'el GPS' : null, f.boya_color === f.color ? 'la boya' : null].filter(Boolean).join(' y ');
    return `${COLORES[f.color].texto} por ${por}`;
  }

  // ── BOLT ──────────────────────────────────────────────────────────────────
  /** Lo que BOLT dice de esa hora, en una frase. */
  function boltFrase(f) {
    switch (f.bolt_estado) {
      case 'conectado': return `${f.bolt_nombre || 'Alguien'} · ${SITUACION[f.bolt_situacion] || 'conectado'}`;
      case 'ultimo': return `${f.bolt_nombre || 'Alguien'} · lo dejó hace ${antiguedad(f.bolt_antiguedad_min)}` +
        (f.bolt_situacion === 'otro_coche' ? ' (ya con otro coche)' : '');
      case 'nadie': return 'Nadie llevaba el coche en BOLT';
      case 'sin_coche': return 'El coche no está en BOLT (se vuelve a mirar un mes, por si se da de alta)';
      case 'pendiente': return 'BOLT aún no llega a esa hora: se vuelve a mirar sola, durante tres días';
      case 'sin_datos': return 'BOLT no llegó a esa hora en tres días: ya no se mira';
      default: return '';
    }
  }
  const boltClave = f => (f.coincide === false ? 'no_coincide' : f.bolt_estado === 'pendiente' ? 'pendiente' : f.coincide === true ? 'coincide' : 'otro');
  const BOLT_FILTRO = [['no_coincide', 'No coincide con la tarjeta'], ['coincide', 'Coincide con la tarjeta'], ['pendiente', 'Esperando a BOLT']];

  // ── EL BOT DE WHATSAPP (db/215) ───────────────────────────────────────────
  // Quién había abierto turno en el bot con esa matrícula. Un turno
  // «auto-cerrado» no lo cerró nadie: lo cerró el sistema a las 14 h, así que
  // su final no es de verdad y quizá el coche ya lo llevaba otro.
  const SIN_CERRAR = ' (no lo cerró: lo cerró el sistema a las 14 h)';
  // Barcelona casi no abre turno en el bot (combustible.casar.abreTurnoEnElBot):
  // allí «nadie en el bot» es lo normal, no un aviso.
  const abreTurnoEnElBot = f => !f.sede || f.sede === 'madrid';
  function botFrase(f) {
    const que = f.bot_tipo === 'viaje' ? 'viaje de la oficina' : 'turno';
    const sinCerrar = f.bot_turno_estado === 'auto-cerrado' ? SIN_CERRAR : '';
    switch (f.bot_estado) {
      case 'en_turno': return `${f.bot_nombre || 'Alguien'} · ${que} abierto en el bot desde el ${f.bot_desde_local}${sinCerrar}`;
      case 'ultimo': return `${f.bot_nombre || 'Alguien'} · cerró su ${que} en el bot hace ${antiguedad(f.bot_antiguedad_min)} (${f.bot_hasta_local})${sinCerrar}`;
      case 'nadie': return 'Nadie había abierto turno en el bot con este coche, ni lo cerró en las 12 h de antes' +
        (abreTurnoEnElBot(f) ? '' : ' (en Barcelona casi nadie abre turno en el bot)');
      default: return 'Aún sin mirar en el bot';
    }
  }
  // BOLT y el bot, juntos (combustible.casar.boltYBot, en el servidor).
  const QUIEN = {
    mismo: 'BOLT y el bot dicen la misma persona',
    distinto: 'BOLT y el bot dicen personas distintas',
    sin_comparar: 'BOLT y el bot tienen a alguien, pero a uno le falta el nombre',
    // Un turno del bot ya cerrado a esa hora no contradice a BOLT: dice que el
    // que cogió el coche no abrió el suyo (revisión del 23/10/2026).
    bot_cerrado: 'BOLT tiene a quien llevaba el coche; el bot, a otra persona que ya había cerrado su turno: no se comparan (el que lo cogió no abrió el suyo)',
    solo_bot: 'Solo el bot: abrió turno en el bot y en BOLT no había nadie',
    solo_bolt: 'Solo BOLT: nadie abrió turno en el bot con este coche',
    nadie: 'Ni BOLT ni el bot tienen a nadie',
  };
  const QUIEN_FILTRO = ['distinto', 'solo_bot', 'bot_cerrado', 'mismo', 'solo_bolt', 'nadie'];
  const QUIEN_OPCION = { distinto: 'BOLT y bot, distintos', solo_bot: 'Solo en el bot', bot_cerrado: 'El bot, ya cerrado',
    mismo: 'BOLT y bot, la misma', solo_bolt: 'Sin turno en el bot', nadie: 'Ni BOLT ni bot' };
  const quienAyuda = f => [QUIEN[f.quien_caso], 'BOLT: ' + (boltFrase(f) || 'sin mirar'), 'Bot: ' + botFrase(f)].filter(Boolean).join('\n');
  const conBot = f => f.bot_estado === 'en_turno' || f.bot_estado === 'ultimo';
  const conBolt = f => f.bolt_estado === 'conectado' || f.bolt_estado === 'ultimo';
  // «Bot (cerró hace 11 h)» cuando el turno del bot ya estaba cerrado a esa hora.
  const elBot = f => (f.bot_estado === 'ultimo' ? `Bot (cerró hace ${antiguedad(f.bot_antiguedad_min)})` : 'Bot');

  // Quién: la tarjeta tal cual (Ballenoil) o, si no hay tarjeta (Petroprix), la
  // persona que dicen BOLT y el bot; y debajo, lo que dicen BOLT y el bot cuando
  // añade algo: cuando no es la de la tarjeta, cuando no coinciden entre ellos o
  // cuando el bot tiene a alguien y BOLT a nadie.
  //
  // EL AVISO, CON SU ICONO Y NO SOLO CON EL COLOR (revisión del 23/10/2026). Las
  // líneas iban en ámbar o en gris pequeño, y en el tema claro, sobre una fila
  // teñida, se quedaban en 3,9-4,4:1 (la casa pide 4,5:1 a lo pequeño). Ahora
  // van todas con el texto de la casa al 75 % (SUAVE, como el GPS y la boya), y
  // las que avisan llevan delante el triángulo de aviso, con su nombre para el
  // lector de pantalla.
  const AVISO = '<i class="fa-solid fa-triangle-exclamation text-telecab-warn text-[10px] mr-1" role="img" aria-label="Aviso"></i>';
  function pintaQuien(f) {
    const linea = (txt, aviso) => `<span class="block text-xs ${SUAVE}" title="${esc(quienAyuda(f))}">${aviso ? AVISO : ''}${txt}</span>`;
    const caso = f.quien_caso;
    const sinCerrar = f.bot_turno_estado === 'auto-cerrado' ? ' (sin cerrar)' : '';
    if (deExcel(f)) {
      const principal = ['distinto', 'sin_comparar', 'bot_cerrado'].includes(caso) ? f.bolt_nombre
        : f.quien_nombre || (conBolt(f) ? f.bolt_nombre : conBot(f) ? f.bot_nombre : null);
      const cabeza = principal ? `<span title="${esc(quienAyuda(f))}">${esc(principal)}</span>` : NADA;
      const debajo = {
        mismo: linea('BOLT y bot'),
        distinto: linea(`Bot: ${esc(f.bot_nombre)}${sinCerrar}`, true),
        sin_comparar: linea(`Bot: ${esc(f.bot_nombre || '—')}`),
        bot_cerrado: linea(`${esc(elBot(f))}: ${esc(f.bot_nombre || '—')}`),
        solo_bot: linea(`solo el bot${f.bot_estado === 'ultimo' ? ` (cerró hace ${esc(antiguedad(f.bot_antiguedad_min))})` : sinCerrar} · BOLT: nadie`, true),
        solo_bolt: linea('BOLT · sin turno en el bot'),
        nadie: linea('ni BOLT ni el bot'),
      }[caso] || linea(f.bolt_estado === 'pendiente' ? 'BOLT aún no llega a esa hora' : esc(boltFrase(f) || 'sin mirar'));
      return cabeza + debajo;
    }
    // Lo de fuera de los corchetes es la tarjeta; lo de dentro, su nota. Una
    // tarjeta que es solo nota («[TALLER GUTI]») se escribe una vez, no dos.
    const fuera = String(f.conductor_texto || '').replace(/\s*\[[^\]]*\]\s*/g, ' ').trim();
    const tarjeta = !f.conductor_texto ? NADA
      : !fuera ? `<span title="La tarjeta no es de una persona: es lo que dice entre corchetes">[${esc(f.tarjeta_nota || f.conductor_texto)}]</span>`
        : esc(fuera) +
          (f.tarjeta_provisional ? ' ' + etiqueta('Provisional', 'muted') : '') +
          (f.tarjeta_nota ? ` <span class="text-telecab-muted text-xs">[${esc(f.tarjeta_nota)}]</span>` : '');
    const sinPersona = f.tarjeta_provisional || !f.conductor_texto || f.conductor_como == null;
    // BOLT, como hasta ahora: cuando no es la de la tarjeta o la tarjeta no es de nadie.
    const verBolt = f.bolt_nombre && (f.coincide === false || sinPersona);
    if (caso === 'mismo') {
      return tarjeta + (f.coincide === true ? linea('BOLT y bot: la de la tarjeta')
        : linea(`BOLT y bot: ${esc(f.bolt_nombre || f.bot_nombre)}`, f.coincide === false));
    }
    if (caso === 'distinto' || caso === 'sin_comparar') {
      return tarjeta + linea(`BOLT: ${esc(f.bolt_nombre || '—')} · Bot: ${esc(f.bot_nombre || '—')}`, caso === 'distinto');
    }
    // El bot, de un turno ya cerrado: se dice, sin aviso (el aviso, si lo hay,
    // es que la tarjeta no es la persona de BOLT).
    if (caso === 'bot_cerrado') {
      return tarjeta + linea(`BOLT: ${esc(f.bolt_nombre || '—')} · ${esc(elBot(f))}: ${esc(f.bot_nombre || '—')}`, f.coincide === false);
    }
    if (caso === 'solo_bot') return tarjeta + linea(`${esc(elBot(f))}: ${esc(f.bot_nombre)} · BOLT: nadie`, true);
    return tarjeta + (verBolt
      ? linea(`BOLT: ${esc(f.bolt_nombre)}${caso === 'solo_bolt' ? ' · sin turno en el bot' : ''}`, f.coincide === false)
      : caso === 'solo_bolt' ? linea('sin turno en el bot') : '');
  }

  async function post(url, cuerpo) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo || {}) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.status !== 'ok') throw new Error(j.msg || 'Error ' + r.status);
    return j;
  }

  async function leerAhora(lst, boton) {
    let l;
    try {
      l = (await Api.post('/combustible/api/leer', {}, { boton })).lectura;
    } catch (e) {
      await Dialogo.aviso({ titulo: 'No se pudo leer el buzón', texto: e.message, tono: 'error' });
      return;
    }
    if (!l.ok) {
      await Dialogo.aviso({ titulo: l.saltada ? 'Ya se está leyendo' : 'No se pudo entrar al buzón', texto: l.error, tono: l.saltada ? 'aviso' : 'error' });
    } else if (l.nuevos || l.noLeidos || l.repetidos || l.releidos) {
      const partes = [];
      if (l.nuevos) partes.push(`${l.nuevos} repostaje(s) nuevo(s)`);
      if (l.noLeidos) partes.push(`${l.noLeidos} correo(s) que no se entienden`);
      if (l.repetidos) partes.push(`${l.repetidos} repetido(s)`);
      if (l.releidos) partes.push(`${l.releidos} que antes no se entendían`);
      await Dialogo.aviso({ titulo: 'Buzón leído', tono: l.noLeidos ? 'aviso' : 'ok',
        texto: `${partes.join(', ')}. Vistos ${l.vistos} correo(s) desde el ${aDdmm(l.desde)}, ${l.candidatos} de proveedores. ` +
          'Los nuevos se auditan con Mapon a los 45 minutos del repostaje.' });
    } else {
      Dialogo.hecho(`Nada nuevo: ${l.candidatos} correo(s) de proveedores, todos ya estaban`);
    }
    await lst.recargar();
  }

  async function getJson(url) {
    const r = await fetch(url);
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.status !== 'ok') throw new Error(j.msg || 'Error ' + r.status);
    return j;
  }

  // ── El Excel de Petroprix (db/215) ────────────────────────────────────────
  const listaHtml = xs => `<ul class="text-sm list-disc pl-5 mt-1 space-y-0.5">${xs.map(x => `<li>${x}</li>`).join('')}</ul>`;
  const filasDichas = fs => (fs.length > 12 ? `filas ${fs.slice(0, 12).join(', ')}… (${fs.length})` : `fila${fs.length === 1 ? '' : 's'} ${fs.join(', ')}`);

  /**
   * El resumen de una importación, para el aviso de al acabar y para el
   * historial. En el historial (`historial`) no se promete en cuántas horas se
   * auditan: eso es de cuando se acaba de importar, y puede que ya estén. El
   * ritmo, el de la importación o el de la lista (RITMO): en el historial salía
   * «0 cada 0 minutos» (revisión del 23/10/2026).
   */
  function resumenImportacion(r, opciones) {
    const { conQuien = true, historial = false } = opciones || {};
    const n = v => num(v || 0, 0);
    const avisos = Object.values(r.avisos || {});
    const q = r.quien || {};
    const ritmo = r.ritmo || RITMO;
    // 1.866 / 60 × 10 min = 5,2 h: «unas 5 horas», lo mismo que dicen los documentos.
    const horas = r.nuevas && ritmo && !historial ? Math.round(r.nuevas / ritmo.porPasada * ritmo.cadaMin / 60) : 0;
    const ambar = v => (v ? 'text-telecab-warn' : '');
    return `<p class="text-sm">«${esc(r.fichero || 'sin nombre')}»${r.hoja ? `, hoja «${esc(r.hoja)}»` : ''}: <b>${n(r.filas)}</b> filas` +
        `${r.desde ? `, del ${esc(r.desde)} al ${esc(r.hasta)}` : ''}.</p>
      <p class="text-sm mt-2"><b>${n(r.nuevas)}</b> nuevas · ${n(r.yaEstaban)} ya estaban · ` +
        `<span class="${r.conError ? 'text-telecab-red font-semibold' : ''}">${n(r.conError)} con error</span></p>` +
      (r.yaImportado ? `<p class="text-xs text-telecab-muted mt-1">Este mismo fichero ya se importó el ${esc(r.yaImportado.cuando)}${r.yaImportado.usuario ? ' (' + esc(r.yaImportado.usuario) + ')' : ''}: lo que ya estaba no se duplica.</p>` : '') +
      ((r.errores || []).length ? `<p class="text-sm mt-3 font-semibold">No entraron (${r.errores.length})</p>
        <div class="max-h-40 overflow-y-auto">${listaHtml(r.errores.slice(0, 100).map(x => `Fila ${esc(x.fila)}: ${esc(x.motivo)}`))}</div>` : '') +
      (avisos.length ? `<p class="text-sm mt-3 font-semibold">Avisos (${n(r.conAviso)} filas)</p>
        ${listaHtml(avisos.map(a => `${esc(a.texto)}: <b>${n(a.filas.length)}</b> <span class="text-xs text-telecab-muted">(${esc(filasDichas(a.filas))})</span>`))}` : '') +
      (conQuien && r.nuevas ? `<p class="text-sm mt-3 font-semibold">Quién llevaba el coche (de las nuevas)</p>
        ${listaHtml([`En BOLT: <b>${n(q.conBolt)}</b>${q.boltPendiente ? ` (${n(q.boltPendiente)} esperando a que BOLT llegue a esa hora)` : ''} · en el bot: <b>${n(q.conBot)}</b>`,
          `BOLT y el bot, la misma persona: <b>${n(q.mismo)}</b> · personas distintas: <b class="${ambar(q.distinto)}">${n(q.distinto)}</b>` +
            (q.botCerrado ? ` · el bot, de un turno ya cerrado (no se compara): ${n(q.botCerrado)}` : ''),
          `Solo el bot (abrió turno y en BOLT nadie): <b class="${ambar(q.soloBot)}">${n(q.soloBot)}</b> · solo BOLT (sin turno en el bot): ${n(q.soloBolt)} · ninguno: ${n(q.nadie)}`,
          ...(q.errorBot ? [`<span class="text-telecab-red">No se pudo mirar el bot (${esc(q.errorBot)}): se vuelve a mirar solo cada 10 minutos.</span>`] : [])])}` : '') +
      (r.nuevas ? `<p class="text-xs text-telecab-muted mt-3">La auditoría con Mapon se hace sola, unos ${n(ritmo.porPasada)} cada ${n(ritmo.cadaMin)} minutos, los de los dos últimos días primero` +
        `${horas > 1 ? `: estas, en unas ${horas} horas` : ''}. Petroprix no dice quién repostó: lo dicen BOLT y el bot.</p>` : '');
  }

  function importarExcel(lst) {
    const entrada = document.createElement('input');
    entrada.type = 'file';
    entrada.accept = '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    entrada.onchange = async () => {
      const f = entrada.files && entrada.files[0];
      if (!f) return;
      const base64 = await new Promise(ok => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.readAsDataURL(f); });
      // Se elige el fichero bastante después del clic: la carga de la casa no lo
      // ve como una acción y hay que abrirla a mano (layout-gestion, telecabCarga).
      const carga = window.telecabCarga || { abrir() {}, cerrar() {} };
      carga.abrir();
      let r;
      try {
        r = (await post('/combustible/api/importar', { base64, nombre: f.name })).importacion;
      } catch (e) {
        carga.cerrar();
        await Dialogo.aviso({ titulo: 'No se ha importado', texto: e.message, tono: 'error', ancho: 'max-w-xl' });
        return;
      }
      carga.cerrar();
      await Dialogo.aviso({ titulo: r.nuevas ? 'Excel de Petroprix importado' : 'Nada nuevo en este Excel',
        tono: r.conError ? 'aviso' : 'ok', ancho: 'max-w-2xl', html: resumenImportacion(r) });
      await lst.recargar();
    };
    entrada.click();
  }

  async function verLecturas() {
    let ls, imps;
    try {
      const [a, b] = await Promise.all([getJson('/combustible/api/lecturas'), getJson('/combustible/api/importaciones').catch(() => ({ importaciones: [] }))]);
      ls = a.lecturas || [];
      imps = b.importaciones || [];
    } catch (e) {
      await Dialogo.aviso({ titulo: 'No se pudo traer el historial', texto: e.message, tono: 'error' });
      return;
    }
    // Un bloque por lectura, con «qué pasó» DEBAJO de cuándo y quién, no una
    // tabla de tres columnas: en el móvil la tercera —la que dice si falló y
    // por qué— se quedaba fuera de la caja.
    const filas = ls.map(l => `
      <li class="py-2 border-t border-telecab-border/60 first:border-t-0">
        <p class="text-xs text-telecab-muted">
          <span class="tabular-nums text-telecab-text">${esc(l.empezada_local)}</span> ·
          ${l.origen === 'manual' ? esc(l.usuario || 'a mano') : 'sola (cada 10 min)'}${l.modo_pruebas ? ' · pruebas' : ''}
        </p>
        <p class="text-sm mt-0.5 break-words">${l.error
          ? `<span class="text-telecab-red">${esc(l.error)}</span>`
          : esc(`${l.vistos} vistos · ${l.candidatos} de proveedores · ${l.nuevos} nuevos` +
              (l.no_leidos ? ` · ${l.no_leidos} sin entender` : '') + (l.repetidos ? ` · ${l.repetidos} repetidos` : '') +
              (l.releidos ? ` · ${l.releidos} releídos` : '') + (l.recasados ? ` · ${l.recasados} con coche o sede nuevos` : '') +
              (l.otros ? ` · ${l.otros} del proveedor que no son repostajes` : '') + (l.fallos ? ` · ${l.fallos} con error` : ''))}</p>
      </li>`).join('');
    // Las importaciones del Excel de Petroprix, igual: una debajo de otra, y el
    // detalle (errores, avisos, quién) al abrirla.
    const imp = imps.map(i => {
      const d = i.detalle || {};
      const r = { fichero: i.fichero, hoja: i.hoja, filas: i.filas, nuevas: i.nuevas, yaEstaban: i.ya_estaban, conError: i.con_error,
        conAviso: i.con_aviso, errores: d.errores || [], avisos: d.avisos || {}, quien: d.quien || {},
        desde: i.desde_local, hasta: i.hasta_local };
      return `
      <li class="py-2 border-t border-telecab-border/60 first:border-t-0">
        <p class="text-xs text-telecab-muted"><span class="tabular-nums text-telecab-text">${esc(i.empezada_local)}</span> ·
          ${esc(i.usuario || 'a mano')}${i.modo_pruebas ? ' · pruebas' : ''} · «${esc(i.fichero || 'sin nombre')}»</p>
        ${i.error ? `<p class="text-sm mt-0.5 text-telecab-red break-words">Se quedó a medias: ${esc(i.error)}</p>` : ''}
        <details class="mt-0.5"><summary class="text-sm cursor-pointer">${esc(`${num(i.filas, 0)} filas · ${num(i.nuevas, 0)} nuevas · ${num(i.ya_estaban, 0)} ya estaban · ${num(i.con_error, 0)} con error · ${num(i.con_aviso, 0)} con aviso`)}</summary>
          <div class="mt-2 pl-1">${resumenImportacion(r, { historial: true })}</div></details>
      </li>`;
    }).join('');
    await Dialogo.aviso({ titulo: 'Historial', tono: 'info', ancho: 'max-w-2xl',
      html: `<p class="text-xs text-telecab-muted uppercase tracking-wide mb-1">Excel de Petroprix importados</p>` +
        (imps.length ? `<ul class="text-sm mb-4">${imp}</ul>` : '<p class="text-sm text-telecab-muted mb-4">Todavía no se ha importado ninguno.</p>') +
        `<p class="text-xs text-telecab-muted uppercase tracking-wide mb-1">Lecturas del buzón (Ballenoil)</p>` +
        (ls.length ? `<ul class="text-sm">${filas}</ul>` : '<p class="text-sm text-telecab-muted">Todavía no se ha leído el buzón ninguna vez.</p>') });
  }

  // ── La ficha: auditar ahora y la gasolinera a mano ────────────────────────
  async function auditarAhora(d, lst, boton) {
    let a;
    try {
      a = (await Api.post(`/combustible/api/repostaje/${encodeURIComponent(d.id)}/auditar`, {}, { boton })).auditoria;
    } catch (e) {
      await Dialogo.aviso({ titulo: 'No se pudo auditar', texto: e.message, tono: 'error' });
      return;
    }
    Dialogo.hecho(a.estado === 'hecha' ? 'Auditado con Mapon' : 'Auditado a medias: falta algo que puede llegar, se vuelve a mirar sola',
      { tono: a.estado === 'hecha' ? 'ok' : 'aviso' });
    await lst.recargar();
  }

  // Revisar una carga rara (db/316): qué fue y por qué. Cierra sus avisos.
  async function revisarRara(d, lst) {
    const r = await Dialogo.formulario('Revisar la carga', [
      { id: 'resultado', etiqueta: 'Qué fue', tipo: 'lista', obligatorio: true, valor: d.revision_resultado || '',
        opciones: Object.entries(RESULTADO_RARA).map(([valor, texto]) => ({ valor, texto })) },
      { id: 'nota', etiqueta: 'Qué se miró o por qué', tipo: 'texto-largo', obligatorio: true, minimo: 3, valor: d.revision_nota || '' },
    ], { textoBoton: 'Guardar la revisión', nota: rarasTexto(d) });
    if (!r) return;
    const x = await Api.post(`/combustible/api/repostaje/${encodeURIComponent(d.id)}/revisar`, r, { aviso: 'No se pudo guardar la revisión', bloquea: true });
    if (!x) return;
    Dialogo.hecho(`Revisada: ${RESULTADO_RARA[r.resultado]}`);
    await lst.recargar();
  }

  async function corregirGasolinera(d, lst) {
    let gs;
    try {
      const r = await fetch(`/combustible/api/gasolineras?proveedor=${encodeURIComponent(d.proveedor)}`);
      const j = await r.json();
      if (!r.ok || j.status !== 'ok') throw new Error(j.msg || 'Error ' + r.status);
      gs = j.gasolineras || [];
    } catch (e) {
      await Dialogo.aviso({ titulo: 'No se pudo traer la lista de gasolineras', texto: e.message, tono: 'error' });
      return;
    }
    // Por sede, con la del coche delante. Las que no son de ninguna sede
    // (Guadalajara, Benalmádena) van en «Sin sede»: sí tienen provincia, y la
    // pestaña decía «Sin provincia» (revisión del 23/10/2026).
    const sedes = [...new Set(gs.map(g => g.sede || ''))].sort((a, b) => (b === d.sede) - (a === d.sede) || a.localeCompare(b));
    const grupos = sedes.map(s => ({ codigo: s, etiqueta: SEDES[s] || 'Sin sede',
      opciones: gs.filter(g => (g.sede || '') === s).map(g => ({ valor: String(g.id), texto: nombreGas(g.nombre),
        detalle: [g.direccion, PRECISION[g.precision]].filter(Boolean).join(' · ') })) }));
    const r = await Dialogo.formulario('La gasolinera de este repostaje', [
      { id: 'gasolinera', etiqueta: `${deExcel(d) ? 'El Excel' : 'El correo'} dice «${enUnaLinea(d.estacion)}»`, tipo: 'lista', obligatorio: true, grupos,
        valor: d.gasolinera_id ? String(d.gasolinera_id) : '', buscador: { marcador: 'Busca por nombre o dirección…', tope: 8 },
        ayuda: `Vale para todos los repostajes de ${PROVEEDORES[d.proveedor] || d.proveedor} que digan «${enUnaLinea(d.estacion)}», los de antes y los que lleguen. La distancia se rehace con la posición que ya se tenía.` },
    ], { textoBoton: 'Guardar', ancho: 'max-w-lg' });
    if (!r || !r.gasolinera) return;
    try {
      const x = (await post(`/combustible/api/repostaje/${encodeURIComponent(d.id)}/gasolinera`, { gasolineraId: r.gasolinera })).resultado;
      Dialogo.hecho(`Gasolinera puesta: ${x.mismos} repostaje(s) con «${enUnaLinea(d.estacion)}»`);
    } catch (e) {
      await Dialogo.aviso({ titulo: 'No se pudo guardar', texto: e.message, tono: 'error' });
      return;
    }
    await lst.recargar();
  }

  async function quitarGasolinera(d, lst) {
    const ok = await Dialogo.confirmar({ titulo: 'Quitar la gasolinera puesta a mano',
      texto: `Los repostajes que digan «${enUnaLinea(d.estacion)}» se volverán a casar solos (por el texto del Excel o por el nombre). Si no basta, se quedarán sin gasolinera.`,
      si: 'Quitarla' });
    if (!ok) return;
    try {
      await post(`/combustible/api/repostaje/${encodeURIComponent(d.id)}/gasolinera`, { gasolineraId: null });
    } catch (e) {
      await Dialogo.aviso({ titulo: 'No se pudo quitar', texto: e.message, tono: 'error' });
      return;
    }
    await lst.recargar();
  }

  /**
   * El aforador alrededor del repostaje, dibujado: la línea de las lecturas, las
   * dos marcas de la boya —15 minutos antes y 30 minutos después de la hora del
   * Excel o del correo (23/10/2026)— con el nivel de cada una, la hora del
   * repostaje y, en gris, el rato que Mapon lo da parado. Es lo que deja ver de
   * un vistazo si el salto es de verdad o un baile de la aguja.
   */
  function dibujoAforador(d) {
    const b = (d.auditoria_detalle && d.auditoria_detalle.boya) || {};
    const det = d.auditoria_detalle || {};
    // Los dos instantes de la ventana fija (no los traen las boyas de antes de db/216).
    const ins = b.instantes ? { a: Date.parse(b.instantes.antes), d: Date.parse(b.instantes.despues) } : null;
    // EL DIBUJO VA DE T − 60 A T + 90 (revisión del 23/10/2026), aunque la
    // lectura que vale sea de horas antes o después: con el tramo entero, el de
    // un Ioniq en su techo abarcaba 7-12 h, las dos marcas quedaban juntas, una
    // se quedaba sin rótulo y el salto apenas se veía (el 9775LRH del 10/10).
    // La lectura lejana se dice debajo, con su hora.
    const VENTANA = ins ? [ins.a - 45 * 60e3, ins.d + 60 * 60e3] : null;
    const ls = (b.lecturas || []).filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])
      && (!VENTANA || (p[0] >= VENTANA[0] && p[0] <= VENTANA[1])));
    if (ls.length < 2) return '';
    const tCorreo = (det.horaRepetida && Date.parse(det.horaRepetida.t)) || d.repostaje_ms;
    // El ancho del dibujo, el de la pantalla (hasta 640): con un viewBox fijo de
    // 640, en un móvil el SVG se encogía a la mitad y las letras de 11 px se
    // quedaban en 5. Así cada unidad es casi un píxel y se leen igual. Arriba,
    // sitio para los rótulos de las dos marcas.
    const W = Math.round(Math.max(300, Math.min(640, window.innerWidth - 72))), Hh = 164, M = { i: 36, d: 12, a: 24, b: 24 };
    const t0 = VENTANA ? VENTANA[0] : ls[0][0], t1 = VENTANA ? VENTANA[1] : ls[ls.length - 1][0];
    const vs = ls.map(p => p[1]).concat([d.boya_antes, d.boya_despues].filter(v => v != null));
    // EL EJE, FIJO (Camilo, 23/10/2026: «que la gráfica con la que representas
    // la gasolina vaya de 0 a 90 L»): de 0 a 90 L, y de 0 a 100 % en los Ford.
    // Así todas las fichas se leen con la misma vara —30 L de salto miden lo
    // mismo en todas— y se ve cuánto se llenó el depósito, no solo cuánto subió.
    // Una lectura disparatada por encima (un 255 del CAN) no se sale: estira el tope.
    const enPct = d.boya_tipo === 'porcentaje';
    const v0 = 0, v1 = Math.max(enPct ? 100 : 90, Math.ceil(Math.max(...vs)));
    const MARCAS_EJE = (enPct ? [0, 50, 100] : [0, 30, 60, 90]).filter(v => v <= v1);
    const x = t => M.i + (W - M.i - M.d) * (t1 === t0 ? 0.5 : (t - t0) / (t1 - t0));
    const y = v => M.a + (Hh - M.a - M.b) * (1 - (v - v0) / (v1 - v0 || 1));
    const p = det.parada;
    // La franja gris, solo si la parada cae dentro del dibujo.
    const pDe = p && p.desde ? Math.max(t0, Date.parse(p.desde)) : null, pA = p && p.hasta ? Math.min(t1, Date.parse(p.hasta)) : null;
    const franja = pDe != null && pA != null && pA > pDe
      ? `<rect x="${x(pDe).toFixed(1)}" y="${M.a}" width="${Math.max(2, x(pA) - x(pDe)).toFixed(1)}" height="${Hh - M.a - M.b}" fill="rgb(var(--tc-muted) / .16)"/>`
      : '';
    const linea = ls.map((q, i) => `${i ? 'L' : 'M'}${x(q[0]).toFixed(1)},${y(q[1]).toFixed(1)}`).join(' ');
    // Las letras van ENCIMA de la línea de las lecturas (se pintan después) y
    // con un borde del color de la tarjeta: la línea pasa a menudo por un
    // rótulo, y así se sigue leyendo.
    const HALO = 'paint-order="stroke" stroke="rgb(var(--tc-card))" stroke-width="3" stroke-linejoin="round"';
    const raya = v => (v == null ? '' : `<line x1="${M.i}" x2="${W - M.d}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="rgb(var(--tc-muted) / .7)" stroke-dasharray="4 4"/>`);
    const vertical = (t, trazo) => `<line x1="${x(t).toFixed(1)}" x2="${x(t).toFixed(1)}" y1="${M.a}" y2="${Hh - M.b}" ${trazo}/>`;
    // LOS RÓTULOS NO SE PISAN. Cada uno prueba sus sitios en orden —las marcas,
    // arriba, hacia fuera de la ventana; los niveles, a su lado de la marca,
    // encima o debajo de su raya; la hora del repostaje, abajo— y se queda el
    // primero que cabe sin tocar a los ya puestos. Las cajas se estiman con
    // holgura (6,6 px por letra a 11 px, y la letra entera de alto, con lo que
    // baja de la línea): con 6,4 y 13 px de alto, medidas en el navegador
    // (getBBox), dos rótulos que «no se tocaban» se montaban un píxel. A 375 px,
    // con «correo HH:MM» siempre arriba, se pisaban en 8 de 12 fichas (revisión
    // del 23/10/2026).
    const caja = (cx, cy, txt, ancla) => {
      const w = txt.length * 6.6, x0 = ancla === 'end' ? cx - w : cx;
      return { cx, cy, txt, ancla, x0, x1: x0 + w, y0: cy - 11, y1: cy + 4 };
    };
    const pisan = (a, c) => !!(a && c && a.x0 < c.x1 && c.x0 < a.x1 && a.y0 < c.y1 && c.y0 < a.y1);
    const dentro = c => c.x0 >= 0 && c.x1 <= W && c.y0 >= 0 && c.y1 <= Hh - M.b + 2;
    // Las cifras del eje también ocupan sitio: «−15 min» se ponía encima del
    // máximo cuando la marca caía al borde.
    const ejeVals = MARCAS_EJE;
    // Una línea muy suave en cada cifra del eje, para leer el nivel a ojo.
    const rejilla = MARCAS_EJE.map(v => `<line x1="${M.i}" x2="${W - M.d}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="rgb(var(--tc-border) / .7)" stroke-width="1"/>`).join('');
    const ejeCajas = ejeVals.map(v => caja(M.i - 6, y(v) + 4, num(v, 0), 'end'));
    const puestos = [];
    const poner = (txt, sitios, color) => {
      const c = sitios.map(([cx, cy, an]) => caja(cx, cy, txt, an)).find(k => dentro(k) && ![...ejeCajas, ...puestos].some(o => pisan(o, k)));
      if (c) puestos.push({ ...c, color });
      return !!c;
    };
    const unidad = d.boya_tipo === 'porcentaje' ? '%' : 'L';
    const MARCA = 'stroke="rgb(var(--tc-text) / .6)" stroke-width="1.25"';
    let marcas = '', puntos = '';
    const sinRotulo = [];
    if (ins) {
      const xa = x(ins.a), xd = x(ins.d);
      marcas = vertical(ins.a, MARCA) + vertical(ins.d, MARCA);
      puntos = [[ins.a, d.boya_antes], [ins.d, d.boya_despues]].filter(([, v]) => v != null)
        .map(([t, v]) => `<circle cx="${x(t).toFixed(1)}" cy="${y(v).toFixed(1)}" r="3.5" fill="rgb(var(--tc-text))" stroke="rgb(var(--tc-card))" stroke-width="1.5"/>`).join('');
      // Las marcas, encima del dibujo y hacia fuera de la ventana. En un móvil
      // (menos de 420 de ancho), solo la hora: con «−15 min · 17:31» las dos no
      // cabían y «después» se quedaba sin sitio; el pie dice qué son.
      const tope = M.a - 9, dentroArriba = M.a + 11, estrecho = W < 420;
      const rotA = estrecho ? horaMadrid(ins.a) : `−15 min · ${horaMadrid(ins.a)}`;
      const rotD = estrecho ? horaMadrid(ins.d) : `+30 min · ${horaMadrid(ins.d)}`;
      const MARCA_TXT = 'rgb(var(--tc-text) / .8)';
      const marcaA = poner(rotA, [[xa - 3, tope, 'end'], [xa + 3, tope, 'start']], MARCA_TXT);
      const marcaD = poner(rotD, [[xd + 3, tope, 'start'], [xd - 3, tope, 'end']], MARCA_TXT);
      // Los niveles van antes que el segundo sitio de las marcas: son la cifra.
      if (d.boya_antes != null) {
        const ya = y(d.boya_antes), t = `antes ${num(d.boya_antes, 0)} ${unidad}`;
        poner(t, [[xa - 5, ya - 5, 'end'], [xa - 5, ya + 14, 'end'], [xa + 5, ya - 5, 'start'], [xa + 5, ya + 14, 'start']], 'rgb(var(--tc-muted))');
      }
      if (d.boya_despues != null) {
        const yd = y(d.boya_despues), t = `después ${num(d.boya_despues, 0)} ${unidad}`;
        poner(t, [[xd + 5, yd - 5, 'start'], [xd + 5, yd + 14, 'start'], [xd - 5, yd - 5, 'end'], [xd - 5, yd + 14, 'end']], 'rgb(var(--tc-muted))');
      }
      // Si una marca no cupo arriba, baja a la primera línea de dentro; y si
      // tampoco, se dice al pie cuál es cada raya: una raya sin nombre no se
      // entiende (revisión del 23/10/2026).
      if (!marcaA && !poner(rotA, [[xa - 3, dentroArriba, 'end'], [xa + 3, dentroArriba, 'start']], MARCA_TXT)) sinRotulo.push(`la raya de la izquierda es la de 15 minutos antes (${horaMadrid(ins.a)})`);
      if (!marcaD && !poner(rotD, [[xd + 3, dentroArriba, 'start'], [xd - 3, dentroArriba, 'end']], MARCA_TXT)) sinRotulo.push(`la de la derecha, la de 30 minutos después (${horaMadrid(ins.d)})`);
    }
    // La hora del repostaje, punteada y más suave: las marcas son las que miden.
    const enHora = tCorreo && tCorreo >= t0 && tCorreo <= t1;
    const lineaHora = enHora ? vertical(tCorreo, 'stroke="rgb(var(--tc-muted) / .8)" stroke-width="1" stroke-dasharray="2 3"') : '';
    if (enHora) {
      const xc = x(tCorreo), abajo = Hh - M.b - 4;
      poner(`${deExcel(d) ? 'Excel' : 'correo'} ${horaMadrid(tCorreo)}`, [[xc + 4, abajo, 'start'], [xc - 4, abajo, 'end'], [xc + 4, M.a + 12, 'start'], [xc - 4, M.a + 12, 'end']],
        'rgb(var(--tc-muted))');
    }
    const texto = c => `<text x="${c.cx.toFixed(1)}" y="${c.cy.toFixed(1)}" text-anchor="${c.ancla}" font-size="11" fill="${c.color}" ${HALO}>${esc(c.txt)}</text>`;
    const ejes = ejeVals.map(v => `<text x="${M.i - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="rgb(var(--tc-muted))">${esc(num(v, 0))}</text>`).join('') +
      `<text x="${M.i}" y="${Hh - 6}" font-size="11" fill="rgb(var(--tc-muted))">${esc(horaMadrid(t0))}</text>` +
      `<text x="${W - M.d}" y="${Hh - 6}" text-anchor="end" font-size="11" fill="rgb(var(--tc-muted))">${esc(horaMadrid(t1))}</text>`;
    const laHora = `la hora ${deExcel(d) ? 'del Excel' : 'del correo'}`;
    const resumen = ins
      ? `El aforador marcaba ${num(d.boya_antes, 0)} ${unidad} a las ${horaMadrid(ins.a)}, 15 minutos antes de ${laHora}, y ${num(d.boya_despues, 0)} ${unidad} a las ${horaMadrid(ins.d)}, 30 minutos después.`
      : `El aforador marcaba ${num(d.boya_antes, 0)} ${unidad} antes del repostaje y ${num(d.boya_despues, 0)} ${unidad} después.`;
    // La lectura que vale, si cae fuera del dibujo (el coche aparcado, o el
    // aforador de los Ioniq, que solo lee cuando cambia): se dice con su hora.
    const fuera = [];
    if (ins && VENTANA) {
      const tA = b.tAntes ? Date.parse(b.tAntes) : null, tD = b.tDespues ? Date.parse(b.tDespues) : null;
      if (tA != null && tA < VENTANA[0]) fuera.push(`la lectura de antes (${num(d.boya_antes, 0)} ${unidad}) es ${cuandoLejos(tA, ins.a)}`);
      if (tD != null && tD > VENTANA[1]) fuera.push(`la de después (${num(d.boya_despues, 0)} ${unidad}) es ${cuandoLejos(tD, ins.d)}`);
    }
    const frase = xs => (xs.length ? `${xs.join('; ').replace(/^./, c => c.toUpperCase())}. ` : '');
    return `<svg viewBox="0 0 ${W} ${Hh}" class="w-full h-auto max-h-52" role="img" aria-label="${esc(resumen)}">
      ${rejilla}${franja}${raya(d.boya_antes)}${raya(d.boya_despues)}${lineaHora}${marcas}
      <path d="${linea}" fill="none" stroke="rgb(var(--tc-azul))" stroke-width="2" stroke-linejoin="round"/>
      ${puntos}${puestos.map(texto).join('')}${ejes}</svg>
      <p class="text-xs text-telecab-muted mt-1">Lecturas del aforador de Mapon (${unidad === '%' ? '% del depósito' : 'litros enteros'}). ` +
      (ins
        ? `Las dos rayas son 15 minutos antes y 30 minutos después de ${laHora} (${esc(horaMadrid(tCorreo))}), y las discontinuas, el nivel a cada una. `
        : 'Medido con la regla de antes del 23/10/2026: se vuelve a medir con la de 15 minutos antes y 30 después. ') +
      esc(frase(sinRotulo)) + esc(frase(fuera)) +
      `${franja ? 'La franja gris es el rato que Mapon lo da parado.' : ''}</p>`;
  }

  /**
   * Cuándo es una lectura lejana, dicho: «de las 21:25 (19 h 46 min después)»,
   * y el día si no es el mismo («de las 16:23 del 30/09, 13 h antes»). Con la
   * lectura a horas, la hora sola no decía de qué día era.
   */
  function cuandoLejos(t, ref) {
    // dd/mm siempre con dos cifras (el navegador escribía «9/10»).
    const dia = ms => { const p = Object.fromEntries(new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', day: '2-digit', month: '2-digit' }).formatToParts(ms).map(x => [x.type, x.value])); return `${p.day}/${p.month}`; };
    const min = Math.round(Math.abs(t - ref) / 60e3);
    return `de las ${horaMadrid(t)}${dia(t) !== dia(ref) ? ` del ${dia(t)}` : ''} (${antiguedad(min)} ${t < ref ? 'antes' : 'después'})`;
  }

  const mapa = (lat, lng) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(lat + ',' + lng)}`;
  const enlace = (url, texto) => `<a class="text-telecab-gold hover:underline" href="${esc(url)}" target="_blank" rel="noopener">${esc(texto)}</a>`;

  /**
   * Dónde estaba el coche a la hora del correo, dicho: parado (en la parada que
   * cubre esa hora, o en la de al lado y por qué se toma), o andando, y entonces
   * dónde había estado parado o dónde paró. El n.º 16 decía «parado de 23:14 a
   * 00:00» cuando a las 00:05 ya iba a 1,7 km de allí (revisión del 23/10/2026).
   */
  function dondeEstaba(d) {
    const det = d.auditoria_detalle || {};
    const hm = v => esc(horaMadrid(Date.parse(v)));
    const nota = t => `<span class="block text-xs text-telecab-muted mt-0.5">${t}</span>`;
    if (d.gps_fuente === 'parada') {
      const base = `Parado de ${esc((d.gps_local || '').slice(11))} a ${esc(d.gps_hasta_local || '…')}${d.gps_direccion ? ` en ${esc(d.gps_direccion)}` : ''}`;
      // Fila del Excel: la hora es la del FINAL del repostaje y a veces llega
      // con el coche ya andando (Petroprix lo apunta al cerrarlo).
      const ta = det.parada && det.parada.trasArrancar;
      if (ta) {
        return base + nota(`La hora del Excel cae ${esc(ta.segundos)} s después de que arrancara: Petroprix apunta el repostaje al cerrarlo, ` +
          'a veces con el coche ya andando, así que se mide desde esta parada.');
      }
      const nc = det.parada && det.parada.noCubre;
      if (!nc) return base;
      return base + nota(`La hora del correo cae ${nc.minutos} min ${nc.antes ? 'antes de que parara' : 'después de que arrancara'}. ` +
        (nc.metros != null
          ? `A esa hora el coche seguía a ${esc(metros(nc.metros))} de allí (el reloj del correo y el de Mapon no son el mismo): se toma esta parada.`
          : 'Mapon no da su posición a esa hora: se toma esta parada, la más cercana.'));
    }
    const base = `Su posición de Mapon a las ${esc((d.gps_local || '').slice(11))}`;
    // La parada que cubría la hora la desmentía el propio Mapon (revisión del
    // 26/10/2026): el equipo la dejó clavada mientras el coche andaba.
    const f = det.paradaFalsa;
    if (f) {
      const porque = f.como === 'punto'
        ? `dentro de ella Mapon tiene al coche a ${esc(metros(f.aparte))} de allí`
        : `al acabar, el coche arrancó a ${esc(metros(f.salto))} de allí`;
      return base + nota(`Mapon lo daba parado de ${hm(f.desde)} a ${f.hasta ? hm(f.hasta) : '…'}${f.direccion ? ` en ${esc(f.direccion)}` : ''}, ` +
        `a ${esc(metros(f.aLaGasolinera))} de la gasolinera, pero esa parada no es de fiar: ${porque}. Se mide desde donde estaba a esa hora.`);
    }
    const c = det.paradaCerca;
    if (!c) return base + ' (no hubo parada a esa hora)';
    const tCorreo = (det.horaRepetida && Date.parse(det.horaRepetida.t)) || d.repostaje_ms || 0;
    const luego = Date.parse(c.desde) > tCorreo;
    const laHora = `la hora ${deExcel(d) ? 'del Excel' : 'del correo'}`;
    // Fila del Excel con la parada de antes lejos de la gasolinera: Mapon no
    // apuntó la del surtidor, y a esa hora el coche estaba más cerca.
    if (c.aLaGasolinera != null) {
      return base + nota(`La parada que acabó justo antes (de ${hm(c.desde)} a ${c.hasta ? hm(c.hasta) : '…'}${c.direccion ? ` en ${esc(c.direccion)}` : ''}) ` +
        `queda a ${esc(metros(c.aLaGasolinera))} de la gasolinera, y a ${laHora} el coche estaba más cerca: Mapon no apuntó la parada del surtidor ` +
        '(el coche no se apagó), así que se mide desde donde estaba.');
    }
    return base + (luego ? ': aún iba andando' : ': ya iba andando') +
      nota(`${luego ? 'Paró' : 'Había estado parado'} de ${hm(c.desde)} a ${c.hasta ? hm(c.hasta) : '…'}${c.direccion ? ` en ${esc(c.direccion)}` : ''}` +
        `${c.metros != null ? `, a ${esc(metros(c.metros))} de donde estaba a ${laHora}` : ''}. ` +
        `Esa parada no cuenta: el coche ${luego ? 'aún no había llegado' : 'ya se había ido'}.`);
  }

  /**
   * La hora que pasó dos veces y el Excel no dice cuál: lo que probó la
   * auditoría en cada pasada y con cuál se quedó (revisión del 26/10/2026).
   */
  function pasadasProbadas(hr) {
    const p = hr.pruebas;
    if (!p) return 'El Excel no deja saber cuál: se ha tomado la segunda (ya en horario de invierno) mientras la auditoría no pueda probar las dos.';
    const una = (nombre, x) => `con la ${nombre}, ${x.metros == null ? 'sin saber dónde estaba el coche' : `a ${esc(metros(x.metros))} de la gasolinera`}` +
      (x.sube == null ? '' : `, y el depósito ${x.sube >= 0 ? 'subió' : 'bajó'} ${esc(x.tipo === 'porcentaje' ? `${num(Math.abs(x.sube), 0)} puntos` : lit(Math.abs(x.sube), 0))}`);
    const pruebas = `${una('primera (aún en horario de verano)', p.primera)}; ${una('segunda (ya en invierno)', p.segunda)}`;
    if (hr.como === 'auditoria') return `El Excel no deja saber cuál, y la auditoría ha probado las dos: ${pruebas}. Cuadra la ${esc(hr.pasada)}, y es la que vale.`;
    return `El Excel no deja saber cuál, y la auditoría ha probado las dos: ${pruebas}. ` +
      `${hr.cuadran ? 'Cuadran las dos' : 'No cuadra ninguna'}: se queda la segunda.`;
  }

  const ESTADO_AUDITORIA = {
    // El de «pendiente» depende de la fila (espera): se escribe en la ficha.
    incompleta: 'A medias: falta algo que puede llegar (abajo dice qué). Se vuelve a mirar sola, cada vez más espaciado, unos dos días.',
    hecha: 'Hecha',
    sin_datos: 'Sin datos: pasados los reintentos, se queda con lo que hubo',
  };

  /**
   * PETROPRIX NO MANDA CORREOS: la lista solo llega hasta el último Excel que se
   * importó. Se dice al lado de las fechas, para que nadie lea un hueco como «no
   * repostó»; el detalle (qué fichero, cuándo y quién), en su ayuda.
   */
  function pintarPetroprix(imp) {
    const el = document.getElementById('petroprix-hasta');
    if (!el) return;
    if (!imp && !PUEDE) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    el.innerHTML = '<i class="fa-solid fa-file-excel mr-1" aria-hidden="true"></i>' + (imp
      ? `Petroprix (Excel): ${imp.ultimo_local ? 'hasta el ' + esc(imp.ultimo_local) : 'importado'}`
      : 'Petroprix: sin Excel importado');
    el.title = imp
      ? `Petroprix no manda un correo por repostaje: entran con «Importar Excel». El último, «${imp.fichero || 'sin nombre'}», ` +
        `se importó ${hace(imp.empezada_at)} (${imp.empezada_local}${imp.usuario ? ', ' + imp.usuario : ''}) y llega hasta el ${imp.ultimo_local || '—'}. ` +
        'Lo de después entra con el siguiente Excel.'
      : 'Petroprix no manda un correo por repostaje: sus repostajes entran con «Importar Excel» (el que se baja de su web).';
  }

  // ── La pantalla ───────────────────────────────────────────────────────────
  const lista = Listado.montar({
    raiz: '#modulo',
    titulo: 'Combustible',
    icono: 'fa-gas-pump',
    // Función, no cadena: se vuelve a leer en cada carga, así cambiar de fechas
    // trae ese rango sin volver a montar nada.
    origen: () => `/combustible/api/lista?desde=${encodeURIComponent(aIso(fDesde.value))}&hasta=${encodeURIComponent(aIso(fHasta.value))}`,
    vacio: 'No hay repostajes en esas fechas.',
    // Lo que queda por encima de la rejilla: la barra de las fechas, la cabecera,
    // los filtros, las cifras y las notas. Con 19rem la rejilla se salía 45 px
    // por debajo a 1529×729 y a 1280×593, y había doble barra. Y las notas no
    // miden siempre lo mismo (la de la lectura, una línea o dos; el aviso de los
    // no leídos, sale o no): `ajustarAlto` la mide y la deja justo hasta abajo.
    // `alto` es solo lo del primer pintado.
    alto: 'max-h-[calc(100vh-23rem)] min-h-[14rem]',
    ajustarAlto: true,
    filtrosIniciales: SEDE_SESION === 'barcelona' ? { sede: 'barcelona' } : {},
    buscar: { texto: 'Matrícula, conductor, estación…', campos: [matriculas, 'conductor_texto', 'bolt_nombre', 'conductor_ficha', 'estacion', 'gasolinera_nombre'] },
    // Corto: a 1280 px, con «· llegan a datos@telecab.es, se leen solos y se
    // auditan con Mapon» el buscador y los botones bajaban a otra línea y la
    // rejilla perdía 44 px. Lo del buzón ya lo dice la nota de abajo.
    subtitulo: (v, t) => (v.length === t.length ? `${t.length} repostajes` : `${v.length} de ${t.length} repostajes`)
      + ' · auditados con Mapon',
    // Cada fila, con el color de su auditoría (el peor del GPS y la boya).
    claseFila: f => FONDO[f.color] || '',

    acciones: [
      // El historial (las lecturas del buzón y los Excel importados), solo con
      // su icono: a 1280×593, con «Importar Excel» al lado, el buscador y los
      // botones bajaban a otra línea y la página ganaba barra.
      { texto: '', ayuda: 'Historial: las lecturas del buzón y los Excel de Petroprix importados', icono: 'fa-clock-rotate-left',
        principal: false, onClick: () => verLecturas() },
      ...(PUEDE ? [
        { texto: 'Importar Excel', icono: 'fa-file-import', principal: false, onClick: lst => importarExcel(lst) },
        // El Listado no le pasa el botón a `onClick`: con `id` lleva su
        // data-accion y se apaga mientras lee, que tarda unos segundos y sin
        // el velo no se veía. El doble clic ya lo para el Listado (03/11/2026).
        { texto: 'Leer el buzón ahora', id: 'leer-buzon', icono: 'fa-envelope-open-text',
          onClick: lst => leerAhora(lst, document.querySelector('[data-accion="leer-buzon"]')) },
      ] : []),
    ],

    // Las cifras, de lo que se está viendo. Las filas ya son solo repostajes
    // leídos: los repetidos y los que no se pudieron leer no vienen.
    cifras: (v, extra) => {
      if (extra && extra.umbrales) UMBRALES = extra.umbrales;
      if (extra && extra.ritmo) RITMO = extra.ritmo;
      const l = v.reduce((s, f) => s + (f.litros || 0), 0);
      const e = v.reduce((s, f) => s + (f.importe || 0), 0);
      const cuenta = c => v.filter(f => f.color === c).length;
      const noCoinciden = v.filter(f => boltClave(f) === 'no_coincide').length;
      const rarasSin = v.filter(f => esRara(f) && !f.revision_resultado).length;

      return [
        { valor: v.length, etiqueta: v.length === 1 ? 'repostaje' : 'repostajes' },
        rarasSin ? { valor: rarasSin, etiqueta: rarasSin === 1 ? 'rara sin revisar' : 'raras sin revisar', tono: 'red', filtro: { id: 'rara', valor: 'sin_revisar' },
          ayuda: 'Cargas de Madrid que no cuadran: conductor de baja, coche lejos de la gasolinera, faltan litros o fuera de turno. Cada una avisa a quien las revisa.' } : null,
        { valor: lit(l, 2), etiqueta: 'en total' },
        { valor: eur(e), etiqueta: 'gastados' },
        l > 0 ? { valor: pl(e / l), etiqueta: 'de media' } : null,
        cuenta('rojo') ? { valor: cuenta('rojo'), etiqueta: 'en rojo', tono: 'red', filtro: { id: 'color', valor: 'rojo' } } : null,
        cuenta('amarillo') ? { valor: cuenta('amarillo'), etiqueta: 'en amarillo', tono: 'warn', filtro: { id: 'color', valor: 'amarillo' } } : null,
        noCoinciden ? { valor: noCoinciden, etiqueta: 'tarjeta ≠ BOLT', tono: 'warn', filtro: { id: 'bolt', valor: 'no_coincide' },
          ayuda: 'La persona de la tarjeta (Ballenoil) no es la que llevaba el coche en BOLT a esa hora.' } : null,
        // BOLT y el bot (si dicen otra persona, o el bot tiene a alguien y BOLT a
        // nadie) van en su filtro, con sus cuentas, y en ámbar en cada fila: dos
        // cifras más partían esta fila en dos a 1280 px y la rejilla perdía su sitio.
      ];
    },

    // Encima de la lista: la última lectura del buzón —lo que hay que saber
    // antes de fiarse de ella; también que la lectura está PARADA— y, aparte,
    // los correos que no se pudieron leer, cada uno con el enlace a su ficha.
    nota: (v, extra) => {
      const notas = [];
      const lec = extra && extra.lectura;
      const auto = !lec || lec.automatica !== false;
      // La auditoría tiene su propia bandera: los del Excel no dependen del correo.
      const auditaSola = !lec || lec.auditoriaAutomatica !== false;
      const sola = auto
        ? `Se lee sola cada 10 minutos${auditaSola ? '' : ', pero la auditoría con Mapon está apagada (COMBUSTIBLE_AUDITORIA=off): solo «Auditar ahora» en cada ficha'}`
        : auditaSola ? 'Aquí el buzón no se lee solo (COMBUSTIBLE_CORREO=off), pero la auditoría con Mapon sí, también la de los del Excel'
          // Corto: a 1280×593 una tercera línea de nota dejaba la rejilla en 164 px.
          : 'Aquí no se lee ni se audita solo (entorno de pruebas, o las dos banderas en off): «Leer el buzón ahora» y «Auditar ahora» en cada ficha';
      if (!lec || !lec.ultima) {
        notas.push({ tono: auto ? 'info' : 'aviso', icono: 'fa-envelope',
          texto: 'Todavía no se ha leído el buzón. ' + sola + (PUEDE && auto ? ', o ahora con «Leer el buzón ahora».' : '.') });
      } else {
        const u = lec.ultima;
        const quien = (u.origen === 'manual' ? `a mano${u.usuario ? ' por ' + u.usuario : ''}` : 'sola') +
          (u.modo_pruebas ? ', desde el entorno de pruebas' : '');
        const minutos = (Date.now() - new Date(u.empezada_at).getTime()) / 60000;
        if (u.error) {
          const buena = lec.ultimaBuena ? ` La última que entró fue ${hace(lec.ultimaBuena.empezada_at)} (${lec.ultimaBuena.empezada_local}).` : ' Todavía no ha entrado ninguna vez.';
          const pausa = lec.pausada ? ' No se vuelve a intentar sola hasta que se cambie la contraseña en la ficha del buzón (reintentarla cada 10 minutos puede hacer que el servidor bloquee la IP); «Leer el buzón ahora» sí lo intenta.' : '';
          notas.push({ tono: 'mal', icono: 'fa-triangle-exclamation',
            texto: `La última lectura del buzón ${u.buzon || ''} (${hace(u.empezada_at)}, ${quien}) no pudo entrar: ${u.error}.${buena}${pausa}` });
        } else if (auto && minutos > 30) {
          notas.push({ tono: 'mal', icono: 'fa-triangle-exclamation',
            texto: `El buzón no se lee desde ${hace(u.empezada_at)} (última lectura: ${u.empezada_local}, ${quien}). ` +
              'Se tendría que leer sola cada 10 minutos: ¿está parado el servidor o su cron?' });
        } else {
          notas.push({ tono: u.no_leidos || u.fallos || !auto ? 'aviso' : 'info', icono: 'fa-envelope-circle-check',
            texto: `Última lectura: ${hace(u.empezada_at)} (${u.empezada_local}, ${quien}) · ` +
              `${u.vistos} correos desde el ${aDdmm(u.desde)}, ${u.candidatos} de proveedores, ${u.nuevos} ${u.nuevos === 1 ? 'nuevo' : 'nuevos'}` +
              (u.no_leidos ? `, ${u.no_leidos} sin entender` : '') + (u.fallos ? `, ${u.fallos} con error` : '') +
              (u.otros ? `, ${u.otros} del proveedor que no ${u.otros === 1 ? 'es un repostaje' : 'son repostajes'} (no se guardan)` : '') +
              `. ${sola}.` });
        }
      }
      pintarPetroprix(extra && extra.importacion);
      const nl = (extra && extra.noLeidos) || [];
      if (nl.length) {
        notas.push({ tono: 'mal', icono: 'fa-envelope-circle-xmark',
          html: `${nl.length === 1 ? 'Un correo no se pudo leer y no cuenta' : `${nl.length} correos no se pudieron leer y no cuentan`}: ` +
            // El enlace, con el color del texto: en rojo sobre el rojo de la nota
            // se quedaba en 4,3:1 en el tema claro.
            nl.map(x => `<a href="#${esc(x.id)}" class="underline font-medium text-telecab-text hover:no-underline" title="${esc(x.motivo || '')}">${esc(x.cuando)} · ${esc(PROVEEDORES[x.proveedor] || x.proveedor)}${x.matricula ? ' · ' + esc(x.matricula) : ''}</a>`).join(', ') +
            '. En su ficha está el porqué y el correo tal cual llegó.' });
      }
      return notas;
    },

    filtros: [
      // Las cargas raras (db/316): las de Madrid que no cuadran.
      { id: 'rara', etiqueta: 'Cargas raras', textoTodos: 'Raras y normales',
        pasa: (f, v) => (v === 'raras' ? esRara(f) : v === 'sin_revisar' ? esRara(f) && !f.revision_resultado
          : v === 'revisadas' ? esRara(f) && !!f.revision_resultado : v === 'urgentes' ? !!f.rara_urgente : false),
        opciones: filas => [
          { valor: 'sin_revisar', texto: 'Raras sin revisar', cuenta: filas.filter(f => esRara(f) && !f.revision_resultado).length },
          { valor: 'urgentes', texto: 'Urgentes (de baja)', cuenta: filas.filter(f => f.rara_urgente).length },
          { valor: 'revisadas', texto: 'Raras revisadas', cuenta: filas.filter(f => esRara(f) && f.revision_resultado).length },
          { valor: 'raras', texto: 'Todas las raras', cuenta: filas.filter(esRara).length },
        ].filter(o => o.cuenta) },
      { id: 'sede', etiqueta: 'Sede', textoTodos: 'Todas las sedes',
        pasa: (f, v) => (v === 'sin' ? !f.sede : f.sede === v),
        opciones: filas => [
          ...Object.keys(SEDES).map(s => ({ valor: s, texto: SEDES[s], cuenta: filas.filter(f => f.sede === s).length })),
          ...(filas.some(f => !f.sede) ? [{ valor: 'sin', texto: 'Sin sede', cuenta: filas.filter(f => !f.sede).length }] : []),
        ] },
      // Por el color de la auditoría.
      { id: 'color', etiqueta: 'Color de la auditoría', textoTodos: 'Todos los colores',
        pasa: (f, v) => (v === 'sin' ? !f.color : f.color === v),
        opciones: filas => [
          ...['rojo', 'amarillo', 'verde'].map(c => ({ valor: c, texto: COLORES[c].texto, cuenta: filas.filter(f => f.color === c).length })),
          { valor: 'sin', texto: 'Sin color', cuenta: filas.filter(f => !f.color).length },
        ].filter(o => o.cuenta) },
      { id: 'bolt', etiqueta: 'BOLT', textoTodos: 'BOLT: todos',
        pasa: (f, v) => boltClave(f) === v,
        opciones: filas => BOLT_FILTRO.filter(([k]) => filas.some(f => boltClave(f) === k))
          .map(([k, t]) => ({ valor: k, texto: t, cuenta: filas.filter(f => boltClave(f) === k).length })) },
      // BOLT y el bot de WhatsApp (db/215): si dicen la misma persona, otra, o solo uno.
      { id: 'quien', etiqueta: 'BOLT y bot', textoTodos: 'BOLT y bot: todos',
        pasa: (f, v) => (v === 'distinto' ? ['distinto', 'sin_comparar'].includes(f.quien_caso) : f.quien_caso === v),
        // «El bot, ya cerrado» va aparte de «distintos»: un turno del bot ya
        // cerrado a esa hora no contradice a BOLT (combustible.casar.boltYBot).
        opciones: filas => QUIEN_FILTRO.map(k => ({ valor: k, texto: QUIEN_OPCION[k],
          cuenta: filas.filter(f => (k === 'distinto' ? ['distinto', 'sin_comparar'].includes(f.quien_caso) : f.quien_caso === k)).length })).filter(o => o.cuenta) },
      { id: 'proveedor', etiqueta: 'Proveedor', campo: 'proveedor', textoTodos: 'Todos los proveedores',
        opciones: filas => [...new Set(filas.map(f => f.proveedor))].map(p => ({ valor: p, texto: PROVEEDORES[p] || p })) },
    ],

    columnas: [
      { titulo: 'Fecha y hora', campo: 'cuando', clase: 'whitespace-nowrap tabular-nums',
        ayuda: 'La hora del repostaje que dice el correo, o la del Excel de Petroprix (la del final del repostaje, con segundos), en hora de Madrid.',
        // Un correo que se leyó pero con algo raro (sin la firma del proveedor,
        // las cuentas que no cuadran) lleva su aviso aquí; el detalle, en la ficha.
        pinta: (v, f) => esc(v) + (f.avisos && f.avisos.length
          ? ` <i class="fa-solid fa-triangle-exclamation text-telecab-warn text-xs" title="${esc(f.avisos.join('\n'))}"></i>` : '') + marcaRara(f) },
      { titulo: 'Matrícula', campo: 'matricula', clase: 'font-mono font-semibold whitespace-nowrap',
        ayuda: 'El coche del repostaje. En ámbar si no está dado de alta en Vehículos, o si está dado de baja.',
        pinta: (v, f) => (v
          ? (f.vehiculo_id && !f.vehiculo_de_baja ? esc(v)
            : `<span class="text-telecab-warn" title="${f.vehiculo_id ? 'Este coche está dado de baja en Vehículos' : 'Esta matrícula no está dada de alta en Vehículos'}">${esc(v)}</span>`)
          : NADA) },
      { titulo: 'Sede', valor: f => SEDES[f.sede] || '', clase: 'whitespace-nowrap',
        ayuda: 'La del coche en Vehículos o, si no está dado de alta, la de la empresa de BOLT que lo tiene; si nadie conoce el coche, la de la cuenta de BOLT de la persona de la tarjeta.',
        pinta: v => (v ? esc(v) : NADA) },
      { titulo: 'Estación', campo: 'estacion', clase: 'min-w-[8rem]',
        ayuda: 'Como la llama el correo, o el nombre de la celda del Excel de Petroprix (la dirección, al pasar el cursor). Si no casa con ninguna gasolinera de la lista, en ámbar: se puede poner a mano en su ficha.',
        valor: f => (deExcel(f) ? primeraLinea(f.estacion) : f.estacion),
        pinta: (v, f) => (!v ? NADA : f.gasolinera_id
          ? `<span title="${esc((deExcel(f) ? enUnaLinea(f.estacion) + '\n' : '') + 'En la lista: ' + f.gasolinera_nombre)}">${esc(v)}</span>`
          : `<span class="text-telecab-warn" title="${esc(f.gasolinera_como === 'ambiguo' ? 'Vale para varias gasolineras de la lista: no se casa con ninguna' : f.gasolinera_como ? 'No casa con ninguna gasolinera de la lista' : 'Aún sin casar con la lista')}">${esc(v)}</span>`) },
      { titulo: 'Conductor', valor: f => f.conductor_texto || f.quien_nombre || '', clase: 'min-w-[10rem]',
        ayuda: 'El de la tarjeta (Ballenoil), tal cual lo dice el correo; en Petroprix, que no lo dice, el que dicen BOLT y el bot de WhatsApp. Debajo, lo que dicen BOLT (quién llevaba el coche conectado, o el último) y el bot (quién había abierto turno con esa matrícula) cuando añade algo: en ámbar si no coinciden, o si el bot tiene a alguien y BOLT a nadie.',
        pinta: (v, f) => pintaQuien(f) },
      { titulo: 'Litros', campo: 'litros', clase: 'whitespace-nowrap tabular-nums text-right', claseCabecera: 'text-right',
        // Con los decimales de donde vienen: tres el correo, dos el Excel.
        pinta: (v, f) => (v == null ? NADA : esc(lit(v, deExcel(f) ? 2 : 3))) },
      { titulo: 'Importe', campo: 'importe', clase: 'whitespace-nowrap tabular-nums text-right', claseCabecera: 'text-right',
        pinta: v => (v == null ? NADA : esc(eur(v))) },
      // El €/litro va al Excel y a la ficha, no a la tabla: con las columnas del
      // GPS y la boya, a 1280 px la tabla se salía 82 px de su caja. La media
      // está en las cifras de arriba.
      { titulo: '€/litro', campo: 'precio_litro', soloExcel: true },
      { titulo: 'GPS', valor: f => f.gps_distancia_m, clase: 'min-w-[5.5rem]',
        ayuda: 'A cuántos metros de la gasolinera del correo (o del Excel) estaba el coche según Mapon (parado en ella, o su posición a esa hora). Verde a menos de 700 m, amarillo a menos de 1.600 m, rojo desde ahí. Pasa el cursor para el detalle.',
        pinta: (v, f) => pintaGps(f) },
      { titulo: 'Boya', valor: f => f.boya_error_pct, clase: 'min-w-[6.5rem]',
        ayuda: 'Lo que FALTA para lo pagado según el aforador del depósito (Mapon), en %, y debajo los litros que faltan o los que subió de más (que no cuentan). Verde si falta menos del 35 %, amarillo menos del 65 %, rojo desde ahí.',
        pinta: (v, f) => pintaBoya(f) },
      { titulo: 'Proveedor', valor: f => PROVEEDORES[f.proveedor] || f.proveedor, soloExcel: true },
      { titulo: 'Llegó por', valor: f => (deExcel(f) ? 'Excel' : 'Correo'), soloExcel: true },
      { titulo: 'Método de pago', campo: 'metodo_pago', soloExcel: true },
      { titulo: 'Vehículo (Petroprix)', campo: 'vehiculo_tipo', soloExcel: true },
      { titulo: 'Gasolinera (lista)', valor: f => nombreGas(f.gasolinera_nombre), soloExcel: true },
      { titulo: 'Color', valor: f => (f.color ? COLORES[f.color].texto : ''), soloExcel: true },
      { titulo: 'GPS (m)', valor: f => f.gps_distancia_m, soloExcel: true },
      { titulo: 'Boya: litros', valor: f => f.boya_litros, soloExcel: true },
      { titulo: 'Boya: falta %', valor: f => f.boya_error_pct, soloExcel: true },
      { titulo: 'Boya: faltan L', valor: f => f.boya_faltan, soloExcel: true },
      { titulo: 'Boya: de más L', valor: f => f.boya_de_mas, soloExcel: true },
      { titulo: 'Conductor en BOLT', valor: f => f.bolt_nombre || '', soloExcel: true },
      { titulo: 'En el bot', valor: f => (conBot(f) ? f.bot_nombre || '' : ''), soloExcel: true },
      { titulo: 'BOLT y bot', valor: f => QUIEN[f.quien_caso] || '', soloExcel: true },
      { titulo: 'Carga rara', valor: f => rarasTexto(f), soloExcel: true },
      { titulo: 'Revisión', valor: f => (f.revision_resultado ? `${RESULTADO_RARA[f.revision_resultado]}: ${f.revision_nota || ''}` : ''), soloExcel: true },
      { titulo: 'KM', campo: 'km', soloExcel: true },
      { titulo: 'Carburante', campo: 'carburante', soloExcel: true },
    ],

    detalle: {
      origen: id => `/combustible/api/repostaje/${encodeURIComponent(id)}`,
      titulo: d => `${d.matricula || 'Sin matrícula'} · ${d.cuando}`,
      subtitulo: d => [primeraLinea(d.estacion), (PROVEEDORES[d.proveedor] || d.proveedor) + (deExcel(d) ? ' (Excel)' : ''),
        d.estado === 'leido' ? colorFrase(d) : d.estado === 'repetido' ? 'Repetido' : 'No se pudo leer'].filter(Boolean).join(' · '),
      acciones: [
        { texto: 'Auditar ahora', id: 'auditar-ahora', icono: 'fa-satellite-dish', visible: d => PUEDE && d.estado === 'leido',
          onClick: (d, lst) => auditarAhora(d, lst, document.querySelector('[data-accion="auditar-ahora"]')) },
        { texto: 'Revisar', id: 'revisar-rara', icono: 'fa-clipboard-check', visible: d => PUEDE_REVISAR && esRara(d),
          onClick: (d, lst) => revisarRara(d, lst) },
      ],
      bloques: [
        {
          titulo: 'Carga rara', icono: 'fa-flag',
          visible: d => esRara(d),
          pinta: (d, hueco) => {
            const det = d.rara_detalle || {};
            const u = det.umbrales || {};
            const porQue = {
              de_baja: 'La persona de la tarjeta no tenía contrato ese día. Es urgente.',
              gps_lejos: `El GPS pone el coche a ${metros(d.gps_distancia_m)} de la gasolinera (rara desde ${metros(u.gpsM || 1600)}).`,
              faltan_litros: `En el depósito falta el ${pct(d.boya_error_pct)} de lo pagado (rara desde el ${u.boyaPct || 65} %).`,
              fuera_turno: `A esa hora (±${u.margenH == null ? 2 : u.margenH} h) nadie tenía planificado este coche, ni la persona tenía turno, y nadie trabajaba con él en BOLT ni lo tenía en el bot.`,
            };
            hueco.className = 'p-5 space-y-3';
            hueco.innerHTML = `
              <ul class="space-y-1.5">${(d.rara_motivos || []).map(m => `
                <li class="text-sm"><span class="tc-pastilla ${m === 'de_baja' ? 'tc-pastilla--rojo' : 'tc-pastilla--aviso'}">${esc(MOTIVO_RARA[m] || m)}</span>
                  <span class="text-telecab-text/80 ml-1">${esc(porQue[m] || '')}</span></li>`).join('')}</ul>
              ${d.revision_resultado
                ? `<p class="text-sm"><b>Revisada: ${esc(RESULTADO_RARA[d.revision_resultado])}</b>${d.revision_por ? ` · ${esc(d.revision_por)}` : ''}${d.revision_local ? `, ${esc(d.revision_local)}` : ''}</p>
                   <p class="text-sm text-telecab-text/80 whitespace-pre-line">${esc(d.revision_nota || '')}</p>`
                : `<p class="text-xs text-telecab-muted">Sin revisar.${PUEDE_REVISAR ? ' Pulsa «Revisar» arriba para decir qué fue.' : ''}</p>`}`;
          },
        },
        {
          titulo: 'Auditoría con Mapon', icono: 'fa-satellite-dish',
          visible: d => d.estado === 'leido',
          pinta: (d, hueco) => {
            if (d.umbrales) UMBRALES = d.umbrales;
            // El nombre del color, con el color del texto: en rojo sobre la
            // tarjeta teñida de rojo se quedaba en 4,4:1 en oscuro. El color ya
            // lo llevan el icono y el borde.
            const tarjeta = (titulo, color, cifra, texto) => `
              <div class="rounded-xl border ${color ? `border-telecab-${COLORES[color].tono}/40 ${FONDO[color]}` : 'border-telecab-border'} p-4 min-w-0">
                <p class="text-xs text-telecab-muted uppercase tracking-wide mb-1">${esc(titulo)}</p>
                <p class="flex items-center gap-2 text-lg font-semibold">${punto(color, true)}<span class="tabular-nums">${cifra}</span>
                  ${color ? `<span class="text-xs font-semibold text-telecab-text">${COLORES[color].texto}</span>` : ''}</p>
                <p class="text-sm text-telecab-text/75 mt-1 break-words">${texto}</p>
              </div>`;
            const gps = d.gps_distancia_m != null
              ? tarjeta('GPS', d.gps_color, esc(metros(d.gps_distancia_m)),
                  `de ${esc(nombreGas(d.gasolinera_nombre))}${PRECISION[d.gasolinera_precision] ? ` <span class="text-xs">(${esc(PRECISION[d.gasolinera_precision])})</span>` : ''}. ${esc(reglaGps())}`)
              : tarjeta('GPS', null, '<span class="text-telecab-muted text-base">Sin dato</span>', esc(sinAuditar(d) ? espera(d) : d.gps_motivo || 'Sin dato'));
            // LA BOYA SOLO CUENTA LO QUE FALTA: «faltan X L (Y %)» o «subió X L
            // más de lo pagado», sin penalizar (23/10/2026).
            const boya = d.boya_error_pct != null
              // El % que se ve siempre, y el texto elegido por él (no por los
              // litros redondeados): «0,1 %» con «no falta nada» al lado no se
              // entendería (revisión del 23/10/2026).
              ? tarjeta('Boya', d.boya_color, `${esc(pct(d.boya_error_pct))} ` + (d.boya_error_pct > 0
                  ? `<span class="text-sm font-normal text-telecab-muted">faltan ${esc(litD(d.boya_faltan))}</span>`
                  : '<span class="text-sm font-normal text-telecab-muted">no falta nada</span>'),
                  // boyaFrase dice «el depósito bajó 1 L» de uno que baja, no «subió −1 L».
                  esc(boyaFrase(d)) +
                  `${d.boya_corregida ? ' Con el techo del aforador corregido.' : ''}` +
                  (d.boya_minimo ? ' El aforador topó en su techo y aún no se ha podido corregir: lo que subió es como poco eso, y ya llega a lo pagado.' : '') +
                  ` ${esc(reglaBoya())}`)
              : tarjeta('Boya', null, d.boya_tipo === 'porcentaje' && d.boya_salto != null
                  ? `+${esc(num(d.boya_salto, 0))} % <span class="text-sm font-normal text-telecab-muted">del depósito</span>`
                  : '<span class="text-telecab-muted text-base">Sin dato</span>',
                esc(sinAuditar(d) ? espera(d) : d.boya_motivo || 'Sin dato'));
            const det = d.auditoria_detalle || {};
            // Lo que pasó en el último intento y no se ve en las cifras: Mapon
            // no contestó a algo (se quedó lo de antes), o la auditoría falló.
            const avisos = [];
            const fallos = det.fallos || {};
            const sinContestar = [fallos.unidad ? 'al buscar el coche' : null, fallos.gps ? 'a dónde estaba' : null, fallos.boya ? 'al aforador' : null].filter(Boolean);
            if (sinContestar.length) avisos.push(`En el último intento Mapon no contestó ${sinContestar.join(' ni ')}: se queda lo de la vez anterior, si lo había, y se vuelve a mirar.`);
            // Cada aviso va ya escrito en HTML: lo que viene de fuera, escapado.
            if (det.error) avisos.push(`El último intento falló: ${esc(det.error)}. Se vuelve a mirar.`);
            // El día del cambio de hora de octubre, de 02:00 a 02:59 cada hora pasa dos veces.
            if (det.horaRepetida) {
              const enExcel = (d.excel_crudo || {}).horaRepetida;
              avisos.push(`El ${esc((d.repostaje_local || '').slice(0, 10))} a las ${esc((d.repostaje_local || '').slice(11))} pasó dos veces (cambio de hora). ` +
                (det.horaRepetida.excel
                  ? (enExcel === 'sin_saber'
                    ? pasadasProbadas(det.horaRepetida)
                    : `Por el orden del Excel es la ${det.horaRepetida.pasada} (${det.horaRepetida.pasada === 'primera' ? 'aún en horario de verano' : 'ya en horario de invierno'}).`)
                  : det.horaRepetida.pasada === 'primera'
                    ? 'El correo llegó antes de la segunda, así que se ha auditado la primera (aún en horario de verano).'
                    : 'Por cuándo llegó el correo, se ha auditado la segunda (ya en horario de invierno).'));
            }
            // Otro repostaje del mismo coche entre las dos lecturas de la boya: contra la suma.
            const juntos = (det.boya && det.boya.juntos) || [];
            if (juntos.length) {
              avisos.push(`Entre las dos lecturas de la boya hay ${juntos.length === 1 ? 'otro repostaje' : `otros ${juntos.length}`} de este coche: ` +
                juntos.map(x => `<a class="underline" href="#${esc(x.id)}">${esc(x.hora)}, ${esc(lit(x.litros))}</a>`).join(', ') +
                `. El depósito sube una vez para todos: la boya se compara con los ${esc(lit(det.boya.pagados))} de todos.`);
            }
            hueco.className = 'p-5 space-y-3';
            hueco.innerHTML = `
              <p class="text-sm">${d.color ? etiqueta(colorFrase(d), COLORES[d.color].tono) : `<span class="text-telecab-muted">${esc(colorFrase(d))}</span>`}
                <span class="text-xs text-telecab-muted ml-1">La fila se pinta con el peor de los dos.</span></p>
              <div class="grid grid-cols-1 md:grid-cols-2 gap-3">${gps}${boya}</div>
              ${avisos.map(t => `<p class="text-xs text-telecab-warn"><i class="fa-solid fa-circle-info mr-1" aria-hidden="true"></i>${t}</p>`).join('')}
              <p class="text-xs text-telecab-muted">${esc(d.auditoria_estado === 'pendiente'
                ? 'Pendiente: ' + espera(d).charAt(0).toLowerCase() + espera(d).slice(1)
                : ESTADO_AUDITORIA[d.auditoria_estado] || d.auditoria_estado || '')}` +
              `${d.auditoria_local ? ` · última vez ${esc(d.auditoria_local)} (${d.auditoria_intentos} ${d.auditoria_intentos === 1 ? 'intento' : 'intentos'})` : ''}` +
              `${det.unidad ? ` · equipo de Mapon ${esc(det.unidad.unitId)}` : ''}</p>`;
          },
        },
        {
          titulo: 'Dónde estaba el coche', icono: 'fa-location-dot',
          visible: d => d.estado === 'leido',
          acciones: [
            { texto: 'Corregir la gasolinera', icono: 'fa-pen', visible: d => PUEDE && !!d.estacion, onClick: (d, lst) => corregirGasolinera(d, lst) },
            { texto: 'Quitar lo puesto a mano', icono: 'fa-rotate-left', visible: d => PUEDE && d.gasolinera_como === 'alias', onClick: (d, lst) => quitarGasolinera(d, lst) },
          ],
          campos: [
            { etiqueta: d => (deExcel(d) ? 'La gasolinera del Excel' : 'La estación del correo'), valor: d => enUnaLinea(d.estacion) },
            { etiqueta: 'Gasolinera de la lista', html: true, ancho: 'sm:col-span-2',
              valor: d => (d.gasolinera_id
                ? `${esc(nombreGas(d.gasolinera_nombre))} <span class="text-telecab-muted text-xs">· ${esc({ exacto: 'mismo nombre', parecido: 'nombre parecido', alias: 'puesta a mano', texto: 'por el texto exacto del Excel', direccion: 'por su dirección' }[d.gasolinera_como] || '')}</span>` +
                  (d.gasolinera_direccion ? `<span class="block text-xs text-telecab-muted">${esc(d.gasolinera_direccion)}</span>` : '') +
                  (d.gasolinera_observaciones ? `<span class="block text-xs text-telecab-warn">${esc(d.gasolinera_observaciones)}</span>` : '')
                : d.gasolinera_como === 'ambiguo'
                  // Una sola candidata: el nombre se parece pero no es el mismo (el Excel: «Getafe 2» frente a «Getafe»).
                  ? ((d.gasolinera_candidatas_nombres || []).length === 1
                    ? `<span class="text-telecab-warn">Se parece a ${esc(nombreGas(d.gasolinera_candidatas_nombres[0]))}, pero no es el mismo nombre</span>.`
                    : `<span class="text-telecab-warn">Vale para varias: ${esc((d.gasolinera_candidatas_nombres || []).map(nombreGas).join(', '))}</span>.`) +
                    ' <span class="text-telecab-muted text-xs">No se casa con ninguna hasta que se elija a mano.</span>'
                  : `<span class="text-telecab-warn">No casa con ninguna de la lista.</span> <span class="text-telecab-muted text-xs">Se puede poner a mano y valdrá para los siguientes.</span>`) },
            { etiqueta: 'Dónde estaba', html: true, ancho: 'sm:col-span-2',
              valor: d => (d.gps_lat == null ? `<span class="text-telecab-muted">${esc(sinAuditar(d) ? espera(d) : d.gps_motivo || 'No se sabe')}</span>`
                : dondeEstaba(d) + ` · ${enlace(mapa(d.gps_lat, d.gps_lng), 'ver en el mapa')}`) },
            { etiqueta: 'Distancia a la gasolinera', html: true,
              valor: d => (d.gps_distancia_m != null
                ? `<span class="inline-flex items-center gap-1.5">${punto(d.gps_color, true)}<b class="tabular-nums">${esc(metros(d.gps_distancia_m))}</b> ${d.gps_color ? esc(COLORES[d.gps_color].texto) : ''}</span>` +
                  (d.gasolinera_lat != null && d.gps_lat != null
                    ? ` · ${enlace(`https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(d.gps_lat + ',' + d.gps_lng)}&destination=${encodeURIComponent(d.gasolinera_lat + ',' + d.gasolinera_lng)}&travelmode=walking`, 'el coche y la gasolinera')}` : '')
                : `<span class="text-telecab-muted">${esc(d.gps_lat != null ? d.gps_motivo || 'Sin dato' : 'Sin dato')}</span>`) },
            { etiqueta: 'La más cercana de la lista', html: true, ancho: 'sm:col-span-2',
              visible: d => !!d.gps_cercana_nombre,
              valor: d => `${esc(nombreGas(d.gps_cercana_nombre))}, a ${esc(metros(d.gps_cercana_m))}` +
                (d.gps_cercana_lat != null ? ` · ${enlace(mapa(d.gps_cercana_lat, d.gps_cercana_lng), 'ver en el mapa')}` : '') +
                (d.gasolinera_id && d.gps_cercana_nombre === d.gasolinera_nombre ? ` <span class="text-telecab-muted text-xs">(la del ${deExcel(d) ? 'Excel' : 'correo'})</span>` : '') },
          ],
        },
        {
          titulo: 'El aforador del depósito', icono: 'fa-gauge-simple-high',
          visible: d => d.estado === 'leido',
          pinta: (d, hueco) => {
            const filas = [];
            const fila = (et, v, ancho) => filas.push(`<div class="${ancho || ''}"><p class="text-xs text-telecab-muted uppercase tracking-wide mb-1">${esc(et)}</p><p class="text-sm">${v}</p></div>`);
            const b = (d.auditoria_detalle && d.auditoria_detalle.boya) || {};
            const unidad = d.boya_tipo === 'porcentaje' ? '%' : 'L';
            fila('Qué da el coche', esc({ litros: 'El aforador en litros enteros', porcentaje: 'El nivel en % del depósito (Ford)', sin: 'Nada: no se lee el aforador por el CAN' }[d.boya_tipo] || (sinAuditar(d) ? 'Por auditar' : '—')));
            // LA VENTANA FIJA (23/10/2026): el nivel 15 minutos antes y 30 después
            // de la hora del Excel o del correo, cada uno con su hora. Si la
            // lectura que vale es de bastante antes o después (el aforador no lee
            // con el coche apagado, y el de los Ioniq solo cuando cambia), se dice.
            const laHora = `la hora ${deExcel(d) ? 'del Excel' : 'del correo'}`;
            // Si la lectura es de horas antes o después, con su día si no es el
            // mismo (se busca en toda la serie: 72 h antes y 48 h después).
            const nivel = (v, ins, t, cual, arranque) => {
              const lejos = ins != null && t != null && Math.abs(t - ins) > 10 * 60e3;
              return `<b class="tabular-nums">${esc(num(v, 0))} ${unidad}</b>` +
                (ins != null ? ` <span class="text-xs text-telecab-muted">a las ${esc(horaMadrid(ins))}, ${cual} de ${esc(laHora)}</span>` : '') +
                (arranque ? `<span class="block text-xs text-telecab-muted">El coche arrancó a las ${esc(horaMadrid(arranque))} y la aguja aún subía: se mira pasados 5 minutos, a las ${esc(horaMadrid(t))}.</span>`
                  : lejos ? `<span class="block text-xs text-telecab-muted">${t < ins ? 'La última lectura antes' : 'La primera lectura después'} es ${esc(cuandoLejos(t, ins))}: ` +
                  'el aforador no lee con el coche apagado (y el de algunos coches, solo cuando cambia el nivel); lo que gastó entre medias se suma abajo.</span>' : '');
            };
            if (d.boya_antes != null) {
              const ins = b.instantes ? { a: Date.parse(b.instantes.antes), d: Date.parse(b.instantes.despues) } : null;
              if (ins) {
                fila('Antes', nivel(d.boya_antes, ins.a, b.tAntes ? Date.parse(b.tAntes) : null, '15 minutos antes'));
                fila('Después', nivel(d.boya_despues, ins.d, b.tDespues ? Date.parse(b.tDespues) : null, '30 minutos después', b.arranque ? Date.parse(b.arranque) : null));
              } else {
                // Una boya de antes de db/216, mientras no se vuelve a medir.
                fila('Antes → después', `<b class="tabular-nums">${esc(num(d.boya_antes, 0))} → ${esc(num(d.boya_despues, 0))} ${unidad}</b>` +
                  ' <span class="text-xs text-telecab-muted">(con la regla de antes del 23/10/2026: se vuelve a medir con la de 15 minutos antes y 30 después)</span>');
              }
              fila('Subió', `<b class="tabular-nums">${esc((d.boya_salto >= 0 ? '+' : '') + num(d.boya_salto, 0))} ${unidad}</b>`);
              // Lo que gastó andando entre las dos lecturas (los km de Mapon a 4,77 L/100 km).
              if (b.andando) {
                fila('Gastó entre medias', `<span class="tabular-nums">+${esc(litB(b.andando.litros))}</span> <span class="text-xs text-telecab-muted">(${esc(num(b.andando.km, 0))} km a 4,77 L/100 km)</span>`);
              } else if (ins && b.regla === 'ventana') {
                fila('Gastó entre medias', '<span class="text-telecab-muted">no se suma: Mapon no da los km de este coche a esas horas</span>');
              }
            }
            if (d.boya_techo != null) {
              const c = b.correccion;
              // LLENO A RAS (revisión del 23/10/2026): si lo que había más lo
              // pagado pasa del techo, cerca del techo el aforador no es fiel y
              // la corrección puede quedarse corta (el 9533MMX del 01/10: 36 L y
              // 7,59 pagados, y a las 05:02 marcaba 38 cuando por lo gastado
              // tendría que ir por 41). Solo se dice, y solo en amarillo o rojo
              // (en verde no cambia nada): no cambia el color, porque pagar más de
              // lo que cabe es justo lo que hay que ver.
              const pagado = d.boya_pagados != null ? d.boya_pagados : d.litros;
              const aRas = d.boya_corregida && c && (d.boya_color === 'amarillo' || d.boya_color === 'rojo') && d.boya_antes != null && pagado != null
                && Number(d.boya_antes) + Number(pagado) >= Number(d.boya_techo);
              fila('Techo del aforador', `${esc(num(d.boya_techo, 0))} L` + (d.boya_corregida && c
                ? ` · <span class="text-xs">topó: volvió a bajar a ${esc(num(c.v2, 0))} L a las ${esc(horaMadrid(Date.parse(c.t2)))}, habiendo gastado ${esc(num(c.gastado, 1))} L desde la lectura de después (${esc(c.como)}), así que se repostaron ≈ ${esc(litB(d.boya_litros))}</span>` +
                  (aRas ? `<span class="block text-xs text-telecab-muted">Lo que había (${esc(litB(d.boya_antes))}) más lo pagado (${esc(lit(pagado, 2))}) pasa del techo: el depósito quedó lleno a ras o se pagó más de lo que cabía. Cerca del techo el aforador no es fiel y la corrección puede quedarse corta: mirar el dibujo.</span>` : '')
                : d.boya_minimo ? ' · <span class="text-xs text-telecab-warn">topó y aún no se ha podido corregir</span>' : ''), 'sm:col-span-2');
            }
            if (b.capacidad) fila('Depósito (Mapon)', `${esc(num(b.capacidad, 0))} L`);
            if (d.boya_litros != null) {
              // Sin corregir el techo, lo que subió es un mínimo.
              fila('Litros según la boya', `<b class="tabular-nums">${d.boya_minimo ? 'al menos ' : ''}${esc(litB(d.boya_litros))}</b>`);
              fila(deExcel(d) ? 'Litros pagados (Excel)' : 'Litros pagados (correo)', `<span class="tabular-nums">${esc(lit(d.litros, deExcel(d) ? 2 : 3))}</span>` +
                (d.boya_pagados != null ? ` <span class="text-xs text-telecab-muted">· con el otro de entre las dos lecturas, ${esc(lit(d.boya_pagados))}</span>` : ''));
              // Solo cuenta lo que falta: lo que sube de más se dice, sin penalizar.
              fila('Lo que falta', d.boya_error_pct != null
                ? `<span class="inline-flex items-center gap-1.5">${punto(d.boya_color, true)}<b class="tabular-nums">${esc(pct(d.boya_error_pct))}</b> ` +
                  `${d.boya_color ? esc(COLORES[d.boya_color].texto) : ''}</span>` +
                  `<span class="block text-xs text-telecab-muted">${esc(d.boya_faltan > 0 ? `faltan ${litD(d.boya_faltan)}` : d.boya_de_mas > 0 ? `subió ${ge(d)}${litD(d.boya_de_mas)} más de lo pagado (no cuenta)` : 'subió lo pagado')}</span>`
                : NADA);
            }
            if (d.boya_motivo) fila(d.boya_error_pct != null ? 'Ojo' : 'Por qué no hay dato', `<span class="${d.boya_error_pct != null ? 'text-telecab-warn' : 'text-telecab-muted'}">${esc(d.boya_motivo)}</span>`, 'sm:col-span-2 lg:col-span-3');
            if (!d.boya_tipo && !d.boya_motivo) fila('Por qué no hay dato', `<span class="text-telecab-muted">${esc(espera(d))}</span>`, 'sm:col-span-2 lg:col-span-3');
            hueco.className = 'p-5';
            hueco.innerHTML = `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-4">${filas.join('')}</div>` +
              (dibujoAforador(d) ? `<div class="mt-4">${dibujoAforador(d)}</div>` : '');
          },
        },
        {
          titulo: 'El repostaje', icono: 'fa-gas-pump',
          visible: d => d.estado !== 'no_leido',
          campos: [
            { etiqueta: 'Fecha del repostaje', valor: d => d.repostaje_local },
            { etiqueta: 'Fecha del cargo', valor: d => d.cargo_local, visible: d => !deExcel(d) },
            { etiqueta: 'Estación', valor: d => enUnaLinea(d.estacion), ancho: 'sm:col-span-2' },
            { etiqueta: 'Carburante', valor: d => d.carburante },
            { etiqueta: 'Litros', valor: d => lit(d.litros, deExcel(d) ? 2 : 3) },
            { etiqueta: 'Importe del repostaje', valor: d => eur(d.importe) },
            { etiqueta: 'Precio por litro', valor: d => pl(d.precio_litro) },
            // Lo que trae el Excel de Petroprix y el correo no.
            { etiqueta: 'Método de pago', valor: d => d.metodo_pago, visible: deExcel },
            { etiqueta: 'Vehículo (Petroprix)', valor: d => d.vehiculo_tipo, visible: deExcel },
            { etiqueta: 'Recarga en la tarjeta', valor: d => eur(d.importe_recarga), visible: d => !deExcel(d) },
            { etiqueta: 'Devuelto al saldo', valor: d => eur(d.devuelto), visible: d => !deExcel(d) },
            { etiqueta: 'Ahorro que dice el proveedor', valor: d => eur(d.ahorro), visible: d => !deExcel(d) },
            { etiqueta: 'KM tecleados', valor: d => (d.km == null ? '' : num(d.km, 0) + ' km'), visible: d => !deExcel(d) },
            { etiqueta: 'Avisos', html: true, visible: d => deExcel(d) && !!(d.avisos && d.avisos.length), ancho: 'sm:col-span-2 lg:col-span-3',
              valor: d => `<ul class="list-disc pl-5 space-y-0.5 text-telecab-warn">${d.avisos.map(a => `<li>${esc(a)}</li>`).join('')}</ul>` },
          ],
        },
        {
          titulo: 'El coche', icono: 'fa-car-side',
          campos: [
            { etiqueta: 'Matrícula', html: true,
              valor: d => (d.vehiculo_id
                ? `<a class="font-mono font-semibold text-telecab-gold hover:underline" href="/vehiculos#${esc(d.vehiculo_id)}">${esc(d.matricula)}</a>` +
                  (d.vehiculo_de_baja ? ' <span class="text-telecab-warn text-xs">dado de baja en Vehículos</span>' : '')
                : (d.matricula ? `<span class="font-mono">${esc(d.matricula)}</span> <span class="text-telecab-warn text-xs">no está dada de alta en Vehículos</span>` : '')) },
            { etiqueta: 'Modelo', valor: d => d.vehiculo_modelo },
            { etiqueta: 'Sede', valor: d => (SEDES[d.sede]
              ? SEDES[d.sede] + (!d.vehiculo_id ? ' (el coche no está en Vehículos: la dice BOLT, del coche o de la tarjeta)' : '')
              : (d.matricula ? 'No se sabe: ni Vehículos ni BOLT conocen el coche ni a la persona de la tarjeta' : '')) },
          ],
        },
        {
          titulo: 'Quién', icono: 'fa-user',
          visible: d => d.estado !== 'no_leido',
          campos: [
            // Petroprix no dice quién repostó: lo dicen BOLT y el bot.
            { etiqueta: 'Quién repostó', valor: () => 'Petroprix no lo dice: lo dicen BOLT y el bot de WhatsApp', visible: deExcel, ancho: 'sm:col-span-2 lg:col-span-3' },
            { etiqueta: 'La tarjeta dice', valor: d => d.conductor_texto, visible: d => !deExcel(d) },
            { etiqueta: 'Tarjeta', visible: d => !deExcel(d), valor: d => (d.tarjeta_provisional ? 'Provisional: no es de una persona'
              : d.conductor_como == null ? (d.conductor_texto ? 'No es de una persona' : '') : 'De una persona') },
            { etiqueta: 'Nota de la tarjeta', valor: d => d.tarjeta_nota, visible: d => !!d.tarjeta_nota },
            { etiqueta: 'Ficha en el ERP', html: true, visible: d => d.conductor_como != null,
              valor: d => (d.conductor_id
                ? `<a class="text-telecab-gold hover:underline" href="/plantilla#${esc(d.conductor_id)}">${esc(d.conductor_ficha || 'Ver ficha')}</a> <span class="text-telecab-muted text-xs">· ${esc(COMO[d.conductor_como] || '')}</span>`
                : esc(d.conductor_cuenta_bolt ? 'Sin ficha (cuenta de BOLT, ' + (COMO[d.conductor_como] || '') + ')' : COMO[d.conductor_como] || '')) },
            { etiqueta: 'En BOLT a esa hora', valor: d => boltFrase(d), ancho: 'sm:col-span-2' },
            { etiqueta: '¿La tarjeta y BOLT son la misma persona?', html: true, visible: d => !deExcel(d),
              valor: d => (d.coincide === true ? '<span class="text-telecab-green font-semibold">Sí</span>'
                : d.coincide === false ? '<span class="text-telecab-warn font-semibold">No</span>'
                  : '<span class="text-telecab-muted">No se puede comparar</span>') },
            // El bot de WhatsApp (db/215): el turno abierto con esa matrícula.
            { etiqueta: 'En el bot de WhatsApp', html: true, ancho: 'sm:col-span-2',
              valor: d => esc(botFrase(d)) + (d.bot_conductor_id
                ? ` · <a class="text-telecab-gold hover:underline" href="/plantilla#${esc(d.bot_conductor_id)}">ficha</a>` : '') },
            { etiqueta: '¿BOLT y el bot dicen la misma persona?', html: true,
              valor: d => (!d.quien_caso ? `<span class="text-telecab-muted">${d.bolt_estado === 'pendiente' ? 'Aún no: BOLT no llega a esa hora'
                : !abreTurnoEnElBot(d) && d.bot_estado === 'nadie' ? 'No se compara: en Barcelona casi nadie abre turno en el bot' : 'No se puede decir todavía'}</span>`
                : `<span class="${['distinto', 'solo_bot'].includes(d.quien_caso) ? 'text-telecab-warn font-semibold' : d.quien_caso === 'mismo' ? 'text-telecab-green font-semibold' : ''}">` +
                  `${esc(QUIEN[d.quien_caso])}</span>`) },
            { etiqueta: 'Mirado en BOLT', valor: d => d.bolt_mirado_local },
          ],
        },
        {
          titulo: 'La lectura del correo', icono: 'fa-envelope',
          visible: d => !deExcel(d),
          campos: [
            // El estado solo se dice cuando no es un repostaje normal: un
            // correo que no se pudo leer, o el mismo repostaje otra vez.
            { etiqueta: 'Este correo', html: true, visible: d => d.estado !== 'leido',
              valor: d => (d.estado === 'no_leido' ? etiqueta('No se pudo leer', 'red')
                : etiqueta('Repetido: no cuenta', 'muted') + ' <span class="text-telecab-muted text-xs">el mismo repostaje ya llegó en otro correo</span>') },
            { etiqueta: 'Por qué no se pudo leer', valor: d => d.motivo, visible: d => d.estado === 'no_leido', ancho: 'sm:col-span-2', clase: 'text-telecab-red' },
            { etiqueta: 'Avisos', html: true, visible: d => !!(d.avisos && d.avisos.length), ancho: 'sm:col-span-2 lg:col-span-3',
              valor: d => `<ul class="list-disc pl-5 space-y-0.5 text-telecab-warn">${d.avisos.map(a => `<li>${esc(a)}</li>`).join('')}</ul>` },
            { etiqueta: 'Repetido de', html: true, visible: d => !!d.repetido_de,
              valor: d => `<a class="text-telecab-gold hover:underline" href="#${esc(d.repetido_de)}">el correo n.º ${esc(d.repetido_de)}</a>` },
            { etiqueta: 'Llegó también en', html: true, visible: d => !!(d.repetidos && d.repetidos.length), ancho: 'sm:col-span-2',
              valor: d => d.repetidos.map(o => `<a class="text-telecab-gold hover:underline" href="#${esc(o.id)}">${esc(o.cuando)}</a>` +
                (o.reenviado_por ? ` <span class="text-telecab-muted text-xs">reenviado por ${esc(o.reenviado_por)}</span>` : '')).join('<br>') },
            { etiqueta: 'Llegó', valor: d => d.recibido_local },
            { etiqueta: 'Proveedor', valor: d => PROVEEDORES[d.proveedor] || d.proveedor },
            { etiqueta: 'Remitente', valor: d => d.remitente },
            { etiqueta: 'Reenviado por', valor: d => d.reenviado_por, visible: d => !!d.reenviado_por },
            // La cabecera «De:» no prueba nada; la firma DKIM del proveedor, sí.
            { etiqueta: '¿Es de verdad del proveedor?', html: true, ancho: 'sm:col-span-2',
              valor: d => (d.remitente_verificado === true ? `<span class="text-telecab-green font-semibold">Sí</span> <span class="text-telecab-muted text-xs">· ${esc(d.firma_detalle || '')}</span>`
                : d.remitente_verificado === false ? `<span class="text-telecab-warn font-semibold">Sin verificar</span> <span class="text-telecab-muted text-xs">· ${esc(d.firma_detalle || '')}</span>`
                  : `<span class="text-telecab-muted">No se puede saber${d.firma_detalle ? ' · ' + esc(d.firma_detalle) : ''}</span>`) },
            { etiqueta: 'Buzón', valor: d => (d.buzon_carpeta && d.buzon_carpeta !== 'INBOX' ? `${d.buzon} · carpeta ${d.buzon_carpeta}` : d.buzon) },
            { etiqueta: 'Asunto', valor: d => d.asunto, ancho: 'sm:col-span-2 lg:col-span-3' },
            { etiqueta: 'Message-ID', valor: d => d.mensaje_id, ancho: 'sm:col-span-2 lg:col-span-3', clase: 'font-mono text-xs break-all' },
          ],
        },
        {
          titulo: 'El correo, tal cual se leyó', icono: 'fa-file-lines',
          visible: d => !deExcel(d),
          pinta: (d, hueco) => {
            hueco.innerHTML = d.cuerpo_texto
              ? `<pre class="whitespace-pre-wrap break-words text-xs leading-relaxed text-telecab-text/90 max-h-[28rem] overflow-auto font-mono">${esc(d.cuerpo_texto)}</pre>`
              : '<p class="text-sm text-telecab-muted">No se guardó el texto de este correo.</p>';
          },
        },
        // La fila del Excel de Petroprix (db/215): de qué importación viene y
        // sus celdas tal cual llegaron.
        {
          titulo: 'La fila del Excel', icono: 'fa-file-excel',
          visible: deExcel,
          pinta: (d, hueco) => {
            const celdas = (d.excel_crudo && d.excel_crudo.celdas) || {};
            const fila = (et, v, ancho) => `<div class="${ancho || ''}"><p class="text-xs text-telecab-muted uppercase tracking-wide mb-1">${esc(et)}</p><p class="text-sm break-words">${v}</p></div>`;
            hueco.className = 'p-5';
            hueco.innerHTML = `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-4">` +
              fila('Importado', esc(`${d.importacion_local || d.recibido_local || ''}${d.importacion_usuario ? ' por ' + d.importacion_usuario : ''}`)) +
              fila('Fichero', esc(d.importacion_fichero || '—') + (d.excel_fila ? ` <span class="text-xs text-telecab-muted">· fila ${esc(d.excel_fila)}</span>` : '')) +
              fila('Proveedor', 'Petroprix') + '</div>' +
              `<div class="mt-4 rounded-xl border border-telecab-border overflow-hidden"><table class="w-full text-sm"><tbody>` +
              // En el orden de la cabecera del Excel: la base (JSONB) no guarda el de las claves.
              ['Fecha', 'Matricula', 'Vehículo', 'Combustible', 'Litros', 'Precio', 'Método de pago', 'Gasolinera'].filter(k => k in celdas).map(k => [k, celdas[k]]).map(([k, v]) => `<tr class="border-t border-telecab-border/60 first:border-t-0">
                <th class="text-left font-normal text-xs text-telecab-muted uppercase tracking-wide px-3 py-1.5 w-40 align-top">${esc(k)}</th>
                <td class="px-3 py-1.5 font-mono text-xs whitespace-pre-wrap break-words">${esc(v)}</td></tr>`).join('') +
              '</tbody></table></div>';
          },
        },
      ],
    },
  });

  // ── Cambiar de fechas ─────────────────────────────────────────────────────
  // Un rango al revés se da la vuelta solo, en vez de enseñar una lista vacía.
  function fechasCambiadas() {
    const d = aIso(fDesde.value), h = aIso(fHasta.value);
    if (!d || !h) return;
    if (d > h) { fDesde.value = aDdmm(h); fHasta.value = aDdmm(d); }
    lista.recargar().catch(e => Dialogo.aviso({ titulo: 'No se pudo traer la lista', texto: e.message, tono: 'error' }));
  }
  fDesde.addEventListener('change', fechasCambiadas);
  fHasta.addEventListener('change', fechasCambiadas);
  document.getElementById('atajos').addEventListener('click', e => {
    const b = e.target.closest('button[data-dias]');
    if (!b) return;
    const h = hoy();
    fHasta.value = aDdmm(h);
    fDesde.value = aDdmm(b.dataset.dias === 'mes' ? h.slice(0, 8) + '01' : menos(h, Number(b.dataset.dias)));
    fechasCambiadas();
  });
})();
