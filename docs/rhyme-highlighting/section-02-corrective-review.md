# Section 02 — Corrective Performance and Accuracy Review

## Executive result

The final production-mode comparison meets the 10 ms **median** full-decoration target for 10,000 words and has no aggregate decoration regression against the Section 01 baseline. All 10 size/vocabulary cases improved in both median and p95; the least-improved p95 case was still 5.71% faster. The 10,000-word p95 remains above 10 ms, so this is not a tail-latency guarantee.

The correction shares immutable pronunciation data on the highlighting hot path and omits pronunciation-debug closures in production, where the overlay does not display them. The 85-fixture accuracy corpus and its labels were not changed. Its 10 highlighting false negatives and two scored heuristic-fallback tokens are documented below for Section 03.

## Controlled Node comparison

The benchmark used Node `v22.23.5`, `NODE_ENV=production`, five alternating rounds, five warmups, and 30 timed samples per run. It contains 100 worker runs across 10 size/vocabulary cells and both implementations. The baseline is the clean `origin/main` base at `e66c040b83b6f5ee084965d7079d0f7ef8c9215a`; Section 02 measurements use the dirty feature worktree at that same base. Each current run measures `getPronunciationData`, the immutable view used by highlighting; baseline runs use the legacy mutable adapter.

The table reports the median of each run's warm-operation median and p95. Delta is `(Section 02 / baseline) - 1`.

| Words | Vocabulary | Baseline median / p95 (ms) | Section 02 median / p95 (ms) | Delta median / p95 |
|---:|---|---:|---:|---:|
| 100 | Repeated | 0.156 / 0.305 | 0.094 / 0.244 | -39.83% / -20.01% |
| 100 | Diverse | 0.157 / 0.277 | 0.096 / 0.261 | -39.16% / -5.71% |
| 500 | Repeated | 0.526 / 1.005 | 0.311 / 0.699 | -40.86% / -30.41% |
| 500 | Diverse | 0.526 / 1.014 | 0.334 / 0.718 | -36.57% / -29.19% |
| 1,000 | Repeated | 1.019 / 1.803 | 0.642 / 1.556 | -36.98% / -13.70% |
| 1,000 | Diverse | 0.971 / 1.583 | 0.599 / 1.244 | -38.30% / -21.43% |
| 5,000 | Repeated | 6.510 / 13.068 | 3.923 / 5.716 | -39.75% / -56.26% |
| 5,000 | Diverse | 6.948 / 12.712 | 4.004 / 6.020 | -42.37% / -52.65% |
| 10,000 | Repeated | 14.274 / 24.532 | 7.643 / 14.727 | -46.46% / -39.97% |
| 10,000 | Diverse | 13.549 / 24.623 | 7.847 / 16.042 | -42.08% / -34.85% |

At 10,000 words, changing only the final line and invoking the existing full-document builder measured 7.476 ms median / 14.215 ms p95 for repeated vocabulary and 7.624 ms / 13.740 ms for diverse vocabulary. This still recomputes the full decoration snapshot; it is not incremental analysis. The 10 ms target is met at median, while the p95 remains 13.740–14.215 ms for this edit measurement.

The pronunciation-asset validation/index initialization in fresh benchmark workers took 158.94–189.09 ms (median 165.65 ms), separate from warm operation timing. This work runs in workers in the browser implementation. The full machine-readable comparison, including phase timings, cache statistics, and per-run details, is [`section-02-final-controlled-performance-report.json`](./section-02-final-controlled-performance-report.json).

The aggregate decoration path has no regression, but some independently timed component p95s exceed 15% in relative terms while remaining sub-millisecond. For example, the 100-word repeated pronunciation-lookup p95 is 0.107 ms baseline / 0.179 ms current (+67%), and the 5,000-word repeated family-grouping p95 is 0.304 / 0.576 ms (+89%). Tokenization and family-grouping implementation are unchanged; the largest absolute component p95 increase is 0.272 ms. Each p95 comes from only 30 timed samples per worker and is sensitive to individual outliers. These component results are disclosed but are not evidence of an aggregate typing-path regression; their cause cannot be established from this run and should not be represented as proven measurement noise.

## Production browser observations

The production build was served with `next start` and profiled in Chromium 143.0.7499.4 on Node `v22.23.5`. The diagnostic collected 100 inputs each for cold start, warm typing, deletion, paste, a 10,000-word document, delayed loading, and recovery after a transient 503. Frame figures are input-to-next-`requestAnimationFrame` proxies, not paint timestamps or universal latency guarantees.

| Scenario | Inputs before dictionary ready | Handler median / p95 (ms) | Input-to-next-frame median / p95 (ms) | Editing-window long tasks |
|---|---:|---:|---:|---:|
| Cold start | 100 | 0.0 / 0.1 | 8.1 / 15.7 | 0 |
| Warm typing | 0 | 0.0 / 0.1 | 7.8 / 15.4 | 0 |
| Deletion | 0 | 0.0 / 0.1 | 7.6 / 15.3 | 0 |
| Paste | 0 | 0.0 / 0.1 | 8.4 / 15.3 | 0 |
| 10,000-word document | 0 | 0.0 / 0.1 | 14.1 / 20.9 | 0 |
| Delayed loading | 100 | 0.0 / 0.1 | 7.6 / 15.3 | 0 |
| Recovery after 503 | 0 | 0.0 / 0.1 | 8.1 / 15.3 | 0 |

The recovery scenario observed one 503 followed by successful 200 responses and collected all 100 edit samples after the pronunciation worker reported ready. The cold-start and delayed-loading scenarios intentionally collected all 100 inputs before readiness. Their input handling remained responsive while pronunciation data was unavailable.

