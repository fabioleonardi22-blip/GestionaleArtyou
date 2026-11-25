# Audit integrazione Main — 25 novembre 2026

## Esito: BLOCCATO — non integrare la piattaforma in Main senza chiarire il target

La branch `main` non contiene il gestionale applicativo verificato nella branch QA.

Evidenze verificate:
- `main` contiene un `index.html` da circa 164 KB e un `README.md` che descrive esplicitamente una preview dimostrativa.
- Il README di Main dichiara che i dati sono fittizi e salvati nel browser e che non esistono autenticazione reale, MySQL, email o addebiti.
- In Main non sono presenti `platform/server.js`, `platform/package.json`, `platform/lib/auth.js`, `platform/lib/store.js` né il resto del backend.
- La branch `qa/teacher-e2e-validation-base` introduce 151 file rispetto a Main, inclusa l'intera piattaforma in `platform/`.
- La branch `qa/playwright-test-environment` aggiunge ulteriori modifiche di audit e ricevute rispetto alla base QA.
- La pipeline QA finale è verde (5/5 job); ciò non equivale a testare un'integrazione su Main, perché Main non contiene il codice backend necessario.

## Decisione tecnica

Non copiare automaticamente la cartella `platform/` in Main e non sostituire l'anteprima statica: sarebbe una migrazione architetturale, non un semplice merge, e non è dimostrato che il branch Main sia il target di deploy del gestionale reale.

La branch `integration/main-qa-audit-2026-11-25` è stata creata da Main per isolare questa verifica. Non sono state modificate Main, la preview esistente o la produzione.

## Prerequisito per proseguire

Confermare quale repository/branch alimenta il gestionale operativo e quale deve essere il target di promozione. Se Main deve diventare il sorgente della piattaforma completa, pianificare una migrazione esplicita della piattaforma e della sua configurazione Vercel/Railway, con verifica separata di routing, build, variabili d'ambiente, database e rollback.
