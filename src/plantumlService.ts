import { sanitizeSvg } from "./svgSanitizer.js";
import {
  getServerUrl,
  getServerType,
  getRenderMethod,
} from "./serverConfig.js";
import { ensurePumlsrvRunning } from "./pumlsrvService.js";
import { renderSvgFromServer } from "./serverRender.js";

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

  const localPumlsrv = getServerType() === "Local pumlsrv";
  if (localPumlsrv) {
    await ensurePumlsrvRunning();
  }
  const svg = await renderSvgFromServer(diagramText, {
    serverUrl: getServerUrl(),
    method: localPumlsrv || getRenderMethod() === "post" ? "post" : "get",
    compress: localPumlsrv,
  });
  // The server (and thus its response) is user/workspace-configurable,
  // so the SVG is untrusted input for the preview webviews.
  const sanitized = sanitizeSvg(svg);
  writeCache(key, sanitized);
  return sanitized;
}
