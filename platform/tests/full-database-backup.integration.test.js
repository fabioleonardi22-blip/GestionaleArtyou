import { test } from "node:test";
import assert from "node:assert/strict";
import mysql from "mysql2/promise";
import {
  captureDatabaseSnapshot,
  encryptDatabaseSnapshot,
  decryptDatabaseSnapshot,
  restoreSnapshotToEmptyDatabase,
} from "../lib/full-database-backup.js";

test("real MySQL snapshot, AES-GCM round-trip and empty-database restore", async (t) => {
  const admin = await mysql.createConnection({
    host: process.env.MYSQL_HOST || "127.0.0.1",
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || "root",
    password: process.env.MYSQL_PASSWORD,
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    timezone: "Z",
  });
  const suffix = process.pid + "_" + Date.now();
  const sourceName = "artyou_backup_src_" + suffix;
  const targetName = "artyou_backup_dst_" + suffix;
  const key = { BACKUP_ENCRYPTION_KEY: "ab".repeat(32) };
  let source;
  let target;

  try {
    await admin.query("CREATE DATABASE `" + sourceName + "` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
    await admin.query("CREATE DATABASE `" + targetName + "` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci");
    source = await mysql.createConnection({ ...admin.config, database: sourceName, dateStrings: true, supportBigNumbers: true, bigNumberStrings: true, timezone: "Z" });
    target = await mysql.createConnection({ ...admin.config, database: targetName, dateStrings: true, supportBigNumbers: true, bigNumberStrings: true, timezone: "Z" });

    await source.query("CREATE TABLE `ag_state` (id INT PRIMARY KEY, payload JSON NOT NULL, binary_data LONGBLOB, generated_value INT GENERATED ALWAYS AS (id * 2) STORED) ENGINE=InnoDB");
    await source.query("INSERT INTO `ag_state` (id, payload, binary_data) VALUES (?, CAST(? AS JSON), ?), (?, CAST(? AS JSON), ?)", [
      1, JSON.stringify({ label: "Artyou" }), Buffer.from([0, 1, 255]),
      2, JSON.stringify({ label: "Second" }), null,
    ]);
    await source.query("CREATE VIEW `view_state` AS SELECT id, payload FROM `ag_state`");

    await source.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await source.query("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY");
    const snapshot = await captureDatabaseSnapshot(source);
    await source.commit();

    const envelope = encryptDatabaseSnapshot(snapshot, key);
    const decoded = decryptDatabaseSnapshot(envelope, key);
    const restored = await restoreSnapshotToEmptyDatabase(target, decoded);

    assert.equal(restored.tableCount, 1);
    assert.equal(restored.viewCount, 1);
    assert.equal(restored.rowCount, 2);
    assert.equal(snapshot.database.charset, "utf8mb4");
    const [rows] = await target.query("SELECT id, payload, binary_data, generated_value FROM `ag_state` ORDER BY id");
    assert.equal(rows[0].payload.label, "Artyou");
    assert.deepEqual([...rows[0].binary_data], [0, 1, 255]);
    assert.equal(rows[0].generated_value, 2);
    const [views] = await target.query("SELECT COUNT(*) AS total FROM `view_state`");
    assert.equal(Number(views[0].total), 2);
  } finally {
    await source?.end();
    await target?.end();
    await admin.query("DROP DATABASE IF EXISTS `" + sourceName + "`");
    await admin.query("DROP DATABASE IF EXISTS `" + targetName + "`");
    await admin.end();
  }
});
