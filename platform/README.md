# Artyou: backend riservato

Struttura del codice, regole e comandi: [docs/architettura.md](docs/architettura.md). Archivio in tabelle MySQL: [docs/piano-archivio-relazionale.md](docs/piano-archivio-relazionale.md).

Backend pubblicato su Railway con MySQL e accesso tramite portale Vercel. Le email restano disattivate. I dati reali non sono nel repository. La demo offline usa esclusivamente dati fittizi.

## Preview senza database

`public/demo.html` è un unico file HTML autonomo, apribile senza MySQL e senza login. Generarlo con `node scripts/build-preview.mjs`. Condivide interfaccia e selettori con la piattaforma; usa soltanto anagrafiche e movimenti fittizi con email `example.test`.

Il selettore in alto permette di passare fra amministratore, docente e allievo. Le modifiche sono simulate nel browser: iscrizioni, presenze, pagamenti manuali, scadenziario, piani originali, serie settimanali, comunicazioni e documenti. Nessuna richiesta raggiunge il backend. Checkout online e importazioni riservate sono bloccati; invii email e caricamenti file sono simulati. Il selettore non è un meccanismo di autenticazione e non è presente nella piattaforma privata.

Il ripristino riguarda soltanto il contenuto fittizio della preview. I salvataggi persistono localmente dove il browser consente lo storage. La verifica visuale su Safari/iPhone resta da svolgere; Vercel ha segnalato accesso al team non autorizzato durante l'ispezione del progetto, quindi questa preview non è stata pubblicata online.

## Avvio

1. Configurare le variabili di `.env.example` sul servizio. Per Railway, `DATABASE_URL=${{MySQL.MYSQL_URL}}` usa il collegamento interno senza copiare credenziali. La connessione esterna TLS richiede certificati verificabili.
2. `npm ci`, poi `npm run migrate`: crea solo tabelle `ag_*`. Nessuna modifica alle tabelle del sito esistente.
3. `npm start` con `PORT` impostata dal servizio.
4. Creare l'accesso iniziale con una delle email in `BOOTSTRAP_ADMIN_EMAILS` (separate da virgola; se vuota vale il fallback `BOOTSTRAP_ADMIN_EMAIL`), verificarla via email e importare il JSON riservato. Dopo l'importazione i ruoli derivano dall'anagrafica importata.
5. Importare iscrizioni/piani e presenze originali. Non impostare `iscrizioniComplete` senza verifica della riconciliazione.

Le migrazioni e la prima importazione privata sono state eseguite. Le iscrizioni e lo storico presenze originali richiedono ancora riconciliazione.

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
- Promemoria di pagamento delle quote del mese (5, 12 e 20, ora di Roma): sezione solo amministratore nel dettaglio iscrizione, invio manuale con conferma, attivazione per iscrizione, storico, esecuzione da Railway cron. Interruttore globale e modalità prova spenti/attivi di default; nessuna email reale senza configurazione esplicita. Vedi docs/promemoria-pagamenti.md.
- Nessuna email durante importazione, nessun addebito eseguito dai test.
- Scadenziario in centesimi: pagamenti parziali, residui, arretrati e crediti; allocazione alle rate più vecchie. Pagamenti futuri esclusi dal saldo odierno. Nuove iscrizioni conservano date/importi; l'amministratore può registrare i piani originali. Nessun saldo attendibile su importazioni incomplete, prezzi mancanti o iscrizioni sospese.
- I piani senza scadenze registrate sono stime: mensile dal giorno d'iscrizione, 3 rate a distanza di 3 mesi, rata unica iniziale. Queste convenzioni devono essere sostituite dai piani originali. Le stime non generano promemoria né checkout.
- Calendario mensile, serie settimanali senza duplicati, spostamenti e annullamenti conservati nello storico. Le presenze registrate impediscono modifiche che ne alterano il contesto.
- Comunicazioni per corso o selezione di utenti, email uniche risolte server-side, modelli, anteprima e bozze individuali; invio una bozza alla volta. Nessun invio massivo implicito.
- Tessere attive stampabili e salvabili in PDF con il dialogo del browser; QR identificativo generato localmente con `qrcode-generator` 2.0.4 (MIT). Il QR non prova validità, non concede accesso e non include email o telefono. Non è un PDF generato dal server.
- Requisiti documentali configurabili, verifica amministrativa e note di correzione. Upload server di PDF/PNG/JPEG fino a 5 MB con controllo firma/MIME; Blob esclusivamente privato, download autenticato come allegato e autorizzato per proprietario/amministratore. Serve `BLOB_READ_WRITE_TOKEN` del nuovo archivio privato; nessun upload reale è stato eseguito. Il controllo firma non sostituisce una scansione malware.
- Guida integrata nei tre ruoli e spiegazioni contestuali. La presenza di un documento obbligatorio è segnalata, ma non è stata inventata una regola che blocchi l'iscrizione senza conferma della configurazione originale.

