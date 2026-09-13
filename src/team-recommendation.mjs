// Deterministic role coverage for project setup. The model may refine names and tasks,
// but it must not silently omit a quality gate implied by the user's request.
const RULES = [
  {id:'pm', pattern:/需求|产品|用户流程|优先级|MVP|product|requirement/i, reason:'需要明确范围、用户流程与验收标准'},
  {id:'ux', pattern:/界面|UI|UX|视觉|交互|动效|设计稿|颜值|美观|页面|dashboard|website|app/i, reason:'涉及界面体验，需要先设计并在实现后做视觉复核'},
  {id:'frontend', pattern:/网页|前端|React|Vue|Svelte|HTML|CSS|界面|UI|UX|页面|dashboard|website/i, reason:'需要把设计实现为真实、响应式且可访问的 Web 界面'},
  {id:'backend', pattern:/后端|服务端|API|数据库|持久化|并发|队列|同步|backend|database/i, reason:'涉及接口、数据一致性或后台流程'},
  {id:'ios', pattern:/\biOS\b|iPhone|iPad|UIKit/i, reason:'需要 iOS 平台实现与设备验证'},
  {id:'android', pattern:/Android|Kotlin|Jetpack Compose/i, reason:'需要 Android 平台实现与设备验证'},
  {id:'harmony', pattern:/鸿蒙|HarmonyOS|ArkTS/i, reason:'需要 HarmonyOS Next 平台实现与设备验证'},
  {id:'macos', pattern:/macOS|Mac\s*应用|SwiftUI|AppKit/i, reason:'需要 macOS 原生实现与桌面交互验证'},
  {id:'windows', pattern:/Windows|Win11|WPF|WinUI|\.NET/i, reason:'需要 Windows 平台实现与真机验证'},
  {id:'security', pattern:/登录|认证|授权|权限|隐私|凭据|密钥|公网|支付|敏感|security|privacy|auth/i, reason:'涉及信任边界、权限、隐私或公开暴露'},
  {id:'ops', pattern:/部署|发布|服务器|Docker|运维|监控|域名|反向代理|production|deploy/i, reason:'需要部署、回退和运行观测'},
  {id:'analyst', pattern:/数据分析|指标|统计|报表|可视化|analytics/i, reason:'需要核对数据口径并形成可复现分析'},
  {id:'researcher', pattern:/调研|搜索|竞品|资料|research/i, reason:'需要检索和核实外部事实'},
]

export function recommendRoles(text,{max=6}={}) {
  const value=String(text||'').normalize('NFKC').trim()
  if(!value)return {roles:[],warnings:['请提供项目目标或需求摘要']}
  const found=[]
  const add=(id,reason,gate='implementation')=>{if(!found.some(r=>r.id===id))found.push({id,reason,gate})}
  add('architect','复杂项目需要维护模块边界、接口契约与实施顺序','design')
  for(const rule of RULES)if(rule.pattern.test(value))add(rule.id,rule.reason,rule.id==='ux'?'design':rule.id==='qa'||rule.id==='security'?'verification':'implementation')
  if(!found.some(r=>['frontend','backend','ios','android','harmony','macos','windows','coder'].includes(r.id)))add('coder','需要通用工程实现与调试','implementation')
  if(found.some(r=>['ux','frontend','backend','ios','android','harmony','macos','windows','coder'].includes(r.id)))add('qa','实现完成后需要独立验证当前版本','verification')
  // Keep the six-person room limit visible. Quality and trust gates cannot be
  // silently displaced when a request spans many implementation platforms.
  const priority=['pm','ux','architect','frontend','backend','ios','android','harmony','macos','windows','security','ops','coder','qa','analyst','researcher']
  found.sort((a,b)=>priority.indexOf(a.id)-priority.indexOf(b.id))
  const limit=Math.max(1,max),roles=[]
  const pin=id=>{const role=found.find(r=>r.id===id);if(role&&!roles.includes(role)&&roles.length<limit)roles.push(role)}
  for(const id of ['ux','security','qa'])pin(id)
  pin(['frontend','backend','ios','android','harmony','macos','windows','coder'].find(id=>found.some(r=>r.id===id)))
  for(const role of found)if(roles.length<limit&&!roles.includes(role))roles.push(role)
  roles.sort((a,b)=>priority.indexOf(a.id)-priority.indexOf(b.id))
  const warnings=found.length>max?[`候选职责 ${found.length} 个，项目群最多 ${max} 个成员；请分阶段引入其余专家，而不是让同一人跨项目兼职。`]:[]
  return {roles,warnings,omitted:found.filter(r=>!roles.some(x=>x.id===r.id))}
}
