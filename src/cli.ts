#!/usr/bin/env node
/* v8 ignore start - thin I/O wrapper around the tested modules */

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  FormatFileResult,
  MARKDOWN_EXTENSIONS,
  PLANTUML_EXTENSIONS,
  formatMarkdownContent,
  formatPlantUmlContent,
} from "./cliFormat.js";
import {
  DiagramLinkResult,
  extractFile,
  integrateFile,
} from "./markdown/diagramFiles.js";
import { collectMarkdownFiles } from "./markdown/markdownFiles.js";
import { renderSvgFromServer } from "./serverRender.js";
import { sanitizeSvg } from "./svgSanitizer.js";

/** Server used by `pumlfmt extract` when no `--server` is given. */
const DEFAULT_SERVER = "https://www.plantuml.com/plantuml";

const USAGE = `Usage: pumlfmt [options] <file>...
       pumlfmt integrate [options] <file|directory>...
       pumlfmt extract [options] <file|directory>...

Auto-formats PlantUML diagrams (fixes the arrow layout) in .puml files or
in \`\`\`plantuml code blocks of markdown files. Files are modified in place.

Commands (the default is format):
  format     Auto-format PlantUML diagrams
  integrate  Inline the .puml sources of diagram images as fenced PlantUML
             blocks (keeps the source files on disk)
  extract    Move fenced PlantUML blocks into .puml files (default folder
             'plantuml'), render them to .svg and replace the blocks with
             image references

Options:
  -r, --reset          Reset arrow directions to their defaults before formatting
  -c, --check          Do not write; exit with code 1 if a file would change
  -d, --dir <folder>   Folder for diagrams extracted from markdown (default: plantuml)
  -s, --server <url>   PlantUML server used by extract (default: ${DEFAULT_SERVER})
  -g, --get            Use GET instead of POST for extract requests
  -h, --help           Show this help
  -V, --version        Print the version

Supported file types:
  PlantUML:  ${[...PLANTUML_EXTENSIONS].join(", ")}
  Markdown:  ${[...MARKDOWN_EXTENSIONS].join(", ")} (\`\`\`plantuml / \`\`\`puml blocks)
`;

type DiagramCommand = "integrate" | "extract";

interface CliArgs {
  rebuild: boolean;
  check: boolean;
  files: string[];
}

interface DiagramArgs {
  check: boolean;
  server: string;
  method: "get" | "post";
  folder: string;
  files: string[];
}

async function main(argv: string[]): Promise<number> {
  const command = argv[0];
  if (command === "integrate" || command === "extract") {
    return runDiagramCommand(command, argv.slice(1));
  }
  return runFormat(argv);
}

function runFormat(argv: string[]): number {
  const args = parseFormatArgs(argv);
  if (typeof args === "number") {
    return args;
  }

  let exitCode = 0;
  let wouldChange = false;

  for (const file of args.files) {
    const result = processFile(file, args.rebuild, args.check);
    if (result === undefined) {
      exitCode = 1;
    } else if (result.changed > 0) {
      wouldChange = true;
    }
  }

  if (args.check && wouldChange) {
    return 1;
  }
  return exitCode;
}

// Returns the parsed arguments, or an exit code when the program should
// stop right away (0 for --help/--version, 2 for usage errors).
function parseFormatArgs(argv: string[]): CliArgs | number {
  const args: CliArgs = { rebuild: false, check: false, files: [] };

  for (const arg of argv) {
    if (arg === "-h" || arg === "--help") {
      process.stdout.write(USAGE);
      return 0;
    } else if (arg === "-V" || arg === "--version") {
      process.stdout.write(`pumlfmt ${readVersion()}\n`);
      return 0;
    } else if (arg === "-r" || arg === "--reset") {
      args.rebuild = true;
    } else if (arg === "-c" || arg === "--check") {
      args.check = true;
    } else if (arg.startsWith("-")) {
      process.stderr.write(`pumlfmt: unknown option '${arg}'\n\n${USAGE}`);
      return 2;
    } else {
      args.files.push(arg);
    }
  }

  if (args.files.length === 0) {
    process.stderr.write(`pumlfmt: no input files\n\n${USAGE}`);
    return 2;
  }
  return args;
}

function parseDiagramArgs(argv: string[]): DiagramArgs | number {
  const args: DiagramArgs = {
    check: false,
    server: DEFAULT_SERVER,
    method: "post",
    folder: "plantuml",
    files: [],
  };

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index] ?? "";
    if (arg === "-h" || arg === "--help") {
      process.stdout.write(USAGE);
      return 0;
    } else if (arg === "-V" || arg === "--version") {
      process.stdout.write(`pumlfmt ${readVersion()}\n`);
      return 0;
    } else if (arg === "-c" || arg === "--check") {
      args.check = true;
    } else if (arg === "-g" || arg === "--get") {
      args.method = "get";
    } else if (arg === "-d" || arg === "--dir") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("-")) {
        process.stderr.write(
          `pumlfmt: option '${arg}' requires a folder\n\n${USAGE}`
        );
        return 2;
      }
      args.folder = value;
      index += 1;
    } else if (arg.startsWith("--dir=")) {
      args.folder = arg.slice("--dir=".length);
    } else if (arg === "-s" || arg === "--server") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("-")) {
        process.stderr.write(
          `pumlfmt: option '${arg}' requires a URL\n\n${USAGE}`
        );
        return 2;
      }
      args.server = value;
      index += 1;
    } else if (arg.startsWith("--server=")) {
      args.server = arg.slice("--server=".length);
    } else if (arg.startsWith("-")) {
      process.stderr.write(`pumlfmt: unknown option '${arg}'\n\n${USAGE}`);
      return 2;
    } else {
      args.files.push(arg);
    }
  }

  if (args.files.length === 0) {
    process.stderr.write(`pumlfmt: no input files\n\n${USAGE}`);
    return 2;
  }
  return args;
}

