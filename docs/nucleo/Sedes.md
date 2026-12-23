---
tags: [nucleo, sedes, barcelona, bolt, mapon]
fecha: 2026-10-02
estado: en producción (etapas 1 y 2, db/173 y db/174 aplicadas el 02/10/2026)
---

# Sedes

Telecab opera en **Madrid** y en **Barcelona**, pero el ERP es de Madrid: la flota que se vigila, el cuadrante, las horas, las fichas y las nóminas son de Madrid. Barcelona va entrando por piezas y **sin que ninguna pantalla de Madrid cambie**, hasta que se decida cómo conviven las dos en el sistema (Camilo, 02/10/2026: «cuando me den las instrucciones de cómo van a convivir Barcelona y Madrid, hacemos el resto»).

Una sola constante dice cuál es la sede que se vigila: `SEDE_FLOTA = 'madrid'` en `services/nucleo.js`. El catálogo de sedes es `cat_sede` (db/132).

## Qué hay de Barcelona y dónde vive

| Pieza | Dónde | Desde | Se ve en |
|---|---|---|---|
| Los **coches** | `vehiculo.sede = 'barcelona'`, estado «B», sin baja | db/132; repasados con BOLT y Mapon en db/173 | En Vehículos, con el permiso `/vehiculos/sedes`; y en sus Mantenimientos (`/barcelona/mantenimientos`, 04/11/2026), entrando con la sede de Barcelona |
| La **empresa de BOLT** | `flota` con `sede = 'barcelona'` (company **329430**) | db/174 | Ninguna pantalla |
| Las **cuentas de BOLT** de sus conductores | `conductor_externo` con `bolt_company_id = 329430`, **sin ficha** (`conductor_id` vacío) | db/174 + el padrón de cada hora | Ninguna pantalla |
| Las **horas** de BOLT | `sede_bolt_state_log` (los cambios de estado, tal cual) | db/181, 07/10/2026 | Planificador, reporte y Visibilidad de Barcelona |
| Los **coches de BOLT** | `sede_bolt_vehiculo` (matrícula, modelo, estado en BOLT) | db/181, 07/10/2026 | Planificador de Barcelona, junto con los de `vehiculo` con sede Barcelona que aún no están en BOLT |
| Los **pedidos** de BOLT | `sede_bolt_order` (quién, cuándo, estado y neto) | db/182, 07/10/2026 | Visibilidad de Barcelona (neto, viajes, €·hora) |
| El **planificador** | `sede_asignacion`: matrícula + turno + cuenta de BOLT, fija hasta que se cambia. Desde db/236, solo fijos (las filas `rol = 'ct'` de db/234 son historial) | db/181, 07/10/2026 | Barcelona |
| Las **zonas y los cuadrantes** | `sede_zona`, `sede_cuadrante` y el cuadrante de cada matrícula: el de hoy en `sede_coche` y, con fechas, en `sede_coche_cuadrante` (db/237: lo que coge una casilla un día sale de los coches que estaban en su cuadrante ese día; sacar o mover un coche no reescribe el pasado) | db/234, 06/11/2026; db/237, 10/11/2026 | Planificador, reporte, semana y Visibilidad de Barcelona |
| Las **libranzas** | `sede_descanso`: lo que libra el fijo de cada plaza (`turno` 'dia' o 'noche'; el común del coche, `turno` NULL, es historial desde db/236) | db/234, 06/11/2026 | Planificador, reporte, semana y Visibilidad de Barcelona |
| Los **correturnos** | `sede_cuadrante_ct`: las **casillas de CT del cuadrante** (día, noche o todoturno), una fila por casilla, persona y periodo; sin casilla, el cuadrante no lleva CT, que es lo de por defecto. `sede_coche_ct` (el CT por coche de db/234 y db/235) queda como historial | db/236, 06/11/2026 | Planificador, reporte, semana y Visibilidad de Barcelona |
| Los **candidatos** y las **tandas de la ETT** | `candidatura` de una ficha de Barcelona, con su zona en `sede_zona_id`; `solicitud_ett.sede` | db/320, 02/12/2026 | Selección y ETT de Barcelona (`/barcelona/seleccion`, `/barcelona/ett`) |
| Las **fichas** de las personas | `conductor.sede = 'barcelona'`, con su contrato en `sede_contrato` y su cuenta en `sede_conductor_bolt` (no en `conductor_periodo_empleo` ni en `conductor_externo.conductor_id`: lo de Madrid no las ve) | db/319, 02/12/2026 | La Plantilla de Barcelona (`/barcelona/plantilla`) |

