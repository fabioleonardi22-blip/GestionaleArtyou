import {validDate} from './dues.js';
export function importedFinance(state,filter={}){
 const {from='',to=''}=filter;if(from&&!validDate(from)||to&&!validDate(to)||from&&to&&from>to)throw Error('Intervallo non valido');
 const rows=[],issues=[],months=new Map(),ids=new Set(),stripeIds=new Set();
 const inPeriod=d=>(!from||d>=from)&&(!to||d<=to),amount=r=>{const n=Number(r.importo),c=Math.round(n*100);return Number.isFinite(n)&&Number.isSafeInteger(c)&&Math.abs(n*100-c)<1e-6&&c>=0?c:null;};
 const month=d=>{const key=d.slice(0,7);if(!months.has(key))months.set(key,{month:key,incoming:0,outgoing:0,net:0});return months.get(key);};
 for(const r of state.ledger||[]){if(!validDate(r.data)||amount(r)===null){issues.push({id:r.id,reason:'Data o importo non valido'});continue;}if(!inPeriod(r.data))continue;if(ids.has(r.id)||r.stripeID&&stripeIds.has(r.stripeID)){issues.push({id:r.id,reason:'Movimento duplicato escluso'});continue;}ids.add(r.id);if(r.stripeID)stripeIds.add(r.stripeID);if(r.metodo==='Stripe test')continue;
  const type=String(r.tipo||'').toLowerCase();if(!['tesseramento','nuovo corso','rinnovo corso'].includes(type)){issues.push({id:r.id,reason:'Tipo movimento da classificare'});continue;}
  const linked=type!=='tesseramento'&&state.courses.some(c=>c.id===r.corso);const row={...r,amount:amount(r),linked};rows.push(row);month(r.data).incoming+=row.amount;
 }
 const expenses=(state.expenses||[]).filter(r=>{if(!validDate(r.data)||amount(r)===null){issues.push({id:r.id,reason:'Spesa non valida'});return false;}return inPeriod(r.data);});
 for(const e of expenses.filter(e=>e.tipo==='Generale'))month(e.data).outgoing+=amount(e);
 const monthly=[...months.values()].sort((a,b)=>b.month.localeCompare(a.month)).map(m=>({...m,net:m.incoming-m.outgoing}));
 const courses=state.courses.map(c=>{const receipts=rows.filter(r=>r.linked&&r.corso===c.id),incoming=receipts.reduce((n,r)=>n+r.amount,0);let outgoing=0;for(const e of expenses){const refs=e.corsi|| (e.corso?[e.corso]:[]);if(e.tipo==='Per Corso'&&refs.includes(c.id)){const sorted=[...new Set(refs)].sort();outgoing+=Math.floor(amount(e)/sorted.length)+(sorted.indexOf(c.id)<amount(e)%sorted.length?1:0);}}for(const r of [...(state.refunds||[]),...(state.transfers||[])])if(r.corso===c.id&&validDate(r.data)&&inPeriod(r.data)&&amount(r)!==null)outgoing+=amount(r);return {id:c.id,incoming,outgoing,net:incoming-outgoing,receipts};});
 const incoming=monthly.reduce((n,m)=>n+m.incoming,0),outgoing=monthly.reduce((n,m)=>n+m.outgoing,0),unlinked=rows.filter(r=>String(r.tipo).toLowerCase()!=='tesseramento'&&!r.linked);
 return {rows,monthly,courses,incoming,outgoing,net:incoming-outgoing,unlinked,issues,newPayments:(state.payments||[]).length+(state.membershipPayments||[]).length,source:state.importMetadata?.origine||'Archivio dei movimenti importati'};
}
export function importedFinanceCSV(report){const cell=v=>'"'+String(v??'').replace(/^[=+@\-\t\r]/,"'$&").replaceAll('"','""')+'"';return '\uFEFF'+[['Tipo','Nome','Corso ID','Data','Metodo','Importo EUR','Utente','Registrato da','Collegamento corso'],...report.rows.map(r=>[r.tipo,r.nome,r.linked?r.corso:'',r.data,r.metodo,(r.amount/100).toFixed(2),r.nomeUtente||r.utente,r.registratoDa,r.linked?'Verificato':String(r.tipo).toLowerCase()==='tesseramento'?'Non applicabile':'Da riconciliare'])].map(r=>r.map(cell).join(';')).join('\r\n');}
