# Plan: position chapters, learned from your ThePornDB chapters

**Status:** built (2026-12-23), in `library/positionChapters.ts`; see
"Position chapters" in [ARCHITECTURE.md](ARCHITECTURE.md). Planned
2026-12-22, revised 2026-12-23 after checking it against the real library.
Still to do on the Mac: the tuning steps at the end, once the chaptered
videos are indexed. Builds on scene
reading (`library/sceneReading.ts`, see "Scene reading" in
[ARCHITECTURE.md](ARCHITECTURE.md)).

## Why

Scene reading names chapters after **places** (Bedroom, Shower, Pool…) because
the image model is reliable on rooms but poor at telling sex positions apart
from a text description. Positions are what you actually want in chapters.
**Room names go:** once this is built, chapters are named by position or not
at all (see step 4).

The library already holds labelled examples: videos with ThePornDB chapters
(`media_item_markers`: "Missionary 6:00–11:30") whose frames are in the
visual index (`video_frame_embeddings`, one CLIP vector per distinct moment).
Comparing **picture to picture** is far stronger than picture to words, so
positions are recognised by nearest neighbours among those labelled frames.

**No model is trained.** No neural network training, no GPU, no new download.
It is a vote among the most similar labelled frames. Light: a fraction of a
second per video, a few MB.

## What the library holds (checked 2026-12-23)

- **47 videos with ThePornDB chapters**, out of 4,376 items; 571 chapters.
- **265 of the 571 chapters (46%) have no end time.**
- **0 frames indexed** at the time of checking: the image model's download
  had been cut short and every load failed. Fixed in `ai/clip.ts` (a damaged
  model is deleted and downloaded again); indexing starts from there.
- Most common names: Blowjob 74, Pussy Licking 40, Missionary 39, Reverse
  Cowgirl 37, Facial 35, Doggystyle 34, Cowgirl 25, Riding 21, Sex 16,
  Deep Throat 15, Ass Licking 15, Anal 14, Pussy Fingering 13, Face Fuck 13,
  Side Fuck 12, Spoon 9, Standing Doggystyle 9, Prone Bone 9,
  Doggystyle - Standing 8, Ballerina 8, Spooning 7.
- Frames are scrub-sprite tiles, **160 px wide, at most 100 per video**, so
  about 20–25 s apart in a typical scene.

What follows is shaped by these numbers. Re-count before building.

## How it works

### 0. Index the chaptered videos first
The visual index works through the library only while the Mac is plugged in
and idle, which takes evenings. Put videos with ThePornDB chapters at the front
of its queue (`ai/imageQueue.ts`), so the 47 examples are ready after one
evening and the self-check can run long before the whole library is indexed.

### 1. Examples
For every video with ThePornDB markers, label each of its frames with the
marker it falls in.

- **Names.** Start from `markerKey` (lowercase, letters and digits only; the
  web app's colour key in `apps/web/src/lib/markerApi.ts`, copied to the
  server rather than imported). Then:
  - **Word order and separators don't matter:** compare the sorted set of
    words, so "Standing Doggystyle" and "Doggystyle - Standing" are one.
  - **An alias list** for real variants: Spoon / Spooning, Doggy / Doggystyle /
    Doggy Style, Riding → Cowgirl, and so on. Display the most common spelling.
  - **A list of allowed names.** Only body positions are learned (Missionary,
    Cowgirl, Reverse Cowgirl, Doggystyle, Standing Doggystyle, Spoon, Prone
    Bone, Side Fuck, Ballerina, 69…). Acts that happen *within* a position
    (Blowjob, Facial, Deep Throat, Anal, Pussy Licking, Fingering, Face Fuck,
    Handjob) and vague ones ("Sex") are not used as labels: they overlap the
    positions and would teach the vote two answers for the same picture. Their
    frames are left out of the examples rather than counted as anything.
- **Edges.** Skip frames within ~5 s of a marker's start or end (cuts are
  rarely exact). Not ~10 s: with frames ~20–25 s apart, 10 s each side drops
  about half the frames of a short chapter.
- **Markers with no end.** Run to the next marker (same rule as
  `layoutMarkers`), but **cap at the median length of that position's ended
  markers** (or 5 minutes when there are too few). Without the cap, the last
  marker of a video swallows the outro and credits, and 46% of markers have no
  end.
- Drop positions with fewer than ~40 example frames from at least ~5 videos.

### 2. Self-check (decides which positions may be used)
**Leave one video out:** predict each chaptered video's frames from all the
others, and score **per position** (precision: when it says Missionary, how
often is it Missionary). Always by video, never by frame: frames of one video
look alike and would inflate the score. With only ~47 videos, a 20% hold-out
would test about 9, too few for any per-position number to mean anything;
leaving one out at a time is cheap at this size (step 3's in-memory search).

- **Also group by studio.** Same-studio videos share lighting, sets and camera
  work, so "held out by video" can still flatter the score. Report precision
  with each video's whole studio left out as well, and judge by the lower of
  the two.
- Only positions with precision ≥ ~0.7 **and** enough held-out support are
  "recognised". Others are never named.
- Store the result: positions, precision, example counts, when checked.
- Re-run weekly, or when the number of chaptered videos grows by ~10%.

### 3. Reading a video (only videos without ThePornDB markers)
**Search the examples in memory, not with the HNSW index.** Labelled frames
are about 1% of all frames. pgvector's HNSW finds the nearest ~40 frames of
the whole table first and filters afterwards, so a "labelled frames only, not
this video" filter would leave almost nothing to vote with (iterative scans in
pgvector 0.8 help, but not at 1%). There are at most ~4,700 labelled frames
(47 × 100) of 512 numbers: load them once, as one array, and compare every
frame against all of them. That is a few milliseconds per video and makes the
leave-one-out self-check cheap too.

