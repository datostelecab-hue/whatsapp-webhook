// ============================================================
// PERMISOS — qué módulos puede abrir cada usuario, elegidos uno a uno
// ============================================================
// Antes el acceso iba por ROL con un mapa fijo (sesion.ACCESO). Ahora cada
// usuario lleva SUS módulos y submódulos en `usuario_permiso`, elegidos desde
// /usuarios. El CATÁLOGO de aquí es la única fuente de verdad y lo usan tres
// sitios: el control de acceso (sesion.js), el menú lateral (layout-gestion) y
// la matriz de la pantalla de usuarios.
//
//   · La CLAVE de un permiso es el prefijo de ruta del módulo ('/control',
//     '/control/km'…). Manda el prefijo MÁS LARGO que case con la URL: tener
//     '/control' no abre '/control/km' si ese submódulo está en el catálogo
//     aparte — así los submódulos se conceden de verdad uno a uno.
//   · Los roles con acceso_total (superadmin, desarrollador) lo abren todo sin
//     filas. Lo que no está en el catálogo (configuración, soporte, exportar,
//     perfil…) es libre para cualquier usuario dentro.
//   · Al crear un usuario se le siembran los permisos TÍPICOS de su rol (el
//     reparto de siempre: oficina ↔ trafico); luego se afinan a mano.

const db = require('./db');
const sedes = require('./sedes');

