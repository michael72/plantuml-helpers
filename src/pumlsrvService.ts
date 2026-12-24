import * as vscode from "vscode";
import * as net from "net";
import * as child_process from "child_process";
import * as path from "path";
import * as fs from "fs";
import { promisify } from "util";
import { encodePlantUml } from "./plantumlEncoder.js";
import { getPumlsrvBinDir, installPinnedPumlsrv } from "./pumlsrvInstaller.js";
import { httpGet } from "./httpClient.js";
import { setActivePumlsrvPort } from "./serverConfig.js";

const execFileAsync = promisify(child_process.execFile);

/* ------------------------------------------------------------------ */
/*  ProcessRunner adapter                                              */
/* ------------------------------------------------------------------ */

/**
 * Handle returned by {@link ProcessRunner.spawn}, abstracting just the
 * events and methods that pumlsrvService needs from a child process.
 */
export interface ChildProcessHandle {
  on(event: "error", handler: (err: Error) => void): void;
  on(event: "exit", handler: (code: number | null, signal: string | null) => void): void;
  kill(): void;
}

/**
 * Injectable adapter around child-process creation.
 *
 * The production implementation wraps `child_process.spawn`; tests supply
 * a fake that records calls and simulates lifecycle events.
 */
export interface ProcessRunner {
  spawn(command: string, args: string[], options: child_process.SpawnOptions): ChildProcessHandle;
}

/** Production ProcessRunner that delegates to `child_process.spawn`. */
export class NodeProcessRunner implements ProcessRunner {
  spawn(command: string, args: string[], options: child_process.SpawnOptions): ChildProcessHandle {
    return child_process.spawn(command, args, options);
  }
}

/** The active runner, replaceable via {@link setProcessRunner}. */
let currentProcessRunner: ProcessRunner = new NodeProcessRunner();

/**
 * Override the process runner (for tests).
 *
 * Call with a {@link FakeProcessRunner} to capture spawn calls without
 * actually running processes.
 */
export function setProcessRunner(runner: ProcessRunner): void {
  currentProcessRunner = runner;
}

/** Reset the process runner back to the production Node implementation. */
export function resetProcessRunner(): void {
  currentProcessRunner = new NodeProcessRunner();
}

const HELLO_WORLD_PUML = "@startuml\nAlice -> Bob: Hello\n@enduml";

/* v8 ignore start */

let activePumlsrvPort: number | undefined;

async function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port =
        typeof address === "object" && address ? address.port : undefined;
      server.close(() => {
        if (port === undefined) {
          reject(new Error("Could not determine a free port"));
        } else {
          resolve(port);
        }
      });
    });
    server.on("error", reject);
  });
}

