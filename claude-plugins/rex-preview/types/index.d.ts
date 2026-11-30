export type Image = { number: number; path: string }

export type Diagram = { number: number; kind: string; source: string }

declare module 'claude-code' {
  interface PluginState {
    'rex-preview': {
      images: Shaped<Image[]>
      diagrams: Shaped<Diagram[]>
    }
  }
}
