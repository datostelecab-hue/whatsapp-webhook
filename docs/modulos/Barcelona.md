---
tags: [modulo, barcelona, sedes, planificador, horas, taller, plantilla, seleccion, ett, control]
ruta: /barcelona
codigo: modules/Barcelona
fecha: 2026-10-07
---

# Barcelona

Camilo, 07/10/2026: «en el login ahora va a aparecer Barcelona o Madrid». Barcelona **no necesitaba fichas ni altas**: sus conductores eran sus **cuentas de BOLT** (nombre y teléfono) y sus matrículas, los **coches de su empresa de BOLT**. Desde el 02/12/2026 (db/319) tiene **fichas y contratos**: su **Plantilla** (abajo, «La Plantilla»). Lo que necesita es:

- un **planificador**: cada conductor en una matrícula, de día o de noche; desde el 06/11/2026 (db/234), **el de Madrid**, con zonas, cuadrantes, libranzas de la plaza, correturnos como casillas del cuadrante (db/236: ninguna por defecto) y el promedio de horas de cada uno, sin letra; se exporta a Excel;
- un **reporte de horas** con la misma regla que Madrid, «No salió» cuando le tocaba y no hizo horas, y «Libra» el día que libra;
- su **Visibilidad**, con las mismas métricas que la de Madrid;
- y, desde el 04/11/2026, sus **Mantenimientos**: el taller por kilómetros de sus coches.

Las piezas de datos (de dónde salen sus horas y sus coches, y por qué van en tablas suyas) están en [[Sedes]].

## Se entra eligiendo la sede en el login

El login tiene un selector **Madrid / Barcelona** (se recuerda el último en ese navegador). La sede viaja en la cookie de sesión como el tema (`services/sesion.js`, `SEDES` y `sedeValida`), y se conserva al re-emitirla (cambiar el tema o la contraseña). Ver [[Usuarios y permisos]].

- **Madrid** es el ERP de siempre.
- **Barcelona** cae en `/barcelona` y su menú solo tiene sus pantallas: Planificador, Reporte de horas, Visibilidad, Mantenimientos, Recaudación y, desde el 02/12/2026, **Plantilla**, **Selección** y **ETT**. Desde el 21/12/2026, **Control** (con la llave de Control de Madrid) y, desde el 22/12/2026, **Call Center** (con la del Call Center de Madrid).
- En las dos, arriba del menú, **«Ir a Madrid» / «Ir a Barcelona»** cambia de sede sin volver a entrar (`POST /sede`).
- **El menú lateral es el de la PÁGINA, no el de la sesión** (11/12/2026). Lo que cuelga de `/barcelona` lleva el de Barcelona y lo demás (Inicio, Chat, Tablero y todo Madrid) el de Madrid: `sesion.sedeDeLaPagina`, en `res.locals.sedeMenu`. Antes salía de la sesión, que es una para todas las pestañas: con una pestaña en cada sede, o abriendo un enlace de la otra sede, se veía el menú equivocado. Selección y ETT ya pintaban el de su página, y por eso pasaba «a veces». La sede de la sesión solo decide adónde se cae al entrar.
- **Cualquier usuario** puede elegir Barcelona (Camilo). Por eso `/barcelona` no tiene clave en el catálogo de permisos: lo que no está en el catálogo es libre para quien está dentro.

## El planificador (`/barcelona`)

### Desde el 06/11/2026: el de Madrid con los datos de Barcelona (db/234)

Camilo, 06/11/2026: *«Vamos ahora con el planificador de Barcelona. En estos momentos no hay RRHH así que no sé quién está de alta desde qué fecha, solo nos basamos si está activo o no en BOLT, bueno, pues ahora necesito agregarle días de libranzas desde el planificador, además de agregar los promedios de cada uno como en el planificador de Madrid, sin letra ya que no nos interesa la utilización y avisos de velocidad, por el momento. Además de que ahora también se van a agregar zonas de Barcelona así como en Madrid, no sé todavía si habrá o no CT allá pero actívalo de una vez, por defecto todos deben de venir con los CT desactivados.»* Y: *«Prácticamente será el mismo diseño de Madrid, solo que la arquitectura y flujo de datos cambia ya que no tenemos lo mismo, pero está empezando de 0 para ir cogiendo forma.»*

Lo que decidió al preguntarle: las libranzas son **de la plaza** (matrícula + turno), como en Madrid; las **zonas en grupos tipo cuadrante** (la zona es del cuadrante); y el **promedio igual que el de Madrid**. El CT empezó «como en Madrid, con su bloque» (CT por coche, db/234 y db/235) y ese mismo día se rehízo: **el CT es una casilla del cuadrante** (db/236, abajo).

Es el mismo diseño y el mismo lenguaje que [[Planificacion]] (zonas, cuadrantes, «libra L M», sol y luna), sin letra. Lo que cambia es de dónde salen los datos, porque Barcelona no tiene lo mismo:

| | Madrid | Barcelona |
|---|---|---|
| Las personas | fichas, con alta, ausencias y libranza excepcional | **cuentas de BOLT** de su empresa: activa = `estado_externo = 'active'`. Desde el 23/12/2026, con las ausencias de su ficha (abajo, «Las situaciones de la persona y del coche») |
| La plaza | `plaza` + `vehiculo_id` | **la matrícula** (hay coches que solo están en BOLT) |
| El CT | por coche (`vehiculo_sin_ct`: sin fila, lleva CT) | **una casilla del cuadrante** por jornada (`sede_cuadrante_ct`): sin casilla, el cuadrante no lleva CT, que es lo de por defecto |
| Quién trabaja cada día | `f_cobertura` (SQL) | `barcelona.plan.js` (JS puro) |
| Las tablas | `base_zona`, `cuadrante`, `vehiculo_descanso`, `asignacion` | `sede_zona`, `sede_cuadrante`, `sede_coche` (el cuadrante de hoy) y `sede_coche_cuadrante` (su historial, db/237), `sede_cuadrante_ct`, `sede_descanso`, `sede_asignacion` (con `sede`); `sede_coche_ct`, solo historial |

**Todo va en tablas de la sede**, por lo de siempre ([[Sedes]]): de las tablas de Madrid beben `f_cobertura`, Control, el bot y las nóminas, y un coche o una cuenta de Barcelona saldría allí como un hueco o un NN. Madrid no cambia en nada.

### Los correturnos son casillas del cuadrante (db/236, 06/11/2026)

Camilo: *«Ahora necesito una reconstrucción. En el planificador de Barcelona, si los coches pertenecen a un cuadrante y tienen correturnos, los correturnos sí o sí van a ser una sola casilla cogiendo los coches que estén ahí, ojo, ninguna plaza se puede repetir, si el coche xxxx tiene como libranza el de día el L, no puede haber otro coche descansando de día el L ya que el correturno debe de coger las plazas que no se trabajan, por lo que no puede coger dos coches a la vez. Pero otra cosa, que se pueda agregar la casilla por jornada, tipo: Agregar CT al cuadrante, se abre con 3 opciones: día, noche, todoturno. Si se escoge día o noche no se puede elegir luego el todoturno y viceversa. Si es todoturno es una sola casilla sin logo. Si es día es una sola casilla con logo de sol. Si es noche es una sola casilla con logo de luna. Si es día y noche cada casilla con su logo. El correturno puesto tendrá como día de libranza el día que no coja ninguno de los coches en el cuadrante.»*

Lo que decidió al preguntarle: **el CT cubre a TODOS los coches del cuadrante** (desaparece «Sin correturnos» por coche; un coche sin cuadrante no lleva CT), y **si el cuadrante no tiene CT de un turno, el día que libra el fijo de ese turno el coche no sale**: no es un hueco, y en ese turno sí pueden coincidir libranzas entre coches.

- **Una casilla por jornada**: `dia` (sol), `noche` (luna) o `todoturno` (sin icono). Un cuadrante tiene ninguna, la de día, la de noche, las dos, o la todoturno sola: **nunca la todoturno junto a la de día o la de noche**. Una casilla existe aunque esté vacía y se puede quitar.
- **Qué coge** («las plazas que no se trabajan»): la de día, cada día de la semana, la plaza de día del coche del cuadrante cuyo fijo libra ese día; la de noche, igual de noche; la todoturno, las de día y las de noche juntas. Coge todos los coches del cuadrante.
- **Su libranza** son los días de la semana en que no coge ninguna plaza. Se calcula, no se escribe.
- **Ninguna plaza se repite**: dentro de lo que coge una casilla, dos plazas no libran el mismo día de la semana (en la todoturno, entre todos los fijos de día y de noche del cuadrante). Se comprueba **al poner una libranza, al meter un coche en el cuadrante y al agregar una casilla**, día a día con el plan como quedaría, desde el día de la escritura hasta lo último que puede haber escrito (`topeEscrito`: hoy + 60 días, lo más adelante que empieza una escritura, + 6, una semana entera del último estado; hasta el 10/11/2026 eran 62 días y una libranza puesta desde dentro de 60 solo se miraba tres días): lo escrito para más adelante también cuenta. Solo cuenta lo que toca la escritura: un choque que ya hubiera en otras plazas no la para. El aviso dice con qué coche y turno choca: *«El L librarían el 1111AAA (de día) y el 2222BBB (de día) en el C1, y el CT de día no puede coger dos plazas a la vez: ninguna plaza se puede repetir. Elige otro día.»* Lleva «desde el dd/mm/aaaa» solo si el choque no cae en la primera semana (viene de algo escrito para más adelante): en la primera semana «el L» ya es el próximo lunes. Sin casilla de un turno, los fijos de ese turno sí pueden librar el mismo día.
- **Si aun así hay una repetida** (la puede dejar db/236), la casilla coge la primera (el día antes que la noche y, dentro, por matrícula) y las demás quedan en hueco: una persona no lleva dos coches a la vez. El tablero la trae en `repetidas` y la casilla lo dice en rojo hasta que se cambie una de esas libranzas.
- **Una persona, en una sola casilla** a la vez, y no de fijo en un turno que se pise con lo que coge (`P.choques`: el mismo turno, **de `desde` hasta `topeEscrito`**, con el plan cargado hasta ahí; fijo de día y casilla de noche sí pueden ir juntos). No se mueve sola: se dice dónde está (*«Ana ya es CT de día del C2: una persona está en una sola casilla. Quítala antes de allí.»*). Hasta el 10/11/2026 «no doblar» miraba solo la semana desde el día de la escritura (y `asignar` cargaba solo esa semana): con una plaza fija de día escrita desde el 20/11, poner hoy a esa persona en la casilla de día dejaba que doblara el 23/11. Ahora el aviso dice desde cuándo: *«Fran ya lleva el 6666FFF los L M V S D de día desde el 01/12/2026: como CT de día del C1 tendría que coger otro coche esos días…»*.
- **Si aun así una persona dobla** (la conversión de db/236 pudo dejarlo: un CT por coche que también era fijo de otro coche en el mismo turno pasa a una casilla que coge a TODOS los coches del cuadrante), el tablero lo trae en `dobles` de la casilla (`P.doblesSemana`, con lo que vale ese día) y la casilla lo dice en rojo: *«Dobla turno: Eva también es fija del 4444DDD de día (los L M V D). Quítala de una de las dos.»*; en el Excel, en ámbar. db/237 lo avisa también (`RAISE NOTICE`) al aplicarse.

### Las reglas (`barcelona.plan.js`)

Las de Madrid (`f_cobertura` con db/203) escritas en JS, con las casillas:

- **Las libranzas son siempre de cada fijo** (`sede_descanso` con `turno` 'dia' o 'noche'). Un fijo trabaja todos los días menos los que libra su plaza.
- **El día que libra un fijo**: si el cuadrante tiene ese día una casilla que coge ese turno (la suya o la todoturno), lleva el coche su persona (**hueco** si está vacía); si no la tiene, **el coche no sale**: es lo planificado, no un hueco. Un coche sin cuadrante, igual que sin casilla.
- **Hueco** = el turno tiene que salir y nadie lo lleva: sin fijo un día que su plaza no libra, o la casilla vacía el día que le toca coger esa plaza.
- Cada turno de cada coche, en el tablero: `'trabaja'` (su fijo), `'cubre-ct'` (libra y lo coge la casilla), `'hueco'` o `'libra'` (no sale). Desde el 23/12/2026, también `'parado'` (el coche no puede salir).
- **Quien está fuera** (vacaciones, baja, permiso…) no trabaja, aunque conserve la plaza: su turno es un **hueco**. La casilla de CT solo coge libranzas, no cubre ausencias. Si quien está fuera es la persona de la casilla, hueco también.
- **Un coche parado** (taller, siniestro…) no quita el turno a sus conductores: les sigue tocando y necesitan otro coche.

`P.crear({ asignaciones, casillas, descansos, cochesCuadrante, cts, ausencias, parados })` devuelve las preguntas de un día: `cuadranteDe` (en qué cuadrante estaba un coche ese día), `descansoDe`, `libra`, `trabaja`, `casillasEn`, `cubreEl` (lo que coge una casilla ese día), `cubreSemana`, `libraCasilla`, `repetidasSemana`, `doblesSemana`, `estadoDelTurno`, `plazasRepetidas` y **`planDelDia(dia)`: quién TRABAJA ese día y dónde**, con la persona de cada casilla en la matrícula y el turno que coge ese día (una todoturno puede ir de día un día y de noche otro). Es lo que leen **todos** los que preguntan «¿a quién le tocaba?»: el tablero, el reparto de horas por turno (`barcelona.horas.planDesde`), el reporte diario, el semanal, el promedio y la Visibilidad. Así el reparto de horas por turno, el «No salió» o «Libra» del reporte y el promedio siguen saliendo bien con CT.

**Lo de antes de db/236 sigue contando para sus días** (se cerró, no se borró): el descanso común del coche (`turno` NULL) y el CT por coche (`cts`, de `sede_coche_ct`, y las plazas `rol = 'ct'` con sus `dias`). El reporte de un día viejo dice lo mismo que decía.

