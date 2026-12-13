import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const rootDir = process.cwd()
const versionPath = path.join(rootDir, 'src', 'lib', 'rhyme-db', 'version.ts')

const versionContent = fs.readFileSync(versionPath, 'utf8')
const versionMatch = versionContent.match(/RHYME_DB_VERSION\s*=\s*(\d+)/)
const RHYME_DB_VERSION = versionMatch ? Number(versionMatch[1]) : NaN
const pronunciationVersionMatch = versionContent.match(/PRONUNCIATION_DATA_VERSION\s*=\s*(\d+)/)
const PRONUNCIATION_DATA_VERSION = pronunciationVersionMatch
  ? Number(pronunciationVersionMatch[1])
  : NaN

if (!Number.isFinite(RHYME_DB_VERSION) || !Number.isFinite(PRONUNCIATION_DATA_VERSION)) {
  console.error('[check-rhyme-db] Unable to parse rhyme or pronunciation data version')
  process.exit(1)
}

const outputDir = path.join(rootDir, 'public', 'rhyme-db')
const outputPath = path.join(outputDir, `rhyme-db.v${RHYME_DB_VERSION}.json`)
const pronunciationPath = path.join(outputDir, `pronunciations.v${PRONUNCIATION_DATA_VERSION}.txt`)
const manifestPath = path.join(outputDir, 'manifest.json')
const sourceLicensePath = path.join(rootDir, 'data', 'cmudict', 'LICENSE')
const publishedLicensePath = path.join(outputDir, 'cmudict-license.txt')

if (!fs.existsSync(outputPath)) {
  console.error(`[check-rhyme-db] Missing rhyme DB file at ${outputPath}`)
  process.exit(1)
}

const size = fs.statSync(outputPath).size
console.log(`[check-rhyme-db] Found ${outputPath} (${size} bytes)`) 

if (size < 1_000_000) {
  console.error(`[check-rhyme-db] Rhyme DB is unexpectedly small: ${size} bytes`)
  process.exit(1)
}

let payload
try {
  payload = JSON.parse(fs.readFileSync(outputPath, 'utf8'))
} catch (error) {
  console.error('[check-rhyme-db] Failed to parse rhyme DB JSON', error)
  process.exit(1)
}

if (payload?.version !== RHYME_DB_VERSION) {
  console.error(
    `[check-rhyme-db] Version mismatch: expected v${RHYME_DB_VERSION}, got v${payload?.version ?? 'unknown'}`
  )
  process.exit(1)
}

const indexes = payload?.indexes
const requiredIndexes = ['perfect', 'vowel', 'coda']
const wordsLength = Array.isArray(payload?.words) ? payload.words.length : 0
const hasValidIndex = (index) =>
  index &&
  Array.isArray(index.keys) &&
  Array.isArray(index.offsets) &&
  Array.isArray(index.wordIds) &&
  index.offsets.length === index.keys.length + 1

if (
  wordsLength === 0 ||
  !Array.isArray(payload?.syllables) ||
  payload.syllables.length !== wordsLength ||
  !Array.isArray(payload?.freqByWordId) ||
  payload.freqByWordId.length !== wordsLength ||
  !Array.isArray(payload?.isCommonByWordId) ||
  payload.isCommonByWordId.length !== wordsLength ||
  payload?.source?.name !== 'cmudict' ||
  !requiredIndexes.every((name) => hasValidIndex(indexes?.[name]))
) {
  console.error('[check-rhyme-db] Invalid rhyme DB structure')
  process.exit(1)
}

let manifest
try {
  manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
} catch (error) {
  console.error('[check-rhyme-db] Failed to parse rhyme DB manifest', error)
  process.exit(1)
}

const sha256 = crypto.createHash('sha256').update(fs.readFileSync(outputPath)).digest('hex')
if (
  manifest?.version !== RHYME_DB_VERSION ||
  manifest?.sizeBytes !== size ||
  manifest?.sha256 !== sha256 ||
  manifest?.generatedAt !== payload.generatedAt
) {
  console.error('[check-rhyme-db] Manifest metadata does not match the generated asset', {
    expectedVersion: RHYME_DB_VERSION,
    actualVersion: manifest?.version,
    expectedSize: size,
    actualSize: manifest?.sizeBytes,
    expectedSha256: sha256,
    actualSha256: manifest?.sha256,
  })
  process.exit(1)
}

console.log(
  `[check-rhyme-db] Verified v${RHYME_DB_VERSION}, ${wordsLength} words, ${size} bytes, sha256 ${sha256}`
)

if (!fs.existsSync(pronunciationPath)) {
  console.error(`[check-rhyme-db] Missing pronunciation asset at ${pronunciationPath}`)
  process.exit(1)
}