// ── El catálogo: grupos → módulos (con sus submódulos) ──────────────────────
// `hijos` son submódulos con clave propia (prefijo más largo = permiso aparte).
const CATALOGO = [
  { grupo: 'General', items: [
    // El panel de inicio. Su pantalla se abre SIEMPRE (es donde cae todo el
    // mundo al entrar); esta clave decide si se ven las cifras de la empresa o
    // el panel vacío. Ver la excepción de `controlAcceso` en services/sesion.js.
    { clave: '/inicio',     etiqueta: 'Panel de inicio (cifras)' },
    { clave: '/pendientes', etiqueta: 'Pendientes' },
    { clave: '/bitacora',   etiqueta: 'Bitácora' },
    { clave: '/plantilla',  etiqueta: 'Plantilla' },
    // Enlazar una cuenta fantasma MUEVE HORAS de una persona a otra, y las
    // horas son nómina, promedio y cuadrante. Va aparte de '/plantilla'
    // porque ahí entra medio RRHH y esto no es de medio RRHH.
    { clave: '/plantilla/fantasma', etiqueta: 'Enlazar cuentas fantasma' },
    { clave: '/documentos', etiqueta: 'Documentos' },
  ] },
  { grupo: 'Contratación', items: [
    { clave: '/seleccion', etiqueta: 'Selección' },
    { clave: '/ett',       etiqueta: 'ETT' },
  ] },
  { grupo: 'RRHH', items: [
    { clave: '/rrhh',           etiqueta: 'RRHH' },
    // Era la pantalla del PIN de Ballenoil y los códigos de lavado (quitados el
    // 24/09/2026). La llave SE QUEDA: por el prefijo es la que cierra
    // /administracion/tickets, y sin ella esos tickets quedarían abiertos.
    { clave: '/administracion', etiqueta: 'Administración (tickets)' },
    { clave: '/ticketera',      etiqueta: 'Ticketera RRHH', hijos: [
      // Los datos de salud y de nómina de la Ticketera (26/11/2026, fase 0 del
      // plan de RR. HH.): sin ellas, esos tickets no se ven. Persona a persona.
      { clave: '/ticketera/salud', etiqueta: 'Datos de salud · los casos de baja médica de la Ticketera y sus partes', manual: true },
      { clave: '/ticketera/nomina', etiqueta: 'Datos de nómina · los casos de nómina y los cambios de cuenta (IBAN) de la Ticketera', manual: true },
    ] },
    { clave: '/reportes',       etiqueta: 'Reportes RRHH' },
    // Datos de nómina: persona a persona, no por rol (26/11/2026).
    { clave: '/nominas',        etiqueta: 'Nóminas', manual: true },
    { clave: '/convenio',       etiqueta: 'Convenio', manual: true },
    // EL INFORME DE JORNADA PARA EL SMAC (módulo 5, 25/11/2026): por conductor y
    // rango, en PDF y Excel, desde su ficha. Para RR. HH. y legal (db/288).
    { clave: '/informe-jornada', etiqueta: 'Informe de jornada de un conductor (para el SMAC y los abogados)' },
    // LA PLANTILLA DE LA GESTORÍA (módulo 8, db/287): el cruce de su listado
    // con la plantilla propia. Mirarlo y gestionarlo (subir, resolver, el
    // correo); gestionar va marcada `escribir`.
    { clave: '/gestoria', etiqueta: 'Plantilla de la gestoría', hijos: [
      { clave: '/gestoria/gestionar', etiqueta: 'Plantilla de la gestoría · subir el listado y resolver', escribir: true },
      // El cierre de la nómina del mes (módulo 4, db/299): aprobarla, la última
      // etapa. Ignacio (Camilo, 26/11/2026). Se da persona a persona.
      { clave: '/gestoria/nomina', etiqueta: 'Gestoría · aprobar la nómina del mes', manual: true },
    ] },
    // LAS AUSENCIAS QUE VALIDA RR. HH. (módulo 1, db/289): mirarlas (y el % de
    // plantilla de baja) y validarlas; validar va marcada `escribir`. Son datos
    // de salud: solo quien lleva RR. HH. `manual`: no las siembra el rol de
    // oficina al crear un usuario; se dan una a una.
    { clave: '/ausencias', etiqueta: 'Ausencias y bajas (RR. HH.)', manual: true, hijos: [
      { clave: '/ausencias/validar', etiqueta: 'Ausencias · validarlas (baja, permiso, justificada o injustificada)', escribir: true, manual: true },
      { clave: '/ausencias/trafico', etiqueta: 'Ausencias · confirmarlas desde el 26/11 (Tráfico: injustificada, o justificada con su J ya aprobada)', escribir: true, manual: true },
    ] },
    // EL ENVÍO A FIRMA (módulo 6, db/293): mirar la cola y aprobar lo que se
    // manda (Diana). `manual`: se dan uno a uno.
    { clave: '/firmas', etiqueta: 'Firmas (envío de documentos por YouTrust)', manual: true, hijos: [
      { clave: '/firmas/aprobar', etiqueta: 'Firmas · preparar y aprobar lo que se manda a firmar', escribir: true, manual: true },
    ] },
    // EL SMS CERTIFICADO DE MENSATEK (módulo 9, db/306): mirar los envíos y su
    // estado, y prepararlos y mandarlos (Diana, sola: Camilo, 26/11/2026).
    // `manual`; mandar no va como `escribir` (lo comprueba el servicio).
    { clave: '/sms', etiqueta: 'SMS certificado (Mensatek)', manual: true, hijos: [
      { clave: '/sms/enviar', etiqueta: 'SMS certificado · prepararlos y mandarlos (gastan créditos)', manual: true },
    ] },
    // LOS COMUNICADOS A LA PLANTILLA (módulos 6 y 9, db/305): mirarlos, prepararlos
    // (Diana) y aprobarlos (Ignacio; quien lo prepara no lo aprueba). `manual`,
    // sin `escribir` (dos hijas de escritura: las comprueba el servicio).
    { clave: '/comunicados', etiqueta: 'Comunicados a la plantilla', manual: true, hijos: [
      { clave: '/comunicados/preparar', etiqueta: 'Comunicados · redactarlos y pedir que se aprueben', manual: true },
      { clave: '/comunicados/aprobar', etiqueta: 'Comunicados · aprobarlos (salen a la plantilla) o devolverlos', manual: true },
    ] },
    // LAS FALTAS Y SANCIONES (módulo 3, db/295): mirarlas, abrirlas (la
    // oficina), aprobarlas (Ángel, William, Ignacio) y preparar la carta
    // (Diana). `manual`, y sin `escribir` (hay tres hijas de escritura; cada
    // acción la exige modules/RRHH/sanciones.service.js). `/sanciones` es otra:
    // los excesos de velocidad.
    { clave: '/disciplina', etiqueta: 'Faltas y sanciones', manual: true, hijos: [
      { clave: '/disciplina/abrir', etiqueta: 'Sanciones · abrirlas, con los hechos y las pruebas', manual: true },
      { clave: '/disciplina/aprobar', etiqueta: 'Sanciones · aprobarlas (la sanción dentro del convenio)', manual: true },
      { clave: '/disciplina/carta', etiqueta: 'Sanciones · preparar la carta y mandarla a firmar', manual: true },
    ] },
    // LOS DESCUENTOS EN NÓMINA (módulo 4.2, db/298): mirarlos, proponerlos
    // (Taller, Control, RR. HH.) y aprobarlos (aprobar, anular, aplazar y cerrar
    // el mes), que es la llave que se da a quien se quiera (Camilo, 26/11/2026).
    // Datos de nómina: `manual`. Sin `escribir` (dos hijas de escritura).
    { clave: '/descuentos', etiqueta: 'Descuentos en nómina', manual: true, hijos: [
      { clave: '/descuentos/proponer', etiqueta: 'Descuentos · proponerlos (siniestro, combustible, otro), con sus pruebas', manual: true },
      { clave: '/descuentos/aprobar', etiqueta: 'Descuentos · aprobarlos, anularlos, aplazarlos y cerrar el mes', manual: true },
    ] },
    // LOS FINIQUITOS (módulo 7, db/291): mirarlos, revisarlos (Diana) y
    // aprobarlos (Ignacio). Datos de nómina: `manual`, se dan uno a uno. Sin
    // `escribir`: una llave solo admite UNA hija de escritura, y aquí hay dos;
    // cada acción la exige el servicio (modules/RRHH/finiquitos.service.js).
    { clave: '/finiquitos', etiqueta: 'Finiquitos', manual: true, hijos: [
      { clave: '/finiquitos/revisar', etiqueta: 'Finiquitos · prepararlos y revisarlos', manual: true },
      { clave: '/finiquitos/aprobar', etiqueta: 'Finiquitos · aprobarlos (se avisa solo a la gestoría o a la ETT)', manual: true },
    ] },
    // Los SALDOS de vacaciones (14/10/2026): mirarlos. Aprobar es otra llave,
    // '/vacaciones/aprobar', de una sola persona y mirada exacta: tener esta no
    // la da (services/aprobarVacaciones.js).
    { clave: '/vacaciones',     etiqueta: 'Vacaciones (saldos)' },
  ] },
  { grupo: 'Tráfico', items: [
    // MIRAR el planificador lo necesita media empresa: RRHH quiere saber dónde
    // cae una persona, Operaciones qué coche sale mañana, el taller cuándo
    // puede llevarse un coche. TOCARLO es de Tráfico.
    //
    // Y aquí el permiso de escribir NO va por una lista de rutas como en la
    // bitácora o el taller: va por MÉTODO. El tablero tiene veinte endpoints
    // que escriben y una lista a mano se queda corta el día que alguien añade
    // el veintiuno — que es justo el día en que un candado tiene que seguir
    // cerrado. Ver `claveDeRuta`.
    { clave: '/planificador', etiqueta: 'Planificador', hijos: [
      { clave: '/planificador/editar', etiqueta: 'Planificador · editar (guardar cambios)',
        escribir: true },
    ] },
    { clave: '/control',         etiqueta: 'Control · En directo', hijos: [
      { clave: '/control/historico', etiqueta: 'Histórico de control' },
      { clave: '/control/km',       etiqueta: 'KM y traza' },
      { clave: '/control/reportes', etiqueta: 'Reportes de control' },
    ] },
    { clave: '/visibilidad', etiqueta: 'Visibilidad' },
    { clave: '/mapa',        etiqueta: 'Mapa de flota' },
    { clave: '/cobertura',   etiqueta: 'Cobertura' },
    // El ciclo de bloqueo de motor (30/09/2026): mirar qué coches estamos
    // bloqueando, y soltarlos. Soltar va marcada `escribir`: cualquier petición
    // que no sea un GET a /bloqueo-motor la exige sola. db/167 se las dio a
    // quien podía editar el planificador, que es donde se soltaba hasta ese día.
    { clave: '/bloqueo-motor', etiqueta: 'Ciclo de bloqueo de motor', hijos: [
      { clave: '/bloqueo-motor/soltar', etiqueta: 'Ciclo de bloqueo de motor · soltar un coche', escribir: true },
    ] },
    // El chat de WhatsApp del bot (db/185, 07/10/2026). Leerlo es saber qué se
    // les dice a los conductores y qué contestan; ESCRIBIRLES (y pausar el bot
    // con alguien) va aparte: cualquier petición que no sea un GET la exige.
    { clave: '/whatsapp', etiqueta: 'WhatsApp · el chat del bot', hijos: [
      { clave: '/whatsapp/escribir', etiqueta: 'WhatsApp · escribir a los conductores y pausar el bot', escribir: true },
    ] },
  ] },
  { grupo: 'Taller', items: [
    { clave: '/vehiculos',   etiqueta: 'Vehículos', hijos: [
      // El sistema se usa en Madrid. Quien no tenga esta llave ve SOLO Madrid,
      // que es lo que Óscar controla; con ella se ven también los de Barcelona.
      // `manual` porque no la reparte ningún rol: se da persona a persona.
      //
      // DESDE EL 24/09/2026 VALE SOLO EN LA LISTA DE VEHÍCULOS. Mapa,
      // Mantenimientos y Facturas de taller enseñan Madrid a todo el mundo:
      // Barcelona se lista en Vehículos —la sede es lo que los separa— pero no
      // tiene visibilidad en lo operativo. Lo decidió Camilo.
      { clave: '/vehiculos/sedes', etiqueta: 'Ver también los vehículos de Barcelona (solo en la lista de Vehículos)', manual: true },
      // El estado de las piezas en el dibujo del coche (db/158). Mirarlo va con
      // '/vehiculos'; cambiarlo es del taller. Va por RUTA_A_CLAVE y no con
      // `escribir`, que cerraría también editar el coche a quien no la tenga.
      { clave: '/vehiculos/piezas', etiqueta: 'Vehículos · marcar el estado de las piezas del coche' },
    ] },
    { clave: '/conductores', etiqueta: 'Conductores' },
    // MIRAR el taller lo quiere media empresa: tráfico necesita saber qué coche
    // se le cae la semana que viene. APUNTAR es del taller, y es lo que mueve
    // los números que deciden qué coche entra. Por eso son dos permisos, como
    // leer la bitácora y justificar en ella.
    { clave: '/taller', etiqueta: 'Mantenimientos', hijos: [
      { clave: '/taller/apuntar', etiqueta: 'Mantenimientos · apuntar revisiones y odómetros' },
    ] },
    // Inspección de vehículos (db/150). Mismo reparto: mirar y apuntar. La de
    // apuntar va marcada `escribir`, así que cualquier petición que no sea un
    // GET a /inspecciones la exige sola y un endpoint nuevo nace cerrado.
    { clave: '/inspecciones', etiqueta: 'Inspección de vehículos', hijos: [
      { clave: '/inspecciones/apuntar', etiqueta: 'Inspección de vehículos · apuntar, anular e importar el Excel', escribir: true },
    ] },
    // La revisión de las fotos del portal (db/282): mirar las parejas de lotes
    // y calificarlas. Calificar va marcada `escribir`: toda petición que no sea
    // un GET a /revision-fotos la exige sola.
    { clave: '/revision-fotos', etiqueta: 'Revisión de fotos del portal', hijos: [
      { clave: '/revision-fotos/calificar', etiqueta: 'Revisión de fotos · aprobar o marcar con daños', escribir: true },
    ] },
    // MIRAR lo que se gasta en la flota lo quiere dirección; METERLO es del
    // taller. Mismo reparto que en mantenimientos, y por el mismo motivo.
    // El inventario del taller (db/241): lo que hay en el almacén sin matrícula
    // (Hergar). MIRARLO es una llave; MOVERLO (sumar, restar en un coche,
    // ajustar, anular), otra marcada `escribir`: toda petición que no sea un
    // GET a /inventario la exige sola.
    { clave: '/inventario', etiqueta: 'Inventario del taller', hijos: [
      { clave: '/inventario/mover', etiqueta: 'Inventario · sumar, restar en un coche, ajustar y anular', escribir: true },
    ] },
    { clave: '/facturas', etiqueta: 'Facturas de taller', hijos: [
      { clave: '/facturas/apuntar', etiqueta: 'Facturas · dar de alta y anular' },
    ] },
    // Los repostajes que llegan por correo (db/212, 22/10/2026). MIRARLOS es una
    // llave; LEER EL BUZÓN AHORA es otra, marcada `escribir`: cualquier petición
    // que no sea un GET a /combustible la exige sola. El buzón se lee también
    // solo cada 10 minutos, así que sin ella no se pierde nada: se espera.
    // Desde db/213 la misma llave abre «Auditar ahora» con Mapon y corregir a
    // mano la gasolinera de un repostaje: las dos escriben, y el cron ya audita
    // solo, así que tampoco se pierde nada sin ella.
    { clave: '/combustible', etiqueta: 'Combustible (repostajes por correo)', hijos: [
      { clave: '/combustible/leer', etiqueta: 'Combustible · leer el buzón ahora, auditar con Mapon y corregir la gasolinera', escribir: true },
      // db/316: revisar las cargas raras (justificada, a investigar o para descontar). Ignacio.
      { clave: '/combustible/revisar', etiqueta: 'Combustible · revisar las cargas raras', manual: true },
    ] },
  ] },
  { grupo: 'Operaciones', items: [
    { clave: '/operaciones', etiqueta: 'Alertas Mapon', hijos: [
      { clave: '/operaciones/auditoria', etiqueta: 'Auditoría flota' },
      // El banco de KM (db/267, 18/11/2026): los km fuera de BOLT de cada uno con su límite.
      { clave: '/operaciones/banco-km', etiqueta: 'Banco de KM' },
    ] },
    { clave: '/sanciones',  etiqueta: 'Sanciones velocidad' },
    { clave: '/callcenter', etiqueta: 'Call Center' },
    // MIRAR las alertas es una cosa; decidir QUIÉN las recibe y a partir de
    // cuántos rechazos suenan es otra, y esa segunda no la reparte ningún rol:
    // `manual` la deja apagada hasta para quien lleva el catálogo entero, y se
    // da usuario a usuario desde /usuarios.
    { clave: '/alertas', etiqueta: 'Alertas de control (rechazos y km)', hijos: [
      { clave: '/alertas/config', etiqueta: 'Alertas · elegir destinatarios y umbrales', manual: true },
    ] },
  ] },
  { grupo: 'Aprobaciones', items: [
    // Quién entra aquí lo decide el desarrollador usuario a usuario: el módulo
    // no viene sembrado en ningún rol (salvo los que llevan TODO el catálogo).
    { clave: '/justificantes', etiqueta: 'Justificantes (aprobación)', hijos: [
      // Las justificaciones de KM del banco de KM (db/268): las apunta Control y
      // las aprueba quien aprueba las J (Camilo, 26/11/2026). Esta llave sirve
      // para dárselas a alguien que no aprueba las J.
      { clave: '/justificantes/km', etiqueta: 'Justificantes · aprobar las de KM (banco de KM), sin las J', manual: true },
    ] },
    // PONER la J (y quitarla, y marcar libranza) desde la bitácora. Es un
    // poder aparte de ABRIR la bitácora: media empresa la mira, y solo algunos
    // escriben en ella. Antes era una lista de roles escrita en la vista
    // —['trafico','desarrollador','superadmin']— así que el de taller no podía
    // justificar sus propias averías y no había forma de dárselo sin tocar
    // código. Y la API no comprobaba nada: el candado era solo el botón.
    { clave: '/bitacora/justificar', etiqueta: 'Justificar días en la bitácora' },
    // Las horas de Caverel (db/238) se miran con la bitácora; subir su CSV
    // sustituye las cifras de cada cuenta y mes, y eso es aparte.
    { clave: '/bitacora/caverel/importar', etiqueta: 'Subir el CSV de Horas Caverel' },
    // FICHAR lo hace cualquiera que tenga el fichaje activado en su ficha, y
    // por eso '/fichaje' NO está en el catálogo (ver db/106): un permiso para
    // fichar sería una forma más de que alguien no pueda fichar el día que le
    // toca. Esto es lo otro: ver el registro de TODOS, corregir las horas y
    // darlas por buenas.
    //
    // `manual` de verdad: no la siembra ningún rol y no entra ni en TODO(), así
    // que ni gerencia ni dirección la reciben por llevar el catálogo entero.
    // Las horas que aquí se aprueban son las que luego se cobran; quién las
    // firma no se decide por descarte.
    //
    // Y es de UNA sola persona (db/159, uq_permiso_fichaje_revisar): con ella
    // se aprueban también las correcciones que pide cada uno de su fichaje.
    // Para dársela a otra hay que quitársela antes a quien la tenga.
    { clave: '/fichaje/revisar', etiqueta: 'Fichajes · corregir, confirmar horas y aprobar correcciones (una sola persona)', manual: true },
    // LAS VACACIONES (09/10/2026): las aprueba una sola persona, Laura Blanco
    // (db/189, uq_permiso_vacaciones_aprobar). No es el prefijo de ninguna
    // ruta: la miran Ticketera y Plantilla al aplicar, cerrar, mover, poner,
    // corregir o borrar unas vacaciones (services/aprobarVacaciones.js). Aquí,
    // en «Aprobaciones», y no en «RRHH», porque ese grupo lo siembra el rol de
    // oficina y esta no la reparte ningún rol.
    { clave: '/vacaciones/aprobar', etiqueta: 'Vacaciones · aprobarlas (una sola persona)', manual: true },
    // LOS PERMISOS RETRIBUIDOS Y LOS ASUNTOS PROPIOS (módulo 1, db/290): los
    // pone, cambia o borra quien tenga esta llave, por cualquier puerta
    // (services/aprobarPermisos.js). No es de una sola persona. De inicio, Diana.
    { clave: '/permisos/aprobar', etiqueta: 'Validar permisos (permisos retribuidos y asuntos propios)', manual: true },
  ] },
  { grupo: 'Caja', items: [
    // Nacen APAGADOS para todo el mundo, hasta para dirección: `manual` los
    // saca de TODO(), así que ni siquiera los roles que llevan el catálogo
    // entero los reciben. Los reparte el jefe uno a uno en /usuarios. Es una
    // caja: quién puede tocarla no se decide por descarte.
    { clave: '/recaudacion',        etiqueta: 'Recaudación del efectivo', manual: true },
    { clave: '/recaudacion/nomina', etiqueta: 'Recaudación · descuentos de nómina (RRHH)', manual: true },
    // LAS REMESAS (db/266, 18/11/2026): apuntarlas es de quien entra en
    // Recaudación; aprobarlas, tocar una aprobada, anularla, ver el IBAN entero
    // e importar el Excel, de esta llave (Camilo: «una llave nueva»).
    { clave: '/recaudacion/remesas/aprobar', etiqueta: 'Recaudación · aprobar remesas', manual: true },
    // LA CAJA DE BARCELONA (05/11/2026, db/230): aparte de la de Madrid y con
    // llaves propias —lo eligió Camilo: quien lleva una caja no tiene por qué
    // llevar la otra—. Las dos igual que las de Madrid, apagadas para todos.
    { clave: '/barcelona/recaudacion',        etiqueta: 'Barcelona · Recaudación del efectivo', manual: true },
    { clave: '/barcelona/recaudacion/nomina', etiqueta: 'Barcelona · Recaudación · descuentos de nómina', manual: true },
    // EL AVISO (27/10/2026): una tarjeta, como las de cumpleaños, con quien tiene
    // el efectivo activado en BOLT y nunca ha entregado en ventanilla. Solo para
    // Víctor y Daiane (db/220); ni el superadmin ni el desarrollador por su rol.
    // Ver modules/Administracion/avisoEfectivo.service.js.
    { clave: '/avisos/efectivo', etiqueta: 'Aviso · efectivo activo sin entregar nunca', manual: true },
  ] },
  { grupo: 'Administración', items: [
    // LAS MULTAS (ítems 10 y 11, db/313, 30/11/2026). Mirar es de Daiane, Ignacio
    // y Diana; las otras dos NO son `escribir`: Ignacio decide las escaladas por
    // POST sin la de gestionar, y cada acción la comprueba el servicio.
    { clave: '/multas', etiqueta: 'Multas (ver el listado)', manual: true, hijos: [
      { clave: '/multas/gestionar', etiqueta: 'Multas · subir, identificar, escalar y anular', manual: true },
      { clave: '/multas/escalado', etiqueta: 'Multas · decidir las escaladas', manual: true },
    ] },
    // LA CAJA (ítem 12, db/314): los conteos del lunes y el arqueo mensual. Como
    // las multas, las de dentro no son `escribir`: el testigo firma por POST
    // con solo la de ver, y cada acción la comprueba el servicio.
    { clave: '/caja', etiqueta: 'Caja (ver los conteos)', manual: true, hijos: [
      { clave: '/caja/contar', etiqueta: 'Caja · contar (el lunes)', manual: true },
      { clave: '/caja/firmar', etiqueta: 'Caja · firmar el conteo y el arqueo mensual', manual: true },
    ] },
    // ¿QUIÉN TENÍA EL COCHE? (02/12/2026): una matrícula, un día y una hora, y lo
    // que dice cada fuente. Llave propia que no reparte ningún rol: se da persona
    // a persona (lo eligió Camilo). Solo lee.
    { clave: '/quien-tenia-el-coche', etiqueta: '¿Quién tenía el coche? (una matrícula a una hora)', manual: true },
  ] },
  { grupo: 'Puertas', items: [
    // ESTO NO ES UNA PANTALLA: es abrir la puerta de un coche por WhatsApp.
    // Nace apagado para TODO el mundo, incluidos los roles que llevan el
    // catálogo entero, igual que la caja. Una puerta es física y quién la abre
    // no se decide por descarte: se da una a una.
    //
    // Los conductores NO lo necesitan —ellos abren su coche por estar de alta y
    // activos en BOLT—. Esto es para la gente de oficina.
    { clave: '/puertas', etiqueta: 'Abrir puertas por WhatsApp', manual: true },
  ] },
  { grupo: 'Dirección', items: [
    { clave: '/bi', etiqueta: 'Inteligencia de negocio' },
    // TODAS LAS VENCIDAS (25/11/2026, plan de RR. HH.: «las vencidas avisan a
    // Ignacio»). No abre ninguna pantalla: quien la tiene recibe el aviso de
    // cada tarjeta del tablero que vence, sea de quien sea. `manual`: de
    // inicio, Ignacio (db/285).
    { clave: '/tablero/vencidas', etiqueta: 'Recibir el aviso de todas las tareas vencidas', manual: true },
  ] },
  { grupo: 'Sistema', items: [
    // USUARIOS Y PERMISOS, ADEMÁS DEL DESARROLLADOR (30/09/2026). Camilo: «dale
    // acceso solo a Ignacio al módulo de usuarios y permisos». Es de UNA sola
    // persona, como la de aprobar fichajes: lo vigila la base
    // (db/168, uq_permiso_usuarios) y no la pantalla. `manual`: no la reparte
    // ningún rol, ni siquiera los que llevan todo el catálogo. El superadmin NO
    // entra por serlo: o eres el desarrollador o tienes esta llave.
    { clave: '/usuarios', etiqueta: 'Usuarios y permisos (una sola persona, además del desarrollador)', manual: true },
    // LOS PARÁMETROS DE NEGOCIO (13/11/2026, db/243): plazos, topes, días del
    // mes y el horario de la oficina (convención 4 de la hoja de ruta). Camilo:
    // «Llave propia: Ignacio y desarrollador». `manual`: no la reparte ningún
    // rol; de inicio la tiene Ignacio y se puede dar a más gente aquí. El
    // superadmin NO entra por serlo (sesion.requiereDesarrolladorOLlave).
    { clave: '/parametros', etiqueta: 'Parámetros de negocio (plazos, topes y horario de oficina)', manual: true },
    // LOS ASISTENTES DE IA (14/12/2026, db/327). Conectar Claude Code o Codex con
    // el usuario de cada uno (la pantalla /ia/autorizar). La llave decide solo
    // QUIÉN puede conectar uno: lo que la IA ve después lo deciden las demás
    // llaves de esa persona, igual que en pantalla. `manual`: no la reparte
    // ningún rol, se da persona a persona; el superadmin y el desarrollador la
    // tienen por su acceso total. Quitarla corta también los ya conectados
    // (modules/IA/oauth.service.js lo mira en cada uso).
    { clave: '/ia', etiqueta: 'Asistentes de IA (Claude Code, Codex…): conectarlos con tu usuario', manual: true },
  ] },
];

