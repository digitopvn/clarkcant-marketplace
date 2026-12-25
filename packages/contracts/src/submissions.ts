import { z } from "zod";

import { semverSchema } from "./manifest";
import { packageNameSchema } from "./packages";

export const submissionStatusSchema = z.enum(["queued", "indexing", "indexed", "failed"]);
export type SubmissionStatus = z.infer<typeof submissionStatusSchema>;

/** Ask the marketplace to (re)index an npm package. Omitting `version` means "the current `latest` dist-tag". */
export const submitPackageInputSchema = z.object({
  name: packageNameSchema,
  version: semverSchema.optional(),
});
export type SubmitPackageInput = z.infer<typeof submitPackageInputSchema>;

export const submissionSchema = z.object({
  id: z.string(),
  packageName: z.string(),
  version: z.string().nullable(),
  status: submissionStatusSchema,
  error: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Submission = z.infer<typeof submissionSchema>;

/**
 * What became of an indexed version, so its submitter can tell why the package does or does not show up. Only the
 * submitter and curators ever receive it, as part of a submission.
 */
export const submissionListingSchema = z.object({
  /** False while the package has no public page: it is not listed yet, or a curator hid or rejected it. */
  public: z.boolean(),
  /**
   * The version's place in ClarkCant's directory; null when the package is not public, the version is not measured
   * yet, or the submission did not record which version it indexed (submissions indexed before versions were recorded).
   */
  directory: z.object({ listed: z.boolean(), reason: z.string().nullable() }).nullable(),
});
export type SubmissionListing = z.infer<typeof submissionListingSchema>;

export const submissionReportSchema = submissionSchema.extend({
  /** Null until the version is indexed. */
  listing: submissionListingSchema.nullable(),
});
export type SubmissionReport = z.infer<typeof submissionReportSchema>;

/** Message placed on the ingest queue. Kept minimal: consumers re-read state from D1 rather than trusting it. */
export const ingestMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("index-package"), submissionId: z.string().min(1), packageName: packageNameSchema }),
  z.object({ type: z.literal("discover"), source: z.literal("npm-search") }),
]);
export type IngestMessage = z.infer<typeof ingestMessageSchema>;
