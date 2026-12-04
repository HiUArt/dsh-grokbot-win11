// hermes-subagent.mjs — DSH subagent followup + 冷恢复条件封装
// 不硬改 session-handle.mjs，只对接 followup 链路。

export function hasSubagent(ctx) {
  return Boolean(ctx?.subagent)
}

/**
 * 给 grokbot 创建的 session 打身份标签，
 * 让 subagent followup 能找到正确的父 Agent。
 */
export async function tagGrokbotSession(sessionId, botId, ctx) {
  if (!hasSubagent(ctx)) return
  try {
    await ctx.subagent.tagSession(sessionId, { owner: 'grokbot', botId })
  } catch (err) {
    ctx.logger?.warn?.(`grokbot: tagSession failed (${sessionId}): ${err?.message}`)
  }
}

/**
 * bot↔bot 接力（原生 followup）。
 * 有 subagent 时走 FIFO 续接，没有降级到自研 handoffDsh。
 */
export async function subagentFollowup(fromSessionId, toSessionId, taskId, ctx) {
  if (hasSubagent(ctx)) {
    try {
      return await ctx.subagent.followup(fromSessionId, toSessionId, {
        taskId,
        reason: 'grokbot-handoff',
      })
    } catch (err) {
      ctx.logger?.warn?.(`grokbot: subagent followup failed (${fromSessionId}→${toSessionId}): ${err?.message}`)
    }
  }
  return { via: 'fallback' }
}

/**
 * 冷恢复：进程重启后自动续接所有 grokbot 的 followup 队列。
 * 启动时调用一次。
 */
export async function resumeAllSubagents(ctx) {
  if (!hasSubagent(ctx)) return
  try {
    await ctx.subagent.resumeAll({ owner: 'grokbot' })
    ctx.logger?.info?.('grokbot: subagent resumeAll done')
  } catch (err) {
    ctx.logger?.warn?.(`grokbot: subagent resumeAll failed: ${err?.message}`)
  }
}
