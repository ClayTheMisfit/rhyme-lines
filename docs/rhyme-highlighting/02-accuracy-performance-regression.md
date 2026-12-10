# Section 02 — Accuracy and Performance Regression Report

> **Corrective review:** The original runtime and browser figures below are historical single-run results. See the [corrective review](./section-02-corrective-review.md) and its controlled Node/Chromium reports for five-round comparisons, 100 browser inputs per scenario, current miss/fallback attribution, and the final acceptance assessment.

## Accuracy methodology

The evaluator uses the unchanged Section 01 corrected corpus and scoring eligibility. The 85 fixtures include 58 scorable, 11 ambiguous, 16 unsupported, 10 editor scenarios, and invalid-input coverage. The highlighting classifier's denominator is 57; suggestion classifier and local-query denominators remain 53 and 55. Dictionary presence, usable pronunciation, conditional classification, and end-to-end family formation are reported separately.

The authoritative per-fixture and variant-provenance output is [`corrective-final-accuracy-report.json`](./corrective-final-accuracy-report.json). Section 01 corrected outputs are historical and remain byte-for-byte unchanged:

- Corrected accuracy report SHA-256: `FF5E85A4E6746196424D569F75A4258ADDC448E73326235247357F8DEFE94C84`
- Corrected performance report SHA-256: `DA31763DB58FBFF396B96FD62760DE2FA40C9A9CCFB6B9263D70BC248C56D412`

## Highlighting results

| Metric | Section 01 | Section 02 |
|---|---:|---:|
| TP / FP / FN / TN | 33 / 8 / 13 / 3 | 36 / 0 / 10 / 11 |
| Scoring denominator | 57 | 57 |
| Precision | 80.49% | 100.00% |
| Recall | 71.74% | 78.26% |
| F1 | 75.86% | 87.80% |
| Accuracy | 63.16% | 82.46% |

Across 115 highlighting-token occurrences, heuristic fallback decreased from 85 (73.91%) to 2 (1.74%). The 2 remaining fallback occurrences are not dictionary-backed; the evaluator records their exact tokens and results. Usable pronunciation coverage is 84/86 unique words and 113/115 occurrences, including the explicit overrides; CMUdict word-list coverage itself is 83/86 unique words and 112/115 occurrences.

The required phonetic pairs `through/blue`, `rain/reign`, and `write/right` now receive dictionary-backed matching keys. The spelling traps `love/move`, `cough/though`, `rough/through`, `good/food`, `paid/said`, and `height/weight` no longer match in the evaluated corpus. This improves the measured adapter, but does not make the legacy single-key selector context-aware.

## Unchanged suggestion results and known limits

The suggestion classifier remains at 41 TP, 5 FP, 1 FN, 6 TN / 53 (89.13% precision, 97.62% recall, 93.18% F1, 88.68% accuracy). Actual local suggestion-query results remain 39 TP, 3 FP, 5 FN, 8 TN / 55 (92.86% precision, 88.64% recall, 90.70% F1, 85.45% accuracy). Suggestion dictionary word-list coverage remains 84/89 unique words and 109/115 occurrences. Binary highlighting/suggestion agreement is 39/53 (73.58%), versus 34/53 (64.15%) in Section 01.

The unchanged corpus still exposes classifier limitations that belong in Section 03: `motion/ocean` is a perfect compatibility-key match although labeled near; `pint/mint` is labeled perfect although the current keys differ; and canonical `live` does not match `give` despite an alternate `live` pronunciation that does. No fixture labels were changed to improve the results.

## Final controlled runtime and decoration performance

The original single-session measurements below are historical. The final comparison uses five alternating rounds in production mode on Node `v22.23.5`, with 30 timed operations per run; the full size/vocabulary matrix and methodology are in [`section-02-final-controlled-performance-report.json`](./section-02-final-controlled-performance-report.json). The baseline is the clean Section 01 base; the Section 02 side is the uncommitted feature worktree.

| 10,000-word operation | Section 01 baseline median / p95 | Final Section 02 median / p95 |
|---|---:|---:|
| Full decoration, repeated vocabulary | 14.274 / 24.532 ms | 7.643 / 14.727 ms |
| Full decoration, diverse vocabulary | 13.549 / 24.623 ms | 7.847 / 16.042 ms |
| Final-line edit then full decoration, repeated | — | 7.476 / 14.215 ms |
| Final-line edit then full decoration, diverse | — | 7.624 / 13.740 ms |

