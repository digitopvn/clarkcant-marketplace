import type { SubmissionListing, SubmissionReport, SubmissionStatus } from "@marketplace/contracts";
import { packagePath } from "@marketplace/page-engine/html";
import { useCallback, useEffect, useState } from "react";

import { describeError, requestJson } from "./request";
import { Button, Card, Notice, formatDate } from "./ui";

const STATUS_LABELS: Record<SubmissionStatus, string> = {
  queued: "Waiting to be indexed",
  indexing: "Being indexed",
  indexed: "Indexed",
  failed: "Failed",
};

/** Where an indexed version shows up, in the words of `clark-market status`. */
function listingSentence(listing: SubmissionListing, version: string | null): string {
  if (!listing.public) return "Not public on the marketplace: it is not listed, or a curator hid or rejected it.";
  if (!listing.directory) {
    return version === null
      ? "On the marketplace. This submission did not record which version it indexed, so its directory status is unknown."
      : "On the marketplace. ClarkCant's directory has not checked this version yet.";
  }
  if (listing.directory.listed) return "On the marketplace and in ClarkCant's directory.";
  return `On the marketplace, but not in ClarkCant's directory: ${listing.directory.reason}`;
}

function SubmissionItem({ submission }: { submission: SubmissionReport }) {
  const { packageName, version, status, error, listing } = submission;
  return (
    <li className="py-3 wrap-anywhere">
      <p className="font-medium">
        {listing?.public ? <a href={packagePath(packageName)}>{packageName}</a> : packageName}{" "}
        <span className="font-mono text-xs text-muted">{version ?? (status === "indexed" ? "version not recorded" : "latest version")}</span>
      </p>
      <p className="text-xs text-muted">
        {STATUS_LABELS[status]} · submitted {formatDate(submission.createdAt)}
      </p>
      {status === "failed" && error && <p className="mt-1 text-warning">Reason: {error}</p>}
      {listing && <p className="mt-1">{listingSentence(listing, version)}</p>}
    </li>
  );
}

/** What became of each version this account submitted, so a publisher never has to guess why one is missing. */
export default function SubmissionsSection() {
  const [items, setItems] = useState<SubmissionReport[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(true);

  const load = useCallback(async () => {
    setPending(true);
    setError(null);
    try {
      setItems((await requestJson<{ items: SubmissionReport[] }>("/api/v1/publish/submissions")).items);
    } catch (caught) {
      setError(describeError(caught));
    } finally {
      setPending(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Card title="Your submissions" description="Versions you asked the marketplace to index, newest first.">
      {items === null ? (
        !error && <Notice tone="info">Loading your submissions…</Notice>
      ) : items.length === 0 ? (
        <p className="text-sm text-muted">
          You have not submitted a package yet. The <a href="/publish">publisher guide</a> shows how.
        </p>
      ) : (
        <ul className="divide-y divide-line text-sm">
          {items.map((submission) => (
            <SubmissionItem key={submission.id} submission={submission} />
          ))}
        </ul>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      <Button tone="secondary" className="mt-3" disabled={pending} onClick={() => void load()}>
        {pending ? "Checking…" : "Check submissions again"}
      </Button>
    </Card>
  );
}
