# DeepSeek Hermes 集成指南

v0.7.0-hermes.0 起，插件通过 **4 个条件封装模块** + **bootstrap 入口** 对接 DSH 官方原生能力包。所有 Hermes 功能都是「有官方包用官方、否则降级到自研逻辑」——不会破坏现有 0.6.1 行为。

## 为什么这样设计

插件 0.6.1 自研了一套团队框架（crew 39KB + dispatch 7.6KB + exec 2KB + lifecycle 8.6KB + tasks 8.1KB + handoff 3.7KB + memory 2.4KB ≈ 71KB），而 DSH 官方已经内置三层原生能力：

| 官方包 | 替换自研 | 大小 |
|--------|----------|------|
| `agent-team`（experimental） | crew + dispatch + exec 三层锁 | revision CAS 防并发，幂等派工 |
| `goal-round-driver`（稳定） | project-lifecycle 状态机 | 原生 round 推进 + 真实用户授权 |
| `subagent`（稳定） | session-handle + project-handoff | 原生 followup + 冷恢复 |
| `compaction`（稳定） | context-maintenance + context-policy | 官方压缩服务 |

替换后可以**删掉约 25KB 自研代码**，同时获得官方包的长期维护和版本兼容。

## 文件结构

```
src/
├── hermes-bootstrap.mjs       ← 一行式集成入口（mergeInject + bootstrapHermes + hermesMigrateCrew）
├── hermes-goal.mjs            ← goal-round-driver 条件封装
├── hermes-agent-team.mjs      ← agent-team 条件封装 + crew schema 迁移
├── hermes-subagent.mjs        ← subagent followup + 冷恢复
└── hermes-compaction.mjs      ← 官方 compaction 条件封装
```

## 启用步骤（在 index.mjs 里加两行）

### 第 1 步：合并 inject

```javascript
// 在 import 列表最后加：
import { HERMES_INJECT, mergeInject } from './hermes-bootstrap.mjs'

// 把原来的:
export const inject = ['agents', 'webServer', 'agentDefaultModel', 'llm']

// 改成:
export const inject = mergeInject(['agents', 'webServer', 'agentDefaultModel', 'llm'])
// 等价于 ['agents', 'webServer', 'agentDefaultModel', 'llm',
//        'goalRoundDriver', 'agentTeam', 'subagent', 'compaction']
```

### 第 2 步：启动时调用 bootstrap

```javascript
// 在 apply(ctx) 里 crew 初始化完成后加：
ctx.effect(() => {
  void bootstrapHermes(ctx)
}, 'grokbot:hermes-boot')
```

### 第 3 步（可选）：crew.json 自动迁移

```javascript
// 在 loadOrCreateCrew() 之后加：
crewState.crew = hermesMigrateCrew(crewState.crew)
```

这会把旧 schema 自动转成新 schema（`routing.default` → `lead`，`bots` → `members`）。旧 crew.json 仍然能正常工作。

## 降级行为

| 官方包不存在时 | 降级到 |
|---------------|--------|
| `goalRoundDriver` | 自研 `project-lifecycle` 状态机 |
| `agentTeam`（或版本 < 0.1.0-rc.6） | 自研 `WakeScheduler` + `runExclusively` 三层锁 |
| `subagent` | 自研 `handoffDsh` 适配器 |
| `compaction` | 自研 `context-maintenance` 手动维护接口 |

降级时日志会输出 `grokbot-hermes: enabled services = {...}`，可以看到哪些官方包被加载、哪些走了 fallback。

## 安全性

- `goalTransition()` 里 `skipUserAuth: false` — **不能冒充用户**，自动协调时会被官方包拦截
- `dispatchTask()` 带 `expectedRevision` — CAS 冲突时幂等返回，不重复派工
- 所有模块都是**条件加载**（`ctx?.goalRoundDriver` 判断），不会因官方包不存在而 crash

## 与 0.6.1 的兼容性

- 业务层（Grok UI / inbox 协议 / 角色库 / 审批规则 / 复盘评分）全部保留
- `crew.json` schema 自动迁移，旧文件不需要手动改
- `stateDir` 路径不变
- 所有 HTTP API 路由不变

## 后续优化方向

1. **exec.mjs 三层锁删除**（agent-team CAS 替代后）
2. **context-maintenance.mjs + context-policy.mjs 删除**（compaction 替代后）
3. **agent-team 任务 DAG 接入**（`blockedBy` 依赖图自动就绪检测）
4. **subagent identity 完全对齐**（取消 `session-handle.mjs` 自研身份管理）
