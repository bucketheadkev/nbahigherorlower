/**
 * The intro's basketball: a real sphere shaded per pixel, so it can turn on any axis at any speed.
 * Home's resting ball (public/images/home-v11/ball.webp) is this same shader baked at turn 0, so the
 * two are one ball. After any change here run: node scripts/render-home-ball.mjs
 */

export type IntroBall = {
  /** `blur` is how far the ball turns while the shutter is open (turns). `mood` 1 = arena dark, 0 = Home's light. */
  draw: (turns: number, blur: number, mood: number) => void;
  dispose: () => void;
};

/** The sphere fills this much of the canvas; the rest is room for a clean edge. */
export const INTRO_BALL_FILL = 0.96;

const VERT = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';

const FRAG = `
precision highp float;
uniform float uSize, uTurn, uBlur, uMood;
uniform sampler2D uGrain;
const vec3 AXIS = vec3(0.590, 0.757, 0.281);
const float SEAM = 0.0225;

vec3 turn(vec3 v, float a) {
  float c = cos(a), s = sin(a);
  return v * c + cross(AXIS, v) * s + AXIS * dot(AXIS, v) * (1.0 - c);
}

/* Angle to the nearest seam: two great circles and the pair of curved ones. */
float seamAngle(vec3 q) {
  float a = abs(asin(clamp(q.x, -1.0, 1.0)));
  float b = abs(asin(clamp(q.y, -1.0, 1.0)));
  /* A closed loop round each side of the ball that swings wide at the front and back. */
  float m = max(q.y * q.y + q.z * q.z, 0.0001);
  float loop = 1.012 + 0.173 * (q.z * q.z - q.y * q.y) / m;
  float lean = 0.692 * q.y * q.z / (m * sqrt(m));
  float c = abs(acos(clamp(abs(q.x), 0.0, 1.0)) - loop) / sqrt(1.0 + lean * lean);
  return min(a, min(b, c));
}

void main() {
  vec2 p = (gl_FragCoord.xy / uSize * 2.0 - 1.0) / ${INTRO_BALL_FILL.toFixed(2)};
  float r = length(p);
  float px = 2.0 / (uSize * ${INTRO_BALL_FILL.toFixed(2)});
  float alpha = 1.0 - smoothstep(1.0 - px * 1.5, 1.0, r);
  if (alpha <= 0.0) { gl_FragColor = vec4(0.0); return; }
  vec3 n = vec3(p, sqrt(max(0.0, 1.0 - min(r, 0.999) * min(r, 0.999))));

  /* The shutter: seams averaged along the turn, jittered so the steps never show. */
  float jitter = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  float seam = 0.0, lip = 0.0;
  float aa = px * 1.2;
  for (int i = 0; i < 16; i++) {
    float k = (float(i) + jitter) / 16.0 - 0.5;
    float d = seamAngle(turn(n, -(uTurn + k * uBlur)));
    seam += 1.0 - smoothstep(SEAM - aa, SEAM + aa, d);
    lip += 1.0 - smoothstep(SEAM, SEAM * 2.3, d);
  }
  seam /= 16.0;
  lip /= 16.0;

  /* Pebbled leather. It smears into plain colour as the ball speeds up. */
  float still = 1.0 - smoothstep(0.02, 0.3, uBlur);
  vec3 q = turn(n, -uTurn);
  vec3 w = pow(abs(q), vec3(8.0));
  w /= w.x + w.y + w.z;
  vec3 gx = texture2D(uGrain, q.yz * 2.75).xyz;
  vec3 gy = texture2D(uGrain, q.xz * 2.75).xyz;
  vec3 gz = texture2D(uGrain, q.xy * 2.75).xyz;
  vec3 bump = vec3(0.0, gx.xy * 2.0 - 1.0) * w.x;
  bump += vec3(gy.x * 2.0 - 1.0, 0.0, gy.y * 2.0 - 1.0) * w.y;
  bump += vec3(gz.xy * 2.0 - 1.0, 0.0) * w.z;
  float dome = mix(0.62, gx.z * w.x + gy.z * w.y + gz.z * w.z, still);
  vec3 N = normalize(n + turn(bump, uTurn) * 0.55 * still * (1.0 - lip));

  vec3 key = normalize(vec3(-0.46, 0.62, 0.64));
  float diff = max(dot(N, key), 0.0);
  float wrap = dot(n, key) * 0.5 + 0.5;
  float gloss = max(dot(N, normalize(key + vec3(0.0, 0.0, 1.0))), 0.0);
  float edge = pow(1.0 - n.z, 2.6);

  vec3 leather = vec3(0.86, 0.098, 0.006) * mix(0.44, 1.16, dome);
  vec3 rubber = vec3(0.016, 0.017, 0.020);
  vec3 albedo = mix(leather * (1.0 - 0.22 * lip), rubber, seam);
  vec3 col = albedo * mix(0.24 + 0.36 * wrap + 0.44 * diff, 0.10 + 0.22 * wrap + 0.74 * diff, uMood);
  col += vec3(1.0, 0.68, 0.30) * (pow(gloss, 8.0) * 0.10 + pow(gloss, 30.0) * 0.26) * mix(1.0, 0.25, seam);
  /* Cobalt from the right and from the floor. */
  float right = smoothstep(0.66, 1.0, dot(n, normalize(vec3(0.95, 0.20, 0.06))));
  float under = smoothstep(0.55, 1.0, dot(n, normalize(vec3(0.25, -0.92, 0.12))));
  vec3 cobalt = vec3(0.16, 0.27, 0.90);
  col = mix(col, cobalt * (0.25 + 0.85 * dome), right * pow(1.0 - n.z, 1.5) * 0.85);
  col += cobalt * under * edge * mix(0.10, 0.7, uMood);
  col *= 1.0 - edge * mix(0.16, 0.5, uMood) * (1.0 - right);
  col = pow(col, vec3(1.0 / 2.2));
  col += (jitter - 0.5) / 255.0;
  gl_FragColor = vec4(col * alpha, alpha);
}`;

