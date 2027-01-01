import * as THREE from './vendor/three.module.js';
import { OrbitControls } from './vendor/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from './vendor/addons/renderers/CSS2DRenderer.js';
import { EffectComposer } from './vendor/addons/postprocessing/EffectComposer.js';
import { RenderPass } from './vendor/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from './vendor/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from './vendor/addons/postprocessing/OutputPass.js';
import { julianDate, dateFromJulian, heliocentric, orbitPath } from './ephemeris.js';

const cfg = Object.assign(
  { clusterName: 'local', environment: 'local', planetColor: '#4da3ff', sunColor: '#ffb347', version: 'dev' },
  window.SOLAR || {}
);

document.getElementById('lbl-cluster').textContent = cfg.clusterName;
document.getElementById('lbl-env').textContent = cfg.environment;
document.getElementById('lbl-version').textContent = cfg.version;

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const still = () => reduceMotion.matches;

// ---------------------------------------------------------------- renderer, scene, camera
const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x02030a);
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 4000);

const labelRenderer = new CSS2DRenderer();
labelRenderer.domElement.className = 'label-layer';
labelRenderer.domElement.setAttribute('aria-hidden', 'true');
document.body.appendChild(labelRenderer.domElement);

// Seeded PRNG so the sky and textures look the same on every load.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- coordinates and scale
// Ephemeris frame: J2000 ecliptic, z = ecliptic north. Scene: y up. (x, y, z) -> (x, z, -y) is a
// proper rotation, so looking down from +y shows the planets anticlockwise, as from ecliptic north.
// Distances are compressed radially (r_scene = K * r_au^0.5); directions (longitude and latitude)
// stay real, so the arrangement you see is the real one.
const K = 8;
function toScene(p, out = new THREE.Vector3()) {
  const r = Math.hypot(p.x, p.y, p.z);
  const s = r > 0 ? (K * Math.sqrt(r)) / r : 0;
  return out.set(p.x * s, p.z * s, -p.y * s);
}

// ---------------------------------------------------------------- starfield
// Stars on a large sphere, tinted by stellar temperature, with a Milky Way band along the real
// galactic plane (north galactic pole at ecliptic lon 180.0, lat +29.8; centre at lon 266.8, lat -5.5).
const STAR_R = 1500;
function eclDir(lonDeg, latDeg) {
  const l = lonDeg * Math.PI / 180, b = latDeg * Math.PI / 180;
  return new THREE.Vector3(Math.cos(b) * Math.cos(l), Math.cos(b) * Math.sin(l), Math.sin(b));
}
const gZ = eclDir(180.02, 29.81);
const gX = eclDir(266.84, -5.54);
gX.sub(gZ.clone().multiplyScalar(gX.dot(gZ))).normalize();
const gY = new THREE.Vector3().crossVectors(gZ, gX);

// Approximate colours of O/B .. M stars, and how often each is picked (hot stars over-represented: they are the bright ones).
const STAR_TINTS = [
  ['#9bb0ff', 0.08], ['#aabfff', 0.12], ['#cad7ff', 0.16], ['#f8f7ff', 0.22],
  ['#fff4ea', 0.18], ['#ffd2a1', 0.14], ['#ffb56c', 0.10],
].map(([c, w]) => [new THREE.Color(c), w]);

function pickTint(r) {
  let acc = 0;
  for (const [c, w] of STAR_TINTS) { acc += w; if (r < acc) return c; }
  return STAR_TINTS[STAR_TINTS.length - 1][0];
}

function gaussian(rand) {
  return Math.sqrt(-2 * Math.log(rand() + 1e-9)) * Math.cos(2 * Math.PI * rand());
}

