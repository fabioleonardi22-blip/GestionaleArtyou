// Test d'integrazione su un database vero. Si esegue solo con TEST_DATABASE_URL impostata
// verso un database VUOTO e usa e getta, per esempio:
//   TEST_DATABASE_URL=mysql://utente:password@localhost:3306/ag_test npm run test:db
// Non puntare mai a un database con dati reali: il test cancella e ricrea le tabelle ag_*.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";

const url = process.env.TEST_DATABASE_URL;
const skip = url ? false : "TEST_DATABASE_URL non impostata";
let store, relational;

function bigState(scale = 1) {
  const n = (k) => Math.round(k * scale);
  const state = {};
  const users = Array.from({ length: n(1500) }, (_, i) => ({
    id: "u" + i,
    nome: "Socio " + i,
    email: `socio${i}@example.test`,
    ruolo: i < 15 ? "Docente" : "Membro",
  }));
  const courses = Array.from({ length: 30 }, (_, i) => ({
    id: "c" + i,
    nome: "Corso " + i,
    docente: "u" + (i % 15),
    posti: 20,
    inizio: "2026-10-01",
    fine: "2027-06-30",
    stato: "Pubblicato",
    mensile: 75,
  }));
  const enrollments = users.slice(15).map((u, i) => ({
    id: "e" + i,
    utente: u.id,
    corso: "c" + (i % 30),
    piano: "Mensile",
    inizio: "2026-10-01",
    sospesa: false,
  }));
  const lessons = Array.from({ length: 30 * 36 }, (_, i) => ({
    id: "l" + i,
    corso: "c" + (i % 30),
    data: "2026-10-" + String((i % 28) + 1).padStart(2, "0"),
  }));
  const attendance = Array.from({ length: n(30000) }, (_, i) => ({
    id: "a" + i,
    lezione: "l" + (i % lessons.length),
    iscrizione: "e" + (i % enrollments.length),
    presente: i % 3 !== 0,
  }));
  const payments = Array.from({ length: n(9000) }, (_, i) => ({
    id: "p" + i,
    iscrizione: "e" + (i % enrollments.length),
    importo: 75,
    data: "2026-10-01",
    metodo: "Contanti",
  }));
  const audit = Array.from({ length: n(8000) }, (_, i) => ({
    data: "2026-10-01T10:00:00Z",
    azione: "modifica",
    tipo: "payments",
    id: "p" + (i % 50),
  }));
  Object.assign(state, store.emptyState(), {
    users,
    courses,
    enrollments,
    lessons,
    attendance,
    payments,
    audit,
    rendicontoSettings: { rappresentante: false, data: "2026-10-06" },
  });
  return state;
}

async function freshDatabase() {
  const db = store.db();
  const [tables] = await db.query("SHOW TABLES");
  for (const row of tables) await db.query("DROP TABLE `" + Object.values(row)[0] + "`");
  await db.query(
    "CREATE TABLE ag_state (id INT PRIMARY KEY, revision BIGINT NOT NULL, payload JSON NOT NULL)",
  );
  await db.query(
    "CREATE TABLE ag_backups (id VARCHAR(36) PRIMARY KEY, revision BIGINT NOT NULL, payload JSON NOT NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)",
  );
  for (const sql of relational.RELATIONAL_DDL) await db.query(sql);
  await db.query("INSERT INTO ag_state(id,revision,payload) VALUES(1,0,?)", [
    JSON.stringify(store.emptyState()),
  ]);
  store.resetStateCache();
  store.resetRelationalCache();
}
const jsonState = async () => {
  const [[row]] = await store.db().query("SELECT revision,payload FROM ag_state WHERE id=1");
  return {
    revision: Number(row.revision),
    state: typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload,
  };
};
async function assertAligned(label) {
  const { revision, state } = await jsonState();
  const connection = await store.db().getConnection();
  try {
    const report = await relational.compareRelational(connection, state, revision, { deep: true });
    if (!report.allineata) {
      const diagnostics = [];
      for (const item of report.collezioni.filter((c) => !c.allineata)) {
        const collection = item.collezione;
        if (collection === "(valori generali)") {
          const expected = relational.rootRows(state).sort((a,b) => a.k.localeCompare(b.k));
          const [actual] = await connection.query("SELECT k,hash FROM ag_rec_root ORDER BY k");
          const index = expected.findIndex((row,i) => row.k !== actual[i]?.k || row.hash !== actual[i]?.hash);
          diagnostics.push({ collection, firstDifference: index, expected: expected.slice(Math.max(0,index-1),index+2), actual: actual.slice(Math.max(0,index-1),index+2) });
        } else {
          const expected = relational.collectionRows(collection, state[collection]);
          const [actual] = await connection.query("SELECT rkey,pos,hash FROM " + relational.tableFor(collection) + " ORDER BY pos");
          const index = expected.findIndex((row,i) => row.rkey !== actual[i]?.rkey || row.pos !== Number(actual[i]?.pos) || row.hash !== actual[i]?.hash);
          diagnostics.push({ collection, firstDifference: index, expected: expected.slice(Math.max(0,index-1),index+2).map(({rkey,pos,hash})=>({rkey,pos,hash})), actual: actual.slice(Math.max(0,index-1),index+2) });
        }
      }
      console.error("DIAGNOSTICA ALLINEAMENTO", JSON.stringify(diagnostics));
    }
    assert.equal(
      report.allineata,
      true,
      label + ": " + JSON.stringify(report.collezioni.filter((c) => !c.allineata)),
    );
    const rebuilt = await relational.readRelational(connection, revision);
    assert.deepEqual(rebuilt, state, label + ": stato ricostruito diverso dal JSON");
  } finally {
    connection.release();
  }
}

