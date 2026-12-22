import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { posix } from 'node:path'
import { test } from 'node:test'
import { createPanelHandlers } from '../src/panel-protocol.mjs'

const local = { id: 'local-1', name: 'First', path: '/work/first', branch: 'main', hostId: 'local', kind: 'worktree' }
const other = { id: 'local-2', name: 'Second', path: '/work/second', branch: 'feature', hostId: null, kind: 'worktree' }
const remote = { id: 'remote-1', name: 'Remote', path: '/remote', branch: 'remote', hostId: 'ssh-1', kind: 'worktree' }
const text = '{\n  "v": 1,\n  "workspace": "ws-acme",\n  "key": "ENG-142"\n}\n'
const relative = '.linear-issues/ws-acme/ENG-142.linear-issue'

function fakeOpener(createIssueOpener, workspaces, context = null, writeError = null, options = {}) {
  const calls = []
  const host = { call: async (method, params) => {
    calls.push([method, params])
    if (method === 'workspace.list') return { workspaces }
    if (method === 'workspace.readContext') return context
    if (method === 'workspace.open') return { opened: true }
    if (method === 'editor.open') return { ok: true }
    throw new Error(`Unexpected host call: ${method}`)
  } }
  const mkdir = async (...args) => { calls.push(['mkdir', ...args]) }
  const writeFile = async (...args) => {
    calls.push(['writeFile', ...args])
    if (args[0].endsWith('/.gitignore') && writeError) throw writeError
  }
  const lstat = options.lstat ?? (async () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }) })
  const readFile = options.readFile ?? (async () => '*\n')
  return { open: createIssueOpener({ host, mkdir, writeFile, lstat, readFile, join: posix.join }), calls }
}

const writes = (calls) => calls.filter(([method]) => method === 'mkdir' || method === 'writeFile' || method === 'editor.open')
const invalid = (error) => error.kind === 'invalid'

test('anchor contract uses a versioned, path-safe representation', async () => {
  const { anchorText, parseAnchor, anchorRelativePath } = await import('../src/anchor.mjs')
  assert.equal(anchorText('ws-acme', 'ENG-142'), text)
  assert.equal(anchorRelativePath('ws-acme', 'ENG-142'), relative)
  assert.deepEqual(parseAnchor(anchorText('ws-acme', 'ENG-142')), { workspace: 'ws-acme', key: 'ENG-142' })
  for (const value of ['{', '{"v":2,"workspace":"ws-acme","key":"ENG-142"}', '{"v":1,"workspace":"../escape","key":"ENG-142"}', '{"v":1,"workspace":"ws-acme","key":"ENG-142/../../x"}']) {
    assert.throws(() => parseAnchor(value))
  }
})

test('opening the focused local workspace writes the anchor and opens its editor', async () => {
  const { createIssueOpener } = await import('../src/open-issue.mjs')
  const { open, calls } = fakeOpener(createIssueOpener, [local, other, remote], { workspaceId: 'local-2' })
  assert.deepEqual(await open({ workspace: 'ws-acme', key: 'ENG-142' }), { status: 'opened', path: relative, workspaceId: 'local-2', workspaceName: 'Second' })
  assert.deepEqual(writes(calls), [
    ['mkdir', '/work/second/.linear-issues/ws-acme', { recursive: true }],
    ['writeFile', '/work/second/.linear-issues/.gitignore', '*\n', { flag: 'wx' }],
    ['writeFile', '/work/second/.linear-issues/ws-acme/ENG-142.linear-issue', text, { flag: 'w' }],
    ['editor.open', { workspaceId: 'local-2', path: relative }]
  ])
  assert.deepEqual(calls.slice(-2), [
    ['workspace.open', { workspaceId: 'local-2' }],
    ['editor.open', { workspaceId: 'local-2', path: relative }]
  ])
})

test('ambiguous local workspaces require a choice without writes', async () => {
  const { createIssueOpener } = await import('../src/open-issue.mjs')
  const { open, calls } = fakeOpener(createIssueOpener, [local, other, remote])
  assert.deepEqual(await open({ workspace: 'ws-acme', key: 'ENG-142' }), {
    status: 'choose-workspace', workspaces: [{ id: 'local-1', name: 'First', branch: 'main' }, { id: 'local-2', name: 'Second', branch: 'feature' }]
  })
  assert.deepEqual(writes(calls), [])
})

test('focus by branch and display name, single local fallback and explicit choice select local workspaces', async () => {
  const { createIssueOpener } = await import('../src/open-issue.mjs')
  for (const [workspaces, context, workspaceId, expected] of [
    [[local, { ...other, branch: 'refs/heads/feature' }, remote], { branch: 'feature', displayName: 'Second' }, undefined, 'local-2'],
    [[remote, other], null, undefined, 'local-2'],
    [[local, other, remote], { workspaceId: 'local-1' }, 'local-2', 'local-2']
  ]) {
    const { open } = fakeOpener(createIssueOpener, workspaces, context)
    const input = { workspace: 'ws-acme', key: 'ENG-142' }
    if (workspaceId !== undefined) input.workspaceId = workspaceId
    assert.equal((await open(input)).workspaceId, expected)
  }
})

