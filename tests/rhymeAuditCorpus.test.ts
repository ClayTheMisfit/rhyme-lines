import fs from 'node:fs'
import path from 'node:path'
import type { RhymeDbV1, RhymeIndex } from '@/lib/rhyme-db/buildRhymeDb'
import {
  buildEvaluationReport,
  classifyHighlightPair,
  classifySuggestionPair,
  summarizeConfusion,
  validateEvaluationCorpus,
  type RhymeFixture,
} from '../scripts/rhyme-audit/evaluation'
import {
  buildRhymeDecorations,
  computeRhymeFamilies,
  shouldRenderRhymeToken,
} from '@/lib/rhyme/rhymeDecorations'
import {
  BENCHMARK_SIZES,
  collectBenchmarkIdentities,
  createBenchmarkDocument,
} from '../scripts/rhyme-audit/benchmark'
import { getPronunciation } from '@/lib/phonetics/pronunciation'
import {
  installPronunciationData,
  PRONUNCIATION_DATA_FILENAME,
} from '@/lib/phonetics/pronunciationData'

const corpusPath = path.join(process.cwd(), 'scripts/rhyme-audit-corpus.json')
const rawCorpus: unknown = JSON.parse(fs.readFileSync(corpusPath, 'utf8'))
const corpus = validateEvaluationCorpus(rawCorpus)

const makeIndex = (postings: Record<string, number[]>): RhymeIndex => {
  const keys = Object.keys(postings).sort()
  const offsets = [0]
  const wordIds: number[] = []
  for (const key of keys) {
    wordIds.push(...(postings[key] ?? []))
    offsets.push(wordIds.length)
  }
  return { keys, offsets, wordIds }
}

const makeDb = (): RhymeDbV1 => {
  const words = ['bat', 'cat', 'dog', 'blank', "can't", "it's", 'its']
  return {
    version: 2,
    generatedAt: new Date(0).toISOString(),
    source: { name: 'cmudict', path: 'fixture' },
    words,
    syllables: words.map(() => 1),
    freqByWordId: words.map(() => 1),
    isCommonByWordId: words.map(() => 1),
    indexes: {
      perfect: makeIndex({ 'AE-T': [0, 1], 'UW-G': [2], 'IH-T-S': [4, 5, 6] }),
      vowel: makeIndex({ AE: [0, 1], IH: [4, 5, 6], UW: [2] }),
      coda: makeIndex({ G: [2], S: [4, 5, 6], T: [0, 1] }),
    },
  }
}

