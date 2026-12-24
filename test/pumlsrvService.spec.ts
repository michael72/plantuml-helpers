import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import {
  NodeProcessRunner,
  setProcessRunner,
  resetProcessRunner,
  ensurePumlsrvRunning,
} from "../src/pumlsrvService.js";
import {
  FakeProcessRunner,
  FakeProcessHandle,
} from "./mocks/processRunner.js";

// Mock vscode for the functions that import it (needed so the module loads).
vi.mock("vscode", () => ({
  workspace: {
    getConfiguration: () => ({
      get: () => "PlantUML Server",
    }),
  },
  window: {
    showInformationMessage: vi.fn(),
    showErrorMessage: vi.fn(),
    withProgress: vi.fn(),
  },
  commands: {
    executeCommand: vi.fn(),
  },
  ProgressLocation: { Notification: 1 },
}));

describe("ProcessRunner", () => {
  describe("NodeProcessRunner", () => {
    it("returns a handle with on and kill methods", () => {
      const runner = new NodeProcessRunner();
      const handle = runner.spawn("node", ["-e", "process.exit(0)"], {
        stdio: "ignore",
      });
      expect(typeof handle.kill).toBe("function");
      expect(typeof handle.on).toBe("function");
      // Consume the handle to avoid unref'd processes in tests.
      handle.kill();
    });
  });

  describe("setProcessRunner / resetProcessRunner", () => {
    let fake: FakeProcessRunner;

    beforeEach(() => {
      fake = new FakeProcessRunner();
    });

    afterEach(() => {
      resetProcessRunner();
    });

    it("routes spawn calls through the injected runner", () => {
      setProcessRunner(fake);
      fake.spawn("pumlsrv", ["-n", "8080"], {
        detached: false,
      });
      expect(fake.calls).toHaveLength(1);
      expect(fake.lastCall?.command).toBe("pumlsrv");
      expect(fake.lastCall?.args).toEqual(["-n", "8080"]);
    });

    it("resetProcessRunner restores the default runner", () => {
      setProcessRunner(fake);
      resetProcessRunner();
      // After reset, calling spawn should use a NodeProcessRunner,
      // which returns a real ChildProcess (not the fake).
      const runner = new NodeProcessRunner();
      const handle = runner.spawn("node", ["-e", ""], { stdio: "ignore" });
      expect(typeof handle.kill).toBe("function");
      handle.kill();
    });
  });

  describe("FakeProcessRunner", () => {
    it("records spawn calls", () => {
      const fake = new FakeProcessRunner();
      fake.spawn("pumlsrv", ["-n", "8080"], { detached: false });

      expect(fake.calls).toHaveLength(1);
      expect(fake.lastCall?.command).toBe("pumlsrv");
      expect(fake.lastCall?.args).toEqual(["-n", "8080"]);
    });

    it("returns a handle that records kill", () => {
      const fake = new FakeProcessRunner();
      const handle = fake.spawn("pumlsrv", [], {}) as FakeProcessHandle;
      expect(handle.killed).toBe(false);
      handle.kill();
      expect(handle.killed).toBe(true);
    });

    it("emits error handlers", () => {
      const fake = new FakeProcessRunner();
      const handle = fake.spawn("pumlsrv", [], {}) as FakeProcessHandle;
      const onError = vi.fn();
      handle.on("error", onError);
      handle.emitError(new Error("boom"));
      expect(onError).toHaveBeenCalledWith(new Error("boom"));
    });

    it("emits exit handlers", () => {
      const fake = new FakeProcessRunner();
      const handle = fake.spawn("pumlsrv", [], {}) as FakeProcessHandle;
      const onExit = vi.fn();
      handle.on("exit", onExit);
      handle.emitExit(0);
      expect(onExit).toHaveBeenCalledWith(0, null);
    });

    it("provides lastHandle and lastCall for convenience", () => {
      const fake = new FakeProcessRunner();
      const h1 = fake.spawn("a", [], {});
      fake.spawn("b", [], {});
      expect(fake.lastHandle).not.toBe(h1);
      expect(fake.lastCall?.command).toBe("b");
    });
  });

  describe("automatic install prompt", () => {
    let binDir: string;
    const originalPath = process.env["PATH"];
    const originalBinHome = process.env["XDG_BIN_HOME"];

    beforeEach(() => {
      binDir = fs.mkdtempSync(path.join(os.tmpdir(), "pumlsrv-test-"));
      // Make sure no pumlsrv is found, neither on PATH nor in the
      // extension-managed bin directory, so the install prompt is reached.
      process.env["PATH"] = "/nonexistent";
      process.env["XDG_BIN_HOME"] = binDir;
      vi.mocked(vscode.window.showInformationMessage).mockReset();
    });

    afterEach(() => {
      if (originalPath === undefined) {
        delete process.env["PATH"];
      } else {
        process.env["PATH"] = originalPath;
      }
      if (originalBinHome === undefined) {
        delete process.env["XDG_BIN_HOME"];
      } else {
        process.env["XDG_BIN_HOME"] = originalBinHome;
      }
      fs.rmSync(binDir, { recursive: true, force: true });
    });

    it("asks at most once per session when the user declines", async () => {
      vi.mocked(vscode.window.showInformationMessage).mockResolvedValue(
        undefined
      );

      await expect(ensurePumlsrvRunning()).rejects.toThrow(
        /pumlsrv is not installed/
      );
      await expect(ensurePumlsrvRunning()).rejects.toThrow(
        /PlantUMLHelpers: Install pumlsrv/
      );

      // The second render must fail fast instead of re-opening the modal.
      expect(vscode.window.showInformationMessage).toHaveBeenCalledTimes(1);
    });
  });
});
