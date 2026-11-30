import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Diagram } from '../types'

const MAX_IMAGES = 50

const MAX_DIAGRAMS = 50

const IMAGE_EXTENSION = String.raw`\.(?:png|jpe?g|gif|webp|svg|tiff?|avif|jxl|qoi)`
const ENDS_WITH_IMAGE_EXTENSION = new RegExp(`${IMAGE_EXTENSION}$`, 'i')

const HAS_URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i

// A code fence, an inline code span, or a Markdown link. The bare scan must
// not look inside these segments.
const MARKDOWN_SEGMENT = /(```[\s\S]*?```|~~~[\s\S]*?~~~)|(`[^`\n]+`)|(!?\[[^\]\n]*\]\()(<[^>\n]+>|[^)\s]+)\)/g

const BARE_MENTION = new RegExp(
  String.raw`(^|[\s"'(\[<:])((?:file://)?[^\s\x60"'()<>\[\]]+?${IMAGE_EXTENSION})(?=$|[\s"'.,;:!?)\]>])`,
  'gim',
)

const MERMAID_FENCE = /(```|~~~)mermaid[^\n]*\n([\s\S]*?)\n[ \t]*\1/g

const images = atom({ plugin: 'rex-preview', key: 'images' } as const, [], { shape: 'images-1' })

const diagrams = atom({ plugin: 'rex-preview', key: 'diagrams' } as const, [], { shape: 'diagrams-1' })

// Each redraw checks the same paths again. This map keeps the result until the
// module reloads.
const isFileByPath = new Map<string, boolean>()

export type MessagePart = { kind: 'markdown'; text: string } | { kind: 'mermaid'; source: string }

type RexAction = 'image_preview' | 'mermaid_preview'

export function mermaidBlocks(text: string): string[] {
  return [...text.matchAll(MERMAID_FENCE)].map(match => (match[2] ?? '').trim()).filter(source => source !== '')
}

export function diagramKind(source: string): string {
  const lines = source.split('\n').map(line => line.trim())
  let isFrontmatter = lines[0] === '---'

  for (const line of lines.slice(isFrontmatter ? 1 : 0)) {
    if (isFrontmatter) {
      if (line === '---') isFrontmatter = false

      continue
    }

    if (line !== '' && !line.startsWith('%%')) return line.split(/\s/)[0] ?? 'diagram'
  }

  return 'diagram'
}

export function messageParts(text: string): MessagePart[] {
  const parts: MessagePart[] = []
  let partEnd = 0

  const addMarkdown = (markdown: string) => {
    if (markdown.trim() !== '') parts.push({ kind: 'markdown', text: markdown.trim() })
  }

  for (const match of text.matchAll(MERMAID_FENCE)) {
    const source = (match[2] ?? '').trim()

    if (source === '') continue

    addMarkdown(text.slice(partEnd, match.index))
    parts.push({ kind: 'mermaid', source })
    partEnd = match.index + match[0].length
  }

  addMarkdown(text.slice(partEnd))

  return parts
}

