import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import { GLView } from 'expo-gl';
import type { ExpoWebGLRenderingContext } from 'expo-gl';
import { Platform } from 'react-native';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

import type { KaelStateName } from './kael-3d-acts';
import { addKaelLights, createKaelFigure, kaelEnvironment } from './kael-3d-figure';

export type KaelSceneOptions = Readonly<{ reduceMotion: boolean; onFail: () => void; isCurrent: () => boolean }>;

export type KaelScene = Readonly<{
  hold: (state: KaelStateName) => void;
  play: (state: KaelStateName) => void;
  setActive: (on: boolean) => void;
  dispose: () => void;
}>;

const view = { height: 5.7, angle: 20, tilt: 3, x: 0.05, y: 2.36, margin: 0.6 } as const;
const frameGaps = { still: 190, native: 30, web: 10 } as const;

const model: number = require('../../../assets/horizon/kael-model.glb');

let pendingModel: Promise<ArrayBuffer> | null = null;

async function readModel(): Promise<ArrayBuffer> {
  const asset = Asset.fromModule(model);
  if (Platform.OS === 'web') {
    const response = await fetch(asset.uri);
    if (!response.ok) throw new Error(`Kael model answered ${response.status}`);
    return response.arrayBuffer();
  }
  const { localUri, uri } = await asset.downloadAsync();
  return new File(localUri ?? uri).arrayBuffer();
}

export function loadKaelModel(): Promise<ArrayBuffer> {
  pendingModel ??= readModel().catch((error: unknown) => {
    pendingModel = null;
    throw error;
  });
  return pendingModel;
}

function canvasOf(gl: ExpoWebGLRenderingContext): HTMLCanvasElement {
  if (Platform.OS === 'web') return gl.canvas as HTMLCanvasElement;
  const stand = { width: gl.drawingBufferWidth, height: gl.drawingBufferHeight, style: {}, addEventListener: () => {}, removeEventListener: () => {} };
  return stand as unknown as HTMLCanvasElement;
}

function skipUnknownPixelStores(gl: ExpoWebGLRenderingContext) {
  if (Platform.OS === 'web') return;
  const store = gl.pixelStorei.bind(gl);
  gl.pixelStorei = (name, value) => { if (name === gl.UNPACK_FLIP_Y_WEBGL || name === gl.UNPACK_ALIGNMENT) store(name, value); };
}

const emptyShot = { rect: { x: 0, y: 0, width: 0, height: 0 } };

async function graphicsCaughtUp(gl: ExpoWebGLRenderingContext): Promise<void> {
  if (Platform.OS === 'ios') await GLView.takeSnapshotAsync(gl, emptyShot).then(() => undefined, () => undefined);
}

function renderEverything(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
  const changed: { node: THREE.Object3D; visible: boolean; frustumCulled: boolean }[] = [];
  scene.traverse(node => {
    changed.push({ node, visible: node.visible, frustumCulled: node.frustumCulled });
    node.visible = true;
    node.frustumCulled = false;
  });
  renderer.render(scene, camera);
  for (const { node, visible, frustumCulled } of changed) Object.assign(node, { visible, frustumCulled });
}

export async function openKaelScene(gl: ExpoWebGLRenderingContext, { reduceMotion, onFail, isCurrent }: KaelSceneOptions): Promise<KaelScene> {
  const stay = () => { if (!isCurrent()) throw new Error('Kael left before the scene was ready'); };
  const gltf = await new GLTFLoader().parseAsync(await loadKaelModel(), '');
  stay();
  skipUnknownPixelStores(gl);
  const renderer = new THREE.WebGLRenderer({ canvas: canvasOf(gl), context: gl, antialias: true, alpha: true });
  let broken = false;
  renderer.debug.onShaderError = () => {
    broken = true;
    onFail();
  };
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(view.angle, 1, 0.5, 80);
  scene.environment = kaelEnvironment(renderer);
  addKaelLights(scene);
  const figure = createKaelFigure(gltf.scene, reduceMotion);
  scene.add(figure.root);

  let width = 0;
  let height = 0;
  const fit = () => {
    if (gl.drawingBufferWidth === width && gl.drawingBufferHeight === height) return;
    width = gl.drawingBufferWidth;
    height = gl.drawingBufferHeight;
    renderer.setSize(width, height, false);
    camera.aspect = width / Math.max(1, height);
    camera.updateProjectionMatrix();
    const reach = Math.max(view.height, view.height / camera.aspect) / 2 / Math.tan(THREE.MathUtils.degToRad(view.angle / 2)) + view.margin;
    const tilt = THREE.MathUtils.degToRad(view.tilt);
    camera.position.set(view.x, view.y + Math.sin(tilt) * reach, Math.cos(tilt) * reach);
    camera.lookAt(view.x, view.y, 0);
  };
  const draw = (seconds: number) => {
    fit();
    figure.update(seconds);
    renderer.render(scene, camera);
    gl.endFrameEXP();
  };

  const release = () => {
    scene.environment?.dispose();
    renderer.dispose();
  };
  try {
    fit();
    if (Platform.OS === 'ios') renderer.compile(scene, camera);
    else await renderer.compileAsync(scene, camera);
    stay();
    for (const program of [...renderer.info.programs ?? []]) {
      await graphicsCaughtUp(gl);
      stay();
      program.getUniforms();
      program.getAttributes();
    }
    renderEverything(renderer, scene, camera);
    draw(0);
    await graphicsCaughtUp(gl);
    stay();
  } catch (error) {
    release();
    throw error;
  }
  if (broken) {
    release();
    throw new Error('Kael shaders are not supported here');
  }

  const gap = reduceMotion ? frameGaps.still : Platform.OS === 'web' ? frameGaps.web : frameGaps.native;
  let frame: number | null = null;
  let drawnAt = 0;
  let behind = false;
  const loop = (now: number) => {
    frame = requestAnimationFrame(loop);
    if (behind || now - drawnAt < gap) return;
    const seconds = (now - drawnAt) / 1000;
    drawnAt = now;
    draw(seconds);
    if (Platform.OS !== 'ios') return;
    behind = true;
    void graphicsCaughtUp(gl).then(() => { behind = false; });
  };
  const stop = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  };
  return {
    hold: figure.hold,
    play: figure.play,
    setActive: on => {
      if (on === (frame !== null)) return;
      if (!on) {
        stop();
        return;
      }
      frame = requestAnimationFrame(now => {
        drawnAt = now;
        loop(now);
      });
    },
    dispose: () => {
      stop();
      release();
    },
  };
}