## Da completare prima dell'uso operativo

- Configurazione runtime/database/email; migrazioni; test browser su desktop e mobile.
- Riconciliazione iscrizioni, pagamenti ambigui e importazione presenze complete.
- Collaudo dei pagamenti tesseramento Stripe test e verifica tessere nell’ambiente privato; PDF generati dal server e lettura QR con fotocamera; connessione Blob e test dei file originali.
- Contabilizzazione completa di spese/rimborsi/trasferimenti, eventuali sconti/rimborsi delle quote e politiche di sospensione.
- Coda di invio con retry, invio batch esplicito e verifica dell'idempotenza lato provider.
- Backup automatici cifrati, archiviazione/ripristino verificati e monitoraggio.
- Istruzioni complete per area e verifica visuale con dati reali dopo la configurazione runtime.

## Tutorial

La DEMO esistente conserva la guida e la copertura di ogni funzione documentata. Il tutorial originale è https://artyou.infinitymundi.it/tutorial e descrive anche comandi rapidi di staging e carta di test: quei comandi non sono accessi operativi alla piattaforma privata. Non attivarli sui dati importati.

## Controlli eseguiti

Test autorizzazione, esclusione dati sensibili nei ruoli membro/docente, CSRF, presenze su corsi non assegnati, importazioni incomplete, importi invalidi. Configurazione Better Auth e sintassi moduli verificate. Nessun test end-to-end con DB reale o email/Stripe è ancora stato eseguito.

Test automatici inclusi per calcoli, scadenze a fine mese, piani registrati, crediti, quote parziali, ruoli, duplicati del calendario, gruppi email, documenti e firme dei file. Il file HTML autonomo è stato verificato anche in un DOM simulato: tre ruoli, rate, iscrizione, presenza, pagamento, serie/annullamenti, composizione di gruppo, verifica/caricamento documenti simulato, invocazione della stampa con QR e guida. Questa verifica non sostituisce il collaudo grafico su desktop e Safari/iPhone né prova un PDF stampato o i servizi reali.
# Servizi, backup e invii

L’amministratore trova il pannello **Servizi e ripristino**. Gli indicatori controllano la presenza della configurazione, non certificano il funzionamento dei provider. MySQL, email, Blob e Stripe richiedono ancora il collaudo nell’ambiente privato.

Impostare `BACKUP_ENCRYPTION_KEY` a 32 byte casuali rappresentati con 64 caratteri esadecimali. Conservare la chiave separatamente e non inserirla nel repository. I backup scaricati sono cifrati AES-256-GCM con autenticazione e IV casuale. Coprono l’archivio gestionale, **non** le tabelle di autenticazione, le password o i contenuti degli allegati Blob. Per il disaster recovery servono anche backup MySQL completi e degli oggetti privati.

Il ripristino richiede amministratore verificato, anteprima del file, conferma e revisione corrente. Un cambiamento nei movimenti finanziari, checkout o webhook blocca il ripristino. Comunicazioni, deduplicazione dei pagamenti, documenti attuali e audit vengono mantenuti. Una copia cifrata precedente al ripristino resta scaricabile nel pannello; non si annidano copie di recupero nei backup successivi. La preview simula lo stesso percorso solo con backup di prova creati nella sessione corrente: non importa archivi privati.

