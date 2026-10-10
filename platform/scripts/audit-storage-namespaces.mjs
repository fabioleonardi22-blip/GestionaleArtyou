// Read-only. Report counts/digests, never personal data or credentials.
import {createHash} from 'node:crypto';
import {db} from '../lib/store.js';
const pool=db(),out=[];
try{
 for(const prefix of ['', 'beta_']){
  const [tables]=await pool.execute('SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?',[prefix+'ag_state']);
  if(!tables.length){out.push({namespace:prefix||'default',present:false});continue;}
  const [rows]=await pool.execute('SELECT revision,payload FROM '+prefix+'ag_state WHERE id=1');
  if(rows.length!==1){out.push({namespace:prefix||'default',present:true,initialized:false});continue;}
  const state=typeof rows[0].payload==='string'?JSON.parse(rows[0].payload):rows[0].payload;
  out.push({namespace:prefix||'default',present:true,revision:Number(rows[0].revision),sha256:createHash('sha256').update(JSON.stringify(state)).digest('hex'),counts:Object.fromEntries(Object.entries(state).filter(([,v])=>Array.isArray(v)).map(([k,v])=>[k,v.length]))});
 }
 console.log(JSON.stringify({namespaces:out,identicalArchives:out.length===2&&Boolean(out[0].sha256)&&out[0].sha256===out[1].sha256,classification:'La presenza del prefisso beta_ non prova che sia una copia inutilizzata. Verificare connessioni e uso prima di cancellare.'},null,2));
}finally{await pool.end();}
