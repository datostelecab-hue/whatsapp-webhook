---
tags: [modulo, fichaje, turno, mapon, whatsapp, bloqueo-motor, registro-jornada]
aliases: [Fichaje, Fichar jornada, Fichaje de turno, Bloqueo de motor]
---

# Fichaje

Bajo el mismo nombre hay **dos cosas distintas**, y conviene no mezclarlas:

| | Fichaje de oficina | Fichaje de turno |
|---|---|---|
| Dónde | `modules/Fichaje/` → `/fichaje` | `services/fichaje.js` + `services/fichajeBot.js` |
| Quién | la gente de oficina, desde el navegador | el conductor, por [[WhatsApp]] |
| Qué registra | entrada y salida de su jornada laboral | quién lleva **qué coche** y desde cuándo |
| Tabla | `fichaje` (`usuario_id`) | el libro de turnos (`db/125`) |

Y hay una tercera con nombre parecido que no tiene nada que ver: **`registro_jornada`** es del conductor en la calle, la escribe el sistema desde los logs de [[BOLT]], y mezclarla con `fichaje` habría sido el error caro.

---

# Parte 1 · Fichar la jornada de oficina

El registro de entrada y salida, pulsado por la propia persona.

```
modules/Fichaje/fichaje.controller.js    la pantalla y la API
modules/Fichaje/fichaje.service.js       LA PUERTA: quién ficha, qué se puede corregir
modules/Fichaje/fichaje.repo.js          el SQL
modules/Fichaje/vistas/fichaje.ejs       /fichaje
```

## Dónde está el botón

**En la barra de arriba, en todas las pantallas.** No en su página: fichar se olvida, y si hay que ir a buscarlo se olvida más. Desde el 23/09/2026 hay además una entrada **«Fichar jornada» en el menú lateral**, que es donde la gente la fue a buscar.

La entrada del menú **no se puede filtrar con `puedeVer`**, porque esa función esconde todo lo que no sea una clave del catálogo y `/fichaje` no lo es a propósito. Nace oculta y la enseña el mismo `GET /fichaje/api/estado` que pinta el botón de la barra; quien lleva el registro (`/fichaje/revisar`) la ve siempre, desde el servidor. Verde mientras la jornada corre, ámbar cuando falta fichar la entrada, y en ámbar de aviso si quedó una jornada de **otro día** sin cerrar — que es el error más común y el que menos se nota.

Quién ve el botón **lo dice el servidor, no la sesión**. La cookie se firmó al entrar y puede ser de antes de que le activaran el fichaje; si esto mirara la cookie, a alguien recién marcado no le saldría hasta volver a entrar y parecería que no funciona. Por eso `GET /fichaje/api/estado` lo pregunta en cada pantalla y por eso el servicio cachea el usuario solo unos segundos.

Quién tiene que fichar se elige **persona a persona** en `/usuarios` (`usuario.ficha_obligatorio`) y nace apagado para todos — ver [[Usuarios y permisos]].

## Qué se guarda, y qué no

**Entrada, salida y dónde estaban al pulsar. Sin pausas**: dos pulsaciones al día se olvidan mucho menos que cuatro, y un registro con pausas a medias es peor que uno sin ellas.

**La ubicación se pide siempre y nunca bloquea el fichaje.** El registro de jornada es obligatorio por ley (RD 8/2019): si el navegador deniega el permiso, el GPS no coge o el móvil está en modo avión, esa persona **no puede quedarse sin fichar**. El fichaje se guarda marcado como `denegada` o `error`, y así el hueco se ve y se puede reclamar, en vez de perder el registro que la ley obliga a tener. El parte del día cuenta cuántos se guardaron sin posición.

> **Es dato personal.** Guardar dónde está un empleado obliga a informarles por escrito de que se recoge, para qué y cuánto se guarda. Eso no lo arregla el código.

Un detalle que sorprende: la geolocalización del navegador **solo funciona sobre HTTPS** (o en localhost). Si algún día se sirviera por HTTP plano, todas las ubicaciones llegarían como `error` sin que nadie tocara nada.

Cada uno ve **su semana** (`GET /fichaje/api/mi-semana?dia=AAAA-MM-DD`), y el id sale de la **sesión**, nunca de la petición: si no, cualquiera pediría la de otro cambiando un número.

## La semana, y los siete días

Se mira **por semana, de lunes a domingo**, no por mes: lo que se pregunta es qué llevas *esta* semana. El campo es el [[Componentes de la casa|calendario de la casa]] (`js-fecha`, dd/mm/aaaa) con dos flechas al lado; se le pasa **cualquier día** y el servidor devuelve su semana.

Y salen **los siete días siempre**, aunque no se fichara ninguno: una semana con tres renglones no deja ver lo que falta, y con siete el hueco se ve solo. Cada día dice lo que le pasa —`Libra`, `sin fichar`, o sus fichajes, que pueden ser dos.

> [!note] Sábado y domingo son «Libra», salvo que se trabajen
> Aquí se libra el fin de semana, así que esos dos días salen como **Libra** por omisión. Pero **manda el fichaje**: quien tiene horas un sábado no libró, su fila se pinta como la de cualquier otro día —en dorado, que son las horas de más— y **suman a la semana**. Arriba se dice aparte cuántas fueron en fin de semana.

Las cuentas de fechas se hacen sobre ISO montado a **mediodía UTC** (`+ 'T12:00:00Z'`): así ni el cambio de hora ni la zona del servidor pueden mover un día. Probado con la semana del cambio de hora, la que cruza de mes y la que cruza de año.

## Los candados, que no son iguales

| | Quién |
|---|---|
| **Fichar** | cualquiera que haya entrado y tenga el fichaje activado en su ficha |
| **Pedir que se corrija lo suyo** | lo mismo: viene con el fichaje, sin llave aparte (desde el 25/09/2026) |
| **Ver el registro de todos** | quien tenga la llave **`/fichaje/revisar`**, y los roles de acceso total |
| **Corregir a mano, confirmar horas y aprobar correcciones** | **solo** quien tenga esa llave **en su matriz**: una sola persona |

> [!important] La llave de aprobar es de UNA persona, y no va con el rol (25/09/2026)
> Camilo: *«solo una persona puede aprobar esas correcciones, a la cual solo yo le daré el permiso»*. Por eso:
> - **La base no deja que la tengan dos** (`uq_permiso_fichaje_revisar`, db/159). Para dársela a otra persona hay que quitársela antes a quien la tenga; si no, `/usuarios` lo dice con su nombre y no guarda nada.
> - **Ni superadmin ni desarrollador aprueban por su rol.** Ven el registro de todos, pero corregir, confirmar y aprobar lo exige el **servicio** mirando la matriz (`permisos.clavesDe`), no la sesión. En su pantalla sale un aviso con quién es el que aprueba.
> - El que aprueba **se aprueba también lo suyo**: lo decidió Camilo, a sabiendas de que se pierde el control cruzado.
>
> Hoy la tiene **Laura**.

`/fichaje` **no está en el catálogo de permisos, a propósito**: lo que no está en el catálogo queda abierto a quien haya entrado. Si fichar necesitara un permiso habría que concedérselo a cada uno, y sería una forma más de que alguien no pueda fichar el día que le toca.

Hasta el 23/09/2026 corregir iba por **rol de desarrollador**. Ahora va por llave, porque quien lleva el registro de la jornada no tiene por qué ser quien toca el código. La llave nace **sin dueño** (`manual` en el catálogo: no la siembra ningún rol y **no entra ni en `TODO()`**, así que gerencia y dirección tampoco la reciben por llevar el catálogo entero) y se da persona a persona desde `/usuarios`. Las horas que aquí se aprueban son las que luego se cobran: quién las firma no se decide por descarte.

De esa misma llave son el **parte del día** (quién fichó y quién no), la lista de **jornadas sin cerrar** y la **cola de aprobación**.

> [!tip] El prefijo ES el permiso
> Las rutas de revisión cuelgan de **`/fichaje/revisar/`** y no de `/fichaje/api/`. Así no hace falta un middleware por ruta: las cierra el control de acceso general por prefijo (`sesion.controlAcceso` → `permisos.claveDeRuta`), y el día que alguien añada un endpoint nuevo ahí dentro **nace cerrado** sin acordarse de nada. Fichar sigue colgando de `/fichaje/api/`, que no casa con ninguna clave del catálogo y por tanto sigue abierto.

> [!bug] La hora que se escribe es de Madrid, y hay que decírselo a la base
> Corregir a las 11:00 guardaba **las 13:00**. La zona de la sesión de PostgreSQL
> es UTC, así que un texto sin zona casteado a `timestamptz` se lee como UTC.
> Ahora se pasa por `::timestamp AT TIME ZONE 'Europe/Madrid'`, y el servicio
> **rechaza** lo que no venga como `AAAA-MM-DDTHH:MM`. Arreglado el 23/09/2026;
> ver [[Trampas conocidas]].

