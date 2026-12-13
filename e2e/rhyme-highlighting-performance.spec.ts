import fs from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type Browser } from '@playwright/test'
import { openTestEditor } from './fixtures/project'

type InputSample = {
  inputType: string
  startedAt: number
  keydownToInputMs: number | null
  handlerMs: number | null
  nextFrameMs: number | null
}

type WorkerRecord = {
  label: string
  at: number
  type: string
  seq: number | null
  computeMs: number | null
}

type BrowserMetrics = {
  samples: InputSample[]
  pasteEvents: number
  longTasks: Array<{
    startTime: number
    durationMs: number
    attribution: Array<{ name: string; containerType: string; containerName: string }>
  }>
  workers: Array<{ label: string; at: number }>
  workerPosts: WorkerRecord[]
  workerResponses: WorkerRecord[]
}

function installBrowserInstrumentation() {
  const metrics: BrowserMetrics = {
    samples: [],
    pasteEvents: 0,
    longTasks: [],
    workers: [],
    workerPosts: [],
    workerResponses: [],
  }
  Object.defineProperty(window, '__rhymeBrowserMetrics', { value: metrics })

  let lastKeydownAt: number | null = null
  const samplesByEvent = new WeakMap<Event, InputSample>()

  document.addEventListener('keydown', (event) => {
    const target = event.target
    if (!(target instanceof Element) || !target.closest('#lyric-editor')) return
    if (event.key.length === 1 || event.key === 'Backspace' || event.key === 'Delete') {
      lastKeydownAt = performance.now()
    }
  }, true)

  document.addEventListener('paste', () => {
    metrics.pasteEvents += 1
  }, true)

  document.addEventListener('input', (event) => {
    const target = event.target
    if (!(target instanceof Element) || !target.closest('#lyric-editor')) return
    const startedAt = performance.now()
    const sample: InputSample = {
      inputType: (event as InputEvent).inputType ?? '',
      startedAt,
      keydownToInputMs: lastKeydownAt === null ? null : startedAt - lastKeydownAt,
      handlerMs: null,
      nextFrameMs: null,
    }
    lastKeydownAt = null
    metrics.samples.push(sample)
    samplesByEvent.set(event, sample)
    requestAnimationFrame(() => {
      sample.nextFrameMs = performance.now() - startedAt
    })
  }, true)

  document.addEventListener('input', (event) => {
    const sample = samplesByEvent.get(event)
    if (sample) sample.handlerMs = performance.now() - sample.startedAt
  })

  try {
    new PerformanceObserver((entries) => {
      metrics.longTasks.push(...entries.getEntries().map((entry) => {
        const longTask = entry as PerformanceEntry & {
          attribution?: Array<{
            name: string
            containerType: string
            containerName: string
          }>
        }
        return {
          startTime: entry.startTime,
          durationMs: entry.duration,
          attribution: (longTask.attribution ?? []).map(({ name, containerType, containerName }) => ({
            name,
            containerType,
            containerName,
          })),
        }
      }))
    }).observe({ type: 'longtask', buffered: true })
  } catch {
    // Long-task entries are not available in every Chromium build.
  }

  const NativeWorker = window.Worker
  const nativePostMessage = NativeWorker.prototype.postMessage
  NativeWorker.prototype.postMessage = function (
    this: Worker,
    message: unknown,
    transfer?: Transferable[] | StructuredSerializeOptions,
  ) {
    const value = typeof message === 'object' && message !== null
      ? message as Record<string, unknown>
      : {}
    const type = typeof value.type === 'string'
      ? value.type
      : value.v === 1 ? 'analysis' : 'unknown'
    metrics.workerPosts.push({
      label: this.scriptURL,
      at: performance.now(),
      type,
      seq: typeof value.seq === 'number' ? value.seq : null,
      computeMs: null,
    })
    if (transfer === undefined) return nativePostMessage.call(this, message)
    return nativePostMessage.call(this, message, transfer)
  }

  window.Worker = new Proxy(NativeWorker, {
    construct(target, args, newTarget) {
      const worker = Reflect.construct(target, args, newTarget) as Worker
      const label = worker.scriptURL
      metrics.workers.push({ label, at: performance.now() })
      worker.addEventListener('message', (event: MessageEvent<unknown>) => {
        const value = typeof event.data === 'object' && event.data !== null
          ? event.data as Record<string, unknown>
          : {}
        const timing = typeof value.timing === 'object' && value.timing !== null
          ? value.timing as Record<string, unknown>
          : {}
        const type = typeof value.type === 'string'
          ? value.type
          : value.v === 1 ? 'analysis' : 'unknown'
        metrics.workerResponses.push({
          label,
          at: performance.now(),
          type,
          seq: typeof value.seq === 'number' ? value.seq : null,
          computeMs: typeof timing.computeMs === 'number' ? timing.computeMs : null,
        })
      })
      return worker
    },
  }) as typeof Worker
}

