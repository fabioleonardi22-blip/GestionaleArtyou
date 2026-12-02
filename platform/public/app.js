// Avvio dell'area riservata: collega i moduli dell'interfaccia (cartella ui/) agli elementi della pagina.
import { consultationMessage } from "./consultation.js";
import { ui } from "./ui/state.js";
import { $, api, el, labelScrollRegions, resetToken } from "./ui/core.js";
import { names, renderNav } from "./ui/nav.js";
import { applyConsultationControls, render } from "./ui/render.js";
import { load, refresh, startAutoRefresh } from "./ui/session.js";


const requestedArea = new URLSearchParams(location.search).get("area");
const areaRoles = {amministratore:"Amministratore",docenti:"Docente",allievi:"Membro"};
if (areaRoles[requestedArea]) ui.activeRole = areaRoles[requestedArea];
$("access-area").value = requestedArea in areaRoles ? requestedArea : "";
$("access-area").onchange = () => {
  const area = $("access-area").value;
  if (area === "piano-operativo") { location.href = "https://artyoubeta2691001.vercel.app/calendario-docenti/?accedi"; return; }
  ui.activeRole = areaRoles[area] || "";
  const url = new URL(location.href);
  if (area) url.searchParams.set("area", area); else url.searchParams.delete("area");
  history.replaceState(null,"",url.pathname+url.search+url.hash);
};

const passwordConfirmLabel = document.createElement("label");
passwordConfirmLabel.id = "password-confirm-label";
passwordConfirmLabel.append("Conferma password");
const passwordConfirmInput = document.createElement("input");
passwordConfirmInput.name = "passwordConfirm";
passwordConfirmInput.type = "password";
passwordConfirmInput.autocomplete = "new-password";
passwordConfirmInput.minLength = 12;
passwordConfirmLabel.append(passwordConfirmInput);
$("auth-form").elements.password.closest("label").after(passwordConfirmLabel);
let registrationReady = false, photoReleaseReady = false, registrationCoursesReady = false;
function syncPasswordConfirmation() {
  document.querySelectorAll("#registration-fields input, #registration-fields select").forEach(field => {
    field.disabled = !ui.signup;
    field.required = ui.signup && field.dataset.required === "true";
  });
  const courseField = $("registration-course");
  courseField.disabled = !ui.signup || !registrationCoursesReady || courseField.options.length < 2;
  courseField.required = ui.signup;
  $("registration-fields").hidden = !ui.signup;
  const emailLabel = $("auth-form").elements.email.closest("label");
  const passwordLabel = $("auth-form").elements.password.closest("label");
  if (ui.signup) {
    const grid = document.querySelector(".registration-grid");
    grid.children[1].after(emailLabel);
    grid.after(passwordLabel);
    passwordLabel.after(passwordConfirmLabel);
  } else {
    $("registration-fields").after(emailLabel);
    emailLabel.after(passwordLabel);
    passwordLabel.after(passwordConfirmLabel);
  }
  const photoField = $("auth-form").elements.photo;
  photoField.disabled = !ui.signup || !photoReleaseReady;
  if (!photoReleaseReady) photoField.checked = false;
  $("auth-form").querySelector('button[type="submit"]').disabled = ui.signup && (!registrationReady || !registrationCoursesReady || !$("registration-course").value);
  $("auth-form").elements.email.disabled = false;
  $("auth-form").elements.email.required = !resetToken;
  $("auth-form").elements.password.disabled = false;
  $("auth-form").elements.password.required = true;
  $("name-label").hidden = true;
  $("name-label").querySelector("input").disabled = true;
  $("login").querySelector("h1").textContent = resetToken ? "Imposta una nuova password" : ui.signup ? "Registrazione" : "Accedi ad Artyou";

  const enabled = Boolean(resetToken || ui.signup);
  passwordConfirmLabel.hidden = !enabled;
  passwordConfirmInput.disabled = !enabled;
  passwordConfirmInput.required = enabled;
  if (!enabled) passwordConfirmInput.value = "";
  $("auth-form").elements.password.autocomplete = enabled ? "new-password" : "current-password";
}
syncPasswordConfirmation();

