import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  BENCHMARK_SIZES,
  BENCHMARK_WARMUPS,
  BENCHMARK_ITERATIONS,
  type VocabularyType,
} from './rhyme-audit/benchmark'

const workerPath = path.join(process.cwd(), 'scripts', 'rhyme-audit', 'benchmark-worker.ts')
const runWorker = (size: number, vocabularyType: VocabularyType, measurement: string) => {
  const result = spawnSync(
    process.execPath,
    ['--import', 'tsx', workerPath, String(size), vocabularyType, measurement],
    { cwd: process.cwd(), encoding: 'utf8', maxBuffer: 1024 * 1024 },
  )
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`Benchmark worker failed (${result.status}): ${result.stderr || result.stdout}`)
  }
  return JSON.parse(result.stdout.trim()) as {
    coldMs: number
    warm: Record<string, { medianMs: number; p95Ms: number }>
    identity: Record<string, number>
  }
}

const documents = []
for (const size of BENCHMARK_SIZES) {
  for (const vocabularyType of ['repeated', 'diverse'] as const) {
    const coldPronunciation = runWorker(size, vocabularyType, 'cold-pronunciation')
    const coldDecoration = runWorker(size, vocabularyType, 'cold-decoration')
    documents.push({
      wordCount: size,
      vocabularyType,
      cold: {
        pronunciationLookupMs: coldPronunciation.coldMs,
        fullDecorationWithColdPronunciationCacheMs: coldDecoration.coldMs,
        note: 'One sample in a fresh Node process after module import; cold pronunciation cache, not cold module loading.',
      },
      warm: coldDecoration.warm,
      identity: coldDecoration.identity,
    })
  }
}

const report = {
  reportVersion: '2.0.0',
  measuredAt: new Date().toISOString(),
  commitSha: process.env.RHYME_AUDIT_COMMIT_SHA ?? 'unknown',
  runtime: {
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    cpu: os.cpus()[0]?.model ?? 'unknown',
  },
  methodology: {
    warmups: BENCHMARK_WARMUPS,
    measuredWarmIterations: BENCHMARK_ITERATIONS,
    coldSamplesPerMetric: 1,
    lineIdentity: 'One deterministic unique line ID and token ID per generated word.',
    timings: 'In-process compute only; excludes child startup, browser rendering, DOM geometry, input latency, network, and dictionary asset loading.',
    coldAndWarm: 'Cold pronunciation and first full decoration are measured in separate fresh child processes. Warm metrics use the same child after the cold operation, warmups, then 30 measured iterations.',
  },
  documents,
}

const outputPath = path.join(process.cwd(), 'docs', 'rhyme-highlighting', '01-performance-baseline-corrected.json')
fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
console.log(`Wrote ${outputPath}`)
