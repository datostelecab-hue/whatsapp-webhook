---
tags: [modulo, operaciones, bitacora, horas]
ruta: /bitacora
codigo: modules/Operaciones/bitacora.repo.js
---

# Bitácora

El calendario de la plantilla: **qué hizo cada persona cada día** —cuántas horas, si libró, si estaba de vacaciones o de baja, si hay una J puesta—. Nació de una hoja de Excel y hoy sale entero de PostgreSQL.

- `/bitacora` — el día a día, con el panel de un día concreto.
- `/bitacora/general` — la plantilla entera contra el calendario entero.
- `/bitacora/caverel` — **Horas Caverel**: las horas mensuales del informe de BOLT de antes (abajo).
- **«Vacaciones por meses»** es desde el 17/11/2026 la pieza global `VacacionesPorMeses` (`public/assets/js/vacacionesPorMeses.js`, `.tc-vpm-*` en `telecab.css`): la misma parrilla la recicla «La oficina» de [[Vacaciones de la oficina|/mis-vacaciones]]. Desde ese día va **seguida, no mes a mes**: una tira de días que se arrastra como la bitácora general, con cada vacación en una barra entera aunque cruce de mes (para ver quién pisa a quién). El Excel sigue siendo una hoja por mes.
- **«Vacaciones por meses» en Excel** (12/11/2026): botón «Excel» en el panel de hoy y en el propio calendario. Camilo: *«el excel lo quiero en base a esto, no las que disfrutaron ni nada, quiero más que todo las proyectadas y las que pasaron hace un mes máximo… mes pasado, mes cursante y los próximos meses hasta el último que tenga vacaciones programadas»*.
  - **Una hoja por mes** con la misma cuenta que la pantalla (`bitacora.vacaciones.excel.js`, con los datos de `leerVacaciones`). Cada hoja lleva una fila por persona de vacaciones ese mes y una columna por día. Lo que ya pasó, sólido; lo programado, rayado; los fines de semana, en gris.
  - La fila **«A la vez»** va más oscura cuanta más gente falta, y el pico sale en la cabecera.
  - Al final, la hoja **«Sin vacaciones»**: quién no tiene ni un día.
  - Como mucho 15 meses vista, como la pantalla. Va con la llave de la bitácora, como el calendario.

## Las dos pantallas leen el MISMO `/api/datos`

Son dos formas de mirar la misma rejilla, ya resuelta para toda la plantilla y todos los días. Dos consultas distintas del mismo dato acabarían pintando distinto, y el día que no cuadraran **nadie sabría cuál creer**.

La rejilla empieza el **1 de junio de 2026** y son 365 días. Los índices de día se calculan en UTC a propósito, para que no dependan de la zona de quien ejecuta el proceso.

## Mensual y Nómina: los dos modos (28/12/2026)

Camilo: *«en Bitácora que haya dos modos, el modo mensual y el modo nómina (…) del 26 al 25 del otro mes. Y en el modo nómina, las horas calculadas ya al 75 %»*. El selector está arriba en las dos pantallas y cada navegador recuerda el suyo.

- **Mensual**: la bitácora de siempre. Del 1 al último día, con las horas de BOLT.
- **Nómina**: los periodos van **del 26 al 25** y se llaman como el mes en que cierran (26/11 – 25/12 es la de diciembre). El corte es el de Parámetros (`nomina.dia_corte`). Las tarjetas, la lista, el calendario, el año, las barras y los rojos de la general van con esos periodos y esas horas.

**El recorte es el de la nómina** (`nominas.esperaQuitada`, con el umbral y la exigida del panel de [[Nominas|/nominas]]), no otro parecido. Se mira el **periodo entero**: quien llega al 75 % de utilización no pierde nada; a quien no llega se le quita espera, **nunca viaje**.
- **Por días** se reparte en proporción a la espera de cada uno, así que las casillas suman el total. Al pasar el ratón se ve de cuántas horas de BOLT sale cada cifra, y la tarjeta «Horas» dice cuánta espera se ha quitado.
- **Las J no se recortan**: son horas justificadas, van aparte.
- **Hoy no entra** en la utilización del periodo (va a medias), salvo que sea el primer día.
- **Un día sellado del que hoy no se sabe el viaje** (una cuenta de BOLT que se desenlazó) se deja como está y no entra en la cuenta.