function makeStars() {
  const rand = rng(20270101);
  const FIELD = 7000, BAND = 6000, DUST = 12000;
  const n = FIELD + BAND + DUST;
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
  const size = new Float32Array(n), phase = new Float32Array(n);
  const v = new THREE.Vector3(), scenePos = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    let bright, sz;
    if (i < FIELD) { // uniform sky
      const z = rand() * 2 - 1, a = rand() * Math.PI * 2, s = Math.sqrt(1 - z * z);
      v.set(s * Math.cos(a), s * Math.sin(a), z);
      const m = Math.pow(rand(), 6); // few bright, many faint
      sz = 1.2 + m * 5.5; bright = 0.35 + m * 0.9;
    } else { // galactic band: stars, then faint dust that makes the soft glow
      const dust = i >= FIELD + BAND;
      // longitude denser towards the galactic centre; latitude thin Gaussian, thicker at the bulge
      const l = rand() < 0.5 ? gaussian(rand) * 1.0 : (rand() * 2 - 1) * Math.PI;
      const bulge = Math.exp(-l * l / 0.35);
      const b = gaussian(rand) * (dust ? 0.07 + 0.09 * bulge : 0.05 + 0.06 * bulge);
      const cb = Math.cos(b);
      v.copy(gX).multiplyScalar(cb * Math.cos(l)).addScaledVector(gY, cb * Math.sin(l)).addScaledVector(gZ, Math.sin(b));
      if (dust) { sz = 2.0 + rand() * 4.0; bright = (0.06 + 0.10 * bulge) * (0.4 + rand()); }
      else { const m = Math.pow(rand(), 5); sz = 1.1 + m * 4.0; bright = 0.3 + m * 0.8 + 0.15 * bulge; }
    }
    v.normalize().multiplyScalar(STAR_R);
    scenePos.set(v.x, v.z, -v.y);
    pos.set([scenePos.x, scenePos.y, scenePos.z], i * 3);
    const c = i >= FIELD + BAND ? STAR_TINTS[rand() < 0.5 ? 3 : 4][0] : pickTint(rand());
    col.set([c.r * bright, c.g * bright, c.b * bright], i * 3);
    size[i] = sz;
    phase[i] = i >= FIELD + BAND ? -1 : rand() * Math.PI * 2; // dust does not twinkle
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('size', new THREE.BufferAttribute(size, 1));
  g.setAttribute('phase', new THREE.BufferAttribute(phase, 1));
  const m = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uTwinkle: { value: 1 }, uPixelRatio: { value: renderer.getPixelRatio() } },
    vertexShader: /* glsl */`
      attribute float size; attribute float phase; attribute vec3 color;
      uniform float uTime, uTwinkle, uPixelRatio;
      varying vec3 vColor;
      void main() {
        float tw = phase < 0.0 ? 1.0 : 1.0 + uTwinkle * 0.35 * sin(uTime * (0.7 + fract(phase * 7.13) * 2.3) + phase);
        vColor = color * tw;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = size * uPixelRatio;
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vColor;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float a = smoothstep(1.0, 0.0, d);
        a = a * a + 0.6 * smoothstep(0.35, 0.0, d);  // soft halo + bright core
        gl_FragColor = vec4(vColor * a, 1.0);
      }`,
    blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
  });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false;
  pts.renderOrder = -1;
  return pts;
}
const stars = makeStars();
scene.add(stars);

