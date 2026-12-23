---
tags: [indice, mapa]
actualizado: 2026-09-17
---

# INDICE

El mapa del proyecto. Cada nota cuenta una pieza y enlaza con las de al lado; si te pierdes, vuelve aquí.

> [!tip] Cómo está montado esto
> El **vault es el propio repositorio**, así que las notas están al lado del código que describen y se versionan con él. Viven en `docs/`. La configuración de Obsidian (`.obsidian/`) no se versiona: es de cada ordenador.
>
> Para moverse: `Ctrl+O` busca una nota por nombre, `Ctrl+Shift+F` busca dentro de todas, y la **vista de grafo** enseña cómo se enlazan. Las notas tienen etiquetas (`#modulo`, `#nucleo`, `#integracion`, `#decision`) para filtrar.

## Empezar por aquí

- **[[Telecab]]** — El negocio y la forma en que se trabaja. Sin esto, la mitad de las decisiones del sistema no se entienden.
- **[[Arquitectura]]** — Cómo está organizado el código, qué puede llamar a qué, y cómo se mueve una
- **[[Estado y pendientes]]** — Lo que está abierto hoy. Esta nota se actualiza; si algo de aquí ya está hecho, se borra de aquí y se cuenta donde toque.
- **[[Hoja de ruta]]** — Los 22 desarrollos que pide Ignacio (tablero de tareas, chat, avisos, RR. HH., administración, flota y el informe trimestral por persona), en qué orden, qué del ERP sirve para cada uno y qué falta decidir. Antes de nada, una fase de cimientos.
- **[[Plan RRHH y nominas]]** — El encargo del 25/11/2026 para automatizar RR. HH. y nóminas (nueve módulos, con Diana al frente): qué hay ya, qué falta, los choques con el ERP de hoy, qué hace falta de fuera y las fases. Aún sin construir.

## Referencia de las APIs

Dos documentos anteriores al vault, que siguen siendo la referencia buena y los cita el código:

- **[[API_MAPON]]** — el mapa de la API de Mapon endpoint a endpoint, con lo que sirve y lo que no.
- **[[PLANTILLAS-WHATSAPP]]** — los textos exactos de las plantillas aprobadas por Meta.

## El núcleo — cómo funciona por dentro

