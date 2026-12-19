// Types used by both the main process and the screens.
import type { RunResult, Step, SuiteResult, Target } from './contract/types'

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
export interface SiteInfo { label: string; approved: boolean; production: boolean }
export interface TabState extends TabInfo { site: SiteInfo | null; working: boolean }
export interface Site { host: string; label: string; url: string }
export interface Picked { target: Target | null; text: string; value: string | null; file?: boolean }
export interface TestFile { name: string; size: number }
export interface BackendState { status: 'starting' | 'ready' | 'failed'; message: string }
export type Activity =
  | { kind: 'idle' }
  | { kind: 'running' | 'waiting' | 'picking' | 'recording'; text: string }
  | { kind: 'ask'; text: string; id: string }
export interface RunRequest { workflowId: string; inputs: Record<string, string>; from?: string; to?: string }
export type Off = () => void

export interface DhqaBridge {
  platform: string
  tabs: {
    list(): Promise<TabState[]>
    onChange(show: (tabs: TabState[]) => void): Off
    onFocusAddress(focus: () => void): Off
    open(url?: string): void
    close(id: string): void
    select(id: string): void
    navigate(id: string, input: string): void
    back(id: string): void
    forward(id: string): void
    reload(id: string): void
  }
  setPanelWidth(px: number): void
  backend: {
    state(): Promise<BackendState>
    onState(show: (state: BackendState) => void): Off
    request<T>(method: string, path: string, body?: unknown): Promise<T>
    restart(): Promise<void>
  }
  sites: { list(): Promise<Site[]>; approve(url: string): Promise<void>; remove(host: string): Promise<void>; onChange(show: () => void): Off }
  secrets: { list(): Promise<{ name: string; host: string }[]>; set(name: string, host: string, value: string): Promise<void>; remove(name: string): Promise<void> }
  files: { list(): Promise<TestFile[]>; choose(): Promise<string | null>; remove(name: string): Promise<void> }
  runs: { start(request: RunRequest): Promise<RunResult>; onChange(show: (run: RunResult) => void): Off; openReport(runId: string): Promise<void>; setPace(ms: number): void }
  suites: { start(id: string): Promise<SuiteResult>; onChange(show: (result: SuiteResult) => void): Off }
  activity: { onChange(show: (activity: Activity) => void): Off; answer(id: string, ok: boolean): void; stop(): void }
  pick(): Promise<Picked | null>
  cancelPick(): void
  record: { start(): Promise<string>; stop(): Promise<void>; onSteps(show: (steps: Step[]) => void): Off; onEnded(show: () => void): Off }
}
