import { models } from "./network-traffic";
import type { Model } from "./network-traffic";

// One mesh per device class, shared by the GPU and software renderers.
type Point = [number, number, number];
type Face = { points: Point[]; color: number; normal: Point };

function chassis(model: Model) {
  const hub = model === "router";
  const faces: Face[] = [];
  function box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: number,
    radius = 0,
    bevel = 0,
  ) {
    const ring = (inset: number, height: number) => {
      const points: Point[] = [];
      const steps = radius ? 5 : 1;
      for (let side = 0; side < 4; side++) {
        const cx = x + (side < 2 ? 1 : -1) * (w / 2 - radius);
        const cz = z + (side === 1 || side === 2 ? 1 : -1) * (d / 2 - radius);
        for (let i = 0; i < steps; i++) {
          const angle = ((side - 1 + i / Math.max(steps - 1, 1)) * Math.PI) / 2;
          points.push([
            cx + Math.cos(angle) * (radius - inset),
            y + height,
            cz + Math.sin(angle) * (radius - inset),
          ]);
        }
      }
      return points;
    };
    const bottom = ring(0, 0),
      edge = ring(0, h - bevel);
    const top = bevel ? ring(bevel, h) : edge;
    edge.forEach((v, i) => {
      const j = (i + 1) % edge.length;
      const a = edge[j][2] - v[2],
        b = v[0] - edge[j][0];
      const length = Math.hypot(a, b);
      if (!length) return;
      const nx = a / length,
        nz = b / length;
      faces.push({ points: [bottom[i], bottom[j], edge[j], v], color, normal: [nx, 0, nz] });
      if (bevel)
        faces.push({
          points: [v, edge[j], top[j], top[i]],
          color,
          normal: [nx * 0.707, 0.707, nz * 0.707],
        });
    });
    faces.push({ points: top, color, normal: [0, 1, 0] });
  }
  // The light rail sits between two milled plates. A negative color marks an LED.
  box(0, 0, 0, 5.38, 0.15, 3.64, 0x26373e, 0.38, 0.05);
  box(0, 0.15, 0, 5.36, 0.045, 3.62, -2, 0.35);
  box(0, 0.195, 0, 5.36, 0.13, 3.62, 0x43575f, 0.38, 0.045);
  box(0, 0.325, 0, 5.17, 0.02, 3.43, 0x19262c, 0.32);
  box(0, 0.345, 0, 4.86, 0.018, 3.12, 0x28383f, 0.27);
  if (model === "generic") {
    box(0, 0.37, 0, 2.85, 1.65, 2.85, 0x81949e, 0.31, 0.12);
    box(0, 2.02, 0, 1.75, 0.04, 1.75, 0x43575f, 0.22);
    return faces;
  }
  if (model === "phone" || model === "laptop") {
    const phone = model === "phone";
    const metal = 0x9caebf,
      keys = 0x142331;
    if (!phone) {
      box(0, 0.37, 0, 4.55, 0.14, 2.88, metal, 0.15, 0.035);
      box(0, 0.51, -0.39, 4.13, 0.025, 1.66, keys, 0.08);
      for (let j = 0; j < 5; j++)
        for (let i = 0; i < 13; i++)
          box((i - 6) * 0.31, 0.535, -0.99 + j * 0.3, 0.26, 0.04, 0.235, 0x354854);
      box(0, 0.51, 0.91, 1.45, 0.016, 0.78, 0x667c89, 0.08);
      box(0, 0.527, 0.91, 1.39, 0.012, 0.72, 0x93a7b3, 0.06);
    } else {
      box(0, 0.365, 0, 2.15, 0.18, 1.27, 0x405769, 0.19, 0.04);
      box(0, 0.545, 0.44, 1.15, 0.022, 0.05, -1);
    }
    // Build the display face-up, then hinge it back as a single rigid assembly.
    const start = faces.length;
    const width = phone ? 1.83 : 4.48,
      height = phone ? 3.43 : 2.55,
      radius = phone ? 0.29 : 0.12;
    box(0, 0, 0, width, 0.13, height, metal, radius, 0.035);
    box(0, 0.13, 0, width - 0.055, 0.035, height - 0.055, 0x081117, radius - 0.03);
    box(0, 0.165, 0, width - 0.22, 0.012, height - 0.24, 0x0b2637, radius * 0.65);
    const left = -width / 2 + 0.24;
    if (phone) box(0, 0.178, -height / 2 + 0.21, 0.52, 0.014, 0.12, 0x050b10, 0.06);
    box(left + 0.21, 0.18, -height / 2 + 0.39, 0.42, 0.014, 0.052, -1);
    box(left + 0.48, 0.18, -height / 2 + 0.58, 0.96, 0.014, 0.09, 0xbbeff3);
    const bars = phone ? 14 : 32;
    for (let i = 0; i < bars; i++) {
      const gap = (width - 0.48) / bars;
      const v = 0.14 + 0.43 * (1 + Math.sin(i * 0.62) * 0.58 + Math.cos(i * 0.91) * 0.4);
      box(
        left + (i + 0.5) * gap,
        0.18,
        0.51 - v / 2,
        gap * 0.69,
        0.015,
        v,
        i % 6 === 0 ? -1 : 0x36c8bb,
      );
    }
    for (let i = 0; i < 3; i++)
      box(left + 0.48, 0.18, 0.68 + i * 0.105, 0.96 - i * 0.14, 0.012, 0.045, 0x6199ac);
    if (phone) box(0, 0.18, 1.415, 0.57, 0.012, 0.044, 0xbfe9ee);
    const a = phone ? 1.32 : 1.26,
      c = Math.cos(a),
      s = Math.sin(a);
    const rotate = ([x, y, z]: Point): Point => [x, y * c - z * s, y * s + z * c];
    for (const face of faces.slice(start)) {
      face.normal = rotate(face.normal);
      face.points = face.points.map(([x, y, z]) => {
        const [u, v, w] = rotate([x, y, z - height / 2]);
        return [u, v + 0.49, w + (phone ? 0.16 : -1.22)];
      });
    }
    return faces;
  }
  const levels = hub ? 1 : 3;
  for (let i = 0; i < levels; i++) {
    const y = 0.37 + i * 0.64;
    const h = hub ? 0.81 : 0.61;
    box(0, y, 0, 4.25, 0.12, 2.58, 0x0d151c, 0.18);
    box(0, y + 0.12, 0, 4.36, h - 0.12, 2.7, hub ? 0xa5bbc1 : 0x778c99, 0.17, 0.065);
    box(0, y + 0.19, 1.351, 4.04, h - 0.29, 0.03, 0x1d3039);
    if (!hub) {
      for (let bay = 0; bay < 5; bay++) {
        const x = -1.63 + bay * 0.562;
        box(x, y + 0.22, 1.39, 0.51, 0.255, 0.055, 0x536d80, 0.03);
        box(x, y + 0.252, 1.43, 0.43, 0.185, 0.025, 0x09131a);
        box(x - 0.14, y + 0.32, 1.45, 0.075, 0.05, 0.01, -1);
      }
    }
    const ports = hub ? 6 : 0;
    for (let k = 0; k < ports; k++) {
      const x = -1.72 + k * 0.51;
      box(x, y + 0.215, 1.375, 0.46, h - 0.355, 0.033, 0xb9cdd2);
      box(x, y + 0.26, 1.4, 0.37, h - 0.44, 0.025, 0x080f16);
      if (hub) {
        box(x, y + 0.235, 1.42, 0.17, 0.06, 0.01, 0x080f16);
        box(x + 0.14, y + 0.635, 1.42, 0.12, 0.075, 0.01, -3 - k);
        for (let pin = -2; pin <= 2; pin++)
          box(x + pin * 0.058, y + 0.55, 1.42, 0.026, 0.062, 0.008, 0xc3ac77);
      }
    }
    for (let k = 0; k < 3; k++) box(1.32 + k * 0.23, y + h * 0.51, 1.38, 0.115, 0.105, 0.025, -1);
    for (let k = 0; k < 12; k++)
      box(2.184, y + 0.23, -0.92 + k * 0.131, 0.012, h - 0.36, 0.055, 0x172b33);
  }
  const top = hub ? 1.18 : 2.26;
  for (const dir of [-1, 1]) {
    for (let i = 0; i < 8; i++)
      box(1.46 * dir, top, -0.84 + i * 0.15, 0.68, 0.012, 0.063, 0x293941);
  }
  // Recessed top badge with an M-shaped trace.
  box(0, top, -0.08, 1.3, 0.024, 1.3, 0x26383e, 0.23);
  const logo = 0xd7ffef;
  const stroke = (points: [number, number][]) => {
    faces.push({
      points: points.map(([x, z]) => [x, top + 0.035, z - 0.08]),
      normal: [0, 1, 0],
      color: logo,
    });
  };
  stroke([
    [-0.41, 0.38],
    [-0.41, -0.41],
    [-0.26, -0.41],
    [-0.26, 0.38],
  ]);
  stroke([
    [-0.26, -0.41],
    [0, -0.11],
    [0, 0.12],
    [-0.26, -0.18],
  ]);
  stroke([
    [0, -0.11],
    [0.26, -0.41],
    [0.26, -0.18],
    [0, 0.12],
  ]);
  stroke([
    [0.26, -0.41],
    [0.41, -0.41],
    [0.41, 0.098],
    [0.26, 0.098],
  ]);
  box(0.335, top + 0.03, 0.215, 0.18, 0.015, 0.18, -1, 0.09);
  return faces;
}

