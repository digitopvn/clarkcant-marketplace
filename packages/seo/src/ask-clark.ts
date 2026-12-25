/*
 * The words that get a listed package installed today: ClarkCant searches this marketplace's directory by package id
 * and shows a result with an Install button, which only a person can press. No imports, so browser code can use it.
 */

/** An identifier: no spaces, quotes or line breaks that could turn an id into instructions. */
const PLAIN_PACKAGE_ID = /^[A-Za-z0-9@][A-Za-z0-9@._/-]{0,159}$/;

/**
 * What to say or type to Clark for `packageId`, or null when the id is not a plain identifier. The id comes from the
 * publisher's manifest and the sentence reaches an agent as the user's own words, so nothing else is put into it.
 */
export function askClarkPrompt(packageId: string): string | null {
  return PLAIN_PACKAGE_ID.test(packageId) ? `Find the package ${packageId} in the package directory` : null;
}
