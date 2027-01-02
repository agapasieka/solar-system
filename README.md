# solar-system

A small 3D solar-system page (three.js) served by unprivileged nginx. It is the showcase app of a
home-lab Kubernetes platform: colours and labels come from environment variables, so the same image
looks different in dev and staging, and the version on screen is the image tag.

## What you see (v2)

- **The real sky, today.** All eight planets, Mercury to Neptune, each labelled, at their real
  heliocentric positions for the date on screen. Positions come from the Keplerian elements of JPL's
  [Approximate Positions of the Planets](https://ssd.jpl.nasa.gov/planets/approx_pos.html), Table 1
  (J2000 ecliptic, valid 1800–2050), with Kepler's equation solved in `src/ephemeris.js`. Accuracy is
  well under 1° in that window (the unit tests check against JPL Horizons: worst case ~0.15°, Saturn).
  No network call at runtime: the maths runs in the browser from the browser clock.
- **Compressed distances, enlarged planets.** Directions (longitude and latitude) are real; distances
  are drawn as `8 × r_au^0.5` so Neptune fits on screen, and planet sizes as `radius^0.45`
  (Jupiter biggest, Mercury smallest). Orbits are the real ellipses, compressed the same way.
- **Time-lapse.** After loading on today's positions, time runs at one Earth year per 20 seconds; the
  simulated date (UTC) is shown. **Pause/Play** and **Today** buttons (keyboard usable). Past 2050,
  where the elements stop being valid, the clock wraps back to today.
- **Sky.** A few thousand stars tinted by temperature (blue-white to orange), a Milky Way band along
  the real galactic plane, gentle twinkle, and a sun that glows (bloom). Drag to orbit, scroll to zoom.
- **Reduced motion** (`prefers-reduced-motion: reduce`): one still frame of today's sky, no
  time-lapse, no twinkle, no camera drift; dragging still works.

## Run it

```sh
docker run --rm -p 127.0.0.1:8080:8080 \
  -e CLUSTER_NAME=my-cluster -e ENVIRONMENT=dev -e PLANET_COLOR='#ff8c42' \
  agi83/solar-system:v2.0.0
```

Then open <http://127.0.0.1:8080>.

| Env var        | Default   | Meaning                  |
|----------------|-----------|--------------------------|
| `CLUSTER_NAME` | `local`   | shown on screen          |
| `ENVIRONMENT`  | `local`   | shown on screen          |
| `PLANET_COLOR` | `#4da3ff` | orbit lines and planet name labels (planets keep real colours) |
| `SUN_COLOR`    | `#ffb347` | sun colour and its glow  |

The version comes from the build arg `APP_VERSION` (the git tag) and is also the OCI label
`org.opencontainers.image.version`.

## How it is built

- `Dockerfile` is multi-stage. Stage 1 (`node:alpine`) runs `npm ci` against the lockfile and
  `scripts/vendor.sh`, which copies the pinned three.js build plus the addons used (OrbitControls,
  CSS2DRenderer, EffectComposer/UnrealBloomPass/OutputPass and their dependencies) to `vendor/`, rewriting
  the addons' bare `'three'` import to a relative path (the CSP allows no import map). Stage 2 is `nginxinc/nginx-unprivileged:<version>-alpine`: non-root, port 8080.
- `docker-entrypoint.d/40-solar-config.sh` renders `/config.js` (`window.SOLAR = {...}`) from the env
  vars each time the container starts, so changing a colour never needs a rebuild.
- `nginx/default.conf` serves the page, `GET /healthz` (200) and a strict CSP (`default-src 'self'`):
  three.js is served from the image, nothing is loaded from a CDN, and the page works offline.

## Test

```sh
npm test           # node --test: ephemeris vs JPL Horizons at 2000-01-01 and 2027-01-01 (1.0 deg, 1 %)
scripts/smoke.sh   # builds the image, runs it on 127.0.0.1:18080, checks healthz, config, CSP, non-root,
                   # addons served without bare 'three' imports, no external URLs
                   # (PORT=... PORT2=... scripts/smoke.sh if 18080/18081 are taken)
```

## Local dev (without Docker)

```sh
npm ci && scripts/vendor.sh src/vendor && cp index.html src/
python3 -m http.server -d src -b 127.0.0.1 8000   # config.js 404s; main.js falls back to defaults
```

## Release

Push a tag `vX.Y.Z` to `master`'s history; `.github/workflows/release.yml` builds a
`linux/amd64,linux/arm64` image and pushes `agi83/solar-system:vX.Y.Z`. Pull requests only build and
smoke-test. Tags are immutable: a fix is a new tag.

Repo secrets needed for releases: `DOCKERHUB_USERNAME`, `DOCKERHUB_TOKEN` (a token scoped to this
one Docker Hub repository).

## Deploy (GitOps)

`deploy/` is this app's deploy config for the home lab, read by Argo CD (ApplicationSet
`appsets/apps/solar-system.yaml` in [infra-argocd](https://github.com/agapasieka/infra-argocd)):

```
deploy/base/default.yaml                       `argocd.chart.targetRevision` (the version of chart `microservice`
                                               from infra-helm-charts) + the values every env shares
deploy/clusters/workloads/dev/values.yaml      dev: image tag, colours, host solar-dev.localhost
deploy/clusters/workloads/staging/values.yaml  staging: image tag, colours, host solar-staging.localhost
```

Each `deploy/clusters/<cluster>/<env>/` folder becomes an Application `solar-system-<env>` on cluster
`k3d-<cluster>`, namespace `<env>` (AppProject `apps`: only `k3d-workloads` `dev`/`staging`). Only the chart
version and the values come from here; the chart source, namespace labels, project and sync options are fixed in the
ApplicationSet (any other `argocd:` key fails its render). Argo CD tracks `master`: **merging a change under `deploy/` deploys it**
(a `base/default.yaml` change hits every env). Promote by changing `image.tag` in the env's `values.yaml`
in a PR. Pull requests that only touch `deploy/` skip the image build and smoke test (`paths-ignore`).
Keys must match the chart's `microservice/values.yaml` (>= 0.3.0 for `httpRoute`); check with
`helm template t ../infra-helm-charts/microservice -f deploy/base/default.yaml -f deploy/clusters/workloads/dev/values.yaml`.
Pods must pass Pod Security `restricted` (the namespaces enforce it): keep the security contexts in
`deploy/base/default.yaml`.
CI (`.github/workflows/lint.yml`, job `deploy`) renders `deploy/` the way the ApplicationSet does and fails on a broken
render or an env without `image.tag`. The lint `deploy` job is path-filtered — don't make it a required check.

## License

MIT