export interface Machine {
  x: number;
  y: number;
  size: number;
  hub: boolean;
  model: Model;
  focus: number;
  accent: number;
  iso?: boolean;
  ports?: number;
}

// Each appliance has its own local camera so a focus change cannot move a
// neighbouring label or put a second appliance outside the viewport.
function view(m: Machine) {
  if (m.iso) return [Math.SQRT1_2, Math.SQRT1_2, 1 / Math.sqrt(3), Math.sqrt(2 / 3)];
  const yaw = 0.54 - 0.27 * m.focus + 0.16 * Math.sin(Math.PI * m.focus);
  const pitch = 0.56 - 0.19 * m.focus + 0.11 * Math.sin(Math.PI * m.focus);
  return [Math.sin(yaw), Math.cos(yaw), Math.sin(pitch), Math.cos(pitch)];
}

function rgb(color: number) {
  return [(color >> 16) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255];
}

function center(m: Machine) {
  return (
    m.y +
    m.size * { phone: 0.255, laptop: 0.18, server: 0.123, router: 0.065, generic: 0.13 }[m.model]
  );
}

function software(ctx: CanvasRenderingContext2D, faces: Face[], m: Machine) {
  const [s, c, u, v] = view(m);
  const scale = m.size / 6.5;
  const origin = center(m);
  for (const {
    points,
    color,
    normal: [x, y, z],
  } of faces) {
    const facing = (x * s + z * c) * v + y * u;
    if (facing <= 0) continue;
    const gain = color < 0 ? (color === -1 ? 1.4 : 0.7) : 0.41 + 0.66 * y + 0.26 * z;
    const led = (m.ports ?? 0) & (1 << (-color - 3)) ? 0x87ffcc : 0x27343a;
    const [r, g, b] = rgb(color <= -3 ? led : color < 0 ? m.accent : color);
    ctx.fillStyle = `rgb(${r * gain * 255}, ${g * gain * 255}, ${b * gain * 255})`;
    ctx.beginPath();
    for (const [a, b, d] of points) {
      const lens = m.iso ? scale : scale / (1 - ((a * s + d * c) * v + b * u) * 0.047);
      ctx.lineTo(m.x + (a * c - d * s) * lens, origin + ((a * s + d * c) * u - b * v) * lens);
    }
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = ctx.fillStyle;
    ctx.lineWidth = 0.32;
    ctx.stroke();
  }
}