For each frame of the video:

1. Take the k ≈ 20 most similar **example** frames (same `IMAGE_MODEL`),
   excluding frames from the same video.
2. Weighted vote by similarity. The frame takes a position only if it is
   recognised and wins clearly (e.g. ≥ 60% of the vote weight). Otherwise
   "unsure".
3. Smooth: a single frame that disagrees with both neighbours takes theirs
   (a camera cut-away must not make a 20-second chapter).
4. Merge runs of the same position into chapters; fold runs shorter than
   ~30 s into their neighbour.

### 4. No room names
Chapters are named by **position only**. Scene reading stops naming chapters
after places (Bedroom, Shower, Pool…): `SCENE_LABELS`, the place vectors in
`scene_label_vectors` and the naming step are removed, and existing readings
are re-read so no room name is left in any video.

- Where a position is recognised, the chapter is that position.
- Where nothing is recognised, scene reading's existing cut (from changes in
  the picture) still splits the stretch, but the pieces get **no name**, which
  the app already shows as "Part N". No guess is better than a wrong one.
- ThePornDB chapters are never touched.
- Before this is built, scene reading keeps its place names, so videos are
  not left without chapters in the meantime. They are removed in the same
  change that adds positions.

### 5. Where it shows (nothing new in the UI)
Stored in `video_readings.chapters` as read chapters are today, so `/markers`
(`source: "read"`), the chapter row, `[`/`]`, seek-bar names, chapter colours
(`markerColor`) and chapter favourites / Best bits all work unchanged.

Add to **Settings › Library** (or the AI section): "Recognises 4 positions
from 47 chaptered videos" with each position's hit rate, and nothing at all
when too few videos have chapters or frames.

### 6. Staying current
- When the recognised set or its examples change, re-read the chapters of
  videos that were read with the old set (store a `positionsKey` next to
  `framesKey` in `video_readings`). It is all stored data, so it is quick.
- New ThePornDB chapters on a video replace its read chapters as today.

## Where the code goes
- `library/positionChapters.ts`: names (key, word-order merge, aliases,
  allowed list), examples, the in-memory neighbour search, self-check,
  per-video reading. Pure functions for the vote, smoothing and run-merging,
  so they are unit testable with synthetic vectors like `sceneReading.test.ts`.
- `ai/imageQueue.ts`: chaptered videos first.
- `library/sceneReading.ts`: call it during the chapter step; remove the
  place naming (`SCENE_LABELS`, label vectors); unsure stretches keep the cut
  and stay unnamed. Bump what `framesKey` covers so every stored reading is
  redone without room names.
- Migration: drop `scene_label_vectors`.
- Schema: a small table for the self-check result (position, precision by
  video and by studio, examples, checkedAt), and `positions_key` on
  `video_readings`. Left out of backups like the other reading tables.
- Settings: a read-only line showing what is recognised.
- Guide (`GuidePage.tsx` "Chapters"), README Watching line ("cut and named
  from the picture" → named by position), ARCHITECTURE "Scene reading": say
  positions, not places.

## Tests
- Vote, smoothing and run merging on synthetic axis vectors.
- Names: word order merges, aliases merge, acts and "Sex" are not labels.
- Examples: edge frames skipped; an endless marker is capped; rare positions
  dropped.
- Self-check leaves out by video and by studio, and drops a position the fake
  vectors can't separate.
- The in-memory search never returns frames of the video being read.
- Queue: chaptered videos are indexed before the rest.
- End to end with the real DB: chaptered videos as examples → an unchaptered
  video gets position names; ThePornDB chapters still win; a position below
  the bar is never shown.
- No room name appears in any read chapter; an unsure stretch is "Part N";
  old readings with room names are redone.

## Tuning on the Mac (the part that needs the real library)
1. Count videos with ThePornDB markers **and frames indexed**. Under ~30, say
   so in Settings and do nothing yet.
2. **First, check that 160 px frames can tell positions apart at all.** It is
   the biggest risk: run the self-check once with defaults and look at the
   best-separated pair (Missionary vs Doggystyle). If even that is poor,
   sharper frames are needed before any tuning (grab larger frames for the
   index, or the adult-tuned model below), not a different k.
3. Run the self-check and look at the per-position numbers, by video and by
   studio, before showing anything. Try k (10/20/30) and the vote margin.
4. Spot-check ~10 videos by eye against what's on screen.
5. If close pairs keep mixing (cowgirl vs reverse cowgirl), leave them
   unrecognised rather than merging names.

If precision is poor across the board, the fallback is the adult-tuned CLIP
model compared in the original visual search plan (`AI_IMAGE_MODEL`), which
re-indexes the library. Try that only after the neighbour vote is tuned.