before(async () => {
  if (skip) return;
  process.env.DATABASE_URL = url;
  delete process.env.AUTOMATIC_BACKUPS_ENABLED;
  delete process.env.BACKUP_ENCRYPTION_KEY;
  store = await import("../lib/store.js");
  relational = await import("../lib/relational.js");
  await freshDatabase();
});
after(async () => {
  if (!skip) await store.db().end();
});

test("Without the flag nothing is written to the relational tables", { skip }, async () => {
  delete process.env.AG_RELATIONAL_MIRROR;
  await store.mutate(undefined, (s) => {
    s.users.push({ id: "solo-json", ruolo: "Membro" });
  });
  const [[{ n }]] = await store.db().query("SELECT COUNT(*) n FROM ag_rec_users");
  assert.equal(Number(n), 0);
  const [[meta]] = await store.db().query("SELECT COUNT(*) n FROM ag_rec_meta");
  assert.equal(Number(meta.n), 0);
});

test(
  "First save with the flag backfills the whole archive, then saves are incremental",
  { skip },
  async () => {
    process.env.AG_RELATIONAL_MIRROR = "true";
    const state = bigState();
    let t = Date.now();
    await store.mutate(undefined, (s) => {
      Object.assign(s, state);
    });
    const backfillMs = Date.now() - t;
    await assertAligned("dopo il riempimento iniziale");

    t = Date.now();
    await store.mutate(undefined, (s) => {
      s.payments.push({
        id: "p-new",
        iscrizione: "e1",
        importo: 40.5,
        data: "2026-10-11",
        metodo: "Bonifico",
      });
      s.users[20].telefono = "06 1234";
      s.attendance.pop();
      s.audit.push({ azione: "creazione", tipo: "payments", id: "p-new" });
    });
    const incrementalMs = Date.now() - t;
    await assertAligned("dopo una modifica piccola");
    const [[changed]] = await store
      .db()
      .query("SELECT COUNT(*) n FROM ag_rec_payments WHERE revision=(SELECT MAX(revision) FROM ag_rec_meta)");
    assert.equal(Number(changed.n), 1, "solo il pagamento nuovo è stato riscritto");
    const [[typed]] = await store
      .db()
      .query("SELECT importo_cent,data FROM ag_rec_payments WHERE rkey='id:p-new'");
    assert.equal(Number(typed.importo_cent), 4050);
    console.log(`riempimento iniziale ${backfillMs} ms, salvataggio incrementale ${incrementalMs} ms`);
  },
);

test("Reorders, deletions, duplicate ids and root values stay identical", { skip }, async () => {
  await store.mutate(undefined, (s) => {
    s.courses.reverse();
    s.lessons.splice(10, 5);
    s.drafts.push({ id: "d1" }, { id: "d1" });
    s.rendicontoSettings.rappresentante = true;
    s.nuovaChiave = { prova: true };
  });
  await assertAligned("dopo riordino e cancellazioni");
  await store.mutate(undefined, (s) => {
    s.drafts = [{ id: "d1" }];
    delete s.nuovaChiave;
  });
  await assertAligned("dopo il ritorno a id unici");
});

