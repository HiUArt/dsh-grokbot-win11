import {chmod,mkdir,mkdtemp,readFile,readdir,rm,writeFile,rename,stat} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {spawn} from 'node:child_process'
import {randomUUID} from 'node:crypto'

export const GIT_PROVIDERS={
 local:{id:'local',name:'仅本地',description:'离线版本、分支与回滚，不上传'},
 gitea:{id:'gitea',name:'Dell Gitea',description:'内部项目与局域网协作',recommended:true},
 github:{id:'github',name:'GitHub',description:'外部协作与开源发布'},
 existing:{id:'existing',name:'已有仓库',description:'连接现有 Git 远端'},
}
const validId=id=>/^[a-zA-Z0-9_-]+$/.test(String(id||''))
const configDir=stateDir=>join(stateDir,'project-repositories')
const configPath=(stateDir,id)=>join(configDir(stateDir),`${id}.json`)
export const defaultProjectWorkspace=(stateDir,id)=>join(stateDir,'workspaces',id,'repo')

function git(cwd,args,{allowFailure=false,env={}}={}){
 return new Promise((ok,fail)=>{
  const child=spawn('git',args,{cwd,stdio:['ignore','pipe','pipe'],env:{...process.env,GIT_TERMINAL_PROMPT:'0',...env}})
  let out='',err='';child.stdout.on('data',d=>out+=d);child.stderr.on('data',d=>err+=d)
  child.on('error',fail);child.on('close',code=>code===0||allowFailure?ok({ok:code===0,code,text:(out||err).trim()}):fail(Error((err||out||`git exited ${code}`).trim().slice(0,1000))))
 })
}

function sensitiveTrackedPath(path){
 const parts=String(path||'').split('/')
 const name=parts.at(-1)||''
 return parts.includes('.deepseekbot')&&parts.includes('private')
  ||/^\.env(?:\.|$)/.test(name)&&name!=='.env.example'
  ||/\.(?:key|pem|p12)$/i.test(name)
}

async function withAskpass(token,username,run){
 const dir=await mkdtemp(join(tmpdir(),'dsh-git-askpass-')),path=join(dir,'askpass.sh')
 try{
  await writeFile(path,`#!/bin/sh\ncase "$1" in\n  *Username*) printf '%s\\n' "$DSH_GIT_USERNAME" ;;\n  *Password*) printf '%s\\n' "$DSH_GIT_TOKEN" ;;\n  *) exit 1 ;;\nesac\n`,{mode:0o700})
  await chmod(path,0o700)
  return await run({GIT_ASKPASS:path,GIT_ASKPASS_REQUIRE:'force',DSH_GIT_TOKEN:token,DSH_GIT_USERNAME:username})
 }finally{await rm(dir,{recursive:true,force:true})}
}
function safeRemote(value){
 const url=String(value||'').trim()
 if(!url)return ''
 if(/[\r\n\0]/.test(url)||url.length>2048)throw Error('远端地址无效')
 if(/^https?:\/\/[^/@]+:[^/@]+@/i.test(url))throw Error('远端地址不能包含用户名或凭据')
 if(!/^(https?:\/\/|ssh:\/\/|git@|[\w.-]+@?[\w.-]*:)/i.test(url))throw Error('请输入 HTTPS 或 SSH Git 地址')
 return url
}
function safeBranch(value){
 const branch=String(value||'main').trim()
 if(!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/.test(branch)||branch.includes('..')||branch.includes('//')||branch.endsWith('/')||branch.endsWith('.lock'))throw Error('默认分支名称无效')
 return branch
}
export async function readRepositoryConfig(stateDir,projectId){
 if(!validId(projectId))return null
 try{return JSON.parse(await readFile(configPath(stateDir,projectId),'utf8'))}catch{return null}
}
export async function repositoryStatus(config){
 if(!config)return {configured:false}
 const exists=await stat(join(config.workspace,'.git')).then(s=>s.isDirectory()||s.isFile()).catch(()=>false)
 if(!exists)return {configured:true,initialized:false,...config}
 const [branch,head,dirty,remote]=await Promise.all([
  git(config.workspace,['branch','--show-current'],{allowFailure:true}),git(config.workspace,['rev-parse','--short','HEAD'],{allowFailure:true}),
  git(config.workspace,['status','--porcelain=v1'],{allowFailure:true}),git(config.workspace,['remote','get-url',config.remoteName||'origin'],{allowFailure:true}),
 ])
 return {configured:true,initialized:true,...config,branch:branch.text||'detached',head:head.ok?head.text:null,changed:dirty.text?dirty.text.split('\n').filter(Boolean).length:0,remoteUrl:remote.ok?remote.text:(config.remoteUrl||'')}
}
export async function configureProjectRepository(stateDir,projectId,input={}){
 if(!validId(projectId))throw Error('项目 ID 无效')
 const provider=String(input.provider||'local')
 if(!GIT_PROVIDERS[provider])throw Error('不支持的 Git 模式')
 const remoteUrl=provider==='local'?'':safeRemote(input.remoteUrl)
 if(provider!=='local'&&!remoteUrl)throw Error(provider==='gitea'?'请提供 Dell Gitea 仓库地址':provider==='github'?'请提供 GitHub 仓库地址':'请提供已有仓库地址')
 const old=await readRepositoryConfig(stateDir,projectId)
 const defaultBranch=safeBranch(input.defaultBranch||old?.defaultBranch||'main')
 const workspace=defaultProjectWorkspace(stateDir,projectId)
 await mkdir(workspace,{recursive:true})
 const hasGit=await stat(join(workspace,'.git')).then(()=>true).catch(()=>false)
 if(!hasGit)await git(workspace,['init','-b',defaultBranch])
 const ignore=join(workspace,'.gitignore')
 const existing=await readFile(ignore,'utf8').catch(()=> '')
 const required=['.env','.env.*','!.env.example','*.key','*.pem','*.p12','*.log','node_modules/','.DS_Store','.deepseekbot/private/']
 const missing=required.filter(line=>!existing.split('\n').includes(line))
 if(missing.length)await writeFile(ignore,[existing.trimEnd(),...missing].filter(Boolean).join('\n')+'\n')
 const remoteName='origin'
 if(remoteUrl){const current=await git(workspace,['remote','get-url',remoteName],{allowFailure:true});await git(workspace,current.ok?['remote','set-url',remoteName,remoteUrl]:['remote','add',remoteName,remoteUrl])}
 else {const current=await git(workspace,['remote','get-url',remoteName],{allowFailure:true});if(current.ok)await git(workspace,['remote','remove',remoteName])}
 const now=Date.now()
 const config={version:1,projectId,provider,workspace,remoteName,remoteUrl,defaultBranch,createdAt:old?.createdAt||now,updatedAt:now}
 await mkdir(configDir(stateDir),{recursive:true});const path=configPath(stateDir,projectId),tmp=`${path}.${randomUUID()}.tmp`;await writeFile(tmp,JSON.stringify(config,null,2)+'\n');await rename(tmp,path)
 return repositoryStatus(config)
}