// Rutas que son el MISMO módulo con otro nombre (el front del planificador
// llama a /planificador-v2/api/*).
const ALIAS = { '/planificador-v2': '/planificador' };

// Rutas que viven bajo un prefijo pero PERTENECEN a otro submódulo del catálogo.
// Sin esto, '/control/reporte/excel' no casa con '/control/reportes' (el prefijo
// exige '/control/reportes/…') y caía en '/control': quien solo tenía "Reportes
// de control" abría la pestaña y cada botón le daba 403, y quien tenía "En
// directo" sin Reportes descargaba todo igualmente. Lo mismo con KM y traza.
// La lista de llamadas la lee el Histórico, así que es suya.
//
// Y '/flota-viva' ya no es un módulo: sus pantallas se retiraron el 11/09 y lo
// que queda son las APIs del núcleo que consume En directo (la traza de un
// conductor, las incidencias del coche). Sin esta línea quedarían SIN dueño en
// el catálogo, o sea, abiertas a cualquiera que tenga sesión.
const RUTA_A_CLAVE = [
  ['/flota-viva',                 '/control'],
  // LA PLANTILLA DE BARCELONA (db/319, 02/12/2026): con la llave de la de
  // Madrid. Sin esta línea, '/barcelona' no tiene clave y la vería cualquiera
  // que entre en la sede. Lo contractual y lo personal, además, solo RR. HH.
  ['/barcelona/plantilla',        '/plantilla'],
  // Su Selección y su ETT (db/320): con las llaves de Madrid, lo eligió Camilo.
  ['/barcelona/seleccion',        '/seleccion'],
  ['/barcelona/ett',              '/ett'],
  // Los tickets de Tráfico cuelgan de /planificador pero NO son planificar:
  // cerrarlos o comentarlos son POST, y sin esta línea el reparto por método
  // les exigiría el permiso de editar el tablero. Quien abre la bandeja puede
  // trabajarla.
  ['/planificador/tickets',       '/planificador'],
  // El cierre de la nómina (db/299): marcar las etapas y aprobar son POST, pero
  // cada uno con su llave, que comprueba el servicio ('/gestoria/gestionar' o
  // '/gestoria/nomina'). Sin esta línea, aprobar exigiría también gestionar.
  ['/gestoria/api/cierre',        '/gestoria'],
  // Decidir una ausencia (db/311, 27/11/2026): desde el 26/11 la confirma Tráfico
  // con su llave ('/ausencias/trafico'), y lo de antes, RR. HH. ('/ausencias/validar').
  // Lo comprueba el servicio, día a día; sin esta línea el POST exigiría a Tráfico
  // la llave de RR. HH.
  ['/ausencias/api/decidir',      '/ausencias'],
  ['/control/reporte/',           '/control/reportes'],
  ['/control/sankey/',            '/control/reportes'],
  ['/control/cascada/',           '/control/reportes'],
  ['/control/turnos/',            '/control/reportes'],
  ['/control/planificador/',      '/control/reportes'],
  ['/control/reporte-turnos/',    '/control/reportes'],
  ['/control/rendimiento/',       '/control/reportes'],
  // La tarjeta de la jornada semanal también está en Reportes.
  ['/control/jornada-semanal/',   '/control/reportes'],
  ['/control/asistencia',         '/control/reportes'],
  ['/control/api/km-traza',       '/control/km'],
  ['/control/api/km-diagnostico', '/control/km'],
  ['/control/api/llamadas',       '/control/historico'],
  ['/control/api/trazos',         '/control/historico'],
  // El historial cuelga de '/control' y no del Histórico: se abre también desde
  // «En directo», que es donde se decide a quién llamar, y quien lleva el
  // directo tiene que poder ver si a esa persona ya se le llamó sin que haya
  // que darle además el módulo del Histórico entero.
  ['/control/api/historial-llamadas', '/control'],
  // LAS CUENTAS FANTASMA CUELGAN TODAS DE UN PREFIJO LIMPIO, y por eso las
  // rutas se llaman así: enlazar mueve horas —y dinero— de una persona a otra.
  // Si alguna colgara de '/plantilla/api/conductor/...' caería en '/plantilla'
  // por prefijo y cualquiera que abre la plantilla podría hacerlo.
  //
  // Mirar la lista NO pasa por aquí: va dentro de la ficha, con '/plantilla'.
  // Ver que alguien trabajó con una cuenta prestada es información de RRHH;
  // moverla, no.
  ['/plantilla/api/fantasma', '/plantilla/fantasma'],
  ['/control/api/historico',      '/control/historico'],
  ['/control/campanas',           '/control'],
  // Escribir en la bitácora es otro permiso que leerla: sin estas tres líneas
  // caerían en '/bitacora' y cualquiera que la abre podría justificar por API.
  // Apuntar en el taller es otro permiso que mirarlo: sin estas cuatro líneas
  // caerían en '/taller' y cualquiera que abre la pantalla podría escribir por
  // API el km que le diera la gana.
  ['/taller/api/mantenimiento', '/taller/apuntar'],
  ['/taller/api/anular',        '/taller/apuntar'],
  ['/taller/api/ancla',         '/taller/apuntar'],
  ['/taller/api/intervalo',     '/taller/apuntar'],
  ['/bitacora/api/justificar',          '/bitacora/justificar'],
  ['/bitacora/api/anular-justificante', '/bitacora/justificar'],
  ['/bitacora/api/libranza',            '/bitacora/justificar'],
  ['/bitacora/api/menos-j',             '/bitacora/justificar'],
  // Subir el CSV de Horas Caverel sustituye cifras: no basta con mirar la bitácora.
  ['/bitacora/caverel/api/importar',    '/bitacora/caverel/importar'],
  // Cambiar el estado de una pieza del coche. MIRARLO no pasa por aquí: va por
  // '/vehiculos/api/ficha/:id/piezas', que cae en '/vehiculos'.
  ['/vehiculos/api/piezas',             '/vehiculos/piezas'],
];

