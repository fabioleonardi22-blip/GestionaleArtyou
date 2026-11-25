# Gestionale Artyou

Repository del gestionale operativo Artyou. L'applicazione completa è in `platform/`.

## Avvio locale

```bash
cd platform
npm ci
npm run check
npm test
npm start
```

Configurare le variabili a partire da `platform/.env.example`. Non committare segreti o dati reali.

## Installazione nuova

La nuova installazione parte senza soci, formatori, corsi, iscrizioni, pagamenti o ricevute. Non importare backup o esportazioni provenienti da InfinityMundi. Per la procedura di primo amministratore e i controlli prima delle iscrizioni pubbliche, consultare [FRESH-INSTALL.md](FRESH-INSTALL.md).

## Preview dimostrativa

Il file `index.html` alla radice resta una preview statica separata e non è il gestionale operativo. Non usarla come destinazione di produzione.
