import {
  ARPABET_CONSONANTS,
  ARPABET_VOWELS,
  countArpabetSyllables,
  isValidArpabetPhoneme,
  isValidArpabetSequence,
  parseCmuDictWithDiagnostics,
} from '@/lib/rhyme-db/cmuDict'

const fixtureLines = [
  ';;; CMUdict header comment',
  '',
  'READ R EH1 D',
  'read(2) R IY1 D',
  'read(3) R IY1 D # duplicate record',
  'good G UH1 D # inline metadata',
  'vowelless T R',
  'badstress K AE3 T',
  'invalid-lexeme K AE1 T',
  'malformed',
]

describe('CMUdict parser and ARPAbet validation', () => {
  it('preserves valid variants and stress while reporting malformed and duplicate records', () => {
    const parsed = parseCmuDictWithDiagnostics(fixtureLines.join('\n'))

    expect(parsed.entries).toEqual([
      { word: 'read', phonemes: ['R', 'EH1', 'D'] },
      { word: 'read', phonemes: ['R', 'IY1', 'D'] },
      { word: 'good', phonemes: ['G', 'UH1', 'D'] },
    ])
    expect(parsed.stats).toMatchObject({
      lines: 10,
      emptyLines: 1,
      commentLines: 1,
      inlineComments: 2,
      malformedEntries: 1,
      invalidLexemes: 1,
      invalidPronunciations: 2,
      duplicatePronunciations: 1,
      acceptedVariants: 3,
      uniqueLexemes: 2,
      alternateVariantEntries: 2,
    })
  })

  it('parses LF and CRLF input deterministically', () => {
    const lf = parseCmuDictWithDiagnostics(fixtureLines.join('\n'))
    const crlf = parseCmuDictWithDiagnostics(fixtureLines.join('\r\n'))

    expect(crlf.entries).toEqual(lf.entries)
    expect(crlf.stats).toEqual(lf.stats)
  })

  it('accepts standard vowels, consonants, and vowel stress markers only', () => {
    for (const vowel of ARPABET_VOWELS) {
      for (const stress of ['0', '1', '2']) {
        expect(isValidArpabetPhoneme(`${vowel}${stress}`)).toBe(true)
      }
    }
    for (const consonant of ARPABET_CONSONANTS) {
      expect(isValidArpabetPhoneme(consonant)).toBe(true)
      expect(isValidArpabetPhoneme(`${consonant}1`)).toBe(false)
    }
    expect(isValidArpabetPhoneme('AA3')).toBe(false)
    expect(isValidArpabetPhoneme('XYZ')).toBe(false)
    expect(isValidArpabetSequence(['T', 'R'])).toBe(false)
    expect(isValidArpabetSequence(['T', 'AA1', 'R'])).toBe(true)
    expect(countArpabetSyllables(['T', 'AH0', 'M', 'AY2'])).toBe(2)
  })
})
