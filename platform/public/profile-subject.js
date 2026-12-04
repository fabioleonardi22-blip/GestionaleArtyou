// Risolve la scheda profilo anche per account amministrativi senza record anagrafico.
function profileSubject(actor, users) {
  const record = (users || []).find((u) => u.id === actor?.id);
  if (record) return { me: record, readOnly: false };
  return {
    me: { id: actor?.id, nome: actor?.nome, ruolo: actor?.ruolo, email: actor?.email },
    readOnly: true,
  };
}

export { profileSubject };
