# Migrazione dell’archivio e classificazione degli ambienti

Stato 10 ottobre 2026: preparazione, non attivata sui dati reali.

## Verificato

Railway `genuine-liberation`, ambiente `production`: servizio `gestionaleartyou-beta`, repository GestionaleArtyou, ramo beta-operativa. Il nome beta non identifica un ambiente di test: il servizio è distribuito in production e va trattato come potenzialmente operativo. Sono presenti ARTYOU_ENV, BETA_SHARED_DB e DATABASE_URL, ma il connettore OAuth ne nasconde i valori. Non è stato possibile identificare il namespace MySQL effettivo o provare che beta_ag_state sia una copia dismessa.

Il ramo piattaforma-funzionale contiene il portale Vercel con rewrite verso questo servizio. Il ramo beta-operativa contiene un vecchio target comfortable-celebration nel file del portale: non pubblicare quel file su Vercel. Il dominio canonico previsto è https://gestionaleartyou.vercel.app; Railway può rimanere il backend. Una riscrittura nel repository non certifica la configurazione live.

## Implementazione in questa modifica

- Migrazione di tutte le sezioni in ag_records (o beta_ag_records nello stesso namespace): una riga per elemento, conservando metadati, ordine, sezioni vuote e ID ripetuti dell’audit. Confronto integrale prima del commit.
- Scrittura dei soli record cambiati; nessuna riscrittura di ag_state. Modalità esplicita AG_STORAGE=records; non attiva automaticamente.
- Salvataggi del profilo su righe indipendenti, con revisione per record: una modifica a un’altra persona non genera conflitto. Una modifica allo stesso profilo continua a richiedere aggiornamento.
- Blocco dei vecchi writer tramite trigger dopo il passaggio; un processo configurato sulla fonte JSON ritirata fallisce esplicitamente.
- Classificazione esplicita DEPLOYMENT_ROLE, namespace e modalità nel pannello API operations dell’amministratore.
- Audit in sola lettura dei due namespace, con conteggi e digest senza dati personali nei log.

## Limiti ancora da risolvere

Questa è una migrazione iniziale con salvataggio indipendente dei profili. Gli altri workflow mantengono una barriera esclusiva e la revisione globale per proteggere disponibilità posti, unicità delle email, ruoli, pagamenti, idempotenza e ripristini. Le loro letture e il calcolo della differenza ricostruiscono ancora l’archivio. Anche il middleware di autenticazione legge ancora lo stato completo. Non dichiarare completata la normalizzazione del gestionale o risolta la concorrenza per amministratore/docente; servono query mirate e transazioni per aggregato per le restanti operazioni.

Il mirror ag_users/ag_payments non viene aggiornato in modalità records e non è una fonte autorevole. Spegnere AG_RELATIONAL_MIRROR al passaggio; eventuali consumatori esterni di quel mirror vanno prima individuati.

Nessun collaudo MySQL reale, nessun ripristino isolato, nessuna pulizia beta e nessun deploy sono stati eseguiti. I test SQL simulati non verificano trigger, lock InnoDB o prestazioni live.

## Sequenza operativa

1. Sul backend autenticato leggere DATABASE_URL, ARTYOU_ENV, BETA_SHARED_DB senza stamparli. Identificare database e namespace delle due URL. Eseguire `node scripts/audit-storage-namespaces.mjs` in sola lettura. Controllare account, sessioni e integrazioni per identificare la fonte di lavoro.
2. Salvare dump SQL completo, incluse tabelle auth, trigger e record; effettuare ripristino isolato e confronti. Conservare chiavi backup e oggetti allegati separatamente.
3. Completare le restanti transazioni per aggregato prima di considerare risolto il problema globale. Collaudare due amministratori/docenti simultanei, doppio pagamento, iscrizione all’ultimo posto, stesso profilo, ritiro autorizzazioni, modifiche calendario/presenze e ripristino in parallelo.
4. Deploy del codice aggiornato con AG_STORAGE=archive. Eseguire `npm run migrate:records` per preparazione e confronto, poi collaudo isolato con MySQL effettivo.
5. Per un passaggio esplicito, dopo backup e restore verificati: `RECORD_STORAGE_BACKUP_VERIFIED=true npm run migrate:records -- --activate`, quindi configurare AG_STORAGE=records e AG_RELATIONAL_MIRROR=false. Una breve indisponibilità controllata è preferibile a writer su due fonti. I vecchi processi restano bloccati dai trigger.
6. Confermare accessi esistenti, conteggi, importi, riferimenti e URL canonico. Gli account e le password restano nelle stesse tabelle auth; non spostarle o ricrearle solo per cambiare nome al servizio.
7. Se il namespace beta_ è la fonte operativa, conservarlo come tale fino a una migrazione completa con autenticazione verificata. Se è una copia realmente dismessa, archiviarla nel backup e rimuoverla solo dopo aver escluso lettori/writer. Il laboratorio deve usare un database separato con dati anonimizzati; non creare un’altra copia dei soci reali.

## Recupero

Dopo l’attivazione ag_state resta uno snapshot precedente, quindi impostare semplicemente AG_STORAGE=archive perderebbe le modifiche successive. Prima di un ritorno al JSON: sospendere writer, fare un nuovo backup, ricostruire lo stato corrente dai record, verificare il confronto, rimuovere i trigger di protezione in modo controllato e aggiornare fonte/revisione nella stessa finestra. Non eliminare ag_records o le tabelle beta_ per tentare un rollback.