// Los módulos que separan LEER de ESCRIBIR por método: clave base → clave de
// escritura. Sale del propio catálogo, así que marcar el hijo con
// `escribir: true` es lo único que hay que hacer para partir un módulo en dos.
const CLAVE_ESCRIBIR = new Map();
CATALOGO.forEach(g => g.items.forEach(i =>
  (i.hijos || []).forEach(h => { if (h.escribir) CLAVE_ESCRIBIR.set(i.clave, h.clave); })));

// HEAD y OPTIONS van con GET a propósito: ninguno cambia nada, y OPTIONS lo
// manda el navegador solo.
const SOLO_LEE = new Set(['GET', 'HEAD', 'OPTIONS']);

// Todas las claves, aplanadas y de la más larga a la más corta (para que en el
// control de acceso mande el prefijo más específico).
const CLAVES = [];
CATALOGO.forEach(g => g.items.forEach(i => {
  CLAVES.push(i.clave);
  (i.hijos || []).forEach(h => CLAVES.push(h.clave));
}));
CLAVES.sort((a, b) => b.length - a.length);
const ES_CLAVE = new Set(CLAVES);

/**
 * La clave del catálogo que gobierna esta ruta (la más específica), o null si es
 * libre.
 *
 * EL MÉTODO IMPORTA en los módulos partidos en mirar/tocar: un GET a
 * /planificador pide '/planificador' y un POST pide '/planificador/editar'. Así
 * el candado no depende de acordarse de apuntar cada endpoint nuevo en una
 * lista — se cierra solo.
 *
 * La tabla explícita (`RUTA_A_CLAVE`) manda por encima de todo esto: lo que
 * está ahí apuntado se resuelve tal cual, mire lo que mire el método. Es la
 * puerta de atrás para los casos que no son lo que parecen, como la bandeja de
 * tickets que cuelga del planificador.
 */
