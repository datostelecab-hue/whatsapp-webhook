---
tags: [modulo, control, trafico, operaciones, llamadas]
aliases: [Control de tráfico, Puesto de tráfico]
---

# Control

Control es el puesto de tráfico del ERP: quién tenía que salir, quién salió, a quién se llamó y qué contestó. Vive en `modules/Control/` y su cabecera lo resume sin adornos — "lo que pasa ahora mismo, las llamadas de la mañana, las alertas de franja, las justificaciones y el parte del día siguiente" (`modules/Control/LEEME.md`).

No es un módulo de consulta: existe para decidir a quién se llama en los próximos diez minutos.

## Las pantallas y por dónde se entra

| Ruta | Qué es | Vista |
|---|---|---|
| `/control` | el cockpit [[Control En directo|En directo]] | `modules/Control/vistas/controlDirecto.ejs` |
| `/control/campanas` | las tres pasadas de llamadas del turno | `controlCampanas.ejs` / `controlCampanasInforme.ejs` |
| `/control/historico` | qué pasó ese día y qué se hizo (también los «No saldrá» por motivo y las trazas por Slack); con el Excel y el [[Informe de salidas|informe de salidas en PDF]] por turno | `controlHistorico.ejs` |
| `/control/citas-taller` | [[Citas del taller|las citas del taller]]: quién lleva el coche, si se le avisó y qué contestó; aquí se apunta la llamada para confirmarla | `controlCitasTaller.ejs` |
| `/control/incorporaciones` | [[Proximas incorporaciones|quién entra mañana]], nuevo o de vacaciones: llamarle, mandarle sus turnos y explicarle el bot con un guion | `controlIncorporaciones.ejs` |
| `/control/km` | km conectado vs desconectado | `kmTraza.ejs` |
| `/control/reportes` | [[Control Reportes|solo descargables]] | `reportes.ejs` |
| `/alertas` | [[Control Alertas|qué se vigila y a quién se avisa]] | `alertas.ejs` |
| `/callcenter` | registro de llamadas y su cuadro de mando | `callCenter.ejs` |
| `/justificantes` | la cola de aprobación de las J | `justificantes.ejs` |
| `/flota-viva/api/…` | las APIs que consume el cockpit (sin pantalla) | — |

