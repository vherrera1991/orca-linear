import { parseAnchor } from '../src/anchor.mjs'
import { parseMarkdown } from '../panel/markdown.mjs'
import { ICONS, color, priorityGlyph, setLightTheme, statusGlyph } from '../panel/glyphs.mjs'
import { PRIORITIES, dueState, stateProgress } from '../src/model.mjs'

const app = document.getElementById('app')
const api = window.orca
let anchor = null
let detail = null
let sequence = 0
const relations = { blocks: 'Blocks', blockedBy: 'Blocked by', relatedTo: 'Related', duplicateOf: 'Duplicate of', duplicatedBy: 'Duplicated by', similarTo: 'Similar' }

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null) continue
    if (key === 'text') node.textContent = value
    else if (key === 'svg') node.innerHTML = value
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value)
    else if (key === 'class') node.className = value
    else if (key === 'disabled') node.disabled = value
    else node.setAttribute(key, value)
  }
  for (const child of children.flat(Infinity)) if (child != null) node.append(child instanceof Node ? child : document.createTextNode(String(child)))
  return node
}
const glyph = (svg) => h('span', { svg, 'aria-hidden': 'true' })
function openExternal(url) {
  if (typeof url === 'string' && /^(https?:\/\/|mailto:)/i.test(url)) Promise.resolve(api?.shell?.openExternal?.(url)).catch(() => {})
}
const initials = (name) => String(name || '?').split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join('') || '?'
const avatar = (person) => h('span', { class: 'avatar', text: initials(person?.name), 'aria-hidden': 'true' })
const status = (state) => glyph(statusGlyph(state?.type, state?.color, stateProgress(state)))
const ago = (date) => {
  const time = Date.parse(date ?? '')
  if (!Number.isFinite(time)) return ''
  const seconds = Math.max(0, Math.floor((Date.now() - time) / 1000))
  if (seconds < 60) return 'just now'
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`
  if (seconds < 2592000) return `${Math.floor(seconds / 86400)}d ago`
  return new Date(time).toLocaleDateString()
}
function inline(nodes) {
  return nodes.map((n) => {
    if (n.t === 'text') return n.text
    if (n.t === 'code') return h('code', { text: n.text })
    if (n.t === 'link') return h('a', { href: '#', title: n.href, onclick: (e) => { e.preventDefault(); openExternal(n.href) } }, n.text)
    return h(({ b: 'strong', i: 'em', s: 's' })[n.t] ?? 'span', {}, inline(n.children ?? []))
  })
}
function markdown(text) {
  return h('div', { class: 'md' }, parseMarkdown(text).map((b) => {
    if (b.type === 'h') return h(`h${Math.min(6, b.level)}`, {}, inline(b.inline))
    if (b.type === 'ul' || b.type === 'ol') return h(b.type, {}, b.items.map((item) => h('li', { class: item.checked === null ? null : 'task', style: item.depth ? `margin-left:${item.depth * 14}px` : null }, item.checked === null ? inline(item.inline) : [h('span', { text: item.checked ? '☑' : '☐' }), h('span', {}, inline(item.inline))])))
    if (b.type === 'quote') return h('blockquote', {}, inline(b.inline))
    if (b.type === 'code') return h('pre', {}, h('code', { text: b.text }))
    if (b.type === 'hr') return h('hr')
    return h('p', {}, inline(b.inline))
  }))
}
const button = (label, icon, onclick, disabled = false) => h('button', { class: 'btn', onclick, disabled }, glyph(icon), label)
function shell(content) {
  const issue = detail?.issue
  app.replaceChildren(h('header', { class: 'top' }, h('div', { class: 'crumb', text: ['Linear Issues', issue?.workspace?.name ?? anchor?.workspace, anchor?.key].filter(Boolean).join('  /  ') }), h('span', { class: 'spacer' }), button('Refresh', ICONS.refresh, reload, !anchor), button('Open in Linear', ICONS.external, () => openExternal(issue?.url), !issue?.url)), h('main', {}, content))
}
function errorView(message, retry) {
  shell(h('div', {}, h('h2', { text: 'Could not open the issue' }), h('p', { class: 'error', text: message }), retry ? button('Retry', ICONS.refresh, retry) : null))
}
function render() {
  const issue = detail.issue
  const meta = []
  const field = (label, ...value) => meta.push(h('div', {}, h('div', { class: 'meta-label', text: label }), h('div', { class: 'value' }, value)))
  field('Status', status(issue.state), issue.state?.name ?? '—')
  field('Priority', glyph(priorityGlyph(issue.priority)), PRIORITIES[issue.priority]?.name ?? 'No priority')
  field('Assignee', avatar(issue.assignee), issue.assignee?.name ?? 'Unassigned')
  if (issue.labels?.length) field('Labels', issue.labels.map((label) => h('span', { class: 'label' }, h('span', { class: 'dot', style: `background:${color(label.color, '#8a8f98')}` }), label.name)))
  if (issue.project) field('Project', glyph(ICONS.project), issue.project.name)
  if (issue.estimate != null) field('Estimate', glyph(ICONS.estimate), `${issue.estimate} point${issue.estimate === 1 ? '' : 's'}`)
  if (issue.dueDate) field('Due date', h('span', { class: dueState(issue.dueDate) ?? '', text: issue.dueDate + (dueState(issue.dueDate) === 'overdue' ? ' · overdue' : '') }))
  const section = (title, content) => h('section', {}, h('h2', { text: title }), content)
  const row = (target, kind) => h('div', { class: 'item row' }, target.state ? status(target.state) : glyph(ICONS.link), h('span', { class: 'key', text: target.key }), h('span', { text: target.title }), kind ? h('span', { class: 'muted', text: kind }) : null)
  const content = [h('div', { class: 'eyebrow', text: [issue.key, issue.team?.name, issue.workspace?.name].filter(Boolean).join(' · ') }), h('h1', { text: issue.title }), h('div', { class: 'meta' }, meta), section('Description', issue.description?.trim() ? markdown(issue.description) : h('p', { class: 'muted', text: 'No description.' }))]
  if (detail.children?.length) content.push(section('Sub-issues', detail.children.map((child) => row(child))))
  if (detail.relations?.length) content.push(section('Relations', detail.relations.map((relation) => row(relation.issue, relations[relation.kind] ?? relation.kind))))
  if (detail.attachments?.length) content.push(section('Links', detail.attachments.map((attachment) => {
    let host = ''
    try { host = new URL(attachment.url).host } catch {}
    return h('button', { class: 'link', onclick: () => openExternal(attachment.url), disabled: !/^https?:\/\//i.test(attachment.url ?? '') }, h('div', { class: 'row' }, glyph(ICONS.link), h('strong', { text: attachment.title ?? attachment.url })), h('div', { class: 'muted', text: [attachment.source, attachment.subtitle].filter(Boolean).join(' · ') || host }))
  })))
  const comments = detail.comments ?? []
  if (comments.length) {
    const one = (comment, reply = false) => h('div', { class: `comment${reply ? ' reply' : ''}` }, h('div', { class: 'comment-head' }, avatar(comment.user), h('strong', { text: comment.user?.name ?? 'Someone' }), h('time', { title: comment.createdAt, text: ago(comment.createdAt) })), markdown((comment.body ?? '') + (comment.truncated ? '\n\n…' : '')))
    const top = comments.filter((comment) => !comment.parentId || !comments.some((other) => other.id === comment.parentId))
    content.push(section('Activity', top.map((comment) => [one(comment), comments.filter((reply) => reply.parentId === comment.id).map((reply) => one(reply, true))])))
  }
  shell(content)
}
async function reload() {
  if (!anchor) return
  const current = ++sequence
  detail = null
  shell(Array.from({ length: 6 }, (_, index) => h('div', { class: 'skeleton', style: `width:${90 - index * 8}%` })))
  try {
    const result = await api.plugin.request('issue.get', { workspace: anchor.workspace, key: anchor.key }, { timeoutMs: 30000 })
    if (current !== sequence) return
    if (result?.error) throw new Error(result.error.message)
    detail = result
    render()
  } catch (error) {
    if (current === sequence) errorView(error.message, reload)
  }
}
async function readAnchor() {
  ++sequence
  anchor = null
  detail = null
  try {
    if (!api?.document?.get) throw new Error('Orca document access is unavailable.')
    const document = await api.document.get()
    if (document?.content?.kind !== 'text') throw new Error('The issue anchor must be a text document.')
    anchor = parseAnchor(document.content.text)
    await reload()
  } catch (error) {
    errorView(`Invalid issue anchor: ${error.message}`, readAnchor)
  }
}
function applyTheme() { setLightTheme(document.documentElement.classList.contains('light')); if (detail) render() }
applyTheme()
api?.on?.('theme', applyTheme)
api?.plugin?.on?.('issues.changed', () => reload())
api?.document?.onDidChange?.(readAnchor)
shell(h('div', { class: 'skeleton' }))
readAnchor()
