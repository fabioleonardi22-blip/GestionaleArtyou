// Round-trip backup/restore su un database MySQL VUOTO e usa e getta, con dati sintetici.
// Si esegue solo con TEST_DATABASE_URL (vedi relational.db.test.js); cancella e ricrea le tabelle ag_*.
// Segue lo stesso percorso di POST /api/restore: mutate -> prepareRestore -> checkpoint -> sostituzione dello stato.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";

const url = process.env.TEST_DATABASE_URL;
const skip = url ? false : "TEST_DATABASE_URL non impostata";
let store, ops, demoSeed;
const session = { user: { email: "a@example.test", emailVerified: true } };

before(async () => {
  if (skip) return;
  process.env.DATABASE_URL = url;
  process.env.BACKUP_ENCRYPTION_KEY = "42".repeat(32);
  delete process.env.AUTOMATIC_BACKUPS_ENABLED;
  store = await import("../lib/store.js");
  ops = await import("../lib/operations.js");
  ({ demoSeed } = await import("../public/demo-engine.js"));
  const db = store.db();
  const [tables] = await db.query("SHOW TABLES");
  for (const row of tables) await db.query("DROP TABLE `" + Object.values(row)[0] + "`");
  await db.query(
    "CREATE TABLE ag_state (id INT PRIMARY KEY, revision BIGINT NOT NULL, payload JSON NOT NULL)",
  );
  await db.query(
    "CREATE TABLE ag_backups (id VARCHAR(36) PRIMARY KEY, revision BIGINT NOT NULL, payload JSON NOT NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  );
  await db.query("INSERT INTO ag_state(id,revision,payload) VALUES(1,0,?)", [
    JSON.stringify(store.emptyState()),
  ]);
  store.resetStateCache();
});
after(async () => {
  if (!skip) await store.db().end();
});

test(
  "MySQL round-trip: backup, change, restore keeps all top-level keys and a valid checkpoint",
  { skip },
  async () => {
    const seed = demoSeed();
    seed.dataFixes = [{ id: "fix-sintetico-1", data: "2026-01-01T00:00:00.000Z", changed: [] }];
    seed.activationCodes = [
      {
        id: "code-1",
        accountId: "acc",
        userId: seed.users[0].id,
        email: "a@example.test",
        hash: "0".repeat(64),
        expiresAt: 4102444800000,
        attempts: 1,
        issuedBy: seed.users[0].id,
        issuedAt: "2026-01-01",
      },
    ];
    seed.registrationRequests = [
      { id: "req-1", accountId: "acc", userId: seed.users[0].id, email: "a@example.test" },
    ];
    seed.rendicontoSettings = { rappresentante: "Rossi Sintetico", saldi: {}, categorie: {} };
    const first = await store.mutate(0, (state) => {
      for (const k of Object.keys(state)) delete state[k];
      Object.assign(state, structuredClone(seed));
    });
    const { state: saved, revision } = await store.readState();
    const backup = ops.encryptBackup(saved, revision);
    // modifica successiva al backup
    await store.mutate(revision, (state) => {
      state.lessons[1].stato = "Annullata";
      state.activationCodes[0].attempts = 3;
      state.dataFixes.push({ id: "fix-sintetico-2", data: "2026-02-01T00:00:00.000Z", changed: [] });
    });
    const before = await store.readState();
    const plan = ops.prepareRestore(before.state, backup, session);
    await store.mutate(before.revision, async (state, { connection, revision: rev }) => {
      await connection.execute("INSERT INTO ag_backups(id,revision,payload) VALUES(?,?,?)", [
        "chk-1",
        rev,
        JSON.stringify(ops.encryptBackup(state, rev)),
      ]);
      for (const k of Object.keys(state)) delete state[k];
      Object.assign(state, plan.state);
    });
    const after = await store.readState();
    assert.equal(after.state.lessons[1].stato, undefined, "lezioni ripristinate");
    assert.deepEqual(after.state.dataFixes.map((f) => f.id).sort(), ["fix-sintetico-1", "fix-sintetico-2"]);
    assert.equal(after.state.activationCodes[0].attempts, 3);
    assert.deepEqual(after.state.registrationRequests, seed.registrationRequests);
    assert.deepEqual(after.state.rendicontoSettings, seed.rendicontoSettings);
    assert(first.revision >= 1);
    // il checkpoint pre-ripristino è un archivio cifrato valido con lo stato precedente
    const [[row]] = await store.db().query("SELECT payload FROM ag_backups WHERE id='chk-1'");
    const checkpoint = ops.decryptBackup(
      typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload,
    );
    assert.equal(checkpoint.state.lessons[1].stato, "Annullata");
  },
);
