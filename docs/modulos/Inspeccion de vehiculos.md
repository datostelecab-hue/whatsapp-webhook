---
tags: [modulo, taller, vehiculos, inspeccion]
ruta: /inspecciones
codigo: modules/Vehiculos/inspeccion.*
---

# Inspección de vehículos

El **primer submódulo de taller** (24/09/2026). Cada coche con su última inspección: diecisiete elementos revisados, los vencimientos de la ITV y de las pegatinas VTC, unas observaciones y el resultado. La base fue el Excel del taller «Inspección de Vehículos — Taller Telecab · Tibus elementos», y se sigue pudiendo importar desde la pantalla.

```
modules/Vehiculos/inspeccion.controller.js   /inspecciones — las rutas y el candado
modules/Vehiculos/inspeccion.service.js      LA PUERTA: leer el Excel, importar, apuntar, anular
modules/Vehiculos/inspeccion.repo.js         el SQL
modules/Vehiculos/inspeccion.excel.js        el Excel que se descarga, en el formato del taller
modules/Vehiculos/vistas/inspecciones.ejs    la pantalla (Listado + formulario propio)
db/150-inspeccion-de-vehiculos.sql           catálogos, tablas y la llave repartida
```

## Qué se apunta

| Del Excel | Aquí |
|---|---|
| Matrícula del vehículo | el coche (`vehiculo_id`), por la matrícula normalizada |
| Marca, Modelo | `marca`, `modelo` de la inspección, tal como se anotaron |
| Los 17 elementos | una fila por elemento en `inspeccion_elemento` |
| ITV — mes / año | `itv_mes`, `itv_anio` |
| Pegatina VTC delantera — mes / año | `vtc_delantera_mes`, `vtc_delantera_anio` |
| Pegatina VTC trasera — año | `vtc_trasera_anio` (y `vtc_trasera_mes`, que el Excel no trae) |
| Observaciones adicionales | `observaciones` |
| Resultado final de la inspección | `resultado` |

Los **elementos son un catálogo** (`cat_elemento_inspeccion`), no dieciséis columnas: revisar algo más —el extintor, la mampara— es una fila nueva, no una migración. Cada uno lleva el título de su columna en el Excel (`cabecera_excel`), que es con lo que se importa. Están agrupados en Identificación, Documentación, Carteles, Imagen y Seguridad.

### Entran el gato y la llave de ruedas, sale el botiquín (db/161, 25/09/2026)

Lo pidió Camilo. La llave es la **de ruedas**, la que va con el gato para cambiar una rueda; los dos van en Seguridad, justo detrás de *Ruedas*. Su `cabecera_excel` es «Gato» y «Llave de ruedas»: el Excel del taller todavía no trae esas columnas, así que la importación avisa de que faltan y no los toca; el día que las traiga, entran solas.

**El botiquín se apaga (`activo = FALSE`), no se borra**: las 89 inspecciones que había lo tenían apuntado. Apagado deja de salir en el formulario, en la importación, en las fichas y en la cuenta de incidencias —las inspecciones solo se leen con los elementos **activos**, también las de antes: si no, un «Falta» viejo seguiría contando por algo que ya no se mira—.

Dos cosas que un cambio de catálogo rompía y ya no:

- **Las de relleno** (los coches que no venían en el Excel) se reconocían porque tenían *todos* los elementos del catálogo en «Falta». Con dos elementos más, habrían pasado a «15 incidencias». Ahora se reconocen por su **marca** (la observación que les pone el importador).
- **Reimportar el mismo Excel** habría apuntado otra inspección idéntica a cada coche: la huella guardada incluía el botiquín. Ahora se compara también con la huella **rehecha desde la última inspección guardada, con el catálogo de hoy**. Probado: se rehace idéntica en 89/89, y las 89 se reconocen «sin cambios».

Cada elemento puede estar **Correcto**, **Deteriorado**, **Falta** o **No se requiere en normativa** (`cat_estado_elemento`). Los que cuentan como algo que arreglar son los dos del medio (`es_fallo`). **Un elemento sin fila es que no se revisó**: «sin revisar» no es un estado inventado.

El resultado puede ser **Apto — Todo en orden**, **Apto con observaciones** o **No apto** (`cat_resultado_inspeccion`). El Excel solo trae el primero (o nada); los otros dos cierran el abanico.

## Cada inspección queda

El Excel es una foto: la última inspección de cada coche, y la anterior desaparece al escribir encima. Aquí **cada inspección es una fila** con su fecha y quién la apuntó, y la del coche es la más reciente. Una mal apuntada se **anula con su motivo** (queda con quién y cuándo); no se borra.

**La fecha puede faltar.** El Excel no dice cuándo se inspeccionó cada coche, e inventarla haría creer que se revisaron el día de la importación. Lo importado lleva `origen = 'excel'` y la pantalla dice «del Excel · importado el …». Lo apuntado a mano exige fecha (lo comprueba la base: `ck_insp_fecha_manual`).

## La importación

Botón **Importar Excel** (quien puede apuntar). Las columnas se buscan **por su título, no por su posición**: si alguien mete una columna en medio, no se desplaza todo un sitio y se apunta la V16 donde iba el chaleco. Los valores se leen sin emojis ni acentos («✅ Correcto» → `correcto`, «Marzo» → 3).

Tres reglas, las tres de Camilo:

