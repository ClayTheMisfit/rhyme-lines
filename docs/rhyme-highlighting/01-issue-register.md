# Section 01 — Rhyme Audit Issue Register

## RL-RHYME-001 — Highlighting uses an incomplete pronunciation implementation

- Severity: High
- Subsystem: Highlighting pronunciation
- Evidence: `src/lib/phonetics/pronunciation.ts` contains five overrides and eleven CMU-shaped entries; all other words use spelling fallback.
- Impact: Legitimate rhymes with no hardcoded entry can miss each other.
- Confidence: Confirmed
- Roadmap: Section 02

## RL-RHYME-002 — Unknown words use lossy spelling fallback

- Severity: High
- Subsystem: Pronunciation normalization/classification
- Evidence: `computeSpellingRhymeKey` derives keys from spelling endings and can falsely group words despite incompatible pronunciations.
- Reproductions: `through/blue`, `rain/reign`, `write/right` miss in highlighting; spelling traps remain dependent on fallback heuristics.
- Confidence: Confirmed
- Roadmap: Section 02

## RL-RHYME-003 — Exact rhyme-key grouping excludes approximate families

- Severity: Medium
- Subsystem: Highlighting grouping
- Evidence: `computeRhymeFamilies` creates groups only for identical `rhymeKey` values.
- Impact: Near/slant relationships are not represented in highlighting unless normalized fallback accidentally makes keys identical.
- Confidence: Confirmed
- Roadmap: Section 03 or 04

## RL-RHYME-004 — Phrase rhymes are unsupported

- Severity: Medium
- Subsystem: Tokenization and highlighting
- Evidence: `tokenizeLine` produces individual word tokens and `buildRhymeDecorations` handles only individual pronunciations.
- Impact: `nightmare/night air`, cross-word, and phrase candidates are not detected.
- Confidence: Confirmed
- Roadmap: Section 06

## RL-RHYME-005 — Sequential family IDs depend on map insertion order

- Severity: Medium
- Subsystem: Family stability
- Evidence: `computeRhymeFamilies` assigns `nextFamilyId` only from first appearance order of rhyme keys.
- Impact: Text insertion before an existing family can renumber it; future stable IDs require an explicit identity policy.
- Confidence: Confirmed
- Roadmap: Section 07

## RL-RHYME-006 — Visible subset can affect family style assignment

- Severity: Low
- Subsystem: Rendering styles
- Evidence: `buildRhymeFamilyStyleMap` assigns palette slots from the IDs present in the current rect list.
- Impact: A family's style should be rechecked while scrolling/virtualization changes the visible set; existing tests do not establish cross-viewport stability.
- Confidence: Requires further investigation
- Roadmap: Section 07

## RL-RHYME-007 — Highlighting and suggestion classification diverge

- Severity: High
- Subsystem: Classification
- Evidence: Highlighting uses `rhymeKey`; suggestions use CMU-derived perfect/vowel/coda classification in `rhymeQuality.ts`.
- Impact: Baseline precision/recall differ; valid suggestion relationships do not automatically become highlights.
- Confidence: Confirmed
- Roadmap: Section 03

## RL-RHYME-008 — Approximate relationships can be collapsed by highlighting

- Severity: Medium
- Subsystem: Rhyme-key normalization
- Evidence: `normalizeRhymeFamilyKey` broadly normalizes `AY-M`/`AY-N` to `AY-NASAL`, and spelling rules can create common keys.
- Impact: Non-identical relationships may be grouped as exact families.
- Confidence: Confirmed
- Roadmap: Section 03 or 04

## RL-RHYME-009 — Historical overlay underlining defect

- Severity: Unverified
- Evidence: Existing overlay tests and the current `Range.getClientRects` implementation did not reproduce a production missing-underline defect.
- Status: Requires further investigation
- Roadmap: Section 01/05 only if a browser reproduction is found

## RL-RHYME-010 — Repeated identical words qualify as rhyme families

- Severity: Low
- Subsystem: Family grouping
- Evidence: `computeRhymeFamilies` uses token count rather than distinct normalized words.
- Impact: Two identical occurrences form a family as a consequence of the current contract.
- Confidence: Confirmed
- Roadmap: Section 04

## Measured Section 01 evidence

The corrected curated-corpus results are in [01-accuracy-baseline-corrected.json](./01-accuracy-baseline-corrected.json). Highlight decoration has 33 TP, 8 FP, 13 FN, and 3 TN across 57 evaluated pairs (precision 80.49%, recall 71.74%, F1 75.86%). The suggestion classifier, conditional on usable pronunciation data, has 41 TP, 5 FP, 1 FN, and 6 TN across 53 pairs (precision 89.13%, recall 97.62%, F1 93.18%). The actual local suggestion query has 39 TP, 3 FP, 5 FN, and 8 TN across 55 eligible pairs (precision 92.86%, recall 88.64%, F1 90.70%). These measurements are curated-corpus findings, not language-wide estimates.

Confirmed highlighting false negatives include `through/blue`, `rain/reign`, and `write/right`; false positives include `love/move`, `cough/though`, and `good/food`. Suggestion-query false positives include `good/food`, `paid/said`, and `height/weight`. Four positive suggestion fixtures have unavailable dictionary pronunciation data and remain end-to-end misses. The report separately excludes self-suggestions and the explicit `cat/cats` trivial-inflection case from retrieval scoring because the production query suppresses those by design.

## Section 01 audit-infrastructure corrections

- The provisional v1 evaluator conflated unavailable dictionary words with classified non-rhymes and did not run the full local query. Corrected v2 reports classifier-conditional and end-to-end metrics separately, records unknown/missing outcomes, normalizes with the production suggestion normalizer, and records the local-query candidate result before UI truncation.
- The prior benchmark reused line identities across a document. The corrected benchmark creates unique deterministic line/token IDs, asserts the requested and analyzed counts, and uses fresh child processes for cold measurements.
- Corrected reports are separate files and preserve the original provisional JSON.
- No production rhyme behavior was changed in this audit.
