// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { bundle, dataPaths, isDev } from "./paths";
import { DEFAULT_OLLAMA_URL, type Settings } from "./settings";

/** The last lines the server printed, for the error window. */
const recent: string[] = [];
export function recentLog(): string {
  return recent.join("\n");
}

function remember(chunk: Buffer, sink: NodeJS.WritableStream): void {
  sink.write(chunk);
  for (const line of chunk.toString().split("\n")) {
    if (!line.trim()) continue;
    recent.push(line);
    if (recent.length > 40) recent.shift();
  }
}

/**
 * Where Docker's container paths really are on this Mac, for an import.
 * The Docker setup mounted the library at /media, /Volumes at /host/volumes
 * and the home folder at /host/home (docker/docker-compose.yml).
 */
function dockerPathMoves(mediaFolder: string) {
  return [
    { from: "/media", to: mediaFolder },
    { from: "/host/volumes", to: "/Volumes" },
    { from: "/host/home", to: homedir() },
  ];
}

export type ServerOptions = {
  settings: Settings;
  databaseUrl: string;
  port: number;
  /** Vite's origin in dev, which the server must trust as its own. */
  devOrigin?: string;
};

export type RunningServer = {
  url: string;
  stop: () => Promise<void>;
  /** Whether it is still reading the library, so quitting would interrupt it (server library/getReady.ts). */
  gettingReady: () => boolean;
  /** Resolves when the process exits, with its exit code. */
  exited: Promise<number | null>;
};

export function startServer({ settings, databaseUrl, port, devOrigin }: ServerOptions): RunningServer {
  const { appData, backups, logs } = dataPaths();
  const { pgBin, toolsBin, serverDir } = bundle();
  const pkg = JSON.parse(readFileSync(path.join(serverDir, "package.json"), "utf8")) as { version?: string };
  const origin = `http://localhost:${port}`;

  const env: NodeJS.ProcessEnv = {
    // Only what the server needs, not the whole environment the app was
    // launched with: nothing on this Mac's shell setup can change how it runs.
    HOME: homedir(),
    USER: process.env.USER,
    LANG: "en_US.UTF-8",
    TMPDIR: process.env.TMPDIR,
    // The bundled Postgres tools and ffmpeg first; the system's tar and cp,
    // which backups use, after.
    PATH: [pgBin, toolsBin, "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(":"),
    NODE_ENV: isDev ? "development" : "production",
    APP_VERSION: pkg.version ?? "desktop",
    DATABASE_URL: databaseUrl,
    PORT: String(port),
    HOST: settings.lanAccess ? "0.0.0.0" : "127.0.0.1",
    APP_DATA_DIR: appData,
    BACKUP_DIR: settings.backupFolder ?? backups,
    MEDIA_ROOT: settings.mediaFolder,
    BROWSE_ROOTS: [settings.mediaFolder, homedir(), "/Volumes"].filter(Boolean).join(","),
    WEBAUTHN_ORIGIN: [devOrigin, origin].filter(Boolean).join(","),
    DESKTOP_UNLOCK_KEY: settings.desktopKey,
    STASHDB_API_KEY: settings.stashdbApiKey ?? "",
    TPDB_API_KEY: settings.tpdbApiKey ?? "",
    // Empty keeps the AI features off (server ai/ollama.ts), as before.
    OLLAMA_URL: settings.localAi ? settings.ollamaUrl || DEFAULT_OLLAMA_URL : "",
    AI_CHAT_MODEL: settings.aiChatModel ?? "",
  };
  if (settings.pendingImport && settings.mediaFolder) {
    env.IMPORT_BACKUP = settings.pendingImport;
    env.PATH_REMAP = JSON.stringify(dockerPathMoves(settings.mediaFolder));
  }

  let child: ChildProcess;
  if (isDev) {
    // Restarts on every save, like the Docker dev setup did.
    const tsx = path.resolve(serverDir, "../../node_modules/.bin/tsx");
    child = spawn(tsx, ["watch", "src/app.ts"], {
      cwd: serverDir,
      env: { ...env, PATH: `${env.PATH}:${process.env.PATH ?? ""}` },
    });
  } else {
    // Electron's own Node runs the server; no separate Node install needed.
    child = spawn(process.execPath, [path.join(serverDir, "dist/app.js")], {
      cwd: serverDir,
      env: { ...env, ELECTRON_RUN_AS_NODE: "1", REPORT_READY: "1" },
      // A channel beside the usual pipes, for "still reading the library".
      stdio: ["pipe", "pipe", "pipe", "ipc"],
    });
  }
  let gettingReady = false;
  child.on("message", (message: unknown) => {
    const { type, active } = (message ?? {}) as { type?: unknown; active?: unknown };
    if (type === "ready") gettingReady = active === true;
  });

  const sink = createWriteStream(path.join(logs, "server.log"), { flags: "a" });
  child.stdout?.on("data", (chunk: Buffer) => remember(chunk, sink));
  child.stderr?.on("data", (chunk: Buffer) => remember(chunk, sink));
  const exited = new Promise<number | null>((resolve) => {
    child.once("exit", (code) => resolve(code));
    child.once("error", (err) => {
      recent.push(String(err));
      resolve(-1);
    });
  });

  return {
    url: origin,
    gettingReady: () => gettingReady && child.exitCode === null && child.signalCode === null,
    exited,
    stop: async () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.kill("SIGTERM");
      const timeout = new Promise<void>((resolve) => setTimeout(resolve, 10_000));
      await Promise.race([exited, timeout]);
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      sink.end();
    },
  };
}

/**
 * Waits for the server to answer, or for it to die trying.
 *
 * Generous: the first start after an import restores the whole library and
 * runs every migration before it listens.
 */
export async function waitForServer(port: number, server: RunningServer, timeoutMs = 15 * 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let dead = false;
  void server.exited.then(() => {
    dead = true;
  });
  while (Date.now() < deadline) {
    if (dead) throw new Error("The server stopped while starting.");
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (res.ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("The server did not start in time.");
}
