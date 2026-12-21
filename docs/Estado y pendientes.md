---
tags: [estado, pendientes]
actualizado: 2026-12-21
---

# Estado y pendientes

Lo que está abierto **hoy**. Esta nota se actualiza; si algo de aquí ya está hecho, se borra de aquí y se cuenta donde toque.

- **Aplicar `db/331`** (16/12/2026), después de desplegar: las vistas comunes de las sedes (`v_empleo`, `v_cuenta_persona`, `v_state_log`, `v_pedido`). Solo crea vistas; no cambia ningún dato y hoy no las lee ninguna pantalla. Es el cimiento de [[Sedes#Barcelona con los módulos de Madrid (16/12/2026, db/331)]].
- **Aplicar `db/335`** (21/12/2026), después de desplegar: la columna `sede` en `llamada_seguimiento` y `control_no_sale`, para el Control de Barcelona, y el «No saldrá» vigente pasa a ser uno por persona, jornada y sede (`uq_no_sale_vigente_sede`). Todas las filas que hay quedan de Madrid. Hasta aplicarla, Madrid sigue igual y el Control de Barcelona se ve, pero al apuntar dice «Falta aplicar db/335». Después, comprobar en producción las filas de hoy de `/barcelona/control` contra las plazas del planificador, y que las cuentas de llamadas de Madrid no se mueven. Ver [[Barcelona#Control (`/barcelona/control`, 21/12/2026)]].
- **Control de Barcelona, pendiente** (21/12/2026): visto en el entorno local a 1529×729 y 1280×593, con la llamada, el «No saldrá» y el historial; falta que se pruebe en producción con los datos de verdad. Y enlazar en la Plantilla las cuentas de BOLT sin ficha (5 de las 24 plazas de hoy: salen, pero sin llamada ni «No saldrá»).
- **Barcelona con los módulos de Madrid** (plan del 16/12/2026): hechas la Inspección de vehículos y la primera versión del Control (21/12/2026). Siguen, en este orden: el resto de flota y taller (facturas de taller, alertas Mapon, mapa, multas y ¿Quién tenía el coche?), el portal y el bot, RR. HH. (con el convenio de Barcelona, que es otro) y el resto de control (histórico, alertas, cobertura, Call Center, Banco de KM).
- **Aplicar `db/328`** (15/12/2026), después de desplegar: las propuestas y los ficheros de la IA ([[Asistentes de IA#Cómo cambia cosas la IA]]). Hasta aplicarla, las herramientas que cambian algo fallan al prepararse y «Cambios de la IA» no carga; leer sigue igual. `db/327` ya está aplicada (14/12).
- **Aplicar `db/326`** (11/12/2026): 51 facturas de taller nuevas leídas de los PDF (iPark de octubre y noviembre, 42 de CABS Atelier, 6 de Discom y una de Hergar), con sus mantenimientos y piezas; 44 reparaciones se enlazan al apunte a mano que ya tenían. Las que ya estaban no se tocan. Después, en Facturas, «Subir PDFs» con la carpeta «Facturas de taller para subir (db-326)» de Descargas: cada fichero casa con su factura por el nombre. Ver la cabecera de `db/326`.
- **Aplicar `db/325`** (11/12/2026), después de desplegar: la situación «Baja por paternidad o maternidad», su letra «N» en la Bitácora y su asiento del convenio. Pasa las seis paternidades que estaban apuntadas como permiso o baja médica (fichas 23, 322, 99 y 317). Hasta aplicarla nadie la puede elegir, y el código funciona igual que antes. Ver [[Ausencias#La baja por paternidad o maternidad (11/12/2026, db/325)]].
- **Aplicar `db/324`** (10/12/2026), después de desplegar: Recaudación cierra cada quincena con el informe «Ingresos por conductor» de Bolt Fleet (botón «Cerrar con Bolt Fleet», en Madrid y en Barcelona). Hasta aplicarla, la vista previa funciona pero confirmar da error, y todo sigue como antes. La primera quincena para subir: **1–15 dic 2026, a partir del 16/12**. Ver [[Administracion#La quincena se cierra con el informe de Bolt Fleet (10/12/2026, db/324)]].
- `db/323` la aplicó Camilo el 04/12/2026; las de antes, comprobadas en producción ese día.

- **`db/280`, ya aplicada** (comprobado el 04/12/2026; queda lo de después) (24/11/2026): el conductor de pruebas. Después, en Plantilla, a la ficha «… (PRUEBAS)»: tu teléfono, tu email y, como número de documento, el teléfono. Ver [[Portal de conductores#El conductor de pruebas (24/11/2026, db/280)]].
- **`db/279`, ya aplicada** (comprobado el 04/12/2026; queda lo de después) (24/11/2026): la situación «Libranza excepcional». Después, Laura pasa las vacaciones de Tarik Lajane Aamara (ficha 113, del 30/10 al 04/11) a libranza excepcional desde Vacaciones → su ficha → «Corregir», con el motivo. Ver [[Vacaciones#Corregir las que ya pasaron, auditado (24/11/2026, db/279)]].

## Decisiones que esperan a Ricardo

- **Los ocho avisos de km mal mandados.** Salieron con números inflados por el fallo del corte de tramos ([[Corte de tramos]]). Afectan a Alvaro Apezteguia (×3), Macilon Dos Santos (×2), Edison Roman Vera y David A. Ibarra (×2). Falta decidir si se marcan como anulados en el libro o se dejan con una nota.
- **La fuente de km de la alerta de WhatsApp.** La alerta sigue midiendo con el GPS mientras las pantallas ya miden con el odómetro ([[Km por odometro CAN]]), así que puede quedarse un 4 % por debajo de lo que enseña Control. Pasarla al odómetro es un cambio pequeño, pero **sube cuántas veces salta**, y el umbral está calibrado sobre cifras de GPS. Es una decisión de negocio, no técnica.
- **Recaudación y cuentas fantasma.** Si alguien cobró en efectivo con una cuenta prestada, la deuda sigue colgada de la cuenta, no de la persona. Es dinero: lo decide Ricardo.
- **15,5 h fuera de las ventanas de cuenta fantasma de William**, sobre todo el 11/09 (6,8 h) y el 14/09 (6,5 h) en la cuenta de Óscar Javier Alvarez. Caen en el hueco entre sus dos enlaces.

## Barcelona: Plantilla, Selección y ETT (02/12/2026)

- **db/319 aplicada** el 02/12/2026: 83 fichas nuevas y 4 enlaces; 31 de alta y 54 de baja, todos con las fechas «por confirmar» ([[Barcelona]], «La Plantilla»).
- **Falta importar el Excel de altas** en Barcelona → Plantilla → «Importar Excel de altas». Es el que está en `Scripts de análisis/altas-barcelona/`, fuera del repositorio. No trae fechas de alta: se queda la de BOLT, «por confirmar» (02/12, tarde). La previa contra producción da 11 filas que cambian y 0 errores. Avisa de lo que RR. HH. tiene que revisar:
  - un IBAN que no pasa el dígito de control (le falta una cifra, también en el Excel de RR. HH.);
  - un teléfono distinto del de la ficha.
- **Después, «Subir documentos»** con los 34 ficheros de `Scripts de análisis/altas-barcelona/documentos-para-subir/`. Casan por el DNI, así que va **después** del Excel ([[Barcelona]], «Los documentos de la ficha»).
- **Las fechas por confirmar** (79 después del Excel) son de BOLT: las confirma o corrige RR. HH. desde la ficha. Lo mismo con los datos que faltan: de las 72 fichas que solo salieron de BOLT se tiene el nombre, el teléfono y el correo.
- **Las fichas ya reciben datos como las de Madrid** (02/12/2026): qué le falta a cada una (columna, tarjeta y filtro; la regla de Madrid sin el legajo), las fechas del carné en «Datos personales», corregir un documento, la foto, la ficha de alta en PDF, «Pasar a propia», el historial de cambios y el Excel de la lista con los datos personales ([[Barcelona]], «Las fichas, como las de Madrid»). Siguen fuera: vacaciones, ausencias, nómina, gestoría (y con ella el legajo) y el expediente de RR. HH.
- **Fase 2 hecha: Selección y ETT de Barcelona** (db/320, aplicada el 02/12/2026 a las 13:07). En /barcelona/seleccion y /barcelona/ett, con las llaves de Madrid ([[Barcelona]], «Selección y ETT»).
- **Quien tuvo ficha en Madrid no entra por la Selección de Barcelona**: se le dice que es de Madrid. Darle un contrato de Barcelona a una ficha de Madrid todavía no tiene pantalla.
- Fuera, por ahora: nóminas, gestoría y portal de Barcelona.

## Visibilidad: los gráficos nuevos (25/10/2026)

- **Desplegar y aplicar `db/217`** desde `/migraciones`. Sin ella todo funciona y la pantalla lo dice, pero «1 año», «Todo» y «Cómo hemos crecido» empiezan en julio (con ella, en enero). Ver [[Visibilidad#Las fotos diarias]].
- **Mirarlo en producción con los datos de hoy**: en la copia local (del 23/10, sin crons) los tramos abiertos de `fv_tramo` siguen creciendo hasta «ahora», así que hoy y el 24/10 salen inflados (unas 1.000-1.200 h) y la previsión de octubre sale algo distinta de la de producción.
- **El ritmo de la meta usa la meta de hoy para todos los meses** (30.000 h ÷ los días de cada mes): no hay meta guardada por mes. Si se quiere comparar cada mes con la suya, haría falta guardarla por mes en la configuración (una decisión de Camilo).
- **El 01/07/2026 se queda a medias para siempre** (498,8 h; `fv_tramo` empieza ese día a las 02:02, y el CHECK de db/217 no deja que el histórico lo cubra). Baja un poco la media de julio. Camilo decide si se deja como límite conocido (así está apuntado) o si se hace una excepción de ese día. Ver [[Visibilidad#Lo que hay que saber de la historia de antes de julio]].
- **A julio de producción le faltan las horas del 3035LTX** (unas 560 h, un 2,3 % del mes): sus tramos empiezan el 01/08. Se arregla rehaciendo el backfill de julio y `backfillMes(2026, 7)` en producción; no se ha tocado.
- **Traer el final de 2025, o no**: BOLT borra un día más cada día (lo más antiguo que guarda hoy es el 26/06/2025). Para que «1 año» esté entero, del 26/10 al 31/12/2025 (unas 350 peticiones); para todo, del 26/06 (unas 900).
- **Confirmar qué pasó desde el 06/05**: la empresa 143626 cae en BOLT a una décima parte (en estados y en pedidos). En «Cómo hemos crecido» se ve como un bache real.
- **No regenerar `db/217`**: cambiaría su huella y en local saldría como «modificada».
- **Octubre va 35 h por encima del crítico** (a día 24, en producción): para llegar a las 30.000 h hacen falta 1.163 h/día los siete días que quedan, prácticamente la capacidad entera (16 h × 73 coches = 1.168). La previsión al ritmo de la última semana es de unas 28.800 h, el 96 % de la meta.

## Bloqueo de motor: todos dentro y el cierre de las 14 h (26/10/2026)

- **Desplegar y aplicar `db/219`** desde `/migraciones`. Enciende el bloqueo a los 12 que llevan un coche del planificador sin él (los 68 coches quedan dentro) y activa el cierre de las 14 h con el coche delante: detenido, cierra y bloquea; en marcha, pregunta por WhatsApp si sigue en el coche. Sin ella, el cierre es el de siempre. Ver [[Ciclo de bloqueo de motor]].
- **Comprobar `FICHAJE_BLOQUEO_MOTOR=1` en Render**: sin ella no se bloquea nada, ni al terminar ni a las 14 h, y el módulo lo dice arriba.
- **Los 2 coches sin relé de corte** (3414JXB y 9985LBC, el 26/10): que los mire el taller. Salen en el ciclo como pendientes.
- **Mirar en el ciclo, los primeros días, la cifra «Pendientes de entrar»** y los turnos auto-cerrados en el libro: el primer cierre de las 14 h con el coche detenido es la prueba de verdad.

## Combustible: Ballenoil por correo, Petroprix por Excel y su auditoría con Mapon (22-23/10/2026)

- **Desplegar y aplicar `db/218`** desde `/migraciones` (26/10/2026, las malas lecturas de Mapon): devuelve a la cola unas 100 filas para auditarlas con las reglas nuevas (la parada desmentida, la abierta y la hora repetida probada en las dos). Mejor antes del **29/10 a las 09:35**, para que las 7 de la hora repetida vuelvan a mirar BOLT con la hora buena. Ver [[Combustible#Las malas lecturas de Mapon (26/10/2026, db/218)]].
- **Las coordenadas del Excel de Petroprix de Camilo no se cargan** (quedan más lejos de las paradas de Mapon que las de db/215). Si quiere las 19 gasolineras que faltan (Barcelona, Toledo, Ávila), una migración nueva con la coordenada comprobada.
- **Avisar a quien lleve los equipos de Mapon** del 1208MJY, el 1090MJY y el 0626MMZ: dejan paradas clavadas mientras el coche anda.

- **Al desplegar la boya con la ventana fija, aplicar `db/216`** desde `/migraciones` (la 215 ya está, desde el 23/10 a las 14:55, con el primer Excel de Petroprix importado). Devuelve a la cola, para medir solo la boya (15 minutos antes y 30 después de la hora del repostaje), todo lo auditado por el código de antes (la versión 2 del detalle): el 23/10 a las 17:18 eran 726 con boya, quedaban 1.052 en la cola y el cron va a unos 360 por hora (acaba hacia las 20:15), así que si se despliega después pueden ser casi los 1.900. Unas 5 horas; mientras, esos enseñan «por auditar» en la boya y las cifras de rojos y amarillos bajan. Lo que el código nuevo audite antes de aplicarla no lo toca. Ver [[Combustible#La boya con la ventana fija (23/10/2026, db/216)]].
- **La primera exportación de Petroprix de después del 25/10** que se solape con otra: mirar que «ya estaban» cuadra y si sale el aviso de «la hora corrida». Ver [[Combustible#Sin duplicados: la clave de cada fila]].
- **Dar la llave** `/combustible` (y `/combustible/leer`: «Leer el buzón ahora», «Auditar ahora», corregir la gasolinera e «Importar Excel») a quien la necesite en `/usuarios`: a los usuarios que ya existen no les llega sola (a propósito: quién ve los repostajes, con nombres, lo decide Camilo).
- **Rojos y casos para Camilo**: el 8997LDK el 23/10 a las 00:05 en Alcalá de Henares (el coche iba por Madrid a 24,2 km, el depósito no subió; la tarjeta era de una persona y BOLT y el bot dicen otra) y el 05/10 a las 00:03, también en Alcalá, y el 02/10 a las 00:06 en Torrejón (el GPS a 12 km, sin salto); el 0524MMZ el 05/10 a las 01:39 (19,81 L y el depósito subió unos 6) y el 03/10 a las 03:30 (17,58 L con 33 en el depósito: no caben), rojos de verdad que la revisión de la ventana fija encontró; los 26 repostajes del 8997LDK de Petroprix con «Vehículo» «-», casi todos de 50 €; el 8512LDS en Benalmádena con el coche en L'Hospitalet; el 6287LBG, de baja desde el 09/09, con cuatro repostajes en octubre; y el 8203LTR, que pagó dos veces en el mismo minuto tres días. Ver [[Combustible#Medido el 23/10/2026: el Excel de Petroprix]].
- **Con el aforador de los Ioniq**, que solo lee cuando cambia, lo gastado entre medias puede ser de muchos km (el 9775LRH: 165): cuadra con lo pagado, pero es una estimación a 4,77 L/100 km, y la ficha lo dice cuando decide más de la mitad de los litros. Y **lleno a ras** (lo que había más lo pagado pasa del techo), la corrección del techo puede quedarse corta: el 9533MMX del 01/10 sale amarillo al 40,7 % con 7,59 L. Los dos, a mirar en el dibujo. Ver [[Combustible#Lo que queda]].
- **Dos equipos de Mapon rotos o sin señal**: el 9521MMX y el 0454MMZ (paradas de horas que no son de verdad). Sus repostajes van sin color por el GPS mientras sigan así.
- **Parla 2 `validada` o `aproximada`**, y **Guadalajara** con Madrid o sin sede: los decide Camilo (una migración nueva en los dos casos).
- **Los turnos del bot que nadie cierra**: de los repostajes en que BOLT y el bot dicen personas distintas, casi todos son de un turno «auto-cerrado» (14 h). Es del [[Fichaje]], no de Combustible, pero aquí se nota.
- **El cambio de hora en BOLT, para los del correo**: la auditoría ya desempata la hora que pasa dos veces (02:00-02:59 del último domingo de octubre) con la llegada del correo; quién llevaba el coche en BOLT, todavía no. Las filas del Excel ya se guardan con su instante decidido. Una hora, una noche al año; la próxima, el 25/10/2026.
- **7 gasolineras de Ballenoil sin coordenadas** (Clot ya las tiene desde db/214, de Camilo): sus repostajes van sin color por el GPS.
- **Lo que la auditoría aún no mira**: los km tecleados contra el odómetro, y `remitente_verificado` (un correo sin la firma de Ballenoil lleva su aviso junto a la fecha, pero no cambia el color).
- **`5369LHJ`, `6450LSR` y `7043LJN`** repostan con la tarjeta y no están dados de alta en Vehículos. `5369LHJ` ya sale de Barcelona por la persona de la tarjeta; los otros dos (provisional y taller), sin sede hasta que se den de alta.

## Sanciones: el desempate de `fv_tramo` (22/10/2026)

`velocidad.repo.quienConducia` y `rutas.kmSinDuenio` (Control) ya desempatan como Combustible. Ver [[Sanciones de velocidad#Dos tramos que empiezan en el mismo segundo (22/10/2026)]]. Lo que queda es de Camilo:

- **Lo ya registrado no se ha tocado.** Medido en producción sobre los 245 excesos con conductor, el empate no cambia el conductor de ninguno, ni el estado. Solo cambia una nota: la de Alessio Pizzuto del 02/10, que sigue avisado. Listado en `Scripts de análisis/sanciones-desempate/excesos-que-cambian.csv`.
- **Lo que sale de paso y no es el empate:**
  - los dos avisados de Adrián Martínez Andía del 07/09 (5912LBZ, época de la API de BOLT) serían hoy `dudoso`. Sus letras de septiembre son A de todos modos;
  - el dudoso de Jesus Barranco Garcia del 02/10 (8997LDK) se habría avisado con los tramos de hoy.

  Decidir si se corrigen en el libro o se dejan como están.

## El portal de conductores (19/10/2026)

- **Las variables, a mes en curso desde la nómina de noviembre de 2026** (02/12/2026; noviembre se pagó del 26/10 al 25/11): `/nominas`, las variables para A3, el finiquito, las extras y el portal van del 26 al 25. El parte de la ETT sigue por mes trabajado. **Para RR. HH.**:
  - volver a «Preparar desde el ERP» las variables de noviembre en /gestoria si se quiere que el ERP guarde lo pagado (hoy son las de octubre entero);
  - «Preparar» otra vez los 24 finiquitos sin aprobar con baja desde el 25/11, para que sus variables salgan con la regla nueva.

  Ver [[Nominas#A mes en curso desde la nómina de noviembre de 2026 (02/12/2026)]].

- **`db/287`, ya aplicada** (comprobado el 04/12/2026; queda lo de después) (25/11/2026): la plantilla de la gestoría (/gestoria, módulo 8). Después: en Parámetros, el «Coste diario estimado de Seguridad Social» y el «Correo de la gestoría»; y subir la proforma de noviembre. Ver [[Gestoria]].
- **`db/286`, ya aplicada** (comprobado el 04/12/2026; queda lo de después) (25/11/2026), después de la 285: los 55 legajos de la proforma de noviembre y la corrección de 3 que no eran de quien dice la gestoría. Quedan dos dudosos para revisar a mano (en [[Plan RRHH y nominas]]).
- **Plan de RR. HH. y nóminas** (25/11/2026): fase 0 empezada (legajo y ficheros importados). Para arrancar hacen falta los archivos de la gestoría y las decisiones de la empresa. Ver [[Plan RRHH y nominas]].
- **Portal: poner el teléfono de Tráfico** (24/11/2026): en Parámetros, «Portal de conductores: teléfono de Tráfico» (nueve cifras). Sin él no sale el botón «Llamar a Tráfico» de los avisos y la Ayuda. Ver [[Portal de conductores#Las 10 heurísticas de Nielsen (24/11/2026)]].
- **Portal: lo que queda para lanzarlo** (24/11/2026): el código está; faltan los 52 conductores en activo sin email o sin DNI (RRHH), mirarlo en un iPhone y, al final, el vídeo. Ver [[Portal de conductores#Lo que queda para lanzarlo (24/11/2026)]].
- **Los dominios están pedidos**: `erptelecab.es` (el ERP) y `conductorestelecab.es` (el portal). Los gestiona otra persona. Cuando estén, hay que añadirlos en Render y pasarle a quien los gestiona los registros DNS que dé Render.
- **Se prueba primero en el PC**, en el [[Entorno de pruebas local]], que ya está montado. El [[Portal de conductores]] funciona ahí entero: DNI, código en el buzón falso, inicio, turnos y puntuación.
- **Al desplegar, aplicar `db/210`** (la puntuación de cada semana) **y `db/211`** (los códigos y las sesiones del portal). La primera pasada de las 12:00 sella todas las semanas desde el 01/09 de golpe. Ver [[Calificacion de conductores#La puntuación de cada semana, para el portal de conductores (19/10/2026, db/210)]].
- **En Render**, cuando estén los dominios: añadirlos al servicio y pasar los registros DNS. `PORTAL_SECRETO` es opcional.
- **51 conductores de alta no tienen email** (47 de la ETT) y **23 no tienen DNI**: sin email no les puede llegar el código para entrar al portal. Es trabajo de RRHH.

## La baja programada y el contrato de Aaron (13/10/2026)

- `db/205`, `db/207`, `db/208` y `db/209` ya están aplicadas (comprobado el 19/10/2026). Falta que cada uno ponga su fecha de nacimiento en Configuración → Mi perfil (db/204).
- **La nómina base no se congela todavía**: se calcula al bajar el Excel. Cuando se cierre el periodo del 26 al 25 habrá que decidir si se guarda como las variables.
- **Al desplegar, la letra cambia a muchos** (15/10/2026): la calificación pasa al modelo 2.2, con el [[Promedio de horas]] de la casa, en la pasada de las 05:40 o de las 12:00. Medido ese día: **37 de 205 cambian de letra** y las D pasan de 9 a 22, porque las libranzas, vacaciones y bajas ya no cuentan como 8 h. También se rehace la letra del mes cerrado (la que se ve los primeros días del mes).
- **Desplegar y aplicar `db/202`**: las plazas, el turno y el inicio previsto de Daniela Durán (desde el 16/10) y Alejandro Duarte (desde el 14/10) pasan a empezar en su fecha de alta. Ver [[Conductores#Lo que colgaba del alta se mueve con ella (15/10/2026, db/202)]]. Quedan por decidir seis personas de septiembre con el turno de uno a tres días antes de su alta: Iván Martínez, Abdelkader Kourrit, José Alberto Polanco, Francisco Gómez Zamora, Anthony Adrián Rodríguez y Harroun Abdelhak (este, también con una plaza del 21 al 29/09). Y Franklyn de León, con el «Activo» un día antes.
- **`db/200`, ya aplicada** (comprobado el 04/12/2026; queda lo de después) (las altas y bajas de la exportación de nóminas de RRHH: 17 cambios). Y que RRHH conteste lo de «Altas RRHH - lo que no cuadra.xlsx»:
  - la fecha real de **11 bajas** que tienen el 04/09/2026 de relleno de la carga inicial (el 21/10/2026 siguen 11 en plantilla propia, 7 sin motivo; Wilson Santos Martínez ya se corrigió: suspendido del 04/09 al 21/10 y baja el 21/10). Su saldo de vacaciones a la baja sale cortado el 04/09 hasta que se corrija;
  - si **Apezteguía** estuvo suspendido de empleo y sueldo, para poner la suspensión con sus fechas (las suspensiones no generan vacaciones);
  - el DNI de Cristian Jefferson Medina Romero y las fechas de Pablo Molero;
  - y si Cañas del Olmo tiene vacaciones antes de julio de 2026: con su alta del 16/08/2024 le salen 53,5 días.

  Ver [[RRHH#Las fechas de alta, las de RRHH (14/10/2026, db/200)]].
- **Desplegar y aplicar `db/199`** con las de vacaciones: pone las tildes a los nombres de los tipos de permiso, que ahora salen en un desplegable.
- **Desplegar y aplicar `db/197` y `db/198`** (el módulo de [[Vacaciones]]: el calendario de festivos, la llave `/vacaciones` y las horas de los festivos antiguos). Sin db/197 la pantalla dice que falta. Y los festivos de **2027**: una migración cuando salga su decreto.
- **Desplegar y aplicar `db/195` y `db/196`** (las vacaciones de los Excel de RRHH: 121 tramos de 50 personas; y Lakraa y Requena). Y que RRHH conteste lo que queda de «Vacaciones RRHH - lo que no cuadra.xlsx»: 10 casos con fechas que no coinciden y 5 filas con fechas imposibles. Ver [[RRHH#Las vacaciones de los Excel de RRHH, cargadas (14/10/2026, db/195)]].
- **Los 16 contratos de ETT del alta rápida que siguen sin horas** (14/10/2026): el alta rápida ya las pide, pero los de antes se quedaron sin ellas. RRHH tendría que decir las de cada uno y ponerlas en Plantilla («Jornada»). Ver [[Seleccion#El alta rápida pide la jornada y el contrato (14/10/2026)]].
- **Desplegar y aplicar `db/194`**: pone en la ficha de Chistel Carbajal las vacaciones del 15 al 17/10 que Laura aprobó por ticket (RH-20261013-10650) y deja el ticket «Ejecutado». Si no da tiempo antes del 15, Laura puede añadir el tramo a mano en Plantilla: db/194 entonces solo cierra el ticket, sin duplicar. Ver [[Ticketera#Un ticket que abre una ausencia no se aprueba: se aplica (13/10/2026)]].
- **Desplegar y aplicar `db/191`** (la baja programada). Lionar Abreu (14/10) y Dylan Hernández (15/10) vuelven a estar de alta hasta su día. Si se aplica después de esas fechas, no hace nada con ellos. Ver [[Conductores#Una baja con fecha futura se programa (13/10/2026, db/191)]].

## Los descuentos de Tibus (13/10/2026)

## El corte de motor del 1067MJY (11/10/2026)

- **Desplegar** la fila de órdenes de motor y la comprobación de después de cortar. No lleva migración. Ver [[Fichaje#Una orden de motor por coche, y mirar después de cortar (11/10/2026)]].
- **Falta confirmar con la API de Mapon** si el contacto del 1067MJY se puso antes o después de que entrara el corte (07:57:09). Hay una consulta de solo lectura preparada que solo necesita la clave en el entorno. En nuestra base se ve que empezó a rodar a las 07:57:51.

## Las vacaciones, solo Laura (09/10/2026)

## El historial de estado de los coches (08/10/2026)

## Las citas del taller (08/10/2026)

- **Mandar a revisión la plantilla `cita_taller`**: `node scripts/crear-plantillas-whatsapp.js --go cita_taller` en la consola de Render, o a mano en WhatsApp Manager con el texto de [[PLANTILLAS-WHATSAPP]]. Hasta que Meta la apruebe, el aviso de dos días antes falla y queda apuntado en la cita («No salió…»). Se avisa a mano con «Copiar» y el chat.
- **Las de mañana (09/10) se avisan a mano**: 5736LGK (Andrés José Garrido), 0802MJY (Daniel Heredia) y 9528MMX (Alejandro Rivera), según el planificador del 08/10.
- **Tres matrículas del Excel no se citan**: 1888LTJ y 0970LJJ (de Barcelona) y 7750KYT (no está en Vehículos). Camilo lo está mirando.
- **6 de las 37 citas caen en un turno de día sin nadie** en el planificador: que las coloque Tráfico.

## El planificador por bases (05/10/2026)

- **`db/178` y `db/179` no están en el repositorio.** Se aplicaron en producción el 05/10 (16:32 y 18:18) desde otra copia del código. La 178 puso `base_zona.orden` y Aravaca y apagó Usera; la 179 lo deshizo todo. Hoy hay cinco bases activas (Alcobendas, Alcorcón, Canillejas, Getafe, Usera) y el planificador las ordena por nombre. Los dos ficheros los tiene que subir quien los escribió, como la `db/172`. **No hay que reescribirlos**: el corredor los compara por su huella y otro fichero con ese nombre saldría como modificado.

## Mapon suspendido por un pago (05/10/2026)

- **Mapon contesta «Company suspended» desde el 05/10 a las 11:06.** Hay que pagarlo. Mientras tanto, desplegado esto, el bot ficha solo en la base y deshabilita puertas y motor ([[Fichaje]], «Con Mapon caído»). No hace falta tocar nada al volver: se levanta solo con la primera respuesta buena.
- **Los turnos abiertos sin Mapon** se quedan sin conductor en Mapon y sin km. Si se quieren los km de esos turnos, hay que pedirlos a Mapon a mano cuando vuelva.

## WhatsApp: los mensajes que Meta no entrega (05/10/2026)

- **Desplegar y aplicar `db/176`** desde /migraciones: la tabla `whatsapp_envio`. Con el despliegue, el webhook ya pasa a `error` los avisos de velocidad que Meta no entregue, aunque la 176 aún no esté. La tabla solo hace falta para apuntar todos los estados.
- **Falta corregir los avisos del bloqueo**, del 02/10 por la tarde al 05/10 a mediodía: hasta 15 avisos de velocidad que quedaron como `avisado` sin haber llegado. Hace falta saber desde cuándo: buscar en los registros de Render la **primera** aparición de `131042`. Con esa hora sale una migración que los pasa a `error`.

## La letra los primeros días del mes (05/10/2026)

- **Desplegar y aplicar `db/175`** desde /migraciones. Mientras el mes en curso no llega a 5 días, la vista da la letra del mes cerrado ([[Calificacion de conductores]]). Hasta aplicarla, todo sigue en N/E, como antes. Este mes deja de hacer falta el **06/10 a las 05:40**, cuando octubre llega a 5 días; pero vale para todos los meses siguientes.

## Barcelona: coches y cuentas de BOLT (02/10/2026)

- **`db/173` y `db/174` aplicadas** (02/10, 20:00 y 20:14). Los coches de Barcelona están bien en Vehículos: 18, en estado «B». El 3814KYG es de Madrid.
- **Las 28 cuentas de BOLT de Barcelona entraron** con la pasada del padrón de las 20:28, lanzada a mano con el visto bueno de Camilo. Sin cambios en Madrid y sin pantallas tocadas ([[Sedes]]).
- **El bot ya reconoce a los 22 conductores activos de Barcelona** (comprobado número a número). Falta avisarles de que escriban desde el número que tienen en BOLT ([[Fichaje]], «Los conductores de Barcelona en el bot»).
- **Cinco coches para decidir a mano**: 1685KTC, 9549LTP, 6287LBG, 3035LTX y 8512LDS (el porqué de cada uno, en [[Vehiculos]]). Mientras tanto, el 3035LTX y el 8512LDS son de Barcelona en Vehículos, así que los llevan los conductores de Barcelona.

## Organización del código (01/10/2026)

- **Hechas las tandas 1 y 2** (arreglos y cierre de la Fase 2) **y el traspaso Selección → Conductores**: ya no queda ningún puente y `comprobar-capas` da 0 incumplimientos. Ver [[ARQUITECTURA]].
- **Desplegar**: el traspaso no lleva migración. Lo que cambia es por dónde entra el código (alta, candidatura, incorporaciones); la traza de 42 casos contra el código de antes salió idéntica.
- **Hecha la tanda 3**: el motor de notificaciones (Hito 6) arreglado y sin enchufar a propósito ([[RRHH]]), los scripts de un solo uso en `scripts/archivo/` y `inventario-exports` en cero.
- **Desplegar**: `services/sheets.js` pide ahora a Google el permiso de **solo lectura**. Tras desplegar, comprobar que la ticketera de RRHH sigue leyendo el formulario (es la única que lee hojas a diario).
- Queda, de prioridad baja: 103 funciones «vivas pero exportadas de más» (se usan dentro de su fichero; quitarlas del `module.exports` solo estrecha la puerta) y los 10 avisos de `comprobar-sql`, que son del comprobador (alias `h` de una subconsulta) o de la migración 44, ya aplicada.

## «No saldrá» y «Traza por Slack» en Control (01/10/2026)

- **Desplegar y aplicar `db/171`** desde /migraciones: la traza por Slack con varios canales. Hasta aplicarla se siguen viendo las trazas que hay, pero marcar una nueva da error. (`db/170` ya está aplicada: 01/10 a las 12:45.)
- **Mirar si `Dialogo.formulario` guardó vacíos entre el 17/09 y el 01/10**: una lista con valor inicial devolvía `''` si nadie la tocaba (ver [[Trampas conocidas]]). Sobre todo los formularios de Plantilla (situación, tipo de contrato, jornada) y el de salidas de Recaudación.

## Calificación 2.1 y los excesos de Edison (01/10/2026)

- **Desplegar y aplicar `db/169`** desde /migraciones: le quita a Edison Roman Vera Farfan los cinco excesos dudosos del 3784LFV del 11/09 (no eran suyos). La letra no espera a la migración: con el despliegue, la siguiente pasada del cron (05:40 o 12:00) rehace septiembre con el modelo 2.1 y suben 12 letras, la suya de C a A.
- **WhatsApp estuvo bloqueado por un pago** (01/10, y otra vez hasta el 05/10 a mediodía, cuando Camilo pagó). Meta aceptaba los mensajes y los daba por fallidos después (error 131042). Ahora el ERP se entera ([[WhatsApp]], «Aceptado no es entregado»).

## El bot del conductor, nuevo (28/09/2026)

- **El botón de lavado sigue hasta el 17/11/2026** (`LAVADO_HASTA`), con los 338 códigos que entraron el 20/10 directo en la base. **Hasta que se despliegue ese cambio, el bot no enseña el botón** (en producción sigue la fecha vieja, el 15/10). Cuando caduquen, queda quitar el código: `services/lavadoBallenoil.js`, sus dos llamadas en `fichajeBot.js` y `botPuertas.js`.
- **Primeros días: mirar el libro** (`fichaje_turno`) — cuántos turnos se cierran como «relevado (no pulsó Entregar coche)» y cuántos se auto-cierran a las 14 h. Si son muchos, hay que insistir con el botón en la comunicación a los conductores. Desde el 29/09 el que escribe la matrícula se queda el coche aunque no le toque: las notas «no tenía ese coche en el cuadrante de hoy» son las que hay que mirar.
- **Se quedó para todos (29/09):** abrir turno con la matrícula es de todo conductor de alta, como se desplegó el 28/09 (Camilo lo confirmó después de preguntar por qué lo tenían todos). El 29/09 por la mañana habían abierto turno 30 personas, y en Mapon queda creada la ficha de conductor de cada uno.

## El ciclo de bloqueo de motor (30/09/2026)

- **Desplegado y con `db/167` aplicada** (30/09, 12:37). El módulo ([[Ciclo de bloqueo de motor]]) lo ven William, Cristopher, Karen, Lorenzo y Angel (los que editan el planificador), además del desarrollador. Esa noche los dos turnos que se cerraron solos a las 14 h (0400MMZ y 9523MMX) llevan ya la nota «el motor no se toca», y desde el 29/09 a las 18:00 no ha salido **ninguna** orden de motor.
- **Hoy nadie tiene el bloqueo encendido.** A Deisy se lo apagó Camilo el 29/09 a las 10:39 y a Lionar William el 28/09 a las 21:22. Para que el ciclo empiece basta con volver a encenderlo persona a persona en el planificador (botón «Bloqueo de motor»): `FICHAJE_BLOQUEO_MOTOR=1` ya está en Render (el turno del 5775KKL del 28/09 dejó la nota «Motor NO bloqueado: sin relé de corte», que solo se escribe con el interruptor puesto).
- **Decisión abierta: los viajes de empresa.** Con el interruptor puesto, un viaje (usuario del ERP con el fichaje encendido) bloquea el coche **siempre** al terminar, sin mirar a nadie. Hay 14 usuarios con viajes encendidos; en la última semana solo hubo uno, la prueba de Camilo con el 1888LTJ. Camilo dijo «los únicos que bloquearán son los conductores»: falta que diga si los viajes dejan de bloquear.
- **El 1888LTJ** (Barcelona): con el despliegue ya no lo toca nada; su última orden es la de William soltándolo el 28/09 a las 13:16.

## «No vuelve a la M-30» (30/09/2026)

- **Sonando desde el 30/09 a las 12:38**, cuando se aplicó `db/166`. Hasta las 17:01 salieron **30 avisos** (22 coches, 22 conductores): unos 7 por hora. Si a los controladores les parecen muchos, el umbral (15 min) se cambia o el aviso se apaga en /alertas.

## Para mañana (21/09/2026)

- **El ticket RH-20260918-10618 de Soufyane El Hadri sigue pendiente**, a propósito. Aplicarlo ya funciona (probado de punta a punta con ese mismo ticket, y deshecho sin dejar rastro), pero **una baja médica la cuentan la bitácora y la nómina**: la aplica Ricardo cuando quiera y con las fechas que quiera. Basta con darle a **Aplicar**.
- **Cristian Jiménez García (id 407) se borró entero de la base** el 21/09, a petición de Ricardo: nunca trabajó y no llegó a estar en BOLT. Se fueron sus 4 días de cuadrante, sus 2 asignaciones (plazas 45 y 471, que quedan libres) y su ficha; en cascada cayeron su empleo, su turno, su teléfono, sus 5 calificaciones, su rendimiento, sus 3 llamadas y **su candidatura ETT de la solicitud 5**, que baja de 4 candidatos a 3. Hay copia de las 20 filas en `Documentos/Claude/Scripts de análisis/copia-conductor-407-cristian-jimenez.json` por si hay que devolver algo.

## El piloto del mapa (21/09/2026)

- **Hay que poner `MAPA_CRON=on` en Render** para que [[Mapa de flota]] refresque cada 30 segundos. Sin esa variable la pantalla funciona igual, pero enseña la última posición que se guardara, no la de ahora. Es lo primero que hay que encender para probarlo, y lo primero que hay que apagar si molesta.
- **El aviso del coche suelto sale en cuanto se encienda `MAPA_CRON=on`**, porque las alertas están en modo `live` y hay 2 destinatarios. Con los datos del 21/09 serían 5 coches x 2 personas = 10 WhatsApps en la primera vuelta, y después como mucho dos por coche y día. Si se quiere el mapa SIN los avisos, se apaga el tipo «Rueda SIN NADIE conectado en BOLT» en /alertas.
- **Los 12 equipos de Mapon que no son coches del ERP** —`1159283703`, `7136LGM`, `9037LJR`, `9133KZF`, `6544LVX`, `6584KZV`, `7909LRJ`, `8750LTR`, `9107LWS`, `1159182322` y dos sin matrícula— ya no se pintan. O se dan de alta o se quitan de la cuenta de Mapon.
- **`6663LCY` lleva 87 días sin hablar y está «Operativo»**; `7603KZY` 9 días y `1204MJY` 3. Son equipos que hay que ir a mirar, no coches perdidos.
- **Los 11 en rojo del 21/09 no son un fallo del mapa.** Cinco son equipos que no casan con ningún coche del ERP —`1159283703`, `7136LGM`, `9037LJR`, `9133KZF` y la segunda unidad del `3031LTV`— y los otros seis son conductores rodando con la aplicación cerrada. El del `0730MMZ` llevaba **15 h desconectado y 47,4 km**. Decidir qué se hace con cada caso es de Operaciones, no del piloto.
- **`3031LTV` sigue con DOS unidades de Mapon**, y en el mapa salen las dos con la misma matrícula. Desde el 28/09 el ERP usa solo una (ver «Coches con algo raro»), pero el mapa pinta unidades, no coches: hasta que la vieja se dé de baja en Mapon, seguirá saliendo.

## Cabos sueltos del alta (18/09/2026)

- **32 fichas en «Listo para RRHH»** de antes del cambio. Su bandeja sigue funcionando; la duda es si se marcan como alta en bloque o se dejan vaciar a mano.
- **El tramo de Ballenoil ya no existe** (24/09/2026): RRHH tramita y la ficha queda de alta directamente. El Excel de altas (`services/altasExcel.js`) sigue en la bandeja de RRHH mientras queden fichas viejas (39 el 24/09); cuando se vacíe, se puede retirar.
- **El PIN de Ballenoil se quitó del todo** (24/09/2026): del bot, de Administración y del alta. **Los códigos de lavado vuelven al bot** (28/09), ahora hasta el 17/11/2026 con la tanda del 20/10. Ver [[Historial de decisiones]].

## Fuera del ERP: lo que hay que crear en otro sitio (18/09/2026)

- **El setup de «fuera de zona» de «Zona Notificación», en Mapon.** La geocerca existe (id 3029835) pero **no hay ningún setup que dispare cuando un coche sale de ella**: del 11 al 18/09 no saltó ni una. El código del ERP ya la trata, así que el aviso empezará a sonar solo en cuanto se cree el setup desde la app de Mapon. El de «Zona Madrid» sí está vivo. → [[Control Alertas]]
- **Las plantillas `zona_notificacion` y `zona_madrid` en Meta.** Mientras no estén aprobadas, los avisos salen por la plantilla genérica con su frase larga; no se pierde ninguno.

## Pendientes técnicos

- **Librerías con fallos de seguridad conocidos (`npm audit`, 23/11/2026).** El despliegue de Render avisa de 13 (8 moderadas, 4 altas, 1 crítica); en local, 14. No lo causó ningún cambio: son fallos publicados en librerías que usa el ERP. Por tandas:
  1. **Sin romper nada** (`npm audit fix`, sin `--force`), pasando `npm test`:
     - `proxy-addr` (**crítica**): deja falsear la IP de quien entra; el portal limita los códigos por IP.
     - `multer`, `compression`, `body-parser`, `brace-expansion` (altas): una petición preparada puede **tumbar el servidor**; `multer` es la subida de ficheros.
     - `ip-address` (moderada): puede saltarse la protección SSRF de las vistas previas de enlaces del chat (`services/enlaces.js`).
     - `qs` (moderada): denegación de servicio al leer formularios.
  2. **`nodemailer` a la 10** (alta; versión grande): fallos al armar el correo, uno lo puede mandar a otro dominio. Envía los códigos del portal y los correos del ERP: probar el envío en local con Mailpit antes de subir.
  3. **`uuid`**, que llega por `exceljs`, `googleapis` y `node-cron` (moderadas): solo afecta si se le pasa un buffer, y el ERP no lo hace. El arreglo cambia de versión grande las tres librerías: para más adelante.
- **Arquitectura: 3 incumplimientos de capas** (`node scripts/comprobar-capas.js`; el 01/10 eran 0). Dos controladores hablan directamente con un repositorio en vez de ir por su servicio:
  - `modules/Control/justificantes.controller.js` → `services/repo/auditoriaJ`;
  - `modules/Operaciones/bitacora.controller.js` → `services/repo/justificantes` y `services/repo/auditoriaJ`.
  Se arreglan pasando esas llamadas a `justificantes.service` / `bitacora.service`, con su traza contra el commit anterior ([[ARQUITECTURA]]). Además quedan 6 avisos y 1 controlador de `routes/` que se salta la capa de servicio (deuda de la Fase 2).
- **Credenciales escritas en el código.** Casi todo está bien puesto en variables de entorno, pero quedan dos cosas:
  - `services/bolt.js` lleva el `client_id` y el `client_secret` de OAuth de BOLT **en texto plano**. Es la única credencial del sistema fuera del entorno, y está en el historial de git: sacarla al entorno **y rotarla**, porque quitarla del fichero no la borra del historial.
  - ~~La URL del Apps Script de las puertas en `services/puertasBot.js`~~: **fuera del código el 23/11/2026** (las puertas van por Mapon directo). Queda **desactivar el despliegue en Google** y cambiar la clave de Mapon que tenga dentro.
- **Rotar la clave de Mapon y la cuenta de servicio de Google.** Están en el entorno, como debe ser, pero han circulado.
- **Revisión de seguridad (del laboratorio, 18/09/2026).** Puntos a verificar/endurecer que salieron al auditar el sistema en el lab aislado; el detalle y cómo se prueba cada uno están en [[Seguridad]]:
  - **IDOR en `/documentos/api/doc/:id`** — comprobar la propiedad/ámbito **por registro** en `documentos.service`, no solo el permiso de módulo. Si no, cambiar el número del id lee papeles de otros.
  - **`SESSION_SECRET` obligatorio y largo** — la sesión es una cookie firmada con el rol dentro; sin un secreto fuerte y estable en el entorno, se puede falsificar. Nunca el efímero por defecto.
  - **CSRF** — los POST que cambian estado se aceptan solo por la cookie; falta token CSRF por sesión y `SameSite` en la cookie de sesión.
  - **Firma del webhook del bot de puertas** — verificar `X-Hub-Signature-256` (HMAC con el APP_SECRET de Meta) en cada POST antes de accionar `open_doors`/`close_doors`.
  - **Punto ciego de `comprobar-sql`** — repasar a mano los SQL con interpolación `${...}` de datos de usuario (el comprobador no los ve); todo valor va como `$1`.
  - **`/mi-red` sin clave de permiso** — cualquier usuario logueado ve la topología de red interna; ponerle clave de desarrollador.
  - **Rutas viejas de subida** (`/api/subir`, `/api/archivo/:id`) — arman la carpeta con texto libre (path traversal); retirarlas (ya marcadas «para borrar»).
- **Accesibilidad básica (FRO-9) hecha** (04/11/2026): en las 60 pantallas de la gestión, de 316 controles sin nombre, 98 etiquetas sueltas y 89 campos con solo un `placeholder` a cero, y `comprobar-vistas` lo vigila. Queda lo que es de comportamiento y no de nombre: llegar con el teclado a lo que hoy solo se pincha (filas y celdas `div`, cabeceras que ordenan), modales propios sin `role="dialog"` ni foco atrapado, el foco del Planificador al repintar. → [[Componentes de la casa#Nombres para el lector de pantalla]]
- **El JavaScript sale de las vistas (FRO-4) hecho** (04/11/2026): de 28.144 líneas en línea en 58 vistas (el 83 % del JS del cliente) a 44, los dos arranques del tema de los layouts. Cada pantalla tiene su `public/assets/js/vistas/<Módulo>/<vista>.js` y el layout seis ficheros en `layout/`; los datos del servidor, por el bloque `datos-servidor` y `Casa.datos()`. Movido byte a byte con comprobación al escribir; las 59 pantallas recorridas antes y después, sin un error. `npm run lint` (ESLint 9, `no-undef`) y `npm run comprobar`. El **Planificador**, que eran 3.084 líneas en una IIFE, está partido en diez áreas más el principal (estado y arranque), con el candado de solo lectura renombrado a `fetchPlan` → [[modules/Planificacion/LEEME|Planificación]]. Desde el mismo día, `comprobar` y `lint` corren solos en cada `npm install` sin argumentos (el `postinstall`, `scripts/comprobar-al-instalar.js`): si fallan, el build de Render falla y no se despliega; probado en Linux con un `npm install` desde cero, con LF y con CRLF. `comprobar-vistas` mira las rutas con sus mayúsculas exactas (en Windows pasaban y en Render no). Desde el 05/11/2026, `comprobar-vistas` mira también que cada nombre exista en SU página: lo que esa página carga de verdad (partials anidados y del layout incluidos, lo comentado fuera, CDN solo de cdnjs), también lo que se lee por `window`, y con las guardas protegiendo solo lo que queda dentro (`if (!window.X) return;`). Hoy, limpio; probado con 40 roturas a propósito y dos rondas de revisión con agentes (guardas con `?.`, alias, `else if`, funciones izadas; include dentro de `<!-- -->`, raíces de las vistas). No mira el orden de carga. Queda: los 21 avisos de variables sin usar. → [[Reglas de la casa]]
- **CSP: la parte de scripts ya es obligatoria** (03/11/2026, con nonce por petición). Quedan en `Report-Only` los estilos, las imágenes y las conexiones; pasar los estilos pide quitar los `style="…"` de las vistas. → [[Seguridad]]
- **`/control/historico` va lento**: unos 26 s de base, más 12 s desde que los km salen del odómetro. Es la pantalla lenta de la casa desde antes; se arregla igual que se arregló En directo (mirar el plan de la consulta, no adivinar).
- **¿Es fija la IP de la oficina?** El reconocimiento de «dentro / fuera de la empresa» usa una IP concreta. Si el operador la cambia, todo el mundo pasa a salir «fuera». Si es dinámica, hay que dejar el prefijo en vez de la IP entera.
- **El móvil sale «fuera» estando en la WiFi de la empresa.** Sin resolver. La forma de salir de dudas es abrir `/mi-red` desde el propio teléfono conectado a la WiFi y mirar qué IP llega.

## Coches con algo raro

- **Ruedan sin que nadie esté conectado en BOLT**: 7550KYT, 3784LFV (949 km, y en Barcelona), 0970LJJ, 5646MDM. El aviso de Control los saca; falta preguntar qué hacen.
- **Tres matrículas con dos equipos en Mapon** (28/09/2026). El ERP ya usa solo el bueno ([[Mapon]] → «Una matrícula, un equipo»); lo que queda es **dar de baja en Mapon la unidad que sobra**: **898080** (5886LBZ), **898092** (5912LBZ) y **885388** (3031LTV). Hasta entonces las puertas del bot, que van por el Apps Script, pueden seguir cogiendo la vieja.
  - Tras desplegar, el motor cambia `fv_vehiculo.mapon_unit` del 5886LBZ y del 5912LBZ en la primera vuelta. El enlace de Vehículos (y con él el odómetro del cuadro: 664.544 y 523.672 km) entra con la sincronización diaria, o antes con **«Sincronizar con Mapon»** en /vehiculos.
  - El odómetro CAN de esos dos coches no se ingirió nunca (se leía el equipo sin CAN): `fv_odometro` los tiene desde el cambio en adelante. Si hace falta el pasado, es una ingesta de `ingestarOdometro({desde, hasta})` sobre esas dos unidades.
- **5775KKL no tiene corte de motor configurado**: sus tres relés en Mapon son `basic`, deshabilitados y sin título. Los otros 23 Ioniq sí lo tienen (p. ej. 0261MFX, unit 893940: salida 1 `engine_block` «Bloqueo Motor»). **No se puede arreglar desde el ERP**, porque la API no configura relés: hay que pedir a soporte de Mapon que confirme si el relé está instalado en la salida 1 de la unit 893945 y que la configure igual que la 893940, o, si no está, que lo monte el instalador. Después, probarlo parado y con el contacto quitado.
- **3414JXB, 5909LBZ y 9985LBC (Ford Mondeo) no tienen ni un relé en Mapon**: sus equipos no enseñan salidas. Ahí no basta con configurar, hace falta instalar.
- **0744MMZ** y **8475KWG** no tienen rastro en Mapon: sus km salen de BOLT y las filas van marcadas.
- **0491KPM** no está dado de alta en la flota.
- **Factura 1204MJY-13195** sin cargar.

## Lo que está en marcha y conviene no olvidar

- **Iniciar y terminar turno por WhatsApp** — en marcha para todos los conductores desde el 28/09/2026 ([[Fichaje]]). Es la solución de fondo a la atribución de kilómetros; falta que la auditoría de km lea el libro de turnos (y los km de «Entregar coche») para señalar personas en vez de matrículas ([[Corte de tramos]]).
- **BI** (`/bi`): se pule cuando el sistema tenga más datos. No se toca por ahora.

Relacionado: [[INDICE]] · [[Historial de decisiones]]
