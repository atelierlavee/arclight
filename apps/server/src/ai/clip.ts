// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { rm } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { APP_DATA_ROOT } from "../media/cache.js";
import { aiEnabled } from "./ollama.js";
import { vectorsReady } from "./vectorStore.js";

/**
 * The image model behind visual search: CLIP, run inside this server.
 *
 * CLIP puts pictures and words on one map, so "in the shower" lands near
 * photos and video frames of a shower without anything being labelled. It
 * knows scenes, clothing, colours and positions; it does not know faces,
 * which is why searches narrow by performer name first (ai/visualSearch.ts).
 *
 * Kept small for an 8 GB Mac: the 8-bit quantized base model, about 90 MB on
 * disk and a few hundred MB while working, loaded on first use and unloaded
 * after a few idle minutes so it never sits in memory beside a video or the
 * chat model. Downloaded once from Hugging Face into app-data/models; no
 * other request ever leaves the machine.
 *
 * Opt-in with the rest of local AI (OLLAMA_URL), and only with pgvector.
 */

export const IMAGE_MODEL = process.env.AI_IMAGE_MODEL?.trim() || "Xenova/clip-vit-base-patch32";
export const IMAGE_DIMENSIONS = 512;
/** How long the model stays loaded after its last use. */
const IDLE_UNLOAD_MS = 5 * 60_000;
/** CLIP looks at 224 px; decoding larger only costs memory. */
const DECODE_SIZE = 256;

export function visualSearchEnabled(): boolean {
  return aiEnabled() && vectorsReady();
}

type Models = {
  processor: any;
  tokenizer: any;
  vision: any;
  text: any;
  RawImage: any;
};

let loading: Promise<Models> | null = null;
let idleTimer: NodeJS.Timeout | null = null;
let inUse = 0;

async function load(): Promise<Models> {
  // Imported here, not at the top: the library and its runtime are large,
  // and a server with AI off never needs them in memory.
  const t = await import("@huggingface/transformers");
  t.env.cacheDir = path.join(APP_DATA_ROOT, "models");
  t.env.allowRemoteModels = true;
  const started = Date.now();
  const [processor, tokenizer, vision, text] = await Promise.all([
    t.AutoProcessor.from_pretrained(IMAGE_MODEL),
    t.AutoTokenizer.from_pretrained(IMAGE_MODEL),
    t.CLIPVisionModelWithProjection.from_pretrained(IMAGE_MODEL, { dtype: "q8" }),
    t.CLIPTextModelWithProjection.from_pretrained(IMAGE_MODEL, { dtype: "q8" }),
  ]);
  console.info(`ai: image model ${IMAGE_MODEL} loaded in ${Date.now() - started} ms`);
  return { processor, tokenizer, vision, text, RawImage: t.RawImage };
}

/**
 * A download cut short (the app quit, the network dropped) leaves a partial
 * file in the cache, which the library then reuses for ever: every load fails
 * with "Protobuf parsing failed" and nothing is indexed. Throwing the cached
 * model away makes the next attempt download it again.
 */
async function discardIfCorrupt(err: unknown): Promise<void> {
  const message = err instanceof Error ? err.message : String(err);
  if (!/protobuf parsing failed|invalid (onnx )?model|unexpected end/i.test(message)) return;
  const dir = path.join(APP_DATA_ROOT, "models", ...IMAGE_MODEL.split("/"));
  try {
    await rm(dir, { recursive: true, force: true });
    console.warn(`ai: image model files were damaged; removed ${dir} so the next use downloads them again`);
  } catch {
    // Left as is; the next failure tries again.
  }
}

/** Runs fn with the model loaded, and schedules the unload after. */
async function withModels<T>(fn: (m: Models) => Promise<T>): Promise<T> {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  inUse++;
  try {
    loading ??= load().catch(async (err) => {
      loading = null;
      await discardIfCorrupt(err);
      throw err;
    });
    return await fn(await loading);
  } finally {
    inUse--;
    if (inUse === 0) {
      idleTimer = setTimeout(() => void unload(), IDLE_UNLOAD_MS);
      idleTimer.unref();
    }
  }
}

async function unload(): Promise<void> {
  idleTimer = null;
  if (inUse > 0 || !loading) return;
  const current = loading;
  loading = null;
  try {
    const m = await current;
    await Promise.all([m.vision.dispose?.(), m.text.dispose?.()]);
    console.info("ai: image model unloaded (idle)");
  } catch {
    // It never loaded; nothing to free.
  }
}

function normalise(data: Float32Array | number[], dims: number): number[][] {
  const out: number[][] = [];
  for (let r = 0; r < data.length / dims; r++) {
    const row = Array.from(data.slice(r * dims, (r + 1) * dims));
    const norm = Math.sqrt(row.reduce((s, x) => s + x * x, 0)) || 1;
    out.push(row.map((x) => x / norm));
  }
  return out;
}

/**
 * A picture ready for the model: decoded and shrunk with sharp (already the
 * app's image library), optionally cut out of a larger sheet first.
 */
export type ImageSource = { buffer: Buffer; crop?: { left: number; top: number; width: number; height: number } };

async function decode(source: ImageSource): Promise<{ data: Uint8Array; width: number; height: number }> {
  let image = sharp(source.buffer);
  if (source.crop) image = image.extract(source.crop);
  const { data, info } = await image
    .resize(DECODE_SIZE, DECODE_SIZE, { fit: "inside", withoutEnlargement: true })
    .removeAlpha()
    .toColourspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data), width: info.width, height: info.height };
}

/**
 * One unit-length vector per picture, in order. A picture that can't be
 * decoded gets null rather than failing the batch.
 */
export async function embedImages(sources: ImageSource[]): Promise<(number[] | null)[]> {
  const decoded = await Promise.all(sources.map((s) => decode(s).catch(() => null)));
  const good = decoded.filter((d) => d !== null);
  if (good.length === 0) return decoded.map(() => null);
  return withModels(async (m) => {
    const images = good.map((d) => new m.RawImage(d.data, d.width, d.height, 3));
    const inputs = await m.processor(images);
    const { image_embeds } = await m.vision(inputs);
    const vectors = normalise(image_embeds.data, image_embeds.dims.at(-1));
    let k = 0;
    return decoded.map((d) => (d ? vectors[k++] : null));
  });
}

/** A unit-length vector for a description, on the same map as the pictures. */
export async function embedText(query: string): Promise<number[]> {
  return withModels(async (m) => {
    const inputs = m.tokenizer([query], { padding: true, truncation: true });
    const { text_embeds } = await m.text(inputs);
    return normalise(text_embeds.data, text_embeds.dims.at(-1))[0];
  });
}