**Puede no dar al minuto lo mismo que /nominas** a quien trabaja de noche: la nómina parte los días a las 00:00 y la bitácora, por turnos, así que la madrugada del corte cae en un periodo o en el otro. Medido con la nómina de noviembre de 2026: 7 minutos en la mediana, 3 h en una de cada diez personas y 7 h la que más. **La que paga es /nominas.** Tampoco están aquí las vacaciones, la baja ni la carta de horas, que la nómina suma por su lado.

**El promedio h/día** en modo nómina va con las horas recortadas. El de la ficha, la letra y los reportes es el del modo Mensual.

Cómo está hecho: `/bitacora/api/datos` lleva los periodos (`nomina`), y las horas recortadas se piden **un mes de nómina cada vez y solo si se mira** (`/bitacora/api/nomina?mes=2026-12`). De cada día hace falta cuánto fue viaje, que `bitacora_horas` no guarda: sale de `bitacora.repo.viajePorDia`, con la misma regla que las horas. Un mes son 1 o 2 s la primera vez; los días cerrados se guardan en memoria y los cuatro últimos caducan a los tres minutos. En la pantalla no se calcula nada: `bitacoraModo.js` cambia las horas de cada persona y lo demás sigue igual. Pruebas: `test/bitacora-modo-nomina.test.js`.

## Las horas de cada día, por el turno de cada conductor (desde el 06/10/2026)

