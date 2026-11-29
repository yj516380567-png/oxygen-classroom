import * as T from "three";
import type { LightingMood } from "./officeData";
import { mountGlbSlot } from "./officeGlbLoader";

function seededRandom(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
}

export function gardenGrass() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  const random = seededRandom(710);
  ctx.fillStyle = "#86a065";
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 650; i++) {
    ctx.fillStyle = i % 3 ? "#4e6c3810" : "#d2cb8b20";
    const x = random() * 512;
    const y = random() * 512;
    const radius = 6 + random() * 29;
    for (const dx of [-512, 0, 512]) for (const dy of [-512, 0, 512]) {
      const px = x + dx;
      const py = y + dy;
      if (px < -radius || px > 512 + radius || py < -radius || py > 512 + radius) continue;
      ctx.beginPath();
      ctx.ellipse(px, py, radius, radius * 0.76, 0, 0, 2 * Math.PI);
      ctx.fill();
    }
  }
  const grassColors = ["#4e713d7a", "#668b4f9c", "#bdd09475", "#a9be7e80", "#d6c68a65"];
  for (let i = 0; i < 24500; i++) {
    const x = random() * 512;
    const y = random() * 512;
    ctx.strokeStyle = grassColors[i % grassColors.length];
    ctx.lineWidth = 0.45 + random() * 0.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (random() - 0.5) * 4, y - 1 - 4 * random());
    ctx.stroke();
  }
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}

const skyByMood: Record<LightingMood, [number, number, number]> = {
  morning: [0x91bcd7, 0xe2edf0, 0xf7f6ed],
  afternoon: [0x8db4cc, 0xe2e9e4, 0xfff6ea],
  evening: [0x273f64, 0x6d829f, 0xa6968d],
};

