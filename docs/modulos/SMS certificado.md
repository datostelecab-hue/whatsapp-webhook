---
tags: [modulo, rrhh, mensatek, sms, postgresql]
aliases: [SMS certificado, Mensatek, Notificaciones certificadas]
---

# SMS certificado

`/sms` (módulo 9 del [[Plan RRHH y nominas]], db/306, 26/11/2026). El encargo: *«envío a un conductor, un grupo o toda la plantilla, con texto libre o con plantillas que rellenan solas los datos del conductor (suspensión, sanción, requerimiento, aviso de finiquito, etc.). Los módulos 3 y 7 lanzan sus envíos desde aquí, y el historial queda centralizado. Cada envío guarda su certificado de entrega en el expediente del conductor»*.

| Pieza | Dónde |
|---|---|
| Cliente de la API v7 de Mensatek | `services/mensatek.js` |
| Servicio y reglas | `modules/RRHH/sms.service.js` |
| SQL | `modules/RRHH/sms.repo.js` |
| Rutas de la oficina | `modules/RRHH/sms.controller.js` (`/sms`) |
| Receptor de estados (sin sesión) | `modules/RRHH/sms.receptor.js` (`/mensatek/reports` y `/mensatek/eventos`) |
| Pantalla | `modules/RRHH/vistas/sms.ejs` + `public/assets/js/vistas/RRHH/sms.js` |
| Prueba | `test/sms-certificado.test.js` |

## Lo que decidió Camilo (26/11/2026)

- **Todo el módulo**: envíos libres o con plantilla, y Sanciones y Finiquitos preparan el suyo desde su ficha.
- **Remitente**: el que tenga la cuenta de Mensatek por defecto (parámetro `mensatek.remitente` vacío). Uno propio tiene que estar registrado en la CNMC y validado en la cuenta.
- **Para abrir la notificación, el conductor escribe su DNI** (`Identificar = DNI-…`). Sin DNI en su ficha, el móvil en el que la recibió. **Y si su documento no es un DNI o NIE válido** (con su letra de control: `services/dni.js`), también con el móvil (01/12/2026): la ficha de pruebas lleva su teléfono como documento, el SMS salió pidiendo ese «DNI» y la página de Mensatek no dejaba entrar. El 01/12/2026, de 229 conductores de alta, 196 tenían un DNI o NIE válido, 30 ninguno y 2 otro formato (pasaporte). La previa del envío dice cuántos abrirán con el móvil. Prueba: `test/sms-dni-valido.test.js`.
- **Lo manda Diana sola** (llave `/sms/enviar`), sin segundo visto bueno.

## Cómo va

