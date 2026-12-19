import { expect, test } from 'vitest'
import { toUrl } from '../../src/main/address'

test.each([
  ['example.com', 'https://example.com/'],
  ['  example.com/a?b=1  ', 'https://example.com/a?b=1'],
  ['http://example.com', 'http://example.com/'],
  ['localhost:3000', 'http://localhost:3000/'],
  ['127.0.0.1:8080/x', 'http://127.0.0.1:8080/x'],
  ['lead status', 'https://duckduckgo.com/?q=lead%20status'],
  ['salesforce', 'https://duckduckgo.com/?q=salesforce'],
  ['javascript:alert(1)', 'https://duckduckgo.com/?q=javascript%3Aalert(1)'],
  ['https://', 'https://duckduckgo.com/?q=https%3A%2F%2F'],
  ['', 'about:blank']
])('%s goes to %s', (input, url) => expect(toUrl(input)).toBe(url))

test('local files are never opened', () => expect(toUrl('file:///etc/passwd')).toMatch(/^https:\/\/duckduckgo\.com/))
