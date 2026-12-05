# Section 02 — Pronunciation Engine Handoff

## Objective

Replace the incomplete highlighting pronunciation lookup with a deterministic, data-backed pronunciation resolver that can use the existing CMUdict-derived assets. Preserve the current editor/overlay architecture and family eligibility/grouping behavior. Do not start phrase rhymes, near/slant highlighting, or visual redesign in Section 02.

## Current verified baseline

- Highlighting reads [`src/lib/phonetics/pronunciation.ts`](../../src/lib/phonetics/pronunciation.ts), with a small override/CMU-shaped lookup and spelling-derived fallback.
- Suggestions independently use a generated CMUdict database, runtime indexes, and quality classification.
- Corrected highlighting heuristic fallback is **85/115 (73.91%)** valid word occurrences.
- Corrected suggestion DB word-list coverage is **84/89 (94.38%)** unique normalized words, but four positive fixtures lack usable pronunciation data.
- Highlight decoration: 33 TP, 8 FP, 13 FN, 3 TN / 57; precision 80.49%, recall 71.74%, F1 75.86%.
- Suggestion classifier conditional on usable pronunciation: 41 TP, 5 FP, 1 FN, 6 TN / 53; precision 89.13%, recall 97.62%, F1 93.18%.
- Actual local suggestion query: 39 TP, 3 FP, 5 FN, 8 TN / 55 eligible fixtures; precision 92.86%, recall 88.64%, F1 90.70%. Self-candidates and the explicit trivial-inflection case are excluded from retrieval scoring; they remain in classifier scoring.
- Binary highlighting/suggestion classifier agreement is 34/53 (64.15%).
- Full-document decoration on 10,000 synthetic words measured 14.230 ms (repeated vocabulary) and 14.413 ms (diverse), exceeding the 10 ms optimization target. This does not measure typing latency.

Full details and per-fixture outcomes: [`01-accuracy-baseline-corrected.json`](./01-accuracy-baseline-corrected.json), [`01-performance-baseline-corrected.json`](./01-performance-baseline-corrected.json), [`01-issue-register.md`](./01-issue-register.md).

## Relevant implementation and data

- Highlight pronunciation and current tests:
  - [`src/lib/phonetics/pronunciation.ts`](../../src/lib/phonetics/pronunciation.ts)
  - [`src/lib/phonetics/pronunciation.test.ts`](../../src/lib/phonetics/pronunciation.test.ts)
- Existing CMU-derived database pipeline:
  - [`src/lib/rhyme-db/buildRhymeDb.ts`](../../src/lib/rhyme-db/buildRhymeDb.ts)
  - [`src/lib/rhyme-db/queryRhymes.ts`](../../src/lib/rhyme-db/queryRhymes.ts)
  - [`src/lib/rhyme-db/arpabetFeatures.ts`](../../src/lib/rhyme-db/arpabetFeatures.ts)
  - [`src/lib/rhyme/rhymeQuality.ts`](../../src/lib/rhyme/rhymeQuality.ts)
  - [`scripts/build-rhyme-db-v2.ts`](../../scripts/build-rhyme-db-v2.ts)
  - [`data/cmudict/cmudict.dict`](../../data/cmudict/cmudict.dict)
  - [`public/rhyme-db/rhyme-db.v2.json`](../../public/rhyme-db/rhyme-db.v2.json)
  - [`public/rhyme-db/manifest.json`](../../public/rhyme-db/manifest.json)
- Downstream behavior that must be regression-tested:
  - [`src/lib/rhyme/rhymeDecorations.ts`](../../src/lib/rhyme/rhymeDecorations.ts)
  - [`src/lib/nlp/syllables.ts`](../../src/lib/nlp/syllables.ts)
  - [`src/lib/analysis/compute.ts`](../../src/lib/analysis/compute.ts)
  - [`src/lib/projects/analysis.ts`](../../src/lib/projects/analysis.ts)
