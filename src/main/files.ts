import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { basename, join, parse } from 'node:path'

/**
 * Files the owner chose for uploading, kept as copies inside DHQA's own folder.
 * Steps refer to them by name, so nothing else on the computer can ever be uploaded.
 */
export class TestFiles {
  constructor(private dir: string) {}

  list(): { name: string; size: number }[] {
    if (!existsSync(this.dir)) return []
    return readdirSync(this.dir).filter((n) => !n.startsWith('.')).sort().map((name) => ({ name, size: statSync(join(this.dir, name)).size }))
  }

  /** Copies a file in and returns the name steps use for it. */
  add(source: string): string {
    if (!statSync(source).isFile()) throw new Error('Choose a file, not a folder.')
    mkdirSync(this.dir, { recursive: true })
    const { name, ext } = parse(basename(source).replace(/^\.+/, '') || 'file')
    const content = readFileSync(source)
    for (let n = 1; ; n++) {
      const candidate = n === 1 ? `${name}${ext}` : `${name} (${n})${ext}`
      const target = join(this.dir, candidate)
      if (existsSync(target)) {
        if (readFileSync(target).equals(content)) return candidate
        continue
      }
      copyFileSync(source, target)
      return candidate
    }
  }

  path(name: string): string {
    if (!this.list().some((f) => f.name === name)) throw new Error(`"${name}" is not one of your test files. Choose it again in the step.`)
    return join(this.dir, name)
  }

  remove(name: string): void { rmSync(this.path(name)) }
}
