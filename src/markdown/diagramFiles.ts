import * as fs from "node:fs";
import * as path from "node:path";
import { errorMessage } from "../messages.js";
import {
  buildDiagramStem,
  DEFAULT_DIAGRAM_FOLDER,
  diagramNameFromSource,
  documentStem,
} from "./diagramNaming.js";
import {
  Fence,
  findMarkerAbove,
  indentationAt,
  lineIndent,
  lineStartAt,
  markerLine,
  plantumlFences,
} from "./markdownBlocks.js";
import {
  decodeTargetPath,
  findMarkdownReferences,
  isRelativeFileTarget,
  MarkdownReference,
  replaceExtension,
  splitTarget,
  targetExtension,
} from "./markdownRefs.js";

/**
 * Moves diagrams between Markdown and `.puml` files on disk.
 *
 * - {@link extractReferences} takes every ` ```plantuml ` fenced block out of
 *   the markdown, writes it to a `.puml` file (in the diagrams folder, by
 *   default `./plantuml` next to the markdown file), renders the diagram to an
 *   `.svg` file and replaces the block with an image reference to the render.
 *   The image needs no provenance marker because the `.svg` and `.puml` files
 *   share their name and directory.
 * - {@link integrateReferences} is the inverse: it reads the `.puml` source of
 *   a referenced `.svg` image and puts its content back into the markdown as a
 *   fenced PlantUML block. A provenance marker above the block records where
 *   the `.puml` file lives, so the next extract overwrites the same file.
 *   The image label is recorded in the marker too when extract could not
 *   recreate it, so a round-trip keeps the original link text.
 *
 * The `.puml` and `.svg` files are never removed, so a diagram can be switched
 * between source and render as often as needed.
 */

/** Renders PlantUML source text to SVG content. */
export type RenderSvg = (diagramText: string) => Promise<string>;

/** Tells whether an absolute path points at an existing file. */
export type FileExists = (absolutePath: string) => boolean;

/** Outcome of rewriting the diagrams of one markdown text. */
export interface DiagramLinkResult {
  /** The rewritten markdown text. */
  text: string;
  /** Local diagram references/blocks that were considered. */
  found: number;
  /** Diagrams that were integrated/extracted. */
  changed: number;
  /** Non-fatal problems (missing files, failed renders, ...). */
  warnings: string[];
  /** Absolute paths of SVG files that were written (extract only). */
  written: string[];
}

/** Options for {@link integrateReferences}. */
export interface IntegrateOptions {
  /** Override the file existence check (for tests). */
  fileExists?: FileExists;
}

/** Options for {@link extractReferences}. */
export interface ExtractOptions {
  /** Only report what would change; do not render or write any file. */
  dryRun?: boolean;
  /** Override the file existence check (for tests). */
  fileExists?: FileExists;
  /** Folder for newly extracted diagrams, relative to the markdown file. */
  folder?: string;
  /** Markdown file name used for generated diagram names. */
  documentName?: string;
}

/** Options for {@link extractFile}. */
export interface ExtractFileOptions {
  /** Only report what would change; do not render or write any file. */
  dryRun?: boolean;
  /** Folder for newly extracted diagrams, relative to the markdown file. */
  folder?: string;
}

const SVG_EXTENSION = ".svg";
const PUML_EXTENSION = ".puml";

interface Replacement {
  start: number;
  end: number;
  text: string;
}

/**
 * What a single diagram needs: whether it counts, which replacement it
 * produces and which warning it reports.
 */
interface DiagramPlan {
  found: boolean;
  replacement: Replacement | undefined;
  warning: string | undefined;
}

const SKIPPED: DiagramPlan = {
  found: false,
  replacement: undefined,
  warning: undefined,
};

/**
 * Inlines the `.puml` sources of all `.svg` image references as fenced
 * PlantUML blocks.
 *
 * The source is the file recorded in a marker above the image, or the `.puml`
 * file with the same name next to the `.svg` file. Images without a source, or
 * images that are not alone on their line, are left untouched and reported.
 */
export function integrateReferences(
  text: string,
  markdownDir: string,
  options: IntegrateOptions = {}
): DiagramLinkResult {
  const fileExists = options.fileExists ?? fs.existsSync;
  const eol = lineEnding(text);
  const plans: DiagramPlan[] = [];

  for (const reference of findMarkdownReferences(text)) {
    if (reference.kind === "image") {
      plans.push(planIntegrate(text, reference, markdownDir, fileExists, eol));
    }
  }

  return {
    text: applyReplacements(text, plans),
    ...countPlans(plans),
    written: [],
  };
}

/**
 * Writes every PlantUML fenced block to a `.puml` file, renders it to an
 * `.svg` file next to the source and replaces the block with an image
 * reference. A marker above the block (or the generated file name) keeps the
 * diagram tied to its source file.
 */
