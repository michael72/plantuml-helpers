/* v8 ignore start - this UI file is not tested */

import * as vscode from "vscode";
import * as crypto from "crypto";

/**
 * Message handler type for webview messages.
 */
export type MessageHandler = (command: string) => void;

/** State update pushed from the host to the preview webview. */
type HostMessage =
  | { type: "svg"; svg: string }
  | { type: "loading" }
  | { type: "error"; message: string };

/** Messages the preview webview sends to the host. */
type WebviewMessage = { command: string } | { type: "ready" };

function isReadyMessage(message: WebviewMessage): message is { type: "ready" } {
  return "type" in message;
}

/**
 * Manages the PlantUML preview webview panel.
 * This panel displays SVG content rendered from PlantUML diagrams.
 *
 * The webview document is created once. Renders are pushed as messages and
 * only the diagram element is updated in place, so updating the preview does
 * not reload the toolbar, the script, or reset the zoom level.
 */
export class PlantUmlPreviewPanel {
  public static currentPanel: PlantUmlPreviewPanel | undefined;
  public static readonly viewType = "plantumlPreview";

  private readonly _panel: vscode.WebviewPanel;
  private readonly _extensionUri: vscode.Uri;
  private _disposables: vscode.Disposable[] = [];
  private _messageHandler: MessageHandler | undefined;
  private _pendingUpdateTimer: ReturnType<typeof setTimeout> | undefined;
  private _webviewReady = false;
  private _lastMessage: HostMessage | undefined;

  private constructor(panel: vscode.WebviewPanel, extensionUri: vscode.Uri) {
    this._panel = panel;
    this._extensionUri = extensionUri;

    // Set initial content
    this._panel.webview.html = this._getWebviewContent();

    // Handle panel disposal
    this._panel.onDidDispose(
      () => {
        this.dispose();
      },
      null,
      this._disposables
    );

    // Handle messages from the webview
    this._panel.webview.onDidReceiveMessage(
      (message: WebviewMessage) => {
        if (isReadyMessage(message)) {
          // The webview script is listening; deliver the latest state. This
          // also re-delivers the last diagram if VS Code reloads the webview.
          this._webviewReady = true;
          if (this._lastMessage !== undefined) {
            void this._panel.webview.postMessage(this._lastMessage);
          }
          return;
        }
        if (this._messageHandler) {
          this._messageHandler(message.command);
        }
      },
      null,
      this._disposables
    );
  }

  /**
   * Sets the message handler for webview commands.
   */
  public setMessageHandler(handler: MessageHandler): void {
    this._messageHandler = handler;
  }

  /**
   * Creates or shows the preview panel.
   */
  public static createOrShow(extensionUri: vscode.Uri): PlantUmlPreviewPanel {
    const column = vscode.ViewColumn.Beside;

    // If panel already exists, show it without stealing focus
    if (PlantUmlPreviewPanel.currentPanel) {
      PlantUmlPreviewPanel.currentPanel._panel.reveal(column, true);
      return PlantUmlPreviewPanel.currentPanel;
    }

    // Otherwise, create a new panel (preserveFocus: true to keep editor focused)
    const panel = vscode.window.createWebviewPanel(
      PlantUmlPreviewPanel.viewType,
      "PlantUML Preview",
      { viewColumn: column, preserveFocus: true },
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [extensionUri],
      }
    );

