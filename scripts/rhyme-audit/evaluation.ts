import type { RhymeDbV1, RhymeIndex } from '@/lib/rhyme-db/buildRhymeDb'
import { classifyIndexedRhymeQuality, type RhymeQuality } from '@/lib/rhyme/rhymeQuality'
import { normalizeToken } from '@/lib/rhyme-db/normalizeToken'
import {
  getPronunciation,
  resolvePronunciation,
  type PronunciationResolution,
} from '@/lib/phonetics/pronunciation'
import { getPronunciationAssetEntry } from '@/lib/phonetics/pronunciationData'
import { getRhymesForToken, type RhymeDbRuntime } from '@/lib/rhyme-db/queryRhymes'
import { buildRhymeDecorations } from '@/lib/rhyme/rhymeDecorations'

export type ExpectedRelationship = RhymeQuality | 'none'
export type FixtureStatus = 'scorable' | 'ambiguous' | 'unsupported'
export type SuggestionQueryEligibility = 'eligible' | 'self-candidate' | 'trivial-inflection'
export type RhymeFixture = {
  id: string
  category: string
  left: string
  right: string
  expectedRelationship: ExpectedRelationship
  status: FixtureStatus
  pronunciationAssumption?: string
  suggestionQueryEligibility?: Exclude<SuggestionQueryEligibility, 'eligible'>
}

export type EvaluationCorpus = {
  corpusVersion: string
  policy: string
  fixtures: RhymeFixture[]
  scenarios?: Array<{ id: string; category: string; text: string; status: string; modes?: string[] }>
}

export type RelationshipOutcome =
  | { status: 'classified'; quality: ExpectedRelationship }
  | { status: 'invalid-input'; side: 'target' | 'candidate' | 'both' }
  | { status: 'unknown-target' }
  | { status: 'unknown-candidate' }
  | { status: 'unknown-both' }
  | { status: 'unknown-pronunciation'; side: 'target' | 'candidate' | 'both' }

export type PronunciationEvidence = {
  status: PronunciationResolution['status']
  normalized: string
  matchedLexeme: string | null
  dictionaryWordListPresent: boolean | null
  variants: Array<{
    id: string
    phones: string[]
    syllables: number
    source: 'cmudict' | 'override'
  }>
}

export type EvaluationRow = {
  id: string
  category: string
  expectedRelationship: ExpectedRelationship
  fixtureStatus: FixtureStatus
  pronunciationAssumption?: string
  highlight: {
    normalized: [string, string]
    source: [string, string]
    rhymeKeys: [string, string]
    pronunciations: [PronunciationEvidence, PronunciationEvidence]
    outcome: RelationshipOutcome
    decorationFamilyFormed: boolean | null
  }
  suggestion: {
    normalized: [string, string]
    dictionaryKnown: [boolean, boolean]
    outcome: RelationshipOutcome
    queryEligibility: SuggestionQueryEligibility
    localQueryCandidateFound: boolean | null
    uiDisplay: 'not-measured'
  }
}

type RuntimeKeys = {
  perfect: string[][]
  perfect2: string[][]
  vowel: string[][]
  coda: string[][]
}

const keysByWordId = (index: RhymeIndex, wordCount: number) => {
  const keys = Array.from({ length: wordCount }, () => [] as string[])
  index.keys.forEach((key, keyIndex) => {
    const start = index.offsets[keyIndex] ?? 0
    const end = index.offsets[keyIndex + 1] ?? start
    for (let postingIndex = start; postingIndex < end; postingIndex += 1) {
      const wordId = index.wordIds[postingIndex]
      if (wordId !== undefined) keys[wordId]?.push(key)
    }
  })
  return keys
}

export const buildAuditRuntime = (db: RhymeDbV1) => {
  const keys: RuntimeKeys = {
    perfect: keysByWordId(db.indexes.perfect, db.words.length),
    perfect2: db.indexes.perfect2
      ? keysByWordId(db.indexes.perfect2, db.words.length)
      : Array.from({ length: db.words.length }, () => []),
    vowel: keysByWordId(db.indexes.vowel, db.words.length),
    coda: keysByWordId(db.indexes.coda, db.words.length),
  }
  const wordToId = new Map(db.words.map((word, id) => [word.toLowerCase(), id]))
  const queryDb = {
    ...db,
    runtime: {
      perfectKeysByWordId: keys.perfect,
      perfect2KeysByWordId: keys.perfect2,
      vowelKeysByWordId: keys.vowel,
      codaKeysByWordId: keys.coda,
    },
    runtimeLookups: { wordToId },
  } satisfies RhymeDbRuntime
  return { keys, wordToId, queryDb }
}

