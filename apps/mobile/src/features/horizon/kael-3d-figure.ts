import * as THREE from 'three';

import { clamp, kaelActs, kaelChannels, smooth, turnAround } from './kael-3d-acts';
import type { KaelChannel, KaelHoldableName, KaelPose, KaelSide, KaelSpot, KaelStateName } from './kael-3d-acts';
import { createKaelHoldables } from './kael-3d-holdables';
import type { AddedLight, KaelFrame, KaelHoldable } from './kael-3d-holdables';

export type KaelFigure = Readonly<{
  root: THREE.Group;
  hold: (state: KaelStateName) => void;
  play: (state: KaelStateName) => void;
  update: (seconds: number) => void;
}>;

const jointNames = ['hips', 'chest', 'torso', 'head', 'legL', 'legR', 'sun', 'bubble', 'armL', 'foreL', 'handL', 'armR', 'foreR', 'handR', 'eyeL', 'eyeR', 'dot0', 'dot1', 'dot2'] as const;
type Joint = typeof jointNames[number];

const faces = ['calm', 'open', 'flat', 'heart', 'squeeze'] as const satisfies readonly KaelChannel[];
const eyeShapes = [...faces, 'shut', 'lookL', 'lookR', 'lookU', 'lookD'] as const;
type EyeShape = typeof eyeShapes[number];

const channelNames = Object.keys(kaelChannels) as KaelChannel[];
const restPose = { ...Object.fromEntries(channelNames.map(name => [name, 0])), sun: 0.6 } as KaelPose;
const degrees = Math.PI / 180;
const seatEdge = 0.34;
const bodyYaw = 14 * degrees;
const step = 1 / 120;
const longestUpdate = 1;
const momentLength = 3;
const blinkLength = 0.17;
const sides = ['L', 'R'] as const;

type Hand = { at: THREE.Vector3; held: number; pull: number };
type Held = KaelHoldable & {
  name: KaelHoldableName;
  spot: KaelSpot;
  age: number;
  shown: number;
  pace: number;
  want: number;
  now: { at: THREE.Vector3; turn: THREE.Vector3; size: number };
  hands: Record<KaelSide, Hand>;
  shade: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> | null;
};

function softDisc(): THREE.DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const distance = Math.hypot(x - size / 2 + 0.5, y - size / 2 + 0.5) / (size / 2);
    data.set([255, 255, 255, Math.round(255 * Math.max(0, 1 - distance * distance) ** 2.2)], (y * size + x) * 4);
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function kaelEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const scene = new THREE.Scene();
  const panels = [
    { color: '#ffffff', level: 4.6, width: 9, height: 6, at: [1, 9, 6] },
    { color: '#e8efff', level: 1.5, width: 5, height: 8, at: [-10, 3, 3] },
    { color: '#fff4e6', level: 2.6, width: 5, height: 8, at: [9, 3, 6] },
    { color: '#ffffff', level: 1.7, width: 9, height: 6, at: [2, 3, 13] },
    { color: '#f4ead9', level: 0.9, width: 16, height: 16, at: [0, -6, 0] },
  ] as const;
  const meshes = [
    new THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>(new THREE.SphereGeometry(20, 24, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color('#c3c9d8').multiplyScalar(0.62), side: THREE.BackSide })),
    ...panels.map(({ color, level, width, height, at }) => {
      const panel = new THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(level), side: THREE.DoubleSide }));
      panel.position.set(at[0], at[1], at[2]);
      panel.lookAt(0, 0, 0);
      return panel;
    }),
  ];
  scene.add(...meshes);
  const generator = new THREE.PMREMGenerator(renderer);
  const { texture } = generator.fromScene(scene, 0.05);
  generator.dispose();
  for (const mesh of meshes) {
    mesh.geometry.dispose();
    mesh.material.dispose();
  }
  return texture;
}

