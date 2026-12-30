import * as T from "three";
import { mix } from "./flight";

const smooth = T.MathUtils.smoothstep;
const curve = (points: [number, number, number][]) =>
  new T.CatmullRomCurve3(points.map(([x, y, z]) => new T.Vector3(x, y, z)));

// Each knot is one tenth of the inward trip. Reverse the same clock for
// the reply, so the lens and packet pass between the same contacts.
export function portFlight(scene: T.Scene) {
  const eye = curve([
    [-5, 5, 9],
    [-5, 5, 9],
    [-4.6, 4.3, 8.6],
    [-3.4, 2.4, 7.1],
    [-2.84, 0.83, 5.3],
    [-2.4, 0.12, 3.55],
    [-2.32, -0.035, 2.39],
    [-2.32, -0.032, 1.37],
    [-2.14, 0.47, 0.565],
    [-1.13, 2.15, 0.82],
    [-0.32, 3.55, 0.72],
  ]);
  const gaze = curve([
    [0, 0, 0],
    [0, 0, 0],
    [-0.45, 0, 0],
    [-1.4, 0, 0.85],
    [-2.22, 0, 1.55],
    [-2.32, -0.045, 1.65],
    [-2.32, -0.185, 1.3],
    [-2.23, -0.213, 0.73],
    [-1.56, -0.222, 0.49],
    [-0.39, 0.11, -0.29],
    [0, 0.18, -0.54],
  ]);
  // The same centreline drives the copper, the head and all trailing samples.
  const approach = curve([
    [-4, 0, 1.8],
    [-3.75, -0.2, 2.2],
    [-3.35, -0.56, 2.58],
    [-2.62, -0.44, 2.68],
    [-2.35, -0.12, 2.36],
    [-2.32, -0.046, 1.92],
    [-2.32, -0.236, 1.36],
  ]);
  const pads = [
    [-2.32, 1.36],
    [-2.32, 0.81],
    [-2.045, 0.535],
    [-1.355, 0.535],
    [-1.03, 0.21],
  ];
  const conductor = new T.CurvePath<T.Vector3>();
  const copper = new T.MeshStandardMaterial({ color: 0xe7ab5e, metalness: 0.8, roughness: 0.27 });
  const mask = new T.MeshStandardMaterial({ color: 0x36615a, metalness: 0.38, roughness: 0.36 });
  const strips = new T.Group();
  scene.add(strips);
  for (const lane of [-1, 0, 1]) {
    const points = pads.map(([x, z]) => new T.Vector3(x + lane * 0.036, -0.236, z + lane * 0.036));
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i];
      if (!lane) conductor.add(new T.LineCurve3(a, b));
      const strip = new T.Mesh(
        new T.BoxGeometry(lane ? 0.013 : 0.024, 0.012, a.distanceTo(b) + 0.007),
        lane ? mask : copper,
      );
      strip.position.lerpVectors(a, b, 0.5);
      strip.position.y = -0.246;
      strip.lookAt(b.x, strip.position.y, b.z);
      strips.add(strip);
    }
  }
  // Pin 21 on the left bank bends down to the solder land.
  const lead = new T.CubicBezierCurve3(
    new T.Vector3(-1.03, -0.236, 0.21),
    new T.Vector3(-1.01, -0.236, 0.21),
    new T.Vector3(-1.055, -0.118, 0.21),
    new T.Vector3(-0.995, -0.087, 0.21),
  );
  conductor.add(lead);
  strips.add(new T.Mesh(new T.TubeGeometry(lead, 18, 0.014, 8), copper));
  const contact = 0.868;
  const route = {
    getPoint(t: number, out: T.Vector3) {
      return t < 0.6
        ? approach.getPoint(t / 0.6, out)
        : conductor.getPoint(Math.min(1, (t - 0.6) / (contact - 0.6)), out);
    },
  };
  const glow = new T.PointLight(0x75ffda, 0, 1.8, 1.65);
  // One strip of soft point sprites stays legible at both board and socket scale.
  const geometry = new T.BufferGeometry();
  const count = 128;
  const vertices = new T.BufferAttribute(new Float32Array(count * 3), 3);
  geometry.setAttribute("position", vertices);
  geometry.setAttribute(
    "age",
    new T.BufferAttribute(
      Float32Array.from({ length: count }, (_, i) => i / (count - 1)),
      1,
    ),
  );
  const uniforms = {
    tint: { value: glow.color },
    power: { value: 0 },
  };
  const trail = new T.Points(
    geometry,
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      uniforms,
      vertexShader: `
      attribute float age;
      varying float strength;
      void main(){
        vec4 eye=modelViewMatrix*vec4(position,1.);
        gl_Position=projectionMatrix*eye;
        strength=pow(1.-age,2.)*smoothstep(.16,.42,-eye.z);
        gl_PointSize=(1.-age*.68)*clamp(36./max(.3,-eye.z),16.,43.);
      }`,
      fragmentShader: `
      varying float strength;
      uniform vec3 tint;
      uniform float power;
      void main(){
        vec2 uv=gl_PointCoord*2.-1.;
        float r=dot(uv,uv);
        float falloff=.45*exp(-6.*r)+.55*exp(-28.*r);
        gl_FragColor=vec4(tint,falloff*strength*power);
      }`,
    }),
  );
  trail.frustumCulled = false;
  scene.add(glow, trail);
  const point = new T.Vector3();
  const back = new T.Color(0x289dff),
    mint = new T.Color(0x20ffbf);
  function update(
    camera: T.PerspectiveCamera,
    target: T.Vector3,
    flight: number,
    returning: boolean,
    portrait: boolean,
  ) {
    const end = smooth(flight, 0.842, 0.971);
    const t = mix(flight, 1, end);
    const weight = smooth(t, 0.06, 0.33);
    trail.visible = glow.visible = t > 0.04;
    if (!t) return;
    eye.getPoint(t, point);
    point.y += Number(portrait) * smooth(t, 0.8, 1) * 2.3;
    point.z += Number(portrait) * (1 - smooth(t, 0.29, 0.6)) * 3.5;
    camera.position.lerp(point, weight);
    target.lerp(gaze.getPoint(t, point), weight);
    route.getPoint(flight, glow.position);
    // Keep the receiver in view until the wave has entered the package.
    const follow = smooth(flight, 0.6, 0.72) * (1 - smooth(flight, contact, 0.921));
    target.lerp(glow.position, 0.88 * follow);
    if (weight > 0) camera.lookAt(target);
    camera.rotateZ(-0.035 * Math.sin(Math.PI * t) * weight);
    glow.color
      .copy(mint)
      .lerp(back, returning ? 1 - 0.5 * smooth(t, 0.94, 1) : 0.5 * smooth(t, 0.94, 1));
    glow.intensity =
      smooth(t, 0.06, 0.22) * mix(0.38, 0.011, smooth(t, 0.43, 0.62)) + 0.13 * smooth(t, 0.81, 1);
    uniforms.power.value =
      smooth(t, 0.06, 0.19) * 0.96 * (1 - smooth(flight, contact, contact + 0.045));
    const tail = (returning ? 1 : -1) * 0.06 * (1 - smooth(flight, contact, contact + 0.045));
    for (let i = 0; i < count; i++) {
      route.getPoint(T.MathUtils.clamp(flight + (tail * i) / count, 0, 1), point);
      vertices.setXYZ(i, point.x, point.y, point.z);
    }
    vertices.needsUpdate = true;
  }
  return { update, route, glow, contact };
}