- **[[Base de datos]]** — Todo el ERP vive en PostgreSQL (15 o superior).
- **[[Flota viva]]** — El motor que cada cinco minutos pregunta a BOLT quién va en cada coche y en qué estado, y a Mapon dónde está ese coche y cuánto ha rodado.
- **[[El ahora de la flota]]** — La foto única de qué hace cada coche y cada conductor en BOLT ahora mismo: la leen el mapa, En directo e Inicio, se hace una vez y se rehace solo cuando entra algo nuevo. Desde el 28/10/2026, con la lista de conectados de la API v2 de BOLT.
- **[[Ingesta]]** — La única puerta por la que entran datos externos.
- **[[Jornada y turnos]]** — El día operativo no es el día natural: va de las 05:00 a las 05:00 del día siguiente.
- **[[Libro de auditoria]]** — Un solo libro de quién hizo qué, cuándo, desde dónde y por qué (13/11/2026, db/245): lo escribe la base en cada tabla puesta bajo él con `auditoria_vigilar()`, y no se cambia ni se borra.
- **[[Tareas programadas]]** — Las tareas de negocio que el ERP hace solo en su momento (13/11/2026, db/246): una vuelta cada diez minutos, una sola vez por periodo aunque haya dos procesos, y recupera la que se perdió por una caída.
- **[[Tablero de tareas]]** — El lugar único del trabajo pendiente (ítem 1, 16/11/2026, db/251): tareas a mano que aprueba Ignacio, una tarjeta por ticket que asigna él, plazo en días hábiles con aviso al vencer, historia intocable. Entregas 1a (datos, servicio, API), 1b (la pantalla: Mi tablero con arrastrar, equipo, por repartir y lista) y 1c (las colas: J, −J, correcciones de fichaje y vacaciones, ya asignadas y cerradas por su cola, db/252).
- **[[Contadores]]** — Los números del menú y de la barra en una sola petición (16/11/2026, A9): una marca por entrada, la suma por grupo, visibles con el menú plegado y al momento por el tiempo real. Cada módulo registra su fuente.
- **[[Notificaciones al dispositivo]]** — Avisar en el móvil o el ordenador aunque no se tenga el ERP abierto (16/11/2026, A8, db/250): Web Push, «Activar» en Configuración, solo mientras la sesión siga abierta. El ERP, instalable como app.
- **[[Tiempo real]]** — El servidor avisa a las pantallas en cuanto algo cambia (16/11/2026, A7): canales con su permiso, lo perdido al volver, y sondeo cuando no hay directo (en local va por sondeo). `TiempoReal.escuchar`.
- **[[Adjuntos]]** — Un fichero de cualquier cosa, en un solo sitio (13/11/2026, db/249): los bytes en Cloudflare R2, subida por trozos con tope, vídeos por rangos, y solo se abren en la página fotos, PDF, vídeo y audio. Quitar es anular.
- **[[Ficheros importados]]** — Lo que se sube de fuera (gestoría, INSS), en un solo sitio (25/11/2026, db/284): tipo, periodo, huella, estructura detectada, resultado e incidencias, con el original guardado. El mismo fichero no entra dos veces.
- **[[Calendario laboral]]** — Los días y las horas hábiles de la oficina (13/11/2026): un solo servicio para todos los plazos, con los festivos del convenio, los de Madrid capital y el horario de oficina como parámetro.
- **[[Migraciones]]** — El esquema de la Base de datos no se toca a mano: se cambia añadiendo un fichero a db/.
- **[[Sedes]]** — Madrid y Barcelona: qué hay de Barcelona en la base (coches, la empresa de BOLT y sus cuentas, y desde db/319 sus fichas y contratos) y por qué ninguna pantalla de Madrid lo enseña.

## Los módulos — lo que se ve y se usa