export const validateEvaluationCorpus = (input: unknown): EvaluationCorpus => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Rhyme corpus must be an object')
  }
  const corpus = input as Partial<EvaluationCorpus>
  if (typeof corpus.corpusVersion !== 'string' || typeof corpus.policy !== 'string' ||
      !Array.isArray(corpus.fixtures)) {
    throw new Error('Rhyme corpus must include corpusVersion, policy, and fixtures')
  }
  const ids = new Set<string>()
  for (const fixture of corpus.fixtures) {
    if (!fixture || typeof fixture !== 'object' ||
        typeof fixture.id !== 'string' || !fixture.id ||
        typeof fixture.category !== 'string' || typeof fixture.left !== 'string' ||
        typeof fixture.right !== 'string' ||
        !['perfect', 'near', 'slant', 'none'].includes(fixture.expectedRelationship) ||
        !['scorable', 'ambiguous', 'unsupported'].includes(fixture.status) ||
        (fixture.suggestionQueryEligibility !== undefined &&
          !['self-candidate', 'trivial-inflection'].includes(fixture.suggestionQueryEligibility))) {
      throw new Error('Rhyme corpus contains an invalid pair fixture')
    }
    if (ids.has(fixture.id)) throw new Error(`Duplicate rhyme fixture ID: ${fixture.id}`)
    ids.add(fixture.id)
  }
  if (corpus.scenarios !== undefined) {
    if (!Array.isArray(corpus.scenarios)) throw new Error('Rhyme corpus scenarios must be an array')
    for (const scenario of corpus.scenarios) {
      if (!scenario || typeof scenario !== 'object' ||
          typeof scenario.id !== 'string' || !scenario.id ||
          typeof scenario.category !== 'string' || typeof scenario.text !== 'string' ||
          typeof scenario.status !== 'string') {
        throw new Error('Rhyme corpus contains an invalid editor scenario')
      }
      if (ids.has(scenario.id)) throw new Error(`Duplicate rhyme fixture ID: ${scenario.id}`)
      ids.add(scenario.id)
    }
  }
  return corpus as EvaluationCorpus
}

const invalidOutcome = (leftValid: boolean, rightValid: boolean): RelationshipOutcome | null => {
  if (leftValid && rightValid) return null
  if (!leftValid && !rightValid) return { status: 'invalid-input', side: 'both' }
  return { status: 'invalid-input', side: leftValid ? 'candidate' : 'target' }
}

export const classifySuggestionPair = (
  left: string,
  right: string,
  db: RhymeDbV1,
  runtime = buildAuditRuntime(db),
) => {
  const normalized: [string, string] = [normalizeToken(left), normalizeToken(right)]
  const ids = normalized.map((word) => runtime.wordToId.get(word)) as [number | undefined, number | undefined]
  const dictionaryKnown: [boolean, boolean] = [ids[0] !== undefined, ids[1] !== undefined]
  const invalid = invalidOutcome(Boolean(normalized[0]), Boolean(normalized[1]))
  if (invalid) return { normalized, dictionaryKnown, outcome: invalid }

  if (ids[0] === undefined || ids[1] === undefined) {
    const status = ids[0] === undefined && ids[1] === undefined
      ? 'unknown-both'
      : ids[0] === undefined
        ? 'unknown-target'
        : 'unknown-candidate'
    return { normalized, dictionaryKnown, outcome: { status } as RelationshipOutcome }
  }

  const targetKeys = {
    perfectKeys: runtime.keys.perfect[ids[0]] ?? [],
    vowelKeys: runtime.keys.vowel[ids[0]] ?? [],
    codaKeys: runtime.keys.coda[ids[0]] ?? [],
  }
  const candidateKeys = {
    perfectKeys: runtime.keys.perfect[ids[1]] ?? [],
    vowelKeys: runtime.keys.vowel[ids[1]] ?? [],
    codaKeys: runtime.keys.coda[ids[1]] ?? [],
  }
  const targetHasPronunciation = targetKeys.perfectKeys.length + targetKeys.vowelKeys.length + targetKeys.codaKeys.length > 0
  const candidateHasPronunciation =
    candidateKeys.perfectKeys.length + candidateKeys.vowelKeys.length + candidateKeys.codaKeys.length > 0

  if (!targetHasPronunciation || !candidateHasPronunciation) {
    const side = !targetHasPronunciation && !candidateHasPronunciation
      ? 'both'
      : !targetHasPronunciation
        ? 'target'
        : 'candidate'
    return {
      normalized,
      dictionaryKnown,
      outcome: { status: 'unknown-pronunciation', side } as RelationshipOutcome,
    }
  }

  return {
    normalized,
    dictionaryKnown,
    outcome: {
      status: 'classified',
      quality: classifyIndexedRhymeQuality(targetKeys, candidateKeys) ?? 'none',
    } as RelationshipOutcome,
  }
}

