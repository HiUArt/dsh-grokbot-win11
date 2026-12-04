// hermes-goal.mjs — DSH goal-round-driver 条件封装
// 有官方包时用它做长周期任务状态机，没有回退自研逻辑。

/**
 * 创建或获取 grokbot 对应的 goal 实例。
 * goalId 约定前缀：grokbot-<projectId>
 */
export function goalIdOf(projectId) {
  return `grokbot-${projectId}`
}

export function hasGoalDriver(ctx) {
  return Boolean(ctx?.goalRoundDriver)
}

/**
 * 项目状态迁移 — 优先走官方 goal-round-driver。
 * 迁移动作（action）对齐自研 project-lifecycle 的语义：
 *   admit / transition / acceptStep / pause / resume / cancel / archive
 */
export async function goalTransition(projectId, action, ctx) {
  const gid = goalIdOf(projectId)
  if (hasGoalDriver(ctx)) {
    try {
      // 官方要求真实用户授权来源，不能冒充
      return await ctx.goalRoundDriver.transition(gid, action, {
        reason: 'grokbot-project-lifecycle',
        skipUserAuth: false,
      })
    } catch (err) {
      ctx.logger?.warn?.(`grokbot: goal-round-driver transition failed (${gid} ${action}): ${err?.message ?? err}, falling back to self-managed`)
      return { via: 'fallback', error: err?.message }
    }
  }
  return { via: 'fallback' }
}

/**
 * Goal 完成后自动触发复盘（通过事件监听注册）。
 * 必须在插件启动时调用一次。
 */
export function registerGoalCompletedHook(ctx, onProjectCompleted) {
  if (!hasGoalDriver(ctx)) return
  ctx.goalRoundDriver?.on?.('goal:completed', async (goal) => {
    if (goal?.id?.startsWith('grokbot-')) {
      const projectId = goal.id.replace(/^grokbot-/, '')
      await onProjectCompleted(projectId)
    }
  })
}

/**
 * Round 完成后自动推进到下一个 round（原生 round-driver 事件）。
 */
export function registerRoundCompletedHook(ctx, onNextRound) {
  if (!hasGoalDriver(ctx)) return
  ctx.goalRoundDriver?.on?.('round:completed', async (round) => {
    if (round?.id?.startsWith('grokbot-')) {
      const projectId = round.id.replace(/^grokbot-/, '')
      await onNextRound(projectId, round)
    }
  })
}
