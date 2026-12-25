import * as zlib from "zlib";
import { promisify } from "util";
import { encodePlantUml } from "./plantumlEncoder.js";
import { httpGet, httpPost } from "./httpClient.js";

/**
 * Renders diagram text on a PlantUML server. This module is free of VS Code
 * imports so that the `pumlfmt` CLI can use it too; the extension wraps it in
 * `plantumlService` which adds caching, the configured theme and sanitizing.
 */

/** Compressing must not block the caller. */
const deflate = promisify(zlib.deflate);

export type RenderMethod = "get" | "post";

export interface ServerRenderOptions {
  /** Base URL of the PlantUML server, e.g. `https://www.plantuml.com/plantuml`. */
  serverUrl: string;
  /** `get` puts the encoded diagram in the URL, `post` sends it as body. */
  method?: RenderMethod;
  /** Deflate-compress the POST body (required by the managed local pumlsrv). */
  compress?: boolean;
}

/**
 * Fetches the SVG rendering of `diagramText` from a PlantUML server.
 *
 * @returns The raw SVG response body.
 */
export async function renderSvgFromServer(
  diagramText: string,
  options: ServerRenderOptions
): Promise<string> {
  const method = options.method ?? "post";
  if (method === "get") {
    const encoded = encodePlantUml(diagramText);
    return httpGet(`${options.serverUrl}/svg/${encoded}`);
  }

  const compress = options.compress ?? false;
  const body = compress
    ? await deflate(Buffer.from(diagramText, "utf-8"), { level: 9 })
    : Buffer.from(diagramText, "utf-8");

  const headers: Record<string, string | number> = {
    "Content-Type": "text/plain",
    "Content-Length": body.length,
  };
  if (compress) {
    headers["Content-Encoding"] = "deflate";
  }

  return httpPost(`${options.serverUrl}/svg/`, body, { headers });
}
