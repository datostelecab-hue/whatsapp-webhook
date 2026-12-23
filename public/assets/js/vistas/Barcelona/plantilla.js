// modules/Barcelona/vistas/barcelona-plantilla.ejs — la Plantilla de Barcelona (db/319, 02/12/2026).
//
// Sus fichas y sus contratos, aparte de los de Madrid. Las fechas que salieron
// de BOLT y del planificador al crear las fichas están «por confirmar» hasta
// que se corrigen aquí o llega el Excel de altas de RR. HH. Lo contractual y lo
// personal es de RR. HH.: Tráfico lo ve y no lo toca.
//
// Sus documentos (02/12/2026): el bloque «Documentos» de la ficha (ver, subir,
// corregir, retirar) y, en la lista, «Subir documentos» para muchos de una vez:
// cada fichero dice en su nombre el DNI o NIE de su dueño y qué es.
//
// Su situación (23/12/2026): vacaciones, bajas, permisos… con el mismo componente
// que la ficha de Madrid (SituacionConductor). La de hoy sale en la lista y en la
// ficha; el historial entero, en su bloque, con corregir y borrar.
//
// Como las de Madrid (02/12/2026): qué le falta a cada ficha (la regla de
// Madrid, con su tarjeta y su filtro), la foto, las fechas del carné en «Datos
// personales», la ficha de alta en PDF, «Pasar a propia», el historial de
// cambios y un Excel de la lista con los datos personales.

