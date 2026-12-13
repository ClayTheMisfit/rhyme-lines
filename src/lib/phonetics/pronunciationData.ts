import {
  countArpabetSyllables,
  isValidArpabetSequence,
  type ParsedEntry,
} from '@/lib/rhyme-db/cmuDict'
import { PRONUNCIATION_DATA_VERSION } from '@/lib/rhyme-db/version'

export const PRONUNCIATION_DATA_FILENAME = `pronunciations.v${PRONUNCIATION_DATA_VERSION}.txt`
export const MAX_PRONUNCIATION_ASSET_BYTES = 12 * 1024 * 1024
export const MAX_PRONUNCIATION_LEXEMES = 130_000
const MAX_VARIANTS_PER_LEXEME = 32
const MAX_PHONEMES_PER_VARIANT = 64
const HEADER = `RHYME-LINES-PRONUNCIATIONS\t${PRONUNCIATION_DATA_VERSION}\tcmudict\tdata/cmudict/cmudict.dict`

export type PronunciationAssetVariant = readonly [syllables: number, phones: string]
export type PronunciationAssetEntry = readonly [lexeme: string, variants: readonly PronunciationAssetVariant[]]
export type PronunciationDataPayload = Readonly<{
  version: typeof PRONUNCIATION_DATA_VERSION
  source: Readonly<{ name: 'cmudict'; path: 'data/cmudict/cmudict.dict' }>
  entries: readonly PronunciationAssetEntry[]
}>
export type PronunciationDataValidation = Readonly<{
  version: typeof PRONUNCIATION_DATA_VERSION
  lexemeCount: number
  variantCount: number
}>
export type PronunciationDataIndexTransfer = Readonly<{
  version: typeof PRONUNCIATION_DATA_VERSION
  bytes: ArrayBuffer
  entryOffsets: ArrayBuffer
  entryCount: number
}>
export type PronunciationDataWorkerFactory = () => Worker
export type PronunciationDictionaryStatus = 'uninitialized' | 'loading' | 'ready' | 'failed'

type PronunciationDictionaryIndex = Readonly<{
  bytes: Uint8Array
  entryOffsets: Uint32Array
  entryCount: number
}>

let dictionaryStatus: PronunciationDictionaryStatus = 'uninitialized'
let pronunciationIndex: PronunciationDictionaryIndex | null = null
let dictionaryRevision = 0
let loadPromise: Promise<void> | null = null

const setPronunciationIndex = (index: PronunciationDictionaryIndex): void => {
  pronunciationIndex = index
  dictionaryStatus = 'ready'
  dictionaryRevision += 1
  loadPromise = null
}

export const buildPronunciationDataAsset = (
  entries: readonly ParsedEntry[],
): PronunciationDataPayload => {
  const variantsByLexeme = new Map<string, Map<string, number>>()
  for (const entry of entries) {
    const phones = entry.phonemes.join(' ')
    const variants = variantsByLexeme.get(entry.word) ?? new Map<string, number>()
    variants.set(phones, countArpabetSyllables(entry.phonemes))
    variantsByLexeme.set(entry.word, variants)
  }

  const lexemes = [...variantsByLexeme.keys()].sort()
  const assetEntries = lexemes.map((lexeme): PronunciationAssetEntry => {
    const variants = variantsByLexeme.get(lexeme)
    if (!variants) throw new Error(`Missing pronunciation variants for ${lexeme}`)
    return [
      lexeme,
      [...variants.entries()].map(([phones, syllables]) => [syllables, phones] as const),
    ]
  })

  return {
    version: PRONUNCIATION_DATA_VERSION,
    source: { name: 'cmudict', path: 'data/cmudict/cmudict.dict' },
    entries: assetEntries,
  }
}

