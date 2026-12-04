import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FULL_BACKUP_FORMAT,
  captureDatabaseSnapshot,
  encryptDatabaseSnapshot,
  decryptDatabaseSnapshot,
  restoreSnapshotToEmptyDatabase,
  assertQaRestoreTarget,
} from "../lib/full-database-backup.js";

const env = { BACKUP_ENCRYPTION_KEY: "ab".repeat(32) };
const sample = () => ({
  format: FULL_BACKUP_FORMAT,
  createdAt: "2026-12-02T10:00:00.000Z",
  database: { charset: "utf8mb4", collation: "utf8mb4_unicode_ci" },
  objectCount: 1,
  rowCount: 2,
  objects: [{
    name: "ag_state",
    type: "TABLE",
    createSql: "CREATE TABLE `ag_state` (id INT PRIMARY KEY, payload JSON, binary LONGBLOB, computed INT GENERATED ALWAYS AS (id * 2) STORED)",
    columns: ["id", "payload", "binary", "computed"],
    insertColumns: ["id", "payload", "binary"],
    rowCount: 2,
    rows: [
      { id: 1, payload: { label: "Artyou" }, binary: Buffer.from([0, 1, 255]), computed: 2 },
      { id: 2, payload: { label: "Second" }, binary: null, computed: 4 },
    ],
  }],
});

test("Full MySQL snapshot is compressed, encrypted and round-trips binary data", () => {
  const snapshot = sample();
  const envelope = encryptDatabaseSnapshot(snapshot, env);
  assert.equal(envelope.format, FULL_BACKUP_FORMAT);
  assert.equal(envelope.algorithm, "aes-256-gcm+gzip");
  assert(!JSON.stringify(envelope).includes("Artyou"));
  const restored = decryptDatabaseSnapshot(envelope, env);
  const bytes = restored.objects[0].rows[0].binary;
  assert.equal(bytes.type, "Buffer");
  assert.deepEqual(bytes.data, [0, 1, 255]);
  assert.equal(restored.rowCount, 2);
});

test("Full MySQL backup rejects altered payloads, wrong keys and unsupported envelope shapes", () => {
  const envelope = encryptDatabaseSnapshot(sample(), env);
  assert.throws(
    () => decryptDatabaseSnapshot({ ...envelope, data: Buffer.from("tampered").toString("base64") }, env),
    /non valido/,
  );
  assert.throws(
    () => decryptDatabaseSnapshot(envelope, { BACKUP_ENCRYPTION_KEY: "cd".repeat(32) }),
    /non valido/,
  );
  assert.throws(() => encryptDatabaseSnapshot({ ...sample(), objects: [] }, env), /incompleto/);
});

test("QA restore requires a dedicated beta database and explicit confirmation", () => {
  assert.throws(() => assertQaRestoreTarget({}), /QA dedicato/);
  const good = {
    ARTYOU_ENV: "beta",
    BETA_SHARED_DB: "false",
    BACKUP_RESTORE_TARGET: "qa-empty-database",
    BACKUP_RESTORE_CONFIRM: "RESTORE_TO_EMPTY_QA_ONLY",
    DATABASE_URL: "mysql://qa:secret@qa.internal:3306/artyou_qa",
    PRODUCTION_DATABASE_HOST: "prod.internal",
    PRODUCTION_DATABASE_NAME: "artyou_prod",
    BACKUP_RESTORE_DATABASE_NAME: "artyou_qa",
  };
  assert.deepEqual(assertQaRestoreTarget(good), { host: "qa.internal", database: "artyou_qa" });
  assert.throws(
    () => assertQaRestoreTarget({ ...good, DATABASE_URL: "mysql://qa:secret@prod.internal:3306/artyou_qa" }),
    /bloccato/,
  );
  assert.throws(
    () => assertQaRestoreTarget({ ...good, BETA_SHARED_DB: "true" }),
    /QA dedicato/,
  );
  assert.throws(
    () => assertQaRestoreTarget({ ...good, BACKUP_RESTORE_DATABASE_NAME: "artyou_prod" }),
    /bloccato/,
  );
});

test("QA restore stops safely on circular foreign-key dependencies", async () => {
  const calls = [];
  const connection = {
    query: async (sql) => {
      calls.push(sql);
      if (sql.includes("information_schema.TABLES")) return [[], []];
      return [[], []];
    },
  };
  const cyclic = sample();
  cyclic.objects = [
    { name: "a_first", type: "TABLE", createSql: "CREATE TABLE `a_first` (id INT PRIMARY KEY, b_id INT, FOREIGN KEY (b_id) REFERENCES `b_second` (id))", columns: ["id", "b_id"], insertColumns: ["id", "b_id"], rows: [], rowCount: 0 },
    { name: "b_second", type: "TABLE", createSql: "CREATE TABLE `b_second` (id INT PRIMARY KEY, a_id INT, FOREIGN KEY (a_id) REFERENCES `a_first` (id))", columns: ["id", "a_id"], insertColumns: ["id", "a_id"], rows: [], rowCount: 0 },
  ];
  cyclic.objectCount = 2;
  cyclic.rowCount = 0;
  await assert.rejects(
    () => restoreSnapshotToEmptyDatabase(connection, cyclic),
    /dipendenze circolari/,
  );
  assert.equal(calls.length, 1, "must stop before issuing database DDL");
});

