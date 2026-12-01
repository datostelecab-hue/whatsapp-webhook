// ============================================================
// LA CARTA DE HORAS EN PDF — la que sale por SMS certificado (db/317, 01/12/2026)
// ============================================================
// Camilo: «que me deje escoger si lo apruebo para la gente o enviarlo
// directamente por Mensatek con el adjunto por PDF». Por YouTrust la carta es
// su plantilla («Comunicación al trabajador»); por SMS no hay plantilla, así que
// el ERP la hace en PDF con el MISMO texto de la carta de RR. HH., los días y el
// total del envío (también si se personalizó).
//
// Lo único que cambia es el final: por SMS no hay firma. Donde la carta dice
// «Firma y Conformidad» y que la firma acredita la recepción, aquí dice que la
// acredita la entrega certificada (el certificado de Mensatek).
'use strict';

const { PDFDocument, rgb, StandardFonts } = require('pdf-lib');
const cuenta = require('./comunicaciones');

const EMPRESA = 'TIBUS LUXURY SERVICES, S.L.';
const NEGRO = rgb(0.1, 0.1, 0.12);
const SUAVE = rgb(0.38, 0.4, 0.45);
// Helvetica va en WinAnsi: el latín de siempre más estos. Lo demás no se puede escribir.
const EXTRA = new Set(['•', '–', '—', '€', '“', '”', '‘', '’', '…']);
const limpio = s => [...String(s == null ? '' : s)].filter(c => c.charCodeAt(0) <= 0xFF || EXTRA.has(c)).join('');

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const hoyLargo = () => {
  const h = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date());
  return `${Number(h.slice(8, 10))} de ${MESES[Number(h.slice(5, 7)) - 1]} de ${h.slice(0, 4)}`;
};

/**
 * El PDF de una carta de horas. `f`: el envío de Firmas (su `detalle`, con las
 * líneas y el total; el nombre del firmante). → { nombre, buffer }
 */
async function generar(f) {
  const x = f.detalle || {};
  const nombre = limpio(f.firmante_nombre || f.nombre || '');
  const doc = await PDFDocument.create();
  doc.setTitle(limpio(`Comunicación al trabajador - ${nombre}`));
  doc.setAuthor(EMPRESA);
  const normal = await doc.embedFont(StandardFonts.Helvetica);
  const negrita = await doc.embedFont(StandardFonts.HelveticaBold);

  const ANCHO = 595.28, ALTO = 841.89, MARGEN = 72;
  const util = ANCHO - MARGEN * 2;
  let pagina = doc.addPage([ANCHO, ALTO]);
  let y = ALTO - MARGEN;

  const nuevaSiHaceFalta = alto => {
    if (y - alto >= MARGEN) return;
    pagina = doc.addPage([ANCHO, ALTO]);
    y = ALTO - MARGEN;
  };
  // Un párrafo: trozos [texto, negrita?] que se parten en líneas que caben.
  const parrafo = (trozos, { tam = 10.5, interlinea = 1.45, despues = 10, sangria = 0, color = NEGRO } = {}) => {
    const palabras = [];
    trozos.forEach(([t, b]) => limpio(t).split(/(\s+)/).filter(Boolean).forEach(p => palabras.push({ p, f: b ? negrita : normal })));
    const lineas = [[]];
    let ancho = 0;
    for (const w of palabras) {
      const a = w.f.widthOfTextAtSize(w.p, tam);
      if (/^\s+$/.test(w.p)) { if (lineas[lineas.length - 1].length) { lineas[lineas.length - 1].push(w); ancho += a; } continue; }
      if (ancho + a > util - sangria && lineas[lineas.length - 1].length) {
        const ult = lineas[lineas.length - 1];
        while (ult.length && /^\s+$/.test(ult[ult.length - 1].p)) ult.pop();
        lineas.push([]);
        ancho = 0;
      }
      lineas[lineas.length - 1].push(w);
      ancho += a;
    }
    for (const l of lineas) {
      nuevaSiHaceFalta(tam * interlinea);
      let xx = MARGEN + sangria;
      for (const w of l) {
        pagina.drawText(w.p, { x: xx, y: y - tam, size: tam, font: w.f, color });
        xx += w.f.widthOfTextAtSize(w.p, tam);
      }
      y -= tam * interlinea;
    }
    y -= despues;
  };

  parrafo([[EMPRESA, true]], { tam: 9, despues: 2, color: SUAVE });
  parrafo([[`En Madrid, a ${hoyLargo()}`, false]], { tam: 9, despues: 26, color: SUAVE });
  parrafo([['Comunicación al trabajador', true]], { tam: 16, despues: 18 });
  parrafo([[nombre, true]], { tam: 11, despues: 14 });
  parrafo([['Por medio del presente documento, se le comunica oficialmente la incidencia registrada en su jornada laboral relativa a su ausencia no justificada del puesto de trabajo, de acuerdo con los siguientes detalles:', false]]);
  parrafo([['Fecha de la incidencia:', true]], { despues: 4 });
  const lineas = (x.lineas || []).map(l => `• ${cuenta.diaLargo(l.dia)} – ${cuenta.coma(l.debe)} horas`);
  lineas.forEach((l, i) => parrafo([[l, false]], { sangria: 14, despues: i === lineas.length - 1 ? 10 : 1 }));
  parrafo([['Horario de la ausencia sin justificar: ', true], [x.total || `${cuenta.coma(x.debe || 0)} h`, false]]);
  parrafo([['Motivo: ', true], ['Ausencia del puesto de trabajo sin justificación ni autorización previa por parte de la empresa.', false]]);
  parrafo([['Conforme a la normativa laboral vigente y al principio de reciprocidad de las obligaciones contractuales (trabajo efectivo a cambio de retribución), el tiempo no trabajado de forma injustificada no devenga derecho a salario. Por consiguiente, se procederá al descuento proporcional correspondiente en la nómina del mes en curso por un valor equivalente a las horas mencionadas.', false]], { despues: 16 });
  parrafo([['Notificación:', true]], { despues: 4 });
  parrafo([['El/la trabajador/a queda enterado/a de la incidencia descrita y de la aplicación del descuento salarial correspondiente.', false]]);
  parrafo([['(Nota: La entrega certificada de este documento por SMS acredita la recepción de la notificación, sin perjuicio de su derecho a presentar las alegaciones o justificantes que considere oportunos en el plazo establecido).', false]], { tam: 9.5, color: SUAVE });

  const sem = x.semana || {};
  const dm = iso => (iso ? `${iso.slice(8, 10)}-${iso.slice(5, 7)}` : '');
  const archivo = `Comunicacion de horas - ${nombre.replace(/[\\/:*?"<>|,]/g, '')} - semana ${dm(sem.desde)} a ${dm(sem.hasta)}.pdf`;
  return { nombre: archivo, buffer: Buffer.from(await doc.save()) };
}

module.exports = { generar };
