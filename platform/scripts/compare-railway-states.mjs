// Read-only preflight for moving legacy state from talented-radiance to Artyou beta.
// Execute ONLY in an isolated environment with SOURCE_DATABASE_URL and TARGET_DATABASE_URL.
// Never prints records, identifiers, credentials or individual financial data.
// Usage: SOURCE_DATABASE_URL=... TARGET_DATABASE_URL=... node scripts/compare-railway-states.mjs
import mysql from 'mysql2/promise';
import {createHash} from 'node:crypto';

const sections=['users','enrollments','payments','membershipPayments','memberships','courses','lessons','attendance','refunds','ledger','expenses','drafts','documents'];
const name=process.env.TARGET_STATE_TABLE||'ag_state';
if(!['ag_state','beta_ag_state'].includes(name))throw Error('TARGET_STATE_TABLE non valida');
if(!process.env.SOURCE_DATABASE_URL||!process.env.TARGET_DATABASE_URL)throw Error('Impostare SOURCE_DATABASE_URL e TARGET_DATABASE_URL nel processo, mai in console output');

function canonical(value) {
  if(Array.isArray(value))return value.map(canonical);
  if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])]));
  return value;
}
const digest=o=>createHash('sha256').update(JSON.stringify(canonical(o))).digest('hex');
function index(records) {
  const m=new Map();let anonymous=0,duplicate=0;
  for(const entry of records) {
    if(!entry||typeof entry!=='object'||entry.id===undefined||entry.id===null){anonymous++;continue;}
    const key=String(entry.id);
    if(m.has(key))duplicate++;
    m.set(key,digest(entry));
  }
  return {m,anonymous,duplicate};
}
async function read(uri,table) {
  const db=await mysql.createConnection(uri);
  try {
    await db.query('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await db.query('START TRANSACTION READ ONLY WITH CONSISTENT SNAPSHOT');
    const [rows]=await db.query('SELECT revision,payload FROM '+table+' WHERE id=1 LIMIT 1');
    await db.commit();
    if(rows.length!==1)throw Error('Archivio mancante: '+table);
    return {revision:Number(rows[0].revision),state:typeof rows[0].payload==='string'?JSON.parse(rows[0].payload):rows[0].payload};
  } finally {await db.end();}
}
const [old,now]=await Promise.all([read(process.env.SOURCE_DATABASE_URL,'ag_state'),read(process.env.TARGET_DATABASE_URL,name)]);
console.log('Confronto SOLA LETTURA; nessun backup o trasferimento eseguito');
console.log('Revisioni:',JSON.stringify({origine:old.revision,destinazione:now.revision,tabella_destinazione:name}));
let discrepancies=0;
for(const section of sections) {
  const o=old.state[section],n=now.state[section];
  if(!Array.isArray(o)||!Array.isArray(n)) {
    console.log(JSON.stringify({sezione:section,errore:'struttura_non_array',tipo_origine:typeof o,tipo_destinazione:typeof n}));
    discrepancies++;continue;
  }
  const a=index(o),b=index(n);
  const missing=[...a.m.keys()].filter(k=>!b.m.has(k)).length;
  const changed=[...a.m].filter(([k,v])=>b.m.has(k)&&b.m.get(k)!==v).length;
  const targetOnly=[...b.m.keys()].filter(k=>!a.m.has(k)).length;
  discrepancies+=missing+changed+a.duplicate+b.duplicate+a.anonymous+b.anonymous;
  console.log(JSON.stringify({sezione:section,origine:o.length,destinazione:n.length,solo_origine:missing,solo_destinazione:targetOnly,stesso_id_con_dati_diversi:changed,senza_id_origine:a.anonymous,senza_id_destinazione:b.anonymous,duplicati_id_origine:a.duplicate,duplicati_id_destinazione:b.duplicate}));
}
console.log(JSON.stringify({esito:discrepancies===0?'nessuna_differenza_critica':'richiede_riconciliazione',modifiche_effettuate:0}));