describe('rhyme audit corpus and evaluator', () => {
  it('validates fixture schema, unique IDs, ambiguity, and unsupported scenarios', () => {
    expect(corpus.corpusVersion).toBe('2.0.0')
    expect(new Set(corpus.fixtures.map((fixture) => fixture.id)).size).toBe(corpus.fixtures.length)
    expect(new Set(corpus.scenarios?.map((scenario) => scenario.id)).size).toBe(corpus.scenarios?.length)
    expect(corpus.fixtures.some((fixture) => fixture.status === 'ambiguous')).toBe(true)
    expect(corpus.fixtures.some((fixture) => fixture.status === 'unsupported')).toBe(true)
    expect(() => validateEvaluationCorpus({
      corpusVersion: 'bad',
      policy: 'test',
      fixtures: [{ ...corpus.fixtures[0], id: 'duplicate' }, { ...corpus.fixtures[1], id: 'duplicate' }],
    })).toThrow('Duplicate rhyme fixture ID')
    expect(() => validateEvaluationCorpus({
      corpusVersion: 'test',
      policy: 'test',
      fixtures: [{ ...corpus.fixtures[0], suggestionQueryEligibility: 'unknown' }],
    })).toThrow('invalid pair fixture')
  })

  it('uses the production suggestion normalizer for punctuation and case, without inventing curly-apostrophe equivalence', () => {
    const db = makeDb()
    expect(classifySuggestionPair('  CAT! ', 'bat', db).outcome).toEqual({
      status: 'classified',
      quality: 'perfect',
    })
    expect(classifySuggestionPair("it's", 'ITS', db).outcome).toEqual({
      status: 'classified',
      quality: 'perfect',
    })
    expect(classifySuggestionPair("can't", "can't", db).outcome.status).toBe('classified')
    expect(classifySuggestionPair('night’s', 'bat', db).outcome.status).toBe('unknown-target')
    expect(classifySuggestionPair('mother-in-law', 'cat', db).outcome.status).toBe('unknown-target')
    expect(classifySuggestionPair("goin'", 'cat', db).normalized[0]).toBe('goin')
    expect(classifySuggestionPair('  ', 'cat', db).outcome).toEqual({
      status: 'invalid-input',
      side: 'target',
    })
  })

  it('uses highlighting pronunciation normalization independently from suggestion normalization', () => {
    expect(classifyHighlightPair('HEIGHT.', 'height').outcome.status).toBe('classified')
    expect(classifyHighlightPair('night’s', 'night').normalized[0]).toBe('night')
    expect(getPronunciation('y’all').rhymeKey).toBe(getPronunciation('yall').rhymeKey)
    expect(classifySuggestionPair('y’all', 'yall', makeDb()).outcome.status).toBe('unknown-both')
  })

  it('distinguishes unknown words, missing pronunciation data, and classified non-rhymes', () => {
    const db = makeDb()
    expect(classifySuggestionPair('missing', 'cat', db).outcome.status).toBe('unknown-target')
    expect(classifySuggestionPair('cat', 'missing', db).outcome.status).toBe('unknown-candidate')
    expect(classifySuggestionPair('missing-a', 'missing-b', db).outcome.status).toBe('unknown-both')
    expect(classifySuggestionPair('blank', 'cat', db).outcome).toEqual({
      status: 'unknown-pronunciation',
      side: 'target',
    })
    expect(classifySuggestionPair('cat', 'dog', db).outcome).toEqual({
      status: 'classified',
      quality: 'none',
    })
  })

  it('calculates conditional and end-to-end metrics without counting unknowns as true negatives', () => {
    const db = makeDb()
    const fixtures: RhymeFixture[] = [
      { id: 'known-rhyme', category: 'test', left: 'cat', right: 'bat', expectedRelationship: 'perfect', status: 'scorable' },
      { id: 'known-nonrhyme', category: 'test', left: 'cat', right: 'dog', expectedRelationship: 'none', status: 'scorable' },
      { id: 'unknown-rhyme', category: 'test', left: 'cat', right: 'missing', expectedRelationship: 'perfect', status: 'scorable' },
      { id: 'unknown-negative', category: 'test', left: 'missing', right: 'dog', expectedRelationship: 'none', status: 'scorable' },
      {
        id: 'self-candidate',
        category: 'test',
        left: 'cat',
        right: 'cat',
        expectedRelationship: 'perfect',
        status: 'scorable',
        suggestionQueryEligibility: 'self-candidate',
      },
    ]
    const report = buildEvaluationReport({ corpusVersion: 'test', policy: 'test', fixtures }, db, 'test-sha', 'test-node')
    const metrics = report.engines.suggestionClassifier

    expect(metrics.classifierConditionalOnPronunciation.confusion).toMatchObject({
      tp: 2,
      fp: 0,
      fn: 0,
      tn: 1,
      denominator: 3,
      accuracy: 1,
    })
    expect(metrics.endToEndDetection.confusion).toMatchObject({
      tp: 1,
      fp: 0,
      fn: 1,
      tn: 1,
      denominator: 3,
    })
    expect(metrics.endToEndDetection.negativeUnavailableExcludedFromConfusion).toBe(true)
    expect(metrics.dictionaryCoverage).toMatchObject({
      uniqueNormalizedWords: 4,
      uniqueWordsFound: 3,
      wordOccurrences: 10,
      wordOccurrencesFound: 8,
    })
    expect(report.fixtures.find((fixture) => fixture.id === 'known-rhyme')?.suggestion.localQueryCandidateFound).toBe(true)
    expect(report.fixtures.find((fixture) => fixture.id === 'self-candidate')?.suggestion).toMatchObject({
      queryEligibility: 'self-candidate',
      localQueryCandidateFound: null,
    })
    expect(metrics.endToEndDetection.confusion.denominator).toBe(3)
    expect(metrics.endToEndDetection.excludedFromQueryByReason).toEqual({ 'self-candidate': 1 })
  })

  it('reports exact quality-tier accuracy separately from binary detection', () => {
    const db = makeDb()
    const fixtures: RhymeFixture[] = [
      { id: 'near-label', category: 'test', left: 'cat', right: 'bat', expectedRelationship: 'near', status: 'scorable' },
    ]
    const report = buildEvaluationReport({ corpusVersion: 'test', policy: 'test', fixtures }, db, 'test-sha', 'test-node')
    const metrics = report.engines.suggestionClassifier.classifierConditionalOnPronunciation

    expect(metrics.confusion.tp).toBe(1)
    expect(metrics.exactTierByExpectedQuality.near).toEqual({
      evaluated: 1,
      exactMatches: 0,
      accuracy: 0,
    })
  })

  it('handles zero denominators explicitly', () => {
    expect(summarizeConfusion({ tp: 0, fp: 0, fn: 0, tn: 0 })).toEqual({
      tp: 0,
      fp: 0,
      fn: 0,
      tn: 0,
      precision: 0,
      recall: 0,
      f1: 0,
      accuracy: 0,
      denominator: 0,
    })
  })

  it('reports real dictionary variants and separates pronunciation coverage from classification', () => {
    const pronunciationPath = path.join(
      process.cwd(),
      'public',
      'rhyme-db',
      PRONUNCIATION_DATA_FILENAME,
    )
    installPronunciationData(Uint8Array.from(fs.readFileSync(pronunciationPath)))
    const report = buildEvaluationReport({
      corpusVersion: 'test',
      policy: 'test',
      fixtures: [{
        id: 'through-blue',
        category: 'integration',
        left: 'through',
        right: 'blue',
        expectedRelationship: 'perfect',
        status: 'scorable',
      }],
    }, makeDb(), 'test-sha', 'test-node')

    expect(report.reportVersion).toBe('2.1.0')
    expect(report.fixtures[0]?.highlight.pronunciations.map(({ matchedLexeme, variants }) => ({
      matchedLexeme,
      phones: variants[0]?.phones,
      source: variants[0]?.source,
    }))).toEqual([
      { matchedLexeme: 'through', phones: ['TH', 'R', 'UW1'], source: 'cmudict' },
      { matchedLexeme: 'blue', phones: ['B', 'L', 'UW1'], source: 'cmudict' },
    ])
    expect(report.pronunciationCoverage.eligibleScorablePairs).toMatchObject({
      normalizedWordOccurrences: 2,
      uniqueNormalizedWords: 2,
      dictionaryWordList: {
        evaluatedWordOccurrences: 2,
        foundWordOccurrences: 2,
        evaluatedUniqueWords: 2,
        foundUniqueWords: 2,
      },
      usablePronunciation: {
        wordOccurrences: 2,
        uniqueWords: 2,
      },
    })
  })

  it('keeps existing rhyme-key family and family-zero rendering contracts', () => {
    const result = buildRhymeDecorations(
      [{ id: 'line-0', text: 'cat bat hat' }],
      [],
      { showInternalRhymes: true, highlightStopwords: false },
    )
    expect(new Set((result.tokensByLine.get('line-0') ?? []).map((token) => token.familyId)).size).toBe(1)
    expect(computeRhymeFamilies([
      { id: 'one', rhymeKey: 'AE-T' },
      { id: 'two', rhymeKey: 'AE-T' },
    ]).familyIdByTokenId.get('one')).toBe(0)
    expect(shouldRenderRhymeToken({ familyId: 0, isEndWord: true }, 'off', null)).toBe(false)
    expect(shouldRenderRhymeToken({ familyId: 0, isEndWord: true }, 'all', null)).toBe(true)
  })
})

describe('rhyme benchmark fixtures', () => {
  it.each(BENCHMARK_SIZES)('creates %i-word documents with unique deterministic line and token IDs', (size) => {
    for (const vocabularyType of ['repeated', 'diverse'] as const) {
      const first = createBenchmarkDocument(size, vocabularyType)
      const second = createBenchmarkDocument(size, vocabularyType)
      expect(second).toEqual(first)
      expect(collectBenchmarkIdentities(first)).toEqual({
        lineCount: size,
        wordCount: size,
        uniqueLineIds: size,
        uniqueTokenIds: size,
        tokenCount: size,
      })
    }
  })

  it('rejects invalid benchmark sizes instead of silently constructing a partial document', () => {
    expect(() => createBenchmarkDocument(0, 'repeated')).toThrow('positive integer')
    expect(() => createBenchmarkDocument(1.5, 'diverse')).toThrow('positive integer')
  })
})