export const serializePronunciationDataAsset = (payload: PronunciationDataPayload): string => {
  if (payload.version !== PRONUNCIATION_DATA_VERSION) {
    throw new Error(`Invalid pronunciation data version; expected v${PRONUNCIATION_DATA_VERSION}`)
  }
  if (payload.source.name !== 'cmudict' || payload.source.path !== 'data/cmudict/cmudict.dict') {
    throw new Error('Invalid pronunciation data source')
  }

  const lines = payload.entries.map(([lexeme, variants]) => {
    if (!/^[a-z]+(?:'[a-z]+)*$/.test(lexeme) || !variants.length || variants.length > MAX_VARIANTS_PER_LEXEME) {
      throw new Error(`Invalid pronunciation lexeme entry: ${lexeme}`)
    }
    return `${lexeme}\t${variants.flatMap(([syllables, phones]) => [syllables, phones]).join('\t')}`
  })
  return `${HEADER}\n${lines.join('\n')}\n`
}

const toAssetBytes = (value: unknown): Uint8Array => {
  if (value instanceof Uint8Array) return value
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  if (typeof value === 'string') {
    const bytes = new Uint8Array(value.length)
    for (let index = 0; index < value.length; index += 1) {
      bytes[index] = Math.min(value.charCodeAt(index), 0xff)
    }
    return bytes
  }
  throw new Error('Pronunciation data must be ASCII asset bytes or text')
}

const decodeAscii = (bytes: Uint8Array, start: number, end: number): string => {
  let value = ''
  for (let index = start; index < end; index += 1) {
    value += String.fromCharCode(bytes[index] ?? 0)
  }
  return value
}

const parsePronunciationAsset = (value: unknown): {
  index: PronunciationDictionaryIndex
  validation: PronunciationDataValidation
} => {
  const bytes = toAssetBytes(value)
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_PRONUNCIATION_ASSET_BYTES) {
    throw new Error('Pronunciation data asset has unsupported size')
  }
  if (bytes[bytes.byteLength - 1] !== 10 || bytes.some((byte) => byte > 0x7f || byte === 13)) {
    throw new Error('Pronunciation data asset must be newline-terminated ASCII text')
  }

  let headerEnd = 0
  while (headerEnd < bytes.length && bytes[headerEnd] !== 10) headerEnd += 1
  if (decodeAscii(bytes, 0, headerEnd) !== HEADER) {
    throw new Error(`Invalid pronunciation data header; expected v${PRONUNCIATION_DATA_VERSION}`)
  }

  const entryOffsets = new Uint32Array(MAX_PRONUNCIATION_LEXEMES + 1)
  let previousLexeme = ''
  let entryCount = 0
  let variantCount = 0
  let lineStart = headerEnd + 1

  while (lineStart < bytes.length) {
    let lineEnd = lineStart
    while (lineEnd < bytes.length && bytes[lineEnd] !== 10) lineEnd += 1
    if (lineEnd === lineStart || entryCount >= MAX_PRONUNCIATION_LEXEMES) {
      throw new Error('Invalid pronunciation data record count or empty entry')
    }

    let lexemeEnd = lineStart
    while (lexemeEnd < lineEnd && bytes[lexemeEnd] !== 9) lexemeEnd += 1
    if (lexemeEnd === lineEnd) throw new Error('Pronunciation data entry has no variants')
    const lexeme = decodeAscii(bytes, lineStart, lexemeEnd)
    if (
      lexeme.length > 64 ||
      !/^[a-z]+(?:'[a-z]+)*$/.test(lexeme) ||
      lexeme <= previousLexeme
    ) {
      throw new Error(`Invalid or unordered pronunciation lexeme: ${lexeme}`)
    }

    const fields = decodeAscii(bytes, lexemeEnd + 1, lineEnd).split('\t')
    if (!fields.length || fields.length % 2 !== 0 || fields.length > MAX_VARIANTS_PER_LEXEME * 2) {
      throw new Error(`Invalid pronunciation variants for ${lexeme}`)
    }
    const seenVariants = new Set<string>()
    for (let index = 0; index < fields.length; index += 2) {
      const syllablesText = fields[index]
      const phonesText = fields[index + 1]
      if (
        !syllablesText ||
        !/^\d+$/.test(syllablesText) ||
        !phonesText ||
        phonesText.length > 512
      ) {
        throw new Error(`Invalid pronunciation variant for ${lexeme}`)
      }
      const syllables = Number(syllablesText)
      const phones = phonesText.split(' ')
      if (
        syllables < 1 ||
        syllables > MAX_PHONEMES_PER_VARIANT ||
        phones.length > MAX_PHONEMES_PER_VARIANT ||
        countArpabetSyllables(phones) !== syllables ||
        !isValidArpabetSequence(phones)
      ) {
        throw new Error(`Invalid ARPAbet sequence for ${lexeme}`)
      }
      if (seenVariants.has(phonesText)) {
        throw new Error(`Duplicate pronunciation variant for ${lexeme}`)
      }
      seenVariants.add(phonesText)
      variantCount += 1
    }

    entryOffsets[entryCount] = lineStart
    entryCount += 1
    previousLexeme = lexeme
    lineStart = lineEnd + 1
  }

  if (!entryCount || lineStart !== bytes.length) {
    throw new Error('Pronunciation data asset has an invalid final record')
  }
  entryOffsets[entryCount] = bytes.length
  const compactEntryOffsets = entryOffsets.slice(0, entryCount + 1)
  return {
    index: { bytes, entryOffsets: compactEntryOffsets, entryCount },
    validation: { version: PRONUNCIATION_DATA_VERSION, lexemeCount: entryCount, variantCount },
  }
}

export const validatePronunciationDataAsset = (value: unknown): PronunciationDataValidation =>
  parsePronunciationAsset(value).validation

export const installPronunciationData = (value: unknown): void => {
  const parsed = parsePronunciationAsset(value)
  setPronunciationIndex({
    ...parsed.index,
    bytes: parsed.index.bytes.slice(),
  })
}

export const exportPronunciationDataIndex = (): PronunciationDataIndexTransfer => {
  if (!pronunciationIndex) throw new Error('Pronunciation data is not initialized')

  const { bytes, entryOffsets, entryCount } = pronunciationIndex
  const transferredBytes = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(transferredBytes).set(bytes)
  const transferredOffsets = new ArrayBuffer((entryCount + 1) * Uint32Array.BYTES_PER_ELEMENT)
  new Uint32Array(transferredOffsets).set(entryOffsets.subarray(0, entryCount + 1))
  return {
    version: PRONUNCIATION_DATA_VERSION,
    bytes: transferredBytes,
    entryOffsets: transferredOffsets,
    entryCount,
  }
}

export const installTransferredPronunciationData = (value: PronunciationDataIndexTransfer): void => {
  if (
    value.version !== PRONUNCIATION_DATA_VERSION ||
    !Number.isInteger(value.entryCount) ||
    value.entryCount < 1 ||
    value.entryCount > MAX_PRONUNCIATION_LEXEMES ||
    value.bytes.byteLength === 0 ||
    value.bytes.byteLength > MAX_PRONUNCIATION_ASSET_BYTES ||
    value.entryOffsets.byteLength !== (value.entryCount + 1) * Uint32Array.BYTES_PER_ELEMENT
  ) {
    throw new Error('Transferred pronunciation index has invalid bounds')
  }

  const bytes = new Uint8Array(value.bytes)
  const entryOffsets = new Uint32Array(value.entryOffsets)
  let headerEnd = 0
  while (headerEnd < bytes.length && bytes[headerEnd] !== 10) headerEnd += 1
  if (
    decodeAscii(bytes, 0, headerEnd) !== HEADER ||
    entryOffsets[0] !== headerEnd + 1 ||
    entryOffsets[value.entryCount] !== bytes.byteLength
  ) {
    throw new Error('Transferred pronunciation index has an invalid header or boundary')
  }
  for (let index = 1; index <= value.entryCount; index += 1) {
    const previousOffset = entryOffsets[index - 1]
    const offset = entryOffsets[index]
    if (
      previousOffset === undefined ||
      offset === undefined ||
      offset <= previousOffset ||
      offset > bytes.byteLength
    ) {
      throw new Error('Transferred pronunciation index offsets are invalid')
    }
  }

  setPronunciationIndex({
    bytes: bytes.slice(),
    entryOffsets: entryOffsets.slice(),
    entryCount: value.entryCount,
  })
}

export const getPronunciationDictionaryStatus = (): PronunciationDictionaryStatus => dictionaryStatus

export const getPronunciationDictionaryRevision = (): number => dictionaryRevision

export const getPronunciationDictionaryMemoryStats = () => pronunciationIndex
  ? {
      assetBytes: pronunciationIndex.bytes.byteLength,
      lexemeIndexBytes: pronunciationIndex.entryOffsets.byteLength,
      lexemeCount: pronunciationIndex.entryCount,
    }
  : null

export const getPronunciationAssetEntry = (
  lexeme: string,
): readonly PronunciationAssetVariant[] | undefined => {
  if (!pronunciationIndex) return undefined

  const { bytes, entryOffsets, entryCount } = pronunciationIndex
  let low = 0
  let high = entryCount - 1
  while (low <= high) {
    const middle = Math.floor((low + high) / 2)
    const start = entryOffsets[middle]
    const next = entryOffsets[middle + 1]
    if (start === undefined || next === undefined) return undefined
    const lineEnd = next - 1
    let lexemeEnd = start
    while (lexemeEnd < lineEnd && bytes[lexemeEnd] !== 9) lexemeEnd += 1
    const candidate = decodeAscii(bytes, start, lexemeEnd)
    if (candidate === lexeme) {
      const fields = decodeAscii(bytes, lexemeEnd + 1, lineEnd).split('\t')
      const variants: PronunciationAssetVariant[] = []
      for (let index = 0; index < fields.length; index += 2) {
        const syllables = Number(fields[index])
        const phones = fields[index + 1]
        if (phones === undefined) return undefined
        variants.push(Object.freeze([syllables, phones]))
      }
      return Object.freeze(variants)
    }
    if (candidate < lexeme) low = middle + 1
    else high = middle - 1
  }
  return undefined
}

export const initializePronunciationData = (
  url?: string,
  createWorker?: PronunciationDataWorkerFactory,
): Promise<void> => {
  if (dictionaryStatus === 'ready') return Promise.resolve()
  if (loadPromise) return loadPromise

  dictionaryStatus = 'loading'
  loadPromise = (async () => {
    try {
      if (typeof fetch !== 'function' || typeof location === 'undefined') {
        throw new Error('Pronunciation data can only be loaded in a browser or worker')
      }
      const assetUrl =
        url ?? new URL(`/rhyme-db/${PRONUNCIATION_DATA_FILENAME}?v=${PRONUNCIATION_DATA_VERSION}`, location.origin).toString()
      if (typeof window !== 'undefined' && typeof Worker !== 'undefined' && createWorker) {
        await new Promise<void>((resolve, reject) => {
          let worker: Worker
          try {
            worker = createWorker()
          } catch (error) {
            reject(error)
            return
          }

          const finish = (): void => {
            worker.terminate()
          }
          worker.onmessage = (event: MessageEvent<
            | { type: 'ready'; index: PronunciationDataIndexTransfer }
            | { type: 'error'; message: string }
          >) => {
            const message = event.data
            try {
              if (!message || (message.type !== 'ready' && message.type !== 'error')) {
                throw new Error('Pronunciation data worker returned an invalid response')
              }
              if (message.type === 'error') throw new Error(message.message)
              installTransferredPronunciationData(message.index)
              finish()
              resolve()
            } catch (error) {
              finish()
              reject(error)
            }
          }
          worker.onerror = (event: ErrorEvent): void => {
            finish()
            reject(new Error(event.message || 'Pronunciation data worker failed'))
          }
          worker.onmessageerror = (): void => {
            finish()
            reject(new Error('Pronunciation data worker returned an unreadable response'))
          }
          try {
            worker.postMessage({ type: 'load', url: assetUrl })
          } catch (error) {
            finish()
            reject(error)
          }
        })
        return
      }

      const response = await fetch(assetUrl, { cache: 'force-cache' })
      if (!response.ok) {
        throw new Error(`Pronunciation data request failed (${response.status} ${response.statusText})`)
      }

      const contentLength = Number(response.headers.get('content-length'))
      if (Number.isFinite(contentLength) && contentLength > MAX_PRONUNCIATION_ASSET_BYTES) {
        throw new Error('Pronunciation data asset exceeds the supported size limit')
      }
      const bytes = await response.arrayBuffer()
      if (bytes.byteLength > MAX_PRONUNCIATION_ASSET_BYTES) {
        throw new Error('Pronunciation data asset exceeds the supported size limit')
      }
      const parsed = parsePronunciationAsset(bytes)
      setPronunciationIndex(parsed.index)
    } catch (error) {
      dictionaryStatus = 'failed'
      loadPromise = null
      throw error
    }
  })()

  return loadPromise
}
