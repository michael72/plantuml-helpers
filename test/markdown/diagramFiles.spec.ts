import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  extractFile,
  extractReferences,
  integrateFile,
  integrateReferences,
} from "../../src/markdown/diagramFiles";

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

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "puml-diagrams-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("integrateReferences", () => {
  it("inlines the .puml source of an .svg image as a fenced block", () => {
    writeFileSync(join(dir, "diagram.puml"), DIAGRAM);

    const result = integrateReferences("![diagram](diagram.svg)", dir);

    expect(result.text).toBe(integrated());
    expect(result.found).toBe(1);
    expect(result.changed).toBe(1);
    expect(result.warnings).toEqual([]);
    expect(result.written).toEqual([]);
  });

  it("records an image label that is not the derived alt text", () => {
    writeFileSync(join(dir, "example.puml"), DIAGRAM);

    const result = integrateReferences(
      "![My First Example - with some text](example.svg)",
      dir
    );

    expect(result.text).toBe(
      lines(
        '<!-- plantuml-source: example.puml label="My First Example - with some text" -->',
        "```plantuml",
        "@startuml",
        "A -> B",
        "@enduml",
        "```"
      )
    );
  });

  it("leaves an empty image label to the derived alt text", () => {
    writeFileSync(join(dir, "diagram.puml"), DIAGRAM);

    const result = integrateReferences("![](diagram.svg)", dir);

    expect(result.text).toBe(integrated());
  });

  it("omits a label that extract would derive from the diagram name", () => {
    mkdirSync(join(dir, "plantuml"));
    writeFileSync(
      join(dir, "plantuml", "doc_01_overview.puml"),
      "@startuml overview\nA -> B\n@enduml"
    );

    const result = integrateReferences(
      "![overview](plantuml/doc_01_overview.svg)",
      dir
    );

    expect(result.text).toBe(
      lines(
        "<!-- plantuml-source: plantuml/doc_01_overview.puml -->",
        "```plantuml",
        "@startuml overview",
        "A -> B",
        "@enduml",
        "```"
      )
    );
  });

  it("keeps the label of a marker above the image", () => {
    writeFileSync(join(dir, "example.puml"), DIAGRAM);
    const text = lines(
      '<!-- plantuml-source: example.puml label="Original label" -->',
      "![](example.svg)"
    );

    const result = integrateReferences(text, dir);

    expect(result.text).toBe(
      lines(
        '<!-- plantuml-source: example.puml label="Original label" -->',
        "```plantuml",
        "@startuml",
        "A -> B",
        "@enduml",
        "```"
      )
    );
  });

  it("uses the source recorded in a marker above the image", () => {
    mkdirSync(join(dir, "plantuml"));
    writeFileSync(join(dir, "plantuml", "custom.puml"), DIAGRAM);
    const text = lines(
      "<!-- plantuml-source: plantuml/custom.puml -->",
      "![custom](plantuml/custom.svg)"
    );

    const result = integrateReferences(text, dir);

    expect(result.text).toBe(integrated("plantuml/custom.puml"));
  });

  it("inlines a percent-encoded reference from its decoded sibling", () => {
    mkdirSync(join(dir, "diagrams"));
    writeFileSync(join(dir, "diagrams", "my diagram.puml"), DIAGRAM);

    const result = integrateReferences(
      "![my diagram](diagrams/my%20diagram.svg)",
      dir
    );

    expect(result.text).toBe(
      lines(
        "<!-- plantuml-source: diagrams/my diagram.puml -->",
        "```plantuml",
        "@startuml",
        "A -> B",
        "@enduml",
        "```"
      )
    );
  });

  it("keeps the indentation of the image line", () => {
    writeFileSync(join(dir, "diagram.puml"), DIAGRAM);

    const result = integrateReferences("  ![diagram](diagram.svg)", dir);

    expect(result.text).toBe(
      lines(
        "  <!-- plantuml-source: diagram.puml -->",
        "  ```plantuml",
        "  @startuml",
        "  A -> B",
        "  @enduml",
        "  ```"
      )
    );
  });

  it("warns when there is no .puml source for the image", () => {
    const result = integrateReferences("![d](missing.svg)", dir);

    expect(result.text).toBe("![d](missing.svg)");
    expect(result.changed).toBe(0);
    expect(result.found).toBe(1);
    expect(result.warnings).toEqual(['"missing.svg": no .puml source found']);
  });

  it("warns when the recorded source does not exist", () => {
    const text = lines(
      "<!-- plantuml-source: plantuml/missing.puml -->",
      "![d](diagram.svg)"
    );

    const result = integrateReferences(text, dir);

    expect(result.text).toBe(text);
    expect(result.warnings).toEqual(['"diagram.svg": no .puml source found']);
  });

  it("refuses a marker source outside the markdown folder", () => {
    mkdirSync(join(dir, "docs", "inner"), { recursive: true });
    writeFileSync(join(dir, "escaped.puml"), DIAGRAM);
    const markdownDir = join(dir, "docs", "inner");
    const text = lines(
      "<!-- plantuml-source: ../../escaped.puml -->",
      "![escaped](escaped.svg)"
    );

    const result = integrateReferences(text, markdownDir);

    expect(result.text).toBe(text);
    expect(result.changed).toBe(0);
    expect(result.warnings).toEqual([
      'marker source "../../escaped.puml" is outside the markdown folder',
    ]);
  });

  it("refuses a marker source that is not a .puml file", () => {
    writeFileSync(join(dir, "secret.txt"), "secret");
    const text = lines(
      "<!-- plantuml-source: secret.txt -->",
      "![d](diagram.svg)"
    );

    const result = integrateReferences(text, dir);

    expect(result.text).toBe(text);
    expect(result.changed).toBe(0);
    expect(result.warnings).toEqual([
      'marker source "secret.txt" is not a .puml file',
    ]);
  });

  it("refuses an image source outside the markdown folder", () => {
    mkdirSync(join(dir, "docs", "inner"), { recursive: true });
    writeFileSync(join(dir, "escaped.puml"), DIAGRAM);
    const markdownDir = join(dir, "docs", "inner");
    const text = "![escaped](../../escaped.svg)";

    const result = integrateReferences(text, markdownDir);

    expect(result.text).toBe(text);
    expect(result.changed).toBe(0);
    expect(result.warnings).toEqual([
      'source "../../escaped.puml" is outside the markdown folder',
    ]);
  });

  it.skipIf(process.platform === "win32")(
    "refuses an image source that links outside the markdown folder",
    () => {
      const outside = join(dir, "outside.puml");
      writeFileSync(outside, DIAGRAM);
      const markdownDir = join(dir, "docs");
      mkdirSync(markdownDir);
      writeFileSync(join(markdownDir, "escaped.svg"), "<svg/>");
      symlinkSync(outside, join(markdownDir, "escaped.puml"));
      const text = "![escaped](escaped.svg)";

      const result = integrateReferences(text, markdownDir);

      expect(result.text).toBe(text);
      expect(result.changed).toBe(0);
      expect(result.warnings).toEqual([
        'source "escaped.puml" is outside the markdown folder',
      ]);
    }
  );

  it("warns about an image that is not alone on its line", () => {
    writeFileSync(join(dir, "diagram.puml"), DIAGRAM);

    const result = integrateReferences("see ![d](diagram.svg)", dir);

    expect(result.text).toBe("see ![d](diagram.svg)");
    expect(result.warnings).toEqual([
      '"diagram.svg": image is not alone on its line',
    ]);
  });

  it("warns when the .puml source cannot be read", () => {
    mkdirSync(join(dir, "diagram.puml"));

    const result = integrateReferences("![diagram](diagram.svg)", dir);

    expect(result.text).toBe("![diagram](diagram.svg)");
    expect(result.warnings[0]).toContain("could not read");
  });

  it("ignores plain links, definitions and other image types", () => {
    writeFileSync(join(dir, "diagram.puml"), DIAGRAM);
    const text = lines(
      "[link](diagram.svg)",
      "[ref]: diagram.svg",
      "![d](diagram.png)"
    );

    const result = integrateReferences(text, dir);

    expect(result.text).toBe(text);
    expect(result.found).toBe(0);
    expect(result.changed).toBe(0);
    expect(result.warnings).toEqual([]);
  });

  it("ignores remote references and references in code blocks", () => {
    writeFileSync(join(dir, "diagram.puml"), DIAGRAM);
    const text = lines(
      "![remote](https://example.com/diagram.svg)",
      "```",
      "![code](diagram.svg)",
      "```"
    );

    const result = integrateReferences(text, dir);

    expect(result.text).toBe(text);
    expect(result.found).toBe(0);
    expect(result.changed).toBe(0);
  });

  it("keeps the indentation of an existing marker", () => {
    writeFileSync(join(dir, "diagram.puml"), DIAGRAM);
    const text = lines(
      "  <!-- plantuml-source: diagram.puml -->",
      "  ![diagram](diagram.svg)"
    );

    const result = integrateReferences(text, dir);

    expect(result.text).toBe(
      lines(
        "  <!-- plantuml-source: diagram.puml -->",
        "  ```plantuml",
        "  @startuml",
        "  A -> B",
        "  @enduml",
        "  ```"
      )
    );
  });

  it("uses a longer fence when the source contains a fence line", () => {
    writeFileSync(join(dir, "diagram.puml"), "@startuml\n```\n@enduml");

    const result = integrateReferences("![diagram](diagram.svg)", dir);

    expect(result.text).toBe(
      lines(
        "<!-- plantuml-source: diagram.puml -->",
        "````plantuml",
        "@startuml",
        "```",
        "@enduml",
        "````"
      )
    );
  });

  it("wraps an empty source without a body line", () => {
    writeFileSync(join(dir, "diagram.puml"), "");

    const result = integrateReferences("![diagram](diagram.svg)", dir);

    expect(result.text).toBe(
      lines("<!-- plantuml-source: diagram.puml -->", "```plantuml", "```")
    );
  });

  it("uses CRLF for the inserted block in a CRLF document", () => {
    writeFileSync(join(dir, "diagram.puml"), DIAGRAM);

    const result = integrateReferences("![diagram](diagram.svg)\r\n", dir);

    expect(result.text).toBe(`${integrated().replace(/\n/g, "\r\n")}\r\n`);
  });

  it("finds a CRLF image after a fenced block with a stray backtick", () => {
    writeFileSync(join(dir, "diagram.puml"), DIAGRAM);
    const text = [
      "~~~text",
      "run `this command",
      "~~~",
      "",
      "![d](diagram.svg)",
    ].join("\r\n");

    const result = integrateReferences(text, dir);

    expect(result.found).toBe(1);
    expect(result.changed).toBe(1);
    expect(result.warnings).toEqual([]);
  });
});