export async function extractReferences(
  text: string,
  markdownDir: string,
  renderSvg: RenderSvg,
  options: ExtractOptions = {}
): Promise<DiagramLinkResult> {
  const dryRun = options.dryRun ?? false;
  const fileExists = options.fileExists ?? fs.existsSync;
  const folder = options.folder ?? DEFAULT_DIAGRAM_FOLDER;
  const documentName = options.documentName ?? "document";
  const diagramsDir = diagramDirectory(markdownDir, folder);
  const eol = lineEnding(text);
  const written: string[] = [];
  const plans: DiagramPlan[] = [];

  const fences = plantumlFences(text);
  for (const [offset, fence] of fences.entries()) {
    plans.push(
      await planExtract(text, fence, offset + 1, {
        markdownDir,
        diagramsDir,
        documentName,
        renderSvg,
        fileExists,
        dryRun,
        written,
        eol,
      })
    );
  }

  return {
    text: applyReplacements(text, plans),
    ...countPlans(plans),
    written,
  };
}

/**
 * Reads `markdownFile`, inlines the `.puml` sources of its diagram images and
 * writes the file back (unless `dryRun` is set).
 */
export function integrateFile(
  markdownFile: string,
  dryRun = false
): DiagramLinkResult {
  const text = fs.readFileSync(markdownFile, "utf8");
  const result = integrateReferences(text, path.dirname(markdownFile));
  if (!dryRun && result.text !== text) {
    fs.writeFileSync(markdownFile, result.text, "utf8");
  }
  return result;
}

/**
 * Reads `markdownFile`, extracts its PlantUML fenced blocks into `.puml` files,
 * renders them to `.svg` files and writes the updated markdown file (unless
 * `dryRun` is set).
 */
export async function extractFile(
  markdownFile: string,
  renderSvg: RenderSvg,
  options: ExtractFileOptions = {}
): Promise<DiagramLinkResult> {
  const text = fs.readFileSync(markdownFile, "utf8");
  const extractOptions: ExtractOptions = {
    documentName: documentStem(markdownFile),
  };
  if (options.dryRun !== undefined) {
    extractOptions.dryRun = options.dryRun;
  }
  if (options.folder !== undefined) {
    extractOptions.folder = options.folder;
  }

  const result = await extractReferences(
    text,
    path.dirname(markdownFile),
    renderSvg,
    extractOptions
  );
  if (!(options.dryRun ?? false) && result.text !== text) {
    fs.writeFileSync(markdownFile, result.text, "utf8");
  }
  return result;
}

function planIntegrate(
  text: string,
  reference: MarkdownReference,
  markdownDir: string,
  fileExists: FileExists,
  eol: string
): DiagramPlan {
  const parts = splitTarget(reference.target);
  if (
    !isRelativeFileTarget(parts.path) ||
    targetExtension(parts.path) !== SVG_EXTENSION
  ) {
    return SKIPPED;
  }

  const marker = findMarkerAbove(text, reference.spanStart);
  const lookup =
    marker === undefined
      ? resolveImageSource(markdownDir, parts.path)
      : resolveMarkerSource(markdownDir, marker.target);
  if (lookup.kind === "problem") {
    return {
      found: true,
      replacement: undefined,
      warning: lookup.message,
    };
  }
  const source = lookup.path;

  if (!fileExists(source)) {
    return {
      found: true,
      replacement: undefined,
      warning: `${quotePath(reference.target)}: no ${PUML_EXTENSION} source found`,
    };
  }

  const indent = lineIndent(text, reference.spanStart);
  if (!isAloneOnLine(text, reference)) {
    return {
      found: true,
      replacement: undefined,
      warning: `${quotePath(reference.target)}: image is not alone on its line`,
    };
  }

  let sourceText: string;
  try {
    sourceText = fs.readFileSync(source, "utf8");
  } catch (error) {
    return {
      found: true,
      replacement: undefined,
      warning: `${quotePath(reference.target)}: could not read ${source} (${errorMessage(
        error
      )})`,
    };
  }

  const target = markdownRelative(markdownDir, source);
  const label =
    reference.label.length > 0 ? reference.label : (marker?.label ?? "");
  const block = fenceBlock(sourceText, indent, eol);
  const markerIndent =
    marker === undefined ? "" : indentationAt(text, marker.start);
  return {
    found: true,
    replacement: {
      start: marker?.start ?? reference.spanStart,
      end: reference.spanEnd,
      text: `${markerIndent}${markerLine(
        target,
        recordedLabel(label, sourceText, source)
      )}${eol}${indent}${block}`,
    },
    warning: undefined,
  };
}

