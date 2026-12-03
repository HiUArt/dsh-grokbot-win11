// 跨平台适配层（Windows 11 / macOS / Linux）
// 所有平台差异集中在此：shell、homedir、本机 HTTP 探测/预览服务、浏览器打开、文件管理器定位、git askpass。
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { mkdtemp, writeFile, chmod, rm } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'

export const IS_WIN = process.platform === 'win32'
export const IS_MAC = process.platform === 'darwin'

/** 解析 ~ 前缀为用户主目录；不依赖 process.env.HOME（Windows 常未设置）。 */
export function homeDir() {
  return process.env.USERPROFILE || process.env.HOME || homedir()
}
export function expandHome(value, fallback = '') {
  const p = String(value || fallback || '')
  if (p === '~') return homeDir()
  if (p.startsWith('~/') || p.startsWith('~\\')) return join(homeDir(), p.slice(2))
  return p
}

/** 本地命令执行所需的 shell 与参数前缀。 */
export function shellInvocation(platform = process.platform) {
  if (platform === 'win32') {
    const comspec = process.env.ComSpec || join(process.env.SystemRoot || 'C:\\Windows', 'System32\\cmd.exe')
    return { file: comspec, prefix: ['/d', '/s', '/c'] }
  }
  return { file: '/bin/bash', prefix: ['-c'] }
}

/** 在系统默认浏览器打开 URL。返回可供 spawn 使用的 { file, args }。 */
export function openBrowserInvocation(url, platform = process.platform) {
  const target = String(url || '')
  if (platform === 'win32') return { file: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', 'start', '""', target] }
  if (platform === 'darwin') return { file: 'open', args: [target] }
  return { file: 'xdg-open', args: [target] }
}

/** 在文件管理器中定位文件/目录。返回可供 spawn 使用的 { file, args }。 */
export function revealInvocation(target, platform = process.platform) {
  const p = String(target || '')
  if (platform === 'win32') return { file: 'explorer.exe', args: ['/select,', p] }
  if (platform === 'darwin') return { file: 'open', args: ['-R', p] }
  return { file: 'xdg-open', args: [p] }
}

/** 用 Node 原生 HTTP 客户端探测 127.0.0.1 端口，替代 POSIX curl。 */
export function probeLocalPort(port, timeoutMs = 2000) {
  return new Promise((resolve) => {
    const req = httpRequest({ host: '127.0.0.1', port: Number(port), path: '/', method: 'GET', timeout: timeoutMs }, (res) => {
      res.resume()
      resolve(res.statusCode >= 200 && res.statusCode < 500)
    })
    req.on('error', () => resolve(false))
    req.on('timeout', () => { req.destroy(); resolve(false) })
    req.end()
  })
}

/**
 * 启动本机静态预览服务（Node 原生实现，无 python3 / nohup / /dev/null 依赖）。
 * 直接 spawn node -e，不经过 shell，因此 Windows / macOS / Linux 行为一致。
 * 返回 child process；调用方负责在退出时 kill。
 */
export function startPreviewServer(workspace, port, logger) {
  const script = `
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(${JSON.stringify(workspace || join(homedir(), 'workspace'))});
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.svg':'image/svg+xml','.txt':'text/plain; charset=utf-8'};
http.createServer((req,res)=>{
 let p;try{p=decodeURIComponent((req.url||'/').split('?')[0])}catch{p='/'}
 if(p==='/')p='/index.html';
 const full=path.resolve(root,'.'+p);
 if(full!==root&&!full.startsWith(root+path.sep)){res.writeHead(403);res.end('forbidden');return;}
 fs.readFile(full,(e,b)=>{
  if(e){res.writeHead(404);res.end('not found');return;}
  res.writeHead(200,{'content-type':MIME[path.extname(full).toLowerCase()]||'application/octet-stream'});
  res.end(b);
 });
}).listen(${Number(port)},'127.0.0.1',()=>console.log('grokbot preview ready :${Number(port)}'));
`
  const child = spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
  child.stdout.on('data', (d) => logger?.info?.(`[preview] ${String(d).trim()}`))
  child.stderr.on('data', (d) => logger?.warn?.(`[preview] ${String(d).trim()}`))
  child.on('error', (e) => logger?.warn?.(`预览服务启动失败: ${e.message}`))
  return child
}

/**
 * 创建 git askpass 凭据辅助脚本。Windows 用 .cmd + Node 脚本，POSIX 保持原 /bin/sh 脚本。
 * 返回 { path, env, cleanup }；env 直接合并进 git 子进程环境。
 */
export async function createGitAskpass(token, username, platform = process.platform) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-git-askpass-'))
  const env = { GIT_ASKPASS_REQUIRE: 'force', DSH_GIT_TOKEN: token, DSH_GIT_USERNAME: username }
  if (platform === 'win32') {
    const js = join(dir, 'askpass.js')
    const cmd = join(dir, 'askpass.cmd')
    await writeFile(js, [
      "const p=(process.argv[2]||'').toLowerCase();",
      "if(p.includes('username'))process.stdout.write(process.env.DSH_GIT_USERNAME||'');",
      "else if(p.includes('password'))process.stdout.write(process.env.DSH_GIT_TOKEN||'');",
      'else process.exit(1);',
    ].join('\n'))
    // 用 %* 转发全部提示参数；git 以 "Username for ..." 形式作为第一个参数传入
    await writeFile(cmd, `@echo off\r\n"${process.execPath}" "${js}" %*\r\n`)
    return { path: cmd, env: { ...env, GIT_ASKPASS: cmd }, cleanup: () => rm(dir, { recursive: true, force: true }) }
  }
  const path = join(dir, 'askpass.sh')
  await writeFile(path, `#!/bin/sh\ncase "$1" in\n  *Username*) printf '%s\\n' "$DSH_GIT_USERNAME" ;;\n  *Password*) printf '%s\\n' "$DSH_GIT_TOKEN" ;;\n  *) exit 1 ;;\nesac\n`, { mode: 0o700 })
  await chmod(path, 0o700)
  return { path, env: { ...env, GIT_ASKPASS: path }, cleanup: () => rm(dir, { recursive: true, force: true }) }
}
