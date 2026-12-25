import type { Submission, SubmissionListing, SubmissionReport } from "@marketplace/contracts";
import { packageVersions, packages, type packageSubmissions } from "@marketplace/db";
import { and, inArray } from "drizzle-orm";

import { MAX_IN_LIST_PARAMETERS, chunked } from "../d1-limits";
import type { MarketplaceDeps } from "../deps";
import { directoryStatusesOf, type StoredVersionRef } from "../directory/directory-status";
import { isPubliclyVisible } from "../packages/package-rows";
import { publicFailureText } from "./indexing-errors";

type SubmissionRow = typeof packageSubmissions.$inferSelect;

export function toSubmission(row: SubmissionRow): Submission {
  return {
    id: row.id,
    packageName: row.packageName,
    version: row.version,
    status: row.status,
    error: publicFailureText(row.error),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** A submission row plus, once it is indexed, where its version shows up. Callers have already authorized the read. */
export async function toSubmissionReports(
  deps: MarketplaceDeps,
  rows: readonly SubmissionRow[],
): Promise<SubmissionReport[]> {
  const listings = await listingsOf(deps, rows.filter((row) => row.status === "indexed"));
  return rows.map((row) => toReport(row, listings));
}

/** {@link toSubmissionReports} for one row. */
export async function toSubmissionReport(deps: MarketplaceDeps, row: SubmissionRow): Promise<SubmissionReport> {
  return toReport(row, await listingsOf(deps, row.status === "indexed" ? [row] : []));
}

function toReport(row: SubmissionRow, listings: ReadonlyMap<string, SubmissionListing>): SubmissionReport {
  return { ...toSubmission(row), listing: listings.get(row.id) ?? null };
}

async function listingsOf(deps: MarketplaceDeps, rows: readonly SubmissionRow[]): Promise<Map<string, SubmissionListing>> {
  if (rows.length === 0) return new Map();
  const found: { id: string; name: string; latestVersion: string | null }[] = [];
  for (const group of chunked([...new Set(rows.map((row) => row.packageName))])) {
    found.push(
      ...(await deps.db
        .select({ id: packages.id, name: packages.name, latestVersion: packages.latestVersion })
        .from(packages)
        .where(and(inArray(packages.name, group), isPubliclyVisible()))),
    );
  }
  const publicPackages = new Map(found.map((row) => [row.name, row]));

  // Submissions indexed before the resolved version was recorded on them are read as the package's latest.
  const wanted = rows.flatMap((row) => {
    const pkg = publicPackages.get(row.packageName);
    const version = row.version ?? pkg?.latestVersion;
    return pkg && version ? [{ submissionId: row.id, packageId: pkg.id, npmName: pkg.name, version }] : [];
  });

  const versions = new Map<string, StoredVersionRef>();
  // Each query binds one package id and one version per submission, so half the limit fits.
  for (const group of chunked(wanted, Math.floor(MAX_IN_LIST_PARAMETERS / 2))) {
    const stored = await deps.db
      .select({
        versionId: packageVersions.id,
        packageRowId: packageVersions.packageId,
        version: packageVersions.version,
        manifest: packageVersions.manifest,
      })
      .from(packageVersions)
      .where(
        and(
          inArray(packageVersions.packageId, [...new Set(group.map((item) => item.packageId))]),
          inArray(packageVersions.version, [...new Set(group.map((item) => item.version))]),
        ),
      );
    for (const item of group) {
      const match = stored.find((row) => row.packageRowId === item.packageId && row.version === item.version);
      if (!match) continue;
      versions.set(item.submissionId, {
        versionId: match.versionId,
        packageRowId: match.packageRowId,
        npmName: item.npmName,
        npmVersion: match.version,
        manifest: match.manifest,
      });
    }
  }

  const statuses = await directoryStatusesOf(deps, [...versions.values()]);
  return new Map(
    rows.map((row) => {
      const version = versions.get(row.id);
      const status = version ? statuses.get(version.versionId) : undefined;
      return [
        row.id,
        {
          public: publicPackages.has(row.packageName),
          directory: status ? { listed: status.listed, reason: status.reason } : null,
        },
      ];
    }),
  );
}
