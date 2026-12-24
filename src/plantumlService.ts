import * as zlib from "zlib";
import { promisify } from "util";
import { encodePlantUml } from "./plantumlEncoder.js";
import { sanitizeSvg } from "./svgSanitizer.js";
import { getServerUrl, getServerType, getRenderMethod } from "./serverConfig.js";
import { ensurePumlsrvRunning } from "./pumlsrvService.js";
import { httpGet, httpPost } from "./httpClient.js";

/** Async deflate: compressing must not block the extension host. */
const deflate = promisify(zlib.deflate);

/**
 * Service for fetching PlantUML diagrams from a PlantUML server.
 */

/** Maximum number of rendered SVGs kept in memory. */
export const SVG_CACHE_LIMIT = 32;

/**
 * LRU cache: server identity + diagram text → sanitized SVG.
 *
 * The preview path re-renders on every (debounced) change and the markdown
 * plugin re-renders fences on every refresh, so without a cache a diagram
 * that was rendered before (undo/redo, scrolling back, re-running the
 * preview command) always costs another server round trip.
 */
const svgCache = new Map<string, string>();

/** Exposed for testing – clears the cache between test cases. */
export function _resetSvgCache(): void {
  svgCache.clear();
}

function cacheKey(diagramText: string): string {
  // The rendered output depends on the server (and its theme settings), so
  // switching servers must not serve stale diagrams. For the managed local
  // server the port changes between sessions, so use a stable identity
  // instead of the URL.
  const serverType = getServerType();
  const server =
    serverType === "Local pumlsrv" ? "managed-pumlsrv" : getServerUrl();
  return `${serverType}|${server}|${diagramText}`;
}

function readCache(key: string): string | undefined {
  const cached = svgCache.get(key);
  if (cached !== undefined) {
    // Refresh recency for the LRU eviction order.
    svgCache.delete(key);
    svgCache.set(key, cached);
  }
  return cached;
}

function writeCache(key: string, svg: string): void {
  svgCache.delete(key);
  svgCache.set(key, svg);
  if (svgCache.size > SVG_CACHE_LIMIT) {
    // Map iterates in insertion order: drop the least recently used entry.
    for (const oldest of svgCache.keys()) {
      svgCache.delete(oldest);
      break;
    }
  }
}

/**
 * Fetches an SVG diagram from the PlantUML server.
 * Uses the configured render method (GET or POST).
 * When 'Local pumlsrv' is selected, always uses POST with deflate compression
 * regardless of the renderMethod setting: POST avoids URL-length limits for
 * large diagrams and deflate keeps the request body small.
 *
 * Successfully rendered diagrams are cached (LRU, bounded) and returned
 * without a server round trip.
 *
 * @param diagramText The PlantUML diagram source text
 * @returns Promise resolving to the SVG content
 */
export async function fetchSvg(diagramText: string): Promise<string> {
  const key = cacheKey(diagramText);
  const cached = readCache(key);
  if (cached !== undefined) {
    return cached;
  }

  let svg: string;
  if (getServerType() === "Local pumlsrv") {
    await ensurePumlsrvRunning();
    svg = await fetchSvgViaPost(diagramText, true);
  } else if (getRenderMethod() === "post") {
    svg = await fetchSvgViaPost(diagramText, false);
  } else {
    svg = await fetchSvgViaGet(diagramText);
  }
  // The server (and thus its response) is user/workspace-configurable,
  // so the SVG is untrusted input for the preview webviews.
  const sanitized = sanitizeSvg(svg);
  writeCache(key, sanitized);
  return sanitized;
}

/**
 * Fetches SVG via GET request with the encoded diagram in the URL.
 * Delegates HTTP I/O to httpClient.
 */
async function fetchSvgViaGet(diagramText: string): Promise<string> {
  const encoded = encodePlantUml(diagramText);
  const serverUrl = getServerUrl();
  const url = `${serverUrl}/svg/${encoded}`;
  return httpGet(url);
}

/**
 * Fetches SVG via POST request with the diagram text in the request body.
 * The PlantUML server (Jetty-based) accepts POST requests where the body
 * contains the diagram source as plain text or deflate-compressed bytes.
 *
 * Delegates HTTP I/O to httpClient, keeping body preparation (compression)
 * in this module since that is domain-specific.
 *
 * @param diagramText The PlantUML diagram source text
 * @param compress Whether to deflate-compress the request body
 * @returns Promise resolving to the SVG content
 */
async function fetchSvgViaPost(
  diagramText: string,
  compress: boolean,
): Promise<string> {
  const serverUrl = getServerUrl();
  const postUrl = `${serverUrl}/svg/`;

  let body: Buffer;

  if (compress) {
    body = await deflate(Buffer.from(diagramText, "utf-8"), { level: 9 });
  } else {
    body = Buffer.from(diagramText, "utf-8");
  }

  const headers: Record<string, string | number> = {
    "Content-Type": "text/plain",
    "Content-Length": body.length,
  };
  if (compress) {
    headers["Content-Encoding"] = "deflate";
  }

  return httpPost(postUrl, body, { headers });
}
