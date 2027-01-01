// Approximate heliocentric planet positions (pure ES module, no DOM, no three.js).
//
// Keplerian elements and their per-century rates are copied verbatim from
// JPL "Approximate Positions of the Planets", Table 1 (mean ecliptic and equinox of J2000,
// valid 1800 AD - 2050 AD): https://ssd.jpl.nasa.gov/planets/approx_pos.html
// Earth uses the "EM Bary" (Earth/Moon barycentre) row. Accuracy inside that window is
// a fraction of a degree for most planets (JPL quotes arcminutes); outside it errors grow.

const DEG = Math.PI / 180;
export const J2000 = 2451545.0;

// [a (au), e, I (deg), L (deg), long.peri. (deg), long.node (deg)], then the rates per Julian century.
export const ELEMENTS = {
  mercury: [[0.38709927, 0.20563593, 7.00497902, 252.25032350, 77.45779628, 48.33076593],
            [0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081]],
  venus:   [[0.72333566, 0.00677672, 3.39467605, 181.97909950, 131.60246718, 76.67984255],
            [0.00000390, -0.00004107, -0.00078890, 58517.81538729, 0.00268329, -0.27769418]],
  earth:   [[1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0.0],
            [0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0.0]],
  mars:    [[1.52371034, 0.09339410, 1.84969142, -4.55343205, -23.94362959, 49.55953891],
            [0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343]],
  jupiter: [[5.20288700, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909],
            [-0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106]],
  saturn:  [[9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448],
            [-0.00125060, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794]],
  uranus:  [[19.18916464, 0.04725744, 0.77263783, 313.23810451, 170.95427630, 74.01692503],
            [-0.00196176, -0.00004397, -0.00242939, 428.48202785, 0.40805281, 0.04240589]],
  neptune: [[30.06992276, 0.00859048, 1.77004347, -55.12002969, 44.96476227, 131.78422574],
            [0.00026291, 0.00005105, 0.00035372, 218.45945325, -0.32241464, -0.00508664]],
};

export const PLANETS = Object.keys(ELEMENTS);

/** Julian Date of a JS Date (UTC). 2000-01-01T12:00:00Z -> 2451545. */
export function julianDate(date) {
  return date.getTime() / 86400000 + 2440587.5;
}

/** Inverse of julianDate. */
export function dateFromJulian(jd) {
  return new Date((jd - 2440587.5) * 86400000);
}

function elementsAt(planet, jd) {
  const row = ELEMENTS[planet];
  if (!row) throw new Error(`unknown planet: ${planet}`);
  const T = (jd - J2000) / 36525; // Julian centuries since J2000
  const [a, e, I, L, peri, node] = row[0].map((v, i) => v + row[1][i] * T);
  return { a, e, I, L, peri, node };
}

/** Solve Kepler's equation M = E - e* sin E (degrees), Newton iteration to 1e-6 deg. */
export function solveKepler(Mdeg, e) {
  const eStar = e / DEG; // e in degrees, as in the JPL recipe
  let E = Mdeg + eStar * Math.sin(Mdeg * DEG);
  for (let i = 0; i < 50; i++) {
    const dM = Mdeg - (E - eStar * Math.sin(E * DEG));
    const dE = dM / (1 - e * Math.cos(E * DEG));
    E += dE;
    if (Math.abs(dE) <= 1e-6) break;
  }
  return E;
}

function wrap180(deg) {
  return ((((deg + 180) % 360) + 360) % 360) - 180;
}

/** Heliocentric position in au, J2000 ecliptic frame (x towards the equinox, z to the ecliptic north). */
export function heliocentric(planet, jd) {
  const { a, e, I, L, peri, node } = elementsAt(planet, jd);
  const w = peri - node;                 // argument of perihelion
  const M = wrap180(L - peri);           // mean anomaly, -180..180
  const E = solveKepler(M, e) * DEG;     // eccentric anomaly
  const xp = a * (Math.cos(E) - e);      // orbital-plane coordinates
  const yp = a * Math.sqrt(1 - e * e) * Math.sin(E);
  return orbitalToEcliptic(xp, yp, w * DEG, node * DEG, I * DEG);
}

function orbitalToEcliptic(xp, yp, w, O, I) {
  const cw = Math.cos(w), sw = Math.sin(w), cO = Math.cos(O), sO = Math.sin(O), cI = Math.cos(I), sI = Math.sin(I);
  return {
    x: (cw * cO - sw * sO * cI) * xp + (-sw * cO - cw * sO * cI) * yp,
    y: (cw * sO + sw * cO * cI) * xp + (-sw * sO + cw * cO * cI) * yp,
    z: (sw * sI) * xp + (cw * sI) * yp,
  };
}

/** Heliocentric ecliptic longitude in degrees, 0..360. */
export function eclipticLongitudeDeg(planet, jd) {
  const { x, y } = heliocentric(planet, jd);
  const l = Math.atan2(y, x) / DEG;
  return l < 0 ? l + 360 : l;
}

/** Points (au, J2000 ecliptic) along the full osculating ellipse at jd, for drawing the orbit. */
export function orbitPath(planet, jd, segments = 256) {
  const { a, e, I, peri, node } = elementsAt(planet, jd);
  const pts = [];
  for (let i = 0; i <= segments; i++) {
    const E = (i / segments) * 2 * Math.PI;
    const xp = a * (Math.cos(E) - e);
    const yp = a * Math.sqrt(1 - e * e) * Math.sin(E);
    pts.push(orbitalToEcliptic(xp, yp, (peri - node) * DEG, node * DEG, I * DEG));
  }
  return pts;
}
