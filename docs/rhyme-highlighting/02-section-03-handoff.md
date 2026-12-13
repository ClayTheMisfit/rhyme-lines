# Section 02 — Pronunciation Engine Handoff to Section 03

## Status and branch

Section 02 is implemented in the isolated worktree `C:\Users\block\Projects\rhyme-lines-section02` on `feature/rhyme-pronunciation-engine`, based directly on verified `origin/main` at `e66c040b83b6f5ee084965d7079d0f7ef8c9215a`. The reports were generated from the uncommitted feature worktree, so their `commitSha` field remains `unknown` rather than claiming the base SHA describes these changes. The original `main` worktree and its user changes were kept separate.

Section 01 corrected reports remain unchanged:

- Accuracy SHA-256: `ff5e85a4e6746196424d569f75a4258addc448e73326235247357f8defe94c84`
- Performance SHA-256: `da31763db58fbff396b96fd62760de2fa40c9a9ccfb6b9263d70bc248c56d412`

The evaluator and benchmark accept `RHYME_AUDIT_OUTPUT_SUFFIX`; Section 02 writes to its own accuracy and performance report paths, not the Section 01 corrected paths. The final corrective outputs are `corrective-final-accuracy-report.json`, `section-02-final-controlled-performance-report.json`, and `section-02-browser-performance-report.json`.

The follow-up investigation and production-path optimization are documented in [`section-02-corrective-review.md`](./section-02-corrective-review.md). Its five-round performance report supersedes the earlier one-session timing comparisons below; the pronunciation corpus and labels remain unchanged.

## Data flow and runtime decision

```text
Vendored CMUdict
  -> shared strict parser (src/lib/rhyme-db/cmuDict.ts)
  -> generated variant-preserving v2 pronunciation text index
       -> short-lived pronunciation-data Web Worker validates and builds the index
            -> transferred, compact byte/offset index in the editor
       -> analysis Web Worker syllable resolver
  -> immutable cached pronunciation view for internal consumers
  -> mutable legacy pronunciation adapter for compatibility callers
  -> unchanged family grouping and editor overlay
```

The pronunciation records are a separate versioned asset, `public/rhyme-db/pronunciations.v2.txt`, referenced by `public/rhyme-db/manifest.json`. The compact, sorted ASCII format stores each lexeme and every `(syllable count, stress-bearing ARPAbet sequence)` pair. Runtime loading validates ordering, bounds, stress-bearing ARPAbet sequences, and syllable counts, then retains the byte buffer and a `Uint32Array` line-offset index. Lookup is deterministic binary search; it does not construct a 123,901-entry JavaScript object graph. The CMUdict attribution is shipped at `/rhyme-db/cmudict-license.txt`; the deployment check verifies it matches [`data/cmudict/LICENSE`](../../data/cmudict/LICENSE).

The editor uses a short-lived module worker to fetch, validate, and index the versioned asset, then transfers owned byte and offset buffers to the main thread. The analysis worker keeps its own validated index for syllable analysis. These two consumers use the same versioned URL and browser cache; this preserves the previous two-context fetch topology while moving full dictionary validation off the editor thread. The transferred editor offset table is compacted to its actual lexeme count. No lyric text or word lookup is sent to a remote service. Asset load errors are observable and retryable; synchronous consumers continue using the explicitly marked heuristic fallback while data is unavailable.

An initial instrumented Chromium run measured a 162 ms main-thread long task near the pronunciation response; moving validation/index construction to the short-lived worker removed the observed blocking task in that isolated run. Those early figures are historical single-run evidence. The final 100-sample-per-scenario production browser diagnostic, including its 51/63 ms startup tasks with unknown attribution, frame proxies, and retry results, is documented in [`section-02-corrective-review.md`](./section-02-corrective-review.md) and [`section-02-browser-performance-report.json`](./section-02-browser-performance-report.json).

The implementation did not extend the suggestion DB schema. Existing suggestion code and quality classification remain unchanged. The shared parser now strips the 22 inline metadata comments in the vendored file and deduplicates 14 exact pronunciation records. It accepted 132,859 variants for 123,901 lexemes, including 8,961 numbered alternate entries; it rejected no invalid ARPAbet pronunciations, while 2,293 lexemes remain excluded by the existing normalizer. The generated suggestion word list is identical to the previous build. Compared with the old comment-contaminated output, perfect postings have 21 removals and 20 corrected additions, vowel postings are unchanged, and coda postings have 21 removals and 14 corrected additions. The Section 01 suggestion classifier and all local-query fixture outcomes are unchanged.

