/*
 * Which package ids (`id` in `clarkcant.json`) are plain names. ClarkCant's manifest contract, mirrored in
 * `manifest.ts`, accepts any string; ids are shown to people and put into sentences they give their agent, so the
 * marketplace asks for reverse-DNS ones. No imports, so browser code can use it.
 */

/**
 * Two or more lowercase segments joined by dots, such as `com.example.notes`: the shape ClarkCant already requires of a
 * package that provides tools, also letting a later segment start with a digit.
 */
const REVERSE_DNS = /^[a-z][a-z0-9]*(?:\.[a-z0-9][a-z0-9-]*)+$/;

/** ClarkCant's own limit on a package id. */
export const MAX_PACKAGE_ID_LENGTH = 160;

export function isReverseDnsPackageId(id: string): boolean {
  return id.length <= MAX_PACKAGE_ID_LENGTH && REVERSE_DNS.test(id);
}
