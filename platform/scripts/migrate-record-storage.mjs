// Run on the authenticated backend host. Default mode prepares/verifies; --activate cuts over.
import {isDeepStrictEqual} from 'node:util';
import {db,table,ensureBetaStorage} from '../lib/store.js';
import {recordDDL,encodeState,decodeState,writeChanges} from '../lib/record-storage.js';
const activate=process.argv.includes('--activate');
if(activate&&process.env.RECORD_STORAGE_BACKUP_VERIFIED!=='true')throw Error('Prima dell’attivazione serve un backup SQL completo con ripristino isolato verificato. Impostare RECORD_STORAGE_BACKUP_VERIFIED=true solo dopo la verifica.');
await ensureBetaStorage();const pool=db();
try{
 for(const sql of recordDDL(table))await pool.execute(sql);
 await pool.execute('INSERT IGNORE INTO '+table('ag_record_gate')+'(id) VALUES(1)');
 await pool.execute('INSERT IGNORE INTO '+table('ag_record_control')+'(id,revision,active) VALUES(1,0,0)');
 // Prevent older deployments from updating/deleting the retired JSON source after cutover.
 // The locking read observes the committed mode even in transactions started before cutover.
 for(const event of ['UPDATE','DELETE','INSERT'])await pool.query('CREATE TRIGGER IF NOT EXISTS '+table('ag_state_records_'+event.toLowerCase())+' BEFORE '+event+' ON '+table('ag_state')+' FOR EACH ROW BEGIN DECLARE record_active INT DEFAULT 0; SELECT active INTO record_active FROM '+table('ag_record_control')+' WHERE id=1 FOR SHARE; IF record_active=1 THEN SIGNAL SQLSTATE \'45000\' SET MESSAGE_TEXT=\'Archivio migrato: usare AG_STORAGE=records\'; END IF; END');
 const c=await pool.getConnection();
 try{
  await c.beginTransaction();await c.execute('SELECT id FROM '+table('ag_record_gate')+' WHERE id=1 FOR UPDATE');
  const [control]=await c.execute('SELECT active FROM '+table('ag_record_control')+' WHERE id=1 FOR UPDATE');
  if(control[0].active)throw Error('Archivio per record già attivo: nessuna ricopia consentita');
  const [source]=await c.execute('SELECT payload,revision FROM '+table('ag_state')+' WHERE id=1 FOR UPDATE');
  if(source.length!==1)throw Error('Archivio sorgente assente');
  const state=typeof source[0].payload==='string'?JSON.parse(source[0].payload):source[0].payload,revision=Number(source[0].revision);
  await c.execute('DELETE FROM '+table('ag_records'));
  await writeChanges(c,table,encodeState(state).map(r=>({...r,deleted:false})),revision);
  const [rows]=await c.execute('SELECT section,record_key,ordinal,payload FROM '+table('ag_records'));
  if(!isDeepStrictEqual(state,decodeState(rows)))throw Error('Confronto integrale fallito: rollback');
  await c.execute('UPDATE '+table('ag_record_control')+' SET revision=?,active=? WHERE id=1',[revision,activate?1:0]);
  await c.commit();console.log(JSON.stringify({mode:activate?'active':'prepared',namespace:table('ag_state'),revision,records:rows.length,sections:Object.keys(state).length,fullComparison:true}));
 }catch(e){await c.rollback();throw e;}finally{c.release();}
}finally{await pool.end();}
