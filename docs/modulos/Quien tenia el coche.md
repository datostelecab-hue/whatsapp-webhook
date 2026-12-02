---
tags: [modulo, administracion, flota, multas]
aliases: [¿Quién tenía el coche?, Quién tenía el coche]
ruta: /quien-tenia-el-coche
codigo: modules/Administracion/quienCoche*
fecha: 2026-12-02
---

# ¿Quién tenía el coche?

Camilo, 02/12/2026: *«Vamos a hacer un módulo nuevo en Madrid para administración, en la cual compruebe por hora y fecha quién pudo haber tenido el coche. Quién fue el último que tenía el coche, quién estaba planificado, quién estaba o no en el bot, quién estaba conectado en BOLT con dicha matrícula, etc.»*

Se pone una **matrícula**, un **día** y una **hora**, y sale lo que dice cada fuente en una ventana de **12 h antes y 3 h después**. Solo lee: no escribe nada.

```
modules/Administracion/quienCoche.service.js      lee cada fuente, las pone en secciones (pantalla y PDF)
modules/Administracion/quienCoche.repo.js         el SQL, una consulta por fuente
modules/Administracion/quienCoche.pdf.js          el justificante
modules/Administracion/quienCoche.controller.js   /quien-tenia-el-coche
modules/Administracion/vistas/quien-coche.ejs · public/assets/js/vistas/Administracion/quienCoche.js
services/mapon.js → recorridoUnidad               los trayectos y paradas de un coche, en el momento
test/quien-coche.test.js
```

## Lo que decidió Camilo