## Pronunciation contract and compatibility policy

- `resolvePronunciation(token)` retains the raw token, normalized lookup form, matched lexeme, dictionary lifecycle status, all immutable pronunciation variants, per-variant syllable count, and source (`cmudict` or `override`). Results distinguish known, ambiguous, unknown, unavailable, and invalid.
- Internal highlighting and syllable analysis use `getPronunciationData`, a frozen read-only view over the revision-aware cache. The legacy synchronous `getPronunciation` adapter continues exposing the existing `cmu` source name and returns a fresh mutable phone-array copy. Both select the same deterministic compatibility reading: an explicit override first, otherwise the first valid CMUdict variant in source order. The resolver still exposes every alternate; this selection is not contextually verified, and adjacent rhyme candidates never influence it.
- All heteronym variants are retained, including the actual vendored entries for `read`, `lead`, `wind`, `bow`, `tear`, `live`, `close`, `present`, `record`, and `bass`. Variant-specific stress and syllable counts are preserved.
- Existing overrides remain: `height`, `resign`, `line`, `tune`, and `yall`. `height`, `line`, and `tune` agree with their CMUdict records; `resign` has three dictionary variants and the override remains an explicit compatibility pronunciation without hiding those variants; `yall` is absent from CMUdict and continues as an override.
- Punctuation and case are normalized for lookup without modifying display tokens or source text. Curly apostrophes map to straight apostrophes; base forms are tried before possessive entries; supported contractions retain their existing candidate behavior. Hyphenated and unsupported Unicode tokens are invalid rather than spelling-merged.
- A ready dictionary miss is `unknown`; load failure or pre-load lookup is `unavailable`; valid out-of-vocabulary words use the explicitly identified heuristic compatibility fallback; invalid input has no rhyme key and source `none`.
- Highlighting retains its existing last-primary-stress preference and AY-M/AY-N collapse. Suggestion keys still prefer the last primary-or-secondary stressed vowel. Unifying those rules belongs in Section 03.

## Section 02 accuracy results

The unchanged 85-pair corrected corpus was evaluated using the generated pronunciation asset and current generated suggestion DB. Full provenance and per-fixture outcomes are in [`corrective-final-accuracy-report.json`](./corrective-final-accuracy-report.json); the historical reference is [`01-accuracy-baseline-corrected.json`](./01-accuracy-baseline-corrected.json).

| Highlighting metric | Section 01 | Section 02 |
|---|---:|---:|
| TP / FP / FN / TN | 33 / 8 / 13 / 3 | 36 / 0 / 10 / 11 |
| Scoring denominator | 57 | 57 |
| Precision | 80.49% | 100.00% |
| Recall | 71.74% | 78.26% |
| F1 | 75.86% | 87.80% |
| Accuracy | 63.16% | 82.46% |

Highlighting used dictionary-backed CMU pronunciations for 108/115 word occurrences, overrides for 5/115, and heuristic fallback for 2/115 (1.74%, versus 73.91% in Section 01). The required `through/blue`, `rain/reign`, and `write/right` pairs now receive dictionary-backed matching keys. The spelling traps `love/move`, `cough/though`, `rough/through`, `good/food`, `paid/said`, and `height/weight` no longer form false families in the corpus.

Suggestion classifier metrics remain 41 TP, 5 FP, 1 FN, 6 TN / 53 (89.13% precision, 97.62% recall, 93.18% F1, 88.68% accuracy). Actual local suggestion-query metrics remain 39 TP, 3 FP, 5 FN, 8 TN / 55 (92.86% precision, 88.64% recall, 90.70% F1, 85.45% accuracy). These measures retain their Section 01 denominators and eligibility distinctions.

The curated corpus still contains unresolved classification-label and context limitations. The current exact-key misses include five near/slant pairs whose expected relationship is not represented by exact equality (`brain/flame`, `moon/room`, `heart/dark`, `back/bag`, and `light/life`); two `pint/mint` fixtures whose expected perfect relationship conflicts with the available canonical CMUdict keys; `cough/off`, where the first `cough` variant does not match the second; and the `night/nights` and `cat/cats` suffix fixtures. `motion/ocean` remains a perfect compatibility-key match although its fixture expectation is near, and canonical `live` still does not match `give` despite an alternate `live` reading that does. The exact keys, phones, and full miss attribution are in [`section-02-corrective-review.md`](./section-02-corrective-review.md). Do not change corpus labels or add contextual selection in Section 03 to hide these outcomes; use them to design and validate the unified, variant-aware classifier.

