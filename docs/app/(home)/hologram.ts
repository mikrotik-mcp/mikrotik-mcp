import * as T from "three";
import type { hardware } from "./hardware";

const surface = `
  varying vec2 coord;
  void main(){
    coord = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
  }
`;

// Both arcs lie on the base plane. fwidth keeps their apparent stroke
// weight stable while the user zooms the diagram.
const rings = `
  varying vec2 coord;
  uniform float power, time;
  float line(float d,float px) {return 1.-smoothstep(.0,px,abs(d));}
  void main(){
    vec2 p = (coord-.5)*2.22;
    float r=length(p);
    float px=max(.003,fwidth(r));
    float a=atan(p.y,p.x);
    float outer=sin(2.*a-time*.61);
    float inner=cos(3.*a+time*.82);
    float sweep=smoothstep(-.86,.42,outer);
    float accent=smoothstep(-.45,.54,inner);
    float ticks=smoothstep(.45,.95,cos(96.*a));
    float track=line(r-.95,px*1.25)*(.19+.81*sweep)
               +line(r-.835,px*1.03)*(.12+.72*accent)
               +line(r-.89,.024)*ticks*(.12+.40*sweep);
    float pool=exp(-abs(r-.91)*12.)*.3+exp(-abs(r-.95)*42.)*.52*sweep;
    float shine=pow(max(outer,0.),22.)*exp(-abs(r-.95)*21.);
    vec3 tint=mix(vec3(.12,.79,.92),vec3(.39,1.,.75),.5+.5*cos(a+time*.32));
    vec3 light=tint*(track+pool)+vec3(.7,1.,.87)*shine*.72;
    gl_FragColor=vec4(light, power*(1.-smoothstep(1.,1.1,r)));
  }
`;

const scan = `
  varying vec2 coord;
  uniform float phase, power;
  void main(){
    float d=coord.y-mix(-.24,1.24,phase);
    float band=exp(-d*d*65.);
    float edge=exp(-d*d*1700.);
    float fade=smoothstep(0.,.045,min(coord.x,1.-coord.x));
    gl_FragColor=vec4(vec3(.34,1.,.86),power*fade*(.32*band+.27*edge));
  }
`;

export function createHologram(model: ReturnType<typeof hardware>) {
  const uniforms = {
    power: { value: 0 },
    time: { value: 0 },
    phase: { value: 0 },
    pixel: { value: 1 },
  };
  const shared = { uniforms, transparent: true, depthWrite: false, blending: T.AdditiveBlending };
  function plane(width: number, depth: number, y: number, fragmentShader: string) {
    const mesh = new T.Mesh(
      new T.PlaneGeometry(width, depth),
      new T.ShaderMaterial({ ...shared, vertexShader: surface, fragmentShader }),
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = y;
    return mesh;
  }
  const orbit = plane(9.55, 6.42, -0.92, rings);
  model.base.add(orbit);
  const beam = plane(6.48, 3.8, 0.734, scan);
  beam.renderOrder = 2;
  model.lid.add(beam);

  const count = 48;
  const geometry = new T.BufferGeometry();
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const angle = i * 2.39996;
    const radius = 0.83 + 0.17 * Math.sin(5.77 * i);
    positions.set(
      [4.2 * radius * Math.cos(angle), (i * 0.3721) % 1, 2.8 * radius * Math.sin(angle)],
      3 * i,
    );
  }
  geometry.setAttribute("position", new T.BufferAttribute(positions, 3));
  const sparks = new T.Points(
    geometry,
    new T.ShaderMaterial({
      ...shared,
      vertexShader: `
      uniform float time, pixel;
      varying float intensity;
      void main(){
        float t=fract(position.y+time*(.17+.08*position.y));
        vec3 point=vec3(position.x+.08*sin(time+position.z), -.87+t*2.15, position.z);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(point,1.);
        gl_PointSize=(3.+3.8*position.y)*pixel;
        intensity=sin(t*3.14159);
      }
    `,
      fragmentShader: `
      uniform float power;
      varying float intensity;
      void main(){
        float d=length(gl_PointCoord-.5);
        gl_FragColor=vec4(.56,1.,.87,power*intensity*(1.-smoothstep(.02,.42,d)));
      }
    `,
    }),
  );
  model.base.add(sparks);

  let selected = false,
    start = 0,
    from = 0,
    level = 0;
  function update(active: boolean, clock: number, portrait: boolean, pixel: number) {
    if (selected !== active) {
      selected = active;
      start = clock;
      from = level;
    }
    const age = clock - start;
    // The map signals selection on contact, so the rings can rise immediately.
    const fade = T.MathUtils.smoothstep(age, 0, active ? 0.48 : 0.25);
    level = T.MathUtils.lerp(from, Number(active), fade);
    orbit.visible = sparks.visible = level > 0.001;
    beam.visible = active && age > 0.25 && age < 0.9;
    if (!orbit.visible && !beam.visible) return;
    uniforms.time.value = clock;
    uniforms.pixel.value = pixel;
    uniforms.phase.value = (age - 0.25) / 0.65;
    uniforms.power.value = level * (0.89 + 0.11 * Math.cos(clock * Math.PI * 0.5));
    geometry.setDrawRange(0, portrait ? count / 2 : count);
  }
  return { update };
}
