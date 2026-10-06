import mysql from 'mysql2/promise';
import {HttpError} from './access.js';
import Model from './model.cjs';
let pool;
export function db(){
 if(!process.env.DATABASE_URL)throw new HttpError(503,'Database non configurato');
 if(!pool)pool=mysql.createPool({uri:process.env.DATABASE_URL,connectionLimit:5,timezone:'Z',ssl:process.env.MYSQL_SSL==='true'?{rejectUnauthorized:true}:undefined});
 return pool;
}
export const emptyState=()=>Object.fromEntries(['users','courses','campaigns','memberships','enrollments','lessons','attendance','payments','expenses','refunds','transfers','drafts','archives','audit','ledger','teacherReports','outbox','webhookEvents'].map(k=>[k,[]]));
export async function readState(){const [rows]=await db().execute('SELECT revision,payload FROM ag_state WHERE id=1');if(!rows.length)throw new HttpError(503,'Eseguire migrazione del database');return {revision:Number(rows[0].revision),state:typeof rows[0].payload==='string'?JSON.parse(rows[0].payload):rows[0].payload};}
export async function mutate(expected,fn){const connection=await db().getConnection();try{await connection.beginTransaction();const [rows]=await connection.execute('SELECT revision,payload FROM ag_state WHERE id=1 FOR UPDATE');if(!rows.length)throw new HttpError(503,'Database non inizializzato');const revision=Number(rows[0].revision);if(expected!==undefined&&expected!==revision)throw new HttpError(409,'Dati modificati da un altro utente: aggiorna la pagina');const state=typeof rows[0].payload==='string'?JSON.parse(rows[0].payload):rows[0].payload;const result=await fn(state);const json=JSON.stringify(state);if(Buffer.byteLength(json)>15*1024*1024)throw new HttpError(413,'Archivio oltre limite');await connection.execute('UPDATE ag_state SET revision=?,payload=? WHERE id=1',[revision+1,json]);await connection.commit();return {revision:revision+1,result};}catch(e){await connection.rollback();throw e;}finally{connection.release();}}
export function importState(raw){const state=Model.prepareImport(raw);state.outbox=[];state.webhookEvents=[];return state;}
