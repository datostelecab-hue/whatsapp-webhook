---
tags: [modulo, administracion, recaudacion, caja, efectivo, bolt]
aliases: [Administración, Recaudación, Caja]
---

# Administración

Hoy este módulo es, en la práctica, **recaudación**: el dinero que el conductor debe a la casa. Vive en `modules/Administracion/` y se ve en `/recaudacion`.

[[BOLT]] le paga al conductor todo lo que factura, **incluido lo que cobró en efectivo** y ya tiene en el bolsillo. Ese efectivo es una deuda con la empresa, y aquí se lleva.

```
recaudacion.controller.js   HTTP. Lo único que decide: quién firma sale de la sesión.
recaudacion.service.js      los dos permisos, el cuadro, el cierre
recaudacion.repo.js         el SQL (PostgreSQL puro)
vistas/recaudacion.ejs      la pantalla
```

Desde fuera se entra por `recaudacion.service` — el cron de `app.js` incluido. Ver [[Reglas de la casa]].

## Las tres columnas

```
DEUDA     lo que BOLT dice que cobró en efectivo en la quincena (el cierre)
RECAUDADO lo que ha entregado: presencial + descontado de nómina + transferencias, menos lo devuelto
PENDIENTE deuda − recaudado
```

El pendiente que importa es el **acumulado**, no el de una quincena suelta: quien debe 300 € de julio y entrega 300 € en agosto está a cero, aunque la quincena de agosto salga con "recaudado" y sin deuda. Por eso cada cifra se da en las dos alturas —la quincena que se mira y el arrastre— y **nunca se mezclan**.

**El cuadro es el acumulado, sin quincenas.** La quincena sigue existiendo por dentro (es la caja donde se guarda cada cierre de BOLT) pero ya no se navega: lo que se pregunta de alguien es cuánto debe **en total**.

La quincena es `(año, mes, 1|2)`: la 1 del 1 al 15, la 2 del 16 al último día sea 28, 30 o 31. **Se calcula siempre y no se guarda**: dos filas con el corte escrito acabarían discrepando el día que alguien lo teclee mal.

## Dos permisos, no uno

Entrar y cobrar **en mano** es `/recaudacion`; apuntar lo que se descuenta **por nómina** es `/recaudacion/nomina`, y eso es de RRHH: quien cobra en ventanilla no tiene por qué poder tocar la nómina de nadie.

Ninguno de los dos viene sembrado en ningún rol — están marcados `manual` en el catálogo, así que el módulo **nace apagado para todo el mundo**, hasta para dirección, y los reparte el jefe a mano en `/usuarios`. Es una caja: quién puede tocarla no se decide por descarte. Ver [[Usuarios y permisos]].

Y hay dos reglas más que el servicio defiende:

- **El permiso se comprueba en el servidor, no solo en el menú.** Esconder un botón no es una autorización: quien conozca la URL la llama igual. Por eso `puedeNomina` se vuelve a preguntar **al apuntar**, y no solo al pintar la pantalla. Si la consulta de permisos falla, la respuesta es **no**: en un módulo de caja la duda se resuelve cerrando.
- **Quién es cada uno sale de la sesión, nunca del cuerpo de la petición.** En caja, "lo apuntó Fulano" tiene que ser verdad.

## Caja y deuda no son lo mismo

Cada movimiento tiene **dos efectos que no van juntos**, y confundirlos es lo que descuadra una caja: si entra o sale dinero físico del cajón, y si el conductor debe menos después. Un descuento de nómina baja la deuda y no mete un billete en la caja; una salida al banco vacía la caja y no cambia lo que nadie debe.

| Tipo | Caja | Deuda | |
|---|---|---|---|
| En mano | +1 | +1 | se **cuenta** billete a billete |
| Descontado de nómina | 0 | +1 | |
| Transferencia | 0 | +1 | lleva el **ID de la transferencia**, obligatorio y único (db/208) |
| Devuelto al conductor | −1 | −1 | deshace un ingreso suyo |
| Cambio entregado | −1 | −1 | se **cuenta**; le prestamos dinero nuestro |
| Banco · Gastos empresa · Caja chica · Nómina | −1 | 0 | las cuatro bocas de salida |
| Traspaso de apertura | −1 | 0 | interno, de un solo uso |

El **cambio entregado** lleva los mismos signos que "devuelto" pero es otra cosa, y por eso es otro tipo: mezclarlos haría imposible contestar *"¿cuánto cambio tenemos en la calle?"*, que es la pregunta por la que existe. El **traspaso de apertura** es todo lo que salió de la caja antes de que existiera el módulo, sin desglosar porque no lo está en ninguna parte; `interno` lo deja fuera del desplegable.

