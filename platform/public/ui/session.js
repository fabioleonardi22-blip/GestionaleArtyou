// Caricamento dello stato dal server dopo l'accesso.
import { ui } from "./state.js";
import { $, api } from "./core.js";
import { renderNav } from "./nav.js";
import { render } from "./render.js";

async function load() {
  ui.snapshot = await api("state");
  $("consultation-notice").hidden =
    Boolean(ui.snapshot.demo) || ui.snapshot.capabilities?.consultation === false;
  $("login").hidden = true;
  $("workspace").hidden = false;
  $("logout").hidden = false;
  $("identity").textContent = ui.snapshot.actor.nome + " · " + ui.snapshot.actor.ruolo;
  renderNav();
  if (ui.snapshot.actor.ruolo === "Amministratore" && ui.section === "overview") ui.section = "users";
  render();
}

export { load };