export function addKaelLights(scene: THREE.Scene): void {
  const key = new THREE.DirectionalLight('#ffffff', 1.75);
  key.position.set(2.2, 4.6, 7.5);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.radius = 5;
  key.shadow.bias = -0.002;
  key.shadow.normalBias = 0.02;
  Object.assign(key.shadow.camera, { left: -2.4, right: 2.4, top: 2.8, bottom: -2.2, near: 3, far: 14 });
  const fill = new THREE.DirectionalLight('#dfe8ff', 0.25);
  fill.position.set(-5, 2, 3);
  scene.add(key, fill);
}

type SunUniforms = Readonly<Record<'sunAt', { value: THREE.Vector3 }> & Record<'sunLevel', { value: number }> & Record<'sunHalo' | 'sunCore' | 'sunDeep', { value: THREE.Color }>>;

function lightCapFromSun(cap: THREE.MeshPhysicalMaterial, sun: SunUniforms): void {
  cap.onBeforeCompile = shader => {
    for (const name of ['sunAt', 'sunLevel', 'sunHalo'] as const) shader.uniforms[name] = sun[name];
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSunP;\nvarying vec3 vSunN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSunP = position;\nvSunN = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 sunAt;\nuniform vec3 sunHalo;\nuniform float sunLevel;\nvarying vec3 vSunP;\nvarying vec3 vSunN;')
      .replace('#include <opaque_fragment>', `
        vec3 toSun = sunAt - vSunP;
        float sunFar = length(toSun);
        float sunGap = max(0.0, sunFar - 0.31);
        float sunFace = dot(normalize(vSunN), toSun / sunFar);
        float above = smoothstep(-0.30, -0.02, vSunP.y - sunAt.y);
        float halo = (0.66 * exp(-sunGap / 0.13) + 0.34 * exp(-sunGap / 0.36)) * smoothstep(-0.95, -0.35, sunFace) * above;
        float spill = 0.10 / (sunFar * sunFar) * smoothstep(-0.1, 1.0, sunFace) * above;
        outgoingLight = mix(outgoingLight, sunHalo, clamp(halo * (0.74 + 0.42 * sunLevel), 0.0, 0.96)) + sunHalo * spill * sunLevel * 0.35;
        #include <opaque_fragment>`);
  };
}

