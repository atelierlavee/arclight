// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/**
 * When the player's pause screen and end card may show, kept apart from the
 * player so each rule can be read, and tested, on its own.
 */

/**
 * The pause screen may show during real playback of a video in the full
 * player, with its setting on. Never in discreet mode, which is about no
 * large title on screen, nor in the mini player or while casting, when the
 * picture isn't here.
 */
export function pauseScreenAllowed(state: {
  setting: boolean;
  playing: boolean;
  isVideo: boolean;
  mini: boolean;
  discreet: boolean;
  casting: boolean;
}): boolean {
  return state.setting && state.playing && state.isVideo && !state.mini && !state.discreet && !state.casting;
}

/**
 * The end card shows in the last stretch when something is queued (the old
 * Up next moment), or once the video has ended whether or not anything is.
 * Lean-back sessions move on by themselves and the mini player has no room,
 * so neither gets it; and once closed it stays closed for that video.
 */
export function endCardVisible(state: {
  playing: boolean;
  isVideo: boolean;
  mini: boolean;
  leanBack: boolean;
  lastStretchWithQueue: boolean;
  ended: boolean;
  closed: boolean;
}): boolean {
  if (!state.playing || !state.isVideo || state.mini || state.leanBack || state.closed) return false;
  return state.lastStretchWithQueue || state.ended;
}
