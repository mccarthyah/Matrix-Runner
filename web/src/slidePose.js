import * as THREE from 'three';

function role(name) {
  return name.toLowerCase().replace(/[^a-z]/g, '').replace(/^mixamorig/, '');
}

function opposite(name) {
  if (name.startsWith('left')) return `right${name.slice(4)}`;
  if (name.startsWith('right')) return `left${name.slice(5)}`;
  if (name.startsWith('l')) return `r${name.slice(1)}`;
  if (name.startsWith('r')) return `l${name.slice(1)}`;
  return name;
}

// Reflect the skeletal pose, not the rendered model. Rest-frame alignment
// supports arbitrary joint axes; swapping matching limbs preserves skinning.
// Source locals are restored before the mixer advances again, including joints
// that have no animation track, so the correction cannot leak into a run/jump.
export class SlidePoseReflection {
  constructor(root) {
    this.root = root;
    this.nodes = [];
    root.traverse(node => this.nodes.push(node));
    this.bones = this.nodes.filter(node => node.isBone);
    const names = new Map(this.bones.map(bone => [role(bone.name), bone]));
    this.partner = new Map(this.bones.map(bone => [bone, names.get(opposite(role(bone.name))) ?? bone]));
    root.updateWorldMatrix(true, true);
    const inverse = root.matrixWorld.clone().invert();
    this.nodeRest = new Map(this.nodes.map(node => [node, inverse.clone().multiply(node.matrixWorld)]));
    this.localRest = new Map(this.bones.map(bone => [bone, bone.matrix.clone()]));
    this.rest = new Map(this.bones.map(bone => [bone, inverse.clone().multiply(bone.matrixWorld)]));
    this.restInverse = new Map([...this.rest].map(([bone, matrix]) => [bone, matrix.clone().invert()]));
    this.reflection = new THREE.Matrix4().makeScale(-1, 1, 1);
    this.source = null;
  }

  restore() {
    if (!this.source) return;
    for (const [bone, local] of this.source) local.decompose(bone.position, bone.quaternion, bone.scale);
    this.source = null;
  }

  apply() {
    this.restore();
    this.root.updateWorldMatrix(true, true);
    const inverse = this.root.matrixWorld.clone().invert();
    const posed = new Map(this.bones.map(bone => [bone, inverse.clone().multiply(bone.matrixWorld)]));
    this.source = new Map(this.bones.map(bone => [bone, bone.matrix.clone()]));
    const desired = new Map(this.bones.map(bone => {
      const source = this.partner.get(bone);
      const matrix = this.reflection.clone().multiply(posed.get(source))
        .multiply(this.restInverse.get(source)).multiply(this.reflection).multiply(this.rest.get(bone));
      return [bone, matrix];
    }));
    const globals = new Map([[this.root, new THREE.Matrix4()]]);
    for (const node of this.nodes.slice(1)) {
      const parent = globals.get(node.parent);
      const world = desired.get(node) ?? parent.clone().multiply(node.matrix);
      if (desired.has(node)) {
        const source = this.partner.get(node);
        const alignment = this.nodeRest.get(node.parent).clone().invert().multiply(this.reflection)
          .multiply(this.nodeRest.get(source.parent));
        const delta = new THREE.Vector3().setFromMatrixPosition(this.source.get(source))
          .sub(new THREE.Vector3().setFromMatrixPosition(this.localRest.get(source)))
          .applyMatrix3(new THREE.Matrix3().setFromMatrix4(alignment));
        const local = parent.clone().invert().multiply(world);
        // Preserve the target limb's rest length on asymmetric character rigs.
        local.setPosition(new THREE.Vector3().setFromMatrixPosition(this.localRest.get(node)).add(delta));
        local.decompose(node.position, node.quaternion, node.scale);
        globals.set(node, parent.clone().multiply(local));
      } else globals.set(node, world);
    }
    this.root.updateWorldMatrix(true, true);
  }
}