- **[[Caja]]** — /caja (ítem 12, db/314, 30/11/2026): cada cobro en mano con quién lo recibió y su comprobante (PDF y portal); el conteo del lunes contra el ERP (recaudado, atesorado y disponible) con firma, testigo y el arqueo mensual; si no cuadra, tarea y aviso urgente.
- **[[Multas]]** — /multas (ítems 10 y 11 de la hoja de ruta, db/313, 30/11/2026): Daiane sube cada multa, el ERP propone el conductor cruzando BOLT, el cuadrante y el fichaje (dudosa en un cambio de turno), con plazos hábiles y aviso; si no se puede identificar, Ignacio la decide o la atribuye por descarte al planificado. Solo constancia, en el expediente del conductor.
- **[[Asistentes de IA]]** — el MCP del ERP en `/mcp` (14/12/2026, db/327): cada persona conecta Claude Code o Codex con SU usuario por OAuth («Permitir» en /ia/autorizar, llave `/ia`), y la IA ve lo que esa persona ve, con sus llaves. Etapa 1 de solo lectura (18 herramientas); escribir vendrá con el permiso de la pantalla Y una confirmación humana. La conexión no caduca; se desconecta en Configuración.
- **[[Quien tenia el coche]]** — /quien-tenia-el-coche (02/12/2026): una matrícula, un día y una hora, y lo que dice cada fuente: BOLT, el cuadrante y si los planificados estaban en el bot, los turnos del bot, las puertas y el motor, Mapon en el momento, repostajes y excesos; la propuesta de Multas, lo último que se sabe antes y el justificante en PDF. Llave propia.
- **[[Administracion]]** — Hoy este módulo es, en la práctica, recaudación: el dinero que el conductor debe a la casa. Desde el 16/10/2026 también lo que pagan por transferencia, con su ID (db/208).
- **[[Banco de KM]]** — Los km fuera de BOLT de cada conductor en la semana contra su límite (17,5 km por día que le toca o que sale), y de quién son los de cada matrícula.
- **[[Auditoria de flota]]** — Compara los kilómetros que hizo el coche con lo que ese coche facturó en BOLT, y reparte cada metro según en qué estado estaba el conductor cuando lo recorrió.
- **[[Bitacora]]** — El calendario de la plantilla: qué hizo cada persona cada día —cuántas horas, si libró, si estaba de vacaciones o de baja, si hay una J puesta—.
- **[[Portal de conductores]]** — conductorestelecab.es (19/10/2026): cada conductor ve desde el móvil sus turnos de hoy a 7 días y su puntuación semana a semana. Entra con su DNI y un código que le llega al email.
- **[[Calificacion de conductores]]** — Una letra por conductor y periodo. Es lo que Tráfico ve al lado del nombre —*"Juan Manuel Akieme (9,4 h · A)"*— en el planificador, en el cockpit, en las campañas y en el reporte de…
- **[[Inicio]]** — La pantalla de entrada, que no se bloquea nunca. Desde el 23/10/2026, arriba y en grande las horas del mes contra su meta (con una barra por día) y las del turno en curso, día o noche; luego el turno anterior y la jornada pasada; los kilómetros y el resto, debajo. Todo sale de Visibilidad.
- **[[Conductores]]** — Quién trabaja aquí y en qué condiciones: la ficha de la persona, su contrato, sus papeles y su cuenta de BOLT.
- **[[Control Alertas]] · [[Control Coches sin cuadrante]]** — /alertas es la vigilancia de las franjas críticas: cuando un conductor se pasa de la raya, un WhatsApp a los controladores elegidos.
- **[[Mapa de flota]]** — PILOTO: dónde está cada coche y si hay alguien dando servicio, en la misma pantalla. Lo que se busca es el rojo: rueda y nadie conectado.
- **[[Control En directo]]** — El cockpit de tráfico: el plan del cuadrante fundido con lo que rueda ahora mismo, para contestar una sola pregunta — a quién hay que llamar.
- **[[Control Reportes]]** — /control/reportes es solo descargables: cada tarjeta baja un Excel o un PDF y nada se mira en pantalla.
- **[[Control]]** — Control es el puesto de tráfico del ERP: quién tenía que salir, quién salió, a quién se llamó y qué contestó.
- **[[Documentos]]** — El archivo documental de la empresa. Sustituye a tener los papeles en el ordenador de alguien: el índice vive en PostgreSQL y los bytes en Drive. Está en modules/Documentos/.
- **[[Fichaje]]** — Bajo el mismo nombre hay dos cosas distintas, y conviene no mezclarlas:
- **[[Ciclo de bloqueo de motor]]** — /bloqueo-motor: los coches que bloquean los conductores al terminar, en qué punto está cada uno y el botón de soltar el que se queda en el taller. El sistema no bloquea nada por su cuenta.
- **[[Nominas]]** — La compensación variable del mes: lo que se suma al recibo por encima del sueldo base — nocturnas, propinas, peajes y el MBO (por horas extra o por facturación). Solo plantilla propia (la ETT, en su parte); cada J con sus horas, vacaciones y permisos para el objetivo y utilización 75/85 desde el 16/10/2026. Y la **nómina base** (horas × 8,16 € con tope, del 26 al 25): nómina entera = base + variables.
- **[[Operaciones]]** — Qué hace la flota cuando nadie mira: los avisos del coche, los kilómetros que no cuadran, quién corre de más y el calendario de lo que de verdad pasó cada día.
- **[[Barcelona]]** — La sede de Barcelona: se elige en el login. Su planificador (conductores de BOLT en matrículas de BOLT, de día o de noche, fijo hasta que se cambia; desde el 06/11/2026 el de Madrid, con zonas, libranzas, promedio, los correturnos como casillas del cuadrante y exportar a Excel), su reporte de horas y su Visibilidad, con sus datos aparte de Madrid. Y desde el 02/12/2026 (db/319), su **Plantilla**: fichas con el contrato aparte del de Madrid (propia o ETT Gi Group, alta, baja con causa, fechas de BOLT «por confirmar»), que Madrid no ve, y el importador del Excel de altas de RR. HH. con previa. Y (db/320) su **Selección** y su **ETT**: las de Madrid con la sede de Barcelona, que al dar de alta abren el contrato de allí. Desde el 21/12/2026, su **Control** («En directo», la llamada, el «No saldrá» y el Histórico con Excel y PDF) y su **Call Center**, solo para ver y analizar. Desde el 23/12/2026, las **situaciones** de cada persona (vacaciones, bajas, permisos) y de cada coche (taller, siniestro…), y el planificador avisa de a quién hay que cambiar.
- **[[Planificacion]]** — Quién conduce qué coche, qué día y en qué turno. Empieza por las cinco bases, y los cuadrantes de cada una salen de mejor a peor (el iceberg).
- **[[Organizacion]]** — /organizacion (13/11/2026, db/248; por puestos desde db/255, 17/11/2026): cada persona tiene un puesto, y de él le vienen su área, su superior y sus funciones —quién aprueba, a quién le llega cada tarea—; si alguien se va, quien ocupe su puesto lo hereda. Lo de a mano va encima. Una función no es una llave.
- **[[Parametros]]** — /parametros (13/11/2026): los números de las reglas de la hoja de ruta (plazos, topes, días del mes) y el horario de la oficina, con su historia intocable. Ignacio y el desarrollador.
- **[[Vacaciones de la oficina]]** — Las de la gente de la oficina (`/mis-vacaciones`, db/263): 1,84 cada mes completo (el que va en curso, 0,0846 por día de lunes a viernes) desde la fecha de alta (la pone quien lleva Usuarios); un simulador con sus dos días de libranza que suma lo que aún generará, desde donde se piden; las aprueba quien lleva Usuarios. Cada uno ve las suyas.
- **[[Vacaciones]]** — El saldo de vacaciones de cada conductor: 0,0821 días por día natural desde el alta (o desde el 01/01/2026; hasta el 19/10/2026, el 01/01/2025), + festivos trabajados más de 6 h, − vacaciones y permisos. Debajo de cada nombre, y en la ficha de dónde sale. Desde el 16/10/2026, solo plantilla propia, y quien las aprueba cambia las fechas de las ya aprobadas solo a futuro (también en Plantilla) y sin soltarlas de su ticket.
- **[[Ausencias]]** — /ausencias (módulo 1 del plan de RR. HH., db/289): las «Ausencias» de la bitácora de la plantilla propia desde el 26/10/2026, que RR. HH. valida (baja médica, permiso, justificada o injustificada: solo esta es absentismo); se reclasifican solas si cae una baja; la tarjeta del día y el % de plantilla de baja.
- **[[Descuentos en nomina]]** — /descuentos (módulo 4.2 del plan de RR. HH., db/298): efectivo (desde Recaudación), km del Banco de KM, siniestros y combustible; nada sin aprobar (llave /descuentos/aprobar); al cerrar el mes, descontado o aplazado con su saldo, y el efectivo saldado en Recaudación.
- **[[Faltas y sanciones]]** — /disciplina (módulo 3 del plan de RR. HH., db/295): las faltas del art. 39; la abre la oficina o la propone el ERP (ausencias injustificadas, reincidencia), la aprueban Ángel, William o Ignacio en la horquilla del convenio, Diana manda la carta por Firmas con plantilla; la suspensión entra en la ficha al firmarse (o no, o caducar).
- **[[SMS certificado]]** — /sms (módulo 9 del plan de RR. HH., db/306): SMS certificados de Mensatek a una persona, a un grupo o a la plantilla, con plantillas y PDF; abren con su DNI; estados por el receptor /mensatek y certificado al expediente; Sanciones y Finiquitos preparan el suyo.
- **[[Comunicados]]** — /comunicados (módulos 6 y 9 del plan de RR. HH., db/305): comunicados a toda la plantilla o a un grupo; Diana prepara, otro aprueba; salen por correo y al portal, donde cada uno pulsa «Lo he leído»; seguimiento que se refresca solo y recordatorios cada 2 días hábiles (3).
- **[[Firmas]]** — /firmas (módulo 6 del plan de RR. HH., db/293): la cola de documentos para firmar por YouTrust (plan de la aplicación, sin API); Diana sube el PDF y aprueba, Claude los manda en su nombre como «Bot telecab» (scripts/firmas/bot.js), y el firmado se adjunta; un finiquito aprobado entra solo.
- **[[Finiquitos]]** — /finiquitos (módulo 7 del plan de RR. HH., db/291): nace al dar la baja (propia → gestoría, ETT → agencia) con vacaciones netas, recaudación pendiente y variables pendientes y su soporte; Diana revisa, Ignacio aprueba y se manda solo por correo; luego, el firmado.
- **[[Gestoria]]** — /gestoria (módulo 8 del plan de RR. HH., db/287): el listado de la gestoría (la proforma de A3NOM, en .xls cifrado, leído sin librerías) cruzado por legajo con la plantilla propia; cada diferencia vive hasta resolverla, el correo de correcciones y la tarjeta de los lunes.
- **[[Informe de jornada]]** — /informe-jornada (módulo 5 del plan de RR. HH., db/288): desde la ficha del conductor, sus horas por rango de fechas en PDF y Excel para el SMAC y los abogados, estricto del convenio, por días naturales, con su huella y su apunte en el libro.
- **[[RRHH]]** — Lo que el convenio VTC obliga a llevar: la jornada de cada trabajador contra su objetivo, el cierre del periodo, la nómina que se manda a la gestoría y el cuadro de absentismo.
- **[[Menos J]]** — La −J (30/10/2026, db/227): constancia de un perjuicio a la empresa («Alex no le dio el coche a tiempo a Carlos»), con motivo y compañero perjudicado; no toca horas, nómina ni letra y se aprueba en /justificantes. Y la auditoría de TODAS las J y −J (db/228): cada cambio, con quién, desde dónde y qué cambió, lo apunta la base y no se borra.
- **[[Sanciones de velocidad]]** — Del exceso que detecta Mapon al aviso de WhatsApp al conductor, y de ahí a un registro que queda.
- **[[Seleccion]]** — Cómo entra alguien a trabajar en Telecab: se abre el hueco, se busca a quien lo llene y se le lleva hasta el alta. Desde db/320, también en Barcelona, con la misma pantalla.
- **[[Ticketera]]** — Lo que pide la gente y qué se hace con ello.
- **[[Usuarios y permisos]]** — Las cuentas del ERP: alta, roles, permisos, contraseñas y entrada al sistema.
- **[[WhatsApp chat]]** — /whatsapp: lo que el bot manda a los conductores y lo que escriben ellos, guardado, con sus fotos, audios y documentos; escribirles gratis con la ventana de 24 h abierta o con una plantilla (de pago) fuera de ella; respuestas rápidas, quién lleva cada conversación y sus llamadas del Call Center en la misma línea.
- **[[Visibilidad]]** — Las horas efectivas de la flota (viaje + espera) contra la meta del mes, en vivo: por día natural y por turno, que no se unifican. Desde el 25/10/2026, las horas por día con su rango (de una semana a toda la historia), «cómo vamos» contra el mes anterior a la misma altura con la previsión de cierre, y «cómo hemos crecido» mes a mes, con la historia de BOLT de antes de julio (db/217).
- **[[Vehiculos]]** — El maestro de coches —alta, ficha, estados, zonas, plazas y el enlace con Mapon—, el mantenimiento por kilómetros y las facturas de taller.
- **[[Proximas incorporaciones]]** — Control (/control/incorporaciones): quién entra mañana, NUEVO o de VACACIONES, con su coche y sus turnos según el planificador; llamarle, mandarle la plantilla de turnos por WhatsApp, ver el texto exacto de «Ver mis turnos» y un guion con el instructivo del bot para los nuevos.
- **[[Cumpleanos]]** — Las tarjetas de cumpleaños en las pantallas de todos (conductores y oficina, en mazo, solo se cierran con la X), la felicitación de Telecab a quien cumple, las felicitaciones entre compañeros de oficina con globos (db/205) y la fila azul en Control.
- **[[Promedio de horas]]** — El promedio h/día de la casa, uno solo para la bitácora, la ficha, la letra, el planificador y los reportes: horas (BOLT de su turno + J aprobadas) ÷ (días que salió + ausencias a 0 h), hasta ayer.
- **[[Coches sin correturnos]]** — Función del coche en el planificador: sin correturnos, cada fijo libra sus días (descanso por turno), sus columnas de CT no se enseñan y no se pueden agregar personas en ellas; sigue pudiendo estar en un cuadrante. db/203.
- **[[Informe de salidas]]** — El PDF del Histórico de Control, para dirección: un turno (día, noche o el día completo) en una hoja, con quién salió, quién avisó, quién faltó sin avisar y qué le dijo a Control, y los coches sin conductor. Se puede sacar con el turno en marcha.
- **[[Citas del taller]]** — El Excel de citas del taller, en Mantenimientos: cada cita con quien lleva el coche ese día según el planificador, el aviso por WhatsApp dos días antes (con «Confirmo» / «No puedo ir») y la llamada de Control para confirmarla (/control/citas-taller). Solo coches de Madrid.
- **[[Combustible]]** — /combustible (22/10/2026): los repostajes con la tarjeta DNI & GO de Ballenoil, leídos solos del correo de datos@telecab.es (INBOX y Spam, en solo lectura, cada 10 min, con la firma DKIM de cada correo comprobada). Cada uno con su coche y su sede (Madrid y Barcelona), la persona de la tarjeta y quién llevaba el coche en BOLT a esa hora; los que no se entienden se guardan con el motivo. Y Petroprix por Excel (23/10/2026, db/215): «Importar Excel» sube el de su web, sin duplicar, y cada repostaje dice quién llevaba el coche en BOLT y en el bot de WhatsApp. Y la auditoría con Mapon (db/213): a cuántos metros de su gasolinera estaba el coche y cuánto le falta a lo que subió el aforador para llegar a lo pagado (subir de más no cuenta), con el nivel 15 minutos antes y 30 minutos después de la hora del repostaje (db/216); la fila se pinta con el peor de los dos. Las malas lecturas de Mapon (26/10/2026, db/218): una parada abierta o desmentida por el propio Mapon no es un sitio, y la hora repetida del cambio de hora se prueba en las dos. Y las cargas raras (ítem 13, db/316, 01/12/2026): de las de Madrid, solo las que no cuadran (conductor de baja, urgente; coche lejos, faltan litros o fuera de turno) avisan a quien las revisa, que dice si es justificada, a investigar o para descontar.
- **[[Inventario y mantenimientos]]** — El inventario del taller (recambios de Hergar: sumar, poner en un coche, ajustar) y los mantenimientos con sus piezas, leídos de las facturas de Discom e iPark; la ficha del coche los lista uno por uno.
- **[[Inspeccion de vehiculos]]** — Primer submódulo de taller: la última inspección de cada coche (16 elementos, ITV, pegatinas VTC, resultado), su historial y el importador del Excel del taller.
- **[[Revision de fotos]]** — /revision-fotos (db/282-283): cada lote de fotos del portal (las cinco al dejar el coche) contra el anterior del mismo coche, foto a foto y tipo Tinder: aprobada, con daños o imagen no válida (del conductor del lote nuevo). Las que son prueba no se borran a los 20 días.