const getPronunciationEvidence = (token: string): PronunciationEvidence => {
  const resolution = resolvePronunciation(token)
  const matchedLexeme = 'matchedLexeme' in resolution ? resolution.matchedLexeme : null
  const dictionaryWordListPresent = resolution.dictionaryStatus !== 'ready'
    ? null
    : matchedLexeme
      ? getPronunciationAssetEntry(matchedLexeme) !== undefined
      : false

  return {
    status: resolution.status,
    normalized: resolution.normalized,
    matchedLexeme,
    dictionaryWordListPresent,
    variants: resolution.variants.map(({ id, phones, syllables, source }) => ({
      id,
      phones: [...phones],
      syllables,
      source,
    })),
  }
}

export const classifyHighlightPair = (left: string, right: string) => {
  const pronunciations = [
    getPronunciationEvidence(left),
    getPronunciationEvidence(right),
  ] as [PronunciationEvidence, PronunciationEvidence]
  const leftPronunciation = getPronunciation(left)
  const rightPronunciation = getPronunciation(right)
  const normalized: [string, string] = [leftPronunciation.normalized, rightPronunciation.normalized]
  const invalid = invalidOutcome(Boolean(normalized[0]), Boolean(normalized[1]))
  const hasKeys = Boolean(leftPronunciation.rhymeKey && rightPronunciation.rhymeKey)
  const outcome = invalid ?? (hasKeys
    ? {
        status: 'classified' as const,
        quality: leftPronunciation.rhymeKey === rightPronunciation.rhymeKey ? 'perfect' as const : 'none' as const,
      }
    : { status: 'unknown-pronunciation' as const, side: 'both' as const })
  const snapshot = buildRhymeDecorations(
    [
      { id: 'audit-left', text: left },
      { id: 'audit-right', text: right },
    ],
    [],
    { showInternalRhymes: true, highlightStopwords: true },
  )
  const leftFamilies = new Set(
    (snapshot.tokensByLine.get('audit-left') ?? [])
      .map((token) => token.familyId)
      .filter((familyId): familyId is number => familyId !== undefined),
  )
  const decorationFamilyFormed = Boolean(
    (snapshot.tokensByLine.get('audit-right') ?? [])
      .some((token) => token.familyId !== undefined && leftFamilies.has(token.familyId)),
  )
  return {
    normalized,
    source: [leftPronunciation.source, rightPronunciation.source] as [string, string],
    rhymeKeys: [leftPronunciation.rhymeKey, rightPronunciation.rhymeKey] as [string, string],
    pronunciations,
    outcome,
    decorationFamilyFormed: outcome.status === 'invalid-input' ? null : decorationFamilyFormed,
  }
}

