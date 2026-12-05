# Section 01 — Existing Rhyme System Audit

## Audit scope

This document records the repository implementation at starting commit `fae358e95a971c04e7373554acaea97e465b9b6e`. It is descriptive only: no production rhyme behavior was changed.
Section 01's final deliverable inventory contains exactly 16 files: 9 documentation/baseline artifacts, 6 evaluation/corpus/benchmark infrastructure files, and 1 automated test.

## Reproduction environment

- Base branch: `main`
- Audit branch: `feature/rhyme-highlighting-audit`
- Node: `v24.22.3`
- Next.js: `16.4.6`
- React: `19.1.0`
- Package manager: npm
- Existing relevant unit tests passed before and after adding audit coverage.

## Highlighting pipeline

```mermaid
flowchart TD
  A[Editor text state] --> B[Debounced line inputs]
  B --> C[buildRhymeDecorations]
  C --> D[tokenizeLine]
  D --> E[getPronunciation]
  E --> F[Limited override / CMU subset / spelling heuristic]
  F --> G[rhymeKey]
  G --> H[Stopword and mode eligibility]
  H --> I[computeRhymeFamilies]
  I --> J[Sequential family IDs by identical rhymeKey]
  J --> K[resolveActiveRhymeFamilyId]
  J --> L[useRhymeDecorationOverlay]
  L --> M[Range getClientRects]
  M --> N[RhymeDecorationOverlay]
  N --> O[Family style map and underlines]
```

### 1. Text state and debouncing

- `src/components/Editor.tsx`
- `lineInputs` is converted to a debounce before decoration work.
- `RHYME_DECORATION_DEBOUNCE_MS` controls the delay.
- The debounced snapshot is memoized with highlight mode, stopword, and internal-rhyme settings.

### 2. Tokenization

- `src/lib/analysis/tokenize.ts: tokenizeLine`
- Uses a sticky word regex plus grouped time and numeric token handling.
- Punctuation is excluded from word token ranges.
- It does not produce multiple-word rhyme phrases.

### 3. Pronunciation

- `src/lib/phonetics/pronunciation.ts: getPronunciation`
- Lookup cache: `LRUCache` with 10,000 entries.
- Sources:
  - `override`: five explicit words.
  - `cmu`: eleven explicitly hardcoded words.
  - `heuristic`: spelling-derived key and estimated syllables.
- No runtime CMUdict asset is used by highlighting.

Normalization:
- Trims, lowercases, and strips punctuation edges.
- Curly apostrophes become ASCII apostrophes.
- Possessive and contraction candidates are tried against lookup maps.
- Unknown words receive a spelling ending or broad family rule.

### 4. Rhyme key generation

- `computeRhymeKey` finds the last primary stress, then secondary stress, then last vowel.
- The key contains the stressed/last vowel through the end, with stress digits stripped.
- `normalizeRhymeFamilyKey` also collapses `AY-M` and `AY-N` to `AY-NASAL`.
- Spelling fallback has hardcoded families for `ight`, `ash`, `eep`, `ow`, `one/own`, `yme/ime`, `ag`, and `at`.

### 5. Family construction

- `src/lib/rhyme/rhymeDecorations.ts: computeRhymeFamilies`
- Tokens are grouped only when they share the exact same `rhymeKey`.
- `MIN_FAMILY_SIZE` is `2`.
- The first family receives ID `0`; later IDs are sequential.
- Repeated identical words count as a family; transitive chaining is not used.
- Stopword filtering, internal-rhyme eligibility, and section boundaries affect whether a token is eligible.

### 6. Active-family resolution

- `resolveActiveRhymeFamilyId` resolves caret containment, exact edges, nearest left token, line start, and line end.
- Its behavior is deterministic from the decoration snapshot and caret offset.

### 7. Rendering

- `src/hooks/useRhymeDecorationOverlay.ts`
- `Range.getClientRects()` measures only viewport-visible lines and family-qualified tokens.
- The hook schedules measurement through `requestAnimationFrame`.
- `src/components/editor/RhymeDecorationOverlay.tsx` applies highlighting mode and family styling.
- `familyId === 0` is valid because eligibility checks use `undefined`, not falsiness.
- Wrapping is supported through all returned client rectangles.
- Resize, line geometry, and viewport changes trigger remeasurement.

## Suggestion pipeline

The suggestion system is independent of the highlighting pronunciation module:

```mermaid
flowchart TD
  A[Caret or line-last target] --> B[normalizeToken]
  B --> C[Rhyme worker client]
  C --> D[Load public CMU-based rhyme DB]
  D --> E[Build runtime perfect/vowel/coda indexes]
  E --> F[Candidate posting lists]
  F --> G[classifyIndexedRhymeQuality]
  G --> H[Lexical, stopword, syllable, variant filters]
  H --> I[Frequency/quality ranking]
  I --> J[Suggestion panel]
  C -. online fallback .-> K[Aggregation providers]
```

