import * as T from "three";
import { printFeeds } from "./power-on";
import { neon } from "./neon";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

// A studio environment with narrow strip lights. The metal and glass share the same reflections.
export function studio() {
  const width = 512,
    height = width / 2;
  const data = new Uint16Array(width * height * 4);
  const lights = [
    [0.18, 0.62, 0.085, 0.012, 5],
    [0.39, 0.59, 0.007, 0.25, 1.15],
    [0.58, 0.59, 0.004, 0.21, 0.8],
    [0.28, 0.68, 0.008, 0.23, 5],
    [0.63, 0.81, 0.16, 0.021, 1.6],
    [0.74, 0.52, 0.14, 0.007, 10],
    [0.95, 0.52, 0.018, 0.18, 7],
    [0.46, 0.34, 0.22, 0.014, 4],
  ];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let value = 0.025 + (0.13 * y) / height;
      for (const [u, v, w, h, energy] of lights) {
        const dx = Math.abs(x / width - u) / w;
        const dy = Math.abs(y / height - v) / h;
        if (dx < 1 && dy < 1) value += energy * (1 - dx ** 6) * (1 - dy ** 6);
      }
      const i = (y * width + x) * 4;
      data[i] = T.DataUtils.toHalfFloat(value * 0.9);
      data[i + 1] = data[i + 2] = T.DataUtils.toHalfFloat(value);
      data[i + 3] = 15360; // IEEE 754 half-precision 1.0
    }
  }
  const env = new T.DataTexture(data, width, height, T.RGBAFormat, T.HalfFloatType);
  env.mapping = T.EquirectangularReflectionMapping;
  env.needsUpdate = true;
  return env;
}

type Point = [number, number, number];

function texture(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d")!);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

export function flareMap() {
  return texture(128, 128, (ctx) => {
    const halo = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    halo.addColorStop(0, "#ffffff");
    halo.addColorStop(0.1, "#ffffffcc");
    halo.addColorStop(0.3, "#ffffff53");
    halo.addColorStop(0.63, "#ffffff12");
    halo.addColorStop(1, "#ffffff00");
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, 128, 128);
  });
}

// Disconnected details move as a unit. Bake their local transforms into one draw per finish.
function batch(group: T.Group) {
  const batches = new Map<T.Material, T.BufferGeometry[]>();
  for (const mesh of group.children.slice()) {
    if (!(mesh instanceof T.Mesh) || mesh.material.transparent) continue;
    mesh.updateMatrix();
    const geometry = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
    if (geometry !== mesh.geometry) mesh.geometry.dispose();
    geometry.applyMatrix4(mesh.matrix);
    if (!batches.has(mesh.material)) batches.set(mesh.material, []);
    batches.get(mesh.material)!.push(geometry);
    group.remove(mesh);
  }
  for (const [material, parts] of batches) {
    group.add(new T.Mesh(mergeGeometries(parts), material));
    parts.forEach((part) => part.dispose());
  }
}

