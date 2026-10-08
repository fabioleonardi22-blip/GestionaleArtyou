import {table} from './store.js';
import {randomUUID} from 'node:crypto';
export const automaticBackupsEnabled=(env=process.env)=>/^[a-f\d]{64}$/i.test(env.BACKUP_ENCRYPTION_KEY||'')&&env.AUTOMATIC_BACKUPS_ENABLED!=='false';
export async function automaticCheckpoint(connection,state,revision,env=process.env){
 if(!automaticBackupsEnabled(env))return {created:false,reason:'Non configurato o sospeso'};
 const [recent]=await connection.execute('SELECT id FROM '+table('ag_backups')+' WHERE created_at >= DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 1 HOUR) LIMIT 1');
 if(recent.length)return {created:false,reason:'Checkpoint recente presente'};
 const {encryptBackup}=await import('./operations.js');
 const backup=encryptBackup(state,revision);
 await connection.execute('INSERT INTO '+table('ag_backups')+'(id,revision,payload) VALUES(?,?,?)',[randomUUID(),revision,JSON.stringify(backup)]);
 return {created:true,revision};
}
