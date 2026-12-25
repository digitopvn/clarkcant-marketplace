import { createRoute, z } from "@hono/zod-openapi";
import {
  ANONYMOUS_ACTOR,
  errorBodySchema,
  submissionReportSchema,
  submissionSchema,
  submitPackageInputSchema,
} from "@marketplace/contracts";
import { getSubmission, listSubmissions, submitPackage } from "@marketplace/marketplace";

import { createRouter } from "../http/router";

/*
 * Package submissions. Handlers translate HTTP into `submitPackage` / `getSubmission` / `listSubmissions`, which own
 * scopes, visibility (a submission is its submitter's and curators' alone), deduplication, idempotency and audit.
 * Indexing itself runs in the jobs Worker.
 */

const ERROR_DESCRIPTIONS = {
  400: "Invalid package name or version (`validation_failed`)",
  401: "No credential (`unauthorized`)",
  403: "Missing scope or cross-site request (`forbidden`)",
  404: "Submission not found, or not visible to the caller",
  409: "A request with this Idempotency-Key is still running (`idempotency_in_progress`)",
  422: "Idempotency-Key reused with a different request (`idempotency_key_reused`)",
  500: "Server error, including a missing ingest queue binding (`configuration_error`)",
} as const;
type ErrorStatus = keyof typeof ERROR_DESCRIPTIONS;

function errors(...statuses: ErrorStatus[]) {
  return Object.fromEntries(
    statuses.map((status) => [
      status,
      { description: ERROR_DESCRIPTIONS[status], content: { "application/json": { schema: errorBodySchema } } },
    ]),
  ) as Record<ErrorStatus, { description: string; content: { "application/json": { schema: typeof errorBodySchema } } }>;
}

const submitResultSchema = z
  .object({
    submission: submissionSchema,
    /** False when the caller's identical submission was already queued or indexing and is returned instead. */
    created: z.boolean(),
  })
  .openapi("SubmitPackageResult");

const submitRoute = createRoute({
  method: "post",
  path: "/publish/submit",
  operationId: "submitPackage",
  tags: ["publish"],
  summary: "Ask the marketplace to index an npm package version (`packages:submit`)",
  description:
    "Queues indexing of `name@version` (or the `latest` dist-tag when `version` is omitted). Idempotent: your own " +
    "open submission for the same name and version is returned rather than duplicated, and `Idempotency-Key` " +
    "replays the first response. Poll `GET /publish/submissions/{id}` for the outcome.",
  request: {
    headers: z.object({
      "idempotency-key": z
        .string()
        .min(1)
        .max(255)
        .optional()
        .openapi({ description: "Makes retries safe; replayed for 24 hours" }),
    }),
    body: { required: true, content: { "application/json": { schema: submitPackageInputSchema } } },
  },
  responses: {
    202: { description: "Accepted for indexing", content: { "application/json": { schema: submitResultSchema } } },
    ...errors(400, 401, 403, 409, 422, 500),
  },
});

const submissionListSchema = z.object({ items: z.array(submissionReportSchema) }).openapi("SubmissionList");

const listSubmissionsRoute = createRoute({
  method: "get",
  path: "/publish/submissions",
  operationId: "listSubmissions",
  tags: ["publish"],
  summary: "Your submissions and what became of them (`account:read` or `packages:submit`)",
  description:
    "The caller's own submissions, newest first, at most 50. `error` says why indexing failed; once a version is " +
    "indexed, `listing` says whether the package is public and why the version is not in ClarkCant's directory.",
  responses: {
    200: { description: "Submissions", content: { "application/json": { schema: submissionListSchema } } },
    ...errors(401, 403, 500),
  },
});

const getSubmissionRoute = createRoute({
  method: "get",
  path: "/publish/submissions/{id}",
  operationId: "getSubmission",
  tags: ["publish"],
  summary: "Status of one submission (visible to its submitter and to curators)",
  description:
    "The submitter needs `account:read` or `packages:submit`; `packages:curate` reads anyone's submission.",
  request: {
    params: z.object({
      id: z
        .string()
        .min(1)
        .max(64)
        .openapi({ param: { name: "id", in: "path" }, example: "sub_01k6abcdefghjkmnpqrstvwxyz" }),
    }),
  },
  responses: {
    200: { description: "Submission", content: { "application/json": { schema: submissionReportSchema } } },
    ...errors(400, 401, 403, 404, 500),
  },
});

export function createPublishRouter() {
  return createRouter()
    .openapi(submitRoute, async (c) => {
      const key = c.req.valid("header")["idempotency-key"];
      const result = await submitPackage(
        c.var.context.deps,
        c.var.actor ?? ANONYMOUS_ACTOR,
        c.req.valid("json"),
        key ? { idempotencyKey: key } : {},
      );
      return c.json(result, 202);
    })
    .openapi(listSubmissionsRoute, async (c) => {
      c.header("Cache-Control", "private, no-store");
      const items = await listSubmissions(c.var.context.deps, c.var.actor ?? ANONYMOUS_ACTOR);
      return c.json({ items }, 200);
    })
    .openapi(getSubmissionRoute, async (c) => {
      c.header("Cache-Control", "private, no-store");
      const submission = await getSubmission(c.var.context.deps, c.var.actor ?? ANONYMOUS_ACTOR, c.req.valid("param").id);
      return c.json(submission, 200);
    });
}
