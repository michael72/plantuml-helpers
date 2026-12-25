/**
 * Finds file references in Markdown: images (`![alt](path)`), inline links
 * (`[text](path)`) and link reference definitions (`[id]: path`).
 *
 * Only the destination offsets and the span of the whole reference are
 * reported, so a caller can rewrite the referenced file while every other byte
 * of the document stays untouched.
 * References inside fenced code blocks, inline code spans and HTML comments
 * are ignored - a diagram link shown as example code must not be rewritten.
 */

import { fencedCodeRanges } from "./markdownBlocks.js";

export type ReferenceKind = "image" | "link" | "definition";

export interface MarkdownReference {
  kind: ReferenceKind;
  /** Offset of the first character of the destination in the document. */
  start: number;
  /** Offset just past the last character of the destination. */
  end: number;
  /** Offset of the whole reference (`![alt](...)`), including brackets. */
  spanStart: number;
  /** Offset just past the whole reference. */
  spanEnd: number;
  /** Destination as written, without surrounding `<` `>` delimiters. */
  target: string;
  /** Image alt text, link text or the definition label (for messages). */
  label: string;
}

interface Range {
  start: number;
  end: number;
}

// Group 1: optional "!" (image), 2: label (one level of nested brackets, so
// that `[![alt](image.svg)](page)` is found as a whole), 3: `<...>` destination,
// 4: bare destination (balanced parentheses allowed), followed by an optional
// title and the closing parenthesis.
const INLINE_REFERENCE_RE =
  /(!?)\[((?:[^[\]\\\n]|\\.|\[(?:[^[\]\\\n]|\\.)*\])*)\]\(\s*(?:<([^>\n]*)>|((?:[^\s()\\]|\\.|\([^\s()]*\))+))(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?\s*\)/dg;

// A link reference definition at the start of a line:
//   [id]: destination "optional title"
const DEFINITION_RE =
  /^ {0,3}\[([^\]\n]+)\]:[ \t]*(?:<([^>\n]*)>|([^\s<>]+))/dgm;

/**
 * Returns every file reference in `text`, ordered by position.
 */
export function findMarkdownReferences(text: string): MarkdownReference[] {
  const masked = [
    ...fencedCodeRanges(text),
    ...inlineCodeRanges(text),
    ...commentRanges(text),
  ];
  const references = new Map<string, MarkdownReference>();

  collectInlineReferences(text, masked, references);
  collectDefinitions(text, masked, references);

  return [...references.values()].sort((a, b) => a.start - b.start);
}

/**
 * True for destinations that point at a file next to (or below) the document.
 * Remote URLs, `data:` URIs, absolute paths and pure fragments are skipped.
 */
export function isRelativeFileTarget(target: string): boolean {
  if (target.length === 0 || target.startsWith("#") || target.startsWith("/")) {
    return false;
  }
  // Anything with a scheme (https:, data:, mailto:, C:, ...) is not a file
  // reference relative to the document.
  return !/^[a-zA-Z][\w+.-]*:/.test(target);
}

export interface TargetParts {
  /** The file part of the destination. */
  path: string;
  /** A trailing `?query` / `#fragment`, or "". */
  suffix: string;
}

/**
 * Splits a Markdown destination into its file path and any trailing query or
 * fragment, so the latter survives an extension rewrite.
 */