1. **Borrador**: plantilla (texto libre, requerimiento, sanción, suspensión, aviso de finiquito), asunto, texto con `{nombre}`, `{pila}`, `{dni}` y `{fecha}`, a quién va (unas personas, toda la plantilla de alta, la propia o la de ETT) y si tiene que **aceptarla o rechazarla** antes de verla (5, 10 o 15 días). Un **PDF** opcional (adjunto, dueño `sms_envio`), que va en el SMS como enlace y Mensatek custodia. **Cómo va el PDF** (01/12/2026): antes iba entero dentro del texto, `(BASE64:2:…)`, y el primer envío con PDF (uno de 1 MB) lo rechazó Mensatek: «The message length exceeds the maximum allowed for SMS». Ahora, como recomienda su documentación, se sube antes a su biblioteca con `CargarFichero` (`mensatek.cargarPdf`, con `Autoborrado`: se borra al certificarse) y el texto solo lo cita: `(FILE:2:Telecab123.pdf)`. Uno por destinatario (el nombre lleva el id del destinatario: como mucho 15 caracteres, letras y números). Si el PDF no cabe en Mensatek (demasiado grande, sin espacio en la cuenta o cuenta de pruebas), lo dice en español y no se sigue con los demás. Los errores en inglés que ya se han visto también se dicen en español. Prueba: `test/mensatek-pdf.test.js`. **El requerimiento, con su para qué y su fecha** (01/12/2026, Camilo: «que en el mensaje de requerimiento me ponga opciones de para qué (…) como regularización de nómina, regularización de horas, etc. Y la fecha también puesta antes de mandar»): al elegir esa plantilla, antes del texto se pregunta **para qué** (regularización de nómina, de horas, entrega del efectivo pendiente, justificante de una ausencia, firma de documentación pendiente, devolución del material, actualizar sus datos, u «Otro» escrito) y **antes del** (una fecha que no haya pasado). Con eso se rellenan los huecos `[para qué]` y `[fecha límite]` del texto y el asunto; el texto se puede retocar después. Los motivos están en `PLANTILLAS.requerimiento.motivos` (`sms.service.js`). **Ningún SMS se guarda ni sale con un hueco entre corchetes** sin rellenar: le llegó a la ficha de pruebas «le requiere para que [qué se le pide] antes del [fecha]». Prueba: `test/sms-requerimiento.test.js`. **Solo PDF y uno solo** (01/12/2026, Camilo: «que sea obligatorio enviar solo PDFs (…) si no es PDF nunca podrá mandarlo»): un .docx se subía, el envío lo ignoraba en silencio y el SMS llegaba diciendo «tiene el documento en el enlace» sin enlace (le pasó a una prueba con la ficha de pruebas). Ahora el almacén rechaza al subir lo que no es PDF, por el nombre y por el contenido (`soloTipos` del dueño: tiene que empezar por `%PDF-`, así que un Word renombrado tampoco entra); si queda algo que no lo es, o hay dos PDF, no se puede mandar y se dice por qué; y el aviso de «Mandar» solo dice «con el PDF adjunto» si de verdad lo hay. Sin documento, el SMS de solo texto sale como siempre. Prueba: `test/sms-solo-pdf.test.js`.
2. **Mandar**: se hace la foto de a quién va y sale **una petición por persona** (cada una abre con su DNI, así que no caben varias en una), en segundo plano. Quien no tiene móvil queda «Sin móvil en su ficha» y no gasta. Sin credenciales o sin créditos se para el envío (Mensatek toma los errores repetidos por spam). Cada uno queda con su `idMensaje` de Mensatek.
3. **Los estados**: Mensatek avisa al **receptor** (`POST /mensatek/reports`: entregado, entregado y certificado, apagado, número que no existe…; `POST /mensatek/eventos`: la abrió con su DNI, la aceptó o la rechazó). Todo lo que llega queda tal cual en `sms_report`. Con **«entregado y certificado» (14)** se baja el certificado (`GetSMSCERTIFICADO`, un ZIP que se abre con jszip) y se guarda como adjunto `sms_certificado`.
4. **La red**: cada hora (`sms.comprobar`) se pregunta por los de los 10 últimos días sin estado final o sin certificado (40 por vuelta), por si el receptor no está configurado o se perdió un aviso.

