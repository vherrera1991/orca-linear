import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { LINEAR_ISSUE_FOLDER, anchorRelativePath, anchorText } from './anchor.mjs'
import { bad } from './errors.mjs'

export function createIssueOpener({ host, mkdir = fs.mkdir, writeFile = fs.writeFile, lstat = fs.lstat, readFile = fs.readFile, join = path.join }) {
  return async function open({ workspace, key, workspaceId }) {
    const local = ((await host.call('workspace.list'))?.workspaces ?? []).filter((w) => w.hostId === 'local' || w.hostId == null)
    let target
    if (workspaceId !== undefined) {
      target = local.find((w) => w.id === workspaceId)
      if (!target) throw bad('That workspace is not a local Orca workspace anymore.')
    } else {
      const context = await host.call('workspace.readContext').catch(() => null)
      const branch = (value) => value?.replace(/^refs\/heads\//, '')
      target = context?.workspaceId ? local.find((w) => w.id === context.workspaceId) : context ? local.find((w) => branch(w.branch) === branch(context.branch) && w.name === context.displayName) : null
      if (!target) {
        if (!local.length) throw bad('Open a local Orca workspace first, then try again.')
        if (local.length > 1) return { status: 'choose-workspace', workspaces: local.map(({ id, name, branch }) => ({ id, name, branch })) }
        target = local[0]
      }
    }
    const folder = join(target.path, LINEAR_ISSUE_FOLDER)
    const wsDir = join(folder, workspace)
    const ignorePath = join(folder, '.gitignore')
    const relative = anchorRelativePath(workspace, key)
    const anchorPath = join(target.path, relative)
    for (const [file, directory] of [[folder, true], [wsDir, true], [ignorePath, false], [anchorPath, false]]) {
      let stat
      try {
        stat = await lstat(file)
      } catch (error) {
        if (error?.code === 'ENOENT') continue
        throw error
      }
      if (stat.isSymbolicLink() || !(directory ? stat.isDirectory() : stat.isFile())) throw bad('Refusing to write through an unsafe path in .linear-issues.')
    }
    await mkdir(wsDir, { recursive: true })
    try {
      await writeFile(ignorePath, '*\n', { flag: 'wx' })
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error
      let content
      try {
        content = await readFile(ignorePath, 'utf8')
      } catch (readError) {
        if (readError?.code !== 'ENOENT') throw readError
        throw bad('The .linear-issues/.gitignore disappeared; try again.')
      }
      if (!String(content).split(/\r?\n/).includes('*')) throw bad('The .linear-issues/.gitignore must ignore generated files with * on its own line.')
    }
    await writeFile(anchorPath, anchorText(workspace, key), { flag: 'w' })
    await host.call('workspace.open', { workspaceId: target.id })
    await host.call('editor.open', { workspaceId: target.id, path: relative })
    return { status: 'opened', path: relative, workspaceId: target.id, workspaceName: target.name }
  }
}
