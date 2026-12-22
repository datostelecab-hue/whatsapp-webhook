// modules/Control/vistas/callCenter.ejs — el JavaScript de esta pantalla, sacado de la vista tal cual
// (FRO-4, 04/11/2026). Lo que le deja el servidor llega por Casa.datos(), del bloque
// <script type="application/json" id="datos-servidor"> de la vista.

(function () {
  'use strict';
  const DEL_SERVIDOR = Casa.datos();
  const $ = id => document.getElementById(id);
  const VER_WHATSAPP = DEL_SERVIDOR.verWhatsapp;
  const ABRIR_CONDUCTOR = DEL_SERVIDOR.abrirConductor;
  // UNA PANTALLA PARA LAS DOS SEDES (21/12/2026). Barcelona usa esta misma
  // pantalla colgada de /barcelona/callcenter: las direcciones salen de su
  // `base`, y sin `puede.registrar` no hay formulario, ni pendientes, ni
  // resolver, ni filtros de fuente y estado (la vista no los pinta). Madrid no
  // manda nada de eso y los valores por defecto son los de siempre.
  const BASE = DEL_SERVIDOR.base || '/callcenter';
  const PUEDE = Object.assign({ registrar: true }, DEL_SERVIDOR.puede || {});
  // El valor de un filtro, o vacío si esta pantalla no lo pinta.
  const valor = id => ($(id) ? $(id).value : '');
  const esc = Casa.esc;

  let CAT = [], UNIV = [], CONDUCTORES = [], DATOS = null, PORCOND = null, HISTORIA = null;
  let direccion = 'saliente', periodo = '7', tab = 'panel', resolviendo = null;
  let cluster = '';                 // el cluster elegido en el formulario
  let condOrden = 'n', condBusca = '';

  // ── Vocabulario visual ──────────────────────────────────────────────────────
  // Un color por cluster, el mismo en las barras, en las píldoras y en la ficha:
  // si «Vehículo» es rojo en el gráfico tiene que ser rojo en la tabla, o son
  // dos cosas distintas para quien mira.
  const TONO_CLUSTER = {
    'Asistencia': 'gold', 'Tráfico': 'azul', 'Operativa': 'violet', 'Vehículo': 'red',
    'Tecnología': 'green', 'RRHH': 'warn', 'Nómina': 'gold-soft', 'Turnos': 'azul',
    'Conducta': 'red', 'Cliente': 'violet'
  };
  const tono = c => TONO_CLUSTER[c] || 'muted';
  const iconoCluster = c => (CAT.find(x => x.cluster === c) || {}).icono || 'fa-circle-dot';

  // De dónde viene la llamada. Se ve SIEMPRE: una de Control ya nació cerrada y
  // una del Call Center puede quedar pendiente, y eso cambia qué se espera de ella.
  function fuenteDe(x) {
    if (x.fuente === 'control') {
      const camp = /^campana(\d)$/.exec(x.origen || '');
      return camp
        ? { texto: 'Campaña ' + camp[1], icono: 'fa-bullhorn', color: 'azul' }
        : { texto: 'Control', icono: 'fa-satellite-dish', color: 'azul' };
    }
    if (x.origen === 'flota_viva') return { texto: 'En vivo', icono: 'fa-tower-broadcast', color: 'violet' };
    return { texto: 'Call Center', icono: 'fa-headset', color: 'gold' };
  }
  const pildoraFuente = x => {
    const f = fuenteDe(x);
    return `<span class="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full whitespace-nowrap
      bg-telecab-${f.color}/10 text-telecab-${f.color} border border-telecab-${f.color}/30">
      <i class="fa-solid ${f.icono}"></i>${esc(f.texto)}</span>`;
  };
  const pildoraCluster = c => `<span class="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full whitespace-nowrap
      bg-telecab-${tono(c)}/10 text-telecab-${tono(c)} border border-telecab-${tono(c)}/30">
      <i class="fa-solid ${iconoCluster(c)}"></i>${esc(c)}</span>`;

  // ── Utilidades ──────────────────────────────────────────────────────────────
  const hoyISO = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date());
  function rangoPeriodo() {
    const hoy = hoyISO();
    if (periodo === 'hoy') return { desde: hoy, hasta: hoy };
    if (periodo === 'mes') return { desde: hoy.slice(0, 8) + '01', hasta: hoy };
    // «Todo» es una fecha anterior a la primera llamada del sistema: así no hay
    // que preguntar a la base cuándo empezó todo solo para pintar un chip.
    if (periodo === 'todo') return { desde: '2020-01-01', hasta: hoy };
    const d = new Date(hoy + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - (Number(periodo) - 1));
    return { desde: d.toISOString().slice(0, 10), hasta: hoy };
  }
  const fmtFecha = ts => new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(ts * 1000);
  const fmtDia = ts => new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', weekday: 'long', day: 'numeric', month: 'long' }).format(ts * 1000);
  const fmtHora = ts => new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit' }).format(ts * 1000);
  const claveDia = ts => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(ts * 1000);
  // «hace 3 días»: para la columna «última» se lee mucho mejor que una fecha.
  function hace(ts) {
    const s = Math.floor(Date.now() / 1000) - ts;
    if (s < 3600) return 'hace ' + Math.max(1, Math.round(s / 60)) + ' min';
    if (s < 86400) return 'hace ' + Math.round(s / 3600) + ' h';
    const d = Math.round(s / 86400);
    return d === 1 ? 'ayer' : 'hace ' + d + ' días';
  }
  const PIDE_SEGUIMIENTO = /pendiente|escalado|quedó|taller|grúa|revisión en base|no contactado|buzón|aportará|solicitar/i;
  const SIN_CONTACTO = /^(no contactado|buzón|buzón \/ no contesta|no contesta|número erróneo)$/i;

  function toast(msg, mal) {
    const t = $('toast');
    t.textContent = msg;
    t.className = 'fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl border text-sm font-medium shadow-lg ' +
      (mal ? 'bg-telecab-red/15 border-telecab-red/40 text-telecab-red' : 'bg-telecab-green/15 border-telecab-green/40 text-telecab-green');
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.add('hidden'), 3500);
  }

  // ── Pestañas ────────────────────────────────────────────────────────────────
  function verTab(t) {
    tab = t;
    document.querySelectorAll('.cc-tab').forEach(b => {
      const on = b.dataset.tab === t;
      b.className = 'cc-tab px-4 py-2.5 text-sm font-medium -mb-px border-b-2 transition whitespace-nowrap ' +
        (on ? 'text-telecab-gold border-telecab-gold' : 'text-telecab-muted border-transparent hover:text-telecab-text');
    });
    document.querySelectorAll('[data-panel]').forEach(p => p.classList.toggle('hidden', p.dataset.panel !== t));
    // «Por conductor» se trae sola la primera vez que se abre: es otra consulta
    // y no tiene sentido pagarla si nadie mira esa pestaña.
    if (t === 'conductores' && !PORCOND) cargaConductores();
  }

  // ── Formulario: cascada de clasificación ────────────────────────────────────
  const opciones = (sel, lista) => { sel.innerHTML = lista.map(x => `<option>${esc(x)}</option>`).join(''); };

  function pintaClusters() {
    // Los clusters como fichas, no como un desplegable: son diez y la elección
    // es la que más condiciona lo que viene después, así que se ven todos.
    $('chips-cluster').innerHTML = CAT.map(c => `
      <button type="button" data-c="${esc(c.cluster)}"
        class="chip-cluster inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition">
        <i class="fa-solid ${esc(c.icono)}"></i>${esc(c.cluster)}</button>`).join('');
    document.querySelectorAll('.chip-cluster').forEach(b => b.onclick = () => eligeCluster(b.dataset.c));
    eligeCluster(cluster || (CAT[0] || {}).cluster || '');
  }
  function eligeCluster(c) {
    cluster = c; $('f-cluster').value = c;
    document.querySelectorAll('.chip-cluster').forEach(b => {
      const on = b.dataset.c === c;
      const t = tono(b.dataset.c);
      b.className = 'chip-cluster inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition ' +
        (on ? `bg-telecab-${t}/20 text-telecab-${t} border-telecab-${t}/50`
            : 'bg-telecab-card border-telecab-border text-telecab-muted hover:text-telecab-text');
    });
    pintaSubclusters();
  }
  const clusterSel = () => CAT.find(c => c.cluster === cluster) || CAT[0];
  function pintaSubclusters() {
    const c = clusterSel(); if (!c) return;
    opciones($('f-subcluster'), c.subclusters.map(s => s.nombre));
    pintaMotivos();
  }
  const subclusterSel = () => { const c = clusterSel(); return c && (c.subclusters.find(s => s.nombre === $('f-subcluster').value) || c.subclusters[0]); };
  function pintaMotivos() {
    const s = subclusterSel(); if (!s) return;
    opciones($('f-motivo'), s.motivos.map(m => m.motivo));
    pintaResultados();
  }
  const motivoSel = () => { const s = subclusterSel(); return s && (s.motivos.find(m => m.motivo === $('f-motivo').value) || s.motivos[0]); };
  function pintaResultados() {
    const m = motivoSel(); if (!m) return;
    $('f-resultado').innerHTML =
      m.resultados.map(r => `<option>${esc(r)}</option>`).join('') +
      '<option disabled>──── sin contacto ────</option>' +
      UNIV.map(r => `<option>${esc(r)}</option>`).join('');
    $('lista-acciones').innerHTML = (m.acciones || []).map(a => `<option value="${esc(a)}">`).join('');
    sugierePendiente();
  }
  function sugierePendiente() { $('f-pendiente').checked = PIDE_SEGUIMIENTO.test($('f-resultado').value || ''); }

  function pintaDireccion() {
    document.querySelectorAll('.btn-dir').forEach(b => {
      const on = b.dataset.d === direccion;
      b.className = 'btn-dir px-3 py-1.5 ' + (on ? 'bg-telecab-gold/20 text-telecab-gold' : 'bg-telecab-card2 text-telecab-muted hover:text-telecab-text');
    });
  }

  // Al elegir conductor se rellena su ficha Y se trae su historia: quien llama
  // necesita saber de qué se le habló la última vez ANTES de empezar a hablar.
  let fichaPide = 0;
  async function autorrellena() {
    const v = $('f-conductor').value.trim().toLowerCase();
    const c = CONDUCTORES.find(x => x.nombre.toLowerCase() === v || String(x.id).toLowerCase() === v);
    if (!c) return;
    if (c.telefono) $('f-telefono').value = c.telefono;
    if (c.matricula) $('f-matricula').value = c.matricula;
    $('f-turno').value = c.turno === 'Día y Noche' ? 'Día' : (c.turno || '');

    const mio = ++fichaPide;
    $('ficha-rapida-cuerpo').innerHTML = '<div class="text-telecab-muted text-sm"><i class="fa-solid fa-circle-notch fa-spin mr-1"></i> Buscando su historia…</div>';
    try {
      const j = await fetch(BASE + '/api/historia/' + encodeURIComponent(c.id)).then(r => r.json());
      if (mio !== fichaPide) return;                    // llegó tarde: manda la última
      if (j.status !== 'ok') throw new Error(j.msg);
      pintaFichaRapida(c, j);
    } catch (e) {
      if (mio === fichaPide) $('ficha-rapida-cuerpo').innerHTML =
        '<div class="text-telecab-red text-sm">No se pudo leer su historia: ' + esc(e.message) + '</div>';
    }
  }

  function pintaFichaRapida(c, h) {
    const r = h.resumen;
    if (!r.total) {
      $('ficha-rapida-cuerpo').innerHTML =
        `<div class="text-sm text-telecab-muted">A <b class="text-telecab-text">${esc(c.nombre)}</b> no se le ha llamado nunca.</div>`;
      return;
    }
    $('ficha-rapida-cuerpo').innerHTML = `
      <div class="flex items-baseline gap-2 mb-3">
        <span class="text-2xl font-bold text-telecab-text tabular-nums">${r.total}</span>
        <span class="text-xs text-telecab-muted">llamadas · ${r.ultimos30} en 30 días</span>
      </div>
      ${r.noContacto ? `<div class="mb-3 text-[11px] rounded-lg px-2.5 py-1.5 bg-telecab-red/10 text-telecab-red border border-telecab-red/30">
        <i class="fa-solid fa-phone-slash mr-1"></i> ${r.noContacto} veces no se le localizó</div>` : ''}
      <div class="space-y-1.5 mb-4">
        ${r.porMotivo.slice(0, 5).map(m => `
          <div class="flex items-center justify-between gap-2 text-xs">
            <span class="text-telecab-text truncate">${esc(m.nombre)}</span>
            <span class="text-telecab-muted tabular-nums shrink-0">×${m.n}</span>
          </div>`).join('')}
      </div>
      <div class="text-[11px] text-telecab-muted uppercase tracking-wide mb-2">Las últimas</div>
      <div class="space-y-2">
        ${h.llamadas.slice(0, 4).map(l => `
          <div class="rounded-lg border border-telecab-border px-2.5 py-2">
            <div class="flex items-center gap-1.5 mb-1">${pildoraFuente(l)}
              <span class="text-[10px] text-telecab-muted ml-auto">${esc(fmtFecha(l.ts))}</span></div>
            <div class="text-xs text-telecab-text">${esc(l.motivo)}</div>
            <div class="text-[11px] text-telecab-muted">${esc(l.resultado)}${l.notas ? ' · ' + esc(l.notas.slice(0, 70)) : ''}</div>
          </div>`).join('')}
      </div>
      <button type="button" data-ver-todo="${esc(h.conductorId)}"
        class="mt-3 w-full py-2 rounded-lg bg-telecab-card2 border border-telecab-border text-xs text-telecab-muted hover:text-telecab-gold hover:border-telecab-gold/40 transition">
        Ver su historia entera</button>`;
    const b = $('ficha-rapida-cuerpo').querySelector('[data-ver-todo]');
    if (b) b.onclick = () => { verTab('conductores'); abreConductor(b.dataset.verTodo); };
  }

  // ── Carga y pintado del panel ───────────────────────────────────────────────
  async function cargaDatos() {
    const r = rangoPeriodo();
    const res = await fetch(`${BASE}/api/datos?desde=${r.desde}&hasta=${r.hasta}`);
    DATOS = await res.json();
    if (DATOS.status !== 'ok') { toast(DATOS.msg || 'Error cargando datos', true); return; }
    pintaKpis(); if (PUEDE.registrar) pintaPendientes(); pintaGraficos(); pintaTabla();
  }

  function pintaKpis() {
    const k = DATOS.kpis;
    $('k-total').textContent = k.total;
    // Sin Call Center propio (Barcelona), todas son de Control: no se dice «0 del Call Center».
    $('k-fuentes').innerHTML = !k.total ? 'sin llamadas'
      : PUEDE.registrar
        ? `<span class="text-telecab-azul">${k.deControl}</span> de Control · <span class="text-telecab-gold">${k.delCallCenter}</span> del Call Center`
        : 'todas de Control';
    $('k-conductores').textContent = k.conductores;
    $('k-media-cond').textContent = k.conductores
      ? (Math.round(k.total / k.conductores * 10) / 10).toString().replace('.', ',') + ' llamadas por persona' : '';
    const contactadas = k.total - k.noContactadas;
    $('k-contacto').textContent = k.total ? (100 - k.pctNoContactadas) + '%' : '—';
    $('k-nocontacto').innerHTML = k.total
      ? `${contactadas} contactadas · <span class="text-telecab-red">${k.noContactadas} no</span>` : '';
    if (PUEDE.registrar) {
      $('k-pendientes').textContent = DATOS.pendientes.length;
      $('k-media').textContent = k.conSeguimiento ? k.mediaResolucionH + ' h' : '—';
      $('k-enllamada').textContent = k.resueltasEnLlamada
        ? `${k.resueltasEnLlamada} se cerraron en la propia llamada` : 'nada con seguimiento';
    }
    $('k-reinc').textContent = k.reincidencias.length;
    $('k-tdia').textContent = k.porTurno['Día']; $('k-tnoche').textContent = k.porTurno['Noche']; $('k-tsin').textContent = k.porTurno['—'];
    $('n-llamadas').textContent = k.total ? '· ' + k.total : '';
  }

  function pintaPendientes() {
    const caja = $('lista-pendientes');
    const P = DATOS.pendientes;
    $('n-pendientes').textContent = P.length ? P.length + ' abiertas' : '';
    if (!P.length) {
      caja.innerHTML = '<div class="text-sm text-telecab-muted py-2"><i class="fa-solid fa-check text-telecab-green mr-1.5"></i>Nada pendiente.</div>';
      return;
    }
    caja.innerHTML = '';
    P.forEach(x => {
      const div = document.createElement('div');
      div.className = 'flex items-center justify-between gap-3 rounded-xl border border-telecab-warn/40 bg-telecab-warn/[0.07] px-3.5 py-2.5';
      div.innerHTML = `
        <div class="min-w-0">
          <div class="flex items-center gap-2 mb-0.5">
            ${pildoraCluster(x.cluster)}
            <span class="text-sm text-telecab-text font-medium truncate">${esc(x.conductor)}</span>
          </div>
          <div class="text-[11px] text-telecab-muted truncate">
            ${esc(x.motivo)} · ${esc(x.resultado)} · ${esc(fmtFecha(x.ts))}${x.notas ? ' · ' + esc(x.notas) : ''}
          </div>
        </div>
        <button class="shrink-0 px-3 py-1.5 rounded-lg bg-telecab-green/15 text-telecab-green text-xs font-semibold hover:bg-telecab-green/25 transition">
          Resolver</button>`;
      div.querySelector('button').onclick = () => abreResolver(x);
      caja.appendChild(div);
    });
  }

  function barra(caja, filas, colorFijo) {
    const max = Math.max(1, ...filas.map(f => f.n));
    const total = filas.reduce((a, f) => a + f.n, 0) || 1;
    if (!filas.length) { caja.innerHTML = '<div class="text-sm text-telecab-muted">Sin datos.</div>'; return; }
    caja.innerHTML = filas.map(f => {
      const t = colorFijo || tono(f.nombre);
      return `
        <div>
          <div class="flex justify-between items-baseline text-xs mb-1 gap-2">
            <span class="text-telecab-text truncate">${esc(f.nombre)}</span>
            <span class="text-telecab-muted tabular-nums shrink-0">${f.n}
              <span class="opacity-60">${Math.round(f.n / total * 100)}%</span></span>
          </div>
          <div class="h-2 rounded-full bg-telecab-card2 overflow-hidden">
            <div class="h-full rounded-full bg-telecab-${t}" style="width:${Math.max(2, Math.round(f.n / max * 100))}%"></div>
          </div>
        </div>`;
    }).join('');
  }

  function pintaGraficos() {
    const k = DATOS.kpis;
    barra($('g-clusters'), k.porCluster);
    barra($('g-motivos'), k.porMotivo, 'violet');

    $('t-conductores').innerHTML = k.porConductor.map(c => `
      <tr class="border-t border-telecab-border/40 hover:bg-telecab-card2/60 transition">
        <td class="px-5 py-2 text-telecab-text truncate max-w-[16rem]">${esc(c.nombre)}</td>
        <td class="px-2 py-2 text-center font-semibold text-telecab-text tabular-nums">${c.n}</td>
        <td class="px-2 py-2 text-center text-telecab-muted tabular-nums">${c.motivos}</td>
        ${PUEDE.registrar ? `<td class="px-2 py-2 text-center tabular-nums ${c.pendientes ? 'text-telecab-warn font-semibold' : 'text-telecab-muted'}">${c.pendientes || '—'}</td>` : ''}
      </tr>`).join('') || '<tr><td colspan="' + (PUEDE.registrar ? 4 : 3) + '" class="px-5 py-6 text-sm text-telecab-muted text-center">Sin datos.</td></tr>';

    $('t-reincidencias').innerHTML = k.reincidencias.map(r => `
      <div data-cond="${esc(r.conductorId || '')}"
           class="flex items-center justify-between gap-2 rounded-lg bg-telecab-violet/[0.08] border border-telecab-violet/30 px-3 py-2 text-xs ${r.conductorId ? 'cursor-pointer hover:bg-telecab-violet/15' : ''}">
        <span class="text-telecab-text truncate">${esc(r.conductor)}
          <span class="text-telecab-muted">· ${esc(r.motivo)}</span></span>
        <span class="shrink-0 font-bold text-telecab-violet tabular-nums">×${r.n}</span>
      </div>`).join('') || '<div class="text-sm text-telecab-muted py-2"><i class="fa-solid fa-check text-telecab-green mr-1.5"></i>Ninguna.</div>';
    $('t-reincidencias').querySelectorAll('[data-cond]').forEach(d => {
      if (!d.dataset.cond) return;
      d.onclick = () => { verTab('conductores'); abreConductor(d.dataset.cond); };
    });
  }

  function pintaTabla() {
    const txt = $('fil-texto').value.trim().toLowerCase();
    const fc = $('fil-cluster').value, fe = valor('fil-estado'), ff = valor('fil-fuente');
    const filas = DATOS.llamadas.filter(x =>
      (!fc || x.cluster === fc) && (!fe || x.estado === fe) &&
      (!ff || (ff === 'control' ? x.fuente === 'control' : x.fuente !== 'control')) &&
      (!txt || `${x.conductor} ${x.matricula} ${x.motivo} ${x.resultado} ${x.notas} ${x.agente}`.toLowerCase().includes(txt)));
    $('t-vacio').classList.toggle('hidden', !!filas.length);
    // Dos recortes distintos y se dicen distinto: uno recorta la TABLA (los KPIs
    // siguen contando todo) y el otro recortó la LECTURA (entonces los KPIs
    // tampoco cuentan todo, y eso hay que decirlo).
    const aviso = DATOS.tope
      ? 'El periodo tiene más de 20.000 llamadas: se han leído las más recientes. Acorta el periodo para que los números cuenten todas.'
      : DATOS.truncado ? 'Se muestran las 800 más recientes del periodo. Los números de arriba sí cuentan todas.' : '';
    $('t-truncado').classList.toggle('hidden', !aviso);
    $('t-truncado').textContent = aviso;

    $('t-llamadas').innerHTML = filas.map(x => `
      <tr class="border-t border-telecab-border/30 hover:bg-telecab-card2/50 transition">
        <td class="px-5 py-2 text-xs text-telecab-muted whitespace-nowrap tabular-nums">${esc(fmtFecha(x.ts))}</td>
        <td class="px-2 py-2">${pildoraFuente(x)}</td>
        <td class="px-3 py-2">
          <span class="${x.conductorId ? 'cursor-pointer hover:text-telecab-gold' : ''} text-telecab-text" ${x.conductorId ? `data-cond="${esc(x.conductorId)}"` : ''}>${esc(x.conductor)}</span>
          ${x.matricula ? `<span class="text-[10px] text-telecab-muted ml-1.5">${esc(x.matricula)}</span>` : ''}
        </td>
        <td class="px-3 py-2">
          <div class="flex items-center gap-1.5">${pildoraCluster(x.cluster)}</div>
          <div class="text-xs text-telecab-text mt-0.5">${esc(x.motivo)}</div>
        </td>
        <td class="px-3 py-2 text-xs ${SIN_CONTACTO.test(x.resultado) ? 'text-telecab-red' : 'text-telecab-muted'}">
          ${esc(x.resultado)}
          ${x.estado === 'pendiente' ? '<span class="ml-1 text-[10px] px-1.5 py-0.5 rounded-full bg-telecab-warn/15 text-telecab-warn font-semibold">pendiente</span>' : ''}
        </td>
        <td class="px-3 py-2 text-xs text-telecab-muted truncate max-w-[9rem]">${esc(x.agente || '—')}</td>
      </tr>`).join('');
    $('t-llamadas').querySelectorAll('[data-cond]').forEach(d =>
      d.onclick = () => { verTab('conductores'); abreConductor(d.dataset.cond); });
  }

  // ── Por conductor ───────────────────────────────────────────────────────────
  async function cargaConductores() {
    const r = rangoPeriodo();
    $('t-por-conductor').innerHTML =
      '<tr><td colspan="7" class="px-5 py-8 text-center text-sm text-telecab-muted"><i class="fa-solid fa-circle-notch fa-spin mr-1.5"></i>Leyendo…</td></tr>';
    const j = await fetch(`${BASE}/api/por-conductor?desde=${r.desde}&hasta=${r.hasta}`).then(x => x.json());
    if (j.status !== 'ok') { toast(j.msg || 'Error cargando conductores', true); return; }
    PORCOND = j;
    $('cond-rango').textContent = `${j.desde.split('-').reverse().join('/')} → ${j.hasta.split('-').reverse().join('/')}`;
    $('n-conductores').textContent = j.conductores.length ? '· ' + j.conductores.length : '';
    pintaPorConductor();
  }

  function pintaPorConductor() {
    if (!PORCOND) return;
    const ORDEN = {
      n: (a, b) => b.n - a.n,
      ultima: (a, b) => b.ultima.ts - a.ultima.ts,
      reincide: (a, b) => b.reincide - a.reincide || b.n - a.n,
      nocontacto: (a, b) => b.noContacto - a.noContacto || b.n - a.n,
      nombre: (a, b) => a.conductor.localeCompare(b.conductor, 'es'),
    };
    const filas = PORCOND.conductores
      .filter(c => !condBusca || `${c.conductor} ${c.matricula} ${c.motivoTop}`.toLowerCase().includes(condBusca))
      .sort(ORDEN[condOrden] || ORDEN.n);

    $('cond-vacio').classList.toggle('hidden', !!filas.length);
    $('t-por-conductor').innerHTML = filas.map(c => {
      // El reparto entre las dos fuentes, en una barra de dos tramos: se lee de
      // un vistazo si a esta persona la llama Control o el Call Center.
      const pc = Math.round(c.deControl / c.n * 100);
      return `
      <tr data-cond="${esc(c.conductorId || '')}" class="border-t border-telecab-border/40 hover:bg-telecab-card2/60 transition ${c.conductorId ? 'cursor-pointer' : ''}">
        <td class="px-5 py-2.5">
          <div class="text-telecab-text font-medium truncate max-w-[15rem]">${esc(c.conductor)}</div>
          <div class="text-[11px] text-telecab-muted tabular-nums">${esc(c.telefono || '')}${c.matricula ? ' · ' + esc(c.matricula) : ''}</div>
        </td>
        <td class="px-2 py-2.5 text-center">
          <span class="text-lg font-bold text-telecab-text tabular-nums">${c.n}</span>
          ${c.pendientes ? `<div class="text-[10px] text-telecab-warn font-semibold">${c.pendientes} pend.</div>` : ''}
        </td>
        <td class="px-3 py-2.5 w-36">
          <div class="h-1.5 rounded-full bg-telecab-gold/40 overflow-hidden flex">
            <div class="h-full bg-telecab-azul" style="width:${pc}%"></div>
          </div>
          <div class="text-[10px] text-telecab-muted mt-1">
            <span class="text-telecab-azul">${c.deControl} Control</span>
            ${c.delCallCenter ? ` · <span class="text-telecab-gold">${c.delCallCenter} CC</span>` : ''}
          </div>
        </td>
        <td class="px-3 py-2.5">
          <div class="flex items-center gap-1.5">${pildoraCluster(c.clusterTop)}</div>
          <div class="text-xs text-telecab-text mt-0.5 truncate max-w-[16rem]">${esc(c.motivoTop)}</div>
        </td>
        <td class="px-2 py-2.5 text-center tabular-nums ${c.reincide ? 'text-telecab-violet font-semibold' : 'text-telecab-muted'}">
          ${c.motivosDistintos}${c.reincide ? `<div class="text-[10px]">${c.reincide} repetido${c.reincide > 1 ? 's' : ''}</div>` : ''}
        </td>
        <td class="px-2 py-2.5 text-center tabular-nums ${c.noContacto ? 'text-telecab-red font-semibold' : 'text-telecab-muted'}">${c.noContacto || '—'}</td>
        <td class="px-3 py-2.5">
          <div class="text-xs text-telecab-text">${esc(hace(c.ultima.ts))}</div>
          <div class="text-[11px] text-telecab-muted truncate max-w-[13rem]">${esc(c.ultima.resultado)}</div>
        </td>
      </tr>`;
    }).join('');
    $('t-por-conductor').querySelectorAll('[data-cond]').forEach(tr => {
      if (!tr.dataset.cond) return;
      tr.onclick = () => abreConductor(tr.dataset.cond);
    });
  }

  // ── La ficha: su historia entera ────────────────────────────────────────────
  async function abreConductor(id) {
    if (!id) return;
    verTab('conductores');
    $('cond-lista').classList.add('hidden');
    $('cond-ficha').classList.remove('hidden');
    $('cond-ficha').innerHTML = '<div class="py-16 text-center text-telecab-muted"><i class="fa-solid fa-circle-notch fa-spin mr-1.5"></i>Leyendo su historia…</div>';
    const j = await fetch(BASE + '/api/historia/' + encodeURIComponent(id)).then(x => x.json());
    if (j.status !== 'ok') { toast(j.msg || 'No se pudo leer', true); volverLista(); return; }
    HISTORIA = j;
    pintaHistoria(j);
  }
  function volverLista() {
    $('cond-ficha').classList.add('hidden');
    $('cond-lista').classList.remove('hidden');
  }

  function pintaHistoria(h) {
    const r = h.resumen;
    // La línea de tiempo se agrupa por DÍA: así se ve cuándo se le llamó tres
    // veces en una mañana, que es un dato distinto de tres llamadas en un mes.
    const dias = [];
    h.llamadas.forEach(l => {
      const k = claveDia(l.ts);
      let d = dias[dias.length - 1];
      if (!d || d.clave !== k) { d = { clave: k, ts: l.ts, llamadas: [] }; dias.push(d); }
      d.llamadas.push(l);
    });

    // Donde solo se mira (Barcelona) no hay seguimientos: su tarjeta, solo si trae alguno.
    const conPendientes = PUEDE.registrar || r.pendientes > 0;
    $('cond-ficha').innerHTML = `
      <div class="flex flex-wrap items-center gap-3 mb-5">
        <button data-volver class="w-9 h-9 rounded-xl bg-telecab-card border border-telecab-border hover:border-telecab-gold/40 text-telecab-muted transition flex items-center justify-center" title="Volver (Esc)">
          <i class="fa-solid fa-arrow-left"></i>
        </button>
        <div class="min-w-0">
          <h2 class="text-xl font-bold text-telecab-text truncate">${esc(h.conductor || 'Conductor ' + h.conductorId)}</h2>
          <p class="text-sm text-telecab-muted tabular-nums">${esc(h.telefono || 'sin teléfono')}</p>
        </div>
        ${VER_WHATSAPP ? `<a href="/whatsapp?conductor=${encodeURIComponent(h.conductorId)}" class="ml-auto px-4 py-2 rounded-xl bg-telecab-card border border-telecab-border text-sm font-semibold text-telecab-text hover:border-telecab-gold/50 transition"
            title="Su conversación con el bot y la oficina; desde allí se le puede escribir">
          <i class="fa-brands fa-whatsapp mr-1.5"></i>WhatsApp</a>` : ''}
        ${h.telefono ? `<a href="tel:${esc(h.telefono)}" class="${VER_WHATSAPP ? '' : 'ml-auto '}px-4 py-2 rounded-xl bg-telecab-gold text-telecab-dark text-sm font-semibold hover:bg-telecab-gold-soft transition">
          <i class="fa-solid fa-phone mr-1.5"></i>Llamar</a>` : ''}
      </div>

      <div class="grid grid-cols-2 ${conPendientes ? 'md:grid-cols-5' : 'md:grid-cols-4'} gap-3 mb-4">
        ${[['Llamadas', r.total, 'text-telecab-text', r.primera ? 'desde ' + fmtFecha(r.primera).slice(0, 5) : ''],
           ['En 30 días', r.ultimos30, 'text-telecab-azul', ''],
           ['Sin contacto', r.noContacto, r.noContacto ? 'text-telecab-red' : 'text-telecab-muted', r.total ? Math.round(r.noContacto / r.total * 100) + '% de las veces' : ''],
           ['Pendientes', r.pendientes, r.pendientes ? 'text-telecab-warn' : 'text-telecab-muted', 'de seguimiento'],
           ['Motivos ≠', r.porMotivo.length, 'text-telecab-violet', 'razones distintas']]
          .filter(([t]) => conPendientes || t !== 'Pendientes')
          .map(([t, v, c, sub]) => `
            <div class="rounded-2xl bg-telecab-card border border-telecab-border shadow-soft p-4">
              <div class="text-[11px] text-telecab-muted uppercase tracking-wide mb-1">${t}</div>
              <div class="text-2xl font-bold ${c} tabular-nums">${v}</div>
              <div class="text-[11px] text-telecab-muted mt-0.5">${esc(sub)}</div>
            </div>`).join('')}
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div class="space-y-4">
          <div class="rounded-2xl bg-telecab-card border border-telecab-border shadow-soft overflow-hidden">
            <div class="px-5 py-3 border-b border-telecab-border flex items-center gap-2">
              <i class="fa-solid fa-layer-group text-telecab-gold text-sm"></i>
              <h3 class="font-semibold text-sm uppercase tracking-wide text-telecab-muted">De qué se le ha llamado</h3>
            </div>
            <div class="p-5 space-y-2.5">
              ${r.porMotivo.map(m => `
                <div class="flex items-center justify-between gap-2 text-xs">
                  <span class="text-telecab-text">${esc(m.nombre)}</span>
                  <span class="tabular-nums shrink-0 ${m.n >= 2 ? 'text-telecab-violet font-bold' : 'text-telecab-muted'}">×${m.n}</span>
                </div>`).join('') || '<div class="text-sm text-telecab-muted">—</div>'}
            </div>
          </div>
          <div class="rounded-2xl bg-telecab-card border border-telecab-border shadow-soft overflow-hidden">
            <div class="px-5 py-3 border-b border-telecab-border flex items-center gap-2">
              <i class="fa-solid fa-user-headset text-telecab-azul text-sm"></i>
              <h3 class="font-semibold text-sm uppercase tracking-wide text-telecab-muted">Quién le ha llamado</h3>
            </div>
            <div class="p-5 space-y-2.5">
              ${r.porAgente.map(a => `
                <div class="flex items-center justify-between gap-2 text-xs">
                  <span class="text-telecab-text truncate">${esc(a.nombre)}</span>
                  <span class="text-telecab-muted tabular-nums shrink-0">×${a.n}</span>
                </div>`).join('') || '<div class="text-sm text-telecab-muted">Sin agente apuntado.</div>'}
            </div>
          </div>
        </div>

        <div class="lg:col-span-2 rounded-2xl bg-telecab-card border border-telecab-border shadow-soft overflow-hidden">
          <div class="px-5 py-3 border-b border-telecab-border flex items-center gap-2">
            <i class="fa-solid fa-timeline text-telecab-violet text-sm"></i>
            <h3 class="font-semibold text-sm uppercase tracking-wide text-telecab-muted">Todas las llamadas</h3>
            <span class="ml-auto text-[11px] text-telecab-muted">
              ${r.deControl} de Control${PUEDE.registrar || r.delCallCenter ? ` · ${r.delCallCenter} del Call Center` : ''}</span>
          </div>
          <div class="p-5 max-h-[46rem] overflow-y-auto">
            ${dias.length ? dias.map(d => `
              <div class="mb-5 last:mb-0">
                <div class="flex items-center gap-2 mb-2.5">
                  <span class="text-xs font-semibold text-telecab-text first-letter:uppercase">${esc(fmtDia(d.ts))}</span>
                  <span class="text-[11px] text-telecab-muted">${d.llamadas.length} llamada${d.llamadas.length > 1 ? 's' : ''}</span>
                  <div class="flex-1 h-px bg-telecab-border/60"></div>
                </div>
                <div class="space-y-2 pl-1">
                  ${d.llamadas.map(l => tarjetaLlamada(l)).join('')}
                </div>
              </div>`).join('')
            : '<div class="py-10 text-center text-sm text-telecab-muted">Ninguna llamada.</div>'}
          </div>
        </div>
      </div>`;
    $('cond-ficha').querySelector('[data-volver]').onclick = volverLista;
  }

  function tarjetaLlamada(l) {
    const t = tono(l.cluster);
    return `
      <div class="relative rounded-xl border border-telecab-border bg-telecab-card2/40 pl-4 pr-3.5 py-2.5">
        <span class="absolute left-0 top-2.5 bottom-2.5 w-1 rounded-full bg-telecab-${t}"></span>
        <div class="flex flex-wrap items-center gap-2 mb-1">
          <span class="text-xs font-semibold text-telecab-text tabular-nums">${esc(fmtHora(l.ts))}</span>
          ${pildoraFuente(l)}
          ${pildoraCluster(l.cluster)}
          ${l.turno ? `<span class="text-[10px] text-telecab-muted">${esc(l.turno)}</span>` : ''}
          ${l.estado === 'pendiente'
            ? '<span class="text-[10px] px-1.5 py-0.5 rounded-full bg-telecab-warn/15 text-telecab-warn font-semibold">pendiente</span>' : ''}
          ${l.agente ? `<span class="ml-auto text-[10px] text-telecab-muted truncate">${esc(l.agente)}</span>` : ''}
        </div>
        <div class="text-sm text-telecab-text">${esc(l.motivo)}</div>
        <div class="text-xs mt-0.5 ${SIN_CONTACTO.test(l.resultado) ? 'text-telecab-red' : 'text-telecab-muted'}">
          <i class="fa-solid ${SIN_CONTACTO.test(l.resultado) ? 'fa-phone-slash' : 'fa-comment-dots'} mr-1"></i>${esc(l.resultado)}
        </div>
        ${l.notas ? `<div class="text-xs text-telecab-muted mt-1.5 pt-1.5 border-t border-telecab-border/50 whitespace-pre-line">${esc(l.notas)}</div>` : ''}
        ${l.resolucion ? `<div class="text-xs text-telecab-green mt-1.5"><i class="fa-solid fa-check mr-1"></i>${esc(l.resolucion)}</div>` : ''}
      </div>`;
  }

  // ── Resolver ────────────────────────────────────────────────────────────────
  function abreResolver(x) {
    resolviendo = x;
    $('m-resumen').textContent = `${x.conductor} · ${x.motivo} · registrada el ${fmtFecha(x.ts)}`;
    let m = null;
    CAT.forEach(c => c.subclusters.forEach(s => s.motivos.forEach(mm => { if (mm.motivo === x.motivo) m = mm; })));
    $('m-resultado').innerHTML = '<option value="">Mantener: ' + esc(x.resultado) + '</option>' +
      ((m && m.resultados) || []).concat(UNIV).map(r => `<option>${esc(r)}</option>`).join('');
    $('m-nota').value = '';
    $('modal-resolver').classList.remove('hidden');
    $('m-nota').focus();
  }

  // Resolver y registrar solo existen donde se teclean llamadas (Madrid): en
  // Barcelona la vista no pinta ni el modal ni el formulario (21/12/2026).
  if (PUEDE.registrar) {
    $('m-cancelar').onclick = () => $('modal-resolver').classList.add('hidden');
    $('m-ok').onclick = async () => {
      const nota = $('m-nota').value.trim();
      if (!nota) { toast('Cuenta cómo se resolvió: sin nota no hay cierre.', true); return; }
      try {
        await Api.post(BASE + '/api/resolver',
          { clave: resolviendo.clave, resolucion: nota, resultado: $('m-resultado').value || undefined },
          { boton: $('m-ok') });
      } catch (e) { toast(e.message || 'No se pudo resolver', true); return; }
      $('modal-resolver').classList.add('hidden');
      toast('Seguimiento resuelto');
      cargaDatos();
    };

    // ── Registrar ─────────────────────────────────────────────────────────────
    $('form-llamada').onsubmit = async ev => {
      ev.preventDefault();
      const b = $('btn-guardar'); b.disabled = true;
      try {
        const res = await fetch(BASE + '/api/registrar', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            direccion, conductor: $('f-conductor').value, telefono: $('f-telefono').value,
            matricula: $('f-matricula').value, turno: $('f-turno').value,
            // El id de la persona, cuando se eligió de la lista: así la llamada
            // queda atada a SU ficha y no a cómo se escribiera su nombre hoy.
            conductorId: (CONDUCTORES.find(c => c.nombre === $('f-conductor').value.trim()) || {}).id,
            cluster: $('f-cluster').value, subcluster: $('f-subcluster').value,
            motivo: $('f-motivo').value, resultado: $('f-resultado').value,
            accion: $('f-accion').value, notas: $('f-notas').value,
            estado: $('f-pendiente').checked ? 'pendiente' : 'resuelta'
          })
        });
        const j = await res.json();
        if (j.status !== 'ok') { toast(j.msg || 'No se pudo registrar', true); return; }
        toast('Llamada registrada');
        ['f-conductor', 'f-telefono', 'f-matricula', 'f-accion', 'f-notas'].forEach(id => $(id).value = '');
        $('f-turno').value = ''; $('f-pendiente').checked = false;
        $('ficha-rapida-cuerpo').innerHTML = 'Elige un conductor y aquí sale de qué se le ha llamado antes.';
        $('ficha-rapida-cuerpo').className = 'p-5 text-sm text-telecab-muted';
        PORCOND = null;                       // la pestaña de conductores ya no vale
        cargaDatos();
        $('f-conductor').focus();
      } finally { b.disabled = false; }
    };

    document.querySelectorAll('.btn-dir').forEach(b => b.onclick = () => { direccion = b.dataset.d; pintaDireccion(); });
    $('f-subcluster').onchange = pintaMotivos;
    $('f-motivo').onchange = pintaResultados;
    $('f-resultado').onchange = sugierePendiente;
    $('f-conductor').onchange = autorrellena;
  }

  // ── Eventos ─────────────────────────────────────────────────────────────────
  document.querySelectorAll('.cc-tab').forEach(b => b.onclick = () => verTab(b.dataset.tab));
  document.querySelectorAll('.chip-p').forEach(b => b.onclick = () => {
    periodo = b.dataset.p;
    document.querySelectorAll('.chip-p').forEach(x => x.className = 'chip-p px-3 py-1.5 rounded-lg text-xs font-semibold ' +
      (x.dataset.p === periodo ? 'bg-telecab-gold/20 text-telecab-gold' : 'text-telecab-muted hover:text-telecab-text'));
    PORCOND = null; volverLista();
    cargaDatos();
    if (tab === 'conductores') cargaConductores();
  });
  // Los de estado y fuente solo están donde hay Call Center propio (ver arriba).
  ['fil-texto', 'fil-cluster', 'fil-estado', 'fil-fuente'].forEach(id => { if ($(id)) $(id).oninput = pintaTabla; });
  $('cond-busca').oninput = () => { condBusca = $('cond-busca').value.trim().toLowerCase(); pintaPorConductor(); };
  $('cond-orden').onchange = () => { condOrden = $('cond-orden').value; pintaPorConductor(); };
  $('btn-refrescar').onclick = () => { PORCOND = null; cargaDatos(); if (tab === 'conductores') cargaConductores(); };
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if ($('modal-resolver') && !$('modal-resolver').classList.contains('hidden')) { $('modal-resolver').classList.add('hidden'); return; }
    if (!$('cond-ficha').classList.contains('hidden')) volverLista();
  });

  // ── Arranque ────────────────────────────────────────────────────────────────
  (async () => {
    // La lista de conductores es para el formulario: sin él, no se pide.
    const [cat, cond] = await Promise.all([
      fetch(BASE + '/api/catalogo').then(r => r.json()),
      PUEDE.registrar
        ? fetch(BASE + '/api/conductores').then(r => r.json()).catch(() => ({ conductores: [] }))
        : { conductores: [] }
    ]);
    CAT = cat.catalogo || []; UNIV = cat.universales || [];
    CONDUCTORES = cond.conductores || [];
    $('fil-cluster').innerHTML += CAT.map(c => `<option>${esc(c.cluster)}</option>`).join('');
    if (PUEDE.registrar) {
      $('lista-conductores').innerHTML = CONDUCTORES.map(c =>
        `<option value="${esc(c.nombre)}">${esc([c.matricula, c.turno].filter(Boolean).join(' · '))}</option>`).join('');
      pintaClusters(); pintaDireccion();
    }
    verTab('panel');
    document.querySelector('.chip-p[data-p="7"]').click();
    // Desde el chat de WhatsApp («Sus llamadas») se llega con su historia abierta.
    if (ABRIR_CONDUCTOR) abreConductor(ABRIR_CONDUCTOR);
  })();
})();
