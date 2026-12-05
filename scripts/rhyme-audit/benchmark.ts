import { tokenizeLine } from '@/lib/analysis/tokenize'
import type { LineInput } from '@/lib/analysis/compute'

export const BENCHMARK_SIZES = [100, 500, 1000, 5000, 10000] as const
export const BENCHMARK_WARMUPS = 5
export const BENCHMARK_ITERATIONS = 30

const VOCABULARY = {
  repeated: ['cat', 'bat', 'hat', 'mat', 'night', 'light', 'moon', 'soon', 'glow', 'snow'],
  diverse: [
    'motion', 'ocean', 'nation', 'station', 'creation', 'relation', 'emotion', 'devotion',
    'connection', 'reflection', 'love', 'move', 'cough', 'though', 'good', 'food',
  ],
} as const

export type VocabularyType = keyof typeof VOCABULARY

export const createBenchmarkDocument = (wordCount: number, vocabularyType: VocabularyType): LineInput[] => {
  if (!Number.isInteger(wordCount) || wordCount < 1) {
    throw new Error(`Benchmark word count must be a positive integer; received ${wordCount}`)
  }
  const vocabulary = VOCABULARY[vocabularyType]
  return Array.from({ length: wordCount }, (_, index) => ({
    id: `benchmark-line-${index}`,
    text: vocabulary[index % vocabulary.length],
  }))
}

export const countBenchmarkWords = (lines: LineInput[]) =>
  lines.reduce((total, line) => total + tokenizeLine(line.text).length, 0)

export const collectBenchmarkIdentities = (lines: LineInput[]) => {
  const lineIds = lines.map((line) => line.id)
  const tokenIds = lines.flatMap((line) =>
    tokenizeLine(line.text).map((_, tokenIndex) => `${line.id}-${tokenIndex}`),
  )
  return {
    lineCount: lines.length,
    wordCount: countBenchmarkWords(lines),
    uniqueLineIds: new Set(lineIds).size,
    uniqueTokenIds: new Set(tokenIds).size,
    tokenCount: tokenIds.length,
  }
}

export const summarizeBenchmarkSamples = (samples: number[]) => {
  if (!samples.length) throw new Error('Cannot summarize an empty benchmark sample')
  const sorted = [...samples].sort((a, b) => a - b)
  const percentile = (value: number) => sorted[Math.min(sorted.length - 1, Math.ceil(value * sorted.length) - 1)]
  return { medianMs: percentile(0.5), p95Ms: percentile(0.95) }
}
