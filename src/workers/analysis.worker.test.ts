/** @jest-environment node */

import type { AnalysisRequestV1, AnalysisResponseV1 } from '@/lib/analysis/protocol'
import type { PronunciationDictionaryStatus } from '@/lib/phonetics/pronunciationData'

type WorkerScope = {
  onmessage: ((event: MessageEvent<AnalysisRequestV1>) => void) | null
  postMessage: jest.Mock
}

describe('analysis worker pronunciation recovery', () => {
  let scope: WorkerScope
  let dictionaryStatus: PronunciationDictionaryStatus
  let dictionaryRevision: number
  let initializePronunciationData: jest.Mock<Promise<void>, []>
  let originalSelf: PropertyDescriptor | undefined
  let originalLocation: PropertyDescriptor | undefined
  let warnSpy: jest.SpyInstance

  const createRequest = (docId: string, seq: number): AnalysisRequestV1 => ({
    v: 1,
    docId,
    seq,
    lines: [{ id: `${docId}-line`, text: 'colonel' }],
    opts: { mode: 'typing' },
  })

  const getResponses = () => scope.postMessage.mock.calls
    .map(([response]) => response as AnalysisResponseV1 | { message: string })
    .filter((response): response is AnalysisResponseV1 => 'lineTotals' in response)

  const send = (request: AnalysisRequestV1) => {
    scope.onmessage?.({ data: request } as MessageEvent<AnalysisRequestV1>)
  }

  beforeEach(async () => {
    jest.resetModules()
    jest.useFakeTimers()
    dictionaryStatus = 'uninitialized'
    dictionaryRevision = 0
    initializePronunciationData = jest.fn<Promise<void>, []>()
    scope = { onmessage: null, postMessage: jest.fn() }
    originalSelf = Object.getOwnPropertyDescriptor(globalThis, 'self')
    originalLocation = Object.getOwnPropertyDescriptor(globalThis, 'location')
    Object.defineProperty(globalThis, 'self', { configurable: true, value: scope })
    Object.defineProperty(globalThis, 'location', {
      configurable: true,
      value: new URL('https://rhymelines.test/'),
    })
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined)

    jest.doMock('@/lib/phonetics/pronunciationData', () => {
      const actual = jest.requireActual<typeof import('@/lib/phonetics/pronunciationData')>(
        '@/lib/phonetics/pronunciationData',
      )
      return {
        ...actual,
        getPronunciationDictionaryStatus: () => dictionaryStatus,
        getPronunciationDictionaryRevision: () => dictionaryRevision,
        getPronunciationAssetEntry: (lexeme: string) =>
          dictionaryStatus === 'ready' && lexeme === 'colonel'
            ? [[2, 'K ER1 N AH0 L']]
            : undefined,
        initializePronunciationData,
      }
    })
    await jest.isolateModulesAsync(async () => {
      await import('@/workers/analysis.worker')
    })
  })

  afterEach(() => {
    warnSpy.mockRestore()
    jest.useRealTimers()
    jest.resetModules()
    if (originalSelf) Object.defineProperty(globalThis, 'self', originalSelf)
    else Reflect.deleteProperty(globalThis, 'self')
    if (originalLocation) Object.defineProperty(globalThis, 'location', originalLocation)
    else Reflect.deleteProperty(globalThis, 'location')
  })

  it('returns heuristic analysis during a transient failure and recomputes the latest request after recovery', async () => {
    initializePronunciationData
      .mockImplementationOnce(async () => {
        dictionaryStatus = 'failed'
        throw new Error('temporary 503')
      })
      .mockImplementationOnce(async () => {
        dictionaryStatus = 'ready'
        dictionaryRevision += 1
      })

    const request = createRequest('project-a', 1)
    send(request)
    expect(getResponses().map((response) => response.lineTotals['project-a-line'])).toEqual([3])
    expect(getResponses()[0]?.wordSyllables['project-a-line']?.[0]?.syllables).toBe(3)

    await jest.advanceTimersByTimeAsync(0)
    expect(initializePronunciationData).toHaveBeenCalledTimes(1)

    await jest.advanceTimersByTimeAsync(500)
    const responses = getResponses()
    expect(initializePronunciationData).toHaveBeenCalledTimes(2)
    expect(responses.map((response) => response.lineTotals['project-a-line'])).toEqual([3, 2])
    expect(responses[1]).toMatchObject({ docId: request.docId, seq: request.seq })
    expect(responses[1]?.wordSyllables['project-a-line']?.[0]?.syllables).toBe(2)

    send(createRequest('project-a', 2))
    expect(getResponses().at(-1)?.lineTotals['project-a-line']).toBe(2)
    expect(initializePronunciationData).toHaveBeenCalledTimes(2)
    expect(scope.postMessage.mock.calls.some(([response]) => response && 'message' in response)).toBe(false)
  })

  it('keeps analysis available and caps retries when pronunciation data remains unavailable', async () => {
    initializePronunciationData.mockImplementation(async () => {
      dictionaryStatus = 'failed'
      throw new Error('persistent 503')
    })

    send(createRequest('project-a', 1))
    await jest.advanceTimersByTimeAsync(0)
    send(createRequest('project-a', 2))
    send(createRequest('project-a', 3))
    expect(initializePronunciationData).toHaveBeenCalledTimes(1)

    await jest.advanceTimersByTimeAsync(500)
    expect(initializePronunciationData).toHaveBeenCalledTimes(2)
    send(createRequest('project-a', 4))
    await jest.advanceTimersByTimeAsync(5_000)

    expect(initializePronunciationData).toHaveBeenCalledTimes(2)
    expect(getResponses().map((response) => response.seq)).toContain(4)
    expect(getResponses().every((response) => response.lineTotals['project-a-line'] === 3)).toBe(true)
    expect(scope.postMessage.mock.calls.some(([response]) => response && 'message' in response)).toBe(false)
  })

  it('recomputes the newly active document rather than an old document when recovery completes', async () => {
    initializePronunciationData
      .mockImplementationOnce(async () => {
        dictionaryStatus = 'failed'
        throw new Error('temporary 503')
      })
      .mockImplementationOnce(async () => {
        dictionaryStatus = 'ready'
        dictionaryRevision += 1
      })

    send(createRequest('project-a', 1))
    await jest.advanceTimersByTimeAsync(0)
    send(createRequest('project-b', 2))
    await jest.advanceTimersByTimeAsync(500)

    const responses = getResponses()
    expect(responses.map(({ docId, seq }) => [docId, seq])).toEqual([
      ['project-a', 1],
      ['project-b', 2],
      ['project-b', 2],
    ])
    expect(responses.at(-1)?.lineTotals['project-b-line']).toBe(2)
  })
})
