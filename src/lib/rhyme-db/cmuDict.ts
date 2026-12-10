import { normalizeLexeme } from './normalizeLexeme'

export const ARPABET_VOWELS = [
  'AA',
  'AE',
  'AH',
  'AO',
  'AW',
  'AY',
  'EH',
  'ER',
  'EY',
  'IH',
  'IY',
  'OW',
  'OY',
  'UH',
  'UW',
] as const

export const ARPABET_CONSONANTS = [
  'B',
  'CH',
  'D',
  'DH',
  'F',
  'G',
  'HH',
  'JH',
  'K',
  'L',
  'M',
  'N',
  'NG',
  'P',
  'R',
  'S',
  'SH',
  'T',
  'TH',
  'V',
  'W',
  'Y',
  'Z',
  'ZH',
] as const

const VOWEL_SET = new Set<string>(ARPABET_VOWELS)
const CONSONANT_SET = new Set<string>(ARPABET_CONSONANTS)

export type ParsedEntry = {
  word: string
  phonemes: string[]
}

export type CmuDictParseStats = {
  lines: number
  emptyLines: number
  commentLines: number
  inlineComments: number
  malformedEntries: number
  invalidLexemes: number
  invalidPronunciations: number
  duplicatePronunciations: number
  acceptedVariants: number
  uniqueLexemes: number
  alternateVariantEntries: number
}

export type CmuDictParseResult = {
  entries: ParsedEntry[]
  stats: CmuDictParseStats
}

export const isVowelPhoneme = (phoneme: string): boolean => {
  const stress = phoneme.slice(-1)
  const base = /^[012]$/.test(stress) ? phoneme.slice(0, -1) : phoneme
  return VOWEL_SET.has(base)
}

export const isValidArpabetPhoneme = (phoneme: string): boolean => {
  if (/^[A-Z]{1,3}$/.test(phoneme)) {
    return CONSONANT_SET.has(phoneme)
  }
  const match = /^([A-Z]{2})([012])$/.exec(phoneme)
  return Boolean(match && VOWEL_SET.has(match[1]))
}

export const isValidArpabetSequence = (phonemes: readonly string[]): boolean =>
  phonemes.length > 0 &&
  phonemes.every(isValidArpabetPhoneme) &&
  phonemes.some(isVowelPhoneme)

export const countArpabetSyllables = (phonemes: readonly string[]): number =>
  phonemes.reduce((count, phoneme) => count + Number(isVowelPhoneme(phoneme)), 0)

export const parseCmuDictWithDiagnostics = (content: string): CmuDictParseResult => {
  const entries: ParsedEntry[] = []
  const seenPronunciations = new Set<string>()
  const lexemes = new Set<string>()
  const stats: CmuDictParseStats = {
    lines: 0,
    emptyLines: 0,
    commentLines: 0,
    inlineComments: 0,
    malformedEntries: 0,
    invalidLexemes: 0,
    invalidPronunciations: 0,
    duplicatePronunciations: 0,
    acceptedVariants: 0,
    uniqueLexemes: 0,
    alternateVariantEntries: 0,
  }

  for (const rawLine of content.split(/\r?\n/)) {
    stats.lines += 1
    const trimmed = rawLine.trim()
    if (!trimmed) {
      stats.emptyLines += 1
      continue
    }
    if (trimmed.startsWith(';;;') || trimmed.startsWith('#')) {
      stats.commentLines += 1
      continue
    }

    const commentIndex = trimmed.indexOf('#')
    if (commentIndex !== -1) {
      stats.inlineComments += 1
    }
    const line = (commentIndex === -1 ? trimmed : trimmed.slice(0, commentIndex)).trim()
    if (!line) {
      stats.commentLines += 1
      continue
    }

    const parts = line.split(/\s+/)
    if (parts.length < 2) {
      stats.malformedEntries += 1
      continue
    }

    const rawWord = parts[0]
    const word = normalizeLexeme(rawWord)
    if (!word) {
      stats.invalidLexemes += 1
      continue
    }
    if (!isValidArpabetSequence(parts.slice(1))) {
      stats.invalidPronunciations += 1
      continue
    }

    if (/\(\d+\)$/i.test(rawWord)) {
      stats.alternateVariantEntries += 1
    }

    const phonemes = parts.slice(1)
    const pronunciationId = `${word}\0${phonemes.join(' ')}`
    if (seenPronunciations.has(pronunciationId)) {
      stats.duplicatePronunciations += 1
      continue
    }

    seenPronunciations.add(pronunciationId)
    lexemes.add(word)
    entries.push({ word, phonemes })
  }

  stats.acceptedVariants = entries.length
  stats.uniqueLexemes = lexemes.size
  return { entries, stats }
}

export const parseCmuDict = (content: string): ParsedEntry[] =>
  parseCmuDictWithDiagnostics(content).entries
