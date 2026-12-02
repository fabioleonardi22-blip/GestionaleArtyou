import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import mysql from "mysql2/promise";
import {
  createDatabaseBackup,
  decryptDatabaseBackup,
  restoreDatabaseBackup,
  verifyDatabaseBackup,
  collectDatabaseSnapshot,
  normalizeCreateSql,
} from "../lib/database-backups.js";

const connectionString = process.env.TEST_DATABASE_URL;

test(
  "Encrypted MySQL backup verifies against source and restores all tables into an empty database",
  { skip: !connectionString },
  async (t) => {
    const sourceName = "artyou_source_" + randomBytes(5).toString("hex");
    const targetName = "artyou_restore_" + randomBytes(5).toString("hex");
    const adminUrl = new URL(connectionString);
    adminUrl.pathname = "/mysql";
    const admin = mysql.createPool({ uri: adminUrl.toString(), connectionLimit: 2 });
    let source;
    let target;
    t.after(async () => {
      await source?.end().catch(() => {});
      await target?.end().catch(() => {});
      await admin.query("DROP DATABASE IF EXISTS `" + sourceName + "`").catch(() => {});
      await admin.query("DROP DATABASE IF EXISTS `" + targetName + "`").catch(() => {});
      await admin.end();
    });

    await admin.query("CREATE DATABASE `" + sourceName + "` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
    const sourceUrl = new URL(connectionString);
    sourceUrl.pathname = "/" + sourceName;
    source = mysql.createPool({ uri: sourceUrl.toString(), connectionLimit: 3 });

    await source.query(
      "CREATE TABLE ag_state (id INT PRIMARY KEY, revision BIGINT NOT NULL, payload JSON NOT NULL) ENGINE=InnoDB",
    );
    await source.query(
      "CREATE TABLE ag_auth_user (id VARCHAR(36) PRIMARY KEY, email VARCHAR(255) NOT NULL, password VARCHAR(255) NOT NULL, createdAt DATETIME NOT NULL) ENGINE=InnoDB",
    );
    await source.query(
      "CREATE TABLE ag_auth_session (id VARCHAR(36) PRIMARY KEY, userId VARCHAR(36) NOT NULL, token VARBINARY(32) NOT NULL, createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX(userId)) ENGINE=InnoDB",
    );
    await source.query(
      "CREATE TABLE ag_documents (id INT PRIMARY KEY, label VARCHAR(100) NOT NULL, bytes LONGBLOB NOT NULL, byte_length INT GENERATED ALWAYS AS (OCTET_LENGTH(bytes)) STORED, createdAt DATETIME NOT NULL) ENGINE=InnoDB",
    );
    await source.execute("INSERT INTO ag_state(id,revision,payload) VALUES(1,7,?)", [JSON.stringify({ users: [{ id: "admin" }], payments: [] })]);
    await source.execute(
      "INSERT INTO ag_auth_user(id,email,password,createdAt) VALUES(?,?,?,?)",
      ["admin-1", "admin@example.test", "password-hash", new Date("2026-10-10T12:00:00.000Z")],
    );
    const token = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
    await source.execute(
      "INSERT INTO ag_auth_session(id,userId,token,createdAt) VALUES(?,?,?,?)",
      ["session-1", "admin-1", token, new Date("2026-10-11T12:00:00.000Z")],
    );
    const blob = Buffer.from([0, 1, 2, 127, 128, 254, 255]);
    await source.execute(
      "INSERT INTO ag_documents(id,label,bytes,createdAt) VALUES(?,?,?,?)",
      [1, "Documento di prova", blob, new Date("2026-10-12T12:00:00.000Z")],
    );

    await source.query(
      "CREATE TABLE ag_legacy_nontransactional (id INT PRIMARY KEY) ENGINE=MyISAM",
    );
    await assert.rejects(
      createDatabaseBackup(source, "Artyou-backup-test-passphrase-2026"),
      /tutte le tabelle incluse devono usare InnoDB/,
      "a non-transactional table must never be silently included in a consistent snapshot",
    );
    await source.query("DROP TABLE ag_legacy_nontransactional");

    const passphrase = "Artyou-backup-test-passphrase-2026";
    const envelope = await createDatabaseBackup(source, passphrase);
    const snapshot = decryptDatabaseBackup(envelope, passphrase);
    assert.equal(snapshot.meta.revision, 7);
    assert.equal(snapshot.meta.tableCount, 4);
    assert.equal(snapshot.meta.totalRows, 4);
    assert.equal(snapshot.tables.some((table) => table.name === "ag_auth_user"), true);
    assert.equal(snapshot.tables.some((table) => table.name === "ag_auth_session"), true);

    const verified = await verifyDatabaseBackup(source, envelope, passphrase);
    assert.equal(verified.ok, true);
    assert.equal(verified.revision, 7);
    assert.equal(verified.tableCount, 4);
    assert.throws(() => decryptDatabaseBackup(envelope, "wrong-passphrase-000"), /Passphrase errata/);
    await source.execute("UPDATE ag_auth_session SET token=? WHERE id='session-1'", [Buffer.alloc(32, 9)]);
    assert.equal((await verifyDatabaseBackup(source, envelope, passphrase)).ok, true, "volatile login sessions do not invalidate the database backup");
    await source.execute(
      "INSERT INTO ag_auth_user(id,email,password,createdAt) VALUES(?,?,?,?)",
      ["admin-2", "second@example.test", "another-hash", new Date("2026-10-13T12:00:00.000Z")],
    );
    await assert.rejects(verifyDatabaseBackup(source, envelope, passphrase), /non corrisponde più/);

    await admin.query("CREATE DATABASE `" + targetName + "` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
    const targetUrl = new URL(connectionString);
    targetUrl.pathname = "/" + targetName;
    target = mysql.createPool({ uri: targetUrl.toString(), connectionLimit: 3 });
    const restored = await restoreDatabaseBackup(target, envelope, passphrase);
    assert.equal(restored.ok, true);
    assert.equal(restored.tableCount, 4);
    const targetSnapshot = await collectDatabaseSnapshot(target);
    const differences = snapshot.tables.flatMap((sourceTable) => {
      const restoredTable = targetSnapshot.tables.find((candidate) => candidate.name === sourceTable.name);
      if (!restoredTable) return [sourceTable.name + ": missing"];
      return ["createSql", "insertColumns", "columnTypes", "rows"].filter((field) =>
        field === "createSql"
          ? normalizeCreateSql(sourceTable[field]) !== normalizeCreateSql(restoredTable[field])
          : !isDeepStrictEqual(sourceTable[field], restoredTable[field]),
      ).map((field) => sourceTable.name + ": " + field);
    });
    assert.deepEqual(differences, [], "restored tables must match backup");
    assert.equal(targetSnapshot.meta.tableCount, snapshot.meta.tableCount);
    assert.equal(targetSnapshot.meta.totalRows, snapshot.meta.totalRows);
    assert.equal(
      targetSnapshot.meta.contentDigest,
      snapshot.meta.contentDigest,
      "the restored database must match the encrypted snapshot across all tables and rows",
    );
    const [[state]] = await target.query("SELECT revision,payload FROM ag_state WHERE id=1");
    assert.equal(Number(state.revision), 7);
    assert.deepEqual(typeof state.payload === "string" ? JSON.parse(state.payload) : state.payload, { users: [{ id: "admin" }], payments: [] });
    const [[authUser]] = await target.query("SELECT email,password FROM ag_auth_user WHERE id='admin-1'");
    assert.equal(authUser.email, "admin@example.test");
    assert.equal(authUser.password, "password-hash");
    const [[session]] = await target.query("SELECT userId,token FROM ag_auth_session WHERE id='session-1'");
    assert.equal(session.userId, "admin-1");
    assert.deepEqual(session.token, token);
    const [[document]] = await target.query("SELECT label,bytes,byte_length FROM ag_documents WHERE id=1");
    assert.equal(document.label, "Documento di prova");
    assert.deepEqual(document.bytes, blob);
    assert.equal(document.byte_length, blob.length);
  },
);