const percentile = (values: number[], quantile: number) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil(quantile * sorted.length) - 1)] ?? null
}

const summarize = (values: number[]) => ({
  count: values.length,
  medianMs: percentile(values, 0.5),
  p95Ms: percentile(values, 0.95),
  maxMs: values.length ? Math.max(...values) : null,
})

async function runScenario(browser: Browser, baseURL: string, scenario: string) {
  const context = await browser.newContext({ baseURL })
  if (scenario === 'paste') {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL })
  }
  const page = await context.newPage()
  await page.addInitScript(installBrowserInstrumentation)

  const assetRequests: Array<{ resourceType: string; url: string }> = []
  const assetResponseStatuses: number[] = []
  const assetResponseBytes: number[] = []
  let routeAttempts = 0
  context.on('request', (request) => {
    if (!request.url().includes('/rhyme-db/pronunciations.v2.txt')) return
    assetRequests.push({ resourceType: request.resourceType(), url: request.url() })
  })
  context.on('response', (response) => {
    if (!response.url().includes('/rhyme-db/pronunciations.v2.txt')) return
    assetResponseStatuses.push(response.status())
    assetResponseBytes.push(Number(response.headers()['content-length']) || 0)
  })
  if (scenario === 'loading' || scenario === 'recovery') {
    await page.route('**/rhyme-db/pronunciations.v2.txt?v=2', async (route) => {
      routeAttempts += 1
      if (scenario === 'recovery' && routeAttempts === 1) {
        await route.fulfill({ status: 503, contentType: 'text/plain', body: 'temporary failure' })
        return
      }
      const delayMs = scenario === 'loading' ? 8_000 : 500
      await new Promise((resolve) => setTimeout(resolve, delayMs))
      await route.continue()
    })
  }

  const largeDocument = Array.from(
    { length: 1_000 },
    () => 'time fine rhyme line light night bright sight right tight',
  ).join('\n')
  const content = scenario === 'deletion'
    ? 'x'.repeat(150)
    : scenario === 'large-document' ? largeDocument : 'seed'
  const editor = await openTestEditor(page, {
    id: `perf-${scenario}`,
    title: `Performance ${scenario}`,
    content,
  })
  await editor.click()
  await page.keyboard.press('Control+End')

  if (scenario === 'warm-typing' || scenario === 'deletion' ||
      scenario === 'paste' || scenario === 'large-document') {
    await page.waitForFunction(() => {
      const metrics = (window as Window & { __rhymeBrowserMetrics: BrowserMetrics }).__rhymeBrowserMetrics
      return metrics.workerResponses.some((response) => response.type === 'ready')
    }, undefined, { timeout: 20_000 })
    await page.waitForTimeout(500)
  } else if (scenario === 'loading') {
    await expect.poll(() => routeAttempts, { timeout: 20_000 }).toBeGreaterThanOrEqual(1)
  } else if (scenario === 'recovery') {
    await expect.poll(() => routeAttempts, { timeout: 20_000 }).toBeGreaterThanOrEqual(2)
    await page.waitForFunction(() => {
      const metrics = (window as Window & { __rhymeBrowserMetrics: BrowserMetrics }).__rhymeBrowserMetrics
      return metrics.workerResponses.some((response) => response.type === 'ready')
    }, undefined, { timeout: 20_000 })
    await page.waitForTimeout(100)
  }

  if (scenario === 'paste') {
    await page.evaluate(() => navigator.clipboard.writeText(' time fine rhyme'))
  }

  const startedAt = await page.evaluate(() => performance.now())
  const firstSampleIndex = await page.evaluate(() => {
    const metrics = (window as Window & { __rhymeBrowserMetrics: BrowserMetrics }).__rhymeBrowserMetrics
    return metrics.samples.length
  })
  for (let index = 0; index < 100; index += 1) {
    if (scenario === 'deletion') {
      await page.keyboard.press('Backspace')
    } else if (scenario === 'paste') {
      await page.keyboard.press('Control+V')
    } else {
      await page.keyboard.press('x')
    }
  }
  await page.waitForFunction(({ firstSampleIndex }) => {
    const metrics = (window as Window & { __rhymeBrowserMetrics: BrowserMetrics }).__rhymeBrowserMetrics
    return metrics.samples.slice(firstSampleIndex).filter((sample) => sample.nextFrameMs !== null).length >= 100
  }, { firstSampleIndex }, { timeout: 30_000 })
  await page.waitForTimeout(800)

  const browserData = await page.evaluate(({ startedAt, firstSampleIndex }) => {
    const metrics = (window as Window & { __rhymeBrowserMetrics: BrowserMetrics }).__rhymeBrowserMetrics
    const samples = metrics.samples.slice(firstSampleIndex, firstSampleIndex + 100)
    const numbers = (values: Array<number | null>) => values.filter(
      (value): value is number => value !== null,
    )
    const readyAt = metrics.workerResponses
      .filter((response) => response.type === 'ready')
      .map((response) => response.at)
      .sort((a, b) => a - b)[0] ?? null
    const requests = metrics.workerPosts.filter((post) => post.type === 'analysis' && post.at >= startedAt)
    const responses = metrics.workerResponses.filter(
      (response) => response.type === 'analysis' && response.at >= startedAt,
    )
    const analysisRoundTrips = requests.flatMap((request) => {
      const response = responses.find((candidate) => candidate.seq === request.seq)
      return response ? [{
        seq: request.seq,
        roundTripMs: response.at - request.at,
        computeMs: response.computeMs,
      }] : []
    })
    const memory = (performance as Performance & {
      memory?: { usedJSHeapSize: number; totalJSHeapSize: number }
    }).memory
    return {
      inputSamples: samples,
      inputTypes: samples.reduce<Record<string, number>>((counts, sample) => {
        counts[sample.inputType] = (counts[sample.inputType] ?? 0) + 1
        return counts
      }, {}),
      inputHandlerMs: numbers(samples.map((sample) => sample.handlerMs)),
      inputToNextFrameMs: numbers(samples.map((sample) => sample.nextFrameMs)),
      keydownToInputMs: numbers(samples.map((sample) => sample.keydownToInputMs)),
      samplesBeforePronunciationReady: readyAt === null
        ? samples.length
        : samples.filter((sample) => sample.startedAt < readyAt).length,
      pronunciationReadyAtMs: readyAt,
      longTasks: metrics.longTasks,
      editingLongTasks: metrics.longTasks.filter((task) => task.startTime >= startedAt),
      pasteEvents: metrics.pasteEvents,
      workerCount: metrics.workers.length,
      workerLoads: metrics.workerPosts.filter((post) => post.type === 'load').length,
      analysisRequests: requests.length,
      analysisResponses: responses.length,
      analysisRoundTrips,
      memory: memory ? {
        usedJSHeapSize: memory.usedJSHeapSize,
        totalJSHeapSize: memory.totalJSHeapSize,
      } : null,
      resourceTimings: performance
        .getEntriesByType('resource')
        .filter((entry) => entry.name.includes('/rhyme-db/pronunciations.v2.txt'))
        .map((entry) => {
          const resource = entry as PerformanceResourceTiming
          return {
            startTime: resource.startTime,
            durationMs: resource.duration,
            transferSizeBytes: resource.transferSize,
            encodedBodySizeBytes: resource.encodedBodySize,
            decodedBodySizeBytes: resource.decodedBodySize,
          }
        }),
    }
  }, { startedAt, firstSampleIndex })

  const report = {
    scenario,
    wordCount: content.trim().split(/\s+/).length,
    lineCount: content.split('\n').length,
    sampleCount: browserData.inputSamples.length,
    inputHandler: summarize(browserData.inputHandlerMs),
    inputToNextFrame: summarize(browserData.inputToNextFrameMs),
    keydownToInput: summarize(browserData.keydownToInputMs),
    samplesBeforePronunciationReady: browserData.samplesBeforePronunciationReady,
    pronunciationReadyAtMs: browserData.pronunciationReadyAtMs,
    pageLongTasks: browserData.longTasks,
    editingLongTasks: browserData.editingLongTasks,
    pasteEventCount: browserData.pasteEvents,
    workers: {
      count: browserData.workerCount,
      pronunciationDataLoadMessages: browserData.workerLoads,
      analysisRequests: browserData.analysisRequests,
      analysisResponses: browserData.analysisResponses,
      roundTrips: browserData.analysisRoundTrips,
    },
    assetRequests: {
      count: assetRequests.length,
      routeAttempts,
      requests: assetRequests,
      statuses: assetResponseStatuses,
      responseContentLengthBytes: assetResponseBytes,
    },
    resourceTimings: browserData.resourceTimings,
    memory: browserData.memory,
    inputTypes: browserData.inputTypes,
    samples: browserData.inputSamples,
  }

  await context.close()
  return report
}

