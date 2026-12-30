# PI Coffee plugins (V1 archive)

> [!IMPORTANT]
> **This repository is no longer maintained.** Active development, releases, and setup instructions have moved to [PI Coffee V2](https://github.com/awangs1986/pi-coffee-v2).
>
> **本仓库已停止维护。** 后续开发、更新与部署说明请前往 [PI Coffee V2](https://github.com/awangs1986/pi-coffee-v2)。

## Final V1 production baseline

The last V1 workbench ran Pi **1.6.0** on [PI Coffee Server 1.39](https://github.com/awangs1986/pi-coffee-server/tree/94a3a6ca576950cbeddaf19393398610f2ee9b22). This repository preserves the source of the three PI Coffee extensions used by that deployment.

| Extension | Archived source | Deployed package version |
| --- | --- | --- |
| Harness | [packages/harness](packages/harness/README.md) | 0.3.5 |
| LSP | [packages/lsp](packages/lsp/README.md) | 0.4.8 |
| Context Handoff | [packages/context-handoff](packages/context-handoff/README.md) | 0.2.0-experimental.8 |

The [Pi 1.6.0 source revision](https://github.com/awangs1986/pi-coffee/tree/3d61b424a98e56643a21e109b9ed9f8a768b7d03) contains these package versions. The deployed LSP tarball was pinned to the earlier [LSP 0.4.8 build](https://github.com/awangs1986/pi-coffee/tree/dcbcc74367a53fd0355e3b2befdf7a0752beee88/packages/lsp). See the [V1 Server lockfile](https://github.com/awangs1986/pi-coffee-server/blob/94a3a6ca576950cbeddaf19393398610f2ee9b22/package-lock.json) for the exact artifacts and the other dependencies installed by V1.

## Historical source and verification

The [Windows Desktop Runner companion](packages/desktop-runner/README.md) remains in this archive at version 0.3.1. It is a separate Windows package. [REPOSITORIES.md](REPOSITORIES.md) and the [documentation index](docs/index.md) describe the V1 repository split. The earlier aggregate is preserved in [compatibility/aggregate](compatibility/aggregate/README.md).

To reproduce the legacy package checks in an isolated development environment, use Node.js 22.19 or newer and Git.

```sh
npm ci
npm run bootstrap
npm run check
```

Each extension has its own manifest and lockfile. The repository root runs the checks and builds individual archives through the [historical release guide](docs/releases/README.md).