- **Solo los coches que están en nuestro sistema, de la sede que sean.** Barcelona también: si viene en el Excel, se apunta. Las matrículas que no están **se ignoran y se listan** al terminar, para darlas de alta a mano. En la primera importación fueron **0413MMZ, 5895LBZ, 5900LBZ y 5902JYZ**.
- **Los coches que no vienen en el Excel y no tienen ninguna inspección se apuntan con TODO EN «FALTA»**, para que salgan como pendientes de inspeccionar en vez de desaparecer. Solo los que no tienen ninguna: a uno que ya tenga inspección no se le pisa. En la primera fueron diez (nueve de Madrid y el 8512LDS de Barcelona). La pantalla no los cuenta como averías: salen como «Pendiente de inspeccionar», y se reconocen por su marca, no por contar elementos (ver arriba).
- **No duplica.** Cada fila deja una huella (`huella`); reimportar el mismo Excel no apunta nada, y uno nuevo solo añade inspección a los coches que cambiaron.

**Se comprueba todo antes de escribir nada**: un valor que no se entiende en cualquier fila para la importación entera y se dice cuál y dónde. La fecha de las inspecciones se puede dar al importar, si se sabe.

La primera importación (24/09/2026): 83 filas, 79 apuntadas, 4 ignoradas, 10 en «Falta». Ese día había **15 coches con la ITV caducada** y 4 que caducaban en 60 días.

**La cabecera se busca en las 12 primeras filas**, no solo en la primera (28/09/2026): así se puede volver a importar el Excel que descarga la propia pantalla, que lleva encima la banda con el logo y una fila de grupos.

## La descarga (28/09/2026)

El icono de Excel de la lista ya no da el genérico del Listado (una columna por dato de la pantalla): da el **formato del taller**, lo que pidió Camilo «más moderno y elegante, pero con los datos completos» (`inspeccion.excel.js`, `GET /inspecciones/api/excel?ids=…`). Salen los coches que se están viendo: con filtros, esos; sin filtros, todos. Es un GET a propósito: mirar es de la llave `/inspecciones`, y un POST pediría la de apuntar.

- **Inspección de vehículos**: un coche por fila y una columna por elemento, con los **títulos exactos del Excel del taller** (`cabecera_excel`), agrupados arriba (Identificación, Documentación, Carteles, Imagen, Seguridad, Caducidades, Resultado, Registro). Cada estado va con su signo (✓ Correcto · ! Deteriorado · ✗ Falta · — No se requiere) y su color, en **formato condicional** y con **lista desplegable**: si el taller cambia una celda, se repinta sola. Las caducidades de ITV y pegatinas se pintan en rojo si pasaron y en ámbar si caducan en 60 días, **a fecha de la descarga**. Al final, lo que el taller no trae: fecha de la inspección, sede e incidencias.
- **Resumen**: las cifras (inspeccionados, pendientes, con faltas, deteriorados, no aptos, caducidades) y, **elemento a elemento**, cuántos coches lo tienen bien, deteriorado o en falta — con fórmulas sobre la primera hoja, así que cuadra aunque se corrija allí.
- **Qué hay que reponer**: solo los coches con algo que falta o está deteriorado, con la lista de qué.

**Se puede volver a importar**: probado con los datos reales, el importador lo lee con 0 errores y **89/89 coches salen idénticos** a lo guardado (elementos, caducidades, observaciones y resultado).

## La pantalla

La lista es el [[Componentes de la casa|Listado]]: un coche por fila con la última inspección, el resultado, las **incidencias** (lo que falta o está deteriorado, en chips de color), la ITV y las dos pegatinas VTC con su vencimiento en rojo si pasó y en ámbar si caduca en 60 días. Filtros por estado, por elemento con problema, por resultado, por ITV, por pegatinas y por sede; las cifras de arriba filtran de un toque.

Salen los coches vivos de la flota que se vigila (Madrid) **y** los de cualquier sede con inspección: el Excel trae coches de Barcelona y se pidió verlos.

La ficha enseña la última inspección entera, por grupos, y el **historial** (ver cada una entera, anular). **Nueva inspección** abre un formulario con una fila por elemento y sus estados en línea —como se recorre el coche con el papel en la mano—, que viene con lo de la última para cambiar solo lo que no esté igual, y un botón «Todo correcto». Los vencimientos se escriben `mm/aaaa`.

## Quién

Dos llaves, como [[Vehiculos|Mantenimientos]]: **`/inspecciones`** para mirar y **`/inspecciones/apuntar`** para apuntar, anular e importar. La segunda está marcada `escribir` en el catálogo: cualquier petición que no sea un GET a `/inspecciones` la exige sola, así que un endpoint nuevo nace cerrado. La migración se la dio a quien ya tenía la de Mantenimientos: mirar a Ignacio, Óscar, William y Fernando; apuntar a Óscar, William y Fernando.

## En Barcelona (16/12/2026)

La misma pantalla está en `/barcelona/inspecciones`, con las mismas llaves y **solo los coches de Barcelona** (`crear({ sede })` en el controlador; cada función del servicio recibe la sede). Madrid sigue igual. Ver [[Barcelona#Inspección de vehículos (`/barcelona/inspecciones`, 16/12/2026)]].

## Lo que falta

- **Las fechas de ITV de aquí no se copian a la ficha del coche** (`vehiculo.itv_caduca`, vacía en toda la flota). Es el siguiente módulo de taller: el Excel de ITV del taller.
- **No avisa a nadie** de una ITV o una pegatina que caduca: se ve en la pantalla, no llega.