test("A failing copy never blocks the save and repairs itself on the next one", { skip }, async () => {
  await store.db().query("RENAME TABLE ag_rec_lessons TO ag_rec_lessons_off");
  const { revision } = await store.mutate(undefined, (s) => {
    s.payments.push({ id: "p-during-failure", iscrizione: "e2", importo: 75, data: "2026-10-11" });
    s.lessons.push({ id: "l-during-failure", corso: "c1", data: "2026-10-12" });
  });
  const saved = await jsonState();
  assert.equal(saved.revision, revision);
  assert(
    saved.state.payments.some((p) => p.id === "p-during-failure"),
    "il JSON è stato salvato",
  );
  const connection = await store.db().getConnection();
  try {
    assert.equal(
      await relational.readRelational(connection, revision),
      null,
      "copia indietro: niente lettura",
    );
  } finally {
    connection.release();
  }
  // Anche la lettura dalle tabelle, se attiva, ripiega sul JSON invece di fallire.
  process.env.AG_RELATIONAL_READ = "true";
  store.resetStateCache();
  const fallback = await store.readState();
  assert(fallback.state.lessons.some((l) => l.id === "l-during-failure"));
  delete process.env.AG_RELATIONAL_READ;
  await store.db().query("RENAME TABLE ag_rec_lessons_off TO ag_rec_lessons");
  await store.mutate(undefined, () => {});
  await assertAligned("dopo il ripristino della tabella");
});

test("Relational reads return the same state and fall back to JSON when behind", { skip }, async () => {
  process.env.AG_RELATIONAL_READ = "true";
  store.resetStateCache();
  const viaTables = await store.readState();
  const viaJson = await jsonState();
  assert.equal(viaTables.revision, viaJson.revision);
  assert.deepEqual(viaTables.state, viaJson.state);
  await store.db().query("UPDATE ag_rec_meta SET revision=revision-1 WHERE collection='payments'");
  store.resetStateCache();
  const fallback = await store.readState();
  assert.deepEqual(fallback.state, viaJson.state);
  delete process.env.AG_RELATIONAL_READ;
});

test("The cache returns independent copies and follows external writes", { skip }, async () => {
  store.resetStateCache();
  const first = await store.readState();
  first.state.users.length = 0;
  const second = await store.readState();
  assert(second.state.users.length > 0, "modificare una copia non tocca la cache");
  await store
    .db()
    .query("UPDATE ag_state SET revision=revision+1, payload=JSON_SET(payload,'$.esterno',true) WHERE id=1");
  const third = await store.readState();
  assert.equal(third.revision, second.revision + 1);
  assert.equal(third.state.esterno, true, "una scrittura esterna invalida la cache");
});

test("Concurrent saves are serialized and none is lost", { skip }, async () => {
  const before = (await jsonState()).state.payments.length;
  await Promise.all(
    Array.from({ length: 5 }, (_, i) =>
      store.mutate(undefined, (s) => {
        s.payments.push({ id: "parallel-" + i, iscrizione: "e3", importo: 10, data: "2026-10-11" });
      }),
    ),
  );
  assert.equal((await jsonState()).state.payments.length, before + 5);
  await assertAligned("dopo salvataggi contemporanei");
});

test("A manual change to the tables is detected and repaired by the next save", { skip }, async () => {
  await store
    .db()
    .query("UPDATE ag_rec_users SET record=? WHERE rkey='id:u5'", [JSON.stringify({ id: "manomesso" })]);
  await store.db().query("DELETE FROM ag_rec_payments WHERE rkey='id:p7'");
  const { revision, state } = await jsonState();
  const connection = await store.db().getConnection();
  try {
    const report = await relational.compareRelational(connection, state, revision, { deep: true });
    assert.equal(report.allineata, false);
    const bad = report.collezioni.filter((c) => !c.allineata).map((c) => c.collezione);
    assert.deepEqual(bad, ["users", "payments"]);
  } finally {
    connection.release();
  }
  await store.mutate(undefined, () => {});
  const afterSave = await store.checkRelationalCopy({ deep: true });
  assert.deepEqual(
    afterSave.collezioni.filter((c) => !c.allineata).map((c) => c.collezione),
    ["users"],
    "il pagamento cancellato torna al salvataggio successivo; il testo alterato con impronta vecchia no",
  );
  // Il record alterato conserva l'impronta registrata: lo ripara il riallineamento completo.
  await store.rebuildRelationalCopy();
  await assertAligned("dopo il riallineamento");
});

