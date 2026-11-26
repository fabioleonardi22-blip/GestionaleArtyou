// Tesserati e campagne.
import { membershipSummary } from "../memberships.js";
import { ui } from "./state.js";
import { printCard } from "./communications.js";
import { $, api, button, el, money, ref, write } from "./core.js";
import { editor } from "./editor.js";
import { render } from "./render.js";

function renderMemberships() {
  const date = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" }),
    admin = ui.snapshot.actor.ruolo === "Amministratore";
  button(
    "Verifica numero o QR",
    () => {
      ui.section = "cardCheck";
      render();
    },
    $("toolbar"),
  );
  if (admin) button("Aggiungi tessera storica", () => editor("memberships", {}), $("toolbar"));
  el(
    "p",
    "Le nuove richieste conservano la quota della campagna. Il pagamento non attiva automaticamente la tessera: serve la verifica amministrativa. Le tessere importate non producono incassi presunti.",
    $("view"),
  );
  const search = el("input", undefined, $("toolbar"));
  search.type = "search";
  search.placeholder = "Nome, cognome, email o numero tessera";
  search.setAttribute("aria-label", "Cerca tesserati");
  const membershipGrid = el("div", undefined, $("view"));
  membershipGrid.className = "membership-grid";
  const searchCount = el("p", undefined, $("view"));
  searchCount.setAttribute("role", "status");
  const normalizeSearch = (value) =>
    String(value ?? "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLocaleLowerCase("it")
      .trim();
  const applySearch = () => {
    const words = normalizeSearch(search.value).split(/\s+/).filter(Boolean);
    let count = 0;
    for (const card of membershipGrid.children) {
      const match = words.every((word) =>
        normalizeSearch(card.dataset.searchText || card.textContent).includes(word),
      );
      card.hidden = !match;
      if (match) count++;
    }
    searchCount.textContent = count
      ? count + " schede trovate"
      : "Nessun risultato. Prova un altro nome o numero tessera.";
  };
  button("Cerca", applySearch, $("toolbar"));
  button(
    "Azzera ricerca",
    () => {
      search.value = "";
      applySearch();
      search.focus();
    },
    $("toolbar"),
  );
  search.oninput = applySearch;
  search.onkeydown = (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      applySearch();
    }
  };
  for (const card of ui.snapshot.state.memberships) {
    const report = membershipSummary(ui.snapshot.state, card, date),
      campaign = ui.snapshot.state.campaigns.find((c) => c.id === card.campagna),
      root = el("article", undefined, membershipGrid);
    root.className = "membership-card";
    root.dataset.cardStatus = card.stato;
    const user = ui.snapshot.state.users.find((u) => u.id === card.utente);
    root.dataset.searchText = [user?.nome, user?.email, card.numero, campaign?.nome, card.stato]
      .filter(Boolean)
      .join(" ");
    el("h2", ref("users", card.utente) + " · " + (card.numero || "Numero da assegnare"), root);
    el("p", (campaign?.nome || "Campagna da verificare") + " · " + card.stato, root);
    el("p", "Validità: " + (campaign?.inizio || "—") + " – " + (campaign?.fine || "—"), root);
    el(
      "p",
      report.available
        ? "Quota " +
            money(report.quota) +
            " · Pagato " +
            money(report.paid) +
            " · Residuo " +
            money(report.remaining) +
            (report.credit ? " · Eccedenza " + money(report.credit) : "")
        : report.reason,
      root,
    );
    for (const payment of (ui.snapshot.state.membershipPayments || []).filter((p) => p.tessera === card.id))
      el("p", payment.data + " · " + payment.metodo + " · " + money(Math.round(payment.importo * 100)), root);
    if (card.stato === "Attiva")
      button("Stampa tessera " + card.numero + " / salva PDF", () => printCard(card), root);
    if (admin && card.quota === undefined)
      button("Verifica/modifica tessera storica", () => editor("memberships", card), root);
    if (!admin && card.stato === "In attesa" && report.available && report.remaining > 0) {
      button(
        ui.snapshot.demo ? "Simula saldo tessera · nessun addebito" : "Paga quota tessera · Carta",
        async () => {
          if (ui.snapshot.demo) {
            await write("offline-payment", { tessera: card.id });
            return;
          }
          const r = await api("membership-checkout", { tessera: card.id, revision: ui.snapshot.revision });
          location.assign(r.result.url);
        },
        root,
      );
      if (!ui.snapshot.demo)
        button(
          "Paga quota tessera · PayPal",
          async () => {
            const r = await api("paypal-checkout", { kind: "membership", tessera: card.id, revision: ui.snapshot.revision });
            location.assign(r.result.approvalUrl);
          },
          root,
        );
    }
    if (admin && card.quota !== undefined) {
      if (report.available && report.remaining > 0) {
        const form = el("form", undefined, root),
          label = el("label", "Pagamento manuale · " + money(report.remaining), form),
          method = el("select", undefined, label);
        ["Contanti", "Bonifico"].forEach((v) => el("option", v, method));
        el("button", "Registra quota ricevuta", form).type = "submit";
        form.onsubmit = (event) => {
          event.preventDefault();
          write("card-action", {
            action: "payment",
            id: card.id,
            importo: report.remaining / 100,
            metodo: method.value,
          }).catch((e) => ($("status").textContent = e.message));
        };
      }
      if (card.stato !== "Attiva") {
        const form = el("form", undefined, root),
          label = el("label", "Numero tessera da assegnare", form),
          number = el("input", undefined, label);
        number.required = true;
        number.maxLength = 80;
        number.value = card.numero || "";
        const activate = el("button", "Verifica e attiva tessera", form);
        activate.type = "submit";
        activate.disabled = !report.settled;
        form.onsubmit = (event) => {
          event.preventDefault();
          write("card-action", { action: "activate", id: card.id, numero: number.value }).catch(
            (e) => ($("status").textContent = e.message),
          );
        };
      }
    }
    if (admin && card.stato === "Attiva")
      button(
        "Sospendi tessera",
        () => {
          if (confirm("Sospendere questa tessera conservando pagamenti e storico?"))
            return write("card-action", { action: "suspend", id: card.id });
        },
        root,
      ).classList.add("membership-suspend");
  }
  if (!admin)
    for (const c of ui.snapshot.state.campaigns.filter((c) => c.stato === "Pubblicata")) {
      const root = el("article", undefined, membershipGrid);
      root.className = "membership-card membership-campaign-card";
      el("h2", c.nome, root);
      el("p", c.inizio + " – " + c.fine + " · " + c.importo + " €", root);
      const request = button("Richiedi tessera", () => write("membership", { campagna: c.id }), root);
      request.disabled =
        ui.snapshot.state.memberships.some(
          (m) => m.utente === ui.snapshot.actor.id && m.campagna === c.id,
        ) ||
        date < c.inizio ||
        date > c.fine ||
        c.importo == null;
    }
  applySearch();
}

export { renderMemberships };
