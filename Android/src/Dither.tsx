import React, { useEffect, useRef } from 'react';
import { Renderer, Program, Triangle, Mesh } from 'ogl';
import './Dither.css';

export interface DitherProps {
  waveSpeed?: number;
  waveFrequency?: number;
  waveAmplitude?: number;
  waveColor?: [number, number, number];
  colorNum?: number;
  pixelSize?: number;
  disableAnimation?: boolean;
  enableMouseInteraction?: boolean;
  mouseRadius?: number;
  className?: string;
  style?: React.CSSProperties;
}

const vert = `
attribute vec2 position;
varying vec2 vUv;
void main() {
  vUv = (position + 1.0) * 0.5;
  gl_Position = vec4(position, 0.0, 1.0);
}
`;

const frag = `
precision highp float;
uniform vec2 resolution;
uniform float time;
uniform float waveSpeed;
uniform float waveFrequency;
uniform float waveAmplitude;
uniform vec3 waveColor;
uniform vec2 mousePos;
uniform int enableMouseInteraction;
uniform float mouseRadius;
uniform float colorNum;
uniform float pixelSize;

varying vec2 vUv;

vec4 mod289(vec4 x) { return x - floor(x * (1.0/289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }
vec2 fade(vec2 t) { return t*t*t*(t*(t*6.0-15.0)+10.0); }

float cnoise(vec2 P) {
  vec4 Pi = floor(P.xyxy) + vec4(0.0,0.0,1.0,1.0);
  vec4 Pf = fract(P.xyxy) - vec4(0.0,0.0,1.0,1.0);
  Pi = mod289(Pi);
  vec4 ix = Pi.xzxz;
  vec4 iy = Pi.yyww;
  vec4 fx = Pf.xzxz;
  vec4 fy = Pf.yyww;
  vec4 i = permute(permute(ix) + iy);
  vec4 gx = fract(i * (1.0/41.0)) * 2.0 - 1.0;
  vec4 gy = abs(gx) - 0.5;
  vec4 tx = floor(gx + 0.5);
  gx = gx - tx;
  vec2 g00 = vec2(gx.x, gy.x);
  vec2 g10 = vec2(gx.y, gy.y);
  vec2 g01 = vec2(gx.z, gy.z);
  vec2 g11 = vec2(gx.w, gy.w);
  vec4 norm = taylorInvSqrt(vec4(dot(g00,g00), dot(g01,g01), dot(g10,g10), dot(g11,g11)));
  g00 *= norm.x; g01 *= norm.y; g10 *= norm.z; g11 *= norm.w;
  float n00 = dot(g00, vec2(fx.x, fy.x));
  float n10 = dot(g10, vec2(fx.y, fy.y));
  float n01 = dot(g01, vec2(fx.z, fy.z));
  float n11 = dot(g11, vec2(fx.w, fy.w));
  vec2 fade_xy = fade(Pf.xy);
  vec2 n_x = mix(vec2(n00, n01), vec2(n10, n11), fade_xy.x);
  return 2.3 * mix(n_x.x, n_x.y, fade_xy.y);
}

float fbm(vec2 p) {
  float value = 0.0;
  float amp = 1.0;
  float freq = waveFrequency;
  for (int i = 0; i < 4; i++) {
    value += amp * abs(cnoise(p));
    p *= freq;
    amp *= waveAmplitude;
  }
  return value;
}

float pattern(vec2 p) {
  vec2 p2 = p - time * waveSpeed;
  return fbm(p + fbm(p2));
}

// Mathematical 8x8 Bayer matrix lookup (100% GLSL ES 1.0 compatible)
float bayer2(vec2 a) {
  a = floor(a);
  return fract(dot(a, vec2(0.5, a.y * 0.75)));
}

float bayer4(vec2 a) {
  return bayer2(0.5 * a) * 0.25 + bayer2(a);
}

float bayer8(vec2 a) {
  return bayer4(0.5 * a) * 0.25 + bayer2(a);
}

vec3 dither(vec2 coord, vec3 color) {
  vec2 scaledCoord = floor(coord / max(pixelSize, 1.0));
  float threshold = bayer8(scaledCoord) - 0.25;
  float stepVal = 1.0 / max(colorNum - 1.0, 1.0);
  color += threshold * stepVal;
  color = clamp(color - 0.05, 0.0, 1.0);
  return floor(color * (colorNum - 1.0) + 0.5) / max(colorNum - 1.0, 1.0);
}

void main() {
  vec2 safeRes = max(resolution.xy, vec2(1.0));
  vec2 uv = gl_FragCoord.xy / safeRes;
  vec2 st = (uv - 0.5) * 3.0;
  st.x *= safeRes.x / safeRes.y;

  float f = pattern(st);

  vec3 col = mix(vec3(0.0), waveColor, clamp(f, 0.0, 1.0));
  vec3 dithered = dither(gl_FragCoord.xy, col);

  gl_FragColor = vec4(dithered, 1.0);
}
`;

