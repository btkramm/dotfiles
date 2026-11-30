import { expect, mock, test } from 'claude-code/testing'

import {
  absolutePath,
  diagramKind,
  fileUrl,
  imageMentions,
  linkMentions,
  mermaidBlocks,
  messageParts,
} from '../hooks/register'

const MARKDOWN = [
  '# Design',
  '',
  '```mermaid',
  'flowchart LR',
  '  A --> B',
  '```',
  '',
  '~~~mermaid',
  '---',
  'title: Order',
  '---',
  '%% a comment',
  'sequenceDiagram',
  '  A->>B: hi',
  '~~~',
].join('\n')

test('mermaidBlocks finds backtick and tilde blocks, and diagramKind skips frontmatter and comments', () => {
  const sources = mermaidBlocks(MARKDOWN)

  expect(sources).toHaveLength(2)
  expect(sources.map(diagramKind)).toEqual(['flowchart', 'sequenceDiagram'])
  expect(mermaidBlocks('```python\nprint(1)\n```')).toHaveLength(0)
})

test('a click on a closed Mermaid block opens its diagram in Rex, and other blocks draw as before', async ($, on) => {
  const runs: (readonly string[])[] = []

  mock.env(on, { REX_SESSION: 'session:1', REX_BLOCK: 'block:1' })
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: '/data', CLAUDE_CODE_SESSION_ID: 'abc' } }))
  on('fs.write', () => ({ value: undefined }))
  on('process.run', (_, e) => {
    runs.push(e.argv)

    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })

  const block = (language: string, isClosed: boolean) =>
    $.ui.mount({
      plugin: 'rex-preview',
      component: 'CodeBlock',
      surface: 'terminal',
      props: { language, source: 'flowchart LR\n  A --> B\n', isClosed },
    })

  for (const other of [await block('python', true), await block('mermaid', false)]) {
    expect(await other.findAll({ type: 'Button' })).toHaveLength(0)

    await other.unmount()
  }

  const ui = await block('mermaid', true)

  await ui.press({ key: 'diagram-block' })

  expect(runs).toEqual([
    ['rex', 'do', '-s', 'session:1', '-b', 'block:1', 'mermaid_preview', 'file=/data/diagram-abc-1.mmd'],
  ])

  await ui.unmount()
})

test('/mermaid explains when there is nothing to open or no Rex around', async ($, on) => {
  mock.env(on, {})
  on('tool.call', () => ({ result: {} }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: '/data', CLAUDE_CODE_SESSION_ID: 'abc' } }))

  expect((await $.command.run({ command: 'mermaid', args: '' })).text).toBe('No Mermaid diagrams in this session yet.')

  await $.tool.call({ tool: 'Write', file_path: '/repo/flow.mmd', content: 'flowchart TD\n  A --> B\n' })

  expect((await $.command.run({ command: 'mermaid', args: 'list' })).text).toBe('#1 flowchart')
  expect((await $.command.run({ command: 'mermaid', args: '7' })).text).toBe('No diagram #7. Run /mermaid list to see them.')
  expect((await $.command.run({ command: 'mermaid', args: '' })).text).toBe('Claude Code is not running inside Rex.')
})

const ANSWER = [
  'I saved the screenshot to `/Users/me/shots/login page.png`.',
  'The chart is at ~/plots/rate.svg, and the logo at assets/logo.PNG.',
  '![diagram](</tmp/out dir/flow.webp>) and [link](./docs/a.jpg)',
  'Remote images stay out: https://example.com/x.png',
  'Code stays out: `print(1)` and docs/readme.md',
].join('\n')

test('imageMentions finds images in backticks, angle links and bare text, and skips URLs', () => {
  expect(imageMentions(ANSWER).sort()).toEqual(
    [
      '/Users/me/shots/login page.png',
      '~/plots/rate.svg',
      'assets/logo.PNG',
      '/tmp/out dir/flow.webp',
      './docs/a.jpg',
    ].sort(),
  )
})

