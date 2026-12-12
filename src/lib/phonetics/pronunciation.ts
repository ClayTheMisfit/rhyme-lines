import { LRUCache } from '@/lib/cache/lru'
import { countArpabetSyllables } from '@/lib/rhyme-db/cmuDict'
import {
  getPronunciationAssetEntry,
  getPronunciationDictionaryRevision,
  getPronunciationDictionaryStatus,
  type PronunciationAssetVariant,
  type PronunciationDictionaryStatus,
} from './pronunciationData'

export type PronunciationSource = 'override' | 'cmu' | 'heuristic' | 'none'
export type ResolvedPronunciationSource = 'override' | 'cmudict'

export type PronunciationVariant = Readonly<{
  id: string
  phones: readonly string[]
  syllables: number
  source: ResolvedPronunciationSource
}>

type PronunciationResolutionMetadata = Readonly<{
  token: string
  normalized: string
  dictionaryStatus: PronunciationDictionaryStatus
}>

export type PronunciationResolution =
  | (PronunciationResolutionMetadata & {
      status: 'known' | 'ambiguous'
      matchedLexeme: string
      variants: readonly PronunciationVariant[]
    })
  | (PronunciationResolutionMetadata & {
      status: 'unknown' | 'unavailable' | 'invalid'
      variants: readonly []
    })

export type Pronunciation = {
  word: string
  normalized: string
  phones: string[]
  syllables: number
  rhymeKey: string
  source: PronunciationSource
}

export type PronunciationData = Readonly<
  Omit<Pronunciation, 'word' | 'phones'> & { phones: readonly string[] }
>

const STRESS_DIGIT_REGEX = /\d/g
const VOWEL_PHONE_REGEX = /^[A-Z]{2}\d?$/
const MAX_TOKEN_LENGTH = 128
const S_CONTRACTIONS = new Set([
  "it's",
  "that's",
  "what's",
  "who's",
  "where's",
  "when's",
  "why's",
  "how's",
  "he's",
  "she's",
  "there's",
  "here's",
  "let's",
])

const OVERRIDE_PHONES: ReadonlyMap<string, readonly string[]> = new Map([
  ['height', ['HH', 'AY1', 'T']],
  ['resign', ['R', 'IH0', 'Z', 'AY1', 'N']],
  ['line', ['L', 'AY1', 'N']],
  ['tune', ['T', 'UW1', 'N']],
  ['yall', ['Y', 'AO1', 'L']],
])

type CachedPronunciation = PronunciationData

const EMPTY_PHONES: readonly string[] = Object.freeze([])
const INVALID_PRONUNCIATION_DATA: CachedPronunciation = Object.freeze({
  normalized: '',
  phones: EMPTY_PHONES,
  syllables: 0,
  rhymeKey: '',
  source: 'none',
})

const cache = new LRUCache<string, CachedPronunciation>(
  20_000,
  (value) => Math.max(1, value.normalized.length + value.phones.length + 4),
)
let cacheRevision = getPronunciationDictionaryRevision()

export function normalizeApostrophes(value: string): string {
  return value.replace(/[\u2018\u2019]/g, "'")
}

