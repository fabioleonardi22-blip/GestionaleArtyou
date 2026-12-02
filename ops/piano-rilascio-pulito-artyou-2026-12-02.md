# Piano di rilascio pulito Artyou — 2 dicembre 2026

## Stato del ramo

- Ramo creato: `release/artyou-clean-2026-12-02`
- Base esatta: `main` a `e3e23bb969efae54dc645f875fedfdb4cfc496e5`
- Ramo di lavoro sorgente: `qa/infinitymundi-import-simulation` a `71de61deecea86d2e50d5e85430cbd8fb5a18818`
- Merge-base: `5a96b76520a091fcc874b2faf32ec48d29908111`
- Divergenza osservata: QA 695 commit avanti e 13 commit indietro rispetto a main.
- Il ramo release è stato creato da main e non è stato unito né pubblicato.
- La PR temporanea #49, usata soltanto per ispezionare la divergenza, è stata chiusa senza merge.

## Regola di porting

Non unire direttamente il ramo QA a main o a questo ramo. Il ramo QA contiene codice Artyou necessario, ma anche moduli, interfacce, fixture e storia tecnica relativi a InfinityMundi. Il porting deve essere selettivo e verificato file per file, mantenendo le correzioni già presenti in main.

## Codice Artyou da reimplementare/portare dopo revisione

- Pagamenti delle rate dal portale studente, con Stripe e PayPal server-side.
- Tessera associativa e relative quote, senza confonderle con le rate dei corsi.
- Scadenze mensili e registrazione dei pagamenti in contanti da parte dei docenti.
- Backup MySQL cifrato, verifica della copia privata e ripristino protetto.
- Gestione relazionale e migrazioni, promemoria e notifiche di pagamento.
- Ruoli amministratore/docente/allievo, registrazione e gestione corsi.
- Controlli di sicurezza, test automatici, E2E e verifiche su database isolato.

I file aggiunti nel ramo QA e assenti in main devono essere portati solo se necessari al funzionamento di queste funzioni. I file esistenti in entrambi i rami vanno integrati, non sovrascritti alla cieca.

## Esclusioni obbligatorie

Non portare nel rilascio:

- `platform/lib/mirror-import.js`
- `platform/lib/mirror-users.js`
- `platform/lib/legacy-mirror-access.js`
- `platform/public/imported-finance.js`
- `platform/public/mirror-comparison.js`
- `platform/tests/fixtures/infinitymundi-finanze-188-anon.json`
- `platform/tests/imported-finance.test.js`
- `platform/tests/legacy-mirror-access.test.js`
- `platform/tests/mirror-import-collisions.test.js`
- `platform/tests/mirror-import-full-fixture.test.js`
- `platform/tests/mirror-users.test.js`
- workflow e documentazione specifici della simulazione/importazione InfinityMundi.

Da ripulire anche i riferimenti residui nei file condivisi, in particolare `platform/server.js`, `platform/public/money-sources.js`, `platform/public/ui/finance.js`, `platform/public/ui/reports.js` e commenti/documentazione. Le route legacy non devono essere riattivate né mantenute come dipendenza applicativa.

## Modifiche di main da preservare

Il porting deve mantenere le 13 modifiche successive al merge-base già presenti in main, incluse:

- due amministratori iniziali autorizzati;
- installazione autonoma del gestionale;
- modalità consultazione Production e registrazione chiusa per il pubblico;
- profili permanenti amministratore/docente;
- blocco fail-closed in caso di errore nel controllo delle registrazioni;
- accesso Commercialista in sola lettura e autorizzazione esplicita;
- correzioni di layout e stato dei pulsanti utenti/Commercialista;
- leggibilità della pagina Finanze.

Riferimenti principali: `33f2033b6b300bfcea6ea5894d44662742d929f9`, `677a948c4e5998df2ca52c532c116a3bf4a17d36`, `63dfa8512bcbfb9d84a6d9d115255b7aadba442e`, `8bf9415d617251c26199e57b046734a16280b075`, `5414dc8e8b77e50605be326bd4301973b14ab21a`, `c6c13e1a120297b9e052fb3d4e13e13d9dd27db8`, `96007c5848461671e9577a3653af35dd163fde73`, `9198e08ecfc6d47284ac8cea893d08c7443a89ac`, `909942cfb6f9065d4cc9c8c2dec44a3c7f5edd1c`, `6c5b53834d027af0fb517e1ecd9fb50a005fb392`, `9e18f3f0837f8b727c633f71e4991e455aa17d0a`, `e3e23bb969efae54dc645f875fedfdb4cfc496e5` (oltre al commit di leggibilità Finanze `4ee9ec379dc51b5eb1bdcd7cbfa4086e9066cf05`).

## Dati e sicurezza

- Nessun contatto, pagamento o movimento storico deve essere trasferito dal ramo QA o da InfinityMundi.
- Il nuovo database di rilascio deve essere vuoto e creato solo dopo i collaudi.
- Non eseguire reset sul database Production.
- Nessun merge in main, deploy Production o attivazione dei dati reali senza autorizzazione esplicita.

## Gate prima di proporre il rilascio

1. Porting selettivo completato e revisione delle differenze.
2. Ricerca automatica di ogni riferimento InfinityMundi nei sorgenti, UI, test, fixture, workflow e documentazione.
3. Suite unit, check, test MySQL, backup/restore e E2E superate sul ramo release.
4. Conferma che il database di rilascio sia vuoto e isolato.
5. Revisione finale dei ruoli e dei due amministratori autorizzati.
6. Approvazione esplicita separata per eventuale merge e deploy.

**Stato attuale:** ramo base creato e piano di porting documentato. Il codice applicativo non è ancora stato portato: non considerare questo ramo pronto al rilascio.