## Barcelona en el ERP (07/10/2026)

Camilo: «en el login ahora va a aparecer Barcelona o Madrid». Barcelona no necesita fichas ni altas: un **planificador** (sus conductores de BOLT en sus matrículas, de día o de noche, fijo hasta que se cambia), un **reporte de horas** con la misma regla que Madrid («No salió» si le tocaba y no hizo horas) y su **Visibilidad**. Lo cuenta [[Barcelona]].

Desde el 06/11/2026 (db/234) su planificador es **el de Madrid con sus datos** (Camilo: *«Prácticamente será el mismo diseño de Madrid, solo que la arquitectura y flujo de datos cambia ya que no tenemos lo mismo»*): zonas y cuadrantes, libranzas de la plaza, correturnos como **casillas del cuadrante** (db/236: día, noche o todoturno; ninguna por defecto) y el promedio de horas de cada uno, sin letra, y se exporta a Excel. Todo en tablas `sede_*` con su columna `sede`, por lo mismo que las horas (abajo): de `base_zona`, `cuadrante`, `vehiculo_descanso` o `asignacion` beben `f_cobertura`, Control, el bot y las nóminas de Madrid. Quién trabaja cada día lo decide `modules/Barcelona/barcelona.plan.js`, la regla de `f_cobertura` escrita en JS para plazas por matrícula y personas que son cuentas de BOLT.

**Sus horas van aparte, a propósito.** Madrid lee las horas de Flota viva (`fv_tramo`) y de `bolt_state_log` en Control, Visibilidad, la Bitácora, el mapa y la foto del ahora. Si las de Barcelona entraran ahí, sus conductores (sin ficha) saldrían como NN en todas esas pantallas. Así que la ingesta trae lo de `CONFIG_BOLT.flotasOtrasSedes` a **tablas suyas** (`services/repo/otrasSedes.js`), con dos tareas propias ([[Ingesta]]):

- `state_logs_otras_sedes`, cada 10 min: los cambios de estado. Pide desde el último que tiene (con 2 h de solape) y, la primera vez, **siete días**, en trozos de un día.
- `vehiculos_otras_sedes`, cada 6 h: los coches de su empresa de BOLT.
- `pedidos_otras_sedes`, cada hora: sus pedidos, con 48 h de ventana como los de Madrid (un pedido madura durante horas). La primera vez, siete días. Van a `sede_bolt_order` (db/182) y no a `bolt_order`, que no sabe de empresas: lo que entra ahí lo suman la Visibilidad, la recaudación y las nóminas de Madrid.

Las tres **no son críticas**: Barcelona sin horas un rato no tiñe de rojo la ingesta de Madrid. **Sin sus tablas** (db/181, o db/182 para los pedidos) **la pasada falla** («Falta aplicar db/181…») y se reintenta a los diez minutos (`reintentoMin`). Antes se apuntaba como pasada buena. El 07/10/2026 la de los coches corrió dos minutos antes de aplicar db/181 y, al contar como hecha, no le tocaba volver hasta seis horas después: Barcelona se quedó sin matrículas que planificar. Lo arregló db/183, que borró esas pasadas falsas para que corriera en el siguiente minuto.

El 07/10 BOLT daba, para Barcelona, 586 cambios de estado en 24 h de 18 conductores y 18 coches (15 activos, 3 desactivados).

## Los coches

La convención y el cruce de las tres fuentes están en [[Vehiculos]] («Los coches de Barcelona, cruzados con BOLT y Mapon»). Lo que importa aquí: las pantallas de flota filtran con `deLaFlotaVigilada(col)` (`nucleo.js`), y lo que manda órdenes a un coche —motor, puertas, el conductor en Mapon— pregunta a `services/otraSede.js` y **no toca un coche de otra sede** ([[Fichaje]], «Los coches de otra sede no se tocan»).

## Las cuentas de BOLT

BOLT tiene **cuatro empresas** en nuestra integración (`getCompanies`, 02/10/2026):

