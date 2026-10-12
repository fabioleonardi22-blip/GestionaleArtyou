// Live: le operazioni economiche in tempo reale, dalla più recente.
// Mostra ogni incasso, spesa, compenso, rimborso e altro movimento appena registrato da chiunque
// (amministrazione o docenti), con la voce del rendiconto in cui finisce.
// Mentre la pagina è aperta il gestionale controlla le novità ogni 15 secondi.
import { VOCE_LABEL, cashMovements, rendiconto } from "../rendiconto.js";
import { ui } from "./state.js";
import { $, el, money } from "./core.js";
import { financeIcon, financeStat } from "./finance.js";
import { render } from "./render.js";
import { refresh } from "./session.js";

const LIVE_INTERVAL = 15000;
const FILTERS = [
  ["all", "Tutte"],
  ["in", "Entrate"],
  ["out", "Uscite"],
  ["move", "Giroconti"],
];
const SOURCE_LABEL = {
  payments: "Quota corso",
  membershipPayments: "Tessera",
  expenses: "Spesa",
  transfers: "Compenso",
  refunds: "Rimborso",
  otherMovements: "Altro movimento",
  ledger: "InfinityMundi",
};
const dayOf = (iso) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
const timeOf = (iso) =>
  new Date(iso).toLocaleTimeString("it-IT", { timeZone: "Europe/Rome", hour: "2-digit", minute: "2-digit" });
const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });

let timer = null;
const seen = new Set();
let firstPaint = true;

// Momento di registrazione: dal registro delle modifiche se c'è, altrimenti dal record o dalla data.
function registrationTimes(state) {
  const times = new Map();
  for (const a of state.audit || []) {
    if (a?.azione !== "creazione" || !a.tipo || !a.id || !a.data) continue;
    const key = a.tipo + ":" + a.id;
    if (!times.has(key)) times.set(key, a.data);
  }
  return times;
}

export function liveFeed(state) {
  const times = registrationTimes(state);
  const records = new Map();
  for (const kind of ["payments", "membershipPayments", "expenses", "transfers", "refunds", "otherMovements"])
    for (const r of state[kind] || []) records.set(kind + ":" + r.id, r);
  return cashMovements(state)
    .rows.map((r) => {
      const rec = records.get(r.key) || {};
      const at = times.get(r.key) || rec.registratoIl || rec.creazione || rec.createdAt || null;
      return { ...r, at, sortKey: at || r.data + "T00:00:00" };
    })
    .sort((a, b) => b.sortKey.localeCompare(a.sortKey));
}

function ensureTimer() {
  if (timer) return;
  timer = setInterval(() => {
    if (ui.section !== "live") {
      clearInterval(timer);
      timer = null;
      return;
    }
    if (document.visibilityState !== "visible") return;
    refresh()
      .then(() => {
        const stamp = $("live-stamp");
        if (stamp) stamp.textContent = "Ultimo controllo " + new Date().toLocaleTimeString("it-IT");
      })
      .catch(() => {});
  }, LIVE_INTERVAL);
}

function renderLive() {
  ensureTimer();
  const state = ui.snapshot.state;
  const feed = liveFeed(state);
  const root = el("div", undefined, $("view"));
  root.className = "finance-page live-page";

  const top = el("div", undefined, root);
  top.className = "finance-heading";
  financeIcon("balance", top);
  const title = el("div", undefined, top);
  const h = el("h2", undefined, title);
  el("span", "", h).className = "live-dot";
  h.append("Live operazioni");
  el(
    "p",
    "Ogni incasso e ogni spesa appena registrati, da chiunque. Si aggiorna da solo mentre la pagina è aperta.",
    title,
  );
  const stamp = el("p", "Ultimo controllo " + new Date().toLocaleTimeString("it-IT"), title);
  stamp.id = "live-stamp";
  stamp.className = "live-stamp";

  const day = today();
  const ofDay = feed.filter((r) => r.data === day);
  const year = Number(day.slice(0, 4));
  const now = rendiconto(state, year).current.closing;
  const stats = el("div", undefined, root);
  stats.className = "finance-stats";
  const sum = (rows, dir) => rows.filter((r) => r.direction === dir).reduce((n, r) => n + r.amount, 0);
  financeStat(stats, "Entrate di oggi", money(sum(ofDay, "in")), "green", "income");
  financeStat(stats, "Uscite di oggi", money(sum(ofDay, "out")), "red", "expense");
  financeStat(stats, "Cassa", money(now.cassa), "blue", "card");
  financeStat(stats, "Banca", money(now.banca), "purple", "balance");

  const chips = el("div", undefined, root);
  chips.className = "live-filters";
  chips.setAttribute("role", "group");
  chips.setAttribute("aria-label", "Filtra operazioni");
  const filter = ui.liveFilter || "all";
  for (const [key, label] of FILTERS) {
    const b = el("button", label, chips);
    b.type = "button";
    b.className = "live-chip" + (filter === key ? " active" : "");
    b.setAttribute("aria-pressed", String(filter === key));
    b.onclick = () => {
      ui.liveFilter = key;
      render();
    };
  }

  const shown = feed.filter((r) => filter === "all" || r.direction === filter).slice(0, 150);
  const list = el("ol", undefined, root);
  list.className = "live-feed";
  list.setAttribute("aria-live", "polite");
  if (!shown.length) el("li", "Nessuna operazione registrata.", list).className = "live-empty";
  let lastDay = "";
  for (const r of shown) {
    const d = r.at ? dayOf(r.at) : r.data;
    if (d !== lastDay) {
      lastDay = d;
      const yesterday = new Date(Date.now() - 864e5).toLocaleDateString("sv-SE", { timeZone: "Europe/Rome" });
      el(
        "li",
        d === day
          ? "Oggi"
          : d === yesterday
            ? "Ieri"
            : new Date(d + "T12:00:00").toLocaleDateString("it-IT", {
                weekday: "long",
                day: "numeric",
                month: "long",
                year: "numeric",
              }),
        list,
      ).className = "live-day";
    }
    const li = el("li", undefined, list);
    li.className = "live-item " + r.direction + (!firstPaint && !seen.has(r.key) ? " fresh" : "");
    seen.add(r.key);
    el("span", r.at ? timeOf(r.at) : "—", li).className = "live-time";
    const icon = el("span", undefined, li);
    icon.className = "live-icon";
    financeIcon(r.direction === "in" ? "income" : r.direction === "out" ? "expense" : "card", icon);
    const text = el("div", undefined, li);
    text.className = "live-text";
    el("strong", r.description || SOURCE_LABEL[r.source], text);
    const meta = [
      SOURCE_LABEL[r.source],
      r.who,
      r.direction === "move" ? r.account + " → " + r.to : r.account + (r.method ? " · " + r.method : ""),
      r.at && r.data !== dayOf(r.at) ? "data movimento " + r.data : "",
      r.registeredBy ? "registrato da " + r.registeredBy : "",
    ].filter(Boolean);
    el("small", meta.join(" · "), text);
    if (r.voce) el("span", VOCE_LABEL[r.voce], text).className = "live-voce";
    el(
      "span",
      (r.direction === "out" ? "− " : r.direction === "in" ? "+ " : "") + money(r.amount),
      li,
    ).className = "live-amount";
  }
  for (const r of feed) seen.add(r.key);
  if (feed.length > shown.length && filter === "all")
    el("p", "Mostrate le ultime 150 operazioni.", root).className = "finance-caption";
  firstPaint = false;
}

export { renderLive };
