/** @jest-environment node */

import fs from 'node:fs'
import path from 'node:path'
import {
  getPronunciationDictionaryStatus,
  initializePronunciationData,
  PRONUNCIATION_DATA_FILENAME,
} from '@/lib/phonetics/pronunciationData'

describe('pronunciation asset loading', () => {
  const originalLocation = Object.getOwnPropertyDescriptor(globalThis, 'location')
  let fetchSpy: jest.SpyInstance

  beforeAll(() => {
    Object.defineProperty(globalThis, 'location', {
      configurable: true,
      value: new URL('https://rhymelines.test/'),
    })
  })

  afterAll(() => {
    if (originalLocation) {
      Object.defineProperty(globalThis, 'location', originalLocation)
    } else {
      Reflect.deleteProperty(globalThis, 'location')
    }
  })

  beforeEach(() => {
    fetchSpy = jest.spyOn(globalThis, 'fetch')
  })

  afterEach(() => {
    fetchSpy.mockRestore()
  })

  it('deduplicates concurrent loading, exposes failure, and retries successfully', async () => {
    fetchSpy.mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
    await expect(initializePronunciationData()).rejects.toThrow(/503/)
    expect(getPronunciationDictionaryStatus()).toBe('failed')

    const assetPath = path.join(process.cwd(), 'public', 'rhyme-db', PRONUNCIATION_DATA_FILENAME)
    const assetBytes = fs.readFileSync(assetPath)
    let resolveResponse: ((response: Response) => void) | undefined
    const responsePromise = new Promise<Response>((resolve) => {
      resolveResponse = resolve
    })
    fetchSpy.mockReturnValueOnce(responsePromise)

    const first = initializePronunciationData()
    const second = initializePronunciationData()
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(fetchSpy.mock.calls[1]?.[0]).toBe(
      `https://rhymelines.test/rhyme-db/${PRONUNCIATION_DATA_FILENAME}?v=2`,
    )
    expect(getPronunciationDictionaryStatus()).toBe('loading')

    resolveResponse?.(new Response(assetBytes, { status: 200 }))
    await Promise.all([first, second])
    expect(getPronunciationDictionaryStatus()).toBe('ready')
  })
})
