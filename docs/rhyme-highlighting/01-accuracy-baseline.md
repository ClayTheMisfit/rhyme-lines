# Section 01 — Corrected Accuracy Baseline

## Reports and historical measurements

- Corrected report: [01-accuracy-baseline-corrected.json](./01-accuracy-baseline-corrected.json)
- Historical, provisional v1 report: [01-accuracy-baseline.json](./01-accuracy-baseline.json)

The provisional report is intentionally preserved unchanged. Its measurements used 50 fixtures (37 scorable), raw lowercased suggestion lookups, and one `null` outcome for both unknown words and classifier non-rhymes. Do not compare it as if it used this corrected methodology.

## Corpus and policy

The fixture file is `scripts/rhyme-audit-corpus.json`, version `2.0.0`: 85 word-pair fixtures plus 10 editor characterization scenarios. The original fixture IDs are retained where practical; additions expand missing spelling traps, homophones, plural/possessive/contraction normalization, hyphenation, elisions, unknowns, invalid input, and phrase/editor scenarios.

Expected outcomes are independent phonetic judgments. Explicit assumptions accompany dialect-dependent or morphological cases. Ambiguous and unsupported cases are retained in per-fixture diagnostics but excluded from classifier scores.

## Normalization and outcome model

- Suggestions use the production `normalizeToken` function before dictionary lookup, matching `queryRhymes.ts`. Curly internal apostrophes and hyphens are not silently converted to forms the production utility does not produce.
- Highlighting uses `getPronunciation` and its separate apostrophe/possessive normalization path.
- Suggestion outcomes distinguish `classified` with a quality (`perfect`, `near`, `slant`, or `none`), `unknown-target`, `unknown-candidate`, `unknown-both`, `unknown-pronunciation`, and `invalid-input`.
- A dictionary word-list hit is reported separately from the presence of usable phonetic indexes.
- Classifier-only metrics are conditional on both usable phonetic records.
- End-to-end pair detection includes unknown positive fixtures as false negatives; unknown negative fixtures are reported separately and excluded from confusion counts rather than treated as true negatives.
- The suggestion query metric runs the local production query across perfect/near/slant with a `Number.MAX_SAFE_INTEGER` result limit. Production candidate-generation guardrails still apply. It excludes UI truncation, online providers, and rendered display.
- Self-suggestions and the explicit `cat/cats` trivial-inflection fixture remain in classifier scoring but are excluded from retrieval recall because the production query deliberately suppresses them. Their `suggestionQueryEligibility` is explicit in the corpus/report.
- Highlight detection uses the existing decoration-family construction with internal rhymes and stopwords enabled. User settings, browser overlay geometry, and actual painted pixels are not measured.
- Ratios with zero denominators are `0`; denominators are included.
- Near/slant acceptance is a binary positive, but exact quality-tier accuracy is reported separately.

## Corrected binary measurements

The corpus has 58 scorable fixtures. The conditional score excludes records the engine could not classify; end-to-end scoring includes unavailable positive cases as misses. The local-query metric additionally excludes two fixtures by explicit eligibility (one self-candidate and one trivial inflection). The invalid-input case and one unavailable negative case are itemized, not counted as true negatives.

| Engine and metric | TP | FP | FN | TN | Precision | Recall | F1 | Accuracy | Denominator |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Highlight classifier, conditional | 33 | 8 | 13 | 3 | 80.49% | 71.74% | 75.86% | 63.16% | 57 |
| Highlight decoration, end-to-end | 33 | 8 | 13 | 3 | 80.49% | 71.74% | 75.86% | 63.16% | 57 |
| Suggestion classifier, conditional | 41 | 5 | 1 | 6 | 89.13% | 97.62% | 93.18% | 88.68% | 53 |
| Local suggestion query, end-to-end | 39 | 3 | 5 | 8 | 92.86% | 88.64% | 90.70% | 85.45% | 55 |

Suggestion-query misses include four positive fixtures without usable target/candidate dictionary data and one classified candidate not returned by the local query. One negative fixture lacked usable data; the invalid-input fixture and two explicitly query-ineligible fixtures are also excluded from the confusion denominator.

### Exact quality tier

| Engine | Expected tier | Evaluated | Exact matches | Accuracy |
|---|---|---:|---:|---:|
| Highlight key classifier | Perfect | 37 | 32 | 86.49% |
| Highlight key classifier | Near | 4 | 0 | 0.00% |
| Highlight key classifier | Slant | 5 | 0 | 0.00% |
| Highlight key classifier | None | 11 | 3 | 27.27% |
| Suggestion classifier | Perfect | 34 | 31 | 91.18% |
| Suggestion classifier | Near | 4 | 3 | 75.00% |
| Suggestion classifier | Slant | 4 | 0 | 0.00% |
| Suggestion classifier | None | 11 | 6 | 54.55% |

Highlighting has no native near/slant tier, so a matching rhyme key is operationally recorded as `perfect`; this explains the zero exact-tier matches for expected near/slant fixtures.

## Dictionary coverage and pronunciation sources

Suggestion local dictionary coverage across the 115 valid normalized token occurrences in scorable pair fixtures:

- Unique normalized words: 84/89 found (**94.38%**).
- Word occurrences: 109/115 found (**94.78%**).
- Dictionary presence does not guarantee usable pronunciation indexes; those cases are reported separately.
- Heuristic and source distribution for highlighting: CMU subset 22/115 (**19.13%**), overrides 8/115 (**6.96%**), heuristic 85/115 (**73.91%**).
- Highlighting heuristic fallback frequency: **85/115 (73.91%)**.

These are curated-corpus figures, not language-wide coverage.

## Engine agreement and display

- Binary classifier agreement where both engines classified: 34/53 (**64.15%**).
- Local query candidate membership is separately available per fixture.
- Final UI visibility after panel truncation, provider merging, and browser rendering is not claimed or measured.

## Provisional-to-corrected comparison

The old v1 provisional figures were:

| Engine | v1 TP/FP/FN/TN | Precision | Recall | F1 |
|---|---|---:|---:|---:|
| Highlight key comparison | 20/7/8/2 | 74.07% | 71.43% | 72.73% |
| Suggestion pair classifier | 25/5/3/4 | 83.33% | 89.29% | 86.21% |

The corrected figures above use a larger revised corpus, production suggestion normalization, distinct unknown outcomes, separate classifier/query metrics, and Node `v22.23.5`. Differences are caused by methodology, corpus, and runtime changes; **they are not production accuracy improvements**. The report retains individual per-fixture results to support future comparison.

## Reproduce

From the repository root under the declared Node engine (`>=22.12 <23`):

```powershell
$env:RHYME_AUDIT_COMMIT_SHA=(git rev-parse HEAD)
npx tsx scripts/evaluate-rhyme-baseline.ts
npm test -- --runInBand --silent tests/rhymeAuditCorpus.test.ts
```

The evaluator writes `01-accuracy-baseline-corrected.json`; it does not overwrite the historical provisional report.
