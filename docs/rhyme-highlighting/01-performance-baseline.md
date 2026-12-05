# Section 01 — Corrected Performance Baseline

Corrected machine-readable results: [01-performance-baseline-corrected.json](./01-performance-baseline-corrected.json). The original measurements remain in [01-performance-baseline.json](./01-performance-baseline.json) as historical, provisional data.

## Environment and fixture integrity

- Node: `v22.23.5` (within package engine `>=22.12 <23`)
- Windows x64; AMD Ryzen 9 9955HX 16-Core Processor
- 5 warm-ups and 30 warm measured iterations
- Every document has exactly the requested number of one-word lines.
- Each line and decoration-token ID is unique and deterministic. The benchmark worker asserts the generated and analyzed counts before reporting.
- Both repeated and diverse vocabularies are measured.

Cold pronunciation and first full decoration are measured separately in fresh child Node processes after module import. Warm medians and p95 use the same process after the cold operation, warm-ups, and 30 samples. Cold figures are one sample each and include neither process startup nor module loading.

## Warm measurements

Each cell is median / p95 milliseconds.

| Words | Vocabulary | Tokenization | Pronunciation lookup | Family grouping | Decoration-data generation |
|---:|---|---:|---:|---:|---:|
| 100 | Repeated | 0.014 / 0.026 | 0.041 / 0.138 | 0.007 / 0.010 | 0.159 / 0.274 |
| 100 | Diverse | 0.016 / 0.025 | 0.053 / 0.154 | 0.008 / 0.017 | 0.158 / 0.270 |
| 500 | Repeated | 0.057 / 0.118 | 0.123 / 0.227 | 0.032 / 0.049 | 0.613 / 1.271 |
| 500 | Diverse | 0.075 / 0.218 | 0.124 / 0.235 | 0.029 / 0.046 | 0.539 / 1.094 |
| 1,000 | Repeated | 0.053 / 0.211 | 0.204 / 0.301 | 0.038 / 0.080 | 1.075 / 1.795 |
| 1,000 | Diverse | 0.060 / 0.143 | 0.147 / 0.278 | 0.039 / 0.087 | 0.982 / 1.572 |
| 5,000 | Repeated | 0.243 / 0.598 | 0.655 / 0.739 | 0.248 / 0.336 | 6.894 / 10.157 |
| 5,000 | Diverse | 0.170 / 0.510 | 0.635 / 0.736 | 0.247 / 0.310 | 6.819 / 13.745 |
| 10,000 | Repeated | 0.349 / 0.452 | 1.240 / 1.481 | 0.528 / 0.842 | 14.230 / 24.185 |
| 10,000 | Diverse | 0.382 / 0.610 | 1.363 / 1.599 | 0.526 / 0.756 | 14.413 / 20.608 |

## Cold measurements

One sample per scenario, milliseconds:

| Words | Vocabulary | Cold pronunciation lookup | First full decoration with cold pronunciation cache |
|---:|---|---:|---:|
| 100 | Repeated | 1.070 | 1.582 |
| 100 | Diverse | 0.957 | 2.146 |
| 500 | Repeated | 1.860 | 2.942 |
| 500 | Diverse | 2.084 | 2.863 |
| 1,000 | Repeated | 1.369 | 4.578 |
| 1,000 | Diverse | 1.348 | 4.154 |
| 5,000 | Repeated | 5.177 | 16.260 |
| 5,000 | Diverse | 4.712 | 15.393 |
| 10,000 | Repeated | 5.814 | 28.207 |
| 10,000 | Diverse | 5.703 | 28.839 |

The previous benchmark reused 100 line IDs, which distorted its 500–10,000-word results. The final corrected 10,000-word decoration medians are 14.230 ms (repeated) and 14.413 ms (diverse), above the product’s 10 ms optimization target. This is an in-process synthetic measurement, not editor keystroke latency, and should prompt later performance investigation rather than premature algorithm changes in this audit section.

## Scope and limitations

Measurements cover tokenization, pronunciation calls, family grouping, and decoration-data generation. They exclude browser geometry, DOM rendering, actual typing latency, incremental edits, dictionary loading, and memory. A cold sample is one observation and should not be treated as a stable p95.

## Reproduce

```powershell
$env:RHYME_AUDIT_COMMIT_SHA=(git rev-parse HEAD)
npx tsx scripts/measure-rhyme-performance.ts
```

The benchmark launches fresh Node workers for cold samples and writes `01-performance-baseline-corrected.json`; it does not overwrite the provisional report.
