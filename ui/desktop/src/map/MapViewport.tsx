import { useEffect, useRef } from 'react';
import {
  AmbientLight,
  Box3,
  BoxGeometry,
  BoxHelper,
  Color,
  CylinderGeometry,
  DirectionalLight,
  GridHelper,
  Group,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Raycaster,
  Scene,
  SphereGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
  MathUtils,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { inspectGlb } from './localModelInfo';
import { disposeRobloxModel, prepareRobloxModel } from './robloxViewport';
import type { RobloxModel } from './robloxModels';
import type { MapPart } from './schema';

function meshFor(part: MapPart, selected: boolean) {
  const size = new Vector3(...part.size);
  const geometry =
    part.shape === 'ball'
      ? new SphereGeometry(0.5, 24, 16)
      : part.shape === 'cylinder'
        ? new CylinderGeometry(0.5, 0.5, 1, 24).rotateZ(Math.PI / 2)
        : new BoxGeometry(1, 1, 1);
  const material = new MeshStandardMaterial({
    color: part.color,
    emissive: selected ? new Color(part.color) : 0x000000,
    emissiveIntensity: selected ? 0.42 : 0,
    roughness: 0.8,
  });
  const mesh = new Mesh(geometry, material);
  mesh.name = part.id;
  mesh.position.set(...part.position);
  mesh.scale.copy(size);
  const [x, y, z] = part.rotation.map(MathUtils.degToRad);
  mesh.rotation.set(x, y, z, 'XYZ');
  return mesh;
}

function clear(group: Group) {
  for (const child of [...group.children]) {
    if (child instanceof Group) disposeRobloxModel(child);
    if (child instanceof Mesh || child instanceof BoxHelper) {
      child.geometry.dispose();
      child.material.dispose();
    }
    group.remove(child);
  }
}

export function MapViewport({
  parts,
  directory,
  selected,
  title,
  frame,
  onSelect,
  onUnavailable,
  onModelError,
}: {
  parts: MapPart[];
  directory: string;
  selected?: string;
  title: string;
  frame: number;
  onSelect: (id: string) => void;
  onUnavailable: () => void;
  onModelError: (failed: boolean) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<{ group: Group; fit: () => void; render: () => void }>(null);
  const modelRequests = useRef(new Map<string, Promise<RobloxModel | Uint8Array>>());
  const callbacks = useRef({ onSelect, onUnavailable, onModelError });
  const followScene = useRef(true);
  const previousParts = useRef<MapPart[]>(undefined);

  useEffect(() => {
    callbacks.current = { onSelect, onUnavailable, onModelError };
  }, [onSelect, onUnavailable, onModelError]);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({ antialias: true });
    } catch {
      callbacks.current.onUnavailable();
      return;
    }

    const scene = new Scene();
    scene.background = new Color(0x172129);
    const group = new Group();
    const grid = new GridHelper(100, 50, 0x698692, 0x344953);
    const ambient = new AmbientLight(0xffffff, 1.8);
    const sun = new DirectionalLight(0xfaf1d6, 2.4);
    sun.position.set(12, 24, 10);
    scene.add(group, grid, ambient, sun);
    const camera = new PerspectiveCamera(50, 1, 0.05, 400_000);
    const controls = new OrbitControls(camera, renderer.domElement);

    const render = () => renderer.render(scene, camera);
    const fit = () => {
      const bounds = new Box3().setFromObject(group);
      const center = bounds.getCenter(new Vector3());
      const radius = Math.max(bounds.getSize(new Vector3()).length() / 2, 4);
      const vertical = MathUtils.degToRad(camera.fov) / 2;
      const halfAngle = Math.min(vertical, Math.atan(Math.tan(vertical) * camera.aspect));
      const distance = (radius / Math.sin(halfAngle)) * 1.15;
      controls.target.copy(center);
      camera.position
        .copy(center)
        .add(new Vector3(1, 0.75, 1).normalize().multiplyScalar(distance));
      controls.update();
      render();
    };
    view.current = { group, fit, render };
    element.appendChild(renderer.domElement);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.touchAction = 'none';
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    const resize = () => {
      const { clientWidth, clientHeight } = element;
      if (!clientWidth || !clientHeight) return;
      camera.aspect = clientWidth / clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(clientWidth, clientHeight);
      if (followScene.current) fit();
      else render();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    const stopFollowing = () => {
      followScene.current = false;
    };
    controls.addEventListener('change', render);
    controls.addEventListener('start', stopFollowing);
    resize();

    const raycaster = new Raycaster();
    let down: Vector2 | undefined;
    const pointerDown = (event: MouseEvent) => {
      down = event.button === 0 ? new Vector2(event.clientX, event.clientY) : undefined;
    };
    const pointerUp = (event: MouseEvent) => {
      if (!down || down.distanceTo(new Vector2(event.clientX, event.clientY)) > 5) return;
      const rect = renderer.domElement.getBoundingClientRect();
      raycaster.setFromCamera(
        new Vector2(
          ((event.clientX - rect.left) / rect.width) * 2 - 1,
          -((event.clientY - rect.top) / rect.height) * 2 + 1
        ),
        camera
      );
      let target = raycaster.intersectObjects(
        group.children.filter((child) => child.name),
        true
      )[0]?.object;
      while (target?.parent && target.parent !== group) target = target.parent;
      if (target) callbacks.current.onSelect(target.name);
    };
    renderer.domElement.addEventListener('pointerdown', pointerDown);
    renderer.domElement.addEventListener('pointerup', pointerUp);
    return () => {
      observer.disconnect();
      renderer.domElement.removeEventListener('pointerdown', pointerDown);
      renderer.domElement.removeEventListener('pointerup', pointerUp);
      controls.removeEventListener('start', stopFollowing);
      controls.removeEventListener('change', render);
      controls.dispose();
      clear(group);
      grid.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      view.current = null;
      previousParts.current = undefined;
    };
  }, []);

  useEffect(() => {
    const viewport = view.current;
    if (!viewport) return;
    let active = true;
    const cache = modelRequests.current;
    const referenced = new Set<string>();
    const requests = parts.map((part) => {
      const robloxModel = part.robloxModel;
      const localModel = part.localModel;
      const key = robloxModel
        ? `${robloxModel.assetId}:${robloxModel.version}`
        : localModel
          ? `local:${directory}:${localModel.file}`
          : undefined;
      if (!key) return undefined;
      referenced.add(key);
      const cached = cache.get(key);
      if (cached) return cached;
      const request = (
        robloxModel
          ? window.electron.loadRobloxModel(robloxModel)
          : window.electron.loadLocalModel(directory, localModel!.file)
      ).catch((error: unknown) => {
        if (cache.get(key) === request) cache.delete(key);
        throw error;
      });
      cache.set(key, request);
      return request;
    });
    for (const key of cache.keys()) if (!referenced.has(key)) cache.delete(key);

    void Promise.allSettled(requests).then((models) => {
      if (!active) return;
      clear(viewport.group);
      parts.forEach((part, index) => {
        const loaded = models[index];
        if (loaded.status === 'rejected') return;
        const model = loaded.value;
        if (model instanceof Uint8Array) {
          const info = inspectGlb(model);
          const holder = new Group();
          holder.name = part.id;
          holder.position.set(...part.position);
          const [x, y, z] = part.rotation.map(MathUtils.degToRad);
          holder.rotation.set(x, y, z, 'XYZ');
          holder.scale.set(
            part.size[0] / info.size[0],
            part.size[1] / info.size[1],
            part.size[2] / info.size[2]
          );
          viewport.group.add(holder);
          new GLTFLoader().parse(
            Uint8Array.from(model).buffer,
            '',
            (gltf) => {
              if (!active) {
                disposeRobloxModel(gltf.scene);
                return;
              }
              gltf.scene.position.set(-info.center[0], -info.center[1], -info.center[2]);
              holder.add(gltf.scene);
              if (part.id === selected) viewport.group.add(new BoxHelper(holder, 0x58a8ff));
              if (followScene.current) viewport.fit();
              else viewport.render();
            },
            () => {
              if (active) callbacks.current.onModelError(true);
            }
          );
          return;
        }
        if (!model) {
          viewport.group.add(meshFor(part, part.id === selected));
          return;
        }
        const object = prepareRobloxModel(model, part, () => {
          if (active) viewport.render();
        });
        object.name = part.id;
        object.position.set(...part.position);
        const [x, y, z] = part.rotation.map(MathUtils.degToRad);
        object.rotation.set(x, y, z, 'XYZ');
        viewport.group.add(object);
        if (part.id === selected) viewport.group.add(new BoxHelper(object, 0x58a8ff));
      });
      callbacks.current.onModelError(models.some((model) => model.status === 'rejected'));
      const sceneChanged = previousParts.current !== parts;
      previousParts.current = parts;
      if (sceneChanged && followScene.current) viewport.fit();
      else viewport.render();
    });
    return () => {
      active = false;
    };
  }, [parts, selected, directory]);

  useEffect(() => {
    followScene.current = true;
    view.current?.fit();
  }, [frame]);

  return (
    <div ref={host} role="img" aria-label={title} className="h-full min-h-56 w-full bg-[#172129]" />
  );
}