Gli invii salvano prima una prenotazione nel database, poi contattano il servizio email fuori dalla transazione e registrano l’esito. Un secondo clic non può avviare lo stesso invio. Solo gli errori di configurazione che non hanno contattato il provider possono essere riprovati. Timeout, risposte non verificabili e prenotazioni rimaste “In invio” richiedono verifica nel provider: non vengono reinviati automaticamente. “Inviata” significa accettata dal servizio, non consegna certificata alla casella.

## Nuove richieste tessera

La quota viene conservata al momento della richiesta, separatamente dalla campagna. Le tessere originali senza quota non generano pagamenti o saldi presunti. L’amministratore può registrare il residuo esatto ricevuto in Contanti/Bonifico, assegnare un numero distinto e attivare la tessera durante la validità della campagna. Sospensione e incassi conservano lo storico. Il pagamento non attiva automaticamente la tessera; per le richieste nuove le modifiche generiche non possono aggirare il controllo.

Stripe resta in modalità **test**. Il checkout tessera usa il residuo sul server e salva la prenotazione prima della chiamata al provider. Una sessione aperta viene riutilizzata; una creazione senza risposta verificabile blocca ulteriori tentativi e richiede riconciliazione nel provider. Webhook firmati `checkout.session.completed` e `checkout.session.async_payment_succeeded` registrano una sola volta il pagamento effettivamente saldato e di importo/valuta attesi; `checkout.session.expired` chiude una sessione scaduta. Sono gestiti anche webhook arrivati prima della risposta di creazione. Questi percorsi richiedono ancora collaudo con Stripe e MySQL reali. I pagamenti tesseramento sono in `membershipPayments`, separati dalle quote corsi; sono validati durante import/ripristino e visibili soltanto al proprietario e amministratore.

**Verifica tessera** accetta numero, ID o testo JSON del QR dopo il login. Controlla lo stato e le date sul server. L’amministratore può verificare tutte le tessere; il proprietario la propria e un docente quelle degli allievi iscritti ai suoi corsi. Non mostra email o telefono e non permette verifiche pubbliche anonime. Non è ancora uno scanner con fotocamera. La preview include una richiesta fittizia pronta per pagamento manuale e attivazione; usa una nuova chiave di storage per non riutilizzare le vecchie simulazioni.
## Report operativi

Nuova area per amministratore e docente, con autorizzazione server e filtri corso/intervallo. Le iscrizioni attive descrivono lo stato **attuale**, non la popolazione storica ricostruita. Lezioni annullate e date future sono escluse. Le assenze devono essere registrate esplicitamente; caselle non compilate non diventano assenze. La percentuale di presenza usa soltanto registrazioni valide compilate. Duplicati, date d’iscrizione mancanti e pagamenti con data/importo invalidi sono segnalati e non producono valori inventati.

Gli incassi riguardano le quote corsi registrate nelle date selezionate, senza sommare di nuovo i movimenti storici importati o le quote tessere. Stripe test compare separatamente e non incrementa gli incassi reali. Le importazioni non riconciliate restano marcate parziali, anche nei CSV; un report non certifica la completezza delle presenze originali.

I CSV per corsi e allievi riportano periodo, data limite e copertura, con BOM UTF-8, separatore `;`, escape di virgolette e protezione dai valori interpretati come formule. Non esportano email, telefoni, documenti o dati di corsi non assegnati al docente. I vecchi report docenti restano nell’area **Report docenti importati**. Verifica in DOM simulato; collaudo su browser mobile e con database reale ancora da eseguire.
## Controlli archivio

Pannello riservato all’amministratore, in sola lettura, con filtri, pagine di 50 segnalazioni e CSV. Controlla ID/email duplicati, ruoli, riferimenti, capienza, date, scadenze originali, lezioni/presenze incoerenti, importi e date dei pagamenti, numeri tessera e movimenti importati con corso ambiguo. Dati tecnicamente errati e informazioni da verificare sono distinti; “Bloccante” è una priorità diagnostica, non un nuovo blocco imposto dal pannello.

