import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {configureGitService,createRemoteRepository,listGitServices,removeGitService,testGitService} from '../src/git-services.mjs'

function secrets(){
 const values=new Map()
 return {values,async configured(id){return values.has(id)},async get(id){return values.get(id)||null},async set(id,value){values.set(id,value)},async clear(id){values.delete(id)}}
}
const json=(status,data)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json'}})

test('service settings keep token outside ordinary configuration and never return it',async()=>{
 const root=await mkdtemp(join(tmpdir(),'dsh-git-service-')),vault=secrets()
 try{
  const service=await configureGitService(root,vault,'gitea',{baseUrl:'https://gitea.example.test/',owner:'team',token:'private-token',defaultPrivate:true})
  assert.equal(service.credentialConfigured,true);assert.equal(service.baseUrl,'https://gitea.example.test')
  const text=await readFile(join(root,'git-services.json'),'utf8');assert.doesNotMatch(text,/private-token/)
  assert.doesNotMatch(JSON.stringify(await listGitServices(root,vault)),/private-token/)
  await removeGitService(root,vault,'gitea');assert.equal(vault.values.has('gitea'),false)
 }finally{await rm(root,{recursive:true,force:true})}
})

test('Gitea connection and repository creation use official API shape and are retry safe',async()=>{
 const root=await mkdtemp(join(tmpdir(),'dsh-git-service-')),vault=secrets(),calls=[]
 try{
  await configureGitService(root,vault,'gitea',{baseUrl:'https://gitea.example.test',token:'secret',owner:'alice'})
  let exists=false
  const fetchImpl=async(url,init)=>{calls.push({url,method:init.method,auth:init.headers.authorization,body:init.body});if(url.endsWith('/user'))return json(200,{login:'alice'});if(url.endsWith('/repos/alice/demo')&&init.method==='GET')return exists?json(200,{full_name:'alice/demo',ssh_url:'ssh://git@gitea/alice/demo.git',clone_url:'https://gitea/alice/demo.git',private:true,html_url:'https://gitea/alice/demo'}):json(404,{message:'missing'});if(url.endsWith('/user/repos')){if(JSON.parse(init.body).name==='')return json(422,{message:'name required'});exists=true;return json(201,{full_name:'alice/demo',ssh_url:'ssh://git@gitea/alice/demo.git',clone_url:'https://gitea/alice/demo.git',private:true,html_url:'https://gitea/alice/demo'})}return json(500,{})}
  assert.equal((await testGitService(root,vault,'gitea',{fetchImpl})).account,'alice')
  const first=await createRemoteRepository(root,vault,{provider:'gitea',name:'demo',projectId:'p1'},{fetchImpl});assert.equal(first.reused,false);assert.equal(first.remoteUrl,'https://gitea/alice/demo.git');assert.equal(first.account,'alice')
  const second=await createRemoteRepository(root,vault,{provider:'gitea',name:'demo',projectId:'p1'},{fetchImpl});assert.equal(second.reused,true)
  assert.equal(calls.filter(call=>call.url.endsWith('/user/repos')&&JSON.parse(call.body).name==='demo').length,1)
  assert.ok(calls.every(call=>call.auth==='token secret'))
  const audit=await readFile(join(root,'git-service-audit.jsonl'),'utf8');assert.doesNotMatch(audit,/secret/);assert.match(audit,/create-repository/)
 }finally{await rm(root,{recursive:true,force:true})}
})

test('Gitea connection rejects a token that can read the user but cannot create repositories',async()=>{
 const root=await mkdtemp(join(tmpdir(),'dsh-git-service-')),vault=secrets()
 try{
  await configureGitService(root,vault,'gitea',{token:'read-only-token'})
  const fetchImpl=async(url)=>url.endsWith('/user')?json(200,{login:'alice'}):json(403,{message:'token scope is not enough'})
  await assert.rejects(()=>testGitService(root,vault,'gitea',{fetchImpl}),/需要 write:user 和 write:repository/)
 }finally{await rm(root,{recursive:true,force:true})}
})

test('GitHub organization creation uses bearer auth and private default',async()=>{
 const root=await mkdtemp(join(tmpdir(),'dsh-git-service-')),vault=secrets(),calls=[]
 try{
  await configureGitService(root,vault,'github',{token:'gh-token',owner:'acme'})
  const fetchImpl=async(url,init)=>{calls.push({url,init});if(url.endsWith('/user'))return json(200,{login:'alice'});if(url.endsWith('/user/repos'))return json(422,{message:'name required'});if(url.endsWith('/repos/acme/app'))return json(404,{});if(url.endsWith('/orgs/acme/repos'))return json(201,{full_name:'acme/app',ssh_url:'git@github.com:acme/app.git',clone_url:'https://github.com/acme/app.git',private:true,html_url:'https://github.com/acme/app'});return json(500,{})}
  const result=await createRemoteRepository(root,vault,{provider:'github',name:'app',projectId:'p'},{fetchImpl})
  assert.equal(result.private,true);assert.ok(calls.some(call=>call.url.endsWith('/orgs/acme/repos')));assert.ok(calls.every(call=>call.init.headers.authorization==='Bearer gh-token'))
 }finally{await rm(root,{recursive:true,force:true})}
})

test('GitHub connection rejects identity-only token without repository administration',async()=>{
 const root=await mkdtemp(join(tmpdir(),'dsh-git-service-')),vault=secrets()
 try{
  await configureGitService(root,vault,'github',{token:'contents-only'})
  const fetchImpl=async(url)=>url.endsWith('/user')?json(200,{login:'alice'}):json(403,{message:'Resource not accessible by personal access token'})
  await assert.rejects(()=>testGitService(root,vault,'github',{fetchImpl}),/Administration: write/)
 }finally{await rm(root,{recursive:true,force:true})}
})

test('invalid service and repository input fails before network calls',async()=>{
 const root=await mkdtemp(join(tmpdir(),'dsh-git-service-')),vault=secrets()
 try{
  await assert.rejects(()=>configureGitService(root,vault,'gitea',{baseUrl:'file:///etc/passwd',token:'x'}),/HTTP/)
  await configureGitService(root,vault,'github',{token:'x'})
  let calls=0;await assert.rejects(()=>createRemoteRepository(root,vault,{provider:'github',name:'../bad'},{fetchImpl:async()=>{calls++;return json(500,{})}}),/仓库名称/);assert.equal(calls,0)
 }finally{await rm(root,{recursive:true,force:true})}
})
