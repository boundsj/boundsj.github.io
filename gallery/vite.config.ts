import { defineConfig } from 'vite';

export default defineConfig({
  publicDir: 'runtime',
  server: { port: 5178 },
  preview: { port: 5178 },
  // Relative addresses, so the build also runs from a folder of a larger site.
  base: './',
  build: { target: 'esnext', chunkSizeWarningLimit: 4000 },
  // Shaders and the node graph rely on top-level await and modern syntax end to end.
  optimizeDeps: { include: ['three/webgpu', 'three/tsl'] },
});
