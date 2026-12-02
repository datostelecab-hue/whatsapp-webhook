// ============================================================
// ¿QUIÉN TENÍA EL COCHE? — EL JUSTIFICANTE EN PDF (02/12/2026)
// ============================================================
// Camilo eligió «Sí, en PDF»: la consulta como justificante (para contestar una
// multa, por ejemplo), con la matrícula, la hora, lo que dice cada fuente y
// quién lo consultó y cuándo. A4 vertical, con la cabecera de la casa; las
// tablas de cada fuente parten de página solas.
'use strict';

const { PDFDocument, rgb, StandardFonts } = require('pdf-lib');
const path = require('path');
const fs = require('fs');

const LOGO = path.join(__dirname, '..', '..', 'public', 'assets', 'logo-128.png');
const EMPRESA = 'TIBUS LUXURY SERVICES, S.L.';
const C = {
  dark: rgb(0.12, 0.14, 0.19), gold: rgb(0.91, 0.72, 0.29), texto: rgb(0.16, 0.19, 0.24),
  suave: rgb(0.42, 0.45, 0.51), linea: rgb(0.85, 0.87, 0.90), franja: rgb(0.97, 0.97, 0.98),
  cabTexto: rgb(0.78, 0.80, 0.84), ahora: rgb(1, 0.96, 0.85), aviso: rgb(0.72, 0.42, 0.02), rojo: rgb(0.72, 0.16, 0.16),
};
// Las fuentes estándar del PDF (WinAnsi) no escriben flechas, guiones largos ni emojis.
const SUST = { '→': '->', '–': '-', '—': '-', '·': '-', '…': '...', '“': '"', '”': '"', '‘': "'", '’': "'", '€': 'EUR', '−': '-', '×': 'x', '«': '"', '»': '"' };
// Lo que la Helvetica del PDF (WinAnsi) sí escribe aparte de Latin-1.
const WINANSI = new Set('ŠšŽžŒœŸƒˆ˜‚„†‡‰‹›•™');
const SIN_TILDE = { 'ł': 'l', 'Ł': 'L', 'đ': 'd', 'Đ': 'D', 'ı': 'i', 'ø': 'ø' };
/**
 * Un texto que el PDF puede escribir. Las letras de fuera (Ș, ă, ł…) se
 * transliteran en vez de borrarse: «ȘTEFAN MĂDĂLIN» salía «TEFAN MDLIN»
 * (revisión, 02/12/2026). Los caracteres de control, que tumban la generación,
 * pasan a espacio. El salto de línea se queda: separa párrafos.
 */
const L = s => [...String(s == null ? '' : s).replace(/[→–—·…“”‘’€−×«»]/g, c => SUST[c])].map(ch => {
  const cp = ch.codePointAt(0);
  if (ch === '\n') return ch;
  if (cp < 0x20 || (cp >= 0x7F && cp < 0xA0)) return ' ';
  if (cp <= 0xFF || WINANSI.has(ch)) return ch;
  if (SIN_TILDE[ch]) return SIN_TILDE[ch];
  const base = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return [...base].every(c => c.codePointAt(0) <= 0xFF) ? base : '';
}).join('').trim();

const nombreFichero = r => `Quien tenia el coche - ${L(r.consulta.matricula)} - ${r.consulta.fecha} ${r.consulta.hora.replace(':', 'h')}.pdf`;