**En directo, el Histórico y el Call Center son para las dos sedes.** Barcelona los tiene en `/barcelona/control`, `/barcelona/control/historico` y `/barcelona/callcenter`, con las mismas vistas y las mismas llaves. Ver [[#El Histórico y el Call Center, para las dos sedes (22/12/2026)]].

**Cumpleaños** (15/10/2026): en En directo, la fila de quien cumple hoy va en azul con «Cumple hoy», y si tiene una alerta sin atender late en azul en vez de en rojo. Ver [[Cumpleanos]].

**Copiar el nombre, el teléfono y la matrícula** (15/10/2026). Camilo: *«en control necesito que los nombres se puedan copiar directamente, el teléfono y la matrícula … control no deja, abre directamente las observaciones del conductor, déjales el cuadrito de pegado al lado»*. En En directo cada fila se abre al pulsarla y no deja seleccionar el texto, así que al lado de cada dato hay un botón pequeño que lo copia (`Copiar.boton`, pieza de la casa en `public/assets/js/copiar.js`). Copia el teléfono en sus 9 cifras. Vale igual para las filas de los NN. Al copiar, el botón enseña un visto un momento y la fila no se abre.

La sub-navegación de las pestañas está en `modules/Control/vistas/partials/control-nav.ejs`, y lleva Justificantes dentro aunque cuelgue de otra URL: "quien rechaza una J es quien está mirando el directo".

**Flota viva ya no es una pantalla.** Sus dos vistas se retiraron el 11/09/2026 porque contaban un sistema de alertas de vehículo apagado desde el 08/09 y enseñaban una foto fija de un día que no era hoy. `modules/Control/flota.controller.js` redirige `/flota-viva` a `/control` y `/flota-viva/partes` a `/control/historico`, y lo hace con un **302 a propósito**: un 301 se cachea en el navegador para siempre y ata las manos si mañana hay que reutilizar la URL. Ver [[Flota viva]].

## Cómo se reparte el trabajo

```
control.controller.js       HTTP del cockpit. No decide nada.
control.service.js          la jornada, el orden de cada cosa, los descargables
cockpit.service.js          "En directo": el plan fundido con la realidad
campanas.service.js         las tres pasadas y sus ventanas
historico.service.js        el parte de un día · historico.repo.js  su SQL
panel.service.js            incidencias del coche y su gestión
alertas.controller/service/repo.js      /alertas
callcenter.controller/service/repo.js   /callcenter
justificantes.controller/service.js     /justificantes
reporteHoras.service.js     el reporte del día con bandas · reporteHoras.repo.js
asistencia.repo.js · auditoriaLunes.repo.js · reporteTurnos.service.js
*.excel.js  *.pdf.js        los descargables
```

**El controlador no decide nada.** `modules/Control/control.controller.js` lo dice en su cabecera y se cumple: no sabe qué jornada es, ni qué vista le toca a cada rol, ni cómo se llama un fichero de descarga. Todo eso vive en `modules/Control/control.service.js` — incluso el catálogo de motivos de llamada, que se sirve desde el servidor porque "la misma lista la usan el cockpit, las campañas y el histórico, y tres copias en tres `.ejs` se desincronizan al primer motivo nuevo". Ver [[Reglas de la casa]].

**Desde fuera del módulo se entra por un `.service`, nunca por un `.repo`.** Ejemplo vivo: el historial completo de llamadas de una persona se sirve desde `/control/api/historial-llamadas/:id` y no desde `/callcenter`, y no por capricho — es para que el permiso sea el de esta pantalla: quien lleva el Histórico tiene que poder abrir el historial de alguien sin que le den además el módulo de Call Center entero.

**Tres ficheros que no eran lo que decían.** La mudanza a `modules/Control/` no arregló infracciones de capas: las hizo desaparecer poniéndole a cada fichero el nombre de lo que hace.

- `repo/campanas` no tenía una sola consulta: pide el cockpit, las llamadas y las J y reparte en colas. Eso es negocio → `campanas.service.js`.
- `repo/historicoControl` mezclaba las dos cosas: dos consultas y un `parte()` que cruza cuatro fuentes. Se partió en `historico.service.js` + `historico.repo.js`.
- `services/flotaViva/rutas` y `franjas` no eran servicios de dominio sino repositorios (16 y 12 consultas sobre las tablas `fv_*`). El comprobador los acusaba por vivir en `services/`; ahora `scripts/comprobar-capas.js` lleva una lista escrita a mano, `CAPA_DECLARADA`, que declara qué es cada uno.

De 15 infracciones iniciales quedan 2, y ninguna es de Control.

## Permisos

Las claves de permiso son prefijos de ruta y **manda el prefijo más largo** (`services/permisos.js`):

- `/control` — En directo (y Campañas, por la tabla de alias)
- `/control/historico`, `/control/km`, `/control/reportes` — submódulos con llave propia
- `/callcenter`, `/alertas`, `/justificantes` — módulos aparte
- `/alertas/config` — **`manual`**: nace apagado hasta para quien lleva el catálogo entero y se reparte usuario a usuario

Hay una tabla `RUTA_A_CLAVE` que existe por un fallo real: `/control/reporte/excel` no casa por prefijo con `/control/reportes`, así que caía en `/control`. Resultado: quien solo tenía "Reportes de control" abría la pestaña y cada botón le daba 403, y quien tenía "En directo" sin Reportes se descargaba todo igualmente. Ahí están mapeadas las descargas, `/control/api/km-*` → `/control/km`, las llamadas y trazos → `/control/historico`, y `/flota-viva` → `/control` (sin esa línea las APIs del cockpit quedarían sin dueño en el catálogo, o sea, abiertas a cualquiera con sesión).

Los **backfills** de `/flota-viva/api/*` piden rol de desarrollador o superadmin, y eso se comprueba en el controlador (`soloDev`) porque es autorización, no negocio. Si el rango es largo se van a segundo plano: un mes son minutos y el HTTP se corta a la mitad. Todos son idempotentes. Ver [[Usuarios y permisos|Permisos]].

## Las reglas del módulo

**Todo va por JORNADA OPERATIVA (05→05), no por fecha de calendario.** El mismo día para el plan, la actividad, las llamadas y las J. Cuando no lo era, entre las 00:00 y las 05:00 se pintaban los badges del lunes sobre el plan del martes y dos operadores llamaban al mismo conductor. La jornada la dice `services/repo/llamadas.diaOperativoHoy()` y es la única. Ver [[Jornada y turnos]].

**El Call Center y el chat de WhatsApp se enlazan** (07/10/2026, [[WhatsApp chat]]). `/callcenter?conductor=<id>` abre directamente la historia de esa persona; desde esa historia, el botón «WhatsApp» lleva a su conversación (solo a quien tiene la llave `/whatsapp`). Y al abrir el chat de un conductor, sus llamadas salen entre los mensajes, leídas de `historiaConductor` (solo a quien tiene `/callcenter`).

**La llamada se escribe UNA vez**, en `llamada_seguimiento`. Hasta `db/131-call-center-una-sola-historia.sql` se copiaba además al Call Center con la clasificación clavada en el código, así que allí una avería en ruta y un conductor que no coge el teléfono entraban como la misma cosa. Ahora el Call Center **lee** estas llamadas y las clasifica por su tipo y su caso (`DESDE_CONTROL` en `modules/Control/callcenter.service.js`): una copia envejece, una lectura no puede.

**El informe de salidas en PDF es de un turno y de un día** (15/10/2026, [[Informe de salidas]]): una hoja para dirección con los mismos datos que la pantalla. Se puede sacar con el turno en marcha para ver cómo va. Si no se pudo leer la actividad de BOLT, no se genera: diría «salieron 0».

**El informe del histórico se camina, no se resta.** Tope de 7 días, porque cada día recalcula el cockpit entero contra el núcleo (unos 5 s) y un mes de una sentada serían dos minutos y medio de petición colgada. Y el calendario se recorre día a día (`diaSiguiente()`) porque el día del cambio de hora tiene 23 o 25 y restar bloques de 24 se salta una jornada. Los partes se piden **de uno en uno**: cada uno ya paraleliza sus consultas por dentro y siete a la vez ahogan el pool.

**Campañas son dos vistas de la misma cosa.** El gestor ve la operativa (a quién llamar); admin y desarrollador entran al informe (cómo va el día). Quién ve qué es una regla y vive en `control.service.vistaDeCampanas()`, no en la plantilla. Las tres pasadas tienen ventana propia (`modules/Control/campanas.service.js`): día 10-11, 11-12, 12→17; noche 18-19, 19-20, 20→05. Las ventanas abren y cierran pero **no bloquean botones**: dicen cuál es la campaña activa, y si alguien quiere adelantar una llamada es su criterio.

**La −J y la auditoría (30/10/2026)**: /justificantes tiene la pestaña «−J · Perjuicios» y el historial de cada J y −J; editar una J aprobada la devuelve a pendiente y anular pide el porqué. Ver [[Menos J]].

**Las justificaciones de KM (18/11/2026, db/268)**: /justificantes tiene también la pestaña «KM · Banco de KM». Son los km fuera de BOLT de un conductor y un día que no cuentan en su [[Banco de KM]]: las apunta Control (aquí o en la ficha del banco) y las aprueba quien tiene la llave `/justificantes/km`, con su número en el menú. Ver [[Banco de KM]].

### Las dos aprobaciones de las J (18/12/2026, db/334)

Camilo: *«todas las justificaciones que haga Gabriel, Gabriela y Karen (…) que pasen para justificar a Ángel. Desde bitácora, desde control, da igual (…) Luego de que Ángel las apruebe, toca reaprobar por encima de él»*. El reparto, en el [[Historial de decisiones]].

**Las dos aprobaciones:**
- **La primera** es la de siempre (`aprobado_at`). Con ella la J **cuenta** en la bitácora, en la nómina y en el portal: nada de eso cambió. La da quien tiene la función «Aprueba las J de <tipo>» en [[Organizacion|Organización]] (`j_trafico`, `j_bolt`, `j_companero`, `j_taller`, `j_rrhh`). Hoy las cinco son del jefe de control (Ángel), dadas a mano porque Lorenzo comparte su puesto.
- **La reaprobación** (`reaprobado_at`) es la de encima: confirma la J o la rechaza, y rechazada sale de la bitácora y de la nómina. La de Tráfico, BOLT, Por compañero y Taller es de `j_reaprueba` (los puestos de Ignacio y William); la de RR. HH., de `j_reaprueba_rrhh` (el de Diana). Solo se reaprueban las J del **01/12/2026 en adelante** (`REAPROBAR_DESDE`); las de antes, no.

**Las reglas:**
- **La de quien la aprueba nace aprobada**, desde la bitácora, Control, Ausencias o el asistente. Si la edita, también. Si la edita otra persona y cambia algo, vuelve a empezar.
- **Quien reaprueba puede aprobar directamente**: aprobar (o poner) una J de un tipo que reaprueba la deja aprobada y reaprobada.
- **Rechazar**: una pendiente la rechaza quien la aprueba; una ya aprobada, solo quien la reaprueba.
- **La llave `/justificantes`** ya solo dice quién entra en la pantalla. Cada uno ve los botones de lo suyo y el servidor lo vuelve a mirar (403). Ni el superadmin ni el desarrollador aprueban por su rol: una función se mira en la persona.

**En la pantalla:**
- Una pestaña nueva, **«Por reaprobar»**, entre Presuntas y Aprobadas. «Aprobadas» son ya las que no esperan a nadie.
- Cada fila dice quién la aprobó y quién la reaprobó, o que está «a la espera de la reaprobación».
- El menú lleva un número con las J que le esperan a cada uno (`justificantes.j`).
- El asistente de IA hace lo mismo: `j_por_aprobar` con estado «reaprobar» y `resolver_j` con la decisión «reaprobar».

**Dónde vive:**
- `services/aprobacionJ.js` decide quién puede qué y pone la J con las aprobaciones de quien la pone. Por él pasan la bitácora, Control, Ausencias y /justificantes.
- La base, en `services/repo/justificantes.js`.
- El libro de las J (db/228) apunta la acción «Reaprobada».
- Test: `test/justificantes-dos-aprobaciones.test.js`.

**Una J pendiente es presunta.** Cuenta como hora presunta (azul) hasta que alguien la mira; la aprobada es la única que entra en bitácora y en nómina; la rechazada es una alerta para volver a llamar. Una J rechazada tiene **dos finales** —rehacerla o cerrarla— porque sin ellos el caso se quedaba abierto para siempre: la alerta pedía llamar y no había forma de decir que ya se había llamado (`modules/Control/justificantes.service.js`).

**La asistencia llega hasta ayer.** La jornada de hoy no ha terminado y quien entra a las 17:00 aún no ha faltado a nada.

**La auditoría de los lunes no tiene botón, a propósito.** Se pidió como un vistazo puntual, no como un reporte semanal: se baja por URL (`/control/auditoria-lunes/excel?lunes=8`, máximo 12).

## El Histórico y el Call Center, para las dos sedes (22/12/2026)

Como En directo ([[Control En directo#Una pantalla para las dos sedes (21/12/2026)]]): una sola pantalla y una sola cuenta, y cada sede pone sus datos. Madrid no manda nada nuevo, los valores por defecto son los de siempre y sale igual que antes. La única diferencia es un arreglo del mismo día: la «Primera conexión» salía como un instante en UTC (`2026-12-10T06:41:00.000Z`, y en el Excel, como una fecha) y ahora es la hora de Madrid, en la pantalla, el Excel y el PDF.

**El Histórico.** El parte se partió en leer y armar (`historico.service.js`):
- `armar` hace la cuenta con lo ya leído, y es la misma para las dos sedes.
- `parte(dia)` es Madrid: lee el cockpit, sus llamadas, las J y las alertas de franja, y arma.
- `parteDeSede(dia, { sede, directo, puede })` es otra sede. `directo(dia)` le da su «En directo» de ese día, con el contrato del cockpit; las llamadas se leen con su sede (`historico.repo.llamadasDelDia(dia, { sede })`); y `puede` dice lo que no tiene.
- **Se entra por `control.service`**: `historico`, `historicoExcel` y `historicoPdf` aceptan esas opciones como último parámetro. Sin ellas, Madrid.
- El parte de otra sede lleva `sede`, `sedeNombre` y `puede`, y la pantalla, el Excel y el PDF quitan lo que no hay en vez de pintar ceros. El de Madrid no lleva ninguno de los tres.
- Una fila **`sinFicha`** (una cuenta de BOLT sin ficha, solo en Barcelona) cuenta como persona del plan, pero no como alerta sin atender. Cada tipo de alerta trae cuántas son de esas (`alertas[].sinFicha`), y la pantalla, el Excel y el PDF las restan de lo pendiente.
- **En otra sede, una fila por persona y turno**: quien tiene plaza de día y de noche sale dos veces, y cada llamada va a la fila de su turno. En Madrid, una por persona, con la de TodoTurno mandando.

**El Call Center** (`callcenter.service.js`):
- `llamadasEntre`, `panelDelPeriodo` y `porConductor` reciben `{ sede }`. Sin ella, Madrid con sus dos fuentes; con otra sede, solo las de su Control. `llamada_cc` no tiene sede: es de Madrid.
- `paraLaPantalla({ sede })` da la `base`, el nombre de la sede y `puede.registrar`. Sin registrar no se pintan el formulario, los pendientes, el cierre medio ni los filtros de fuente y estado.
- La historia de una persona (`historiaConductor`) no se filtra por sede.

**Las pantallas** (`controlHistorico` y `callCenter`) piden todo a su `base` y apagan con `puede` lo que la sede no tiene. Lo de Barcelona, en [[Barcelona#Control (`/barcelona/control`, 21/12/2026)]] y [[Barcelona#Call Center (`/barcelona/callcenter`, 22/12/2026)]].

## El núcleo está fuera, y por qué

`services/flotaViva/` es el **núcleo de la ingesta**: `fv_tramo`, `fv_ruta`, las franjas y las fuentes de [[BOLT]] y [[Mapon]]. Lo leen también Nóminas, Visibilidad, Bitácora, Sanciones e Inicio. Meterlo dentro de Control obligaría a media casa a entrar por la puerta de este módulo.

Lo que **sí** entró es lo que solo usaba Control: el cockpit (`directo.js`, 940 líneas sin una sola consulta → `cockpit.service.js`) y las incidencias del coche y su gestión (`panel.js` → `panel.service.js`).

Lo que se quedó fuera y no por descuido: `services/repo/llamadas` y `services/repo/justificantes` los leen también Bitácora, Calificación y Rendimiento. Un repositorio puede llamar a otro repositorio; si entraran aquí, esos tres estarían entrando al repositorio de otro módulo. `services/auditoriaPdf` tampoco entra: lo comparte con Operaciones.

## Lo que aún no está bien

**Dos pools sobre una sola base.** `FLOTA_VIVA_DB_URL` (variable de entorno) nació apuntando a otra base, pero hoy seis repositorios leen `fv_*` por el pool principal contra la misma base. El cockpit **no hace JOIN en SQL** entre los dos mundos precisamente por eso: pide cada fuente a su pool y las cruza en JS por matrícula normalizada, que es lo único que comparten, "así funciona apunten donde apunten las dos". Conviene colapsarlos antes de que alguien dé por hecho que son bases distintas. Ver [[Base de datos]].

**`panel.service.js` lleva 17 consultas dentro.** Es un servicio con su SQL pegado. Se movió primero y se parte después: mover y partir a la vez es como se pierde una ruta sin enterarse.

**El LEEME va un paso por detrás en un punto.** `modules/Control/LEEME.md` dice que el Call Center sigue sobre hojas; el código ya no: `modules/Control/callcenter.repo.js` escribe en la tabla `llamada_cc` de PostgreSQL desde `db/131`. Lo que sí sigue siendo cierto es que su lógica (catálogo, KPIs, clasificación) es de Control y no la usa nadie más.

## Ver también

[[Control En directo]] · [[Control Reportes]] · [[Control Alertas]] · [[Control Coches sin cuadrante]] · [[Citas del taller]] · [[Informe de salidas]] · [[Barcelona]] · [[Flota viva]] · [[Jornada y turnos]] · [[Usuarios y permisos|Permisos]] · [[Glosario]]
