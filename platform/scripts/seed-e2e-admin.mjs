// Crea esclusivamente l'identità amministrativa sintetica per E2E su MySQL usa e getta.
// Non usare su Railway, su database persistenti o con dati reali.
import { randomUUID } from "node:crypto";
import { auth } from "../lib/auth.js";
import { db, mutate } from "../lib/store.js";

if (process.env.ARTYOU_ENV !== "beta" || process.env.E2E_DISPOSABLE_DB !== "true")
  throw new Error("Ambiente E2E usa e getta non confermato");
const url = new URL(process.env.DATABASE_URL || "");
if (!["127.0.0.1", "localhost"].includes(url.hostname) || url.pathname !== "/ag_e2e")
  throw new Error("Database E2E non riconosciuto");
const email = "qa-admin@example.test";
const password = process.env.E2E_ADMIN_PASSWORD;
if (!password || password.length < 16) throw new Error("Password E2E mancante o troppo corta");
const hash = await (await auth().$context).password.hash(password);
const userId = randomUUID();
const connection = await db().getConnection();
try {
  await connection.beginTransaction();
  await connection.execute(
    "INSERT INTO ag_auth_user (id,name,email,emailVerified,createdAt,updatedAt) VALUES (?,?,?,1,CURRENT_TIMESTAMP(3),CURRENT_TIMESTAMP(3))",
    [userId, "Fabio Leonardi", email],
  );
  await connection.execute(
    "INSERT INTO ag_auth_account (id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES (?,?,'credential',?,?,CURRENT_TIMESTAMP(3),CURRENT_TIMESTAMP(3))",
    [randomUUID(), userId, userId, hash],
  );
  await connection.commit();
} catch (error) {
  await connection.rollback();
  throw error;
} finally {
  connection.release();
}
await mutate(undefined, (state) => {
  state.users.push({
    id: "qa-admin",
    nome: "Fabio Leonardi",
    email,
    ruolo: "Amministratore",
    anno: "",
    telefono: "",
    taglia: "",
    testAccount: true,
  });
});
console.log("Account amministratore sintetico creato su MySQL effimero.");
await db().end();
