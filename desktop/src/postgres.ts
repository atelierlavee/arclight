// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { execFile } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { promisify } from "node:util";
import { bundle, dataPaths } from "./paths";

const run = promisify(execFile);

export const DB_USER = "arclight";
export const DB_NAME = "arclight";

/** A free TCP port on 127.0.0.1, preferring `wanted`. */
export function freePort(wanted = 0): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", (err: NodeJS.ErrnoException) => {
      if (wanted !== 0 && err.code === "EADDRINUSE") resolve(freePort(0));
      else reject(err);
    });
    probe.listen(wanted, "127.0.0.1", () => {
      const port = (probe.address() as { port: number }).port;
      probe.close(() => resolve(port));
    });
  });
}

function bin(name: string): string {
  return path.join(bundle().pgBin, name);
}

/**
 * Removes postmaster.pid when the process it names is gone.
 *
 * After a force-quit or a crash, Postgres leaves the file behind, and
 * `pg_ctl start` refuses to touch a data folder that looks in use. Only a
 * dead pid is removed; a live one means Postgres really is running.
 */
function clearStalePid(pgData: string): void {
  const file = path.join(pgData, "postmaster.pid");
  if (!existsSync(file)) return;
  const pid = Number(readFileSync(file, "utf8").split("\n")[0]);
  if (Number.isInteger(pid) && pid > 0) {
    try {
      process.kill(pid, 0);
      return; // Alive.
    } catch {
      // ESRCH: gone.
    }
  }
  rmSync(file, { force: true });
}

async function initCluster(pgData: string, password: string): Promise<void> {
  const pwfile = path.join(dataPaths().root, ".pgpass-init");
  writeFileSync(pwfile, password, { mode: 0o600 });
  try {
    await run(bin("initdb"), [
      "-D", pgData,
      "-U", DB_USER,
      "--auth=scram-sha-256",
      `--pwfile=${pwfile}`,
      "-E", "UTF8",
      "--locale=en_US.UTF-8",
    ]);
  } finally {
    rmSync(pwfile, { force: true });
  }
}

export type Postgres = { port: number; url: string; stop: () => Promise<void> };

/**
 * Starts the app's own Postgres, creating the cluster on first run.
 *
 * Listens on 127.0.0.1 only, on a port picked fresh each launch, so nothing
 * else on the Mac (another Postgres, Docker) can collide with it.
 */
export async function startPostgres(password: string, log: (line: string) => void): Promise<Postgres> {
  const { pgData, logs } = dataPaths();
  if (!existsSync(path.join(pgData, "PG_VERSION"))) {
    log("postgres: creating the database folder");
    rmSync(pgData, { recursive: true, force: true });
    await initCluster(pgData, password);
  }
  clearStalePid(pgData);

  const port = await freePort();
  await run(bin("pg_ctl"), [
    "-D", pgData,
    "-l", path.join(logs, "postgres.log"),
    "-o", `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories=''`,
    "-w", "-t", "60",
    "start",
  ]);
  log(`postgres: listening on 127.0.0.1:${port}`);

  const env = { ...process.env, PGPASSWORD: password };
  const exists = await run(
    bin("psql"),
    ["-h", "127.0.0.1", "-p", String(port), "-U", DB_USER, "-d", "postgres", "-tAc",
      `select 1 from pg_database where datname = '${DB_NAME}'`],
    { env },
  );
  if (exists.stdout.trim() !== "1") {
    await run(
      bin("psql"),
      ["-h", "127.0.0.1", "-p", String(port), "-U", DB_USER, "-d", "postgres", "-c",
        `create database ${DB_NAME}`],
      { env },
    );
  }

  return {
    port,
    url: `postgres://${DB_USER}:${password}@127.0.0.1:${port}/${DB_NAME}`,
    stop: async () => {
      // "fast": roll back open transactions and shut down cleanly now,
      // rather than wait for idle connections to go away on their own.
      await run(bin("pg_ctl"), ["-D", pgData, "-m", "fast", "-w", "-t", "30", "stop"]).catch((err) =>
        log(`postgres: stop failed — ${String(err)}`),
      );
    },
  };
}
