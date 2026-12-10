import fs from 'node:fs'
import path from 'node:path'
import type { RhymeDbV1 } from '@/lib/rhyme-db/buildRhymeDb'
import type { EvaluationCorpus } from './rhyme-audit/evaluation'
import { buildEvaluationReport, validateEvaluationCorpus } from './rhyme-audit/evaluation'
import {
  installPronunciationData,
  PRONUNCIATION_DATA_FILENAME,
} from '@/lib/phonetics/pronunciationData'

const corpusPath = path.join(process.cwd(), 'scripts/rhyme-audit-corpus.json')
const dbPath = path.join(process.cwd(), 'public/rhyme-db/rhyme-db.v2.json')
const corpus = validateEvaluationCorpus(JSON.parse(fs.readFileSync(corpusPath, 'utf8')) as EvaluationCorpus)
const db = JSON.parse(fs.readFileSync(dbPath, 'utf8')) as RhymeDbV1
const pronunciationPath = path.join(process.cwd(), 'public/rhyme-db', PRONUNCIATION_DATA_FILENAME)
installPronunciationData(fs.readFileSync(pronunciationPath))
const report = buildEvaluationReport(
  corpus,
  db,
  process.env.RHYME_AUDIT_COMMIT_SHA ?? 'unknown',
  process.version,
)

const outputDir = path.join(process.cwd(), 'docs/rhyme-highlighting')
fs.mkdirSync(outputDir, { recursive: true })
const outputSuffix = process.env.RHYME_AUDIT_OUTPUT_SUFFIX
if (outputSuffix && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(outputSuffix)) {
  throw new Error('RHYME_AUDIT_OUTPUT_SUFFIX must contain lowercase letters, numbers, and hyphens only')
}
const outputPath = path.join(
  outputDir,
  outputSuffix
    ? `${outputSuffix}-accuracy-report.json`
    : '01-accuracy-baseline-corrected.json',
)
fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
console.log(JSON.stringify({
  corpusCounts: report.corpusCounts,
  highlighting: report.engines.highlighting,
  suggestionClassifier: report.engines.suggestionClassifier,
  agreement: report.agreement,
}, null, 2))
console.log(`Wrote ${outputPath}`)
