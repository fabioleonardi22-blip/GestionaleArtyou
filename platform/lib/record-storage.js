// Row storage is opt-in after a verified, explicit migration. Never infer mode from a service name.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {HttpError,actorFor} from './access.js';
import {updateProfile} from './workflows.js';
export const recordStorageEnabled=(env=process.env)=>env.AG_STORAGE==='records';
const keyFor=id=>'id:'+createHash('sha256').update(String(id)).digest('hex');
export const recordKey=keyFor;
export function encodeState(state){
 const rows=[];
 for(const [section,value] of Object.entries(state)){
  if(section.length>64)throw new HttpError(400,'Nome sezione oltre limite');
  rows.push({section,key:'shape',ordinal:-1,payload:{array:Array.isArray(value),...(Array.isArray(value)?{}:{value})}});
  if(!Array.isArray(value))continue;
  const ids=new Map();for(const row of value)if(row?.id!=null)ids.set(String(row.id),(ids.get(String(row.id))||0)+1);
  value.forEach((row,ordinal)=>rows.push({section,key:row?.id!=null&&ids.get(String(row.id))===1?keyFor(row.id):'position:'+ordinal,ordinal,payload:row}));
 }
 return rows;
}
const parse=value=>typeof value==='string'?JSON.parse(value):value;
export function decodeState(rows){
 const state={};
 for(const r of rows.filter(r=>r.record_key==='shape')){const shape=parse(r.payload);Object.defineProperty(state,r.section,{value:shape.array?[]:shape.value,enumerable:true,writable:true,configurable:true});}
 for(const r of rows.filter(r=>r.record_key!=='shape').sort((a,b)=>a.ordinal-b.ordinal)){
  if(!Array.isArray(state[r.section]))throw new HttpError(503,'Archivio per record incoerente');
  state[r.section].push(parse(r.payload));
 }
 return state;
}
export function stateChanges(before,after){
 const identity=r=>JSON.stringify([r.section,r.key]);
 const old=new Map(encodeState(before).map(r=>[identity(r),r]));const changes=[];
 for(const r of encodeState(after)){const key=identity(r),previous=old.get(key);old.delete(key);if(!previous||previous.ordinal!==r.ordinal||!isDeepStrictEqual(previous.payload,r.payload))changes.push({...r,deleted:false});}
 for(const r of old.values())changes.push({...r,deleted:true});
 return changes;
}
export function recordDDL(table){return [
 'CREATE TABLE IF NOT EXISTS '+table('ag_record_gate')+' (id INT PRIMARY KEY) ENGINE=InnoDB',
 'CREATE TABLE IF NOT EXISTS '+table('ag_record_control')+' (id INT PRIMARY KEY, revision BIGINT NOT NULL, active TINYINT NOT NULL DEFAULT 0) ENGINE=InnoDB',
 'CREATE TABLE IF NOT EXISTS '+table('ag_records')+' (section VARCHAR(64) COLLATE utf8mb4_bin NOT NULL, record_key VARCHAR(80) COLLATE utf8mb4_bin NOT NULL, ordinal INT NOT NULL, revision BIGINT NOT NULL, payload JSON NOT NULL, PRIMARY KEY(section,record_key), KEY section_order(section,ordinal)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4'
 ];}
async function assertActive(c,table){const [rows]=await c.execute('SELECT revision,active FROM '+table('ag_record_control')+' WHERE id=1');if(!rows.length||!rows[0].active)throw new HttpError(503,'Migrazione per record non attivata');return Number(rows[0].revision);}
async function nextRevision(c,table){await c.execute('UPDATE '+table('ag_record_control')+' SET revision=revision+1 WHERE id=1');const [rows]=await c.execute('SELECT revision FROM '+table('ag_record_control')+' WHERE id=1');return Number(rows[0].revision);}
export async function readRecords(pool,table){const c=await pool.getConnection();try{await c.beginTransaction();await c.execute('SELECT id FROM '+table('ag_record_gate')+' WHERE id=1 FOR SHARE');const revision=await assertActive(c,table);const [rows]=await c.execute('SELECT section,record_key,ordinal,payload FROM '+table('ag_records'));const state=decodeState(rows);await c.commit();return {revision,state};}catch(e){await c.rollback();throw e;}finally{c.release();}}
export async function writeChanges(c,table,changes,revision){
 for(const r of changes){if(r.deleted)await c.execute('DELETE FROM '+table('ag_records')+' WHERE section=? AND record_key=?',[r.section,r.key]);else await c.execute('INSERT INTO '+table('ag_records')+'(section,record_key,ordinal,revision,payload) VALUES(?,?,?,?,?) ON DUPLICATE KEY UPDATE ordinal=VALUES(ordinal),revision=VALUES(revision),payload=VALUES(payload)',[r.section,r.key,r.ordinal,revision,JSON.stringify(r.payload)]);}
}
// Complex workflows retain a global barrier to preserve cross-record invariants (capacity,
// financial idempotency, restore). They write only their delta, never the entire JSON archive.
export async function mutateRecords(pool,table,expected,fn,checkpoint){const c=await pool.getConnection();try{
 await c.beginTransaction();await c.execute('SELECT id FROM '+table('ag_record_gate')+' WHERE id=1 FOR UPDATE');
 const revision=await assertActive(c,table);if(expected!==undefined&&expected!==revision)throw new HttpError(409,'Dati modificati da un altro utente: aggiorna la pagina');
 const [rows]=await c.execute('SELECT section,record_key,ordinal,payload FROM '+table('ag_records'));const state=decodeState(rows),before=structuredClone(state);
 await checkpoint(c,state,revision);const result=await fn(state,{connection:c,revision});const changes=stateChanges(before,state);
 const next=changes.length?await nextRevision(c,table):revision;await writeChanges(c,table,changes,next);await c.commit();return {revision:next,result};
 }catch(e){await c.rollback();throw e;}finally{c.release();}}
// Independent profile edits use a shared barrier and only lock/read/write their own user row.
// A stale browser may save another user's unrelated change; its own newer row remains protected.
export async function mutateProfileRecord(pool,table,expected,session,actorId,input,checkpoint=async()=>{},snapshot){const c=await pool.getConnection();try{
 await c.beginTransaction();await c.execute('SELECT id FROM '+table('ag_record_gate')+' WHERE id=1 FOR SHARE');const currentRevision=await assertActive(c,table);
 const [rows]=await c.execute('SELECT payload,revision FROM '+table('ag_records')+' WHERE section=? AND record_key=? FOR UPDATE',['users',keyFor(actorId)]);
 if(rows.length!==1)throw new HttpError(409,'Profilo non univoco: verifica anagrafica');
 if(!Number.isSafeInteger(expected)||expected<0||expected>currentRevision||Number(rows[0].revision)>expected)throw new HttpError(409,'Profilo modificato: aggiorna la pagina');
 const state={users:[parse(rows[0].payload)]},actor=actorFor(state,session);if(actor.id!==actorId)throw new HttpError(403,'Profilo non accessibile');
 const result=updateProfile(state,actor,input);if(snapshot)await checkpoint(c,snapshot.state,snapshot.revision);const revision=await nextRevision(c,table);
 await c.execute('UPDATE '+table('ag_records')+' SET payload=?,revision=? WHERE section=? AND record_key=?',[JSON.stringify(state.users[0]),revision,'users',keyFor(actorId)]);
 await c.commit();return {revision,result};
 }catch(e){await c.rollback();throw e;}finally{c.release();}}
