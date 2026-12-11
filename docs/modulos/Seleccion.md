---
tags: [modulo, seleccion, rrhh, contratacion, vacantes, ett]
aliases: [Selección, Contratación, Bolsa ETT]
---

# Selección

Cómo entra alguien a trabajar en Telecab: se abre el hueco, se busca a quien lo llene y se le lleva hasta el alta. Vive en `modules/Seleccion/` y son **cuatro pantallas contando una sola historia**, por eso comparten módulo:

```
Generador  →  Vacantes  →  Selección  →  Planificación
                             ETT
```

| Ruta | Pantalla | Qué hace |
|---|---|---|
| `/generador` | `vistas/generador.ejs` | Tráfico arma el puesto que falta: por hueco o por recambio |
| `/vacantes` | `vistas/vacantes.ejs` | El tablero de lo que hay que reclutar y en qué estado va |
| `/seleccion` | `vistas/seleccion.ejs` | El candidato, de un teléfono a la ficha de alta firmada |
| `/ett` | `vistas/ett.ejs` | Lo mismo por la agencia: se pega la tabla del correo |

La **vacante es el enlace** entre las cuatro: la abre el generador, la reclutan Selección o ETT, y muere *cubierta* (entró alguien) o *anulada* (ya no hace falta).

## Las piezas

```
generador.controller.js  generador.service.js     armar la vacante
vacantes.controller.js   vacantes.service.js      el tablero
                         vacantes.repo.js         SQL de la vacante y sus plazas
seleccion.controller.js  seleccion.service.js     el proceso del candidato
ett.controller.js        ett.service.js           la bolsa de la agencia
                         ett.excel.js             el fichero que se manda a la agencia
                         candidaturas.service.js  la candidatura con la persona: abrir, guardar, contratar
                         candidaturas.repo.js     SQL de la candidatura (1.200 líneas)
                         exigencia.repo.js        qué le falta a alguien para poder entrar
                         incorporaciones.service.js  la puerta de las incorporaciones (Planificación)
                         incorporaciones.repo.js  quien entra a cubrir una vacante
```

Desde fuera del módulo se entra por un `.service`, nunca por un `.repo` — ver [[Reglas de la casa]].

> [!note] Barcelona tiene esta misma Selección y esta misma ETT (db/320, 02/12/2026)
> En `/barcelona/seleccion` y `/barcelona/ett`, sobre las mismas tablas. Los controladores son fábricas por sede (`crear({ sede })`) y todo lo que lista, abre o manda a la agencia lleva la sede ('madrid' por omisión). La sede de una candidatura es la de su ficha. Madrid ve solo lo suyo, también por el id. Al dar de alta a alguien de Barcelona se le abre el contrato de allí (`sede_contrato`) y no hay aviso al planificador. Está contado en [[Barcelona]], «Selección y ETT».

## Lo que identifica es la candidatura, no el teléfono

`modules/Seleccion/seleccion.service.js` lo dice en su cabecera: el teléfono sirve para **buscar** a alguien —es lo primero que se sabe de un candidato— pero **no identifica**, porque una persona puede cambiar de número y haber tenido dos procesos. La clave es el id de la candidatura.

Antes de abrir nada, `/seleccion/api/telefono/:tel` contesta qué hay detrás de ese número: si tiene proceso vivo, si ya existe su ficha y si está en [[BOLT]]. Con eso se decide entre continuar, restaurar o empezar de cero.

Un candidato es **una fila de `conductor` sin periodo de empleo** (`modules/Seleccion/candidaturas.service.js` y su repositorio). No es un apaño: es literalmente lo que significa "todavía no trabaja aquí", y desde el primer día le da lo que la hoja nunca tuvo — que su DNI no se repita y que su teléfono no sea el de otro. Ver [[Base de datos]].

La regla de reparto: **en la candidatura solo vive el proceso**. El nombre, el DNI, la dirección y el NAF son de la persona y ya tienen tablas, así que `guardar()` reparte — lo que es campo de `conductor` va por la puerta de Conductores (`conductores.service.actualizar`), y solo lo del embudo se escribe en la candidatura. No se copia nada.

