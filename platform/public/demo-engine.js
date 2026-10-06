import Model from './demo-model.js';
import {visibleState,allowed,checkTeacherCourse} from './demo-access.js';

export const demoRoles={Amministratore:'a',Docente:'t1',Membro:'m1'};
export const today=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Rome'});
export function demoSeed(){
 const date=today(),year=Number(date.slice(0,4))-(Number(date.slice(5,7))<9?1:0),start=year+'-09-01',end=(year+1)+'-08-31';
 const user=(id,nome,ruolo)=>({id,nome,email:id+'@example.test',ruolo,telefono:'',taglia:'M',anno:ruolo==='Membro'?'1':''});
 const course=(id,nome,sede,docente,orario,monthly)=>({id,nome,sede,docente,orario,mensile:monthly,treRate:monthly*2.6,annuale:monthly*7.6,posti:15,tessera:true,anno:'1',descrizione:'Corso dimostrativo. Dati interamente fittizi.',inizio:start,fine:end,giorni:'Mar',stato:'Pubblicato'});
 return {users:[user('a','Amministratore Demo','Amministratore'),user('t1','Elena Demo','Docente'),user('t2','Luca Demo','Docente'),user('m1','Anna Demo','Membro'),user('m2','Marco Demo','Membro'),user('m3','Sara Demo','Membro')],
 courses:[course('c1','Improvvisazione · Primo anno','Sede San Giovanni','t1','21:00',75),course('c2','Teatro di testo · Open','Sede Boccea','t1','19:00',75),course('c3','Stand-up · Laboratorio','Sede Ionio','t2','20:00',90)],
 campaigns:[{id:'ca1',nome:'Tesseramento Demo '+year+'/'+(year+1),descrizione:'Campagna dimostrativa attuale',importo:30,valuta:'EUR',inizio:start,fine:end,stato:'Pubblicata'},{id:'ca2',nome:'Prossima stagione · Demo',descrizione:'Esempio di campagna futura',importo:30,valuta:'EUR',inizio:(year+1)+'-09-01',fine:(year+2)+'-08-31',stato:'Pubblicata'}],
 memberships:['m1','m2','m3'].map((utente,i)=>({id:'card'+i,utente,campagna:'ca1',numero:'DEMO-'+(100+i),stato:'Attiva'})),
 enrollments:[{id:'e1',utente:'m1',corso:'c1',piano:'Mensile',inizio:start,sospesa:false},{id:'e2',utente:'m2',corso:'c1',piano:'Mensile',inizio:start,sospesa:false},{id:'e3',utente:'m3',corso:'c3',piano:'Mensile',inizio:start,sospesa:false}],
 lessons:[{id:'l1',corso:'c1',data:date},{id:'l2',corso:'c2',data:date},{id:'l3',corso:'c3',data:date}],
 attendance:[{id:'att1',lezione:'l1',iscrizione:'e2',presente:true}],
 payments:[{id:'p1',iscrizione:'e1',importo:35,data:date,metodo:'Contanti',registratoDa:'t1',note:'Pagamento parziale dimostrativo'},{id:'p2',iscrizione:'e2',importo:75,data:date,metodo:'Bonifico',registratoDa:'a',note:''},{id:'p3',iscrizione:'e3',importo:90,data:date,metodo:'Contanti',registratoDa:'t2',note:''}],
 ledger:[{id:'mov1',data:date,utente:'m1',corso:'c1',importo:35,metodo:'Contanti',tipo:'Quota corso · Demo'},{id:'mov2',data:date,utente:'m2',corso:'c1',importo:75,metodo:'Bonifico',tipo:'Quota corso · Demo'},{id:'mov3',data:date,utente:'m3',corso:'c3',importo:90,metodo:'Contanti',tipo:'Quota corso · Demo'}],
 teacherReports:[{id:'report1',docente:'t1',corso:'c1',iscritti:2,incassi:110},{id:'report2',docente:'t2',corso:'c3',iscritti:1,incassi:90}],
 outbox:[{id:'mail1',utente:'m1',email:'m1@example.test',tipo:'promemoria',testo:'Esempio di promemoria: consulta le tue quote nell’area riservata.',stato:'Bozza'}],expenses:[],refunds:[],transfers:[],drafts:[],archives:[],audit:[]};
}

