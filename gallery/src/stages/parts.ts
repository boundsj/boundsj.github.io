import { Object3D, Vector3 } from 'three/webgpu';
import { EXPLODE, explodeAmount } from '../data/explode';

/** The named nodes of the models in a stage, and how they move when the machine is opened. */
export class Parts {
  private readonly nodes = new Map<string, { node: Object3D; home: Vector3 }>();
  /** stands in for nodes of a model that could not be loaded */
  private readonly nothing = new Object3D();

  /** Registers the direct children of a loaded model. Positions stay in the model's millimetres. */
  add(model: Object3D): void {
    for (const node of model.children) this.nodes.set(node.name, { node, home: node.position.clone() });
  }

  get(name: string): Object3D {
    return this.nodes.get(name)?.node ?? this.nothing;
  }

  has(name: string): boolean {
    return this.nodes.has(name);
  }

  show(names: readonly string[], visible: boolean): void {
    for (const n of names) {
      const p = this.nodes.get(n);
      if (p) p.node.visible = visible;
    }
  }

  /** Places every part for a value of the cue `lift`, plus an optional extra offset in mm. */
  explode(lift: number): void {
    for (const [name, p] of this.nodes) {
      const e = EXPLODE[name];
      if (!e) continue;
      const k = explodeAmount(name, lift);
      p.node.position.set(p.home.x + e.to[0] * k, p.home.y + e.to[1] * k, p.home.z + e.to[2] * k);
    }
  }
}