(function () {
  const { rol: ROL, catalogos: CAT } = Casa.datos();
  const RRHH = ROL !== 'trafico';
  const { esc, etiqueta } = Listado.fmt;
  const BASE = '/barcelona/plantilla';
  let CAUSAS = {};
  let ETT = 'GiGroup';
  let HOY = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });

  const dmy = iso => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
  const dmyh = s => (s ? `${dmy(s.slice(0, 10))} ${s.slice(11, 16)}` : '');
  const SITUACION = {
    alta: { texto: 'De alta', tono: 'green' },
    por_empezar: { texto: 'Por empezar', tono: 'gold' },
    // «En la empresa»: que no se confunda con la baja médica, que ahora sale en la misma columna.
    baja: { texto: 'Baja en la empresa', tono: 'muted' },
    sin_contrato: { texto: 'Sin contrato', tono: 'warn' },
  };
  const sit = f => SITUACION[f.situacion] || { texto: f.situacion, tono: 'muted' };
  const contrato = f => (!f.tipo ? '' : f.tipo === 'ett' ? `ETT ${f.ett_nombre || ''}`.trim() : 'Propia');
  const activa = f => f.situacion === 'alta' || f.situacion === 'por_empezar';
  // Fuera hoy (vacaciones, baja médica…), con el contrato vivo: a quien ya no está no se le cuenta.
  const fuera = f => activa(f) && !!f.ausencia;
  const hastaCuando = x => (x ? `hasta el ${dmy(x)}` : 'sin fecha de vuelta');
  const plaza = f => (!f.plaza_clase ? ''
    : f.plaza_clase === 'fijo' ? `${f.plaza_matricula} · ${f.plaza_turno}` : `CT ${f.plaza_turno} · ${f.plaza_cuadrante || ''}`);
  const BOLT_ESTADO = { active: 'Activa', blocked: 'Bloqueada', suspended: 'Suspendida', deactivated: 'Desactivada', inactive: 'Inactiva' };
  const boltEstado = e => BOLT_ESTADO[e] || e || '';

  async function api(url, metodo, datos, aviso) {
    return Api.pedir(url, { metodo, datos, aviso: aviso || 'No se ha podido hacer', bloquea: true });
  }

  // LA SITUACIÓN: los diálogos de la ficha de Madrid, con lo de Barcelona. Sin
  // preguntar los días que libra en vacaciones ni decir lo que da cada permiso:
  // eso sale del convenio de Madrid, y Barcelona tiene otro.
  const AUSENCIAS = ((CAT || {}).situaciones || []).filter(x => x.es_ausencia && !x.es_fin_contrato);
  const SIT = SituacionConductor.crear({
    base: BASE, catalogo: CAT, vacaciones: (CAT || {}).vacaciones,
    enviar: (url, metodo, cuerpo) => Api.pedir(url, { metodo, datos: cuerpo, bloquea: true }),
    hacer: async fn => {
      const id = LST.abierto;
      try {
        if (!await fn()) return;   // se canceló a mitad
        Dialogo.hecho('Guardado');
        await LST.recargar();
        if (id) await LST.abrir(id, { historial: false });
      } catch (e) { Dialogo.aviso({ titulo: 'No se ha guardado', texto: e.message, tono: 'error' }); }
    },
    // «Baja en la empresa» no es una situación: es el final del contrato, y pide su causa.
    alDarDeBaja: (d, desde, motivo) => baja(d, LST, { fecha: desde, motivo }),
    notaSituacion: 'Una ausencia NO le quita su plaza: el coche sigue siendo suyo y, mientras esté fuera, su turno sale en hueco en el planificador.'
      + (RRHH ? ' «Baja en la empresa» cierra su contrato y pide la causa.' : ''),
    notaPermiso: 'Lo que da cada permiso es lo de su convenio: el ERP no lo comprueba en Barcelona.',
  });

  const LST = Listado.montar({
    raiz: '#modulo',
    titulo: 'Plantilla de Barcelona',
    icono: 'fa-users',
    clave: 'id',
    origen: `${BASE}/api/lista`,
    vacio: 'No hay nadie que coincida.',
    filtrosIniciales: { situacion: 'activos' },
    buscar: { texto: 'Buscar nombre, teléfono, DNI, cuenta de BOLT o coche…',
      campos: ['nombre', 'nombre_legal', 'telefono', 'dni_nie', 'bolt_nombre', 'plaza_matricula'] },

    subtitulo: (v, t) => (v.length === t.length ? `${t.length} personas` : `${v.length} de ${t.length} personas`),

    cifras: (filas, extra) => {
      if (extra && extra.causas) CAUSAS = extra.causas;
      if (extra && extra.ett) ETT = extra.ett;
      if (extra && extra.hoy) HOY = extra.hoy;
      const alta = filas.filter(f => f.situacion === 'alta');
      const porConfirmar = filas.filter(f => f.fechas_de_bolt).length;
      const sinBolt = alta.filter(f => !f.driver_uuid).length;
      const conHuecos = filas.filter(f => activa(f) && (f.faltan || []).length).length;
      return [
        { valor: alta.length, etiqueta: 'de alta', tono: 'gold', filtro: { id: 'situacion', valor: 'alta' } },
        { valor: alta.filter(f => f.tipo === 'propia').length, etiqueta: 'plantilla propia', filtro: { id: 'contrato', valor: 'propia' } },
        { valor: alta.filter(f => f.tipo === 'ett').length, etiqueta: `por ETT (${ETT})`, filtro: { id: 'contrato', valor: 'ett' } },
        { valor: filas.filter(f => f.situacion === 'por_empezar').length, etiqueta: 'por empezar', filtro: { id: 'situacion', valor: 'por_empezar' } },
        ...[['vacaciones', 'de vacaciones'], ['baja_medica', 'de baja médica']].map(([codigo, texto]) =>
          ({ valor: filas.filter(f => fuera(f) && f.ausencia === codigo).length, etiqueta: texto, filtro: { id: 'situacion', valor: `aus:${codigo}` } }))
          .filter(x => x.valor),
        { valor: filas.filter(f => f.situacion === 'baja').length, etiqueta: 'baja en la empresa', filtro: { id: 'situacion', valor: 'baja' } },
        { valor: porConfirmar, etiqueta: 'con fechas por confirmar', tono: porConfirmar ? 'warn' : undefined, filtro: { id: 'fechas', valor: 'bolt' } },
        ...(sinBolt ? [{ valor: sinBolt, etiqueta: 'de alta sin cuenta de BOLT', tono: 'warn', filtro: { id: 'bolt', valor: 'sin' } }] : []),
        ...(conHuecos ? [{ valor: conHuecos, etiqueta: 'fichas con huecos', tono: 'warn', filtro: { id: 'ficha', valor: 'incompleta' } }] : []),
      ];
    },

    nota: (filas, extra) => [
      ...(extra && extra.sinTabla ? [{ tono: 'aviso', icono: 'fa-database', texto: 'Falta aplicar la migración db/319 en Migraciones.' }] : []),
      ...(filas.some(f => f.fechas_de_bolt) ? [{ icono: 'fa-circle-info',
        texto: 'Las fechas marcadas «por confirmar» salieron de BOLT y del planificador al crear las fichas, no de un contrato. Se confirman al subir el Excel de altas o en la ficha de cada uno.' }] : []),
    ],

    filtros: [
      { id: 'situacion', etiqueta: 'Situación', textoTodos: 'Cualquier situación',
        opciones: () => [{ valor: 'activos', texto: 'De alta o por empezar' },
          ...Object.entries(SITUACION).map(([valor, s]) => ({ valor, texto: s.texto })),
          { valor: 'fuera', texto: 'Fuera hoy (cualquier ausencia)' },
          ...AUSENCIAS.map(x => ({ valor: `aus:${x.codigo}`, texto: `Hoy: ${x.etiqueta}` }))],
        pasa: (f, v) => (v === 'activos' ? activa(f) : v === 'fuera' ? fuera(f)
          : v.startsWith('aus:') ? fuera(f) && f.ausencia === v.slice(4) : f.situacion === v) },
      { id: 'contrato', etiqueta: 'Contrato', textoTodos: 'Cualquier contrato',
        opciones: () => [{ valor: 'propia', texto: 'Plantilla propia' }, { valor: 'ett', texto: 'ETT' }],
        pasa: (f, v) => f.tipo === v },
      { id: 'fechas', etiqueta: 'Fechas', textoTodos: 'Todas',
        opciones: () => [{ valor: 'bolt', texto: 'Por confirmar' }, { valor: 'ok', texto: 'Confirmadas' }],
        pasa: (f, v) => (v === 'bolt' ? !!f.fechas_de_bolt : !f.fechas_de_bolt && !!f.contrato_id) },
      { id: 'bolt', etiqueta: 'BOLT', textoTodos: 'Con o sin cuenta',
        opciones: () => [{ valor: 'con', texto: 'Con cuenta de BOLT' }, { valor: 'sin', texto: 'Sin cuenta de BOLT' }],
        pasa: (f, v) => (v === 'sin' ? !f.driver_uuid : !!f.driver_uuid) },
      { id: 'plaza', etiqueta: 'Planificador', textoTodos: 'Con o sin plaza',
        opciones: () => [{ valor: 'con', texto: 'Con plaza' }, { valor: 'sin', texto: 'Sin plaza' }],
        pasa: (f, v) => (v === 'sin' ? !f.plaza_clase : !!f.plaza_clase) },
      // Lo que le falta (la regla de Madrid): solo a quien está de alta o por empezar.
      { id: 'ficha', etiqueta: 'Ficha', textoTodos: 'Completa o no',
        opciones: () => [{ valor: 'incompleta', texto: 'Con huecos' }, { valor: 'completa', texto: 'Completa' }],
        pasa: (f, v) => (v === 'incompleta' ? (f.faltan || []).length > 0 : activa(f) && !(f.faltan || []).length) },
    ],

    acciones: RRHH ? [
      { texto: 'Persona nueva', icono: 'fa-user-plus', onClick: lst => nueva(lst) },
      { texto: 'Importar Excel de altas', icono: 'fa-file-import', onClick: lst => importar(lst) },
      { texto: 'Subir documentos', icono: 'fa-file-arrow-up', onClick: lst => subirVarios(lst) },
      { texto: 'Plantilla del Excel', icono: 'fa-file-excel', onClick: () => { window.location.href = `${BASE}/api/excel/modelo`; } },
    ] : [],

    columnas: [
      { titulo: 'Persona', campo: 'nombre', clase: 'font-semibold',
        pinta: (v, f) => `${esc(v)}${f.nombre_legal && f.nombre_legal !== v ? `<span class="block text-xs font-normal text-telecab-muted">${esc(f.nombre_legal)}</span>` : ''}`
          + (f.sede_ficha && f.sede_ficha !== 'barcelona' ? ` ${etiqueta('Ficha de Madrid', 'muted')}` : '') },
      { titulo: 'Teléfono', campo: 'telefono', clase: 'whitespace-nowrap tabular-nums text-xs' },
      { titulo: 'Contrato', valor: f => contrato(f), pinta: (v, f) => (f.tipo === 'ett' ? etiqueta(v, 'gold') : esc(v)) },
      { titulo: 'Situación', valor: f => (fuera(f) ? f.ausencia_etiqueta : sit(f).texto),
        pinta: (v, f) => (fuera(f)
          ? `${etiqueta(v, SituacionConductor.tono(f.ausencia))}<span class="block text-[11px] text-telecab-muted whitespace-nowrap">${esc(hastaCuando(f.ausencia_hasta))}</span>`
          : etiqueta(v, sit(f).tono))
          + (f.baja_programada ? ` ${etiqueta(`Baja el ${dmy(f.baja)}`, 'warn')}` : '')
          + (activa(f) && f.proxima_desde ? `<span class="block text-[11px] text-telecab-muted">${esc(f.proxima_etiqueta)} desde el ${esc(dmy(f.proxima_desde))}</span>` : '') },
      { titulo: 'Fuera desde', soloExcel: true, valor: f => (fuera(f) ? dmy(f.ausencia_desde) : '') },
      { titulo: 'Fuera hasta', soloExcel: true, valor: f => (fuera(f) ? dmy(f.ausencia_hasta) || 'Sin fecha de vuelta' : '') },
      { titulo: 'Alta', campo: 'alta', clase: 'whitespace-nowrap tabular-nums',
        pinta: (v, f) => esc(dmy(v)) + (f.fechas_de_bolt ? `<span class="block text-[11px] text-telecab-warn" title="Salió de BOLT y del planificador: por confirmar">por confirmar</span>` : '') },
      { titulo: 'Baja', campo: 'baja', clase: 'whitespace-nowrap tabular-nums',
        pinta: (v, f) => (v ? `${esc(dmy(v))}<span class="block text-[11px] text-telecab-muted">${esc(CAUSAS[f.causa_baja] || f.causa_baja || '')}</span>` : '') },
      { titulo: 'Plaza', valor: f => plaza(f), clase: 'whitespace-nowrap text-xs',
        pinta: (v, f) => (v ? esc(v) + (f.plaza_desde && f.plaza_desde > HOY ? `<span class="block text-telecab-muted">desde el ${esc(dmy(f.plaza_desde))}</span>` : '') : '') },
      { titulo: 'BOLT', valor: f => f.bolt_nombre || '', clase: 'text-xs',
        pinta: (v, f) => (f.driver_uuid
          ? `${esc(boltEstado(f.bolt_estado))}${f.bolt_ultimo ? `<span class="block text-telecab-muted tabular-nums">visto el ${esc(dmy(f.bolt_ultimo))}</span>` : ''}${f.cuentas > 1 ? `<span class="block text-telecab-muted">${f.cuentas} cuentas</span>` : ''}`
          : `<span class="text-telecab-muted">Sin cuenta</span>`) },
      // Qué le falta: el número, y al pasar por encima, qué es.
      { titulo: 'Ficha', valor: f => (f.faltan || []).length, clase: 'text-center whitespace-nowrap', exportar: false,
        pinta: (v, f) => (!activa(f) ? ''
          : !(f.faltan || []).length ? '<i class="fa-solid fa-circle-check text-telecab-green" title="Completa" aria-label="Completa"></i>'
            : `<span class="text-telecab-warn" title="Le falta: ${esc(f.faltan.join(', '))}"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> ${f.faltan.length}</span>`) },
      // SOLO EN EL EXCEL: los datos personales, para completar las fichas
      // mirando una hoja (02/12/2026). El IBAN no viaja nunca.
      { titulo: 'DNI o NIE', soloExcel: true, valor: f => f.dni_nie || '' },
      { titulo: 'Nº de la Seguridad Social', soloExcel: true, valor: f => f.naf || '' },
      { titulo: 'Nombre en la Seguridad Social', soloExcel: true, valor: f => f.nombre_ss || '' },
      { titulo: 'Fecha de nacimiento', soloExcel: true, valor: f => dmy(f.fecha_nacimiento) },
      { titulo: 'Sexo', soloExcel: true, valor: f => f.sexo || '' },
      { titulo: 'Nacionalidad', soloExcel: true, valor: f => f.nacionalidad || '' },
      { titulo: 'Correo electrónico', soloExcel: true, valor: f => f.email || '' },
      { titulo: 'Dirección', soloExcel: true, valor: f => f.direccion || 'Sin dirección en plantilla' },
      { titulo: 'Código postal', soloExcel: true, valor: f => f.codigo_postal || '' },
      { titulo: 'Localidad', soloExcel: true, valor: f => f.localidad || '' },
      { titulo: 'Provincia', soloExcel: true, valor: f => f.provincia || '' },
      { titulo: 'Teléfono de emergencia', soloExcel: true, valor: f => f.tel_emergencia || '' },
      { titulo: 'Le falta', soloExcel: true, valor: f => (activa(f) ? (f.faltan || []).join(', ') : '') },
    ],

    detalle: {
      origen: id => `${BASE}/api/ficha/${encodeURIComponent(id)}`,
      titulo: d => d.nombre_completo,
      subtitulo: d => [d.nombre_legal !== d.nombre_completo ? d.nombre_legal : '', d.telefono].filter(Boolean).join(' · '),
      // La foto, la de Madrid (FotoPersona): con la cámara, quien cambia sus datos.
      avatar: (d, hueco) => {
        if (!window.FotoPersona || !hueco) return;
        FotoPersona.pintar(hueco, { url: `${BASE}/api/conductor/${encodeURIComponent(d.id)}/foto`, fotoId: d.foto_id || null,
          nombre: d.nombre_completo, puede: !!d.puede.datos, alGuardar: id => { d.foto_id = id; } });
      },
      acciones: [
        { texto: 'Situación', icono: 'fa-user-clock', principal: true, visible: d => d.puede.situacion && AUSENCIAS.length > 0, onClick: d => SIT.cambiar(d) },
        { texto: 'Dar de baja', icono: 'fa-user-minus', visible: d => d.puede.rrhh && !!d.contrato && (d.situacion === 'alta' || d.situacion === 'por_empezar') && !d.baja_programada,
          onClick: (d, l) => baja(d, l) },
        { texto: 'Cancelar la baja', icono: 'fa-rotate-left', visible: d => d.puede.rrhh && d.baja_programada, onClick: (d, l) => cancelarBaja(d, l) },
        { texto: 'Dar de alta', icono: 'fa-user-check', principal: true, visible: d => d.puede.rrhh && (d.situacion === 'baja' || d.situacion === 'sin_contrato'),
          onClick: (d, l) => alta(d, l) },
        { texto: 'Datos personales', icono: 'fa-pen', visible: d => d.puede.datos, onClick: (d, l) => datos(d, l) },
        { texto: 'Teléfono', icono: 'fa-phone', visible: d => d.puede.datos, onClick: (d, l) => telefono(d, l) },
        { texto: 'Enlazar cuenta de BOLT', icono: 'fa-link', visible: d => d.puede.rrhh, onClick: (d, l) => enlazar(d, l) },
        { texto: 'Subir documento', icono: 'fa-file-arrow-up', visible: d => d.puede.rrhh, onClick: d => subirUno(d) },
        { texto: 'Pasar a propia', icono: 'fa-arrow-right-arrow-left', visible: d => !!d.puede.aPropia, onClick: (d, l) => aPropia(d, l) },
        // La ficha de alta: «Generar» o «Rehacer» (el texto de una acción es fijo).
        ...['Generar', 'Rehacer'].map(verbo => ({ texto: `${verbo} la ficha de alta`, icono: 'fa-file-pdf',
          visible: d => !!d.puede.datos && Array.isArray(d.para_ficha_alta) && !!d.tiene_ficha_alta === (verbo === 'Rehacer'),
          activa: d => !faltaFicha(d).length,
          ayuda: d => (faltaFicha(d).length ? `Le falta: ${faltaFicha(d).join(', ')}` : 'Se guarda en sus documentos'),
          onClick: (d, l) => fichaAlta(d, l) })),
      ],
      bloques: [
        { titulo: 'Su contrato en Barcelona', icono: 'fa-file-signature', campos: [
          { etiqueta: 'Situación', html: true, valor: d => etiqueta(sit(d).texto, sit(d).tono)
            + (d.baja_programada ? ` ${etiqueta(`Baja programada el ${dmy(d.contrato.baja)}`, 'warn')}` : '') },
          { etiqueta: 'Hoy', html: true, visible: d => fuera(d),
            valor: d => `${etiqueta(d.ausencia.etiqueta, SituacionConductor.tono(d.ausencia.estado))} <span class="text-telecab-muted">desde el ${esc(dmy(d.ausencia.desde))}, ${esc(hastaCuando(d.ausencia.hasta))}</span>`,
            ayuda: 'Mientras esté fuera conserva su plaza, y su turno sale en hueco en el planificador.' },
          { etiqueta: 'Contrato', visible: d => !!d.contrato, valor: d => contrato(d.contrato) },
          { etiqueta: 'Alta', visible: d => !!d.contrato, html: true,
            valor: d => esc(dmy(d.contrato.alta)) + (d.contrato.fechas_de_bolt ? ` ${etiqueta('Por confirmar', 'warn')}` : ''),
            ayuda: 'El primer día de contrato.' },
          { etiqueta: 'Baja', visible: d => !!(d.contrato && d.contrato.baja),
            valor: d => `${dmy(d.contrato.baja)} · ${CAUSAS[d.contrato.causa_baja] || d.contrato.causa_baja || ''}`,
            ayuda: 'El último día de contrato.' },
          { etiqueta: 'Motivo', visible: d => !!(d.contrato && d.contrato.motivo_baja && d.contrato.motivo_baja !== CAUSAS[d.contrato.causa_baja]),
            valor: d => d.contrato.motivo_baja, ancho: 'sm:col-span-2' },
          { etiqueta: 'Jornada', visible: d => !!(d.contrato && d.contrato.jornada_horas), valor: d => `${d.contrato.jornada_horas} h a la semana` },
          { etiqueta: 'Por qué «por confirmar»', visible: d => !!(d.contrato && d.contrato.fechas_de_bolt), ancho: 'sm:col-span-2',
            valor: () => 'Estas fechas las sacó el ERP de BOLT y del planificador al crear las fichas, no de un contrato. Corrígelas o confírmalas en «Sus contratos», o sube el Excel de altas.' },
        ] },
        // Sus vacaciones, bajas y permisos: el bloque de la ficha de Madrid.
        SIT.bloque({ puedeAnadir: d => d.puede.situacion, puedeTocar: d => !d.alta_en_madrid }),
        // Qué le falta: la regla de Madrid y lo que pide su ficha de alta.
        { titulo: 'Qué le falta', icono: 'fa-list-check',
          visible: d => activa(d) || (d.faltan || []).length > 0, pinta: (d, hueco) => pintarHuecos(d, hueco) },
        { titulo: 'Sus contratos', icono: 'fa-clock-rotate-left', visible: d => d.contratos.length > 0, pinta: (d, hueco) => {
          hueco.className = 'p-5 text-sm';
          hueco.innerHTML = `<ul class="space-y-3">${d.contratos.map(c => `
            <li class="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-telecab-border last:border-0 last:pb-0">
              <div class="min-w-0">
                <p class="font-semibold">${esc(contrato(c))} · ${esc(dmy(c.alta))} → ${c.baja ? esc(dmy(c.baja)) : 'sigue'}
                  ${c.vigente ? etiqueta('Vigente', 'green') : ''} ${c.fechas_de_bolt ? etiqueta('Fechas por confirmar', 'warn') : ''}</p>
                ${c.baja ? `<p class="text-xs text-telecab-muted">${esc(CAUSAS[c.causa_baja] || c.causa_baja || '')}${c.motivo_baja && c.motivo_baja !== CAUSAS[c.causa_baja] ? ` · ${esc(c.motivo_baja)}` : ''}</p>` : ''}
                <p class="text-xs text-telecab-muted">${c.origen === 'migracion' ? 'Creado al pasar a fichas (db/319)' : c.origen === 'excel' ? 'Del Excel de altas' : 'A mano'}${c.creado_por_nombre ? ` · ${esc(c.creado_por_nombre)}` : ''}${c.actualizado ? ` · corregido el ${esc(dmyh(c.actualizado))}${c.actualizado_por_nombre ? ` por ${esc(c.actualizado_por_nombre)}` : ''}` : ''}</p>
              </div>
              ${d.puede.rrhh ? `<div class="flex gap-2 shrink-0">
                ${c.fechas_de_bolt ? `<button data-confirmar="${esc(c.id)}" class="px-3 py-1.5 rounded-xl text-xs font-semibold bg-telecab-gold text-telecab-bg">Confirmar fechas</button>` : ''}
                <button data-corregir="${esc(c.id)}" class="px-3 py-1.5 rounded-xl text-xs bg-telecab-card2 border border-telecab-border">Corregir</button>
              </div>` : ''}
            </li>`).join('')}</ul>`;
          hueco.querySelectorAll('[data-corregir]').forEach(b => b.addEventListener('click', () =>
            corregir(d, d.contratos.find(c => String(c.id) === b.dataset.corregir))));
          hueco.querySelectorAll('[data-confirmar]').forEach(b => b.addEventListener('click', () =>
            confirmar(d, d.contratos.find(c => String(c.id) === b.dataset.confirmar))));
        } },
        { titulo: 'BOLT y planificador', icono: 'fa-car', pinta: (d, hueco) => {
          hueco.className = 'p-5 text-sm space-y-4';
          const cuentas = d.cuentas.length
            ? `<ul class="space-y-2">${d.cuentas.map(c => `
                <li class="flex flex-wrap items-start justify-between gap-2">
                  <div class="min-w-0"><p class="font-semibold">${esc(c.nombre || c.driver_uuid)} ${etiqueta(boltEstado(c.estado), c.estado === 'active' ? 'green' : 'muted')}</p>
                    <p class="text-xs text-telecab-muted tabular-nums">${c.primero ? `En BOLT del ${esc(dmy(c.primero))} al ${esc(dmy(c.ultimo))}` : 'Sin actividad en BOLT'}${c.telefono ? ` · ${esc(c.telefono)}` : ''}</p></div>
                  ${d.puede.rrhh ? `<button data-soltar="${esc(c.driver_uuid)}" class="px-3 py-1.5 rounded-xl text-xs bg-telecab-card2 border border-telecab-border shrink-0">Soltar</button>` : ''}
                </li>`).join('')}</ul>`
            : '<p class="text-telecab-muted">Sin cuenta de BOLT. Cuando la tenga, enlázala: el planificador y los reportes van por ella.</p>';
          const plazas = d.plazas.length
            ? `<ul class="space-y-1">${d.plazas.map(p => `<li>${p.clase === 'fijo' ? `Fijo en ${esc(p.matricula)}, turno de ${esc(p.turno)}` : `CT de ${esc(p.turno)} en ${esc(p.cuadrante || 'su cuadrante')}`}
                <span class="text-telecab-muted tabular-nums">· desde el ${esc(dmy(p.desde))}${p.hasta ? ` hasta el ${esc(dmy(p.hasta))}` : ''}</span></li>`).join('')}</ul>`
            : '<p class="text-telecab-muted">Sin plaza en el planificador de Barcelona.</p>';
          hueco.innerHTML = `<div><h4 class="text-xs font-semibold text-telecab-muted mb-1.5">Cuentas de BOLT</h4>${cuentas}</div>
            <div><h4 class="text-xs font-semibold text-telecab-muted mb-1.5">Plaza en el planificador</h4>${plazas}</div>`;
          hueco.querySelectorAll('[data-soltar]').forEach(b => b.addEventListener('click', () => soltar(d, b.dataset.soltar)));
        } },
        { titulo: 'Datos personales', icono: 'fa-id-card', campos: [
          { etiqueta: 'Nombre legal', valor: d => d.nombre_legal },
          { etiqueta: 'Nombre en BOLT', valor: d => d.nombre_bolt },
          { etiqueta: 'Documento', valor: d => [d.dni_tipo, d.dni_nie].filter(Boolean).join(' ') },
          { etiqueta: 'Fecha de nacimiento', valor: d => dmy(d.fecha_nacimiento) },
          { etiqueta: 'Sexo', valor: d => d.sexo },
          { etiqueta: 'Nacionalidad', valor: d => d.nacionalidad },
          { etiqueta: 'Nº de la Seguridad Social', valor: d => d.naf },
          { etiqueta: 'Correo', valor: d => d.email },
          { etiqueta: 'Dirección', valor: d => [d.direccion || d.via_nombre, d.codigo_postal, d.localidad].filter(Boolean).join(', '), ancho: 'sm:col-span-2' },
          { etiqueta: 'IBAN', valor: d => d.iban_guardado || '' },
          { etiqueta: 'Teléfono de emergencia', valor: d => d.tel_emergencia },
          { etiqueta: 'Observaciones', visible: d => !!d.observaciones, valor: d => d.observaciones, ancho: 'sm:col-span-2' },
          { etiqueta: 'Dónde se cambian', visible: d => d.de_madrid, ancho: 'sm:col-span-2', html: true,
            valor: d => `Es una ficha de Madrid: sus datos se cambian en la <a class="underline" href="/plantilla#${encodeURIComponent(d.id)}">Plantilla de Madrid</a>.` },
        ] },
        // Sus papeles: DNI, carné, cuenta, vida laboral… (02/12/2026).
        { titulo: 'Documentos', icono: 'fa-folder-open', pinta: (d, hueco) => pintarDocumentos(d, hueco) },
        // Lo que se le ha cambiado, del libro de auditoría.
        { titulo: 'Historial de cambios', icono: 'fa-book', pinta: (d, hueco) => pintarHistorial(d, hueco) },
        { titulo: 'En Madrid', icono: 'fa-building', visible: d => d.madrid.length > 0, pinta: (d, hueco) => {
          hueco.className = 'p-5 text-sm';
          hueco.innerHTML = `<ul class="space-y-1">${d.madrid.map(p => `<li>${esc(p.tipo === 'ett' ? `ETT ${p.ett_nombre || ''}` : 'Propia')} · ${esc(dmy(p.alta))} → ${p.baja ? esc(dmy(p.baja)) : 'sigue'}${p.causa_baja ? ` · ${esc(CAUSAS[p.causa_baja] || p.causa_baja)}` : ''}</li>`).join('')}</ul>`;
        } },
      ],
    },
  });

  // ── Qué le falta y su historial ───────────────────────────────────────────

  // Lo que le falta a su ficha de alta, sin la fecha de inicio: esa se elige al generarla.
  const faltaFicha = d => (d.para_ficha_alta || []).filter(x => x !== 'Fecha de inicio');
  const lista = xs => `<ul class="list-disc pl-5 space-y-0.5">${xs.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`;

  function pintarHuecos(d, hueco) {
    hueco.className = 'p-5 text-sm space-y-4';
    const huecos = d.faltan || [];
    const ficha = faltaFicha(d);
    const partes = [`<div><h4 class="text-xs font-semibold text-telecab-muted mb-1.5">Para estar completa</h4>
      ${huecos.length ? lista(huecos) : '<p class="text-telecab-green"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> Nada: está completa.</p>'}
      <p class="text-xs text-telecab-muted mt-1.5">La misma regla que la Plantilla de Madrid (sin el legajo: la gestoría de Barcelona aún no está en el ERP).</p></div>`];
    if (Array.isArray(d.para_ficha_alta)) {
      partes.push(`<div><h4 class="text-xs font-semibold text-telecab-muted mb-1.5">Para generar su ficha de alta</h4>
        ${ficha.length ? lista(ficha) : `<p class="text-telecab-green"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> Nada: ${d.tiene_ficha_alta ? 'ya la tiene en sus documentos y se puede rehacer' : 'se puede generar'}.</p>`}</div>`);
    }
    if (d.puede.datos && (huecos.length || ficha.length)) {
      partes.push('<p class="text-xs text-telecab-muted">Los datos, en «Datos personales» (también las fechas del carné); los papeles, en «Subir documento» o, muchos a la vez, en «Subir documentos» de la lista.</p>');
    }
    hueco.innerHTML = partes.join('');
  }

  async function pintarHistorial(d, hueco) {
    hueco.className = 'p-5 text-sm';
    hueco.innerHTML = '<p class="text-telecab-muted">Cargando…</p>';
    let r;
    try { r = await Api.get(`${BASE}/api/conductor/${encodeURIComponent(d.id)}/historial`); }
    catch (e) { hueco.innerHTML = `<p class="text-telecab-red">${esc(e.message)}</p>`; return; }
    const filas = (r && r.cambios) || [];
    if (!filas.length) { hueco.innerHTML = '<p class="text-telecab-muted">Sin cambios apuntados.</p>'; return; }
    const v = x => (/^\d{4}-\d{2}-\d{2}$/.test(String(x)) ? dmy(x) : String(x));
    const fila = x => `<li class="py-2">
        <p><span class="font-semibold">${esc(x.que)}</span>
          <span class="text-xs text-telecab-muted tabular-nums"> · ${esc(dmyh(x.en))} · ${esc(x.quien)}</span></p>
        ${x.cambios.length ? `<ul class="text-xs mt-0.5 space-y-0.5">${x.cambios.map(c => `<li><span class="text-telecab-muted">${esc(c.campo)}:</span> ${c.antes ? `<s class="text-telecab-muted">${esc(v(c.antes))}</s> → ` : ''}${c.despues ? esc(v(c.despues)) : '<span class="text-telecab-muted">(vacío)</span>'}</li>`).join('')}</ul>` : ''}
        ${x.motivo ? `<p class="text-xs text-telecab-muted">${esc(x.motivo)}</p>` : ''}
      </li>`;
    const PRIMEROS = 15;
    const pintar = todos => {
      const ver = todos ? filas : filas.slice(0, PRIMEROS);
      hueco.innerHTML = `<ul class="divide-y divide-telecab-border">${ver.map(fila).join('')}</ul>${!todos && filas.length > PRIMEROS
        ? `<button type="button" class="tc-boton tc-boton--chico mt-3" data-todos>Ver los ${filas.length - PRIMEROS} anteriores</button>` : ''}`;
      const b = hueco.querySelector('[data-todos]');
      if (b) b.addEventListener('click', () => pintar(true));
    };
    pintar(false);
  }

  // ── Los formularios ──────────────────────────────────────────────────────

  const CAMPOS_CONTRATO = (c = {}) => [
    { id: 'tipo', etiqueta: 'Contrato', tipo: 'lista', obligatorio: true, valor: c.tipo || 'propia',
      opciones: [{ valor: 'propia', texto: 'Plantilla propia' }, { valor: 'ett', texto: 'ETT' }] },
    { id: 'ettNombre', etiqueta: 'Nombre de la ETT', tipo: 'texto', max: 120, valor: c.ett_nombre || ETT,
      ayuda: 'Solo si es por ETT.' },
    { id: 'alta', etiqueta: 'Fecha de alta', tipo: 'fecha', obligatorio: true, valor: dmy(c.alta) || dmy(HOY), ayuda: 'El primer día de contrato.' },
    { id: 'jornadaHoras', etiqueta: 'Jornada (horas a la semana)', tipo: 'texto', valor: c.jornada_horas ? String(c.jornada_horas) : '', marcador: '40' },
  ];
  const OPCIONES_CAUSA = () => Object.entries(CAUSAS).map(([valor, texto]) => ({ valor, texto }));

  async function nueva(lst) {
    const v = await Dialogo.formulario('Persona nueva en Barcelona', [
      { id: 'nombre', etiqueta: 'Nombre', tipo: 'texto', obligatorio: true, max: 80, grupo: 'Quién es' },
      { id: 'apellidos', etiqueta: 'Apellidos', tipo: 'texto', max: 120, grupo: 'Quién es' },
      { id: 'telefono', etiqueta: 'Teléfono', tipo: 'texto', marcador: '+34 600 000 000', grupo: 'Quién es',
        ayuda: 'Es lo que la identifica en el bot y en BOLT.' },
      { id: 'dni', etiqueta: 'DNI o NIE', tipo: 'texto', obligatorio: true, max: 20, grupo: 'Quién es',
        ayuda: 'El número, escrito a mano. Sin él no se puede dar de alta.' },
      ...CAMPOS_CONTRATO().map(c => ({ ...c, grupo: 'Contrato' })),
    ], { textoBoton: 'Dar de alta', ancho: 'max-w-2xl', columnas: 2,
      nota: 'Si el teléfono o el DNI ya son de alguien, se dice de quién en vez de crear otra ficha. La cuenta de BOLT se enlaza después, en su ficha.' });
    if (!v) return;
    const r = await api(`${BASE}/api/conductor`, 'POST', { ...v, ettNombre: v.tipo === 'ett' ? v.ettNombre : null }, 'No se ha podido dar de alta');
    if (!r) return;
    Dialogo.hecho('Dada de alta');
    await lst.recargar();
    lst.abrir(r.id);
  }

  async function alta(d, lst) {
    // Sin DNI o NIE no hay alta (16/12/2026): se dice ANTES de rellenar nada.
    if (!String(d.dni_nie || '').trim()) {
      return Dialogo.aviso({ titulo: 'Falta su DNI o NIE', tono: 'aviso',
        texto: 'Sin él no se puede dar de alta. Escríbelo en su ficha (Número de documento) y vuelve a darle de alta.' });
    }
    const v = await Dialogo.formulario(`Dar de alta a ${d.nombre_completo}`, CAMPOS_CONTRATO({ tipo: d.contrato && d.contrato.tipo, ett_nombre: d.contrato && d.contrato.ett_nombre }),
      { textoBoton: 'Dar de alta', nota: 'Abre un contrato nuevo en Barcelona. Los anteriores quedan en su historial.' });
    if (!v) return;
    if (await api(`${BASE}/api/conductor/${d.id}/alta`, 'POST', { ...v, ettNombre: v.tipo === 'ett' ? v.ettNombre : null })) {
      Dialogo.hecho('Dada de alta'); await lst.recargar(); lst.abrir(d.id);
    }
  }

  /** `ya`: lo que se escribió en «Situación» si se llegó por ahí (el día y el motivo). */
  async function baja(d, lst, ya = {}) {
    const v = await Dialogo.formulario(`Dar de baja a ${d.nombre_completo}`, [
      { id: 'fecha', etiqueta: 'Último día de contrato', tipo: 'fecha', obligatorio: true, valor: dmy(ya.fecha || HOY),
        ayuda: 'Con una fecha futura queda programada: sigue de alta hasta ese día.' },
      { id: 'causa', etiqueta: 'Causa', tipo: 'lista', obligatorio: true, opciones: OPCIONES_CAUSA() },
      { id: 'motivo', etiqueta: 'Motivo (opcional)', tipo: 'texto-largo', max: 255, valor: ya.motivo || '' },
    ], { textoBoton: 'Dar de baja', nota: 'Su plaza en el planificador no se toca: se quita allí.' });
    if (!v) return;
    const r = await api(`${BASE}/api/conductor/${d.id}/baja`, 'POST', v, 'No se ha podido dar de baja');
    if (r) { Dialogo.hecho(r.programada && r.fecha > HOY ? `Baja programada el ${dmy(r.fecha)}` : 'Dada de baja'); await lst.recargar(); lst.abrir(d.id); }
  }

  async function cancelarBaja(d, lst) {
    const ok = await Dialogo.confirmar({ titulo: 'Cancelar la baja', texto: `Su baja del ${dmy(d.contrato.baja)} se quita y sigue de alta.`, si: 'Cancelar la baja', no: 'Volver' });
    if (ok && await api(`${BASE}/api/conductor/${d.id}/cancelar-baja`, 'POST', {})) { Dialogo.hecho('Baja cancelada'); await lst.recargar(); lst.abrir(d.id); }
  }

  async function corregir(d, c) {
    if (!c) return;
    const v = await Dialogo.formulario('Corregir el contrato', [
      ...CAMPOS_CONTRATO(c),
      { id: 'baja', etiqueta: 'Fecha de baja', tipo: 'fecha', valor: dmy(c.baja), ayuda: 'El último día de contrato. Vacía: sigue de alta.' },
      { id: 'causa', etiqueta: 'Causa de la baja', tipo: 'lista', valor: c.causa_baja || '', opciones: OPCIONES_CAUSA() },
      { id: 'motivo', etiqueta: 'Motivo (opcional)', tipo: 'texto-largo', max: 255, valor: c.motivo_baja && c.motivo_baja !== CAUSAS[c.causa_baja] ? c.motivo_baja : '' },
    ], { textoBoton: 'Guardar', ancho: 'max-w-xl', columnas: 2, nota: 'Queda en el libro quién lo cambió y de qué a qué. Al guardar, sus fechas quedan confirmadas.' });
    if (!v) return;
    const cuerpo = { ...v, baja: v.baja || null, ettNombre: v.tipo === 'ett' ? v.ettNombre : null, motivo: v.motivo || null };
    if (await api(`${BASE}/api/contrato/${c.id}`, 'POST', cuerpo, 'No se ha podido corregir')) {
      Dialogo.hecho('Contrato corregido'); await LST.recargar(); LST.abrir(d.id);
    }
  }

  async function confirmar(d, c) {
    if (!c) return;
    const ok = await Dialogo.confirmar({ titulo: 'Confirmar las fechas',
      texto: `Alta el ${dmy(c.alta)}${c.baja ? ` y baja el ${dmy(c.baja)}` : ''}: quedan como fechas de su contrato. Si alguna no es, usa «Corregir».`,
      si: 'Confirmar', no: 'Volver' });
    if (ok && await api(`${BASE}/api/contrato/${c.id}`, 'POST', {}, 'No se han podido confirmar')) {
      Dialogo.hecho('Fechas confirmadas'); await LST.recargar(); LST.abrir(d.id);
    }
  }

  async function fichaAlta(d, lst) {
    const k = d.contrato && (!d.contrato.baja || d.contrato.baja >= HOY) ? d.contrato : null;
    const ett = k && k.tipo === 'ett';
    const v = await Dialogo.formulario(d.tiene_ficha_alta ? 'Rehacer la ficha de alta' : 'Generar la ficha de alta', [
      { id: 'fechaInicio', etiqueta: 'Fecha de alta', tipo: 'fecha', obligatorio: true, valor: dmy((k && k.alta) || HOY),
        ayuda: ett ? 'Es la de su paso a plantilla propia: solo va en la ficha.'
          : k ? 'La de su contrato. Si la cambias, cambia también en su contrato y queda confirmada.' : 'Sin contrato abierto, solo va en la ficha.' },
    ], { textoBoton: d.tiene_ficha_alta ? 'Rehacer' : 'Generar',
      nota: 'La ficha de Barcelona: sin centro de trabajo, con su localidad y 1.500 € brutos al mes con 40 h. Lleva dentro sus papeles y se guarda en sus documentos.' });
    if (!v) return;
    const r = await api(`${BASE}/api/conductor/${d.id}/ficha-alta`, 'POST', v, 'No se ha podido generar la ficha');
    if (!r) return;
    await lst.recargar(); lst.abrir(d.id);
    Dialogo.aviso({ titulo: 'Ficha de alta generada',
      html: `<p class="text-sm">Guardada en sus documentos${r.adjuntos ? `, con ${esc(r.adjuntos)} ${r.adjuntos === 1 ? 'papel' : 'papeles'} dentro` : ''}.${r.altaCambiada ? ` Su alta pasa del ${esc(dmy(r.altaCambiada.antes))} al ${esc(dmy(r.altaCambiada.ahora))}.` : ''}</p>
        ${r.docId ? `<p class="mt-3"><a class="tc-boton" href="${BASE}/api/documento/${encodeURIComponent(r.docId)}/descargar" target="_blank" rel="noopener">Abrir la ficha</a></p>` : ''}` });
  }

  async function aPropia(d, lst) {
    const v = await Dialogo.formulario(`Pasar a ${d.nombre_completo} a plantilla propia`, [
      { id: 'desde', etiqueta: 'Primer día de plantilla propia', tipo: 'fecha', obligatorio: true, valor: dmy(HOY) },
      { id: 'jornadaHoras', etiqueta: 'Jornada (horas a la semana)', tipo: 'texto', valor: d.contrato && d.contrato.jornada_horas ? String(d.contrato.jornada_horas) : '', marcador: '40' },
    ], { textoBoton: 'Pasar a propia',
      nota: 'El contrato de la ETT acaba la víspera («Fin de contrato · Pasa a plantilla propia») y el propio empieza ese día. Como en Madrid, antes tiene que estar su expediente completo: si falta algo, se dice qué.' });
    if (!v) return;
    const r = await api(`${BASE}/api/conductor/${d.id}/a-propia`, 'POST', v, 'No se ha podido pasar a propia');
    if (r) { Dialogo.hecho(`De plantilla propia desde el ${dmy(r.desde)}`); await lst.recargar(); lst.abrir(d.id); }
  }

  let CAMPOS_FICHA = null;
  async function datos(d, lst) {
    try { CAMPOS_FICHA = CAMPOS_FICHA || await Api.get(`${BASE}/api/campos`); }
    catch (e) { return Dialogo.aviso({ titulo: 'No se pudo cargar', texto: e.message, tono: 'error' }); }
    const editables = new Set(CAMPOS_FICHA.editables || []);
    const campos = Object.entries(CAMPOS_FICHA.campos || {})
      .filter(([k]) => editables.has(k))
      .map(([k, def]) => ({
        id: k, etiqueta: def.etiqueta || k, grupo: def.grupo, tipo: def.tipo || 'texto', opciones: def.opciones, max: def.max,
        ayuda: k === 'iban' ? (d.iban_guardado ? `Guardado: ${d.iban_guardado}. Escribe otro solo si cambia; vacío, no se toca.` : 'No tiene ninguno guardado. Se guarda cifrado.') : def.ayuda,
        valor: k === 'iban' ? '' : def.tipo === 'fecha' ? dmy(d[k]) : (d[k] == null ? '' : String(d[k])),
      }));
    const v = await Dialogo.formulario(`Datos de ${d.nombre_completo}`, campos, {
      ancho: 'max-w-3xl', columnas: 2, nota: 'Cada campo que cambie queda registrado con tu nombre y la hora. El teléfono se cambia en su propio botón: lleva historial.' });
    if (!v) return;
    const cambios = {};
    campos.forEach(c => {
      const antes = c.tipo === 'fecha' ? (Dialogo.aISO(c.valor) || '') : (c.valor || '');
      const ahora = v[c.id] == null ? '' : String(v[c.id]);
      if (ahora !== antes && !(ahora === '' && antes === '')) cambios[c.id] = v[c.id];
    });
    if (cambios.iban === '') delete cambios.iban;
    if (!Object.keys(cambios).length) return;
    if (await api(`${BASE}/api/conductor/${d.id}`, 'PUT', cambios, 'No se han podido guardar')) {
      Dialogo.hecho('Datos guardados'); await lst.recargar(); lst.abrir(d.id);
    }
  }

  async function telefono(d, lst) {
    const v = await Dialogo.formulario('Su teléfono', [
      { id: 'telefono', etiqueta: 'Teléfono principal', tipo: 'texto', obligatorio: true, valor: d.telefono || '', marcador: '+34 600 000 000' },
    ], { textoBoton: 'Guardar', nota: 'El anterior queda en su historial. Si ya es de otra persona, se dice de quién.' });
    if (v && await api(`${BASE}/api/conductor/${d.id}/telefono`, 'POST', v, 'No se ha podido cambiar')) {
      Dialogo.hecho('Teléfono cambiado'); await lst.recargar(); lst.abrir(d.id);
    }
  }

  async function enlazar(d, lst) {
    let r;
    try { r = await Api.get(`${BASE}/api/bolt-libres`); }
    catch (e) { return Dialogo.aviso({ titulo: 'No se pudo cargar', texto: e.message, tono: 'error' }); }
    if (!r.cuentas.length) return Dialogo.aviso({ titulo: 'No hay cuentas libres', texto: 'Todas las cuentas de BOLT de Barcelona ya tienen ficha. Una cuenta nueva sale aquí cuando BOLT la da de alta.' });
    const v = await Dialogo.formulario('Enlazar una cuenta de BOLT', [
      { id: 'driverUuid', etiqueta: 'La cuenta', tipo: 'lista', obligatorio: true, buscador: { marcador: 'Buscar nombre o teléfono…', tope: 12 },
        opciones: r.cuentas.map(c => ({ valor: c.driver_uuid, texto: `${c.nombre || c.driver_uuid} · ${boltEstado(c.estado)}${c.telefono ? ` · ${c.telefono}` : ''}${c.ultimo ? ` · visto el ${dmy(c.ultimo)}` : ''}` })) },
    ], { textoBoton: 'Enlazar', ancho: 'max-w-xl', nota: 'Solo las cuentas de Barcelona que aún no son de nadie.' });
    if (v && await api(`${BASE}/api/conductor/${d.id}/bolt`, 'POST', v, 'No se ha podido enlazar')) {
      Dialogo.hecho('Cuenta enlazada'); await lst.recargar(); lst.abrir(d.id);
    }
  }

  async function soltar(d, uuid) {
    const ok = await Dialogo.confirmar({ titulo: 'Soltar la cuenta de BOLT', texto: 'La cuenta queda sin ficha y se puede enlazar a otra persona.', si: 'Soltar', no: 'Volver', tono: 'aviso' });
    if (ok && await api(`${BASE}/api/conductor/${d.id}/bolt/${encodeURIComponent(uuid)}`, 'DELETE', undefined, 'No se ha podido soltar')) {
      Dialogo.hecho('Cuenta soltada'); await LST.recargar(); LST.abrir(d.id);
    }
  }

  // ── Los documentos ───────────────────────────────────────────────────────

  let TIPOS_DOC = null;
  async function tiposDocumento() {
    if (!TIPOS_DOC) TIPOS_DOC = ((await Api.get(`${BASE}/api/tipos-documento`)) || {}).tipos || [];
    return TIPOS_DOC;
  }
  const leerFichero = file => new Promise((ok, ko) => {
    const fr = new FileReader();
    fr.onload = () => ok(String(fr.result).split(',')[1] || '');
    fr.onerror = () => ko(new Error(`No se pudo leer «${file.name}»`));
    fr.readAsDataURL(file);
  });

  /** El bloque de la ficha: sus documentos vigentes, con «Ver» y, para RR. HH., «Retirar». */
  async function pintarDocumentos(d, hueco) {
    hueco.className = 'p-5 text-sm';
    hueco.innerHTML = '<p class="text-telecab-muted">Cargando…</p>';
    let r;
    try { r = await Api.get(`${BASE}/api/conductor/${encodeURIComponent(d.id)}/documentos`); }
    catch (e) { hueco.innerHTML = `<p class="text-telecab-red">${esc(e.message)}</p>`; return; }
    const docs = (r && r.documentos) || [];
    if (!docs.length) {
      hueco.innerHTML = `<p class="text-telecab-muted">Sin documentos.${d.puede.rrhh ? ' Súbelos con «Subir documento», o muchos a la vez desde la lista con «Subir documentos».' : ''}</p>`;
      return;
    }
    hueco.innerHTML = `<ul class="divide-y divide-telecab-border">${docs.map(x => `
      <li class="py-2 flex items-start gap-3">
        <i class="fa-solid ${/pdf/.test(x.mime || '') ? 'fa-file-pdf' : /image/.test(x.mime || '') ? 'fa-file-image' : 'fa-file'} text-telecab-muted mt-0.5" aria-hidden="true"></i>
        <div class="flex-1 min-w-0">
          <p class="font-semibold">${esc(x.tipo_etiqueta || x.tipo)}</p>
          <p class="text-xs text-telecab-muted truncate" title="${esc(x.nombre_archivo || '')}">${esc(x.nombre_archivo || '')}</p>
          <p class="text-xs text-telecab-muted">Subido el ${esc(dmyh(x.subido_at))}${x.subido_nombre ? ` por ${esc(x.subido_nombre)}` : ''}${x.fecha_emision ? ` · expedido el ${esc(dmy(x.fecha_emision))}` : ''}${x.fecha_caduca ? ` · caduca el ${esc(dmy(x.fecha_caduca))}` : ''}</p>
        </div>
        <a class="tc-boton tc-boton--chico" href="${BASE}/api/documento/${encodeURIComponent(x.id)}/descargar" target="_blank" rel="noopener">Ver</a>
        ${d.puede.rrhh ? `<button type="button" class="tc-boton tc-boton--chico" data-corregir-doc="${esc(x.id)}" aria-label="Corregir ${esc(x.tipo_etiqueta || x.tipo)}">Corregir</button>
          <button type="button" class="tc-boton tc-boton--chico" data-retirar="${esc(x.id)}" aria-label="Retirar ${esc(x.tipo_etiqueta || x.tipo)}">Retirar</button>` : ''}
      </li>`).join('')}</ul>`;
    hueco.querySelectorAll('[data-corregir-doc]').forEach(b => b.addEventListener('click', () =>
      corregirDocumento(d, docs.find(x => String(x.id) === b.dataset.corregirDoc))));
    hueco.querySelectorAll('[data-retirar]').forEach(b => b.addEventListener('click', async () => {
      const ok = await Dialogo.confirmar({ titulo: 'Retirar el documento', si: 'Retirar', no: 'Volver', tono: 'aviso',
        texto: 'Deja de estar vigente en su ficha. El archivo no se borra: queda en su historial.' });
      if (ok && await api(`${BASE}/api/documento/${encodeURIComponent(b.dataset.retirar)}`, 'DELETE')) {
        Dialogo.hecho('Documento retirado'); await LST.recargar(); LST.abrir(d.id);
      }
    }));
  }

  /** Corrige qué es un documento ya subido y sus fechas. */
  async function corregirDocumento(d, x) {
    if (!x) return;
    const tipos = await tiposDocumento();
    const v = await Dialogo.formulario(`Corregir: ${x.tipo_etiqueta || x.tipo}`, [
      { id: 'tipo', etiqueta: 'Qué es', tipo: 'lista', obligatorio: true, valor: x.tipo,
        opciones: tipos.map(t => ({ valor: t.codigo, texto: t.etiqueta })), buscador: { marcador: 'Buscar el tipo…', tope: 16 } },
      { id: 'fechaEmision', etiqueta: 'Fecha de expedición', tipo: 'fecha', valor: dmy(x.fecha_emision) },
      { id: 'fechaCaduca', etiqueta: 'Fecha de caducidad', tipo: 'fecha', valor: dmy(x.fecha_caduca) },
    ], { textoBoton: 'Guardar', nota: 'Si pasa a ser de un tipo del que ya tenía otro, aquel queda en su historial. Las fechas se cambian; no se borran desde aquí.' });
    if (!v) return;
    const cuerpo = {};
    if (v.tipo && v.tipo !== x.tipo) cuerpo.tipo = v.tipo;
    if (v.fechaEmision && v.fechaEmision !== (x.fecha_emision || '')) cuerpo.fechaEmision = v.fechaEmision;
    if (v.fechaCaduca && v.fechaCaduca !== (x.fecha_caduca || '')) cuerpo.fechaCaduca = v.fechaCaduca;
    if (!Object.keys(cuerpo).length) return;
    if (await api(`${BASE}/api/documento/${encodeURIComponent(x.id)}`, 'PUT', cuerpo, 'No se ha podido corregir')) {
      Dialogo.hecho('Documento corregido'); await LST.recargar(); LST.abrir(d.id);
    }
  }

  /** Un documento a la ficha que se está viendo. */
  async function subirUno(d) {
    const tipos = await tiposDocumento();
    const v = await Dialogo.formulario(`Subir un documento de ${d.nombre_completo}`, [
      { id: 'tipo', etiqueta: 'Qué es', tipo: 'lista', obligatorio: true, opciones: tipos.map(t => ({ valor: t.codigo, texto: t.etiqueta })),
        buscador: { marcador: 'Buscar el tipo…', tope: 16 } },
      { id: 'fichero', etiqueta: 'El fichero', tipo: 'ficheros', multiple: false, obligatorio: true, accept: 'image/*,application/pdf,.doc,.docx' },
      { id: 'fechaEmision', etiqueta: 'Fecha de expedición', tipo: 'fecha', ayuda: 'Si la tiene (el carné, el DNI…). Se puede poner después.' },
      { id: 'fechaCaduca', etiqueta: 'Fecha de caducidad', tipo: 'fecha', ayuda: 'Con ella avisa antes de que caduque.' },
    ], { textoBoton: 'Subir' });
    if (!v || !v.fichero || !v.fichero[0]) return;
    const file = v.fichero[0];
    let base64;
    try { base64 = await leerFichero(file); } catch (e) { return Dialogo.aviso({ titulo: 'No se pudo leer', texto: e.message, tono: 'error' }); }
    const r = await api(`${BASE}/api/documento`, 'POST', { conductorId: d.id, tipo: v.tipo, nombre: file.name, mime: file.type, base64,
      fechaEmision: v.fechaEmision || null, fechaCaduca: v.fechaCaduca || null }, 'No se ha podido subir');
    if (r) { Dialogo.hecho('Documento subido'); await LST.recargar(); LST.abrir(d.id); }
  }

  /**
   * MUCHOS DE UNA VEZ: cada fichero dice en su nombre de quién es y qué es
   * («X1234567L - carné - exp 07-10-2019 - cad 07-10-2029.jpeg»). Primero se
   * enseña a qué ficha va cada uno; luego se suben de uno en uno.
   */
  async function subirVarios(lst) {
    const v = await Dialogo.formulario('Subir documentos', [
      { id: 'ficheros', etiqueta: 'Los ficheros', tipo: 'ficheros', multiple: true, obligatorio: true, accept: 'image/*,application/pdf,.doc,.docx',
        ayuda: 'El nombre de cada uno empieza por el DNI o NIE de su dueño y dice qué es: dni, dni reverso, carné, carné reverso, cuenta, vida laboral, delitos, ficha, foto u otro. Con «exp dd-mm-aaaa» y «cad dd-mm-aaaa» se ponen sus fechas.' },
    ], { textoBoton: 'Revisar', nota: 'Primero se enseña a qué ficha va cada uno. No se sube nada hasta que lo confirmes.' });
    if (!v || !v.ficheros || !v.ficheros.length) return;
    const files = [...v.ficheros];
    const grandes = files.filter(f => f.size > 20 * 1048576);
    if (grandes.length) return Dialogo.aviso({ titulo: 'Hay ficheros demasiado grandes', tono: 'aviso', texto: `Como mucho 20 MB cada uno: ${grandes.map(f => f.name).join(', ')}.` });
    const casado = await api(`${BASE}/api/documentos/casar`, 'POST', { ficheros: files.map(f => f.name) }, 'No se han podido revisar');
    if (!casado) return;
    const filas = casado.filas;
    const buenos = filas.filter(f => !f.error);
    const html = `<p class="text-sm mb-3"><b>${buenos.length}</b> de ${filas.length} van a su ficha${filas.length - buenos.length ? `; <span class="text-telecab-red">${filas.length - buenos.length} no se suben</span>` : ''}.</p>
      <div class="max-h-[55vh] overflow-y-auto border border-telecab-border rounded-xl">
      <table class="w-full text-xs"><thead class="text-telecab-muted sticky top-0 bg-telecab-card"><tr>
        <th class="text-left px-2 py-1.5">Fichero</th><th class="text-left px-2 py-1.5">Ficha</th><th class="text-left px-2 py-1.5">Qué es</th></tr></thead>
      <tbody>${filas.map(f => `<tr class="border-t border-telecab-border/60 align-top">
        <td class="px-2 py-1.5 break-all">${esc(f.fichero)}</td>
        <td class="px-2 py-1.5">${f.persona ? `<b>${esc(f.persona)}</b><span class="block text-telecab-muted">Ficha ${esc(f.conductorId)}</span>` : ''}
          ${f.error ? `<span class="block text-telecab-red">${esc(f.error)}</span>` : ''}</td>
        <td class="px-2 py-1.5">${esc(f.tipoEtiqueta || '')}${f.fechaEmision ? `<span class="block text-telecab-muted">Expedido el ${esc(dmy(f.fechaEmision))}</span>` : ''}${f.fechaCaduca ? `<span class="block text-telecab-muted">Caduca el ${esc(dmy(f.fechaCaduca))}</span>` : ''}
          ${f.aviso ? `<span class="block text-telecab-warn">${esc(f.aviso)}</span>` : ''}</td></tr>`).join('')}</tbody></table></div>`;
    if (!buenos.length) return Dialogo.aviso({ titulo: 'No hay nada que subir', html, ancho: 'max-w-4xl', tono: 'aviso' });
    const ok = await Dialogo.confirmar({ titulo: `Subir ${buenos.length} ${buenos.length === 1 ? 'documento' : 'documentos'}`, html, ancho: 'max-w-4xl',
      si: `Subir ${buenos.length}`, no: 'Cancelar' });
    if (!ok) return;

    // De uno en uno: un fichero que falla no tumba a los demás.
    const porNombre = new Map(files.map(f => [f.name, f]));
    const fallos = [];
    let hechos = 0;
    // El velo de la casa mientras se suben (telecabCarga: abrir y cerrar, equilibrados).
    if (window.telecabCarga) window.telecabCarga.abrir();
    try {
      for (const f of buenos) {
        const file = porNombre.get(f.fichero);
        try {
          const base64 = await leerFichero(file);
          await Api.pedir(`${BASE}/api/documento`, { metodo: 'POST', datos: { conductorId: f.conductorId, tipo: f.tipo, nombre: file.name,
            mime: file.type, base64, fechaEmision: f.fechaEmision, fechaCaduca: f.fechaCaduca } });
          hechos++;
        } catch (e) { fallos.push(`${f.fichero}: ${e.message}`); }
      }
    } finally {
      if (window.telecabCarga) window.telecabCarga.cerrar();
    }
    await lst.recargar();
    if (fallos.length) {
      await Dialogo.aviso({ titulo: `Subidos ${hechos}; ${fallos.length} fallaron`, tono: 'aviso', ancho: 'max-w-3xl',
        html: `<ul class="text-sm list-disc pl-5 space-y-1">${fallos.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` });
    } else Dialogo.hecho(`Subidos ${hechos} documentos`);
  }

  // ── El Excel de altas ────────────────────────────────────────────────────

  const ACCION = { nueva: ['Nueva', 'gold'], cambia: ['Cambia', 'green'], igual: ['Igual', 'muted'], error: ['No se toca', 'red'] };

  function tablaFilas(filas) {
    return `<div class="max-h-[55vh] overflow-y-auto border border-telecab-border rounded-xl">
      <table class="w-full text-xs"><thead class="text-telecab-muted sticky top-0 bg-telecab-card"><tr>
        <th class="text-left px-2 py-1.5">Fila</th><th class="text-left px-2 py-1.5">Persona</th><th class="text-left px-2 py-1.5">Qué pasa</th></tr></thead>
      <tbody>${filas.map(f => `<tr class="border-t border-telecab-border/60 align-top">
        <td class="px-2 py-1.5 whitespace-nowrap text-telecab-muted">${esc(f.donde)}</td>
        <td class="px-2 py-1.5"><b>${esc(f.nombre)}</b>${f.ficha ? `<span class="block text-telecab-muted">Ficha ${esc(f.ficha.id)}${f.como ? `, por ${esc(f.como)}` : ''}</span>` : ''}
          <span class="block mt-1">${etiqueta(...(ACCION[f.accion] || [f.accion, 'muted']))}</span></td>
        <td class="px-2 py-1.5">
          ${f.cambios.length ? `<ul class="space-y-0.5">${f.cambios.map(c => `<li><span class="text-telecab-muted">${esc(c.campo)}:</span> ${c.antes ? `<s class="text-telecab-muted">${esc(c.antes)}</s> → ` : ''}${esc(c.ahora)}</li>`).join('')}</ul>` : ''}
          ${f.errores.length ? `<ul class="text-telecab-red space-y-0.5 mt-1">${f.errores.map(e => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
          ${f.avisos.length ? `<ul class="text-telecab-warn space-y-0.5 mt-1">${f.avisos.map(e => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
          ${!f.cambios.length && !f.errores.length && !f.avisos.length ? '<span class="text-telecab-muted">Ya estaba todo así</span>' : ''}
        </td></tr>`).join('')}</tbody></table></div>`;
  }

  async function importar(lst) {
    const v = await Dialogo.formulario('Importar el Excel de altas', [
      { id: 'fichero', etiqueta: 'El Excel', tipo: 'ficheros', multiple: false, obligatorio: true,
        accept: '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        ayuda: 'El de altas de RR. HH. tal cual, o la plantilla que se descarga en «Plantilla del Excel». Se leen todas sus hojas.' },
    ], { textoBoton: 'Revisar', nota: 'Primero se enseña, fila a fila, a quién casa y qué cambia. No se toca nada hasta que lo confirmes.' });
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
    const previa = await api(`${BASE}/api/excel/previa`, 'POST', { base64, nombre: file.name }, 'No se ha podido leer el Excel');
    if (!previa) return;
    const r = previa.resumen;
    const cab = `<p class="text-sm">${previa.hojas.map(h => `Hoja «${esc(h.hoja)}»`).join(', ')}: ${r.leidas} filas.</p>
      <ul class="text-sm mt-2 mb-3 flex flex-wrap gap-x-4 gap-y-1">
        <li><b>${r.nuevas}</b> personas nuevas</li><li><b>${r.cambian}</b> con cambios</li>
        <li><b>${r.iguales}</b> ya estaban así</li><li class="${r.errores ? 'text-telecab-red' : ''}"><b>${r.errores}</b> no se tocan</li></ul>`;
    const html = cab + tablaFilas(previa.filas);
    const aPoner = r.nuevas + r.cambian;
    if (!aPoner) return Dialogo.aviso({ titulo: 'No hay nada que poner', html, ancho: 'max-w-4xl', tono: r.errores ? 'aviso' : 'info' });
    const ok = await Dialogo.confirmar({ titulo: `Poner ${aPoner} ${aPoner === 1 ? 'fila' : 'filas'}`, html, ancho: 'max-w-4xl',
      si: `Poner ${aPoner} ${aPoner === 1 ? 'fila' : 'filas'}`, no: 'Cancelar' });
    if (!ok) return;
    const hecho = await api(`${BASE}/api/excel/aplicar`, 'POST', { base64, nombre: file.name }, 'No se ha podido poner');
    if (!hecho) return;
    await lst.recargar();
    const fallidas = hecho.filas.filter(f => f.accion === 'error' && f.errores.some(e => /^No se pudo poner/.test(e)));
    if (fallidas.length) {
      await Dialogo.aviso({ titulo: `Puestas ${hecho.resumen.hechas}; ${fallidas.length} fallaron`, html: tablaFilas(fallidas), ancho: 'max-w-4xl', tono: 'aviso' });
    } else Dialogo.hecho(`Puestas ${hecho.resumen.hechas} filas`);
  }
})();
