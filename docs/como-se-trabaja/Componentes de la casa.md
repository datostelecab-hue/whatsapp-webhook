---
tags: [como-se-trabaja, diseño, componentes, interfaz]
aliases: [Componentes, Diseño de la casa, Componente Listado]
actualizado: 2026-10-23
---

# Componentes de la casa

**Léelo ANTES de escribir una pantalla.** Casi todo lo que hace falta ya existe, y lo que se escribe a mano cuando había pieza se nota: se ve de otra aplicación.

> [!danger] La regla, en una línea
> Si el navegador trae una versión de algo —`prompt`, `alert`, `confirm`, `<input type="date">`, `<select>`— **la casa tiene la suya y es la que se usa**. La del navegador se pinta con los colores del sistema operativo: fondo blanco, azul de Windows, y en una pantalla oscura canta.

## El inventario

| Lo que necesitas | La pieza | NO uses |
|---|---|---|
| **Hablar con el servidor** | `Api.get(url)`, `Api.post(url, datos, { boton, bloquea, aviso })`, `Api.pedir(url, { metodo, datos… })` (`api.js`, 03/11/2026): pide JSON, lanza `Api.Error` con un mensaje que se puede enseñar, sabe de la sesión caducada (avisa y lleva al login), apaga el `boton` mientras dura, y con `aviso: 'título'` lo dice con el Dialogo y devuelve `null` | `(await fetch(u)).json()` sin mirar el estado; un envoltorio propio; **reemplazar `window.fetch`** |
| **Meter un dato en HTML** | `const esc = Casa.esc;` (`nucleo.js`, 04/11/2026, el primer script del layout): escapa los cinco (`& < > " '`) | un `esc` propio (había 35 copias, no todas iguales; `comprobar-vistas` lo avisa) |
| El color del estado de un coche | `Casa.tonoEstadoCoche(codigo)` (`nucleo.js`): el mismo en el Planificador y en Vehículos; un estado nuevo del catálogo se pinta añadiéndolo a `TONO_ESTADO_COCHE` | otra tabla de colores en la vista |
| Avisar de algo | `Dialogo.aviso({titulo, texto\|html, tono, ancho})` | `alert()` |
| Preguntar sí/no | `Dialogo.confirmar({titulo, texto, si, no, tono})` (`si` y `no` son los textos de los botones; `textoBoton` es de `formulario` y aquí no hace nada: sale «Aceptar»). Para lo que no tiene vuelta atrás, `tono: 'peligro'` y el número en el botón («Borrar la nómina de 159 conductores»): el botón sale en rojo y **Enter y el foco van a «Cancelar»** (en todo diálogo cuya opción de Enter sea roja, desde el 03/11/2026). `enterCancela: true` hace lo mismo sin pintarlo en rojo | `confirm()` (desde el 03/11/2026 no queda ninguno) |
| Elegir de una lista | `Dialogo.elegir({titulo, texto, opciones})` | `prompt()` con números |
| Pedir varios datos | `Dialogo.formulario(titulo, campos, opciones)`. En un texto, `minimo: 3` pide al menos esas letras sin cerrar la ventana (16/11/2026) | `prompt()` encadenados |
| Confirmación breve | `Dialogo.hecho(texto, {tono, segundos})` | — |
| **Una fecha** | `<input class="js-fecha">` | **`<input type="date">`** |
| **Unas horas (las de una J)** | horas y minutos: `HorasMin.html/leer/poner` (`horasMin.js`), o `tipo: 'horas'` en `Dialogo.formulario` | una casilla de horas en decimal («7,5») |
| **Elegir una opción en un formulario propio** | `.tc-selector` + input oculto (`selector.js`) | **`<select>`** |
| Listar cosas | el componente **Listado** (`listado.js`) | una tabla nueva |
| **Copiar un dato** (nombre, teléfono, matrícula) | `Copiar.boton(texto, titulo)` (`copiar.js`): el cuadrito al lado del dato; el clic se escucha una vez para toda la página | seleccionar texto en una fila que se abre al pulsarla |
| **Explicar un dato** | un **`title`** en el elemento (lo pinta `ayuda.js`) | un icono de «?» propio |
| Tapar mientras carga | `#cargando-overlay` de `layout-gestion`: **solo en la carga inicial** de la pantalla (desde el 03/11/2026 ya no sale al pulsar). Para una acción que no se puede tocar a medias, `Api.post(…, { bloquea: true })` o `telecabCarga.abrir()/cerrar()` | un spinner propio |
| **Que un botón no guarde dos veces** | `Api.post(url, datos, { boton })`: lo apaga mientras dura y lo deja como estaba. Antes lo paraba el velo sin que nadie lo hubiera decidido; ya no está | confiar en que nadie pulse dos veces |
| **Ver una foto en grande** | `VisorFoto.abrir({ src, titulo, pie, original })` (`visorFoto.js`) | abrirla en otra pestaña |
| **Un número en el menú o en la barra** | En el servidor, `contadores.registrarFuente(nombre, { contar })` y `contadores.cambio(nombre)` al cambiar. En la pantalla, `contador: 'la.clave'` en la entrada del menú, o `<span class="tc-contador" data-contador="la.clave" hidden>` (16/11/2026). Ver [[Contadores]] | un `fetch` propio cada pocos minutos con su globo pintado a mano |
| **Avisar en el móvil o el ordenador** | En el servidor, `notificacionesPush.enviar([usuarioId], { titulo, cuerpo, url })` (16/11/2026). Cada uno las activa en Configuración. Sin DNI en el texto: sale en la pantalla bloqueada. Ver [[Notificaciones al dispositivo]] | un WhatsApp o un correo para un aviso interno |
| **Enterarse al momento de un cambio** | `TiempoReal.escuchar(canal, { alLlegar, sondear, cada })` (`tiempoReal.js`, en layout-gestion, 16/11/2026): el servidor avisa por su canal y, si no hay directo, se sondea solo. El módulo abre el canal con `tiempoReal.registrarCanal`. Ver [[Tiempo real]] | un `setInterval` que pregunta cada pocos segundos |
| **Pestañas** | `Pestanas.montar(caja, { pestanas: [{ id, texto, icono, contador }], param: 'vista', alCambiar })` (`pestanas.js`, 16/11/2026, se carga en la vista): la elegida en la dirección, flechas del teclado, y un contador de A9 al lado | botones sueltos con su propio estado (el taller, el call center) |
| **Columnas con arrastrar y soltar** | `Kanban.montar(caja, { columnas, clave, columnaDe, pinta, nombre, puedeArrastrar, puedeSoltar, alSoltar, alAbrir })` (`kanban.js`, 16/11/2026): marca dónde se puede soltar; arrastrar es un atajo y Enter abre. Lo estrenó el [[Tablero de tareas]] | una lista propia con `draggable` |
| **Una ficha al lado, sin dejar la pantalla** | `Panel.abrir({ titulo, subtitulo, html, alCerrar })` → `{ cuerpo, poner, cerrar }` (`panel.js`, 16/11/2026): entra por la derecha, Escape y el fondo lo cierran (salvo con un formulario encima), y devuelve el foco | un modal propio para una ficha larga |
| **Quién se va y cuándo (vacaciones por meses)** | `VacacionesPorMeses.pintar(caja, { hoy, periodos, festivos, desde, sinVacaciones, titulo, ayuda, botones, alAbrir })` (`vacacionesPorMeses.js`, 17/11/2026): la parrilla de la bitácora, también en /mis-vacaciones; seguida y arrastrable, una barra por vacación; disfrutadas, programadas, pendientes y en gris los días que no gastan, con la fila «a la vez» | otra tabla de calendario por persona |
| **Una fila del Listado que abre otra cosa** | `alAbrir: fila => …` en `Listado.montar` (16/11/2026): la fila abre lo suyo (el Panel) en vez de la ficha que sustituye a la lista | — |
| **Una cifra en su tarjeta (KPI)** | `.tc-kpi` con `.tc-kpi-etiqueta`, `.tc-kpi-valor` y `.tc-kpi-pie` (V3, 16/11/2026); `data-tono` (green, red, warn, azul, violet, gold, muted) colorea la cifra y `.tc-kpi-icono` pone un icono en un cuadro teñido. Son las tarjetas de `kpis` del Listado, que ahora admiten `icono: 'fa-…'` | una tarjeta montada a mano con `text-2xl font-bold` |
| **Un recorrido guiado por la pantalla** | `Recorrido.empezar([{ sel, titulo, texto, icono }], { alAcabar })` (`recorrido.js`, V3, 16/11/2026, en el layout): ilumina cada parte y la explica al lado; un paso que no se ve se salta solo. Lo estrenaron las [[Novedades]]. **La primera vez que alguien entra en una pantalla**: `Novedades.primeraVez('chat', () => pasos)` (17/11/2026; sale una vez por persona, después de la ventana de novedades), y `Novedades.recorridoDe('chat', pasos)` para el botón de repetirlo (`fa-route`). La pantalla se añade a `PANTALLAS` en `novedades.service.js` | un tutorial propio con capas y posiciones a mano |
| **Un organigrama que se arrastra** | `Organigrama.montar(caja, { alSoltar, alAbrir }).pintar({ puestos, sinPuesto })` (`organigrama.js`, 17/11/2026, se carga en la vista): los puestos en árbol, agrupados por área con su color (`--tc-area-<código>`), y la gente dentro, que se arrastra de un puesto a otro. − / + / Ajustar. Lo estrenó [[Organizacion]] | un árbol pintado a mano |
| **Quién tiene la sesión** | `.tc-avatar`: las iniciales sobre el acento (V3). Va en la barra de arriba | — |
| **El margen de la pantalla, un botón, una pastilla, un semáforo** | Clases globales de `telecab.css` (16/11/2026, para el rediseño V3): `.tc-pantalla` (el `p-4 lg:p-6` de cada vista), `.tc-boton` (`--principal`, `--peligro`, `--chico`), `.tc-pastilla` (`--oro`, `--azul`, `--verde`, `--aviso`, `--rojo`), `.tc-semaforo--verde/amarillo/rojo`, `.tc-iniciales`. **Lo nuevo las usa**: el rediseño se hará cambiándolas a ellas | cadenas largas de Tailwind repetidas en cada pantalla |
| **Adjuntar ficheros y verlos** | `Adjuntos.montar(caja, { tipo, dueno, puedeQuitar, maxMb })` (`adjuntos.js`, 13/11/2026, se carga en la vista que lo use): la lista, «Adjuntar» con barra de progreso y arrastrar y soltar, ver (foto, PDF, vídeo, audio) y quitar con motivo. El módulo se registra antes como dueño. Ver [[Adjuntos]] | un `<input type="file">` que manda el fichero en base64 dentro de un JSON |
| **Leer una página de fuera desde el servidor** (la vista previa de un enlace) | `enlaces.vistaPrevia(url)` (`services/enlaces.js`, 17/11/2026, lo estrenó el [[Chat]]): título, descripción y sitio, protegido contra SSRF (solo IP públicas, comprobadas al conectar; redirecciones a mano; tope de tiempo y tamaño). `enlaces.urlValida(url)` dice si una dirección se puede pedir | un `fetch` o un `axios` a una dirección que ha escrito alguien |
| **La marca de Telecab** | `<%- include('partials/marca', { tam, anima }) %>`: el logo real (la insignia), con gorro en Navidad (`services/marca.js`) | un `<img>` del logo puesto a mano o un vídeo |
| Un icono | Font Awesome (`<i class="fa-solid …">`), que toma el color del texto | **un emoji** |
| **Que un control tenga nombre** (para el lector de pantalla) | `<label for>`, `aria-label` en los botones de solo icono, el nombre de la fila en lo que se repite; Listado, Dialogo y Selector se nombran solos → [[#Nombres para el lector de pantalla]] | un `placeholder` como única etiqueta; N botones «Borrar» iguales |
| Que un icono diga algo al lector de pantalla (un color, un estado) | `role="img" aria-label="Rojo"` en el propio `<i>`; si ya va escrito al lado, `aria-hidden="true"` | un `<span class="sr-only">` dentro de la rejilla del Listado: es absoluto, se escapa de lo que se desplaza y le pone barra a la página entera ([[Trampas conocidas]], 23/10/2026) |
| Un color | los tokens (`text-telecab-gold`, `bg-telecab-red/15`) | un hex a pelo |
| **Un gráfico** | Chart.js 4.4.1 (cdnjs) + **`graficos.js`** (`Graficos.paleta`, `cruceta`, `globo`, `ejeEscalado`, `leyenda`, `cifra`, `tablaVista`, `botonesTabla`) | colores de serie a mano, dos ejes Y, la leyenda de Chart.js |
| Elegir el rango de un gráfico (semana, 15 días… todo) | `.tc-selector.tc-selector-compacto` + input oculto | botones sueltos con su propio estado |

Todo se carga solo desde `views/layout-gestion.ejs`: no hay que importar nada.

## El calendario: `js-fecha`

Vive en `layout-gestion.ejs` y engancha **cualquier** `input.js-fecha` de la página, aunque se pinte después. Trabaja en **dd/mm/aaaa**, se puede teclear o elegir, formatea al escribir (mete las barras solo), limpia lo que no es una fecha al salir del campo, y trae «Hoy» y «Borrar».

```html
<input id="f-desde" class="js-fecha w-32 px-3 py-2 bg-telecab-card2 border border-telecab-border rounded-xl text-sm"
       placeholder="dd/mm/aaaa" readonly>
```

Al elegir un día dispara **`input` y `change`**, así que cualquiera de los dos vale para enterarse.

> [!warning] Trabaja en dd/mm/aaaa, y la base en ISO
> Convierte tú en el borde: `dd/mm/aaaa → aaaa-mm-dd` al mandar, y al revés al rellenar. En `Dialogo.formulario`, el campo `tipo: 'fecha'` **ya devuelve ISO** — pero hay que **darle** dd/mm/aaaa en `valor`, o la casilla enseña el formato de la base. → [[Trampas conocidas|Fechas sin toISOString]]

## `Dialogo.formulario`

Una ventana para pedir unos datos, en vez de repetir el mismo modal seis veces. Los campos:

```js
{ id, etiqueta, tipo, valor, ayuda, grupo, obligatorio, marcador, opciones, max }
```

`tipo` puede ser `texto`, `texto-largo`, `fecha`, `semana`, `lista`, `opciones`, `horas` o `ficheros`.

- **`ficheros`** (18/11/2026, para el comprobante de las remesas): un botón para elegir uno o varios ficheros, o soltarlos encima, con la lista de los elegidos y su ✕. Devuelve la lista de `File` **sin subir**: los sube la pantalla, que sabe a qué dueño (`Adjuntos.subir`, ver [[Adjuntos]]). Con `obligatorio`, sin ninguno la ventana no se cierra («Adjunta «…»»). `accept` como en el `<input>`; `multiple: false` para uno solo. Si lo que se apunta no puede existir sin el fichero, súbelo antes a un borrador de quien lo apunta y que el servidor lo pase al dueño en la misma transacción (así lo hacen el chat y las remesas).

- **`horas`** (29/10/2026) son dos casillas, horas y minutos, con lo que da en decimal al lado («= 1,33 h»). Lo que trae puesto va en `minutos` (o en `valor`, en horas decimales) y devuelve las horas en decimal **como cadena** y sin redondear —`'0.5'` para 0 h 30 min, `''` si se deja en blanco—, así que `v.horas || ''` sigue distinguiendo «sin horas» de «0 h». Valida él (minutos de 0 a 59, hasta 24 h) y lo dice en la ventana. Para un formulario propio, el mismo campo es `HorasMin` (`horasMin.js`, cargado en `layout-gestion`). Por él el formulario va con `novalidate`: los errores los dice la ventana, no el globo del navegador.

- **Los botones se quedan abajo, siempre visibles** (21/10/2026). Iban dentro de lo que se desplaza: con un formulario alto, «Guardar» quedaba por debajo del borde y había que bajar para encontrarlo. Le pasó a «Nueva cita del taller», con su lista de coches, en una pantalla de 729 px. Ahora la fila va pegada al fondo (`sticky -bottom-5`, porque el relleno del formulario cuenta) y los campos pasan por detrás.
- **`marcador` vale también en `texto-largo`** (21/10/2026). Se pasaba en varios formularios («Obligatoria si se anula o no se presentó») y el `textarea` no lo pintaba.

- **`max`** es lo que cabe en la columna: las casillas de texto llevan `maxlength` y no dejan escribir más (09/10/2026). Los campos de la persona y de la candidatura ya lo traen de su catálogo (`conductores.repo.campos`, `candidaturas.service.catalogos`), leído de la base.
- **`opciones` es el selector de la casa** y `lista` es el mismo por fuera; lo que cambia es lo que devuelven (abajo). Los dos aceptan `buscador: { marcador, tope }`: pinta un filtro, enseña `tope` (10 por defecto) y dice cuántas quedan fuera. Con `grupos` pinta dos niveles.
- `grupo` mete una cabecera cuando cambia: con treinta campos seguidos no se distingue la dirección de la Seguridad Social.
- `ancho` (`max-w-md` por defecto) y `columnas: 2`.
- `textoBoton` es el botón de guardar y **`textoCancelar`** el de cerrar («Cancelar» por defecto, 13/10/2026). Cámbialo cuando la acción ya se llame «Cancelar…»: «Cancelar la baja» al lado de «Cancelar» no se entiende, así que ahí dice «Volver».
- Devuelve los valores, o **`null` si se cancela** — compruébalo siempre.

**`obligatorio` vale en todos los campos** (01/10/2026). Antes solo se miraba en las listas: un texto obligatorio en blanco cerraba la ventana y cada pantalla lo comprobaba después a mano, o no. Ahora se queda abierta y dice «Rellena «…»».

**`multiple: true` en una `lista`** (01/10/2026): cada pulsación marca o desmarca, lo elegido lleva su casilla y la ventana devuelve la **lista** de valores, en el orden de las opciones. `valor` puede traer las que ya estaban (las que no existan se ignoran) y `obligatorio` exige al menos una. Lo estrenó la «Traza por Slack» de Control.

**El `valor` de una lista se devuelve aunque nadie la toque** (01/10/2026). Desde el 17/09 se pintaba resaltado pero la ventana devolvía `''` (o `null` en `opciones`): ver [[Trampas conocidas]]. Si el valor está en otro grupo, se abre ese grupo.

**Un formulario no se cierra por un clic fuera**: tiene X, botón de cancelar y Escape. Perder lo escrito por rozar el fondo pasó de verdad. → [[Reglas de la casa]]

> [!danger] `lista` y `opciones` se ven IGUAL y devuelven cosas distintas
> - **`lista`** devuelve el valor **a secas**, como el `<select>` de siempre. Es lo que usan las treinta y tantas pantallas que ya existían, y por eso no hubo que tocar ninguna.
> - **`opciones`** devuelve un **objeto**: `{ valor, grupo, texto }`. Hay que sacar el `.valor` a mano.
>
> Como se pintan idénticos, elegir mal no se ve en pantalla: se ve en el servidor, que recibe `"[object Object]"`. Le pasó a la **ticketera entera** —aplicar, enlazar, resolver y mover, las cuatro— y el error que daba (`Ese estado no es una ausencia`) no señalaba a ningún sitio: era el propio valor que el ticket proponía.
>
> **Elige `lista` salvo que necesites el `grupo` o el `texto`.** Y si escribes la puerta del servidor, desenvuelve por si acaso: `const codigo = x && typeof x === 'object' ? x.valor : x`.
>
> → [[Trampas conocidas]]

> [!tip] Un campo alto puede ocupar varias filas: `filas`
> En un formulario de dos columnas, una lista de opciones en vertical deja un
> hueco en blanco a su lado. Con `filas: 3` el campo ocupa tres filas de la
> rejilla y los siguientes **se apilan a su lado**. Solo aplica con
> `columnas: 2`. Lo usa el sexo en el formulario de Datos de Selección.

## La foto de una persona: `FotoPersona`

`public/assets/js/fotoPersona.js`, cargado en todas las pantallas. Pinta el cuadro de 96 px con la foto ajustada (`object-fit: cover`) o, si no hay, una silueta con los colores del tema; con `puede: true`, el botón de la cámara, y reduce la foto en el navegador antes de subirla.

```js
FotoPersona.pintar(hueco, { url, fotoId, nombre, puede, alGuardar });
```

`url` es la misma para las dos cosas: `GET` sirve la foto y `POST` la guarda. Lo usan Plantilla, Selección y la ETT. Encaja en el hueco `avatar` del Listado.

Con `puede: true` también se **pega** (26/10/2026): con el cursor encima del cuadro, Ctrl+V guarda la imagen del portapapeles igual que la cámara, y al pasar el ratón sale «Pega con Ctrl+V». Hay una sola escucha del pegado para toda la página, que mira qué foto tiene el cursor encima (`:hover`). Si lo pegado no es una imagen, o el cursor no está encima, el pegado sigue su camino.

## Ver una foto en grande: `VisorFoto`

`public/assets/js/visorFoto.js` (07/10/2026), cargado en todas las pantallas. Una capa encima de todo con la foto a lo grande, su título y una línea debajo; se cierra con la X, con Escape o pinchando fuera, y devuelve el foco a donde estaba. Con `original: true` añade «Abrir el original» en otra pestaña.

```js
VisorFoto.abrir({ src: '/whatsapp/api/foto/96?v=501', titulo: 'Andrés Garrido', pie: '+34 604 268 811 · Conductor' });
```

Lo estrenó el [[WhatsApp chat]]: la foto de la ficha de la cabecera y las fotos que mandan los conductores. Abrirlas en otra pestaña sacaba de la conversación para mirar una foto. En un enlace, deja pasar Ctrl, Mayús y la rueda: quien quiera la pestaña nueva la sigue teniendo.

## Los gráficos: `graficos.js`

`public/assets/js/graficos.js` (25/10/2026), nacido con los gráficos nuevos de [[Visibilidad]] y hecho con la skill de visualización (`dataviz`). **No lo carga el layout**: cada vista que pinte gráficos carga Chart.js y el plugin de etiquetas, y después este fichero (`est('/assets/js/graficos.js')`). Lo que trae:

- **`paleta()`**: los colores de los tokens en el momento de pintar —un **acento** (`--tc-gold`, que cambia con el tema de cada uno), el **gris** del contexto, la **tinta** para una media, la rejilla, la superficie y el rojo de un estado—. Pasados por el validador de la skill: en claro el gris del contexto va más claro que el del texto, porque con el del texto oro y gris quedaban a ΔE 14 y se confundían hasta sin daltonismo.
- **`cruceta`** (plugin): la raya fina en el punto que se mira, con el globo en modo «índice».
- **`etiquetasFinales`** (plugin): la etiqueta al final de cada línea («previsto 27.890», «sept 26.221»), sin montarse: si dos caen juntas se separan y una raya las une a su punto. En una pantalla estrecha se comen el gráfico: con `anchoMinimo`, por debajo de ese ancho solo se pintan las de dentro. **Se decide al dibujar**, con el ancho del gráfico, y el margen de la derecha igual (`layout.padding` como función de `chart.width`): medido una vez al crear el gráfico, con la tabla gemela a la vista medía 0 y al volver faltaban las etiquetas.
- **`globo(pal, extra)`**: el globo con todas las series del punto, el valor delante y una raya de su color como clave.
- **`ejeX`, `ejeY`, `ejeEscalado(pal, valores, extra, { tramos })`**: un solo eje Y desde cero con la rejilla lisa; el escalado busca un techo y un paso redondos, siete tramos como mucho (sin él, Chart.js subía de 31.200 a 40.000). Va **sin `grace`**: con el techo fijado, el margen de Chart.js se sumaba después, doblaba el paso y dejaba el techo como raya suelta.
- **`area(token, arriba, abajo)`**: el relleno de debajo de una línea, del color de la serie y apagándose hacia el suelo (un degradado que se calcula al dibujar, con el alto del gráfico). `backgroundColor: area('--tc-gold')` con `fill: 'origin'`.
- **`leyenda(id, items)`**: en HTML, siempre, con la forma de la marca (`barra`, `linea`, `discontinua`, `punto`; `hueco: true` es el anillo de lo que aún corre).
- **`cifra({...})`**: la tarjeta pequeña de un número (etiqueta, valor, unidad, debajo), con el valor de un cambio en verde o rojo **y su flecha**.
- **`tablaVista(id, columnas, filas)`** y **`botonesTabla()`**: la tabla gemela de cada gráfico y el botón `[data-tabla="x"]` que cambia `#g-x-caja` por `#g-x-tabla` (y esconde `#g-x-leyenda`).
- **`ANIMA`**: sin animación para quien pide al sistema reducir el movimiento.

**Un gráfico que se recarga con cada clic lleva un turno por carga** (`const yo = ++turno; … if (yo !== turno) return;`, ver `cargarRango` en `views/visibilidad.ejs`): una respuesta lenta que llega después de la rápida pintaba encima de lo que se había pedido. → [[Trampas conocidas]]

Las reglas que no son código: **nunca dos ejes Y** (dos medidas de escala distinta van en dos gráficos pequeños), la raya discontinua es «objetivo» o «previsión» y nunca rejilla, rojo y verde solo para estados, y etiquetas solo donde dicen algo. → [[Identidad visual#Los gráficos]]

## El selector suelto: `.tc-selector`

`Dialogo.formulario` ya traía su selector, pero vivía **dentro** del diálogo y no había forma de usarlo en un formulario montado a mano —que es lo que tienen varias pantallas—. `selector.js` es esa misma idea, suelta.

```html
<input type="hidden" id="fm-sede" value="madrid">
<div class="tc-selector" data-para="fm-sede">
  <button type="button" data-v="madrid">Madrid</button>
  <button type="button" data-v="barcelona">Barcelona</button>
</div>
```

> [!tip] El valor vive en el input oculto, y ese es el truco
> El formulario sigue leyendo y escribiendo `campo('sede').value` como si fuera un `<select>` de toda la vida. **Cambiar el aspecto no obligó a tocar la lógica de nadie**: en Vehículos, los dos `<select>` que había se cambiaron sin tocar ni el envío ni la validación.

Al elegir dispara **`input` y `change`** sobre el input, como el calendario. Va delegado en el documento, así que vale para lo que se pinte después; si rellenas el input desde fuera, llama a `Selector.montar(raiz)` para que repinte. Y se mueve con las flechas del teclado.

**`tc-selector-compacto`** (25/10/2026): el mismo dibujo, más apretado, para elegir el rango de un gráfico en la cabecera de su tarjeta. Siete botones del tamaño de los de un formulario no cabían al lado del título a 1280 px. Lo usa [[Visibilidad]].

## El Listado

Lista → ficha → atrás, con buscador, filtros, KPIs, paginación, selección múltiple y exportar a Excel. **Toda pantalla que liste algo lo usa.**

Lo que hay que saber al filtrar: `visibles()` es un **`.filter()` puro** sobre las filas tal como llegan. No ordena, y el buscador tampoco ordena por relevancia — así que **el orden lo pone la consulta**, una vez, y vale bajo cualquier filtro. → [[Conductores]]

**`buscar.campos` acepta funciones**, no solo nombres de campo: lo que devuelvan es lo que se busca. Combustible devuelve la matrícula en sus tres formas («8997LDK 8997 LDK 8997-LDK») para que se encuentre se escriba como se escriba (22/10/2026).

**En el móvil, los botones bajan de línea** (22/10/2026). La fila del buscador y las `acciones` de la cabecera no podían partirse: con el buscador y dos botones («Lecturas» y «Leer el buzón ahora», en [[Combustible]]) se salía por la derecha a 375 px y la página entera se desplazaba de lado. Ahora llevan `flex-wrap` y se alinean a la derecha; en pantalla ancha no cambia nada.

**Un botón de la cabecera solo con su icono** (23/10/2026). Una `accion` sin `texto` se pinta del ancho del de exportar, y su **`ayuda`** es el `title` (y el `aria-label`) que dice qué hace. En [[Combustible]], el historial: a 1280×593, con «Importar Excel» al lado, el buscador y los botones bajaban a otra línea y la página ganaba barra. Y una **cifra** (`cifras`) acepta también `ayuda`, como las tarjetas de KPI.

**Un botón de la ficha apagado según la ficha** (05/11/2026). En `detalle.acciones`, `activa` puede ser una función de la ficha (`activa: d => …`) y no solo `false` fijo; apagada, el botón sale gris y no se pulsa. Con **`ayuda(d)`** (o un texto) dice por qué en el `title` y el `aria-label`: un botón gris sin explicación no se entiende. Lo estrenó «Anular el alta» en [[Conductores]], encendido solo si el sistema sabe que el nuevo no ha trabajado.

**Tarjetas que siguen a los filtros: `kpisDeLoVisible: true`** (12/11/2026). Sin la opción, `kpis(filas, extra)` se calcula una vez con todas las filas. Con ella:
- recibe **lo que se está viendo** (`kpis(visibles, extra, filtros, todas)`);
- se repinta con cada filtro y cada búsqueda, como las cifras.

Lo estrenó la lista de Mantenimientos: filtrar por Discom tiene que decir lo gastado en Discom. → [[Inventario y mantenimientos]]

**Teñir una fila: `claseFila(f)`** (23/10/2026). Devuelve unas clases para la fila (en [[Combustible]], el color de su auditoría: `bg-telecab-red/10`…). Si devuelve algo, **sustituye a la cebra**: el fondo de las filas pares ganaría por especificidad y media lista saldría sin teñir. Sin `claseFila`, nada cambia.

**La nota puede ser varias, y con enlaces** (23/10/2026). `nota` puede devolver una o un array (las vacías se saltan), una debajo de otra; cada una con `texto` (se escapa) o con `html`, que el módulo ya escribe escapado. Combustible pone la última lectura del buzón y, aparte, los correos que no se pudieron leer, cada uno con el enlace a su ficha (`#id`: la ficha se abre aunque esa fila no esté en la lista).

**La rejilla que llega justo hasta abajo: `ajustarAlto: true`** (23/10/2026). Con `alto` fijo (un `calc` de rem) el hueco se calcula para lo que haya encima ese día; si encima hay notas que crecen o desaparecen, la rejilla se sale por abajo y hay doble barra (Combustible a 1529×729: 30 px). Con la opción, el Listado la mide —sin tope, para que lo de debajo sea lo de verdad— y le pone el alto que cabe, otra vez cuando cambia la ventana o lo de encima (un `ResizeObserver` sobre la página, y cuando acaba de cargar la letra). Si no caben ni 160 px (`ajustarAlto: { minimo }`), como en un móvil, deja el `alto` de siempre. Sin la opción no cambia nada.

**Dos listas en la misma pantalla: `url: false`** (18/11/2026). La ficha va en el `#id` de la dirección, y con dos Listados en una página los dos lo leerían. El segundo (Ruedas, al lado de Mantenimientos) lleva `url: false` y abre sus filas con `alAbrir`.

**Abrir una ficha desde otra pantalla**: `/plantilla#123` o `/plantilla?id=123`. El Listado abre la ficha con las dos, y con `?id=` deja la dirección con su hash, como si se hubiera pinchado allí (08/10/2026: los enlaces de Sanciones y de la Auditoría usaban `?id=` y abrían la lista, no la ficha).

**Exportar** manda lo filtrado a `/exportar/excel` con los valores en crudo (sin el HTML de `pinta`). Cada columna viaja con una clave de texto propia (`c0`, `c1`…): hasta el 28/09/2026 la clave era el `campo` o **la función de `valor`**, y el JSON tira las funciones, así que **toda columna con `valor: f => …` salía vacía** en el Excel. Se vio en Inspección de vehículos (solo salían Matrícula y Observaciones) y afectaba igual a Selección y ETT.

Una columna con **`soloExcel: true`** no se pinta en la tabla pero sí va en lo que se descarga; es lo contrario de `exportar: false`, que se pinta y no se descarga. Sirve para el dato que en pantalla ya se ve de otra forma: en [[Conductores|Plantilla]], «Contrato» (Propia / ETT), que en la tabla es la etiqueta junto al nombre y no viajaba al Excel (01/10/2026).

Si una pantalla necesita **su propio Excel** (otro formato, varias hojas), `exportar` puede ser una **función**: el mismo icono la llama con el listado (`lst.visibles()`, `lst.filas`) en vez de usar el genérico. Lo usa [[Inspeccion de vehiculos|Inspección de vehículos]], que descarga el formato del taller.

## El diálogo largo cabe en la pantalla

La caja se capa al **90 % del alto**, es una columna, y lo que lleva la barra de desplazamiento es el **contenido** — los botones se quedan abajo, siempre visibles.

> [!warning] Un diálogo sin tope se sale por abajo
> Pasó con el historial de llamadas de una persona: diecisiete entradas, la caja crecía por debajo del borde y el botón de «Entendido» quedaba fuera. **Había que alejar el navegador al 75 % para poder cerrarlo.** Un aviso que obliga a cambiar el zoom no es un aviso.
>
> El `min-h-0` del contenido hace falta: sin él, un hijo de un flex no se deja encoger por debajo de su contenido y la barra no aparece nunca.

## Las ayudas: escribir un `title` y ya está

Pasar el cursor por encima y que el sistema te cuente qué es ese número **es la parte del ERP que más se usa sin darse cuenta**. Quien lleva dos días aquí no sabe qué son «16,7 km fuera» ni por qué el 11 % está en rojo, y no va a preguntar por cada celda.

`public/assets/js/ayuda.js` **se queda con el `title`** de cualquier elemento y lo pinta con la cara de la casa: tokens del tema, aparición y desvanecimiento, y el pico apuntando al dato. Por eso valió para todo el sistema el día que se desplegó —**227 `title=` repartidos por 36 pantallas**— sin tocar ni una vista.

> [!tip] Poner una ayuda nueva es poner un `title`
> No hay API que aprender ni componente que montar. Los **saltos de línea** del `title` se respetan (`&#10;` en el HTML, `\n` en JavaScript), y son lo que permite la forma que mejor funciona aquí: **una frase que dice qué es, y otra que dice qué hacer con eso**.
>
> ```html
> <p title="Km rodados FUERA de BOLT en toda su jornada. No cuentan como trabajo.&#10;De ellos, 16,7 km desde las 08:00, que es lo que hay que preguntar.">16,7 km</p>
> ```

Lo que hace por su cuenta: se coloca **debajo si cabe y encima si no**, se recorta contra los bordes sin salirse, responde al **tabulador** igual que al ratón, se cierra con Escape o al hacer clic, y **no se activa sin ratón** — en un móvil el primer toque abriría el globo en vez de pulsar el botón.

**Se puede apagar**, y la decisión es de cada uno: `usuario.ayudas` (db/143), en Configuración → Apariencia. Viaja en el perfil como el tema, no en el navegador: quien las apaga en la oficina no se las vuelve a encontrar en casa. Apagadas, vuelven los globos del navegador de siempre. **Nace encendida**: quien no sepa que la opción existe se queda con la ayuda, no sin ella.

> [!warning] El `title` se roba y se devuelve
> Si el atributo se queda puesto, el navegador pinta **además** su propio globo al segundo y medio: dos cajas con el mismo texto, una con los colores de Windows. Al entrar el texto se guarda en `data-ayuda` y el atributo se queda como `title=""`. Al salir **se devuelve siempre**.

> [!warning] Pero el nombre no se va con él (04/11/2026)
> Para un lector de pantalla, el `title` es el **nombre** de lo que no tiene otro (un botón con solo un icono) y la **descripción** de lo demás. Al robarlo, ese botón se quedaba sin nombre justo al llegar a él con el tabulador, que es cuando el lector lo anuncia. Ahora, mientras está robado, el texto pasa a `aria-label` (si era el nombre) o a `aria-description` (si no), que el navegador no pinta, y al devolver el `title` se quita lo puesto (`data-ayuda-aria` dice qué fue).
>
> Lo mismo hacía el calendario de la casa por otro camino: `marcarValidez` ponía su aviso de «fecha fuera de rango» en el `title` y, con la fecha buena, **borraba el `title` sin más**, también el que había escrito la pantalla. Ahora guarda el bueno en `data-titulo-propio` y lo devuelve.

> [!warning] Se calla toda la cadena, no solo el elemento (04/11/2026)
> Camilo: «algunos textos predeterminados tapan los mensajes guía». Quitar el `title` del elemento no bastaba: el navegador buscaba entonces el del **padre** y pintaba ese. En Inicio, la raya del ideal («El ideal a cierre de ayer») está dentro de la barra del mes, que tiene su propio `title` («… h de los días cerrados + … h de hoy»), y al pasar por la raya salían las dos cajas.
>
> Ahora se callan el elemento **y cada antepasado con ayuda**. El hueco queda como `title=""`, que es como el navegador entiende «aquí no hay nada que explicar» y deja de subir.
>
> Hay otros dos caminos que llevaban al globo del navegador, y se tratan igual:
> - **Los `<title>` de los SVG**: las barras del mes en Inicio, las cintas de la auditoría de flota y las piezas del coche. Se leen como un `title` y se vacían mientras el cursor está encima.
> - **Una pantalla que reescribe el `title` con el cursor encima**: Inicio lo hace en cada refresco. Un `MutationObserver` lo guarda al momento y, si es el globo que se ve, cambia también su texto. Antes, al salir se devolvía el texto viejo encima del nuevo.

> [!warning] Moverse a un hijo NO es salir
> `mouseout` salta también al cruzar de un elemento a otro **dentro del mismo**: la celda del calendario lleva el `title` y dentro tiene el número. Sin comprobar `relatedTarget`, pasar el ratón del borde de la celda a la cifra se leía como una salida — se devolvía el `title`, el navegador se ponía a contar y pintaba **su** globo encima. De ahí que al mover el cursor unos centímetros cambiara de aspecto sin salir de la casilla.
>
> Y por lo mismo, ocultar por desplazamiento, Escape o clic **no devuelve** el atributo: el cursor sigue encima, así que devolverlo sería invitar al globo del navegador. Se devuelve cuando se sale de verdad.

> [!warning] `requestAnimationFrame` no llega si la pestaña no pinta
> La primera versión esperaba un fotograma para que arrancara la transición. Con la ventana tapada por otra, ese fotograma **no llega** y el globo se quedaba puesto pero invisible para siempre. Se fuerza el reflujo leyendo `offsetHeight` y se enciende en la misma vuelta: no depende de que nadie pinte nada.

### En el Listado, la ayuda va en la definición

Una columna y una tarjeta de KPI aceptan `ayuda`, y el componente la pinta como `title` en la cabecera o en la tarjeta:

```js
{ titulo: 'DNI / NIE', campo: 'dni_nie',
  ayuda: 'La identidad de la casa: dos fichas con el mismo DNI son la misma persona.' }
```

La cabecera de la columna es donde mejor cae la explicación de un dato, y así la gana de golpe **cualquier** pantalla que use el Listado.

### Cobertura

El **21/09/2026** se pasó de **227 ayudas en 36 pantallas** a **310 en todas las que enseñan datos**. Las que quedan sin ninguna, a propósito:

| Sin ayudas | Por qué |
|---|---|
| Cambiar / recuperar contraseña | Van sobre `layout-auth`, que **no carga `ayuda.js`**. Tres campos y nada que explicar. |
| Sin permiso | Un mensaje y un botón. |
| `layout.ejs`, `layout-auth.ejs` | Son plantillas, no pantallas. |

**La regla para lo que venga:** cuando una pantalla enseñe un número que no se explique solo —un porcentaje, un color, una cifra recortada por una ventana de tiempo— lleva su `title`. Una frase de qué es, y otra de qué hacer.

## Nombres para el lector de pantalla

Cada control tiene que poder decir **qué es** a quien no ve la pantalla (y a una prueba automática, que busca los campos por su etiqueta). Hasta el 04/11/2026 había **316 controles sin nombre, 98 etiquetas sueltas y 89 campos con solo un `placeholder`** en las 60 pantallas de la gestión; ahora, **cero** en las tres cosas (FRO-9). `node scripts/comprobar-vistas.js` avisa de un botón de solo icono sin nombre y de una `<label>` suelta.

| Lo que hay | Cómo se nombra |
|---|---|
| Una etiqueta junto a su campo | `<label for="f-busca">` y el campo con ese `id` (un id que no exista ya en la vista ni en el layout). Pinchar la etiqueta enfoca el campo; en un `js-fecha`, abre el calendario. |
| Un título para varios controles (dos fechas, un grupo de botones) | `id` en el título y `role="group" aria-labelledby="<id>"` en el contenedor; si el título no se ve, `role="group" aria-label="Periodo"`. |
| Un campo sin texto al lado | `aria-label` corto que diga qué es («Día», «Buscar conductor»). El `placeholder` no es un nombre: se queda, pero aparte. |
| Un botón o enlace con solo un icono | `aria-label` con **la acción** («Cerrar», «Mes anterior», «Ver la factura 123 en PDF») y `aria-hidden="true"` en el `<i>`. Con un `title` también vale: `ayuda.js` ya no se lo lleva. |
| Lo que se repite por fila | El nombre lleva la fila: «Marcar Juan Pérez», «Aprobar la J de Juan Pérez», «Matrícula de la línea 2». N botones «Borrar» iguales no se distinguen. |
| Un nombre con texto visible | El `aria-label` **contiene** lo que se ve («−J: perjuicio de…», «Miércoles (X)»): quien maneja la pantalla por voz dice lo que lee. |

**Lo que ya se nombra solo**, sin hacer nada en la vista:

- **Listado**: el buscador, los filtros (con `etiqueta` en la definición; sin ella usa `textoTodos`, que dice menos), la paginación («Página anterior», la actual con `aria-current`), las casillas («Marcar <primera columna>»), el Excel, Volver y las acciones por fila de una tabla de la ficha («Borrar: 04/11/2026»). Una **acción de cabecera con solo icono** necesita su `ayuda`, que es su nombre.
- **`Dialogo.formulario`**: cada etiqueta va unida a su campo; las listas, casillas, días y horas son un grupo con el nombre de su etiqueta, y la `ayuda` de debajo se lee con el campo (`aria-describedby`). Los días de la semana dicen el día entero y si están marcados (`aria-pressed`).
- **`.tc-selector`**: el grupo toma el nombre de la `<label for>` de su input oculto; si la vista ya le puso `aria-label`, se le añade el `role="group"` que le falta.
- **El layout**: el menú del móvil (con `aria-expanded`), la campana («Pendientes: 3»), los grupos del menú y el calendario («5 de noviembre de 2026»). **Mientras tapa el velo de carga, el `<main>` lleva `aria-busy`**: en el `<body>` callaría el «Cargando» del propio velo.

Lo que **no** entró en FRO-9 y queda apuntado: cosas que se pinchan y no se alcanzan con el teclado (filas y celdas que son `div` con un clic, cabeceras que ordenan), los modales hechos a mano sin `role="dialog"` ni foco atrapado, y el Planificador, que al repintar los días de un descanso pierde el foco. Son de comportamiento, no de nombre.

## Los colores

Ninguna vista lleva color propio: todo son **tokens** (`--tc-gold`, `--tc-card`…) escritos como canales RGB para que Tailwind pueda darles opacidad. Los colores crudos de Tailwind están **remapeados** en todos sus tonos: `text-red-500` ES el rojo de la marca, y `text-amber-400` es el **aviso**, no el acento. Tailwind va compilado y pinta después de la hoja propia, así que los ajustes se escriben con especificidad subida (`body .clase`). Una clase que se monta con trozos (`text-telecab-${tono}`) no existe si no se añade a `scripts/tailwind-safelist.js`. → [[Reglas de la casa]], regla 7.

**Un solo acento, superficies lisas, sin emojis** (27/09/2026): el acento marca lo que se pulsa o está elegido; lo demás es gris. Una tarjeta es `bg-telecab-card border border-telecab-border rounded-2xl` y ya queda como las demás. Las reglas, los tokens y la marca animada, en [[Identidad visual]].

## Cuando falte algo

Si necesitas una pieza que no está, **hazla en el sitio compartido** (`public/assets/js/`, o `layout-gestion.ejs` si tiene que engancharse sola) y **apúntala aquí**. Una pieza que solo existe dentro de una vista es una pieza que la siguiente pantalla volverá a escribir de otra manera.

Relacionado: [[Reglas de la casa]] · [[Identidad visual]] · [[Trampas conocidas|Fechas sin toISOString]] · [[Trampas conocidas]]