## Asset and performance measurements

The initial single-run performance result is historical and excluded from the release inventory. The final comparison is [`section-02-final-controlled-performance-report.json`](./section-02-final-controlled-performance-report.json), run in production mode on Node `v22.23.5` with five alternating rounds and 30 timed operations per run:

- Pronunciation asset: 3,707,851 bytes raw; gzip 941,276 bytes; 123,901 lexemes and 132,859 variants.
- Runtime initialization and full validation: 158.94–189.09 ms per fresh Node context (median 165.65 ms); excludes fetch/network and browser scheduling. The production editor performs this work in a short-lived worker.
- Retained indexed storage per context: 4,203,459 bytes (asset plus compact lexeme-offset table), with JavaScript heap deltas reported separately. The editor and analysis worker retain independent indexes.
- All ten size/vocabulary cases improved in full-decoration median and p95. For 10,000 words, baseline-to-current full-decoration medians are 14.274 to 7.643 ms (repeated) and 13.549 to 7.847 ms (diverse), with current p95 14.727 / 16.042 ms. The 10 ms target passes at median, not at p95. Isolated sub-millisecond lookup/tokenization/grouping p95s include relative spikes above 15%; they are disclosed with absolute values and caveats in the corrective review.
- Changing only the final line in a 10,000-word document and calling the existing full-document builder measures 7.476 ms median / 14.215 ms p95 (repeated) and 7.624 / 13.740 ms (diverse). This remains full-snapshot recomputation, not incremental analysis or end-to-end typing latency.

The final browser diagnostic records 100 inputs each for cold start, warm typing, deletion, paste, a 10,000-word document, delayed loading, and successful recovery. Event-handler p95 was 0.1 ms in every scenario; frame-proxy p95 was 15.3–15.7 ms for ordinary editing and 20.9 ms for the large document. No long task occurred in measured editing windows; one 51 ms large-document startup task and one 63 ms profiling-run task had unknown attribution. Two same-URL requests were observed in ordinary contexts, but transfer sizes were unavailable and duplicate full downloads are unconfirmed. See [`section-02-corrective-review.md`](./section-02-corrective-review.md) for all scenarios and limitations.

Section 09 should measure mobile-browser startup/asset-validation timing, evaluate worker/index sharing, and optimize scoped analysis/token reuse and decoration recomputation without moving expensive work onto the input path. Section 02 intentionally does not rewrite the editor analysis scheduler.

See [`02-pronunciation-engine.md`](./02-pronunciation-engine.md) for the public contract and normalization/override policy, [`02-architecture-decision.md`](./02-architecture-decision.md) for the data/runtime choice, and [`02-accuracy-performance-regression.md`](./02-accuracy-performance-regression.md) for validation results and regression evidence.

## Verification completed

- Node `v22.23.5`; `npm run typecheck` passed.
- Full Jest suite: 117 suites and 764 tests passed; the production debug-title omission test also passed with `NODE_ENV=production`.
- Full ESLint run: 0 errors; 30 warnings remain, including existing warnings in unrelated files and existing Editor hook warnings.
- Direct optimized `next build` passed without regenerating the rhyme DB or pronunciation asset.
- Production dependency audit: `npm audit --omit=dev` reported 0 vulnerabilities.
- Full Playwright suite: 52 passed, 1 gated performance diagnostic skipped. The standalone production Chromium diagnostic passed all 700 inputs across seven scenarios; its JSON report preserves the measurements and profiling limitations. A 120 ms startup/recovery long task appeared only in the final 16-worker suite run; the isolated retry test had none, and attribution remains unknown.
- Section 01 corrected report hashes above remained unchanged in the original workspace and were restored in the isolated worktree.

## Section 03 boundaries and next work

Start Section 03 from this branch after Section 02 is reviewed and integrated. Implement one shared phonetic classification layer that consumes the resolver’s complete variants and handles compatible highlight/suggestion features. Preserve this handoff’s distinctions between:

1. pronunciation resolution and provenance;
2. pronunciation ambiguity;
3. compatibility rhyme-key selection;
4. rhyme classification and quality;
5. family grouping and visual presentation.

Evaluate variant-aware pair classification using the unchanged corrected corpus and report both conditional classifier quality and end-to-end availability. In particular, address the `live/give`, `pint/mint`, and `motion/ocean` outcomes above without inferring context from neighboring rhyme candidates. Keep family grouping, stopword eligibility, modes, family IDs/colors, overlay architecture, and saved settings unchanged unless a later section explicitly authorizes otherwise.
