import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium, type Browser } from "playwright";

type ServerExit = {
  code: number | null;
  signal: NodeJS.Signals | null;
};

const MAX_SERVER_OUTPUT_CHARS = 20_000;
const MAX_PORT_BIND_ATTEMPTS = 8;

type HarnessOptions = {
  slug: string;
  initialPath: string;
  componentRoutes?: readonly string[];
  portSalt: number;
  mode?: "dev" | "prod";
  timeoutMs?: number;
  tempRoot?: string;
  makeTempDirectory?: (prefix: string) => string;
  onTemporaryDirectory?: (directory: string) => void;
  beforeServerStart?: (port: number, attempt: number) => void | Promise<void>;
  environment?: Readonly<Record<string, string | undefined>>;
};

export function isolatedServerEnvironment(
  parent: Readonly<Record<string, string | undefined>>, overrides: HarnessOptions["environment"] = {}
) {
  const env = { ...parent };
  for (const key of Object.keys(env)) {
    if (/^(?:NEXT_PUBLIC_)?SUPABASE_/iu.test(key)) delete env[key];
  }
  return { ...env, ...overrides, NEXT_TELEMETRY_DISABLED: "1" };
}

export type IsolatedNextBrowserHarness = {
  baseUrl: string;
  browser: Browser;
  mode: "dev" | "prod";
  temporaryDirectory?: string;
  distDirectory?: string;
  readServerOutput: () => string;
  stop: () => Promise<void>;
};

/** Attach to an already-running local Next fixture when the OS temp drive cannot host its webpack build. */
export async function connectLocalNextBrowserHarness(origin: string) {
  const url = new URL(origin);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1") throw new Error("Expected a loopback test server");
  const browser = await chromium.launch();
  return { baseUrl: url.origin, browser, mode: "dev" as const, stop: () => browser.close() };
}

function resolveNextModule(): string {
  const candidates = [
    path.join(process.cwd(), "node_modules", "next"),
    path.resolve(process.cwd(), "..", "..", "node_modules", "next")
  ];
  const nextModule = candidates.find((candidate) => fs.existsSync(path.join(candidate, "package.json")));
  if (!nextModule) throw new Error(`Unable to locate Next.js. Checked: ${candidates.join(", ")}`);
  return nextModule;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function probeLoopbackPort(port: number): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.unref();
    probe.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "EACCES" || error.code === "EADDRINUSE") {
        resolve(null);
        return;
      }
      reject(error);
    });
    probe.listen(port, "127.0.0.1", () => {
      const address = probe.address();
      const selectedPort = typeof address === "object" && address ? address.port : null;
      probe.close((error) => error ? reject(error) : resolve(selectedPort));
    });
  });
}

