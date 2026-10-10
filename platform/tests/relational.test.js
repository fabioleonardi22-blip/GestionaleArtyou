import {test} from 'node:test';import assert from 'node:assert/strict';
import {relationalRows,syncRelational,relationalMirrorEnabled} from '../lib/relational.js';
const state={users:[{id:'u1',nome:'Anna',email:' Anna@Example.test ',ruolo:'Membro'},{id:'',nome:'senza id'}],payments:[{id:'p1',iscrizione:'e1',importo:'90.5',data:'2026-10-01T00:00:00Z',metodo:'Contanti'},{id:'p2',importo:'abc'}]};
test('Rows normalize email, amounts in cents and dates, and skip records without id',()=>{
 const r=relationalRows(state);
 assert.deepEqual(r.users,[['u1','Anna','anna@example.test','Membro',0]]);
 assert.deepEqual(r.payments,[['p1','e1',9050,'2026-10-01','Contanti',null],['p2',null,0,null,null,null]]);
});
test('Sync upserts every row with the new revision and removes rows no longer in the state',async()=>{
 const calls=[];const conn={execute:async(sql,p)=>{calls.push([sql.split(' ')[0],p.at(-1)]);return [{}];}};
 const out=await syncRelational(conn,state,42);assert.deepEqual(out,{users:1,payments:2});
 assert.deepEqual(calls.filter(c=>c[0]==='DELETE').map(c=>c[1]),[42,42]);assert(calls.filter(c=>c[0]==='INSERT').every(c=>c[1]===42));
});
test('The mirror is off unless explicitly enabled',()=>{assert.equal(relationalMirrorEnabled({}),false);assert.equal(relationalMirrorEnabled({AG_RELATIONAL_MIRROR:'true'}),true);});
