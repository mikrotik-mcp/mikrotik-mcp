import { powerOn, portArrival } from "./power-on";
import { portFlight } from "./port-flight";
import * as T from "three";
import { hardware, studio } from "./hardware";
import type { Framing } from "./flight";
import { mix } from "./flight";

import { createHologram } from "./hologram";
import { optics } from "./optics";

type Pose = {
  frame: Framing;
  progress: number;
  portrait: boolean;
  enter: number;
  logoSize: number;
  pointerX: number;
  pointerY: number;
  route: number;
  clock: number;
  illuminated: boolean;
  flight: number;
  returning: boolean;
};

// Orbit, pitch, roll, framing, aim x/y/z, and separation. Each row corresponds
// to one landmark measured by Journey, so wrapping prose never changes the cut.
const shots = [
  [-0.61, 0.53, -0.056, 1, 0, -0.31, 0, 0],
  [-0.39, 0.27, 0.046, 0.93, -0.19, 0.03, 0.44, 0.045],
  [0.44, 0.43, 0, 1.25, 0, 0.2, 0, 1],
  [0.84, 1.24, -0.26, 1.03, 0, 0, 0, 0.68],
  [0.58, 0.56, -0.105, 1.02, 0, -0.12, 0, 0.16],
  [-0.22, 0.25, 0.045, 0.94, 0, 0, 0.42, 0],
  [0.32, 0.4, 0, 1.12, 0, 0.07, 0, 0.43],
  [-0.77, 0.68, -0.15, 1.12, 0, 0.07, 0, 0.62],
  [-0.23, 1.19, -0.15, 1.12, 0, 0.02, -0.1, 0.81],
  [0.49, 0.48, 0.07, 1.16, 0.03, 0.34, -0.18, 1.1],
  [0.75, 0.33, 0.035, 1.34, 0, 0.2, 0, 1.08],
  [-0.54, 0.59, -0.083, 1, 0, -0.28, 0, 0],
];
// Cubic Hermite with a flat tangent at reversals to prevent overshoot inside the case.
function sample(p: number, column: number) {
  const i = Math.min(Math.floor(p), shots.length - 2),
    t = p - i;
  const a = shots[i][column],
    b = shots[i + 1][column],
    d = b - a;
  const tangent = (v: number) => (v * d > 0 ? (2 * v * d) / (v + d) : 0);
  const m = tangent(a - (shots[i - 1]?.[column] ?? a)),
    n = tangent((shots[i + 2]?.[column] ?? b) - b);
  return a + t * (m + t * (3 * d - 2 * m - n + t * (m + n - 2 * d)));
}

const smooth = T.MathUtils.smoothstep;

// Track the first jack, pass through the separated shell, then orbit the exposed CPU.
function detail(take: number, t: number, portrait: boolean) {
  switch (take) {
    case 0:
      return {
        yaw: mix(-0.58, 0.22, t),
        pitch: mix(0.51, 0.095, t),
        roll: mix(-0.18, 0.12, t),
        height: mix(2.95, 1.08, t) * (portrait ? 1.54 : 1),
        x: mix(-1.68, -2.31, t),
        y: mix(0.28, 0.11, t),
        z: mix(1.2, 1.86, t),
        spread: 0.045,
        lift: 0,
      };
    case 1:
      return {
        yaw: mix(0.83, -0.69, t),
        pitch: mix(0.21, 0.89, t),
        roll: mix(0.17, -0.16, t),
        height: mix(6.75, 3.54, t) * (portrait ? 1.42 : 1),
        x: 0,
        y: mix(0.2, 0.52, t),
        z: mix(0, -0.17, t),
        spread: 1.22,
        lift: t * 0.24,
      };
    default:
      return {
        yaw: mix(-0.85, 0.64, t),
        pitch: mix(0.48, 1.22, t),
        roll: mix(-0.17, 0.23, t),
        height: mix(3.42, 1.46, t) * (portrait ? 1.8 : 1),
        x: 0,
        y: mix(0.72, 1.04, t),
        z: -0.54,
        spread: 1.54,
        lift: mix(0.7, 1, t),
      };
  }
}