interface ExtractContext {
  markdownDir: string;
  diagramsDir: string;
  documentName: string;
  renderSvg: RenderSvg;
  fileExists: FileExists;
  dryRun: boolean;
  written: string[];
  eol: string;
}

async function planExtract(
  text: string,
  fence: Fence,
  index: number,
  context: ExtractContext
): Promise<DiagramPlan> {
  const marker = findMarkerAbove(text, fence.start);
  let source: string;
  if (marker === undefined) {
    source = path.join(
      context.diagramsDir,
      `${buildDiagramStem(
        context.documentName,
        index,
        diagramNameFromSource(fence.body)
      )}${PUML_EXTENSION}`
    );
  } else {
    const lookup = resolveMarkerSource(context.markdownDir, marker.target);
    if (lookup.kind === "problem") {
      return {
        found: true,
        replacement: undefined,
        warning: lookup.message,
      };
    }
    source = lookup.path;
  }
  const svgFile = replaceExtension(source, SVG_EXTENSION);
  const target = markdownRelative(context.markdownDir, source);
  const image = markdownRelative(context.markdownDir, svgFile);
  const alt = marker?.label ?? derivedAlt(fence.body, source);
  const start = marker?.start ?? fence.start;
  const blockIndent = indentationAt(text, start);
  const replacement: Replacement = {
    start,
    end: fence.end,
    text: `${blockIndent}![${escapeAlt(alt)}](${encodeMarkdownPath(image)})`,
  };

  if (context.dryRun) {
    return { found: true, replacement, warning: undefined };
  }

  const sourceText = normalizeSource(fence.body);

  let svg: string;
  try {
    svg = await context.renderSvg(sourceText);
  } catch (error) {
    return {
      found: true,
      replacement: undefined,
      warning: `${quotePath(target)}: could not render (${errorMessage(error)})`,
    };
  }

  try {
    if (!context.fileExists(source)) {
      fs.mkdirSync(path.dirname(source), { recursive: true });
    }
    fs.writeFileSync(source, sourceText, "utf8");
  } catch (error) {
    return {
      found: true,
      replacement: undefined,
      warning: `${quotePath(target)}: could not write ${source} (${errorMessage(
        error
      )})`,
    };
  }

  try {
    fs.writeFileSync(svgFile, svg, "utf8");
  } catch (error) {
    return {
      found: true,
      replacement: undefined,
      warning: `${quotePath(target)}: could not write ${svgFile} (${errorMessage(
        error
      )})`,
    };
  }

  if (!context.written.includes(svgFile)) {
    context.written.push(svgFile);
  }
  return { found: true, replacement, warning: undefined };
}

function countPlans(plans: DiagramPlan[]): {
  found: number;
  changed: number;
  warnings: string[];
} {
  return {
    found: plans.filter((plan) => plan.found).length,
    changed: plans.filter((plan) => plan.replacement !== undefined).length,
    warnings: plans.flatMap((plan) =>
      plan.warning === undefined ? [] : [plan.warning]
    ),
  };
}

function resolveTarget(markdownDir: string, targetPath: string): string {
  return path.resolve(markdownDir, decodeTargetPath(targetPath));
}

type SourceLookup =
  { kind: "source"; path: string } | { kind: "problem"; message: string };

/**
 * Resolves the `.puml` source that belongs to an image reference. The source
 * has to be the image's sibling inside the markdown folder.
 */
function resolveImageSource(
  markdownDir: string,
  imagePath: string
): SourceLookup {
  const source = replaceExtension(
    resolveTarget(markdownDir, imagePath),
    PUML_EXTENSION
  );
  if (!isInside(markdownDir, source)) {
    return {
      kind: "problem",
      message: `source ${quotePath(
        markdownRelative(markdownDir, source)
      )} is outside the markdown folder`,
    };
  }
  return { kind: "source", path: source };
}

/**
 * Resolves a source path recorded in a marker. Marker targets come from the
 * markdown document, so they must name a `.puml` file inside the markdown
 * folder; anything else could read or overwrite arbitrary files.
 */
function resolveMarkerSource(
  markdownDir: string,
  targetPath: string
): SourceLookup {
  const decoded = decodeTargetPath(targetPath);
  if (targetExtension(decoded) !== PUML_EXTENSION) {
    return {
      kind: "problem",
      message: `marker source ${quotePath(targetPath)} is not a .puml file`,
    };
  }
  const resolved = path.resolve(markdownDir, decoded);
  if (!isInside(markdownDir, resolved)) {
    return {
      kind: "problem",
      message: `marker source ${quotePath(
        targetPath
      )} is outside the markdown folder`,
    };
  }
  return { kind: "source", path: resolved };
}

/**
 * True when `target` is `root` itself or lies below it, after resolving
 * symlinks in the parts of both paths that already exist.
 */