test("Per-record conflicts: different records save, the same record conflicts", { skip }, async () => {
  process.env.AG_RELATIONAL_MIRROR = "true";
  await store.rebuildRelationalCopy();
  const seen = (await jsonState()).revision; // revisione "vista" da due persone
  // Persona A modifica l'utente u100.
  await store.mutate(
    seen,
    (s) => {
      s.users.find((u) => u.id === "u100").telefono = "06 100";
    },
    { perRecord: true },
  );
  // Persona B, ancora sulla revisione vecchia, modifica un altro utente: accettato.
  const b = await store.mutate(
    seen,
    (s) => {
      s.users.find((u) => u.id === "u200").telefono = "06 200";
    },
    { perRecord: true },
  );
  assert.equal(b.revision, seen + 2);
  // Persona C, sulla revisione vecchia, modifica lo stesso utente di A: conflitto, niente salvato.
  await assert.rejects(
    store.mutate(
      seen,
      (s) => {
        s.users.find((u) => u.id === "u100").telefono = "06 999";
      },
      { perRecord: true },
    ),
    (e) => e.status === 409 && e.conflicts?.[0]?.chiave === "id:u100",
  );
  const { state } = await jsonState();
  assert.equal(state.users.find((u) => u.id === "u100").telefono, "06 100");
  assert.equal(state.users.find((u) => u.id === "u200").telefono, "06 200");
  // Cancellare un record modificato da altri è un conflitto.
  await assert.rejects(
    store.mutate(
      seen,
      (s) => {
        s.users = s.users.filter((u) => u.id !== "u200");
      },
      { perRecord: true },
    ),
    (e) => e.status === 409,
  );
  await assertAligned("dopo i salvataggi concorrenti per record");
});

test(
  "Per-record conflicts: moving position is not a change, strict routes stay strict",
  { skip },
  async () => {
    const seen = (await jsonState()).revision;
    // Una cancellazione in testa sposta tutti i pagamenti successivi di una posizione.
    await store.mutate(
      seen,
      (s) => {
        s.payments.shift();
      },
      { perRecord: true },
    );
    const shifted = await store.mutate(
      seen,
      (s) => {
        s.payments[10].note = "modifica dopo lo spostamento";
      },
      { perRecord: true },
    );
    assert.equal(shifted.revision, seen + 2, "lo spostamento non crea un falso conflitto");
    // Nuovi record (iscrizioni, presenze) da revisione vecchia: accettati.
    await store.mutate(
      seen,
      (s) => {
        s.attendance.push({ id: "a-nuova", lezione: "l1", iscrizione: "e1", presente: true });
      },
      { perRecord: true },
    );
    // Senza perRecord (importazioni, ripristini) resta il controllo globale.
    await assert.rejects(
      store.mutate(seen, () => {}),
      (e) => e.status === 409,
    );
    // Con la funzione spenta resta il controllo globale.
    process.env.AG_CONFLICTS_PER_RECORD = "false";
    await assert.rejects(
      store.mutate(
        seen,
        (s) => {
          s.users[1].telefono = "x";
        },
        { perRecord: true },
      ),
      (e) => e.status === 409,
    );
    delete process.env.AG_CONFLICTS_PER_RECORD;
    // Copia non allineata: non si può decidere, quindi conflitto.
    const now = (await jsonState()).revision;
    await store.db().query("UPDATE ag_rec_meta SET revision=revision-1 WHERE collection='users'");
    await assert.rejects(
      store.mutate(
        now - 1,
        (s) => {
          s.users[2].telefono = "y";
        },
        { perRecord: true },
      ),
      (e) => e.status === 409,
    );
    await store.rebuildRelationalCopy();
    // Valori generali (rendicontoSettings) modificati da altri: conflitto.
    const seen2 = (await jsonState()).revision;
    await store.mutate(
      seen2,
      (s) => {
        s.rendicontoSettings.nota = "A";
      },
      { perRecord: true },
    );
    await assert.rejects(
      store.mutate(
        seen2,
        (s) => {
          s.rendicontoSettings.nota = "B";
        },
        { perRecord: true },
      ),
      (e) => e.status === 409 && e.conflicts?.[0]?.collezione === "(valori generali)",
    );
    await assertAligned("dopo i controlli di posizione e valori generali");
  },
);
