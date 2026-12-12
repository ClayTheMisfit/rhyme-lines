import crypto from 'node:crypto'
import { expect, test } from '@playwright/test'
import { openTestEditor } from './fixtures/project'

type RhymeIndex = {
  keys: string[]
  offsets: number[]
  wordIds: number[]
}

type RhymeDb = {
  version: number
  generatedAt: string
  source: { name: string }
  words: string[]
  syllables: number[]
  freqByWordId: number[]
  isCommonByWordId: number[]
  indexes: Record<'perfect' | 'vowel' | 'coda', RhymeIndex>
}

type RhymeDbManifest = {
  version: number
  generatedAt: string
  sha256: string
  sizeBytes: number
  pronunciation: {
    version: number
    filename: string
    sha256: string
    sizeBytes: number
    lexemeCount: number
    variantCount: number
  }
}

test('serves the generated v2 rhyme database with matching manifest metadata', async ({ request }) => {
  const [assetResponse, manifestResponse, licenseResponse] = await Promise.all([
    request.get('/rhyme-db/rhyme-db.v2.json?v=2'),
    request.get('/rhyme-db/manifest.json'),
    request.get('/rhyme-db/cmudict-license.txt'),
  ])

  expect(assetResponse.status(), 'versioned rhyme DB must not return 404').toBe(200)
  expect(assetResponse.headers()['content-type']).toContain('application/json')
  expect(manifestResponse.status()).toBe(200)
  expect(licenseResponse.status(), 'deployed CMUdict license notice must not return 404').toBe(200)
  expect(await licenseResponse.text()).toContain(
    'Copyright (C) 1993-2015 Carnegie Mellon University.',
  )

  const assetBody = await assetResponse.body()
  const payload = JSON.parse(assetBody.toString('utf8')) as RhymeDb
  const manifest = await manifestResponse.json() as RhymeDbManifest
  const sha256 = crypto.createHash('sha256').update(assetBody).digest('hex')
  const pronunciationResponse = await request.get(
    `/rhyme-db/${manifest.pronunciation.filename}?v=${manifest.pronunciation.version}`,
  )

  expect(assetBody.byteLength).toBeGreaterThan(1_000_000)
  expect(payload.version).toBe(2)
  expect(payload.source.name).toBe('cmudict')
  expect(payload.words.length).toBeGreaterThan(100_000)
  expect(payload.syllables).toHaveLength(payload.words.length)
  expect(payload.freqByWordId).toHaveLength(payload.words.length)
  expect(payload.isCommonByWordId).toHaveLength(payload.words.length)

  for (const name of ['perfect', 'vowel', 'coda'] as const) {
    expect(payload.indexes[name].keys.length).toBeGreaterThan(0)
    expect(payload.indexes[name].offsets).toHaveLength(payload.indexes[name].keys.length + 1)
    expect(payload.indexes[name].wordIds.length).toBeGreaterThan(0)
  }

  expect(manifest).toMatchObject({
    version: 2,
    generatedAt: payload.generatedAt,
    sizeBytes: assetBody.byteLength,
    sha256,
  })

  expect(pronunciationResponse.status(), 'versioned pronunciation asset must not return 404').toBe(200)
  expect(pronunciationResponse.headers()['content-type']).toContain('text/plain')
  const pronunciationBody = await pronunciationResponse.body()
  const pronunciationText = pronunciationBody.toString('ascii')
  const pronunciationLines = pronunciationText.split('\n')
  const pronunciationEntries = pronunciationLines.slice(1, -1)
  const pronunciationSha256 = crypto.createHash('sha256').update(pronunciationBody).digest('hex')
  const variantCount = pronunciationEntries.reduce(
    (count, entry) => count + (entry.split('\t').length - 1) / 2,
    0,
  )

  expect(pronunciationBody.byteLength).toBe(manifest.pronunciation.sizeBytes)
  expect(pronunciationSha256).toBe(manifest.pronunciation.sha256)
  expect(pronunciationEntries).toHaveLength(manifest.pronunciation.lexemeCount)
  expect(variantCount).toBe(manifest.pronunciation.variantCount)
  expect(pronunciationEntries.find((entry) => entry.startsWith('through\t'))).toBe(
    'through\t1\tTH R UW1',
  )
  expect(pronunciationEntries.find((entry) => entry.startsWith('read\t'))).toBe(
    'read\t1\tR EH1 D\t1\tR IY1 D',
  )
})

