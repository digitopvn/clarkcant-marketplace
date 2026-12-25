/**
 * A package version the marketplace refuses to list, for a reason retrying cannot change (missing or invalid
 * manifest, integrity mismatch, unknown version). The pipeline records `code` and `message` on the submission and in
 * the audit log instead of retrying. Anything else thrown during indexing is treated as transient and retried.
 */
export class IndexingRejectedError extends Error {
  readonly code: IndexingRejectionCode;
  readonly details: unknown;

  constructor(code: IndexingRejectionCode, message: string, details?: unknown) {
    super(message);
    this.name = "IndexingRejectedError";
    this.code = code;
    this.details = details;
  }
}

export const INDEXING_REJECTION_CODES = [
  "package_not_found",
  "version_not_found",
  "invalid_packument",
  "missing_integrity",
  "integrity_mismatch",
  "tarball_too_large",
  "invalid_tarball",
  "manifest_missing",
  "manifest_invalid",
  "manifest_mismatch",
  "manifest_too_large",
  "untrusted_tarball_url",
] as const;

export type IndexingRejectionCode = (typeof INDEXING_REJECTION_CODES)[number];

export function isIndexingRejection(error: unknown): error is IndexingRejectedError {
  return error instanceof IndexingRejectedError;
}

/** The error text a rejected submission is stored with: the code, then the reason. */
export function rejectionErrorText(code: IndexingRejectionCode, message: string): string {
  return `${code}: ${message}`;
}

const REJECTION_PREFIXES = INDEXING_REJECTION_CODES.map((code) => `${code}: `);

/**
 * Whether a failed submission's stored error records a deterministic rejection (see {@link rejectionErrorText}) rather
 * than a transient failure that ran out of retries.
 */
export function isRejectionErrorText(error: string | null): boolean {
  return error !== null && REJECTION_PREFIXES.some((prefix) => error.startsWith(prefix));
}

/** The error text of a submission that was recorded but never put on the ingest queue. */
export const NOT_QUEUED_ERROR_TEXT = "could not be queued for indexing";

/** What a submitter is told about a failure that is not one of the above. */
export const INTERNAL_FAILURE_TEXT = "indexing could not be finished; submit the version again to retry";

/**
 * The failure reason a submitter may see. Rejections are written for them; any other stored error is whatever the
 * indexer caught, which can quote SQL with its bound values, so it is replaced. Applied on read, so it also covers
 * rows stored earlier; the raw text stays in the submission row and the audit log for operators.
 */
export function publicFailureText(error: string | null): string | null {
  if (error === null || error === NOT_QUEUED_ERROR_TEXT || isRejectionErrorText(error)) return error;
  return INTERNAL_FAILURE_TEXT;
}
