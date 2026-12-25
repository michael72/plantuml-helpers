import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectMarkdownFiles, isMarkdownFile } from "../../src/markdown/markdownFiles";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "puml-files-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("isMarkdownFile", () => {
  it("recognizes markdown extensions case-insensitively", () => {
    expect(isMarkdownFile("a.md")).toBe(true);
    expect(isMarkdownFile("a.MARKDOWN")).toBe(true);
    expect(isMarkdownFile("a.puml")).toBe(false);
    expect(isMarkdownFile("md")).toBe(false);
  });
});

describe("collectMarkdownFiles", () => {
  it("collects markdown files in a directory recursively", () => {
    writeFileSync(join(dir, "a.md"), "");
    writeFileSync(join(dir, "notes.txt"), "");
    mkdirSync(join(dir, "sub"));
    writeFileSync(join(dir, "sub", "b.markdown"), "");

    const collection = collectMarkdownFiles([dir]);

    expect(collection.files).toEqual([
      join(dir, "a.md"),
      join(dir, "sub", "b.markdown"),
    ]);
    expect(collection.warnings).toEqual([]);
  });

  it("skips hidden and cluttered directories", () => {
    for (const skipped of [
      ".git",
      "node_modules",
      "out",
      "coverage",
      "dist",
      ".hidden",
    ]) {
      mkdirSync(join(dir, skipped));
      writeFileSync(join(dir, skipped, "ignored.md"), "");
    }
    writeFileSync(join(dir, ".hidden.md"), "");
    writeFileSync(join(dir, "kept.md"), "");

    const collection = collectMarkdownFiles([dir]);

    expect(collection.files).toEqual([join(dir, "kept.md")]);
  });

  it("accepts markdown files directly and removes duplicates", () => {
    const markdown = join(dir, "a.md");
    writeFileSync(markdown, "");

    const collection = collectMarkdownFiles([markdown, dir]);

    expect(collection.files).toEqual([markdown]);
  });

  it("warns about missing inputs and non-markdown files", () => {
    writeFileSync(join(dir, "notes.txt"), "");

    const collection = collectMarkdownFiles([
      join(dir, "missing.md"),
      join(dir, "notes.txt"),
    ]);

    expect(collection.files).toEqual([]);
    expect(collection.warnings).toEqual([
      `not found: ${join(dir, "missing.md")}`,
      `skipping non-markdown file: ${join(dir, "notes.txt")}`,
    ]);
  });

  it("reports directories that cannot be read", () => {
    const locked = join(dir, "locked");
    mkdirSync(locked);
    chmodSync(locked, 0o000);

    try {
      const collection = collectMarkdownFiles([locked]);

      expect(collection.files).toEqual([]);
      expect(collection.warnings).toHaveLength(1);
      expect(collection.warnings[0]).toContain(`cannot read ${locked}`);
    } finally {
      chmodSync(locked, 0o755);
    }
  });
});
