import test from 'node:test'
import assert from 'node:assert/strict'
import {access} from 'node:fs/promises'
import {shellInvocation, homeDir, expandHome, probeLocalPort, createGitAskpass, revealInvocation, openBrowserInvocation, IS_WIN} from '../src/platform.mjs'

test('live Windows shell invocation uses ComSpec', () => {
  if (!IS_WIN) return
  const sh = shellInvocation()
  assert.match(sh.file, /cmd\.exe$/i)
  assert.deepEqual(sh.prefix, ['/d', '/s', '/c'])
})

test('homeDir / expandHome resolve Windows paths', () => {
  assert.ok(homeDir(), 'homeDir returns a value')
  const expanded = expandHome('~/.ssh/id_rsa')
  assert.ok(!expanded.startsWith('~'), `tilde expanded: ${expanded}`)
  assert.ok(expanded.includes('id_rsa'))
})

test('reveal and browser invocations are Windows-native', () => {
  if (!IS_WIN) return
  assert.equal(revealInvocation('C:\\Users\\love4\\x.txt').file, 'explorer.exe')
  const b = openBrowserInvocation('http://example.com')
  assert.match(b.file, /cmd\.exe$/i)
  assert.deepEqual(b.args.slice(-1), ['http://example.com'])
})

test('probeLocalPort detects live DSH web server', async () => {
  const up = await probeLocalPort(31300, 2000)
  assert.equal(up, true, 'port 31300 (DSH web) should be listening')
  const down = await probeLocalPort(59999, 500)
  assert.equal(down, false, 'unused port should be unreachable')
})

test('createGitAskpass generates Windows askpass and cleans up', async () => {
  if (!IS_WIN) return
  const a = await createGitAskpass('tok123', 'alice')
  assert.match(a.env.GIT_ASKPASS, /askpass\.cmd$/i)
  assert.equal(a.env.GIT_ASKPASS_REQUIRE, 'force')
  assert.equal(a.env.DSH_GIT_TOKEN, 'tok123')
  const p = a.path
  await a.cleanup()
  await assert.rejects(access(p), 'askpass dir removed after cleanup')
})