async function checkPumlsrvRunning(port: number): Promise<boolean> {
  const encoded = encodePlantUml(HELLO_WORLD_PUML);
  try {
    await httpGet(
      `http://localhost:${port}/plantuml/svg/${encoded}`,
      { timeout: 2000 },
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Result of probing a pumlsrv launcher.
 *
 * `detail` explains a failure in a form suitable for an error message.
 */
interface PumlsrvProbeResult {
  ok: boolean;
  detail?: string;
}

/**
 * Checks whether a pumlsrv launcher can actually run in this environment.
 *
 * A launcher file may exist while the server is unusable - for example when
 * the jar it points at is missing or was built for a newer Java version than
 * the one on PATH (pumlsrv <= 2.1.1 targeted Java 25, newer releases target
 * Java 21). `pumlsrv -V` prints the version and exits without starting a
 * server, so it is a cheap smoke test for the whole launcher -> java -> jar
 * chain.
 */
async function probePumlsrv(binary: string): Promise<PumlsrvProbeResult> {
  try {
    await execFileAsync(binary, ["-V"], { timeout: 10000, encoding: "utf-8" });
    return { ok: true };
  } catch (err) {
    const failure = err as {
      stdout?: string;
      stderr?: string;
      code?: unknown;
      message?: string;
    };
    if (typeof failure.code === "number") {
      const output = `${failure.stderr ?? ""}${failure.stdout ?? ""}`.trim();
      return {
        ok: false,
        detail:
          output.length > 0 ? output : `exited with code ${String(failure.code)}`,
      };
    }
    return {
      ok: false,
      detail: failure.message ?? String(err),
    };
  }
}

/** The launcher path the extension installs to. */
function installedLauncherPath(): string {
  return path.join(getPumlsrvBinDir(), "pumlsrv");
}

/** Formats a probe's failure detail for an error message, or "" if it has none. */
function probeDetailSuffix(probe: PumlsrvProbeResult): string {
  if (probe.detail === undefined) {
    return "";
  }
  return `: ${probe.detail}`;
}

/** Formats a previously recorded probe failure for an error message, or "" if none. */
function probeFailureSuffix(reason: string | undefined): string {
  if (reason === undefined) {
    return "";
  }
  return ` (${reason})`;
}

/** Reason the last {@link findPumlsrvBinary} probe failed, if any. */
let lastProbeFailure: string | undefined;

async function findPumlsrvBinary(): Promise<string | undefined> {
  lastProbeFailure = undefined;
  const candidates: string[] = [];

  // Check PATH via 'which' (avoids spawning a shell)
  try {
    const { stdout } = await execFileAsync("which", ["pumlsrv"], {
      encoding: "utf-8",
      timeout: 5000,
    });
    const result = stdout.trim();
    if (result) {
      candidates.push(result);
    }
  } catch {
    // not found on PATH
  }

  // Check XDG_BIN_HOME or ~/.local/bin
  candidates.push(installedLauncherPath());

  // Only report an installation that actually works; a stale or broken
  // launcher (see probePumlsrv) must trigger a reinstall instead of being
  // reported as "already installed".
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (!seen.has(candidate)) {
      seen.add(candidate);
      if (fs.existsSync(candidate)) {
        const probe = await probePumlsrv(candidate);
        if (probe.ok) {
          return candidate;
        }
        lastProbeFailure = `${candidate}: ${probe.detail ?? "did not run"}`;
      }
    }
  }

  return undefined;
}

/**
 * Whether the "install pumlsrv?" prompt has already been shown in this
 * session.
 *
 * Rendering must never re-open the modal over and over: when the user
 * declines, or the installation fails, every subsequent render would ask
 * again and the dialog would appear to be stuck in an endless loop. The
 * explicit "PlantUMLHelpers: Install pumlsrv" command bypasses this flag, so
 * the user can always retry a failed installation from there.
 */
let installPromptShown = false;

async function runInstallWithProgress(): Promise<void> {
  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: "Installing pumlsrv...",
      cancellable: false,
    },
    async () => {
      await installPinnedPumlsrv();
    }
  );
}

export async function isPumlsrvInstalled(): Promise<boolean> {
  return (await findPumlsrvBinary()) !== undefined;
}

export async function installPumlsrvManually(): Promise<void> {
  // An explicit install request always gets a fresh attempt: it bypasses the
  // automatic-prompt flag entirely.
  if (await isPumlsrvInstalled()) {
    void vscode.window.showInformationMessage("pumlsrv is already installed.");
    return;
  }
  try {
    await runInstallWithProgress();
  } catch (err) {
    void vscode.window.showErrorMessage(
      `pumlsrv installation failed: ${err instanceof Error ? err.message : String(err)}`
    );
    return;
  }
  const launcher = installedLauncherPath();
  const probe = fs.existsSync(launcher)
    ? await probePumlsrv(launcher)
    : { ok: false, detail: "launcher not found" };
  if (probe.ok) {
    void vscode.window.showInformationMessage(
      "pumlsrv installed successfully."
    );
    void vscode.commands.executeCommand("markdown.preview.refresh");
  } else {
    void vscode.window.showErrorMessage(
      `pumlsrv installation failed: ${launcher} cannot be started` +
        `${probeDetailSuffix(probe)}. ` +
        "Make sure Java 21 or newer is available on PATH."
    );
  }
}

