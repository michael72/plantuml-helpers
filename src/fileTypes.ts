/**
 * File extensions understood by the extension and the `pumlfmt` CLI.
 *
 * Kept in a dependency-free module so that both the VS Code side and the
 * command line side (which must not import `vscode`) can use them.
 */

/** File extensions treated as plain PlantUML files. */
export const PLANTUML_EXTENSIONS: ReadonlySet<string> = new Set([
  ".puml",
  ".plantuml",
  ".iuml",
  ".pu",
  ".wsd",
]);

/** File extensions treated as markdown files with embedded PlantUML blocks. */
export const MARKDOWN_EXTENSIONS: ReadonlySet<string> = new Set([
  ".md",
  ".markdown",
]);
