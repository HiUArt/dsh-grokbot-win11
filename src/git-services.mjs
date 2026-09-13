import {mkdir,readFile,rename,writeFile,appendFile} from 'node:fs/promises'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

const PROVIDERS=['gitea','github']
const CREDENTIAL_SCOPE='dsh-grokbot'
const DEFAULTS={
 gitea:{baseUrl:'https://gitea.nasforzhaobo.com:18443',name:'Dell Gitea'},
 github:{baseUrl:'https://api.github.com',name:'GitHub'},
}
const keyOf=provider=>`${CREDENTIAL_SCOPE}/${provider}`
const settingsPath=stateDir=>join(stateDir,'git-services.json')

function providerId(value){const id=String(value||'');if(!PROVIDERS.includes(id))throw Error('不支持的 Git 服务');return id}
function safeBaseUrl(value,provider){
 const raw=String(value||DEFAULTS[provider].baseUrl).trim()
 let url;try{url=new URL(raw)}catch{throw Error('服务地址无效')}
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw Error('服务地址必须是无凭据、查询参数和片段的 HTTP(S) 地址')
 url.pathname=url.pathname.replace(/\/$/,'')
 return url.toString().replace(/\/$/,'')
}
function safeOwner(value){const owner=String(value||'').trim();if(owner&&!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(owner))throw Error('默认所有者无效');return owner}
function safeRepoName(value){const name=String(value||'').trim();if(!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(name)||name.endsWith('.git')||name.endsWith('.'))throw Error('仓库名称无效');return name}
function safeDescription(value){const description=String(value||'').trim();if(description.length>500)throw Error('仓库说明不能超过 500 字');return description}
async function readSettings(stateDir){try{const data=JSON.parse(await readFile(settingsPath(stateDir),'utf8'));return data?.version===1&&data.providers&&typeof data.providers==='object'?data:{version:1,providers:{}}}catch{return {version:1,providers:{}}}}
async function writeSettings(stateDir,data){await mkdir(stateDir,{recursive:true});const path=settingsPath(stateDir),tmp=`${path}.${randomUUID()}.tmp`;await writeFile(tmp,JSON.stringify(data,null,2)+'\n',{mode:0o600});await rename(tmp,path)}

export function credentialAdapter(credentials){
 const service=()=>typeof credentials==='function'?credentials():credentials
 return {
  async configured(provider){try{const credentials=service();return !!(await credentials?.describeRecord?.(keyOf(provider)))?.configured}catch{return false}},
  async get(provider){const credentials=service(),record=await credentials?.readRecord?.(keyOf(provider));const token=record?.kind==='grant'?record.payload?.token:null;return typeof token==='string'&&token?token:null},
  async set(provider,token){const credentials=service();if(!credentials?.modifyRecord)throw Error('DSH 凭据服务不可用');const value=String(token||'').trim();if(!value)throw Error('访问令牌不能为空');await credentials.modifyRecord(keyOf(provider),async()=>({kind:'grant',payload:{token:value}}))},
  async clear(provider){const credentials=service();if(!credentials?.deleteRecord)throw Error('DSH 凭据服务不可用');await credentials.deleteRecord(keyOf(provider))},
 }
}

export async function listGitServices(stateDir,secrets){
 const settings=await readSettings(stateDir)
 return Promise.all(PROVIDERS.map(async provider=>{const saved=settings.providers[provider];return {provider,name:DEFAULTS[provider].name,baseUrl:saved?.baseUrl||DEFAULTS[provider].baseUrl,owner:saved?.owner||'',defaultPrivate:saved?.defaultPrivate!==false,configured:!!saved,credentialConfigured:await secrets.configured(provider),updatedAt:saved?.updatedAt||null}}))
}

export async function configureGitService(stateDir,secrets,provider,input={}){
 provider=providerId(provider)
 const settings=await readSettings(stateDir),old=settings.providers[provider]
 const config={baseUrl:safeBaseUrl(input.baseUrl||old?.baseUrl,provider),owner:safeOwner(input.owner??old?.owner),defaultPrivate:input.defaultPrivate!==undefined?!!input.defaultPrivate:old?.defaultPrivate!==false,updatedAt:Date.now()}
 const token=String(input.token||'').trim()
 if(token)await secrets.set(provider,token)
 else if(!await secrets.configured(provider))throw Error('请提供访问令牌')
 settings.providers[provider]=config;await writeSettings(stateDir,settings)
 return (await listGitServices(stateDir,secrets)).find(item=>item.provider===provider)
}

export async function removeGitService(stateDir,secrets,provider){
 provider=providerId(provider);const settings=await readSettings(stateDir);delete settings.providers[provider];await writeSettings(stateDir,settings);await secrets.clear(provider);return {ok:true,provider}
}

