import fontkit from '@pdf-lib/fontkit';
import {
  clip, closePath, endPath, fill, lineTo, moveTo, PDFDocument,
  popGraphicsState, pushGraphicsState, rectangle, rgb, setFillingColor,
} from 'pdf-lib';

const mm = 72 / 25.4;
const width = 420 * mm;
const height = 297 * mm;
const frame = 9 * mm;
const margin = 18 * mm;
const gap = 9 * mm;
const pillarCount = 4;
const innerWidth = width - 2 * margin;
const cardWidth = (innerWidth - (pillarCount - 1) * gap) / pillarCount;
const nameWidth = cardWidth - 2 * mm;
const bannerHeight = 48 * mm;
const bannerBottom = height - frame - bannerHeight;
const tableTop = bannerBottom - 12 * mm;
const bottom = 17 * mm;
const champagne = rgb(251 / 255, 232 / 255, 199 / 255);
const ivory = rgb(251 / 255, 244 / 255, 232 / 255);
const wine = rgb(80 / 255, 16 / 255, 30 / 255);
const deepWine = rgb(58 / 255, 10 / 255, 23 / 255);
const gold = rgb(150 / 255, 100 / 255, 43 / 255);
const foil = rgb(206 / 255, 162 / 255, 92 / 255);
const lightGold = rgb(217 / 255, 191 / 255, 149 / 255);
const ink = rgb(50 / 255, 22 / 255, 33 / 255);
const muted = rgb(103 / 255, 80 / 255, 74 / 255);

function normalize(value, charset, description) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(description + ' mancante.');
  const normalized = value.normalize('NFC').trim().replace(/\s+/gu, ' ');
  if (Array.from(normalized).some(char => !charset.has(char.codePointAt(0)))) {
    throw new Error(description + ' contiene un carattere che il font del tableau non supporta.');
  }
  return normalized;
}

