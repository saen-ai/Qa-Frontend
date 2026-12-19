import { join } from 'node:path'

export const PARTITION = 'persist:dhqa'
// These match the sizes in styles.css.
export const CHROME_HEIGHT = 88
export const ACTIVITY_HEIGHT = 56
export const FRAME = 4

/** The backend repo, which sits beside this one. Its folder name ends with a space. */
export const backendDir = (appDir: string) => process.env.DHQA_BACKEND_DIR ?? join(appDir, '../DH Qa Backend ')