## Por qué corregir no pisa nada

`entrada_original` y `salida_original` guardan lo que se pulsó, y **solo se escriben la primera vez**: una segunda corrección no puede tapar el original. Corregir **exige motivo** —lo comprueba la base con un CHECK, no solo la aplicación— y queda con quién y cuándo. Un registro que se edita sin rastro no vale delante de un inspector, y ese es justo el momento en que hace falta que valga.

## La semana de todos

La pantalla que contesta las dos preguntas que de verdad se hacen —**cuánto lleva cada uno esta semana** y **qué día falta**— sin abrir siete partes diarios y sumarlos a mano. Una fila por persona, una columna por día, el total a la derecha y el de toda la plantilla en el pie. Lleva **su propio** selector de semana, aparte del de «Mis jornadas»: quien revisa suele querer mirar la semana pasada de la gente sin perder de vista la suya.

En **ámbar** lo que aún no ha confirmado nadie —un número que todavía puede cambiar no se lee igual que uno cerrado— y en verde quien está fichando ahora mismo. El fin de semana lleva el fondo más apagado y dice «libra» cuando no hay nada.

Sale **toda la plantilla que ficha**, aunque no fichara ni un día: el `LEFT JOIN` es a propósito, porque el que falta es justo a quien se busca. Y entra también **quien ya no tiene que fichar pero fichó esa semana**, marcado con una chapa: si a alguien se le quita el fichaje un jueves, sus tres días anteriores no pueden desaparecer del registro.

`GET /fichaje/revisar/semana?dia=AAAA-MM-DD` → va con la llave `/fichaje/revisar`, como todo lo que cuelga de ese prefijo.

## Las horas hay que confirmarlas (23/09/2026)

Una jornada **cerrada no cuenta hasta que alguien la da por buena**. Si fichas a las 9 y sales a las 18, son nueve horas *propuestas*: quien lleva el módulo las mira, las corrige si hace falta y las sella.

El estado **no se guarda, se deduce** —así no puede contradecir a las horas—:

| | |
|---|---|
| `salida IS NULL` | **abierta**, sigue trabajando |
| cerrada y `aprobado_at IS NULL` | **por confirmar** |
| `aprobado_at IS NOT NULL` | **aprobada**, y consta por quién |

Dos reglas que viven en la base (`ck_fichaje_aprobado`, db/132) y no en un `if`: no se puede aprobar una jornada **abierta** —todavía no se sabe cuánto duró— ni aprobar **sin decir quién**.

> [!warning] Corregir tumba la aprobación
> El mismo `UPDATE` que cambia las horas pone `aprobado_at` a NULL. Si no, se aprobarían 8 h, se editarían a 12 y el sello seguiría ahí diciendo que alguien las dio por buenas. **Un sello que sobrevive a lo que sella no es un sello.**

### El ajuste único de arranque

El 23/09/2026, con `db/133`, se normalizó de una vez todo lo recogido desde el 13/09: el fichaje llevaba diez días apuntando sin que nadie hubiera confirmado que estaba en marcha. **El día que no llegaba a ocho horas se completó a ocho** —el día, no cada fichaje: hay quien ficha dos veces y subir cada uno a ocho le daba dieciséis— y se estiró el **último** fichaje del día, que es el que se alargaría en la realidad.

Se cerraron además **tres jornadas olvidadas** de días pasados. No era solo un dato feo: con `uq_fichaje_abierto` solo cabe una abierta por persona, así que **esas tres personas no podían fichar** desde que se dejaron la suya sin cerrar.

Lo que **no** se tocó: los días que ya pasaban de ocho horas. Ahí están las barbaridades —73 h, 56 h, 53 h— y son justo las que hay que mirar una a una; nacen pendientes y se corrigen desde la pantalla, con su motivo. Todo lo ajustado quedó marcado como corregido, con la hora original al lado.

## El invariante vive en la base

Una persona no puede tener **dos jornadas abiertas a la vez**. Eso **no** se defiende con un `if`: dos pulsaciones seguidas en un móvil con mala cobertura llegan como dos peticiones y el `if` las deja pasar a las dos. Lo garantiza un índice único parcial, `uq_fichaje_abierto`, que es lo único que no se puede burlar. Ver [[Base de datos]].

## Cada uno pide corregir lo suyo (db/159, 25/09/2026)

Quien ficha puede **pedir** que se corrija su fichaje desde «Mis jornadas»: la hora de entrada, la de salida, o **una jornada entera que no fichó**. Es una **petición, no un cambio**: el fichaje no se toca hasta que lo aprueba quien lleva el registro. Si se rechaza, se queda como estaba y la persona lee en su semana **por qué** (rechazar exige escribirlo). Mientras nadie la resuelve, la puede **retirar**.

| En su semana | Qué sale |
|---|---|
| una jornada | el botón **corregir**; con una petición en marcha, debajo: *«Pediste 08:30 – 17:00 · esperando a Laura»* y **retirar** |
| un día pasado sin fichar | **pedir jornada** (también sábados y domingos: quien trabajó y no fichó tiene que poder pedirlo) |
| una petición rechazada | debajo de la jornada, en rojo, quién la rechazó y su porqué |

**Las reglas, en el servicio:** hace falta motivo; nada en el futuro; ni más de 16 horas seguidas (eso es una hora mal escrita) ni más de **60 días atrás** (lo viejo ya se cobró: se habla con quien lleva el registro); **no se puede pisar con otra jornada suya**; y pedir lo que ya hay no es pedir nada. La hora se escribe como `hh:mm` del día de la jornada: si la salida queda antes que la entrada, es que se salió pasada la medianoche y va al día siguiente.

**Una sola petición abierta por jornada** (y por día, si es una jornada entera): lo garantiza la base con dos índices únicos parciales, por lo mismo que `uq_fichaje_abierto`.

### La jornada que se quedó abierta

Es el caso más común y el que más estorba: con una jornada abierta de ayer **no se puede fichar hoy** (`uq_fichaje_abierto`). Por eso es **la única petición que toca algo al momento**: al pedir la hora de salida de una jornada abierta de un día pasado, se **cierra ya con la hora de la pulsación** —como si hubiera pulsado «Salir», que es justo lo que habría hecho— y la hora buena queda pedida. Así puede volver a fichar sin esperar a nadie. El aviso ámbar del panel de fichar trae el botón **«Poner mi hora de salida»**.

### Qué hace aprobar

Aplica la corrección **con el mismo rastro que una a mano**: lo que había queda en `entrada_original` / `salida_original` (que solo se escriben la primera vez), la firma **quien la pidió** con su motivo (`corregido_por`) y la jornada queda **confirmada por quien aprueba** (`aprobado_por`): acaba de mirar esas horas exactas. Si lo que se pide es una jornada entera, se crea en ese momento. Todo en una transacción con la petición bloqueada: dos pestañas no pueden aplicar la misma corrección dos veces.

> [!warning] Una jornada con la corrección pedida no se confirma
> En «Horas por confirmar» sale marcada **«pide corrección»**, sin botón de confirmar, y la tanda «Confirmar las que se ven» se la salta. El servidor también (`aprobar()` la excluye): sería dar por buenas justo las horas que la persona dice que están mal. Se resuelve la corrección, que ya la deja confirmada.

El panel **«Correcciones pedidas»** enseña cómo está la jornada **ahora** y lo que **pide**, con la hora que cambia en dorado, y avisa si la jornada **cambió después** de pedirla (la corrigió alguien a mano). A quien aprueba le sale en el menú, junto a «Fichar jornada», cuántas le esperan.

Probado contra la base real dentro de una transacción deshecha (46 comprobaciones): `Scripts de análisis/probar-correcciones-fichaje.js`.

```
db/159-fichaje-correcciones.sql     la tabla fichaje_correccion y la llave de una sola persona
modules/Fichaje/fichaje.service.js  las reglas: qué se puede pedir y quién aprueba
modules/Fichaje/fichaje.repo.js     pedir, listar, aprobar/rechazar y retirar, en transacción
```

## Quién más lee el libro de turnos

[[Combustible]] (db/215, 23/10/2026) lo lee, en SQL y sin tocarlo, para saber quién llevaba el coche en el bot a la hora de cada repostaje: el turno o viaje de esa matrícula abierto a esa hora, o el último que se cerró antes (hasta 12 h). Petroprix no dice quién reposta, así que el bot y BOLT son los que lo dicen. Ahí se ve el coste de los turnos que nadie cierra: de los repostajes en que BOLT y el bot dicen personas distintas, casi todos son de un turno «auto-cerrado» a las 14 h, cuyo final no es de verdad.