export function createStudio(canvas: HTMLCanvasElement, context: WebGL2RenderingContext) {
  const renderer = new T.WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  renderer.transmissionResolutionScale = 1;
  const scene = new T.Scene();
  scene.environment = studio();
  scene.background = new T.Color(0x07090a);
  const camera = new T.PerspectiveCamera(32, 1, 0.12, 80);
  const model = hardware();
  const bootPulse = powerOn(model.board);
  const lens = optics(scene);
  const hologram = createHologram(model);
  const target = new T.Vector3(),
    lightPos = new T.Vector3(),
    highlight = new T.Color(),
    white = new T.Color(0xffffff);
  const key = new T.DirectionalLight(0xedffff, 1.4);
  key.position.set(-2, 6, 6);
  const rim = new T.DirectionalLight(0x7affd3, 1.8);
  rim.position.set(1, 2, -4);
  const fill = new T.DirectionalLight(0xa6c6d9, 0.82);
  fill.position.set(-6, -1, 1);
  scene.add(model.body, key, rim, fill);
  const mint = new T.Color(0x53ffd2),
    amber = new T.Color(0xff9a5c);
  const size = new T.Vector2();
  let viewportWidth = 1,
    viewportHeight = 1;
  let view: Framing;
  function resize(w: number, h: number, ratio: number) {
    viewportWidth = w;
    viewportHeight = h;
    renderer.getSize(size);
    const width = Math.round(w * ratio),
      height = Math.round(h * ratio);
    if (width > 0 && height > 0 && (width !== size.x || height !== size.y)) {
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    }
  }
  let lastSignal = 0,
    tail = 0;
  const director = portFlight(scene);
  function draw({
    frame,
    progress: p,
    portrait,
    enter,
    logoSize,
    pointerX,
    pointerY,
    route,
    clock,
    illuminated,
    flight,
    returning,
  }: Pose) {
    const demo = smooth(p, 5.22, 5.78) * (1 - smooth(p, 6.52, 7));
    const signal = flight || smooth(p, 1.22, 1.94) * (1 - smooth(p, 2.14, 2.94));
    // Start normal to the chip face. Hold its projection through the SVG dissolve.
    // Leave room for ether1 before its pulse arrives on narrow screens.
    const pull = smooth(enter, 0.12, portrait ? 0.84 : 1);
    const turn = smooth(enter, 0.18, 0.94);
    const pan = smooth(enter, 0.39, 0.97);
    view = frame;
    const { wide, travel: t, take } = frame;
    // Shift the projection itself. A close-up can extend all the way to either
    // window edge, without stretching, clipping or reallocating the canvas.
    camera.setViewOffset(
      frame.width,
      frame.height,
      frame.width * 0.5 - mix(viewportWidth / 2, frame.x, pan),
      frame.height * 0.5 - mix(viewportHeight / 2, frame.y, pan),
      viewportWidth,
      viewportHeight,
    );
    const dock = frame.docking;
    const orbit = mix(sample(p, 0) - demo * route * 0.8, -0.55, dock);
    const tilt = mix(sample(p, 1), 0.54, dock);
    const roll = sample(p, 2) - (portrait ? 0.065 : 0);
    const span = (portrait ? 8.86 / 1.16 : 8.86 * 0.75) * mix(sample(p, 3), 1.02, dock);
    const macro = detail(take, t, portrait);
    const spread =
      mix(mix(sample(p, 7), macro.spread, wide), 0, dock) * (1 - smooth(flight, 0, 0.3));
    const yaw =
      turn * (mix(orbit, macro.yaw, wide) + pointerX * 0.072 + Math.sin(clock * 0.41) * 0.015);
    const pitch = mix(
      Math.PI / 2 - 0.00001,
      mix(tilt, macro.pitch, wide) + pointerY * 0.046 + Math.sin(clock * 0.56) * 0.009,
      turn,
    );
    // Interpolate the apparent scale once, instead of compounding the dolly
    // with an expanding viewport as the camera enters the close-up.
    const height =
      frame.height *
      Math.exp(
        mix(Math.log(span / frame.restHeight), Math.log(macro.height / frame.fullHeight), wide),
      );
    // A logarithmic dolly gives constant apparent speed across very different screen sizes.
    const face = model.mark.face;
    const closeHeight = (frame.height * face.geometry.parameters.height) / Math.max(1, logoSize);
    const spanY = pull === 1 ? height : closeHeight * (height / closeHeight) ** pull;
    const distance = spanY / (2 * Math.tan((Math.PI * camera.fov) / 360));
    target.set(
      mix(sample(p, 4), macro.x, wide),
      mix(sample(p, 5), macro.y, wide),
      mix(sample(p, 6), macro.z, wide),
    );
    target.y = mix(target.y, -0.2, dock);
    if (enter < 1) target.lerp(face.position, 1 - smooth(enter, 0.31, 0.92));
    camera.position
      .set(
        Math.sin(yaw) * Math.cos(pitch) * distance,
        Math.sin(pitch) * distance,
        Math.cos(yaw) * Math.cos(pitch) * distance,
      )
      .add(target);
    camera.lookAt(target);
    camera.rotateZ(
      (mix(roll, macro.roll, wide) * turn + 0.085 * Math.sin(Math.PI * turn)) *
        (1 - smooth(flight, 0, 0.06)),
    );
    // The top plate travels past the camera before the lens reaches the chip.
    // Move it away from the optical axis so its rim cannot cross the focal point.
    const fly = take === 2 ? wide : take === 1 ? wide * smooth(t, 0.23, 0.91) : 0;
    model.cover.opacity = 0.44 * smooth(enter, 0.52, 0.93);
    model.lid.position.y = spread * (portrait ? 2.06 : 1.8) + fly * 3.1;
    model.lid.position.z = -fly * 4.8;
    model.lid.rotation.x = fly * 0.41;
    model.base.position.y = -spread * (portrait ? 1.55 : 1.26);
    model.lid.rotation.y = spread * 0.105 * Math.sin(p * 1.6);
    model.base.rotation.y = -model.lid.rotation.y * 0.65;
    const lift = mix(smooth(p, 7.88, 8.94) * (1 - smooth(p, 9.12, 10.36)), macro.lift, wide);
    model.processor.position.y = (1 - dock) * lift * (0.86 + 0.028 * Math.sin(clock * 1.6));
    model.shutter.position.y = -1.05 * smooth(flight, 0.42, 0.56);
    model.lid.position.y += 6 * smooth(flight, 0.48, 0.82);
    model.processor.position.y *= 1 - smooth(flight, 0, 0.3);
    director.update(camera, target, flight, returning, portrait);
    scene.environmentRotation.y = 0.14 * Math.sin(clock * 0.27) + 0.14 * p;
    highlight.copy(mint).lerp(amber, demo * (1 - route));
    const inspect = smooth(p, 0.18, 0.94) * (1 - smooth(p, 2.1, 3.8));
    const phase = take === 2 ? smooth(t, 0, 0.6) : 0;
    const sweep = take === 2 ? smooth(t, 0.38, 0.84) : 0;
    const neonPower = 1 - 0.37 * (take === 2 ? wide * (1 - phase) : 0);
    const arrival = (flight - director.contact) / (1 - director.contact);
    bootPulse(enter, size.y);
    model.mark.illuminate(
      enter,
      phase,
      sweep,
      neonPower * (1 - (1 - wide) * phase * 0.26),
      smooth(flight, 0.23, 0.5),
      arrival < 0 ? 0 : returning ? 2 - arrival : arrival,
    );
    let lampGain = 0;
    const litPort = route < 0.5 ? 0 : 4;
    for (const [index, { led, light, pin, strip }] of model.lamps.entries()) {
      const age = enter - portArrival(index);
      const wake = smooth(age, -0.006, 0.034);
      const surge = wake * (1 - smooth(age, 0.033, 0.1));
      const selected = index === 0 ? 1 - route : index === 4 ? route : 0;
      const active =
        wake *
        (1 - (index ? inspect * 0.91 : 0)) *
        (1 - demo * (1 - selected)) *
        (0.94 + 0.06 * Math.sin(clock * 1.8 + index));
      // Keep a bright centre and a much dimmer pool of light on the metal.
      led.emissive.copy(highlight).lerp(white, 0.045);
      led.emissiveIntensity = 0.006 + active ** 1.65 * 1.64 + surge * 0.94;
      light.color.copy(highlight);
      light.opacity = active * 0.44 + surge * 0.24;
      pin.color.copy(highlight);
      pin.opacity = active * 0.29;
      strip.color.copy(highlight);
      strip.opacity = active * 0.4 + surge * 0.37;
      if (index === litPort) lampGain = active;
    }
    for (const [i, { beam, aura, curve }] of model.routes.entries()) {
      const intensity = demo * (i === 0 ? 1 - route : route);
      beam.visible = aura.visible = intensity > 0.005;
      beam.material.opacity = intensity;
      aura.material.opacity = intensity;
      const packet = (clock * 0.48) % 1;
      aura.material.opacity *= smooth(packet, 0, 0.1) * (1 - smooth(packet, 0.83, 1));
      curve.getPointAt(packet, aura.position);
    }
    const speed = T.MathUtils.clamp((signal - lastSignal) * 32, -1, 1);
    tail = mix(tail, speed, 0.34);
    lastSignal = signal;
    const gain = flight
      ? smooth(flight, 0.07, 0.22) *
        (1 - 0.96 * smooth(flight, director.contact, director.contact + 0.05))
      : smooth(signal, 0, 0.09) * (1 - smooth(signal, 0.88, 1));
    model.packet.forEach((point, i) => {
      const strength = gain * (i ? Math.abs(tail) * 0.42 * (1 - i / 6) : 0.87);
      point.visible = strength > 0.002;
      if (!point.visible) return;
      point.material.depthTest = true;
      point.material.opacity = flight ? strength * 1.4 : strength;
      const size =
        (0.42 - i * 0.037) *
        (flight ? 1 - 0.78 * smooth(flight, 0.39, 0.61) + 0.76 * smooth(flight, 0.77, 1) : 1);
      point.scale.setScalar(size);
      if (flight) {
        point.material.color.copy(director.glow.color).lerp(white, i ? 0 : 0.09);
        if (!i) point.position.copy(director.glow.position);
        else
          director.route.getPoint(
            T.MathUtils.clamp(flight - i * tail * 0.012, 0, 1),
            point.position,
          );
      } else {
        point.material.color.setHex(i ? 0x49ffce : 0xbcffec);
        model.path.getPointAt(T.MathUtils.clamp(signal - i * tail * 0.017, 0, 1), point.position);
      }
    });
    rim.color.copy(highlight);
    // Switch sources during a dark interval rather than dragging a flare
    // through empty space from the jack to the lifted chip.
    const onChip = take === 2 && wide > 0.48;
    let strength =
      lampGain * (1 - wide * 0.72) * (1 - smooth(p, 6.45, 7.15) + smooth(p, 10.45, 11));
    if (onChip) {
      lightPos.set(0.299, model.processor.position.y + 0.189, -0.413);
      strength = wide * Math.exp(-52 * (sweep - 0.665) ** 2);
    } else {
      lightPos.set((litPort - 2) * 1.16 - 0.396, 0.408, 1.95);
      strength *= smooth(Math.abs(route - 0.5), 0, 0.46);
    }
    lens.update(
      camera,
      target,
      lightPos,
      highlight,
      strength * (1 - smooth(flight, 0.1, 0.4)),
      clock,
      Math.min(1.7, size.x / 1200),
      onChip,
    );
    hologram.update(illuminated && flight < 0.2, clock, portrait, size.x / viewportWidth);
    renderer.render(scene, camera);
  }
  function dispose() {
    const materials = new Set<T.Material>();
    scene.traverse((obj) => {
      if (obj instanceof T.Mesh || obj instanceof T.Sprite || obj instanceof T.Points) {
        obj.geometry.dispose();
        materials.add(obj.material);
      }
    });
    const grain = new Set<T.Texture>();
    for (const mat of materials) {
      if (mat instanceof T.MeshStandardMaterial && mat.roughnessMap) grain.add(mat.roughnessMap);
      if ("map" in mat && mat.map instanceof T.Texture) mat.map.dispose();
      mat.dispose();
    }
    for (const texture of grain) texture.dispose();
    model.mark.dispose();
    scene.environment?.dispose();
    renderer.dispose();
  }
  function project(point: T.Vector3) {
    point.project(camera);
    return {
      x: 500 + (1000 * ((1 + point.x) * viewportWidth * 0.5 - view.x)) / view.width,
      y: 375 + (750 * ((1 - point.y) * viewportHeight * 0.5 - view.y)) / view.height,
    };
  }
  function anchors() {
    return [project(new T.Vector3(-0.62, 0.74, -0.96)), project(new T.Vector3(-2.32, -0.05, 1.96))];
  }
  return {
    draw,
    resize,
    dispose,
    anchors,
    quality(level: number) {
      renderer.transmissionResolutionScale = level === 2 ? 0.86 : 1;
      lens.dust.geometry.setDrawRange(0, level ? 135 : Infinity);
    },
  };
}
