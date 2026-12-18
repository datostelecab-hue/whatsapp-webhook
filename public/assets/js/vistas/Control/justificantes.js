// modules/Control/vistas/justificantes.ejs — el JavaScript de esta pantalla, sacado de la vista tal cual
// (FRO-4, 04/11/2026). Lo que le deja el servidor llega por Casa.datos(), del bloque
// <script type="application/json" id="datos-servidor"> de la vista.

(function () {
  const DEL_SERVIDOR = Casa.datos();
  const $ = s => document.querySelector(s);
  const esc = Casa.esc;
  const TIPOS = DEL_SERVIDOR.tiposJ;
  // La −J (db/227): su pestaña es este «tipo», que no es un tipo de J.
  const MENOS_J = 'menos_j';
  // Las justificaciones de KM del banco de KM (db/268): su pestaña es este «tipo».
  const KM = 'km';
  let apruebaKm = false;
  const kmTxt = v => (Number(v) || 0).toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' km';
  const CASUISTICAS = DEL_SERVIDOR.casuisticasMenosJ;
  let personas = null;    // para elegir quién lo causó; se piden la primera vez
  const fecha = iso => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
  const hora = ts => (ts ? new Date(ts).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');

  let tipo = '';          // '' = todos
  let filas = [], pendientes = {}, porReaprobar = {}, cuentas = {};
  // LAS DOS APROBACIONES (db/334): lo que puede hacer quien mira, por tipo de J.
  // Lo dice el servidor por sus funciones de Organización; solo se le enseñan
  // sus botones (y el servidor lo vuelve a mirar al pulsarlos).
  let puede = { aprueba: [], reaprueba: [] };
  const apruebo = t => (puede.aprueba || []).includes(t);
  const reapruebo = t => (puede.reaprueba || []).includes(t);

  const ESTADOS = [
    { id: 'pendiente', etq: 'Presuntas', icono: 'fa-hourglass-half',
      clase: 'border-sky-500/40 text-sky-300', on: 'bg-sky-500/20 border-sky-500 text-sky-200' },
    // La segunda aprobación (db/334): ya cuentan, y esperan a que las reaprueben.
    { id: 'reaprobar', etq: 'Por reaprobar', icono: 'fa-user-check', soloJ: true,
      clase: 'border-amber-500/40 text-amber-300', on: 'bg-amber-500/20 border-amber-500 text-amber-200' },
    { id: 'aprobada', etq: 'Aprobadas', icono: 'fa-circle-check',
      clase: 'border-emerald-500/40 text-emerald-300', on: 'bg-emerald-500/20 border-emerald-500 text-emerald-200' },
    { id: 'rechazada', etq: 'Rechazadas', icono: 'fa-circle-xmark',
      clase: 'border-red-500/40 text-red-300', on: 'bg-red-500/20 border-red-500 text-red-200' },
  ];

  function pintarEstados() {
    const sel = $('#j-estado').value;
    const esMenos = tipo === MENOS_J || tipo === KM;
    $('#j-estados').innerHTML = ESTADOS.filter(e => !(esMenos && e.soloJ)).map(e => {
      const on = e.id === sel;
      const n = cuentas[e.id];
      const abiertas = e.id === 'rechazada' ? (cuentas.abiertas || 0) : 0;
      return '<button data-estado="' + e.id + '" class="px-3.5 py-2 rounded-xl text-sm font-semibold border transition ' +
        (on ? e.on : 'bg-telecab-card ' + e.clase + ' hover:brightness-125') + '">' +
        '<i class="fa-solid ' + e.icono + ' mr-1.5"></i>' + (esMenos && e.id === 'pendiente' ? 'Pendientes' : e.etq) +
        (n != null ? ' <span class="opacity-80">' + n + '</span>' : '') +
        (abiertas ? '<span class="ml-1.5 px-1.5 rounded-full text-[10px] font-bold bg-red-500 text-white" ' +
          'title="Rechazadas que ni se rehicieron ni se cerraron: siguen pidiendo una llamada">' +
          abiertas + ' por llamar</span>' : '') +
        '</button>';
    }).join('') +
      (tipo === KM
        ? '<span class="ml-auto self-center text-xs text-telecab-muted">' +
          '<b class="text-emerald-400">' + kmTxt(cuentas.kmAprobados) + '</b> aprobados · ' +
          '<b class="text-sky-400">' + kmTxt(cuentas.kmPendientes) + '</b> pendientes</span>' +
          '<button data-nueva-km class="px-3.5 py-2 rounded-xl text-sm font-semibold bg-telecab-gold text-telecab-dark shadow-gold">' +
          '<i class="fa-solid fa-plus mr-1.5" aria-hidden="true"></i>Justificar KM</button>'
        : esMenos
        ? '<span class="ml-auto self-center text-xs text-telecab-muted">Tiempo de perjuicio: ' +
          '<b class="text-telecab-text">' + (HorasMin.texto(cuentas.minutosAprobados || 0) || '0 min') + '</b> aprobado · ' +
          '<b class="text-sky-400">' + (HorasMin.texto(cuentas.minutosPendientes || 0) || '0 min') + '</b> pendiente</span>'
        : cuentas.horasAprobadas != null
        ? '<span class="ml-auto self-center text-xs text-telecab-muted">' +
          '<b class="text-emerald-400">' + String(cuentas.horasAprobadas).replace('.', ',') + ' h</b> aprobadas · ' +
          '<b class="text-sky-400">' + String(cuentas.horasPendientes).replace('.', ',') + ' h</b> presuntas</span>'
        : '');
    $('#j-estados').querySelectorAll('[data-estado]').forEach(b =>
      b.addEventListener('click', () => { $('#j-estado').value = b.dataset.estado; cargar(); }));
    const nueva = $('#j-estados').querySelector('[data-nueva-km]');
    if (nueva) nueva.addEventListener('click', nuevaKm);
  }

  function pintarTabs() {
    // «Todas» son las J: la −J va en su pestaña y no suma aquí. En «Por
    // reaprobar», cada pestaña cuenta las que esperan la reaprobación.
    const enReaprobar = $('#j-estado').value === 'reaprobar';
    const cuenta = cod => (enReaprobar && cod !== MENOS_J && cod !== KM ? porReaprobar[cod] : pendientes[cod]) || 0;
    const total = TIPOS.reduce((a, t) => a + cuenta(t.codigo), 0);
    const tab = (cod, txt, n) => {
      const on = tipo === cod;
      return '<button data-tipo="' + cod + '" class="px-3.5 py-2 rounded-xl text-sm font-semibold border transition ' +
        (on ? 'bg-telecab-gold text-telecab-dark border-telecab-gold'
            : 'bg-telecab-card border-telecab-border text-telecab-muted hover:text-telecab-text') + '">' +
        txt + (n > 0 ? ' <span class="ml-1 px-1.5 rounded-full text-[10px] font-bold ' +
          (on ? 'bg-telecab-dark/20 text-telecab-dark' : 'bg-telecab-red text-white') + '">' + n + '</span>' : '') +
        '</button>';
    };
    $('#j-tabs').innerHTML = tab('', 'Todas', total) +
      TIPOS.map(t => tab(t.codigo, t.etiqueta, cuenta(t.codigo))).join('') +
      '<span class="w-px bg-telecab-border mx-1"></span>' + tab(MENOS_J, '−J · Perjuicios', pendientes[MENOS_J] || 0) +
      tab(KM, 'KM · Banco de KM', pendientes[KM] || 0);
    $('#j-tabs').querySelectorAll('[data-tipo]').forEach(b =>
      b.addEventListener('click', () => {
        tipo = b.dataset.tipo;
        // La −J y los KM no tienen reaprobación: se vuelve a sus pendientes.
        if ((tipo === MENOS_J || tipo === KM) && $('#j-estado').value === 'reaprobar') $('#j-estado').value = 'pendiente';
        cargar();
      }));
  }

  function pintarLista() {
    const estado = $('#j-estado').value;
    if (!filas.length) {
      $('#j-lista').innerHTML = '<p class="px-4 py-10 text-center text-sm text-telecab-muted">' +
        (estado === 'pendiente' || estado === 'reaprobar' ? 'Nada pendiente. Al día.' : 'Nada con ese filtro.') + '</p>';
      return;
    }
    if (tipo === MENOS_J) return pintarMenosJ();
    if (tipo === KM) return pintarKm();
    const etqTipo = c => (TIPOS.find(t => t.codigo === c) || {}).etiqueta || c;
    $('#j-lista').innerHTML = filas.map(j =>
      '<div class="px-4 py-3 border-b border-telecab-border/50 flex items-start gap-3' +
        (j.abierta ? ' bg-red-500/[.06] shadow-[inset_3px_0_0_0_rgb(239,68,68)]' : '') +
        '" data-jid="' + esc(j.id) + '">' +
        '<div class="min-w-0 flex-1">' +
          '<div class="flex items-center gap-2 flex-wrap">' +
            '<span class="font-medium text-sm">' + esc(j.conductor) + '</span>' +
            '<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-telecab-card2 text-telecab-text">' + esc(etqTipo(j.tipo)) + '</span>' +
            '<span class="text-[11px] text-telecab-muted">' + fecha(j.dia) + '</span>' +
            (j.horas != null ? '<span class="text-[11px] font-semibold text-sky-400">J ' + String(j.horas).replace('.', ',') + ' h</span>' : '') +
            (j.rehechaEn ? '<span class="text-[10px] px-1.5 py-0.5 rounded-full border border-telecab-border text-telecab-muted">rehecha</span>' : '') +
            (j.cerradaAt ? '<span class="text-[10px] px-1.5 py-0.5 rounded-full border border-telecab-border text-telecab-muted">cerrada</span>' : '') +
            (j.abierta ? '<span class="text-[10px] px-1.5 py-0.5 rounded-full bg-red-500 text-white font-bold">hay que llamar</span>' : '') +
            (j.conMenosJ ? '<span class="text-[10px] px-1.5 py-0.5 rounded-full border border-telecab-border text-telecab-muted" title="Quien lo causó ya tiene su −J por esto">con su −J</span>' : '') +
          '</div>' +
          '<div class="text-xs text-telecab-muted mt-0.5">«' + esc(j.observacion) + '»</div>' +
          '<div class="text-[11px] text-telecab-muted/80 mt-0.5">puesta por <b>' + esc(j.puestaPor || '¿?') + '</b> el ' + hora(j.creadoAt) +
            (j.estado === 'aprobada' ? ' · <span class="text-telecab-green">aprobada por ' + esc(j.aprobadaPor || 'de oficio') + '</span>' : '') +
            (j.estado === 'aprobada' && j.reaprobadoAt ? ' · <span class="text-telecab-green">reaprobada por ' + esc(j.reaprobadaPor || '¿?') + '</span>' : '') +
            (j.porReaprobar ? ' · <span class="text-amber-400">a la espera de la reaprobación</span>' : '') +
            (j.estado === 'rechazada' ? ' · <span class="text-telecab-red">rechazada por ' + esc(j.rechazadaPor || '¿?') +
              ' el ' + hora(j.anuladoAt) +
              (j.anuladoMotivo ? ': «' + esc(j.anuladoMotivo) + '»' : '') + '</span>' : '') +
          '</div>' +
          // LO QUE SE CONTESTÓ al volver a llamar por el rechazo. Es la mitad
          // que faltaba: el motivo lo pone quien rechaza, esto es lo que dijo
          // el conductor cuando se le llamó.
          ((j.respuestas || []).length
            ? '<div class="mt-1.5 space-y-1">' + j.respuestas.map(r =>
                '<div class="text-[11px] text-telecab-text bg-telecab-card2/50 border border-telecab-border rounded-lg px-2 py-1">' +
                  '<i class="fa-solid fa-quote-left text-telecab-gold/60 mr-1 text-[9px]"></i>' + esc(r.comentario) +
                  ' <span class="text-telecab-muted">— ' + esc(r.agente || '¿?') + ', ' + esc(r.hora) + '</span>' +
                '</div>').join('') + '</div>'
            : (j.abierta ? '<div class="text-[11px] text-telecab-red/80 mt-1">Nadie ha apuntado todavía qué dijo el conductor.</div>' : '')) +
          (j.cerradaAt
            ? '<div class="text-[11px] text-telecab-muted mt-1"><i class="fa-solid fa-flag-checkered mr-1"></i>' +
              'Cerrada por <b>' + esc(j.cerradaPor || '¿?') + '</b> el ' + hora(j.cerradaAt) +
              (j.cerradaNota ? ': «' + esc(j.cerradaNota) + '»' : '') + '</div>'
            : '') +
          '<div data-hist></div>' +
        '</div>' +
        '<div class="flex items-center gap-1.5 shrink-0">' +
          '<button data-verhist class="px-2.5 h-8 rounded-lg border border-telecab-border text-telecab-muted text-xs hover:text-telecab-text" ' +
            'title="Cada cambio de esta J: quién, cuándo, desde dónde y qué cambió"><i class="fa-solid fa-clock-rotate-left"></i></button>' +
          (j.tipo === 'companero' && j.estado !== 'rechazada' && !j.conMenosJ
            ? '<button data-menosj class="px-3 h-8 rounded-lg bg-telecab-card2 border border-telecab-border text-telecab-text text-xs font-semibold hover:border-telecab-red hover:text-telecab-red" ' +
                'title="Poner una −J a quien lo causó: constancia de un perjuicio a la empresa">−J a quien lo causó</button>'
            : '') +
          (j.estado === 'pendiente' && apruebo(j.tipo)
            ? '<button data-ok aria-label="' + esc('Aprobar la J de ' + (j.conductor || '')) + '" class="px-3 h-8 rounded-lg bg-telecab-green/15 border border-telecab-green/40 text-telecab-green text-xs font-semibold"><i class="fa-solid fa-check mr-1" aria-hidden="true"></i>Aprobar</button>'
            : '') +
          (j.porReaprobar && reapruebo(j.tipo)
            ? '<button data-reok aria-label="' + esc('Reaprobar la J de ' + (j.conductor || '')) + '" class="px-3 h-8 rounded-lg bg-telecab-green/15 border border-telecab-green/40 text-telecab-green text-xs font-semibold" ' +
                'title="Ya cuenta: con esto queda confirmada"><i class="fa-solid fa-check-double mr-1" aria-hidden="true"></i>Reaprobar</button>'
            : '') +
          // Rechazar: una pendiente, quien la aprueba; una ya aprobada, quien la reaprueba.
          ((j.estado === 'pendiente' && apruebo(j.tipo)) || (j.porReaprobar && reapruebo(j.tipo))
            ? '<button data-no aria-label="' + esc('Rechazar la J de ' + (j.conductor || '')) + '" class="px-3 h-8 rounded-lg bg-telecab-red/10 border border-telecab-red/40 text-telecab-red text-xs font-semibold"><i class="fa-solid fa-xmark mr-1" aria-hidden="true"></i>Rechazar</button>'
            : '') +
          (j.estado === 'rechazada' && !j.rehechaEn
            ? '<button data-rehacer class="px-3 h-8 rounded-lg bg-telecab-gold/15 border border-telecab-gold/40 text-telecab-gold text-xs font-semibold" ' +
                'title="Corrígela y vuelve a mandarla a revisión"><i class="fa-solid fa-pen mr-1"></i>Editar y reenviar</button>'
            : '') +
          (j.estado === 'rechazada' && !j.cerradaAt
            ? '<button data-cerrar class="px-3 h-8 rounded-lg bg-telecab-card2 border border-telecab-border text-telecab-muted text-xs font-semibold" ' +
                'title="Ya se llamó y no hay nada que justificar: deja de pedir llamada"><i class="fa-solid fa-flag-checkered mr-1"></i>Dar por cerrada</button>'
            : '') +
          (j.cerradaAt
            ? '<button data-reabrir class="px-3 h-8 rounded-lg bg-telecab-card2 border border-telecab-border text-telecab-muted text-xs"><i class="fa-solid fa-rotate-left mr-1"></i>Reabrir</button>'
            : '') +
        '</div>' +
      '</div>').join('');

    $('#j-lista').querySelectorAll('[data-jid]').forEach(el => {
      const j = filas.find(x => x.id === el.dataset.jid);
      const liga = (sel, fn) => { const b = el.querySelector(sel); if (b) b.addEventListener('click', () => fn(j, b)); };
      liga('[data-ok]', aprobar);
      liga('[data-reok]', reaprobar);
      liga('[data-no]', rechazar);
      liga('[data-rehacer]', rehacer);
      liga('[data-cerrar]', cerrar);
      liga('[data-reabrir]', reabrir);
      liga('[data-menosj]', menosJDeJ);
      liga('[data-verhist]', () => MenosJ.historial(el.querySelector('[data-hist]'), '/justificantes/api/historial?entidad=j&id=' + encodeURIComponent(j.id)));
    });
  }

  // ── La pestaña de KM (db/268) ─────────────────────────────────────────────
  // Los km fuera de BOLT de un conductor y un día que no cuentan en el banco de
  // KM. Nacen pendientes y solo resta la aprobada; aprueba quien tiene la llave
  // «/justificantes/km». Una aprobada se puede anular después (con motivo).
  function pintarKm() {
    $('#j-lista').innerHTML = filas.map(k =>
      '<div class="px-4 py-3 border-b border-telecab-border/50 flex items-start gap-3" data-kid="' + esc(k.id) + '">' +
        '<div class="min-w-0 flex-1">' +
          '<div class="flex items-center gap-2 flex-wrap">' +
            '<span class="font-medium text-sm">' + esc(k.conductor) + '</span>' +
            '<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-telecab-card2 text-telecab-text">KM</span>' +
            '<span class="text-[11px] text-telecab-muted">' + fecha(k.dia) + '</span>' +
            '<span class="text-[11px] font-semibold text-sky-400">' + esc(kmTxt(k.km)) + '</span>' +
            (k.matricula ? '<span class="text-[11px] text-telecab-muted">' + esc(k.matricula) + '</span>' : '') +
          '</div>' +
          '<div class="text-xs text-telecab-muted mt-0.5">«' + esc(k.motivo) + '»</div>' +
          '<div class="text-[11px] text-telecab-muted/80 mt-0.5">puesta por <b>' + esc(k.puestaPor || '¿?') + '</b> el ' + hora(k.creadoAt) +
            (k.origen === 'banco_km' ? ' · desde el banco de KM' : '') +
            (k.estado === 'aprobada' ? ' · <span class="text-telecab-green">aprobada por ' + esc(k.aprobadaPor || '¿?') + '</span>' : '') +
            (k.estado === 'rechazada' ? ' · <span class="text-telecab-red">' + (k.aprobadoAt ? 'anulada' : 'rechazada') + ' por ' + esc(k.rechazadaPor || '¿?') +
              ' el ' + hora(k.anuladoAt) + (k.anuladoMotivo ? ': «' + esc(k.anuladoMotivo) + '»' : '') + '</span>' : '') +
          '</div>' +
        '</div>' +
        '<div class="flex items-center gap-1.5 shrink-0">' +
          (apruebaKm && k.estado === 'pendiente'
            ? '<button data-ok aria-label="' + esc('Aprobar los km de ' + (k.conductor || '')) + '" class="px-3 h-8 rounded-lg bg-telecab-green/15 border border-telecab-green/40 text-telecab-green text-xs font-semibold"><i class="fa-solid fa-check mr-1" aria-hidden="true"></i>Aprobar</button>' +
              '<button data-no aria-label="' + esc('Rechazar los km de ' + (k.conductor || '')) + '" class="px-3 h-8 rounded-lg bg-telecab-red/10 border border-telecab-red/40 text-telecab-red text-xs font-semibold"><i class="fa-solid fa-xmark mr-1" aria-hidden="true"></i>Rechazar</button>'
            : '') +
          (apruebaKm && k.estado === 'aprobada'
            ? '<button data-no class="px-3 h-8 rounded-lg bg-telecab-card2 border border-telecab-border text-telecab-muted text-xs font-semibold" title="Deja de restar en su banco de KM">Anular</button>'
            : '') +
          (!apruebaKm && k.estado === 'pendiente'
            ? '<span class="text-[11px] text-telecab-muted">a la espera de ser aprobada</span>' : '') +
        '</div>' +
      '</div>').join('');
    $('#j-lista').querySelectorAll('[data-kid]').forEach(el => {
      const k = filas.find(x => x.id === el.dataset.kid);
      const ok = el.querySelector('[data-ok]'), no = el.querySelector('[data-no]');
      if (ok) ok.addEventListener('click', async () => {
        try { await Api.pedir('/justificantes/api/km/' + k.id + '/aprobar', { metodo: 'POST', boton: ok }); cargar(); }
        catch (e) { Dialogo.aviso({ titulo: 'No se ha podido', texto: e.message, tono: 'error' }); }
      });
      if (no) no.addEventListener('click', async () => {
        const anular = k.estado === 'aprobada';
        const v = await Dialogo.formulario((anular ? 'Anular' : 'Rechazar') + ' los km justificados de ' + k.conductor, [
          { id: 'motivo', etiqueta: 'Por qué', tipo: 'texto-largo', obligatorio: true, minimo: 3 },
        ], { textoBoton: anular ? 'Anularla' : 'Rechazarla',
             nota: 'Deja de restar: esos ' + kmTxt(k.km) + ' vuelven a contar en su banco de KM. Queda con tu nombre y el motivo.' });
        if (!v) return;
        const r = await Api.post('/justificantes/api/km/' + k.id + '/rechazar', { motivo: v.motivo }, { aviso: 'No se ha podido' });
        if (r) cargar();
      });
    });
  }

  /** Justificar KM desde aquí: conductor, día, km, coche (si se sabe) y motivo. */
  async function nuevaKm() {
    if (!personas) {
      try {
        const r = await fetch('/justificantes/api/menos-j/personas').then(x => x.json());
        if (r.status !== 'ok') throw new Error(r.msg);
        personas = r.personas || [];
      } catch (e) { return Dialogo.aviso({ titulo: 'No se pudo cargar la plantilla', texto: e.message, tono: 'error' }); }
    }
    const ayer = new Date(Date.now() - 86400000).toLocaleDateString('es-ES', { timeZone: 'Europe/Madrid', day: '2-digit', month: '2-digit', year: 'numeric' });
    const v = await Dialogo.formulario('Justificar KM', [
      { id: 'conductorId', etiqueta: 'Conductor', tipo: 'lista', obligatorio: true, opciones: personas.map(p => ({ valor: String(p.id), texto: p.nombre })) },
      { id: 'dia', etiqueta: 'Día', tipo: 'fecha', obligatorio: true, valor: ayer },
      { id: 'km', etiqueta: 'Km que se justifican', obligatorio: true, marcador: 'p. ej. 28' },
      { id: 'matricula', etiqueta: 'Matrícula (si se sabe)', marcador: '1234ABC' },
      { id: 'motivo', etiqueta: 'Motivo', tipo: 'texto-largo', obligatorio: true, minimo: 3, marcador: 'Llevó el coche al taller, cambio de zona…' },
    ], { textoBoton: 'Apuntar',
         nota: 'Nace pendiente: cuando se apruebe, esos km dejan de contar en su banco de KM de ese día.' });
    if (!v) return;
    const r = await Api.post('/justificantes/api/km', v, { aviso: 'No se ha podido apuntar' });
    if (!r) return;
    Dialogo.hecho('Justificación de KM apuntada');
    $('#j-estado').value = 'pendiente';
    cargar();
  }

  // ── La pestaña −J ─────────────────────────────────────────────────────────
  function pintarMenosJ() {
    $('#j-lista').innerHTML = filas.map(m =>
      '<div class="px-4 py-3 border-b border-telecab-border/50 flex items-start gap-3" data-mid="' + esc(m.id) + '">' +
        '<div class="min-w-0 flex-1">' +
          '<div class="flex items-center gap-2 flex-wrap">' +
            '<span class="font-medium text-sm">' + esc(m.conductor) + '</span>' +
            '<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-telecab-red/15 text-telecab-red">−J</span>' +
            '<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-telecab-card2 text-telecab-text">' + esc(m.etiqueta) + '</span>' +
            '<span class="text-[11px] text-telecab-muted">' + fecha(m.dia) + '</span>' +
            (m.minutos ? '<span class="text-[11px] font-semibold text-telecab-text">costó ' + esc(HorasMin.texto(m.minutos)) + '</span>' : '') +
            (m.companero ? '<span class="text-[11px] text-telecab-muted">perjudicó a <b class="text-telecab-text">' + esc(m.companero) + '</b></span>' : '') +
          '</div>' +
          '<div class="text-xs text-telecab-muted mt-0.5">«' + esc(m.motivo) + '»</div>' +
          '<div class="text-[11px] text-telecab-muted/80 mt-0.5">puesta por <b>' + esc(m.puestaPor || '¿?') + '</b> el ' + hora(m.creadoAt) +
            (m.justificanteId ? ' · desde la J de ' + esc(m.companero || 'su compañero') : '') +
            (m.estado === 'aprobada' ? ' · <span class="text-telecab-green">aprobada por ' + esc(m.aprobadaPor || '¿?') + '</span>' : '') +
            (m.estado === 'rechazada' ? ' · <span class="text-telecab-red">rechazada por ' + esc(m.rechazadaPor || '¿?') +
              ' el ' + hora(m.anuladoAt) + (m.anuladoMotivo ? ': «' + esc(m.anuladoMotivo) + '»' : '') + '</span>' : '') +
          '</div>' +
          '<div data-hist></div>' +
        '</div>' +
        '<div class="flex items-center gap-1.5 shrink-0">' +
          '<button data-verhist class="px-2.5 h-8 rounded-lg border border-telecab-border text-telecab-muted text-xs hover:text-telecab-text" ' +
            'title="Cada cambio de esta −J: quién, cuándo, desde dónde y qué cambió"><i class="fa-solid fa-clock-rotate-left"></i></button>' +
        (m.estado === 'pendiente'
          ? 
              '<button data-ok aria-label="' + esc('Aprobar la −J de ' + (m.conductor || '')) + '" class="px-3 h-8 rounded-lg bg-telecab-green/15 border border-telecab-green/40 text-telecab-green text-xs font-semibold"><i class="fa-solid fa-check mr-1" aria-hidden="true"></i>Aprobar</button>' +
              '<button data-no aria-label="' + esc('Rechazar la −J de ' + (m.conductor || '')) + '" class="px-3 h-8 rounded-lg bg-telecab-red/10 border border-telecab-red/40 text-telecab-red text-xs font-semibold"><i class="fa-solid fa-xmark mr-1" aria-hidden="true"></i>Rechazar</button>'
          : '') +
        '</div>' +
      '</div>').join('');
    $('#j-lista').querySelectorAll('[data-mid]').forEach(el => {
      const m = filas.find(x => x.id === el.dataset.mid);
      el.querySelector('[data-verhist]').addEventListener('click', () =>
        MenosJ.historial(el.querySelector('[data-hist]'), '/justificantes/api/historial?entidad=menos_j&id=' + encodeURIComponent(m.id)));
      const ok = el.querySelector('[data-ok]'), no = el.querySelector('[data-no]');
      if (ok) ok.addEventListener('click', () => aprobarMenosJ(m, ok));
      if (no) no.addEventListener('click', () => rechazarMenosJ(m));
    });
  }

  async function aprobarMenosJ(m, boton) {
    try {
      await Api.pedir('/justificantes/api/menos-j/' + m.id + '/aprobar', { metodo: 'POST', boton });
      cargar();
    } catch (e) { Dialogo.aviso({ titulo: 'No se ha podido', texto: e.message, tono: 'error' }); }
  }

  async function rechazarMenosJ(m) {
    const v = await Dialogo.formulario('Rechazar la −J de ' + m.conductor, [
      { id: 'motivo', etiqueta: 'Por qué se rechaza', tipo: 'texto-largo', obligatorio: true },
    ], { nota: 'Se queda en el libro como rechazada, con tu nombre y el motivo, y no cuenta. ' +
         'Quien la puso (' + (m.puestaPor || '¿?') + ') verá por qué.' });
    if (!v || !String(v.motivo || '').trim()) return;
    try {
      const r = await fetch('/justificantes/api/menos-j/' + m.id + '/rechazar', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ motivo: v.motivo }),
      }).then(x => x.json());
      if (r.status !== 'ok') throw new Error(r.msg);
      cargar();
    } catch (e) { Dialogo.aviso({ titulo: 'No se ha podido', texto: e.message, tono: 'error' }); }
  }

  /** LA −J DESDE LA J DEL PERJUDICADO: la J «Por compañero» de Carlos lleva la
      −J de quien lo causó. Se elige quién; el resto viene de la J. */
  async function menosJDeJ(j) {
    if (!personas) {
      try {
        const r = await fetch('/justificantes/api/menos-j/personas').then(x => x.json());
        if (r.status !== 'ok') throw new Error(r.msg);
        personas = r.personas || [];
      } catch (e) { return Dialogo.aviso({ titulo: 'No se pudo cargar la plantilla', texto: e.message, tono: 'error' }); }
    }
    const r = await MenosJ.poner({
      url: '/justificantes/api/menos-j', dia: j.dia, origen: 'justificante', justificanteId: j.id,
      perjudicado: { id: j.conductorId, nombre: j.conductor }, personas, casuisticas: CASUISTICAS,
      minutos: j.minutos, motivo: j.observacion,
      titulo: '−J a quien perjudicó a ' + j.conductor + ' · ' + fecha(j.dia),
    });
    if (r) cargar();
  }

  async function aprobar(j, boton) {
    try {
      await Api.pedir('/justificantes/api/' + j.id + '/aprobar', { metodo: 'POST', boton });
      // Una J «Por compañero» es justo el caso de la −J: se ofrece en el mismo paso.
      if (j.tipo === 'companero' && !j.conMenosJ && await Dialogo.confirmar({
        titulo: '¿Le pones una −J a quien lo causó?',
        texto: 'La J de ' + j.conductor + ' es «Por compañero». Si un compañero le perjudicó, puedes dejarle una −J ' +
          '(perjuicio a la empresa). No toca horas ni nómina, y queda pendiente de aprobar.',
        si: 'Poner la −J', no: 'Ahora no' })) await menosJDeJ(j);
      cargar();
    } catch (e) { Dialogo.aviso({ titulo: 'No se ha podido', texto: e.message, tono: 'error' }); }
  }

  /** LA REAPROBACIÓN (db/334): la J ya cuenta; con esto queda confirmada. */
  async function reaprobar(j, boton) {
    try {
      await Api.pedir('/justificantes/api/' + j.id + '/reaprobar', { metodo: 'POST', boton });
      cargar();
    } catch (e) { Dialogo.aviso({ titulo: 'No se ha podido', texto: e.message, tono: 'error' }); }
  }

  async function rechazar(j) {
    const v = await Dialogo.formulario('Rechazar la J de ' + j.conductor, [
      { id: 'motivo', etiqueta: 'Por qué se rechaza', tipo: 'texto-largo', obligatorio: true },
    ], { nota: (j.estado === 'aprobada'
           ? 'Ya estaba aprobada y contando: rechazarla la ANULA, sus horas salen de la bitácora y de la nómina, '
           : 'Rechazarla la ANULA: ') + 'ese día vuelve a contar como no justificado, y quien la puso (' +
         (j.puestaPor || '¿?') + ') verá el motivo.' });
    if (!v || !String(v.motivo || '').trim()) return;
    try {
      const r = await fetch('/justificantes/api/' + j.id + '/rechazar', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ motivo: v.motivo }),
      }).then(x => x.json());
      if (r.status !== 'ok') throw new Error(r.msg);
      cargar();
    } catch (e) { Dialogo.aviso({ titulo: 'No se ha podido', texto: e.message, tono: 'error' }); }
  }

  /** EDITAR Y VOLVER A MANDAR A REVISIÓN. Crea una J nueva; la rechazada se
      queda con su motivo y su firma, que es lo que hay que poder consultar. */
  async function rehacer(j) {
    const v = await Dialogo.formulario('Rehacer la J de ' + j.conductor + ' · ' + fecha(j.dia), [
      { id: 'horas', etiqueta: 'Horas que se justifican', tipo: 'horas',
        minutos: j.minutos != null ? j.minutos : HorasMin.deHoras(j.horas) },
      { id: 'tipo', etiqueta: 'De quién es', tipo: 'opciones', valor: j.tipo,
        opciones: TIPOS.map(t => ({ valor: t.codigo, texto: t.etiqueta })) },
      { id: 'observacion', etiqueta: 'Motivo (corregido)', tipo: 'texto-largo',
        obligatorio: true, valor: j.observacion },
    ], { textoBoton: 'Mandar a revisión',
         nota: 'Se rechazó porque: «' + (j.anuladoMotivo || 'sin motivo apuntado') +
           '». Vuelve a nacer PRESUNTA y hay que aprobarla otra vez.' });
    if (!v) return;
    try {
      const r = await fetch('/justificantes/api/' + j.id + '/rehacer', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ horas: v.horas, observacion: v.observacion,
          tipo: (v.tipo && v.tipo.valor) || j.tipo }),
      }).then(x => x.json());
      if (r.status !== 'ok') throw new Error(r.msg);
      cargar();
    } catch (e) { Dialogo.aviso({ titulo: 'No se ha podido', texto: e.message, tono: 'error' }); }
  }

  /** DARLA POR CERRADA: se llamó y no hay nada que justificar. */
  async function cerrar(j) {
    const v = await Dialogo.formulario('Dar por cerrada la J de ' + j.conductor, [
      { id: 'nota', etiqueta: 'Qué pasó', tipo: 'texto-largo', obligatorio: true },
    ], { textoBoton: 'Cerrar el caso',
         nota: 'El día sigue SIN justificar: lo que cambia es que deja de pedir una llamada. ' +
           'Queda en la lista con tu nombre y lo que escribas.' });
    if (!v || !String(v.nota || '').trim()) return;
    try {
      const r = await fetch('/justificantes/api/' + j.id + '/cerrar', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nota: v.nota }),
      }).then(x => x.json());
      if (r.status !== 'ok') throw new Error(r.msg);
      cargar();
    } catch (e) { Dialogo.aviso({ titulo: 'No se ha podido', texto: e.message, tono: 'error' }); }
  }

  async function reabrir(j, boton) {
    try {
      await Api.pedir('/justificantes/api/' + j.id + '/reabrir', { metodo: 'POST', boton });
      cargar();
    } catch (e) { Dialogo.aviso({ titulo: 'No se ha podido', texto: e.message, tono: 'error' }); }
  }

  async function cargar() {
    const estado = $('#j-estado').value;
    const q = new URLSearchParams({ estado });
    if (tipo) q.set('tipo', tipo);
    if ($('#j-desde').value) q.set('desde', $('#j-desde').value);
    if ($('#j-hasta').value) q.set('hasta', $('#j-hasta').value);
    try {
      const r = await fetch('/justificantes/api/cola?' + q).then(x => x.json());
      if (r.status !== 'ok') throw new Error(r.msg || 'Error');
      filas = r.filas; pendientes = r.pendientes || {}; cuentas = r.cuentas || {};
      if (r.porReaprobar) porReaprobar = r.porReaprobar;
      if (r.puede) puede = r.puede;
      if (r.km) apruebaKm = !!r.aprueba;
      pintarEstados(); pintarTabs(); pintarLista();
    } catch (e) {
      $('#j-lista').innerHTML = '<p class="px-4 py-10 text-center text-sm text-telecab-red">' + esc(e.message) + '</p>';
    }
  }

  $('#j-estado').addEventListener('change', cargar);
  $('#j-desde').addEventListener('change', cargar);
  $('#j-hasta').addEventListener('change', cargar);
  $('#j-limpiar').addEventListener('click', () => {
    $('#j-desde').value = ''; $('#j-hasta').value = ''; cargar();
  });

  // Se puede llegar con la pestaña puesta: /justificantes?estado=rechazada, que
  // es a donde apunta la alerta "Justificación rechazada".
  const q0 = new URLSearchParams(location.search);
  if (['pendiente', 'reaprobar', 'aprobada', 'rechazada'].includes(q0.get('estado'))) $('#j-estado').value = q0.get('estado');
  if (q0.get('tipo') === MENOS_J || q0.get('tipo') === KM || TIPOS.some(t => t.codigo === q0.get('tipo'))) tipo = q0.get('tipo');
  if (/^\d{4}-\d{2}-\d{2}$/.test(q0.get('dia') || '')) { $('#j-desde').value = q0.get('dia'); $('#j-hasta').value = q0.get('dia'); }
  cargar();
})();
