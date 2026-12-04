// hermes-agent-team.mjs — DSH agent-team 条件封装
// experimental 包，必须版本守卫 + 降级路径。

/**
 * 版本比较：a >= b 则返回 true。
 * 简化语义（只比较 rc 数字部分和 x.y.z）。
 */
export function compareVersions(a, b) {
  if (!a || !b) return false
  const na = a.match(/(\d+)\.(\d+)\.(\d+)(?:-rc\.(\d+))?/)
  const nb = b.match(/(\d+)\.(\d+)\.(\d+)(?:-rc\.(\d+))?/)
  if (!na || !nb) return false
  for (let i = 1; i <= 4; i++) {
    const va = parseInt(na[i] ?? '0', 10)
    const vb = parseInt(nb[i] ?? '0', 10)
    if (va > vb) return true
    if (va < vb) return false
  }
  return true // equal
}

export async function hasAgentTeam(ctx) {
  if (!ctx?.agentTeam) return false
  const version = await ctx.agentTeam?.getVersion?.().catch(() => null)
  return compareVersions(version, '0.1.0-rc.6')
}

/**
 * crew.json 自动迁移：旧 schema → 新 schema
 *   routing.default → lead
 *   bots → members
 *   id → teamId
 */
export function migrateCrewSchema(crew) {
  if (!crew) return crew
  const migrated = { ...crew }
  if (!migrated.teamId) migrated.teamId = `grokbot-${migrated.id ?? 'default'}`
  if (!migrated.lead && migrated.routing?.default) migrated.lead = migrated.routing.default
  if (!migrated.members && migrated.bots) migrated.members = migrated.bots
  return migrated
}

/**
 * 通过 agent-team 创建任务（带 revision CAS 防并发）。
 * CAS 冲突时幂等返回，不抛错。
 */
export async function dispatchTask(job, ctx) {
  if (!(await hasAgentTeam(ctx))) {
    return { via: 'fallback' }
  }
  const taskId = `grokbot-${job.jobId ?? job.id ?? job.taskId ?? ''}`
  try {
    await ctx.agentTeam.createTask(taskId, {
      subject: String(job.text ?? job.subject ?? '').slice(0, 80),
      owner: job.toBot ?? job.owner ?? ctx.crew?.lead,
      blockedBy: job.blockedBy ?? [],
      expectedRevision: job.revision ?? 0,
    })
    return { dispatched: true, via: 'agent-team', taskId }
  } catch (err) {
    const code = err?.code ?? ''
    if (code === 'CAS_CONFLICT') {
      return { dispatched: false, reason: 'already-dispatched', via: 'agent-team' }
    }
    ctx.logger?.warn?.(`grokbot: agent-team createTask failed (${taskId}): ${err?.message ?? err}`)
    return { via: 'fallback', error: err?.message }
  }
}
