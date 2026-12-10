import { computeAnalysis, type LineInput } from '@/lib/analysis/compute'
import type { AnalysisErrorV1, AnalysisRequestV1, AnalysisResponseV1 } from '@/lib/analysis/protocol'
import {
  getPronunciationDictionaryStatus,
  initializePronunciationData,
} from '@/lib/phonetics/pronunciationData'

let pronunciationLoadPromise: Promise<void> | null = null
let pronunciationLoadAttempts = 0

const ensurePronunciationData = (): Promise<void> => {
  if (getPronunciationDictionaryStatus() === 'ready') return Promise.resolve()
  if (pronunciationLoadPromise) return pronunciationLoadPromise
  if (pronunciationLoadAttempts >= 2) {
    return Promise.reject(new Error('Pronunciation data initialization retry limit reached'))
  }

  pronunciationLoadAttempts += 1
  pronunciationLoadPromise = initializePronunciationData()
    .finally(() => {
      pronunciationLoadPromise = null
    })
  return pronunciationLoadPromise
}

const postError = (error: AnalysisErrorV1) => {
  self.postMessage(error)
}

self.onmessage = (event: MessageEvent<AnalysisRequestV1>) => {
  const payload = event.data
  if (!payload || payload.v !== 1) return

  void ensurePronunciationData().then(() => {
    try {
      const lines: LineInput[] = payload.lines ?? []
      const result = computeAnalysis(lines, { docId: payload.docId, seq: payload.seq })
      const response: AnalysisResponseV1 = {
        ...result,
        v: 1,
        seq: payload.seq,
        docId: payload.docId,
      }
      self.postMessage(response)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown analysis failure'
      postError({ v: 1, seq: payload.seq, docId: payload.docId, message })
    }
  }).catch((err: unknown) => {
    const message = err instanceof Error ? err.message : 'Pronunciation data initialization failed'
    postError({ v: 1, seq: payload.seq, docId: payload.docId, message })
  })
}
