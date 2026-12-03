# Windows 11 适配说明（v0.6.1 本地基线）

本文件记录把 dsh-grokbot 0.6.1 从「仅 macOS arm64 验证」改造为可在 Windows 11 正常运行的改动、验证方式与已知限制。改造不触碰 DSH 本体或用户 profile，只修改插件源码并重新构建 `lib/`。

## 一、为什么原版在 Windows 11 上不能直接工作

原版把若干 macOS / POSIX 专有行为写死在源码中：

| 位置 | 原实现 | Windows 上的问题 |
| --- | --- | --- |
| `src/index.mjs` 本地执行 | `spawn('/bin/bash', ['-c', command])` | Windows 无 `/bin/bash`，本地模式命令全部失败 |
| `src/index.mjs` 家目录 | `config.sshKey.replace(/^~/, process.env.HOME \|\| '')` | Windows 通常未设置 `HOME`，SSH 密钥路径解析失败 |
| `src/index.mjs` 本地预览 | `curl` + `nohup python3 -m http.server` + `/tmp` | 依赖 POSIX 工具链与 `/dev/null` |
| `src/index.mjs` 打开浏览器 | 仅远程 VM 分支（`chromium` + `DISPLAY=:99`） | 本地模式无法打开默认浏览器 |
| `src/index.mjs` 文件定位 | `spawn('open', ['-R', ...])` | macOS 专有，Windows 无 `open` |
| `src/project-git.mjs` Git 凭据 | 写 `#!/bin/sh` askpass 脚本 | Windows Git 无法执行无扩展名的 sh 脚本 |
| `src/screenshots.mjs` 截图 | 仅 `/usr/sbin/screencapture`，其他平台直接拒绝 | Windows 内置截图完全不可用 |
| `src/client/screenshot-control.tsx` | 提示文案硬编码 `⌃⇧⌘4` / `⌘V` | 与 Windows 快捷键不符 |
| `package.json` build/check | POSIX `mktemp` / `trap` / `.sh` 脚本 | Windows shell 无法直接执行 |

## 二、改造内容

所有平台差异集中到新增的 `src/platform.mjs`，由它统一提供：

- `shellInvocation()`：Windows 返回 `ComSpec`（默认 `cmd.exe`）+ `/d /s /c`，POSIX 保持 `/bin/bash -c`。
- `homeDir()` / `expandHome()`：优先 `USERPROFILE`，兼容 `HOME`，回退 `os.homedir()`，正确解析 `~`、`~/`。
- `probeLocalPort()`：Node 原生 HTTP 探测 `127.0.0.1`，替代 `curl -w %{http_code}`。
- `startPreviewServer()`：直接 `spawn(process.execPath, ['-e', ...])` 启动 Node 静态服务，替代 `nohup python3 -m http.server`，含路径穿越防护与常见 MIME 类型；生命周期由插件 shutdown 统一 kill。
- `openBrowserInvocation()`：Windows 用 `cmd /c start "" <url>`，macOS 用 `open`，Linux 用 `xdg-open`。
- `revealInvocation()`：Windows 用 `explorer.exe /select,`，macOS 用 `open -R`，Linux 用 `xdg-open`。
- `createGitAskpass()`：Windows 生成 `askpass.js` + `askpass.cmd`（凭据只经环境变量传入，不落盘明文），POSIX 保持原 `/bin/sh` 脚本。

其他改动：

- `src/index.mjs`：`localExec` 改用跨平台 shell 并监听 `error` 事件；4 处 SSH 密钥路径改用 `expandHome`；本地模式预览服务改用 Node 静态服务；`launchVmBrowser` 本地分支走系统默认浏览器；修复 `computer_screenshot` 中误用 `config` 变量的缺陷；两处 `open -R` 改用 `revealInvocation`；`rsync` 镜像增加 `error` 处理；shutdown 增加本地预览服务回收。
- `src/screenshots.mjs`：新增 Windows 截图分支，用 PowerShell + `System.Drawing` 实现全屏与框选截图（支持 5/10 秒延时、Esc 取消），macOS 分支与 Linux 拒绝行为保持不变。
- `src/client/screenshot-control.tsx`：截图提示按 `navigator.platform` 显示 Windows（`Win+Shift+S` / `Ctrl+V`）或 macOS 快捷键。
- `src/project-git.mjs`：`withAskpass` 改用 `createGitAskpass`，Windows 与 POSIX 走同一套安全凭据接口。
- `docs/INSTALL.md` / `README.md`：补充 Windows 11 支持说明与 PowerShell 校验和命令。

## 三、验证结果

环境：Windows 11 家庭版 10.0.26300，Node v26.5.1，pnpm 11.22.0，Git 2.45.2。

- 语法检查：`node --check` 全部通过（`src/index.mjs`、`src/crew.mjs`、`src/inbox.mjs`、`src/project-git.mjs`、`src/screenshots.mjs`、`src/platform.mjs`）。
- 截图模块测试：5/5 通过（含新增 2 个 Windows 截图用例）。
- Git 仓库模块测试：4/4 通过（含 Windows askpass 凭据推送）。
- 全量 `node --test tests/*.test.mjs`：323 项中 316 通过；剩余 7 项经原始版本 worktree 对照，均为改动前即存在的 Windows 环境问题（非管理员无法创建 symlink、测试断言硬编码 POSIX 路径 `/state/workspace`、并发时序断言 flaky、截图留证测试依赖浏览器真实截图），与本次适配无关。
- `npx tsdown --config ./tsdown.config.ts` 构建成功；产物 `lib/index.mjs` 与 `lib/client.js` 已包含全部 Windows 适配代码。

## 四、已知限制

- 团队共享电脑（computer.json）的远程分支仍按 Linux VM 设计（`scrot`、`DISPLAY=:99`、`rsync`）；Windows 本地模式已改为原生实现，远程 Linux VM 模式未变。
- `computer_screenshot` 工具在远程 VM 上依赖 `scrot`；Windows 本地模式下内置的 PowerShell 截图走 `src/screenshots.mjs` 路径（聊天窗口截图按钮），二者是不同入口。
- 构建/打包脚本（`.sh`）仍为 POSIX 写法；Windows 上可用 `npx tsdown --config ./tsdown.config.ts` 直接重建 `lib/`，安装预编译 tgz 无需构建。
- 全量测试中的 7 项 Windows 环境固有失败不影响插件运行时功能；如需在 Windows 上跑通全部测试，需以管理员身份运行（解除 symlink 限制）并调整测试对 POSIX 路径/时序的硬编码假设。
