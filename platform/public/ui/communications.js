// Comunicazioni, documenti e stampa tessere.
import { communicationRecipients } from "../actions.js";
import qrcode from "../vendor/qrcode.mjs";
import { ui } from "./state.js";
import { $, button, el, formInput, ref, write } from "./core.js";

function renderComposer() {
  const box = el("article", undefined, $("view"));
  box.className = "comm-panel";
  const head = el("div", undefined, box);
  head.className = "comm-head";
  el("h2", "Nuova comunicazione", head);
  el("p", "Scrivi il messaggio, scegli i destinatari e controlla l’anteprima: vengono create solo bozze, nessuna email parte subito.", head);
  const form = el("form", undefined, box);
  form.className = "comm-form";
  const grid = el("div", undefined, form);
  grid.className = "comm-grid";
  const label = el("label", "Destinatari del corso", grid),
    course = el("select", undefined, label);
  el("option", "Tutti gli utenti", course).value = "";
  for (const c of ui.snapshot.state.courses) {
    const o = el("option", c.nome + " · " + c.sede, course);
    o.value = c.id;
  }
  const tplLabel = el("label", "Modello", grid),
    tpl = el("select", undefined, tplLabel);
  for (const text of ["Messaggio libero", "Avviso lezione", "Promemoria documenti"]) el("option", text, tpl);
  const subject = formInput(form, "Oggetto", "text"),
    message = formInput(form, "Messaggio", "textarea");
  subject.parentElement.className = "comm-field";
  message.parentElement.className = "comm-field";
  subject.maxLength = 180;
  message.maxLength = 8000;
  message.rows = 7;
  subject.placeholder = "Es. Artyou · Avviso sul corso";
  message.placeholder = "Ciao {nome}, …";
  const hint = el("p", undefined, form);
  hint.className = "comm-hint";
  hint.append("Personalizzazione: ");
  el("code", "{nome}", hint);
  hint.append(" e ");
  el("code", "{corso}", hint);
  hint.append(" vengono sostituiti per ogni destinatario.");
  tpl.onchange = () => {
    subject.value =
      tpl.value === "Avviso lezione"
        ? "Artyou · Avviso sul corso"
        : tpl.value === "Promemoria documenti"
          ? "Artyou · Documenti da verificare"
          : "";
    message.value =
      tpl.value === "Avviso lezione"
        ? "Ciao {nome}, ti scriviamo per il corso {corso}. [Inserisci l’avviso]"
        : tpl.value === "Promemoria documenti"
          ? "Ciao {nome}, consulta la sezione Documenti della tua area riservata."
          : "";
  };

  const section = el("div", undefined, form);
  section.className = "comm-recipients";
  const bar = el("div", undefined, section);
  bar.className = "comm-rec-bar";
  const titleWrap = el("div", undefined, bar);
  el("strong", "Destinatari", titleWrap);
  const count = el("span", undefined, titleWrap);
  count.className = "comm-rec-count";
  count.setAttribute("aria-live", "polite");
  const search = el("input", undefined, bar);
  search.type = "search";
  search.placeholder = "Cerca nome o email";
  search.setAttribute("aria-label", "Cerca destinatario");
  search.className = "comm-rec-search";
  const tools = el("div", undefined, bar);
  tools.className = "comm-rec-tools";
  const recipients = el("div", undefined, section);
  recipients.className = "recipient-list";
  let checks = [];
  const updateCount = () => {
    const valid = checks.filter((x) => !x.input.disabled).length,
      selected = checks.filter((x) => x.input.checked).length;
    count.textContent = selected + " selezionati su " + valid + " validi";
  };
  const filter = () => {
    const q = search.value.trim().toLowerCase();
    for (const { u, row } of checks)
      row.hidden = !!q && !((u.nome || "") + " " + (u.email || "")).toLowerCase().includes(q);
  };
  const draw = () => {
    recipients.replaceChildren();
    checks = [];
    for (const u of communicationRecipients(ui.snapshot.state, { corso: course.value })) {
      const row = el("label", undefined, recipients);
      row.className = "comm-rec" + (u.valid ? "" : " is-excluded");
      const input = el("input", undefined, row);
      input.type = "checkbox";
      input.disabled = !u.valid;
      input.onchange = updateCount;
      el("span", u.nome, row).className = "comm-rec-name";
      el("span", u.email || "Email mancante", row).className = "comm-rec-email";
      if (!u.valid) {
        const tag = el("span", "Escluso: email mancante o ambigua", row);
        tag.className = "comm-rec-tag";
      }
      checks.push({ u, input, row });
    }
    if (!checks.length) el("p", "Nessun destinatario per questo corso.", recipients).className = "comm-empty";
    filter();
    updateCount();
  };
  course.onchange = draw;
  search.oninput = filter;
  const selectAll = button(
    "Seleziona tutti i destinatari validi",
    () => {
      checks.forEach(({ input }) => {
        if (!input.disabled) input.checked = true;
      });
      updateCount();
    },
    tools,
  );
  selectAll.type = "button";
  selectAll.className = "comm-btn-ghost";
  const clear = button(
    "Deseleziona",
    () => {
      checks.forEach(({ input }) => (input.checked = false));
      updateCount();
    },
    tools,
  );
  clear.type = "button";
  clear.className = "comm-btn-ghost";
  draw();

  const actions = el("div", undefined, form);
  actions.className = "comm-actions";
  const preview = el("pre", undefined, form);
  preview.className = "comm-preview";
  const showPreview = button(
    "Mostra anteprima",
    () => {
      const selected = checks.filter((x) => x.input.checked);
      preview.textContent = selected.length
        ? selected
            .map(
              ({ u }) =>
                "A: " +
                u.email +
                "\nOggetto: " +
                subject.value +
                "\n" +
                message.value
                  .replaceAll("{nome}", u.nome)
                  .replaceAll("{corso}", ref("courses", course.value) || "Artyou"),
            )
            .join("\n\n")
        : "Seleziona almeno un destinatario per vedere l’anteprima.";
    },
    actions,
  );
  showPreview.type = "button";
  showPreview.className = "comm-btn-secondary";
  const submit = el("button", "Crea bozze per i selezionati", actions);
  submit.type = "submit";
  submit.className = "comm-btn-primary";
  const error = el("p", undefined, form);
  error.className = "comm-error";
  error.setAttribute("role", "alert");
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await write("compose", {
        corso: course.value,
        destinatari: checks.filter((x) => x.input.checked).map((x) => x.u.id),
        oggetto: subject.value,
        testo: message.value,
      });
    } catch (e) {
      error.textContent = e.message;
    }
  };
}