const basicNormalize = (token: string): string => {
  if (
    typeof token !== 'string' ||
    token.length > MAX_TOKEN_LENGTH ||
    /[^\x00-\x7f\u2018\u2019]/.test(token)
  ) {
    return ''
  }
  const normalized = normalizeApostrophes(
    token.trim().toLowerCase().replace(/^[^a-z'’‘]+|[^a-z'’‘]+$/g, ''),
  )
  if (!normalized || !/^[a-z]+(?:'[a-z]+)*'?$/i.test(normalized)) return ''
  return normalized
}

export function normalizeWord(token: string): string {
  return getPrimaryLookupCandidate(token)
}

function getPrimaryLookupCandidate(token: string): string {
  const normalized = basicNormalize(token)
  if (!normalized) return ''
  if (normalized.endsWith("'s") && normalized.length > 2 && !S_CONTRACTIONS.has(normalized)) {
    return normalized.slice(0, -2)
  }
  if (normalized.endsWith("s'") && normalized.length > 1) {
    return normalized.slice(0, -1)
  }
  return normalized
}

export function getLookupCandidates(token: string): string[] {
  const normalized = basicNormalize(token)
  if (!normalized) return []

  const candidates: string[] = []
  if (normalized.endsWith("'s") && normalized.length > 2 && !S_CONTRACTIONS.has(normalized)) {
    candidates.push(normalized.slice(0, -2), normalized)
  } else if (normalized.endsWith("s'") && normalized.length > 1) {
    candidates.push(normalized.slice(0, -1), normalized)
  } else {
    candidates.push(normalized)
    if (S_CONTRACTIONS.has(normalized)) candidates.push(normalized.replace(/'/g, ''))
  }
  if (normalized.includes("'")) {
    candidates.push(normalized.replace(/'/g, ''))
  }

  return [...new Set(candidates.filter(Boolean))]
}

const stripStress = (phone: string) => phone.replace(STRESS_DIGIT_REGEX, '')
const hasStress = (phone: string, stress: '1' | '2' | '0') => new RegExp(`${stress}$`).test(phone)
const isVowelPhone = (phone: string) => VOWEL_PHONE_REGEX.test(phone) && /[AEIOU]/.test(stripStress(phone))

export function computeRhymeKey(phones: readonly string[]): string {
  if (!phones.length) return ''

  const findLastStress = (stress: '1' | '2') => {
    for (let index = phones.length - 1; index >= 0; index -= 1) {
      const phone = phones[index]
      if (phone && isVowelPhone(phone) && hasStress(phone, stress)) return index
    }
    return -1
  }

  const primary = findLastStress('1')
  const secondary = findLastStress('2')

  let lastVowel = -1
  for (let index = phones.length - 1; index >= 0; index -= 1) {
    const phone = phones[index]
    if (phone && isVowelPhone(phone)) {
      lastVowel = index
      break
    }
  }

  const target = primary !== -1 ? primary : secondary !== -1 ? secondary : lastVowel
  if (target === -1) return ''

  const rawKey = phones
    .slice(target)
    .map((phone) => stripStress(phone))
    .join('-')

  return normalizeRhymeFamilyKey(rawKey)
}

const estimateSyllables = (word: string) => {
  const core = word.replace(/e\b/, '')
  const vowelGroups = core.match(/[aeiouy]+/g)
  return Math.max(1, vowelGroups?.length ?? 0)
}

const extractSpellingEnding = (word: string): string => {
  if (/[^aeiou]y$/i.test(word)) {
    if (!/[aeiou]/i.test(word.slice(0, -1))) return 'AY'
    const withContext = word.match(/[aeiou][^aeiou]*y$/i)
    if (withContext?.[0]) return withContext[0]
    return word.slice(-2) || word
  }

  const match = word.match(/[aeiou]+[^aeiou]*$/i)
  if (match?.[0]) return match[0]
  return word.slice(-3) || word
}

const computeSpellingRhymeKey = (normalized: string) => {
  const lowered = normalized.toLowerCase()
  const silentENormalized = normalized.replace(/e$/, '')
  const core = silentENormalized || normalized

  const familyRules: Array<[RegExp, string]> = [
    [/(ight)$/i, 'AY-T'],
    [/(ash)$/i, 'AE-SH'],
    [/(eep)$/i, 'IY-P'],
    [/(ow)$/i, 'OW'],
    [/(one|own)$/i, 'OW-N'],
    [/(yme|ime)$/i, 'AY-M'],
    [/(ag)$/i, 'AE-G'],
    [/(at)$/i, 'AE-T'],
  ]

  for (const [pattern, family] of familyRules) {
    if (pattern.test(lowered) || pattern.test(core)) return normalizeRhymeFamilyKey(family)
  }

  const ending = extractSpellingEnding(core.toLowerCase())
  return normalizeRhymeFamilyKey(ending || core || normalized)
}

function normalizeRhymeFamilyKey(rhymeKey: string): string {
  if (/^AY-(M|N)$/.test(rhymeKey)) return 'AY-NASAL'
  return rhymeKey
}

const toVariant = (
  lexeme: string,
  assetVariant: PronunciationAssetVariant,
  index: number,
): PronunciationVariant => {
  const [syllables, phonemeString] = assetVariant
  return Object.freeze({
    id: `cmudict:${lexeme}:${index + 1}`,
    phones: Object.freeze(phonemeString.split(' ')),
    syllables,
    source: 'cmudict' as const,
  })
}

const buildVariants = (lexeme: string, data: readonly PronunciationAssetVariant[] | undefined) => {
  const variants: PronunciationVariant[] = []
  const seen = new Set<string>()
  const override = OVERRIDE_PHONES.get(lexeme)

  if (override) {
    const phones = Object.freeze([...override])
    const key = phones.join(' ')
    seen.add(key)
    variants.push(Object.freeze({
      id: `override:${lexeme}`,
      phones,
      syllables: countArpabetSyllables(phones),
      source: 'override',
    }))
  }

  data?.forEach((variant, index) => {
    const phoneKey = variant[1]
    if (seen.has(phoneKey)) return
    seen.add(phoneKey)
    variants.push(toVariant(lexeme, variant, index))
  })

  return Object.freeze(variants)
}

export function resolvePronunciation(token: string): PronunciationResolution {
  const candidates = getLookupCandidates(token)
  const normalized = candidates[0] ?? ''
  const dictionaryStatus = getPronunciationDictionaryStatus()

  if (!normalized) {
    return { status: 'invalid', token, normalized: '', dictionaryStatus, variants: [] }
  }

  for (const candidate of candidates) {
    const override = OVERRIDE_PHONES.has(candidate)
    const data = dictionaryStatus === 'ready' ? getPronunciationAssetEntry(candidate) : undefined
    if (!override && !data) continue

    const variants = buildVariants(candidate, data)
    if (!variants.length) continue
    return {
      status: variants.length > 1 ? 'ambiguous' : 'known',
      token,
      normalized,
      matchedLexeme: candidate,
      dictionaryStatus,
      variants,
    }
  }

  if (dictionaryStatus !== 'ready') {
    return { status: 'unavailable', token, normalized, dictionaryStatus, variants: [] }
  }
  return { status: 'unknown', token, normalized, dictionaryStatus, variants: [] }
}

const ensureCacheRevision = () => {
  const revision = getPronunciationDictionaryRevision()
  if (revision !== cacheRevision) {
    cache.clear()
    cacheRevision = revision
  }
}

const invalidPronunciation = (word: string): Pronunciation => ({
  word,
  normalized: '',
  phones: [],
  syllables: 0,
  rhymeKey: '',
  source: 'none',
})

const toLegacyPronunciation = (
  normalized: string,
  variants: readonly PronunciationVariant[],
): CachedPronunciation => {
  const canonical = variants[0]
  if (!canonical) {
    return Object.freeze({
      normalized,
      phones: EMPTY_PHONES,
      syllables: 0,
      rhymeKey: '',
      source: 'heuristic',
    })
  }

  const rhymeKey = computeRhymeKey(canonical.phones)
  const syllables = variants.reduce(
    (minimum, variant) => Math.min(minimum, variant.syllables),
    canonical.syllables,
  )
  return Object.freeze({
    normalized,
    phones: canonical.phones,
    syllables,
    rhymeKey,
    source: canonical.source === 'override' ? 'override' : 'cmu',
  })
}

/**
 * Returns immutable cached pronunciation data for internal read-only consumers.
 * Ambiguous variants remain available through `resolvePronunciation`; this
 * adapter uses the first override or dictionary variant deterministically.
 */
export function getPronunciationData(token: string): PronunciationData {
  const cacheKey = basicNormalize(token)
  const primaryCandidate = getPrimaryLookupCandidate(token)
  if (!primaryCandidate) return INVALID_PRONUNCIATION_DATA

  ensureCacheRevision()
  const cached = cache.get(cacheKey)
  if (cached) return cached

  const resolution = resolvePronunciation(token)
  let value: CachedPronunciation

  if (resolution.status === 'known' || resolution.status === 'ambiguous') {
    value = toLegacyPronunciation(resolution.matchedLexeme, resolution.variants)
  } else {
    const normalized = resolution.normalized
    const syllables = estimateSyllables(normalized)
    value = Object.freeze({
      normalized,
      phones: EMPTY_PHONES,
      syllables,
      rhymeKey: computeSpellingRhymeKey(normalized),
      source: 'heuristic',
    })
  }

  cache.set(cacheKey, value)
  return value
}

/**
 * Synchronous compatibility adapter. Callers receive a mutable phone-array
 * copy, while internal read-only consumers can share the frozen cached data.
 */
export function getPronunciation(token: string): Pronunciation {
  const data = getPronunciationData(token)
  if (data.source === 'none') return invalidPronunciation(token)
  return { ...data, word: token, phones: [...data.phones] }
}

export const clearPronunciationCache = (): void => {
  cache.clear()
  cacheRevision = getPronunciationDictionaryRevision()
}

export const getPronunciationCacheStats = () => cache.stats()
