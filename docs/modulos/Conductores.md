---
tags:
  - modulo
  - conductores
  - plantilla
  - identidad
  - bolt
  - auditoria
  - postgres
---

# Conductores

Quién trabaja aquí y en qué condiciones: la ficha de la persona, su contrato, sus papeles y su cuenta de [[BOLT]]. El módulo está en `modules/Conductores/` y se entra por un servicio, nunca por un `.repo`: `plantilla.service.js` para la pantalla y `conductores.service.js` para los módulos que escriben en la persona (Selección y la ETT, desde el 01/10/2026).

```
/plantilla                    la pantalla
/plantilla/api/lista          quién hay, con su resumen
/plantilla/api/ficha/:id      la ficha administrativa
/plantilla/api/ficha360/:id   la hoja de un vistazo
/plantilla/api/gestoria.xlsx  el Excel para la gestoría
```

`/conductores` redirige aquí con un 301.

## Dos áreas, dos fichas

La misma plantilla la miran dos áreas y buscan cosas distintas: **Tráfico** quiere saber quién puede conducir hoy, **RRHH** quién está de alta y con qué contrato. De ahí salen dos decisiones de diseño:

- **Hay dos fichas.** La **administrativa** (`modules/Conductores/conductores.repo.js`), con sus historiales y sus acciones, y la **de un vistazo** (`modules/Conductores/ficha360.repo.js`): calificación, horas, dinero, papeles que faltan, excesos de velocidad y lo hablado con esa persona. La segunda solo se pide cuando alguien abre a alguien, no en cada listado. Su **«Promedio h/día»** y los días del mes son el [[Promedio de horas]] de la casa (15/10/2026, `plantilla.service.hoja`), no los de BI, que cuentan por día natural.
- **Lo editable depende del rol.** La pantalla pregunta `/api/campos` y enseña unos campos abiertos y otros de solo lectura, en vez de dejar intentarlo y fallar. El ámbito de cada campo es `sensible` u `operativo`; el rol `trafico` solo toca lo operativo.

La ficha de un vistazo **no calcula nada nuevo**: la letra la pone `calificacion`, las horas la bitácora, el dinero la capa BI, los papeles el almacén de documentos. Cada bloque va con su propio `.catch()` — que falte el dinero de un mes no puede dejar sin ficha a una persona. Y los bloques para los que aún no hay datos (siniestralidad, multas, pluses, finiquito) **salen marcados como pendientes en vez de desaparecer**: un hueco visible es una lista de lo que queda por conectar, y un bloque ausente no es nada.

**Salen TODOS por omisión**: activos, ausentes y quien ya causó baja. La pregunta más frecuente incluye a los que se fueron ("¿este trabajó aquí?"). Con `?vigentes=1` se limita a los contratados ahora mismo.

**`momento` deja mirar una fecha pasada**: quién estaba de alta, en qué turno y en qué coche. Con las hojas esto no se podía preguntar.

## El Excel de la lista lleva el contrato

El botón de Excel junto al buscador descarga lo que se está viendo. Desde el 01/10/2026 lleva, detrás del nombre, la columna **«Contrato»: Propia o ETT**. En la tabla no hay columna nueva —ya lo dice la etiqueta ETT junto al nombre—, porque es una columna `soloExcel` del Listado ([[Componentes de la casa]]). A quien ya no está no se le atribuye contrato: sale en blanco, igual que «SS / ETT» en pantalla.

### Y la dirección y la zona del planificador (26/10/2026)

Camilo: *«Cuando bajemos el Excel de Plantilla me salga también la dirección de los conductores y la zona que tienen puesta en el planificador. Si no tiene dirección solo ponle "Sin dirección en plantilla"»*. Dos columnas más, solo en el Excel, detrás del teléfono:
- **«Dirección»**: la columna `direccion` de la ficha, que se arma sola con sus piezas (vía, número, escalera, piso, puerta, código postal y localidad). Sin ninguna pieza, **«Sin dirección en plantilla»**.
- **«Zona (planificador)»**: la de la casita del planificador («poner zona»), es decir, `conductor.barrio` (Aluche, San Blas…), la zona de casa que pone Tráfico. No es la localidad de la gestoría ni la base del coche (que en la tabla va junto a la matrícula). Sin zona, en blanco.

En la copia local del 23/10, de las 219 personas de alta, 165 tienen dirección, 54 salen «Sin dirección en plantilla» y 190 tienen zona. La dirección ya viajaba en la ficha a cualquiera que vea Plantilla, igual que el DNI y el NAF en la lista: el ámbito «sensible» decide quién la edita, no quién la ve.

### Y el correo electrónico (20/11/2026)

Camilo: *«Añade en el excel de plantilla también el correo electrónico»*. Una columna más, solo en el Excel, justo detrás del teléfono: **«Correo electrónico»**, el `conductor.email` de la ficha. Es al que le llega el código del [[Portal de conductores]], así que quien no lo tiene **no puede entrar al portal**. Sin correo, la celda va **en blanco**, y no con un texto como la dirección: así RRHH filtra las vacías en Excel y sabe a quién pedírselo. El email ya viajaba en cada fila de la lista; solo faltaba la columna.

En la copia local del 20/11, de las 232 personas de alta, 178 tienen correo y 54 lo tienen vacío. El Excel de la gestoría ya lo llevaba (`gestoria.excel.js`).

### Y el promedio de horas: BOLT + justificadas, ausencias a 0 (14/10/2026)

Se llegó en tres pasos, todos de Camilo el mismo día:
1. *«El promedio de horas de BOLT de cada uno, sin letras»*. Solo BOLT, entre los días con 1 h o más. A Deisy Cavadia, cuyas jornadas son casi todas J, le salían 3,6 h.
2. *«Necesito es horas puras + justificadas … las J también cuentan en su jornada»*. Pasó a ser la «Media por día» de la bitácora, y se probó un mínimo de 1 h por día.
3. *«Coge también esos, los días de ausencia cuentan como 0 por lo que bajará mucho su promedio»*. Sin mínimo, y cada día que no salió vale 0 h. Es la otra cifra de la ficha de la bitácora, la de **«contando la ausencia»**.

Son tres columnas, solo en el Excel de la lista:
- **«Promedio h/día (BOLT + J aprobadas, ausencias a 0, mes corrido hasta ayer)»**: el [[Promedio de horas]] de la casa, horas ÷ (días trabajados + ausencias).
- **«Días trabajados (mes corrido)»** y **«Ausencias (mes corrido)»**: de cuántos días sale.

Se le pide a la bitácora (`bitacora.service.mediaDelMes`) para que las dos pantallas no digan cosas distintas.

**Las reglas, las de `resumen()` y `mediaKpi()` en la bitácora** (si una cambia, la otra también):
- **Un día con horas de BOLT (más de 0)** es un día trabajado, aunque sean minutos.
- **Un día con J** es un día trabajado, con las justificadas **aprobadas** más lo que hizo en BOLT. Una J pendiente cuenta el día, pero no sus horas.
- **Un día sin nada de eso** y sin libranza, vacaciones, baja ni permiso es una **«Ausencia»** y vale 0. Libranzas, vacaciones, bajas y permisos no entran. Antes del alta o tras la baja, solo si trabajó.
- **Lo que la bitácora no hace.** Los días de una situación que la rejilla no marca no cuentan como ausencia: suspensión de empleo y sueldo, retirada del permiso y pendiente de asignar (`bitacora.repo.situacionesSinMarca`). Tampoco cuentan las fichas sin ningún contrato. En la primera prueba, cuatro suspendidos salían con 0 h y 13 ausencias de 13 días, y 17 fichas que nunca entraron salían con ausencias todos los días. En la ficha de la bitácora esos días siguen saliendo como «Ausencia», porque la suspensión no tiene marca en la rejilla.
- **El periodo es el mes corrido hasta AYER.** La ficha cuenta también hoy, así que el día en curso puede mover una décima. Con los datos del 14/10, a Deisy le sale 8,1 h en el Excel (56,5 h ÷ 6 días + 1 ausencia, hasta el 13/10) y 8,4 h en la ficha, que lleva hoy 10,4 h. El día 1 sale el mes anterior entero. Mirando la plantilla de una fecha pasada, el mes corrido de esa fecha.

Quien no tiene ni días trabajados ni ausencias en el periodo sale en blanco. Si la bitácora falla, la lista sale igual y las columnas quedan vacías. Tarda lo que la bitácora en frío (~1,5 s), en paralelo con la lista, y luego tira de su caché de 3 minutos.