function renderDocuments() {
  const admin = ui.snapshot.actor.ruolo === "Amministratore",
    requirements = ui.snapshot.state.documentRequirements || [],
    docs = ui.snapshot.state.documents || [];
  el(
    "p",
    "Carica PDF, JPEG o PNG fino a 5 MB. I file sono privati; soltanto l’amministratore può verificarli. I requisiti sono configurati dalla scuola.",
    $("view"),
  );
  if (admin) {
    const form = el("form", undefined, $("view")),
      name = formInput(form, "Nuovo documento richiesto", "text"),
      label = el("label", "Obbligatorio", form),
      required = el("input", undefined, label);
    required.type = "checkbox";
    el("button", "Aggiungi requisito", form).type = "submit";
    form.onsubmit = (e) => {
      e.preventDefault();
      write("documents", { action: "requirement", nome: name.value, obbligatorio: required.checked }).catch(
        (e) => ($("status").textContent = e.message),
      );
    };
  }
  for (const req of requirements) {
    const card = el("article", undefined, $("view"));
    el("h2", req.nome + (req.obbligatorio ? " · Obbligatorio" : ""), card);
    const rows = docs.filter((d) => d.requisito === req.id);
    if (!rows.length) el("p", "Nessun documento caricato.", card);
    for (const d of rows) {
      el("p", ref("users", d.utente) + " · " + d.nome + " · " + d.stato, card);
      if (d.note) el("p", d.note, card);
      if (!ui.snapshot.demo) {
        const link = el("a", "Scarica file privato", card);
        link.href = "/api/documents/" + encodeURIComponent(d.id) + "/content";
      }
      if (admin) {
        button("Approva", () => write("documents", { action: "review", id: d.id, stato: "Approvato" }), card);
        const note = el("input", undefined, card);
        note.placeholder = "Motivo della correzione";
        note.setAttribute("aria-label", "Motivo correzione per " + d.nome);
        button(
          "Richiedi correzione",
          () => write("documents", { action: "review", id: d.id, stato: "Da correggere", note: note.value }),
          card,
        );
      }
    }
    const form = el("form", undefined, card);
    let owner;
    if (admin) {
      const label = el("label", "Utente", form);
      owner = el("select", undefined, label);
      for (const u of ui.snapshot.state.users) {
        const o = el("option", u.nome, owner);
        o.value = u.id;
      }
    }
    if (ui.snapshot.demo) {
      button(
        "Simula caricamento documento fittizio",
        () => write("documents/upload", { requisito: req.id, utente: owner?.value || ui.snapshot.actor.id }),
        form,
      );
    } else {
      const label = el("label", "File PDF, JPEG o PNG", form),
        file = el("input", undefined, label);
      file.type = "file";
      file.accept = ".pdf,.jpg,.jpeg,.png";
      file.required = true;
      const error = el("p", undefined, form);
      error.setAttribute("role", "alert");
      const submit = el("button", "Carica documento privato", form);
      submit.type = "submit";
      form.onsubmit = async (e) => {
        e.preventDefault();
        submit.disabled = true;
        try {
          const f = file.files[0];
          if (!f || f.size > 5 * 1024 * 1024) throw Error("File assente o oltre 5 MB");
          const data = new Uint8Array(await f.arrayBuffer());
          let binary = "";
          for (let i = 0; i < data.length; i += 8192)
            binary += String.fromCharCode(...data.subarray(i, i + 8192));
          await write("documents/upload", {
            requisito: req.id,
            utente: owner?.value || ui.snapshot.actor.id,
            nome: f.name,
            mime: f.type,
            base64: btoa(binary),
          });
        } catch (e) {
          error.textContent = e.message;
        } finally {
          submit.disabled = false;
        }
      };
    }
  }
  if (!requirements.length) el("p", "La scuola non ha ancora configurato documenti richiesti.", $("view"));
}