function claveDeRuta(path, metodo) {
  // En minúsculas: Express casa las rutas sin mirar mayúsculas, y la clave tiene
  // que salir igual para '/control/Reportes' que para '/control/reportes'. Y con
  // las barras repetidas en una: Express también casa '/control//reportes'.
  let p = String(path || '').toLowerCase().replace(/\/{2,}/g, '/');
  const seg = '/' + (p.split('/')[1] || '');
  if (ALIAS[seg]) p = ALIAS[seg] + p.slice(seg.length);
  // UN MÓDULO DE LAS DOS SEDES (db/331, 16/12/2026): `/barcelona/inspecciones`
  // es el módulo `/inspecciones`, con sus llaves de mirar Y de escribir. Las
  // líneas de RUTA_A_CLAVE de abajo devuelven la clave sin más (el POST no pide
  // la de escribir); esto no: sigue el camino de siempre con la ruta de Madrid.
  const deMadrid = sedes.rutaDeMadrid(p);
  if (deMadrid) p = deMadrid;
  for (const [ruta, clave] of RUTA_A_CLAVE) {
    if (p === ruta || p.startsWith(ruta)) return clave;
  }
  const lee = SOLO_LEE.has(String(metodo || 'GET').toUpperCase());
  for (const c of CLAVES) {
    if (p === c || p.startsWith(c + '/')) {
      const escribir = CLAVE_ESCRIBIR.get(c);
      return escribir && !lee ? escribir : c;
    }
  }
  return null;
}

