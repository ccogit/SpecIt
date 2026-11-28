import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { randomUUID, randomBytes } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const serverFile=fileURLToPath(new URL('../server.mjs',import.meta.url));
const deadline=(promise,ms)=>new Promise((resolve,reject)=>{
 const timer=setTimeout(()=>reject(Error('Timeout nach '+ms+' ms')),ms);
 promise.then(value=>{clearTimeout(timer);resolve(value)},error=>{clearTimeout(timer);reject(error)});
});
function launch(t,{scope=true,supervised=true,invalidScope=false}={}){
 const root=mkdtempSync(join(tmpdir(),'specit-supervised-'));
 const store=join(root,'store'),stage=join(root,'stage'),configFile=join(root,'scope.json');
 mkdirSync(store);
 const config={adapter_version:1,mode:'integrated',instance_id:randomUUID(),workspace_id:randomUUID(),
  binding_id:randomUUID(),draft_id:'draft1',project_id:'project1',plan_id:'plan1',repo:'example/synthetic',
  site:'synthetic',jira_project:'SYN',capability:randomBytes(32).toString('hex'),expires_at:Date.now()+120000};
 writeFileSync(join(store,'projects.json'),JSON.stringify({version:1,projects:[{project_id:config.project_id,
  mode:'aira',binding:{repo:config.repo,plan_id:config.plan_id},generation:1,history:[]}]}));
 if(scope&&!invalidScope)writeFileSync(configFile,JSON.stringify(config),{mode:0o600});
 const env={...process.env,PORT:'0',SPECIT_AIRA_STORE_DIR:store,SPECIT_WORKSPACE_STAGE_DIR:stage,
  SPECIT_ORIGIN_ARCHIVE_DIR:join(root,'origin'),SPECIT_PROJECTS_DIR:join(root,'projects'),
  SPECIT_NO_CLAUDE_CODE:'1',SPECIT_NO_CODEX:'1',SPECIT_NO_GITHUB:'1',SPECIT_KEEP_RUNNING:'0',SPECIT_EXIT_AFTER_MS:'40'};
 for(const key of ['SPECIT_WORKSPACE_CONFIG','SPECIT_SUPERVISED','SPECIT_GPU_BASE_URL','SPECIT_GPU_MODEL','ANTHROPIC_API_KEY'])delete env[key];
 if(scope)env.SPECIT_WORKSPACE_CONFIG=configFile;
 if(supervised)env.SPECIT_SUPERVISED='1';
 const child=spawn(process.execPath,[serverFile],{env,stdio:['pipe','pipe','pipe']});
 let stdout='',stderr='';
 child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
 child.stdout.on('data',chunk=>stdout+=chunk);child.stderr.on('data',chunk=>stderr+=chunk);
 child.stdin.on('error',()=>{});
 const exited=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal}))});
 t.after(async()=>{
  if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');
  await exited;rmSync(root,{recursive:true,force:true});
 });
 const ready=async()=>{
  const end=Date.now()+5000;
  while(!stdout.includes('\n')&&child.exitCode===null&&Date.now()<end)await delay(10);
  assert.ok(stdout.includes('\n'),'Keine Ready-Zeile: '+stderr);
  const row=JSON.parse(stdout.split('\n')[0]);
  assert.deepEqual(row,{specit_ready:1,port:row.port,instance_id:config.instance_id,adapter_version:1});
  assert.ok(Number.isInteger(row.port)&&row.port>0&&row.port<=65535);
  return row;
 };
 return {child,config,ready,exited,stdout:()=>stdout,stderr:()=>stderr};
}
async function capabilities(s,port){
 const res=await fetch('http://127.0.0.1:'+port+'/api/workspace/specit/v1/capabilities',{
  method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+s.config.capability},
  body:JSON.stringify({schema_version:1,request_id:randomUUID()}),signal:AbortSignal.timeout(4000)});
 assert.equal(res.status,200);
 const body=await res.json();
 assert.equal(body.data.mode,'integrated');assert.equal(body.data.instance_id,s.config.instance_id);
}
test('SI-20: PORT=0, genau eine Ready-Zeile, echter Capability-Aufruf, kein Seitentimer',async t=>{
 const s=launch(t),row=await s.ready();
 await capabilities(s,row.port);
 await delay(180);
 assert.equal(s.child.exitCode,null);
 await capabilities(s,row.port);
 s.child.stdin.end();
 assert.deepEqual(await deadline(s.exited,5000),{code:0,signal:null});
 assert.equal(s.stdout(),JSON.stringify(row)+'\n');
});
for(const signal of ['SIGTERM','SIGINT'])test('SI-20: '+signal+' beendet mit Exit-Code 0',
 {skip:process.platform==='win32'?'Windows child.kill beendet zwangsweise statt POSIX-Signal zuzustellen':false},async t=>{
 const s=launch(t);await s.ready();
 s.child.kill(signal);
 assert.deepEqual(await deadline(s.exited,5000),{code:0,signal:null});
});
test('SI-20: Supervised ohne Scope endet mit Exit-Code 2 und ohne Ready',async t=>{
 const s=launch(t,{scope:false});
 assert.deepEqual(await deadline(s.exited,5000),{code:2,signal:null});
 assert.equal(s.stdout(),'');assert.match(s.stderr(),/SPECIT_WORKSPACE_CONFIG/);
});

test('SI-20: konfigurierter, aber fehlender Scope endet mit Exit-Code 2',async t=>{
 const s=launch(t,{invalidScope:true});
 assert.deepEqual(await deadline(s.exited,5000),{code:2,signal:null});
 assert.equal(s.stdout(),'');assert.match(s.stderr(),/SPECIT_WORKSPACE_CONFIG/);
});
test('SI-20: EOF schließt den Listener, eine laufende Antwort wird abgeschlossen',async t=>{
 const s=launch(t),row=await s.ready();
 const body=JSON.stringify({schema_version:1,request_id:randomUUID()});
 const req=request({host:'127.0.0.1',port:row.port,path:'/api/workspace/specit/v1/capabilities',method:'POST',
  headers:{authorization:'Bearer '+s.config.capability,'content-type':'application/json','content-length':Buffer.byteLength(body)}});
 t.after(()=>req.destroy());
 const reply=new Promise((resolve,reject)=>{
  req.once('error',reject);
  req.once('response',res=>{
   let raw='';res.setEncoding('utf8');res.on('data',chunk=>raw+=chunk);
   res.once('error',reject);res.once('end',()=>resolve({status:res.statusCode,raw}));
  });
 });
 // Leave the request body incomplete while EOF reaches the supervisor.
 req.write(body.slice(0,10));
 await new Promise((resolve,reject)=>{const connected=socket=>{if(socket.connecting)socket.once('connect',resolve);else resolve();};if(req.socket)connected(req.socket);else req.once('socket',connected);req.once('error',reject);});
 await delay(100);
 s.child.stdin.end();
 await delay(100);
 assert.equal(s.child.exitCode,null,'Prozess muss auf die laufende Anfrage warten');
 req.end(body.slice(10));
 const result=await deadline(reply,4000);
 assert.equal(result.status,200);assert.equal(JSON.parse(result.raw).data.mode,'integrated');
 assert.deepEqual(await deadline(s.exited,5000),{code:0,signal:null});
});
