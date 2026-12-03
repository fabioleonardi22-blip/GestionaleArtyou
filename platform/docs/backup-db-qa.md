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
