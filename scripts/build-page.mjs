// Bundles the code DHQA runs inside web pages into one string the app can inject.
import { rolldown } from 'rolldown'
const bundle = await rolldown({ input: 'src/page/inspector.ts' })
await bundle.write({ file: 'src/page/inspector.gen.js', format: 'iife', name: 'DhqaPage', minify: true })
await bundle.close()