async function runDiagramCommand(
  command: DiagramCommand,
  argv: string[]
): Promise<number> {
  const args = parseDiagramArgs(argv);
  if (typeof args === "number") {
    return args;
  }

  const collection = collectMarkdownFiles(args.files);
  for (const warning of collection.warnings) {
    process.stderr.write(`pumlfmt: warning: ${warning}\n`);
  }
  if (collection.files.length === 0) {
    process.stderr.write("pumlfmt: no markdown files found\n");
    return 1;
  }

  let exitCode = 0;
  let wouldChange = false;

  for (const file of collection.files) {
    const result = await processDiagramFile(file, command, args);
    if (result === undefined) {
      exitCode = 1;
    } else {
      reportDiagramResult(file, command, args.check, result);
      if (result.changed > 0) {
        wouldChange = true;
      }
    }
  }

  if (args.check && wouldChange) {
    return 1;
  }
  return exitCode;
}

async function processDiagramFile(
  file: string,
  command: DiagramCommand,
  args: DiagramArgs
): Promise<DiagramLinkResult | undefined> {
  try {
    if (command === "integrate") {
      return integrateFile(file, args.check);
    }
    return await extractFile(
      file,
      async (diagramText) =>
        sanitizeSvg(
          await renderSvgFromServer(diagramText, {
            serverUrl: args.server,
            method: args.method,
          })
        ),
      { dryRun: args.check, folder: args.folder }
    );
  } catch (e) {
    process.stderr.write(`pumlfmt: ${file}: ${errorMessage(e)}\n`);
    return undefined;
  }
}

function reportDiagramResult(
  file: string,
  command: DiagramCommand,
  check: boolean,
  result: DiagramLinkResult
): void {
  for (const warning of result.warnings) {
    process.stderr.write(`pumlfmt: warning: ${file}: ${warning}\n`);
  }

  if (result.changed === 0) {
    process.stdout.write(`unchanged  ${file}\n`);
  } else if (check) {
    process.stdout.write(
      `would ${command}  ${file} (${count(result.changed, "diagram")})\n`
    );
  } else {
    const written =
      command === "extract"
        ? `, ${count(result.written.length, "svg file")}`
        : "";
    process.stdout.write(
      `${command === "integrate" ? "integrated" : "extracted"}  ${file} (${count(
        result.changed,
        "diagram"
      )}${written})\n`
    );
  }
}

// Formats a single file in place. Returns undefined on failure.
function processFile(
  file: string,
  rebuild: boolean,
  check: boolean
): FormatFileResult | undefined {
  const ext = path.extname(file).toLowerCase();
  let content: string;
  try {
    content = fs.readFileSync(file, "utf8");
  } catch (e) {
    process.stderr.write(`pumlfmt: ${errorMessage(e)}\n`);
    return undefined;
  }

  let result: FormatFileResult;
  if (MARKDOWN_EXTENSIONS.has(ext)) {
    result = formatMarkdownContent(content, rebuild);
  } else if (PLANTUML_EXTENSIONS.has(ext)) {
    result = formatPlantUmlContent(content, rebuild);
  } else {
    process.stderr.write(`pumlfmt: ${file}: unsupported file type '${ext}'\n`);
    return undefined;
  }

  for (const warning of result.warnings) {
    process.stderr.write(`pumlfmt: warning: ${file}: ${warning}\n`);
  }
  if (result.found === 0 && result.warnings.length === 0) {
    process.stderr.write(`pumlfmt: warning: ${file}: no PlantUML found\n`);
  }

  if (result.changed === 0) {
    process.stdout.write(`unchanged  ${file}\n`);
  } else if (check) {
    process.stdout.write(
      `would format  ${file} (${count(result.changed, "diagram")})\n`
    );
  } else {
    try {
      fs.writeFileSync(file, result.text, "utf8");
    } catch (e) {
      process.stderr.write(`pumlfmt: ${errorMessage(e)}\n`);
      return undefined;
    }
    process.stdout.write(
      `formatted  ${file} (${count(result.changed, "diagram")})\n`
    );
  }
  return result;
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function readVersion(): string {
  // package.json is two levels up from out/src/cli.js (or one level up when
  // running from the sources with tsx).
  const dir = path.dirname(fileURLToPath(import.meta.url));
  for (const candidate of ["../../package.json", "../package.json"]) {
    try {
      const raw = fs.readFileSync(path.join(dir, candidate), "utf8");
      const pkg = JSON.parse(raw) as { name?: string; version?: string };
      if (pkg.name === "plantuml-helpers" && pkg.version !== undefined) {
        return pkg.version;
      }
    } catch {
      // try the next candidate
    }
  }
  return "unknown";
}

process.exit(await main(process.argv.slice(2)));

/* v8 ignore stop */
