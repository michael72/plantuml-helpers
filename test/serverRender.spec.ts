import { describe, it, expect, vi, beforeEach } from "vitest";

const httpClientMocks = vi.hoisted(() => ({
  httpGet: vi.fn(),
  httpPost: vi.fn(),
}));

vi.mock("../src/httpClient.js", () => ({
  httpGet: httpClientMocks.httpGet,
  httpPost: httpClientMocks.httpPost,
}));

import { renderSvgFromServer } from "../src/serverRender";

const DIAGRAM = "@startuml\nA -> B\n@enduml";

describe("renderSvgFromServer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("defaults to POST without compression", async () => {
    httpClientMocks.httpPost.mockResolvedValue("<svg/>");

    const result = await renderSvgFromServer(DIAGRAM, {
      serverUrl: "http://localhost:8080/plantuml",
    });

    expect(result).toBe("<svg/>");
    const call = httpClientMocks.httpPost.mock.calls[0];
    expect(call?.[0]).toBe("http://localhost:8080/plantuml/svg/");
    expect(call?.[1]).toEqual(Buffer.from(DIAGRAM, "utf-8"));
    const options = call?.[2] as { headers: Record<string, unknown> };
    expect(options.headers["Content-Encoding"]).toBeUndefined();
  });

  it("uses GET with the encoded diagram when requested", async () => {
    httpClientMocks.httpGet.mockResolvedValue("<svg/>");

    await renderSvgFromServer(DIAGRAM, {
      serverUrl: "https://plantuml.test",
      method: "get",
    });

    expect(httpClientMocks.httpGet.mock.calls[0]?.[0]).toMatch(
      /^https:\/\/plantuml\.test\/svg\/[0-9A-Za-z\-_]+$/
    );
  });

  it("deflates the POST body when compression is requested", async () => {
    httpClientMocks.httpPost.mockResolvedValue("<svg/>");

    await renderSvgFromServer(DIAGRAM, {
      serverUrl: "http://localhost:8080",
      compress: true,
    });

    const call = httpClientMocks.httpPost.mock.calls[0];
    expect(call?.[1]).not.toEqual(Buffer.from(DIAGRAM, "utf-8"));
    const options = call?.[2] as { headers: Record<string, unknown> };
    expect(options.headers["Content-Encoding"]).toBe("deflate");
  });
});