function isInside(root: string, target: string): boolean {
  const realRoot = canonicalPath(root);
  const realTarget = canonicalPath(target);
  /* v8 ignore next 3 -- canonicalPath resolves every absolute path. */
  if (realRoot === undefined || realTarget === undefined) {
    return false;
  }
  const relative = path.relative(realRoot, realTarget);
  return (
    relative.length === 0 ||
    (!path.isAbsolute(relative) &&
      relative !== ".." &&
      !relative.startsWith(`..${path.sep}`))
  );
}

/**
 * Resolves symlinks in the longest existing prefix of `filePath`, so a link
 * cannot make an outside file look contained. Returns undefined when no part
 * of the path can be resolved.
 */
function canonicalPath(filePath: string): string | undefined {
  let existing = filePath;
  const rest: string[] = [];
  while (!fs.existsSync(existing)) {
    const parent = path.dirname(existing);
    /* v8 ignore next 3 -- absolute paths always reach an existing root. */
    if (parent === existing) {
      return undefined;
    }
    rest.unshift(path.basename(existing));
    existing = parent;
  }
  try {
    return path.join(fs.realpathSync(existing), ...rest);
  } catch {
    /* v8 ignore next -- the prefix was just found by existsSync. */
    return undefined;
  }
}

function diagramDirectory(markdownDir: string, folder: string): string {
  return path.isAbsolute(folder) ? folder : path.resolve(markdownDir, folder);
}

/** Relative path with forward slashes, as used in Markdown. */
function markdownRelative(from: string, to: string): string {
  return path.relative(from, to).split(path.sep).join("/");
}

function encodeMarkdownPath(target: string): string {
  return target.replace(/[ ()#]/g, (character) => {
    return `%${character.charCodeAt(0).toString(16).toUpperCase()}`;
  });
}

/**
 * Alt text that extract derives when no marker label is recorded: the
 * snake-cased `@startuml <name>` of the source, or its file name.
 */
function derivedAlt(sourceText: string, sourcePath: string): string {
  return (
    diagramNameFromSource(sourceText) ??
    path.basename(sourcePath, path.extname(sourcePath))
  );
}

/**
 * The label to record in the marker, or undefined when extract would derive
 * the same text from the source file anyway.
 */
function recordedLabel(
  label: string,
  sourceText: string,
  sourcePath: string
): string | undefined {
  return label.length === 0 || label === derivedAlt(sourceText, sourcePath)
    ? undefined
    : label;
}

function escapeAlt(alt: string): string {
  return alt.replace(/(?<!\\)\]/g, "\\]");
}

function lineEnding(text: string): string {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

/** True when only whitespace surrounds the reference on its line. */
function isAloneOnLine(text: string, reference: MarkdownReference): boolean {
  const start = lineStartAt(text, reference.spanStart);
  const newline = text.indexOf("\n", reference.spanEnd);
  const end = newline < 0 ? text.length : newline;
  const before = text.slice(start, reference.spanStart);
  const after = text.slice(reference.spanEnd, end).replace(/\r$/, "");
  return /^[ \t]*$/.test(before) && /^[ \t]*$/.test(after);
}

function normalizeSource(body: string): string {
  const normalized = body.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  return normalized.length === 0 ? "" : `${normalized}\n`;
}

/** Wraps `source` in a fence long enough not to collide with its content. */
function fenceBlock(source: string, indent: string, eol: string): string {
  const marker = fenceMarker(source);
  const body = source.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  const inner =
    body.length === 0
      ? ""
      : body
          .split("\n")
          .map((line) => `${indent}${line}`)
          .join(eol);
  const prefix = inner.length === 0 ? "" : `${inner}${eol}`;
  return `${marker}plantuml${eol}${prefix}${indent}${marker}`;
}

function fenceMarker(source: string): string {
  let longest = 2;
  for (const line of source.split(/\r?\n/)) {
    const match = /^[ \t]*(`+)/.exec(line);
    if (match !== null) {
      /* v8 ignore next -- a matched fence line always has a backtick run. */
      longest = Math.max(longest, (match[1] ?? "").length);
    }
  }
  return "`".repeat(longest + 1);
}

function quotePath(value: string): string {
  return `"${value}"`;
}

/** Applies the replacements of the planned diagrams from the end backwards. */
function applyReplacements(text: string, plans: DiagramPlan[]): string {
  const replacements = plans
    .flatMap((plan) =>
      plan.replacement === undefined ? [] : [plan.replacement]
    )
    .sort((a, b) => b.start - a.start);

  let result = text;
  for (const replacement of replacements) {
    result =
      result.slice(0, replacement.start) +
      replacement.text +
      result.slice(replacement.end);
  }
  return result;
}
