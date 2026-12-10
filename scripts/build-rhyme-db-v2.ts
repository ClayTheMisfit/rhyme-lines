import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { buildRhymeDb } from '@/lib/rhyme-db/buildRhymeDb'
import { parseCmuDictWithDiagnostics } from '@/lib/rhyme-db/cmuDict'
import {
  buildPronunciationDataAsset,
  PRONUNCIATION_DATA_FILENAME,
  serializePronunciationDataAsset,
} from '@/lib/phonetics/pronunciationData'
import { PRONUNCIATION_DATA_VERSION, RHYME_DB_VERSION } from '@/lib/rhyme-db/version'

const rootDir = process.cwd()
const sourcePath = path.join(rootDir, 'data', 'cmudict', 'cmudict.dict')

if (!fs.existsSync(sourcePath)) {
  console.error('Missing pronunciation dictionary.')
  console.error(`Expected file at: ${sourcePath}`)
  console.error('Add a CMUdict-style file at data/cmudict/cmudict.dict and retry.')
  process.exit(1)
}

const content = fs.readFileSync(sourcePath, 'utf8')
const { entries, stats } = parseCmuDictWithDiagnostics(content)
const db = buildRhymeDb(entries)
const pronunciationAsset = buildPronunciationDataAsset(entries)
const serializedPronunciationAsset = serializePronunciationDataAsset(pronunciationAsset)

const outputDir = path.join(rootDir, 'public', 'rhyme-db')
const outputPath = path.join(outputDir, `rhyme-db.v${RHYME_DB_VERSION}.json`)
const pronunciationPath = path.join(outputDir, PRONUNCIATION_DATA_FILENAME)
const manifestPath = path.join(outputDir, 'manifest.json')

fs.mkdirSync(outputDir, { recursive: true })

const generatedAt =
  process.env.SOURCE_DATE_EPOCH
    ? new Date(Number(process.env.SOURCE_DATE_EPOCH) * 1000).toISOString()
    : new Date().toISOString()

const payload = {
  ...db,
  version: RHYME_DB_VERSION,
  generatedAt,
}

fs.writeFileSync(outputPath, `${JSON.stringify(payload)}\n`, 'utf8')
fs.writeFileSync(pronunciationPath, serializedPronunciationAsset, 'utf8')

const fileBuffer = fs.readFileSync(outputPath)
const sha256 = crypto.createHash('sha256').update(fileBuffer).digest('hex')
const sizeBytes = fileBuffer.byteLength
const pronunciationBuffer = fs.readFileSync(pronunciationPath)
const pronunciationSha256 = crypto.createHash('sha256').update(pronunciationBuffer).digest('hex')
const pronunciationSizeBytes = pronunciationBuffer.byteLength
const pronunciationVariantCount = pronunciationAsset.entries.reduce(
  (count, [, variants]) => count + variants.length,
  0,
)

const manifest = {
  version: RHYME_DB_VERSION,
  generatedAt,
  sha256,
  sizeBytes,
  pronunciation: {
    version: PRONUNCIATION_DATA_VERSION,
    filename: PRONUNCIATION_DATA_FILENAME,
    sha256: pronunciationSha256,
    sizeBytes: pronunciationSizeBytes,
    lexemeCount: pronunciationAsset.entries.length,
    variantCount: pronunciationVariantCount,
  },
}

fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')

console.log(`Wrote rhyme database to ${outputPath}`)
console.log(`Wrote pronunciation asset to ${pronunciationPath}`)
console.log(`Wrote rhyme database manifest to ${manifestPath}`)
console.log('CMUdict parsing statistics:', JSON.stringify(stats))
