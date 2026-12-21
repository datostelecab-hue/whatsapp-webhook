---
tags: [modulo, control, cockpit, trafico, bolt, mapon]
aliases: [En directo, Cockpit de tráfico]
---

# Control · En directo

El cockpit de tráfico: el plan del cuadrante fundido con lo que rueda ahora mismo, para contestar una sola pregunta — **a quién hay que llamar**. Vive en `modules/Control/cockpit.service.js` y se pinta en `modules/Control/vistas/controlDirecto.ejs`; se entra por `/control` (API: `/control/api/directo`).

## Las tres cosas que junta

`cockpit.service.js` lo dice en su cabecera:

- **PLAN** — quién DEBÍA ir hoy en cada coche, día y noche. Sale del Cuadrante (`modules/Planificacion/tablero.service`, PostgreSQL).
- **REALIDAD** — quién está conectado AHORA, en qué (viaje / espera / descanso), cuánto lleva y cuántos km. Sale de [[Flota viva]] (`fv_ahora`).
- **ALERTAS** — lo que hay que llamar: las incidencias abiertas del coche, con sus botones (Justificar / He llamado) y el teléfono.

**No se hace JOIN en SQL entre los dos mundos.** El Cuadrante vive en la base principal y Flota Viva puede vivir en otra (`FLOTA_VIVA_DB_URL`, variable de entorno). Se piden por separado —cada uno a su pool— y se cruzan aquí en JS por matrícula normalizada, que es lo único que comparten. Y cada fuente va con red: si Flota Viva se cae, el plan se ve igual, y al revés. La respuesta lleva `hayCuadrante`, `hayFlotaViva` y `hayActividad` para que la pantalla lo diga en vez de mentir en verde.

## El AHORA sale de la foto común, y se refresca cada 10 s (25/09/2026)

Lo que hace cada coche y cada persona **ahora mismo** ya no se calcula aquí: sale de la **[[El ahora de la flota|foto del ahora]]**, la misma que lee el [[Mapa de flota]]. Antes Control y el mapa lo calculaban cada uno por su lado y sin desempate, y el 25/09/2026 decían cosas distintas de Duvan con los mismos apuntes delante (dos en el mismo segundo).

Y ya no espera a la carga entera de 45 s. **Cada 10 s**, como el mapa, la pantalla pide `GET /control/api/directo/ahora` —la foto por conductor, ~9 kB, que si el mapa ya la ha pedido ni siquiera toca la base— y lo pone **encima** de lo cargado:

- si alguna de sus cuentas de BOLT está conectada, su «salió» pasa a conectado (o descanso) y el chip dice en qué;
- si no, su «salió» es el que **el servidor dejó calculado** para ese caso (`salidaSinConexion`): la regla de `salidaDe()` sigue viviendo en un solo sitio;
- solo en los turnos **vivos** (`vivoAplica`): en uno terminado no hay ningún ahora que poner;
- con una fila abierta no se repinta la lista (se está trabajando con ella).

Lo demás —horas, km, rechazos, avisos, «no terminará la jornada»— sigue con la carga entera de 45 s.

> [!tip] «Desconectado» y «nadie conectado» son lo mismo
> La primera versión contaba como cambio pasar de una a otra y repintaba 18 filas cada 10 s por nada. Se igualan antes de comparar: con la foto real, **cero cambios de mentira**.

### Antes: la noticia más fresca, en cada sitio (23/09/2026)

Hay **dos tuberías** que traen lo mismo desde BOLT, y ninguna es de fiar siempre:

| | Quién la escribe | Cada cuánto | Cómo es |
|---|---|---|---|
| `bolt_state_log` (el **apunte crudo**) | la ingesta | 10 min | una tabla tonta: un apunte por cambio de estado. **Aguanta.** |
| `fv_tramo` → `fv_ahora` (el **tramo**) | el motor de Flota viva | 5 min | además km, franjas, odómetro, rutas. **Más listo y más frágil.** |

Los dos traen la **hora del apunte de BOLT**, así que se comparan y **gana el más reciente**. Afecta a los dos sitios que enseñan el ahora:

- **`salidaDe()`** — `conectadoAhora` y `situacionAhora` en `rutas.actividadPorConductor`. Es lo que decide **«NO HA SALIDO»**, o sea a quién se llama por teléfono.
- **La tarjeta del coche** — `panel.service.estado()`, que es el `vivo` de cada fila.

> [!warning] Los MINUTOS siguen saliendo de los tramos, y tienen que seguir
> De un solo apunte no se puede sumar tiempo. Lo que cambia es **en qué está
> ahora**, no cuánto lleva hecho. Y si la situación la pone el apunte y no
> coincide con la del tramo, el contador de «lleva así» se rehace desde la hora
> del apunte: decir *«en descanso desde hace 2 h»* a alguien que lleva una hora
> de viaje es peor que decir un rato de menos.

**En un día pasado no se toca nada**: no hay ningún «ahora» que corregir, y lo
garantiza `ventana_viva` en la propia consulta.

Medido el 23/09/2026 a las 14:40, con el motor ya recuperado: **10 de 88 coches**
se corrigieron. El peor, `0348MMZ` — el tramo decía **desconectado desde las
11:46** y el apunte decía **viaje a las 14:33**. Ese es exactamente el que salía
en rojo pidiendo una llamada. Ver [[Trampas conocidas]] y [[Mapa de flota]].

## La jornada: 05→05, y las cinco horas que nadie veía

El día del cockpit es la jornada operativa, no la fecha del reloj: de madrugada (00:00–05:00) seguimos en la de **ayer**, porque la noche que está rodando empezó la víspera. Es la misma regla del telefonito y de la J (`services/repo/llamadas.diaOperativoHoy()`).

