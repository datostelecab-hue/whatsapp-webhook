---
tags: [portal, conductores, acceso, turnos, calificacion]
aliases: [Portal, conductorestelecab.es, Ficha del conductor]
---

# Portal de conductores

Lo que cada conductor ve de sí mismo desde su móvil, en **conductorestelecab.es**. Lo autorizaron el 19/10/2026, con dominio propio. Camilo: *«la idea es que todavía no vean sus horas, solo turnos y la puntuación que llevan semana tras semana»*.

Vive en `modules/Portal/`. Se prueba en el [[Entorno de pruebas local]] antes de subirlo.

## Otro sitio, el mismo servidor

El portal **no es una sección del ERP**: tiene su propio dominio, sus cookies, su sesión, su hoja de estilos y sus pantallas. Lo sirve el mismo servidor de Render, que decide por el dominio de cada petición:

- `porDominio` va en `app.js` **antes que todo lo del ERP**, incluida su sesión. Si la petición es de un dominio del portal (`PORTAL_HOSTS`), se queda allí: con su página, su 404 o su error. **Nunca llega a una pantalla del ERP.** Sin haber entrado, cualquier dirección manda a `/entrar`.
- Por el dominio del ERP no se llega al portal: `/turnos` o `/entrar` piden el login del ERP.

`PORTAL_HOSTS` vale por omisión `conductorestelecab.es`, `www.conductorestelecab.es` y `conductorestelecab.localhost` (el del entorno local).

## El acceso, sin contraseñas

*«El login es con su DNI y el sistema le enviará un código de verificación al email que fue dado de alta.»*

1. **El DNI o NIE.** Se limpia (sin puntos, guiones ni espacios, en mayúsculas) y se busca entre quien tiene un contrato abierto o que empieza más adelante: el que entra el lunes ya quiere ver sus turnos.
2. **El código.** Seis cifras al email de su ficha, que caducan a los **10 minutos**, admiten **5 intentos** y sirven **una vez**. Pedir otro anula el anterior. En la base solo se guarda su huella (HMAC), nunca el código. La pantalla dice a qué correo fue, tapado (`da•••@telecab.es`, `ocultarEmail`), y debajo, desde el 26/10/2026 (Camilo): *«Si no reconoces este correo, comunícate con RRHH para confirmarlo»*. Así, quien tiene un email viejo o equivocado en su ficha se da cuenta de por qué no le llega.
3. **La sesión.** **No caduca** (desde el 20/11/2026, Camilo: *«que la sesión nunca expire, una vez que haya iniciado sesión, ya no se cierra a menos de que él apriete en salir»*; antes, 30 días desde la última vez que entraba). En la base dura cien años y se renueva con el uso; la cookie, como el navegador no la deja pasar de unos 400 días, se vuelve a poner en cada visita: mientras abra el portal una vez al año, no se le cierra nunca. En la cookie va un testigo aleatorio y en la base su huella (`portal_sesion`). Por eso se puede cerrar desde el servidor: al pulsar «Salir» y, sobre todo, al darle de baja, porque una sesión solo vale mientras la persona puede entrar.

Lo que **no** se dice: si un DNI está o no en la casa. A quien no se encuentra, a quien no tiene email y a quien no tiene contrato se le contesta lo mismo: *«No podemos mandarte el código con ese DNI. Habla con RRHH para que revisen tu DNI y tu email»*. Así el formulario no sirve para averiguar quién trabaja aquí.

**Los límites:** 3 códigos por persona y 10 por IP cada 15 minutos, y 30 búsquedas de DNI por IP y hora (estas, en memoria, porque un DNI que no existe no deja código).

El correo sale por el «Correo para procesos» de siempre ([[Correo]]). El asunto lleva el código, para que se vea en el aviso del móvil.

> [!warning] Sin email no hay acceso
> El 19/10/2026, de 216 conductores de alta, **51 no tenían email** (47 de la ETT) y **23 no tenían DNI**. Esos no pueden entrar hasta que RRHH los complete. Ver [[Estado y pendientes]].

## Lo que ve

**Inicio**: su próximo turno (cuándo, día o noche, el coche, de quién lo recibe y a quién se lo entrega, con el teléfono para llamar) y su última nota, con cuánto ha cambiado respecto a la semana anterior.

**Tu mes, del 26 al 25 y a mes en curso** (02/12/2026; antes, del 1 al último y a mes vencido). Camilo: *«tenemos que editar la fecha de facturación, que no sea del 1 al 30, sino del 26 al 25. De ahora en adelante, las variables se van a pagar a mes en curso, entonces ellos tienen que ver cuánto llevan en su facturación del 26 al 25 y además las propinas y peajes. También su plus de nocturnidad. Las horas justificadas con su respectiva revisión»*.

- **El periodo** es el de la nómina base: del 26 del mes anterior al 25 del mes de pago, y se cobra en la nómina de ese mes. El día 26 empieza el siguiente (`nominas.periodoDeVariables`). Hoy, 02/12/2026: del 26/11 al 25/12, en la nómina de diciembre.
- **Los números son la fila de la nómina, no otra copia**: `calcular` con la ventana del periodo, hasta hoy, y **solo esa persona** (`nominas.variablesDe`; `calcular` acepta `conductorId` y filtra las mismas consultas). Probado: su fila es idéntica a la de la nómina de todos.
- **En la portada**, la tarjeta «Tu facturación del 26/11 al 25/12» (la ETT, «Tus propinas y peajes…») lleva a **`/mes`**. Enseña:
  - la barra: la facturación neta contra **el umbral del MBO FAS de su jornada** (`nominas.umbralFASDe`: 40 h → 4.750 €, 32 h → 3.750 €; se cambia en [[Nominas]]);
  - propinas, peajes y nocturnidad;
  - las horas justificadas que cuentan y cuántas J hay en revisión;
  - «Va a mes en curso: se cobra en la nómina de diciembre».
- **`/mes`, «Tu mes»**:
  - **Facturación**, con la barra.
  - **Propinas, peajes y nocturnidad.** La nocturnidad (22:00–06:00) va en euros y en horas, con **el recorte del 75 %** de la nómina. Si se le quitan horas nocturnas de espera, se dice cuántas y por qué.
  - **Horas justificadas, con su revisión** (`portal.repo.justificantesDe`): una J por día, la viva o, si no hay, la última rechazada. Cada una lleva su área (Tráfico, RR. HH., BOLT, Taller, Por un compañero), sus horas y su estado:
    - **Aprobada**;
    - **En revisión**: cuenta cuando se aprueba;
    - **No aprobada**, con el motivo del rechazo y «Llamar a Tráfico»;
    - **No cuenta** si ese día tenía vacaciones, permiso o baja, como en la nómina.

    Arriba, las horas que cuentan (las de su fila). La observación de la J no sale: es de la oficina.
