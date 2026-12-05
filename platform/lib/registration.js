import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { isAccountantEmail } from "./accountant-access.js";
export const registrationContext = new AsyncLocalStorage();
export function registrationInput(input) {
  const text = (key, max = 100) => {
    const value = String(input[key] || "").trim();
    if (!value || value.length > max) throw Error("Compila correttamente " + key);
    return value;
  };
  const firstName = text("firstName"), lastName = text("lastName");
  const phone = text("phone", 40), secondaryPhone = String(input.secondaryPhone || "").trim();
  if (!/^[+0-9 ().-]{6,40}$/.test(phone) || (secondaryPhone && !/^[+0-9 ().-]{6,40}$/.test(secondaryPhone))) throw Error("Telefono non valido");
  if (!["XS","S","M","L","XL","XXL","XXXL"].includes(input.size)) throw Error("Seleziona la taglia");
  if (!["1","2","3","post","teatro","standup","altro"].includes(input.year)) throw Error("Seleziona l'anno di corso");
  if (input.regulations !== true || input.privacy !== true) throw Error("Accetta regolamento e privacy");
  if (input.photo !== true) throw Error("Accetta la liberatoria foto");
  const requestedRole = input.requestedRole === undefined || input.requestedRole === "" ? "Membro" : input.requestedRole;
  if (!["Membro", "Docente"].includes(requestedRole)) throw Error("Seleziona come ti registri");
  return { firstName, lastName, phone, secondaryPhone, requestedRole, size:input.size, year:input.year,
    regulations:true, privacy:true, photo:input.photo === true, consentVersion:"2026-10-12", submittedAt:new Date().toISOString() };
}
export function recordRegistration(state, account, input) {
  const email = String(account.email).trim().toLowerCase();
  if (input?.role === "Commercialista") {
    if (!isAccountantEmail(email)) throw Error("Indirizzo non autorizzato per l'area Commercialista");
    const existing = state.users.filter((u) => String(u.email || "").trim().toLowerCase() === email);
    if (existing.length) throw Error("Account già presente: contatta l'amministrazione");
    const user = { id: randomUUID(), nome: "Commercialista", email, ruolo: "Commercialista" };
    state.users.push(user);
    state.audit ??= [];
    state.audit.push({ id: randomUUID(), tipo: "accesso", azione: "creazione account Commercialista", data: new Date().toISOString(), registratoDa: "registrazione autorizzata", recordId: user.id, next: { ruolo: user.ruolo, email } });
    return user;
  }
  const matching = state.users.filter(u => String(u.email || "").trim().toLowerCase() === email);
  if (matching.length > 1) throw Error("Email ambigua nell'anagrafica");
  // Una registrazione pubblica non cambia mai il ruolo o i dati di un'anagrafica esistente.
  let user = matching[0];
  if (!user) {
    user = {id:randomUUID(),nome:input.firstName+" "+input.lastName,email,ruolo:"Membro",
      telefono:input.phone,telefonoSecondario:input.secondaryPhone,taglia:input.size,anno:input.year,
      consensi:{regolamento:true,privacy:true,liberatoriaFoto:input.photo,versione:input.consentVersion,data:input.submittedAt}};
    state.users.push(user);
  }
  state.registrationRequests ??= [];
  state.registrationRequests.push({id:randomUUID(),accountId:account.id,userId:user.id,email,...input});
  return user;
}