export function createDemoEngine(initial=demoSeed(),initialRevision=1){
 let state=structuredClone(initial),revision=initialRevision;
 const exportState=()=>({state:structuredClone(state),revision});
 function perform(path,body,role){
  const actor=state.users.find(u=>u.id===demoRoles[role]);if(!actor)throw Error('Account dimostrativo assente. Ripristina la preview.');
  if(path==='state')return {demo:true,actor:{id:actor.id,nome:actor.nome,ruolo:actor.ruolo},revision,capabilities:{newEnrollments:true},state:structuredClone(visibleState(state,actor))};
  if(path==='auth/sign-out')return {ok:true};
  if(path.startsWith('auth/'))throw Error('Questa preview non gestisce password o accessi reali. Usa il selettore dei ruoli.');
  if(body?.revision!==revision)throw Error('Dati modificati. Ricarica prima di salvare.');
  const next=structuredClone(state);let result;
  const queue=(type,text)=>{next.outbox.push({id:Model.uid(),utente:actor.id,email:actor.email,tipo:type,testo:text,stato:'Bozza'});};
  if(path==='import')throw Error('La preview non importa dati riservati. L’importazione è disponibile nella piattaforma privata.');
  if(path.startsWith('records/')){
   const kind=path.slice(8),row=body.record;
   if(!['users','courses','campaigns','memberships','enrollments','lessons'].includes(kind))throw Error('Sezione non modificabile');
   if(kind==='lessons'){checkTeacherCourse(next,actor,row.corso);const old=next.lessons.find(l=>l.id===row.id);if(old)checkTeacherCourse(next,actor,old.corso);}else allowed(actor,['Amministratore']);
   result=Model.save(next,kind,row);
  }else if(path==='profile'){
   const telefono=String(body.telefono||'').trim(),taglia=String(body.taglia||'');if(telefono.length>40||!['','XS','S','M','L','XL','XXL'].includes(taglia))throw Error('Telefono o taglia non validi');
   Object.assign(next.users.find(u=>u.id===actor.id),{telefono,taglia});result={ok:true};
  }else if(path==='enroll'){
   const c=next.courses.find(c=>c.id===body.corso&&c.stato==='Pubblicato');if(!c)throw Error('Corso non disponibile');
   if(!['Mensile','Annuale (3 rate)','Annuale (1 rata)'].includes(body.piano))throw Error('Piano non valido');
   result=Model.save(next,'enrollments',{utente:actor.id,corso:c.id,piano:body.piano,inizio:today()<c.inizio?c.inizio:today(),sospesa:false});queue('iscrizione','Conferma dimostrativa di iscrizione a '+c.nome);
  }else if(path==='membership'){
   const c=next.campaigns.find(c=>c.id===body.campagna&&c.stato==='Pubblicata');if(!c||today()<c.inizio||today()>c.fine||c.importo==null)throw Error('Campagna non disponibile');
   result=Model.save(next,'memberships',{utente:actor.id,campagna:c.id,numero:'',stato:'In attesa'});queue('tesseramento','Richiesta tessera dimostrativa registrata.');
  }else if(path==='attendance'){
   const l=next.lessons.find(l=>l.id===body.lezione);if(!l)throw Error('Lezione assente');checkTeacherCourse(next,actor,l.corso);
   const e=next.enrollments.find(e=>e.id===body.iscrizione&&e.corso===l.corso&&!e.sospesa);if(!e)throw Error('Iscrizione non valida');
   const old=next.attendance.find(a=>a.lezione===l.id&&a.iscrizione===e.id);result={id:old?.id||Model.uid(),lezione:l.id,iscrizione:e.id,presente:body.presente===true};if(old)Object.assign(old,result);else next.attendance.push(result);
  }else if(path==='payment'){
   const e=next.enrollments.find(e=>e.id===body.iscrizione);if(!e)throw Error('Iscrizione assente');checkTeacherCourse(next,actor,e.corso);
   if(!['Contanti','Bonifico'].includes(body.metodo))throw Error('Metodo non consentito');result=Model.save(next,'payments',{iscrizione:e.id,importo:Number(body.importo),data:today(),metodo:body.metodo,registratoDa:actor.id,note:'Simulazione locale'});
  }else if(path==='checkout')throw Error('Pagamento online non eseguito: questa preview non raccoglie carte e non effettua addebiti. Prova la registrazione manuale dal ruolo docente.');
  else if(path==='reminders'){
   allowed(actor,['Amministratore']);let count=0;for(const e of next.enrollments.filter(e=>!e.sospesa)){const report=Model.paymentReport(next,e,today()),key=e.id+':'+today();if(report.late&&!next.outbox.some(r=>r.key===key)){const u=next.users.find(u=>u.id===e.utente);next.outbox.push({id:Model.uid(),key,utente:u.id,email:u.email,tipo:'promemoria',testo:'Promemoria dimostrativo: sono presenti quote da saldare.',stato:'Bozza'});count++;}}result={bozze:count};
  }else if(path==='send-draft'){
   allowed(actor,['Amministratore']);const row=next.outbox.find(r=>r.id===body.id&&r.stato==='Bozza');if(!row)throw Error('Bozza assente');row.stato='Simulata · nessuna email inviata';result={ok:true};
  }else throw Error('Funzione non disponibile nella preview');
  state=next;revision++;return {result,revision};
 }
 return {perform,exportState};
}