test("QA restore refuses a non-empty target before issuing any DDL", async () => {
  const calls = [];
  const connection = {
    query: async (sql) => {
      calls.push(sql);
      if (sql.includes("information_schema.TABLES")) return [[{ TABLE_NAME: "ag_state" }]];
      throw new Error("DDL must not execute");
    },
  };
  await assert.rejects(
    () => restoreSnapshotToEmptyDatabase(connection, sample()),
    /database QA di destinazione non è vuoto/,
  );
  assert.equal(calls.length, 1);
});

test("QA restore binds JSON columns as JSON text and preserves binary columns", async () => {
  const calls = [];
  const connection = {
    query: async (sql, values) => {
      calls.push({ sql, values });
      if (sql.includes("information_schema.TABLES")) return [[], []];
      if (sql.startsWith("SELECT COUNT(*)")) return [[{ total: 2 }], []];
      return [[], []];
    },
  };
  const result = await restoreSnapshotToEmptyDatabase(connection, sample());
  assert.equal(calls[1].sql, "ALTER DATABASE CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
  const insert = calls.find((call) => call.sql.startsWith("INSERT INTO"));
  assert.equal(insert.values[1], JSON.stringify({ label: "Artyou" }));
  assert(!insert.sql.includes("computed"));
  assert(Buffer.isBuffer(insert.values[2]));
  assert.deepEqual([...insert.values[2]], [0, 1, 255]);
  assert.equal(insert.values.length, 6);
  assert.equal(result.rowCount, 2);
});

test("Snapshot captures every base table and view and fails closed on unsupported objects", async () => {
  const calls = [];
  const connection = {
    query: async (sql) => {
      calls.push(sql);
      if (sql.includes("information_schema.SCHEMATA")) {
        return [[{ charsetName: "utf8mb4", collationName: "utf8mb4_unicode_ci" }], []];
      }
      if (sql.includes("information_schema.TRIGGERS")) {
        return [[{ triggersCount: 0, routinesCount: 0, eventsCount: 0 }], []];
      }
      if (sql.includes("information_schema.TABLES")) {
        return [[
          { tableName: "ag_state", tableType: "BASE TABLE", engine: "InnoDB" },
          { tableName: "view_students", tableType: "VIEW" },
        ], []];
      }
      if (sql.startsWith("SHOW CREATE TABLE")) {
        return [[{ "Create Table": "CREATE TABLE `ag_state` (id INT PRIMARY KEY)" }], []];
      }
      if (sql.startsWith("SHOW FULL COLUMNS")) {
        return [[{ Field: "id", Extra: "" }], []];
      }
      if (sql.startsWith("SELECT `id` FROM")) return [[{ id: 1 }, { id: 2 }], []];
      if (sql.startsWith("SHOW CREATE VIEW")) {
        return [[{ "Create View": "CREATE ALGORITHM=UNDEFINED DEFINER=`legacy_user`@`localhost` SQL SECURITY DEFINER VIEW `view_students` AS SELECT id FROM `ag_state`" }], []];
      }
      throw new Error("Unexpected query: " + sql);
    },
  };
  const snapshot = await captureDatabaseSnapshot(connection);
  assert.equal(snapshot.objectCount, 2);
  assert.equal(snapshot.rowCount, 2);
  assert.deepEqual(snapshot.objects.map((item) => item.type), ["TABLE", "VIEW"]);
  assert(!snapshot.objects[1].createSql.includes("DEFINER="));
  assert.match(snapshot.objects[1].createSql, /SQL SECURITY INVOKER/);
  assert.deepEqual(snapshot.objects[0].columns, ["id"]);
  assert.deepEqual(snapshot.objects[0].insertColumns, ["id"]);

  const nonTransactionalConnection = {
    query: async (sql) => {
      if (sql.includes("information_schema.SCHEMATA")) {
        return [[{ charsetName: "utf8mb4", collationName: "utf8mb4_unicode_ci" }], []];
      }
      if (sql.includes("information_schema.TRIGGERS")) {
        return [[{ triggersCount: 0, routinesCount: 0, eventsCount: 0 }], []];
      }
      if (sql.includes("information_schema.TABLES")) {
        return [[{ tableName: "legacy_table", tableType: "BASE TABLE", engine: "MyISAM" }], []];
      }
      throw new Error("Non-InnoDB table must stop before reading data");
    },
  };
  await assert.rejects(
    () => captureDatabaseSnapshot(nonTransactionalConnection),
    /non usa InnoDB/,
  );

  const unsupportedConnection = {
    query: async (sql) => {
      if (sql.includes("information_schema.SCHEMATA")) {
        return [[{ charsetName: "utf8mb4", collationName: "utf8mb4_unicode_ci" }], []];
      }
      if (sql.includes("information_schema.TRIGGERS")) {
        return [[{ triggersCount: 1, routinesCount: 0, eventsCount: 0 }], []];
      }
      throw new Error("Unsupported objects must stop before reading tables");
    },
  };
  await assert.rejects(
    () => captureDatabaseSnapshot(unsupportedConnection),
    /trigger, routine o eventi non ancora supportati/,
  );
});

test("QA restore rejects unsafe charset and collation metadata", async () => {
  const connection = {
    query: async (sql) => sql.includes("information_schema.TABLES") ? [[], []] : [[], []],
  };
  const invalid = sample();
  invalid.database.collation = "utf8mb4_unicode_ci; DROP DATABASE artyou_prod";
  await assert.rejects(
    () => restoreSnapshotToEmptyDatabase(connection, invalid),
    /Charset o collation.*non validi/,
  );
});