## Las integraciones — lo que viene de fuera

- **[[BOLT]]** — BOLT es el operador con el que trabaja la flota, y su API —el *Fleet Integration Gateway*— es la que dice quién conduce, en qué estado está y cuánto ha facturado.
- **[[Correo]]** — El correo es el canal con la oficina y con fuera, lo contrario de WhatsApp, que es el canal con los conductores.
- **[[Google Drive y Sheets]]** — Google fue el sitio donde vivía el ERP entero: los datos en hojas de cálculo y los papeles en Drive.
- **[[Mapon]]** — Mapon es el GPS de la flota: ~144 turismos con equipo instalado.
- **[[WhatsApp]]** — WhatsApp es el canal con los conductores. No usan la app de Mapon ni entran al ERP: lo que se les dice y lo que piden pasa por aquí. Son dos cosas distintas montadas sobre el mismo número:

## Las decisiones — por qué es así y no de otra forma

- **[[Corte de tramos]]** — Hasta dónde cuentan los kilómetros de un tramo de BOLT.
- **[[Historial de decisiones]]** — Las decisiones que explican por qué el sistema es como es.
- **[[Km por odometro CAN]]** — Desde el 17/09/2026 los kilómetros del sistema salen del odómetro del propio coche —el número del cuadro, leído del bus CAN— y no de la estimación que hace el GPS uniendo puntos.