describe("extractReferences", () => {
  it("writes the block to plantuml/, renders it and links the image", async () => {
    const renderSvg = vi.fn().mockResolvedValue("<svg/>");
    const text = lines(
      "```plantuml",
      "@startuml overview",
      "A -> B",
      "@enduml",
      "```"
    );

    const result = await extractReferences(text, dir, renderSvg, {
      documentName: "doc",
    });

    const source = join(dir, "plantuml", "doc_01_overview.puml");
    const svg = join(dir, "plantuml", "doc_01_overview.svg");
    expect(result.text).toBe(
      lines("![overview](plantuml/doc_01_overview.svg)")
    );
    expect(result.found).toBe(1);
    expect(result.changed).toBe(1);
    expect(result.written).toEqual([svg]);
    expect(renderSvg).toHaveBeenCalledWith(
      "@startuml overview\nA -> B\n@enduml\n"
    );
    expect(readFileSync(source, "utf8")).toBe(
      "@startuml overview\nA -> B\n@enduml\n"
    );
    expect(readFileSync(svg, "utf8")).toBe("<svg/>");
  });

  it("uses a default document name and writes an empty block", async () => {
    const renderSvg = vi.fn().mockResolvedValue("<svg/>");

    const result = await extractReferences(
      lines("```plantuml", "```"),
      dir,
      renderSvg
    );

    expect(result.text).toBe(lines("![document_01](plantuml/document_01.svg)"));
    expect(
      readFileSync(join(dir, "plantuml", "document_01.puml"), "utf8")
    ).toBe("");
    expect(renderSvg).toHaveBeenCalledWith("");
  });

  it("lists a render once when two blocks share a source", async () => {
    const renderSvg = vi.fn().mockResolvedValue("<svg/>");
    const text = lines(
      "<!-- plantuml-source: diagram.puml -->",
      "```plantuml",
      "@startuml",
      "A -> B",
      "@enduml",
      "```",
      "",
      "<!-- plantuml-source: diagram.puml -->",
      "```plantuml",
      "@startuml",
      "C -> D",
      "@enduml",
      "```"
    );

    const result = await extractReferences(text, dir, renderSvg, {
      documentName: "doc",
    });

    expect(result.written).toEqual([join(dir, "diagram.svg")]);
    expect(renderSvg).toHaveBeenCalledTimes(2);
  });

  it("numbers unnamed diagrams starting at 01", async () => {
    const renderSvg = vi.fn().mockResolvedValue("<svg/>");
    const text = lines(
      "```plantuml",
      "@startuml",
      "A -> B",
      "@enduml",
      "```",
      "",
      "```puml",
      "@startuml second",
      "C -> D",
      "@enduml",
      "```"
    );

    const result = await extractReferences(text, dir, renderSvg, {
      documentName: "README",
    });

    expect(result.text).toBe(
      lines(
        "![readme_01](plantuml/readme_01.svg)",
        "",
        "![second](plantuml/readme_02_second.svg)"
      )
    );
    expect(result.written).toEqual([
      join(dir, "plantuml", "readme_01.svg"),
      join(dir, "plantuml", "readme_02_second.svg"),
    ]);
  });

  it("writes back to the source recorded in a marker and drops it", async () => {
    const renderSvg = vi.fn().mockResolvedValue("<svg/>");
    const text = lines(
      "<!-- plantuml-source: diagrams/custom.puml -->",
      "```plantuml",
      "@startuml",
      "A -> B",
      "@enduml",
      "```"
    );

    const result = await extractReferences(text, dir, renderSvg, {
      documentName: "doc",
    });

    expect(result.text).toBe(lines("![custom](diagrams/custom.svg)"));
    expect(readFileSync(join(dir, "diagrams", "custom.puml"), "utf8")).toBe(
      DIAGRAM + "\n"
    );
    expect(readFileSync(join(dir, "diagrams", "custom.svg"), "utf8")).toBe(
      "<svg/>"
    );
  });

  it("restores the label recorded in a marker", async () => {
    const renderSvg = vi.fn().mockResolvedValue("<svg/>");
    const text = lines(
      '<!-- plantuml-source: example.puml label="My First Example - with some text" -->',
      "```plantuml",
      "@startuml overview",
      "A -> B",
      "@enduml",
      "```"
    );

    const result = await extractReferences(text, dir, renderSvg, {
      documentName: "doc",
    });

    expect(result.text).toBe(
      lines("![My First Example - with some text](example.svg)")
    );
    expect(renderSvg).toHaveBeenCalledWith(
      "@startuml overview\nA -> B\n@enduml\n"
    );
  });

  it("keeps the original image label through a full round-trip", async () => {
    writeFileSync(join(dir, "example.puml"), DIAGRAM);
    const original = "![My First Example - with some text](example.svg)";

    const integrated = integrateReferences(original, dir);
    const extracted = await extractReferences(
      integrated.text,
      dir,
      async () => "<svg/>",
      { documentName: "doc" }
    );

    expect(integrated.changed).toBe(1);
    expect(extracted.text).toBe(original);
  });

  it("keeps the indentation of an indented fence", async () => {
    const renderSvg = vi.fn().mockResolvedValue("<svg/>");
    const text = lines(
      "  ```plantuml",
      "  @startuml",
      "  A -> B",
      "  @enduml",
      "  ```"
    );

    const result = await extractReferences(text, dir, renderSvg, {
      documentName: "doc",
    });

    expect(result.text).toBe(lines("  ![doc_01](plantuml/doc_01.svg)"));
  });

  it("honours a custom diagrams folder", async () => {
    const renderSvg = vi.fn().mockResolvedValue("<svg/>");
    const text = lines("```plantuml", "@startuml", "@enduml", "```");

    const result = await extractReferences(text, dir, renderSvg, {
      documentName: "doc",
      folder: "assets/diagrams",
    });

    expect(result.text).toBe(lines("![doc_01](assets/diagrams/doc_01.svg)"));
    expect(existsSync(join(dir, "assets", "diagrams", "doc_01.svg"))).toBe(
      true
    );
  });

  it("accepts an absolute diagrams folder", async () => {
    const renderSvg = vi.fn().mockResolvedValue("<svg/>");
    const folder = join(dir, "absolute");

    const result = await extractReferences(
      lines("```plantuml", "@startuml", "@enduml", "```"),
      dir,
      renderSvg,
      { documentName: "doc", folder }
    );

    expect(result.text).toBe(lines("![doc_01](absolute/doc_01.svg)"));
    expect(existsSync(join(folder, "doc_01.svg"))).toBe(true);
  });

  it("encodes spaces in the generated image path", async () => {
    const renderSvg = vi.fn().mockResolvedValue("<svg/>");
    const text = lines("```plantuml", "@startuml", "@enduml", "```");

    const result = await extractReferences(text, dir, renderSvg, {
      documentName: "doc",
      folder: "my diagrams",
    });

    expect(result.text).toBe(lines("![doc_01](my%20diagrams/doc_01.svg)"));
    expect(existsSync(join(dir, "my diagrams", "doc_01.svg"))).toBe(true);
  });

  it("does not write anything in dry-run mode", async () => {
    const renderSvg = vi.fn().mockResolvedValue("<svg/>");
    const text = lines("```plantuml", "@startuml", "@enduml", "```");

    const result = await extractReferences(text, dir, renderSvg, {
      documentName: "doc",
      dryRun: true,
    });

    expect(result.text).toBe(lines("![doc_01](plantuml/doc_01.svg)"));
    expect(result.changed).toBe(1);
    expect(result.written).toEqual([]);
    expect(renderSvg).not.toHaveBeenCalled();
    expect(existsSync(join(dir, "plantuml"))).toBe(false);
  });

  it("refuses a marker source outside the markdown folder", async () => {
    const renderSvg = vi.fn().mockResolvedValue("<svg/>");
    mkdirSync(join(dir, "docs", "inner"), { recursive: true });
    const markdownDir = join(dir, "docs", "inner");
    const text = lines(
      "<!-- plantuml-source: ../../escaped.puml -->",
      "```plantuml",
      "@startuml",
      "@enduml",
      "```"
    );

    const result = await extractReferences(text, markdownDir, renderSvg, {
      documentName: "doc",
    });

    expect(result.text).toBe(text);
    expect(result.changed).toBe(0);
    expect(result.warnings).toEqual([
      'marker source "../../escaped.puml" is outside the markdown folder',
    ]);
    expect(existsSync(join(dir, "escaped.puml"))).toBe(false);
    expect(existsSync(join(dir, "escaped.svg"))).toBe(false);
    expect(renderSvg).not.toHaveBeenCalled();
  });

  it("refuses a marker source that is not a .puml file", async () => {
    const renderSvg = vi.fn().mockResolvedValue("<svg/>");
    const text = lines(
      "<!-- plantuml-source: secret.txt -->",
      "```plantuml",
      "@startuml",
      "@enduml",
      "```"
    );

    const result = await extractReferences(text, dir, renderSvg, {
      documentName: "doc",
    });

    expect(result.text).toBe(text);
    expect(result.warnings).toEqual([
      'marker source "secret.txt" is not a .puml file',
    ]);
    expect(renderSvg).not.toHaveBeenCalled();
  });

  it.skipIf(process.platform === "win32")(
    "refuses a marker source that links outside the markdown folder",
    async () => {
      const renderSvg = vi.fn().mockResolvedValue("<svg/>");
      const outside = join(dir, "outside.puml");
      writeFileSync(outside, "original");
      const markdownDir = join(dir, "docs");
      mkdirSync(markdownDir);
      symlinkSync(outside, join(markdownDir, "link.puml"));
      const text = lines(
        "<!-- plantuml-source: link.puml -->",
        "```plantuml",
        "@startuml",
        "@enduml",
        "```"
      );

      const result = await extractReferences(text, markdownDir, renderSvg, {
        documentName: "doc",
      });

      expect(result.text).toBe(text);
      expect(result.warnings).toEqual([
        'marker source "link.puml" is outside the markdown folder',
      ]);
      expect(readFileSync(outside, "utf8")).toBe("original");
      expect(renderSvg).not.toHaveBeenCalled();
    }
  );

  it("keeps the block when rendering fails", async () => {
    const renderSvg = vi.fn().mockRejectedValue(new Error("server down"));
    const text = lines("```plantuml", "@startuml", "@enduml", "```");

    const result = await extractReferences(text, dir, renderSvg, {
      documentName: "doc",
    });

    expect(result.text).toBe(text);
    expect(result.changed).toBe(0);
    expect(result.warnings).toEqual([
      '"plantuml/doc_01.puml": could not render (server down)',
    ]);
    expect(existsSync(join(dir, "plantuml", "doc_01.svg"))).toBe(false);
    expect(existsSync(join(dir, "plantuml", "doc_01.puml"))).toBe(false);
  });

  it("reports a non-Error render failure", async () => {
    const renderSvg = vi.fn().mockRejectedValue("server down");
    const text = lines("```plantuml", "@startuml", "@enduml", "```");

    const result = await extractReferences(text, dir, renderSvg, {
      documentName: "doc",
    });

    expect(result.warnings).toEqual([
      '"plantuml/doc_01.puml": could not render (server down)',
    ]);
  });

  it("keeps the block when the svg file cannot be written", async () => {
    const renderSvg = vi.fn().mockResolvedValue("<svg/>");
    mkdirSync(join(dir, "plantuml", "doc_01.svg"), { recursive: true });
    const text = lines("```plantuml", "@startuml", "@enduml", "```");

    const result = await extractReferences(text, dir, renderSvg, {
      documentName: "doc",
    });

    expect(result.text).toBe(text);
    expect(result.changed).toBe(0);
    expect(result.warnings[0]).toContain("could not write");
    expect(result.written).toEqual([]);
  });

  it("keeps the block when the puml file cannot be written", async () => {
    const renderSvg = vi.fn().mockResolvedValue("<svg/>");
    writeFileSync(join(dir, "plantuml"), "not a folder");
    const text = lines("```plantuml", "@startuml", "@enduml", "```");

    const result = await extractReferences(text, dir, renderSvg, {
      documentName: "doc",
    });

    expect(result.text).toBe(text);
    expect(result.warnings[0]).toContain("could not write");
  });

  it("ignores non-PlantUML fences and images", async () => {
    const renderSvg = vi.fn().mockResolvedValue("<svg/>");
    const text = lines("```js", "const x = 1;", "```", "", "![d](diagram.svg)");

    const result = await extractReferences(text, dir, renderSvg, {
      documentName: "doc",
    });

    expect(result.text).toBe(text);
    expect(result.found).toBe(0);
    expect(renderSvg).not.toHaveBeenCalled();
  });

  it("round-trips through integrate and extract", async () => {
    const renderSvg = vi.fn().mockResolvedValue("<svg/>");
    const extracted = await extractReferences(
      lines("```plantuml", "@startuml", "A -> B", "@enduml", "```"),
      dir,
      renderSvg,
      { documentName: "doc" }
    );

    const integrated = integrateReferences(extracted.text, dir);
    const again = await extractReferences(integrated.text, dir, renderSvg, {
      documentName: "doc",
    });

    expect(again.text).toBe(extracted.text);
    expect(again.written).toEqual(extracted.written);
  });
});

