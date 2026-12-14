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
    + 'el programa conectado, si tiene acceso total y la lista de herramientas que puede usar (con su título). '
    + 'Úsala al empezar o cuando una herramienta diga que no hay permiso, para saber qué sí se puede consultar. '
    + 'No da datos de nadie más ni cambia nada.',
  ruta: ['GET', '/configuracion'],
  coste: 'bajo',
  entrada: { type: 'object', properties: {}, additionalProperties: false },
  async ejecutar(_args, quien) {
    // El catálogo del núcleo y no el de index.js: en las pruebas se sustituye, y
    // así la lista dice siempre lo mismo que tools/list.
    const { catalogo } = require('../mcp.service');
    const titulos = new Map(catalogo().map(h => [h.nombre, h.titulo]));
    let rol = quien.rol;
    try {
      const r = (await require('../../Usuarios/usuarios.service').roles()).find(x => x.codigo === quien.rol);
      if (r && r.etiqueta) rol = r.etiqueta;
    } catch (_) { /* con el código del rol basta */ }
    return {
      nombre: quien.nombre,
      rol,
      programa: quien.programa || null,
      accesoTotal: quien.accesoTotal,
      soloLectura: true,
      herramientas: quien.herramientas.map(n => ({ nombre: n, titulo: titulos.get(n) || n })),
    };
  },
};

module.exports = [quienSoy];