**La pertenencia al cuadrante tiene historial (db/237, 10/11/2026)**: `sede_coche_cuadrante`, una fila por coche y cuadrante con `desde`/`hasta`, sin solaparse (`ex_sede_coche_cuadrante_solape`). Lo que coge una casilla un día sale de los coches que estaban en su cuadrante **ESE día** (`cuadranteDe`), no de los de hoy. Hasta entonces la pertenencia era la de hoy (`sede_coche`, como `vehiculo.cuadrante_id` en Madrid) y **sacar o mover un coche reescribía el pasado**: los días ya cerrados en que la casilla lo cubrió dejaban de tenerla en `planDelDia`, las horas de su CT se iban a «Sin plaza» y el coche salía «Libra» en el reporte, la semana y la Visibilidad. Antes del primer periodo de un coche no se sabe dónde estaba: sus casillas no lo cogen.

- **Meter o sacar un coche se escribe siempre desde hoy** (`repo.cocheEnCuadrante`, en una transacción): lo que vale se cierra la víspera, lo que empezaba hoy se borra, lo escrito para más adelante se respeta (lo nuevo dura hasta su víspera) y lo que queda pegado al mismo cuadrante se junta (sacarlo y volver a meterlo el mismo día deja una sola fila).
- **`sede_coche.cuadrante_id` se queda como «el de hoy»**, por comodidad: lo escribe la misma transacción y lo leen quienes preguntan «¿dónde está hoy?» (`estructura`: meter un coche, borrar un cuadrante, `bajaCuadrante`). Para cualquier fecha manda el historial (`repo.planEntre` → `pertenencias`, también los periodos en un cuadrante ya dado de baja).
- **El tablero de un día** pinta cada coche en el cuadrante en que estaba ese día (mirando un día pasado, el coche que se movió sale donde estaba); si aquel cuadrante ya está dado de baja, en «cuadrantes libres». El Excel, igual (sale del tablero).
- **Una libranza cambiada desde un día pasado** mira las casillas de todos los cuadrantes en que estuvo el coche desde ese día (`cuadrantesDelCoche`).
- **Sin db/237** no se para nada: `pertenencias` cae a la pertenencia de hoy (con `desde` = `actualizado_at`, lo de antes) y `cocheEnCuadrante` escribe solo `sede_coche`. Al aplicarla, db/237 siembra el historial desde ahí.

### Las escrituras

Todas valen **desde el día que se mira**, como Madrid: lo vigente ese día se **cierra la víspera** (el reporte de un día viejo sigue sabiendo qué había), lo que empezaba ese mismo día **se borra** (no llegó a valer) y lo escrito para más adelante **se respeta**: lo nuevo dura hasta su víspera. Vale para las plazas (`repo.asignarEn`, como `colocar` y `liberar` de Madrid: poner a Hanss desde el 08 en una plaza que Miguel tiene escrita desde el 16 deja a Hanss del 08 al 15 y a Miguel desde el 16), las libranzas y las casillas (una casilla nueva que no puede convivir con otra ya escrita para después acaba la víspera de esa).

La fecha va de un mes atrás a dos meses adelante. **Agregar o quitar una casilla, nunca antes de hoy**: un día pasado vale como hoy (el pasado del cuadrante fue como fue y su reporte tiene que seguir cuadrando), y la pantalla lo dice. Poner a la persona de una casilla sí admite hasta un mes atrás, como una plaza. **Una fecha que no existe** (`2026-11-31`, `2026-13-01`) no se cambia por otra: *«Esa fecha no existe: elígela en el calendario.»*; sin fecha, vale desde hoy.

| Ruta (bajo `/barcelona`) | Qué hace |
|---|---|
| `GET /api/tablero?fecha=` | El tablero de ese día (la forma, abajo) |
| `POST /api/asignar` `{ matricula, turno, uuid, desde }` | Pone o quita al **fijo** de una plaza. Si ya era fijo de otra matrícula en ese turno, **se mueve**. Sin doblar con otra plaza suya del mismo turno ni con lo que coge su casilla. `rol: 'ct'` es un 400 que dice dónde está ahora el CT. |
| `POST /api/descanso` `{ matricula, turno: 'dia'\|'noche', dias, desde }` | La libranza de un fijo. Si una casilla del cuadrante coge ese turno, sin repetir plaza y sin que su persona acabe doblando. Sin días, deja de librar. Sin turno, un 400: el descanso común ya no existe. **Desde un día en que el coche aún tenía el descanso común** (antes de aplicar db/236), un 400 claro (abajo). |
| `POST /api/cuadrantes/:id/casillas` `{ jornada, desde }` | **Agrega una casilla vacía** (`dia`, `noche` o `todoturno`): una de cada jornada y la todoturno sola; sin repetir plaza en lo que cogería. |
| `POST /api/cuadrantes/:id/casillas/:jornada` `{ uuid\|null, desde }` | **Pone, cambia o vacía a la persona** de la casilla (el selector puede mandar `{ valor }`). Una cuenta activa de Barcelona, en una sola casilla y sin doblar. Cierra la fila la víspera y abre otra; dos filas pegadas de la misma persona se juntan en una. |
| `DELETE /api/cuadrantes/:id/casillas/:jornada` `{ desde }` o `?desde=` | **Quita la casilla** desde ese día (nunca antes de hoy). Lo que tenía escrito para más adelante también se va. |
| `POST /api/zonas` · `PUT /api/zonas/:id` | Crear, renombrar o retirar (`activa: false`) una zona. Nombre único en la sede, «Sin zona» reservado; no se retira con cuadrantes vivos. |
| `POST /api/cuadrantes` · `PUT` · `DELETE /api/cuadrantes/:id` | Crear (con **el siguiente número libre** de la sede), cambiar zona o nombre, dar de baja (solo sin coches y sin casillas de hoy en adelante). |
| `POST /api/cuadrantes/:id/coche` `{ matricula, quitar?, fecha? }` | Meter o sacar un coche, **desde hoy** (con historial, db/237: lo de antes se cierra la víspera). Al meterlo, sus plazas pasan a las que cogen las casillas del cuadrante: sin repetir plaza **de hoy en adelante** y sin que nadie doble. `fecha` es solo el día del tablero que vuelve. |
| `POST /api/ct` · `POST /api/cuadrantes/:id/ct` | Lo de antes (CT por coche y CT del cuadrante coche a coche): un 400 que dice *«Los correturnos ya no van por coche: son casillas del cuadrante (día, noche o todoturno). Usa «+ CT» en la cabecera del cuadrante…»*, para quien tenga abierta la pantalla de antes. |
| `POST /api/coche/estado` `{ matricula, estado, fecha? }` | **La situación del coche, desde hoy** (23/12/2026): `operativo`, `X` (taller), `S` (siniestro), `P` (policía) o `E` (emergencia). `fecha` es solo el tablero que vuelve. |
| `GET /planificador/excel?fecha=&zona=&q=` | **El planificador de ese día en Excel**, con la zona y el buscador (abajo). |

Las escrituras devuelven `{ tablero }` del día desde el que valen (y lo propio de cada una: `movidaDe`, `cambio`, `casilla`, `cuadrante`, `zona`). Las de zonas y cuadrantes no tienen día: devuelven el tablero solo si se manda `fecha` (en el cuerpo o en `?fecha=`); si no, la pantalla vuelve a pedir el del día que mira.

**Debajo de la pantalla, la base**: un fijo por coche y turno y una plaza fija por persona y turno (db/234); los descansos sin solaparse; y, desde db/236, `sede_cuadrante_ct` con sus exclusiones: **una casilla de cada jornada a la vez y la todoturno sola** (`ex_sede_cuadrante_ct_solape`, la técnica de db/203 con `int4range`: la de día ocupa el 1, la de noche el 2, la todoturno los dos) y **una persona en una sola casilla a la vez** (`ex_sede_cuadrante_ct_persona`). Lo de antes es solo historial: dos disparadores (`tg_sede_asignacion_sin_ct`, `tg_sede_coche_ct_historico`) no dejan entrar plazas de CT por coche ni periodos con CT nuevos, y lo que ya hay solo se puede acortar. «Ninguna plaza se repite» lo mira el servicio: depende de los descansos de todos los coches del cuadrante, día a día, y eso un CHECK no lo ve. Si una escritura se cuela, `traducir` lo dice para la pantalla en vez del error de PostgreSQL (también el solape de libranzas, `ex_sede_desc_solape`, y el de la pertenencia, `ex_sede_coche_cuadrante_solape`).

**Corregir una libranza desde antes de db/236** (revisión del 10/11/2026). db/236 cerró el descanso común de cada coche (`turno` NULL) la víspera del día en que se aplicó y abrió uno de día y otro de noche desde ese día. Como una libranza se puede poner hasta un mes atrás, ponerla desde antes de ese día pisaba el común: la base lo paraba (23P01, `ex_sede_desc_solape`) y la pantalla decía «recarga el tablero y vuelve a probar», que no arreglaba nada. **Se rechaza con un aviso claro, sin partir el común**: *«Hasta el 09/11/2026 el 1111AAA tenía el descanso común del coche (S D), de cuando los correturnos iban por coche, y esos días no se cambian desde aquí. Pon la libranza desde el 10/11/2026.»* Por qué no partirlo: en esos días el coche llevaba CT por coche, que cubría justo los días del común; si el fijo librara otros, aquel CT doblaría o dejaría un hueco en días ya cerrados, y sus filas ya no se pueden tocar (db/236 solo deja acortarlas). Es una ventana de como mucho un mes tras aplicar db/236.

### db/236: qué convierte

db/234 y db/235 pueden estar aplicadas en producción: no se tocan. db/236 convierte lo que haya **desde el día en que se aplica** (en Madrid) y deja lo de antes como historial, cerrado la víspera y sin borrar ninguna tabla. Se aplica por el corredor de Migraciones; se puede pasar dos veces.

- **Las casillas**: cada cuadrante vivo con algún coche con CT por coche de hoy en adelante recibe **una casilla de día y una de noche** (con el bloque, ese coche salía siempre en los dos turnos: si nadie era CT de un turno, aquello era un hueco y lo sigue siendo, con la casilla vacía). Desde hoy (o desde que empezaba su CT), hasta que acababa (sin fin si algún coche lo llevaba sin fin). La persona es la que era CT de ese turno en sus coches; si eran varias, la que vale hoy y la más reciente, y se avisa. Si esa persona ya está en otra casilla, esta queda vacía, y se avisa.
- **Las plazas `rol = 'ct'` y los periodos de `sede_coche_ct`**: se cierran la víspera; los que empezaban más adelante se borran (no llegaron a valer).
- **El descanso común** (`turno` NULL) pasa a uno de día y otro de noche con los mismos días.
- **Avisa** (`RAISE NOTICE`) del CT de coches que no están en ningún cuadrante (se quita: un coche sin cuadrante no lleva CT) y de las **plazas que quedan repetidas** (no las arregla: es decisión de quien planifica), y acaba con los recuentos.
- Quita el disparador de db/235 y pone los dos de historial. Comenta `sede_coche_ct`, `rol` y `turno` NULL como «histórico».
- **Hasta aplicarla**, el tablero devuelve `{ faltaMigracion: 'db/236' }`: la pantalla lo dice y no deja escribir ni exportar (una escritura en ese rato daría un 500 con el error de la base). El reporte, la semana y la Visibilidad siguen saliendo con lo de antes (`planParaHoras` con `casillas: false`).

Se probó el 10/11/2026 contra la copia local **dentro de una transacción con ROLLBACK**, con CT por coche creado en la misma transacción: la conversión (dos pasadas), sus avisos, las exclusiones y los disparadores; y, de punta a punta, **la pantalla de verdad** (en un `vm`, con `api.js`) escribiendo por HTTP al controlador de verdad: agregar, poner, cambiar, vaciar y quitar casillas, la libranza que repetiría plaza, la plaza repetida que deja la conversión, quitar mirando un día pasado y el Excel que baja, leído celda a celda.

### db/237: el historial de la pertenencia (10/11/2026)

- **`sede_coche_cuadrante`** (id, sede, matricula, cuadrante_id, desde, hasta, creado/cerrado por y cuándo), con `ex_sede_coche_cuadrante_solape` (un coche en un solo cuadrante a la vez). No se toca db/236 (su huella la daría por modificada).
- **La siembra**: cada coche que hoy está en un cuadrante vivo, desde el día en que entró (`sede_coche.actualizado_at` en Madrid: la fecha que usaba el código hasta ahora). Solo los que aún no tienen ninguna fila: se puede pasar dos veces.
- Comenta `sede_coche` como «el de hoy, copia de comodidad del historial».
- **Avisa** (`RAISE NOTICE`) de las personas de una casilla que doblan con una plaza fija suya del mismo turno (lo que pudo dejar db/236 y db/236 ya no puede decir), con el cuadrante, la plaza y los días; no lo arregla (es decisión de quien planifica): el tablero lo enseña en la casilla.
- Se probó el 10/11/2026 en la copia local **dentro de una transacción con ROLLBACK** (con coches, cuadrantes, una casilla y una fija de prueba creados en ella): la siembra (dos pasadas), el aviso del doble turno, la exclusión, `repo.cocheEnCuadrante` de verdad (sacar, meter, volver el mismo día, mover, lo escrito para después), `repo.planEntre` leyendo el historial y, sin la tabla, cayendo a la pertenencia de hoy; y el choque de una libranza desde antes del común de db/236 en la base.

### La forma del tablero (el contrato con la pantalla)