| company_id | Qué es | Conductores | En el ERP |
|---|---|---|---|
| 63530 | Madrid, cerrada en agosto (histórico hasta junio) | 72 | `CONFIG_BOLT.flotas` |
| 143626 | Madrid | 1.525 (216 activos) | `CONFIG_BOLT.flotas` |
| 329430 | **Barcelona** | 28 (22 activos) | `CONFIG_BOLT.flotasOtrasSedes` |
| 364138 | sin uso | 0 | no |

Son **dos listas a propósito** (`services/bolt.js`):

- `flotas` la recorren la ingesta de horas y viajes, los coches, el mapa y la auditoría. Todo eso es de Madrid y **no cambia**.
- `flotasOtrasSedes` la lee **solo el padrón de cuentas** (`cazamiento.sincronizarDesdeBolt`), para saber quién es cada teléfono.

El padrón pregunta a las dos listas **en la misma vuelta**. Tiene que ser así: las cuentas activas que BOLT no devuelve se marcan `no_vista`, y si Barcelona fuera en una vuelta aparte, cada vuelta marcaría como desaparecidas las cuentas de la otra. Con las mismas cuentas en dos empresas gana la activa, y entre dos activas la de Madrid (va primero en la lista).

Cada cuenta guarda la empresa en la que se vio: `conductor_externo.bolt_company_id`. **Vacío = no se ha visto desde db/174**, y se trata como de Madrid, que es lo que era todo hasta entonces.

### Por qué no se ven en Madrid

Una cuenta de BOLT sin ficha es, en Madrid, un «ID de BOLT libre» que alguien puede enlazar. Las de Barcelona no deben ofrecerse, así que **todo lo que enseña o propone cuentas sin dueño las deja fuera**:

- Las dos vistas de las que beben «IDs de BOLT libres», las sugerencias por teléfono y la situación en BOLT de cada persona: `v_bolt_libres` y `v_bolt_por_telefono` (de esta salen `v_bolt_sugerencia` y `v_conductor_alta_bolt`).
- Las tres consultas escritas a mano que miran las mismas cuentas, con `cuentaDeLaSedeVigilada(alias)` de `nucleo.js`: las cuentas hermanas del enlace automático (`cazamiento.autoEnlazar`), las cuentas que se pueden prestar ([[Conductores]], cuentas fantasma) y la cuenta de BOLT del alta por teléfono (`services/repo/alta.js`).

Lo demás que lee `conductor_externo` parte de una ficha (`conductor_id`), y las de Barcelona no tienen.

Medido el 02/10/2026 antes de aplicar: de las 28 cuentas de Barcelona **ninguna estaba ya en la base**; dos tienen el teléfono de una ficha de Madrid, y las dos están **desactivadas** en Barcelona (son cuentas viejas de gente de Madrid). Ningún teléfono se repite entre ellas y todos tienen 9 cifras.

### Entre desplegar y aplicar db/174

El código nombra columnas que crea la migración. Mientras no se aplica, el padrón guarda **solo las cuentas de Madrid, como antes** (las de Barcelona sin empresa se verían como libres), y las tres consultas a mano preguntan sin el filtro: todavía no hay cuentas de otra sede que esconder. En cuanto se aplica, la siguiente vuelta del padrón (cada hora) mete las 28.

## El bot de WhatsApp para Barcelona (etapa 2, 02/10/2026)

Pedido por Camilo el 02/10/2026: que los conductores de Barcelona abran turno y abran y cierren coches con el bot, como en Madrid. El detalle está en [[Fichaje]] («Los conductores de Barcelona en el bot»).

- **Quién escribe.** Si el teléfono no es de un usuario ni de un conductor de alta, se busca una **cuenta activa de BOLT de Barcelona** con ese teléfono (`externo_sufijo9`). Hace turnos con el nombre de BOLT y sin ficha.
- **Qué coche.** No se comprueba la matrícula contra BOLT ni contra el cuadrante: basta con que esté en Mapon y sea un coche de Barcelona en Vehículos, que se cruzó con BOLT y Mapon en db/173.
- **La regla de la sede** pasa de «un coche de otra sede no se toca» a «**el coche tiene que ser de la sede de la persona**». El motor de Barcelona no se corta ni se suelta nunca: se lleva desde Mapon.
- **La oficina con `/puertas`** (y el desarrollador) abre y cierra los coches de las **dos sedes** (Camilo, 02/10/2026). Los viajes de la empresa siguen siendo solo con coches de Madrid.
- **«Ver mis turnos» y «Código de lavado»** no les salen: Barcelona no tiene Ballenoil, y su planificador (desde el 07/10, con libranzas desde el 06/11) aún no está en el bot. Si lo escriben, se les dice que por el momento no está disponible.
- Sus turnos quedan en el mismo libro (`fichaje_turno`, sin `conductor_id`) y no salen en el panel del planificador de Madrid.

