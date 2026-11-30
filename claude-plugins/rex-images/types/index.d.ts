export type Image = { number: number; path: string }

declare module 'claude-code' {
  interface PluginState {
    'rex-images': {
      images: Shaped<Image[]>
    }
  }
}