test('absolutePath expands the home directory and resolves relative paths against the working directory', () => {
  expect(absolutePath('~/plots/rate.svg', '/Users/me', '/repo')).toBe('/Users/me/plots/rate.svg')
  expect(absolutePath('~/plots/rate.svg', undefined, '/repo')).toBeUndefined()
  expect(absolutePath('/tmp/a.png', '/Users/me', '/repo')).toBe('/tmp/a.png')
  expect(absolutePath('./docs/a.jpg', '/Users/me', '/repo/')).toBe('/repo/docs/a.jpg')
  expect(absolutePath('assets/logo.png', '/Users/me', '/repo')).toBe('/repo/assets/logo.png')
})

test('linkMentions turns the known images into file links and leaves the rest as written', () => {
  const known = new Set(['/Users/me/shots/login page.png', '/tmp/out dir/flow.webp', './docs/a.jpg'])
  const linked = linkMentions(ANSWER, mention => (known.has(mention) ? fileUrl(`/abs/${mention}`) : undefined))

  expect(linked).toContain('[`/Users/me/shots/login page.png`](file:///abs//Users/me/shots/login%20page.png)')
  expect(linked).toContain('[diagram](file:///abs//tmp/out%20dir/flow.webp)')
  expect(linked).toContain('[link](file:///abs/./docs/a.jpg)')
  expect(linked).toContain('at ~/plots/rate.svg, and')
  expect(linked).toContain('https://example.com/x.png')
  expect(linkMentions('```\n/tmp/a.png\n```', () => 'file:///x')).toBe('```\n/tmp/a.png\n```')
})

test('/image explains when there is nothing to open', async ($, on) => {
  mock.env(on, {})

  expect((await $.command.run({ command: 'image', args: '' })).text).toBe('No images in this session yet.')
})

test('messageParts separates the Mermaid blocks from the Markdown around them', () => {
  const text = 'Before\n\n```mermaid\nflowchart LR\n  A --> B\n```\n\nAfter\n\n```python\nprint(1)\n```'

  expect(messageParts(text)).toEqual([
    { kind: 'markdown', text: 'Before' },
    { kind: 'mermaid', source: 'flowchart LR\n  A --> B' },
    { kind: 'markdown', text: 'After\n\n```python\nprint(1)\n```' },
  ])
  expect(messageParts('No diagrams here.')).toEqual([{ kind: 'markdown', text: 'No diagrams here.' }])
})

test('a click on a Mermaid block or an image of the same message opens it in Rex', async ($, on) => {
  const runs: (readonly string[])[] = []

  mock.env(on, { HOME: '/Users/me', REX_SESSION: 'session:1', REX_BLOCK: 'block:1' })
  on('session.cwd', () => ({ value: '/repo' }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: 0, isLink: false } }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: '/data', CLAUDE_CODE_SESSION_ID: 'abc' } }))
  on('fs.write', () => ({ value: undefined }))
  on('process.run', (_, e) => {
    runs.push(e.argv)

    return { value: { exitCode: 0, stdout: '', stderr: '' } }
  })

  const ui = await $.ui.mount({
    plugin: 'rex-preview',
    component: 'AssistantMessage',
    surface: 'terminal',
    props: {
      text: 'The diagram:\n\n```mermaid\nflowchart LR\n  A --> B\n```\n\nThe image: /tmp/shot.png',
      isFirstOfReply: true,
    },
  })

  await ui.press({ key: 'diagram-block-1' })
  await ui.press({ key: 'image-links-2', link: { href: 'file:///tmp/shot.png' } })

  expect(runs).toEqual([
    ['rex', 'do', '-s', 'session:1', '-b', 'block:1', 'mermaid_preview', 'file=/data/diagram-abc-1.mmd'],
    ['rex', 'do', '-s', 'session:1', '-b', 'block:1', 'image_preview', 'file=/tmp/shot.png'],
  ])

  await ui.unmount()
})

test('a message without images draws as the engine draws it', async ($, on) => {
  mock.env(on, { HOME: '/Users/me' })
  on('session.cwd', () => ({ value: '/repo' }))

  const ui = await $.ui.mount({
    plugin: 'rex-preview',
    component: 'AssistantMessage',
    surface: 'terminal',
    props: { text: 'No images here.\n\n```mermaid\nflowchart LR\n  A --> B\n```', isFirstOfReply: true },
  })

  expect(await ui.findAll({ type: 'Button' })).toHaveLength(0)
  expect(await ui.findAll({ type: 'Markdown' })).toHaveLength(0)

  await ui.unmount()
})
