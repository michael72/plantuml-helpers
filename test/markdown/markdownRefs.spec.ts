import { describe, it, expect } from "vitest";
import {
  decodeTargetPath,
  findMarkdownReferences,
  isRelativeFileTarget,
  replaceExtension,
  splitTarget,
  targetExtension,
} from "../../src/markdown/markdownRefs";

describe("findMarkdownReferences", () => {
  it("finds images, inline links and definitions", () => {
    const text = [
      "![overview](diagrams/overview.svg)",
      '[the source](diagrams/overview.puml "the title")',
      "",
      "[ref]: diagrams/ref.puml",
    ].join("\n");

    const references = findMarkdownReferences(text);

    expect(references.map((ref) => [ref.kind, ref.target, ref.label])).toEqual([
      ["image", "diagrams/overview.svg", "overview"],
      ["link", "diagrams/overview.puml", "the source"],
      ["definition", "diagrams/ref.puml", "ref"],
    ]);
  });

  it("reports the destination offsets, not the whole reference", () => {
    const text = "before ![alt](a.svg) after";
    const [reference] = findMarkdownReferences(text);

    expect(text.slice(reference?.start, reference?.end)).toBe("a.svg");
  });

  it("reports the span of the whole image reference", () => {
    const text = 'before ![alt](a.svg "title") after';
    const [reference] = findMarkdownReferences(text);

    expect(text.slice(reference?.spanStart, reference?.spanEnd)).toBe(
      '![alt](a.svg "title")'
    );
  });

  it("reports the span of a definition", () => {
    const text = "intro\n[ref]: diagrams/ref.puml\n";
    const [reference] = findMarkdownReferences(text);

    expect(text.slice(reference?.spanStart, reference?.spanEnd)).toBe(
      "[ref]: diagrams/ref.puml"
    );
  });

  it("finds the image inside a link label as well as the link", () => {
    const references = findMarkdownReferences("[![diagram](a.svg)](b.puml)");

    expect(references.map((ref) => [ref.kind, ref.target])).toEqual([
      ["image", "a.svg"],
      ["link", "b.puml"],
    ]);
  });

  it("supports <...> destinations with spaces", () => {
    const [reference] = findMarkdownReferences("![d](<my diagram.svg>)");

    expect(reference?.target).toBe("my diagram.svg");
  });

  it("ignores references in fenced code, inline code and comments", () => {
    const text = [
      "```markdown",
      "![in fence](a.svg)",
      "```",
      "",
      "`![inline](b.svg)`",
      "",
      "<!-- ![commented out](c.svg) -->",
      "",
      "![real](d.svg)",
    ].join("\n");

    const references = findMarkdownReferences(text);

    expect(references.map((ref) => ref.target)).toEqual(["d.svg"]);
  });

  it("skips backtick runs of a different length inside inline code", () => {
    const references = findMarkdownReferences("`a `` b` ![real](d.svg)");

    expect(references.map((ref) => ref.target)).toEqual(["d.svg"]);
  });

  it("treats a CRLF blank line as a paragraph break for inline code", () => {
    const text = [
      "A stray ` tick.",
      "",
      "![real](d.svg)",
      "",
      "Another ` stray tick.",
    ].join("\r\n");

    const references = findMarkdownReferences(text);

    expect(references.map((ref) => ref.target)).toEqual(["d.svg"]);
  });

  it("ignores a stray backtick inside a CRLF fenced block", () => {
    const text = [
      "~~~text",
      "run `this command",
      "~~~",
      "",
      "![real](d.svg)",
    ].join("\r\n");

    const references = findMarkdownReferences(text);

    expect(references.map((ref) => ref.target)).toEqual(["d.svg"]);
  });

  it("still finds references after an unterminated fence", () => {
    const references = findMarkdownReferences("```\n![inside](a.svg)\n");

    expect(references).toEqual([]);
  });

  it("finds definitions with <...> destinations", () => {
    const [reference] = findMarkdownReferences("[d]: <a b.puml>");

    expect(reference?.target).toBe("a b.puml");
    expect(reference?.kind).toBe("definition");
  });

  it("keeps one reference when a nested label matches twice", () => {
    const references = findMarkdownReferences("![[a]](b.svg)");

    expect(references.map((ref) => [ref.kind, ref.target])).toEqual([
      ["image", "b.svg"],
    ]);
  });

  it("ignores definitions in comments and code", () => {
    const text = [
      "<!--",
      "[commented]: a.puml",
      "-->",
      "",
      "```markdown",
      "[fenced]: b.puml",
      "```",
      "",
      "`[inline]: c.puml`",
      "",
      "[real]: d.puml",
    ].join("\n");

    const references = findMarkdownReferences(text);

    expect(references.map((ref) => ref.target)).toEqual(["d.puml"]);
  });
});