async function profileLargeDocumentStartup(browser: Browser, baseURL: string) {
  const context = await browser.newContext({ baseURL })
  const page = await context.newPage()
  await page.addInitScript(installBrowserInstrumentation)
  const session = await context.newCDPSession(page)
  await session.send('Profiler.enable')
  await session.send('Profiler.start')

  const content = Array.from(
    { length: 1_000 },
    () => 'time fine rhyme line light night bright sight right tight',
  ).join('\n')
  await openTestEditor(page, {
    id: 'perf-large-document-profile',
    title: 'Performance large document profile',
    content,
  })
  await page.waitForTimeout(1_000)

  const { profile } = await session.send('Profiler.stop')
  const nodes = new Map(profile.nodes.map((node) => [node.id, node]))
  const sampledTimeByFrame = new Map<string, number>()
  for (const [index, nodeId] of (profile.samples ?? []).entries()) {
    const node = nodes.get(nodeId)
    const delta = profile.timeDeltas?.[index] ?? 0
    if (!node) continue
    const frame = node.callFrame
    const key = `${frame.functionName || '(anonymous)'}\t${frame.url}\t${frame.lineNumber + 1}`
    sampledTimeByFrame.set(key, (sampledTimeByFrame.get(key) ?? 0) + delta)
  }
  const topFunctions = [...sampledTimeByFrame.entries()]
    .map(([frame, microseconds]) => ({
      frame,
      sampledSelfTimeMs: microseconds / 1_000,
    }))
    .sort((left, right) => right.sampledSelfTimeMs - left.sampledSelfTimeMs)
    .slice(0, 25)
  const longTasks = await page.evaluate(() => {
    const metrics = (window as Window & { __rhymeBrowserMetrics: BrowserMetrics }).__rhymeBrowserMetrics
    return metrics.longTasks
  })

  await session.send('Profiler.disable')
  await context.close()
  return {
    wordCount: content.trim().split(/\s+/).length,
    lineCount: content.split('\n').length,
    sampledProfileDurationMs: (profile.endTime - profile.startTime) / 1_000,
    topFunctions,
    longTasks,
  }
}

