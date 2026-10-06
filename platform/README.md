# Artyou: backend riservato

Versione preparata, non ancora operativa online. Richiede MySQL, origin HTTPS, segreto Better Auth e invio email. I dati reali non sono nel repository.

## Preview senza database

`public/demo.html` è un unico file HTML autonomo, apribile senza MySQL e senza login. Generarlo con `node scripts/build-preview.mjs`. Condivide interfaccia e selettori con la piattaforma; usa soltanto anagrafiche e movimenti fittizi con email `example.test`.

Il selettore in alto permette di passare fra amministratore, docente e allievo. Le modifiche sono simulate nel browser: iscrizioni, presenze, pagamenti manuali, profilo e preparazione di promemoria. Nessuna richiesta raggiunge il backend. Checkout online e importazioni riservate sono bloccati; invii email marcati come simulati. Il selettore non è un meccanismo di autenticazione e non è presente nella piattaforma privata.

Il ripristino riguarda soltanto il contenuto fittizio della preview. I salvataggi persistono localmente dove il browser consente lo storage. La verifica visuale su Safari/iPhone resta da svolgere; Vercel ha segnalato accesso al team non autorizzato durante l'ispezione del progetto, quindi questa preview non è stata pubblicata online.

## Avvio

1. Configurare le variabili di `.env.example` sul servizio. Per Railway, `DATABASE_URL=${{MySQL.MYSQL_URL}}` usa il collegamento interno senza copiare credenziali. La connessione esterna TLS richiede certificati verificabili.
2. `npm ci`, poi `npm run migrate`: crea solo tabelle `ag_*`. Nessuna modifica alle tabelle del sito esistente.
3. `npm start` con `PORT` impostata dal servizio.
4. Creare l'accesso iniziale con l'email `BOOTSTRAP_ADMIN_EMAIL`, verificarla via email e importare il JSON riservato. Dopo l'importazione i ruoli derivano dall'anagrafica importata.
5. Importare iscrizioni/piani e presenze originali. Non impostare `iscrizioniComplete` senza verifica della riconciliazione.

Le migrazioni non sono state eseguite: configurazione runtime non disponibile. Railway ha rifiutato un nuovo servizio per limite di risorse del piano gratuito.

## Implementato nel codice

- Better Auth: password, verifica email, recupero, sessioni e rate limit su database.
- Autorizzazione verificata server: membro, docente, amministratore; email unica associata all'anagrafica.
- Dati JSON in MySQL con transazioni, lock e revisioni; importazione riservata con controlli relazionali.
- Corsi, utenti, campagne, tessere, iscrizioni, calendario, presenze, pagamenti manuali, movimenti e report importati.
- Moduli con nomi e selettori relazionali; profilo personale limitato a telefono/taglia; calendario scaricabile ICS con date e orario in descrizione.
- Modifica delle lezioni riservata ai docenti assegnati; richieste tessera limitate a campagne valide e con importo verificato.
- Importazione con conteggi prima della conferma e download del backup attuale; iscrizioni disabilitate in UI quando la riconciliazione è incompleta.
- Stripe test: prezzi decisi dal server, firma webhook e registrazione idempotente; nessuna chiave live accettata.
- Promemoria: preparazione di bozze deduplicate; invio di una bozza su comando amministratore con Resend configurato.
- Nessuna email durante importazione, nessun addebito eseguito dai test.

## Da completare prima dell'uso operativo

- Configurazione runtime/database/email; migrazioni; test browser su desktop e mobile.
- Riconciliazione iscrizioni, pagamenti ambigui e importazione presenze complete.
- Pagamenti tesseramento online, PDF/QR, contenuto allegati e connessione Blob privato.
- Scadenziario con pagamenti parziali e contabilizzazione completa di spese/rimborsi/trasferimenti.
- Invio comunicazioni di gruppo con destinatari verificati, coda con retry e idempotenza lato provider.
- Backup automatici cifrati, archiviazione/ripristino verificati e monitoraggio.
- Istruzioni complete per area e verifica visuale con dati reali dopo la configurazione runtime.

## Tutorial

La DEMO esistente conserva la guida e la copertura di ogni funzione documentata. Il tutorial originale è https://artyou.infinitymundi.it/tutorial e descrive anche comandi rapidi di staging e carta di test: quei comandi non sono accessi operativi alla piattaforma privata. Non attivarli sui dati importati.

## Controlli eseguiti

Test autorizzazione, esclusione dati sensibili nei ruoli membro/docente, CSRF, presenze su corsi non assegnati, importazioni incomplete, importi invalidi. Configurazione Better Auth e sintassi moduli verificate. Nessun test end-to-end con DB reale o email/Stripe è ancora stato eseguito.

19 test automatici superati, inclusi i flussi dimostrativi dei tre ruoli. Il file HTML autonomo è stato verificato anche in un DOM simulato: caricamento, cambio ruolo, iscrizione, presenza, pagamento manuale e invio simulato funzionano senza richieste di rete. Questa verifica non sostituisce il collaudo grafico su desktop e Safari/iPhone.
