# 0005 — semver overrides and the Next.js 16.5.3 bump

- **Status:** Accepted, partly superseded by ADR 0006: the `semver@<5.7.3` selector is removed because `lighthouse@12.6.1` left the tree.
- **Date:** 2026-12-29
- **Issue:** #207 (resolve the `semver` ReDoS advisory)
- **Scope:** `next` and `eslint-config-next` 16.4.6 → 16.5.3, plus three `semver` overrides. One overridden copy sits on a production path; the rest are dev-only.

## Context

`pnpm audit --prod` reported GHSA-rfgr-cjwv-66j6 (moderate, ReDoS in `semver` range parsing) on two production paths:

- `semver@6.3.1` through `next > styled-jsx > @babel/core > semver` and `next > styled-jsx > @babel/core > @babel/helper-compilation-targets > semver`
- `semver@7.8.5` through `next > sharp > semver`: `sharp@0.35.5` was an optional dependency of `next@16.4.6`

The full `pnpm audit` also reported the advisory in the dev tree (5.7.2, 6.3.1 and 7.5.4); 7.8.5 was reached from both production and dev packages. Patched releases exist for each affected major, all published 2026-11-02: 5.7.3, 6.3.2 and 7.8.6.

Next.js 16.5.2 is a security release. Its eight advisories affect `next >= 16.0.0, <= 16.5.1`, so they affected 16.4.6, and no 16.4.x patch exists: GHSA-4f2j-f7g9-g3gf, GHSA-rq6j-fh97-5944, GHSA-88fg-wmqf-r2vf, GHSA-8887-pcm3-cj28, GHSA-7v27-pfr2-q832 (high), GHSA-v7pf-f7p7-pj9g, GHSA-v3w4-h9c5-whmh and GHSA-ccxq-p9j9-rxm5 (moderate). `pnpm audit` did not report them on 2026-12-29. Whether each one was exploitable on this site was not tested, and this record claims neither way.

The bump also pulls `sharp@0.35.6`, which requires `semver ^7.8.6`: the production 7.x path is fixed by the bump alone, without an override.

## Decision

Bump `next` and `eslint-config-next` to `16.5.3`, and force the patched `semver` releases with three selectors in the `overrides` block of `pnpm-workspace.yaml`. Selectors are ranges, as in ADR 0001: an exact selector would stop matching at the next lockfile refresh. Every `semver` below 5.7.3, 6.3.2 or 7.8.6 is replaced by the patched release of its major; anything older than 5.x would move to 5.7.3.

The selectors are listed newest major first. pnpm applies the first matching override when a dependency range spans several majors, so the order decides which selector wins such a tie. The 2026-12-30 install printed that warning for one dependency it did not name. The only installed manifest with a range that wide is `iconv-lite@0.4.24` (`*`, declared in its own `devDependencies`, which are not installed), the probable source of the warning, though that was not confirmed; the order is defensive.

| Package selector | Forced | Parent and declared range | Inside declared range? |
| --- | --- | --- | --- |
| `semver@>=7.0.0 <7.8.6` | `^7.8.6` | `@vercel/fun@1.3.6` → `7.5.4` (exact pin); `@mapbox/node-pre-gyp@2.0.3` → `^7.5.3`; `@puppeteer/browsers@2.13.2` → `^7.7.4`; `@typescript-eslint/typescript-estree@8.71.0` → `^7.7.3`; `is-bun-module@2.0.0` → `^7.7.1` | Outside pin for `@vercel/fun`, same major; the other four are inside their range |
| `semver@>=6.0.0 <6.3.2` | `^6.3.2` | `@babel/core@7.29.7` → `^6.3.1`; `@babel/helper-compilation-targets@7.29.7` → `^6.3.1`; `make-dir@3.1.0` → `^6.0.0`; `eslint-plugin-import@2.32.0`, `eslint-plugin-react@7.37.5`, `node-exports-info@1.6.2` → `^6.3.1`; `@vercel/redwood@25.0.0` → `6.3.1` (exact pin) | Yes, except the `@vercel/redwood` pin, same major |
| `semver@<5.7.3` | `^5.7.3` | `lighthouse@12.6.1` → `^5.3.0` | Yes |

The two `@vercel` pins are the only known declarations these overrides go outside of, and both stay on the same major. Both are dev-only, and neither was reached by any local check run for #207.

## Alternatives rejected

- **Overrides without the bump.** Leaves the eight `next` advisories open, and 16.4.6 has no patched release on its minor.
- **Bump alone.** Leaves `semver@6.3.1` on the production styled-jsx path, and the vulnerable copies in the dev tree.
- **Accepting the risk.** A clean fix exists on every affected major, so accepting the advisory is not justified here.

## Consequences

- Measured on 2026-12-30, after Mel ran the install: `pnpm audit --prod` reports 0 advisories, the full audit reports no `semver` advisory, and the lockfile resolves only 5.7.3, 6.3.2 and 7.8.6. Every consumer's declared range is satisfied except the two exact `@vercel` pins above, which stay on the same major. Besides `semver`, the lockfile changes are the packages of the bump (`next`, `eslint-config-next`, `sharp` with its `@img/*` platform packages and libvips 1.3.5, `@swc/helpers` 0.5.24, and the new production package `@next/safe-image-optimization@0.0.5`, MIT, a regular dependency of `next@16.5.3`, with its 11 platform packages), a deprecation notice on `glob@13.0.6`, and the removal of `lru-cache@6.0.0` and `yallist@4.0.0`, which only `semver@7.5.4` needed.
- A selector is removed once a fresh resolution without it no longer yields a vulnerable version for that major.
- Overrides are global to the workspace. A staged upgrade that introduces a newer major of `semver` will need this file updated.
- The two `@vercel` pins belong to the Vercel CLI chain. Only the `deploy` job in CI exercises it, after merge: no local command covers it.
- Next.js 16.5.3 needed no application change. The only 16.4 → 16.5 configuration removal that reaches a config file is `experimental.lockDistDir`, which `next.config.ts` does not set; the site's `next.config.ts` options, `proxy.ts`, the Server Action, the Route Handlers, `next/dynamic`, `next/font` and the metadata files keep their documented API. `eslint`, `lint:tailwind`, `next typegen`, `tsc --noEmit`, `vitest` and `next build` passed on 16.5.3.
- Since 16.5.0, `next dev` maintains a `nextjs-agent-upgrade` block in `AGENTS.md`; it is committed to keep the tree clean and the security reminders on. A reminder can stop a `next dev` or `next build` started by a coding agent once, and retrying continues. Any upgrade it suggests still goes through a dependency request validated by Mel.
- The remaining dev-only advisories on other packages are out of scope of #207 and tracked in #196.
