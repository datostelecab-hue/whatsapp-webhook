---
tags: [modulo, combustible, correo, imap, excel, taller, bolt, mapon, whatsapp, avisos]
aliases: [Repostajes, Ballenoil DNI & GO, Combustible por correo, Petroprix, Excel de Petroprix, Cargas raras]
ruta: /combustible
codigo: modules/Combustible/
---

# Combustible

Los repostajes que llegan **por correo**, leídos solos (22/10/2026). Camilo: *«Vamos con la conexión del correo telecab.es para que lea la estructura»*. Cada vez que alguien reposta con la tarjeta **DNI & GO de Ballenoil**, Ballenoil manda un correo a `datos@telecab.es`. El ERP lee ese buzón cada 10 minutos, guarda cada correo en `repostaje` (db/212) y lo enseña en `/combustible` con su coche, su sede, la persona de la tarjeta y **quién llevaba el coche en BOLT a esa hora**.

Y cada uno **se audita con [[Mapon]]**, en solo lectura (db/213, 23/10/2026): a cuántos metros de la gasolinera del correo estaba el coche (GPS) y cuánto le FALTA a lo que subió el aforador del depósito para llegar a los litros pagados (boya: desde el 23/10/2026, subir de más no cuenta, y se mide con **el nivel 15 minutos antes y 30 minutos después** de la hora del correo o del Excel, db/216). La fila se pinta con el peor de los dos. Ver [[#La auditoría con Mapon (db/213)]] y [[#La boya con la ventana fija (23/10/2026, db/216)]].

**Petroprix no manda correos: manda un Excel** (db/215, 23/10/2026). Camilo: *«Hay malas noticias con Petroprix y es que ellos no mandan correos por cada repostaje, entonces toca crear en el módulo un importador de excel»*. Se baja de su web y se sube con **«Importar Excel»**; cada fila es un repostaje en la misma lista y la misma auditoría. No trae quién repostó: lo dicen **BOLT y el bot de WhatsApp** (quién había abierto turno con esa matrícula), y eso se ve también en los de Ballenoil. Ver [[#Petroprix, por Excel (db/215)]].

**Y las cargas raras** (ítem 13 de la [[Hoja de ruta]], db/316, 01/12/2026): de las de Madrid, solo las que no cuadran (conductor de baja, coche lejos de la gasolinera, faltan litros o fuera de turno) le llegan como aviso a quien las revisa, una a una y al momento; la de alguien de baja, urgente. Ver [[#Las cargas raras (ítem 13, db/316)]].

| Pieza | Dónde |
|---|---|
| Leer el buzón, guardar, casar | `modules/Combustible/combustible.service.js` |
| Datos | `modules/Combustible/combustible.repo.js` · tablas `repostaje` y `repostaje_lectura` (db/212), `gasolinera` y `gasolinera_alias` y las columnas de la auditoría (db/213), `repostaje_importacion`, las 30 de Petroprix, sus textos y las columnas del Excel y del bot (db/215) |
| El Excel de Petroprix | `lector.petroprixExcel.js` (puro: la cabecera, las filas, la clave, el cambio de hora, los avisos) · `combustible.service.importarExcel` |
| Lo que ya se le preguntó a Mapon en una pasada | `combustible.memoria.js` (las ventanas de un coche, una vez) |
| La auditoría con Mapon | `combustible.auditoria.js` (el servicio: cuándo, qué se pregunta, qué se guarda) |
| De qué gasolinera es, y la distancia | `combustible.gasolinera.js` (puro) |
| Lo que subió el aforador, y lo que falta | `combustible.boya.js` (puro: la ventana fija `ventana`, lo gastado entre medias `gastadoAndando`, el techo y `deficitPct`) |
| De qué color se pinta | `combustible.semaforo.js` (puro: los umbrales de Camilo) |
| Lo que se le pregunta a Mapon | `services/mapon.js` → `nivelDeposito`, `nivelPorcentaje`, `gastadoYKm`, `paradasUnidad`, `posicionEn`, `capacidadDeposito` (solo GET) |
| Qué correo es de quién, y leerlo | `combustible.lector.js` + un lector por proveedor: `lector.ballenoil.js`, `lector.petroprix.js` (piezas comunes en `lector.comun.js`) |
| De quién es la tarjeta, y si BOLT y el bot dicen la misma persona | `combustible.casar.js` (`boltYBot`) |
| Abrir el buzón en solo lectura | `services/correo.js` → `leerCorreos()` ([[Correo]]) |
| ¿Es de verdad de Ballenoil? (firma DKIM) | `services/dkim.js` |
| La pantalla | `modules/Combustible/vistas/combustible.ejs` (componente Listado) |
| El cron | `app.js`, `4,14,24,34,44,54 * * * *`: el buzón y, detrás, la auditoría · cada uno con su bandera, `COMBUSTIBLE_CORREO=off` y `COMBUSTIBLE_AUDITORIA=off`; con el correo apagado, `repasar` (BOLT pendiente y el bot) |
| Las cargas raras: el juicio, los avisos y la revisión | `combustible.raras.js` (`juzgar`, `teniaTurno` y `deBaja` son puros; `juzgarPendientes` va en el cron, detrás de la auditoría) · columnas `rara_*` de `repostaje` y la tabla `repostaje_revision` (db/316) · `POST /combustible/api/repostaje/:id/revisar` |
| Permisos | `/combustible` (mirar), `/combustible/leer` («Leer el buzón ahora», «Auditar ahora», corregir la gasolinera e «Importar Excel»; `escribir`) y `/combustible/revisar` (revisar las cargas raras; manual, db/316 se la da a Ignacio) |
| Subir el Excel | `POST /combustible/api/importar` (base64 en el JSON, 4 MB, como mucho 20.000 filas y 25 MB descomprimido; en `SUBEN_ARCHIVOS` de `app.js`) · `GET /combustible/api/importaciones` |
| Comprobadores | `node scripts/comprobar-combustible.js` y `node scripts/comprobar-combustible-excel.js` (el Excel, el bot, la parada del Excel y el ritmo) |

## Las cargas raras (ítem 13, db/316)

Ignacio, en la hoja de ruta: revisar **solo las cargas raras, no todas**; las que no cuadran le llegan como aviso, y la del PIN de un conductor dado de baja, **urgente**. Camilo lo decidió el 01/12/2026 con los datos de noviembre delante: *«Sí, constrúyelo así»*, y que las de fuera de turno también sean raras: *«agregalos como cargas raras también en esos tramos»*.

**Solo Madrid**, Petroprix y Ballenoil (Madrid reposta casi todo en Petroprix: en noviembre, 2.235 cargas contra 21 de Ballenoil). Barcelona se queda fuera.

### Cuándo es rara

| Motivo | Cuándo | Umbral (en [[Parametros]]) |
|---|---|---|
| **Conductor dado de baja** | la persona de la tarjeta no tenía contrato ese día (`conductor_periodo_empleo`). Solo con tarjeta de una persona: una provisional no es de nadie, y Petroprix no dice quién. **Urgente**, y se avisa al momento, aunque falte la auditoría | — |
| **Coche lejos de la gasolinera** | el GPS de Mapon pone el coche a esa distancia o más | `combustible.rara_gps_m`, 1.600 m |
| **Faltan litros** | falta ese tanto de lo pagado en el depósito (la boya). Con el aforador en su techo el salto es un mínimo y no se juzga | `combustible.rara_boya_pct`, 65 % |
| **Fuera de turno** | a esa hora, con el margen, **nadie** tenía planificado ese coche, **ni** la persona (la de la tarjeta, la de BOLT o la del bot) tenía turno, **ni** nadie trabajaba con el coche en BOLT (viaje, espera o descanso) **ni** lo tenía abierto en el bot | `combustible.rara_margen_turno_h`, ±2 h |

El turno de día va de 05:00 a 17:00 y el de noche de 17:00 a 05:00 del día siguiente (`HORA_DIA` y `HORA_NOCHE`); el plan sale de `f_cobertura`. Que la persona de la tarjeta no sea la de BOLT **no** es rara: se queda en la pantalla, sin aviso, como hasta ahora.

### El aviso

La pasada de cada 10 minutos (en el cron del buzón, detrás de la auditoría con Mapon) juzga las cargas nuevas y las que han cambiado desde la última vez (Mapon, BOLT o el bot las han vuelto a mirar), de los últimos 35 días. El juicio se guarda en la carga (`rara_motivos`: `NULL` sin juzgar, vacío si es normal; `rara_urgente`, `rara_detalle` con los umbrales y a quién se avisó).

- Se avisa **cuando ya está todo mirado** (la auditoría acabada y BOLT sin «pendiente»), salvo la urgente, que va al momento.
- Un aviso **por carga**, a quien tenga la función «Recibe los avisos de cargas raras de combustible» (`avisos_combustible`, de db/248: Ignacio), con enlace a la carga.
- **Solo las cargas desde el 01/12/2026** avisan; las de antes se juzgan para el filtro, sin aviso.
- Si una deja de ser rara antes de revisarse (otra pasada de Mapon), su aviso se anula.
- El menú lleva el número de las raras sin revisar a quien tiene la llave de revisar.

### La revisión

En la ficha de la carga, el bloque **«Carga rara»** dice cada motivo con su cifra y su umbral, y quien tiene la llave `/combustible/revisar` pulsa **«Revisar»**: **justificada**, **a investigar** o **para descontar**, con una nota obligatoria. Revisarla cierra su aviso. Una por carga (`repostaje_revision`); revisarla otra vez la cambia y el [[Libro de auditoria]] guarda lo de antes.

En la lista: la marca **«Urgente»** (rojo), **«Rara»** (ámbar) o **«Revisada»** junto a la fecha, la cifra «raras sin revisar» y el filtro «Cargas raras»; el Excel lleva los motivos y la revisión.

### Medido el 01/12/2026: noviembre con la regla definitiva

El juicio de `combustible.raras.js` pasado por las cargas de Madrid de noviembre, en producción y en solo lectura (`Scripts de análisis/combustible-raras/simular.js`): **23 raras de 2.256 (1,0 %)**, menos de un aviso al día; ninguna urgente.

| Motivo | Cargas |
|---|---|
| Faltan litros | 16 |
| Fuera de turno | 6 |
| Coche lejos y faltan litros | 1 |

Antes de decidir el margen se midió fuera de turno con 0, 1 y 2 horas (solo sin trabajar con el coche): 29, 18 y 8. Con el coche en «viaje» en BOLT a la hora de repostar salían 242: el estado de BOLT, por sí solo, no vale para decir si alguien estaba de servicio.

## El correo de Ballenoil

Remitente `noreply@ballenoil.es`; asunto *«Adjuntamos los datos del repostaje realizado el día 22/10/2026 en la estación de COSLADA. con DNI & GO⛽️»*. Dos partes, `text/plain` y `text/html`, **y la text/plain también es HTML**. En el cuerpo, una frase con el día y la estación, otra con lo que se ahorró, y el «Detalle del repostaje»:

```
Conductor: …                                    una persona, «PROVISIONAL 54» o «[TALLER GUTI]»
Matrícula: 9107LWS
KM: 123842                                      lo teclea el conductor
Fecha de cargo: 22/10/2026 06:50
Importe total recarga: 50,00€
Fecha repostaje: 22/10/2026 06:49
Importe repostaje: 47,43€
Importe devuelto a su saldo de recarga: 2.57€   OPCIONAL, y con PUNTO decimal
Litros: 27,432L
Carburante: Sin plomo
```

Lo que enseñaron los primeros diez correos de verdad (21-22/10/2026):

- **Los dos decimales en el mismo correo.** Los importes van con coma y el «devuelto» con punto, con dos decimales, con uno (`31.1€`) o con ninguno (`33€`). El lector acepta las dos: si hay coma y punto, el último es el decimal; si hay uno solo, es el decimal.
- **La estación** lleva espacios, guiones, paréntesis y tildes —`PRAT DE LLOBREGAT (EL).`, `HOSPITALET DE LLOBREGAT (L´).`, `BARCELONA - CLOT.`, `MONTMELÓ.`— y el punto final es de la frase, no suyo. Si la frase no está, se saca del asunto.
- **Los saltos de línea** vienen de cuatro maneras (`<br />`, `<br/>`, `<br / >` y hasta `</br>`); también valen con atributos (`<br style=…>`). Y por si un día desaparecen, cada dato se corta también donde empieza la etiqueta siguiente, la estación se corta en el punto que va antes de «En este repostaje» (o se saca del asunto, que acaba en «con DNI») y al carburante no se le pega el pie.
- **Las líneas de más de 990 caracteres llegan partidas** con `!`, salto y un espacio (*«comerciale! s»*): lo hace un servidor del camino después de que Ballenoil firme. El lector deshace el corte antes de leer. → [[Trampas conocidas]]
- **Sin hora no hay repostaje**: «Fecha repostaje: 22/10/2026» a secas queda «no se pudo leer»; leerla como las 00:00 haría mirar BOLT a medianoche.
- **Los km no son de fiar**: salen `20`, `30` y `400` en coches de más de cien mil. Se guardan tal cual; contrastarlos es de la auditoría.
- **El ahorro no siempre viene**, ni el «devuelto».
- **Dos llegaron reenviados por la oficina** (`admin@telecab.es`, «RV: Adjuntamos…»), de antes de que Ballenoil escribiera a `datos@`; uno de ellos no llegó de otra forma. Se leen también: ver abajo.

Las horas son **de Madrid** y vienen sin zona: se guardan con `::timestamp AT TIME ZONE 'Europe/Madrid'`, nunca pasándolas por un `Date` de JavaScript (en Render el huso es UTC). → [[Trampas conocidas]]

## Un lector por proveedor, elegido por el remitente

`combustible.lector.js` mira **el sobre** (remitente y asunto) y decide de quién es; solo entonces se baja el cuerpo. **Los correos de otros remitentes no se tocan, ni se abren**: el buzón es el de Camilo y tiene de todo.

- **Ballenoil**: cualquier dirección de `ballenoil.es/.com/.net` **con el asunto de un repostaje** («…datos del repostaje realizado…»). Lo demás de Ballenoil —promociones del Club, facturas, respuestas de cliente@— no se baja ni se guarda: serían filas rojas de «no se pudo leer» para siempre y la cifra «sin leer» dejaría de avisar de lo que importa. Se cuentan en la pasada (`otros`, y la nota lo dice) por si un día cambian el asunto.
- **Reenviado por la casa**: de `@telecab.es` y con el asunto de Ballenoil. Solo cuenta si dentro aparece la dirección de Ballenoil (la cabecera «De:» del reenvío); si no, era otra cosa con un asunto parecido y se deja.
- **Petroprix**: cualquier dirección de su dominio (aún no se sabe su asunto). **Sus repostajes no llegan por correo, sino por Excel** (23/10/2026: [[#Petroprix, por Excel (db/215)]]); el lector del correo se queda preparado por si un día mandan alguno. **Todavía no sabe leer** —no ha llegado ninguno—, así que sus correos se guardan como «no se pudo leer», con sus partes tal cual llegaron. El día que se escriba su lector (copiando el de Ballenoil), se ponga su asunto y suba su `version`, la pasada siguiente los relee desde lo guardado, sin ir al buzón.

Un correo que no se entiende **no se pierde**: queda «no_leido» con el motivo —*«No encuentro: Litros»*, *«No entiendo: Importe repostaje «cuarenta€»»*— y lo que sí se leyó. Se guardan **las partes tal cual llegaron** (`cuerpo_partes`), no solo el texto ya convertido: si lo que falla un día es la conversión, releer desde el texto no lo arreglaría. Uno que se entiende pero tiene algo raro (la recarga menos el repostaje no da lo devuelto, un precio por litro fuera de 0,80-3 €) se guarda «leido» **con avisos**.

**Lo que no puede ser no llega a la base.** Unos litros fuera de 0-200, un importe de más de 2.000 € o un precio por litro fuera de 0,30-10 € dejan el correo «no se pudo leer», diciendo los valores; 0 litros solo vale con 0 € (un repostaje anulado: se lee, con su aviso). Unos km de más de dos millones se dejan vacíos con un aviso. Y si aun así la base rechaza algo, el correo se guarda igual, «no_leido» y con el porqué: sin fila, se volvería a bajar y a fallar hasta perderse. → [[Trampas conocidas]]

**¿Es de verdad de Ballenoil?** La cabecera «De:» no prueba nada, y un repostaje se va a auditar contra un conductor. Cada correo se comprueba con su **firma DKIM** (`services/dkim.js`; DonDominio no deja su veredicto en la cabecera `Authentication-Results`, así que se hace aquí). Los nueve directos que hay cuadran todos. En la ficha sale *¿Es de verdad del proveedor?*: sí, **sin verificar** —y entonces el repostaje lleva un aviso: *«no te fíes de él sin mirarlo»*— o *no se puede saber* (los reenviados por la oficina: el reenvío pierde la firma del original; o el DNS no contestó).

## La pasada (cada 10 minutos, o el botón)

1. **Entrar.** La contraseña es la de correo de la ficha de `datos@telecab.es` (Configuración → Mi perfil), **cifrada** con `CRED_KEY`, y se descifra en memoria. No se escribe en ningún fichero ni en el log. El servidor es `imap.dondominio.com` (o `correo_imap_host` de `config_app`; el buzón, `combustible_buzon`).
2. **En solo lectura.** Las carpetas se abren con EXAMINE: **nada se marca como leído, ni se mueve, ni se borra**. Comprobado contra el buzón real el 22/10: los correos sin leer siguieron sin leer después de bajarlos enteros (también el correo en crudo, para la firma).
3. **INBOX y Spam.** El antispam de DonDominio puede mandar a Spam un correo con «⛽️» en el asunto; si no se leyera también, no se vería nunca. En la misma conexión, y cada correo con su carpeta (los UID son por carpeta, y la clave sin Message-ID la lleva). Una carpeta que no exista se apunta y no para la pasada.
4. **Desde cuándo.** Una semana atrás, o desde la última pasada buena si fue antes (el servidor estuvo parado); la primera vez, desde el 01/10/2026. Lo que ya está guardado ni se baja.
5. **Sin duplicar.** El Message-ID es único; sin él, el UID del buzón con su carpeta. Y el mismo repostaje en dos correos (mismo proveedor, coche, hora e importe) deja uno «leido» y el otro **«repetido»**, apuntando al primero: así no se suma dos veces.
6. **Nunca lanza.** Un correo que revienta se cuenta y se apunta, y los demás siguen. Uno que no se puede bajar (se movió o se borró mientras se leía) también: no se guarda y la pasada siguiente lo intenta otra vez. Si no se puede entrar, la pasada queda escrita con el porqué y su tipo —la contraseña que el servidor no acepta, la que no se puede descifrar (`CRED_KEY`), el buzón sin cuenta en el ERP, el servidor que no contesta— y la pantalla lo pinta en rojo.
7. **La contraseña que no vale no se reintenta sola.** Si el servidor la rechaza, el cron no lo vuelve a intentar hasta que la contraseña de la ficha cambie (se compara la huella de la contraseña **cifrada**, `pass_huella`; nunca se guarda la contraseña). 144 intentos fallidos al día desde la IP de Render podrían hacer que DonDominio la bloquee, y es la IP que manda los correos de todo @telecab.es. El botón sí lo intenta siempre, y la nota lo explica.
8. **Una a la vez, pero sin quedarse colgada.** Si el botón coincide con el cron, la segunda se salta (y el cron lo dice en el log). La lectura del buzón tiene un tope de 4 minutos, y una pasada que lleva más de 8 se da por muerta: se cierra su fila con el error y la siguiente entra.
9. **Después de los correos**, los «no_leido» que el lector de ahora ya entiende se releen; los leídos sin coche, sin sede o con un coche que BOLT no tenía **se vuelven a casar** (un mes: el coche puede darse de alta después); y los que esperaban a BOLT se vuelven a mirar.

Cada pasada deja su fila en `repostaje_lectura`: cuántos correos vio, cuántos eran de proveedores, cuántos ya estaban, nuevos, sin entender, repetidos, releídos, vueltos a casar, del proveedor que no eran repostajes y con error. Se guardan 30 días (90 las que fallaron).

**No va en el latido de la [[Ingesta]], a propósito.** El latido es de minuto y va en serie: un DonDominio colgado (15 s para conectar, 60 de socket) retrasaría los apuntes de BOLT de los que viven el mapa y En directo. Va en su propio cron, con su propia bandera.

**En modo pruebas** (`MODO_PRUEBAS=1`, el [[Entorno de pruebas local]]) el cron no arranca, como ninguno. El botón sí lee el buzón real —es solo lectura— y el log lo dice: *«🧪 [PRUEBAS] Combustible: se lee el buzón REAL datos@telecab.es en solo lectura…»*. La pasada queda marcada como de pruebas.

## Con qué casa cada repostaje

- **El coche y su sede.** Por la matrícula normalizada, en Vehículos. Si no está dado de alta, la sede de la empresa de BOLT que lo tiene (Barcelona en `sede_bolt_vehiculo`, Madrid en Flota viva). Si nadie conoce el coche, **la de la cuenta de BOLT de la persona de la tarjeta** (`5369LHJ`, de una persona con cuenta en Barcelona, salía «sin sede», se miraba BOLT en Madrid y quien entra con la sede de Barcelona no lo veía). Si tampoco, **sin sede**, y la matrícula sale en ámbar. No se queda así para siempre: cada pasada vuelve a casar los de un mes. Hay repostajes de **Madrid y de Barcelona**, y aquí se ven los dos: a diferencia de Taller o Facturas, que son solo de la [[Sedes|flota vigilada]], la tarjeta se usa en las dos sedes y la auditoría tiene que verlas. El filtro de sede los separa, y quien entra con la sede de Barcelona ve de entrada los suyos.
- **La tarjeta.** «PROVISIONAL 54» es una **tarjeta provisional**: no es de nadie y se marca. Lo que va entre corchetes es una nota (`[TALLER GUTI]`, `[chico de apoyo…]`). Si es una persona, se casa **por sus palabras** con las fichas (nombre y nombre de BOLT) y con las cuentas de BOLT: sin tildes ni mayúsculas, y vale también que las palabras de una estén todas en la otra (dos como mínimo). En Barcelona no hay fichas: la persona es su cuenta de BOLT. **Si el nombre vale para dos personas, no se enlaza con ninguna** («ambiguo»); la sede del coche desempata.
- **El bot de WhatsApp a esa hora** (db/215): quién había abierto turno en el bot con esa matrícula, o el último que lo cerró (hasta 12 h). Ver [[#Quién llevaba el coche: BOLT y el bot]].
- **BOLT a esa hora.** En Madrid, el tramo de Flota viva de ese coche que contiene la hora (como hacen las [[Sanciones de velocidad]], pero desempatando los tramos que empiezan en el mismo instante, ver [[Trampas conocidas]]); en Barcelona, sus apuntes (`sede_bolt_state_log`), y «hace cuánto lo dejó» desde su último apunte con ESE coche. Sale *conectado* (lo llevaba alguien en la app), *el último que lo llevó* (con hace cuánto, hasta 12 h), *nadie*, *el coche no está en BOLT* (se vuelve a mirar un mes, por si se da de alta) o **pendiente**: BOLT aún no ha llegado a esa hora, y se vuelve a mirar sola en las pasadas siguientes. Esperar no es lo mismo que «nadie». A los tres días sin que BOLT llegue se cierra como **sin datos** y ya no se promete mirarlo.
- **¿Coincide?** La persona de la tarjeta contra la de BOLT: por la ficha, por la cuenta o por el nombre. Dos cuentas distintas no dicen que sean dos personas (hay 72 con más de una), así que ahí manda el nombre. Una tarjeta provisional no se compara: quien repostó lo dice BOLT.

## La pantalla

`/combustible`, en el grupo Taller del menú. Lista → ficha → atrás con el componente Listado ([[Componentes de la casa]]):

- **Arriba, las fechas** (del/al, con «Hoy», «7 días», «Este mes» y «30 días»): van al servidor. Por defecto, los últimos 30 días.
- **Los de Petroprix, en la misma lista** (db/215): la estación es la primera línea de la celda del Excel (la dirección, en la ayuda); el conductor, el que dicen BOLT y el bot (Petroprix no lo dice); los litros con los dos decimales del Excel. Ver [[#Petroprix, por Excel (db/215)]].
- **La lista son los repostajes leídos, y nada más** (23/10/2026). Camilo: *«quita lo del estado leído no sé qué»*. Fuera la columna de estado: **los repetidos no salen** ni en la lista ni en las cifras (se llega a ellos desde la ficha del bueno, «Llegó también en») y **los que no se pudieron leer van en un aviso rojo encima**, cada uno con el enlace a su ficha. Columnas: fecha y hora, matrícula, sede, estación (en ámbar si no casa con la lista), el conductor de la tarjeta —y debajo el de BOLT cuando no coincide o la tarjeta no es de una persona—, litros (con los tres decimales del correo), importe, **GPS** (los metros con su punto de color) y **Boya** (el **déficit**: lo que falta para lo pagado, en %, con su punto, y debajo los litros que faltan o los que subió de más; un mínimo que ya llega a lo pagado es verde). El €/litro va al Excel y a la ficha: con las dos columnas nuevas, a 1280 px la tabla se salía de su caja.
- **Cada fila se pinta con el peor de sus dos colores**, con un fondo suave (los tres al 10 %, con los tokens de la casa, que cambian con el tema; el verde iba al 5 % y en oscuro apenas se distinguía de una fila sin color). Sin dato en los dos, sin color. **El color nunca va solo** (revisión del 23/10/2026): cada color tiene **su forma** —un visto para el verde, el triángulo de aviso para el amarillo, un aspa para el rojo y un círculo vacío sin color—, porque con daltonismo rojo-verde dos puntos de color no se distinguen; el icono dice su nombre al lector de pantalla (`role="img"` y `aria-label`); lleva su cifra al lado, y la ayuda de cada celda dice el color, de dónde sale y la regla. Lo pequeño de esas celdas va más oscuro que el gris de siempre: sobre una fila teñida, el gris se quedaba por debajo de 4,5:1.
- **La boya, en dos líneas** (23/10/2026): el % de lo que FALTA, con su color, y debajo «faltan 3,1 L», «+3,5 L de más» (no cuenta) o «lo pagado». Un mínimo (el aforador en su techo, sin corregir) que ya llega a lo pagado: «≥ +3,5 L de más», verde. **El % y los litros no se contradicen** (revisión del 23/10/2026): se redondeaban por separado y con la boya en 46 L y 46,04 L pagados salía «0,1 %» con «faltan 0,0 L», y la ficha decía «no falta nada». Manda el % que se ve: si es más de 0, lo que falta nunca es 0 («faltan 0,04 L», con dos decimales solo ahí); si es 0, no falta nada. Ver [[#La boya solo cuenta lo que falta (23/10/2026)]].
- **El conductor, con BOLT y el bot debajo** (db/215): la tarjeta (Ballenoil) o la persona que dicen BOLT y el bot (Petroprix), y debajo, en pequeño, lo que añaden: «BOLT y bot: la de la tarjeta», «BOLT: X · Bot: Y» (con el triángulo de aviso si no coinciden), «Bot: Y · BOLT: nadie» (aviso: abrió turno en el bot y no se conectó), «sin turno en el bot». Un turno del bot que nadie cerró (lo cerró el sistema a las 14 h) dice «(sin cerrar)». **Un turno del bot ya cerrado a esa hora** se dice «Bot (cerró hace 11 h): Y», sin aviso: no contradice a BOLT ([[#Quién llevaba el coche: BOLT y el bot]]). **En Barcelona**, que casi no abre turno en el bot, no sale «sin turno en el bot».
- **Lo pequeño de esas líneas, legible en claro** (revisión del 23/10/2026): iban en ámbar o en gris de `text-xs`, y en el tema claro, sobre una fila teñida, se quedaban en 3,9-4,4:1. Ahora van con el texto de la casa al 75 % (como el GPS y la boya: 7,2:1 en claro y 9,1:1 en oscuro sobre cualquier fila), y lo que avisa lleva delante el triángulo de aviso, con su nombre para el lector de pantalla: el color ya no va solo.
- **Filtros**: sede, **color** (rojo, amarillo, verde, sin color, con cuántos), BOLT (la tarjeta no coincide, coincide, esperando), **BOLT y bot** (distintos, solo en el bot, **el bot, ya cerrado**, la misma, sin turno en el bot, ninguno; con cuántos) y proveedor. Las cifras de arriba son de lo que se ve; «en rojo» y «en amarillo» también filtran. El buscador, por matrícula (también «8997 LDK» o «8997-LDK»), conductor, estación o gasolinera de la lista.
- **La nota** dice la última lectura del buzón: cuándo, quién (sola o a mano) y qué hizo, o, en rojo, por qué no pudo entrar y cuándo fue la última buena (y, si es la contraseña, que el cron no la reintenta sola). **También en rojo si la última lectura tiene más de media hora**: una lista sin nada nuevo puede ser que no ha habido repostajes o que nadie está leyendo el buzón. Donde la lectura automática está apagada (entorno de pruebas, `COMBUSTIBLE_CORREO=off`) lo dice en ámbar, y dice también si la auditoría sigue sola: desde la revisión del 23/10/2026 tiene su propia bandera (`COMBUSTIBLE_AUDITORIA=off`), porque los del Excel no dependen del correo.
- **El historial** (el botón del reloj, solo con su icono: a 1280×593, con «Importar Excel» al lado, el buscador y los botones bajaban a otra línea y la página ganaba barra): los Excel de Petroprix importados —cada uno con sus filas, nuevas, ya estaban, errores y avisos al abrirlo, y el ritmo de la auditoría sin prometer horas: decía «0 cada 0 minutos» hasta la revisión del 23/10/2026— y las últimas 30 lecturas del buzón, una debajo de otra (en el móvil, la tabla de tres columnas dejaba fuera «qué pasó»). **«Importar Excel»** y **«Leer el buzón ahora»**: solo con la llave `/combustible/leer`; lo nuevo sale ya con su gasolinera.
- **Hasta dónde llega Petroprix**, al lado de las fechas: «Petroprix (Excel): hasta el 22/10/2026 18:14», y en su ayuda qué fichero, cuándo y quién. Sin correo, la lista solo llega hasta el último Excel: un hueco después no es que no repostara nadie. No va como otra nota encima de la lista: a 1280×593 una línea más dejaba la rejilla por debajo de su mínimo.
- **La ficha de uno de Petroprix**: en vez de la tarjeta y el correo, «Quién repostó: Petroprix no lo dice», BOLT y el bot con sus horas y si dicen la misma persona; el método de pago, el «Vehículo» de Petroprix y sus avisos; y **la fila del Excel** tal cual llegó, celda a celda, con el fichero, la fila y quién lo importó.
- **La ficha**: arriba, **la auditoría** (el color de la fila y por qué, las dos tarjetas de GPS y boya y en qué estado está: pendiente, a medias, hecha o sin datos, con cuántos intentos y el equipo de Mapon); **dónde estaba el coche** (la estación del correo, la gasolinera de la lista y cómo casó, la parada con su hora y su dirección y el enlace al mapa, la distancia con el enlace «el coche y la gasolinera», la más cercana de la lista); **el aforador** (el nivel 15 minutos antes y 30 minutos después de la hora del Excel o del correo, cada uno con su hora —y la de la lectura que valió, si fue de bastante antes o después—, lo que subió, lo que gastó entre medias, el techo y su corrección, los litros de la boya y los pagados, lo que falta y su porqué, y el dibujo de las lecturas de T − 60 a T + 90 con las dos marcas, el nivel de cada una, la hora del repostaje y, en gris, el rato que Mapon lo da parado; la lectura que valió, si cae fuera del dibujo, se dice al pie con su hora y su día); y luego el repostaje entero, el coche, quién y la lectura del correo, como antes.
- **«Auditar ahora»** (en la ficha) y **«Corregir la gasolinera»** / **«Quitar lo puesto a mano»** (en el bloque de dónde estaba el coche): con la llave `/combustible/leer`.

Con el Excel (23/10/2026), otra vez a 1529×729, 1280×593 y 375×812, en claro y en oscuro: la página no se desplaza de lado y, en las dos de escritorio, tampoco de arriba abajo (a 1280×593 la rejilla queda en 183 px: las filas tienen dos líneas). Las cifras siguen en una línea: las de BOLT y el bot van en su filtro, no arriba.

La rejilla llega justo hasta abajo de la ventana (`ajustarAlto` del Listado, 23/10/2026): la nota de la lectura ocupa una línea o dos y el aviso de los no leídos sale o no, y con un alto fijo la rejilla se salía 30 px a 1529×729 y había doble barra. Probada a 1529×729, 1280×593 y 375×812, en claro y en oscuro: la página no se desplaza de lado y, en las dos de escritorio, tampoco de arriba abajo; en el móvil la página baja como siempre y la rejilla tiene su alto de antes.

## La auditoría con Mapon (db/213)

Camilo, 22/10/2026: *«Con el criterio del GPS con un margen de error de menos de 700 m de verde, menos de 1600 m de amarillo y más de 1600 m de rojo. Para lo de la boya como me dijiste que llegaba hasta un 33 % de error, entonces de verde < 35 %, de amarillo < 65 % y rojo >= 65 %.»* Y el Excel `gasolineras_ballenoil_madrid_barcelona.xlsx`: *«esos son los alias que maneja Ballenoil con sus gasolineras, los nombres y las coordenadas»*.

**A Mapon solo se le pregunta**: seis lecturas nuevas de `services/mapon.js`, todas GET y de UN coche en una ventana de horas. Ninguna orden, ningún relé (el comprobador lo vigila con un Mapon de mentira que apunta todo lo que se toca). Es una excepción a la [[Ingesta|una sola puerta]], apuntada en `comprobar-ingesta.js` con su motivo: traer el aforador de toda la flota cada 5 minutos para mirar veinte repostajes al día no tiene sentido, y en el latido una pasada lenta de Mapon retrasaría los apuntes de BOLT. El resultado se guarda en el repostaje y **la pantalla lee la base**, nunca a Mapon.

### Las gasolineras

`gasolinera` (db/213) son las **143 de Ballenoil del Excel** (112 de Madrid, 31 de Barcelona), cargadas en la propia migración con su nombre, dirección, provincia, sede, coordenadas y **de dónde salen** (`precision`): las publica Ballenoil (`web`, 105), geocodificadas de la dirección con OpenStreetMap (`geocodificada`, 16), una carretera o un número que no se encuentra (`aproximada`, 14) o **ninguna** (`sin`, 8: Clot, La Trinidad, Colmenar Viejo I y II, Las Mercedes, Las Rejas, Pelayos de la Presa y Torrejón IV; la web solo da el código postal). Comparadas fila a fila con el Excel: las 143, sin una diferencia. `proveedor` deja sitio a Petroprix. Las coordenadas que no son de la web llevan **«≈»** en la lista y su aviso en la ficha.

**db/214** (23/10/2026) le pone a **Clot** las coordenadas que dio Camilo (41.406171, 2.187458), con una precisión nueva, `validada`: puestas a mano por quien conoce la gasolinera, sin «≈». Y devuelve a la cola sus repostajes ya auditados, porque la auditoría no vuelve sola a los acabados. Quedan **7 sin coordenadas**. Para otra, lo mismo: una migración nueva con `precision = 'validada'`, nunca editar la 213.

**El correo y la lista no llaman igual a la misma gasolinera**, así que se casa **por sus palabras** (`combustible.gasolinera.js`), como el nombre de la tarjeta: sin «Ballenoil», sin tildes, mayúsculas ni signos, sin artículos ni preposiciones en castellano y catalán, y con el número romano aparte. **El número manda y sin número es el I**: «COSLADA» es Coslada I, no Coslada III; «CORNELLÀ DE LLOBREGAT II» es Cornellà II, no Cornellà. Exacto (las mismas palabras) o parecido (las de uno están todas en el otro: «PRAT DE LLOBREGAT (EL)» → El Prat; «ARGANDA III» → Arganda del Rey III). Una gasolinera con dos nombres («Cerdanyola del Vallès / Sardañola del Vallés») casa por los dos.

- **Si duda, ninguna, y lo dice**: «BARCELONA» a secas vale para Asunción y La Trinidad. Casar mal es peor que no casar: la distancia se mediría contra la que no es y pintaría de rojo a quien repostó donde decía. La sede del coche desempata.
- **Lo que le sobra al correo puede señalar a otra** (revisión del 23/10/2026). «Parecido» aceptaba que todas las palabras de la lista estuvieran en el correo y no miraba las que sobraban: «ALCORCON - EL CANO» casaba con **Alcorcón I** (sin número es el I) aunque «cano» es de Alcorcón II (El Cano). Igual «ARGANDA DEL REY - FULL OIL», «MATARO PARK», «MATARO - SANT SIMO», «LEGANES - LA FORTUNA», «ALCORCON - VIRGISA», «MOSTOLES - AIDATER» y «MOSTOLES - AIDATER II» (que tomaba el II por el número y casaba con Móstoles II, siendo la VII). Ahora, si al correo le sobran palabras y hay **otra gasolinera que tiene todo lo de la elegida y alguna de las que sobran**, es **ambiguo**, con las dos (o tres) de candidatas. Tiene que tener todo lo de la elegida, no basta la palabra suelta: en «BARCELONA - CLOT» sobra «barcelona», que está en otras cuatro de la lista, pero ninguna es Clot; y en «PRAT DE LLOBREGAT (EL)» sobra «llobregat», que es de Hospitalet. Esos casan como antes. Los 143 nombres de la lista, escritos como en un correo, siguen volviendo cada uno a la suya.
- **Nunca se casa por el GPS.** La auditoría mide si el coche estaba en la gasolinera del correo; elegirla por dónde estaba el coche sería darle la razón antes de mirarlo. El GPS solo enseña, aparte, **la más cercana de la lista** y a cuánto.
- **Lo que no casa se ve** (la estación en ámbar, «gasolinera sin casar» o «dudosa» en la columna del GPS) **y se pone a mano en la ficha**: «Corregir la gasolinera» abre la lista (por sede, la del coche primero, con buscador por nombre o dirección). Lo puesto vale **para ese nombre de estación y para siempre** (`gasolinera_alias`): los repostajes de antes y los que lleguen con ese nombre, escrito como sea, pasan a esa, y la distancia se rehace con la posición que ya había, sin preguntar a Mapon. «Quitar lo puesto a mano» los devuelve a casarse por el nombre.

Los 20 repostajes del 21 al 23/10/2026 casaron todos solos (14 por el mismo nombre, 6 por nombre parecido), sin dudas.

### El GPS: dónde estaba el coche

**La parada de Mapon** (`route/list`) que **cubre** la hora del correo: es donde estuvo apagado en el surtidor, y su posición es la de un coche quieto. El correo da el minuto, así que vale una que empiece dentro de ese minuto. **Las paradas que se tocan en el mismo sitio se juntan** (menos de un minuto entre una y otra, a menos de 100 m): Mapon parte una parada a medianoche, y a veces con un «trayecto» de 16 segundos y 0 km, y la ficha del 8997LDK decía «parado de 00:00 a 00:00».

Si ninguna la cubre, **su posición en ese instante** (`unit_data/history_point`), que Mapon da como el punto más cercano: si está a más de 20 minutos, no vale para decir dónde repostó, y se dice. Con la posición, los metros a la gasolinera casada (haversine). **Sin coordenadas en la lista o sin gasolinera casada, no hay metros ni color por el GPS**, y se dice por qué.

**Una parada de al lado no vale por sí sola** (revisión del 23/10/2026). Hasta entonces se aceptaba una que acabara 5 minutos antes o empezara 5 después, y se usaba sin mirar más. El n.º 16 (8997LDK, 00:05) cogió la de 23:14 a 00:00 en la Av. de Burgos y la ficha decía «parado allí», cuando a las 00:04:59 el coche ya iba a 1.676 m de allí. Y el 7909LRJ suele aparcar en Fernando Pessoa, a 1 km de Asunción, minutos después de repostar sin apagar el coche: medido desde ese aparcamiento saldría amarillo o rojo sin motivo. Ahora una parada a menos de 5 minutos que no cubre la hora solo se toma **si a esa hora el coche seguía a menos de 100 m de ella**, porque el reloj del correo y el de Mapon no son el mismo, o si Mapon no da su posición. Pasa de verdad: el n.º 17 (7909LRJ, 03:43) arrancó un minuto antes de la hora del correo y a esa hora seguía a 14 m. Si ya se había movido, manda su posición, y la ficha dice **«ya iba andando»** (o «aún iba andando») con la parada de al lado, su hora y a cuántos metros quedaba. (La boya no depende de la parada desde el 23/10/2026: [[#La boya con la ventana fija (23/10/2026, db/216)]].)

**Una parada de Mapon tiene que ser de verdad** (revisión del 23/10/2026). Un coche con el GPS roto, o con el equipo sin señal, sale en `route/list` como **parado horas en el último sitio que se vio**, y se auditaba desde ahí: rojo por el GPS y, midiendo la boya de un extremo de la «parada» al otro, rojo también por la boya. El **9521MMX** (32 repostajes en el Excel) salía «parado de 00:00 a 00:00» en San Fernando el día que repostó en Torrejón (5.443 m, y −14 L de un día al siguiente: 186 %). Así que una parada de **más de una hora** no vale (`andaDentro` y `subeEnElla`, en `combustible.auditoria`):

- si **dentro** el aforador se mueve 3 L o más (la mediana de 5, de la más baja a la más alta, sin los 2 minutos de cada borde; `boya.cambioDentro`): el aforador solo lee con el coche encendido, así que el coche andaba. El 9521MMX: de 18 a 39 L dentro de su «parada» de 24 h. **Desde el 26/10/2026, solo si la parada queda lejos de la gasolinera** (700 m o más): el 9107LWS esperó 3,9 h con el motor encendido en el surtidor de L'Hospitalet, a 26 m, y salía sin color por «andaba». Una parada **abierta** (Mapon aún no la ha cerrado) también se mira, hasta la hora del repostaje: ver [[#Las malas lecturas de Mapon (26/10/2026, db/218)]];
- o si está **lejos de la gasolinera** (700 m o más) y **al acabar el depósito tiene 5 L o más** que al empezar: un coche aparcado no reposta; es el equipo sin señal. El **0454MMZ**, el 04/10 a las 16:20 en Alcorcón: «parado» 5,8 h en el Paseo de Extremadura, a 9.590 m, sin una lectura dentro, y al arrancar con 13 L más (25 → 38). Solo se mira en la parada que se toma como el sitio del repostaje (la que cubre la hora, o la de antes del Excel si no hay nada más cerca): una parada larga «de al lado» es la de un coche que estuvo aparcado y luego fue a repostar, y ahí el depósito sube después, en la gasolinera. En la gasolinera, repostar dentro de una parada larga es lo normal: vale.

Entonces **el GPS va sin color** —ni la posición a esa hora, que es la del sitio donde se quedó clavado—, con el porqué en la ficha («Mapon da el coche parado 24 h… el coche andaba y su GPS no lo vio»; en la lista, «GPS sin señal»), y la boya, que desde el 23/10/2026 no mira la parada, se mide igual. Una parada larga **con el depósito quieto sí vale**: un coche aparcado de verdad lejos del surtidor es justo lo que hay que ver (el 8512LDS en L'Hospitalet y el 8997LDK en Madrid siguen rojos: su depósito no subió). Medido en la muestra: los tres del 9521MMX y los dos del 0454MMZ salen sin color por el GPS y verdes por la boya; el de Torrejón del 12/10 y el de Alcorcón eran rojos de mentira.

**La parada de antes, lejos** (Excel, revisión del 23/10/2026). La que acabó hasta 5 minutos antes es la del repostaje, pero si desde ella no sale verde puede ser otra: el coche paró a dejar a un pasajero, fue a la gasolinera y repostó sin apagarse, y Mapon no apuntó la parada del surtidor. Entonces se mira también **su posición a la hora del Excel** y vale lo que quede más cerca de la gasolinera; la ficha lo dice. Así nunca acusa más que la parada sola. Si Mapon no contesta a esa pregunta, se mide desde la parada y se vuelve a mirar.

**La parada desmentida** (26/10/2026). Lo mismo con la parada que **cubre** la hora, si desde ella no sale verde y el propio Mapon la desmiente: la ruta que la cierra arranca a más de 300 m de ella, o tiene **dentro** de la parada un punto del coche a más de 300 m. Entonces manda el punto del coche a esa hora, si es de 5 minutos o menos y queda más cerca de la gasolinera; la ficha dice dónde lo daba parado y por qué no es de fiar. Ver [[#Las malas lecturas de Mapon (26/10/2026, db/218)]].

**La hora del correo, el día del cambio de hora.** El último domingo de octubre, de 02:00 a 02:59, cada hora pasa dos veces, y la base se queda con la segunda (`AT TIME ZONE 'Europe/Madrid'` elige el horario de invierno). Si el correo llegó **antes** de esa segunda, el repostaje fue en la primera: la auditoría mira una hora antes, y la ficha lo dice. Sin esto se auditaba una hora tarde, con el coche en otro sitio y el depósito ya sin subir, y salía rojo por los dos lados sin haber nada raro. El turno de noche de Barcelona reposta a esas horas. Lo guardado no se toca. → [[Trampas conocidas]]

### La boya: cuánto subió el depósito

El aforador de Mapon es la boya del depósito, leída por el CAN ([[Mapon#Combustible]]): **litros enteros, baila ±1 L y solo lee con el coche encendido**; el de los Ioniq, además, **solo manda lectura cuando cambia** (el 9775LRH estuvo seis horas y media en 43 L sin una). Desde el 23/10/2026 se mide con **la ventana fija** de Camilo (`combustible.boya.ventana`): **el nivel 15 minutos antes de la hora del repostaje y el de 30 minutos después** (la del Excel o la del correo), más lo que el coche gastó andando entre las dos lecturas. **Ya no se busca la parada**: la del 1212MJY empezaba con el depósito ya lleno y salía un 95 % rojo de un repostaje bueno. Ver [[#La boya con la ventana fija (23/10/2026, db/216)]].

- **El nivel a una hora, con lecturas que van a ratos** (`nivelEn`): del lado bueno —para el antes, la última lectura a T − 15 o antes; para el después, la primera a T + 30 o después—, y con ella las de sus 10 minutos hacia ese mismo lado (hasta 5): **la mediana si son 3 o más** (el baile de ±1 L), y **si son 1 o 2, la más cercana** (el aforador de los Ioniq: su última lectura es el nivel que había; la mediana de cinco cogía niveles de horas). Se busca **en toda la serie que se le pide a Mapon** (72 h antes y 48 h después; los Ford, 24 h antes): aparcado, el nivel no cambia, para repostar otra vez hay que andar hasta el surtidor, y lo que anduvo entre medias lo suman los km. Hasta la revisión del 23/10/2026 se buscaba solo 12 horas, y se perdían rojos de verdad: [[#La revisión de la ventana fija (23/10/2026, tarde)]]. **Sin lecturas de antes no se reintenta**: son horas del pasado, y si Mapon ya tiene las de después, las de antes no van a llegar.
- **La aguja al despertar** (revisión del 23/10/2026): si la lectura de después viene tras 5 minutos sin ninguna y en sus 10 minutos la aguja **sube 3 L o más**, todavía estaba subiendo (el 0870MMZ: de 16 a 39 en dos minutos al arrancar), y vale lo que marca pasados 5 minutos. Solo si sube: saltar siempre esos minutos cambiaba unos 30 de 108 repostajes, y algunos a peor (al despertar parado el aforador baila, y el de los Ioniq viene siempre tras un hueco). La ficha dice cuándo despertó.
- **Lo que gasta entre medias se suma** (`gastadoAndando`): entre las dos lecturas, los km de Mapon (`can.total_distance`) a 4,77 L/100 km. En esos 45 minutos un coche anda de mediana 23 km (1,1 L), y sin sumarlo la boya salía de mediana 2,3 L corta. Los km, y no el gastado de la centralita, que llega cada pocas horas. Con el coche aparcado no hay km: un hueco de horas sin lecturas no suma nada. **Sin km** (el coche no los da), no se suma, y la boya lo dice.
- **Otro repostaje del mismo coche entre las dos lecturas** (23/10/2026) sube el depósito con este: la boya se compara con la **suma** de lo pagado (`auditoria_detalle.boya.pagados` y `juntos`), y la ficha lo dice con el enlace al otro. Ver [[#Dos repostajes entre las dos lecturas]].
- **No se busca «la subida mayor»**: con la aguja bailando mientras anda, el máximo coge el valle de antes y el pico de después. Y **«después» tiene que ser después**: si Mapon aún no tiene lecturas de después de las T + 30 (o aún no son las T + 30), no es un «0 L» (un rojo de mentira): se espera y se vuelve a mirar.
- **El techo.** 31 Toyota no marcan nunca más de 40 L, 19 llegan a 45 y los Ioniq a 43-44: lo que entra por encima no se ve. El techo es **el valor más alto que se repite** en la serie (tres lecturas al menos), si llega a 38 L. No el máximo a secas: una sola lectura rota del CAN (255, 65535) lo fijaba ahí; lo imposible para un depósito (más de 80 L o menos de 0) ni se mira. Si a T + 30 el aforador está en su techo, se espera a que **vuelva a bajar de verdad** (mediana de 5 ≤ techo − 2) y se le suma lo que gastó desde la lectura de después hasta entonces: **los km a 4,77 L/100 km, como lo de entre medias** (desde la revisión del 23/10/2026; antes mandaba el gastado de la centralita, interpolado entre lecturas de horas, y en una misma cuenta se mezclaban las dos fuentes); el gastado de la centralita (`can.fuel_total`, solo 38 Corolla) solo sin km y con lecturas a menos de 10 minutos de los dos instantes. Lo repostado ≈ nivel al bajar + lo gastado desde la lectura de antes − nivel antes. Los km se piden **desde una hora antes de la lectura de antes**: con el coche aparcado no llegan, y si la serie empezara en ese instante no habría con qué interpolarlo (3784LFV, 23/10/2026).
- **Mientras no se puede corregir, lo que subió es un mínimo.** Si se queda corto frente a lo pagado, **no se compara** —puede ser solo el techo— y la celda dice «≥ 25 L · techo»: un rojo ahí acusaría al conductor de una limitación del aforador. Si ya llega a lo pagado, **como poco entró lo pagado: 0 %, verde**. Se escribe «≥ +3,5 L de más». Si el aforador no baja antes del cierre, se queda así. El mínimo no se guarda aparte: se deduce de las columnas (`combustible.boya.esMinimo`: topó, `boya_despues ≥ boya_techo − 1`, y no se corrigió).
- **Los Ford Mondeo dan el nivel en %**, en otra serie (`can_period` con `fuel_level`), con la misma ventana. Sin la capacidad del depósito en Mapon (solo la tiene el 3035LTX) no se pasa a litros: se enseña el salto en % y **sin color**.
- **Sin aforador** (el coche no da el nivel por el CAN): sin color, y se dice.
- **La parada, solo para el GPS.** Lo que subió el aforador a través de una parada (`subidaEnParada`, la regla de la boya de antes) se queda para decir si una parada larga es de verdad ([[#El GPS: dónde estaba el coche]]), no para la boya.

**Lo que falta (desde el 23/10/2026)** = max(0, litros pagados − litros de la boya) / litros pagados × 100, con un decimal (`boya.deficitPct`; se guarda en `boya_error_pct`). Hasta entonces era |boya − correo| / correo, por arriba y por abajo: ver [[#La boya solo cuenta lo que falta (23/10/2026)]]. En pantalla va con su decimal y los metros sin pasar a km hasta los 10 km: redondeados, el borde de un color no se leería («35 %» podía ser un 34,6 verde o un 35,3 amarillo; «1,6 km», 1.599 m amarillo o 1.600 rojo).

**El umbral se aplica a la cifra que se ve** (decidido el 23/10/2026): los metros se guardan enteros y el error con un decimal, y con eso se decide el color. 699,6 m son «700 m», amarillo; un 34,96 % es «35,0 %», amarillo. Así lo que dice la pantalla y su color no se contradicen nunca («700 m» en verde no se entendería). La diferencia no significa nada: el GPS se mueve varios metros y el aforador va en litros enteros. El comprobador lo deja escrito con esos dos casos.

### Los colores

`combustible.semaforo.js`, con los umbrales de Camilo: **GPS** verde por debajo de 700 m, amarillo por debajo de 1.600 m, rojo desde 1.600; **boya** verde por debajo del 35 %, amarillo por debajo del 65 %, rojo desde el 65 %. El verde de la boya es ancho a propósito: el aforador se equivoca coche a coche de un 33 % menos a un 13 % más sin calibrar. **La fila, por el peor de los dos** (rojo > amarillo > verde); sin dato en uno, manda el otro.

**Un mínimo solo dice verde o nada** (23/10/2026): con el aforador en su techo sin corregir, si lo que subió ya llega a lo pagado es verde (como poco entró lo pagado); si no llega, no se compara y va sin color. Antes era al revés —«un mínimo no da verde»—, porque con el error en valor absoluto un mínimo por encima de lo pagado era «como poco ese error».

**La boya del color es lo que FALTA**, no el error por arriba y por abajo (23/10/2026): subir de más es verde.

**Los colores no se guardan**: se calculan al leer. Si un día cambian los umbrales, cambia todo el histórico con ellos. Lo que se guarda (db/213, en el propio `repostaje`) son las medidas —la gasolinera y cómo casó, la posición y de dónde sale, los metros, la más cercana, el aforador antes y después, el salto, el techo, si se corrigió, los litros de la boya y el error— y, cuando falta algo, **el porqué** (`gps_motivo`, `boya_motivo`). Más `auditoria_detalle`: la parada, las horas de antes y después, la corrección y hasta 90 lecturas del aforador para el dibujo de la ficha.

### Cuándo

- **Después de cada lectura del buzón**: el mismo cron de 10 minutos, detrás y aparte (un Mapon caído no toca el correo, y un buzón que no entra no impide auditar lo guardado). Se apaga sola con `COMBUSTIBLE_AUDITORIA=off`; en modo pruebas no hay cron. **Las dos banderas son independientes** (revisión del 23/10/2026): con `COMBUSTIBLE_CORREO=off` el cron sigue auditando, y hace los repasos que no son del correo (`combustible.repasar`: volver a casar, los que esperan a BOLT —en una llamada, no uno a uno— y el bot). Antes, apagar el buzón dejaba los del Excel sin auditar y esperando a BOLT para siempre.
- **Sin db/215 todavía, la auditoría sigue** (revisión del 23/10/2026). Pedía `r.origen`, que es de la 215, y entre el despliegue y la migración se paraba entera (error 42703) diciendo en el log «Falta aplicar db/213», que ya estaba. Ahora `origen` se lee con `to_jsonb(r) ->> 'origen'`: sin la columna sale NULL, «del correo». Comprobado contra producción en solo lectura el 23/10 (sin la 215: con `r.origen`, 42703; con `to_jsonb`, los 21 con `origen` NULL). Y si un día falta algo, el log dice cuál de las dos.
- **A los 45 minutos del repostaje**, para que haya lecturas de después de las T + 30 (la boya mide el nivel a T − 15 y a T + 30).
- **Lo que queda a medias** (`incompleta`: Mapon no contestó, aún no hay lecturas de después, el coche sigue parado, el aforador sigue en su techo, la posición más cercana está lejos) se vuelve a mirar cada vez más espaciado: 30 min, 1, 2, 4, 8 y 12 h. **A las 48 horas del repostaje (con tres intentos al menos) o a los ocho intentos, `sin_datos`**, con lo que hubiera.
- **Un coche que no está en Mapon** (ni en Vehículos ni en el padrón de Mapon por la matrícula) queda **hecho** a la primera: no hay nada que esperar.
- **Un reintento no borra lo que ya se midió** (revisión del 23/10/2026). Cada intento empezaba de cero y guardaba todas las columnas: si Mapon tardaba en contestar las paradas, el n.º 20 —con el GPS a 12 m, esperando a que su aforador bajara del techo— perdía el GPS y la boya se medía sin parada. Ahora, si Mapon no contesta a una de las dos preguntas (o al buscar el coche, o a los km para corregir el techo, o a la capacidad del depósito), **esa se queda con lo de la vez anterior** y el intento queda a medias (la boya ya no necesita la parada). La ficha dice que en el último intento Mapon no contestó.
- **Nunca para nada.** Un repostaje que revienta (la base rechaza lo guardado, un fallo fuera de lo de Mapon) se cuenta, **se le apunta el intento** —queda a medias, con el error en el detalle y lo medido sin tocar— y sigue el siguiente. Sin apuntarlo seguía «pendiente», era el primero de cada pasada para siempre y veinte así tapaban a todos los demás. **Mapon caído o sin `MAPON_API_KEY` salta la pasada entera sin gastar intentos**; sin db/213 lo dice una vez en el log. Hasta 60 por pasada (eran veinte hasta db/215), agrupados por coche, y como mucho 4 minutos, y una pasada a la vez: ver [[#El ritmo de la auditoría]].
- **Las gasolineras se casan primero las nuevas.** Antes de auditar, cada pasada casa los que aún no tienen gasolinera y vuelve a probar los «ninguna» y «ambiguo» de 60 días, con tope de 500: primero los que nunca se casaron y del más nuevo al más viejo. Del más viejo al más nuevo, con 500 «ninguna» (los de Petroprix, sin lista, salen todos así) los recién llegados no entraban nunca.
- **A mano: «Auditar ahora»** en la ficha, con la llave de escribir. Solo los leídos.

## Petroprix, por Excel (db/215)

Camilo, 23/10/2026: *«Hay malas noticias con Petroprix y es que ellos no mandan correos por cada repostaje, entonces toca crear en el módulo un importador de excel para sacar los datos, siempre llegan con la misma estructura […] las direcciones siempre llegan exactamente como ves, con su dirección exacta y código postal […] no viene nombre de quién hizo el repostaje así que las de petroprix no nos pueden decir el nombre, pero sí vamos a ver quién fue el último en cogerlo en BOLT y en el bot de WhatsApp si es que alguien inició turno en el bot sin conectarse a BOLT»*.

### El Excel

Se baja de la web de Petroprix y se sube con **«Importar Excel»** (llave `/combustible/leer`). El primero, `repostajes (14).xlsx`: una hoja «Repostajes», 1.866 filas del 01/10/2026 00:08 al 22/10/2026 18:14, 83 matrículas, 30 gasolineras. **Todo va como texto**:

| Columna | Ejemplo | Dónde va |
|---|---|---|
| Fecha | «22-10-2026 18:14:01» (hora de Madrid, con segundos) | `repostaje_at` |
| Matricula | «7222LVG», a veces en minúsculas («2903lzh») | `matricula` (normalizada, como el resto del módulo) |
| Vehículo | «Turismo» o «-» | `vehiculo_tipo` |
| Combustible | «Gasolina» (3 «Diesel») | `carburante`, como el del correo |
| Litros | «13,93» | `litros` |
| Precio | «23,53»: el importe TOTAL, no el €/L | `importe` (el €/L, `precio_litro`, lo calcula la base) |
| Método de pago | «Pago Petroprix» (5 «Tarjeta», 6 «Efectivo») | `metodo_pago` |
| Gasolinera | el nombre, un salto de línea y la dirección: «Alcobendas 2» / «Calle Valgrande 11 28108» | `estacion` (con lo mínimo normalizado) |

- **Se reconoce por su cabecera exacta** (`lector.petroprixExcel.reconocer`), en cualquier hoja. Si no es esa —el Excel del taller, uno de recaudación, uno al que le sobra o le falta una columna—, lo dice («Este Excel no es el de repostajes de Petroprix: su cabecera tiene que ser…, y la que tiene es…») y **no importa nada**, ni deja importación.
- **Una fila rara no para las demás.** La que no se entiende —una fecha que no existe (31/02), unos litros o un precio que no son números, más de 200 L o 2.000 €, un €/L fuera de 0,30-10 (los límites del correo de Ballenoil), sin matrícula o sin gasolinera— se aparta con su porqué y las demás entran. Si la base rechaza un trozo, se prueba fila a fila y la que no entra se cuenta como error con lo que dijo la base.
- **Si alguien abre el fichero y lo guarda**, una celda puede volverse número o fecha de Excel: se lee igual (`textoCelda`; la fecha de Excel no tiene zona y exceljs la da en UTC, así que se toma su hora de pared).
- **Una fecha de después de importarlo no entra** (revisión del 23/10/2026): se aparta como error, «es de después de importar el Excel: ¿el día y el mes cambiados?», con 10 minutos de margen. Dos filas del 25/10 subidas el 23/10 entraban como nuevas, BOLT las dejaba pendientes, el bot se las daba a quien tenía el coche en ese momento, la lista no las enseñaba y la nota decía «hasta el 25/10». «Hasta el…» tampoco cuenta ya nada del futuro.
- **Lo que cabe en un Excel** (revisión del 23/10/2026): **4 MB** en la ruta (eran 15), **20.000 filas** con datos y **25 MB descomprimido**, mirado en el directorio del zip **antes** de abrirlo. ExcelJS abre el fichero entero en memoria y lo recorre sin soltar el hilo, en el mismo proceso del ERP, el bot y los crons: una hoja con formato hasta la fila 1.048.576 o un zip que descomprime a cientos de MB lo dejaban colgado. Solo se leen las filas con algo (`eachRow`). El de tres semanas: 1.866 filas, 85 KB, 632 KB descomprimido. Un fichero de más de 4 MB contesta con su mensaje («El fichero pasa de 4 MB…»), no con la página de error de Express.

### Sin duplicados: la clave de cada fila

Petroprix no da un identificador, y Camilo bajará exportaciones que se solapan (esta se llama «repostajes (14)»). Así que **cada fila se identifica por su contenido**: `excel_clave` es la huella (SHA-256) de la hora con segundos tal cual la escribe el Excel, la matrícula normalizada, los litros y el importe, con un índice único (`ux_rep_excel`). Importar dos veces lo mismo da **0 nuevas**; uno que se solapa con el anterior solo trae lo nuevo. Dos repostajes distintos del mismo coche en el mismo segundo con los mismos litros y euros no existen. **La gasolinera, el pago y «Vehículo» no entran en la clave a propósito**: si Petroprix arregla «CantueÃ±a», la fila sigue siendo la misma. Lo que la clave no cubre: si Petroprix corrige la matrícula de una fila ya importada, entraría otra.

**La misma fila con la hora corrida** (revisión del 23/10/2026). La clave es la hora tal cual la escribe el Excel: si una exportación posterior pinta la misma fila **una hora antes o después** (un Petroprix que pase sus horas con el desfase de hoy, después del cambio de hora del 25/10) o con **unos segundos** de diferencia, la clave es otra y entraría repetida, y `ux_rep_repostaje` no lo para (el instante no es el mismo). Antes de meter una fila, el importador busca una del Excel ya guardada del mismo coche, con los mismos litros y el mismo importe, a ±2 s o a una hora ±2 s (`repo.casiIgualesDelExcel`): si la hay, «ya estaba» y un aviso, «Ya estaba, con la hora corrida…», con las filas. Si sale, es que Petroprix exporta las horas de otra forma, y conviene saberlo: **comprobarlo con la primera exportación de después del 25/10 que se solape con la de hoy** («ya estaban» tiene que cuadrar). Lo que no se hace: corregir una fila guardada como «sin saber» (la hora repetida del cambio de hora) cuando un Excel posterior sí deja saber cuál es. Para eso el primer Excel tendría que haberse bajado entre las 02:00 y las 03:00 de esa noche: no pasa.

**Una fila del Excel es un repostaje sin correo.** db/212 es «una fila por correo», con el Message-ID o el UID del buzón como candado. Las del Excel entran con `origen = 'excel'`, sin buzón (`buzon` deja de ser obligatorio, salvo para `origen = 'correo'`: `ck_rep_origen`) y con `excel_clave` obligatoria; `recibido_at` es cuándo se importó. El tercer candado de db/212 (el mismo proveedor, coche, hora e importe, `ux_rep_repostaje`) sigue valiendo para las dos. El `INSERT` va con `ON CONFLICT DO NOTHING` sin diana, porque una fila puede chocar con los dos índices ([[Trampas conocidas]]), en una sentencia por cada 500 filas (`jsonb_to_recordset`), ordenadas por la clave.

Cada importación deja su fila en `repostaje_importacion`: el fichero, su huella (si se sube el mismo, se dice cuándo se importó), quién, cuándo, cuántas filas, nuevas, ya estaban, con error y con aviso, de qué fecha a qué fecha, y en `detalle` las filas con error (y por qué), los avisos por tipo con sus filas y lo de BOLT y el bot.

### El cambio de hora

El domingo 25/10/2026, de 02:00 a 02:59, cada hora pasa dos veces y el Excel no dice cuál. **Decidido así** (`lector.petroprixExcel`, `decidirHoraRepetida`): el fichero de Petroprix va ordenado de lo más nuevo a lo más viejo; si, dentro de esa hora, la hora vuelve a **subir**, ahí empieza la primera pasada: las filas de antes del salto son de la segunda (horario de invierno) y las de después, de la primera (verano). Si no hay salto —o el fichero no va ordenado— no se puede saber: se toma la segunda, como hace PostgreSQL con `AT TIME ZONE`, y la fila lleva el aviso *«pasa dos veces (cambio de hora) y el Excel no deja saber cuál: se toma la segunda… Si sale rojo, puede ser la primera, una hora antes»*. El instante se guarda ya decidido, así que BOLT, el bot y Mapon miran el mismo. **Cuando el orden no lo decide, lo decide la auditoría** (26/10/2026, `probarPasadas`): mira el GPS y cuánto subió el aforador en las dos horas, y una cuadra si queda a menos de 700 m y, si el coche da el nivel, el depósito sube 3 L o más (10 puntos en los Ford). Si cuadra una sola, se audita con esa, se corrige la hora guardada y se vuelve a mirar quién llevaba el coche (el bot siempre; BOLT si la fila llegó hace menos de tres días). La decisión se guarda en el detalle (`horaRepetida.como = 'auditoria'`, con lo que dio cada hora) y no se repite; la ficha lo cuenta. Si cuadran las dos o ninguna, se queda la segunda, y se dice. Los viajes de BOLT no deciden: 92 de 1.690 repostajes buenos caen dentro de un pedido terminado (aceptar el siguiente y parar a repostar de camino). La hora de marzo que no existe, la de PostgreSQL (una hora después), con su aviso. La clave de la fila usa la hora escrita, no el instante: importar el mismo Excel no depende de esta decisión.

### Las 30 gasolineras de Petroprix

En `gasolinera` (db/213) con `proveedor = 'petroprix'`, cargadas en db/215 desde el análisis del 23/10/2026 (`Scripts de análisis/petroprix-gasolineras`, con su README): **29 con las coordenadas de la web de Petroprix** (`web`: son del operador, su dirección coincide letra a letra con la del Excel y OpenStreetMap las confirma a 1-35 m; las que Mapon puede medir quedan a 2-56 m de donde paran nuestros coches, mediana 9 m) y **Parla 2 de la foto aérea** (`validada`: la web pone el pin 177 m al este y el Ministerio, 380 m al oeste; cuatro coches nuestros paran a 5 m del punto de la foto). El Ministerio falla en Valdemoro (460 m) y Parla 2: no se usa. Las 28 de la Comunidad de Madrid llevan sede `madrid`; **Guadalajara y Benalmádena, sin sede** (`cat_sede` solo tiene Madrid y Barcelona): en «Corregir la gasolinera» salen en «Sin sede» (la pestaña decía «Sin provincia», y sí la tienen: lo que no tienen es sede). El comentario de `validada` se amplía: puestas a mano (por quien conoce la gasolinera, o sobre la foto aérea) y confirmadas por donde paran los coches. Las observaciones de cada una dicen de dónde sale el punto y a cuántos metros lo confirman Mapon, OpenStreetMap y el Ministerio.

**Se casan por el TEXTO EXACTO de la celda**, no por palabras: «Alcobendas» y «Alcobendas 2», «Parla» y «Parla 2», «Leganés» y «Leganes 2 », «Móstoles» y «Móstoles 2» se confundirían (el «2» no es un romano, y con la dirección dentro sobran palabras que señalan a otras). Cada texto es un alias de su gasolinera: `gasolinera_alias` con `tipo = 'texto'` (los puestos a mano en la ficha pasan a `tipo = 'palabras'`, y el índice único es por tipo). La clave es el texto con **lo mínimo normalizado** (`combustible.gasolinera.textoExacto`): los saltos de línea, los espacios del principio y del final de cada línea, los repetidos y la forma de las tildes (NFC). **La mala codificación se queda** («CantueÃ±a» llega siempre igual), y la barra invertida de «C\ Plasencia» también. Los 1.866 repostajes del Excel casan por el texto.

Un texto que no esté (`G.elegir`, por este orden): lo puesto a mano; el texto exacto; **su dirección** (la segunda línea), si es la de una sola gasolinera —por si un día cambian el nombre—; y, si no, **por palabras, pero solo el nombre (la primera línea) y solo si es el MISMO**: «Getafe 2» (una nueva) casaría «parecido» con «Getafe», así que «parecido» es dudosa —ninguna, con la candidata— y se pone a mano.

### Los avisos de cada fila

Se guardan con el repostaje (en `avisos`: el icono junto a la fecha y la ficha) los que no cambian: **diésel en un coche de gasolina** (los de la flota son híbridos de gasolina: Corolla, Ioniq, Mondeo; un modelo que no lo dice, como el Mercedes E220, no se avisa), **pagado sin la app de Petroprix** («Tarjeta» o «Efectivo»), **«Vehículo» «-»** y la hora que pasa dos veces. Los que pueden cambiar —**la matrícula que no está en Vehículos** (o está dada de baja) y **la gasolinera que no casa**— no se guardan: los pinta la pantalla en ámbar mientras sigan así, y el resumen de la importación los cuenta.

### Quién llevaba el coche: BOLT y el bot

Petroprix no dice quién repostó. Lo dicen dos:

- **BOLT**, como para Ballenoil: quién llevaba el coche conectado a esa hora o, si nadie, el último que lo llevó (hasta 12 h) y hace cuánto. Madrid con `fv_tramo` (con su desempate) y Barcelona con `sede_bolt_state_log`. Ahora en lote (`repo.boltMadridDe` y `boltOtraSedeDe`): un Excel trae miles, una consulta por cada 500. «Los tres días esperando a BOLT» se cuentan desde que el repostaje **llegó** al ERP (`creado_at`), no desde que se hizo: una fila de hace tres semanas se cerraba «sin datos» sin mirarla.
- **El bot de WhatsApp** (`fichaje_turno`, db/125: el libro de turnos que se abren escribiendo la matrícula, [[Fichaje]] Parte 2): el último turno o viaje de ese coche que empezó antes del repostaje. Si no se había cerrado a esa hora, esa persona tenía el coche en el bot (**en turno**); si se cerró antes, **el último**, hasta 12 h, como BOLT; si no, **nadie**. Vale aunque esa persona no se conectara a BOLT: para eso existe el libro. Se guarda en `bot_*` (quién, su ficha, el turno, desde, hasta, hace cuánto). El libro se escribe al momento: no hay «pendiente».

**¿Dicen la misma persona?** (`combustible.casar.boltYBot`, al leer): por la ficha si las dos la tienen, y si no por el nombre. **La misma**, **distintas** (el bot la tenía en turno a esa hora), **el bot, ya cerrado** (abajo), **solo el bot** (abrió turno y en BOLT no había nadie: lo que pidió Camilo ver; también si su turno ya se había cerrado, porque es la única pista), **solo BOLT** (nadie abrió turno en el bot) o **ninguno**. Un turno del bot que se «auto-cerró» (nadie lo cerró y lo cerró el sistema a las 14 h) no tiene un final de verdad: se dice «(sin cerrar)». Vale igual para los de Ballenoil, al lado de la tarjeta. Los de antes de db/215 se miran solos en la pasada del buzón (`repo.paraMirarBot`).

**«El último» del bot no contradice a BOLT** (revisión del 23/10/2026). De los 236 «distintos» del primer Excel, 143 tenían en el bot un turno **ya cerrado** a esa hora (de media, 7 a 10 h antes) y en 85 BOLT tenía a alguien conectado. El 5736LGK, el 17/10 a las 06:45 en Parla 2: en BOLT, Isaac Ernesto Checa, conectado; la lista decía, en ámbar, «Bot: Ruben Armendariz Utrilla», de un turno cerrado a las 19:04 del día anterior. Eso no dice que fueran dos personas a la vez: dice que el que lo cogió no abrió su turno. Así que solo se comparan cuando el bot lo tenía **en turno**; con uno ya cerrado es **«el bot, ya cerrado»**: se dice «Bot (cerró hace 11 h): X», en gris, en su propio filtro, y no cuenta en «distintos». Con eso, los «distintos» del Excel pasan de 236 a 93.

**Barcelona no abre turno en el bot** (en el último mes, 25 turnos en 6 coches, frente a 1.159 en Madrid). Ahí «sin turno en el bot» es lo normal, no un aviso: si el bot no tiene a nadie, no se dice nada ni cuenta en el filtro; si tiene a alguien (esos 6 coches), se compara como en Madrid (`casar.abreTurnoEnElBot`).

### La hora del Excel y la parada

**La hora del Excel es la del FINAL del repostaje**, con segundos. En 247 paradas medidas cae una mediana de 152 s después de parar y 20 s antes de arrancar, y en 64 cae ya con el coche andando: hasta 192 s después de arrancar; el 9528MMX, a 127 s y 241 m de la gasolinera. Así que, para una fila del Excel (`paradaDe`, con `delExcel`):

- **Cubre** la parada que contiene ese segundo, **sin el minuto de margen hacia delante** del correo: la que empieza después es la siguiente (el 1073MJY cogía una que empezaba 46 s después, a 306 m).
- **La parada que acabó como mucho 5 minutos antes es la del repostaje**, esté donde esté ya el coche: se mide desde ella, y la ficha dice *«La hora del Excel cae N s después de que arrancara: Petroprix apunta el repostaje al cerrarlo…»*. Medido en la muestra: el 9528MMX sale a 57 m de Colmenar Viejo (antes, 241 m andando); el 1073MJY, a 43 m de San Fernando.

### Dos repostajes entre las dos lecturas

El 8203LTR pagó dos veces en el mismo minuto tres días de octubre (una con la app y otra con tarjeta o en efectivo); el 0626MMZ y el 3110KSM, una vez: cinco pares en el Excel. La boya ve UN salto; comparado con cada uno por separado cabían los dos, y salían verdes. Así que, **si hay otro repostaje leído del mismo coche entre las dos lecturas de la boya** (desde la ventana fija del 23/10/2026; hasta entonces, en la misma parada o a 15 minutos), la boya se compara con **la suma** (`repo.vecinosDe`; `auditoria_detalle.boya.pagados` y `juntos`), y la ficha y la ayuda lo dicen con el enlace al otro. El 18/10 del 8203LTR: 23,93 + 22,87 L = 46,8 L pagados y el depósito subió 27,2 L con lo gastado entre medias: **faltan 19,6 L (41,9 %), amarillo**; cada uno por separado, verde. Cada repostaje mira sus dos lecturas: si la de después de uno cae tras el otro, ese suma; si no, no.

## La boya solo cuenta lo que falta (23/10/2026)

Camilo: *«En la auditoría, si subió tanto % por encima no importa, la auditoría va por debajo»*. Hasta entonces la boya era |subió − pagado| / pagado; desde ahora **solo cuenta lo que falta**:

    déficit % = max(0, litros pagados − litros de la boya) / litros pagados × 100

con los mismos umbrales (verde < 35 %, amarillo < 65 %, rojo ≥ 65 %). Si el depósito subió lo mismo o más que lo pagado, es **verde (0 %)**, suba lo que suba. Con el aforador en su techo, lo que subió es un mínimo: si ya llega a lo pagado, verde (como poco entró lo pagado); si se queda corto, no se puede saber y va sin color, como antes. Si el depósito bajó, el déficit pasa del 100 %: es la fórmula tal cual, y es rojo de todos modos.

- **Para todo**: Ballenoil y Petroprix. `boya_error_pct` era el error en valor absoluto; **db/215 lo rehace como el déficit** desde lo medido (`boya_litros` y `litros`, que no se tocan), y la frase de los mínimos que ya pasaban de lo pagado («no verde») pasa a la de ahora. La auditoría lo guarda ya así (`boya.deficitPct`).
- **En la pantalla y la ficha**: «faltan X L (Y %)» o «subió X L más de lo pagado» (sin penalizar). En la celda, el % con su color y debajo «faltan 3,1 L» o «+3,5 L de más».
- **Con los 20 primeros**: los dos amarillos del 7909LRJ (n.º 6, 12 L de 8,870, y n.º 13, 13 L de 9,170: su aforador marca 3-4 L de más) **pasan a verde**; el n.º 20 (al menos 29 L de 25,539, en el techo) pasa a verde; y **el rojo del 8997LDK** (n.º 16: el depósito bajó 1 L) **sigue rojo**, con un 104 %. Comprobado en el entorno de pruebas tras aplicar db/215.

## La boya con la ventana fija (23/10/2026, db/216)

Camilo, con la ficha del 1212MJY delante: *«Aquí hay un error de auditoría ya que dice que le falta el 100% de gasolina, pero porque mapon dio los datos después de repostar, audítalo con el nivel de combustible 15 minutos antes del excel y luego media hora después del excel»*.

**El caso.** El 1212MJY repostó 30,69 L en Petroprix Móstoles 2 el 22/10 a las 17:46:16 (hora del Excel). El aforador marcaba 10 L hasta las 17:43:54; el coche repostó apagado y a las 17:46:09 ya marcaba 25 y subiendo, 39 a las 17:47. Mapon no vio la parada en el surtidor: la única que dio fue de 23 segundos, a las 17:46:07, con el coche ya encendido. La regla de entonces medía «antes de parar» y «al arrancar» esa parada: 38 → 39 L, +1 L, y con el techo corregido 1,5 L: **faltaba un 95,1 %, rojo**, de un repostaje de 29 L.

**La regla de ahora, para todos** (Ballenoil y Petroprix: la hora del correo es la misma idea): el nivel del aforador **15 minutos antes** de la hora del repostaje y el de **30 minutos después**, más lo que gastó andando entre las dos lecturas; el techo y el mínimo, como antes, con el después a T + 30. Ya no se busca la parada para la boya (el GPS sigue con su parada y su posición). Cómo se lee cada cosa, en [[#La boya: cuánto subió el depósito]]. El 1212MJY: **11 L a las 17:31 y 39 a las 18:16**, +0,8 L gastados entre medias (17 km), en el techo (40 L) y corregido al bajar a las 19:00: **28,9 L de 30,69, faltan un 5,8 %, verde**.

### Decidido con datos

Con la muestra de la revisión de la tarde (los 20 de Ballenoil y 73 de Petroprix de gasolineras y coches distintos, con los casos conocidos) y el 1212MJY: sus series del aforador y de km se bajaron de Mapon una vez (145 preguntas, solo lectura) y las variantes se compararon sin volver a preguntar (`Scripts de análisis/combustible-boya-ventana`, con su README). La vara de medir: lo que la boya dice que entró frente a lo pagado, en los 70 con aforador en litros.

| Variante | Boya − pagado (mediana) | p25 | Amarillos | Rojos |
|---|---|---|---|---|
| Ventana fija, sin sumar lo gastado | −2,3 L | −4,3 L | 10 | 5 |
| … sumando los km a 4,77 L/100 km entre las dos lecturas | **−0,3 L** | **−2,0 L** | **3** | **3** |
| … sumando el gastado de la centralita (Corolla) | −0,4 L | −2,2 L | 5 | 3 |

- **Lo gastado entre medias se suma, con los km.** Entre T − 15 y T + 30 el coche anda de mediana 23 km (de 0,4 a 58): 1,1 L, que en un repostaje de 7 L es un 15 %. Sin sumarlo la boya salía corta en casi todos y daba amarillos de mentira (el 1068MJY, 6,33 L, al 56 %). El gastado de la centralita llega cada pocas horas, y repartido en 45 minutos se reparte también por el rato aparcado (un 0454MMZ que anduvo 4 km salía con 0,8 L).
- **Entre las dos lecturas, no entre los dos instantes.** Con el coche aparcado o con el aforador de los Ioniq, la lectura que vale puede ser de horas antes o después; se cuenta lo gastado desde la lectura de antes hasta la de después, porque es entre ellas donde se midió el nivel. Aparcado no hay km, así que el hueco no suma. El 8930KVC lo enseña: 35 L a las 13:49 y otra vez 35 a las 14:49, habiendo andado 36 km —el aforador no siempre baja al gastar—, y la lectura de después, a las 18:27, en el techo: con lo gastado desde las 13:49, 10,3 L de 10,41.
- **El nivel a esa hora.** Las del lado bueno (antes de T − 15, después de T + 30), las de sus 10 minutos (hasta 5) y la mediana; si son 1 o 2, la más cercana. Juntando solo las de 3 minutos salía lo mismo ±1 L en una veintena y cambiaba un solo color (un mínimo del 3110KSM); con 10, los Toyota juntan 5 lecturas y el baile de ±1 L no cuenta. Con 1 o 2 manda la más cercana porque el aforador de los Ioniq solo lee cuando cambia: la mediana de sus 5 últimas, sin mirar cuándo son, mezcla niveles de horas distintas, y mientras sube la aguja tras repostar (el 9775LRH: 39, 40, 41, 43) se queda en 40.
- **En toda la serie, sin tope de horas** (revisión del 23/10/2026). Primero se decidió 12 horas de cada lado y no 6 (con 6 se quedaban sin medir el 9775LRH, el 6621LTK y el 8203LTR del 15/10, aparcado 8 h nada más repostar); la revisión encontró rojos y amarillos de verdad que ni con 12 se medían (el 0524MMZ, aparcado casi 20 h nada más repostar), y se busca en toda la serie que ya se pide (72 h antes y 48 h después). Aparcado, el nivel no cambia; para repostar otra vez hay que andar hasta el surtidor; y lo andado entre medias lo suman los km.

### Volver a medir lo medido: db/216

Lo auditado antes tenía el antes y el después de la regla vieja, y la auditoría no vuelve sola a lo acabado. **db/216** devuelve a la cola **solo la boya**, y solo donde la hubo (`boya_tipo` litros o porcentaje) y **la auditó el código de antes**: la versión del detalle es menor que 3 (`auditoria_detalle.version`, que el código de ahora escribe siempre, mida la boya o no). Hasta la revisión del 23/10/2026 miraba la marca de la boya (`boya.regla = 'ventana'`), que solo está cuando la ventana llega a medir: lo que el código nuevo deja a medias en el rato entre desplegar y aplicarla (un Ioniq esperando a bajar del techo, uno de hace menos de T + 30) habría recibido una `boyaAntes` falsa, y sus «sin datos» se habrían auditado enteros otra vez, GPS incluido. Y un reintento del código nuevo no devuelve una boya de la regla de antes como «lo de la vez anterior» (`restaurarBoya`): con la versión 3, la boya es de la regla nueva o no hay. El SQL, comprobado con EXPLAIN (sin ejecutarlo) en local y en producción. Lo que hace:

- **Los «hecha» vuelven a «pendiente» con `soloBoya`** en el detalle: la auditoría deja el GPS como estaba (la posición, la parada, la distancia rehecha con la posición guardada) y **solo le pide a Mapon el aforador y los km**. Sin paradas ni posiciones. Al acabar bien, la marca se va; si queda a medias, sigue (el reintento tampoco pregunta el GPS). Los «sin datos» vuelven a la cola enteros (su GPS puede no estar completo); los «incompleta» ya estaban en ella y su próximo intento mide con la regla nueva.
- **La boya vieja se quita de las columnas y se guarda en `auditoria_detalle.boyaAntes`**, para que no se pierda. Quitarla: hasta que se vuelva a medir, la fila enseña «por auditar» en la boya, no un color de la regla de antes (el 1212MJY seguiría rojo); y un reintento en que Mapon no contesta no devuelve la boya vieja como si fuera de ahora. Los intentos no se ponen a cero: un repostaje de hace días ya tiene en Mapon todo lo que va a tener.
- **En producción, con el cron por el atraso del Excel.** Hasta que se despliegue, el cron sigue auditando con la regla vieja (unos 360 por hora: el 23/10 a las 17:18 eran 837 auditados, 726 con boya —los que tocaría a esa hora—, y quedaban 1.052, que se acaban hacia las 20:15). Lo que vuelve a la cola entra en el mismo orden que lo demás: los de las últimas 48 horas primero, luego el atraso por coche. A 60 cada 10 minutos, 1.900 son unas 5 horas, preguntando poco (de cada coche y 4 días, una lectura del aforador y una de km). Mientras tanto, las cifras de «en rojo» y «en amarillo» bajan y se rellenan solas. Aplicarla dos veces no hace nada (en local, ya aplicada, su condición no coge ni una fila). Se aplica desde `/migraciones`, después de desplegar, sin parar nada.

### Medido el 23/10/2026: la muestra, antes y ahora

En el [[Entorno de pruebas local]], con db/216 aplicada por el corredor: 73 vueltos a la cola con «solo la boya» y 5 a medias, auditados con Mapon de verdad (solo lectura) en **36 s y 131 preguntas** (57 de la memoria, 58 grupos; la primera vez, 73 en 50 s y 175). **El GPS, idéntico en los 94.** De los 78 con boya: **antes 62 verdes, 5 amarillos, 5 rojos y 6 sin color; ahora 67, 3, 3 y 5**. Las filas (el peor de los dos): de 68 verdes, 5 amarillos y 5 rojos a 72, 3 y 3. Uno quedó a medias por un error de Mapon (respondió con una página en vez de datos) y salió bien en el reintento.

| Coche | Hora | Pagado | Antes (regla vieja) | Ahora (ventana fija) | Qué cambia |
|---|---|---|---|---|---|
| 1212MJY | 22/10 17:46 | 30,69 | 38 → 39 L, 1,5 L: 95,1 % **rojo** | 11 → 39, +0,8 andando, techo corregido: 28,9 L, 5,8 % verde | el de la captura: la parada empezaba con el depósito lleno |
| 9775LRH | 10/10 06:49 | 10,54 | 40 → 39: −1 L, 109,5 % **rojo** | 39 → 43, +7,9 andando (165 km), techo corregido: 10,3 L, 2,3 % verde | la aguja lenta del Ioniq, resuelta |
| 8930KVC | 21/10 14:58 | 10,41 | 35 → 42, 5,5 L: 47,2 % amarillo | 35 → 43, +4,8 andando, techo corregido: 10,3 L, 1,1 % verde | lo gastado entre lecturas de horas |
| 0730MMZ | 18/10 01:36 | 26,23 | 21 → 38, 17 L: 35,2 % amarillo | 21 → 37, +1,2 andando: 17,2 L, 34,4 % verde | estaba en el borde; con lo gastado, verde |
| 6621LTK | 07/10 15:16 | 13,65 | sin lecturas de después (a medias) | 36 → 43, +6,2 andando, techo corregido: 10,7 L, 21,6 % verde | su aforador no leyó en 7 h: ahora se mide |
| 8997LDK | 23/10 00:05 | 24,86 | 40 → 39: 104 % **rojo** | 40 → 39, +0,9: −0,1 L, 100,4 % **rojo** | sigue rojo: el depósito no subió |
| 8997LDK | 05/10 00:03 | 27,48 | 42 → 41: 103,6 % **rojo** | 42 → 40, +0,7: −1,3 L, 104,7 % **rojo** | sigue rojo |
| 8512LDS | 02/10 14:19 | 11,70 | 14 → 13: 108,5 % **rojo** | 14 → 14, +0,1: 99,1 % **rojo** | sigue rojo (el coche, en L'Hospitalet) |
| 8203LTR (par) | 18/10 17:03 | 23,93 + 22,87 | 17 → 44, 27 L: 42,3 % amarillo | 17 → 43, +1,2: 27,2 L, 41,9 % amarillo | sigue amarillo, contra la suma |
| 1206MJY | 19/10 22:49 | 30,58 | 16 → 31, 15 L: 50,9 % amarillo | 17 → 30, +0,5: 13,5 L, 55,9 % amarillo | sigue amarillo |
| 1068MJY | 18/10 22:31 | 6,33 | 36 → 39, techo: 5,3 L, 16,3 % | 37 → 39, +1,5, techo: 4,7 L, 25,8 % | sigue verde |
| 7909LRJ | 22/10 03:19 | 8,87 | 30 → 42: 12 L, 0 % | 31 → 43, +0,7: 12,7 L, 0 % | sigue verde (marca de más) |
| 9521MMX | 12/10 09:58 | 16,18 | 25 → 39, techo: 13,4 L, 17,2 % | 24 → 38, +1,7: 15,7 L, 3 % | sigue verde (el GPS, sin color) |
| 0454MMZ | 04/10 16:20 | 17,92 | 26 → 40, techo: 16,6 L, 7,4 % | 26 → 39, +1,1, techo: 17,4 L, 2,9 % | sigue verde (el GPS, sin color) |

Los dos Ford (5912LBZ y 5886LBZ) siguen en % y sin color (sin capacidad en Mapon). El 3110KSM se quedaba sin medir en sus tres repostajes con el tope de 12 horas; desde la revisión se mide (abajo). La tabla de los 78, en `Scripts de análisis/combustible-boya-ventana/tabla.md` (con la regla de antes y la de la revisión).

**La pantalla**, medida en el DOM (el panel estaba oculto) a 1529×729, 1280×593 y 375×812, en claro y en oscuro, con unas 25 fichas a cada tamaño: la página no se desplaza de lado y la lista, a las dos de escritorio, tampoco de arriba abajo; en el dibujo ningún rótulo se pisa ni se sale. Los rótulos del dibujo, a 5,5:1 en claro y 5,8:1 en oscuro. En el móvil las dos marcas dicen solo su hora (el pie dice qué son): con «−15 min · 17:31» no cabía «después». (El dibujo de horas de un móvil, en el que la hora del repostaje no cabía, se arregló en la revisión: abajo.)

### La revisión de la ventana fija (23/10/2026, tarde)

Una verificación aparte rehízo la regla con lo que da Mapon en crudo (solo lectura) en 45 repostajes —36 de producción, fuera de la muestra, con los rojos y amarillos de la regla vieja, y 9 de la base local— y encontró esto. Lo que se hizo:

- **El tope de 12 horas perdía rojos de verdad.** El 0524MMZ del 05/10 a las 01:39 (19,81 L) sube de 32 a 38-39 L entre las 01:39 y las 01:50 y no vuelve a leer hasta las 21:25: con la regla vieja, rojo al 68,7 %; con el tope, «Todavía no hay lecturas… el coche no ha vuelto a arrancar», que era falso, y db/216 le habría borrado el rojo para cerrarlo «sin datos» a los dos intentos. El 1210MJY del 01/10 a las 05:28 estuvo aparcado 13 h antes de repostar: de amarillo a «sin medir», reintentando unos datos del pasado que no iban a llegar. **Ahora se busca en toda la serie**, y sin lecturas de antes no se reintenta.
- **db/216, por la versión del detalle** y no por la marca de la boya ([[#Volver a medir lo medido: db/216]]). En local, los tres del 3110KSM a medias con el código nuevo cumplían la condición de antes.
- **El techo, por km** como lo de entre medias ([[#La boya: cuánto subió el depósito]]). En 8 de los 45, la verificación y el ERP diferían solo en esto, con el mismo color: el 1090MJY del 02/10, de 21:46 a 23:23 con 67 km, daba 1,2 L con la centralita y 3,2 con los km (un 30 % frente a un 18,4 %, verde los dos); el 1212MJY, 28,6 frente a 28,9 L.
- **La aguja al despertar**: solo si sube 3 L o más ([[#La boya: cuánto subió el depósito]]). Se probó primero a saltar siempre los 5 primeros minutos tras un hueco: en la simulación cambiaban unos 30 de 108 y algunos a peor (el 3814KYG del 22/10, de 43 a 38 L: al despertar parado su aforador marca 44, 43, 42, nueve minutos nada, 38, 38, 39 y 43; el 9775LRH, de 43 a 42). Con la regla de ahora no cambia ninguno de los 108 y la rampa del 0870MMZ (16 → 39 en dos minutos al arrancar después de T + 30) da 39 y no 19.
- **El dibujo, de T − 60 a T + 90.** Con todo el tramo, el del 9775LRH abarcaba de 06:24 a 13:38, las dos marcas quedaban juntas y la de +30 se quedaba sin rótulo. Ahora el dibujo es siempre esa ventana, la lectura que valió y cae fuera se dice al pie con su hora, su día y a cuánto («la de después (43 L) es de las 13:36 (6 h 17 min después)»), una marca que no cabe se nombra al pie, y el eje dice la lectura más baja y la más alta, no las del margen (el del 1212MJY decía «41» y se leía «sube a 41»). **Desde el 23/10/2026 por la tarde el eje es fijo**: de 0 a 90 L, y de 0 a 100 % en los Ford, con una línea suave en 0, 30, 60 y 90 (0, 50 y 100). Camilo: *«que la gráfica con la que representas la gasolina vaya de 0 a 90 L, está hermosa la gráfica»*. Así todas las fichas se leen con la misma vara y se ve cuánto se llenó el depósito; una lectura disparatada por encima estira el tope en vez de salirse.
- **Cuando la cifra la deciden los km, se dice**: si más de la mitad de los litros de la boya (y un litro como poco) salen de los km a 4,77 L/100 km y no del aforador, la ficha y la ayuda de la celda lo dicen («Más de la mitad de estos litros (10,3 de 10,3) no los marcó el aforador: salen de los 214 km que anduvo… Mirar el dibujo»). En la muestra: el 9775LRH, el 6621LTK, el 8930KVC, el 2903LZH y el 1068MJY, todos verdes.

**Descartado, con su porqué:**

- **Una cifra de L/100 km por modelo (los Ioniq aparte).** Mapon no da el gastado de la centralita de los Ioniq: no hay con qué medirla, y poner una de catálogo sería inventarla. Los 4,77 son de los Corolla; un Ioniq gasta algo menos, así que con ellos la boya estima de más, el lado que no acusa. Queda el aviso de arriba para mirarlo.
- **Tratar como un mínimo lo corregido cuando lo que había más lo pagado pasa del techo** (el 9533MMX del 01/10, 7,59 L con 36 en el depósito: el aforador topa, baja a 38 a las 05:02 cuando por lo gastado tendría que ir por 41, y la corrección da 4,5 L, un 40,7 %, amarillo). Así se quitaría el color justo a los que pagan más de lo que cabe en el depósito, que es lo que hay que ver; y sin la capacidad de cada depósito en Mapon no se puede separar «lleno a ras» de «más de lo que cabe». La ficha lo dice en amarillo o rojo: «lo que había más lo pagado pasa del techo: el depósito quedó lleno a ras o se pagó más de lo que cabía; cerca del techo el aforador no es fiel y la corrección puede quedarse corta».

**Medido otra vez, en el [[Entorno de pruebas local]]** con Mapon de verdad (solo lectura), la boya de los 94 de la muestra como lo que db/216 devuelve a la cola: **94 hechos en 41 s y 148 preguntas** (58 de la memoria, 67 grupos). **El GPS, igual en los 94.** De los 78 con boya: con la regla vieja 62 verdes, 5 amarillos, 5 rojos y 6 sin color; con la ventana del primer día 67, 3, 3 y 5; **con la revisión, 70, 3, 3 y 2** (los dos Ford). Las filas, 72, 3 y 3, como antes. Lo que cambia frente al primer día: **los tres del 3110KSM ya se miden** —el 06/10 a las 02:21, 32 → 41 L con la lectura de después 14 h 35 min más tarde (aparcado en su techo), 11,3 L de 12,44, un 9,2 %; y el par del 10/10 a las 09:39 y 09:41, 5 → 42 L con la de antes del 09/10 a las 16:55, 37,6 L de los 38,41 de los dos, un 2,1 %—, todos verdes; y el 1205MJY del 18/10, de 12,1 a 14,7 % (el techo, por km). Los rojos de verdad siguen rojos.

**Los casos de la verificación** (de producción), simulados con sus series en crudo y el código del módulo, sin preguntar a Mapon ni escribir en la base (`Scripts de análisis/combustible-boya-ventana`, `simular.js`):

| Coche | Hora | Pagado | Regla vieja (producción) | Ahora | Qué pasaba |
|---|---|---|---|---|---|
| 0524MMZ | 05/10 01:39 | 19,81 | 32 → 38: 68,7 % **rojo** | 33 → 38, +0,7, techo: 5,7 L, 71,2 % **rojo** | con el tope de 12 h, sin medir y se perdía |
| 1210MJY | 01/10 05:28 | 29,96 | 25 → 39: 42,6 % amarillo | 25 → 39, +0,9, techo: 17,4 L, 41,9 % amarillo | con el tope, sin medir y reintentando |
| 3110KSM | 22/10 01:42 | 30,32 | sin medir | 19 → 41, +3,2, techo: 27,3 L, 10 % verde | el Ioniq no volvió a leer en 17 h |
| 0870MMZ | 02/10 03:52 | 27,33 | 38 → 40: 90,5 % **rojo** | 15 → 39, +0,5, techo: 26 L, 4,9 % verde | la parada empezaba ya repostado, como el 1212MJY |
| 8026LTT | 22/10 04:12 | 17,26 | 31 → 37: 65,2 % **rojo** | 32 → 43, +7,3, techo: 16,4 L, 5 % verde | con el aviso de los km |
| 0524MMZ | 03/10 03:30 | 17,58 | 32 → 38: 71 % **rojo** | 33 → 37, +0,5: 4,5 L, 74,4 % **rojo** | 33 L y 17,58 pagados no caben |
| 8997LDK | 02/10 00:06 | 29,26 | 41 → 38: 110,3 % **rojo** | 40 → 38, +2: 0 L, 100 % **rojo** | Torrejón, el GPS a 12 km |
| 9533MMX | 01/10 01:20 | 7,59 | 35 → 39: 36,8 % amarillo | 36 → 39, +0,7, techo: 4,5 L, 40,7 % amarillo | lleno a ras (arriba) |
| 1090MJY | 02/10 16:51 | 17,15 | 28 → 39: 23 % verde | 28 → 39, +0,8, techo: 14 L, 18,4 % verde | el techo por km (con la centralita, 30 %) |

## Las malas lecturas de Mapon (26/10/2026, db/218)

Camilo, con un Excel de coordenadas de las gasolineras de Petroprix: *«En estos momentos hay muchos rojos por culpa de la zona, con esto creo que se pueden ocultar muchos falsos positivos»*. Y con la ficha del 0626MMZ (26/10, 05:55, rojo a 19 km): *«Te muestro el ejemplo del por qué digo que es mala lectura»*.

**Las coordenadas del Excel no se cargan.** Salen de geocodificar la dirección y quedan más lejos de las paradas reales de Mapon que las de db/215 (la web de Petroprix, a 2-56 m de las paradas): cargarlas habría pasado **37 verdes a rojo y 550 a amarillo**, y no arreglaba ningún rojo. Las 19 gasolineras del Excel que no están en la lista (Barcelona, Toledo, Ávila) se pueden añadir aparte, con su coordenada comprobada.

**La mala lectura era de la parada, no de la gasolinera.** Se miraron los 31 GPS rojos y amarillos de Petroprix uno a uno, con Mapon en crudo (`route/list`, `history_point`, `unit/list`, el aforador) y BOLT: **24 eran el equipo de Mapon o la hora**, y 7 son de verdad (6 del 8997LDK y el 8512LDS en Benalmádena). Tres reglas, y ninguna tapa uno de verdad:

- **La parada abierta, mirada hasta la hora.** El 0626MMZ salía «parado desde las 00:00» en el Eje de O'Donnell con la parada sin cerrar: Mapon lo tenía en Fuenlabrada, a 19 km, y BOLT, con 14 viajes esa noche. Una parada abierta no se miraba por dentro (`andaDentro` necesitaba su final). Ahora, si queda lejos de la gasolinera, se mira hasta la hora del repostaje, y dentro el aforador fue de 30 a 35 L: andaba. **Sin color**, con el porqué («…sin cerrar la parada (5,9 h hasta la hora del repostaje)…»), y se vuelve a mirar mientras siga abierta y no pasen 48 h. El 0454MMZ, igual (de 17 a 22 L). Un coche aparcado de verdad, con el motor apagado, no tiene lecturas dentro: sigue valiendo.
- **La parada desmentida.** Los equipos del **1208MJY y el 1090MJY** dejan la parada clavada en un sitio mientras el coche anda: «rutas» de 7 segundos que saltan kilómetros, o puntos del coche andando, a 25 m del surtidor, dentro de una «parada» de casi una hora. Si la parada que cubre la hora no sale verde y la ruta que la cierra arranca a más de 300 m de ella (`siguiente`, que ahora guarda `mapon.paradasUnidad`), o Mapon tiene dentro un punto del coche a más de 300 m, manda el punto del coche a esa hora si es de 5 minutos o menos y queda más cerca de la gasolinera. **Nunca acusa más que la parada sola.** Un aparcado de verdad arranca donde paró y da sus puntos en el mismo sitio (el 8997LDK en Campo Real: la ruta a 6 m, un punto a 5 m). Cuesta una pregunta más a Mapon (`history_point`) por cada parada que no sale verde: unas 30 de 1.866.
- **La hora repetida, probada en las dos.** 7 rojos de la noche del 25/10 eran la primera pasada: el 2903LZH, a 16 m de Parla 2 y de 24 a 43 L una hora antes; con la segunda, a 26 km. Ver [[#El cambio de hora]].
- Y, de paso, **una parada larga en la gasolinera ya no se da por rota** porque el aforador se mueva dentro (el 9107LWS, 3,9 h encendido en el surtidor).

**Medido con un ensayo en seco** (la auditoría nueva sobre los datos de producción de hoy, con la base en solo lectura y Mapon en GET, sin guardar nada; 169 filas: los 34 GPS rojos y amarillos (7 de ellos, de la hora repetida), las otras 4 de la hora repetida, las 88 paradas rotas y 43 verdes de control):

| | Antes | Después |
|---|---|---|
| Parada desmentida (1208MJY, 1090MJY, 9523MMX) | 10 rojos y 4 amarillos | 14 verdes (a 10-64 m) |
| Hora repetida | 7 rojos | 6 verdes y 1 amarillo (el 9214LJR: el aforador en su techo, 44 % por la boya) |
| Parada abierta (0626MMZ, 0454MMZ) | 2 rojos | sin color por el GPS, a medias por la boya |
| El 0626MMZ del 24/10 (parada a 2.553 m que arrancó a 3,2 km) | rojo | amarillo: su punto está a 739 m 102 s después |
| Paradas rotas | 88 sin GPS | 87 igual; el 1208MJY del 1206 vuelve a tener GPS (376 m, verde) |
| Rojos de verdad (8997LDK ×7, 8512LDS) y los 2 amarillos del 8997LDK | 10 | los 10 igual |
| Verdes de control y las 4 verdes de la hora repetida | 47 | los 47 igual (las 4 se quedan en la segunda: en la primera estaban a 1-15 km) |

El del 24/10 se queda en amarillo: la regla que lo dejaría sin color (el coche reaparece a 739 m 102 s después, alcanzable desde la gasolinera) se probó y tiene dos agujeros (un coche quieto a 750 m tampoco manda puntos), y no se ha puesto.

**db/218** devuelve a la cola lo que estas reglas pueden cambiar (unas 100 filas): el GPS medido desde una parada a 700 m o más, las de la hora repetida y las paradas rotas por el aforador. Se vuelven a auditar enteras; hasta entonces la ficha enseña lo de antes.

## El ritmo de la auditoría

Petroprix llega de golpe: 1.866 de un Excel de tres semanas y unos 85 al día (Ballenoil, unos diez). Lo que se le pide a Mapon por repostaje: el aforador de 5 días (72 h antes y 48 h después, `fuel/data`), las paradas de 4 horas (`route/list`), los km (`can_period`: lo que gastó entre las dos lecturas de la boya, desde db/216) y, a veces, la posición en el instante. Lo que db/216 devuelve a la cola para medir solo la boya no pide ni paradas ni posiciones. Mapon admite **5 peticiones a la vez por cuenta** y no publica un cupo diario; la ingesta y las sanciones ya usan hueco.

**Decidido así** (`combustible.auditoria` y `combustible.memoria`):

- **De una en una**, con **150 ms** entre pregunta y pregunta, y como mucho 4 minutos por pasada (cada 10).
- **Hasta 60 repostajes por pasada** (eran 20). **Primero los de las últimas 48 horas**, por su hora; luego el atraso, del coche con lo más antiguo al más nuevo y, de cada coche, **lo suyo de 4 días juntos** (`repo.paraAuditar`).
- **Una lectura por coche y tramo**: los repostajes de un coche en 4 días se miran con UNA lectura del aforador (de 72 h antes del primero a 48 h después del último: 9 días, lejos del tope de 31), UNA de paradas (si alguno las necesita) y UNA de km (de 3 h antes a 2 h después), y cada uno recorta lo suyo (`combustible.memoria`, que da exactamente lo mismo que pedirlo suelto; el comprobador lo mira). La posición en un instante, y los km que no caben (hasta que el aforador baja del techo), se piden aparte cuando hacen falta.
- Con 60 cada 10 minutos, **un Excel de tres semanas se pone al día en unas 5 horas**; lo de cada día, en una o dos pasadas.

Medido en el entorno de pruebas con Mapon de verdad (solo lectura): 61 repostajes repartidos (2 por gasolinera, de coches y días distintos, más los raros) en **44 s y 164 preguntas** (34 salieron de la memoria; 51 grupos, porque la muestra está repartida a propósito); los 10 de los cinco pares, en 11 preguntas (23 de la memoria, 4 grupos). Con el atraso de verdad —todos los de un coche, seguidos— cada grupo junta unos cuatro repostajes.

## Medido el 23/10/2026: el Excel de Petroprix

En el [[Entorno de pruebas local]], sobre la copia de producción de esa mañana con db/215 aplicada por el corredor, con el `repostajes (14).xlsx` de verdad:

- **Importación**: 1.866 filas, **1.866 nuevas**, 0 ya estaban, 0 con error, en 1,2 s. La segunda vez, por la ruta HTTP: **0 nuevas, 1.866 ya estaban** (84 ms), y dice cuándo se importó ese mismo fichero. **Las 1.866 casan con su gasolinera por el texto exacto.**
- **Avisos (38 filas)**: 26 con «Vehículo» «-» (todas del 8997LDK, casi siempre 50 €), 11 pagadas sin la app (5 con tarjeta y 6 en efectivo), 3 de diésel en un coche de gasolina (8203LTR, 5886LBZ con 0,16 L y 0626MMZ) y 4 de un coche dado de baja en Vehículos (el 6287LBG, de baja desde el 09/09/2026, reposta en Carabanchel el 02, 11, 14 y 21/10). Ninguna matrícula sin dar de alta ni gasolinera sin casar; ninguna hora repetida (el Excel acaba el 22/10).
- **Quién**: BOLT tiene a alguien en **1.842** (1.072 conectados y 770 «el último»; 19 nadie y 5 coches que no están en BOLT); el bot, en **741** (530 en turno y 211 «el último»). **La misma persona en 498**, **distintas en 236**, **solo el bot en 7**, solo BOLT en 1.108 y ninguno en 17 (con la regla de la revisión, abajo: **distintas en 93**, **el bot ya cerrado en 143**, ninguno en 15 y 2 de coches de Barcelona sin turno en el bot, que no se comparan). Las distintas se concentran en los turnos del bot que nadie cerró: con un turno cerrado a mano y en curso a esa hora, solo 6 de 227 dicen otra persona; con uno «auto-cerrado» (14 h), 67 de 217 en curso y 108 de 159 como «el último»; con un relevo, 20 de 86. Casi siempre que no coinciden, el que entregó el coche no cerró su turno y el que lo cogió no abrió el suyo.
- **Los 20 de Ballenoil, en el bot**: 5 en turno (los tres del 8997LDK y dos del 3814KYG), 1 «el último» y 14 sin nadie. El rojo del n.º 16 (8997LDK, 23/10 00:05, Alcalá de Henares) tiene la tarjeta de **Isac Fernando Muntean** y, en BOLT y en el bot, a **Jesus Barranco Garcia** en turno; el coche, a 24,2 km.
- **Auditoría de la muestra** (61 repostajes, Mapon de verdad): **53 verdes, 3 amarillos, 4 rojos y 1 sin color**. El GPS mide 60: mediana **21 m**, p90 61 m; 57 verdes y 3 rojos.
  - **Rojos**: el 8512LDS en Benalmádena (efectivo; el coche, de Barcelona, estaba parado en L'Hospitalet, a 779 km: o se tecleó mal la matrícula o no fue un coche nuestro); el 8997LDK en Alcalá de Henares el 05/10 a las 00:03 (a 17 km, y el depósito bajó); y dos que **no son de fiar**, abajo.
  - **Amarillos**: el par del 8203LTR del 18/10 (faltan 19,8 L de 46,8), el 8930KVC en Móstoles (5,5 L de 10,41: faltan un 47 %) y el 0730MMZ en Leganés 2 (17 L de 26,23: un 35,2 %, en el borde).
  - **Sin color**: el 6287LBG, que no está en Mapon.
  - **15 de los 55 con boya subieron más de lo pagado**; con la regla de antes ninguno de ellos habría salido amarillo (los de Ballenoil sí: los dos del 7909LRJ).
  - **Dos rojos que acusan sin motivo** (el segundo, resuelto en la revisión: [[#Medido el 23/10/2026 (tarde), tras la revisión]]): el **9775LRH** en Fuenlabrada - Constitución (parado a 6 m, pero la aguja del Ioniq siguió subiendo de 39 a 43 L hasta 16 minutos después de arrancar, y «después» se mide a los 5: sale −1 L) y el **9521MMX** en San Fernando (su GPS falla y Mapon le da una «parada» de 24 horas: la boya se mide de un día al siguiente y el GPS, desde donde se quedó clavado; el repostaje de verdad se ve en el aforador a las 16:42-17:28, de 21 a 39 L).

## Medido el 23/10/2026 (tarde), tras la revisión

Otra vez en el [[Entorno de pruebas local]], con el código de la revisión: se borraron los repostajes del Excel de la base local y se volvió a importar `repostajes (14).xlsx`.

- **Importación**: **1.866 nuevas**, 0 con error y 38 con aviso, en 1,7 s; la segunda, por la ruta HTTP, **0 nuevas y 1.866 ya estaban** (271 ms), diciendo cuándo se importó ese fichero. Un fichero que no es un Excel da 400 con su porqué, y uno de 5 MB, 413 con «El fichero pasa de 4 MB…».
- **Quién**: BOLT en 1.842 y el bot en 741, como antes. **La misma persona en 498**, **distintas en 93** (eran 236), **el bot ya cerrado en 143**, solo el bot en 7, solo BOLT en 1.108, ninguno en 15 y 2 de coches de Barcelona que no se comparan.
- **Auditoría de una muestra nueva con Mapon de verdad** (solo lectura): 73 repostajes —2 por gasolinera elegidos por la huella de la fila (`excel_clave`, así sale la misma muestra aunque se reimporte), los 10 casos raros por matrícula y hora, y los 10 de los cinco pares—, en **50 s y 175 preguntas** (49 de la memoria, 58 grupos), y luego otra vez los 8 de paradas largas (23 preguntas). **64 verdes, 5 amarillos, 3 rojos y 1 sin color.** El GPS mide 68: mediana **18 m**, p90 63 m.
  - **Rojos**: el 8512LDS en Benalmádena (el coche, parado en L'Hospitalet), el 8997LDK en Alcalá de Henares el 05/10 (parado 5 h a 17 km, y el depósito bajó: una parada larga que sí vale) y el 9775LRH (la aguja lenta del Ioniq: rojo de mentira; con la ventana fija, verde, [[#La boya con la ventana fija (23/10/2026, db/216)]]).
  - **Ya no son rojos**: el 9521MMX en Torrejón el 12/10 y el 0454MMZ en Alcorcón el 04/10. Sus «paradas» no eran de verdad ([[#El GPS: dónde estaba el coche]]): el GPS va sin color y la boya, sin parada, da 13,4 L de 16,18 (17,2 %) y 16,6 L de 17,92 (7,4 %), verdes. Otros dos del 9521MMX y uno del 0454MMZ, igual.
  - **Amarillos**: el par del 8203LTR del 18/10 (faltan 19,8 L de 46,8), el 8930KVC en Móstoles (47,2 %), el 1206MJY en San Fernando (15 L de 30,58: 50,9 %) y el 0730MMZ en Leganés 2 (35,2 %).
  - **Sin color**: el 6287LBG, que no está en Mapon.
- **La regla de la boya, con los de Ballenoil**: los dos amarillos del 7909LRJ (n.º 6 y n.º 13) siguen verdes (0 %) y el rojo del 8997LDK (n.º 16) sigue rojo (104 %).
- **La pantalla**, medida en el DOM (el panel estaba oculto): a 1529×729, sin barra de página y la rejilla en 320 px; a 1280×593, sin barra y la rejilla en 183 px (la nota de la lectura en dos líneas; con el texto de «todo apagado» más largo bajaba a 164 px y se acortó); a 375×812, sin desbordar de lado, también la ficha. Las líneas de BOLT y el bot, a 7,2:1 en claro y 9,1:1 en oscuro sobre cualquier fila.

## Medido el 23/10/2026: la auditoría de los 20 primeros

Con Mapon de verdad (solo lectura) desde el [[Entorno de pruebas local]], sobre una copia de producción de esa mañana con db/213 aplicada por el corredor. Los 20 repostajes del 21 al 23/10, auditados de cero en 4,6 s con el código tras la revisión: 19 hechos y uno a medias.

| # | Matrícula | Hora | Gasolinera (casada) | GPS | Boya (subió / correo) | Error | Fila |
|---|---|---|---|---|---|---|---|
| 2 | 5369LHJ | 21/10 08:50 | Hospitalet de Llobregat | — no está en Mapon | — | — | sin color |
| 1 | 7043LJN | 21/10 12:53 | Alcobendas II | — no está en Mapon | — | — | sin color |
| 3 | 6450LSR | 21/10 14:57 | Hospitalet de Llobregat | — no está en Mapon | — | — | sin color |
| 4 | 7909LRJ | 21/10 16:31 | Clot | 57 m (con las coordenadas de db/214) | 10,9 L (techo corregido) / 10,372 | 5,1 % | verde |
| 5 | 6584KZV | 22/10 01:55 | Barcelona - Asunción | 12 m | — sin aforador | — | verde |
| 6 | 7909LRJ | 22/10 03:19 | Barcelona - Asunción | 12 m | 12 L / 8,870 | 35,3 % | **amarillo** |
| 7 | 9107LWS | 22/10 06:49 | El Prat | 82 m | 30,9 L (techo corregido) / 27,432 | 12,6 % | verde |
| 8 | 8997LDK | 22/10 12:57 | Coslada I | 19 m | 24 L / 24,405 | 1,7 % | verde |
| 9 | 8477LTR | 22/10 14:45 | Montmeló | — no está en Mapon | — | — | sin color |
| 10 | 3031LTV | 22/10 15:36 | Hospitalet de Llobregat | 15 m | — sin aforador | — | verde |
| 11 | 6584KZV | 22/10 16:39 | Cornellà II | 465 m (≈) | — sin aforador | — | verde |
| 12 | 3814KYG | 22/10 16:57 | Barcelona - Asunción | 2 m | 25 L (techo corregido) / 21,901 | 14,2 % | verde |
| 13 | 7909LRJ | 22/10 17:09 | Clot | 40 m (sin parada: su posición a esa hora; db/214) | 13 L / 9,170 | 41,8 % | **amarillo** |
| 14 | 0101LTF | 22/10 17:18 | Galapagar | — no está en Mapon | — | — | sin color |
| 15 | 8997LDK | 22/10 18:44 | Arganda del Rey III | 272 m | 22,6 L (techo corregido) / 23,543 | 4,0 % | verde |
| 16 | 8997LDK | 23/10 00:05 | Alcalá de Henares | **24,2 km** (ya iba andando; más cercana: Fuencarral, 3.144 m) | **−1 L** (40 → 39) / 24,860 | 104 % | **rojo** |
| 17 | 7909LRJ | 23/10 03:43 | Barcelona - Asunción | 23 m (la parada acabó 1 min antes y seguía a 14 m) | 17 L / 12,802 | 32,8 % | verde |
| 18 | 6544LVX | 23/10 04:03 | El Prat | 83 m | 35,1 L (techo corregido) / 31,270 | 12,2 % | verde |
| 19 | 3784LFV | 23/10 05:22 | Hospitalet de Llobregat | 11 m | 27,3 L (techo corregido) / 25,221 | 8,2 % | verde |
| 20 | 3814KYG | 23/10 06:11 | Barcelona - Asunción | 12 m | ≥ 29 L (sigue en el techo) / 25,539 | ≥ 13,6 %, la boya sin color (un mínimo no da verde) | verde por el GPS, a medias |

**Con la regla del 23/10/2026** (la boya solo cuenta lo que falta), los dos amarillos del 7909LRJ (n.º 6 y 13) son verdes —su aforador marca de más— y el n.º 20 también (al menos 29 L de 25,539); el rojo del n.º 16 sigue rojo. Ver [[#La boya solo cuenta lo que falta (23/10/2026)]].

Lo que dice:

- **El GPS clava la gasolinera** en todos los que se pueden medir: de 2 a 465 m (Cornellà II tiene coordenadas aproximadas).
- **El rojo, el n.º 16**: la tarjeta pagó 24,86 L en Alcalá de Henares a las 00:05 con la matrícula 8997LDK, y ese coche estuvo parado en Madrid (Av. de Burgos) de 23:14 a 00:00; a las 00:04:59 iba andando por Madrid, a 1.676 m de esa parada y a 24,2 km de Alcalá. Su depósito no subió (40 → 39 L). En BOLT lo llevaba otra persona que la de la tarjeta, en viaje desde las 23:56. Era su tercer repostaje en 11 horas (Coslada 12:57 y Arganda 18:44, los dos verdes). Mirado en crudo en Mapon: es así. Con la parada de al lado, la auditoría de antes decía «parado allí» y 23,3 km; el rojo era el mismo. **Lo decide Camilo.**
- **Los dos amarillos son del 7909LRJ**, con repostajes pequeños (8,9 y 9,2 L): en tres de sus cuatro repostajes su aforador marca 3-4 L de más, y en poco volumen eso es un 35-42 %. El del Clot de las 17:09 se midió sin parada (el coche no se apagó: el salto, 31 → 43 L, está a las 17:10).
- **Los dos del Clot** se midieron primero sin color por el GPS: la lista no tenía sus coordenadas, y las dos veces el coche estaba en el Carrer del Clot, 4 (08018). Con las de Camilo (db/214) salen a 57 y 40 m, verdes por el GPS; el de las 17:09 sigue amarillo por la boya.
- **5 coches no están en Mapon** (5369LHJ, 7043LJN, 6450LSR, 8477LTR, 0101LTF) y **3 no dan el aforador** (6584KZV dos veces, 3031LTV).
- **El reloj del correo y el de Mapon no son el mismo**: el n.º 17 arrancó un minuto antes de la hora del correo y a esa hora seguía a 14 m del surtidor. Por eso una parada de al lado se toma si el coche seguía junto a ella.
- **El n.º 20 queda verde por el GPS y la boya sin color**: al menos 29 L de 25,539 da «como poco un 13,6 %», que no basta para decir verde. Se reintenta solo hasta que su aforador baje del techo.

## Medido el 22/10/2026

Contra el buzón real, desde el [[Entorno de pruebas local]]: 12 correos desde el 01/10, **9 de Ballenoil (7 directos y 2 reenviados por la oficina), los 9 leídos sin un error**, cero repetidos. La segunda pasada: los 9 «ya estaban». Mientras se probaba llegó el décimo y entró con el botón. Seis de Barcelona, uno de Madrid y tres de coches que no están dados de alta en Vehículos (`5369LHJ`, `6450LSR`, `7043LJN`). Como la copia local de la base llegaba al 19/10, BOLT salió «pendiente» en todos; las consultas de BOLT se probaron sobre repostajes inventados dentro de esos días (Madrid: el último que lo llevó, hace 4 h; Barcelona: conectado en espera, y 37 min después de que lo dejara).

Tras la revisión (22/10/2026, tarde), de nuevo contra el buzón real: **11 correos de Ballenoil (INBOX y Spam), los 11 leídos**, dos pasadas seguidas sin duplicar nada y los sin leer siguen sin leer. **Los 9 directos, con la firma DKIM de ballenoil.es válida**; los 2 reenviados, «no se puede saber». `5369LHJ` ya sale de Barcelona (por la cuenta de BOLT de la tarjeta); `6450LSR` (provisional) y `7043LJN` (del taller) siguen sin sede: no hay persona de la que sacarla. Quién llevaba el coche se contrastó **en producción, en solo lectura**, con el SQL del módulo: de los nueve que se miraron, los 8 cuyo coche está en BOLT salen con alguien conectado o que lo acababa de dejar (5 y 18 min), y el de COSLADA lo llevaba en BOLT la misma persona que dice la tarjeta. Los empates de `fv_tramo`: de 200 medidos, 163 salían mal antes del desempate y 0 después.

## Lo que queda

- **Aplicar db/316 en producción** desde `/migraciones`, después de desplegar: las columnas de las cargas raras, `repostaje_revision` y la llave `/combustible/revisar` a Ignacio. La primera pasada juzga los últimos 35 días (sin avisar de las de antes del 01/12). Ver [[#Las cargas raras (ítem 13, db/316)]].
- **Barcelona** en las cargas raras, si un día se pide: hoy solo Madrid.

- **db/215 ya está en producción** (23/10, 14:55) y el primer Excel de Petroprix, importado a la vez (1.866 nuevas): el cron lo va auditando, unos 360 por hora (a las 17:18, 837 auditados y 1.052 en la cola: acaba hacia las 20:15), todavía con la boya de antes hasta que se despliegue la ventana fija y se aplique db/216 (abajo).
- **La primera exportación de Petroprix de después del 25/10** que se solape con una anterior: mirar que «ya estaban» cuadra y si sale el aviso de «la hora corrida» (Petroprix pasando las horas de antes con el desfase de después). Ver [[#Sin duplicados: la clave de cada fila]].
- **Dar la llave** `/combustible` (y `/combustible/leer` a quien deba leer el buzón, auditar a mano y corregir gasolineras) en `/usuarios`: el desarrollador y el superadmin la tienen por rol; los demás roles la reciben al crearse si llevan el grupo Taller, pero a los usuarios que ya existen hay que dársela.
- **El rojo del 8997LDK** (23/10 00:05, Alcalá de Henares): el coche estaba en Madrid, andando, y el depósito no subió. Lo mira Camilo.
- **Aplicar db/218 en producción** desde `/migraciones`, después de desplegar: devuelve a la cola unas 100 filas (las paradas lejos, las 11 de la hora repetida y las paradas rotas por el aforador) para auditarlas con las reglas de [[#Las malas lecturas de Mapon (26/10/2026, db/218)]]. Antes del **29/10 a las 09:35**, para que las 7 de la hora repetida vuelvan a mirar BOLT con la hora buena; después, lo de BOLT se queda como está.
- **El 0626MMZ del 24/10 a las 18:47** (n.º 2195) se queda en amarillo (739 m): su GPS tiene un hueco justo al repostar. La regla del «alcance» lo dejaría sin color, pero con un coche quieto a 750 m también saltaría, y no se ha puesto.
- **Las 19 gasolineras del Excel de Camilo que no están en la lista** (Barcelona, Toledo, Ávila): se pueden añadir en una migración nueva, con la coordenada comprobada contra las paradas de Mapon, no la del Excel.
- **El cambio de hora en BOLT, en los del correo.** La auditoría mira la hora buena el día del cambio de hora (la primera pasada de las 02:00-02:59 si el correo llegó antes de la segunda), pero quién llevaba el coche en BOLT se sigue mirando con la hora guardada, la segunda. En los del Excel ya no: si la auditoría corrige la hora, se vuelve a mirar (db/218). Afecta solo a los repostajes de esa hora, una noche al año. Se arreglaría con la misma cuenta en las dos consultas de BOLT de `combustible.repo`.
- **Las 7 gasolineras sin coordenadas** (La Trinidad, Colmenar Viejo I y II, Las Mercedes, Las Rejas, Pelayos de la Presa y Torrejón IV): sus repostajes no tienen color por el GPS. Clot ya las tiene (db/214, de Camilo). Para otra, una migración nueva con `precision = 'validada'`.
- **Los Ford** sin la capacidad del depósito en Mapon salen en % y sin color. Con un par de tickets de cada uno (litros ÷ % subido) o la ficha técnica se podría poner su `fuel_tank` en Mapon.
- **Los km tecleados** contra el odómetro de Mapon: no se contrastan todavía (salen `20`, `30` y `400` en coches de más de cien mil).
- **Aplicar db/216 en producción** desde `/migraciones`, después de desplegar: devuelve a la cola, para medir solo la boya con la ventana fija, todo lo auditado por el código de antes (la versión 2 del detalle: el 23/10 a las 17:18 eran 726 con boya, y si se despliega cuando el atraso del Excel ya acabó, casi los 1.900). Unas 5 horas a 60 cada 10 minutos; mientras, esos enseñan «por auditar» en la boya. Ver [[#La boya con la ventana fija (23/10/2026, db/216)]].
- **Sin km de Mapon no se suma lo gastado entre medias**: el salto sale algo corto (de mediana 1,1 L en un repostaje; un 15 % en uno de 7 L), y la boya lo dice. En la muestra, tras la revisión, no le pasa a ninguno (los km se piden desde una hora antes de la lectura de antes, aunque sea de horas). Si un día son muchos, estimar con el tiempo andando de `route/list`.
- **Con el aforador de los Ioniq** (solo lee cuando cambia), la lectura que vale puede ser de horas antes o después y lo gastado entre medias, de muchos km (el 9775LRH: 165 km, 7,9 L). La cuenta cuadra con lo pagado en la muestra, pero es una estimación a 4,77 L/100 km, la media de los Corolla (la del Ioniq no se puede medir: Mapon no da su gastado). Desde la revisión, si más de la mitad de los litros salen de los km, la ficha lo dice: mirarlo en el dibujo si sale amarillo.
- **Lleno a ras**: si lo que había más lo pagado pasa del techo, la corrección del techo puede quedarse corta (el 9533MMX del 01/10, amarillo al 40,7 % con 7,59 L). No se cambia el color, porque es también lo que se ve cuando se paga más de lo que cabe; la ficha lo dice. Con la capacidad de cada depósito en Mapon se podría separar un caso del otro.
- (Arreglados en las revisiones del 23/10/2026: **el rótulo de la hora del repostaje** que no cabía en el dibujo de un móvil —el dibujo va ya de T − 60 a T + 90— y el otro rojo de mentira de la boya, **la «parada» de 24 h de un coche con el GPS roto**. Ver [[#La revisión de la ventana fija (23/10/2026, tarde)]] y [[#El GPS: dónde estaba el coche]].)
- **Coches con el equipo de Mapon roto o sin señal**: el 9521MMX y el 0454MMZ, y desde el 26/10/2026 también el 1208MJY, el 1090MJY (la mitad de sus «rutas» duran menos de un minuto y saltan kilómetros) y el 0626MMZ. Sus repostajes ya no salen rojos de mentira, pero van sin color por el GPS o con el punto en vez de la parada mientras sigan así: avisar a quien lleve los equipos.
- **Lo que no cubre la clave del Excel**: si Petroprix corrige la matrícula de una fila ya importada, entraría otra.
- **Lo que pesa la lista**: con Petroprix son unos 85 repostajes al día, y los 30 días de la lista (1.886 filas en la prueba) pesan **2,0 MB** de JSON (3,4 MB antes de quitar las columnas vacías). El ERP no comprime sus respuestas (no lleva `compression`): si se nota lenta, comprimir o mandar a la lista solo las columnas que pinta.
- **8512LDS en Benalmádena** (11,70 L en efectivo el 02/10): el coche estaba en L'Hospitalet, a 779 km. **6287LBG**: dado de baja en Vehículos el 09/09/2026 y con cuatro repostajes en Carabanchel en octubre, sin Mapon. **8997LDK**: 26 repostajes con «Vehículo» «-», casi todos de 50 €, y dos rojos (Alcalá de Henares el 05/10 y el 23/10). Los mira Camilo.
- **Parla 2** va `validada` (foto aérea y nuestros coches a 5 m); si Camilo no la da por buena, `aproximada` (saldría con «≈»). **Guadalajara y Benalmádena** van sin sede; si quiere Guadalajara con las de Madrid, `sede = 'madrid'`. Una migración nueva en los dos casos.
- **El lector de Petroprix por correo**, si un día mandan alguno.
- **`6450LSR` y `7043LJN`** (tarjeta provisional y del taller) salen sin sede hasta que se den de alta en Vehículos; entonces la pasada los casa sola. `5369LHJ` ya sale de Barcelona por la persona de la tarjeta, pero tampoco está en Vehículos. Ninguno de los tres, ni el 8477LTR ni el 0101LTF, está en Mapon: sin GPS ni boya.
