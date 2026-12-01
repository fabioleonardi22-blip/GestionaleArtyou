import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mirrorImport } from "../lib/mirror-import.js";

const fixture = JSON.parse(
  readFileSync(new URL("./fixtures/infinitymundi-finanze-188-anon.json", import.meta.url), "utf8"),
);
const emptyState = () => ({
  users: [],
  courses: [],
  enrollments: [],
  payments: [],
  ledger: [],
  mirrorDecisions: [],
  syncRuns: [],
});
const signature = (row) =>
  JSON.stringify(Object.keys(row || {}).sort().map((key) => [key, String(row[key] ?? "").trim()]));
const occurrenceKeys = (rows) => {
  const seen = new Map();
  return rows.map((row) => {
    const sig = signature(row);
    const occurrence = (seen.get(sig) || 0) + 1;
    seen.set(sig, occurrence);
    return sig + "|" + occurrence;
  });
};

test("full anonymized InfinityMundi export imports all 188 movements and is idempotent", () => {
  assert.equal(fixture.financeRows.length, 188);
  assert.equal(fixture.coursesRows.length, 22);

  const first = mirrorImport(emptyState(), fixture.coursesRows, fixture.financeRows, {
    sourceFilename: fixture.sourceFilename,
  });
  const eligibleRows = fixture.financeRows.filter(
    (row) => String(row["Email Utente"] || "").trim().toLowerCase() !== "giggioz@gmail.com",
  );
  const zeroRows = eligibleRows.filter(
    (row) => Number(String(row.Importo || "").replace(/[^0-9,.-]/g, "").replace(",", ".")) === 0,
  );

  assert.equal(zeroRows.length, 12, "the 12 zero-value movements remain explicit anomalies");
  assert.equal(first.state.courses.length, 22);
  assert.equal(first.state.ledger.length, eligibleRows.length);
  assert.equal(first.stats.ledgerImported, eligibleRows.length);
  assert.equal(first.state.ledger.filter((row) => Number(row.importo) === 0).length, 12);
  assert.ok(first.state.ledger.every((row) => row.origin === "InfinityMundi" && row.readOnly === true));

  const keys = occurrenceKeys(fixture.financeRows);
  const zeroKeys = new Set(
    fixture.financeRows
      .map((row, index) => ({ row, key: keys[index] }))
      .filter(({ row }) => Number(String(row.Importo || "").replace(/[^0-9,.-]/g, "").replace(",", ".")) === 0)
      .map(({ key }) => key),
  );
  const paymentKeys = new Set(
    first.state.payments.map((payment) => payment.sourceRowSignature + "|" + payment.sourceRowOccurrence),
  );
  for (const key of zeroKeys) assert.equal(paymentKeys.has(key), false, "zero movements never create payments");

  assert.equal(new Set(first.state.ledger.map((row) => row.id)).size, first.state.ledger.length);
  assert.equal(new Set(first.state.payments.map((row) => row.id)).size, first.state.payments.length);

  const second = mirrorImport(first.state, fixture.coursesRows, fixture.financeRows, {
    sourceFilename: fixture.sourceFilename,
  });
  assert.equal(second.stats.ledgerImported, 0);
  assert.equal(second.stats.paymentsImported, 0);
  assert.equal(second.state.ledger.length, first.state.ledger.length);
  assert.equal(second.state.payments.length, first.state.payments.length);
  assert.deepEqual(
    second.state.ledger.map((row) => row.id).sort(),
    first.state.ledger.map((row) => row.id).sort(),
  );
  assert.deepEqual(
    second.state.payments.map((row) => row.id).sort(),
    first.state.payments.map((row) => row.id).sort(),
  );
});
