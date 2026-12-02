# Verifica infrastruttura e gate backup — 2026-12-02

## Perimetro

- Repository: `fabioleonardi22-blip/GestionaleArtyou`
- Branch ispezionato: `qa/infinitymundi-import-simulation`
- HEAD verificato: `1a5821d9a31614dde20d56fe33f950c3b4e3eec6`
- Main osservato: `e3e23bb969efae54dc645f875fedfdb4cfc496e5`
- Nessun deploy, accesso SQL, lettura di valori segreti, reset, importazione o cancellazione è stato eseguito.

## Repository e CI

La branch QA è 630 commit avanti e 13 indietro rispetto a Main (confronto GitHub: stato `diverged`). Entrambe le branch risultano non protette (`protected=false`). Non effettuare merge o riallineamenti automatici.

Run QA finale verificata: [46816256431](https://github.com/fabioleonardi22-blip/GestionaleArtyou/actions/runs/46816256431).

| Job | Risultato |
|---|---|
| tests | SUCCESS |
| database-backup-integration | SUCCESS |
| browser-demo | SUCCESS |
| authenticated-e2e | SUCCESS |

Conteggi estratti dai log:
- Suite Node: 298 totali, 261 passati, 0 falliti, 37 saltati.
- Build preview e `npm run check`: superati.
- Audit dipendenze completo e produzione: 0 vulnerabilità.
- MySQL 8.4.13: 38/38 (1 backup/restore, 10 relazionali, 27 promemoria).
- Browser demo Chromium: 50 sezioni desktop e 50 mobile; 26 amministratore, 12 docente, 12 allievo per viewport; 0 eccezioni JavaScript.
- E2E autenticato su MySQL temporaneo CI: 3/3 scenari (amministratore, docente, allievo).

Nota log E2E: prima del completamento di `npm run migrate`, Better Auth stampa `Database schema mismatch` e l'elenco delle tabelle mancanti. La migrazione crea le tabelle, l'applicazione diventa healthy e tutti e tre gli scenari passano. È un messaggio non bloccante del bootstrap su database vuoto, ma va mantenuto visibile e valutato; non sopprimerlo senza correggere la sequenza di inizializzazione.

Il test backup/restore su MySQL usa database sorgente e destinazione temporanei, li elimina al termine del job CI e verifica:
- rifiuto di una tabella MyISAM;
- cifratura AES-256-GCM e derivazione scrypt;
- passphrase errata rifiutata;
- sessioni, verifiche e rate-limit non esportati;
- compatibilità con envelope V1 senza resuscitare credenziali effimere;
- restore solo su database vuoto;
- confronto di schema, conteggio tabelle/righe e contentDigest SHA-256 dopo restore.

## Inventario Railway — sola lettura dei metadati

### Production

- Progetto: `GestionaleArtyou-Production`, ambiente `production`.
- Servizio applicativo `gestionale`: repository GitHub, branch `main`, root `/platform`; ultimo deployment riportato SUCCESS del 2026-11-27.
- Servizio database `MySQL`: immagine `mysql:8`; volume persistente `mysql-volume`, 5 GB, regione `sfo`.
- Il comando di avvio MySQL include `--disable-log-bin`: non si deve presumere disponibilità di point-in-time recovery basata su binlog.
- Inventario Railway dei backup del volume: **0 backup**.
- Pianificazioni Railway del volume: **0 schedule**.
- I nomi delle variabili applicative includono `BLOB_READ_WRITE_TOKEN`, `BACKUP_ENCRYPTION_KEY`, `BOOTSTRAP_ADMIN_EMAIL` e `BOOTSTRAP_ADMIN_EMAILS`. I valori non sono stati letti. La presenza dei nomi non dimostra che il processo attualmente in esecuzione abbia caricato i valori: non è stato eseguito alcun deploy o restart.
- Nessun backup completo Production è stato generato o verificato in questa verifica.

### Ambiente Railway Test

Il progetto `GestionaleArtyou-Test` contiene un'applicazione `gestionale-clean` collegata al branch `integration/fresh-install-main-2026-11-25` e due servizi database distinti (`mysql-test` con immagine MySQL 8.4 e `MySQL` con immagine MySQL 8). Contiene inoltre `gestionale-test` collegata a `beta-operativa`.

- `gestionale-clean` non risulta collegata al branch QA; i nomi delle variabili non includono `BLOB_READ_WRITE_TOKEN` né `BACKUP_ENCRYPTION_KEY`.
- `gestionale-test` è sul branch `beta-operativa`; i nomi delle variabili includono `BACKUP_ENCRYPTION_KEY` ma non `BLOB_READ_WRITE_TOKEN`.
- Non sono stati letti i valori di `DATABASE_URL`; pertanto non si assume quale database ciascuna app utilizzi e non si dichiara che una di esse sia un target QA isolato.
- Inventario backup Railway: 0 backup e 0 schedule per entrambi i volumi DB del progetto Test.

Non sono state eseguite query, migrazioni o chiamate applicative verso questi database.

## Backup indipendente: conclusione tecnica

Il codice QA implementa il backup MySQL cifrato e il salvataggio su Vercel Blob privato con rilettura e verifica dell'envelope. Il clean-start fallisce chiuso se la copia esterna privata non è disponibile/verificabile.

Il checkpoint automatico in `ag_backups` è invece memorizzato **nello stesso database** e non costituisce una copia indipendente.

Il test CI del vault usa storage simulato; la documentazione operativa registra una precedente prova su sandbox Blob usa-e-getta. In questa verifica non è stato possibile ottenere un inventario corrente del Blob store né effettuare una rilettura live autorizzata. Non sono stati letti token o segreti.

**Gate ancora bloccato:** nessun backup Production indipendente effettivo è stato generato, scaricato, rilettura o ripristinato. La prova richiede una sessione amministrativa autorizzata, passphrase fornita dall'operatore e uso del database operativo; per le istruzioni attuali non è stata tentata.

## Prossimi passi ammessi e non distruttivi

1. Predisporre un ambiente Railway QA dedicato con database vuoto e collegamento esplicito verificabile, senza riutilizzare i servizi `gestionale-clean` o `gestionale-test` finché non è accertata la destinazione di `DATABASE_URL`.
2. Collegare il ramo QA soltanto a tale ambiente isolato e configurare un Blob privato di test, senza copiare segreti Production.
3. Eseguire backup, upload privato, rilettura e restore end-to-end su quel database isolato.
4. Verificare in ambiente isolato allowlist e login dei due amministratori di test.
5. Conservare Main e Production invariati. Il backup Production effettivo e ogni clean-start restano gate separati e richiedono un'autorizzazione specifica.

## Stato finale

- CI QA: verde su tutti e quattro i job.
- Integrazione MySQL 8.4: verde.
- Backup/restore: verificato soltanto su MySQL temporaneo CI.
- Railway volume backup Production: assente.
- Backup Blob Production: non generato/verificato in questa verifica.
- Blob live e allowlist runtime: non certificati.
- Main e database operativo: non modificati.


## Aggiornamento prove successive — commit 4178be7

Dopo il rapporto iniziale sono stati aggiunti sei test di regressione ai webhook Stripe in `platform/tests/payments.test.js`, senza cambiare il codice applicativo:
- webhook non ancora pagato: non consuma l'evento e accetta successivamente la conferma;
- checkout scaduto: chiusura idempotente e nuova prenotazione possibile;
- valuta o importo errati: rifiuto senza registrare il pagamento;
- recupero tramite metadata ambiguo: nessuna associazione arbitraria;
- iscrizione sospesa o saldo esaurito: checkout negato;
- evento sconosciuto o metadata non coerenti: nessuna mutazione.

Run CI conseguente: [46846649640](https://github.com/fabioleonardi22-blip/GestionaleArtyou/actions/runs/46846649640), commit di codice `4178be7fe33964fd8125dbb831ba83c9079497c7`, conclusione SUCCESS su tutti e quattro i job.

| Controllo | Esito |
|---|---:|
| Suite Node | 304 totali: 267 pass, 0 fail, 37 skip |
| Build preview e check | SUCCESS |
| Audit dipendenze completo e produzione | 0 vulnerabilità |
| MySQL backup integration | 1/1 pass |
| MySQL relazionale | 10/10 pass |
| Promemoria pagamenti su MySQL | 27/27 pass |
| Browser demo desktop | 50 sezioni, 0 eccezioni JS |
| Browser demo mobile | 50 sezioni, 0 eccezioni JS |
| E2E autenticato | 3/3 pass: amministratore, docente, allievo |

Gli E2E autenticati usano MySQL 8.4 temporaneo nel runner CI. Il test admin verifica anche che la registrazione pubblica resti bloccata e il self-test sintetico copra campagna, tessera, corso, iscrizione, lezione, presenza, pagamento manuale e isolamento dati. Il test docente verifica corsi assegnati e divieti admin. Il test allievo verifica isolamento e pulizia dell'account temporaneo. Non è un test su account o database reali.

Artefatti CI:
- `artyou-demo-browser-snapshots`, ID `15586702334`
- `artyou-authenticated-e2e-report`, ID `15585464346`

## Gap funzionale rilevato: PayPal

La ricerca del codice sul branch QA e l'ispezione di `platform/server.js`, `platform/public/app.js` e `platform/package.json` non hanno trovato implementazioni PayPal: nessun checkout, webhook, gestione ordine/cattura o dipendenza SDK PayPal. I flussi di pagamento attualmente presenti e testati sono quelli Stripe e i pagamenti manuali.

Quindi **PayPal non è attivo né collaudabile in questo branch**. Non ho aggiunto integrazioni finte o chiamate a un account PayPal. Prima del rilascio va implementato un flusso PayPal completo con creazione ordine server-side, verifica server-side della cattura, webhook firmati/idempotenti, riconciliazione importo-valuta-iscrizione e test sandbox con credenziali isolate. Questo è lavoro applicativo ancora aperto, non un test fallito.

## Stato branch aggiornato

- Commit applicativo con test aggiuntivi: `4178be7fe33964fd8125dbb831ba83c9079497c7`.
- Run CI: `46846649640`, tutti i job SUCCESS.
- Main osservato invariato: `e3e23bb969efae54dc645f875fedfdb4cfc496e5`.
- Confronto aggiornato: QA 632 commit avanti e 13 indietro rispetto a Main; branch ancora divergenti e non protette.
- Nessun deploy, merge, accesso al database operativo o modifica ai dati reali.


## Ultimo ciclo di prove — 2 dicembre 2026

Sono stati aggiunti controlli di sicurezza sul restore:
- archivio cifrato alterato: rifiutato prima di creare tabelle;
- passphrase errata durante il restore: rifiutata prima di creare tabelle;
- database di destinazione non vuoto: restore rifiutato senza sovrascrivere la tabella preesistente;
- successivo restore su database vuoto: completato e verificato tramite schema, conteggio righe e contentDigest.

È stato inoltre aggiunto un E2E autenticato persistente per il flusso:
1. amministratore crea uno studente di prova, un corso assegnato al docente e la relativa iscrizione;
2. docente accede e crea una lezione sul proprio corso;
3. docente registra la presenza attraverso `POST /api/attendance`;
4. la presenza viene riletta dal database;
5. lo studente accede e vede la lezione e la presenza nel proprio portale;
6. l'account studente temporaneo viene eliminato.

Il primo tentativo di questo nuovo E2E (run `46847527804`) è fallito per il riuso dell'IP sintetico del test e il conseguente HTTP 429 del rate limit. Il test harness è stato corretto per assegnare un IP documentale distinto a ogni login. Non è stato disattivato o indebolito il rate limit applicativo. Il successivo run completo è passato.

**Run finale verificata:** [46848388642](https://github.com/fabioleonardi22-blip/GestionaleArtyou/actions/runs/46848388642)

| Job | Risultato |
|---|---|
| tests | SUCCESS |
| database-backup-integration | SUCCESS |
| browser-demo | SUCCESS |
| authenticated-e2e | SUCCESS |

Conteggi finali:
- Suite Node: 304 totali, 267 passati, 0 falliti, 37 saltati.
- Audit dipendenze completo e produzione: zero vulnerabilità.
- Backup MySQL 8.4: 1/1 pass, ora inclusi archivio alterato, passphrase errata e destinazione non vuota.
- Relazionale MySQL: 10/10 pass.
- Promemoria pagamenti MySQL: 27/27 pass.
- Browser desktop: 50 sezioni, 0 eccezioni JavaScript.
- Browser mobile: 50 sezioni, 0 eccezioni JavaScript.
- E2E autenticato: 4/4 pass (amministratore, docente, allievo e persistenza presenza docente → portale allievo).

Artefatti:
- `artyou-demo-browser-snapshots`, ID `15586778938`.
- `artyou-authenticated-e2e-report`, ID `15586508703`.

Stato Git al termine:
- HEAD QA: `1c3034da2f0477ee29d30a407ba2567d35ca8b9a`.
- Main invariato: `e3e23bb969efae54dc645f875fedfdb4cfc496e5`.
- QA divergente: 636 commit avanti e 13 indietro.
- Entrambe le branch risultano ancora non protette.
- Nessun deploy, merge, accesso SQL, reset o modifica ai dati reali.

Restano aperti i gate già descritti: backup indipendente Production non disponibile su Railway, Blob live e allowlist runtime non certificati, ambiente QA Railway dedicato non ancora predisposto. PayPal non implementato nel codice server/UI e quindi non collaudabile.


## Aggiornamento verifica indipendente — 2 dicembre 2026, ciclo successivo

### GitHub
- HEAD QA ricontrollato: `4d04b80a355efa8c13422a80e02a1ba1b0b40415`.
- Main ricontrollato: `e3e23bb969efae54dc645f875fedfdb4cfc496e5`, invariato.
- Ultima run QA: [46855113760](https://github.com/fabioleonardi22-blip/GestionaleArtyou/actions/runs/46855113760), SUCCESS.
- I quattro job `tests`, `database-backup-integration`, `browser-demo`, `authenticated-e2e` sono completati.
- Nessun deploy o merge.

### Railway: inventario aggiornato in sola lettura
- Progetti distinti: `GestionaleArtyou-Production` e `GestionaleArtyou-Test`.
- Production: applicazione `gestionale` collegata al branch `main`; database ufficiale MySQL standalone `MySQL`, volume persistente da 5 GB.
- Production backup inventory: zero backup, zero pianificazioni. Non è stato eseguito alcun audit SQL, query, backup o restore sul database operativo.
- Test: applicazione `gestionale-clean` collegata a `integration/fresh-install-main-2026-11-25`; applicazione `gestionale-test` collegata a `beta-operativa`. Nessuna delle due risulta collegata al branch `qa/infinitymundi-import-simulation`.
- Test contiene due servizi database separati: `mysql-test` (MySQL 8.4) e `MySQL` (MySQL 8). I valori di `DATABASE_URL` non sono stati letti, quindi non si attribuisce con certezza un database a una delle due applicazioni.
- Entrambi i volumi del progetto Test hanno zero backup e zero pianificazioni.

### Audit read-only dei database Test
- `mysql-test` / schema `artyou_test`: audit completato senza modifiche. Nessun deadlock; connessioni massime osservate 5; nessun errore di connessione per limite massimo. Sono segnalati 74 indici non utilizzati nel periodo osservato (informazione non sufficiente per eliminarli) e un COMMIT con durata massima osservata di circa 3,44 s. Non sono stati rimossi o modificati indici.
- Il secondo database `MySQL`: audit parziale perché `performance_schema` è disabilitato; pertanto le statistiche per query e indici non sono disponibili. Non è stato modificato.
- Nessuna query di lettura o scrittura è stata eseguita sul database Production.

### Vercel
- Progetto Vercel `gestionaleartyou` identificato in sola lettura.
- Nessun deployment Preview trovato per `qa/infinitymundi-import-simulation`.
- Deployment Production READY sul branch `main`, commit `e3e23bb969efae54dc645f875fedfdb4cfc496e5`, invariato.
- Non è stato creato alcun deployment né modificata alcuna variabile.

### Decisioni e blocchi
1. Il progetto Railway Test esistente non costituisce ancora un target QA verificato per il branch QA: le applicazioni sono collegate ad altri branch e la relazione applicazione/database non è stata dimostrata.
2. Non creare o collegare un nuovo ambiente/servizio Railway né una risorsa Blob: può comportare costi e richiede autorizzazione specifica.
3. Non attivare backup automatici Production senza approvazione esplicita: la funzionalità è soggetta a piano/quota e richiede una modifica della configurazione operativa.
4. Non eseguire il restore Production né test applicativi che scrivano su dati operativi.
5. Il prossimo test end-to-end del backup cifrato + Blob privato + restore deve essere eseguito esclusivamente su un database QA isolato e verificato; al momento manca il collegamento dimostrabile del branch QA a tale ambiente.

### Stato aggiornato
- CI QA: verde.
- Database Production: non toccato; backup Railway assenti.
- Database Test: audit read-only completato; nessuna modifica.
- Ambiente Railway collegato al branch QA: non trovato.
- Preview Vercel del branch QA: non trovato.
- Main e deploy Production: invariati.


### Verifica Vercel Blob e stato runtime — approfondimento
- Store Vercel Blob `artyou-private-backups`: esiste, stato billing `active`, accesso `private`, regione `fra1`, quota non superata.
- Lo store è collegato al progetto Vercel `gestionaleartyou`; la variabile `BLOB_READ_WRITE_TOKEN` è associata agli ambienti Production, Preview e Development. Non è stato richiesto né letto il valore in chiaro.
- Metadati dello store al momento del controllo: 0 oggetti, dimensione 0; token non segnalato come scaduto.
- Questo dimostra che la risorsa privata e il collegamento al progetto esistono, ma non dimostra che il codice applicativo abbia caricato la variabile nel runtime, né che un backup sia stato caricato, riletto e ripristinato. Il gate end-to-end resta aperto.
- Stato runtime Railway: tutti i servizi Production (app e MySQL) sono Online, 1/1 replica, zero warning/critical e zero fallimenti recenti nel periodo controllato. Anche i quattro servizi del progetto Test sono Online, 1/1 replica, zero warning/critical e zero fallimenti recenti.
- L'applicazione `gestionale-test` espone i nomi delle variabili Stripe ma non `BLOB_READ_WRITE_TOKEN`; `gestionale-clean` non espone né `BLOB_READ_WRITE_TOKEN` né `BACKUP_ENCRYPTION_KEY`. I valori non sono stati letti.
- Nessun test upload/download è stato lanciato sullo store condiviso e nessun dato è stato scritto.


### Verifica runtime Vercel
- Interrogazione read-only degli errori runtime Vercel negli ultimi 7 giorni: nessun errore runtime restituito.
- Il deployment Production Vercel resta READY sul commit Main `e3e23bb969efae54dc645f875fedfdb4cfc496e5`.
- Nessun deployment Preview del branch QA è stato trovato.

## Aggiornamento PayPal — ramo QA

Verifica del codice corrente e intervento successivo al rapporto precedente:

- La sezione precedente che dichiarava PayPal assente descriveva uno snapshot più vecchio e non è più attuale: nel codice QA erano già presenti checkout ordine server-side e cattura server-side per le rate dei corsi.
- A completamento, è stato aggiunto `POST /api/paypal-webhook`. Il route verifica la firma della notifica tramite l'API ufficiale PayPal `verify-webhook-signature` usando `PAYPAL_WEBHOOK_ID`; per `PAYMENT.CAPTURE.COMPLETED` recupera l'ordine da PayPal e riconcilia la cattura con la prenotazione interna, importo e valuta.
- Gli eventi PayPal verificati sono gestiti con deduplicazione tramite l'elenco eventi webhook; la registrazione della cattura resta idempotente anche se il browser e il webhook confermano contemporaneamente.
- Aggiunti test unitari per conferma webhook, evento duplicato, ordine non corrispondente ed evento PayPal non pertinente.
- Aggiornato `platform/.env.example` con `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_MODE=sandbox` e `PAYPAL_WEBHOOK_ID`. Nessun valore segreto è stato letto o inserito.
- Commit codice più recente al momento della verifica: `7a9a0f840151ebb5bd4c3bf4e84dd76043dceb4c`.

**Verifiche ancora necessarie:** la CI successiva a questi commit non è risultata consultabile tramite gli stati GitHub restituiti (nessuno status disponibile al momento del controllo); pertanto le nuove modifiche non sono dichiarate collaudate. Non sono state configurate credenziali PayPal Sandbox né effettuate transazioni. Il pagamento PayPal della tessera associativa non è incluso in questo intervento e resta da implementare/valutare separatamente. Nessuna modifica a Main, Production, database o risorse infrastrutturali.

## Ambiente QA isolato e collaudo database — 2 dicembre 2026

### Railway QA dedicato

Creato il progetto separato `GestionaleArtyou-QA-Isolato`:

- Project ID: `e367ee83-da9f-4d35-adb3-7a681ed4e352`
- Environment: `qa`, ID `7c62072d-4176-48a8-bcc7-92608b711d3c`
- App `gestionale-qa`, service ID `a2938cc0-72d0-4fc3-a2bc-f1969a6b7141`
- Database `MySQL`, service ID `b1cd4ad6-1d3b-44af-90de-b95846b47846`
- App collegata al repository `fabioleonardi22-blip/GestionaleArtyou`, branch `qa/infinitymundi-import-simulation`, root directory `/platform`
- URL QA: `https://gestionale-qa-qa.up.railway.app`

App e MySQL sono entrambi Online, 1 replica ciascuno, nessun warning/critical e nessun fallimento recente. Il database è dedicato (runtime MySQL 8.4.13), schema `artyou_qa`; migrazioni completate. Non è collegato a Production e non contiene importazioni storiche.

### Controlli eseguiti durante il pre-deploy QA

Ultimo deployment verificato: `384eac3b-5b8e-4861-8b3a-34c3d10097ff`, stato SUCCESS, commit `71de61deecea86d2e50d5e85430cbd8fb5a18818`.

Il pre-deploy esegue in sequenza:

`npm test && npm run check && npm run test:db && npm run migrate`

Il deployment è arrivato a SUCCESS: suite unit (inclusi test cifratura/backup e vault Blob mock), controllo sintattico/build e test relazionali MySQL dedicati sono passati; migrazioni finali completate. I test del vault usano uno storage mock: non equivalgono a una prova sul servizio Blob reale.

### Gate backup cifrato + Blob privato + restore reale

Il codice QA implementa:
- cifratura AES-256-GCM del dump MySQL con passphrase;
- verifica digest e integrità del contenuto;
- caricamento Blob con `access: "private"`;
- rilettura immediata della copia privata e decifratura/verifica;
- verifica privata prima del ripristino protetto.

**La prova end-to-end con Blob reale non è ancora completata.** L'app QA Railway non dispone di `BLOB_READ_WRITE_TOKEN`. Il token del progetto Vercel non è stato letto, copiato o esposto; deve essere collegato all'ambiente QA tramite un trasferimento sicuro delle credenziali. Senza quel token il vault rifiuta correttamente l'operazione (fail closed). Non è stato eseguito un ripristino reale del dump applicativo sul DB QA.

È stato tentato un backup manuale nativo del volume MySQL QA, ma Railway ha rifiutato l'operazione: manual backups e schedules sono disponibili solo sui workspace Pro. Nessun backup nativo è stato creato. Nessun dato Production è stato toccato.

### Ramo di rilascio pulito

Creato `release/artyou-clean-2026-12-02` a partire da main SHA `e3e23bb969efae54dc645f875fedfdb4cfc496e5`. Creato il piano `ops/piano-rilascio-pulito-artyou-2026-12-02.md` che definisce porting selettivo, esclusioni InfinityMundi e modifiche di main da preservare.

La PR temporanea #49, usata per l'ispezione della divergenza, è stata chiusa senza merge. Il ramo QA è 695 commit avanti e 13 indietro rispetto a main (merge-base `5a96b76520a091fcc874b2faf32ec48d29908111`). **Il codice applicativo non è ancora stato portato sul ramo release**: la reimplementazione selettiva resta aperta per evitare di sovrascrivere le 13 correzioni successive già presenti in main e di trasferire i moduli/fixture InfinityMundi.

Nessun merge in main, deploy Production, reset o importazione è stato eseguito.