Antes era fecha de calendario, y entre las 00:00 y las 05:00 el cockpit enseñaba el plan del día siguiente: la noche en curso no salía en ninguna pestaña, NN vacío, 0 personas, mientras las llamadas y las J se grababan en la jornada anterior. **Cinco horas cada noche sin ver a quien estaba trabajando.** Ver [[Jornada y turnos]].

## ¿Ha salido? Los cinco estados

`salidaDe()` reparte a cada persona en uno de estos:

| Estado | Qué significa |
|---|---|
| `pendiente` | su turno todavía no ha empezado (la noche, a las 09:00). No es lo mismo que "no ha salido": es que aún no le toca |
| `conectado` | está rodando ahora mismo |
| `descanso` | conectado pero en `busy` de BOLT: está con el coche y la app abierta y NO trabajando |
| `salio` | trabajó dentro de SU ventana, aunque ahora esté parado |
| `no_salio` | la ventana corre y de esta persona no hay ni rastro. A llamar |

**Trabajar es viaje o espera.** Los km rodados estando *desconectado* no cuentan: son el coche moviéndose sin que la persona esté disponible en [[BOLT]], casi siempre porque el relevo ya se lo llevó. Contarlos era lo que ponía "Salió" a quien había terminado su noche a las 03:51 — sus sobras cruzaban el corte de las 05:00 y se le imputaban al turno de día.

El descanso se dice aparte y no se pinta de verde, y sus minutos nunca cuentan como horas efectivas.

## Medir no es reclamar

