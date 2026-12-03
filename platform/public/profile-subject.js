// Scheda su cui si apre "Il mio profilo".
// L'amministratore creato dal bootstrap (id "bootstrap" / "bootstrap-beta") non ha una riga in state.users:
// il server risponde 404 "Profilo non presente" a updateProfile. In quel caso la pagina mostra
// i dati dell'account in sola lettura invece di restare vuota.
function profileSubject(actor, users) {
  const record = (users || []).find((u) => u.id === actor?.id);
  if (record) return { me: record, readOnly: false };
  return {
    me: { id: actor?.id, nome: actor?.nome, ruolo: actor?.ruolo, email: actor?.email },
    readOnly: true,
  };
}

export { profileSubject };