// Soft Milky Way glow: a sky dome whose brightness falls off with galactic latitude, brighter and
// wider towards the galactic centre, broken up by noise and a dark dust lane (the Great Rift).
function makeMilkyWay() {
  const toScene3 = (v) => new THREE.Vector3(v.x, v.z, -v.y);
  const x = toScene3(gX), y = toScene3(gY), z = toScene3(gZ);
  const gal = new THREE.Matrix3().set(x.x, x.y, x.z, y.x, y.y, y.z, z.x, z.y, z.z); // scene -> galactic
  const m = new THREE.ShaderMaterial({
    uniforms: { uGal: { value: gal }, uIntensity: { value: 0.30 } },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform mat3 uGal; uniform float uIntensity;
      varying vec3 vDir;
      float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float noise(vec3 x) {
        vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
                   mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
      }
      float fbm(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * noise(p); p *= 2.03; a *= 0.5; } return s; }
      void main() {
        vec3 d = normalize(vDir);
        vec3 g = uGal * d;
        float b = asin(clamp(g.z, -1.0, 1.0));
        float l = atan(g.y, g.x);
        float bulge = exp(-l * l / 0.45);
        float w = 0.09 + 0.13 * bulge;
        float band = exp(-b * b / (w * w));
        float n = fbm(d * 5.0);
        float rift = 1.0 - 0.75 * exp(-pow((b - 0.015 - 0.03 * sin(l * 3.0)) / 0.03, 2.0)) * smoothstep(1.9, 0.2, abs(l));
        float glow = band * (0.35 + 0.9 * bulge) * smoothstep(0.25, 0.85, n) * 1.6 * rift;
        vec3 col = mix(vec3(0.50, 0.58, 0.90), vec3(1.0, 0.80, 0.58), bulge);
        gl_FragColor = vec4(col * glow * uIntensity, 1.0);
      }`,
    side: THREE.BackSide, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, transparent: true,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(STAR_R * 1.2, 96, 48), m);
  dome.renderOrder = -2;
  dome.frustumCulled = false;
  return dome;
}
scene.add(makeMilkyWay());

// ---------------------------------------------------------------- canvas textures
function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// Latitude bands (for the gas giants): list of [stop 0..1, colour].
function bands(stops, seed, wobble = 0) {
  return canvasTexture(512, 256, (g, w, h) => {
    const rand = rng(seed);
    const grad = g.createLinearGradient(0, 0, 0, h);
    for (const [s, c] of stops) grad.addColorStop(s, c);
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    // thin turbulent streaks
    for (let i = 0; i < 90; i++) {
      const y = rand() * h, len = 40 + rand() * 260, x = rand() * w;
      g.strokeStyle = `rgba(${rand() < 0.5 ? '255,245,225' : '90,55,30'},${0.04 + rand() * 0.08})`;
      g.lineWidth = 1 + rand() * 3;
      g.beginPath(); g.moveTo(x, y);
      g.bezierCurveTo(x + len / 3, y + (rand() - 0.5) * wobble, x + 2 * len / 3, y + (rand() - 0.5) * wobble, x + len, y);
      g.stroke();
    }
  });
}

// Rocky surfaces: base colour plus soft blotches.
function blotches(base, spots, seed, extra) {
  return canvasTexture(512, 256, (g, w, h) => {
    const rand = rng(seed);
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    for (const [colour, count, rMin, rMax] of spots) {
      for (let i = 0; i < count; i++) {
        const x = rand() * w, y = h * (0.12 + rand() * 0.76), r = rMin + rand() * (rMax - rMin);
        const gr = g.createRadialGradient(x, y, 0, x, y, r);
        gr.addColorStop(0, colour); gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
      }
    }
    if (extra) extra(g, w, h, rand);
  });
}

function polarCaps(g, w, h, size) {
  g.fillStyle = 'rgba(245,248,255,0.9)';
  g.fillRect(0, 0, w, h * size);
  g.fillRect(0, h * (1 - size), w, h * size);
}

// ---------------------------------------------------------------- planets
// tilt: obliquity in degrees. radius: real equatorial radius in Earth radii; drawn at 0.55 * radius^0.45 (Jupiter biggest, Mercury smallest).
const PLANET_DEFS = [
  { id: 'mercury', name: 'Mercury', tilt: 0.03, radius: 0.383, tex: () => blotches('#8f8b86', [['rgba(60,58,56,0.5)', 60, 4, 18], ['rgba(190,186,180,0.35)', 40, 3, 12]], 1) },
  { id: 'venus', name: 'Venus', tilt: 177.4, radius: 0.949, tex: () => bands([[0, '#e9d9a6'], [0.3, '#f3e6bd'], [0.5, '#e6cf92'], [0.7, '#f1e2b4'], [1, '#e2cf9a']], 2, 30) },
  { id: 'earth', name: 'Earth', tilt: 23.44, radius: 1.0, tex: () => blotches('#1f5fa8',
      [['rgba(58,120,52,0.95)', 26, 14, 44], ['rgba(170,150,95,0.8)', 10, 8, 22], ['rgba(255,255,255,0.45)', 40, 6, 26]], 3,
      (g, w, h) => polarCaps(g, w, h, 0.07)) },
  { id: 'mars', name: 'Mars', tilt: 25.19, radius: 0.532, tex: () => blotches('#b5502c', [['rgba(90,40,22,0.6)', 30, 10, 36], ['rgba(215,120,70,0.4)', 30, 8, 24]], 4,
      (g, w, h) => polarCaps(g, w, h, 0.045)) },
  { id: 'jupiter', name: 'Jupiter', tilt: 3.13, radius: 11.21, tex: () => {
      const t = bands([[0, '#cdb89a'], [0.18, '#e8dcc4'], [0.3, '#b98b62'], [0.38, '#efe3cc'], [0.46, '#c8936a'], [0.5, '#f1e7d4'],
        [0.56, '#b7825b'], [0.64, '#eadbc0'], [0.74, '#c39c78'], [0.86, '#e4d6bc'], [1, '#bfa98a']], 5, 8);
      const g = t.image.getContext('2d'); // Great Red Spot
      const gr = g.createRadialGradient(330, 166, 2, 330, 166, 20);
      gr.addColorStop(0, 'rgba(178,82,52,0.95)'); gr.addColorStop(1, 'rgba(178,82,52,0)');
      g.fillStyle = gr; g.beginPath(); g.ellipse(330, 166, 26, 14, 0, 0, Math.PI * 2); g.fill();
      return t;
    } },
  { id: 'saturn', name: 'Saturn', tilt: 26.73, radius: 9.45, rings: true, tex: () => bands([[0, '#cdb583'], [0.25, '#e6d3a1'], [0.4, '#d8bd85'], [0.5, '#eddcad'],
      [0.6, '#d3b67d'], [0.75, '#e4cf9c'], [1, '#c7ab78']], 6, 4) },
  { id: 'uranus', name: 'Uranus', tilt: 97.77, radius: 4.01, tex: () => bands([[0, '#a6e3e6'], [0.5, '#b8eef0'], [1, '#9fdadf']], 7, 2) },
  { id: 'neptune', name: 'Neptune', tilt: 28.32, radius: 3.88, tex: () => bands([[0, '#2a4fb8'], [0.3, '#3b64d0'], [0.45, '#2c52bd'], [0.6, '#4a72da'], [1, '#2647ac']], 8, 6) },
];

const planetColor = new THREE.Color(cfg.planetColor);
const spinAxis = new THREE.Vector3(0, 1, 0);

function ringTexture() {
  // Radial profile along u (inner -> outer): C ring faint, B ring bright, Cassini gap, A ring.
  const c = document.createElement('canvas');
  c.width = 512; c.height = 4;
  const g = c.getContext('2d');
  const rand = rng(9);
  for (let x = 0; x < 512; x++) {
    const u = x / 511;
    let a = u < 0.18 ? 0.18 : u < 0.56 ? 0.85 : u < 0.62 ? 0.08 : u < 0.93 ? 0.6 : 0.2;
    a *= 0.75 + rand() * 0.25;
    const l = 190 + Math.round(40 * u);
    g.fillStyle = `rgba(${l + 20},${l},${l - 40},${a})`;
    g.fillRect(x, 0, 1, 4);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const planets = PLANET_DEFS.map((def, i) => {
  const size = 0.55 * Math.pow(def.radius, 0.45);
  const group = new THREE.Group();
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(size, 48, 32),
    new THREE.MeshStandardMaterial({ map: def.tex(), roughness: 0.9, metalness: 0 })
  );
  mesh.rotation.x = def.tilt * Math.PI / 180; // real obliquity (Uranus rolls on its side); spin is about local y
  group.add(mesh);

  if (def.rings) {
    const inner = size * 1.25, outer = size * 2.3;
    const geo = new THREE.RingGeometry(inner, outer, 128, 1);
    const p = geo.attributes.position, uv = geo.attributes.uv;
    for (let k = 0; k < p.count; k++) {
      const r = Math.hypot(p.getX(k), p.getY(k));
      uv.setXY(k, (r - inner) / (outer - inner), 0.5);
    }
    const ring = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      map: ringTexture(), transparent: true, side: THREE.DoubleSide, depthWrite: false, color: 0xbbb4a0,
    }));
    ring.rotation.x = -Math.PI / 2 + def.tilt * Math.PI / 180; // in Saturn's equatorial plane
    group.add(ring);
  }

  const el = document.createElement('div');
  el.className = 'planet-label';
  el.textContent = def.name;
  el.style.color = cfg.planetColor; // CSSOM, allowed by the CSP
  const label = new CSS2DObject(el);
  label.position.set(0, size + 0.35, 0);
  label.center.set(0.5, 1);
  group.add(label);
  scene.add(group);

  const orbit = new THREE.LineLoop(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: planetColor, transparent: true, opacity: 0.38, depthWrite: false })
  );
  scene.add(orbit);
  return { ...def, group, mesh, orbit, spin: 0.6 / (1 + i * 0.25) };
});

function updateOrbits(jd) {
  for (const p of planets) {
    const pts = orbitPath(p.id, jd, 360).map((q) => toScene(q));
    p.orbit.geometry.setFromPoints(pts);
  }
}

// ---------------------------------------------------------------- sun and light
const sunColor = new THREE.Color(cfg.sunColor);
const sun = new THREE.Mesh(
  new THREE.SphereGeometry(1.5, 64, 32),
  new THREE.MeshBasicMaterial({ color: sunColor.clone().multiplyScalar(2.2) })
);
scene.add(sun);

const corona = new THREE.Sprite(new THREE.SpriteMaterial({
  map: canvasTexture(256, 256, (g, w, h) => {
    const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.18, 'rgba(255,255,255,0.45)');
    gr.addColorStop(0.45, 'rgba(255,255,255,0.08)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  }),
  color: sunColor, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
}));
corona.scale.set(9, 9, 1);
scene.add(corona);

const sunLight = new THREE.PointLight(sunColor.clone().lerp(new THREE.Color(0xffffff), 0.6), 3.2, 0, 0);
scene.add(sunLight);
scene.add(new THREE.AmbientLight(0x3a4060, 0.35));

// ---------------------------------------------------------------- post-processing (sun bloom)
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 1.2, 0.5, 0.85);
composer.addPass(bloom);
composer.addPass(new OutputPass());

// ---------------------------------------------------------------- camera controls
// 3/4 view from 36 deg above the ecliptic, from ecliptic longitude 295 looking towards 115: that line
// of sight lies in the galactic plane, so the Milky Way runs right behind the sun, and the planets
// (around lon 0-140 in 2027) show their lit side.
{
  const lon = 295 * Math.PI / 180, elev = 36 * Math.PI / 180, dist = 108;
  camera.position.set(Math.cos(lon), 0, -Math.sin(lon)).multiplyScalar(dist * Math.cos(elev)).setY(dist * Math.sin(elev));
}
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0, 0);
controls.minDistance = 6;
controls.maxDistance = 180;
controls.enablePan = false;
controls.rotateSpeed = 0.6;
controls.zoomSpeed = 0.8;
controls.autoRotateSpeed = 0.25;
let userMoved = false;
controls.addEventListener('start', () => { userMoved = true; controls.autoRotate = false; });

// ---------------------------------------------------------------- time
// Time-lapse: one Earth year per 20 real seconds. Elements are valid 1800-2050: past 2050 the
// clock wraps back to today so positions stay real.
const DAYS_PER_SECOND = 365.25 / 20;
const JD_2050 = julianDate(new Date('2050-01-01T00:00:00Z'));
let simJD = julianDate(new Date());
let orbitJD = simJD;
let playing = !still();
let userPaused = false; // the user's own Pause survives reduced-motion toggles

const dateEl = document.getElementById('sim-date');
const playBtn = document.getElementById('btn-play');
const todayBtn = document.getElementById('btn-today');
const noteEl = document.getElementById('sim-note');
let shownDay = '';

function placePlanets(jd) {
  for (const p of planets) toScene(heliocentric(p.id, jd), p.group.position);
  const day = dateFromJulian(jd).toISOString().slice(0, 10);
  if (day !== shownDay) { dateEl.textContent = day; dateEl.dateTime = day; shownDay = day; }
  if (Math.abs(jd - orbitJD) > 3652) { orbitJD = jd; updateOrbits(jd); }
}

function syncButtons() {
  const rm = still();
  playBtn.disabled = rm;
  playBtn.textContent = playing ? 'Pause' : 'Play';
  playBtn.setAttribute('aria-label', playing ? 'Pause time-lapse' : 'Play time-lapse');
  noteEl.textContent = rm ? 'time-lapse off (reduced motion)' : playing ? '1 year per 20 s' : 'paused';
  controls.enableDamping = !rm;
  controls.autoRotate = !rm && !userMoved;
  stars.material.uniforms.uTwinkle.value = rm ? 0 : 1;
}

playBtn.addEventListener('click', () => { playing = !playing; userPaused = !playing; syncButtons(); });
todayBtn.addEventListener('click', () => {
  simJD = julianDate(new Date());
  placePlanets(simJD);
  requestRender();
});

// ---------------------------------------------------------------- render loop
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(w, h);
  labelRenderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

function draw() {
  composer.render();
  labelRenderer.render(scene, camera);
}

let last = performance.now();
let running = false;
function loop(now) {
  const dt = Math.min(Math.max((now - last) / 1000, 0), 0.1); // rAF time can precede `last`
  last = now;
  if (still()) { running = false; draw(); return; }
  if (playing) {
    simJD += dt * DAYS_PER_SECOND;
    if (simJD > JD_2050) simJD = julianDate(new Date());
    placePlanets(simJD);
  }
  for (const p of planets) p.mesh.rotateOnAxis(spinAxis, dt * p.spin);
  stars.material.uniforms.uTime.value = now / 1000;
  controls.update(dt);
  draw();
  requestAnimationFrame(loop);
}

// Reduced motion renders on demand: one still frame, redrawn on drag, resize and Today.
let pending = false;
function requestRender() {
  if (!still() || pending) return;
  pending = true;
  requestAnimationFrame(() => { pending = false; controls.update(); draw(); });
}

function start() {
  syncButtons();
  if (still()) { playing = false; syncButtons(); requestRender(); return; }
  if (!running) { running = true; last = performance.now(); requestAnimationFrame(loop); }
}

controls.addEventListener('change', requestRender);
window.addEventListener('resize', () => { resize(); requestRender(); });
// If the user toggles the OS setting while the page is open, restart or freeze accordingly.
reduceMotion.addEventListener('change', () => {
  if (still()) { simJD = julianDate(new Date()); placePlanets(simJD); } else { playing = !userPaused; }
  start();
});

resize();
updateOrbits(orbitJD);
placePlanets(simJD);
start();
