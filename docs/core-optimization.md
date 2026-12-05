# Core optimization rollout

## Compatibility contract

- Preserve local-first editing, existing object and option IDs, non-destructive masks, Base geometry and current visible composition.
- Do not change AI image prompts or provider quality defaults merely to reduce input size.
- Existing .moz V1 stays readable. Never discard a referenced image during migration or cache eviction.
- Do not change production database or cloud image retention policy without explicit migration and preview validation.
- User interface and ordinary workflows should remain unchanged.

## Implemented in this branch

- Cache only immutable Base JPEG encodings by canvas identity and dimensions. Mutable compositions bypass the cache.
- Portable save warns when an export exceeds the existing 300,000,000 byte reopen limit, but still downloads the complete backup and does not mark the workspace safely saved. No existing export ability is removed. PNG dimensions are preflighted before decoding.
- Recovery retries after its first write failure and distinguishes pending from fully persisted revisions.
- Reserve image requests atomically using account/environment/project/operation/request ID. Distinct steps in one usage operation retain separate request IDs. Duplicate transport requests return a conflict instead of calling the provider twice. This does not guarantee provider-side exactly-once execution or recover lost generated image bytes.
- Provider timeouts are reported as ambiguous; do not automatically retry.
- Opt-in local performance measurements; no extra telemetry network requests.

## Measure in a preview

In browser DevTools:
```js
MozAIPerformance.enable();
MozAIPerformance.clear();
// Perform edits, save/open a project and generate a regional edit.
MozAIPerformance.report();
MozAIPerformance.disable();
```

Collect render, regional/full encoding, project save/open and recovery p50/p95 timings on identical fixtures before/after each change. Use mock AI for regression runs. Benchmark projects with 10/50/200 objects, multiple resolutions and hundreds of options. Include mobile, reload, imported old projects, concurrent edits and provider failure. Do not invent benchmark results.

## Remaining migrations (do not enable without validation)

1. Extract domain-specific state actions and shared asset ownership, use copy-on-write and revision tracking.
2. Make incremental project persistence transactional, key recovery per project, keep V1 importer and migration tests.
3. Introduce a portable binary V2 archive and lazy decoding, maintain V1 compatibility and verify output equivalence.
4. Move eligible pixel/encoding workloads to workers with a synchronous compatibility fallback. Separate overlay and composition invalidation.
5. Reduce startup loading only after converting global script ordering dependencies into explicit imports.
6. Scope signed provider file references and test expiration/fallback; do not claim a token discount from file upload reuse. Reuse semantic identity only when unchanged.
7. Compile prompts by operation with golden tests. Prepare Harmonize object changes off the live graph and commit atomically.
8. Move admin aggregations into PostgreSQL with migrations, indexes and exact totals plus cursor pagination.
9. Add durable cross-instance concurrency, provider status reconciliation, and an explicit result-retention policy compatible with local-first projects.
10. Roll out CSP in report-only mode, verify OAuth and workers; design encryption key versioning and rate limits.
11. Gate merge on existing tests, new regression tests, preview/browser fixture runs, data-loss checks and measured performance. Roll back one phase at a time.

Do not merge this branch merely because source changes are committed. Validate the regression suite and a preview first.