export function hardware() {
  const body = new T.Group();
  const lid = new T.Group(),
    board = new T.Group(),
    base = new T.Group();
  body.add(lid, board, base);
  const metal = (color: number, roughness = 0.22, metalness = 0.88) =>
    new T.MeshStandardMaterial({ color, roughness, metalness });
  const chrome = metal(0xb9c7c9, 0.16);
  const steel = metal(0x586365);
  const graphite = metal(0x171e21, 0.32, 0.62);
  const gold = metal(0xf1b967, 0.28, 0.76);
  const pcb = metal(0x102323, 0.37, 0.42);
  const ink = metal(0x030605, 0.65, 0.06);
  // Fine solder mask grain breaks up the reflected strip lights at macro scale.
  const grain = texture(512, 512, (ctx) => {
    const pixels = ctx.createImageData(512, 512);
    let seed = 41;
    for (let i = 0; i < pixels.data.length; i += 4) {
      seed = Math.imul(seed, 1664525) + 1013904223;
      const n = 130 + (seed >>> 25);
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = n;
      pixels.data[i + 3] = 255;
    }
    ctx.putImageData(pixels, 0, 0);
  });
  grain.wrapS = grain.wrapT = T.RepeatWrapping;
  grain.repeat.set(10, 6);
  pcb.roughnessMap = grain;
  pcb.roughness = 0.64;
  pcb.bumpMap = grain;
  pcb.bumpScale = 0.00085;
  graphite.roughnessMap = grain;
  graphite.roughness = 0.47;
  const clear = new T.MeshPhysicalMaterial({
    color: 0xe7fff9,
    transmission: 1,
    ior: 1.45,
    thickness: 0.055,
    roughness: 0.035,
    envMapIntensity: 0.85,
    clearcoat: 0.3,
    clearcoatRoughness: 0.09,
  });
  // Thin optical cover. Leave depth available for light scattered under the glass.
  const cover = clear.clone();
  cover.color.setHex(0xffffff);
  cover.ior = 1.34;
  cover.thickness = 0.012;
  cover.clearcoat = 0.08;
  cover.roughness = 0.008;
  cover.envMapIntensity = 0.54;
  cover.depthWrite = false;
  cover.transparent = true;
  cover.opacity = 0.44;
  const phosphor = new T.MeshBasicMaterial({ color: 0x57ffcb });
  const trim = new T.MeshBasicMaterial({ color: 0xb6fff0, transparent: true, opacity: 0.63 });
  const glow = flareMap();

  function box(parent: T.Group, mat: T.Material, size: Point, position: Point, r = 0) {
    const geom = r
      ? new RoundedBoxGeometry(...size, r > 0.065 ? 4 : 1, r)
      : new T.BoxGeometry(...size);
    const mesh = new T.Mesh(geom, mat);
    mesh.position.set(...position);
    parent.add(mesh);
    return mesh;
  }
  function round(
    parent: T.Group,
    mat: T.Material,
    x: number,
    y: number,
    z: number,
    r: number,
    h: number,
  ) {
    const mesh = new T.Mesh(new T.CylinderGeometry(r, r, h, 18), mat);
    mesh.position.set(x, y, z);
    parent.add(mesh);
  }
  function label(parent: T.Group, map: T.Texture, width: number, depth: number, pos: Point) {
    const material = new T.MeshBasicMaterial({
      map,
      alphaTest: 0.18,
      alphaToCoverage: true,
      depthWrite: true,
      toneMapped: false,
    });
    const mesh = new T.Mesh(new T.PlaneGeometry(width, depth), material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(...pos);
    parent.add(mesh);
  }
  function halo(parent: T.Group, pos: Point, color: number, scale: number, power: number) {
    const material = new T.SpriteMaterial({
      map: glow,
      color,
      transparent: true,
      opacity: power,
      blending: T.AdditiveBlending,
      depthWrite: false,
    });
    const sprite = new T.Sprite(material);
    sprite.scale.setScalar(scale);
    sprite.position.set(...pos);
    parent.add(sprite);
    return sprite;
  }
  // Spill is parallel to each emitter, so its footprint foreshortens with
  // the faceplate instead of following the camera like a billboard.
  function spill(pos: Point, w: number, h: number, top = false) {
    const material = new T.MeshBasicMaterial({
      map: glow,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      blending: T.AdditiveBlending,
    });
    const panel = new T.Mesh(new T.PlaneGeometry(w, h), material);
    panel.position.set(...pos);
    if (top) panel.rotation.x = -Math.PI / 2;
    board.add(panel);
    return material;
  }
  // Glass plates and machined edge channels.
  box(base, clear, [6.68, 0.24, 3.98], [0, -0.56, 0], 0.115);
  box(base, graphite, [6.4, 0.065, 3.68], [0, -0.45, 0], 0.03);
  box(base, steel, [6.46, 0.04, 3.76], [0, -0.49, 0], 0.018);
  box(lid, cover, [6.68, 0.155, 3.98], [0, 0.655, 0], 0.077);
  for (const side of [-1, 1]) {
    const x = 3.22 * side;
    box(lid, clear, [0.21, 1.08, 3.87], [x, 0.05, 0], 0.09);
    box(lid, steel, [0.024, 0.74, 3.53], [side * 3.1, 0, 0], 0.01);
    for (let i = 0; i < 30; i++) {
      box(lid, graphite, [0.035, 0.48, 0.042], [side * 3.113, 0.025, -1.47 + i * 0.1], 0.017);
    }
    for (const end of [-1, 1]) {
      const px = side * 3.0,
        pz = end * 1.65;
      round(base, steel, px, 0, pz, 0.106, 0.935);
      round(lid, chrome, px, 0.716, pz, 0.112, 0.036);
      round(lid, graphite, px, 0.737, pz, 0.072, 0.009);
      box(lid, steel, [0.09, 0.012, 0.02], [px, 0.743, pz]).rotation.y = side * 0.75;
    }
    box(lid, chrome, [6.35, 0.027, 0.04], [0, 0.68, 1.967 * side], 0.012);
    box(base, trim, [6.3, 0.021, 0.04], [0, -0.54, 1.984 * side], 0.01);
    box(lid, trim, [0.025, 0.03, 3.63], [side * 3.33, 0.63, 0], 0.01);
    box(lid, clear, [0.24, 0.85, 0.15], [side * 3, 0.02, 1.87], 0.061);
  }
  box(lid, clear, [6.32, 0.95, 0.15], [0, 0.04, -1.86], 0.07);
  box(board, pcb, [6.08, 0.1, 3.46], [0, -0.31, 0], 0.045);
  box(board, steel, [6.08, 0.035, 3.47], [0, -0.36, 0], 0.015);

  // The trace network is etched into the board, under the discrete components.
  const traces = texture(3072, 1728, (ctx) => {
    ctx.save();
    ctx.scale(2, 2);
    ctx.lineWidth = 2;
    for (let i = 0; i < 90; i++) {
      const x = 62 + i * 15.8;
      const y = 390 + ((i * 33) % 154);
      ctx.beginPath();
      ctx.moveTo(x, 808);
      ctx.lineTo(x, y);
      ctx.lineTo(x + (x < 768 ? 1 : -1) * 145, y - 145);
      ctx.lineTo(x + (x < 768 ? 1 : -1) * 145, 60 + (i % 9) * 29);
      ctx.strokeStyle = i % 5 === 0 ? "#a59d6f" : "#539e91";
      ctx.stroke();
    }
    ctx.clearRect(150, 542, 345, 54);
    ctx.clearRect(150, 590, 60, 220);
    ctx.clearRect(417, 466, 102, 100);
    ctx.restore();
    // Plated vias and component legends share the trace atlas.
    ctx.scale(3072 / 6.03, 1728 / 3.42);
    ctx.translate(3.015, 1.71);
    printFeeds(ctx);
    for (let i = 0; i < 120; i++) {
      const x = -2.879 + (i % 30) * 0.192,
        z = 0.465 + Math.floor(i / 30) * 0.097;
      if (x < -0.95 && x > -2.46) continue;
      for (const [r, c] of [
        [0.021, "#9f9567"],
        [0.013, "#182626"],
        [0.008, "#040908"],
      ] as const) {
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.arc(x, z, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.strokeStyle = "#bddece";
    ctx.fillStyle = "#c7d9c4";
    ctx.scale(0.001, 0.001);
    ctx.font = "bold 53px monospace";
    ctx.fillText("J1  •  ETH", -2680, 1130);
    ctx.fillText("R17", -2210, 860);
    ctx.fillText("C42", -2690, 750);
    ctx.fillText("TX+", -2530, 1270);
    ctx.lineWidth = 4;
    ctx.strokeRect(-2700, 815, 204, 120);
    ctx.strokeRect(-2210, 900, 212, 114);
    ctx.strokeRect(-2450, 1170, 248, 363);
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = "#ad945c";
      ctx.beginPath();
      ctx.arc(-2140 + i * 82, 680, 17, 0, 2 * Math.PI);
      ctx.fill();
      ctx.fillStyle = "#071112";
      ctx.beginPath();
      ctx.arc(-2140 + i * 82, 680, 10, 0, 2 * Math.PI);
      ctx.fill();
    }
  });
  label(board, traces, 6.03, 3.42, [0, -0.252, 0]);
  const ceramic = metal(0x896142, 0.48, 0.15);
  const solder = metal(0x9caeb2, 0.32, 0.78);
  for (const [x, z] of [
    [-2.6, 0.875],
    [-2.103, 0.957],
    [-2.66, 1.25],
    [-2.035, 1.24],
  ]) {
    box(board, z < 0.9 ? ceramic : graphite, [0.144, 0.063, 0.078], [x, -0.215, z], 0.007);
    for (const dir of [-1, 1]) {
      box(board, solder, [0.04, 0.069, 0.081], [x + dir * 0.067, -0.216, z], 0.008);
      box(board, gold, [0.058, 0.01, 0.093], [x + dir * 0.074, -0.25, z], 0.003);
    }
  }
  for (const x of [-2.32, -1.03]) {
    const z = x === -2.32 ? 1.36 : 0.21;
    round(board, gold, x, -0.247, z, 0.04, 0.016);
    round(board, solder, x, -0.237, z, 0.026, 0.008);
  }
  // Narrow moulded ribs and guide slots under the contact springs.
  for (let k = 0; k < 8; k++) {
    const x = -2.32 + (k - 3.5) * 0.092;
    box(board, graphite, [0.054, 0.04, 0.325], [x, 0.331, 1.641], 0.006);
    box(board, gold, [0.031, 0.02, 0.104], [x, 0.088, 1.471], 0.006);
    box(board, steel, [0.053, 0.009, 0.094], [x, -0.251, 1.571], 0.003);
  }
  const shutter = new T.Group();
  board.add(shutter);
  const lamps: {
    led: T.MeshStandardMaterial;
    light: T.MeshBasicMaterial;
    strip: T.MeshBasicMaterial;
    pin: T.MeshBasicMaterial;
  }[] = [];
  for (let i = 0; i < 5; i++) {
    const x = (i - 2) * 1.16;
    // Eight recessed contacts, stamped metal shield and the notch for the plug latch.
    box(i === 0 ? shutter : board, ink, [1.12, 0.83, 0.84], [x, 0.115, 1.045], 0.042);
    box(board, graphite, [1.12, 0.145, 1.19], [x, 0.419, 1.288], 0.04);
    box(board, steel, [1.1, 0.045, 1.13], [x, 0.49, 1.271], 0.02);
    box(board, chrome, [1.13, 0.06, 0.066], [x, 0.47, 1.89], 0.018);
    box(board, chrome, [1.13, 0.068, 0.067], [x, -0.31, 1.89], 0.018);
    for (const dir of [-1, 1]) {
      box(board, chrome, [0.045, 0.78, 0.08], [x + dir * 0.545, 0.08, 1.89], 0.014);
      box(board, graphite, [0.115, 0.7, 0.48], [x + dir * 0.475, 0.07, 1.67], 0.02);
      box(board, ink, [0.31, 0.178, 0.46], [x + dir * 0.329, -0.194, 1.68], 0.013);
      box(board, steel, [0.283, 0.028, 0.034], [x + dir * 0.334, -0.102, 1.901], 0.011);
      box(board, ink, [0.18, 0.092, 0.055], [x + dir * 0.399, 0.402, 1.9], 0.015);
    }
    for (let k = 0; k < 8; k++) {
      const pin = x + (k - 3.5) * 0.092;
      box(board, gold, [0.037, 0.04, 0.426], [pin, 0.202, 1.666], 0.005).rotation.x = -0.65;
      box(board, gold, [0.037, 0.095, 0.027], [pin, 0.301, 1.875], 0.004);
    }
    const led = new T.MeshStandardMaterial({
      color: 0x183932,
      roughness: 0.23,
      metalness: 0.12,
      emissive: 0x7affd8,
    });
    box(board, led, [0.122, 0.046, 0.024], [x - 0.396, 0.408, 1.933], 0.01);
    box(board, led, [0.083, 0.035, 0.02], [x + 0.404, 0.408, 1.933], 0.009);
    box(board, ink, [0.565, 0.038, 0.142], [x, 0.533, 1.422], 0.018);
    box(board, led, [0.45, 0.023, 0.058], [x, 0.558, 1.422], 0.011);
    // Stamped seams, locating slots and retention tabs on the socket shield.
    for (const dir of [-1, 1]) {
      box(board, steel, [0.024, 0.008, 0.68], [x + dir * 0.516, 0.494, 1.15], 0.003);
      box(board, ink, [0.065, 0.016, 0.106], [x + dir * 0.449, 0.492, 1.48], 0.008);
      box(board, chrome, [0.086, 0.034, 0.279], [x + dir * 0.495, 0.498, 1.724], 0.01);
      box(board, steel, [0.034, 0.215, 0.015], [x + dir * 0.544, 0.196, 1.929], 0.006);
      box(board, steel, [0.14, 0.023, 0.34], [x + dir * 0.242, -0.252, 1.663], 0.009);
    }
    lamps.push({
      led,
      light: spill([x - 0.396, 0.408, 1.948], 0.44, 0.32),
      pin: spill([x + 0.404, 0.408, 1.946], 0.28, 0.2),
      strip: spill([x, 0.572, 1.422], 1.26, 0.53, true),
    });
    for (let k = 0; k < 3; k++) {
      box(board, graphite, [0.12, 0.044, 0.07], [x - 0.36 + k * 0.36, 0.518, 1.16]);
    }
  }
  for (const dir of [-1, 1]) {
    box(base, phosphor, [0.029, 0.043, 3.54], [dir * 3.18, -0.422, 0], 0.014);
    box(board, steel, [0.05, 0.09, 3.17], [dir * 2.941, -0.137, 0]);
    for (let i = 0; i < 32; i++) {
      box(board, chrome, [0.03, 0.04, 0.017], [dir * 2.961, -0.087, -1.45 + i * 0.095]);
    }
    for (let i = 0; i < 10; i++) {
      box(board, gold, [0.042, 0.05, 0.19], [dir * (1.17 + i * 0.144), -0.18, -1.552]);
    }
  }
  box(base, phosphor, [6.18, 0.028, 0.025], [0, -0.41, 1.97], 0.012);
  box(lid, trim, [6.36, 0.012, 0.012], [0, 0.65, -1.985]);
  const text = texture(3200, 240, (ctx) => {
    ctx.scale(2, 2);
    ctx.fillStyle = "#e5fff7";
    ctx.font = "600 43px monospace";
    ctx.textAlign = "center";
    for (let i = 0; i < 5; i++) ctx.fillText(`ether${i + 1}`, 160 + i * 320, 76);
  });
  label(board, text, 5.8, 0.435, [0, 0.538, 0.91]);

  const processor = new T.Group();
  board.add(processor);
  // Expose the socket and contact array as the package lifts off the board.
  box(board, ink, [1.86, 0.06, 1.86], [0, -0.224, -0.54], 0.028);
  for (let x = 0; x < 10; x++) {
    for (let i = 0; i < 10; i++)
      box(board, gold, [0.061, 0.024, 0.061], [(x - 4.5) * 0.156, -0.19, (i - 4.5) * 0.156 - 0.54]);
  }
  // Controller package, contact pads, capacitors and heat sinks.
  box(processor, chrome, [1.81, 0.12, 1.81], [0, -0.175, -0.54], 0.055);
  box(processor, graphite, [1.74, 0.22, 1.74], [0, -0.018, -0.54], 0.06);
  box(processor, steel, [1.55, 0.085, 1.55], [0, 0.111, -0.54], 0.041);
  box(processor, ink, [1.49, 0.095, 1.49], [0, 0.132, -0.54], 0.035);
  for (const dir of [-1, 1]) {
    for (let k = 0; k < 21; k++) {
      box(board, gold, [0.185, 0.05, 0.033], [dir * 0.95, -0.118, k * 0.076 - 1.31]);
      box(board, gold, [0.033, 0.05, 0.185], [k * 0.076 - 0.76, -0.118, -0.54 + dir * 0.95]);
    }
    for (let k = 0; k < 3; k++) {
      const z = -1.24 + k * 0.54;
      box(board, ink, [0.88, 0.226, 0.42], [dir * 1.673, -0.12, z], 0.035);
      box(board, steel, [0.77, 0.04, 0.27], [dir * 1.673, 0.002, z]);
      for (let j = 0; j < 7; j++) {
        box(board, graphite, [0.052, 0.08, 0.35], [dir * (1.35 + j * 0.11), 0.05, z]);
      }
      round(board, graphite, 2.52 * dir, -0.025, z, 0.194, 0.48);
      round(board, chrome, 2.52 * dir, 0.221, z, 0.18, 0.036);
      round(board, steel, 2.52 * dir, 0.243, z, 0.134, 0.016);
      box(board, graphite, [0.24, 0.015, 0.024], [2.52 * dir, 0.258, z]);
    }
    for (let k = 0; k < 14; k++) {
      const x = dir * (1.22 + k * 0.117);
      const z = dir < 0 && k === 0 ? 0.268 : 0.365;
      box(board, graphite, [0.065, 0.083, 0.119], [x, -0.21, z], 0.006);
      for (const dz of [-0.053, 0.053])
        box(board, solder, [0.069, 0.088, 0.028], [x, -0.21, z + dz], 0.004);
    }
    box(board, phosphor, [0.031, 0.03, 2.23], [dir * 2.88, -0.21, -0.494]);
  }
  const path = new T.CatmullRomCurve3([
    new T.Vector3(-2.32, 0.58, 1.422),
    new T.Vector3(-1.94, 0.59, 1.28),
    new T.Vector3(-1.79, 0.58, 1.08),
    new T.Vector3(-1.79, 0.56, 0.68),
    new T.Vector3(-1.6, 0.29, 0.46),
    new T.Vector3(-1.05, 0.39, 0.38),
    new T.Vector3(-0.74, 0.32, 0.12),
    new T.Vector3(-0.58, 0.26, -0.41),
  ]);
  // The spline guides a short packet of scattered light. It is never drawn.
  const packet = Array.from({ length: 6 }, (_, i) =>
    halo(board, [0, 0, 0], i ? 0x49ffce : 0xbcffec, 0.42 - i * 0.037, 0),
  );
  const routes = [-1, 1].map((dir) => {
    const color = dir === -1 ? 0xff9951 : 0x68ffcf;
    const curve = new T.CatmullRomCurve3([
      new T.Vector3(2.32 * dir, 0.04, 1.77),
      new T.Vector3(2.32 * dir, 0.03, 2.38),
      new T.Vector3(1.7 * dir, -0.36, 2.93),
      new T.Vector3(0, -0.83, 3),
      new T.Vector3(-1.2 * dir, -1.15, 3.8),
      new T.Vector3(-1.62 * dir, -1.85, 5.2),
    ]);
    const material = new T.MeshBasicMaterial({ color, toneMapped: false, transparent: true });
    const beam = new T.Mesh(new T.TubeGeometry(curve, 64, 0.024, 8), material);
    const aura = halo(body, [2.32 * dir, 0.04, 2.05], color, 1.4, 1);
    body.add(beam);
    return { beam, aura, curve };
  });
  for (const part of [base, board, lid, processor]) batch(part);
  const mark = neon(processor, board);
  return { body, board, lid, cover, base, shutter, processor, lamps, packet, path, routes, mark };
}