function apiBase(config,provider){return provider==='gitea'?config.baseUrl.replace(/\/api\/v1$/,'')+'/api/v1':config.baseUrl}
async function request(provider,config,token,path,{method='GET',body,fetchImpl=fetch}={}){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000)
 try{
  const response=await fetchImpl(apiBase(config,provider)+path,{method,redirect:'error',signal:controller.signal,headers:{accept:'application/json','content-type':'application/json',authorization:provider==='gitea'?`token ${token}`:`Bearer ${token}`,...(provider==='github'?{'x-github-api-version':'2022-11-28'}:{})},...(body?{body:JSON.stringify(body)}:{})})
  const data=await response.json().catch(()=>({}))
  return {ok:response.ok,status:response.status,data}
 }catch(error){if(error?.name==='AbortError')throw Error('连接 Git 服务超时');throw Error('无法连接 Git 服务')}
 finally{clearTimeout(timer)}
}
async function runtime(stateDir,secrets,provider){
 provider=providerId(provider);const settings=await readSettings(stateDir),config=settings.providers[provider];if(!config)throw Error(`${DEFAULTS[provider].name} 尚未配置`);const token=await secrets.get(provider);if(!token)throw Error(`${DEFAULTS[provider].name} 访问令牌不可用`);return {provider,config,token}
}

export async function testGitService(stateDir,secrets,provider,{fetchImpl=fetch}={}){
 const r=await runtime(stateDir,secrets,provider),result=await request(r.provider,r.config,r.token,'/user',{fetchImpl})
 if(!result.ok)throw Error(`连接验证失败（HTTP ${result.status}）`)
 const login=String(result.data.login||result.data.username||'').trim();if(!login)throw Error('服务未返回账户身份')
 if(['gitea','github'].includes(r.provider)){
  // Both services apply repository-creation authorization before validating
  // the body. An invalid name proves capability without creating anything.
  const capability=await request(r.provider,r.config,r.token,'/user/repos',{method:'POST',body:{name:''},fetchImpl})
  if(capability.status===403)throw Error(r.provider==='gitea'?'账户身份验证成功，但 Gitea 个人建仓需要 write:user 和 write:repository 权限':'账户身份验证成功，但 GitHub 建仓需要 Administration: write 权限')
  if(capability.ok||![400,422].includes(capability.status))throw Error(`无法验证 ${DEFAULTS[r.provider].name} 建仓权限（HTTP ${capability.status}）`)
 }
 return {ok:true,provider:r.provider,account:login,name:r.config.baseUrl,repositoryWrite:true}
}

export async function createRemoteRepository(stateDir,secrets,input,{fetchImpl=fetch}={}){
 const name=safeRepoName(input.name),description=safeDescription(input.description),requestedOwner=safeOwner(input.owner)
 const r=await runtime(stateDir,secrets,input.provider),account=await testGitService(stateDir,secrets,r.provider,{fetchImpl})
 const owner=requestedOwner||safeOwner(r.config.owner)||account.account
 const privateRepo=input.private===undefined?r.config.defaultPrivate:!!input.private
 const existing=await request(r.provider,r.config,r.token,`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`,{fetchImpl})
 let result=existing,reused=existing.ok
 if(!existing.ok&&existing.status!==404)throw Error(`检查仓库失败（HTTP ${existing.status}）`)
 if(!existing.ok){
  const personal=owner.toLowerCase()===account.account.toLowerCase()
  const path=personal?'/user/repos':`/orgs/${encodeURIComponent(owner)}/repos`
  result=await request(r.provider,r.config,r.token,path,{method:'POST',body:{name,description,private:privateRepo,auto_init:false},fetchImpl})
  if(!result.ok){
   if([409,422].includes(result.status)){const retry=await request(r.provider,r.config,r.token,`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`,{fetchImpl});if(retry.ok){result=retry;reused=true}else throw Error(`创建仓库失败（HTTP ${result.status}）`)}
   else throw Error(`创建仓库失败（HTTP ${result.status}）`)
  }
 }
 const repo=result.data,remoteUrl=String(repo.clone_url||repo.ssh_url||'').trim();if(!remoteUrl)throw Error('仓库已创建，但服务未返回 Git 地址')
 const receipt={ok:true,provider:r.provider,name:String(repo.full_name||`${owner}/${name}`),remoteUrl,webUrl:String(repo.html_url||''),private:repo.private!==undefined?!!repo.private:privateRepo,reused,account:account.account}
 await mkdir(stateDir,{recursive:true})
 await appendFile(join(stateDir,'git-service-audit.jsonl'),JSON.stringify({at:Date.now(),action:reused?'reuse-repository':'create-repository',provider:r.provider,repository:receipt.name,projectId:String(input.projectId||'')})+'\n',{mode:0o600})
 return receipt
}
