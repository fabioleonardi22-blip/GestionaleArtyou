import test from "node:test";
import assert from "node:assert/strict";
import { parseApiResponse } from "../public/api-response.js";

test("parses a successful JSON API response", () => {
  assert.deepEqual(parseApiResponse('{"ok":true,"revision":4}', true, 200), {
    ok: true,
    revision: 4,
  });
});

test("accepts an empty successful response as an empty object", () => {
  assert.deepEqual(parseApiResponse("", true, 204), {});
});

test("rejects malformed JSON returned with a successful HTTP status", () => {
  assert.throws(
    () => parseApiResponse("<html>login</html>", true, 200),
    /risposta non valida/i,
  );
});

test("rejects non-object JSON payloads for successful API responses", () => {
  assert.throws(() => parseApiResponse('"ok"', true, 200), /risposta non valida/i);
  assert.throws(() => parseApiResponse("null", true, 200), /risposta non valida/i);
});

test("surfaces structured API error messages", () => {
  assert.throws(
    () => parseApiResponse('{"error":{"message":"Accesso negato"}}', false, 403),
    /Accesso negato/,
  );
  assert.throws(
    () => parseApiResponse('{"error":"Versione non aggiornata"}', false, 409),
    /Versione non aggiornata/,
  );
});

test("uses safe fallback messages for malformed and server error responses", () => {
  assert.throws(
    () => parseApiResponse("<html>error</html>", false, 500),
    /Servizio temporaneamente non disponibile/,
  );
  assert.throws(
    () => parseApiResponse("", false, 404),
    /Operazione non riuscita/,
  );
});
