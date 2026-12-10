# Contributing to Canto (`canto-ops`)

Thank you for helping make **Canto** a clean, secure, capability-driven desktop workstation for self-hosted Linux and AI-agent hosts.

## Architectural Principles

1. **Contract-first**: All API or profile changes start in `contract/host-profile.schema.json`, `contract/host-config.schema.json`, `contract/openapi.yaml`, and `src/shared/types.ts` together with updated Demo fixtures (`src/shared/demoFixtures.ts`).
2. **Capability-driven UI**: Never hardcode assumptions about a single agent stack, IM platform, port, or service name. Modules must check advertised host capabilities and profile toggles.
3. **Least-privilege host daemon**: Keep `host/ops-daemon.py` bound to `127.0.0.1`, running as an unprivileged service account with `NoNewPrivileges=yes`, and enforce server-side policy + two-phase confirmation (`prepare` -> `commit`) for sensitive actions.
4. **Zero personal data**: All examples, screenshots, fixtures, and tests must use RFC 5737 / RFC 6598 synthetic addresses (`192.0.2.x`, `100.64.0.x`, `*.example.internal`) and synthetic hostnames.

## Local Development

```bash
npm install
npm run typecheck
npm test
npm run build
```

## Pre-Release Quality Gates

```bash
npm run typecheck
npm test
npm run audit:release
npm run pack:all
npm run verify:icons
```

Pull requests should keep all checks green and update both `docs/en/` and `docs/zh-CN/` when adding profile or daemon configuration fields.