## Lo que falta

- **Nadie avisa por WhatsApp de una corrección.** Quien aprueba la ve en el menú y en su pantalla; quien la pidió, en su semana. Un aviso a cada uno sería lo natural, y la plantilla de Meta habría que pedirla.
- **Nadie avisa a quien se olvida.** El parte del día dice quién no ha fichado, pero hay que entrar a mirarlo. Un WhatsApp a las 10:00 sería lo natural, y la plantilla de Meta habría que pedirla.
- **Las horas del fichaje no entran en ningún informe**: están en su pantalla y en el parte, y no se cruzan todavía con nóminas ni con nada. Ahora que se aprueban, el paso natural es que **solo las aprobadas** viajen a donde sea que vayan.
- **Nadie avisa a quien tiene horas por confirmar.** La cola se ve entrando a `/fichaje`; si se llena, no se entera nadie.

---

# Parte 2 · Fichaje de turno: iniciar y terminar

`services/fichaje.js` (las reglas) y `services/fichajeBot.js` (la conversación). El conductor escribe la matrícula del coche que va a llevar, con eso empieza su turno, y al acabar pulsa **Terminar turno**.

> [!important] Desde el 28/09/2026: todo conductor de alta abre turno
> Escribir la matrícula al bot **es** empezar el turno, para todos (antes, solo para quien tuviera el interruptor encendido: nadie lo tenía). El interruptor del planificador pasa a decir **una sola cosa: si al terminar se le bloquea el motor**. La conversación, paso a paso, está en [[WhatsApp]].
>
> **Al conductor no se le dice «fichar» ni «fichaje».** Esto no es el registro de jornada (la Parte 1, `/fichaje`): es quién lleva qué coche y cuántos km hace. Camilo lo planteó así: si se llamara fichaje, alguien podría abrir el turno por WhatsApp, no trabajar, cerrarlo a las 9 horas y reclamar esas horas «porque ahí consta que fichó». El nombre por sí solo no blinda nada —un registro con hora de inicio y fin puede aportarse como prueba se llame como se llame—, pero llamarlo igual que el registro oficial invita a confundirlos. Las horas trabajadas salen de BOLT y del registro de jornada; esto es custodia del coche. Si hay un conflicto, que lo mire la asesoría laboral.

## Al conductor: «Vincular vehículo» y «Desvincular vehículo» (13/11/2026)

Hasta el 13/11/2026 el bot le decía al conductor «Iniciar turno», «Terminar turno», «Turno iniciado»… Camilo: *«los conductores piensan que esto es un fichaje que se las pagará así estén 10 horas sin salir en BOLT»*. Desde ese día, todo lo que lee el conductor sobre el coche habla de **vincular** y **desvincular** el vehículo:

| Antes | Ahora |
|---|---|
| Para empezar, escríbeme la matrícula | Para vincular el vehículo que vas a llevar, escríbeme su matrícula |
| ✅ *Turno iniciado* — ¡buen turno, Ana! | ✅ *Vehículo vinculado* — ¡todo listo, Ana! |
| 🕐 En turno desde las 08:00 | 🔗 Vinculado desde las 08:00 |
| [ 🔴 Terminar turno ] | [ Desvincular vehículo ] |
| 🔴 *Turno terminado* … ¡Buen descanso! | 🔴 *Vehículo desvinculado* (sin «buen descanso») |
| tu turno se cierra solo | el coche se desvincula de ti solo |

- **«Ver mis turnos» se queda:** eso es su cuadrante, no el coche. «Tu primer turno es mañana» (la bienvenida) también.
- **La oficina no cambia:** sigue con sus viajes («Viaje iniciado», «Terminar viaje»).
- **Por dentro todo sigue igual:** el libro `fichaje_turno`, los ids de los botones (`turno_terminar`…), los registros y las pantallas internas siguen diciendo «turno». Lo que cambia es solo lo que lee el conductor.
- **«Desvincular vehículo» va sin emoji:** WhatsApp corta los botones a 20 letras, y tiene justo 20.
- **Las frases están en `PALABRAS`** (`services/fichajeBot.js`), una por flujo y entera: «Ya estás en turno con el X» no se arregla cambiando una palabra.
- **Lo mismo en:**
  - la bienvenida de los nuevos (`incorporaciones.service.textoBienvenida`);
  - el pie del vídeo «El WhatsApp del coche» (`services/videosWhatsapp.js`);
  - el guion de la llamada de [[Proximas incorporaciones|Próximas incorporaciones]].
- **El vídeo** (`public/assets/videos/bot-coche.mp4`) **enseña todavía «Terminar turno»**: está grabado, y hay que rehacerlo para que diga lo nuevo.

## Para qué existe

[[BOLT]] solo sabe quién conduce **mientras su app está abierta**. En cuanto el conductor se pone inactivo dejan de existir logs — y justo ahí está el km que persigue la auditoría de flota. Con el fichaje sabemos **quién tenía el coche en cada momento** aunque BOLT esté cerrado, así que la auditoría puede pasar de señalar matrículas a **señalar personas**.

El turno se apunta en un **libro** con conductor, matrícula y horas, y esa es la prueba: la atribución se hace **por ventana temporal**, igual que ya se hace con los timestamps de BOLT, sin depender de cómo trate [[Mapon]] el histórico.

El libro era una pestaña y desde el 15/09/2026 es una tabla (`db/125`). Lo que se gana no es velocidad: es que **un turno abierto por persona y por coche** lo garantizan dos índices únicos. En la hoja no había forma de impedirlo — dos personas abriendo turno sobre el mismo coche escribían dos filas y las dos se creían dueñas, que es justo lo que este libro tiene que poder contestar sin dudas.

## Quién ficha: persona a persona, desde el ERP (24/09/2026 → 28/09/2026)

Hasta el 24/09/2026 el fichaje solo respondía a los teléfonos de una variable de entorno (`FICHAJE_TELEFONOS`), que **ya no se lee**. Del 24 al 28/09 se encendía **persona a persona** (`db/148`) — y el 28/09 no lo tenía encendido ningún conductor (0 de 442). Desde el 28/09/2026:

| Quién | Dónde se enciende | Qué hace |
|---|---|---|
| **Conductor de alta** | nada: **todos** | **Turnos** (desbloquea al empezar) |
| **Conductor con bloqueo** | Planificador → botón **Bloqueo de motor** (`conductor.ficha_coche`) | además, **se le bloquea el motor al terminar** |
| **Gente de la empresa** | `/usuarios` → «Puede coger coches por WhatsApp» (`usuario.ficha_coche`); **encendido a toda la oficina** desde db/224 (29/10/2026), y los nuevos nacen con él | **Viajes** |

`usuario.ficha_coche` **no es** `usuario.ficha_obligatorio`: el segundo es fichar la jornada de oficina (Parte 1), el primero es coger un coche.

**Cómo se reconoce a quien escribe** (`fichaje.participa`), en el orden que dio Camilo:

1. **Primero, si el número es de un usuario del sistema** activo con el fichaje encendido → hace viajes.
2. **Si no, si es de un conductor de alta**, con **cualquiera** de sus teléfonos vigentes → hace turnos (desde el 28/09 sin mirar el interruptor; `participa().motor` dice si tiene el bloqueo).
3. **De baja en la empresa no ficha**, aunque tenga el interruptor encendido: un ex-conductor no puede soltar el motor de un coche.
4. Quien tiene un turno **sin cerrar** participa aunque le apaguen el fichaje, pero **solo para cerrarlo**: si no, el coche se quedaría asignado hasta el cierre solo.

La respuesta se guarda **20 segundos** —se pregunta en cada mensaje que llega al bot— y se olvida al momento al encender o apagar a alguien, y al empezar o terminar.

Con un **conductor** y, desde el 29/10/2026, con alguien de la **oficina**, la conversación se queda **todo** lo que escriba (saludo, matrícula, `lavado`, `desbloquear`, `km`; `turnos` solo el conductor). Hasta entonces la oficina solo entraba con sus palabras (`viaje`, `km`…) y el resto iba al panel de puertas.

## Quién ficha, con su nombre de verdad

El nombre no es un adorno de la conversación: **es el que se crea y se asigna en Mapon**, así que es el que Tráfico verá sobre el coche en el mapa y el que queda en el histórico de la plataforma. Sale de lo mismo que decide si participa: el nombre de BOLT de su ficha de conductor, o el de su usuario. Además, un turno se ata a su `conductor_id`, que es lo que permite a la auditoría señalar personas.

Si no se sabe su nombre, **el turno no se abre**: fichar sin nombre dejaría un coche asignado a nadie en Mapon, que es peor que no fichar.

