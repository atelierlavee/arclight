// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

/**
 * Sharpen's three steps, each a full-frame pass:
 *
 * 1. clean: evens out the faint 8×8 grid that heavy compression leaves, so
 *    the steps after it don't sharpen the grid too;
 * 2. upscale: enlarges along edges instead of across them;
 * 3. sharpen: contrast between neighbours, held back where it would ring.
 *
 * Steps 2 and 3 are adapted from AMD FidelityFX Super Resolution 1.0 (EASU
 * and RCAS), Copyright (c) 2021 Advanced Micro Devices, Inc., MIT License.
 * The licence is in NOTICE.
 */

/**
 * How strong the last step is, as FSR counts it: 0 is the most, and each
 * whole step up halves it. The one number to change if it looks too much or
 * too little.
 */
export const SHARPNESS_STOPS = 0.3;

/**
 * Older standard-definition video means slightly different things by red,
 * green and blue. The browser allows for that when it shows the <video>, but
 * not when it hands over a frame, so the last step does it instead; without
 * it, turning Sharpen on would shift every colour a little. By the name the
 * browser gives the video's primaries, column by column.
 */
export const TO_SCREEN: Record<string, number[]> = {
  smpte170m: [0.9395, 0.0178, -0.0016, 0.0502, 0.9658, -0.0044, 0.0103, 0.0164, 1.006],
  bt470bg: [1.044, 0, 0, -0.044, 1, 0.0118, 0, 0, 0.9882],
};

export const VERTEX = `#version 300 es
void main() {
  // One triangle that covers the frame.
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const HEAD = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D source;
out vec4 color;
vec3 at(ivec2 p) {
  return texelFetch(source, clamp(p, ivec2(0), textureSize(source, 0) - 1), 0).rgb;
}
`;

export const CLEAN = `${HEAD}
// How far apart the two sides of a block's edge may be and still be the
// codec's doing rather than the picture's.
const float STEP = 0.07;
const float FLAT = 0.03;

float gap(vec3 a, vec3 b) {
  vec3 d = abs(a - b);
  return max(d.r, max(d.g, d.b));
}

// c is this pixel, on a block's edge; across is the pixel over it, and the
// other two are one further in on either side.
vec3 mend(vec3 c, vec3 inner, vec3 across, vec3 beyond) {
  float edge = gap(c, across);
  if (edge > STEP || gap(c, inner) > FLAT || gap(across, beyond) > FLAT) return c;
  return mix(c, across, 0.33 * (1.0 - edge / STEP));
}

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 c = at(p);
  int column = p.x & 7;
  // Blocks are counted from the top, and this frame is drawn from the bottom.
  int row = (textureSize(source, 0).y - 1 - p.y) & 7;
  vec3 result = c;
  if (column == 0) result = mend(result, at(p + ivec2(1, 0)), at(p - ivec2(1, 0)), at(p - ivec2(2, 0)));
  if (column == 7) result = mend(result, at(p - ivec2(1, 0)), at(p + ivec2(1, 0)), at(p + ivec2(2, 0)));
  if (row == 0) result = mend(result, at(p - ivec2(0, 1)), at(p + ivec2(0, 1)), at(p + ivec2(0, 2)));
  if (row == 7) result = mend(result, at(p + ivec2(0, 1)), at(p - ivec2(0, 1)), at(p - ivec2(0, 2)));
  color = vec4(result, 1.0);
}`;

