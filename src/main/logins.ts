// Chromium drops session cookies when the app closes, and Salesforce's login is one.
// Keep them in a file encrypted with a key from the macOS Keychain.
import { safeStorage, type Cookie, type Session } from 'electron'
import { readFile, rm, writeFile } from 'node:fs/promises'

export async function saveLogins(session: Session, file: string): Promise<void> {
  if (!safeStorage.isEncryptionAvailable()) return
  const cookies = await session.cookies.get({ session: true })
  await writeFile(file, safeStorage.encryptString(JSON.stringify(cookies)), { mode: 0o600 })
}

export async function restoreLogins(session: Session, file: string): Promise<void> {
  let cookies: Cookie[]
  try {
    cookies = JSON.parse(safeStorage.decryptString(await readFile(file)))
  } catch {
    return // first launch, or the Keychain key changed: the owner logs in again
  }
  await rm(file, { force: true })
  await Promise.allSettled(cookies.map(({ name, value, domain = '', hostOnly, path = '/', secure, httpOnly, sameSite }) =>
    session.cookies.set({
      url: `${secure ? 'https' : 'http'}://${domain.replace(/^\./, '')}${path}`,
      name, value, path, secure, httpOnly, sameSite,
      ...(hostOnly ? {} : { domain })
    })))
}
