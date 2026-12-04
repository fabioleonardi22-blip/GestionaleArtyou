# Backup MySQL su volume (versione essenziale)

Alternativa semplice ai backup nativi di Railway (piano Pro) e al backup cifrato su Blob. Solo codice: **non parte da solo e non cambia Production**. Serve un servizio cron Railway separato, da creare a mano.

## Come funziona
- `scripts/db-backup-volume.mjs` esegue `mysqldump --single-transaction` (con routine, trigger, eventi), comprime in `.sql.gz`, rilegge il file per verificarlo e lo rinomina solo a scrittura completata.
- Si conservano le ultime `DB_BACKUP_KEEP` copie (predefinito 7, minimo 2).
- La password del database passa solo da `MYSQL_PWD`; nei log compare solo un codice d'errore.
- Rifiuta di scrivere se la cartella non esiste (volume non montato) o se manca la conferma.

## Variabili (solo nomi)
`DATABASE_URL` (origine, in lettura), `DB_BACKUP_CONFIRM=BACKUP_DATABASE_TO_LOCAL_VOLUME`. Facoltative: `DB_BACKUP_DIR` (predefinita `/backups`), `DB_BACKUP_KEEP`, `MYSQL_SSL`.

## Servizio Railway (da creare da Fabio, dopo la PR)
Servizio cron separato dall'app: root `platform`, variabile `RAILWAY_DOCKERFILE_PATH=Dockerfile.db-backup-volume`, volume montato in `/backups`, pianificazione giornaliera. Usare un utente MySQL con soli permessi di lettura, se possibile.

## Ripristino (solo verso un database vuoto)
```
DB_RESTORE_CONFIRM=RESTORE_BACKUP_TO_EMPTY_DATABASE \
RESTORE_DATABASE_URL=<database vuoto, diverso dall'origine> \
node scripts/db-backup-volume.mjs --restore /backups/artyou-AAAAMMGGTHHMMSSZ-xxxxxxxxxxxx.sql.gz
```
Rifiuta: database di destinazione uguale all'origine o non vuoto, conferma mancante, file non valido o dump incompleto.

## Limiti
- Il volume sta nello stesso progetto Railway: protegge dalla perdita del database, **non** dalla perdita del progetto o dell'account. Periodicamente scaricare una copia altrove.
- I file non sono cifrati: l'accesso al servizio e al volume deve restare ristretto.
- Non copia gli allegati.
- Dockerfile e cron non sono stati provati su Railway: collaudare prima su QA, con un ripristino reale, e solo dopo attivare su Production.
