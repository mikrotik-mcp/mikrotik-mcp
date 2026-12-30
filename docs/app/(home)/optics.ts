import * as T from "three";
import { flareMap } from "./hardware";

// Stratified, repeatable dust field. Particles behind the circuit board stay occluded.
export function optics(scene: T.Scene) {
  const count = 310;
  const geometry = new T.BufferGeometry();
  const positions = new Float32Array(count * 3);
  const phase = new Float32Array(count);
  const random = T.MathUtils.seededRandom;
  random(193);
  for (let i = 0; i < count; i++) {
    positions.set([(random() - 0.5) * 15, (random() - 0.5) * 11, (random() - 0.5) * 10], i * 3);
    phase[i] = random();
  }
  geometry.setAttribute("position", new T.BufferAttribute(positions, 3));
  geometry.setAttribute("seed", new T.BufferAttribute(phase, 1));
  const uniforms = {
    clock: { value: 0 },
    pixel: { value: 1 },
    focus: { value: 10 },
    tint: { value: new T.Color() },
  };
  const dust = new T.Points(
    geometry,
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      uniforms,
      vertexShader: `
    uniform float clock, pixel, focus;
    attribute float seed;
    varying float power, blur;
    void main() {
      float t = clock*(0.2+seed*0.23) + seed * 157.0;
      vec3 pos = position + vec3(0.33*cos(t), 0.6*sin(t), 0.19*sin(t*1.1));
      vec4 view = modelViewMatrix * vec4(pos,1.);
      gl_Position = projectionMatrix * view;
      blur = smoothstep(2.7,6.8,abs(view.z+focus));
      gl_PointSize = (1.45+2.6*seed*seed + 9.*blur)*pixel;
      power=(0.42+0.29*sin(t*2.7))*(1.0-0.8*blur)*smoothstep(1.,4.,-view.z);
    }`,
      fragmentShader: `
    uniform vec3 tint;
    varying float power, blur;
    void main() {
      float r = length(gl_PointCoord*2.-1.);
      float intensity = mix(exp(-4.3*r*r),1.-smoothstep(.65,1.,r), blur);
      gl_FragColor = vec4(tint, power*intensity);
    }`,
    }),
  );
  scene.add(dust);
  const white = new T.Color(0xffffff);
  const glow = flareMap();
  function sprite(w: number, h: number, color: number) {
    const m = new T.SpriteMaterial({
      map: glow,
      blending: T.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      color,
    });
    const s = new T.Sprite(m);
    s.scale.set(w, h, 1);
    scene.add(s);
    return s;
  }
  const streak = sprite(1, 1, 0x82ffea);
  const bloom = sprite(1, 1, 0x49ffce);
  const core = sprite(1, 1, 0xeeffff);
  const ghosts = [
    sprite(0.46, 0.46, 0x66e8ff),
    sprite(0.19, 0.19, 0xb7ffe1),
    sprite(0.88, 0.88, 0x5d84ff),
  ];
  const ndc = new T.Vector3(),
    eye = new T.Vector3();
  const smooth = T.MathUtils.smoothstep;
  function update(
    camera: T.PerspectiveCamera,
    target: T.Vector3,
    light: T.Vector3,
    color: T.Color,
    strength: number,
    time: number,
    pixel: number,
    onChip: boolean,
  ) {
    camera.updateMatrixWorld();
    uniforms.clock.value = time;
    uniforms.focus.value = camera.position.distanceTo(target);
    uniforms.pixel.value = pixel;
    uniforms.tint.value.copy(color).lerp(white, 0.42);
    // Each source is on the exposed surface of the socket or chip. Fade at
    // grazing incidence, behind the surface and outside the sensor.
    eye.copy(camera.position).sub(light);
    const distance = eye.length();
    eye.normalize();
    ndc.copy(light).project(camera);
    const edge = Math.max(Math.abs(ndc.x), Math.abs(ndc.y));
    const facing = onChip ? eye.y : eye.z;
    const visibility = smooth(facing, 0.03, 0.64) * (1 - smooth(edge, 0.74, 1.02));
    const specular = onChip ? 1 : Math.exp(-7 * (eye.x + 0.25) ** 2 - 4 * (eye.y - 0.26) ** 2);
    const gain = ndc.z > 1 || ndc.z < -1 ? 0 : visibility * strength * (0.18 + 0.82 * specular);
    const footprint = Math.min(1, distance * 0.24);
    for (const s of [streak, bloom, core]) {
      // Keep the camera-facing halo in front of its emitting surface.
      // Moving along the sight line preserves its projected centre and depth testing.
      s.position.copy(light).addScaledVector(eye, footprint * (onChip ? 0.14 : 0.075));
      s.visible = gain > 0.002;
    }
    // The chip glows locally. Reserve a short lens reflection for the jack.
    streak.visible = !onChip && gain > 0.002;
    streak.scale.set(footprint * (0.48 + gain * 0.42), 0.074 * footprint, 1);
    if (onChip) bloom.scale.setScalar(0.39 * footprint);
    else bloom.scale.set(0.58 * footprint, 0.31 * footprint, 1);
    core.scale.setScalar(0.32 * footprint);
    streak.material.color.copy(color).lerp(white, 0.5);
    bloom.material.color.copy(color);
    streak.material.opacity = gain * 0.52;
    bloom.material.opacity = gain * 0.22;
    core.material.opacity = gain * 0.48;
    // Internal reflections fall on the line through the optical centre.
    ghosts.forEach((g, i) => {
      const factor = -0.24 - i * 0.26;
      g.visible = !onChip && gain > 0.04;
      g.position.set(ndc.x * factor, ndc.y * factor, ndc.z).unproject(camera);
      g.material.opacity = gain * (i === 1 ? 0.069 : 0.032);
    });
  }
  return { update, dust };
}
