// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { CLEAN, SHARPEN, SHARPNESS_STOPS, TO_SCREEN, UPSCALE, VERTEX } from "./shaders";
import type { Size } from "./when";

export type Sharpener = {
  /** Draws a frame at `output` pixels. Throws when the graphics chip refuses. */
  draw: (frame: TexImageSource, source: Size, output: Size, primaries?: string | null) => void;
  dispose: () => void;
};

type Target = { texture: WebGLTexture; framebuffer: WebGLFramebuffer; width: number; height: number };

/** Which primaries a playing video's colours are in, or null when the browser can't say. */
export function videoPrimaries(video: HTMLVideoElement): string | null {
  if (typeof VideoFrame === "undefined") return null;
  try {
    const frame = new VideoFrame(video);
    const { primaries } = frame.colorSpace;
    frame.close();
    return primaries ?? null;
  } catch {
    return null;
  }
}

/** The sharpening renderer on a canvas, or null where WebGL 2 isn't there. */
export function createSharpener(canvas: HTMLCanvasElement): Sharpener | null {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false });
  if (!gl) return null;

  const shaders: WebGLShader[] = [];
  const programs: WebGLProgram[] = [];
  const textures: WebGLTexture[] = [];
  const framebuffers: WebGLFramebuffer[] = [];

  function dispose() {
    shaders.forEach((shader) => gl!.deleteShader(shader));
    programs.forEach((program) => gl!.deleteProgram(program));
    textures.forEach((texture) => gl!.deleteTexture(texture));
    framebuffers.forEach((framebuffer) => gl!.deleteFramebuffer(framebuffer));
  }

  function program(fragment: string): WebGLProgram {
    const made = gl!.createProgram();
    programs.push(made);
    for (const [type, text] of [[gl!.VERTEX_SHADER, VERTEX], [gl!.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl!.createShader(type);
      if (!shader) throw new Error("no shader");
      shaders.push(shader);
      gl!.shaderSource(shader, text);
      gl!.compileShader(shader);
      gl!.attachShader(made, shader);
    }
    gl!.linkProgram(made);
    if (!gl!.getProgramParameter(made, gl!.LINK_STATUS)) {
      throw new Error(gl!.getProgramInfoLog(made) || shaders.map((s) => gl!.getShaderInfoLog(s)).join("") || "link failed");
    }
    return made;
  }

  function texture(): WebGLTexture {
    const made = gl!.createTexture();
    textures.push(made);
    gl!.bindTexture(gl!.TEXTURE_2D, made);
    // Every pass reads whole pixels itself; nothing is left to filtering.
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MIN_FILTER, gl!.NEAREST);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MAG_FILTER, gl!.NEAREST);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_S, gl!.CLAMP_TO_EDGE);
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_T, gl!.CLAMP_TO_EDGE);
    return made;
  }

  function target(): Target {
    const made = { texture: texture(), framebuffer: gl!.createFramebuffer(), width: 0, height: 0 };
    framebuffers.push(made.framebuffer);
    return made;
  }

  function resize(to: Target, { width, height }: Size) {
    if (to.width === width && to.height === height) return;
    to.width = width;
    to.height = height;
    gl!.bindTexture(gl!.TEXTURE_2D, to.texture);
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA8, width, height, 0, gl!.RGBA, gl!.UNSIGNED_BYTE, null);
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, to.framebuffer);
    gl!.framebufferTexture2D(gl!.FRAMEBUFFER, gl!.COLOR_ATTACHMENT0, gl!.TEXTURE_2D, to.texture, 0);
  }

  try {
    const clean = program(CLEAN);
    const upscale = program(UPSCALE);
    const sharpen = program(SHARPEN);
    const outputSize = gl.getUniformLocation(upscale, "outputSize");
    const sharpness = gl.getUniformLocation(sharpen, "sharpness");
    const primariesAt = gl.getUniformLocation(sharpen, "primaries");
    const convertAt = gl.getUniformLocation(sharpen, "convert");
    const input = texture();
    const cleaned = target();
    const enlarged = target();

    const pass = (use: WebGLProgram, from: WebGLTexture, to: Target | null, { width, height }: Size) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, to?.framebuffer ?? null);
      gl.viewport(0, 0, width, height);
      gl.useProgram(use);
      gl.bindTexture(gl.TEXTURE_2D, from);
    };

    return {
      draw(frame, source, output, primaries) {
        if (gl.isContextLost()) throw new Error("context lost");
        if (canvas.width !== output.width || canvas.height !== output.height) {
          canvas.width = output.width;
          canvas.height = output.height;
        }
        resize(cleaned, source);
        resize(enlarged, output);

        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.bindTexture(gl.TEXTURE_2D, input);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);

        pass(clean, input, cleaned, source);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        pass(upscale, cleaned.texture, enlarged, output);
        gl.uniform2f(outputSize, output.width, output.height);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        pass(sharpen, enlarged.texture, null, output);
        gl.uniform1f(sharpness, 2 ** -SHARPNESS_STOPS);
        const matrix = primaries ? TO_SCREEN[primaries] : undefined;
        gl.uniform1i(convertAt, matrix ? 1 : 0);
        if (matrix) gl.uniformMatrix3fv(primariesAt, false, matrix);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      },
      dispose,
    };
  } catch (error) {
    console.warn("sharpen: could not start:", error);
    dispose();
    return null;
  }
}
