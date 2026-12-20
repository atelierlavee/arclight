// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { resetDatabase, signIn, testApp } from "../test/harness.js";
import { resetLoginAttempts } from "./auth.js";
import { db } from "../db/client.js";
import { appSettings } from "../db/schema.js";

const REAL_PASSWORD = "test-password";
const DECOY_PASSWORD = "decoy-password";

let app: FastifyInstance;
let owner: string;

beforeAll(async () => {
  app = await testApp();
});
beforeEach(async () => {
  await resetDatabase();
  resetLoginAttempts();
  owner = await signIn();
});

function call(cookie: string | null, method: string, url: string, payload?: unknown) {
  return app.inject({ method: method as "GET", url, headers: cookie ? { cookie } : {}, payload: payload as object | undefined });
}

async function decoySession(): Promise<string> {
  await call(owner, "PUT", "/api/auth/decoy", { password: DECOY_PASSWORD, accountPassword: REAL_PASSWORD });
  const res = await call(null, "POST", "/api/auth/login", { username: "tester", password: DECOY_PASSWORD });
  const cookie = res.cookies.find((c) => c.name === "media_session");
  return `media_session=${cookie!.value}`;
}

const status = async (cookie: string | null) => (await call(cookie, "GET", "/api/auth/status")).json();

describe("the disguise", () => {
  it("is always on, on the status for every device, before sign-in too", async () => {
    expect((await status(null)).tab).toEqual({ kind: "focus" });
    expect((await status(owner)).tab).toEqual({ kind: "focus" });
  });

  it("stays on whatever an older build saved, even off", async () => {
    await db
      .insert(appSettings)
      .values({ key: "disguise", value: { kind: "none" } })
      .onConflictDoUpdate({ target: appSettings.key, set: { value: { kind: "none" } } });
    expect((await status(null)).tab).toEqual({ kind: "focus" });
  });

  it("can't be changed any more", async () => {
    expect((await call(owner, "PUT", "/api/disguise", { kind: "none" })).statusCode).toBe(404);
  });
});

describe("the cover app's contents", () => {
  it("are kept for the decoy, the notes and the city saved apart", async () => {
    const decoy = await decoySession();
    expect((await call(decoy, "GET", "/api/cover")).json()).toEqual({ notes: null, city: null });
    const note = { id: "n1", title: "Dentist", body: "Tuesday 4pm", updated: 1 };
    await call(decoy, "PUT", "/api/cover", { notes: [note] });
    await call(decoy, "PUT", "/api/cover", { city: "Pune" });
    expect((await call(decoy, "GET", "/api/cover")).json()).toEqual({ notes: [note], city: "Pune" });
    // The same cover the panic key shows the owner.
    expect((await call(owner, "GET", "/api/cover")).json().city).toBe("Pune");
  });

  it("bounds what is kept", async () => {
    const decoy = await decoySession();
    const notes = Array.from({ length: 250 }, (_, i) => ({ id: `n${i}`, title: "x".repeat(500), body: "", updated: i }));
    const kept = (await call(decoy, "PUT", "/api/cover", { notes, city: "y".repeat(200) })).json();
    expect(kept.notes).toHaveLength(200);
    expect(kept.notes[0].title).toHaveLength(200);
    expect(kept.city).toHaveLength(80);
  });
});
