# Architettura del gestionale

Aggiornata l'11 ottobre 2026 (ristrutturazione, fasi 2 e 3).

## Mappa

```
platform/
├── server.js              API Express: autenticazione, permessi, rotte /api/*
├── migrate.js             crea le tabelle (eseguito da Railway prima di ogni avvio)
├── lib/                   logica solo server
│   ├── store.js           lettura/scrittura dell'archivio, cache per revisione
│   ├── relational.js      copia dell'archivio in tabelle ag_rec_* (vedi piano-archivio-relazionale.md)
│   ├── access.js          ruoli e dati visibili a ciascun ruolo
│   ├── auth.js            Better Auth, invio email
│   ├── workflows.js       iscrizioni, presenze, pagamenti in contanti, profilo
│   ├── payments.js        Stripe (modalità test)
│   └── …                  backup, documenti, importazione InfinityMundi, finanza
├── public/                tutto ciò che arriva al browser
│   ├── index.html         pagina dell'area riservata
│   ├── app.js             avvio: collega i moduli ui/ alla pagina (login, menu, eventi)
│   ├── ui/                interfaccia, un modulo per area
│   │   ├── state.js       stato condiviso della pagina (oggetto `ui`)
│   │   ├── core.js        elementi DOM, chiamate API, tabelle, download
│   │   ├── render.js      smista verso la vista della sezione corrente
│   │   ├── nav.js         menu e intestazione amministratore
│   │   ├── courses.js · calendar.js · dues.js · payments.js · memberships.js
│   │   ├── finance.js · reports.js · communications.js · operations.js · sync.js
│   │   ├── accountant.js  pagina Commercialista: rendiconto per cassa, PDF ed Excel
│   │   ├── live.js        Live operazioni: incassi e spese in tempo reale (controllo ogni 15 s)
│   │   └── content.js · editor.js · guide.js · session.js
│   ├── *.js               regole condivise browser/server (scadenze, tessere, report, controlli…)
│   ├── demo.js            preview offline: sostituisce fetch con demo-engine.js, poi carica app.js
│   └── demo-bundle.js, demo.html   GENERATI da scripts/build-preview.mjs
├── scripts/               build della preview, controllo copia relazionale, database beta
└── tests/                 test unitari, test su database vero, test nel browser (e2e/)
```

## Regole

- **Una sola copia del codice.** La preview è generata dagli stessi sorgenti con esbuild. Dopo una modifica al frontend: `npm run build:preview` e commit dei file generati. `npm test` fallisce se la preview pubblicata è vecchia.
- **Stato della pagina solo in `ui/state.js`.** Le viste leggono e modificano `ui.snapshot`, `ui.section` e così via. Nessun modulo dichiara variabili globali proprie.
- **Le regole di business stanno in un posto.** Quelle usate anche dal browser (scadenze, tessere, report) sono in `public/*.js` e il server le importa. Quelle solo server sono in `lib/`.
- **Anagrafiche riservate.** Creare o modificare utenti, cambiarne i ruoli o importare/ripristinare dati che alterano le anagrafiche è consentito solo agli amministratori elencati in `lib/registry-editors.js` (Fabio Leonardi e Giulia Scarpino; sostituibili con la variabile `ANAGRAFICHE_EDITORS`, nomi separati da virgola). Il server riconosce la persona dall'email dell'accesso e dalla sua scheda anagrafica. Gli altri amministratori vedono le anagrafiche senza i comandi di modifica. Ogni utente resta libero di aggiornare telefono e taglia del proprio profilo.
- **Formato del codice:** `npm run format` (Prettier, righe da 110 caratteri).

## Rendiconto per cassa (pagina Commercialista)

`public/rendiconto.js` calcola il foglio della commercialista dai movimenti del gestionale, senza InfinityMundi:
quote corsi → A3.1, quote associative → A1.1, compensi docenti → A2.2, rimborsi docenti → A4.2, spese per categoria
(voce modificabile dalla pagina). Le voci che il gestionale non registra (donazioni, 5 per mille, contributi, raccolte
fondi, prestiti, giroconti cassa/banca) sono nella collezione `otherMovements`; saldi di inizio anno, voci delle
categorie e rappresentante legale in `rendicontoSettings`. Contanti → cassa, ogni altro metodo → banca.
Scritture solo amministratori con `POST /api/rendiconto`. Excel generato nel browser da `public/xlsx-writer.js`.

## Contratti docenti e ricevute con ritenuta d'acconto

Collezione `contracts` (tabella `ag_rec_contracts`) e chiave `association` (dati dell'associazione: denominazione,
sede legale, codice fiscale, partita IVA, legale rappresentante; si inseriscono dalla sezione «Contratti e ricevute»,
senza di essi nessun PDF viene generato). Flusso (`POST /api/contracts`, azioni `save`, `fill`, `pay`, `cancel`,
`association`):

1. L'amministrazione registra le condizioni (docente, periodo, attività, compenso lordo). Il server genera UNA ricevuta
   per contratto (`RIT-AAAA-NNN`, lordo/ritenuta 20%/netto derivati dal compenso, mai inseriti a mano). Stato «Da compilare».
2. Il docente compila il modulo con i propri dati anagrafici nella sua pagina («Compila il modulo»): stato «Compilato»,
   scarica il PDF a due pagine (contratto + ricevuta); la copia resta nella sua scheda (`visibleState`: solo i propri).
3. L'amministrazione registra il pagamento: stato «Pagato» e creazione di un compenso docente in `transfers` (importo
   lordo, descrizione con ritenuta e netto), che il rendiconto per cassa conta nella voce U.A2.2 (sezione commercialista).
   Un contratto pagato non si modifica né si annulla da qui.

Regole condivise in `public/contracts.js`; salvataggio, pagamento e PDF in `lib/contracts.js` e `lib/simple-pdf.js`.

## Comandi

| Comando | Cosa fa |
|---|---|
| `npm test` | test unitari e verifica che la preview sia aggiornata |
| `npm run test:db` | test su database vero; serve `TEST_DATABASE_URL` verso un database **vuoto e usa e getta** |
| `npm run test:e2e -- <url> uscita.json [--compare riferimento.json]` | visita ogni sezione nel browser e confronta con un riferimento; con `LOGIN_EMAIL`/`LOGIN_PASSWORD` prova la piattaforma vera |
| `node tests/e2e/links-scenario.mjs` | scenario completo su un server **di prova**: admin crea docente, allievo, corso e iscrizione; il docente crea il calendario, segna presenze, registra pagamenti; l'allievo vede tutto ciò che lo riguarda; i permessi vietati vengono rifiutati; riassegnazione del corso (49 controlli) |
| `npm run build:preview` | rigenera `demo-bundle.js` e `demo.html` |
| `npm run check` | controllo sintassi e preview aggiornata |
| `node scripts/relational-check.mjs [--deep] [--rebuild]` | stato della copia relazionale |

## Come è stata verificata la ristrutturazione del frontend

Il vecchio `app.js` (177 KB su 951 righe compresse) è stato diviso con un'analisi dell'albero sintattico. Le 14 variabili globali riassegnate sono passate nell'oggetto `ui`, e import ed export sono stati calcolati automaticamente. Poi il test nel browser ha confrontato la versione originale e quella nuova, con gli stessi dati:

- nella preview, ruoli amministratore, docente e allievo: 50 sezioni, 26 finestre aperte dai pulsanti;
- nella piattaforma vera, con server e database di prova e login dei tre ruoli: 50 sezioni.

Testo visibile, pulsanti, finestre ed errori JavaScript risultano identici, con zero errori.
