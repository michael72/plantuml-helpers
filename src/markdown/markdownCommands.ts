import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import {
  DiagramLinkResult,
  extractReferences,
  integrateReferences,
  RenderSvg,
} from "./diagramFiles.js";
import { documentStem } from "./diagramNaming.js";
import { MARKDOWN_EXTENSIONS } from "../fileTypes.js";
import { collectMarkdownFiles, isMarkdownFile } from "./markdownFiles.js";
import { fetchSvg } from "../plantumlService.js";
import { addTheme } from "../themeService.js";

/**
 * Registers the markdown diagram commands:
 *
 * - `pumlhelper.integrate` inlines the `.puml` sources of diagram images as
 *   fenced PlantUML blocks.
 * - `pumlhelper.extract` moves fenced PlantUML blocks into `.puml` files under
 *   `./plantuml` and replaces them with the rendered `.svg` images.
 *
 * The active markdown editor is processed in place; with any other editor
 * (or none) the user picks a markdown file or a folder to process recursively.
 */

/** Code of the `pumlhelper.integrate` command. */
export const INTEGRATE_COMMAND = "pumlhelper.integrate";

/** Code of the `pumlhelper.extract` command. */
export const EXTRACT_COMMAND = "pumlhelper.extract";

type Mode = "integrate" | "extract";

interface Totals {
  changedFiles: number;
  changed: number;
  written: number;
  warnings: string[];
}

interface EditorTarget {
  editor: vscode.TextEditor;
  file: string;
  text: string;
}

interface Targets {
  files: string[];
  editor: EditorTarget | undefined;
}

/** Max number of warnings shown in the summary notification. */
const MAX_WARNINGS = 5;

export function registerIntegrateCommand(): vscode.Disposable {
  return vscode.commands.registerCommand(INTEGRATE_COMMAND, async () => {
    await run("integrate");
  });
}

export function registerExtractCommand(): vscode.Disposable {
  return vscode.commands.registerCommand(EXTRACT_COMMAND, async () => {
    await run("extract");
  });
}

async function run(mode: Mode): Promise<void> {
  try {
    const targets = await resolveTargets();
    if (targets === undefined) {
      return;
    }
    if (targets.files.length === 0) {
      void vscode.window.showInformationMessage("No markdown files found.");
      return;
    }

    const totals: Totals = {
      changedFiles: 0,
      changed: 0,
      written: 0,
      warnings: [],
    };

    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: progressTitle(mode),
        cancellable: false,
      },
      async (progress) => {
        for (const file of targets.files) {
          progress.report({ message: path.basename(file) });
          await processFile(file, mode, targets, totals);
        }
      }
    );

    report(mode, totals);
    try {
      await vscode.commands.executeCommand("markdown.preview.refresh");
    } catch {
      // No markdown preview is open - nothing to refresh.
    }
  } catch (error) {
    void vscode.window.showErrorMessage(
      `PlantUML ${mode} failed: ${errorMessage(error)}`
    );
  }
}

async function resolveTargets(): Promise<Targets | undefined> {
  const active = vscode.window.activeTextEditor;
  if (active !== undefined && isMarkdownFile(active.document.fileName)) {
    if (active.document.uri.scheme !== "file") {
      void vscode.window.showErrorMessage(
        "Save the markdown file before processing its diagram references."
      );
      return undefined;
    }
    const file = active.document.fileName;
    return {
      files: [file],
      editor: { editor: active, file, text: active.document.getText() },
    };
  }

  const picked = await vscode.window.showOpenDialog({
    canSelectFiles: true,
    canSelectFolders: true,
    canSelectMany: false,
    openLabel: "Process Markdown",
    filters: {
      Markdown: [...MARKDOWN_EXTENSIONS].map((extension) => extension.slice(1)),
    },
  });
  if (picked === undefined || picked.length === 0) {
    return undefined;
  }

  const collection = collectMarkdownFiles(picked.map((uri) => uri.fsPath));
  for (const warning of collection.warnings) {
    void vscode.window.showWarningMessage(warning);
  }
  return { files: collection.files, editor: undefined };
}

async function processFile(
  file: string,
  mode: Mode,
  targets: Targets,
  totals: Totals
): Promise<void> {
  const fromEditor = targets.editor?.file === file ? targets.editor : undefined;
  let text: string;
  try {
    text = fromEditor?.text ?? fs.readFileSync(file, "utf8");
  } catch (error) {
    totals.warnings.push(`${path.basename(file)}: ${errorMessage(error)}`);
    return;
  }

  const result =
    mode === "integrate"
      ? integrateReferences(text, path.dirname(file))
      : await extractReferences(text, path.dirname(file), renderViaServer, {
          documentName: documentStem(file),
        });

  addTotals(totals, file, result);
  /* v8 ignore next -- both paths are exercised, but v8 reports the early
     return's else path as uncovered. */
  if (result.text === text) {
    return;
  }

  totals.changedFiles += 1;
  if (fromEditor === undefined) {
    try {
      fs.writeFileSync(file, result.text, "utf8");
    } catch (error) {
      totals.warnings.push(`${path.basename(file)}: ${errorMessage(error)}`);
    }
  } else {
    await applyToEditor(fromEditor.editor, result.text, file, totals);
  }
}

function addTotals(
  totals: Totals,
  file: string,
  result: DiagramLinkResult
): void {
  totals.changed += result.changed;
  totals.written += result.written.length;
  for (const warning of result.warnings) {
    totals.warnings.push(`${path.basename(file)}: ${warning}`);
  }
}

async function applyToEditor(
  editor: vscode.TextEditor,
  text: string,
  file: string,
  totals: Totals
): Promise<void> {
  const document = editor.document;
  const range = new vscode.Range(
    document.positionAt(0),
    document.positionAt(document.getText().length)
  );
  const applied = await editor.edit((builder) => {
    builder.replace(range, text);
  });
  if (!applied) {
    totals.warnings.push(
      `${path.basename(file)}: the editor did not accept the changes`
    );
  }
}

// Diagrams are rendered with the configured server and theme, exactly like
// the markdown preview does.
const renderViaServer: RenderSvg = async (diagramText) =>
  fetchSvg(addTheme(diagramText));

function report(mode: Mode, totals: Totals): void {
  if (totals.changed > 0) {
    const verb = mode === "integrate" ? "Integrated" : "Extracted";
    const diagrams = plural(totals.changed, "diagram");
    const files = plural(totals.changedFiles, "file");
    const rendered =
      mode === "extract"
        ? ` (rendered ${plural(totals.written, "SVG file")})`
        : "";
    void vscode.window.showInformationMessage(
      `${verb} ${diagrams} in ${files}${rendered}.`
    );
  } else if (totals.warnings.length === 0) {
    void vscode.window.showInformationMessage(
      mode === "integrate"
        ? "No .svg diagram images with a .puml source found."
        : "No PlantUML code blocks found."
    );
  }

  if (totals.warnings.length > 0) {
    void vscode.window.showWarningMessage(summarizeWarnings(totals.warnings));
  }
}

function summarizeWarnings(warnings: string[]): string {
  const shown = warnings.slice(0, MAX_WARNINGS).join("\n");
  const hidden = warnings.length - MAX_WARNINGS;
  return hidden > 0
    ? `${shown}\n…and ${plural(hidden, "more warning")}`
    : shown;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function progressTitle(mode: Mode): string {
  return mode === "integrate"
    ? "PlantUML: integrating diagram references…"
    : "PlantUML: extracting diagrams…";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