- **El seguimiento** se refresca solo cada 20 segundos en el panel del envío: quién lo tiene entregado, certificado, abierto, aceptado o rechazado, y el enlace al certificado.
- **Desde Sanciones** (sanción aprobada, en firma o comunicada): «Por SMS certificado» prepara el borrador a esa persona con la plantilla de sanción o de suspensión. **Desde Finiquitos** (aprobado, enviado o firmado): «Avisar por SMS certificado». El PDF se adjunta en el borrador. Un segundo clic abre el mismo borrador.
- **Desde Firmas** (db/317, 01/12/2026): al aprobar un envío de [[Firmas]], Diana puede elegir «Mandar ya por SMS certificado». Entonces sale al momento, desde aquí: plantilla «Documento de Firmas», origen `firma`, `origen_id` = el envío de Firmas. Va con el PDF que se subió o, si es la carta de horas, con el que genera el ERP. Cuando Mensatek certifica la entrega, el envío de Firmas queda «notificado». Si no llega (o no sale), vuelve a Diana con el error. Hacen falta las dos llaves: «Firmas · aprobar» y «SMS certificado · enviar».
- **Desde Comunicados** (db/310, 27/11/2026): en un comunicado enviado, «SMS certificado a quien falta». El borrador va a los que aún no han pulsado «Lo he leído», con la plantilla «Comunicado sin leer» (origen `comunicado`) y el PDF del comunicado copiado al envío. Así el certificado de Mensatek cubre también el documento. Ver [[Comunicados#El PDF y el SMS certificado a quien no lo lee (db/310, 27/11/2026)]].
- **La ficha de pruebas** (27/11/2026) nunca entra en un envío a un grupo, pero sí si se elige a mano en «unas personas»: así se prueba de verdad con un móvil propio.
- **En el expediente** del conductor, la sección «SMS certificados» (llave `/sms`) con su estado y su certificado.
- «Créditos de Mensatek» enseña los que quedan y sirve para comprobar la conexión.
- El texto va en el alfabeto GSM (`Unicode=0`): las tildes salen sin tilde (salvo la é), y así cada SMS cabe en menos mensajes.

## Lo que cuesta (tarifa pública de Mensatek, 27/11/2026)

El ERP usa `EnviarSMSCERTIFICADO`: **9 créditos por persona** con un texto de hasta 160 caracteres, y **3 más por cada trozo de 160** que se pase. La tarifa no dice nada de cobrar aparte el enlace al PDF adjunto. Lo que gasta de verdad cada envío lo devuelve Mensatek (`CreditosUsados`) y queda en el envío. Para comparar: un SMS normal gasta 1 crédito y un SMS contrato, 10.

El crédito cuesta de 0,042 € (bono de 50 €) a 0,0354 € (100 €), 0,0318 € (500 €) o 0,0300 € (1.000 €), **sin IVA**. Por persona sale entre 0,32 y 0,38 €, o entre 0,42 y 0,50 € si el texto pasa de 160 caracteres. El 27/11 aún no se había mandado ninguno desde el ERP.

## Configuración

> [!warning] El remitente es obligatorio (27/11/2026)
> Mensatek **no acepta el remitente vacío**: contesta «REMITENTE should have a length bigger than 3», aunque la cuenta tenga uno por defecto y su documentación diga lo contrario. Pasó en los dos primeros envíos de prueba, que no gastaron créditos. Desde entonces el ERP no manda nada sin el parámetro «SMS certificado · remitente» (4 a 11 caracteres, el mismo que tenga la cuenta).

| Dónde | Qué |
|---|---|
| Render (entorno) | `MENSATEK_USUARIO` y `MENSATEK_API_KEY`: el Usuario API y el API Token (Mensatek → Tus Datos → Configurar cuenta) |
| Render (entorno) | `MENSATEK_WEBHOOK_USUARIO` y `MENSATEK_WEBHOOK_CLAVE`: los que se ponen en Mensatek para llamar al receptor. Sin ellos, el receptor no acepta nada (y queda la vuelta de cada hora) |
| Panel de Mensatek (configuración de la API) | recepción de reports en `https://erptelecab.es/mensatek/reports` y de eventos de adjuntos en `https://erptelecab.es/mensatek/eventos`, con autenticación básica y JSON |
| Parámetros | `mensatek.telefono` (obligatorio: Mensatek lo pide en cada envío) y `mensatek.cif` (B67065664 de serie: el NIF público de Tibus Luxury Services, S.L., inscrita en el Registro Mercantil de Barcelona), `mensatek.contacto` (TIBUS LUXURY SERVICES, S.L.), `mensatek.remitente` (vacío) y `mensatek.dias_validez` (3) |

En `MODO_PRUEBAS` no sale nada: se contesta como si se hubiera mandado.

## Llaves

| Llave | Quién (db/306) | Qué |
|---|---|---|
| `/sms` | Diana, Ignacio | ver los envíos, su estado y los certificados |
| `/sms/enviar` | Diana | prepararlos y mandarlos (gastan créditos) |

Relacionado: [[Comunicados]] · [[Faltas y sanciones]] · [[Finiquitos]] · [[Firmas]] · [[Plan RRHH y nominas]]
