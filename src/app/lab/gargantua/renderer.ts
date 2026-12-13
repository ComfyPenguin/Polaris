import { fragment } from "./shader";

export type View = { angle: number; zoom: number; paused: boolean };

export function renderSize(
  width: number,
  height: number,
  dpr: number,
  quality: number,
): [number, number] {
  const scale = Math.min(dpr, 2, Math.sqrt(2100000 / (width * height))) * quality;
  return [Math.max(1, Math.floor(width * scale)), Math.max(1, Math.floor(height * scale))];
}

// Pixel cost scales with area. Cut both dimensions together on slow GPUs,
// then recover gradually once there is enough headroom.
export function adaptQuality(quality: number, frameMs: number) {
  if (frameMs > 42) return Math.max(0.5, quality * Math.sqrt(1000 / (30 * frameMs)));
  if (frameMs < 26) return Math.min(1, quality + 0.05);
  return quality;
}

// Keep a fixed cadence across refresh rates without accumulating missed frames.
export function nextFrameTime(now: number, scheduled: number) {
  const interval = 1000 / 30;
  return (now - scheduled >= interval ? now : scheduled) + interval;
}

function createPipeline(gl: WebGL2RenderingContext) {
  const program = gl.createProgram()!;
  function compile(type: number, source: string) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  compile(
    gl.VERTEX_SHADER,
    `#version 300 es
void main(){
  vec2 uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(uv * 2. - 1., 0., 1.);
}`,
  );
  compile(gl.FRAGMENT_SHADER, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const error = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(error ?? "WebGL program unavailable");
  }
  gl.useProgram(program);
  // One repeating noise table for turbulent gas and background dust.
  const noise = new Uint8Array(256 * 256);
  let seed = 31;
  for (let i = 0; i < noise.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    noise[i] = seed >>> 24;
  }
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 256, 256, 0, gl.RED, gl.UNSIGNED_BYTE, noise);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  return { texture, program };
}

export function mount(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    powerPreference: "low-power",
  });
  if (!context) throw new Error("WebGL2 unavailable");
  const gl = context;
  const { texture, program } = createPipeline(gl);
  const resolution = gl.getUniformLocation(program, "resolution");
  const params = gl.getUniformLocation(program, "params");
  let view: View;
  let quality = 1;
  let time = 0;
  let frame = 0;
  let previous = 0;
  let scheduled = 0;
  let elapsed = 0;
  let count = 0;

  function resize() {
    const [w, h] = renderSize(
      canvas.clientWidth,
      canvas.clientHeight,
      window.devicePixelRatio,
      view.paused ? 1 : quality,
    );
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
    gl.uniform2f(resolution, w, h);
  }

  function draw(now: number) {
    if (document.hidden) return;
    const delta = previous ? now - previous : 0;
    previous = now;
    if (!view.paused) {
      frame = requestAnimationFrame(draw);
      time += Math.min(80, Math.max(0, delta)) / 1000;
      elapsed += Math.max(0, delta);
      if (++count >= 24 || elapsed >= 500) {
        const next = adaptQuality(quality, elapsed / count);
        if (next !== quality) {
          quality = next;
          resize();
          scheduled = now;
        }
        elapsed = count = 0;
      }
      if (now + 0.5 < scheduled) return;
      scheduled = nextFrameTime(now, scheduled);
    }
    gl.uniform3f(params, time, (view.angle * Math.PI) / 180, view.zoom / 100);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function refresh() {
    cancelAnimationFrame(frame);
    previous = 0;
    scheduled = performance.now();
    resize();
    draw(scheduled);
  }
  const observer = new ResizeObserver(refresh);
  observer.observe(canvas);
  document.addEventListener("visibilitychange", refresh);
  return {
    render(next: View) {
      view = next;
      refresh();
    },
    dispose() {
      cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener("visibilitychange", refresh);
      gl.deleteTexture(texture);
      gl.deleteProgram(program);
    },
  };
}