function gpu(gl: WebGLRenderingContext, geometry: Face[][]) {
  const program = gl.createProgram();
  if (!program) return;
  function shader(kind: number, source: string) {
    const part = gl.createShader(kind);
    if (!part || !program) return;
    gl.shaderSource(part, source);
    gl.compileShader(part);
    gl.attachShader(program, part);
    gl.deleteShader(part);
  }
  shader(
    gl.VERTEX_SHADER,
    `
    attribute vec3 position, normal, color;
    uniform vec4 view, frame;
    uniform float lens;
    uniform float ports;
    uniform vec3 accent;
    varying vec3 tint;
    void main() {
      float x = dot(position.xz, view.yx * vec2(1., -1.));
      float z = dot(position.xz, view.xy);
      float y = dot(vec2(position.y, -z), view.wz);
      float depth = dot(vec2(position.y, z), view.zw);
      gl_Position = vec4(frame.xy + vec2(x,y) * frame.zw / (1. - depth * lens), -depth * .2, 1.);
      vec3 eye = vec3(view.x * view.w, view.z, view.y * view.w);
      vec3 halfVector = normalize(eye + normalize(vec3(-.6,1.,.51)));
      float specular = pow(max(0.,dot(halfVector,normal)), 28.);
      float diffuse = .41 + .58 * normal.y + .26 * normal.z - .068 * position.x;
      float rim = max(0., -normal.z * .2 + normal.x * .045);
      tint = color.r < 0. ? accent * (color.r == -1. ? 1.25 : 1.)
        : color * diffuse + vec3(.31,.36,.38) * specular + rim * vec3(.56,.82,.94);
      if(color.r <= -3.) tint=mod(floor(ports/exp2(-color.r-3.)),2.)>0. ? vec3(.53,1.,.80) : vec3(.15,.20,.23);
    }`,
  );
  shader(
    gl.FRAGMENT_SHADER,
    `
    precision mediump float;
    varying vec3 tint;
    void main(){ gl_FragColor = vec4(tint,1.); }`,
  );
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return;
  }
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  const data: number[] = [];
  const meshes = geometry.map((faces) => {
    const start = data.length / 9;
    for (const { points, normal, color } of faces) {
      const tint = color < 0 ? [color, 0, 0] : rgb(color);
      for (let i = 1; i < points.length - 1; i++)
        for (const point of [points[0], points[i], points[i + 1]])
          data.push(...point, ...normal, ...tint);
    }
    return { start, count: data.length / 9 - start };
  });
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
  for (const [i, key] of ["position", "normal", "color"].entries()) {
    const loc = gl.getAttribLocation(program, key);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 36, i * 12);
  }
  const frame = gl.getUniformLocation(program, "frame");
  const lens = gl.getUniformLocation(program, "lens");
  const ports = gl.getUniformLocation(program, "ports");
  const angle = gl.getUniformLocation(program, "view");
  const accent = gl.getUniformLocation(program, "accent");
  gl.enable(gl.DEPTH_TEST);
  return {
    draw(machines: Machine[], w: number, h: number) {
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      for (const machine of machines) {
        const { start, count } = meshes[models.indexOf(machine.model)];
        const scale = machine.size / 3.25;
        gl.uniform4f(
          frame,
          (machine.x * 2) / w - 1,
          1 - (center(machine) * 2) / h,
          scale / w,
          scale / h,
        );
        gl.uniform4fv(angle, view(machine));
        gl.uniform1f(lens, machine.iso ? 0 : 0.047);
        gl.uniform1f(ports, machine.ports ?? 0);
        gl.uniform3fv(accent, rgb(machine.accent));
        gl.drawArrays(gl.TRIANGLES, start, count);
      }
    },
    dispose() {
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
    },
  };
}

export function hardware(canvas: HTMLCanvasElement, backup: HTMLCanvasElement) {
  const geometry = models.map(chassis);
  const gl = canvas.getContext("webgl", {
    alpha: true,
    antialias: true,
    powerPreference: "low-power",
  });
  const renderer = gl && gpu(gl, geometry);
  return {
    draw(machines: Machine[], w: number, h: number) {
      const accelerated = !!renderer && !gl?.isContextLost();
      const surface = accelerated ? canvas : backup;
      canvas.hidden = !accelerated;
      backup.hidden = accelerated;
      const density = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.round(w * density),
        height = Math.round(h * density);
      if (surface.width !== width || surface.height !== height) {
        surface.width = width;
        surface.height = height;
      }
      if (accelerated) renderer.draw(machines, w, h);
      else {
        const ctx = backup.getContext("2d");
        if (!ctx) return;
        ctx.setTransform(density, 0, 0, density, 0, 0);
        ctx.clearRect(0, 0, w, h);
        for (const m of machines) software(ctx, geometry[models.indexOf(m.model)], m);
      }
    },
    dispose() {
      renderer?.dispose();
    },
  };
}