- Section 01 test and reproducible reports:
  - [`scripts/rhyme-audit-corpus.json`](../../scripts/rhyme-audit-corpus.json)
  - [`scripts/evaluate-rhyme-baseline.ts`](../../scripts/evaluate-rhyme-baseline.ts)
  - [`scripts/measure-rhyme-performance.ts`](../../scripts/measure-rhyme-performance.ts)
  - [`tests/rhymeAuditCorpus.test.ts`](../../tests/rhymeAuditCorpus.test.ts)

## Recommended implementation strategy

1. **Define the boundary first.** Specify a typed pronunciation result with normalized lookup form, zero-or-more ARPAbet pronunciations, source, and an explicit unknown/ambiguous state. Keep rhyme-key derivation separate from source lookup. Avoid success-shaped heuristic data masquerading as a known CMU pronunciation.
2. **Reuse the existing parser and generated data.** Extend the CMU database builder or a shared parser rather than introducing a second dictionary parser. Preserve alternate CMU pronunciations and stress digits; deduplicate deterministically without discarding meaningful variants.
3. **Choose a safe runtime access path.** Determine whether the compact dictionary subset should be bundled, loaded with the existing rhyme DB, or queried through a worker. Measure bundle/load/memory impact before selecting. Keep heavy parsing and full-document recomputation off the typing path.
4. **Integrate only pronunciation in Section 02.** Adapt the current highlighting lookup to the typed result; leave stopword rules, mode eligibility, `MIN_FAMILY_SIZE`, `computeRhymeFamilies`, family IDs, and overlay rendering unchanged.
5. **Handle uncertainty honestly.** Preserve punctuation, apostrophe, possessive, contraction, and curly-apostrophe behavior. For unknown words, use a clearly identified fallback or unknown state; do not imply dictionary certainty. For heteronyms, retain variants and document the deterministic selection or ambiguity policy.
6. **Protect downstream consumers.** Verify syllable estimates, line analysis, project analytics, suggestion generation, worker behavior, and editor overlays. Add focused unit tests for parser variants, normalization, missing words, heteronyms, and historical spelling traps.
7. **Regenerate and compare reports.** Run the same v2 corpus and benchmark at Node `>=22.12 <23`; preserve Section 01 JSON as the before baseline. Report changed metrics and performance results instead of replacing expectations to make scores improve.

## Constraints and risks

- Do not alter the raw editor input / visual overlay separation.
- Do not change rhyme family grouping, highlight thresholds, modes, styling, or stable document identity.
- Do not introduce phrase-level or cross-word rhyme detection.
- Do not assume one pronunciation from text alone where CMUdict provides variants.
- A full CMUdict bundle may increase client payload, startup time, memory, or worker messages; quantify before adoption.
- A new lookup may change syllable estimates and project analytics as well as highlights.
- The current 10,000-word synthetic decoration baseline exceeds the 10 ms target. Any pronunciation strategy must avoid worsening this and should measure incremental typing separately before claiming editor latency.
- `npm run build:rhyme-db` rebuilds generated rhyme assets and the manifest. Review those generated changes explicitly; do not overwrite unrelated user manifest edits.

## Acceptance criteria for Section 02

1. `through/blue`, `rain/reign`, and `write/right` are resolved from pronunciation data, not spelling-only heuristics.
2. Where both features have the same source variants, highlighting and suggestions derive compatible pronunciations.
3. Unknown words have a documented, observable fallback/unknown state and cannot silently appear CMU-backed.
4. Heteronym variants and text-dependent ambiguity are represented without claiming certainty.
5. Existing punctuation, apostrophe, possessive, contraction, plural, and curly-apostrophe regressions pass.
6. Syllable counts, project analytics, suggestion queries, editor decorations, and keyboard/editor behavior do not regress.
7. Family grouping, thresholds, overlay architecture, and saved settings remain unchanged.
8. Corrected accuracy/performance reports are regenerated on the same corpus and comparable runtime; changes are reviewed per fixture.
9. 10,000-word decoration performance remains below 10 ms, or the measured regression is explicitly accepted with a separate performance plan. Also measure incremental edit/typing latency before making a responsiveness claim.
