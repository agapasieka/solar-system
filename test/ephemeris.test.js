import { test } from 'node:test';
import assert from 'node:assert/strict';
import { julianDate, heliocentric, eclipticLongitudeDeg, solveKepler, PLANETS } from '../src/ephemeris.js';

// Reference values from the public JPL Horizons API (queried 2027-01-01):
//   https://ssd.jpl.nasa.gov/api/horizons.api?format=text&COMMAND='<id>'&EPHEM_TYPE='VECTORS'
//     &CENTER='500@10'&REF_PLANE='ECLIPTIC'&REF_SYSTEM='J2000'&VEC_TABLE='1'&OUT_UNITS='AU-D'
//     &TIME_TYPE='UT'&TLIST='2461406.5','2451545.0'
// ids: 199 Mercury, 299 Venus, 3 Earth-Moon barycentre, 499 Mars, 599 Jupiter, 699 Saturn,
// 799 Uranus, 899 Neptune. lon = atan2(y, x) in degrees, r = |(x, y, z)| in au.
const REF = {
  '2027-01-01T00:00:00Z': {
    mercury: [278.650, 0.45854], venus: [141.481, 0.71853], earth: [99.948, 0.98334],
    mars: [128.492, 1.64669], jupiter: [138.427, 5.33578], saturn: [13.956, 9.40676],
    uranus: [63.706, 19.42455], neptune: [3.205, 29.87588],
  },
  '2000-01-01T12:00:00Z': {
    mercury: [253.785, 0.46647], venus: [182.604, 0.72021], earth: [100.380, 0.98331],
    mars: [359.448, 1.39121], jupiter: [36.295, 4.96538], saturn: [45.722, 9.18385],
    uranus: [316.419, 19.92403], neptune: [303.929, 30.12058],
  },
};

const angDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

test('julianDate of J2000 epoch', () => {
  assert.equal(julianDate(new Date('2000-01-01T12:00:00Z')), 2451545);
});

test('Kepler solver converges (M = E - e sin E)', () => {
  for (const e of [0, 0.0167, 0.2056, 0.9]) {
    for (const M of [-170, -45, 0, 10, 90, 179]) {
      const E = solveKepler(M, e);
      const back = E - (e * 180 / Math.PI) * Math.sin(E * Math.PI / 180);
      assert.ok(Math.abs(back - M) <= 1e-6, `e=${e} M=${M} residual ${back - M}`);
    }
  }
});

test('all eight planets are covered', () => {
  assert.deepEqual(PLANETS, ['mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune']);
});

for (const [iso, planets] of Object.entries(REF)) {
  const jd = julianDate(new Date(iso));
  for (const [name, [lon, r]] of Object.entries(planets)) {
    test(`${name} at ${iso}: longitude within 1.0 deg, distance within 1% of Horizons`, () => {
      const got = eclipticLongitudeDeg(name, jd);
      const p = heliocentric(name, jd);
      const dist = Math.hypot(p.x, p.y, p.z);
      assert.ok(angDiff(got, lon) <= 1.0, `lon ${got.toFixed(3)} vs ${lon}`);
      assert.ok(Math.abs(dist - r) / r <= 0.01, `r ${dist.toFixed(5)} vs ${r}`);
    });
  }
}
