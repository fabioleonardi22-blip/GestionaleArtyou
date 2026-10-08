import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve,join} from 'node:path';

const root=fileURLToPath(new URL('../',import.meta.url));
const publicDir=join(root,'public');
const parts=[];
for(const name of ['vendor/qrcode.mjs','consultation.js','demo-model.js','demo-access.js','fields.js','dues.js','actions.js','memberships.js','reports.js','mirror-comparison.js','quality.js','guide.js','imported-finance.js','offline-finance.js','offline-backup.js','member-portal.js','teacher-view.js','demo-engine.js','demo.js','app.js']){
 let code=await readFile(join(publicDir,name),'utf8');
 code=code.replace(/^import .*?;\s*$/gm,'').replace('export default ReplicaModel;','const Model=ReplicaModel;').replace(/^export default qrcode;?\s*$/gm,'').replace(/^export (?=(?:const|function|class)\b)/gm,'').replace("await import('./app.js');",'');
 parts.push('// '+name+'\n'+code);
}
const script=parts.join('\n').replaceAll('</script','<\\/script');
let html=await readFile(join(publicDir,'index.html'),'utf8');
const css=await readFile(join(publicDir,'style.css'),'utf8');
const assetVersion=html.match(/app\.js\?v=([^"']+)/)?.[1]||'preview';
html=html.replace('<title>Artyou · Area riservata</title>','<title>Artyou · Preview dei tre ruoli</title>').replace('Area riservata della scuola Artyou Roma','Preview con dati fittizi del gestionale Artyou Roma').replace(/<link[^>]*rel="stylesheet"[^>]*>/g,()=>'<style>'+css+'</style>').replace(/<script\b[^>]*\bsrc=["'][^"']*app\.js[^"']*["'][^>]*>\s*<\/script>/g,'').replace('<span>Area riservata</span>','<span>Gestionale · Preview</span>');
// Hosted preview uses a self-hosted bundle, compatible with the production CSP.
// An explicit output path keeps the downloadable standalone HTML self-contained.
if(process.argv[2])html=html.replace('</body>',()=>'<script type="module">'+script+'</script></body>');
else {await writeFile(join(publicDir,'demo-bundle.js'),parts.join('\n'));html=html.replace('</body>','<script type="module" src="./demo-bundle.js?v='+assetVersion+'"></script></body>');}
html=html.replace('<button id="logout" hidden>Esci</button>','<button id="logout" hidden aria-label="Ricarica la preview">Ricarica</button>');
const out=resolve(process.argv[2]||join(publicDir,'demo.html'));
await mkdir(resolve(out,'..'),{recursive:true});
await writeFile(out,html);
console.log(JSON.stringify({file:out,bytes:Buffer.byteLength(html),externalAssets:!process.argv[2]}));

