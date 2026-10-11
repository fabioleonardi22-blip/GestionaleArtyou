import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildPreview } from "../scripts/build-preview.mjs";

// La preview pubblicata deve corrispondere ai sorgenti: dopo ogni modifica al frontend
// eseguire `npm run build:preview` e includere i due file generati nel commit.
test("Published preview is up to date with the sources", async () => {
  const { bundle, hosted } = await buildPreview();
  const dir = new URL("../public/", import.meta.url);
  assert.equal(
    await readFile(new URL("demo-bundle.js", dir), "utf8"),
    bundle,
    "demo-bundle.js non aggiornato",
  );
  assert.equal(await readFile(new URL("demo.html", dir), "utf8"), hosted, "demo.html non aggiornato");
});
