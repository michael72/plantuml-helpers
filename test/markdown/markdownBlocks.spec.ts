import { describe, it, expect } from "vitest";
import {
  fencedCodeRanges,
  findFences,
  findMarkerAbove,
  indentationAt,
  isPlantumlFence,
  lineIndent,
  lineStartAt,
  markerLine,
  plantumlFences,
} from "../../src/markdown/markdownBlocks";

describe("findFences", () => {
  it("reports the fence, its info string, body and position", () => {
    const text =
      "before\n\n```plantuml\n@startuml\nA -> B\n@enduml\n```\nafter";
    const [fence] = findFences(text);

    expect(fence?.info).toBe("plantuml");
    expect(fence?.body).toBe("@startuml\nA -> B\n@enduml");
    expect(fence?.closed).toBe(true);
    expect(text.slice(fence?.start, fence?.end)).toBe(
      "```plantuml\n@startuml\nA -> B\n@enduml\n```"
    );
  });

  it("supports tildes and longer fences", () => {
    const text = "~~~~puml\ncode\n~~~~~";

    const [fence] = findFences(text);

    expect(fence?.info).toBe("puml");
    expect(fence?.closed).toBe(true);
  });

  it("handles CRLF line endings", () => {
    const text =
      "before\r\n\r\n```plantuml\r\n@startuml\r\nA -> B\r\n@enduml\r\n```\r\nafter";

    const [fence] = findFences(text);

    expect(fence?.info).toBe("plantuml");
    expect(fence?.body).toBe("@startuml\r\nA -> B\r\n@enduml");
    expect(fence?.closed).toBe(true);
  });

  it("does not close a fence with another character or a shorter one", () => {
    const text = "````\ncode\n~~~\n```\nstill code\n````";

    const [fence] = findFences(text);

    expect(fence?.body).toBe("code\n~~~\n```\nstill code");
  });

  it("reports an unterminated fence up to the end of the document", () => {
    const text = "intro\n```\nunclosed";

    const [fence] = findFences(text);

    expect(fence?.closed).toBe(false);
    expect(fence?.end).toBe(text.length);
    expect(fence?.body).toBe("unclosed");
  });

  it("ignores fences indented by more than three spaces", () => {
    expect(findFences("    ```\ncode\n    ```")).toEqual([]);
  });

  it("reports the indentation of an indented fence", () => {
    const [fence] = findFences("  ```plantuml\n  A -> B\n  ```");

    expect(fence?.indent).toBe("  ");
    expect(fence?.body).toBe("  A -> B");
  });
});

describe("isPlantumlFence / plantumlFences", () => {
  it("accepts plantuml and puml info strings", () => {
    expect(isPlantumlFence(fenceWith("plantuml"))).toBe(true);
    expect(isPlantumlFence(fenceWith("PlantUML title"))).toBe(true);
    expect(isPlantumlFence(fenceWith("puml"))).toBe(true);
    expect(isPlantumlFence(fenceWith("js"))).toBe(false);
    expect(isPlantumlFence(fenceWith(""))).toBe(false);
  });

  it("returns only the PlantUML fences in document order", () => {
    const text = [
      "```js",
      "code",
      "```",
      "```puml",
      "one",
      "```",
      "```plantuml",
      "two",
      "```",
    ].join("\n");

    expect(plantumlFences(text).map((fence) => fence.body)).toEqual([
      "one",
      "two",
    ]);
  });
});

