# solar-system

A small 3D solar-system page (three.js) served by unprivileged nginx. It is the showcase app of a
home-lab Kubernetes platform: colours and labels come from environment variables, so the same image
looks different in dev and staging, and the version on screen is the image tag.

v1.0.0 shows the sun and four inner planets.

## Run it

```sh
docker run --rm -p 127.0.0.1:8080:8080 \
  -e CLUSTER_NAME=my-cluster -e ENVIRONMENT=dev -e PLANET_COLOR='#ff8c42' \
  agi83/solar-system:v1.0.0
```

Then open <http://127.0.0.1:8080>.

| Env var        | Default   | Meaning                  |
|----------------|-----------|--------------------------|
| `CLUSTER_NAME` | `local`   | shown on screen          |
| `ENVIRONMENT`  | `local`   | shown on screen          |
| `PLANET_COLOR` | `#4da3ff` | base planet colour       |
| `SUN_COLOR`    | `#ffb347` | sun colour               |

The version comes from the build arg `APP_VERSION` (the git tag) and is also the OCI label
`org.opencontainers.image.version`.

## How it is built

- `Dockerfile` is multi-stage. Stage 1 (`node:alpine`) runs `npm ci` against the lockfile and copies
  the pinned three.js files. Stage 2 is `nginxinc/nginx-unprivileged:<version>-alpine`: non-root, port 8080.
- `docker-entrypoint.d/40-solar-config.sh` renders `/config.js` (`window.SOLAR = {...}`) from the env
  vars each time the container starts, so changing a colour never needs a rebuild.
- `nginx/default.conf` serves the page, `GET /healthz` (200) and a strict CSP (`default-src 'self'`):
  three.js is served from the image, nothing is loaded from a CDN, and the page works offline.
- `prefers-reduced-motion: reduce` freezes the orbits and the camera.

## Test

```sh
scripts/smoke.sh   # builds the image, runs it on 127.0.0.1:18080, checks healthz, config, CSP, non-root, no external URLs
```

## Release

Push a tag `vX.Y.Z` to `master`'s history; `.github/workflows/release.yml` builds a
`linux/amd64,linux/arm64` image and pushes `agi83/solar-system:vX.Y.Z`. Pull requests only build and
smoke-test. Tags are immutable: a fix is a new tag.

Repo secrets needed for releases: `DOCKERHUB_USERNAME`, `DOCKERHUB_TOKEN` (a token scoped to this
one Docker Hub repository).

## License

MIT
