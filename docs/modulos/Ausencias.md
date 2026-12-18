---
tags: [modulo, rrhh, ausencias, absentismo]
ruta: /ausencias
codigo: modules/RRHH/ausencias*
---

# Ausencias (las que valida RR. HH.)

**Módulo 1, primera parte**, del [[Plan RRHH y nominas]] (25/11/2026, db/289). El encargo: *«El ERP asigna ausencias automáticamente a quien no ficha. Ninguna ausencia se descuenta como absentismo sin validación. Tarea diaria para Diana: revisar las ausencias nuevas y confirmar que no son una baja médica»*. Lo que espera al fichero del INSS (bajas, prórrogas, reincorporación) es la segunda parte.

```
modules/RRHH/ausencias.repo.js        el SQL (ausencia_rrhh, plantilla propia, % de baja)
modules/RRHH/ausencias.service.js     la detección, la tarjeta, decidir, el % de baja
modules/RRHH/ausencias.controller.js  /ausencias
public/assets/js/vistas/RRHH/ausencias.js
test/ausencias-rrhh.test.js
```

## De dónde sale una ausencia

De la [[Bitacora]], con **su** regla: con plaza, le tocaba, y no salió sin nada que lo explique (ni horas, ni J, ni libranza, vacaciones, baja o permiso, ni una situación sin marca). La regla vive **una sola vez**, en `bitacora.service.claseDelDia`, y la usan el [[Promedio de horas]] de la casa y esta pantalla: la bandeja de Diana y la letra de la persona no pueden decir cosas distintas del mismo día.

Decidido por Camilo el 25/11/2026:
- **Solo plantilla propia** (un contrato propio que cubre ese día). La nómina de la ETT la hace la agencia.
- **Desde el 26/10/2026**: las nóminas van **del 26 al 25** (`nomina.dia_corte` en [[Parametros]]), y el 26/10 es donde empieza la de noviembre. Lo de antes no se toca.

## Cada día a las 13:00

La tarea `ausencias.detectar` ([[Tareas programadas]]) a esa hora ya tiene las horas del turno de noche de ayer, que entran hasta las 12:00:
- Las ausencias nuevas hasta ayer se apuntan **pendientes** (`ausencia_rrhh`, una por persona y día).
- **La que ya no es ausencia** (le pusieron una J, entraron sus horas, una libranza, unas vacaciones) se cierra sola: «Ya no es ausencia».
- **La que cae dentro de una baja médica o un permiso se reclasifica sola**, también si ya estaba decidida («es retroactivo», dice el encargo). La baja se mira en la base, no en la caché de la bitácora.
- **La que vuelve a serlo** (se anuló la J, se borró la baja) vuelve a pendiente.
- Si hay nuevas, **nace la tarjeta del día** en el [[Tablero de tareas]] («Revisar N ausencias nuevas»), a quien tenga la función **«ausencias_validar»** ([[Organizacion]], el puesto de Diana), con plazo de un día. **Se cierra sola** cuando no queda ninguna de las suyas por revisar. Si vence, avisa a Ignacio, como todas.

## Lo que decide RR. HH.

En `/ausencias` (menú RR. HH. → Ausencias, con su número de pendientes), con la llave `/ausencias/validar`:

| Decisión | Qué pasa |
| --- | --- |
| **Injustificada** | Cuenta como **absentismo**: ese día no devenga salario (cuando llegue el módulo 4, a la nómina). |
| **Justificada** | Con nota obligatoria. No es absentismo. La bitácora no cambia. |
| **Baja médica** | Se abre la baja en su ficha (la misma puerta que Plantilla y la Ticketera), del día que se diga al que se diga (o abierta). Las ausencias suyas de esas fechas se resuelven con ella. |
| **Permiso** | Igual, con su tipo del convenio (art. 22). |

- **Varias a la vez**: se marcan las casillas y «Injustificadas» o «Justificadas». La baja y el permiso, de una en una, porque llevan fechas.
- **El justificante**, en el bloque «Justificante» de la ficha ([[Almacen de ficheros|adjuntos]], dueño `ausencia_rrhh`).
- Lo ya decidido se puede cambiar entre injustificada y justificada. Una baja o un permiso no se deshace aquí: se corrige en Plantilla, y la detección siguiente la vuelve a poner pendiente si hace falta.
- La ficha enseña los **días seguidos sin salir** (tres o más suelen ser una baja), las **llamadas de Control** de ese día y sus otras ausencias.
- **Todo al libro de auditoría** (`auditoria_vigilar`): quién, cuándo y con qué baja. Lo que hace el sistema lleva `automatica`.

