# Backup MySQL QA — versione essenziale

Ambito: solo branch beta-operativa e ambiente QA. Main e Production restano intatti.

## Funzionamento

- Il cron Railway esegue ogni notte mysqldump --single-transaction.
- Il dump viene compresso in un singolo file .sql.gz.
- I file vengono salvati nel volume persistente QA montato in /backups.
- Si conservano le ultime 7 copie; il file nuovo viene scritto temporaneamente e rinominato solo a scrittura completata.
- Nessun accesso a Vercel Blob, nessun manifest e nessuna cifratura applicativa.

Variabili necessarie: DATABASE_URL, ARTYOU_ENV=beta, DB_BACKUP_CONFIRM=BACKUP_QA_DATABASE_TO_LOCAL_VOLUME. Facoltative: DB_BACKUP_KEEP (default 7), DB_BACKUP_DIR (default /backups), MYSQL_SSL.

## Ripristino

1. Scaricare una copia .sql.gz dal volume QA.
2. Decomprimerla.
3. Importarla in un nuovo database MySQL temporaneo, mai sopra quello attivo.
4. Controllare tabelle e dati prima di qualsiasi eventuale riconfigurazione.

## Limite

Il volume è persistente ma si trova nello stesso progetto Railway: protegge dalla perdita del database, non dalla perdita dell'intero progetto/account. I file non sono cifrati applicativamente: l'accesso al volume e al servizio deve restare strettamente limitato. Il backup non è dichiarato verificato finché non viene eseguito un ripristino reale su MySQL temporaneo.
