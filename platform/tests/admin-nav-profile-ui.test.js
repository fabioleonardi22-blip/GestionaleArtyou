// Regressioni UI (QA beta): scheda "Uscite" del menu amministratore e pagina "Il mio profilo".
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { profileSubject } from "../public/profile-subject.js";

const css = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
const nav = readFileSync(new URL("../public/ui/nav.js", import.meta.url), "utf8");
const content = readFileSync(new URL("../public/ui/content.js", import.meta.url), "utf8");

// Voci del menu principale amministratore, lette dal sorgente (array "primary" in renderAdminShell).
const primary = [...nav.match(/const primary = \[([^\]]+)\]/s)[1].matchAll(/"(\w+)"/g)].map((m) => m[1]);

test("il menu principale amministratore contiene Uscite", () => {
  assert.ok(primary.includes("outgoings"));
  assert.ok(primary.length >= 9);
});

test("ogni voce del menu principale definisce --topic-ink e --topic-soft", () => {
  // La regola generica usa var(--topic-ink): senza la variabile la scheda attiva diventa testo bianco su sfondo trasparente.
  const missing = primary.filter((kind) => {
    const re = new RegExp(
      '#workspace #nav a\\[href="#' + kind + '"\\][^{]*\\{[^}]*--topic-ink:[^;}]+;[^}]*--topic-soft:',
    );
    const topics = [...css.matchAll(/([^{}]*)\{([^}]*)\}/g)].some(
      ([, selector, body]) =>
        selector.includes('#nav a[href="#' + kind + '"]') &&
        /--topic-ink:/.test(body) &&
        /--topic-soft:/.test(body),
    );
    return !topics && !re.test(css);
  });
  assert.deepEqual(missing, []);
});

test("le regole della scheda attiva e delle schede principali hanno un fallback", () => {
  assert.match(
    css,
    /#workspace #nav a\.primary-admin-tab\{background:var\(--topic-soft,#[0-9a-f]{3,8}\)!important;color:var\(--topic-ink,#[0-9a-f]{3,8}\)!important/,
  );
  assert.match(
    css,
    /#workspace #nav a\.primary-admin-tab\[aria-current=page\]\{background:var\(--topic-ink,#[0-9a-f]{3,8}\)!important;color:#fff!important/,
  );
});

test("la scheda Uscite ha icona e nome accessibile", () => {
  assert.match(nav, /outgoings: "Uscite"/);
  assert.match(nav, /outgoings:\s*"M[^"]+"/);
  assert.match(nav, /a\.setAttribute\("aria-label", label\)/);
});

test("lo stato vuoto delle tabelle ha spaziatura propria", () => {
  assert.match(css, /\.table>p\.table-empty\{[^}]*padding:\s*\d+px\s+\d+px/);
  const core = readFileSync(new URL("../public/ui/core.js", import.meta.url), "utf8");
  assert.match(core, /"Nessun dato disponibile\.", wrap\)\.className = "table-empty"/);
});

test("profilo: l'amministratore bootstrap senza scheda anagrafica apre una pagina in sola lettura", () => {
  const actor = { id: "bootstrap-beta", nome: "Amministratore Beta", ruolo: "Amministratore" };
  const r = profileSubject(actor, []);
  assert.equal(r.readOnly, true);
  assert.equal(r.me.nome, "Amministratore Beta");
  assert.equal(r.me.ruolo, "Amministratore");
  assert.equal(profileSubject(actor, undefined).readOnly, true);
});

test("profilo: con una scheda collegata resta modificabile e usa i dati della scheda", () => {
  const record = { id: "u1", nome: "Admin", email: "a@example.test", ruolo: "Amministratore", telefono: "1" };
  const r = profileSubject({ id: "u1", nome: "Altro", ruolo: "Amministratore" }, [{ id: "x" }, record]);
  assert.equal(r.readOnly, false);
  assert.equal(r.me, record);
});

test("il titolo della pagina profilo non diventa 'Gestione Il mio profilo'", () => {
  assert.match(content, /ruolo === "Amministratore" && ui\.section !== "profile"/);
});
