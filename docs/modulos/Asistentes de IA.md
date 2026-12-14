---
tags: [modulo, ia, mcp, seguridad, usuarios]
aliases: [MCP, Asistentes de IA, Claude Code, Codex]
ruta: /mcp
codigo: modules/IA/*
fecha: 2026-12-14
---

# Asistentes de IA (el MCP del ERP)

Camilo, 14/12/2026: en la oficina varios van a empezar a usar Claude Code y Codex, y Telecab quiere su propio MCP *«para que la IA les ayude, por ejemplo, a crear fichas de nuevos empleados»*. Es un servidor MCP **dentro del propio ERP** (`POST /mcp`): cada persona conecta su programa con **su usuario del ERP**, y su IA puede **lo mismo que esa persona en pantalla, con sus llaves de /usuarios, y nada más**.

> [!important] Etapa 1: solo lectura
> En esta etapa la IA no puede cambiar nada. Lo que viene después lo decidió Camilo el 14/12/2026: *«que permita todas esas cosas si el usuario tiene los permisos, pero siempre preguntando antes de hacerlo»*. Nada queda prohibido por ser IA (bajas, despidos, aprobar, cerrar nóminas, Mapon…), pero **toda escritura** exigirá el permiso de su pantalla **y** una confirmación humana que el modelo no pueda dar por sí solo. Ver [[#La etapa 2]].

## Cómo se conecta

1. **Configuración → Asistentes de IA → «Cómo conectar un asistente»** da las órdenes con la dirección de este ERP, para copiarlas:
   - Claude Code: `claude mcp add --transport http erp https://<dominio>/mcp` y después `claude mcp login erp` (o `/mcp` dentro de Claude Code).
   - Codex: `codex mcp add erp --url https://<dominio>/mcp` y `codex mcp login erp`.
2. El programa abre el navegador en **/ia/autorizar**. Si no hay sesión, se pasa por el login y se vuelve solo (también entrando por la sede de Barcelona).
3. La pantalla **«<Programa> quiere entrar al ERP con tu usuario»** (layout-auth, sin JavaScript) dice quién está dentro, qué podrá hacer la IA, adónde vuelve («a un programa de este ordenador») y que se desconecta en Configuración. «Permitir» o «No permitir».
4. Con «Permitir», el programa recibe un **código de un solo uso** (10 min) y lo cambia en `POST /oauth/token` por un **pase de acceso** (1 hora) y otro **de renovar**.

**La conexión no caduca nunca** (Camilo, 14/12/2026: *«que no caduque nunca»*). El pase de renovar no tiene fecha ('infinity' en `ia_token`); el de acceso sí, a la hora, y el programa lo renueva solo sin que nadie lo note (comprobado con Claude Code). Así un pase copiado de un fichero solo sirve una hora. Cada renovación cambia también el de renovar.

> [!warning] En local, `localhost`, no `erptelecab.localhost`
> En Windows, Claude Code y Codex (Node) no encuentran los `*.localhost` (`ENOTFOUND`, comprobado el 14/12/2026). En el entorno local la dirección es `http://localhost:3100/mcp`, y hay que entrar al ERP por `localhost:3100` en la pantalla de «Permitir». La tarjeta de Configuración ya da esa dirección.

## Quién puede

- La llave **`/ia`** («Asistentes de IA (Claude Code, Codex…): conectarlos con tu usuario», grupo Sistema, `manual`). No la reparte ningún rol; el superadmin y el desarrollador entran por su acceso total.
- La llave solo decide **quién puede conectar**. Lo que ve la IA lo deciden las demás llaves de la persona, herramienta a herramienta.

**Lo que corta la conexión**, comprobado en cada uso (`oauth.service.verificarPase`):
- desconectarla en Configuración (cada uno las suyas) o desde el propio programa (`POST /oauth/revocar`);
- que bloqueen a la persona o le quiten la llave `/ia`;
- un **corte de sesiones** posterior a la conexión: bloquear, «Cerrar sesiones» en /usuarios, el reset de contraseña o cambiar la suya. El corte es para siempre: para volver hay que pulsar «Permitir» otra vez;
- que un código o un pase de renovar **aparezca dos veces** (alguien lo ha copiado): se cierra la conexión entera.

## Programas admitidos

Solo los de la **lista blanca** de `oauth.service.js` (`CLIENTES`): **Claude Code** y **Codex**, con su ficha CIMD copiada el 14/12/2026. La ficha no se descarga en marcha (sin SSRF, Render no sale a internet y nadie la cambia por fuera) y **no hay registro dinámico** de clientes. La vuelta tiene que ser una de las de su ficha; en `localhost` y `127.0.0.1` vale cualquier puerto, porque los dos abren uno distinto cada vez. Un programa o una vuelta que no casan dan una pantalla de error, nunca una redirección.

