---
tags:
  - telecab
  - como-se-trabaja
  - trampas
  - depuracion
  - lecciones
aliases: [Fechas sin toISOString]
---

# Trampas conocidas

Lo que ya costó tiempo, con su cifra y su remedio. Todas están sacadas de los
comentarios del propio código: si una de estas te muerde otra vez, el fichero ya
lo avisaba.

El denominador común de casi todas: **fallan en silencio**. Compilan, arrancan,
no lanzan, la pantalla se ve perfecta — y el número está mal. Por eso se escriben.

Ver [[Reglas de la casa]], [[Comprobadores]] y [[Glosario]].

---

## Lo que hace que un panel este "en directo" NO es la base de datos

**Medido el 23/09/2026**, con la pregunta encima de la mesa de si haria falta
pagar mas servidor:

| | Lo que se ensena es de hace | Por que |
|---|---|---|
| **Mapon** (la posicion) | **26 s** de media, mediana 14 s | la vuelta pasa cada 30 s y **la caja del coche solo habla cada ~40-67 s** |
| **BOLT** (quien va conectado) | **7 min 26 s** de media, la peor 15 min | la ingesta pasaba **cada 10 minutos** |
| la base | 291 ms la consulta entera del mapa | no es el cuello de botella **ni de lejos** |

El techo de Mapon **no es nuestro**: por mucho que se pregunte cada 10 segundos,
la caja no manda nada nuevo. Pasar de 30 s a 10 s gana unos **diez segundos** de
media y triplica las llamadas.

El de BOLT si era nuestro, y era de diez minutos. Bajar la ingesta a **un
minuto** sale casi gratis: la ventana de dos horas cabe en UNA pagina y se
resuelve en ~650 ms. Lo caro de BOLT nunca fue esto, era el padron (dieciocho
paginas). Antes hubo que arreglar dos cosas: la escritura era **un INSERT por
apunte** (~270 idas y vueltas por pasada) y el latido **no tenia anti-solape**.

> [!warning] Ampliar la base no habria arreglado nada
> Las dos mitades del panel dependen de **APIs ajenas y de una caja GPS**, no de
> PostgreSQL. La consulta del mapa tarda 291 ms y escribir 108 posiciones tarda
> 1 ms. Antes de pagar capacidad, medir de donde viene el retraso.

## Una tarea de cada minuto que corre cada dos

`services/ingesta.js`, `toca()`

El latido salta a **:00** de cada minuto, pero la tarea anterior queda apuntada
uno o dos segundos después —a :01, a :02—. Al minuto siguiente lleva **58 s**
y `toca()` dice que todavía no: la tarea de cada minuto corría **cada dos**. Se
vio en producción el 23/09/2026: 17:08, 17:10, 17:12, 17:14…

**Remedio:** una holgura de un cuarto de latido (`HOLGURA_MS`, 15 s). A las
tareas de una hora no les cambia nada; a las de un minuto, todo.

## El cron que se pisa a si mismo

### Una vuelta lenta + `cron.schedule` = avalancha que no se recupera sola

`services/flotaViva/motor.js`

**23/09/2026.** BOLT empezo a contestar **429** (demasiadas peticiones) al bajar
el padron. Cada pagina reintenta con espera, asi que una vuelta de Flota viva
paso de **1 segundo a 11 minutos**. Y `cron.schedule` **no espera a la promesa**:
mete la siguiente a los cinco minutos. Cada vuelta nueva pedia a BOLT lo mismo,
lo que provocaba mas 429, que alargaban mas las vueltas.

A las 12:45 dejo de terminar ninguna. El mapa se quedo con los puntos al dia
—esos van por otra vuelta, cada 30 s— y las etiquetas congeladas, acusando de
**«rueda sin nadie»** a conductores que estaban de viaje en BOLT.

Dos cosas lo hacian peor:

- **El reloj del padron se marcaba al TERMINAR.** Mientras una descarga de
  quince minutos estaba en curso, las tres vueltas siguientes veian el reloj
  viejo y lanzaban su propia descarga entera.
- **Dos vueltas a la vez se corrompen**: se vio en vivo un
  `duplicate key value violates unique constraint "uq_fv_tramo_abierto"` cuando
  dos coincidieron sobre los mismos tramos.

**Remedio:** bandera `corriendo` en `pasada()` —como la que ya tenia
`posiciones.js`, cuyo comentario avisaba justo de esto—, el reloj del padron se
marca **al entrar** (y se devuelve si falla), y un reloj de guardia que ESCRIBE
en `fv_vuelta.error` cuando una vuelta pasa de cuatro minutos.

**Y la causa de fondo: se bajaba el padron DOS VECES.** La ingesta
(`padron_bolt`) y el motor pedian el mismo `getDrivers` —dieciocho paginas por
flota— cada hora, cada uno por su lado. Desde el 23/09 el motor lo lee de
`conductor_externo`, que es lo que la ingesta ya dejo escrito, y **no llama a
BOLT para eso**. Medido: el padron del motor paso de **mas de 90 segundos**
(colgado en reintentos por 429) a **7**, y `fv_conductor` gano 57 conductores
porque el padron de la casa es mas completo que lo que devolvia la ventana.

### Mil setecientos INSERT sueltos dentro de una transaccion

El mismo padron escribia `fv_vehiculo` y `fv_conductor` **fila a fila** en un
bucle dentro de una transaccion. Dos cosas malas a la vez: ~1.750 idas y vueltas
a Frankfurt, y las filas **bloqueadas** todo ese rato. Dos padrones a la vez
—el de produccion y uno lanzado a mano— se cruzaron y PostgreSQL mato a uno:
`deadlock detected`.

**Remedio:** dos sentencias con `unnest`, **ordenadas por uuid** (dos procesos
que escriben lo mismo cogen las filas en el mismo orden y ya no se cruzan) y
**deduplicadas**: quien esta en las dos flotas viene dos veces, y un INSERT
masivo con la clave repetida no es lento, es un error —*cannot affect row a
second time*—. El bucle de antes lo absorbia sin enterarse.

> [!warning] Una tabla de vueltas con `error` vacio no significa que fueran bien
> `fv_vuelta` insertaba la fila al empezar y la cerraba al acabar. Un CUELGUE no
> es una excepcion: no pasa por el `catch`, asi que la fila se quedaba con
> `terminada_at` y `error` en NULL. Cuarenta filas vacias y ni un mensaje de
> error en ninguna parte.

### La mitad viva y la mitad congelada

El [[Mapa de flota]] junta dos vueltas de ritmos distintos: la **posicion** cada
30 s y **quien va conectado en BOLT** cada 5 min. Si la segunda se para, la
pantalla **sigue pareciendo viva** —los puntos se mueven— y miente en las
etiquetas. Desde el 23/09 la cinta dice la edad de las DOS y un rojo levantado
sobre datos viejos se pinta hueco y no dispara el aviso: llamar a un conductor
que esta trabajando para preguntarle por que no trabaja se paga dos veces.

## Fechas, husos y la jornada

### Una hora escrita a mano y casteada a `timestamptz` se va DOS horas

`modules/Fichaje/fichaje.repo.js`

La zona de la sesión de PostgreSQL en producción es **UTC** (`SHOW TimeZone`).
Así que `'2026-09-23T11:00:00'::timestamptz` no son las once de Madrid: son las
once **UTC**, o sea **las 13:00 de aquí**. Se corrigó un fichaje a las 11:00 y
quedó a las 13:00; en invierno habría sido una hora y habría costado más verlo.

**Remedio:** pasar primero por `::timestamp` —un instante sin zona, que es lo que
de verdad es un texto escrito por una persona— y decirle en qué zona se lee:

```sql
($2::timestamp AT TIME ZONE 'Europe/Madrid')
```

**No se arregla cambiando la zona de la sesión**: eso movría en silencio todo lo
demás. Y conviene **rechazar** en el servicio lo que no venga como
`AAAA-MM-DDTHH:MM`: una `Z` al final se colaría por el mismo sitio y volvería a
mover la hora sin avisar.

