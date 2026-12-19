// Written by hand from dhqa-backend's contract.py until the generated types replace it.
export type StepAction = 'open_page' | 'click' | 'type' | 'select_option' | 'press_key' | 'wait_for' | 'reload' | 'check' | 'save_output'
export interface Target { role: string; name: string; exact?: boolean; nth?: number | null }
export interface Check { kind: 'text_visible' | 'field_equals' | 'url_contains' | 'error_shown'; expected: string; target?: Target | null }
export interface Step {
  id: string; action: StepAction; target?: Target | null; value?: string | null
  check?: Check | null; output?: string | null; timeout_ms?: number
}
export interface Workflow {
  id: string; version: number; status: 'draft' | 'tested' | 'published'
  name: string; description: string; start_url?: string | null
  inputs: { name: string; description: string; default?: string | null; required?: boolean }[]
  steps: Step[]
  outputs: { name: string; description: string }[]
}
export type RunStatus = 'running' | 'waiting_for_human' | 'passed' | 'failed' | 'could_not_run' | 'stopped'
export interface StepResult { step_id: string; status: 'passed' | 'failed' | 'skipped'; message: string; screenshot: string | null }
export interface RunResult {
  run_id: string; workflow_id: string; version: number; status: RunStatus
  steps: StepResult[]; outputs: Record<string, string>; error: string | null; report_path: string | null
}
