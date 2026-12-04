// hermes-bootstrap.mjs — 一行式 Hermes 集成入口
// 在 index.mjs 顶部加一行：import { bootstrapHermes } from './hermes-bootstrap.mjs'
// 在 apply(ctx) 里 crew 初始化完成后调用：await bootstrapHermes(ctx)

import { registerGoalCompletedHook, registerRoundCompletedHook } from './hermes-goal.mjs'
import { hasAgentTeam, migrateCrewSchema } from './hermes-agent-team.mjs'
import { resumeAllSubagents } from './hermes-subagent.mjs'
import { triggerCompaction } from './hermes-compaction.mjs'

export const HERMES_INJECT = [
  'goalRoundDriver',
  'agentTeam',
  'subagent',
  'compaction',
]

export async function bootstrapHermes(ctx) {
  const info = {
    goalRoundDriver: !!ctx?.goalRoundDriver,
    agentTeam: await hasAgentTeam(ctx),
    subagent: !!ctx?.subagent,
    compaction: !!ctx?.compaction,
  }
  ctx.logger?.info?.(`grokbot-hermes: enabled services = ${JSON.stringify(info)}`)

  // subagent 冷恢复（进程重启后续接 followup 队列）
  await resumeAllSubagents(ctx)

  // 给 ctx 注入 Hermes 增强方法
  ctx.hermes = {
    triggerCompaction: (sessionId, reason = 'grokbot-context-maintenance') =>
      triggerCompaction(sessionId, ctx, reason),
  }

  return info
}

/**
 * 在 index.mjs 里用来合并 inject 数组：
 *   export const inject = ['agents', 'webServer', ...].concat(HERMES_INJECT)
 */
export function mergeInject(baseInject) {
  return [...new Set([...baseInject, ...HERMES_INJECT])]
}

/**
 * crew.json 自动迁移（旧 schema → 新 schema）
 * 在 index.mjs loadOrCreateCrew() 之后调用：
 *   crewState.crew = hermesMigrateCrew(crewState.crew)
 */
export function hermesMigrateCrew(crew) {
  return migrateCrewSchema(crew)
}