Ojo con la dirección, que son dos operaciones distintas con la misma cara:
`timestamp AT TIME ZONE zona` → **timestamptz** (lo interpreta), y
`timestamptz AT TIME ZONE zona` → **timestamp** (lo traduce). Ver también
[[#`date AT TIME ZONE` no es `timestamp AT TIME ZONE`]] si está apuntada.

### `toISOString()` sobre un DATE devuelve el día ANTERIOR en Madrid

`services/repo/vigencia.js`, `modules/Conductores/fantasma.repo.js`,
`modules/Ticketera/ticketera.repo.js`

El driver devuelve una columna `date` como un `Date` a **medianoche local**, y
pasarlo a UTC desde Madrid lo tira al día de antes. Salió un mensaje que decía
*"pisa el tramo del 12"* cuando el tramo empezaba el 13.

**Remedio:** la fecha se formatea en SQL con `to_char(col,'YYYY-MM-DD')`, o en JS
con `getFullYear/getMonth/getDate`. Nunca `toISOString`.

**Y la trampa hermana:** `String(fecha).slice(0,10)` devuelve `"Fri Sep 11"`. Se
cuela sin romper nada y después los rangos se comparan como texto y dejan de tener
sentido.

Pasó de verdad el 27/10/2026 en «Pasar a plantilla propia» (`services/repo/alta.js`,
`convertirAPropia`): `dia <= String(ett.alta).slice(0, 10)` comparaba «2026-10-14»
con «Tue Jul 14», y como el «2» va antes que la «T», **nadie** podía pasar de la ETT
a propia, fuera cual fuera la fecha. Lo vio Camilo con Sara Zamora. Se lee con
`to_char` y lo vigila `scripts/comprobar-pasar-a-propia.js`, cuya base de mentira
devuelve el `Date` como lo hace `pg`.

### `new Date('2026-07-09')` es medianoche UTC, o sea el 8 en Madrid

`modules/Nominas/nominas.excel.js`, `modules/Administracion/recaudacion.repo.js`

**Coste:** se coló entera en el Excel de la gestoría — **249 fechas de ingreso,
todas un día antes**.

**Remedio:** construir con `Date.UTC`, o a **mediodía UTC**, que es inmune a
cualquier cambio de huso. Segundo filo en recaudación: `dd/mm/aaaa` lo lee
`new Date()` a la inglesa, y el calendario de la casa escribe justo en ese
formato — un recibo del día 10 entraba con fecha de octubre y **caía en otra
quincena**. Ahí hay parser propio por formato.

### Restar 24 horas se salta una jornada el día del cambio de hora

`services/visibilidad.js`, `modules/Control/control.service.js`,
`modules/Operaciones/auditoria.service.js`, `modules/Planificacion/eventos.repo.js`

El día del cambio tiene 23 o 25 horas. **Síntoma:** el día después de adelantar el
reloj, entre las 00:00 y la 01:00 "ayer" salía **anteayer**, y arrastraba la
tarjeta de Ayer, el lunes de la semana, el gráfico y qué días refresca el cron.
En auditoría, con el salto fijo se contaba una hora dos veces en marzo y se perdía
en octubre.

**Remedio:** caminar el calendario desde el **mediodía UTC**, y calcular el fin del
día como el **inicio del día siguiente**, no sumando 86.400.

### Octubre tiene 31 días y UNA HORA

`services/bolt.js`

Del 1 a las 00:00 al 31 a las 23:59 hay 31 días y una hora, porque esa madrugada
se atrasan los relojes — y eso **supera el límite de rango de la API de BOLT**.

**Remedio:** `fetchRangoCompleto` parte el rango y **fusiona antes de procesar**,
para que un turno que cruce el corte se siga midiendo entero.

### `AT TIME ZONE 'Europe/Madrid'` se queda con la SEGUNDA de la hora que se repite

`modules/Combustible/lector.comun.js`, `combustible.repo.js`,
`combustible.auditoria.js` → `instante` (23/10/2026)

El último domingo de octubre, de 02:00 a 02:59, cada hora de Madrid pasa dos veces.
Una hora escrita sin zona (la del correo de Ballenoil: «25/10/2026 02:30») vale para
dos instantes, y `'2026-10-25 02:30'::timestamp AT TIME ZONE 'Europe/Madrid'` da
siempre el segundo (01:30 UTC, horario de invierno). Un repostaje de la primera
pasada (00:30 UTC) se auditaba **una hora tarde**: el coche ya en otro sitio, el
depósito sin subir, y rojo por los dos lados sin nada raro. **Remedio:** desempatar
con otra hora que sí tenga zona. En Combustible, la de llegada del correo
(`recibido_at`, de la cabecera): si llegó antes del segundo instante, era el
primero. Se hace al auditar; lo guardado no se toca. Quién llevaba el coche en BOLT
aún usa la hora guardada (ver [[Estado y pendientes]]).

### `getHours()` en un servidor UTC desplaza la franja nocturna

`modules/Nominas/nominas.repo.js`

El servidor corre en UTC: allí las 23:30 de Madrid son las 21:30, y la franja
nocturna se desplazaría **una hora en invierno y dos en verano**.

**Remedio:** `PARTES_MADRID` con `Intl.DateTimeFormat` y `timeZone: 'Europe/Madrid'`.

### `Intl.formatToParts` dentro de un bucle bloquea el servidor

`services/flotaViva/repartoTurnos.js`

El remedio de arriba es correcto, pero **caro**: cada `formatToParts` cuesta unos
4 µs y monta un array de objetos. El reparto de turnos lo llamaba unas veinte
veces por cada tramo de trabajo, y con miles de tramos eran **440 ms de CPU por
cada carga de Control · En directo** (03/11/2026), la mitad de la petición. Es
JavaScript síncrono: mientras dura, Node no contesta a ninguna otra petición.

**Remedio:** el desfase de Madrid solo cambia en horas en punto UTC (el cambio de
hora es a las 01:00 UTC). Se le pregunta a `Intl` **una vez por hora**, se guarda
en un `Map` y el resto es `new Date(ms + desfase)` con `getUTC*`. Mismo resultado
en 296.000 instantes comprobados, 28 veces más rápido. Para una fecha suelta,
`Intl` directo sigue bien; dentro de un bucle sobre tramos, no.

### Una clase de Tailwind montada con trozos no existe

`tailwind.config.js` · `scripts/tailwind-safelist.js`

Desde el 03/11/2026 Tailwind va **compilado**, no por la CDN «Play». Play
compilaba mirando la pantalla, así que cualquier clase funcionaba aunque se
montara en tiempo de ejecución. El compilador lee el **código**: una clase
existe solo si su nombre COMPLETO está escrito en algún fichero de `content`.

```js
`bg-telecab-${tono}/15`                    // NO genera nada: la insignia sale sin color
{ ok: 'bg-telecab-green/15', … }[estado]   // SÍ: el nombre está entero en el mapa
```

No da ningún error: la pantalla sale, solo que sin ese color o ese borde. La
auditoría de ese día encontró 121 construcciones así en 38 ficheros; 20 clases
no estaban escritas enteras en ningún sitio (insignias de Bloqueo de motor y
Vehículos, botones de la Ticketera, píldoras del Call Center).

**Remedio:** escribir la clase entera en un mapa, o añadir su FORMA a
`scripts/tailwind-safelist.js`, que ya cubre las de los ayudantes de la casa
(`Listado.fmt.etiqueta`, los tonos de `Dialogo`…) con todos los tonos. En
local se recompila sola al guardar una vista; en Render, en cada despliegue.

### La jornada operativa: cinco horas ciegas cada noche

`modules/Control/cockpit.service.js`

Cuando el cockpit usaba fecha de calendario, entre las 00:00 y las 05:00 enseñaba
el plan del día siguiente: **la noche en curso no salía en ninguna pestaña** —NN
vacío, 0 personas— mientras las llamadas y las J se grababan en la jornada
anterior. Consecuencia real: **dos operadores llamando al mismo conductor**.

**Remedio:** la jornada la dice `repo/llamadas.diaOperativoHoy()`, y es la única.
Ver [[Jornada y turnos]].

### Sellar a las 05:30, no a las 03:25

`app.js`

La jornada va de 05:00 a 05:00, así que a las 03:25 el turno de noche **todavía
está rodando**: sellar ahí guardaba la foto a medias.

### La nómina va por día natural, y NO es un fallo

`modules/Nominas/nominas.repo.js` (`HORA_CORTE = 0`)

Cuando las horas se cortaban a las 05:00 y el dinero a medianoche, las dos mitades
no cuadraban en el borde del mes: **2.825,85 € en 914 pedidos** de la madrugada del
1 de septiembre quedaban fuera de agosto mientras sus horas quedaban dentro, y **a
dos personas les cambiaba si superaban el umbral del MBO FAS**.

**Consecuencia que hay que saber:** las horas de la nómina no coinciden con las de
la bitácora para quien trabaja de noche. Es deliberado.

### `desde <= NULL` en SQL no es falso: es DESCONOCIDO

`services/repo/vigencia.js`

**Síntoma:** no casa **ninguna** fila. Y decirlo en JavaScript no basta, porque el
`null` llega igual a la consulta.

**Remedio:** todas las comparaciones van en `COALESCE(…, CURRENT_DATE)`.

### Los días de la semana empiezan en lunes, y `getDay()` no

`services/nucleo.js`

Había **seis copias** del array de días repartidas por el código. Y miércoles es
**X**, no M.

### Los minutos con segundos no se redondean: salía «09:60»

`calendario.partesMadrid` da los minutos del día **con los segundos como fracción**. Si
la hora sale con `Math.floor(min / 60)` y los minutos con `Math.round(min % 60)`, a
partir de hh:59:30 los minutos llegan a 60 sin que suba la hora. Además, cualquier hora
con 30 segundos o más sale con un minuto de más.

Pasó en [[Quien tenia el coche]] (revisión del 02/12/2026): un tramo de BOLT de 08:00:00
a 09:59:45 se escribía «08:00 – 09:59» en un sitio y «09:60» en otro, también en el
justificante PDF.

**Remedio:** quitar los segundos ANTES de partir (`Math.floor(min)`) y sacar la hora y
los minutos de ese entero.


---

## [[Mapon]]: lo que devuelve no es lo que parece

### `mileage` NO es el odómetro del coche

`services/mapon.js`, `modules/Vehiculos/vehiculos.repo.js`, `docs/API_MAPON.md`

Son los km **desde que se instaló el dispositivo**. Se estuvo guardando ese, y
`/vehiculos` enseñaba **30.723 km en un coche que lleva 629.100** (5886LBZ,
contrastado contra el taller el 09/09/2026). De 27 coches con los dos datos, **25
daban un imposible**.

**Remedio:** el odómetro bueno es `include[]=can` → **`can.odom`**, la lectura del
CAN, o sea el número del cuadro: **26 de 26 cuadran**. Lo dan 90 de 144 unidades;
los demás se quedan **sin dato en vez de con uno falso**, y necesitan un *ancla*
manual. Ver [[Km por odometro CAN]].

### El `state` de Mapon es un OBJETO, no una cadena

`services/mapon.js`

Es `{name, start, duration, debug_info}`, y hay además un `movement_state` aparte.
Tratarlo como texto daba **`[object Object]` en las 144 unidades**.

### La ignición viene como `{gmt, value:'on'|'off'}`

`services/mapon.js` (`contactoPuesto`)

`!!Number(u.ignition)` sobre ese objeto da `NaN`, y `NaN` es `false`: **el sistema
se pasó semanas creyendo que ningún coche tenía nunca el contacto puesto**. Y eso
no era cosmético — era lo que debía frenar el corte de motor.

**Remedio:** `contactoPuesto()` acepta objeto, booleano, número o texto
(`on`/`off`/`ign_on`…) y devuelve **`null` cuando no lo sabe**. *"No lo sé" nunca
puede leerse como "no".*

### La hora del contacto es la del encendido, no la de la lectura

`services/mapon.js` (`contactoDesde`) · `services/fichaje.js` (`hayQueApagar`)

El `gmt` de `{gmt, value:'on'}` es **la hora a la que se encendió** (o se apagó)
el coche, no la de la última lectura. Comprobado el 21/10/2026 en seis coches
encendidos contra `unit_data/ignitions.json`: el 0626MMZ marcaba las 06:00:39, su
encendido, aunque mandaba datos al minuto. El fichaje lo tomaba por la edad del
dato y solo frenaba el cierre si era «de los últimos 10 minutos». Así, un coche
encendido más de 10 minutos dejaba **terminar el turno con el contacto puesto**:
Carlos con el 0698MMZ el 21/10 a las 02:53, con cinco horas encendido.

**Remedio:** que el dato es de ahora lo dice `last_update` (`segSinSenal`). El
campo se llama `ignicionDesdeSeg`, cuánto lleva así. Y el Mapon de mentira de las
pruebas trae las dos cosas como el de verdad: con un campo que el falso no traía,
la prueba pasaba y producción no.

### `include` con varios valores va como ARRAY

`services/mapon.js`

`include[]=relays&include[]=ignition`. Separados por comas, **Mapon los ignora en
silencio** y devuelve la unidad sin esos bloques: parece "no tiene relés" cuando lo
que pasa es que no se pidieron bien.

**Remedio:** el helper `incluir(...)`.

### `status: ok` del relé confirma que la orden salió, no que el relé cambiara

`services/mapon.js`

**Remedio:** toda operación de relé **relee** `unit/list` con `include=relays`
(`cambiarReleConfirmado`, 5 reintentos cada 2 s).

Relacionado, y probado en flota el 18/08/2026: `unit_commands/execute` respondió
`{"status":"ok"}` a un `open_windows` y **las ventanillas no se abrieron**, en dos
marcas distintas. Ese `ok` es un acuse de recibo de Mapon, no una confirmación del
vehículo.

### El error 1006 no distingue "sin permiso" de "esa ruta no existe"

`services/mapon.js`, `docs/API_MAPON.md`

Comprobado el 16/09/2026: `unit/change_relay_list.json`, que es **inventada**,
devuelve el mismo 1006. Un 1006 nunca prueba por sí solo que un método exista.

**Remedio:** `probarRele` pide una ruta inventada **como control** para poder
distinguir los dos casos.

### `route/list` devuelve el trayecto entero aunque solo roce la ventana

`services/mapon.js`

**Caso 0348MMZ:** "60,7 km en descanso" que eran de toda la mañana; lo real tras
las 11:41 eran unos 2 km.

**Remedio:** `kmEnVentanaExacto` recorta con haversine sobre `decoded_route`.

### Un trayecto «abierto» en `fv_ruta` puede no existir ya

`modules/Control/panel.service.js` → `historialConductor`

Mapon a veces abre un trayecto y luego lo da **cerrado con otro número**: el
0870MMZ el 28/09 a las 19:58 tenía el 11875183846 abierto y el 11875185266
cerrado (19:58 → 20:24). El abierto no vuelve a venir en `route/list` y se
queda con `fin` en NULL para siempre: el 29/09 había **202** así, uno del 03/09.
No suman km (todo lo de km exige `fin`), pero los trazos de En directo marcaban
«en curso» todo lo que viniera después, porque la condición solo miraba que el
trayecto abierto hubiera empezado antes.

**Remedio:** un abierto solo cuenta si **no hay un trayecto cerrado del mismo
equipo que empiece a la vez o después**. Y además solo en coches que van por
GPS: con el CAN los km llegan aunque el trayecto siga abierto.

### Un coche que no apaga tiene UN trayecto de horas

Mapon no le pone km a un trayecto hasta que el coche para, y un VTC que espera
con el motor en marcha no para: el 0870MMZ llevaba un trayecto abierto desde las
05:34 hasta pasadas las 11:40. Todo lo que se mida solo con `fv_ruta` se queda
en cero esas horas. **Remedio:** medir con `rutas.FUENTE_KM` (el odómetro CAN si lo
hay), como el cockpit; los trazos de En directo lo hacen desde el 29/09/2026.

### `unit_id[]=a&unit_id[]=b` devuelve solo la PRIMERA

`services/flotaViva/fuentes.js`

Hay que pedir las unidades de una en una. Y `include[]=total_distance` baja la
respuesta de **240 KB a 27 KB**. Una serie vacía **no es un error**: es un coche
sin CAN.

### El tipo de alerta más frecuente no estaba en el catálogo

`services/mapon.js`

**102 de 193 alertas de una semana** salían en pantalla con su código crudo,
`not_in_obj`.

### Límites duros que hay que respetar

`docs/API_MAPON.md`

Ventana máxima de **31 días**, 150 resultados por página, y **5 peticiones
concurrentes** por cuenta (error 1011). El poller ya consume: cualquier barrido de
flota va con cola de concurrencia ≤ 4.

---

## [[BOLT]]: errores que llegan como éxito

### `fetchAllPaginated` devuelve datos PARCIALES en silencio

`services/bolt.js`, `modules/Operaciones/auditoria.service.js`

Si una página falla, deja lo que llevaba y sigue. **Media lectura de logs convierte
a un infractor en "espera" y el día quedaría congelado como limpio.**

**Remedio:** ante datos incompletos, la auditoría **aborta el día entero**. Y el
adaptador grita: compara con `total_rows` y escribe `INCOMPLETO` en el log si leyó
menos.

### BOLT responde HTTP 200 con el error DENTRO del cuerpo

`services/bolt.js`

Si no se mira, **un error se confunde con "no hay datos" y el mes se escribe vacío
sin avisar**. Los 498xxx son de negocio (no se reintentan); 998 y 999 son
transitorios (sí).

### `CLIENT_TIMEOUT` llega como HTTP 200 con 0 registros

`services/bolt.js`

Si no se reintenta, **se pierde el tramo entero creyendo que no había datos**.

### El tope de páginas cortaba justo los primeros días del mes

`services/bolt.js`

La API devuelve los logs **del más reciente al más antiguo**, así que al cortar en
100 páginas se perdían los primeros días. Ahora `MAX_PAGINAS = 2000`.

### Resetear el contador de reintentos antes de tiempo = bucle infinito

`services/bolt.js`

`reintentosTimeout = 0` va **después** de confirmar que la página trajo datos, no
al ver un HTTP 200.

### BOLT cambia la matrícula de un coche sin avisar (y el pasado se reescribía)

`services/flotaViva/motor.js` (padrón), `services/flotaViva/matriculas.js`

El 26/11/2026 BOLT le puso a un identificador de coche que ya existía la
matrícula de otro. El padrón la pisaba y TODO el pasado de ese coche se leía
con la matrícula nueva: un conductor salió con 1.013 km fuera de BOLT. Desde el
04/12 lo de antes queda en un archivo (ver [[Flota viva]]). Y un coche puede
tener **varios** identificadores: cruzar `fv_vehiculo` por `mapon_unit` multiplica
los km por filas; se cruza por `rutas.COCHE_DE_EQUIPO`.

### El `fetch` de Node no trae tiempo límite

`services/bolt.js`, `services/mapon.js`

Si la API acepta la conexión y no contesta, la petición **se cuelga** y con ella lo
que la lanzó: un cron, una pantalla, el botón que alguien acaba de pulsar. *"En
Mapon esto ya se arregló, precisamente porque pasó; aquí seguía sin arreglar."*

**Remedio:** `AbortController` — 20 s en Mapon, 120 s en BOLT (generoso a
propósito: un barrido de 15 días tarda minuto y medio de forma legítima).

### `has_cash_payment: false` no es lo mismo que "no vino el dato"

`services/bolt.js`, `modules/Conductores/cazamiento.repo.js`

Convertirlo a booleano perdería la diferencia. *"Decir 'no tiene efectivo' cuando
en realidad no lo sabemos sería peor que no decir nada."*

### Un coche que BOLT deja de dar no cierra su tramo nunca

BOLT no avisa de que un coche se va: deja de salir en `getVehicles` y de tener
apuntes. Un tramo solo se cerraba con un apunte nuevo de ESE coche, así que el que
estaba abierto seguía abierto para siempre. El 26/11/2026 hacia las 09:35 BOLT dejó
de dar cinco coches (al 5631LBW le cambió el identificador: tiene tres filas en
`fv_vehiculo`; el 9753LNT desapareció). Dos se quedaron «en viaje» con su conductor,
que ya trabajaba en otro coche, y la Bitácora selló 17,8 y 18,5 h en un día en que
BOLT decía menos de 8.

Desde el 27/11, `cerrarHuerfanos` (services/flotaViva/motor.js), en cada vuelta,
cierra y deja «desconectado»:
- el tramo de un coche que el padrón no ha devuelto en tres horas (si el padrón
  lleva dos horas sin pasar, no se toca nada);
- el de un conductor que ya está en otro coche, si el viejo no ha dicho nada desde
  entonces.

El sellado de las 05:35 vuelve a calcular los tres últimos días, así que lo
inflado se corrige solo. Los km que acumuló el tramo colgado se quedan en él.
Pruebas en test/tramos-huerfanos.test.js. Para buscar casos:
`Scripts de análisis/horas-dobles/colgados.js`, que está fuera del repo.

### `ON CONFLICT` falla si BOLT manda la misma cuenta dos veces

`modules/Conductores/cazamiento.repo.js`

Error literal: *"cannot affect row a second time"*.

**Remedio:** deduplicar por uuid en un `Map` antes de insertar.

---

## Kilómetros: la zona de guerra

### Los km NO son "odómetro final − odómetro inicial"

`services/flotaViva/motor.js`

Un equipo sin cobertura se pone al día de golpe y el salto entero cae en el tramo
abierto. **Sacó 18,9 km en un coche que llevaba tres minutos parado.**

**Remedio:** se mide cada trozo contra el **reloj del equipo** (`senal_at`), no el
nuestro; nada por encima de 50 m/s (180 km/h) se suma, y lo dudoso se marca
(`km_dudoso`).

### El total del intervalo caía entero en el último tramo

`services/flotaViva/motor.js`

Quien se ponía en descanso, hacía veinte kilómetros y volvía a espera entre dos
vueltas **aparecía con los veinte km en "descanso"**.

**Remedio:** reparto proporcional al tiempo; el último tramo se lleva el resto para
que cuadre al metro.

### Un tramo "desconectado" abierto absorbe días de km ajenos

`services/flotaViva/rutas.js` (`FIN_KM`)

**Caso:** un conductor se desconectó del 7550KYT el 15/09 a las 06:41, se fue a
otro coche, y el reporte le apuntó **256 km "fuera de servicio"** que eran 217 de
ese coche más sus 38 reales. Había **21 tramos abiertos de más de 12 h imputando
~2.500 km** a gente que no iba dentro.

**Y volvió dos veces más:** al cerrarse el tramo (58 h de duración) dejó de
cortarse y sus 219 km reaparecieron; y una guarda por rendimiento dejaba fuera al
conductor que aparece en dos coches a la vez. Medido: **512 tramos cerrados de más
de 12 h en treinta días, 11.327 horas**.

**Remedio:** el corte vale para tramos abiertos **y cerrados**. Ver
[[Corte de tramos]].

### Los km salen de `fv_ruta`, nunca de `fv_tramo.km_m`

`services/flotaViva/rutas.js`

El odómetro solo llega a ratos y sus metros caen en el tramo que estuviera abierto
cuando Mapon habló: **11 km imputados a un descanso de 12 minutos**. Y el `mileage`
de `unit/list` llega **estancado** entre vueltas, así que la resta da cero.

`fv_ruta` es la fuente que cuadró con el informe de BOLT **al 0,03 %**.

**Medido otra vez el 01/12/2026** con el 30/11 (Scripts de análisis/bolt-v2):
- **El odómetro apuntado en cada tramo** (`odometro_ini_m/fin_m`) **llega tarde.** La espera que va detrás de un viaje salía a 66 km/h (la de verdad, a 21), y el viaje a 15 km/h (de verdad, a 29). Lo usaba «Tus km con el coche» del portal, que pasó a la cuenta de la casa (`rutas.kmDeCocheEnRato`).
- **`km_m` se queda muy corto.** En descanso sumaba 369 km donde la cuenta oficial da 2.461.
- **Hoy solo lo leen las franjas de Flota Viva,** apagadas desde el 08/09/2026 (`FV_ALERTAS`). No se encienden sin cambiar antes sus km: ver el aviso en `franjas.js`.
- **El historial por coche** (`/flota-viva/api/historial/:matricula`), que también lo leía, se quitó: no lo pedía ninguna pantalla.

### El GPS miente en los coches donde falla; manda el CAN

`services/flotaViva/rutas.js`

Medido el 16/09/2026: el GPS va un 4 % por debajo del odómetro en el conjunto de la
flota (mediana coche a coche 0,4 %), pero **el 0454MMZ marcó 45 km de GPS contra
518 reales**.

**Remedio:** elección coche a coche y ventana a ventana; si el CAN queda por debajo
del 85 % del GPS es que calló, y se pasa a GPS **con aviso** ("KM POR GPS").

### El filtro de velocidad imposible se comía km buenos

`services/flotaViva/rutas.js`

Dos lecturas separadas veinte segundos con un kilómetro de diferencia son 180 km/h
en el papel y un coche normal en la calle. **Le quitaba 16 de 292 km a uno y 30 de
414 a otro.**

**Remedio:** `HOLGURA_CUENTA_KM = 2` km antes de juzgar la velocidad.

### Dos unidades de Mapon con la misma matrícula

`services/mapon.js` → `elegirEquipo()`

Pasa al cambiar el GPS sin dar de baja el viejo. Hasta el 28/09/2026 cada parte
del ERP cogía uno distinto sin decirlo: el fichaje, el **primero** de la lista
(`unidadPorMatricula`); la ingesta, el **último** (`flotaMapon` pisaba el `Map`);
`fv_vehiculo.mapon_unit` se quedaba con el que saliera la primera vez y **no se
volvía a mirar**; y Vehículos no enlazaba ninguno. Resultado: el **5886LBZ**
fichaba, medía km y enlazaba el odómetro con el equipo **898080, sin GPS ni
CAN**, mientras el bueno (932730, con CAN y relé de corte) rodaba al lado; y el
**5912LBZ** se quedaba sin odómetro del cuadro teniendo 523.672 km en el CAN.

**Remedio: UNA regla para todos** (fichaje, motor de [[Flota viva]] y enlace de
Vehículos): gana el que da **CAN**, luego el que tiene **relé de corte**, luego
el que tiene **GPS**; a igualdad, **se queda el que ya se usaba** —el GPS es lo
único que cambia de un momento a otro y, sin eso, dos equipos iguales se
turnarían— y si no hay ninguno en uso, el de `unit_id` más alto (el más nuevo).

> [!warning] Cambiar de equipo NO es restar contadores
> El `mileage` es de cada equipo (km desde que se instaló). Al cambiar de equipo,
> el motor no suma esa vuelta y parte de la lectura nueva, y Vehículos vacía
> `km_gps_m`. Un ancla del taller tomada con el equipo viejo en un coche **sin
> CAN** hay que volver a tomarla.

La solución de fondo sigue siendo **dar de baja la unidad vieja en Mapon**: la
sincronización de Vehículos lista cuál sobra en cada matrícula.

---

## El nombre no identifica

### Cruzar por nombre: 752 h contra 825,3 h del mismo día

`modules/Control/reporteHoras.repo.js` — reescrito el 07/09/2026

El reporte del domingo 06/09 decía 752 h y Visibilidad 825,3 h. No era el cálculo:
las filas venían de las hojas y las horas de PostgreSQL, y se cruzaban **por el
nombre**. Quien se escribiera distinto entraba con 0 h; quien no estuviera en
ninguna hoja no entraba.

**Remedio:** lista y horas del mismo sitio, cruzadas por `conductor_uuid`. Lo mismo
en el reporte 5-5, donde *"una persona con dos cuentas con nombres distintos salía
dos veces, o ninguna"*.

### Homónimos: hay tres en el padrón real

`modules/Conductores/cazamiento.repo.js`

Una cuenta enlazada con la persona equivocada **le imputa las horas a otro**. El
cazamiento automático solo casa por **teléfono 1:1**; quién es quién lo confirma
una persona.

**La única excepción razonada** es la matrícula: *"es un identificador legal y único
del vehículo, no una forma de escribir algo"*.

### Caracteres invisibles pegados al copiar de un PDF

`services/nucleo.js`

Espacios de ancho cero, marcas de dirección de texto, guiones suaves: **dos nombres
idénticos en pantalla que no lo son**.

**Remedio:** `normClave()` los quita, y además **ordena las palabras**, para que
"GARCIA LOPEZ, Juan" y "Juan García López" den la misma clave.

### El ID_BOLT se le pide a `v_agenda`, no se recalcula

`modules/Planificacion/LEEME.md`

Es la clave con la que el motor cruza las dos mitades del cuadrante **y es un
nombre, no un uuid**: armarlo con otra expresión, *aunque fuera "la misma" escrita
dos veces*, bastaría para que un conductor apareciera en la agenda y no en su coche.

### Las cabeceras de la hoja no corresponden con el contenido

`scripts/archivo/cargar-conductores.js`

La columna rotulada "Telefono" trae la fecha de ingreso, y la rotulada
"Fecha Ingreso" trae un estado.

---

## Lo sellado no se recalcula solo

### Enlazar una cuenta de BOLT no mueve ni una hora

`modules/Conductores/plantilla.service.js`

Una jornada ya sellada no se vuelve a calcular sola. **Pasó de verdad:** a una
persona se le enlazó su cuenta el 10/09 y sus casi **cinco horas del día 2** —
sellado el día 8 — no llegaron nunca a su ficha: ni a la bitácora, ni a la
asistencia, ni al promedio, ni a la nómina. **Se descubrió comparando el cálculo
con lo sellado, no porque nadie lo notara.**

**Remedio:** `rehacerDiasDeLaCuenta()` re-sella el rango afectado. En cuentas
fantasma, ese re-sellado *"es la mitad del trabajo"*.

### Al recortar un enlace fantasma hay que rehacer los días que PIERDE

`modules/Conductores/fantasma.service.js`

Si a un enlace del 1 al 10 se le recorta el `hasta` al día 4, los días 5–10 cambian
de dueño **aunque ya no pertenezcan al enlace**.

### La nómina no puede fiarse de la bitácora

`modules/Nominas/LEEME.md`

La bitácora sella y no recalcula; a quien se le enlace la cuenta más tarde no
aparece allí. *"La nómina no puede permitirse eso — dejaría a alguien sin cobrar
137 horas."*

**Cuidado al leer el panel:** la lista de "quien la bitácora no tiene" **no** es la
lista de "a quién le bailan las horas entre pantallas". A los de noche les bailan
siempre, a propósito.

### Un día sin nadie trabajando también se sella

`modules/Operaciones/bitacora.repo.js`

Sin la marca en `bitacora_sello`, se recalculaba para siempre: **junio entero, en
cada carga de la pantalla**.

### Una foto a cero de antes del núcleo se recalculaba en cada carga

`services/visibilidad.js` → `serieMes` (25/10/2026)

La misma trampa, en Visibilidad. `serieMes` recalcula del núcleo todo día del mes
que falte o esté a 0, y `visibilidad_dia` tiene mayo y junio a 0 (de antes de
encender la ingesta, el 01/07/2026). Con «Cómo vamos», abrir julio pide también
junio: **30 consultas a `fv_tramo` en cada carga, para escribir otra vez 30 ceros**.
**Remedio:** antes del primer tramo del núcleo no se recalcula nada (se lee una vez
cada diez minutos), y esos días toman lo del histórico de BOLT (db/217) si lo hay.
Y el histórico va en su tabla, no en `visibilidad_dia`: el recálculo le escribiría
un 0 encima. → [[Visibilidad#Las fotos diarias]]

---

## Concurrencia: el `if` no basta

### "Un mensaje por alerta" lo garantiza un índice único, no la aplicación

`modules/Control/alertas.repo.js` (índice de `db/97`)

Aunque dos revisiones se crucen —dos crons, o el botón "Revisar ahora" pulsado
mientras corre el cron—, la base solo deja entrar la primera, y **solo se manda
WhatsApp por la fila que de verdad se insertó**.

### Dos jornadas de fichaje abiertas

`modules/Fichaje/LEEME.md`

Dos pulsaciones seguidas en un móvil con mala cobertura llegan como dos peticiones,
**y el `if` las deja pasar a las dos**.

**Remedio:** índice único parcial `uq_fichaje_abierto`.

### Dos pestañas, dos dueños para el mismo día

`modules/Conductores/fantasma.repo.js`

El no-solape de cuentas fantasma lo hace un `EXCLUDE` de la base: si se comprobara
antes de insertar, **las horas se contarían dos veces**.

### Dos conductores, un mismo bono de lavado

`services/codigosBallenoil.js` *(se quitó el 24/09/2026 con los códigos de lavado; la lección vale para repartir cualquier cosa de un solo uso)*

Entre leer el código libre y marcarlo como usado pasa medio segundo: **los dos se
llevaban el mismo bono y el segundo se lo encontraba gastado en el surtidor**.

**Remedio:** una sola sentencia con `FOR UPDATE SKIP LOCKED`.

### Un solo envío masivo: 409, no cola

`modules/Planificacion/cobertura.service.js`

Dos a la vez se pisarían el contador y, peor, **duplicarían mensajes**.

### Una respuesta lenta pinta encima de la que se pidió después

`views/visibilidad.ejs` → `cargarRango`, `cargarComoVamos` (revisión del 25/10/2026)

Cada clic del selector de rango (y cada flecha del teclado, y el refresco de cada
5 minutos) lanzaba su `fetch`, y la de «Todo» tarda más que la de «Semana». Si
llegaba después, pintaba encima: el botón decía Semana y el gráfico, las cifras y
el subtítulo eran de toda la historia. Y el `finally` de la primera que acababa
quitaba la media luz con la otra aún en marcha. Con las flechas de mes, igual: el
rótulo decía «Octubre 2026» con los datos de septiembre. **Remedio:** un turno
por cargador (`const yo = ++turno; … if (yo !== turno) return;`): solo pinta, y
solo quita la media luz, la última que se pidió. Toda pantalla que recargue un
gráfico con cada clic lo necesita. → [[Componentes de la casa#Los gráficos: `graficos.js`]]

---

## Express, red y plataforma

### `trust proxy` tiene que ser 2, y nunca `true`

`app.js`

Se puso 1 y se comprobó contra la realidad: una acción hecha desde la oficina (IP
pública `80.103.26.249`) quedó apuntada como `188.114.111.197`, **que es el proxy
de delante**. Con 1 se guardaba esa IP —la misma para todo el mundo—, y eso
*"convertía el libro de cuentas fantasma en un campo inútil y el freno del login en
un contador compartido por la empresa entera"*.

**No es `true`:** eso se fía de la cadena entera, que es lo mismo que no fiarse de
nada, porque el cliente puede escribir por delante lo que quiera. Con un número,
Express cuenta **desde la derecha**, donde solo escriben los proxies.

**Remedio para el futuro:** `/mi-red` expone la cadena `X-Forwarded-For` y el valor
real de `saltosDeConfianza`, para reajustarlo sin adivinar.

### El `express.json` global de 2 MB capaba las subidas en silencio

`app.js`

Si el parser global corre antes, **rechaza la petición por tamaño y el límite mayor
de dentro del router no llega a aplicarse nunca**.

**Remedio:** la lista `SUBEN_ARCHIVOS` se salta el parser global.

### Un `require` construido con plantilla se rompe en silencio

`modules/Vehiculos/taller.service.js`

Era `` require(`../services/taller${formato}`) ``. Esa dependencia **no la ve
nadie**: ni un `grep`, ni `comprobar-modulos.js`, ni quien lea el fichero —
`tallerPdf` y `tallerExcel` parecían código muerto—. Y no da la cara hasta que
alguien pulsa "descargar informe", algo que se usa una vez por semana.

**Remedio:** los dos formatos declarados a mano.

### `/api/:ambito/:id` se come a `/api/archivo/:id`

`modules/Documentos/documentos.controller.js`

Los dos son tres segmentos y **gana el declarado antes**. *"Es de las cosas que se
rompen al reordenar un fichero sin darse cuenta."*

**Remedio:** prefijos obligatorios `de/` y `doc/`.

### La cuota de Google Sheets tumbó el ERP entero

`services/sheets.js`, `modules/Operaciones/LEEME.md`

60 peticiones por minuto, **y el login también lee de Sheets**: un backfill largo
puede dejar sin servicio a toda la aplicación.

**Remedio:** `conReintento` con espera 1,5/3/6 s, `MODO_PRUEBAS=1` que bloquea toda
escritura, y una parada de emergencia que se acepta **por GET a propósito**, para
poder cortarla desde la barra del navegador sin reiniciar nada.

### Borrar filas de una hoja, de abajo arriba

`services/sheets.js`

Si no, el borrado desplaza a las siguientes **y se acaba eliminando la equivocada**.

### La geolocalización del navegador solo funciona sobre HTTPS

`modules/Fichaje/LEEME.md`

Si algún día se sirviera por HTTP plano, **todas las ubicaciones llegarían como
`error` sin que nadie tocara nada**. Y la ubicación nunca bloquea el fichaje
(RD 8/2019): se guarda marcada `denegada`/`error`.

### Una sesión de 30 días sin corte hace que bloquear a alguien no haga nada

`services/sesion.js`, `modules/Usuarios/LEEME.md`

La cookie es HMAC y el servidor no la consulta contra la base: **su firma seguiría
siendo válida durante un mes**.

**Remedio:** la columna `usuario.sesiones_desde` (db/105) — *"una columna en vez de
un almacén de sesiones"*. Solo se comprueban las sesiones largas, el corte se cachea
30 s, y **si la base no contesta no se echa a nadie**: un fallo de red dejaría la
aplicación entera sin acceso.

### Esconder un botón no es una autorización

`modules/Administracion/LEEME.md`, `services/permisos.js`

El permiso de apuntar un descuento de nómina se comprueba **al apuntar**, no solo
al pintar la pantalla: quien conozca la URL la llama igual. Y **si la consulta de
permisos falla, la respuesta es NO**.

Relacionado: las acciones de cuenta fantasma cuelgan de un **prefijo limpio** a
propósito. Si colgaran de `/plantilla/api/conductor/…` caerían bajo `/plantilla` por
prefijo, y **cualquiera que abra la plantilla podría mover horas y dinero de una
persona a otra**.

### Meta #132001 no significa "la plantilla no existe"

`services/whatsapp.js`

La plantilla sí existe y está aprobada, **pero no en el idioma que se le pide**: al
crearla se elige "Español" (`es`) o "Español (España)" (`es_ES`) y no son
intercambiables.

**Remedio:** se tantean `es, es_ES, es_MX, es_AR` y se memoriza el que funcionó,
pero **solo se reintenta si el error es de idioma**.

---

## [[Base de datos]] y [[Migraciones]]

### El orden de las migraciones es por NÚMERO, no por nombre

`services/migraciones.js`

Con `.sort()` a secas se ordena como texto, y **el texto dice que "100" va antes que
"99"**. Al llegar a la 100, el corredor habría empezado a aplicar las nuevas antes
que las viejas y una migración dependiente habría reventado en producción sin motivo
aparente.

### La huella de la migración no puede depender del sistema operativo

`services/migraciones.js`

Con `core.autocrlf=true`, el mismo fichero tiene CRLF en Windows y LF en Render:
hashear el texto crudo **marcaba todas las migraciones como modificadas**.

**Remedio:** se normalizan saltos de línea y espacio final antes de calcular el
SHA-256.

### `CREATE OR REPLACE VIEW` solo deja añadir columnas AL FINAL

`scripts/comprobar-sql.js`

Cambiar el orden, quitar una o renombrarla lo rechaza PostgreSQL con *"cannot change
name of view column"*. **Eso no se ve leyendo el fichero nuevo:** hay que acordarse
de cómo era la vista dos migraciones atrás, y nadie se acuerda.

**Remedio:** `DROP VIEW IF EXISTS` delante, y la vista se rehace entera.

### El DELETE de vigencias borraba tramos futuros ya planificados

`services/repo/vigencia.js`

A quien tenía 13 días en septiembre y 3 en noviembre, **dar de alta el de septiembre
le borraba el de noviembre**. Y antes solo se recortaban las vigencias abiertas, así
que a quien volvía antes de tiempo **sus vacaciones seguían cubriendo esos días**.

### Cerrar un tramo que empieza DESPUÉS revienta contra la base

`modules/Conductores/conductores.repo.js` · `darDeBaja`

Un tramo que arranca el 21 **no se puede "cerrar el 14"**: `ck_asig_rango` exige
`hasta >= desde` y lo rechaza. Y tiene razón — eso no es un tramo que termine
antes, es un tramo **que nunca existió**.

Pasó con Cristian Jiménez: alta el 14, planificado para el 21, y al darle de baja
el mismo 14 la pantalla enseñaba el error crudo de la restricción sin decir qué
estorbaba. Lo mismo valía para su turno (`ck_cturno_rango`).

**Remedio:** lo que empieza después de la baja **se borra**, y lo que ya estaba en
marcha se recorta a ese día. La rama de "alta futura cancelada" ya lo hacía bien;
ahora las dos usan la misma función y hay **una sola definición de dar de baja**.

### Un tramo "Activo" abierto impedía CUALQUIER ausencia

`modules/Conductores/conductores.repo.js` · `anadirAusencia`

Estar trabajando es el estado por defecto y **la mayoría de las fichas no tienen
ninguna fila que lo diga**. Pero al volver de una baja, `cambiarSituacion` deja
escrito un tramo `activo` **abierto**, y desde ese momento la comprobación de
solape lo veía y contestaba:

> *mientras siga así no cabe ningún tramo después*

Eran **once personas** —Soufyane El Hadri la primera— y **la lista crecía sola**:
una más cada vez que alguien se reincorpora. La ticketera no podía aplicarles una
baja médica ni unas vacaciones.

**Remedio:** un tramo que **no es ausencia** es el FONDO, no un obstáculo. Se
parte: se cierra la víspera y se vuelve a abrir al día siguiente de la vuelta, todo
en una transacción. Lo que **no** se parte es otra ausencia — dos bajas solapadas
sí son un error, y ahí el aviso sigue saltando.

### Escribir en una columna GENERADA es un error de PostgreSQL

`scripts/comprobar-sql.js`

Y **se descubre cuando alguien intenta guardar**. Por eso el comprobador contrasta
los campos editables de la ficha contra las `GENERATED ALWAYS AS` del `.sql`.

### El pool de 10 conexiones no es un detalle menor

`services/db.js`

Render Postgres no trae PgBouncer, y agotar conexiones es *"la causa número uno de
caídas de base de datos en aplicaciones pequeñas"*.

### Un CTE mal colocado: 15 segundos contra medio

`modules/Control/alertas.repo.js`

Metido en el `ON` del cruce, PostgreSQL resuelve el corte **una vez por cada pareja**
de tramo y trayecto.

**Remedio:** `MATERIALIZED` en su propia CTE.

### Derivar un día del convenio tardaba CUATRO MINUTOS, y corre cada noche

`modules/RRHH/LEEME.md`

`enArea` se preguntaba **una vez por tramo de espera** (~1.700 al día) contra una
base en Frankfurt, y `guardarAsientos` insertaba de uno en uno.

**Remedio:** `enAreaVarios` (37× más rápido) y `unnest` con el mismo `ON CONFLICT`.
**Resultado: de 4 minutos a 17 segundos.**

### La lista de valores va pegada a la lista de columnas a propósito

`modules/Nominas/nominas.repo.js`

Si se añade una columna arriba y no abajo, el INSERT **falla en voz alta** en vez de
guardar los números corridos una posición.

### Dos pools sobre una sola base

`modules/Control/LEEME.md`

`FLOTA_VIVA_DB_URL` nació apuntando a otra base; hoy seis repositorios leen `fv_*`
por el pool principal contra la misma. *"Conviene colapsarlos antes de que alguien
dé por hecho que son bases distintas."* Consecuencia viva: el cockpit **no hace
JOIN en SQL** entre cuadrante y flota viva, los cruza en JS por matrícula
normalizada.

---

## Corte de motor: lo único irreversible del ERP

### NUNCA cortar con el contacto puesto

`services/fichaje.js`, `docs/API_MAPON.md`

Comprobado en el Corolla el **16/09/2026**: si el relé entra con el coche encendido,
**arranca, anda… y ya no se deja apagar**, porque el corte está metido en la línea
que el coche necesita para completar el apagado. El conductor se queda con un coche
encendido que no responde al botón: es peor que no bloquearlo.

Fallaba por **dos motivos a la vez**: `porOrden` se saltaba la comprobación **y** la
ignición se leía siempre como `false` (ver la trampa de `{gmt,value}`).

**Regla:** el contacto puesto para a todo el mundo, también a quien lo pide.

### Dos órdenes del mismo coche a la vez: la segunda decide con el relé a medio cambiar

`services/fichaje.js` (`enFilaDelCoche`, `peligroTrasBloquear`)

Bloquear tarda unos 14 s: los km, la orden y esperar a que el coche la confirme.
El **11/10/2026** Javier escribió la matrícula del 1067MJY nueve segundos después de
que Hamid pulsara «Terminar turno». Su «soltar» leyó el relé **antes** de que entrara
el corte, lo vio libre y no mandó nada. El corte llegó tres segundos después, con
Javier en turno, y por la tarde el coche no se dejaba apagar.

Comprobar el relé y actuar no son atómicos si otra orden del mismo coche está en
vuelo. **Remedio:** las órdenes de un coche van en fila, y con el corte confirmado
se mira otra vez (contacto, marcha y si alguien ha abierto turno en el coche). Si
pasa algo, se suelta en el acto.

### Negarse a SOLTAR el motor crea un bucle sin salida

`services/fichaje.js`

El **16/09/2026** el 5646MDM se quedó parado con el corte puesto y, como Mapon lo
daba por "Conduciendo" a 0 km/h, **no había forma de soltarlo**: hubo que mandar la
orden a mano saltándose la comprobación.

**Regla:** *"Soltar no deja tirado a nadie nunca; negarse a soltar, sí."* Solo
**bloquear** pasa por la comprobación de marcha.

### El interruptor de seguridad apaga el BLOQUEO, no el desbloqueo

`services/fichaje.js`

Apagar la función entera **dejaría encerrados para siempre a los coches ya
cortados**, y el interruptor de seguridad sería justo lo que impide arreglarlo.

### "Velocidad 0" no prueba que nadie use el coche

`services/fichaje.js`, `services/mapon.js`

Un taxi recogiendo a alguien va a 0 km/h. Se exige tiempo parado **+** sin contacto
**+** señal fresca, y `null` ("no lo sé") significa **no actuar**.

### Un coche bloqueado que se mueve es un corte que no corta

`services/fichaje.js`

Es un fallo de instalación, y **aquí solo se nombra**: en silencio parecería que la
flota está cerrada.

---

## Los comprobadores también mintieron

### Cuatro de siete no miraban en `modules/`

`scripts/comprobar-ingesta.js`, `inventario-muerto.js`, `comprobar-modulos.js`,
`comprobar-vistas.js`

La Fase 2 mueve código a una carpeta que ninguno conocía, así que **cada módulo
mudado salía del alcance de las reglas sin que nadie lo decidiera**. Y una
herramienta que deja de mirar **no avisa de que ha dejado de mirar**: sigue diciendo
"todo bien" con menos ficheros dentro.

Al arreglarlo: dos ficheros llamando a BOLT/Mapon sin permiso, tres ficheros vivos
dados por huérfanos, y una cuenta que había bajado **de 259 llamadas comprobadas a
117**.

### «El mismo Excel» hecho dos veces no es el mismo fichero

`scripts/comprobar-combustible-excel.js` (26/10/2026)

La importación reconoce un Excel ya subido por la huella de sus **bytes**
(`importacionConHuella`). La prueba «El mismo Excel otra vez» lo fabricaba dos
veces con exceljs, que escribe la hora con segundos en `docProps/core.xml` y en cada
parte del zip: si las dos caían en segundos distintos, la huella era otra y salía
«no se importó antes». Fallaba 1 de cada 12, y no era el código. **Remedio:** subir
los mismos bytes dos veces, que es lo que pasa de verdad. Fijar `wb.created` no basta:
el zip guarda su propia hora.

### Una coma dentro de un comentario se comía el nombre siguiente

`scripts/comprobar-modulos.js`

Partía la lista de exportaciones por comas **antes** de quitar los comentarios. Por
eso `visibilidad` parecía no exportar `ventanaTurnos`, que exporta desde siempre.

### `\b` delante del alias: entre un punto y una letra también hay frontera

`scripts/comprobar-modulos.js`

`f.alta.split(…)` casaba con el alias `alta` y acusaba a `repo/alta` de no exportar
`split`.

### Una URL escrita dentro de un comentario de una vista

`scripts/comprobar-rutas.js`

Una vista explica en un `//` de qué permiso depende un botón, y el comprobador la
leía como una petición. Igual que `/informe.xlsx` (se cortaba en el punto), la barra
final de `'/api/ficha/' + id` (que significa "aquí viene un parámetro") y
`permisos.includes('/alertas/config')` (que es una clave, no una URL).

**Y al arreglarlo apareció un segundo fallo:** la ruta `/` era principio de todo y
daba por buena cualquier URL, incluido un `/api/anularrr/` mal escrito a propósito.

### Los identificadores se escriben `[a-z_][a-z0-9_]*`, nunca `[a-z_]+`

`scripts/comprobar-sql.js`

El segundo se para en el primer dígito: `externo_sufijo9` se leía como
`externo_sufijo`. **El fallo no se ve**: la columna simplemente no existe para el
comprobador, y entonces una referencia correcta sale marcada como error y una
escritura prohibida pasa sin avisar.

### Regla general

Después de arreglar un comprobador, se **sabotea a propósito** para verificar que
caza lo que dice cazar. Y si un comprobador te acusa de algo que sabes que está
bien: **lee su cabecera antes de tocar el código**.

---

## Lo que compila, arranca y no lanza

### Un aviso debajo de la pantalla de carga

`public/assets/js/api.js` · 11/12/2026

Camilo, con /firmas#181: *«Cuando Diana le da en "Aprobar" se queda cargando el ERP y
no pasa nada»*. El servidor contestaba **al momento** con un error, pero `Api.pedir`
enseñaba el aviso con la **pantalla de carga** todavía puesta. La carga está por encima
(`#cargando-overlay`, `z-[200]`; los diálogos, `z-[120]`), y solo se quitaba en el
`finally`, después de cerrar un aviso que nadie veía. Pasaba en **todo** botón con
`bloquea` y `aviso` que recibiera un error, y en dos descargas que abrían la carga a mano
(«Vacaciones por meses» de la Bitácora y el reporte de Control).

**La regla:** quien abre `telecabCarga` la quita **antes** de enseñar un `Dialogo`, una
sola vez (`destapar` en `api.js`, `soltar` en las descargas). Subir los diálogos por
encima de la carga no vale: el calendario de los formularios (`z-[120]`) se quedaría
debajo de ellos. Lo prueba `test/api-carga.test.js`, que carga `api.js` tal cual.

### Un posicional donde la función desestructura

`modules/Planificacion/LEEME.md`

El controlador pasaba `req.query.dia` como posicional a una función que
desestructura `{ dia }`: **el tablero ignoraba la fecha y pintaba siempre la semana
de hoy**. Compila, no lanza, y la pantalla se ve perfecta.

**Lo cazó una comprobación en vivo** que pide dos semanas distintas y exige que las
respuestas difieran — que es el tipo de prueba que hay que escribir cuando no hay
tipos.

### Un parche anclado en una forma que se repite

`docs/ARQUITECTURA.md`

Al reescribir `services/ingesta.js` se buscó por un `async ejecutar() {` suelto y se
cogió el bloque equivocado: **se comió la tarea `alertas_mapon` entera** y el cuerpo
de `zonas_mapon`. Compilaba y arrancaba.

**Regla:** *un parche se ancla en el nombre de lo que cambia, no en una forma que se
repite.*

### `'SI'` en vez de booleano: 214 conductores sin una sola libranza

`modules/Conductores/LEEME.md`

`repo/agenda` escribía `'SI'` en ACTIVO y en los siete días de libranza; el motor
las lee con `esCheck`, que solo acepta `true`/`'TRUE'`/`'VERDADERO'`. En la hoja
eran **casillas** y Google devolvía booleanos; al reconstruirlas desde la base se
escribió texto.

**Resultado: los 214 conductores salían con `activo: false` y sin una sola
libranza, en silencio, sin que nada fallara.** Lo consumían tres servicios. Llevaba
roto desde que la agenda pasó a PostgreSQL y apareció por casualidad, al ir a borrar
`/libranzas`. Tras el arreglo: **de 0 a 171 conductores con libranza**.

### El Hito 2 llevaba meses escrito y no lo llamaba nadie

`modules/RRHH/convenio.motor.js`

`jornada.repo` no aparecía en un solo `require` del proyecto: **cero contratos, cero
objetivos, cero asientos**. Las cuatro pantallas de `/convenio` salían vacías y
parecían rotas.

### Un repositorio que se muda arrastra a sus hermanos

`docs/ARQUITECTURA.md`

`candidaturas.repo` requería por ruta relativa a otros siete repos. Eso **no lo dice
el comprobador de capas**: lo dice `node -e "require(…)"`, que es el primer comando
después de un `git mv`.

### Una fila mala tumbaba TODA la pasada, pasada tras pasada

`modules/Ticketera/ticketera.service.js`

Una respuesta con la prioridad larga —"Incidencia grave (requiere…)"— no cabía en su
columna, la excepción subía, **y con ella se quedaban fuera todas las respuestas
posteriores. No una: todas.**

### El bot de fichaje robaba mensajes al bot de puertas

`services/fichajeBot.js`

Devolvía `true` a todo: **apuntar a alguien a las pruebas del fichaje le quitaba las
puertas sin que nadie lo hubiera decidido**.

### Un objeto normal como lista de lo que vale deja pasar `constructor`

`services/visibilidadTendencia.js` → `validarRango` (revisión del 25/10/2026)

`if (!VENTANA_MEDIA[agrupar]) throw 400` parecía cerrar el parámetro, pero en un
objeto normal `constructor`, `__proto__`, `toString` o `hasOwnProperty` también
«existen» (son de `Object.prototype`). `?agrupar=constructor` pasaba, la ventana
era una función, la fecha salía `'NaN-NaN-NaN'` y PostgreSQL devolvía un 500 en vez
del 400 con motivo. **Remedio:** lo que viene de la URL se compara contra una
lista (`['dia', 'semana', 'mes'].includes(x)`) o con
`Object.prototype.hasOwnProperty.call`.

### Con el techo del eje fijado, el `grace` de Chart.js dobla el paso

`public/assets/js/graficos.js` → `ejeEscalado` (revisión del 25/10/2026)

El eje fijaba el techo (35.000) y el paso (5.000), pero heredaba de `ejeY` un
`grace: '6%'`, que Chart.js suma **después**: veía 36.050, siete tramos ya no le
cabían, doblaba el paso a 10.000 y añadía el techo como raya suelta (0 · 10.000 ·
20.000 · 30.000 · 35.000). Se veía en los tres gráficos con escala, en claro y en
oscuro. No era el alto del gráfico, como parecía. **Remedio:** con el techo
fijado, `grace: 0`; el margen de arriba ya lo pone `escala()`.

---

## Números de negocio que engañan

### Una ausencia sin fecha de vuelta no termina NUNCA

`modules/Conductores/conductores.repo.js`

Se guardaba `hasta` en NULL y cobertura, planificador y bitácora lo leen como "está
fuera indefinidamente". **Pasó: unas vacaciones del 13/09 sin cerrar dejaron a esa
persona de vacaciones hasta fin de año.**

**Y la línea anterior tiraba la fecha escrita:** un parte de un solo día no tenía
forma de entrar. **La regla que queda:** `fin_previsible` decide si la fecha es
**obligatoria**, nunca si está **permitida**.

### La J vale el día entero, PERO topada

`modules/Nominas/nominas.service.js`

De las 182 J aprobadas de agosto de 2026, **114 traen un "8" puesto a ojo** y 13
traen las mismas horas que la persona ya había rodado ese día — sumarlas sería
contar dos veces el mismo rato. Por eso se ignora la columna de horas. *Sin el tope,
quien rodó 3 h un día justificado sumaría 11 h y cobraría extras por horas que no
hizo.*

Y las J **sí cuentan para el exceso**: 205,6 h rodadas + 2 días justificados = 221,6
contra un objetivo de 176 → **45,6 h de exceso, no 29,6**.

### La hora extra se paga por conducir, no por estar conectado

`modules/Nominas/LEEME.md`

El caso que lo destapó: **211,4 h en el mes y 35,4 de exceso, con un 52,7 % de
utilización — de sus 211 horas, 100 fueron espera.**

**Remedio:** utilización mínima del 65 %; se quitan horas **de espera, nunca de
viaje**. Verificado sobre agosto de 2026: 86 personas, **1.138,9 h retiradas**,
nadie pierde viaje y todos quedan exactamente en el mínimo. La columna
"% Utilización" sigue enseñando la **real**, porque esconderla dejaría la cifra
retirada sin explicación.

### La hora extra son 7 €, no 9

`modules/Nominas/LEEME.md`

El AppScript traía 9, pero sus fórmulas leían la celda de configuración, y la celda
real de mayo y junio tenía 7. Reproduciendo junio con 7 **cuadran las 164 nóminas al
céntimo**.

### Los dos MBO no se suman: se cobra el mayor

`modules/Nominas/LEEME.md`

Por eso "Compensación" va a cero en filas donde "MBO horas extra" tiene número: ese
mes ganó el FAS. Y el plus nocturno de la ETT es **€ por hora**, no un porcentaje:
no se parece en nada al de la nómina de casa y mezclarlos sería facturar mal.

### `f_objetivo_min` exigía a los de 32 h lo mismo que a los de 40

`modules/RRHH/LEEME.md`

Prorrateaba las 1.776 h del convenio **solo por días de alta**: un 25 % de más todos
los meses. Con `contrato` vacío no se notaba; apareció al generar objetivos de
verdad.

### La espera no cuenta como trabajo, y no es un fallo del código

`modules/RRHH/LEEME.md`

Art. 18.7: esperar conectado solo es trabajo efectivo **dentro del área**, y el área
se prueba con las zonas de Mapon — que hoy tienen **17 cruces de zona en dos semanas
sobre 2 zonas** para ~100 coches. Resultado: **138.481 minutos de espera caen a
`TE_NO` y cero a `TE_A1`**, o sea **2.308 horas en trece días**.

El cálculo es correcto; **falta configurar las zonas en Mapon**. La diferencia es
exactamente la columna `espera_fuera_area`.

### Apuntar un movimiento al revés descuadra la caja por el doble

`modules/Administracion/vistas/recaudacion.ejs`

`ingreso` entra en caja y baja la deuda; `cambio` sale de caja y la **sube**.
**Contar 600 € y apuntarlos al revés descuadra la caja por 1.200.**

### "Salió" con 0,0 h y 20,7 km — que no salió

`services/flotaViva/rutas.js`

El de noche que terminó a las 03:51 y dejó el coche rodando hasta las 07:50
**aparecía como "Salió" en el turno de día**. Un tramo desconectado sí suele llevar
conductor, *"por eso 'salió' no puede mirar km: mira minutos"*.

### El umbral de descanso en 45 minutos ocultaba el caso que importa

`services/flotaViva/franjas.js`

**Veinte minutos en descanso con dieciocho kilómetros hechos no llegaba a la lista
nunca.**

**Regla:** el tiempo y los kilómetros son **dos auditorías, no una**.

### La franja de noche cruza medianoche y se estiraba a las 23:59

`services/flotaViva/franjas.js`

Un coche que solo se conecta a las 22:00 contaba, pero **uno que empieza a la una de
la mañana no contaba nunca: su ausencia no se reclamaba jamás**.

### La alerta de rechazos llegaba con 60 minutos de retraso

`services/ingesta.js`

**Para cuando sonaba el aviso, el conductor ya había hecho el turno entero.**

**Remedio:** tarea nueva de 2 h cada 10 min (~2.000 órdenes en vez de ~50.000),
misma tabla e idempotente.

### `anulado_at IS NULL` mezclaba pendientes, aprobadas y rechazadas

`services/repo/llamadas.js`

Una J pendiente se contaba igual que una aprobada, **y una rechazada desaparecía sin
dejar rastro: el conductor se quedaba sin sus horas y nadie se enteraba**. Además la
alerta de rechazada no se apagaba nunca y el conductor arrastraba el aviso para
siempre.

### Una J machacaba en silencio la libranza manual de RRHH

`services/repo/justificantes.js`

Al anularla se borraba la fila entera **y la L manual desaparecía sin aviso**.

### Un "simulado" no es un aviso

`modules/Operaciones/velocidad.repo.js`

*"Los tuve juntos y estaba mal. Decirle 'te hemos avisado cinco veces' cuando no ha
recibido ni uno es la peor manera posible de empezar esa conversación."*

### Media hora de silencio en los logs y la atribución deja de ser un dato

`modules/Operaciones/sanciones.service.js`

Entre que uno deja el coche y el otro se conecta hay un hueco: con 45 minutos de
antigüedad, **el exceso puede ser del que acaba de recibirlo**. Si no se sabe con
confianza quién conducía, **no se avisa**.

### Empate de logs en el mismo segundo: gana el que NO acusa

`modules/Operaciones/auditoria.service.js`

Sin esa regla, el ganador lo decidía el orden de la respuesta de BOLT **y el
resultado no era ni reproducible**.

### Renombrar un motivo del Call Center deja huérfano lo que apuntaba a él

`modules/Control/callcenter.service.js`

*"Estos textos no son solo etiquetas. AÑADIR es libre; renombrar pide migración."*

Y antes de `db/131`, el Call Center **copiaba** las llamadas de Control y las
copiaba mal: todas entraban como "Asistencia → Conexión → No se ha conectado a su
puesto". *"Copiar da dos versiones de un hecho y la copia envejece; leer no puede
desincronizarse."*

### Reordenar la tabla de clasificación manda el ticket a otra bandeja

`modules/Ticketera/clasificar.js`

**El orden ES la regla:** gana la primera que encaja. "Baja por permiso retribuido"
contiene «baja» y «permiso», y cae en BAJA_AUSENCIA porque esa regla va antes.

### El vacío del formulario pisaba al nombre configurado de la ETT

`modules/Seleccion/ett.service.js`

El formulario manda el nombre **vacío** cuando no se escribe nada, y el último
recurso no puede ser el literal "ETT": **llenó la base de 99 periodos que decían
"ETT" a secas** y no se sabía con quién estaban contratados.

### Un hueco vacío no es un cero

`modules/RRHH/LEEME.md`

*"`null` deja la celda en blanco y un cero dice 'se calculó y salió cero'. En una
nómina esa diferencia se discute."* Y los minutos van en minutos, no en horas
decimales.

### Lo que no se hace es adivinar

`modules/Nominas/nominas.repo.js`

**63 de 239 nombres no se pueden separar** en nombre y apellidos: `PICO CABEZAS JOSE`
—¿dos apellidos y un nombre, o uno y dos?—, y `RAZVAN OCTAVIAN TIRNOVAN` va al revés.
*"Partirlo a ojo cambiaría el nombre legal de alguien en un papel que va a la
gestoría."*

### Una descarga del navegador no sabe enseñar un error

`modules/Seleccion/LEEME.md`

Si el servidor se niega, **el fichero simplemente no aparece**. Por eso se pregunta
antes por `/api/comprobar`.

### Un coche fuera de `fv_matricula` se ingiere pero no se ve

`services/flotaViva/motor.js`

**En agosto de 2026 se perdieron así 513 horas del 3035LTX.**

**Remedio:** la verdad es la tabla `vehiculo` del dominio; `fv_matricula` pasa a ser
solo un ajuste, y las que faltan se apuntan solas.

### Un estado desconocido de BOLT no se calla

`services/flotaViva/motor.js`

*"Es la única forma de enterarse de que BOLT ha cambiado su vocabulario, que es la
avería silenciosa de este tipo de módulos."*

### `/documentos/api/vencen` lista lo de TODO EL MUNDO

`modules/Documentos/LEEME.md`

El control de acceso mapea por **prefijo más largo**, y todo cae bajo `/documentos`.

### `cat_jornada.dias_ct` lo tiene TODO EL MUNDO, fijos incluidos

`modules/Planificacion/planificador.repo.js`

Está en el catálogo de jornadas —40 h son 6 días, menos son 4—, así que **no sirve
para saber quién es correturnos**. Quien lo dice es el **rol de su plaza**
(`cat_slot.rol`). Usándolo como filtro, los fijos pasaban: *Igor Borges, fijo de
noche que libra X y J, salía en el banquillo como «3 de 6 días».* A un fijo no se
le ponen días: libra el descanso de su coche y trabaja el resto.

### La cobertura mide UNA semana: no sirve para contar días de cuadrante

`modules/Planificacion/planificador.repo.js`

`f_cobertura` contesta a **«¿quién sale mañana?»**. Por eso apunta como hueco todo
día anterior a que el titular entrara en el coche, y todo día de quien está de baja.
Dos tarjetas la usaban para decir si un cuadrante está completo, y las dos mentían:

- **«CT sin días» avisaba de 12 y once tenían sus cuatro días puestos.** A
  Francisco, que entró en sus dos coches el viernes 18 con L M X J escritos, le
  salían **cero**: sus cuatro días ya habían pasado cuando llegó. La columna
  «Reparto» de esa misma tarjeta ya enseñaba las letras buenas.
- **«CT que faltan» decía 28 y eran 15.** De los huecos de coches con fijo, **117
  eran de días ya pasados**; 24 tenían dueño escrito. Se contrataba por un número
  que medía el pasado de la semana que tuvieras abierta.

**El remedio:** para saber si un cuadrante está completo hay que mirar el
cuadrante —los días escritos, que no cambian según la semana que estés viendo—.
Para saber quién no va a salir esta semana, la cobertura. → [[Planificacion]]

### El turno de un fijo no sale de «dónde tiene más días»

`modules/Planificacion/planificador.repo.js`

Un correturnos sí se puede clasificar así; un fijo no tiene días puestos en ninguna
parte, porque los suyos son todos menos el descanso del coche. Un fijo de día que
además llevara un correturnos de noche pesaba **0 contra 2** y se contaba como fijo
de noche: la plantilla de día perdía una persona y la de noche se inventaba otra.
El turno de un fijo lo dice **su plaza de fijo**.

### Dos NULL no chocan en un índice único, y por ahí se cuela el aviso infinito

`db/145-aviso-coche-suelto.sql`

`uq_alerta_control_persona` va por `(tipo, driver_uuid, franja_dia, franja)`, y
eso dedupea de maravilla… mientras haya conductor. En un coche que rueda **sin
nadie fichado**, `driver_uuid` es `NULL`, y en PostgreSQL dos `NULL` son
distintos para un índice único: el INSERT entra SIEMPRE, y con él sale un
WhatsApp cada treinta segundos, para siempre. Justo el caso que más preocupa.

**Remedio:** la clave de ese aviso es el COCHE. Índice propio por
`(tipo, matricula, franja_dia, franja)`.

### Cuando una fila puede chocar con DOS índices, el `ON CONFLICT` va sin diana

`modules/Control/alertas.repo.js` · `revisarSueltos`

La fila de un coche suelto cae bajo el índice de coche siempre, y además bajo el
de persona cuando hay conductor desconectado (mismo tipo, mismo conductor, misma
franja). Nombrar uno de los dos deja el otro sin atrapar y sale un `23505` crudo
— el mismo fallo que obligó a escribir db/141.

`ON CONFLICT DO NOTHING` **sin diana** calla ante cualquiera de los dos. Es la
excepción a la regla de abajo: el predicado se repite cuando apuntas a un índice
concreto; cuando pueden ser varios, no apuntes a ninguno.

### `ON CONFLICT` sobre un índice PARCIAL tiene que repetir su predicado

`modules/Control/alertas.repo.js`

Sin el `WHERE` del índice, Postgres no sabe a qué índice te refieres y contesta
**42P10** («no unique or exclusion constraint matching the ON CONFLICT
specification»). Y peor: si en la tabla hay OTRO índice único que sí encaja con
esas columnas, el `ON CONFLICT` apunta a ese y la violación del que te importaba
sale como excepción sin atrapar. *Una salida de zona repetida tiraba la revisión
entera de alertas.*

### Un coche puede salirse de la zona dos veces, y son dos avisos

`db/141-una-alerta-por-salida-de-zona.sql`

«Un aviso por conductor, tipo y franja» es la regla buena para las alertas de
persona y la equivocada para las de zona: dos salidas en la misma franja con el
mismo conductor dentro son **dos sitios, dos horas y dos llamadas**. La clave de
una alerta de zona es el **id de la alerta de Mapon**, no la persona.

### Ir a por el pasajero y llevarlo son la MISMA situación

`services/zonasMapon.js`

En flota viva, `has_order`, `riding` y `on_order` caen todos en `viaje`. Las dos
cosas son su trabajo, así que las dos tienen que callar la alerta de salir del
área. **Tratar «va de camino» como «está libre» haría sonar la alerta cada vez
que alguien lleva un cliente a Alcalá**, que es como se mata una alerta: no
apagándola, sino haciendo que no signifique nada.

### La cobertura de un coche hay que mirarla POR TURNO

`modules/Control/cochesLibres.repo.js`

Un coche con fijo de día siempre sale «planificado» si preguntas por el coche
entero. El 5646MDM tiene fijo de día y su correturnos de noche está de baja: sus
noches de miércoles y jueves no las cubría nadie y **no aparecían en ninguna
pantalla**. Ahí es cuando se lo llevó alguien de fuera.

### Un coche que nadie ficha no deja un solo apunte de BOLT

`modules/Control/cochesLibres.repo.js`

Por eso los km de esa pantalla salen de `fv_ruta` (Mapon) y no de BOLT:
preguntarle a BOLT por un coche que nadie ha fichado devuelve silencio, y el
silencio se lee como «no se movió».

### Un valor que redondea a CERO borra la marca que tenía debajo

`modules/Operaciones/bitacora.repo.js`

La bitácora aplica las marcas por prioridad: primero la `L`, luego las horas
—«si trabajó su libranza, manda la hora»—, luego la `J`, y al final la ausencia.
La regla es buena y el fallo estaba en el borde: **cero horas no es trabajar**,
es justo lo que la `L` está explicando, y pisándola el día volvía a salir en rojo.

Lo peor era que **no se podía arreglar**: el botón «Era libranza» guardaba bien,
la lectura lo leía bien, y el renglón siguiente lo borraba. *Cargaba y no
cambiaba nada.*

Y basta con muy poco para llegar a cero: la celda redondea a un decimal, así que
**cualquier cosa por debajo de 18 segundos da 0,0**. A Abraham Díaz le bastaron
**40 segundos** conectados en BOLT. Medido el 18/09/2026: 16 días en 15 personas,
seis de ellos puestos a mano. → [[Bitacora]]

**La regla que queda:** en una cadena de prioridades, el valor «vacío» de cada
paso (un 0, una lista sin elementos, una cadena en blanco) **no puede ganarle a
lo que ya había**. Solo pisa lo que aporta algo.

### Un diálogo sin tope de alto se sale por abajo, con los botones

`public/assets/js/dialogo.js`

La caja crecía con su contenido y no tenía ni `max-h` ni barra. Con el historial
de llamadas de una persona —diecisiete entradas— el botón de «Entendido»
quedaba fuera de la pantalla: **había que alejar el navegador al 75 % para poder
cerrarlo**. Un aviso que obliga a cambiar el zoom no es un aviso.

**El remedio:** caja al 90 % del alto y en columna, el CONTENIDO con la barra, los
botones `shrink-0` abajo. Y `min-h-0` en el contenido: sin él, un hijo de un flex
no se deja encoger por debajo de su contenido y la barra no aparece nunca.

### `<input type="date">` se pinta con los colores del sistema operativo

Toda vista

Hay un calendario de la casa —`input.js-fecha`, en `layout-gestion`— que trabaja
en dd/mm/aaaa, se teclea o se elige, y va con la identidad. El nativo saca el
calendario de Windows en medio de una pantalla oscura y parece de otra
aplicación. Lo mismo con `prompt`, `alert`, `confirm` y `<select>`.

**La regla:** si el navegador trae una versión de algo, la casa tiene la suya.
→ [[Componentes de la casa]]

### «Frente al periodo anterior» con un día de más en un lado

`services/visibilidadTendencia.js` → `resumenRango` (revisión del 25/10/2026)

«15 días» son 15 días cerrados **y hoy**, que no entra en la media; el periodo
anterior se medía con los 16 del rango (y por semanas, con el lunes adelantado,
con más). Aquí el fin de semana va 100-150 h por encima del lunes, así que el día
de más movía la cifra sin que cambiara nada: con semanas idénticas daba −1,8 % en
«Semana» y +1,8 % en «15 días». **Remedio:** el anterior tiene la longitud de los
días cerrados del actual. Lo prueba el comprobador con semanas idénticas.

### El mismo «frente a agosto» con tres cifras distintas

`services/visibilidadTendencia.js` → `compararMes` (revisión del 25/10/2026)

«A la misma altura» cortaba el mes anterior en el día 30 aunque el elegido ya
hubiera cerrado: septiembre salía −6,0 % frente a agosto (a día 30), −9,5 % en
la tarjeta de su cierre y −6,4 % en «Cómo hemos crecido». **Remedio:** un mes
cerrado se compara entero (total contra total; por día, la media de los días con
datos de cada uno, como el crecimiento); «a la misma altura» queda para el mes en
curso. Y un mes sin un dato (diciembre de 2025) no «cerró con 0 h y −30.000 h
sobre el ideal»: es un mes sin datos.

### Un cero que es un «no hay dato»: 0,00 € por hora

`views/visibilidad.ejs` → `pintarKpis` (revisión del 25/10/2026)

Con el histórico de BOLT (db/217), de enero a junio hay horas, pero `bolt_order`
empieza el 01/07/2026: las cifras de arriba decían «0,00 €» por hora, «0 v/h» y
«0 viajes terminados», como si se hubiera trabajado gratis. **Remedio:** con horas
y sin un pedido, «—» y «sin pedidos de BOLT ese mes». Un hueco no es un cero
(es la misma regla del contrato de los días).

### `f_cobertura(…, TRUE)` no trae a los ausentes: solo dentro de un evento

El tercer parámetro de `f_cobertura`, `p_incluir_ausentes`, parece decir «dame también
a los que faltan». Pero en la definición vigente (db/203) solo vuelve a meter a los
ausentes en los días que caen dentro de un **evento operativo** vivo. Fuera de un
evento, las llamadas con `TRUE` y con `FALSE` devuelven lo mismo. Y las libranzas
(`vehiculo_descanso`, `libranza_excepcional`) se quitan en las dos.

Pasó en [[Quien tenia el coche]] (revisión del 02/12/2026): se quería enseñar «estaba
planificado, pero no trabajaba ese día» con la diferencia entre las dos llamadas. La
fija de día que estaba de vacaciones no salía nunca, y el cuadrante decía «nadie tenía
este coche planificado».

**Remedio:** los titulares salen de las plazas del coche (`asignacion` + `plaza` +
`cat_slot`, con los CT según `asignacion_dia`). Ausente es quien no sale en
`f_cobertura(…, FALSE)`, con su motivo de `conductor_estado_hist`.


## MapLibre: tres formas de que el mapa no salga

### Escribir `className` entero le borra al marcador su clase de MapLibre

`modules/Mapa/vistas/mapa.ejs`

MapLibre le añade al elemento del marcador su propia clase `maplibregl-marker`,
que es la que lleva el `position: absolute`. Repintar el estado con
`el.className = 'm-coche m-' + tono` **la borra**: el marcador se queda en
`static`, el `transform` que lo coloca deja de tener efecto, y los ciento y pico
puntos se apilan en una columna vertical.

Lo desconcertante es que **las coordenadas están bien todo el rato** — el
`transform` del elemento decía `translate(372px, 292px)`, correcto — así que
mirar los datos no lleva a ninguna parte. Lo que lo delata es mirar el
`position` computado.

**Remedio:** `classList.add` / `classList.remove`, nunca `className =`.

### La hoja de MapLibre carga DESPUÉS de la tuya y gana ella

`modules/Mapa/vistas/mapa.ejs`

Las dos definen `.maplibregl-popup-content` con la misma especificidad, así que
decide el orden. Con el `<link>` de MapLibre detrás del `<style>` propio, el
globo salía con **fondo blanco** sobre un tema oscuro: el `color` sí se aplicaba
—MapLibre no lo declara— y el `background` no. Texto claro sobre blanco.

**Remedio:** el `<link>` de la librería ANTES del `<style>` propio.

### `absolute inset-0` no sujeta un mapa: MapLibre le pone `position: relative`

`modules/Mapa/vistas/mapa.ejs`

Su clase `.maplibregl-map` declara `position: relative`, que pisa al `absolute`.
Entonces `inset-0` deja de sujetar nada, la altura pasa a depender del lienzo y
el lienzo de la altura: el bucle acababa en un mapa de **2.756 px** que se salía
de la pantalla.

**Remedio:** que el contenedor del mapa sea un `flex-1 min-h-0` dentro de una
columna de altura conocida. Así la altura la decide el padre y no hay bucle.

### Un mapa en una pestaña que no pinta se queda negro y no da ni un error

`modules/Mapa/vistas/mapa.ejs`

MapLibre da por cargado el mapa **después del primer pintado**, y ese pintado
depende de `requestAnimationFrame`. En una pestaña que el navegador no está
componiendo —minimizada, en segundo plano, o en un panel oculto— esa llamada no
llega nunca: el lienzo existe, WebGL funciona, el estilo se descarga con un 200,
los mosaicos también… y no hay ni una línea en la consola.

Lo confirmó un mapa de laboratorio con un estilo mínimo **sin red**: tampoco
disparaba `load`. Y `document.visibilityState` decía `visible`.

Es la misma trampa que dejó las ayudas invisibles en su día.

**Remedio:** no se puede arreglar desde la página —si el navegador no pinta, no
pinta— pero sí se puede DECIR. A los 12 segundos sin `load`, la pantalla avisa
en vez de dejar a alguien mirando un rectángulo negro.

### Un cronómetro propio para «sin señal» miente por los dos lados

`modules/Mapa/mapa.service.js`

Marcar en gris todo lo que lleve más de N minutos callado parece razonable y no
lo es: un coche **aparcado** tarda de sobra ese rato y no le pasa nada, y un
equipo **desenchufado hace tres meses** sale exactamente igual. Y lo peor: si la
vuelta que refresca se para, el mapa entero se va poniendo gris solo sin que
ningún coche tenga nada.

Mapon ya contesta esa pregunta él mismo — `nodata` (no habla) y `nogps` (habla
pero no coge satélite) — y esa respuesta no depende de que nuestro cron esté
vivo.

**La regla:** si el sistema de fuera ya dice «no lo sé», no lo deduzcas tú. Y si
lo que va con retraso es tu propia vuelta, dilo UNA vez y arriba.

### La isla nula: un GPS sin cobertura no manda «no sé», manda 0,0

`services/flotaViva/fuentes.js`

Cero es un punto real en el Atlántico frente a Ghana, y es un número
perfectamente válido: no lo filtra ninguna comprobación de tipo. Se guarda, se
pinta, y al encuadrar la flota **el mapa se abre de Madrid a África** y no se ve
un solo coche.

Pasa de verdad: dos unidades de la cuenta de Mapon, las dos en estado `nodata`.

**Remedio:** descartar `(0, 0)` al ingerir, no al pintar.

### `lista` y `opciones` se pintan igual y devuelven cosas distintas

`public/assets/js/dialogo.js` · toda vista que pida datos

`Dialogo.formulario` tiene dos tipos que **en pantalla son idénticos**: `lista`
devuelve el valor **a secas** y `opciones` devuelve un **objeto**
`{ valor, grupo, texto }`.

Elegir mal no se ve: se ve en el servidor, que recibe `"[object Object]"`. Tumbó
**las cuatro acciones de la ticketera** —aplicar, enlazar, resolver y mover— y el
mensaje que daba, *«Ese estado no es una ausencia»*, señalaba justo a lo que sí
era una ausencia: el valor que el propio ticket proponía.

**La regla:** `lista` salvo que necesites el `grupo` o el `texto`. Y en la puerta
del servidor, desenvuelve por si acaso.
→ [[Componentes de la casa]]

### `COALESCE(columna, now())` en un WHERE apaga los índices

`services/flotaViva/rutas.js`

`COALESCE(t.hasta, now()) > ventana` es correcto y se lee bien, y por eso estaba
en ocho filtros. Pero **envuelve la columna en una función**, y una columna
envuelta no se puede buscar por índice: Postgres barría los **293.000 tramos**
para quedarse con mil, cada vez.

Escrito así dice exactamente lo mismo —también con ventanas futuras— y el plan
pasa de *Seq Scan* a *Bitmap Heap Scan*:

```sql
(t.hasta > X OR (t.hasta IS NULL AND now() > X))
```

Medido el 21/09/2026: **64 ms → 33 ms** aislada, y **3,7 s → 0,4 s** dentro del
cockpit, donde corre con otras cinco consultas pesadas a la vez. La pantalla la
hace cuatro veces. **No hizo falta ningún índice nuevo**: el que hacía falta ya
estaba, solo que no se podía usar.

> [!warning] Para comparar dos formas hay que congelar el reloj
> La primera comparación dijo que daban resultados distintos, y era mentira: los
> tramos abiertos se miden contra `now()`, que avanza entre una consulta y la
> siguiente. Sustituyendo `now()` por un instante fijo, las dos formas dan lo
> mismo —en la ventana de hoy, en una ya cerrada y en una futura—.

### Meta reenvía el mismo mensaje si el webhook tarda en contestar

`routes/botPuertas.js` contestaba el `200` a Meta **después** de atender el mensaje, y
atender uno puede tardar segundos (Mapon, el relé del motor). Si Meta no ve la respuesta
a tiempo, **vuelve a mandar el mismo mensaje**. Mientras el bot solo abría puertas daba
igual —abrir dos veces es abrir—, pero desde el 28/09/2026 un mensaje **abre un turno** o
**gasta un código de lavado**.

> Por eso el webhook contesta `200` nada más llegar y recuerda los últimos 500
> `message.id`: el repetido se ignora (`yaVisto`). Y los códigos de lavado, además,
> repiten el mismo al mismo teléfono durante 30 minutos: un doble toque no gasta dos.

### «La semana pasada» deja de tener sentido en una ventana que cruza semanas

Los relevos del cuadrante llevaban el cuándo en palabras relativas a la semana: el lunes
se recibe el coche «del domingo **pasado**», el domingo se entrega «al del lunes **que
viene**». Con la ventana de hoy a 7 días (28/09/2026) el lunes de la semana siguiente
recibe del domingo **de esta**, y «pasado» era mentira. Los relevos llevan ahora su
**fecha** (`recibeDe.fecha`, `entregaA.fecha`) y la ventana dice «lo deja el jueves 01/10».
Las banderas `semanaPasada`/`semanaSiguiente` siguen ahí para la vista semanal.

### Un descanso escrito a futuro bloqueaba el coche entero

`ponerDescansoCoche` (planificador) cerraba el descanso vigente el día que se
mira y abría uno nuevo **desde ese día y sin fin**. Si el coche ya tenía otro
descanso escrito para más adelante, el nuevo lo pisaba y la base lo rechazaba
con `ex_vehdesc_solape`. Como esa función la usan **poner el descanso**, **añadir
un bloque** e **intercambiar la tripulación entre dos coches**, el coche no se
dejaba tocar de ninguna de las tres formas. Pasó con el 8203LTR el 28/09/2026:
estaba sin descanso del 23/09 al 04/10 y tenía L M escrito desde el 05/10.

> Ahora hace lo mismo que las plazas (`colocar`, «auto-corte»): el descanso nuevo
> dura hasta la **víspera** del que ya está escrito, y el futuro se respeta.

### La matrícula de ejemplo era un coche de verdad, y de Barcelona

El bot de puertas decía **«Ejemplo: 1888LTJ»**, y la gente la escribía tal cual:
tres conductores de Madrid le abrieron las puertas el 17 y el 18/09, y un viaje
de prueba de 21 segundos el 24/09 le dejó el motor cortado en Barcelona durante
días, porque el repaso guardaba **para siempre** todo coche que hubiera salido en
un viaje y el cuadrante de Madrid no protegía a uno de Barcelona (el repaso se
quitó ese mismo día: [[Ciclo de bloqueo de motor]]). El ejemplo es ahora
`1234ABC`, y nada que mande órdenes toca un coche de otra sede
(`services/otraSede.js`, ver [[Fichaje]]).

> Un ejemplo, un dato de prueba o un valor por defecto **nunca** es un dato real:
> ni una matrícula, ni un teléfono, ni un DNI. Alguien lo va a copiar.

### Borrar un exceso de velocidad lo resucita

`velocidad_exceso` no es solo el libro: su fila es la marca de que el aviso de
Mapon ya se procesó (`excesosPendientes` busca los que **no** la tienen). Si se
borra, un reproceso desde /sanciones con días suficientes la vuelve a crear con el
mismo cálculo, a nombre de la misma persona. Para quitarle un exceso a alguien se
**desatribuye** (sin conductor, uuid ni teléfono, `sin_conductor` y una nota),
como en `db/169`. Ver [[Sanciones de velocidad]].

### Mover un fichero cambia sus rutas relativas, y un `if (existe)` lo tapa

Al mudar los PDF de asistencia, cascada de km y taller de `services/` a
`modules/<Módulo>/` (14-15/09), su `path.join(__dirname, '..', 'public', …)` siguió
subiendo un nivel, que desde la carpeta nueva ya no es la raíz. El logo dejó de
encontrarse y los tres PDF salieron **sin logo durante dos semanas**, sin un error:
`if (fs.existsSync(LOGO))` lo saltaba. Se arregló el 01/10/2026 (dos niveles) y se
comprobó generando el PDF: de 0 imágenes a 2. `caminos-rotos-erp.js`, en Scripts de
análisis, busca todos los `path.join(__dirname, 'literal'…)` que no existen.

> Un recurso opcional que «si no está, no pasa nada» es un recurso que puede faltar
> semanas sin que nadie lo vea. Al mover un fichero, se buscan sus `__dirname`.

### Una lista con `valor` devolvía vacío si nadie la tocaba (17/09 → 01/10/2026)

Cuando las listas de `Dialogo.formulario` dejaron de ser el `<select>` del
navegador (17/09, «Todos los selectores con la cara de la casa»), el `valor`
inicial se siguió pintando resaltado, pero no se escribía en la caja de la que se
lee al enviar. Resultado: si nadie lo volvía a pulsar, la ventana devolvía `''`
(o `null` en `opciones`) con la opción marcada delante, y una lista obligatoria
decía «Elige…». Lo destapó el «No saldrá» de Control al reabrir el formulario. Se
arregló en el componente (`public/assets/js/dialogo.js`). **Pendiente de mirar**
si algún formulario guardó un vacío en esas dos semanas: los que dan `valor` a una
lista son, sobre todo, los de [[Conductores|Plantilla]] (situación, tipo de
contrato, jornada) y el de salidas de [[Administracion|Recaudación]].

> Lo que se ve marcado tiene que ser lo que se envía. Una prueba de un formulario
> que no lo envíe sin tocar nada no prueba el formulario.

### Un INSERT que nombra una columna con NULL no se lleva su DEFAULT

`modules/Combustible/combustible.repo.js` (22/10/2026)

`tarjeta_provisional BOOLEAN NOT NULL DEFAULT FALSE` no protege de nada si el
INSERT escribe la lista de columnas entera y pasa `null` en esa: PostgreSQL usa el
DEFAULT solo cuando la columna **no se nombra**. Los nueve correos de verdad
entraron bien porque todos se leían; el primer correo que no se entendiera —que no
sabe si la tarjeta es provisional— habría reventado al guardarse. Salió al probar
contra la base local, no con los dobles del comprobador, que no tienen NOT NULL.

**Remedio:** el repositorio pone el valor de esas columnas (`valorDe`), y el
comprobador lo vigila. Y una prueba con dobles no sustituye a una pasada contra la
base de verdad.

### `x = ANY ((SELECT arr FROM …))` compara un texto con un array entero

`modules/Combustible/combustible.repo.js` (22/10/2026)

Con un array en una CTE, `vehiculo_uuid = ANY ((SELECT uuids FROM veh))` no mira
dentro del array: lo toma por una subconsulta de filas y compara el texto con el
array completo — *«operator does not exist: character varying = character
varying[]»*. **Remedio:** poner la CTE en el FROM y escribir `= ANY (veh.uuids)`.

### En `fv_tramo`, `ORDER BY desde DESC LIMIT 1` no siempre coge el tramo bueno

`modules/Combustible/combustible.repo.js` → `boltMadrid`,
`modules/Operaciones/velocidad.repo.js` → `quienConducia` y
`services/flotaViva/rutas.js` → `kmSinDuenio` (22/10/2026)

fv_tramo tiene muchos pares con el mismo `desde`: un tramo de 0 segundos y el
siguiente, que empieza en el mismo instante (3.284 en 60 días en la copia local,
todos de la misma persona). Sin desempate, el LATERAL cogía a veces el de 0 s, el
instante no caía «dentro» y se decía *«lo dejó hace 10 min»* de quien seguía
conectado. Pasa justo en el cambio espera→descanso, que es cuando se para a
repostar: de 200 empates medidos, 163 salían mal. La persona salía bien; lo que
fallaba era el estado, la situación y la antigüedad.

**Remedio:** desempatar por el que llega más lejos —`ORDER BY t.desde DESC,
COALESCE(t.hasta, t.senal_at, t.desde) DESC, t.id DESC`—; con eso, 0 de 200. En
`sede_bolt_state_log` (Barcelona) pasa lo mismo con los apuntes del mismo segundo:
`, l.id DESC`.

**También en Sanciones y en Control (22/10/2026).** `velocidad.repo.quienConducia`
([[Sanciones de velocidad]]), de donde se copió el patrón, y `rutas.kmSinDuenio`
(«Coches rodando sin nadie conectado» de [[Control En directo]]) llevan ya el mismo
desempate. En producción hay **3.396 pares desde septiembre y en todos es la misma
persona**: siempre una «espera» de 0 s seguida de descanso, viaje o desconectado.
O sea que el desempate **nunca cambia a quién**, cambia **cuánto hace**: en
Sanciones, si el exceso caía «dentro» y por tanto si se avisaba (más de media hora
→ `dudoso`). Medido sobre los 245 excesos ya atribuidos: ninguno cambia de
conductor ni de estado; uno cambia de nota. `scripts/comprobar-sanciones.js` lo
comprueba con datos que empatan metidos en los dos órdenes: un desempate que sea
solo por `id` (en un sentido o en el otro) falla en uno de ellos.

**Un `LIMIT` dentro de un `LATERAL` lleva el desempate entero (02/12/2026).** Para
que fuera por el índice `(vehiculo_uuid, desde)`, `velocidad.repo.quienConducia` y
`quienCoche.repo.ultimoBolt` traen los cinco últimos tramos del coche en un
`LATERAL` y desempatan fuera. Pero en producción hay coches con **hasta 8 tramos en
el mismo segundo** (19/09/2026: siete de 0 s y uno de 2 h), y un `ORDER BY x.desde
DESC LIMIT 5` dentro se queda con los cinco que entraron primero: si el largo entró
el último, fuera. Pasaba en `ultimoBolt` («¿Quién tenía el coche?»), que salió así y
se arregló el mismo día. **Remedio:** el mismo `ORDER BY` completo dentro y fuera;
PostgreSQL sigue usando el índice y solo ordena el resto dentro de cada segundo
(`Incremental Sort`). Las dos pruebas (`quien-conducia.test.js` y
`quien-coche.test.js`) meten el largo el último: con el `LIMIT 5` a secas fallan.
Ver [[Sanciones de velocidad#Coche a coche (02/12/2026)]].

**Los que se miraron y no tienen el fallo:** `zonasMapon.salidasEntre` (las salidas
de zona) pide el tramo VIVO, con `hasta > instante`, y eso ya deja fuera el de 0 s; y
nunca hay dos tramos largos con el mismo `desde`. El último conductor del [[Mapa de
flota]] sale de `bolt_state_log` con `ORDER BY ocurrido_at DESC` sin desempate: hay
empates en el mismo segundo (2.103 en 30 días), pero nunca de dos personas, así que
el nombre y la hora salen iguales. El historial de un coche y el de un conductor
(`panel.service`) listan TODOS los tramos ordenados por `desde`: en un empate solo
puede variar el orden de dos filas del mismo segundo. Si alguna vez se elige «el
tramo de un coche a una hora» en otro sitio, que lleve el desempate.

### Sin oyente de `'error'`, un corte de imapflow tira el proceso

`services/correo.js` → `leerCorreos` y `guardarEnEnviados` (22/10/2026)

Ya conectado, imapflow avisa de un corte (tiempo de socket, ECONNRESET, un BYE del
servidor) **emitiendo** `'error'`. Si nadie lo escucha, Node lo lanza desde el
manejador del socket: en el ERP lo recoge la red de `app.js` como «excepción no
capturada» y un script se cae entero. Y la promesa que estaba esperando falla con
un *«Connection not available»* (code `NoConnection`) que no dice nada.
**Remedio:** `client.on('error', e => { errorImap = e; })` al crear el cliente, y
en el `catch` relanzar `errorImap || e`. Ojo también con el código: imapflow dice
`ETIMEOUT`, no `ETIMEDOUT`.

### La firma DKIM de Ballenoil no cuadra… hasta deshacer los cortes de sendmail

`services/dkim.js` (22/10/2026)

DonDominio **no** deja su veredicto en `Authentication-Results`: para saber si un
correo «de noreply@ballenoil.es» lo es de verdad hay que comprobar la firma DKIM
aquí. De primeras no cuadraba en ninguno de los ocho: las cabeceras firmadas sí,
el cuerpo no. Su pie legal es una línea de más de mil caracteres y un servidor del
camino la parte —metiendo `!`, salto y un espacio— **después** de firmar (en el
correo se lee *«comerciale! s»*). **Remedio:** si el cuerpo no cuadra tal cual, se
prueba sin esos cortes (`/!\r\n /g`); con eso cuadran los ocho. No abre ninguna
puerta: el cuerpo sin cortes tiene que ser, byte a byte, el que se firmó. Y el
lector deshace el mismo corte antes de leer, por si un día cae en mitad de un dato.

### Un correo que la base rechaza se pierde si no le queda fila

`modules/Combustible/combustible.service.js` (22/10/2026)

Lo ya guardado no se vuelve a bajar; lo demás, sí, en cada pasada, hasta que sale
de la ventana de días. Así que un correo que el lector da por bueno pero la base
rechaza (un texto que no cabe en su columna, un precio por litro que desborda con
unos litros diminutos, unos km que no caben en un INTEGER) **no deja fila**: se
vuelve a bajar y a fallar cada diez minutos y, a la semana, desaparece. Lo
contrario de «lo que no se entiende no se pierde». **Remedio:** el lector no manda
a la base lo que no puede ser (litros, importe, €/L y km con sus límites), y si aun
así la base dice que no (SQLSTATE `22…`, `23502` o `23514`), el mismo correo se
guarda como «no_leido» con el porqué y sin cifras.

### Mapon parte una parada en dos a medianoche

`modules/Combustible/combustible.auditoria.js` (23/10/2026)

`route/list` corta las paradas a las 00:00: el 8997LDK estuvo aparcado de 23:27 a
00:00:10 y Mapon lo dio como dos paradas, de 23:27 a 00:00 y de 00:00 a 00:00:10.
Y a veces mete entre dos paradas en el mismo sitio un «trayecto» de 16 segundos y
0 km. Quien busque la parada que cubre una hora se queda con un trozo: la ficha
decía «parado de 00:00 a 00:00». **Remedio:** antes de elegir, juntar las paradas
que se tocan (menos de un minuto entre una y otra) en el mismo sitio (menos de
100 m): `unirParadas`.

### Con el coche aparcado no llegan km ni gastado: la serie no cubre el instante

`modules/Combustible/combustible.auditoria.js` (23/10/2026)

`unit_data/can_period` (`total_distance`, `total_fuel`) solo trae lecturas con el
coche encendido. Pedir la serie desde el instante que se quiere interpolar, o un
poco antes, falla si el coche estaba aparcado: la primera lectura llega después y
no hay con qué interpolar. Le pasó al 3784LFV: repostó, aparcó hora y media en la
misma gasolinera, y el techo del aforador no se podía corregir «porque no había
km». **Remedio:** pedirla desde antes de la última lectura buena (una hora antes
del repostaje). Aparcado, el odómetro y el gastado no se mueven, así que
interpolar a través del hueco es exacto.

### `null × 1000` es 0, y `Number(null)` también

`services/mapon.js`, `modules/Combustible/combustible.boya.js` (23/10/2026)

`tsUTC` devuelve `null` con una hora que no entiende, y `tsUTC(x) * 1000` es **0**:
una lectura «del 01/01/1970» que pasa cualquier `Number.isFinite`. Igual,
`errorPct(null, 10)` daba un **100 %**: un rojo de nada. **Remedio:** mirar el
`null` antes de la cuenta (`msUTC` devuelve `NaN`; `errorPct` devuelve `null` sin
boya). Es la misma familia que la lectura vacía del aforador, que se quita antes
de pasarla a número.

### Un `sr-only` dentro de una rejilla que se desplaza le pone barra a la página entera

`modules/Combustible/vistas/combustible.ejs` (23/10/2026)

`sr-only` de Tailwind es `position: absolute`. Dentro de la rejilla del Listado (que
se desplaza por su cuenta, sin `position`), su caja de referencia es la página, no
la rejilla: los de las filas de abajo se quedaban donde estaría su fila, por debajo
de la ventana, **sin recortar**, y la página ganaba 480 px de barra a 1529×729. Se
vio al poner el nombre del color en cada celda del GPS y la boya para el lector de
pantalla. **Remedio:** el nombre en el propio icono (`role="img"` y `aria-label`),
sin elemento escondido; o, si hace falta uno, un antepasado con `position: relative`
dentro de lo que se desplaza.

### «Parecido» por palabras contenidas no mira las que sobran

`modules/Combustible/combustible.gasolinera.js` → `laSenalaOtra` (23/10/2026)

Casar un nombre porque «todas las palabras de uno están en el otro» acepta lo que le
sobra al más largo sin mirarlo. «ALCORCON - EL CANO» tiene todo lo de «Alcorcón I» y
casaba con ella, aunque «cano» es de «Alcorcón II (El Cano)»; igual «MATARO PARK»,
«LEGANES - LA FORTUNA» y otros cuatro. Con la gasolinera que no es, el GPS mediría
contra otra estación. **Remedio:** si sobran palabras, buscar otra candidata que
tenga todo lo de la elegida y alguna de las que sobran: si la hay, ambiguo. Que
tenga todo lo de la elegida: con la palabra sola, «BARCELONA - CLOT» dudaría entre
Clot y las cuatro de Barcelona. Lo mismo vale para casar nombres de personas.

### El máximo de una serie del CAN no es el techo del aforador

`modules/Combustible/combustible.boya.js` → `techo` (23/10/2026)

Una sola lectura rota (255, 65535: los «no válido» del CAN) fija el máximo, y un
aforador que de verdad se quedó en 40 L ya no «topa» nunca: el salto sale corto y
sin corregir. **Remedio:** quitar lo imposible (más de 80 L o menos de 0) y tomar el
valor más alto **que se repite** (tres lecturas): un techo de verdad dura horas.

### Un reintento que guarda todas las columnas borra lo que ya se midió

`modules/Combustible/combustible.auditoria.js` (23/10/2026)

La auditoría de un repostaje se vuelve a mirar mientras le falte algo, y cada
intento empezaba de cero y escribía todas las columnas. Si en el segundo Mapon no
contestaba a las paradas, el GPS bueno del primero (12 m) se guardaba a NULL y el
repostaje perdía su color. **Remedio:** cuando una pregunta falla por un error que se
puede reintentar, esa parte se queda con lo de la vez anterior (`gpsDeAntes`,
`restaurarBoya`); solo se pisa lo que este intento midió.

### La hora del Excel de Petroprix es la del FINAL del repostaje

`modules/Combustible/combustible.auditoria.js` → `paradaDe` con `delExcel` (23/10/2026)

La del correo de Ballenoil da el minuto y cae dentro de la parada en el surtidor.
La del Excel de Petroprix va con segundos y es la del final: una mediana de 152 s
después de parar y 20 s antes de arrancar, y en 64 de 247 ya con el coche andando,
hasta 192 s después (el 9528MMX, a 127 s y 241 m). Con la regla del correo, el
minuto de margen hacia delante cogía la parada SIGUIENTE (el 1073MJY: una que
empezaba 46 s después, a 306 m), y una parada que acabó antes solo valía si el
coche seguía a menos de 100 m. **Remedio:** para las filas del Excel, la parada
que acabó hasta 5 minutos antes es la del repostaje, y sin margen hacia delante.

### Un turno del bot «auto-cerrado» no dice hasta cuándo tuvo nadie el coche

`modules/Combustible/combustible.repo.js` → `botDe` (23/10/2026)

El libro de turnos (`fichaje_turno`) cierra solo, a las 14 h, el turno que nadie
cerró. Su `fin` es una cuenta, no un hecho: el coche lo pudo coger otro mucho
antes, sin abrir turno. En el Excel de Petroprix, con un turno cerrado a mano solo
6 de 227 repostajes dan en BOLT otra persona que en el bot; con uno «auto-cerrado»,
67 de 217 (y 108 de 159 como «el último»). **Remedio:** se enseña igual, pero con
«(sin cerrar)» al lado, para no leerlo como una prueba.

### Dos repostajes en la misma parada caben, cada uno, en el mismo salto de la boya

`modules/Combustible/combustible.auditoria.js` → `mirarBoya` (23/10/2026)

El 8203LTR pagó 23,93 L con la app y 22,87 L con tarjeta en el mismo minuto, y el
depósito subió 27 L: comparado con cada uno, «subió lo pagado», verde los dos.
**Remedio:** la boya se compara con la suma de los repostajes leídos del mismo
coche en la misma parada (`repo.vecinosDe`): faltan 19,8 L de 46,8, amarillo.
Desde la ventana fija (db/216), los de entre las dos lecturas de la boya.

### JSONB no guarda el orden de las claves

`modules/Combustible/vistas/combustible.ejs` → «La fila del Excel» (23/10/2026)

La fila del Excel se guarda en `excel_crudo` como un objeto con las celdas por su
cabecera, y JSONB las devuelve ordenadas a su manera (por longitud de la clave): la
ficha enseñaba «Fecha, Litros, Precio, Matricula…». **Remedio:** pintarlas en el
orden de la cabecera, que se sabe, no en el del objeto.

### Un parámetro por defecto con paréntesis parece una llamada a `comprobar-modulos`

`scripts/comprobar-modulos.js` (23/10/2026)

Una definición se reconoce porque detrás de sus paréntesis viene `{` sin otros
paréntesis en medio. `async function f(a, { t0 = Date.now() } = {}) {` los tiene
(`Date.now()`), así que `f` salía como «llamada y no declarada». **Remedio:** sacar
los valores por defecto al cuerpo (`const { t0 = Date.now() } = opciones`). El
comprobador se equivoca hacia gritar, pero solo con esa forma.

### Una columna de la migración que aún no está para a un cron entero

`modules/Combustible/combustible.repo.js` → `CAMPOS_AUDITAR` (revisión del 23/10/2026)

Camilo aplica las migraciones desde `/migraciones` DESPUÉS de desplegar. La consulta
de la auditoría pedía `r.origen`, de db/215: en ese hueco saltaba con 42703 y se
paraba la auditoría de Ballenoil entera, y el aviso del log decía «Falta db/213»,
que ya estaba (todo 42703 se leía como la 213). **Remedio:** leer la columna nueva
con `to_jsonb(r) ->> 'origen'`, que vale con ella y sin ella (sin ella, NULL), y
que el aviso diga cuál falta. Comprobado contra producción en solo lectura.

### `Math.min(...lista)` revienta la pila con una lista grande

`modules/Combustible/combustible.service.js` → `importarExcel` (revisión del 23/10/2026)

Con más de unas 120.000 filas, `Math.min(...instantes)` lanza «Maximum call stack
size exceeded»; y aquí lo hacía DESPUÉS de meter las filas, así que la importación
se quedaba sin cerrar. **Remedio:** `reduce`. Y un tope de filas antes de leer.

### Para Mapon, un coche al ralentí está «parado»

`services/fichaje.js` → `puedeInmovilizar` (sin orden), el cierre de las 14 h (revisión del 26/10/2026)

Mapon no tiene un estado de ralentí: sus estados son *driving, standing, nodata,
nogps y service*, así que «parado 40 min» (`segParado`) es igual con el motor
encendido que apagado. Y el contacto puede llegar sin dato (`null`). La regla de
cortar sin que nadie lo pida solo miraba que no constara encendido y que llevara
20 min parado: un coche al ralentí en la cola de T4, o uno del que Mapon no dice
el contacto, pasaba por «detenido y apagado». Cortarle con el contacto puesto es
la regla de oro rota: después ya no se deja apagar. **Remedio:** sin orden, hay
que SABER que está apagado (`ignicion === false`) y desde hace 20 min o más
(`ignicionDesdeSeg`: la hora del último cambio de contacto). Con «Terminar
turno» no hace falta, porque lo pide la persona que está dentro.

### Una parada de Mapon de horas puede ser un GPS clavado o un equipo sin señal

`modules/Combustible/combustible.auditoria.js` → `andaDentro`, `subeEnElla` (revisión del 23/10/2026)

`route/list` da como parada el rato en que el GPS no se mueve, y también el rato en
que el equipo no manda nada: el último sitio visto. El 9521MMX salía «parado de
00:00 a 00:00» en San Fernando con el aforador bajando de 31 a 17 L dentro; el
0454MMZ, «parado» 5,8 h a 9,6 km de la gasolinera, y al arrancar con 13 L más. Medido
desde esas paradas, rojo por el GPS y por la boya. **Remedio:** una parada de más
de una hora no vale si el aforador se mueve dentro (solo lee encendido) o si,
lejos de la gasolinera, al acabar el depósito tiene 5 L más (aparcado no se
reposta). La que tiene el depósito quieto sí vale: es lo que hay que ver.

### Una parada abierta, o una corta que «no acaba donde empezó», tampoco es un sitio

`modules/Combustible/combustible.auditoria.js` → `andaDentro`, `desmentida` · `services/mapon.js` → `paradasUnidad` (26/10/2026)

Lo de arriba solo miraba paradas cerradas y de más de una hora. El 0626MMZ salía
rojo a 19 km, «parado desde las 00:00» con la parada aún abierta, y esa noche hizo
14 viajes de BOLT: sin final, `andaDentro` no la miraba. Y los equipos del 1208MJY y
el 1090MJY dejan la parada clavada mientras el coche anda: «rutas» de 7 segundos que
saltan kilómetros y puntos del coche andando DENTRO de la «parada». Ni una cosa ni la
otra se ve en la parada sola: hay que mirar dónde arranca la ruta que la sigue (que
`route/list` ya trae y se tiraba) y el punto del coche a esa hora. **Remedio:** la
abierta, por dentro hasta la hora; la corta, contra la ruta siguiente y su punto, y
manda el punto solo si queda más cerca (nunca acusa más). Y al revés también engaña:
mirar por dentro una parada EN la gasolinera da por «andaba» a un coche que esperó
horas encendido en el surtidor (el 9107LWS). Solo lejos.

Ojo con la memoria de la pasada (`combustible.memoria`): con la ventana del grupo
llega una ruta que la ventana de un repostaje no traería, y la auditoría dejaría de
dar lo mismo con memoria que sin ella. La ruta que empieza después de lo pedido se
quita al recortar.

### Redondear por separado el % y los litros los contradice

`modules/Combustible/combustible.boya.js` → `diferencia` (revisión del 23/10/2026)

El déficit se redondea a un decimal de % y lo que falta, a un decimal de litro: con
la boya en 46 L y 46,04 L pagados salía «0,1 %» y «faltan 0,0 L», y la ficha decía
«no falta nada». **Remedio:** que mande la cifra que se ve: si el % no es 0, lo
que falta tampoco (con dos decimales si con uno saldría 0,0).

### La parada de Mapon puede empezar con el depósito ya lleno

`modules/Combustible/combustible.boya.js` → `ventana` (23/10/2026, db/216)

La boya medía «antes de parar» y «al arrancar» la parada de Mapon que cubría la
hora del repostaje. Pero Mapon no siempre ve la parada en el surtidor: el 1212MJY
marcaba 10 L hasta las 17:43:54, repostó apagado, y la única parada que dio fue
de 23 segundos a las 17:46:07, con el coche ya encendido y la aguja en 25 y
subiendo. «Antes de parar» era 38 L, «al arrancar» 39: un 95 % rojo de un
repostaje de 29 L. **Remedio** (el de Camilo): el nivel a horas fijas, 15
minutos antes y 30 después de la hora del repostaje, sin mirar la parada. La
parada sigue sirviendo al GPS.

### El aforador de los Ioniq solo lee cuando cambia

`modules/Combustible/combustible.boya.js` → `nivelEn`, `gastadoAndando` (23/10/2026)

El de los Toyota manda una lectura cada ~30 s con el coche encendido; el de los
Ioniq, solo cuando cambia el nivel (el 9775LRH estuvo 6 h 30 min en 43 L sin una).
La mediana de «las 5 últimas lecturas» mezclaba niveles de horas distintas, y
buscando la lectura a menos de 6 horas, ni la encontraba. Y el aforador no
siempre baja al gastar: el 8930KVC marcaba 35 L a las 13:49 y otra vez 35 a las
14:49, habiendo andado 36 km. **Remedio:** si junto a la lectura más cercana no
hay al menos 3 (en sus 10 minutos), vale ella sola; se busca en toda la serie
(hasta la revisión del 23/10/2026, 12 horas: abajo); y lo gastado se cuenta
entre las dos lecturas que se usaron, no entre los dos instantes de la ventana,
con los km de Mapon (aparcado no hay km, así que el hueco no suma).

### Un tope de horas para buscar una lectura pierde los rojos de verdad

`modules/Combustible/combustible.boya.js` → `nivelEn` (revisión del 23/10/2026)

La lectura de cada lado se buscaba hasta 12 horas. El 0524MMZ repostó 19,81 L el
05/10 a las 01:39, el aforador subió de 32 a 38-39 y el coche no volvió a leer
hasta las 21:25: «Todavía no hay lecturas… el coche no ha vuelto a arrancar»,
que era falso (la lectura estaba en la serie ya pedida), y tras dos intentos se
cerraba «sin datos». Era un rojo de verdad, un 71 %, y desaparecía de las cifras;
db/216 le borraba además el de la regla vieja. **Remedio:** buscar en toda la
serie que ya se pide (72 h antes y 48 h después): aparcado el nivel no cambia, y
lo andado lo suman los km. Y si falta la de antes, no reintentar: son horas del
pasado.

### Una marca que solo se escribe cuando algo sale bien no dice qué código lo escribió

`db/216-boya-ventana-fija.sql` (revisión del 23/10/2026)

db/216 devolvía a la cola lo que no llevaba la marca de la regla nueva
(`auditoria_detalle.boya.regla = 'ventana'`). Pero esa marca solo se escribe
cuando la ventana mide: lo que el código nuevo deja a medias (un Ioniq esperando
a bajar del techo, uno de hace menos de T + 30) o «sin datos» no la lleva, y para
la migración era «de la regla vieja». En local cumplían la condición los tres
del 3110KSM auditados con el código nuevo. **Remedio:** mirar la versión del
detalle, que el código escribe siempre (< 3). Y que un reintento no ponga otra
vez la boya de la regla de antes con la versión nueva encima (`restaurarBoya`).

### Al despertar, el aforador baila; y saltarse sus primeros minutos también engaña

`modules/Combustible/combustible.boya.js` → `nivelEn` (revisión del 23/10/2026)

Al arrancar tras repostar, la aguja sube en un par de minutos (el 0870MMZ: 16,
16, 19, 28, 29…, 39): la mediana de las cinco primeras daría 19, un rojo de un
repostaje bueno. Pero saltar siempre los 5 primeros minutos tras un hueco
cambiaba unos 30 de 108 repostajes, y algunos a peor: parado, al despertar, el
del 3814KYG marcó 44, 43, 42, nueve minutos nada, 38, 38, 39 y 43 (la mediana
saltando cogía 38), y el de los Ioniq llega siempre tras un hueco porque solo
lee al cambiar. **Remedio:** solo si la aguja SUBE 3 L o más en los 10 minutos
de después de despertar, vale lo de pasados 5 minutos. En los 108 no cambia
ninguno.

---

## Un formulario no puede redirigir a otro origen

La CSP del ERP lleva `form-action 'self'`, y **Chrome (y Safari) la aplican
también a la redirección que sigue al envío de un formulario**: un POST que
contesta con un 302 a otra dirección se queda en blanco, sin error en pantalla.
Le pasa a toda pantalla de consentimiento de OAuth (django-oauth-toolkit,
OpenStreetMap y Phabricator tropezaron con lo mismo) y le habría pasado al
«Permitir» de los [[Asistentes de IA]], que acaba en `http://localhost:PUERTO/callback`.
**Remedio:** la respuesta que PINTA el formulario sobrescribe su CSP con
`form-action 'self'` más el ORIGEN EXACTO de la vuelta ya validada
(`oauth.service.politicaDeLaPantalla`), conservando el `script-src` con el nonce.
Por lo mismo, nunca se aprueba sin pantalla dentro de una cadena que nazca en un
POST (el del login): siempre sale la pantalla (200) antes del 302 al programa.

## En Windows, Node no encuentra los *.localhost

El navegador resuelve `erptelecab.localhost` solo, pero Node en Windows no
(`ENOTFOUND`, 14/12/2026): Claude Code y Codex, que son programas de Node, no
llegan a `http://erptelecab.localhost:3100/mcp`. En local se les da
`http://localhost:3100/mcp` (`oauth.service.direccionParaProgramas`), y la
pantalla de «Permitir» hay que abrirla por `localhost:3100`, que es donde el
programa manda al navegador.

---

## Dos simplificaciones deliberadas que hay que saber al leer los números

No son trampas: son decisiones, y están dichas para que nadie lea el número como lo
que no es.

- **La asistencia proyecta la libranza de hoy hacia atrás**
  (`modules/Control/asistencia.repo.js`). Si el cuadrante cambió mucho, el número se
  queda **corto** — *"que es el lado bueno por el que equivocarse en algo que se usa
  para llamar a la gente"*.
- **La auditoría de los lunes proyecta el plan de hoy a los cuatro lunes**
  (`modules/Control/auditoriaLunes.repo.js`), porque en PostgreSQL no hay
  planificación anterior al 3 de septiembre. Se dice en la cabecera del Excel *"para
  que nadie lo lea como una foto histórica"*.
