import { test } from "node:test";
import assert from "node:assert/strict";
import {
  issueActivationCode,
  redeemActivationCode,
  generateCode,
  MAX_ATTEMPTS,
  CODE_TTL_MS,
} from "../lib/activation-codes.js";
import { visibleState } from "../lib/access.js";
const base = () => ({
  users: [],
  courses: [],
  enrollments: [],
  lessons: [],
  attendance: [],
  payments: [],
  memberships: [],
  campaigns: [],
});
test("Codes are random, readable and stored only as a hash", () => {
  const s = base(),
    { code } = issueActivationCode(s, {
      accountId: "acc",
      email: "Socio@Example.test",
      userId: "u1",
      actorId: "admin",
    });
  assert.match(code, /^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/);
  assert.notEqual(generateCode(), generateCode());
  assert(!JSON.stringify(s).includes(code.replace("-", "")));
  assert.equal(s.activationCodes[0].email, "socio@example.test");
});
test("The right email and code activate once; the code cannot be reused", () => {
  const s = base(),
    { code } = issueActivationCode(s, {
      accountId: "acc",
      email: "socio@example.test",
      userId: "u1",
      actorId: "admin",
    });
  assert.deepEqual(
    redeemActivationCode(s, { email: " SOCIO@example.test ", code: code.toLowerCase().replace("-", " ") }),
    { ok: true, accountId: "acc", userId: "u1" },
  );
  assert.equal(redeemActivationCode(s, { email: "socio@example.test", code }).ok, false);
});
test("Wrong codes are counted and lock the code after the limit; expired codes fail", () => {
  const s = base(),
    { code } = issueActivationCode(
      s,
      { accountId: "acc", email: "socio@example.test", userId: "u1", actorId: "admin" },
      1000,
    );
  for (let i = 0; i < MAX_ATTEMPTS; i++)
    assert.equal(
      redeemActivationCode(s, { email: "socio@example.test", code: "AAAAA-AAAAA" }, 2000).status,
      400,
    );
  assert.equal(redeemActivationCode(s, { email: "socio@example.test", code }, 2000).status, 429);
  const t = base(),
    c2 = issueActivationCode(
      t,
      { accountId: "acc", email: "x@example.test", userId: "u", actorId: "a" },
      0,
    ).code;
  assert.equal(redeemActivationCode(t, { email: "x@example.test", code: c2 }, CODE_TTL_MS + 1).ok, false);
});
test("A new code replaces the previous one for the same account, and someone else's email never matches", () => {
  const s = base(),
    first = issueActivationCode(s, {
      accountId: "acc",
      email: "a@example.test",
      userId: "u",
      actorId: "x",
    }).code;
  const second = issueActivationCode(s, {
    accountId: "acc",
    email: "a@example.test",
    userId: "u",
    actorId: "x",
  }).code;
  assert.equal(s.activationCodes.length, 1);
  assert.equal(redeemActivationCode(s, { email: "b@example.test", code: second }).ok, false);
  assert.equal(redeemActivationCode(s, { email: "a@example.test", code: first }).ok, false);
  assert.equal(redeemActivationCode(s, { email: "a@example.test", code: second }).ok, true);
});
test("Administrators never receive the stored code hashes", () => {
  const s = base();
  issueActivationCode(s, { accountId: "acc", email: "a@example.test", userId: "u", actorId: "x" });
  assert.equal("activationCodes" in visibleState(s, { ruolo: "Amministratore" }), false);
});

import { checkNewPassword, replaceCredentials } from "../lib/activation-codes.js";
const fakeConnection = (affectedRows) => {
  const calls = [];
  return {
    calls,
    async execute(sql, params) {
      calls.push({ sql, params });
      return sql.startsWith("UPDATE") ? [{ affectedRows }] : [[]];
    },
  };
};
const plain = (name) => name;
test("Redeeming requires choosing a new password of 12 to 128 characters", () => {
  assert.match(checkNewPassword(undefined), /12/);
  assert.match(checkNewPassword("corta"), /12/);
  assert.match(checkNewPassword("x".repeat(129)), /128/);
  assert.match(checkNewPassword("password-lunga-1", "password-lunga-2"), /coincidono/);
  assert.equal(checkNewPassword("password-lunga-1", "password-lunga-1"), "");
});
test("Redeeming replaces the registration password and closes every earlier access", async () => {
  const c = fakeConnection(1);
  await replaceCredentials(c, plain, "acc-1", "hash-nuovo");
  const sql = c.calls.map((x) => x.sql).join("\n");
  assert.match(sql, /DELETE FROM ag_auth_session WHERE userId=\?/);
  assert.match(sql, /DELETE FROM ag_auth_account WHERE userId=\? AND providerId<>'credential'/);
  assert.match(sql, /DELETE FROM ag_auth_verification/);
  const update = c.calls.find((x) => x.sql.startsWith("UPDATE"));
  assert.deepEqual(update.params, ["hash-nuovo", "acc-1"]);
  assert.ok(!c.calls.some((x) => x.sql.startsWith("INSERT")));
  // Le sessioni vanno chiuse prima che la password cambi.
  assert.ok(c.calls.findIndex((x) => /ag_auth_session/.test(x.sql)) < c.calls.indexOf(update));
});
test("Redeeming creates the password login when the account has none", async () => {
  const c = fakeConnection(0);
  await replaceCredentials(c, plain, "acc-2", "hash-nuovo");
  const insert = c.calls.find((x) => x.sql.startsWith("INSERT"));
  assert.ok(insert);
  assert.deepEqual(insert.params.slice(1), ["acc-2", "acc-2", "hash-nuovo"]);
  await assert.rejects(replaceCredentials(c, plain, "", "h"));
});
