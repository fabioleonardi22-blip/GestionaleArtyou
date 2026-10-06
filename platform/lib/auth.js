import {betterAuth} from 'better-auth';
import {db} from './store.js';
let instance;
export async function sendEmail({to,subject,text,id}){
 if(!process.env.RESEND_API_KEY||!process.env.EMAIL_FROM)throw new Error('Invio email non configurato');
 const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${process.env.RESEND_API_KEY}`,'Content-Type':'application/json',...(id?{'Idempotency-Key':id}:{})},body:JSON.stringify({from:process.env.EMAIL_FROM,to:[to],subject,text})});
 if(!response.ok)throw new Error('Invio email fallito');
}
export function auth(){
 if(!process.env.BETTER_AUTH_SECRET||!process.env.APP_ORIGIN)throw new Error('Autenticazione non configurata');
 if(!instance)instance=betterAuth({database:db(),secret:process.env.BETTER_AUTH_SECRET,baseURL:process.env.APP_ORIGIN,basePath:'/api/auth',trustedOrigins:[process.env.APP_ORIGIN],user:{modelName:'ag_auth_user'},session:{modelName:'ag_auth_session'},account:{modelName:'ag_auth_account'},verification:{modelName:'ag_auth_verification'},rateLimit:{enabled:true,storage:'database',modelName:'ag_auth_rate_limit'},emailAndPassword:{enabled:true,requireEmailVerification:true,minPasswordLength:12,sendResetPassword:async({user,url})=>sendEmail({to:user.email,subject:'Artyou · Recupera accesso',text:`Apri questo link per recuperare l’accesso: ${url}`})},emailVerification:{sendOnSignUp:true,autoSignInAfterVerification:false,sendVerificationEmail:async({user,url})=>sendEmail({to:user.email,subject:'Artyou · Verifica email',text:`Conferma la tua email: ${url}`})}});
 return instance;
}
