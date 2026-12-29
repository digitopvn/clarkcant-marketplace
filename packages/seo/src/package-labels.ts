import type { PackageDetail, PackageSecurityCheck } from "@marketplace/contracts";

/**
 * Plain-language labels for what a package declares. These describe requests made in `clarkcant.json`; ClarkCant
 * decides and asks for consent at install time. Nothing on the marketplace grants a permission.
 */

export type RiskLevel = "low" | "moderate" | "high";

export interface IsolationLane {
  label: string;
  risk: RiskLevel;
  summary: string;
}

const ISOLATION_LANES: Record<string, IsolationLane> = {
  declarative: {
    label: "Declarative",
    risk: "low",
    summary: "Data and configuration only. It ships no code that runs on your machine.",
  },
  "isolated-ui": {
    label: "Isolated UI",
    risk: "low",
    summary: "Runs in its own sandboxed surface, never inside the ClarkCant window or other packages.",
  },
  service: {
    label: "Service",
    risk: "moderate",
    summary: "Runs a background process that ClarkCant starts, supervises and can stop.",
  },
  "trusted-native": {
    label: "Trusted native",
    risk: "high",
    summary: "Runs native code with your account's privileges. Install only from publishers you trust.",
  },
};

export function isolationLane(isolation: string): IsolationLane {
  return ISOLATION_LANES[isolation] ?? { label: isolation, risk: "high", summary: "Unknown isolation class; treat it as untrusted." };
}

export const ISOLATION_OPTIONS = Object.entries(ISOLATION_LANES).map(([value, lane]) => ({ value, label: lane.label }));

/** `ui` also finds schemaVersion 1 `widget` facets: the same thing under its older name. */
export const KIND_OPTIONS = [
  { value: "ui", label: "Widget" },
  ...["tools", "skills", "prompts", "themes", "setup", "driver", "voice", "instructions"].map((value) => ({
    value,
    label: value.charAt(0).toUpperCase() + value.slice(1),
  })),
  { value: "artifact-kinds", label: "Artifact kinds" },
  { value: "saved-tools", label: "Saved tools" },
];

export const PLATFORM_OPTIONS = [
  { value: "web", label: "Web" },
  { value: "darwin-arm64", label: "macOS (Apple silicon)" },
  { value: "darwin-x64", label: "macOS (Intel)" },
  { value: "linux-x64", label: "Linux x64" },
  { value: "linux-arm64", label: "Linux ARM64" },
  { value: "win32-x64", label: "Windows x64" },
  { value: "win32-arm64", label: "Windows ARM64" },
];

export function platformLabel(platform: string): string {
  return PLATFORM_OPTIONS.find((option) => option.value === platform)?.label ?? platform;
}

type VersionDetail = NonNullable<PackageDetail["latest"]>;
type Permission = VersionDetail["permissions"][number];
export type PackageServiceDetail = VersionDetail["services"][number];

const EFFECTS: Record<string, { label: string; risk: RiskLevel }> = {
  read: { label: "reads data", risk: "moderate" },
  "local-write": { label: "changes things on this device", risk: "moderate" },
  "external-write": { label: "changes things in another service", risk: "high" },
  destructive: { label: "deletes or overwrites data", risk: "high" },
  financial: { label: "can spend money", risk: "high" },
  communication: { label: "sends messages for you", risk: "high" },
  "media-capture": { label: "captures audio or video", risk: "high" },
};

/** What calling a capability does, as the package declares it. */
export function effectLabel(effect: string): { label: string; risk: RiskLevel } {
  return EFFECTS[effect] ?? { label: effect, risk: "high" };
}

/** Kinds the services section describes in context, with their purposes, so the flat list need not repeat them. */
const SERVICE_PERMISSION_KINDS: ReadonlySet<string> = new Set([
  "service-capability",
  "egress",
  "secret",
  "connection-scope",
  "connection-endpoint",
]);

/**
 * Permissions to list on their own. When a version's services are described in full their rows are left out; when they
 * cannot be (nothing structured to show), every row is listed so nothing is hidden.
 */
