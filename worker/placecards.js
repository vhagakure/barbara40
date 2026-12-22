import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, degrees, rgb } from 'pdf-lib';

const mm = 72 / 25.4;
const center = 48 * mm;
const textWidth = 76 * mm;
const wine = rgb(80 / 255, 16 / 255, 30 / 255);
const gold = rgb(196 / 255, 153 / 255, 89 / 255);
const ink = rgb(50 / 255, 22 / 255, 33 / 255);
const champagne = rgb(251 / 255, 232 / 255, 199 / 255);


function wrap(text, font, size) {
  const lines = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const next = line ? line + ' ' + word : word;
    if (font.widthOfTextAtSize(next, size) <= textWidth) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    line = '';
    for (const char of word) {
      if (line && font.widthOfTextAtSize(line + char, size) > textWidth) {
        lines.push(line);
        line = '';
      }
      line += char;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function centered(page, text, y, font, size, color) {
  page.drawText(text, { x: center - font.widthOfTextAtSize(text, size) / 2, y, font, size, color });
}

function addTable(page, tableName, font) {
  let size = 9.5;
  let width = font.widthOfTextAtSize(tableName, size);
  while (width > 69 * mm && size > 7) {
    size -= .5;
    width = font.widthOfTextAtSize(tableName, size);
  }
  if (width > 69 * mm) return false;
  page.drawText(tableName, {
    x: center + width / 2, y: 96.2 * mm, font, size, color: champagne, rotate: degrees(180)
  });
  return true;
}

const lineLimits = { name: 3, details: 4 };

function addName(page, name, font, hasDiet) {
  let size = 23;
  while (size > 17 && font.widthOfTextAtSize(name, size) > textWidth) size -= .5;
  let lines = wrap(name, font, size);
  while (lines.length > lineLimits.name && size > 12) lines = wrap(name, font, size -= .5);
  if (lines.length > lineLimits.name) return false;
  const baseline = (hasDiet ? 29.4 : 25.8) * mm;
  const leading = Math.min(size * 1.12, 14);
  lines.forEach((line, index) => centered(page, line, baseline + ((lines.length - 1) / 2 - index) * leading, font, size, wine));
  return true;
}

function addDiet(page, details, sans, bold) {
  if (details.length === 0) return true;
  if (details.length === 1) {
    const [label, value] = details[0];
    const lines = wrap(value, sans, 10.1);
    if (lines.length === 1) {
      centered(page, label.toLocaleUpperCase('it'), 16.3 * mm, bold, 7.4, wine);
      centered(page, lines[0], 10.5 * mm, sans, 10.1, ink);
      return true;
    }
  }
  let size = 9.5;
  const linesFor = () => details.flatMap(([label, value]) => wrap(label + ' · ' + value, sans, size));
  let lines = linesFor();
  while (lines.length > lineLimits.details && size > 8) {
    size -= .5;
    lines = linesFor();
  }
  if (lines.length > lineLimits.details) return false;
  lines.forEach((line, index) => centered(page, line, 17.9 * mm - index * 10, sans, size, ink));
  return true;
}

export async function makePlacecards(cards, { template, name, details, labels }) {
  const source = await PDFDocument.load(template);
  const document = await PDFDocument.create();
  document.registerFontkit(fontkit);
  document.setTitle('Barbara 40 – Segnaposto');
  document.setSubject('Cavallotti 90 × 100 mm, piega a 50 mm, abbondanza 3 mm');
  const [nameFont, detailsFont, labelFont] = await Promise.all([name, details, labels]
    .map(bytes => document.embedFont(bytes, { subset: true })));
  const background = await document.embedPage(source.getPage(0));
  const overflows = [];
  const nameChars = new Set(nameFont.getCharacterSet());
  const detailChars = new Set(detailsFont.getCharacterSet());
  const labelChars = new Set(labelFont.getCharacterSet());
  const printable = (text, chars) => Array.from(text).every(char => chars.has(char.codePointAt(0)));
  for (const card of cards) {
    const page = document.addPage([96 * mm, 106 * mm]);
    page.setBleedBox(0, 0, 96 * mm, 106 * mm);
    page.setTrimBox(3 * mm, 3 * mm, 90 * mm, 100 * mm);
    page.drawPage(background);
    const tableName = (card.tableName || 'Tavolo da assegnare').toLocaleUpperCase('it').normalize('NFC');
    const tableFits = printable(tableName, labelChars) && addTable(page, tableName, labelFont);
    const details = [
      ['Allergia', card.allergies.join(', ')],
      ['Intolleranza', card.intolerances.join(', ')],
      ['Allergene segnalato', card.unclear.join(', ')]
    ].filter(([, value]) => value);
    const normalizedName = card.name.normalize('NFC');
    const nameFits = printable(normalizedName, nameChars) && addName(page, normalizedName, nameFont, details.length > 0);
    const y = (details.length ? 22.2 : 19.5) * mm;
    page.drawLine({ start: { x: 40 * mm, y }, end: { x: 56 * mm, y }, color: gold, thickness: .5 });
    const dietFits = details.every(([,value]) => printable(value, detailChars)) && addDiet(page, details, detailsFont, labelFont);
    if (!nameFits || !dietFits || !tableFits) overflows.push(card.id);
  }
  return overflows.length ? { overflows } : { bytes: await document.save() };
}