export const evaluateCorpus = (
  corpus: EvaluationCorpus,
  db: RhymeDbV1,
  runtime = buildAuditRuntime(db),
) => corpus.fixtures.map((fixture): EvaluationRow => {
  const highlight = classifyHighlightPair(fixture.left, fixture.right)
  const suggestion = classifySuggestionPair(fixture.left, fixture.right, db, runtime)
  const queryEligibility = fixture.suggestionQueryEligibility ?? 'eligible'
  let localQueryCandidateFound: boolean | null = null
  if (fixture.status === 'scorable' && queryEligibility === 'eligible' &&
      suggestion.outcome.status === 'classified') {
    const candidate = suggestion.normalized[1]
    const target = suggestion.normalized[0]
    localQueryCandidateFound = (['perfect', 'near', 'slant'] as const).some((mode) =>
      getRhymesForToken(runtime.queryDb, target, mode, Number.MAX_SAFE_INTEGER).words
        .some((word) => normalizeToken(word) === candidate),
    )
  }
  return {
    id: fixture.id,
    category: fixture.category,
    expectedRelationship: fixture.expectedRelationship,
    fixtureStatus: fixture.status,
    pronunciationAssumption: fixture.pronunciationAssumption,
    highlight,
    suggestion: { ...suggestion, queryEligibility, localQueryCandidateFound, uiDisplay: 'not-measured' },
  }
})

type Confusion = { tp: number; fp: number; fn: number; tn: number }
const newConfusion = (): Confusion => ({ tp: 0, fp: 0, fn: 0, tn: 0 })
const isPositive = (quality: ExpectedRelationship) => quality !== 'none'
const ratio = (numerator: number, denominator: number) => denominator ? numerator / denominator : 0

export const summarizeConfusion = (counts: Confusion) => {
  const precision = ratio(counts.tp, counts.tp + counts.fp)
  const recall = ratio(counts.tp, counts.tp + counts.fn)
  return {
    ...counts,
    precision,
    recall,
    f1: precision + recall ? 2 * precision * recall / (precision + recall) : 0,
    accuracy: ratio(counts.tp + counts.tn, counts.tp + counts.fp + counts.fn + counts.tn),
    denominator: counts.tp + counts.fp + counts.fn + counts.tn,
  }
}

const addBinaryObservation = (counts: Confusion, expected: boolean, actual: boolean) => {
  if (expected && actual) counts.tp += 1
  else if (!expected && actual) counts.fp += 1
  else if (expected && !actual) counts.fn += 1
  else counts.tn += 1
}

const outcomeOf = (row: EvaluationRow, engine: 'highlight' | 'suggestion') =>
  engine === 'highlight' ? row.highlight.outcome : row.suggestion.outcome

const normalizedOf = (row: EvaluationRow, engine: 'highlight' | 'suggestion') =>
  engine === 'highlight' ? row.highlight.normalized : row.suggestion.normalized

const summarizePronunciationCoverage = (fixtures: RhymeFixture[], rows: EvaluationRow[]) => {
  const summarizeScope = (scopedRows: EvaluationRow[]) => {
    const records = scopedRows.flatMap((row) => row.highlight.pronunciations)
    const normalized = records.filter(({ normalized }) => normalized)
    const unique = new Map<string, boolean | null>()
    for (const pronunciation of normalized) {
      const current = unique.get(pronunciation.normalized)
      const present = pronunciation.dictionaryWordListPresent
      if (present === true || !unique.has(pronunciation.normalized)) {
        unique.set(pronunciation.normalized, present)
      } else if (present === false && current === null) {
        unique.set(pronunciation.normalized, false)
      }
    }

    const dictionaryOccurrences = normalized.filter(
      ({ dictionaryWordListPresent }) => dictionaryWordListPresent !== null,
    )
    const dictionaryUnique = [...unique.values()].filter((value) => value !== null)
    const foundOccurrences = dictionaryOccurrences.filter(
      ({ dictionaryWordListPresent }) => dictionaryWordListPresent === true,
    ).length
    const foundUnique = [...unique.values()].filter((value) => value === true).length
    const usableOccurrences = normalized.filter(({ variants }) => variants.length > 0)
    const usableUnique = new Set(usableOccurrences.map(({ normalized }) => normalized)).size

    return {
      totalTokenOccurrences: records.length,
      normalizedWordOccurrences: normalized.length,
      uniqueNormalizedWords: unique.size,
      dictionaryWordList: {
        evaluatedWordOccurrences: dictionaryOccurrences.length,
        foundWordOccurrences: foundOccurrences,
        wordOccurrenceCoverage: ratio(foundOccurrences, dictionaryOccurrences.length),
        evaluatedUniqueWords: dictionaryUnique.length,
        foundUniqueWords: foundUnique,
        uniqueWordCoverage: ratio(foundUnique, dictionaryUnique.length),
      },
      usablePronunciation: {
        wordOccurrences: usableOccurrences.length,
        wordOccurrenceCoverage: ratio(usableOccurrences.length, normalized.length),
        uniqueWords: usableUnique,
        uniqueWordCoverage: ratio(usableUnique, unique.size),
      },
    }
  }

  const allRecords = rows.flatMap((row) => row.highlight.pronunciations)
  const resolutionStatusOccurrences: Record<string, number> = {}
  const pronunciationVariantSourceCounts: Record<string, number> = {}
  for (const pronunciation of allRecords) {
    resolutionStatusOccurrences[pronunciation.status] =
      (resolutionStatusOccurrences[pronunciation.status] ?? 0) + 1
    for (const variant of pronunciation.variants) {
      pronunciationVariantSourceCounts[variant.source] =
        (pronunciationVariantSourceCounts[variant.source] ?? 0) + 1
    }
  }

  const scorableRows = rows.filter((_, index) => fixtures[index]?.status === 'scorable')
  return {
    allFixtures: summarizeScope(rows),
    eligibleScorablePairs: summarizeScope(scorableRows),
    resolutionStatusOccurrences,
    pronunciationVariantSourceCounts,
    note: 'Coverage is measured against this curated corpus, not the English language. Eligible scorable pairs retain Section 01 fixture eligibility; dictionary presence, usable variants, and compatibility classification are separate measures.',
  }
}