Non modifica l’archivio, non crea collegamenti o incassi, non certifica la completezza e non cambia `iscrizioniComplete`/`presenzeComplete`. Le tessere storiche senza quota producono una segnalazione da verificare, non un debito. Report e CSV non includono password, contenuti esportati, email anagrafiche o percorsi Blob. I risultati sono limitati a 1000 segnalazioni, con priorità ai problemi tecnici; i conteggi comprendono tutte le anomalie rilevate e il limite è esplicitato nel CSV. I dati originali vanno confrontati prima di qualsiasi intervento manuale.

## Avvio con email sospese

Gli invii sono bloccati per impostazione predefinita (`EMAIL_DELIVERY_ENABLED=false`): conferme, recupero password e comunicazioni non contattano il provider. Nell’interfaccia privata la creazione di nuovi account e il recupero password restano disabilitati finché gli invii email non vengono riattivati, evitando account non verificati e inutilizzabili. Gli account già verificati continuano a poter accedere. La preview pubblica usa esclusivamente dati fittizi.

## Accesso tramite Vercel

Impostare la root Vercel a `platform/vercel-portal`, framework Other, senza build o installazione. Il portale inoltra le richieste al backend Railway esistente e non contiene dati privati né credenziali MySQL. A deploy READY, inserire in Railway `ADDITIONAL_APP_ORIGINS` soltanto l’origine HTTPS esatta del dominio Vercel usato per il login, poi applicare la modifica. Non autorizzare wildcard o domini di preview arbitrari. `APP_ORIGIN` resta il dominio Railway: i due ingressi mantengono sessioni separate e usano lo stesso archivio. Controllare health, access-settings e il rifiuto di state senza login dal nuovo dominio; completare anche un login del titolare prima della consegna definitiva.

## Versione offline completa dei flussi dimostrativi

Il file `public/demo.html` contiene CSS, codice e QR incorporati. Non effettua richieste a database, provider o API esterne. Ruoli selezionabili, dati fittizi e storage separato dalla precedente preview. Le modifiche vengono conservate nel browser; se lo storage è indisponibile compare un avviso.

- Pagamenti allievo simulati: saldo del residuo della rata registrata e della quota tessera, senza carte o addebiti. L’attivazione della tessera resta amministrativa.
- Contabilità locale: quote corsi, quote tessere, spese, rimborsi docenti e compensi, filtri di periodo, saldo, risultato per corso e CSV. Tutti i calcoli sono in centesimi; una tessera attiva non è un incasso.
- Riconciliazione esplicita dello storico: collega un movimento a un pagamento con lo stesso importo, escludilo o includilo separatamente. I movimenti non verificati sono esclusi; collegamenti duplicati sono rifiutati. Le spese generali non sono attribuite arbitrariamente ai corsi.
- Backup JSON portabile di dati fittizi, riapribile in una nuova sessione. Validazione delle relazioni e degli importi, anteprima dei conteggi, copia prima del ripristino completo. Nessun import di account reali nella demo pubblica.
- Iscrizioni con piano conservato, calendario e presenze, bozze senza invii, documenti fittizi, stampa PDF/QR e calendario ICS restano disponibili offline. Nessun autentico login, checkout, upload privato o invio email è simulato come un servizio realmente attivo.

Queste aggiunte non attivano provider e non riconciliano i dati riservati del backend. Test automatici specifici coprono duplicati contabili, rate residue, permessi e backup tra sessioni.

## Area socio allineata a InfinityMundi (7 ottobre 2026)

L’area Membro integra home personale, menu Corsi (prove/catalogo/iscrizioni), catalogo per anno con ricerca docente/sede, profilo con telefono secondario e consensi effettivamente importati, iscrizioni con filtro dei corsi terminati, piani e presenze proprie. Calendario, tessere, documenti e pagamenti riutilizzano i percorsi autorizzati già presenti. I corsi storici di un socio rimangono visibili anche se chiusi; il catalogo offre solo corsi pubblicati non cestinati. Il nome del docente viene proiettato separatamente, senza esporre contatti o anagrafiche altrui. La disponibilità deriva dagli aggregati dell’export, oppure dall’intero archivio solo quando le iscrizioni sono complete: mai dal numero di iscrizioni del singolo socio.

