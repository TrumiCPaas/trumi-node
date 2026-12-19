// Run with npm run check. Install only the local artifact, with scripts and network disabled.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const pkg = JSON.parse(readFileSync('package.json'))
const readme = readFileSync('README.md', 'utf8')
const npm = process.env.npm_execpath
assert.ok(npm, 'Run npm run check')
if (process.env.TRUMI_OTP_CONTRACT_DIR)
  process.env.TRUMI_OTP_CONTRACT_DIR = resolve(process.env.TRUMI_OTP_CONTRACT_DIR)
mkdirSync('tmp', { recursive: true })
const consumer = mkdtempSync('tmp/consumer-')
const run = (...args) => execFileSync(process.execPath, args, { cwd: consumer, stdio: 'inherit' })

const [pack] = JSON.parse(
  execFileSync(process.execPath, [
    npm,
    'pack',
    '--offline',
    '--ignore-scripts',
    '--json',
    '--pack-destination',
    consumer
  ])
)
const modules = ['index', 'transport', 'error', 'types']
const files = [
  'LICENSE',
  'README.md',
  'package.json',
  ...modules.flatMap((m) => ['dist/' + m + '.js', 'dist/' + m + '.d.ts'])
]
assert.deepEqual(pack.files.map((f) => f.path).sort(), files.sort())
assert.equal(pack.name, '@trumi/sdk')
assert.equal(pack.filename, `trumi-sdk-${pkg.version}.tgz`)
assert.ok(readme.includes(`npm install --offline ./${pack.filename}`))
const archive = join(consumer, pack.filename)
console.log(archive, 'sha256', createHash('sha256').update(readFileSync(archive)).digest('hex'))

// A separate package boundary prevents imports from resolving the SDK via self-reference.
writeFileSync(
  join(consumer, 'package.json'),
  JSON.stringify({ name: 'local-consumer', private: true, type: 'module' })
)
run(
  npm,
  'install',
  '--offline',
  '--ignore-scripts',
  '--no-audit',
  '--no-fund',
  '--cache',
  '.npm',
  './' + pack.filename
)
const sdk = join(consumer, 'node_modules/@trumi/sdk')
const installed = JSON.parse(readFileSync(join(sdk, 'package.json')))
assert.equal(installed.name, pack.name)
assert.equal(installed.version, pkg.version)
assert.equal(installed.private, true)
assert.equal(installed.license, 'MIT')
assert.deepEqual(readFileSync(join(sdk, 'LICENSE')), readFileSync('LICENSE'))
assert.deepEqual(installed.dependencies ?? {}, {})

const quickstart = readme.match(/\x60\x60\x60ts\r?\n([\s\S]*?)\r?\n\x60\x60\x60/)
assert.ok(quickstart)
writeFileSync(join(consumer, 'quickstart.ts'), quickstart[1])
cpSync('examples', join(consumer, 'examples'), { recursive: true })
cpSync('test', join(consumer, 'test'), { recursive: true })
run(
  resolve('node_modules/typescript/bin/tsc'),
  '--strict',
  '--outDir',
  'compiled',
  '--target',
  'ES2022',
  '--module',
  'NodeNext',
  '--allowJs',
  '--checkJs',
  '--types',
  'node',
  '--typeRoots',
  resolve('node_modules/@types'),
  'quickstart.ts',
  'examples/session.mjs',
  'test/types.mts'
)
console.log('TypeScript · README, session and public types passed for the installed package')
run('--test', 'test/contract.test.mjs', 'test/server.test.mjs', 'test/readme.mjs')
