# Archivio del gestionale: da un unico JSON a tabelle relazionali

Audit del 10 ottobre 2026, problema M11.

## Situazione

Tutto l'archivio (soci, corsi, iscrizioni, presenze, pagamenti, tessere, documenti, audit) è una sola riga JSON in `ag_state`, fino a 15 MB. Ogni modifica blocca e riscrive l'intera riga (`SELECT … FOR UPDATE`), quindi:

- due persone che salvano insieme ricevono «Dati modificati da un altro utente»;
- il database non può controllare riferimenti, duplicati o importi;
- con la crescita dei soci ogni salvataggio diventa più lento.

## Strategia: doppia scrittura, poi letture, poi spegnimento del JSON

1. **Copia relazionale (fatto in questa PR, dietro flag).** Con `AG_RELATIONAL_MIRROR=true`, ogni salvataggio scrive anche `ag_users` e `ag_payments` nella stessa transazione. `ag_state` resta l'unica fonte autorevole. Spegnendo il flag si torna esattamente a prima.
2. **Verifica.** Per almeno due settimane si confrontano conteggi e somme tra JSON e tabelle (per esempio somma di `importo_cent` per iscrizione) con un controllo automatico nel pannello «Controlli archivio».
3. **Letture.** Report, scadenziario e ricerche leggono da `ag_users` e `ag_payments`. Le scritture continuano su entrambi.
4. **Altre collezioni,** nell'ordine: corsi, iscrizioni, lezioni e presenze (con chiavi esterne), tessere e pagamenti tessera, documenti. Ogni collezione ripete i passi 1–3.
5. **Scrittura diretta.** Quando tutte le collezioni hanno la propria tabella, i salvataggi avvengono per riga, con lock solo sui record toccati. `ag_state` resta come istantanea per backup e ripristino, poi viene dismesso.

## Regole per ogni passo

- Ogni tabella nuova nasce in `migrate.js` (`CREATE TABLE IF NOT EXISTS`), mai a runtime.
- Importi in centesimi (`BIGINT`), date `DATE`/`DATETIME`, email minuscole.
- Una collezione passa alla lettura relazionale solo dopo almeno 14 giorni senza differenze.
- Un flag per collezione, così ogni passo si può annullare da solo.

## Da decidere

- Se tenere il nome dei soci anche nelle tabelle relazionali o solo in `ag_users`.
- Quando spostare l'audit, che oggi cresce dentro il JSON senza limite.
