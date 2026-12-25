/**
 * Locates PlantUML fenced code blocks and the provenance markers that tie a
 * block to the `.puml` file it came from.
 *
 * A marker is a single HTML comment line directly above the fenced block:
 *
 *     <!-- plantuml-source: plantuml/readme_01_overview.puml -->
 *     ```plantuml
 *     @startuml overview
 *     @enduml
 *     ```
 *
 * It is invisible in rendered markdown and lets `integrate`/`extract` find the
 * original file again, so a diagram can be edited as markdown and written back
 * to the same `.puml` file on the next extraction.
 *
 * An image label that `extract` could not derive from the diagram source (its
 * `@startuml <name>` or file name) is recorded in the marker too, so a
 * round-trip keeps the original link text:
 *
 *     <!-- plantuml-source: example.puml label="My First Example - with some text" -->
 *
 * Rendered images do not need a marker: their `.puml` source is the file with
 * the same name and directory, so `integrate` can find it directly.
 */

/** A fenced code block in a markdown document. */
export interface Fence {
  /** Offset of the first character of the opening fence line. */
  start: number;
  /** Offset just past the closing fence line (or the end of the text). */
  end: number;
  /** Leading whitespace of the opening fence line. */
  indent: string;
  /** Info string of the opening fence, lower-cased and trimmed. */
  info: string;
  /** Body between the fence lines, without the final line break. */
  body: string;
  /** False when no closing fence was found. */
  closed: boolean;
}

/** A `<!-- plantuml-source: ... -->` marker line. */
export interface Marker {
  /** Offset of the marker line start. */
  start: number;
  /** Offset just past the line break that ends the marker line. */
  end: number;
  /** The recorded `.puml` path as written. */
  target: string;
  /** Image label to restore on extract, when it cannot be derived. */
  label?: string;
}

/** Prefix used in the marker comments. */
export const MARKER_PREFIX = "plantuml-source";

const MARKER_RE = new RegExp(
  `^[ \\t]*<!--\\s*${MARKER_PREFIX}:\\s*(.*?)\\s*-->[ \\t]*\\r?$`
);

// The optional label suffix of the marker body: `... label="text"`.
const LABEL_SUFFIX_RE = /^(.*?)\s+label="((?:[^"\\]|\\.)*)"$/;

