// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import "dotenv/config";
import { buildApp } from "./buildApp.js";
import { purgeExpiredSessions } from "./auth/sessions.js";
import { failInterruptedScans } from "./scanner/pipeline.js";
import { enableArtworkQueue } from "./scanner/artworkQueue.js";
import { enableEmbedQueue } from "./ai/embedQueue.js";
import { enableImageQueue } from "./ai/imageQueue.js";
import { enableMapQueue } from "./library/map.js";
import { enableSceneReading } from "./library/sceneReading.js";
import { enableLogoDetection } from "./library/logoDetect.js";
import { ensureVectorStore } from "./ai/vectorStore.js";
import { startChatPruneSchedule } from "./ai/ask/chats.js";
import { startScanSchedule } from "./scanner/schedule.js";
import { startBackupSchedule } from "./backup/schedule.js";
import { startReleaseSchedule } from "./library/stashdbReleases.js";
import { readRestoreMarker } from "./backup/restoreState.js";
import { runMigrations } from "./db/client.js";
import { seed, seedCategories } from "./db/seed.js";
import { runDesktopImport } from "./backup/desktopImport.js";

// The entry point owns everything that changes state on boot. buildApp only
// wires routes, so tests can build the same server without a scan schedule
// starting or the seed running underneath them.

// Node's default for an error nothing caught is to crash with no record of
// why beyond whatever reached stderr before the process died. Logging first
// means `docker logs` has the actual cause; exiting (rather than limping on)
// is deliberate too, since whatever broke could be holding a lock or a half-
// finished write — restart: unless-stopped brings the process back clean.
process.on("uncaughtException", (err) => {
  console.error("uncaughtException — exiting", err);
  process.exit(1);
});
process.on("unhandledRejection", (reason) => {
  console.error("unhandledRejection — exiting", reason);
  process.exit(1);
});

// A restore writes this before touching anything and deletes it on success,
// so finding one means it did not finish: either the process died part-way,
// or a step after the database was replaced (swapping uploads, migrating,
// seeding) failed. The database itself is all-or-nothing — psql runs the
// dump in one transaction — and the migrations and seed below re-run on this
// boot regardless, so what can actually be left wrong is a half-swapped set
// of uploaded images. That is recoverable from the safety backup named here,
// so this reports rather than refusing to start.
const interrupted = await readRestoreMarker();
if (interrupted) {
  console.warn(
    `restore: a restore from ${interrupted.source} started at ` +
      `${interrupted.startedAt} did not finish. The database may already be ` +
      `the restored one; uploaded images may be incomplete. The safety ` +
      `backup taken first was ${interrupted.safetyBackup ?? "(none)"}. ` +
      `Delete restore-in-progress.json from the app data directory once ` +
      `you have checked.`,
  );
}

await runMigrations();
// pgvector's table when this Postgres has it; the vector features stay off
// when it doesn't, instead of the app failing to start (ai/vectorStore.ts).
await ensureVectorStore();
await seed();
await seedCategories();
// The Mac app's first start with an existing library: restore it before
// anything reads the (still empty) database. No-op unless IMPORT_BACKUP is set.
await runDesktopImport();
await purgeExpiredSessions();
await failInterruptedScans();
// Picks up posters and previews a restart interrupted, then those of every scan.
enableArtworkQueue();
// Vectors for "More like this". Does nothing unless OLLAMA_URL is set.
enableEmbedQueue();
// Visual search's index of photos and video frames, in the background and
// only while the machine is free. Does nothing without local AI and pgvector.
enableImageQueue();
enableMapQueue();
// Chapters and a heat guess for every video, read from its frames and sound
// while the machine is free.
enableSceneReading();
// Where each studio's watermark sits, for Hide logo, from frames grabbed
// while the machine is free.
enableLogoDetection();
// Saved Ask chats past their profile's Keep chats choice.
startChatPruneSchedule();
await startScanSchedule();
startBackupSchedule();
startReleaseSchedule();

const app = await buildApp({ logger: true });
const port = Number(process.env.PORT ?? 3000);
// Every interface by default, which Docker needs and which lets phones and
// TVs on the network reach the server. The Mac app may pass 127.0.0.1 to
// keep it to the machine itself.
const host = process.env.HOST?.trim() || "0.0.0.0";

app.listen({ port, host }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
