# Clean-start Artyou e distacco definitivo da InfinityMundi

## Obiettivo

InfinityMundi è soltanto una fonte storica. Il Gestionale Artyou deve gestire in autonomia anagrafiche, corsi, iscrizioni, tessere, pagamenti, rimborsi, uscite, rendicontazione, notifiche e autenticazione.

La simulazione dei 188 movimenti è un test una tantum. Non sono previste sincronizzazioni ricorrenti né future importazioni operative. Le route legacy `/api/mirror-import`, `/api/mirror-roster` e `/api/mirror-reconcile` sono permanentemente bloccate con HTTP 410, indipendentemente da qualsiasi variabile d'ambiente; le voci di confronto sono nascoste e l'area socio non rimanda a servizi esterni.

## Backup completo prima del reset

La pagina **Avanzate → Backup completo MySQL**:

1. Chiede una passphrase di almeno 16 caratteri, non memorizzata dal Gestionale.
2. Crea uno snapshot coerente di tutte le tabelle MySQL dell'ambiente attivo: schema, righe, stato applicativo, autenticazione, sessioni, configurazioni e copia relazionale.
3. Comprimi lo snapshot e lo cifra con AES-256-GCM; la chiave è derivata dalla passphrase con scrypt.
4. Scarica il file `artyou-mysql-backup.json`.
5. Quando è configurato l'archivio privato esterno, salva anche la stessa busta cifrata in Vercel Blob privato, nel prefisso `artyou/mysql-backups/`, e la rilegge subito per verificare integrità e decifrabilità.
6. La verifica del file confronta database, prefisso tabelle, revisione e impronta delle tabelle con il database corrente. Le righe di sessione, verifica email e rate limit sono incluse nel file ma escluse dall'impronta perché possono cambiare durante il login.

Il backup non include il contenuto binario degli allegati conservati su storage esterno. Il clean-start conserva i documenti e gli archivi esistenti: non elimina i file degli allegati.

## Perimetro del clean-start

Il reset è disponibile solo a un amministratore autorizzato, non in modalità consultazione e non per account di prova. Richiede:
- il file di backup appena generato;
- la stessa passphrase;
- verifica dell'impronta contro il database corrente;
- verifica della copia privata esterna quando il relativo token è configurato;
- conferma esplicita digitando `AZZERA`.

In un'unica transazione il reset:

- conserva gli amministratori presenti nell'allowlist `BOOTSTRAP_ADMIN_EMAILS` / `BOOTSTRAP_ADMIN_EMAIL` e verifica che gli account Better Auth corrispondenti esistano;
- rimuove i contatti non amministrativi e i relativi account Better Auth;
- revoca tutte le sessioni, quindi gli amministratori dovranno effettuare nuovamente il login;
- azzera iscrizioni, tessere, presenze, pagamenti, pagamenti tessere, uscite, rimborsi, trasferimenti, altri movimenti, bozze, outbox, webhook, checkout e le eventuali ricevute;
- svuota ledger e collezioni legacy di report/decisioni/sincronizzazioni;
- azzera i saldi iniziali del rendiconto e la numerazione delle ricevute, se presente;
- rimuove metadati di importazione e test e i relativi record nelle tabelle relazionali legacy;
- conserva corsi, campagne, lezioni, requisiti documentali, documenti, archivi e audit;
- rimuove dai corsi i riferimenti al docente se quell'account viene eliminato e cancella i metadati di provenienza InfinityMundi;
- aggiunge una voce di audit con data, operatore e conteggi del reset.

Il reset non usa un checkpoint nello stesso database: il prerequisito è il backup MySQL indipendente già verificato. Il file cifrato locale e la copia privata esterna restano disponibili per il recupero.

## Ripristino

Lo script `platform/scripts/restore-database-backup.mjs` ripristina soltanto su un database MySQL vuoto. Richiede:
- `DATABASE_URL` puntata al database di destinazione;
- la passphrase del backup;
- `RESTORE_CONFIRM=RESTORE_TO_EMPTY_DATABASE`.

La suite integra un MySQL 8.4 temporaneo, crea un database sorgente, cifra e verifica il backup, ripristina in un secondo database vuoto e confronta l'impronta dell'intero snapshot ripristinato.

## Stato e limiti di rilascio

- Le modifiche sono nel ramo QA `qa/infinitymundi-import-simulation`, non in Main.
- Il fixture dei 188 movimenti è anonimizzato; nessun import reale è stato eseguito.
- Il codice del backup e del clean-start è testato in CI: 283 test totali, 246 superati, 0 falliti, 37 saltati. Il job MySQL 8.4.13 ha superato 38 test d'integrazione (1 backup/restore, 10 relazionali, 27 promemoria), con 0 fallimenti e 0 saltati. Run: https://github.com/fabioleonardi22-blip/GestionaleArtyou/actions/runs/46783206175.
- L'archivio Blob privato è stato predisposto in regione UE. Il token è stato configurato su Railway con deploy sospeso: il servizio non lo userà finché il codice QA non sarà rilasciato.
- Il flag `LEGACY_MIRROR_IMPORT_ENABLED` è ignorato dal codice QA: nessuna variabile può riattivare le route legacy. Production e Beta restano non distribuite e non verificate da questo collaudo.
- Nessun reset è stato eseguito e nessun dato operativo del database Production è stato modificato.
- Non unire a Main né eseguire il reset finché tutti i job CI non sono verdi e il backup non è stato effettivamente creato e verificato sul database collegato al servizio operativo.