/** Tiling pebble: slope in RG, height in B. Domed cells on a jittered grid. */
function grainTile(size: number, cells: number): Uint8Array {
  const hash = (x: number, y: number, s: number) => {
    const v = Math.sin((((x + cells) % cells) + 1) * 127.1 + (((y + cells) % cells) + 1) * 311.7 + s * 74.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const height = new Float32Array(size * size);
  for (let j = 0; j < size; j += 1) {
    for (let i = 0; i < size; i += 1) {
      const x = (i / size) * cells;
      const y = (j / size) * cells;
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      let f1 = 9;
      let f2 = 9;
      for (let b = -1; b <= 1; b += 1) {
        for (let a = -1; a <= 1; a += 1) {
          const dx = ix + a + 0.5 + (hash(ix + a, iy + b, 1) - 0.5) * 0.74 - x;
          const dy = iy + b + 0.5 + (hash(ix + a, iy + b, 2) - 0.5) * 0.74 - y;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d < f1) {
            f2 = f1;
            f1 = d;
          } else if (d < f2) f2 = d;
        }
      }
      height[j * size + i] = (1 - 0.35 * Math.min(1, f1) ** 2) * Math.sin(Math.min(1, (f2 - f1) * 2.6) * Math.PI * 0.5);
    }
  }
  const out = new Uint8Array(size * size * 4);
  const at = (i: number, j: number) => height[((j + size) % size) * size + ((i + size) % size)];
  const byte = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);
  for (let j = 0; j < size; j += 1) {
    for (let i = 0; i < size; i += 1) {
      const k = (j * size + i) * 4;
      out[k] = byte(0.5 - (at(i + 1, j) - at(i - 1, j)) * 0.9);
      out[k + 1] = byte(0.5 - (at(i, j + 1) - at(i, j - 1)) * 0.9);
      out[k + 2] = byte(at(i, j));
      out[k + 3] = 255;
    }
  }
  return out;
}

/** Null when the device has no WebGL; the caller shows Home's ball image instead. */
export function createIntroBall(canvas: HTMLCanvasElement, cssSize: number): IntroBall | null {
  const gl = canvas.getContext('webgl', { alpha: true, antialias: false, depth: false, premultipliedAlpha: true });
  if (!gl) return null;
  const size = Math.min(900, Math.round(cssSize * Math.min(2, window.devicePixelRatio || 1)));
  canvas.width = size;
  canvas.height = size;

  const program = gl.createProgram();
  if (!program) return null;
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERT],
    [gl.FRAGMENT_SHADER, FRAG],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const p = gl.getAttribLocation(program, 'p');
  gl.enableVertexAttribArray(p);
  gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);

  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, grainTile(256, 20));
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);

  gl.viewport(0, 0, size, size);
  gl.uniform1f(gl.getUniformLocation(program, 'uSize'), size);
  const uTurn = gl.getUniformLocation(program, 'uTurn');
  const uBlur = gl.getUniformLocation(program, 'uBlur');
  const uMood = gl.getUniformLocation(program, 'uMood');

  return {
    draw: (turns, blur, mood) => {
      gl.uniform1f(uTurn, (turns - Math.floor(turns)) * Math.PI * 2);
      gl.uniform1f(uBlur, blur * Math.PI * 2);
      gl.uniform1f(uMood, mood);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose: () => gl.getExtension('WEBGL_lose_context')?.loseContext(),
  };
}
