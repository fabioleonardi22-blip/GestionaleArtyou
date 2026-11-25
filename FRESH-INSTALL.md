# Nuova installazione Artyou — checklist

Questa installazione è destinata a sostituire progressivamente InfinityMundi, senza trasferire i dati del vecchio sistema.

## Stato iniziale atteso

- Nessun utente, socio o formatore preinserito.
- Nessun corso, campagna, tesseramento, iscrizione o presenza preinserita.
- Nessun pagamento, movimento contabile, rimborso o ricevuta preinserita.
- Nessun account autenticato preesistente.
- Nessun import automatico, mirror o sincronizzazione verso InfinityMundi.

Il seed applicativo restituisce collezioni vuote. Il middleware blocca gli endpoint `/api/mirror*` con HTTP 410. In questa installazione la variabile deve restare `LEGACY_MIRROR_IMPORT_ENABLED=false`. Le schermate di importazione, confronto e riconciliazione InfinityMundi sono nascoste; la pagina Backup e ripristino resta dedicata agli archivi Artyou.

## Database

1. Creare un database MySQL nuovo, dedicato a questa installazione.
2. Configurare `DATABASE_URL`, `APP_ORIGIN`, `CANONICAL_APP_ORIGIN` (dominio Vercel del portale), `PORT=3000` e, se necessario, `MYSQL_SSL=true`.
3. Non riutilizzare database, credenziali, dump o volumi di InfinityMundi o delle vecchie installazioni.
4. Avviare le migrazioni previste dal progetto con `npm run migrate`.
5. Verificare che lo stato applicativo iniziale abbia tutte le collezioni vuote e che le tabelle auth non contengano account.

Non eseguire operazioni di reset o cancellazione su database già esistenti.

## Primo amministratore

- Impostare `BOOTSTRAP_ADMIN_EMAILS` con gli indirizzi autorizzati separati da virgola. È supportato anche `BOOTSTRAP_ADMIN_EMAIL` per compatibilità con installazioni precedenti.
- Mantenere `BOOTSTRAP_SIGNUP_OPEN=false` finché non è stata predisposta la procedura controllata di creazione dell'account iniziale.
- Impostare `PUBLIC_REGISTRATION_ENABLED=false`: il blocco è applicato sia all'endpoint pubblico sia alla creazione diretta di account Better Auth.
- Per il bootstrap, abilitare temporaneamente soltanto `BOOTSTRAP_SIGNUP_OPEN=true` in un ambiente isolato e con accesso controllato. Il server accetta esclusivamente gli indirizzi esatti presenti in `BOOTSTRAP_ADMIN_EMAILS` (separati da virgola), crea ciascun account iniziale verificato e non apre le registrazioni studenti.
- Riportare immediatamente `BOOTSTRAP_SIGNUP_OPEN=false` dopo la creazione dell'account. `PUBLIC_REGISTRATION_ENABLED` resta sempre `false` fino alla decisione successiva ai collaudi.
- Al primo accesso, creare nell'anagrafica il record permanente dell'amministratore con la stessa email e il ruolo Amministratore, prima di creare altri utenti. In questo modo l'accesso non dipende più dal bootstrap temporaneo.
- La registrazione studenti resta disattivata fino al completamento dei collaudi; per aprirla in seguito, modificare esclusivamente `PUBLIC_REGISTRATION_ENABLED` dopo approvazione.
- Non lasciare mai la registrazione di bootstrap aperta su un dominio pubblico.

## Iscrizioni e pagamenti

Non aprire le iscrizioni pubbliche e non abilitare Stripe, email transazionali o ricevute prima di aver verificato:
- creazione e accesso dell'amministratore;
- creazione di formatori e corsi;
- registrazione e iscrizione di un utente di prova;
- permessi distinti amministratore / formatore / studente;
- webhook di pagamento idempotente in ambiente di test;
- invio email e download ricevute di prova;
- backup e ripristino su un database di test.

Le ricevute attuali sono documenti non fiscali: la loro configurazione e validità amministrativo-contabile vanno confermate con il consulente dell'associazione.

## Separazione ambienti

La configurazione di test non deve condividere database, storage, chiavi Stripe, credenziali email o segreti con la produzione. La promozione a produzione e il cambio DNS/deployment sono passaggi separati e richiedono una verifica esplicita.
