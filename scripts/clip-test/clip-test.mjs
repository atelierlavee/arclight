// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/**
 * Step 0 of visual search (see README.md): before building anything, does
 * CLIP find what you describe in your own photos and video frames, and how
 * much memory and time does it take on this Mac?
 *
 * Embeds a sample of photos and every tile of the scrub sprites Arc Light
 * has already made, runs your searches against them with each model, and
 * writes clip-report.html: the top matches per search, side by side per
 * model, with peak memory and speed. Nothing leaves this machine except the
 * one-off model download from Hugging Face.
 */

import { readdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  AutoProcessor,
  AutoTokenizer,
  CLIPTextModelWithProjection,
  CLIPVisionModelWithProjection,
  RawImage,
  env,
} from "@huggingface/transformers";

// ---------------------------------------------------------------- options

const DEFAULT_MODELS = ["Xenova/clip-vit-base-patch32", "Xenova/clip-vit-base-patch16"];
const DEFAULT_QUERIES = [
  "in the shower",
  "outdoors by a pool",
  "on a bed",
  "on a couch",
  "in a kitchen",
  "black lingerie",
  "red dress",
  "nude woman",
  "close-up of a face",
  "black and white photo",
];
const MAC_APP_DATA = path.join(os.homedir(), "Library/Application Support/Arc Light/app-data");

function parseArgs(argv) {
  const opts = { photos: [], sprites: null, models: [], queries: [], maxPhotos: 200, maxVideos: 20, top: 8, dtype: "q8" };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      const value = argv[++i];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      return value;
    };
    if (arg === "--photos") opts.photos.push(next());
    else if (arg === "--sprites") opts.sprites = next();
    else if (arg === "--model") opts.models.push(next());
    else if (arg === "--q") opts.queries.push(next());
    else if (arg === "--max-photos") opts.maxPhotos = Number(next());
    else if (arg === "--max-videos") opts.maxVideos = Number(next());
    else if (arg === "--top") opts.top = Number(next());
    else if (arg === "--full-precision") opts.dtype = "fp32";
    else if (arg === "--help" || arg === "-h") {
      console.log(`Usage: node clip-test.mjs --photos <folder> [options]

  --photos <folder>   a folder of photos (searched recursively); repeat for more
  --sprites <folder>  scrub sprites (default: the Mac app's, ${path.join(MAC_APP_DATA, "scrub-sprites")})
  --q "<search>"      a search to try; repeat (default: ${DEFAULT_QUERIES.length} built-in ones)
  --model <id>        a Hugging Face CLIP model with ONNX weights; repeat
                      (default: ${DEFAULT_MODELS.join(", ")})
  --max-photos <n>    photos sampled (default 200)
  --max-videos <n>    videos' sprites used (default 20)
  --top <n>           matches shown per search (default 8)
  --full-precision    fp32 weights instead of the smaller 8-bit ones`);
      process.exit(0);
    } else throw new Error(`Unknown option ${arg} (try --help)`);
  }
  if (!opts.models.length) opts.models = DEFAULT_MODELS;
  if (!opts.queries.length) opts.queries = DEFAULT_QUERIES;
  if (!opts.sprites && existsSync(path.join(MAC_APP_DATA, "scrub-sprites"))) {
    opts.sprites = path.join(MAC_APP_DATA, "scrub-sprites");
  }
  return opts;
}

// ---------------------------------------------------------------- inputs

const PHOTO_EXT = new Set([".jpg", ".jpeg", ".png", ".webp"]);

async function walk(dir, out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(full, out);
    else if (PHOTO_EXT.has(path.extname(entry.name).toLowerCase())) out.push(full);
  }
  return out;
}

/** Spread evenly over the sorted list, so every album gets a share and reruns pick the same ones. */
function spread(list, max) {
  if (list.length <= max) return list;
  const step = list.length / max;
  return Array.from({ length: max }, (_, i) => list[Math.floor(i * step)]);
}

async function collectPhotos(folders, max) {
  const all = [];
  for (const folder of folders) all.push(...(await walk(folder)));
  all.sort();
  return spread(all, max).map((file) => ({ kind: "photo", file, label: path.relative(path.dirname(path.dirname(file)), file) }));
}