All 10 size/vocabulary cases improved in both median and p95, with no aggregate decoration regression over the 15% threshold. The 10 ms full-decoration target now passes at median for 10,000 words; p95 remains above 10 ms. The final-line edit still invokes the existing full-document decoration builder and is not incremental analysis. Section 09 should address token reuse and scoped recomputation without moving expensive work onto the input event.

The pronunciation asset is 3,707,851 bytes raw and 941,276 bytes gzip, with 123,901 lexemes and 132,859 variants. Final fresh Node-context initialization took 158.94–189.09 ms (median 165.65 ms), separate from warm operation timing. The compact retained index occupies 4,203,459 bytes per initialized context: 3,707,851 bytes of asset plus a 495,608-byte offset table. The editor and analysis worker retain independent indexes.

## Historical browser loading and editing regression

The Playwright regression intercepts the pronunciation asset, returns one transient 503, delays the retry, types `through` and `blue` while the asset is loading, and verifies the text remains present and dictionary-backed highlights appear after recovery.

Before moving parsing off the page thread, an instrumented Chromium run recorded a 162 ms long task beginning immediately after the successful pronunciation response. After worker parsing, an isolated run recorded 12 keydown-to-next-animation-frame samples (median 7.1 ms, p95 14.5 ms) and no page-thread long tasks during the test. The test deliberately incurs a first-request 503 and bounded retry (3 pronunciation requests total). The browser sample is one run on the validation host and frame scheduling contributes to the measurement; it is not an end-to-end typing-latency guarantee or evidence that the 10 ms decoration target is met.

The final 53-test Playwright run (52 passed, one gated diagnostic skipped) ran with 16-way browser concurrency; its instrumented recovery test observed one 120 ms page long task without a matching pronunciation-asset resource-timing entry. A prior full run observed a 105 ms task under the same concurrency. Running the retry test alone with one worker produced no long tasks (12 input-frame samples, p95 17 ms). These startup/recovery observations have unknown attribution and do not establish pronunciation parsing as their cause. The isolated 100-sample production diagnostic remains the basis for the editing-window comparison; broader browser profiling remains appropriate in Section 09.

## Final corrective browser results

The later production-build Chromium diagnostic collected 100 samples each for cold start, warm typing, deletion, paste, a 10,000-word document, delayed loading, and recovery after a transient 503. It measured 0.1 ms p95 synchronous input-handler cost in every scenario. Input-to-next-frame p95 was 15.3–15.7 ms for ordinary editing and 20.9 ms for the 10,000-word document; this is a frame proxy, not a paint timestamp. No long task fell within any measured 100-input editing window. A 51 ms large-document startup task and a separate 63 ms profiling-run task had unknown browser attribution and cannot be tied to a specific function.

The recovery samples were collected after the pronunciation worker reported ready. Two same-URL asset requests appeared in ordinary contexts and three attempts (503, 200, 200) in recovery, but response byte sizes and worker Resource Timing were unavailable; duplicate full transfers are not confirmed. The detailed trace and limitations are in [`section-02-corrective-review.md`](./section-02-corrective-review.md) and [`section-02-browser-performance-report.json`](./section-02-browser-performance-report.json).

## Historical verification snapshot

- Node `v22.23.5`: TypeScript typecheck passed.
- Full Jest: 117 suites, 762 tests passed.
- Full ESLint: 0 errors, 30 warnings (existing repo warnings; no new pronunciation-worker warning).
- `npm run vercel-build`: passed; generated rhyme DB and pronunciation asset checksum/count validation passed.
- Playwright Chromium: 52 passed and one gated performance diagnostic skipped; the isolated transient-asset retry and editing/highlight recovery test also passed with no long tasks.
- `npm audit --omit=dev`: 0 vulnerabilities.
- Corrected Section 01 report hashes above remained unchanged in the isolated validation copy.

The final evaluator output is [`corrective-final-accuracy-report.json`](./corrective-final-accuracy-report.json); it was generated with `RHYME_AUDIT_OUTPUT_SUFFIX` and `commitSha: unknown` because the measured changes are uncommitted. The Section 01 corrected accuracy report remains unchanged at SHA-256 `FF5E85A4E6746196424D569F75A4258ADDC448E73326235247357F8DEFE94C84`.
