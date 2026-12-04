import { test } from "node:test";
import assert from "node:assert/strict";
import { mysqlConnectionConfig } from "../lib/mysql-connection.js";

test("parses Railway-style MySQL URLs into mysql2 connection options", () => {
  const config = mysqlConnectionConfig("mysql://artyou:p%40ss%3Aword@mysql.internal:3307/artyou_qa", { MYSQL_SSL: "true" });
  assert.equal(config.host, "mysql.internal");
  assert.equal(config.port, 3307);
  assert.equal(config.user, "artyou");
  assert.equal(config.password, "p@ss:word");
  assert.equal(config.database, "artyou_qa");
  assert.deepEqual(config.ssl, { rejectUnauthorized: true });
  assert.equal(config.dateStrings, true);
});

test("rejects malformed or non-MySQL database URLs", () => {
  assert.throws(() => mysqlConnectionConfig("not-a-url"), /DATABASE_URL MySQL non valida/);
  assert.throws(() => mysqlConnectionConfig("https://example.com/db"), /host, utente e database MySQL/);
});