/** @returns {Promise<Uint8Array>} */
async function generar(r) {
  const doc = await PDFDocument.create();
  doc.setTitle(L(`Quién tenía el coche ${r.consulta.matricula} el ${r.consulta.texto}`));
  doc.setCreator(EMPRESA);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  let logo = null;
  if (fs.existsSync(LOGO)) { try { logo = await doc.embedPng(fs.readFileSync(LOGO)); } catch (_) { /* sin logo */ } }

  const W = 595, H = 842, MX = 40, ABAJO = 50;
  let pg, y;

  /** Parte un texto en líneas que caben en `ancho`. */
  const partir = (t, f, size, ancho) => {
    const out = [];
    for (const parrafo of L(t).split('\n')) {
      let linea = '';
      for (const palabra of parrafo.split(/\s+/).filter(Boolean)) {
        const prueba = linea ? `${linea} ${palabra}` : palabra;
        if (f.widthOfTextAtSize(prueba, size) <= ancho) { linea = prueba; continue; }
        if (linea) out.push(linea);
        // Una palabra más ancha que la columna, a trozos.
        let p = palabra;
        while (f.widthOfTextAtSize(p, size) > ancho && p.length > 1) {
          let k = p.length - 1;
          while (k > 1 && f.widthOfTextAtSize(p.slice(0, k), size) > ancho) k--;
          out.push(p.slice(0, k)); p = p.slice(k);
        }
        linea = p;
      }
      out.push(linea);
    }
    return out.length ? out : [''];
  };

  const nuevaPagina = () => {
    pg = doc.addPage([W, H]);
    y = H - MX;
  };
  const cabe = alto => { if (y - alto < ABAJO) nuevaPagina(); };
  const escribe = (t, { f = reg, size = 9, color = C.texto, x = MX, ancho = W - MX * 2, salto = 3 } = {}) => {
    for (const l of partir(t, f, size, ancho)) {
      cabe(size + salto);
      pg.drawText(l, { x, y: y - size, size, font: f, color });
      y -= size + salto;
    }
  };

  // ── La cabecera ──
  nuevaPagina();
  pg.drawRectangle({ x: 0, y: H - 64, width: W, height: 64, color: C.dark });
  let xt = MX;
  if (logo) { pg.drawImage(logo, { x: MX, y: H - 54, width: 44, height: 44 }); xt = MX + 54; }
  pg.drawText(L('¿Quién tenía el coche?'), { x: xt, y: H - 30, size: 16, font: bold, color: C.gold });
  pg.drawText(L(`Justificante de la consulta  -  ${EMPRESA}`), { x: xt, y: H - 48, size: 9, font: reg, color: C.cabTexto });
  y = H - 84;

  // ── La consulta ──
  const dato = (et, v) => {
    const lineas = partir(v || '-', bold, 9.5, W - MX * 2 - 120);
    cabe(lineas.length * 13);
    pg.drawText(L(et), { x: MX, y: y - 9, size: 8.5, font: reg, color: C.suave });
    lineas.forEach((l, i) => pg.drawText(l, { x: MX + 120, y: y - 9 - i * 12, size: 9.5, font: bold, color: C.texto }));
    y -= Math.max(14, lineas.length * 12 + 2);
  };
  const c = r.coche;
  dato('Matrícula', `${r.consulta.matricula}${c.marca ? `  (${c.marca})` : ''}`);
  dato('Día y hora', r.consulta.texto);
  dato('Turno', `${r.turno.texto.charAt(0).toUpperCase()}${r.turno.texto.slice(1)}${r.turno.cambio ? ` (a ${r.turno.minutosAlCambio} min del relevo de las ${r.turno.cambioA})` : ''}`);
  dato('Estado del coche', [c.estado ? `${c.estado.etiqueta} ese día` : null, c.baja ? `De baja desde el ${c.baja.split('-').reverse().join('/')}` : null,
    !c.enFlota ? 'No está en Vehículos' : null].filter(Boolean).join('. ') || 'Sin datos');
  dato('Se mira', `Lo que pasó ${r.consulta.ventana}`);
  dato('Consultado por', `${r.consultado.por}, el ${r.consultado.cuando}`);
  y -= 6;

  const titulo = t => {
    cabe(64);   // que el título no se quede solo al pie de una página
    y -= 6;
    pg.drawText(L(t), { x: MX, y: y - 11, size: 11.5, font: bold, color: C.dark });
    y -= 16;
    pg.drawLine({ start: { x: MX, y }, end: { x: W - MX, y }, thickness: 0.7, color: C.gold });
    y -= 6;
  };

  // ── Lo más probable (la regla de Multas) ──
  titulo('Lo más probable');
  const p = r.propuesta;
  if (!p) escribe('No se pudo calcular la propuesta.', { color: C.suave });
  else {
    if (p.dudosa) escribe(`Dudosa: ${p.motivo || ''}`, { f: bold, color: C.aviso, size: 10 });
    else escribe(`Propuesta: ${p.propuesto.nombre}`, { f: bold, size: 10.5 });
    for (const cand of p.candidatos || []) {
      escribe(cand.nombre, { f: bold, x: MX + 8, ancho: W - MX * 2 - 8 });
      for (const fu of cand.fuentes) escribe(`- ${({ bolt: 'BOLT', cuadrante: 'Cuadrante', fichaje: 'Fichaje del turno' })[fu.fuente] || fu.fuente}: ${fu.texto}`, { x: MX + 16, ancho: W - MX * 2 - 16, color: C.suave, size: 8.5 });
    }
    if (p.titular) escribe(`Titular por descarte: ${p.titular.nombre}. ${p.titular.texto}`, { size: 8.5 });
    for (const n of p.notas || []) escribe(n, { size: 8.5, color: C.suave });
  }

  // ── Lo último antes de esa hora ──
  titulo('Lo último que se sabe antes de esa hora');
  if (!(r.ultimos || []).length) escribe('Ninguna fuente tiene a nadie con este coche antes de esa hora.', { color: C.suave });
  for (const u of r.ultimos || []) escribe(`${u.fuente}: ${u.quien}. ${u.texto}.`, { size: 9 });

  // ── Cada fuente ──
  const COL = [MX, MX + 96, MX + 236];
  const ANCHO = [90, 134, W - MX - (MX + 236)];
  for (const s of r.secciones) {
    titulo(s.titulo);
    escribe(s.resumen, { f: bold, size: 9 });
    if (s.error) escribe(s.error, { color: C.rojo, size: 8.5 });
    for (const n of s.notas || []) escribe(n, { color: C.suave, size: 8.5 });
    if (!s.filas.length) continue;
    y -= 2;
    cabe(30);
    ['Cuándo', 'Quién', 'Qué'].forEach((t, i) => pg.drawText(L(t), { x: COL[i], y: y - 8, size: 8, font: bold, color: C.suave }));
    y -= 12;
    for (const f of s.filas) {
      const cols = [partir(f.cuando, reg, 8.5, ANCHO[0]), partir(f.quien, bold, 8.5, ANCHO[1]), partir(f.que, reg, 8.5, ANCHO[2])];
      const alto = Math.max(...cols.map(x => x.length)) * 11 + 4;
      cabe(alto);
      if (f.ahora) pg.drawRectangle({ x: MX - 4, y: y - alto + 2, width: W - MX * 2 + 8, height: alto, color: C.ahora });
      cols.forEach((lineas, i) => lineas.forEach((l, k) =>
        pg.drawText(l, { x: COL[i], y: y - 9 - k * 11, size: 8.5, font: i === 1 ? bold : reg, color: f.despues ? C.suave : C.texto })));
      y -= alto;
      pg.drawLine({ start: { x: MX, y: y + 1 }, end: { x: W - MX, y: y + 1 }, thickness: 0.4, color: C.linea });
    }
  }
  y -= 8;
  escribe('En amarillo, lo que cubre la hora consultada; en gris, lo que pasó después. Las horas son de Madrid.', { size: 8, color: C.suave });

  // ── El pie de cada página ──
  const paginas = doc.getPages();
  paginas.forEach((pag, i) => {
    pag.drawLine({ start: { x: MX, y: 34 }, end: { x: W - MX, y: 34 }, thickness: 0.5, color: C.linea });
    pag.drawText(L(`${r.consulta.matricula} - ${r.consulta.texto} - consultado por ${r.consultado.por} el ${r.consultado.cuando}`),
      { x: MX, y: 22, size: 7.5, font: reg, color: C.suave });
    const pie = L(`Página ${i + 1} de ${paginas.length}`);
    pag.drawText(pie, { x: W - MX - reg.widthOfTextAtSize(pie, 7.5), y: 22, size: 7.5, font: reg, color: C.suave });
  });
  return doc.save();
}

module.exports = { generar, nombreFichero, _texto: L };
