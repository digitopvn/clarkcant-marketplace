# Indexing pipeline and extending it

Indexing turns an npm package version into an immutable `package_versions` row, a public listing and search entry.
The code lives in `packages/marketplace/src/indexing`; the jobs Worker (`apps/jobs`) runs it durably.

## How packages arrive

| Source | Path |
| --- | --- |
| Discovery cron (`17 */6 * * *` in `apps/jobs/wrangler.jsonc`) | `discoverNpmPackages` searches npm for the keywords in `DISCOVERY_KEYWORDS` (`clarkcant`, `clarkcant-widget`) and creates a system submission for each unseen `name@latest` (see below) |
| Publisher submission | `POST /api/v1/publish/submit` (scope `packages:submit`), the CLI or MCP |
| Local development | `pnpm index:local <name>@<version> --tarball <file.tgz>` (below) |

Discovery skips a `name@version` that is already indexed, has a submission in flight (`queued`, `indexing`), or has a
`failed` submission. A version is immutable, so a failure (a rejection, or retries exhausted) would only repeat;
after fixing the cause (for example a transient npm outage), resubmit explicitly through the publish API, CLI or MCP.
Lookups are batched in `IN` lists of at most 90 names (`d1-limits.ts`; D1 binds at most 100 parameters per
statement), and one run queues at most `MAX_QUEUED_PER_RUN` (100) new submissions; the rest are picked up by the next
run. That keeps a run far below D1's 1000-queries-per-invocation limit.

Each submission becomes an `index-package` message on the ingest queue. `handleIngestMessage` starts an
`IndexPackageWorkflow` instance keyed by the submission id; failed messages retry and then land in the
dead-letter queue (`*-ingest-*-dlq`).

## Stages

`indexPackage` (`index-package.ts`) runs each stage through a `StepRunner`: Workflow steps in the jobs Worker
(durable and retried per step), inline in tests and `index:local`.

1. **resolve**: fetch the packument and pin the exact version (`npm-registry.ts`). Tarball URLs must point at the
   configured registry (`untrusted_tarball_url` otherwise).
