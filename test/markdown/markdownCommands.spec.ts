import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const mocks = vi.hoisted(() => ({
  registerCommand: vi.fn(),
  executeCommand: vi.fn(),
  showOpenDialog: vi.fn(),
  showInformationMessage: vi.fn(),
  showWarningMessage: vi.fn(),
  showErrorMessage: vi.fn(),
  withProgress: vi.fn(),
  fetchSvg: vi.fn(),
  addTheme: vi.fn(),
  activeTextEditor: undefined as unknown,
}));

vi.mock("vscode", () => ({
  commands: {
    registerCommand: mocks.registerCommand,
    executeCommand: mocks.executeCommand,
  },
  window: {
    get activeTextEditor() {
      return mocks.activeTextEditor;
    },
    showOpenDialog: mocks.showOpenDialog,
    showInformationMessage: mocks.showInformationMessage,
    showWarningMessage: mocks.showWarningMessage,
    showErrorMessage: mocks.showErrorMessage,
    withProgress: mocks.withProgress,
  },
  ProgressLocation: { Notification: 15 },
  Range: class Range {
    constructor(
      public readonly start: unknown,
      public readonly end: unknown
    ) {}
  },
}));

vi.mock("../../src/plantumlService.js", () => ({
  fetchSvg: mocks.fetchSvg,
}));

vi.mock("../../src/themeService.js", () => ({
  addTheme: mocks.addTheme,
}));

import {
  EXTRACT_COMMAND,
  INTEGRATE_COMMAND,
  registerExtractCommand,
  registerIntegrateCommand,
} from "../../src/markdown/markdownCommands";

const DIAGRAM = "@startuml\nA -> B\n@enduml";

function lines(...values: string[]): string {
  return values.join("\n");
}

function integrated(target = "diagram.puml"): string {
  return lines(
    `<!-- plantuml-source: ${target} -->`,
    "```plantuml",
    "@startuml",
    "A -> B",
    "@enduml",
    "```"
  );
}

function fence(body = DIAGRAM): string {
  return lines("```plantuml", body, "```");
}

let dir: string;

