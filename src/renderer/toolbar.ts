interface Bridge { go(input: string): Promise<void>; back(): Promise<void>; fields(): Promise<string[]>; onUrl(show: (url: string) => void): void }
const dhqa = (window as unknown as { dhqa: Bridge }).dhqa
const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const address = el<HTMLInputElement>('url')
const result = el('result')

dhqa.onUrl((url) => { address.value = url })
el<HTMLFormElement>('bar').onsubmit = (e) => { e.preventDefault(); void dhqa.go(address.value.trim()) }
el('back').onclick = () => void dhqa.back()
el('fields').onclick = async () => {
  result.textContent = 'Reading the page…'
  try {
    const fields = await dhqa.fields()
    result.textContent = fields.length ? `${fields.length} fields: ${fields.join(', ')}` : 'No labelled fields on this page.'
  } catch (e) {
    result.textContent = `Could not read the page: ${(e as Error).message}`
  }
}
