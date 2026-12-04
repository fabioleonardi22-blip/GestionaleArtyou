# Backup MySQL indipendente

## Stato

Questa procedura è in fase di collaudo. I comandi sono manuali: non è stato configurato alcun cron e non devono essere eseguiti su Production finché non è stata verificata la lettura/scrittura del Blob privato e completato almeno un ripristino in QA.

## Contenuto della copia

Il backup acquisisce in una transazione consistente:

- tutte le tabelle fisiche del database selezionato, con DDL e righe;
- tutte le viste, con la relativa definizione;
- quindi anche le tabelle applicative, Better Auth, `ag_state`, `ag_backups` e le tabelle relazionali `ag_rec_*`, se presenti.

Il contenuto viene serializzato, compresso con gzip e cifrato con AES-256-GCM prima dell'upload su Vercel Blob con `access: "private"`.

La procedura interrompe il backup senza caricare una copia parziale se trova trigger, stored procedure, funzioni o eventi MySQL non gestiti. Per garantire uno snapshot consistente, tutte le tabelle fisiche devono usare InnoDB: tabelle MyISAM o altri engine non transazionali bloccano il backup. Il limite corrente è 256 MB per lo snapshot non compresso.

Non sono inclusi gli account e i privilegi server-level di MySQL, le variabili d'ambiente o i file allegati. I file allegati già archiviati in Vercel Blob restano esterni al database.

**Limite bloccante per il disaster recovery completo:** questa PR non copia ancora i file sotto `artyou/documents/`. Il ripristino del solo MySQL recupera i metadati `state.documents` e i relativi `blobPath`, ma non garantisce che i PDF/PNG/JPEG siano disponibili nello storage di destinazione. Non eseguire un ripristino applicativo completo né dichiarare il sistema recuperabile finché non sarà realizzata e collaudata anche la copia dei documenti, con manifest, dimensioni e hash SHA-256 verificati. Il collaudo dovrà usare uno store Blob QA separato: non sovrascrivere gli oggetti documentali originali e non copiare file Production durante i test.

## Variabili richieste per il backup

- `DATABASE_URL`: URL `mysql://utente:password@host:porta/database`; i comandi lo convertono esplicitamente in opzioni mysql2.
- `BLOB_READ_WRITE_TOKEN`: token Vercel Blob con accesso allo store privato.
- `BACKUP_ENCRYPTION_KEY`: chiave AES-256 in 64 caratteri esadecimali (32 byte).
- `MYSQL_SSL=true` se richiesto dalla connessione.

L'utente MySQL deve poter leggere tutte le tabelle, le viste e i metadati in `information_schema`, eseguire `SHOW CREATE` e acquisire un lock consultivo MySQL.

Esecuzione manuale:

```bash
cd platform
npm run backup:database
```

L'output riporta il percorso privato del Blob, la data, il numero di oggetti e righe e la dimensione cifrata. Non stampa dati personali né credenziali.

## Ripristino QA

Il ripristino è separato dal comando di backup e rifiuta qualsiasi database non vuoto. Prima di eseguirlo, predisporre un database QA dedicato, vuoto e non condiviso con Production.

Variabili aggiuntive obbligatorie:

- `ARTYOU_ENV=beta`
- `BETA_SHARED_DB=false`
- `BACKUP_RESTORE_TARGET=qa-empty-database`
- `BACKUP_RESTORE_CONFIRM=RESTORE_TO_EMPTY_QA_ONLY`
- `BACKUP_BLOB_PATH`: percorso esatto del backup privato da recuperare.
- `PRODUCTION_DATABASE_HOST` e `PRODUCTION_DATABASE_NAME`: identificativi Production da cui il controllo anti-Production deve tenere distinta la destinazione.
- `BACKUP_RESTORE_DATABASE_NAME`: deve coincidere con il nome del database QA indicato in `DATABASE_URL` e deve essere diverso dal database Production.

Esecuzione manuale, esclusivamente dopo aver controllato tutte le variabili:

```bash
cd platform
npm run restore:database:qa
```

Il ripristino crea tabelle e viste nel database vuoto e verifica i conteggi delle righe. Non cancella né sovrascrive un database già popolato. In caso di errore durante la creazione, il database QA può rimanere parzialmente popolato: va ricreato vuoto prima di ripetere il test.

## Backup separato degli allegati (implementazione QA)

Il modulo `lib/attachment-backup.js` aggiunge una procedura separata per gli oggetti sotto `artyou/documents/`:

- elenca gli oggetti privati con paginazione;
- verifica il percorso e la dimensione di ogni PDF/PNG/JPEG;
- cifra ogni file con AES-256-GCM usando il percorso originale come AAD;
- calcola SHA-256 e registra percorso originale, percorso cifrato, dimensione e hash in un manifest anch'esso cifrato;
- scrive gli oggetti cifrati e il manifest in uno store Blob QA distinto;
- il ripristino QA verifica autenticità, dimensione e SHA-256 prima di scrivere il file nel percorso originale dello store QA.

I test automatici usano uno storage simulato e verificano cifratura, manifest, ripristino e rifiuto di token uguali o modalità non-QA. Questo **non equivale** a un collaudo con due store Vercel reali.

Per eseguire un collaudo reale occorrono due token privati distinti: `BLOB_SOURCE_READ_TOKEN` con sola lettura dello store origine e `BLOB_QA_READ_WRITE_TOKEN` per lo store QA, oltre ai rispettivi identificativi `BLOB_SOURCE_STORE_ID` e `BLOB_QA_STORE_ID`, che devono essere dichiarati distinti. Il codice non può verificare autonomamente che ciascun token appartenga all'ID dichiarato: questa corrispondenza va controllata nella dashboard Vercel prima dell'esecuzione. Impostare `ARTYOU_ENV=beta`, `ATTACHMENT_BACKUP_CONFIRM=COPY_DOCUMENTS_TO_QA_STORE`, e `BACKUP_ENCRYPTION_KEY`. Prima di eseguire il test bisogna verificare che lo store sorgente contenga esclusivamente documenti QA: **non usare token dello store Production e non copiare documenti Production durante il collaudo**. Esecuzione: `npm run backup:attachments:qa`. Il comando stampa il percorso del manifest cifrato. Il modulo non crea store, non cambia permessi e non avvia copie automaticamente.

Il ripristino QA richiede `ATTACHMENT_BACKUP_MANIFEST_PATH` con il percorso del manifest cifrato QA e `ATTACHMENT_RESTORE_CONFIRM=RESTORE_DOCUMENTS_TO_QA_STORE` e deve scrivere esclusivamente nello store QA. Esecuzione: impostare `ATTACHMENT_RESTORE_CONFIRM=RESTORE_DOCUMENTS_TO_QA_STORE` e `ATTACHMENT_BACKUP_MANIFEST_PATH`, quindi lanciare `npm run restore:attachments:qa`. Il manifest risultante va associato al backup MySQL della stessa sessione di test; un backup database e un manifest allegati presi in momenti diversi non costituiscono un punto di ripristino coerente.

## Prima di pianificare i backup

1. Verificare che il Blob store sia effettivamente privato e che il token consenta upload e download.
2. Eseguire un backup di prova da un ambiente isolato.
3. Recuperare quel preciso oggetto Blob e ripristinarlo in un database QA nuovo e vuoto.
4. Verificare oggetti, conteggi, login e relazioni dell'applicazione senza coinvolgere dati Production.
5. Solo dopo, definire frequenza, retention, allarmi per fallimenti e copia separata dei documenti.
