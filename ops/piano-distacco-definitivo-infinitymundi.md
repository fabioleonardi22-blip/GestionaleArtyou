# Piano di distacco definitivo da InfinityMundi

Data verifica: 2026-12-02  
Ramo di lavoro: `qa/infinitymundi-import-simulation`

## Obiettivo vincolante

InfinityMundi è una fonte storica, non una dipendenza operativa. La piattaforma Artyou dovrà funzionare autonomamente per anagrafiche, corsi, iscrizioni, tessere, pagamenti, rimborsi, rendicontazione, notifiche e autenticazione.

La simulazione d'importazione è esclusivamente un test di migrazione/compatibilità. Non si pianificano sincronizzazioni ricorrenti né future importazioni operative.

## Verifiche completate

- Suite automatizzata sul ramo QA: 275 test totali, 239 superati, 0 falliti, 36 saltati.
- Fixture di prova anonimizzato: 22 corsi e 188 movimenti.
- I 12 movimenti a importo zero sono conservati come anomalie di ledger e non producono pagamenti.
- Il reimport dello stesso fixture è idempotente: nessun nuovo movimento o pagamento.
- Il fixture sostituisce nominativi, email, identificativi Stripe e identificativi utente con valori sintetici; non contiene i contatti reali.
- Nessun import reale è stato eseguito. Main e database condivisi non sono stati modificati.

Run di riferimento: https://github.com/fabioleonardi22-blip/GestionaleArtyou/actions/runs/46768801439

## Mappa delle dipendenze legacy da rimuovere dopo la decisione di rilascio

### Backend
- `platform/lib/mirror-import.js`: importazione corsi/finanze, riconciliazione movimenti e roster.
- `platform/lib/mirror-users.js`: merge anagrafiche da CSV.
- `platform/server.js`: import dei moduli legacy e route `/api/mirror-import`, `/api/mirror-roster`, `/api/mirror-reconcile`.
- `platform/lib/store.js`: collezioni `mirrorDecisions` e `syncRuns`.
- `platform/lib/relational.js`: replica relazionale delle stesse collezioni.

### Frontend
- `platform/public/ui/sync.js`: schermata specchio, dashboard di confronto, import CSV e riconciliazione.
- `platform/public/ui/finance.js`: viste ledger importato, confronto InfinityMundi e associazione dei movimenti.
- Le voci di navigazione e i punti di montaggio delle viste vanno individuati e rimossi insieme ai componenti, non lasciati come link morti.

### Test e archivio
- I test del parser/importatore e il fixture anonimizzato vanno mantenuti solo come archivio di regressione fino al completamento della migrazione decisionale.
- Dopo il rilascio autonomo, spostare i test e il codice strettamente necessario in una cartella di strumenti legacy non inclusa nel runtime; nessun percorso API deve esporli.
- Conservare lo snapshot storico originale fuori dal database operativo, con accesso ristretto e retention adeguata.

## Perimetro del reset dati da preparare

La pulizia non deve essere un semplice TRUNCATE indiscriminato. Va preparata come operazione transazionale, con conteggi prima/dopo e vincoli di integrità.

- Contatti: rimuovere le anagrafiche operative non amministrative e i relativi collegamenti; conservare gli account amministratori autorizzati.
- Dati didattici: conservare catalogo corsi, sedi, configurazioni e struttura didattica, salvo dipendenze documentate da record cancellati.
- Dati transazionali: azzerare pagamenti, movimenti ledger, incassi, uscite, rimborsi, trasferimenti, pagamenti tessere, decisioni finanziarie, iscrizioni e tessere operative.
- Dati personali collegati: valutare documenti, requisiti, comunicazioni in coda, webhook, sessioni e archivi. Non cancellare allegati o log senza verificare prima gli obblighi amministrativi e i riferimenti.
- Audit: conservare un verbale tecnico del reset con data, operatore, conteggi e revisione; non conservare nei log i dati personali che si stanno eliminando.

## Verifica backup e ambiente

### Database Production Railway
- Progetto `GestionaleArtyou-Production`, ambiente `production`, database MySQL.
- Nessuna pianificazione di backup volume rilevata.
- PITR disattivato.
- Il backup volume manuale non è disponibile con il piano corrente (rifiuto del provider).
- Sul servizio applicativo Production non è presente la variabile `BACKUP_ENCRYPTION_KEY`; quindi i checkpoint applicativi cifrati non sono attivi.

### Ambiente di test Railway
- Progetto `GestionaleArtyou-Test`, ambiente `test`, servizio `gestionale-test` dal ramo `beta-operativa`.
- La variabile `BACKUP_ENCRYPTION_KEY` è presente sul servizio `gestionale-test`.
- Il database `mysql-test` contiene 15 righe in `ag_backups` e dati relazionali di test.
- Non risultano backup del volume né PITR.
- Il connettore non espone il valore di `DATABASE_URL`, quindi l'associazione esatta fra app e database deve essere confermata dall'ambiente prima di qualsiasi operazione.

### Limite attuale
I checkpoint `ag_backups` sono copie cifrate dell'archivio applicativo nello stesso database: non sono un backup indipendente dell'intero MySQL e non includono credenziali/autenticazione né allegati. Non costituiscono da soli un prerequisito sufficiente per un reset irreversibile.

## Gate obbligatori prima del reset

1. Identificare senza ambiguità l'ambiente e il database effettivamente collegati al servizio operativo.
2. Ottenere una copia indipendente, cifrata e verificata che includa lo stato applicativo e le tabelle di autenticazione/configurazione necessarie; mantenere la chiave di recupero separata dal database.
3. Ripristinare la copia in un database isolato e verificare conteggi, relazioni, account amministratori e accesso.
4. Eseguire il reset prima in ambiente isolato con controllo dei conteggi e test end-to-end.
5. Preparare una procedura di rollback testata.
6. Solo dopo questi gate, applicare il reset al database operativo con una singola transazione e verifica post-operazione.
7. Rimuovere dal runtime le route, le viste e le dipendenze operative InfinityMundi; mantenere solo un archivio storico esterno.

## Stato

- Simulazione importazione: superata.
- Audit dipendenze legacy: mappatura iniziale completata; restano da verificare i punti di montaggio della navigazione e gli eventuali riferimenti residui.
- Backup indipendente Production: non disponibile/verificato.
- Reset contatti e transazioni: NON ESEGUITO.
- Rimozione runtime InfinityMundi: NON ESEGUITA.
- Main e database Production: invariati.
