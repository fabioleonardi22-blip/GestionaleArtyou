# Archivio del gestionale: da un unico JSON a tabelle relazionali

Audit del 10 ottobre 2026 (problema M11), aggiornato l'11 ottobre 2026 con la fase 2 della ristrutturazione.

## Situazione di partenza

Tutto l'archivio (soci, corsi, iscrizioni, presenze, pagamenti, tessere, documenti, audit) è una sola riga JSON in `ag_state`, fino a 15 MB. Ogni modifica blocca e riscrive l'intera riga (`SELECT … FOR UPDATE`), quindi:

- due persone che salvano insieme ricevono «Dati modificati da un altro utente»;
- il database non può controllare riferimenti, duplicati o importi;
- ogni richiesta API scaricava e analizzava l'intero archivio;
- con la crescita dei soci ogni salvataggio diventa più lento.

## Cosa c'è ora (fase 2)

**Copia completa in tabelle.** `lib/relational.js` tiene una copia fedele di **tutte** le 24 collezioni, una tabella per collezione:

| Tabella | Contenuto |
|---|---|
| `ag_rec_<collezione>` (es. `ag_rec_payments`, `ag_rec_membership_payments`) | una riga per record: chiave, posizione, JSON esatto del record (`record`), impronta SHA-256, revisione e colonne tipizzate indicizzate |
| `ag_rec_root` | i valori dello stato che non sono liste (`importMetadata`, `sourceExports`, …) |
| `ag_rec_meta` | per ogni collezione: revisione copiata, numero di righe, impronta complessiva |

Colonne tipizzate (per ricerche e controlli SQL): utenti (`email` minuscola, `ruolo`), corsi (`docente`, `stato`, `inizio`, `fine`, `posti`), iscrizioni (`utente`, `corso`, `piano`, `sospesa`), lezioni (`corso`, `data`), presenze (`lezione`, `iscrizione`, `presente`), pagamenti, quote tessera, spese, rimborsi e trasferimenti (`importo_cent` in centesimi, `data`), tessere, campagne, documenti. Un valore non interpretabile diventa `NULL` nella colonna; il dato originale resta intatto nel JSON del record.

**Chiavi.** Se tutti i record di una collezione hanno un `id` unico, la riga è identificata dall'id e un salvataggio riscrive solo i record cambiati. Se no (audit, o id duplicati), si usa la posizione nella lista.

**Garanzie, verificate dai test su database vero (`tests/relational.db.test.js`):**

- `ag_state` resta la fonte autorevole e non viene mai modificato da questo modulo.
- Lo stato ricostruito dalle tabelle è identico al JSON (stesso ordine, stesse chiavi, stessi valori).
- Un errore della copia non blocca il salvataggio: la copia è isolata da un savepoint, resta indietro di una revisione e si ripara da sola al salvataggio successivo.
- La lettura dalle tabelle avviene solo se tutte le collezioni hanno la stessa revisione del JSON; altrimenti, o in caso di errore, si legge il JSON.
- Modifiche manuali alle tabelle vengono rilevate dal controllo; il riallineamento completo le ripara.
- Salvataggi contemporanei restano serializzati: nessuno va perso.

**Cache in memoria.** `readState()` legge prima solo il numero di revisione: se è invariato restituisce una copia dello stato già in memoria invece di riscaricare l'intero archivio. Ogni scrittura (anche da script) incrementa la revisione, quindi la cache non può restare indietro.

**Costo misurato** (archivio di prova da 3,8 MB con 50.000 record, MariaDB locale): salvataggio solo JSON ≈ 140 ms; con la copia attiva ≈ 220 ms. Il primo salvataggio dopo l'attivazione copia tutto l'archivio (≈ 2 s).

## Attivazione in produzione, passo per passo

Nessun passo cancella dati. Ognuno si annulla togliendo la variabile.

1. **Backup.** Scaricare un backup completo di MySQL da Railway (oltre al backup cifrato del pannello).
2. **Deploy di questa versione.** La migrazione crea solo le tabelle `ag_rec_*` vuote. Senza variabili nuove il comportamento è identico a prima, tranne la cache in lettura.
3. **Copia attiva:** impostare `AG_RELATIONAL_MIRROR=true` su Railway. Il primo salvataggio riempie le tabelle; per farlo subito: `node scripts/relational-check.mjs --rebuild`.
4. **Verifica per almeno 14 giorni:** `node scripts/relational-check.mjs --deep`, oppure `GET /api/relational-check?deep=1` da amministratore. Deve risultare `ALLINEATA`. In caso di differenze: `POST /api/relational-rebuild`, poi indagare sulla causa.
5. **Lettura dalle tabelle:** impostare anche `AG_RELATIONAL_READ=true`. Le scritture continuano su JSON e tabelle insieme.
6. **Annullare:** togliere `AG_RELATIONAL_READ` e poi `AG_RELATIONAL_MIRROR`. Le tabelle possono restare: non sono più lette né scritte.

Le vecchie tabelle `ag_users` e `ag_payments` del primo passo non sono più usate né cancellate.

## Conflitti per record (fase 4)

Prima, se una persona salvava qualcosa, chiunque altro avesse la pagina aperta riceveva «Dati modificati da un altro utente» al salvataggio successivo, anche se toccava tutt'altro. Esempio: il docente segna una presenza e l'amministratore non riesce più a correggere un telefono.

Ora ogni riga di `ag_rec_*` ricorda la revisione in cui il suo contenuto è cambiato l'ultima volta. Lo spostamento di posizione non conta. Quando un salvataggio parte da una revisione vecchia:

1. l'operazione viene eseguita sullo stato **attuale**, quindi i suoi controlli (posti, duplicati, permessi, presenze già registrate) valgono sui dati aggiornati;
2. si individuano i record che l'operazione modifica o cancella;
3. se almeno uno è stato cambiato da altri dopo la revisione del client, il salvataggio è rifiutato come prima; altrimenti viene accettato.

I salvataggi restano serializzati: nessuno va perso. Vale per anagrafiche, corsi, campagne, tessere, iscrizioni, lezioni e calendario, presenze, pagamenti, profilo, comunicazioni, documenti, piani e decisioni contabili. **Importazioni generiche, ripristini e checkout mantengono il controllo globale; l'importazione storica InfinityMundi è permanentemente disattivata e non ha più un endpoint operativo.**

Si attiva da sola con `AG_RELATIONAL_MIRROR=true`; `AG_CONFLICTS_PER_RECORD=false` la spegne. Se la copia non è allineata, il sistema torna al controllo globale. Questa fase sostituisce la PR #8, chiusa senza merge, e ne copre lo scopo (salvataggi indipendenti dei profili) per tutte le operazioni ordinarie.

## Passi successivi (non ancora fatti)

1. **Letture mirate:** report, scadenziario e ricerche interrogano direttamente le colonne tipizzate invece di caricare tutto lo stato.
2. **Scrittura per record:** i salvataggi aggiornano solo le righe toccate, con lock per record invece del lock sull'intero archivio, per reggere molti salvataggi contemporanei. Richiede di riscrivere le funzioni di `lib/workflows.js` una per una.
3. **Vincoli:** chiavi esterne e indici unici (email, numero tessera) dopo la pulizia delle anomalie segnalate da «Controlli archivio».
4. **Dismissione di `ag_state`**, che resta come istantanea per backup e ripristino.

## Da decidere

- Quando spostare l'audit, che oggi cresce dentro il JSON senza limite.
