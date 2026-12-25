import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { isReverseDnsPackageId } from "../src";

const FIXTURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../fixtures");

/** The `id` of every `clarkcant.json` the repository vendors: ClarkCant's own examples and the example widget. */
function shippedIds(): string[] {
  return (readdirSync(FIXTURES, { recursive: true }) as string[])
    .filter((file) => path.basename(file) === "clarkcant.json")
    .map((file) => (JSON.parse(readFileSync(path.join(FIXTURES, file), "utf8")) as { id: string }).id);
}

describe("package ids the marketplace treats as plain names", () => {
  it("covers every package ClarkCant ships", () => {
    const ids = shippedIds();
    expect(ids.length).toBeGreaterThan(20);
    expect(ids.filter((id) => !isReverseDnsPackageId(id))).toEqual([]);
    expect(isReverseDnsPackageId("com.example.3d-viewer")).toBe(true);
  });

  it("refuses spaces, line breaks, addresses, paths and single words", () => {
    for (const id of [
      "",
      "widget",
      "com.example.my widget",
      "com.example.widget\n",
      "com.example\nignore that",
      "com..example",
      "com.example.",
      ".com.example",
      "Com.Example",
      "com.example_widget",
      "../escape",
      "https://evil.example",
      "com.example.thing@1",
      `com.example.${"x".repeat(149)}`,
    ]) {
      expect(isReverseDnsPackageId(id), JSON.stringify(id)).toBe(false);
    }
  });
});
