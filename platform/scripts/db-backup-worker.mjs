// Backup MySQL QA locale su volume Railway persistente: dump SQL gzip + retention di 7 copie.
import { spawn } from "node:child_process";
if (process.env.DB_BACKUP_SELFTEST_MODE) {
  const mode = process.env.DB_BACKUP_SELFTEST_MODE;
  if (mode === "ok") { console.log(JSON.stringify({ok:true,selftest:true})); process.exit(0); }
  if (mode === "silent") process.exit(0);
  if (mode === "orphan") { const g=spawn("sleep",["600"],{stdio:"inherit"}); console.log(JSON.stringify({grandchild:g.pid})); }
  setTimeout(()=>process.exit(3),300);
  for (;;) {}
}
import { createHash } from "node:crypto";
import { mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gzip } from "node:zlib";
import { promisify } from "node:util";
import { parseDatabaseUrl, spawnRunner } from "../lib/db-backup.js";
const gzipAsync=promisify(gzip);
const log=(o)=>console.log(JSON.stringify(o));
const fail=(phase,code)=>{log({ok:false,phase,code});process.exit(1);};
log({event:"boot",role:"worker",mode:"backup",node:process.version});
if(process.env.ARTYOU_ENV!=="beta" || process.env.DB_BACKUP_CONFIRM!=="BACKUP_QA_DATABASE_TO_LOCAL_VOLUME") fail("config","QA_CONFIRMATION_MISSING");
if(!process.env.DATABASE_URL) fail("config","DATABASE_URL_MISSING");
const dir=process.env.DB_BACKUP_DIR||"/backups";
const keep=Math.max(3,Math.min(30,Number(process.env.DB_BACKUP_KEEP||7)));
try {
  const source=parseDatabaseUrl(process.env.DATABASE_URL);
  const args=["--host="+source.host,"--port="+source.port,"--user="+source.user];
  if(process.env.MYSQL_SSL==="true") args.push("--ssl-mode=VERIFY_IDENTITY");
  args.push("--single-transaction","--routines","--triggers","--events","--hex-blob","--no-tablespaces","--set-gtid-purged=OFF","--default-character-set=utf8mb4",source.database);
  await mkdir(dir,{recursive:true});
  const sql=await spawnRunner({bin:process.env.MYSQLDUMP_BIN||"mysqldump",args,env:{MYSQL_PWD:source.password},timeoutMs:20*60*1000});
  if(!sql.includes("CREATE TABLE") || !/-- Dump completed/.test(sql.subarray(-300).toString())) throw Object.assign(new Error(),{code:"DUMP_INCOMPLETE"});
  const compressed=await gzipAsync(sql,{level:6});
  const hash=createHash("sha256").update(compressed).digest("hex");
  const stamp=new Date().toISOString().replace(/[-:]/g,"").replace(/\.\d+/,"");
  const name="artyou-qa-"+stamp+"-"+hash.slice(0,12)+".sql.gz";
  const tmp=join(dir,"."+name+".tmp");
  await writeFile(tmp,compressed,{mode:0o600,flag:"wx"});
  await rename(tmp,join(dir,name));
  const backups=(await readdir(dir)).filter(n=>/^artyou-qa-\d{8}T\d{6}Z-[a-f0-9]{12}\.sql\.gz$/.test(n)).sort().reverse();
  for(const old of backups.slice(keep)) await rm(join(dir,old),{force:true});
  log({ok:true,file:name,compressedBytes:compressed.length,sqlBytes:sql.length,sha256:hash,retained:Math.min(backups.length,keep)});
} catch(e) { fail("backup",/^[A-Z0-9_]{1,60}$/.test(String(e?.code||""))?e.code:"BACKUP_FAILED"); }