function normalizedMention(rawMention: string): string | undefined {
  const mention = rawMention.trim().replace(/^file:\/\//, '')

  return ENDS_WITH_IMAGE_EXTENSION.test(mention) && !HAS_URL_SCHEME.test(mention) ? mention : undefined
}

export function linkMentions(text: string, hrefOf: (mention: string) => string | undefined): string {
  const hrefOfRawMention = (rawMention: string) => {
    const mention = normalizedMention(rawMention)

    return mention === undefined ? undefined : hrefOf(mention)
  }

  const linkBareMentions = (plainText: string) =>
    plainText.replace(BARE_MENTION, (bareMatch, prefix: string, rawMention: string) => {
      const href = hrefOfRawMention(rawMention)

      return href === undefined ? bareMatch : `${prefix}[${rawMention}](${href})`
    })

  let linkedText = ''
  let segmentEnd = 0

  for (const match of text.matchAll(MARKDOWN_SEGMENT)) {
    const [segment, , codeSpan, linkStart, linkTarget] = match

    linkedText += linkBareMentions(text.slice(segmentEnd, match.index))
    segmentEnd = match.index + segment.length

    if (codeSpan !== undefined) {
      const href = hrefOfRawMention(codeSpan.slice(1, -1))

      linkedText += href === undefined ? codeSpan : `[${codeSpan}](${href})`
    } else if (linkStart !== undefined && linkTarget !== undefined) {
      const href = hrefOfRawMention(linkTarget.replace(/^<(.*)>$/, '$1'))

      // A Markdown image `![...](...)` is not a link. Thus the code removes the
      // `!`, and a click can open the result.
      linkedText += href === undefined ? segment : `${linkStart.replace(/^!/, '')}${href})`
    } else {
      linkedText += segment
    }
  }

  return linkedText + linkBareMentions(text.slice(segmentEnd))
}

export function imageMentions(text: string): string[] {
  const mentions = new Set<string>()

  linkMentions(text, mention => {
    mentions.add(mention)

    return undefined
  })

  return [...mentions]
}

export function absolutePath(mention: string, home: string | undefined, cwd: string): string | undefined {
  if (mention === '~' || mention.startsWith('~/')) return home === undefined ? undefined : `${home}${mention.slice(1)}`

  if (mention.startsWith('/')) return mention

  return `${cwd.replace(/\/$/, '')}/${mention.replace(/^\.\//, '')}`
}

export function fileUrl(path: string): string {
  return `file://${path.split('/').map(encodeURIComponent).join('/')}`
}

function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

function succeeded(result: { deny?: unknown; isError?: boolean }): boolean {
  return result.deny === undefined && result.isError !== true
}

async function isFile($: EngineInterface, path: string): Promise<boolean> {
  const cachedIsFile = isFileByPath.get(path)

  if (cachedIsFile !== undefined) return cachedIsFile

  const stat = await $.fs.stat(path).catch(() => undefined)
  const isFileNow = stat?.kind === 'file'

  isFileByPath.set(path, isFileNow)

  return isFileNow
}

async function imagePathByMention($: EngineInterface, text: string): Promise<Map<string, string>> {
  const mentions = imageMentions(text)
  const pathByMention = new Map<string, string>()

  if (mentions.length === 0) return pathByMention

  const home = await $.env.get('HOME')
  const cwd = await $.session.cwd()

  await Promise.all(
    mentions.map(async mention => {
      const path = absolutePath(mention, home, cwd)

      if (path !== undefined && (await isFile($, path))) pathByMention.set(mention, path)
    }),
  )

  return pathByMention
}

async function rememberImages($: EngineInterface, paths: readonly string[]): Promise<void> {
  if (paths.length === 0) return

  await update($, images, current => {
    const list = [...current]

    for (const path of paths) {
      if (!list.some(image => image.path === path)) list.push({ number: (list.at(-1)?.number ?? 0) + 1, path })
    }

    return list.slice(-MAX_IMAGES)
  })
}

async function rememberDiagrams($: EngineInterface, sources: readonly string[]): Promise<number[]> {
  if (sources.length === 0) return []

  let diagramNumbers: number[] = []

  // `update` can run this function again when the list changes. Thus it must
  // compute everything from `current`.
  await update($, diagrams, current => {
    const list = [...current]

    diagramNumbers = sources.map(source => {
      const known = list.find(diagram => diagram.source === source)

      if (known !== undefined) return known.number

      const number = (list.at(-1)?.number ?? 0) + 1

      list.push({ number, kind: diagramKind(source), source })

      return number
    })

    return list.slice(-MAX_DIAGRAMS)
  })

  return diagramNumbers
}

async function openInRex(
  $: EngineInterface,
  action: RexAction,
  fileOf: () => Promise<string>,
  description: string,
): Promise<string | undefined> {
  const session = await $.env.get('REX_SESSION')
  const block = await $.env.get('REX_BLOCK')

  if (session === undefined || block === undefined) return 'Claude Code is not running inside Rex.'

  const file = await fileOf()
  const result = await $.process.run(['rex', 'do', '-s', session, '-b', block, action, `file=${file}`])

  if (result.exitCode !== 0) return `rex could not open ${description}: ${result.stderr.trim()}`

  return undefined
}

function openImage($: EngineInterface, path: string): Promise<string | undefined> {
  return openInRex($, 'image_preview', async () => path, `image ${basename(path)}`)
}

function openDiagram($: EngineInterface, diagram: Diagram): Promise<string | undefined> {
  const writeDiagram = async () => {
    // All sessions share `CLAUDE_PLUGIN_DATA`, and each session numbers its
    // diagrams from 1. The session ID keeps the file names apart.
    const { CLAUDE_PLUGIN_DATA, CLAUDE_CODE_SESSION_ID } = await $.process.hookEnv()
    const file = `${CLAUDE_PLUGIN_DATA}/diagram-${CLAUDE_CODE_SESSION_ID}-${diagram.number}.mmd`

    await $.fs.write(file, `${diagram.source}\n`)

    return file
  }

  return openInRex($, 'mermaid_preview', writeDiagram, `diagram #${diagram.number}`)
}

// The block can show before `turn.step` adds its diagram to the list. Thus the
// press adds the diagram when the list does not have it.
async function openDiagramSource($: EngineInterface, source: string): Promise<void> {
  const [number] = await rememberDiagrams($, [source])
  const diagram = (await read($, diagrams)).find(known => known.number === number)

  if (diagram === undefined) return

  const error = await openDiagram($, diagram)

  if (error !== undefined) $.ui.toast(error)
}

async function openLink($: EngineInterface, href: string): Promise<void> {
  const path = href.startsWith('file://') ? decodeURIComponent(new URL(href).pathname) : undefined

  if (path !== undefined && ENDS_WITH_IMAGE_EXTENSION.test(path)) {
    const error = await openImage($, path)

    if (error !== undefined) $.ui.toast(error)

    return
  }

  // The plugin gets the clicks on all the links of the message. Thus it opens
  // a link that is not an image with `open`, as the terminal does.
  await $.process.run(['open', href])
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'image',
      description: 'Open an image of this session in a Rex floating pane ([n] or list)',
    })
    await $.command.register({
      name: 'mermaid',
      description: 'Open a Mermaid diagram of this session in a Rex floating pane ([n] or list)',
    })

    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    const step = yield* next(e)

    if (e.agentId === undefined) {
      const pathByMention = await imagePathByMention($, step.answer)

      await rememberImages($, [...new Set(pathByMention.values())])
      await rememberDiagrams($, mermaidBlocks(step.answer))
    }

    return step
  })

  on('tool.call', { tool: 'Write' }, async ($, e, next) => {
    const result = await next(e)

    if (succeeded(result)) {
      await rememberDiagrams($, e.file_path.endsWith('.mmd') ? [e.content.trim()] : mermaidBlocks(e.content))
    }

    return result
  })

  on('tool.call', { tool: 'Edit' }, async ($, e, next) => {
    const result = await next(e)

    if (succeeded(result)) await rememberDiagrams($, mermaidBlocks(e.new_string))

    return result
  })

  on('ui.render', { component: 'CodeBlock' }, async ($, e, next) => {
    const source = e.props.source.trim()

    if (e.props.language !== 'mermaid' || !e.props.isClosed || source === '') return next(e)

    const { Button, Text } = $.ui.resolve(e)

    // A Button can hold only text. Thus the block shows its source as plain
    // text, and a click on any part of it opens the diagram.
    return (
      <Button key="diagram-block" plain onPress={() => openDiagramSource($, source)}>
        <Text>{source}</Text>
      </Button>
    )
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    if (e.surface !== 'terminal') return next(e)

    const pathByMention = await imagePathByMention($, e.props.text)

    if (pathByMention.size === 0) return next(e)

    const linkedText = linkMentions(e.props.text, mention => {
      const path = pathByMention.get(mention)

      return path === undefined ? undefined : fileUrl(path)
    })

    const { Box, Button, Markdown, Text } = $.ui.resolve(e)

    // The engine raises `CodeBlock` only for a message that the hooks pass on.
    // This tree replaces the message. Thus it draws the Mermaid blocks itself.
    const parts = messageParts(linkedText).map((part, index) =>
      part.kind === 'markdown' ? (
        <Markdown key={`image-links-${index}`} text={part.text} onLinkPress={link => openLink($, link.href)} />
      ) : (
        <Button key={`diagram-block-${index}`} plain onPress={() => openDiagramSource($, part.source)}>
          <Text>{part.source}</Text>
        </Button>
      ),
    )

    // When the plugin draws the message, the engine does not draw the bullet.
    // Thus the plugin draws it.
    return (
      <Box flexDirection="row">
        <Box width={2} flexShrink={0}>
          <Text>{e.props.isFirstOfReply ? '⏺' : ' '}</Text>
        </Box>
        <Box flexDirection="column" gap={1} flexGrow={1} flexShrink={1}>
          {parts}
        </Box>
      </Box>
    )
  })

  on('command.run', { command: 'image' }, async ($, e) => {
    const list = await read($, images)
    const arg = e.args.trim()

    if (list.length === 0) return { text: 'No images in this session yet.', isTextDisplayOnly: true }

    if (arg === 'list') {
      return { text: list.map(image => `#${image.number} ${image.path}`).join('\n'), isTextDisplayOnly: true }
    }

    const wantedNumber = arg.replace(/^#/, '')
    const image = arg === '' ? list.at(-1) : list.find(known => String(known.number) === wantedNumber)

    if (image === undefined) return { text: `No image #${arg}. Run /image list to see them.`, isTextDisplayOnly: true }

    const error = await openImage($, image.path)

    return { text: error ?? `Opened image #${image.number} (${basename(image.path)}) in Rex.`, isTextDisplayOnly: true }
  })

  on('command.run', { command: 'mermaid' }, async ($, e) => {
    const list = await read($, diagrams)
    const arg = e.args.trim()

    if (list.length === 0) return { text: 'No Mermaid diagrams in this session yet.', isTextDisplayOnly: true }

    if (arg === 'list') {
      return { text: list.map(diagram => `#${diagram.number} ${diagram.kind}`).join('\n'), isTextDisplayOnly: true }
    }

    const wantedNumber = arg.replace(/^#/, '')
    const diagram = arg === '' ? list.at(-1) : list.find(known => String(known.number) === wantedNumber)

    if (diagram === undefined) {
      return { text: `No diagram #${arg}. Run /mermaid list to see them.`, isTextDisplayOnly: true }
    }

    const error = await openDiagram($, diagram)

    return { text: error ?? `Opened diagram #${diagram.number} (${diagram.kind}) in Rex.`, isTextDisplayOnly: true }
  })
}