export const collectEngineMetrics = (fixtures: RhymeFixture[], rows: EvaluationRow[], engine: 'highlight' | 'suggestion') => {
  const scorable = fixtures.flatMap((fixture, index) =>
    fixture.status === 'scorable' && rows[index] ? [rows[index]] : [],
  )
  const conditional = newConfusion()
  const endToEnd = newConfusion()
  const unknownStatusCounts: Record<string, number> = {}
  const tierStats: Record<string, { evaluated: number; exactMatches: number }> = {}
  const wordOccurrences: Array<{ normalized: string; known: boolean }> = []
  const sources: Record<string, number> = {}
  let classified = 0
  let positiveUnknown = 0
  let negativeUnknown = 0
  let agreementEvaluated = 0
  let heuristicOccurrences = 0
  const queryExcludedFixtureCounts: Record<string, number> = {}

  for (const row of scorable) {
    const outcome = outcomeOf(row, engine)
    const normalized = normalizedOf(row, engine)
    const expectedPositive = isPositive(row.expectedRelationship)
    const known = outcome.status === 'classified'

    for (let index = 0; index < normalized.length; index += 1) {
      if (!normalized[index]) continue
      const dictionaryKnown = engine === 'suggestion'
        ? row.suggestion.dictionaryKnown[index]
        : row.highlight.source[index] !== 'heuristic'
      wordOccurrences.push({ normalized: normalized[index], known: dictionaryKnown })
      if (engine === 'highlight') {
        const source = row.highlight.source[index]
        sources[source] = (sources[source] ?? 0) + 1
        if (source === 'heuristic') heuristicOccurrences += 1
      }
    }

    const endToEndPrediction = engine === 'highlight'
      ? row.highlight.decorationFamilyFormed
      : row.suggestion.localQueryCandidateFound
    if (known) {
      classified += 1
      const quality = (outcome as Extract<RelationshipOutcome, { status: 'classified' }>).quality
      addBinaryObservation(conditional, expectedPositive, quality !== 'none')
      const stats = tierStats[row.expectedRelationship] ?? { evaluated: 0, exactMatches: 0 }
      stats.evaluated += 1
      if (quality === row.expectedRelationship) stats.exactMatches += 1
      tierStats[row.expectedRelationship] = stats
    }

    if (engine === 'suggestion' && row.suggestion.queryEligibility !== 'eligible') {
      const reason = row.suggestion.queryEligibility
      queryExcludedFixtureCounts[reason] = (queryExcludedFixtureCounts[reason] ?? 0) + 1
      continue
    }

    if (endToEndPrediction !== null) {
      addBinaryObservation(endToEnd, expectedPositive, endToEndPrediction)
    } else {
      unknownStatusCounts[outcome.status] = (unknownStatusCounts[outcome.status] ?? 0) + 1
      if (expectedPositive) {
        positiveUnknown += 1
        endToEnd.fn += 1
      } else {
        negativeUnknown += 1
      }
    }
  }

  if (engine === 'suggestion') {
    for (const row of scorable) {
      if (row.highlight.outcome.status !== 'classified' || row.suggestion.outcome.status !== 'classified') continue
      agreementEvaluated += 1
    }
  }

  const uniqueWords = new Map<string, boolean>()
  wordOccurrences.forEach(({ normalized, known }) => {
    uniqueWords.set(normalized, known || uniqueWords.get(normalized) === true)
  })
  const coveredOccurrences = wordOccurrences.filter((word) => word.known).length
  const coveredUnique = [...uniqueWords.values()].filter(Boolean).length
  const totalOccurrences = wordOccurrences.length
  const dictionaryWordTotal = engine === 'suggestion' ? uniqueWords.size : null
  const highlightingCoverage = engine === 'highlight'
    ? summarizePronunciationCoverage(fixtures, rows).eligibleScorablePairs
    : null

  const totalFixtureStatuses = {
    total: fixtures.length,
    eligible: fixtures.length,
    scorable: fixtures.filter((fixture) => fixture.status === 'scorable').length,
    ambiguous: fixtures.filter((fixture) => fixture.status === 'ambiguous').length,
    unsupported: fixtures.filter((fixture) => fixture.status === 'unsupported').length,
  }

  return {
    fixtureCounts: totalFixtureStatuses,
    classifierConditionalOnPronunciation: {
      scorableAndClassified: classified,
      confusion: summarizeConfusion(conditional),
      exactTierByExpectedQuality: Object.fromEntries(
        Object.entries(tierStats).map(([tier, stats]) => [
          tier,
          { ...stats, accuracy: ratio(stats.exactMatches, stats.evaluated) },
        ]),
      ),
    },
    endToEndDetection: {
      confusion: summarizeConfusion(endToEnd),
      unknownStatusCounts,
      positiveExpectedWithUnavailablePronunciation: positiveUnknown,
      negativeExpectedWithUnavailablePronunciation: negativeUnknown,
      negativeUnavailableExcludedFromConfusion: true,
      excludedFromQueryByReason: engine === 'suggestion' ? queryExcludedFixtureCounts : undefined,
      note: engine === 'suggestion'
        ? 'Measures the local query through lexical filters with a Number.MAX_SAFE_INTEGER result limit; production candidate-generation guardrails still apply, before UI truncation/rendering.'
        : 'Measures decoration family formation with internal rhymes and stopwords enabled; user settings and browser overlay geometry are not measured.',
    },
    dictionaryCoverage: {
      uniqueNormalizedWords: dictionaryWordTotal ?? highlightingCoverage?.uniqueNormalizedWords ?? null,
      uniqueWordsEvaluated: engine === 'suggestion'
        ? uniqueWords.size
        : highlightingCoverage?.dictionaryWordList.evaluatedUniqueWords ?? null,
      uniqueWordsFound: engine === 'suggestion'
        ? coveredUnique
        : highlightingCoverage?.dictionaryWordList.foundUniqueWords ?? null,
      uniqueWordCoverage: engine === 'suggestion'
        ? ratio(coveredUnique, uniqueWords.size)
        : highlightingCoverage?.dictionaryWordList.uniqueWordCoverage ?? null,
      wordOccurrences: totalOccurrences,
      wordOccurrencesEvaluated: engine === 'suggestion'
        ? totalOccurrences
        : highlightingCoverage?.dictionaryWordList.evaluatedWordOccurrences ?? null,
      wordOccurrencesFound: engine === 'suggestion'
        ? coveredOccurrences
        : highlightingCoverage?.dictionaryWordList.foundWordOccurrences ?? null,
      wordOccurrenceCoverage: engine === 'suggestion'
        ? ratio(coveredOccurrences, totalOccurrences)
        : highlightingCoverage?.dictionaryWordList.wordOccurrenceCoverage ?? null,
      usablePronunciation: highlightingCoverage?.usablePronunciation ?? null,
      note: engine === 'highlight'
        ? 'Dictionary presence refers to a generated lexeme with validated pronunciation data; usable pronunciation may also come from an explicit override. Unavailable dictionary state is excluded from coverage denominators.'
        : 'Found means the normalized token is present in the generated rhyme DB word list, not that it has usable pronunciation indexes.',
    },
    pronunciationSources: engine === 'highlight' ? {
      occurrenceCounts: sources,
      totalOccurrences,
      heuristicFallbackOccurrences: heuristicOccurrences,
      heuristicFallbackFrequency: ratio(heuristicOccurrences, totalOccurrences),
    } : undefined,
    classificationAgreement: engine === 'suggestion' ? {
      compared: agreementEvaluated,
      count: scorable.filter((row) =>
        row.highlight.outcome.status === 'classified' &&
        row.suggestion.outcome.status === 'classified' &&
        ((row.highlight.outcome.quality !== 'none') === (row.suggestion.outcome.quality !== 'none')),
      ).length,
      rate: ratio(
        scorable.filter((row) =>
          row.highlight.outcome.status === 'classified' &&
          row.suggestion.outcome.status === 'classified' &&
          ((row.highlight.outcome.quality !== 'none') === (row.suggestion.outcome.quality !== 'none')),
        ).length,
        agreementEvaluated,
      ),
      note: 'Binary classifier agreement only; ranking, truncation, and final UI display are not measured.',
    } : undefined,
  }
}