describe("markers", () => {
  it("finds a marker directly above a line", () => {
    const text = lines(
      "<!-- plantuml-source: plantuml/doc_01.puml -->",
      "![d](plantuml/doc_01.svg)"
    );
    const offset = text.indexOf("![d]");

    expect(findMarkerAbove(text, offset)).toEqual({
      start: 0,
      end: "<!-- plantuml-source: plantuml/doc_01.puml -->\n".length,
      target: "plantuml/doc_01.puml",
    });
  });

  it("finds a marker above an indented line", () => {
    const text = lines("<!-- plantuml-source: a.puml -->", "  ![d](a.svg)");

    expect(findMarkerAbove(text, text.indexOf("!["))?.target).toBe("a.puml");
  });

  it("requires the marker to be on the previous line", () => {
    const text = lines("<!-- plantuml-source: a.puml -->", "", "![d](a.svg)");

    expect(findMarkerAbove(text, text.indexOf("!["))).toBeUndefined();
  });

  it("returns nothing at the start of the document", () => {
    expect(findMarkerAbove("![d](a.svg)", 0)).toBeUndefined();
  });

  it("ignores empty and unrelated comments", () => {
    const empty = "<!-- plantuml-source:  -->\n![d](a.svg)";
    const note = "<!-- note -->\n![d](a.svg)";

    expect(findMarkerAbove(empty, empty.indexOf("!["))).toBeUndefined();
    expect(findMarkerAbove(note, note.indexOf("!["))).toBeUndefined();
  });

  it("handles CRLF line endings", () => {
    const text = "<!-- plantuml-source: a.puml -->\r\n![d](a.svg)";

    expect(findMarkerAbove(text, text.indexOf("!["))?.target).toBe("a.puml");
  });

  it("builds the marker line", () => {
    expect(markerLine("plantuml/a.puml")).toBe(
      "<!-- plantuml-source: plantuml/a.puml -->"
    );
  });

  it("builds and finds a marker with a label", () => {
    const line = markerLine("plantuml/a.puml", "My label");
    const text = lines(line, "![d](plantuml/a.svg)");

    expect(line).toBe(
      '<!-- plantuml-source: plantuml/a.puml label="My label" -->'
    );
    expect(findMarkerAbove(text, text.indexOf("!["))).toEqual({
      start: 0,
      end: `${line}\n`.length,
      target: "plantuml/a.puml",
      label: "My label",
    });
  });

  it("round-trips quotes, backslashes and comment ends in labels", () => {
    const label = 'say "hi" \\ --> done\rnext\nline';
    const text = lines(markerLine("a.puml", label), "![d](a.svg)");

    const marker = findMarkerAbove(text, text.indexOf("!["));

    expect(marker?.target).toBe("a.puml");
    expect(marker?.label).toBe(label);
  });

  it("keeps an empty label", () => {
    const text = lines(
      '<!-- plantuml-source: a.puml label="" -->',
      "![d](a.svg)"
    );

    expect(findMarkerAbove(text, text.indexOf("!["))?.label).toBe("");
  });
});

describe("line helpers", () => {
  it("finds the start of a line", () => {
    const text = "a\nbc\nd";

    expect(lineStartAt(text, 0)).toBe(0);
    expect(lineStartAt(text, 2)).toBe(2);
    expect(lineStartAt(text, 5)).toBe(5);
  });

  it("returns the leading whitespace before an offset", () => {
    const text = "a\n   bc";

    expect(lineIndent(text, 5)).toBe("   ");
    expect(lineIndent(text, 6)).toBe("");
  });

  it("returns the leading whitespace at the start of a line", () => {
    const text = "a\n   bc";

    expect(indentationAt(text, 2)).toBe("   ");
    expect(indentationAt(text, 5)).toBe("   ");
    expect(indentationAt(text, 0)).toBe("");
  });
});

describe("fencedCodeRanges", () => {
  it("returns the spans of all fenced blocks", () => {
    const text = "a\n```\nb\n```\nc";
    const ranges = fencedCodeRanges(text);

    expect(ranges).toEqual([{ start: 2, end: 11 }]);
    expect(text.slice(ranges[0]?.start, ranges[0]?.end)).toBe("```\nb\n```");
  });
});

function lines(...values: string[]): string {
  return values.join("\n");
}

function fenceWith(info: string): {
  start: number;
  end: number;
  indent: string;
  info: string;
  body: string;
  closed: boolean;
} {
  return { start: 0, end: 0, indent: "", info, body: "", closed: true };
}
