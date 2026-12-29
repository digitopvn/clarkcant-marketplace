/*
 * The words that get a listed package installed today: ClarkCant searches this marketplace's directory by package id
 * and shows a result with an Install button, which only a person can press. Browser code uses this, so it imports only
 * a module without dependencies.
 */
import { isReverseDnsPackageId } from "@marketplace/contracts/package-id";

/** A longer id is not something to say or type; the person asks for the package by name instead. */
const MAX_SPOKEN_ID_LENGTH = 80;

/**
 * What to say or type to Clark for `packageId`, or null when the id is not a short reverse-DNS name. The id comes from
 * the publisher's manifest and the sentence reaches an agent as the user's own words, so nothing else is put into it,
 * and the id is quoted: a dotted name can still spell words.
 */
export function askClarkPrompt(packageId: string): string | null {
  if (packageId.length > MAX_SPOKEN_ID_LENGTH || !isReverseDnsPackageId(packageId)) return null;
  return `Find the package "${packageId}" in the package directory`;
}

/** Installing adds no tool by itself, so the person is told where it is offered. */
export const SAVED_TOOL_NEXT_STEP =
  "It carries a saved tool. After installing, open Saved tools in ClarkCant and press Add under From your packages. This needs a ClarkCant version that supports saved tools.";
