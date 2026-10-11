// Tutorial integrato.
import { guideSections } from "../guide.js";
import { ui } from "./state.js";
import { $, button, el } from "./core.js";

function renderGuide() {
  const view = $("view");
  view.classList.add("tutorial-view");
  if (ui.snapshot.demo) {
    const local = el("article", undefined, view);
    local.className = "tutorial-welcome";
    el("h2", "Versione offline · percorso completo", local);
    el(
      "p",
      "Allievo: scegli un corso, richiedi la tessera e usa i pagamenti simulati. Amministratore: registra gli incassi manuali, attiva le tessere e controlla Finanza. Docente: gestisci lezioni e presenze dei corsi assegnati. Da Importazione e backup scarica e riapri un backup completo anche su un altro computer. Nessuna carta, email o collegamento al database viene utilizzato.",
      local,
    );
  }
  const welcome = el("article", undefined, view);
  welcome.className = "tutorial-welcome";
  const heading = el("div", undefined, welcome);
  heading.className = "tutorial-heading";
  el("span", "i", heading).className = "tutorial-icon";
  el("h2", "Esplorazione della Piattaforma", heading);
  el("p", "Benvenuto su Artyou", welcome);
  const tips = el("ul", undefined, welcome);
  for (const text of [
    ui.snapshot.demo
      ? "Questa preview contiene solo dati di esempio."
      : "Questa area riservata consulta i dati della scuola salvati nel database.",
    ui.snapshot.demo
      ? "Puoi provare le funzioni senza email o addebiti reali."
      : "Le funzioni disponibili dipendono dal tuo ruolo.",
    ui.snapshot.demo
      ? "Usa “Esplora come” per passare tra allievo, docente e amministratore."
      : "Usa il menu per aprire corsi, tessere, calendario e documenti.",
  ])
    el("li", text, tips);
  const features = el("details", undefined, view);
  features.className = "tutorial-section";
  features.open = true;
  const summary = el("summary", undefined, features);
  el("span", "⚙", summary).className = "tutorial-icon";
  el("span", "Funzionalità", summary);
  const grid = el("div", undefined, features);
  grid.className = "tutorial-grid";
  const icons = ["●", "▣", "€", "▦", "✉", "▤", "i"];
  for (const [i, g] of (ui.snapshot.demo
    ? guideSections.map((g, i) => ({
        ...g,
        text:
          i === 0
            ? "Scegli Allievo, Docente o Amministratore dal selettore Esplora come. Non servono password o login. I dati sono fittizi, salvati nel browser. Scarica un backup completo prima di cambiare computer."
            : i === 1
              ? g.text.replace(
                  "Puoi pagarla online nell’ambiente Stripe test;",
                  "Puoi simularne il pagamento offline senza addebiti;",
                )
              : i === 5
                ? g.text.replace(
                    "Ogni utente carica i propri PDF o immagini;",
                    "I documenti sono esempi fittizi, con caricamento simulato;",
                  )
                : g.text,
      }))
    : guideSections
  ).entries()) {
    const card = el("article", undefined, grid);
    card.className = "tutorial-card";
    const top = el("div", undefined, card);
    top.className = "tutorial-heading";
    el("span", icons[i], top).className = "tutorial-icon";
    el("h3", g.title, top);
    const parts = g.text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [g.text];
    el("p", parts[0].trim(), card);
    const list = el("ul", undefined, card);
    for (const text of parts.slice(1, 4)) el("li", text.trim(), list);
    button(
      "Leggi tutte le regole",
      () => {
        $("detail-title").textContent = "Tutorial · " + g.title;
        $("detail-body").replaceChildren();
        el("p", g.text, $("detail-body"));
        if (!ui.snapshot.demo && (i === 0 || i === 4))
          el(
            "p",
            "Gli invii email sono attualmente sospesi. La creazione di nuovi account e il recupero password sono sospesi finché gli invii email restano disattivati.",
            $("detail-body"),
          ).className = "notice";
        $("detail").showModal();
      },
      card,
    ).className = "tutorial-read";
  }
  const usage = el("details", undefined, view);
  usage.className = "tutorial-section";
  usage.open = true;
  const usageSummary = el("summary", undefined, usage);
  el("span", "●", usageSummary).className = "tutorial-icon";
  el("span", "Usa la Piattaforma", usageSummary);
  const notice = el("div", undefined, usage);
  notice.className = "tutorial-payment-note";
  el("strong", "Accessi, email e pagamenti", notice);
  el(
    "p",
    ui.snapshot.demo
      ? "Usa il selettore dei ruoli senza password. Tutte le operazioni restano locali, i pagamenti sono simulati e nessuna email viene inviata. Scarica un backup completo dalla sezione Importazione e backup."
      : "Accedi con la password creata per questa piattaforma. Le password di InfinityMundi non sono state importate. Gli invii email sono sospesi; la creazione di nuovi accessi e il recupero password sono temporaneamente disabilitati. I pagamenti online richiedono un servizio configurato: la preview li simula e non effettua addebiti.",
    notice,
  );
  const roleGrid = el("div", undefined, usage);
  roleGrid.className = "tutorial-grid tutorial-roles";
  const roles = [
    {
      title: "Allievo",
      subtitle: "Profilo, tessera e iscrizioni",
      steps: [
        [
          "Accesso e profilo",
          "Accedi con la tua email e consulta i dati personali; aggiorna telefono e taglia.",
        ],
        [
          "Tesseramento",
          "Consulta la tessera e le campagne disponibili. Richiedi il tesseramento quando la campagna è attiva.",
        ],
        [
          "Corsi e calendario",
          "Consulta corsi, iscrizioni, lezioni e pagamenti. Le nuove iscrizioni possono essere sospese se i dati importati sono incompleti.",
        ],
      ],
    },
    {
      title: "Docente",
      subtitle: "Corsi e allievi assegnati",
      steps: [
        [
          "Accesso",
          "Accedi con il tuo account docente; puoi vedere soltanto i dati previsti per il tuo ruolo.",
        ],
        [
          "Calendario e presenze",
          "Apri i corsi assegnati, crea le lezioni e registra le presenze degli iscritti.",
        ],
        [
          "Report e pagamenti",
          "Consulta i report dei tuoi corsi e registra i pagamenti consentiti. Le assenze esplicite sono distinte dalle presenze non compilate.",
        ],
      ],
    },
    {
      title: "Amministratore",
      subtitle: "Gestione della scuola",
      steps: [
        ["Pannelli di gestione", "Apri Utenti, Tesserati, Campagne di Tesseramento, Corsi e Pagamenti."],
        [
          "Archivio e controlli",
          "Usa Altre funzioni per consultare iscrizioni, documenti, movimenti, controlli archivio e backup.",
        ],
        [
          "Comunicazioni",
          "Seleziona i destinatari e prepara le bozze. Finché le email sono sospese, nessun invio reale viene eseguito.",
        ],
      ],
    },
  ];
  for (const role of roles) {
    const card = el("article", undefined, roleGrid);
    card.className = "tutorial-card tutorial-role";
    const top = el("div", undefined, card);
    top.className = "tutorial-heading";
    el("span", role.title.slice(0, 1), top).className = "tutorial-avatar";
    const title = el("div", undefined, top);
    el("h3", role.title, title);
    el("small", role.subtitle, title);
    const steps = el("ol", undefined, card);
    for (const [title, text] of role.steps) {
      const step = el("li", undefined, steps);
      el("h4", title, step);
      el("p", text, step);
    }
  }
}

export { renderGuide };
