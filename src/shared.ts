// Types used by both the main process and the screens.
export interface TabInfo {
  id: string
  title: string
  url: string
  loading: boolean
  active: boolean
  canGoBack: boolean
  canGoForward: boolean
  error: string | null
}

export interface DhqaBridge {
  tabs: {
    list(): Promise<TabInfo[]>
    onChange(show: (tabs: TabInfo[]) => void): () => void
    onFocusAddress(focus: () => void): () => void
    open(): void
    close(id: string): void
    select(id: string): void
    navigate(id: string, input: string): void
    back(id: string): void
    forward(id: string): void
    reload(id: string): void
  }
}
