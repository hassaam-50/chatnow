import {readFile,mkdir,writeFile,cp,rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const root=fileURLToPath(new URL('..',import.meta.url));
const dist=join(root,'dist');
await rm(dist,{recursive:true,force:true});
await mkdir(join(dist,'server'),{recursive:true});

const assets={};
for(const file of ['index.html','style.css','app.js','ios.js','sw.js','offline.html','manifest.webmanifest']) assets[file]=await readFile(join(root,'public',file),'utf8');
for(const file of ['icons/chatnow-180.png','icons/chatnow-192.png','icons/chatnow-512.png']) assets[file]=(await readFile(join(root,'public',file))).toString('base64');
assets['downloads/ChatNow.apk']=(await readFile(join(root,'public/downloads/ChatNow.apk'))).toString('base64');
const source=await readFile(join(root,'worker/index.js'),'utf8');
await writeFile(join(dist,'server/index.js'),source.replace('__CHAT_ASSETS__',()=>JSON.stringify(assets)));
// A private per-deployment hosting manifest is intentionally not bundled in this public repo.
try{await mkdir(join(dist,'.openai'),{recursive:true});await cp(join(root,'.openai/hosting.json'),join(dist,'.openai/hosting.json'));}catch(error){if(error.code!=='ENOENT')throw error;}
await cp(join(root,'drizzle'),join(dist,'drizzle'),{recursive:true});
console.log('Built chat worker and migrations.');
