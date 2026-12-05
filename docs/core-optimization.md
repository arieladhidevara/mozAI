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
- Optional compact binary .moz V2 export, using lossless PNG blobs and a manifest. Legacy export remains available, and the importer detects either format. The V2 manifest can be inspected without decoding image pixels; the current editor still hydrates images when opening a project.
- Transactional local recovery manifests keyed by account and project, SHA-256 deduplicated PNG blobs, legacy recovery fallback, and reference-aware cleanup. Resident images may still be re-encoded and hashed for snapshots.
- Signed, scoped, expiring Base handles omit redundant Base image bytes on repeat Edit/Harmonize requests. Explicit expired-reference failures can retry with the original Base; ambiguous failures cannot. This reduces transport bytes, not necessarily provider token charges.
- Harmonize stages image and object changes before committing, checks stale selections, and rolls back failed commits.
- Large mask bounds scans can run in a lazily initialized worker, with synchronous fallback. Pointer-only overlay updates are coalesced; committed edits retain synchronous rendering.

Verified commit `f51b2c3be154ebd4bb177e09e407d83cb67bd99b`: all three CI workflows passed; core regression suite reported 358 passes, zero failures or skips. This is not a real-device performance benchmark.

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

1. Complete domain-specific state actions and shared asset ownership/revision tracking, beyond the existing copy-on-write and disk caching.
2. Eliminate repeated resident image encoding during recovery, verify multi-tab conflict handling, and implement lazy image hydration on project import.
3. Extend workers to other eligible pixel/encoding workloads; profile render invalidation before changing composition behavior.
4. Reduce startup loading after converting global script ordering dependencies into explicit imports.
5. Reuse semantic context only with provably unchanged inputs; compile prompts by operation with golden tests.
6. Move admin aggregations into PostgreSQL with migrations, indexes, exact totals and cursor pagination.
7. Add durable cross-instance concurrency, provider status reconciliation, and a local-first-compatible result-retention policy.
8. Roll out CSP report-only, validate OAuth and workers, and design encryption key versioning and rate limits.
9. Validate real-device preview/browser fixtures, large projects, persistence, and measured performance before merge.

Do not merge solely because CI passed. Validate the preview and migration compatibility first. No production database migration or deployment was performed.
