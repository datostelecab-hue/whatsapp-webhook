---
tags: [modulo, control, reportes, excel, pdf, horas]
aliases: [Reportes de control]
---

# Control · Reportes

`/control/reportes` es **solo descargables**: cada tarjeta baja un Excel o un PDF y nada se mira en pantalla. Lo que se mira en vivo está en [[Control En directo]], con el telefonito y la J al lado de cada uno. La vista es `modules/Control/vistas/reportes.ejs`; las rutas, `modules/Control/control.controller.js`.

Las dos listas que esta pantalla tenía ("Quién sale — para llamar" y "Control del día") se quitaron el **07/09/2026**. Con el "Tablero clásico" —que leía las horas de la hoja `Datos_API`— se fueron también sus rutas huérfanas: el `POST /excel` que exportaba filas que ya no mandaba nadie y el `POST /enviar-ws`, que mandaba hasta 200 plantillas de WhatsApp a los números que llegaran en el cuerpo **sin ningún botón detrás**.

Todo sale de PostgreSQL. Ver [[Base de datos]].

## Reporte de horas del día

`GET /control/reporte/excel?dia=1|2|3` — `modules/Control/reporteHoras.service.js` (el Excel) sobre `modules/Control/reporteHoras.repo.js` (los datos). El `dia` no es una fecha: es la clave 1 = ayer, 2 = hace 2, 3 = hace 3, que es como lo pide la pantalla desde siempre.

### Por qué se reescribió (07/09/2026)

El reporte del domingo 06/09 decía **752 h** y Visibilidad, del mismo día, **825,3 h**. La causa no era el cálculo de las horas sino **de dónde salía la lista de gente**: las filas venían de las hojas (`AGENDA_V2` para el plan y `Datos_API` para los NN) y las horas de PostgreSQL, y las dos partes se cruzaban **por el nombre**. Todo el que se escribiera distinto en los dos sitios entraba con 0 h, y quien no estuviera en ninguna hoja no entraba siquiera. Encima a cada uno se le medía solo la ventana de su turno: el de día que alargó hasta las 20:00 perdía esas horas y nadie las veía.

Ahora la lista y las horas salen del mismo sitio y se cruzan por el `conductor_uuid` de [[BOLT]], que es un identificador y no un nombre.

### Las horas de cada uno, por su turno, y con qué tiene que cuadrar

Desde el 06/10/2026 (Camilo: «todos los reportes que usen la misma regla a partir de ahora») las horas de una persona el día D son **su turno de día** de D (de 00:00 a 24:00) **más su turno de noche** de D (de 12:00 a 12:00 del día siguiente), según el cuadrante; los NN, por su hora de inicio (antes de las 12:00, día). **Viaje + espera**, cada segundo una vez aunque tenga dos cuentas. Es la regla de Control, Visibilidad y la Bitácora (`services/flotaViva/repartoTurnos.js`), así que el total tiene que coincidir con la tarjeta «Ayer · jornada» de Visibilidad y con el Reporte por turnos. Los km y los coches salen de la ventana del turno de cada uno (`diaControl`, `nocheControl` o, si hizo los dos, `todoturnoControl`). Hasta ese día era la jornada 05→05 entera (`operativo`). Ver [[Jornada y turnos]].

Con datos del 05/10: Reporte de horas 801,2 h, Reporte por turnos 801,2 h y Visibilidad 801,3 h. Con la jornada 05→05 eran 802,2 h.

**Un día no se cierra hasta las 12:00 del siguiente**, porque la noche cuenta hasta esa hora. Descargado antes, el Excel lo dice en la cabecera (`PARCIAL`), no lo esconde.

### Quién sale en el reporte

Tres vías, y la unión de las tres:

1. Todo el que **trabajó** (o al menos se conectó), aunque no estuviera planificado y aunque no tenga ficha nuestra — esos son los NN.
2. Todo el que estaba en el cuadrante **aunque no saliera** (fila con 0 h).
3. Todo el que tenga una **J**, por si no entró por las dos anteriores.

Quien libraba y no trabajó no sale: no es una falta.

### Las columnas

