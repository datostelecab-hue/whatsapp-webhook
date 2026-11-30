// ============================================================
// EL COMPROBANTE DE UN COBRO EN MANO (ítem 12, db/314, 30/11/2026)
// ============================================================
// Ignacio: «Cada cobro registra quién lo recibió, importe, conductor y fecha, y
// emite un comprobante para el conductor». Camilo: PDF (para imprimir o enseñar
// en la ventanilla) y el mismo en su portal. Medio A4, con la cabecera de la
// casa, el recuento de billetes y quién lo recibió.
'use strict';

const { PDFDocument, rgb, StandardFonts } = require('pdf-lib');
const path = require('path');
const fs = require('fs');

const LOGO = path.join(__dirname, '..', '..', 'public', 'assets', 'logo-128.png');
const EMPRESA = 'TIBUS LUXURY SERVICES, S.L.';
const C = {
  dark: rgb(0.12, 0.14, 0.19), gold: rgb(0.91, 0.72, 0.29), texto: rgb(0.16, 0.19, 0.24),
  suave: rgb(0.42, 0.45, 0.51), linea: rgb(0.85, 0.87, 0.90), franja: rgb(0.97, 0.97, 0.98), cabTexto: rgb(0.78, 0.80, 0.84),
  rojo: rgb(0.72, 0.16, 0.16),
};
const SUST = { '→': '->', '–': '-', '—': '-', '·': '-', '…': '...', '“': '"', '”': '"', '‘': "'", '’': "'", '€': 'EUR', '−': '-', '×': 'x' };
const L = s => String(s == null ? '' : s).replace(/[→–—·…“”‘’€−×]/g, c => SUST[c]).replace(/[^\x00-\xFF]/g, '').trim();
const dmy = iso => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
const euros = n => `${(Number(n) || 0).toFixed(2).replace('.', ',')} EUR`;
const DEN = [50000, 20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 20, 10, 5, 2, 1];
const etiquetaDen = c => (c >= 100 ? `${c / 100}` : `0,${String(c).padStart(2, '0')}`);

/** El nombre del fichero. */
const nombreFichero = m => `Comprobante ${m.id} - ${L(m.conductor || 'conductor')} - ${dmy(m.fecha).replace(/\//g, '-')}.pdf`;

/** @returns {Promise<Uint8Array>} */
async function generar(m) {
  const doc = await PDFDocument.create();
  doc.setTitle(L(`Comprobante de entrega de efectivo n.º ${m.id}`));
  doc.setCreator(EMPRESA);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  let logo = null;
  if (fs.existsSync(LOGO)) { try { logo = await doc.embedPng(fs.readFileSync(LOGO)); } catch (_) { /* sin logo */ } }

  const W = 595, H = 421, MX = 36;   // medio A4, apaisado
  const pg = doc.addPage([W, H]);
  pg.drawRectangle({ x: 0, y: H - 56, width: W, height: 56, color: C.dark });
  let xt = MX;
  if (logo) { pg.drawImage(logo, { x: MX, y: H - 48, width: 40, height: 40 }); xt = MX + 50; }
  pg.drawText(L('Comprobante de entrega de efectivo'), { x: xt, y: H - 26, size: 14, font: bold, color: C.gold });
  pg.drawText(L(`${EMPRESA}  -  n.º ${m.id}`), { x: xt, y: H - 43, size: 9, font: reg, color: C.cabTexto });

  let y = H - 80;
  // Lo que no cabe a la izquierda del importe, se corta con «...».
  const cabe = (t, max) => {
    let s = L(t || '-');
    if (bold.widthOfTextAtSize(s, 9.5) <= max) return s;
    while (s.length > 1 && bold.widthOfTextAtSize(`${s}...`, 9.5) > max) s = s.slice(0, -1);
    return `${s}...`;
  };
  const dato = (et, v, x = MX, ancho = 120) => {
    pg.drawText(L(et), { x, y: y - 9, size: 8.5, font: reg, color: C.suave });
    pg.drawText(cabe(v, W - MX - 180 - (x + ancho) - 10), { x: x + ancho, y: y - 9, size: 9.5, font: bold, color: C.texto });
  };
  dato('Conductor', m.conductor); y -= 16;
  if (m.dni_nie) { dato('DNI / NIE', m.dni_nie); y -= 16; }
  dato('Fecha de la entrega', dmy(m.fecha)); y -= 16;
  dato('Recibido por', m.recibido_por || m.apuntado_por); y -= 16;
  dato('Apuntado', `${m.apuntado ? `${dmy(m.apuntado.slice(0, 10))} ${m.apuntado.slice(11)}` : ''}${m.apuntado_por ? ` por ${m.apuntado_por}` : ''}`); y -= 16;
  if (m.observacion) { dato('Observación', m.observacion); y -= 16; }

  // El importe, grande, a la derecha.
  const imp = euros(m.importe);
  pg.drawRectangle({ x: W - MX - 170, y: H - 150, width: 170, height: 60, color: C.franja, borderColor: C.linea, borderWidth: 0.8 });
  pg.drawText(L('Importe entregado'), { x: W - MX - 160, y: H - 108, size: 8.5, font: reg, color: C.suave });
  pg.drawText(L(imp), { x: W - MX - 160 + (150 - bold.widthOfTextAtSize(L(imp), 20)), y: H - 138, size: 20, font: bold, color: C.dark });

  // El recuento de billetes y monedas.
  y -= 10;
  const d = m.desglose || {};
  const filas = DEN.filter(c => Number(d[String(c)]) > 0).map(c => ({ den: c, n: Number(d[String(c)]) }));
  if (filas.length) {
    pg.drawText(L('Recuento'), { x: MX, y: y - 10, size: 10, font: bold, color: C.dark });
    y -= 16;
    pg.drawLine({ start: { x: MX, y }, end: { x: W - MX, y }, thickness: 0.6, color: C.linea });
    y -= 4;
    const col = (W - MX * 2) / 3;
    filas.forEach((f, i) => {
      const x = MX + (i % 3) * col;
      if (i % 3 === 0 && i) y -= 14;
      pg.drawText(L(`${f.n} x ${etiquetaDen(f.den)} EUR = ${euros((f.den * f.n) / 100)}`), { x, y: y - 10, size: 9, font: reg, color: C.texto });
    });
    y -= 18;
  }

  if (m.anulado) {
    pg.drawText(L('ANULADO: este cobro se anuló y no vale como entrega.'), { x: MX, y: y - 12, size: 11, font: bold, color: C.rojo });
    y -= 18;
  }

  pg.drawLine({ start: { x: MX, y: 46 }, end: { x: W - MX, y: 46 }, thickness: 0.6, color: C.linea });
  pg.drawText(L('Acredita que la empresa ha recibido en efectivo el importe indicado, a cuenta de lo cobrado en efectivo en BOLT.'),
    { x: MX, y: 32, size: 7.5, font: reg, color: C.suave });
  pg.drawText(L('Lo tienes también en tu portal, en «Mi efectivo».'), { x: MX, y: 21, size: 7.5, font: reg, color: C.suave });
  return doc.save();
}

module.exports = { generar, nombreFichero };
