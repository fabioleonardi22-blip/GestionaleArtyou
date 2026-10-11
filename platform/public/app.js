// Avvio dell'area riservata: collega i moduli dell'interfaccia (cartella ui/) agli elementi della pagina.
import { consultationMessage } from "./consultation.js";
import { ui } from "./ui/state.js";
import { $, api, el, labelScrollRegions, resetToken } from "./ui/core.js";
import { names, renderNav } from "./ui/nav.js";
import { applyConsultationControls, render } from "./ui/render.js";
import { load } from "./ui/session.js";

if ($("activation-form"))
  $("activation-form").onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const st = $("activation-status");
    st.textContent = "Verifica in corso…";
    try {
      if (f.get("newPassword") !== f.get("confirmPassword"))
        throw new Error("Le due password non coincidono");
      await api("redeem-activation", {
        email: f.get("email"),
        code: f.get("code"),
        newPassword: f.get("newPassword"),
        confirmPassword: f.get("confirmPassword"),
      });
      st.textContent = "Account attivato: accedi con la password che hai appena scelto.";
      e.currentTarget.reset();
    } catch (err) {
      st.textContent = err.message || "Codice non valido o scaduto";
    }
  };

$("auth-form").onsubmit = async (e) => {
  e.preventDefault();
  const f = new FormData(e.currentTarget);
  try {
    if (resetToken) {
      await api("auth/reset-password", { token: resetToken, newPassword: f.get("password") });
      $("auth-status").textContent =
        "Password aggiornata. Riapri la pagina senza il link di recupero e accedi.";
      return;
    }
    await api(ui.signup ? "auth/sign-up/email" : "auth/sign-in/email", {
      email: f.get("email"),
      password: f.get("password"),
      ...(ui.signup ? { name: f.get("name") } : {}),
      callbackURL: location.origin,
    });
    if (ui.signup) {
      if (ui.betaEnvironment) {
        ui.signup = false;
        $("name-label").hidden = true;
        $("auth-form").querySelector("button").textContent = "Accedi";
        $("register").textContent = "Crea accesso";
        await load();
        return;
      }
      $("auth-status").textContent = ui.emailDelivery
        ? "Controlla l’email per verificare l’account."
        : "Account creato. Accesso in attesa di verifica: gli invii email sono sospesi. Contatta l’amministratore per completare l’attivazione.";
      ui.signup = false;
      $("name-label").hidden = true;
      $("auth-form").querySelector("button").textContent = "Accedi";
      $("register").textContent = "Crea accesso";
      $("auth-form").elements.password.value = "";
    } else await load();
  } catch (err) {
    $("auth-status").textContent =
      err.message === "Invalid email or password"
        ? "Email o password non valide. Usa le credenziali create per questa piattaforma."
        : err.message;
  }
};

$("register").onclick = () => {
  ui.signup = !ui.signup;
  $("name-label").hidden = !ui.signup;
  $("auth-form").querySelector("button").textContent = ui.signup ? "Crea accesso" : "Accedi";
  $("register").textContent = ui.signup ? "Torna al login" : "Crea accesso";
};

$("reset").onclick = async () => {
  if (!ui.emailDelivery) {
    $("auth-status").textContent = "Recupero password sospeso: gli invii email sono disattivati.";
    return;
  }
  try {
    const email = $("auth-form").elements.email.value;
    await api("auth/request-password-reset", { email, redirectTo: location.origin + "/" });
    $("auth-status").textContent = "Se l’account esiste, riceverai le istruzioni.";
  } catch (e) {
    $("auth-status").textContent = e.message;
  }
};

api("access-settings")
  .then((settings) => {
    ui.emailDelivery = settings.emailEnabled === true;
    ui.betaEnvironment = settings.beta === true;
    $("consultation-notice").hidden = settings.consultation !== true;
    $("reset").disabled = !ui.emailDelivery;
    $("register").disabled = false;
    if (ui.betaEnvironment) {
      $("auth-notice").textContent =
        "Beta operativa: puoi creare un account e accedere subito. Email e pagamenti reali sono disattivati.";
      $("register").title = "Crea account Beta";
    } else if (!ui.emailDelivery) {
      $("auth-notice").textContent =
        "Puoi creare il tuo account. Gli invii email sono sospesi: l’accesso resterà in attesa di verifica e il recupero password non è disponibile.";
      $("register").title = "Crea un account in attesa di verifica";
    }
  })
  .catch(() => {});

$("logout").onclick = async () => {
  await api("auth/sign-out", {});
  location.reload();
};

$("close").onclick = () => $("detail").close();

window.addEventListener("hashchange", () => {
  const next = location.hash.slice(1) || "overview";
  if (ui.snapshot && names[next] && next !== ui.section) {
    ui.section = next;
    render();
  }
});

window.addEventListener("artyou-demo-role", (event) => {
  if (!ui.snapshot?.demo) return;
  ui.section = event.detail?.section || "overview";
  if ($("detail").open) $("detail").close();
  $("status").textContent = "";
  load()
    .then(() => {
      history.replaceState(null, "", "#" + ui.section);
    })
    .catch((e) => ($("status").textContent = e.message));
});

window.addEventListener("hashchange", () => {
  if (!ui.snapshot) return;
  const target = location.hash.slice(1);
  if (!target || target === ui.section) return;
  ui.section = target;
  renderNav();
  render();
});

if (resetToken) {
  $("login").querySelector("h1").textContent = "Imposta una nuova password";
  const email = $("auth-form").elements.email;
  email.required = false;
  email.closest("label").hidden = true;
  $("auth-form").elements.password.autocomplete = "new-password";
  $("auth-form").querySelector("button").textContent = "Salva nuova password";
  $("register").hidden = true;
  $("reset").hidden = true;
} else load().catch((e) => ($("auth-status").textContent = e.message));

const consultationNotice = el("aside", consultationMessage);

consultationNotice.id = "consultation-notice";

consultationNotice.hidden = true;

consultationNotice.className = "consultation-notice";

consultationNotice.setAttribute("role", "note");

$("workspace").before(consultationNotice);

const consultationObserver = new MutationObserver(applyConsultationControls);

for (const root of [$("view"), $("toolbar"), $("detail-body")])
  consultationObserver.observe(root, { childList: true, subtree: true });

new MutationObserver(() => labelScrollRegions()).observe(document.body, { childList: true, subtree: true });

labelScrollRegions();
