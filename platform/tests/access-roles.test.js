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

import {canReadDocument,documentContext,calendarAction,documentAction} from '../public/actions.js';
test('student receives only personal records and published or enrolled courses',()=>{
 const s=state();
 s.users[2].email='student@example.test';s.users[3].email='private@example.test';
 s.courses.push({id:'published',stato:'Pubblicato'},{id:'draft',stato:'Bozza'});
 s.enrollments.push({id:'other-enrollment',utente:'private',corso:'draft'});
 s.lessons.push({id:'own-lesson',corso:'own'},{id:'other-lesson',corso:'other'});
 s.attendance.push({lezione:'own-lesson',iscrizione:'e',presente:true},{lezione:'other-lesson',iscrizione:'other-enrollment',presente:false});
 s.payments.push({id:'own-payment',iscrizione:'e'},{id:'other-payment',iscrizione:'other-enrollment'});
 s.memberships.push({id:'own-card',utente:'student'},{id:'other-card',utente:'private'});
 s.membershipPayments=[{id:'own-card-payment',tessera:'own-card'},{id:'other-card-payment',tessera:'other-card'}];
 s.documents=[{id:'own-doc',utente:'student',blobPath:'private/path'},{id:'other-doc',utente:'private',blobPath:'private/other'}];
 s.documentRequirements=[{id:'req',attivo:true}];
 const actor=actorFor(s,{user:{email:'student@example.test',emailVerified:true}});
 const v=visibleState(s,actor);
 assert.deepEqual(v.courses.map(x=>x.id).sort(),['own','published']);
 assert.deepEqual(v.enrollments.map(x=>x.id),['e']);
 assert.deepEqual(v.lessons.map(x=>x.id),['own-lesson']);
 assert.deepEqual(v.attendance.map(x=>x.lezione),['own-lesson']);
 assert.deepEqual(v.payments.map(x=>x.id),['own-payment']);
 assert.deepEqual(v.memberships.map(x=>x.id),['own-card']);
 assert.deepEqual(v.membershipPayments.map(x=>x.id),['own-card-payment']);
 assert.deepEqual(v.documents.map(x=>x.id),['own-doc']);
 assert.equal(v.documents[0].blobPath,undefined);
 assert(!v.users.some(x=>x.id==='private'));
 assert.equal(v.ledger,undefined);
});
test('teacher cannot read another course, mutate its calendar or access another member document',()=>{
 const s=state();
 s.lessons.push({id:'other-lesson',corso:'other',data:'2026-11-20'});
 const actor=actorFor(s,session());
 assert.throws(()=>calendarAction(s,actor,{action:'cancel',id:'other-lesson'}),e=>e.status===403);
 assert.throws(()=>documentContext(s,actor,{utente:'private',requisito:'req'}),e=>e.status===403);
 assert.equal(canReadDocument(actor,{utente:'private'}),false);
 assert.equal(canReadDocument(actor,{utente:'fabio'}),true);
});
test('only administrator can review documents and manage requirements',()=>{
 const s=state();s.documents=[{id:'doc',utente:'student',stato:'In verifica'}];
 const teacher=actorFor(s,session());
 assert.throws(()=>documentAction(s,teacher,{action:'review',id:'doc',stato:'Approvato'}),e=>e.status===403);
 assert.throws(()=>documentAction(s,teacher,{action:'requirement',nome:'Documento'}),e=>e.status===403);
 const admin=actorFor(s,{user:{email:'admin@example.test',emailVerified:true}});
 assert.equal(documentAction(s,admin,{action:'review',id:'doc',stato:'Approvato'}).stato,'Approvato');
});
