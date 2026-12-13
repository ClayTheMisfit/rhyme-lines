# Section 02 — Pronunciation Engine

## Scope

This section replaces the highlighting path's tiny in-code pronunciation table with validated, complete pronunciation variants from the vendored CMUdict. Resolution and provenance are separate from rhyme-key selection, family grouping, suggestion classification, and editor rendering. No contextual reading is inferred from neighboring words.

The source and generated data flow are:

```text
data/cmudict/cmudict.dict
  -> src/lib/rhyme-db/cmuDict.ts
  -> public/rhyme-db/pronunciations.v2.txt
  -> pronunciationData.worker.ts validates and builds byte offsets
  -> immutable resolver variants / legacy highlighting adapter
```

The shared parser preserves valid ARPAbet sequences and stress digits, numbered CMUdict variants, and source order. The generated index stores every distinct `(syllable count, phone sequence)` variant for each normalized lexeme. Runtime lookup uses a sorted byte index rather than building a large JavaScript object for the entire dictionary.

## Resolver contract

`resolvePronunciation(token)` retains the raw token and returns its normalized lookup form, matched lexeme, dictionary lifecycle status, and every available immutable variant. A variant includes its stable ID, full stress-bearing phones, syllable count, and source (`cmudict` or `override`).

Statuses distinguish:

- `known`: one usable pronunciation is available.
- `ambiguous`: multiple distinct pronunciations are available.
- `unknown`: dictionary is ready but no lookup candidate exists.
- `unavailable`: dictionary has not loaded or loading failed.
- `invalid`: input cannot be safely normalized for lexical lookup.

`getPronunciationData(token)` returns a read-only view of the shared immutable cache and is used by the high-volume decoration and syllable-analysis paths. The legacy `getPronunciation(token)` interface remains available to callers that need its mutable result shape; it returns a fresh phone-array copy so caller mutation cannot change cached data. Both adapters preserve source values and rhyme-key shape. Invalid inputs do not receive a rhyme key; valid out-of-vocabulary alphabetic tokens may still use the explicitly marked heuristic fallback.

## Normalization and lookup

Display text and editor offsets remain untouched. Normalization is used only to build ordered dictionary candidates:

1. Trim surrounding whitespace and punctuation and lowercase ASCII letters.
2. Convert curly apostrophes to straight apostrophes.
3. Keep contractions and internal apostrophes distinct; do not strip meaningful internal punctuation.
4. For possessives, try the base form before a dictionary possessive entry, preserving the established compatibility behavior.
5. Apply only existing contraction aliases after the primary candidate.
6. Reject unsupported Unicode, emoji, hyphenated forms, numeric-only input, empty tokens, and overlong input instead of merging them into a different word.

The original token, canonical normalized form, ordered candidates, and actual matched dictionary lexeme are kept distinct. Examples such as `night’s`, `dogs'`, `it's`, `we're`, and `y’all` are covered by resolver tests.

## Alternate readings and legacy selection

All distinct valid dictionary variants remain available in the resolver, including stress and variant-specific syllable counts. The current legacy highlighting adapter needs one key per token, so it selects an explicit override first, otherwise the first CMUdict variant in dictionary source order. This deterministic canonical reading is not contextually verified, and rhyme candidates never influence it.

Legacy syllable count is the minimum across available variants to match the existing rhyme-database builder's syllable policy. The resolver still exposes each variant's actual count, so later classification can distinguish syllable ambiguity from pronunciation or rhyme-key ambiguity.

The highlighting key continues to use its existing preference for the last primary-stressed vowel, then secondary stress, then the final vowel; it also retains the AY-M/AY-N collapse. Suggestion keys continue using their existing primary-or-secondary stress rule. Unifying those feature rules is Section 03 work.

## Overrides and fallback

The existing overrides remain explicit and retain their provenance:

| Lexeme | Section 02 decision |
|---|---|
| `height` | Retained; agrees with the vendored CMUdict pronunciation. |
| `resign` | Retained as an explicit compatibility variant; all three dictionary readings remain available. |
| `line` | Retained; agrees with the vendored CMUdict pronunciation. |
| `tune` | Retained; agrees with the vendored CMUdict pronunciation. |
| `yall` | Retained; no vendored dictionary entry exists. |

When a word is absent from a ready dictionary, its resolver status is `unknown`. A dictionary that is still loading or failed is `unavailable`, not a permanent miss; failed loads are retried. The compatibility heuristic is identified as `heuristic` and never represented as CMUdict ARPAbet. Invalid input returns no rhyme key.

## Lifecycle and mutability

The editor loads the asset in a short-lived module worker, which performs full validation and builds the sorted byte-offset index. It transfers byte and offset buffers to the editor thread; the receiver validates bounds and monotonic offsets and takes a private copy. The worker is terminated after transfer. The analysis worker keeps its own index for syllable computation. Asset loading uses same-origin versioned URLs and browser caching; lyric text and lookup words are never sent to an external service.

Cached variants and `PronunciationData` views are immutable, and each variant contains its own complete phones and source. Internal read-only consumers share the cached view instead of allocating a new object and phone array for every token. Resolver caches are revision-aware and invalidated when dictionary data is installed. Production decoration tokens omit debug-title closures because the production overlay disables pronunciation debugging; development builds retain the diagnostic titles.

The vendored CMUdict attribution and license are retained in [`data/cmudict/LICENSE`](../../data/cmudict/LICENSE) and served with the generated pronunciation asset at `/rhyme-db/cmudict-license.txt`. The deployment asset check requires those notices to match.

## Validation fixtures

Tests cover case and punctuation, apostrophe forms, possessives, contractions, invalid and Unicode tokens, unknown synthetic words, pre-load and failed-load states, all available variants for common heteronyms, provenance, immutable cached data, and duplicate or malformed asset records. The unchanged Section 01 corpus measures the compatibility adapter separately from the suggestion classifier; see [`02-accuracy-performance-regression.md`](./02-accuracy-performance-regression.md).
