// ============================================================
// HERRAMIENTAS DE LA IA — el núcleo: quién soy y qué puedo hacer
// ============================================================
// La primera pregunta de una IA recién conectada suele ser «¿con quién estoy y
// qué puedo mirar?». Sin esto, lo averiguaría probando herramientas y chocando
// con «sin permiso»; con esto, lo sabe de una vez y se lo puede contar a la
// persona («con tu usuario no puedo ver las horas: pídelo a…»).
//
// Libre (su ruta es la de Configuración, que no tiene llave): todo el que se
// conecta puede preguntar quién es. No saca correos ni ids internos: el modelo
// no los necesita para nada, y lo que no sale no se puede filtrar.
'use strict';

const quienSoy = {
  nombre: 'quien_soy',
  titulo: 'Quién soy en el ERP',
  descripcion: 'Con qué usuario del ERP estás conectado y qué puedes hacer con él: su nombre, su rol, '
    + 'el programa conectado, si tiene acceso total, la lista de herramientas que puede usar (con su título; '
    + '«prepara_cambios» marca las que preparan un cambio) y cómo se confirman los cambios con este programa. '
    + 'Úsala al empezar o cuando una herramienta diga que no hay permiso, para saber qué sí se puede hacer. '
    + 'No da datos de nadie más ni cambia nada.',
  ruta: ['GET', '/configuracion'],
  coste: 'bajo',
  entrada: { type: 'object', properties: {}, additionalProperties: false },
  async ejecutar(_args, quien) {
    // El catálogo del núcleo y no el de index.js: en las pruebas se sustituye, y
    // así la lista dice siempre lo mismo que tools/list.
    const { catalogo } = require('../mcp.service');
    const porNombre = new Map(catalogo().map(h => [h.nombre, h]));
    let rol = quien.rol;
    try {
      const r = (await require('../../Usuarios/usuarios.service').roles()).find(x => x.codigo === quien.rol);
      if (r && r.etiqueta) rol = r.etiqueta;
    } catch (_) { /* con el código del rol basta */ }
    const herramientas = quien.herramientas.map(n => {
      const h = porNombre.get(n);
      const x = { nombre: n, titulo: (h && h.titulo) || n };
      if (h && h.escribe) x.prepara_cambios = true;
      return x;
    });
    // Cómo se hace un cambio depende de lo que pueda preparar y del programa
    // (etapa 2, db/328): Claude Code confirma en el chat; los demás, en el ERP.
    const preparaAlgo = herramientas.some(x => x.prepara_cambios);
    const cambios = !preparaAlgo
      ? 'Con este usuario no puedes preparar ningún cambio: solo consultar.'
      : quien.confirmaEnElChat
        ? 'Puedes preparar cambios; se hacen cuando la persona los confirma (aprobando confirmar_cambio en el chat, o en el ERP, en /ia/cambios).'
        : 'Puedes preparar cambios; se hacen cuando la persona los confirma en el ERP, en /ia/cambios.';
    return {
      nombre: quien.nombre,
      rol,
      programa: quien.programa || null,
      accesoTotal: quien.accesoTotal,
      cambios,
      herramientas,
    };
  },
};

module.exports = [quienSoy];
