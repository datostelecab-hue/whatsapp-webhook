// modules/RRHH/vistas/firmas.ejs — el envío a firma (módulo 6, db/293, 25/11/2026).
//
// Un documento para una persona. Diana sube el PDF y decide si se manda; los
// aprobados esperan a que Claude los mande por YouTrust en su nombre (con un
// «sí» en el chat por cada tanda); el firmado se adjunta.

(function () {
  const APRUEBA = !!Casa.datos().puedeAprobar;
  const { esc, etiqueta } = Listado.fmt;
  let ESTADOS = {}, TIPOS = {}, COMO = {};
  // Con la llave de mandar SMS certificados (db/317), al aprobar se elige el canal.
  let PUEDE_SMS = false;
  // Una plantilla de YouTrust no lleva PDF; sin SMS no hace falta el móvil.
  // La carta que sale de Sanciones (db/295) va por su origen: la plantilla «Carta de sanción».
  const como = f => ({ plantilla: null, sms: true, ...(COMO[f.origen === 'sancion' ? 'carta_sancion' : f.tipo] || {}) });
  const est = f => ESTADOS[f.estado] || { etiqueta: f.estado, tono: 'muted' };
  const quien = (cuando, por) => (cuando ? `${cuando}${por ? ` · ${por}` : ''}` : '—');
  const falta = f => [!como(f).plantilla && !f.documentos ? 'el PDF' : '', !f.firmante_email ? 'el email' : '',
    como(f).sms && !f.firmante_movil ? 'el móvil' : ''].filter(Boolean);
  const coma = n => String(n == null ? '' : n).replace('.', ',');
  const dmy = iso => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
  const esCarta = d => d.tipo === 'comunicacion' && !!d.detalle && !!d.detalle.semana;
  const porSms = d => d.canal === 'sms';
  // Puede salir por SMS certificado: la carta de horas (el PDF lo hace el ERP) o lo que lleva su PDF subido.
  const puedeIrPorSms = d => PUEDE_SMS && (esCarta(d) || (!como(d).plantilla && !!d.documentos));
  const DIA_SEMANA = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  const diaCorto = iso => `${DIA_SEMANA[new Date(iso + 'T12:00:00Z').getUTCDay()]} ${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

  Listado.montar({
    raiz: '#modulo',
    titulo: 'Firmas',
    icono: 'fa-file-signature',
    clave: 'id',
    origen: '/firmas/api/lista',
    vacio: 'No hay envíos que coincidan.',
    filtrosIniciales: { estado: 'abiertos' },
    buscar: { texto: 'Buscar persona o documento…', campos: ['nombre', 'titulo', 'legajo'] },

    subtitulo: (v, t) => (v.length === t.length ? `${t.length} envíos` : `${v.length} de ${t.length} envíos`),

    cifras: (filas, extra) => {
      if (extra && extra.estados) ESTADOS = extra.estados;
      if (extra && extra.tipos) TIPOS = extra.tipos;
      if (extra && extra.como) COMO = extra.como;
      if (extra && 'puedeSms' in extra) PUEDE_SMS = !!extra.puedeSms;
      const n = e => filas.filter(f => f.estado === e).length;
      return [
        { valor: n('borrador'), etiqueta: 'por aprobar', tono: 'warn', filtro: { id: 'estado', valor: 'borrador' } },
        { valor: n('aprobado'), etiqueta: 'aprobados, por enviar', tono: 'gold', filtro: { id: 'estado', valor: 'aprobado' } },
        { valor: n('enviado'), etiqueta: 'enviados, sin firmar', filtro: { id: 'estado', valor: 'enviado' } },
        { valor: n('error'), etiqueta: 'con error', tono: 'red', filtro: { id: 'estado', valor: 'error' } },
      ];
    },

    nota: (filas, extra) => [
      ...(extra && extra.sinTabla ? [{ tono: 'aviso', icono: 'fa-database', texto: 'Falta aplicar la migración db/293 en Migraciones.' }] : []),
      { icono: 'fa-circle-info', texto: 'Se firma por YouTrust, con un código por SMS al móvil del firmante. Los aprobados los manda el Bot telecab en nombre de quien los aprobó, cuando una persona lo pide. '
        + 'Al aprobar también se puede mandar ya como SMS certificado de Mensatek, con el PDF.' },
    ],

    filtros: [
      { id: 'estado', etiqueta: 'Estado', textoTodos: 'Cualquier estado',
        opciones: () => [{ valor: 'abiertos', texto: 'Sin terminar' }, ...Object.entries(ESTADOS).map(([valor, e]) => ({ valor, texto: e.etiqueta }))],
        pasa: (f, v) => (v === 'abiertos' ? ['borrador', 'aprobado', 'enviado', 'error'].includes(f.estado) : f.estado === v) },
      { id: 'tipo', etiqueta: 'Documento', campo: 'tipo', textoTodos: 'Cualquier documento',
        opciones: () => Object.entries(TIPOS).map(([valor, texto]) => ({ valor, texto })) },
    ],

    acciones: APRUEBA ? [
      { texto: 'Nuevo envío', icono: 'fa-plus', onClick: lst => nuevo(lst) },
      // Las comunicaciones de la semana, de golpe (las que no se pueden, se dice por qué).
      { id: 'aprobar-marcadas', texto: 'Aprobar marcadas', icono: 'fa-check-double', principal: false, activa: false,
        onClick: lst => aprobarMarcadas(lst) },
    ] : [],
    seleccion: APRUEBA,
    alSeleccionar: marcadas => {
      const b = document.querySelector('[data-accion="aprobar-marcadas"]');
      if (b) b.disabled = !marcadas.some(f => f.estado === 'borrador');
    },

    columnas: [
      { titulo: 'Entró', campo: 'creado', clase: 'whitespace-nowrap tabular-nums' },
      { titulo: 'Persona', campo: 'nombre', clase: 'font-semibold',
        pinta: (v, f) => esc(v) + (f.legajo ? `<span class="block text-xs font-normal text-telecab-muted tabular-nums">Legajo ${esc(f.legajo)}</span>` : '') },
      { titulo: 'Documento', campo: 'titulo', pinta: (v, f) => `${esc(v)}<span class="block text-xs text-telecab-muted">${esc(TIPOS[f.tipo] || f.tipo)}</span>` },
      { titulo: 'Falta', valor: f => (f.estado === 'borrador' ? falta(f).join(', ') : ''), clase: 'text-telecab-warn text-xs',
        pinta: v => (v ? esc(`Falta ${v}`) : '') },
      { titulo: 'Debe', valor: f => (f.detalle && f.detalle.debe != null ? f.detalle.debe : null), clase: 'whitespace-nowrap tabular-nums text-right',
        ayuda: 'Las comunicaciones de horas: lo que le faltó para llegar a su contrato esa semana.',
        pinta: v => (v == null ? '' : `${esc(coma(v))} h`) },
      { titulo: 'Estado', valor: f => est(f).etiqueta, pinta: (v, f) => etiqueta(v, est(f).tono) },
    ],

    detalle: {
      origen: id => `/firmas/api/envio/${encodeURIComponent(id)}`,
      titulo: d => d.titulo,
      subtitulo: d => `${TIPOS[d.tipo] || d.tipo} · ${d.nombre}`,
      acciones: [
        { texto: 'Aprobar', icono: 'fa-check', principal: true, visible: d => APRUEBA && d.estado === 'borrador', onClick: (d, l) => aprobar(d, l) },
        { texto: 'Personalizar la carta', icono: 'fa-pen-to-square', visible: d => APRUEBA && d.estado === 'borrador' && esCarta(d), onClick: (d, l) => personalizar(d, l) },
        { texto: 'Volver a borrador', icono: 'fa-rotate-left', visible: d => APRUEBA && ['aprobado', 'error'].includes(d.estado), onClick: (d, l) => accion(d, l, 'borrador', {}, 'Vuelve a borrador') },
        // Lo de YouTrust. Lo que salió por SMS se cierra solo con lo que dice Mensatek.
        { texto: 'Firmado', icono: 'fa-signature', visible: d => APRUEBA && d.estado === 'enviado' && !porSms(d), onClick: (d, l) => accion(d, l, 'cerrar', { estado: 'firmado' }, 'Firmado') },
        { texto: 'No lo firmó', icono: 'fa-user-xmark', visible: d => APRUEBA && d.estado === 'enviado' && !porSms(d), onClick: (d, l) => conNota(d, l, 'cerrar', { estado: 'rechazado' }, 'Qué pasó', 'Marcado: no lo firmó') },
        { texto: 'Caducado', icono: 'fa-hourglass-end', visible: d => APRUEBA && d.estado === 'enviado' && !porSms(d), onClick: (d, l) => accion(d, l, 'cerrar', { estado: 'caducado' }, 'Marcado caducado') },
        { texto: 'Descartar', icono: 'fa-ban', visible: d => APRUEBA && ['borrador', 'aprobado', 'error'].includes(d.estado), onClick: (d, l) => conNota(d, l, 'descartar', {}, 'Por qué no se manda', 'Descartado') },
      ],
      bloques: [
        { titulo: 'El envío', icono: 'fa-file-signature', campos: [
          { etiqueta: 'Estado', html: true, valor: d => etiqueta(est(d).etiqueta, est(d).tono) },
          { etiqueta: 'Documento', valor: d => TIPOS[d.tipo] || d.tipo },
          { etiqueta: 'Firmante', valor: d => d.firmante_nombre || d.nombre },
          { etiqueta: 'Email', html: true, valor: d => esc(d.firmante_email || '') || '<span class="text-telecab-warn">Falta en su ficha</span>' },
          { etiqueta: 'Móvil (código por SMS)', html: true, valor: d => esc(d.firmante_movil || '') || '<span class="text-telecab-warn">Falta en su ficha</span>' },
          { etiqueta: 'Cambió en la ficha', visible: d => d.firmanteHoy && ['borrador'].includes(d.estado) === false
              && (d.firmanteHoy.email !== d.firmante_email || d.firmanteHoy.movil !== d.firmante_movil),
            valor: d => `Hoy: ${d.firmanteHoy.email || 'sin email'} · ${d.firmanteHoy.movil || 'sin móvil'}` },
          { etiqueta: 'Entró', valor: d => quien(d.creado, d.creado_por_nombre) },
          { etiqueta: 'Aprobado', valor: d => quien(d.aprobado, d.aprobado_por_nombre) },
          { etiqueta: 'Enviado', valor: d => (d.enviado ? `${d.enviado} · ${d.enviado_por_nombre || ''}${d.en_nombre_de_nombre ? `, en nombre de ${d.en_nombre_de_nombre}` : ''}` : '—') },
          { etiqueta: 'En YouTrust', visible: d => !porSms(d), html: true, valor: d => (d.proveedor_url ? `<a class="underline" href="${esc(d.proveedor_url)}" target="_blank" rel="noopener noreferrer">Abrir el sobre</a>` : '—') },
          // Salió por SMS certificado (db/317): cómo va en Mensatek; el certificado, en /sms.
          { etiqueta: 'Por SMS certificado', visible: d => porSms(d), html: true, valor: d => {
            const s = d.sms || {};
            const como_ = s.error ? `<span class="text-telecab-red">${esc(s.error)}</span>`
              : esc([s.estado_texto || 'Enviado a Mensatek', s.entregado ? `entregado el ${s.entregado}` : '', s.abierto ? `abierto el ${s.abierto}` : '',
                s.certificado ? `certificado el ${s.certificado}` : ''].filter(Boolean).join(' · '));
            return `${como_}${d.sms_envio_id ? ` · <a class="underline" href="/sms#${encodeURIComponent(d.sms_envio_id)}">Ver el SMS y su certificado</a>` : ''}`;
          } },
          { etiqueta: 'Cerrado', valor: d => quien(d.cerrado, d.cerrado_por_nombre) },
          { etiqueta: 'Nota', valor: d => d.nota || '—', ancho: 'sm:col-span-2' },
          { etiqueta: 'Su ficha', html: true, valor: d => `<a class="underline" href="/plantilla#${encodeURIComponent(d.conductor_id)}">Abrir en Plantilla</a>${d.origen === 'finiquito' ? ` · <a class="underline" href="/finiquitos#${encodeURIComponent(d.origen_id)}">Su finiquito</a>` : ''}` },
        ] },
        // LA COMUNICACIÓN DE HORAS (db/294): la semana, lo pedido, lo hecho y cada día que quedó debiendo.
        { titulo: 'La semana', icono: 'fa-user-clock', visible: d => !!d.detalle && !!d.detalle.semana, pinta: (d, hueco) => {
          const x = d.detalle;
          const p = x.personalizada;
          hueco.className = 'p-5 space-y-3 text-sm';
          // Personalizada (db/317): lo calculado queda dicho, y quién y por qué lo cambió.
          const cuenta = p
            ? `<p>Del <b>${esc(dmy(x.semana.desde))}</b> al <b>${esc(dmy(x.semana.hasta))}</b>: hizo <b>${esc(coma(x.horas))} h</b>.
                 Lo calculado eran ${esc(coma(p.calculado.debe))} h (8 h por día planificado); <b>personalizada</b>, debe
                 <b class="text-telecab-red">${esc(coma(x.debe))} h</b>.</p>
               <p class="text-xs text-telecab-muted">Motivo: ${esc(p.motivo || '')}</p>`
            : `<p>Del <b>${esc(dmy(x.semana.desde))}</b> al <b>${esc(dmy(x.semana.hasta))}</b>${x.dias != null ? ` · ${esc(x.dias)} días de trabajo a 8 h` : ''}:
                 se le pedían <b>${esc(coma(x.objetivo))} h</b>, hizo <b>${esc(coma(x.horas))} h</b> y debe
                 <b class="text-telecab-red">${esc(coma(x.debe))} h</b>.</p>`;
          hueco.innerHTML = `${cuenta}
            <ul class="space-y-0.5">${(x.lineas || []).map(l => `<li>${esc(dmy(l.dia))} · ${l.tipo === 'ausencia'
              ? 'sin horas' : `hizo ${esc(coma(l.horas))} h`} · <b>debe ${esc(coma(l.debe))} h</b></li>`).join('')}</ul>
            <p class="text-xs text-telecab-muted">${porSms(d) ? 'Salió por SMS certificado, con la carta en PDF.'
              : `A firma va con la plantilla de YouTrust «${esc(como(d).plantilla || '')}», por correo y con código por SMS; por SMS certificado, con la carta en PDF.`}
              Lo que pondrá: <span class="whitespace-pre-line">${esc(x.incidencias || '')}</span> · Total ${esc(x.total || '')}.
              <a class="underline" href="/firmas/api/envio/${encodeURIComponent(d.id)}/carta.pdf" target="_blank" rel="noopener">Ver la carta en PDF</a></p>`;
        } },
        // LA CARTA DE BAJA VOLUNTARIA (db/297): lo que pondrá cada hueco de la plantilla.
        { titulo: 'La carta', icono: 'fa-door-open', visible: d => d.tipo === 'baja_voluntaria' && !!d.detalle, pinta: (d, hueco) => {
          const x = d.detalle;
          hueco.className = 'p-5 space-y-1 text-sm';
          hueco.innerHTML = `
            <p><b>DNI/NIE:</b> ${esc(x.dni || '') || '<span class="text-telecab-warn">falta en su ficha</span>'}</p>
            <p><b>Fecha de la carta:</b> ${esc(x.fecha || '')}</p>
            <p><b>Preaviso:</b> ${esc(x.preaviso || '')} días · <b>Último día:</b> ${esc(x.ultimoDia || '')}</p>
            <p class="text-xs text-telecab-muted">Se manda con la plantilla de YouTrust «${esc(como(d).plantilla || '')}», por correo y con código por SMS. El nombre lo pone YouTrust.</p>`;
        } },
        // LA CARTA DE UNA SANCIÓN (db/295): lo que pondrá cada hueco de la plantilla.
        { titulo: 'La carta', icono: 'fa-gavel', visible: d => d.origen === 'sancion' && !!d.detalle, pinta: (d, hueco) => {
          const x = d.detalle;
          hueco.className = 'p-5 space-y-2 text-sm';
          hueco.innerHTML = `
            <p><b>Hechos.</b> ${esc(x.hechos || '')}</p>
            <p><b>Calificación.</b> ${esc(x.calificacion || '')}</p>
            <p><b>Sanción.</b> ${esc(x.sancion || '')}</p>
            <p class="text-xs text-telecab-muted">Se manda con la plantilla de YouTrust «${esc(como(d).plantilla || '')}», con código por SMS.
              <a class="underline" href="/disciplina#${encodeURIComponent(d.origen_id)}">La sanción</a></p>`;
        } },
        { titulo: 'Documento a firmar', icono: 'fa-file-pdf', visible: d => !como(d).plantilla, pinta: (d, hueco) => {
          hueco.className = '';
          Adjuntos.montar(hueco, { tipo: 'firma_envio', dueno: d.id, titulo: 'El PDF que se manda a firmar',
            puedeAdjuntar: APRUEBA && d.estado === 'borrador', puedeQuitar: APRUEBA && d.estado === 'borrador' });
        } },
        { titulo: 'Firmado', icono: 'fa-signature', visible: d => ['enviado', 'firmado'].includes(d.estado) && !porSms(d), pinta: (d, hueco) => {
          hueco.className = '';
          Adjuntos.montar(hueco, { tipo: 'firma_firmada', dueno: d.id, titulo: 'El PDF firmado (descárgalo de YouTrust y súbelo aquí)',
            puedeAdjuntar: APRUEBA, puedeQuitar: APRUEBA });
        } },
      ],
    },
  });

  async function accion(d, lst, que, cuerpo, hecho) {
    const r = await Api.post(`/firmas/api/envio/${encodeURIComponent(d.id)}/${que}`, cuerpo || {}, { aviso: 'No se ha podido hacer', bloquea: true });
    if (!r) return;
    Dialogo.hecho(hecho);
    await lst.recargar();
  }

  async function conNota(d, lst, que, cuerpo, etiquetaNota, hecho) {
    const v = await Dialogo.formulario(hecho, [{ id: 'nota', etiqueta: etiquetaNota, tipo: 'texto-largo', obligatorio: true, minimo: 3, max: 2000 }],
      { textoBoton: 'Guardar' });
    if (v) await accion(d, lst, que, { ...cuerpo, nota: v.nota }, hecho);
  }

  // EL CANAL (db/317). Camilo: «que me deje escoger si lo apruebo para la gente
  // o enviarlo directamente por Mensatek con el adjunto por PDF».
  const CANALES = () => [
    { valor: 'youtrust', principal: true, texto: 'A firma por YouTrust' },
    { valor: 'sms', texto: 'Mandar ya por SMS certificado' },
    { valor: null, texto: 'Cancelar' },
  ];
  const explicaCanales = (cuantos, sujeto) => `
    <div class="space-y-2 text-sm">
      <p><b>A firma por YouTrust:</b> ${cuantos} en tu nombre, con un código por SMS para firmar. Espera a que se mande la tanda.</p>
      <p><b>SMS certificado de Mensatek:</b> ${sujeto} ahora mismo al móvil de su ficha, con el documento en PDF dentro.
        No se firma: Mensatek certifica la entrega. Gasta créditos de Mensatek.</p>
    </div>`;

  async function aprobar(d, lst) {
    if (puedeIrPorSms(d)) {
      const canal = await Dialogo.elegir({ titulo: 'Aprobar: por dónde sale', html: explicaCanales(`se mandará «${esc(d.titulo)}»`, 'sale'),
        opciones: CANALES() });
      if (!canal) return;
      if (canal === 'sms') {
        const ok = await Dialogo.confirmar({ titulo: 'Mandar por SMS certificado', si: 'Mandarlo', no: 'Cancelar', tono: 'aviso',
          texto: `Sale ya a ${d.firmante_nombre || d.nombre}, al móvil de su ficha, con el PDF. Una vez mandado no se puede deshacer.` });
        if (ok) await accion(d, lst, 'aprobar', { canal: 'sms' }, 'Mandado por SMS certificado');
        return;
      }
      return accion(d, lst, 'aprobar', { canal: 'youtrust' }, 'Aprobado: espera a que se mande');
    }
    const ok = await Dialogo.confirmar({ titulo: 'Aprobar para firma', si: 'Aprobar', no: 'Cancelar',
      texto: `Se mandará «${d.titulo}» a ${d.firmante_nombre || d.nombre} por YouTrust, en tu nombre, con un código por SMS. `
        + 'Queda esperando a que se mande la tanda. Se toman el email y el móvil de su ficha de ahora.' });
    if (ok) await accion(d, lst, 'aprobar', {}, 'Aprobado: espera a que se mande');
  }

  async function aprobarMarcadas(lst) {
    const marcadas = lst.filasSeleccionadas().filter(f => f.estado === 'borrador');
    if (!marcadas.length) return Dialogo.aviso({ titulo: 'Nada que aprobar', texto: 'Marca los que estén por aprobar.' });
    let canal = 'youtrust';
    if (marcadas.some(puedeIrPorSms)) {
      canal = await Dialogo.elegir({ titulo: `Aprobar ${marcadas.length}: por dónde salen`,
        html: explicaCanales('se mandarán', 'salen') + '<p class="text-xs text-telecab-muted mt-2">Los que no se puedan (sin móvil, sin PDF…) se quedan como estaban y se dice por qué.</p>',
        opciones: CANALES() });
      if (!canal) return;
    }
    const ok = await Dialogo.confirmar({ titulo: `Aprobar ${marcadas.length}`, si: canal === 'sms' ? 'Mandarlos' : 'Aprobarlos', no: 'Cancelar',
      tono: canal === 'sms' ? 'aviso' : undefined,
      texto: canal === 'sms' ? 'Salen ya por SMS certificado, cada uno con su PDF. Una vez mandados no se puede deshacer.'
        : 'Se mandarán a firmar en tu nombre cuando se mande la tanda. Los que no se puedan (sin email…) se quedan y se dice por qué.' });
    if (!ok) return;
    const r = await Api.post('/firmas/api/aprobar-varias', { ids: marcadas.map(f => f.id), canal }, { aviso: 'No se han podido aprobar', bloquea: true });
    if (!r) return;
    if (r.fallos.length) {
      await Dialogo.aviso({ titulo: `${r.aprobadas} aprobados, ${r.fallos.length} sin aprobar`, tono: 'aviso',
        html: `<ul class="text-sm space-y-1">${r.fallos.map(x => `<li>${esc(x.motivo)}</li>`).join('')}</ul>` });
    } else Dialogo.hecho(canal === 'sms' ? `${r.aprobadas} mandados por SMS certificado` : `${r.aprobadas} aprobados: esperan a que se mande la tanda`);
    if (lst.limpiarSeleccion) lst.limpiarSeleccion();
    await lst.recargar();
  }

  // PERSONALIZAR LA CARTA DE HORAS (db/317). Camilo: «si fue suspendido, cuántos
  // días quiero cobrarle, o cuántas horas de X día». Cada día de la semana, con lo
  // que fue, y las horas que debe; 0 = ese día no va en la carta.
  async function personalizar(d, lst) {
    let s;
    try { s = (await Api.get(`/firmas/api/envio/${encodeURIComponent(d.id)}/semana`)).semana; }
    catch (e) { return Dialogo.aviso({ titulo: 'No se pudo cargar la semana', texto: e.message, tono: 'error' }); }
    let partida = Object.fromEntries(s.dias.map(x => [x.dia, x.debe]));
    const totalContrato = Object.values(s.porContrato || {}).reduce((a, b) => a + b, 0);
    if (totalContrato > 0) {
      const v = await Dialogo.elegir({ titulo: 'Personalizar la carta', opciones: [
        { valor: 'contrato', principal: true, texto: `Partir de su contrato (${coma(Math.round(totalContrato * 10) / 10)} h)` },
        { valor: 'dia', texto: 'Partir de lo que pone ahora' },
        { valor: null, texto: 'Cancelar' },
      ], html: `<p class="text-sm">Su contrato es de <b>${esc(coma(s.contrato))} h</b> a la semana y hizo <b>${esc(coma(s.hizo))} h</b>.
          La carta pide ahora <b>${esc(coma(s.debe))} h</b>. Por contrato le faltan
          <b>${esc(coma(Math.round(totalContrato * 10) / 10))} h</b>, repartidas entre los días que ya van en la carta.
          En los dos casos, después cambias lo que quieras día a día.</p>` });
      if (!v) return;
      if (v === 'contrato') partida = Object.fromEntries(s.dias.map(x => [x.dia, (s.porContrato || {})[x.dia] || 0]));
    }
    const campos = [
      ...s.dias.map(x => ({ id: `d${x.dia.replace(/-/g, '')}`, tipo: 'horas', grupo: 'Lo que debe cada día',
        etiqueta: `${diaCorto(x.dia)} · ${x.que}`, valor: partida[x.dia] || 0 })),
      { id: 'motivo', etiqueta: 'Por qué se cambia', tipo: 'texto-largo', obligatorio: true, minimo: 3, max: 500,
        marcador: 'Ej.: suspendido de empleo y sueldo y sin plaza: se le cobra su contrato' },
    ];
    const v = await Dialogo.formulario('Personalizar la carta de horas', campos, { textoBoton: 'Guardar la carta', ancho: 'max-w-lg',
      nota: `Semana del ${dmy(s.semana.desde)} al ${dmy(s.semana.hasta)}. Contrato de ${coma(s.contrato || '—')} h; hizo ${coma(s.hizo)} h. `
        + `Lo calculado: ${coma(s.calculado.debe)} h (8 h por día planificado). En cada día, las horas que debe ese día; con 0 no va en la carta.` });
    if (!v) return;
    const dias = Object.fromEntries(s.dias.map(x => [x.dia, Number(v[`d${x.dia.replace(/-/g, '')}`]) || 0]));
    const r = await Api.post(`/firmas/api/envio/${encodeURIComponent(d.id)}/personalizar`, { dias, motivo: v.motivo },
      { aviso: 'No se ha podido guardar', bloquea: true });
    if (!r) return;
    Dialogo.hecho(`Carta personalizada: debe ${coma(r.debe)} h`);
    await lst.recargar();
  }

  async function nuevo(lst) {
    let gente;
    try { gente = (await Api.get('/firmas/api/personas')).personas; }
    catch (e) { return Dialogo.aviso({ titulo: 'No se pudo cargar', texto: e.message, tono: 'error' }); }
    const v = await Dialogo.formulario('Nuevo envío a firma', [
      { id: 'conductorId', etiqueta: 'Quién firma', tipo: 'opciones', obligatorio: true,
        opciones: gente.map(p => ({ valor: p.id, texto: `${p.nombre}${p.alta ? '' : ' (de baja)'}` })), buscador: { marcador: 'Buscar…', tope: 12 } },
      { id: 'tipo', etiqueta: 'Qué documento es', tipo: 'lista', obligatorio: true, opciones: Object.entries(TIPOS).map(([valor, texto]) => ({ valor, texto })) },
      { id: 'titulo', etiqueta: 'Título (opcional)', tipo: 'texto', max: 200, ayuda: 'Lo que verá en YouTrust. Vacío: el tipo y su nombre.' },
      { id: 'nota', etiqueta: 'Nota (opcional)', tipo: 'texto-largo', max: 2000 },
    ], { textoBoton: 'Crear', nota: 'Después, en su ficha, sube el PDF y apruébalo.' });
    if (!v || !v.conductorId) return;
    const r = await Api.post('/firmas/api/envio', { conductorId: v.conductorId.valor, tipo: v.tipo, titulo: v.titulo, nota: v.nota }, { aviso: 'No se ha podido crear' });
    if (!r) return;
    await lst.recargar();
    lst.abrir(r.id);
  }
})();