export async function publishProjectRepository(stateDir,projectId,input={}){
 const config=await readRepositoryConfig(stateDir,projectId)
 if(!config||!['gitea','github'].includes(config.provider))throw Error('项目尚未绑定可发布的 Git 服务')
 const token=String(input.token||'')
 if(!token)throw Error('Git 服务访问令牌不可用')
 if(!/^https:\/\//i.test(config.remoteUrl||''))throw Error('自动推送仅使用无凭据 HTTPS 远端')
 const branch=safeBranch(config.defaultBranch||'main'),workspace=config.workspace
 await git(workspace,['add','--all'])
 const tracked=(await git(workspace,['ls-files'])).text.split('\n').filter(Boolean)
 const sensitive=tracked.filter(sensitiveTrackedPath)
 if(sensitive.length){await git(workspace,['reset'],{allowFailure:true});throw Error(`拒绝提交敏感文件：${sensitive.slice(0,5).join('、')}`)}
 const staged=await git(workspace,['diff','--cached','--quiet'],{allowFailure:true})
 let committed=false
 if(!staged.ok){
  const message=String(input.commitMessage||'Initialize project repository').trim().slice(0,200)||'Initialize project repository'
  await git(workspace,['-c','user.name=DeepSeekBot','-c','user.email=deepseekbot@localhost','commit','-m',message])
  committed=true
 }
 const head=await git(workspace,['rev-parse','HEAD'],{allowFailure:true})
 if(!head.ok)throw Error('项目仓库没有可推送的提交')
 const username=String(input.username||'').trim()||(config.provider==='github'?'x-access-token':'git')
 await withAskpass(token,username,async env=>{
  await git(workspace,['push','--set-upstream',config.remoteName||'origin',branch],{env})
  const remote=await git(workspace,['ls-remote','--exit-code','--heads',config.remoteName||'origin',`refs/heads/${branch}`],{env})
  if(remote.text.split(/\s+/)[0]!==head.text)throw Error('远端分支校验失败：提交与本地不一致')
 })
 return {ok:true,provider:config.provider,branch,head:head.text,committed,pushed:true,status:await repositoryStatus(config)}
}
export async function listProjectRepositories(stateDir,projects=[]){
 const ids=new Set(projects.map(p=>p.id));for(const name of await readdir(configDir(stateDir)).catch(()=>[]))if(name.endsWith('.json'))ids.add(name.slice(0,-5))
 return Promise.all([...ids].map(async id=>{const config=await readRepositoryConfig(stateDir,id);return {id,name:projects.find(p=>p.id===id)?.name||id,status:await repositoryStatus(config)}}))
}