Los importes que se cuentan van en **céntimos** y por denominación, de mayor a menor: con euros en coma flotante, `0.1 + 0.2` no da `0.3` y el recibo no cuadraría con su total. En "en mano" y en "cambio", **el recuento manda sobre el importe tecleado**.

**Anular no borra**: el movimiento queda anulado con su motivo.

## La cifra de BOLT no se teclea

Cada pedido trae su método de pago y su precio desglosado, así que el efectivo de una quincena es:

```
Σ (ride_price − cash_discount + booking_fee)   de los pedidos 'cash' 'finished'
− Σ cash_discount                              de los pedidos 'cash' que canceló el pasajero
```

Los terminados cuentan **por el día de su hora de fin** y los cancelados por el del pedido. Es la fórmula del informe de Bolt Fleet desde el 11/12/2026; antes eran solo los terminados y por la hora del pedido. Ver la sección «La fórmula, la de Bolt Fleet» más abajo y `services/repo/efectivoBolt.js`, que también usa la relectura.

Comprobado contra el Excel que llevaban a mano en la quincena 1–15 de agosto: los 8 conductores mirados, **al céntimo**.

Aun así la cifra **se congela** en `recaudacion_cierre` cuando se calcula: se está cobrando dinero contra ella y no puede moverse sola porque BOLT corrija un viaje tres semanas después. Se recalcula cuando alguien lo pide, y **se ve que cambió**.

Lo anterior al corte lo manda el Excel que se importó, y **el repositorio se niega a tocarlo**: si no, un recálculo reescribiría un histórico que ya se cuadró con la gente.

### La tarifa final: se relee en BOLT (10/12/2026)

Camilo, con una cuenta de Barcelona: el ERP decía **250,30 €** y Bolt Fleet **246,33 €** (13 viajes en efectivo, los mismos). La ingesta releía cada pedido **solo 48 h**, y BOLT puede corregir una tarifa después: Bolt Fleet registra los ingresos «cuando la tarifa es final», y las revisiones de precio y los ajustes la cambian. Lo corregido más tarde se quedaba con la cifra vieja, y la deuda con él (Madrid tenía la misma ventana).

