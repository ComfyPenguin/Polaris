import { vi } from "vitest";

// Only model the browser boundary. Shader output is checked in Chromium.
export function webglContext() {
  return {
    createProgram: () => ({}),
    createShader: () => ({}),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    attachShader: vi.fn(),
    deleteShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: () => true,
    useProgram: vi.fn(),
    createTexture: () => ({}),
    bindTexture: vi.fn(),
    texImage2D: vi.fn(),
    texParameteri: vi.fn(),
    getUniformLocation: () => ({}),
    viewport: vi.fn(),
    uniform2f: vi.fn(),
    uniform3f: vi.fn(),
    drawArrays: vi.fn(),
    deleteTexture: vi.fn(),
    deleteProgram: vi.fn(),
  } as unknown as WebGL2RenderingContext;
}
