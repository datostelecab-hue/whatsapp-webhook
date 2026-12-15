// ============================================================
// LAS HERRAMIENTAS DE LA IA: SUBIR UN FICHERO DESDE EL DISCO (etapa 2, db/328)
// ============================================================
// Mucho de lo que hace la oficina lleva un papel: el DNI de un candidato, un
// parte, una factura, la foto de un golpe. La IA no puede meter un fichero en
// la conversación, así que lo sube APARTE, en dos pasos:
//
//   · pedir_enlace_subida — un enlace de un solo uso (15 min) y el comando de
//     curl para subirlo desde el disco. Devuelve el `fichero_id`.
//   · ver_fichero_subido — si ese fichero ya llegó, y qué es (tipo y tamaño).
//
// Con el `fichero_id`, la IA prepara el cambio que lo usa en su familia (subir
// un documento a un candidato o a un conductor, una factura…), que lo mira con
// ficheros.service.ver y, cuando la persona lo confirma, lo coge con `tomar`.
// Subir un fichero NO cambia nada del ERP: se queda aparte (24 h) hasta que un
// cambio confirmado lo usa.
//
// LIBRES para quien tiene la llave '/ia' (la de conectar un asistente: todos los
// que llegan aquí). pedir_enlace_subida es «propia» (familias del núcleo): corre
// fuera del solo lectura porque escribe en ia_fichero, la tabla de la IA, y en
// nada más. ver_fichero_subido solo lee.
//
// Las reglas (tipos por sus bytes, topes, caducidades, de quién es cada uno)
// están en modules/IA/ficheros.service.js.
'use strict';

const ficheros = require('../ficheros.service');

const TIPOS_MIME = Object.keys(ficheros.TIPOS);

const pedirEnlaceSubida = {
  nombre: 'pedir_enlace_subida',
  titulo: 'Pedir un enlace para subir un fichero',
  descripcion: 'Da un enlace de UN solo uso (dura 15 min) para subir un fichero del disco al ERP, y el comando de curl listo '
    + 'para el terminal (también la versión de PowerShell). Súbelo desde el disco con ese comando: el fichero no pasa por la '
    + 'conversación. Úsala cuando un cambio necesita un papel (el DNI o un documento de un candidato o de un conductor, '
    + 'un parte, una factura, una foto): primero esta, luego el comando, y después la herramienta del cambio con el fichero_id. '
    + 'Solo PDF, JPEG, PNG, WEBP o HEIC (el ERP lo comprueba por el contenido), hasta 15 MB. El fichero subido dura 24 h y '
    + 'sirve para UN cambio. Subirlo no cambia nada del ERP: lo hace el cambio que lo use, cuando la persona lo confirme.',
  ruta: ['POST', '/ia/subida'],
  propia: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      nombre: { type: 'string', minLength: 1, maxLength: 200, description: 'El nombre del fichero (p. ej. «dni.pdf»), sin la carpeta.' },
      tipo_mime: { type: 'string', enum: TIPOS_MIME, description: 'Su tipo, si se sabe. Si no, se deduce de la extensión.' },
    },
    required: ['nombre'],
    additionalProperties: false,
  },
  async ejecutar(args, quien) {
    return ficheros.pedirEnlace({ quien, nombre: args.nombre, tipoMime: args.tipo_mime });
  },
};

const verFicheroSubido = {
  nombre: 'ver_fichero_subido',
  titulo: 'Ver si un fichero ya se subió',
  descripcion: 'Dice si el fichero de pedir_enlace_subida ya llegó al ERP y qué es (nombre, tipo y tamaño), o por qué no se '
    + 'puede usar (no se ha subido, caducó, ya lo usó otro cambio). Úsala después del comando de subida, antes de preparar el '
    + 'cambio que lo usa. Solo ve los ficheros que subió esta misma persona. No enseña el contenido ni cambia nada.',
  ruta: ['GET', '/ia/subida'],
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      fichero_id: { type: 'integer', minimum: 1, description: 'El fichero_id que dio pedir_enlace_subida.' },
    },
    required: ['fichero_id'],
    additionalProperties: false,
  },
  async ejecutar(args, quien) {
    const f = await ficheros.ver(args.fichero_id, quien);
    return {
      fichero_id: f.id, nombre: f.nombre, tipo: ficheros.TIPOS[f.mime] || f.mime, mime: f.mime, tamano: f.tamano, subido: f.subido,
      listo: true, nota: 'Subido y sin usar: ya se puede usar en la herramienta del cambio (con fichero_id).',
    };
  },
};

module.exports = [pedirEnlaceSubida, verFicheroSubido];