- **La ETT** no ve la barra (el MBO es solo de plantilla propia), y la nocturnidad la ve en horas: su plus se lo paga la agencia, con su tarifa. Sí ve propinas, peajes y sus J.
- **El mes pasado, y solo ese** (28/12/2026). Camilo: *«en la nómina del portal de conductores, que se pueda ver la del mes pasado, pero solo un mes anterior»*. Arriba de «Tu mes», dos botones: **Mes pasado** (`/mes/pasado`) y **Este mes** (`/mes`), cada uno con sus fechas.
  - Es la misma página con el periodo de antes entero (`nominas.periodoPasado`): «Tu nómina de diciembre», su facturación, propinas, peajes, nocturnidad y sus J de esas fechas.
  - **Es la cifra de Nóminas**, no otra: comprobado en la copia local contra `nominaBase`, persona a persona (noviembre y diciembre, todas iguales). Si ese mes está congelado, sale lo congelado.
  - En bruto y sin descuentos: la página lo dice y remite al recibo de la gestoría.
  - A quien entró después del periodo no se le ofrece. Quien entonces era de ETT lo ve como ETT, sin nómina.
- Rendimiento, en producción (solo lectura): cada consulta de una persona tarda de 30 a 100 ms desde fuera de Render.

**Tus vacaciones** (`/vacaciones`, 02/12/2026). Camilo: *«Las vacaciones con el simulador de vacaciones y el número de días que llevan generadas desde su fecha de alta»*. La tarjeta «Tus vacaciones» de la portada lleva aquí (`portal.service.vacacionesPagina`, sobre `vacaciones.service.ficha` y `simular`, los de [[Vacaciones]]):

- **Te quedan N días**, con lo generado, lo de festivos y lo disfrutado, y lo programado si lo hay. Lo generado se cuenta desde su alta, o desde el 01/01/2026 si entró antes, y se dice con la regla en palabras.
- **El simulador**, sin JavaScript (un formulario normal):
  - pone el primer y el último día (desde hoy) y **los dos días que libra**, como en la ficha del ERP (db/233), con los de su cuadrante ya marcados;
  - sale lo que gastaría, lo que le quedaría y el calendario mes a mes: gasta, libra, festivo, ya puesto.
  - Solo simula: no pide nada.
- **Lo que ha pedido**, con su estado y el motivo si no se aprobó.
- **La ETT**: «Tus vacaciones te las da la agencia».
- La Ayuda tiene un apartado nuevo, «Tu mes y tus vacaciones». Pruebas: `test/portal-mes.test.js`; comprobador, `scripts/comprobar-portal.js`.