export function splitTarget(target: string): TargetParts {
  const index = target.search(/[?#]/);
  if (index < 0) {
    return { path: target, suffix: "" };
  }
  return { path: target.slice(0, index), suffix: target.slice(index) };
}

/**
 * Returns the lower-cased extension of a path (including the dot), or "" when
 * the file has no extension. Dotfiles (`.env`) have no extension.
 */
export function targetExtension(filePath: string): string {
  const slash = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
  const dot = filePath.lastIndexOf(".");
  if (dot <= slash + 1) {
    return "";
  }
  return filePath.slice(dot).toLowerCase();
}

/**
 * Replaces the extension of `filePath`. Paths without an extension are
 * returned unchanged; directory names and dotfiles are left alone.
 */
export function replaceExtension(filePath: string, extension: string): string {
  const slash = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
  const dot = filePath.lastIndexOf(".");
  if (dot <= slash + 1) {
    return filePath;
  }
  return filePath.slice(0, dot) + extension;
}

/** Characters a backslash may escape in a Markdown destination. */
const ESCAPABLE_PUNCTUATION = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~";

/**
 * Turns a Markdown destination into something usable as a file path:
 * backslash escapes are removed and percent-encoding is decoded. Malformed
 * percent sequences are kept as-is instead of throwing.
 */
export function decodeTargetPath(target: string): string {
  const unescaped = target.replace(/\\(.)/g, (match, escaped: string) =>
    ESCAPABLE_PUNCTUATION.includes(escaped) ? escaped : match
  );
  try {
    return decodeURIComponent(unescaped);
  } catch {
    return unescaped;
  }
}

function collectInlineReferences(
  text: string,
  masked: Range[],
  references: Map<string, MarkdownReference>
): void {
  const regex = new RegExp(
    INLINE_REFERENCE_RE.source,
    INLINE_REFERENCE_RE.flags
  );
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    addInlineReference(text, match, masked, references);
    // Only a label with nested brackets can contain another reference (an
    // image inside a link label); for everything else skipping past the
    // match keeps the scan linear.
    /* v8 ignore next -- a matched label is always a string. */
    const label = match[2] ?? "";
    if (label.includes("[")) {
      regex.lastIndex = match.index + 1;
    }
  }
}

function addInlineReference(
  text: string,
  match: RegExpExecArray,
  masked: Range[],
  references: Map<string, MarkdownReference>
): void {
  const indices = match.indices;
  /* v8 ignore next 3 -- the regex is always created with the `d` flag. */
  if (indices === undefined) {
    return;
  }
  const span = indices[3] ?? indices[4];
  if (span === undefined || isMasked(span[0], masked)) {
    return;
  }
  const whole = indices[0];
  const key = `${span[0]}:${span[1]}`;
  if (references.has(key)) {
    // `![alt](x)` also matches as a link `[alt](x)` one character later; the
    // image match comes first and wins.
    return;
  }
  /* v8 ignore next -- group 1 is always a string for a match. */
  const bang = match[1] ?? "";
  references.set(key, {
    kind: bang === "!" ? "image" : "link",
    start: span[0],
    end: span[1],
    /* v8 ignore next -- match.indices always has group 0. */
    spanStart: whole?.[0] ?? span[0],
    /* v8 ignore next -- match.indices always has group 0. */
    spanEnd: whole?.[1] ?? span[1],
    target: text.slice(span[0], span[1]),
    /* v8 ignore next -- a matched inline reference always has a label. */
    label: match[2] ?? "",
  });
}

function collectDefinitions(
  text: string,
  masked: Range[],
  references: Map<string, MarkdownReference>
): void {
  const regex = new RegExp(DEFINITION_RE.source, DEFINITION_RE.flags);
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    addDefinition(text, match, masked, references);
  }
}

function addDefinition(
  text: string,
  match: RegExpExecArray,
  masked: Range[],
  references: Map<string, MarkdownReference>
): void {
  const indices = match.indices;
  /* v8 ignore next 3 -- the regex is always created with the `d` flag. */
  if (indices === undefined) {
    return;
  }
  const span = indices[2] ?? indices[3];
  if (span === undefined || isMasked(span[0], masked)) {
    return;
  }
  const whole = indices[0];
  references.set(`${span[0]}:${span[1]}`, {
    kind: "definition",
    start: span[0],
    end: span[1],
    /* v8 ignore next -- match.indices always has group 0. */
    spanStart: whole?.[0] ?? span[0],
    /* v8 ignore next -- match.indices always has group 0. */
    spanEnd: whole?.[1] ?? span[1],
    target: text.slice(span[0], span[1]),
    /* v8 ignore next -- a matched definition always has a label. */
    label: match[1] ?? "",
  });
}

function isMasked(position: number, ranges: Range[]): boolean {
  return ranges.some(
    (range) => position >= range.start && position < range.end
  );
}

/**
 * Spans of inline code (backtick runs closed by a run of the same length
 * inside the same paragraph).
 */
function inlineCodeRanges(text: string): Range[] {
  const ranges: Range[] = [];
  let index = 0;
  while (index < text.length) {
    if (text[index] === "`") {
      const openLength = backtickRun(text, index);
      const close = findBacktickRun(text, index + openLength, openLength);
      if (close < 0) {
        index += openLength;
      } else {
        ranges.push({ start: index, end: close + openLength });
        index = close + openLength;
      }
    } else {
      index += 1;
    }
  }
  return ranges;
}

function backtickRun(text: string, from: number): number {
  let end = from;
  while (text[end] === "`") {
    end += 1;
  }
  return end - from;
}

function findBacktickRun(text: string, from: number, length: number): number {
  // A blank line ends the paragraph for both LF and CRLF documents. Without
  // `\r?` here a CRLF blank line is missed, so a stray backtick would pair
  // with a later paragraph and hide the references in between.
  const paragraphEnd = text.slice(from).search(/\r?\n[ \t]*\r?\n/);
  const end = paragraphEnd < 0 ? text.length : from + paragraphEnd;
  let index = from;
  while (index < end) {
    if (text[index] === "`") {
      const run = backtickRun(text, index);
      if (run === length) {
        return index;
      }
      index += run;
    } else {
      index += 1;
    }
  }
  return -1;
}

/** Spans of HTML comments - diagram examples are often commented out. */
function commentRanges(text: string): Range[] {
  const ranges: Range[] = [];
  const regex = /<!--[\s\S]*?-->/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    ranges.push({ start: match.index, end: match.index + match[0].length });
  }
  return ranges;
}