| Columna | Qué es |
|---|---|
| **Nº** | orden dentro del reporte |
| **Nombre** | el de la cuenta de BOLT, o el de la ficha |
| **Prom. mes** | su promedio de horas del mes corrido. Va pegado al nombre a propósito: es lo que convierte el dato del día en un juicio — 6 h en alguien que promedia 9 es una caída; en alguien que promedia 6, un martes normal. Sin la letra: en un Excel que se manda fuera, una nota escolar al lado de un nombre sobra |
| **Teléfono** | del padrón |
| **Turno** | el de **su plaza** ese día, libre o no |
| **Horas** | las efectivas de la jornada. Es la única celda con color |
| **Observaciones** | la banda automática + el aviso (*Fuera del cuadrante*, *Trabajó en su libranza*, *Solo en BOLT · sin ficha*), o el motivo de la J con sus horas delante |
| **Matrícula** | los coches que llevó; **primero el que fichó** |
| **Fichaje** | a qué horas fichó por WhatsApp («05:02–17:10», «desde 05:02» si sigue abierto; varios del mismo coche, «06:28–21:10 (5 fichajes)»), o **Sin fichar** en negrita ámbar si trabajó o movió un coche sin fichar |
| **KM BOLT** | km del coche con esa cuenta conectada en BOLT (viaje o espera) |
| **KM fuera BOLT** | km del coche sin nadie en BOLT: de quien lo tenía fichado o, si no había nadie, del último que estuvo en BOLT con él (hasta el 12/11/2026, «KM descon.») |

### Los km de fuera de BOLT, con el fichaje (12/11/2026, la versión ligera)

Camilo: *«Hazlo con la versión ligera entonces. Si no hay nadie fichado en los KM rodados por fuera, entonces se le suman al último que estuvo en BOLT»*.

- **KM BOLT no cambian**: son de la cuenta que estaba conectada con el coche, como siempre.
- **KM fuera de BOLT**: los que el coche hace sin nadie en viaje o en espera con él (también los que antes no eran de nadie).
  - Si en ese rato alguien tenía el coche **fichado por WhatsApp**, son suyos.
  - Si no había nadie fichado, del **último que estuvo en BOLT** con el coche, como hasta ahora: hasta que otro se conecta con él, aparece en otro coche o pasan 12 h (`FIN_KM`).
- Los **viajes de la oficina** también son fichajes: sus km de fuera van a esa persona (fila «Oficina · viaje fichado», sin banda de horas y fuera de «No salieron»).
- **Quien fichó** sale en el reporte aunque no estuviera en BOLT. Quien solo fichó coches de Barcelona, no.
- **El resumen** cuenta cuántos ficharon y cuántos trabajaron sin fichar.

**Cómo se hace.** `rutas.kmPorVentanas`, la de siempre, no se toca: la usa también En directo. Aparte, `services/flotaViva/kmFichaje.js` calcula **solo lo que cambia** y **solo con los coches fichados ese día**:
- para cada fichaje, los km del coche sin nadie en BOLT;
- para cada cuenta, lo que `kmPorVentanas` le dio como «fuera» y cae dentro de un fichaje, que se le quita.

El reporte junta las dos cosas. En la copia local, el 22/10 de día pasan a quien fichó 2.995 km de fuera, y a las cuentas se les quitan 2.403; la diferencia son km que antes no eran de nadie. Los KM BOLT no cambian para nadie.

**Lo que tumbó producción, y por qué esta no puede.** La versión completa (la del mismo día, deshecha en `eee9e7f`) metía el fichaje en el reparto de *todos* los coches y se quedó colgada en producción más de diez minutos por petición, hasta tumbar la base.
- **Por qué no se vio antes:** **la copia local no tenía ni una fila de `fv_odometro`** (solo el GPS, unas 1.400 filas al día), y en producción entran unas 40.000.
- **Cómo se reprodujo:** rellenando la copia con un odómetro de prueba de unas 70.000 filas al día (los trayectos de `fv_ruta` partidos en trozos de un minuto). La de siempre tardaba 2,5 s y aquella pasaba de 90 s.
- **La causa:** Postgres estima 1 fila en los CTE de km (son más de cien mil) y elige un **bucle anidado** que compara todos los trozos contra todos.
- **Lo que lleva esta para no repetirlo:**
  1. `SET LOCAL enable_nestloop = off`, que la obliga a cruzar por coche: de más de 170 s a 1,7 s con ese volumen.
  2. Un **`statement_timeout` de 25 s** (`KM_FICHAJE_TOPE_MS`) dentro de una transacción de solo lectura.
  3. Se lanza **después** de la consulta de siempre, no a la vez.