- **Llave propia**, `/quien-tenia-el-coche`, `manual`: no la reparte ningún rol y se da persona a persona en /usuarios. El superadmin y el desarrollador entran por su rol.
- **Mapon, en el momento**: se le pregunta dónde estaba el coche y a quién le atribuyó el trayecto. Es la única pantalla que llama a Mapon en vivo (ver [[Mapon#Quién llama a Mapon]]).
- **Justificante en PDF**, con quién consultó y cuándo.

## Lo que sale

Arriba:
- **El coche**: el turno de esa hora, si cae cerca de un relevo, su estado en Vehículos ese día, si está de baja, y si BOLT y Mapon lo conocen.
- **Lo más probable**: la misma propuesta que [[Multas]] (`multas.sugerencia.sugerir`): BOLT, cuadrante y fichaje, con su regla de dudosa (un cambio de turno, o fuentes que no dicen la misma persona) y el titular por descarte.
- **Lo último que se sabe antes de esa hora**, fuente a fuente (BOLT, bot, puertas, Mapon), lo más reciente primero.

Y una sección por fuente. Cada una lleva su resumen y una tabla «cuándo · quién · qué». Lo que cubre la hora consultada va resaltado y lo posterior, en gris.

| Sección | De dónde | Qué dice |
|---|---|---|
| **BOLT** | `fv_tramo`, con las cuentas prestadas (`cuenta_fantasma`) | quién estaba conectado con el coche. Los tramos seguidos de la misma persona se juntan. «Desconectado» es quien se quedó el coche con la app cerrada. Avisa si BOLT aún no tiene datos de esa hora |
| **Cuadrante y bot de los planificados** | los titulares de las plazas del coche en el turno de esa hora y en el anterior, cruzados con `f_cobertura` (quién trabajó), y `fichaje_turno` | a quién le tocaba el coche; si no trabajaba ese día, por qué (vacaciones, baja…, o «libraba o lo relevaron»); y si abrió turno en el bot con ESTE coche, con OTRO o con ninguno |
| **Turnos del bot** | `fichaje_turno` con la matrícula | quién fichó turnos o viajes con el coche, y el último antes de esa hora |
| **Puertas y motor** | `puerta_comando` y `fichaje_orden_motor` | quién abrió o cerró (bot o ERP), y los bloqueos y sueltas del motor |
| **Mapon** | `route/list` en el momento (2 h antes y 1 h después) del equipo que llevaba el coche **ese día** (el de sus trayectos o turnos más cercanos; si no, el de hoy), `fv_ruta` (lo guardado, solo de esa matrícula) y `mapon_zona_evento` | en marcha o parado y dónde, el conductor que Mapon atribuyó a cada trayecto (su persona sale del último turno del bot que usó ese conductor de Mapon), el punto del GPS con enlace al mapa, y las entradas y salidas de zonas |
| **Repostajes y excesos** | `repostaje` y `velocidad_exceso` | la persona de la tarjeta y quién conducía en cada exceso |

- **Cada fuente se lee por su lado.** La que falla sale con su error y las demás salen igual. Si Mapon no contesta, van sus trayectos guardados, sin direcciones ni paradas.
- **Solo Madrid.** Un coche de Barcelona se rechaza. Una matrícula que no está en Vehículos pero sí en BOLT se consulta igual, sin cuadrante.

## El justificante

`GET /quien-tenia-el-coche/api/justificante` devuelve un PDF A4 con:
- la cabecera de la casa;
- los datos de la consulta y quién la hizo y cuándo;
- lo más probable y lo último que se sabe antes;
- una tabla por fuente.

La hora consultada va en amarillo, lo posterior en gris, y cada página lleva su pie. La pantalla lo pide por `fetch`: si el servidor se niega, enseña el error.

## Enlaces

- **La dirección lleva la consulta** (`?matricula=&fecha=aaaa-mm-dd&hora=hh:mm`), así que se puede mandar y se abre ya consultada.
- **Desde una multa**: en la ficha, «Quién llevaba el coche» tiene el enlace «Ver todo lo que se sabe de este coche a esa hora» para quien tiene la llave.

## La revisión del 02/12/2026

Ocho agentes revisaron el módulo y confirmaron doce fallos, todos arreglados con su prueba en `test/quien-coche.test.js`:
- **El cuadrante** no enseñaba nunca a un planificado ausente (ver [[Trampas conocidas]], «`f_cobertura(…, TRUE)` no trae a los ausentes»). Ahora sale con su motivo.
- **«Lo último que se sabe»** ponía «Conectado» a quien BOLT tenía desconectado.
- **Con una matrícula repetida** (una ficha vieja dada de baja), se cogía una ficha al azar. Ahora manda la viva, y la muerta no se ofrece para elegir.
- **Mapon**:
  - se le preguntaba por el equipo de hoy, no por el de ese día;
  - una respuesta vacía escondía los trayectos guardados y decía «parado»;
  - entraban trayectos que ese equipo hizo montado en otro coche.
- **BOLT**:
  - un tramo abierto daba por «conectado a esa hora» a quien BOLT no veía desde hacía horas. Ahora vale hasta su última señal, con la media hora de Multas;
  - una cuenta prestada que cambia de dueño a medianoche juntaba a dos personas en una fila;
  - el desempate del último tramo (lo arregló la otra sesión, `afc94080`).
- **Las horas** salían como «09:60» (ver [[Trampas conocidas]]).
- **Un día que no existe** (31/11) se consultaba como el siguiente. Ahora se rechaza.
- **El PDF** borraba las letras que no son Latin-1: «ȘTEFAN» salía «TEFAN». Ahora se transliteran, y los caracteres de control ya no lo tumban.
- **La pantalla**:
  - «9:05» se convertía en «90:5»;
  - el botón del justificante podía descargar la consulta anterior;
  - con la sesión caducada, la descarga ahora lleva al login.

## Rendimiento

Comprobado con `EXPLAIN` en producción (solo lectura, 02/12/2026):
- Las consultas van por los índices de cada tabla: tramos por coche, trayectos de Mapon por fecha, puertas, repostajes.
- «El último tramo de BOLT antes de esa hora» se busca **coche a coche** (`LATERAL`). Con el `ORDER BY` de toda la tabla, PostgreSQL recorría hacia atrás todos los tramos de la flota (563.000). Dentro del `LATERAL` va el desempate entero, no solo `desde`: con 8 tramos en el mismo segundo (pasa en producción), un `LIMIT 5` solo por `desde` dejaba fuera el que llega más lejos y salía uno de 0 s (arreglado el 02/12/2026; ver [[Trampas conocidas]]).
- `velocidad.repo.quienConducia`, que usa la propuesta de Multas, tenía el mismo problema: arreglado igual el 02/12/2026, con el desempate entero también dentro del `LATERAL`. Ver [[Sanciones de velocidad#Coche a coche (02/12/2026)]].

Relacionado: [[Multas]] · [[Administracion]] · [[Mapon]] · [[BOLT]] · [[Fichaje]] · [[Sanciones de velocidad]] · [[Combustible]] · [[Usuarios y permisos]]
