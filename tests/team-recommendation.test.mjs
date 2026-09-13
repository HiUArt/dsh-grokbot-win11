import {test} from 'node:test'
import assert from 'node:assert/strict'
import {recommendRoles} from '../src/team-recommendation.mjs'

test('UI work preserves design, implementation and independent QA coverage',()=>{
 const r=recommendRoles('做一个高端、动效自然的 React 项目管理界面')
 for(const id of ['ux','frontend','qa'])assert.ok(r.roles.some(x=>x.id===id),id)
 assert.equal(r.roles.find(x=>x.id==='ux').gate,'design')
 assert.equal(r.roles.find(x=>x.id==='qa').gate,'verification')
})

test('security and platform signals select specialists without exceeding room limit',()=>{
 const r=recommendRoles('开发 Win11 客户端，登录后连接公网服务器和数据库，需要发布部署')
 for(const id of ['windows','backend','security','qa'])assert.ok(r.roles.some(x=>x.id===id),id)
 assert.ok(r.roles.length<=6)
 assert.equal(r.omitted.length,0)
})

test('generic engineering still gets an implementer and QA',()=>{
 const ids=recommendRoles('修复一个复杂软件缺陷').roles.map(x=>x.id)
 assert.ok(ids.includes('architect'));assert.ok(ids.includes('coder'));assert.ok(ids.includes('qa'))
})

test('broad project preserves experience, trust, QA and an implementation owner',()=>{
 const result=recommendRoles('设计 React 管理界面、登录权限、后端 API、iOS Android Windows 客户端并部署到公网',{max:6})
 for(const id of ['ux','security','qa'])assert.ok(result.roles.some(r=>r.id===id),id)
 assert.ok(result.roles.some(r=>['frontend','backend','ios','android','windows','coder'].includes(r.id)))
 assert.equal(result.roles.length,6)
 assert.ok(result.omitted.length>0)
 assert.ok(result.warnings.length>0)
})