```js
{ fecha, hoy,
  zonas: [{ id, nombre, cuadrantes, coches }],                    // las vivas, por nombre
  cuadrantes: [{ id, numero, nombre, zonaId, zona, coches: ['MAT'],
    casillas: [{ jornada: 'dia'|'noche'|'todoturno', desde, hasta,
      persona: persona|null,                     // con su promedio; null = vacía
      cubre: [{ dia: 1..7, matricula, turno }],  // lo que coge cada día de la semana
      libra: [1..7],                             // los días que no coge nada
      hoy: { matricula, turno }|null,            // lo que coge ese día, esté vacía o no
      repetidas: [{ dia, plazas: [{ matricula, turno }] }],      // no debería haber
      dobles: [{ matricula, turno, dias: [1..7] }] }],           // ni esto: su persona, fija de otro coche esos días
    puedeAgregar: { dia, noche, todoturno } }],                   // lo que admite «+ CT»
  coches: [{ matricula, modelo, enBolt, enErp, activo, estadoBolt, cuadranteId,   // el cuadrante de ESE día (db/237)
             descansoTurno: { dia: [1..7], noche: [1..7] },
             plazas: { fijoDia: persona|null, fijoNoche: persona|null },
             parado: { estado, etiqueta, desde, hasta }|null,     // su situación, si no puede salir
             turnos: { dia: 'trabaja'|'cubre-ct'|'hueco'|'libra'|'parado', noche } }],
  conductores: [persona + plazas],                                // los activos en BOLT
  sinPlaza: [persona + plazas],                                   // activos sin plaza ni casilla ese día
  cambios: [{ motivo: 'coche'|'persona'|'baja', uuid, nombre, rol, matricula, turno, cuadrante,
              por: { estado, etiqueta, desde, hasta },            // qué pasa y hasta cuándo
              libres: ['MAT'] }],                                 // con el coche parado: dónde cabe su fijo
  cambiosProximos: [lo mismo + { fecha, dias }],                  // en los 7 días siguientes, el primero y cuántos
  resumen: { coches, turnos, cubiertos, huecos, libran, sinPlaza, casillas, parados, cambios } }
// persona: { uuid, nombre, telefono, activa, desde, hasta, rol, dias, libraHoy, trabajaHoy, promedio,
//            ausencia: { estado, etiqueta, desde, hasta }|null, bajaEl: su último día si ya no tiene contrato }
// plazas[]: { matricula, turno, rol: 'fijo', desde, hasta, libraHoy, trabajaHoy }
//         o { matricula|null, turno|null, rol: 'ct', cuadranteId, cuadrante, jornada, dias, desde, hasta, libraHoy, trabajaHoy }
```

- **Los coches** salen de dos sitios: los de la empresa de BOLT de Barcelona y los de **Vehículos con sede Barcelona** que no están de baja (`barcelona.repo.coches`). Camilo, 07/10/2026: hay coches de Barcelona que aún no están dados de alta en BOLT (la 3035LTX) y hay que poder planificarlos. Si BOLT conoce el coche, manda BOLT: activo, se ofrece; desactivado, solo sale si alguien lo lleva o está en un cuadrante, atenuado. Si solo está en Vehículos, se ofrece con el aviso «No está dado de alta en BOLT». Una matrícula que ya no es de la sede pero sigue en una plaza o en un cuadrante sale («ya no es de la sede») para poder vaciarla.
- **Las cifras**, de los coches que se pueden planificar: `turnos` son los que tienen que salir ese día (`cubiertos` + `huecos`); `cubiertos`, los que lleva su fijo o coge una casilla; `libran`, los que no salen porque libra el fijo y no hay casilla que los coja (no son huecos); `casillas`, las casillas de CT de ese día.
- `sinPlaza`: los activos sin plaza de fijo ni casilla ese día. Quien libra, o la casilla que ese día no coge nada, tiene plaza.
- La plaza de una casilla en `plazas[]` lleva la matrícula y el turno que coge ese día (null el día que libra).
- **Un 42703 (no existe la columna) solo es «falta la migración» si `queFalta()` lo confirma**, y eso lo pregunta solo `migracionQueFalta` (el tablero y `planParaHoras`). `repo.faltaMigracion` es solo el 42P01: el reporte, la semana y la Visibilidad lo usan sin preguntar más, y con el 42703 dentro se tragaban una columna mal escrita como «falta la migración» (o como 0 €).

### La pantalla

`public/assets/js/vistas/Barcelona/barcelona-planificador.js` pinta el tablero tal cual llega (las reglas son del servidor) y pide los cambios:

- **Descanso**: siempre los dos botones de cada coche, sol y luna («libra L M» / «no libra»).
- **Las casillas**: en la tabla del cuadrante, después de Fijo día y Fijo noche, **una columna por casilla con UNA celda que ocupa todas las filas del cuadrante** («una sola casilla cogiendo los coches que estén ahí»). Cabecera «☀ CT día», «☾ CT noche» o «CT todoturno» (sin icono). Dentro: la persona (nombre, chip del promedio, teléfono, «desde dd/mm»), «cubre L 1111AAA · M 2222BBB…» (en la todoturno, cada plaza con su sol o su luna; la de ese día, resaltada), «libra V S D», la plaza repetida en rojo si la hay, el doble turno de su persona en rojo si lo hay («Dobla turno: …», `dobles`), el estado del día («cubre hoy 1111AAA de día», «libra hoy» o, vacía, «hueco hoy · 1111AAA de día» en rojo) y «quitar la casilla». Vacía: «+ Asignar».
- **«+ CT»** en la cabecera del cuadrante («Agregar CT al cuadrante»): un formulario con «Qué casilla» y «Desde» (como pronto hoy). Ofrece solo lo que admite `puedeAgregar` y dice debajo por qué no lo demás («no va junto a la de día», «ya tiene la todoturno»…). Con día y noche, o con la todoturno, el botón no sale. La casilla nace vacía; la persona se pone pulsándola.
- **Quitar una casilla** pide confirmación y dice quién sale. Mirando un día pasado, dice que se quita **desde hoy** (hasta ayer sigue como estaba y los reportes no cambian) y la pide desde hoy.
- **Los fijos**, cómo está su turno ese día: «libra hoy · lo cubre el CT» (con la casilla), «libra hoy · hueco» (casilla vacía), «libra hoy» (sin casilla de ese turno: el coche no sale), «hueco hoy» (sin fijo) y «no sale · coche desactivado» (un coche desactivado en BOLT no es un hueco rojo, ni en las tarjetas de zona ni en la cifra de Huecos). Mirando otro día, «el S 08/11» en vez de «hoy».
- La ayuda de la libranza de un fijo dice lo que la casilla ya coge (esos días no puede librar ese fijo), y el selector de personas dice dónde está cada una («fijo de día en 1111AAA», «CT de noche del C1»).
- Un cuadrante sin casillas lleva «sin CT» en la cabecera. Uno sin coches pero con casilla se pinta con la fila «Cuadrante vacío» y la casilla, para poder asignarla o quitarla.
- **El buscador**: si coincide con la persona de una casilla, sale su cuadrante con todos sus coches (la casilla los coge a todos).
- **«+ Coche» y «Meter en un cuadrante» mandan el día que se mira** (`fecha`), para que el tablero que vuelve sea ese. Con casillas, la nota dice lo que ya cogen.
- **La ayuda del chip del promedio** dice la regla de verdad: un día con horas cuenta siempre, tuviera plaza o no; no cuentan las libranzas ni los días sin plaza sin horas; el del mes anterior es de ese mes entero.
- **Fuera desde db/236**: el interruptor «Sin correturnos» y el CT de cada fila, el botón del bloque común, las columnas «CT día / CT noche» por coche, el aviso «Este coche no tiene correturnos…», los chips de CT de la cabecera y **«Imprimir»** con todo lo de impresión (`@media print`, `data-solo-imprimir`, la cabecera de papel).

### Exportar a Excel (06/11/2026)

Camilo: *«Arregla de una vez la impresión del planificador, perdona, no era imprimir sino exportar en excel … de una vez actualiza el excel y elimina lo de "imprimir", no necesitamos eso en PDF sino en excel.»* «Exportar Excel» (donde estaba «Imprimir») baja lo que se está viendo: el día, la zona abierta y lo que deja el buscador.

- **La ruta**: `GET /barcelona/planificador/excel?fecha=AAAA-MM-DD&zona=&q=` (`barcelona.service.planificadorExcel` arma el tablero del día y se lo da a `barcelona.planificador.excel.generar({ tablero, zona, q, ahora })`). Se llama **«Planificador Barcelona dd-mm-aaaa.xlsx»**, como los reportes de Barcelona («Horas Barcelona …»). La pantalla lo baja con fetch y blob: un error (o la sesión caducada) sale en un aviso, sin dejar la pantalla.
- **La hoja «Planificador»**, A4 apaisada a una página de ancho, con la banda de la casa (logo, «PLANIFICADOR · BARCELONA · <día largo>», la zona o «Todas las zonas», las cifras y «Exportado el dd/mm/aaaa a las hh:mm»), una línea de leyenda y el pie con el día y «Página X de Y».
- **Por zona**, un título; **por cuadrante**, «C1 · Nombre · Zona» y su tabla: **Matrícula** (con modelo y avisos), **Descanso** («☀ libra L M» / «☾ libra V»), **☀ Fijo día**, **☾ Fijo noche** (nombre, teléfono, promedio, «libra …», «desde dd/mm») y **una columna por casilla, con la celda combinada en todas las filas del cuadrante** (persona, cubre, libra, desde). Se reservan tantas columnas de CT como pida el cuadrante que más pide; la todoturno ocupa dos, combinadas. Las celdas de la gente van en blanco (23/11/2026). **Sin el estado del día** (18/12/2026, Camilo: *«lo de librar hoy, lo de que está cubriendo hoy, que libra hoy, que eso es un hueco, no me importa. Quita eso»*): ni «libra hoy», ni «cubre hoy», ni huecos, ni las cifras de turnos cubiertos, huecos y «libran» en la banda y en las zonas. La pantalla sí los sigue enseñando. Como en Excel no hay ayuda al pasar el ratón: el desglose del promedio en la nota de la celda, y la plaza repetida y el doble turno de la persona de la casilla en ámbar («ojo: Eva también es fija del 4444DDD de día los L M V D: dobla turno»).
- Luego **«Cuadrantes libres»** (los coches sin cuadrante, sin casillas) y al final **«Sin plaza»** (nombre, teléfono, promedio).
- **Filtra igual que la pantalla** (`filtrar`, copia de `pintarCuadrantes`: si cambia uno, cambia el otro). `zona`: el id de la zona (o su nombre como va en la dirección, `eixample`); **`libres`** es la tarjeta «Sin zona» (los cuadrantes sin zona **y** los coches sin cuadrante; `sin` y `sin-zona` valen igual); vacío o una que no existe, todas. `q`: sin tildes y en minúsculas, sobre la matrícula, el modelo y el nombre o teléfono de los fijos; si coincide la persona de una casilla, sale su cuadrante entero; un cuadrante sin nada que coincida no sale; «Sin plaza» no se filtra nunca. Las cifras de la banda: sin zona, las del `resumen` del servidor; con zona, las de sus coches activos.

### El promedio (igual que Madrid, sin letra)

`barcelona.horas.promedios`, la regla de la casa ([[Promedio de horas]]): **horas ÷ (días que salió + ausencias a 0 h)**, a un decimal.

- **El periodo**: el mes corrido, del día 1 a ayer. Un día no está cerrado hasta las 12:00 del siguiente (acaba su noche): hasta entonces no cuenta.
- **Las horas de un día**: lo trabajado ese día, su turno de día más su turno de noche (viaje + espera), como la semana.
- **Salió**: un día cerrado con horas, **tuviera plaza o no**. **Ausencia**: un día cerrado en el que tenía una plaza que **trabajaba** ese día y no hizo nada. **No cuentan** las libranzas, los días sin plaza sin horas ni los de antes de su primera plaza. Desde el 23/12/2026 tampoco cuentan los días en que está de vacaciones, de baja o de permiso, ni los que tenía el coche parado.
- **Mínimo, 5 días que salió**. Los primeros días del mes (el mes lleva menos de 5 días **cerrados**) se da **el del mes anterior** si llega a 5, rotulado, como la letra del mes cerrado de Madrid (db/175). Si no, **N/E** con el motivo («salió menos de 5 días en el mes (3)»). Se cuentan los cerrados y no los del calendario: el día 6 antes de las 12:00 el 05 aún no ha cerrado, el mes lleva cuatro y nadie puede llegar a cinco. Contando el calendario, toda Barcelona salía en N/E el día 6 de 00:00 a 12:00, también quien había salido todos los días (`periodosDelPromedio(hoy, ahoraMs)`).
- Cada persona lleva `{ horas, total, salio, ausencias, media, periodo, etiqueta, mesAnterior, ne }`: `horas` es el promedio, `total` las horas del periodo y `media` la de los días que salió (el detalle de la ayuda).
- **Al vuelo**, con tres minutos de memoria (`promediosGuardados`): Barcelona es pequeña. Con los datos reales de octubre (copia local, 19.232 apuntes) sale en 175 ms. Una escritura en un día ya pasado lo vuelve a calcular.

### Las situaciones de la persona y del coche (23/12/2026)

Camilo: *«Agrega las situaciones en Barcelona de los conductores en su ficha, los mismos que hay en Madrid»* y *«las situaciones de los coches también, que se vea en el planificador de Barcelona la situación del coche y que avise si hay que cambiar conductores»*. No hay tablas nuevas ni migración: se escribe donde ya se escribía en Madrid.

- **La persona**: `conductor_estado_hist`, desde su ficha (abajo, en «La Plantilla»). `repo.planEntre` la trae por cuenta de BOLT (`ausencias`). Una cuenta sin ficha enlazada no puede tener situación.
- **El coche**: `vehiculo_estado_hist`, el historial de [[Vehiculos]]. En Barcelona los coches viven en «Baja» (`B`) porque los demás estados operativos salen en el cuadrante de Madrid: **ahí `B` sin fecha de baja es «Operativo»**, y al volver a operativo se escribe `B`. Está parado con cualquier estado no operativo que no sea ese. Un coche que solo está en BOLT no tiene situación hasta darlo de alta en Vehículos.
- **Desde el planificador**: la etiqueta bajo la matrícula («Operativo», «En taller · desde 23/12») es un botón. Vale desde hoy.
- **«Hay que cambiar conductores»**, encima de las zonas (oculto si no hay nada):
  - *coche*: a quien le toca salir ese día y tiene el coche parado, con las matrículas que tienen esa plaza libre. «Ponerle otro coche» lo mueve;
  - *persona*: quien está fuera y nadie lleva su turno. «Cambiar conductor» abre la plaza;
  - *baja*: quien ya no tiene contrato y sigue en una plaza;
  - debajo, **los 7 días siguientes** (`DIAS_AVISO`), una línea por persona y plaza con el primer día. De un día pasado no se avisa.
