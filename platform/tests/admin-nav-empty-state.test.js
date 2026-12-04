import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const css=readFileSync(new URL("../public/style.css",import.meta.url),"utf8");
const nav=readFileSync(new URL("../public/ui/nav.js",import.meta.url),"utf8");
const core=readFileSync(new URL("../public/ui/core.js",import.meta.url),"utf8");

test("tutte le voci principali hanno colori e fallback leggibili",()=>{
 for(const name of ["users","memberships","campaigns","courses","payments","profile","outgoings","accountant","live"]){
  assert.ok(css.includes('#workspace #nav a[href="#'+name+'"]{--topic-ink:'),name);
 }
 assert.ok(css.includes("--topic-soft,#eef2f6"));
 assert.ok(css.includes("--topic-ink,#13181d"));
});
test("gli stati vuoti delle tabelle amministrative hanno classe dedicata",()=>{
 assert.ok(core.includes('"Nessun dato disponibile.", wrap).className = "table-empty"'));
 assert.ok(nav.includes('"Nessun utente trovato.", wrap).className = "table-empty"'));
 assert.ok(css.includes(".table>p.table-empty{margin:0;padding:18px 20px"));
});
