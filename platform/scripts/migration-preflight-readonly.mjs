// Read-only preflight for the Artyou definitive migration.
// Usage: DATABASE_URL=<target internal URL> node platform/scripts/migration-preflight-readonly.mjs
// Emits aggregate counts only. NEVER writes to MySQL and never prints credentials or personal data.
import mysql from 'mysql2/promise';
import {createHash} from 'node:crypto';

const uri=process.env.DATABASE_URL;
if(!uri){console.error('DATABASE_URL is required');process.exit(2)}
let connection;
const result={status:'read-only',database:null,tables:[],state:null,warnings:[],readyForImport:false};
try{
 connection=await mysql.createConnection({uri,connectTimeout:15000,ssl:process.env.MYSQL_SSL==='true'?{rejectUnauthorized:true}:undefined});
 const [dbRows]=await connection.query('SELECT DATABASE() AS db');
 const dbName=dbRows[0]?.db;
 result.database=dbName;
 const [tables]=await connection.execute(
  "SELECT TABLE_NAME AS tableName FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME",
  [dbName]);
 for(const {tableName} of tables){
  if(!/^[A-Za-z0-9_]+$/.test(tableName))throw new Error('Unexpected table identifier');
  const [count]=await connection.query('SELECT COUNT(*) AS n FROM `'+tableName+'`');
  result.tables.push({name:tableName,rows:Number(count[0].n)});
 }
 const required=['ag_state','ag_auth_user','ag_auth_account','ag_auth_session','ag_auth_verification','ag_auth_rate_limit'];
 for(const name of required)if(!result.tables.some(t=>t.name===name))result.warnings.push('Missing table: '+name);
 if(result.tables.some(t=>t.name==='ag_state')){
  const [rows]=await connection.execute('SELECT revision,payload FROM ag_state WHERE id=1');
  if(rows.length===1){
   const payload=typeof rows[0].payload==='string'?JSON.parse(rows[0].payload):rows[0].payload;
   const sections=['users','courses','enrollments','payments','memberships','ledger','lessons','attendance'];
   result.state={revision:Number(rows[0].revision),sections:Object.fromEntries(sections.map(k=>[k,Array.isArray(payload[k])?payload[k].length:null])),sha256:createHash('sha256').update(JSON.stringify(payload)).digest('hex')};
  }else result.warnings.push('No unique ag_state id=1');
 }
 result.warnings.push('A full restorable SQL backup and verified ID reconciliation are mandatory before live import.');
 console.log(JSON.stringify(result,null,2));
} catch(error){
 console.error(JSON.stringify({status:'failed',message:error.code||error.name||'Database preflight error'}));
 process.exitCode=1;
} finally {if(connection)await connection.end()}
