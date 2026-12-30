import { bonds, markPath } from "./engraving";
import * as T from "three";

// Pack the engraving, its diffuse glow and the etched conductors into one
// linear mask. Only the illumination changes during a shot.
function engraving() {
  const size = 1024;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "black";
  ctx.fillRect(0, 0, size, size);
  ctx.scale(2, 2);
  ctx.lineWidth = 22;
  ctx.lineJoin = ctx.lineCap = "round";
  ctx.font = "600 38px Arial";
  ctx.textAlign = "center";
  ctx.globalCompositeOperation = "lighter";
  for (const [color, blur] of [
    ["#ff0000", 0],
    ["#00ff00", 14],
  ] as const) {
    ctx.strokeStyle = ctx.fillStyle = color;
    ctx.filter = blur ? `blur(${blur}px)` : "none";
    ctx.stroke(new Path2D(markPath));
    ctx.beginPath();
    ctx.arc(365, 302, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillText("MikroTik MCP", 256, 398);
  }
  ctx.filter = "none";
  ctx.lineWidth = 1.15;
  ctx.strokeStyle = ctx.fillStyle = "#0000ff";
  // Bond lines fan in from the two banks of pins.
  for (let side = 0; side < 2; side++) {
    ctx.save();
    if (side) {
      ctx.translate(512, 0);
      ctx.scale(-1, 1);
    }
    for (const { path, x, y } of bonds) {
      ctx.stroke(new Path2D(path));
      ctx.beginPath();
      ctx.arc(x, y, 2.1, 0, 2 * Math.PI);
      ctx.fill();
    }
    ctx.restore();
  }
  const map = new T.CanvasTexture(canvas);
  map.anisotropy = 8;
  return map;
}

// A single draw carries a pulse from the board rails to the processor pads.
function conductors(board: T.Group, phase: { value: number }) {
  const vertices: number[] = [];
  const uv: number[] = [];
  for (const sign of [-1, 1]) {
    for (let i = 0; i < 5; i++) {
      const z = 0.405 + i * 0.037;
      const path = [
        [2.88, z],
        [1.35 + i * 0.035, z],
        [1.19 + i * 0.035, z - 0.16],
        [0.95, z - 0.16],
      ];
      for (let j = 0; j < path.length - 1; j++) {
        const [x0, z0] = path[j],
          [x1, z1] = path[j + 1];
        const w = 0.009;
        for (const [x, y] of [
          [x0, z0 - w],
          [x1, z1 - w],
          [x1, z1 + w],
          [x1, z1 + w],
          [x0, z0 + w],
          [x0, z0 - w],
        ]) {
          vertices.push(x * sign, -0.216, y);
          uv.push((2.88 - x) / 1.93, i * 0.038);
        }
      }
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
  geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  const mat = new T.ShaderMaterial({
    uniforms: { phase },
    side: T.DoubleSide,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    vertexShader: `
      varying vec2 trace;
      void main(){
        trace=uv;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      uniform float phase;
      varying vec2 trace;
      void main(){
        float delta=phase*5.2-trace.x-trace.y;
        float pulse=smoothstep(.0,.08,delta)*(1.-smoothstep(.08,.51,delta));
        gl_FragColor=vec4(.34,1.,.79,pulse);
      }`,
  });
  const lines = new T.Mesh(geo, mat);
  board.add(lines);
  return lines;
}
export function neon(processor: T.Group, board: T.Group) {
  const mask = engraving();
  const uniforms = {
    mask: { value: mask },
    phase: { value: 0 },
    boot: { value: 1 },
    power: { value: 0 },
    sweep: { value: 0 },
    macro: { value: 0 },
    strike: { value: 0 },
  };
  const lines = conductors(board, uniforms.phase);
  const material = new T.ShaderMaterial({
    uniforms,
    vertexShader: `
      varying vec2 coord;
      void main(){
        coord=uv;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      uniform sampler2D mask;
      uniform float phase, power, sweep, macro, strike, boot;
      varying vec2 coord;
      void main(){
        vec3 layer=texture2D(mask,coord).rgb;
        float x=coord.x;
        float edge=min(x,1.-x);
        float wave=phase*2.35-.52-edge*2.-0.035*sin(coord.y*44.);
        float energy=smoothstep(-.07,0.,wave)*(1.-smoothstep(.0,.32,wave));
        float distanceToLine=x+.19*coord.y-mix(-.24,1.35,sweep);
        float beam=exp(-100.*distanceToLine*distanceToLine);
        float head=exp(-1280.*distanceToLine*distanceToLine);
        float front=phase-(coord.y>.32 ? .36 : .55)-x*.27;
        float ignition=smoothstep(-.07,.05,front);
        float intensity=power*mix(.74,1.,ignition);
        vec3 mint=vec3(.055,.92,.59);
        vec3 glow=mint*layer.g*(.24+.32*beam)*intensity;
        vec3 core=mix(mint,vec3(.88,1.,.98),.22+.48*beam+.3*head);
        vec3 ink=vec3(.002,.006,.007)+.013*beam*mint;
        vec3 track=layer.b*(vec3(.026,.06,.053)+energy*mint);
        gl_FragColor=vec4(ink+track+glow+layer.r*core*intensity,1.);
        // A wave moves out from the M through the etched bonds and front pins.
        if(boot>.11 && boot<.52){
          vec2 offset=coord-vec2(.5,.53);
          float travel=length(offset);
          float front=(boot-.13)*2.52;
          float d=travel-front;
          float crest=exp(-196.*d*d);
          float spill=exp(-44.*d*d);
          float envelope=smoothstep(.11,.19,boot)*(1.-smoothstep(.4,.52,boot));
          float lane=abs(fract(offset.x*1.405/.304+.5)-.5);
          float lead=(1.-smoothstep(.013,.036,lane))*smoothstep(.0,.032,.17-coord.y);
          vec3 flash=(layer.r*.58+layer.g*.27)*vec3(.75,1.,.96);
          gl_FragColor.rgb+=envelope*(crest*(flash+mint*(layer.b+lead)*1.6)+
            spill*mint*(.044+.31*layer.g+.35*layer.b));
        }
        // Following contact, energise the bond wires, draw the M along
        // its four strokes, then strike the dot and reveal the wordmark.
        if (macro > 0.) {
          float y=1.-coord.y;
          float path=x<.309 ? .25*clamp((.59-y)/.363,0.,1.)
                    : x>.691 ? .75+.18*clamp((y-.226)/.235,0.,1.)
                    : .25+.5*clamp((x-.309)/.382,0.,1.);
          if(x>.66 && y>.525) path=1.;
          if(y>.68) path=1.05+.47*x;
          float line=(strike-.22)*2.12-path;
          float off=1.-smoothstep(1.73,2.,strike);
          float lit=smoothstep(-.075,.045,line)*off;
          float hot=exp(-92.*line*line)*off;
          float radius=length((coord-vec2(0.,.04))*vec2(.8,1.));
          float surge=exp(-95.*pow(abs(radius-1.6*strike),2.));
          float glint=exp(-150.*pow(abs(x+.21*coord.y-(strike-.9)*2.65),2.));
          vec3 tone=mix(vec3(.015,.98,.59),vec3(.08,.58,1.),smoothstep(1.04,1.64,strike));
          vec3 trace=layer.b*(vec3(.038,.085,.075)+tone*(1.9*surge+.23*lit));
          vec3 emission=layer.r*(vec3(.018,.04,.034)+tone*lit*1.22+
                         vec3(.82,1.,.98)*(hot+.8*glint*lit));
          vec3 haze=tone*(layer.g*(.53*lit+1.15*hot)+.033*surge+.014*glint);
          gl_FragColor.rgb=mix(gl_FragColor.rgb,vec3(.002,.006,.007)+trace+emission+haze,macro);
        }
        #include <colorspace_fragment>
      }`,
  });
  const face = new T.Mesh(new T.PlaneGeometry(1.405, 1.405), material);
  face.position.set(0, 0.181, -0.54);
  face.rotation.x = -Math.PI / 2;
  processor.add(face);
  return {
    face,
    illuminate(
      boot: number,
      phase: number,
      sweep: number,
      power: number,
      macro: number,
      strike: number,
    ) {
      uniforms.boot.value = boot;
      uniforms.macro.value = macro;
      uniforms.strike.value = strike;
      lines.visible = phase > 0 && phase < 0.33;
      uniforms.phase.value = phase;
      uniforms.sweep.value = sweep;
      uniforms.power.value = power;
    },
    dispose() {
      mask.dispose();
    },
  };
}
