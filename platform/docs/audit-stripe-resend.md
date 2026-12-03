# Audit Stripe (test mode) ed email Resend — beta-operativa

## Variabili attese (solo nomi)
Stripe: `STRIPE_SECRET_KEY` (deve iniziare con `sk_test_`), `STRIPE_WEBHOOK_SECRET`, `APP_ORIGIN`, `ADDITIONAL_APP_ORIGINS` (origini di ritorno).
Email: `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_DELIVERY_ENABLED` (deve essere esattamente `true`), `ARTYOU_ENV=beta` (fuori dalla beta `consultationMode` blocca ogni invio).
Solo test: `STRIPE_API_BASE_URL` (accettato solo `http://127.0.0.1|localhost`, altrimenti 503), `E2E_DOCKER=1`.

## Percorsi verificati nel codice
- `POST /api/checkout` e `/api/membership-checkout`: importo ricalcolato dal server (`lib/payments.js`), prenotazione transazionale, `idempotencyKey` = id prenotazione, sessione riutilizzata se aperta, 503 "esito non verificabile" su errore Stripe (la prenotazione resta e il retry riusa la chiave).
- `POST /api/beta-stripe-test-checkout`: solo beta e solo `sk_test_`, 1 EUR, fixture marcate `testOnly`.
- `POST /api/stripe-webhook`: corpo raw, firma verificata dall'SDK, evento live rifiutato su chiave test, riconciliazione importo/valuta, idempotenza per `event.id` e per sessione, annullamento promemoria nella stessa transazione. 503 senza segreto, 400 su firma/importo errati.
- `lib/auth.js sendEmail`: Resend via `fetch`, timeout 15 s, `Idempotency-Key`, distingue "non tentato" (`notAttempted`), rifiuto 4xx e incerto 5xx (`providerStatus`). Il corpo dell'errore Resend (max 300 caratteri) va nei log; la chiave non viene mai loggata.
- `stripe()` rifiuta qualunque chiave non `sk_test_`: la produzione live richiede una modifica esplicita.

## Osservazioni (nessuna modifica di comportamento applicata)
1. L'SDK Stripe ritenta da solo fino a 2 volte su 5xx/rete: sicuro grazie alla chiave di idempotenza, ma una creazione sessione fallita impiega ~1 s in piu'. Verificato dai test.
2. Un `checkout.session.completed` per sessione non riconducibile a una prenotazione risponde 200 e non viene registrato: il pagamento non e' visibile e non c'e' alert. Da monitorare nei log `[stripe-webhook] processed ... recorded:false`.
3. Un errore di rete/timeout di Resend lascia la bozza "Esito da verificare" (corretto: nessun reinvio automatico).
4. Gli errori di Resend restano nel log con i primi 300 caratteri della risposta del provider, che puo' contenere l'indirizzo destinatario.

## Test automatici aggiunti
- `tests/stripe-resend.e2e.test.js` (sempre in `npm test`, 9 test): mock Stripe locale + SDK reale + eventi firmati (`generateTestHeaderString`); sink Resend su `fetch`.
- `tests/stripe-webhook.http.db.test.js` (solo `npm run test:e2e-payments`, 5 test): `server.js` reale + MySQL 8.4 effimero in docker, webhook HTTP firmato, verifica su DB sintetico.

## Non eseguibile senza prerequisiti
- Sessione Checkout reale su Stripe sandbox e consegna del webhook da Stripe: servono `STRIPE_SECRET_KEY` (sk_test_) e `STRIPE_WEBHOOK_SECRET` reali e un endpoint pubblico della beta (o `stripe listen`). Non verificato.
- Invio reale Resend e dominio mittente verificato: serve `RESEND_API_KEY`/`EMAIL_FROM` reali; l'invio reale e' escluso per vincolo del task.
- Le route `/api/checkout` autenticate non sono esercitate via HTTP (richiedono sessione better-auth); sono coperte a livello di funzioni di libreria con lo stesso flusso.

## Correzioni ai rilievi 2 e 4
- **Rilievo 2 (sessione pagata senza prenotazione)**: `recordStripeEvent` registra ora in `state.stripeAnomalies` (idempotente per `event.id`, max 200) solo id evento, tipo, id sessione, importo, valuta, motivo, stato "Da verificare". Nessuna PII (email e dettagli cliente della sessione non vengono copiati). Una volta sola emette il log `[stripe-webhook] ANOMALY unmatched_paid_session` (cercabile nei log). Risposta webhook sempre 200 `{received:true}`, `webhookEvents` e contratto di pagamento invariati; l'evento puo' essere riconciliato a mano. Le anomalie sopravvivono al ripristino backup.
- **Rilievo 4 (log Resend)**: il log contiene solo stato HTTP, codice tecnico (`name` Resend, solo se `^[a-z0-9_]{1,50}$`), descrizione fissa e id bozza; mai corpo del provider, destinatario, oggetto o chiave. L'errore lanciato espone `providerStatus` e `providerCode`.
