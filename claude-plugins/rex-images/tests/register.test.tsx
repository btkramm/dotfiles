import { expect, mock, test } from 'claude-code/testing'

import { absolutePath, fileUrl, imageMentions, linkMentions } from '../hooks/register'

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
