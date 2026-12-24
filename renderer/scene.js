// Bliss — 3D «полосатый тор» с кристаллом внутри и облаком пылинок.
// Чёрно-белый, реагирует на громкость (level 0..1).
import * as THREE from '../node_modules/three/build/three.module.js';

const NOISE = /* glsl */`
vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1.0/6.0,1.0/3.0);const vec4 D=vec4(0.0,0.5,1.0,2.0);
  vec3 i=floor(v+dot(v,C.yyy));vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz);vec3 l=1.0-g;vec3 i1=min(g.xyz,l.zxy);vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx;vec3 x2=x0-i2+C.yyy;vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
  float n_=0.142857142857;vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.0*floor(p*ns.z*ns.z);vec4 x_=floor(j*ns.z);vec4 y_=floor(j-7.0*x_);
  vec4 x=x_*ns.x+ns.yyyy;vec4 y=y_*ns.x+ns.yyyy;vec4 h=1.0-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy);vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.0+1.0;vec4 s1=floor(b1)*2.0+1.0;vec4 sh=-step(h,vec4(0.0));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x);vec3 p1=vec3(a0.zw,h.y);vec3 p2=vec3(a1.xy,h.z);vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
  vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0);m=m*m;
  return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}`;

const torusVert = /* glsl */`
uniform float uTime; uniform float uLevel;
varying vec2 vUv; varying vec3 vNormal; varying vec3 vPos; varying float vN;
${NOISE}
void main(){
  vUv = uv;
  float n = snoise(position * 1.1 + vec3(0.0, uTime * 0.25, 0.0));
  vN = n;
  vec3 p = position + normal * n * (0.07 + uLevel * 0.16);
  vNormal = normalize(normalMatrix * normal);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vPos = mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;

const torusFrag = /* glsl */`
uniform float uTime; uniform float uLevel;
varying vec2 vUv; varying vec3 vNormal; varying vec3 vPos; varying float vN;
void main(){
  // полосы закручиваются вокруг трубы тора (спираль), а не горизонтально как у планеты
  float band = vUv.y * 1.0 + vUv.x * 9.0 + vN * 0.35 - uTime * 0.12;
  float s = fract(band * 4.0);
  float w = 0.5 + 0.12 * sin(vUv.x * 18.0 + uTime) + uLevel * 0.15;
  float line = smoothstep(w - 0.04, w, s) - smoothstep(0.98, 1.0, s);
  vec3 L = normalize(vec3(-0.4, 0.7, 0.6));
  float diff = clamp(dot(normalize(vNormal), L), 0.0, 1.0);
  float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(-vPos))), 3.0);
  float shade = 0.18 + 0.95 * diff;
  float c = line * shade + rim * 0.35 * line;
  gl_FragColor = vec4(vec3(c), 1.0);
}`;

export function createTorusScene(canvas, opts = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  const prSteps = [...new Set([Math.min(window.devicePixelRatio || 1, 2), 1.5, 1.25, 1])].sort((x, y) => y - x);
  let prIdx = 0;
  renderer.setPixelRatio(prSteps[0]);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);
  camera.position.set(0, 0, opts.distance || 6.4);

  const group = new THREE.Group();
  scene.add(group);

  const uniforms = { uTime: { value: 0 }, uLevel: { value: 0 } };
  const torus = new THREE.Mesh(
    new THREE.TorusGeometry(1.15, 0.5, 180, 360),
    new THREE.ShaderMaterial({ uniforms, vertexShader: torusVert, fragmentShader: torusFrag })
  );
  group.add(torus);

  // кристалл в центре
  const crystal = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.OctahedronGeometry(0.42, 0)),
    new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 })
  );
  group.add(crystal);
  const crystalInner = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.OctahedronGeometry(0.24, 0)),
    new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45 })
  );
  group.add(crystalInner);

  // облако пылинок по спирали (вместо колец)
  const N = 1400;
  const pos = new Float32Array(N * 3);
  const seed = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = 2.0 + Math.pow(Math.random(), 2) * 1.4;
    pos[i * 3] = Math.cos(a) * r;
    pos[i * 3 + 1] = (Math.random() - 0.5) * 0.5 * (r - 1.6);
    pos[i * 3 + 2] = Math.sin(a) * r;
    seed[i] = Math.random();
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  dustGeo.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
  const dust = new THREE.Points(dustGeo, new THREE.ShaderMaterial({
    uniforms,
    transparent: true, depthWrite: false,
    vertexShader: /* glsl */`
      uniform float uTime; uniform float uLevel; attribute float seed; varying float vA;
      void main(){
        vec3 p = position;
        float a = uTime * (0.05 + seed * 0.08);
        p.xz = mat2(cos(a), -sin(a), sin(a), cos(a)) * p.xz;
        p.y += sin(uTime * 0.6 + seed * 30.0) * 0.06;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = (1.2 + seed * 2.4 + uLevel * 2.0) * (6.0 / -mv.z);
        vA = 0.25 + 0.75 * fract(seed * 7.0 + uTime * 0.1);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      varying float vA;
      void main(){ float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard; gl_FragColor = vec4(vec3(1.0), (1.0 - d * 2.0) * vA); }`
  }));
  group.add(dust);

  // тонкая пунктирная орбита-эллипс
  const orbitPts = [];
  for (let i = 0; i <= 256; i++) { const a = i / 256 * Math.PI * 2; orbitPts.push(new THREE.Vector3(Math.cos(a) * 2.55, 0, Math.sin(a) * 2.55)); }
  const orbit = new THREE.Line(new THREE.BufferGeometry().setFromPoints(orbitPts),
    new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 0.06, gapSize: 0.09, transparent: true, opacity: 0.55 }));
  orbit.computeLineDistances();
  group.add(orbit);

  group.rotation.set(opts.tiltX ?? 1.05, 0, opts.tiltZ ?? -0.32);

  let level = 0, target = 0, mouseX = 0, mouseY = 0, running = true, raf = 0, last = performance.now(), t = Math.random() * 100;
  let visible = true, emaMs = 0, cool = 0;
  const onMove = e => { mouseX = e.clientX / innerWidth - 0.5; mouseY = e.clientY / innerHeight - 0.5; };
  window.addEventListener('pointermove', onMove);

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  resize();
  const ro = new ResizeObserver(resize); ro.observe(canvas);
  const io = new IntersectionObserver(es => { visible = es[0].isIntersecting; if (visible) last = performance.now(); });
  io.observe(canvas);

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (!running || !visible) return;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    level += (target - level) * 0.12;
    t += dt * (1 + level * 1.5);
    uniforms.uTime.value = t;
    uniforms.uLevel.value = level;
    torus.rotation.z += dt * 0.12;
    crystal.rotation.y += dt * (0.5 + level * 2);
    crystal.rotation.x += dt * 0.2;
    crystalInner.rotation.y -= dt * 0.8;
    const s = 1 + level * 0.35; crystal.scale.setScalar(s);
    dust.rotation.y -= dt * 0.03;
    group.rotation.x += (((opts.tiltX ?? 1.05) + mouseY * 0.25) - group.rotation.x) * 0.04;
    group.rotation.y += ((mouseX * 0.35) - group.rotation.y) * 0.04;
    const t0 = performance.now();
    renderer.render(scene, camera);
    const dur = performance.now() - t0;
    emaMs = emaMs ? emaMs * .92 + dur * .08 : dur;
    if (--cool <= 0) {
      if (emaMs > 26 && prIdx < prSteps.length - 1) { prIdx++; renderer.setPixelRatio(prSteps[prIdx]); resize(); emaMs = 0; cool = 60; }
      else if (emaMs < 11 && prIdx > 0) { prIdx--; renderer.setPixelRatio(prSteps[prIdx]); resize(); emaMs = 0; cool = 240; }
    }
  }
  raf = requestAnimationFrame(frame);

  return {
    setLevel(v) { target = v; },
    pause() { running = false; },
    resume() { running = true; last = performance.now(); },
    dispose() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      window.removeEventListener('pointermove', onMove);
      scene.traverse(obj => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          if (Array.isArray(obj.material)) obj.material.forEach(m => m.dispose());
          else obj.material.dispose();
        }
      });
      renderer.dispose();
    }
  };
}
