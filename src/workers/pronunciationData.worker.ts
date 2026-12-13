import {
  exportPronunciationDataIndex,
  initializePronunciationData,
} from '@/lib/phonetics/pronunciationData'

type LoadMessage = { type: 'load'; url: string }

self.onmessage = (event: MessageEvent<LoadMessage>) => {
  const message = event.data
  if (!message || message.type !== 'load' || typeof message.url !== 'string') {
    self.postMessage({ type: 'error', message: 'Pronunciation data worker received an invalid request' })
    return
  }

  void initializePronunciationData(message.url).then(() => {
    const index = exportPronunciationDataIndex()
    self.postMessage(
      { type: 'ready', index },
      { transfer: [index.bytes, index.entryOffsets] },
    )
  }).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'Pronunciation data initialization failed'
    self.postMessage({ type: 'error', message })
  })
}
