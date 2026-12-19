// Finds the backend repo beside this one, whatever the folder was called when it was cloned.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
export const NAMES = ['DH Qa Backend ', 'DH-Qa-Backend', 'DH Qa Backend', 'dhqa-backend']
export const backendDir = (appDir) => process.env.DHQA_BACKEND_DIR ??
  NAMES.map((n) => join(appDir, '..', n)).find((d) => existsSync(join(d, 'pyproject.toml'))) ?? join(appDir, '..', 'DH-Qa-Backend')
