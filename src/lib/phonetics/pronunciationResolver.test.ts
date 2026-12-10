/** @jest-environment node */

import {
  getPronunciation,
  getLookupCandidates,
  resolvePronunciation,
  computeRhymeKey,
} from '@/lib/phonetics/pronunciation'
import {
  getPronunciationDictionaryStatus,
  installPronunciationData,
  serializePronunciationDataAsset,
  type PronunciationDataPayload,
} from '@/lib/phonetics/pronunciationData'
import { countSyllables } from '@/lib/nlp/syllables'

const syntheticAsset = {
  version: 2,
  source: { name: 'cmudict', path: 'data/cmudict/cmudict.dict' },
  entries: [
    ['testword', [[2, 'T EH1 S T W ER0 D'], [2, 'B EH1 S T W ER0 D']]],
    ['zintavex', [[2, 'Z IH1 N T AH0 V K']]],
  ],
} as const satisfies PronunciationDataPayload

describe('pronunciation resolution states and caching', () => {
  it('distinguishes unavailable, invalid, known, and unknown tokens and invalidates derived caches', () => {
    expect(getPronunciationDictionaryStatus()).toBe('uninitialized')
    expect(resolvePronunciation('zintavex').status).toBe('unavailable')
    expect(resolvePronunciation('💡').status).toBe('invalid')
    expect(getPronunciation('zintavex').source).toBe('heuristic')
    expect(getPronunciation('zintavex').syllables).toBe(3)
    expect(countSyllables('zintavex')).toBe(3)

    installPronunciationData(serializePronunciationDataAsset(syntheticAsset))

    const known = resolvePronunciation('ZINTAVEX!')
    expect(known.status).toBe('known')
    if (known.status !== 'known') throw new Error('Expected dictionary pronunciation')
    expect(known.token).toBe('ZINTAVEX!')
    expect(known.normalized).toBe('zintavex')
    expect(known.matchedLexeme).toBe('zintavex')
    expect(known.variants[0]?.phones).toEqual(['Z', 'IH1', 'N', 'T', 'AH0', 'V', 'K'])
    expect(known.variants[0]?.syllables).toBe(2)
    expect(known.variants[0]?.source).toBe('cmudict')
    expect(getPronunciation('zintavex').source).toBe('cmu')
    expect(getPronunciation('zintavex').syllables).toBe(2)
    expect(countSyllables('zintavex')).toBe(2)

    expect(resolvePronunciation('blorple').status).toBe('unknown')
    expect(getPronunciation('blorple').source).toBe('heuristic')
    expect(getPronunciation('💡').source).toBe('none')
    expect(getPronunciation('💡').rhymeKey).toBe('')
    expect(getPronunciation('💡').syllables).toBe(0)
  })

  it('normalizes punctuation and apostrophes without changing raw tokens', () => {
    expect(resolvePronunciation('  NIGHT’S!  ').normalized).toBe('night')
    expect(resolvePronunciation("dogs'").normalized).toBe('dogs')
    expect(getLookupCandidates("we're")).toContain('were')
    expect(getLookupCandidates("y’all")).toContain('yall')
    expect(getLookupCandidates('HEIGHT.')[0]).toBe('height')
    expect(getLookupCandidates('night-time')).toEqual([])
    expect(getLookupCandidates('café')).toEqual([])
    expect(getLookupCandidates('123')).toEqual([])
    expect(getLookupCandidates('')).toEqual([])
  })

  it('exposes immutable pronunciation variants and cloned legacy phone arrays', () => {
    const resolution = resolvePronunciation('zintavex')
    expect(resolution.status).toBe('known')
    if (resolution.status !== 'known') throw new Error('Expected dictionary pronunciation')

    expect(Object.isFrozen(resolution.variants)).toBe(true)
    expect(Object.isFrozen(resolution.variants[0]?.phones)).toBe(true)
    expect(() => (resolution.variants[0]?.phones as string[]).push('ZZ')).toThrow()

    const legacy = getPronunciation('zintavex')
    legacy.phones.push('ZZ')
    expect(getPronunciation('zintavex').phones).toEqual(['Z', 'IH1', 'N', 'T', 'AH0', 'V', 'K'])
  })

  it('keeps a legacy key when every ambiguous variant has the same compatibility key', () => {
    installPronunciationData(serializePronunciationDataAsset(syntheticAsset))

    const resolution = resolvePronunciation('testword')
    expect(resolution.status).toBe('ambiguous')
    if (resolution.status !== 'ambiguous') throw new Error('Expected ambiguous pronunciation')
    expect(getPronunciation('testword').rhymeKey).toBe(
      computeRhymeKey(resolution.variants[0]!.phones),
    )
    expect(resolution.variants.map(({ phones }) => computeRhymeKey(phones))).toEqual([
      'EH-S-T-W-ER-D',
      'EH-S-T-W-ER-D',
    ])
  })

  it('owns installed asset bytes so callers cannot mutate the shared index', () => {
    const bytes = Uint8Array.from(Buffer.from(serializePronunciationDataAsset(syntheticAsset)))
    installPronunciationData(bytes)
    bytes.fill(0)

    const resolution = resolvePronunciation('zintavex')
    expect(resolution.status).toBe('known')
    if (resolution.status !== 'known') throw new Error('Expected retained pronunciation data')
    expect(resolution.variants[0]?.phones).toEqual(['Z', 'IH1', 'N', 'T', 'AH0', 'V', 'K'])
  })
})
