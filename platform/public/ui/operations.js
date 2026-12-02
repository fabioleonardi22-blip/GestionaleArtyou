// Servizi, ripristino e collaudo Beta.
import { ui } from "./state.js";
import { $, api, button, download, el, write } from "./core.js";
import { renderOfflineStorage } from "./finance.js";
import { names } from "./nav.js";
import { load } from "./session.js";

async function renderBetaLab() {
  const view = $("view");
  view.classList.add("beta-lab");
  const hero = el("section", undefined, view);
  hero.className = "beta-hero";
  el("span", "AMBIENTE ISOLATO", hero).className = "beta-kicker";
  el("h2", "Collaudo operativo Beta", hero);
  el(
    "p",
    "Questa branch usa tabelle dedicate e può eseguire test di scrittura senza modificare lo stato gestionale di produzione.",
    hero,
  );
  const ready = ui.snapshot.capabilities?.beta === true && !ui.snapshot.capabilities?.consultation;
  const status = el("div", undefined, view);
  status.className = "beta-status-grid";
  for (const [label, ok, note] of [
    ["Ambiente Beta", ui.snapshot.capabilities?.beta === true, "Namespace database dedicato"],
    ["Scritture abilitate", !ui.snapshot.capabilities?.consultation, "Solo su beta-operativa"],
    ["Dati produzione protetti", ui.snapshot.capabilities?.beta === true, "Test su copia/namespace separato"],
    ["Stripe reale", true, "Non utilizzato dal collaudo automatico"],
  ]) {
    const card = el("article", undefined, status);
    card.className = ok ? "ok" : "review";
    el("strong", ok ? "✓" : "!", card);
    const txt = el("div", undefined, card);
    el("b", label, txt);
    el("span", note, txt);
  }
  const panel = el("section", undefined, view);
  panel.className = "beta-test-panel";
  el("h3", "Test end-to-end rapido", panel);
  el(
    "p",
    "Verifica creazione campagna, tessera, corso, iscrizione, lezione, presenza e pagamento manuale su uno scenario temporaneo.",
    panel,
  );
  const out = el("div", undefined, panel);
  out.className = "beta-test-results";
  const run = button(
    "Esegui collaudo rapido",
    async () => {
      run.disabled = true;
      out.replaceChildren();
      try {
        const r = await api("beta-self-test", { revision: ui.snapshot.revision });
        ui.snapshot.revision = r.revision;
        for (const c of r.checks) {
          const row = el("div", undefined, out);
          row.className = c.ok ? "ok" : "fail";
          el("span", c.ok ? "✓" : "✕", row);
          el("strong", c.name, row);
        }
        const total = el(
          "p",
          r.passed ? "Tutti i test superati." : "Uno o più test non sono stati superati.",
          out,
        );
        total.className = r.passed ? "beta-pass" : "beta-fail";
        $("status").textContent = r.passed
          ? "Collaudo Beta completato con successo."
          : "Collaudo Beta completato con anomalie.";
      } catch (e) {
        el("p", e.message, out).className = "beta-fail";
      } finally {
        run.disabled = false;
      }
    },
    panel,
  );
  run.disabled = !ready;
  if (!ready) {
    const n = el(
      "p",
      "La Beta non è ancora armata: le scritture restano bloccate finché l’ambiente non viene riconosciuto come beta isolata.",
      panel,
    );
    n.className = "notice";
  }
  const next = el("section", undefined, view);
  next.className = "beta-next";
  el("h3", "Checklist per passare a Beta pubblica", next);
  for (const text of [
    "Collaudo automatico end-to-end senza errori",
    "Login amministratore, docente e studente verificati",
    "Stripe esclusivamente in test mode",
    "Email reali disattivate o intercettate",
    "Backup/ripristino verificato",
    "Nessuna lettura o scrittura sulle tabelle di produzione",
  ]) {
    const p = el("p", "□ " + text, next);
    p.className = "beta-check-item";
  }
}