## Desde el corte del 26/11/2026 las confirma Tráfico (db/311, 27/11/2026)

Camilo: *«a partir de ayer, que empieza el corte del mes, tienen que confirmarlas Tráfico, o darlas como justificadas, Diana no»*.

- **Quién**: **William y Ángel**. Tienen la llave `/ausencias/trafico` (y `/ausencias` para entrar) y la función «Confirma las ausencias de cada día (Tráfico)». La tarjeta diaria de las ausencias nuevas les nace a ellos. Las tarjetas que seguían abiertas desde el 27/11 se pasaron a William.
- **Qué deciden**, en las ausencias **del 26/11 en adelante**:
  - **Injustificada**: absentismo, como siempre.
  - **Justificada**: pide **las horas** (por defecto 8) y el motivo. **Su J de Tráfico nace ya aprobada** con esas horas, sin pasar por la cola de J, porque lo decidieron ellos. Desde db/334 (18/12/2026) nace aprobada en los pasos que le tocan a quien la confirma: el jefe de control, la primera aprobación; William, también la reaprobación. Sin la función, espera en la cola como cualquier J ([[Control#Las dos aprobaciones de las J (18/12/2026, db/334)]]). La J dice «Ausencia justificada por Tráfico: …».
- **Lo que sigue siendo de RR. HH.** (Diana, `/ausencias/validar`): las ausencias **de antes del 26/11** y **abrir una baja médica o un permiso**, sea del día que sea. Si Tráfico ve que es una baja, avisa a RR. HH.
- El servidor no deja a cada uno decidir lo del otro: lo dice con el nombre y el día de la ausencia.
- En los pendientes del día 20 (ítem 7), la tarjeta de ausencias sin validar va también a Tráfico.

## El % de plantilla de baja

En las cifras de arriba, el de hoy: plantilla propia de alta con una baja médica abierta (el 25/11/2026, 30 de 161, un 18,6 %; el encargo decía «en torno al 17 %»). En **«Plantilla de baja»**, los últimos 90 días y la media de cada mes, con su día más alto y más bajo, desde el 01/07/2026.

## Llaves

- `/ausencias`: mirarlas y el % de baja. Diana e Ignacio (db/289).
- `/ausencias/validar`: decidir y subir el justificante. Diana.

Son datos de salud: no se dan a nadie más sin pensarlo.

## Los permisos: quién los valida y su saldo (db/290)

El encargo: *«Permisos retribuidos: validador configurable (de momento, Diana), con el saldo por conductor y tipo de permiso siempre visible según el convenio. Se pueden modificar o anular, con registro y recálculo del saldo»*. Decidido por Camilo el 25/11/2026: **la llave en todas las puertas, también los asuntos propios**, y **pasarse del convenio avisa y pide motivo**.

```
services/aprobarPermisos.js              la llave '/permisos/aprobar' (como la de vacaciones, pero de varias personas)
modules/Conductores/permisosConvenio.js  lo que da cada permiso, lo que lleva cada persona y el aviso
test/permisos-convenio.test.js
```

- **La llave `/permisos/aprobar`** (en /usuarios, «Aprobaciones»; de inicio, Diana): sin ella nadie pone, cambia ni borra un permiso retribuido o unos asuntos propios, por ninguna puerta: Plantilla (añadir una ausencia, cambiar la situación, corregirla, borrarla, corregir unas vacaciones a permiso), la Ticketera (aplicar) y Ausencias. Se mira en la matriz de verdad: ni el superadmin ni el desarrollador validan por su rol.
- **Lo que da cada uno** sale del catálogo del convenio (`leave_type`, art. 22) y se ve al elegirlo: «Fallecimiento… · 2 días laborables por hecho causante (+2 días si requiere desplazamiento)».
  - **Por hecho causante** (matrimonio 15 naturales, enfermedad grave 5 laborables, fallecimiento 2, traslado 1): se mira cada permiso.
  - **Al año** (asuntos propios 2 días, acompañamiento médico 8 h): se suman los del año natural. Cada día de un permiso por horas cuenta 8 h.
  - Lo indispensable, el crédito sindical, las reducciones y la lactancia no tienen un número de días que contar.
  - **Laborables** = los que le tocaba trabajar: la semana menos lo que libra (su plaza o, sin plaza, lo apuntado).
- **Si se pasa**, no se guarda a la primera: sale lo que da el convenio y lo que llevaría, y para guardarlo hay que decir por qué (`Dialogo.loQuePide`, la misma pieza en las tres pantallas). El motivo queda en el del tramo («Más de lo que da el convenio (…): Desplazamiento a Galicia») y con él en el libro.
- **El saldo**, en la ficha de Vacaciones: bloque «Permisos del convenio», con lo que lleva este año de cada tipo y lo que le queda de los que son al año. Se recalcula al leer: cambiar o borrar un permiso lo cambia en el momento.
- **Las semillas de los roles ya no reparten lo marcado `manual`** (`services/permisos.js`, `G`): las llaves de Ausencias, que son datos de salud, se dan una a una.

## Las bajas médicas y sus partes (db/303, 26/11/2026)

La pestaña **«Bajas médicas»** de esta pantalla. El encargo: *«bajas nuevas, prórrogas o confirmaciones, rectificaciones y altas, con la fecha prevista de cada una… Dos días hábiles antes del fin previsto, comprobar si hay prórroga. Solo si se confirma el alta se crea una tarjeta a Diana para la reincorporación y se avisa a planificación»*. Camilo, 26/11/2026: **a mano** hasta que llegue el fichero del INSS (que meterá los mismos partes, `origen` 'fie'); con el alta **vuelve al día siguiente**; los apunta quien valida ausencias; el aviso, al área de **Planificación**.

```
modules/RRHH/bajas.service.js   los partes, las tarjetas y la tarea diaria
modules/RRHH/bajas.repo.js      el SQL (baja_parte)
public/assets/js/vistas/RRHH/bajas.js
test/bajas-medicas.test.js
```

- **La baja sigue siendo la situación «baja médica» de su ficha** (la que manda en el planificador y la bitácora). Cada parte (`baja_parte`) la mueve:

| Parte | Qué hace |
|---|---|
| **Baja** | la abre desde ese día (la misma puerta que Plantilla), con la fecha prevista y la contingencia (común, accidente no laboral, enfermedad profesional, accidente de trabajo) |
| **Confirmación (prórroga)** | cambia la fecha prevista (`hasta_previsto`) |
| **Alta** | la cierra **el día del alta**; vuelve al siguiente. Nace la tarjeta de **reincorporación** a quien valida ausencias y un **aviso al área de Planificación** («X vuelve de baja médica el dd/mm»), que se da por visto cuando ya está en el planificador ese día, o caduca |
| **Rectificación** | corrige el primer día o la fecha prevista, con motivo |

- **Cada día a las 08:00** (`bajas.revisar`, desde el 27/11/2026): a la baja abierta cuyo fin previsto está a **dos días hábiles** o menos (o ya pasó) le nace una tarjeta, «comprobar si hay prórroga o alta». Se cierra sola con la confirmación o el alta.
- **Los partes escaneados**, en la baja (adjuntos, dueño `baja_medica`), con las mismas llaves.
- La lista: abiertas y cerradas en 60 días, cómo va cada una (en plazo, comprobar, fin previsto pasado, sin fecha prevista, con el alta) y los partes de los últimos 7 días. Cada baja se abre en un panel (la lista de Ausencias usa la dirección para sus fichas); desde una tarjeta, `/ausencias?vista=bajas&baja=ID`.
- **Al empezar** (producción, 26/11/2026): 15 bajas abiertas de gente de alta, **ninguna con fecha prevista**: no nace ninguna tarjeta hasta que se apunten partes.

### Bajas médicas y el FIE, en una sola pestaña (30/11/2026)

Camilo, con el FIE ya aplicado: *«Este módulo no sobra, sabiendo que está ya el módulo de FIE?»*. Decidió **juntarlas**:
- **El FIE es la fuente.** «Fichero FIE» deja de ser una pestaña. Es el botón principal de «Bajas médicas» y abre su lista en el mismo sitio; «Volver a las bajas» regresa. La dirección de antes, `/ausencias?vista=fie`, sigue abriéndolo.
- **Cada baja trae lo de su proceso del FIE** (`fie.service.paraBajas`, el mismo cruce que la previa: el proceso de la misma persona que se solapa con la baja, el más nuevo):
  - la **contingencia**, si ningún parte la trae. Antes solo se guardaba cuando el FIE abría la baja, y salía «—» en las que encontraba ya apuntadas;
  - en el panel, la **próxima revisión** y de qué FIE es.
- Lo que **no sale en ningún FIE** (plantilla propia desde el 27/09) lleva la marca «No sale en el FIE». Tiene su número arriba y su filtro («Fichero FIE»: las lleva el FIE / no salen / fuera del FIE, que es ETT o anteriores). No se toca sola.
- Si la lleva el FIE y está en automático, la revisión pasada ya no dice «falta el parte», sino **«Revisión del dd/mm pasada: el FIE no trae nada nuevo»**. La tarjeta de las 08:00 lo explica igual.
- **A mano, solo lo que el FIE no trae** (ETT, o una baja que aún no ha llegado): «Parte a mano» es un botón secundario, y en el panel los partes van bajo «A mano», sin botón principal. Si no coincide, manda el FIE.
- Las notas de arriba dicen cómo va el FIE: automático o en previa, el último fichero, los procesos por aplicar y los que no casan con nadie.

## El fichero FIE de la gestoría (db/312, 27/11/2026)

Camilo: *«este es el fichero FIE el cual nos pasa la gestoría todos los días, en el cual nos dice quién verdaderamente está de baja médica, la fecha de baja y la fecha de alta (…) si alguien en Telecab pone la fecha de alta y de baja de una baja médica que no coincide con el Excel de la gestoría, este Excel lo corrige ya que es lo legal (…) la verificación empieza desde el 27 de septiembre»*.

```
modules/RRHH/fie.js           leer el Excel (puro): columnas por su cabecera
modules/RRHH/fie.service.js   el buzón, importar, el plan, la previa y aplicar
modules/RRHH/fie.repo.js      el SQL (fie_proceso)
public/assets/js/vistas/RRHH/fie.js   el «Fichero FIE» (dentro de «Bajas médicas» desde el 30/11)
test/fie.test.js
```

- **Cómo llega**: la gestoría se lo manda a Diana cada día y ella lo **reenvía a datos@telecab.es**, el buzón de los repostajes.
  - **Cada hora** (`rrhh.fie`) se leen ahí, en solo lectura, los correos con **«FIE» como palabra en el asunto** y su Excel, de INBOX y Spam: desde el 27/09 la primera vez, y luego desde diez días antes del último fichero.
  - **11/12/2026:** el FIE del 09/12 llegó directo de la gestoría con el asunto «FIE» a secas, y el filtro de entonces (solo «FICHERO FIE») lo dejó pasar: hubo que subirlo a mano. Desde ahora vale cualquier asunto con FIE como palabra (`esCorreoFie`). El nombre del Excel también cambió: «FICHERO+FIE+1 - 2026-12-09T101337.212.xlsx». Su fecha ya se lee de las dos formas (antes salía la del último registro, el 08/12).
  - La tarea deja apuntado en `tarea_programada_vez.resultado` cuántos correos y ficheros leyó, cuántos eran nuevos y qué aplicó. Antes salía «_sin_guardar» y no se veía si leía algo.
  - El lector del buzón (`correo.leerCorreos`) ya baja también los adjuntos (`adjuntos`).
  - Cada fichero entra una vez, por su huella (`fichero_importado` tipo 'fie', con el original). Uno vacío es un día sin novedades.
  - También se puede subir a mano («Subir un FIE»).
- **El Excel** es la hoja «Report» de la Seguridad Social: la fila 2 son las cabeceras y desde la 3 va un proceso de IT por fila.
  - De cada proceso se guarda (`fie_proceso`, uno por persona y fecha de baja, con lo último que dijo un FIE del mismo día o posterior):
    - el **IPF**, que es el documento con un dígito delante;
    - la **Fecha Baja IT**, la **Fecha Fin IT** (vacía = sin alta) y su causa;
    - la contingencia (1 común, 2 accidente no laboral, 3 accidente de trabajo, 4 enfermedad profesional);
    - la recaída, la **próxima revisión médica** y si el **parte de baja** o el **de alta** está **anulado**.
- **Se cruza por el documento** con la ficha. Si no hay nadie con ese documento, sale «sin ficha». Si hay dos, no se adivina.
- **Lo que hace con las bajas del ERP** (el FIE manda). La **Fecha Fin IT es el día del alta**: vuelve al día siguiente, como el alta a mano. En el ERP una baja larga suele estar **partida en tramos** (uno por parte), y a veces **empieza antes** que el FIE. Con los tramos que tocan el proceso:
  - el que **empieza antes** se **corta** el día anterior. Lo de antes **no se borra**, porque puede ser de un proceso anterior al 27/09: queda en «bajas del ERP sin FIE» para revisarlo;
  - el primero que empieza dentro es **la baja del proceso**:
    - se le pone su **primer día** (rectificación);
    - su **alta**: parte de alta y, si vuelve de hoy en adelante, la tarjeta de reincorporación y el aviso a Planificación;
    - o **se reabre**, si el FIE no tiene alta o la tiene anulada;
    - y su **próxima revisión** como fecha prevista (parte de confirmación);
  - los demás que **caben dentro** son trozos de la misma: **se juntan** (se quitan, con su parte de rectificación);
  - uno que **sigue después del alta** es de la baja siguiente (una recaída): **empieza al día siguiente**;
  - si no hay ninguna, **se abre**;
  - con el **parte de baja anulado**, se **quita** la baja de ese día;
  - si la persona **ya no está en la empresa**, la baja **acaba con su contrato**: sin alta en el FIE no se reabre, sino que se cierra el último día del contrato, y un proceso que empieza después de irse no se toca. Lo vio la primera previa de producción, el 27/11: tres personas que se fueron el mismo día de su «alta».

  Cada cambio lleva su parte con `origen` 'fie' y va al libro de auditoría (origen 'fie').
- **Una baja del ERP** de la plantilla propia desde el 27/09 que **no sale en ningún FIE** se **señala** en la pestaña para revisarla. No se toca: el FIE de cada día solo trae lo que cambia.
- **Primero una previa, luego automático** (Camilo):
  - hasta que alguien con la llave de validar ausencias pulsa **«Aplicar»**, la pestaña solo enseña lo que cambiaría;
  - el primer «Aplicar» enciende `fie_automatico` (config_app), y desde entonces cada FIE nuevo se aplica solo en la vuelta de cada hora;
  - un proceso que falla queda «Error», con el porqué, y se vuelve a intentar.
- **Quién lo ve**: el botón «Fichero FIE» de «Bajas médicas» (era una pestaña hasta el 30/11), solo con la llave `/ausencias/validar` (datos de salud). La lectura automática no corre en modo pruebas.
- **La primera vuelta en producción** (27/11, 19:00): **36 ficheros** (del 29/09 al 27/11), **87 procesos de 70 personas**. En la previa: 54 con cambios, 31 que ya cuadran, 2 documentos sin ficha y 10 bajas del ERP sin FIE. Las 16 «reabrir» son de gente que sigue en la empresa y no ha tenido horas desde su «alta» del ERP (en 10 de ellas, ese «alta» era el fin previsto).
- **Comprobado el 27/11 en solo lectura** con el FIE de ese día (8 procesos, todos con ficha). Saldrían:
  - 1 que ya cuadra;
  - 1 baja partida que se junta y se cierra el 13/11, y su recaída reabierta;
  - 4 que se reabren, porque en el ERP tenían el fin previsto como alta;
  - 1 que empieza antes en el ERP (10/09, contra el 22/10 del FIE) y se corta;
  - 1 alta nueva.

## La baja por paternidad o maternidad (11/12/2026, db/325)

Camilo: «Hay que crear un nuevo estado llamado baja por paternidad o maternidad». Es la situación `nacimiento` («Baja por paternidad o maternidad»). Hasta ese día se apuntaba como «Permiso retribuido» o como «Baja médica», y no es ninguna de las dos: no es una IT ni un permiso del convenio, y la paga la Seguridad Social.

**Lo que da la ley.** Es el permiso por nacimiento y cuidado del menor del **art. 48.4 del Estatuto de los Trabajadores**. Desde el **Real Decreto-ley 42/2026**, de 24 de noviembre (BOE del 25/11/2026, en vigor el 26/11/2026), son **20 semanas por progenitor**:

| Tramo | Semanas | Cuándo |
|---|---|---|
| Obligatorias | 6 | ininterrumpidas, justo después del parto, a jornada completa |
| Flexibles | 11 | hasta que el niño cumple 12 meses; la madre biológica puede adelantar hasta 4 antes del parto |
| Cuidado del menor | 3 | hasta que el niño cumple 8 años |

- En familias **monoparentales**, 34 semanas (6 + 22 + 6).
- Para los nacidos **antes del 26/11/2026** eran 19 semanas (Real Decreto-ley 9/2025): 6 + 11 + 2. La semana nueva se puede pedir desde el 01/03/2027.
- Es individual e intransferible, y la paga la Seguridad Social al 100 %.
- El real decreto-ley tiene que convalidarlo el Congreso en 30 días. Si no lo convalidara, volverían a ser 19 semanas.
- **El convenio VTC de Madrid** (BOCM 24/08/2024) **no lo amplía**: no da días propios por nacimiento. Solo dice que interrumpe el periodo de prueba (art. 10) y que las vacaciones que coincidan con él se cogen después, aunque haya acabado el año (art. 21). La lactancia sí es suya (art. 22.i y k): una hora al día hasta los 9 meses, o media hora menos de jornada, o 16 días laborables seguidos al acabar la baja.

**Lo que eligió Camilo:**
- **No suma horas** en la nómina ni en «Tu nómina hasta hoy» del portal: la paga la Seguridad Social. Esos días salen del objetivo del mes y del tope del salario, como los días sin contrato (ver [[Nominas#La baja por paternidad o maternidad (11/12/2026, db/325)]]).
- **Sí genera vacaciones**: cada día, como uno trabajado, con el tope de 1,85 al mes ([[Vacaciones]]).
- **Libera la plaza**, como las vacaciones: en el planificador su coche sale como hueco que cubrir, con su grupo «Planificado pero de PATERNIDAD o MATERNIDAD» y, al acabar, «Vuelve de paternidad o maternidad».
- **Las seis que ya estaban apuntadas** con otra situación pasan a esta con la migración (fichas 23, 322, 99 y 317). Ver la cabecera de `db/325`.

**Cómo se ve.**
- En la Bitácora es una **«N»**, en rosa (`--tc-nac`). No es una falta, no baja la media y ese día no se piden horas debidas.
- En el convenio (`/convenio`) resta de la jornada con su asiento `BIRTH_CHILDCARE`, que no lo paga la empresa ni es absentismo.
- Unas vacaciones que pisa se recortan y quedan para que RR. HH. decida, igual que con una baja médica (db/292).

**Se pone desde la Plantilla** («Cambiar situación» o «Añadir ausencia»), con su fecha de vuelta. No lleva llave propia. Si con ella la persona pasa de las semanas que da la ley en los 12 meses que acaban con este tramo, **pide un motivo**, como los permisos del convenio. El ERP no sabe cuándo nació el niño, así que cuenta 20 semanas si el tramo empieza desde el 26/11/2026 y 19 si empieza antes. El motivo queda en el tramo: una familia monoparental, un parto múltiple, un prematuro… (`permisosConvenio.revisarNacimiento`).

## Lo que falta (segunda parte del módulo 1)

- Lo retroactivo **con la nómina ya cerrada**: un FIE que cambia una baja de un mes ya pagado no rehace esa nómina; habría que proponer la corrección en la siguiente (va con el módulo 4).
- Lo retroactivo **con la nómina ya cerrada**: proponer la corrección en la rectificación o en la nómina siguiente (va con el módulo 4).

Relacionado: [[Plan RRHH y nominas]] · [[Bitacora]] · [[Conductores]] · [[RRHH]] · [[Tablero de tareas]]