// ── Los permisos típicos de cada rol (la semilla, el reparto de siempre) ─────
// Lo marcado `manual` NO entra (25/11/2026): «no la reparte ningún rol: se da
// persona a persona». Hasta ahora el grupo entero se sembraba igual, y un
// usuario nuevo de oficina se habría llevado las Ausencias (datos de salud).
const G = nombre => {
  const g = CATALOGO.find(x => x.grupo === nombre);
  const out = [];
  (g ? g.items : []).filter(i => !i.manual).forEach(i => {
    out.push(i.clave);
    (i.hijos || []).filter(h => !h.manual).forEach(h => out.push(h.clave));
  });
  return out;
};
// Todas las claves del catálogo, para los roles que las llevan todas. Las
// marcadas `manual` NO entran ni aquí: son las que se dan una a una.
const TODO = () => CATALOGO.flatMap(g =>
  g.items.filter(i => !i.manual).flatMap(i => [i.clave, ...(i.hijos || []).filter(h => !h.manual).map(h => h.clave)]));

/**
 * Con qué se ESTRENA cada rol. No es lo que puede ver para siempre: en cuanto
 * el usuario existe, el permiso real es el suyo y se afina uno a uno en
 * /usuarios. Esto solo evita que entre a una pantalla vacía el primer día.
 *
 * La regla al repartir: cada uno con lo SUYO y nada más. Es más fácil añadirle
 * un módulo a quien lo pide que enterarse de que lleva un año viendo las
 * nóminas de los demás.
 */
