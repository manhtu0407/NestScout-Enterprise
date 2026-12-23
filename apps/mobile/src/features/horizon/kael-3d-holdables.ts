import * as THREE from 'three';

import { clamp, smooth, turnAround } from './kael-3d-acts';
import type { KaelHoldableName, KaelSpot } from './kael-3d-acts';

export type KaelFrame = 'body' | 'lap' | 'floor' | 'air';
export type AddedLight = Pick<THREE.MeshBasicMaterialParameters, 'transparent' | 'blending' | 'blendSrc' | 'blendDst' | 'blendSrcAlpha' | 'blendDstAlpha'>;
export type KaelHoldable = KaelSpot & Readonly<{ node: THREE.Group; frame: KaelFrame; move: (seconds: number, spot: KaelSpot) => void }>;

type Place = KaelSpot & Readonly<{ frame: KaelFrame }>;
type Move = KaelHoldable['move'];
type Point = readonly [x: number, y: number];
type PathPoint = readonly [x: number, y: number, z?: number];
type Edge = readonly [x: number, y: number, normalX: number, normalY: number];
type Outline = readonly Edge[];

const radians = Math.PI / 180;
const settleBack = (value: number) => {
  const late = clamp(value, 0, 1) - 1;
  return 1 + 2.7 * late * late * late + 1.7 * late * late;
};

function circle(radius: number, count = 48): Outline {
  return Array.from({ length: count }, (_, index) => {
    const angle = index / count * turnAround;
    return [radius * Math.cos(angle), radius * Math.sin(angle), Math.cos(angle), Math.sin(angle)];
  });
}