## Cómo se trabaja aquí

- **[[Comprobadores]]** — Los scripts `scripts/comprobar-*.js`, que revisan el código o miran la copia de producción y salen con 1 si hay algo que arreglar.
- **[[Pruebas automáticas]]** — `npm test` (13/11/2026): un test por criterio de aceptación, contra una base sintética sin datos de personas que se rehace con `npm run pruebas:base`.
- **[[Entorno de pruebas local]]** — El ERP y el portal en el PC, contra una copia de producción, con los correos encerrados en un buzón falso (19/10/2026).
- **[[Glosario]]** — El vocabulario de la casa. Son palabras que en este ERP significan una cosa
- **[[Reglas de la casa]] · [[Componentes de la casa]]** — Lo que se respeta sí o sí en este repositorio.
- **[[Identidad visual]]** — **Telecab V3** desde el 16/11/2026: azul vivo sobre azul marino (o blanco limpio en claro), estados con el color entero, Plus Jakarta Sans, temas con otro acento, menú con el elegido relleno y el acceso partido en dos con el Corolla de noche. Sin emojis; la marca en SVG y la carga animada que sigue al tema.
- **[[Novedades]]** — La ventana que avisa de cada versión (una vez por persona, db/253): lo nuevo y lo que ya tiene cada uno según su menú, y un recorrido guiado opcional (`Recorrido`, pieza global). V3, 16/11/2026.
- **[[Avisos]]** — Los avisos entre módulos (ítem 3, db/254): van a un área de Organización, cada uno lee los suyos y resolver es de todos; la campana es su bandeja. El primero: cada cita del taller avisa a Control.
- **[[Chat]]** — El chat interno (ítem 2, db/256, db/257, db/259 y db/260): canales públicos y privados, mensajes directos, hilos y menciones, al momento y con sus no leídos; ficheros, reacciones, editar y anular, fijar y guardar, formato, vista previa de enlaces y convertir un mensaje en tarea. Entregas 2a y 2b, y la 2d: la migración de Slack (db/259 y db/260, `/chat/slack`, solo el desarrollador): Slack se lee fuera, mensaje a mensaje, y se sube; trae los canales, los directos de Ignacio, sus hilos, reacciones y ficheros y la gente de cada privado, sin avisar a nadie. Búsqueda y «no molestar», en la 2c.
- **[[Trampas conocidas]]** — Lo que ya costó tiempo, con su cifra y su remedio.
- **[[Seguridad]]** — Cómo se prueba la seguridad (laboratorio Kali aislado) y el endurecimiento que lleva puesto.

---

## Cómo se mantiene

- Cuando una decisión explique **por qué** algo es como es, se escribe su nota en `docs/decisiones/` y se enlaza desde [[Historial de decisiones]].
- Lo que está a medias no va aquí: va a [[Estado y pendientes]], que se **actualiza**, no se acumula.
- Los nombres de fichero llevan espacios, no guiones, para que los enlaces entre notas resuelvan solos.
- Si una nota y el código se contradicen, manda el código — y se corrige la nota en el mismo rato.
