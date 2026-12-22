# Plan: position chapters, learned from your ThePornDB chapters

**Status:** planned (2026-12-22), not built. To be built and tuned on the Mac,
against the real library. Builds on scene reading (`library/sceneReading.ts`,
see "Scene reading" in [ARCHITECTURE.md](ARCHITECTURE.md)).

## Why

Scene reading names chapters after **places** (Bedroom, Shower, Pool…) because
the image model is reliable on rooms but poor at telling sex positions apart
from a text description. Positions are what you actually want in chapters.

The library already holds labelled examples: videos with ThePornDB chapters
(`media_item_markers`: "Missionary 6:00–11:30") whose frames are in the
visual index (`video_frame_embeddings`, one CLIP vector per distinct moment,
roughly every 10–25 s). Comparing **picture to picture** is far stronger than
picture to words, so positions are recognised by nearest neighbours among
those labelled frames.

**No model is trained.** No neural network training, no GPU, no new download.
It is a vote among the most similar stored frames, using the HNSW index
visual search already has. Light: a fraction of a second per video, a few MB.

## How it works

### 1. Examples
For every video with ThePornDB markers, label each of its frames with the
marker it falls in.

- Merge spellings with the same key the web app uses for colours
  (`markerKey` in `apps/web/src/lib/markerApi.ts`: lowercase, letters and
  digits only), and a small alias list for common variants (e.g. "doggy",
  "doggystyle", "doggy style" → Doggy). Display the most common spelling.
- Skip frames within ~10 s of a marker's start or end (cuts are rarely exact).
- A marker with no end runs to the next marker (same rule as `layoutMarkers`).
- Drop positions with fewer than ~40 example frames from at least ~5 videos.

### 2. Self-check (decides which positions may be used)
Hold out ~20% of the chaptered videos (by video, never by frame: frames of
one video look alike and would inflate the score), predict their frames from
the rest, and score **per position** (precision: when it says Missionary, how
often is it Missionary).

- Only positions with precision ≥ ~0.7 **and** enough held-out support are
  "recognised". Others are never named.
- Store the result: positions, precision, example counts, when checked.
- Re-run weekly, or when the number of chaptered videos grows by ~10%.

### 3. Reading a video (only videos without ThePornDB markers)
For each frame of the video:

1. Find the k ≈ 20 most similar **example** frames (pgvector `<=>`, same
   `IMAGE_MODEL`), excluding frames from the same video.
2. Weighted vote by similarity. The frame takes a position only if it is
   recognised and wins clearly (e.g. ≥ 60% of the vote weight). Otherwise
   "unsure".
3. Smooth: a single frame that disagrees with both neighbours takes theirs
   (a camera cut-away must not make a 15-second chapter).
4. Merge runs of the same position into chapters; fold runs shorter than
   ~30 s into their neighbour.

### 4. Fitting with place chapters
Positions come first; scene reading's place names fill gaps where no position
is recognised (an intro on the sofa stays "Sofa"); otherwise "Part N".
ThePornDB chapters are never touched.

Simplest fit: run the position pass over the frames, then, inside any "unsure"
stretch, use scene reading's existing cut and place naming for that stretch.

### 5. Where it shows (nothing new in the UI)
Stored in `video_readings.chapters` like place chapters, so `/markers`
(`source: "read"`), the chapter row, `[`/`]`, seek-bar names, chapter colours
(`markerColor`) and chapter favourites / Best bits all work unchanged.

Add to **Settings › Library** (or the AI section): "Recognises 4 positions
from 230 chaptered videos" with each position's hit rate, and nothing at all
when too few videos have chapters.

### 6. Staying current
- When the recognised set or its examples change, re-read the chapters of
  videos that were read with the old set (store a `positionsKey` next to
  `framesKey` in `video_readings`). It is all stored data, so it is quick.
- New ThePornDB chapters on a video replace its read chapters as today.

## Where the code goes
- `library/positionChapters.ts`: examples, self-check, per-video reading
  (pure functions for the vote, smoothing and run-merging, so they are unit
  testable with synthetic vectors like `sceneReading.test.ts`).
- `library/sceneReading.ts`: call it during the chapter step; keep place
  naming for unsure stretches.
- Schema: a small table for the self-check result (position, precision,
  examples, checkedAt), and `positions_key` on `video_readings`. Left out of
  backups like the other reading tables.
- Settings: a read-only line showing what is recognised.
- Guide (`GuidePage.tsx` "Chapters"), README Watching line, ARCHITECTURE
  "Scene reading".

## Tests
- Vote, smoothing and run merging on synthetic axis vectors.
- Spellings merge; edge frames skipped; rare positions dropped.
- Self-check holds out by video and drops a position the fake vectors can't
  separate.
- End to end with the real DB: chaptered videos as examples → an unchaptered
  video gets position names; ThePornDB chapters still win; a position below
  the bar is never shown.

## Tuning on the Mac (the part that needs the real library)
1. Count videos with ThePornDB markers and frames indexed. Under ~30, say so
   in Settings and do nothing yet.
2. Run the self-check and look at the per-position numbers before showing
   anything. Try k (10/20/30) and the vote margin.
3. Spot-check ~10 videos by eye against what's on screen.
4. If close pairs keep mixing (cowgirl vs reverse cowgirl), leave them
   unrecognised rather than merging names.

If precision is poor across the board, the fallback is the adult-tuned CLIP
model compared in the original visual search plan (`AI_IMAGE_MODEL`), which
re-indexes the library. Try that only after the neighbour vote is tuned.