## La lista va por la fecha que enseña, de la más reciente a la más antigua

Alfabético ordena una guía de teléfonos, no una plantilla. En una lista de más de doscientas personas, **las recién incorporadas son las que hay que mirar** —les falta documentación, no tienen cuenta de BOLT, están en periodo de prueba— y estaban repartidas por toda la lista según su apellido.

`ORDER BY COALESCE(ultimo.baja, e.alta) DESC NULLS LAST`, con el nombre de desempate para que dos fechas iguales salgan siempre en el mismo orden: sin él, dos recargas de la misma pantalla podían dar dos ordenaciones distintas de las mismas personas.

**Se ordena por la MISMA columna que se pinta.** La columna «Desde» enseña el alta de quien está vigente y la **baja** de quien ya no está —de quien se fue, lo que importa es cuándo se fue—. `ultimo.baja` solo existe si no está vigente, así que ese `COALESCE` dice exactamente lo mismo que la celda: los recién llegados arriba en una bandeja, los que acaban de irse arriba en la otra. Ordenar por el alta a secas dejaba la bandeja de bajas con fechas que parecían puestas al azar.

**Sin fecha van al final**, no al principio: una fecha que no existe no es una incorporación de hoy. De las 427 fichas hay 208 sin `alta`, pero **ninguna de ellas está vigente** — son fichas antiguas, y con el filtro de siempre («de alta») no se ven.

> [!note] Los filtros no reordenan nada
> El orden lo pone la base UNA vez y la pantalla solo filtra: `visibles()` del componente **Listado** ([[Reglas de la casa]]) es un `.filter()` puro sobre las mismas filas, y el buscador tampoco ordena por relevancia. Por eso el criterio vale igual mirando a todos, a los de baja, a los que entran o escribiendo en la caja de búsqueda — y lo que se exporta sale en ese mismo orden.

> [!tip] Una fecha imposible sube sola a lo más alto
> Efecto secundario del orden: un año mal tecleado deja de esconderse en mitad de la lista. Willian Azier Benavides Guaman sale con **baja el 16/08/2033** y ahora encabeza la bandeja. 17 bajas más no tienen fecha y caen al final.

## La regla de identidad

> **El nombre NO identifica.** Sirve para leer la fila, nada más. Quien identifica es el id, y hacia fuera el **DNI** y la **cuenta de BOLT**.

Por eso el listado trae siempre esos dos y avisa de quién no tiene ninguno. Y por eso `buscarPersona()` —lo que usa la ticketera cuando llega un formulario— tiene un orden que no es caprichoso:

1. **DNI**, que es lo único que identifica a una persona por ley y no se repite.
2. **Teléfono**, por los **9 últimos dígitos**, que es como se guardan (`sufijo9`).
3. **Nombre de BOLT**, el último y solo si es exacto.

Si dos personas distintas responden a la misma pista con el mismo criterio, **devuelve null**: no se elige. Hay homónimos en el padrón real —**tres**— y casar a alguien por nombre le imputa las vacaciones (o las horas) a otro.

### El teléfono es único

El sufijo de 9 dígitos es **único entre los vigentes**. Lo garantiza la base; se comprueba antes solo para poder decir **de quién es**: *"Ese teléfono ya es de Fulano"*.

### Un choque de DNI o de teléfono casi nunca es un error de tecleo

Es que **esa persona ya existe**. Puede estar trabajando (y entonces el dato está mal) o estar de baja (y entonces lo que toca es volver a darle de alta, **no crear un duplicado**). Por eso el error no es solo un texto: viaja con `conflicto`, que dice de quién se trata y si está de alta, para que la pantalla pueda ofrecer el paso siguiente en vez de dejar a alguien delante de un mensaje sin salida.

### El nombre que se muestra

En todas las pantallas manda **el nombre de BOLT**. Si no tiene cuenta de BOLT con nombre, el suyo con `(sin nombre de BOLT)` para que aparezca algo y no un guion; y si tampoco, su id. Es la regla de la casa ([[Reglas de la casa]]) y se repite idéntica en el planificador, en los reportes y en la cobertura.

`nombre_bolt` se **copia** a la ficha del conductor enlazado en vez de resolverse por subconsulta: lo leen 29 consultas repartidas por 15 ficheros, algunas sobre cientos de filas, y un `SELECT` por fila se paga. Con varias cuentas manda la **activa**; entre varias activas, la vista antes.

### Lo que la base garantiza y el código solo traduce

Todo lo que tiene historial —empleo, situación, turno, teléfono, coche, libranza— pasa por `services/repo/vigencia.js`, que **cierra la anterior y abre la nueva en una sola transacción**. En este módulo no se escribe ni un `hasta` a mano, y no se repite ni un `hasta IS NULL`.

## Situación, altas y bajas