La ventana de la noche **se mide desde mediodía** (`nocheControl`, 12:00→12:00), porque lo que hace un conductor de noche a las 06:00 es la cola de su turno de ayer y lo que empieza a las 13:00 ya es de hoy. Pero su hora de entrar siguen siendo las 17:00. Desde el 06/10/2026 el **día** se mide de 00:00 a 24:00 (`diaControl`) y se reclama desde las 05:00: ver [[#Las horas de cada turno (06/10/2026)]].

Por eso hay dos conceptos distintos: `empezada` (la ventana ya mide) y `reclamable` (ya toca llamar al que no está: desde su hora de entrar, `HORARIO` en el cockpit). Y un tercero desde el 06/10/2026: `finTurno`, la hora a la que ACABA el turno (17:00 y 05:00), que es hasta donde llega la proyección aunque la ventana siga midiendo. Sin esa separación, a quien entra a las 17:00 se le llamaba a las 12:30 por no estar: **sesenta y dos falsas alarmas cada tarde**. Antes de su hora solo se dice algo de alguien si YA está rodando, y entonces la respuesta es que sí, ha salido.

## De dónde salen las horas y los km

- **Horas efectivas** — `rutas.actividadPorConductor(dia, ventana)` del núcleo, en minutos de viaje + espera. Una consulta por ventana: `diaControl` (00→24), `nocheControl` (12→12), `todoturnoControl` (00→12 del día siguiente, quien dobla) y `operativo` (05→05, para «personas que salieron»). Hasta el 06/10/2026 eran `dia` (05→17), `nocheControl` (12→05), `operativo` para TodoTurno y la `noche` de reloj (17→05) para repartir a los NN.
- **Km** — del núcleo (`fv_ruta`, Mapon `route/list`), no del `mileage` estancado. Si aún no se ha ingerido, el coche muestra 0. La actividad trae `km` (en BOLT) y `kmFuera` (en descanso o desconectado), y `fuenteKm` dice con qué vara: `can` (odómetro del coche), `gps` (estimación de Mapon uniendo puntos, lo único que hay en los coches cuyo equipo no lee el CAN) o `mixta` cuando llevó más de un coche. Ver [[Mapon]].
- **Km de cada trazo** (al desplegar la fila) — con la **misma vara que la fila**: `rutas.FUENTE_KM`, el CAN si lo hay y el GPS si no (`panel.historialConductor`). Hasta el 29/09/2026 iban solo por GPS, y un coche que no apaga en toda la mañana (el 0870MMZ) enseñaba horas de trazos «en curso» mientras la fila ya decía 243 km. «En curso» sale ahora solo en coches por GPS con un trayecto abierto de verdad (no uno que Mapon sustituyó por otro). → [[Trampas conocidas]]
- **Teléfono** — del padrón (`plani.contactos()`), no del trazo vivo: justo al que hay que llamar —el que no ha salido— no le queda ni un tramo del que sacarlo.
- **Promedio del mes** y su letra, de `services/repo/rendimiento`: quien llama tiene que saber a quién tiene al otro lado.

## El enlace plan ↔ trazo: por identificador, nunca por nombre

`conductor_externo.externo_id` **es** el uuid del conductor en BOLT, el mismo que guarda `fv_tramo.conductor_uuid`. Cruzar por ahí es exacto y no se rompe porque el nombre de la plantilla y el de BOLT difieran ("Tukieth" vs "Yulieth"). El nombre normalizado se deja solo de red, por si alguna cuenta vieja no trae el id.

Dos trampas reales que resuelve ese mapa:

- **Una persona puede tener varias cuentas de BOLT** (recontrataciones, altas duplicadas). Se guardan todas, la activa primero, y `fundirActividad()` las suma en una. Antes se quedaba con una sola —la última del SELECT— y a **11 personas** les tocaba justo la que no tenía actividad: el cockpit decía "No ha salido" a quien estaba rodando con la otra.
- **Las cuentas prestadas (fantasma).** Si a alguien le suspendieron su cuenta y hoy sale con la de otro, ese trazo es suyo. Sale con SU nombre, pero la fila avisa de que está rodando con la cuenta de otro (`fantasma`): si no, quien lo busque en BOLT no lo encuentra, y quien vea ese nombre en BOLT creerá que es otra persona. Solo cuentan las prestadas **vigentes hoy**.

## Las pestañas, y qué es un NN

Cuatro pestañas: **Día**, **Noche**, **TodoTurno** y **NN**.

- **Día / Noche** — una fila por persona del cuadrante de hoy, medida en la ventana de SU turno. Antes los dos se medían contra el día operativo entero y se pisaban el uno al otro.
- **TodoTurno** — quien hoy cubre el día Y la noche del mismo coche: está doblando. Esta pestaña llevaba siempre 0/0 porque nadie la rellenaba nunca. Se mide contra la jornada entera.
- **NN** — **todo el que ha salido hoy (o rueda ahora) sin estar pintado en las celdas del cuadrante de hoy.** Sin importar qué: de vacaciones, de baja, en el banquillo o ni siquiera en la plataforma. Si BOLT lo vio rodar, aquí sale con su nombre de BOLT y su porqué (`situacion`: *Solo en BOLT · sin ficha*, *De baja en la empresa*, *Ausente*, *En plantilla · sin plaza hoy*).

Dos correcciones que explican qué es exactamente un NN:

- Antes se excluía a **toda la plantilla** (`tab.conductores`), así que el de vacaciones que sí trabajó no salía en ninguna pestaña: invisible. Ahora el filtro son solo las **celdas del cuadrante de hoy**.
- Y solo las de **hoy**, más la noche de ayer (que remata pasadas las 05:00). Antes se recorría la semana entera y quien libraba hoy pero estaba pintado otro día —y salía a hacer un doble— no aparecía en Día, ni en Noche, ni en NN: invisible otra vez.
- **La noche de ayer solo cubre lo que empezó antes de las 12:00 de hoy** (04/11/2026), que es cuando termina esa noche (noche de 12:00 a 12:00). Las plazas de hoy cubren cualquier rato de hoy. Antes la noche de ayer cubría el día entero, y el fijo de noche que trabajaba el **primer día de su libranza** no salía en Noche (no tiene plaza) ni en NN (lo daba por planificado): invisible por tercera vez. Le pasó a Haytam Ibn Taieb Zouitni el 04/11, fijo de noche del 0756MMZ (libra X y J), conectado esa tarde con su coche: el [[Inicio]] lo marcaba NN y Control no lo enseñaba. La regla es `cubiertoPorElPlan` en `cockpit.service.js`, pura y probada en `scripts/comprobar-directo.js`.

Los NN se parten en día y noche **por su hora de inicio** (desde el 06/10/2026): quien empieza antes de las 12:00 es de día y quien empieza desde las 12:00, de noche, con las ventanas del turno. Se cuenta por sesiones con `repartoTurnos.js`, así que solo sale dos veces quien hizo dos ratos de verdad, uno de cada. Hasta ese día el corte era el **reloj de las 17:00** y quien seguía rodando a esa hora salía en las dos. → [[#Las horas de cada turno (06/10/2026)]]

## La proyección: ¿va a terminar su jornada?

`proyectar()` es la cuenta que decide si hay que llamar AHORA y no mañana: lo hecho + lo que le queda de turno. Si eso no llega a las 8 h (`CONTROL_JORNADA_H`), ya no llega, siga conectado o no, y es el momento de preguntar qué ha pasado — si estuvo dos horas en el taller, eso se justifica con una J y la culpa es nuestra, no suya.

**El fallo gordo que arregló:** la proyección sumaba BOLT + lo que quedaba de turno y nada más, así que a alguien con tres horas de taller justificadas se le seguía diciendo "no terminará la jornada" y se le volvía a llamar para preguntarle lo que ya había contestado. No era el visto bueno lo que lo frenaba: **la J no entraba en la cuenta ni aprobada**.

Y no todas valen igual. Una **aprobada** es una hora; una **pendiente** es una hora *presunta* —vale para no volver a llamar, pero si la rechazan el agujero vuelve— y por eso van separadas: `soloPresunto` marca al que llega solo contando lo que nadie ha aprobado todavía, y la pantalla lo pinta en azul para que nadie lo dé por bueno antes de tiempo.

## Los avisos de la fila

`avisosDe()` genera el chip y su texto ya escrito; la pantalla solo pinta. Sustituyen a las alertas de Flota Viva, que eran del **coche** (se desconectó la baliza, rueda en descanso); estas son de la **persona** y de su jornada, que es lo que se llama por teléfono.

| Código | Cuándo salta |
|---|---|
| `espera_larga` | lleva **más de media hora seguida en espera**, conectado y sin viaje (21/12/2026, también en Barcelona; ver abajo) |
| `km_parado` | ha rodado km fuera de la app **dentro de la franja** (ver abajo) |
| `j_rechazada` | alguien miró el caso y dijo que no: esas horas vuelven a faltar, hay que volver a llamar con el motivo delante |
| `j_presunta` | llega, pero solo contando una J pendiente de aprobar |
| `no_llego` / `no_llegara` / `se_fue_pronto` | la proyección no alcanza la jornada, según si el turno ya cerró, no ha salido, sigue conectado o se desconectó antes de tiempo. Los dos últimos se leen «No terminará la jornada» (`variante: 'no_terminara'`). **No salen si tiene «No saldrá» apuntado** (abajo) |
| `rechazo_directo` | **al primero**: los rechazó él, con el dedo |
| `sin_respuesta` | dejó pasar ofertas sin contestar dentro de la franja |
| `aceptacion_baja` | ámbar, no rojo: es para mirar, no para llamar |

### Más de media hora en espera (21/12/2026)

Camilo: *«una nueva alarma tanto en Barcelona como en Madrid, que salga en rojo cuando un conductor esté más de media hora en espera»*. Es `espera_larga`, en `avisosDe`, la misma regla para las dos sedes:

- **Cuenta la espera SEGUIDA de ahora**, no la de la jornada: desde que entró en espera hasta este momento. En cuanto le entra un viaje o se va a descanso, el aviso desaparece (lo quita el ahora de la pantalla sin esperar a la carga entera).
- **De dónde sale «desde cuándo».** En Madrid, de la foto del ahora (`flotaViva/ahora.js`): con la API v2 es el `changed_at` de BOLT. En Barcelona, de `barcelona.horas.estadoAhora`, que ahora da el **principio de la racha**: BOLT repite a veces el mismo estado y un apunte repetido no reinicia la espera. Desde el mismo día, Barcelona también tiene el ahora en directo (su propio sondeo de la v2): con su lista al día, el «desde» es el `changed_at` de BOLT, como en Madrid; sin ella, los apuntes de cada 10 minutos.
- **Umbral:** 30 min (`CONTROL_ESPERA_LARGA_MIN`). **Techo:** una espera de más de 12 h no avisa: no es alguien esperando, es un dato que se ha quedado parado (en la copia local, con los datos del 11/12, salían «245 h»).
- **Cada espera pide su respuesta.** El aviso lleva `desde`, y una respuesta apuntada antes de esa hora era de otra espera: la fila vuelve a latir.
- **En el call center** se clasifica como «Operativa · Servicio · Espera extendida». **El Histórico no la copia** del cockpit (es de un momento y un día cerrado no la puede reconstruir); lo que se contestó sigue en sus llamadas.

### El filtro «No terminará la jornada» (06/10/2026)

Camilo lo pidió: un filtro que deje **solo a quien no terminará la jornada**. Es el botón **«Solo "No terminará la jornada"»**, al lado de «Solo los que no han salido», con el número del turno al lado («· 2»). Sale quien **está conectado o en descanso** y, aunque siga hasta el final de su turno, se queda corto. Es otra lista de llamadas: no la de quien no ha salido, sino la de quien salió y no le va a dar. Los dos filtros se **excluyen** (a la vez darían siempre una lista vacía), y en la pestaña NN no cuenta, porque sin plan no hay jornada que terminar.

Ese aviso comparte código con «No llegará» (`no_llegara`), que es el de quien aún no ha salido. El call center y el histórico los agrupan así, y por eso **no se cambió el código**: el aviso lleva además `variante: 'no_terminara'` (`cockpit.service.avisosDe`), y la pantalla filtra por esa marca. El 06/10/2026 por la mañana salían 2 de 62 en el turno de día.

**Quien se desconectó también es un «No terminará la jornada»** (el mismo día, Camilo, con Abdeslam Rais: 0,1 h a las 14:14 y salía «Se fue con 0,1 h», fuera del filtro). La proyección ya suma lo que le queda hasta el final de **su** turno (17:00 de día, 05:00 de noche) más lo justificado, así que ese aviso solo salta cuando ni volviendo ahora llega a las 8 h. Ahora se lee «No terminará la jornada», con «Se fue con X h…» en el detalle, y entra en el filtro. El código sigue siendo `se_fue_pronto` (el call center lo llama «Se fue antes de terminar»). Con eso, esa tarde eran 3 de 62. Quien **no ha salido** sigue con «No llegará · faltan X h» y su propio filtro.

### Las horas de cada turno (06/10/2026)

Camilo: «hay gente de día que empieza desde antes de las 5am y no cuentan algunas horas». Desde ese día:

- **Día: cuenta de 00:00 a 24:00** (`diaControl`). Quien es de día y entra a las 04:00 ya está en su turno. Ese día, a las 15:00, Iván Parra (entró a las 03:11) pasó de 6,4 h a 8,2 h, y John Jaime Posada (04:09) de 6 a 6,8 h; nueve personas de día tenían horas antes de las 05:00.
- **Noche: cuenta de 12:00 a 12:00** del día siguiente (`nocheControl`). Ya se medía desde mediodía; ahora tampoco se corta a las 05:00, así que quien remata a las 06:00 sigue en su turno.
- **Quien dobla** (TodoTurno): de 00:00 a 12:00 del día siguiente.
- **Los NN, por su hora de inicio**: antes de las 12:00, día (8:00→15:00); desde las 12:00, noche (12:30→20:00).

**Lo que NO cambia** (Camilo, el mismo día: «esa sí es un estándar»): «No terminará la jornada» y «En riesgo» siguen midiendo contra las **17:00 y las 05:00**. La proyección suma lo hecho (con las horas de antes) más lo que queda **hasta las 17:00 o las 05:00**, no hasta que cierra la ventana. Y se sigue reclamando desde las 05:00 y las 17:00: a las 03:00 no se llama a nadie de día por no estar.

La regla vive en `services/flotaViva/repartoTurnos.js` y es **la misma que Visibilidad** (las tarjetas «Turno día» y «Turno noche»). Con la foto de ese día a las 15:05, Visibilidad daba 417,5 h en el turno de día y Control 391,1 h del plan + 26 h de NN. Los rechazos y la aceptación de cada fila también van por la ventana de su turno (día 00→24, noche 12→12); la aceptación de la flota, arriba, sigue por jornada (05→05). Detalle de la regla en [[Jornada y turnos#Las horas de cada turno, por conductor (06/10/2026)]].

### El filtro «En riesgo» (06/10/2026)

A las 14:24 de ese día Camilo preguntó si solo había 3 que no terminarían. Había 3 a los que ya no les daba el tiempo, pero **otros 17 estaban parados sin sus 8 h**: desconectados o en descanso, y solo llegaban si volvían ya. Cada uno entraba solo en «No terminará la jornada» cuando lo que quedaba de turno dejaba de alcanzarle (fin del turno menos lo que le falta), entre las 14:36 y las 16:54. Pidió **un filtro aparte, «En riesgo», sin alerta: solo un filtro**.

Es el botón **«En riesgo»**, después de los otros dos, con su número («· 18»). Sale quien:

- está en el grupo «Desconectados» o «En descanso» de la lista (`grupoDe`);
- no tiene sus horas todavía: hechas + justificadas + presuntas por debajo de las 8 h;
- aún llega si vuelve ya: `proyeccion.alcanza` y el turno no ha cerrado;
- no está ya en «No terminará la jornada» ni tiene «No saldrá».

Las presuntas cuentan, como en la proyección. **No pinta ningún aviso** en la fila (ni en el servidor ni en la pantalla): solo junta a esa gente. Con el filtro puesto, dentro de cada grupo van **primero los de menos margen** (`maximo − objetivo`), que son a los que antes se les acaba el tiempo. Encendido va en ámbar, no en rojo, porque todavía no es una alerta. Los tres filtros se excluyen entre sí, y en NN no cuenta. Todo vive en `controlDirecto.ejs`; el servidor no cambió.

Para ver el reparto entero de un turno a cualquier hora, y a qué hora entrará cada uno en «No terminará», está `no-terminara-desglose.js` en «Scripts de análisis» (solo lectura).

**Los dos rechazos no son la misma falta** y hasta ahora iban en un chip común ("14 rechazos") que los sumaba. Se separaron porque se miden distinto y se llaman distinto: rechazar a dedo no está permitido nunca —ni antes ni después de ver el viaje—, así que basta uno y cuenta en toda la jornada; no responder aguanta hasta cinco y solo dentro de la franja, porque fuera está el cambio de turno y ahí que se escape alguna oferta es lo normal.

Los avisos son **de quien los provocó, no de la plaza del cuadrante**: la incidencia guarda el `conductor_uuid` del que iba al volante, así que si hoy se han cambiado el coche —pasa a diario— el aviso viaja con la persona y no se queda colgado donde lo veía quien no tuvo nada que ver. Los que no tienen dueño (nadie conectado en ese momento) se quedan a la vista en la fila del coche, y lo que aun así no se puede atribuir se cuenta aparte en `resumen.alertasSinDueno` — la cabecera decía "3 avisos" y no había forma de llegar a ellos.

## La franja de vigilancia, y por qué la columna y el aviso no cuentan lo mismo

La columna **"Km fuera"** cuenta la jornada entera (05→05), y eso incluye el relevo, donde rodar fuera de BOLT es normal: ir a por el coche, la entrega, volver a la base. **Medido el 11/09:** una conductora llevaba 39,3 km fuera en la jornada y **30,6 eran del relevo** — no había nada que preguntarle.

Por eso la **alerta** mira solo desde que abre la franja de vigilancia (08:00 o 20:00), que es cuando rodar con la app apagada o en descanso sí hay que explicarlo. El cambio de número es brutal: con la jornada entera pasaban de 20 km **22 personas**; con la franja, **6**. Y esas 6 son llamadas de verdad.

La franja la da la configuración de [[Control Alertas]] (`alertas.repo.leerConfig()` + `franjaDe()`), así que la pantalla y el WhatsApp reparten los km con la misma regla. Solo hay franja viva en la jornada en curso: mirando un día pasado no hay "ahora" que vigilar.

Los km de la franja y los "sin contestar" van en **todas** las filas de esa persona, no solo en la del turno en curso. Se probó a atarlo a la ventana del turno para no repetirlo y **se perdían cuatro de los seis casos reales**: la gente que rueda fuera de la app a esas horas suele estar donde no toca, y filtrar por turno la escondía. Repetirlo no molesta, porque la llamada se apunta por conductor y contestar una vez apaga todas sus filas a la vez.

## Coches que ruedan sin que nadie esté conectado

Al final de la lista, fuera de las pestañas y a propósito: **esto no es una persona que no ha salido, es un coche rodando sin que nadie esté conectado a él.** La pregunta tampoco es la misma: no es "a quién llamo" sino "quién lo está usando".

Es la pregunta que el sistema nunca se hacía. Un coche solo avanza su línea de estados cuando llega un apunte suyo de BOLT; si nadie se conecta con él no llega ninguno y se queda "desconectado" para siempre — rodando, porque Mapon sí lo ve. Así estuvo el **7550KYT: 56 horas y 585 km**.

Antes esos km se le colgaban al último que lo condujo aunque llevara dos días en otro coche. Ya no, y por eso hay que enseñarlos: unos kilómetros que no son de nadie significan que alguien conduce sin fichar. El corte está en `CONTROL_MIN_KM_SIN_DUENIO` (5 km por defecto).

## Lo que se apunta desde aquí

- **Llamada** (`POST /control/api/llamada`) — se escribe una sola vez, en `llamada_seguimiento`, con el `origen` que dice en qué pasada se etiquetó (`control` o `campana1|2|3`) y con la jornada que está mirando quien llama, para que caiga en la misma carta donde se apuntó. El buzón de resultados y el catálogo por tipo (seguimiento / taller / rrhh / tráfico / alerta) viven en `services/repo/llamadas.js`.
- **Justificar** (`POST /control/api/justificar-directo`) — por `conductor_id` y para la jornada en curso. La carta enseña luego "J · X h · quién", que es lo que le dice al segundo operador que no hace falta volver a llamar.

- **«No saldrá»** (`POST /control/api/no-saldra`, y `/quitar`) y **«Traza por Slack»** (`POST /control/api/traza-slack`, y `/quitar`) — ver abajo.

## «No saldrá» y «Traza por Slack» (01/10/2026)

Dos marcas de la jornada de un conductor que no son una llamada (`db/170`, `modules/Control/marcas.repo.js`). Cada fila lleva sus dos botones pequeños junto al teléfono y la J (un círculo tachado y el logo de Slack), y los mismos, con texto, al desplegarla.

**«No saldrá»** — Camilo: *«necesito los siguientes clusters cuando le dé en "No saldrá" en control (…) todos con el comentario obligatorio, eso le quitará también la alerta de "No llegará" ya que resolvimos el por qué no va a salir»*. Seis motivos, en este orden: **Error de planificación, Asuntos propios, Baja médica sin justificar, Baja médica justificada, Herramientas auxiliares, Caso específico**, y un comentario de cinco letras como mínimo. Con eso:

- `avisosDe` **no genera las alertas de horas** (`no_llego`, `no_llegara`, `se_fue_pronto`) para esa persona y jornada. Las demás (rechazos, km fuera de la app) siguen saliendo si pasan. Va en el servidor, dentro de `enDirecto`, así que el Histórico y las campañas lo ven igual que la pantalla.
- La fila se va del grupo «No han salido · hay que llamar» al de **«No saldrán · con su motivo»**, y deja de contar en «Sin salir · a llamar». Si aun así sale a trabajar, manda lo que esté haciendo; el chip del motivo se queda.
- Las **campañas** la sacan de las colas, como a un «No asistirá» (`campanas.service`, `noAsiste`).
- Al apuntar una llamada con **«No asistirá»**, la pantalla pregunta en seguida por qué no saldrá (se puede cancelar).
- El **Histórico** la enseña en la fila, tiene la vista «No saldrá», una tarjeta con el desglose por motivo, y su Excel lleva las columnas «No saldrá · motivo», «Por qué no saldrá» y «Traza por Slack» y el apartado «No saldrá, por motivo». Para eso se pidieron los motivos: poder contarlos.

**«Traza por Slack»** — *«un check para cada uno de los conductores en control, que pueda poner "Traza por slack" y pueda elegir uno de estos canales que tenemos en la empresa (menos datos, ese es privado mío)»*. Es **solo la marca**: el ERP no escribe en Slack. Los canales, con su nombre exacto (también `13-insidencias-coches-conductores`, que se escribe así en Slack), están en `CANALES_SLACK`; sin `datos`. Eran trece y el mismo día se añadió `control-de-trafico`, que luego pasó a llamarse `11-control-de-trafico` (es el 11): van del 1 al 14 sin hueco.

**Varios canales a la vez** (01/10/2026, *«que sea multi selección los canales de slack»*): la misma traza puede estar en `#9-rrhh` y en `#4-bajas-medicas`. Sigue siendo **una** marca por conductor y jornada, que ahora lleva una lista (`canales TEXT[]`, `db/171`; las tres que había pasaron a una lista de uno y la columna `canal` se fue). Se guardan en el orden del catálogo y sin repetir; el formulario usa la lista de la casa con `multiple: true`. Entre desplegar y aplicar `db/171`, `delDia` lee todavía la columna vieja como una lista de uno, y lee el «No saldrá» por separado: que falle una no borra la otra de la pantalla. Sin CHECK de lista en la base a propósito: un canal nuevo es una línea en el repositorio, no una migración.

Las dos: **una vigente por conductor y jornada** (índice único parcial). Marcar otra vez anula la anterior y escribe la nueva; quitar es anular. No se borra nada, y queda quién y cuándo. Antes de aplicar `db/170` las tablas no existen y el cockpit sale igual, sin marcas.

Un conductor puede tener tres alertas abiertas a la vez y se le llama **una** vez para preguntarle por las tres: por eso la respuesta va **por alerta**, en su propia fila de `llamada_alerta` (`db/98-llamada-por-alerta.sql`). Una sola nota para las tres no servía: al día siguiente nadie sabía qué contestó sobre cuál.

### «De baja en la empresa»: un «No saldrá» automático (19/10/2026)

Camilo, con Carlos Julio Carrera Mojica: *«le dieron de baja hoy y sale así en control»* (NO HA SALIDO, «No llegará»). Victor le dio la baja a las 09:52 con fecha de hoy, y la baja corta su plaza a esa fecha **incluida**: ese día sigue en el cuadrante. Eso se deja así —Camilo eligió *«Solo que Control no le persiga»*—, y Control lo arregla por su lado:

- Quien ese día **ya no tiene contrato vigente** (su último periodo cerró en esa fecha o antes, lo mismo que dice Plantilla) lleva un **«No saldrá» automático** con el motivo **«De baja en la empresa»**: la fecha de la baja, su motivo y quién la dio y cuándo (de la auditoría). Lo pone `marcas.repo.delDia`; si alguien apuntó un «No saldrá» a mano, manda el suyo.
- Con eso va al grupo de «No saldrán», **sin «No llegará»**, y **las campañas no le llaman**. El chip dice «De baja en la empresa» (no «No saldrá · …») y al pulsar su botón se explica en vez de ofrecer quitarlo: es su contrato, se cambia en Plantilla.
- No es un motivo que se elija: no está en el catálogo de la pantalla ni en el CHECK de `control_no_sale`. El histórico lo cuenta aparte en su desglose por motivo, solo si hay.
- Si quien está de baja **sí sale**, se ve igual que siempre (conectado, en viaje…) con el chip al lado: el mismo 19/10, Raúl Briz Martínez, de baja con fecha de hoy, había hecho 4,6 h.
- De paso salió que los dos tenían **dos plazas abiertas a la vez** (Carlos Julio en el 9511MMX y el 0802MJY; Raúl en el 1212MJY y el 3724KZS): pendiente de mirar en el planificador.

## Los avisos de Control: llegan solos (21/12/2026)

Camilo: que lleguen sin estar mirando la pantalla, en Madrid y en Barcelona (`modules/Control/avisosControl.js`). Lo que decidió:

- **«No ha salido», a la media hora de su hora**: a las 05:30 (día y todo turno) y a las 17:30 (noche), de quien siga en «No ha salido» sin «No saldrá» y sin una llamada apuntada desde que empezó su turno (`CONTROL_AVISO_NO_SALIO_MIN`, 30).
- **La espera larga** (`espera_larga`): una por cada espera, hasta que deja de estar en espera o se contesta esa alerta en la llamada.
- **En la campana, uno por conductor**, al área Control de Organización (`services/avisos.js`), con su número en la entrada «Control» del menú. **Al móvil, uno por tanda** con el total: «Madrid · día: 6 sin salir · Nuevos: …» (una tanda nueva del mismo turno sustituye a la anterior en el móvil). La espera larga va al móvil una por conductor, porque son pocas.
- **Se cierran solos**: el «no ha salido» al salir, al apuntar «No saldrá» o la llamada (con la nota de qué pasó); si acaba el turno sin nada, caduca. La espera, al acabar o al contestarse.
- **Un tipo por sede** (`control_no_salio_madrid`, `control_espera_larga_barcelona`…): el repaso cierra lo que ya no sale como pendiente, y si una sede no se pudiera leer cerraría los suyos. Con un tipo por sede, la que no se puede leer no se repasa y la otra sí. Un En directo incompleto (sin cuadrante o sin actividad) tampoco se repasa.
- **Cada 2 minutos** (`app.js`), de lo mismo que ve la pantalla: el En directo guardado de cada sede, con un dato de hasta 2 minutos. Con alguien mirando la pantalla, no se calcula nada. `CONTROL_AVISOS=off` lo apaga.

## Una lectura para todos (21/12/2026)

En directo es lo que más trabaja la base: con las horas, unas tres cuartas partes de su tiempo (pg_stat_statements, 21/12). Cada controlador con la pantalla abierta lo pedía entero cada 45 s. Ahora `control.directo()` se guarda **20 s** y, mientras se lee, quien llega espera a esa misma lectura: con cinco pantallas abiertas se calcula una vez. Lo que se apunta desde Control (llamada, «No saldrá», J, −J, Slack) lo vacía, así que quien apunta lo ve en la siguiente carga. Lo que cambia en otros módulos (una J aprobada en Justificantes, el planificador) tarda como mucho esos 20 s, menos que el refresco de la pantalla. Es lo mismo que ya hacía el Control de Barcelona.

## Lo que cuesta pintar esta pantalla

Medido el **21/09/2026**: **45 consultas**, unos **21 s de SQL sumado** que caben en **3–4 s de reloj** porque van en paralelo. O sea que **el cuello no es el orden: es el trabajo**. Reordenar no la acelera; hacer menos, sí.

Lo que se ganó ese día fue quitar un `COALESCE` de ocho filtros —**32 s de SQL → 21 s**, y la consulta de tramos de **3,7 s a 0,4 s**— sin tocar un solo número. → [[Trampas conocidas]]

> [!info] Medir aquí es difícil, y hay que saberlo
> La base la comparten la aplicación de producción y el cron de cinco minutos, así que **una sola medida no dice nada**: la misma pantalla, seis veces seguidas, dio entre 3,0 y 7,0 s. Para comparar dos versiones hay que alternarlas y mirar medianas, y para comparar dos consultas hay que congelar el reloj.

### Las cuatro ventanas, una sola lectura de los km

El cockpit necesita cuatro ventanas del mismo día —día, la noche que mide desde mediodía, la jornada entera y la noche de reloj— y eran **cuatro consultas idénticas con distintas horas**. Cada una volvía a barrer `fv_odometro` (1,5 millones de filas) y `fv_ruta`, y a resolver el corte de cada tramo otra vez.

**Lo caro no era agrupar cuatro veces —eso son mil filas—, era LEER cuatro veces.** `kmPorVentanas` lee una vez, acotado por la ventana que envuelve a todas, y a partir de ahí cada CTE lleva su `codigo`.

| | antes | ahora |
|---|---|---|
| Consultas de la pantalla | 45 | **42** |
| SQL sumado | 31,7 s | **14,6 s** |
| Las de km | 20,9 s en 4 consultas | **5,9 s en 1** |

> [!warning] La fuente se elige POR VENTANA, no una vez para todas
> Un coche puede tener odómetro suficiente en la jornada entera y no tenerlo en la franja de noche, y ahí la vara de medir cambia. Por eso `fuente` agrupa por `(codigo, unit_id)`. Fundirla en una sola elección habría cambiado números sin que se notara.

Lo demás —los minutos por situación y los efectivos— **sigue yendo por ventana a propósito**: son consultas de décimas sobre `fv_tramo`, así que fundirlas añadiría riesgo sin ganar tiempo.

Y si la pasada única falla, cada turno vuelve a preguntárselo por su cuenta: más lento, pero la pantalla sigue en pie.

> [!note] Que dan lo mismo está comprobado
> Comparadas las dos formas en **cuatro días ya cerrados** —donde `now()` no entra y el resultado es determinista— y en **2.057 filas de persona-turno**: idénticas, campo por campo, incluidos los km, la fuente, las matrículas y la primera y última hora.

> [!warning] El reloj bajó menos que el trabajo
> De 3,9 s a 3,3 s de mediana, con las vueltas entre 2,8 y 7,2 s. Lo que de verdad cambió es que la base hace **la mitad de trabajo**, y eso lo nota todo lo demás que la comparte —la ingesta de cada cinco minutos, las otras pantallas—, no solo esta.

### La mitad del tiempo no era SQL: era una fecha (03/11/2026)

Camilo: «la que más demora actualmente es control de tráfico». Medido en local con la copia de producción, en días ya cerrados: `/control/api/directo` tardaba **1,05–1,34 s** en cada llamada, y la pantalla la vuelve a pedir entera cada 45 s.

La línea de tiempo de las consultas lo dejó claro: **la última acababa a los 568 ms y la respuesta salía a los 1.129**. El medio segundo que faltaba era JavaScript, y el perfil de CPU lo puso en una sola función: `partes()` de `services/flotaViva/repartoTurnos.js`, **440 ms por carga**. Llamaba a `Intl.DateTimeFormat.formatToParts` unas veinte veces por cada tramo de trabajo desde el mediodía de la víspera —miles de tramos—, y mientras tanto **el servidor no atendía a nadie más**: ni el refresco de 10 s del ahora, ni a otro operador, ni otra pantalla. → [[Trampas conocidas]]

Dos arreglos, ninguno toca un número:

- **El desfase de Madrid, una vez por hora.** Solo cambia en horas en punto UTC, así que se le pregunta a `Intl` una vez por hora y se guarda; lo demás es aritmética con `getUTC*`. Comprobado contra `Intl` en **296.000 instantes**, los cuatro cambios de hora de 2025-2026 segundo a segundo: ni uno distinto, y **28 veces más rápido**.
- **Los km ya no esperan.** `actividadDeVariosTurnos` pedía los km de las cuatro ventanas y, *después*, los tramos de cada turno, que no los necesitan. Ahora van a la vez: esa rama baja de **500 a 365 ms**.

| Día (cerrado) | antes | ahora |
|---|---|---|
| 26/10/2026 | 1.010 ms | **539 ms** |
| 25/10/2026 (cambio de hora) | 1.150 ms | **623 ms** |
| 24/10/2026 | 1.294 ms | **722 ms** |

> [!note] Que dan lo mismo está comprobado
> `enDirecto` de los tres días, con el código de `HEAD` y con el nuevo, volcado a JSON ordenado: **idéntico** salvo los campos `segundos` (el «hace cuánto» de cada coche, que avanza lo que tarda en arrancar el segundo proceso). El 25/10 es el día del cambio de hora, la prueba más dura para la cuenta nueva.

El reparto lo usan también Visibilidad, el panel de Inicio, el Reporte de horas, el de turnos y Barcelona: todos heredan la mejora sin tocarlos. La Bitácora no, porque lee su histórico sellado.

## Una pantalla para las dos sedes (21/12/2026)

El Control de Barcelona (`/barcelona/control`, ver [[Barcelona#Control (`/barcelona/control`, 21/12/2026)]]) es **esta misma pantalla**, no una copia.

- **La pantalla pregunta a su `base`.** `controlDirecto.js` y `historial-llamadas.js` piden a `BASE + '/api/...'`, y la vista recibe `base`, `sedeNombre`, `puede` (J, −J, Slack, trazos, avisos del coche; y `historico` y `campanas`, que solo cambian lo que prometen los textos de la llamada y del «No saldrá»), `columnas` (km, aceptados), `pestanas` y `refrescoAhoraMs`. Madrid no manda nada y los valores por defecto son los de siempre: Madrid no cambia. `control-nav` admite `navBase` y `navSolo`. Una fila «Sin ficha» (Barcelona) con un aviso rojo se queda en rojo quieto y no cuenta en «Alertas sin atender»: sin ficha no se le puede apuntar respuesta, y su chip ya dice que hay que enlazar la cuenta.
- **Lo que Barcelona añade a la respuesta:** `datosDe` (de cuándo es el dato de BOLT: «Datos de BOLT de las HH:MM · hace N min»), `sinFicha` en las filas cuya cuenta no tiene ficha (sin llamada ni «No saldrá», con el chip que lo explica) y el promedio sin letra (`rendimiento.sinLetra`, que pinta `chipRend` con las horas solas).
- **`proyectar` y `avisosDe` son funciones del módulo**, exportadas y puras: el reloj y los dos umbrales les llegan por parámetro. Barcelona las llama con sus datos y la regla de «No llegará» y «No terminará la jornada» vive en un solo sitio. La traza de `enDirecto` de tres días cerrados dio lo mismo antes y después.
- **Las llamadas y el «No saldrá» llevan su sede** (db/335, columna `sede` en `llamada_seguimiento` y `control_no_sale`, `'madrid'` por defecto). Las lecturas de Madrid filtran la suya; lo que va por una persona (su historial) no se filtra. El «No saldrá» vigente es **uno por persona, jornada y sede** (`uq_no_sale_vigente_sede` sustituye a `uq_no_sale_vigente`): una ficha de Madrid con cuenta de Barcelona puede tener uno en cada Control, y marcar o quitar en uno no toca el del otro. Entre subir el código y aplicar db/335, Madrid sigue igual y Barcelona dice «Falta aplicar db/335» al apuntar.

## Ver también

[[Control]] · [[Control Alertas]] · [[Control Reportes]] · [[Flota viva]] · [[BOLT]] · [[Mapon]] · [[Jornada y turnos]] · [[Glosario]]
