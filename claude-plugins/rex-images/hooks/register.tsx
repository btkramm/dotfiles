import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

const MAX_IMAGES = 50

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

const images = atom({ plugin: 'rex-images', key: 'images' } as const, [], { shape: 'images-1' })

// Each redraw checks the same paths again. This map keeps the result until the
// module reloads.
const isFileByPath = new Map<string, boolean>()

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

async function openInRex($: EngineInterface, path: string): Promise<string | undefined> {
  const session = await $.env.get('REX_SESSION')
  const block = await $.env.get('REX_BLOCK')

  if (session === undefined || block === undefined) return 'Claude Code is not running inside Rex.'

  const result = await $.process.run(['rex', 'do', '-s', session, '-b', block, 'image_preview', `file=${path}`])

  if (result.exitCode !== 0) return `rex could not open image ${basename(path)}: ${result.stderr.trim()}`

  return undefined
}

async function openLink($: EngineInterface, href: string): Promise<void> {
  const path = href.startsWith('file://') ? decodeURIComponent(new URL(href).pathname) : undefined

  if (path !== undefined && ENDS_WITH_IMAGE_EXTENSION.test(path)) {
    const error = await openInRex($, path)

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

    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    const step = yield* next(e)

    if (e.agentId === undefined) {
      const pathByMention = await imagePathByMention($, step.answer)

      await rememberImages($, [...new Set(pathByMention.values())])
    }

    return step
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    if (e.surface !== 'terminal') return next(e)

    const pathByMention = await imagePathByMention($, e.props.text)

    if (pathByMention.size === 0) return next(e)

    const linkedText = linkMentions(e.props.text, mention => {
      const path = pathByMention.get(mention)

      return path === undefined ? undefined : fileUrl(path)
    })

    const { Box, Markdown, Text } = $.ui.resolve(e)

    // When the plugin draws the message, the engine does not draw the bullet.
    // Thus the plugin draws it.
    return (
      <Box flexDirection="row">
        <Box width={2} flexShrink={0}>
          <Text>{e.props.isFirstOfReply ? '⏺' : ' '}</Text>
        </Box>
        <Box flexGrow={1} flexShrink={1}>
          <Markdown key="image-links" text={linkedText} onLinkPress={link => openLink($, link.href)} />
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

    const error = await openInRex($, image.path)

    return { text: error ?? `Opened image #${image.number} (${basename(image.path)}) in Rex.`, isTextDisplayOnly: true }
  })
}
