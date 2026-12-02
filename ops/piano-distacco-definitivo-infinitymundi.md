# Piano di distacco definitivo da InfinityMundi

Data verifica: 2026-12-02  
Ultimo commit QA con CI verde: `63f794968e9815ec8e4ec2f2248b7abed957822b`  
Ramo di lavoro: `qa/infinitymundi-import-simulation`

## Obiettivo vincolante

InfinityMundi è una fonte storica, non una dipendenza operativa. La piattaforma Artyou dovrà funzionare autonomamente per anagrafiche, corsi, iscrizioni, tessere, pagamenti, rimborsi, rendicontazione, notifiche e autenticazione.

La simulazione d'importazione è esclusivamente un test di migrazione/compatibilità. Non si pianificano sincronizzazioni ricorrenti né future importazioni operative.

## Verifiche di importazione

- Fixture anonimizzato: 22 corsi e 188 movimenti.
- I 12 movimenti a importo zero sono conservati come anomalie di ledger e non producono pagamenti.
- Il reimport dello stesso fixture è idempotente: nessun nuovo movimento o pagamento.
- Il fixture sostituisce nominativi, email, identificativi Stripe e identificativi utente con valori sintetici; non contiene i contatti reali.
- La suite specifica d'importazione ha superato 239 test, 0 fallimenti e 36 test saltati.
- Nessun import reale è stato eseguito.

Run importazione: https://github.com/fabioleonardi22-blip/GestionaleArtyou/actions/runs/46768801439

## Dipendenze legacy e blocco permanente

### Backend
- `platform/lib/mirror-import.js`: importazione corsi/finanze, riconciliazione movimenti e roster.
- `platform/lib/mirror-users.js`: merge anagrafiche da CSV.
- `platform/server.js`: route `/api/mirror-import`, `/api/mirror-roster`, `/api/mirror-reconcile`.
- `platform/lib/store.js` e `platform/lib/relational.js`: collezioni e tabelle relazionali legacy.

### Frontend
- `platform/public/ui/sync.js`: confronto, import CSV e riconciliazione.
- `platform/public/ui/finance.js`: viste ledger importato e confronto InfinityMundi.

Le route `/api/mirror-import`, `/api/mirror-roster` e `/api/mirror-reconcile` sono permanentemente disattivate nel codice QA: `legacyMirrorEnabled()` restituisce sempre `false` e `requireLegacyMirrorEnabled()` risponde sempre HTTP 410, anche se nell'ambiente fosse rimasto `LEGACY_MIRROR_IMPORT_ENABLED=true`. Non esiste più un flag capace di riattivarle. Le voci di confronto sono nascoste, l'importazione mostra soltanto l'avviso di dismissione e l'area socio non contiene più link alla piattaforma esterna. I moduli di parsing/riconciliazione restano nel repository esclusivamente come archivio di migrazione e QA; non sono raggiungibili dalle route operative. Nessun deploy è stato eseguito.

Dopo il reset e la verifica dell'autonomia, il codice legacy non più necessario andrà rimosso dal runtime; il fixture anonimizzato e i test di migrazione resteranno isolati come archivio QA.

## Clean-start: perimetro e protezioni

È stato aggiunto un flusso amministrativo con:
- backup MySQL cifrato con schema e righe persistenti, utenti/account di autenticazione e copia relazionale; le tabelle Better Auth di sessione, verifica e rate limit sono conservate vuote, così il restore non può resuscitare credenziali effimere;
- passphrase scelta dall'amministratore, non memorizzata dal Gestionale;
- copia aggiuntiva obbligatoria in archivio Vercel Blob privato UE, con rilettura e verifica d'integrità; se il token non è configurato o la copia non è leggibile, verifica e clean-start falliscono chiusi con HTTP 503;
- verifica del backup contro database, prefisso tabelle, revisione e impronta dei dati persistenti correnti; i backup V1 precedenti sono ripristinabili senza reintrodurre sessioni, token di verifica o rate limit;
- conferma esplicita `AZZERA`;
- reset transazionale, con controllo che l'amministratore corrente sia fra gli account da conservare.