In produzione resta attiva la consultazione: nessuna iscrizione, pagamento, modifica profilo o email operativa. Data di importazione e incompletezza sono indicate; saldi non verificabili restano non calcolabili. Le prove non fanno parte degli export disponibili e sono collegate alla pagina originale, senza inventare un calendario. L’account osservato nell’originale non aveva iscrizioni né tessera attiva: i percorsi pieni sono verificati con fixture autorizzate e con la demo, non certificati come identici a schermate originali non osservate. Password e sessioni originali non vengono copiate. Il login del portale resta indipendente.

Il calendario socio dispone di filtro per corso, ritorno al mese corrente e download ICS del filtro selezionato. I pagamenti personali in consultazione distinguono quote corsi e tesseramento, segnalano dati futuri/di prova e mostrano solo piani disponibili. I filtri anno accettano anche diciture testuali importate.

## Primo amministratore Beta/QA (una tantum, senza aprire la registrazione)

`lib/beta-first-admin.js`, eseguito da `migrate.js` all'avvio, è spento di default. Variabili:
`BETA_FIRST_ADMIN_MODE` (`dry-run` o `create`), `BETA_FIRST_ADMIN_EMAIL` (deve essere `fabioleonardi22@gmail.com` ed essere tra gli amministratori bootstrap),
`BETA_FIRST_ADMIN_DB_HOST` e `BETA_FIRST_ADMIN_DB_NAME` (devono coincidere con `DATABASE_URL`, host `*.railway.internal`, e con `SELECT DATABASE()` sulla connessione reale; `RAILWAY_ENVIRONMENT_ID` deve essere quello di QA),
per `create` anche `BETA_FIRST_ADMIN_CONFIRM=CREATE_FIRST_QA_ADMIN` e `BETA_FIRST_ADMIN_PASSWORD` (minimo 12 caratteri, mai loggata).
Con `ARTYOU_ENV` diverso da `beta`, `BETA_SHARED_DB`, `BOOTSTRAP_SIGNUP_OPEN=true`, email attive o Stripe live non fa nulla. È idempotente e non crea nulla se esiste già l'account o un altro amministratore.
Il `dry-run` stampa solo conteggi. Dopo la creazione rimuovere le variabili `BETA_FIRST_ADMIN_*`.

### Lettura del dry-run senza accesso ai log (solo QA, sola lettura)

`migrate.js` scrive una riga `FIRST_ADMIN_BOOTSTRAP {json}` con esito sicuro (stato, `reasonCode`, `wouldCreate`, conteggi; in caso di errore solo tipo e codice).
In alternativa, `GET /internal/beta-first-admin-dry-run` ripete il dry-run (solo SELECT) e risponde con quello stesso JSON. L'endpoint risponde **404** se non sono veri tutti:
`ARTYOU_ENV=beta`, `RAILWAY_ENVIRONMENT_ID` = ambiente QA, `BETA_FIRST_ADMIN_MODE=dry-run`, `BETA_DIAGNOSTIC_SECRET` impostato (almeno 32 caratteri casuali, es. `openssl rand -base64 36`). In Production non è mai raggiungibile.
Il segreto va solo nell'header, mai nell'URL: senza `Authorization: Bearer` corretto risponde 401. Non restituisce email, password, host o messaggi d'errore.
Dopo l'uso rimuovere `BETA_DIAGNOSTIC_SECRET` (l'endpoint torna 404).

```powershell
$s = Read-Host "BETA_DIAGNOSTIC_SECRET" -AsSecureString
$t = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))
Invoke-RestMethod -Uri "https://<dominio-QA>/internal/beta-first-admin-dry-run" -Headers @{ Authorization = "Bearer $t" }
```
