// Test di regressione nel browser sulla preview offline (public/demo.html, solo dati fittizi).
// Per ogni ruolo visita ogni sezione, registra titolo, testo visibile, pulsanti ed errori,
// poi preme ogni pulsante della barra strumenti e registra la finestra che si apre.
// Uso:
//   node tests/e2e/demo-snapshot.cjs http://localhost:8811/demo.html uscita.json
//   node tests/e2e/demo-snapshot.cjs <url> nuova.json --compare riferimento.json
// Con LOGIN_EMAIL e LOGIN_PASSWORD prova invece la piattaforma vera (server con database di prova):
// accede con quell'account e registra le sezioni visibili a quel ruolo.
// Richiede Playwright e Chromium (variabili PLAYWRIGHT_MODULE e CHROMIUM_PATH se non standard).
const fs = require("node:fs");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");

const [url, out, flag, reference] = process.argv.slice(2);
const normalize = (t) =>
  String(t || "")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<uuid>")
    .replace(/DEMO-\d{10,}/g, "DEMO-<n>")
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g, "<istante>")
    .replace(/\d{1,2}:\d{2}:\d{2}/g, "<ora>")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const result = {};
  const contextOptions = {
    timezoneId: "Europe/Rome",
    locale: "it-IT",
    ...(process.env.ARTYOU_TEST_VIEWPORT === "mobile"
      ? {
          viewport: { width: 390, height: 844 },
          isMobile: true,
          hasTouch: true,
          deviceScaleFactor: 1,
        }
      : {}),
  };
  const login = process.env.LOGIN_EMAIL
    ? { email: process.env.LOGIN_EMAIL, password: process.env.LOGIN_PASSWORD }
    : null;
  for (const role of login ? ["Accesso"] : ["Amministratore", "Docente", "Membro"]) {
    const context = await browser.newContext(contextOptions);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("dialog", (d) => d.dismiss());
    await page.goto(url);
    if (login) {
      await page.fill('#auth-form input[name="email"]', login.email);
      await page.fill('#auth-form input[name="password"]', login.password);
      await page.click('#auth-form button[type="submit"]');
    }
    await page.waitForSelector("#nav a", { state: "attached" });
    if (!login) await page.selectOption('select[aria-label="Ruolo della preview"]', role);
    await page.waitForTimeout(300);
    const sections = await page.$$eval("#nav a", (as) => as.map((a) => a.getAttribute("href")));
    const roleResult = (result[role] = { sections: {}, errors: [] });
    for (const href of sections) {
      await page.$eval(`#nav a[href="${href}"]`, (a) => a.click());
      await page.waitForTimeout(120);
      const snap = {
        title: await page.textContent("#title"),
        text: normalize(await page.innerText("#view")),
        toolbar: await page.$$eval("#toolbar button", (bs) =>
          bs.map((b) => b.textContent.trim() + (b.disabled ? " [off]" : "")),
        ),
        buttons: await page.$$eval("#view button", (bs) => [
          ...new Set(bs.map((b) => b.textContent.trim() + (b.disabled ? " [off]" : ""))),
        ]),
        dialogs: {},
        errors: errors.splice(0),
      };
      const count = await page.$$eval("#toolbar button", (bs) => bs.length);
      for (let i = 0; i < count; i++) {
        const btn = page.locator("#toolbar button").nth(i);
        if (!(await btn.count()) || (await btn.isDisabled())) continue;
        const label = (await btn.textContent()).trim();
        // I pulsanti che scaricano file o ricaricano la pagina non aprono finestre: si saltano.
        if (/^(Esporta|Scarica|Stampa|Ricarica)/.test(label)) continue;
        await btn.click({ timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(120);
        const open = await page.$$eval("dialog[open]", (ds) => ds.map((d) => d.innerText));
        snap.dialogs[label] = open.map(normalize);
        snap.errors.push(...errors.splice(0));
        await page.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
        await page.$eval(`#nav a[href="${href}"]`, (a) => a.click());
        await page.waitForTimeout(80);
      }
      roleResult.sections[href] = snap;
    }
    roleResult.errors = errors.splice(0);
    await context.close();
  }
  if (!login) {
    // Flusso reale della preview: il docente registra una presenza e l'allievo vede lo stesso dato.
    const context = await browser.newContext(contextOptions);
    const page = await context.newPage();
    const flowErrors = [];
    page.on("pageerror", (e) => flowErrors.push(e.message));
    await page.goto(url);
    await page.waitForSelector("#nav a", { state: "attached" });

    await page.selectOption('select[aria-label="Ruolo della preview"]', "Docente");
    await page.waitForFunction(() => document.querySelector("#identity")?.textContent.includes("Docente"));
    await page.click('#nav a[href="#attendance"]');
    const unmarked = page.locator('.attendance-mark[aria-label^="Non compilata"]');
    await unmarked.first().waitFor({ state: "visible" });
    await unmarked.first().click();
    await page.waitForFunction(() =>
      document.querySelector("#status")?.textContent.includes("Simulazione salvata solo in questa preview"),
    );

    await page.selectOption('select[aria-label="Ruolo della preview"]', "Membro");
    await page.waitForFunction(() => document.querySelector("#identity")?.textContent.includes("Membro"));
    await page.click('#nav a[href="#enrollments"]');
    const attendanceDetails = page.locator("details.member-attendance").first();
    await attendanceDetails.waitFor({ state: "visible" });
    await attendanceDetails.evaluate((element) => { element.open = true; });
    const memberAttendance = await attendanceDetails.innerText();
    if (!/Presente/.test(memberAttendance))
      throw Error("La presenza registrata dal docente non è visibile nell'area allievo");

    await page.selectOption('select[aria-label="Ruolo della preview"]', "Amministratore");
    await page.waitForFunction(() => document.querySelector("#identity")?.textContent.includes("Amministratore"));
    // Apri esplicitamente la dashboard: il cambio ruolo può lasciare selezionata
    // una sezione secondaria e il pannello principale resta correttamente nascosto.
    await page.locator('#header-links button').filter({ hasText: "Amministrazione" }).click();
    await page.waitForSelector(".admin-tiles", { state: "visible" });
    const legacyControls = await page.locator(
      '#nav a[href="#sync"], #nav a[href="#reconcile"], #admin-more option[value="sync"], #admin-more option[value="reconcile"], .admin-tile[aria-label="Sincronizzazione"]',
    ).count();
    if (legacyControls)
      throw Error("Una voce legacy di sincronizzazione è ancora visibile nell'area amministratore");
    await context.close();
    if (flowErrors.length) throw Error("Errori JavaScript nel flusso tra ruoli: " + flowErrors.join("; "));
    console.log("Flusso browser: docente registra una presenza → allievo la visualizza · navigazione legacy assente");
  }
  await browser.close();
  fs.writeFileSync(out, JSON.stringify(result, null, 1));
  const allErrors = Object.entries(result).flatMap(([r, v]) =>
    Object.entries(v.sections).flatMap(([s, x]) => x.errors.map((e) => `${r} ${s}: ${e}`)),
  );
  console.log(
    Object.entries(result)
      .map(([r, v]) => `${r}: ${Object.keys(v.sections).length} sezioni`)
      .join(" · ") + ` · errori JavaScript: ${allErrors.length}`,
  );
  allErrors.slice(0, 20).forEach((e) => console.log("  " + e));
  if (allErrors.length) process.exitCode = 1;
  if (flag === "--compare") {
    const ref = JSON.parse(fs.readFileSync(reference, "utf8"));
    const diffs = [];
    for (const role of Object.keys(ref))
      for (const [s, a] of Object.entries(ref[role].sections)) {
        const b = result[role]?.sections[s];
        if (!b) {
          diffs.push(`${role} ${s}: sezione mancante`);
          continue;
        }
        for (const k of ["title", "text", "toolbar", "buttons", "dialogs", "errors"])
          if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) diffs.push(`${role} ${s}: ${k} diverso`);
      }
    for (const role of Object.keys(result))
      for (const s of Object.keys(result[role].sections))
        if (!ref[role]?.sections[s]) diffs.push(`${role} ${s}: sezione nuova`);
    console.log(diffs.length ? "DIFFERENZE:\n  " + diffs.join("\n  ") : "IDENTICO al riferimento");
    process.exitCode = diffs.length ? 1 : 0;
  }
})();