Camilo: «todos los reportes que usen la misma regla a partir de ahora». Desde el **06/10/2026** las horas de una persona el día D son **su turno de día** de D (de 00:00 a 24:00) **más su turno de noche** de D (de 12:00 a 12:00 del día siguiente), según el cuadrante; los NN, por su hora de inicio. Es la regla de Control, Visibilidad y los reportes (`services/flotaViva/repartoTurnos.js`), así que lo que sella la bitácora es lo mismo que enseñan ellos. Ver [[Jornada y turnos#Las horas de cada turno, por conductor (06/10/2026)]].

**Lo de antes se queda con la regla de antes.** Los días anteriores al 06/10 se siguen calculando con la jornada de 05:00 a 05:00 (`horasPorJornada05`), así que el sellado de las 05:35, que repasa los tres últimos días, no reescribe nada viejo. El día del cambio tiene un borde: lo que alguien de día hizo antes de las 05:00 del 06/10 cuenta en el 05 (jornada vieja) y también en el 06 (regla nueva). Es una vez y son minutos.

**Un día no se cierra hasta las 12:00 del siguiente**, porque la noche cuenta hasta esa hora. Por eso, además del sellado de las 05:35, a las 12:00 se vuelven a sellar ayer y anteayer, justo antes de recalcular el promedio y la calificación (ver el cron).

### Hasta el 05/10/2026: la jornada 05→05

La jornada operativa iba de las **05:00 a las 05:00** de Madrid, y el tramo **se recortaba por ella** — igual que en el Reporte de horas de Control.

> Un tramo que empieza a las **04:22** y acaba a las **05:36** deja **38 minutos en la jornada que cierra y 36 en la que abre**. Antes se le daba entero al día en que empezaba, y la bitácora discrepaba del reporte en unos minutos por persona.

La hora del corte sale de `services/nucleo.js` (`HORA_DIA`), no de una constante propia: el día que se mueva, esta pantalla no se puede quedar sola diciendo otra cosa.

Lo que cuenta es el **tiempo efectivo** del núcleo de [[Flota viva]]: los tramos de `fv_tramo` cuya situación está marcada como `efectivo` en el catálogo, o sea **viaje + espera**. El descanso no cuenta.

**Los solapes se funden.** Si una persona tiene dos cuentas de [[BOLT]] que se pisan, ese rato cuenta **una** vez. Y si la cuenta estaba **prestada** ese día, las horas son de quien la usaba: manda `cuenta_fantasma` sobre el titular, porque el préstamo es lo que Tráfico sabe y el sistema no. Se resuelve **por día**, porque la misma cuenta puede ser de su dueño en mayo y estar prestada en septiembre.

## De dónde sale cada marca

| Marca | Origen |
|---|---|
| un número | horas efectivas de `fv_tramo`, recortadas por la jornada |
| **V / B / P / N** | `conductor_estado_hist` + `cat_estado_conductor.marca_bitacora`. La **N** es la baja por paternidad o maternidad (db/325, 11/12/2026): una ausencia que no baja la media, en rosa (`--tc-nac`) |
| **J** | un justificante vivo (`anulado_at IS NULL`), con sus horas y su nota |
| **L** | asignado a plaza pero sin cubrir ese día (`f_cobertura`), o puesto a mano |

Las horas reales **pisan la L**: si al final trabajó, se ve que trabajó.

> [!warning] Pero CERO horas no pisa nada
> Cero no es trabajar — es justo lo que la L está explicando—. Dejándolo pisar, la marca desaparecía y el día volvía a salir en rojo como «no salió», y **no había forma de arreglarlo**: se pulsaba «Era libranza», la petición guardaba bien en `bitacora_dia`, la lectura la leía bien, y el renglón de las horas la borraba justo después.
>
> Y basta con **muy poco** para llegar a cero: la celda redondea a un decimal, así que cualquier cosa por debajo de **18 segundos** da 0,0. A Abraham Díaz le bastaron **40 segundos** conectado en BOLT el 05/09/2026.
>
> Medido el 18/09/2026: **16 días en 15 personas**, y **6 de ellos eran libranzas puestas a mano** — seis veces que alguien pulsó el botón y no pasó nada. Las horas no se pierden: se quedan en `horasBolt`, como ya se hacía con la J y con las ausencias.

### Desde cuándo cuenta cada persona: todos sus periodos (25/09/2026)

Antes la bitácora miraba solo el **último** periodo de empleo, y a quien volvió o renovó con la ETT todo lo anterior le salía en blanco, «antes de su alta». Macilon Dos Santos tenía el contrato del 22/09 en la ficha y detrás otro desde el 12/08, con antigüedad del 07/08: se escondían **231 h** trabajadas. Eran nueve personas con varios periodos.

Ahora `tramosDeContrato` (en `bitacora.repo.js`) mira todos:

- **Empieza** en la primera alta o en la **antigüedad**, la más antigua. La antigüedad cuenta porque es trabajo de verdad: siete personas tenían horas entre su antigüedad y su primera alta (María del Pilar Torres Galán, 90,7 h entre el 20/07 y el 01/08).
- **Termina** en la última baja, o en ninguna si hay un periodo abierto.
- **Los huecos entre dos contratos** salen en blanco («Sin contrato: entre dos periodos»). Si ese día hay horas, **se ven** con un borde rojo discontinuo y el globo dice «sin contrato ese día en el sistema». Esconderlas era justo lo que dejaba a alguien «sin salir» con semanas de trabajo detrás.

La cabecera sigue enseñando el alta del contrato de ahora y, si la casa empieza antes, «en la casa desde …».

**Quién sale:** toda la plantilla, vigentes y de baja. Antes el listado salía de `v_agenda`, que solo tiene a los vigentes, y a las **74 personas** que trabajaron y luego se fueron se les inventaba el nombre `#id`. Ahora sale de la dimensión de conductores (`bi_dim_conductor`). Quien tenga cuenta de BOLT pero ninguna ficha no se pinta como persona: se cuenta y se avisa (`avisos.sinFicha`).

**Se ven 60 días de futuro.** Sin eso, poner a alguien de vacaciones para mañana no se veía en ninguna parte: su ficha salía en blanco y había que acordarse. Las libranzas futuras solo se calculan **14 días**, porque más allá el cuadrante es una intención y no una promesa: cambia cada semana. Las ausencias y las J van a todo el horizonte, porque son decisiones ya tomadas y con fecha.

### Las cifras cortan en AYER, salvo las ausencias

**Hoy no cuenta todavía** (15/10/2026). Camilo, con Lucía Peralta, del turno de noche: a las 14:00 su día salía como «Ausencia» y su media bajaba de 10 h a 7,5 h, cuando su turno empezaba a las 17:00. *«La ausencia del día actual debe restarle al otro día; el día que transcurre no afecta a su promedio. Agrega al día actual "HOY": si tiene horas las pones, si no simplemente el "HOY"»*. Desde entonces:

- La casilla de hoy lleva **«HOY»** y es neutra (dorado suave): con sus horas si ya las tiene, y si no, solo «HOY». Nunca «Ausencia» ni el verde de un día cerrado. Lo ya decidido (vacaciones, baja, permiso, libranza o una J) se pinta como siempre, también hoy.
- Horas, días trabajados, media y «Ausencias» **cortan en ayer**. Lo que haga hoy entra mañana. Así cuadra con el Excel de Plantilla (`bitacora.service.mediaDelMes`), que ya cortaba en ayer. Hoy sin horas se puede justificar desde el panel del día igual que una ausencia.
- En la **bitácora general**, hoy tampoco es rojo, no cuenta en «Más rojos» y no entra en la media.
- De paso, «Sin salir esta semana» ya cuenta como salida los días con J: antes la comparación miraba la clase con su sufijo (`J jcumple`) y nunca casaba.

Nadie ha trabajado mañana, así que horas, días trabajados, media y «Ausencias» no miran el futuro.

**«Horas del mes», la tarjeta de arriba, son las de BOLT de todos los que trabajaron** (29/10/2026). Camilo: *«¿por qué la tarjeta de horas del mes de la bitácora sale con horas diferentes a Visibilidad? ¿cuál es la real?»*. Daba 24.437 h y Visibilidad 26.589 h. La tarjeta sumaba **solo a los vigentes de hoy y con sus J**: quien se daba de baja a mitad de mes se llevaba sus horas (41 personas y unas 1.800 h del 1 al 26 de octubre, propias y de ETT), y las J (unas 450 h) no son de BOLT aunque el rótulo dijera «viaje + espera». Ahora suma **las horas de BOLT de toda la lista, también de los que ya se fueron, y las de los días con marca en los que rodó; nada de J** (tienen su tarjeta al lado). Rótulo: «efectivas, viaje + espera · sin hoy». Con Visibilidad solo la separan **hoy** (aquí no cuenta) y el corte de la noche: aquí por jornada, allí a las 00:00 (del 1 al 26/10, unas 100 h). La medición está fuera del repo, en `Scripts de análisis/horas-bitacora-vs-visibilidad/`.

> [!info] Tres promedios, tres preguntas (Lucía Peralta, 15/10/2026). Ese mismo día se unificaron: ver [[Promedio de horas]]
> Con los mismos días de octubre salían **5,8 h** en su ficha, **9,23 h · A** en el planificador y **10 h** (7,5 h «contando la ausencia») en la bitácora. Ninguna estaba rota; cada una mide otra cosa:
> - **Bitácora: 10 h.** BOLT + J por **jornada** 05→05, y solo los días que salió: 10,3 + 10,5 + (8,4 + 1 h de J) = 30,1 h en 3 días. El 7,5 h metía hoy como «Ausencia», con su turno de noche aún sin empezar, y ya no pasa.
> - **Planificador: 9,23 h · A.** Es la **calificación** (`conductor_calificacion`): hasta ayer, y las **libranzas cuentan como 8 h** («descansar cuando toca no puede bajar la media»). (10,25 + 10,53 + 8 + 8 + 9,36) ÷ 5 = 9,23.
> - **Ficha: 5,8 h.** Es BI (`bi_conductor_mes`): horas de BOLT sin J ÷ **días naturales** con horas. A quien hace noche cada turno le cae en dos días de calendario (17:00→00:00 y 00:00→05:00), así que sus 3 turnos son 5 días y la media sale a la mitad: 29,1 ÷ 5. Además cuenta lo que lleva de hoy. **Una ausencia no es lo mismo**: está firmada, con sus fechas, y por eso el calendario ya la pinta atenuada. Cortándola en hoy, la tarjeta decía «8 ausencias» mientras en pantalla se veían **19 casillas azules** — misma persona, mismo mes, dos cifras distintas.

**Y la tarjeta se llama por su nombre.** «8 ausencias» de alguien que está de vacaciones se lee como un reproche, y no lo es: unas vacaciones son un derecho, no una falta. Cuando todas las del periodo son de un tipo, la tarjeta pone «Vacaciones», «Baja médica» o «Permiso»; cuando hay mezcla, **las enumera**: «Vacaciones y bajas», «Bajas y permisos». Debajo, cuántas aún no han pasado.

> [!warning] «Ausencias» ya no es esta tarjeta
> Hasta el 23/09/2026 la mezcla se llamaba «Ausencias». RRHH pidió que el día en
> que se debía salir y no se salió dejara de poner «no salió» y pusiera
> **«Ausencia»** —en la celda, la leyenda, el globo, la chapa del panel del día,
> el KPI rojo y el resumen del mes—, así que la palabra pasó a la **tarjeta roja**
> y la azul se quedó sin nombre genérico. De ahí la enumeración. Dos cajas
> llamadas «Ausencias» una al lado de la otra era el error a evitar.

### La media por día lleva dos cifras (24/09/2026)

> [!important] Desde el 15/10/2026 la grande es el [[Promedio de horas]] de la casa
> «Promedio h/día» = horas ÷ (días que salió + ausencias a 0 h), el mismo número de la ficha, la letra y los reportes. La media de los días que salió pasa a ir debajo, solo si hubo ausencias. Lo de este apartado es cómo era antes. Los días **sin plaza** y las **situaciones sin marca** (suspensión…) ya no son «Ausencia»: se pintan en gris y no cuentan.

La grande es **la media de los días que salió**: horas ÷ días trabajados (un día con J cuenta como trabajado). Un día de «Ausencia» no entra, así que ni la sube ni la baja. Nelson Ontiveros hizo en agosto 147 h en 19 días, **7,7 h**, con 4 ausencias que no se notaban en ningún número.

Debajo, **cada «Ausencia» cuenta como un día de 0 h**: horas ÷ (días trabajados + ausencias). En el caso de Nelson, 147 ÷ 23 = **6,4 h**, lo que rinde un día que le tocaba trabajar. Solo sale si hay alguna ausencia; si no, las dos cifras son la misma. Vacaciones, bajas, permisos y libranzas no entran en ninguna. Lo de antes del alta y después de la baja tampoco: esos días son `fuera` y no cuentan en ninguna cifra.

Es solo de la ficha de la bitácora (`mediaKpi` en `vistas/bitacora.ejs`). La general ordena por la media de siempre.

> [!warning] Junio no tiene horas de BOLT
> Las horas de BOLT empiezan el 30/06/2026 y la rejilla el 01/06, así que todo junio sale como «Ausencia» para todo el mundo. En la vista del año, la segunda cifra de Nelson baja a 4,1 h: 30 de sus 37 ausencias son de junio. Mirado desde julio, es 6,4 h.

## El sellado: por qué el pasado no se recalcula solo

`bitacora_horas` guarda el histórico ya calculado —una fila por conductor y jornada, en segundos— y `bitacora_sello` guarda **qué jornadas están selladas**, tengan filas o no.

La razón es sencilla: **un mes cerrado tiene que seguir diciendo lo mismo mañana**. Si las horas se recalcularan en cada carga, enlazar hoy una cuenta de BOLT que faltaba, o cambiar a alguien de plaza, movería números de hace tres meses sin que nadie lo pidiera — y esos números ya se han mirado, se han discutido y han acabado en una nómina.

Cómo funciona en `horasDeLaRejilla()`:

- Las jornadas **cerradas** se leen de `bitacora_horas` y no se vuelven a calcular.
- La jornada **en curso y la anterior** se calculan en vivo: todavía reciben tramos con retraso.
- Los **huecos** del pasado —la primera vez son todos; después, como mucho el día que el cron no llegó a cerrar— se calculan y **se sellan al vuelo**, para no repetirlo mañana.

> **Se mira el sello, no las filas.** Un día en el que no trabajó nadie tampoco tiene filas, así que buscando filas se estaría recalculando para siempre: junio entero, antes de encender la ingesta, en **cada carga de la pantalla**.

Sellar borra el rango y lo reescribe, para que un día que se quedó a cero —o una persona a la que se le desenlazó una cuenta— no arrastre su fila vieja. Va en bloques de 2.000 filas porque un INSERT de 30.000 con parámetros no cabe de una vez.

### El cron

`35 5 * * *` (Madrid), en `app.js`: al cerrar la jornada se sellan los **tres últimos días cerrados**, no solo uno, **porque BOLT entrega tramos con retraso y el de anteayer puede haber crecido**. Entra por `bitacora.service.sellarHoras()`, no por el repositorio.

Y desde el 06/10/2026, **otra vez a las 12:00** (`0 12 * * *`) para ayer y anteayer: a las 05:35 a ayer le falta la cola de su noche, que cuenta hasta el mediodía. Va dentro del mismo cron que recalcula el promedio y la calificación, y antes que ellos. Si falla, el promedio se calcula igual con lo de las 05:35.

### Resellar

`POST /bitacora/api/resellar` rehace un rango a mano. Es **solo del desarrollador** (`sesion.requiereDesarrollador`): reescribe histórico. Es la salida para cuando cambia algo que afecta al pasado **a propósito** —se enlaza una cuenta de BOLT que faltaba, se corrige un id mal puesto—, no un botón de refrescar.

## Un dato, una fuente

`horasDeJornada(dia)` lee del histórico sellado si ese día ya cerró, y calcula en vivo si no. Lo usa el **reporte de la ETT**: si ese informe contara las horas por su cuenta, dos pantallas dirían cosas distintas del mismo día **y una de ellas se le manda a un tercero**.

## La caché

La rejilla se rehace en cada carga y es cara, así que se cachea **tres minutos** — lo bastante para que un refresco no repita la consulta, y lo bastante poco para que nadie esté mirando una foto de ayer.

Pero **al escribir se tira**: al poner una J, anularla o marcar una libranza, la caché se invalida, para que el cambio salga **ya** y no dentro de tres minutos — que es cuando quien lo hizo ya se ha ido.

**Y también cuando la J cambia en otra pantalla** (21/10/2026). Aprobarla, rechazarla, rehacerla, cerrarla o reabrirla en [[Justificantes|/justificantes]], o ponerla desde Control, no avisaba a la bitácora. La J del 11/10 de Jorge Eduardo Rodríguez Lezcano se aprobó a las 17:37:51, 33 s después de ponerla, y la bitácora la siguió enseñando «pendiente» hasta que caducó la caché. Ahora toda escritura de una J pasa por `services/repo/justificantes`, que avisa a quien se haya apuntado con `avisarCambios`; la bitácora se apunta al cargarse. Comprobador: `node scripts/comprobar-cache-justificantes.js`. La pantalla abierta sigue sin refrescarse sola: hay que recargarla.

## Justificar y librar

- **Justificar** es con **horas exactas**, no con las 8 fijas. Va por `conductor_id`, que es lo que trae la vista: **el nombre no identifica**.
- **Las horas se ponen en horas y minutos, no en decimal** (29/10/2026, Camilo: *«que se puedan elegir las horas y los minutos en vez de inputarlos por números decimales: 0 h 30 m = 0,5 h justificadas en bitácora y en nóminas; es para no complicarle la vida al que lo pone»*). Son dos casillas y al lado sale lo que da en decimal («= 0,5 h»), que es como lo cuentan la bitácora y las nóminas. Lo que se manda son horas en decimal **sin redondear** (1 h 20 min = 80/60) y la J lo guarda en segundos, así que 1 h 20 min queda en 4.800 s justos y no en 1,3 h. Al **editar** se rellena con los minutos exactos (`min` de la ficha de la J): con el decimal redondeado, 1 h 20 min volvía como 1 h 18. Es el mismo campo en los dos formularios de aquí, en Control (En directo y Campañas) y al rehacer una J en [[Justificantes|/justificantes]]: `HorasMin` (`public/assets/js/horasMin.js`) o `tipo: 'horas'` en `Dialogo.formulario`. Dejarlo en blanco sigue siendo una J sin horas. Las horas admiten «7,5» por costumbre; los minutos van de 0 a 59 y el total, hasta 24 h.
- **Se elige a quién se manda: Tráfico, RRHH o Taller** (26/10/2026, Camilo: *«que tenga la opción de mandarlo a RRHH, taller o tráfico»*). Es el tipo del justificante (db/73), y decide qué área la aprueba en [[Justificantes|/justificantes]]. Desde el 18/12/2026 (db/334) la J pasa **dos aprobaciones**, y la de quien la aprueba nace aprobada: ver [[Control#Las dos aprobaciones de las J (18/12/2026, db/334)]]. Por defecto va a Tráfico, como hasta ahora. Va en los dos formularios: «Justificar un día» y el del día sin salir. La ficha del día dice «Área: RRHH». BOLT y «Por compañero» se siguen poniendo desde Control. **Editar ya no cambia el área a escondidas**: antes toda J editada aquí se guardaba como Tráfico, y una de RRHH o de BOLT acababa en la cola equivocada. Un área que no existe se rechaza (`DESTINOS` en `bitacora.service.js`; comprobador: `scripts/comprobar-cache-justificantes.js`).
- **Anular** una J no la borra: el registro queda **anulado**, no desaparecido.
- **La libranza manual** ("ese día le tocaba librar") vive en `bitacora_dia` con marca `L` y `marca_manual`. **El planificador no se toca:** el cuadrante dice lo que estaba *planificado* y la bitácora lo que de verdad *pasó*.

### Quitar una libranza (db/153, 24/09/2026)

Una libranza puede estar mal puesta, a mano o en el cuadrante. En el panel del día, **«Quitar la libranza»** sirve para las dos:

- **La puesta a mano** se borra.
- **La del planificador** (asignado a una plaza y sin cubrirla ese día) se tapa **solo en la bitácora**: una fila en `bitacora_dia` sin marca y con `sin_libranza`. Antes pide confirmación, porque sin horas el día pasa a **«Ausencia»**.
- **Se quitan las dos a la vez.** Quien pulsa el botón dice que ese día no libraba; no quiere quitar la de arriba y ver aparecer la de debajo.
- **La del planificador solo se quita de días que ya han llegado.** Una libranza futura mal puesta se arregla en el cuadrante, que es de donde sale.
- **Queda quién y cuándo** (`marcado_por`, `marcado_at`). Sale como «se quitó a mano por … el …». Se guarda también al poner una libranza. Las 76 anteriores a esto no lo tienen.
- **«Era libranza» la vuelve a poner.** Queda como libranza a mano, y `sin_libranza` se borra: la base no deja las dos cosas a la vez (`ck_bit_sin_libranza`).
- **Una J encima de una libranza quitada** va por encima, como siempre. Al anularla o rechazarla, la fila **se queda sin marca en vez de borrarse** (`quitarMarcaJ` en `services/repo/justificantes.js`). Si se borrara, el día volvería a la libranza que alguien quitó a propósito, y una J rechazada en un día de trabajo es una «Ausencia».
- La rejilla y el botón miran la libranza del planificador con **la misma consulta** (`SQL_LIBRANZAS_PLAN`). Si fueran dos, el botón podría decir «ese día no tiene libranza» sobre una casilla que la enseña.

**Esto no cambia Control ni el reporte de turnos**, que leen el planificador. Si el cuadrante está mal para días que vienen, se corrige allí.

### Las libranzas de finales de agosto (db/155, 24/09/2026)

El planificador está en PostgreSQL desde el 03/09. Antes no hay plazas, así que del 25/08 al 02/09 la bitácora daba por «Ausencia» cualquier día sin horas, también los de descanso. Se marcaron como **libranza a mano** (firmadas por Camilo) los que caen en el **patrón de descanso de septiembre** de cada persona: los días de la semana que libró la mayoría de las veces entre el 03 y el 23/09, y al menos dos. Fueron **223 días en 116 personas**. Las 96 sin patrón (bajas de primeros de septiembre, gente sin plaza) no se tocaron. Una mal puesta se quita con «Quitar la libranza».

### El permiso de escribir es una llave aparte

Abrir la bitácora es `/bitacora`. Poner la J, quitarla y marcar libranza es **`/bitacora/justificar`**, en el grupo de Aprobaciones del catálogo (`services/permisos.js`).

Antes eso era una lista de roles escrita dentro de la vista —`['trafico','desarrollador','superadmin']`— así que el de taller no podía justificar sus propias averías y **no había forma de dárselo sin tocar código**. Y la API no comprobaba nada: el candado era solo el botón.

## Horas Caverel (`/bitacora/caverel`, db/238, 10/11/2026)

Camilo: *«Tengo las horas de Caverel de mucho antes, resumida por meses, vamos a hacer un apartado en la bitácora llamado "Horas Caverel", en la cual vamos a poder visualizar las horas mensuales de este archivo por nombre, que se vea la utilización, horas totales y desglosadas por espera y viaje por el mes que se le ve ahí»*.

**El archivo** es el «Fleet Owner Earnings Report» de BOLT agrupado por meses (columna «Dynamic Timeframe» = AAAA-MM): una fila por cuenta y mes. El de octubre de 2026 va de diciembre de 2024 a octubre de 2026 y trae 4.715 filas. De ellas entran 4.632, de 1.396 personas. Se quedan fuera 20 vacías y 63 sin horas ni viajes. Del archivo se guarda:

| Dato | Columna de BOLT |
|---|---|
| Horas | «Total Online Hours»: el tiempo conectado, viaje más espera |
| Utilización | «Occupation Rate». Es la de la casa (viaje / viaje + espera), pero BOLT la redondea a un % entero |
| Viajes | «Finished Trips Count» |

**El viaje y la espera no se guardan:** viaje = horas × utilización, y espera = el resto. Así no pueden contradecirse. Llevan el redondeo de BOLT (como mucho, medio punto de las horas).

**Al sumar** (las cifras de arriba, el total de la ficha), la utilización es la del tiempo total (Σ viaje / Σ horas), no la media de los porcentajes: pesa más el mes que más se trabajó.

**Los datos entran subiendo el CSV desde la pantalla («Subir CSV»), no en la migración.** El repositorio es público y el archivo trae el DNI de cada uno («Personal Code»).
- Se guarda en `bitacora_caverel_mes` en una transacción: o entra todo o nada, y si una fila no se puede leer se dice cuál.
- Subirlo otra vez **sustituye** cada cuenta y mes (índice único `cuenta, mes`). Si el informe nuevo trae más meses, se suman los que faltan.
- Para subirlo hace falta la llave **`/bitacora/caverel/importar`** («Subir el CSV de Horas Caverel»): sustituye cifras. Para mirar basta con la de la bitácora.

**La pantalla** es el [[Componentes de la casa#El Listado|Listado]]:
- Hay una fila por persona y mes, del mes más nuevo al más viejo.
- Se puede filtrar por mes y buscar por nombre. Las cifras de arriba son las de lo que se ve.
- **La ficha** reúne todos los meses de la persona, también los de otras cuentas de BOLT suyas con el mismo DNI, con el total y la media al mes.
- Si su DNI está en la plantilla, la fila lo dice («en plantilla») y la ficha lleva a su ficha.
- El DNI no viaja a la pantalla.

## «Hoy»: las bajas médicas, por los días que llevan (12/11/2026)

Camilo: *«En bitácora, a parte de las fechas, pon los días que lleva de baja médica, ordenados de mayor a menor»*. En el panel de inicio, cada baja médica lleva sus **días naturales contando hoy**, y la lista va de la que más lleva a la que menos. Cada fila va en dos líneas, nombre y días arriba y teléfono y fechas abajo: en una columna estrecha, con todo en una, el nombre se quedaba sin sitio.

- **Desde el inicio de verdad.** La consulta de ausencias recorta `desde` al primer día de la rejilla (01/06/2026), que es lo que hace falta para pintar. Para contar los días viene además `desde_real`: una baja del 08/07/2025 salía «desde 01/06» con 165 días y lleva 493.
- **Una renovación no reinicia la cuenta.** Si la baja es otro tramo pegado al anterior, del mismo tipo y sin un día libre en medio, se cuenta desde el primero.
- Si la fecha es de otro año, lleva el año («desde 08/07/25»).

## Las piezas

```
bitacora.controller.js   las rutas (también las de Horas Caverel)
bitacora.service.js      la caché, la invalidación y la puerta del módulo
bitacora.nomina.js       el modo nómina, lo puro: los periodos del 26 al 25 y el recorte
bitacora.repo.js         el SQL: la rejilla, las horas por jornada y el sellado
caverel.service.js       Horas Caverel: leer el CSV, las cuentas, la lista y la ficha
caverel.repo.js          Horas Caverel: bitacora_caverel_mes
vistas/bitacora.ejs · vistas/bitacoraGeneral.ejs · vistas/bitacoraCaverel.ejs
public/assets/js/bitacoraModo.js   Mensual / Nómina, para las dos pantallas
```

`scripts/comprobar-horas-caverel.js` prueba lo puro de Horas Caverel: el CSV, lo que se rechaza y las cuentas.

Las llamadas de un día (`/api/dia`) van aparte del payload gordo: ese se cachea entero para toda la plantilla y 365 días, y esto solo se pide cuando alguien abre **un** día de **una** persona.

## Ver también

[[Operaciones]] · [[Jornada y turnos]] · [[Flota viva]] · [[BOLT]] · [[Base de datos]] · [[Glosario]]
