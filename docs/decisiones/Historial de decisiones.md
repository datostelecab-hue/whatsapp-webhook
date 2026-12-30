---
tags: [decision, historia]
actualizado: 2026-12-30
---

# Historial de decisiones

Las decisiones que explican por qué el sistema es como es. En orden, de la más reciente a la más antigua. Cada una tiene su nota cuando da para más.

## 2026-12-30 · Se deshace el cambio del planificador hecho por SQL

Ese día a las 17:38 se movieron el cuadrante 1 y otros cuatro coches escribiendo directamente en la base, sin pasar por la pantalla. Camilo pidió deshacerlo entero. Va en una migración (`db/338`) y no plaza a plaza: o entra todo o nada, y si alguien ha tocado una de esas filas se frena y no escribe. El 6287LBG no vuelve, porque salió del servicio: su bloque lo lleva el 1204MJY, que ya lo había heredado con «Intercambiar».

→ [[Planificacion]] · [[Libro de auditoria]]

## 2026-12-30 · El estado de las piezas, de nuevo desde la revisión general

Ese día empezó la revisión general de los coches y parte de lo apuntado en el dibujo estaba mal. Camilo pidió conservar lo de las **dos últimas semanas (desde el 16/12)** y borrar lo anterior. La fecha va escrita en la migración, no «hace dos semanas», para que no dependa del día en que se aplique, y antes de borrar se guarda una copia.