Key files:

- `src/lib/rhyme-db/useRhymeSuggestions.ts`
- `src/lib/rhyme-db/queryRhymes.ts`
- `src/lib/rhyme/rhymeQuality.ts`
- `src/lib/rhyme-db/arpabetFeatures.ts`
- `src/lib/rhyme-db/buildRhymeDb.ts`
- `src/lib/rhyme-db/normalizeToken.ts`
- `src/workers/rhymeWorker.ts`
- `src/lib/rhyme/providers/datamuse.ts`
- `src/lib/rhyme/providers/rhymebrain.ts`

The local suggestion database is built from `data/cmudict/cmudict.dict` into `public/rhyme-db/rhyme-db.v2.json`. It has a runtime perfect-rhyme index plus vowel and coda indexes. The suggestion classifier evaluates multiple variants through feature arrays. Lexical and ranking filters are separate from the intrinsic phonetic quality classifier.

## Syllable sharing and downstream effects

- Editor line and word syllables use `src/lib/nlp/syllables.ts` and `src/lib/analysis/compute.ts`.
- Project analytics separately call the highlight pronunciation/key pipeline for rhyme density and internal rhyme counts.
- Syllable counting does not use the same lookup implementation as highlighting in every path.
- A future pronunciation-engine change must preserve syllable behavior and project analytics, or it could alter both visual decoration and dashboard metrics.

## Corrected Section 01 measurements

The original audit was performed at the starting commit above with Node `v24.22.3`. The corrected evaluation and benchmark were rerun under Node `v22.23.5`, matching the package engine (`>=22.12 <23`) and CI's Node 22 configuration. This runtime correction affects measurement repeatability only; it does not change application code.

The provisional reports remain preserved. The corrected accuracy report separates the highlight decoration, suggestion classifier, and actual local query; normalizes suggestion inputs through the production `normalizeToken`; and distinguishes missing words/pronunciations from classified non-rhymes. The corrected performance report uses distinct line/token IDs, confirms document sizes, and runs cold measurements in fresh child processes. See [01-accuracy-baseline.md](./01-accuracy-baseline.md) and [01-performance-baseline.md](./01-performance-baseline.md) for all measurements and limitations.

The corrected performance baseline measures 10,000-word decoration generation at 14.230 ms (repeated vocabulary) and 14.413 ms (diverse vocabulary), above the 10 ms optimization target. These synthetic full-document timings are not editor typing-latency measurements. Investigation belongs in the performance-focused follow-up, not in this Section 01 audit.

## Confirmed quality findings

- Highlighting pronunciation source fallback is heuristic for 85/115 (**73.91%**) valid token occurrences in the corrected scorable corpus.
- Highlight decoration misses `through/blue`, `rain/reign`, and `write/right`; it also groups several non-rhymes under its spelling-derived rhyme keys.
- Highlighting and suggestion classification are not equivalent systems. Binary agreement is 34/53 (**64.15%**) where both can classify.
- Local suggestion dictionary word-list coverage is 84/89 (**94.38%**) unique normalized words, while four positive fixtures still lack usable suggestion pronunciation and count as end-to-end misses.
- Phrase-level rhyme highlighting remains unsupported by the single-token tokenizer/decoration pipeline.

These are confirmed limitations of current implementation, not defects introduced by the audit tools. Corrected metrics are curated-corpus results and not universal accuracy claims.

## Corrective-change validation

Validation used Node `v22.23.5`. The final focused command, `npm test -- --runInBand --silent tests/rhymeAuditCorpus.test.ts`, passed 1 suite / 14 tests. `npm run typecheck` passed, and ESLint on all changed TypeScript infrastructure/test files passed with no warnings.

The full `npm run validate` command passed in an isolated temporary copy after installing the locked dependencies there with `npm ci`:

- Typecheck passed.
- Repository-wide ESLint completed with 0 errors and 30 warnings in existing files.
- Jest passed 113 suites / 741 tests; 0 snapshots.
- Production build passed, including rhyme database generation, and wrote only into the isolated copy.
- Playwright passed 51/51 tests; no skipped tests were reported.
- The isolated `npm ci` emitted deprecation notices and reported 21 dependency audit findings (2 low, 8 moderate, 9 high, 2 critical). No audit fix was run.

The initial isolated validation attempt used a `node_modules` junction; Turbopack could not resolve `next/package.json` through it. Replacing the junction with a local `npm ci` install resolved the environment issue, and the final full validation exited 0. The original workspace's `public/rhyme-db/manifest.json` was not touched by the build.

`git diff --check` reports trailing whitespace in the already-modified user `AGENTS.md` section; that file was not edited as part of this audit and was preserved unchanged. It also reported Git's existing LF-to-CRLF warning for the user-modified rhyme DB manifest.
