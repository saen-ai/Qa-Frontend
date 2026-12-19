// Friendly names for the types generated from the backend's openapi.json (npm run contract:sync).
import type { components } from './api'

type S = components['schemas']
/** The backend always fills in fields that have a default. */
type Filled<T, K extends keyof T> = T & { [P in K]-?: NonNullable<T[P]> }

export type Target = S['Target']
export type Check = S['Check']
export type Step = S['Step']
export type StepAction = Step['action']
export type InputField = S['InputField']
export type OutputField = S['OutputField']
export type WorkflowDraft = Filled<S['WorkflowDraft'], 'inputs' | 'steps' | 'outputs'>
export type Workflow = Filled<S['Workflow'], 'inputs' | 'steps' | 'outputs'>
export type RunStatus = S['RunResult']['status']
export interface StepResult { step_id: string; status: S['StepResult']['status']; message: string; screenshot: string | null }
export interface RunResult {
  run_id: string; workflow_id: string; version: number; status: RunStatus
  steps: StepResult[]; outputs: Record<string, string>; error: string | null; report_path: string | null
}
export interface RunPlan { workflow: Workflow; library: Record<string, Workflow>; problems: string[] }
export interface SuiteItem { key: string; workflow_id: string; inputs: Record<string, string> }
export interface Suite { id: string; name: string; items: SuiteItem[] }
export type SuiteItemStatus = S['SuiteItemResult']['status']
export interface SuiteItemResult { key: string; workflow_name: string; status: SuiteItemStatus; run_id: string | null; error: string | null; seconds: number | null }
export interface SuiteResult {
  id: string; suite_id: string; status: RunStatus; items: SuiteItemResult[]
  started_at: string | null; seconds: number | null; report_path: string | null
}
export interface SuitePlan { suite: Suite; items: { key: string; inputs: Record<string, string>; workflow: Workflow; library: Record<string, Workflow> }[]; problems: string[] }