describe("integrateFile", () => {
  it("writes the rewritten markdown file", () => {
    writeFileSync(join(dir, "diagram.puml"), DIAGRAM);
    const markdown = join(dir, "doc.md");
    writeFileSync(markdown, "![diagram](diagram.svg)");

    const result = integrateFile(markdown);

    expect(result.changed).toBe(1);
    expect(readFileSync(markdown, "utf8")).toBe(integrated());
  });

  it("does not write anything in dry-run mode", () => {
    writeFileSync(join(dir, "diagram.puml"), DIAGRAM);
    const markdown = join(dir, "doc.md");
    writeFileSync(markdown, "![diagram](diagram.svg)");

    const result = integrateFile(markdown, true);

    expect(result.changed).toBe(1);
    expect(readFileSync(markdown, "utf8")).toBe("![diagram](diagram.svg)");
  });
});

describe("extractFile", () => {
  it("writes the puml and svg files and the rewritten markdown file", async () => {
    const markdown = join(dir, "doc.md");
    writeFileSync(markdown, lines("```plantuml", DIAGRAM, "```"));

    const result = await extractFile(markdown, async () => "<svg/>");

    expect(result.changed).toBe(1);
    expect(readFileSync(markdown, "utf8")).toBe(
      lines("![doc_01](plantuml/doc_01.svg)")
    );
    expect(readFileSync(join(dir, "plantuml", "doc_01.puml"), "utf8")).toBe(
      `${DIAGRAM}\n`
    );
    expect(readFileSync(join(dir, "plantuml", "doc_01.svg"), "utf8")).toBe(
      "<svg/>"
    );
  });

  it("does not write the markdown file in dry-run mode", async () => {
    const markdown = join(dir, "doc.md");
    const text = lines("```plantuml", DIAGRAM, "```");
    writeFileSync(markdown, text);

    const result = await extractFile(markdown, async () => "<svg/>", {
      dryRun: true,
    });

    expect(result.changed).toBe(1);
    expect(readFileSync(markdown, "utf8")).toBe(text);
    expect(existsSync(join(dir, "plantuml"))).toBe(false);
  });

  it("uses the folder given in the options", async () => {
    const markdown = join(dir, "doc.md");
    writeFileSync(markdown, lines("```plantuml", DIAGRAM, "```"));

    await extractFile(markdown, async () => "<svg/>", { folder: "assets" });

    expect(existsSync(join(dir, "assets", "doc_01.svg"))).toBe(true);
  });
});