let pumlsrvProcess: ChildProcessHandle | undefined;

function startPumlsrvProcess(binary: string, port: number): void {
  // do not save settings + do not bring up browser on startup
  pumlsrvProcess = currentProcessRunner.spawn(
    binary,
    ["-n", "-N", port.toString()],
    { detached: false, stdio: "ignore" }
  );

  pumlsrvProcess.on("error", (err) => {
    void vscode.window.showErrorMessage(
      `pumlsrv failed to start: ${err.message}`
    );
    pumlsrvProcess = undefined;
  });

  pumlsrvProcess.on("exit", () => {
    pumlsrvProcess = undefined;
  });
}

let ensureRunningPromise: Promise<void> | undefined;

export async function stopPumlsrv(): Promise<void> {
  // Clear the cached startup promise so future callers restart from scratch
  ensureRunningPromise = undefined;
  const port = activePumlsrvPort;
  activePumlsrvPort = undefined;
  setActivePumlsrvPort(undefined);
  if (port === undefined) {
    return;
  }
  try {
    await httpGet(`http://localhost:${port}/exit`, { timeout: 3000 });
  } catch {
    // Fall back to killing the process directly on timeout/error
    if (pumlsrvProcess) {
      pumlsrvProcess.kill();
      pumlsrvProcess = undefined;
    }
  }
}

export function ensurePumlsrvRunning(): Promise<void> {
  ensureRunningPromise ??= doEnsurePumlsrvRunning().catch((err: unknown) => {
    ensureRunningPromise = undefined;
    throw err;
  });
  return ensureRunningPromise;
}

async function doEnsurePumlsrvRunning(): Promise<void> {
  if (
    activePumlsrvPort !== undefined &&
    (await checkPumlsrvRunning(activePumlsrvPort))
  ) {
    return;
  }

  let binary = await findPumlsrvBinary();

  if (binary === undefined) {
    const probeFailure = lastProbeFailure;
    if (installPromptShown) {
      // The prompt was already answered (or installation already failed) in
      // this session. Do not show the modal again - every render would
      // re-open it and the dialog would loop endlessly.
      throw new Error(
        "pumlsrv is not installed or cannot be started. " +
          "Use the 'PlantUMLHelpers: Install pumlsrv' command to install it." +
          probeFailureSuffix(probeFailure)
      );
    }
    installPromptShown = true;

    const choice = await vscode.window.showInformationMessage(
      "pumlsrv is not installed. Install it now?",
      { modal: true },
      "Install"
    );
    if (choice !== "Install") {
      throw new Error(
        "pumlsrv is not installed. " +
          "Use the 'PlantUMLHelpers: Install pumlsrv' command to install it."
      );
    }

    try {
      await runInstallWithProgress();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      void vscode.window.showErrorMessage(
        `pumlsrv installation failed: ${message}`
      );
      throw new Error(`pumlsrv installation failed: ${message}`, {
        cause: err,
      });
    }

    // Verify the launcher we just wrote directly instead of re-resolving
    // PATH: a stale launcher earlier on PATH must not shadow the fresh
    // installation and put us back into the install loop.
    const launcher = installedLauncherPath();
    const probe = await probePumlsrv(launcher);
    if (probe.ok) {
      binary = launcher;
    } else {
      throw new Error(
        `pumlsrv was installed to ${launcher} but cannot be started` +
          `${probeDetailSuffix(probe)}. ` +
          "Make sure Java 21 or newer is available on PATH."
      );
    }
  }

  const port = await findFreePort();
  activePumlsrvPort = port;
  setActivePumlsrvPort(port);
  startPumlsrvProcess(binary, port);

  // Wait up to 10 seconds for pumlsrv to be ready
  for (let i = 0; i < 10; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    if (await checkPumlsrvRunning(port)) {
      return;
    }
  }

  throw new Error(
    `pumlsrv started but is not responding on port ${port}. ` +
      "Check that the port is not blocked by a firewall."
  );
}
/* v8 ignore stop */
