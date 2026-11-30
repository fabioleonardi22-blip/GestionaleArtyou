// Esecuzione pianificata dei promemoria di pagamento (Railway cron). Vedi docs/promemoria-pagamenti.md.
// Esce subito se l'interruttore globale è spento. Non stampa email, nomi o importi: solo conteggi.
import { db, readState } from "../lib/store.js";
import { sendEmail } from "../lib/auth.js";
import { runScheduledReminders } from "../lib/payment-reminders.js";
import { reminderConfig } from "../lib/payment-reminder-rules.js";

const cfg = reminderConfig();
let code = 0;
try {
  if (!cfg.enabled) {
    console.log(JSON.stringify({ skipped: "kill_switch", mode: cfg.mode }));
  } else {
    const summary = await runScheduledReminders({ exec: db(), readState, send: sendEmail, cfg });
    console.log(JSON.stringify(summary));
  }
} catch (error) {
  console.error("Promemoria non eseguiti:", error?.code || error?.name || "errore");
  code = 1;
} finally {
  await db()
    .end()
    .catch(() => {});
}
process.exit(code);
