# Promemoria di pagamento

Promemoria email per la quota del mese corrente ancora non saldata. Solo ambiente `test` / branch `beta-operativa`.
Stato predefinito: nessuna email reale, nessun promemoria automatico attivo.

## Cosa fa

- Sezione "Promemoria di pagamento" nel dettaglio iscrizione (Pagamenti corso e scheda corso), visibile e usabile solo da Amministratore: mese, importo dovuto, stato, destinatario (mascherato), prossimo promemoria, automatici sì/no, storico.
- Azioni: "Invia promemoria ora" (con conferma) e "Attiva/Disattiva promemoria automatici" per iscrizione.
- Invio automatico il 5, 12 e 20 del mese, fuso Europe/Rome, tra le 09:00 e le 21:00 di Roma.
- Importo: somma dei residui delle rate del mese corrente dopo l'allocazione dei pagamenti (`enrollmentDues`). Non crea addebiti né quote: l'email rimanda al portale (`APP_ORIGIN`), dove il checkout Stripe esistente riusa la sessione aperta.
- Piani stimati (non registrati) non generano promemoria, come per `/api/reminders`.

## Controlli prima di ogni invio (su stato riletto)

Utente attivo, email valida, iscrizione non sospesa/annullata, quota non condonata/annullata/esente, importo residuo maggiore di zero nel mese corrente, promemoria automatici attivi (solo per invii automatici). Se un controllo fallisce il tentativo è registrato come `suppressed` con il motivo.

## Pagamento confermato

- Webhook Stripe: nella stessa transazione che registra il pagamento, i promemoria `claimed` dell'iscrizione diventano `cancelled`.
- Riconciliazione / pagamento manuale: dopo il salvataggio, i promemoria aperti vengono rivalutati e annullati se non c'è più importo dovuto.
- Il passaggio `claimed -> sending` è un UPDATE condizionale atomico: se l'annullamento arriva prima, l'invio non parte.

## Tabelle (migrazione `npm run migrate`, tutte `CREATE TABLE IF NOT EXISTS`)

| Tabella | Scopo |
| --- | --- |
| `ag_payment_reminder_settings` | attivazione automatica per iscrizione, con chi e quando |
| `ag_payment_reminders` | un promemoria per chiave di idempotenza univoca |
| `ag_payment_reminder_attempts` | ogni tentativo, esito del provider, orario |
| `ag_payment_reminder_audit` | azioni amministrative (invio, attiva/disattiva) con attore |

Chiavi: `auto:<iscrizione>:<AAAA-MM>:<slot>:<modalità>` e `manual:<iscrizione>:<requestId>:<modalità>`. La modalità fa parte della chiave: le simulazioni non consumano lo slot reale.

Stati: `claimed -> sending -> sent | failed | not_attempted | unknown`, oppure `claimed -> dry_run | suppressed | cancelled`.
`failed` (errore 4xx del provider) è ritentato dagli automatici fino a 3 volte. `unknown` (5xx, timeout, nessun id del provider) non viene mai rinviato in automatico. `not_attempted` (provider non configurato) è ritentabile. Un errore del provider non è mai registrato come `sent`.
Invio manuale: stesso `requestId` restituisce l'esito esistente; un secondo invio reale entro 12 ore risponde 409.

## Variabili d'ambiente (solo nomi, nessun valore segreto)

| Variabile | Default | Significato |
| --- | --- | --- |
| `PAYMENT_REMINDERS_ENABLED` | `false` | interruttore globale; solo `true` lo accende. Spento: lo scheduler esce subito e gli invii manuali sono solo simulazioni |
| `PAYMENT_REMINDERS_MODE` | `dry-run` | `live` per invii reali; altrimenti tutto è simulato e registrato come `dry_run` |
| `PAYMENT_REMINDERS_ALLOWLIST` | vuoto | con `ARTYOU_ENV=beta` e `live`, gli unici indirizzi a cui si può scrivere |
| `PAYMENT_REMINDERS_DEFAULT_ENABLED` | `false` | opt-in: senza una scelta esplicita dell'amministratore le iscrizioni (anche nuove) non ricevono promemoria automatici. Solo il valore `true` le include tutte. Le scelte già salvate nella tabella impostazioni non cambiano mai con questa variabile |
| `EMAIL_DELIVERY_ENABLED`, `RESEND_API_KEY`, `EMAIL_FROM` | esistenti | necessarie per `live` |
| `APP_ORIGIN` | esistente | indirizzo del portale nel link dell'email |

Invio reale solo se: `PAYMENT_REMINDERS_ENABLED=true`, `PAYMENT_REMINDERS_MODE=live`, `EMAIL_DELIVERY_ENABLED=true`, chiave e mittente presenti e, in beta, destinatario in allowlist.

## Railway cron (da creare a mano, non è stato creato)

Un servizio cron nel progetto di test, stesso repository e branch `beta-operativa`, root `platform`:

- Start command: `node scripts/run-payment-reminders.mjs`
- Schedule: `15 8,14 * * *` (UTC). Lo script decide in base alla data di Roma; la seconda esecuzione ritenta gli invii `failed`.
- Variabili: le stesse del servizio `gestionale-test` (database, Resend, `PAYMENT_REMINDERS_*`).
- Lo script stampa solo conteggi JSON, mai email, nomi o importi. Nessun timer in memoria.

## Per attivare in test (dopo approvazione)

1. La migrazione (`migrate.js`, tabelle nuove con `IF NOT EXISTS`) gira prima di ogni avvio del servizio `gestionale-test`, sul database di quel servizio.
2. Impostare `PAYMENT_REMINDERS_ENABLED=true` con `MODE=dry-run` e verificare lo storico per qualche giorno.
3. Solo poi `MODE=live` con `PAYMENT_REMINDERS_ALLOWLIST` e consegna email abilitata.

## Ipotesi da confermare

- Il modello dati non ha campi di stato per quota condonata/annullata: sono riconosciuti `condonata`, `annullata`, `esente` o uno `stato` equivalente sulla rata; analogamente per iscrizioni sospese/annullate e utenti inattivi. Da allineare ai campi reali.
- Opt-in di default (`PAYMENT_REMINDERS_DEFAULT_ENABLED=false`): un amministratore deve attivare ogni iscrizione. L'invio manuale non dipende da questa scelta.
- Finestra residua tra l'ultimo controllo e il passaggio `sending`: un pagamento confermato in quei millisecondi può non annullare l'email.

## Test

`tests/payment-reminder-rules.test.js` (orari, DST, soglie, idoneità, ruoli) e `tests/payment-reminders.db.test.js` (MySQL: idempotenza, claim concorrenti, errori del provider, annullamento da webhook, rotte solo admin).
Con database: `TEST_DATABASE_URL=mysql://… node --test --test-concurrency=1 tests/payment-reminders.db.test.js`. Non lanciare `npm test` con `TEST_DATABASE_URL` impostato: i file di test condividono il database.
