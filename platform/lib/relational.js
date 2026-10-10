// M11, primo passo (audit 10/10/2026): copia relazionale di utenti e pagamenti.
// ag_state resta la fonte autorevole; con AG_RELATIONAL_MIRROR=true ogni modifica salva anche
// queste due tabelle nella stessa transazione, così si possono confrontare e poi spostare le letture.
import {table} from './store.js';

export const relationalMirrorEnabled=(env=process.env)=>env.AG_RELATIONAL_MIRROR==='true';

export const RELATIONAL_DDL=[
 `CREATE TABLE IF NOT EXISTS ag_users (id VARCHAR(64) PRIMARY KEY, nome VARCHAR(255) NULL, email VARCHAR(254) NULL, ruolo VARCHAR(32) NOT NULL, test_account TINYINT(1) NOT NULL DEFAULT 0, revision BIGINT NOT NULL, KEY idx_ag_users_email (email)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
 `CREATE TABLE IF NOT EXISTS ag_payments (id VARCHAR(64) PRIMARY KEY, iscrizione VARCHAR(64) NULL, importo_cent BIGINT NOT NULL, data DATE NULL, metodo VARCHAR(64) NULL, stripe_session VARCHAR(255) NULL, revision BIGINT NOT NULL, KEY idx_ag_payments_iscrizione (iscrizione), KEY idx_ag_payments_data (data)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
];

const cents=v=>{const n=Math.round(Number(v)*100);return Number.isFinite(n)?n:0;};
const isoDate=v=>/^\d{4}-\d{2}-\d{2}/.test(String(v||''))?String(v).slice(0,10):null;

export function relationalRows(state){
 const users=(state.users||[]).filter(u=>u&&typeof u.id==='string'&&u.id).map(u=>[u.id,u.nome?String(u.nome).slice(0,255):null,u.email?String(u.email).trim().toLowerCase().slice(0,254):null,String(u.ruolo||'').slice(0,32),u.testAccount===true?1:0]);
 const payments=(state.payments||[]).filter(p=>p&&typeof p.id==='string'&&p.id).map(p=>[p.id,p.iscrizione?String(p.iscrizione):null,cents(p.importo),isoDate(p.data),p.metodo?String(p.metodo).slice(0,64):null,p.stripeSession?String(p.stripeSession).slice(0,255):null]);
 return {users,payments};
}

// Riallinea le due tabelle allo stato appena salvato: upsert di tutte le righe e rimozione di quelle sparite.
export async function syncRelational(connection,state,revision){
 const {users,payments}=relationalRows(state);
 for(const r of users)await connection.execute('INSERT INTO '+table('ag_users')+' (id,nome,email,ruolo,test_account,revision) VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE nome=VALUES(nome),email=VALUES(email),ruolo=VALUES(ruolo),test_account=VALUES(test_account),revision=VALUES(revision)',[...r,revision]);
 for(const r of payments)await connection.execute('INSERT INTO '+table('ag_payments')+' (id,iscrizione,importo_cent,data,metodo,stripe_session,revision) VALUES (?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE iscrizione=VALUES(iscrizione),importo_cent=VALUES(importo_cent),data=VALUES(data),metodo=VALUES(metodo),stripe_session=VALUES(stripe_session),revision=VALUES(revision)',[...r,revision]);
 await connection.execute('DELETE FROM '+table('ag_users')+' WHERE revision<?',[revision]);
 await connection.execute('DELETE FROM '+table('ag_payments')+' WHERE revision<?',[revision]);
 return {users:users.length,payments:payments.length};
}