Desde el 01/10/2026 eso se ve también en los ficheros: lo que toca a la persona está en `candidaturas.service.js`, que entra por `Conductores/conductores.service` y `Documentos/documentos.service`; el SQL de la candidatura está en `candidaturas.repo.js`, en funciones pequeñas. Antes el repositorio entraba en el de Conductores por un puente. Ver [[ARQUITECTURA]].

> [!warning] Vacantes y «Generar vacantes», retirados (23/11/2026)
> Camilo: *«vamos a eliminar completamente el módulo de vacantes en RRHH y Generar vacantes en tráfico, se harán directamente desde el planificador»*. Las pantallas `/vacantes` y `/generador` ya no existen (un enlace viejo lleva al planificador) y la plaza se reserva desde el cuadrante: ver [[Planificacion#Plazas reservadas: adiós a las vacantes (db/277, 23/11/2026)]]. Lo de abajo sobre vacantes es historia.

## La vacante cuesta plazas, no unidades

`modules/Seleccion/vacantes.repo.js`: una vacante es un conjunto de **plazas reales** que se prometen a alguien que todavía no está. Antes era una fila de hoja con las matrículas metidas en una celda en JSON; ahora son plazas colgando, y eso cambia tres cosas que se notan:

- Se sabe qué plaza está comprometida, así que el planificador puede pintarla reservada y **no se puede prometer el mismo sitio dos veces**.
- Existe el **recambio**: una vacante sobre una plaza que tiene dueño y se va a quedar libre. Antes solo se sabían generar vacantes de huecos vacíos, que es la mitad del trabajo.
- Selección la señala por clave foránea, así que se puede contestar "quién viene a esta plaza y cuándo".

**La jornada no se teclea**: sale de las plazas. Un fijo lleva su coche toda la semana, son 40 h; un correturnos cubre los descansos de dos o tres coches, y con 4 días son 32 h y con 6 son 40. Quien monta la vacante elige plazas; el contrato que se ofrece lo dice `cat_jornada.dias_ct`.

Una vacante **viva** es *abierta* o *en proceso*, que no es lo mismo que "no cerrada": una anulada tampoco está cerrada y no hay que reclutar para ella. Y el número que dice cuánto coche está esperando gente es la **suma de plazas**, no el recuento de vacantes: una de correturnos puede valer por seis.

> [!note] La limpieza del 24/09/2026 (db/146)
> El módulo se estrenó sin que nadie supiera bien cómo usarlo: entre el 10 y el
> 21/09 se crearon 27 vacantes, casi todas en tandas de un minuto, que no
> respondían a ninguna plaza real. Se borraron **24** y se quedaron las tres que
> tienen a alguien contratado colgando (6, 15 y 20). Ojo: la candidatura se
> enlaza por clave foránea, pero `candidatura.vacante_ref` e
> `incorporacion.vacante_id` guardan el **código como texto** y sin clave: borrar
> una vacante no las avisa, las deja apuntando a nada. Lo borrado está copiado en
> `vacante_archivo_20260924` y sus dos tablas hermanas, por si hay que devolverlo.

## El generador: hueco y recambio

`modules/Seleccion/generador.service.js` arma el puesto de dos maneras, y la segunda es la que faltaba:

- **Hueco** — la de siempre. Un correturnos se monta encadenando los días de descanso de varias matrículas: los turnos fijos libran 2 días y en esos 2 entra el CT, así que cada matrícula aporta un **bloque que se coge entero**. Se pide por contrato (32 h = 4 días = 2 bloques; 40 h = 6 días = 3), y lo dice `cat_jornada`, no una lista escrita en el código. Los bloques tienen que tener días **disjuntos** —nadie está en dos coches el mismo día— y se prefiere la misma zona; si no completa, se propone la más cercana por coordenadas (haversine sobre `base_zona`).
- **Recambio** — a alguien se le va a sacar. Se elige a la persona y la vacante sale sola de lo que ocupa hoy: sus plazas, su zona, sus libranzas, los días que cubre, y el contrato que corresponde a eso.

La fuente es el tablero de PostgreSQL, y se entra por la puerta de Planificación (`modules/Planificacion/tablero.service`). Un hueco de CT es un día en que el coche descansa y el tramo de ese turno se queda sin nadie según `f_cobertura`.

`GET /generador/api/plantilla` sale ordenada **por quien menos horas hace**, que es por donde se empieza a mirar a quién se sustituye.

## Los papeles son de la persona

El catálogo de documentos que pide la ficha de alta vive en `modules/Seleccion/seleccion.service.js` (`DOCUMENTOS`) **y en ningún otro sitio**: DNI y reverso, carné de conducir y reverso, certificado bancario, vida laboral y certificado de delitos sexuales. Cuando esa traducción estaba repartida entre la vista y la ruta, añadir un documento eran dos ficheros, y olvidarse de uno dejaba un papel que se pedía pero no se guardaba.

Se suben de tres maneras, y las tres acaban en el mismo sitio: desde el explorador, **arrastrando** el fichero sobre su línea, o **poniendo el ratón encima y pegando** el pantallazo con Ctrl+V. El pegado no se puede enganchar a la fila —el evento va al elemento con el foco o al documento—, así que se escucha una vez en el documento y se mira sobre qué línea está el ratón.

**No se piden fechas al subir.** Eran dos fechas tecleadas por papel con la imagen delante, y por eso salían mal: en un alta real el carné decía 12/12/2024 donde el papel ponía 12/02/2024. Quien quiera el aviso de caducidad puede ponerla después desde la ficha.

En **Barcelona**, el **certificado de delitos sexuales** se pide pero no es obligatorio (11/12/2026): ni para la ficha de alta ni para pasar a RRHH o a propia. Lo decide la sede de la ficha, con `exigencia.repo.OPCIONALES_DE_SEDE`; en Madrid sigue siendo obligatorio.

El **reverso** del DNI y del carné se piden pero no son obligatorios (`db/139`): el frente lleva lo que la gestoría necesita, y la cara de atrás a veces no se consigue. La **Tarjeta VTC** dejó de ser obligatoria (`db/138`) por un motivo más tonto: el sistema bloqueaba el alta por un papel que él mismo no ofrecía subir en ninguna pantalla.

Los documentos van colgados del `conductor_id`, no de la candidatura: quien se cae del proceso y vuelve seis meses después **no tiene que traer otra vez el DNI**. Los bytes van a Drive por la puerta de [[Documentos]]; lo que queda en la base es el índice con su tipo y su caducidad.

Selección también genera la **ficha de alta en PDF** con sus adjuntos (`POST /seleccion/api/candidatura/:id/ficha-pdf`, apoyada en `services/fichaAlta.js`) y geocodifica la dirección del candidato.

**La ficha de alta se guarda como un documento más** (24/09/2026, `db/149`, tipo `ficha_alta`). Antes se subía a la carpeta de Drive de la persona sin apuntarla en el almacén de documentos: se veía con el enlace del aviso que sale al generarla y, al cerrarlo, no había forma de volver a ella desde el ERP. Ahora sale al final de **Documentos** en Selección («Ficha de alta · generada el …», con **ver** y **rehacer**) y en los documentos de su ficha de **Plantilla**. Rehacerla deja la anterior como no vigente, como cualquier papel. No es obligatoria: quien entró antes no la tiene. Las fichas generadas antes del 24/09 siguen en su carpeta de Drive pero no en la lista: para que salgan, basta con volver a generarlas.

**Los días de libranza en la ficha** (25/11/2026). Camilo: *«que también estén por ahí los días de libranza que apuntamos al darle de alta»*. Fila **«DÍAS DE LIBRANZA»** en *Datos laborales*, debajo de la jornada, con los días enteros («Lunes y martes»): los mismos que la columna «Libra» de Plantilla: los de **su plaza del planificador** y, si aún no tiene plaza, los apuntados a mano (en el alta con «Días que libra», o en Plantilla). Se miran el día que empieza si todavía no ha entrado. Sin nada, la casilla sale en blanco y la ficha se genera igual (`candidaturas.service.conLibranza`, 25/11/2026: antes solo leía lo apuntado y salía en blanco para casi todos). Las fichas ya generadas no cambian: hay que rehacerlas.

RRHH la sigue enseñando **al momento**, con los datos de ahora (`/rrhh/doc?tipo=ficha_pdf`), pero **sin guardar otra copia** cada vez que alguien la abre (`fichaPDF(id, { guardar: false })`): antes cada vistazo dejaba un PDF más en la carpeta. Y la ruta de Selección ya no devuelve los bytes del PDF convertidos a JSON, que la pantalla no usaba. Desde Plantilla también se puede generar, por la persona aunque no tenga candidatura: ver [[Conductores#La ficha de alta, también desde Plantilla (24/09/2026)]].

## Descartar no es borrar

**Descartar deja rastro** porque es una decisión del proceso. **Borrar** es para lo que no debería existir —un teléfono mal tecleado, una fila duplicada, una prueba— y el servicio **se niega si la persona ha trabajado aquí**. Lo mismo con las vacantes: una recién generada se borra, pero si ya tiene candidato o se cubrió se *anula*, que deja rastro.

## Las fechas del carné se escriben en «Datos» (24/09/2026)

La ficha de alta exige **fecha de expedición y de caducidad del carné**, y no había dónde escribirlas: se veía el aviso *«la ficha no está completa: falta Fecha de expedición del carné…»* sin forma de arreglarlo desde Selección. Ahora están en el formulario de **Datos**, en *Identidad*, apiladas bajo el estado civil y al lado de la lista del sexo, que ocupa tres filas (`filas: 3`, opción nueva de `Dialogo.formulario`).

**No son columnas de la persona**: son las fechas del **documento del permiso** (`documento`, tipo `permiso`, vigente). Por eso no están en `CAMPOS` y no las guarda el repositorio: `seleccion.service.guardar` las aparta y las escribe con `documentos.service.actualizar`, que deja su rastro de auditoría. La ETT guarda por esa misma puerta; si fuera directa al repositorio, en su formulario las fechas se escribirían y se perderían sin avisar.

Tres reglas, las tres **antes de guardar nada**: si no hay carné subido se dice (*«súbelo en Documentos y luego pon las fechas»*) en vez de guardar medio formulario; la fecha tiene que ser válida; y la caducidad no puede ser anterior a la expedición.

## Qué se exige para contratar

## Dar de alta: el final del recorrido (18/09/2026)

El botón que cierra Selección se llama **«Dar de alta»** y deja a la persona dada de alta, no «esperando a RRHH». Cuando se pulsa ya está todo hecho: contrato abierto, turno puesto y cuenta de [[BOLT]] enlazada. Las dos paradas que había después —«Listo para RRHH» y «Pendiente de alta en Ballenoil»— no añadían nada que la persona necesitara para trabajar, y **Ballenoil ya no forma parte del alta**.

Lo que le falta a partir de ahí no es papeleo nuestro: es un coche. Por eso el aviso al planificador nace **siempre** ([[Planificacion]]):

- **Con vacante** → la alerta trae las plazas prometidas y se acepta (coloca todo o nada) o se rechaza (al banquillo, y la vacante vuelve a abrirse).
- **Sin vacante** → la alerta solo dice «hay alguien nuevo sin coche» y **se va sola** en cuanto se le da una plaza en el cuadrante **o deja de estar de alta** (28/09/2026: Diana Madeline Álvarez, alta rápida de ETT el 24/09 y baja después, seguía saliendo con «dale una plaza»).

Las 32 fichas que estaban en «Listo para RRHH» el día del cambio se quedaron donde estaban: esa bandeja sigue funcionando hasta que se vacíe sola.

### La vacante puede llegar DESPUÉS del alta (24/09/2026)

La incorporación —el aviso que ve el planificador— se crea en el alta con la **foto de la vacante que tuviera la candidatura en ese momento**. A Víctor Jiménez le dieron de alta a las 08:02 sin vacante y se la pusieron a las 08:23: la candidatura la aceptó sin quejarse, pero la incorporación nunca se enteró, y el cuadrante siguió diciendo *«Sin plaza prometida»* con una vacante en proceso a su nombre. No estaba prohibido: simplemente no llegaba a ningún sitio.

Ahora `engancharVacante` avisa a la incorporación con `incorporaciones.ponerVacante()`, que rehace la foto con la misma función que el alta (`fotoDe`). Quitar la vacante también se propaga: la incorporación vuelve a quedar sin plaza. Dos límites a propósito:

- **Solo si la candidatura está en `alta` y la incorporación sigue `pendiente`**: la persona se dio de alta pero todavía no ha entrado. Si ya está colocada en el cuadrante, moverla es cosa del planificador, no de un campo de Selección.
- **Se conserva la fecha de entrada del alta**: que cambie la plaza no cambia cuándo empieza.

### La ficha no sale a medias

`fichaPDF` comprueba antes de generar que estén **todos los datos que el papel imprime** y los documentos obligatorios; si falta algo, lo dice y no genera nada. Una ficha con huecos no sirve, y el hueco se descubriría en la gestoría.

La **EMPRESA** de la ficha es **«TIBUS S.A»** desde el 11/12/2026 (Camilo: *«en la ficha del alta en EMPRESA tiene que salir "TIBUS S.A" en vez de "TIBUS LUXURY"»*). Es un fijo (`services/fichaAlta.js`, `FIJOS.empresa`), en las de Madrid y en las de Barcelona. Las fichas ya generadas no cambian: para que la lleve, hay que rehacerla.

Las fechas salen de la base ya escritas en **dd/mm/aaaa** (`to_char`), que es como las quiere la gestoría. Antes se formateaban en JS con `String(v).slice(0,10)` y sobre un `Date` de node eso da `"Thu Jul 06 2000 …"`: la ficha se mandaba con «Thu Jul 06» en la fecha de nacimiento ([[Trampas conocidas]]).

`modules/Seleccion/exigencia.repo.js` está fuera de los otros ficheros a propósito: lo necesitan **dos momentos que no se conocen entre sí** — Selección al pasar a RRHH, y los tres meses al convertir a alguien de ETT en plantilla propia (`services/repo/alta.convertirAPropia`). Si la lista viviera en uno de los dos, el otro tendría que copiarla, y en el sentido contrario habría un ciclo de dependencias.

La regla: **"obligatorio" no es una propiedad del dato, es de la relación**.

| Vía | Qué se exige |
|---|---|
| `propia` | el expediente entero: nombre, apellidos, DNI/NIE, fecha de nacimiento, sexo, correo, dirección, código postal, estado civil y nº de Seguridad Social |
| `ett` | lo mínimo para existir y abrirle cuenta en BOLT: nombre y DNI/NIE |

La agencia no da más por protección de datos y los papeles los manda después; exigirlos antes bloquearía a gente que **ya está trabajando**.

## La bolsa de empleo ETT

> [!note] «Alta a mano» en vez de «Alta rápida» (23/11/2026)
> Camilo: *«en la ETT quita el "Alta rápida", eso ya no se puede, toca que se deje solamente lo de "Pegar tabla del correo" y crear uno que diga "Alta a mano", en donde se tenga que inputar todo obligatoriamente»*. El alta a mano es **una fila de la tabla del correo escrita a mano**: nombre, apellidos, DNI/NIE (con su letra de control), teléfono (9 cifras), correo, dirección, código postal y fecha de nacimiento, todo obligatorio. La jornada, el turno y la entrevista, después, como con la tabla. Entra igual que una fila pegada (`candidaturas.service.procesarFila`): en la bolsa, en preselección y con su solicitud («Alta a mano»); si ya trabaja aquí, si ya estaba o si vuelve, lo dice. Ruta `POST /ett/api/alta-a-mano`. Lo de abajo sobre el alta rápida es historia.

Sus candidatos son candidaturas como las demás, con `canal = bolsa_ett` (`modules/Seleccion/ett.service.js`). Una tabla, dos puertas: en Selección se escribe un teléfono, aquí se pega la tabla del correo.

El extra son las **tandas** (`solicitud`): la unidad con la que se le contesta a la agencia. Pegar la tabla es abrir una tanda.

- El Excel se manda **por tanda entera** — es la respuesta oficial a una petición suya —, y por eso `GET /ett/api/comprobar` se niega si queda alguien sin decidir, y devuelve **sus nombres** con el error. Para todo lo demás está el Excel **de elegidos a mano** (`POST /ett/api/excel-elegidos`), que se puede generar las veces que haga falta.
- Se pregunta **antes** de descargar porque una descarga del navegador no sabe enseñar un error: si el servidor se niega, el fichero simplemente no aparece y no hay forma de saber por qué. Por eso las dos descargas no pasan por el envoltorio de JSON del controlador.
- La lista trae **también las cerradas**: a la agencia se le responde igual por quien no se presentó o no pasó.
- El nombre de la agencia sale de la variable de entorno `ETT_NOMBRE`, con `GiGroup` de último recurso, **y el orden en que se decide importa**: lo que manda el formulario solo gana *si trae algo*. Puesto delante, su vacío pisaba al configurado y el alta se caía por falta de nombre. El último recurso no es la palabra "ETT": ese literal llenó la base de 99 periodos que decían "ETT" a secas y no se sabía con quién estaba contratada la gente.

El Excel (`modules/Seleccion/ett.excel.js`) mantiene **exactamente** las columnas y el significado de la matriz de siempre, porque la ETT las lee tal cual; el color y la leyenda solo refuerzan lo que ya dice el texto. Son cuatro resultados: Contratado, Pendiente (de asignar), No pasa y No se presentó. Había un quinto, "Presentó", y se quitó: quien está entrevistado y sin puesto **es** el pendiente de asignar, y dos nombres para lo mismo solo confunden a quien lo lee.

### El alta rápida pide la jornada y el contrato (14/10/2026)

Camilo: *«Necesito en alta rápida poner la jornada (día o noche) y el contrato (40, 32, 20 horas), que lo de la jornada se asigne automática ahí»*.

Hasta ese día el «Alta rápida» de /ett no preguntaba ninguna de las dos. El contrato se abría **sin horas** (16 contratos de ETT abiertos así el 14/10, todos de esta puerta) y el turno se lo ponía el planificador al colocar a la persona en un coche. Sin turno nadie se puede planificar, y a uno no se le llegó a poner.

- **Jornada (Día / Noche)** y **Contrato (40, 32 o 20 horas)**, las dos obligatorias. La jornada sale de los turnos que se eligen al contratar (`turno.asignable`); los contratos son una lista del servidor (`ett.service.CONTRATOS`).
- **La jornada se pone sola en la ficha**, desde la fecha de alta, como en «Contratar» (`conductor_turno_hist`, origen `manual`). Es lo que lee el planificador: la persona sale ya de día o de noche en el banquillo. Las horas van al contrato. Las dos se escriben también en su candidatura.
- **Con vacante, la jornada sale de ella** si no se marca. Si se marca y no coincide, no se da el alta: quedaría de día en la ficha y de noche en el coche, y el planificador no corrige un turno puesto a mano. Si la vacante no es de un solo turno, hay que marcarla. Las horas no se bloquean, porque es el contrato que se firma, pero si no son las de la vacante el alta avisa.
- **Quien vuelve** (una ficha que ya existía) también recibe el turno. Hasta ahora solo lo recibía el alta nueva (`conductores.realizarAlta`).
- **Por qué 20 horas no está en `cat_jornada`:** ese catálogo solo tiene 32 y 40, y cada fila lleva sus `dias_ct`. Esos días deciden qué contrato ofrece una vacante de correturnos y cuántos días planifica el cuadrante. Meter ahí las 20 horas cambiaría las dos cosas sin que nadie lo haya pedido.

Comprobador: `node scripts/comprobar-alta-rapida.js` (33 casos).

### Y la dirección exacta (15/10/2026)

Camilo: *«en alta rápida incluye el dato para ingresar la dirección exacta del conductor, con el formato que tenemos actualmente»*.

Al final del formulario hay un bloque **«Dirección»**. Primero va la zona (barrio), que ya estaba. Detrás, la dirección **despiezada como en Selección y en la ficha**, que es como la pide la gestoría: tipo de vía, nombre de la vía, número, escalera, piso, puerta, código postal, localidad y provincia.
- **Las etiquetas y el límite de cada casilla vienen del servidor** (`CAT.campos`, de `conductores.CAMPOS` y de lo que cabe en cada columna), no de una lista en la pantalla. Así no pueden ser distintas de las de Selección.
- **Ninguna es obligatoria**, para que el alta siga siendo rápida. Lo que se escribe va a la ficha con espacios recortados, y las casillas vacías no se guardan.
- **Si algo no cabe**, no se da el alta y no se crea nada, porque se comprueba antes de crear la ficha (`largos.comprobar`). Sin dirección no se consulta nada de más.
- **Las coordenadas no se sacan solas.** Para el reparto por zona hay que geocodificar después desde Selección. Hacerlo en automático guardaría un punto que nadie ha mirado.

## La candidatura y el contrato no dicen cosas distintas (13/10/2026)

**Lo que pasó.** Aaron Borja González entró por InfoJobs con contrato propio (Tibus Luxury). Victor le dio de alta el 07/10 con el **«Alta rápida»** de /ett, que abre **siempre** contrato de ETT GiGroup. El 09/10 alguien le cambió aquí la candidatura a InfoJobs y TIBUS, pero eso no toca el contrato de la ficha, que es lo que lee el planificador, y le siguió pintando «ETT GiGroup». Su contrato se corrigió con **db/192**: el mismo contrato, con la misma alta (13/10) y 40 h.

**Para que no se repita:**

- **Al guardar los datos de una candidatura** (`candidaturas.service.contratoCoherente`): si la edición **cambia** el tipo de contrato que se deduce de la candidatura (ETT si el canal es la bolsa de ETT o el tipo dice «ETT»; si no, propia) y la persona tiene abierto un contrato **del otro tipo**, no se guarda en silencio. La pantalla lo explica y ofrece **«Corregir también el contrato»**: el mismo, con la misma alta, y queda en el registro de cambios de la ficha (`conductores.corregirTipoContrato`). Si lo que pasa es que **ahora** pasa de la ETT a plantilla propia, eso es otro contrato y va por «Pasar a propia» en Plantilla.
- **Solo con contratos de hasta 30 días.** Uno más viejo no es un error de alta: se avisa y se remite a «Pasar a propia».
- **Solo si la edición cambia el tipo.** Quien ya pasó a propia conserva su candidatura de la ETT, y tocarle otra cosa (las notas, el teléfono) no le pide nada.
- **El «Alta rápida» de /ett lo dice:** solo para quien entra por la ETT; si viene por InfoJobs u otro canal con contrato propio, se le da de alta desde Selección.

Comprobador: `node scripts/comprobar-contrato-candidatura.js` (11 casos).

## Permisos

Son tres claves separadas del catálogo (`services/permisos.js`), en el grupo *Contratación*: `/vacantes`, `/seleccion` y `/ett`; `/generador` va en el grupo de Tráfico, porque quien arma la vacante es Tráfico. Ver [[Usuarios y permisos]].

## Lo que aún no está bien

`candidaturas.repo.js` todavía guarda alguna regla: qué estado se adelanta en `abrirContratada` lo dice el orden del catálogo dentro del SQL, y `cambiarEstado` suelta la vacante. Lo que coordinaba con otros módulos ya salió al servicio (01/10/2026).

`services/repo/alta` sigue fuera, pero ya solo lee (`porTelefono`) y hace el paso a propia; dar de alta es `Conductores/conductores.service.realizarAlta`. Las incorporaciones **entraron aquí** el 01/10/2026 (`incorporaciones.repo.js`, con su puerta `incorporaciones.service.js` para Planificación y las notificaciones): nacen de una vacante, y las vacantes son de Selección. `services/vacantes.js` es una capa de compatibilidad que traduce la vacante al idioma de la hoja vieja y ya solo la usa `routes/notificaciones.js`: muere con ese módulo.

Y `matching` **no es de aquí** pese al nombre: solo usa el tablero del planificador, así que es de Planificación.