function semillaDeRol(rol) {
  switch (rol) {
    // --- los de siempre ---
    case 'oficina': return [...G('General'), ...G('Contratación'), ...G('RRHH'), '/visibilidad'];
    // '/bitacora/justificar' va suelto y no por el grupo: Tráfico es quien
    // justifica de siempre, pero el grupo 'Aprobaciones' lleva además la
    // pantalla de aprobación, y esa la reparte el jefe a mano.
    case 'trafico': return [...G('General'), ...G('Tráfico'), ...G('Taller'), ...G('Operaciones'), '/bitacora/justificar']
      .filter(c => c !== '/documentos');

    // --- tráfico, en dos alturas ---
    // El jefe lleva su área entera y además ve el negocio; el gestor hace el
    // día a día y no entra ni en documentos ni en sanciones, que son de quien
    // manda.
    case 'jefe_trafico': return [...G('General'), ...G('Tráfico'), ...G('Taller'), ...G('Operaciones'), '/bi']
      .filter(c => c !== '/documentos');
    case 'gestor_trafico': return [
      '/inicio', '/pendientes', '/bitacora', '/plantilla',
      ...G('Tráfico'), ...G('Taller'), '/callcenter',
    ];

    // El taller vive en los coches. Nada de personas más allá de saber quién
    // lleva cada uno.
    case 'taller': return ['/pendientes', '/vehiculos', '/vehiculos/piezas', '/conductores',
      '/operaciones', '/operaciones/auditoria', '/control/km'];

    // Quien recluta necesita el embudo entero y ver la plantilla para saber
    // qué hueco está tapando. Las nóminas y las fichas sensibles, no.
    case 'reclutador': return ['/pendientes', '/plantilla', '/documentos',
      ...G('Contratación'), '/cobertura'];

    // Administración es el papel y el dinero: contratos, nóminas, convenio.
    // No planifica ni ve el directo.
    case 'administracion': return ['/inicio', '/pendientes', '/plantilla', '/documentos', '/bitacora',
      '/rrhh', '/administracion', '/ticketera', '/reportes', '/nominas', '/convenio', '/ett', '/vacaciones'];

    // Operaciones es el control de lo que pasa en la calle.
    case 'operaciones': return [...G('General'), ...G('Operaciones'), ...G('Taller'),
      '/control', '/control/historico', '/control/km', '/control/reportes', '/visibilidad',
      '/mapa', '/bitacora']
      .filter(c => c !== '/documentos');

    // Dirección lo ve TODO, pero por la matriz y no por `acceso_total`: así se
    // ve en /usuarios lo que alcanza y se le puede quitar algo sin tocar código.
    case 'gerencia':
    case 'directiva': return TODO();

    default: return [];   // superadmin/desarrollador: acceso total, sin filas
  }
}

