import React, { useEffect, useRef } from 'react';
import { Renderer, Program, Mesh, Color, Triangle } from 'ogl';
import './Iridescence.css';

export interface IridescenceProps {
  color?: [number, number, number];
  speed?: number;
  amplitude?: number;
  mouseReact?: boolean;
  className?: string;
  style?: React.CSSProperties;
}

const vertexShader = `
attribute vec2 uv;
attribute vec2 position;

varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position, 0, 1);
}
`;

const fragmentShader = `
precision highp float;

uniform float uTime;
uniform vec3 uColor;
uniform vec3 uResolution;
uniform vec2 uMouse;
uniform float uAmplitude;
uniform float uSpeed;

varying vec2 vUv;

void main() {
  float mr = min(uResolution.x, uResolution.y);
  vec2 uv = (vUv.xy * 2.0 - 1.0) * uResolution.xy / mr;

  uv += (uMouse - vec2(0.5)) * uAmplitude;

  float d = -uTime * 0.5 * uSpeed;
  float a = 0.0;
  for (float i = 0.0; i < 8.0; ++i) {
    a += cos(i - d - a * uv.x);
    d += sin(uv.y * i + a);
  }
  d += uTime * 0.5 * uSpeed;
  vec3 col = vec3(cos(uv * vec2(d, a)) * 0.6 + 0.4, cos(a + d) * 0.5 + 0.5);
  col = cos(col * cos(vec3(d, a, 2.5)) * 0.5 + 0.5) * uColor;
  gl_FragColor = vec4(col, 1.0);
}
`;

export const Iridescence: React.FC<IridescenceProps> = ({
  color = [1, 1, 1],
  speed = 1.0,
  amplitude = 0.1,
  mouseReact = true,
  className = '',
  style,
  ...rest
}) => {
  const ctnDom = useRef<HTMLDivElement | null>(null);
  const mousePos = useRef<{ x: number; y: number }>({ x: 0.5, y: 0.5 });
  const programRef = useRef<any>(null);
  const uniformsRef = useRef<any>(null);
  const rendererRef = useRef<any>(null);

  const propsRef = useRef({
    speed,
    mouseReact
  });

  useEffect(() => {
    propsRef.current = { speed, mouseReact };
  }, [speed, mouseReact]);

  // Mount WebGL renderer ONLY ONCE on mount
  useEffect(() => {
    const ctn = ctnDom.current;
    if (!ctn) return;

    const renderer = new Renderer({ alpha: true });
    rendererRef.current = renderer;
    const gl = renderer.gl;
    gl.clearColor(0, 0, 0, 0);

    const geometry = new Triangle(gl);
    const uniforms = {
      uTime: { value: 0 },
      uColor: { value: new Color(color[0], color[1], color[2]) },
      uResolution: {
        value: new Color(gl.canvas.width, gl.canvas.height, gl.canvas.width / gl.canvas.height)
      },
      uMouse: { value: new Float32Array([mousePos.current.x, mousePos.current.y]) },
      uAmplitude: { value: amplitude },
      uSpeed: { value: speed }
    };
    uniformsRef.current = uniforms;

    const program = new Program(gl, {
      vertex: vertexShader,
      fragment: fragmentShader,
      uniforms
    });
    programRef.current = program;

    const mesh = new Mesh(gl, { geometry, program });

    function resize() {
      if (!ctn || !renderer) return;
      renderer.setSize(ctn.offsetWidth, ctn.offsetHeight);
      if (programRef.current) {
        programRef.current.uniforms.uResolution.value = new Color(
          gl.canvas.width,
          gl.canvas.height,
          gl.canvas.width / gl.canvas.height
        );
      }
    }

    const resizeObserver = new ResizeObserver(() => resize());
    resizeObserver.observe(ctn);
    resize();

    let animateId: number;
    function update(t: number) {
      animateId = requestAnimationFrame(update);
      if (programRef.current) {
        programRef.current.uniforms.uTime.value = t * 0.001;
        renderer.render({ scene: mesh });
      }
    }
    animateId = requestAnimationFrame(update);
    ctn.appendChild(gl.canvas);

    function handleMouseMove(e: MouseEvent) {
      if (!ctn || !propsRef.current.mouseReact) return;
      const rect = ctn.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width;
      const y = 1.0 - (e.clientY - rect.top) / rect.height;
      mousePos.current = { x, y };
      if (uniformsRef.current) {
        uniformsRef.current.uMouse.value[0] = x;
        uniformsRef.current.uMouse.value[1] = y;
      }
    }

    window.addEventListener('mousemove', handleMouseMove);

    return () => {
      cancelAnimationFrame(animateId);
      resizeObserver.disconnect();
      window.removeEventListener('mousemove', handleMouseMove);
      if (gl.canvas.parentElement === ctn) ctn.removeChild(gl.canvas);
      programRef.current = null;
      rendererRef.current = null;
      uniformsRef.current = null;
    };
  }, []); // Run ONLY ONCE on mount!

  // Update uniforms in-place without re-creating WebGL renderer
  useEffect(() => {
    const u = uniformsRef.current;
    if (!u) return;

    u.uColor.value.set(color[0], color[1], color[2]);
    u.uSpeed.value = speed;
    u.uAmplitude.value = amplitude;
  }, [color, speed, amplitude]);

  return (
    <div
      ref={ctnDom}
      className={`iridescence-container ${className}`}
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
      {...rest}
    />
  );
};

export default Iridescence;
