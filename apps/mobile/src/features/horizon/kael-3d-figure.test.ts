import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

import { kaelActs } from './kael-3d-acts';
import type { KaelStateName } from './kael-3d-acts';
import { createKaelFigure } from './kael-3d-figure';

async function shippedModel(): Promise<THREE.Object3D> {
  const file = readFileSync(join(__dirname, '../../../assets/horizon/kael-model.glb'));
  return (await new GLTFLoader().parseAsync(new Uint8Array(file).buffer, '')).scene;
}

function pose(root: THREE.Object3D): number[] {
  const values: number[] = [];
  root.updateMatrixWorld(true);
  root.traverse(node => { if (node.visible) values.push(...node.matrixWorld.elements); });
  return values;
}

function run(figure: ReturnType<typeof createKaelFigure>, seconds: number) {
  for (let time = 0; time < seconds; time += 1 / 30) figure.update(1 / 30);
}

const states = Object.keys(kaelActs) as KaelStateName[];

test('the shipped model has every joint the figure moves', async () => {
  const model = await shippedModel();
  expect(() => createKaelFigure(model, false)).not.toThrow();
  const renamed = await shippedModel();
  renamed.getObjectByName('chest')!.name = 'renamed';
  expect(() => createKaelFigure(renamed, false)).toThrow('Kael model has no chest');
});

test.each(states)('%s settles into a finite pose of its own', async state => {
  const figure = createKaelFigure(await shippedModel(), true);
  figure.hold('idle');
  run(figure, 1);
  const resting = pose(figure.root);
  figure.hold(state);
  run(figure, 1);
  const held = pose(figure.root);
  expect(held.every(Number.isFinite)).toBe(true);
  if (state === 'idle') expect(held).toEqual(resting);
  else expect(held).not.toEqual(resting);
});

test('a long pause between frames does not throw Kael off balance', async () => {
  const figure = createKaelFigure(await shippedModel(), false);
  figure.hold('celebrate');
  figure.update(3600);
  run(figure, 1);
  expect(pose(figure.root).every(value => Math.abs(value) < 20)).toBe(true);
});

test('a one-off reaction ends and the held state returns', async () => {
  const figure = createKaelFigure(await shippedModel(), false);
  const shown = () => {
    let count = 0;
    figure.root.traverseVisible(() => { count += 1; });
    return count;
  };
  figure.hold('idle');
  run(figure, 1);
  const quiet = shown();
  figure.play('done');
  run(figure, 1);
  expect(shown()).toBeGreaterThan(quiet);
  run(figure, 12);
  expect(shown()).toBe(quiet);
});