export const buildEvaluationReport = (
  corpus: EvaluationCorpus,
  db: RhymeDbV1,
  commitSha: string,
  nodeVersion: string,
) => {
  const rows = evaluateCorpus(corpus, db)
  const reportFixtures = rows
  const highlight = collectEngineMetrics(corpus.fixtures, reportFixtures, 'highlight')
  const suggestion = collectEngineMetrics(corpus.fixtures, reportFixtures, 'suggestion')
  const agreementRows = reportFixtures.filter((row) =>
    row.fixtureStatus === 'scorable' &&
    row.highlight.outcome.status === 'classified' &&
    row.suggestion.outcome.status === 'classified',
  )
  const agreementCount = agreementRows.filter((row) =>
    (row.highlight.outcome.quality !== 'none') === (row.suggestion.outcome.quality !== 'none'),
  ).length

  return {
    reportVersion: '2.1.0',
    corpusVersion: corpus.corpusVersion,
    generatedAt: new Date().toISOString(),
    commitSha,
    nodeVersion,
    methodology: {
      positiveTiers: ['perfect', 'near', 'slant'],
      zeroDenominators: 'Ratios with zero denominators are reported as 0; denominators are included.',
      unknownHandling: 'Unknown dictionary entries and missing pronunciation indexes are not classifier rejections. Positive expected cases with unavailable pronunciation count as end-to-end false negatives; negative expected cases with unavailable pronunciation are reported separately and excluded from confusion counts.',
      exactTier: 'Reported separately from binary detection; approximate/near/slant does not count as an exact perfect match.',
      suggestionNormalization: 'Uses production normalizeToken before local dictionary lookup, matching queryRhymes.ts.',
      highlightNormalization: 'Uses production getPronunciation and its own normalization path, which differs from suggestion normalization.',
      pronunciationProvenance: 'Per-word resolver evidence retains every valid ARPAbet variant and source. Coverage separates dictionary word-list presence, usable pronunciation variants, and compatibility classification.',
      display: 'Local query membership uses a Number.MAX_SAFE_INTEGER result limit but remains subject to production candidate-generation guardrails. UI truncation, provider merge, rendering, and overlay geometry are not measured.',
    },
    corpusCounts: {
      total: corpus.fixtures.length,
      scenarios: corpus.scenarios?.length ?? 0,
      scorable: corpus.fixtures.filter((fixture) => fixture.status === 'scorable').length,
      ambiguous: corpus.fixtures.filter((fixture) => fixture.status === 'ambiguous').length,
      unsupported: corpus.fixtures.filter((fixture) => fixture.status === 'unsupported').length,
      invalidInput: reportFixtures.filter((row) =>
        row.highlight.outcome.status === 'invalid-input' || row.suggestion.outcome.status === 'invalid-input',
      ).length,
    },
    engines: { highlighting: highlight, suggestionClassifier: suggestion },
    pronunciationCoverage: summarizePronunciationCoverage(corpus.fixtures, reportFixtures),
    agreement: {
      evaluatedPairs: agreementRows.length,
      binaryMatches: agreementCount,
      rate: ratio(agreementCount, agreementRows.length),
    },
    fixtures: reportFixtures,
  }
}
