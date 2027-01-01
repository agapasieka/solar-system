import * as THREE from './vendor/three.module.js';

const cfg = Object.assign(
  { clusterName: 'local', environment: 'local', planetColor: '#4da3ff', sunColor: '#ffb347', version: 'dev' },
  window.SOLAR || {}
);

document.getElementById('lbl-cluster').textContent = cfg.clusterName;
document.getElementById('lbl-env').textContent = cfg.environment;
document.getElementById('lbl-version').textContent = cfg.version;

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x05060f);
const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);

// Sun: self-lit sphere + point light at the origin.
const sunColor = new THREE.Color(cfg.sunColor);
const sun = new THREE.Mesh(new THREE.SphereGeometry(2, 48, 32), new THREE.MeshBasicMaterial({ color: sunColor }));
scene.add(sun);
scene.add(new THREE.PointLight(0xffffff, 70, 0, 2));
scene.add(new THREE.AmbientLight(0x404060, 1.2));

// v1: four inner planets. Sizes/speeds are for looks, not astronomy.
const base = new THREE.Color(cfg.planetColor);
const planets = [
  { r: 4,    size: 0.40, speed: 1.6,  hue: -0.02 },
  { r: 6,    size: 0.65, speed: 1.1,  hue: 0.0 },
  { r: 8.5,  size: 0.70, speed: 0.85, hue: 0.02 },
  { r: 11,   size: 0.50, speed: 0.6,  hue: 0.04 },
].map((p, i) => {
  const color = base.clone().offsetHSL(p.hue, 0, 0);
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(p.size, 32, 24),
    new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0 })
  );
  scene.add(mesh);
  const orbit = new THREE.Mesh(
    new THREE.RingGeometry(p.r - 0.02, p.r + 0.02, 128),
    new THREE.MeshBasicMaterial({ color: 0x8890b8, transparent: true, opacity: 0.35, side: THREE.DoubleSide })
  );
  orbit.rotation.x = Math.PI / 2;
  scene.add(orbit);
  return { ...p, mesh, phase: i * 1.7 };
});

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

function frame(t) {
  const s = t / 1000;
  // Reduced motion: a single still frame, no orbit or camera animation.
  const time = reduceMotion.matches ? 0 : s;
  for (const p of planets) {
    const a = p.phase + time * p.speed * 0.3;
    p.mesh.position.set(Math.cos(a) * p.r, 0, Math.sin(a) * p.r);
    p.mesh.rotation.y = time * 0.5;
  }
  const ca = time * 0.05;
  camera.position.set(Math.sin(ca) * 6, 9 + Math.sin(ca * 2) * 1.5, 22);
  camera.lookAt(0, 0, 0);
  renderer.render(scene, camera);
}

window.addEventListener('resize', () => { resize(); if (reduceMotion.matches) frame(0); });
resize();

function loop(t) {
  frame(t);
  if (!reduceMotion.matches) requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
// If the user toggles the OS setting while the page is open, restart or freeze accordingly.
reduceMotion.addEventListener('change', () => requestAnimationFrame(loop));
