# Visual search, Step 0: the CLIP test

Before building visual search into Arc Light, this checks two things on your own Mac, with
your own library:

1. **Does it find what you describe?** It runs your searches over a sample of your photos
   and over moments in your videos.
2. **Is it light enough?** It measures memory and speed.

It's a throwaway check, not part of the app. Everything stays on the Mac. The only thing
downloaded is each model, once (about 150 MB each), into `.models/` in this folder.

## Run it

```sh
cd scripts/clip-test
npm install
# a few searches of your own; leave out --q to use the built-in ten
node clip-test.mjs --photos "/path/to/your/photo albums" \
  --q "in the shower" --q "on a couch" --q "black lingerie" --q "cum on face"
open clip-report.html
```

- **Photos:** point `--photos` at the folder holding your albums. It takes 200 photos spread
  across all of them. Repeat `--photos` to add more folders.
- **Video moments:** come from the seek-bar thumbnails the Mac app has already made
  (`~/Library/Application Support/Arc Light/app-data/scrub-sprites`). Those only exist for
  videos you've scrubbed, so scrub through about 20 videos in the app first.
- **Models:** by default it compares two standard CLIP models, `clip-vit-base-patch32` (the
  smaller) and `clip-vit-base-patch16` (sharper, a little slower). Add any other CLIP model
  on Hugging Face that has ONNX weights with `--model <id>`.
- `node clip-test.mjs --help` lists every option.

Close Ask and stop any video while it runs, so the memory figures are clean. Keep Activity
Monitor open on Memory Pressure.

## Reading the report

For each search there's one column per model. Each column shows the best-matching photos,
then the best-matching video moments, labelled with the video's sprite id and the time.

The table at the top gives:
- **Per image:** time to process one picture.
- **Peak memory / Added by model:** what the model costs while it works.

Judge by your eyes: are the top few right? The scores only compare results within one
search.

**What to tell me:**
- which model did better, or whether neither did well enough;
- which kinds of search worked: places, clothing, positions, acts;
- whether the video moments are clear enough at that small size;
- peak memory, and whether memory pressure stayed green.

That decides whether we build it, with which model, and whether video moments need
larger frames.
