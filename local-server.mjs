/*
  Optional developer server. Node.js 22.13 or newer. No npm install required.
  Local data is separate from the hosted site and is saved in chat-local.sqlite.
*/
import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync,writeFileSync,existsSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('.',import.meta.url));
execFileSync(process.execPath,['scripts/build.mjs'],{cwd:root,stdio:'inherit'});
const worker=(await import('./dist/server/index.js')).default;
const sqlite=new DatabaseSync(root+'chat-local.sqlite');
sqlite.exec('PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS _local_migrations (name TEXT PRIMARY KEY);');
const pepperFile=root+'.chat-dev-pepper';
if(!existsSync(pepperFile))writeFileSync(pepperFile,randomBytes(32).toString('hex'),{mode:0o600,flag:'wx'});
const AUTH_PEPPER=readFileSync(pepperFile,'utf8').trim();
for(const name of readdirSync(root+'drizzle').filter(n=>n.endsWith('.sql')).sort()){
  if(sqlite.prepare('SELECT name FROM _local_migrations WHERE name=?').get(name))continue;
  sqlite.exec('BEGIN');
  try{
    // 0001 was a one-time hosted reset. It changes no schema and should not erase a local developer's data.
    if(name!=='0001_reset_chat.sql')sqlite.exec(readFileSync(root+'drizzle/'+name,'utf8'));
    sqlite.prepare('INSERT INTO _local_migrations VALUES (?)').run(name);sqlite.exec('COMMIT');
  }catch(err){sqlite.exec('ROLLBACK');throw err;}
}
function statement(sql){
  let params=[];
  return {bind(...values){params=values;return this;},async first(){return sqlite.prepare(sql).get(...params)||null;},async all(){return {results:sqlite.prepare(sql).all(...params)};},async run(){return {meta:sqlite.prepare(sql).run(...params)};}};
}
const DB={prepare:statement,async batch(statements){sqlite.exec('BEGIN');try{const results=[];for(const s of statements)results.push(await s.run());sqlite.exec('COMMIT');return results;}catch(err){sqlite.exec('ROLLBACK');throw err;}}};
const port=Number(process.env.PORT)||3000;
createServer(async(req,res)=>{
  try{
    const buffers=[];for await(const chunk of req)buffers.push(chunk);
    const body=Buffer.concat(buffers);
    const request=new Request('http://'+req.headers.host+req.url,{method:req.method,headers:req.headers,...(body.length?{body}:{})});
    const response=await worker.fetch(request,{DB,AUTH_PEPPER});
    res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
  }catch(err){console.error(err);res.writeHead(500);res.end('Server error');}
}).listen(port,'127.0.0.1',()=>console.log('Online Chat: http://localhost:'+port));
