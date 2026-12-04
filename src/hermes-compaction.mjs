// hermes-compaction.mjs — DSH 官方 compaction 条件封装
// 有官方包时用它替换自研 context-maintenance 逻辑。

export function hasCompaction(ctx) {
  return Boolean(ctx?.compaction)
}

/**
 * 触发上下文压缩。优先走官方 compaction 服务。
 * 降级返回 null 让调用方继续用自研逻辑。
 */
export async function triggerCompaction(sessionId, ctx, reason = 'grokbot-context-maintenance') {
  if (hasCompaction(ctx)) {
    try {
      const result = await ctx.compaction.trigger(sessionId, { reason })
      return { via: 'official', result }
    } catch (err) {
      ctx.logger?.warn?.(`grokbot: compaction trigger failed (${sessionId}): ${err?.message}, falling back to self-maintenance`)
    }
  }
  return { via: 'fallback' }
}
