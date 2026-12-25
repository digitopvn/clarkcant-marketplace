import type { Actor } from "@marketplace/contracts";
import { packageSubmissions, packages } from "@marketplace/db";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { getSubmission, indexPackage, listSubmissions, submitPackage, type MarketplaceDeps, type NpmRegistry } from "../src";
import {
  ANONYMOUS_ACTOR,
  FIXTURE_NAME,
  createAccount,
  fixtureRegistry,
  indexingDeps,
  resetIndexingState,
} from "./support/indexing-fixtures";

let deps: MarketplaceDeps;
let publisher: Actor;

beforeEach(async () => {
  deps = indexingDeps();
  await resetIndexingState(deps);
  publisher = await createAccount(deps);
});

async function submit(actor: Actor, name: string, version?: string) {
  return (await submitPackage(deps, actor, { name, version }, { enqueue: false })).submission;
}

async function submitAndIndex(actor: Actor, registry: NpmRegistry, name: string) {
  const submission = await submit(actor, name);
  await indexPackage(deps, { submissionId: submission.id, packageName: name }, { registry });
  return submission.id;
}

/** A second npm package declaring the example's ClarkCant package id. */
const OTHER_NAME = "@clarkcant/example-frame-widget-fork";

describe("a publisher's own submissions", () => {
  it("lists only the caller's submissions, newest first, with why one failed", async () => {
    const registry = await fixtureRegistry([{ variant: "missingManifest" }]);
    const failed = await submitAndIndex(publisher, registry, "@clarkcant/example-no-manifest");
    const queued = await submit(publisher, "clock-widget", "2.0.0");
    const stranger = await createAccount(deps);
    await submit(stranger, "notes-widget");
    const curator = await createAccount(deps, { admin: true });

    const mine = await listSubmissions(deps, publisher);
    expect(mine.map((item) => item.id)).toEqual([queued.id, failed]);
    expect(mine[0]).toMatchObject({ status: "queued", error: null, listing: null });
    expect(mine[1]).toMatchObject({ status: "failed", listing: null });
    expect(mine[1]?.error).toContain("clarkcant.json");
    // The list is the caller's own, so curators see only theirs too.
    expect(await listSubmissions(deps, curator)).toEqual([]);
  });

  it("shows rejections as they are and never an internal error, on rows stored earlier too", async () => {
    const internal = 'indexing failed after retries: Failed query: insert into "package_versions" values (?, ?) params: pv_1,secret-value';
    const rejection = "manifest_missing: the package has no clarkcant.json at its root";
    const stored = [internal, rejection, "could not be queued for indexing", "D1_ERROR: database is locked"];
    const ids: string[] = [];
    for (const [index, error] of stored.entries()) {
      const { id } = await submit(publisher, `package-${String(index)}`);
      await deps.db.update(packageSubmissions).set({ status: "failed", error }).where(eq(packageSubmissions.id, id));
      ids.push(id);
    }
    const generic = "indexing could not be finished; submit the version again to retry";
    const expected = [generic, rejection, "could not be queued for indexing", generic];

    const shown = await Promise.all(ids.map(async (id) => (await getSubmission(deps, publisher, id)).error));
    expect(shown).toEqual(expected);
    const listed = new Map((await listSubmissions(deps, publisher)).map((item) => [item.id, item.error]));
    expect(ids.map((id) => listed.get(id))).toEqual(expected);
  });

  it("needs account:read or packages:submit to read one, unless the caller curates", async () => {
    const { id } = await submit(publisher, "clock-widget", "1.0.0");
    const narrow: Actor = { ...publisher, scopes: ["packages:read"] };
    await expect(getSubmission(deps, narrow, id)).rejects.toMatchObject({ code: "forbidden" });
    await expect(getSubmission(deps, ANONYMOUS_ACTOR, id)).rejects.toMatchObject({ code: "unauthorized" });
    for (const scope of ["account:read", "packages:submit"] as const) {
      await expect(getSubmission(deps, { ...publisher, scopes: [scope] }, id)).resolves.toMatchObject({ id });
    }
    const curator = await createAccount(deps, { admin: true });
    await expect(getSubmission(deps, { ...curator, scopes: ["packages:curate"] }, id)).resolves.toMatchObject({ id });
  });

  it("claims nothing about a version when the submission did not record which one it indexed", async () => {
    const id = await submitAndIndex(publisher, await fixtureRegistry([{ variant: "valid" }]), FIXTURE_NAME);
    await deps.db.update(packageSubmissions).set({ version: null }).where(eq(packageSubmissions.id, id));

    await expect(getSubmission(deps, publisher, id)).resolves.toMatchObject({
      version: null,
      listing: { public: true, directory: null },
    });
  });

  it("needs a signed-in account with account:read or packages:submit", async () => {
    await expect(listSubmissions(deps, ANONYMOUS_ACTOR)).rejects.toMatchObject({ code: "unauthorized" });
    await expect(listSubmissions(deps, { ...publisher, scopes: ["packages:read"] })).rejects.toMatchObject({ code: "forbidden" });
    await expect(listSubmissions(deps, { ...publisher, scopes: ["account:read"] })).resolves.toEqual([]);
    await expect(listSubmissions(deps, { ...publisher, scopes: ["packages:submit"] })).resolves.toEqual([]);
  });

  it("gives every submitter their own submission for the same version", async () => {
    const first = await submit(publisher, "clock-widget", "1.0.0");
    const other = await createAccount(deps);
    const second = await submitPackage(deps, other, { name: "clock-widget", version: "1.0.0" }, { enqueue: false });

    expect(second.created).toBe(true);
    expect(second.submission.id).not.toBe(first.id);
    await expect(getSubmission(deps, other, second.submission.id)).resolves.toMatchObject({ status: "queued" });
    await expect(getSubmission(deps, other, first.id)).rejects.toMatchObject({ code: "not_found" });
    expect((await listSubmissions(deps, other)).map((item) => item.id)).toEqual([second.submission.id]);
  });

  it("records the version that was indexed and says it is in ClarkCant's directory", async () => {
    const id = await submitAndIndex(publisher, await fixtureRegistry([{ variant: "valid" }]), FIXTURE_NAME);
    const report = {
      id,
      version: "1.0.0",
      status: "indexed",
      listing: { public: true, directory: { listed: true, reason: null } },
    };
    expect(await listSubmissions(deps, publisher)).toMatchObject([report]);
    await expect(getSubmission(deps, publisher, id)).resolves.toMatchObject(report);
  });

  it("says why an indexed version is not in ClarkCant's directory", async () => {
    const registry = await fixtureRegistry([{ variant: "valid" }, { variant: "sameIdOtherName" }]);
    await submitAndIndex(await createAccount(deps), registry, FIXTURE_NAME);
    const id = await submitAndIndex(publisher, registry, OTHER_NAME);

    const [report] = await listSubmissions(deps, publisher);
    expect(report).toMatchObject({ id, status: "indexed", listing: { public: true, directory: { listed: false } } });
    expect(report?.listing?.directory?.reason).toContain(`"${FIXTURE_NAME}" holds the ClarkCant package id`);
  });

  it("only says that a package without a public page is not public", async () => {
    const id = await submitAndIndex(publisher, await fixtureRegistry([{ variant: "valid" }]), FIXTURE_NAME);
    await deps.db.update(packages).set({ curationStatus: "hidden" }).where(eq(packages.name, FIXTURE_NAME));

    await expect(getSubmission(deps, publisher, id)).resolves.toMatchObject({ listing: { public: false, directory: null } });
  });
});
