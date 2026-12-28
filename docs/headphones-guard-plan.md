# Plan: headphones guard

**Status:** queued (2026-12-28), not started. Planned and agreed with the owner;
build only when asked.

## Context
If headphones or AirPods disconnect mid-video (Bluetooth drops, a cable is
pulled, AirPods go back in the case), the sound jumps to the speakers. For this
app that's the most embarrassing moment it can have. The guard pauses and
mutes everything the instant the audio output changes away from headphones.

## What the user sees
- **When headphones go:** whatever is playing pauses and mutes at once.
  - This covers the main player, the mini player, Channels and Moments, and preview clips. Anything that could make a sound stops.
  - A quiet toast reads "Paused: headphones disconnected".
  - The sound stays muted until you unmute yourself, so pressing play again doesn't blast through the speakers.
- **Connecting headphones does nothing,** apart from letting the next disconnect be noticed.
- **A switch:** "Pause when headphones disconnect", on by default. It sits in Settings › Disguise, with the other privacy guards.
- **Playing through speakers on purpose isn't affected.** The guard only acts when the output moves from one device to another while something is playing.

## How
- **The trigger:** `navigator.mediaDevices` fires `devicechange` whenever an audio device comes or goes. This works in the browser and in the Mac app.
- **Mac app:** precise.
  - The Electron main process ([desktop/src/main.ts](../desktop/src/main.ts)) grants the page's media-device permission through `session.setPermissionCheckHandler`, so `enumerateDevices()` returns labelled audio outputs.
  - The guard remembers the default output's `groupId` and label. On `devicechange`, if the default output changed while something was playing, it acts.
  - It can tell a disconnect from a connect, because a device that's gone isn't in the new list.
- **Browser (phone, other computers):** without that permission, devices are unlabelled, so it falls back to acting on any `devicechange` while something plays.
  - A connect pauses too. That's a harmless false alarm; a missed disconnect would not be.
  - On iPhone and iPad, AirPods removal already pauses through the system, and this adds the mute.
- **Where:**
  - A `useHeadphonesGuard()` hook mounted once in the app shell ([apps/web/src/components/AppShell.tsx](../apps/web/src/components/AppShell.tsx)).
  - It pauses and mutes every `<video>`/`<audio>` in the document, rather than wiring each player.
  - The setting is stored with the other local player preferences ([apps/web/src/lib/playerPrefs.ts](../apps/web/src/lib/playerPrefs.ts)).
  - The player's mute state is kept in sync through its existing `onVolumeChange` handling.

## Verification
- **Unit tests,** with `devicechange` and `enumerateDevices` mocked:
  - Default output changes while playing → pause, mute and toast.
  - The same while paused → nothing.
  - A connect in labelled mode → nothing.
  - Switch off → nothing.
- **In the Mac app:**
  - Play with AirPods, put them in the case → paused and muted, no sound from the speakers.
  - Unmute and play → it plays through the speakers by your own choice.
  - The same with a wired pair.
