import type { PackageDirectoryStatus } from "@marketplace/contracts";
import { packageVersionArtifacts } from "@marketplace/db";
import { eq, inArray } from "drizzle-orm";

import { chunked } from "../d1-limits";
import type { MarketplaceDeps } from "../deps";
import { directoryListingOf } from "./directory-listing";
import { packageIdHolders } from "./package-id-owners";

export interface StoredVersionRef {
  versionId: string;
  packageRowId: string;
  npmName: string;
  npmVersion: string;
  manifest: unknown;
}

/** The stored measurement of one version, or null when it has not been measured yet. */
export async function versionArtifactOf(deps: MarketplaceDeps, versionId: string) {
  const [row] = await deps.db
    .select()
    .from(packageVersionArtifacts)
    .where(eq(packageVersionArtifacts.packageVersionId, versionId))
    .limit(1);
  return row ?? null;
}

/**
 * How each version appears in ClarkCant's directory feed, with the reason when it does not, by version id. A version
 * the backfill has not measured yet has no entry. A fixed handful of queries however many versions are asked about.
 */
export async function directoryStatusesOf(
  deps: MarketplaceDeps,
  versions: readonly StoredVersionRef[],
): Promise<Map<string, PackageDirectoryStatus>> {
  const artifacts = new Map<string, typeof packageVersionArtifacts.$inferSelect>();
  for (const group of chunked(versions.map((version) => version.versionId))) {
    const rows = await deps.db
      .select()
      .from(packageVersionArtifacts)
      .where(inArray(packageVersionArtifacts.packageVersionId, group));
    for (const row of rows) artifacts.set(row.packageVersionId, row);
  }
  const ids = [...artifacts.values()].flatMap((artifact) => (artifact.manifestId === null ? [] : [artifact.manifestId]));
  const holders = await packageIdHolders(deps, ids);

  const statuses = new Map<string, PackageDirectoryStatus>();
  for (const version of versions) {
    const artifact = artifacts.get(version.versionId);
    if (!artifact) continue;
    // Previews do not change whether a version is listed, so the status needs no absolute URLs.
    const listing = directoryListingOf({ ...version, ...artifact }, holders, {});
    statuses.set(version.versionId, {
      packageId: artifact.manifestId,
      contentDigest: artifact.contentDigest,
      sizeBytes: artifact.sizeBytes,
      listed: listing.listed,
      reason: listing.listed ? null : listing.reason,
    });
  }
  return statuses;
}

/** {@link directoryStatusesOf} for one version; null when it has not been measured yet. */
export async function directoryStatusOf(deps: MarketplaceDeps, version: StoredVersionRef): Promise<PackageDirectoryStatus | null> {
  return (await directoryStatusesOf(deps, [version])).get(version.versionId) ?? null;
}