export const UPSCALE = `${HEAD}
uniform vec2 outputSize;

float luma(vec3 c) { return c.b * 0.5 + (c.r * 0.5 + c.g); }

void tap(inout vec3 sum, inout float weight, vec2 off, vec2 dir, vec2 len, float lobe, float clip, vec3 c) {
  vec2 v = vec2(dot(off, dir), dot(off, vec2(-dir.y, dir.x))) * len;
  float d2 = min(dot(v, v), clip);
  float wB = 2.0 / 5.0 * d2 - 1.0;
  float wA = lobe * d2 - 1.0;
  wB *= wB;
  wA *= wA;
  wB = 25.0 / 16.0 * wB - (25.0 / 16.0 - 1.0);
  float w = wB * wA;
  sum += c * w;
  weight += w;
}

// Adds one corner's edge direction and strength: a above, b left, c the
// corner itself, d right, e below.
void look(inout vec2 dir, inout float len, float w, float a, float b, float c, float d, float e) {
  float dirX = d - b;
  float lenX = clamp(abs(dirX) / max(max(abs(d - c), abs(c - b)), 1e-5), 0.0, 1.0);
  float dirY = e - a;
  float lenY = clamp(abs(dirY) / max(max(abs(e - c), abs(c - a)), 1e-5), 0.0, 1.0);
  dir += vec2(dirX, dirY) * w;
  len += (lenX * lenX + lenY * lenY) * w;
}

void main() {
  vec2 scale = vec2(textureSize(source, 0)) / outputSize;
  vec2 pp = gl_FragCoord.xy * scale - 0.5;
  ivec2 fp = ivec2(floor(pp));
  pp -= vec2(fp);

  //    b c
  //  e f g h
  //  i j k l
  //    n o
  vec3 b = at(fp + ivec2(0, -1)), c = at(fp + ivec2(1, -1));
  vec3 e = at(fp + ivec2(-1, 0)), f = at(fp), g = at(fp + ivec2(1, 0)), h = at(fp + ivec2(2, 0));
  vec3 i = at(fp + ivec2(-1, 1)), j = at(fp + ivec2(0, 1)), k = at(fp + ivec2(1, 1)), l = at(fp + ivec2(2, 1));
  vec3 n = at(fp + ivec2(0, 2)), o = at(fp + ivec2(1, 2));
  float bL = luma(b), cL = luma(c), eL = luma(e), fL = luma(f), gL = luma(g), hL = luma(h);
  float iL = luma(i), jL = luma(j), kL = luma(k), lL = luma(l), nL = luma(n), oL = luma(o);

  vec2 dir = vec2(0.0);
  float len = 0.0;
  look(dir, len, (1.0 - pp.x) * (1.0 - pp.y), bL, eL, fL, gL, jL);
  look(dir, len, pp.x * (1.0 - pp.y), cL, fL, gL, hL, kL);
  look(dir, len, (1.0 - pp.x) * pp.y, fL, iL, jL, kL, nL);
  look(dir, len, pp.x * pp.y, gL, jL, kL, lL, oL);

  float size = dot(dir, dir);
  dir = size < 1.0 / 32768.0 ? vec2(1.0, 0.0) : dir * inversesqrt(size);
  len *= 0.5;
  len *= len;
  float stretch = dot(dir, dir) / max(abs(dir.x), abs(dir.y));
  vec2 len2 = vec2(1.0 + (stretch - 1.0) * len, 1.0 - 0.5 * len);
  float lobe = 0.5 + ((1.0 / 4.0 - 0.04) - 0.5) * len;
  float clip = 1.0 / lobe;

  vec3 sum = vec3(0.0);
  float weight = 0.0;
  tap(sum, weight, vec2(0.0, -1.0) - pp, dir, len2, lobe, clip, b);
  tap(sum, weight, vec2(1.0, -1.0) - pp, dir, len2, lobe, clip, c);
  tap(sum, weight, vec2(-1.0, 1.0) - pp, dir, len2, lobe, clip, i);
  tap(sum, weight, vec2(0.0, 1.0) - pp, dir, len2, lobe, clip, j);
  tap(sum, weight, vec2(0.0, 0.0) - pp, dir, len2, lobe, clip, f);
  tap(sum, weight, vec2(-1.0, 0.0) - pp, dir, len2, lobe, clip, e);
  tap(sum, weight, vec2(1.0, 1.0) - pp, dir, len2, lobe, clip, k);
  tap(sum, weight, vec2(2.0, 1.0) - pp, dir, len2, lobe, clip, l);
  tap(sum, weight, vec2(2.0, 0.0) - pp, dir, len2, lobe, clip, h);
  tap(sum, weight, vec2(1.0, 0.0) - pp, dir, len2, lobe, clip, g);
  tap(sum, weight, vec2(1.0, 2.0) - pp, dir, len2, lobe, clip, o);
  tap(sum, weight, vec2(0.0, 2.0) - pp, dir, len2, lobe, clip, n);

  // Never brighter or darker than the four around it, so edges don't ring.
  vec3 low = min(min(f, g), min(j, k));
  vec3 high = max(max(f, g), max(j, k));
  color = vec4(clamp(sum / weight, low, high), 1.0);
}`;

export const SHARPEN = `${HEAD}
uniform float sharpness;
uniform mat3 primaries;
uniform bool convert;
const float LIMIT = 0.25 - 1.0 / 16.0;

float luma(vec3 c) { return c.b * 0.5 + (c.r * 0.5 + c.g); }

vec3 decode(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 encode(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 b = at(p + ivec2(0, -1)), d = at(p + ivec2(-1, 0)), e = at(p);
  vec3 f = at(p + ivec2(1, 0)), h = at(p + ivec2(0, 1));

  // A pixel unlike all its neighbours is probably noise: sharpen it less.
  float bL = luma(b), dL = luma(d), eL = luma(e), fL = luma(f), hL = luma(h);
  float range = max(max(max(bL, dL), eL), max(fL, hL)) - min(min(min(bL, dL), eL), min(fL, hL));
  float noise = clamp(abs(0.25 * (bL + dL + fL + hL) - eL) / max(range, 1e-5), 0.0, 1.0);

  vec3 low = min(min(b, d), min(f, h));
  vec3 high = max(max(b, d), max(f, h));
  // As much as can be added before a channel would leave black or white.
  vec3 hitLow = min(low, e) / max(4.0 * high, vec3(1e-5));
  vec3 hitHigh = (1.0 - max(high, e)) / min(4.0 * low - 4.0, vec3(-1e-5));
  vec3 lobes = max(-hitLow, hitHigh);
  float lobe = max(-LIMIT, min(max(lobes.r, max(lobes.g, lobes.b)), 0.0)) * sharpness * (1.0 - 0.5 * noise);
  vec3 result = clamp((lobe * (b + d + h + f) + e) / (4.0 * lobe + 1.0), 0.0, 1.0);
  color = vec4(convert ? encode(clamp(primaries * decode(result), 0.0, 1.0)) : result, 1.0);
}`;
