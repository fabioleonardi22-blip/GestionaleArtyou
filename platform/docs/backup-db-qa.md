# Backup indipendente del database MySQL QA

Solo `beta-operativa` / ambiente QA. Mai Main/Production, mai dati reali nei test.

## Flusso
1. `scripts/db-backup-qa.mjs`: `mysqldump` 8.4 (`--single-transaction --routines --triggers --events --hex-blob`), sessione di sola lettura per l'impronta.
2. Verifica completezza dump, gzip, cifratura AES-256-GCM a blocchi da 1 MiB (AAD = percorso + indice + flag finale: troncamento, riordino e scambio di oggetti falliscono l'autenticazione).
3. Upload privato su store Blob **dedicato ai backup DB** in `artyou/db-backups/<UTC>-<sha16>.sql.gz.enc`; poi il manifest cifrato (`.manifest.enc`: SHA256 SQL e gzip, dimensioni, impronta per tabella = righe + CHECKSUM TABLE + hash colonne). Senza manifest il backup e' incompleto.
4. Retention: ultimi `DB_BACKUP_KEEP` (default 14, minimo 3) backup completi; elimina solo nomi riconosciuti; orfani > 24 h rimossi.
5. `scripts/db-restore-test-qa.mjs`: scarica, decifra, verifica SHA256, carica in un DB effimero `restore_test_*` (rifiuta stessa host:porta della sorgente) e confronta schema/righe/checksum.

## Variabili (nomi soltanto; nessun valore e' stato letto o creato)
| Variabile | Uso |
|---|---|
| `DATABASE_URL` | DB QA sorgente (gia' esistente) |
| `BACKUP_ENCRYPTION_KEY` | 64 hex, gia' usata dai backup allegati |
| `BLOB_DB_BACKUP_RW_TOKEN` | **MANCANTE**: token RW di uno store Blob esterno, diverso dallo store applicativo |
| `ARTYOU_ENV=beta`, `DB_BACKUP_CONFIRM=BACKUP_QA_DATABASE_TO_EXTERNAL_BLOB` | conferme esplicite |
| `RESTORE_TEST_DATABASE_URL`, `DB_BACKUP_MANIFEST_PATH`, `DB_RESTORE_TEST_CONFIRM=RESTORE_TO_EPHEMERAL_DATABASE` | solo test restore |

## Prerequisiti ancora da fornire
- Creare lo store Blob esterno per i backup DB e il relativo token (secret GitHub environment `qa`).
- Un runner con `mysql-client` 8.4 (`mysqldump`, `mysql`) e raggiungibilita' di rete verso il MySQL QA Railway (proxy TCP o rete privata): non verificata da qui.
- Pianificazione (cron GitHub Actions o Railway cron): esempio in `qa-db-backup.workflow.yml`.

## Verifiche
- `npm test -- tests/db-backup.test.js` (unit, senza Docker).
- `npm run test:db-backup-e2e`: due container MySQL 8.4 sintetici, Blob in memoria.
## Limiti
Dump tenuto in memoria (limite 1 GiB). Se la sorgente e' scritta durante il dump, l'impronta puo' differire (falso negativo del confronto): rieseguire. La cifratura usa una sola chiave, senza rotazione.

## Cron Railway (immagine dedicata)
`Dockerfile.db-backup` (Node 22 bookworm + `mysql`/`mysqldump` 8.4 copiati da `mysql:8.4`, `npm ci --omit=dev` dal package-lock). Nel servizio cron, rootDirectory `platform`: impostare `RAILWAY_DOCKERFILE_PATH=Dockerfile.db-backup` (il file non si chiama `Dockerfile` per non essere rilevato da altri servizi con la stessa root). Lo startCommand `node scripts/db-backup-qa.mjs` coincide con il CMD.

## Diagnostica
Un errore stampa una sola riga su stderr, es. `{"ok":false,"phase":"connect","code":"ER_ACCESS_DENIED_ERROR"}`, exit 1. Fasi: `config`, `preflight` (binario mysqldump), `connect`, `dump`, `fingerprint`, `upload`, `retention`, `unexpected`. Codici: `MISSING_ENV_<n>` (i nomi assenti sono su stderr), `BINARY_NOT_FOUND`, `CLIENT_EXIT_<n>[_MYSQL_<errno>]`, codici mysql2/Node. Mai messaggi originali, host, utenti, URL.

## Recuperare la causa di un CRASHED senza leggere segreti
Ogni esecuzione stampa come primo output `{"event":"boot",...}` e, in caso di errore, una riga `{"ok":false,"phase":...,"code":...}` con exit 1 (Railway mostra qualsiasi exit diverso da 0 come CRASHED). Nei deployment log del servizio cron:
1. **Nessuna riga `boot`**: il processo non e' partito. Verificare `RAILWAY_DOCKERFILE_PATH=Dockerfile.db-backup`, rootDirectory `platform`, che l'immagine sia quella del Dockerfile (non Railpack) e che lo startCommand sia `node scripts/db-backup-qa.mjs`.
2. **`phase:startup_import`** (es. `ERR_MODULE_NOT_FOUND`): file o dipendenza mancante nell'immagine.
3. **`phase:config`, `MISSING_ENV_<n>`**: i nomi delle variabili assenti sono su stderr nella riga precedente.
4. **`preflight` / `BINARY_NOT_FOUND`**: `mysqldump` non nell'immagine in uso. **`connect`**, **`dump`**, **`upload`**: vedi codici in "Diagnostica".
5. Per un quadro completo senza eseguire il backup: impostare sul servizio `DB_BACKUP_DIAGNOSE=1` e rilanciare (poi rimuoverla). Stampa una riga `{"event":"diagnose","ok":...,"checks":[...]}` con un controllo per voce: versione Node, presenza (solo nomi) e formato delle variabili, versioni `mysqldump`/`mysql` (devono essere 8.4), forma di `DATABASE_URL`, connessione e presenza di tabelle, raggiungibilita' dello store Blob. Non stampa host, utente, password, URL, token, chiavi. Esce con 1 se un solo controllo fallisce; non esegue mai un backup.
Lo stesso report si ottiene in locale: `docker build -f Dockerfile.db-backup -t db-backup . && docker run --rm -e DB_BACKUP_DIAGNOSE=1 --env-file <file con le variabili> db-backup`.
Non esiste alcun fallback: senza tutti i prerequisiti il job esce sempre con errore.

## Il comando termina sempre (timeout)
- Ogni fase ha un tempo massimo (`preflight` 30 s, `connect` 30 s, `dump` 20 min, `fingerprint` 5 min, `upload` 10 min, `retention` 5 min), sovrascrivibile con `DB_BACKUP_TIMEOUT_<FASE>_MS`; la connessione MySQL scade con `DB_BACKUP_CONNECT_TIMEOUT_MS` (default 15 s). `mysqldump`/`mysql` bloccati vengono uccisi (`CLIENT_TIMEOUT`); una fase scaduta da' `code:PHASE_TIMEOUT`.
- Watchdog globale `DB_BACKUP_TIMEOUT_MS` (default 45 min): stampa `{"ok":false,"phase":"watchdog","code":"GLOBAL_TIMEOUT","lastPhase":"..."}` ed esce con codice 124.
- Il log mostra una riga `{"event":"phase","phase":...,"state":"start|end"}` per fase: l'ultima `start` senza `end` indica dove si e' bloccato.
- A fine job il processo esce esplicitamente (anche con socket residui). Nessun percorso stampa `ok:true` se una fase e' fallita o scaduta.

## Supervisore e preflight rapido
- (storico, superato dalla sezione successiva: il supervisore ora usa un worker separato e uccide il gruppo di processi) `scripts/db-backup-qa.mjs` parte come processo padre minimo che esegue il lavoro in un figlio e lo uccide con SIGKILL a `DB_BACKUP_TIMEOUT_MS` + 10 s (`{"phase":"supervisor","code":"HARD_TIMEOUT"}`, exit 124). Il watchdog interno e' un `setTimeout` e non scatta se il figlio e' bloccato in codice sincrono o nativo: il padre non puo' bloccarsi.
- gzip del dump ora asincrono (fase `compress`, 10 min, `DB_BACKUP_TIMEOUT_COMPRESS_MS`); un dump oltre 1 GiB da' `DUMP_TOO_LARGE` subito.
- Preflight: `DB_BACKUP_DIAGNOSE=1` termina entro 30 s (`DB_BACKUP_DIAGNOSE_TIMEOUT_MS`); ogni controllo ha 5 s (`DB_BACKUP_DIAGNOSE_CHECK_TIMEOUT_MS`) e scade con `CHECK_TIMEOUT`. Prima del report stampa `{"event":"diagnose_step","check":...,"state":"start|end"}`: l'ultimo `start` senza `end` e' il punto bloccato.
- Test: `node --test tests/db-backup-hangs.test.js`.

## Supervisore e selftest (anti "cronRunning" infinito)
Analisi del codice 69c2393: il watchdog interno era un `setTimeout` nello stesso processo del lavoro, quindi non poteva scattare con l'event loop bloccato (CPU sincrona, write bloccante) o con un processo non interrompibile; `spawnRunner` uccideva solo il figlio diretto, con SIGTERM sul limite di output (ignorabile), e attendeva `close` (pipe tenute aperte da un nipote); la paginazione della retention poteva ripetersi all'infinito.
Ora `scripts/db-backup-qa.mjs` (entrypoint invariato) e' solo un **supervisore** con soli moduli built-in: avvia `scripts/db-backup-worker.mjs` in un processo separato (proprio gruppo di processi), inoltra stdout/stderr e, scaduto `DB_BACKUP_TIMEOUT_MS` + 5 s, uccide con SIGKILL l'intero gruppo (worker, mysqldump, nipoti) ed esce con 124 e `{"ok":false,"phase":"watchdog","code":"GLOBAL_TIMEOUT","by":"supervisor","lastPhase":"..."}`. Il successo e' dichiarato solo con exit 0 **e** una riga `"ok":true` del worker; exit 0 senza risultato = `WORKER_NO_RESULT`; morte per segnale (es. OOM) = `WORKER_SIGNAL_<sig>`. Nel container `tini` e' PID 1 (nessuno zombie).
`spawnRunner`: gruppo di processi dedicato, SIGKILL a gruppo su timeout/limite (`DUMP_TOO_LARGE`), attesa di `exit` e non di `close`. Retention: massimo 100 pagine e cursore ripetuto = `RETENTION_PAGINATION_LOOP|LIMIT`. Ogni controllo di `DB_BACKUP_DIAGNOSE=1` ha un timeout (`CHECK_TIMEOUT`).

**Comando diagnostico breve e deterministico** (nessun DB, Blob, rete o segreto; ~4 s; exit 0 solo se il meccanismo funziona):
`node scripts/db-backup-qa.mjs --selftest` (anche `DB_BACKUP_SELFTEST=1`; in locale: `docker run --rm <immagine> node scripts/db-backup-qa.mjs --selftest`).
Stampa `{"event":"selftest","ok":true,"checks":[kills_blocked_event_loop, kills_process_group, accepts_real_success, rejects_exit0_without_result]}`.
Riga di log attesa all'avvio di ogni run: `{"event":"boot","role":"supervisor",...,"timeoutMs":...}`; se manca, nel container gira un'immagine/avvio diverso (vecchio deploy).
