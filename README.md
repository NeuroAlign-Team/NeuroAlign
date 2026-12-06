# NeuroAlign

NeuroAlign is a camera-based training aid for arm-raise exercises. It is not a medical device and does not diagnose or treat conditions.

## Local development

```sh
npm ci
npm run dev
```

The camera requires `localhost` or HTTPS. The app is currently scaffolded; the shared contracts and vision-core stubs are being added first so the team can work in parallel. Follow [the build playbook](docs/PLAYBOOK.md) and [the repository agent guide](AGENTS.md).

## Checks

```sh
npm test
npm run build
```
