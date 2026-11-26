// Caricamento dello stato dal server dopo l'accesso.
import { ui } from "./state.js";
import { $, api } from "./core.js";
import { renderNav } from "./nav.js";
import { render } from "./render.js";

async function load() {
  ui.snapshot = await api("state");
  // First authenticated bootstrap is promoted to one permanent dual-role profile.
  // The endpoint accepts only the configured bootstrap email and only while the registry is empty.
  if (ui.snapshot.actor.id === "bootstrap") {
    await api("bootstrap-profile", { revision: ui.snapshot.revision });
    ui.snapshot = await api("state");
  }
  lastLoad = Date.now();
  if (ui.activeRole && ui.snapshot.actor.ruolo !== ui.activeRole) {
    ui.snapshot = undefined;
    throw Error("Questa area non è consentita per il tuo account. Scegli l’area corretta.");
  }
  $("consultation-notice").hidden =
    Boolean(ui.snapshot.demo) || ui.snapshot.capabilities?.consultation === false;
  $("login").hidden = true;
  $("workspace").hidden = false;
  $("logout").hidden = false;
  $("identity").textContent = ui.snapshot.actor.nome + " · " + ui.snapshot.actor.ruolo;
  renderNav();
  // Dopo il login (o il cambio di vista) amministratore e docente entrano direttamente in "Corsi".
  // Solo al primo caricamento: se poi aprono un'altra sezione dal menu, ci restano.
  const role = ui.snapshot.actor.ruolo;
  if (!ui.landed && (role === "Amministratore" || role === "Docente") && ui.section === "overview") {
    ui.section = "courses";
    if (role === "Docente") ui.teacherAutoOpen = true;
    history.replaceState(null, "", location.pathname + location.search + "#courses");
  }
  if (role === "Amministratore" && ui.section === "overview") ui.section = "users";
  ui.landed = true;
  render();
}

// Aggiornamento dei dati senza ricaricare la pagina: un pagamento registrato da un altro utente
// compare entro un minuto, e subito quando si cambia sezione o si torna sulla scheda del browser.
// Non interrompe chi sta compilando: salta se è aperta una finestra o un campo ha il focus.
let lastLoad = 0;
async function refresh({ force = false } = {}) {
  if (!ui.snapshot) return;
  const active = document.activeElement;
  const busy =
    $("detail")?.open ||
    (active && active !== document.body && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName));
  if (busy && !force) return;
  if (!force && Date.now() - lastLoad < 5000) return;
  lastLoad = Date.now();
  const before = ui.snapshot.revision;
  ui.snapshot = await api("state");
  if (force || ui.snapshot.revision !== before) render();
}
function startAutoRefresh() {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refresh().catch(() => {});
  });
  setInterval(() => {
    if (document.visibilityState === "visible") refresh().catch(() => {});
  }, 60000);
}

export { load, refresh, startAutoRefresh };
