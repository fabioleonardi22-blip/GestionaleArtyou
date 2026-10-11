// Caricamento dello stato dal server dopo l'accesso.
import { ui } from "./state.js";
import { $, api } from "./core.js";
import { renderNav } from "./nav.js";
import { render } from "./render.js";

async function load() {
  ui.snapshot = await api("state");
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
  if (ui.snapshot.actor.ruolo === "Amministratore" && ui.section === "overview") ui.section = "users";
  // Dopo il login il docente entra direttamente in "Corsi" (gestione del corso), non in Panoramica.
  // Solo al primo caricamento: se poi apre Panoramica dal menu, ci resta.
  if (!ui.landed && ui.snapshot.actor.ruolo === "Docente" && ui.section === "overview") {
    ui.section = "courses";
    ui.teacherAutoOpen = true;
    history.replaceState(null, "", location.pathname + location.search + "#courses");
  }
  ui.landed = true;
  render();
}

export { load };