- **Quién lo respeta**: el tablero, su Excel, el reporte y la semana («Vacaciones», «Baja médica», «Coche parado» en vez de «No salió»; si trabajó, mandan sus horas), el promedio, la Visibilidad, el Control (quien está fuera no tiene fila, y si trabaja sale en NN diciéndolo; a quien tiene el coche parado se le ve al lado de la matrícula), el Histórico y el asistente de IA.

Pruebas: `test/barcelona-situaciones.test.js` y `test/barcelona-coches-situacion.test.js`.

### Lo que NO se ha hecho todavía

La libranza excepcional como día suelto en el tablero (se pone en la ficha, como en Madrid), los eventos y el CT2, las vacantes y «Ver mis turnos» del bot para Barcelona. Son los siguientes pasos.

### Antes: fijo hasta que se cambie, sin libranzas (07/10/2026)

Una fila por matrícula y dos plazas, día y noche, **fijas hasta que se cambie** (lo eligió Camilo frente a planificar día a día). Un cambio no borra el pasado. Si eliges a alguien que ya estaba en otra matrícula del mismo turno, **se mueve**. Todo eso sigue igual; db/234 lo amplía.

## El reporte de horas (`/barcelona/reportes`)

Solo descargable, como los reportes de Madrid ([[Control Reportes]]): se eligen las fechas (hasta **31 días**; atajos Ayer, Últimos 7 días y Este mes) y baja un Excel con tres pestañas:

- **Por día**: una fila por día y plaza con conductor. Sus horas en **su turno**, viaje y espera, el coche de BOLT en que trabajó y si salió. Las horas llevan los colores del reporte de Madrid (verde desde 7,6 h, amarillo de 6,4 a 7,5, rojo menos).
- **Por conductor**: su **turno asignado y la matrícula** de su plaza, los días que le tocaba, los que salió y los que no, sus horas y la media de los días que salió. Arriba, quien más días no salió.
- **Sin plaza**: quien trabajó un día sin trabajar en ninguna plaza: sin plaza ese día, o en su día de libranza (columna «Por qué»: «Libraba (1111AAA)»).

En «Por conductor» va también **Libró** (los días que libró, que no son días que le tocaran).

**La regla de las horas es la de Madrid, no una copia**: `repartoTurnos.repartir` ([[Jornada y turnos]]) con el plan del planificador de Barcelona. Quien tiene plaza de **día** cuenta de 00:00 a 24:00; quien la tiene de **noche**, de 12:00 a 12:00 del día siguiente (Camilo: «de 00:00 a 23:59… desde las 12 PM hasta el día Y hasta las 12 PM»). Quien trabaja sin plaza va por su hora de inicio, como los NN. Cuenta el trabajo (viaje y espera), no el descanso; el catálogo de estados es el de Madrid (`fv_estado_bolt`).

**Los estados de cada plaza:**

| Estado | Cuándo |
|---|---|
| Salió | hizo algo en la ventana de su turno y la ventana ya cerró |
| Salió · en curso | ha hecho algo y su ventana sigue abierta |
| Aún no ha salido | su ventana está abierta y no ha hecho nada todavía |
| Por empezar | su ventana no ha empezado |
| **No salió** | le tocaba trabajar y no hizo ni un minuto en su ventana, ya cerrada |
| **Vacaciones, Baja médica…** | estaba fuera según su ficha y no trabajó (23/12/2026). No cuenta como «No salió» |
| **Coche parado** | le tocaba, su coche estaba en taller, siniestro… y no trabajó con otro (23/12/2026). No cuenta como «No salió» |
| **Libra** | era su día de libranza (db/234): no le tocaba, y no cuenta como «No salió». Si trabajó, se dice en las observaciones: si ese día trabajaba en otra plaza suya (la coge su casilla de CT en otro coche, o hace su turno de noche), sus horas van en la fila de esa plaza (*«Libraba; ese día trabajó en 2222BBB (CT)»*); si no tenía otra, van en «Sin plaza», por su hora de inicio |

**A quién le tocaba lo dice el plan del día** (`barcelona.plan.planDelDia`), no la asignación en crudo: el fijo que libra sale «Libra»; **la persona de una casilla de CT sale solo los días que coge una plaza**, en esa matrícula y ese turno (y con «· CT» en el turno); el día que no coge nada, libra y no sale. Hasta el 06/11/2026 Barcelona no tenía libranzas y todo el que tenía plaza tenía que salir.

En las observaciones se dice si trabajó **en otro coche** que el de su plaza, y lo que hizo **fuera de su turno** ese día (no se suma a su plaza).

### Utilización y viajes sin coger (10/11/2026)

Camilo: *«agrega al reporte de Barcelona el total de utilización de la jornada del conductor y el total de viajes rechazados a dedo y rechazados por no contestar separados»*. Las tres pestañas llevan tres columnas más, y el subtítulo de «Por día» los totales del periodo:

- **Utilización** = viaje / (viaje + espera), en %. Es la definición de la casa ([[Calificacion de conductores]], el BI y la nómina variable). Sin horas va vacía, no a 0 %: no hay nada que medir. En «Por conductor» se calcula con el tiempo de todos sus turnos con plaza del periodo, no como media de los días: pesa más el día que más trabajó.
- **A dedo** = `driver_rejected`: el viaje lo rechazó él. Va en rojo, porque rechazar no está permitido a ninguna hora ([[Control Alertas]]).
- **Sin contestar** = `driver_did_not_respond`: se le ofreció y no contestó.

Los rechazos salen de `sede_bolt_order` (db/182, `repo.rechazosEntre`). **Cada uno cae en el turno al que pertenece**, con la misma etiqueta con la que se reparten las horas (`repartoTurnos.etiquetaPlan`, o la hora si no tenía plaza). Así no se cuentan dos veces de 12:00 a 24:00, donde se pisan la noche y el día. Por eso el total de los dos días naturales que da la base no coincide con el del reporte: la noche del último día llega hasta las 12:00 del siguiente.

Hay tres casos que el reporte resuelve así:

| Caso | Dónde va |
|---|---|
| El de noche que se conecta por la mañana y rechaza | En su fila, como sus horas «fuera de su turno», con una observación |
| Rechazos en un día de libranza | Con sus horas: en su otra plaza de ese día o en «Sin plaza» (la fila «Libra» va a cero) |
| Quien no hizo ni un minuto pero tuvo ofertas | Fila de 0 h en «Sin plaza» (sin contar como «trabajó sin plaza») |

**Los totales de arriba cuadran con la suma de las filas.** Comprobado con la copia local del 20 y el 21/10: 78 a dedo, 183 sin contestar y 74,7 % de utilización.

**De los apuntes a las horas** (`barcelona.horas.js`). BOLT apunta cambios: cada apunte dura hasta el siguiente del mismo conductor. Dos en el mismo segundo se desempatan como en Madrid (`desempate.js`). Para saber cómo estaba cada uno al empezar la ventana se lee un día más de apuntes por detrás. Y **un estado de trabajo no dura más de 6 h sin otro apunte** (`BARCELONA_TOPE_ESTADO_H`): si el móvil se apaga en espera, BOLT no avisa y la espera duraría días. Con los datos reales del 04 al 07/10 (1.704 apuntes, 1.368 ratos de trabajo) el rato más largo fue de 3 h: el tope no recorta nada normal.

## Las horas semanales (en `/barcelona/reportes`)

Camilo, 07/10/2026: *«las horas semanales también en los reportes de Barcelona, solo de conductores, semanal de horas efectivas en BOLT; también se podrá la semana cursante»*.

- **Un Excel por semana**: cada conductor, de lunes a domingo, con sus horas efectivas en BOLT, el total, los días que trabajó y la media de esos días. Va de menor a mayor, así que arriba queda quien menos ha hecho, como la semanal de Madrid.
- **El turno asignado va al lado del nombre** (Camilo, 07/10: *«faltó la columna del turno asignado»*): columnas **Turno** (Día / Noche) y **Matrícula** detrás del teléfono. Si en la semana cambió de turno o de coche salen los dos («Día / Noche», «1111AAA, 2222BBB»); quien no tuvo plaza ningún día pone **Sin plaza**. Sale de las plazas de cada día (`plazasDistintas` en `barcelona.horas.js`), no de la de hoy.
- **Las horas de un día** son las de su turno de día más las de su turno de noche, con la misma regla que el reporte diario (`barcelona.horas.semana`). Un día no se cierra hasta las 12:00 del siguiente.
- **Salen** las cuentas activas de BOLT Barcelona y cualquiera que haya trabajado esa semana. Las que ya no están activas llevan «(ya no activa en BOLT)».
- **Cada día lleva su nota** con cuánto fue de día y cuánto de noche y en qué plaza estaba (o «Sin plaza»). Un **0 en rojo** significa que le tocaba trabajar y no salió; una **L** en gris, que libraba.
- **La semana en curso** también se puede sacar. Los días que aún no han terminado van en azul y los que faltan, en blanco.
- **La semana se elige con el calendario de la casa** (`js-fecha`): cualquier día vale por su semana. Debajo se dice cuál es, y hay atajos para «Esta semana» y «La pasada».

### Utilización y la pestaña «Por coche» (10/11/2026)

Camilo: *«en el reporte semanal de Barcelona también agrega la utilización semanal del conductor y haz otra pestaña por coche, cuántas horas hizo cada coche en la semana»*.

- **Utilización** de cada conductor: viaje / (viaje + espera) de toda su semana, con el tiempo de la semana entera. No es la media de los días: pesa más el día que más trabajó. Sin horas, va vacía (no a 0 %). En la cabecera va la de todos.
- **Por coche**: una fila por coche con las horas de cada día, el total, los días con horas, la media, la utilización y quién lo llevó, con cuántas horas cada uno.
  - Son las mismas horas que las de los conductores, repartidas por el coche en que se hicieron. Cada rato de BOLT lleva su coche, y va al día del turno de quien lo llevaba (`cochesDeLaSemana` en `barcelona.horas.js`). Por eso la suma de los coches es la de los conductores.
  - Salen todos los coches de la sede, también los parados, con un 0 en rojo los días cerrados. Lo que BOLT no dice en qué coche fue sale como «Sin coche».
  - Va de menor a mayor, como la de conductores.
- Con la semana del 19/10 de la copia local: 1.101,1 h de los conductores y 1.101,2 h de los coches (el redondeo), 78 % de utilización, y 14 de 22 coches con horas.

Con datos reales (07/10), la semana del 28/09 da 565,6 h entre 26 conductores, 19 de ellos con horas. **La historia de Barcelona empieza el 30/09 a mediodía**, los 7 días que trajo la ingesta al aplicar db/181: por eso ese lunes y ese martes salen a cero.

## La Visibilidad (`/barcelona/visibilidad`)

Camilo: «con las mismas métricas». Por eso **es la misma pantalla y son las mismas cuentas** que la Visibilidad de Madrid, no una copia: `views/visibilidad.ejs` recibe `api` (dónde preguntar) y `sedeNombre`, y las fórmulas salieron de `services/visibilidad.js` a funciones puras que usan las dos sedes:

- `metricas(h, d)`: horas efectivas, viaje, espera, descanso, utilización, conductores, neto, viajes, €·hora y viajes·hora de una ventana.
- `sliceDeTurno(x)`: las tarjetas de turno (día, noche y la jornada de ayer).
- `armarSerie({ fotos, dm, config, dinero })`: el acumulado, el ideal, el crítico y la brecha del mes, y sus totales.

Al separarlas se comprobó contra producción (solo lectura) que la Visibilidad de Madrid daba **lo mismo antes y después**: agosto, septiembre, octubre sin hoy y el resumen.

Lo que cambia es de dónde salen los datos (`modules/Barcelona/visibilidad.service.js`):

| | Madrid | Barcelona |
|---|---|---|
| Horas | Flota viva (`fv_tramo`) | sus apuntes de BOLT (`sede_bolt_state_log`), pasados a ratos como en el reporte |
| Neto y viajes | `bolt_order` | sus pedidos (`sede_bolt_order`, db/182) |
| Turnos | el cuadrante (`f_cobertura`) | su planificador; quien no tiene plaza, por su hora de inicio |
| Configuración | `visibilidad_config` · `parametros` | `visibilidad_config` · `parametros_barcelona` |
| La serie del mes | fotos diarias (`visibilidad_dia`) | al vuelo: son una veintena de conductores |
| Los gráficos largos (25/10/2026) | fotos + histórico de BOLT (db/217) | sus días al vuelo, desde su primer apunte (30/09/2026) |

