import { computeAnalysis, type LineInput } from '@/lib/analysis/compute'
import type { AnalysisErrorV1, AnalysisRequestV1, AnalysisResponseV1 } from '@/lib/analysis/protocol'
import {
  getPronunciationDictionaryStatus,
  initializePronunciationData,
} from '@/lib/phonetics/pronunciationData'

const MAX_PRONUNCIATION_LOAD_ATTEMPTS = 2
const PRONUNCIATION_RETRY_DELAY_MS = 500

let latestRequest: AnalysisRequestV1 | null = null
let pronunciationLoadPromise: Promise<void> | null = null
let pronunciationLoadAttempts = 0
let pronunciationRetryTimer: ReturnType<typeof setTimeout> | null = null

const postError = (request: AnalysisRequestV1, error: unknown) => {
  const message = error instanceof Error ? error.message : 'Unknown analysis failure'
  const response: AnalysisErrorV1 = {
    v: 1,
    seq: request.seq,
    docId: request.docId,
    message,
  }
  self.postMessage(response)
}

const postAnalysis = (request: AnalysisRequestV1) => {
  try {
    const lines: LineInput[] = request.lines ?? []
    const result = computeAnalysis(lines, { docId: request.docId, seq: request.seq })
    const response: AnalysisResponseV1 = {
      ...result,
      v: 1,
      seq: request.seq,
      docId: request.docId,
    }
    self.postMessage(response)
  } catch (error) {
    postError(request, error)
  }
}

const loadPronunciationData = (): void => {
  if (
    getPronunciationDictionaryStatus() === 'ready' ||
    pronunciationLoadPromise ||
    pronunciationRetryTimer ||
    pronunciationLoadAttempts >= MAX_PRONUNCIATION_LOAD_ATTEMPTS
  ) return

  pronunciationLoadAttempts += 1
  pronunciationLoadPromise = initializePronunciationData()
    .then(() => {
      pronunciationLoadPromise = null
      if (latestRequest) postAnalysis(latestRequest)
    })
    .catch((error: unknown) => {
      pronunciationLoadPromise = null
      const message = error instanceof Error ? error.message : 'Pronunciation data initialization failed'
      console.warn(`[analysis-worker] Pronunciation data unavailable: ${message}`)

      if (pronunciationLoadAttempts < MAX_PRONUNCIATION_LOAD_ATTEMPTS) {
        pronunciationRetryTimer = setTimeout(() => {
          pronunciationRetryTimer = null
          loadPronunciationData()
        }, PRONUNCIATION_RETRY_DELAY_MS)
      } else {
        console.warn('[analysis-worker] Pronunciation retry limit reached; continuing with heuristic analysis')
      }
    })
}

self.onmessage = (event: MessageEvent<AnalysisRequestV1>) => {
  const request = event.data
  if (!request || request.v !== 1) return

  latestRequest = request
  postAnalysis(request)
  if (getPronunciationDictionaryStatus() !== 'ready') loadPronunciationData()
}