// ── Lectura con caché (el control de acceso corre en cada petición) ──────────
const TTL = 60 * 1000;
const cache = new Map();   // usuario_id -> { claves:Set, ts }

async function clavesDe(usuarioId) {
  const id = Number(usuarioId);
  if (!Number.isInteger(id) || id <= 0) return new Set();
  const hit = cache.get(id);
  if (hit && Date.now() - hit.ts < TTL) return hit.claves;
  const r = await db.consulta('SELECT clave FROM usuario_permiso WHERE usuario_id = $1', [id]);
  const claves = new Set(r.rows.map(x => x.clave));
  cache.set(id, { claves, ts: Date.now() });
  return claves;
}
const invalidar = usuarioId => cache.delete(Number(usuarioId));

/** Reemplaza los permisos de un usuario por esta lista (solo claves del catálogo). */
async function guardar(usuarioId, claves, { usuarioMod } = {}) {
  const id = Number(usuarioId);
  if (!Number.isInteger(id) || id <= 0) throw new Error('Falta el usuario');
  const limpias = [...new Set((claves || []).filter(c => ES_CLAVE.has(c)))];
  try {
    await db.transaccion(async cli => {
      await cli.query('DELETE FROM usuario_permiso WHERE usuario_id = $1', [id]);
      for (const c of limpias) {
        await cli.query(
          'INSERT INTO usuario_permiso (usuario_id, clave, usuario_mod) VALUES ($1, $2, $3)',
          [id, c, usuarioMod || null]);
      }
    });
  } catch (e) {
    // Una llave de una sola persona que ya tiene otra (db/159). Se dice quién,
    // que es lo que hace falta para arreglarlo.
    const UNA_PERSONA = {
      uq_permiso_fichaje_revisar: { clave: '/fichaje/revisar', que: 'La llave de aprobar los fichajes' },
      uq_permiso_usuarios: { clave: '/usuarios', que: 'La llave de Usuarios y permisos' },
      uq_permiso_vacaciones_aprobar: { clave: '/vacaciones/aprobar', que: 'La llave de aprobar las vacaciones' },
    };
    const una = e.code === '23505' && UNA_PERSONA[e.constraint];
    if (una) {
      const r = await db.consulta(`
        SELECT btrim(u.nombre || ' ' || COALESCE(u.apellidos, '')) AS quien
          FROM usuario_permiso p JOIN usuario u ON u.id = p.usuario_id
         WHERE p.clave = $1 LIMIT 1`, [una.clave]);
      const q = r.rows[0] ? r.rows[0].quien : 'otra persona';
      throw new Error(una.que + ' solo la puede tener una persona, ' +
        'y ya la tiene ' + q + '. Quítasela primero y luego dásela a quien quieras. No se ha guardado nada.');
    }
    throw e;
  }
  invalidar(id);
  return { claves: limpias };
}

/** Siembra los permisos del rol si el usuario aún no tiene NINGUNO. */
async function sembrar(usuarioId, rol, { usuarioMod, cli } = {}) {
  const q = cli ? cli.query.bind(cli) : db.consulta;
  const hay = await q('SELECT 1 FROM usuario_permiso WHERE usuario_id = $1 LIMIT 1', [usuarioId]);
  if (hay.rows.length) return 0;
  const claves = semillaDeRol(rol);
  for (const c of claves) {
    await q('INSERT INTO usuario_permiso (usuario_id, clave, usuario_mod) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      [usuarioId, c, usuarioMod || null]);
  }
  invalidar(usuarioId);
  return claves.length;
}

module.exports = { CATALOGO, CLAVES, ALIAS, CLAVE_ESCRIBIR, claveDeRuta, semillaDeRol, clavesDe, guardar, sembrar, invalidar };