async function resolveLoopbackPort(preferredPort: number): Promise<number> {
  for (let offset = 0; offset < 512; offset += 1) {
    const candidate = 20_000 + ((preferredPort - 20_000 + offset) % 20_000);
    const available = await probeLoopbackPort(candidate);
    if (available !== null) return available;
  }
  const fallback = await probeLoopbackPort(0);
  if (fallback === null) throw new Error("Unable to allocate an isolated Next.js loopback port");
  return fallback;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

async function stopProcessTree(server: ChildProcessWithoutNullStreams | null): Promise<void> {
  const processId = server?.pid;
  if (!processId || server.exitCode !== null || server.signalCode !== null) return;
  if (process.platform === "win32") {
    const exited = new Promise<void>((resolve) => server.once("exit", () => resolve()));
    const result = spawnSync("taskkill.exe", ["/PID", String(processId), "/T", "/F"], {
      encoding: "utf8",
      windowsHide: true
    });
    if (result.error) throw result.error;
    if (result.status !== 0 && server.exitCode === null && server.signalCode === null) {
      // Restricted Windows jobs can deny taskkill even for our own Next child.
      console.warn("Could not stop Next process tree, stopping the spawned server", processId, result.status);
      server.kill("SIGTERM");
    }
    await Promise.race([exited, delay(5_000)]);
    if (server.exitCode === null && server.signalCode === null) {
      throw new Error(`Windows browser harness server did not exit after taskkill (pid=${processId}, status=${result.status ?? "unknown"})`);
    }
    return;
  }
  const exited = new Promise<void>((resolve) => server.once("exit", () => resolve()));
  server.kill("SIGTERM");
  await Promise.race([exited, delay(5_000)]);
  if (server.exitCode === null && server.signalCode === null) {
    server.kill("SIGKILL");
    await Promise.race([exited, delay(5_000)]);
  }
}

async function startIsolatedNextBrowserHarnessAttempt(
  options: HarnessOptions,
  attempt: number
): Promise<IsolatedNextBrowserHarness> {
  if (!/^[a-z0-9-]+$/u.test(options.slug)) {
    throw new Error(`Invalid browser harness slug: ${options.slug}`);
  }

  const timeoutMs = options.timeoutMs ?? 90_000;
  const mode = options.mode ?? "dev";
  const preferredPort = 20_000 + ((process.pid * 97 + options.portSalt + attempt) % 20_000);
  const port = await resolveLoopbackPort(preferredPort);
  await options.beforeServerStart?.(port, attempt);
  const baseUrl = `http://127.0.0.1:${port}`;
  let serverOutput = "";
  let serverExit: ServerExit | null = null;
  let ready = false;
  const nextModule = resolveNextModule();
  let tempPaths: {
    root: string;
    temporaryDirectory: string;
    distDirectory: string;
  } | null = null;

  const cleanupTemporaryDirectory = (): void => {
    if (!tempPaths) return;
    const { root: tempRoot, temporaryDirectory } = tempPaths;
    if (
      path.dirname(temporaryDirectory) !== tempRoot
      || !path.basename(temporaryDirectory).startsWith(`safeclaw-next-${options.slug}-`)
    ) {
      throw new Error(`Refusing to remove unexpected browser harness temp directory: ${temporaryDirectory}`);
    }
    fs.rmSync(temporaryDirectory, {
      recursive: true,
      force: true,
      maxRetries: 20,
      retryDelay: 250
    });
  };

  const appendServerOutput = (value: string): void => {
    serverOutput = `${serverOutput}${value}`.slice(-MAX_SERVER_OUTPUT_CHARS);
  };

  if (mode === "dev") {
    const componentRoutes = options.componentRoutes ?? [options.initialPath.split("?")[0]];
    const systemTempRoot = path.resolve(os.tmpdir());
    const tempRoot = path.resolve(options.tempRoot ?? systemTempRoot);
    if (tempRoot !== systemTempRoot && !tempRoot.startsWith(`${systemTempRoot}${path.sep}`)) {
      throw new Error(`Browser harness temp root must be under the OS temp directory: ${tempRoot}`);
    }
    if (!fs.existsSync(tempRoot) || !fs.statSync(tempRoot).isDirectory()) {
      throw new Error(`Browser harness temp root is missing: ${tempRoot}`);
    }
    const prefixName = `safeclaw-next-${options.slug}-`;
    const makeTempDirectory = options.makeTempDirectory ?? fs.mkdtempSync;
    const temporaryDirectory = path.resolve(makeTempDirectory(path.join(tempRoot, prefixName)));
    if (path.dirname(temporaryDirectory) !== tempRoot || !path.basename(temporaryDirectory).startsWith(prefixName)) {
      throw new Error(`Browser harness created an unexpected temp directory: ${temporaryDirectory}`);
    }
    const distDirectory = path.join(temporaryDirectory, "dist");
    tempPaths = { root: tempRoot, temporaryDirectory, distDirectory };
    try {
      const sourceRoot = process.cwd();
      const directoryLinkType = process.platform === "win32" ? "junction" : "dir";
      const copiedDirectories = ["app", "components", "data", "lib", "types"];
      for (const relativeDirectory of copiedDirectories) {
        const sourceDirectory = path.join(sourceRoot, relativeDirectory);
        if (fs.existsSync(sourceDirectory)) {
          fs.cpSync(sourceDirectory, path.join(temporaryDirectory, relativeDirectory), { recursive: true });
        }
      }
      for (const directoryName of ["evaluation", "knowledge", "node_modules", "public", "templates"]) {
        const sourceDirectory = path.join(sourceRoot, directoryName);
        if (fs.existsSync(sourceDirectory)) {
          fs.symlinkSync(sourceDirectory, path.join(temporaryDirectory, directoryName), directoryLinkType);
        }
      }
      for (const fileName of ["package.json", "tsconfig.json", "next-env.d.ts"]) {
        const sourceFile = path.join(sourceRoot, fileName);
        if (fs.existsSync(sourceFile)) fs.copyFileSync(sourceFile, path.join(temporaryDirectory, fileName));
      }
      fs.copyFileSync(
        path.join(sourceRoot, "next.config.mjs"),
        path.join(temporaryDirectory, "source-next.config.mjs")
      );
      fs.writeFileSync(
        path.join(temporaryDirectory, "next.config.mjs"),
        // 261214 PR-A: 옛 화면 리다이렉트 — render the retired components only in the isolated layout fixture.
        `import sourceConfig from "./source-next.config.mjs";\n\nexport default { ...sourceConfig, distDir: "dist", redirects: async () => (await sourceConfig.redirects()).filter(rule => !${JSON.stringify(componentRoutes)}.includes(rule.source)) };\n`,
        "utf8",
      );
      options.onTemporaryDirectory?.(temporaryDirectory);
    } catch (error) {
      cleanupTemporaryDirectory();
      throw error;
    }
  }

  let server: ChildProcessWithoutNullStreams;
  try {
    const entry = "isolated-next-server.cjs";
    if (tempPaths) {
      // Next forks static-paths workers with process.execArgv. With node -e each
      // worker would start this HTTP server again and fail with EADDRINUSE.
      fs.writeFileSync(path.join(tempPaths.temporaryDirectory, entry), `
      const http = require("node:http");
      const imported = require(${JSON.stringify(nextModule)});
      const createNextServer = imported.default || imported;
      const app = createNextServer({
        dev: true,
        dir: __dirname,
        hostname: "127.0.0.1",
        port: ${port}
      });
      let httpServer;
      async function shutdown() {
        if (httpServer) await new Promise((resolve) => httpServer.close(resolve));
        await app.close();
        process.exit(0);
      }
      process.on("SIGTERM", () => void shutdown());
      process.on("SIGINT", () => void shutdown());
      app.prepare()
        .then(() => {
          const handler = app.getRequestHandler();
          httpServer = http.createServer((request, response) => {
            handler(request, response).catch((error) => {
              console.error(error);
              if (!response.headersSent) response.statusCode = 500;
              response.end("Internal browser harness error");
            });
          });
          httpServer.on("error", (error) => {
            console.error(error);
            process.exit(1);
          });
          httpServer.listen(${port}, "127.0.0.1", () => console.log("SAFECLAW_TEST_SERVER_READY"));
        })
        .catch((error) => {
          console.error(error);
          process.exit(1);
        });
      `, "utf8");
    }
    const args = mode === "prod"
      ? [path.join(nextModule, "dist", "bin", "next"), "start", "-H", "127.0.0.1", "-p", String(port)]
      : [entry];
    server = spawn(process.execPath, args, {
      cwd: tempPaths?.temporaryDirectory ?? process.cwd(),
      env: isolatedServerEnvironment(process.env, options.environment),
      windowsHide: true
    });
  } catch (error) {
    cleanupTemporaryDirectory();
    throw error;
  }
  server.stdout.on("data", (chunk: Buffer) => {
    const value = chunk.toString();
    appendServerOutput(value);
    if (value.includes("SAFECLAW_TEST_SERVER_READY") || value.includes("Ready in")) ready = true;
  });
  server.stderr.on("data", (chunk: Buffer) => appendServerOutput(chunk.toString()));
  server.on("exit", (code, signal) => {
    serverExit = { code, signal };
  });

  const startedAt = Date.now();
  try {
    while (Date.now() - startedAt < timeoutMs) {
      if (serverExit) {
        throw new Error(`Isolated Next server exited before readiness: ${JSON.stringify(serverExit)}\n${serverOutput}`);
      }
      if (ready) {
        try {
          const response = await fetch(`${baseUrl}${options.initialPath}`);
          if (response.ok) {
            const browser = await chromium.launch({ headless: true });
            let stopped = false;
            const stop = async (): Promise<void> => {
              if (stopped) return;
              stopped = true;
              try {
                const contextClosures = browser.contexts().map((context) => context.close());
                await withTimeout(Promise.allSettled(contextClosures), 15_000, "Browser context cleanup");
                try {
                  await withTimeout(browser.close(), 10_000, "Browser cleanup");
                } catch (error) {
                  if (browser.isConnected()) throw error;
                }
              } finally {
                try {
                  await stopProcessTree(server);
                } finally {
                  cleanupTemporaryDirectory();
                }
              }
            };
            return {
              baseUrl,
              browser,
              mode,
              temporaryDirectory: tempPaths?.temporaryDirectory,
              distDirectory: tempPaths?.distDirectory,
              readServerOutput: () => serverOutput,
              stop,
            };
          }
        } catch (error) {
          if (serverExit) throw error;
        }
      }
      await delay(500);
    }
  } catch (error) {
    try {
      await stopProcessTree(server);
    } finally {
      cleanupTemporaryDirectory();
    }
    throw error;
  }

  try {
    await stopProcessTree(server);
  } finally {
    cleanupTemporaryDirectory();
  }
  throw new Error(`Timed out waiting for ${baseUrl}${options.initialPath}\n${serverOutput}`);
}

function isRetryablePortBindError(error: unknown): error is Error {
  return error instanceof Error && /\b(?:EADDRINUSE|EACCES)\b/u.test(error.message);
}

export async function startIsolatedNextBrowserHarness(
  options: HarnessOptions
): Promise<IsolatedNextBrowserHarness> {
  let lastPortBindError: Error | null = null;
  for (let attempt = 0; attempt < MAX_PORT_BIND_ATTEMPTS; attempt += 1) {
    try {
      return await startIsolatedNextBrowserHarnessAttempt(options, attempt);
    } catch (error) {
      if (!isRetryablePortBindError(error)) throw error;
      lastPortBindError = error;
    }
  }
  throw new Error(
    `Unable to start an isolated Next.js server after ${MAX_PORT_BIND_ATTEMPTS} port attempts`,
    { cause: lastPortBindError }
  );
}
