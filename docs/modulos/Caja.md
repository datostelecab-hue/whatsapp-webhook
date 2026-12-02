---
tags: [modulo, administracion, caja, hoja-de-ruta]
ruta: /caja
codigo: modules/Administracion/caja*
---

# Caja (ítem 12 de la hoja de ruta)

**Fase 2 de la [[Hoja de ruta]]**, db/314, 30/11/2026. Ignacio: *«Saber siempre cuánto efectivo hay, quién lo recibió y que coincide con el ERP»*. Va encima de [[Administracion|Recaudación]], que ya llevaba cada cobro y lo que debería haber en el cajón. **Solo Madrid**: Barcelona tiene su caja aparte.

```
modules/Administracion/caja.service.js      receptores, comprobante, cifras, contar, firmar, testigo, validar, anular, el lunes
modules/Administracion/caja.repo.js         el SQL (caja_arqueo y lo de recaudacion_movimiento)
modules/Administracion/comprobante.pdf.js   el comprobante de un cobro en mano
modules/Administracion/caja.controller.js   /caja
public/assets/js/vistas/Administracion/caja.js
test/caja.test.js
```

## Decidido por Camilo (30/11/2026)

- **Las tres cifras del ERP**:
  - **recaudado**: lo cobrado en mano desde el último conteo;
  - **atesorado**: lo que debería haber en el cajón, el efectivo del cuadre de Recaudación;
  - **disponible**: lo atesorado menos el **fondo fijo de cambio**, `caja.fondo_cambio` en [[Parametros]], a 0 de entrada.
- **El comprobante**: un PDF y, el mismo, en el portal del conductor. Sin WhatsApp, que cuesta.
- **La diferencia**: cualquier céntimo crea la tarea de investigación y el aviso.
- **El receptor**: en cada cobro en mano se elige quién recibió el dinero. Lo puede apuntar otra persona, pero queda quién lo tuvo en la mano.

## Quién recibió cada cobro

Ignacio: *«Reciben efectivo Daiane, Ignacio y, solo como suplente, Fernando… No se puede registrar un cobro sin conductor ni receptor»*.

- El recibo de [[Administracion|Recaudación]] tiene un campo nuevo, «Lo recibió». Lista a quienes tienen la función **«Recibe efectivo»** (`caja_receptor`, en [[Organizacion]]), con el suplente marcado. Viene marcado quien apunta, si es de ellos.
- **La función sale del puesto** (Administración, Dirección de operaciones y el CEO de suplente) **o se da a una persona a mano** en Organización. Quien no la tiene no sale en «Lo recibió», aunque apunte el cobro. Con db/318 (01/12/2026), Camilo: *«ella también puede recibir efectivo»*:
  - Se le dio a **Mercedes**, a ella sola: no a todo su puesto, «Captación, documentación y altas».
  - Su primer cobro, el 443, había quedado a nombre de Ignacio y pasó a ella.
  - Para dársela a otra persona no hace falta migración: «Organización» → la persona → funciones.
  - Con db/321 (02/12/2026) Mercedes hace todo lo que hacía Daiane: también cuenta la caja el lunes (`caja_arqueo`). Ver [[Organizacion]].
- Sin receptor, o con uno que no tiene la función, **no se guarda**.
- Se guarda en `recaudacion_movimiento.recibido_por`. `usuario_id` sigue siendo quien lo apuntó.
- Solo el cobro en mano lo lleva: el cambio, la nómina, la transferencia y las salidas no.
- En producción, del 01/10 al 30/11, los cobros en mano los apuntaron Daiane (93) e Ignacio (6).

## El comprobante

- Al guardar un cobro, el ERP ofrece **abrir el comprobante**: medio A4 con la cabecera de TIBUS LUXURY SERVICES, S.L. Lleva:
  - el número, el conductor y su DNI, la fecha y el importe;
  - el recuento de billetes;
  - quién lo recibió y quién lo apuntó.
- En la ficha del conductor en Recaudación, cada cobro en mano lleva su enlace «comprobante» (`GET /recaudacion/api/movimiento/:id/comprobante`).
- **En el [[Portal de conductores|portal]]**, en «Mi efectivo», cada entrega en mano lleva su «comprobante» (`/efectivo/comprobante/:id`). Solo ve los suyos, y no los anulados.

## El conteo del lunes

1. **Cada lunes a las 09:00** (tarea `caja.lunes`) le nace una tarjeta a quien cuenta la caja: la función `caja_arqueo`, Daiane.
2. **Contar** («Contar la caja», llave `/caja/contar`): billete a billete. Se guarda lo contado y **lo que decía el ERP en ese momento**: recaudado, atesorado, fondo y disponible. Hay un conteo de cada tipo por día; si se cuenta mal, se anula y se repite.
3. **Si no cuadra al céntimo**:
   - **tarea de investigación** para quien cuenta. Su plazo es de 2 días hábiles y la cierra a mano con lo que encontró;
   - **aviso urgente** a quien firma (función `caja_firma`, Ignacio).
4. **Firma** (llave `/caja/firmar`) **otra persona**, no la que contó: Ignacio, con su tarjeta.
5. **Testigo**: si alguien con la función de firmar **recibió efectivo desde el último lunes**, hace falta un testigo. Le nace una tarjeta a la función `caja_testigo` (Fernando), que firma con su usuario. **Angie no tiene usuario**: su firma la apunta quien cuenta o quien firma («Apuntar un testigo sin usuario»), con su nombre y la hora.
6. Con todo eso, el conteo queda **firmado**.

## El arqueo mensual

- **El primer lunes de cada mes** le nace a quien firma la tarjeta del arqueo mensual.
- Lo cuenta él («Arqueo mensual»: hacen falta las llaves de contar y de firmar).
- **La validación de Angie** se apunta en el arqueo («Registrar la validación»), con su nombre. Ahí queda firmado.
- Si no cuadra, la misma tarea y el mismo aviso que el lunes.

## Llaves y funciones

- `/caja`: ver los conteos. Daiane, Ignacio y Fernando.
- `/caja/contar`: contar. Daiane e Ignacio.
- `/caja/firmar`: firmar el lunes y hacer el mensual. Ignacio.

Las tres son `manual`, y las de dentro no son `escribir`: el testigo firma por POST con solo la de ver. Las funciones son `caja_receptor` y `caja_testigo` (de db/248) y `caja_arqueo` y `caja_firma` (db/314, por puesto: administración y dirección de operaciones). Todo va al libro de auditoría (`auditoria_vigilar('caja_arqueo')`). El número del menú (`caja.pendientes`) son los conteos por firmar.

## Lo que falta

- **El fondo fijo de cambio**: está a 0 hasta que alguien lo ponga en Parámetros.
- **Angie** sin usuario: su firma y su validación las apunta otra persona.
- La caja de **Barcelona** no entra.

Relacionado: [[Administracion]] · [[Hoja de ruta]] · [[Organizacion]] · [[Parametros]] · [[Portal de conductores]]
