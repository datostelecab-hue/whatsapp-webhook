// modules/Conductores/vistas/plantilla.ejs — el JavaScript de esta pantalla, sacado de la vista tal cual
// (FRO-4, 04/11/2026). Lo que le deja el servidor llega por Casa.datos(), del bloque
// <script type="application/json" id="datos-servidor"> de la vista.

(function () {
  const DEL_SERVIDOR = Casa.datos();
  const CAT = DEL_SERVIDOR.catalogos;
  const { fecha, fechaHora, hace, etiqueta, esc } = Listado.fmt;

  const DIAS = ['', 'L', 'M', 'X', 'J', 'V', 'S', 'D'];
  // Lo habitual, para no escribir a mano lo de siempre. La base admite
  // cualquier entero de 1 a 40 (db/130): estas jornadas raras —18, 21, 24, 27,
  // 29— son contratos de verdad de la ETT, no erratas. La lista es la de
  // `conductores.repo` (JORNADAS): aquí no se escribe otra.
  // Las opciones ya vienen con su texto (la 40 se reparte en 40x5 o 40x4: db/229).
  const JORNADAS = DEL_SERVIDOR.jornadas;
  // La jornada que tiene hoy una persona, en el formato del desplegable. Un 40 sin
  // modalidad es 40x5, que es la de por defecto.
  const valorJornadaDe = d => (Number(d.jornada_horas) === 40
    ? `40x${d.jornada_dias || 5}` : String(d.jornada_horas || 40));
  const ROL = DEL_SERVIDOR.rol;
  // Tráfico ve la ficha entera pero solo cambia lo suyo: turno y libranzas.
  const SOLO_OPERATIVO = ROL === 'trafico';
  // ENLAZAR UNA CUENTA FANTASMA MUEVE HORAS de una persona a otra, y las horas
  // son nómina. Lo toca quien tenga la llave —hoy William— y quien abre todo.
  // MIRARLO no: ver que alguien trabajó con una cuenta prestada es información
  // que RRHH necesita para entender su ficha.
  const PERMISOS = DEL_SERVIDOR.permisos;
  // El informe de jornada para el SMAC (módulo 5): su llave.
  const PUEDE_INFORME = ['superadmin', 'desarrollador'].includes(ROL) || (PERMISOS || []).includes('/informe-jornada');
  const PUEDE_FANTASMA = ['superadmin', 'desarrollador'].includes(ROL)
    || PERMISOS.includes('/plantilla/fantasma');
  // LAS VACACIONES LAS APRUEBA UNA SOLA PERSONA (09/10/2026, db/189): Laura
  // Blanco. Quien no tiene la llave las ve, pero no las pone, ni las corrige ni
  // las borra. El candado de verdad está en el servidor; aquí solo no se ofrece.
  const VAC = DEL_SERVIDOR.vacaciones;
  const sinVacaciones = lista => (VAC.puede ? lista : lista.filter(x => x.codigo !== 'vacaciones'));
  const notaVacaciones = VAC.puede ? '' : ` Las vacaciones solo las pone ${VAC.quien || 'quien tiene la llave de aprobarlas'}.`;

  // ── LA FOTO DE LA PERSONA ─────────────────────────────────────────────────
  // El cuadro, la silueta y la subida son el componente `FotoPersona`
  // (public/assets/js/fotoPersona.js), el mismo que usan Seleccion y la ETT.
  // Tráfico ve la foto pero no la cambia: es dato personal.
  function pintarFoto(d, hueco) {
    FotoPersona.pintar(hueco, {
      url: `/plantilla/api/conductor/${d.id}/foto`,
      fotoId: d.foto_id || null,
      nombre: d.nombre_completo,
      puede: !SOLO_OPERATIVO,
      alGuardar: id => { d.foto_id = id; },
    });
  }

  /** Llama a la API y devuelve el JSON, o lanza con el mensaje del servidor. */
  async function api(url, opciones) {
    const r = await fetch(url, opciones);
    const j = await r.json().catch(() => null);
    if (!r.ok || (j && j.status === 'error')) {
      const e = new Error((j && j.msg) || `Error ${r.status}`);
      // El servidor puede decir MÁS que un mensaje: si el fallo es un choque
      // con alguien que ya existe, viene con quién es y en qué situación está.
      if (j && j.conflicto) e.conflicto = j.conflicto;
      // Y si le falta algo para seguir (el motivo de un permiso que se pasa del
      // convenio), lo dice: `conLoQuePide` lo pregunta y reenvía.
      if (j && j.pide) e.pide = j.pide;
      throw e;
    }
    return j;
  }
  const enviar = (url, metodo, cuerpo) => api(url, {
    method: metodo,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cuerpo || {}),
  });
  /** Manda; si el servidor pide algo (un motivo), lo pregunta y lo vuelve a mandar. Cancelar no guarda. */
  async function conLoQuePide(url, metodo, cuerpo) {
    try { return await enviar(url, metodo, cuerpo); }
    catch (e) {
      if (!e.pide) throw e;
      const extra = await Dialogo.loQuePide(e.pide);
      return extra ? enviar(url, metodo, { ...(cuerpo || {}), ...extra }) : null;
    }
  }

  // Estos dos viven en `dialogo.js`: los usa tambien Seleccion, y una copia por
  // pantalla envejece por su cuenta.
  const aISO = Dialogo.aISO;
  const pedirDatos = Dialogo.formulario;

  /** Ejecuta una acción y refresca la ficha y la lista. Errores a la vista. */
  async function hacer(fn) {
    try {
      const r = await fn();
      const id = plantilla.abierto;
      await plantilla.recargar();
      if (id) await plantilla.abrir(id, { historial: false });
      return r;   // lo que contestó el servidor, por si quien llama tiene algo que decir
    } catch (e) {
      alert(e.message);
    }
  }

  // ── EL EXPEDIENTE DE RR. HH. (26/11/2026) ──
  const EXP_AUS = { injustificada: 'injustificadas', justificada: 'justificadas', baja_medica: 'de baja médica', permiso: 'de permiso', pendiente: 'sin revisar' };
  const EXP_SAN = { propuesta: 'Propuesta', abierta: 'Abierta', aprobada: 'Aprobada', en_firma: 'En firma', comunicada: 'Comunicada', descartada: 'Descartada' };
  const eur = n => Number(n || 0).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
  const dmyE = iso => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
  const cap = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');
  function expedienteSeccion(s) {
    const d = s.datos || {};
    const vacio = t => `<p class="text-sm text-telecab-muted">${t}</p>`;
    let cuerpo;
    if (s.error) cuerpo = `<p class="text-sm text-telecab-warn">No se pudo leer: ${esc(s.error)}</p>`;
    else if (s.id === 'vacaciones') {
      cuerpo = `<p class="text-sm">Le quedan <b>${esc(String(d.saldo).replace('.', ','))}</b> días${d.programadas ? ` (${esc(String(d.programadas).replace('.', ','))} ya programados: tras ellos, ${esc(String(d.saldoTras).replace('.', ','))})` : ''}.</p>`;
    } else if (s.id === 'ausencias') {
      const a = Object.entries(d.ausencias || {}).filter(([, n]) => n).map(([k, n]) => `${n} ${EXP_AUS[k] || k}`);
      const b = (d.bajas || []).map(x => `<li>Baja médica del ${esc(dmyE(x.desde))}${x.hasta ? ` al ${esc(dmyE(x.hasta))}` : `, abierta${x.prevista ? ` (prevista hasta el ${esc(dmyE(x.prevista))})` : ''}`}</li>`);
      cuerpo = (a.length ? `<p class="text-sm">Ausencias en 12 meses: ${esc(a.join(', '))}.</p>` : vacio('Sin ausencias en 12 meses.')) +
        (b.length ? `<ul class="text-sm mt-1 list-disc pl-5">${b.join('')}</ul>` : '');
    } else if (s.id === 'permisos') {
      cuerpo = (d.tipos || []).length
        ? `<ul class="text-sm list-disc pl-5">${d.tipos.map(t => `<li>${esc(t.nombre)}: ${esc(String(t.usado))} ${esc(t.unidad || '')}${t.queda != null ? ` (le quedan ${esc(String(t.queda))})` : ''}</li>`).join('')}</ul>`
        : vacio(`Sin permisos en ${esc(String(d.anio || ''))}.`);
    } else if (s.id === 'sanciones') {
      cuerpo = (d.lista || []).length
        ? `<ul class="text-sm space-y-1">${d.lista.map(x => `<li><b>${esc(cap(x.gravedad || ''))}</b> · ${esc(x.falta || '')} · ${esc(dmyE(x.fecha))} · ${esc(EXP_SAN[x.estado] || x.estado)}${x.medida ? ` · ${esc(x.medida)}${x.dias ? ` (${x.dias} días)` : ''}` : ''}${x.suspension_desde ? ` · suspensión del ${esc(dmyE(x.suspension_desde))} al ${esc(dmyE(x.suspension_hasta))}` : ''}</li>`).join('')}</ul>`
        : vacio('Sin faltas ni sanciones.');
    } else if (s.id === 'multas') {
      // Las multas atribuidas (ítem 9 con el 10, db/313): número, importe y cada una por fecha.
      cuerpo = (d.lista || []).length
        ? `<p class="text-sm">${esc(String(d.numero))} ${d.numero === 1 ? 'multa' : 'multas'}, ${esc(eur(d.importe))} en total.</p>
           <ul class="text-sm space-y-1 mt-1">${d.lista.map(x => `<li>${esc(dmyE(x.infraccion))} · ${esc(x.organismo)} · ${esc(x.matricula)} · ${esc(eur(x.importe))}${x.resultado === 'descarte' ? ' · por descarte' : ''}</li>`).join('')}</ul>`
        : vacio('Sin multas.');
    } else if (s.id === 'firmas') {
      cuerpo = (d.lista || []).length
        ? `<ul class="text-sm space-y-1">${d.lista.map(x => `<li>${esc(x.titulo || x.tipo)} · ${esc(x.estado)} · ${esc(dmyE(x.enviado || x.creado))}</li>`).join('')}</ul>`
        : vacio('Ninguna carta ni documento a firma.');
    } else if (s.id === 'comunicados') {
      cuerpo = (d.lista || []).length
        ? `<ul class="text-sm space-y-1">${d.lista.map(x => `<li>${esc(x.titulo)} · ${esc(dmyE(x.dia))} · ${x.leido ? `leído el ${esc(dmyE(x.leido))}` : '<span class="text-telecab-warn">sin leer</span>'}</li>`).join('')}</ul>`
        : vacio('Ningún comunicado.');
    } else if (s.id === 'nomina') {
      const filaMes = m => {
        const p = m.proforma;
        const partes = [
          p ? `bruto ${esc(eur(p.bruto))} · líquido ${esc(eur(p.liquido))} · ${esc(String(p.dias))} días cotizados${p.it ? ` · IT ${esc(eur(p.it))}` : ''}` : '<span class="text-telecab-muted">sin proforma</span>',
          m.variables.lineas.length ? `variables: ${m.variables.lineas.map(l => `${esc(l.concepto)} ${esc(l.nombre)} ${esc(eur(l.importe * (l.tipo === 'deduccion' ? -1 : 1)))}`).join(', ')}` : '',
          m.descuentos.length ? `descontado: ${m.descuentos.map(x => `${esc(x.etiqueta)} ${esc(eur(x.importe))}`).join(', ')}` : '',
        ].filter(Boolean);
        return `<li><b>${esc(cap(m.mes))}</b>: ${partes.join(' · ')}</li>`;
      };
      cuerpo = (d.meses || []).length ? `<ul class="text-sm space-y-1">${d.meses.map(filaMes).join('')}</ul>` : vacio('Sin datos de nómina todavía.');
    } else if (s.id === 'sms') {
      cuerpo = (d.lista || []).length
        ? `<ul class="text-sm space-y-1">${d.lista.map(x => `<li>${esc(x.asunto)} · ${esc(dmyE(x.dia))} · ${x.error ? `<span class="text-telecab-red">${esc(x.error)}</span>` : esc(x.estado_texto || 'enviado')}${x.abierto ? ` · abierto el ${esc(dmyE(x.abierto))}` : ''}${x.certificado_adjunto_id ? ` · <a class="text-telecab-gold hover:underline" href="/adjuntos/${encodeURIComponent(x.certificado_adjunto_id)}/fichero" target="_blank" rel="noopener">certificado</a>` : ''}</li>`).join('')}</ul>`
        : vacio('Ningún SMS certificado.');
    } else if (s.id === 'descuentos') {
      cuerpo = (d.lista || []).length
        ? `<ul class="text-sm space-y-1">${d.lista.map(x => `<li>${esc(x.motivo || x.origen)} · ${esc(eur(x.importe))}${x.saldo && x.saldo !== x.importe ? ` (quedan ${esc(eur(x.saldo))})` : ''} · ${esc(x.estado)} · nómina ${esc(x.periodo)}</li>`).join('')}</ul>`
        : vacio('Sin descuentos en nómina.');
    } else if (s.id === 'finiquito') {
      cuerpo = (d.lista || []).length
        ? `<ul class="text-sm space-y-1">${d.lista.map(x => `<li>Baja del ${esc(dmyE(x.fecha_baja))} · ${esc(x.estado)}${x.enviado ? ` · enviado el ${esc(dmyE(x.enviado))}` : x.aprobado ? ` · aprobado el ${esc(dmyE(x.aprobado))}` : ''}</li>`).join('')}</ul>`
        : vacio('Sin finiquito.');
    } else if (s.id === 'comunicaciones') {
      // Todo lo que se le ha comunicado, por fechas (firmas, comunicados y SMS certificados).
      cuerpo = (d.lista || []).length
        ? `<ul class="text-sm space-y-1">${d.lista.map(x => `<li><span class="tabular-nums text-telecab-muted">${esc(dmyE(x.dia)) || '—'}</span> · <b>${esc(x.canal)}</b> · ${esc(x.que || '')} · ${x.aviso ? `<span class="text-telecab-warn">${esc(x.como)}</span>` : esc(x.como)}${x.certificado ? ` · <a class="text-telecab-gold hover:underline" href="/adjuntos/${encodeURIComponent(x.certificado)}/fichero" target="_blank" rel="noopener">certificado</a>` : ''}</li>`).join('')}</ul>`
        : vacio('No se le ha mandado nada todavía.');
    } else if (s.id === 'efectivo') {
      cuerpo = d.pendiente == null ? vacio('Sin cuenta en Recaudación.')
        : `<p class="text-sm">${d.pendiente > 0.005 ? `Debe <b class="text-telecab-red">${esc(eur(d.pendiente))}</b> de efectivo.` : 'Al día con el efectivo.'}</p>`;
    } else cuerpo = '';
    return `<section class="py-3 border-t border-telecab-border first:border-t-0">
      <div class="flex items-center gap-2 mb-1"><h4 class="text-sm font-semibold text-telecab-text">${esc(s.titulo)}</h4>
        ${s.enlace ? `<a href="${esc(s.enlace)}" class="ml-auto text-xs text-telecab-gold hover:underline">Abrir</a>` : ''}</div>${cuerpo}</section>`;
  }
  function expedienteHtml(r) {
    if (!r.secciones.length) return '<p class="text-sm text-telecab-muted">No tienes acceso a ninguna parte del expediente de RR. HH.</p>';
    return r.secciones.map(expedienteSeccion).join('') +
      (r.ocultas ? `<p class="text-xs text-telecab-muted mt-2">${r.ocultas} ${r.ocultas === 1 ? 'parte no se enseña' : 'partes no se enseñan'}: son de módulos a los que no tienes acceso.</p>` : '');
  }

  /** Enlaza en bloque todas las cuentas de BOLT que casan por teléfono (1:1). */
  async function autoEnlazarBolt() {
    const ok = await Dialogo.confirmar({
      titulo: 'Enlazar BOLT automáticamente', si: 'Enlazar', no: 'Cancelar',
      html: '<p>Enlaza de un tirón todas las cuentas de BOLT cuyo <b>teléfono</b> coincide con una persona — incluidas las cuentas <b>viejas</b> de gente que ya tiene otra, para que sus horas se junten en la bitácora. Lo que no case se listará para resolver a mano.</p>',
    });
    if (!ok) return;
    let r;
    try { r = await enviar('/plantilla/api/bolt-auto', 'POST', {}); }
    catch (e) { alert(e.message); return; }
    await plantilla.recargar();
    const pend = r.pendientes || [];
    const dud = r.dudosas || [];
    const lista = pend.length
      ? '<ul class="list-disc pl-5" style="max-height:30vh;overflow:auto">' +
        pend.map(p => `<li>${esc(p.quien)}${p.es_ett ? ' <span class="text-telecab-violet">ETT</span>' : ''}${p.telefono ? '' : ' · <span class="text-telecab-warn">sin teléfono</span>'}</li>`).join('') + '</ul>'
      : '';
    // Mismo teléfono pero OTRO nombre: puede ser un número reutilizado por otra
    // persona. Nunca se enlaza en automático; se enseña para decidir a mano.
    const listaDud = dud.length
      ? '<ul class="list-disc pl-5" style="max-height:30vh;overflow:auto">' +
        dud.map(d => `<li>La cuenta «${esc(d.nombre_en_bolt || '?')}» tiene el teléfono de <b>${esc(d.quien)}</b></li>`).join('') + '</ul>'
      : '';
    const total = (r.enlazadas || 0) + (r.hermanas || 0);
    await Dialogo.aviso({
      titulo: `Enlazadas ${total} cuenta(s) de BOLT`,
      tono: (pend.length || dud.length) ? 'aviso' : 'info',
      html: `<p><b>${r.enlazadas}</b> cuenta(s) enlazadas por teléfono` +
        (r.hermanas ? ` y <b>${r.hermanas}</b> cuenta(s) viejas unidas a su dueño (sus horas ya suman en la bitácora)` : '') + '.</p>' +
        (dud.length
          ? `<p class="mt-2"><b>${dud.length}</b> cuenta(s) con el mismo teléfono pero <b>otro nombre</b> — revísalas a mano antes de enlazar:</p>${listaDud}`
          : '') +
        (pend.length
          ? `<p class="mt-2"><b>${pend.length}</b> siguen sin cuenta de BOLT — enlázalos a mano o dales de alta en BOLT:</p>${lista}`
          : '<p class="mt-2">Ya no queda nadie sin cuenta de BOLT.</p>'),
    });
  }

  // El NAF se escribe provincia/número/control, que es como viene en los papeles
  // de la Seguridad Social. En la base va seguido: 280382817059 → 28/03828170/59.
  const naf = v => {
    const d = String(v || '').replace(/\D/g, '');
    return d.length === 12 ? `${d.slice(0, 2)}/${d.slice(2, 10)}/${d.slice(10)}` : String(v || '');
  };

  // Color de cada situación. El código va en la base; esto es solo cómo se ve.
  // EL PORTAL DE CONDUCTORES (db/333, 18/12/2026): cómo está cada uno de alta.
  // Camilo: «los que estén de alta, sí o sí, tienen que estar en el portal». Lo
  // calcula modules/Portal/canal.service.js (estadoPortal).
  const PORTAL = {
    avisos: { texto: 'Con avisos', tono: 'green', ayuda: 'Ha entrado y le llegan los avisos de sus turnos al móvil' },
    sin_avisos: { texto: 'Sin avisos', tono: 'warn', ayuda: 'Entra en el portal pero no ha activado los avisos en el móvil' },
    sin_entrar: { texto: 'Sin entrar', tono: 'red', ayuda: 'No tiene la sesión del portal abierta en ningún móvil' },
    no_puede: { texto: 'No puede entrar', tono: 'red', ayuda: 'Le falta el DNI o el correo en la ficha: sin ellos no le llega el código' },
  };
  const textoPortal = f => {
    const p = f.portal;
    if (!p || !PORTAL[p.estado]) return '';
    return PORTAL[p.estado].texto + (p.falta ? ` (falta ${p.falta})` : '') + (p.soloPortal ? ' · solo portal' : '');
  };
  const pintaPortal = f => {
    const p = f.portal;
    if (!p || !PORTAL[p.estado]) return '<span class="text-telecab-muted">—</span>';
    const d = PORTAL[p.estado];
    const ayuda = d.ayuda + (p.ultima ? `. Última vez: ${fechaHora(p.ultima)}` : '')
      + (p.soloPortal ? '. Entró desde el 18/12/2026: los turnos solo le llegan por el portal y el WhatsApp no le atiende' : '');
    return `<span title="${esc(ayuda)}">${etiqueta(d.texto + (p.falta ? ' · ' + p.falta : ''), d.tono)}</span>`
      + (p.soloPortal ? ' <span class="text-[10px] px-1.5 py-0.5 rounded bg-telecab-azul/15 text-telecab-azul border border-telecab-azul/30" title="Los turnos solo le llegan por el portal">Solo portal</span>' : '');
  };

  const tonoSituacion = c => ({
    activo: 'green', vacaciones: 'gold', baja_medica: 'warn',
    permiso: 'violet', asuntos_propios: 'azul', excedencia: 'muted', baja_empresa: 'red',
    nacimiento: 'azul',
  }[c] || 'muted');

  // Lo que le falta a una ficha, en corto y con su aviso.
  //
  // A quien está de baja no se le pone el tic verde: su ficha no está completa,
  // es que ya no se le exige nada. Un tic verde ahí diría que está en orden.
  const faltan = f => f.empleo_vigente === false
    ? '<span class="text-telecab-muted" title="Ya no está en la empresa">—</span>'
    : !f.faltan.length
      ? '<span class="text-telecab-green" title="Ficha completa"><i class="fa-solid fa-check"></i></span>'
      : `<span class="text-telecab-warn" title="${esc(f.faltan.join(', '))}">
           <i class="fa-solid fa-triangle-exclamation"></i> ${f.faltan.length}</span>`;

  // ---------- acciones de la ficha ----------

  // QUÉ PERMISO ES (14/10/2026), con los tipos del convenio. Los de asuntos
  // propios ya no salen aquí: desde el 29/10/2026 son su propia situación, con
  // su banco aparte en Vacaciones. Devuelve el código, 'OTRO', o null si se cancela.
  // Con lo que da cada uno según el convenio (módulo 1): «Matrimonio · 15 días naturales…».
  const opcionesPermiso = () => (CAT.tiposPermiso || []).map(x => ({ valor: x.codigo, texto: x.regla ? `${x.etiqueta} · ${x.regla}` : x.etiqueta }))
    .concat([{ valor: 'OTRO', texto: 'Otro (ninguno de estos)' }]);
  const NOTA_PERMISO = 'Los permisos no tocan las vacaciones. Si son asuntos propios, cancela y elige la situación «Asuntos propios»: restan de su banco de asuntos propios.';
  const tipoPermisoTxt = c => ((CAT.tiposPermiso || []).find(x => x.codigo === c) || {}).etiqueta || '';
  async function pedirTipoPermiso(valor) {
    const v = await pedirDatos('¿Qué permiso es?', [
      { id: 'tipoPermiso', etiqueta: 'Tipo de permiso', tipo: 'lista', obligatorio: true, valor: valor || '',
        opciones: opcionesPermiso(), buscador: { tope: 20 } },
    ], { textoBoton: 'Seguir', nota: NOTA_PERMISO });
    return v ? v.tipoPermiso : null;
  }

  // LOS DOS DÍAS QUE LIBRA EN SUS VACACIONES (06/11/2026, db/233). Camilo: «sí o
  // sí tienen que ser dos días obligatoriamente … solo es por el periodo de
  // vacaciones: cuando vuelva debe de tener de nuevo los días de libranza que le
  // pone el planificador». Se proponen los del planificador (si son dos o
  // menos) y se eligen a mano. Devuelve [n, n], o null si se cancela.
  const DIA_NOMBRE = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
  const nombresLibra = l => { const n = (l || []).map(x => DIA_NOMBRE[x - 1]).filter(Boolean); return n.length > 1 ? n.slice(0, -1).join(', ') + ' y ' + n.at(-1) : (n[0] || ''); };
  // Desde el 17/12/2026 (db/332) de 2 a 6: «muchos libran más de 2».
  const NOTA_LIBRA = 'De 2 a 6 días: los que libre de verdad. Solo valen para estas vacaciones: esos días no cuentan como vacaciones y, al volver, libra lo que diga el planificador.';
  async function pedirLibranzas(d, desde) {
    let sug = { propuestos: [], texto: '' };
    try {
      const j = await api(`/plantilla/api/conductor/${d.id}/libranzas${desde ? '?desde=' + encodeURIComponent(desde) : ''}`);
      if (j && j.libranzas) sug = j.libranzas;
    } catch (e) { /* sin propuesta: se eligen igual */ }
    const v = await pedirDatos(`Qué días libra ${d.nombre_completo} en sus vacaciones`, [
      { id: 'libraDias', etiqueta: 'Libra', tipo: 'semana', entre: [2, 6], valor: sug.propuestos || [], ayuda: sug.texto || '' },
    ], { textoBoton: 'Poner las vacaciones', nota: NOTA_LIBRA });
    return v ? v.libraDias : null;
  }

  async function accionSituacion(d) {
    const v = await pedirDatos(`Cambiar la situación de ${d.nombre_completo}`, [
      { id: 'estado', etiqueta: 'Situación', tipo: 'lista', valor: d.situacion,
        opciones: sinVacaciones(CAT.situaciones || []).map(x => ({ valor: x.codigo, texto: x.etiqueta })) },
      { id: 'desde', etiqueta: 'Desde', tipo: 'fecha', valor: fecha(new Date()),
        ayuda: 'Se cierra la situación anterior el día antes.' },
      { id: 'hastaPrevisto', etiqueta: 'Último día fuera', tipo: 'fecha',
        ayuda: 'El último día que NO viene; al siguiente vuelve al cuadrante solo. Puede ser el mismo '
             + 'que el de inicio: un parte de un día se pone del 08 al 08. OBLIGATORIO en vacaciones y '
             + 'permisos. En una baja médica, si el parte dice hasta cuándo, ponlo; si no se sabe, '
             + 'déjalo vacío y sigue abierta hasta el alta.' },
      { id: 'motivo', etiqueta: 'Motivo', tipo: 'texto-largo' },
    ], { nota: 'Una ausencia NO le quita su plaza: el coche sigue siendo suyo. '
         + '"Baja en la empresa" sí: esa cierra su contrato.' + notaVacaciones });
    if (!v) return;

    // Se avisa AQUÍ y no después del viaje al servidor: el que la pone es quien
    // sabe la fecha, y volver a abrir el formulario con todo escrito molesta.
    const cat = (CAT.situaciones || []).find(x => x.codigo === v.estado);
    if (cat && cat.fin_previsible && !v.hastaPrevisto) {
      await Dialogo.aviso({
        titulo: 'Falta la fecha de vuelta',
        texto: `Unas ${cat.etiqueta.toLowerCase()} sin fecha de vuelta no terminan nunca: esa persona `
             + 'desaparecería del cuadrante indefinidamente. Pon cuándo se le espera de vuelta.',
        tono: 'aviso',
      });
      return accionSituacion(d);
    }

    // "Baja en la empresa" está en esta lista porque es donde se busca, pero no
    // es una situación en la que se esté: es el final del contrato. Así que
    // elegirla hace EXACTAMENTE lo que el botón de dar de baja, con la misma
    // confirmación y con la fecha que se acaba de poner en "Desde".
    //
    // Antes escribía un estado y ya: la ficha decía "Baja en la empresa" y el
    // contrato seguía abierto, así que el resto del sistema seguía contando con
    // esa persona.
    const elegida = (CAT.situaciones || []).find(x => x.codigo === v.estado);
    if (elegida && elegida.es_fin_contrato) {
      if (!await confirmarBaja(d, v.desde)) return;
      return darDeBaja(d, v.desde, v.motivo);
    }

    if (v.estado === 'permiso') {
      const t = await pedirTipoPermiso();
      if (t === null) return;
      v.tipoPermiso = t;
    }
    if (v.estado === 'vacaciones') {
      const l = await pedirLibranzas(d, v.desde);
      if (!l) return;
      v.libraDias = l;
    }

    // Una ausencia no cierra su asignación, así que aquí no se toca nada del
    // coche. Está decidido en el esquema y esto solo lo respeta.
    await hacer(() => conLoQuePide(`/plantilla/api/conductor/${d.id}/situacion`, 'POST', v));
  }

  /**
   * AÑADE un tramo de ausencia sin tocar lo que ya hay. Para las vacaciones
   * partidas: 13 días este mes y 3 en noviembre.
   */
  async function anadirAusencia(d) {
    const aus = sinVacaciones((CAT.situaciones || []).filter(x => x.es_ausencia && !x.es_fin_contrato));
    const v = await pedirDatos(`Añadir un tramo a ${d.nombre_completo}`, [
      { id: 'estado', etiqueta: 'Situación', tipo: 'lista', valor: (aus[0] || {}).codigo,
        opciones: aus.map(x => ({ valor: x.codigo, texto: x.etiqueta })) },
      { id: 'desde', etiqueta: 'Desde', tipo: 'fecha' },
      { id: 'hasta', etiqueta: 'Hasta', tipo: 'fecha',
        ayuda: 'El último día fuera. Al siguiente vuelve al cuadrante solo.' },
      { id: 'motivo', etiqueta: 'Motivo', tipo: 'texto-largo' },
    ], { nota: 'Esto NO cambia su situación de hoy: solo apunta ese tramo en su historial. '
             + (VAC.puede ? 'Es lo que se usa para las vacaciones partidas.' : notaVacaciones.trim()) });
    if (!v) return;
    const cat = (CAT.situaciones || []).find(x => x.codigo === v.estado);
    if (cat && cat.fin_previsible && !v.hasta) {
      await Dialogo.aviso({ titulo: 'Falta la fecha de vuelta', tono: 'aviso',
        texto: `Unas ${cat.etiqueta.toLowerCase()} sin fecha de vuelta no terminan nunca: `
             + 'esa persona desaparecería del cuadrante.' });
      return anadirAusencia(d);
    }
    if (v.estado === 'permiso') {
      const t = await pedirTipoPermiso();
      if (t === null) return;
      v.tipoPermiso = t;
    }
    if (v.estado === 'vacaciones') {
      const l = await pedirLibranzas(d, v.desde);
      if (!l) return;
      v.libraDias = l;
    }
    await hacer(() => conLoQuePide(`/plantilla/api/conductor/${d.id}/ausencia`, 'POST', v));
  }

  // Las vacaciones aprobadas solo se cambian a futuro (16/10/2026). El día de
  // cada fecha, como lo pinta `fecha()`: en hora de aquí.
  const diaLocal = v => { const d = new Date(v), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
  const hoyLocal = () => diaLocal(new Date());
  const vacPasadas = f => !!f.hasta && diaLocal(f.hasta) < hoyLocal();
  const vacEmpezadas = f => diaLocal(f.desde) <= hoyLocal();

  /**
   * CORRIGE una ausencia que ya está puesta. No es lo mismo que cambiar la
   * situación: aquella abre una nueva desde hoy y cierra la anterior —lo
   * correcto cuando alguien vuelve antes o se pone malo—; esta toca la fila que
   * hay, que es lo que hace falta cuando la fecha se metió mal.
   */
  async function editarAusencia(fila, d) {
    const cat = (CAT.situaciones || []).find(x => x.codigo === fila.estado) || {};
    const v = await pedirDatos(`Corregir: ${cat.etiqueta || fila.estado}`, [
      { id: 'desde', etiqueta: 'Desde', tipo: 'fecha', valor: fecha(fila.desde) },
      { id: 'hasta', etiqueta: cat.fin_previsible ? 'Vuelve el' : 'Hasta', tipo: 'fecha',
        valor: fila.hasta ? fecha(fila.hasta) : '',
        ayuda: cat.fin_previsible
          ? 'Obligatoria: el día que vuelve al cuadrante. Sin ella la ausencia no termina nunca.'
          : 'Vacía mientras siga de baja. Se rellena el día del alta.' },
      { id: 'motivo', etiqueta: 'Motivo', tipo: 'texto-largo', valor: fila.motivo || '' },
    ].concat(fila.estado === 'permiso' ? [
      { id: 'tipoPermiso', etiqueta: 'Tipo de permiso', tipo: 'lista', obligatorio: true,
        valor: fila.leave_type_code || 'OTRO', opciones: opcionesPermiso(), buscador: { tope: 20 }, ayuda: NOTA_PERMISO },
    ] : []).concat(fila.estado === 'vacaciones' && (!vacEmpezadas(fila) || !(fila.libra_dias || []).length) ? [
      // Los días que libra (db/233; de 2 a 6 desde db/332), mientras no hayan empezado.
      { id: 'libraDias', etiqueta: 'Libra en estas vacaciones', tipo: 'semana', entre: [2, 6],
        valor: (fila.libra_dias || []).map(Number), ayuda: NOTA_LIBRA },
    ] : []), { nota: fila.estado === 'vacaciones'
               ? (vacEmpezadas(fila)
                  ? `Empezaron el ${fecha(fila.desde)}: ese día ya pasó y se queda. Solo se puede cambiar la vuelta (como pronto, hoy).`
                  : 'Unas vacaciones aprobadas solo se mueven a días que aún no han llegado: como pronto, desde mañana.')
               : 'Esto CORRIGE este tramo, no abre uno nuevo. Si lo que pasa es que vuelve antes de tiempo, '
                 + 'usa "Cambiar situación" y ponlo activo desde el día que vuelve.' });
    if (!v) return;
    if (cat.fin_previsible && !v.hasta) {
      await Dialogo.aviso({ titulo: 'Falta la fecha de vuelta', tono: 'aviso',
        texto: `Unas ${String(cat.etiqueta || fila.estado).toLowerCase()} sin fecha de vuelta no terminan nunca: `
             + 'esa persona desaparecería del cuadrante.' });
      return editarAusencia(fila, d);
    }
    await hacer(() => conLoQuePide(`/plantilla/api/conductor/${d.id}/situacion/${fila.id}`, 'PUT', v));
  }

  /** Borra una ausencia entera: la que se metió por error y NO llegó a pasar. */
  async function borrarAusencia(fila, d) {
    const cat = (CAT.situaciones || []).find(x => x.codigo === fila.estado) || {};
    const f = x => (x ? fecha(x) : 'sin fin');
    const ok = await Dialogo.confirmar({
      titulo: '¿Borrar este tramo del historial?',
      texto: `${cat.etiqueta || fila.estado}, del ${f(fila.desde)} al ${f(fila.hasta)}.\n\n`
           + 'Solo para lo que se metió por error. Si de verdad estuvo ausente, corrige las fechas '
           + 'en vez de borrarlo: el historial es lo que explica sus horas de esos días.',
      si: 'Sí, borrar', no: 'Cancelar', tono: 'peligro',
    });
    if (!ok) return;
    await hacer(() => enviar(`/plantilla/api/conductor/${d.id}/situacion/${fila.id}`, 'DELETE'));
  }

  // EL TURNO Y LAS LIBRANZAS NO SE EDITAN DESDE LA PLANTILLA.
  //
  // Aquí había dos formularios —"Cambiar el turno" y "Libranzas"— y los dos
  // creaban una segunda verdad: el turno de alguien es el de su PLAZA y sus
  // libranzas son el descanso de su COCHE, las dos cosas del planificador. Lo
  // que se escribiera aquí lo pisaba el cuadrante al día siguiente, y mientras
  // tanto la ficha y el tablero decían cosas distintas de la misma persona.
  //
  // Se cambian donde viven: en el planificador.
  //
  // SALVO QUIEN AÚN NO TIENE PLAZA (25/11/2026). Camilo: «si no está planificado
  // pero ya contratado, al darle en editar datos, no me sale para editarle los
  // días de libranza». Quien está contratado y todavía no ocupa ninguna plaza
  // no tiene cuadrante que le diga qué días libra: lo apuntado (al darle de
  // alta o aquí) es lo único que hay, y es lo que imprime la ficha de alta. En
  // cuanto el planificador le da una plaza, manda su plaza y esto deja de salir.
  const LETRA_DIA = { L: 1, M: 2, X: 3, J: 4, V: 5, S: 6, D: 7 };
  const diasDe = d => String(d.libranzas || '').split(/\s+/).map(l => LETRA_DIA[l]).filter(Boolean);
  const libranzaEditable = d => !!d.empleo_vigente && !(Number(d.plazas_abiertas) > 0);
  const AYUDA_LIBRANZA = 'Aún no tiene plaza en el planificador: estos son los días que libra hasta que la tenga. '
    + 'Cuando el planificador le dé una plaza, mandan los de su plaza.';
  const mismosDias = (a, b) => [...a].sort().join(' ') === [...b].sort().join(' ');

  async function accionLibranzas(d) {
    const antes = diasDe(d);
    const v = await pedirDatos(`Días que libra ${d.nombre_completo}`, [
      { id: 'dias', etiqueta: 'Días que libra', tipo: 'semana', valor: antes, ayuda: AYUDA_LIBRANZA },
    ], { nota: 'Queda registrado con tu nombre y la hora.' });
    if (!v) return;
    const dias = (v.dias || []).map(Number);
    if (mismosDias(dias, antes)) return;
    await hacer(() => enviar(`/plantilla/api/conductor/${d.id}/libranza`, 'POST', { dias }));
  }

  async function accionTelefono(d) {
    const v = await pedirDatos(`Teléfono de ${d.nombre_completo}`, [
      { id: 'e164', etiqueta: 'Número', valor: d.telefono || '+34', marcador: '+34600000000' },
    ], { nota: 'Pasa a ser el principal y el anterior se archiva. Es el número con el que el bot le escribe.' });
    if (!v) return;
    await hacer(() => enviar(`/plantilla/api/conductor/${d.id}/telefono`, 'POST', v));
  }

  /**
   * Suelta una cuenta de BOLT mal enlazada. Pasa cuando dos personas se parecen de
   * nombre y se cruzan los teléfonos: la cuenta acaba en la ficha equivocada y le
   * imputa las horas a quien no es. La cuenta NO se borra: vuelve a estar libre.
   */
  async function accionSoltarBolt(d) {
    const cuentas = (d.cuentas || []).filter(c => c.id);
    if (!cuentas.length) {
      return Dialogo.aviso({ titulo: 'Sin cuenta enlazada', texto: 'Esta persona no tiene ninguna cuenta que soltar.' });
    }
    let cuenta = cuentas[0];
    if (cuentas.length > 1) {
      const v = await Dialogo.elegir({
        titulo: 'Qué cuenta se suelta',
        texto: 'Tiene más de una cuenta enlazada.',
        opciones: cuentas.map(c => ({
          texto: `${c.externo_nombre || '(sin nombre)'} · ${String(c.sistema || '').toUpperCase()}`,
          valor: String(c.id),
        })),
      });
      if (!v) return;
      cuenta = cuentas.find(c => String(c.id) === String(v));
    }
    const ok = await Dialogo.confirmar({
      titulo: 'Soltar la cuenta de BOLT', si: 'Soltar', no: 'Cancelar', tono: 'aviso',
      html: `
        <div class="rounded-xl border border-telecab-border bg-telecab-card2 p-3 text-sm">
          <p class="font-semibold">${esc(cuenta.externo_nombre || '(sin nombre en BOLT)')}</p>
          <p class="tabular-nums text-telecab-muted">${esc(cuenta.externo_id || '')}</p>
        </div>
        <p>Se suelta de <b>${esc(d.nombre_completo)}</b>. La cuenta <b>no se borra</b>:
           vuelve a la lista de libres para enlazarla con quien de verdad sea.</p>`,
    });
    if (!ok) return;
    await hacer(() => enviar(`/plantilla/api/conductor/${d.id}/bolt/${cuenta.id}`, 'DELETE'));
  }

  // ── CUENTAS FANTASMA ───────────────────────────────────────────────────────
  // A alguien le suspenden su cuenta y Tráfico le presta la de otro para que no
  // se quede en tierra. Sus horas se las quedaba la cuenta; aquí se dice de
  // quién son de verdad, y desde cuándo hasta cuándo.

  /**
   * El `User-Agent` en una palabra. No hace falta más: lo que se quiere saber
   * es si fue desde el ordenador de la oficina o desde el teléfono.
   */
  function dispositivo(ua) {
    const t = String(ua || '');
    if (!t) return '<span class="text-telecab-muted">—</span>';
    const movil = /Android|iPhone|iPad|Mobile/i.test(t);
    const nav = /Edg\//.test(t) ? 'Edge' : /Chrome\//.test(t) ? 'Chrome'
      : /Firefox\//.test(t) ? 'Firefox' : /Safari\//.test(t) ? 'Safari' : 'otro';
    const so = /Windows/i.test(t) ? 'Windows' : /Android/i.test(t) ? 'Android'
      : /iPhone|iPad|Mac OS/i.test(t) ? 'Apple' : /Linux/i.test(t) ? 'Linux' : '';
    return `<span title="${esc(t)}"><i class="fa-solid ${movil ? 'fa-mobile-screen' : 'fa-desktop'} mr-1 text-telecab-muted"></i>` +
      `${esc(nav)}${so ? ' · ' + esc(so) : ''}</span>`;
  }

  /** Lo que cambió, en una línea. El JSON crudo no lo lee nadie. */
  function detalleLibro(d) {
    if (!d) return '';
    if (d.antes && d.despues) {
      const f = x => `${x.desde || '?'} → ${x.hasta || 'sin cerrar'}`;
      return `<span class="text-telecab-muted">${esc(f(d.antes))}</span> ` +
        `<i class="fa-solid fa-arrow-right mx-1 text-telecab-muted"></i>` +
        `<span class="text-telecab-text">${esc(f(d.despues))}</span>`;
    }
    const trozos = [];
    if (d.desde) trozos.push(`${d.desde} → ${d.hasta || 'sin cerrar'}`);
    if (d.motivo) trozos.push('«' + d.motivo + '»');
    if (d.nota) trozos.push(d.nota);
    return esc(trozos.join(' · '));
  }

  /** La segunda línea de cada cuenta: lo que hace falta para no confundirla. */
  const detallePrestable = c => {
    const trozos = [];
    if (c.telefono) trozos.push(c.telefono);
    if (c.estado && c.estado !== 'active') trozos.push(c.estado);
    // Si ya está prestada, decirlo AQUÍ evita que alguien la elija y se coma el
    // rechazo después de haber tecleado las fechas.
    if (c.prestamos) {
      trozos.push(c.ocupadaHasta === 'abierta'
        ? 'YA PRESTADA, sin cerrar'
        : 'ya prestada hasta ' + fecha(c.ocupadaHasta));
    }
    return trozos.join(' · ');
  };

  /** Lo que pasó con las horas, para no dejar a nadie preguntándose si sirvió. */
  function avisarDelSellado(r) {
    if (r && r.avisoSellado) {
      return Dialogo.aviso({ titulo: 'Guardado, pero las horas no se han movido', tono: 'error', texto: r.avisoSellado });
    }
    if (r && r.resellado) {
      return Dialogo.aviso({
        titulo: 'Hecho', tono: 'ok',
        texto: `Se han recalculado las jornadas del ${fecha(r.resellado.desde)} al ${fecha(r.resellado.hasta)}. ` +
               'Sus horas ya salen en la bitácora, en la asistencia y en el promedio.',
      });
    }
  }

  async function accionFantasma(d) {
    let cuentas = [];
    try { cuentas = (await api('/plantilla/api/fantasma/prestables')).cuentas || []; }
    catch (e) { return alert(e.message); }
    if (!cuentas.length) {
      return alert('No hay ninguna cuenta de BOLT sin dueño que prestar.\n\n' +
        'Una cuenta fantasma es una cuenta que NO es de nadie. Si la que buscas ya está ' +
        'enlazada a una persona, suéltala primero desde su ficha.');
    }

    const v = await pedirDatos(`Enlazar cuenta fantasma a ${d.nombre_completo}`, [
      // Se ven diez y se filtra escribiendo, por nombre o por teléfono: son mil
      // y pico cuentas y ninguna lista de mil se lee, se busca.
      { id: 'cuentaId', etiqueta: 'Cuenta que usó', tipo: 'lista', obligatorio: true,
        buscador: { marcador: 'Busca por nombre o teléfono…', tope: 10 },
        opciones: cuentas.map(c => ({ valor: c.id, texto: c.nombre, detalle: detallePrestable(c) })) },
      { id: 'desde', etiqueta: 'Desde', tipo: 'fecha' },
      { id: 'hasta', etiqueta: 'Hasta (en blanco si la sigue usando)', tipo: 'fecha' },
      { id: 'motivo', etiqueta: 'Por qué', marcador: 'le suspendieron la suya' },
    ], { nota: 'Las horas de esa cuenta en esas fechas pasarán a ser de esta persona: saldrán en su ' +
               'bitácora, contarán en su promedio y dejarán de marcarle falta. Una cuenta no puede estar ' +
               'prestada a dos personas a la vez.' });
    if (!v) return;
    if (!v.desde) return alert('Hace falta la fecha de inicio: sin ella no se sabe qué días son suyos.');
    await hacer(async () => {
      const r = await enviar('/plantilla/api/fantasma', 'POST', { ...v, conductorId: d.id });
      await avisarDelSellado(r);
    });
  }

  /** Elegir uno de sus enlaces, cuando tiene varios. */
  async function elegirFantasma(d, filtro, titulo) {
    const lista = (d.fantasmas || []).filter(filtro);
    if (!lista.length) return null;
    if (lista.length === 1) return lista[0];
    const v = await pedirDatos(titulo, [
      { id: 'id', etiqueta: 'Enlace', tipo: 'lista', obligatorio: true,
        opciones: lista.map(f => ({ valor: f.id, texto: f.cuenta,
          detalle: `${fecha(f.desde)} → ${f.hasta ? fecha(f.hasta) : 'sigue usándola'}` })) },
    ]);
    return v && v.id ? lista.find(f => String(f.id) === String(v.id)) : null;
  }

  /** Ya le han devuelto su cuenta: se cierra el préstamo HOY. */
  async function accionCerrarFantasma(d) {
    const f = await elegirFantasma(d, x => x.abierto, 'Cerrar qué préstamo');
    if (!f) return;
    const ok = await Dialogo.confirmar({
      titulo: 'Cerrar el préstamo hoy', si: 'Cerrar', no: 'Cancelar', tono: 'pregunta',
      html: `<div class="rounded-xl border border-telecab-border bg-telecab-card2 p-3 text-sm">
               <p class="font-semibold">${esc(f.cuenta)}</p>
               <p class="text-telecab-muted">desde el ${fecha(f.desde)}</p>
             </div>
             <p>A partir de mañana, las horas de esa cuenta dejan de ser de
                <b>${esc(d.nombre_completo)}</b>. Lo de antes no se toca.</p>`,
    });
    if (!ok) return;
    await hacer(async () => {
      const r = await enviar(`/plantilla/api/fantasma/${f.id}/cerrar`, 'POST', {});
      await avisarDelSellado(r);
    });
  }

  /** El enlace estaba mal. No se borra: se anula, y las horas vuelven. */
  async function accionAnularFantasma(d) {
    const f = await elegirFantasma(d, x => !x.anulado, 'Anular qué enlace');
    if (!f) return;
    const v = await pedirDatos('Anular el enlace', [
      { id: 'motivo', etiqueta: 'Por qué se anula', marcador: 'me equivoqué de persona' },
    ], { nota: `Las ${fecha(f.desde)} → ${f.hasta ? fecha(f.hasta) : 'hoy'} de «${f.cuenta}» dejan de ser ` +
               'de esta persona y vuelven a donde estaban. El enlace no se borra: queda anulado, con ' +
               'quién lo anuló y por qué.' });
    if (!v) return;
    await hacer(async () => {
      const r = await enviar(`/plantilla/api/fantasma/${f.id}`, 'DELETE', v);
      await avisarDelSellado(r);
    });
  }

  async function accionBolt(d) {
    let sugeridas = [], libres = [], estado = {};
    try {
      [sugeridas, libres, estado] = await Promise.all([
        api('/plantilla/api/bolt-sugerencias').then(r => r.sugerencias || []),
        api('/plantilla/api/bolt-libres').then(r => r.cuentas || []),
        api('/plantilla/api/bolt-estado').then(r => r.estado || {}),
      ]);
    } catch (e) { return alert(e.message); }

    // La propuesta para ESTA persona: la cuenta cuyo teléfono es el suyo.
    const mia = sugeridas.find(x => Number(x.conductor_id) === Number(d.id));

    if (mia) {
      const ok = await Dialogo.confirmar({
        titulo: 'Hay una cuenta con su mismo teléfono',
        tono: mia.coincide_nombre ? 'pregunta' : 'aviso',
        si: 'Enlazar esta cuenta', no: 'Cancelar',
        html: `
          <div class="rounded-xl border border-telecab-border bg-telecab-card2 p-3 text-sm">
            <p class="font-semibold">${esc(mia.nombre_en_bolt || '(sin nombre en BOLT)')}</p>
            <p class="tabular-nums text-telecab-muted">${esc(mia.externo_telefono)}</p>
            <p class="text-xs text-telecab-muted">estado en BOLT: ${esc(mia.estado_externo)}</p>
          </div>
          <p>${mia.coincide_nombre
                ? 'El nombre también coincide, así que no hay duda.'
                : '<b class="text-telecab-warn">El nombre no coincide exactamente</b>, pero el teléfono sí. ' +
                  'Puede ser un cambio de apellido o una errata en BOLT — compruébalo antes de enlazar.'}</p>`,
      });
      if (ok) {
        await hacer(() => enviar(`/plantilla/api/conductor/${d.id}/bolt`, 'POST', { cuentaId: mia.cuenta_id }));
        return;
      }
    }

    if (!libres.length) {
      // El mensaje explica POR QUÉ no hay ninguna, que es lo que faltaba: casi
      // siempre es que nadie ha traído todavía el padrón de BOLT.
      const ultima = estado.ultima_consulta
        ? `La última consulta a BOLT fue el ${fecha(estado.ultima_consulta)}.`
        : 'Nunca se ha consultado el padrón de BOLT desde aquí.';
      return alert(
        'No hay ninguna cuenta de BOLT libre.\n\n' + ultima + '\n\n' +
        `Enlazadas: ${estado.enlazadas || 0} · sin dar de alta en BOLT: ${estado.sin_alta_bolt || 0}\n\n` +
        'Si falta gente, la ingesta lo traerá sola en la próxima pasada. ' +
        'El botón "Datos" de la cabecera dice de cuándo es lo que hay.');
    }

    const v = await pedirDatos(`Enlazar cuenta de BOLT a ${d.nombre_completo}`, [
      // Mismo caso que en las fantasma: diez a la vez y se filtra escribiendo.
      { id: 'cuentaId', etiqueta: 'Cuenta', tipo: 'lista', obligatorio: true,
        buscador: { marcador: 'Busca por nombre o teléfono…', tope: 10 },
        opciones: libres.map(c => ({
          valor: c.id,
          texto: c.nombre_en_bolt || '(sin nombre)',
          detalle: c.externo_telefono || '',
        })) },
    ], { nota: 'Ninguna cuenta libre tiene el teléfono de esta persona, así que hay que elegirla a mano. Comprueba de quién es antes: una cuenta mal enlazada le imputa las horas a otro.' });
    if (!v) return;
    await hacer(() => enviar(`/plantilla/api/conductor/${d.id}/bolt`, 'POST', v));
  }

  /**
   * Vuelve a dar de alta a alguien que ya estuvo aquí.
   *
   * NO se crea una ficha nueva: se abre un periodo de empleo más sobre la misma
   * persona. Así su historial —los coches que llevó, sus bajas, sus documentos—
   * sigue siendo el suyo, que es justo lo que se perdería creando un duplicado.
   */
  async function volverAAlta(d) {
    // Sin DNI o NIE no hay alta (16/12/2026): se dice ANTES de rellenar nada.
    if (!String(d.dni_nie || '').trim()) {
      return Dialogo.aviso({ titulo: 'Falta su DNI o NIE', tono: 'aviso',
        texto: 'Sin él no se puede dar de alta. Escríbelo en su ficha (Número de documento) y vuelve a darle de alta.' });
    }
    const previos = (d.empleos || []).length;
    const v = await pedirDatos(`Volver a dar de alta a ${d.nombre_completo}`, [
      // Se propone el contrato que tuvo la última vez (quien vuelve no tiene uno vivo).
      { id: 'tipo', etiqueta: 'Tipo de contrato', tipo: 'lista', obligatorio: true,
        valor: d.empleo_tipo || d.ultimo_tipo || 'propia',
        opciones: [{ valor: 'propia', texto: 'Plantilla propia' }, { valor: 'ett', texto: 'ETT' }] },
      { id: 'ettNombre', etiqueta: 'Nombre de la ETT', valor: d.ett_nombre || d.ultimo_ett_nombre || '' },
      { id: 'alta', etiqueta: 'Fecha de alta *', tipo: 'fecha', valor: fecha(new Date()) },
      { id: 'antiguedad', etiqueta: 'Antigüedad reconocida', tipo: 'fecha',
        ayuda: 'Si se le respeta la antigüedad de su etapa anterior, ponla aquí.' },
      { id: 'jornadaHoras', etiqueta: 'Jornada', tipo: 'lista',
        opciones: JORNADAS },
      { id: 'finPrueba', etiqueta: 'Fin del periodo de prueba', tipo: 'fecha' },
    ], { textoBoton: 'Volver a dar de alta',
         nota: `Ya tiene ${previos} periodo(s) de empleo en su historial. Este se añade, no los sustituye.` });
    if (!v) return;
    if (!v.alta) return alert('Falta la fecha de alta.');
    const r = await hacer(() => enviar(`/plantilla/api/conductor/${d.id}/alta`, 'POST', v));
    if (r && r.induccion) await avisoInduccion({ id: d.id, nombre: d.nombre_completo }, r.induccion);
  }

  /**
   * LA INDUCCIÓN DEL BLOQUEO DE MOTOR (26/10/2026). Quien entra ya llega con el
   * bloqueo encendido: se le dice a RRHH en el momento, con el botón para
   * mandarle el vídeo ahí mismo. Si su ventana de WhatsApp está cerrada (lo
   * normal en alguien nuevo), se dice cómo abrirla; el botón sigue en su ficha.
   */
  async function avisoInduccion(p, texto) {
    const mandar = await Dialogo.elegir({
      titulo: `${p.nombre || 'Esta persona'} entra con el bloqueo de motor`,
      tono: 'aviso',
      html: `<p>${esc(texto)}</p>`,
      opciones: [
        { texto: 'Más tarde', valor: false },
        { texto: 'Mandar el vídeo ahora', valor: true, principal: true },
      ],
    });
    if (mandar) await videoBloqueo(p);
  }

  /** Le manda «El WhatsApp del coche» por WhatsApp (solo con su ventana de 24 h abierta). */
  async function videoBloqueo(p) {
    try {
      await enviar(`/plantilla/api/conductor/${p.id}/video-bloqueo`, 'POST', {});
      Dialogo.hecho(`Vídeo del bloqueo mandado a ${p.nombre || 'su WhatsApp'}`);
    } catch (e) {
      await Dialogo.aviso({ titulo: 'No se pudo mandar el vídeo', tono: 'aviso', texto: e.message });
    }
  }

  /**
   * Alta de alguien nuevo.
   *
   * Se pide lo mínimo: nombre, DNI o NIE y fecha. Un ETT entra así de justo a
   * propósito —se le puede planificar antes de que llegue su papeleo, que es como
   * funciona de verdad una incorporación urgente—, pero el número del documento
   * sí (16/12/2026: «a Víctor le envían siempre ese dato»). La foto del DNI no:
   * esa es un papel más. El resto se completa luego en su ficha.
   */
  async function altaNueva() {
    const v = await pedirDatos('Dar de alta a alguien nuevo', [
      { id: 'nombre', etiqueta: 'Nombre *', grupo: 'Quién es' },
      { id: 'apellidos', etiqueta: 'Apellidos', grupo: 'Quién es' },
      { id: 'dni_nie', etiqueta: 'DNI o NIE *', grupo: 'Quién es',
        ayuda: 'El número, escrito a mano. Si ya existe, se avisa de quién es en vez de crear un duplicado.' },
      { id: 'telefono', etiqueta: 'Teléfono', grupo: 'Quién es',
        ayuda: 'Es con el que le escribe el bot, y con el que se le busca en BOLT.' },

      { id: 'tipo', etiqueta: 'Tipo de contrato', grupo: 'Contrato', tipo: 'lista',
        valor: 'propia', obligatorio: true,
        opciones: [{ valor: 'propia', texto: 'Plantilla propia' }, { valor: 'ett', texto: 'ETT' }] },
      { id: 'ettNombre', etiqueta: 'Nombre de la ETT', grupo: 'Contrato', valor: 'GiGroup',
        ayuda: 'Solo si el contrato es por ETT. Cámbialo si viene de otra.' },
      { id: 'alta', etiqueta: 'Fecha de alta *', grupo: 'Contrato', tipo: 'fecha',
        valor: fecha(new Date()) },
      { id: 'antiguedad', etiqueta: 'Antigüedad reconocida', grupo: 'Contrato', tipo: 'fecha',
        ayuda: 'Solo si arrastra antigüedad de antes, por una subrogación.' },
      { id: 'jornadaHoras', etiqueta: 'Jornada', grupo: 'Contrato', tipo: 'lista',
        opciones: JORNADAS },
      { id: 'finPrueba', etiqueta: 'Fin del periodo de prueba', grupo: 'Contrato', tipo: 'fecha' },

      { id: 'turnoId', etiqueta: 'Turno', grupo: 'Cómo trabaja', tipo: 'lista',
        opciones: (CAT.turnos || []).map(t => ({ valor: t.id, texto: t.etiqueta })) },
      { id: 'libranzas', etiqueta: 'Días que libra', grupo: 'Cómo trabaja', tipo: 'semana', valor: [] },
    ], { ancho: 'max-w-2xl', columnas: 2, textoBoton: 'Dar de alta',
         nota: 'Son obligatorios el nombre, el DNI o NIE y la fecha de alta. Todo lo demás se puede completar después en su ficha.' });
    if (!v) return;

    if (!v.nombre) return alert('Falta el nombre.');
    if (!String(v.dni_nie || '').trim()) return alert('Falta el DNI o NIE.');
    if (!v.alta) return alert('Falta la fecha de alta.');

    try {
      const r = await enviar('/plantilla/api/conductor', 'POST', v);
      await plantilla.recargar();
      // Se abre su ficha recién creada: lo siguiente que se hace siempre es
      // completarla o subirle un documento.
      if (r.id) await plantilla.abrir(r.id);
      if (r.id && r.induccion) await avisoInduccion({ id: r.id, nombre: [v.nombre, v.apellidos].filter(Boolean).join(' ') }, r.induccion);
    } catch (e) {
      // Si el choque es con una persona que YA existe, no se deja a nadie
      // delante de un mensaje sin salida: se le lleva a su ficha, que es donde
      // se resuelve — volviéndole a dar de alta o corrigiendo el dato.
      const c = e.conflicto;
      if (!c) return Dialogo.aviso({ titulo: 'No se pudo dar de alta', texto: e.message, tono: 'error' });
      // De otra sede (db/319): su contrato se lleva allí; aquí no hay nada que ofrecer.
      if (c.sede) return Dialogo.aviso({ titulo: `Ese ${c.campo} es de otra sede`, texto: e.message, tono: 'aviso' });

      // Dos situaciones distintas, dos diálogos distintos. Ofrecer "volver a
      // darle de alta" a alguien que está trabajando seria un disparate.
      const ir = c.empleoVigente
        ? await Dialogo.elegir({
            titulo: `Ese ${c.campo} ya tiene dueño`,
            tono: 'aviso',
            html: `<p><b>${esc(c.quien)}</b> está de alta ahora mismo con ese ${esc(c.campo)}.</p>
                   <p class="text-telecab-muted">Si de verdad son personas distintas, revisa el dato antes de seguir.</p>`,
            opciones: [
              { texto: 'Cancelar', valor: false },
              { texto: 'Ver su ficha', valor: true, principal: true },
            ],
          })
        : await Dialogo.elegir({
            titulo: 'Esta persona ya estuvo aquí',
            tono: 'pregunta',
            html: `<p><b>${esc(c.quien)}</b> tiene ese ${esc(c.campo)} y está <b>de baja</b>.</p>
                   <p class="text-telecab-muted">Lo suyo es volver a darle de alta: así conserva su historial,
                   sus documentos y los coches que llevó. Creando otra ficha se perdería todo eso.</p>`,
            opciones: [
              { texto: 'Cancelar', valor: false },
              { texto: 'Volver a darle de alta', valor: true, principal: true },
            ],
          });
      if (ir) await plantilla.abrir(c.id);
    }
  }

  /**
   * De cuándo son los datos.
   *
   * Esta pantalla NO llama a BOLT ni a Mapon: lee de PostgreSQL, y quien trae
   * los datos es la ingesta, cada pocos minutos. Lo único que hace falta saber
   * aquí es si están al día — y eso se pregunta a la base, no a la API.
   */
  // ── LOS LEGAJOS (db/284, 25/11/2026): el código de la gestoría ───────────
  // Quién de la plantilla propia en alta no lo tiene, las últimas cargas y
  // «Cargar del Excel». El cruce es por el DNI, nunca por el nombre; solo se
  // rellena al que no tiene, y lo que no cuadra sale como incidencia.
  async function verLegajos() {
    let r;
    try { r = await api('/plantilla/api/legajos'); }
    catch (e) { return Dialogo.aviso({ titulo: 'No se pudieron mirar los legajos', texto: e.message, tono: 'error' }); }
    const sin = r.sinLegajo || [];
    const lista = sin.length
      ? `<ul class="max-h-64 overflow-y-auto divide-y divide-telecab-border/60 text-sm">${sin.map(p => `
          <li class="py-1.5 flex items-center gap-2">
            <span class="font-medium">${esc(p.nombre)}</span>
            <span class="text-xs text-telecab-muted ml-auto whitespace-nowrap">alta ${esc(fecha(p.alta))}${p.tiene_dni ? '' : ' · sin DNI'}</span>
          </li>`).join('')}</ul>
         <p class="text-xs text-telecab-muted mt-1">En la lista, la tarjeta «Sin legajo» los filtra.</p>`
      : '<p class="text-sm text-telecab-green"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> Toda la plantilla propia en alta tiene su legajo.</p>';
    const cargas = (r.cargas || []).length
      ? `<ul class="text-xs text-telecab-muted space-y-1">${r.cargas.map(c => `
          <li>${esc(c.cuando)} · ${esc(c.nombre)}${c.por ? ` · ${esc(c.por)}` : ''} · ${(c.resultado && c.resultado.puestos) || 0} puestos${c.incidencias ? ` · ${c.incidencias} incidencias` : ''}${c.original ? ` · <a class="underline" href="${esc(c.original)}">original</a>` : ''}</li>`).join('')}</ul>`
      : '<p class="text-xs text-telecab-muted">Aún no se ha cargado ningún fichero.</p>';
    const html = `
      <p class="text-sm mb-3">El legajo es el número de empleado de la gestoría: por él se cruzan sus ficheros, nunca por el nombre. Solo para la plantilla propia.</p>
      <h4 class="text-sm font-semibold mb-1.5">Plantilla propia en alta sin legajo: ${sin.length}</h4>
      ${lista}
      <h4 class="text-sm font-semibold mt-4 mb-1.5">Últimas cargas</h4>
      ${r.sinTabla ? '<p class="text-xs text-telecab-warn">Falta aplicar la migración db/284 para poder cargar.</p>' : cargas}`;
    if (r.sinTabla) return Dialogo.aviso({ titulo: 'Legajos de la gestoría', html, ancho: 'max-w-xl' });
    const cargar = await Dialogo.confirmar({ titulo: 'Legajos de la gestoría', html, ancho: 'max-w-xl',
      si: 'Cargar del Excel', no: 'Cerrar' });
    if (cargar) return cargarLegajos();
  }

  async function cargarLegajos() {
    const v = await pedirDatos('Cargar legajos del Excel', [
      { id: 'fichero', etiqueta: 'El Excel de la gestoría', tipo: 'ficheros', multiple: false, obligatorio: true,
        accept: '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        ayuda: 'Cualquier hoja con una columna de DNI/NIE y otra de legajo (o «código», «nº de empleado»).' },
    ], { textoBoton: 'Revisar', nota: 'Primero se enseña qué se va a poner y qué no cuadra. No se cambia nada hasta que lo confirmes.' });
    if (!v || !v.fichero || !v.fichero[0]) return;
    const file = v.fichero[0];
    let base64;
    try {
      base64 = await new Promise((ok, ko) => {
        const fr = new FileReader();
        fr.onload = () => ok(String(fr.result).split(',')[1]);
        fr.onerror = () => ko(new Error('No se pudo leer el fichero'));
        fr.readAsDataURL(file);
      });
    } catch (e) { return Dialogo.aviso({ titulo: 'No se pudo leer', texto: e.message, tono: 'error' }); }
    let previa;
    try { previa = await enviar('/plantilla/api/legajos/cargar', 'POST', { base64, nombre: file.name, confirmar: false }); }
    catch (e) { return Dialogo.aviso({ titulo: 'No se pudo leer el Excel', texto: e.message, tono: 'error' }); }
    if (previa.yaCargado) {
      return Dialogo.aviso({ titulo: 'Ese fichero ya se cargó', tono: 'aviso',
        texto: `Se cargó el ${previa.yaCargado.cuando}${previa.yaCargado.por ? ` (${previa.yaCargado.por})` : ''}. El mismo fichero no se carga dos veces.` });
    }
    const r = previa.resumen;
    const incid = previa.incidencias || [];
    const tabla = incid.length ? `
      <h4 class="text-sm font-semibold mt-3 mb-1">No cuadran (${incid.length}): no se tocan</h4>
      <div class="max-h-60 overflow-y-auto border border-telecab-border rounded-lg">
        <table class="w-full text-xs"><thead class="text-telecab-muted"><tr>
          <th class="text-left px-2 py-1">Fila</th><th class="text-left px-2 py-1">DNI</th>
          <th class="text-left px-2 py-1">Legajo</th><th class="text-left px-2 py-1">Por qué</th></tr></thead>
        <tbody>${incid.map(i => `<tr class="border-t border-telecab-border/60">
          <td class="px-2 py-1 tabular-nums">${esc(i.fila)}</td>
          <td class="px-2 py-1">${esc(i.dni)}${i.nombre ? `<span class="block text-telecab-muted">${esc(i.nombre)}</span>` : ''}</td>
          <td class="px-2 py-1 tabular-nums">${esc(i.legajo)}</td>
          <td class="px-2 py-1">${esc(i.explicacion)}${i.legajoErp ? ` (en el ERP: ${esc(i.legajoErp)})` : ''}${i.de ? ` (${esc(i.de.nombre)})` : ''}</td></tr>`).join('')}
        </tbody></table></div>` : '';
    const html = `
      <p class="text-sm">Hoja «${esc(previa.estructura.hoja)}», columnas «${esc(previa.estructura.columnas.dni)}» y «${esc(previa.estructura.columnas.legajo)}»: ${r.leidas} filas.</p>
      <ul class="text-sm mt-2 space-y-0.5">
        <li><b>${r.poner}</b> legajos nuevos${r.ett ? ` (${r.ett} de gente que para nosotros es de ETT)` : ''}${r.deBaja ? ` (${r.deBaja} de gente de baja)` : ''}</li>
        <li><b>${r.igual}</b> ya estaban bien</li>
        <li><b>${r.incidencias}</b> no cuadran</li>
      </ul>${tabla}`;
    if (!r.poner) return Dialogo.aviso({ titulo: 'No hay ningún legajo que poner', html, ancho: 'max-w-2xl', tono: r.incidencias ? 'aviso' : 'info' });
    const ok = await Dialogo.confirmar({ titulo: `Poner ${r.poner} legajos`, html, ancho: 'max-w-2xl',
      si: `Poner ${r.poner} legajos`, no: 'Cancelar' });
    if (!ok) return;
    let hecho;
    try { hecho = await enviar('/plantilla/api/legajos/cargar', 'POST', { base64, nombre: file.name, confirmar: true }); }
    catch (e) { return Dialogo.aviso({ titulo: 'No se pudieron poner', texto: e.message, tono: 'error' }); }
    Dialogo.hecho(`${hecho.resumen.poner} legajos puestos${hecho.resumen.incidencias ? ` · ${hecho.resumen.incidencias} incidencias` : ''}`);
    await plantilla.recargar();
  }

  /**
   * EL INFORME DE JORNADA (módulo 5, 25/11/2026): el rango y el formato, y se
   * descarga. Estricto del convenio, por días naturales, desde el 01/07/2026.
   */
  async function informeJornada(d) {
    const hoy = new Date();
    const v = await pedirDatos(`Informe de jornada · ${d.nombre_completo}`, [
      { id: 'desde', etiqueta: 'Desde', tipo: 'fecha', obligatorio: true,
        valor: fecha(new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1)) },
      { id: 'hasta', etiqueta: 'Hasta', tipo: 'fecha', obligatorio: true, valor: fecha(hoy) },
      { id: 'formato', etiqueta: 'Formato', tipo: 'lista', obligatorio: true, valor: 'pdf',
        opciones: [{ valor: 'pdf', texto: 'PDF' }, { valor: 'xlsx', texto: 'Excel' }] },
    ], { textoBoton: 'Descargar', columnas: 2,
      nota: 'Fichajes de conexión y desconexión, viaje, espera, descanso y los totales por día, semana y mes, según el convenio (art. 18.6 y 18.7), por días naturales. Con datos desde el 01/07/2026. Queda apuntado quién lo emite.' });
    if (!v) return;
    const url = `/informe-jornada/${encodeURIComponent(d.id)}.${v.formato}?desde=${encodeURIComponent(v.desde)}&hasta=${encodeURIComponent(v.hasta)}`;
    // Se pide primero: si algo falla (fechas, permiso), se dice en la pantalla y no en una pestaña con un JSON.
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(((await r.json().catch(() => null)) || {}).msg || `Error ${r.status}`);
      const nombre = (/filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '') || [])[1] || `informe-jornada.${v.formato}`;
      const blob = URL.createObjectURL(await r.blob());
      const a = document.createElement('a');
      a.href = blob; a.download = nombre; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(blob), 10000);
    } catch (e) { Dialogo.aviso({ titulo: 'No se pudo sacar el informe', texto: e.message, tono: 'error' }); }
  }

  /**
   * El Excel de la gestoria: SU misma pestaña, con nuestros datos.
   *
   * Se pregunta el alcance antes de descargar. La gente de la ETT no sale nunca
   * —la contrata la agencia y sus altas las lleva ella—, y eso no es una opcion
   * aqui: lo decide la consulta, que es donde no se puede desmarcar sin querer.
   */
  async function excelGestoria() {
    const r = await Dialogo.formulario('Excel para la gestoría',
      [{ id: 'estado', etiqueta: '¿A quién incluyo?', tipo: 'lista', valor: 'alta', obligatorio: true,
         opciones: [
           { valor: 'alta', texto: 'Solo los que siguen de alta' },
           { valor: 'baja', texto: 'Solo los que ya causaron baja' },
           { valor: 'todos', texto: 'Los dos' },
         ] }],
      { textoBoton: 'Descargar',
        nota: 'Sale la pestaña PLANTILLA con sus 40 columnas, tal cual la leen ellos. '
            + 'Solo plantilla propia: la gente de la ETT nunca entra.' });
    if (!r) return;
    window.location.href = '/plantilla/api/gestoria.xlsx?estado=' + encodeURIComponent(r.estado);
  }

  async function verFrescura() {
    let e;
    try { e = await api('/plantilla/api/frescura'); }
    catch (err) { return Dialogo.aviso({ titulo: 'No se pudo consultar', texto: err.message, tono: 'error' }); }

    const cuando = seg => {
      if (seg == null) return 'nunca';
      if (seg < 90) return 'hace un momento';
      if (seg < 5400) return `hace ${Math.round(seg / 60)} min`;
      if (seg < 172800) return `hace ${Math.round(seg / 3600)} h`;
      return `hace ${Math.round(seg / 86400)} días`;
    };

    const filas = (e.tareas || []).map(t => {
      const tono = t.alDia ? 'green' : (t.critica ? 'red' : 'warn');
      return `
        <div class="flex items-start gap-2 py-1.5 border-b border-telecab-border/60 last:border-0">
          <i class="fa-solid ${t.alDia ? 'fa-circle-check' : 'fa-circle-exclamation'}
                     text-telecab-${tono} mt-0.5 text-xs"></i>
          <div class="min-w-0 flex-1">
            <p class="text-sm">${esc(t.etiqueta)}</p>
            <p class="text-xs text-telecab-muted">
              ${esc(cuando(t.haceSeg))}${t.registros != null ? ` · ${t.registros} registro(s)` : ''}
              · cada ${t.cadaMin} min
            </p>
            ${t.error ? `<p class="text-xs text-telecab-${tono} mt-0.5">${esc(t.error)}</p>` : ''}
            ${!t.ok && t.ultimoAcierto
              ? `<p class="text-xs text-telecab-muted">Lo último que entró bien fue ${esc(cuando(
                  Math.round((Date.now() - new Date(t.ultimoAcierto).getTime()) / 1000)))}.</p>`
              : ''}
          </div>
        </div>`;
    }).join('');

    const algoMal = (e.tareas || []).some(t => !t.alDia);
    await Dialogo.aviso({
      titulo: 'De cuándo son estos datos',
      tono: algoMal ? 'aviso' : 'ok',
      ancho: 'max-w-lg',
      html: (filas || '<p class="text-telecab-muted">La ingesta todavía no ha corrido.</p>') +
        `<p class="text-xs text-telecab-muted mt-3">Esta pantalla lee de la base, no de BOLT ni de Mapon.
         Los datos los trae la ingesta sola; si algo va atrasado, se ve aquí.</p>`,
    });
  }

  // Los campos editables los declara el SERVIDOR. Pedirlos en vez de escribirlos
  // aquí es lo que hace que añadir un campo a la ficha no obligue a tocar la
  // pantalla, y que Tráfico vea exactamente lo que puede tocar y nada más.
  let CAMPOS_FICHA = null;
  async function camposFicha() {
    if (!CAMPOS_FICHA) CAMPOS_FICHA = await api('/plantilla/api/campos');
    return CAMPOS_FICHA;
  }

  /**
   * Editar los datos de la ficha. Con `soloGrupo` se abre solo ese apartado
   * —"Dirección", "Contacto"—, que es como se edita desde la hoja: se pincha
   * en el lápiz del bloque que se está mirando y salen sus campos, no los treinta.
   */
  async function accionDatos(d, grupoPedido) {
    // Un apartado es un NOMBRE. Si llega cualquier otra cosa —el componente, un
    // evento— se trata como "todos": vale más abrir de más que contestar con un
    // "[object Object]" que no dice nada a nadie.
    const soloGrupo = typeof grupoPedido === 'string' ? grupoPedido : '';
    let meta;
    try { meta = await camposFicha(); } catch (e) { return alert(e.message); }

    const editables = new Set(meta.editables || []);
    const campos = Object.entries(meta.campos || {})
      // '*' = todos los apartados. Lo usa el lápiz de "Datos personales", que
      // enseña campos de identidad, dirección, contacto y Seguridad Social.
      .filter(([k, def]) => editables.has(k) && (!soloGrupo || soloGrupo === '*' || def.grupo === soloGrupo))
      .map(([k, def]) => ({
        id: k,
        etiqueta: def.etiqueta || k,
        grupo: def.grupo,
        tipo: def.tipo || 'texto',
        opciones: def.opciones,
        max: def.max,   // lo que cabe en su columna: más no se deja escribir
        // El IBAN no viaja nunca a la pantalla: el campo sale vacío y la ayuda
        // dice si ya hay uno guardado. Vacío no lo toca.
        ayuda: k === 'iban'
          ? (d.iban_guardado ? `Guardado: ${d.iban_guardado}. Escribe otro solo si cambia; vacío, no se toca.`
                             : 'No tiene ninguno guardado. Se guarda cifrado.')
          : def.ayuda,
        // Las fechas se enseñan como dd/mm/aaaa y vuelven a ISO al guardar.
        valor: def.tipo === 'fecha' ? fecha(d[k]) : (d[k] == null ? '' : String(d[k])),
      }));

    // LA JORNADA, DENTRO DEL MISMO FORMULARIO (06/10/2026, Camilo: antes tenía
    // su propio botón). No es un campo de la ficha: son las horas del contrato
    // ABIERTO, una novación con su propio historial, así que se guarda por su
    // camino (`/jornada`) y solo sale si hay contrato abierto.
    const JORNADA = '__jornada';
    // Sin jornada en el contrato (18 el 26/11/2026), la casilla sale vacía y no
    // se exige: antes salía «40», que no está en la lista, y «Guardar» se
    // quedaba pidiendo la jornada abajo del todo, sin que se viera.
    const jornadaAntes = d.jornada_horas == null ? '' : valorJornadaDe(d);
    const conJornada = !SOLO_OPERATIVO && d.empleo_vigente
      && (!soloGrupo || soloGrupo === '*' || soloGrupo === 'Contrato');
    if (conJornada) {
      campos.push({
        id: JORNADA, etiqueta: 'Jornada', grupo: 'Contrato', tipo: 'lista', valor: jornadaAntes, obligatorio: !!jornadaAntes,
        opciones: JORNADAS,
        ayuda: 'Las horas del contrato que tiene abierto. Cambiarlas no abre uno nuevo ni le toca la '
             + 'antigüedad, y queda en su historial quién lo cambió y de cuánto a cuánto.',
      });
    }

    // LOS DÍAS QUE LIBRA, para quien aún no tiene plaza (ver accionLibranzas).
    const LIBRANZAS = '__libranzas';
    const libranzasAntes = diasDe(d);
    const conLibranzas = libranzaEditable(d)
      && (!soloGrupo || soloGrupo === '*' || soloGrupo === 'Contrato');
    if (conLibranzas) {
      campos.push({
        id: LIBRANZAS, etiqueta: 'Días que libra', grupo: 'Contrato', tipo: 'semana',
        valor: libranzasAntes, ayuda: AYUDA_LIBRANZA,
      });
    }

    if (!campos.length) {
      return alert(soloGrupo && soloGrupo !== '*'
        ? `Tu rol no puede editar los campos de "${soloGrupo}".`
        : 'Tu rol no puede editar ningún campo de la ficha.');
    }

    const v = await pedirDatos(
      `${soloGrupo && soloGrupo !== '*' ? soloGrupo : 'Datos'} de ${d.nombre_completo}`, campos, {
      ancho: 'max-w-3xl', columnas: 2,
      nota: SOLO_OPERATIVO
        ? 'Tu rol solo edita lo operativo. El resto lo lleva RRHH.'
        : 'Cada campo que cambie queda registrado con tu nombre y la hora. El teléfono principal se cambia en su propio bloque: tiene historial.',
    });
    if (!v) return;

    // Se manda SOLO lo que ha cambiado: así el registro de auditoría no se
    // llena de campos que nadie ha tocado.
    const cambios = {};
    campos.forEach(c => {
      if (c.id === JORNADA || c.id === LIBRANZAS) return;
      const antes = c.valor || '';
      const ahora = v[c.id] == null ? '' : String(v[c.id]);
      const comparable = c.tipo === 'fecha' ? (aISO(antes) || '') : antes;
      if (ahora !== comparable && !(ahora === '' && comparable === '')) cambios[c.id] = v[c.id];
    });
    const jornadaNueva = conJornada && v[JORNADA] && String(v[JORNADA]) !== jornadaAntes ? String(v[JORNADA]) : null;
    const diasNuevos = conLibranzas ? (v[LIBRANZAS] || []).map(Number) : null;
    const libranzasNuevas = diasNuevos && !mismosDias(diasNuevos, libranzasAntes) ? diasNuevos : null;
    if (!Object.keys(cambios).length && !jornadaNueva && !libranzasNuevas) return;

    const hecho = await hacer(async () => {
      if (Object.keys(cambios).length) await enviar(`/plantilla/api/conductor/${d.id}`, 'PUT', cambios);
      if (jornadaNueva) await enviar(`/plantilla/api/conductor/${d.id}/jornada`, 'POST', { jornadaHoras: jornadaNueva });
      if (libranzasNuevas) await enviar(`/plantilla/api/conductor/${d.id}/libranza`, 'POST', { dias: libranzasNuevas });
      return true;
    });
    // Que se vea que se guardó (26/11/2026: guardar sin ningún mensaje parecía no hacer nada).
    if (hecho) Dialogo.hecho('Datos guardados');
  }

  /** Baja un Excel que genera el servidor, con su nombre; los errores, a la vista. */
  async function descargarExcel(url, nombre) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error((await r.text()) || 'No se pudo generar');
      const blob = await r.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = nombre;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } catch (e) {
      await Dialogo.aviso({
        titulo: 'No se pudo sacar',
        texto: String(e.message || e).replace(/^Error:\s*/, ''),
        tono: 'error',
      });
    }
  }

  const nombreEnFichero = d => String(d.nombre_completo || d.id).toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-');

  /**
   * LAS EXTRAS DE UN MES, O DE VARIOS (06/10/2026, Camilo). El mismo Excel que
   * «Extras pendientes» de quien se va —el resumen de cada mes y una pestaña
   * por mes, día a día—, para quien sigue de alta y con los meses que se
   * elijan. Los meses que se pueden pedir los dice el servidor: desde julio de
   * 2026, que es desde cuando hay datos, hasta el mes en curso.
   */
  async function accionExtras(d) {
    let meses;
    try { meses = (await api('/nominas/api/extras/meses')).meses || []; }
    catch (e) { return Dialogo.aviso({ titulo: 'No se pudo consultar', texto: e.message, tono: 'error' }); }
    if (!meses.length) return Dialogo.aviso({ titulo: 'Sin meses', texto: 'Todavía no hay ningún mes con datos.', tono: 'aviso' });
    // Por defecto, el último mes CERRADO: es el que se suele preguntar.
    const cerrado = meses.find(m => !m.enCurso) || meses[0];
    const v = await pedirDatos(`Extras de ${d.nombre_completo}`, [
      { id: 'meses', etiqueta: '¿De qué meses?', tipo: 'lista', multiple: true, obligatorio: true,
        valor: [cerrado.clave],
        opciones: meses.map(m => ({ valor: m.clave, texto: m.etiqueta + (m.enCurso ? ' · en curso, hasta hoy' : '') })) },
    ], { textoBoton: 'Descargar',
         nota: 'Un solo Excel con el resumen de cada mes y una pestaña por mes, día a día: horas, J, '
             + 'nocturnidad, propinas, peajes y facturación. El mes en curso va con lo trabajado hasta hoy. '
             + 'Desde la nómina de noviembre de 2026, cada mes es el de una nómina: del 26 del mes anterior al 25.' });
    const elegidos = v && Array.isArray(v.meses) ? v.meses : [];
    if (!elegidos.length) return;
    await descargarExcel(
      `/nominas/extras.xlsx?conductor=${encodeURIComponent(d.id)}&meses=${encodeURIComponent(elegidos.join(','))}`,
      `extras-${nombreEnFichero(d)}.xlsx`);
  }

  /**
   * El Excel de lo que se le debe a quien se va: las dos nóminas variables que
   * quedan por pagar. Se descarga; no se guarda en ningún sitio, porque quien
   * lo pide lo va a mandar a la gestoría y ahí se acaba su vida.
   */
  /**
   * EL FINIQUITO (módulo 7, db/291): nace solo al dar la baja. Si ya está, se
   * abre en Finiquitos; si no (bajas de antes del 25/11/2026), se prepara.
   */
  async function accionFiniquitoNuevo(d) {
    let r;
    try { r = await api(`/finiquitos/api/conductor/${encodeURIComponent(d.id)}`); }
    catch (e) { return Dialogo.aviso({ titulo: 'No se pudo mirar', texto: e.message, tono: 'error' }); }
    if (!r.puede) return Dialogo.aviso({ titulo: 'Sin acceso', texto: 'Los finiquitos los ve quien tiene la llave «Finiquitos».' });
    if (r.finiquitos.length) { location.href = `/finiquitos#${encodeURIComponent(r.finiquitos[0].id)}`; return; }
    if (!r.puedePreparar) return Dialogo.aviso({ titulo: 'Aún no tiene finiquito', texto: 'Lo prepara quien revisa los finiquitos.' });
    const ok = await Dialogo.confirmar({ titulo: 'Preparar su finiquito', si: 'Prepararlo', no: 'Cancelar',
      texto: 'Se calcula con su última baja: vacaciones que le quedan, lo que debe en Recaudación y las variables pendientes. Queda «por revisar».' });
    if (!ok) return;
    try {
      const p = await enviar('/finiquitos/api/preparar', 'POST', { conductorId: d.id });
      location.href = `/finiquitos#${encodeURIComponent(p.id)}`;
    } catch (e) { Dialogo.aviso({ titulo: 'No se pudo preparar', texto: e.message, tono: 'error' }); }
  }

  function accionFiniquito(d) {
    return descargarExcel('/nominas/finiquito.xlsx?conductor=' + encodeURIComponent(d.id),
      `extras-pendientes-${nombreEnFichero(d)}.xlsx`);
  }

  /**
   * La confirmación de una baja, UNA sola para las dos puertas: el botón de
   * arriba y elegir "Baja en la empresa" en el desplegable de situación.
   *
   * Si se explicara en dos sitios, tarde o temprano uno de los dos diría algo
   * que el otro ya no hace.
   */
  // CON FECHA FUTURA, LA BAJA SE PROGRAMA (db/191, 13/10/2026): sigue de alta y
  // en su plaza hasta ese día, y el ERP le da de baja solo cuando termina.
  const hoyMadrid = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date());
  const dmy = iso => String(iso || '').slice(0, 10).split('-').reverse().join('/');
  function confirmarBaja(d, dia) {
    if (dia && dia > hoyMadrid()) {
      return Dialogo.confirmar({
        titulo: `Programar la baja de ${d.nombre_completo}`,
        tono: 'peligro', si: 'Programar la baja', no: 'Cancelar',
        html: `<p>Su último día será el <b>${esc(dmy(dia))}</b>.</p>
               <p class="text-telecab-muted">Hasta ese día sigue de alta, en su plaza y en el bot. Desde el día
               siguiente su plaza queda libre en el planificador, para buscarle relevo. Cuando acabe ese día
               se le da de baja solo: se cierran su empleo, su turno y sus libranzas.</p>`,
      });
    }
    return Dialogo.confirmar({
      titulo: `Dar de baja a ${d.nombre_completo}`,
      tono: 'peligro', si: 'Dar de baja', no: 'Cancelar',
      html: `<p>Con fecha <b>${esc(dmy(dia))}</b>.</p>
             <p class="text-telecab-muted">Se cierran su empleo, su turno, sus libranzas y sus asignaciones.
             Su historial se conserva entero y se le puede volver a dar de alta.</p>`,
    });
  }

  // Declarada, no `const`: `accionSituacion` está más arriba y también la usa.
  async function darDeBaja(d, fecha, motivo, extra = {}) {
    const r = await hacer(() => enviar(`/plantilla/api/conductor/${d.id}/baja`, 'POST', { fecha, motivo, ...extra }));
    if (r && r.programada) {
      await Dialogo.aviso({ titulo: 'Baja programada', tono: 'ok',
        texto: `${d.nombre_completo} sigue de alta y en su plaza hasta el ${dmy(r.programada)}. ` +
          'Cuando acabe ese día se le da de baja solo.' });
    }
    return r;
  }

  /**
   * CANCELA la baja programada (13/10/2026, db/193): no se le da de baja y sigue
   * de alta. Queda en su EXPEDIENTE con por qué se iba a dar de baja y por qué
   * se cancela: los dos obligatorios. El de la baja es el que se puso al
   * programarla; solo si no se puso, se pide aquí.
   */
  async function accionCancelarBaja(d) {
    const yaDicho = String(d.baja_prevista_motivo || '').trim();
    const campos = [
      ...(yaDicho ? [] : [{ id: 'motivoBaja', etiqueta: 'Por qué se iba a dar de baja', tipo: 'texto-largo', obligatorio: true,
        ayuda: 'No se apuntó al programarla, y el expediente lleva los dos motivos.' }]),
      { id: 'motivo', etiqueta: 'Por qué se cancela la baja', tipo: 'texto-largo', obligatorio: true },
    ];
    const v = await pedirDatos(`Cancelar la baja de ${d.nombre_completo}`, campos, {
      textoBoton: 'Cancelar la baja', textoCancelar: 'Volver',
      nota: `Tenía la baja programada para el ${dmy(d.baja_prevista)}`
        + (yaDicho ? ` por: «${yaDicho}».` : '.')
        + ' No se le dará de baja y seguirá de alta, sin fecha de salida. Los dos motivos quedan en su expediente. '
        + 'Sus plazas desde el día siguiente se liberaron al programarla y no vuelven solas: si sigue en su coche, colócalo en el planificador.',
    });
    if (!v || !String(v.motivo || '').trim()) return;
    await hacer(() => enviar(`/plantilla/api/conductor/${d.id}/cancelar-baja`, 'POST',
      { motivo: v.motivo, motivoBaja: v.motivoBaja }));
  }

  /**
   * ETT → plantilla propia.
   *
   * NO es un campo que se edite: es un contrato que termina y otro que empieza.
   * El servidor cierra el periodo de la ETT el día antes, abre el propio, le
   * arrastra la antigüedad de la ETT y exige que su expediente esté completo
   * —mientras venía por la agencia la relación laboral era de ellos; al pasar a
   * plantilla es nuestra, y con ella la obligación de tener sus papeles.
   */
  async function accionAPropia(d) {
    const v = await pedirDatos(`${d.nombre_completo} pasa a plantilla propia`, [
      { id: 'desde', etiqueta: 'Primer día de contrato propio *', tipo: 'fecha', valor: fecha(new Date()),
        ayuda: 'El periodo de la ETT se cierra el día anterior. No puede ser antes de su alta en la ETT.' },
      { id: 'jornadaHoras', etiqueta: 'Jornada', tipo: 'lista', valor: valorJornadaDe(d),
        opciones: JORNADAS },
      { id: 'finPrueba', etiqueta: 'Fin del periodo de prueba', tipo: 'fecha' },
      { id: 'motivo', etiqueta: 'Motivo del cierre en la ETT', tipo: 'texto-largo' },
    ], { textoBoton: 'Pasar a plantilla propia',
         nota: 'Sigue en su coche y en su turno, y se le respeta la antigüedad desde que entró por '
             + (d.ett_nombre || 'la ETT') + '. Si le falta algún documento, el sistema lo dirá y no dejará.' });
    if (!v || !v.desde) return;
    await hacer(() => enviar(`/plantilla/api/conductor/${d.id}/a-propia`, 'POST', v));
  }

  /**
   * LA FECHA DE ALTA (08/10/2026): corregirla a quien ya se dio de alta, de
   * plantilla propia o de la ETT. Desde el 16/11/2026, también a quien ya ha
   * trabajado: como mucho hasta su primer día con horas. El servidor lo comprueba
   * con sus horas de BOLT y, si la fecha deja días trabajados fuera, dice cuál.
   */
  async function accionFechaAlta(d) {
    const v = await pedirDatos(`Fecha de alta de ${d.nombre_completo}`, [
      { id: 'alta', etiqueta: 'Fecha de alta', tipo: 'fecha', obligatorio: true, valor: d.alta ? fecha(d.alta) : '' },
    ], { textoBoton: 'Cambiar la fecha',
         nota: 'Si ya ha trabajado, puede ir como mucho hasta su primer día con horas. Su turno y sus plazas del planificador se mueven con ella. '
             + 'Queda en su historial quién la cambió y de qué a qué. '
             + 'Si ya tiene ficha de alta, vuelve a generarla para que salga con la nueva.' });
    if (!v || !v.alta) return;
    const r = await hacer(() => enviar(`/plantilla/api/conductor/${d.id}/fecha-alta`, 'POST', { alta: v.alta }));
    // Lo que se ha movido con el alta, dicho: si no, quien la cambia no sabe que
    // su plaza del planificador ya no empieza donde la dejó Tráfico.
    if (r && r.movidos && r.movidos.length) {
      const adelanta = r.alta < r.antes;
      await Dialogo.aviso({
        titulo: 'Fecha de alta cambiada', tono: 'info',
        html: `<p>Ahora entra el <b>${esc(fecha(r.alta))}</b>. Con ella se ha movido:</p><ul class="list-disc pl-5 mt-1">`
          + r.movidos.map(m => `<li>${esc(m.que)}${m.n > 1 ? ` (${m.n})` : ''}${m.quitadas ? ': quitadas' : ''}</li>`).join('') + '</ul>'
          + (adelanta ? '<p class="mt-2">Sus plazas del planificador no se adelantan: si tiene que trabajar antes, planifícalo allí.</p>' : ''),
      });
    }
  }

  /**
   * EL TIPO DE CONTRATO MAL PUESTO AL DARLE DE ALTA (27/10/2026): ETT ↔ propia,
   * el mismo contrato y con la misma alta. Solo en sus primeros 30 días (lo
   * vuelve a mirar el servidor). No es «Pasar a propia»: eso es otro contrato.
   */
  const contratoReciente = d => d.empleo_vigente && d.alta &&
    (Date.now() - new Date(d.alta).getTime()) / 86400000 <= 31;
  async function accionCorregirContrato(d) {
    const nuevo = d.empleo_tipo === 'ett' ? 'propia' : 'ett';
    const antes = d.empleo_tipo === 'ett' ? `ETT${d.ett_nombre ? ' · ' + d.ett_nombre : ''}` : 'plantilla propia';
    const despues = nuevo === 'ett' ? 'ETT' : 'plantilla propia';
    const ok = await Dialogo.confirmar({
      titulo: `Corregir el contrato de ${d.nombre_completo}`, tono: 'aviso',
      si: `Es de ${despues}`, no: 'Cancelar',
      html: `<p>Su contrato dice <b>${esc(antes)}</b> desde el <b>${esc(fecha(d.alta))}</b>.</p>
             <p class="mt-2">¿Se le dio de alta con el tipo equivocado? Se cambia a <b>${esc(despues)}</b>
             el mismo contrato, con la misma fecha de alta, y queda en su historial.</p>`
           + (nuevo === 'propia' ? `<p class="mt-2 text-telecab-muted text-sm">Si lo que pasa es que <b>ahora</b> pasa de la ETT a
             plantilla propia, cancela: eso es otro contrato y se hace con «Pasar a propia».</p>` : ''),
    });
    if (!ok) return;
    const r = await hacer(() => enviar(`/plantilla/api/conductor/${d.id}/corregir-contrato`, 'POST', { tipo: nuevo }));
    if (r && r.cambiado && window.Dialogo && Dialogo.hecho) Dialogo.hecho(`Contrato corregido: ${despues}`);
  }

  /**
   * ANULA EL ALTA de un nuevo que no ha llegado a trabajar (05/11/2026). No es
   * una baja: su contrato se borra, como si no se le hubiera dado de alta. El
   * servidor vuelve a mirar sus horas de BOLT antes de hacerlo.
   */
  async function accionAnularAlta(d) {
    const contrato = d.empleo_tipo === 'ett' ? `de la ETT${d.ett_nombre ? ' (' + d.ett_nombre + ')' : ''}` : 'de plantilla propia';
    const v = await pedirDatos(`Anular el alta de ${d.nombre_completo}`, [
      { id: 'motivo', etiqueta: 'Por qué se anula', tipo: 'texto-largo', obligatorio: true,
        ayuda: 'Por ejemplo: no se presentó, o se le dio de alta por error. Queda en su historial.' },
    ], { textoBoton: 'Seguir', textoCancelar: 'Volver',
         nota: `Su contrato ${contrato} del ${fecha(d.alta)} se borra, como si no se le hubiera dado de alta: `
             + 'no queda como baja. Con él se quitan su turno, sus libranzas y sus plazas del planificador. '
             + 'La persona, sus documentos y su cuenta de BOLT se quedan, y se le puede volver a dar de alta.' });
    if (!v || !String(v.motivo || '').trim()) return;
    const ok = await Dialogo.confirmar({
      titulo: `Anular el alta de ${d.nombre_completo}`, tono: 'peligro', si: 'Anular el alta', no: 'Volver',
      html: `<p>Se borra su contrato ${esc(contrato)} del <b>${esc(fecha(d.alta))}</b>.</p>
             <p class="mt-2 text-telecab-muted">Si ya se comunicó el alta a la Seguridad Social, a la gestoría o a la ETT,
             hay que avisarles: esto solo cambia el ERP.</p>`,
    });
    if (!ok) return;
    const r = await hacer(() => enviar(`/plantilla/api/conductor/${d.id}/anular-alta`, 'POST', { motivo: v.motivo }));
    if (r && r.anulada && window.Dialogo && Dialogo.hecho) Dialogo.hecho('Alta anulada');
  }

  // LA CAUSA DE LA BAJA (db/297, 26/11/2026): de una lista; el motivo de texto,
  // para los detalles. En una baja voluntaria de plantilla propia, su carta entra
  // sola en Firmas, con el día en que la comunicó.
  const CAUSAS_BAJA = [
    { valor: 'voluntaria', texto: 'Baja voluntaria' }, { valor: 'prueba', texto: 'No supera el periodo de prueba' },
    { valor: 'no_incorpora', texto: 'No se incorpora' }, { valor: 'despido_disciplinario', texto: 'Despido disciplinario' },
    { valor: 'despido_objetivo', texto: 'Despido objetivo' }, { valor: 'fin_contrato', texto: 'Fin de contrato' },
    { valor: 'otra', texto: 'Otra' },
  ];
  async function accionBaja(d) {
    const v = await pedirDatos(`Dar de baja a ${d.nombre_completo}`, [
      { id: 'fecha', etiqueta: 'Fecha de baja (su último día)', tipo: 'fecha',
        valor: d.baja_prevista ? dmy(d.baja_prevista) : fecha(new Date()) },
      { id: 'causa', etiqueta: 'Causa', tipo: 'lista', obligatorio: true, opciones: CAUSAS_BAJA },
      { id: 'comunicada', etiqueta: 'Día en que la comunicó (solo baja voluntaria)', tipo: 'fecha', valor: fecha(new Date()),
        ayuda: 'Es la fecha de su carta de baja voluntaria; el preaviso son los días de ese día a su último. En plantilla propia, la carta entra sola en Firmas.' },
      { id: 'motivo', etiqueta: 'Motivo (detalles, opcional)', tipo: 'texto-largo', valor: d.baja_prevista_motivo || '' },
    ], { textoBoton: 'Dar de baja',
         nota: 'Se cierran su empleo, su turno, sus libranzas y sus asignaciones. Su historial se conserva entero. '
             + 'Con una fecha futura, la baja se programa: sigue de alta y en su plaza hasta ese día.' });
    if (!v) return;
    // Programada, el motivo es obligatorio: si luego se cancela, es la mitad de su expediente.
    if (v.fecha && v.fecha > hoyMadrid() && !v.causa && !String(v.motivo || '').trim()) {
      return Dialogo.aviso({ titulo: 'Falta el motivo', tono: 'aviso',
        texto: 'Para programar una baja hay que decir por qué: si luego se cancela, queda en su expediente con el motivo de la cancelación.' });
    }
    if (!await confirmarBaja(d, v.fecha)) return;
    await darDeBaja(d, v.fecha, v.motivo, { causa: v.causa, comunicada: v.causa === 'voluntaria' ? v.comunicada : null });
  }

  // ---------- documentos ----------

  async function subirDocumento(d) {
    let tipos = [];
    try { tipos = (await api('/plantilla/api/tipos-documento')).tipos || []; }
    catch (e) { return alert(e.message); }

    const entrada = document.createElement('input');
    entrada.type = 'file';
    entrada.accept = 'image/*,application/pdf';
    entrada.onchange = async () => {
      const f = entrada.files && entrada.files[0];
      if (!f) return;
      if (f.size > 25 * 1024 * 1024) return alert('El archivo pasa de 25 MB.');

      const v = await pedirDatos(`Subir "${f.name}"`, [
        { id: 'tipo', etiqueta: 'Qué documento es', tipo: 'lista',
          opciones: tipos.map(t => ({ valor: t.codigo, texto: t.etiqueta + (t.obligatorio ? ' (obligatorio)' : '') })) },
        { id: 'fechaEmision', etiqueta: 'Fecha de emisión', tipo: 'fecha' },
        { id: 'fechaCaduca', etiqueta: 'Caduca el', tipo: 'fecha',
          ayuda: 'Opcional. Si se pone, el sistema avisa antes de que venza.' },
        { id: 'notas', etiqueta: 'Notas', tipo: 'texto-largo' },
      ], { textoBoton: 'Subir' });
      if (!v) return;

      const base64 = await new Promise(r => {
        const fr = new FileReader();
        fr.onload = () => r(String(fr.result).split(',')[1]);
        fr.readAsDataURL(f);
      });
      await hacer(() => enviar('/plantilla/api/documento', 'POST', {
        conductorId: d.id, nombre: f.name, mime: f.type, base64, ...v,
      }));
    };
    entrada.click();
  }

  /**
   * LA FICHA DE ALTA, desde Plantilla. Opcional: la mayoría entró antes de que
   * existiera. Si le faltan datos no se genera, y se dice cuáles.
   */
  async function generarFichaAlta(d, boton) {
    // LA FECHA DE ALTA SE ELIGE (08/10/2026). De plantilla propia es la de su
    // contrato, y cambiarla la cambia también allí (solo si aún no ha trabajado).
    // De la ETT, la ficha es la de su paso a plantilla propia: la fecha es el
    // primer día de su contrato propio, y el paso se hace aparte.
    const ett = d.empleo_vigente && d.empleo_tipo === 'ett';
    const propia = d.empleo_vigente && d.empleo_tipo === 'propia';
    const v = await pedirDatos('Ficha de alta', [{
      id: 'fecha', tipo: 'fecha', obligatorio: true,
      etiqueta: ett ? 'Primer día de su contrato propio' : 'Fecha de alta',
      valor: ett ? fecha(new Date().toISOString()) : (d.alta ? fecha(d.alta) : fecha(new Date().toISOString())),
      ayuda: ett
        ? 'Viene por la ETT: la ficha es la de su paso a plantilla propia. La fecha solo va en la ficha; el paso se hace con «Pasar a propia», con esta misma fecha.'
        : propia
          ? 'Es la fecha de alta de su contrato. Si la cambias, se cambia también en su contrato: si ya ha trabajado, como mucho hasta su primer día con horas.'
          : 'No tiene contrato abierto: la fecha solo va en la ficha.',
    }], { textoBoton: 'Generar la ficha' });
    if (!v || !v.fecha) return;

    boton.disabled = true;
    const antes = boton.innerHTML;
    boton.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> Generando…';
    try {
      const r = await enviar(`/plantilla/api/conductor/${d.id}/ficha-alta`, 'POST', { fechaInicio: v.fecha });
      await Dialogo.aviso({
        titulo: 'Ficha de alta generada', tono: 'ok',
        html: `<p class="text-sm">${esc(r.nombre)} · ${r.adjuntos} documento(s) dentro.</p>
               ${r.altaCambiada ? `<p class="text-sm mt-2">La fecha de alta de su contrato pasa del <b>${esc(fecha(r.altaCambiada.antes))}</b>
                 al <b>${esc(fecha(r.altaCambiada.alta))}</b>${r.altaCambiada.seguido ? ', y su contrato de la ETT acaba el día antes' : ''}.${
                 (r.altaCambiada.movidos || []).length ? ` Con ella se ha movido: ${esc(r.altaCambiada.movidos.map(m => m.que).join(', '))}.` : ''}</p>` : ''}
               <p class="text-sm mt-2 text-telecab-muted">Queda guardada en sus documentos.</p>`,
      });
      const id = plantilla.abierto;
      await plantilla.recargar();
      if (id) await plantilla.abrir(id, { historial: false });
    } catch (e) {
      boton.disabled = false;
      boton.innerHTML = antes;
      const falta = /no está completa: falta (.*)$/.exec(e.message);
      await Dialogo.aviso({
        titulo: falta ? 'Faltan datos para la ficha' : 'No se pudo generar la ficha', tono: falta ? 'aviso' : 'error',
        html: falta
          ? `<p class="text-sm">Le falta:</p><ul class="text-sm list-disc pl-5 mt-1">${falta[1].split(', ').map(x => `<li>${esc(x)}</li>`).join('')}</ul>
             <p class="text-sm mt-2 text-telecab-muted">Complétalo en sus datos y en sus documentos, y vuelve a intentarlo.</p>`
          : `<p class="text-sm">${esc(e.message)}</p>`,
      });
    }
  }

  async function retirarDocumento(doc, d) {
    const ok = await Dialogo.confirmar({
      titulo: 'Retirar el documento',
      tono: 'aviso', si: 'Retirar', no: 'Cancelar',
      html: `<p><b>${esc(doc.nombre_archivo)}</b></p>
             <p class="text-telecab-muted">El archivo NO se borra de Drive: solo deja de ser el vigente
             y desaparece de la ficha.</p>`,
    });
    if (!ok) return;
    await hacer(() => api(`/plantilla/api/documento/${doc.id}`, { method: 'DELETE' }));
  }

  // El tono de la calificación, el MISMO que en el cuadrante y en la ficha: una
  // C tiene que verse igual en las tres pantallas o parecerán cosas distintas.
  const TONO_LETRA = {
    A: 'bg-telecab-green/15 text-telecab-green border-telecab-green/40',
    B: 'bg-telecab-gold/15 text-telecab-gold border-telecab-gold/40',
    C: 'bg-telecab-warn/15 text-telecab-warn border-telecab-warn/40',
    D: 'bg-telecab-red/15 text-telecab-red border-telecab-red/40',
    'N/E': 'bg-telecab-muted/10 text-telecab-muted border-telecab-border',
  };
  const LETRAS = ['A', 'B', 'C', 'D', 'N/E'];

  /** El chip de la letra con su cuenta al pasar el ratón. */
  function chipLetra(f) {
    if (!f.calificacion) return '<span class="text-telecab-muted text-xs">—</span>';
    const n = v => (v == null ? '—' : String(v).replace('.', ','));
    const t = f.calificacion === 'N/E'
      ? 'Sin calificar todavía'
      : `${n(f.calificacion_total)} puntos · ${n(f.calificacion_horas)} h/día · `
        + `${n(f.calificacion_util)} % de utilización · ${n(f.calificacion_excesos)} exceso(s)`
        + (f.calificacion_tope ? ' · la baja el tope por velocidad' : '')
        + (window.FichaConductor && FichaConductor.mesCerrado(f.calificacion_hasta)
          ? ' · ' + FichaConductor.mesCerrado(f.calificacion_hasta) : '');
    return `<span class="inline-flex items-center justify-center min-w-[2rem] px-1.5 py-0.5 rounded-lg border
                 text-[11px] font-bold ${TONO_LETRA[f.calificacion] || TONO_LETRA['N/E']}"
                 title="${esc(t)}">${esc(f.calificacion)}${f.calificacion_tope ? '<i class="fa-solid fa-triangle-exclamation text-[8px] ml-0.5 align-middle"></i>' : ''}</span>`;
  }

  const plantilla = Listado.montar({
    raiz: '#modulo',
    titulo: 'Plantilla',
    icono: 'fa-id-card',
    // SE ABRE POR LA GENTE DE ALTA. Los de baja son casi la mitad de las filas y
    // no se miran nunca al entrar: estaban ahí empujando hacia abajo a los que
    // sí. Siguen a un clic, en su filtro y en su tarjeta.
    filtrosIniciales: { empleo: 'alta' },
    clave: 'id',
    origen: '/plantilla/api/lista',
    vacio: 'No hay nadie que coincida.',
    buscar: {
      texto: 'Buscar nombre, DNI, BOLT, coche…',
      // Se busca por lo que IDENTIFICA además de por el nombre: por eso están
      // el DNI, la cuenta de BOLT y la matrícula.
      campos: ['nombre_completo', 'nombre_legal', 'naf', 'dni_nie', 'bolt_id', 'matricula', 'telefono', 'zona'],
    },

    // EL EXCEL LLEVA EL PROMEDIO DEL MES (03/11/2026). La lista ya no lo trae:
    // para tres columnas que solo salen aquí, cada apertura de Plantilla rehacía
    // la bitácora entera. Se pide al pulsar «Excel» y se mete en las mismas
    // filas que el Listado va a volcar (las tres columnas soloExcel de abajo).
    exportar: async lst => {
      let media = null;
      try {
        const r = await fetch('/plantilla/api/media-mes').then(x => x.json());
        if (r && r.status === 'ok') media = r;
      } catch (e) { /* sin media: lo decide el bloque de abajo */ }
      // Los mismos valores que daba la lista: null donde no hay dato (la
      // columna sale vacía). `visibles()` devuelve estas mismas filas, así que
      // lo que se escribe aquí es lo que se vuelca.
      if (media) {
        lst.filas.forEach(f => {
          const h = media.porId[String(f.id)];
          f.horas_dia_media = h ? h.media : null;
          f.dias_trabajados_mes = h ? h.dias : null;
          f.ausencias_mes = h ? h.ausencias : null;
        });
      } else {
        // Sin promedio, el Excel sale igual —el resto vale—, pero se dice: tres
        // columnas vacías se confunden con «nadie trabajó».
        await Dialogo.aviso({ titulo: 'Excel sin el promedio del mes', tono: 'aviso',
          texto: 'No se pudo calcular el promedio de horas. El Excel sale con todo lo demás y esas tres columnas vacías.' });
      }
      // Esperándolo (03/11/2026): el botón del Excel sigue apagado hasta que
      // acaba la descarga. Sin el `await` se encendía antes y se podía pedir dos veces.
      await lst.exportar();
    },

    // LA FICHA DE PRUEBAS (db/281) se ve, con su etiqueta, pero no cuenta en
    // ningún número: ni «de alta», ni disponibles, ni los filtros.
    subtitulo: (v, t) => {
      t = t.filter(f => !f.es_prueba); v = v.filter(f => !f.es_prueba);
      const alta = t.filter(f => f.empleo_vigente !== false).length;
      const detalle = `${alta} de alta · ${t.length - alta} de baja`;
      return v.length === t.length ? `${t.length} personas · ${detalle}`
                                   : `${v.length} de ${t.length} · ${detalle}`;
    },

    kpis: (filas, extra) => {
      filas = filas.filter(f => !f.es_prueba);
      const r = extra.resumen || {};
      const h = r.huecos || {};
      const ett = (r.porTipo || []).find(x => x.tipo === 'ett');
      // La lista trae a TODOS, así que los contadores se calculan sobre quien
      // está de alta. "Disponibles hoy" contando a los que se fueron no
      // significaría nada.
      const deAlta = filas.filter(f => f.empleo_vigente !== false);
      const deBaja = filas.length - deAlta.length;
      // Contratados que TODAVÍA no han empezado. No cuentan como disponibles
      // hoy —no lo están— pero tampoco son una baja: son la gente que entra.
      const entran = deAlta.filter(f => f.aun_no_empieza);
      const ausentes = deAlta.filter(f => f.ausente && !f.aun_no_empieza).length;
      return [
        { etiqueta: 'De alta', valor: deAlta.length, tono: 'text',
          filtro: { id: 'empleo', valor: 'alta' },
          pie: `${ett ? ett.personas : 0} por ETT` },
        { etiqueta: 'Disponibles hoy', valor: deAlta.length - ausentes - entran.length, tono: 'green',
          pie: `${ausentes} ausentes` },
        // Solo aparece cuando hay alguien esperando a incorporarse. Es la lista
        // que hay que mirar el lunes: quién entra esta semana.
        ...(entran.length ? [{
          etiqueta: 'Entran pronto', valor: entran.length, tono: 'gold',
          filtro: { id: 'empleo', valor: 'entran' },
          pie: entran.map(f => fecha(f.alta)).sort()[0] + ' el primero',
        }] : []),
        { etiqueta: 'Baja en la empresa', valor: deBaja, tono: 'muted',
          filtro: { id: 'empleo', valor: 'baja' },
          pie: `${filas.length} en total` },
        { etiqueta: 'Fichas con huecos', valor: deAlta.filter(f => f.faltan.length).length, tono: 'warn',
          filtro: { id: 'ficha', valor: 'incompleta' },
          pie: `${h.sin_bolt || 0} sin BOLT · ${h.sin_telefono || 0} sin teléfono` },
        // EL PORTAL (db/333, 18/12/2026): quién de alta no tiene todavía los
        // avisos de los turnos. Solo si la lista trae el estado del portal.
        ...((() => {
          const con = deAlta.filter(f => f.portal);
          if (!con.length) return [];
          const falta = con.filter(f => f.portal.estado !== 'avisos');
          const n = e => con.filter(f => f.portal.estado === e).length;
          return [{
            etiqueta: 'Sin el portal al día', valor: falta.length, tono: falta.length ? 'warn' : 'green',
            filtro: { id: 'portal', valor: 'falta' },
            pie: `${n('avisos')} con avisos · ${n('sin_entrar')} sin entrar · ${n('no_puede')} no pueden`,
          }];
        })()),
        // SIN LEGAJO (db/284): la plantilla propia en alta sin el código de la
        // gestoría. Solo si hay alguno, y solo para quien lleva esos datos.
        ...((() => {
          const sin = deAlta.filter(f => (f.faltan || []).includes('legajo de la gestoría'));
          return sin.length && !SOLO_OPERATIVO ? [{
            etiqueta: 'Sin legajo', valor: sin.length, tono: 'warn',
            filtro: { id: 'ficha', valor: 'sin_legajo' },
            pie: 'plantilla propia: pedirlo a la gestoría',
          }] : [];
        })()),
        // Solo cuando hay alguien en C o D: es la lista con la que se sienta uno
        // a hablar, y si no hay nadie, la tarjeta sobra.
        ...((() => {
          const flojos = deAlta.filter(f => f.calificacion === 'C' || f.calificacion === 'D');
          return flojos.length ? [{
            etiqueta: 'En C o D', valor: flojos.length, tono: 'red',
            filtro: { id: 'letra', valor: flojos.some(f => f.calificacion === 'D') ? 'D' : 'C' },
            pie: `${deAlta.filter(f => f.calificacion === 'A').length} en A · ${deAlta.filter(f => f.calificacion === 'B').length} en B`,
          }] : [];
        })()),
      ];
    },

    acciones: [
      // Solo RRHH da de alta. Trafico ve la plantilla pero no contrata.
      ...(SOLO_OPERATIVO ? [] : [{ texto: 'Dar de alta', icono: 'fa-user-plus', onClick: altaNueva }]),
      ...(SOLO_OPERATIVO ? [] : [{ texto: 'Enlazar BOLT', icono: 'fa-link', onClick: autoEnlazarBolt }]),
      { texto: 'Datos', icono: 'fa-clock-rotate-left', principal: false, onClick: verFrescura },
      ...(SOLO_OPERATIVO ? [] : [{ texto: 'Excel gestoría', icono: 'fa-building-columns',
        principal: false, onClick: excelGestoria }]),
      // El código de la gestoría (db/284): quién no lo tiene y cargarlo de un Excel.
      ...(SOLO_OPERATIVO ? [] : [{ texto: 'Legajos', icono: 'fa-id-badge',
        principal: false, onClick: verLegajos }]),
    ],

    filtros: [
      {
        // Lo primero que se decide al mirar la plantilla: ¿gente de ahora, o
        // también la que ya se fue?
        id: 'empleo', etiqueta: 'De alta o de baja', textoTodos: 'Toda la plantilla',
        pasa: (f, v) => v === 'alta' ? f.empleo_vigente !== false
          : v === 'entran' ? Boolean(f.aun_no_empieza)
            : f.empleo_vigente === false,
        opciones: (filas) => {
          const entran = filas.filter(f => f.aun_no_empieza).length;
          return [
            { valor: 'alta', texto: 'De alta', cuenta: filas.filter(f => f.empleo_vigente !== false && !f.es_prueba).length },
            // Solo se ofrece si hay alguien: un filtro que siempre da cero es ruido.
            ...(entran ? [{ valor: 'entran', texto: 'Entran pronto', cuenta: entran }] : []),
            { valor: 'baja', texto: 'De baja', cuenta: filas.filter(f => f.empleo_vigente === false).length },
          ];
        },
      },
      {
        // Con qué letra está cada uno. Es la pregunta que se hace de verdad al
        // abrir la plantilla: "a quién tengo en D".
        id: 'letra', etiqueta: 'Letra', campo: 'calificacion', textoTodos: 'Todas las letras',
        opciones: (filas) => LETRAS
          .map(l => ({ valor: l, texto: l === 'N/E' ? 'Sin calificar' : 'Letra ' + l,
            cuenta: filas.filter(f => f.calificacion === l).length }))
          // Una letra que no tiene a nadie es ruido en el desplegable.
          .filter(o => o.cuenta),
      },
      {
        id: 'situacion', etiqueta: 'Situación', campo: 'situacion', textoTodos: 'Todas las situaciones',
        opciones: (filas, extra) => (extra.resumen && extra.resumen.porSituacion || [])
          .map(s => ({ valor: s.codigo, texto: s.etiqueta, cuenta: s.personas })),
      },
      {
        id: 'tipo', etiqueta: 'Contrato', campo: 'empleo_tipo', textoTodos: 'Propia y ETT',
        opciones: (filas, extra) => (extra.resumen && extra.resumen.porTipo || [])
          .map(t => ({ valor: t.tipo, texto: t.tipo === 'ett' ? 'ETT' : 'Propia', cuenta: t.personas })),
      },
      {
        id: 'turno', etiqueta: 'Turno', campo: 'turno_id', textoTodos: 'Todos los turnos',
        opciones: () => (CAT.turnos || []).map(t => ({ valor: t.id, texto: t.etiqueta })),
      },
      {
        // Estos dos no filtran por una columna: filtran por una condición.
        id: 'coche', etiqueta: 'Coche', textoTodos: 'Con y sin coche',
        pasa: (f, v) => v === 'sin' ? !f.matricula : !!f.matricula,
        opciones: () => [{ valor: 'sin', texto: 'Sin coche' }, { valor: 'con', texto: 'Con coche' }],
      },
      {
        // EL PORTAL (db/333): a quién falta meter. «Sin el portal al día» junta
        // todo lo que no es «con avisos».
        id: 'portal', etiqueta: 'Portal', textoTodos: 'Todos con el portal',
        pasa: (f, v) => !!f.portal && (v === 'falta' ? f.portal.estado !== 'avisos'
          : v === 'solo' ? f.portal.soloPortal : f.portal.estado === v),
        opciones: (filas) => {
          const con = filas.filter(f => f.portal && !f.es_prueba);
          const n = fn => con.filter(fn).length;
          return [
            { valor: 'falta', texto: 'Sin el portal al día', cuenta: n(f => f.portal.estado !== 'avisos') },
            ...Object.keys(PORTAL).map(k => ({ valor: k, texto: PORTAL[k].texto, cuenta: n(f => f.portal.estado === k) })),
            { valor: 'solo', texto: 'Solo portal (desde el 18/12)', cuenta: n(f => f.portal.soloPortal) },
          ].filter(o => o.valor === 'falta' || o.cuenta);
        },
      },
      {
        id: 'ficha', etiqueta: 'Ficha', textoTodos: 'Completas e incompletas',
        pasa: (f, v) => (v === 'sin_legajo' ? f.faltan.includes('legajo de la gestoría')
          : v === 'incompleta' ? f.faltan.length > 0 : f.faltan.length === 0),
        opciones: () => [{ valor: 'incompleta', texto: 'Ficha incompleta' },
          ...(SOLO_OPERATIVO ? [] : [{ valor: 'sin_legajo', texto: 'Sin legajo de la gestoría' }])],
      },
    ],

    columnas: [
      { titulo: 'Conductor', campo: 'nombre_completo', clase: 'font-semibold whitespace-nowrap',
        pinta: (v, f) => esc(v) + (f.empleo_tipo === 'ett'
          ? ' <span class="text-[10px] px-1.5 py-0.5 rounded bg-telecab-violet/15 text-telecab-violet border border-telecab-violet/30">ETT</span>' : '')
          + (f.es_prueba ? ' <span class="text-[10px] px-1.5 py-0.5 rounded bg-telecab-warn/15 text-telecab-warn border border-telecab-warn/30" title="Ficha de pruebas: no cuenta como un alta">Pruebas</span>' : '') },
      // PROPIA O ETT, SOLO EN EL EXCEL (01/10/2026). En la tabla ya lo dice la
      // etiqueta junto al nombre, pero esa etiqueta no viaja a la hoja de
      // cálculo y allí no había forma de filtrar por contrato. A quien ya no
      // está no se le atribuye ninguno, igual que en «SS / ETT».
      { titulo: 'Contrato', soloExcel: true,
        valor: f => (f.empleo_vigente === false ? ''
          : f.empleo_tipo === 'ett' ? 'ETT' : f.empleo_tipo === 'propia' ? 'Propia' : '') },
      // EL PROMEDIO DE HORAS, SOLO EN EL EXCEL (14/10/2026, Camilo): BOLT MÁS las
      // justificadas («las J también cuentan en su jornada») del mes corrido, y
      // cada día que no salió cuenta como 0 h («los días de ausencia cuentan como
      // 0»). Es la media «contando la ausencia» de la bitácora hasta ayer
      // (bitacora.service.mediaDelMes). Al lado, de cuántos días sale.
      // El promedio de la casa (bitacora.service.promedioHoras): el mismo de la
      // bitácora, la ficha, la letra y los reportes.
      { titulo: 'Promedio h/día (BOLT + J aprobadas, ausencias a 0, mes corrido hasta ayer)', soloExcel: true, valor: f => f.horas_dia_media ?? '' },
      { titulo: 'Días trabajados (mes corrido)', soloExcel: true, valor: f => f.dias_trabajados_mes ?? '' },
      { titulo: 'Ausencias (mes corrido)', soloExcel: true, valor: f => f.ausencias_mes ?? '' },
      // El DNI ya no se pinta: identifica pero no se mira, y ocupaba el sitio
      // de lo que sí se mira. Se sigue pudiendo BUSCAR por él.
      { titulo: 'Letra', campo: 'calificacion', clase: 'text-center whitespace-nowrap',
        pinta: (v, f) => chipLetra(f) },
      { titulo: 'Situación', campo: 'situacion_etiqueta',
        pinta: (v, f) => etiqueta(v, tonoSituacion(f.situacion)) },
      { titulo: 'Turno', campo: 'turno', clase: 'whitespace-nowrap',
        pinta: v => v ? esc(v) : '<span class="text-telecab-muted">—</span>' },
      // Pequeño a propósito: acompaña al turno, no compite con él.
      { titulo: 'Libra', campo: 'libranzas', clase: 'whitespace-nowrap',
        pinta: (v, f) => !v ? '<span class="text-telecab-muted text-xs">—</span>'
          : `<span class="text-telecab-muted text-xs tracking-wide" title="${
              f.libranzas_del_cuadrante ? 'Días que libra según su plaza en el cuadrante' : 'Patrón de libranza puesto a mano'
            }">${esc(v)}</span>` },
      { titulo: 'Coche', campo: 'matricula', clase: 'whitespace-nowrap',
        pinta: (v, f) => !v
          ? '<span class="text-telecab-muted">—</span>'
          : (f.plazas_abiertas > 1
              ? `<span class="text-telecab-warn" title="${esc(f.plazas_abiertas)} plazas abiertas a la vez"><i class="fa-solid fa-triangle-exclamation"></i> </span>` : '') +
            `<span class="font-semibold">${esc(v)}</span>` +
            (f.zona ? ` <span class="text-telecab-muted text-xs">${esc(f.zona)}</span>` : '') },
      { titulo: 'Teléfono', campo: 'telefono', clase: 'whitespace-nowrap tabular-nums' },
      // Solo `valor` (texto), no `campo`: el Excel se queda con `campo` si lo
      // hay, y el estado del portal es un objeto.
      { titulo: 'Portal', clase: 'whitespace-nowrap',
        valor: f => textoPortal(f), pinta: (v, f) => pintaPortal(f) },
      // EL CORREO, SOLO EN EL EXCEL (20/11/2026, Camilo): es al que le llega el
      // código del portal de conductores. Vacío si no lo tiene en la ficha, para
      // que RRHH filtre las celdas vacías y sepa a quién pedírselo.
      { titulo: 'Correo electrónico', soloExcel: true, valor: f => (f.email || '').trim() },
      // LA DIRECCIÓN Y LA ZONA, SOLO EN EL EXCEL (26/10/2026, Camilo): «que me
      // salga también la dirección de los conductores y la zona que tienen
      // puesta en el planificador». La zona es la de la casita del planificador
      // (el barrio: Aluche, San Blas…), no la base del coche, que va junto a la
      // matrícula.
      { titulo: 'Dirección', soloExcel: true, valor: f => (f.direccion || '').trim() || 'Sin dirección en plantilla' },
      { titulo: 'Zona (planificador)', soloExcel: true, valor: f => (f.barrio || '').trim() },
      { titulo: 'Desde', campo: 'alta', clase: 'tabular-nums whitespace-nowrap',
        pinta: (v, f) => {
          // Si ya no está, lo que importa es CUÁNDO se fue, no cuándo entró.
          if (f.empleo_vigente === false) {
            return f.fecha_baja
              ? `<span class="text-telecab-muted">baja ${esc(fecha(f.fecha_baja))}</span>`
              : '<span class="text-telecab-muted">—</span>';
          }
          return !v ? '' : esc(fecha(v)) +
            (f.anios >= 1 ? ` <span class="text-telecab-muted text-xs">${esc(f.anios)} a</span>` : '');
        } },
      // Quién le cotiza: su número de la Seguridad Social si es de plantilla
      // propia, o el nombre de la ETT si va por una. Quien va por ETT no tiene
      // NAF con nosotros — lo cotiza la ETT — y por eso son excluyentes.
      { titulo: 'SS / ETT', campo: 'naf', clase: 'whitespace-nowrap',
        // A quien ya no está no se le atribuye nada: sin periodo abierto no se
        // sabe por quién estaba contratado.
        pinta: (v, f) => f.empleo_vigente === false
          ? '<span class="text-telecab-muted">—</span>'
          : f.empleo_tipo === 'ett'
            ? `<span class="text-telecab-violet" title="Empresa de trabajo temporal">${esc(f.ett_nombre || 'ETT')}</span>`
            : (v
                ? `<span class="tabular-nums" title="Número de afiliación a la Seguridad Social">${esc(naf(v))}</span>`
                : '<span class="text-telecab-warn" title="Sin número de la Seguridad Social">—</span>') },
      { titulo: 'Ficha', campo: 'faltan', clase: 'text-center', pinta: (v, f) => faltan(f) },
    ],

    // ---------- la ficha ----------

    detalle: {
      origen: id => `/plantilla/api/ficha/${id}`,
      titulo: d => d.nombre_completo,
      // La foto, al lado del nombre. Ver `pintarFoto`.
      avatar: (d, hueco) => pintarFoto(d, hueco),
      acciones: [
        { texto: 'Situación', icono: 'fa-user-clock', principal: true,
          visible: d => d.empleo_vigente, onClick: accionSituacion },
        // El TURNO y las LIBRANZAS no se editan desde aquí: los decide el
        // planificador, que es donde vive la plaza. Cambiarlos en la ficha
        // creaba una segunda verdad que al día siguiente el cuadrante pisaba.
        // OJO CON LA FLECHA: el listado llama `onClick(d, this)`, y ese `this` es
        // el propio componente. Pasando `accionDatos` a pelo, el componente
        // entraba como `soloGrupo` y no casaba con ningún apartado, así que el
        // botón contestaba «Tu rol no puede editar los campos de "[object
        // Object]"» — a todo el mundo, tuviera el rol que tuviera.
        { texto: 'Editar datos', icono: 'fa-pen', visible: () => !SOLO_OPERATIVO,
          onClick: d => accionDatos(d) },
        // Solo a quien está de alta POR UNA ETT: al de plantilla propia no hay
        // nada que convertirle.
        // Corregir la fecha de alta (08/10/2026); a quien ya ha trabajado, como
        // mucho hasta su primer día con horas (16/11/2026).
        { texto: 'Fecha de alta', icono: 'fa-calendar-day',
          visible: d => !SOLO_OPERATIVO && d.empleo_vigente, onClick: d => accionFechaAlta(d) },
        { texto: 'Pasar a propia', icono: 'fa-building-user',
          visible: d => !SOLO_OPERATIVO && d.empleo_vigente && d.empleo_tipo === 'ett',
          onClick: accionAPropia },
        // El tipo mal puesto al darle de alta, en su primer mes (27/10/2026).
        { texto: 'Corregir contrato', icono: 'fa-file-pen',
          visible: d => !SOLO_OPERATIVO && contratoReciente(d), onClick: accionCorregirContrato },
        // LAS EXTRAS (06/10/2026). Ocupa el sitio del botón «Jornada», que se
        // fue dentro de «Editar datos»: uno o varios meses, día a día.
        { texto: 'Extras', icono: 'fa-file-invoice-dollar',
          visible: d => !SOLO_OPERATIVO && d.empleo_vigente, onClick: accionExtras },
        // EL INFORME DE JORNADA PARA EL SMAC (módulo 5, 25/11/2026): PDF y Excel
        // por rango de fechas, para legal y los abogados. Con su llave.
        { texto: 'Informe de jornada', icono: 'fa-scale-balanced',
          visible: () => PUEDE_INFORME, onClick: d => informeJornada(d) },
        // LA INDUCCIÓN DEL BLOQUEO DE MOTOR (26/10/2026): «El WhatsApp del coche».
        { texto: 'Vídeo del bloqueo', icono: 'fa-film',
          visible: d => !SOLO_OPERATIVO && d.empleo_vigente && !!d.telefono,
          onClick: d => videoBloqueo({ id: d.id, nombre: d.nombre_completo }) },
        { texto: 'Dar de baja', icono: 'fa-user-minus', peligro: true,
          visible: d => !SOLO_OPERATIVO && d.empleo_vigente, onClick: accionBaja },
        // ANULAR EL ALTA (05/11/2026): solo a los nuevos (hasta 30 días), y
        // encendido solo si el sistema sabe que no ha trabajado ni un minuto. Si
        // no se puede, sale apagado y dice por qué (lo decide el servidor).
        { texto: 'Anular el alta', icono: 'fa-user-xmark', peligro: true,
          visible: d => !SOLO_OPERATIVO && d.empleo_vigente && !!d.anular_alta,
          activa: d => !!(d.anular_alta && d.anular_alta.puede),
          ayuda: d => (d.anular_alta ? d.anular_alta.porque : ''),
          onClick: accionAnularAlta },
        // Con la baja programada para una fecha futura (db/191). Deja expediente (db/193).
        { texto: 'Cancelar la baja', icono: 'fa-rotate-left',
          visible: d => !SOLO_OPERATIVO && d.empleo_vigente && !!d.baja_prevista, onClick: accionCancelarBaja },
        // Solo aparece si está de baja: es la vuelta, no un alta nueva.
        { texto: 'Volver a dar de alta', icono: 'fa-user-check', principal: true,
          visible: d => !SOLO_OPERATIVO && !d.empleo_vigente, onClick: volverAAlta },
        // LO QUE SE LE DEBE AL IRSE. Quien causa baja a mitad de mes deja dos
        // nóminas variables sin pagar —la del mes anterior y la del mes de la
        // baja— y ninguna de las dos llega ya por el camino normal. Se saca
        // desde aquí, que es donde estás cuando surge la pregunta.
        { texto: 'Finiquito', icono: 'fa-file-signature',
          visible: d => !SOLO_OPERATIVO && !d.empleo_vigente, onClick: accionFiniquitoNuevo },
        { texto: 'Extras pendientes', icono: 'fa-file-invoice-dollar',
          visible: d => !SOLO_OPERATIVO && !d.empleo_vigente, onClick: accionFiniquito },
      ],
      // La cabecera de arriba lo dice TODO: la hoja no vuelve a repetir el nombre
      // ni la línea de identidad, que es lo que hacía que pareciera dos fichas.
      // Quien ya se fue no tiene contrato vivo: se dice el ÚLTIMO que tuvo, no
      // «Plantilla propia» por defecto (20/10/2026, ver conductores.repo).
      subtitulo: d => [
        d.dni_nie,
        (t => (t === 'ett' ? `ETT${(d.empleo_tipo ? d.ett_nombre : d.ultimo_ett_nombre) ? ' · ' + (d.empleo_tipo ? d.ett_nombre : d.ultimo_ett_nombre) : ''}`
          : t === 'propia' ? 'Plantilla propia' : null))(d.empleo_tipo || d.ultimo_tipo),
        (d.jornada_horas || d.ultimo_jornada_horas) ? (d.jornada_horas || d.ultimo_jornada_horas) + ' h/semana' : null,
        (d.alta || d.ultimo_alta) ? 'alta ' + fecha(d.alta || d.ultimo_alta) : null,
        // EL ID DE BOLT NO VA AQUI: son 36 caracteres que no lee nadie y
        // ensanchaban la cabecera hasta tirar los botones a otra fila. Se ve en
        // el bloque de las cuentas de BOLT. Lo que si se dice es que NO tiene
        // cuenta, que es corto y es un problema.
        d.bolt_id ? null : 'sin cuenta de BOLT',
      ].filter(Boolean).join(' · '),

      bloques: [
        {
          // LA HOJA DE LA PERSONA, lo primero y sin título: es la ficha entera de
          // un vistazo —calificación, mes, papeles, conducción y lo hablado— y
          // debajo quedan los bloques que tienen ACCIONES (documentos, teléfonos,
          // cuentas) y los historiales, que son otra cosa: el detalle de auditoría.
          titulo: null,
          pinta: (d, hueco) => {
            hueco.className = 'p-5';
            hueco.innerHTML = '<p class="text-sm text-telecab-muted">Cargando la ficha…</p>';
            api(`/plantilla/api/ficha360/${d.id}`).then(f => {
              FichaConductor.pintar(hueco, f, {
                persona: d,
                estado: d.situacion_etiqueta,
                estadoClase: {
                  green: 'border-telecab-green/40 text-telecab-green bg-telecab-green/10',
                  warn: 'border-telecab-warn/40 text-telecab-warn bg-telecab-warn/10',
                  red: 'border-telecab-red/40 text-telecab-red bg-telecab-red/10',
                }[tonoSituacion(d.situacion)] || 'border-telecab-border text-telecab-muted',
                fecha,
                // LA HOJA ES EDITABLE: cada apartado con su lápiz, y el lápiz abre
                // los campos DE ESE apartado, no los treinta de la ficha. Lo que se
                // puede tocar lo decide el rol, igual que antes.
                puedeEditar: !SOLO_OPERATIVO,
                onEditar: grupo => accionDatos(d, grupo),
                onSituacion: d.empleo_vigente ? () => accionSituacion(d) : null,
                onLibranzas: libranzaEditable(d) ? () => accionLibranzas(d) : null,
              });
            }).catch(e => {
              hueco.innerHTML = `<p class="text-sm text-telecab-red">No se pudo cargar la ficha: ${esc(e.message)}</p>`;
            });
          },
        },
        {
          // EL EXPEDIENTE DE RR. HH. (26/11/2026): vacaciones, ausencias y bajas,
          // permisos, sanciones, cartas a firma, descuentos, finiquito y efectivo.
          // Cada sección solo si quien mira tiene la llave de su módulo.
          titulo: 'Expediente de RR. HH.', icono: 'fa-folder-tree',
          pinta: (d, hueco) => {
            hueco.className = 'p-5';
            hueco.innerHTML = '<p class="text-sm text-telecab-muted">Cargando…</p>';
            api(`/plantilla/api/conductor/${d.id}/expediente`).then(r => { hueco.innerHTML = expedienteHtml(r); })
              .catch(e => { hueco.innerHTML = `<p class="text-sm text-telecab-red">No se pudo cargar: ${esc(e.message)}</p>`; });
          },
        },
        {
          titulo: 'Documentos', icono: 'fa-folder-open',
          pinta: (d, hueco) => {
            hueco.className = 'p-5 space-y-3';
            hueco.innerHTML = '<p class="text-sm text-telecab-muted">Cargando…</p>';
            // Se piden aparte y no con la ficha: son una consulta más y la
            // mayoría de las veces se mira la ficha sin abrir los papeles.
            api(`/plantilla/api/conductor/${d.id}/documentos`).then(r => {
              const lista = r.documentos || [];
              hueco.innerHTML = `
                <div class="flex items-center gap-2">
                  <button data-subir class="flex items-center gap-2 px-3 py-1.5 rounded-xl text-sm font-semibold
                          bg-telecab-gold text-telecab-dark shadow-gold">
                    <i class="fa-solid fa-upload"></i> Subir documento</button>
                  ${SOLO_OPERATIVO ? '' : `<button data-ficha-alta class="flex items-center gap-2 px-3 py-1.5 rounded-xl text-sm
                          bg-telecab-card2 border border-telecab-border hover:border-telecab-gold/50"
                          title="Opcional. La misma ficha que genera Selección, con sus papeles dentro. Queda guardada aquí.">
                    <i class="fa-solid fa-file-pdf"></i> ${lista.some(x => x.tipo === 'ficha_alta') ? 'Rehacer la ficha de alta' : 'Generar la ficha de alta'}</button>`}
                  <span class="text-xs text-telecab-muted">${lista.length} documento(s)</span>
                </div>
                ${lista.length ? `
                <div class="overflow-x-auto -mx-5 mt-1">
                  <table class="w-full text-sm">
                    <thead class="bg-telecab-card2 text-telecab-muted text-[11px] uppercase tracking-wider">
                      <tr>
                        <th class="text-left font-semibold px-5 py-2">Documento</th>
                        <th class="text-left font-semibold px-5 py-2">Archivo</th>
                        <th class="text-left font-semibold px-5 py-2">Caduca</th>
                        <th class="w-20"></th>
                      </tr>
                    </thead>
                    <tbody class="divide-y divide-telecab-border/60">
                      ${lista.map(x => `
                        <tr>
                          <td class="px-5 py-2">${esc(x.tipo_etiqueta)}
                            ${x.obligatorio ? '<span class="text-[10px] text-telecab-muted">obligatorio</span>' : ''}</td>
                          <td class="px-5 py-2 text-telecab-muted truncate max-w-[16rem]">${esc(x.nombre_archivo)}</td>
                          <td class="px-5 py-2 whitespace-nowrap">
                            ${x.fecha_caduca
                              ? `<span class="text-telecab-${x.caducado ? 'red' : (x.dias_caduca <= 30 ? 'warn' : 'muted')}">
                                   ${esc(fecha(x.fecha_caduca))}${x.caducado ? ' (caducado)' : ''}</span>`
                              : '<span class="text-telecab-muted">—</span>'}</td>
                          <td class="px-5 py-2 text-right whitespace-nowrap">
                            <a href="/plantilla/api/documento/${x.id}/descargar" target="_blank"
                               class="text-telecab-muted hover:text-telecab-gold px-1" title="Abrir">
                               <i class="fa-solid fa-arrow-up-right-from-square text-xs"></i></a>
                            <button data-retirar="${x.id}" class="text-telecab-muted hover:text-telecab-red px-1"
                                    title="Retirar del índice (el archivo no se borra)">
                               <i class="fa-solid fa-xmark text-xs"></i></button>
                          </td>
                        </tr>`).join('')}
                    </tbody>
                  </table>
                </div>` : '<p class="text-sm text-telecab-muted">Todavía no tiene ningún documento subido.</p>'}`;

              hueco.querySelector('[data-subir]').addEventListener('click', () => subirDocumento(d));
              const botonFicha = hueco.querySelector('[data-ficha-alta]');
              if (botonFicha) botonFicha.addEventListener('click', () => generarFichaAlta(d, botonFicha));
              hueco.querySelectorAll('[data-retirar]').forEach(b => b.addEventListener('click', () =>
                retirarDocumento(lista.find(x => String(x.id) === b.dataset.retirar), d)));
            }).catch(e => {
              hueco.innerHTML = `<p class="text-sm text-telecab-red">${esc(e.message)}</p>`;
            });
          },
        },
        {
          titulo: 'Teléfonos', icono: 'fa-phone',
          acciones: [{ texto: 'Cambiar', onClick: accionTelefono }],
          tabla: {
            datos: d => d.telefonos,
            vacio: 'Sin teléfono. El bot no puede escribirle.',
            columnas: [
              { titulo: 'Número', campo: 'e164', clase: 'tabular-nums font-semibold' },
              { titulo: 'Origen', campo: 'origen' },
              { titulo: 'Principal', campo: 'principal',
                pinta: v => v ? '<i class="fa-solid fa-star text-telecab-gold"></i>' : '' },
              { titulo: 'Desde', campo: 'vigente_desde', pinta: v => fecha(v) },
              { titulo: 'Hasta', campo: 'vigente_hasta',
                pinta: v => v ? fecha(v) : '<span class="text-telecab-green">En uso</span>' },
            ],
          },
        },
        {
          // La cuenta que NO es suya pero con la que trabajó. Va en su propia
          // tarjeta y no mezclada con las de arriba: aquellas dicen quién es en
          // cada sistema, y esta dice un préstamo con fechas, que es otra cosa.
          titulo: 'Cuentas fantasma', icono: 'fa-user-secret',
          acciones: [
            { texto: 'Enlazar cuenta fantasma', visible: () => PUEDE_FANTASMA, onClick: accionFantasma },
            { texto: 'Cerrar', icono: 'fa-flag-checkered',
              visible: d => PUEDE_FANTASMA && (d.fantasmas || []).some(f => f.abierto),
              onClick: accionCerrarFantasma },
            { texto: 'Anular', icono: 'fa-ban',
              visible: d => PUEDE_FANTASMA && (d.fantasmas || []).some(f => !f.anulado),
              onClick: accionAnularFantasma },
          ],
          tabla: {
            datos: d => d.fantasmas,
            vacio: 'Ninguna. Aquí se apunta cuando sale a trabajar con la cuenta de otro.',
            columnas: [
              { titulo: 'Cuenta usada', campo: 'cuenta', clase: 'font-semibold' },
              { titulo: 'Desde', campo: 'desde', pinta: v => fecha(v) },
              { titulo: 'Hasta', campo: 'hasta',
                pinta: v => v ? fecha(v) : '<span class="text-telecab-green">La sigue usando</span>' },
              { titulo: 'Motivo', campo: 'motivo' },
              { titulo: 'Lo apuntó', campo: 'creadoPor' },
              { titulo: 'Estado', campo: 'anulado',
                pinta: (v, f) => v
                  ? etiqueta('Anulado' + (f.anuladoMotivo ? ' · ' + f.anuladoMotivo : ''), 'red')
                  : etiqueta('Cuenta sus horas', 'green') },
            ],
          },
        },
        {
          // EL LIBRO. Enlazar mueve horas —y por tanto nómina— de una persona a
          // otra, así que cada acción deja quién, cuándo, desde qué IP y con qué
          // dispositivo. Está para poder mirar atrás si algún día una cuenta se
          // usa desde donde no debe.
          titulo: 'Cuentas fantasma · quién lo tocó', icono: 'fa-clipboard-list',
          visible: d => (d.fantasmaLibro || []).length > 0,
          tabla: {
            datos: d => d.fantasmaLibro,
            vacio: 'Sin movimientos.',
            columnas: [
              { titulo: 'Cuándo', campo: 'cuando', clase: 'tabular-nums',
                pinta: v => fechaHora(v) },
              { titulo: 'Qué', campo: 'accion',
                pinta: v => etiqueta({ enlazar: 'Enlazó', fechas: 'Cambió fechas', anular: 'Anuló' }[v] || v,
                  v === 'anular' ? 'red' : v === 'fechas' ? 'gold' : 'green') },
              { titulo: 'Cuenta', campo: 'cuenta' },
              { titulo: 'Quién', campo: 'usuario', clase: 'font-semibold' },
              { titulo: 'Desde', campo: 'ip', clase: 'tabular-nums',
                // La IP a secas no le dice nada a nadie; «dentro» o «fuera» sí.
                // Se enseñan las dos: si la etiqueta fuera mal, la IP lo delata.
                pinta: (v, f) => {
                  if (!v) return '<span class="text-telecab-muted">—</span>';
                  const etq = f.enLaEmpresa === null ? ''
                    : f.enLaEmpresa
                      ? '<span class="ml-1 text-[10px] px-1.5 py-0.5 rounded border border-emerald-500/30 text-emerald-300">en la empresa</span>'
                      : '<span class="ml-1 text-[10px] px-1.5 py-0.5 rounded border border-amber-500/40 text-amber-300">fuera</span>';
                  return `<span class="text-telecab-muted">${esc(v)}</span>${etq}`;
                } },
              { titulo: 'Dispositivo', campo: 'agente', pinta: v => dispositivo(v) },
              { titulo: 'Detalle', campo: 'detalle', pinta: v => detalleLibro(v) },
            ],
          },
        },
        {
          titulo: 'Cuentas en otros sistemas', icono: 'fa-plug',
          acciones: [
            { texto: 'Enlazar BOLT', onClick: accionBolt },
            { texto: 'Soltar', icono: 'fa-link-slash',
              visible: d => !SOLO_OPERATIVO && (d.cuentas || []).some(c => c.id),
              onClick: accionSoltarBolt },
          ],
          tabla: {
            datos: d => d.cuentas,
            vacio: 'Sin cuenta de BOLT: no se le pueden imputar horas.',
            columnas: [
              { titulo: 'Sistema', campo: 'sistema', clase: 'uppercase font-semibold' },
              { titulo: 'Identificador', campo: 'externo_id', clase: 'tabular-nums' },
              { titulo: 'Nombre allí', campo: 'externo_nombre' },
              { titulo: 'Estado', campo: 'estado_externo',
                pinta: v => etiqueta(v, v === 'active' ? 'green' : 'muted') },
              { titulo: 'Hasta', campo: 'visto_hasta',
                pinta: v => v ? fecha(v) : '<span class="text-telecab-green">Vigente</span>' },
            ],
          },
        },
        {
          titulo: 'Empleo', icono: 'fa-file-contract',
          tabla: {
            datos: d => d.empleos,
            vacio: 'Sin periodos de empleo registrados.',
            columnas: [
              { titulo: 'Tipo', campo: 'tipo',
                pinta: (v, f) => etiqueta(v === 'ett' ? (f.ett_nombre || 'ETT') : 'Propia',
                  v === 'ett' ? 'violet' : 'green') },
              { titulo: 'Alta', campo: 'alta', pinta: v => fecha(v) },
              // Con las iniciales de quien la dio y, en la ayuda, cuándo la apuntó (19/10/2026).
              { titulo: 'Baja', campo: 'baja',
                pinta: (v, f) => (v ? fecha(v) + (f.baja_iniciales
                  ? ` <span class="ml-1 text-[10px] px-1.5 py-0.5 rounded border border-telecab-border text-telecab-muted font-semibold" ` +
                    `title="${esc(`Dio la baja: ${f.baja_por}${f.baja_puesta_at ? ' · lo apuntó el ' + fechaHora(f.baja_puesta_at) : ''}`)}">${esc(f.baja_iniciales)}</span>`
                  : '') : '<span class="text-telecab-green">En activo</span>') },
              { titulo: 'Antigüedad', campo: 'fecha_antiguedad', pinta: v => fecha(v) },
              { titulo: 'Motivo', campo: 'motivo_baja' },
            ],
          },
        },
        {
          // EL EXPEDIENTE DE BAJAS PROGRAMADAS (13/10/2026, db/191 y db/193): la
          // que tiene pendiente y las que se cancelaron, con los dos motivos.
          // Solo sale si hay algo.
          titulo: 'Bajas programadas', icono: 'fa-calendar-xmark',
          visible: d => (d.bajas_programadas || []).length > 0,
          tabla: {
            datos: d => d.bajas_programadas || [],
            columnas: [
              { titulo: 'Estado', campo: 'estado',
                pinta: v => etiqueta(v === 'pendiente' ? 'Pendiente' : 'Cancelada', v === 'pendiente' ? 'warn' : 'muted') },
              { titulo: 'Último día', campo: 'fecha', clase: 'tabular-nums whitespace-nowrap', pinta: v => esc(dmy(v)) },
              { titulo: 'Por qué se iba', campo: 'motivo_baja' },
              { titulo: 'Programada', campo: 'programada_at', clase: 'whitespace-nowrap',
                pinta: (v, f) => esc([f.programada_por, v ? fechaHora(v) : ''].filter(Boolean).join(' · ') || '—') },
              { titulo: 'Por qué se canceló', campo: 'motivo_cancelacion', pinta: v => esc(v || '—') },
              { titulo: 'Cancelada', campo: 'cancelada_at', clase: 'whitespace-nowrap',
                pinta: (v, f) => esc([f.cancelada_por, v ? fechaHora(v) : ''].filter(Boolean).join(' · ') || '—') },
            ],
          },
        },
        {
          titulo: 'Coches por los que ha pasado', icono: 'fa-car-side',
          tabla: {
            datos: d => d.coches,
            vacio: 'Nunca ha tenido plaza asignada.',
            columnas: [
              { titulo: 'Matrícula', campo: 'matricula', clase: 'font-semibold' },
              { titulo: 'Turno', campo: 'turno' },
              { titulo: 'Rol', campo: 'rol' },
              { titulo: 'Zona', campo: 'zona' },
              { titulo: 'Desde', campo: 'desde', pinta: v => fecha(v) },
              { titulo: 'Hasta', campo: 'hasta',
                pinta: v => v ? fecha(v) : '<span class="text-telecab-green">Ahora</span>' },
            ],
          },
        },
        {
          titulo: 'Historial de situaciones', icono: 'fa-clock-rotate-left',
          // Añadir un tramo va AQUÍ y no arriba con "Cambiar situación": no es
          // lo mismo cambiar lo de hoy que apuntar unos días de noviembre.
          acciones: [
            { texto: 'Añadir tramo', icono: 'fa-plus',
              visible: d => d.empleo_vigente, onClick: anadirAusencia },
          ],
          tabla: {
            datos: d => d.situaciones,
            vacio: 'Nunca ha estado ausente.',
            columnas: [
              { titulo: 'Situación', campo: 'etiqueta',
                pinta: (v, f) => etiqueta(v || f.estado, tonoSituacion(f.estado)) + (f.estado === 'permiso'
                  ? `<span class="block text-[11px] text-telecab-muted mt-0.5">${esc(tipoPermisoTxt(f.leave_type_code) || 'Sin tipo')}</span>` : '') },
              { titulo: 'Desde', campo: 'desde', pinta: v => fecha(v) },
              { titulo: 'Hasta', campo: 'hasta',
                // "Sigue" en ámbar y no en verde: una ausencia sin fecha de fin
                // no es una buena noticia, es alguien fuera del cuadrante
                // indefinidamente. En verde parecía que estaba bien.
                pinta: (v, f) => v ? fecha(v)
                  : `<span class="text-telecab-warn" title="Sin fecha de vuelta: no termina nunca">
                       <i class="fa-solid fa-triangle-exclamation mr-1"></i>Sin fin</span>` },
              { titulo: 'Días', pinta: (v, f) => {
                  if (!f.hasta) return '';
                  const dd = Math.round((new Date(f.hasta) - new Date(f.desde)) / 86400000) + 1;
                  // Unas vacaciones con sus dos días de libranza a mano (db/233).
                  const libra = f.estado === 'vacaciones' && (f.libra_dias || []).length
                    ? `<span class="block text-[11px] text-telecab-muted whitespace-nowrap" title="Los días que libra en estas vacaciones: no cuentan">libra ${esc(nombresLibra(f.libra_dias.map(Number)))}</span>` : '';
                  return `<span class="text-telecab-muted">${dd}</span>${libra}`;
                } },
              // DE DONDE SALIO ESTE TRAMO. Las tres preguntas que se hacen
              // justo despues de ver "Baja medica, del 18 al 20" son quien la
              // puso, por que, y donde esta el justificante. Antes habia que
              // abrir la ticketera y buscar a mano; ahora el tramo se acuerda
              // del ticket y desde el se llega a las tres.
              //
              // El enlace de Drive NO se copia aqui: se lee del ticket cada vez
              // que se pinta. Si el conductor vuelve a subir el certificado
              // corregido, esto ensena el bueno sin que nadie lo toque.
              { titulo: 'Motivo', campo: 'motivo', pinta: (v, f) => {
                  const t = f.ticket;
                  // Si el motivo es solo "Ticket RH-…", la pastilla de abajo ya
                  // lo dice: repetirlo seria el mismo codigo dos veces.
                  const texto = t && String(v || '').trim() === 'Ticket ' + t.codigo
                    ? '' : esc(v || '');
                  if (!t) return texto;
                  const papeles = (t.enlaces || []).map(e =>
                    `<a href="${esc(e.url)}" target="_blank" rel="noopener noreferrer"
                        title="${esc(e.nombre)} · ${esc(e.url)}"
                        class="px-1.5 py-0.5 rounded-md text-[10px] border border-telecab-border
                               text-telecab-gold hover:border-telecab-gold transition">
                       <i class="fa-solid fa-paperclip mr-1"></i>${esc(e.nombre || 'Justificante')}</a>`).join('');
                  return `${texto}<div class="flex flex-wrap items-center gap-1 ${texto ? 'mt-1' : ''}">
                      <a href="/ticketera?ticket=${encodeURIComponent(t.codigo)}"
                         title="Abrir el ticket del que salio esta ausencia"
                         class="px-1.5 py-0.5 rounded-md text-[10px] border border-telecab-border
                                text-telecab-muted hover:text-telecab-gold hover:border-telecab-gold transition">
                        <i class="fa-solid fa-ticket mr-1"></i>${esc(t.codigo)}</a>${papeles}
                    </div>`;
                } },
              // El responsable. Sale de quien tenia la sesion abierta al
              // aplicarlo, venga de la ficha o de la ticketera: no se escribe a
              // mano, asi que no se puede poner el nombre de otro.
              { titulo: 'Quién lo puso', campo: 'quien', clase: 'text-telecab-muted',
                pinta: v => v ? esc(v) : '<span class="text-telecab-muted">—</span>' },
            ],
            // Corregir aquí y no por base de datos. Las fechas mal puestas son
            // lo que deja a alguien de vacaciones hasta fin de año, y quien lo
            // sabe es quien está mirando esta tabla.
            acciones: [
              // Las de vacaciones, solo quien las aprueba (db/189), y solo a
              // futuro (16/10/2026): sin lápiz las que ya pasaron, sin papelera
              // las que ya empezaron. El servidor lo vuelve a mirar.
              { icono: 'fa-pen', titulo: 'Corregir las fechas', onClick: editarAusencia,
                visible: f => f.estado !== 'vacaciones' || (VAC.puede && !vacPasadas(f)) },
              { icono: 'fa-trash', titulo: 'Borrar (solo si se metió por error)', onClick: borrarAusencia,
                visible: f => f.estado !== 'vacaciones' || (VAC.puede && !vacEmpezadas(f)) },
            ],
          },
        },
        {
          titulo: 'Historial de turnos', icono: 'fa-arrows-rotate',
          visible: d => (d.turnos || []).length > 1,
          tabla: {
            datos: d => d.turnos,
            columnas: [
              { titulo: 'Turno', campo: 'etiqueta' },
              { titulo: 'Desde', campo: 'desde', pinta: v => fecha(v) },
              { titulo: 'Hasta', campo: 'hasta',
                pinta: v => v ? fecha(v) : '<span class="text-telecab-green">Ahora</span>' },
              { titulo: 'Origen', campo: 'origen', clase: 'text-telecab-muted' },
            ],
          },
        },
        {
          // Esto es lo que explica por qué un cruce con BOLT o con las hojas
          // salió bien o mal. Hoy no se puede consultar en ningún sitio.
          titulo: 'Con qué nombre le conoce cada sistema', icono: 'fa-fingerprint',
          visible: d => (d.alias || []).length > 0,
          tabla: {
            datos: d => d.alias,
            columnas: [
              { titulo: 'Sistema', campo: 'tipo', clase: 'text-telecab-muted' },
              { titulo: 'Nombre', campo: 'alias' },
              { titulo: 'Resuelve', campo: 'ambiguo',
                pinta: v => v
                  ? '<span class="text-telecab-warn"><i class="fa-solid fa-triangle-exclamation"></i> Ambiguo</span>'
                  : '<span class="text-telecab-green">Sí</span>' },
            ],
          },
        },
        {
          titulo: 'Patrón de libranza', icono: 'fa-calendar-week',
          visible: d => (d.patrones || []).length > 0,
          pinta: (d, hueco) => {
            hueco.className = 'p-5 space-y-3';
            hueco.innerHTML = d.patrones.map(p => `
              <div class="flex items-center gap-3 flex-wrap">
                <div class="flex gap-1">
                  ${[1, 2, 3, 4, 5, 6, 7].map(n => `
                    <span class="w-7 h-7 rounded-lg text-xs font-semibold flex items-center justify-center
                      ${p.dias.includes(n)
                        ? 'bg-telecab-gold text-telecab-dark'
                        : 'bg-telecab-card2 text-telecab-muted'}">${DIAS[n]}</span>`).join('')}
                </div>
                <span class="text-xs text-telecab-muted">
                  ${esc(fecha(p.desde))} → ${p.hasta ? esc(fecha(p.hasta)) : 'ahora'}
                </span>
              </div>`).join('');
          },
        },
      ],
    },
  });
})();