test('remote or missing choices and no local workspaces are rejected without writes', async () => {
  const { createIssueOpener } = await import('../src/open-issue.mjs')
  for (const [workspaces, workspaceId] of [[[local, remote], 'remote-1'], [[local], 'missing'], [[remote], undefined]]) {
    const { open, calls } = fakeOpener(createIssueOpener, workspaces)
    const input = { workspace: 'ws-acme', key: 'ENG-142' }
    if (workspaceId !== undefined) input.workspaceId = workspaceId
    await assert.rejects(open(input), invalid)
    assert.deepEqual(writes(calls), [])
  }
})

test('existing gitignore is preserved, but other write failures propagate', async () => {
  const { createIssueOpener } = await import('../src/open-issue.mjs')
  const existing = fakeOpener(createIssueOpener, [local], null, Object.assign(new Error('exists'), { code: 'EEXIST' }))
  assert.equal((await existing.open({ workspace: 'ws-acme', key: 'ENG-142' })).status, 'opened')
  const denied = fakeOpener(createIssueOpener, [local], null, Object.assign(new Error('denied'), { code: 'EACCES' }))
  await assert.rejects(denied.open({ workspace: 'ws-acme', key: 'ENG-142' }), { code: 'EACCES' })
  assert.equal(denied.calls.some(([method]) => method === 'editor.open'), false)
})

test('unsafe existing anchor paths are rejected before writes or opening', async () => {
  const { createIssueOpener } = await import('../src/open-issue.mjs')
  const paths = [
    '/work/first/.linear-issues',
    '/work/first/.linear-issues/ws-acme',
    '/work/first/.linear-issues/.gitignore',
    '/work/first/.linear-issues/ws-acme/ENG-142.linear-issue'
  ]
  for (const [index, target] of paths.entries()) {
    for (const symlink of [true, false]) {
      const lstat = async (path) => {
        if (path !== target) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
        return {
          isSymbolicLink: () => symlink,
          isDirectory: () => !symlink && index >= 2,
          isFile: () => !symlink && index < 2
        }
      }
      const { open, calls } = fakeOpener(createIssueOpener, [local], null, null, { lstat })
      await assert.rejects(open({ workspace: 'ws-acme', key: 'ENG-142' }), invalid)
      assert.deepEqual(calls.filter(([method]) => ['mkdir', 'writeFile', 'workspace.open', 'editor.open'].includes(method)), [])
    }
  }
})

test('existing gitignore must ignore all anchor files before opening', async () => {
  const { createIssueOpener } = await import('../src/open-issue.mjs')
  const error = Object.assign(new Error('exists'), { code: 'EEXIST' })
  const { open, calls } = fakeOpener(createIssueOpener, [local], null, error, { readFile: async () => '*.tmp\n' })
  await assert.rejects(open({ workspace: 'ws-acme', key: 'ENG-142' }), invalid)
  assert.equal(calls.some(([method, path]) => method === 'writeFile' && path.endsWith('.linear-issue')), false)
  assert.equal(calls.some(([method]) => method === 'workspace.open' || method === 'editor.open'), false)
})

test('issue.open validates and forwards normalized input', async () => {
  const calls = []
  const result = { status: 'choose-workspace', workspaces: [] }
  const openIssue = async (input) => { calls.push(input); return result }
  const handlers = createPanelHandlers({ selector: {}, store: {}, keys: {}, avatars: {}, startWork: {}, host: {}, openIssue })
  assert.equal(await handlers['issue.open']({ workspace: 'ws-acme', key: 'eng-142' }), result)
  assert.equal(await handlers['issue.open']({ workspace: 'ws-acme', key: 'eng-142', workspaceId: 'local-2' }), result)
  assert.deepEqual(calls, [{ workspace: 'ws-acme', key: 'ENG-142' }, { workspace: 'ws-acme', key: 'ENG-142', workspaceId: 'local-2' }])
  for (const input of [
    { workspace: 'all', key: 'ENG-142' },
    { workspace: '../escape', key: 'ENG-142' },
    { workspace: 'ws-acme', key: 'ENG-142/../../x' },
    { workspace: 'ws-acme', key: 'ENG-142', workspaceId: '' },
    { workspace: 'ws-acme', key: 'ENG-142', workspaceId: 42 },
    { workspace: 'ws-acme', key: 'ENG-142', workspaceId: 'x'.repeat(513) }
  ]) assert.equal((await handlers['issue.open'](input)).error.kind, 'invalid')
  assert.equal(calls.length, 2)
})

test('manifest opens issue anchors in the custom editor by default', () => {
  const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8'))
  const editor = manifest.contributes.customEditors?.find((item) => item.id === 'linear-issue')
  assert.ok(editor)
  assert.deepEqual(editor.extensions, ['.linear-issue'])
  assert.equal(editor.entry, 'editor/index.html')
  assert.notEqual(editor.priority, 'option')
})
