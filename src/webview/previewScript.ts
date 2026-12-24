/* v8 ignore start - this webview script is not tested */
/* global document, window, acquireVsCodeApi */

/**
 * VS Code API interface for webview communication.
 */
interface VsCodeApi {
  postMessage(message: { command: string } | { type: "ready" }): void;
}

interface HostMessage {
  type?: string;
  svg?: string;
  message?: string;
}

declare function acquireVsCodeApi(): VsCodeApi;

/**
 * Zoom controller for the PlantUML preview.
 */
class ZoomController {
  private currentZoom = 1;
  private readonly zoomStep = 0.1;
  private readonly minZoom = 0.1;

  private readonly wrapper: HTMLElement | null;
  private readonly svgContainer: HTMLElement | null;
  private readonly zoomLevelDisplay: HTMLElement | null;

  constructor() {
    this.wrapper = document.getElementById("zoom-wrapper");
    this.svgContainer = document.getElementById("svg-container");
    this.zoomLevelDisplay = document.getElementById("zoom-level");
  }

  zoomIn(): void {
    this.currentZoom += this.zoomStep;
    this.applyZoom();
  }

  zoomOut(): void {
    this.currentZoom = Math.max(this.minZoom, this.currentZoom - this.zoomStep);
    this.applyZoom();
  }

  resetZoom(): void {
    this.currentZoom = 1;
    this.applyZoom();
  }

  /** Re-applies the current zoom, e.g. after the diagram was replaced. */
  refresh(): void {
    this.applyZoom();
  }

  private applyZoom(): void {
    if (this.wrapper && this.svgContainer) {
      // Apply the scale transform
      this.wrapper.style.transform = `scale(${this.currentZoom})`;
      this.wrapper.style.transformOrigin = "top left";

      // Use offsetWidth/offsetHeight which give layout dimensions (not affected by transform)
      // to correctly calculate the space needed for scrolling
      const baseWidth = this.svgContainer.offsetWidth;
      const baseHeight = this.svgContainer.offsetHeight;
      this.wrapper.style.minWidth = `${baseWidth * this.currentZoom}px`;
      this.wrapper.style.minHeight = `${baseHeight * this.currentZoom}px`;
    }
    this.updateZoomDisplay();
  }

  private updateZoomDisplay(): void {
    if (this.zoomLevelDisplay) {
      this.zoomLevelDisplay.textContent = `${Math.round(this.currentZoom * 100)}%`;
    }
  }
}

/**
 * Initialize the preview panel controls and the host message listener.
 */
function initPreviewControls(): void {
  const vscode = acquireVsCodeApi();
  const zoomController = new ZoomController();

  const wrapper = document.getElementById("zoom-wrapper");
  const svgContainer = document.getElementById("svg-container");
  const status = document.getElementById("status");

  const showStatus = (): void => {
    if (status) {
      status.hidden = false;
      status.replaceChildren();
    }
    if (wrapper) {
      wrapper.hidden = true;
    }
  };

  const renderSvg = (svg: string): void => {
    if (!svgContainer) {
      return;
    }
    // The host sanitizes the SVG before sending it; the CSP is the second
    // line of defense against injected scripts.
    svgContainer.innerHTML = svg;
    if (status) {
      status.hidden = true;
    }
    if (wrapper) {
      wrapper.hidden = false;
    }
    // Keep the current zoom level but recalculate the scroll area for the
    // new diagram size.
    zoomController.refresh();
  };

  const showLoading = (): void => {
    showStatus();
    if (!status) {
      return;
    }
    const box = document.createElement("div");
    box.className = "loading";
    const spinner = document.createElement("div");
    spinner.className = "spinner";
    const text = document.createElement("div");
    text.textContent = "Generating diagram...";
    box.append(spinner, text);
    status.append(box);
  };

  const showError = (message: string): void => {
    showStatus();
    if (!status) {
      return;
    }
    const box = document.createElement("div");
    box.className = "error-box";
    const icon = document.createElement("div");
    icon.className = "error-icon";
    icon.textContent = "⚠️";
    const text = document.createElement("div");
    text.className = "error-message";
    // textContent rather than innerHTML: the message is untrusted.
    text.textContent = message;
    box.append(icon, text);
    status.append(box);
  };

  window.addEventListener("message", (event: MessageEvent) => {
    const data = event.data as HostMessage;
    switch (data.type) {
      case "svg":
        renderSvg(data.svg ?? "");
        break;
      case "loading":
        showLoading();
        break;
      case "error":
        showError(data.message ?? "");
        break;
      default:
        break;
    }
  });

  // Zoom controls
  document.getElementById("btn-zoom-in")?.addEventListener("click", () => {
    zoomController.zoomIn();
  });

  document.getElementById("btn-zoom-out")?.addEventListener("click", () => {
    zoomController.zoomOut();
  });

  document.getElementById("btn-reset-zoom")?.addEventListener("click", () => {
    zoomController.resetZoom();
  });

  // Format controls
  document.getElementById("btn-auto-format")?.addEventListener("click", () => {
    vscode.postMessage({ command: "autoFormat" });
  });

  document.getElementById("btn-reset-arrows")?.addEventListener("click", () => {
    vscode.postMessage({ command: "resetArrows" });
  });

  // Tell the host we are ready to receive state updates.
  vscode.postMessage({ type: "ready" });
}

// Initialize when DOM is ready
initPreviewControls();

/* v8 ignore stop */
