import fs from 'node:fs'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { tokenizeLine } from '@/lib/analysis/tokenize'
import {
  getPronunciationCacheStats,
  getPronunciationData,
} from '@/lib/phonetics/pronunciation'
import {
  getPronunciationDictionaryMemoryStats,
  installPronunciationData,
  PRONUNCIATION_DATA_FILENAME,
} from '@/lib/phonetics/pronunciationData'
import { buildRhymeDecorations, computeRhymeFamilies } from '@/lib/rhyme/rhymeDecorations'
import {
  BENCHMARK_ITERATIONS,
  BENCHMARK_WARMUPS,
  collectBenchmarkIdentities,
  createBenchmarkDocument,
  summarizeBenchmarkSamples,
  type VocabularyType,
} from './benchmark'

const [wordCountArg, vocabularyTypeArg, measurement] = process.argv.slice(2)
const wordCount = Number(wordCountArg)
if (!Number.isInteger(wordCount) || !['repeated', 'diverse'].includes(vocabularyTypeArg)) {
  throw new Error('Usage: benchmark-worker <wordCount> <repeated|diverse> <cold-pronunciation|cold-decoration>')
}
if (measurement !== 'cold-pronunciation' && measurement !== 'cold-decoration') {
  throw new Error(`Unknown benchmark measurement: ${measurement}`)
}

const pronunciationAssetPath = path.join(
  process.cwd(),
  'public',
  'rhyme-db',
  PRONUNCIATION_DATA_FILENAME,
)
const collectGarbage = (globalThis as typeof globalThis & { gc?: () => void }).gc
collectGarbage?.()
const heapBeforeAsset = process.memoryUsage().heapUsed
const assetInitializationStart = performance.now()
installPronunciationData(fs.readFileSync(pronunciationAssetPath))
const pronunciationAssetInitializationMs = performance.now() - assetInitializationStart
collectGarbage?.()
const pronunciationAssetHeapBytes = Math.max(0, process.memoryUsage().heapUsed - heapBeforeAsset)
const pronunciationAssetMemory = getPronunciationDictionaryMemoryStats()
if (!pronunciationAssetMemory) throw new Error('Pronunciation asset was not installed')

const lines = createBenchmarkDocument(wordCount, vocabularyTypeArg as VocabularyType)
const editedLines = [...lines]
const editedLineIndex = editedLines.length - 1
const editedLine = editedLines[editedLineIndex]
if (!editedLine) throw new Error('Benchmark edit line is missing')
editedLines[editedLineIndex] = { ...editedLine, text: 'time' }
const tokenEntries = lines.flatMap((line) => tokenizeLine(line.text).map((token) => ({ line, token })))
const tokenize = () => {
  for (const line of lines) tokenizeLine(line.text)
}
const pronounce = () => {
  for (const { token } of tokenEntries) getPronunciationData(token.text)
}
const decorate = () =>
  buildRhymeDecorations(lines, [], { showInternalRhymes: true, highlightStopwords: false })
const decorateAfterSingleLineEdit = () =>
  buildRhymeDecorations(editedLines, [], { showInternalRhymes: true, highlightStopwords: false })
const timeOnce = (operation: () => void) => {
  const start = performance.now()
  operation()
  return performance.now() - start
}
const sample = (operation: () => void) => {
  for (let index = 0; index < BENCHMARK_WARMUPS; index += 1) operation()
  const samples = Array.from({ length: BENCHMARK_ITERATIONS }, () => timeOnce(operation))
  return summarizeBenchmarkSamples(samples)
}

const cold = measurement === 'cold-pronunciation' ? timeOnce(pronounce) : timeOnce(decorate)
const preparedSnapshot = decorate()
const preparedFamilyTokens = [...preparedSnapshot.tokensByLine.values()]
  .flat()
  .map((token) => ({ id: token.id, rhymeKey: token.familyKey }))
const groupFamilies = () => computeRhymeFamilies(preparedFamilyTokens)
const warm = {
  tokenization: sample(tokenize),
  pronunciationLookup: sample(pronounce),
  familyGrouping: sample(groupFamilies),
  decorationDataGeneration: sample(decorate),
  singleLineEditFullDecorationGeneration: sample(decorateAfterSingleLineEdit),
}
const identity = collectBenchmarkIdentities(lines)
const editedIdentity = collectBenchmarkIdentities(editedLines)
const snapshot = preparedSnapshot
const snapshotTokenIds = [...snapshot.tokensByLine.values()].flat().map((token) => token.id)

if (identity.lineCount !== wordCount || identity.wordCount !== wordCount ||
    identity.uniqueLineIds !== wordCount || identity.uniqueTokenIds !== wordCount ||
    snapshot.tokensByLine.size !== wordCount || new Set(snapshotTokenIds).size !== wordCount) {
  throw new Error(`Benchmark identity/size invariant failed: ${JSON.stringify({
    identity,
    decorationLineCount: snapshot.tokensByLine.size,
    uniqueSnapshotTokenIds: new Set(snapshotTokenIds).size,
  })}`)
}
if (editedIdentity.lineCount !== wordCount || editedIdentity.wordCount !== wordCount) {
  throw new Error(`Single-line edit changed benchmark size: ${JSON.stringify(editedIdentity)}`)
}

console.log(JSON.stringify({
  coldMeasurement: measurement,
  coldMs: cold,
  pronunciationLookupApi: 'getPronunciationData',
  pronunciationAssetInitializationMs,
  pronunciationAssetHeapBytes,
  pronunciationAssetMemory,
  pronunciationCacheStats: getPronunciationCacheStats(),
  singleLineEditScenario: {
    changedLineCount: 1,
    changedLineId: editedLine.id,
    unchangedLineCount: wordCount - 1,
    note: 'Changes only the final line, then invokes the current full-document decoration builder.',
  },
  warm,
  identity: {
    ...identity,
    decorationLineCount: snapshot.tokensByLine.size,
    uniqueDecorationTokenIds: new Set(snapshotTokenIds).size,
  },
}))
