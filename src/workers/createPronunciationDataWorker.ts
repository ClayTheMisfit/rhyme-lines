export function createPronunciationDataWorker(): Worker {
  return new Worker(new URL('./pronunciationData.worker.ts', import.meta.url), { type: 'module' })
}