    PlantUmlPreviewPanel.currentPanel = new PlantUmlPreviewPanel(
      panel,
      extensionUri
    );
    return PlantUmlPreviewPanel.currentPanel;
  }

  /**
   * Updates the webview content with the provided SVG.
   */
  public updateSvg(svgContent: string): void {
    this._cancelPendingTimer();
    this._post({ type: "svg", svg: svgContent });
  }

  /**
   * Shows an error message in the preview panel after a 500ms delay.
   * Cancels any pending update timer.
   */
  public showError(message: string): void {
    this._cancelPendingTimer();
    this._pendingUpdateTimer = setTimeout(() => {
      this._pendingUpdateTimer = undefined;
      this._post({ type: "error", message });
    }, 500);
  }

  /**
   * Shows a loading indicator in the preview panel after a 500ms delay.
   * Cancels any pending update timer.
   */
  public showLoading(): void {
    this._cancelPendingTimer();
    this._pendingUpdateTimer = setTimeout(() => {
      this._pendingUpdateTimer = undefined;
      this._post({ type: "loading" });
    }, 500);
  }

  private _cancelPendingTimer(): void {
    if (this._pendingUpdateTimer !== undefined) {
      clearTimeout(this._pendingUpdateTimer);
      this._pendingUpdateTimer = undefined;
    }
  }

  /**
   * Pushes a state update to the webview, remembering it so it can be
   * re-delivered once the webview script signals readiness (or after a
   * webview reload). Messages posted before the script listens would be lost.
   */
  private _post(message: HostMessage): void {
    this._lastMessage = message;
    if (this._webviewReady) {
      void this._panel.webview.postMessage(message);
    }
  }

  private _getScriptUri(): vscode.Uri {
    return this._panel.webview.asWebviewUri(
      vscode.Uri.joinPath(
        this._extensionUri,
        "out",
        "src",
        "webview",
        "previewScript.js"
      )
    );
  }

  private _getWebviewContent(): string {
    const nonce = getNonce();
    const scriptUri = this._getScriptUri();

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: https:; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
  <title>PlantUML Preview</title>
  <style>
    html, body {
      margin: 0;
      padding: 0;
      height: 100%;
      width: 100%;
      overflow: hidden;
      background-color: var(--vscode-editor-background);
      color: var(--vscode-editor-foreground);
    }

    body {
      display: flex;
      flex-direction: column;
      box-sizing: border-box;
    }

    .toolbar-wrapper {
      flex-shrink: 0;
      display: flex;
      justify-content: center;
      padding: 16px 16px 0 16px;
    }

    .container {
      flex: 1;
      overflow: auto;
      padding: 16px;
      box-sizing: border-box;
    }

    .zoom-wrapper {
      display: block;
      transform-origin: top left;
      width: fit-content;
      margin: 0 auto;
    }

    .svg-container {
      background-color: transparent;
      padding: 16px;
      border-radius: 4px;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15);
    }

    .svg-container svg {
      display: block;
    }

    [hidden] {
      display: none !important;
    }

    .placeholder {
      color: var(--vscode-descriptionForeground);
      font-family: var(--vscode-font-family);
      font-size: 14px;
      text-align: center;
      padding: 40px;
    }

    .loading {
      text-align: center;
    }

    .spinner {
      width: 40px;
      height: 40px;
      border: 3px solid var(--vscode-editor-foreground);
      border-top-color: transparent;
      border-radius: 50%;
      animation: spin 1s linear infinite;
      margin: 0 auto 16px;
    }

    @keyframes spin {
      to { transform: rotate(360deg); }
    }

    .error-box {
      text-align: center;
      padding: 24px;
      background-color: var(--vscode-inputValidation-errorBackground);
      border: 1px solid var(--vscode-inputValidation-errorBorder);
      border-radius: 4px;
      max-width: 600px;
      margin: 40px auto;
    }

    .error-icon {
      font-size: 48px;
      margin-bottom: 16px;
    }

    .error-message {
      color: var(--vscode-errorForeground);
      font-family: var(--vscode-font-family);
      font-size: 14px;
    }

    .toolbar {
      display: flex;
      gap: 4px;
      background-color: var(--vscode-editor-background);
      padding: 4px;
      border-radius: 4px;
    }

    .toolbar-group {
      display: flex;
      gap: 2px;
    }

    .toolbar-separator {
      width: 1px;
      background-color: var(--vscode-widget-border, #444);
      margin: 0 8px;
    }

    .icon-button {
      background-color: transparent;
      color: var(--vscode-icon-foreground, var(--vscode-editor-foreground));
      border: none;
      padding: 6px 8px;
      border-radius: 4px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      min-width: 28px;
      height: 28px;
    }

    .icon-button:hover {
      background-color: var(--vscode-toolbar-hoverBackground, rgba(90, 93, 94, 0.31));
    }

    .icon-button:active {
      background-color: var(--vscode-toolbar-activeBackground, rgba(99, 102, 103, 0.31));
    }

    .icon-button svg {
      width: 16px;
      height: 16px;
      fill: currentColor;
    }

    .zoom-level {
      font-family: var(--vscode-font-family);
      font-size: 12px;
      color: var(--vscode-descriptionForeground);
      min-width: 40px;
      text-align: center;
      line-height: 28px;
    }
  </style>
</head>
<body>
  <div class="toolbar-wrapper">
    <div class="toolbar">
      <div class="toolbar-group">
        <button class="icon-button" id="btn-zoom-out" title="Zoom Out">
          <svg viewBox="0 0 16 16"><path d="M7.5 1a6.5 6.5 0 1 0 4.13 11.53l2.92 2.93a.75.75 0 0 0 1.06-1.06l-2.93-2.92A6.5 6.5 0 0 0 7.5 1zM2 7.5a5.5 5.5 0 1 1 11 0 5.5 5.5 0 0 1-11 0zm3.25 0a.75.75 0 0 1 .75-.75h5a.75.75 0 0 1 0 1.5H6a.75.75 0 0 1-.75-.75z"/></svg>
        </button>
        <span class="zoom-level" id="zoom-level">100%</span>
        <button class="icon-button" id="btn-zoom-in" title="Zoom In">
          <svg viewBox="0 0 16 16"><path d="M7.5 1a6.5 6.5 0 1 0 4.13 11.53l2.92 2.93a.75.75 0 0 0 1.06-1.06l-2.93-2.92A6.5 6.5 0 0 0 7.5 1zM2 7.5a5.5 5.5 0 1 1 11 0 5.5 5.5 0 0 1-11 0zm4.75-2a.75.75 0 0 1 .75.75V7h.75a.75.75 0 0 1 0 1.5H7.5v.75a.75.75 0 0 1-1.5 0V8.5h-.75a.75.75 0 0 1 0-1.5H6v-.75A.75.75 0 0 1 6.75 5.5z"/></svg>
        </button>
        <button class="icon-button" id="btn-reset-zoom" title="Reset Zoom to 100%">
          <svg viewBox="0 0 16 16"><path d="M4.5 2A2.5 2.5 0 0 0 2 4.5v7A2.5 2.5 0 0 0 4.5 14h7a2.5 2.5 0 0 0 2.5-2.5v-7A2.5 2.5 0 0 0 11.5 2h-7zM3.5 4.5a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7z"/></svg>
        </button>
      </div>
      <div class="toolbar-separator"></div>
      <div class="toolbar-group">
        <button class="icon-button" id="btn-auto-format" title="Auto Format - Optimize arrow layout">
          <svg viewBox="0 0 16 16"><path d="M2.5 4a.5.5 0 0 0 0 1h11a.5.5 0 0 0 0-1h-11zm0 4a.5.5 0 0 0 0 1h7a.5.5 0 0 0 0-1h-7zm0 4a.5.5 0 0 0 0 1h11a.5.5 0 0 0 0-1h-11z"/><path d="M12.354 7.146a.5.5 0 0 1 0 .708l-2 2a.5.5 0 0 1-.708-.708L11.293 7.5 9.646 5.854a.5.5 0 1 1 .708-.708l2 2z"/></svg>
        </button>
        <button class="icon-button" id="btn-reset-arrows" title="Reset Arrow Directions to Defaults">
          <svg viewBox="0 0 16 16"><path d="M8 3a5 5 0 1 0 4.546 2.914.5.5 0 1 1 .908-.418A6 6 0 1 1 8 2v1z"/><path d="M8 1.5V5l3-2.5L8 0v1.5z"/></svg>
        </button>
      </div>
    </div>
  </div>
  <div class="container" id="scroll-container">
    <div class="zoom-wrapper" id="zoom-wrapper" hidden><div class="svg-container" id="svg-container"></div></div>
    <div class="placeholder" id="status">No diagram to display.<br><br>Place your cursor in a PlantUML diagram and run the preview command.</div>
  </div>
  <script nonce="${nonce}" src="${scriptUri.toString()}"></script>
</body>
</html>`;
  }

  public dispose(): void {
    PlantUmlPreviewPanel.currentPanel = undefined;

    this._cancelPendingTimer();
    this._panel.dispose();

    while (this._disposables.length) {
      const disposable = this._disposables.pop();
      if (disposable) {
        disposable.dispose();
      }
    }
  }
}

function getNonce(): string {
  // Must be cryptographically random - the CSP nonce is the only thing
  // allowing the preview script to run while blocking injected scripts.
  return crypto.randomBytes(24).toString("base64url");
}

/* v8 ignore stop */
