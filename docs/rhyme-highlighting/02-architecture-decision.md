# Section 02 — Pronunciation Data Architecture Decision

## Decision

Generate a separate, compact, versioned pronunciation asset from the shared CMUdict parser. Validate and index it in a short-lived module worker, transfer its byte and offset buffers to the editor, and keep an independent index in the existing analysis worker. Keep the rhyme-database schema and suggestion classifier unchanged.

The generated asset is `public/rhyme-db/pronunciations.v2.txt`; its version, filename, SHA-256, byte size, lexeme count, and variant count are recorded in the existing rhyme-db manifest. The build remains deterministic for the same vendored dictionary and parser version.

## Options evaluated

| Option | Benefits | Tradeoffs | Decision |
|---|---|---|---|
| Add variants to the generated rhyme DB | One asset and manifest entry; possible reuse of existing word IDs. | The current DB is a compressed candidate index, not a pronunciation store. Adding variants changes its public payload/schema, expands the suggestion consumer's data model, and increases parse/memory cost even when only pronunciation lookup is needed. | Not selected. |
| Separate pronunciation asset | Clear versioning and ownership; full variants and stress preserved; generated from the same parser; suggestion DB and ranking remain unchanged. | One additional static asset and validation path. | Selected. |
| Shard the pronunciation asset | Potentially less initial transfer for narrow vocabulary. | Lyrics can contain arbitrary names and creative vocabulary; shard selection adds requests, cache misses, offline edge cases, and coordination. The complete payload is under 1 MB gzip in the measured build. | Not selected; revisit only with device/network evidence. |
| Parse in the existing analysis worker and send its index to the editor | Could avoid a dedicated parser worker. | Couples editor resolver readiness and transferred index to the per-document analysis worker lifecycle and request protocol; worker failure/fallback becomes harder to separate. | Evaluated; not selected for this section. |
| Dedicated short-lived pronunciation-data worker | Keeps strict parsing out of the editor thread and independent of analysis-request scheduling; transfer contract remains small and explicit. | Adds a small same-origin worker bundle and brief startup allocation. | Selected. |

## Runtime and loading behavior

The editor and analysis worker are the two pronunciation consumers. The previous design fetched and parsed once on the main thread and once in the analysis worker. The selected design retains two data-consumer contexts: the short-lived parser worker supplies the main-thread index, and the analysis worker loads its own index. Both use the same same-origin versioned asset and browser cache; this does not add another pronunciation-data request relative to the prior main-thread-plus-analysis-worker topology. The parser worker is terminated after transferring the buffers.

Full validation includes lexeme ordering, ASCII and line boundaries, variant count and size bounds, ARPAbet inventory and stress, syllable counts, duplicate variants, and source header. The editor thread checks transferred buffer sizes, version/header, and offset boundaries/ordering, then copies the owned buffers before installing them. It does not repeat the expensive per-variant validation.

The browser regression measured a 162 ms main-thread long task immediately after the successful asset response with synchronous parsing. In a targeted Chromium run after the worker change, the delayed/retried asset load completed, 12 editor keydown-to-next-animation-frame samples had a 7.1 ms median and 14.5 ms p95, and the page recorded no long tasks. The injected initial 503 and retry resulted in three data requests; a normal load retains the existing two-consumer topology. This is a single test-host observation, not a cross-device guarantee or a claim that typing latency is below 10 ms.

If a browser has no Web Worker support, the existing loader uses the synchronous validation path as a compatibility fallback. That rare fallback can block for the measured parser duration; a cooperative parser fallback or supported-browser policy should be considered only with real platform data. Worker or asset errors remain explicit and retryable.

## Measured asset

- Vendored source lines: 135,167.
- Accepted pronunciations: 132,859 variants for 123,901 lexemes, including 8,961 numbered alternate entries.
- Exact duplicate pronunciations removed: 14.
- Invalid ARPAbet pronunciations: 0.
- Existing normalizer exclusions: 2,293 lexemes.
- Pronunciation asset: 3,707,851 bytes raw; 941,276 bytes gzip.
- Retained byte buffer plus compact offset index: 4,203,459 bytes per initialized context (3,707,851 + 495,608).
- Browser asset and index are static and same-origin; no network request includes lyric content or queried words.

The shared parser's comment and duplicate handling changes the generated suggestion indexes only where source data had been misread: word-list membership is unchanged, and the evaluator confirms unchanged Section 01 suggestion classifier and local-query outcomes. Details are in [`02-accuracy-performance-regression.md`](./02-accuracy-performance-regression.md).
