import * as path from "node:path";

/**
 * File names for diagrams extracted from markdown.
 *
 * New diagram files follow the schema
 * `<markdown-name>_<two-digit-index>[_<diagram-name>].puml`, for example
 * `readme_01_overview.puml`. The index starts at `01`, so the names are
 * deterministic and re-running the extraction overwrites the same files.
 */

/** Default folder (relative to the markdown file) for extracted diagrams. */
export const DEFAULT_DIAGRAM_FOLDER = "plantuml";

/** Turns an arbitrary label into a lower-case snake_case file name part. */
export function toSnakeCase(name: string): string {
  return name
    .trim()
    .replace(/^["']|["']$/g, "")
    .replace(/[\s.-]+/g, "_")
    .replace(/(?<=[a-z0-9])(?=[A-Z])/g, "_")
    .replace(/(?<=[A-Z])(?=[A-Z][a-z])/g, "_")
    .replace(/[^\w]/g, "")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
}

/**
 * Reads the optional name from a PlantUML `@start...` directive and returns it
 * in snake_case. Returns undefined for unnamed diagrams.
 */
export function diagramNameFromSource(source: string): string | undefined {
  for (const line of source.split(/\r?\n/)) {
    const match = /^\s*@start\w+\b(.*)$/i.exec(line);
    if (match !== null) {
      /* v8 ignore next -- the capture group is always present. */
      const name = toSnakeCase(match[1] ?? "");
      return name.length === 0 ? undefined : name;
    }
  }
  return undefined;
}

/** Snake-cased markdown file name, used as the diagram name prefix. */
export function documentStem(filePath: string): string {
  const stem = toSnakeCase(path.basename(filePath, path.extname(filePath)));
  return stem.length === 0 ? "document" : stem;
}

/** Builds the file stem for a diagram at zero-based-free `index` (1, 2, ...). */
export function buildDiagramStem(
  documentName: string,
  index: number,
  diagramName: string | undefined
): string {
  const prefix = toSnakeCase(documentName) || "document";
  const suffix =
    diagramName === undefined || diagramName.length === 0
      ? ""
      : `_${diagramName}`;
  return `${prefix}_${String(index).padStart(2, "0")}${suffix}`;
}