Il reset conserva amministratori autorizzati, corsi, campagne, lezioni, requisiti documentali, documenti, archivi e audit. Rimuove contatti non amministrativi e i relativi account, revoca tutte le sessioni, azzera iscrizioni, tessere, presenze, pagamenti, uscite, rimborsi, trasferimenti, altri movimenti, code, webhook e dati legacy. Pulisce anche i riferimenti ai docenti eliminati e i metadati InfinityMundi dai corsi.

I documenti e gli archivi restano conservati: gli allegati sono su storage esterno e non fanno parte del dump MySQL. Il reset non li cancella.

Runbook operativo: `platform/docs/clean-start-runbook.md`.

## Backup e ambiente

### Production Railway
- Non risultano backup del volume né PITR.
- Il backup volume manuale non è disponibile con il piano corrente.
- È stato creato un archivio Vercel Blob privato in regione UE.
- `BLOB_READ_WRITE_TOKEN` e una nuova `BACKUP_ENCRYPTION_KEY` sono state predisposte sul servizio Production con deploy sospeso. Il servizio non ha ancora caricato queste variabili nel processo in esecuzione.
- Nessun backup completo Production è stato ancora generato o verificato.

### Beta condivisa
- È stato predisposto il token Blob privato con deploy sospeso.
- La chiave per i checkpoint applicativi era già presente.
- Nessun reset è stato eseguito.

### Verifiche automatizzate
- Ultima suite completa con CI verde sul commit QA `63f794968e9815ec8e4ec2f2248b7abed957822b`: 294 test totali, 257 superati, 0 falliti, 37 saltati; build preview, check e audit dipendenze superati.
- Run suite/build/check, browser desktop/mobile e MySQL: https://github.com/fabioleonardi22-blip/GestionaleArtyou/actions/runs/46812551025
- Il job MySQL 8.4.13 per backup cifrato, rifiuto MyISAM, verifica dell'impronta dopo restore, restore compatibile con vecchi backup senza resuscitare sessioni, archivio relazionale e promemoria è superato: 38 test d'integrazione, 38 superati, 0 fallimenti, 0 saltati (1 backup/restore, 10 relazionali, 27 promemoria). Browser Chromium: 51 sezioni desktop e 51 mobile, zero errori JavaScript.
- Il token dell'archivio privato Blob è stato provato in una sandbox temporanea: upload privato, rilettura e cancellazione riusciti; la sandbox è stata eliminata.

## Gate prima del reset reale

1. Completare con esito positivo sia la suite applicativa sia il job d'integrazione MySQL 8.4.
2. Distribuire il codice QA verificato nell'ambiente isolato e provare il flusso completo di backup privato e clean-start su dati di test.
3. Verificare che l'allowlist degli amministratori Production conservi tutti gli account autorizzati e che possano effettuare nuovamente il login.
4. Generare e verificare il backup del database effettivamente collegato al servizio operativo Production.
5. Eseguire il clean-start prima su ambiente isolato e controllare conteggi, relazioni, corsi, documenti e accessi.
6. Solo dopo questi gate, rilasciare su Main e applicare il reset Production con il flusso protetto.
7. Verificare registrazione, corsi, iscrizioni e pagamenti autonomi dopo la pulizia.

## Stato

- Simulazione importazione: superata.
- Backup completo MySQL e clean-start: implementati nel ramo QA; suite applicativa e integrazione MySQL 8.4.13 superate. La suite Blob verifica `access: private`, rilettura e integrità con storage mock; il piano operativo registra anche una prova precedente su sandbox Blob usa-e-getta. Nessun backup Production è stato generato o verificato in questo run.
- Backup Production effettivo: NON ANCORA GENERATO.
- Reset contatti e transazioni: NON ESEGUITO.
- Rimozione fisica dei moduli legacy: NON ANCORA ESEGUITA; le route sono però bloccate in modo permanente con HTTP 410 e non possono essere riattivate da variabili d'ambiente.
- Main e database Production: codice Main e dati DB non modificati; sono state predisposte soltanto variabili Railway con deploy sospeso.
