export const accessRoles = [
  "Membro",
  "Docente",
  "Commercialista",
  "Amministratore",
  "Amministratore + Docente",
];
export function rolesFor(user) {
  return user?.ruolo === "Amministratore + Docente"
    ? ["Amministratore", "Docente"]
    : [user?.ruolo];
}
export function selectActor(user, requestedRole) {
  const roles = rolesFor(user);
  const role = requestedRole || roles[0];
  if (!roles.includes(role)) {
    const error = new Error("Vista non consentita per questo account");
    error.status = 403;
    throw error;
  }
  return { ...user, ruolo: role, ruoli: roles };
}
