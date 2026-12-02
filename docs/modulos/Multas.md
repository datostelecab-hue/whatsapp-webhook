---
tags: [modulo, administracion, multas, hoja-de-ruta]
ruta: /multas
codigo: modules/Administracion/multas*
---

# Multas (ítems 10 y 11 de la hoja de ruta)

**Fase 2 de la [[Hoja de ruta]]**, db/313, 30/11/2026. Ignacio: *«Registrar cada multa, atribuirla a un conductor dentro de plazo y dejar el historial»* (ítem 10), y *«que el ERP proponga el conductor y Daiane solo confirme»* (ítem 11).

```
modules/Administracion/multas.sugerencia.js   quién llevaba el coche: BOLT, cuadrante y fichaje (ítem 11)
modules/Administracion/multas.service.js      subir, los plazos, identificar, escalar, por descarte, anular, el aviso
modules/Administracion/multas.repo.js         el SQL (multa)
modules/Administracion/multas.controller.js   /multas
public/assets/js/vistas/Administracion/multas.js
test/multas.test.js
```

## Decidido por Camilo (30/11/2026)

- **Daiane las sube a mano**: los datos y el PDF. Angie (Formentera) se las manda por correo. Leer ese correo solo, como el [[Ausencias#El fichero FIE de la gestoría (db/312, 27/11/2026)|FIE]], queda para más adelante, cuando se sepa a qué buzón llegan y cómo vienen.
- **Las tres fuentes** para proponer al conductor: BOLT, el cuadrante y el fichaje del turno.
- **El titular «por descarte»** es el **planificado** en ese turno.
- **Solo constancia**: la multa atribuida sale en el historial del conductor con su número e importe. No se descuenta nada desde aquí.

## El camino

`pendiente` (por identificar) → `atribuida`, o `pendiente` → `escalada` → `atribuida`. Cualquiera puede acabar en `anulada`, con su motivo: nada se borra.

1. **Daiane la sube** («Subir una multa»). Rellena el organismo, el expediente, la matrícula, el día y la hora de la infracción, el importe, la fecha límite para identificar al conductor y, si quiere, lo que dice la denuncia. Adjunta el PDF.
   - La misma denuncia (organismo + expediente) no entra dos veces, salvo que la anterior esté anulada.
   - Al subirla, el ERP calcula los plazos y la sugerencia, y le nace a Daiane una **tarjeta** (función «multas»).
2. **Los plazos** (A2 y A3: calendario laboral y [[Parametros]]):
   - **Urgente** si quedan menos de **5 días hábiles** hasta la fecha límite al subirla. Tiene **24 horas hábiles** para resolverla.
   - Si no, hay que identificarla **5 días hábiles antes** de la fecha límite. El ERP le **avisa** cuando faltan **10** (tarea `multas.avisos`, cada día a las 08:30).
   - Los cuatro números están en Parámetros. La lista se ordena por fecha límite, con semáforo.
3. **Daiane la identifica**: elige al conductor (los candidatos del ERP salen arriba). Si elige a alguien que el ERP no propuso, tiene que escribir la evidencia. Lo que respaldaba a esa persona queda guardado como evidencia.
4. **Si no se puede identificar, la escala**, con el motivo. Le nace una tarjeta a Ignacio (función «multas_escalado»). **Angie no tiene usuario**: se le avisa por correo aparte, y la pantalla lo recuerda. Ignacio puede:
   - **atribuirla por descarte** al titular del turno, el planificado. La evidencia es lo que dice el cuadrante, más el motivo de la escalada;
   - o **elegir al conductor** a mano, con su evidencia.
5. **Lo que se mide** (Ignacio: *«si Daiane valida en plazo, no cuántas multas se identifican»*). Al identificarla o escalarla se guarda si fue dentro de su plazo (`en_plazo`), y la lista enseña el % resuelto en plazo.

## La sugerencia de conductor (ítem 11)

`multas.sugerencia.sugerir(matricula, instante)`. Cada fuente da un candidato con el dato que lo respalda:

| Fuente | Qué mira | Cuándo vale |
|---|---|---|
| **BOLT** | quién estaba conectado con ese coche (`fv_tramo`, con las cuentas prestadas) | dentro de un tramo conectado, o a menos de **media hora** del último rastro, la misma regla que [[Sanciones de velocidad]]. Más allá queda como nota, no como prueba |
| **Cuadrante** | a quién le tocaba el coche en ese turno (`f_cobertura`, sin vacaciones, bajas ni libranzas) | siempre que haya plan ese día |
| **Fichaje del turno** | quién fichó el turno con esa matrícula ([[Fichaje]]) | si fichó |

- **El turno de una hora**: el día va de 05:00 a 17:00, y la noche de 17:00 a 05:00 (la de madrugada es la noche de la víspera). Las horas salen de `services/nucleo`.
- **Dudosa** si:
  - cae en un **cambio de turno** (a menos de 60 min de las 05:00 o de las 17:00; el parámetro es `multas.cambio_turno_minutos`);
  - las fuentes **no dicen la misma persona**;
  - o **ninguna** sabe quién lo llevaba.
- Si no es dudosa, la propone.
- **El titular por descarte**: el planificado en ese turno, si el cuadrante tiene a una sola persona.
- La sugerencia se **guarda** con la multa: es la evidencia. Con «Volver a calcular» se rehace, por ejemplo si BOLT todavía no tenía datos de esa hora. Una fuente que falla no tumba las otras: queda como nota.

> [!warning] Choca: el coche dado de baja
> `f_cobertura` solo mira las plazas vivas. Si el coche ya está dado de baja, el cuadrante no lo encuentra y la multa se queda sin titular por descarte. Siguen valiendo BOLT y el fichaje, y si no, se elige a mano. Al subirla, la pantalla avisa si el coche está de baja o si la matrícula no es de la flota.

## El historial del conductor (ítem 9, segunda parte)

En el expediente de RR. HH. de la ficha de Plantilla ([[Conductores#El expediente de RR. HH. (26/11/2026)]]), la sección **«Multas de tráfico»** muestra el número, el importe total y cada multa atribuida por fecha (y si fue por descarte). Sale con la llave `/multas`. Con esto **el ítem 9 está completo**.

## Llaves

- `/multas`: ver el listado. Daiane, Ignacio y Diana (*«Diana ve el listado completo con su estado hasta el cierre»*).
- `/multas/gestionar`: subir, identificar, escalar y anular. Daiane.
- `/multas/escalado`: decidir las escaladas. Ignacio.

Las tres son `manual`, y las dos de dentro **no** son `escribir`: Ignacio decide las escaladas por POST sin tener la de gestionar. Cada acción la comprueba el servicio. El PDF es un adjunto de dueño `multa`: lo ve quien tiene `/multas` y lo sube quien tiene `/multas/gestionar`.

Todo va al libro de auditoría (`auditoria_vigilar('multa')`). El número del menú (`multas.pendientes`) cuenta las pendientes para Daiane y las escaladas para Ignacio.

## Ver todo lo demás

En la ficha de una multa, «Quién llevaba el coche» enlaza a [[Quien tenia el coche]] con la matrícula, el día y la hora ya puestos (02/12/2026), para quien tenga su llave. Allí salen también las puertas, el motor, Mapon, los repostajes, los excesos y quién tuvo el coche por última vez, y se descarga el justificante.

## Lo que falta

- **Leer el correo de Angie**, cuando se sepa el buzón y el formato.
- **Angie** sin usuario: la escalada solo le llega a Ignacio.
- El **descuento** de una multa al conductor, si un día se decide (hoy, solo constancia; iría por [[Descuentos en nomina]]).

Relacionado: [[Hoja de ruta]] · [[Administracion]] · [[Organizacion]] · [[Parametros]] · [[Calendario laboral]] · [[Sanciones de velocidad]]
