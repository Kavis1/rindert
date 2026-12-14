import { useEffect, useRef } from 'react';
import {
  AmbientLight,
  Box3,
  BoxGeometry,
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
    if (child instanceof Mesh) {
      child.geometry.dispose();
      child.material.dispose();
    }
    group.remove(child);
  }
}

export function MapViewport({
  parts,
  selected,
  title,
  frame,
  onSelect,
  onUnavailable,
}: {
  parts: MapPart[];
  selected?: string;
  title: string;
  frame: number;
  onSelect: (id: string) => void;
  onUnavailable: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<{ group: Group; fit: () => void; render: () => void }>(null);
  const callbacks = useRef({ onSelect, onUnavailable });
  const followScene = useRef(true);
  const previousParts = useRef<MapPart[]>(undefined);

  useEffect(() => {
    callbacks.current = { onSelect, onUnavailable };
  }, [onSelect, onUnavailable]);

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
      const target = raycaster.intersectObjects(group.children, false)[0]?.object;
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
    clear(viewport.group);
    for (const part of parts) viewport.group.add(meshFor(part, part.id === selected));
    const sceneChanged = previousParts.current !== parts;
    previousParts.current = parts;
    if (sceneChanged && followScene.current) viewport.fit();
    else viewport.render();
  }, [parts, selected]);

  useEffect(() => {
    followScene.current = true;
    view.current?.fit();
  }, [frame]);

  return (
    <div ref={host} role="img" aria-label={title} className="h-full min-h-56 w-full bg-[#172129]" />
  );
}