export function standalonePermissions(version: Pick<VersionDetail, "permissions" | "services">): Permission[] {
  if (version.services.length === 0) return version.permissions;
  return version.permissions.filter((permission) => !SERVICE_PERMISSION_KINDS.has(permission.kind));
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

/** What one service asks for, in the words both the package page and its Markdown twin use. */
export interface ServiceLines {
  title: string;
  provides: { title: string; detail: string; risk: RiskLevel; notes: string[] }[];
  reaches: { origin: string; purpose: string; credential: string | null }[];
  secrets: { name: string; purpose: string }[];
  connection: { title: string; signIn: string; scopes: { scope: string; purpose: string }[]; endpoints: string[] } | null;
}

export function describeService(service: PackageServiceDetail): ServiceLines {
  return {
    title: `${service.facetId} (${service.protocol})`,
    provides: service.capabilities.map((capability) => {
      const effect = effectLabel(capability.effectCategory);
      const notes = [
        capability.job ? "Runs as a job you can follow and stop." : "",
        capability.requiredScopes.length > 0 ? `Needs account scope ${capability.requiredScopes.join(", ")}.` : "",
        capability.inputArtifactFields.length > 0
          ? `Reads files you hand it (${capability.inputArtifactFields.join(", ")}), for that call only.`
          : "",
      ].filter((note) => note !== "");
      return { title: `${capability.tool}: ${capability.summary}`, detail: `${capability.ref}, ${effect.label}`, risk: effect.risk, notes };
    }),
    reaches: (service.egress?.origins ?? []).map((origin) => ({
      origin: origin.origin,
      purpose: origin.purpose,
      credential: origin.credential
        ? `ClarkCant adds the ${origin.credential.secret} secret to the ${origin.credential.header} header; the service never sees it.`
        : null,
    })),
    secrets: service.egress?.secrets ?? [],
    connection: service.connection
      ? {
          title: `${service.connection.displayName} (${service.connection.provider})`,
          signIn: `You sign in at ${originOf(service.connection.authorizationEndpoint)}. ClarkCant holds the account's tokens; the package never does.`,
          scopes: service.connection.scopes,
          endpoints: service.connection.endpoints,
        }
      : null,
  };
}

export interface PermissionLine {
  risk: RiskLevel;
  title: string;
  detail: string;
}

/** One sentence per requested permission, with the lane it falls in. */
export function describePermission(permission: Permission): PermissionLine {
  switch (permission.kind) {
    case "network":
      return { risk: "moderate", title: "Network access", detail: `Can connect to ${permission.value}` };
    case "filesystem":
      return {
        risk: permission.access === "read" ? "moderate" : "high",
        // Widget-dialect manifests list bare paths without an access mode; assume the wider one.
        title: permission.access === "read" ? "Reads files" : permission.access === "write" ? "Reads and writes files" : "File access",
        detail: permission.value,
      };
    case "microphone":
      return { risk: "high", title: "Microphone", detail: "Can record audio while running" };
    case "camera":
      return { risk: "high", title: "Camera", detail: "Can capture video while running" };
    case "lifecycle":
      return { risk: "high", title: "Lifecycle script", detail: `Runs "${permission.value}" during install or update` };
    case "capability":
      return { risk: "moderate", title: "Host capability", detail: permission.value };
    case "service-capability": {
      const effect = effectLabel(permission.access ?? "");
      return { risk: effect.risk, title: "Service capability", detail: `${permission.value} (${effect.label})` };
    }
    case "egress":
      return {
        risk: "moderate",
        title: "Service network access",
        detail: permission.access
          ? `Reaches ${permission.value} through ClarkCant, which adds the ${permission.access} secret`
          : `Reaches ${permission.value} through ClarkCant`,
      };
    case "secret":
      return { risk: "moderate", title: "Secret you provide", detail: `${permission.value}, kept by ClarkCant and never shown to the service` };
    case "connection-scope":
      return { risk: "moderate", title: "Account access", detail: `${permission.access ?? "Account"} scope ${permission.value}` };
    case "connection-endpoint":
      return {
        risk: "moderate",
        title: "Account API",
        detail: `ClarkCant sends the ${permission.access ?? "account"} credential to ${permission.value}`,
      };
    case "browser-token":
      return {
        risk: "moderate",
        title: "Scoped browser token",
        detail: permission.access ? `${permission.value}: ${permission.access}` : permission.value,
      };
    case "resource-profile":
      return {
        risk: permission.value === "interactive-light" && permission.access !== "gpu" ? "low" : "moderate",
        title: "Resource profile",
        detail: permission.access === "gpu" ? `${permission.value} with a GPU` : permission.value,
      };
  }
}

export const RISK_LABELS: Record<RiskLevel, string> = {
  low: "Lower risk",
  moderate: "Needs your consent",
  high: "Higher risk",
};

const CHECK_LABELS: Record<string, string> = {
  integrity: "Tarball integrity",
  provenance: "Build provenance",
  "install-scripts": "Install scripts",
  previews: "Preview images",
  readme: "README",
};

export function checkLabel(check: PackageSecurityCheck): string {
  return CHECK_LABELS[check.check] ?? check.check;
}

/** A short, honest sentence for an automated check. */
export function checkSummary(check: PackageSecurityCheck): string {
  const details = (check.details ?? {}) as Record<string, unknown>;
  switch (check.check) {
    case "integrity":
      return "The npm tarball matched its published sha512 digest when it was indexed.";
    case "provenance":
      return check.result === "pass"
        ? "npm lists a provenance attestation. The marketplace records it but has not verified the signature."
        : "npm lists no provenance attestation for this version.";
    case "install-scripts": {
      const scripts = Array.isArray(details.scripts) ? details.scripts.map(String) : [];
      return scripts.length > 0
        ? `package.json declares npm install scripts: ${scripts.join(", ")}.`
        : "package.json declares no npm install scripts.";
    }
    case "previews":
      return "Some preview images were not valid PNG, JPEG, GIF or WebP files and were skipped.";
    case "readme":
      return "The README was too large to show here, so it was left out. Read it on npm or in the package's repository.";
    default:
      return check.result === "pass" ? "Passed." : "Needs attention.";
  }
}