**Sin db/174 el bot no reconocía a nadie de Barcelona**: sin la empresa de cada cuenta no se sabe cuáles son de allí. Se aplicó el 02/10 a las 20:14 y la pasada del padrón de las 20:28 metió las 28 cuentas, con 0 cambiadas y 0 desaparecidas.

Comprobado ese día (`Scripts de análisis/verificar-174-barcelona.js`):
- Los 22 números activos de Barcelona entran en el bot como conductores de Barcelona y abren puertas de su sede.
- Ninguno sale como libre, sugerido, para prestar ni en el alta de Madrid.
- Quedan 70 cuentas viejas sin empresa, que BOLT ya no devuelve en 60 días y ninguna está activa. Cuentan como de Madrid.

**Escalar a otra sede** pide tres cosas, y ninguna es código del bot:
1. su empresa de BOLT en `flota` con su sede;
2. la empresa en `CONFIG_BOLT.flotasOtrasSedes`;
3. sus coches en Vehículos con esa sede.

Ver [[Fichaje]], [[WhatsApp]], [[BOLT]], [[Vehiculos]].

## Las fichas de Barcelona (db/319, 02/12/2026)

Desde db/319 Barcelona tiene fichas, con el **contrato aparte** del de Madrid (Camilo eligió «Contrato aparte»). La regla es la misma que con las horas: **lo de Madrid no las ve**.
- Lo que cuenta «los de alta» lee `conductor_periodo_empleo`, y un contrato de Barcelona no está ahí.
- Lo que lista o busca fichas sin mirar el contrato añade `deMadrid('c')` (`services/repo/sedeFicha.js`).
- La cuenta de BOLT de una ficha de Barcelona va en `sede_conductor_bolt`, no en `conductor_externo.conductor_id`.

El detalle está en [[Barcelona]], «La Plantilla».

### Las ausencias, cada una en su sede (23/12/2026)

Las situaciones de las dos sedes van en la misma tabla, `conductor_estado_hist`, así que lo de Madrid que la lee sin pasar por el contrato lleva su filtro (`services/repo/sedeFicha.js`):
- **`situacionDeMadrid(h, c)`**: el tramo es de una ficha de Madrid y no cae dentro de un contrato de Barcelona. Es para listar y contar.
- **`sinLaOtraSede(h)`**: solo lo segundo, para cuando ya se sabe de qué persona se habla (alguien de Madrid que pasó a Barcelona).

Lo llevan la lista de bajas médicas, los avisos de nómina pendientes, el saldo y los solapes de vacaciones y las ausencias de la nómina. La bitácora, las incorporaciones y las vistas de BI ya parten del contrato de Madrid.

## Barcelona con los módulos de Madrid (16/12/2026, db/331)

Camilo: *«Hagamos un plan para que Barcelona quede también con muchos módulos como Madrid»*. Eligió las **vistas comunes**: las tablas de Barcelona siguen aparte (lo de Madrid no las ve), y por encima hay vistas que juntan las dos sedes con una columna `sede`. Un módulo de Madrid sirve a Barcelona leyendo de ahí y filtrando por su sede. El orden: **flota y taller → portal y bot → RR. HH. → control**. RR. HH. va después porque sus módulos dependen unos de otros, y porque **Barcelona tiene otro convenio** (vacaciones, nóminas y sanciones esperan a su texto). El plan entero está fuera del repositorio (`.claude/plans`).

**Las vistas (db/331).** Solo leen; ninguna pantalla de Madrid las usa hasta que su módulo se monta en Barcelona:

