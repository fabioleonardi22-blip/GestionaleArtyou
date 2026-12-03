import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
export const registrationContext = new AsyncLocalStorage();
export function registrationInput(input) {
  const text = (key, max = 100) => {
    const value = String(input[key] || "").trim();
    if (!value || value.length > max) throw Error("Compila correttamente " + key);
    return value;
  };
  const firstName = text("firstName"),
    lastName = text("lastName");
  const phone = text("phone", 40),
    secondaryPhone = String(input.secondaryPhone || "").trim();
  if (!/^[+0-9 ().-]{6,40}$/.test(phone) || (secondaryPhone && !/^[+0-9 ().-]{6,40}$/.test(secondaryPhone)))
    throw Error("Telefono non valido");
  if (!["XS", "S", "M", "L", "XL", "XXL", "XXXL"].includes(input.size)) throw Error("Seleziona la taglia");
  if (!["1", "2", "3", "post", "teatro", "standup", "altro"].includes(input.year))
    throw Error("Seleziona l'anno di corso");
  if (input.regulations !== true || input.privacy !== true) throw Error("Accetta regolamento e privacy");
  if (input.photo !== true) throw Error("Accetta la liberatoria foto");
  return {
    firstName,
    lastName,
    phone,
    secondaryPhone,
    size: input.size,
    year: input.year,
    regulations: true,
    privacy: true,
    photo: input.photo === true,
    consentVersion: "2026-10-12",
    submittedAt: new Date().toISOString(),
  };
}
export function recordRegistration(state, account, input) {
  const email = String(account.email).trim().toLowerCase();
  const matching = state.users.filter(
    (u) =>
      String(u.email || "")
        .trim()
        .toLowerCase() === email,
  );
  if (matching.length > 1) throw Error("Email ambigua nell'anagrafica");
  // Una registrazione pubblica non cambia mai il ruolo o i dati di un'anagrafica esistente.
  let user = matching[0];
  if (!user) {
    user = {
      id: randomUUID(),
      nome: input.firstName + " " + input.lastName,
      email,
      ruolo: "Membro",
      telefono: input.phone,
      telefonoSecondario: input.secondaryPhone,
      taglia: input.size,
      anno: input.year,
      consensi: {
        regolamento: true,
        privacy: true,
        liberatoriaFoto: input.photo,
        versione: input.consentVersion,
        data: input.submittedAt,
      },
    };
    state.users.push(user);
  }
  state.registrationRequests ??= [];
  state.registrationRequests.push({
    id: randomUUID(),
    accountId: account.id,
    userId: user.id,
    email,
    ...input,
  });
  return user;
}
