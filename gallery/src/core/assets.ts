import { DataTexture, Group, LoadingManager, SRGBColorSpace, type Texture, TextureLoader, NoColorSpace } from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const missing = (name: string): void => console.error(`Could not load ${name}. Its place in the picture stays empty.`);

/**
 * Loads and caches models and textures, and reports overall progress to the title screen. A file that
 * cannot be loaded leaves a hole in the picture instead of stopping the app; the console names it.
 */
export class Assets {
  private readonly manager = new LoadingManager();
  private readonly gltf = new GLTFLoader(this.manager).setMeshoptDecoder(MeshoptDecoder);
  private readonly tex = new TextureLoader(this.manager);
  private readonly models = new Map<string, Promise<Group>>();
  onProgress: (loaded: number, total: number) => void = () => {};

  constructor() {
    this.manager.onProgress = (_url, loaded, total) => this.onProgress(loaded, total);
  }

  /** Path is relative to runtime/models, without extension. */
  model(name: string): Promise<Group> {
    let p = this.models.get(name);
    if (!p) {
      p = this.gltf.loadAsync(`models/${name}.glb`).then((g) => g.scene, () => {
        missing(name);
        return new Group();
      });
      this.models.set(name, p);
    }
    return p;
  }

  async texture(path: string, color = false): Promise<Texture> {
    const t = await this.tex.loadAsync(`textures/${path}`).catch(() => {
      missing(path);
      const black = new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
      black.needsUpdate = true;
      return black;
    });
    t.colorSpace = color ? SRGBColorSpace : NoColorSpace;
    t.anisotropy = 16;
    return t;
  }
}
