// ============================================================
// QUÉ SE EXIGE PARA CONTRATAR
// ============================================================
// Vive aquí y no dentro de un módulo porque lo necesitan DOS momentos distintos
// que no se conocen entre sí:
//
//   · Selección, al pasar a RRHH (`repo/candidaturas.pasarARRHH`).
//   · Los tres meses, al pasar de ETT a plantilla propia
//     (`repo/alta.convertirAPropia`).
//
// Si la lista viviera en uno de los dos, el otro tendría que copiarla o
// importarlo, y `alta` y `candidaturas` ya se requieren en un sentido: en el
// otro habría un ciclo.
//
// LA REGLA: "obligatorio" no es una propiedad del dato, es de la RELACIÓN.
//
//   propia -> el expediente entero. La relación laboral es con nosotros.
//   ett    -> lo mínimo para existir y para abrirle cuenta en BOLT. La agencia
//             no da más por protección de datos, y los papeles los manda
//             después. Exigirlos antes bloquea a gente que ya está trabajando.

const db = require('../../services/db');

// LO QUE UNA SEDE NO EXIGE (11/12/2026). Camilo: «Lo de delitos sexuales en
// Barcelona es opcional. No lo ponga obligatorio». Se sigue pidiendo, con su
// línea y su hueco para subirlo; lo que cambia es que en Barcelona no falta.
// Vale para TODO lo que mira papeles allí: la ficha de alta, lo que le falta a
// cada ficha de la Plantilla, el paso a RRHH en Selección y el paso a propia.
// Madrid sigue exigiéndolo (cat_tipo_documento.obligatorio).
const OPCIONALES_DE_SEDE = { barcelona: ['penales'] };

/** Los tipos de documento que esta sede no exige (lista vacía si los exige todos). */
const opcionalesDe = sede => OPCIONALES_DE_SEDE[sede] || [];

/** Si este tipo de documento es opcional en esta sede. */
const opcionalEn = (sede, tipo) => opcionalesDe(sede).includes(tipo);

const CAMPOS = {
  propia: [
    ['nombre', 'Nombre'], ['apellidos', 'Apellidos'], ['dni_nie', 'DNI/NIE'],
    ['fecha_nacimiento', 'Fecha de nacimiento'], ['sexo', 'Sexo'], ['email', 'Correo'],
    ['via_nombre', 'Dirección'], ['codigo_postal', 'Código postal'],
    ['estado_civil', 'Estado civil'], ['naf_numero', 'Nº Seguridad Social'],
  ],
  ett: [
    ['nombre', 'Nombre'], ['dni_nie', 'DNI/NIE'],
  ],
};

/**
 * Qué le falta a una PERSONA para poder contratarla por esta vía.
 *
 * Se pregunta por el conductor y no por la candidatura: a los tres meses la
 * candidatura puede llevar tiempo cerrada, y la persona sigue ahí.
 */
async function faltaPara(conductorId, via = 'propia') {
  const lista = CAMPOS[via] || CAMPOS.propia;
  const r = await db.consulta(
    `SELECT c.*,
            (SELECT count(*)::int FROM conductor_telefono
              WHERE conductor_id = c.id AND vigente_hasta IS NULL) AS telefonos
       FROM conductor c WHERE c.id = $1`, [Number(conductorId)]);
  const c = r.rows[0];
  if (!c) return ['esa persona no existe'];

  const faltan = lista.filter(([campo]) => !String(c[campo] == null ? '' : c[campo]).trim())
    .map(([, etiqueta]) => etiqueta);

  // El teléfono no es un campo de la ficha, tiene su propia tabla. Y sin él no
  // hay cuenta de BOLT que abrir, que es para lo que se crea la ficha.
  if (!c.telefonos) faltan.push('Teléfono');

  // Los documentos previos al alta que exija esta vía, menos los que su sede no
  // exige. Sin la columna sede (antes de db/319) todos son de Madrid.
  const columna = via === 'ett' ? 'td.obligatorio_ett' : 'td.obligatorio';
  const docs = await db.consulta(
    `SELECT d.etiqueta
       FROM v_documento_falta_persona d
       JOIN cat_tipo_documento td ON td.codigo = d.tipo
      WHERE d.conductor_id = $1 AND td.previo_alta AND ${columna}
        AND NOT (d.tipo = ANY($2::text[]))
      ORDER BY td.orden`, [c.id, opcionalesDe(c.sede || 'madrid')]);

  return [...faltan, ...docs.rows.map(d => 'Documento: ' + d.etiqueta)];
}

module.exports = { CAMPOS, faltaPara, opcionalesDe, opcionalEn };
