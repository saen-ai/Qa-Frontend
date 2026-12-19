import type { Step, Workflow } from '../contract/types'

/** Text with its placeholders shown as chips. */
export function Value({ text }: { text?: string | null }) {
  if (!text) return <span className="blank">nothing yet</span>
  return <>{text.split(/(\{\{.*?\}\})/).filter(Boolean).map((part, i) => {
    const key = /^\{\{(.*)\}\}$/.exec(part)?.[1]
    if (!key) return <span key={i} className="literal">{part}</span>
    return <span key={i} className="chip" data-kind={key.split('.')[0]}>{key.split('.').at(-1)}</span>
  })}</>
}
const Control = ({ name }: { name?: string }) => name ? <strong><Value text={name} /></strong> : <span className="blank">choose a control</span>

/** A step as something a person would say. */
export function Sentence({ step, workflows }: { step: Step; workflows: Workflow[] }) {
  const { action, target, value, check, output } = step
  switch (action) {
    case 'click': return <>Click <Control name={target?.name} /></>
    case 'type': return <>Type <Value text={value} /> into <Control name={target?.name} /></>
    case 'select_option': return <>Choose <Value text={value} /> in <Control name={target?.name} /></>
    case 'upload_file': return <>Upload {value ? <span className="chip" data-kind="file">{value}</span> : <span className="blank">choose a file</span>} with <Control name={target?.name} /></>
    case 'open_page': return <>Open <Value text={value} /></>
    case 'press_key': return <>Press <Value text={value} /></>
    case 'reload': return <>Reload the page</>
    case 'wait_for': return <>Wait for {target ? <Control name={target.name} /> : <Value text={value} />}</>
    case 'save_output': return <>Save {value === 'url' ? 'the page address' : <Control name={target?.name} />} as {output ? <span className="chip" data-kind="output">{output}</span> : <span className="blank">name it</span>}</>
    case 'run_workflow': return <>Run {step.workflow_id ? <strong>{workflows.find((w) => w.id === step.workflow_id)?.name ?? 'a deleted workflow'}</strong> : <span className="blank">choose a workflow</span>}</>
    case 'check': {
      if (!check) return <>Check <span className="blank">choose what to check</span></>
      if (check.kind === 'field_equals') return <>Check that <Control name={check.target?.name} /> is <Value text={check.expected} /></>
      return <>Check that {{ text_visible: 'the page shows', url_contains: 'the address contains', error_shown: 'an error says' }[check.kind]} <Value text={check.expected} /></>
    }
  }
}
