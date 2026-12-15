import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  FrontSide,
  Group,
  Mesh,
  MeshStandardMaterial,
  SphereGeometry,
  SRGBColorSpace,
  TextureLoader,
} from 'three';
import type { RobloxModel, RobloxVisual } from './robloxModels';
import type { MapPart } from './schema';

function geometryOf(mesh: RobloxVisual['mesh']) {
  switch (mesh) {
    case 'block':
      return new BoxGeometry(1, 1, 1);
    case 'ball':
      return new SphereGeometry(0.5, 24, 16);
    case 'cylinder':
      return new CylinderGeometry(0.5, 0.5, 1, 24).rotateZ(Math.PI / 2);
    default: {
      const geometry = new BufferGeometry()
        .setAttribute('position', new BufferAttribute(mesh.positions, 3))
        .setAttribute('normal', new BufferAttribute(mesh.normals, 3))
        .setAttribute('uv', new BufferAttribute(mesh.uv, 2))
        .setIndex(new BufferAttribute(mesh.indices, 1));
      if (mesh.colors) geometry.setAttribute('color', new BufferAttribute(mesh.colors, 4, true));
      return geometry;
    }
  }
}

export function prepareRobloxModel(model: RobloxModel, part: MapPart, redraw: () => void): Group {
  const instance = new Group();
  const content = new Group();
  const loader = new TextureLoader();
  content.position.set(...model.center).negate();
  for (const visual of model.visuals) {
    const { color, normal, roughness, metalness } = visual.maps;
    const map = color ? loader.load(color, redraw) : null;
    if (map) map.colorSpace = SRGBColorSpace;
    const material = new MeshStandardMaterial({
      color: new Color().setRGB(...visual.color, SRGBColorSpace),
      opacity: visual.opacity,
      vertexColors: typeof visual.mesh !== 'string' && Boolean(visual.mesh.colors),
      transparent: visual.opacity < 1,
      alphaTest: visual.alpha ? 0.5 : 0,
      side: visual.doubleSided ? DoubleSide : FrontSide,
      map,
      normalMap: normal ? loader.load(normal, redraw) : null,
      roughnessMap: roughness ? loader.load(roughness, redraw) : null,
      metalnessMap: metalness ? loader.load(metalness, redraw) : null,
      metalness: metalness ? 1 : 0,
    });
    const mesh = new Mesh(geometryOf(visual.mesh), material);
    mesh.matrixAutoUpdate = false;
    mesh.matrix.fromArray(visual.matrix);
    content.add(mesh);
  }
  instance.add(content);
  instance.scale.set(
    part.size[0] / model.size[0],
    part.size[1] / model.size[1],
    part.size[2] / model.size[2]
  );
  return instance;
}

export function disposeRobloxModel(group: Group) {
  group.traverse((object) => {
    if (!(object instanceof Mesh) || !(object.material instanceof MeshStandardMaterial)) return;
    object.geometry.dispose();
    const { map, normalMap, roughnessMap, metalnessMap } = object.material;
    for (const texture of [map, normalMap, roughnessMap, metalnessMap]) texture?.dispose();
    object.material.dispose();
  });
}
