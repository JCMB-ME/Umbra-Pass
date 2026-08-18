import React, { useRef, useEffect } from 'react';
import { Renderer, Program, Mesh, Triangle } from 'ogl';
import './LiquidChrome.css';

export interface LiquidChromeProps {
  baseColor?: [number, number, number];
  speed?: number;
  amplitude?: number;
  frequencyX?: number;
  frequencyY?: number;
  interactive?: boolean;
  className?: string;
  style?: React.CSSProperties;
}

const vertexShader = `
  attribute vec2 position;
  attribute vec2 uv;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position, 0.0, 1.0);
  }
`;

const fragmentShader = `
  precision highp float;
  uniform float uTime;
  uniform vec3 uResolution;
  uniform vec3 uBaseColor;
  uniform float uAmplitude;
  uniform float uFrequencyX;
  uniform float uFrequencyY;
  uniform vec2 uMouse;
  varying vec2 vUv;

  vec4 renderImage(vec2 uvCoord) {
      vec2 safeRes = max(uResolution.xy, vec2(1.0));
      vec2 fragCoord = uvCoord * safeRes;
      vec2 uv = (2.0 * fragCoord - safeRes) / min(safeRes.x, safeRes.y);

      for (float i = 1.0; i < 10.0; i++){
          uv.x += uAmplitude / i * cos(i * uFrequencyX * uv.y + uTime + uMouse.x * 3.14159);
          uv.y += uAmplitude / i * cos(i * uFrequencyY * uv.x + uTime + uMouse.y * 3.14159);
      }

      vec2 diff = (uvCoord - uMouse);
      float dist = length(diff);
      float falloff = exp(-dist * 20.0);
      float ripple = sin(10.0 * dist - uTime * 2.0) * 0.03;
      uv += (diff / (dist + 0.0001)) * ripple * falloff;

      vec3 color = uBaseColor / max(abs(sin(uTime - uv.y - uv.x)), 0.05);
      return vec4(color, 1.0);
  }

  void main() {
      vec4 col = vec4(0.0);
      int samples = 0;
      vec2 safeRes = max(uResolution.xy, vec2(1.0));
      for (int i = -1; i <= 1; i++){
          for (int j = -1; j <= 1; j++){
              vec2 offset = vec2(float(i), float(j)) * (1.0 / min(safeRes.x, safeRes.y));
              col += renderImage(vUv + offset);
              samples++;
          }
      }
      gl_FragColor = col / float(samples);
  }
`;

export const LiquidChrome: React.FC<LiquidChromeProps> = ({
  baseColor = [0.1, 0.1, 0.1],
  speed = 0.2,
  amplitude = 0.3,
  frequencyX = 3,
  frequencyY = 3,
  interactive = false,
  className = '',
  style,
  ...props
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const uniformsRef = useRef<any>(null);
  const rendererRef = useRef<any>(null);
  const animationIdRef = useRef<number | null>(null);
  const meshRef = useRef<any>(null);

  const propsRef = useRef({ speed, interactive });
  useEffect(() => {
    propsRef.current = { speed, interactive };
  }, [speed, interactive]);

  // Single WebGL Renderer mount
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 1.0) : 1;
    const renderer = new Renderer({ antialias: true, alpha: true, dpr });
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
      uTime: { value: 0 },
      uResolution: { value: new Float32Array([w * dpr, h * dpr, (w * dpr) / (h * dpr || 1)]) },
      uBaseColor: { value: new Float32Array(baseColor) },
      uAmplitude: { value: amplitude },
      uFrequencyX: { value: frequencyX },
      uFrequencyY: { value: frequencyY },
      uMouse: { value: new Float32Array([0.5, 0.5]) }
    };
    uniformsRef.current = uniforms;

    const geometry = new Triangle(gl);
    const program = new Program(gl, {
      vertex: vertexShader,
      fragment: fragmentShader,
      uniforms
    });
    const mesh = new Mesh(gl, { geometry, program });
    meshRef.current = mesh;

    const resize = () => {
      if (!container || !rendererRef.current || !uniformsRef.current) return;
      const width = container.clientWidth || window.innerWidth || 800;
      const height = container.clientHeight || window.innerHeight || 600;
      rendererRef.current.setSize(width, height);
      const resUniform = uniformsRef.current.uResolution.value;
      const currentDpr = rendererRef.current.dpr || 1;
      resUniform[0] = width * currentDpr;
      resUniform[1] = height * currentDpr;
      resUniform[2] = (width * currentDpr) / (height * currentDpr || 1);
    };

    const ro = new ResizeObserver(resize);
    ro.observe(container);
    resize();

    const handleMouseMove = (event: MouseEvent) => {
      if (!propsRef.current.interactive || !container || !uniformsRef.current) return;
      const rect = container.getBoundingClientRect();
      const x = (event.clientX - rect.left) / (rect.width || 1);
      const y = 1 - (event.clientY - rect.top) / (rect.height || 1);
      const mouseUniform = uniformsRef.current.uMouse.value;
      mouseUniform[0] = x;
      mouseUniform[1] = y;
    };

    window.addEventListener('mousemove', handleMouseMove);

    const update = (t: number) => {
      animationIdRef.current = requestAnimationFrame(update);
      if (!rendererRef.current || !uniformsRef.current || !meshRef.current) return;
      const spd = propsRef.current.speed ?? 1;

      if (spd === 0) {
        uniformsRef.current.uTime.value = 10.0;
      } else {
        uniformsRef.current.uTime.value = t * 0.001 * spd;
      }

      try {
        rendererRef.current.render({ scene: meshRef.current });
      } catch (e) {}
    };
    animationIdRef.current = requestAnimationFrame(update);

    return () => {
      if (animationIdRef.current) {
        cancelAnimationFrame(animationIdRef.current);
        animationIdRef.current = null;
      }
      ro.disconnect();
      window.removeEventListener('mousemove', handleMouseMove);
      if (gl.canvas.parentElement === container) container.removeChild(gl.canvas);
      rendererRef.current = null;
      uniformsRef.current = null;
      meshRef.current = null;
    };
  }, []); // Mount ONLY ONCE!

  // Update uniforms in-place
  useEffect(() => {
    const u = uniformsRef.current;
    if (!u) return;

    u.uBaseColor.value.set(baseColor);
    u.uAmplitude.value = amplitude;
    u.uFrequencyX.value = frequencyX;
    u.uFrequencyY.value = frequencyY;
  }, [baseColor, amplitude, frequencyX, frequencyY]);

  return (
    <div
      ref={containerRef}
      className={`liquidChrome-container ${className}`}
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
      {...props}
    />
  );
};

export default LiquidChrome;
