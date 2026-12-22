import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb } from 'pdf-lib';

const mm = 72 / 25.4;
const width = 420 * mm;
const height = 297 * mm;
const margin = 12 * mm;
const gap = 5 * mm;
const pillarCount = 4;
const innerWidth = width - 2 * margin;
const cardWidth = (innerWidth - (pillarCount - 1) * gap) / pillarCount;
const nameWidth = cardWidth - 10 * mm;
const bannerHeight = 42 * mm;
const cardTop = height - margin - bannerHeight - 5 * mm;
const bottom = margin;
const champagne = rgb(251 / 255, 232 / 255, 199 / 255);
const ivory = rgb(251 / 255, 244 / 255, 232 / 255);
const cream = rgb(255 / 255, 251 / 255, 244 / 255);
const wine = rgb(80 / 255, 16 / 255, 30 / 255);
const deepWine = rgb(48 / 255, 7 / 255, 17 / 255);
const gold = rgb(167 / 255, 116 / 255, 54 / 255);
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

function titleLayout(value, font) {
  for (let size = 23; size >= 18; size--) {
    if (font.widthOfTextAtSize(value, size) <= nameWidth) return { lines: [value], size, leading: size * 1.13 };
  }
  for (let size = 23; size >= 15; size--) {
    const lines = wrap(value, font, size, nameWidth);
    if (lines.length <= 2) return { lines, size, leading: size * 1.13 };
  }
  throw new Error('Un nome di tavolo è troppo lungo per il tableau.');
}

function rowLayout(value, font, size, maxWidth) {
  const lines = wrap(value, font, size, maxWidth);
  const leading = size * 1.18;
  return { lines, leading, height: lines.length * leading + 1.8 + (size - 10.5) * .5 };
}

function prepareUnassigned(names, font) {
  if (!names.length) return null;
  const section = { rows: [], height: 10 * mm };
  for (let offset = 0; offset < names.length; offset += pillarCount) {
    const cells = names.slice(offset, offset + pillarCount).map(value => rowLayout(value, font, 10.75, nameWidth));
    const rowHeight = Math.max(...cells.map(cell => cell.height));
    section.rows.push({ cells, height: rowHeight });
    section.height += rowHeight;
  }
  return section;
}

function fitTables(tables, font, panel) {
  const available = cardTop - bottom - (panel ? panel.height + gap : 0);
  const stripeHeight = Math.max(...tables.map(({ title }) => title.lines.length * title.leading)) + 5.7 * mm;
  // Keep the roster typography uniform and measure against the actual embedded font.
  for (let size = 15.5; size >= 9.5; size -= .5) {
    const cards = tables.map(({ title, people }) => {
      const rows = people.map(person => rowLayout(person, font, size, nameWidth));
      const listHeight = rows.reduce((sum, row) => sum + row.height, 0);
      return { title, rows, stripeHeight, height: stripeHeight + (rows.length ? listHeight + 8.3 * mm : 13.3 * mm), size };
    });
    const alignedHeight = Math.max(...cards.map(card => card.height));
    if (alignedHeight <= available) return { cards, alignedHeight };
  }
  throw new Error('I nominativi non rientrano su un solo A3 alla dimensione minima di stampa.');
}

function drawBanner(page, fonts, sphere) {
  const top = height - margin;
  const y = top - bannerHeight;
  page.drawRectangle({ x: margin, y, width: innerWidth, height: bannerHeight, color: deepWine });
  page.drawRectangle({
    x: margin + 2 * mm, y: y + 2 * mm, width: innerWidth - 4 * mm,
    height: bannerHeight - 4 * mm, borderWidth: .6, borderColor: lightGold,
  });
  const image = sphere.scaleToFit(31 * mm, 31 * mm);
  const artY = y + (bannerHeight - image.height) / 2;
  for (const x of [margin + 11 * mm, width - margin - 11 * mm - image.width]) {
    page.drawImage(sphere, { x, y: artY, ...image });
  }
  centered(page, 'BARBARA · 40 ANNI', width / 2, top - 12.5 * mm, fonts.labels, 12, champagne);
  centered(page, 'Trova il tuo tavolo', width / 2, y + 10 * mm, fonts.name, 45, champagne);
}

function drawCard(page, card, column, alignedHeight, fonts) {
  const x = margin + column * (cardWidth + gap);
  const center = x + cardWidth / 2;
  page.drawRectangle({
    x, y: cardTop - alignedHeight, width: cardWidth, height: alignedHeight,
    color: cream, borderColor: lightGold, borderWidth: .8,
  });
  const { stripeHeight } = card;
  page.drawRectangle({ x, y: cardTop - stripeHeight, width: cardWidth, height: stripeHeight, color: wine });
  const titleTop = cardTop - (stripeHeight - card.title.lines.length * card.title.leading) / 2;
  card.title.lines.forEach((line, index) =>
    centered(page, line, center, titleTop - card.title.size * .85 - index * card.title.leading,
      fonts.name, card.title.size, champagne));
  let y = cardTop - stripeHeight - 6.3 * mm;
  if (!card.rows.length) {
    centered(page, 'Nessun posto assegnato', center, y - 10.5, fonts.details, 10.5, muted);
  }
  for (const [index, row] of card.rows.entries()) {
    row.lines.forEach((line, lineIndex) =>
      centered(page, line, center, y - card.size - lineIndex * row.leading, fonts.details, card.size, ink));
    y -= row.height;
    if (index < card.rows.length - 1) rule(page, x + 7 * mm, x + cardWidth - 7 * mm, y, lightGold, .35);
  }
}

function drawPanel(page, panel, fonts) {
  const y = bottom;
  const top = y + panel.height;
  page.drawRectangle({
    x: margin, y, width: innerWidth, height: panel.height, color: cream, borderColor: gold, borderWidth: .75,
  });
  centered(page, 'Da assegnare', width / 2, top - 5.5 * mm, fonts.labels, 12, wine);
  let rowTop = top - 8 * mm;
  for (const row of panel.rows) {
    row.cells.forEach((cell, column) => {
      const center = margin + column * (cardWidth + gap) + cardWidth / 2;
      cell.lines.forEach((line, index) =>
        centered(page, line, center, rowTop - 10.75 - index * cell.leading, fonts.details, 10.75, ink));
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
    title: titleLayout(normalize(name, titles, 'Il nome di un tavolo'), nameFont),
    people: people.map(value => normalize(value, names, 'Un nominativo')),
  }));
  const panel = prepareUnassigned(unassigned.map(value => normalize(value, names, 'Un nominativo')), detailsFont);
  const { cards, alignedHeight } = fitTables(groups, detailsFont, panel);
  const page = doc.addPage([width, height]);
  page.setTrimBox(0, 0, width, height);
  page.setBleedBox(0, 0, width, height);
  page.drawRectangle({ x: 0, y: 0, width, height, color: ivory });
  drawBanner(page, fonts, image);
  cards.forEach((card, column) => drawCard(page, card, column, alignedHeight, fonts));
  if (panel) drawPanel(page, panel, fonts);
  return { bytes: await doc.save() };
}