La app de Claude (escritorio y web) y ChatGPT se conectan desde la nube: entrarán en la lista cuando se quiera, con la dirección pública de producción.

## Las herramientas (etapa 1)

Cada herramienta lleva la **ruta de su pantalla**: la llave que exige es la que `permisos.claveDeRuta` da a esa ruta, con la misma regla que `controlAcceso` (salvo `/inicio`, que aquí no está siempre abierto). Una herramienta que la persona no puede usar **ni se le ofrece** al programa. Todas leen por el `.service` de su módulo, con una lista blanca de campos.

| Herramienta | Llave | Qué responde |
|---|---|---|
| `quien_soy` | — | Quién está conectado, con qué programa y qué herramientas puede usar |
| `buscar_persona` | `/plantilla` | Candidatos por nombre, DNI, teléfono, ficha, legajo o matrícula de hoy (Madrid y Barcelona). Sin DNI ni teléfonos en la lista |
| `ficha_conductor` | `/plantilla` | La ficha de hoy: situación, contrato, jornada, coche y turno, libranzas, lo que le falta, papeles caducados, DNI, teléfono y correo |
| `saldo_vacaciones` | `/vacaciones` | La ficha de /vacaciones de un conductor (Madrid) |
| `simular_vacaciones` | `/vacaciones` | «Simular vacaciones», sin guardar nada |
| `vacaciones_programadas` | `/bitacora` | Quién tiene vacaciones aprobadas en un rango (≤ 366 días) |
| `mis_vacaciones` | — | Las de la persona de oficina que pregunta, y su simulación |
| `horas_del_mes` | `/bitacora` | Las horas de la Bitácora de un conductor (≤ 62 días; hoy no cuenta) |
| `horas_de_la_flota` | `/inicio` | El panel de Inicio por su caché |
| `turnos_de_persona` | `/planificador` | El plan de una persona (≤ 31 días), Madrid y Barcelona |
| `cuadrante_del_dia` | `/planificador` | Quién sale en cada coche un día, por turno |
| `quien_tenia_el_coche` | `/quien-tenia-el-coche` | Todas las fuentes de una matrícula a una hora, **sin Mapon en vivo** (`quienCoche.consultar({ enVivo: false })`) |
| `ficha_vehiculo` | `/vehiculos` (+ `/taller` para el semáforo y las citas) | La ficha de un coche por matrícula |
| `estado_firmas` | `/firmas` | La cola de Firmas o los envíos de una persona, sin el contenido |
| `mis_tareas` / `ver_tarea` | — (la visibilidad de Organización) | Mi tablero y una tarea; las sensibles salen solo con su tipo |
| `estado_candidato` | `/seleccion` | Cómo va un candidato y qué le falta para la ficha de alta (Madrid y Barcelona) |
| `embudo_seleccion` | `/seleccion` | El embudo de una sede, con filtros |

**Lo que no sale nunca** en la etapa 1: IBAN (ni sus últimas cifras), NAF, dirección, fecha de nacimiento, nacionalidad, diagnósticos y motivos médicos, partes de baja, textos libres de justificantes y de la Ticketera, importes de nómina, PIN y códigos, uuid de BOLT, contraseñas y pases. La **situación** («Baja médica», «Vacaciones») sí, porque la enseña el planificador.

El detalle de cada familia (qué devuelve y qué no, sus avisos y su coste) está en la cabecera de su fichero en `modules/IA/herramientas/`.

## Por dentro

