import * as T from "three";

// Times are fractions of the camera pullback. The leading edge of each
// branch reaches the light pipe exactly when its LED starts conducting.
export const portArrival = (index: number) => 0.63 + index * 0.066;

const feeds = Array.from({ length: 5 }, (_, i) => {
  const x = (i - 2) * 1.16;
  const side = i < 2 ? -1 : 1;
  const pin = (i - 2) * 0.38;
  const lane = 0.45 + Math.abs(i - 2) * 0.046;
  const seam = x + (i === 2 ? 0.48 : -side * 0.48);
  return {
    x,
    pin,
    seam,
    copper: [
      [pin, 0.393],
      [pin + side * (lane - 0.393), lane],
      [seam - side * 0.056, lane],
      [seam, lane + 0.056],
      [seam, 0.61],
    ],
  };
});

export function printFeeds(ctx: CanvasRenderingContext2D) {
  ctx.save();
  ctx.strokeStyle = "#81bbab";
  ctx.lineWidth = 0.011;
  for (const { copper } of feeds) {
    ctx.beginPath();
    for (const [x, z] of copper) ctx.lineTo(x, z);
    ctx.stroke();
  }
  ctx.restore();
}

// Sample the five paths once. One additive draw supplies both the narrow
// core and its diffuse spill, with depth testing against the actual case.
export function powerOn(board: T.Group) {
  const positions: number[] = [];
  const times: number[] = [];
  feeds.forEach(({ x, pin, seam, copper }, index) => {
    const arrival = portArrival(index);
    const edge = pin * 0.8;
    const route = [
      new T.Vector3(edge, 0.184, 0.1625),
      new T.Vector3(edge, 0.184, 0.205),
      new T.Vector3(pin, 0.13, 0.245),
      new T.Vector3(pin, 0.09, 0.334),
      new T.Vector3(pin, -0.086, 0.37),
      new T.Vector3(pin, -0.086, 0.49),
      new T.Vector3(pin, -0.244, 0.49),
      ...copper.slice(1).map(([px, z]) => new T.Vector3(px, -0.244, z)),
      new T.Vector3(seam, 0.49, 0.61),
      new T.Vector3(seam, 0.545, 0.68),
      new T.Vector3(seam, 0.545, 1.21),
      new T.Vector3(x + (seam - x) * 0.58, 0.567, 1.422),
      new T.Vector3(x, 0.58, 1.422),
    ];
    const distance = route.map((p, i) => (i ? p.distanceTo(route[i - 1]) : 0));
    const length = distance.reduce((a, b) => a + b, 0);
    let traveled = 0;
    const start = 0.34 + 0.018 * Math.abs(index - 2);
    for (let i = 1; i < route.length; i++) {
      const count = Math.ceil(distance[i] / 0.012);
      for (let j = 0; j < count; j++) {
        const t = j / count;
        const point = route[i - 1].clone().lerp(route[i], t);
        positions.push(point.x, point.y, point.z);
        times.push(T.MathUtils.lerp(start, arrival, (traveled + distance[i] * t) / length));
      }
      traveled += distance[i];
    }
  });
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("arrival", new T.Float32BufferAttribute(times, 1));
  const uniforms = { progress: { value: 0 }, resolution: { value: 1 } };
  const material = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    vertexShader: `
      attribute float arrival;
      uniform float progress, resolution;
      varying float energy;
      void main(){
        float age=progress-arrival;
        energy=smoothstep(-.009,.003,age)*(1.-smoothstep(.004,.086,age));
        if(energy<.001){gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=1.;return;}
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        gl_PointSize=max(4.,.15*resolution*projectionMatrix[1][1]/gl_Position.w);
      }`,
    fragmentShader: `
      varying float energy;
      void main(){
        vec2 d=gl_PointCoord-.5;
        float r=dot(d,d);
        float core=exp(-710.*r);
        float glow=exp(-28.*r);
        vec3 light=vec3(.11,1.,.72)*(.42*core+.048*glow);
        gl_FragColor=vec4(light+vec3(.32*core*energy),energy);
      }`,
  });
  const pulse = new T.Points(geometry, material);
  board.add(pulse);
  return (enter: number, height: number) => {
    pulse.visible = enter > 0.32 && enter < 0.99;
    uniforms.progress.value = enter;
    uniforms.resolution.value = height;
  };
}