export function buildGarden(
  surroundings: T.Group, courtyard: T.Scene,
  options: { width: number; grass: T.Texture; wood: T.Material; signal: AbortSignal },
) {
  const { width, grass, wood, signal } = options;
  const materials: T.Material[] = [];
  function standard(parameters: T.MeshStandardMaterialParameters) {
    const material = new T.MeshStandardMaterial(parameters);
    materials.push(material);
    return material;
  }

  const skyMaterial = new T.ShaderMaterial({
    side: T.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { upper: { value: new T.Color() }, horizon: { value: new T.Color() }, haze: { value: new T.Color() } },
    vertexShader: `
      varying vec3 skyPosition;
      void main() {
        skyPosition = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 upper, horizon, haze;
      varying vec3 skyPosition;
      void main() {
        vec3 d = normalize(skyPosition);
        float elevation = max(d.y, 0.0);
        vec3 color = mix(horizon, upper, smoothstep(0.02, 0.68, elevation));
        float wisps = sin(d.x * 15.0 + d.z * 7.0) + 0.45 * sin(d.x * 32.0 - d.z * 15.0);
        float cloud = smoothstep(0.63, 1.3, wisps) * (1.0 - smoothstep(0.015, 0.071, abs(elevation - 0.17)));
        color = mix(color, haze, cloud * 0.28 + (1.0 - smoothstep(0.0, 0.16, elevation)) * 0.35);
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const sky = new T.Mesh(new T.SphereGeometry(48, 40, 20), skyMaterial);
  sky.position.z = 7;
  sky.renderOrder = -20;
  sky.raycast = () => {};
  surroundings.add(sky);

  function heightAt(x: number, z: number) {
    const hill = 0.35 + Math.sin(x * 0.32 + z * 0.14) * 0.28 + Math.cos(z * 0.49) * 0.22;
    const beyond = Math.max(Math.abs(x) - width / 2, z - 14.1);
    const blend = T.MathUtils.smoothstep(beyond, 0.3, 8);
    return -0.18 + blend * hill;
  }

  const terrain = new T.PlaneGeometry(75, 48, 70, 46);
  terrain.rotateX(-Math.PI / 2);
  terrain.translate(0, 0, 27.5);
  const vertices = terrain.attributes.position;
  const uvs = terrain.attributes.uv;
  const tones = [];
  const base = new T.Color();
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i);
    const z = vertices.getZ(i);
    vertices.setY(i, heightAt(x, z));
    uvs.setXY(i, x * 0.31, z * 0.31);
    const variation = 0.5 + 0.5 * Math.sin(x * 0.34 + z * 0.29);
    base.set(0xd0dec8).lerp(new T.Color(0xf0edda), variation);
    tones.push(base.r, base.g, base.b);
  }
  terrain.setAttribute("color", new T.Float32BufferAttribute(tones, 3));
  terrain.computeVertexNormals();
  const ground = new T.Mesh(terrain, standard({ map: grass, vertexColors: true, roughness: 0.99 }));
  ground.receiveShadow = true;
  surroundings.add(ground);

  const pathPositions: number[] = [];
  const path = new T.CatmullRomCurve3([
    new T.Vector3(-12, 0, 15.8), new T.Vector3(-5.7, 0, 15.7),
    new T.Vector3(-1.5, 0, 18.0), new T.Vector3(0.8, 0, 22.7),
    new T.Vector3(6, 0, 25), new T.Vector3(14, 0, 26.3),
  ]);
  for (let i = 0; i < 55; i++) {
    const point = path.getPoint(i / 54);
    const tangent = path.getTangent(i / 54);
    for (const side of [-0.66, 0.66]) {
      const x = point.x + tangent.z * side;
      const z = point.z - tangent.x * side;
      pathPositions.push(x, heightAt(x, z) + 0.029, z);
    }
  }
  const pathIndices = [];
  for (let i = 0; i < 108; i += 2) pathIndices.push(i, i + 2, i + 1, i + 1, i + 2, i + 3);
  const pathGeometry = new T.BufferGeometry();
  pathGeometry.setAttribute("position", new T.Float32BufferAttribute(pathPositions, 3));
  pathGeometry.setIndex(pathIndices);
  pathGeometry.computeVertexNormals();
  const pathMesh = new T.Mesh(pathGeometry, standard({ color: 0xcabc9f, roughness: 0.96, side: T.DoubleSide }));
  pathMesh.receiveShadow = true;
  surroundings.add(pathMesh);

  const pavilion = new T.Group();
  pavilion.position.set(0.9, heightAt(0.9, 23.4), 23.4);
  pavilion.rotation.y = -0.15;
  surroundings.add(pavilion);
  function board(x: number, y: number, z: number, w: number, h: number, d: number, material = wood) {
    const element = new T.Mesh(new T.BoxGeometry(w, h, d), material);
    element.position.set(x, y, z);
    element.receiveShadow = true;
    pavilion.add(element);
  }
  const pavilionFloor = standard({ color: 0xb59876, roughness: 0.83 });
  const roofMat = standard({ color: 0x9b8b71, roughness: 0.80, flatShading: true });
  board(0, 0.15, 0, 4.45, 0.24, 3.07, pavilionFloor);
  for (const x of [-1.86, 1.86]) for (const z of [-1.21, 1.21]) board(x, 1.31, z, 0.19, 2.34, 0.19);
  for (const z of [-1.30, 1.30]) board(0, 2.39, z, 4.35, 0.17, 0.16);
  for (const x of [-1.95, 1.95]) board(x, 2.39, 0, 0.16, 0.16, 2.61);
  board(0, 0.16, -1.72, 2.20, 0.14, 0.56, pavilionFloor);
  board(0, 0.09, -2.11, 2.20, 0.10, 0.46, pavilionFloor);
  board(0, 0.60, 1.19, 3.28, 0.12, 0.62);
  for (const x of [-1.38, 1.38]) board(x, 0.43, 1.19, 0.14, 0.36, 0.54);
  const roof = new T.BufferGeometry();
  roof.setAttribute("position", new T.Float32BufferAttribute([
    -2.36, 2.46, -1.65, 2.36, 2.46, -1.65, 2.36, 2.46, 1.65, -2.36, 2.46, 1.65,
    -1.12, 3.17, 0, 1.12, 3.17, 0,
  ], 3));
  roof.setIndex([0, 4, 5, 0, 5, 1, 1, 5, 2, 2, 5, 4, 2, 4, 3, 3, 4, 0]);
  roof.computeVertexNormals();
  pavilion.add(new T.Mesh(roof, roofMat));
  for (const z of [-1.65, 1.65]) board(0, 2.46, z, 4.74, 0.10, 0.11);
  for (const x of [-2.34, 2.34]) board(x, 2.46, 0, 0.11, 0.10, 3.39);
  mountGlbSlot("prop_garden_pavilion", pavilion, {
    targetWidth: 4.74,
    fitHeight: 3.16,
    castShadow: false,
    placeholders: [...pavilion.children],
    fits: ({ x, y, z }) => x >= 3.7 && x < 5.6 && y > 2.8 && z >= 2 && z < 4.8,
    signal,
  });

  const trees = [
    [-8.2, 17.0, 4.7, 0.3], [8.7, 18.9, 4.9, 2.0], [-5.9, 21.6, 4.2, -1.0],
    [5.4, 22.7, 4.4, 1.1], [-12.5, 23.4, 5.8, -0.7], [12.7, 23.7, 5.4, -1.2],
    [-3.8, 31.5, 6.5, 2.5], [4.3, 34.2, 6.1, 1.5], [-15.3, 33.7, 7.1, 0.9],
    [15.7, 31.9, 6.4, 0.1], [-16.1, 13.8, 5.2, 0.5], [16.1, 13.6, 5.2, 1.9],
  ] as const;
  const treeTints = [0xffffff, 0xf3f9ea, 0xfaf6e8, 0xedf6e4];
  trees.forEach(([x, z, height, yaw], index) => {
    const tree = new T.Group();
    tree.position.set(x, heightAt(x, z), z);
    tree.rotation.y = yaw;
    surroundings.add(tree);
    mountGlbSlot("prop_courtyard_tree", tree, {
      targetHeight: height,
      tintHex: treeTints[index % treeTints.length],
      castShadow: false,
      signal,
    });
  });

  const random = seededRandom(619);
  const shrubMaterial = standard({ roughness: 0.86, metalness: 0.01 });
  const foliageGeometry = new T.DodecahedronGeometry(1, 1);
  const palette = [0x688d50, 0x7ba05d, 0x8db06c, 0x5c7f47, 0x9bbb79].map((hex) => new T.Color(hex));
  const dummy = new T.Object3D();
  function plantBorder(parent: T.Object3D, beds: { x: number; z: number; size: number }[], onLawn: boolean) {
    const puffCount = 26;
    const mesh = new T.InstancedMesh(foliageGeometry, shrubMaterial, beds.length * puffCount);
    mesh.raycast = () => {};
    mesh.receiveShadow = true;
    beds.forEach(({ x, z, size }, index) => {
      const y = onLawn ? 0.02 : heightAt(x, z);
      for (let puff = 0; puff < puffCount; puff++) {
        const angle = random() * Math.PI * 2;
        const spread = Math.sqrt(random());
        const radius = size * spread * 0.52;
        const r = size * (0.14 + (1 - spread * 0.55) * (0.10 + random() * 0.14));
        dummy.position.set(
          x + Math.cos(angle) * radius,
          y + r * (0.55 + (1 - spread * spread) * (0.45 + random() * 0.55)),
          z + Math.sin(angle) * radius,
        );
        dummy.rotation.set(random() * 0.6, angle, random() * 0.6);
        dummy.scale.set(r * (0.95 + random() * 0.25), r * (0.72 + random() * 0.22), r * (0.92 + random() * 0.24));
        dummy.updateMatrix();
        mesh.setMatrixAt(index * puffCount + puff, dummy.matrix);
        mesh.setColorAt(index * puffCount + puff, palette[Math.floor(random() * palette.length)]);
      }
    });
    mesh.computeBoundingSphere();
    parent.add(mesh);
  }
  const borderBeds = Array.from({ length: 17 }, (_, i) => ({
    x: -11.4 + i * 1.36, z: 15.8 + random() * 0.65, size: 0.68 + random() * 1.05,
  }));
  for (let i = 0; i < 18; i++) {
    borderBeds.push({ x: -14.8 + 1.67 * i, z: 28.6 + random() * 4.6, size: 1.55 + random() * 2.1 });
  }
  plantBorder(surroundings, borderBeds, false);
  // Keep courtyard border shrubs strictly INSIDE the actual playground fence [-12.55..+10.05] (never floating outside Diorama!)
  const yardBeds = [
    { x: -12.45, z: 14.75, size: 0.54 },
    { x: -12.48, z: 13.85, size: 0.46 },
    { x: -12.46, z: 11.10, size: 0.44 },
    { x: 9.95, z: 14.80, size: 0.56 },
    { x: 9.98, z: 13.95, size: 0.48 },
    { x: 9.96, z: 11.45, size: 0.46 },
    { x: 8.65, z: 14.92, size: 0.50 },
    { x: -5.45, z: 14.92, size: 0.48 },
  ];
  plantBorder(courtyard, yardBeds, true);

  function setMood(mood: LightingMood) {
    const [upper, horizon, haze] = skyByMood[mood];
    skyMaterial.uniforms.upper.value.set(upper);
    skyMaterial.uniforms.horizon.value.set(horizon);
    skyMaterial.uniforms.haze.value.set(haze);
  }
  setMood("afternoon");
  return {
    setMood,
    dispose: () => {
      skyMaterial.dispose();
      for (const material of materials) material.dispose();
    },
  };
}
