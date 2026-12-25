import { describe, it, expect } from "vitest";
import {
  buildDiagramStem,
  diagramNameFromSource,
  documentStem,
  toSnakeCase,
} from "../../src/markdown/diagramNaming";

describe("toSnakeCase", () => {
  it("normalizes separators and case", () => {
    expect(toSnakeCase("My Diagram.v2")).toBe("my_diagram_v2");
    expect(toSnakeCase("README")).toBe("readme");
    expect(toSnakeCase("camelCaseName")).toBe("camel_case_name");
    expect(toSnakeCase("HTTPServer")).toBe("http_server");
  });

  it("strips quotes and surrounding separators", () => {
    expect(toSnakeCase('"Quoted Name"')).toBe("quoted_name");
    expect(toSnakeCase("--a--b--")).toBe("a_b");
  });

  it("removes characters that are not allowed in a file name", () => {
    expect(toSnakeCase("a/b:c*d?")).toBe("abcd");
  });

  it("returns an empty string for an empty label", () => {
    expect(toSnakeCase("  ")).toBe("");
  });
});

describe("diagramNameFromSource", () => {
  it("reads the name from the @start directive", () => {
    expect(diagramNameFromSource("@startuml Overview Diagram\nA -> B")).toBe(
      "overview_diagram"
    );
  });

  it("supports other diagram types and leading whitespace", () => {
    expect(diagramNameFromSource("  @startmindmap Mind Map")).toBe("mind_map");
  });

  it("returns undefined for unnamed diagrams", () => {
    expect(diagramNameFromSource("@startuml\nA -> B")).toBeUndefined();
  });

  it("returns undefined when there is no @start directive", () => {
    expect(diagramNameFromSource("A -> B")).toBeUndefined();
  });

  it("strips quotes around the name", () => {
    expect(diagramNameFromSource('@startuml "Quoted"')).toBe("quoted");
  });
});

describe("documentStem", () => {
  it("uses the snake-cased file name", () => {
    expect(documentStem("docs/My-Doc.md")).toBe("my_doc");
    expect(documentStem("README.markdown")).toBe("readme");
  });

  it("falls back to document for an empty name", () => {
    expect(documentStem(".md")).toBe("md");
    expect(documentStem("---.md")).toBe("document");
  });
});

describe("buildDiagramStem", () => {
  it("starts the index at 01 and pads it to two digits", () => {
    expect(buildDiagramStem("readme", 1, undefined)).toBe("readme_01");
    expect(buildDiagramStem("readme", 9, "overview")).toBe(
      "readme_09_overview"
    );
    expect(buildDiagramStem("readme", 123, undefined)).toBe("readme_123");
  });

  it("normalizes the document name and falls back to document", () => {
    expect(buildDiagramStem("My Doc", 1, undefined)).toBe("my_doc_01");
    expect(buildDiagramStem("", 1, undefined)).toBe("document_01");
  });
});
