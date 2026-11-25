import { createDemoEngine, demoRoles } from "./demo-engine.js";
const key = "artyou-preview-offline-v4";
let saved;
try {
  saved = JSON.parse(localStorage.getItem(key) || "null");
} catch {
  /* Storage may be unavailable in local file viewers. */
}
let engine = createDemoEngine(saved?.state, saved?.revision);
let role = "Amministratore";
try {
  role = sessionStorage.getItem(key + "-role") || role;
} catch {}
if (!demoRoles[role]) role = "Amministratore";
const banner = document.createElement("aside");
banner.className = "demo-banner";
banner.setAttribute("aria-label", "Controlli preview");
const text = document.createElement("p");
text.textContent = "OFFLINE · Dati fittizi · Nessuna email o pagamento reale";
banner.append(text);
const label = document.createElement("label");
label.textContent = "Esplora come ";
const select = document.createElement("select");
select.setAttribute("aria-label", "Ruolo della preview");
for (const value of Object.keys(demoRoles)) {
  const o = document.createElement("option");
  o.value = value;
  o.textContent = value === "Membro" ? "Allievo" : value;
  select.append(o);
}
select.value = role;
label.append(select);
banner.append(label);
select.onchange = () => {
  role = select.value;
  try {
    sessionStorage.setItem(key + "-role", role);
  } catch {}
  window.dispatchEvent(new Event("artyou-demo-role"));
};
const reset = document.createElement("button");
reset.type = "button";
reset.textContent = "Ripristina dati demo";
reset.onclick = () => {
  if (!confirm("Ripristinare soltanto i dati fittizi di questa preview?")) return;
  engine = createDemoEngine();
  try {
    localStorage.removeItem(key);
  } catch {}
  window.dispatchEvent(new Event("artyou-demo-role"));
};
banner.append(reset);
const routes = document.createElement("div");
routes.className = "demo-routes";
routes.setAttribute("aria-label", "Percorsi rapidi");
for (const [title, targetRole, targetSection] of [
  ["Gestisci la scuola", "Amministratore", "users"],
  ["Prova lezioni e presenze", "Docente", "attendance"],
  ["Prova iscrizioni e quote", "Membro", "courses"],
]) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = title;
  b.onclick = () => {
    role = targetRole;
    select.value = role;
    try {
      sessionStorage.setItem(key + "-role", role);
    } catch {}
    window.dispatchEvent(new CustomEvent("artyou-demo-role", { detail: { section: targetSection } }));
  };
  routes.append(b);
}
banner.append(routes);
document.querySelector("header").after(banner);
const storageWarning = () => {
  text.textContent =
    "OFFLINE · Dati fittizi · Salvataggio nel browser non disponibile: scarica il backup prima di chiudere.";
};
try {
  localStorage.setItem(key + "-test", "1");
  localStorage.removeItem(key + "-test");
} catch {
  storageWarning();
}
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === "string" ? input : input.url, location.href);
  if (!url.pathname.startsWith("/api/")) throw Error("Versione offline: connessioni esterne disattivate");
  try {
    const body = init.body ? JSON.parse(init.body) : undefined;
    const result = engine.perform(url.pathname.slice(5), body, role);
    if (body && url.pathname !== "/api/auth/sign-out") {
      try {
        localStorage.setItem(key, JSON.stringify(engine.exportState()));
      } catch {
        storageWarning();
      }
    }
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
};
await import("./app.js");
