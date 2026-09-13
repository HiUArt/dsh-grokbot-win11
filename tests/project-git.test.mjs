import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,rm,stat,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {configureProjectRepository,listProjectRepositories,publishProjectRepository,readRepositoryConfig} from '../src/project-git.mjs'

test('local repository initializes with private material excluded',async()=>{
 const root=await mkdtemp(join(tmpdir(),'dsh-project-git-'))
 try{const s=await configureProjectRepository(root,'room-1',{provider:'local'});assert.equal(s.initialized,true);assert.equal(s.provider,'local');assert.equal(s.remoteUrl,'')
  const ignore=await readFile(join(s.workspace,'.gitignore'),'utf8');for(const line of ['.env','*.key','*.pem','node_modules/'])assert.ok(ignore.includes(line))
  assert.equal((await readRepositoryConfig(root,'room-1')).provider,'local')
 }finally{await rm(root,{recursive:true,force:true})}
})

test('publish stages safe files, pushes with ephemeral askpass and verifies the remote ref',async()=>{
 const root=await mkdtemp(join(tmpdir(),'dsh-project-git-')),remote=await mkdtemp(join(tmpdir(),'dsh-project-remote-'))
 try{
  const bare=join(remote,'repo.git')
  const {spawnSync}=await import('node:child_process')
  assert.equal(spawnSync('git',['init','--bare',bare]).status,0)
  const s=await configureProjectRepository(root,'room-1',{provider:'github',remoteUrl:`https://example.invalid/repo.git`})
  await writeFile(join(s.workspace,'README.md'),'hello\n')
  // Keep the persisted HTTPS contract while replacing only this disposable
  // repository's actual test transport with a local bare remote.
  spawnSync('git',['remote','set-url','origin',`file://${bare}`],{cwd:s.workspace})
  const result=await publishProjectRepository(root,'room-1',{token:'never-written-token',username:'x-access-token',commitMessage:'Initial import'})
  assert.equal(result.pushed,true);assert.equal(result.committed,true)
  assert.equal(spawnSync('git',['--git-dir',bare,'rev-parse','refs/heads/main'],{encoding:'utf8'}).stdout.trim(),result.head)
  assert.doesNotMatch(await readFile(join(root,'project-repositories','room-1.json'),'utf8'),/never-written-token/)
 }finally{await rm(root,{recursive:true,force:true});await rm(remote,{recursive:true,force:true})}
})

test('publish refuses tracked private key material before committing',async()=>{
 const root=await mkdtemp(join(tmpdir(),'dsh-project-git-'))
 try{
  const s=await configureProjectRepository(root,'room-1',{provider:'github',remoteUrl:'https://example.invalid/repo.git'})
  await writeFile(join(s.workspace,'leaked.pem'),'secret')
  const {spawnSync}=await import('node:child_process')
  spawnSync('git',['add','-f','leaked.pem'],{cwd:s.workspace})
  await assert.rejects(()=>publishProjectRepository(root,'room-1',{token:'x'}),/敏感文件/)
  assert.equal(spawnSync('git',['rev-parse','--verify','HEAD'],{cwd:s.workspace}).status,128)
 }finally{await rm(root,{recursive:true,force:true})}
})

test('Gitea, GitHub and existing modes share one safe remote model',async()=>{
 const root=await mkdtemp(join(tmpdir(),'dsh-project-git-'))
 try{
  let s=await configureProjectRepository(root,'p',{provider:'gitea',remoteUrl:'ssh://git@192.168.100.10:8421/team/p.git'});assert.equal(s.provider,'gitea');assert.match(s.remoteUrl,/8421/)
  s=await configureProjectRepository(root,'p',{provider:'github',remoteUrl:'https://github.com/team/p.git'});assert.equal(s.remoteUrl,'https://github.com/team/p.git')
  s=await configureProjectRepository(root,'p',{provider:'existing',remoteUrl:'git@example.test:team/p.git'});assert.match(s.remoteUrl,/example/)
  await assert.rejects(()=>configureProjectRepository(root,'bad',{provider:'github',remoteUrl:'https://user:secret@example.test/p.git'}),/凭据/)
  await assert.rejects(stat(join(root,'workspaces','bad')),/ENOENT/)
  await assert.rejects(()=>configureProjectRepository(root,'branch-bad',{provider:'local',defaultBranch:'--upload-pack=oops'}),/分支名称无效/)
  await assert.rejects(stat(join(root,'workspaces','branch-bad')),/ENOENT/)
  const list=await listProjectRepositories(root,[{id:'p',name:'项目'}]);assert.equal(list[0].name,'项目')
 }finally{await rm(root,{recursive:true,force:true})}
})
