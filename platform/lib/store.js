import {recordStorageEnabled,readRecords,mutateRecords} from './record-storage.js';
import mysql from 'mysql2/promise';
import {automaticCheckpoint} from './automatic-backups.js';
import {validateFinancialDecisions} from './finance.js';
import {HttpError} from './access.js';
import Model from './model.cjs';
const relationalMirrorEnabled=()=>process.env.AG_RELATIONAL_MIRROR==='true';
import {validateMembershipPayments} from '../public/memberships.js';
let pool;
export const betaMode=()=>process.env.ARTYOU_ENV==='beta';
export const sharedBetaMode=()=>betaMode()&&process.env.BETA_SHARED_DB==='true';
export const table=name=>(sharedBetaMode()?'beta_':'')+name;
export function db(){
 if(!process.env.DATABASE_URL)throw new HttpError(503,'Database non configurato');
 if(!pool)pool=mysql.createPool({uri:process.env.DATABASE_URL,connectionLimit:5,timezone:'Z',ssl:process.env.MYSQL_SSL==='true'?{rejectUnauthorized:true}:undefined});
 return pool;
}
let betaSetupPromise;
export async function ensureBetaStorage(){
 if(!sharedBetaMode()||recordStorageEnabled())return;
 if(!betaSetupPromise)betaSetupPromise=(async()=>{
  const connection=await db().getConnection();
  try{
   for(const name of ['ag_state','ag_backups','ag_auth_user','ag_auth_session','ag_auth_account','ag_auth_verification','ag_auth_rate_limit',...(relationalMirrorEnabled()?['ag_users','ag_payments']:[])]){
    await connection.execute('CREATE TABLE IF NOT EXISTS '+table(name)+' LIKE '+name);
   }
   // Audit 10/10/2026 (A7): la beta non copia più l'archivio dei soci né gli account reali.
   // Parte vuota; per dati realistici usare scripts/build-beta-db.mjs (database separato, dati anonimizzati).
   await connection.execute('INSERT IGNORE INTO '+table('ag_state')+'(id,revision,payload) VALUES(1,0,?)',[JSON.stringify(emptyState())]);
  }finally{connection.release();}
 })().catch(error=>{betaSetupPromise=undefined;throw error});
 return betaSetupPromise;
}
export const emptyState=()=>Object.fromEntries(['users','courses','campaigns','memberships','enrollments','lessons','attendance','payments','expenses','refunds','transfers','drafts','archives','audit','ledger','teacherReports','outbox','webhookEvents','documents','documentRequirements','membershipPayments','financialDecisions','mirrorDecisions','syncRuns'].map(k=>[k,[]]));
export async function assertLegacyStorage(){try{const [rows]=await db().execute('SELECT active FROM '+table('ag_record_control')+' WHERE id=1');if(rows[0]?.active)throw new HttpError(503,'Archivio migrato: configurare AG_STORAGE=records');}catch(error){if(error.code!=='ER_NO_SUCH_TABLE')throw error;}}
export async function readState(){await ensureBetaStorage();if(recordStorageEnabled())return readRecords(db(),table);await assertLegacyStorage();const [rows]=await db().execute('SELECT revision,payload FROM '+table('ag_state')+' WHERE id=1');if(!rows.length)throw new HttpError(503,'Eseguire migrazione del database');return {revision:Number(rows[0].revision),state:typeof rows[0].payload==='string'?JSON.parse(rows[0].payload):rows[0].payload};}
export async function mutate(expected,fn){await ensureBetaStorage();if(recordStorageEnabled())return mutateRecords(db(),table,expected,fn,automaticCheckpoint);await assertLegacyStorage();const connection=await db().getConnection();try{await connection.beginTransaction();const [rows]=await connection.execute('SELECT revision,payload FROM '+table('ag_state')+' WHERE id=1 FOR UPDATE');if(!rows.length)throw new HttpError(503,'Database non inizializzato');const revision=Number(rows[0].revision);if(expected!==undefined&&expected!==revision)throw new HttpError(409,'Dati modificati da un altro utente: aggiorna la pagina');const state=typeof rows[0].payload==='string'?JSON.parse(rows[0].payload):rows[0].payload;await automaticCheckpoint(connection,state,revision);const result=await fn(state,{connection,revision});const json=JSON.stringify(state);if(Buffer.byteLength(json)>15*1024*1024)throw new HttpError(413,'Archivio oltre limite');await connection.execute('UPDATE '+table('ag_state')+' SET revision=?,payload=? WHERE id=1',[revision+1,json]);if(relationalMirrorEnabled()){const {syncRelational}=await import('./relational.js');await syncRelational(connection,state,revision+1);}await connection.commit();return {revision:revision+1,result};}catch(e){await connection.rollback();throw e;}finally{connection.release();}}
export function importState(raw){let state;try{state=Model.prepareImport(raw);}catch(error){throw new HttpError(400,error?.message||'Backup non valido');}for(const kind of ['documents','documentRequirements']){if(raw[kind]!==undefined&&!Array.isArray(raw[kind]))throw new HttpError(400,'Formato documenti non valido');state[kind]=structuredClone(raw[kind]||[]);const ids=new Set();for(const r of state[kind]){if(!r||typeof r.id!=='string'||!r.id||ids.has(r.id))throw new HttpError(400,'ID documenti non valido');ids.add(r.id);}}for(const d of state.documents)if(!state.users.some(u=>u.id===d.utente)||!state.documentRequirements.some(r=>r.id===d.requisito))throw new HttpError(400,'Collegamento documenti non valido');state.membershipPayments=validateMembershipPayments(raw.membershipPayments,state);state.financialDecisions=validateFinancialDecisions(raw.financialDecisions,state);for(const kind of ['mirrorDecisions','syncRuns']){if(raw[kind]!==undefined&&!Array.isArray(raw[kind]))throw new HttpError(400,'Formato sincronizzazione non valido');state[kind]=structuredClone(raw[kind]||[]);}state.outbox=[];state.webhookEvents=[];return state;}