| Vista | Junta | Para |
|---|---|---|
| `v_empleo` | `conductor_periodo_empleo` + `sede_contrato` | los contratos de las dos sedes. `(sede, contrato_id)` es único; `contrato_id` solo, no |
| `v_cuenta_persona` | `conductor_externo` (+ `flota`, + `sede_conductor_bolt`) | cada cuenta de BOLT con su sede y su ficha de hoy (no la histórica) |
| `v_state_log` | `bolt_state_log` + `sede_bolt_state_log` | los cambios de estado de BOLT |
| `v_pedido` | `bolt_order` + `sede_bolt_order` | los pedidos de BOLT, con la matrícula normalizada |

La sede de Madrid es una constante en `v_empleo`, `v_state_log` y `v_pedido`: al filtrar por Barcelona, Postgres ni lee la tabla de Madrid (medido en la copia local: un día de `v_state_log` de Barcelona, 0,7 ms). Con una vista encima, **cambiar el tipo de una columna** de esas tablas pide soltar la vista antes (lo caza `scripts/comprobar-migraciones.js`, que desde el 16/12 ordena las migraciones por número, como el corredor).

**La puerta: `services/sedes.js`.**
- El catálogo (`SEDES`: código, nombre y dónde cuelgan sus pantallas) y `validar(sede)`, que hay que pasar siempre antes de pegar una sede al SQL.
- `MODULOS`: los módulos que ya están en las dos sedes, por su ruta de Madrid. Con eso `permisos.claveDeRuta` lee `/barcelona/<módulo>` como `/<módulo>`, **con su llave de mirar y la de escribir** (las líneas de `RUTA_A_CLAVE` de Plantilla, Selección y ETT devuelven la clave sin más).
- `cocheDeLaSede(col, sede)`: para Madrid es exactamente `nucleo.deLaFlotaVigilada`; para otra sede, el coche tiene que ser suyo.

**La receta de cada módulo:**
1. Sus lecturas pasan a recibir la sede, y Madrid pasa `'madrid'`.
2. Su controlador es una fábrica `crear({ sede })`, que se monta en `modules/Barcelona/barcelona.controller.js`; la pantalla pregunta a su `base`.
3. Entra en `sedes.MODULOS`, en el menú de Barcelona y en `scripts/comprobar-sedes.js`.
4. Lleva su prueba (`test/barcelona-<módulo>.test.js`) y la traza de que Madrid da lo mismo.

`node scripts/comprobar-sedes.js` falla si a un módulo de la lista le falta el montaje, el menú o la prueba, o si sus ficheros leen a pelo lo que solo es de Madrid (una línea que de verdad lo necesita lleva `sede-ok: <por qué>`).

**Ya en las dos sedes:** [[Inspeccion de vehiculos]] (16/12/2026), el **Control «En directo»**, el **Histórico** de Control y el **Call Center** (22/12/2026).

**El Control «En directo»** (21/12/2026, `/control`, ver [[Barcelona#Control (`/barcelona/control`, 21/12/2026)]]) no es una fábrica `crear({ sede })`: Barcelona no tiene Flota viva ni el Cuadrante de Madrid, así que lee lo suyo en `modules/Barcelona/control.service.js` y arma el contrato del cockpit en `barcelona.control.js` (puro), con las reglas de Madrid (`salidaDe`, `proyectar`, `avisosDe`). La pantalla es la de Madrid con su `base`. Las llamadas y el «No saldrá» llevan su sede en una columna (db/335): no vale mirar la sede de la ficha, porque hay fichas de Madrid con cuenta de BOLT de Barcelona.

**El Histórico de Control** (22/12/2026, `/control/historico`) entra con `/control`: no necesita línea propia en `MODULOS`. La cuenta es una (`historico.service.armar`) y cada sede lee lo suyo: Madrid con `parte`, otra sede con `parteDeSede`, a la que se le pasa su «En directo» de ese día.

**El Call Center** (22/12/2026, `/callcenter`, ver [[Barcelona#Call Center (`/barcelona/callcenter`, 22/12/2026)]]) tiene su línea en `MODULOS` y sus lecturas reciben `{ sede }`. En Barcelona solo se lee: lo que se teclea en el de Madrid (`llamada_cc`) no tiene sede. El día que Barcelona quiera registrar a mano, esa tabla necesita su columna.

Cómo se reparte el código, en [[Control#El Histórico y el Call Center, para las dos sedes (22/12/2026)]].

