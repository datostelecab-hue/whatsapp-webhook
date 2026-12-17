---
tags: [modulo, rrhh, vacaciones]
actualizado: 2026-12-17
---

# Vacaciones

`/vacaciones` (`modules/Vacaciones/`): el **saldo de vacaciones** de cada persona con contrato abierto, debajo de su nombre, y en su ficha de dónde sale cada número. Solo se mira. Poner, corregir o borrar unas vacaciones sigue siendo de [[Conductores|Plantilla]], con la llave de aprobar, que tiene una sola persona ([[Ticketera#Las vacaciones las aprueba una sola persona (09/10/2026)]]). Desde el 25/11/2026 (db/285) es **Diana**, que asume RR. HH.; antes, Laura Blanco.

Se construye sobre el histórico de vacaciones cargado de los Excel de RRHH ([[RRHH#Las vacaciones de los Excel de RRHH, cargadas (14/10/2026, db/195)]]).

## La cuenta (Camilo, 14/10/2026)

| | Qué | Cómo |
|---|---|---|
| **+** | Generadas | **0,084 días por cada día que genera, con un máximo de 1,85 al mes** (los festivos van aparte). Cuentan desde el alta que dice el sistema (la del contrato abierto). Genera un día en el que trabajó **más de 4 horas** (4 justas, no), uno con una **J aprobada**, **cada día de baja médica** o **cada día de permiso retribuido** (también los de asuntos propios), también los que habría librado. Ver [[#0,084 por día con un tope de 1,85 al mes (12/11/2026)]]. Del 06/11 al 12/11/2026 eran 0,05882 sin tope; antes, 0,0821 por día natural. |
| **+** | Festivos trabajados | **1 día entero** por cada festivo nacional o de la Comunidad de Madrid en el que trabajó **más de 6 horas en su jornada** (6 justas no), **desde el 01/10/2026**. Los de septiembre para atrás se pagaron en la nómina y no suman. **No entran en el tope.** Ver [[#Los festivos de septiembre para atrás, pagados (06/11/2026)]]. |
| **−** | Vacaciones disfrutadas | Los días de vacaciones que ya pasaron **y le tocaba trabajar**: los dos días que libra en esas vacaciones (puestos a mano) no cuentan; en las de antes, sus libranzas del planificador. **Sin cuadrante** (antes del 03/09/2026, o sin plaza) **cada día cuenta 5/7**: una semana gasta 5 (17/11/2026). Ver [[#Los dos días que libra, a mano (06/11/2026, db/233)]]. |

**Los asuntos propios ya no restan de aquí** (desde el 29/10/2026): tienen su banco aparte, abajo. Ningún permiso toca el saldo de vacaciones.

- **Quien entró antes de 2026 empieza el 01/01/2026** (desde el 19/10/2026; hasta entonces, el 01/01/2025): lo anterior no cuenta para nada. Quien entró después, desde su alta. Las vacaciones de un contrato anterior no cuentan. Ver [[#Todo empieza el 01/01/2026 (19/10/2026)]].
- **Lo programado** (vacaciones de mañana en adelante, ya puestas en la ficha) no toca el saldo de hoy. Se enseña aparte, con lo que quedará después.
- El saldo puede ser **negativo**: ha disfrutado más de lo generado.

Las decisiones de Camilo, el 14/10/2026: los permisos se descuentan del saldo, y luego, *«Solo restan los de asuntos propios»*; para los antiguos, desde el 01/01/2025; las suspensiones no generan; y el festivo suma solo si se trabajó más de 6 h.

## Sin cuadrante, 5 días de cada 7 (17/11/2026)

Camilo, con las vacaciones de **HAMID OUAHHAJ** del 27/08 al 10/09/2026: *«Recalcula todas las vacaciones teniendo en cuenta de que ahora todo es por días laborales. En ese lapso, solo cuenta 5 días por cada 7 que tengan, ya que recuerda que tienen dos días de descanso y no los habíamos calculado así antes»*.

- Un día de vacaciones en el que **no se sabe qué libraba** (antes del planificador, 03/09/2026, o sin plaza) **cuenta 5/7**: una semana de vacaciones gasta 5, porque todos libran dos de cada siete. Como la baja sin plaza hasta el 12/11. Hasta hoy contaban todos.
- Los días con cuadrante siguen igual (no cuentan sus libranzas), y las vacaciones con sus dos días puestos a mano también.
- Con días a 5/7 salen decimales: se enseñan redondeados a dos. En la ficha, la columna «Libranzas» dice «N sin cuadrante, a 5 de cada 7».
- **No hace falta recalcular nada a mano**: el saldo se calcula cada vez, así que todas las vacaciones quedan recalculadas solas.
- **Hamid**: 15 naturales; los 7 de antes del 03/09 gastan 5 y de los 8 con cuadrante libra 2: **11, no 13**. Su saldo, 6,90. En producción cambia el saldo de **46 personas** (58 tramos de vacaciones de antes del 03/09, 658 días naturales).

## Los permisos retribuidos generan, como la baja (17/11/2026)

Camilo, con la paternidad de **HAMID OUAHHAJ** (ficha 23: dos permisos retribuidos seguidos, del 05/01 al 22/02 y del 23/02 al 17/05/2026): *«esos días todos cuentan como 8 horas, con el límite de 1,85 días al mes … esos dos tramos suman a sus vacaciones»*. Y lo hizo **regla para todos los permisos**, no solo los suyos (eligió él; así es también en el convenio: el permiso retribuido es tiempo de trabajo).

- **Cada día de permiso retribuido genera como uno de 8 h**, también los que habría librado, con el **tope de 1,85 al mes**. Igual que la baja médica.
- **Los de asuntos propios también** (son un permiso retribuido: la nómina ya los paga como tal). Su banco de 2 días al año no cambia y siguen sin restar de las vacaciones.
- **Cada día cuenta una vez**, por lo primero que tenga: trabajo, J, baja, permiso. Un día que trabajó dentro de un permiso cuenta como trabajado.
- Siguen **sin restar** del saldo. Las suspensiones siguen sin generar.
- En la ficha, el mes a mes tiene una columna **«Permiso»**, y el resumen de lo que genera dice cuántos días de permiso.
- **Hamid**: 125 días de permiso cuentan (8 de enero también trabajó y cuentan una vez); de enero a abril llega al tope cada mes. Lo generado pasa de 10,00 a 17,90 y su saldo, de −3,00 a 4,90 (17/11/2026). Les sube también, un poco, a las otras 8 personas con permisos este año.

## La baja por paternidad o maternidad genera (11/12/2026, db/325)

Camilo: «Sí, generan». Cada día de la situación `nacimiento` genera como uno trabajado, con el tope del mes, igual que la baja médica y el permiso retribuido. Es también lo que dice la ley (art. 38.3 ET). No gasta vacaciones. En la ficha sale en «Asuntos propios, permisos, paternidad, libranzas y suspensiones» y, si la tiene, en su columna de la tabla mes a mes.

Las paternidades que estaban como permiso o baja médica (fichas 23, 322, 99 y 317) dan el **mismo saldo** al pasarlas: ya generaban igual. Comprobado con la copia del 11/12: ficha 23, 18,66 generadas; ficha 99, 11,01. Ver [[Ausencias#La baja por paternidad o maternidad (11/12/2026, db/325)]].

## 0,084 por día con un tope de 1,85 al mes (12/11/2026)

Camilo: *«0,084 Dias generan por dia laborable completado. Con un maximo de 1.85 dias al mes, el límite no tiene en cuenta los días festivos trabajados»*. Y lo que lo cierra (eligió él):

- **Un día laborable completado** es el de siempre: más de 4 h, una J aprobada o un día de baja médica.
- **Las bajas médicas** (*«ahí es que se aplica más que todo el límite de 1,85 días … ya que no tiene días de libranza, y cada B equivale a 8 horas»*): cada día de baja genera, también los que habría librado.
  - Un mes entero de baja daría 30 × 0,084 = 2,52 y se queda en 1,85.
  - Hasta ese día, la baja en su libranza no sumaba y, sin plaza, valía 5/7.
- **El tope es por mes natural.** Cada mes genera 0,084 por día, como mucho 1,85 (es decir, a partir del día 23 ya no suma más). Lo generado es la suma de los meses.
- **Los festivos**, aparte y sin tope.
- **En la ficha**, en el mes a mes, la columna «Generadas» dice *«en el tope»* y, al pasar el ratón, lo que daría sin él.

**Las horas de un festivo son las de su jornada**, no las del reloj (Camilo: *«no tomes literal de 00:00 a 23:59. Dependiendo del turno, si empieza el día festivo a las 20:00 y termina a las 04:00 hizo 8 horas en su jornada del día festivo»*).
- Se cuenta su turno de día de esa fecha (00:00 → 24:00) más su turno de noche (12:00 → 12:00 del día siguiente). Es la regla de la bitácora y de Control (`horasDelFestivo`, con `repartoTurnos.porPersonaYDia`). Hasta entonces eran las horas del día natural, las de la nómina.
- **db/240** vuelve a calcular los festivos desde el 01/10/2026: los marca como pendientes y el cron de cada hora (minuto 20) los rehace.
- En la copia local, el 12/10 pasa de 66 a 74 personas con más de 6 h: 10 cambian de lado, casi todas de noche (de 3,2 h a 9,0 h, de 4,6 h a 10,4 h…).

**Lo que cambia**, en la copia local a 27/10 (143 de alta, sin db/240 todavía):

| | Antes | Ahora |
|---|---|---|
| Generadas | 837,5 días | 1.172,4 días |
| Saldo medio | 1,40 días | 3,74 días |

**El Excel de la bitácora no es de saldos**: es el calendario «Vacaciones por meses» (ver [[Bitacora]]). El desglose por mes del saldo (generadas con su tope, festivos, disfrutadas y saldo al acabar el mes) se ve en la ficha.

## Asuntos propios: un banco aparte (29/10/2026, db/225)

Camilo: *«siempre, por conductor, debe de sumarse dos días al año de asuntos propios; si no lo ha usado, en vacaciones debe de quedarse el banco de asuntos propios aparte. En la suma que haces me sale que resta a las vacaciones: que no reste, él se restará solo»* y *«habrá una nueva situación en la plantilla, aparte de suspendido, vacaciones, etc.: asuntos propios, que resta él mismo en el módulo de vacaciones, pero ambos serán separados»*.

| | Qué | Cómo |
|---|---|---|
| **+** | Sumados | **2 días por cada año natural** desde el que se le calcula (2026, o el año de su alta). Enteros, **sin prorratear**: quien entra en octubre tiene sus 2. **Lo que no coge se queda en el banco**: en 2027 suma otros 2 encima. |
| **−** | Cogidos | Cada día en la situación **«Asuntos propios»** resta uno entero. Un permiso de los de antes con el tipo de asuntos propios cuenta igual. |

- **No toca el saldo de vacaciones**, ni lo programado. Los días de asuntos propios **sí generan** vacaciones, como un permiso.
- **Es una situación de la plantilla**, al lado de «Permiso retribuido» (`cat_estado_conductor.asuntos_propios`, db/225): ausencia de un día con vuelta, no libera la plaza, en la bitácora es una «P», en el planificador sale «con PERMISO», y **en la nómina cuenta como un día de permiso retribuido** (las 8 h de siempre, `nominas.repo.ausenciasDelPeriodo`). Lleva el tipo del convenio `PR_ASUNTOS_PROPIOS` sin preguntarlo. No necesita la llave de vacaciones.
- **«Asuntos propios» ya no es un tipo de permiso**: no sale en «¿Qué permiso es?» de Plantilla ni de la Ticketera, y el servidor lo rechaza en un permiso con el aviso de que se elija la situación. En la Ticketera, «Aplicar» ofrece «Asuntos propios» en la lista de ausencias.
- **El de Víctor Rafael Requena Obispo** (01/09/2026, el único del año según Camilo) pasa con db/225 de permiso a la situación nueva: con los datos del 27/10 le quedaban 19,79 días de vacaciones (antes 18,79) y le queda **1 día de asuntos propios** (2 − 1).
- **En la pantalla**: debajo de cada nombre, al lado del saldo, «Asuntos propios N días»; una columna con «lo que queda de lo sumado»; un KPI con los días por coger entre todos; y en la ficha un **extracto aparte** (sumados, cogidos, le quedan, lo programado). En el Excel, sumados, cogidos y programados.
- Lo cuenta la misma función pura (`saldoDe` → `asuntosPropios`); el comprobador lo prueba (2 al año, sin prorratear, acumulado en 2027, en negativo, el permiso viejo).

### El tipo de un permiso se dice al ponerlo

Si un permiso es de asuntos propios lo dice su **tipo**: los del convenio (art. 22, `leave_type`), guardado en `conductor_estado_hist.leave_type_code`. Hasta el 14/10/2026 no lo pedía nadie (solo lo tenía el de Víctor Requena, de db/196). Ahora:

- **Plantilla** (cambiar la situación o añadir un tramo): al elegir «Permiso retribuido», un segundo paso pregunta «¿Qué permiso es?», con «Otro (ninguno de estos)» al final (asuntos propios ya no está: es su propia situación desde el 29/10/2026). **Corregir** un tramo de permiso deja cambiar el tipo, y el historial de situaciones lo enseña debajo de la etiqueta («Sin tipo» si no lo tiene).
- **Ticketera**: «Aplicar» un permiso pregunta lo mismo antes de ponerlo.
- El servidor comprueba el tipo contra el catálogo (`conductores.repo.tipoDePermiso`). Solo vale en un permiso: en otra situación se ignora. «Otro» o vacío guardan NULL.
- db/199 pone las tildes a los nombres del catálogo («Acompanyamiento» → «Acompañamiento»). Los códigos no cambian.

La cuenta es una función pura, `vacaciones.service._saldoDe`, con su comprobador: `node scripts/comprobar-vacaciones-saldo.js` (32 casos).

## Los festivos

`festivo` (db/197) guarda los doce de cada decreto de la Comunidad de Madrid: los nacionales y los que fija la Comunidad. Los dos locales de cada municipio no entran.

- 2025: Decreto 93/2024 (BOCM del 26/09/2024).
- 2026: Decreto 75/2025 (BOCM del 25/09/2025).
- **Los de 2027 hay que añadirlos con una migración** cuando salga su decreto (hacia septiembre de 2026).

**Las horas de cada persona en cada festivo** van en `festivo_horas`. Son las de la [[Nominas|nómina]]: viaje más espera de BOLT, por día natural de Madrid, y dos cuentas que se pisan cuentan una vez (`nominas.service.horasDelDia`). Hay tres tramos:

| Festivos | De dónde salen las horas |
|---|---|
| Desde el 01/07/2026 | Las calcula el sistema desde `fv_tramo`: un cron horario en `app.js` (minuto 20). Se rehacen hasta 4 días después del festivo, porque BOLT manda tramos con retraso. Mientras tanto la ficha dice «Calculándose». |
| Del 25/07/2025 al 02/05/2026 | db/198: sacadas del historial de cambios de estado de BOLT con la misma cuenta que `fv_tramo` (script «Scripts de análisis/vacaciones-modulo/festivos-horas-bolt.js»). Se comprobó contra la nómina el 15/08/2026: 106 de 107 personas iguales al minuto, y nadie cambia de lado de las 6 h. |
| De enero a mayo de 2025 | **Sin datos.** BOLT no devuelve nada de antes de mediados de junio de 2025: el 01/06/2025 sale vacío y el 20/06/2025 ya trae datos. No suman, y la ficha lo dice. |

### Los festivos de septiembre para atrás, pagados (06/11/2026)

Camilo: *«quita las vacaciones generadas por festivos de septiembre para atrás ya que esas sí fueron pagas»*. Un festivo hasta el **30/09/2026** (`FESTIVOS_PAGADOS_HASTA` en `vacaciones.service.js`) no suma vacaciones aunque lo trabajara más de 6 h: se pagó en la nómina. Sigue saliendo en la ficha, con sus horas, como **«Pagado en nómina»**; desde el 01/10/2026 cada festivo trabajado suma su día, como antes. Las horas se siguen guardando igual (`festivo_horas`): solo cambia lo que suman.

En la copia del 27/10: **302 días menos a 126 personas** (80 de ellas de alta), sobre todo del 15/08 (77), del 01 y el 02/05 (45 y 46) y de Semana Santa (36 y 41). A quien más, 7 días (Carlos Arturo Borelli, Rachid Lakraa, Javier Sánchez Núñez, Elian Fernando Bonilla). Siguen sumando 36 festivos, los de octubre.

## La pantalla

Se diseñó con la skill de UI/UX, sobre la identidad de la casa ([[Identidad visual]]).

- **El saldo va debajo de cada nombre**, como lo pidió Camilo. El número lleva su signo y la palabra «Saldo», y en rojo solo si es negativo: el color no va solo. Si tiene algo programado, al lado va lo que le quedará. Si está de vacaciones hoy, una etiqueta lo dice.
- Columnas: contrato, desde cuándo se le calcula, generadas, festivos, disfrutadas, asuntos propios y programadas. En el Excel de la lista van además el saldo, el saldo tras lo programado y el DNI.
- KPIs: personas, días por disfrutar (la suma de los saldos a favor), en negativo y de vacaciones hoy. Los dos últimos son atajos a su filtro. Filtros por saldo (en negativo, más de 30 días, de vacaciones hoy) y por contrato.
- **La ficha es un extracto**: cada línea con su signo y de dónde sale, y el saldo debajo de la raya. Detrás, las tablas de festivos (horas trabajadas y si suma), de vacaciones (con la celda o fila del Excel de donde salieron) y de permisos y suspensiones. Arriba, «Abrir en Plantilla».

## Cambiar unas vacaciones ya aprobadas (16/10/2026)

Camilo: *«que en el módulo de vacaciones se puedan editar las vacaciones aprobadas pero solo a futuro, las que pasaron no, pero siempre ligado todavía al ticket de requerimiento»*.

En la ficha, la tabla de **Vacaciones** lleva una columna **«Ticket»** (el chip con su código, que abre la Ticketera) y, en las que todavía no han pasado, un lápiz **«Cambiar las fechas»**. Solo lo ve —y solo lo puede usar— quien tiene la llave de aprobar (Laura Blanco): la exige el servidor, la pantalla solo esconde el botón.

| Cómo están | Qué se puede cambiar |
|---|---|
| **Ya pasaron** (terminaron antes de hoy) | nada |
| **Empezadas** (desde hoy o antes) | solo la **vuelta**: adelantarla —como pronto, que terminen hoy— o retrasarla. El primer día ya pasó y se queda; el diálogo ni lo pregunta |
| **Aún no han empezado** | las dos fechas, **a partir de mañana** |

Hoy cuenta como pasado: es un día que ya se está viviendo. También se puede cambiar el motivo.

**Siguen unidas a su ticket.** Se corrige la MISMA fila (`conductor_estado_hist`, con su `ticket_id`), no se borra y se crea otra. Si salieron de un ticket, el ticket **no se reabre ni cambia de estado** (sigue «ejecutado»), pero:

- su **resolución** pasa a decir las fechas nuevas: *«Aplicado: Vacaciones del 23/10/2026 al 03/11/2026 (cambiadas el 16/10/2026)»*;
- su **historia** apunta el cambio y quién lo hizo: *«Vacaciones cambiadas desde Vacaciones: antes del 21/10/2026 al 01/11/2026, ahora del 23/10/2026 al 03/11/2026.»*

Las que no salieron de un ticket (las de los Excel, las puestas a mano) se cambian igual, sin ticket que apuntar.

Por debajo: `PUT /vacaciones/api/conductor/:id/vacaciones/:filaId` → `vacaciones.service.cambiarVacaciones` (las reglas, en `validarCambio`, pura) → `plantilla.service.editarAusencia` (la llave y la corrección del tramo) → `ticketera.service.anotarCambioDeVacaciones`. Al corregir el tramo, el «Activo» de fondo se parte como al añadirlo ([[Conductores#Un tramo "Activo" abierto es el fondo, no un obstáculo]]): sin eso, alargar o mover unas vacaciones de quien volvió de una baja chocaba con su tramo «Activo» y no se podía. Otra ausencia en medio sigue avisando de cuál estorba.

Ensayado sobre copias temporales de los estados y los tickets reales (21 casos, entre ellos las vacaciones del ticket RH-20261016-10659, del 21/10 al 01/11, y las de la ficha 69, con dos «Activo» de fondo). Las reglas puras, en `scripts/comprobar-vacaciones-saldo.js`.

**Y lo mismo en Plantilla** (16/10/2026, Camilo: *«Sí, bloquéalo también en Plantilla»*). Las dos puertas pasan por la misma regla, `services/vacacionesAFuturo.js`:

- **Corregir** unas vacaciones en Plantilla: las mismas tres filas de la tabla de arriba.
- **Borrar** unas vacaciones: solo las que **aún no han empezado**. Borrar unas empezadas es borrar días que ya pasaron; si vuelve antes, se adelanta la vuelta.
- En la ficha de Plantilla, las vacaciones pasadas ya no tienen lápiz, y las empezadas no tienen papelera. El servidor lo vuelve a mirar.
- **Solo las vacaciones**: una baja médica, un permiso o una suspensión se siguen corrigiendo y borrando como antes, porque el parte de una baja suele llegar después.

Ensayado también por la puerta de Plantilla, sobre copias temporales (28 casos en total).

## Solo plantilla propia (16/10/2026)

Camilo: *«quita a la gente de la ETT, a ellos no les damos vacaciones»*. La lista y las fichas del módulo son **solo de plantilla propia** (136 personas ese día, de 223 con contrato abierto): a los de ETT las vacaciones se las da la agencia, y aquí no llevan saldo. Si alguien abre por enlace la ficha de uno de ETT, se le dice: *«… es de ETT: sus vacaciones se las da la agencia, no nosotros, así que aquí no lleva saldo»*. Ya no hay columna «Contrato» ni filtro Propia/ETT.

Sus ausencias **se siguen poniendo en su ficha** de Plantilla (es lo que lo aparta del cuadrante); solo dejan de salir en este módulo.

## Todo empieza el 01/01/2026 (19/10/2026)

Camilo: *«Reinicia las vacaciones desde el 1, si están dados de alta antes pues muy de malas, perdieron esos días, que empiecen a contar desde este año»*.

- El saldo de quien entró **antes de 2026** se calcula desde el **01/01/2026**. Lo de antes **no cuenta para nada**: ni lo generado en 2025, ni las vacaciones que cogió entonces, ni los permisos, ni los festivos trabajados. Unas vacaciones que **empezaron en 2025** y acaban en 2026 **no restan nada**, tampoco sus días de 2026 (12/11/2026, Camilo, con las de Jorge Humberto Romero Gutierrez del 22/12/2025 al 16/01/2026: *«Que esas −16 no existan … empezó en 2025, que le reste 0»*). Hasta entonces restaban sus días de 2026. En la ficha salen a 0 con «empezaron en 2025».
- Quien entró en 2026 sigue igual: desde su alta.
- Es una sola constante, `DESDE_HISTORICO` (`vacaciones.service.js`): `saldoDe` ya recortaba a esa fecha lo generado, las vacaciones, los permisos, las suspensiones y los festivos. Los festivos «sin datos» (los de antes de junio de 2025, que BOLT ya no guarda) dejan de salir.
- **Lo que cambió ese día** (134 personas de plantilla propia, con db/209 ya aplicada): 46 arrancan ahora el 01/01/2026 y cambian de saldo, 42 a menos y 4 a más (quien había gastado en 2025 más de lo que generó). El saldo medio pasa de 13,11 a 9,74 días; los saldos negativos, de 5 a 12. Lo que más baja: Javier Sánchez Núñez (65,94 → 30,97) y José Miguel Cañas del Olmo (53,94 → 23,97); lo que más sube: Leslie Andrea Arbeláez Vargas (−2,06 → 23,97) y Luis David Sarzosa Garzón (6,94 → 23,97).

## Las previstas de Caverel, fuera desde mayo (19/10/2026, db/209)

Camilo: *«nosotros nos hicimos cargo de los trabajadores de mayo en adelante … Caverel tenía vacaciones previstas, pero las que se hicieron efectivas sí o sí es de las vacaciones de la plantilla de RRHH»*, y *«Sí, quítalos del ERP»*.

`db/209` borra los **9 tramos de mayo en adelante que solo venían del Excel de Caverel** (su motivo dice Caverel y no nombra la PLANTILLA TRABAJADORES de RRHH), de las 8 personas que se le enseñaron: Carlos Eduardo Gómez Quirama (15–31/07), Elian Fernando Bonilla Ruiz (17/06–06/07), Jamal Halbouz El Kariraa (24–28/05), Juan Francisco Ruiz Cano (01–03/05), Juan Manuel Álvarez Akieme (30–31/05), Kevin Johan Ferreira Montilla (04–30/05), Soufyane El Hadri (28–30/05 y 01–08/06) y Aquila Daniel Andrade da Silva (06–13/05, baja voluntaria el 19/10).

- **El saldo sube esos días**: ensayado, Carlos Eduardo 8,82 → 25,82; Elian 26,86 → 46,86; Jamal −2,47 → 2,53; Juan Francisco 10,94 → 13,94; Juan Manuel 11,89 → 13,89; Kevin 12,30 → 39,30; Soufyane 8,94 → 19,94.
- **Se salta la llave de Laura y el «solo a futuro»**, a propósito: lo pidió y lo autorizó Camilo, y firma él (usuario 7). Cada borrado queda en `cambio_campo` como cuando la pantalla borra una ausencia, con origen `migracion`.
- Solo actúa sobre lo que está como se vio; se puede pasar dos veces.
- **Quedan sin tocar** los de tres personas que ya no estaban: Emilio Espinoza, Laurentiu Teodor Meran y Younes Hammaouda.
- Lo de antes de mayo no se toca: Caverel llevaba entonces a esa gente.

## Quien se fue: su saldo a la baja (21/10/2026)

Camilo: *«quiero ver las vacaciones generadas de la gente que fue dada de baja también»*. La pantalla trae ahora también a quien se fue **desde el 01/01/2026** (plantilla propia), con su **último contrato**. Su saldo es la misma cuenta que la de todos (`saldoDe`), pero con «hoy» en el día de su baja (`saldoPara`). Es lo que generó y no disfrutó hasta que dejó la empresa, lo que entra en su finiquito. Lo de después de la baja no cuenta: nada programado y nada que cambiar.

- La lista se abre con **«De alta»** (`filtrosIniciales`). El filtro «Situación» enseña **«De baja»** o las dos cosas. Las cifras de arriba son de la gente de alta, más una aparte, **«Dados de baja»**, con los días sin disfrutar a su baja, que filtra al pulsarla.
- Debajo del nombre: *«Baja el 21/10/2026 · saldo a esa fecha»*. En la ficha: *«Saldo a su baja (…)»*. En el Excel van la baja y su motivo.
- Quien tiene la **baja programada** (más adelante) sigue contando a hoy, como cualquiera de alta, con la etiqueta *«Baja programada el …»*. Hasta ahora esa gente no salía, porque se miraba solo el contrato sin baja.
- **Las suspensiones no generan**, ni aquí ni en la nómina. Wilson Santos Martínez (ficha 94) no se fue el 04/09: estuvo suspendido de empleo y sueldo del 04/09 al 21/10/2026 y causó baja el 21/10 (corregido directo en la base ese día, firmado por Camilo). Del 09/04 al 21/10 son 196 días, menos 48 de suspensión: 148, que dan 12,15, más 2 festivos = **14,15 días a su baja**.

Medido el 21/10/2026: **134 de alta** y **161 que se fueron desde el 01/01/2026**, con **941,5 días sin disfrutar** a su baja (3 en contra). Ojo: **11 de plantilla propia tienen la baja el 04/09/2026**, que puede ser la fecha de relleno de la carga inicial (7 sin motivo). Su saldo sale cortado ese día hasta que RRHH confirme la fecha real.

## Por día laborado (06/11/2026, db/231)

Camilo: *«De ahora en adelante las vacaciones serán calculadas a 0,05882 por día LABORADO del mes, solo si tiene más de 4 horas en ese día, sino no le suma. Toca cargar entonces desde aquí las vacaciones calculadas desde antes del 1 de julio ya que esos son los datos, a partir de esa fecha todas calculadas con las horas que tenemos en pg»*.

**Lo generado ya no sale de los días naturales**: 0,05882 por cada día con **más de 4 h** de viaje + espera de BOLT, desde que se le calcula (su alta o el 01/01/2026). Un día de 4 h justas, o menos, no suma. **Generan también** (06/11/2026, Camilo: *«las bajas médicas y días justificados sí suman también, las libranzas y ausencias injustificadas no»*) un día con una **J aprobada** (las pendientes son presuntas y no cuentan, como en la bitácora) y un día de **baja médica** que le tocaba trabajar: uno de baja que caía en su libranza no suma, como no suma la libranza. **Si no se sabe qué libraría** —no ha tenido nunca plaza, o el día es de antes del planificador (03/09/2026)—, **cada día de baja vale 5/7** (06/11/2026, Camilo: *«Supón 5 de cada 7 para los de baja sin plaza»*): una semana de baja genera como una de cinco días, sin inventarse cuáles serían sus libranzas (`BAJA_SIN_PLAZA`, `diasBajaSupuestos`). Lo generado sale de los días sin redondear; los días que se enseñan pueden llevar decimales. Cada día cuenta una vez, por lo primero que tenga (trabajo, J, baja). Las vacaciones, los permisos retribuidos, los asuntos propios y las ausencias sin justificar no generan. Las suspensiones se siguen enseñando, pero ya no hace falta restarlas. Lo demás no cambia: el festivo trabajado más de 6 h sigue sumando 1 día entero (y además es un día laborado), y las vacaciones disfrutadas restan. Las J no cuentan como horas.

**«El día» es el de la [[Bitacora|bitácora]]**, el de la persona: con dos cuentas a la vez cuenta una, y un turno de noche que cruza la medianoche es un día, no dos.
- **Desde el 01/07/2026**: `bitacora_horas` (de `fv_tramo`). Hasta el 05/10, la jornada de 05:00 a 05:00; desde el 06/10, su turno de día (00→24) o de noche (12→12). Lo de hoy y ayer suma cuando la bitácora sella la jornada.
- **Antes**: la base no tenía nada por persona (el núcleo empieza el 01/07 y [[Visibilidad|db/217]] solo guardó el total de la flota). **db/231** crea `bolt_jornada_historico`: los segundos de viaje + espera de **cada cuenta de BOLT** en cada jornada de 05:00 a 05:00 del 01/01 al 30/06/2026, sacados del historial de estados de BOLT (las mismas cachés de db/217, enteras y comprobadas). De quién es cada cuenta se decide **al leer**, día a día, como la bitácora: si estaba prestada, de quien la llevaba; si no, de su dueño. Así, **una cuenta que se enlace después trae sus días sola**.

**Comprobado**: el total de enero a junio, −0,05 % frente a db/217; julio persona a persona contra `bitacora_horas`, en 542 de 556 persona-jornadas coincide si pasa o no de 4 h, y las 14 que no son tres personas (fichas 95, 101 y 218) que llevaban el **3035LTX**, que no está en `fv_tramo` hasta el 01/08: es un hueco de la base, no de la cuenta. A Rachid Lakraa le salen mes a mes las horas de su informe de BOLT.

**La ficha** enseña un bloque nuevo, **«Días laborados, mes a mes»**: los que suman, los que se quedaron en 4 h o menos, las horas y lo generado cada mes. Sin db/231 aplicada lo dice y solo cuenta desde julio.

**Lo que cambia**, medido el 26/10/2026 en la copia: de los 144 de alta, lo generado de media pasa de 12,77 a 4,71 días, el saldo medio de 9,1 a 1,0 días, y en negativo pasan de 10 a 31.

**Cuentas de enero a junio sin enlazar.** 12 cuentas de BOLT con jornadas de esos meses no están enlazadas a ninguna ficha y llevan exactamente el nombre completo de alguien de plantilla propia (Sarzosa, Magdaleno, Espinoza, Orueta, Useche, Jaramillo y seis altas de finales de junio que ya se fueron). Sin el enlace, esos días no le suman. Once están **desactivadas en BOLT**, y «Enlazar BOLT» de Plantilla solo ofrece cuentas activas (`v_bolt_libres`). La lista está en `Scripts de análisis/vacaciones-dias-laborados/cuentas-por-enlazar.json`. **db/232 las enlaza** (06/11/2026, Camilo: «Sí, enlázalas con la migración»): lo mismo que «Enlazar BOLT» (y su línea en el historial de la ficha), firmado por Camilo con origen «migracion»; para entera si alguna ya es de otra persona. Siete de ellas tienen tramos desde julio que la bitácora selló sin dueño: db/232 les quita el sello a esas jornadas (del 30/06 al 23/09 en la copia) y **la bitácora las vuelve a sellar sola la próxima vez que se abre** (en la copia, 87 días en 2,9 s). Con eso, por ejemplo, Daniel Lanza pasa de 0 a 152 h en julio. Sus horas de julio y agosto entran también en Nóminas y Extras de esos meses si no están congelados.

## Las libranzas se mantienen en las vacaciones (06/11/2026)

Camilo: *«las libranzas que tenga se mantienen en las vacaciones. Entonces, si pido 18 días de vacaciones, me tiene que contar solo días laborales para mí, se saltan los días de libranza … Una cosa importante de las libranzas es que siempre se mantienen: si se planifica un fijo para L M eso se va a ver siempre hasta que se cambie en el planificador»*.

**Un día de vacaciones solo resta si ese día le tocaba trabajar.** Lo dice el cuadrante (`modules/Vacaciones/libranzas.js`, la regla de `f_cobertura` sin apartar a quien está ausente, porque esos son justo los días que se miran):
- un **fijo** trabaja salvo el descanso de su coche (el común o el de su turno, [[Coches sin correturnos]]);
- un **correturnos**, los días que le pusieron;
- con dos plazas a la vez, trabaja si alguna lo dice;
- la **libranza excepcional** manda: libra su día de librar y trabaja el de trabajar.

Unas vacaciones no le quitan la plaza (db/57: el cuadrante solo le aparta esos días), así que vale **la plaza que tenía ese día**. Si ese día no tiene ninguna (se la quitaron para cubrirle, o aún no está planificado), **la última que tuvo**: lo planificado se mantiene hasta que se cambie. Y si aún no ha tenido ninguna, la primera. Igual con el descanso de su coche.

**Lo que no se sabe cuenta, y se dice.** El planificador empieza en la base el **03/09/2026**: antes no hay libranzas que saltar y el día cuenta (como contaba siempre). Quien nunca ha tenido plaza, igual. En la ficha, la tabla de vacaciones dice por tramo los días naturales, **las libranzas** (que no cuentan) y cuántos fueron «sin cuadrante». A Rachid Lakraa (libra X y J), sus vacaciones del 14 al 27/09 son 14 días naturales, 4 libranzas y 10 que cuentan; las de marzo y agosto, de antes del planificador, cuentan enteras.

**Simular vacaciones** (botón de la ficha, `GET /vacaciones/api/simular/:id?desde&hasta`, no guarda nada): se ponen el primer y el último día y sale el **calendario**, mes a mes y de lunes a domingo:
- en oro, los días que cuentan;
- tachados, los que libra;
- con borde discontinuo, los «sin cuadrante», que cuentan;
- con una F, los festivos;
- con un punto, lo que ya tiene puesto.

Arriba van los días naturales, las libranzas (y qué días libra), las vacaciones que gasta y lo que **le quedaría**: el saldo de hoy menos lo ya programado y menos los días nuevos (los que ya son vacaciones no se cuentan dos veces). Con las fechas del ejemplo de Camilo, del 11/08 al 12/09/2026, a Rachid le salen 33 naturales, 3 libranzas (03, 09 y 10/09) y 30 que gasta, 23 de ellos sin cuadrante (agosto). Del 11/12/2026 al 12/01/2027: 33, 8 y 25, todo por su plaza.

Comprobadores: `scripts/comprobar-vacaciones-libranzas.js` (la regla, 14 casos) y `scripts/comprobar-vacaciones-saldo.js` (el saldo, con J, bajas y libranzas).

**Medido en la copia** (06/11/2026, 143 de alta): días que generan de media 108 (83 de trabajo, 1 de J, 25 de baja), 6,36 generadas, 5,0 disfrutadas, saldo medio 3,0 y 27 en negativo. Quien está de baja médica todo el año y **sin plaza** en el planificador no tiene libranzas conocidas: le contaban todos los días y generaba más que quien trabaja (Ignacio Nieves y William Cucunubá, 310 días de baja, 18,23). Con el **5 de cada 7** (decisión de Camilo, 06/11/2026) les salen 221,43 días y **13,02** generadas; Rachid, que trabajó 198, lleva 11,65. Lo mismo vale para los días de baja de antes del planificador de quien luego tuvo plaza (en la copia, 8 personas y 132 días). Con todo: 5,98 generadas de media, saldo medio 2,6 y 27 en negativo.

## De 2 a 6 días de libranza (17/12/2026, db/332)

Camilo: *«que se puedan agregar más días de libranza en las vacaciones de los conductores, ya que muchos libran más de 2, y que se pueda simular y aprobar»*.

Lo que cambia respecto a la sección siguiente:
- **Cuántos días:** unas vacaciones de un conductor llevan **de 2 a 6** días de la semana que libra, distintos. Antes eran dos justos. Siempre queda al menos un día de la semana que gasta vacaciones.
- **Dónde se eligen:** en los mismos sitios que antes (Plantilla, la Ticketera al aplicar, el simulador y «Cambiar»). El selector de días deja marcar de 2 a 6.
- **Lo que propone el planificador:** se marcan sus libranzas de esa semana, hasta seis. A un correturnos que libra cinco le salen los cinco.
- **El saldo:** usa los días puestos a mano sean cuantos sean. Antes, si no eran dos justos, volvía a los del planificador.
- **«Para decidir»** (Ticketera) calcula lo que gastaría cuando el planificador da de 2 a 6 días.
- **La oficina** sigue con dos días (`dosDiasLibra`, db/263).

La regla vive en `libranzas.diasLibra` (`LIBRA_MIN` = 2, `LIBRA_MAX` = 6). La base lo exige con `ck_estado_libra_dias` (db/332). Hasta aplicar db/332, poner más de dos días da un aviso claro: «falta aplicar la migración db/332». Pruebas: `test/vacaciones-libranzas-mas-dias.test.js` y `scripts/comprobar-vacaciones-libranzas.js`.

## Los dos días que libra, a mano (06/11/2026, db/233)

Camilo: *«En el simulador debe de decir los días que libra pero A MANO, porque por ejemplo Angel Lopez Gomez descansa según el planificador solo un día, pero le tenemos que saltar dos días los cuales lo elegirá Laura. Sí o sí tienen que ser dos días obligatoriamente; cuando vaya a colocar vacaciones en la situación de la plantilla o por tickets, debe de poner los días que debe de librar según las vacaciones, pero eso sí, solo es por el periodo de vacaciones: cuando vuelva debe de tener de nuevo los días de libranza que le pone el planificador»*.

**Unas vacaciones llevan sus dos días de libranza** (`conductor_estado_hist.libra_dias`, db/233: 1 = lunes … 7 = domingo). Dentro del tramo, esos días de la semana no cuentan como vacaciones y los demás sí, diga lo que diga el planificador. **Solo valen para ese tramo**: el planificador no se toca y, al volver, libra lo suyo. Siempre son **dos, distintos**: la base no admite otra cosa y la aplicación no deja poner unas vacaciones sin ellos (`libranzas.dosDiasLibra`).

**Dónde se eligen**, todos con la llave de aprobar (Laura Blanco):
- **Plantilla**, al «Cambiar situación» o «Añadir un tramo» de vacaciones: después de las fechas sale «Qué dos días libra … en sus vacaciones», con los siete días para marcar.
- **Ticketera**, al aplicar un ticket como vacaciones: la misma pregunta antes de aplicarlo.
- **Corregir** el tramo (Plantilla) o **«Cambiar las fechas»** (Vacaciones): se pueden cambiar **mientras no hayan empezado** (`vacacionesAFuturo.validarLibra`); en unas empezadas ya se han contado días con ellos. Las vacaciones de antes que aún no han empezado los piden al corregirlas.

**Lo que propone el planificador.** Al elegirlos salen marcados los que libra según su plaza la semana en que empiezan (`libranzasSugeridas`; `GET /vacaciones/api/libranzas/:id`, `/plantilla/api/conductor/:id/libranzas`, `/ticketera/api/libranzas`), con una línea que lo explica. A Angel Lopez Gomez le sale **solo el miércoles**: «elige el segundo día». A un correturnos que trabaja dos días le salen cinco y no se marca nada. Es una ayuda: quien las pone decide.

**El simulador** pide también los dos días (obligatorios) y cuenta con ellos; si el planificador dice otra cosa, lo avisa. A Angel, del 16 al 29/11/2026 librando miércoles y domingo: 14 naturales, 4 libranzas y 10 de vacaciones.

**Revisado** (06/11/2026): unas vacaciones **ya empezadas que aún no llevan sus días** (las de antes de db/233, como las de Angel Lopez Gomez del 02 al 16/11) **pueden recibirlos una vez** desde «Corregir» o «Cambiar las fechas»; una vez puestos, en unas empezadas ya no se cambian. **«Cambiar situación» a vacaciones no puede pisar otras vacaciones**: reemplazaría las que hay (y su enlace al ticket) saltándose la regla de «solo a futuro»; para moverlas está «Corregir». Y la propuesta distingue «no tiene plaza» de «según el planificador no libra ningún día esa semana».

**Las vacaciones de antes** (sin días puestos) siguen contando con las libranzas del planificador, como en [[#Las libranzas se mantienen en las vacaciones (06/11/2026)]]. En la ficha, la tabla de vacaciones dice «libra miércoles y domingo» debajo de las libranzas de las que los llevan; en Plantilla, debajo de los días del tramo.

**Antes de aplicar db/233** la pantalla no se cae: Vacaciones lee sin la columna (y cuenta con el planificador) y poner unas vacaciones avisa de que falta la migración. Comprobado en la copia local: `scripts/comprobar-vacaciones-libranzas.js` y `scripts/comprobar-vacaciones-saldo.js`, más una prueba de punta a punta de las puertas (Plantilla, Vacaciones, cambiar situación), que deja el historial como estaba.

## Corregir las que ya pasaron, auditado (24/11/2026, db/279)

Camilo: *«Necesitamos poder modificar a Tarik las vacaciones, ya que no fueron vacaciones las solicitadas por William sino que era "descanso excepcional"»* y *«Laura puede modificar vacaciones ya disfrutadas o editarlas, pero siempre auditado en base de datos»*. Y del tipo: *«Déjalos como libranza excepcional, son 6 días»*, porque *«él trabajó prácticamente todo el mes y Tráfico le dio esos días de descanso por todos los días que trabajó»*.

- **Botón «Corregir (también si ya pasaron)»** en la tabla de vacaciones de la ficha, solo para quien tiene la llave de aprobar (`/vacaciones/aprobar`, una persona). Es la excepción a «solo a futuro» ([[#Cambiar unas vacaciones ya aprobadas (16/10/2026)]], `services/vacacionesAFuturo.js`), que sigue valiendo para «Cambiar las fechas» y para Plantilla.
- Se puede **cambiar el tipo** (vacaciones, libranza excepcional, asuntos propios, permiso retribuido), **las fechas** (aunque ya hayan pasado) o **borrarlas**. Es la MISMA fila: conserva su ticket y quién la puso. Al dejar de ser vacaciones se le quitan los dos días que libra.
- **El motivo es obligatorio** y va al **libro de auditoría** (`auditoria`, db/245 y db/278) junto con quién, cuándo, la fila de antes y la de después: «Corrección de vacaciones (desde → hasta): <motivo>». Llega por `contexto.conMotivo` → `services/db.js` → `telecab.libro_motivo`. Si salieron de un ticket, el ticket lo apunta en su historia.
- **«Libranza excepcional»** es una situación nueva (db/279): días de descanso que compensan libranzas trabajadas. Es ausencia, libera la plaza (como las vacaciones), en la bitácora es una «L», **no gasta vacaciones** y la nómina **no la paga como ausencia** (los días que compensa ya se pagaron como trabajados). En la ficha sale en «Asuntos propios, permisos, libranzas y suspensiones», con «No resta». No es la libranza excepcional del planificador (un cambio de un día por otro, db/54).
- Código: `plantilla.service.corregirVacaciones` (la regla), `vacaciones.service.corregirVacaciones` (el ticket), `POST /vacaciones/api/conductor/:id/vacaciones/:fila/corregir`. Prueba: `test/vacaciones-corregir.test.js` (también que el libro dice quién y por qué: la base de pruebas firma ya con el contexto, como producción).

## Para decidir una solicitud (25/11/2026, módulo 2 del plan de RR. HH.)

El encargo: *«Cada solicitud le llega con: calificación del conductor, días disponibles, conductores ya fuera esas fechas y cobertura de planificación. Aprobación o rechazo con un clic»*. Decidido por Camilo: **en el propio ticket**.

En la Ticketera, un ticket de vacaciones abierto y enlazado lleva **«Para decidir»** (solo para quien tiene la llave de aprobar). Enseña:
- **La letra** de ahora (`v_conductor_calificacion`).
- **Los días disponibles**: el saldo de hoy (y lo programado) y, con los dos días que libra según el planificador, lo que gastaría y lo que le quedaría (el mismo simulador de esta pantalla). Si el planificador no da dos días, solo el saldo: los dos días se eligen al aprobar.
- **Quién más está fuera** esas fechas (vacaciones, baja, permiso, asuntos propios, libranza excepcional), primero los **de su zona y su turno**.
- **La cobertura de su coche**: de los días que le toca trabajar según el planificador, en cuántos nadie más lleva su coche y turno (`f_cobertura`). Se miran como mucho dos meses.

Desde ahí, **Aprobar** es «Aplicar» (con sus dos días de libranza) y **Rechazar** cierra el ticket como «Rechazado» con el motivo. `vacaciones.service.paraDecidir`, `GET /ticketera/api/vacaciones/decidir`. Prueba: `test/vacaciones-decidir.test.js`.

### El aviso al conductor, en su portal

Decidido por Camilo: **por el portal**, sin WhatsApp. En el inicio del [[Portal de conductores]], la tarjeta **«Tus vacaciones»** dice en qué quedó su última solicitud: aprobadas (el ticket «Aplicado»), no aprobadas (con el motivo que se escribió al rechazarla) o pendiente; y cuántos días le quedan (solo plantilla propia). Sale de `ticketera.service.vacacionesDelConductor` (las de los últimos 120 días, sin notas internas) y `portal.service.vacacionesDe`.

## Una baja encima de unas vacaciones (25/11/2026, db/292)

El encargo: *«si una baja coincide con vacaciones aprobadas, el ERP no cambia nada solo: muestra una alerta en Vacaciones con el conductor, los días solapados y la baja, para que Diana decida si devuelve esos días al saldo»*. La base no deja dos situaciones el mismo día: hasta hoy, «Añadir ausencia» daba error y «Cambiar situación» recortaba las vacaciones sin avisar (y perdía lo de después de la baja). Decidido por Camilo: **la baja manda y Diana decide**.

- **Al cargar una baja médica** (por cualquier puerta: Plantilla, Ticketera, Ausencias) las vacaciones que pisa se **recortan**, se **parten en dos** (el trozo de después conserva su ticket y sus dos días de libranza) o, si caen enteras dentro, **se quitan**. Los días pisados quedan en `vacaciones_solape`, **por decidir** (`conductores.repo.recortarVacaciones`).
- **En Vacaciones**: la cifra **«Solapes con bajas»** (y el filtro) y, en la ficha, el bloque **«Baja encima de sus vacaciones»** con los días, sus vacaciones (y su ticket) y la baja. Quien tiene la llave de aprobar decide:
  - **Devolverlos al saldo**: ya lo están, porque la baja recortó las vacaciones.
  - **Mantenerlos como vacaciones**: siguen contando como disfrutados (`repo.solapesMantenidos`), y salen en la tabla de vacaciones como «Mantenidas durante una baja médica», sin botones.
- El saldo se recalcula al leer, y la decisión va al libro de auditoría con su nota. Pendiente de confirmar con legal, como dice el encargo. Prueba: `test/vacaciones-solape-baja.test.js`.

## La llave

`/vacaciones`, en el grupo RRHH del catálogo ([[Usuarios y permisos]]). db/197 se la da a quien ya tenía `/rrhh` o la de aprobar vacaciones, que son 8 usuarios. **Mirar los saldos no da permiso para aprobar**: `/vacaciones/aprobar` se mira exacta (`services/aprobarVacaciones.js`) y no por prefijo.

## Lo que hay que saber

- **Los permisos que había el 14/10/2026 no tienen tipo**, salvo el de Requena: entre ellos, una baja por paternidad, dos «no se le entregó el coche» y un día compensatorio. Uno dice **«permiso por asuntos personales»** (la ficha 283, del 06/10), pero según Camilo (29/10/2026) el único día de asuntos propios del año es el de Requena: ese se queda como permiso.
- **«De dónde sale»** es el motivo del tramo. Las de los Excel lo traen desde db/195 y db/196. Las 28 de la carga inicial (03/09/2026) entraron sin él y db/201 se lo pone: la fila de la pestaña VACACIONES de PLANTILLA TRABAJADORES y, si también está, la celda de Caverel. Dos lo dicen con matiz: Molina (el sistema hasta el 29/09, el Excel de hoy el 30/09) y Aboulghazi (Caverel desde el 01/08, no el 02/08). Si un tramo no trae motivo pero sí usuario, la pantalla dice **«Lo puso X el dd/mm/aaaa»** (quién y el día que se metió; se lee de la fila, no se copia). Así salen nueve que se pusieron a mano en Plantilla sin motivo; de ellas, siete son de personas con contrato abierto y se ven en el módulo. Solo siguen con guion los dos del 04/09 que entraron sin usuario (Kevin Ferreira y Daniel Castillo).
- Wellim Matos (ficha 75) se fue 33 días, del 03/09 al 05/10/2026 (fila 29). BOLT lo confirma: de la jornada del 02/09 a la del 07/10 no tiene ni una hora. Con alta el 16/02/2026 le salen −11,2: o RRHH le adelantó vacaciones o parte no fueron vacaciones.
- ETT: sale todo el que tiene contrato abierto. Las vacaciones de quien está por ETT las paga la agencia; el filtro de contrato los separa.
- Con los datos del 14/10/2026 (ensayado en copia, antes de aplicar db/197 y db/198): 214 personas, saldo medio de 9,1 días, 8 en negativo y 15 con más de 30.

## La capacidad de la flota y las fechas bloqueadas (módulo 2, db/302, 26/11/2026)

Los «cupos y fechas bloqueadas» del encargo. Camilo: *«Siempre tiene que haber un promedio de 32.000 horas de mes previsto… si hay festivos en ese tramo, esa capacidad crece un 3 % por cada festivo… viendo siempre quién viene de vacaciones, baja médica, permisos… no son 8 horas por cada conductor, sino las horas en promedio del mes que estén haciendo: si uno me hace 12 y otro 6, la capacidad instalada es de 18 horas»*.

- **La cuenta** (`modules/Vacaciones/capacidad.js`), día a día del tramo: la **capacidad** es la suma del [[Bitacora|promedio de horas de la casa]] (últimos 30 días) de cada conductor que **trabaja ese día según el planificador** (`f_cobertura`, que ya quita a quien está de vacaciones, baja, permiso, asuntos propios…), **sin quien pide las vacaciones**. El promedio es por día trabajado: cada uno suma solo los días que le tocan. Sin promedio aún (recién llegado), 8 h. **Lo que hace falta**: las horas del mes (`vacaciones.capacidad_horas_mes`, 32.000) repartidas entre los días de ese mes, un **3 % más por cada festivo** del tramo (`vacaciones.capacidad_festivo_pct`). Se miran como mucho dos meses.
- **Para decidir** (Ticketera) lo enseña el primero: «Hay capacidad…» o, en rojo, «No se pueden aprobar más vacaciones del … al …: hacen falta X h y salen Y h; faltan Z», el día más justo y las fechas bloqueadas que pisa.
- **Al aprobarlas** (aplicar el ticket, o ponerlas en la ficha), si no hay capacidad o pisan una fecha bloqueada, **piden un motivo** (como el permiso que se pasa del convenio) y queda en la ausencia.
- **Fechas bloqueadas** (`vacaciones_bloqueo`): en Vacaciones, «Fechas bloqueadas»; las pone y las quita (con motivo) quien aprueba vacaciones. **«Capacidad»** calcula cualquier tramo sin persona.
- Con producción (26/11/2026), la flota va justa: unas 1.050 h al día contra ~1.050 que hacen falta. Del 1 al 7 de diciembre faltan 2 h; del 21 al 31, 266 h; del 7 al 25 de enero sobran 628.
- Pruebas: `test/vacaciones-capacidad.test.js`.
