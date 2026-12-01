import { test } from "node:test";
import assert from "node:assert/strict";
import {
  recordKeys,
  collectionRows,
  rootRows,
  diffRows,
  digestOf,
  relationalMirrorEnabled,
  relationalReadEnabled,
  RELATIONAL_DDL,
  COLLECTIONS,
  tableFor,
} from "../lib/relational.js";
import { COLLECTION_NAMES } from "../lib/store.js";

test("Collections in the relational copy match the archive collections", () => {
  assert.deepEqual(COLLECTIONS, COLLECTION_NAMES);
  assert.equal(tableFor("membershipPayments"), "ag_rec_membership_payments");
  assert.equal(RELATIONAL_DDL.length, COLLECTIONS.length + 2);
  assert(RELATIONAL_DDL.every((sql) => sql.startsWith("CREATE TABLE IF NOT EXISTS ag_rec_")));
});

test("Records are keyed by unique id, otherwise by position", () => {
  assert.deepEqual(recordKeys([{ id: "a" }, { id: "b" }]), ["id:a", "id:b"]);
  assert.deepEqual(recordKeys([{ id: "a" }, { id: "a" }]), ["@0", "@1"]);
  assert.deepEqual(recordKeys([{ id: "a" }, {}]), ["@0", "@1"]);
  assert.match(recordKeys([{ id: "x".repeat(300) }])[0], /^idh:[a-f\d]{64}$/);
});

test("Typed columns normalize values without ever throwing", () => {
  const [ok, bad] = collectionRows("payments", [
    { id: "p1", iscrizione: "e1", importo: "90.5", data: "2026-10-01T00:00:00Z", metodo: "Contanti" },
    { id: "p2", importo: "abc", data: "ieri" },
  ]);
  assert.deepEqual(ok.columns, ["e1", 9050, "2026-10-01", "Contanti", null]);
  assert.deepEqual(bad.columns, [null, null, null, null, null]);
  const [user] = collectionRows("users", [{ id: "u1", email: " Anna@Example.TEST ", ruolo: "Membro" }]);
  assert.deepEqual(user.columns, [null, "anna@example.test", "Membro", null]);
  assert.equal(JSON.parse(user.data).email, " Anna@Example.TEST ", "il JSON originale resta intatto");
  assert.deepEqual(
    collectionRows("audit", [null]).map((r) => r.data),
    ["null"],
  );
});

test("Diff writes only changed or moved rows and deletes missing ones", () => {
  const before = collectionRows("courses", [{ id: "a" }, { id: "b" }, { id: "c" }]);
  const after = collectionRows("courses", [{ id: "a" }, { id: "c", nome: "nuovo" }, { id: "d" }]);
  const { upserts, deletes } = diffRows(after, before);
  assert.deepEqual(
    upserts.map((r) => r.rkey),
    ["id:c", "id:d"],
  );
  assert.deepEqual(deletes, ["id:b"]);
  assert.deepEqual(diffRows(before, before), { upserts: [], deletes: [] });
});

test("Root values keep everything that is not a known collection", () => {
  const roots = rootRows({ users: [], rendicontoSettings: { rappresentante: "Presidente" }, futura: [1] });
  assert.deepEqual(
    roots.map((r) => r.k),
    ["rendicontoSettings", "futura"],
  );
  assert.notEqual(digestOf(roots), digestOf(roots.slice(0, 1)));
});

test("The copy is off unless explicitly enabled, and reading needs writing", () => {
  assert.equal(relationalMirrorEnabled({}), false);
  assert.equal(relationalMirrorEnabled({ AG_RELATIONAL_MIRROR: "true" }), true);
  assert.equal(relationalReadEnabled({ AG_RELATIONAL_READ: "true" }), false);
  assert.equal(relationalReadEnabled({ AG_RELATIONAL_MIRROR: "true", AG_RELATIONAL_READ: "true" }), true);
});