One 51 ms page long task occurred during the 10,000-word page startup, and a separate cold-start CPU profile contained one 63 ms long task. Both browser entries reported unknown container attribution. The 1.46-second profile was dominated by idle time; its largest named script frame was an anonymous function in a minified chunk (52.29 ms sampled self-time), followed by garbage collection (27.74 ms). These data do not establish a specific cause, and do not support attributing either task to pronunciation lookup or decoration. No long task was observed within any measured 100-input editing window.

Ordinary editor contexts issued two requests for the same pronunciation asset URL; the recovery context issued three attempts (503, 200, 200). The worker Resource Timing entries and response content lengths were unavailable in this run, so request count does not prove that the complete asset was transferred twice. Each initialized pronunciation context retains approximately 3,707,851 raw asset bytes plus a 495,608-byte offset table; the editor and analysis worker maintain independent indexes. Browser heap snapshots are process/page-wide and do not isolate this dictionary storage. Worker sharing, transfer size, and mobile startup remain follow-up measurements, not inferred outcomes.

The full browser report, including all 700 samples and profile frames, is [`section-02-browser-performance-report.json`](./section-02-browser-performance-report.json).

The final full Playwright run executed 53 tests with 16 workers (52 passed, one gated diagnostic skipped). Its transient-retry test observed one 120 ms page long task without a matching pronunciation-asset Resource Timing entry; a prior parallel run observed 105 ms. The same retry test passed alone with one worker, recording no long tasks across 12 input-frame samples (p95 17 ms). These startup/recovery observations are unattributed and are not evidence that pronunciation parsing caused the tasks. They remain a Section 09 profiling item, separate from the isolated production diagnostic's editing windows.

## Accuracy misses and fallback attribution

The corrected corpus remains 85 fixtures: 58 scorable, 11 ambiguous, and 16 unsupported. Highlighting remains 36 TP, 0 FP, 10 FN, and 11 TN on the 57 classified cases (100.00% precision, 78.26% recall, 87.80% F1, 82.46% accuracy). The evaluator was rerun with the original corpus and labels; its `commitSha` is `unknown` because the measured Section 02 implementation is uncommitted. The per-fixture and pronunciation-variant evidence is [`corrective-final-accuracy-report.json`](./corrective-final-accuracy-report.json).

| Fixture(s) | Expected | Current canonical keys | Attribution |
|---|---|---|---|
| `B-brain-flame` | Near | `EY-N` / `EY-M` | Exact family-key grouping does not encode the near-rhyme relationship. |
| `B-moon-room` | Near | `UW-N` / `UW-M` | Different codas require phonetic classification, not exact-key equality. |
| `B-heart-dark` | Near | `AA-R-T` / `AA-R-K` | Different final consonants are outside exact family grouping. |
| `B-back-bag` | Slant | `AE-K` / `AE-G` | Voicing difference is not represented as a compatible family key. |
| `B2-light-life` | Slant | `AY-T` / `AY-F` | Different codas require the later slant-rhyme classifier. |
| `E-pint-mint`, `E2-pint-mint` | Perfect | `AY-N-T` / `IH-N-T` | `pint` resolves to its CMUdict `/AY/` reading; the labels expect a match to `mint`'s `/IH/`. No alternate `pint` reading is present in the loaded record. |
| `E2-cough-off` | Slant | `AA-F` / `AO-F` | `cough` has `/AA/` and `/AO/` variants, but deterministic first-variant selection chooses `/AA/`; `off` is `/AO/`. |
| `F2-night-ascii-possessive` | Perfect | `AY-T` / `AY-T-S` | Token normalization yields `night` and `nights`; the final `/S/` is retained in the exact key. |
| `F2-cat-cats-suffix` | Slant | `AE-T` / `AE-T-S` | The plural suffix changes the exact coda; slant compatibility is not part of this grouping layer. |

The 115 scored highlighting occurrences use 108 CMUdict pronunciations, five overrides, and two heuristic fallbacks. Those two scored fallback tokens are `florp` and `glorp`; the current heuristic keys happen to group them. Other heuristic appearances in unsupported or ambiguous fixtures do not enter the classifier denominator. No fixture labels were changed, and this review does not add contextual pronunciation selection or Section 03 classification behavior.

## Acceptance and bounded follow-up

- **Relative performance:** Aggregate decoration passes: all ten full-decoration median and p95 comparisons improve. Component-stage p95s include the sub-millisecond increases called out above, so the 15% threshold is not claimed to pass for every isolated subphase.
- **Absolute performance:** Median target passes for both 10,000-word vocabularies. The p95 remains above 10 ms and is called out rather than hidden.
- **Typing-path behavior:** The measured event-handler p95 is 0.1 ms in each browser scenario; frame p95 is 15.3–15.7 ms for ordinary editing and 20.9 ms for the 10,000-word page. Frame scheduling is only a proxy.
- **Accuracy:** The resolver data is stable, but the exact-key highlighting classifier still has the ten documented misses. Section 03 owns variant-aware perfect/near/slant classification; do not alter corpus labels to improve these counts.
- **Unattributed browser work:** Startup/large-document tasks remain unassigned because the browser only exposed unknown attribution and production chunks were minified. No causal claim is made.
- **Architecture follow-up:** Section 09 should assess scoped decoration recomputation, mobile asset startup, and whether the two independent indexes can safely share work without moving analysis onto the input event.

Validation for this corrective review: production `next build` passed; `npm run typecheck` passed; all 117 Jest suites / 764 tests passed; the production debug-title test passed with `NODE_ENV=production`; Playwright ran 53 tests with 52 passed and one gated diagnostic skipped; full ESLint completed with 0 errors and 30 warnings; `npm audit --omit=dev` reported 0 vulnerabilities.