beforeEach(() => {
  vi.clearAllMocks();
  dir = mkdtempSync(join(tmpdir(), "puml-commands-"));
  mocks.activeTextEditor = undefined;
  mocks.withProgress.mockImplementation(
    async (
      _options: unknown,
      task: (progress: { report: (value: unknown) => void }) => Promise<void>
    ) => task({ report: () => undefined })
  );
  mocks.executeCommand.mockResolvedValue(undefined);
  mocks.registerCommand.mockReturnValue({ dispose: vi.fn() });
  mocks.addTheme.mockImplementation((text: string) => text);
  mocks.fetchSvg.mockResolvedValue("<svg/>");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function handlerFor(command: string): () => Promise<void> {
  const call = mocks.registerCommand.mock.calls.find(
    (registered) => registered[0] === command
  );
  return call?.[1] as () => Promise<void>;
}

function markdownEditor(file: string, text: string, accepted = true) {
  const replace = vi.fn();
  const edit = vi.fn(
    async (callback: (builder: { replace: typeof replace }) => void) => {
      callback({ replace });
      return accepted;
    }
  );
  const editor = {
    document: {
      fileName: file,
      uri: { scheme: "file" },
      getText: () => text,
      positionAt: (offset: number) => offset,
    },
    edit,
  };
  return { editor, replace };
}

describe("command registration", () => {
  it("registers both diagram commands", () => {
    registerIntegrateCommand();
    registerExtractCommand();

    expect(mocks.registerCommand).toHaveBeenCalledWith(
      INTEGRATE_COMMAND,
      expect.any(Function)
    );
    expect(mocks.registerCommand).toHaveBeenCalledWith(
      EXTRACT_COMMAND,
      expect.any(Function)
    );
  });
});

describe("pumlhelper.integrate", () => {
  it("inlines the source into the active markdown editor", async () => {
    writeFileSync(join(dir, "diagram.puml"), DIAGRAM);
    const { editor, replace } = markdownEditor(
      join(dir, "doc.md"),
      "![diagram](diagram.svg)"
    );
    mocks.activeTextEditor = editor;

    registerIntegrateCommand();
    await handlerFor(INTEGRATE_COMMAND)();

    expect(replace).toHaveBeenCalledWith(expect.anything(), integrated());
    expect(mocks.showInformationMessage).toHaveBeenCalledWith(
      "Integrated 1 diagram in 1 file."
    );
    expect(mocks.showWarningMessage).not.toHaveBeenCalled();
    expect(mocks.executeCommand).toHaveBeenCalledWith(
      "markdown.preview.refresh"
    );
  });

  it("warns when the editor rejects the edit", async () => {
    writeFileSync(join(dir, "diagram.puml"), DIAGRAM);
    const { editor } = markdownEditor(
      join(dir, "doc.md"),
      "![d](diagram.svg)",
      false
    );
    mocks.activeTextEditor = editor;

    registerIntegrateCommand();
    await handlerFor(INTEGRATE_COMMAND)();

    expect(mocks.showWarningMessage).toHaveBeenCalledWith(
      expect.stringContaining("the editor did not accept the changes")
    );
  });

  it("asks for a file or folder when no markdown editor is active", async () => {
    writeFileSync(join(dir, "diagram.puml"), DIAGRAM);
    writeFileSync(join(dir, "a.md"), "![diagram](diagram.svg)");
    mocks.showOpenDialog.mockResolvedValue([{ fsPath: dir }]);

    registerIntegrateCommand();
    await handlerFor(INTEGRATE_COMMAND)();

    expect(mocks.showOpenDialog).toHaveBeenCalledTimes(1);
    expect(readFileSync(join(dir, "a.md"), "utf8")).toBe(integrated());
    expect(mocks.showInformationMessage).toHaveBeenCalledWith(
      "Integrated 1 diagram in 1 file."
    );
  });

  it("processes a picked folder recursively", async () => {
    writeFileSync(join(dir, "diagram.puml"), DIAGRAM);
    writeFileSync(join(dir, "a.md"), "![diagram](diagram.svg)");
    mkdirSync(join(dir, "sub"));
    writeFileSync(join(dir, "sub", "diagram.puml"), DIAGRAM);
    writeFileSync(join(dir, "sub", "b.md"), "![diagram](diagram.svg)");
    mocks.showOpenDialog.mockResolvedValue([{ fsPath: dir }]);

    registerIntegrateCommand();
    await handlerFor(INTEGRATE_COMMAND)();

    expect(readFileSync(join(dir, "sub", "b.md"), "utf8")).toBe(integrated());
    expect(mocks.showInformationMessage).toHaveBeenCalledWith(
      "Integrated 2 diagrams in 2 files."
    );
  });

  it("reports missing sources from a picked folder", async () => {
    writeFileSync(join(dir, "a.md"), "![diagram](diagram.svg)");
    mocks.showOpenDialog.mockResolvedValue([{ fsPath: dir }]);

    registerIntegrateCommand();
    await handlerFor(INTEGRATE_COMMAND)();

    expect(mocks.showWarningMessage).toHaveBeenCalledWith(
      expect.stringContaining('"diagram.svg": no .puml source found')
    );
  });

  it("warns about a picked non-markdown file and stops", async () => {
    writeFileSync(join(dir, "notes.txt"), "");
    mocks.showOpenDialog.mockResolvedValue([
      { fsPath: join(dir, "notes.txt") },
    ]);

    registerIntegrateCommand();
    await handlerFor(INTEGRATE_COMMAND)();

    expect(mocks.showWarningMessage).toHaveBeenCalledWith(
      expect.stringContaining("skipping non-markdown file")
    );
    expect(mocks.showInformationMessage).toHaveBeenCalledWith(
      "No markdown files found."
    );
  });

  it("does nothing when the picker is cancelled", async () => {
    mocks.showOpenDialog.mockResolvedValue(undefined);

    registerIntegrateCommand();
    await handlerFor(INTEGRATE_COMMAND)();

    expect(mocks.showInformationMessage).not.toHaveBeenCalled();
    expect(mocks.showWarningMessage).not.toHaveBeenCalled();
    expect(mocks.executeCommand).not.toHaveBeenCalled();
  });

  it("summarizes many warnings", async () => {
    const text = Array.from(
      { length: 6 },
      (_value, index) => `![d](m${index}.svg)`
    ).join("\n");
    const { editor } = markdownEditor(join(dir, "doc.md"), text);
    mocks.activeTextEditor = editor;

    registerIntegrateCommand();
    await handlerFor(INTEGRATE_COMMAND)();

    expect(mocks.showWarningMessage).toHaveBeenCalledWith(
      expect.stringContaining("…and 1 more warning")
    );
    expect(mocks.showInformationMessage).not.toHaveBeenCalled();
  });

  it("warns when a picked markdown file cannot be read", async () => {
    const markdown = join(dir, "a.md");
    writeFileSync(markdown, "![d](diagram.svg)");
    writeFileSync(join(dir, "diagram.puml"), DIAGRAM);
    mocks.showOpenDialog.mockResolvedValue([{ fsPath: markdown }]);
    chmodSync(markdown, 0o000);

    try {
      registerIntegrateCommand();
      await handlerFor(INTEGRATE_COMMAND)();
    } finally {
      chmodSync(markdown, 0o644);
    }

    expect(mocks.showWarningMessage).toHaveBeenCalledWith(
      expect.stringContaining("a.md: EACCES")
    );
  });

  it("warns when a picked markdown file cannot be written", async () => {
    const markdown = join(dir, "a.md");
    writeFileSync(markdown, "![d](diagram.svg)");
    writeFileSync(join(dir, "diagram.puml"), DIAGRAM);
    mocks.showOpenDialog.mockResolvedValue([{ fsPath: markdown }]);
    chmodSync(markdown, 0o444);

    try {
      registerIntegrateCommand();
      await handlerFor(INTEGRATE_COMMAND)();
    } finally {
      chmodSync(markdown, 0o644);
    }

    expect(mocks.showWarningMessage).toHaveBeenCalledWith(
      expect.stringContaining("a.md: EACCES")
    );
  });

  it("refuses unsaved markdown documents", async () => {
    mocks.activeTextEditor = {
      document: {
        fileName: "doc.md",
        uri: { scheme: "untitled" },
        getText: () => "",
        positionAt: () => 0,
      },
      edit: vi.fn(),
    };

    registerIntegrateCommand();
    await handlerFor(INTEGRATE_COMMAND)();

    expect(mocks.showErrorMessage).toHaveBeenCalledWith(
      "Save the markdown file before processing its diagram references."
    );
    expect(mocks.showOpenDialog).not.toHaveBeenCalled();
  });

  it("reports an unexpected failure", async () => {
    mocks.withProgress.mockRejectedValueOnce("boom");
    const { editor } = markdownEditor(join(dir, "doc.md"), fence());
    mocks.activeTextEditor = editor;

    registerIntegrateCommand();
    await handlerFor(INTEGRATE_COMMAND)();

    expect(mocks.showErrorMessage).toHaveBeenCalledWith(
      "PlantUML integrate failed: boom"
    );
  });

  it("reports when there are no diagram images", async () => {
    const { editor } = markdownEditor(join(dir, "doc.md"), "no diagrams here");
    mocks.activeTextEditor = editor;

    registerIntegrateCommand();
    await handlerFor(INTEGRATE_COMMAND)();

    expect(mocks.showInformationMessage).toHaveBeenCalledWith(
      "No .svg diagram images with a .puml source found."
    );
  });
});

describe("pumlhelper.extract", () => {
  it("extracts the fenced block and rewrites the editor", async () => {
    const { editor, replace } = markdownEditor(
      join(dir, "doc.md"),
      fence(lines("@startuml overview", "A -> B", "@enduml"))
    );
    mocks.activeTextEditor = editor;

    registerExtractCommand();
    await handlerFor(EXTRACT_COMMAND)();

    const source = "@startuml overview\nA -> B\n@enduml\n";
    expect(mocks.addTheme).toHaveBeenCalledWith(source);
    expect(mocks.fetchSvg).toHaveBeenCalledWith(source);
    expect(
      readFileSync(join(dir, "plantuml", "doc_01_overview.puml"), "utf8")
    ).toBe(source);
    expect(
      readFileSync(join(dir, "plantuml", "doc_01_overview.svg"), "utf8")
    ).toBe("<svg/>");
    expect(replace).toHaveBeenCalledWith(
      expect.anything(),
      "![overview](plantuml/doc_01_overview.svg)"
    );
    expect(mocks.showInformationMessage).toHaveBeenCalledWith(
      "Extracted 1 diagram in 1 file (rendered 1 SVG file)."
    );
  });

  it("writes back to the source recorded in a marker and drops it", async () => {
    const { editor, replace } = markdownEditor(
      join(dir, "doc.md"),
      lines("<!-- plantuml-source: plantuml/existing.puml -->", fence())
    );
    mocks.activeTextEditor = editor;

    registerExtractCommand();
    await handlerFor(EXTRACT_COMMAND)();

    expect(readFileSync(join(dir, "plantuml", "existing.puml"), "utf8")).toBe(
      `${DIAGRAM}\n`
    );
    expect(replace).toHaveBeenCalledWith(
      expect.anything(),
      "![existing](plantuml/existing.svg)"
    );
  });

  it("reports render failures and keeps the block", async () => {
    const { editor, replace } = markdownEditor(join(dir, "doc.md"), fence());
    mocks.activeTextEditor = editor;
    mocks.fetchSvg.mockRejectedValue(new Error("server down"));

    registerExtractCommand();
    await handlerFor(EXTRACT_COMMAND)();

    expect(replace).not.toHaveBeenCalled();
    expect(existsSync(join(dir, "plantuml", "doc_01.svg"))).toBe(false);
    expect(mocks.showWarningMessage).toHaveBeenCalledWith(
      expect.stringContaining("could not render (server down)")
    );
    expect(mocks.showInformationMessage).not.toHaveBeenCalled();
  });

  it("reports when there are no PlantUML blocks", async () => {
    const { editor } = markdownEditor(join(dir, "doc.md"), "no diagrams here");
    mocks.activeTextEditor = editor;

    registerExtractCommand();
    await handlerFor(EXTRACT_COMMAND)();

    expect(mocks.showInformationMessage).toHaveBeenCalledWith(
      "No PlantUML code blocks found."
    );
  });
});