describe("isRelativeFileTarget", () => {
  it("accepts relative file paths", () => {
    expect(isRelativeFileTarget("diagrams/a.svg")).toBe(true);
    expect(isRelativeFileTarget("./a.svg")).toBe(true);
    expect(isRelativeFileTarget("a.svg#top")).toBe(true);
  });

  it("rejects remote, absolute and anchor targets", () => {
    expect(isRelativeFileTarget("https://example.com/a.svg")).toBe(false);
    expect(isRelativeFileTarget("data:image/png;base64,AAAA")).toBe(false);
    expect(isRelativeFileTarget("mailto:someone@example.com")).toBe(false);
    expect(isRelativeFileTarget("/images/a.svg")).toBe(false);
    expect(isRelativeFileTarget("#anchor")).toBe(false);
    expect(isRelativeFileTarget("")).toBe(false);
    expect(isRelativeFileTarget("C:\\images\\a.svg")).toBe(false);
  });
});

describe("splitTarget", () => {
  it("separates a fragment", () => {
    expect(splitTarget("a.svg#top")).toEqual({ path: "a.svg", suffix: "#top" });
  });

  it("separates a query", () => {
    expect(splitTarget("a.svg?raw=1")).toEqual({
      path: "a.svg",
      suffix: "?raw=1",
    });
  });

  it("returns an empty suffix without query or fragment", () => {
    expect(splitTarget("a.svg")).toEqual({ path: "a.svg", suffix: "" });
  });
});

describe("targetExtension", () => {
  it("returns the lower-cased extension", () => {
    expect(targetExtension("a.SVG")).toBe(".svg");
    expect(targetExtension("dir.x/a.puml")).toBe(".puml");
  });

  it("returns an empty string without extension", () => {
    expect(targetExtension("a")).toBe("");
    expect(targetExtension("dir/file")).toBe("");
    expect(targetExtension("dir/.hidden")).toBe("");
  });
});

describe("replaceExtension", () => {
  it("replaces only the extension of the file name", () => {
    expect(replaceExtension("dir.x/a.svg", ".puml")).toBe("dir.x/a.puml");
    expect(replaceExtension("a.svg", ".puml")).toBe("a.puml");
  });

  it("leaves paths without extension unchanged", () => {
    expect(replaceExtension("dir/a", ".puml")).toBe("dir/a");
    expect(replaceExtension("dir/.hidden", ".puml")).toBe("dir/.hidden");
  });
});

describe("decodeTargetPath", () => {
  it("decodes percent-encoding", () => {
    expect(decodeTargetPath("my%20diagram.puml")).toBe("my diagram.puml");
  });

  it("removes backslash escapes", () => {
    expect(decodeTargetPath("a\\(b\\).puml")).toBe("a(b).puml");
  });

  it("keeps a backslash that does not escape punctuation", () => {
    expect(decodeTargetPath("dir\\file.puml")).toBe("dir\\file.puml");
  });

  it("keeps malformed percent sequences", () => {
    expect(decodeTargetPath("100%.puml")).toBe("100%.puml");
  });
});
