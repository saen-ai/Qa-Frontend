// Written by hand from dhqa-backend's contract.py until the generated types replace it.
export type StepAction = 'open_page' | 'click' | 'type' | 'select_option' | 'press_key' | 'wait_for' | 'reload' | 'check' | 'save_output'
export interface Target { role: string; name: string; exact?: boolean; nth?: number | null }
export interface Check { kind: 'text_visible' | 'field_equals' | 'url_contains' | 'error_shown'; expected: string; target?: Target | null }
export interface Step {
  id: string; action: StepAction; target?: Target | null; value?: string | null
  check?: Check | null; output?: string | null; timeout_ms?: number
}
