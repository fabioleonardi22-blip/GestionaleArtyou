// Generatore PDF minimale (Helvetica, A4) con a capo automatico e lettere accentate.
// Ogni pagina è un elenco di righe { text, bold, size, indent, gap }.
const W = {
  32: 278,
  33: 278,
  34: 355,
  35: 556,
  36: 556,
  37: 889,
  38: 667,
  39: 191,
  40: 333,
  41: 333,
  42: 389,
  43: 584,
  44: 278,
  45: 333,
  46: 278,
  47: 278,
  58: 278,
  59: 278,
  60: 584,
  61: 584,
  62: 584,
  63: 556,
  64: 1015,
  65: 667,
  66: 667,
  67: 722,
  68: 722,
  69: 667,
  70: 611,
  71: 778,
  72: 722,
  73: 278,
  74: 500,
  75: 667,
  76: 556,
  77: 833,
  78: 722,
  79: 778,
  80: 667,
  81: 778,
  82: 722,
  83: 667,
  84: 611,
  85: 722,
  86: 667,
  87: 944,
  88: 667,
  89: 667,
  90: 611,
  91: 278,
  92: 278,
  93: 278,
  94: 469,
  95: 556,
  96: 333,
  97: 556,
  98: 556,
  99: 500,
  100: 556,
  101: 556,
  102: 278,
  103: 556,
  104: 556,
  105: 222,
  106: 222,
  107: 500,
  108: 222,
  109: 833,
  110: 556,
  111: 556,
  112: 556,
  113: 556,
  114: 333,
  115: 500,
  116: 278,
  117: 556,
  118: 500,
  119: 722,
  120: 500,
  121: 500,
  122: 500,
  123: 334,
  124: 260,
  125: 334,
  126: 584,
};
for (let c = 48; c <= 57; c++) W[c] = 556;

// WinAnsi: lettere accentate italiane e simboli usati nei documenti; il resto diventa "?".
function winAnsi(text) {
  const bytes = [];
  for (const ch of String(text ?? "").normalize("NFC")) {
    const code = ch.codePointAt(0);
    if (code >= 32 && code <= 126) bytes.push(code);
    else if (code >= 0xa0 && code <= 0xff) bytes.push(code);
    else if (code === 0x20ac) bytes.push(0x80);
    else if (code === 0x2019 || code === 0x2018) bytes.push(39);
    else if (code === 0x201c || code === 0x201d) bytes.push(34);
    else if (code === 0x2013 || code === 0x2014) bytes.push(45);
    else if (code === 0x2192) bytes.push(45, 62);
    else bytes.push(63);
  }
  return Buffer.from(bytes);
}
const widthOf = (text, size, bold) => {
  let units = 0;
  for (const ch of text) units += W[ch.codePointAt(0)] || 556;
  return (units / 1000) * size * (bold ? 1.08 : 1);
};
function wrap(text, size, bold, maxWidth) {
  const lines = [];
  let line = "";
  for (const word of String(text).split(/\s+/).filter(Boolean)) {
    const candidate = line ? line + " " + word : word;
    if (line && widthOf(candidate, size, bold) > maxWidth) {
      lines.push(line);
      line = word;
    } else line = candidate;
  }
  if (line || !lines.length) lines.push(line);
  return lines;
}
const escape = (buffer) => Buffer.from(buffer.toString("latin1").replace(/[\\()]/g, "\\$&"), "latin1");

export function makePdf(pages) {
  const margin = 56,
    pageWidth = 595,
    pageHeight = 842,
    textWidth = pageWidth - margin * 2;
  const objects = [];
  const add = (body) => objects.push(Buffer.isBuffer(body) ? body : Buffer.from(body, "latin1"));
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add(""); // Pages: riempito dopo
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const kids = [];
  for (const rows of pages) {
    const parts = [];
    let y = pageHeight - margin - 10;
    for (const row of rows) {
      const size = row.size || 11,
        lead = size * 1.45,
        indent = row.indent || 0;
      if (row.cols) {
        row.cols.forEach((text, i) => {
          parts.push(
            Buffer.from(
              `BT /${row.bold ? "F2" : "F1"} ${size} Tf ${margin + indent + i * textWidth * (row.colAt || 0.55)} ${y.toFixed(1)} Td (`,
              "latin1",
            ),
            escape(winAnsi(text)),
            Buffer.from(") Tj ET\n", "latin1"),
          );
        });
        y -= lead + (row.gap || 0);
        continue;
      }
      for (const line of wrap(row.text, size, row.bold, textWidth - indent)) {
        parts.push(
          Buffer.from(
            `BT /${row.bold ? "F2" : "F1"} ${size} Tf ${margin + indent} ${y.toFixed(1)} Td (`,
            "latin1",
          ),
          escape(winAnsi(line)),
          Buffer.from(") Tj ET\n", "latin1"),
        );
        y -= lead;
      }
      y -= row.gap || 0;
    }
    const stream = Buffer.concat(parts);
    const contentIndex = objects.length + 2; // 1-based dopo la pagina
    kids.push(objects.length + 1);
    add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentIndex} 0 R >>`,
    );
    add(
      Buffer.concat([
        Buffer.from(`<< /Length ${stream.length} >>\nstream\n`, "latin1"),
        stream,
        Buffer.from("\nendstream", "latin1"),
      ]),
    );
  }
  objects[1] = Buffer.from(
    `<< /Type /Pages /Kids [${kids.map((k) => k + " 0 R").join(" ")}] /Count ${kids.length} >>`,
    "latin1",
  );
  const chunks = [Buffer.from("%PDF-1.4\n", "latin1")];
  const offsets = [];
  let length = chunks[0].length;
  objects.forEach((body, i) => {
    offsets.push(length);
    const piece = Buffer.concat([
      Buffer.from(`${i + 1} 0 obj\n`, "latin1"),
      body,
      Buffer.from("\nendobj\n", "latin1"),
    ]);
    chunks.push(piece);
    length += piece.length;
  });
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) xref += String(offset).padStart(10, "0") + " 00000 n \n";
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF`;
  chunks.push(Buffer.from(xref, "latin1"));
  return Buffer.concat(chunks);
}
