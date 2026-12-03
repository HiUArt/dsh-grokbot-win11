// 真实 Windows 全屏截图冒烟测试：验证 powershell + System.Drawing 能产出 PNG
import {mkdtemp,stat,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {captureScreenshot} from '../src/screenshots.mjs'

const dir = await mkdtemp(join(tmpdir(), 'gk-shot-live-'))
try {
  const result = await captureScreenshot(dir, 'chief', {platform: 'win32', mode: 'screen'})
  console.log(JSON.stringify(result))
  // captureScreenshot 已在归档后清理临时文件，检查 artifacts 目录存在
  const fs = await import('node:fs/promises')
  const meta = JSON.parse(await fs.readFile(join(dir, 'artifacts', result.id, 'meta.json'), 'utf8'))
  console.log(JSON.stringify({kind: meta.kind, mime: meta.mime, conversationId: meta.conversationId}))
} finally {
  await rm(dir, {recursive: true, force: true})
}