→ [[Vehiculos#El estado de las piezas: el dibujo del coche (db/158, 25/09/2026)]]

## 2026-12-28 · El conductor ve también la nómina del mes pasado

Desde el 02/12 el portal solo enseñaba el periodo en curso, y el día 26 la cifra volvía a cero justo cuando el conductor quería ver lo que iba a cobrar. Camilo pidió que se vea **la del mes pasado, y solo un mes atrás**. Sale de la misma cuenta que Nóminas, así que las dos dicen lo mismo.

→ [[Portal de conductores]]

## 2026-12-28 · Un comunicado puede ser un vídeo y quedarse fijo unos días

Camilo quiere el vídeo del portal como comunicado, **5 días seguidos para todos** y también para quien entre después. Los días se cuentan **por persona, desde la primera vez que lo tiene delante**, no desde que se manda: con una fecha común, quien vuelve de vacaciones no lo vería. A los nuevos les sale sin correo, en su portal. Sigue haciendo falta que lo apruebe otra persona.

→ [[Comunicados#Con vídeo, fijo unos días y también para los nuevos (db/336, 28/12/2026)]]

## 2026-12-28 · El conductor puede cerrar el coche después de desvincularlo

Hasta hoy las puertas eran «solo luego de vincularse» (20/11). Al desvincular, los botones desaparecían y, con el coche abierto, había que llamar a Tráfico. Camilo pidió que abrir y cerrar esté siempre disponible. Se quedan para **el último coche que tuvo**, hasta que lo vincule otro: así nadie abre el coche que ya lleva un compañero. El motor sigue bloqueado.

→ [[Portal de conductores#Las puertas, también después de desvincular (28/12/2026)]]

## 2026-12-28 · La Bitácora, por mes o por nómina

Camilo pidió dos modos: el **mensual** de siempre y el de **nómina**, del 26 al 25 y con las horas ya al 75 %. Se usa el recorte de la nómina, no una copia, y los días siguen siendo los de la bitácora (por turnos): cambiar también eso descolocaría las libranzas y las ausencias. Por eso a quien trabaja de noche le puede variar unas horas en los días del corte; la cifra que paga es la de Nóminas.

→ [[Bitacora#Mensual y Nómina: los dos modos (28/12/2026)]]

## 2026-12-23 · Las situaciones en Barcelona: la persona y el coche

Camilo pidió en la ficha de Barcelona las mismas situaciones que en la de Madrid, ver la situación del coche en su planificador y que avise si hay que cambiar conductores. Cómo se hizo:
- **Un solo sitio para cada dato**: `conductor_estado_hist` y `vehiculo_estado_hist`, los de Madrid. Sin tablas nuevas ni migración. Los diálogos de «Situación» pasan a ser una pieza para las dos sedes.
- **El convenio de Madrid no se aplica allí**: ni topes ni saldos de permisos, ni asuntos propios, ni capacidad de vacaciones, ni los días que libra. Preguntado ese día si poner ya topes en Barcelona, Camilo eligió **solo apuntarlos**.
- **El planificador avisa y no mueve a nadie**: quien está fuera y quien tiene el coche parado conservan la plaza; el aviso dice a quién cambiar, a qué coche puede ir, y lo que viene en 7 días.
- **Madrid no cuenta a Barcelona**: las consultas que leían las ausencias sin mirar el contrato llevan su filtro.

→ [[Barcelona#Las situaciones de la persona y del coche (23/12/2026)]] · [[Sedes#Las ausencias, cada una en su sede (23/12/2026)]]

## 2026-12-22 · Barcelona tiene su Histórico y su Call Center

Hecho el Control de Barcelona, Camilo pidió dos cosas que habían quedado fuera. Lo que eligió el 21/12:
- **Histórico:** el parte del día como el de Madrid, **con Excel y PDF**. Sin lo que Barcelona no tiene: J, km, trazos, rechazos, alertas de franja, Slack y coches sin conductor.
- **Call Center:** en esta primera versión, **solo para ver y analizar** las llamadas de su Control. Sin registrar a mano y **sin migración**: `llamada_cc`, donde se teclean las de Madrid, no tiene sede y se queda como está.
- **Llaves:** las de Madrid (`/control/historico` y `/callcenter`).
- **Madrid no cambia.**

Cómo se hizo: las mismas pantallas y la misma cuenta, con la sede como dato. El parte se separó en leer y armar (`historico.service.armar`), y las lecturas del Call Center reciben `{ sede }`. Una cuenta de BOLT sin ficha sale en el parte, pero no cuenta como alerta sin atender: no hay a quién apuntarle la llamada.

→ [[Barcelona#Control (`/barcelona/control`, 21/12/2026)]] · [[Barcelona#Call Center (`/barcelona/callcenter`, 22/12/2026)]] · [[Control#El Histórico y el Call Center, para las dos sedes (22/12/2026)]]

## 2026-12-21 · Los avisos de Control llegan solos, y En directo se calcula una vez para todos

Camilo eligió dos ideas de una lista: que los avisos lleguen sin estar mirando la pantalla y que En directo de Madrid no se calcule por cada controlador. «No ha salido» avisa a la media hora de su hora; la espera larga, en cuanto pasa la media hora. En la campana van uno por conductor; al móvil, uno por tanda con el total (la espera, uno por conductor). En directo de Madrid se guarda 20 s, como el de Barcelona, y lo que se apunta lo vacía. → [[Control En directo#Los avisos de Control: llegan solos (21/12/2026)]]

## 2026-12-21 · Barcelona, con el ahora en directo como Madrid, en su propia pregunta a BOLT

Camilo preguntó por qué Barcelona iba 10 minutos por detrás. No era BOLT: Madrid pregunta a la API v2 quién está conectado cada 5 s y Barcelona solo tenía la ingesta de cada 10 minutos (el 28/10 se dejó fuera de esa pregunta porque no usaba nada en directo). Eligió meterla, pero en una pregunta APARTE: con una sola lista, si falta una empresa deja de valer entera, y un fallo de Barcelona dejaría a Madrid sin su ahora. Las horas de Barcelona siguen saliendo de los apuntes. → [[El ahora de la flota]] · [[Barcelona#Control (`/barcelona/control`, 21/12/2026)]]

## 2026-12-21 · Aviso en rojo con más de media hora en espera, en Madrid y en Barcelona

Camilo pidió una alarma nueva en los dos Controles: en rojo cuando un conductor lleva más de media hora en espera. Es un aviso más de la fila (`espera_larga`), con la misma regla para las dos sedes, y como los demás late hasta que se apunta la respuesta en la llamada. Cuenta la espera seguida de ahora, se va en cuanto le entra un viaje, y cada espera nueva pide su respuesta. → [[Control En directo#Más de media hora en espera (21/12/2026)]]

## 2026-12-21 · Barcelona tiene su Control: «En directo», la llamada y el «No saldrá»

Camilo pidió la primera versión del Control de Barcelona, adelantada a portal y RR. HH. porque solo necesita el planificador y los apuntes de BOLT. Al preguntarle eligió:
- **Alcance:** «En directo» más la llamada y el «No saldrá». Sin J y sin Histórico.
- **Llave:** la de Control de Madrid: quien la tiene entra en los dos.
- **Horarios:** los de Madrid (el día se reclama desde las 05:00 y acaba a las 17:00; la noche, de 17:00 a 05:00; jornada de 8 h).
- **Frescura:** los datos de BOLT como entran (cada 10 minutos), y la pantalla dice de cuándo son. No se toca la ingesta.

Cómo se hizo, para no tener dos Controles que digan cosas distintas:
- **Una sola pantalla**, la de Madrid, que pregunta a su `base`; lo que Barcelona no tiene se apaga.
- **Las reglas de Madrid**: `proyectar` y `avisosDe` salen del cockpit a funciones puras, y Barcelona las llama con sus datos. Las horas, con la misma cuenta que su reporte.
- **Las llamadas y el «No saldrá» llevan una columna `sede`** (db/335): es lo que se decidió el 16/12 para las tablas propias de cada módulo. Mirar la sede de la ficha no vale: hay fichas de Madrid con cuenta de BOLT de Barcelona.

Queda fuera: J y −J, rechazos, km y trazos, Histórico, campañas, Call Center y alertas. (El Histórico y el Call Center entraron el 22/12/2026, arriba.)

→ [[Barcelona#Control (`/barcelona/control`, 21/12/2026)]] · [[Control En directo#Una pantalla para las dos sedes (21/12/2026)]]

## 2026-12-18 · Las J pasan dos aprobaciones

*«Todas las justificaciones que haga Gabriel, Gabriela y Karen, que son los de tráfico, que pasen para justificar a Ángel. Desde bitácora, desde control, da igual (…) Las que haga Ángel van a ser aprobadas por el mismo Ángel (…) Luego de que Ángel las apruebe, toca reaprobar por encima de él (…) Ignacio y William»* (Camilo).

En el chat, el mismo día, Camilo completó el reparto:
- El jefe de control da la **primera aprobación de todas las J**: Tráfico, BOLT, Por compañero, Taller y RR. HH.
- La **reaprobación** de las de RR. HH. es de Diana; la de las demás, de William o Ignacio.
- La J **cuenta en la bitácora y en la nómina con la primera aprobación**. La reaprobación la confirma o la rechaza; rechazada, sale.
- Diciembre entra en el flujo nuevo. Lo que ya aprobó William cuenta como reaprobado, y lo demás espera la reaprobación.

Lo que decidí yo y queda a la vista para cambiarlo:
- Quien reaprueba un tipo puede también aprobarlo directamente: queda aprobada y reaprobada.
- Una J ya aprobada solo la rechaza quien la reaprueba.
- La llave de /justificantes ya solo dice quién entra en la pantalla; aprobar lo dice la función de Organización. Gabriel tiene la llave, pero ya no aprueba.

→ [[Control#Las dos aprobaciones de las J (18/12/2026, db/334)]]

## 2026-12-18 · Los turnos llegan al portal, y quien entra desde hoy va solo por el portal

*«Que le solicite permisos de notificaciones para que cuando nosotros mandemos los turnos ya no se manden por WhatsApp, sino al portal de conductores. Por el momento se van a enviar por las dos vías (…) Todo aquel que esté de alta del 18 de diciembre en adelante, solamente portal de conductores»* (Camilo).

- El portal pide activar los avisos en el móvil (Web Push, db/333). El aviso de turnos va por el portal y por WhatsApp.
- Quien trabaja con nosotros sin cortes desde el 18/12/2026 va **solo por el portal**. Camilo eligió «ni turnos ni bot»: el bot le manda al portal, menos «Sigo en el coche».
- Pasar de la ETT a propia no cuenta como entrar.
- Plantilla dice quién de alta no tiene todavía el portal al día.

→ [[Portal de conductores#Los avisos de los turnos en el móvil, y quién va solo por el portal (18/12/2026, db/333)]]

Al probarlo salió que el simulador de vacaciones del portal aún hablaba de «los dos días» y no reconocía el mensaje nuevo de 2 a 6 (db/332). Se arregló en la misma tanda.

## 2026-12-17 · Vacaciones con más de dos días de libranza, y descuentos que se corrigen al aprobar

*«Que se puedan agregar más días de libranza en las vacaciones de los conductores, ya que muchos libran más de 2, y que se pueda simular y aprobar»* (Camilo). Unas vacaciones de un conductor llevan ahora **de 2 a 6** días de libranza a mano (db/332); la oficina sigue con dos. → [[Vacaciones#De 2 a 6 días de libranza (17/12/2026, db/332)]]

*«Que Diana, al aceptar un descuento de nómina proveniente de Recaudación, pueda cambiar el valor y aprobar»*. Quien aprueba puede corregir el importe al aprobar, con el antes y el después en el libro. → [[Descuentos en nomina#Corregir el importe al aprobar (17/12/2026)]]

## 2026-12-17 · Los importes en euros se leen con una sola pieza

En Recaudación, el «Descuento de nómina» le contestó a RR. HH. «el importe tiene que ser mayor que cero» con un importe bueno. Cada pantalla leía los euros a su manera:
- Con «€» o con un espacio, fallaba.
- Algunos los leía mal sin avisar: «620.54,» salía como 62.054 € y «6,20.54» como 6,21 €.

Ahora todas leen con `services/importe.js`:
- Lo usan Recaudación, Descuentos, Remesas, Inventario y Taller.
- Acepta «620,54», «1.620,54», «620,54 €», «620.54» o «620'54».
- Si hay coma y punto, el último es el decimal.
- Lo que no entiende lo dice («Escríbelo así: 620,54») en lugar de inventarse otra cifra.

Cualquier casilla nueva de euros pasa por esta pieza. Para el comprobador de capas es núcleo: una función pura que puede usar cualquier capa.

## 2026-12-16 · El logo real de Telecab, y Navidad en las piezas globales

*«Volvamos al original, que no sea un logo de ERP sino el logo real de Telecab»* (Camilo). El ERP, el acceso y el portal de conductores muestran la insignia redonda de la empresa, en lugar del pin plano en SVG; los iconos de la app instalada, también.

Del 1/12 al 6/1, Navidad discreta en las piezas globales: el logo con gorro, una guirnalda en la barra de arriba, nieve en el fondo y en las fotos del acceso, y «Felices fiestas» en el menú. Se apaga sola el 7 de enero (`services/marca.js`). → [[Identidad visual#Navidad]]

## 2026-12-16 · Sin DNI o NIE no hay alta

*«A Víctor le envían siempre ese dato, pon ese dato obligatorio, no la foto o documento sino el campo que se escribe a mano»* (Camilo). El número del documento es obligatorio para abrir cualquier contrato, en Madrid y en Barcelona; la foto del DNI sigue siendo un papel más. Mientras alguien está de alta, no se puede vaciar. → [[Conductores]]

## 2026-11-13 · El conductor vincula el vehículo, no abre un turno

*«Los conductores piensan que esto es un fichaje que se las pagará así estén 10 horas sin salir en BOLT»* (Camilo). El bot deja de decirle al conductor «Iniciar turno» y «Terminar turno»: escribe la matrícula y el vehículo queda **vinculado**, y al acabar pulsa **Desvincular vehículo**. Las horas salen de BOLT; esto es quién tiene el coche. «Ver mis turnos» (su cuadrante) se queda, y la oficina sigue con sus viajes. → [[Fichaje]]

## 2026-11-06 · Barcelona: el correturnos es una casilla del cuadrante, y el planificador se exporta a Excel

*«Los correturnos sí o sí van a ser una sola casilla cogiendo los coches que estén ahí, ojo, ninguna plaza se puede repetir»* y *«no era imprimir sino exportar en excel»* (Camilo).

- **El CT deja de ir por coche** (db/234 y db/235, del mismo día): es una casilla del cuadrante por jornada (día, noche o todoturno, nunca la todoturno con las otras) que coge, cada día, la plaza cuyo fijo libra. Cubre a todos los coches del cuadrante; sin casilla de un turno, el día que libra el fijo el coche no sale (no es hueco). Su libranza se calcula: los días que no coge nada.
- **Ninguna plaza se repite**: lo mira el servicio al poner una libranza, al meter un coche y al agregar una casilla, día a día hasta lo último escrito. No es un CHECK porque depende de los descansos de todo el cuadrante.
- **db/236 convierte lo que hubiera** sin borrar nada: lo de antes queda cerrado la víspera como historial, y el reporte de un día viejo dice lo mismo.
- **«Imprimir» se va**: el Excel lo arma el servidor con lo que se ve (día, zona y buscador), con el formato de la pantalla.

→ [[Barcelona#Los correturnos son casillas del cuadrante (db/236, 06/11/2026)]]

## 2026-10-26 · Bitácora: la J se manda a Tráfico, RRHH o Taller

*«En la bitácora, cuando alguien va a justificar horas (que quedan pendientes de aprobar), que tenga la opción de mandarlo a RRHH, taller o tráfico»* (Camilo).

- **No hizo falta nada nuevo en la base**: el justificante ya tenía su área (`tipo`, db/73) y /justificantes ya filtraba por ella. La bitácora la mandaba siempre a Tráfico.
- **Solo tres opciones aquí.** BOLT y «Por compañero» son cosa de Control, que es quien llama.
- **Editar respeta el área que tenga**, también la de BOLT. Ver [[Bitacora]].

## 2026-10-26 · La dirección de Render manda a erptelecab.es

*«Que si alguien entra a https://whatsapp-webhook-g7wa.onrender.com lo redirija a erptelecab.es y ya, que para el portal de conductores entren exactamente con conductorestelecab.es»* (Camilo).

- **Los dos dominios van al servicio de producción `whatsapp-webhook`**, no al de pruebas (suspendido).
- **Solo se redirige a personas**: un GET o HEAD que pide una página. El webhook de Meta (POST / y la verificación) y los vídeos de /assets se siguen contestando en la dirección de Render. Meta no sigue redirecciones, así que si se le redirigiera, el bot se quedaría mudo.
- **Apagado hasta `DOMINIO_ERP`**, que se pone cuando erptelecab.es ya tiene candado. Es temporal (302) para poder deshacerlo quitando la variable. Ver [[Portal de conductores]].

## 2026-10-26 · Bloqueo de motor: todos los coches dentro y el cierre de las 14 h (db/219)

*«Mantén todos los coches disponibles del planificador dentro del ciclo; si alguno se va fuera del ciclo, que aparezca en el módulo como pendiente de entrar en el ciclo y el porqué»*, *«que los nuevos que entren en la plantilla ya lleguen con el bloqueo de motor activo»* y *«si alguien no cerró turno, que lo cierre 14 horas después, pero si el coche está en movimiento lo mantengas así … si no hay nadie logueado en el bot y el coche está parado, se cierra automáticamente el turno y se bloquea el motor, solo si está detenido»* (Camilo).

Las decisiones:

- **El sistema vuelve a bloquear, pero solo en el cierre de las 14 h y solo con el coche detenido**: 20 min quieto, 20 min con el contacto quitado (sabiéndolo: Mapon cuenta el ralentí como «parado» y un contacto sin dato no es «apagado») y con señal, la regla estricta de `puedeInmovilizar`, y con las mismas reglas que «Terminar turno» (todos los que lo llevan con el bloqueo, `motor` mirando antes y después). Cambia la regla del 30/09 («el sistema no bloquea nada») solo para esto.
- **En marcha, encendido o parado de hace poco, no se cierra**: se le pregunta por WhatsApp. «Sigo en el coche» vale 2 h; pasadas, se vuelve a mirar. Sin saber cómo está el coche, se cierra como antes, sin tocar el motor.
- **No vuelve el repaso del 30/09**: un coche parado sin turno no se bloquea por estar fuera del ciclo. Los que están fuera salen en el módulo como «Pendiente de entrar» con su porqué.
- **Todos con el bloqueo**: db/219 se lo enciende a los que llevan un coche del planificador, y toda alta entra con él. A RRHH se le pide la inducción o el vídeo, con el botón para mandarlo.
- **El cierre perezoso (al escribir al bot) se apaga con db/219**: si siguiera, el «Sigo en el coche» llegaría con el turno ya cerrado.

## 2026-10-26 · Combustible: las malas lecturas de Mapon (db/218)

*«En estos momentos hay muchos rojos por culpa de la zona, con esto creo que se pueden ocultar muchos falsos positivos»* (Camilo, con un Excel de coordenadas de Petroprix) y *«Te muestro el ejemplo del por qué digo que es mala lectura»* (el 0626MMZ, rojo a 19 km).

Las decisiones:

- **Las coordenadas del Excel no se cargan**: geocodificadas, quedan más lejos de las paradas reales de Mapon que las de la web de Petroprix (db/215), y habrían pasado 37 verdes a rojo y 550 a amarillo sin arreglar ningún rojo.
- **La parada que cubre la hora, si no sale verde, se contrasta con Mapon**: si la ruta que la cierra arranca a más de 300 m o hay dentro un punto del coche a más de 300 m, manda el punto de esa hora (5 minutos o menos, y solo si queda más cerca: nunca acusa más).
- **Una parada abierta se mira por dentro hasta la hora**, y solo lejos de la gasolinera; **y una cerrada, también solo lejos**: en el surtidor, el motor encendido no es un GPS clavado.
- **La hora repetida que el Excel no decide la decide la auditoría**, probando las dos con el GPS y el aforador, y corrige la hora guardada. **Los viajes de BOLT no deciden**: 92 de 1.690 repostajes buenos caen dentro de un pedido terminado.
- **No se ponen** la regla del «alcance» tras un hueco del GPS (un coche quieto a 750 m tampoco manda puntos) ni la del estado `nogps` de Mapon (un coche en un garaje también lo da, y con el motor apagado no hay aforador que lo desmienta).

Medido con un ensayo en seco sobre los datos de producción (169 filas, sin guardar nada): de 34 GPS rojos y amarillos, 24 cambian (20 a verde, 2 a amarillo y 2 sin color) y los 10 que quedan son los del 8997LDK y el 8512LDS; los 47 verdes de control, igual. → [[Combustible#Las malas lecturas de Mapon (26/10/2026, db/218)]]

## 2026-10-25 · Visibilidad: los gráficos de la tendencia

*«Que en el gráfico que muestras los últimos 15 días se pueda agrandar, tipo, última semana, últimos 15 días, hace 30 días, 2 meses, 1 año, etc. Pero quiero gráficos mucho más profesionales y que muestren cómo van las horas actualmente y cómo hemos crecido.»* Hechos con la skill de visualización (`dataviz`). Las decisiones:

- **Rangos: semana, 15 días, 30 días, 2 meses, 6 meses, 1 año y todo.** Hasta 2 meses una barra por día; más largo, por semanas (de lunes a domingo), y cada barra es la **media diaria** de su periodo, no su total: el eje dice horas por día en todos los rangos, la línea de la meta vale para todos y la semana en curso no parece un hundimiento. Se descartó «3 meses» (90 barras no se leen en un móvil y por semanas son 13: lo cubren 2 y 6 meses).
- **Hoy, marcado y aparte.** Por días, su barra es el parcial en vivo, más clara y con «en curso»; por semanas o meses **no entra en la media** del cubo y va en el globo. Ninguna media ni ninguna previsión lo usa: va a medias.
- **La serie larga lee las fotos** (`visibilidad_dia` y el histórico de BOLT de db/217, con la regla del contrato) y solo hoy va en vivo: un año recalculando el núcleo serían 365 consultas por pintar un gráfico.
- **El mes contra el anterior «a la misma altura» es el último día cerrado** (ayer), y la **previsión de cierre va al ritmo de los últimos 7 días cerrados**, crucen o no el mes: el día 2 la media del mes sería la de un día, y siete llevan un fin de semana entero dentro, que aquí pesa 100-150 h. En el globo, la otra cuenta (al ritmo del mes).
- **El crecimiento en tres gráficos pequeños y no en uno con dos ejes** (horas, horas por día, conductores al día): con dos ejes, dónde se cruzan las líneas lo decide la escala. **Las horas por día** son la cifra que compara meses de 28 y de 31 días. **La previsión del mes en curso va aparte**, encima y más clara, nunca sumada como real.
- **Tres comparaciones a la vez** del último mes —frente al anterior, frente a hace tres meses y desde el primer mes— en vez de una: con la historia desde enero, «desde el primer mes» da −5 % y «desde julio» +15 %; cualquiera de las dos sola cuenta media historia.
- **Un % solo entre meses con 7 días o más con datos**, y el «frente al periodo anterior» de un rango, solo si ese periodo tiene datos en el 90 % de sus días: el primer día de Barcelona (30/09, desde las 15:00) daba «+300 %» a octubre y «+26,5 %» a sus 15 días.
- **Se quitan los cuatro gráficos de antes**, que los nuevos cubren (ver [[Visibilidad#Lo que se quitó, y por qué]]), y con ellos `/api/ultimos`. **Las cifras de arriba no cambian**: son las del [[Inicio]].
- **Las piezas de los gráficos son de la casa** (`public/assets/js/graficos.js`), no de la vista: la siguiente pantalla con un gráfico no tiene que escribirlas otra vez.

Y en la revisión del mismo día:

- **«Frente al periodo anterior» se mide con la longitud de los días cerrados**, sin hoy: con el rango entero un lado llevaba un día de más, y aquí el fin de semana va 100-150 h por encima del lunes. El de los 15 días pasa de «+7,9 % frente a los 16 anteriores» a **+8 % frente a los 15 anteriores**.
- **Un mes cerrado se compara entero** con el anterior (total contra total, y la media de los días con datos de cada uno, como el crecimiento). «A la misma altura» queda para el mes en curso. Antes la misma pantalla daba −6,0 %, −9,5 % y −6,4 % para septiembre frente a agosto.
- **Sin pedidos, «—», no «0,00 €»**: de enero a junio hay horas (db/217) y ningún pedido (`bolt_order` empieza el 01/07/2026).
- **El 01/07/2026 se deja a medias** y apuntado como límite conocido: cambiarlo es mover el CHECK de db/217 y hacer una excepción de ese día, y eso lo decide Camilo.

→ [[Visibilidad#Los gráficos (25/10/2026)]]

## 2026-10-23 · Combustible: la revisión de la ventana fija

Una verificación aparte, con lo que da Mapon en crudo en 45 repostajes (36 de producción fuera de la muestra), antes de desplegar la ventana fija. Las decisiones:

- **La lectura de cada lado se busca en toda la serie que se pide** (72 h antes y 48 h después), no 12 horas: el 0524MMZ del 05/10, aparcado casi 20 h nada más repostar, era un rojo de verdad (un 71 %) que se quedaba «sin medir» y db/216 le habría borrado. Sin lecturas de antes no se reintenta: son del pasado.
- **db/216 solo toca lo que auditó el código de antes**, por la versión del detalle (< 3), que el código nuevo escribe siempre. La marca de la boya (`regla: 'ventana'`) solo está cuando la ventana mide, y lo que queda a medias entre el despliegue y la migración habría recibido una boya vieja falsa. Y un reintento ya no devuelve una boya de la regla de antes.
- **La corrección del techo va por km**, como lo de entre medias; la centralita, solo sin km y con lecturas a pocos minutos. Se mezclaban las dos fuentes en una misma cuenta.
- **La aguja al despertar, solo si sube**: si la lectura de después llega tras un hueco y sube 3 L o más en 10 minutos, vale la de pasados 5. Se descartó saltar siempre esos 5 minutos: cambiaba unos 30 de 108 y algunos a peor (al despertar parado el aforador baila; el de los Ioniq siempre llega tras un hueco).
- **El dibujo va de T − 60 a T + 90** y la lectura lejana se dice al pie; el eje, con la lectura más baja y la más alta.
- **Se dice cuándo la cifra la deciden los km** (más de la mitad de los litros y uno como poco). Se descartó una cifra de L/100 km para los Ioniq (Mapon no da su gastado: no hay con qué medirla) y tratar como mínimo lo corregido cuando lo que había más lo pagado pasa del techo (quitaría el color a quien paga más de lo que cabe); eso último, la ficha lo dice.

Medido en la muestra (94, Mapon de verdad): la boya de 62 verdes, 5 amarillos, 5 rojos y 6 sin color con la regla vieja a 70, 3, 3 y 2; los tres del 3110KSM ya se miden; el GPS, igual en los 94. → [[Combustible#La revisión de la ventana fija (23/10/2026, tarde)]]

## 2026-10-23 · Combustible: la boya con la ventana fija (db/216)

*«Aquí hay un error de auditoría ya que dice que le falta el 100% de gasolina, pero porque mapon dio los datos después de repostar, audítalo con el nivel de combustible 15 minutos antes del excel y luego media hora después del excel.»* El 1212MJY (22/10 17:46, 30,69 L) salía rojo, un 95 %: Mapon no vio la parada en el surtidor, y la que dio empezaba con el depósito ya lleno, así que «antes de parar» ya era después de repostar.

Las decisiones:

- **La boya mide el nivel del aforador 15 minutos antes y 30 minutos después** de la hora del repostaje (la del Excel o la del correo), para Petroprix y para Ballenoil. Ya no busca la parada; el GPS sigue con la suya. El techo y el mínimo, como antes, con el después a T + 30.
- **El nivel a esa hora, del lado bueno**: la última lectura a T − 15 o antes y la primera a T + 30 o después, hasta 12 horas (en la revisión, en toda la serie: arriba; aparcado el nivel no cambia), con la mediana de las de sus 10 minutos si son 3 o más y, si no, la más cercana: el aforador de los Ioniq solo lee cuando cambia.
- **Se suma lo que gastó andando entre las dos lecturas**, con los km de Mapon a 4,77 L/100 km. Medido en 70 repostajes: sin sumarlo la boya salía de mediana 2,3 L corta y daba 10 amarillos; con los km, 0,3 L y 3 amarillos. Se descartó el gastado de la centralita para esto: llega cada pocas horas (5 amarillos).
- **db/216 vuelve a medir solo la boya de lo ya auditado** (`soloBoya`: el GPS se queda y no se le pregunta a Mapon), quita la boya vieja de las columnas (la guarda en el detalle) y no pone los intentos a cero. Se descartó rehacer la auditoría entera: el GPS no ha cambiado de regla y serían cientos de preguntas de paradas y posiciones para lo mismo.

Medido en la muestra (78 con boya, Mapon de verdad): de 62 verdes, 5 amarillos y 5 rojos a 67, 3 y 3; pasan a verde el 1212MJY y el 9775LRH (rojos de mentira), el 8930KVC y el 0730MMZ; los tres rojos de verdad (8997LDK dos veces, 8512LDS) siguen rojos. El GPS, idéntico en los 94. → [[Combustible#La boya con la ventana fija (23/10/2026, db/216)]]

## 2026-10-23 · Combustible, revisión del Excel: las paradas que no son de verdad y «el último» del bot

La revisión del importador de Petroprix, con Mapon de verdad (solo lectura) y el Excel real en el entorno de pruebas. Las decisiones:

- **Una parada de Mapon de más de una hora no vale si el aforador se mueve dentro** (3 L), **ni si está lejos de la gasolinera y al acabar el depósito tiene 5 L más**: es un GPS clavado o un equipo sin señal, que Mapon pinta como una parada en el último sitio que vio. El GPS va sin color y la boya se mide sin parada. El 9521MMX («parado» 24 h en San Fernando el día que repostó en Torrejón) y el 0454MMZ («parado» 5,8 h a 9,6 km de Alcorcón, y al arrancar con 13 L más) salían rojos por los dos lados. Una parada larga con el depósito quieto sí vale: el 8512LDS y el 8997LDK siguen rojos. Se descartó no fiarse de cualquier parada de más de N horas: un coche aparcado lejos de verdad mientras se paga gasolina con su matrícula es justo lo que se audita.
- **Un turno del bot ya cerrado a esa hora no contradice a BOLT**: solo se comparan si el bot lo tenía en turno; si no, «el bot, ya cerrado», en gris y fuera de «distintos» (de 236 a 93 en el primer Excel). Si en BOLT no había nadie, el último del bot sigue siendo «solo el bot»: es la única pista. En Barcelona, que casi no abre turno en el bot, «sin turno en el bot» no se dice.
- **La misma fila del Excel con la hora corrida** (una hora, o unos segundos) **ya estaba**, aunque su clave sea otra: por si Petroprix pasa las horas de antes del 25/10 con el desfase de después. No se corrige una fila «sin saber» del cambio de hora con un Excel posterior: haría falta haber bajado el primero esa misma noche.
- **Una fila del futuro no entra**, con su porqué. **Un Excel tiene tope**: 4 MB, 20.000 filas y 25 MB descomprimido, mirado antes de abrirlo.
- **La auditoría no espera a db/215** (`origen` con `to_jsonb`), y **tiene su propia bandera**, aparte del buzón: los del Excel no dependen del correo.
- **El % de la boya y sus litros no se contradicen**: manda el % que se ve.
- **Las líneas pequeñas de BOLT y el bot, con el texto de la casa al 75 % y el triángulo de aviso**: en claro no llegaban a 4,5:1 sobre las filas teñidas.

Medido: la muestra de 73 con Mapon, 64 verdes, 5 amarillos, 3 rojos y 1 sin color. → [[Combustible#Medido el 23/10/2026 (tarde), tras la revisión]]

## 2026-10-23 · Petroprix por Excel, quién llevaba el coche en el bot, y la boya que solo mira lo que falta

*«Hay malas noticias con Petroprix y es que ellos no mandan correos por cada repostaje, entonces toca crear en el módulo un importador de excel […] no viene nombre de quién hizo el repostaje […] pero sí vamos a ver quién fue el último en cogerlo en BOLT y en el bot de WhatsApp.»* Y: *«En la auditoría, si subió tanto % por encima no importa, la auditoría va por debajo.»* En `/combustible`, «Importar Excel» sube el de Petroprix; cada fila es un repostaje sin correo en la misma lista y la misma auditoría (db/215).

Las decisiones:

- **La boya solo cuenta lo que falta**: max(0, pagado − boya) / pagado, con los mismos umbrales. Subir de más es verde. Un mínimo (aforador en su techo) que ya llega a lo pagado es verde; uno que no llega, sin color. Para todo, también el histórico: db/215 rehízo `boya_error_pct` desde lo medido. Los dos amarillos del 7909LRJ pasan a verde; el rojo del 8997LDK sigue rojo.
- **El Excel se reconoce por su cabecera exacta** y, si no es, no se importa nada. Una fila rara se aparta con su porqué y no para a las demás.
- **Sin identificador, la clave es el contenido**: la hora con segundos tal cual, la matrícula, los litros y el importe. Ni la gasolinera ni el pago, para que una corrección de Petroprix no duplique. Importar dos veces = 0 nuevas.
- **Una fila del Excel es un repostaje sin correo**: `origen = 'excel'`, sin buzón, con su clave como candado y su importación (`repostaje_importacion`).
- **Petroprix se casa por el texto exacto de la celda**, con lo mínimo normalizado y la mala codificación tal cual (las 30, alias de tipo 'texto'); si no está, por su dirección; por palabras, solo el mismo nombre («Getafe 2» no es «Getafe»).
- **Las coordenadas de Petroprix, las de su web** (29) y Parla 2 de la foto aérea (`validada`); el Ministerio falla en dos y no se usa. Guadalajara y Benalmádena, sin sede.
- **La hora del Excel es la del final del repostaje**: la parada que acabó hasta 5 minutos antes es la del repostaje; la que empieza después, no.
- **El cambio de hora, por el orden del fichero**: si dentro de la hora repetida la hora vuelve a subir, ahí empieza la primera pasada; si no se puede saber, la segunda y un aviso.
- **Quién llevaba el coche: BOLT y el bot de WhatsApp** (el turno abierto con esa matrícula, o el último cerrado en 12 h), también para Ballenoil, y si dicen la misma persona; un turno que nadie cerró se dice «sin cerrar».
- **Dos repostajes del mismo coche en la misma parada**: la boya contra la suma (el 8203LTR pagó dos veces en el mismo minuto tres días).
- **El ritmo con Mapon**: de una en una, 150 ms entre preguntas, hasta 60 por pasada (lo de 48 h primero) y los de un coche en 4 días con una sola lectura del aforador y de las paradas. Un Excel de tres semanas, en unas 5 horas.

Medido con el Excel de verdad en el entorno de pruebas: 1.866 nuevas y 0 la segunda vez, las 1.866 con su gasolinera por el texto; BOLT tiene a alguien en 1.842 y el bot en 741, la misma persona en 498 y distintas en 236 (casi todas por turnos del bot que nadie cerró), solo el bot en 7; de una muestra de 61 auditada con Mapon, 53 verdes, 3 amarillos y 4 rojos. → [[Combustible#Petroprix, por Excel (db/215)]]

## 2026-10-23 · Cada repostaje se audita con Mapon, y la fila se pinta por el peor

*«Se van a pintar las filas de la siguiente manera: con el criterio del GPS con un margen de error de menos de 700 m de verde, menos de 1600 m de amarillo y más de 1600 m de rojo. Para lo de la boya […] de verde < 35 %, de amarillo < 65 % y rojo >= 65 %.»* Cada repostaje se mira en Mapon, **en solo lectura**: a cuántos metros de la gasolinera del correo estaba el coche (la parada que cubre la hora) y cuánto subió el aforador frente a los litros del correo (medianas de 5 lecturas, con el techo corregido). La fila va con el peor de los dos y, sin dato en ninguno, sin color; los colores se calculan al leer, no se guardan. Las gasolineras son las 143 del Excel de Ballenoil (db/213) y se casan **por el nombre, nunca por el GPS**: si duda, ninguna, y se pone a mano una vez para ese nombre. *«Quita lo del estado leído no sé qué»*: fuera la columna de estado, los repetidos no salen y los que no se pudieron leer van en un aviso con su enlace. Se audita sola tras leer el buzón, a los 45 minutos del repostaje, con reintentos dos días; y a mano desde la ficha.

Las decisiones de esta tanda:

- **Mientras el aforador está en su techo y no se ha podido corregir, lo que subió es un mínimo.** Si se queda corto frente al correo no se compara (un rojo ahí acusaría al conductor del límite del aforador). Si pasa, el error es «como poco ese» y **solo puede dar amarillo o rojo, nunca verde**: un verde no se puede afirmar con un mínimo. Se escribe con «≥». *(Cambiado el mismo día, arriba: desde que la boya solo cuenta lo que falta, un mínimo que ya pasa de lo pagado es verde.)*
- **El umbral se aplica a la cifra que se ve**: metros enteros y error con un decimal. 699,6 m son «700 m», amarillo; 34,96 % es «35,0 %», amarillo. Así la cifra y su color no se contradicen.
- **Dónde estaba el coche es la parada que cubre la hora del correo**, no una de al lado: una a menos de 5 minutos solo vale si a esa hora el coche seguía a menos de 100 m (los relojes no son el mismo); si ya andaba, manda su posición. El n.º 16 decía «parado allí» de una parada que había acabado 5 minutos antes.
- **Si al correo le sobra una palabra que es de otra gasolinera del mismo sitio, es ambiguo**: «ALCORCON - EL CANO» no es Alcorcón I. Siempre antes «ninguna» que la que no es.
- **Un reintento no borra lo que ya se midió**: si Mapon no contesta a una pregunta, esa se queda como estaba.
- **La auditoría llama a Mapon por su cuenta**, fuera de la ingesta, con el motivo apuntado en `comprobar-ingesta.js` (una lista que hasta hoy solo encogía).

Medido con los 20 primeros: el GPS clava la gasolinera (2-465 m) y sale un rojo de verdad. Clot, que el Excel traía sin coordenadas, lleva las de Camilo (db/214, precisión nueva `validada`). → [[Combustible#La auditoría con Mapon (db/213)]]

## 2026-10-22 · Sanciones desempata los tramos de BOLT como Combustible

*«Sí, arréglalo también en Sanciones.»* Quién llevaba el coche en el momento de un exceso se elegía con `ORDER BY desde` a secas. Cuando dos tramos de `fv_tramo` empiezan en el mismo segundo, a veces salía la «espera» de 0 s. Un exceso de alguien que seguía conectado podía quedar `dudoso` y no avisarse. Ahora gana el tramo que llega más lejos, en Sanciones y en los «coches rodando sin nadie» de Control.

Los dos tramos son siempre de la misma persona: 3.396 pares desde septiembre, ninguno de dos. Por eso el desempate no cambia a quién, solo cuánto hace. **Lo ya registrado no se reatribuye: lo decide Camilo.** Medido en producción: de 245 excesos atribuidos, ninguno cambia de conductor ni de estado por el empate. → [[Sanciones de velocidad#Dos tramos que empiezan en el mismo segundo (22/10/2026)]]

## 2026-10-22 · Los repostajes de Ballenoil se leen solos del correo

*«Vamos con la conexión del correo telecab.es para que lea la estructura.»* Cada repostaje con la tarjeta DNI & GO llega a `datos@telecab.es`; el ERP lee ese buzón cada 10 minutos **en solo lectura** (es el de Camilo en Thunderbird: no se marca, mueve ni borra nada), con la contraseña cifrada de su ficha. Cada correo es una fila de `repostaje` (db/212), sin duplicar, también los que no se entienden («no se pudo leer», con el motivo y su texto) y los que reenvía la oficina. Cada uno con su coche y su sede —Madrid y Barcelona, en la misma pantalla—, la persona de la tarjeta (o tarjeta provisional) y quién llevaba el coche en BOLT a esa hora. Un lector por proveedor, elegido por el remitente: Petroprix, preparado. La auditoría con Mapon es la tanda siguiente. → [[Combustible]]

Tras la revisión, el mismo día: **ningún correo se pierde** —tampoco el que la base no acepta: se guarda como «no se pudo leer» con el porqué y sus partes tal cual llegaron—; se leen **INBOX y Spam**; lo de Ballenoil que no es un repostaje (promociones) no se guarda; **la firma DKIM** dice si el correo es de verdad de Ballenoil (DonDominio no deja su veredicto; los nueve directos cuadran); y **la contraseña que el servidor rechaza no se reintenta sola** cada diez minutos, para que DonDominio no bloquee la IP desde la que salen todos los correos de @telecab.es.

## 2026-10-22 · WhatsApp: pestaña «Sin Wsp» y el chat a todo el ancho

*«Si se le manda un mensaje a un número que no tiene WhatsApp aparezca en otra pestañita llamada "Sin Wsp" al lado del "Sin asignar".»* Sale de los fallos 131026 que Meta manda por el webhook de estados, sin guardar nada nuevo, y no cuenta en «Sin asignar». Fuera el párrafo de explicación de arriba, y la ventana del chat ocupa toda la pantalla con poco margen. → [[WhatsApp chat#Sin WhatsApp y a todo el ancho (22/10/2026)]]

## 2026-10-21 · Las zonas se editan desde el planificador; Usera se cierra

*«Deja editar también los nombres o crear nuevas zonas, porque los coches de Usera pasarán a Getafe y toca crear una nueva llamada Aravaca.»* «Zonas» crea una o le cambia el nombre o la ubicación, y la zona de un cuadrante se cambia en su cabecera (sus coches van con él). Los 9 cuadrantes de Usera pasaron a Getafe, Aravaca nació a 0 y, *«Elimina a Usera de la db, no la necesitamos ya»*, Usera se borró. → [[Planificacion#Las zonas: crear, renombrar y mover cuadrantes (21/10/2026)]]

## 2026-10-21 · Una J aprobada se ve al momento en la bitácora

*«Ya muestra como aprobada, ¿por qué demoró tanto?»* La bitácora guarda su rejilla tres minutos y solo la tiraba al escribir desde ella. Ahora cualquier cambio de una J, desde /justificantes o Control, la tira. *«Sí, hazlo.»* → [[Bitacora#La caché]]

## 2026-10-21 · Citas del taller también a mano

*«Dame un botón en mantenimientos para poner citas de taller a mano, no solamente por medio del excel.»* «Nueva cita» en la pestaña de las citas y «Poner cita» en la ficha del coche, con las reglas de una fila del Excel. Una cita a mano es la misma fila sin fichero, sin migración. → [[Citas del taller#A mano: «Nueva cita» (21/10/2026)]]

## 2026-10-21 · Con Mapon funcionando, no se termina el turno con el coche encendido

*«Obligatoriamente el coche debe de estar parado y apagado, sin excepción»*, y luego: *«que pase lo que está pasando ahora cuando Mapon nos diga que está fallando o la API está bloqueada, pero si Mapon está funcionando correctamente que le diga siempre que debe apagar el coche, sí o sí»*. Se le pregunta a Mapon en el momento, no a la ingesta. La puerta ya existía, pero se la saltaba cualquier coche que llevara más de 10 minutos encendido: la hora del contacto es la del encendido, no la de la lectura. → [[Fichaje#Con Mapon funcionando, apagado sí o sí (21/10/2026)]]

## 2026-10-20 · Otra tanda de códigos de lavado, hasta el 17/11

*«Nuevos códigos de ballenoil, el botón sigue vigente, mételos directamente a la base de datos.»* 338 códigos que caducan el 17/11/2026, directo en `ballenoil_codigo`; el botón del bot, hasta ese día. → [[WhatsApp]]

## 2026-10-20 · Nómina: una J en un día de vacaciones, permiso o baja no cuenta

Manda la marca, como en la bitácora. La nómina pagaba dos veces el día de vacaciones de Akieme que tenía además una J de 8 h. *«Haz la 1, y las de baja que tampoco cuenten»*. Ver [[Nominas#Una J en un día de vacaciones, permiso o baja no cuenta (20/10/2026)]].

## 2026-10-19 · El portal de conductores, con dominio propio; y antes, un entorno de pruebas en el PC

Autorizaron sacar la ficha del conductor con dominios propios: **erptelecab.es** para el ERP y **conductorestelecab.es** para los conductores (los dominios no los gestiona Camilo: se pidieron por correo). Los conductores entran con su **DNI** y un **código que llega al email** que dieron al alta. De momento ven sus **turnos** y su **puntuación semana a semana**, pero no sus horas. Cada semana tiene su propia nota, se sella el lunes y ya no cambia, y se cuenta desde septiembre, cuando nació el sistema.

Como cambia el diseño del sistema, se prueba antes en el PC: *«que sea este el entorno de pruebas antes de enviarlo directamente a producción»*. → [[Entorno de pruebas local]]

## 2026-10-14 · Las fechas de alta, las de la exportación de nóminas de RRHH

«Este excel es el definitivo que tengo de RRHH.» Las altas del sistema se corrigen con el «Inicio Contrato» de la pestaña PLANTILLA (db/200). Los contratos partidos el mismo día se juntan, y las bajas con la fecha de relleno del 04/09 pasan a llevar la suya. En ETT valen las fechas de GiGroup, no las de la pestaña PLANTILLA ETT. Las bajas recientes que la exportación aún no tiene no se deshacen. → [[RRHH#Las fechas de alta, las de RRHH (14/10/2026, db/200)]]

## 2026-10-14 · De los permisos, solo restan de las vacaciones los de asuntos propios

«Solo restan los de asuntos propios.» Para saberlo, cada permiso lleva ahora su tipo, el del convenio. Plantilla y la Ticketera lo preguntan al ponerlo, y se puede corregir. Los permisos que ya había no tienen tipo y no restan. → [[Vacaciones#El tipo de un permiso se dice al ponerlo]]

## 2026-10-19 · Vacaciones: todo empieza el 01/01/2026

«Reinicia las vacaciones desde el 1, si están dados de alta antes pues muy de malas, perdieron esos días, que empiecen a contar desde este año.» El saldo de quien entró antes de 2026 se calcula desde el 01/01/2026 y lo de antes no cuenta (ni generado, ni disfrutado, ni festivos). Era el 01/01/2025. Ver [[Vacaciones#Todo empieza el 01/01/2026 (19/10/2026)]].

## 2026-10-19 · Vacaciones: de mayo en adelante, las de la plantilla de RRHH; las de Caverel eran previstas

«Nosotros nos hicimos cargo de los trabajadores de mayo en adelante … Caverel tenía vacaciones previstas, pero las que se hicieron efectivas sí o sí es de las vacaciones de la plantilla de RRHH.» db/209 borra los 9 tramos solo-Caverel de mayo en adelante de 8 personas. Ver [[Vacaciones#Las previstas de Caverel, fuera desde mayo (19/10/2026, db/209)]].

## 2026-10-14 · El módulo de vacaciones: el saldo de cada uno, con las reglas de Camilo

«En el módulo de vacaciones, las vacaciones se van a calcular a 0,0821 día vacaciones/día a partir del día de alta que nos diga el sistema.» Por día natural (libranza y baja médica generan; la suspensión no). Cada día de permiso retribuido resta uno entero. Un festivo nacional o de Madrid trabajado más de 6 h suma 1 día. Quien entró antes de 2025 arranca el 01/01/2025. Las horas de los festivos se guardan (`festivo_horas`): el sistema calcula las nuevas, y las antiguas salen del historial de BOLT, que llega a junio de 2025. → [[Vacaciones]]

## 2026-10-14 · Las vacaciones de los Excel de RRHH, en el sistema; lo dudoso, a RRHH

«Alinéalos en el sistema, si hay unos que no cuadran me dices.» Entra solo lo que no tiene duda (db/195: 121 tramos de 2025 y 2026 que están en los Excel, caben en un contrato y no pisan nada). Lo que no cuadra no se elige a ojo: va a un Excel para RRHH. → [[RRHH#Las vacaciones de los Excel de RRHH, cargadas (14/10/2026, db/195)]]

## 2026-10-14 · El alta rápida de la ETT pide jornada y contrato

«Necesito en alta rápida poner la jornada (día o noche) y el contrato (40, 32, 20 horas), que lo de la jornada se asigne automática ahí.» Hasta entonces el alta rápida abría el contrato sin horas y la persona llegaba al planificador sin turno. Ahora las dos son obligatorias. La jornada va sola a la ficha desde el día del alta y, con vacante, sale de ella si no se marca. Las 20 horas no entran en `cat_jornada`, porque sus `dias_ct` cambiarían lo que ofrecen las vacantes de correturnos. → [[Seleccion#El alta rápida pide la jornada y el contrato (14/10/2026)]]

## 2026-10-13 · Un ticket de vacaciones, baja o permiso no se aprueba: se aplica

Laura «aprobó» las vacaciones de Chistel Carbajal y no llegaron a su ficha: «Aprobado» solo cerraba el ticket, y en «Resolver» venía marcado de primeras. «Quita aprobado y haz que ese ticket pase a hacerse efectivo ya mismo.» En los tickets que abren una ausencia, «Aprobado» desaparece (pantalla y servidor): o se aplica, o se cierra sin dárselo. db/194 aplica el de Chistel. → [[Ticketera#Un ticket que abre una ausencia no se aprueba: se aplica (13/10/2026)]]

## 2026-10-13 · Cancelar una baja programada deja expediente, con los dos motivos

«Si hay una baja programada, da también la opción de poder cancelarla, pero que se guarde como expediente con su respectiva observación del por qué se iba a dar de baja y por qué se canceló, obligatoriamente las dos.» Cancelar ya no borra la baja programada sin rastro: la pasa a `conductor_baja_cancelada` (db/193) con los dos motivos, obligatorios también en la base. Por eso programar una baja pide ya el motivo. Se ve en la ficha, en «Bajas programadas». → [[Conductores#Una baja con fecha futura se programa (13/10/2026, db/191)]]

## 2026-10-13 · La candidatura y el contrato no pueden decir cosas distintas

Aaron Borja entró por InfoJobs con contrato propio y se le dio de alta con el «Alta rápida» de ETT. Corregir después su candidatura no corrigió su contrato, y el planificador lo pintaba como ETT. Su contrato se corrigió con db/192: el mismo contrato y la misma alta, no un «Pasar a propia», que dejaría un tramo de ETT que no existió. Para que no se repita, si una edición de la candidatura cambia el tipo de contrato y la ficha tiene abierto otro, Selección pregunta y ofrece corregir también el contrato (solo si es de hasta 30 días). El «Alta rápida» avisa de que es solo para la ETT. → [[Seleccion#La candidatura y el contrato no dicen cosas distintas (13/10/2026)]]

## 2026-10-13 · Una baja con fecha futura se programa, no se da en el acto

«A los que les demos de baja por ejemplo el 15 […] no les quites la plaza hasta ese día, que siga planificado; el sistema lo quita automáticamente ese día.» Dar de baja cerraba el contrato al momento aunque la fecha fuera futura, y la persona desaparecía del planificador y del bot. No se cambió la treintena de sitios que deciden «de alta» por el contrato sin baja. La baja futura se apunta aparte (db/191), el contrato sigue abierto, las plazas se recortan a ese día, y un proceso de cada hora da la baja cuando el día termina (a las 05:00 del siguiente, por los turnos de noche). → [[Conductores#Una baja con fecha futura se programa (13/10/2026, db/191)]]

## 2026-10-13 · Los conductores ven sus turnos sin empezar turno

«Déjales la opción siempre de ver turnos sin necesidad de iniciar el turno o escribir alguna matrícula, siempre y cuando estén en la base.» El saludo del bot lleva el botón «Ver mis turnos» para quien tiene ficha, y una pregunta por sus turnos («Cuales es mi turno») los enseña en vez de devolver el saludo. Las órdenes («terminar turno») siguen yendo a su panel. → [[Fichaje#Los dos flujos del WhatsApp]]

## 2026-10-13 · En el chat, cada plantilla se ve como le llega al conductor

«En vez de "Plantilla X", simula cómo le llega al conductor el mensaje exactamente.» La forma (cabecera, cuerpo, pie y botones) se lee de Meta y no se copia en el código, para que el chat no se quede atrás si se cambia un texto en WhatsApp Manager. Cada envío guarda además su vista tal como salió. Los de antes se arman al abrir con la definición de hoy. Si Meta no contesta, se ven como antes. → [[WhatsApp chat#Cada plantilla, como le llega al conductor (13/10/2026)]]

## 2026-10-13 · Un descuento de nómina que no se hizo se anula, y se apunta lo descontado de verdad

RRHH no descontó en las nóminas de Tibus de septiembre lo que pedía el Excel a siete conductores. «Dejar descontado el monto correcto» es anular cada descuento de db/162 y, donde se descontó algo, apuntar eso con la misma fecha: la diferencia les vuelve a quedar pendiente. Así queda el rastro de los dos importes. Elian Bonilla queda fuera: Ignacio ya le había anulado el suyo el 29/09 porque pagó en efectivo. → [[Administracion#Lo que Tibus no descontó: db/190 (13/10/2026)]]

## 2026-10-11 · Una orden de motor por coche a la vez, y mirar después de cortar

El 11/10 el corte de motor que pidió Hamid al terminar entró en el 1067MJY tres segundos después de que Javier abriera su turno. Su «soltar» había leído el relé antes de que llegara el corte. Javier trabajó todo el día con un coche que al final no se dejaba apagar. Camilo eligió dos arreglos. **Uno:** las órdenes de un mismo coche van en fila. **Dos:** antes y después de cortar se mira si alguien ha abierto turno en el coche o si se ha encendido, y si es así se suelta en el acto. La fila va en memoria y no en la base: es un solo proceso, y un candado de la base tendría una conexión cogida 15 s por orden. Lo que se escape en un despliegue lo recoge la comprobación de después. Se descartó cerrar el turno antes de mandar el corte. → [[Fichaje#Una orden de motor por coche, y mirar después de cortar (11/10/2026)]]

## 2026-10-09 · En el planificador, pinchar a alguien deja ver su ficha

«En las tarjetas y en los cuadrantes, al darle clic, quiero tener siempre la opción de ver su perfil». No se añade un paso más al clic, que es el gesto más repetido del cuadrante: el selector que ya se abría lleva arriba el nombre de esa persona con «Ver su ficha», que abre su ficha de Plantilla en otra pestaña para no perder el cuadrante. Vale para la plaza en las dos vistas, el CT del cuadrante y «Cubrir», y solo se ofrece a quien puede abrir Plantilla. Después, también las tarjetas del lateral: en banquillo, quién vuelve, sin fecha y huérfanos el nombre es el enlace; en llegadas y bajas, que ya se despliegan al pinchar, va un botón dentro. → [[Planificacion#Pinchar a alguien deja ver su ficha (09/10/2026)]]

## 2026-10-09 · Las vacaciones las aprueba una sola persona: Laura Blanco

«El departamento de Laura será el único que apruebe vacaciones; el resto puede verlas pero no aprobarlas». Aprobar unas vacaciones es ponerlas en la ficha por cualquier camino, y hay siete: aplicar, cerrar o sacar de su bandeja un ticket de vacaciones, y en Plantilla cambiar la situación a vacaciones o añadir, corregir o borrar un tramo. En todas, el servidor exige la llave `/vacaciones/aprobar`. Es de una sola persona, como la de los fichajes (db/189), y no se da por rol: ni el superadmin ni el desarrollador aprueban. El resto ve todo y puede apuntar la vuelta al trabajo. → [[Ticketera#Las vacaciones las aprueba una sola persona (09/10/2026)]]

## 2026-10-09 · Lo que no cabe en una casilla se dice antes de guardar

Mercedes vio en Selección el error de PostgreSQL en inglés, sin saber qué casilla era: una pieza de la dirección (número, escalera, piso, puerta o código postal) admite 10 caracteres. No se amplían las columnas, porque `direccion` es una columna calculada con ellas. Lo que se hace es comprobar el largo antes de guardar, con el nombre de la casilla y lo que cabe, y poner el tope en el formulario para que no deje escribir más. → [[Conductores#Lo que cabe en cada casilla (09/10/2026)]]

## 2026-10-08 · El estado del coche, siempre con su historial

El 0715MMZ estaba «En taller», pero su ficha decía en el historial «Operativo desde el 10/09, hasta ahora». El desplegable de estado del planificador cambiaba solo `vehiculo.estado_operativo` y no `vehiculo_estado_hist`. Había 20 coches descuadrados (11 de Madrid y 8 de Barcelona que db/76 dejó en «Baja»). El planificador ahora pasa por `vigencia`, como la ficha de Vehículos, también para la zona. **db/188** cuadra los 20, con el estado del coche vigente **desde el día en que se aplica**: la fecha real del cambio no quedó en ningún sitio y no se inventa. Un comprobador vigila que nadie vuelva a escribir el estado sin su historial. → [[Vehiculos#El estado del coche vive en dos sitios, y van juntos]]

## 2026-10-08 · «Cita puesta para revisión» en el estado de la flota

En Mantenimientos, cada coche con cita del taller pendiente lo dice en su fila, con el día, la hora y quién lo lleva según el planificador. Las tarjetas «Tocan revisión» y «A punto» cuentan cuántos ya tienen cita. Al cruzarlo salió que las tarjetas contaban también los coches de Barcelona y la tabla no (17 frente a 15). Ahora cuentan los mismos coches que la tabla, solo los de Madrid, como el resto de Mantenimientos desde el 24/09. → [[Citas del taller#En el estado de la flota: «Cita puesta para revisión»]]

## 2026-10-08 · Las citas del taller: el responsable lo dice el planificador, y el aviso sale dos días antes

El taller manda un Excel con las citas de mantenimiento (matrícula, día y hora) y había que usarlo ese mismo día. Se sube en Mantenimientos. **El responsable de cada cita no se guarda**: es quien lleva el coche ese día y a esa hora en `f_cobertura`, la misma regla que el cuadrante. Se pregunta cada vez porque el cuadrante cambia hasta el último momento. Lo que sí se guarda es a quién se avisó, y si después lo lleva otro, la cita lo dice. **El sistema avisa solo dos días antes**, con la plantilla `cita_taller` y sus botones «Confirmo» / «No puedo ir». Lo de mañana y hoy, a mano, como pidió Camilo. Control llama desde `/control/citas-taller`, y la llamada entra en el historial del conductor como «Taller». **Solo se citan coches de Madrid vivos en Vehículos**: el resto se lista con su motivo (el 1888LTJ, de Barcelona, «el sistema debe decir que no está registrado en Madrid o en el sistema»). Una cita es un coche y un día. Si el taller cambia la hora, cambia la misma cita, y si ya se había avisado de la otra hora, toca volver a avisar. → [[Citas del taller]]

## 2026-10-07 · Barcelona: las horas semanales de cada conductor

En los reportes de Barcelona hay un Excel semanal: cada conductor, de lunes a domingo, con sus horas efectivas en BOLT (su turno de día más su turno de noche, la regla del reporte diario), el total, los días trabajados y la media. Va de menor a mayor, un 0 en rojo marca que tenía plaza y no salió, y se puede sacar la semana en curso. La semana se elige con el calendario de la casa: primero puse una lista de semanas y Camilo pidió el selector de fechas. → [[Barcelona]]

## 2026-10-07 · El chat de WhatsApp: todo guardado, y escribir gratis con la ventana abierta

Lo que escribían los conductores al bot no se guardaba en ningún sitio. Tras el bloqueo por pago de ese día hubo que cruzar a mano los fallos de Meta con los turnos para saber a quién no le había llegado nada, y no había forma de escribirles. Desde db/185 cada mensaje que entra o sale por el número queda guardado, con su origen: el bot, la oficina, una alerta, un aviso de velocidad o de turnos. El módulo /whatsapp lo enseña como un chat y deja escribir **solo con la ventana de 24 h abierta**, que es gratis. Al escribir, **el bot se pausa** 30 minutos con esa persona para no contestar por encima de la oficina, pero **los botones del turno los sigue atendiendo**. Se borra a los 180 días. Fotos, audios, plantillas de pago y asignar conversaciones quedan para una segunda fase. → [[WhatsApp chat]] · [[WhatsApp]]

## 2026-10-07 · Un estado más del coche: Policía

En la ficha del coche (Vehículos → Editar), además de Operativo, En taller, Siniestro…, ya se puede poner **Policía**: el coche lo tiene la policía y no se puede usar. Es una fila del catálogo (db/184, código `P`). Se comporta como En taller o Siniestro: no operativo y fuera de la cobertura, así que el planificador avisa de que sus conductores se han quedado sin coche y Control lo señala si se mueve. Sale en azul. → [[Vehiculos]]

## 2026-10-07 · La pantalla de acceso, sobre Madrid o Barcelona

Camilo quería un acceso «más corporativo» y «como una landing», y trajo una referencia («login así»): una foto a toda la pantalla, un saludo grande a la izquierda y el formulario a la derecha, encima de la foto. La imagen la hicimos nosotros en SVG y va con la sede: Madrid con las Cuatro Torres y la autovía, y Barcelona con la Sagrada Família, la Torre Glòries y el mar. Al elegir la sede en el formulario, la imagen cambia con un fundido. La pantalla va siempre en oscuro y conserva el acento del tema de cada uno. Ese mismo día hubo, durante unas horas, una versión sin foto (la carretera del logo con el pin como punto de fuga), que esta sustituyó. → [[Identidad visual#La pantalla de acceso]]

## 2026-10-07 · Barcelona en el ERP: se elige en el login, con su planificador y sus horas

«En el login ahora va a aparecer Barcelona o Madrid.» Barcelona no tiene fichas, altas ni libranzas: sus conductores son sus cuentas de BOLT y sus matrículas, los coches de su empresa de BOLT. Tiene un **planificador** (cada uno en una matrícula, de día o de noche, **fijo hasta que se cambia**, que es lo que eligió Camilo), un **reporte de horas** y su **Visibilidad**. Cualquier usuario puede entrar a Barcelona. Sus horas, sus coches y sus pedidos van en **tablas suyas** (db/181, db/182), no en las de Madrid: si entraran en Flota viva o en `bolt_order`, sus conductores saldrían como NN en Control y en la Bitácora, y su dinero se sumaría a la Visibilidad de Madrid. Las horas se cuentan con **la misma regla que Madrid** (`repartoTurnos`, con el plan de Barcelona): la plaza de día cuenta de 00:00 a 24:00 y la de noche de 12:00 a 12:00. Quien tenía plaza y no hizo ni un minuto, **No salió**. → [[Barcelona]] · [[Sedes]]

## 2026-10-07 · Las alertas de Control dejan de mandar WhatsApp

«Desactiva completamente esos avisos, no los necesitamos ya.» Cada alerta era una plantilla de WhatsApp a los dos controladores, y Meta cobra cada plantilla entregada desde el 01/07/2025. Eran unas 600-700 al día, casi todas de «no vuelve a la M-30» y de «rueda suelto»: unos 30 € en dos días. Ese día la cuenta se bloqueó por el pago. `db/180` pasa el modo a `test`: las alertas se siguen viendo en pantalla, pero no sale ningún WhatsApp. Se vuelven a encender desde *Ajustes*, sin migración. Los avisos de velocidad y el de turnos a los conductores no se tocan. → [[Control Alertas]]

## 2026-10-07 · Informe de jornada semanal (Control · Reportes)

Un Excel de semana en semana, **solo de la plantilla propia**, con una pestaña por jornada de contrato (40 h, 32 h…). Lleva el nombre, de lunes a domingo, el total y si cumplió. Va de menor a mayor, así que los que no cumplieron quedan arriba. Las horas salen de la rejilla de la Bitácora, para que cuadren con ella. La J suma sus horas a las de BOLT, pero solo aprobada, que es la regla de la Bitácora. La baja médica no suma, pero deja su «B» en el día; las vacaciones (V) y los permisos (P), igual. La jornada a cumplir no se rebaja por esos días. Quien no tiene la jornada en el contrato va a una pestaña aparte, sin juzgar. → [[Control Reportes#Jornada semanal · ¿cumplió sus horas? (07/10/2026)]]

## 2026-10-06 · Todos los reportes con la regla del turno, y la nota de las faltas

«Todos los reportes que usen la misma regla a partir de ahora.» El Reporte de horas, el Reporte por turnos (deja de ser «5-5»), la Bitácora y la tarjeta «Ayer · jornada» cuentan ya por el turno de cada conductor. La jornada de una persona el día D es su turno de día más su turno de noche, y el día no se cierra hasta las 12:00 del siguiente. Por eso la Bitácora se vuelve a sellar a las 12:00, antes del promedio y la calificación. De la Bitácora cuelgan las faltas, la auditoría de lunes y el reporte de la ETT, así que la siguen sin tocarlos. Lo sellado antes del 06/10 no se reescribe: esos días siguen con la jornada 05→05. De paso, el reporte de faltas («los más reincidentes») ya no pone la nota de la escala vieja («S», que ya no existe): saca la nota y el promedio de la calificación A–D. → [[Jornada y turnos#Las horas de cada turno, por conductor (06/10/2026)]] · [[Control Reportes]]

## 2026-10-06 · Las horas de cada turno, por conductor (Control y Visibilidad)

Había gente de día que entraba antes de las 05:00 y esas horas no contaban. Ahora, en Control y en Visibilidad, el turno de día cuenta de 00:00 a 24:00 y el de noche de 12:00 a 12:00 del día siguiente, siempre según el turno de cada conductor en el cuadrante. Los NN van por su hora de inicio: antes de las 12:00, día. Como las dos ventanas se solapan, cada minuto se le da a un solo turno: el planificado si cae en su ventana, y lo demás por sesiones (`services/flotaViva/repartoTurnos.js`, con su comprobador). «No terminará» y «En riesgo» siguen cerrando a las 17:00 y a las 05:00: es el estándar. La jornada (05→05), la Bitácora y el Reporte de horas no cambian. → [[Jornada y turnos#Las horas de cada turno, por conductor (06/10/2026)]]

## 2026-10-06 · Control: filtro «En riesgo», sin alerta

Un tercer filtro en Control · En directo con quien está parado (desconectado o en descanso) sin sus 8 h y aún llega si vuelve ya. Arriba van los de menos margen. No añade ningún aviso a la fila: Camilo lo pidió «sin alerta, solo un filtro». Cuando a alguien se le acaba el margen, pasa solo a «No terminará la jornada». → [[Control En directo#El filtro «En riesgo» (06/10/2026)]]

## 2026-10-06 · Control: filtro «No terminará la jornada»

Un botón en Control · En directo que deja solo a quien está conectado y, aunque siga hasta el final, no llega a su jornada, con el número al lado. El aviso conserva su código (`no_llegara`, que comparte con «No llegará» y usan el call center y el histórico) y lleva una `variante` para poder filtrarlo. → [[Control En directo#El filtro «No terminará la jornada» (06/10/2026)]]

## 2026-10-06 · Próximas incorporaciones en el planificador

Una tarjeta en la columna lateral con quien va a entrar en un coche de hoy en adelante. Salen la gente nueva y quien vuelve de vacaciones o de baja médica, esta solo si le cambiaron de cuadrante mientras estaba fuera. Cada nombre dice si es nuevo o vuelve; al pincharlo, su número, puesto, cuadrante, base y fecha, y «Ver su cuadrante» lleva hasta él. «Antes» es su última plaza anterior a la nueva, no la de la víspera de irse: con la víspera, quien volvía a lo suyo salía como cambiado. → [[Planificacion#Qué cuenta cada tarjeta, y de dónde lo saca]]

## 2026-10-06 · «Extras» para los activos, y la jornada dentro de «Editar datos»

En la ficha de quien sigue de alta, el botón «Jornada» se fue dentro de «Editar datos» (apartado Contrato, guardado como novación por su camino de siempre). En su sitio está **«Extras»**: se eligen uno o varios meses, de julio de 2026 al mes en curso, y se baja un solo Excel con el mismo formato día a día que el finiquito. → [[Conductores#Extras (06/10/2026)]] · [[Nominas#Día a día (06/10/2026)]]

## 2026-10-06 · Las extras de quien se va, día a día

El Excel «Extras pendientes» de la ficha de alguien de baja lleva una pestaña por mes con cada día: horas, J, nocturnidad, propinas, peajes y facturación. Sale de las mismas consultas que la nómina, pedidas para esa persona, y debajo del total va la fila de la nómina para comprobar que coinciden. El MBO y el descuento por utilización no se reparten por días: se deciden con el mes entero. De paso se corrigieron dos líneas del resumen: el MBO que salía 0 cuando ganaba el de facturación, y unas horas que decían estar descontadas sin estarlo. → [[Nominas#Día a día (06/10/2026)]]

## 2026-10-05 · El planificador por bases, ordenado como un iceberg

Los cuadrantes salían por número, y eso no ayudaba a decidir a quién poner en cada coche. Ahora el planificador empieza por las cinco bases (Alcobendas, Alcorcón, Canillejas, Getafe, Usera) y enseña todos los cuadrantes base a base (desde el 06/10; el primer día había que pinchar una base). Dentro de cada base van de mejor a peor: completos, luego con plazas vacías, luego sin nadie. Dentro de cada escalón, los que ruedan antes que los del taller, y más horas instaladas primero. Al abrir una base, las tarjetas cuentan solo esa.

Las horas instaladas son, turno a turno, la calificación de quien cubre el turno; el N/E cuenta la mediana de la flota. Camilo eligió esa medida y lo del taller al fondo de su escalón. Hay dos vistas: horizontal (la tabla) y vertical (una tarjeta por coche). → [[Planificacion#Las bases y el iceberg (05/10/2026)]]

## 2026-10-05 · Con Mapon caído, el turno se ficha en nuestra base

Mapon suspendió la cuenta por un pago pendiente y el bot dejó de abrir turnos: el padrón de unidades se quedaba vacío y en caché, y todo eran «No encuentro la matrícula». Ahora `mapon.js` sabe si Mapon está caído, porque mira cada respuesta y lo levanta con la primera buena. Mientras lo esté:
- el turno se abre con el coche de Vehículos y solo en nuestro libro;
- las puertas y el motor no se tocan;
- al conductor se le dice que es un proveedor externo.

Cada mensaje de error del bot termina en «comunícate con Tráfico». → [[Fichaje]] · [[Mapon]]

## 2026-10-05 · Aceptado no es entregado

El bot dejó de contestar porque Meta bloqueó la cuenta por un pago pendiente (131042). Meta aceptaba los mensajes y los daba por fallidos después, en un aviso que el webhook tiraba. Por eso los avisos de velocidad seguían como `avisado` y bajaban la letra a quien no se enteró. Ahora el webhook apunta cada estado que manda Meta (`whatsapp_envio`, db/176) y pasa a `error` el aviso de velocidad cuyo mensaje falló. → [[WhatsApp]]

## 2026-10-05 · Los primeros días del mes, la letra del mes cerrado

La calificación va por mes natural y pide 5 días, así que del 1 al 5 de cada mes toda la flota salía N/E: la vista daba el periodo más reciente y el N/E del mes nuevo tapaba la letra del mes cerrado. Ahora, mientras el mes en curso no llega a 5 días, la vista da la del mes cerrado (db/175), y los chips lo rotulan («Es la letra de septiembre…»). Es lo que la documentación ya decía que pasaba. El 05/10 recuperaron su letra 190 personas. → [[Calificacion de conductores]]

## 2026-10-02 · Barcelona en el bot: cada uno, los coches de su sede

Los conductores de Barcelona abren turno y abren y cierran coches por el bot sin tener ficha: los reconoce su cuenta activa de BOLT de la empresa de Barcelona. La regla de las sedes pasa de «un coche de otra sede no se toca» a «el coche tiene que ser de la sede de quien lo coge».
- Su motor ni se corta ni se suelta: se lleva desde Mapon.
- No les salen «Ver mis turnos» ni «Código de lavado»: allí aún no hay planificador ni Ballenoil.
- La oficina con `/puertas` abre los coches de las dos sedes (lo eligió Camilo).
- Los viajes de la empresa siguen siendo de Madrid.

→ [[Fichaje]] · [[Sedes]]

## 2026-10-02 · Las cuentas de BOLT de Barcelona, solo en la base

El bot de WhatsApp va a tener que reconocer a los conductores de Barcelona, y de ellos no hay fichas. La empresa de BOLT de Barcelona entra en `flota` con su sede y el padrón la lee **en la misma vuelta** que las de Madrid, guardando de qué empresa es cada cuenta (db/174). Las horas no se traen, y ninguna pantalla de Madrid ofrece esas cuentas para enlazar: las vistas y las tres consultas que enseñan cuentas sin dueño las dejan fuera. Son dos listas en `CONFIG_BOLT`, porque la de siempre la recorren las horas, los coches y el mapa. → [[Sedes]] · [[BOLT]]

## 2026-10-02 · Los coches de Barcelona, cruzados con BOLT y Mapon

Primero BOLT, luego el sistema y por último Mapon. Vuelven tres «bajas» que eran traslados, entran ocho coches de BOLT Barcelona que no estaban y el 3814KYG pasa a Madrid (db/173). Cinco se quedan para una persona: las fuentes no se ponen de acuerdo. Un coche de Barcelona va en estado «B» para no entrar en el cuadrante de Madrid. → [[Vehiculos]]

## 2026-10-02 · El desarrollador abre puertas por serlo

`/puertas` es una llave manual que no trae ningún rol, y el bot le contestaba a Camilo «tu usuario no tiene permiso». Como con «Usuarios y permisos», el desarrollador entra por su rol; el superadmin, no. → [[WhatsApp]] · [[Usuarios y permisos]]

## 2026-10-01 · Organización, tanda 3: lo que se deja, lo que se archiva y lo que sobra

El motor de notificaciones del convenio (Hito 6) se queda sin enchufar, pero ya no falla: pedía `template_code` a una tabla que lo llama `code`. Los 13 scripts de un solo uso de la migración (y el SQL del reset) van a `scripts/archivo/`, y siguen funcionando. De los 30 exports sin uso, 15 se quitan, uno se enchufa (la lista de jornadas que la ficha de Plantilla llevaba copiada a mano), 7 se quedan con su porqué en la lista nueva de `inventario-exports` y 8 son ganchos de prueba. El ERP deja de poder escribir en Google Sheets: `sheets.js` queda en tres lecturas y con permiso de solo lectura. → [[Comprobadores]] · [[RRHH]]

## 2026-10-01 · El traspaso Selección → Conductores, por la capa de servicio

Selección creaba y daba de alta a la persona entrando en los repositorios de Conductores, Documentos y la propia Selección por los 4 últimos puentes. Ahora lo que coordina está en servicios (`candidaturas.service`, `conductores.service` con `realizarAlta`), las incorporaciones son de Selección, y el paso a propia recibe la comprobación de papeles de quien llama. Sin puentes y con 0 incumplimientos de capas. Una traza de 42 casos contra el código de antes salió idéntica. → [[ARQUITECTURA]]

## 2026-10-01 · Organización, tanda 2: se cierra la Fase 2

Fuera 22 de los 26 puentes y los ficheros muertos (padrón de BOLT sobre la hoja, el layout oscuro de julio, `config/bolt.js` vacío y dos lienzos de Obsidian). Los 4 que quedan tapan que el traspaso Selección → Conductores entra en repositorios de otro módulo: se quitarán cuando ese traspaso pase a la capa de servicio. El layout por defecto pasa a ser el de gestión. → [[ARQUITECTURA]]

## 2026-10-01 · Organización, tanda 1: lo que estaba roto sin que se viera

Del análisis de huérfanos salieron cosas rotas sin avisar: tres PDF sin logo desde la mudanza a `modules/`, cuatro pruebas que no arrancaban o fallaban por haberse quedado atrás (no por el código) y `comprobar-ingesta` acusando a dos ficheros que solo importaban una regla pura de Mapon. Arreglado todo; las dos llamadas reales a Mapon que faltaban (zonas y ciclo de bloqueo) quedan apuntadas con su motivo. Las 26 pruebas y comprobadores sin base pasan. → [[Comprobadores]] · [[Trampas conocidas]]

## 2026-10-01 · La traza por Slack, en varios canales

La marca de Slack de cada conductor pasa a llevar una lista de canales (db/171) en vez de uno, y `Dialogo.formulario` gana la selección múltiple (`multiple: true`) para todas las pantallas. → [[Control En directo]] · [[Componentes de la casa]]

## 2026-10-01 · «No saldrá» con motivo y «Traza por Slack», en Control

Seis motivos para el que no va a salir (error de planificación, asuntos propios, baja médica sin justificar, baja médica justificada, herramientas auxiliares, caso específico), con comentario obligatorio. Le quita las alertas de horas porque ya se sabe por qué no sale, lo saca de las campañas y se cuenta por motivo en el Histórico. Y una marca de en qué canal de Slack quedó la traza (todos menos `datos`); el ERP no escribe en Slack. Una vigente de cada por conductor y jornada (db/170). De paso, `Dialogo.formulario` obliga también en los textos y devuelve el valor inicial de una lista, que desde el 17/09 se perdía. → [[Control En directo]] · [[Componentes de la casa]]

## 2026-10-01 · La velocidad solo baja la letra si el aviso fue fiable y se mandó

Calificación 2.1: de los excesos solo cuentan los `avisado`. Los dudosos, simulados y fallidos ya no bajan la letra; en septiembre suben 12 personas, entre ellas Edison Roman Vera Farfan, de C a A, que llevaba cinco excesos dudosos del 3784LFV que no eran suyos. A él se le quitan de su expediente (db/169) sin borrar las filas, que son la marca de «ya procesado». El cron rehace una vez el mes cerrado si se cerró con otro modelo. → [[Calificacion de conductores]] · [[Sanciones de velocidad]]

## 2026-09-30 · Usuarios y permisos, también para Ignacio

El módulo `/usuarios` deja de ser solo del desarrollador: entra también quien tenga la llave `/usuarios`, que es de una sola persona (db/168) y tiene Ignacio. No se le dio el rol de desarrollador porque abre la base de datos y las migraciones. Quien entra por la llave no da el rol de desarrollador ni toca la cuenta del desarrollador. → [[Usuarios y permisos]]

## 2026-09-30 · El BI se refresca de madrugada, no cada hora

El refresco de los hechos del BI (horas, ingresos, km) pasa de cada hora a una vez al día, a las 04:30. `bi_hecho_km_dia` tardaba 27 s de media y hasta 63 s, y en una base de 1 CPU ponía la CPU al 100 % cada hora a y cuarto: lo notó Camilo al abrir el ciclo de bloqueo de motor justo a las 12:15. El BI enseña hasta ayer; lo de hoy, con el botón de refrescar. → [[Base de datos]]

## 2026-09-30 · Sin repaso: el motor solo lo bloquea el conductor al terminar

Se quitó el repaso, que cada diez minutos cortaba todo coche parado de los que habían pasado alguna vez por el fichaje, y el corte del cierre automático. Camilo: «los únicos que bloquearán son los conductores cuando inicien turnos y terminen; el sistema no bloquea nada sino que suelta». El ciclo de cada coche —bloqueado al terminar, suelto al empezar, fuera del ciclo si Tráfico lo suelta para el taller— se ve en un módulo nuevo (db/167, solo permisos). → [[Ciclo de bloqueo de motor]] · [[Fichaje]]

## 2026-09-30 · Nada de lo que manda órdenes toca un coche de Barcelona

El corte de motor, las puertas y el turno ya no tocan un coche de otra sede, pase lo que pase en el libro: el 1888LTJ, de Barcelona, se quedó cortado varios días porque la matrícula de **ejemplo** del bot era la suya y un viaje de prueba lo metió en el repaso. Camilo: «que no toque coches de Barcelona». La sede se mira en la misma puerta por la que sale todo corte (`fichaje.motor`), no solo en el repaso. → [[Fichaje]]

## 2026-09-29 · Aviso: deja al pasajero fuera de la M-30 y no vuelve

Si alguien deja al pasajero **fuera de la M-30** y a los **15 minutos** sigue por allá —cerca, alejándose o dando vueltas, a 1 km o más de la M-30, en espera o en descanso—, el mapa le pone un reloj y sale un WhatsApp a los controladores. Acercarse está bien. Los desconectados no cuentan (eran finales de turno). Un aviso **por pasajero dejado**, no por franja (db/166). → [[Mapa de flota]] · [[Control Alertas]]

## 2026-09-29 · Quien escribe la matrícula se queda el coche

Si el coche figura con otra persona, su turno se cierra como relevado **aunque no pulsara «Entregar coche» y aunque al que entra no le toque ese coche**: el que empieza en una matrícula es el nuevo responsable. Se anota lo que falte (el botón, el cuadrante) y al otro se le avisa. El motor no se corta en el relevo; si al que lo tenía se le bloquearía, antes el coche tiene que estar parado y apagado. Y abrir turno sigue siendo de **todo conductor de alta**, como se desplegó el 28/09. → [[Fichaje]]

## 2026-09-28 · Una matrícula, un equipo de Mapon

Los coches con dos equipos en Mapon usan **solo el que da GPS, CAN y corte de motor**, y el mismo en todo el ERP: fichaje, km, odómetro, mapa y Vehículos (`mapon.elegirEquipo`). A igualdad se queda el que ya se usaba, para que no bailen. Antes cada parte cogía uno distinto y el 5886LBZ medía con un equipo sin GPS ni CAN. La unidad vieja se sigue teniendo que dar de baja en Mapon. → [[Mapon]] · [[Trampas conocidas]]

## 2026-09-28 · El bot del conductor, ordenado

Todo conductor de alta sigue el mismo camino: saludo con su nombre de pila → escribe la matrícula → **empieza su turno** (se le desbloquea el motor) → siempre los mismos botones: *Abrir puertas · Cerrar puertas · Entregar coche* y *Código de lavado · Ver mis turnos · Terminar turno*. «Voy al relevo» pasa a llamarse **Entregar coche** (se pulsa al salir hacia el compañero: desde ahí se cuentan los km de la entrega). El bloqueo de motor al terminar sigue encendiéndose persona a persona. **No se usa la palabra «fichaje» con el conductor**: esto es custodia del coche, no registro de jornada, y llamarlo igual invitaría a confundirlos. → [[Fichaje]] · [[WhatsApp]]

## 2026-09-28 · Los turnos, de hoy a 7 días

«Ver mis turnos», la pestaña «Por conductor» de Cobertura (semana actual) y el aviso de los cuadrantes enseñan **de hoy al mismo día de la semana que viene**, no la semana de lunes a domingo: lo que ya pasó no interesa. Los relevos van con fecha. → [[Planificacion]]

## 2026-09-28 · Los códigos de lavado de Ballenoil vuelven, hasta el 15/10

La última tanda de bonos (566, vencen el 17/10) entra por db/164 y el botón vuelve al bot; desde el 16/10 deja de salir solo. El PIN de repostaje no vuelve. → [[WhatsApp]]

## 2026-09-27 · La casa pasa a ser corporativa

Un solo acento (el oro del logo) para lo que se pulsa o está elegido; superficies lisas sin cristal, resplandor ni degradados; IBM Plex Sans; y ningún emoji en pantalla. Los temas comparten superficies y cambian solo el acento. El ámbar de las vistas pasa a ser **aviso**. El vídeo de 4,9 MB de la marca se sustituye por un SVG que sigue al tema, y la carga es esa marca animada en CSS (se descartó HyperFrames: daría otro vídeo, de pago y con colores fijos). → [[Identidad visual]]

## 2026-09-25 · Recaudación: la apertura se corrige anulando, no pisando

La caja daba −540,05 € sin que faltara dinero: la apertura restaba 884,40 € de dos entregas del Excel con fecha futura que Ignacio anuló después. db/163 anula la apertura vieja y apunta otra de 25.509,87 €; la caja queda en +344,35 €. Un importe de dinero no se sobrescribe: se anula con motivo y se apunta de nuevo. → [[Administracion]]

## 2026-09-25 · Recaudación: los descuentos de nómina de septiembre

El Excel de recaudación por nómina de septiembre (hoja «Cierre») entra como 67 movimientos de nómina firmados por Ignacio Cafferata, el responsable. Por migración, una sola vez; lo que esté mal se anula con su motivo. → [[Administracion]]

## 2026-09-25 · Los tickets cuentan desde el 24/09/2026

Cambio de planes sobre el «solo este mes»: las bandejas y la barra traen solo lo pedido desde el 24/09/2026, un corte fijo (no una ventana que se mueve, para que lo pendiente no desaparezca solo). Se puede mover con el ajuste `ticketera_desde`. → [[Ticketera]]

## 2026-09-25 · RRHH partido en la barra, solo en pantalla grande

En pantallas de 1.536 px o más, el cuadro de RRHH se parte en Casos de nómina, Casos de baja médica, Vacaciones y Permisos, cada uno abriendo la bandeja filtrada; por debajo sigue siendo uno. Lo que no cae en ninguno va a «Otros de RRHH», que solo aparece si tiene algo. → [[Ticketera]]

## 2026-09-25 · Inspección: gato y llave de ruedas, sin botiquín

Dos elementos más en la inspección de vehículos y uno menos. El botiquín se apaga en el catálogo en vez de borrarse (la historia lo tiene apuntado) y deja de leerse también en las inspecciones de antes. → [[Inspeccion de vehiculos]]

## 2026-09-25 · Los tickets de cada departamento, arriba y solo los del mes

Las cinco bandejas de tickets salen del menú lateral y pasan a la barra de arriba, un cuadro por departamento con sus pendientes del mes. Las bandejas traen solo lo pedido este mes (por la fecha del formulario): lo anterior es, casi todo, de la hoja vieja, y se queda en la base sin salir. El formulario de «Operaciones 1.0» se lee cada 10 min por la ingesta —la tarea estaba mal anidada y no corría; entraban por un cron de 2 h— y solo las filas nuevas, sin escribir nada en su hoja. → [[Ticketera]]

## 2026-09-25 · Una sola foto del ahora para el mapa y Control

Qué hace cada coche y cada conductor en BOLT ahora mismo se calcula **una vez** (`services/flotaViva/ahora.js`) y lo leen todos: el mapa, En directo, el panel de Flota viva y el aviso de sueltos. Se rehace solo cuando la ingesta o el motor avisan de que ha entrado algo, y nunca dos a la vez. Control refresca ese ahora cada 10 s, como el mapa, sin recalcular el cockpit. Y dos apuntes en el mismo segundo se desempatan con una regla sacada de los datos (gana busy sobre waiting_orders), la misma en la foto y en el motor; la auditoría de km sigue con la suya, que no acusa. → [[El ahora de la flota]]

## 2026-09-25 · Cada uno pide corregir su fichaje, y aprueba una sola persona

Quien ficha puede pedir que se corrija lo suyo —una hora, o una jornada que no fichó—, sin llave aparte: viene con el fichaje. Es una **petición**: el fichaje no cambia hasta que se aprueba, y un rechazo lleva su porqué. Aprobar (y también corregir a mano y confirmar horas) es de **una sola persona**, la de la llave `/fichaje/revisar`: la base no deja que la tengan dos, y ni superadmin ni desarrollador aprueban por su rol. Quien aprueba se aprueba también lo suyo. → [[Fichaje]]

## 2026-09-24 · Ballenoil sale del ERP entero

Ya no se trabaja con Ballenoil: se reposta en **Petroprix**, que no necesita nada de los conductores. Se quitan el **PIN de repostaje** (del bot, de la pantalla de Administración y de la parada «Pendiente de alta en Ballenoil»: RRHH tramita y la ficha queda de alta) y los **códigos de lavado** (el botón del bot, el importador y su cron). La pantalla `/administracion` se va con ellos y lleva a sus tickets; **la llave `/administracion` se queda**, porque por el prefijo es la que cierra `/administracion/tickets`. Las columnas `pin_ballenoil` / `obs_ballenoil` y la tabla `ballenoil_codigo` se quedan en la base por lo ya escrito. → [[Seleccion]] · [[WhatsApp]]

## 2026-09-24 · El fichaje de coche se enciende persona a persona

Iniciar turno suelta el motor y terminarlo lo bloquea, pero ya no para una lista de teléfonos en una variable de entorno: se enciende a cada conductor desde el planificador y a cada persona de la empresa desde `/usuarios`. Un coche solo se bloquea si todos los que lo llevan fichan; si no, se queda libre. → [[Fichaje]]

## 2026-09-18 · El alta se cierra en Selección, no en RRHH

Quien completa los datos y genera la ficha **ya está dado de alta**: el contrato está abierto, el turno puesto y BOLT enlazado. Las paradas de «Listo para RRHH» y «Pendiente de Ballenoil» no añadían nada que la persona necesitara para trabajar, y Ballenoil sale del recorrido. Lo que le falta a partir de ahí es un coche, así que el planificador recibe el aviso siempre —con vacante para aceptar o rechazar, sin vacante hasta que se le dé una plaza. → [[Seleccion]] · [[Planificacion]]

## 2026-09-18 · Los papeles se pegan, y sus fechas no se teclean

Un documento se sube desde el explorador, arrastrándolo o pegando el pantallazo con el ratón encima de su línea. Y ya no se piden emisión ni caducidad: eran dos fechas por papel tecleadas con la imagen delante y salían mal —en un alta real el carné decía 12/12/2024 donde el papel ponía 12/02/2024—. El reverso del DNI y del carné dejan de ser obligatorios; el frente no. → [[Documentos]] · [[Seleccion]]

## 2026-09-17 · Los km salen del odómetro del coche

Se deja de medir con la estimación del GPS y se pasa al cuentakilómetros del cuadro. El GPS se quedaba un 4 % corto en la flota y **mucho más** en coches sueltos: el 0454MMZ marcaba 45 km contra 518 reales. Los coches sin CAN siguen con GPS y lo dicen en pantalla. → [[Km por odometro CAN]]

## 2026-09-17 · El corte de tramos vale para todos, cerrados incluidos

Tres intentos hasta acertar. Un tramo «desconectado» puede durar días y le colgaba al último conductor todos los km que el coche hiciera después. → [[Corte de tramos]]

## 2026-09-17 · Un trayecto se reparte por donde pasa, no cuenta entero donde empieza

Un trayecto de 249 km y siete horas que arrancó a las 04:45 —un cuarto de hora antes de abrir la jornada— metía la mañana entera en el día anterior. A Carlos Borelli le quedaban 52 km en 8,2 h de trabajo. Eran 330 trayectos y 22.302 km mal colocados en diez días. Ahora los metros se prorratean por el solape con la ventana.

## 2026-09-16 · Cuentas fantasma

A quien le suspenden la cuenta de BOLT se le presta otra para que pueda salir a trabajar. El sistema permite **enlazar** esa cuenta a la persona por un rango de fechas: sus horas y sus km son suyos, la bitácora dice «horas de cuenta fantasma» y Control enseña su nombre real con el aviso. Solo lo pueden hacer dos personas y **cada acción queda auditada** con fecha, hora, IP y dispositivo. → [[Conductores]]

## 2026-09-16 · El bloqueo de motor ya funciona

Mapon concedió el permiso y se probó en un coche real: la orden llega en dos segundos y con el corte puesto no arranca. **Regla de oro: nunca cortar con el contacto puesto** — el coche arranca y anda, pero ya no se deja apagar. Por eso el fichaje no deja terminar turno con el contacto puesto. → [[Fichaje]]

## 2026-09-15 · La calificación cuenta por mes y desde el alta

Libranzas, bajas, vacaciones y permisos valen 8 h para que no hundan la media; los días con horas en BOLT valen lo que hicieron; y los días que tocaba salir y no se salió **sin justificar valen 0**. Quien no tiene ni trabajo ni plan no cuenta. → [[Calificacion de conductores]]

## 2026-09 · Adiós a las hojas

El sistema deja de leer Google Sheets y lee solo PostgreSQL. Las hojas quedan como destino de informes, no como fuente. → [[Base de datos]] · [[Google Drive y Sheets]]

## 2026-09 · Una sola puerta de entrada

BOLT y Mapon entran por **una** función cada cinco minutos y escriben en PostgreSQL; las pantallas leen de ahí y no llaman a las APIs. Una llamada de flota alimenta a todo el mundo. → [[Ingesta]] · [[Flota viva]]

## 2026-09 · La jornada es 05:00 → 05:00

El día natural no sirve para esta flota: parte los turnos de noche por la mitad. Todo lo que cuenta horas o kilómetros usa la jornada operativa. → [[Jornada y turnos]]

## 2026-08 · Un módulo por negocio

El código se reparte en módulos con sus capas (controlador → servicio → repositorio) y desde fuera se entra por el `.service`. Hay comprobadores que lo vigilan. → [[Arquitectura]] · [[Reglas de la casa]] · [[Comprobadores]]

## 2026-08 · Migración desde cero

Se arranca de un único fichero de RRHH, la identidad la manda el **DNI** y el enlace con BOLT se hace por teléfono. Los teléfonos duplicados del Excel se comieron a cinco personas en la migración: por eso hay que leer el informe de errores. → [[Base de datos]]

Relacionado: [[INDICE]] · [[Estado y pendientes]]
