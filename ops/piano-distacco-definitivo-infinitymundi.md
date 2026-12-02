# Piano di distacco definitivo da InfinityMundi

Data verifica: 2026-12-02  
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

## Dipendenze legacy e contenimento

### Backend
- `platform/lib/mirror-import.js`: importazione corsi/finanze, riconciliazione movimenti e roster.
- `platform/lib/mirror-users.js`: merge anagrafiche da CSV.
- `platform/server.js`: route `/api/mirror-import`, `/api/mirror-roster`, `/api/mirror-reconcile`.
- `platform/lib/store.js` e `platform/lib/relational.js`: collezioni e tabelle relazionali legacy.

### Frontend
- `platform/public/ui/sync.js`: confronto, import CSV e riconciliazione.
- `platform/public/ui/finance.js`: viste ledger importato e confronto InfinityMundi.

Le route legacy ora richiedono un flag esplicito, disattivato per impostazione predefinita. Quando il flag è disattivato, le voci di confronto sono nascoste e l'importazione mostra soltanto un avviso di dismissione. Su Railway sono state predisposte le variabili `LEGACY_MIRROR_IMPORT_ENABLED=false` per Production e Beta con deploy sospeso. Il codice non è ancora stato distribuito.

Dopo il reset e la verifica dell'autonomia, il codice legacy non più necessario andrà rimosso dal runtime; il fixture anonimizzato e i test di migrazione resteranno isolati come archivio QA.

## Clean-start: perimetro e protezioni

È stato aggiunto un flusso amministrativo con:
- backup MySQL completo cifrato, contenente schema e righe di tutte le tabelle dell'ambiente, account di autenticazione e copia relazionale;
- passphrase scelta dall'amministratore, non memorizzata dal Gestionale;
- copia aggiuntiva in archivio Vercel Blob privato UE, con rilettura e verifica d'integrità;
- verifica del backup contro database, prefisso tabelle, revisione e impronta correnti;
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
- Ultima suite completa: 282 test totali, 245 superati, 0 falliti, 37 saltati.
- Run suite: https://github.com/fabioleonardi22-blip/GestionaleArtyou/actions/runs/46780024836
- Il job separato MySQL 8.4 per export, cifratura, verifica e ripristino è superato: 1 test d'integrazione, 0 fallimenti.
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
- Backup completo MySQL e clean-start: implementati nel ramo QA; suite applicativa e integrazione MySQL 8.4 superate; archivio Blob privato verificato.
- Backup Production effettivo: NON ANCORA GENERATO.
- Reset contatti e transazioni: NON ESEGUITO.
- Rimozione fisica del codice legacy dal runtime: NON ANCORA ESEGUITA; al momento è disattivato da flag.
- Main e database Production: codice Main e dati DB non modificati; sono state predisposte soltanto variabili Railway con deploy sospeso.