function sunMaterial(sun: SunUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: sun,
    toneMapped: false,
    vertexShader: `
      varying vec3 vN; varying vec3 vV; varying vec3 vP;
      void main() {
        vec4 seen = modelViewMatrix * vec4(position, 1.0);
        vN = normalMatrix * normal; vV = -seen.xyz; vP = position;
        gl_Position = projectionMatrix * seen;
      }`,
    fragmentShader: `
      uniform vec3 sunCore; uniform vec3 sunDeep; uniform float sunLevel;
      varying vec3 vN; varying vec3 vV; varying vec3 vP;
      void main() {
        float facing = clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0);
        float height = clamp(0.5 + dot(vP, vec3(0.70, 1.20, 0.0)), 0.0, 1.0);
        float disc = smoothstep(-0.04, 0.55, facing);
        float white = clamp(disc * (0.62 + 0.38 * smoothstep(0.1, 0.8, height)) + (sunLevel - 0.6) * 0.3, 0.0, 1.0);
        gl_FragColor = vec4(mix(sunDeep, sunCore, white), 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

export function createKaelFigure(model: THREE.Object3D, still: boolean): KaelFigure {
  const root = new THREE.Group();
  root.add(model);
  const find = (name: string): THREE.Object3D => {
    const node = model.getObjectByName(name);
    if (!node) throw new Error(`Kael model has no ${name}`);
    return node;
  };
  const at = Object.fromEntries(jointNames.map(name => [name, find(name)])) as Record<Joint, THREE.Object3D>;
  const home = Object.fromEntries(jointNames.map(name => [name, at[name].position.clone()])) as Record<Joint, THREE.Vector3>;

  const meshes = new Map<string, THREE.Mesh[]>();
  model.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return;
    node.frustumCulled = false;
    const { name } = node.material as THREE.Material;
    meshes.set(name, [...(meshes.get(name) ?? []), node]);
  });
  const dress = <Material extends THREE.Material>(name: string, material: Material): Material => {
    const kinds = new Map<string, THREE.Material>();
    for (const mesh of meshes.get(name) ?? []) {
      const kind = `${mesh instanceof THREE.SkinnedMesh} ${mesh.morphTargetInfluences !== undefined}`;
      const worn = kinds.get(kind) ?? (kinds.size === 0 ? material : material.clone());
      kinds.set(kind, worn);
      mesh.material = worn;
    }
    return material;
  };

  const addedLight: AddedLight = { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor };
  const sun: SunUniforms = { sunAt: { value: new THREE.Vector3() }, sunLevel: { value: 0 }, sunHalo: { value: new THREE.Color('#ffe4c2') }, sunCore: { value: new THREE.Color('#fffdf7') }, sunDeep: { value: new THREE.Color('#ffdda3') } };
  dress('plush', new THREE.MeshPhysicalMaterial({ color: new THREE.Color('#f1eff0').multiplyScalar(1 / 0.8), roughness: 0.7, vertexColors: true, sheen: 0.45, sheenRoughness: 0.55, sheenColor: new THREE.Color('#ffffff'), envMapIntensity: 0.62 }));
  lightCapFromSun(dress('cap', new THREE.MeshPhysicalMaterial({ color: new THREE.Color('#b8babd').multiplyScalar(1.36), roughness: 0.42, metalness: 0.34, vertexColors: true, clearcoat: 0.18, clearcoatRoughness: 0.45, envMapIntensity: 1.02 })), sun);
  dress('visor', new THREE.MeshPhysicalMaterial({ color: '#252a32', roughness: 0.58, vertexColors: true, clearcoat: 0.22, clearcoatRoughness: 0.35, envMapIntensity: 0.6 }));
  dress('ink', new THREE.MeshStandardMaterial({ color: '#4d5563', roughness: 0.5, metalness: 0.15 }));
  dress('paper', new THREE.MeshPhysicalMaterial({ color: '#ffffff', roughness: 0.4, clearcoat: 0.25, envMapIntensity: 0.8, emissive: '#ffffff', emissiveIntensity: 0.16 }));
  dress('sun', sunMaterial(sun));
  const eyeLight = dress('light', new THREE.MeshBasicMaterial({ color: '#fffaf0', toneMapped: false }));
  const eyeGlow = dress('glow', new THREE.MeshBasicMaterial({ color: '#ffc588', vertexColors: true, ...addedLight, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
  const blush = new THREE.Color('#ff7d8e');
  const rose = new THREE.Color('#ffe3e2');
  for (const mesh of meshes.get('plush') ?? []) mesh.receiveShadow = true;

  const softTexture = softDisc();
  const softShadow = () => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: softTexture, color: '#4a5168', transparent: true, depthWrite: false, toneMapped: false }));
    mesh.rotation.x = -Math.PI / 2;
    mesh.renderOrder = -1;
    return mesh;
  };
  const shadow = softShadow();
  shadow.position.set(0.34, 0.004, 0.16);
  root.add(shadow);

  const eyes = ['eyeMeshL', 'eyeMeshR', 'haloL', 'haloR'].map((name, index) => {
    const mesh = find(name) as THREE.Mesh;
    const shapes = Object.fromEntries(eyeShapes.map(shape => {
      const slot = mesh.morphTargetDictionary?.[shape];
      if (slot === undefined) throw new Error(`Kael model has no ${shape} eyes`);
      return [shape, slot];
    })) as Record<EyeShape, number>;
    return { weights: mesh.morphTargetInfluences ?? [], shapes, right: index % 2 === 1 };
  });

  const frames: Record<KaelFrame, THREE.Group> = { body: new THREE.Group(), lap: new THREE.Group(), floor: new THREE.Group(), air: new THREE.Group() };
  frames.body.position.set(-0.01, -0.20, 0.04);
  frames.lap.position.set(-0.02 - home.hips.x, -home.hips.y, -home.hips.z);
  frames.floor.position.set(-0.02, seatEdge, 0);
  for (const name of ['body', 'lap', 'floor'] as const) frames[name].rotation.y = bodyYaw;
  at.chest.add(frames.body);
  at.hips.add(frames.lap);
  root.add(frames.floor, frames.air);

  const newHand = (): Hand => ({ at: new THREE.Vector3(), held: 0, pull: 0 });
  const holdables = createKaelHoldables({ softTexture, addedLight });
  const things = (Object.keys(holdables) as KaelHoldableName[]).map((name): Held => {
    const holdable = holdables[name];
    holdable.node.visible = false;
    frames[holdable.frame].add(holdable.node);
    const shade = holdable.frame === 'floor' ? softShadow() : null;
    if (shade) {
      shade.visible = false;
      frames.floor.add(shade);
    }
    return { ...holdable, name, spot: holdable, age: 0, shown: 0, pace: 0, want: 0, now: { at: new THREE.Vector3(), turn: new THREE.Vector3(), size: 1 }, hands: { L: newHand(), R: newHand() }, shade };
  });

  const pose: KaelPose = { ...restPose };
  const goalPose: KaelPose = { ...restPose };
  const speed = Object.fromEntries(channelNames.map(name => [name, 0])) as KaelPose;
  let standing: KaelStateName = 'idle';
  let acting: KaelStateName = 'idle';
  let actEnds = Infinity;
  let actAge = 0;
  let clock = 0;
  let blinkAt = 2.2;
  let blink = -1;

  const sunClimb = new THREE.Vector3(-0.15, 0.05, -0.06);
  const earPoint = new THREE.Vector3(0.98, 2.35, -0.3);
  const yaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), bodyYaw);
  const inBody = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyQuaternion(yaw);
  const arms = sides.map(side => {
    const sign = side === 'L' ? -1 : 1;
    const upper = home[`fore${side}`];
    const fore = home[`hand${side}`];
    return {
      side, sign, upper,
      shoulder: at[`arm${side}`], elbow: at[`fore${side}`], base: home[`arm${side}`],
      upperLength: upper.length(), foreLength: fore.length(),
      upperAlong: upper.clone().normalize(), foreAlong: fore.clone().normalize(),
      rest: inBody(0.46 * sign, -0.53, 0.30), hint: inBody(0.75 * sign, -0.5, -0.45), chinHint: inBody(sign, -0.62, 0.05),
      chin: new THREE.Vector3(sign > 0 ? 0.60 : -0.42, 0.17, 0.82), shrug: inBody(-0.04 * sign, 0.05, 0.15),
    };
  });
  type Arm = typeof arms[number];

  const goal = new THREE.Vector3();
  const lift = new THREE.Vector3();
  const along = new THREE.Vector3();
  const bend = new THREE.Vector3();
  const spare = new THREE.Vector3();
  const spin = new THREE.Quaternion();
  const turn = (node: THREE.Object3D, x: number, y: number, z: number) => node.rotation.set(x * degrees, y * degrees, z * degrees);
  const wave = (period: number, shift = 0) => still ? 0 : Math.sin(clock * turnAround / period - shift);

  function reachWith(arm: Arm, x: number, y: number, z: number, toChin: number, press: number) {
    const chin = clamp(toChin, 0, 1.15);
    arm.shoulder.position.copy(arm.base).addScaledVector(arm.shrug, chin);
    goal.copy(arm.rest).add(arm.base).add(spare.set(x * arm.sign, y, z).applyQuaternion(yaw));
    lift.copy(arm.chin).applyQuaternion(at.head.quaternion).add(at.head.position).add(spare);
    goal.lerp(lift, chin).add(spare.set(0.12 * arm.sign, 0, 0.16).applyQuaternion(yaw).multiplyScalar(Math.sin(clamp(chin, 0, 1) * Math.PI)));
    let grip = 0;
    for (const thing of things) {
      const hand = thing.hands[arm.side];
      if (hand.held < 0.002) continue;
      const held = smooth(hand.held);
      lift.copy(hand.at).multiplyScalar(thing.now.size).applyQuaternion(thing.node.quaternion).add(thing.node.position);
      lift.y += press;
      at.chest.worldToLocal(frames[thing.frame].localToWorld(lift));
      goal.lerp(lift, held);
      grip = Math.max(grip, held);
    }
    along.copy(goal).sub(arm.shoulder.position);
    const over = clamp(along.length() - 0.80, 0, 0.24) * 0.75 * grip;
    if (over > 0) {
      arm.shoulder.position.addScaledVector(along.normalize(), over);
      along.copy(goal).sub(arm.shoulder.position);
    }
    const far = along.length();
    const stretch = clamp(far / ((arm.upperLength + arm.foreLength) * 0.985), 1, 1.22);
    const upper = arm.upperLength * stretch;
    const fore = arm.foreLength;
    const distance = clamp(far, Math.abs(upper - fore) + 0.06, (upper + fore) * 0.998);
    const forward = (upper * upper - fore * fore + distance * distance) / (2 * distance);
    along.normalize();
    bend.copy(arm.hint).lerp(arm.chinHint, clamp(chin, 0, 1));
    bend.addScaledVector(along, -bend.dot(along)).normalize();
    spare.copy(along).multiplyScalar(forward).addScaledVector(bend, Math.sqrt(Math.max(upper * upper - forward * forward, 0)));
    arm.shoulder.quaternion.setFromUnitVectors(arm.upperAlong, bend.copy(spare).normalize());
    arm.elbow.position.copy(arm.upper).multiplyScalar(stretch);
    along.multiplyScalar(distance).sub(spare).normalize().applyQuaternion(spin.copy(arm.shoulder.quaternion).invert());
    arm.elbow.quaternion.setFromUnitVectors(arm.foreAlong, along);
  }

  function aim() {
    const act = kaelActs[acting];
    for (const name of channelNames) {
      const late = !still && actAge < (act.delay?.[name] ?? 0);
      goalPose[name] = restPose[name] + (late ? 0 : act.pose[name] ?? 0);
    }
    for (const thing of things) {
      const spec = act.props?.[thing.name];
      thing.want = spec && (still || actAge >= (spec.delay ?? 0)) ? 1 : 0;
    }
    if (!still) act.loop(actAge, goalPose);
    if (act.blend) return;
    const strongest = faces.reduce((best, name) => goalPose[name] > goalPose[best] ? name : best);
    for (const name of faces) goalPose[name] = name === strongest && goalPose[name] > 0.5 ? 1 : 0;
  }

  function place(seconds: number) {
    const drift = (name: string) => pose[name as KaelChannel] ?? 0;
    for (const thing of things) {
      const { name, node, now, shade, spot } = thing;
      const size = Math.max(0, thing.shown);
      if (size < 0.02 && !thing.want) {
        node.visible = false;
        thing.age = 0;
        if (shade) shade.visible = false;
        continue;
      }
      const ease = node.visible && !still ? 1 - Math.exp(-seconds * 12) : 1;
      now.at.lerp(spare.set(...spot.at), ease);
      now.turn.lerp(spare.set(...spot.turn), ease);
      now.size += ((spot.size ?? 1) - now.size) * ease;
      node.visible = true;
      node.position.copy(now.at);
      node.position.x += drift(`${name}X`);
      node.position.y += drift(`${name}Y`) + wave(2.8, -now.at.x) * (thing.frame === 'air' ? 0.02 : 0.006);
      turn(node, now.turn.x, now.turn.y, now.turn.z + drift(`${name}Tilt`));
      node.scale.setScalar(Math.max(0.0001, size * now.size));
      if (shade) {
        shade.visible = true;
        shade.position.set(now.at.x + 0.04, 0.003, now.at.z - 0.06);
        shade.scale.set(1.5 * size, 0.62 * size, 1);
        shade.material.opacity = 0.62 * clamp(size, 0, 1);
      }
      thing.age += seconds;
      thing.move(still ? 3.2 : thing.age, spot);
    }
  }

  function moveBody() {
    const breath = wave(3.6);
    const squash = pose.hipsUp * 0.05 + breath * 0.012;
    turn(at.head, pose.headX, pose.headY, pose.headZ);
    at.head.position.y = home.head.y + pose.headUp * 0.05 + squash;
    turn(at.chest, pose.chestX, pose.chestY, pose.chestZ);
    at.torso.scale.set(1 - squash * 0.6 + breath * 0.012, 1 + squash, 1 - squash * 0.6 + breath * 0.014);
    at.hips.position.y = home.hips.y + Math.max(-0.02, pose.hipsUp * 0.14) + Math.max(0, pose.hop);
    at.chest.updateWorldMatrix(true, false);
    for (const name of ['body', 'lap', 'floor'] as const) frames[name].updateWorldMatrix(true, false);
    const sway = wave(3.6, 0.6) * 0.012;
    reachWith(arms[0]!, pose.handLX, pose.handLY + sway, pose.handLZ, pose.chinL, pose.gripL);
    reachWith(arms[1]!, pose.handRX, pose.handRY + sway * (1 - clamp(pose.chinR, 0, 1)), pose.handRZ, pose.chinR, pose.gripR);
    turn(at.legL, -pose.legL, 0, 0);
    turn(at.legR, -pose.legR, 0, 0);
  }

  function moveEyes() {
    const shut = blink >= 0 ? Math.sin(clamp(blink / blinkLength, 0, 1) * Math.PI) : 0;
    const total = Math.max(1, faces.reduce((sum, name) => sum + clamp(pose[name], 0, 1), 0));
    const heart = clamp(pose.heart, 0, 1);
    for (const { weights, shapes, right } of eyes) {
      const wink = right ? clamp(pose.wink, 0, 1) : 0;
      for (const name of faces) weights[shapes[name]] = clamp(pose[name], 0, 1) / total * (1 - shut) * (1 - wink);
      weights[shapes.calm]! += wink * (1 - shut);
      weights[shapes.shut] = shut;
      weights[shapes.lookL] = Math.max(0, -pose.lookX);
      weights[shapes.lookR] = Math.max(0, pose.lookX);
      weights[shapes.lookU] = Math.max(0, pose.lookY);
      weights[shapes.lookD] = Math.max(0, -pose.lookY);
    }
    const magnified = 1 + 0.34 * clamp(pose.zoom, 0, 1.1);
    at.eyeL.scale.set(1, 1 - shut * 0.25, 1);
    at.eyeR.scale.set(magnified, magnified * (1 - shut * 0.25), 1);
    eyeGlow.color.set('#ffc588').lerp(blush, heart).multiplyScalar(0.62 - clamp(pose.open, 0, 1) * 0.30 - shut * 0.2 + heart * 0.12);
    eyeLight.color.set('#fffaf0').lerp(rose, heart);
  }

  function moveSky() {
    at.sun.position.copy(home.sun).addScaledVector(sunClimb, pose.rise);
    sun.sunAt.value.copy(at.sun.position);
    sun.sunLevel.value = Math.max(0, pose.sun);
    const hop = Math.max(0, pose.hop);
    const rise = pose.headUp * 0.05 + pose.hipsUp * 0.1 + hop * 0.8;
    lift.copy(earPoint).applyQuaternion(at.head.quaternion).applyQuaternion(at.chest.quaternion).sub(earPoint).multiplyScalar(0.85);
    lift.y += rise;
    frames.air.position.copy(lift);
    const popped = Math.max(0.0001, pose.bubble);
    at.bubble.visible = popped > 0.02;
    at.bubble.scale.setScalar(popped);
    at.bubble.position.copy(home.bubble).add(lift);
    at.bubble.position.y += wave(2.8) * 0.018;
    turn(at.bubble, 0, 0, (1 - popped) * 24 + wave(4.2) * 1.4);
    for (const [index, name] of (['dot0', 'dot1', 'dot2'] as const).entries()) {
      const up = Math.max(0, wave(1.25, index * 0.85));
      at[name].position.y = home[name].y + up * up * 0.075;
      at[name].scale.setScalar(1 + up * 0.10);
    }
    shadow.scale.set(2.75 - pose.hipsUp * 0.25 - hop * 0.9, 1.75 - pose.hipsUp * 0.2 - hop * 0.6, 1);
    shadow.material.opacity = 0.62 - Math.max(0, pose.hipsUp) * 0.12 - hop * 0.5;
  }

  function apply() {
    moveBody();
    moveEyes();
    moveSky();
  }

  function settle() {
    aim();
    Object.assign(pose, goalPose);
    for (const name of channelNames) speed[name] = 0;
    for (const thing of things) {
      thing.shown = thing.want;
      thing.pace = 0;
      for (const side of sides) {
        const hand = thing.hands[side];
        const grip = thing.spot.grips?.[side];
        hand.held = grip ? thing.want : 0;
        hand.pull = 0;
        if (grip) hand.at.set(...grip);
      }
    }
  }

  function enter(next: KaelStateName, lasts: number) {
    actEnds = lasts;
    if (next === acting) {
      if (lasts < Infinity) actAge = 0;
      return;
    }
    acting = next;
    actAge = 0;
    const act = kaelActs[next];
    for (const thing of things) {
      const spec = act.props?.[thing.name];
      if (spec) thing.spot = { ...holdables[thing.name], ...spec };
    }
    if (still) {
      settle();
      return;
    }
    for (const name of channelNames) speed[name] += act.enter?.[name] ?? 0;
    if (next === 'idle') speed.headUp += 1.4;
    blink = 0;
  }

  function advance(seconds: number) {
    clock += seconds;
    actAge += seconds;
    if (actAge > actEnds) enter(standing, Infinity);
    aim();
    for (const thing of things) {
      thing.pace += (230 * (thing.want - thing.shown) - 2 * 0.56 * Math.sqrt(230) * thing.pace) * seconds;
      thing.shown += thing.pace * seconds;
      for (const side of sides) {
        const hand = thing.hands[side];
        const grip = thing.spot.grips?.[side];
        if (grip) hand.at.lerp(spare.set(...grip), hand.held < 0.002 ? 1 : 1 - Math.exp(-seconds * 12));
        hand.pull += (75 * ((grip ? thing.want : 0) - hand.held) - 2 * 0.9 * Math.sqrt(75) * hand.pull) * seconds;
        hand.held += hand.pull * seconds;
      }
    }
    for (const name of channelNames) {
      const [stiffness, damping] = kaelChannels[name];
      speed[name] += (stiffness * (goalPose[name] - pose[name]) - 2 * damping * Math.sqrt(stiffness) * speed[name]) * seconds;
      pose[name] += speed[name] * seconds;
    }
    if (blink >= 0) {
      blink += seconds;
      if (blink > blinkLength) blink = -1;
    } else if (!still && clock > blinkAt && pose.calm < 0.3 && pose.heart < 0.3 && pose.squeeze < 0.3) {
      blink = 0;
      blinkAt = clock + (Math.random() < 0.22 ? 0.3 : 2.4 + Math.random() * 2.6);
    }
  }

  if (still) settle();
  place(0);
  apply();
  return {
    root,
    hold: next => {
      standing = next;
      enter(next, Infinity);
    },
    play: next => enter(next, kaelActs[next].lasts ?? momentLength),
    update: seconds => {
      const span = Math.min(seconds, longestUpdate);
      for (let left = span; left > 1e-6; left -= step) advance(Math.min(left, step));
      place(span);
      apply();
    },
  };
}