const pronunciationBuffer = fs.readFileSync(pronunciationPath)
const pronunciationSize = pronunciationBuffer.byteLength
if (pronunciationSize === 0 || pronunciationSize > 12 * 1024 * 1024) {
  console.error(`[check-rhyme-db] Pronunciation asset has unsupported size: ${pronunciationSize}`)
  process.exit(1)
}

const pronunciationText = pronunciationBuffer.toString('ascii')
const pronunciationHasNonAscii = pronunciationBuffer.some((byte) => byte > 0x7f)
const pronunciationLines = pronunciationText.split('\n')
const pronunciationHeader =
  `RHYME-LINES-PRONUNCIATIONS\t${PRONUNCIATION_DATA_VERSION}\tcmudict\tdata/cmudict/cmudict.dict`
const pronunciationEntries = pronunciationLines.slice(1, -1)
const arpabetVowels = new Set([
  'AA', 'AE', 'AH', 'AO', 'AW', 'AY', 'EH', 'ER', 'EY', 'IH', 'IY', 'OW', 'OY', 'UH', 'UW',
])
const arpabetConsonants = new Set([
  'B', 'CH', 'D', 'DH', 'F', 'G', 'HH', 'JH', 'K', 'L', 'M', 'N', 'NG', 'P', 'R', 'S', 'SH',
  'T', 'TH', 'V', 'W', 'Y', 'Z', 'ZH',
])
let previousLexeme = ''
let pronunciationVariantCount = 0
const validPronunciationStructure =
  !pronunciationHasNonAscii &&
  pronunciationText.endsWith('\n') &&
  pronunciationLines[0] === pronunciationHeader &&
  pronunciationEntries.length > 0 &&
  pronunciationEntries.length <= 130_000 &&
  pronunciationEntries.every((entry) => {
    const firstTab = entry.indexOf('\t')
    if (firstTab < 1) return false
    const lexeme = entry.slice(0, firstTab)
    if (
      lexeme.length > 64 ||
      !/^[a-z]+(?:'[a-z]+)*$/.test(lexeme) ||
      lexeme <= previousLexeme
    ) return false
    previousLexeme = lexeme

    const fields = entry.slice(firstTab + 1).split('\t')
    if (!fields.length || fields.length % 2 !== 0 || fields.length > 64) return false
    for (let index = 0; index < fields.length; index += 2) {
      const syllables = Number(fields[index])
      const phones = fields[index + 1]?.split(' ')
      if (!Number.isInteger(syllables) || syllables < 1 || !phones?.length || phones.length > 64) {
        return false
      }
      let vowelCount = 0
      for (const phone of phones) {
        const vowel = /^([A-Z]{2})([012])$/.exec(phone)
        if (vowel && arpabetVowels.has(vowel[1])) {
          vowelCount += 1
        } else if (!arpabetConsonants.has(phone)) {
          return false
        }
      }
      if (vowelCount !== syllables) return false
      pronunciationVariantCount += 1
    }
    return true
  })

if (!validPronunciationStructure) {
  console.error('[check-rhyme-db] Invalid pronunciation asset structure')
  process.exit(1)
}

const pronunciationSha256 = crypto.createHash('sha256').update(pronunciationBuffer).digest('hex')
if (
  manifest?.pronunciation?.version !== PRONUNCIATION_DATA_VERSION ||
  manifest?.pronunciation?.filename !== path.basename(pronunciationPath) ||
  manifest?.pronunciation?.sizeBytes !== pronunciationSize ||
  manifest?.pronunciation?.sha256 !== pronunciationSha256 ||
  manifest?.pronunciation?.lexemeCount !== pronunciationEntries.length ||
  manifest?.pronunciation?.variantCount !== pronunciationVariantCount
) {
  console.error('[check-rhyme-db] Pronunciation manifest metadata does not match the generated asset')
  process.exit(1)
}

console.log(
  `[check-rhyme-db] Verified pronunciation v${PRONUNCIATION_DATA_VERSION}, ${pronunciationEntries.length} lexemes, ${pronunciationVariantCount} variants, ${pronunciationSize} bytes, sha256 ${pronunciationSha256}`,
)

if (!fs.existsSync(sourceLicensePath) || !fs.existsSync(publishedLicensePath)) {
  console.error('[check-rhyme-db] Missing CMUdict source or published license notice')
  process.exit(1)
}

const sourceLicense = fs.readFileSync(sourceLicensePath)
const publishedLicense = fs.readFileSync(publishedLicensePath)
if (!sourceLicense.equals(publishedLicense)) {
  console.error('[check-rhyme-db] Published CMUdict license does not match the source notice')
  process.exit(1)
}

console.log('[check-rhyme-db] Verified the published CMUdict license notice')
