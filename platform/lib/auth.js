import {consultationMode} from '../public/consultation.js';
import {betterAuth} from 'better-auth';
import {db,table,betaMode} from './store.js';
import {applicationOrigins} from './access.js';
let instance;
export function emailEnabled(env=process.env){return !consultationMode&&env.EMAIL_DELIVERY_ENABLED==='true';}
export async function sendEmail({to,subject,text,id}){
 if(!emailEnabled()){const error=new Error('Invio email sospeso dall’amministratore');error.notAttempted=true;throw error;}
 if(!process.env.RESEND_API_KEY||!process.env.EMAIL_FROM){const error=new Error('Invio email non configurato');error.notAttempted=true;throw error;}
 const response=await fetch('https://api.resend.com/emails',{method:'POST',signal:AbortSignal.timeout(15000),headers:{Authorization:`Bearer ${process.env.RESEND_API_KEY}`,'Content-Type':'application/json',...(id?{'Idempotency-Key':id}:{})},body:JSON.stringify({from:process.env.EMAIL_FROM,to:[to],subject,text})});
 if(!response.ok)throw new Error('Invio email fallito');
 const result=await response.json();if(typeof result.id!=='string'||!result.id)throw new Error('Esito email non verificabile');return {id:result.id};
}
export function auth(){
 if(!process.env.BETTER_AUTH_SECRET||!process.env.APP_ORIGIN)throw new Error('Autenticazione non configurata');
 if(!instance)instance=betterAuth({database:db(),secret:process.env.BETTER_AUTH_SECRET,baseURL:process.env.APP_ORIGIN,basePath:'/api/auth',trustedOrigins:applicationOrigins(),user:{modelName:table('ag_auth_user')},session:{modelName:table('ag_auth_session')},account:{modelName:table('ag_auth_account')},verification:{modelName:table('ag_auth_verification')},rateLimit:{enabled:true,storage:'database',modelName:table('ag_auth_rate_limit')},emailAndPassword:{enabled:true,requireEmailVerification:!betaMode(),minPasswordLength:12,sendResetPassword:async({user,url})=>sendEmail({to:user.email,subject:'Artyou · Recupera accesso',text:`Apri questo link per recuperare l’accesso: ${url}`})},emailVerification:{sendOnSignUp:!betaMode()&&emailEnabled(),sendOnSignIn:!betaMode()&&emailEnabled(),autoSignInAfterVerification:false,sendVerificationEmail:async({user,url})=>sendEmail({to:user.email,subject:'Artyou · Verifica email',text:`Conferma la tua email: ${url}`})}});
 return instance;
}