**Los gráficos de la tendencia** (25/10/2026: el rango de los días, «cómo vamos» y «cómo hemos crecido», ver [[Visibilidad#Los gráficos (25/10/2026)]]) son las mismas piezas de `services/visibilidadTendencia.js`; Barcelona solo pone sus días (`diasDeLaSede`) en `/barcelona/api/visibilidad/rango`, `/crecimiento` y `/como-vamos`. Su primer día es de media tarde y su septiembre, un día: por eso un % solo se da entre meses con 7 días con datos o más, y el «frente al periodo anterior» de un rango, con el 90 % de sus días.

**«A esta hora»** (30/10/2026, Camilo: *«ponlo también en la Visibilidad de Barcelona»*, ver [[Visibilidad#A esta hora (30/10/2026)]]): hoy contra ayer, anteayer y el mismo día de la semana pasada hasta la misma hora, por día natural, por turno y por jornada. La hora, los días y los % son los de Madrid (`momentoAEstaHora` y `armarAEstaHora` en `services/visibilidad.js`); Barcelona pone sus horas (sus ratos de ocho días) y sus turnos (`repartir` con el plan de su planificador, cortando cada día a esa hora). `/barcelona/api/visibilidad/a-esta-hora`. Al separar las piezas, Madrid dio exactamente lo mismo que antes (26/10 a las 12:28 y a las 10:15).

**Sin meta de partida.** No hay una meta de Barcelona que copiar, y una inventada pintaría un ideal y una brecha que no miden nada. Hasta que se ponga en *Config*, la pantalla enseña las horas sin el ideal, el crítico ni la brecha (en la tabla, «·»). Los coches, si no se dicen, son los activos en BOLT.

Con datos reales de BOLT (07/10, script `barcelona-visibilidad-prueba.js` de los análisis): el 06/10, 121,9 h efectivas, 78,2 % de utilización, 18 conductores, 2.810,98 € y 23,05 €/h.

## Mantenimientos (`/barcelona/mantenimientos`)

Camilo, 04/11/2026: *«habilitar en mantenimientos los coches de Barcelona, replica el módulo en el sistema de Barcelona, con los coches que estén en el ERP como sede Barcelona»*.

**Es el módulo de Madrid con sus coches, no una copia**, como la Visibilidad. La regla de cuándo toca revisión (odómetro de hoy menos el km de la última revisión, el ritmo de los últimos 30 días y el semáforo) vive en `modules/Vehiculos/taller.*` ([[Vehiculos#Taller: el mantenimiento por km]]), y las tablas son las mismas (`mantenimiento`, `odometro_ancla`, `vehiculo_km_dia`). Un apunte es de un coche, y el coche ya dice su sede. Con dos copias habría dos semáforos que tarde o temprano dirían cosas distintas del mismo coche.

- **Los coches** son los de Vehículos con **sede Barcelona** y sin baja: 20 el 04/11. 16 dan su odómetro por el CAN de Mapon (el cron diario los lee igual que los de Madrid). Los otros 4 salen «sin Mapon» y sin odómetro: 2127LZJ, 2928KGL, 8074LXG y 8477LTR. Un coche que se pase a Barcelona en Vehículos aparece aquí y deja de salir en el de Madrid.
- **La pantalla es la de Madrid** (`modules/Vehiculos/vistas/taller.ejs`), que recibe `base` (dónde preguntar), `sedeNombre` y `citasAgenda`. Las tarjetas, la tabla, la ficha, apuntar, anular, anclar el odómetro y el intervalo son los mismos.
- **Mirar** no tiene llave, como el resto de Barcelona. **Apuntar** pide la misma que en Madrid, `/taller/apuntar` (Óscar y los roles que lo pueden todo). La regla está en `taller.service.puedeApuntar`, una sola para las dos sedes.
- **La sede se fija en un solo sitio**, `mantenimientos.service.js`: todo lo que pasa por ahí lleva `sedes: ['barcelona']`, para leer y para escribir. El servicio del taller rechaza una escritura en un coche de otra sede («Ese coche es de otra sede…»), y la ficha no lo abre. El id va en el cuerpo de la petición, así que esconderlo de la lista no bastaba. Vale en los dos sentidos: desde Madrid tampoco se apunta en un coche de Barcelona.
- **El informe** (Excel y PDF) lleva solo sus coches, «· Barcelona» en cada título y se llama `taller-barcelona-AAAA-MM-DD`.
- **El estado «B»** (Baja) que llevan sus coches para que el planificador de Madrid no los ofrezca (db/173) **no se enseña**: en esta pantalla diría «Baja» de 20 coches que trabajan.
### Las citas del taller: solo agenda (04/11/2026)

Camilo: *«pon también las citas del taller para Barcelona… pero sin envíos de WhatsApp… ni confirmaciones, solo agregar citas»*.

- **Se añaden** como en Madrid ([[Citas del taller]]): con el **Excel del taller** o con **«Nueva cita»** (también desde la ficha del coche, «Poner cita»). Las reglas son las mismas: un coche, una cita por día; solo coches de Barcelona dados de alta; el Excel dice qué matrículas no entran y por qué («No es de Barcelona: es de Madrid»).
- **Se ven** en la pestaña «Citas del taller», con su día, su hora y de dónde salen (el Excel o quién la puso), y en el estado de la flota como «Cita puesta para revisión».
- **Se anulan** (Camilo, 04/11/2026: *«ponle también anular las citas»*): cada cita pendiente tiene «Anular», con el **motivo obligatorio**, que queda en su seguimiento con quién la anuló. Sale atenuada con la pastilla «Anulada» y deja de salir en el estado de la flota. Para volver a ponerla, «Nueva cita» ese mismo día: recupera la anulada con la hora nueva, como en Madrid. Solo anular: ni «hecha» ni «no se presentó» (`mantenimientos.service.anularCita`).
- **Y nada más.** Sin quién lleva el coche (eso lo dice el planificador de Madrid), sin aviso por WhatsApp, sin confirmación y sin llamadas de Control. En Barcelona no hay rutas para eso: devuelven 404.
- **Lo que lo decide es la sede del coche**, no la pantalla. Una cita de un coche que no es de Madrid es de agenda (`citas.service.esAgenda`), y avisar, marcarla avisada, la llamada de Control y la respuesta a un botón la rechazan aunque alguien mande su id a mano. El aviso automático de las 10:00 solo busca citas de Madrid (`repo.paraAvisar(fecha, sede)`, que sin sede se niega a buscar). Las listas de Madrid y de Control piden solo las de Madrid.
- Van en la **misma tabla** (`taller_cita`, db/187): no hace falta migración.

## Los coches de cada cuadrante, por su libranza; y el Excel en blanco (23/11/2026)

Camilo: *«los cuadrantes y el excel deben de ordenarse por día (…) si ambos libran por ejemplo L M, esos serán los primeros, luego los que libran X J y así sucesivamente»*. Dentro de cada cuadrante, los coches van por la libranza de sus fijos: la del de día y, si empata, la del de noche; sin libranza, al final; luego, la matrícula (`services/ordenLibranza.js`, en `cochesDe` de `armarTablero`: de ahí tiran la pantalla y el Excel). Lo mismo en Madrid ([[Planificacion]]).

Y en el Excel del planificador, **las celdas de los conductores en blanco** (*«solo deja los colores de fondo de los títulos y sus fuentes»*): fijos, casillas de CT, huecos, «libra» y la matrícula de un coche parado. El estado lo sigue diciendo el color de la letra; los títulos, la franja de cada cuadrante y la fila de cabeceras conservan su color.

## La recaudación del efectivo (`/barcelona/recaudacion`, 05/11/2026, db/230)

Camilo: *«Déjame listo la recaudación de efectivo en Barcelona, de la misma forma»*. Es **la misma recaudación de Madrid** ([[Administracion]]): la misma pantalla y el mismo código, con quincenas, el cierre de BOLT congelado, ajustes con motivo, caja, cambio, transferencias y «¿Cuadra?». Lo que cambia:

- **Su caja y su deuda, aparte.** Van en sus tablas, `sede_recaudacion_cierre` y `sede_recaudacion_movimiento` (db/230: las de Madrid copiadas con `LIKE … INCLUDING ALL`, vacías). Nada de lo que se cobre aquí suma en Madrid, ni al revés.
- **Su efectivo sale de sus pedidos** (`sede_bolt_order`), no de `bolt_order`. db/182 no guardaba el método de pago ni el desglose del precio; db/230 los añade, y la ingesta los guarda desde entonces (`otrasSedes.guardarPedidos`).
- **Sin fichas: cada persona es su cuenta de BOLT** de la empresa de Barcelona (`soloCuentas`). Cobrar, la transferencia, el cambio, el ajuste y la ficha van por la cuenta (`bolt_uuid`), y una cuenta de Madrid se rechaza. En el cuadro salen las que deben algo, las que tienen movimientos y las que tienen el efectivo activado sin estar desactivadas. «En plantilla» quiere decir **cuenta activa en BOLT**.
- **La deuda empieza el 1 de noviembre de 2026** (lo eligió Camilo, para no sacar como deuda lo de octubre). Es el corte, y sale de `PAGO_DESDE` en `services/repo/otrasSedes.js`, que es también desde cuándo se relee el pago. No hay «Pegar a mano»: antes del corte no hay histórico que volcar.
- **Los pedidos de antes de db/230 se releen solos.** Del 1 de noviembre en adelante, los pedidos terminados sin método de pago se le vuelven a pedir a BOLT en la tarea de pedidos de otras sedes (`primerPedidoSinPago`, como mucho de los últimos 31 días). Releídos todos, la ventana vuelve a ser la de 48 h. Hasta entonces, la deuda de esos días sale baja.
- **Antes de aplicar db/230**, los pedidos de Barcelona se siguen guardando como hasta hoy (sin el pago), para que su Visibilidad no se quede sin datos. La recaudación de Barcelona da error hasta que se aplique, y su cron se calla.
- **Llaves propias** (lo eligió Camilo): `/barcelona/recaudacion` para entrar y cobrar, y `/barcelona/recaudacion/nomina` para los descuentos de nómina. Las dos nacen apagadas para todo el mundo, como las de Madrid, y se dan en `/usuarios`. El menú de Barcelona solo enseña «Recaudación» a quien tiene la llave.
- **El cron** de cada media hora (`app.js`) pone al día Madrid y, aparte, Barcelona.

Comprobador: `scripts/comprobar-recaudacion-sedes.js` (sin base: mira que cada sede solo nombre sus tablas y su efectivo).

### «Por fechas»: de X a Y (23/11/2026)

Camilo: *«en Barcelona la recaudación se pueda elegir de fecha X a fecha Y, para elegir los montos correspondientes por rango de fechas, solo en Barcelona»*. Una pestaña más, al lado de «Efectivo» (`?vista=fechas`). Se eligen las dos fechas, o un atajo (esta semana, la pasada, este mes, el pasado), y sale por cada cuenta de BOLT: viajes en efectivo, **cobrado** (sus pedidos, como el cierre), **entregado** (en mano, nómina, transferencia, remesa; con cuántas veces), **le dimos** (cambio, devoluciones) y la **diferencia** = cobrado + le dimos − entregado. Con totales arriba, buscador y Excel (componente Listado).

- Es **una consulta**: no congela nada ni toca las quincenas (`recaudacion.repo.porFechas`, la ruta `GET /barcelona/recaudacion/api/fechas?desde&hasta`).
- Se recorta al corte (1 de noviembre) y a hoy; como mucho un año de una vez.
- Solo Barcelona: Madrid no pasa `conFechas` a la vista. El script es `public/assets/js/vistas/Barcelona/recaudacionFechas.js`. Prueba: `test/recaudacion-por-fechas.test.js`.

### «Descargar Excel»: lo que debe cada uno (24/11/2026)

Camilo: *«necesito un excel de recaudación con el monto que debe cada uno según los datos de BOLT y lo que nos han dado, pero solo en Barcelona»* y, visto el primero, *«hazlo ya automático en el ERP, que sea un botón»*. Botón **«Descargar Excel»** arriba, junto a «Recalcular desde BOLT» (`GET /barcelona/recaudacion/excel`, la llave de la ruta).

- **Los números son los de la pantalla**: sale del mismo `repo.cuadro()` que la pestaña «Efectivo» (comprobado contra producción el 24/11: 26 cuentas, BOLT 18.764,70 €, entregado 6.890,10 €, deben 11.874,60 €, igual en el Excel y en la pantalla).
- Tres hojas: **Lo que debe cada uno** (de más a menos; BOLT quincena a quincena con `repo.cierresPorQuincena`; en mano, nómina, transferencia, remesas, cambio; «Total entregado» y «DEBE» como fórmulas; SUBTOTAL en los totales; última entrega y días sin entregar, «Nunca» en rojo si debe), **Entregas** (apunte a apunte sin anulados, `repo.movimientosVigentes`) y **Cómo se calcula**.
- Solo lee. Lo pinta `modules/Barcelona/recaudacion.excel.js`; lo arma `recaudacion.service.excelDeuda`. Solo Barcelona: Madrid no pasa `conExcel`. Prueba: `test/recaudacion-barcelona-excel.test.js` (contra la base de pruebas).

## El bot: solo el coche planificado de ese día (23/11/2026) — QUITADO el 24/11/2026

> [!warning] Ya no se aplica
> Camilo, 24/11/2026: *«quita todos los bloqueos de coche en Barcelona, que inicien el turno, abran y cierren las puertas y ya»*. Esa mañana la regla dejó a **tres conductores sin poder empezar** (10 rechazos entre las 06:53 y las 07:49, uno lo intentó 8 veces): el planificador no les daba coche y el bot les decía «hoy no tienes ningún coche asignado». Se quitó de `fichaje.iniciar`, del bot y del portal. Un conductor de Barcelona vincula **cualquier coche de Barcelona**, abre y cierra las puertas, y entrega o termina; el motor no se toca (como siempre). Lo único que sigue es que el coche sea **de su sede**. La consulta `barcelona.service.cochesPlanificados` se queda, sin uso, por si vuelve a hacer falta.

Lo que había (para la historia):

Camilo: *«los conductores en Barcelona solo puedan fichar en el coche que tiene planificado para ese día, entonces el BOT le dejará vincular el vehículo, pero si no, entonces le dirá que ese no es el coche que tiene asignado para ese día»*.

- Al vincular (bot y portal, `fichaje.iniciar`), después de mirar que el coche es de su sede, se pregunta al planificador (`barcelona.service.cochesPlanificados`, con `planDelDia`) qué coches tiene **hoy** esa cuenta de BOLT, los dos turnos. **Hasta las 12:00 vale también el de noche de ayer** (el turno de noche va de 12 a 12).
- Si la matrícula no está, `motivo: 'no-es-su-coche'` y el bot contesta: *«El X no es el coche que tienes asignado para hoy. Tu coche de hoy es el Y (turno de día). Si tienes que llevar otro, comunícate con Tráfico»*. Sin coche en el plan: *«Hoy no tienes ningún coche asignado en el planificador»*. El portal dice lo mismo (`textoNoEsSuCoche`).
- **Si el plan no se puede leer, se deja vincular** (y queda en el registro): un fallo de la base no deja a nadie en la calle.
- La cuenta sale del teléfono (`cuentaDeOtraSede`, que ahora trae `externo_id` como `uuid`). Prueba: `test/barcelona-coche-planificado.test.js`.

## La Plantilla (`/barcelona/plantilla`, db/319, 02/12/2026)

Camilo, 02/12/2026: *«Vamos a crear el módulo de selección para Barcelona. Que sea igual al de Madrid, allá también hay ETT, la cual es Ggroup (…) El resto están dados de alta como propia en Barcelona. Los que no están planificados están despedidos. Entonces, esos son los de baja empresa.»*

Va por fases. **La 1**: fichas y contratos, que Madrid no las vea, la pantalla Plantilla y el importador del Excel de altas. **La 2** (db/320, abajo, «Selección y ETT»): Selección y ETT de Barcelona. Fuera, por ahora: nóminas, gestoría y portal de Barcelona.

### Lo que decidió al preguntarle

- **Contrato aparte** del de Madrid (`sede_contrato`), no en `conductor_periodo_empleo`. Todo lo que en Madrid cuenta «los de alta» (nóminas, gestoría, portal, vacaciones, el bot) lee esa tabla, y así sigue siendo solo de Madrid. `conductor.empleo_vigente` también sigue siendo de Madrid.
- **Los no planificados, de baja** con causa «otra» y el motivo «sin plaza al pasar a fichas». También los 6 que seguían activos en BOLT sin plaza: «Sí, baja como los demás».
- **La ETT es la misma Gi Group** de Madrid: se guarda como `GiGroup`.
- **Quien no tiene plaza ahora pero entra**: de alta, a la espera de plaza.
- **Dos personas del Excel de altas no llegaron a entrar**: alta y baja el mismo día con causa `no_incorpora` («dados de baja, no entraron»).

### La base (db/319)

- **`conductor.sede`**: de qué sede es la ficha. Las de siempre son `'madrid'`.
- **`sede_contrato`**: el contrato en Barcelona. Lleva tipo (propia o ETT y cuál), alta, baja (el **último día** de contrato), causa con las causas de Madrid (db/297), motivo, jornada y `fechas_de_bolt`.
- **`sede_conductor_bolt`**: qué cuenta de BOLT de Barcelona es de qué ficha. Va aparte de `conductor_externo.conductor_id` a propósito: lo que Madrid hace con las cuentas enlazadas (horas, bitácora, alertas, velocidad, multas) no debe ver las de Barcelona.

**La base lo garantiza**, con exclusiones y disparadores:
- una ficha de Barcelona no tiene contrato de Madrid;
- dos contratos de Barcelona de la misma persona no se pisan, ni uno de Madrid con uno de Barcelona;
- una ficha con contratos de Madrid no pasa a ser de Barcelona.

Una ficha de Madrid sí puede tener además un contrato de Barcelona (quien pasó de una sede a otra): sigue siendo de Madrid.

**La carga.** Una ficha por cuenta de BOLT de Barcelona:
- La **planificada** (fijo en `sede_asignacion` o casilla de CT en `sede_cuadrante_ct`, vigente o que empieza más adelante): **de alta**, plantilla propia, desde su primer día en BOLT o en el planificador.
- La **no planificada**: **de baja** el último día que se la vio.
- Sin rastro en ninguno de los dos: alta y baja el 30/09/2026, que es cuando empiezan los datos de Barcelona.

Esas fechas salen de BOLT, no de un contrato, así que van con **`fechas_de_bolt`**: «por confirmar» hasta que RR. HH. las corrige o las confirma. La cuenta que ya era de una ficha de Madrid solo se enlaza.

Ensayada el 02/12/2026 contra una copia local de los datos reales de Barcelona (leídos de producción en solo lectura):
- 87 cuentas: 83 fichas nuevas y 4 enlaces;
- 31 de alta y 54 de baja;
- repetida, no hace nada.

### Madrid no las ve

`services/repo/sedeFicha.js` da `deMadrid('c')`, el filtro que añaden las consultas que listan o buscan fichas **sin mirar el contrato**:
- la Plantilla de Madrid y su búsqueda;
- el alta por teléfono o DNI (`services/repo/alta.js`): ahí una ficha de Barcelona es el caso **`otra_sede`**, que avisa y no ofrece «volver a darle de alta»;
- Selección (no se le abre un proceso de Madrid), la gestoría, la proforma y el FIE;
- combustible, cobertura, bitácora, recaudación y el cazamiento de cuentas.

**Sin db/319 no se cae nada**: el código mira si la columna existe y, si no, no filtra. Se vuelve a mirar cada minuto.

### La pantalla

Usa la llave de la Plantilla de Madrid (`/plantilla`, por `RUTA_A_CLAVE`). Los cambios de contrato y de datos personales piden un rol que no sea Tráfico.

- **Cifras**: de alta, propia, ETT, por empezar, de baja, por confirmar y sin BOLT.
- **Filtros**: situación (por defecto, los activos), contrato, fechas, BOLT y plaza.
- **La ficha**:
  - el contrato que manda: el vigente; si no hay, el que empieza más adelante; si tampoco, el último;
  - todos sus contratos, con «Corregir» y «Confirmar fechas»;
  - su cuenta de BOLT, con lo que se vio de ella, y su plaza en el planificador;
  - sus datos personales: el IBAN cifrado y enmascarado, como en Madrid;
  - si tuvo contrato en Madrid.
- **Acciones**:
  - persona nueva: un teléfono o DNI que ya es de alguien dice de quién;
  - **sin DNI o NIE no hay alta** (16/12/2026, como en Madrid, ver [[Conductores]]): ni «Persona nueva», ni «Dar de alta» de nuevo, ni una fila del Excel de altas que queda de alta (un contrato ya cerrado sí entra). De alta, el DNI no se vacía;
  - dar de baja, con causa: con fecha futura, queda **programada** y se puede cancelar;
  - dar de alta de nuevo;
  - datos personales, teléfono, y enlazar o soltar la cuenta de BOLT. Los datos de una ficha de Madrid no se cambian desde aquí.

### El importador del Excel de altas

«Importar Excel de altas» enseña primero una **previa**: qué fila casa con qué ficha y por qué, qué cambia (antes → ahora), los errores y los avisos. Después lo **aplica**, fila a fila, y quien lo hace queda en el libro. Lee:
- el Excel de altas de RR. HH. tal cual, con cualquier hoja y la cabecera donde esté;
- la plantilla propia del importador («Plantilla del Excel»).

- **Casa** por la cuenta de BOLT (uuid o nombre); si no, por el teléfono; si no, por el DNI; si no, por el nombre: al menos dos palabras en común y todas las de uno dentro del otro, con aviso. Lo que no casa es **persona nueva**.
- **Formatos**:
  - las fechas, en número de serie de Excel, objeto Date o texto;
  - el código postal, a 5 cifras;
  - el NSS de 11 cifras, con su 0 delante y partido 2/8/2;
  - el IBAN, con su dígito de control (sin espacios, guiones ni puntos);
  - los teléfonos, a +34.

  Lo que no se entiende **no se pone y se dice**.
- **Una celda vacía nunca borra nada.** El nombre y los apellidos se pisan solo si en la ficha estaba el nombre de BOLT.
- **El contrato.** Si no hay ninguno, o la persona vuelve después de una baja confirmada, se abre uno nuevo. Si no, **se corrige el que hay**, también el que salió de BOLT: así, a quien no se incorporó no le queda al lado el 30/09 → 30/09 de la carga.
  - Queda **confirmado** si el fichero trae el alta y, cuando hay baja, también la baja.
  - Si solo trae el alta de alguien con baja de BOLT, la baja sigue «por confirmar».
- **Errores**: no se toca a quien está **de alta en Madrid** si la fila trae datos de contrato. Los datos personales de una ficha de Madrid salen como aviso.
- Repetido, sale todo «igual».

El Excel de esta tanda (las fichas en Word y el Excel de RR. HH. del zip «Altas Barcelona», juntos en uno con la cuenta de BOLT de cada uno) está **fuera del repositorio**, en `Scripts de análisis/altas-barcelona/`, con datos personales. Ensayado en la copia local: 11 filas cambian, ninguna da error y, repetido, todas salen «igual». Quedan:
- 79 contratos por confirmar;
- 31 de alta: 30 de plantilla propia y 1 de ETT.

**Rehecho la tarde del 02/12.** Camilo pidió dejar a todos con la fecha de alta de su primera vez en BOLT, para corregirla después desde la ficha. Así que el Excel **no lleva fecha de alta**: se queda la de db/319, «por confirmar». La única excepción es una persona que no está en BOLT y no llegó a entrar, que lleva alta = baja. Los NIE, fechas de nacimiento, sexos, nacionalidades y direcciones que faltaban se sacaron de las fotos de los documentos. La previa contra producción (solo lectura) da 11 filas que cambian, todas casadas por la cuenta de BOLT, y 0 errores.

### Los documentos de la ficha (02/12/2026)

Camilo: «los documentos que encuentres en el fichero que nos compartieron súbelos». La ficha de Barcelona tiene su bloque **Documentos**: ver, subir uno («Subir documento») y retirar.
- Van al **mismo archivo que los de Madrid**, el módulo genérico Documentos: el índice en `documento` y los bytes en Drive. Por eso, de cada tipo solo hay uno vigente; uno nuevo deja el anterior en el historial.
- Desde aquí solo se tocan los de la gente de la plantilla de Barcelona (`GENTE`). El de otra ficha da 404.
- Subir y retirar es de RR. HH. (no Tráfico), como lo contractual. **Retirar no borra el archivo**: lo deja como no vigente, porque son papeles laborales.

**«Subir documentos»** (en la lista) sube muchos de una vez. Cada fichero dice en su nombre de quién es y qué es:

```
<DNI o NIE> - <tipo>[ - exp dd-mm-aaaa][ - cad dd-mm-aaaa][ - nota].<ext>
X1234567L - carné - exp 07-10-2019 - cad 07-10-2029.jpeg
X1234567L - dni - cad 26-04-2028 - permiso de residencia.jpeg
```

- **Tipos** que entiende: dni, dni reverso, carné, carné reverso, cuenta, vida laboral o seguridad social, delitos, ficha (de alta), foto, vtc, contrato y otro.
- **El tipo es el del primer trozo** (entre « - ») que diga uno: lo de detrás es una nota. «Permiso de residencia» es un NIE, no un carné.
- Primero sale una **previa** (`casarDocumentos`), sin subir nada: a qué ficha va cada fichero (por el DNI, comparado sin espacios, puntos ni guiones), qué tipo y qué fechas. También salen los que no se entienden. Si van dos del mismo tipo para la misma persona, avisa: queda vigente el último.
- Después se suben **uno a uno**, y al final se dice cuáles fallaron.

Casa por el DNI de la ficha, así que **antes hay que importar el Excel de altas**, que es el que pone los DNI. Los 34 de esta tanda, ya renombrados, están fuera del repositorio, en `Scripts de análisis/altas-barcelona/documentos-para-subir/` (los prepara `preparar-documentos.py`). Las fechas de los carnés y de las tarjetas de residencia se leyeron de las fotos. Se dejaron fuera dos montajes (carné y tarjeta pegados en una foto), porque ya van por separado.

### Las fichas, como las de Madrid (02/12/2026)

Camilo: *«prosigamos con todas las fichas, ¿ya están hechas para recibir datos como en Madrid?»*. Los datos personales ya eran los mismos: el mismo formulario y los mismos campos, con el IBAN cifrado. Faltaba lo de alrededor. Lo eligió él, todo:

- **Qué le falta.** La regla de Madrid (`conductores.repo.faltantesDe`), no una copia:
  - cuenta de BOLT, y activa;
  - teléfono;
  - dos plazas a la vez;
  - DNI;
  - a la plantilla propia, el nombre de la Seguridad Social y el correo;
  - los papeles obligatorios (`v_documento_falta_persona`), menos el **certificado de delitos sexuales**, que en Barcelona es opcional (11/12/2026).

  **El certificado de delitos sexuales es opcional en Barcelona** (Camilo, 11/12/2026: *«Lo de delitos sexuales en Barcelona es opcional. No lo ponga obligatorio»*). Se sigue pidiendo y subiendo, pero a quien tiene la ficha en Barcelona no le falta en ningún sitio: ni en la lista, ni en su ficha, ni en la ficha de alta, ni al pasar a RRHH desde Selección, ni al pasar a propia. Si lo tiene, va adjunto a la ficha de alta. En Madrid sigue siendo obligatorio. La regla vive en un solo sitio, `Seleccion/exigencia.repo` (`OPCIONALES_DE_SEDE`), y es de la sede de la FICHA (`conductor.sede`).

  El legajo no se pide, porque la gestoría de Barcelona aún no está en el ERP. A quien ya no está no se le exige nada. Se ve en tres sitios:
  - en la lista: la columna «Ficha», la tarjeta «fichas con huecos» y el filtro «Ficha»;
  - en la ficha, el bloque «Qué le falta», con dos partes: la regla de Madrid, y lo que pide su ficha de alta (`seleccion.service.faltaParaFichaDeConductor`, la misma regla que la genera).
- **Las fechas del carné, en «Datos personales».** Los campos son los de Madrid, la misma función (`Conductores/plantilla.service.campos`). Las fechas van al documento del carné (`prepararFechasCarne`) y se comprueban antes de guardar nada: sin el carné subido, el formulario entero no se guarda.
- **Corregir un documento**: qué es y sus fechas (`PUT /api/documento/:id`).
  - Si pasa a ser de un tipo del que ya tenía otro vigente, aquel queda en el historial. Lo hace `Documentos.cambiarTipo`, que es nuevo.
  - Las fechas se cambian, no se borran.
  - Las fechas de los documentos viajan en texto, porque un DATE en JSON sale con el desfase de UTC.
- **La foto**, en la cabecera: la de Madrid (`FotoPersona` y `Documentos.subirFoto`). La cambia RR. HH., y la de una ficha de Madrid se cambia en Madrid.
- **«Generar la ficha de alta»** (o «Rehacer»). Es la de Selección (`fichaPDFDeConductor`), que ya hace la de Barcelona: sin centro, con su localidad y 1.500 € con 40 h. Se guarda en sus documentos.
  - El botón sale apagado, y dice lo que falta, mientras no se pueda generar.
  - La fecha de alta se elige al generarla, como en Madrid. En plantilla propia, si cambia, se cambia también en su contrato y **queda confirmada**. En la ETT es la de su paso a propia y solo va en la ficha.
  - Lo que falta se mira antes de tocar el contrato.
- **«Pasar a propia»**, como en Madrid: no es una baja seguida de un alta.
  - El contrato de la ETT acaba la víspera, con «Fin de contrato · Pasa a plantilla propia», y el propio empieza ese día, en la misma transacción.
  - Antes se exige el expediente entero, `faltaPara(…, 'propia')`, la regla de Madrid.
  - Si tiene una baja programada, hay que cancelarla antes.
- **El historial de cambios**: lo que el libro de auditoría apuntó de su ficha, sus teléfonos, sus documentos, sus contratos de Barcelona y sus cuentas de BOLT.
  - Va contado para leerlo: quién, cuándo, qué y de qué a qué.
  - El IBAN sale de `cambio_campo`, solo con sus cuatro últimas cifras, porque el libro no lo guarda.
  - En producción va por el índice del libro (`idx_auditoria_registro`).
- **El Excel de la lista** lleva, solo en el Excel, los datos personales y «Le falta». El IBAN no viaja nunca.

Fuera, como antes: nómina, gestoría y el expediente de RR. HH. (las ausencias entraron el 23/12/2026, abajo). Prueba: `test/barcelona-fichas.test.js`.

### Las situaciones: vacaciones, bajas, permisos (23/12/2026)

El botón **«Situación»** y el **«Historial de situaciones»** de la ficha de Madrid, con el mismo catálogo: poner, añadir un tramo, corregirlo y quitarlo. La de hoy se ve en la ficha y en la lista («Baja médica · hasta el 05/01/2027»), y la próxima si hoy trabaja.

- **Una sola pieza**: los diálogos son `public/assets/js/situacionConductor.js` y la usan las dos sedes. Las reglas son `Conductores/plantilla.service` y `conductores.repo`, que reciben la sede de la persona. La sede sale de su ficha, nunca de lo que mande la pantalla.
- **Lo que NO se aplica**, porque es del convenio de Madrid y Barcelona tiene otro: los topes y saldos de los permisos, el banco de asuntos propios, la capacidad de vacaciones de la flota y los días que libra en vacaciones. Aquí esos días solo se apuntan (lo eligió Camilo el 23/12/2026).
- **Lo que sí**: las llaves de aprobar vacaciones y permisos (las de Madrid), «las vacaciones, solo a futuro» y las semanas de paternidad y maternidad, que son de ley.
- **Quién puede**: quien tiene la llave de Plantilla. «Baja en la empresa» cierra su contrato de Barcelona, pide causa y es solo de RR. HH.
- **Una ausencia no pasa del contrato** (`cerrarSituaciones`): al dar de baja o corregir la fecha se recorta la abierta y se borran las posteriores. No se toca si el contrato siguiente empieza al otro día (de ETT a propia) ni si la baja está programada.
- **Quien pasó de Madrid**: sus ausencias de cuando estaba allí se ven y no se tocan desde aquí.
- **Madrid no las cuenta**: ver [[Sedes#Las ausencias, cada una en su sede (23/12/2026)]].

### Un candidato no es de la plantilla

Desde db/320 un candidato de Selección de Barcelona es una ficha con `sede = 'barcelona'`, con candidatura y sin contrato. **No sale en la Plantilla** hasta que se le da de alta: la lista y la ficha se quedan con las fichas que no tienen candidatura, más quien tiene contrato o cuenta de BOLT en la sede (`GENTE`, en `plantilla.repo.js`). Si «Persona nueva» choca con un candidato, el aviso dice que se le da de alta desde Selección o la ETT.

### Las piezas de la Plantilla

```
plantilla.controller.js   las rutas (/barcelona/plantilla y su /api); Selección y ETT, en modules/Seleccion
                          (crear({ sede: 'barcelona' }), montadas en barcelona.controller.js)
plantilla.service.js      las reglas: quién puede, altas, bajas, correcciones, el importador del Excel,
                          los documentos (subir, corregir, retirar, descargar y casar por el nombre del fichero),
                          qué le falta (huecosDe), la foto, la ficha de alta, pasar a propia y el historial
plantilla.repo.js         el SQL: la gente de la sede (fichas, contratos y cuentas), plazas, choques,
                          de quién es un documento (duenoDocumento), las fichas de un DNI (fichasPorDni),
                          los papeles que faltan, las plazas de hoy y el libro de una persona (historial)
vistas/barcelona-plantilla.ejs · public/assets/js/vistas/Barcelona/plantilla.js
services/repo/sedeFicha.js   deMadrid(), situacionDeMadrid() y sinLaOtraSede(): los filtros de Madrid
public/assets/js/situacionConductor.js   los diálogos de «Situación», los de las dos sedes
test/barcelona-plantilla.test.js · test/barcelona-documentos.test.js · test/barcelona-fichas.test.js (con un Drive de mentira)
```

## Selección y ETT (`/barcelona/seleccion` y `/barcelona/ett`, db/320, 02/12/2026)

La fase 2 de lo que pidió Camilo el 02/12/2026 («que sea igual al de Madrid, allá también hay ETT»). Son **las mismas pantallas y las mismas tablas** que [[Seleccion]] y su bolsa de la ETT, con la sede de Barcelona. Lo que decidió:

- **Las llaves de Madrid**: quien tiene `/seleccion` y `/ett` las tiene también en Barcelona (`RUTA_A_CLAVE`).
- **La ficha de alta en PDF**: como sus fichas en Word nuevas. Lleva TIBUS LUXURY, **sin centro de trabajo**, y la localidad y la provincia de la persona en vez de «Madrid». El salario es **1.500 € brutos al mes con 40 h**, y la parte proporcional con menos horas (1.200 € con 32).

### Cómo está hecho

- **Una sola Selección para las dos sedes.** Los controladores son fábricas: `seleccion.controller.crear({ sede })` y `ett.controller.crear({ sede })`. Madrid monta el de siempre y `barcelona.controller` monta el suyo con `sede: 'barcelona'`. La pantalla es la misma: pide a `base`, que le pasa la vista (`req.baseUrl`).
- **La sede de una candidatura es la de su ficha** (`conductor.sede`). El candidato que entra por Barcelona nace con la ficha de allí (`conductores.repo.crearPersona` con `sede`).
- **Cada sede ve solo lo suyo**:
  - las listas, las tandas y los Excel de la agencia se piden con la sede;
  - lo que va por el id de una candidatura o de un documento lo comprueba el controlador (`router.param`): lo de la otra sede da 404, «no existe»;
  - el tramo final de RR. HH. (el Excel de altas a la gestoría) es solo de Madrid.
- **Lo que la base no deja** (`fn_candidatura_de_su_sede`): una candidatura de Barcelona con zona de Madrid, una de Madrid con zona de Barcelona, o una persona en una tanda de la agencia de la otra sede.
- **Un teléfono de la otra sede no abre proceso**, ni por un lado ni por el otro: «es de la plantilla de Madrid / de Barcelona». La situación del teléfono en Barcelona la da su Plantilla (`plantilla.service.situacionPorTelefono`), con la misma forma que `services/repo/alta.porTelefono` de Madrid.

### Dar de alta

«Dar de alta» (Selección) y «Contratar» (ETT) van por la Plantilla de Barcelona (`plantilla.service.contratarCandidato`), en una transacción firmada en el libro:

- Abre el **contrato de Barcelona** (`sede_contrato`, origen `seleccion`). Nada en `conductor_periodo_empleo`, que es de Madrid.
- **Enlaza sola la cuenta de BOLT de Barcelona** con su teléfono, si no es de nadie (origen `seleccion`, como hace Madrid). Si está desactivada o es de otra ficha, lo dice.
- **No avisa al planificador ni reserva plaza**: eso es de Madrid. En el planificador de Barcelona se le pone plaza con su cuenta de BOLT. El turno y la zona quedan apuntados en la candidatura.
- Lo que se exige es lo de Madrid: el expediente entero para plantilla propia, y nombre, DNI y teléfono para la ETT.
- Tráfico no da de alta en Barcelona: lo contractual es de RR. HH., como en la Plantilla.

### La ETT

- Las **tandas** llevan su sede (`solicitud_ett.sede`). Madrid no ve las de Barcelona, ni las amplía, ni las manda.
- La **zona** de Barcelona va en `candidatura.sede_zona_id` (de `sede_zona`). La de Madrid apunta a `base_zona`, que es solo de Madrid. La pantalla y el Excel de la agencia la ven con los nombres de siempre (`zona`, `base_zona_id`): la traducción está en `candidaturas.repo` (`zonaDeSuSede`) y en `candidaturas.service.guardar`.
- El Excel de la agencia lleva «· Barcelona» en el título y en el nombre del fichero.

### Antes de aplicar db/320

Camilo sube el código y después aplica la migración. Entre medias:
- **Madrid sigue igual.** Lo que nombra una columna nueva pregunta antes si existe (`services/repo/columnas.js`, que vuelve a mirar como mucho una vez por minuto).
- **Las pantallas de Barcelona dicen** «Falta aplicar db/320».

### Lo que queda fuera

- Quien tiene **ficha de Madrid** no entra por la Selección de Barcelona: se le dice que es de Madrid. Darle un contrato de Barcelona a una ficha de Madrid todavía no tiene pantalla.
- El **tramo final de RR. HH.** (Excel de altas a la gestoría): la gestoría de Barcelona no está en el ERP.
- **BI** (`bi_funnel_candidaturas`) cuenta las candidaturas de las dos sedes: está desactualizado desde el 15/10/2026 (`/bi`).

Pruebas: `test/barcelona-seleccion.test.js`.

## Inspección de vehículos (`/barcelona/inspecciones`, 16/12/2026)

El primer módulo de Madrid montado con la receta de las sedes ([[Sedes#Barcelona con los módulos de Madrid (16/12/2026, db/331)]]): **la misma pantalla y las mismas llaves** (`/inspecciones` para mirar, `/inspecciones/apuntar` para apuntar, anular e importar), con la sede puesta por el montaje. En producción había 8 inspecciones de coches de Barcelona, que hasta hoy solo se veían en la de Madrid.

- **Solo sus coches.** La lista, la ficha, apuntar, anular y el Excel de descarga son los de Barcelona. Un coche de Madrid (o una inspección de un coche de Madrid) da «no es de Barcelona».
- **El Excel del taller**, subido aquí, apunta solo los de Barcelona. Los de Madrid que vengan en él no se apuntan, y se dice cuáles. El «todo en Falta» va solo a los coches de Barcelona sin ninguna inspección.
- **Madrid no cambia**: sigue viendo sus coches y los de cualquier sede con inspección, e importando el Excel entero.

## Control (`/barcelona/control`, 21/12/2026)

La primera versión del Control de tráfico de Barcelona. Hasta hoy, quién tenía que salir y no salió solo se sabía al día siguiente, con el reporte. Es la fase «Control» del plan del 16/12, adelantada: solo necesita el planificador y los apuntes de BOLT, que ya estaban.

### Lo que decidió Camilo (21/12/2026)

- **Alcance:** «En directo» más apuntar la **llamada** y el **«No saldrá»**. Sin J. El mismo día añadió el **Histórico** (abajo) y el **Call Center** ([[#Call Center (`/barcelona/callcenter`, 22/12/2026)]]).
- **Llave:** la de Control de Madrid (`/control`). Quien la tiene entra en los dos. El Histórico, con la suya (`/control/historico`).
- **Horarios:** los de Madrid. El día se reclama desde las 05:00 y acaba a las 17:00; la noche, de 17:00 a 05:00. Jornada de 8 h.
- **Frescura:** la que hay. BOLT de Barcelona entra cada 10 minutos (unos 5 de retraso) y no se toca la ingesta: arriba se dice «Datos de BOLT de las 13:48 · hace 6 min», en ámbar si pasa de 20.
- **El ahora, en directo (21/12/2026).** Camilo preguntó por qué Barcelona iba 10 minutos por detrás: era el ERP, no BOLT (Madrid pregunta a la API v2 cada 5 s; Barcelona solo tenía la ingesta). Desde ese día, quién está conectado y en qué sale de **su propio sondeo de la v2** (`enLinea.deSede('barcelona')`, aparte del de Madrid para que un fallo suyo no toque a Madrid). Las horas siguen saliendo de los apuntes. Arriba se lee «En directo · horas de BOLT de las 13:48 · hace 6 min». Sin lista al día, o si la lista no habla de ninguna cuenta de la sede, el ahora vuelve a los apuntes como antes.

### Qué se ve

**La pantalla de Madrid** (`controlDirecto.ejs`), colgada de `/barcelona/control` con su `base`. No es una copia: lo que no hay se apaga con `puede` y `columnas` (ver [[Control En directo]]).

- **Pestañas Día, Noche y NN.** Una fila por persona que hoy TRABAJA según el planificador: los fijos que no libran y la persona de cada casilla de CT, en la plaza que coge hoy (`barcelona.plan.planDelDia`). Quien libra no tiene fila; si trabaja, va a NN («Libra hoy · 1234ABC»). Quien está de vacaciones o de baja, igual («Vacaciones»). A quien tiene el coche parado se le sigue llamando, para darle otro, y se ve junto a la matrícula («En taller») (23/12/2026).
- **NN:** quien trabaja hoy sin plaza, o en su libranza, partido en día y noche por su hora de inicio (como `informe.sinPlan`). «Solo en BOLT · sin ficha» si su cuenta no tiene ficha.
- **Cada fila:** nombre, teléfono, matrícula y cuadrante («C3 · zona»), qué hace ahora, sus horas efectivas del turno, su promedio del mes **sin letra** y los avisos de horas («No llegará», «No terminará la jornada») y el de **más de media hora en espera** (21/12/2026, el mismo de Madrid; ver [[Control En directo#Más de media hora en espera (21/12/2026)]]). Los grupos y los tres filtros, los de Madrid.
- **Se apunta** la llamada (con resultado y nota) y el «No saldrá» (los seis motivos y el comentario). El historial de llamadas de la persona también se abre.
- **El nombre y el teléfono son los de la ficha** si la cuenta la tiene; si no, los de BOLT.

### Las cuentas sin ficha

**5 de las 24 plazas de ese día (producción, 21/12) eran de cuentas de BOLT sin ficha enlazada.** Salen con su estado y sus horas, pero con el chip «Sin ficha» en vez de los botones: la llamada y el «No saldrá» se apuntan a una ficha. Se arregla enlazando la cuenta en la Plantilla de Barcelona.

### Cómo está hecho

- **Las reglas son las de Madrid.** `salidaDe`, `proyectar` y `avisosDe` del cockpit (`modules/Control/cockpit.service.js`), llamadas sin rechazos, sin km y sin J: salen los avisos de horas y la espera larga.
- **Las horas, la misma cuenta que el reporte**: `repartoTurnos.repartir` con `planDesde`. Día de 00:00 a 24:00, noche de 12:00 a 12:00; viaje + espera, el descanso aparte. Las de un día cerrado son las del reporte, plaza a plaza.
- **El ahora**: de la API v2 si su lista está al día (`barcelona.horas.estadoDeLaV2`, con el `changed_at` de BOLT como «desde»). Si no, de los mismos apuntes: `barcelona.horas.estadoAhora`, el último apunte de cada cuenta con el desempate de la casa y el tope de 6 h (un trabajo sin apuntes más de 6 h es desconectado, como corta `intervalos`). La pantalla lo pide cada 10 s, como Madrid (era cada 60 s antes del 21/12/2026).
- **Varias cuentas de una ficha** se funden en una fila, como `fundirActividad` en Madrid.
- **La jornada** va de 05:00 a 05:00: de madrugada sigue la de ayer (`barcelona.control.jornadaDe`).
- **Una lectura para todos:** `directo()` se guarda 20 s y quien llega mientras se lee espera a la misma lectura. Cada escritura lo vacía.
- **Las llamadas y el «No saldrá» llevan su sede** (db/335). Se entra por `modules/Control/control.service` con `{ sede: 'barcelona' }`, nunca por sus repositorios. Antes de escribir se comprueba que la persona es de Barcelona (cuenta de BOLT de la sede o ficha de la sede); si no, 400 «Esa persona no es de Barcelona.».
- **El «No saldrá» es uno por persona, jornada y sede** (db/335 cambia el índice único): en las fichas de Madrid con cuenta de BOLT de Barcelona, lo que marca o quita un Control no toca lo del otro.
- **Sin db/335** se ve todo (sin marcas ni llamadas) y al apuntar sale «Falta aplicar db/335…». Está aplicada en producción desde el 21/12/2026.

### El Histórico (`/barcelona/control/historico`, 22/12/2026)

El parte de un día, **como el de Madrid**: quién tenía que salir, quién no salió, qué alertas levantó cada uno y qué se hizo con ellas. Es la segunda pestaña del menú de Control. La jornada va de 05:00 a 05:00, y un día que no ha llegado es el de hoy.

- **Qué trae:** el resumen (con plaza, no salieron, «No saldrá», con alertas, sin comentar y llamadas), los «No saldrá» por motivo, las llamadas por agente, las alertas por tipo con su respuesta, una fila por persona que se abre con lo suyo, y quien rodó sin plaza.
- **El Excel** (`/barcelona/control/historico/excel?dia=`, o `?desde=&hasta=` con el tope de 7 días de Madrid): las hojas Resumen, Conductores, Llamadas, Alertas y Sin plan. El fichero se llama `control-historico-barcelona-…`.
- **El PDF** (`/barcelona/control/historico/pdf?dia=&turno=`): el [[Informe de salidas]] de un turno o del día completo, con «Barcelona» en la cabecera y tres cifras (salieron, no saldrán y sin avisar).
- **Lo que no sale**, ni en la pantalla ni en el Excel ni en el PDF: J, km, trazos, rechazos, alertas de franja, Slack y coches sin conductor. Barcelona no tiene esos datos y un cero diría lo que no es. Las horas son las de BOLT: viaje y espera, sin el descanso.
- **Las cuentas sin ficha también son del plan.** Salen en el parte y, si no salieron, cuentan como ausencia. Llevan el chip «Sin ficha» y no cuentan ni en «sin comentar» ni en «sin llamar», ni en la pantalla ni en el Excel ni en el PDF: no había a quién apuntarle la llamada. Donde hace falta, se dicen aparte («3 sin ficha»).
- **Quien tiene plaza de día y de noche** el mismo día sale en **dos filas**, una por turno, cada una con sus horas, su salida y las llamadas que se le hicieron en ese turno. Barcelona no tiene la fila de la jornada entera (TodoTurno) que sí da el cockpit de Madrid; con una sola fila se perdían las horas de la noche. El «No saldrá» es de la persona y del día: sale en las dos filas y cuenta una vez.
- **Si no se han podido leer los apuntes de BOLT o el planificador**, no hay parte: la pantalla lo dice y se vuelve a intentar. Un día cerrado sin apuntes daría a todos por ausentes.
- **Un día que no ha llegado** enseña el de hoy, y el campo de la fecha pasa a hoy.
- **Cómo está hecho.** La cuenta es la de Madrid (`historico.service.armar`): Barcelona le da su «En directo» de ese día (`directo({ dia })`), sus llamadas y lo que no tiene (`PUEDE_HISTORICO`), siempre por `modules/Control/control.service`. Por eso las horas del parte son las del directo y las del reporte de ese día. Ver [[Control#El Histórico y el Call Center, para las dos sedes (22/12/2026)]].
- **Los textos de la llamada y del «No saldrá»** vuelven a decir que lo apuntado queda en el Histórico y en el call center: desde hoy es verdad (`puede.historico`).

### Lo que queda fuera

- J y −J: en Barcelona aún no hay bitácora ni nómina que las use.
- Rechazos y ofertas sin contestar: los pedidos de Barcelona entran cada 60 min.
- Km, trazos y avisos del coche: el odómetro de Mapon no se ingiere para Barcelona.
- TodoTurno, campañas, alertas por WhatsApp, cumpleaños y las herramientas del asistente de IA. Las rutas no existen: dan 404.
- Traer BOLT de Barcelona más a menudo.

Pruebas: `test/barcelona-control.test.js` (las reglas con un reloj fijo, las horas contra el reporte, las sedes de las llamadas, el 400, las llaves y el 404) y `test/barcelona-historico.test.js` (el parte de un día cerrado, sus horas contra el directo y el reporte, lo de una sede que no sale en la otra, el Excel y el PDF). La prueba de humo contra la copia local está en «Scripts de análisis/control-barcelona/humo-control.js».

## Call Center (`/barcelona/callcenter`, 22/12/2026)

La pantalla del Call Center de Madrid con las llamadas del Control de Barcelona, **solo para ver y analizar**. Es lo que eligió Camilo el 21/12/2026 para esta primera versión.

- **De dónde salen las llamadas.** Solo de su Control: `llamada_seguimiento` con `sede = 'barcelona'` (db/335). Se clasifican igual que las de Madrid (cluster → motivo → resultado). Las que se teclean en el Call Center (`llamada_cc`) son de Madrid, no llevan sede, y las listas de Barcelona ni las leen.
- **Qué se ve.** Las pestañas Panel, Por conductor y Llamadas: cuántas llamadas y a cuántos conductores, el contacto, las reincidencias, los clusters, y la lista con buscador y filtro por cluster.
- **Solo lectura.** No hay formulario, ni pendientes, ni resolver, ni filtro de fuente. No existe ninguna ruta POST. Para apuntar una llamada se usa el telefonito de Control · En directo. Así no hizo falta migración.
- **Su llave** es la del Call Center de Madrid (`/callcenter`): quien la tiene entra en los dos. Sin ella, 403 y la entrada no sale en el menú.
- **La historia de una persona** se abre desde «Por conductor» o con `/barcelona/callcenter?conductor=<id>`. Antes se comprueba que es de Barcelona; si no, 400 «Esa persona no es de Barcelona.». Y **no se filtra por sede**, como se decidió en db/335: si a esa persona también se la llamó desde Madrid (su Control o su Call Center), esas llamadas salen en su historia. En las listas del periodo, nunca.
- **Sin el botón de WhatsApp**: el bot es de Madrid.

Está en `modules/Barcelona/callcenter.controller.js`, que solo pone la sede: la cuenta es la de `modules/Control/callcenter.service.js` con `{ sede: 'barcelona' }`. Pruebas: `test/barcelona-callcenter.test.js`.

## Las piezas

```
barcelona.controller.js   las rutas (sin lógica)
mantenimientos.controller.js · mantenimientos.service.js
                          Mantenimientos: el taller de Madrid con la sede fijada en Barcelona
visibilidad.service.js    la Visibilidad: los datos de Barcelona con las cuentas de Madrid
control.controller.js · control.service.js · barcelona.control.js
                          el Control (21/12/2026): las rutas, lo que se lee y se comprueba, y el armado puro con
                          el contrato del cockpit de Madrid. Y el Histórico (22/12/2026), con su Excel y su PDF:
                          su «En directo» de un día y sus llamadas, con la cuenta de Madrid
callcenter.controller.js  el Call Center (22/12/2026): solo lectura, el servicio de Madrid con la sede de aquí
recaudacion.controller.js · recaudacion.service.js
                          la recaudación de Madrid armada con sus tablas, su efectivo y su llave
barcelona.service.js      el planificador (el tablero de un día, las comprobaciones de cada escritura) y el reporte
barcelona.plan.js         puro: las reglas del plan (quién trabaja, quién libra, qué coge cada casilla de CT,
                          dónde hay hueco, qué plaza se repite, quién dobla)
barcelona.horas.js        puro: de los apuntes de BOLT a los ratos de trabajo, el reporte y la semana con el
                          plan del día, el promedio de horas y qué hace cada uno ahora (estadoAhora)
barcelona.excel.js        el Excel del reporte
barcelona.planificador.excel.js
                          el Excel del planificador (lo que se ve: el día, la zona y el buscador)
barcelona.repo.js         el SQL: cuentas, coches, el planificador (asignaciones, casillas de CT, descansos,
                          zonas y cuadrantes; y el CT por coche de antes, para leer días viejos), apuntes,
                          pedidos (con la sede como parámetro)
vistas/barcelona-planificador.ejs · vistas/barcelona-reportes.ejs
```

Comprobadores (sin base):

- `scripts/comprobar-barcelona.js`: el repositorio se sustituye por datos de mentira. Mira las reglas del plan (las casillas de día, de noche, las dos y la todoturno, lo que cogen y cuándo libran, la plaza que no se repite, los estados `cubre-ct`/`hueco`/`libra`, el plan del día con la persona de la casilla en la plaza que coge, y lo de antes de db/236 para los días viejos), el tablero con la forma del contrato, las comprobaciones de cada escritura, las rutas (también los 400 de lo que ya no existe), el reporte con «Libra», la semana, el promedio y lo que pasa sin db/181, db/234 o db/236. Lleva numerados los arreglos de la revisión del 06/11/2026 («[0]»…«[12]») y, desde la integración del 10/11/2026, «[13]» quitar una casilla mirando un día pasado (desde hoy), «[14]» la plaza repetida en rojo y «[15]» el Excel del planificador de verdad (la casilla, una celda combinada en todas las filas del cuadrante). Los de la revisión del 10/11/2026 van como «[R1]»…«[R4]»: la pertenencia con historial (en las reglas, el tablero de un día pasado y de uno futuro, el reporte que ya no manda a «Sin plaza» al CT de un coche sacado, meter y sacar desde hoy, mover de cuadrante, la libranza desde un día pasado en el cuadrante de entonces), «no doblar» hasta el tope de lo escrito (las reglas, asignar, la persona de la casilla y la libranza, y el tope de hoy + 66), la libranza desde antes del común de db/236 y el solape de libranzas dicho claro, y el doble turno de la persona de una casilla (reglas, tablero, pantalla y Excel). **La pantalla de verdad** se carga en un `vm` con los componentes de la casa de mentira.
- `scripts/comprobar-barcelona-planificador-excel.js [carpeta]`: el Excel del planificador con un tablero de mentira: la banda, las cabeceras, las casillas combinadas (la todoturno en dos columnas), los estados, los colores, los coches sin cuadrante, «Sin plaza» y quince combinaciones de zona y buscador con lo que dejaría la pantalla. Con una carpeta, deja allí `ejemplo.xlsx` para mirarlo.

Lo que vive en la base (db/236, sus exclusiones y disparadores, el SQL del repositorio) se probó el 10/11/2026 contra la copia local **dentro de una transacción con ROLLBACK**, como se cuenta en «db/236: qué convierte». Antes, el 06/11/2026, db/234 y db/235 se ensayaron igual: la migración entra dos veces, las exclusiones paran los solapes que tienen que parar, y el servicio con el SQL de verdad saca el reporte, la semana y la Visibilidad; el reporte de ayer dio lo mismo antes y después de aplicarlas.

## Ver también

[[Sedes]] · [[Planificacion]] · [[Vehiculos]] · [[Ingesta]] · [[Jornada y turnos]] · [[Usuarios y permisos]]