> [!important] Las vacaciones las pone una sola persona (09/10/2026)
> Poner, corregir o borrar un tramo de vacaciones es aprobarlas, y desde db/189 solo lo hace quien tiene la llave `/vacaciones/aprobar`: Laura Blanco. Ni el superadmin ni el desarrollador por su rol. El resto las ve y puede apuntar la vuelta al trabajo. → [[Ticketera#Las vacaciones las aprueba una sola persona (09/10/2026)]]

La situación de la ficha se decide así: **quien no tiene el empleo vigente está de baja, diga lo que diga su historial**. El contrato manda sobre el estado. Antes esto miraba la fecha de alta, y el día de una baja la persona seguía saliendo "Activo".

Al revés también: **contratado pero aún sin empezar no es una baja**. Quien tiene alta para dentro de dos días está contratado, y sale como `Entra el 18/09` — se distingue por la **etiqueta** y no por el código, para que los filtros por situación sigan funcionando. Antes esa gente salía como "Baja en la empresa", que es lo contrario de lo que pasa, y además el planificador —que nunca miró esa fecha— la daba por planificable: **dos pantallas contradiciéndose sobre alguien que empieza el jueves**.

Un solo periodo por persona: el abierto manda; si no, el de alta más reciente de los que aún no han terminado. Antes se unían **todos** los no terminados, y el día en que se cierra uno y se abre otro (una re-alta el mismo día) la persona salía **duplicada**, las dos filas como "Activo".

El detalle de altas, bajas, ausencias y cambios de jornada está en [[RRHH]].

### Sin DNI o NIE no hay alta (16/12/2026)

Camilo, al ver 25 conductores de GiGroup de alta sin el número en su ficha: *«a Víctor le envían siempre ese dato, pon ese dato obligatorio, no la foto o documento sino el campo que se escribe a mano»*. Habían entrado entre el 29/09 y el 13/11 por el antiguo «Alta rápida» de /ett, que solo pedía nombre y teléfono. Sin el número no pueden entrar al [[Portal de conductores]] ni pasar a plantilla propia.

- **Es el número de la ficha (`dni_nie`), no la foto del DNI.** La foto sigue siendo un papel más del expediente.
- **Se mira donde nace el contrato**: `conductores.repo.crear` (alta nueva) y `darDeAlta` (la vuelta), dentro de su transacción (`exigirDocumento`). Por ahí pasan Plantilla («Dar de alta» y «Volver a dar de alta»), Selección y la ETT, así que ningún camino lo esquiva. El «Alta a mano» de la ETT y el paso a RR. HH. ya lo pedían.
- **En pantalla**: en «Dar de alta a alguien nuevo» el DNI o NIE lleva asterisco y no deja seguir sin él. «Volver a dar de alta» a quien no lo tiene avisa antes de abrir el formulario: se escribe en su ficha (Número de documento).
- **De alta, no se vacía** (`actualizar`): se corrige escribiendo el bueno. Solo salta si se borra uno que había, así que a quien ya entró sin él se le sigue pudiendo editar la ficha.
- **Barcelona hace lo mismo** en su plantilla: «Persona nueva», «Dar de alta» de nuevo, la ficha y el Excel de altas. Ver [[Barcelona]].

### Toda alta entra con el bloqueo de motor encendido (26/10/2026)

Camilo: *«Vamos a hacer que los nuevos que entren en la plantilla ya lleguen con el bloqueo de motor activo; cuando se dé de alta alguien, advierte a RRHH que le dé la inducción del bloqueo del coche o que por lo menos envíe el vídeo de inducción que tenemos listo»*.

- **El bloqueo se enciende en el alta**: `conductores.repo.crear` (alta nueva) y `darDeAlta` (la vuelta) ponen `ficha_coche` en la misma transacción que abren el contrato, con quién lo encendió. Por ahí pasan todas las puertas: Plantilla («Dar de alta» y «Volver a dar de alta»), la ETT (alta rápida y «Pasa a RRHH») y Selección. Un coche solo entra en el [[Ciclo de bloqueo de motor]] si todos los que lo llevan tienen el bloqueo; con uno sin él, se queda fuera.
- **El aviso a RRHH** (`conductores.service.AVISO_INDUCCION`): al terminar el alta sale qué significa (al terminar cada turno se le bloqueará el coche, y para arrancarlo tendrá que escribir la matrícula al WhatsApp) y qué hacer: darle la inducción o, por lo menos, mandarle el vídeo **«El WhatsApp del coche»** (1:12). En Plantilla, con el botón **«Mandar el vídeo ahora»**; en la ETT y Selección, en el mismo aviso del alta.
- **El botón «Vídeo del bloqueo»** de la ficha (a quien está de alta y tiene teléfono) se lo manda cuando se quiera. Es el mismo vídeo y la misma puerta que Próximas incorporaciones (`incorporaciones.enviarVideo`): **solo con su ventana de WhatsApp abierta**, es decir, si ha escrito al WhatsApp de Telecab en las últimas 24 h. A un nuevo casi nunca se le abre sola: se abre al pulsar «Ver mis turnos» en la plantilla de turnos o al escribir al bot. Si está cerrada, el botón lo dice.

### Dar de baja borra lo que empieza DESPUÉS

Un tramo que arranca el 21 no se puede cerrar el 14 — la base lo prohíbe, y con razón: eso **nunca existió**. Así que al dar de baja, lo posterior a la fecha **se borra** (asignaciones y sus días de cuadrante, situaciones, turnos y libranzas) y lo que ya estaba en marcha se **recorta** a ese día.

Es la misma función que usa la rama de "alta futura cancelada": **una sola definición de dar de baja**, en vez de dos que cierran cosas distintas. → [[Trampas conocidas]]

### Una baja con fecha futura se programa (13/10/2026, db/191)

Camilo: *«a los que les demos de baja por ejemplo el 15, hoy estamos a 13, no les quites la plaza hasta ese día, que siga planificado; simplemente el sistema sabe que lo quita automáticamente ese día y lo pone de baja, no lo pone de baja de una vez»*.

Hasta ese día, «Dar de baja» con fecha futura recortaba bien las plazas, pero **cerraba el contrato en el acto**. Casi todo el sistema decide quién está de alta por «contrato sin fecha de baja», así que la persona desaparecía del planificador y del bot desde ese momento. Le pasó a Dylan Hernández García: baja voluntaria el 15/10, dada el 13.

Ahora (`conductores.repo.bajaOProgramada`):

- **Fecha futura: se programa.** El contrato sigue abierto y la baja se apunta en `conductor_baja_programada`, una por contrato. Hasta ese día la persona **sigue de alta, en su plaza y en el bot**. Sus **plazas** se recortan ya a ese día: desde el siguiente quedan libres en el planificador, para buscar relevo. Su turno, libranzas y situación los cierra la baja de verdad, cuando llega.
- **El día llega solo.** Cada hora (`app.js`, `plantilla.service.aplicarBajasProgramadas`), las bajas cuyo día ya ha terminado se dan con su fecha, su motivo y firmadas por quien las programó. La fecha es el **último día de contrato**, como siempre. Como la jornada va de 05:00 a 05:00 (los turnos de noche), la baja del 15 se da a partir de las 05:00 del 16.
- **Hoy o antes: la baja de siempre**, en el acto. Antes del alta de un contrato que aún no ha empezado, se cancela el alta, como siempre.
- **Se ve:** en Plantilla, la situación dice «Activo · se va el 15/10». En el planificador, junto a su nombre, «se va el 15/10». Para un día posterior ya no se le ofrece.
- **Programarla pide el motivo.** Si luego se cancela, ese motivo es la mitad de su expediente.
- **Se puede cambiar o cancelar.** Volver a «Dar de baja» con otra fecha la cambia. **«Cancelar la baja»** (13/10/2026, db/193) hace que no se le dé de baja y sigue de alta. No se borra sin más: queda en su **expediente** (`conductor_baja_cancelada`) con **por qué se iba a dar de baja y por qué se cancela, los dos obligatorios**, también en la base, y con quién y cuándo la programó y la canceló. Camilo: *«que se guarde como expediente con su respectiva observación del por qué se iba a dar de baja y por qué se canceló, obligatoriamente las dos»*. El motivo de la baja es el que se dio al programarla; si no se dio (las de antes), se pide al cancelar. Sus plazas desde el día siguiente no vuelven solas: puede que ya estén dadas a otro.
- **El expediente se ve en la ficha**, en el bloque «Bajas programadas», justo después de «Empleo»: la pendiente y las canceladas, con sus motivos. Solo sale si hay alguna.
- Elegir «Baja en la empresa» como situación hace lo mismo que el botón.
- **db/191** pasó a programadas las dos bajas futuras que había el 13/10: Lionar Abreu (14/10) y Dylan Hernández (15/10). Volvieron a estar de alta hasta su día. Las de ese mismo día no se tocaron: ya estaban de baja.
- Sin db/191 todo se ve como antes, y dar de baja con fecha futura avisa de que falta la migración.

### Un tramo "Activo" abierto es el fondo, no un obstáculo

Al añadir una ausencia, un tramo abierto que **no sea ausencia** se **parte**: se cierra la víspera y se vuelve a abrir al día siguiente de la vuelta, todo en una transacción.

Sin eso, a quien vuelve de una baja —y se le queda un `activo` abierto— **no se le podía poner ninguna ausencia más**. Dos ausencias solapadas siguen siendo un error y siguen avisando.

**Y al corregirla, también** (16/10/2026). Al poner la ausencia, el fondo queda partido alrededor; luego, alargar o mover esas fechas chocaba con el trozo de después («Esas fechas pisan otro tramo suyo») y no había forma de corregirlas. Ahora `editarAusencia` parte el fondo igual que `anadirAusencia` (la misma función, `partirFondos`) y en la misma transacción. Lo usa también [[Vacaciones#Cambiar unas vacaciones ya aprobadas (16/10/2026)|cambiar unas vacaciones desde Vacaciones]].

### Unas vacaciones llevan sus dos días de libranza (06/11/2026, db/233)

«Cambiar situación», «Añadir un tramo» y «Corregir» piden, en unas vacaciones, **los dos días que libra** durante ellas (siempre dos; se proponen los del planificador). Solo valen para ese tramo: al volver, libra lo del planificador. En la tabla del historial salen debajo de los días. Se cambian mientras no hayan empezado. Ver [[Vacaciones#Los dos días que libra, a mano (06/11/2026, db/233)]].

### De dónde salió cada tramo

El **Historial de situaciones** enseña, además de las fechas, **quién lo puso** y —si vino de la [[Ticketera]]— el **ticket** y el **justificante de Drive**, los dos leídos del ticket cada vez que se pinta, no copiados. El tramo solo guarda el número: `conductor_estado_hist.ticket_id`.

### Quién dio la baja (19/10/2026)

Camilo: *«en la ficha agrega las iniciales del usuario que le dio de baja»*. Al lado de la fecha de baja salen las **iniciales de quien la dio** (la del nombre y la del primer apellido: «Laura Blanco» → LB; «Victor», sin apellidos → V) y, en la ayuda, su nombre y **cuándo la apuntó**: una baja puesta días después de su fecha se ve ahí. Está en la cabecera de la ficha («Causó baja el») y en la tabla **Empleo**, periodo a periodo.

Sale de la auditoría: `darDeBaja` apunta el campo `baja` en `cambio_campo` con quién y cuándo, y el valor empieza por la fecha. Una sola definición, `QUIEN_BAJA` en `conductores.repo.js`, para el listado y la ficha. Las bajas de la carga inicial no tienen usuario y salen sin iniciales (252 de las 258 bajas tienen su apunte; las demás, ninguno).

Lo pidió el caso de Ronnie Adrián Cuñas Maldonado: baja con fecha 13/10 apuntada por Victor el 19/10 a las 09:42, cuando del 14 al 18 siguió conduciendo y planificado (su plaza no se cerró hasta que se apuntó la baja).

## La libranza sale del cuadrante

**Ya no se teclea.** El fijo libra el descanso de su coche; el CT, los días que no le pusieron. La columna "Libra" lo enseña y el tooltip distingue si viene del cuadrante o de un patrón puesto a mano. La regla vive **una sola vez**, en la vista `v_conductor_libranza` (`db/113`), para que Plantilla y la agenda de PostgreSQL no puedan decir cosas distintas de la misma persona.

**Manda la plaza; sin plaza, lo apuntado** (25/11/2026). Si tiene plaza en el planificador, la columna «Libra», la ficha y la ficha de alta dicen los días de su plaza, aunque haya un patrón apuntado a mano (antes era al revés: lo apuntado en el alta tapaba para siempre al planificador; en producción, 7 personas). **Quien está contratado y aún no tiene plaza** (45 el 25/11/2026) sí se edita desde Plantilla: el campo **«Días que libra»** en «Editar datos» y el botón **«Libranzas»** de la ficha. Es el patrón de siempre (`guardarLibranza`, POST `/plantilla/api/conductor/:id/libranza`), con su historial y su apunte en el libro. En cuanto el planificador le da una plaza, el campo y el botón dejan de salir. La cuenta, en `conductores.service.libranzasDe(id, { momento })`. Prueba: `test/libranzas-sin-plaza.test.js`.

El turno que se pinta es el del historial si alguien lo puso a mano y, si no, el de su **plaza**, que es donde vive de verdad. Ver [[Jornada y turnos]].

## Las cuentas de BOLT

**Nada de aquí llama a BOLT.** Los datos los trae la ingesta cada pocos minutos y aquí solo se lee de PostgreSQL. Lo único que se ofrece es saber **de cuándo son** (`/api/frescura`), que es lo que sustituye a preguntar.

`modules/Conductores/cazamiento.repo.js` mantiene al día el inventario de cuentas de BOLT (`conductor_externo`), pero **no enlaza a nadie**:

- Cuenta de BOLT sin conductor → *"ID de BOLT libre"*.
- Conductor sin cuenta de BOLT → *"pendiente de asignar ID de BOLT"*.

Es a propósito que no haya nada automático por nombre. **Más vale una lista de pendientes que un dato falso.** Lo único automático es la pasada que casa **por teléfono 1:1**, y aun así quién es quién lo confirma una persona.

Detalles del inventario que son decisiones:

- **Una sola fila por cuenta** antes de escribir: si BOLT devolviera la misma dos veces, el `ON CONFLICT` fallaría con *"cannot affect row a second time"*.
- **`has_cash_payment` distingue el `false` del hueco.** Lo primero es un dato y lo segundo es que no vino en la respuesta; decir "no tiene efectivo" cuando no lo sabemos sería peor que no decir nada. Si una vuelta no trae el dato, se conserva el anterior.
- Las cuentas que hoy **no ha devuelto BOLT** y seguían activas han desaparecido sin pasar por `deactivated`: se marcan `no_vista` para que no ensucien el desplegable.
- **Las cuentas de Barcelona están, pero no se ofrecen** (02/10/2026, db/174). El padrón trae también la empresa de BOLT de Barcelona y guarda de qué empresa es cada cuenta (`bolt_company_id`). Esas cuentas no tienen ficha y no salen como libres, ni como sugerencia por teléfono, ni como hermanas en el enlace automático, ni para prestar, ni en el alta por teléfono. Ver [[Sedes]].

### Enlazar una cuenta no basta: hay que rehacer sus días

Las horas viven en `bitacora_horas`, que se sella por jornada. Una jornada ya sellada **no se vuelve a calcular sola**, así que enlazar hoy una cuenta que rodó la semana pasada dejaba esas horas en tierra para siempre: no salían en la bitácora, ni en la asistencia, ni en el promedio, ni en la nómina.

> Pasó de verdad: a **Oualid Saguiri** se le enlazó su cuenta el **10/09** y sus casi **cinco horas del día 2** —sellado el día 8— no llegaron nunca a su ficha. Se descubrió comparando el cálculo con lo sellado, no porque nadie lo notara.

Por eso `enlazarBolt` y `soltarBolt` llaman a `rehacerDiasDeLaCuenta()`, que vuelve a sellar desde el primer día que esa cuenta rodó. Al soltarla el problema es el mismo al revés: sus horas dejan de ser de esa persona.

### El cazamiento y una infracción de capas que murió

`cazamiento.repo.js` era `services/cazamientoBolt.js`. Al entrar en el módulo pasó de ser "un servicio al que un repositorio llamaba hacia arriba" a ser el repositorio de al lado, y con eso cayó una de las **siete infracciones de capas** que arrastraba el proyecto.

Al moverlo apareció otra: pedía el padrón de BOLT a `services/conductoresBolt.js`, que es un padrón **sobre hojas de cálculo** con la llamada a la API metida dentro. Eso convertía a este repositorio en uno que depende de Sheets sin necesitarlo. La llamada se mudó a `services/bolt.js` —el adaptador, donde vive "cómo se le pregunta a BOLT"— y los dos la usan de ahí.

## Cuentas fantasma

### Qué son, y por qué existen

A veces BOLT suspende la cuenta de alguien y, para que no se quede en tierra, Tráfico le da una cuenta que está a nombre de otro. Esa persona sale a trabajar y hace sus horas, pero el sistema se las apunta a **la cuenta**, no a quien de verdad conducía: sus días salen en blanco, y eso **le baja la media, lo marca como falta y lo hunde en el reparto del cuadrante**.

Tráfico sí sabe quién iba dentro. `cuenta_fantasma` (`db/134-cuenta-fantasma.sql`) es el sitio donde decirlo.

Una cuenta fantasma es una cuenta de BOLT **sin dueño** (`conductor_externo.conductor_id IS NULL`) que durante un periodo la usó una persona concreta. No se enlaza como cuenta propia —no lo es, y mañana puede usarla otro— sino **por fechas**. Un `hasta` en blanco significa que la sigue usando.

El código está en dos ficheros con un reparto claro:

- `modules/Conductores/fantasma.repo.js` — la tabla y nada más.
- `modules/Conductores/fantasma.service.js` — **la puerta**, y lo que decide es **qué pasa después** de tocar un enlace.

### La regla que no puede romperse

**Una misma cuenta no puede estar prestada a dos personas a la vez.** Las horas de un día son de alguien, y solo de uno.

Eso lo garantiza un **EXCLUDE de PostgreSQL** (`ex_fantasma_sin_solape`, sobre `btree_gist`), **no la aplicación**. Si lo vigilara el código, dos pestañas abiertas a la vez colarían el solape y las horas se contarían dos veces. Lo que sí hace el repositorio es **traducir ese rechazo** a un mensaje que diga con quién choca y en qué fechas, que es lo que hace falta para arreglarlo sin ir a mirar la tabla.

**Una cuenta con dueño no se presta.** Si tiene dueño, sus horas ya son de alguien, y prestarla sería quitárselas sin que esa persona se entere. El desplegable de cuentas prestables ni siquiera las ofrece, y el servicio lo vuelve a rechazar con su razón: *"si de verdad es de esta persona, enlázala como cuenta propia"*.

### Cómo llegan las horas a su sitio

**No se copia nada.** `bitacora.horasCalculadas` resuelve, **por día**, de quién son las horas de una cuenta: si ese día hay fantasma vigente manda el fantasma, y si no, el dueño de siempre. Como `sellarHoras` reescribe el rango que se le pida, **enlazar una cuenta hacia atrás es volver a sellar esos días** — y de ahí salen solas la bitácora, la asistencia, el promedio y la nómina, que todas leen `bitacora_horas`.

Ese re-sellado es **la mitad del trabajo**, y por eso vive en el servicio y no en el repositorio:

- `rangoAfectado()` coge los días del enlace **nuevo y del viejo**: si a un enlace del 1 al 10 se le recorta el `hasta` al día 4, los días 5 a 10 también cambian de dueño y hay que rehacerlos aunque ya no pertenezcan al enlace. Un `hasta` en blanco se cierra en HOY, porque **el futuro no se sella**.
- `rehacer()` vuelve a sellar y **rehace el promedio del mes**: se calcula sobre las horas selladas, así que sin eso la media sigue siendo la de antes hasta que pase el cron de la noche.
- Si el re-sellado falla, **se avisa en la respuesta en vez de tragárselo**. El enlace ya está guardado y las horas se quedarían a medio camino; *"lo guardé pero no se ven las horas"* es justo el fallo que nadie sabría diagnosticar.

### Las fechas

- El mínimo es **2026-06-01**: antes de eso no hay rejilla que tocar (la bitácora arranca ahí), así que un enlace anterior no movería nada y lo más probable es que sea una fecha mal tecleada.
- El **futuro sí se admite** en el `desde` — dejar preparado un préstamo — pero no una fecha a más de un año vista, que delata un error de tecleo.
- Las fechas se piden ya formateadas desde PostgreSQL (`to_char`) y **no se convierten en JavaScript**. Un `DATE` llega como objeto `Date`, y `String(fecha).slice(0,10)` devuelve `"Fri Sep 11"`: se cuela sin romper nada y luego los rangos se comparan como texto y dejan de tener sentido. Es la misma trampa de `toISOString`, que además resta un día en Madrid. Ver [[Reglas de la casa]].

### Las acciones

| Acción | Qué hace |
|---|---|
| `enlazar` | Presta una cuenta sin dueño a una persona por un periodo |
| `cambiarFechas` | Mueve el periodo. Rehace los días **viejos y los nuevos** |
| `cerrarHoy` | Cierra hoy un enlace abierto ("ya le han devuelto su cuenta") |
| `anular` | Las horas vuelven a quien las tuviera antes — la cuenta, si no es de nadie |

`cerrarHoy` se separa de `cambiarFechas` a propósito: es un botón de un clic y el error de teclear la fecha a mano no compensa.

**Un enlace equivocado no se borra: se anula.** Las horas que movió ya pasaron por nóminas y por el cuadrante, y hay que poder contar qué se hizo y quién. Los anulados van al final de la lista de la ficha, **no se esconden**.

### El libro de auditoría

Cada acción sobre una cuenta fantasma se apunta en `cuenta_fantasma_log` con **quién y desde dónde**. Va en tabla aparte —y no en columnas de `cuenta_fantasma`— porque un enlace se toca varias veces y lo que hace falta es **la serie entera, no la última vez**.

Se apunta **siempre**, también al `cambiarFechas` —que es la acción con la que se estiran unas horas sin que se note— y por eso esa acción guarda el **antes y el después**, no solo lo que queda.

Si el apunte fallara **no se tumba la operación**: el enlace ya está hecho y negarlo a posteriori sería peor. Se deja dicho en consola.

Lo que se guarda de la sesión (`modules/Conductores/plantilla.controller.js`):

- `ip` — `req.ip`, no la cabecera a mano: con `trust proxy` Express descarta lo que el cliente pueda haber metido delante.
- `cadena` — el `x-forwarded-for` entero. **La prueba, no solo la conclusión**: `ip` es lo que Express *dedujo* contando saltos de proxy, y si ese número está mal la IP guardada es la de un proxy. Con la cadena delante eso se ve y se corrige sin adivinar.
- `ipCliente` — el `cf-connecting-ip`, si hay un Cloudflare delante.
- `agente` y el nombre del usuario.

El **"dentro / fuera de la empresa"** se decide al leer y **no se guarda**: las líneas de empresa cambian de IP, y una etiqueta guardada haría que las filas viejas mintieran para siempre. Guardando solo la IP, se recalcula sola. Y es `null` —no `false`— cuando no hay IP: *"no se sabe"* y *"desde fuera"* no son lo mismo.

Esto es lo que justifica todo el aparato: si alguien entrara con la cuenta de otro para mover horas —y por tanto dinero—, el libro es lo único que lo delataría.

### Quién más lo consulta

- La **bitácora** pide `enRango(desde, hasta)` para pintar "horas de cuenta fantasma" en las celdas que toca.
- **Control** pide `vigentesHoy()` para avisar de que quien va en ese coche no es el titular de la cuenta.
- La **ficha** los pinta como una tarjeta más, con su propio `.catch()`: si eso fallara, la ficha se ve sin ellos. Y el libro solo se pide si la persona tiene enlaces, porque a la inmensa mayoría de fichas le sobra una consulta más para devolver una lista vacía.

La lista de cuentas prestables se manda **entera** (~1.200 filas, tope 3.000) y el filtro va en la pantalla: cortar a sesenta hacía que la cuenta que buscabas sencillamente no estuviera, sin decir por qué. Va **sin el uuid**, que son 36 caracteres por fila que la pantalla no usa y que en mil doscientas cuentas son 60 KB de los 219 que viajan al abrir.

## Los papeles

Van a la tabla `documento`, que es **de la persona**; los bytes siguen en Drive. Se entra por la puerta del módulo de Documentos, no por su repositorio, para que el archivo pueda cambiar por dentro sin tocar esta pantalla.

Los archivos llegan en base64 dentro del JSON, y `/api/documento` tiene su propio límite de 30 MB: el parser global es de 2 MB y un DNI escaneado se pasa de largo.

**Retirar un documento solo lo saca del índice por omisión**, y el archivo se queda: son papeles laborales y borrarlos de verdad no tiene vuelta atrás.

La documentación obligatoria que falta sale de `v_documento_falta`, que es **la única definición de "obligatorio"** del sistema.

## La ficha de alta, también desde Plantilla (24/09/2026)

En **Documentos**, al lado de «Subir documento», un botón **Generar la ficha de alta** (o **Rehacer**, si ya la tiene). Es **opcional**: la misma ficha que genera Selección, con sus papeles dentro, y queda guardada en sus documentos (tipo `ficha_alta`, `db/149`).

Se pide **por la persona** y no por su candidatura (`paraFichaDeConductor`): de los 220 de alta el 24/09 solo 30 tenían candidatura, y la ficha es casi entera de la persona. La fecha de inicio es la del alta de su **contrato abierto** (la prevista en la candidatura solo cuenta mientras no tiene contrato) y la jornada, la de su contrato; sin candidatura, el nº de hijos va en blanco. La consulta es **la misma** que la de Selección (`FICHA_COLUMNAS` / `FICHA_UNIONES` en `candidaturas.repo.js`): dos copias serían dos fichas que un día dejan de parecerse.

Si le faltan datos **no se genera**, y el aviso los enumera uno a uno. **Tráfico no la genera**: lleva el DNI, la cuenta y la dirección.

### La fecha de alta se elige al generarla (08/10/2026)

Camilo: *«a Deisy la pasaron de la ETT a propia y la ficha sale con la fecha de alta de la ETT, de julio; la idea es generarla con la fecha que queramos darle. Y a los que ya dimos de alta y no han trabajado, que se pueda editar su fecha de alta para regenerar la ficha»*.

Al pulsar el botón, primero se pide la fecha:

- **Plantilla propia**: es la fecha de alta de su contrato. Si se cambia, **se cambia también en el contrato** (`conductores.repo.cambiarAlta`) y la ficha sale con la nueva: ficha y sistema dicen lo mismo. Si ya ha trabajado, como mucho hasta su primer día con horas (ver abajo).
- **ETT**: la ficha es la de su **paso a plantilla propia**, así que la fecha es el primer día de su contrato propio. **Solo va en la ficha**; el paso se hace aparte con «Pasar a propia» y esa misma fecha.
- Sin contrato abierto: solo va en la ficha.

**«Fecha de alta»**, en las acciones de la ficha, cambia la del contrato abierto (propia o ETT) sin generar nada. Las reglas de `cambiarAlta`:

- **«Ha trabajado» es lo mismo que en la nómina**: tiempo efectivo en BOLT (viaje o espera) con alguna de sus cuentas.
- **Hasta su primer día con horas (16/11/2026).** Hasta ese día solo se cambiaba a quien no había trabajado nada. Camilo: *«Alejandro, dado de alta el 12/11/2026, pero trabajó a partir del 15/11/2026: la fecha de modificación puede ser válida hasta el 15/11/2026, a partir de ahí no»*. Ahora:
  - **retrasarla** vale hasta su primer día con horas, incluido. Si la nueva fecha deja algún día trabajado fuera, no se cambia y se dice cuál («Trabajó el 15/11/2026: la fecha de alta puede ir como mucho hasta ese día»);
  - **adelantarla** se puede siempre, porque lo trabajado sigue dentro del contrato.
  - El día cuenta en hora de Madrid, de 00:00 a 24:00, como antes.
- **Si viene de la ETT** (su contrato anterior acaba justo el día antes), la frontera se mueve con ella: la ETT acaba el día antes del nuevo alta, y lo único que no puede haber es trabajo en los días que cambiarían de contrato. Nunca antes del alta en la ETT. La antigüedad sigue siendo la de la ETT.
- Un alta suelta no puede caer dentro de un contrato anterior, y su antigüedad se mueve con ella si era la misma fecha.
- Queda en el historial de la ficha quién lo cambió y de qué a qué (también la baja de la ETT). Tráfico no lo cambia: es de RRHH, como la ficha.

#### Lo que colgaba del alta se mueve con ella (15/10/2026, db/202)

Camilo: *«a Daniela Patricia Duran Tella se le cambió la fecha de alta, todos los desde tienen que cuadrar con su fecha de alta modificada, verifica que no la planifiquen dos veces en una plaza»*.

`cambiarAlta` solo movía el contrato. Lo demás se quedaba en la fecha vieja: su turno, sus plazas del planificador y el inicio previsto de Selección.
- **Daniela** (ETT, del 15 al 16/10): el jueves 15 salía planificada de correturnos en el 1096MJY sin estar de alta.
- **Alejandro Duarte** (ETT, del 13 al 14/10): igual.

Doble planificación no había: cada día cubría una sola plaza, y la base no deja dos personas en la misma plaza el mismo día (`ex_asig_plaza`).

Ahora, en la misma transacción, `moverConElAlta`:
- **Si el alta se retrasa**, nada puede empezar antes de que entre. Lo que acababa antes del alta nueva se quita y lo que la cruza empieza ese día. Vale para las plazas del planificador, el turno, la situación y el patrón de libranza. Es `recortar` de la baja, por el otro extremo.
- **Si el alta se adelanta**, el turno, el «Activo» y el patrón que arrancaban en el alta vieja arrancan en la nueva. Las plazas **no**: adelantarlas sería planificarle días que nadie ha decidido.
- **En los dos casos** se mueven el contrato del convenio de ese periodo y el inicio previsto de su candidatura, si eran el alta vieja.
- **Con el contrato anterior seguido** (de ETT a propia), no se toca nada: lo de antes es de aquel contrato.

Cada cosa movida queda en el historial de la ficha, y la pantalla dice qué se ha movido. **db/202** arregla a Daniela y a Alejandro.

Hay otras seis personas con el turno empezando de uno a tres días antes de su alta, todas de septiembre. A Harroun Abdelhak le pasa también con una plaza; a Franklyn de León, con el «Activo». No consta en su historial ningún cambio de alta, así que no se tocaron: están en [[Estado y pendientes]].

**La jornada, que la ficha no recibía.** A todo el mundo le salían «40 HORAS» y el salario de 40, también a quien tiene 32: ahora va la de su contrato, o la de su candidatura si aún no lo tiene.

### «Corregir contrato»: el tipo mal puesto al darle de alta (27/10/2026)

Camilo: *«a Maria Del Pilar Torres Galan le dieron de alta en ETT el 24/10 por equivocación, es plantilla propia»*. Ella no tenía candidatura, y hasta hoy el tipo solo se podía corregir desde Selección, cambiando la candidatura (el caso de Aaron Borja, 13/10). Sin candidatura no había forma.

Ahora está **«Corregir contrato»** en las acciones de la ficha (`plantilla.corregirContrato` → `conductores.repo.corregirTipoContrato`):

- Cambia ETT ↔ propia **el mismo contrato, con la misma fecha de alta**. Queda en el historial: «ETT · GiGroup → Plantilla propia (corregido desde su alta)».
- **Solo en sus primeros 30 días**, como en Selección: uno más viejo no es un error de alta. Si de verdad pasa de la ETT a propia, eso es otro contrato y va por «Pasar a propia».
- **Tráfico no lo toca**: es de RRHH.

Comprobador: `scripts/comprobar-corregir-contrato.js`.

### «Anular el alta»: el nuevo que no llegó a trabajar (05/11/2026)

Camilo: *«Habilita un botón para los nuevos, solo para la gente en plantilla en la cual el sistema sepa si ha hecho horas o no: si Jordan Stiven Mojica Moreno se dio de alta ayer el 4 y no tiene horas ni el 4 ni el 5, entonces se le anula el alta con ese botón»*.

**Anular no es dar de baja.** Una baja deja un contrato de uno o dos días en su historial, en la nómina y en lo que va a la gestoría. Anular es que el alta no existió: se **borra** su contrato abierto y lo que colgaba de él (plazas del planificador con sus días, turno, situación, libranzas y el contrato del convenio), como ya hacía «Dar de baja» con un alta futura. La persona, sus documentos y sus cuentas de BOLT se quedan, y se le puede volver a dar de alta. En el historial de la ficha queda «plantilla propia · 04/11/2026 → anulada, no llegó a trabajar · <motivo>», con quién y cuándo. El motivo es obligatorio.

**El botón** (`plantilla.js`, acción «Anular el alta», al lado de «Dar de baja») sale solo a los **nuevos**: contrato abierto de **hace 30 días como mucho** (la ventana de «Corregir contrato») o que aún no ha empezado, y **no** al que viene de otro contrato sin un día de corte (el paso de la ETT a propia: ese sí trabajó). Está **encendido** solo si el sistema sabe que no ha trabajado; si no, sale **apagado y dice por qué** al pasar por encima. La regla vive en `conductores.repo` (`estadoParaAnular`, `porQueNoSeAnula`), y `anularAlta` la vuelve a comprobar dentro de la transacción, con el contrato bloqueado:

- **Que el sistema pueda saberlo**: una cuenta de BOLT suya o una prestada (cuenta fantasma) desde su alta. Sin cuenta no se ven sus horas, y sale apagado: «Enlázale su cuenta primero». Un alta que aún no ha empezado no lo necesita.
- **Cero segundos de trabajo efectivo** (viaje o espera, `fv_cat_situacion.efectivo`, como la nómina) desde las 00:00 de su alta, con sus cuentas y con las prestadas en sus días. Con un minuto ya no: «Ya ha trabajado: 32 h 22 min desde su alta, el primero el 24/10/2026. Si se va, dale de baja».
- **Las horas de BOLT al día** (`plantilla.service.horasDeBoltAlDia`: la tarea `state_logs_bolt` de la ingesta). Con la lectura parada, «no tiene horas» puede ser «no han llegado».
- **Nada de la nómina** en su contrato del convenio (liquidación, incidencias económicas, variables, regularizaciones, bonus, cierres de conciliación).
- **Tráfico no lo toca**: es de RRHH.

El componente `Listado` aprendió para esto que una acción de la ficha puede decidir **ella** si está encendida (`activa(d)`) y explicar por qué no (`ayuda(d)`, en el `title`). Antes solo admitía `activa: false` fijo.

Lo que **no** hace: no toca su candidatura de Selección (sigue donde la dejó el alta) ni avisa a la Seguridad Social, a la gestoría ni a la ETT; el diálogo lo recuerda. Una persona sin ningún contrato se ve en la lista como «Baja en la empresa», igual que tras cancelar un alta futura.

Comprobador: `scripts/comprobar-anular-alta.js` (las reglas, sin base). Probado además contra la copia local de la base: un alta de ayer con cuenta y sin horas se anula y se lleva turno, situación y plaza; sin cuenta, con horas (ficha 515) o pasada de la ETT a propia (ficha 104), no.

### Lo que pide la ficha, también en «Datos»

Para que la ficha se pueda completar desde Plantilla, el formulario de **Datos** trae lo que pide y no era una columna de la persona (`plantilla.service.campos`):

- **Fecha de expedición y de caducidad del carné**, detrás del estado civil, como en Selección. Se guardan en el **documento del carné** (`documentos.service.prepararFechasCarne`): sin el carné subido no hay dónde ponerlas, y se dice. Caducar antes de expedirse se rechaza.
- **IBAN / nº de cuenta**, con la Seguridad Social. Va **cifrado** y **nunca sale a la pantalla**: el campo aparece vacío y su ayuda dice si ya hay uno («Guardado: •••• 1234»); vacío no lo toca. En la auditoría queda que cambió y sus cuatro últimas cifras.

**Se comprueba todo antes de guardar nada**: si las fechas no valen, el formulario entero se queda sin guardar. Tráfico no ve ni cambia ninguno de los tres. La hoja de la persona enseña **Carné** y **Cuenta** en «Datos personales».

Las dos reglas viven en un solo sitio y las usan Selección y Plantilla: las fechas en Documentos (`prepararFechasCarne`, `fechasCarne`) y el IBAN en Conductores (`guardarIban`, `ibanEnmascarado`). Antes solo estaban en Selección. De paso, la ficha de Plantilla **dejó de mandar al navegador el IBAN cifrado**, que viajaba con el resto de la fila.

### Lo que cabe en cada casilla (09/10/2026)

Mercedes, rellenando los datos de una candidata en Selección: *«value too long for type character varying(10)»*. Era una casilla de la dirección: **número, escalera, piso, puerta y código postal admiten 10 caracteres**, y «Entreplanta» o «Centro izquierda» no caben. PostgreSQL no dice cuál es.

- **Antes de guardar** se comprueba el largo de cada campo contra la propia base (`services/repo/largos.js`, que lo lee de `information_schema` una vez por proceso). El aviso dice qué casilla es: «Piso» admite como mucho 10 caracteres y «Bajo izquierda» tiene 14: abrévialo. Vale para Plantilla, Selección y la ETT, que guardan por `conductores.repo.actualizar`, y para los campos del proceso de Selección (`candidaturas.repo.guardarProceso`).
- **En el formulario** cada casilla de texto lleva su tope (`max` → `maxlength`) y no deja escribir más.
- **No se amplían las columnas**: `direccion` es una columna calculada con esas piezas, y PostgreSQL no deja cambiar el tipo de una columna que usa otra calculada. Ampliarlas pediría rehacerla.

### La jornada, dentro de «Editar datos» (06/10/2026)

Camilo: *«en Editar datos mete el botón de la jornada, que se edite allá adentro»*. El formulario lleva al final un apartado **Contrato** con la **Jornada**, solo si la persona tiene contrato abierto. No es un campo de la ficha: son las horas del contrato abierto, una **novación** con su historial ([[RRHH]]), así que se guarda por su camino (`POST /plantilla/api/conductor/:id/jornada`) y solo si cambió. Si en el mismo formulario cambian otros campos, van primero por el `PUT` de siempre y después la jornada. El botón «Jornada» de la cabecera se fue.

### Extras (06/10/2026)

En su sitio está **«Extras»**, para quien sigue de alta. Pregunta **de qué meses** (uno o varios, con casillas). Se ofrecen desde **julio de 2026**, que es desde cuando hay datos en la base, hasta el **mes en curso**, y por defecto viene marcado el último mes cerrado. Baja un solo Excel con el mismo formato que «Extras pendientes» de quien se va: el resumen de cada mes y una pestaña por mes, **día a día** (`GET /nominas/extras.xlsx?conductor=…&meses=2026-08,2026-09`). Todo el detalle, en [[Nominas#Día a día (06/10/2026)]].

El mes en curso va con lo trabajado hasta hoy. Los días que aún no han llegado salen en gris con «Aún no ha llegado», y el de hoy con «el día va a medias». Su MBO por horas extra sale bajo, porque se mide contra el objetivo del mes entero: el Excel lo avisa.

## La foto de la persona (24/09/2026)

La ficha lleva la foto de cada persona **en la cabecera, al lado del nombre**: un cuadrado fijo de 96 px en el que la foto **se ajusta** (`object-fit: cover`). Da igual que sea vertical, apaisada o un selfie: llena el cuadro sin deformarse y se recorta lo que sobra.

**Sin foto se pinta una silueta** con los colores del tema: el fondo de las tarjetas (`--tc-card2`) y el gris apagado (`--tc-muted`). No hay una imagen por tema: cambia sola al pasar de claro a oscuro o al azul. Si la foto existe pero el almacén no la da, también sale la silueta, y no el icono de imagen rota.

**Es un documento más**, de tipo `foto` (db/147), en el mismo almacén que los papeles. Así se gana sin escribir nada nuevo: subir otra deja la anterior como no vigente en vez de pisarla, se sirve por el ERP con sus permisos (`GET /plantilla/api/conductor/:id/foto`) y queda en la auditoría quién la subió. No es obligatoria para nadie ni entra en lo que se exige para contratar.

Tres detalles que se decidieron a propósito:

- **Se reduce en el navegador antes de subirla**: la foto de un móvil pesa 4-5 MB y aquí se ve en 96 px. Con el lado largo a 640 px y en JPEG queda en ~100 KB. El servidor pone un tope de 3 MB para quien llame a la API sin pasar por la pantalla.
- **La ficha trae el id del documento, no la imagen**, y la pantalla la pide con `?v=<id>`: el navegador la guarda un día y solo la vuelve a bajar cuando alguien sube otra, que es otra URL.
- **Es dato personal**: la ve quien ve la ficha, y la cambia quien puede cambiar sus datos. Tráfico no ve el botón, y si llamara a la API a pelo, el servicio se lo niega.

**También en Selección y en la ETT** (24/09/2026), en la cabecera de la ficha de la candidatura, y es **la misma foto**: es de la persona, no de la candidatura, igual que el DNI. Se sube en cualquiera de las tres pantallas y se ve en las otras dos. En Selección **es opcional**: no sale en «Falta por completar» ni en la lista de papeles que se piden, y no frena ningún alta.

Para eso la lógica se movió a **Documentos** (`fotoDe`, `foto`, `subirFoto` en `documentos.service`), que es donde se guarda: las reglas —qué archivo, cuánto pesa, quién la cambia— se escriben una vez. Y el cuadro, la silueta y la subida son el componente compartido `FotoPersona` (`public/assets/js/fotoPersona.js`), cargado en todas las pantallas desde `layout-gestion`.

El botón de la cámara va **siempre visible** en la esquina, no al pasar el ratón: en un móvil no hay ratón. El hueco en la cabecera es una opción nueva del [[Componentes de la casa|Listado]], `detalle.avatar(d, hueco)`, que funciona como `pinta` en los bloques.

**Pegar una imagen** (26/10/2026). Camilo: *«habilita el pegado de imágenes en la foto de los conductores, que sea solo poner encima el cursor y pegar la imagen que traigo»*. Con el cursor encima de la foto, **Ctrl+V** guarda la imagen copiada (de una web, de una captura o de otro programa), reducida y por el mismo camino que la cámara. Al pasar el ratón sale «Pega con Ctrl+V». Solo cuenta si lo pegado es una imagen y el cursor está encima de la foto: pegar texto en una casilla sigue igual. Vale en Plantilla, Selección y la ETT, porque es el mismo componente.

## Quien ya se fue: su último contrato, no «Plantilla propia» (20/10/2026)

La ficha cogía el tipo de contrato del periodo **vivo**, y quien ya está de baja no tiene ninguno. Sin él, la cabecera ponía **«Plantilla propia» por defecto**. Camilo lo vio con María del Pilar Torres Galán, de GiGroup, el día después de su baja: *«Cambia a María del Pilar de plantilla propia a ETT»*. Su contrato ya era de ETT; lo que mentía era la pantalla. El 20/10/2026 eran **94 de las 275 personas de baja**.

Ahora la lista trae también el **último contrato** de quien se fue (`ultimo_tipo`, `ultimo_ett_nombre`, `ultimo_jornada_horas`, `ultimo_alta`, en el mismo `LATERAL ultimo` de la baja). La cabecera y «Origen y contrato» de la ficha lo usan cuando no hay uno vivo: *«ETT · GiGroup · 40 h/semana · alta 01/08/2026»*. Si no hay ninguno, no se dice nada. «Volver a dar de alta» propone ese mismo contrato.

La **tabla** y el **Excel** siguen sin atribuirle contrato a quien ya no está («SS / ETT» y «Contrato» vacíos), a propósito: allí se mira quién está contratado por quién **hoy**.

## Lo que se borró, y el fallo que apareció al ir a borrarlo

`/fichas`, `/libranzas` y `/agenda` **se borraron** el 15/09/2026. La agenda de tráfico era un segundo sitio para mirar lo que ya está aquí —turno, libranzas, coche, teléfono— y encima era la única pantalla que **escribía** en la hoja `AGENDA_V2`. `/fichas` era un expediente montado sobre un Excel para tapar la falta de información: dos sitios para lo mismo, y el de menos datos era el que tenía los papeles en una hoja.

Pero no se fueron de balde. Al mirarlas apareció un fallo que llevaba **desde que la agenda pasó a PostgreSQL**:

> `repo/agenda` escribía `'SI'` en las columnas de casilla —ACTIVO y los siete días de libranza— y el motor las lee con `esCheck`, que solo acepta `true`, `'TRUE'` o `'VERDADERO'`. En la hoja esas columnas eran **checkboxes** y Google devolvía booleanos; al reconstruirlas desde la base se escribió texto.
>
> **Resultado: los 214 conductores salían del motor con `activo: false` y sin una sola libranza.** En silencio, sin que nada fallara.

`activo` resultó no usarlo nadie. `libra` sí: de él cuelgan `services/control`, `services/reportes` y `services/vistaFinal` —que alimenta el reporte de horas de Control—. Los tres creían que no libraba nadie. Arreglado devolviendo booleanos: de 0 a **171 conductores con libranza**, los mismos 171 que enseña esta pantalla. Ver [[Flota viva]].

## El legajo: el código de la gestoría (25/11/2026, db/284)

Fase 0 del [[Plan RRHH y nominas]]. El encargo pedía un campo nuevo «Código gestoría», obligatorio y único, para cruzar cualquier fichero de la gestoría por el número de empleado y nunca por el nombre (la gestoría corta los apellidos largos). **Ese campo ya existía: es el `legajo`**. Camilo: *«Sí, reutiliza Legajo, solo plantilla propia»*.

- **Formato**: seis cifras con ceros delante («000057»), como los 258 que había el 25/11 (ninguno repetido). «57», «0057» o « 57 » se guardan como «000057» (`modules/Conductores/legajo.js`), y la base lo exige (`ck_conductor_legajo`): dos maneras de escribir el mismo número no pueden acabar siendo dos legajos.
- **Único**: si se pone uno que ya tiene otra persona, la ficha dice de quién es («El legajo 000057 ya lo tiene Pérez, Ana (ficha 12)»).
- **Obligatorio para la plantilla propia en alta, sin imponerlo**: no puede ser `NOT NULL`, porque la gestoría lo da después del alta. Faltar es un hueco de la ficha («legajo de la gestoría» en «Fichas con huecos») y tiene su tarjeta, **«Sin legajo»**, que filtra la lista. La ETT no lo necesita (la contrata la agencia). El 25/11 lo tenían 94 de 165 de plantilla propia en alta.
- **Cargarlos de un Excel**: botón **«Legajos»** en Plantilla (no para Tráfico) → quién falta, las últimas cargas y «Cargar del Excel». Vale cualquier hoja con una columna de DNI/NIE y otra de legajo («código», «nº de empleado»…), con la cabecera en cualquiera de las 15 primeras filas. Se cruza **por el DNI** (sin guiones ni espacios, y sin ceros delante en un DNI). Primero se enseña qué se va a hacer; nada cambia hasta confirmarlo.
  - Se rellena **solo a quien no tiene**.
  - **No se toca y sale como incidencia**: quien ya tiene otro legajo, un legajo que ya es de otra persona, un DNI que no está en el ERP, un DNI que tienen dos fichas, una fila sin DNI o con un legajo que no es un número, y el mismo legajo con dos DNI (o el mismo DNI con dos legajos) dentro del fichero.
  - Se avisa, pero se pone, a quien para nosotros es de ETT o está de baja.
  - La carga queda apuntada con su original y sus incidencias, y **el mismo fichero no se carga dos veces** (ver [[Ficheros importados]]). Los cambios van al libro con el motivo «Legajos cargados del fichero «…»».
- Código: `modules/Conductores/legajos.service.js` (leer, cruzar, cargar), `conductores.repo` (`personasParaLegajos`, `ponerLegajos`, `propiaSinLegajo`), rutas `GET /plantilla/api/legajos` y `POST /plantilla/api/legajos/cargar`. Prueba: `test/legajos.test.js`.

## Lo que aún no está bien

`modules/Conductores/conductores.repo.js` son ~1.236 líneas con reglas dentro que son de servicio: qué campos puede tocar cada rol, qué pasa al dar de baja. Se movió el módulo primero porque mover y partir a la vez es cómo se pierde una ruta sin enterarse.

`services/repo/alta.js` sigue fuera del módulo, pero ya solo lee (`porTelefono`, `partirNombre`) y hace el paso a propia. **Dar de alta** se mudó a `conductores.service.realizarAlta` el 01/10/2026 —el mismo código—, y el paso a propia recibe de quien llama la comprobación de papeles de Selección (`faltaPara`) en vez de ir a buscarla a su repositorio. Ver [[ARQUITECTURA]].

## La modalidad de 40 horas: 40x5 y 40x4 (05/11/2026, db/229)

Un contrato de 40 horas se reparte en **5 días (40x5)**, que es la de por defecto, o en **4 días (40x4)**, 10 horas al día, para correturnos de 4 días. Al contratar (por ETT o propia), en la ficha y al pasar a plantilla propia, el desplegable de Jornada ofrece las dos.

- **Dónde se guarda:** `jornada_dias` en `conductor_periodo_empleo` y en `candidatura` (db/229). Vale 4 o 5 solo con 40 horas; en el resto va vacío. Todo contrato abierto de 40 horas quedó en 5.
- **Un solo sitio para leerla:** `modules/Conductores/jornada.js` (`parseJornada`, `valorJornada`, `OPCIONES_JORNADA`, `diasDeCt`). Ningún alta escribe la pareja a mano.
- **Al contratar** se elige la modalidad en el desplegable. Si la candidatura ya tenía 40 horas, sale 40x5 por defecto: hay que cambiarla si es de 40x4.
- **Planificador:** la tarjeta del cuadrante lleva el ítem **40x4** junto a «libra» o «días». El 40x5 sale como siempre, sin ítem. La vista vertical todavía no lo muestra.
- **Días que exige un correturno de 40x4:** 4 (`diasDeCt`). Pendiente de decidir: un correturno de 40x5 cuenta hoy 6 días, porque lo lee el catálogo `cat_jornada.dias_ct`, y la modalidad dice 5. Mientras no se decida, se queda en 6.
- **Límite:** el generador de vacantes sigue ofreciendo 32 y 40 por días cubiertos. La modalidad se elige al contratar, no desde la vacante.
- **Ley:** 40x4 son 10 horas al día. El Estatuto fija 9 horas diarias salvo que el convenio diga otra cosa: hay que comprobarlo antes de ofrecerlo.
- **Comprobador:** `node scripts/comprobar-jornada-modalidad.js`.

## El expediente de RR. HH. (26/11/2026)

El «expediente del conductor» del [[Plan RRHH y nominas]] (piezas comunes). En la ficha de Plantilla, el bloque **«Expediente de RR. HH.»**, debajo de la hoja: lo de cada módulo de una persona, sin calcular nada nuevo (`modules/Conductores/expediente.service.js`, ruta `/plantilla/api/conductor/:id/expediente`).

| Sección | Llave | De dónde sale |
|---|---|---|
| Vacaciones | `/vacaciones` | el saldo de [[Vacaciones]] (y lo programado) |
| Ausencias y bajas médicas | `/ausencias` | las ausencias de 12 meses por decisión y sus bajas ([[Ausencias]]) |
| Permisos de este año | `/ausencias` | el saldo de permisos del convenio |
| Faltas y sanciones | `/disciplina` | [[Faltas y sanciones]] |
| **Todo lo que se le ha comunicado** (27/11/2026) | la de cada canal | firmas, comunicados y SMS certificados juntos, por fechas (lo último arriba), con su estado y el certificado; solo lo de las secciones que ya viajan, así que sin la llave de un canal ese canal no sale. Va justo antes de las firmas. |
| Cartas y documentos a firma | `/firmas` | [[Firmas]] |
| Descuentos en nómina | `/descuentos` | [[Descuentos en nomina]] |
| Finiquito | `/finiquitos` | [[Finiquitos]] |
| Efectivo por entregar | `/recaudacion` | [[Administracion\|Recaudación]] |
| Comunicados recibidos | `/comunicados` | [[Comunicados]] (y si pulsó «Lo he leído») |
| SMS certificados | `/sms` | [[SMS certificado]] (estado y certificado de entrega) |
| Nómina por meses | `/gestoria` | (4.7 del plan, 26/11/2026) por mes de nómina: la línea de la proforma de A3 (bruto, líquido, días cotizados, IT; `modules/Gestoria/historico.js`), las variables para A3 y lo descontado. Sin calcular nada |

- **Cada sección solo si quien mira tiene la llave de su módulo**: la ficha de Plantilla la abre mucha gente y aquí hay datos de salud y de dinero. Lo que no puede ver **no llega** a la pantalla (no se esconde: no se manda); abajo se dice cuántas partes no se enseñan. Una sección que no se puede leer sale con su error, sin tumbar las demás.
- Cada sección lleva «Abrir» a su módulo.
- Con producción (solo lectura), las ocho secciones de una persona en unos 4 s desde fuera de Render; el bloque se carga aparte de la hoja.
- Prueba: `test/expediente.test.js`.
