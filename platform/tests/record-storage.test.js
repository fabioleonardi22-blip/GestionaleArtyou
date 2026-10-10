import {test} from 'node:test';
import assert from 'node:assert/strict';
import {encodeState,decodeState,stateChanges,recordKey,mutateProfileRecord} from '../lib/record-storage.js';
const wire=state=>encodeState(state).map(r=>({section:r.section,record_key:r.key,ordinal:r.ordinal,payload:JSON.stringify(r.payload)}));
test('Lossless conversion preserves empty collections, metadata, duplicate IDs and order',()=>{
 const state={users:[{id:'b',nome:'B'},{id:'a',nome:'A'}],audit:[{id:'same',azione:1},{id:'same',azione:2},{azione:3}],ledger:[],importMetadata:{complete:false},nullable:null};
 assert.deepEqual(decodeState(wire(state)),state);
});
test('Changing one member writes one row regardless of archive size',()=>{
 const before={users:Array.from({length:10000},(_,i)=>({id:String(i),telefono:'old'})),payments:[]},after=structuredClone(before);after.users[123].telefono='new';
 const changes=stateChanges(before,after);assert.equal(changes.length,1);assert.equal(changes[0].key,recordKey('123'));
});
test('Deleted, added, reordered and scalar sections reconstruct without losing fields',()=>{
 const before={users:[{id:'1'},{id:'2'}],meta:{a:1}},after={users:[{id:'2'},{id:'3'}],new:[]};
 const rows=new Map(wire(before).map(r=>[JSON.stringify([r.section,r.record_key]),r]));
 for(const r of stateChanges(before,after)){const key=JSON.stringify([r.section,r.key]);if(r.deleted)rows.delete(key);else rows.set(key,{section:r.section,record_key:r.key,ordinal:r.ordinal,payload:JSON.stringify(r.payload)});}
 assert.deepEqual(decodeState([...rows.values()]),after);
});
function fakePool(rowRevision=3){const calls=[];let revision=7;const c={beginTransaction:async()=>calls.push('begin'),commit:async()=>calls.push('commit'),rollback:async()=>calls.push('rollback'),release:()=>calls.push('release'),execute:async(sql,args)=>{calls.push({sql,args});if(sql.includes('SELECT revision,active'))return [[{revision,active:1}]];if(sql.includes('SELECT payload,revision'))return [[{revision:rowRevision,payload:{id:'a',email:'a@example.test',ruolo:'Membro',telefono:'',taglia:''}}]];if(sql.includes('SET revision=revision+1'))revision++;if(sql.includes('SELECT revision FROM'))return [[{revision}]];return [[]];}};return {calls,getConnection:async()=>c};}
const table=x=>x,session={user:{email:'a@example.test',emailVerified:true}};
test('Unrelated revisions do not reject a profile save; only its own row is updated',async()=>{
 const pool=fakePool(3);const out=await mutateProfileRecord(pool,table,5,session,'a',{telefono:'123',taglia:'M'});assert.equal(out.revision,8);
 assert.ok(pool.calls.some(c=>c.sql?.includes('FOR SHARE')));const writes=pool.calls.filter(c=>c.sql?.startsWith('UPDATE ag_records'));assert.equal(writes.length,1);assert.equal(writes[0].args[3],recordKey('a'));assert.ok(!pool.calls.some(c=>c.sql?.includes('ag_state')));
});
test('Same-row changes reject stale saves and roll back',async()=>{
 const pool=fakePool(6);await assert.rejects(mutateProfileRecord(pool,table,5,session,'a',{telefono:'123'}),e=>e.status===409);assert.ok(pool.calls.includes('rollback'));assert.ok(!pool.calls.includes('commit'));
});
test('A session cannot save another member’s profile',async()=>{
 const pool=fakePool();await assert.rejects(mutateProfileRecord(pool,table,5,{user:{email:'other@example.test',emailVerified:true}},'a',{}),e=>e.status===403);assert.ok(pool.calls.includes('rollback'));
});