function printCard(card) {
  const user = ui.snapshot.state.users.find((u) => u.id === card.utente),
    campaign = ui.snapshot.state.campaigns.find((c) => c.id === card.campagna);
  if (card.stato !== "Attiva" || !user || !campaign) throw Error("Tessera non stampabile");
  let root = $("print-area");
  if (root) root.remove();
  root = el("section");
  root.id = "print-area";
  el("h1", ui.snapshot.demo ? "ARTYOU · TESSERA DEMO" : "ARTYOU · TESSERA ASSOCIATIVA", root);
  el("h2", user.nome, root);
  el("p", "Numero tessera: " + (card.numero || "Da assegnare"), root);
  el("p", campaign.nome + " · " + campaign.inizio + " – " + campaign.fine, root);
  const qr = qrcode(0, "M");
  qr.addData(JSON.stringify({ tipo: "ARTYOU", tessera: card.id }));
  qr.make();
  const image = document.createElement("div");
  image.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 16, scalable: true });
  image.className = "card-qr";
  root.append(image);
  el(
    "p",
    "QR identificativo. Verificare lo stato della tessera nella piattaforma; il codice non concede accesso.",
    root,
  );
  el("p", "Usa “Salva come PDF” nella finestra di stampa del browser.", root);
  document.body.append(root);
  window.print();
}

export { renderComposer, renderDocuments, printCard };