- **Cada día**: la ingesta relee en BOLT, de uno en uno, los días de las **quincenas vivas** (la de hoy y la anterior), cada día como mucho cada 20 h, y solo escribe lo que cambió de dinero (estado, precio, descuento, reserva, propina, peaje, neto, forma de pago). El recálculo de cada media hora (`recalcularReciente`) pone la deuda al día con eso. Ver [[Ingesta#La relectura de las quincenas vivas (10/12/2026)]].
- **«Recalcular desde BOLT»** además relee en BOLT, en segundo plano, todos los días de las quincenas vivas de su sede y, al acabar, vuelve a poner la deuda al día. La pantalla lo dice. Antes recalculaba solo con lo ya guardado.
- Sospechoso del caso de Barcelona: un viaje del 04/12 a las 23:25 de 107,95 € con 20 € de descuento y un neto de 130,86 € (más que el precio), la huella de un ajuste posterior. **No era eso**: con la relectura ya en producción, BOLT seguía dando lo mismo (ver la sección siguiente).

### La quincena se cierra con el informe de Bolt Fleet (10/12/2026, db/324)

La relectura no cambió nada: **la fórmula no da el «Efectivo recaudado» de Bolt Fleet**, que es lo que BOLT le descuenta a la empresa en cada pago. Con el informe «Ingresos por conductor» del 1 al 10/12 de las dos empresas, persona a persona:

- **Barcelona**: cuadraban 6 de 20, y el ERP pedía **44,50 € de más** en total. Hay dos diferencias: el bruto en efectivo de Bolt Fleet es a veces algo menor que la suma de los precios (Luis, +3,97 €), y a algunas personas Bolt Fleet les resta **8,59 €** más de descuento (cuatro casos, el mismo importe).
- **Madrid**: cuadraban 7 de 22. En total casi igual, pero por persona iba de −31,12 € a +10,71 €.
- **La API v2 tampoco lo trae.** No tiene «efectivo recaudado», y el efectivo de `getDriverActivitySummary` (`ride_earnings.by_method`, `cash`) es la fórmula **más las tasas de cancelación cobradas en efectivo** (32 de 33 conductores), todavía más lejos. Ver `Scripts de análisis/bolt-v2/probar-efectivo.js`.

Camilo eligió cerrar cada quincena con el informe. **Cerrar con Bolt Fleet**, al lado de «Recalcular desde BOLT», en Madrid y en Barcelona:

1. Se elige una quincena **terminada** (desde el corte, las doce últimas; el desplegable dice cuáles ya están cerradas) y se sube el CSV «Ingresos por conductor» de Bolt Fleet de esa quincena, tal cual se descarga.
2. **Vista previa, sin escribir nada**: lo que hay ahora, lo que dice el informe y la diferencia, persona a persona.
3. Al confirmar, en una transacción, la deuda de cada persona en esa quincena pasa a ser su **«Efectivo recaudado»** (origen `informe`). Quien tenía deuda y no sale en el informe se queda a cero: el informe es la quincena entera. **Los ajustes no se tocan.**

Las reglas:

- **Solo quincenas terminadas.** A medias, Bolt Fleet sigue sumando viajes y la cifra se quedaría corta. Hasta subir el informe, la deuda de la quincena es la de la fórmula: una **estimación**.
- **Se niega** a lo que no es el informe (le faltan sus columnas, una cuenta repetida, un identificador que no lo es), a un fichero cuyo nombre trae **otras fechas** (Bolt Fleet las pone en el nombre: «…-1 dic 2026-15 dic 2026-…») y al informe de **la otra empresa** (sus cuentas son de las empresas de BOLT de la otra sede).
- Se cruza por el **identificador del conductor**, como el cálculo. En Madrid va a la ficha (varias cuentas de la misma persona se suman); en Barcelona, a la cuenta. Tiene la misma **red de seguridad**: una cuenta sin enlazar que se llama igual que alguien de la plantilla se queda fuera y se avisa.
- Desde entonces, **ni el botón ni el cron recalculan esa quincena**. Los dos escriben bajo el mismo candado (`pg_advisory_xact_lock`), así que el cron no puede pisarla justo mientras se sube. Si Bolt Fleet corrige algo, **se vuelve a subir**: manda el último y el anterior queda en `recaudacion_informe`.
- `recaudacion_informe` guarda cada subida: sede, quincena, fichero, quién y cuándo, el total y el que había, y en `detalle` por cuenta el bruto en efectivo, el descuento y el efectivo recaudado. **Sin correos ni teléfonos**: del CSV solo se leen esas columnas.
- **«¿Cuadra?»** compara una quincena cerrada con su informe, no con la fórmula. La ficha marca esas quincenas con la etiqueta «Bolt Fleet».
- «Por fechas» (Barcelona) sigue siendo la fórmula: es una consulta sobre los viajes, no sobre los cierres.

### La fórmula, la de Bolt Fleet (11/12/2026)

Antes de preguntar a BOLT, se hizo una comprobación exhaustiva: Barcelona del 1/11 al 10/12 y Madrid del 1/10 al 10/12. Se cruzaron el informe, el historial de viajes de la plataforma y la API, persona a persona y quincena a quincena (Scripts de análisis/recaudacion-bolt-fleet).

- **La base del ERP = la API = la plataforma**, viaje a viaje: 4.786 de 4.794 y 11.006 de 11.007.
- **El descuento del informe** incluye el `cash_discount` de los pedidos que **canceló el pasajero** (o en los que no se presentó). Es la tasa que se le cobra por la app: 8,59 € en Barcelona y 5 € en Madrid. Cuadra 66 de 66 y 124 de 124.
- **El informe cuenta cada viaje cuando su tarifa queda final.** La hora de fin del ERP cae el mismo día en 6.680 de 6.685 viajes terminados.

Con eso la fórmula del ERP cuadra al céntimo en 39 de 66 filas en Barcelona (antes 35) y en 95 de 124 en Madrid (antes 94). La desviación total baja de 160,55 € a 54,33 € y de 138,08 € a 66,78 €.

**Lo que queda no es del ERP.** En algunas personas, BOLT cuenta como efectivo algo menos que la suma de los precios, y lo mismo de más en «pagos en la app». Ningún campo de la API dice por qué: ni `in_app_discount`, ni `price_review_reason`, ni `commission`. Está preguntado a BOLT. Por eso la quincena terminada se cierra con el informe.

> [!warning] «Recalcular desde BOLT» rehace TODAS las quincenas desde el corte con la fórmula nueva
> Las que no estén cerradas con el informe pueden moverse unos euros (la pantalla enseña qué cambió). El cron solo toca las dos últimas.

`GET /recaudacion/api/cierre/bolt` enseña lo que dice BOLT **ahora mismo sin congelar nada**: es la vista previa de lo que haría "calcular", para mirar antes de tocar. Y hay además cierre manual conductor a conductor, ajuste con motivo, e importación del cierre pegando el Excel entero.

## Las diez comprobaciones

`GET /recaudacion/api/comprobar` son diez pruebas que **pueden fallar de verdad**. No escribe nada, así que se puede pulsar cuando se quiera. Las primeras cruzan **la tabla contra la caja** —la deuda, lo entregado en mano, el cambio en la calle, lo pagado por transferencia y lo que queda por recaudar—, que son dos consultas distintas sobre las mismas tablas: una agrupa por persona y la otra suma en bloque, así que si una fila se queda fuera del listado (un centinela, un cierre huérfano) los dos números dejan de coincidir y ahí se ve. Otra comprueba que, **desde el corte, cada importe guardado sea el que dice BOLT**, y nombra tanto lo que se desvió como lo que BOLT tiene y no tiene cierre.

## Los descuentos de nómina de septiembre 2026 (db/162)

El 25/09/2026 Camilo pasó el Excel **«Recaudación de efectivo nomina septiembre 2026»** con el encargo de dejar como responsable a **Ignacio Cafferata**. Se cargó como **67 movimientos de tipo `nomina`** (20.777,90 €), firmados por Ignacio (usuario 1, que tiene la llave `/recaudacion/nomina`), con fecha del día en que se apuntaron: la recaudación no acepta fechas futuras, y el día de la nómina lo es.

- **Solo la hoja «Cierre».** La otra se llama «Inicial (Desestimado)» y por su nombre no cuenta.
- **La columna «ID Bolt» trae el NOMBRE**, a veces con una nota pegada al final («ya no está», «SIN FICHA»). Se quitaron las notas y se cruzó contra el nombre de BOLT y el de la ficha, sin acentos y sin importar el orden: 66 casaron con una sola ficha. **Christian Munoz De La Guia no tiene ficha** y va por su cuenta de BOLT (`bolt_uuid`), como ya salía en el cuadro. La nota «ya no está» queda en la observación del movimiento.
- **52 importes eran exactamente la deuda del cuadro; en 14 el cuadro era mayor**: cobraron efectivo después del cierre del Excel. Esa diferencia —3.071,15 € entre los 14— les sigue quedando pendiente, que es lo correcto.
- La deuda total del cuadro pasó de 24.454,85 € a 3.676,95 €. La caja no se mueve: un descuento de nómina es *caja =, deuda −*.

Se cargó por migración para que entre una sola vez y quede el rastro. Si alguno está mal, **se anula desde la pantalla con su motivo**, no se borra.

> [!warning] La caja ya estaba en −540,05 € antes de cargarlo
> Es la comprobación que falla (*«El efectivo de la caja no es negativo»*), y no la
> causan los descuentos: las salidas de septiembre (apertura 26.394,27 €, banco
> 12.255 €, adelanto de nómina 1.360 €, gastos 700 €) suman 40.709,27 € y lo
> entrado en mano, 40.212,67 €.

### Por qué da negativo (averiguado el 25/09/2026)

No falta dinero: **la apertura resta 884,40 € que ya no están sumados**.

- El traspaso del Excel (09/09) trajo **dos entregas con fecha 15/09**, seis días en el futuro: **Redy Emmeli Pinza Rivadeneira, 500 €** (id 138) y **Enrique Sancristobal Edoko, 384,40 €** (id 99). La carga fue por SQL, así que no pasó por la regla de «no se apunta dinero con fecha futura».
- La apertura (id 146) se calculó con **todo** lo importado, esas dos incluidas: 26.394,27 € = 25.553,32 de entregas vivas hasta el 08/09 + 884,40 de estas dos − 43,45 de devoluciones. Cuadra al céntimo.
- El **15/09 Ignacio anuló las dos** (motivo «Ignacio»). Al anularlas dejan de sumar como entrada, pero la apertura las sigue restando: la caja se queda 884,40 € por debajo de lo real.
- Pista de por qué: los 384,40 € de Enrique salen **exactos** en los descuentos de nómina de septiembre (id 217). Lo del Excel no era efectivo en mano, era deuda para nómina.

Sin ese descuadre la caja estaría en **+344,35 €**, que es lo entrado desde el 09/09 (14.659,35 €) menos lo salido desde entonces (14.315 €). Encaja con la nota de la salida a Angie del 22/09: «me quedo con las monedas».

### El arreglo: db/163

Camilo dio el visto bueno el mismo 25/09. **`db/163-recaudacion-apertura-corregida.sql` anula la apertura 146** (firmado por Camilo, usuario 7, con el motivo escrito) **y apunta otra de 25.509,87 €** (26.394,27 − 884,40) con la misma fecha, 09/09. No se pisa el importe de la vieja: es dinero y tiene que quedar el rastro de las dos. Con ella la caja queda en **+344,35 €** y la comprobación vuelve a verde.

- **Solo actúa si todo está como se diagnosticó**: la 146 viva y con 26.394,27 €, y las entregas 99 y 138 anuladas. Si algo no cuadra (o en una base sin estos datos) no hace nada, y la comprobación lo seguirá diciendo.
- **La lección**: una carga por SQL se salta las reglas de la pantalla (aquí, la de no apuntar con fecha futura). Lo que se importe a mano tiene que pasar las mismas comprobaciones que el formulario, o dejar escrito por qué no.

### Lo que Tibus no descontó: db/190 (13/10/2026)

Le llegó a Camilo: *«tenemos que rectificar los siguientes descuentos que RRHH no descontó de las nóminas de Tibus. Si podemos dejar descontado el monto correcto a cada conductor»*. La tabla (`table.tsv`) traía siete personas con lo que pedía el Excel y lo que RRHH descontó de verdad.

Un descuento de nómina que no se hizo no puede seguir bajando la deuda, porque el dinero no ha entrado por ningún lado. **`db/190-recaudacion-nomina-tibus.sql` anula el descuento de septiembre de seis** (firmado por Camilo, usuario 7, con el motivo escrito). En los dos a los que sí se les descontó algo, **apunta lo descontado de verdad**, con la misma fecha (25/09) y el mismo responsable (Ignacio):

| Conductor | Excel | Descontado | Vuelve a pendiente |
|---|---|---|---|
| Kevin Eduardo Trejo Rodriguez | 445,90 | 82,14 | 363,76 |
| Oswaldo Antonio Maco Cardenas | 439,60 | 439,50 | 0,10 |
| David Lazaro-Carrasco Benitez (ya no está) | 191,10 | — | 191,10 |
| Jonatan Lozano Crespo | 74,95 | — | 74,95 |
| Juan Carlos Terranova Portilla (ya no está) | 60,15 | — | 60,15 |
| Helmuth Isaac Held | 6,90 | — | 6,90 |
| | | | **696,96** |

- **Elian Fernando Bonilla Ruiz no se toca, aunque esté en la tabla.** Su descuento (134,20 €, id 233) ya lo anuló Ignacio el 29/09: pagó en efectivo y se cuadró con Diana para que RRHH no se lo descontara. Volver a ponérselo sería cobrárselo dos veces.
- **Solo actúa sobre lo que está como se vio**: cada fila, si su movimiento sigue vivo, es de nómina y tiene ese conductor e importe. El importe bueno solo se apunta si en la misma pasada se anuló el viejo. Se ensayó contra la base real en una copia temporal, con la transacción en solo lectura: anula 6, apunta 2, y una segunda pasada no hace nada.
- La caja no se mueve: es nómina (*caja =*). Lo que cambia es lo que debe cada uno.

## La transferencia (16/10/2026, db/208)

Camilo: *«algunos conductores querrán dar el dinero vía transferencia, por lo tanto habilita un botón al lado de "Cobrar" donde diga "Transferencia" y poder colocar el monto y además el ID de la transferencia, el ID de la transferencia es obligatoria y la ponemos a mano»*.

- **Un tipo de movimiento más**, `transferencia`, con los signos de la nómina: **baja lo que debe y no entra en la caja**, porque el dinero está en el banco y no en el cajón. El «Efectivo actual» no se mueve; el «Pendiente de cobro» sí.
- **El botón «Transferencia»** está al lado de «Cobrar», en cada fila del cuadro y en la ficha del conductor (no en las cuentas sin ficha: primero hay que darlas de alta). Pide el **importe**, el **ID de la transferencia** (obligatorio), la **fecha** (la de la transferencia; no futura) y una observación opcional. La apunta quien cobra, como lo de en mano: es el mismo dinero por otro camino.
- **El ID va en su propia columna** (`referencia`) y la base lo defiende, no solo la pantalla: un CHECK lo exige en las transferencias y un índice único no deja dos transferencias **vivas** con el mismo ID, a uno o a dos conductores. Se compara sin mayúsculas ni espacios («ES12 34» y «es1234» son la misma). Si se intenta, dice a quién y cuándo se apuntó la otra. **Anulada, su ID queda libre**: se anula la mal apuntada y se apunta bien.
- Si el servidor dice que no, la ventana **vuelve a abrirse con lo escrito**: perder un ID largo por un error es justo lo que hace que la siguiente se apunte en una libreta.
- **Dónde se ve:** en la fila, debajo del total en mano («+ 50,25 € transferencia», como la nómina); en la ficha, con su ID al lado; en el cuadre, «… por transferencia». Cuenta como **última entrega** para los días sin entregar.
- **Antes de aplicar db/208** la pantalla funciona igual: la ficha lee el ID por la fila entera (`to_jsonb(m) ->> 'referencia'`) y apuntar una transferencia dice que falta la migración.
- Para que cupiera el botón, las celdas del cuadro van **más juntas por debajo de 1536 px** (8 px en vez de 12): a 1280 la tabla ya no entraba. La cabecera de la ficha se parte en dos líneas cuando no cabe (en el móvil los botones se salían de la tarjeta).
- Ensayado contra la base real en una copia temporal, sin la migración y con ella (aplicada dos veces): 22 casos, y las diez comprobaciones en verde.

## Quién recibió y el comprobante (30/11/2026, db/314)

Cada cobro en mano lleva **quién lo recibió** (obligatorio, de la función «Recibe efectivo») y su **comprobante en PDF**, también en el portal. Los conteos del lunes y el arqueo mensual están en [[Caja]].

## Lo que ve el conductor en su portal (19/10/2026)

Camilo: *«el efectivo a recaudar, con todo su histórico, pero desde junio, con los datos que tenemos en el módulo de recaudación del ERP»*. El [[Portal de conductores]] lo pide a `recaudacion.service.extractoDe(id)`, que es **la misma ficha de la ventanilla**, recortada:

- **Desde junio de 2026.** Lo de antes entra como saldo de partida. El 19/10/2026 era cero para todo el mundo: solo dos personas tenían algo de mayo, y las dos lo dejaron a cero el 31/05.
- **Sin** observaciones, sin quién lo apuntó, sin el desglose de billetes y **sin los anulados**. De un ajuste de la oficina se ve la cifra, no el motivo.
- Cada quincena trae **lo que llegaba de la anterior**, para que la cuenta se haga sola: lo de antes + lo cobrado − lo entregado + el cambio o las devoluciones = lo que queda.
- **El pendiente es el de la ventanilla, al céntimo.** Se comprobó en la copia local con los 82 conductores de alta que salen en el cuadro: los 82 iguales, y en todos la cuenta suma.

Los nombres que ve: *Entregado en mano*, *Descontado de tu nómina*, *Transferencia* (con su ID), *Te devolvimos* y *Cambio que te dimos*.

## El aviso del efectivo sin entregar (27/10/2026, db/220)

Camilo: *«un PopUp como el de los cumpleaños pero solo para Víctor y Dahian, en el cual salgan las personas con efectivo activo, desestima a los que ya entregaron efectivo así sea una vez en recaudación»*.

Una tarjeta abajo a la derecha, con el aspecto de las de cumpleaños (`public/assets/js/avisoEfectivo.js`). Si hay tarjetas de cumpleaños, se coloca encima. Se cierra con la X y no vuelve hasta el día siguiente en ese navegador.

- **Quién sale** (`recaudacion.repo.conEfectivoSinEntregar`): personas con ficha que son o fueron de la casa, con el efectivo activado en alguna cuenta de BOLT y **ni una sola entrega en ventanilla** (`presencial` sin anular), esté apuntada a la ficha o a una de sus cuentas. Pagar por nómina o por transferencia no cuenta como «entregar efectivo en recaudación».
- **En dos grupos**: los que siguen en plantilla (a esos se les llama: va su teléfono) y los que ya no trabajan aquí (a esos hay que quitarles el efectivo en BOLT). Lo que debe cada uno sale del mismo cuadro que la pantalla.
- **Ni las cuentas desactivadas en BOLT** (27/10/2026, Camilo: *«a los perfiles desactivados también desestímalos»*): el efectivo solo cuenta en una cuenta que no esté `deactivated`. La suspendida sí cuenta, porque puede volver. Las entregas cuentan en todas sus cuentas, también en las desactivadas. Ese día la tarjeta pasó de 9 personas a 1: las otras 8 ya no trabajaban aquí y tenían la cuenta desactivada.
- **Las cuentas de BOLT sin ficha no entran**: no son una persona a la que llamar. El 23/10/2026 eran 83 con el efectivo activado, y taparían todo lo demás.
- **Solo con la llave `/avisos/efectivo`** (grupo Caja, `manual`): Víctor (usuario 3) y Daiane Alves (usuario 9), por db/220. Ni el superadmin ni el desarrollador la ven por su rol; para dársela a alguien más, en [[Usuarios y permisos]]. El botón «Abrir Recaudación» solo sale a quien puede entrar en ella.
- Con los datos del 23/10/2026 salían **8**, todos de los que ya no están (7 de la ETT). Los 9 de plantilla con el efectivo activado ya habían entregado alguna vez.

Comprobador: `scripts/comprobar-aviso-efectivo.js`.

## Las remesas (18/11/2026, db/266)

Camilo, con el Excel «Remesas Conductores»: *«Vamos a sacar las funcionalidades de este excel y agregarlo a recaudación en un apartado llamado "Remesas"… La remesa sí o sí debe de quitarle efectivo a entregar del conductor, si el conductor no tiene efectivo en BOLT deben de haber los siguientes estados… Todos los estados pueden ser editables»*. Y de paso: *«quita lo de añadir cambio, es un despropósito ya que cada conductor tiene su botón, también el botón de "Pegar a mano" ya que no volveremos a usar excels»* (los dos botones de arriba ya no están; el cambio se da desde la fila o la ficha de cada conductor).

Una **remesa** es un gasto que pagó el conductor y que la casa le devuelve (combustible, ITV, lavado, parking, peaje…). Es la pestaña **«Remesas»** de `/recaudacion`, al lado de **«Efectivo»** (solo Madrid: Camilo, *«solo Madrid por ahora»*). `modules/Administracion/remesas.{service,repo,controller}.js` y `public/assets/js/vistas/Administracion/remesas.js`.

| Estado | Qué pasa con el dinero |
|---|---|
| Pendiente de aprobación | Nada. La apunta quien entra en Recaudación |
| Pendiente de pago | Nada: aprobada, sin pagar |
| **Pagado con efectivo de BOLT** | Un movimiento `remesa` en la recaudación: **baja lo que debe entregar** y no toca el cajón (los signos de la nómina) |
| Pagado en nómina | Nada aquí: va en su nómina |
| Pagado en su cuenta | Nada aquí: transferencia a su **IBAN** (el de la remesa o, si no lleva, el de su ficha) |

- **«Sí o sí» le quita efectivo a entregar**: al apuntarla (quien aprueba, sin elegir estado) o al aprobarla, si tiene efectivo por entregar se paga con él; si no, queda pendiente de pago. Puede quedarle en negativo: la casa le debe la diferencia.
- **Todos los estados se cambian**, y el dinero sigue al estado **en la misma transacción**: salir de «con efectivo» anula su movimiento (vuelve a deber); entrar lo apunta (con la fecha de ese día); cambiar el importe o el conductor lo rehace; anular la remesa lo anula. El movimiento **no se anula a mano** desde la ficha del conductor («de una remesa»): lo para `recaudacion.service.anular`.
- **Quién** (Camilo: *«una llave nueva»*): apuntar, quien entra en Recaudación (queda pendiente de aprobación). **Aprobar** (sacarla de pendiente de aprobación o volverla a ella), tocar una aprobada, anular, ver el IBAN entero e importar el Excel: la llave **`/recaudacion/remesas/aprobar`** («Recaudación · aprobar remesas», `manual`: no la tiene nadie hasta que se dé en Usuarios), y el superadmin y el desarrollador como en toda la caja. A quien tiene la llave le llega una notificación con cada remesa nueva por aprobar y un número en «Recaudación» del menú y en la pestaña.
- **El IBAN va cifrado** (`services/cripto.js`, como el de la ficha) y en la lista sale enmascarado («•••• 1266»); entero, solo a quien aprueba, al pulsar «Ver entero».
- **Las cuentas** llevan el tipo `remesa` en todas partes: el cuadro (resta en «a recaudar»), el cuadre de caja (en el pendiente, no en el efectivo), la ficha del conductor, su portal («Gasto que te devolvimos (remesa)») y una comprobación más de «¿Cuadra?» (las remesas, tabla contra caja).

### El comprobante de pago, sí o sí (18/11/2026)

Camilo: *«Una cosa en remesas muy importante, obligatoriamente debe de haber un comprobante de pago, puede ser en cualquier formato, pero sí o sí debe de haber uno»*. Es el ticket o la factura de lo que pagó el conductor (foto, PDF, lo que sea), con la pieza de [[Adjuntos]] (R2):

- **No se apunta una remesa sin él.** En «Nueva remesa» el campo «Comprobante de pago» es obligatorio (`tipo: 'ficheros'` de `Dialogo.formulario`). La pantalla lo sube primero a un borrador de quien la apunta (dueño `remesa_borrador`, «<su id>-<al azar>») y apunta la remesa con él; el servidor comprueba que el borrador es suyo y tiene algún fichero, y lo pasa a la remesa (dueño `remesa`) **en la misma transacción**. Si la subida falla, no se apunta nada.
- **No se le cambia el estado a una que no lo tenga** (las que entraron del Excel): salen con «sin comprobante» en rojo, una cifra arriba que las filtra, y en su ficha se sube.
- **El último no se quita**: se sube otro antes («Es el único comprobante de la remesa…»).
- **Quién**: lo ve quien entra en Recaudación; sube y quita quien puede tocar la remesa (quien aprueba, o cualquiera mientras espera aprobación).

### El Excel, una vez

Camilo: *«Sí, subiendo el Excel una vez»*. Lleva IBAN: no va en una migración (el repositorio es público). **«Importar el Excel»** (quien aprueba) lee la hoja **«Remesas»** (la de Madrid; «CARNET VTC» no, que es dinero que el conductor debe a la casa, y Barcelona tampoco por ahora) y primero dice lo que haría:

- el **conductor**, por el nombre: todas las palabras del Excel en su nombre completo (o el de BOLT) y que no haya dos así. Si no, entra **sin conductor** (con su nombre del Excel, en rojo) y se le pone con «Editar». Contra la copia local casaron 40 de 49;
- el **estado**: «Pagado» con un IBAN → en su cuenta (IBAN cifrado); con «nómina» → en nómina; con «efectivo» → con efectivo de BOLT; si no se sabe, en nómina, que es como se pagaban casi todas. «Pendiente/Aprobado» → pendiente de pago. Sin estado → pendiente de aprobación;
- el **concepto**, de las observaciones o del paréntesis («Devolución en nómina ( combustible )» → «combustible»);
- **sin tocar la recaudación**: lo del Excel ya se saldó en su día.

Lo que ya entró (mismo contenido) no se repite: se puede volver a subir sin miedo.

## El cron

Cada media hora, `app.js` llama a `recalcularReciente`, que rehace **solo las quincenas vivas**: la de ahora y la anterior. Rehacer el histórico entero treinta veces al día sería trabajo tirado, y lo cerrado no cambia. Después hace lo mismo con la de Barcelona.

## Una recaudación por sede (05/11/2026, db/230)

El repositorio, el servicio y el controlador son **fábricas**: `crear(cfg)`. Madrid es `crear(MADRID)` y exporta lo mismo de siempre (comprobado contra una foto de la copia local: el mismo cuadro, la misma caja, las mismas fichas y comprobaciones). Barcelona se arma con sus tablas, su efectivo y su llave en `modules/Barcelona/recaudacion.service.js`. Ver [[Barcelona#La recaudación del efectivo (`/barcelona/recaudacion`, 05/11/2026, db/230)]].

- `cfg.tablas` y `cfg.ordenes` son lo único que cambia del SQL. Una consulta nueva tiene que usar `${TC}`, `${TM}` y `${ORDENES.tabla}`, nunca el nombre de la tabla escrito: `scripts/comprobar-recaudacion-sedes.js` lo vigila.
- `cfg.soloCuentas` es Barcelona: no hay fichas, y cada persona es su cuenta de BOLT.
- **Arreglo de paso en Madrid:** la lista de salidas de caja filtraba por `conductor_id IS NULL`, así que metía como salida lo apuntado a una cuenta sin ficha. Era un descuento de nómina de 145 € del 25/09/2026. Ahora exige también `bolt_uuid IS NULL`.

## Lo que no se mudó, y por qué

**La pantalla `/administracion` ya no existe** (24/09/2026). Era el PIN de Ballenoil y los códigos de lavado, y los dos se quitaron: ya no se trabaja con Ballenoil. Los códigos de lavado vuelven **solo al bot**: hasta el 15/10/2026 con la tanda de db/164 desde el 20/10, hasta el 17/11/2026 con 338 más, metidos directo en la base, y desde el 20/11 hasta el **17/12/2026** con 88 más (db/273) (ver [[WhatsApp]]). No vuelve la pantalla. La ruta lleva ahora a `/administracion/tickets`. **La llave `/administracion` se queda**: por el prefijo, es la que cierra esos tickets —sin ella quedarían abiertos a cualquiera—, y en `/usuarios` se llama «Administración (tickets)». Con ella se fue `services/codigosBallenoil.js`; la tabla `ballenoil_codigo` se queda en la base por lo ya repartido.

Por eso este módulo es, hoy, solo recaudación.

## El descuento de nómina va por Descuentos en nómina (26/11/2026, db/298)

En Madrid, el botón «Descuento de nómina» ya no apunta el movimiento en el acto: deja el descuento en [[Descuentos en nomina]] (por aprobar, o aprobado si quien lo apunta tiene la llave de aprobar), y la deuda se salda **al cerrar la nómina** con un movimiento `nomina` («Descuento en la nómina de … (descuento N)»). El encargo (4.2): *«solo se descuenta lo marcado; al cerrar la nómina la deuda queda saldada en Recaudación»*. Barcelona sigue como antes.