## Los dos flujos del WhatsApp

**Desde el 17/12/2026, el conductor que ha entrado alguna vez al portal ya no tiene este flujo:** el bot le manda al portal, y solo le atiende «Sigo en el coche» de la pregunta de las 14 h. Ver [[Portal de conductores#Quien entra al portal se queda sin el bot (17/12/2026)]].

**El conductor (turno), desde el 28/09/2026.** Saludo con su nombre de pila → escribe la matrícula (todo junto) → se vincula el vehículo (hasta el 13/11/2026, «empieza el turno») y le salen siempre los mismos botones: *Abrir puertas · Cerrar puertas · Entregar coche* y *Código de lavado · Ver mis turnos · Desvincular vehículo*. Si escribe otra matrícula con el turno abierto, **no se cambia solo**: se le pide que termine primero (cambiar de coche es cerrar un turno —y quizá bloquear un motor— y abrir otro). Si el desbloqueo falla, le sale un botón **Reintentar** antes del panel (y la palabra `desbloquear` hace lo mismo). Probado de punta a punta con `Scripts de análisis/simular-bot-conductor.js` (todo en memoria).

**Ver sus turnos sin empezar turno (13/10/2026).** Camilo: *«déjales la opción siempre de ver turnos sin necesidad de iniciar el turno o escribir alguna matrícula, siempre y cuando estén en la base»*. Un conductor preguntó «Cuales es mi turno» y le volvió el saludo. Ahora:

- El saludo, sin turno abierto, lleva el botón **📅 Ver mis turnos** y una línea que dice que no hace falta empezar el turno. Solo a quien tiene ficha: a los de Barcelona no, que aún no tienen planificador.
- Una **pregunta** por sus turnos le enseña sus turnos, como la palabra «turnos» de siempre: «Cuales es mi turno», «¿qué turno tengo mañana?», «¿a qué hora empieza mi turno?», «mi horario» (`preguntaPorTurnos`). Lo que es una orden («terminar turno», «empezar turno», «fichar turno») no cuenta: eso sigue siendo su panel.

Se prueba con la escena 12 de `Scripts de análisis/simular-bot-conductor.js`.

*(Hasta el 28/09 el bot proponía el coche del cuadrante con un botón «Iniciar 8203LTR». Camilo pidió que se escriba la matrícula; el botón viejo sigue funcionando si alguien lo pulsa en un mensaje antiguo.)*

**La oficina (viaje), como el conductor desde el 29/10/2026.** Camilo, con la conversación de Ignacio delante (escribió «0835mmz» y el bot le contestó «indica la matrícula», y la tuvo que escribir otra vez): *«la idea es que tengan algo parecido a los conductores, todo igual, hasta el código de lavado, pero turnos no»*, *«que cuando mande la matrícula automáticamente empiece el viaje, nada de saludar»* y *«para todos igual, los mismos botones y lógica, menos turnos para oficina»*. Ahora:

- **La matrícula empieza el viaje**, sea el primer mensaje o no. A cualquier otra cosa sin nada abierto, el saludo del conductor sin el botón «Ver mis turnos».
- **Los mismos botones** que el conductor, en los mismos dos mensajes: *Abrir puertas · Cerrar puertas · Entregar coche* y *Código de lavado · Terminar viaje*. Las palabras `lavado`, `km` y `desbloquear` también. Se dice «viaje» donde al conductor «vincular» (*Viaje iniciado — ¡buen viaje, Ignacio!*, *En viaje desde las 13:46*).
- Abrir, cerrar y lavado llevan **ids propios** (`turno_abrir`, `turno_cerrar`, `turno_lavado`): los de siempre (`abrir_puertas`…) los sigue usando el panel de puertas de oficina con el coche que se escribió allí, y un mismo id no puede querer decir dos cosas. Los botones de los mensajes viejos del viaje (*Ver km ahora*, *Desbloquear*) siguen funcionando.
- **«Entregar coche» también en el viaje** (db/224 abre `ck_ft_relevo` a los viajes). Antes de aplicarla, pulsarlo en un viaje contesta que no se ha podido apuntar.
- **Dos casos en los que la matrícula no empieza el viaje sin más** (`fichajeBot.antesDelViaje`), porque a lo mejor solo quería abrirle o cerrarle el coche a alguien:
  - **El coche lo lleva otra persona ahora mismo.** Al conductor se le da sin preguntar —es su relevo—, pero a la oficina se le dice quién lo lleva y desde cuándo, y se pregunta: *Coger el coche* (le cierra el turno al otro, que recibe el aviso de siempre). Con el permiso de puertas, además le sale el panel de puertas, que trae su *Iniciar viaje*.
  - **Un coche de Barcelona**: los viajes son solo de Madrid. Con el permiso de puertas, al panel de puertas como hasta ahora; sin él, *«es un coche de Barcelona: por aquí no se lleva»*.
  - ~~Un conductor de Barcelona con un coche que no es el suyo de hoy (23/11/2026)~~: **quitado el 24/11/2026** («quita todos los bloqueos de coche en Barcelona»). Vincula cualquier coche de Barcelona. Ver [[Barcelona]].
- Ya no hay «indica la matrícula» con espera de 10 minutos: los dos flujos toman la matrícula directamente.

Se simula de punta a punta, en memoria, con `Scripts de análisis/simular-bot-oficina.js`.

**El panel de puertas de oficina** (`routes/botPuertas.js`) queda para la oficina con el permiso `/puertas` en esos dos casos, y para quien tenga el permiso sin «coge coches». Tras escribir una matrícula para abrir o cerrar, el tercer botón **empieza el viaje en ese coche** (`turno_iniciar:MATRÍCULA`), sin volver a pedirla. Con algo abierto, el botón lleva al panel («Mi turno» / «Mi viaje»).

## El relevo: «Entregar coche» (antes «Voy al relevo»)

El conductor pulsa **Entregar coche** **justo antes de salir** hacia donde está su compañero para darle el coche. Desde el 28/09 el botón se llama así (lo pidió Camilo) y es el mismo id de siempre (`turno_relevo`); como «entregar» no dice si es antes o después, el panel lo explica cada vez: *«púlsalo justo antes de salir hacia donde está tu compañero, no cuando ya se lo hayas dado»*. Si lo pulsa sin querer, **Aún no he salido** lo deshace; si lo pulsa dos veces, se le dice que ya estaba anotado.

- Se apunta la hora (`fichaje_turno.relevo_at`) y, al cerrar, los **km de ese trayecto** (`km_relevo`). Son km de trabajo aunque BOLT esté cerrado, y hasta ahora caían en «sin nadie fichado».
- **Cuando el compañero escribe la matrícula**, el turno del que entrega se cierra solo, como **relevado**, sin bloquear nada: el coche sigue trabajando. Y desde el 28/09 **se le avisa** («Coche entregado», con sus km y los del trayecto de entrega).
- **Sin haber pulsado Entregar coche, se cierra igual (desde el 29/09/2026): quien escribe la matrícula se queda el coche.** Lo dijo Camilo: si alguien empieza en una matrícula es porque la va a usar, y desde ese momento el responsable es él. El 29/09 a las 21:07 David Urbano no pudo ni abrir el 1205MJY porque figuraba con Rachid Lakraa desde las 14:19 (no pulsó el botón y a David no le tocaba ese coche en el cuadrante). Antes solo se cerraba si el cuadrante le daba **hoy** ese coche al que entra.
  - Queda en las notas si **no pulsó** «Entregar coche» (sin hora de salida no hay km de entrega) y si al que entra **no le tocaba ese coche** en el cuadrante de hoy: es lo que Tráfico mirará si algo no cuadra.
  - Al que lo tenía se le avisa: «*X ha cogido el 1205MJY* … el coche pasa a ser responsabilidad suya. Si no se lo has dado tú, avisa a Tráfico». Una matrícula mal escrita le quita el coche a otro, y así se entera en el momento. Vale igual si lo que tenía abierto era un **viaje** de la empresa.
  - **El motor no se corta en el relevo**: el coche pasa del uno al otro. Pero si al que lo tenía **se le bloquearía** al terminar (el coche tiene relé de corte y él el bloqueo encendido), se pide lo mismo que en *Terminar turno*: **parado y apagado**. Si no, al que entra se le dice «tiene el contacto puesto, apágalo y vuelve a escribirme la matrícula» (o «está en marcha»). Sin relé —como el de Deisy el 28/09— o sin el bloqueo, se cierra y ya.
- Un **viaje** de la oficina también tiene **Entregar coche** desde el 29/10/2026 (db/224; hasta entonces la base lo impedía con `ck_ft_relevo`, «no hay compañero»).

## Cuándo se bloquea: el compañero que todavía no ficha

El motor se bloquea **por coche**, pero el fichaje se enciende **por persona**, y un coche lo comparten el de día y el de noche. Si al terminar se bloquea y el que lo coge después no ficha, se encuentra el coche cortado y sin forma de arrancarlo. Por eso (`decidirBloqueo`):

| | Se bloquea al terminar… |
|---|---|
| **Turno** de un conductor | solo si **él tiene el bloqueo encendido** y también **todos** los que llevan ese coche **hoy o mañana** (f_cobertura, con eventos). Si él no lo tiene (`sinControl`), no se intenta ni se anota nada. Si lo tiene y un compañero no, **se queda libre** y el mensaje dice quién. Y como no se va a bloquear, no se le pide que apague el coche para terminar |
| **Viaje** de la empresa | **siempre**, que es lo que se pidió; si lo lleva alguien que no ficha, se le avisa con su nombre de que Tráfico tendrá que soltárselo |

Si no se puede saber quién lleva un coche al terminar, un turno **no** se bloquea: la duda no puede dejar a nadie sin coche. (El repaso, que seguía la misma regla, se quitó el 30/09/2026: ver «Sin repaso».)

## El panel «Bloqueo de motor» del planificador

Botón **Bloqueo de motor** en la barra del planificador (se llamaba «Fichaje» hasta el 28/09/2026; quien puede editarlo). Plegado hasta que se pulsa, con tres columnas:

- **Con bloqueo de motor**, con su casilla, y un buscador para encender a alguien más. Al lado de cada uno, si comparte coche con quien no lo tiene: *«8203LTR también lo lleva Oswaldo, sin bloqueo: el motor se quedará libre»*. Es la regla de arriba, contada coche a coche, que es como se entiende.
- **Ahora mismo**: los turnos y viajes abiertos, y quién va de camino al relevo.
- **Motores bloqueados**: desde el 30/09/2026 es un enlace a [[Ciclo de bloqueo de motor]], que es donde se ven y se sueltan. Antes era una lista preguntada a Mapon con su botón **Soltar**.

Y en el tablero, una **llave** junto al nombre de quien ficha.

**Soltar a mano** (desde el 30/09/2026, en [[Ciclo de bloqueo de motor]]) exige decir **por qué** y queda escrito con quién, cuándo y qué contestó el coche (`fichaje_orden_motor`): soltar un coche a mano es justo lo que alguien haría para dejar a otro usarlo sin fichar. Un coche **de otra sede** no se suelta desde aquí (se lleva desde Mapon): ver abajo. Encender a alguien y soltar un motor son `POST`, así que los cierra la llave de **editar el planificador** sin tocar nada más.

## El enlace conductor ↔ coche en Mapon

Al abrir turno se **asigna** el conductor a la unidad en Mapon (`driver/update` con `unit`), y al cerrar se le quita, para que en su plataforma se vea el nombre en vivo. Al terminar se comprueba además si Mapon atribuyó los trayectos (`route/list` con `include=driver_id`), para saber de verdad si ese enlace queda **sellado** en el histórico o no.

Cuatro cuidados que tiene esa parte:

- **El enlace no puede impedir fichar.** Si Mapon falla, el turno se abre igual y se anota el error: la prueba de quién llevaba el coche es **nuestro libro**, no Mapon.
- **`driver/update` con `unit` MUEVE al conductor de coche.** Si ya tenía uno puesto —el caso normal si es un conductor real que ya existía en Mapon— se apunta cuál era (`unitPrevia`) y **se le devuelve al terminar**. Un fichaje nunca deja peor la ficha de un conductor real de lo que estaba.
- **Se casa primero por teléfono y después por nombre exacto.** Buscar solo por nombre creaba un conductor nuevo cada vez que alguien tenía un acento de más o el apellido en otro orden, y en Mapon se acumulaban "Camilo Bedoya" y "Camilo Bedoya Corrales" como si fueran dos personas. Y el teléfono se busca en **todos** los campos del conductor, porque Mapon no documenta cómo se llama ese campo. Si no existe, se crea sobre la marcha con el nombre que decidimos nosotros.
- **Si alguien olvida cerrar**, el turno se cierra solo pasadas `FICHAJE_MAX_HORAS` horas (14 por defecto): así no queda un coche asignado indefinidamente en Mapon ni un turno abierto eterno. **Desde el 26/10/2026 (db/219) mirando el coche**: detenido, se cierra y se bloquea; en marcha o encendido, sigue abierto y se le pregunta por WhatsApp si sigue en el coche. Ver [[Ciclo de bloqueo de motor#El cierre de las 14 h, con el coche delante (26/10/2026, db/219)]].

La referencia del turno lleva **milésimas y no segundos**, y no es un detalle: terminar un turno y abrir otro dentro del mismo segundo daba dos veces la misma referencia, la base la rechazaba por repetida y el conductor recibía un "ya tienes un turno abierto" cuando acababa de cerrarlo. Un doble toque en el botón bastaba.

## La regla de oro del bloqueo de motor

Los vehículos llevan relé `engine_block` ("Bloqueo Motor"). Al iniciar turno se **libera** el motor; al terminar se **bloquea**, y queda así hasta que alguien vuelva a fichar en ese coche.

> **Nunca se corta con el contacto puesto.** Cortar con el coche encendido no lo apaga: **lo deja a medias**. Se comprobó en el Corolla el 16/09/2026 — arranca, anda… y ya no se puede apagar, porque el corte está metido en la línea que el coche necesita para completar el apagado. El conductor se queda con un coche encendido que no responde.

Esa comprobación **para a todo el mundo, también a quien lo pide**. Antes no frenaba nada por dos motivos a la vez: pedirlo a mano se saltaba la comprobación, y además la ignición se leía siempre como falsa. Los dos están arreglados — `contactoPuesto` en `services/mapon.js` acepta las tres formas en que puede venir el dato y **lo que no entiende lo devuelve como `null`**: *"no lo sé" nunca puede leerse como "no"*.

`puedeInmovilizar` es la función delicada del módulo, y su regla es al revés de lo normal: **ante la duda, NO**.

- **"Velocidad 0" no vale como prueba** de que nadie lo usa: un taxi parado recogiendo a alguien, en un semáforo o esperando en el aeropuerto va a 0 km/h.
- Sin que nadie lo pida hacía falta además que llevara un buen rato quieto (`FICHAJE_MIN_PARADO`, 20 min) y datos **frescos** (`FICHAJE_MAX_SIN_SENAL`, 15 min). Era la regla del repaso y del cierre automático; del 30/09 al 26/10/2026 no la usó nadie, y **desde el 26/10/2026 (db/219) es la del cierre de las 14 h**: con el coche detenido así, se cierra el turno olvidado y se bloquea.
- **Por orden** del conductor —pulsó "Terminar turno"— basta con que no esté rodando y sin contacto: acaba de decir que ha terminado, y eso es mejor información que cualquier sensor.

Y las asimetrías, que son deliberadas:

- **Bloquear está apagado por defecto** (`FICHAJE_BLOQUEO_MOTOR`). Inmovilizar un coche es irreversible desde el móvil del conductor, así que no se activa solo por desplegar.
- **El interruptor apaga el bloqueo, no el desbloqueo.** Si apagara los dos, apagar la función dejaría encerrados para siempre a los coches ya cortados, y el interruptor de seguridad sería justo lo que impide arreglarlo.
- **Con el coche en marcha no se corta, pero soltar sí se intenta siempre.** Antes la regla valía para las dos cosas y eso cerró una trampa: el 5646MDM se quedó parado con el corte puesto y, como Mapon lo daba por "Conduciendo" a 0 km/h, no había forma de soltarlo —y sin soltarlo no se podía apagar, y sin apagarlo no dejaba de estar "conduciendo"—. Hubo que mandar la orden a mano. **Soltar no deja tirado a nadie nunca; negarse a soltar, sí.**
- **Si ya está como se quiere, no se manda nada.** No es solo ahorrar una llamada: confirmar el cambio espera hasta diez segundos, y eso son diez segundos de silencio en una conversación de WhatsApp.
- La orden se **confirma** contra el coche: `change_relay` solo dice que la orden salió. Lo que no se confirma se marca `reintentable`. Al terminar, el bot le dice entonces *«Queda apuntado para Tráfico: no tienes que hacer nada más»*. Hasta el 21/10/2026 decía «se reintentará solo cuando el coche lleve un rato parado», y desde el 30/09 no lo reintentaba nadie.

## Terminar con el coche en marcha (o encendido) no se puede

Terminar es lo que corta el motor, así que cerrar el turno rodando dejaría el bloqueo pendiente y el coche se inmovilizaría **donde quiera que pare**: un carril, una salida, la puerta de un cliente. El turno **se queda abierto** y se le pide que aparque primero — un minuto para él, y evita dejar un coche cruzado.

Con el contacto puesto, lo mismo un paso más cerca: el corte entra y el coche ya no se deja apagar. Primero se apaga, luego se termina.

Las dos comprobaciones solo se hacen **si el corte está encendido**: sin él, terminar no inmoviliza nada. El mensaje se lo dice con todas las letras: *"tu turno sigue abierto: no has perdido nada"*.

### Con Mapon funcionando, apagado sí o sí (21/10/2026)

Camilo, tras ver a Carlos Mario Cavadia terminar con el **0698MMZ** encendido: *«si Mapon está funcionando correctamente, que le diga siempre que debe apagar el coche, sí o sí; cuando Mapon falle o la API esté bloqueada, que pueda cerrar el turno»*. Lo decide `hayQueApagar` en `services/fichaje.js`, para «Terminar turno» y para el relevo:

| Lo que dice Mapon en ese momento | ¿Cierra? |
|---|---|
| Mapon caído, bloqueado o sin contestar | **Sí**, como hasta ahora |
| En marcha | No: *«primero aparca»* |
| El coche no da señal desde hace más de 15 min (`FICHAJE_MAX_SIN_SENAL`) | **Sí**: lo que dice es de antes y el corte tampoco le llegaría (un garaje sin cobertura no puede dejar a nadie atrapado). El motor no se corta si lo último era «encendido» |
| Encendido | **No**, lleve lo que lleve encendido: *«apaga el coche primero»* |
| Apagado | Sí, y se bloquea |

**Se le pregunta a Mapon en ese momento** por ese coche (`estadoMotor` → `unit/list` con `unit_id`), no a la ingesta, que va con unos minutos de retraso. Es a propósito la excepción a «las pantallas leen de PostgreSQL»: aquí un minuto de retraso es cortar un coche encendido.

**El fallo que había.** Se comprobaba que la lectura del contacto fuera de los últimos 10 minutos, para no frenar a nadie con un dato viejo. Pero la hora que trae Mapon con el contacto **no es la de la lectura: es la hora a la que se encendió** (ver [[Trampas conocidas#La hora del contacto es la del encendido, no la de la lectura]]). Con más de 10 minutos encendido parecía un dato viejo y se le dejaba cerrar. Carlos terminó a las 02:53:28 del 21/10, con el coche encendido desde las 21:36 del día anterior. El corte se negó, como debe («el coche está encendido»), y el coche se quedó libre. Ese 21/10, de 59 coches encendidos, **50 llevaban más de 10 minutos**: casi cualquiera podía terminar con el coche encendido. Los coches parados con el contacto puesto mandan datos cada 1,5 minutos de mediana. En los 7 días anteriores, 2 de los 65 cierres que tenían que cortar acabaron sin bloquear por «el coche está encendido».

Las pruebas no lo veían: el Mapon de mentira de `scripts/probar-corte-motor.js` no traía la hora del contacto. Ahora la trae como el de verdad (cinco horas encendido por defecto), y la sección 18 repite el caso del 0698MMZ.

## «No tengo yo el coche» (16/11/2026)

Camilo: *«a veces se les olvida desfichar, el compañero se lleva el coche y la persona, al dar terminar turno, el bot no lo deja»*. No le deja porque el coche va en marcha con el compañero y desvincular corta el motor (ver arriba). Le pasaba también a las 14 h: con el coche rodando se le vuelve a preguntar una y otra vez. Ahora tiene el botón **No tengo yo el coche** (20 letras justas, sin emoji) en tres sitios:
- en «Estás en marcha»;
- en «Apaga el coche primero»;
- en la pregunta de las 14 h, junto a *Sigo en el coche* y *Desvincular vehículo*.

También vale escribirlo, con «el coche»: «no tengo el coche». Un «no tengo» a secas no hace nada. El botón lleva la matrícula (`turno_nolotengo:9999XYZ`): si se pulsa uno de un mensaje de ayer y hoy tiene otro coche, no se toca nada y se le ofrece el de hoy. En los coches de Barcelona no sale en la pregunta de las 14 h. Al pulsarlo (`fichaje.noLoTengo`):

1. **Quién lo lleva en BOLT ahora**, por la [[El ahora de la flota|foto del ahora]]: la cuenta conectada (viaje, espera o descanso) con esa matrícula. Si no hay nadie, el **último que salió en BOLT con ese coche desde que esta persona lo vinculó**. Lo de antes no dice quién lo tiene ahora. La consulta va coche a coche y con un tope de dos días: 0,09 ms en el peor caso medido.
2. **Si el que conduce ahora en BOLT es él mismo** (en viaje o en espera), **no se desvincula**: sería saltarse la regla de que en marcha no se desvincula. Se le dice que, si lo lleva él, aparque y desvincule; y si no, que se desconecte de BOLT o avise a Tráfico.
3. **El suyo se cierra sin tocar el motor**, porque el coche puede ir rodando con el compañero, y **a la hora en que el otro cogió el coche en BOLT**, no a la de ahora (`entregaEnBolt`): su primer tramo con el coche después del último de otra cuenta. Si se cerrara ahora, los km fuera de BOLT y los repostajes de esas horas se le cargarían a él. Nunca antes de que lo vinculara ni de su «Entregar coche». Queda «relevado» si pasa a otro y «cerrado» si se queda sin nadie, con una nota como «Dijo que no tenía el coche: en BOLT lo llevaba Luis Gómez Ruiz desde las 16/11, 11:12 · Pasa a Luis Gómez Ruiz (el motor no se toca)».
4. **Al otro se le abre su turno** como si hubiera escrito la matrícula (`iniciar`, con un teléfono vigente de su ficha), **solo si el coche sigue libre** (`soloSiLibre`). Si mientras tanto lo ha vinculado alguien escribiendo la matrícula, se le respeta («ya lo tiene vinculado X»). Se le manda su panel: «Te he vinculado el 9999XYZ: Pedro dice que no lo tiene y en BOLT lo llevas tú. Si no lo tienes tú, avisa a Tráfico». Si el motor no se pudo soltar, antes le llega el aviso con *Reintentar*. Si estaba cortado y se soltó, a quien lo dejó se le dice. Si no está dentro de las 24 h de WhatsApp, no le llega, y no pasa nada.
5. **Se queda sin nadie** y se le dice por qué cuando:
   - el de BOLT es él mismo, pero ya no conduciendo: «En BOLT, el último con este coche fuiste tú»;
   - nadie salió en BOLT con el coche desde que lo vinculó;
   - la cuenta de BOLT no está enlazada a ninguna ficha, esa persona está de baja o no tiene teléfono;
   - el otro ya tiene vinculado otro coche: «En BOLT lo lleva Ana Ruiz, pero tiene vinculado el 5678KLM: avisa a Tráfico»;
   - es un **coche de Barcelona**: de allí no hay datos de BOLT aquí, y se dice así.
6. **Si se queda sin nadie** y a esa persona se le habría bloqueado el motor al terminar, se apunta en el [[Ciclo de bloqueo de motor|ciclo de bloqueo]] que **no se bloqueó** («dijo que no tenía el coche: el motor no se toca»). Así Tráfico lo ve, como cualquier corte que no se hizo.
7. **Con el cierre de las 14 h, en fila:** si el repaso está cortando ese coche, se contesta como a «Sigo en el coche» (`cerrandoAhora`); y mientras esto trabaja, el repaso no lo corta (`desvinculandoAhora`).

Lo revisaron dos agentes y dos escépticos el mismo 16/11, ya en producción. De ahí salieron las reglas de los puntos 2, 3, 4 y 7, la del botón con la matrícula, la de la frase con «el coche» y la de Barcelona.

Se simula de punta a punta con `Scripts de análisis/simular-bot-conductor.js`, en las escenas 13A a 13H: pasa al compañero a la hora de la entrega, el último fue él, cuenta sin ficha, el otro ya tiene otro coche, él mismo conduciendo, un botón viejo y un «no tengo» a secas, Barcelona, y la pregunta de las 14 h.

## Una orden de motor por coche, y mirar después de cortar (11/10/2026)

**Lo que pasó con el 1067MJY.** A las 07:56:55 Hamid pulsó «Terminar turno» y a las 07:57:04 Javier escribió la matrícula. Bloquear tarda unos 14 s: los km, la orden y esperar a que el coche la confirme. Mientras tanto el turno de Hamid seguía abierto. El «soltar» de Javier miró el relé en medio, lo vio **todavía libre** y no mandó nada; a Javier le llegó «el motor ya está libre». Tres segundos después entró el corte de Hamid, con Javier ya en turno. Según `fv_ruta`, Javier empezó a rodar a las 07:57:51, con el corte puesto. Trabajó todo el día, y a las 19:13 el coche no se dejaba apagar para terminar: el bot le contestaba «estás en marcha (6 km/h)», como al 5646MDM. Camilo lo soltó desde Mapon y a las 19:56 Javier pudo terminar. Era la primera vez: de las 105 órdenes apuntadas desde el 28/09, es el único corte que entró con otro conductor ya en turno.

Lo arreglan dos cosas, en `motor()` de `services/fichaje.js`:

- **Las órdenes de un mismo coche van en fila** (`enFilaDelCoche`). Leer el relé, decidir y mandar van juntos; la orden siguiente espera a que acabe la anterior y decide con el relé ya como lo dejó. Aquel «soltar» habría esperado al corte de Hamid y lo habría soltado. La fila está **en memoria y no en la base**, a propósito: el backend es un solo proceso, y un candado de la base tendría una conexión cogida los ~15 s de cada orden, lo que al cambio de turno se comería el pool. Si la de delante no acaba (`FICHAJE_ESPERA_FILA_MS`, 45 s), **bloquear se rinde** («había otra orden de motor en curso en este coche») y **soltar se manda igual**: soltar no deja tirado a nadie. Dos coches distintos no se esperan entre sí. El diagnóstico manual (`?rele=`) también pasa por la fila.
- **Antes y después de cortar se mira si el coche es de otro.** Antes de mandar el corte: si otra persona ya tiene un turno abierto en ese coche, no se corta («el coche ya lo lleva X»). Con el corte ya confirmado, se vuelve a mirar: lo que leyó la confirmación y, un momento después (`FICHAJE_COMPROBAR_TRAS_BLOQUEO_MS`, 3 s), el coche otra vez. **Si el contacto se ha puesto o el coche se ha movido**, el corte entró con el coche encendido, que es justo lo que prohíbe la regla de oro. **Si alguien ha abierto turno en el coche**, el coche es suyo. En cualquiera de los tres casos **se suelta en el acto** y se dice por qué. Lo del turno abierto no depende de lo que tarde Mapon en enterarse del contacto: se mira en nuestra base.

Lo que ve cada uno:

- **Quien termina** recibe «El motor se queda *libre*: el coche ya lo tiene X» o, si fue el contacto, «El motor NO se ha bloqueado (el coche se encendió mientras se bloqueaba: se ha vuelto a soltar)».
- **En el ciclo** de [[Ciclo de bloqueo de motor]] queda como «No se pudo bloquear», con ese mismo motivo.
- **Si soltar tampoco se confirma**, el motivo lo dice y pide avisar a Tráfico.

Lo prueba la sección 17 de `scripts/probar-corte-motor.js`, que reproduce la carrera con un corte que tarda en confirmarse. Con el código anterior falla en once comprobaciones.

## Sin repaso: solo bloquea el conductor (30/09/2026)

Hasta el 30/09/2026 había un **repaso**: cada diez minutos `app.js` llamaba a `repasarBloqueos()`, que cortaba el motor de todo coche parado de los que habían pasado **alguna vez** por un viaje o por el turno de alguien con el bloqueo. Se pensó para reintentar el corte que falla al terminar, pero guardaba para siempre: un viaje de prueba de 21 segundos dejó dentro al 1888LTJ, de Barcelona, y se lo cortaba cada vez que llevaba veinte minutos aparcado (ver abajo).

Camilo: *«No quiero ningún repaso. Los únicos que bloquearán son los conductores cuando inicien turnos y terminen; el sistema no bloquea nada sino que suelta.»* Así que:

- **Se quitó el repaso** (el cron, la función y la opción `?repaso=` del diagnóstico).
- **El cierre automático de las 14 h ya no corta** (30/09/2026): cierra el turno y anota «el motor no se toca». **Desde el 26/10/2026 (db/219) vuelve a cortar, pero solo con el coche detenido** (20 min quieto, 20 min con el contacto quitado —sabiéndolo— y con señal) y sin un «Sigo en el coche» en las últimas 2 h; si anda, pregunta y no cierra. Sin db/219 o con `FICHAJE_CIERRE_14H=off`, como el 30/09.
- **Lo único que corta es *Terminar turno*** (y el final de un viaje de la empresa). Lo que no se pudo bloquear ya no lo reintenta nadie: lo ve Tráfico.
- **Cada bloqueo y cada suelta del conductor queda apuntado** en `fichaje_orden_motor` sin usuario, junto a lo que suelta Tráfico. Con eso se pinta el ciclo de cada coche en [[Ciclo de bloqueo de motor]], que es donde se ve qué coche está bloqueado y se suelta el que se queda en el taller.

Queda `liberarConocidos()`, la herramienta de deshacer del diagnóstico: **suelta el motor de todo lo que el fichaje haya podido bloquear**. Existe por lo mismo que el freno de mano, y no tiene condiciones: liberar no deja tirado a nadie. Nunca toca un coche de otra sede.

**Un coche bloqueado que se mueve es un corte que no corta.** Si el relé dice 1 y el coche anda igual, lo que ese relé abre no es el circuito que enciende el motor: es un fallo de instalación. Lo nombraba el repaso en los logs; ahora sale el primero en el ciclo, en rojo.

## Los coches de otra sede no se tocan (30/09/2026)

Lo que manda órdenes a un coche —el corte de motor, las puertas, el conductor que se le pone en Mapon— **no miraba la sede**, y Mapon obedece esté el coche donde esté. Las pantallas sí apartaban Barcelona (`deLaFlotaVigilada` en `nucleo.js`, ver [[Vehiculos]]); el fichaje confiaba en otro límite, que solo entra el coche en el que alguien ficha, y daba por hecho que nadie fichaba uno de Barcelona.

> [!bug] El 1888LTJ, de Barcelona, cortado varios días
> El bot de puertas ponía **«Ejemplo: 1888LTJ»**, y esa matrícula es un coche real de Barcelona. El 17 y el 18/09 tres conductores de Madrid le abrieron y cerraron las puertas escribiéndola. El **24/09 a las 16:44** se abrió y cerró con ella un **viaje de 21 segundos** desde el WhatsApp de Camilo (usuario 7) — una prueba del botón de viaje —: al cerrarlo se le cortó el motor, y como un viaje deja el coche **para siempre** en el alcance del repaso (`unitsConControl`) y el cuadrante de Madrid no lo protegía, el repaso se lo volvía a cortar cada vez que llevaba 20 minutos aparcado. Tráfico lo soltó el 28/09 a las 13:16 y se volvió a cortar; alguien lo soltó desde Mapon el 29 por la mañana, rodó hasta las 15:31 y se volvió a cortar; Camilo lo soltó desde Mapon el 30. Ese día **era el único coche** del alcance del repaso: nadie tenía el bloqueo encendido.

Desde entonces `services/otraSede.js` dice qué coches son de otra sede (por **matrícula** y por **equipo** de Mapon; lista en memoria 5 minutos, y si la base falla se usa la última buena), y lo usan cuatro sitios:

| Dónde | Qué hace con un coche de otra sede |
|---|---|
| `fichaje.motor()` | **No lo corta nunca**, venga de donde venga la orden. Es la única puerta por la que sale un corte. Si no se puede saber la sede, tampoco corta |
| El alcance del fichaje y el ciclo | **«Liberar todos»** y [[Ciclo de bloqueo de motor]] ni lo miran: tampoco se le suelta un corte que Barcelona haya puesto a propósito desde Mapon |
| `fichaje.iniciar()` | No abre **turno ni viaje** con él (ni se le asigna conductor en Mapon). El bot: *«El 1888LTJ es un coche de Barcelona: por aquí no se lleva»*. Desde el 02/10, salvo a un conductor de Barcelona (abajo) |
| Las puertas (`puertasBot.ejecutar` y el bot de oficina) | No se abren ni se cierran; se dice al escribir la matrícula. Desde el 02/10, la oficina con `/puertas` sí (abajo) |

**Soltar a mano** desde el planificador tampoco lo toca. Y el ejemplo del bot pasó a `1234ABC`, que no es de nadie. Lo prueba la sección 13 de `scripts/probar-corte-motor.js`.

## Los conductores de Barcelona en el bot (02/10/2026)

Camilo: los de Barcelona tienen que poder abrir turno y abrir y cerrar coches por el bot, como los de Madrid, aunque todavía no tengan ficha ni datos. La regla de arriba deja de ser «un coche de otra sede no se toca» y pasa a ser **«el coche tiene que ser de la sede de quien lo coge»**. Ver [[Sedes]].

**Quién es de Barcelona.** `fichaje.participa` mira, en este orden: usuario con viajes encendidos, conductor de Madrid de alta y, **solo si el número no es de nadie de aquí**, una **cuenta ACTIVA de BOLT de la empresa de Barcelona** con ese teléfono (`repo/fichajeTurno.cuentaDeOtraSede`, sobre `conductor_externo.bolt_company_id` de db/174). Hace turnos con el nombre de BOLT, sin ficha (`conductor_id` vacío en el libro) y con `sede: 'barcelona'`. Una ficha de Madrid **sin contrato** con una cuenta activa de Barcelona cuenta como de Barcelona. Sin db/174 aplicada, la consulta contesta «nadie» y todo sigue como antes.

**La sede de cada coche** sale de Vehículos (`otraSede.sedeDe`, que ahora conoce las de todos). Un coche que no está en Vehículos cuenta como de Madrid.

| | Conductor de Madrid | Conductor de Barcelona | Oficina con `/puertas` | Viaje de la empresa |
|---|---|---|---|---|
| Abrir turno o viaje | coches de Madrid (y los que no están en Vehículos) | **solo coches de Barcelona**; con uno que no está en Vehículos, *«no lo tengo como coche de Barcelona»* | — | solo coches de Madrid |
| Puertas | las de su coche | las de su coche | **las de las dos sedes** | — |
| Motor | se suelta al empezar y se corta al terminar si toca | **ni se suelta ni se corta**: se lleva desde Mapon | — | como siempre |

Lo que cambia para el conductor de Barcelona en la conversación:
- El saludo no le promete desbloquear el motor.
- No ve «Ver mis turnos» ni «Código de lavado»: Barcelona aún no tiene planificador ni Ballenoil. Si escribe «turnos» o «lavado», se le contesta *«Por el momento esta opción no está disponible»*.
- «Desbloquear» le dice que el motor de su coche no se lleva por aquí.

Lo demás es igual: entregar coche, relevo, terminar, km y conductor en Mapon.

**El motor de otra sede tampoco se SUELTA** desde el 02/10: `fichaje.motor()` lo rechaza en los dos sentidos. Antes solo hacía falta para el corte, porque ningún turno podía estar en un coche de Barcelona. Si no se puede saber la sede, se suelta igual (soltar no deja tirado a nadie) y no se corta.

Los turnos de Barcelona **no salen en el panel «Fichaje» del planificador de Madrid**, ni en [[Ciclo de bloqueo de motor]].

Lo prueban las secciones 14 y 15 de `scripts/probar-corte-motor.js`. La conversación entera se simula en `Scripts de análisis/simular-bot-conductor.js` (escenas 8 a 10), y el panel de oficina en `simular-puertas-oficina.js`.

## Sin el alta confirmada, ningún coche (db/304, 26/11/2026)

**Apagado desde el 18/12/2026, por ahora** (`EXIGIR_ALTA_PARA_COCHE = false`): los nuevos vinculan y desvinculan sin el alta confirmada, y el portal ya no dice nada del alta. Encendido, funcionaba así: un contrato de plantilla propia desde el 27/11/2026 no vincula coche hasta que la gestoría confirma su alta (Gestoría › Altas): `iniciar` devuelve `sin-alta` y el bot y el portal se lo dicen. Solo conductores; si la base falla, deja pasar. Ver [[Gestoria#La pestaña «Altas»: las altas nuevas ante la gestoría (módulo 8, db/304, 26/11/2026)]].

## Con Mapon caído, se ficha solo en la base (05/10/2026)

El 05/10 a las 11:06, Mapon suspendió la cuenta por un pago pendiente y empezó a contestar a todo **«Company suspended»**. Con eso nadie podía abrir turno: el padrón de unidades se quedaba **vacío y en caché**, y el bot contestaba «No encuentro la matrícula» a cualquiera.

Camilo pidió que, mientras Mapon falle, se fiche solo en nuestra base y se deshabiliten las puertas, diciendo que es un problema de terceros. Y que, con cada error, se comuniquen con Tráfico.

**Cómo se sabe que está caído.** `services/mapon.js` mira **cada respuesta** de Mapon en `fetchMapon`, por donde pasan todas.
- Un error de cuenta (*suspend*, *payment*, *blocked*… o HTTP 401/402/403) lo da por caído.
- La siguiente respuesta buena lo levanta.
- Los errores de negocio, como «ese conductor ya existe», no cuentan.
- La ingesta le pregunta cada minuto (alertas y zonas), así que el aviso está siempre al día.
- Pasados 5 minutos sin noticias, se deja intentarlo otra vez.
- En el log sale `🚫 [MAPON] No disponible: …` al caer y `✅ [MAPON] Vuelve a responder` al volver.
- Fuera de `mapon.js` se pregunta con `fichaje.maponDisponible()`.

Además, `unidades()` ya **no guarda un padrón vacío**: si Mapon no da unidades y no hay nada anterior, lanza el error.

**Qué hace cada cosa mientras tanto:**

| | Con Mapon caído |
|---|---|
| Abrir turno | La matrícula se busca en **Vehículos** (`repo.cocheDeLaBase`: coche vivo, con su equipo de Mapon si lo tiene). El turno se apunta en el libro **sin conductor en Mapon y sin tocar el motor**, con la nota «Abierto solo en la base…». Al conductor se le dice que el motor y las puertas no están por un proveedor externo, y que si el coche no arranca o no puede entrar, se comunique con Tráfico |
| Puertas | No se manda la orden. Se apunta en `puerta_comando` y se contesta `puertasBot.SIN_SERVICIO`: «no se pueden abrir ni cerrar… proveedor externo, ajeno a Telecab. Comunícate con Tráfico». Vale para el conductor y para la oficina |
| Motor | `fichaje.motor()` no manda nada: ni soltar al empezar, ni «Desbloquear», ni bloquear al terminar. Quien tiene el bloqueo ve «El motor no se ha podido bloquear… Comunícate con Tráfico», y el ciclo lo apunta como no bloqueado |
| Km del turno | No se piden: el turno se cierra con «— km» |
| Entregar coche, relevo y terminar | Como siempre: todo eso es nuestra base |

Cuando Mapon vuelve, el siguiente turno se abre como siempre. Los que se abrieron sin Mapon se quedan sin conductor en Mapon y sin km. Lo prueban la sección 16 de `scripts/probar-corte-motor.js`, `scripts/probar-mapon-caido.js` y la escena 11 de `Scripts de análisis/simular-bot-conductor.js`.

**Los errores del bot mandan a Tráfico.** Desde el 05/10, cada mensaje de error del conductor termina en *«comunícate con Tráfico»*: matrícula que no se encuentra, coche de otra sede, no se pudo empezar o terminar, puertas. Lo pidió Camilo.

## Las variables de entorno

Ninguna lleva credenciales; son los interruptores de seguridad. `FICHAJE_MAX_HORAS`, `FICHAJE_BLOQUEO_MOTOR`, `FICHAJE_MIN_PARADO`, `FICHAJE_MAX_SIN_SENAL`, `FICHAJE_MATRICULAS`, `FICHAJE_ESPERA_FILA_MS` y `FICHAJE_COMPROBAR_TRAS_BLOQUEO_MS` (la fila de órdenes de cada coche y la segunda lectura tras cortar, desde el 11/10/2026) y, por si alguna instalación viniera invertida, `FICHAJE_RELE_LIBRE` / `FICHAJE_RELE_BLOQUEADO` (verificado en el coche real: 0 = libre, 1 = bloqueado). Desde el 26/10/2026 (db/219), el cierre de las 14 h: `FICHAJE_CIERRE_14H=off` lo apaga (vuelve el cierre sin mirar el coche), `FICHAJE_PRORROGA_HORAS` (2) es lo que vale un «Sigo en el coche» y `FICHAJE_REPREGUNTA_HORAS` (2) cada cuánto se le vuelve a preguntar y `FICHAJE_TOPE_HORAS` (24) cuándo se cierra sin más, sin tocar el motor. `FICHAJE_TELEFONOS` **ya no se lee** desde el 24/09/2026: quién participa se decide en el ERP.

> [!warning] Sin `FICHAJE_BLOQUEO_MOTOR=1` en Render no se bloquea nada
> Se ficha, se apuntan los turnos y los relevos, pero ningún motor se corta. El panel del planificador lo dice arriba a la derecha («Corte de motor apagado en el servidor»).

## La herramienta de diagnóstico

`modules/Operaciones/mapon.diagnostico.js` es la consola para todo esto: qué relé tiene un coche, a quién enlazaría un teléfono, qué devuelve Mapon tal cual y soltar la flota (lo de simular o aplicar el repaso se fue con él, el 30/09/2026). **Es solo lectura por omisión** y las opciones que actúan sobre un coche están marcadas una a una. **No está enlazada en ninguna pantalla, a propósito**: se llama por URL cuando hace falta, y quien la escribe sabe lo que hace. Ver [[Mapon]].