function wrap(value, font, size, maxWidth) {
  const lines = [];
  let line = '';
  const fits = text => font.widthOfTextAtSize(text, size) <= maxWidth;
  for (const word of value.split(' ')) {
    const next = line ? line + ' ' + word : word;
    if (fits(next)) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    line = '';
    for (const char of word) {
      if (line && !fits(line + char)) {
        lines.push(line);
        line = '';
      }
      line += char;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function centered(page, text, x, y, font, size, color) {
  page.drawText(text, { x: x - font.widthOfTextAtSize(text, size) / 2, y, font, size, color });
}

function rule(page, x1, x2, y, color, thickness = .65) {
  page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, color, thickness });
}

function tracked(page, text, x, y, font, size, gap, color) {
  for (const letter of text) {
    page.drawText(letter, { x, y, font, size, color });
    x += font.widthOfTextAtSize(letter, size) + gap;
  }
}

function centeredTracked(page, text, x, y, font, size, gap, color) {
  const textWidth = Array.from(text).reduce((sum, letter) => sum + font.widthOfTextAtSize(letter, size), 0);
  tracked(page, text, x - (textWidth + (text.length - 1) * gap) / 2, y, font, size, gap, color);
}

function sparkle(page, x, y, radius, color) {
  page.pushOperators(
    pushGraphicsState(), setFillingColor(color),
    moveTo(x, y + radius), lineTo(x + radius * .2, y + radius * .23),
    lineTo(x + radius * .67, y), lineTo(x + radius * .2, y - radius * .23),
    lineTo(x, y - radius), lineTo(x - radius * .2, y - radius * .23),
    lineTo(x - radius * .67, y), lineTo(x - radius * .2, y + radius * .23),
    closePath(), fill(), popGraphicsState(),
  );
}

function titleLayout(value, font) {
  for (let size = 28; size >= 21; size--) {
    if (font.widthOfTextAtSize(value, size) <= nameWidth) return { lines: [value], size, leading: size * 1.13 };
  }
  for (let size = 23; size >= 17; size--) {
    const lines = wrap(value, font, size, nameWidth);
    if (lines.length <= 2) return { lines, size, leading: size * 1.13 };
  }
  throw new Error('Un nome di tavolo è troppo lungo per il tableau.');
}

function rowLayout(value, font, size, maxWidth) {
  const lines = wrap(value, font, size, maxWidth);
  const leading = size * 1.24;
  return { lines, leading, height: lines.length * leading + 1.5 };
}

function prepareUnassigned(names, font) {
  if (!names.length) return null;
  const section = { rows: [], height: 11 * mm };
  for (let offset = 0; offset < names.length; offset += pillarCount) {
    const cells = names.slice(offset, offset + pillarCount).map(value => rowLayout(value, font, 10.75, nameWidth));
    const rowHeight = Math.max(...cells.map(cell => cell.height));
    section.rows.push({ cells, height: rowHeight });
    section.height += rowHeight;
  }
  return section;
}

function fitTables(tables, font, panel) {
  const headingHeight = Math.max(...tables.map(({ title }) => title.lines.length * title.leading));
  const titleTop = tableTop - 5 * mm;
  const namesTop = titleTop - headingHeight - 5 * mm;
  const namesBottom = bottom + (panel ? panel.height + 5 * mm : 0);
  for (let size = 17.5; size >= 9.5; size -= .5) {
    const columns = tables.map(({ title, people }) => ({
      title, rows: people.map(person => rowLayout(person, font, size, nameWidth)),
    }));
    const tallest = Math.max(...columns.map(({ rows }) => rows.reduce((sum, row) => sum + row.height, 0)));
    if (namesTop - tallest >= namesBottom) return { columns, size, titleTop, namesTop, namesBottom };
  }
  throw new Error('I nominativi non rientrano su un solo A3 alla dimensione minima di stampa.');
}

function drawBanner(page, fonts, sphere) {
  const bannerWidth = width - 2 * frame;
  page.drawRectangle({ x: frame, y: bannerBottom, width: bannerWidth, height: bannerHeight, color: deepWine });
  page.pushOperators(pushGraphicsState(), rectangle(frame, bannerBottom, bannerWidth, bannerHeight), clip(), endPath());
  const image = sphere.scaleToFit(68 * mm, 68 * mm);
  page.drawImage(sphere, { x: frame - 12 * mm, y: bannerBottom - 17 * mm, ...image });
  page.pushOperators(popGraphicsState());
  page.drawRectangle({
    x: frame + 2.5 * mm, y: bannerBottom + 2.5 * mm,
    width: bannerWidth - 5 * mm, height: bannerHeight - 5 * mm, borderColor: foil, borderWidth: .55,
  });
  const titleCenter = 181 * mm;
  const signature = 346 * mm;
  centered(page, 'Trova il tuo tavolo', titleCenter, bannerBottom + 21 * mm, fonts.name, 58, champagne);
  const ornamentY = bannerBottom + 12.5 * mm;
  rule(page, titleCenter - 25 * mm, titleCenter - 4 * mm, ornamentY, foil);
  rule(page, titleCenter + 4 * mm, titleCenter + 25 * mm, ornamentY, foil);
  sparkle(page, titleCenter, ornamentY, 2.1 * mm, foil);
  sparkle(page, 73 * mm, bannerBottom + 36 * mm, 3 * mm, foil);
  sparkle(page, 82 * mm, bannerBottom + 41 * mm, 1.4 * mm, foil);
  page.drawLine({
    start: { x: 291 * mm, y: bannerBottom + 10 * mm },
    end: { x: 291 * mm, y: bannerBottom + 38 * mm },
    color: foil, thickness: .55,
  });
  centeredTracked(page, 'BARBARA', signature, bannerBottom + 34 * mm, fonts.labels, 11, 3, champagne);
  centered(page, '40', signature, bannerBottom + 10 * mm, fonts.name, 76, champagne);
  sparkle(page, 318 * mm, bannerBottom + 20 * mm, 2.35 * mm, foil);
  sparkle(page, 374 * mm, bannerBottom + 20 * mm, 2.35 * mm, foil);
}

function drawColumns(page, { columns, size, titleTop, namesTop, namesBottom }, fonts) {
  for (const [index, { title, rows }] of columns.entries()) {
    const x = margin + index * (cardWidth + gap);
    if (index) {
      const divider = x - gap / 2;
      page.drawLine({
        start: { x: divider, y: namesBottom }, end: { x: divider, y: tableTop + 1.5 * mm },
        color: lightGold, thickness: .55,
      });
    }
    tracked(page, 'TAVOLO', x, tableTop, fonts.labels, 9.5, 2.7, gold);
    title.lines.forEach((line, row) => {
      page.drawText(line, { x, y: titleTop - title.size * .87 - row * title.leading, font: fonts.name, size: title.size, color: wine });
    });
    rule(page, x, x + 16 * mm, namesTop + 3 * mm, gold, .7);
    let y = namesTop;
    if (!rows.length) {
      page.drawText('Nessun posto assegnato', { x, y: y - 11, font: fonts.details, size: 11, color: muted });
    }
    for (const row of rows) {
      row.lines.forEach((line, lineIndex) => {
        page.drawText(line, { x, y: y - size - lineIndex * row.leading, font: fonts.details, size, color: ink });
      });
      y -= row.height;
    }
  }
}

function drawPanel(page, panel, fonts) {
  const y = bottom;
  const top = y + panel.height;
  rule(page, margin, width - margin, top, gold);
  page.drawText('Da assegnare', { x: margin, y: top - 6 * mm, font: fonts.labels, size: 12, color: wine });
  let rowTop = top - 8 * mm;
  for (const row of panel.rows) {
    row.cells.forEach((cell, column) => {
      const x = margin + column * (cardWidth + gap);
      cell.lines.forEach((line, index) => {
        page.drawText(line, { x, y: rowTop - 10.75 - index * cell.leading, font: fonts.details, size: 10.75, color: ink });
      });
    });
    rowTop -= row.height;
  }
}

export async function makeTableau({ tables, unassigned }, { sphere, name, details, labels }) {
  if (!Array.isArray(tables) || tables.length !== pillarCount || !Array.isArray(unassigned) || tables.some(table => !Array.isArray(table?.people))) {
    throw new Error('I dati del tableau non sono validi.');
  }
  if (!tables.some(table => table.people.length) && !unassigned.length) {
    throw new Error('Non ci sono persone da inserire nel tableau.');
  }
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle('Barbara 40 – Tableau dei tavoli');
  doc.setSubject('Tableau A3 orizzontale');
  const [nameFont, detailsFont, labelsFont, image] = await Promise.all([
    doc.embedFont(name, { subset: true }), doc.embedFont(details, { subset: true }),
    doc.embedFont(labels, { subset: true }), doc.embedPng(sphere),
  ]);
  const fonts = { name: nameFont, details: detailsFont, labels: labelsFont };
  const names = new Set(detailsFont.getCharacterSet());
  const titles = new Set(nameFont.getCharacterSet());
  const groups = tables.map(({ name, people }) => ({
    title: titleLayout(normalize(name, titles, 'Il nome di un tavolo').replace(/^tavolo\s+/iu, ''), nameFont),
    people: people.map(value => normalize(value, names, 'Un nominativo')),
  }));
  const panel = prepareUnassigned(unassigned.map(value => normalize(value, names, 'Un nominativo')), detailsFont);
  const layout = fitTables(groups, detailsFont, panel);
  const page = doc.addPage([width, height]);
  page.setTrimBox(0, 0, width, height);
  page.setBleedBox(0, 0, width, height);
  page.drawRectangle({ x: 0, y: 0, width, height, color: ivory });
  drawBanner(page, fonts, image);
  page.drawRectangle({
    x: frame, y: frame, width: width - 2 * frame, height: height - 2 * frame,
    borderWidth: .7, borderColor: gold,
  });
  drawColumns(page, layout, fonts);
  if (panel) drawPanel(page, panel, fonts);
  return { bytes: await doc.save() };
}
