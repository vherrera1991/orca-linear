export const LINEAR_ISSUE_EXTENSION = '.linear-issue'
export const LINEAR_ISSUE_FOLDER = '.linear-issues'

export const anchorRelativePath = (workspace, key) => `${LINEAR_ISSUE_FOLDER}/${workspace}/${key}${LINEAR_ISSUE_EXTENSION}`
export const anchorText = (workspace, key) => JSON.stringify({ v: 1, workspace, key }, null, 2) + '\n'

export function parseAnchor(text) {
  const value = JSON.parse(text)
  if (value?.v !== 1 || typeof value.workspace !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/.test(value.workspace) || typeof value.key !== 'string' || !/^[A-Za-z][A-Za-z0-9]{0,9}-\d{1,7}$/.test(value.key)) throw new Error('Invalid Linear issue anchor.')
  return { workspace: value.workspace, key: value.key.toUpperCase() }
}