test('collects repeatable browser editing performance samples', async ({ browser }, testInfo) => {
  test.skip(process.env.RHYME_PERF_DIAGNOSTIC !== '1', 'Set RHYME_PERF_DIAGNOSTIC=1 to run the browser benchmark')
  const baseURL = process.env.PLAYWRIGHT_TEST_BASE_URL ?? 'http://localhost:3000'
  const scenarios = [
    'cold-start',
    'warm-typing',
    'deletion',
    'paste',
    'large-document',
    'loading',
    'recovery',
  ]
  const results = []

  for (const scenario of scenarios) {
    results.push(await runScenario(browser, baseURL, scenario))
  }
  const mainThreadProfile = await profileLargeDocumentStartup(browser, baseURL)

  for (const result of results) {
    expect(result.sampleCount, `${result.scenario} input samples`).toBe(100)
  }

  const report = {
    reportVersion: '1.0.0',
    generatedAt: new Date().toISOString(),
    browser: { name: testInfo.project.name, version: browser.version() },
    nodeVersion: process.version,
    methodology: {
      samplesPerScenario: 100,
      scenarios,
      handlerCost: 'Input capture-to-bubble duration includes synchronous editor/React event handling.',
      frameCost: 'Input capture to the next requestAnimationFrame; this is a frame proxy, not a paint timestamp.',
      analysisCost: 'Worker round-trip includes debounce/dispatch only when the worker responds; computeMs is the worker-reported analysis time.',
      longTasks: 'PerformanceLongTaskTiming entries include browser-provided container attribution where available.',
      largeDocument: '10,000 words across 1,000 lines; each edit scenario measures 100 inputs on the final line.',
      mainThreadProfile: 'Separate cold 10,000-word page run, sampled with Chrome DevTools Profiler; top frames are inclusive of startup.',
    },
    mainThreadProfile,
    results,
  }
  const json = JSON.stringify(report, null, 2)
  await fs.writeFile(
    path.join(process.cwd(), 'docs', 'rhyme-highlighting', 'section-02-browser-performance-report.json'),
    `${json}\n`,
    'utf8',
  )
  await testInfo.attach('section-02-browser-performance-report.json', {
    body: Buffer.from(json),
    contentType: 'application/json',
  })
  console.log('[section-02-browser-performance]', json)
})
