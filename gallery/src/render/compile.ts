import type * as THREE from 'three/webgpu';

/** The part of three.js that turns materials into pipelines, the compiled form a graphics processor runs. */
interface Pipelines {
  updateForRender?(object: object): void;
  /** Given a list, it compiles in the background and adds a promise. Until then the object is left out of the picture. */
  getForRender(object: object, waiting: Promise<void>[]): unknown;
}

/**
 * Draw for the sake of the shaders alone. They then compile side by side, and not one by one when each
 * is first used: on a machine that has never seen them that makes 4 seconds out of 26.
 * Until this resolves the pictures have holes in them, so nobody should see them.
 */
export async function compileFor(renderer: THREE.WebGPURenderer, draw: () => Promise<void> | void, onProgress?: (share: number) => void): Promise<void> {
  const { _pipelines: pipelines, backend } = renderer as unknown as { _pipelines: Pipelines; backend: { device?: GPUDevice } };
  if (!backend.device) return;
  const waiting: Promise<void>[] = [];
  pipelines.updateForRender = (object) => { pipelines.getForRender(object, waiting); };
  try {
    await draw();
  } finally {
    delete pipelines.updateForRender; // and the one it inherits is back
  }
  let ready = 0;
  for (const w of waiting) void w.then(() => onProgress?.(++ready / waiting.length));
  await Promise.all(waiting);
}
