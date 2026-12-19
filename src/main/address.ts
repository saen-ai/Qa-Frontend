const HOST = /^(localhost|\d{1,3}(\.\d{1,3}){3}|[\w-]+(\.[\w-]+)+)(:\d+)?([/?#]\S*)?$/i
const LOCAL = /^(localhost|127\.)/i

/** Turns what the owner typed into an address, or a web search. Only http and https are ever opened. */
export function toUrl(input: string): string {
  const text = input.trim()
  if (!text) return 'about:blank'
  const address = HOST.test(text) ? `${LOCAL.test(text) ? 'http' : 'https'}://${text}` : text
  if (/^https?:\/\//i.test(address) && URL.canParse(address)) return new URL(address).href
  return `https://duckduckgo.com/?q=${encodeURIComponent(text)}`
}
