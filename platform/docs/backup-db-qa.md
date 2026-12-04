# Backup indipendente MySQL QA — procedura semplice

Ambito: esclusivamente branch `beta-operativa` / ambiente QA. Mai Main o Production. Il ripristino di prova usa un database temporaneo dedicato e non modifica il database sorgente.

## Formato del backup

- Dump standard prodotto da `mysqldump --single-transaction`, compresso in gzip.
- Nessuna cifratura applicativa aggiuntiva.
- File salvati nello store Vercel Blob privato dedicato, sotto `artyou/db-backups-simple/`.
- Per ogni backup: un file `.sql.gz` e un manifest `.json` con SHA-256, dimensioni e impronta delle tabelle.
- Il manifest viene caricato per ultimo: una coppia incompleta non viene considerata valida.

La riservatezza dipende dai permessi dello store privato e dalla protezione delle credenziali di accesso. Non rendere pubblico lo store e non inserire URL o token nei log.

## Creazione

Il cron Railway esegue il dump del database QA in sola lettura, comprime e carica i due file nello store privato. Richiede `DATABASE_URL`, `BLOB_DB_BACKUP_RW_TOKEN`, `ARTYOU_ENV=beta` e `DB_BACKUP_CONFIRM=BACKUP_QA_DATABASE_TO_EXTERNAL_BLOB`. Non richiede più `BACKUP_ENCRYPTION_KEY` per il backup MySQL.

## Ripristino di prova

Il workflow GitHub Actions `QA backup Blob restore verification`:
1. elenca i backup completi;
2. scarica manifest e dump dallo store privato;
3. verifica SHA-256 e decompressione;
4. importa su MySQL 8.4 effimero del job;
5. confronta numero di tabelle, colonne, righe e checksum.

Il workflow usa l'environment GitHub `qa` e il secret `BLOB_QA_RW_TOKEN`. Non modifica il database Railway sorgente e non promuove nulla.

## Ripristino in emergenza

1. Creare un nuovo database MySQL Railway, separato da quello attivo.
2. Scaricare la coppia `.json` + `.sql.gz` più recente e completa.
3. Verificare SHA-256 indicati nel manifest.
4. Decomprimere e importare il dump nel nuovo database.
5. Verificare che l'impronta corrisponda al manifest.
6. Solo dopo il controllo, decidere manualmente se riconfigurare l'app verso il nuovo database.

Non ripristinare mai direttamente sopra il database attivo come prima operazione.

## Conservazione e stato

La retention dei nuovi file semplici va mantenuta nello store; non cancellare i backup precedenti cifrati finché almeno un backup semplice non ha superato un ripristino end-to-end. Un backup è considerato verificato solo dopo un test di download, integrità, importazione e confronto su MySQL temporaneo.

## Limite attuale

La procedura è implementata in Beta e il test end-to-end deve ancora dimostrare che il token autorizzi la lettura degli oggetti privati. Se il download fallisce ancora, non dichiarare il backup ripristinabile: correggere l'accesso allo store o scegliere un archivio privato alternativo compatibile S3, senza introdurre cifratura applicativa.
