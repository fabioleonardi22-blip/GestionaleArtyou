import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import mysql from "mysql2/promise";
import {
  createDatabaseBackup,
  encryptDatabaseBackup,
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
      "CREATE TABLE ag_auth_verification (id VARCHAR(36) PRIMARY KEY, identifier VARCHAR(255) NOT NULL, value TEXT NOT NULL, expiresAt DATETIME NOT NULL) ENGINE=InnoDB",
    );
    await source.query(
      "CREATE TABLE ag_auth_rate_limit (id VARCHAR(36) PRIMARY KEY, `key` VARCHAR(255) NOT NULL, count INT NOT NULL, lastRequest BIGINT NOT NULL) ENGINE=InnoDB",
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
    await source.execute(
      "INSERT INTO ag_auth_verification(id,identifier,value,expiresAt) VALUES(?,?,?,?)",
      ["verification-1", "admin@example.test", "one-time-token", new Date("2026-10-12T12:00:00.000Z")],
    );
    await source.execute(
      "INSERT INTO ag_auth_rate_limit(id,`key`,count,lastRequest) VALUES(?,?,?,?)",
      ["rate-1", "admin@example.test", 2, 1791720000],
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
    assert.equal(snapshot.meta.tableCount, 6);
    assert.equal(snapshot.meta.totalRows, 3, "volatile authentication rows are not part of a recoverable backup");
    assert.equal(snapshot.tables.some((table) => table.name === "ag_auth_user"), true);
    for (const name of ["ag_auth_session", "ag_auth_verification", "ag_auth_rate_limit"]) {
      const table = snapshot.tables.find((candidate) => candidate.name === name);
      assert.ok(table, name + " schema is retained");
      assert.equal(table.rowCount, 0, name + " data must not be exported");
      assert.deepEqual(table.rows, [], name + " data must not be exported");
    }

    const verified = await verifyDatabaseBackup(source, envelope, passphrase);
    assert.equal(verified.ok, true);
    assert.equal(verified.revision, 7);
    assert.equal(verified.tableCount, 6);
    assert.throws(() => decryptDatabaseBackup(envelope, "wrong-passphrase-000"), /Passphrase errata/);
    const alteredCiphertext = Buffer.from(envelope.ciphertext, "base64");
    alteredCiphertext[0] ^= 0xff;
    const alteredEnvelope = { ...envelope, ciphertext: alteredCiphertext.toString("base64") };
    assert.throws(
      () => decryptDatabaseBackup(alteredEnvelope, passphrase),
      /Passphrase errata o backup MySQL alterato/,
      "an authenticated ciphertext modification must never be accepted",
    );
    await source.execute("UPDATE ag_auth_session SET token=? WHERE id='session-1'", [Buffer.alloc(32, 9)]);
    await source.execute("UPDATE ag_auth_verification SET value='rotated-token' WHERE id='verification-1'");
    await source.execute("UPDATE ag_auth_rate_limit SET count=3 WHERE id='rate-1'");
    assert.equal((await verifyDatabaseBackup(source, envelope, passphrase)).ok, true, "volatile authentication data does not invalidate the recoverable backup");

    // Compatibilità con un vecchio envelope V1 che conteneva token effimeri:
    // il restore deve ignorarli e non riattivare sessioni/verifiche revocate.
    const legacySnapshot = structuredClone(snapshot);
    const legacyRows = {
      ag_auth_session: [{
        id: "session-stale",
        userId: "admin-1",
        token: { $artyouType: "binary", base64: Buffer.alloc(32, 7).toString("base64") },
        createdAt: { $artyouType: "date", iso: "2026-10-11T12:00:00.000Z" },
      }],
      ag_auth_verification: [{
        id: "verification-stale",
        identifier: "admin@example.test",
        value: "revoked-token",
        expiresAt: { $artyouType: "date", iso: "2026-10-12T12:00:00.000Z" },
      }],
      ag_auth_rate_limit: [{ id: "rate-stale", key: "admin@example.test", count: 2, lastRequest: 1791720000 }],
    };
    for (const [name, rows] of Object.entries(legacyRows)) {
      const table = legacySnapshot.tables.find((candidate) => candidate.name === name);
      table.rows = rows;
      table.rowCount = rows.length;
    }
    legacySnapshot.meta.totalRows = 6;
    legacySnapshot.meta.tables = legacySnapshot.tables.map(({ name, rowCount }) => ({ name, rowCount }));
    const legacyEnvelope = encryptDatabaseBackup(legacySnapshot, passphrase);
    await source.execute(
      "INSERT INTO ag_auth_user(id,email,password,createdAt) VALUES(?,?,?,?)",
      ["admin-2", "second@example.test", "another-hash", new Date("2026-10-13T12:00:00.000Z")],
    );
    await assert.rejects(verifyDatabaseBackup(source, envelope, passphrase), /non corrisponde più/);

    await admin.query("CREATE DATABASE `" + targetName + "` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
    const targetUrl = new URL(connectionString);
    targetUrl.pathname = "/" + targetName;
    target = mysql.createPool({ uri: targetUrl.toString(), connectionLimit: 3 });
    await target.query("CREATE TABLE preexisting_guard (id INT PRIMARY KEY) ENGINE=InnoDB");
    await assert.rejects(
      () => restoreDatabaseBackup(target, legacyEnvelope, passphrase),
      /database di ripristino deve essere vuoto/,
      "restore must refuse to overwrite a non-empty target database",
    );
    await target.query("DROP TABLE preexisting_guard");
    await assert.rejects(
      () => restoreDatabaseBackup(target, alteredEnvelope, passphrase),
      /Passphrase errata o backup MySQL alterato/,
      "restore must reject a corrupted encrypted archive before creating tables",
    );
    await assert.rejects(
      () => restoreDatabaseBackup(target, legacyEnvelope, "wrong-passphrase-000"),
      /Passphrase errata/,
      "restore must reject an incorrect passphrase before creating tables",
    );
    const restored = await restoreDatabaseBackup(target, legacyEnvelope, passphrase);
    assert.equal(restored.ok, true);
    assert.equal(restored.tableCount, 6);
    assert.equal(restored.totalRows, 3, "restore excludes legacy volatile authentication rows");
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
    for (const name of ["ag_auth_session", "ag_auth_verification", "ag_auth_rate_limit"]) {
      const [[{ total }]] = await target.query("SELECT COUNT(*) AS total FROM `" + name + "`");
      assert.equal(Number(total), 0, name + " must be recreated empty to prevent resurrecting revoked credentials");
    }
    const [[document]] = await target.query("SELECT label,bytes,byte_length FROM ag_documents WHERE id=1");
    assert.equal(document.label, "Documento di prova");
    assert.deepEqual(document.bytes, blob);
    assert.equal(document.byte_length, blob.length);
  },
);
