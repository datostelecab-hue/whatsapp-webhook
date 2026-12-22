// modules/Control/vistas/controlHistorico.ejs — el JavaScript de esta pantalla, sacado de la vista tal cual
// (FRO-4, 04/11/2026). Lo que le deja el servidor llega por Casa.datos(), del bloque
// <script type="application/json" id="datos-servidor"> de la vista.

(function () {
  const DEL_SERVIDOR = Casa.datos();
  // UNA PANTALLA PARA LAS DOS SEDES (21/12/2026), como En directo: las URL
  // salen de su `base` y lo que allí no hay (J, Slack, km, trazos) no se pinta.
  // Madrid no manda nada: los valores por defecto son los de siempre.
  const BASE = DEL_SERVIDOR.base || '/control';
  const PUEDE = Object.assign({ j: true, slack: true, km: true, rechazos: true, trazos: true, franjas: true, sinConductor: true },
    DEL_SERVIDOR.puede || {});
  const $ = s => document.querySelector(s);
  const esc = Casa.esc;
  const num = n => String(Math.round(Number(n || 0) * 10) / 10).replace('.', ',');

  // Los km buenos son los del ODÓMETRO del coche (bus CAN). Unos pocos equipos no
  // lo leen y ahí solo hay la estimación del GPS, que corta curvas y pierde lo
  // que no ve: el número vale, pero no está medido con la misma vara y hay que
  // decirlo.
  const marcaGps = f => (f && (f.fuenteKm === 'gps' || f.fuenteKm === 'mixta')
    ? ' <span class="rounded px-1 py-[1px] text-[9px] font-bold bg-amber-500/15 text-amber-400" ' +
      'title="KM POR GPS: este coche no da odómetro, el dato es la estimación de Mapon">GPS</span>'
    : '');
  // La hora de un instante, para los trazos. Las llamadas ya vienen con la
  // suya hecha del servidor; esto es para lo que llega en crudo.
  const hora = t => t ? new Date(t).toLocaleTimeString('es-ES', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit' }) : '';

  let datos = null, vista = 'todo', filtro = '';

  // Caminar el calendario, no restar bloques de 24 h: el día del cambio de hora
  // tiene 23 o 25 y la resta se salta una jornada.
  function mueve(iso, n) {
    const [y, m, d] = iso.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1, d, 12) + n * 86400000);
    return t.getUTCFullYear() + '-' + String(t.getUTCMonth() + 1).padStart(2, '0') +
      '-' + String(t.getUTCDate()).padStart(2, '0');
  }

  const TONO_SALIDA = {
    no_salio: 'bg-red-500/15 text-red-300 border-red-500/30',
    salio: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25',
    conectado: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25',
    descanso: 'bg-amber-500/10 text-amber-300 border-amber-500/25',
    pendiente: 'bg-telecab-dark text-telecab-muted border-telecab-border',
  };
  const TONO_J = {
    aprobada: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25',
    pendiente: 'bg-sky-500/10 text-sky-300 border-sky-500/25',
    rechazada: 'bg-red-500/15 text-red-300 border-red-500/30',
  };
  const TURNO = { dia: 'Día', noche: 'Noche', todoturno: 'TodoTurno' };
  const J_ETQ = { aprobada: 'aprobada', pendiente: 'presunta', rechazada: 'rechazada' };

  const tarjeta = (etq, valor, tono, titulo) =>
    '<div class="rounded-xl border ' + (tono || 'border-telecab-border bg-telecab-card') +
    ' px-3 py-2.5"' + (titulo ? ' title="' + esc(titulo) + '"' : '') + '>' +
      '<div class="text-xl font-bold leading-none">' + esc(String(valor)) + '</div>' +
      '<div class="text-[11px] uppercase tracking-wide mt-1 opacity-75">' + esc(etq) + '</div>' +
    '</div>';

  function pintaResumen(r) {
    const sp = datos.sinPlan.length;
    $('#h-resumen').innerHTML =
      tarjeta('Con plaza', r.conductores) +
      tarjeta('No salieron', r.noSalieron,
        r.noSalieron ? 'border-red-500/30 bg-red-500/10 text-red-300' : null,
        'Nadie de su cuenta de BOLT rodó en la ventana de su turno') +
      // «NO SALDRÁ», con el desglose por motivo al pasar el ratón (db/170).
      tarjeta('No saldrá', r.noSaldra || 0, null,
        (r.noSaldraPorMotivo || []).filter(m => m.n).map(m => m.etiqueta + ': ' + m.n).join(' · ') ||
          'Nadie marcado como «No saldrá» con su motivo') +
      tarjeta('Con alertas', r.conAlerta,
        r.conAlerta ? 'border-amber-500/25 bg-amber-500/10 text-amber-300' : null) +
      tarjeta('Sin comentar', r.sinAtender,
        r.sinAtender ? 'border-red-500/30 bg-red-500/10 text-red-300'
                     : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300',
        'Alertas rojas para las que nadie apuntó qué dijo el conductor') +
      tarjeta('Llamadas', r.llamadas, null, r.llamados + ' conductores distintos') +
      (PUEDE.j ? tarjeta('Horas J', num(r.horasJAprobadas) + ' / ' + num(r.horasJPendientes),
        'border-telecab-border bg-telecab-card',
        'Aprobadas (cuentan) / presuntas (pendientes de aprobar)') : '');

    $('#h-agentes').innerHTML = datos.agentes.length
      ? datos.agentes.map(a =>
          '<div class="px-4 py-2.5 flex items-center gap-3 text-sm">' +
            '<span class="font-semibold text-telecab-text flex-1 truncate">' + esc(a.agente) + '</span>' +
            '<span class="text-telecab-muted text-xs">' + a.conductores + ' conductores</span>' +
            (a.alertasContestadas
              ? '<span class="text-xs px-2 py-0.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 text-emerald-300">' +
                a.alertasContestadas + ' alertas</span>' : '') +
            '<span class="font-bold text-telecab-gold w-10 text-right">' + a.llamadas + '</span>' +
          '</div>').join('')
      : '<p class="px-4 py-6 text-center text-sm text-telecab-muted">Nadie apuntó ninguna llamada.</p>';

    $('#h-alertas').innerHTML = datos.alertas.length
      ? datos.alertas.map(a => {
          // Las de cuentas sin ficha no se pueden comentar: no faltan (como en la tarjeta).
          const sinFicha = a.sinFicha || 0, falta = a.n - a.contestadas - sinFicha;
          return '<div class="px-4 py-2.5 flex items-center gap-3 text-sm">' +
            '<span class="flex-1 truncate ' + (a.tono === 'error' ? 'text-telecab-text' : 'text-telecab-muted') + '">' +
              esc(a.etiqueta) + '</span>' +
            '<span class="text-xs text-telecab-muted">' + a.conductores + ' pers.' +
              (sinFicha ? ' · ' + sinFicha + ' sin ficha' : '') + '</span>' +
            (falta
              ? '<span class="text-xs px-2 py-0.5 rounded-full border border-red-500/30 bg-red-500/10 text-red-300">' +
                falta + ' sin comentar</span>'
              : !a.contestadas && sinFicha ? ''
              : '<span class="text-xs px-2 py-0.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 text-emerald-300">' +
                'todas</span>') +
            '<span class="font-bold text-telecab-gold w-8 text-right">' + a.n + '</span>' +
          '</div>';
        }).join('')
      : '<p class="px-4 py-6 text-center text-sm text-telecab-muted">Ningún conductor levantó alertas.</p>';
  }

  /** Las llamadas de alguien, con lo que contestó de cada alerta. */
  const pintaLlamadas = llamadas => llamadas.map(l =>
    '<div class="rounded-lg border border-telecab-border bg-telecab-dark/40 px-3 py-2">' +
      '<div class="flex flex-wrap items-center gap-2 text-xs">' +
        '<span class="font-mono text-telecab-gold">' + esc(l.hora) + '</span>' +
        '<span class="font-semibold text-telecab-text">' + esc(l.agente) + '</span>' +
        (l.tipo ? '<span class="px-1.5 py-0.5 rounded border border-telecab-border text-telecab-muted">' +
          esc(l.tipo) + '</span>' : '') +
        (l.resultado ? '<span class="text-telecab-text">' + esc(l.resultado) + '</span>' : '') +
        (l.origen && l.origen !== 'control'
          ? '<span class="text-telecab-muted">· ' + esc(l.origen) + '</span>' : '') +
      '</div>' +
      (l.nota ? '<p class="text-xs text-telecab-muted mt-1">' + esc(l.nota) + '</p>' : '') +
      ((l.alertas || []).length
        ? '<ul class="mt-1.5 space-y-1">' + l.alertas.map(a =>
            '<li class="text-xs flex gap-2">' +
              '<i class="fa-solid fa-reply text-telecab-gold/70 mt-0.5"></i>' +
              '<span><span class="text-telecab-muted">' + esc(a.etiqueta || a.alerta) + ':</span> ' +
              esc(a.comentario) + '</span></li>').join('') + '</ul>'
        : '') +
    '</div>').join('');

  // UNA CUENTA DE BOLT SIN FICHA (Barcelona, 21/12/2026): no se le pudo apuntar
  // llamada ni «No saldrá», y se dice por qué. Madrid nunca manda `sinFicha`.
  const chipSinFicha = () =>
    '<span class="text-[11px] px-1.5 py-0.5 rounded border border-telecab-border text-telecab-muted" title="' +
      esc('Su cuenta de BOLT no está enlazada a una ficha: no se le pudo apuntar la llamada ni el «No saldrá». Enlázala en la Plantilla.') +
      '">Sin ficha</span>';

  function filaConductor(c) {
    const sinComentar = c.sinFicha ? 0 : c.alertas.filter(a => a.tono === 'error' && !a.contestada).length;
    // Sin ficha, ni rojo ni verde: no había a quién apuntarle la respuesta.
    const barra = c.alertas.length && !c.sinFicha ? (sinComentar ? 'hsin' : 'hcon') : '';
    const jEstado = c.justificante ? c.justificante.estado : (c.jRechazadas.length ? 'rechazada' : '');

    const chips = c.alertas.map(a =>
      '<span class="text-[11px] px-1.5 py-0.5 rounded border ' +
        (a.contestada ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
          : a.tono === 'error' ? 'border-red-500/30 bg-red-500/10 text-red-300'
          : a.tono === 'presunto' ? 'border-sky-500/25 bg-sky-500/10 text-sky-300'
          : 'border-amber-500/25 bg-amber-500/10 text-amber-300') + '" title="' + esc(a.detalle) + '">' +
        (a.contestada ? '<i class="fa-solid fa-check mr-1 opacity-70"></i>' : '') +
        esc(a.etiqueta) + '</span>').join(' ');

    // Las marcas del día (db/170): el motivo de «No saldrá» y el canal de Slack.
    const marcas =
      (c.noSale ? '<span class="text-[11px] px-1.5 py-0.5 rounded border border-telecab-border text-telecab-text" title="' +
          esc(c.noSale.comentario + ' — ' + (c.noSale.quien || '—') + ', ' + c.noSale.hora) + '">' +
          '<i class="fa-solid fa-ban mr-1 text-telecab-muted"></i>No saldrá · ' + esc(c.noSale.etiqueta) + '</span>' : '') +
      (c.slack ? '<span class="text-[11px] px-1.5 py-0.5 rounded border border-telecab-border text-telecab-muted" title="' +
          esc('Traza por Slack · ' + (c.slack.quien || '—') + ', ' + c.slack.hora) + '">' +
          '<i class="fa-brands fa-slack mr-1"></i>' + esc((c.slack.canales || []).map(x => '#' + x).join(' · ')) + '</span>' : '');

    return '<details class="hfila ' + barra + ' border-b border-telecab-border/60" ' +
      'data-cid="' + esc(c.conductorId || '') + '">' +
      '<summary class="px-4 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 hover:bg-telecab-dark/30">' +
        '<i class="fa-solid fa-chevron-right hchevron text-telecab-muted text-xs w-3"></i>' +
        '<span class="font-semibold text-telecab-text min-w-[11rem] flex-1 truncate">' + esc(c.conductor) + '</span>' +
        '<span class="text-[11px] px-1.5 py-0.5 rounded border border-telecab-border text-telecab-muted">' +
          esc(TURNO[c.turno] || c.turno) + '</span>' +
        '<span class="text-[11px] px-2 py-0.5 rounded-full border ' +
          (TONO_SALIDA[c.salida] || TONO_SALIDA.pendiente) + '">' + esc(c.salidaEtiqueta) + '</span>' +
        '<span class="text-xs text-telecab-muted w-24 text-right" title="' + (PUEDE.j ? 'Horas que cuentan (BOLT + J aprobadas)' : 'Horas de BOLT') + '">' +
          '<strong class="text-telecab-text">' + num(c.horasFirmes) + ' h</strong>' +
          (c.horasPresuntas > c.horasFirmes
            ? '<span class="text-sky-400"> +' + num(c.horasPresuntas - c.horasFirmes) + '</span>' : '') +
        '</span>' +
        (jEstado ? '<span class="text-[11px] px-1.5 py-0.5 rounded border ' + TONO_J[jEstado] + '">J ' +
          esc(J_ETQ[jEstado]) + '</span>' : '') +
        '<span class="flex flex-wrap gap-1 justify-end">' + marcas + chips + '</span>' +
        '<span class="text-xs text-telecab-muted w-20 text-right">' +
          (c.llamadas.length
            ? '<i class="fa-solid fa-phone mr-1"></i>' + c.llamadas.length
            : c.sinFicha ? chipSinFicha() : '<span class="opacity-50">sin llamar</span>') + '</span>' +
      '</summary>' +
      '<div class="px-4 pb-3 pt-1 grid grid-cols-1 lg:grid-cols-2 gap-3">' +
        '<div class="space-y-2">' +
          '<p class="text-[11px] uppercase tracking-wide text-telecab-muted">Qué vio el sistema</p>' +
          '<div class="text-xs text-telecab-muted space-y-1">' +
            '<div>Teléfono: <a class="text-telecab-gold" href="tel:' + esc(c.telefono) + '">' +
              (esc(c.telefono) || '—') + '</a>' +
              (c.cuadrante ? ' · Cuadrante ' + esc(c.cuadrante) : '') +
              ((c.matriculas || []).length ? ' · ' + esc(c.matriculas.join(', ')) : '') + '</div>' +
            '<div>Primera conexión: ' + (hora(c.primera) || '—') +
              ' · ' + num(c.horasBolt) + ' h en BOLT' +
              (PUEDE.km ? ' · ' + num(c.km) + ' km' + marcaGps(c) +
                (c.kmFuera ? ' · <span class="text-amber-300">' + num(c.kmFuera) + ' km fuera de la app</span>' : '') : '') + '</div>' +
            (c.rechazos
              ? '<div>' + c.rechazos.ofertas + ' ofertas · ' + c.rechazos.aceptados + ' aceptadas' +
                (c.rechazos.tasa != null ? ' (' + c.rechazos.tasa + ' %)' : '') +
                (c.rechazos.rechazados ? ' · <span class="text-red-300">' + c.rechazos.rechazados + ' rechazadas a dedo</span>' : '') +
                (c.rechazos.sinResponder ? ' · ' + c.rechazos.sinResponder + ' sin contestar' : '') + '</div>'
              : '') +
          '</div>' +
          (c.alertas.length
            ? '<ul class="space-y-1.5">' + c.alertas.map(a =>
                '<li class="text-xs">' +
                  '<span class="font-semibold ' + (a.contestada ? 'text-emerald-300' : 'text-red-300') + '">' +
                    esc(a.nombre) + '</span>' +
                  '<p class="text-telecab-muted">' + esc(a.detalle) + '</p>' +
                  (a.respuestas.length
                    ? a.respuestas.map(r => '<p class="text-telecab-text mt-0.5">' +
                        '<i class="fa-solid fa-quote-left text-telecab-gold/60 mr-1 text-[10px]"></i>' +
                        esc(r.comentario) + ' <span class="text-telecab-muted">— ' + esc(r.agente) +
                        ', ' + esc(r.hora) + '</span></p>').join('')
                    : c.sinFicha ? '<p class="text-telecab-muted mt-0.5">Sin ficha: no se le pudo apuntar.</p>'
                      : '<p class="text-red-300/80 mt-0.5">Nadie apuntó qué dijo.</p>') +
                '</li>').join('') + '</ul>'
            : '<p class="text-xs text-telecab-muted">Sin alertas.</p>') +
        '</div>' +
        '<div class="space-y-2">' +
          '<div class="flex items-center gap-2">' +
            '<p class="text-[11px] uppercase tracking-wide text-telecab-muted flex-1">Las llamadas y las horas</p>' +
            // Las de ARRIBA son las de este día; esto abre TODAS las que se le
            // han hecho nunca. Es la pregunta que se hace al tercer día de
            // llamar a la misma persona: «¿esto ya se lo hemos dicho?».
            (c.conductorId
              ? '<button data-histllam="' + esc(c.conductorId) + '" ' +
                'class="text-[11px] px-2 py-1 rounded-lg border border-telecab-border text-telecab-muted ' +
                'hover:border-telecab-gold/50 hover:text-telecab-gold transition whitespace-nowrap">' +
                '<i class="fa-solid fa-clock-rotate-left mr-1"></i>Historial completo</button>'
              : '') +
          '</div>' +
          (c.noSale
            ? '<div class="rounded-lg border border-telecab-border bg-telecab-dark/40 px-3 py-2 text-xs">' +
                '<strong class="text-telecab-text"><i class="fa-solid fa-ban mr-1 text-telecab-muted"></i>No saldrá · ' +
                  esc(c.noSale.etiqueta) + '</strong>' +
                '<p class="mt-0.5 text-telecab-text">' + esc(c.noSale.comentario) + '</p>' +
                '<p class="mt-0.5 text-telecab-muted">' + (esc(c.noSale.quien) || '—') + ', ' + esc(c.noSale.hora) + '</p>' +
              '</div>'
            : '') +
          (c.slack
            ? '<p class="text-xs text-telecab-muted"><i class="fa-brands fa-slack mr-1"></i>Traza por Slack en <strong class="text-telecab-text">' +
                esc((c.slack.canales || []).map(x => '#' + x).join(', ')) + '</strong> · ' + (esc(c.slack.quien) || '—') + ', ' + esc(c.slack.hora) + '</p>'
            : '') +
          (c.llamadas.length
            ? '<div class="space-y-1.5">' + pintaLlamadas(c.llamadas) + '</div>'
            : '<p class="text-xs text-telecab-muted">' + (c.sinFicha
              ? 'Su cuenta de BOLT no está enlazada a una ficha: no se le pudo apuntar ninguna llamada.'
              : 'No se apuntó ninguna llamada.') + '</p>') +
          (c.justificante
            ? '<div class="rounded-lg border ' + TONO_J[c.justificante.estado] + ' px-3 py-2 text-xs">' +
                '<strong>' + num(c.justificante.horas) + ' h · ' + esc(J_ETQ[c.justificante.estado]) + '</strong>' +
                (c.justificante.tipo ? ' <span class="opacity-70">(' + esc(c.justificante.tipo) + ')</span>' : '') +
                (c.justificante.obs ? '<p class="mt-0.5 opacity-90">' + esc(c.justificante.obs) + '</p>' : '') +
                '<p class="mt-0.5 opacity-60">La pidió ' + (esc(c.justificante.quien) || '—') +
                  (c.justificante.aprobadaPor ? ' · la aprobó ' + esc(c.justificante.aprobadaPor) : '') + '</p>' +
              '</div>'
            : '') +
          c.jRechazadas.map(r =>
            '<div class="rounded-lg border ' + TONO_J.rechazada + ' px-3 py-2 text-xs">' +
              '<strong>' + num(r.horas) + ' h · rechazada</strong>' +
              (r.obs ? '<p class="mt-0.5 opacity-90">' + esc(r.obs) + '</p>' : '') +
              '<p class="mt-0.5 opacity-80">Motivo: ' + (esc(r.motivo) || 'sin apuntar') +
                (r.porQuien ? ' — ' + esc(r.porQuien) : '') + '</p>' +
            '</div>').join('') +
        '</div>' +
        // LOS TRAZOS DE SU JORNADA, con los km de cada uno. Se piden al abrir la
        // fila y no con el parte: son treinta líneas por persona y el parte trae
        // ochenta personas. Sin Mapon (Barcelona) no hay trazos que pedir.
        (PUEDE.trazos
          ? '<div class="lg:col-span-2">' +
              '<p class="text-[11px] uppercase tracking-wide text-telecab-muted">Sus trazos de la jornada</p>' +
              '<p class="text-[10px] text-telecab-muted/70 mb-1">Los km de cada trazo salen de los trayectos de Mapon, ' +
                'repartidos por tiempo. En ámbar, los que rodó fuera de BOLT.</p>' +
              '<div class="htrazos text-telecab-muted text-xs">Se cargan al abrir…</div>' +
            '</div>'
          : '') +
      '</div>' +
    '</details>';
  }

  const VISTAS = [
    { id: 'todo', etq: 'Todo lo que pasó', hay: c => c.alertas.length || c.llamadas.length || c.salida === 'no_salio' || c.justificante || c.noSale || c.slack },
    { id: 'nosalio', etq: 'Ausencias', hay: c => c.salida === 'no_salio' },
    { id: 'nosaldra', etq: 'No saldrá', hay: c => !!c.noSale },
    // Sin ficha no se puede comentar (como en el resumen): no es trabajo pendiente.
    { id: 'sincomentar', etq: 'Alertas sin comentar', hay: c => !c.sinFicha && c.alertas.some(a => a.tono === 'error' && !a.contestada) },
    { id: 'llamados', etq: 'Con llamada', hay: c => c.llamadas.length > 0 },
    { id: 'justificados', etq: 'Con justificante', hay: c => c.justificante || c.jRechazadas.length },
    { id: 'todos', etq: 'Toda la plantilla', hay: () => true },
  ].filter(x => PUEDE.j || x.id !== 'justificados');

  function pintaLista() {
    const v = VISTAS.find(x => x.id === vista) || VISTAS[0];
    const f = filtro.trim().toLowerCase();
    const casa = c => !f || (c.conductor + ' ' + (c.matriculas || []).join(' ') + ' ' +
      c.alertas.map(a => a.nombre).join(' ') + ' ' +
      c.llamadas.map(l => l.agente + ' ' + l.resultado + ' ' + l.nota).join(' ')).toLowerCase().includes(f);

    const lista = datos.conductores.filter(c => v.hay(c) && casa(c));
    $('#h-lista').innerHTML = lista.length
      ? lista.map(filaConductor).join('')
      : '<p class="px-4 py-10 text-center text-sm text-telecab-muted">Nada que contar con este filtro.</p>';
    $('#h-cuenta').textContent = lista.length + ' de ' + datos.conductores.length;
    enganchaTrazos();

    $('#h-vistas').innerHTML = VISTAS.map(x => {
      const n = datos.conductores.filter(x.hay).length;
      return '<button data-vista="' + x.id + '" class="px-2.5 py-1.5 rounded-lg border text-xs ' +
        (x.id === vista ? 'bg-telecab-gold text-telecab-dark border-telecab-gold font-semibold'
          : 'bg-telecab-card border-telecab-border text-telecab-muted hover:text-telecab-text') + '">' +
        esc(x.etq) + ' <span class="opacity-70">' + n + '</span></button>';
    }).join('');
    $('#h-vistas').querySelectorAll('button').forEach(b =>
      b.addEventListener('click', () => { vista = b.dataset.vista; pintaLista(); }));
  }

  /** El evento `toggle` NO burbujea, así que se ata a cada fila al pintarla. */
  function enganchaTrazos() {
    $('#h-lista').querySelectorAll('details.hfila').forEach(det => {
      if (det.dataset.enganchado) return;
      det.dataset.enganchado = '1';
      det.addEventListener('toggle', () => { if (det.open) cargaTrazos(det); });
      const b = det.querySelector('[data-histllam]');
      // `stopPropagation` para que pulsar el botón no cierre la fila: está
      // dentro del <details> y el clic llegaría al summary.
      if (b) b.addEventListener('click', e => { e.preventDefault(); e.stopPropagation();
        HistorialLlamadas.abrir(b.dataset.histllam, BASE); });
    });
  }

  function pintaNN() {
    const caja = $('#h-nn-caja');
    if (!datos.sinPlan.length) { caja.classList.add('hidden'); return; }
    caja.classList.remove('hidden');
    $('#h-nn').innerHTML = datos.sinPlan.map(n =>
      '<div class="px-4 py-2.5 text-sm">' +
        '<div class="flex flex-wrap items-center gap-x-3 gap-y-1">' +
          '<span class="font-semibold text-telecab-text flex-1 truncate">' + esc(n.conductor) + '</span>' +
          '<span class="text-[11px] px-1.5 py-0.5 rounded border border-telecab-border text-telecab-muted">' +
            esc(n.turnoEtiqueta || n.turno) + '</span>' +
          '<span class="text-xs text-telecab-muted">' + esc(n.situacion) + '</span>' +
          '<span class="text-xs text-telecab-muted">' + num(n.horasBolt) + ' h' +
            (PUEDE.km ? ' · ' + num(n.km) + ' km' + marcaGps(n) +
              (n.kmFuera ? ' · <span class="text-amber-300">' + num(n.kmFuera) + ' km fuera</span>' : '') : '') + '</span>' +
        '</div>' +
        (n.alertas.length
          ? '<div class="flex flex-wrap gap-1 mt-1">' + n.alertas.map(a =>
              '<span class="text-[11px] px-1.5 py-0.5 rounded border ' +
                (a.contestada ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
                  : 'border-red-500/30 bg-red-500/10 text-red-300') + '">' + esc(a.etiqueta) + '</span>').join('') +
            '</div>' : '') +
        (n.llamadas.length ? '<div class="mt-1.5 space-y-1.5">' + pintaLlamadas(n.llamadas) + '</div>' : '') +
      '</div>').join('');
  }

  /** Los trazos de una persona, una sola vez por apertura. */
  async function cargaTrazos(det) {
    const caja = det.querySelector('.htrazos');
    if (!caja || caja.dataset.cargado) return;
    caja.dataset.cargado = '1';
    const cid = (det.dataset.cid || '').trim();
    const dia = $('#h-dia').value;
    if (!cid) { caja.textContent = 'Sin ficha enlazada a BOLT — sin trazos.'; return; }
    try {
      const r = await fetch(BASE + '/api/trazos/' + encodeURIComponent(cid) + '?dia=' + encodeURIComponent(dia));
      const d = await r.json();
      if (d.status !== 'ok') throw new Error(d.msg || 'No se pudieron leer');
      const h = d.historial || [];
      caja.innerHTML = h.length
        ? '<div class="space-y-1">' + h.map(t =>
            '<div class="flex items-center gap-2">' +
              '<span class="tabular-nums text-telecab-muted w-24">' + hora(t.desde) +
                (t.hasta ? '–' + hora(t.hasta) : '–sin cerrar') + '</span>' +
              '<span class="font-mono text-telecab-muted w-20">' + esc(t.matricula || '') + '</span>' +
              '<span class="text-telecab-text w-24">' + esc(t.etiqueta || t.situacion) + '</span>' +
              '<span class="text-telecab-muted w-20">' + esc(t.duracion || '') + '</span>' +
              '<span class="tabular-nums ' + (t.fuera ? 'text-amber-300 font-semibold' : 'text-telecab-muted') + '">' +
                (t.enCurso && !t.km ? '<span class="opacity-60 italic">en curso</span>' : num(t.km || 0) + ' km') +
              '</span>' +
            '</div>').join('') + '</div>'
        : 'Sin trazos esa jornada.';
    } catch (e) {
      caja.textContent = 'No se pudieron cargar los trazos.';
      caja.dataset.cargado = '';
    }
  }

  async function carga() {
    const dia = $('#h-dia').value;
    $('#h-lista').innerHTML = '<p class="px-4 py-10 text-center text-sm text-telecab-muted">Cargando…</p>';
    try {
      const r = await fetch(BASE + '/api/historico?dia=' + encodeURIComponent(dia));
      const d = await r.json();
      if (d.status !== 'ok') throw new Error(d.msg || 'No se pudo leer el día');
      datos = d;
      // Otra sede cambia un día que no ha llegado por el de hoy: el campo dice el
      // día que se ve (de él salen también el Excel y el PDF). Madrid no manda `sede`.
      if (d.sede && d.dia && d.dia !== $('#h-dia').value) $('#h-dia').value = d.dia;
      pintaResumen(d.resumen);
      pintaLista();
      pintaNN();
    } catch (e) {
      $('#h-lista').innerHTML = '<p class="px-4 py-10 text-center text-sm text-red-400">' + esc(e.message) + '</p>';
    }
  }

  $('#h-dia').addEventListener('change', carga);
  $('#h-ayer').addEventListener('click', () => { $('#h-dia').value = mueve($('#h-dia').value, -1); carga(); });
  $('#h-manana').addEventListener('click', () => { $('#h-dia').value = mueve($('#h-dia').value, 1); carga(); });
  $('#h-hoy').addEventListener('click', () => { $('#h-dia').value = DEL_SERVIDOR.hoy; carga(); });
  $('#h-filtro').addEventListener('input', e => { filtro = e.target.value; if (datos) pintaLista(); });

  // El informe: el día que se está mirando, o la semana que acaba en él si se
  // pulsa con Mayúsculas (el tope del servidor son 7 días).
  $('#h-excel').addEventListener('click', e => {
    const dia = $('#h-dia').value;
    location.href = e.shiftKey
      ? BASE + '/historico/excel?desde=' + mueve(dia, -6) + '&hasta=' + dia
      : BASE + '/historico/excel?dia=' + dia;
  });
  $('#h-excel').title = 'Excel del día. Con Mayúsculas pulsado, la semana que termina ese día.';

  // EL INFORME DE SALIDAS EN PDF, de un turno. Mirando hoy se propone el turno
  // en curso (el de día hasta las 17:00); un día pasado, el día completo.
  $('#h-pdf').addEventListener('click', async () => {
    const dia = $('#h-dia').value;
    const hora = Number(new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', hour: '2-digit', hour12: false }).format(new Date()));
    const propuesto = dia !== DEL_SERVIDOR.hoy ? 'todo' : (hora >= 5 && hora < 17 ? 'dia' : 'noche');
    const v = await Dialogo.formulario('Informe de salidas en PDF', [{
      id: 'turno', etiqueta: 'De qué turno', tipo: 'lista', obligatorio: true, valor: propuesto,
      opciones: [
        { valor: 'dia', texto: 'Turno de día (05:00 a 17:00)' },
        { valor: 'noche', texto: 'Turno de noche (17:00 a 05:00)' },
        { valor: 'todo', texto: 'Día completo (los dos turnos)' },
      ],
    }], { textoBoton: 'Descargar', nota: 'Del ' + dia.split('-').reverse().join('/') + '. ' +
      (BASE !== '/control' ? 'Quien tiene plaza de día y de noche sale en los dos turnos.' : 'Quien dobla (TodoTurno) sale en los dos turnos.') });
    if (!v || !v.turno) return;
    // Se pide y se guarda aquí (y no con location.href) para que un fallo —p. ej.
    // que no se pudo leer la actividad de BOLT— salga en un aviso y no como una
    // página en blanco con el error. El logo de carga tapa mientras se genera.
    try {
      const r = await fetch(BASE + '/historico/pdf?dia=' + encodeURIComponent(dia) + '&turno=' + encodeURIComponent(v.turno));
      if (!r.ok) {
        const e = await r.json().catch(() => ({}));
        throw new Error(e.msg || 'No se pudo generar el informe');
      }
      const m = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') || '');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(await r.blob());
      a.download = m ? m[1] : 'informe-salidas.pdf';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    } catch (e) {
      await Dialogo.aviso({ titulo: 'No se pudo sacar el informe', texto: e.message, tono: 'error' });
    }
  });

  carga();
})();
