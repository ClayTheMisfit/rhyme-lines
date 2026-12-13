import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const requiredAssets = [
  'public/rhyme-db/rhyme-db.v2.json',
  'public/rhyme-db/pronunciations.v2.txt',
  'public/rhyme-db/manifest.json',
]
const hasRequiredAssets = requiredAssets.every((asset) =>
  existsSync(path.join(rootDir, asset)),
)

if (!hasRequiredAssets) {
  execFileSync(
    process.execPath,
    ['--import', 'tsx', 'scripts/build-rhyme-db-v2.ts'],
    { cwd: rootDir, stdio: 'inherit' },
  )
}

execFileSync(
  process.execPath,
  ['scripts/check-rhyme-db.mjs'],
  { cwd: rootDir, stdio: 'inherit' },
)