**Efectivo** (19/10/2026): lo que tiene por entregar, en la portada, y una pestaña con todo su histórico desde junio, quincena a quincena. Cada quincena enseña lo que traía de antes, lo que cobró en efectivo según BOLT, cada entrega con su fecha y lo que le quedó. Arriba, lo cobrado, lo entregado y el cambio o las devoluciones que se le dieron, que con lo de antes suman el pendiente. Sale de la ficha de Recaudación tal cual (`recaudacion.extractoDe`), sin notas internas ni anulados; ver [[Administracion#Lo que ve el conductor en su portal (19/10/2026)]]. La ETT también lo ve: el efectivo es de todos.

**En dos columnas desde el 20/11/2026** (Camilo: *«un desglose más de ingresos y egresos: en una columna lo que ha recibido durante los meses y en otra las veces que ha venido a dejar dinero, algo más limpio y no tan complicado para ellos»*). Arriba, **Por entregar** en grande y la cuenta debajo (**Recibiste − Entregaste**; si traía algo de antes de junio, se dice). Debajo, dos columnas: **Recibiste**, una fila por mes con lo cobrado en efectivo en BOLT (con la corrección de la oficina, si la hubo) más el dinero que se le dio (cambio, devoluciones), y **Entregaste**, una fila por cada vez que dejó dinero (en mano, de su nómina, transferencia con su ID, gasto devuelto). Se quitó el desplegable por quincenas con «+» y «−». Lo agrupa `portal.service.efectivo` (`enDosColumnas`) sobre el mismo extracto: las cifras siguen siendo las de la ventanilla, al céntimo. Prueba: `test/portal-efectivo.test.js`.

**Turnos**: de hoy a 7 días, lo mismo que le contesta el bot a «Ver mis turnos». Sale de `cobertura.service.proximosDe`, que guarda un minuto la ventana de toda la flota, porque es la misma para todos. Si hay un evento en marcha, se avisa de que esos días los turnos son temporales. Cuando recibe el coche y se lo devuelve a la misma persona en relevo directo (las parejas fijas), se dice en una línea: *«Compartes el coche con…»*.

**Puntuación**: la nota de cada semana, que es la de [[Calificacion de conductores#La puntuación de cada semana, para el portal de conductores (19/10/2026, db/210)|la puntuación semanal sellada]]:

- la última, con sus tres partes **en puntos**: horas, utilización y velocidad, más los excesos que le cuentan (ya se le avisaron por WhatsApp);
- una barra por semana, desde septiembre; debajo de cada una, el día de su lunes, y el mes solo en la primera y cuando cambia (01/12/2026: con «12/10» las diez fechas no cabían en un móvil y se cortaban; `formato.pieRacha`, prueba en `test/portal-racha.test.js`);
- las anteriores, plegadas;
- y cómo se calcula.

**Ni horas ni porcentajes**: el promedio y la utilización se quedan en el ERP.

## Los códigos, a un solo buzón mientras se prueba (20/11/2026)

**Apagado el mismo 20/11/2026**, ya probado: *«Desactiva lo del correo para mí, que vaya al correo de la persona del DNI/NIE que pide el código»*. Cada código vuelve al email de su ficha, sin copia, y quien no tiene email no recibe código (como antes). Lo de abajo queda para volver a probar: se enciende con `PORTAL_CODIGOS_A` en Render.

Camilo: *«Por el momento, quema mi correo para que todos los códigos de inicio de sesión me lleguen a mí en datostelecab@gmail.com para probar en producción, me han dicho que por el momento ellos no van a usarlo hasta que lo tengamos listo al 100%»* y *«con copia a Ignacio por cada correo»*.

- **Todo código va a datostelecab@gmail.com**, sea de quien sea (también de quien no tiene email en su ficha), **con copia a Ignacio**. El asunto dice de qué ficha es: «[Portal en pruebas] Código de Juan Carlos Pérez (ficha 7): 123456». La pantalla enseña el buzón al que ha ido de verdad (da•••@gmail.com).
- La dirección de la copia **no está en el código** (el repositorio es público): va en la variable **`PORTAL_CODIGOS_CC`** de Render, con la que dio Camilo; sin ella, el email del usuario de Ignacio (el 1), leído al mandar cada código (`copiaDePruebas`). `services/correo.enviarCorreo` admite ahora `cc`.
- **Encenderlo**: `PORTAL_CODIGOS_A` con el buzón en Render (y `PORTAL_CODIGOS_CC` para la copia). Sin ella, cada código va al email de su ficha y sin copia. El comprobador (`scripts/comprobar-portal.js`) prueba el envío normal; `test/portal-codigos.test.js`, el de pruebas.

## El aspecto

**La V3 y siempre en claro** (20/11/2026, Camilo: *«aplica el rediseño, no quiero que lo vean oscuro»*). Los colores del tema claro de la V3 del ERP ([[Identidad visual]]): azul vivo sobre blanco y gris muy claro, estados saturados, esquinas de 12–16 px, el botón principal con la sombra de su color, lo elegido de la barra teñido, **Plus Jakarta Sans**. Ya **no sigue el modo oscuro del móvil** (antes lo decidía el teléfono, y quien lo tenía en oscuro lo veía negro): `color-scheme: light` y un solo `theme-color`. Sigue en una hoja propia y pequeña (`public/assets/css/portal.css`), **sin Tailwind**: se abre desde el móvil, a veces con poca cobertura. Las letras: A en el acento, B neutra, C en ámbar, D en rojo.

**El acceso, rediseñado** (20/11/2026, Camilo: *«haz mejor el login, qué soso»*): arriba, a sangre, la foto del Corolla de noche en Madrid (la del acceso del ERP, `public/assets/acceso/portada-900.webp`, 69 KB) con la marca en blanco y el titular «Tu Telecab, en el móvil»; encima del final de la foto, la tarjeta con los dos pasos (1 Tu DNI → 2 El código) y el formulario; debajo, lo que hay dentro (turnos, coche, efectivo y nota). Sin la cabecera de siempre (el armazón la quita cuando la página trae `paso`). Sin animación de entrada: con la página en segundo plano se quedaba invisible.

## Mi coche: vincular, puertas y desvincular (20/11/2026)

Camilo: *«Créales el módulo de vincular coche, ahí podrán abrir y cerrar coches, solo luego de vincularse, sino no. Es empezar a migrar el ciclo de motor sacándolo de WhatsApp y dejándolo en su app»*.

- **Pestaña «Coche»** (`/coche`, entre Inicio y Turnos). Sin coche: escribe la **matrícula** y «Vincular coche» (se desbloquea el motor). Con coche: la matrícula como una placa, desde cuándo, **Abrir puertas** / **Cerrar puertas** y **Desvincular vehículo** (bloquea el motor; pide confirmación).
- **Las puertas, solo del suyo**: el coche que tiene vinculado o, desde el 28/12/2026, **el que acaba de dejar**, hasta que lo vincule otro (abajo).
- **No hay una segunda lógica del coche**: `modules/Portal/portal.coche.js` llama a las MISMAS funciones que el bot (`fichaje.iniciar`, `fichaje.estado`, `fichaje.terminar`, `puertasBot.ejecutar`) con el **teléfono vigente de su ficha** (`conductor_telefono`), que es como el bot sabe quién es. Así vincular aquí y desvincular por WhatsApp (o al revés) es el mismo coche, y las reglas del motor no se duplican: nunca cortar con el contacto puesto ni en marcha (no deja desvincular y lo dice), las órdenes de un coche en fila, el coche que pasa de manos (a quien lo tenía se le avisa por WhatsApp, `fichajeBot.avisarAlQueEntrega`), Mapon caído…
- Sin teléfono en la ficha, o sin el uso de coches, se le dice y no se toca nada. Palabras del bot desde el 13/11: «vincular», nunca «turno» ni «fichar».
- **Formularios normales** (sin JavaScript en el móvil): cada acción vuelve a la página del coche con lo que ha pasado arriba, en verde, ámbar o rojo.
- **Lo que aún se queda en WhatsApp**: los avisos (la pregunta de las 14 h, el coche que pasa de manos). «Entregar coche», «No tengo yo el coche» y el código de lavado pasaron al portal el 26/11/2026 (abajo). Pruebas: `test/portal-coche.test.js`.

## Las puertas, también después de desvincular (28/12/2026)

Al desvincular desaparecían «Abrir puertas» y «Cerrar puertas»: a quien se le quedaba el coche abierto le tocaba llamar a Tráfico para que lo cerrara a distancia. Camilo: *«dejar la opción de abrir y cerrar siempre disponible para los conductores»*.

- **Los botones se quedan** en «El coche que has dejado», sin límite de tiempo, **hasta que ese coche lo vincule otro** (`fichaje.ultimoCoche`: su último turno, si nadie lo ha cogido después).
- **No salen** a quien dijo «No tengo yo el coche»: el coche no lo tiene él.
- **En marcha no se manda nada** (`fichaje.vaEnMarcha`): sin nadie vinculado, lo lleva alguien que no lo ha vinculado. Si Mapon no lo sabe, la orden sale.
- **El motor no cambia**: sigue bloqueado hasta que alguien lo vincule. Abrir las puertas no deja arrancar.
- Cada orden queda en `puerta_comando` con quién la dio, como siempre.
- **Antes de vincular el coche de hoy no se abre**: vincularlo es lo que dice quién lo tiene.

## Mi coche: entregar, «no tengo yo el coche» y el lavado (26/11/2026)

Camilo eligió pasar al portal las tres cosas que se quedaban en WhatsApp. Las mismas funciones que el bot, sin una segunda lógica del coche:

- **«Voy a entregar el coche»** (con el coche vinculado, debajo de las puertas): `fichaje.marcarRelevo`. Se anota el momento; desde ahí se cuentan los km hasta que el compañero lo vincule, y entonces a él se le desvincula solo. Ya anotado, «Aún no he salido» lo quita.
- **«No tengo yo el coche»**: `fichaje.noLoTengo`. Se le desvincula sin tocar el motor y, si en BOLT lo lleva otro de la plantilla, el coche pasa a ese, al que se avisa por WhatsApp (`fichajeBot.avisarAlQueRecibe`, sacado del bot para que lo usen los dos). Si sale él conectado en BOLT con ese coche, no se desvincula y se dice. Si se queda sin nadie, se dice por qué.
- **«Pedir un código de lavado»** (Ballenoil, con coche o sin él, mientras se repartan; solo Madrid): `lavadoBallenoil.solicitar`. El código en grande y los pasos, sin el formato de WhatsApp. Dos seguidos dan el mismo.

## Quien entra al portal se queda sin el bot (17/12/2026)

Camilo: *«si el conductor ha entrado al portal de conductores, ya no puede volver a vincular vehículos o desvincular por medio de WhatsApp. El WhatsApp le va a decir que se vaya a su portal y allá haga todas las gestiones, que él ya no tiene habilitado nada en el bot»*.

- **Basta con haber entrado una vez**: una fila en `portal_sesion`, aunque esté cerrada o caducada.
- **Va por el teléfono** (`portal.repo.haEntradoPorTelefono`): si el número es de un conductor que ha entrado al portal y todavía puede entrar, se le manda allí aunque ese mismo número sea también de alguien de la oficina con «coge coches». Camilo, al probarlo con su número: *«yo no necesito ningún botón de apagar coches; que automáticamente vea que ya inicié sesión en el portal y me diga váyase para el portal»*.
- **Escriba lo que escriba o pulse lo que pulse** del coche (matrícula, desvincular, puertas, entregar, «no lo tengo», lavado, turnos, también el botón «Ver mis turnos» de la plantilla del aviso de turnos), el bot le contesta que ya usa el portal, que por WhatsApp no tiene nada habilitado, y le da el enlace (`PORTAL_URL`, por defecto https://conductorestelecab.es). No se vincula ni se desvincula nada.
- **Lo único que se le sigue atendiendo es «Sigo en el coche»**, la respuesta a la pregunta de las 14 h. El portal no lo tiene y, sin contestar, el coche se le desvincularía y se le bloquearía el motor (Camilo lo eligió así). Esa pregunta le llega con ese único botón; para desvincular o si no lo tiene, el enlace al portal. Al cerrársele el coche a las 14 h, «vuelve a vincularlo en tu portal» en vez de «escríbeme la matrícula».
- Si le pasan el coche por «No tengo yo el coche», el aviso le llega sin los botones del bot, con el enlace al portal (y, si el motor no se soltó, que avise a Tráfico).
- **Siguen con el bot**: quien no tiene ficha de conductor con ese número (la oficina, Barcelona) y quien ya no está de alta pero tiene un coche vinculado (el portal no le deja entrar; el bot se lo deja cerrar). Si la base no contesta, el bot sigue como siempre.
- Lo que escriben se sigue guardando en el chat de [[WhatsApp chat|/whatsapp]]: la oficina lo ve y puede contestarles. Las respuestas a plantillas (la cita del taller) no cambian.

Código: `services/fichajeBot.js` («Quien ya usa el portal»), `routes/botPuertas.js` (botón de la plantilla de turnos). Pruebas: `test/bot-portal.test.js`.

## Los avisos de los turnos en el móvil, y quién va solo por el portal (18/12/2026, db/333)

Camilo: *«que le solicite permisos de notificaciones para que cuando nosotros mandemos los turnos ya no se manden por WhatsApp, sino al portal de conductores. Por el momento se van a enviar por las dos vías, hasta que todos los conductores estén en el portal. Los que estén de alta, sí o sí, tienen que estar en el portal. Todo aquel que esté de alta del 18 de diciembre en adelante, solamente portal de conductores, a ellos no se les va a habilitar el WhatsApp»*.

**Los avisos (Web Push), como los de la oficina pero del conductor.**
- Una tarjeta arriba de todas las páginas (`portalLayout.ejs`, `public/assets/js/portal/avisos.js`) mientras ese móvil no los tenga activos. Según el móvil, dice una cosa:
  - **«Activar avisos»**: el navegador pide el permiso y la suscripción se apunta en `portal_push_suscripcion`.
  - **iPhone sin instalar**: cómo añadirlo a la pantalla de inicio. Safari solo deja recibir avisos con la web instalada, y por eso el portal tiene su manifiesto.
  - **Bloqueados**: dónde permitirlos en el navegador.
  - **Navegador sin avisos**: que use Chrome.
- Con los avisos activos no sale nada. Al cargar, confirma la sesión de ahora.
- El portal tiene **su service worker y su manifiesto** (`/sw.js` → `public/sw-portal.js`, `/manifest.webmanifest`, «Telecab Conductores»). Los del ERP (`app.js`) dejan pasar el dominio del portal.
  - El service worker solo enseña los avisos y abre la página del aviso.
  - No guarda nada en caché ni intercepta peticiones.
- **Van con su sesión del portal**: solo le llegan mientras esa sesión siga abierta, y «Salir» la cierra.
  - Las mismas claves VAPID que la oficina (`VAPID_PUBLICA`/`VAPID_PRIVADA` en Render).
  - El mismo envío (`services/notificacionesPush.js`: `activarConductor`, `confirmarConductor`, `quitarConductor`, `enviarAConductores`).
  - Rutas: `/avisos/estado`, `/avisos/activar`, `/avisos/confirmar` y `/avisos/quitar`.
- La Ayuda lo explica («Los avisos de mis turnos en el móvil»).

**El aviso de turnos, por las dos vías** (`modules/Planificacion/cobertura.service.js`, `avisarPorSusCanales`):
- Quien tiene los avisos activos recibe **«Tus turnos»** o, si cambiaron desde el último aviso de esa semana, **«Cambios en tus turnos»**. El aviso lleva a «Mis turnos».
- Además le llega su WhatsApp de siempre (texto con la ventana abierta o plantilla), salvo que vaya solo por el portal.
- Sin teléfono pero con avisos, le llega por el portal.
- El progreso del envío y «Avisos de hoy» de Cobertura dicen cuántos llevaron el aviso del portal.

**Quién va solo por el portal** (`modules/Portal/canal.service.js`): quien trabaja con nosotros **sin cortes desde el 18/12/2026** o después.
- Se cuenta desde el principio del contrato de ahora, juntándolo con los anteriores que no dejan hueco.
  - Pasar de la ETT a plantilla propia cierra un contrato y abre otro el mismo día: no es entrar, y esa persona sigue con WhatsApp.
  - Quien se fue y vuelve después del 18/12 sí cuenta como nuevo.
- Solo Madrid.
- **Los turnos solo por el portal.** Si no tiene los avisos activados, no le llega nada. Queda apuntado como `sin-portal` en `aviso_turnos`, igual que `sin-telefono`, para que Tráfico le llame.
- **Ni bot (Camilo eligió «ni turnos ni bot»).** Va por el mismo camino que quien ya entró al portal (la sección anterior), aunque no haya entrado nunca:
  - el bot le manda al portal con su propio texto («Tú trabajas con el portal de conductores…», con lo de activar los avisos);
  - con la misma excepción de «Sigo en el coche» de las 14 h (`fichajeBot.usaElPortal` devuelve `'nuevo'`).

**En Plantilla**, a quien está de alta, la columna y el filtro **«Portal»** y la tarjeta **«Sin el portal al día»**. Los estados:
- **Con avisos**.
- **Sin avisos**: entra, pero no los ha activado.
- **Sin entrar**: no tiene la sesión abierta en ningún móvil.
- **No puede entrar**: le falta el DNI o el correo. Lo arregla RRHH.

Además, la marca **«Solo portal»**. El 11/12, en la copia local, de 233 personas de alta había 147 sin entrar, 42 que no podían y 44 sin avisos.

Pruebas: `test/portal-avisos.test.js` y `test/bot-portal.test.js`.

## Mi coche: ubicación en vivo y las cinco fotos (23/11/2026)

Camilo: *«en el apartado del coche que le toca, tiene que poner "Ver ubicación en vivo". Que le aparezca el estado tal cual, si está rodando, si está parado y bloqueado, si está fichado por alguien, etc. Pero que pueda ver dónde está»*. Y: *«cuando termine el turno, el sistema le pedirá 5 fotos (…) las fotos tendrán que ser obligatorias para cerrar el turno, ojo, es una transición, así que todavía se puede terminar el turno por WhatsApp sin pedir fotos, pero en la app tiene que ser obligatorio»*.

- **El coche que le toca**: el que tiene vinculado; si no, el de hoy en su planificación (`portal.coche.matriculaDeHoy`).
- **Ver ubicación en vivo**: el botón abre el mapa (MapLibre + OpenFreeMap, como el mapa de flota) y el estado, refrescados cada 15 s mientras está abierto (`GET /coche/vivo`). Sale de `modules/Mapa` (`frente`, caché de 5 s): rodando (con su velocidad) o parado, **parado y bloqueado** si el motor está cortado, **quién lo tiene vinculado** (solo el nombre de pila; nunca un teléfono), si está conectado a BOLT y en qué, y si el coche no está operativo. En el móvil el mapa se mueve con dos dedos (un dedo baja la página).
- **Las cinco fotos al desvincular**, obligatorias en el portal: **Lateral conductor, Frontal, Lateral copiloto, Parte trasera y Asientos pasajeros** (nombres de Camilo, 24/11/2026). Cada una con su **imagen de referencia** de cómo va la foto, en vez de un número: en la casilla, arriba en la cámara y en la tira de abajo (`public/assets/portal/guia/*.webp`; las cuatro del coche sobre el mismo fondo negro, recortadas de las fotos que pasó Camilo, con la matrícula de la trasera difuminada; la de los asientos, tal cual). Sin las cinco no se desvincula (y se dice cuáles faltan). En el móvil se aligeran antes de subir (1600 px, JPEG); como mucho 20 MB cada una. Se guardan en **R2** como adjuntos del turno (`turno_fotos`, dueño = la fila de `fichaje_turno`), **después** de desvincular: si R2 falla, el coche ya está desvinculado y se dice («avisa a Tráfico»).
- **La cámara, permitida en el portal** (24/11/2026). El servidor mandaba `Permissions-Policy: camera=()` a todas las páginas, y el navegador ni pedía permiso: «No se puede abrir la cámara» al momento (Camilo: *«El sistema no le pide permisos de cámara al navegador»*). En el dominio del portal va `camera=(self)`; el ERP sigue sin cámara (`app.js`). El aviso dice ahora por qué no se abre: sin permiso, sin cámara, ocupada por otra aplicación, o abierta desde WhatsApp o el correo (que no dejan): «ábrelo en Chrome o Safari».
- **El pack** (23/11/2026, Camilo: *«un solo botón para subir 5 fotos, sin tener que salir una por una (…) como un "pack"»*): **«Hacer las 5 fotos»** abre la cámara de la app a pantalla completa (`getUserMedia`, la trasera) y guía las cinco seguidas («1 de 5 · Lateral de tu puerta»…); cada foto va a su casilla, se ve en la tira de abajo y se repite tocándola; con las cinco, «Listo». Ya salen ligeras (1600 px, JPEG). Sin cámara desde el navegador o sin permiso, se dice y quedan las cinco casillas de siempre (que también abren la cámara del móvil, una a una).
- **Cómo dejaron el coche**: las fotos del último turno cerrado de ese coche, para quien lo tiene hoy (`GET /coche/foto/:id`, solo si la foto es de su coche de hoy). Si ese turno se cerró por WhatsApp (que aún no pide fotos), *«Próximamente aquí estarán las fotos con las que se dejó el coche»*.
- **Se guardan 20 días** (24/11/2026, Camilo: *«después del día 20, el lote de 10 fotos de hace 21 días se borra definitivamente de R2 para que no se vaya haciendo tan grande»*). Cada mañana a las 04:20 la tarea `portal.fotos_caducadas` (`modules/Portal/portal.fotos.js`) borra del almacén las fotos de antes de «hoy menos 20» y sus filas de `adjunto`: del todo, no se anulan. Primero el fichero y luego la fila; si R2 falla con una, su fila se queda para el día siguiente. El libro de auditoría guarda que se borraron y por qué. **Menos las que son prueba** en la [[Revision de fotos]] del taller (db/282-283): los dos lotes de una pareja con daños y el lote de una imagen no válida.
- **En el ERP, en la ficha del vehículo**: bloque «Fotos de los conductores», por día (de hoy a 20 días atrás), cada vez que alguien lo desvinculó, quién, de qué hora a qué hora y sus cinco fotos con su nombre; al pulsar, en grande con zoom y descarga (`VisorFoto`). `GET /vehiculos/api/ficha/:id/fotos`. Prueba: `test/portal-fotos-caducadas.test.js`.
- **WhatsApp sigue igual**: «Desvincular vehículo» del bot no pide fotos, a propósito (transición).
- **El flash** (18/12/2026, Camilo: *«que puedan activar el flash de la cámara»*). A la izquierda del disparador sale una de dos cosas:
  - Si el navegador deja encender la linterna (Chrome en Android; `getCapabilities().torch`), un botón **«Flash»** que la enciende y la apaga (`applyConstraints({ advanced: [{ torch }] })`). Al cerrar la cámara se apaga.
  - Si no deja (Safari en el iPhone no deja), **«Cámara del móvil · con flash»**: abre la cámara del propio teléfono para esa foto, con la casilla de siempre (`capture`). Si se elige, las fotos que faltan también se hacen así; este móvil lo recuerda (`localStorage`).
  - Lo mismo cuando la cámara de la app no se puede abrir.
- **Compartir la ubicación** (18/12/2026, Camilo: *«solamente pueden verlo, más no pueden compartirlo por Google Maps o Waze»*). Bajo el mapa en vivo, con la última posición, tres botones:
  - **Google Maps** y **Waze**: abren la posición del coche, y Waze lleva hasta él.
  - **Compartir**: el menú de compartir del móvil, con el enlace de Google Maps. Sin ese menú, copia el enlace.
- Pruebas: `test/portal-fotos.test.js`.

## El inicio, un resumen que lleva a cada sitio (23-24/11/2026)

Camilo: *«que el inicio sea un resumen de lo que hay, al darle tap o click a la pantalla sí lo lleve allí, con iconos de referencia modernos y buenos»*.

- **Cada tarjeta entera lleva a su sección**: el título es un enlace estirado sobre la tarjeta (`::after`); los teléfonos de dentro siguen pulsables (con más zona de toque). Pieza `vistas/portalTarjeta.ejs` (abre el `<section>`; quien la usa pone el contenido y lo cierra: cada `</section>` lleva la nota «cierra portalTarjeta»).
- **Iconos en una sola pieza**: `vistas/portalIcono.ejs`, que usan la barra de abajo y las tarjetas (en una pastilla teñida del acento).
- **«Tu coche»** (`vistas/portalInicioCoche.ejs`): **la primera** si tiene un coche vinculado (es lo que va a usar), y después del próximo turno si no. Si pulsó «Entregar coche», lo dice en ámbar («sigue a tu nombre hasta que tu compañero lo vincule»). Sale de `portal.coche.estado`; si falla, el inicio sale sin ella.
- **«Vinculado desde»**, igual en el inicio y en Coche (24/11/2026): de hoy, «desde las 06:02»; de otro día, «desde el 22/11 a las 23:40» (`portal.coche.momento`).
- **El toque en iPhone**: un escuchador de toques vacío para que Safari aplique `:active` (la tarjeta se hunde un poco al pulsarla). Desde el 24/11 vive en `public/assets/js/portal/comun.js` (antes `toque.js`), con lo demás de todas las páginas.
- La de la facturación lleva a «Tu mes» (`/mes`) y la de las vacaciones a «Tus vacaciones» (`/vacaciones`), desde el 02/12/2026. Antes la de la facturación no pulsaba.
- Revisado por un agente el 23/11 y aplicado lo suyo. Probado en local a 320 × 568, 375 y 390 px: sin desbordes ni errores. Prueba: `test/portal-inicio.test.js`.

## Mis horas: lo que lleva en su turno (24/11/2026; por turno desde el 01/12/2026)

Camilo (24/11): *«el cronómetro de horas en la app, pero desglosada, de viaje, en espera y la utilización total, además de sus KM, tanto por BOLT como por fuera, es un módulo de ellos a parte, que empiece cuando se vincule el coche, que diga "Horas con el coche" y "Horas trabajando". Que le diga su estado actual en BOLT, si en espera, si en viaje, si en descanso, etc»*.

Camilo (01/12, al auditarlo): *«En los de espera y viaje, tiene que mostrarle siempre el tiempo que lleva en su turno: si es de turno día, de 00:00 a 23:59, y si es de noche, de 12pm a 12pm del otro día; de ahí se reinicia, pero él no tendrá histórico»*.

- **Pestaña «Horas»** (`/horas`, la sexta de la barra, entre Coche y Turnos) y una tarjeta «Mis horas» en el inicio. El código está en `modules/Portal/portal.horas.js`, y el reloj en `public/assets/js/portal/horas.js`.
- **Ahora en BOLT**: su situación y desde cuándo, de la foto del ahora (la misma del mapa y de Control), de su cuenta más reciente.
- **Horas trabajando en tu turno**, siempre, con o sin coche vinculado (y también sin el uso de coches): viaje + espera de BOLT **con el 75 % de utilización de la nómina** (ver abajo; el descanso no cuenta, como en todo el ERP), con su barra, el desglose, la **utilización** (viaje / (viaje + espera), la de BOLT) y el descanso aparte.
  - **Con el 75 % desde el 02/12/2026.** Camilo: *«las otras tarjetas que tenemos (viaje, espera, espera fuera M-30, descanso/desconectado) queden con las horas tal cual salen en BOLT, pero la principal debe de estar ya calculada exigiendo al menos 75% de utilización y que ese sea su tiempo trabajando, aplicado desde ya»*. El caso que lo destapó: un conductor con 2 h de viaje y 4 de espera veía 6 h trabajando.
  - **Es la pieza de la nómina, no otra copia**: trabajando = viaje + espera − `nominas.esperaQuitada` (la regla 4 de [[Nominas]]), con `utilUmbral` y `utilExigida` de `nomina_config`. Quien llega al 75 % ve lo mismo que en BOLT; quien no, ve viaje ÷ 0,75 (2 h de viaje y 4 de espera → **2 h 40 min**, no 6 h). Solo espera, sin un viaje: 0. Si se cambia el 75 en el panel de `/nominas`, el portal lo sigue solo (y la pantalla dice el número); si no se puede leer la config, el 75 % de por defecto.
  - **Solo cambia esa cifra** (la grande de Mis horas y la de la tarjeta del inicio). El viaje, la espera, la **utilización**, la barra (sigue siendo viaje sobre viaje + espera) y las tarjetas de abajo salen **tal cual BOLT**. Se calcula al vuelo cada vez que se pide: no hay nada guardado que recalcular. La Ayuda lo explica.
  - **La ventana es la de su turno en curso**: el de día, de 00:00 a 24:00; el de noche, de 12:00 a 12:00 del día siguiente. Al acabar **vuelve a cero** y no hay histórico. La pantalla dice qué turno es, su ventana y cuándo vuelve a cero, y se recarga sola cuando cambia de turno.
  - **Es la regla de todo el ERP, no otra copia**: `services/flotaViva/repartoTurnos.js`, con `enCursoDe` (lo de UNA persona) y `turnoDeAhora`. Su turno sale del cuadrante (`f_cobertura`); si caben dos suyos (dobla día y noche), es el que más recientemente ha empezado a su hora (05:00 o 17:00). Sin plan (NN), va por la hora a la que empezó a trabajar: antes de las 12:00, día; desde las 12:00, noche. Mientras siga en esa sesión, no cambia.
  - **Cuentan sus cuentas de BOLT y las que tenga prestadas** (`cuenta_fantasma`); las suyas prestadas a otro, no. Cada segundo cuenta una vez: dos cuentas que se pisan no suman el doble, y el tramo que empezó antes se queda el rato.
  - **Comprobado en producción** (solo lectura, 01/12/2026 a las 10:55): 8 conductores de día y 8 de la noche anterior. La cifra del portal es la misma que el ERP le apunta en ese turno (`porPersonaYDia`, la de la Bitácora y los reportes), con 0–1 s de diferencia. Cada consulta tarda de 65 a 200 ms: solo lee sus tramos, por el índice de la cuenta, y el plan de la flota se guarda un minuto.
- **Con el coche vinculado** (sin él, «Vincular coche»):
  - **Horas con el coche**: desde que lo vinculó (`fichaje_turno.inicio`). El reloj corre cada segundo con la hora del servidor.
  - **KM con BOLT y fuera de BOLT**: los de su coche desde que lo vinculó, sea quien sea el que esté en BOLT con él (la regla del banco de KM). «Con BOLT» es lo rodado en viaje o espera; «fuera», todo lo demás que rodó el coche (descanso, desconectado, sin nadie).
    - **Desde el 01/12/2026, con la cuenta de la casa** (`flotaViva/rutas.kmDeCocheEnRato`, la misma regla que el inicio, Control y el banco de KM): el odómetro del cuadro con su hora (`fv_odometro`) o, si no cubre el rato, los trayectos del GPS (`fv_ruta`), repartidos por tiempo entre los tramos.
    - **Antes salían del odómetro apuntado en cada tramo, y ese odómetro llega tarde.** Medido con el 30/11: la espera que va detrás de un viaje salía a 66 km/h (de verdad, a 21) y el viaje a 15 km/h (de verdad, a 29). Con los 65 coches vinculados el 01/12 a mediodía, «fuera» bajó del 26 % al 10 %.
    - **Coche cambiado:** también cuentan los ratos en BOLT de las cuentas del conductor aunque en BOLT vaya con otro coche. Antes todo le salía «fuera».
    - Si el coche no está en Flota Viva o no tiene equipo de Mapon, sale «—» en vez de «0 km».
### Las tarjetas por estado (01/12/2026, db/315)

Camilo: *«que las tarjetas de tiempo sean de la siguiente forma: de viaje mostrando KM, lo podríamos sacar de BOLT para que no sea la consulta tan larga cruzando tiempos con Mapon; de espera (en la M-30) y de espera (fuera de la M-30), un desplegable con KM y viajes rechazados o no contestados; descanso/desconectado, KM por fuera. Que cada tarjeta se pueda desplegar con los detalles»*.

Debajo de «Horas trabajando en tu turno», una tarjeta por estado que se despliega al tocarla (sin JavaScript, como la Ayuda). Todo es **del turno en curso**, con los mismos trozos de viaje y espera que dan sus horas. El código está en `modules/Portal/portal.tarjetas.js`, con `repartoTurnos.enCursoDe` devolviendo sus `piezas`.

- **En viaje**: el tiempo, y los km **de BOLT**, sin cruzar con Mapon.
  - **Km con el cliente**: `ride_distance` de cada viaje, de recogerle a dejarle.
  - **Km yendo a recoger**: `road_distance_at_matching`, lo que tenía hasta el cliente al aceptar.
  - **Los viajes hechos.**

  Cada viaje cuenta por la parte de su hora que cae en sus trozos de viaje del turno. Comprobado con el 30/11: la suma de `ride_distance` (18.925 km) es el «km en viaje» del resumen de BOLT (18.766 km, un 0,8 % de diferencia), y lo de ir a recoger (5.117 km) es lo que nuestro viaje lleva de más.
- **En espera, en la M-30** y **En espera, fuera de la M-30**: el tiempo, los km y las **ofertas que no cogió**, rechazadas (`driver_rejected`) y sin contestar (`driver_did_not_respond`).
  - La espera se parte con los ratos dentro y fuera que guarda el directo de la API v2 (`conductor_m30`, ver abajo).
  - Cada oferta va por dónde estaba él al llegar. Si aún no se guardaba su posición, va por dónde estaba el cliente, que le llega cerca.
  - Lo que no tiene posición (antes de db/315) sale aparte en una línea.
- **Descanso / desconectado**: el tiempo de descanso y los km por fuera de BOLT.
  - **En descanso**: los km del coche en su descanso.
  - **Desconectado**: los km que hizo con el coche vinculado sin estar en BOLT (ni en viaje, ni en espera, ni en descanso).
- **De qué coche son los km de Mapon** (espera, descanso y desconectado): del que tenía vinculado en ese momento y, si no, del suyo en BOLT. Se calculan con la cuenta de la casa (`rutas.kmDeCocheEnGrupos`): una lectura por coche, con todos sus grupos.
- **Ya no sale el bloque «Tus km con el coche»** desde que se vinculó: lo sustituyen los km de cada tarjeta, del turno. «Horas con el coche» se queda.
- **Sin db/315** sigue funcionando: los km de viaje salen «—» y toda la espera sale «sin posición». Los km de viaje aparecen con la siguiente ingesta completa de pedidos, cada hora, que rellena las últimas 48 h.
- **Comprobado en producción** (solo lectura, 01/12/2026, aún sin db/315), con 6 conductores: el tiempo de cada tarjeta suma exactamente lo de su turno. Tarda unos 70 ms el turno y unos 110 ms las tarjetas, con 20 s de caché por persona; la primera vez, en frío, 2,5 s.
- Pruebas: `test/portal-tarjetas.test.js`.

**Dónde espera cada conductor (`conductor_m30`, db/315).** `services/flotaViva/m30Conductor.js`, cada 5 s desde el directo de la v2 (`enLinea.js`, que ahora también trae la posición, solo en memoria). Con el polígono de la M-30 (`modules/Mapa/m30.js`) se guarda cada RATO seguido dentro o fuera: una fila al conectarse, otra cada vez que cruza, y se cierra al desconectarse. Si deja de verse 3 minutos, se cierra donde se le vio por última vez. No se guarda un punto por minuto: eso serían unas 78.000 filas al día, y así son unas pocas miles. Se apaga con `M30_CONDUCTOR=off`.

- Se pide otra vez cada 30 s (`/horas/vivo`), y no con la pestaña escondida.
- **Antes del 01/12** viaje y espera contaban desde que vinculaba el coche, y sin coche no salía nada. Además, una cuenta suya prestada a otro le sumaba horas ajenas, y dos cuentas que se pisaban contaban doble.
- Prueba: `test/portal-horas.test.js`. Cubre:
  - las ventanas de día y de noche, quien dobla, el NN y el día del cambio de hora;
  - las cuentas prestadas y los solapes, contra la base;
  - el cronómetro con y sin coche;
  - qué pasa si no se pueden leer las horas;
  - el 75 % (02/12/2026): 2 h de viaje y 4 de espera → 2 h 40 min; quien pasa del 75 % o se queda justo en él, como en BOLT; solo espera → 0; el parámetro del panel manda; sin la config, el 75 % por defecto; viaje, espera, utilización y tarjetas sin tocar.

## Tu nómina hasta hoy (11/12/2026)

Camilo: «un simulador de nómina (…) que ellos vean cuánto han generado hasta el momento (…) sin mostrar horas, solo euros». Arriba de «Tu mes», **solo para la plantilla propia** (a la ETT la paga la agencia). Es un recibo:
- Por tus horas.
- Horas extra.
- Participación en la facturación.
- Nocturnidad, propinas y peajes.
- El total, **en bruto**.

**Ninguna cifra en horas.** Lo eligió Camilo el 11/12:
- dice lo mismo que la nómina real (`nominas.simuladorDe`): las horas a 8,16 € hasta el salario base, y lo de más como MBO de horas extra o FAS, el mayor de los dos;
- la baja médica, 8 h por día en que le tocaba trabajar;
- las vacaciones y los permisos, como en la nómina;
- en bruto, porque el ERP no sabe el IRPF ni la Seguridad Social de cada uno.

## El conductor de pruebas (24/11/2026, db/280)

Camilo: *«Crea un usuario de prueba que se pueda abrir siempre en producción simulando ser un conductor, que tenga datos sacados de un conductor al azar para que sea más realista, pero que sí pueda asignarse a un coche, abrir puertas, cerrar, desbloquear el vehículo, etc, esa la usaré yo para pruebas, hasta para las fotos»*.

- **No cuenta como un alta** (db/281, 24/11/2026: *«ese conductor de pruebas no cuenta como alta en todo el sistema, no?»* y *«Márcala como de pruebas y sácala de todo eso»*). `conductor.es_prueba`; cada consulta la deja fuera con `services/repo/fichaDePruebas.fuera('c')` (que, mientras db/281 no esté aplicada, no filtra nada en vez de romper): Excel de la gestoría, contratos sin hacer (y por tanto objetivos), nómina, recuentos de Plantilla, incorporaciones de Control, planificador (gente, bajas recientes, próximas incorporaciones), vacaciones, asistencia, calificación y el call center. En la lista de Plantilla se ve, con la etiqueta «Pruebas», y no suma en sus números. Sigue entrando al portal, usando el bot y, si lleva un coche, sus km salen a su nombre en Control y en el banco de KM (mejor eso que a un conductor de verdad). Prueba: `test/ficha-de-pruebas.test.js`.
- **db/280** crea una ficha con el **nombre y apellidos de un conductor al azar** de plantilla propia, con «(PRUEBAS)» detrás (así se reconoce en Plantilla, en el mapa y en Mapon, que pone su nombre en el coche), un **contrato abierto** desde el día que se aplica (propia, 40 h) y el **bloqueo de motor encendido**, y le copia las **notas semanales** de ese conductor. Nada más de él. Sale como una ficha más (lo eligió Camilo): en Plantilla, nómina y vacaciones.
- **El teléfono, el email y el documento NO van en la migración** (el repositorio es público). Los pone Camilo en Plantilla, en la ficha «… (PRUEBAS)»: su teléfono (con él se vincula el coche y le llegan los avisos de WhatsApp), el email al que llega el código y, como «número de documento», **ese mismo teléfono**: es lo que escribe para entrar al portal (el portal acepta de 5 a 20 letras o cifras).
- Con eso hace lo de un conductor de verdad, en coches de verdad: vincular (suelta el motor), abrir y cerrar, desvincular con las cinco fotos (corta el motor).

## Las 10 heurísticas de Nielsen (24/11/2026)

Camilo: *«A toda la APP aplica Las 10 heurísticas de usabilidad de Jakob Nielsen para mejorar la experiencia de usuario de los conductores, sabiendo que muchos pasan de los 30 - 40 años y no saben mucho de sistemas de software, lo de las fotos genial, eso no lo cambies»*. **Las fotos (la cámara guiada y la tira) no se tocaron.**

| Heurística | Qué se hizo |
| --- | --- |
| 1. Que se vea qué está pasando | Al pulsar un botón, dice lo que hace («Mandando el código…», «Abriendo…», «Cerrando…», «Vinculando…», «Saliendo…»; si no dice nada, «Un momento…») con un círculo que gira, y se queda quieto hasta que contesta el servidor. Sin cobertura sale arriba «Sin conexión…». |
| 2. Hablar como el conductor | «Vincular es avisar de que el coche lo llevas tú: se desbloquea el motor y desde aquí podrás abrir y cerrar las puertas». En Mis horas se explica qué es la utilización. El coche de hoy sale «según tu cuadrante». |
| 3. Poder volver atrás | «Salir» pregunta antes (volver a entrar cuesta otro código por email). En las páginas de aviso, «Volver al inicio» es un botón grande. Si vuelve atrás con el navegador, los botones vuelven a estar como estaban. |
| 4. Lo mismo, igual en todas partes | El botón de llamar es UNA pieza (`portalLlamar.ejs`), igual en Mi coche, en los avisos y en la Ayuda. Las palabras, las del bot de WhatsApp (vincular, desvincular). |
| 5. Evitar el error | El coche de hoy se vincula de un toque, sin teclear la matrícula. Un botón no se puede pulsar dos veces mientras espera. |
| 6. Que no tenga que acordarse | El DNI se queda escrito en ese móvil (`localStorage`, nada más que el DNI). La matrícula del cuadrante, a la vista. La Ayuda, siempre arriba. |
| 7. Atajos | «Vincular el 1234ABC» de un toque; «¿Llevas otro coche?» sigue debajo, como botón claro. |
| 8. Limpio y legible (gente de 30-40 años o más) | Texto gris más oscuro (`--suave` de 99 110 132 a 82 92 112), la letra pequeña de 14 a 15 px, «Salir» y «Ayuda» a 44 px de alto para el dedo. |
| 9. Salir de un error | Cada aviso que no ha ido bien (vincular, puertas, desvincular, las páginas de error) lleva **«Llamar a Tráfico»** de un toque y «Ver la ayuda». |
| 10. Ayuda | **`/ayuda`**: preguntas cortas por sección (Entrar, Mi coche, Mis horas, Turnos/nota/efectivo) que se despliegan al tocarlas, sin JavaScript. Se abre también sin haber entrado; desde Entrar, «¿Problemas para entrar? Ver la ayuda». |

- **El teléfono de Tráfico es un parámetro**: «Portal de conductores: teléfono de Tráfico» (`portal.telefono_trafico`, en Parámetros, módulo Operaciones). Nueve cifras; **vacío, el botón no sale** (el catálogo admite `vacio: true` para los de texto). No va en el código porque el repositorio es público.
- Piezas: `public/assets/js/portal/comun.js` (lo de todas las páginas: el toque en iPhone, «Un momento…», preguntar antes de salir con `data-confirmar`, sin conexión, el DNI con `data-recordar`), `modules/Portal/vistas/portalAyuda.ejs`, `portalLlamar.ejs`. El formulario de las fotos (`data-fotos-form`) queda fuera de «Un momento…»: tiene el suyo.
- Probado en local a 320 y 375 px: Inicio, Mi coche (con y sin coche vinculado), Mis horas, Ayuda (con y sin sesión) y Entrar.

## Los comunicados de la empresa (db/305, 26/11/2026)

`/comunicados`: los suyos, los sin leer primero; cada uno se abre y al final se pulsa **«Lo he leído»** (queda el día, la hora, la IP y el navegador). Con alguno sin leer, la tarjeta sale arriba del todo en el inicio. No hay botón en la barra de abajo: se llega desde el inicio y desde el enlace del correo. Desde el 28/12/2026 (db/336) un comunicado puede llevar un **vídeo** («Lo he visto») y quedarse **fijo unos días** en el inicio, también para quien entra después. Ver [[Comunicados#Con vídeo, fijo unos días y también para los nuevos (db/336, 28/12/2026)]].

## Lo que queda para lanzarlo (24/11/2026)

- **Poner el teléfono de Tráfico** en Parámetros (ver arriba): hasta entonces no sale «Llamar a Tráfico».

- **El dominio ya funciona**: https://conductorestelecab.es abre «Entrar».
- **52 conductores en activo no pueden entrar**: les falta el email o el DNI (49 son de ETT; 3 de plantilla propia). Es trabajo de RRHH: sin email no les llega el código.
- **Mirarlo en un iPhone de verdad** (el toque de las tarjetas) antes de anunciarlo.
- **El vídeo explicativo** para los conductores: al final, cuando se lance (Camilo, 23/11). Con voz generada y montaje en local, como los vídeos anteriores.
- **Aún se queda en WhatsApp** (a propósito, en transición): los avisos (la pregunta de las 14 h, el coche que pasa de manos).

## Para subirlo a producción

1. Desplegar y aplicar **db/210** (la puntuación semanal) y **db/211** (el acceso) desde `/migraciones`.
2. En Render, en el servicio de producción **whatsapp-webhook** (`whatsapp-webhook-g7wa.onrender.com`; el de pruebas está suspendido y no se usa), *Settings → Custom Domains*: añadir `erptelecab.es` y `conductorestelecab.es`. Render añade solo el `www` de cada uno y lo manda a la raíz.
3. DNS, hecho el 26/10/2026 en el panel de DonDominio (manage.panel247.com → el dominio → Zona DNS), en los dos dominios: la raíz es un **ANAME → whatsapp-webhook-g7wa.onrender.com** (el panel no deja cambiar el tipo, y Render acepta ANAME; resuelve a 216.24.57.16 y .18, sin IPv6) y `www` **CNAME → whatsapp-webhook-g7wa.onrender.com**. Antes los dos iban a parkingsrv0.dondominio.com. El resto de registros (correo, ftp, el comodín `*` al aparcamiento) no se tocó, y el Parking sigue habilitado: ya no recibe nada de la raíz ni del `www`.
4. Cuando https://erptelecab.es ya abra con candado: `DOMINIO_ERP=erptelecab.es` en Render. Desde ahí, quien abra la dirección de Render en el navegador acaba en erptelecab.es con la misma ruta (`services/dominioErp.js`). **El webhook de Meta no cambia**: los mensajes del bot (POST /), la verificación (GET /?hub.mode=…) y los vídeos que Meta baja de /assets se siguen contestando en la dirección de Render; solo se redirige un GET o HEAD que pide una página. Redirección temporal (302): quitando la variable se deshace al momento. La sesión de cada uno es de su dirección, así que la primera vez en erptelecab.es hay que volver a entrar.
5. Drive: si `GOOGLE_OAUTH_REDIRECT` está puesta en Render, sigue funcionando igual. Si no, la vuelta se deduce de la dirección y hay que dar de alta `https://erptelecab.es/documentos/auth/callback` en Google Cloud antes de reconectar.
6. Opcional: `PORTAL_SECRETO` en Render. Sin ella, las huellas de los códigos usan `SESSION_SECRET`.

## Tablas

- `portal_codigo` (db/211): cada código mandado, con su huella, el email al que fue, la caducidad, los intentos y la IP.
- `portal_sesion` (db/211): cada sesión, con la huella del testigo, el último uso, la caducidad y el navegador.
- `conductor_puntuacion_semana` (db/210): la nota de cada semana. Ver [[Calificacion de conductores]].
- `portal_push_suscripcion` (db/333): los móviles en que cada conductor activó los avisos, con la sesión del portal con la que se confirmaron.

Comprobador: `scripts/comprobar-portal.js`.
