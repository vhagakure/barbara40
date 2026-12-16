const spreadsheetType = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
const spreadsheetNs = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const officeRelNs = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageRelNs = 'http://schemas.openxmlformats.org/package/2006/relationships';
const xmlHeader = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const encoder = new TextEncoder();

function xmlText(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function worksheet(rows, widths, filter) {
  const columns = widths.map((width, index) =>
    '<col min="' + (index + 1) + '" max="' + (index + 1) + '" width="' + width + '" customWidth="1"/>').join('');
  const data = rows.map((row, index) => {
    const rowNumber = index + 1;
    const cells = row.map((value, column) => {
      const cell = String.fromCharCode(65 + column) + rowNumber;
      return typeof value === 'number' ? '<c r="' + cell + '"><v>' + value + '</v></c>'
        : '<c r="' + cell + '" t="inlineStr"><is><t xml:space="preserve">' + xmlText(value) + '</t></is></c>';
    }).join('');
    return '<row r="' + rowNumber + '">' + cells + '</row>';
  }).join('');
  const autoFilter = filter && rows.length > 1
    ? '<autoFilter ref="A1:' + String.fromCharCode(64 + widths.length) + rows.length + '"/>' : '';
  return xmlHeader + '<worksheet xmlns="' + spreadsheetNs + '"><sheetViews><sheetView workbookViewId="0">' +
    '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' +
    '</sheetView></sheetViews><cols>' + columns + '</cols><sheetData>' + data + '</sheetData>' + autoFilter + '</worksheet>';
}

function crc32(bytes) {
  let checksum = 0xffffffff;
  for (const byte of bytes) {
    checksum ^= byte;
    for (let bit = 0; bit < 8; bit++) checksum = (checksum >>> 1) ^ (0xedb88320 & -(checksum & 1));
  }
  return (checksum ^ 0xffffffff) >>> 0;
}

// XLSX is a ZIP package. These small XML parts can be stored without compression.
function zipParts(files) {
  const localParts = [];
  const directoryParts = [];
  let offset = 0;
  let directorySize = 0;
  for (const [path, content] of files) {
    const name = encoder.encode(path);
    const data = encoder.encode(content);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true); // Version needed.
    local.setUint16(12, 0x21, true); // DOS date, 1 Jan 1980.
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true);
    localParts.push(local.buffer, name, data);

    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    // The local fields from version needed through file name length have the same layout.
    new Uint8Array(central.buffer).set(new Uint8Array(local.buffer, 4, 24), 6);
    central.setUint32(42, offset, true);
    directoryParts.push(central.buffer, name);
    directorySize += central.byteLength + name.length;
    offset += local.byteLength + name.length + data.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...localParts, ...directoryParts, end.buffer], { type: spreadsheetType + '.sheet' });
}

export function guestWorkbook(rsvps, attending, adultsTotal, childrenTotal) {
  const declined = rsvps.filter(row => row.attendance === 'no');
  const headers = ['Ospite', 'Risposta', 'Accompagnatori adulti', 'Nomi accompagnatori', 'Bambini', 'Totale persone attese'];
  const widths = [30, 22, 24, 34, 12, 24];
  const sheets = [
    { name: 'Riepilogo', widths: [36, 16], rows: [
      ['Partecipazione', 'Totale'],
      ['Ospiti confermati', attending.length],
      ['Accompagnatori adulti', adultsTotal - attending.length],
      ['Adulti attesi', adultsTotal],
      ['Bambini attesi', childrenTotal],
      ['Totale persone attese', adultsTotal + childrenTotal],
      ['Ospiti che hanno risposto di no', declined.length]
    ] },
    { name: 'Confermati', widths, filter: true, rows: [
      headers,
      ...attending.map(row => [
        row.guest_name, 'Confermato', row.companions,
        row.companions ? row.companion_names || 'Nome non indicato' : '', row.children, 1 + row.companions + row.children
      ])
    ] },
    { name: 'Hanno risposto di no', widths, filter: true, rows: [
      headers, ...declined.map(row => [row.guest_name, 'Ha risposto di no', 0, '', 0, 0])
    ] }
  ];
  const relationship = (id, type, target) =>
    '<Relationship Id="rId' + id + '" Type="' + officeRelNs + '/' + type + '" Target="' + target + '"/>';
  const relationships = entries => xmlHeader + '<Relationships xmlns="' + packageRelNs + '">' + entries.join('') + '</Relationships>';
  const override = (path, type) => '<Override PartName="/' + path + '" ContentType="' + spreadsheetType + '.' + type + '+xml"/>';
  const sheetPath = index => 'worksheets/sheet' + (index + 1) + '.xml';
  const files = [
    ['[Content_Types].xml', xmlHeader + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      override('xl/workbook.xml', 'sheet.main') +
      sheets.map((_, index) => override('xl/' + sheetPath(index), 'worksheet')).join('') + '</Types>'],
    ['_rels/.rels', relationships([relationship(1, 'officeDocument', 'xl/workbook.xml')])],
    ['xl/workbook.xml', xmlHeader + '<workbook xmlns="' + spreadsheetNs + '" xmlns:r="' + officeRelNs + '">' +
      '<bookViews><workbookView/></bookViews><sheets>' + sheets.map(({ name }, index) =>
        '<sheet name="' + xmlText(name) + '" sheetId="' + (index + 1) + '" r:id="rId' + (index + 1) + '"/>').join('') +
      '</sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels', relationships(sheets.map((_, index) => relationship(index + 1, 'worksheet', sheetPath(index))))],
    ...sheets.map((sheet, index) => ['xl/' + sheetPath(index), worksheet(sheet.rows, sheet.widths, sheet.filter)])
  ];
  return zipParts(files);
}