2. **ingest**: download the tarball (size-capped), verify the registry's sha512 `integrity`
   (`integrity.ts`), untar in memory (`tar-reader.ts`), find and validate the ClarkCant manifest
   (`manifest-validation.ts` accepts `schemaVersion` 1, 2 and 3, subject to the marketplace's
   [package id rule](#package-ids)), measure the archive's runtime
   content digest for ClarkCant's directory (`runtime-content-digest.ts`, see [the directory feed](directory-feed.md)),
   sanitize the README, store preview images in R2, and write the immutable version row with its
   `package_version_artifacts` row. An already indexed version is never rewritten; if it has no artifact row yet, it
   is downloaded again only to measure it.
3. **social card**: render the package card (`social-card.ts`, SVG).
4. **finalize**: move the latest pointer, refresh the FTS index (which also carries the ClarkCant package id), close the submission, write the audit record. The
   pointer follows npm's `latest` dist-tag but only moves forward in semver order, with a compare-and-set on the
   value it read, so a stale Workflow run that finishes late never rolls it back.

Resource limits in the ingest stage (`package-archive.ts`, `tar-reader.ts`, `index-package.ts`):

| Limit | Value | When exceeded |
| --- | --- | --- |
| Tarball download | 25 MiB | rejected, `tarball_too_large` |
| Uncompressed archive read | 128 MiB, 20,000 entries | rejected, `invalid_tarball` |
| Bytes kept in memory (manifests, READMEs, previews) | about 17 MiB | rejected, `invalid_tarball` |
| Previews | first `cover.*` plus 7 others, 5 MiB each, 16 MiB total, first copy of a path wins | extra previews are skipped |
| README source | 256 KiB | README omitted; `readme` warn check records why |
| Rendered README HTML | 512 KiB | HTML omitted (source kept); `readme` warn check |
| `clarkcant.json` | 256 KiB | rejected, `manifest_invalid` |
| Permission rows per version | 2048 | rejected, `manifest_too_large` |

README limits never fail the version: the README is a deterministic fact of an immutable version, so retrying
could only repeat the result. The HTML cap keeps the version row well under D1's 2 MB row limit.

A package that fails a check is rejected with an `IndexingRejectedError` code (`indexing-errors.ts`:
`package_not_found`, `integrity_mismatch`, `manifest_invalid`, `manifest_too_large`, `tarball_too_large`, `invalid_packument` for a
malformed tarball URL, …) recorded on the submission; nothing is published.

## Package ids

ClarkCant's manifest contract accepts any string as a package `id`. Ids are shown to people and put into what they say
to their agent, so the marketplace lists a new npm package only under a reverse-DNS id (`isReverseDnsPackageId` in
`packages/contracts/src/package-id.ts`). A package already listed under another id keeps publishing under that one.
The rule sits in `manifest-validation.ts`, not in the mirrored contract, so stored versions stay readable and the
mirror still reaches ClarkCant's verdicts. The "ask Clark" sentence is offered for a shorter subset
(`packages/seo/src/ask-clark.ts`).

## What indexing establishes, and what it does not

A newly indexed package is `listed`: it **passed automated checks** (manifest and integrity) and was **not reviewed
by a person**. `featured` is set by curators; `hidden` and `rejected` remove a package from every public surface.
npm provenance (attestations, signature key ids) is **recorded when present, not verified** by the marketplace. See
[security boundaries](security-boundaries.md#curation-and-trust).

## `pnpm index:local`

```sh
pnpm db:migrate:local
pnpm index:local @scope/widget@1.2.0 --tarball ./widget-1.2.0.tgz
```

`scripts/index-local.mjs` runs the same pipeline against the **local** D1 and R2 (the state `pnpm dev` uses), with an
in-process npm-compatible registry built from the tarball itself. It never contacts npm or remote resources. Create
the tarball with `npm pack` in the package's directory.

## Keeping the manifest mirror in sync with ClarkCant

`packages/contracts/src/manifest.ts` copies ClarkCant's manifest contract rather than importing it, so the two can
drift. `fixtures/upstream/clarkcant/` records ClarkCant at one commit, in both directions:

- **Manifests ClarkCant ships**: every `examples/reference-apps/*` and `examples/themes/*` manifest, the manifests
  under `apps/web/e2e/fixtures/` (including `schemaVersion` 1 files), and the one `clark widget init --template
  blank` writes, each with ClarkCant's verdict on it.
- **Manifests ClarkCant refuses**: `verdicts.json`, a corpus of hostile variants of a few of those manifests (a field
  deleted, set to the wrong type, an empty or out-of-range value, a duplicated entry, an unknown field), each with the
  verdict of ClarkCant's real `parseManifest` (`packages/core/src/widget-package.ts`).

- **What ClarkCant's directory computes**: `fixtures/upstream/clarkcant-directory/` holds committed archives
  (`scripts/build-content-digest-fixtures.mjs` writes them), ClarkCant's `inspectNpmTarball` result for each
  (`content-digests.json`), and the directory entry `clark widget publish`'s mapping builds for every shipped manifest
  under ClarkCant's `directoryEntrySchema` (`directory-entries.json`). See [the directory feed](directory-feed.md).

`UPSTREAM.json` records the repository, the full commit SHA, each file's source path, sha256 and verdict, the sha256 and
size of `verdicts.json`, and the sha256 of the ClarkCant contract sources the mirror follows.

- `pnpm contract:check` proves the recordings are byte-for-byte what `UPSTREAM.json` lists and that the mirror reaches
  ClarkCant's verdict on every shipped manifest and every hostile variant: it accepts what ClarkCant accepts and
  refuses what ClarkCant refuses. It also requires the marketplace to build exactly the directory entries ClarkCant
  built. It is part of `pnpm test`, so `pnpm verify` and CI run it.
- `packages/marketplace/test/runtime-content-digest.test.ts` requires the marketplace's digest (or refusal) of every
  committed archive to equal ClarkCant's.
- `packages/marketplace/test/indexing-upstream-manifests.test.ts` packs each reference app, the blank template and the
  version 3 project instructions package with `npm pack` and indexes it through the real pipeline against D1.
- [Example ledger](../fixtures/widgets/example-ledger/clarkcant.json) exercises the development host's
  [`artifact-kinds` manifest](https://github.com/digitopvn/clarkcant/blob/7121083fd4bbc0f7e9269a6886b00334728917aa/packages/contracts/test/artifact-library.spec.ts#L42-L54).
  It adds a publisher for directory listing and ships a file rule with an exact MIME type. Its npm metadata comes
  from the host CLI. The fixture stays outside the generated `main` recordings, so the weekly comparison still
  checks the stable contract. The manifest tests and `directory-feed.test.ts` cover the additional facet.
- The **Upstream ClarkCant contract** workflow (`.github/workflows/upstream-contract.yml`) runs weekly and on demand.
  It checks out ClarkCant's `main`, runs the sync in check mode (`--check`, which writes nothing) and fails when a
  contract source hash, a shipped manifest or any verdict differs from the pin, or when a contract source is gone. It
  then opens one issue titled "ClarkCant's manifest contract moved away from the marketplace's pin", or comments on it
  if it is already open, with the drift report. When the check cannot run at all (ClarkCant's checkout or install
  fails, its reader moved, the script crashes) it reports that on the same issue. GitHub runs scheduled workflows only
  from the repository's default branch, and offers the manual trigger only for workflows present there, so the check
  runs only once this file is on the default branch.

To refresh, with a clean ClarkCant checkout at the commit to pin and its dependencies installed (`pnpm install`):

```sh
pnpm contract:sync --from ../clarkcant --check   # report what changed, write nothing
pnpm contract:sync --from ../clarkcant           # refresh; refuses if the contract or a verdict changed
pnpm contract:sync --from ../clarkcant --accept  # refresh after porting the change
pnpm contract:check
```

The script reads the manifests from the checkout's `HEAD`, runs the checkout's own CLI for the blank template and its
own manifest reader for the verdicts, and refuses when the CLI, contracts or core packages have uncommitted changes.
When a contract source hash or a verdict changed it exits non-zero and writes nothing, unless `--accept` is passed.
Read that diff in ClarkCant (`install.ts`, `primitives.ts`, `grants.ts`, `network-origin.ts`, `browser-token.ts`,
the `service-*` modules, `resource-profiles.ts`, `widget-package.ts`; for the directory `directory.ts`,
`declared-reach.ts`, `package-fetch.ts` and the entry mapping in `core/src/directory-entry-of.ts`), port it to `manifest.ts`,
`directory.ts` or `runtime-content-digest.ts` with a test, then refresh with `--accept` and run `pnpm verify`. A
changed digest or entry counts as a contract change. To add a digest case, add it to
`scripts/build-content-digest-fixtures.mjs`, run it, then refresh. Never edit the recordings by hand; the check fails on any change.

## Extending

- **A new check**: add it to the ingest stage, throw `IndexingRejectedError` with a new code (extend
  `IndexingRejectionCode`), and cover it in `packages/marketplace/test` with a real tarball fixture. Checks must be
  deterministic: Workflow steps are retried, so a step must produce the same result on replay.
- **A new source** (another registry, a webhook): produce submissions with `createSystemSubmission` and
  `enqueueIngest` (`submissions.ts`) instead of indexing directly, so retries, audit and idempotency stay in one
  place. Treat every external response as untrusted input and validate it with contracts.
- **New derived data**: keep stage results small JSON values (Workflows persist them); store blobs in R2 via
  `packages/media`. Never mutate an existing `package_versions` row; a new version is a new row.
