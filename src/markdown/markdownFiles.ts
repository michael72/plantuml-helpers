import * as fs from "node:fs";
import * as path from "node:path";
import { MARKDOWN_EXTENSIONS } from "../fileTypes.js";

/**
 * Collects markdown files from files and directories given on the command
 * line or picked in the editor. Directories are searched recursively while
 * well-known clutter (`.git`, `node_modules`, build output) is skipped.
 */

export interface MarkdownFileCollection {
  /** Absolute paths of the markdown files, sorted and without duplicates. */
  files: string[];
  /** Inputs that could not be used (missing, not markdown, unreadable). */
  warnings: string[];
}

const SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set([
  ".git",
  ".vscode-test",
  "node_modules",
  "out",
  "coverage",
  "dist",
]);

/** True if `file` has one of the markdown extensions. */
export function isMarkdownFile(file: string): boolean {
  return MARKDOWN_EXTENSIONS.has(path.extname(file).toLowerCase());
}

/** Resolves `inputs` (files or directories) to the markdown files they contain. */
export function collectMarkdownFiles(inputs: string[]): MarkdownFileCollection {
  const collection: MarkdownFileCollection = { files: [], warnings: [] };
  for (const input of inputs) {
    collectInput(input, collection);
  }
  collection.files = [...new Set(collection.files)].sort();
  return collection;
}

function collectInput(input: string, collection: MarkdownFileCollection): void {
  const absolute = path.resolve(input);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(absolute);
  } catch {
    collection.warnings.push(`not found: ${input}`);
    return;
  }

  if (stat.isDirectory()) {
    walkDirectory(absolute, collection);
  } else if (isMarkdownFile(absolute)) {
    collection.files.push(absolute);
  } else {
    collection.warnings.push(`skipping non-markdown file: ${input}`);
  }
}

function walkDirectory(
  directory: string,
  collection: MarkdownFileCollection
): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    collection.warnings.push(
      `cannot read ${directory} (${errorMessage(error)})`
    );
    return;
  }

  for (const entry of entries) {
    const child = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!entry.name.startsWith(".") && !SKIPPED_DIRECTORIES.has(entry.name)) {
        walkDirectory(child, collection);
      }
    } else if (
      entry.isFile() &&
      !entry.name.startsWith(".") &&
      isMarkdownFile(entry.name)
    ) {
      collection.files.push(child);
    }
  }
}

function errorMessage(error: unknown): string {
  /* v8 ignore next -- fs errors are Error instances. */
  return error instanceof Error ? error.message : String(error);
}
