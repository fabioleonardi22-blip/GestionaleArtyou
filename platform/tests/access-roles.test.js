import {test} from 'node:test';
import assert from 'node:assert/strict';
import {actorFor,allowed,visibleState,checkTeacherCourse} from '../lib/access.js';
import {changeAccessRole} from '../lib/access-roles.js';
import {referenceOptions} from '../public/fields.js';
import {consultationRequestAllowed} from '../public/consultation.js';
const state=()=>({users:[{id:'admin',email:'admin@example.test',ruolo:'Amministratore'},{id:'fabio',email:'fabio@example.test',ruolo:'Docente'},{id:'student',ruolo:'Membro'},{id:'private',ruolo:'Membro'}],courses:[{id:'own',docente:'fabio'},{id:'other',docente:'else'}],enrollments:[{id:'e',utente:'student',corso:'own'}],lessons:[],attendance:[],payments:[],memberships:[],campaigns:[],audit:[],ledger:[{private:true}]});
const session=role=>({user:{email:'fabio@example.test',emailVerified:true},requestedRole:role});
test('dual role preserves identity and contacts and allows both scoped views',()=>{
 const s=state();s.users[0].nome='Giulia Scarpino';s.users[1].telefono='123';changeAccessRole(s,s.users[0],{userId:'fabio',ruolo:'Amministratore + Docente'});
 assert.equal(s.users.length,4);assert.equal(s.users[1].telefono,'123');assert.equal(s.audit.length,1);
 const admin=actorFor(s,session());assert.equal(admin.ruolo,'Amministratore');assert.deepEqual(admin.ruoli,['Amministratore','Docente']);assert.equal(visibleState(s,admin),s);
 const teacher=actorFor(s,session('Docente'));assert.equal(teacher.id,'fabio');const visible=visibleState(s,teacher);
 assert.deepEqual(visible.courses.map(c=>c.id),['own']);assert.equal(visible.ledger,undefined);assert(!visible.users.some(u=>u.id==='private'));
 assert.throws(()=>allowed(teacher,['Amministratore']));assert.throws(()=>checkTeacherCourse(s,teacher,'other'));checkTeacherCourse(s,teacher,'own');
 assert(referenceOptions(s,'docente').some(row=>row.value==='fabio'));
});
test('forged views and teacher privilege escalation are rejected',()=>{
 const s=state();assert.throws(()=>actorFor(s,session('Amministratore')));assert.throws(()=>actorFor(s,session('invalid')));
 assert.throws(()=>changeAccessRole(s,s.users[1],{userId:'fabio',ruolo:'Amministratore + Docente'}));
 assert.throws(()=>changeAccessRole(s,s.users[0],{userId:'fabio',ruolo:'invalid'}));
});
test('self changes are rejected and access roles remain a narrow consultation exception',()=>{
 const s=state();assert.throws(()=>changeAccessRole(s,s.users[0],{userId:'admin',ruolo:'Docente'}));
 assert(consultationRequestAllowed('POST','/api/access-role'));assert(!consultationRequestAllowed('POST','/api/records/users'));
});
test('beta bootstrap account keeps its real teacher identity for dual access',()=>{
 const oldEnv=process.env.ARTYOU_ENV,oldEmail=process.env.BOOTSTRAP_ADMIN_EMAIL;
 try{process.env.ARTYOU_ENV='beta';process.env.BOOTSTRAP_ADMIN_EMAIL='fabio@example.test';const s=state();s.users[1].ruolo='Amministratore + Docente';const actor=actorFor(s,session('Docente'));assert.equal(actor.id,'fabio');assert.equal(actor.ruolo,'Docente');assert.deepEqual(visibleState(s,actor).courses.map(c=>c.id),['own']);}
 finally{if(oldEnv===undefined)delete process.env.ARTYOU_ENV;else process.env.ARTYOU_ENV=oldEnv;if(oldEmail===undefined)delete process.env.BOOTSTRAP_ADMIN_EMAIL;else process.env.BOOTSTRAP_ADMIN_EMAIL=oldEmail;}
});