async function renderOperations() {
  if (ui.snapshot.demo) {
    renderOfflineStorage();
    return;
  }
  const view = $("view");
  view.classList.add("operations-page");
  const intro = el("section", undefined, view);
  intro.className = "operations-intro-card";
  el("h2", "Servizi e ripristino", intro);
  el(
    "p",
    "Controlla lo stato dei servizi principali e conserva copie protette dell’archivio. Gli strumenti di account test compaiono solo nel collaudo E2E isolato. Nessun segreto viene mostrato.",
    intro,
  );

  const result = await api("operations");
  if (ui.section !== "operations") return;
  const services = el("section", undefined, view);
  services.className = "operations-services";
  el("h3", "Stato servizi", services);
  const grid = el("div", undefined, services);
  grid.className = "operations-service-grid";
  for (const service of result.services) {
    const card = el("article", undefined, grid);
    card.className = "operations-service-card " + (service.configurato ? "ok" : "warn");
    const top = el("div", undefined, card);
    top.className = "operations-service-head";
    const left = el("div", undefined, top);
    el("h4", service.nome, left);
    const badge = el("span", service.configurato ? "Configurazione presente" : "Da configurare", top);
    badge.className = "operations-status " + (service.configurato ? "ok" : "warn");
    el("p", service.nota, card);
  }

  if (ui.snapshot.capabilities?.e2eTestMode === true) {
    const testSection = el("section", undefined, view);
    testSection.className = "operations-section operations-test";
    const testHead = el("div", undefined, testSection);
    testHead.className = "operations-section-head";
    const testText = el("div", undefined, testHead);
    el("h3", "Collaudo accesso studente", testText);
    el(
      "p",
      "Crea un account Membro verificato e isolato. Al login vedrà automaticamente uno scenario completo di test con corso, iscrizione, tessera, pagamento e calendario, senza modificare i dati reali.",
      testText,
    );
    const testCard = el("article", undefined, testSection);
    testCard.className = "student-test-card";
    const creds = el("div", undefined, testCard);
    creds.className = "student-test-creds";
    const existing = ui.snapshot.state.testAccess;
    if (existing) {
      el("strong", "Accesso test già presente", creds);
      el("span", existing.email, creds);
    } else {
      el("strong", "Nessun accesso test attivo", creds);
      el("span", "Genera credenziali temporanee per il collaudo lato studente.", creds);
    }
    const testActions = el("div", undefined, testCard);
    testActions.className = "operations-actions";
    const create = button(
      existing ? "Rigenera accesso studente test" : "Crea accesso studente test",
      async () => {
        create.disabled = true;
        try {
          const r = await api("student-test-access", { action: "create", revision: ui.snapshot.revision });
          creds.replaceChildren();
          el("strong", "Credenziali temporanee", creds);
          el("code", r.email, creds);
          el("code", r.password, creds);
          el("small", "Copiale ora: la password non viene mostrata di nuovo.", creds);
          $("status").textContent = "Accesso studente test creato. Fai logout e accedi con queste credenziali.";
          ui.snapshot.revision = r.revision;
          ui.snapshot.state.testAccess = { email: r.email };
          remove.hidden = false;
          stripeRun.disabled = ui.snapshot.capabilities?.beta !== true || ui.snapshot.capabilities?.consultation === true;
        } catch (e) {
          $("status").textContent = e.message;
        } finally {
          create.disabled = false;
        }
      },
      testActions,
    );
    create.className = "btn-primary";
    const remove = button(
      "Elimina accesso test",
      async () => {
        remove.disabled = true;
        try {
          const r = await api("student-test-access", { action: "delete", revision: ui.snapshot.revision });
          ui.snapshot.revision = r.revision;
          delete ui.snapshot.state.testAccess;
          creds.replaceChildren();
          el("strong", "Nessun accesso test attivo", creds);
          el("span", "Puoi generarne uno nuovo quando vuoi.", creds);
          remove.hidden = true;
          stripeRun.disabled = true;
          $("status").textContent = "Accesso studente test eliminato.";
        } catch (e) {
          $("status").textContent = e.message;
          remove.disabled = false;
        }
      },
      testActions,
    );
    remove.className = "btn-danger";
    remove.hidden = !existing;
  }

  const stripeTest = el("section", undefined, view);
  stripeTest.className = "operations-section operations-test";
  el("h3", "Collaudo pagamento Stripe Sandbox", stripeTest);
  el(
    "p",
    "Genera un checkout reale di prova da 1,00 € usando esclusivamente la chiave sk_test. Il pagamento verrà associato all'iscrizione temporanea e marcato come test.",
    stripeTest,
  );
  const stripeActions = el("div", undefined, stripeTest);
  stripeActions.className = "operations-actions";
  const stripeRun = button(
    "Crea checkout Stripe Sandbox · 1 €",
    async () => {
      stripeRun.disabled = true;
      try {
        const r = await api("beta-stripe-test-checkout", { revision: ui.snapshot.revision });
        $( "status" ).textContent = "Checkout di test creato. Si apre Stripe Sandbox per completare il pagamento.";
        location.assign(r.url);
      } catch (e) {
        $("status").textContent = "Checkout non creato: " + e.message;
        stripeRun.disabled = false;
      }
    },
    stripeActions,
  );
  stripeRun.className = "btn-primary";
  stripeRun.disabled = !existing || ui.snapshot.capabilities?.beta !== true || ui.snapshot.capabilities?.consultation === true;
  if (!existing) {
    const hint = el("small", "Crea prima l'accesso studente test qui sopra.", stripeTest);
    hint.className = "operations-notice";
  }

  const pendingSection = el("section", undefined, view);
  pendingSection.className = "operations-section operations-pending";
  const pendingHead = el("div", undefined, pendingSection);
  pendingHead.className = "operations-section-head";
  const pendingText = el("div", undefined, pendingHead);
  el("h3", "Account in attesa di attivazione", pendingText);
  el(
    "p",
    "Attiva soltanto account la cui identità è stata verificata direttamente. Ruolo, password e corsi non vengono modificati.",
    pendingText,
  );
  try {
    const pending = await api("pending-access");
    if (ui.section !== "operations") return;
    if (!pending.rows.length) {
      const empty = el("div", undefined, pendingSection);
      empty.className = "operations-empty";
      el("span", "✓", empty);
      el("p", "Nessun account in attesa di attivazione.", empty);
    }
    for (const account of pending.rows) {
      const card = el("article", undefined, pendingSection);
      card.className = "pending-account-card";
      const ident = el("div", undefined, card);
      ident.className = "pending-account-identity";
      el("strong", account.name, ident);
      el("span", account.role + " · " + account.email, ident);
      const label = el("label", undefined, card);
      el("span", "Nota della verifica identità", label);
      const note = el("textarea", undefined, label);
      note.minLength = 15;
      note.maxLength = 500;
      note.setAttribute("aria-label", "Nota attivazione " + account.email);
      note.placeholder = "Descrivi brevemente come è stata verificata l’identità…";
      const actions = el("div", undefined, card);
      actions.className = "operations-actions";
      const feedback = el("p", undefined, card);
      feedback.className = "pending-account-feedback";
      feedback.setAttribute("role", "status");
      const say = (text, isError) => {
        feedback.textContent = text;
        feedback.classList.toggle("is-error", Boolean(isError));
      };
      const activate = button(
        "Genera codice di attivazione",
        async () => {
          if (note.value.trim().length < 15) {
            say("Scrivi una nota di verifica di almeno 15 caratteri prima di generare il codice.", true);
            note.focus();
            return;
          }
          if (
            !confirm(
              "Attivare " +
                account.email +
                " con ruolo " +
                account.role +
                " dopo verifica diretta dell’identità?",
            )
          )
            return;
          say("Generazione del codice in corso…");
          let issued;
          try {
            issued = await api("activate-access", {
              accountId: account.accountId,
              userId: account.userId,
              note: note.value,
              revision: ui.snapshot.revision,
            });
          } catch (e) {
            say("Codice non generato: " + e.message, true);
            return;
          }
          issued = issued?.result ?? issued;
          if (
            typeof issued?.code !== "string" ||
            !issued.code ||
            !Number.isFinite(new Date(issued.expiresAt).getTime())
          ) {
            say("Il server non ha restituito un codice valido. Ricarica la pagina e genera un nuovo codice.", true);
            return;
          }
          try {
            await load();
          } catch {
            // Il codice monouso va mostrato anche se l'aggiornamento della pagina fallisce.
          }
          const status = $("status");
          status.textContent =
            "Codice di attivazione per " +
            account.email +
            ": " +
            issued.code +
            " (valido fino al " +
            new Date(issued.expiresAt).toLocaleDateString("it-IT") +
            "). Consegnalo di persona al titolare: lo inserirà nella schermata di accesso scegliendo lì la sua password (quella usata alla registrazione non vale più). Il codice non verrà più mostrato.";
          status.scrollIntoView({ behavior: "smooth", block: "center" });
        },
        actions,
      );
      activate.className = "btn-success";
    }
  } catch (e) {
    const warning = el(
      "p",
      "Attivazioni account non disponibili in questo momento: " + e.message,
      pendingSection,
    );
    warning.className = "notice";
  }

  const backupSection = el("section", undefined, view);
  backupSection.className = "operations-section operations-backup";
  const backupHead = el("div", undefined, backupSection);
  backupHead.className = "operations-section-head";
  const backupText = el("div", undefined, backupHead);
  el("h3", "Backup e ripristino protetto", backupText);
  el(
    "p",
    "Scarica una copia cifrata dell’archivio gestionale. Password e contenuto degli allegati non vengono inclusi.",
    backupText,
  );
  const backupActions = el("div", undefined, backupSection);
  backupActions.className = "operations-actions";
  const backup = button(
    ui.snapshot.demo ? "Scarica backup di prova" : "Scarica backup cifrato",
    async () => {
      const r = await api("backup", { revision: ui.snapshot.revision });
      download(r.backup);
    },
    backupActions,
  );
  backup.className = "btn-primary";
  const fullDb = el("div", undefined, backupSection);
  fullDb.className = "operations-full-db-backup";
  el("h4", "Backup completo MySQL", fullDb);
  el(
    "p",
    "Questa copia cifrata include tutte le tabelle MySQL, gli account di accesso e i metadati. Non include i file allegati conservati su storage esterno, che resteranno intatti. La passphrase non viene salvata: conservala separatamente dal file.",
    fullDb,
  );
  const passphrase = el("input", undefined, fullDb);
  passphrase.type = "password";
  passphrase.autocomplete = "new-password";
  passphrase.minLength = 16;
  passphrase.placeholder = "Passphrase di almeno 16 caratteri";
  passphrase.className = "operations-backup-passphrase";
  const dbReport = el("pre", undefined, fullDb);
  dbReport.className = "operations-backup-report";
  const downloadDb = button(
    "Scarica backup completo cifrato",
    async () => {
      const secret = passphrase.value;
      if (secret.length < 16) throw Error("Scegli una passphrase di almeno 16 caratteri");
      downloadDb.disabled = true;
      try {
        const saved = await api("database-backup", {
          revision: ui.snapshot.revision,
          passphrase: secret,
        });
        externalCopyPathname = saved.externalCopy?.stored ? saved.externalCopy.pathname : null;
        download(saved.backup, "artyou-mysql-backup.json");
        dbReport.textContent =
          "Backup MySQL completo scaricato. " +
          (externalCopyPathname
            ? "Copia privata esterna verificata: " + externalCopyPathname + " (" + saved.externalCopy.bytes + " byte). "
            : "Nessuna copia privata esterna configurata: conserva il file in un archivio indipendente. ") +
          "Conserva la passphrase separatamente.";
      } finally {
        downloadDb.disabled = false;
      }
    },
    fullDb,
  );
  downloadDb.className = "btn-primary";
  const verifyLabel = el("label", undefined, fullDb);
  el("span", "Seleziona il backup scaricato per verificarlo", verifyLabel);
  const verifyFile = el("input", undefined, verifyLabel);
  verifyFile.type = "file";
  verifyFile.accept = ".json,application/json";
  let verifiedEnvelope;
  let externalCopyPathname = null;
  let verified = false;
  const canReset = !ui.snapshot.capabilities?.consultation;
  const resetConfirmation = el("input", undefined, fullDb);
  resetConfirmation.type = "text";
  resetConfirmation.autocomplete = "off";
  resetConfirmation.placeholder = "Scrivi AZZERA per confermare";
  resetConfirmation.className = "operations-backup-confirmation";
  const cleanButton = button(
    "Azzera contatti e transazioni",
    async () => {
      if (!verified || !verifiedEnvelope || resetConfirmation.value !== "AZZERA")
        throw Error("Verifica il backup e scrivi AZZERA");
      if (
        !confirm(
          "Confermi l’azzeramento? Verranno rimossi i contatti non amministrativi e i dati operativi e finanziari. Corsi, lezioni, documenti, archivi e audit saranno conservati.",
        )
      )
        return;
      cleanButton.disabled = true;
      try {
        const result = await api("clean-start", {
          revision: ui.snapshot.revision,
          backup: verifiedEnvelope,
          passphrase: passphrase.value,
          externalCopyPathname,
          confirmation: "AZZERA",
        });
        dbReport.textContent =
          "Reset completato. Amministratori conservati: " +
          result.result.adminsRetained +
          ". Corsi conservati: " +
          result.result.coursesRetained +
          ". Righe operative azzerate: " +
          result.result.totalOperationalRowsRemoved +
          ". Gli accessi amministrativi richiedono un nuovo login.";
        setTimeout(() => window.location.reload(), 1800);
      } catch (error) {
        cleanButton.disabled = false;
        throw error;
      }
    },
    fullDb,
  );
  cleanButton.className = "btn-danger";
  cleanButton.disabled = true;
  const verifyDb = button(
    "Verifica che il backup sia completo e aggiornato",
    async () => {
      verified = false;
      verifiedEnvelope = undefined;
      cleanButton.disabled = true;
      const selected = verifyFile.files?.[0];
      if (!selected) throw Error("Seleziona il file del backup");
      if (selected.size > 140 * 1024 * 1024) throw Error("Backup oltre 140 MB");
      if (passphrase.value.length < 16)
        throw Error("Inserisci la passphrase usata per cifrare il backup");
      const envelope = JSON.parse(await selected.text());
      const result = await api("database-backup-verify", {
        revision: ui.snapshot.revision,
        backup: envelope,
        passphrase: passphrase.value,
        externalCopyPathname,
      });
      verifiedEnvelope = envelope;
      verified = true;
      dbReport.textContent =
        "Backup verificato ✓\nDatabase: " +
        result.databaseName +
        "\nRevisione: " +
        result.revision +
        "\nTabelle: " +
        result.tableCount +
        "\nRighe: " +
        result.totalRows +
        "\nContatti da rimuovere: " +
        result.resetPreview.contactsRemoved +
        "\nAmministratori da conservare: " +
        result.resetPreview.adminsRetained +
        "\nAccount conservati: " +
        result.resetPreview.adminsRetainedEmails.join(", ") +
        "\nCorsi da conservare: " +
        result.resetPreview.coursesRetained +
        "\nDocumenti conservati: " +
        result.resetPreview.documentsRetained +
        "\nArchivi conservati: " +
        result.resetPreview.archivesRetained +
        "\nRighe operative da azzerare: " +
        result.resetPreview.totalOperationalRowsRemoved +
        "\n\nOra puoi scrivere AZZERA e avviare il reset.";
      cleanButton.disabled = !canReset || resetConfirmation.value !== "AZZERA";
    },
    fullDb,
  );
  verifyDb.className = "btn-secondary";
  passphrase.oninput = () => {
    verified = false;
    verifiedEnvelope = undefined;
    externalCopyPathname = null;
    cleanButton.disabled = true;
  };
  verifyFile.onchange = () => {
    verified = false;
    verifiedEnvelope = undefined;
    cleanButton.disabled = true;
    dbReport.textContent = "";
  };
  resetConfirmation.oninput = () => {
    cleanButton.disabled = !canReset || !verified || resetConfirmation.value !== "AZZERA";
  };

  if (!ui.snapshot.demo || ui.snapshot.state.recoveryBackup) {
    const recovery = button(
      "Scarica copia prima dell’ultimo ripristino",
      async () => {
        const r = await api("recovery-backup");
        download(r.backup);
      },
      backupActions,
    );
    recovery.className = "btn-secondary";
  }
  if (ui.snapshot.capabilities?.consultation) {
    const note = el(
      "p",
      "Ripristino disattivato durante la consultazione. Per aggiornare la copia usa Importazione e backup.",
      backupSection,
    );
    note.className = "operations-notice";
    return;
  }
  const restoreArea = el("div", undefined, backupSection);
  restoreArea.className = "operations-restore";
  const label = el("label", undefined, restoreArea);
  el("span", "Backup da verificare", label);
  const file = el("input", undefined, label);
  file.type = "file";
  file.accept = ".json";
  const report = el("pre", undefined, restoreArea);
  let envelope, plan;
  const restore = button(
    "Ripristina il backup verificato",
    async () => {
      if (
        !plan ||
        !envelope ||
        !confirm("Ripristinare l’archivio verificato? Una copia dell’archivio attuale verrà conservata.")
      )
        return;
      restore.disabled = true;
      try {
        const before = await api("backup", { revision: ui.snapshot.revision });
        download(before.backup);
        await write("restore", { backup: envelope, token: plan.token });
      } finally {
        restore.disabled = false;
      }
    },
    restoreArea,
  );
  restore.className = "btn-danger";
  restore.disabled = true;
  file.onchange = async () => {
    plan = undefined;
    envelope = undefined;
    restore.disabled = true;
    try {
      const f = file.files[0];
      if (!f) return;
      if (f.size > 23 * 1024 * 1024) throw Error("Backup oltre 23 MB");
      envelope = JSON.parse(await f.text());
      plan = await api("restore-preview", { backup: envelope });
      report.textContent =
        "Creato: " +
        plan.createdAt +
        "\n" +
        Object.entries(plan.counts)
          .map(([k, v]) => (names[k] || k) + ": " + v)
          .join("\n");
      restore.disabled = false;
    } catch (e) {
      report.textContent = e.message;
    }
  };
}

export { renderBetaLab, renderOperations };