- **El acceso** (`oauth.service.js`, `ia.repo.js`, `oauth.controller.js`, `autorizar.controller.js`, `vistas/autorizar*.ejs`):
  - Metadatos `GET /.well-known/oauth-protected-resource[/mcp]` (RFC 9728) y `GET /.well-known/oauth-authorization-server` (RFC 8414): solo PKCE S256, `iss` en todas las vueltas (RFC 9207), sin secreto de cliente, con fichas CIMD.
  - **Dirección base**: `DOMINIO_ERP`; si no, `RENDER_EXTERNAL_URL`; en local, solo un Host de este ordenador. Cualquier otro Host da 404: nunca se fía de un Host de fuera.
  - De los códigos y los pases solo se guarda la **huella SHA-256**; llevan los prefijos `tcia_cod_`, `tcia_at_` y `tcia_rt_` para reconocerlos en un log.
  - La pantalla de «Permitir» lleva una **firma** (persona, sesión, parámetros, 10 min) y una **CSP propia**: el formulario solo puede acabar en el origen exacto de la vuelta. Ver [[Trampas conocidas#Un formulario no puede redirigir a otro origen]].
  - 8 fallos seguidos en `/oauth/token` desde una IP: 15 min de espera (429).
- **El servidor** (`mcp.service.js`, `mcp.controller.js`), montado en app.js **antes de cargarSesion**: `/mcp` solo se autentica con el pase, nunca con la cookie (así no hay CSRF).
  - Sin pase o con uno que no vale: **401** con `WWW-Authenticate: Bearer resource_metadata=…`, que es lo que hace que el programa abra la pantalla de «Permitir». Origin ajeno, 403; pase en la URL, 400; GET y DELETE, 405.
  - Un `Server` del SDK oficial (`@modelcontextprotocol/sdk` 1.32.2, protocolo 2025-11-25) nuevo por petición, sin sesión y contestando en JSON. Claude Code 2.1.325 prueba primero la revisión 2026-07-28 y vuelve sola a esta (comprobado).
  - Lo que no se puede (sin permiso, argumentos mal, ritmo, ERP ocupado) vuelve como resultado con `isError` y un texto claro, **nunca un 403**: Claude Code dejaría el servidor «pendiente de autenticar».
  - **Topes**: por persona 60 llamadas/min, y de ellas 8 de las pesadas (`coste: 'alto'`); 4 a la vez en todo el ERP (más de 10 s esperando: «el ERP está ocupado»); 25 s por herramienta; una respuesta de más de 40.000 caracteres no se manda.
  - **El rastro** (`ia_llamada`): persona, conexión, herramienta, argumentos recortados, resultado (ok, error, sin_permiso, limite), lo que tardó.
- **Solo lectura de verdad** (`services/soloLectura.js`): cada herramienta corre con el contexto en `soloLectura`, y `services/db.js`, el pool de Flota viva y la base de los tests rechazan antes de mandarla cualquier sentencia que escriba. Salvo tres cachés que una lectura rehace sola: `bitacora_horas` y `bitacora_sello` (el sellado al vuelo) y `visibilidad_dia`.
- **Comprobador**: `comprobar-capas` vigila también `modules/*/herramientas/*.js`: ni SQL, ni el pool, ni ningún repositorio, ni nada que hable con fuera. Solo el `.service` de cada módulo.
- **Tablas** (db/327): `ia_cliente`, `ia_conexion`, `ia_codigo`, `ia_token`, `ia_llamada`, **fuera del libro de auditoría** a propósito (las huellas no deben quedarse en un libro que no se borra).
- **Configuración** (`routes/configuracion.js`, `vistas/configuracion/asistentes.js`): la tarjeta «Asistentes de IA», solo para quien tiene `/ia` o acceso total. Cada uno ve y desconecta lo suyo; desconectar no pide la llave (a quien se la quitan, tiene que poder cerrar lo que dejó).
- **Pruebas**: `test/ia-*.test.js` (oauth, mcp, solo-lectura, configuracion y una por familia de herramientas).

## La etapa 2

Escribir, con dos candados a la vez:
1. **El permiso de escribir de su pantalla**: `claveDeRuta(ruta, 'POST')`, con la hija de escritura en los módulos partidos en mirar y tocar.
2. **Una confirmación humana que el modelo no pueda dar**: la herramienta prepara la operación y devuelve un resumen, y se ejecuta solo cuando la persona lo confirma fuera del modelo (en el ERP, o con la elicitation del cliente cuando el servidor tenga sesión). Además, `_meta["anthropic/requiresUserInteraction"]: true` hace que Claude Code pregunte en cada llamada, también en modo automático; en Codex, `approval_mode = "prompt"` por herramienta.
3. Dentro de la ejecución confirmada se levanta el `soloLectura`, y lo escrito va al libro firmado con la persona y el origen `ia · <herramienta>`.

## Lo que queda

- **Antes de producción**: saber qué plan usará la oficina (Claude Team o Enterprise, ChatGPT Business o Enterprise, o cuentas personales). Con cuentas personales los datos de los trabajadores no deberían salir.
- Las dudas abiertas: el DNI en `ficha_conductor`, la situación «Baja médica» hacia el modelo, las tareas sensibles con solo su tipo, y que la contraseña provisional rompe la vuelta a «Permitir».
- La app de Claude y ChatGPT, con la dirección pública.
- Limpiar los pases y códigos caducados de `ia_token` e `ia_codigo`.
- Las herramientas aplazadas: horas de nómina, capacidad de vacaciones (sella la bitácora), huecos del planificador (necesita caché), tandas de la ETT, incorporaciones.

Relacionado: [[Usuarios y permisos]] · [[Libro de auditoria]] · [[Seguridad]]
