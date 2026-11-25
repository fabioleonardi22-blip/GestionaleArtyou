import { randomUUID } from "node:crypto";

function pdfText(value) {
  return String(value ?? "")
    .replace(/°/g, "o")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7e]/g, "?")
    .replace(/[\\()]/g, "\\$&")
    .slice(0, 180);
}

function makePdf(lines) {
  const commands = ["BT", "/F1 11 Tf", "50 790 Td", "15 TL"];
  for (const line of lines) commands.push("(" + pdfText(line) + ") Tj", "T*");
  commands.push("ET");
  const stream = commands.join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length " + Buffer.byteLength(stream, "ascii") + " >>\nstream\n" + stream + "\nendstream",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf, "ascii"));
    pdf += (i + 1) + " 0 obj\n" + objects[i] + "\nendobj\n";
  }
  const xref = Buffer.byteLength(pdf, "ascii");
  pdf += "xref\n0 " + (objects.length + 1) + "\n0000000000 65535 f \n";
  for (const offset of offsets.slice(1)) pdf += String(offset).padStart(10, "0") + " 00000 n \n";
  pdf += "trailer\n<< /Size " + (objects.length + 1) + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF";
  return Buffer.from(pdf, "ascii");
}

export function createPaymentReceipt(state, payment, user, course) {
  state.receipts ??= [];
  const existing = state.receipts.find((r) => r.paymentId === payment.id);
  if (existing) return existing;
  const highestExistingNumber = state.receipts.reduce((highest, item) => Math.max(highest, Number(String(item.number || "").match(/-(\d+)$/)?.[1] || 0)), 0);
  state.receiptSequence = Math.max(Number.isSafeInteger(state.receiptSequence) ? state.receiptSequence : 0, highestExistingNumber) + 1;
  const year = String(payment.data || new Date().toISOString().slice(0, 10)).slice(0, 4);
  const receipt = {
    id: randomUUID(),
    number: "ART-" + year + "-" + String(state.receiptSequence).padStart(5, "0"),
    paymentId: payment.id,
    userId: user.id,
    email: user.email,
    studentName: [user.nome, user.cognome].filter(Boolean).join(" ") || user.nome || "Socio",
    courseName: course.nome,
    amountCents: Math.round(Number(payment.importo) * 100),
    paymentDate: payment.data,
    method: payment.metodo,
    createdAt: new Date().toISOString(),
    emailStatus: user.email ? "pending" : "failed",
    emailError: user.email ? undefined : "Indirizzo email socio non disponibile",
    emailAttempts: 0,
  };
  state.receipts.push(receipt);
  payment.receiptId = receipt.id;
  return receipt;
}

export function paymentReceiptPdf(receipt, env = process.env) {
  const lines = [
    env.ARTYOU_LEGAL_NAME || "Associazione ARTYOU",
    env.ARTYOU_ADDRESS || "Sede legale: dati da configurare",
    "Codice fiscale: " + (env.ARTYOU_FISCAL_CODE || "dati da configurare"),
    "",
    "QUIETANZA DI PAGAMENTO - DOCUMENTO NON FISCALE",
    "Ricevuta n. " + receipt.number,
    "Data pagamento: " + receipt.paymentDate,
    "Socio: " + receipt.studentName,
    "Corso: " + receipt.courseName,
    "Importo ricevuto: EUR " + (receipt.amountCents / 100).toFixed(2),
    "Metodo: " + receipt.method,
    "",
    "Pagamento registrato nel gestionale Artyou.",
    "Documento generato automaticamente; conservare per i propri archivi.",
  ];
  return makePdf(lines);
}

export function receiptEmail(receipt) {
  return {
    to: receipt.email,
    subject: "Artyou · Conferma pagamento e ricevuta " + receipt.number,
    text:
      "Ciao " + receipt.studentName + ",\n\n" +
      "abbiamo registrato il tuo pagamento di EUR " + (receipt.amountCents / 100).toFixed(2) +
      " per " + receipt.courseName + ".\n" +
      "In allegato trovi la quietanza " + receipt.number + ".\n\n" +
      "Grazie,\nAssociazione ARTYOU",
    id: "artyou-payment-receipt-" + receipt.id,
    attachments: [{
      filename: receipt.number + ".pdf",
      content: paymentReceiptPdf(receipt).toString("base64"),
    }],
  };
}
