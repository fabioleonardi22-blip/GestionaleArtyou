# Audit sicurezza — GestionaleArtyou (ramo QA)

Data: 24 novembre 2026  
Ambito: revisione del codice presente in `qa/playwright-test-environment`. Nessuna verifica o modifica a beta operativa o produzione.

## Esito sintetico

- Audit dipendenze npm dopo remediation: **0 vulnerabilità note** nel report verificato.
- Build, controlli statici, test unitari e integrazione: superati nella pipeline precedente.
- Test Playwright smoke, autenticazione e database relazionale: superati nella pipeline completa precedente.
- Correzione applicata in questo audit: privilegi GitHub Actions ridotti al minimo necessario.
- Pipeline di conferma dopo la modifica dei privilegi: in esecuzione al momento della stesura; il suo esito deve essere verificato prima della chiusura formale.

## Controlli eseguiti

1. Dipendenze: `npm audit` sul lockfile aggiornato e job di remediation con `npm audit --audit-level=moderate`.
2. Autenticazione: verifica della sessione, email verificata, associazione univoca con l'anagrafica, protezione delle registrazioni riservate e password minima di 12 caratteri.
3. Autorizzazioni: controlli server-side per ruoli, visibilità dei dati, accesso dei docenti ai soli corsi assegnati, dati personali e documenti.
4. CSRF e intestazioni: controllo dell'origine per le richieste non sicure e intestazioni CSP, anti-framing, no-sniff, no-store e referrer policy.
5. Operazioni sensibili: controlli amministrativi per backup, ripristino, importazioni, riconciliazioni e gestione ruoli; protezione dei dati finanziari nel ripristino.
6. Documenti: riconoscimento della firma dei file PDF/PNG/JPEG, limite dimensione, storage privato e controllo del proprietario in lettura.
7. Pagamenti e comunicazioni: idempotenza dei tentativi Stripe, verifica firma webhook e gestione degli invii email senza reinvio automatico in caso di esito incerto.
8. Database: test relazionali eseguiti su MySQL effimero CI, non sul database condiviso.

## Correzione applicata

Nel workflow `.github/workflows/test-environment-playwright.yml`:
- permesso predefinito del workflow: `contents: read`;
- permesso `contents: write` assegnato soltanto al job `dependency-remediation`, che deve committare il lockfile aggiornato sul ramo QA.

Commit: `c582e6066fe42d83168641e020f0b709d078b531`.

## Rischi residui e raccomandazioni

Questi punti non risultano come vulnerabilità confermate dai test eseguiti; sono limiti di copertura o miglioramenti consigliati.

- **Rate limiting applicativo:** il limite per registrazione/riscatto codice è in memoria del processo. In presenza di più repliche non costituisce un limite condiviso e persistente. Valutare un rate limiter distribuito o database-backed, con limiti anche per endpoint sensibili.
- **Dipendenze GitHub Actions:** i workflow usano tag major (`@v4`) per le action. Per una supply-chain più rigorosa, fissare le action a commit SHA verificati e aggiornarli tramite automazione controllata.
- **Copertura sicurezza:** la pipeline non dimostra l'esecuzione di SAST/CodeQL, secret scanning, DAST esterno o penetration test. Pianificare questi controlli prima di una certificazione o di un'affermazione di sicurezza completa.
- **Configurazione runtime:** questo audit del codice non ha verificato il contenuto dei secret, le policy del provider, i backup SQL esterni, la configurazione TLS/DNS o i permessi effettivi degli account cloud.
- **Test E2E:** i test autenticati verificano soprattutto il percorso amministratore; aggiungere casi browser negativi per membro/docente, accesso a record altrui, restore/import non autorizzati e limiti di abuso.
- **Audit npm:** il job `dependency-audit` produce un report anche in presenza di errori per conservarne l'output; il blocco effettivo è affidato al job separato `dependency-remediation`, che esegue l'audit con soglia e fallisce se restano advisory moderate o superiori.

## Confini e decisione

L'esito positivo di `npm audit` significa che non risultano advisory note per le dipendenze risolte dal lockfile al momento del controllo; non equivale a una certificazione di assenza di vulnerabilità nel software.

La chiusura dell'audit tecnico QA è subordinata alla pipeline di conferma dopo la modifica dei permessi. Restano esclusi merge, deploy e modifiche a beta/produzione, che richiedono autorizzazione separata.