- **Si se pasa del tope:** el reporte sale con la regla de antes y la cabecera dice «SIN EL FICHAJE».
- **Medido:** el reporte entero del 22/10, 3,8 s (2,5 s sin el fichaje).

> [!warning] Para medir una consulta de km en local
> Hay que tener odómetro. Se rellena así (y se borra después: no es real):
> `INSERT INTO fv_odometro (unit_id, inicio, fin, metros) SELECT r.unit_id, s.ini, LEAST(s.ini + interval '1 minute', r.fin), round(r.metros * EXTRACT(EPOCH FROM (LEAST(s.ini + interval '1 minute', r.fin) - s.ini)) / NULLIF(EXTRACT(EPOCH FROM (r.fin - r.inicio)), 0))::int FROM fv_ruta r CROSS JOIN LATERAL generate_series(r.inicio, r.fin - interval '1 second', interval '1 minute') s(ini) WHERE r.inicio >= '…' AND r.fin > r.inicio AND r.fin - r.inicio < interval '12 hours' ON CONFLICT DO NOTHING`.

**Los km de un coche de Barcelona no se cuentan** (24/09/2026). La flota que se vigila es la de Madrid (ver [[Vehiculos#La sede manda, y ahora se puede cambiar|la sede]]). Las horas no se tocan —Control sigue igual—; lo que cambia es el apartado de km:

- Si **todos** los coches de esa persona ese día son de Barcelona, las dos celdas de km dicen **«Barcelona»**, en malva claro y con una nota. No es un REVISAR: no falta nada.
- Si llevó **uno de Madrid y otro de Barcelona** —el 22/09 hubo tres—, van los km del de Madrid y una nota dice cuántos se apartaron y de qué matrícula. Antes se sumaban.
- La matrícula lleva la sede al lado: `1096MJY, 1888LTJ (Barcelona)`.

Para apartar un solo coche hace falta el reparto que la suma se comía: `actividadPorConductor` (`services/flotaViva/rutas.js`) devuelve ahora también `kmPorCoche`. La lógica está en `apartarOtraSede` (`reporteHoras.repo.js`).

> [!note] El 1888LTJ
> Mapon lo sitúa en Barcelona y en BOLT sale con conductores del cuadrante de Madrid. El 21/09 a uno de ellos se le sumaban 307,8 km de noche de ese coche. O se elige mal el coche en la app de BOLT, o alguien usa esas cuentas allí: el reporte ya no lo suma, pero la pregunta sigue abierta.

La **cascada de KM y el Sankey** tampoco cuentan Barcelona (24/09/2026): `bucketsTurno` suma los coches con los que alguien fichó en BOLT, y si el coche es de Barcelona se ignoran el coche, sus km y quien lo llevara. El 23/09 fueron 6 coches y 2.025 km, casi todos de «sin nadie fichado»: el titular pasó de 57 a 62 km con pasajero de cada 100. El cockpit de Control no cambia, así que ahí los totales no cuadran al km con la cascada, y el pie del PDF lo dice.

**El turno lo dice la plaza, no si ese día le tocaba trabajar.** Un fijo de noche sigue siendo de noche el día que libra. Antes el turno salía solo de `f_cobertura` y al librante se le quedaba en blanco; el reporte caía entonces en deducirlo por sus horas y a un fijo de noche que libra lunes y martes le ponía "Día". Solo se deduce por las horas (`turnoDeHecho`) cuando la persona **no tiene plaza**: ahí no hay nada mejor. Y ese cálculo va por la misma regla que las horas: el turno al que fueron sus horas (un NN, por su hora de inicio). Antes miraba dónde caía el grueso de sus minutos por el reloj (05→17 y 17→05), y antes aún la hora de su primera conexión — al de noche que remató la noche anterior a las 05:00 le salía "Día" con sus 11 h de noche.

### Las bandas de color

Solo en la celda de horas. Son los colores de siempre porque Tráfico ya los tiene interiorizados:

| Color | Rango | Etiqueta |
|---|---|---|
| verde | ≥ 9 h | Muy efectivo |
| verde | 7,6 – 8,9 h | Efectivo |
| amarillo | 6,4 – 7,5 h | Poco efectivo |
| rojo | ≤ 6,3 h | No cumplieron |
| azul | — | Justificado (J): sus horas justificadas **se suman** a las de BOLT |
| gris | — | Sin dato de horas ese día |
| ámbar (en los KM) | — | **REVISAR** |

**REVISAR** es que fichó en BOLT con un coche del que Mapon no midió nada: no se puede dar el km por bueno y lo cuadra Tráfico, que conoce el apaño del taller (típicamente, el coche estaba en el taller y salió con otro sin dar de alta). Ver [[Mapon]].

**KM POR GPS** es distinto y va en ámbar suave con nota: los km buenos son los del **odómetro** del coche (`can`); unos pocos coches llevan un equipo que no lee el CAN y de esos solo hay la estimación del GPS, que corta las curvas y pierde lo que no ve. El número sigue valiendo —por eso suma— pero la celda avisa de con qué vara está medido: sin eso, dos filas iguales parecen igual de firmes y no lo son. Hay una trampa de implementación anotada en el código: la banda de filas alternas va **después** y pisaba el ámbar, comiéndose la mitad de los avisos (los de las filas pares).

### El orden

Por turno, con su título antes de cada bloque: primero **Día**, luego **Noche**, luego **TodoTurno** y al final quien no tiene turno. Dentro de cada bloque, los no justificados de más a menos horas y los justificados al final. Antes era una lista de 138 nombres mezclando día y noche.

### El resumen del día

Se calcula **sobre las filas que se imprimen**, para que quien lea el Excel pueda sumar a mano y le cuadre: personas que salieron, no salieron (sin contar libranzas), cumplieron las 8 h, salieron con menos de 4 h, justificados y horas justificadas, **salieron fuera del cuadrante** con sus horas (el número que antes no existía), de ellos los que **trabajaron en su libranza**, y las horas por turno (las de la gente de cada turno: el de día de 00:00 a 24:00, así que el que entró a las 04:00 o alargó hasta las 20:00 suma todo en "DÍA"; el de noche de 12:00 a 12:00).

## El Sankey y la cascada

Los dos cuentan **el mismo dato**: cada kilómetro que rodó la flota, repartido por lo que estaba haciendo el conductor en ese momento. El dato va **por matrícula** y sin duplicar (`rutas.sankeyFlota(iso)`).

- **Sankey** — `GET /control/sankey/pdf`. Diagrama de flujo, día en verde y noche en azul. Enseña los dos turnos a la vez y por dónde se va cada km.
- **Cascada** — `GET /control/cascada/pdf`, `modules/Control/kmCascada.pdf.js`. Se hizo porque **dirección no leía el Sankey**: hay que seguir cintas de grosor variable y comparar anchos a ojo, y un gráfico que hay que explicar no sirve para una reunión. La cascada es el gráfico de contabilidad de toda la vida — se parte del bruto y se va restando:

```
Todo lo que rodó la flota      28.646 km
  - sin nadie fichado          -3.676
  - en descanso                -1.058
  - esperando aviso            -4.044
= Kilómetros con pasajero      19.867 km   (69 %)
```

La cifra que se lleva la reunión va arriba en una frase: "de cada 100 km que rueda la flota, 69 llevan pasajero". Se dibuja nativo (rectángulos y texto), no como captura: se amplía sin pixelar y pesa unos pocos KB. El Sankey se queda para quien lo prefiera.

Una etiqueta del Sankey está corregida a mano: BOLT marca "en viaje" desde que acepta hasta que deja al pasajero, así que la ida a recoger va **dentro** de ese km. Ponía "Con pasajero · 0 de camino", que se leía como que nadie fue a recoger; ahora dice **"En viaje (con pasajero o de camino)"**.

El botón "Excel + cascada" baja **los dos ficheros de un clic**, con un pequeño desfase porque algunos navegadores frenan dos descargas seguidas.

## Reporte por turnos

`GET /control/reporte-turnos/excel?dia=` — `modules/Control/reporteTurnos.service.js`. Es el reporte que sacaba el control antiguo. Hasta el 06/10/2026 iba con ventana horaria fija («5-5»: día 05:00 → 17:00, noche 17:00 → 05:00). Desde entonces cada bloque es **la gente de ese turno**, con la misma regla que el Reporte de horas:

- **Día** de 00:00 a 24:00, para la gente de día del cuadrante
- **Noche** de 12:00 a 12:00 del día siguiente, para la de noche
- Los **NN**, por su hora de inicio: antes de las 12:00, día

Cada segundo de cada persona va a un solo turno, así que los dos bloques suman lo mismo que el Reporte de horas.

Columnas: **Nº · Conductor · Teléfono · Matrícula(s) · Horas · Estado**. Los cinco estados:

| Estado | Qué significa |
|---|---|
| **Salió** | trabajó en su turno y estaba previsto |
| **Otro turno** | trabajó en este turno pero estaba previsto en el otro. Con la regla del turno es raro: el de noche que empieza antes de las 12:00, cuyo rato de antes del mediodía es de día por su hora de inicio. **No es un NN** |
| **NN (sin plan)** | trabajó y no estaba en el plan de ninguno de los dos turnos |
| **No salió** | estaba previsto, su turno ya acabó (17:00 o 05:00) y no rodó |
| **Pendiente** | estaba previsto y su turno aún no ha acabado |

Si la ventana no ha cerrado (24:00 o 12:00) se dice en el título del bloque (`SIN EMPEZAR` / `EN CURSO`): las horas aún pueden crecer, y los "pendientes" no son faltas.

Dos decisiones de fondo: el puente uuid → `conductor_id` se hace **por identificador**, porque cruzando por nombre una persona con dos cuentas salía dos veces (o ninguna); y lo esencial va **sin red** — si el núcleo o el plan no responden, la ruta contesta 500. Antes se tragaba el error y salía un Excel plausible con todos "No salió" (o todos NN) que alguien se podía creer. Menos de un minuto sin estar previsto se descarta: es el ruido de un login, no una fila.

## Turnos para imprimir · el parte de flota

`GET /control/turnos/excel?dias=2` — `modules/Control/turnos.excel.js`. Hoy (solo noche) más los N días siguientes con las dos tablas. Pensado para el viernes: llevar impreso quién sale el sábado y el domingo.

**Va por COCHE y no por conductor**, y ese es el cambio que lo hace útil. Antes era la lista de a quién llamar: una fila por conductor que sale, y eso contesta media pregunta. La otra media —**cuántos coches se quedan parados y por qué**— no salía por ninguna parte, porque un coche sin nadie y un coche cuyo fijo está de baja **se ven exactamente igual** cuando solo listas a los que salen: no aparecen. Y no son el mismo problema: uno hay que cubrirlo esta mañana y el otro hay que reclutarlo.

Ahora la unidad es el coche: salen los operativos del cuadrante —71 hoy—, cada uno con sus dos turnos. **71 filas por turno, siempre**, así el papel cuadra con la flota y los coches parados se cuentan solos. El orden lo pidió Tráfico y se lee de arriba abajo, de lo que funciona a lo que hay que resolver:

1. Sale, sin incidencias
2. Planificado pero de **baja médica**
3. Planificado pero con **permiso**
4. Planificado pero de **vacaciones**
5. Planificado pero ausente (otros)
6. **No sale · sin nadie planificado**

Detrás, aparte y sin contar en los 71, los coches del cuadrante que **no están operativos** (taller, reserva, emergencia) con su estado: esa también es una respuesta. Sale del mismo tablero que la Cobertura (`f_cobertura`), así que lo que se imprime es exactamente lo que se ve en pantalla.

## Parrilla del planificador (ANEXO)

`GET /control/planificador/excel?dia=` — delega en `modules/Planificacion/tablero.service.parrilla()`. El anexo completo **por correturno**: cada coche con su descanso, matrícula y las 4 plazas (fijo/CT × día/noche) con teléfono y zona. Sale del planificador real (PostgreSQL), no de las hojas.

## Asistencia · los más reincidentes

`GET /control/asistencia/excel` y `/asistencia/pdf` — `modules/Control/asistencia.repo.js`. El Excel es el que se usa de verdad (se ordena y se filtra); el PDF es el mismo reporte para imprimir.

**Una falta es un día en el que a alguien le tocaba salir y no hizo ni una hora en BOLT, sin justificante que lo explique.** Ni más ni menos: quien estuvo en el taller y tiene su J no falta, y quien está de vacaciones tampoco, porque esos días ni siquiera le tocaba salir.

Dos advertencias que el propio reporte escribe en su cabecera:

- **La libranza que se usa es la de HOY, proyectada hacia atrás.** Si su coche descansa hoy los miércoles, se da por librado el miércoles pasado. Es una simplificación deliberada: el descanso de un coche cambia poco y pedirle a Tráfico que reconstruya el cuadrante de hace tres semanas no es razonable. Si el cuadrante cambió mucho en el periodo, el número se queda **corto** (marca menos faltas), que es el lado bueno por el que equivocarse en algo que se usa para llamar a la gente.
- **Quien no tiene cuenta de BOLT enlazada va al final:** su 0 no significa que faltara, significa que no se puede leer.

**La nota es la de la calificación (A–D y N/E)**, la misma que sale al lado del nombre en el planificador y en Control, con sus colores: A verde, B oro, C naranja, D rojo y N/E gris. El «Promedio» también sale de ahí. Hasta el 06/10/2026 se leían de `conductor_rendimiento`, que guarda la escala vieja (S ≥9 h · A · B · C · N), y el reporte seguía poniendo «S» a 26 personas cuando esa letra ya no existe (Camilo lo vio en el último que descargó). De aquella tabla solo queda «Días a 0». Las faltas salen de la Bitácora, así que desde ese día van también por la regla del turno.

El periodo por defecto lo decide **el servidor** (día 1 del mes → ayer, en hora de Madrid) y no el navegador: a las 00:30 el reloj del cliente daría un mes distinto. Y llega hasta ayer porque la jornada de hoy no ha terminado y quien entra a las 17:00 aún no ha faltado a nada.

## Jornada semanal · ¿cumplió sus horas? (07/10/2026)

`GET /control/jornada-semanal/excel?lunes=` — `modules/Control/jornadaSemanal.service.js` (las reglas), `jornadaSemanal.repo.js` (los contratos de esa semana) y `jornadaSemanal.excel.js`. Pedido por Camilo: «un informe de semana a semana, solo de la plantilla propia, separado en pestañas según su jornada».

- **Quién**: la **plantilla propia** de esa semana: el periodo de empleo que la toca, con `tipo = 'propia'`; si hay dos (se fue y volvió, o pasó de la ETT a propia a mitad de semana), el más reciente. La ETT no sale.
- **Una pestaña por jornada**, la de ese contrato (`conductor_periodo_empleo.jornada_horas`): «40 horas», «32 horas»… de la más larga a la más corta. Al final, **«Sin jornada»**: plantilla propia con el contrato sin la jornada puesta. Ahí no se juzga quién cumple; la pestaña sirve para que RRHH la rellene. Eran 7 personas la semana del 28/09.
- **Columnas**: Nombre (el de BOLT primero, como la Bitácora), de **lunes a domingo**, Total, Diferencia con la jornada, ¿Cumple? y Observaciones.
- **De menor a mayor**: en una pestaña todos tienen la misma jornada, así que los que no cumplieron quedan arriba solos.
- **La semana** se elige en la tarjeta: la en curso y las 8 anteriores. Por defecto, **la última cerrada**. Las opciones las pone el servidor, en hora de Madrid. La semana no cierra hasta las **12:00 del lunes**, porque la noche del domingo cuenta hasta entonces. Antes de esa hora el Excel lo dice (`PARCIAL`), y quien aún no llega sale «En curso», no «No».

### Qué vale cada día

Las horas son las de la **Bitácora**: se lee su rejilla (`bitacora.datos()`), con la regla del turno y el histórico sellado. Así una semana cerrada dice lo mismo hoy que dentro de un mes y cuadra con la Bitácora casilla a casilla.

| En la celda | Qué es | ¿Suma? |
|---|---|---|
| un número | horas de BOLT | sí |
| número en **azul** | día con **J**: horas de BOLT **+** horas de la J | sí, **si la J está aprobada** |
| número en azul claro | J **pendiente**: solo cuentan las de BOLT; la nota dice cuánto sumaría | lo de la J, no |
| **B** | baja médica | no, pero se ve el día |
| **V** / **P** | vacaciones / permiso | no |
| **L** | libranza | no |
| **0** en rojo | le tocaba y no salió (ni horas ni J) | — |
| **—** | antes de su alta o después de su baja en la empresa | no |

Cada día con algo que contar lleva su **nota** de Excel («J aprobada: 3 h + 5,2 h en BOLT = 8,2 h», «Baja médica: no suma horas»). Por eso la celda puede llevar solo un número y la explicación queda a un clic.

> [!warning] La jornada no se rebaja por las bajas ni por las vacaciones
> Es lo pedido: la baja médica «no suma a las horas semanales». Quien estuvo de baja toda la semana sale arriba con 0 h y «No», y la observación dice por qué («7 días de baja médica»). La semana del 28/09 hubo **103 «No»**, y 28 de ellos estuvieron fuera la semana entera (baja, vacaciones o permiso).
>
> **Y se queda así, a propósito** (Camilo, 07/10/2026): el informe solo tiene que enseñar el estado. Si alguien está de baja, eso lo sabe RRHH, que comprueba el informe a mano. No descontar la jornada por esos días.

Comprobador: `scripts/comprobar-jornada-semanal.js` (25 casos: la J aprobada y la pendiente, la B, el alta a mitad de semana, la semana abierta, el orden). Datos reales: `jornada-semanal-real.js` en Scripts de análisis.

## Rendimiento por zonas y cuadrantes (06/11/2026)

Camilo: *«un reporte de horas por zona, teniendo en cuenta la cantidad de coches que hay … ver qué falta, CT y fijos … cuántas horas deben hacer a fin de mes y cómo van, separados siempre por cuadrantes, un cuadrante por pestaña con su respectivo resumen»*, *«Cada coche debe hacer por lo menos 8 horas por plaza. Si es uno con CT entonces son 4 conductores que deben de hacer 8 horas, si no tiene un correturnos entonces ahí es donde falla el cuadrante de la zona y le baja el rendimiento a la misma»* y *«el reporte ejecutivo debe de descargarse junto con el excel en telecab … resumido en 2 páginas»*.

La tarjeta elige el **mes** (el en curso por defecto; los anteriores desde septiembre de 2026, que es cuando empieza el planificador en la base) y **«Excel + ejecutivo» baja los dos de un clic**, como el reporte de horas; «Solo el PDF» baja el ejecutivo. Rutas: `/control/rendimiento/excel?mes=AAAA-MM` y `/control/rendimiento/pdf?mes=AAAA-MM`, con el permiso de Reportes (`RUTA_A_CLAVE`).

**Las cuentas** (`modules/Control/rendimiento.service.js`, nació como script de análisis y se revisó con tres revisores):
- **Deben hacer**: cada turno que le toca al coche × **8 h**. Con correturnos, los dos turnos todos los días (4 plazas, 16 h): si falta el CT, esos turnos se piden igual. Configurado **sin CT** (`vehiculo_sin_ct`, con sus fechas), no se pide el turno del fijo que libra ese día (`vehiculo_descanso` de ese día). Los días del coche **parado** (estado no operativo en `vehiculo_estado_hist`) no se piden ni cuentan sus horas, salvo que BOLT diga que rodó 1 h o más (el historial de antes del 08/10/2026 no es del todo fiable). Un coche cuenta desde su primera plaza.
- **Llevan**: las horas del coche en BOLT (`fv_tramo`, viaje y espera), lo lleve quien lo lleve, por día natural de Madrid hasta ayer, los solapes una vez. **Cómo van** = llevan ÷ lo que debían hasta ayer; **a este ritmo** = deben × cómo van.
- **Turnos sin conductor**: los que tocaban y no tienen a nadie en `f_cobertura` (vacaciones y bajas no cubren) ni en un relevo; **los del día que libra el fijo son falta de CT**. A 8 h cada uno, las horas que se pierden.
- **Lo que falta** (fijos, días de CT y CT ÷ 6): `coche.falta` del planificador con su regla (solo coches que ruedan; en un turno sin fijo no se piden días de CT), **con los coches sin cuadrante**, como el resumen del planificador. **Solo en el mes en curso**: es una foto, y la de un mes pasado no se puede rehacer (lo escrito para más adelante ya ha llegado).
- **La zona de cada día** (17/11/2026, `db/264`): `vehiculo_zona` guarda en qué zona estuvo cada coche, con fechas; la apuntan disparadores de `vehiculo` y `cuadrante`, y el cambio cuenta desde ese día. Lo usa el resumen por zonas de [[Inicio]] (`resumenZonas` / `zonasDiaADia`): cada día de cada coche va a la zona que tenía ese día. Lo de antes del 17/11 no se sabe (no había ningún registro): la siembra da la zona de ese día desde el 01/09/2026. El Excel y el PDF siguen agrupando por el cuadrante de hoy.
- **El reparto en cuadrantes es el de hoy**: `vehiculo.cuadrante_id` no tiene historial. Un coche que tuvo plaza en el mes y hoy ya no está en el planificador va con los «Cuadrantes libres», hasta su último día con plaza; uno que entró después del mes no cuenta. En un mes pasado, si un coche rodaba sale de su historial del último día (no del estado de hoy), y en la parrilla quien ya no está en plantilla sale con su nombre.

**Los cuadrantes libres** (06/11/2026, Camilo: *«también agrega a los que no tienen, para que sumen a esas horas. Y que se llame "Cuadrantes libres" como zona»*): los coches sin cuadrante son una zona más, la última, con su fila en las zonas del Excel y del ejecutivo, su pestaña y sus horas en el total. No salen en el gráfico de barras de los cuadrantes ni en «los cuadrantes que peor van»: no son un cuadrante.

**El Excel**: «Resumen» (zona a zona y cuadrante a cuadrante, con enlace a cada pestaña; los coches sin cuadrante son la zona **«Cuadrantes libres»** y suman al total) y una pestaña por cuadrante con su resumen, la parrilla de colores sin los mal planificados (quién está, de vacaciones o de baja, quién se va sin relevo y quién llega) y el día a día de cada coche.

**Revisado** (06/11/2026) por cuatro revisores con verificación: el «qué pasa» y el «por qué» salen de las horas (turnos del fijo sin nadie, días de CT sin nadie y turnos cubiertos cortos; los días de taller no son causa), la falta de CT da la misma cifra en todo el PDF (lo previsto aparte), el día 1 no se contradice y un mes cerrado habla en pasado.

**El ejecutivo** (PDF apaisado, **siempre 2 páginas**): la frase con el porcentaje y a dónde llegan a fin de mes; seis cifras; **de dónde salen las horas que faltan** (falta de CT, turnos del fijo sin nadie y turnos cubiertos que no llegan a 8 h); las zonas de peor a mejor; una barra por cuadrante contra el 90 % y el 100 %. Página 2: los cuadrantes que peor van y **qué les pasa** (días parado, fijo o CT que falta, turnos sin nadie en días de CT), lo que falta en el planificador, los coches que más tiran hacia abajo y las **prioridades** para cerrar el mes. Las frases las escribe `ejecutivo()` a partir de las cifras; el PDF solo las pinta, y si no caben todas las filas dice cuántas quedan fuera (están en el Excel).

Con la copia del 27/10/2026 (octubre hasta el 26): los cuadrantes al **84,9 %**, Aravaca 91,9 % y Alcorcón 73,6 %; 299 turnos sin conductor, 129 de ellos por falta de CT (1.032 h). Comprobador: `scripts/comprobar-rendimiento-cuadrantes.js` (la cuenta con un planificador inventado, los textos y que el PDF salga en 2 páginas también con 40 cuadrantes y textos raros).

## Informe del Histórico

`GET /control/historico/excel?desde=&hasta=` — no está en la pantalla de Reportes sino en `/control/historico`, pero es un descargable más. Al lado está su versión para dirección, el [[Informe de salidas]] en PDF (`/control/historico/pdf?dia=&turno=`), una hoja por turno. Un día por defecto; con rango, apila varios en las mismas hojas con la fecha delante, para la tabla dinámica. **Tope de 7 días** y el calendario se camina día a día: ver [[Control]]. Barcelona tiene los dos desde el 22/12/2026, en `/barcelona/control/historico`, sin las columnas de lo que allí no hay: ver [[Barcelona#Control (`/barcelona/control`, 21/12/2026)]].

## La auditoría de los lunes

`GET /control/auditoria-lunes/excel?lunes=8` (máximo 12). **Sin botón, a propósito**: se pidió como un vistazo puntual, no como un reporte de cada semana.

El lunes es el día que más horas se cae y no había forma de mirar por qué. Contesta dos preguntas por separado: **por conductor** (de los N últimos lunes, en cuáles le tocaba, en cuáles salió, cuántas horas hizo y, si no salió, la razón) y **por matrícula** (el mismo lunes visto desde el coche, con los huecos, que es donde se pierden las horas de verdad).

Tres reglas que hay que tener presentes al leerlo:

- **El plan es el de hoy, proyectado hacia atrás**: en PostgreSQL no hay planificación anterior al 3 de septiembre. Se dice en la cabecera del Excel para que nadie lo lea como una foto histórica.
- Solo entra quien tiene plaza y a quien le toca lunes. Los fijos de un coche que descansa L-M no salen nunca un lunes: fuera del reporte, "siempre son los mismos".
- **Un lunes anterior a su fecha de alta no es exigible**: quien entró el martes pasado tiene un solo lunes que contar.

## Ver también

[[Control]] · [[Control En directo]] · [[Control Alertas]] · [[Jornada y turnos]] · [[BOLT]] · [[Mapon]] · [[Base de datos]] · [[Glosario]]