function authFeedback(message, kind = "info") {
  const status = $("auth-status");
  status.textContent = message;
  status.setAttribute("role", kind === "error" ? "alert" : "status");
  status.style.cssText = "padding:14px 16px;border:1px solid;border-radius:12px;font-weight:600;";
  status.style.background = kind === "error" ? "#fff1f0" : kind === "success" ? "#eaf7ee" : "#edf5ff";
  status.style.color = kind === "error" ? "#a12622" : kind === "success" ? "#17643a" : "#174f85";
  status.scrollIntoView({ block: "nearest" });
}
function showAuthNextStep(label) {
  let link = $("auth-next-step");
  if (!link) {
    link = document.createElement("a");
    link.id = "auth-next-step";
    link.href = location.pathname;
    link.style.cssText = "display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:12px 22px;margin:12px 0;border-radius:12px;background:#17643a;color:#fff;text-decoration:none;font-weight:700;";
    $("auth-status").after(link);
  }
  link.textContent = label;
}

const activationBox = $("activation-box");
if (activationBox) {
  activationBox.style.cssText = "margin:16px 0;padding:14px 16px;border:1px solid #9dc7e8;border-radius:12px;background:#edf6ff;color:#174f85;";
  const summary = activationBox.querySelector("summary");
  summary.style.cssText = "font-weight:700;font-size:17px;cursor:pointer;min-height:28px;";
  summary.textContent = "Ho ricevuto un codice di attivazione";
}

if ($("activation-form"))
  $("activation-form").onsubmit = async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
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
      form.reset();
    } catch (err) {
      st.textContent = err.message || "Codice non valido o scaduto";
    }
  };

$("auth-form").onsubmit = async (e) => {
  e.preventDefault();
  const f = new FormData(e.currentTarget);
  if (!ui.signup && !resetToken && !ui.activeRole) {
    authFeedback("Scegli l'area di accesso.", "error"); $("access-area").focus(); return;
  }
  if ((resetToken || ui.signup) && f.get("password") !== f.get("passwordConfirm")) {
    authFeedback("Le password non coincidono. Riscrivile uguali per confermare.", "error");
    passwordConfirmInput.focus();
    return;
  }
  const submit = e.currentTarget.querySelector('button[type="submit"]');
  const submitText = submit.textContent;
  submit.disabled = true;
  if (resetToken) {
    submit.textContent = "Salvataggio in corso…";
    authFeedback("Salvataggio della nuova password in corso…");
  }
  try {
    if (resetToken) {
      await api("auth/reset-password", { token: resetToken, newPassword: f.get("password") });
      authFeedback("✓ Password aggiornata con successo. Ora puoi accedere con la nuova password.", "success");
      $("auth-form").hidden = true;
      showAuthNextStep("Torna al login");
      history.replaceState(null, "", location.pathname);
      return;
    }
    await api(ui.signup ? "register" : "auth/sign-in/email", {
      email: f.get("email"),
      password: f.get("password"),
      ...(ui.signup ? {
        firstName:f.get("firstName"),lastName:f.get("lastName"),phone:f.get("phone"),
        secondaryPhone:f.get("secondaryPhone"),size:f.get("size"),year:f.get("year"),courseId:f.get("courseId"),
        passwordConfirm:f.get("passwordConfirm"),regulations:f.has("regulations"),
        privacy:f.has("privacy"),photo:f.has("photo")
      } : {}),
      callbackURL: location.origin,
    });
    if (ui.signup) {
      if (ui.betaEnvironment && !ui.emailDelivery) {
        ui.signup = false;
      syncPasswordConfirmation();
        $("name-label").hidden = true;
        $("auth-form").querySelector("button").textContent = "Accedi";
        $("register").textContent = "Registrati";
        await load();
        return;
      }
      $("auth-status").textContent = ui.emailDelivery
        ? "Ti abbiamo inviato un’email: apri il link per attivare l’account, poi accedi."
        : "Account creato. Accesso in attesa di verifica: gli invii email sono sospesi. Contatta l’amministratore per completare l’attivazione.";
      ui.signup = false;
      syncPasswordConfirmation();
      $("name-label").hidden = true;
      $("auth-form").querySelector("button").textContent = "Accedi";
      $("register").textContent = "Registrati";
      $("auth-form").elements.password.value = "";
    } else await load();
  } catch (err) {
    authFeedback(
      err.message === "Invalid email or password"
        ? "Email o password non valide. Usa le credenziali create per questa piattaforma."
        : err.message === "Invalid token"
          ? "Password non aggiornata: il link di recupero non è valido o è scaduto. Richiedi un nuovo link e apri l’email più recente."
          : err.message || "Salvataggio non riuscito. Riprova.",
      "error",
    );
    if (resetToken && err.message === "Invalid token") showAuthNextStep("Torna al login e richiedi un nuovo link");
  } finally {
    submit.disabled = false;
    submit.textContent = submitText;
  }
};