// Lines come from `text.split("\n")`, so they may still end in a `\r` on
// CRLF documents; the info string must not swallow that carriage return.
const OPENING_FENCE_RE = /^([ \t]*)(`{3,}|~{3,})(.*?)\r?$/;

/** Info strings of the fences that hold PlantUML source. */
const PLANTUML_INFOS: ReadonlySet<string> = new Set(["plantuml", "puml"]);

/**
 * Returns the marker line directly above the line that contains `offset`, if
 * that line is a plantuml-source marker.
 */
export function findMarkerAbove(
  text: string,
  offset: number
): Marker | undefined {
  const lineStart = lineStartAt(text, offset);
  if (lineStart === 0) {
    return undefined;
  }
  const previousStart = text.lastIndexOf("\n", lineStart - 2) + 1;
  const line = text.slice(previousStart, lineStart).replace(/\r?\n$/, "");
  const match = MARKER_RE.exec(line);
  if (match === null) {
    return undefined;
  }
  /* v8 ignore next -- a matched marker always has a body group. */
  const body = (match[1] ?? "").trim();
  if (body.length === 0) {
    return undefined;
  }
  const parsed = parseMarkerBody(body);
  if (parsed.label === undefined) {
    return { start: previousStart, end: lineStart, target: parsed.target };
  }
  return {
    start: previousStart,
    end: lineStart,
    target: parsed.target,
    label: parsed.label,
  };
}

/** Builds the marker comment line for a `.puml` path and optional image label. */
export function markerLine(target: string, label?: string): string {
  const suffix = label === undefined ? "" : ` label="${escapeLabel(label)}"`;
  return `<!-- ${MARKER_PREFIX}: ${target}${suffix} -->`;
}

/** Splits the marker body into the source path and its optional label. */
function parseMarkerBody(body: string): { target: string; label?: string } {
  const match = LABEL_SUFFIX_RE.exec(body);
  if (match === null) {
    return { target: body };
  }
  /* v8 ignore next -- both groups are always present for a match. */
  const target = (match[1] ?? "").trim();
  /* v8 ignore next -- both groups are always present for a match. */
  const label = unescapeLabel(match[2] ?? "");
  return { target, label };
}

/**
 * Escapes a label for the marker comment. Backslashes and quotes are escaped,
 * and a `-->` can never terminate the comment early.
 */
function escapeLabel(label: string): string {
  return label
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n")
    .replace(/-->/g, "--\\>");
}

/** Reverses the escapes written by {@link escapeLabel}. */
function unescapeLabel(label: string): string {
  return label.replace(/\\(.)/g, (_match, escaped: string) => {
    switch (escaped) {
      case "n":
        return "\n";
      case "r":
        return "\r";
      default:
        return escaped;
    }
  });
}

/** Offset of the first character of the line that contains `offset`. */
export function lineStartAt(text: string, offset: number): number {
  return text.lastIndexOf("\n", offset - 1) + 1;
}

/**
 * Leading whitespace of the line that contains `offset`, or "" when there is
 * other text in front of `offset` on that line.
 */
export function lineIndent(text: string, offset: number): string {
  const start = lineStartAt(text, offset);
  const prefix = text.slice(start, offset);
  return /^[ \t]*$/.test(prefix) ? prefix : "";
}

/** Leading whitespace at the start of the line that contains `offset`. */
export function indentationAt(text: string, offset: number): string {
  const start = lineStartAt(text, offset);
  const match = /^[ \t]*/.exec(text.slice(start));
  /* v8 ignore next -- the leading-whitespace match cannot fail. */
  return match?.[0] ?? "";
}

/** True for a fence whose info string selects PlantUML. */
export function isPlantumlFence(fence: Fence): boolean {
  /* v8 ignore next -- split always yields at least one element. */
  const language = (fence.info.split(/\s+/)[0] ?? "").toLowerCase();
  return PLANTUML_INFOS.has(language);
}

/** Returns the PlantUML fences of the document, in document order. */
export function plantumlFences(text: string): Fence[] {
  return findFences(text).filter(isPlantumlFence);
}

/**
 * Returns all fenced code blocks of the document, including unterminated
 * ones. A closing fence must use the same character as the opening fence and
 * be at least as long.
 */
export function findFences(text: string): Fence[] {
  const fences: Fence[] = [];
  let offset = 0;
  let open:
    | {
        start: number;
        bodyStart: number;
        indent: string;
        info: string;
        marker: string;
      }
    | undefined;

  for (const line of text.split("\n")) {
    const lineStart = offset;
    offset += line.length + 1;

    if (open === undefined) {
      const match = OPENING_FENCE_RE.exec(line);
      /* v8 ignore next -- a matched opening fence always has its groups. */
      if (match !== null && (match[1] ?? "").length <= 3) {
        /* v8 ignore next -- a matched opening fence always has a marker. */
        const marker = match[2] ?? "";
        open = {
          start: lineStart,
          bodyStart: lineStart + line.length + 1,
          /* v8 ignore next -- group 1 is the indentation. */
          indent: match[1] ?? "",
          /* v8 ignore next -- group 3 is the info string. */
          info: (match[3] ?? "").trim().toLowerCase(),
          marker,
        };
      }
    } else if (isClosingFence(line, open.marker)) {
      fences.push({
        start: open.start,
        end: lineStart + line.length,
        indent: open.indent,
        info: open.info,
        body: stripTrailingLineBreak(text.slice(open.bodyStart, lineStart)),
        closed: true,
      });
      open = undefined;
    }
  }

  if (open !== undefined) {
    fences.push({
      start: open.start,
      end: text.length,
      indent: open.indent,
      info: open.info,
      body: stripTrailingLineBreak(text.slice(open.bodyStart)),
      closed: false,
    });
  }
  return fences;
}

/**
 * Spans of all fenced code blocks (used to ignore references inside code).
 * An unterminated fence masks everything up to the end of the document.
 */
export function fencedCodeRanges(
  text: string
): Array<{ start: number; end: number }> {
  return findFences(text).map((fence) => ({
    start: fence.start,
    end: fence.end,
  }));
}

function isClosingFence(line: string, opening: string): boolean {
  const trimmed = line.trim();
  return (
    trimmed.length >= opening.length &&
    trimmed.split("").every((character) => character === opening.charAt(0))
  );
}

function stripTrailingLineBreak(text: string): string {
  return text.replace(/\r?\n$/, "");
}