/** Every tile of each sprite, with the moment it shows. Layout comes from the sprite's own .json. */
async function collectFrames(dir, maxVideos) {
  if (!dir || !existsSync(dir)) return [];
  const jsons = (await readdir(dir)).filter((f) => f.endsWith(".json")).sort();
  const frames = [];
  let videos = 0;
  for (const json of spread(jsons, maxVideos)) {
    const sprite = path.join(dir, json.replace(/\.json$/, ".jpg"));
    if (!existsSync(sprite)) continue;
    const info = JSON.parse(await readFile(path.join(dir, json), "utf8"));
    const video = json.replace(/\.json$/, "");
    for (let i = 0; i < info.count; i++) {
      const x = (i % info.columns) * info.tileWidth;
      const y = Math.floor(i / info.columns) * info.tileHeight;
      frames.push({
        kind: "frame",
        file: sprite,
        crop: { x, y, w: info.tileWidth, h: info.tileHeight },
        label: `video ${video} at ${clock((i + 0.5) * info.interval)}`,
      });
    }
    videos++;
  }
  console.log(`Frames: ${frames.length} from ${videos} videos' sprites`);
  return frames;
}

function clock(seconds) {
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

// ---------------------------------------------------------------- memory

let peakRss = 0;
const sampler = setInterval(() => {
  peakRss = Math.max(peakRss, process.memoryUsage().rss);
}, 100);
const mb = (bytes) => `${Math.round(bytes / 1024 / 1024)} MB`;

// ---------------------------------------------------------------- CLIP

function normalise(vectors, dims) {
  const out = [];
  for (let r = 0; r < vectors.length / dims; r++) {
    const v = vectors.slice(r * dims, (r + 1) * dims);
    let norm = 0;
    for (const x of v) norm += x * x;
    norm = Math.sqrt(norm) || 1;
    out.push(Float32Array.from(v, (x) => x / norm));
  }
  return out;
}

const dot = (a, b) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

async function loadImage(item, sprites) {
  if (item.kind === "photo") return RawImage.read(item.file);
  let sheet = sprites.get(item.file);
  if (!sheet) {
    sheet = await RawImage.read(item.file);
    sprites.clear(); // one sheet at a time: frames come grouped by video
    sprites.set(item.file, sheet);
  }
  const { x, y, w, h } = item.crop;
  return sheet.crop([x, y, x + w - 1, y + h - 1]);
}

async function runModel(id, items, queries, opts) {
  console.log(`\n== ${id}`);
  const rssBefore = process.memoryUsage().rss;
  peakRss = rssBefore;
  const t0 = performance.now();
  const processor = await AutoProcessor.from_pretrained(id);
  const tokenizer = await AutoTokenizer.from_pretrained(id);
  const vision = await CLIPVisionModelWithProjection.from_pretrained(id, { dtype: opts.dtype });
  const text = await CLIPTextModelWithProjection.from_pretrained(id, { dtype: opts.dtype });
  const loadMs = performance.now() - t0;
  console.log(`Loaded in ${(loadMs / 1000).toFixed(1)} s`);

  // Images in small batches: memory stays flat however many there are.
  const BATCH = 8;
  const embeddings = [];
  const sprites = new Map();
  const t1 = performance.now();
  for (let i = 0; i < items.length; i += BATCH) {
    const batch = items.slice(i, i + BATCH);
    const images = [];
    for (const item of batch) {
      try {
        images.push(await loadImage(item, sprites));
      } catch (err) {
        images.push(null);
        console.warn(`  skipped ${item.label}: ${err.message}`);
      }
    }
    const good = images.filter(Boolean);
    if (good.length) {
      const inputs = await processor(good);
      const { image_embeds } = await vision(inputs);
      const vectors = normalise(image_embeds.data, image_embeds.dims.at(-1));
      let k = 0;
      for (const img of images) embeddings.push(img ? vectors[k++] : null);
    } else {
      for (const _ of images) embeddings.push(null);
    }
    process.stdout.write(`\r  embedded ${Math.min(i + BATCH, items.length)}/${items.length}`);
  }
  const imageMs = performance.now() - t1;
  process.stdout.write("\n");

  const t2 = performance.now();
  const textInputs = tokenizer(queries, { padding: true, truncation: true });
  const { text_embeds } = await text(textInputs);
  const queryVectors = normalise(text_embeds.data, text_embeds.dims.at(-1));
  const textMs = performance.now() - t2;

  const results = queries.map((q, qi) => {
    const scored = items
      .map((item, i) => ({ item, score: embeddings[i] ? dot(queryVectors[qi], embeddings[i]) : -1 }))
      .filter((r) => r.score > -1)
      .sort((a, b) => b.score - a.score);
    return { query: q, photos: scored.filter((r) => r.item.kind === "photo").slice(0, opts.top), frames: scored.filter((r) => r.item.kind === "frame").slice(0, opts.top) };
  });

  const stats = {
    loadSeconds: loadMs / 1000,
    perImageMs: imageMs / Math.max(1, items.length),
    perQueryMs: textMs / queries.length,
    peakMemory: peakRss,
    addedMemory: peakRss - rssBefore,
  };
  console.log(
    `  ${stats.perImageMs.toFixed(0)} ms per image, ${stats.perQueryMs.toFixed(0)} ms per search, peak memory ${mb(stats.peakMemory)} (+${mb(stats.addedMemory)})`,
  );
  return { id, results, stats };
}

// ---------------------------------------------------------------- report

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function tile(r) {
  const url = pathToFileURL(r.item.file).href;
  const caption = `${esc(r.item.label)}<br><b>${r.score.toFixed(3)}</b>`;
  if (r.item.kind === "photo") {
    return `<figure><img src="${url}" loading="lazy"><figcaption>${caption}</figcaption></figure>`;
  }
  // The frame as a window onto its sprite: tiles are already photo-width.
  const { x, y, w, h } = r.item.crop;
  return `<figure><div class="frame" style="width:${w}px;height:${h}px;background-image:url('${url}');background-position:-${x}px -${y}px"></div><figcaption>${caption}</figcaption></figure>`;
}

function report(runs, counts) {
  const sections = runs[0].results.map((_, qi) => {
    const cols = runs
      .map((run) => {
        const r = run.results[qi];
        return `<div class="col"><h3>${esc(run.id)}</h3>
          <h4>Photos</h4><div class="grid">${r.photos.map(tile).join("") || "<p>none</p>"}</div>
          <h4>Video moments</h4><div class="grid">${r.frames.map(tile).join("") || "<p>none</p>"}</div></div>`;
      })
      .join("");
    return `<section><h2>“${esc(runs[0].results[qi].query)}”</h2><div class="cols">${cols}</div></section>`;
  });
  const statsRows = runs
    .map(
      (r) =>
        `<tr><td>${esc(r.id)}</td><td>${r.stats.loadSeconds.toFixed(1)} s</td><td>${r.stats.perImageMs.toFixed(0)} ms</td><td>${r.stats.perQueryMs.toFixed(0)} ms</td><td>${mb(r.stats.peakMemory)}</td><td>+${mb(r.stats.addedMemory)}</td></tr>`,
    )
    .join("");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>CLIP test</title><style>
body{font:14px -apple-system,system-ui,sans-serif;background:#111;color:#ddd;margin:24px}
table{border-collapse:collapse}td,th{border:1px solid #333;padding:4px 10px;text-align:right}td:first-child,th:first-child{text-align:left}
section{margin:32px 0;border-top:1px solid #333}.cols{display:flex;gap:24px}.col{flex:1;min-width:0}
.grid{display:flex;flex-wrap:wrap;gap:8px}figure{margin:0;width:160px}figure img{width:160px;height:160px;object-fit:cover;display:block}
.frame{background-repeat:no-repeat}figcaption{font-size:11px;color:#999;word-break:break-all}h3{font-size:13px;color:#aaa}h4{margin:8px 0 4px}
</style></head><body>
<h1>CLIP test</h1>
<p>${counts.photos} photos and ${counts.frames} video frames, searched with each model. Higher score = closer. Judge by whether the top matches are right, not by the numbers.</p>
<table><tr><th>Model</th><th>Load</th><th>Per image</th><th>Per search</th><th>Peak memory</th><th>Added by model</th></tr>${statsRows}</table>
${sections.join("\n")}
</body></html>`;
}

// ---------------------------------------------------------------- main

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.photos.length && !opts.sprites) {
    throw new Error("Nothing to test: give --photos <folder>, and/or scrub a few videos in the app first so it has sprites (try --help)");
  }
  env.cacheDir = path.join(path.dirname(new URL(import.meta.url).pathname), ".models");

  const photos = opts.photos.length ? await collectPhotos(opts.photos, opts.maxPhotos) : [];
  console.log(`Photos: ${photos.length}`);
  const frames = await collectFrames(opts.sprites, opts.maxVideos);
  const items = [...photos, ...frames];
  if (!items.length) throw new Error("No photos or sprites found in the folders given");

  const runs = [];
  for (const id of opts.models) {
    try {
      runs.push(await runModel(id, items, opts.queries, opts));
    } catch (err) {
      console.error(`\n${id} failed: ${err.message}`);
    }
  }
  if (!runs.length) throw new Error("No model ran");

  const out = path.join(path.dirname(new URL(import.meta.url).pathname), "clip-report.html");
  await writeFile(out, report(runs, { photos: photos.length, frames: frames.length }));
  clearInterval(sampler);
  console.log(`\nReport: ${out}\nOpen it with: open "${out}"`);
}

main().catch((err) => {
  clearInterval(sampler);
  console.error(err.message);
  process.exit(1);
});