$("register").onclick = () => {
  ui.signup = !ui.signup;
  syncPasswordConfirmation();
  $("name-label").hidden = true;
  $("auth-form").querySelector("button").textContent = ui.signup ? "Registrati" : "Accedi";
  $("register").textContent = ui.signup ? "Torna al login" : "Registrati";
};

// Link diretto alla registrazione (es. footer del sito: /?registrazione)
if (!resetToken && new URLSearchParams(location.search).has("registrazione") && !ui.signup) $("register").click();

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

api("registration-courses")
  .then(({ courses }) => {
    const select = $("registration-course");
    select.replaceChildren(new Option("Scegli il tuo corso", ""));
    for (const course of courses || []) {
      const details = [course.nome, course.sede].filter(Boolean).join(" · ");
      select.add(new Option(details, course.id));
    }
    registrationCoursesReady = true;
    select.disabled = !ui.signup || !(courses || []).length;
    select.required = ui.signup;
    select.addEventListener("change", syncPasswordConfirmation);
    if (!(courses || []).length) {
      $("registration-readiness").hidden = false;
      $("registration-readiness").textContent = "Al momento non ci sono corsi aperti alle iscrizioni. Contatta l’associazione.";
    }
    syncPasswordConfirmation();
  })
  .catch(() => {
    $("registration-readiness").hidden = false;
    $("registration-readiness").textContent = "Non è stato possibile caricare i corsi disponibili. Riprova più tardi.";
  });

api("access-settings")
  .then((settings) => {
    registrationReady = Boolean(settings.regulationsURL && settings.photoReleaseURL);
    photoReleaseReady = Boolean(settings.photoReleaseURL);
    for (const [id,url] of [["regulations-link",settings.regulationsURL],["photo-release-link",settings.photoReleaseURL]]) {
      if (url) { $(id).href = url; $(id).removeAttribute("aria-disabled"); }
    }
    $("registration-readiness").hidden = registrationReady;
    $("registration-readiness").textContent = !settings.regulationsURL
      ? "Scheda in preparazione: il regolamento deve essere collegato dall’amministrazione prima di inviare la registrazione."
      : "Scheda in preparazione: la liberatoria foto obbligatoria deve essere collegata dall’amministrazione prima di inviare la registrazione.";
    syncPasswordConfirmation();
    ui.emailDelivery = settings.emailEnabled === true;
    ui.paypalEnabled = settings.paypalEnabled === true;
    if (ui.snapshot) render();
    ui.betaEnvironment = settings.beta === true;
    $("consultation-notice").hidden = settings.consultation !== true;
    $("reset").disabled = !ui.emailDelivery;
    $("register").disabled = false;
    if (ui.betaEnvironment && ui.emailDelivery) {
      $("auth-notice").textContent =
        "Crea il tuo account: riceverai un’email con il link per attivarlo. Pagamenti reali disattivati.";
      $("register").title = "Crea account";
    } else if (ui.betaEnvironment) {
      $("auth-notice").textContent =
        "Beta operativa: crea il tuo account, poi attivalo con il codice che ti consegna l’amministrazione. Email e pagamenti reali sono disattivati.";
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
    refresh().catch(() => {});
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
  refresh().catch(() => {});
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
} else load().then(async () => {
  const params = new URLSearchParams(location.search);
  const paypalOrder = params.get("paypal") === "approved" ? params.get("token") : "";
  if (paypalOrder && ui.snapshot?.actor?.ruolo === "Membro") {
    try {
      await api("paypal/capture", { orderId: paypalOrder, revision: ui.snapshot.revision });
      params.delete("paypal");
      params.delete("token");
      history.replaceState(null, "", location.pathname + (params.size ? "?" + params : "") + "#payments");
      await refresh();
      $("status").textContent = "Pagamento PayPal confermato e registrato.";
    } catch (error) {
      $("status").textContent = "Verifica del pagamento PayPal in corso: " + error.message;
    }
  } else if (params.get("paypal") === "cancelled") {
    params.delete("paypal");
    params.delete("token");
    history.replaceState(null, "", location.pathname + (params.size ? "?" + params : "") + "#payments");
    $("status").textContent = "Pagamento PayPal annullato: nessun movimento registrato.";
  }
}).catch((e) => ($("auth-status").textContent = e.message));
startAutoRefresh();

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