function direction(from: Point, to: Point): Point {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  return [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
}

function rounded(corners: readonly Point[], radius: number, count = 9): Outline {
  return corners.flatMap((corner, index) => {
    const before = direction(corner, corners.at(index - 1)!);
    const after = direction(corner, corners[(index + 1) % corners.length]!);
    const half = Math.acos(before[0] * after[0] + before[1] * after[1]) / 2;
    const reach = radius / Math.sin(half) / Math.hypot(before[0] + after[0], before[1] + after[1]);
    const centre: Point = [corner[0] + (before[0] + after[0]) * reach, corner[1] + (before[1] + after[1]) * reach];
    const from = Math.atan2(before[0], -before[1]);
    let sweep = Math.atan2(-after[0], after[1]) - from;
    while (sweep < 0) sweep += turnAround;
    return Array.from({ length: count }, (_, step): Edge => {
      const angle = from + sweep * step / (count - 1);
      return [centre[0] + radius * Math.cos(angle), centre[1] + radius * Math.sin(angle), Math.cos(angle), Math.sin(angle)];
    });
  });
}

function box(width: number, height: number, radius: number): Outline {
  return rounded([[-width / 2, -height / 2], [width / 2, -height / 2], [width / 2, height / 2], [-width / 2, height / 2]], radius);
}

function heart(size: number, count = 60): Outline {
  const points = Array.from({ length: count }, (_, index): Point => {
    const angle = -(index + 0.5) / count * turnAround;
    return [Math.sin(angle) ** 3 * size, (13 * Math.cos(angle) - 5 * Math.cos(2 * angle) - 2 * Math.cos(3 * angle) - Math.cos(4 * angle) + 2) * size / 16];
  });
  return points.map((point, index) => {
    const [along, up] = direction(points.at(index - 1)!, points[(index + 1) % count]!);
    return [point[0], point[1], up, -along];
  });
}

const geometry = (positions: number[], normals: number[], indices: number[]) => {
  const built = new THREE.BufferGeometry();
  built.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  built.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  built.setIndex(indices);
  return built;
};

const slab = (outline: Outline, depth: number, bevel: number, z = 0, puff = 0) => {
  const count = outline.length;
  const steps = 5;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const angles = [
    ...Array.from({ length: steps + 1 }, (_, step) => -90 + 90 * step / steps),
    ...Array.from({ length: steps + 1 }, (_, step) => 90 * step / steps),
  ];
  for (const [ring, degrees] of angles.entries()) {
    const out = Math.cos(degrees * radians);
    const up = Math.sin(degrees * radians);
    const level = z + (ring <= steps ? bevel - depth / 2 : depth / 2 - bevel) + bevel * up;
    for (const [x, y, normalX, normalY] of outline) {
      const pullX = puff ? x * puff : normalX * bevel;
      const pullY = puff ? y * puff : normalY * bevel;
      positions.push(x - pullX * (1 - out), y - pullY * (1 - out), level);
      normals.push(normalX * out, normalY * out, up);
    }
  }
  const last = angles.length - 1;
  for (let ring = 0; ring < last; ring++) for (let index = 0; index < count; index++) {
    const low = ring * count;
    const next = (index + 1) % count;
    indices.push(low + index, low + next, low + count + next, low + index, low + count + next, low + count + index);
  }
  for (const [ring, side] of [[0, -1], [last * count, 1]] as const) {
    const hub = positions.length / 3;
    positions.push(0, 0, z + side * depth / 2);
    normals.push(0, 0, side);
    for (let index = 0; index < count; index++) {
      const next = (index + 1) % count;
      indices.push(hub, ring + (side > 0 ? index : next), ring + (side > 0 ? next : index));
    }
  }
  return geometry(positions, normals, indices);
};

const bar = (fromX: number, fromY: number, toX: number, toY: number, radius: number, z = 0): THREE.BufferGeometry =>
  new THREE.CapsuleGeometry(radius, Math.hypot(toX - fromX, toY - fromY), 5, 12)
    .rotateZ(Math.atan2(toY - fromY, toX - fromX) - Math.PI / 2)
    .translate((fromX + toX) / 2, (fromY + toY) / 2, z);

const ball = (x: number, y: number, radius: number, z = 0, flat = 1): THREE.BufferGeometry =>
  new THREE.SphereGeometry(radius, 20, 14).scale(1, 1, flat).translate(x, y, z);

const tube = (points: readonly PathPoint[], radius: number, closed: boolean, count: number): THREE.BufferGeometry[] => {
  const path = new THREE.CatmullRomCurve3(points.map(([x, y, z = 0]) => new THREE.Vector3(x, y, z)), closed);
  const ends = closed ? [] : [points[0]!, points.at(-1)!];
  return [new THREE.TubeGeometry(path, count, radius, 10, closed), ...ends.map(([x, y, z = 0]) => ball(x, y, radius, z))];
};

const merge = (parts: readonly THREE.BufferGeometry[]) => {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  for (const part of parts) {
    const start = positions.length / 3;
    for (const value of part.getAttribute('position').array) positions.push(value);
    for (const value of part.getAttribute('normal').array) normals.push(value);
    for (const value of part.getIndex()!.array) indices.push(start + value);
    part.dispose();
  }
  return geometry(positions, normals, indices);
};

export function createKaelHoldables({ softTexture, addedLight }: { softTexture: THREE.Texture; addedLight: AddedLight }): Readonly<Record<KaelHoldableName, KaelHoldable>> {
  const paint = (color: string, lift: number, metalness = 0) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.4, metalness, clearcoat: 0.3, clearcoatRoughness: 0.3, envMapIntensity: 0.8, emissive: color, emissiveIntensity: lift });
  const glowing = (color: string) => new THREE.MeshBasicMaterial({ color, toneMapped: false });
  const beam = (color: string) => new THREE.MeshBasicMaterial({ map: softTexture, color, ...addedLight, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
  const blue = paint('#5b93dd', 0.2);
  const white = paint('#ffffff', 0.2);
  const red = paint('#ee625d', 0.24);
  const amber = paint('#ffb11f', 0.34);
  const slate = paint('#9aa1ac', 0.05, 0.25);
  const ink = paint('#4d5563', 0.05);
  const pink = paint('#ff7288', 0.3);
  const sky = paint('#8dbdf2', 0.24);
  const cream = paint('#fff0c9', 0.45);
  const grey = paint('#c3c9d3', 0.1);
  const cloudy = paint('#57a6f3', 0.26);
  const night = paint('#3a414d', 0.03);
  const cyan = glowing('#7fd2ff');
  const lamp = glowing('#fff3d6');
  const screen = glowing('#d5e9ff');

  const add = (parent: THREE.Object3D, material: THREE.Material, ...parts: THREE.BufferGeometry[]) => {
    const mesh = new THREE.Mesh(merge(parts), material);
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = !(material instanceof THREE.MeshBasicMaterial);
    parent.add(mesh);
    return mesh;
  };
  const group = (parent: THREE.Object3D, x = 0, y = 0, z = 0) => {
    const made = new THREE.Group();
    made.position.set(x, y, z);
    parent.add(made);
    return made;
  };
  const plane = (parent: THREE.Object3D, material: THREE.MeshBasicMaterial, width: number, height: number, z: number) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
    mesh.position.z = z;
    mesh.frustumCulled = false;
    parent.add(mesh);
    return mesh;
  };
  const badge = (node: THREE.Group, material: THREE.Material, outline: Outline, rim: Outline) => {
    add(node, white, slab(rim, 0.10, 0.045, -0.02));
    add(node, material, slab(outline, 0.13, 0.05));
  };
  const make = (name: KaelHoldableName, place: Place, build: (node: THREE.Group) => Move | undefined): KaelHoldable => {
    const node = new THREE.Group();
    node.name = `holdable-${name}`;
    return { ...place, node, move: build(node) ?? (() => {}) };
  };

  const stand: Place = { frame: 'floor', at: [1.28, 0.52, 0.92], turn: [-6, -10, -4], size: 1.28, grips: { R: [-0.20, 0.49, -0.03] } };
  const disc: Place = { frame: 'body', at: [0.04, 1.15, 0.95], turn: [-8, -8, 0], size: 1.32, grips: { L: [-0.48, -0.15, -0.05], R: [0.48, -0.15, -0.05] } };
  const card: Place = { frame: 'body', at: [0.05, 1.14, 0.92], turn: [-8, -8, -2], size: 1.22, grips: { L: [-0.60, -0.15, -0.05], R: [0.60, -0.15, -0.05] } };
  const photoCard: Place = { ...card, at: [0.03, 0.97, 1.03], turn: [-5, -8, -2], size: 1.04 };
  const ear: Place = { frame: 'air', at: [1.36, 4.42, 0.2], turn: [0, 0, -8] };

  const sparks = (node: THREE.Group): Move => {
    const rays = [-36, 0, 36].map((degrees, index) => {
      const spoke = group(node);
      spoke.rotation.z = -degrees * radians;
      const ray = group(spoke, 0, 0.24, 0);
      add(ray, amber, bar(0, 0, 0, index === 1 ? 0.27 : 0.20, 0.047));
      return ray;
    });
    return t => rays.forEach((ray, index) => {
      const pulse = Math.max(0, Math.sin(t * turnAround / 0.95 - index * 0.45));
      ray.position.y = 0.24 + 0.10 * pulse;
      ray.scale.set(0.8 + 0.25 * pulse, 0.55 + 0.55 * pulse, 0.8 + 0.25 * pulse);
    });
  };

  return {
    pause: make('pause', stand, node => {
      badge(node, blue, circle(0.37), circle(0.41));
      const bars = [-0.115, 0.115].map(x => add(group(node, x, 0, 0.075), white, bar(0, -0.12, 0, 0.12, 0.055)));
      return t => bars.forEach((mesh, index) => { mesh.scale.y = 1 - 0.18 * Math.max(0, Math.sin(t * turnAround / 2.4 - index * 0.7)); });
    }),
    play: make('play', disc, node => {
      badge(node, blue, circle(0.37), circle(0.41));
      const mark = add(node, white, slab(rounded([[-0.13, -0.20], [0.23, 0], [-0.13, 0.20]], 0.045), 0.08, 0.03, 0.08));
      return t => { mark.position.x = 0.05 * Math.max(0, Math.sin(t * turnAround / 1.1)); };
    }),
    cross: make('cross', { ...stand, turn: [-10, -8, -15] }, node => {
      badge(node, red, circle(0.37), circle(0.41));
      const mark = add(group(node, 0, 0, 0.075), white, bar(-0.12, -0.12, 0.12, 0.12, 0.05), bar(-0.12, 0.12, 0.12, -0.12, 0.05));
      return t => {
        mark.scale.setScalar(settleBack((t - 0.15) / 0.3));
        mark.rotation.z = (1 - settleBack((t - 0.15) / 0.35)) * -1.4;
      };
    }),
    alert: make('alert', { ...stand, at: [1.32, 0.46, 0.92], turn: [-6, -10, 0], size: 1.44, grips: { R: [-0.16, 0.42, -0.03] } }, node => {
      const triangle = (radius: number) => rounded([[-radius * 0.90, -radius * 0.62], [radius * 0.90, -radius * 0.62], [0, radius * 0.98]], radius * 0.24);
      const glow = plane(node, beam('#ffb545'), 1.35, 1.35, -0.10);
      badge(node, amber, triangle(0.44), triangle(0.50));
      const mark = add(group(node, 0, -0.02, 0.08), white, bar(0, -0.02, 0, 0.16, 0.047), ball(0, -0.155, 0.055));
      return t => {
        const pulse = Math.max(0, Math.sin(t * turnAround / 1.3));
        glow.material.opacity = 0.18 + 0.3 * pulse;
        mark.scale.setScalar(1 + 0.14 * pulse);
      };
    }),
    clock: make('clock', { ...disc, frame: 'lap', at: [0.05, 1.07, 1.01], turn: [-5, -8, 0], size: 1.24 }, node => {
      add(node, slate, slab(circle(0.41), 0.13, 0.055));
      add(node, white, slab(circle(0.325), 0.06, 0.02, 0.055));
      add(node, grey, ...[0, 1, 2, 3].map(index => {
        const angle = index * Math.PI / 2;
        return bar(0.245 * Math.cos(angle), 0.245 * Math.sin(angle), 0.275 * Math.cos(angle), 0.275 * Math.sin(angle), 0.014, 0.088);
      }));
      const hour = add(group(node, 0, 0, 0.10), ink, bar(0, 0, 0, 0.12, 0.026));
      const minute = add(group(node, 0, 0, 0.115), ink, bar(0, 0, 0, 0.205, 0.021), ball(0, 0, 0.04));
      return t => {
        const tick = Math.floor(t * 1.6) + settleBack((t * 1.6 % 1) / 0.45);
        minute.rotation.z = -tick * turnAround / 12;
        hour.rotation.z = -1.9 - tick * turnAround / 144;
      };
    }),
    check: make('check', card, node => {
      add(node, white, slab(box(1.02, 0.70, 0.17), 0.09, 0.04, -0.02));
      add(node, blue, slab(box(0.94, 0.62, 0.14), 0.12, 0.05));
      const mark = group(node, 0, 0, 0.085);
      add(mark, white, bar(-0.17, 0, -0.05, -0.12, 0.052), bar(-0.05, -0.12, 0.18, 0.14, 0.052));
      return t => { mark.scale.setScalar(Math.max(0.001, settleBack((t - 0.28) / 0.4)) * (1 + 0.05 * Math.sin(t * turnAround / 1.6))); };
    }),
    photo: make('photo', photoCard, node => {
      add(node, white, slab(box(1.04, 0.76, 0.12), 0.09, 0.04));
      add(node, sky, slab(box(0.90, 0.62, 0.07), 0.04, 0.015, 0.045));
      add(node, blue, slab(rounded([[-0.10, -0.25], [0.40, -0.25], [0.15, 0.06]], 0.035), 0.03, 0.012, 0.07));
      add(node, white, slab(rounded([[-0.39, -0.25], [0.17, -0.25], [-0.11, 0.13]], 0.04), 0.035, 0.012, 0.082));
      add(node, cream, slab(circle(0.075), 0.03, 0.012, 0.075).translate(0.23, 0.17, 0));
      return undefined;
    }),
    scan: make('scan', { ...photoCard, grips: undefined }, node => {
      const corners = group(node, 0, 0, 0.05);
      add(corners, cyan, ...([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).flatMap(([x, y]) => [
        bar(x * 0.62, y * 0.47, x * 0.47, y * 0.47, 0.02), bar(x * 0.62, y * 0.47, x * 0.62, y * 0.32, 0.02),
      ]));
      plane(node, beam('#4fb4ff'), 1.7, 1.35, -0.07).material.opacity = 0.16;
      const line = plane(node, beam('#8fdcff'), 1.25, 0.24, 0.11);
      const core = add(node, cyan, bar(-0.44, 0, 0.44, 0, 0.009, 0.11));
      return t => {
        line.position.y = core.position.y = 0.27 * Math.cos(t * turnAround / 2.6);
        corners.scale.setScalar(1 + 0.035 * Math.sin(t * turnAround / 1.3));
      };
    }),
    laptop: make('laptop', { frame: 'lap', at: [0.25, 0.90, 0.98], turn: [0, 30, 0], size: 1.08, grips: { L: [-0.27, 0.22, -0.14], R: [0.25, 0.22, -0.14] } }, node => {
      add(node, slate, slab(box(1.08, 0.66, 0.09), 0.06, 0.028).rotateX(-Math.PI / 2));
      add(node, night, slab(box(0.92, 0.32, 0.04), 0.012, 0.005).rotateX(-Math.PI / 2).translate(0, 0.031, 0.08));
      add(node, grey, slab(box(0.28, 0.15, 0.03), 0.012, 0.005).rotateX(-Math.PI / 2).translate(0, 0.031, -0.22));
      const lid = group(node, 0, 0.02, 0.32);
      lid.rotation.x = 22 * radians;
      add(lid, slate, slab(box(1.08, 0.66, 0.09), 0.055, 0.025).translate(0, 0.33, 0));
      add(lid, night, slab(box(1.0, 0.58, 0.06), 0.01, 0.004).translate(0, 0.33, -0.027));
      const display = plane(lid, screen, 0.92, 0.50, -0.034);
      display.position.y = 0.33;
      display.rotation.y = Math.PI;
      add(lid, lamp, slab(circle(0.075, 30), 0.012, 0.005).translate(0, 0.36, 0.028));
      add(lid, white, bar(-0.13, 0.262, 0.13, 0.262, 0.011, 0.03));
      return undefined;
    }),
    board: make('board', { frame: 'lap', at: [0.52, 1.02, 1.06], turn: [-6, 4, -4], size: 0.92, grips: { R: [0.52, -0.22, -0.08] } }, node => {
      add(node, slate, slab(box(0.82, 1.06, 0.10), 0.07, 0.03));
      add(node, white, slab(box(0.68, 0.86, 0.03), 0.02, 0.008, 0.042).translate(0, -0.04, 0));
      add(node, ink, slab(box(0.30, 0.12, 0.045), 0.07, 0.025, 0.055).translate(0, 0.46, 0), bar(-0.05, 0.53, 0.05, 0.53, 0.035, 0.03));
      const rows = [{ y: 0.25, end: 0.22 }, { y: 0.06, end: 0.15 }, { y: -0.13, end: 0.24 }, { y: -0.32, end: 0.12 }];
      add(node, grey, ...rows.map(({ y, end }) => bar(-0.06, y, end, y, 0.024, 0.055)));
      const ticks = rows.map(({ y }) => {
        const tick = group(node, -0.20, y, 0.066);
        add(tick, blue, bar(-0.05, 0, -0.012, -0.042, 0.02), bar(-0.012, -0.042, 0.065, 0.052, 0.02));
        return tick;
      });
      return (t, { every }) => ticks.forEach((tick, index) => {
        const beat = every ? t % every : 0;
        const grown = every ? settleBack((beat - 0.7 - index * 0.95) / 0.32) * (1 - smooth((beat - every + 0.35) / 0.3)) : 1;
        tick.scale.setScalar(Math.max(0.001, grown));
      });
    }),
    pencil: make('pencil', { frame: 'lap', at: [-0.24, 0.92, 0.98], turn: [0, 0, 0], grips: { L: [0, 0, 0] } }, node => {
      const shaft = group(node);
      shaft.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0.44, 0.27, 0.16).normalize());
      const turned = (top: number, bottom: number, height: number, y: number): THREE.BufferGeometry => new THREE.CylinderGeometry(top, bottom, height, 16).translate(0, y, 0);
      add(shaft, amber, turned(0.046, 0.046, 0.56, 0.21));
      add(shaft, cream, turned(0.015, 0.046, 0.11, 0.545));
      add(shaft, ink, turned(0.001, 0.015, 0.04, 0.62));
      add(shaft, pink, turned(0.046, 0.046, 0.07, -0.10));
      return undefined;
    }),
    lens: make('lens', { frame: 'body', at: [0.62, 1.60, 1.05], turn: [31, -14, 28], grips: { R: [0, 0, 0] } }, node => {
      add(node, ink, bar(0, -0.30, 0, 0.42, 0.062));
      add(node, slate, bar(0, 0.42, 0, 0.62, 0.040), new THREE.TorusGeometry(0.38, 0.052, 14, 56).translate(0, 1.02, 0));
      const glass = new THREE.Mesh(new THREE.CircleGeometry(0.36, 48), new THREE.MeshPhysicalMaterial({ color: '#a9d6ff', roughness: 0.08, clearcoat: 1, transparent: true, opacity: 0.26, envMapIntensity: 1.1, side: THREE.DoubleSide, depthWrite: false }));
      glass.position.y = 1.02;
      node.add(glass);
      add(node, lamp, ...tube([[-0.26, 1.08, 0.02], [-0.20, 1.18, 0.02], [-0.09, 1.25, 0.02]], 0.017, false, 14));
      return undefined;
    }),
    cloud: make('cloud', { frame: 'air', at: [1.42, 4.30, 0.2], turn: [0, 0, 0] }, node => {
      add(node, cloudy, ball(0.02, 0.10, 0.29, 0, 0.62), ball(-0.29, -0.03, 0.21, 0, 0.7), ball(0.31, -0.02, 0.22, 0, 0.7), slab(box(0.98, 0.36, 0.17), 0.26, 0.12).translate(0.01, -0.09, 0));
      const arrow = group(node, 0, -0.02, 0.21);
      add(arrow, white, bar(0, -0.13, 0, 0.14, 0.042), bar(0, 0.15, -0.105, 0.045, 0.042), bar(0, 0.15, 0.105, 0.045, 0.042));
      return t => {
        const part = t % 1.5 / 1.5;
        arrow.position.y = -0.02 + 0.07 * Math.sin(part * Math.PI) * (part < 0.6 ? 1 : 0.6);
      };
    }),
    flying: make('flying', { frame: 'air', at: [0, 0, 0], turn: [0, 0, 0] }, node => {
      const path = new THREE.CatmullRomCurve3([new THREE.Vector3(1.30, 1.82, 0.42), new THREE.Vector3(1.60, 2.35, 0.50), new THREE.Vector3(1.72, 3.10, 0.45), new THREE.Vector3(1.45, 3.95, 0.35)]);
      const cards = [0, 1].map(() => {
        const sheet = group(node);
        add(sheet, white, slab(box(1.04, 0.80, 0.14), 0.12, 0.05));
        add(sheet, sky, slab(box(0.86, 0.60, 0.07), 0.04, 0.015, 0.06));
        add(sheet, blue, slab(rounded([[-0.30, -0.20], [0.30, -0.20], [0, 0.15]], 0.05), 0.03, 0.012, 0.09));
        return sheet;
      });
      return t => cards.forEach((sheet, index) => {
        const part = (t / 2.4 + index / 2) % 1;
        path.getPoint(smooth(part), sheet.position);
        sheet.scale.setScalar(Math.max(0.001, 0.36 * smooth(part / 0.15) * (1 - smooth((part - 0.84) / 0.16))));
        sheet.rotation.z = -0.25 + 0.4 * part;
      });
    }),
    wifi: make('wifi', { frame: 'air', at: [1.30, 4.12, 0.2], turn: [0, 0, -24] }, node => {
      const dim = new THREE.Color('#a9cbf3');
      const lit = new THREE.Color('#3f8ff0');
      const half = 0.88;
      const waves = [0, 0.19, 0.35, 0.51].map(radius => {
        const material = paint('#3f8ff0', 0.28);
        const mesh = radius === 0
          ? add(node, material, ball(0, 0, 0.075))
          : add(node, material, new THREE.TorusGeometry(radius, 0.052, 12, 30, half * 2).rotateZ(Math.PI / 2 - half), ball(radius * Math.sin(half), radius * Math.cos(half), 0.052), ball(-radius * Math.sin(half), radius * Math.cos(half), 0.052));
        return { material, mesh };
      });
      return t => waves.forEach(({ material, mesh }, index) => {
        const on = smooth((t % 1.8 - 0.25 * index) / 0.18) * (1 - smooth((t % 1.8 - 1.45) / 0.3));
        material.color.copy(dim).lerp(lit, on);
        material.emissive.copy(material.color);
        mesh.scale.setScalar(1 + 0.06 * on);
      });
    }),
    query: make('query', ear, node => {
      add(node, amber, ...tube([[-0.17, 0.17], [-0.12, 0.31], [0.03, 0.36], [0.17, 0.26], [0.15, 0.10], [0.03, -0.01], [0, -0.11]], 0.062, false, 50), ball(0, -0.30, 0.078));
      return t => {
        node.rotation.z += 0.16 * Math.sin(t * turnAround / 1.7);
        node.position.y += 0.05 * Math.abs(Math.sin(t * turnAround / 1.7));
      };
    }),
    muddle: make('muddle', { ...ear, at: [1.30, 4.38, 0.2] }, node => {
      const scribble = Array.from({ length: 46 }, (_, index): PathPoint => {
        const angle = index / 46 * turnAround;
        return [0.31 * Math.cos(5 * angle) * (0.72 + 0.28 * Math.sin(3 * angle)), 0.22 * Math.sin(4 * angle + 0.6) * (0.8 + 0.2 * Math.cos(7 * angle)), 0.08 * Math.sin(6 * angle)];
      });
      const knot = add(node, ink, ...tube(scribble, 0.027, true, 260));
      const tail = add(node, ink, ...tube([[-0.10, -0.30], [-0.16, -0.36], [-0.08, -0.42], [-0.14, -0.48]], 0.024, false, 20));
      return t => {
        knot.rotation.z = t * 1.3;
        knot.scale.setScalar(1 + 0.07 * Math.sin(t * turnAround / 0.9));
        tail.position.x = 0.02 * Math.sin(t * turnAround / 0.7);
      };
    }),
    sleep: make('sleep', { frame: 'air', at: [1.18, 4.02, 0.2], turn: [0, 0, 0] }, node => {
      const arm = 0.15;
      const letters = [0, 1, 2].map(() => {
        const letter = group(node);
        add(letter, cloudy, bar(-arm, arm, arm, arm, arm * 0.27), bar(arm, arm, -arm, -arm, arm * 0.27), bar(-arm, -arm, arm, -arm, arm * 0.27));
        return letter;
      });
      return t => letters.forEach((letter, index) => {
        const part = (t / 3.6 + index / 3) % 1;
        letter.position.set(0.10 + 0.42 * part + 0.05 * Math.sin(part * 9), 0.82 * part, 0);
        letter.scale.setScalar(Math.max(0.001, (0.45 + 0.75 * part) * smooth(part / 0.15) * (1 - smooth((part - 0.78) / 0.22))));
        letter.rotation.z = -0.15 + 0.25 * Math.sin(part * 7 + index);
      });
    }),
    hearts: make('hearts', { frame: 'air', at: [1.22, 3.80, 0.3], turn: [0, 0, 0] }, node => {
      const hearts = [{ x: 0.12, size: 1 }, { x: 0.42, size: 0.72 }, { x: -0.08, size: 0.82 }].map(({ x, size }) => {
        const mark = group(node);
        add(mark, pink, slab(heart(0.23), 0.19, 0.09, 0, 0.36));
        return { mark, x, size };
      });
      return t => hearts.forEach(({ mark, x, size }, index) => {
        const part = (t / 3 + index / 3) % 1;
        mark.position.set(x + 0.07 * Math.sin(part * 8 + index), 0.08 + 0.86 * part, 0.1 * index);
        mark.scale.setScalar(Math.max(0.001, size * settleBack(part / 0.2) * (1 - smooth((part - 0.76) / 0.24))));
        mark.rotation.set(0, 0.5 * Math.sin(part * 6 + index), -0.18 + 0.25 * Math.sin(part * 5 + index));
      });
    }),
    sparkR: make('sparkR', { frame: 'air', at: [1.55, 3.95, 0.2], turn: [0, 0, -40] }, sparks),
    sparkL: make('sparkL', { frame: 'air', at: [-2.0, 3.05, 0.2], turn: [0, 0, 62] }, sparks),
  };
}