export const Dither: React.FC<DitherProps> = ({
  waveSpeed = 0.05,
  waveFrequency = 3,
  waveAmplitude = 0.3,
  waveColor = [0.9, 0.7, 0.2],
  colorNum = 4,
  pixelSize = 2,
  disableAnimation = false,
  enableMouseInteraction = false,
  mouseRadius = 1,
  className = '',
  style
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const uniformsRef = useRef<any>(null);
  const rendererRef = useRef<any>(null);
  const animationIdRef = useRef<number | null>(null);
  const meshRef = useRef<any>(null);
  const mousePosRef = useRef<[number, number]>([0, 0]);

  const propsRef = useRef({ waveSpeed, disableAnimation, enableMouseInteraction, mouseRadius });
  useEffect(() => {
    propsRef.current = { waveSpeed, disableAnimation, enableMouseInteraction, mouseRadius };
  }, [waveSpeed, disableAnimation, enableMouseInteraction, mouseRadius]);

  // Mount WebGL renderer ONLY ONCE on mount
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 1.0) : 1;
    const renderer = new Renderer({
      dpr,
      alpha: true
    });
    rendererRef.current = renderer;

    const gl = renderer.gl;
    gl.clearColor(0, 0, 0, 0);
    gl.canvas.style.width = '100%';
    gl.canvas.style.height = '100%';
    gl.canvas.style.display = 'block';
    container.appendChild(gl.canvas);

    const w = container.clientWidth || window.innerWidth || 800;
    const h = container.clientHeight || window.innerHeight || 600;

    const uniforms = {
      time: { value: 0 },
      resolution: { value: [w * dpr, h * dpr] },
      waveSpeed: { value: waveSpeed },
      waveFrequency: { value: waveFrequency },
      waveAmplitude: { value: waveAmplitude },
      waveColor: { value: waveColor },
      mousePos: { value: [0, 0] },
      enableMouseInteraction: { value: enableMouseInteraction ? 1 : 0 },
      mouseRadius: { value: mouseRadius },
      colorNum: { value: colorNum },
      pixelSize: { value: pixelSize }
    };
    uniformsRef.current = uniforms;

    const geometry = new Triangle(gl);
    const program = new Program(gl, { vertex: vert, fragment: frag, uniforms });
    const mesh = new Mesh(gl, { geometry, program });
    meshRef.current = mesh;

    const updateSize = () => {
      if (!container || !rendererRef.current || !uniformsRef.current) return;
      const width = container.clientWidth || window.innerWidth || 800;
      const height = container.clientHeight || window.innerHeight || 600;
      rendererRef.current.setSize(width, height);
      uniformsRef.current.resolution.value = [width * rendererRef.current.dpr, height * rendererRef.current.dpr];
    };

    const ro = new ResizeObserver(updateSize);
    ro.observe(container);
    updateSize();

    const loop = (t: number) => {
      animationIdRef.current = requestAnimationFrame(loop);
      if (!rendererRef.current || !uniformsRef.current || !meshRef.current) return;
      const cp = propsRef.current;
      if (!cp.disableAnimation) {
        uniformsRef.current.time.value = t * 0.001;
      }
      if (cp.enableMouseInteraction) {
        uniformsRef.current.mousePos.value = mousePosRef.current;
      }
      try {
        rendererRef.current.render({ scene: meshRef.current });
      } catch (e) {}
    };

    animationIdRef.current = requestAnimationFrame(loop);

    const handlePointerMove = (e: MouseEvent) => {
      if (!propsRef.current.enableMouseInteraction || !container || !rendererRef.current) return;
      const rect = container.getBoundingClientRect();
      const currentDpr = rendererRef.current.dpr || 1;
      mousePosRef.current = [(e.clientX - rect.left) * currentDpr, (e.clientY - rect.top) * currentDpr];
    };

    window.addEventListener('mousemove', handlePointerMove);

    return () => {
      if (animationIdRef.current) {
        cancelAnimationFrame(animationIdRef.current);
        animationIdRef.current = null;
      }
      ro.disconnect();
      window.removeEventListener('mousemove', handlePointerMove);
      if (gl.canvas.parentElement === container) container.removeChild(gl.canvas);
      rendererRef.current = null;
      uniformsRef.current = null;
      meshRef.current = null;
    };
  }, []); // Run ONLY ONCE on mount!

  // Update uniforms in-place without re-creating WebGL renderer
  useEffect(() => {
    const u = uniformsRef.current;
    if (!u) return;

    u.waveSpeed.value = waveSpeed;
    u.waveFrequency.value = waveFrequency;
    u.waveAmplitude.value = waveAmplitude;
    u.waveColor.value = waveColor;
    u.enableMouseInteraction.value = enableMouseInteraction ? 1 : 0;
    u.mouseRadius.value = mouseRadius;
    u.colorNum.value = colorNum;
    u.pixelSize.value = pixelSize;
  }, [waveSpeed, waveFrequency, waveAmplitude, waveColor, enableMouseInteraction, mouseRadius, colorNum, pixelSize]);

  return (
    <div
      ref={containerRef}
      className={`dither-container ${className}`}
      style={{
        width: '100%',
        height: '100%',
        position: 'absolute',
        top: 0,
        left: 0,
        pointerEvents: 'none',
        zIndex: 0,
        ...style
      }}
    />
  );
};

export default Dither;