test('keeps worker-backed syllable analysis available during pronunciation recovery', async ({ page }) => {
  let pronunciationRequests = 0
  await page.addInitScript(() => {
    type AnalysisSample = {
      docId: string
      seq: number
      lineTotals: Record<string, number>
      syllables: number[]
    }
    const samples: AnalysisSample[] = []
    Object.defineProperty(window, '__analysisWorkerSamples', { value: samples })
    const NativeWorker = window.Worker
    window.Worker = new Proxy(NativeWorker, {
      construct(target, args, newTarget) {
        const worker = Reflect.construct(target, args, newTarget)
        worker.addEventListener('message', (event: MessageEvent<{
          docId?: string
          seq?: number
          lineTotals?: Record<string, number>
          wordSyllables?: Record<string, Array<{ syllables: number }>>
        }>) => {
          const response = event.data
          if (!response?.lineTotals || !response.wordSyllables) return
          samples.push({
            docId: response.docId ?? '',
            seq: response.seq ?? -1,
            lineTotals: response.lineTotals,
            syllables: Object.values(response.wordSyllables).flat().map(({ syllables }) => syllables),
          })
        })
        return worker
      },
    })
  })
  await page.route('**/rhyme-db/pronunciations.v2.txt?v=2', async (route) => {
    pronunciationRequests += 1
    if (pronunciationRequests <= 3) {
      await route.fulfill({ status: 503, contentType: 'text/plain', body: 'temporary failure' })
      return
    }
    await route.continue()
  })

  const editor = await openTestEditor(page)
  await expect.poll(() => pronunciationRequests).toBeGreaterThan(0)
  await editor.click()
  await editor.type('colonel')

  const samples = () => page.evaluate(() => (
    window as Window & { __analysisWorkerSamples: Array<{
      docId: string
      seq: number
      lineTotals: Record<string, number>
      syllables: number[]
    }> }
  ).__analysisWorkerSamples)

  await expect.poll(async () => (await samples()).some((sample) =>
    Object.values(sample.lineTotals).includes(3) && sample.syllables.includes(3),
  )).toBe(true)
  await expect.poll(async () => (await samples()).some((sample) =>
    Object.values(sample.lineTotals).includes(2) && sample.syllables.includes(2),
  ), { timeout: 10_000 }).toBe(true)
  expect(pronunciationRequests).toBeGreaterThanOrEqual(4)
  await expect.poll(() => page.locator('.rl-editor .line').first().getAttribute('data-line-total-display'))
    .toBe('2')
})

test('recovers pronunciation loading without interrupting editing or dictionary-backed highlights', async ({ page }) => {
  let pronunciationRequests = 0
  const pageErrors: string[] = []
  await page.addInitScript(() => {
    const metrics = {
      inputFrameLatencyMs: [] as number[],
      longTasks: [] as { startTime: number; durationMs: number }[],
    }
    Object.defineProperty(window, '__rhymePronunciationMetrics', {
      configurable: false,
      value: metrics,
    })
    new PerformanceObserver((entries) => {
      metrics.longTasks.push(...entries.getEntries().map(({ startTime, duration }) => ({
        startTime,
        durationMs: duration,
      })))
    }).observe({ type: 'longtask', buffered: true })
  })
  page.on('pageerror', (error) => pageErrors.push(error.message))
  await page.route('**/rhyme-db/pronunciations.v2.txt?v=2', async (route) => {
    pronunciationRequests += 1
    if (pronunciationRequests === 1) {
      await route.fulfill({ status: 503, contentType: 'text/plain', body: 'temporary failure' })
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 350))
    await route.continue()
  })

  const editor = await openTestEditor(page)
  await editor.click()
  await editor.evaluate((root) => {
    const metrics = (window as Window & {
      __rhymePronunciationMetrics: { inputFrameLatencyMs: number[] }
    }).__rhymePronunciationMetrics
    let keydownAt: number | null = null
    root.addEventListener('keydown', () => {
      keydownAt = performance.now()
    }, true)
    root.addEventListener('input', () => {
      if (keydownAt === null) return
      const start = keydownAt
      requestAnimationFrame(() => metrics.inputFrameLatencyMs.push(performance.now() - start))
      keydownAt = null
    }, true)
  })

  await editor.type('through')
  await editor.press('Enter')
  await editor.type('blue')
  await expect(editor).toContainText('through')
  await expect(editor).toContainText('blue')
  await expect.poll(() => pronunciationRequests).toBeGreaterThanOrEqual(2)
  await expect.poll(() => page.locator('.rl-rhyme-highlight').count(), { timeout: 10_000 })
    .toBeGreaterThanOrEqual(2)

  const browserMetrics = await page.evaluate(() => {
    const metrics = (window as Window & {
      __rhymePronunciationMetrics: {
        inputFrameLatencyMs: number[]
        longTasks: { startTime: number; durationMs: number }[]
      }
    }).__rhymePronunciationMetrics
    const sorted = [...metrics.inputFrameLatencyMs].sort((a, b) => a - b)
    const percentile = (value: number) =>
      sorted[Math.min(sorted.length - 1, Math.ceil(value * sorted.length) - 1)] ?? null
    return {
      inputFrameSampleCount: sorted.length,
      medianInputFrameMs: percentile(0.5),
      p95InputFrameMs: percentile(0.95),
      longTasks: metrics.longTasks,
      pronunciationResourceTimings: performance
        .getEntriesByType('resource')
        .filter((entry) => entry.name.includes('pronunciations.v2.txt'))
        .map((entry) => {
          const resource = entry as PerformanceResourceTiming
          return {
            startTime: resource.startTime,
            responseEnd: resource.responseEnd,
            durationMs: resource.duration,
          }
        }),
    }
  })
  console.log('[rhyme-pronunciation-browser-metrics]', JSON.stringify({
    ...browserMetrics,
    pronunciationRequests,
  }))
  expect(browserMetrics.inputFrameSampleCount).toBeGreaterThan(0)
  expect(pageErrors).toEqual([])
})
