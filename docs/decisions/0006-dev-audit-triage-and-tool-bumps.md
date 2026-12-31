# 0006 — Dev audit triage and tool bumps

- **Status:** Accepted
- **Date:** 2026-12-31
- **Issue:** #196
- **Scope:** `@lhci/cli` 0.15.1 → 0.18.0 and `vercel` 65.4.0 → 69.10.0, plus the `overrides` block of `pnpm-workspace.yaml`. The selectors this ADR adds or raises are dev-only. Some kept ones also cover production paths: `semver` (ADR 0005), `source-map-js`, `body-parser` and `qs`. `pnpm audit --prod` was and stays clean.

## Context

ADR 0001 brought the dev tree down to the two `extract-zip` advisories it accepted, and ADR 0005 notes that the remaining dev-only advisories are tracked in #196. Issue #196 counted 31 advisories. On 2026-12-31, before this change, `pnpm audit` reported 55: 2 critical, 35 high, 14 moderate, 4 low. Only the two `extract-zip` ones were recorded as accepted, in ADR 0001. `pnpm audit --prod` was clean.

Bumping the two tools is part of the fix, not only an override exercise: `@lhci/cli@0.15.1` pins the Lighthouse chain that carries `extract-zip`, and `vercel@65.4.0` installs its JavaScript builders. The remaining families sit on `tar`, `glob` and `minimatch`, whose fixes are only in the next major of each package.

## Decision

Bump `@lhci/cli` to `0.18.0` and `vercel` to `69.10.0`, and rework the `overrides` block of `pnpm-workspace.yaml`: four new selectors, four raised selectors and six removed. Selectors are ranges, not exact versions, as in ADR 0001 and ADR 0005.

### Bumps

- `@lhci/cli` 0.15.1 → 0.18.0. It moves Lighthouse 12.6.1 → 13.9.0 and `@puppeteer/browsers` 2.13.2 → 3.3.3, which uses `modern-tar` instead of `extract-zip`. The `js-yaml` 3.x and `ws` 7.x copies leave the tree with it.
- `vercel` 65.4.0 → 69.10.0. Since 66.0.0 the CLI has no dependencies and runs only its native binary on macOS, Linux and Windows (x64 and arm64). The JavaScript builders are dependencies of `@vercel/cli-support`, an optional dependency whose `os` field leaves those three systems out. They stay in the lockfile, so `pnpm audit` still counts them, but they are not installed on a developer Mac or on the Ubuntu CI runners.

### Overrides

New selectors: `cross-spawn@>=7.0.0 <7.1.1`, `glob@>=13.0.0 <15.0.5`, `parse5@>=8.0.0 <8.1.1` and `ws@>=8.0.0 <8.23.2`. Raised selectors: `js-yaml@>=4.0.0 <4.3.3`, `minimatch@>=10.0.0 <11.0.25`, `tar@<8.2.2` and `vite@>=8.0.0 <8.3.7`. Removed selectors: `basic-ftp`, `tmp`, `uuid`, `undici` 6.x and `undici` 7.x, because no vulnerable version is resolved without them, and `semver@<5.7.3`, whose only parent was `lighthouse@12.6.1`, which left the tree with the `@lhci/cli` bump. The tree now resolves only `semver` 6.3.2 and 7.8.6, so the removal rule of ADR 0005 applies.

The resolved versions below are the ones the install of 2026-12-31 produced; the raised floors leave `tar` at 8.2.3 and `minimatch` at 11.0.31.

| Package selector | Forced | Parent and declared range | Inside declared range? |
| --- | --- | --- | --- |
| `cross-spawn@>=7.0.0 <7.1.1` | `^7.1.2` | `eslint@9.39.5` → `^7.0.6`; `execa@3.2.0` → `^7.0.0`; `execa@5.1.1` → `^7.0.3` | Yes (`7.1.2`) |
| `glob@>=13.0.0 <15.0.5` | `^15.0.5` | `@vercel/nft@1.11.2` → `^14.0.6` | No: outside the pin, next major (`15.0.20`) |
| `js-yaml@>=4.0.0 <4.3.3` | `^4.3.3` | `@eslint/eslintrc@3.3.7` → `^4.3.2`; `@vercel/python-analysis@0.16.5` → `4.1.1` (exact pin) | Yes for the range; outside the exact pin, same major (`4.3.3`) |
| `minimatch@>=10.0.0 <11.0.25` | `^11.0.25` | `@typescript-eslint/typescript-estree@8.71.0` → `^10.2.2`; `@vercel/python-analysis@0.16.5` → `10.1.1` (exact pin); `glob@15.0.20` → `^11.0.31` | No for the first two, next major; yes for `glob` (`11.0.31`) |
| `parse5@>=8.0.0 <8.1.1` | `^8.1.1` | `jsdom@30.1.3` → `^8.0.1` | Yes (`8.1.1`) |
| `tar@<8.2.2` | `^8.2.2` | `@mapbox/node-pre-gyp@2.0.3` → `^7.4.0`; `@vercel/container@39.0.1` → `7.5.11` (exact pin); `@vercel/fun@1.3.6` → `7.5.22` (exact pin) | No: outside the pins, next major (`8.2.3`) |
| `vite@>=8.0.0 <8.3.7` | `^8.3.7` | `vitest@5.0.5` → peer `^6.4.0 \|\| ^7.0.0 \|\| ^8.0.0`; `@vitest/mocker@5.0.5` → peer `^6.0.0 \|\| ^7.0.0 \|\| ^8.0.0` | Yes (`8.4.6`) |
| `ws@>=8.0.0 <8.23.2` | `^8.23.4` | `puppeteer-core@26.3.0` → `^8.23.1` | Yes (`8.23.4`) |

The floors of the `tar` and `minimatch` selectors also cover advisories that affect only the majors those selectors force, which were not among the 55 reported before this change: GHSA-h4px-73qx-fmc4 (`tar` `>=8.2.0 <=8.2.1`, clean from 8.2.2) and GHSA-p9q2-3w37-w9wr (`minimatch` `>=11.0.0 <11.0.25`, clean from 11.0.25). They are the reason the floors are `8.2.2` and `11.0.25` rather than `8.2.1` and `11.0.8`.

Two other majors of these packages resolve in the tree and are not touched by the selectors above: `js-yaml@5.6.2` under `@lhci/utils@0.18.0` (`^5.5.0`), and `minimatch@3.1.5` under `eslint@9.39.5`, the eslint plugins, `@eslint/config-array`, `@eslint/eslintrc` and `@ts-morph/common`. Neither major appears in the 55 advisories.

### Cross-major overrides

Three new or raised selectors force a version outside the parent's declared range and outside its major: `tar` 7 → 8, `glob` 14 → 15 and `minimatch` 10 → 11. Each one is listed with the evidence that bounds its risk and the residual risk that remains.

Two selectors kept from ADR 0001 crossed a major there; only one still does. `undici@>=5.0.0 <6.0.0` still does, resolving `6.29.2`: the only declaration it still matches is the one of `@vercel/node@44.0.0` (`5.28.4`), reached only through `@vercel/cli-support`; `@vercel/cli-support@69.10.0` itself pins `6.29.2`, outside the selector. The kept `zod@<4.6.6` override no longer crosses a major for any parent: the lockfile resolves only `zod` 4.6.6 and 4.6.7.

| Package selector | Forced | Parent and declared range | Evidence | Residual risk |
| --- | --- | --- | --- | --- |
| `tar@<8.2.2` | `^8.2.2` | `@vercel/fun@1.3.6` → `7.5.22`; `@vercel/container@39.0.1` → `7.5.11`; `@mapbox/node-pre-gyp@2.0.3` → `^7.4.0` | Under `tar@8.2.3`, calling `extract({ strip: 1, C: dest })` without a file, to pipe a stream into it, returns a promise that rejects with `TypeError: extract needs input or file` (tested on 2026-12-31). `@vercel/fun@1.3.6` (`install-node.js`, `install-python.js`) and `@mapbox/node-pre-gyp@2.0.3` (`lib/install.js`) call it that way, so those code paths are broken by the override. `@vercel/container@39.0.1` breaks differently: `dist/index.js` calls `extract({ file, cwd, sync: true })` without `await` and then deletes the archive in `finally`; `extract` is async in `tar@8.2.3` and does not read `sync`, so the archive can be deleted before it is read (from reading the code, not from running it). Every parent of `tar` is reached only through `@vercel/cli-support`, which is not installed on macOS, Linux or Windows. | Running the CLI on another operating system, or a new package that depends on `tar` 7. |
| `glob@>=13.0.0 <15.0.5` | `^15.0.5` | `@vercel/nft@1.11.2` → `^14.0.6` | Its only parent is `@vercel/nft@1.11.2`, reached only through `@vercel/cli-support`. | None on macOS, Linux and Windows: `@vercel/cli-support` is not installed there. |
| `minimatch@>=10.0.0 <11.0.25` | `^11.0.25` | `@typescript-eslint/typescript-estree@8.71.0` → `^10.2.2`; `@vercel/python-analysis@0.16.5` → `10.1.1` | `@typescript-eslint/typescript-estree@8.71.0` declares `^10.2.2` and is used by `pnpm lint`; it calls `minimatch` only in `dist/useProgramFromProjectService.js`, when `allowDefaultProject` is set, and `eslint.config.mjs` uses `projectService: true` without it. `typescript-estree@8.79.0` itself declares `minimatch ^11.0.1`. `@vercel/python-analysis` is reached only through `@vercel/cli-support`. | The lint run verifies that the module loads; the matching call is not reached with this configuration. |

### Accepted advisories

None. ADR 0001's two `extract-zip` acceptances no longer apply, because `extract-zip` leaves the tree with `@puppeteer/browsers` 3.3.3. `pnpm audit` must now report 0 advisories, and any new advisory needs a new record or an update of this one. The older snapshot in `docs/security/audit-accepted.md` is superseded by ADR 0001 and this ADR; it is kept for history.

## Alternatives rejected

- **Overrides only, keeping `vercel@65.4.0` and `@lhci/cli@0.15.1`.** A lockfile-only resolution still reported the 2 `extract-zip` advisories, and `tar` 8 would sit under packages that version installs.
- **Bumps with same-major overrides only.** A lockfile-only resolution on 2026-12-31 that kept `tar@7.5.22` from the existing lockfile still reported 37 advisories, all on `tar`, `glob` and `minimatch` (34, 1 and 2), whose fixes are in the next major. With `tar@7.5.24` it is 36, because GHSA-ph3c-p786-j4rp is fixed there.
- **Accepting the remainder.** A fix exists for each.

## Consequences

- Measured on 2026-12-31 after Mel ran the install: `pnpm audit` and `pnpm audit --prod` both report 0 advisories.
- `pnpm audit` cannot see dependencies compiled into the Vercel native binary, which receives `VERCEL_TOKEN` in the `deploy` job. A clean audit says nothing about them; they are covered by updating the CLI, and trust in that binary rests on Vercel's own npm publication and on the integrity hash pinned in the lockfile.
- `vercel --version`, and the `--help` output of `pull`, `build` and `deploy`, were checked: every flag used in `.github/workflows/ci.yml` still exists. The breaking changes listed in the changelog for 66.0.0 to 69.0.0 do not concern those three commands. A real pull, build and deploy is exercised only by the `deploy` job, after merge: watch its first run on `develop`.
- Lighthouse 13 can score pages differently from 12; the budgets in `lighthouserc.json` stay at 0.9.
- The Lighthouse, lint, test and build results are not known yet; they are verified in the pull request.

## Appendix — the 55 advisories reported before this change

| GHSA | Package | Severity | Resolved before | Patched | How it was resolved |
| --- | --- | --- | --- | --- | --- |
| [GHSA-5pm8-86m8-9m6r](https://github.com/advisories/GHSA-5pm8-86m8-9m6r) | `basic-ftp` | moderate | `6.2.3` | `>=6.2.4` | Override removed; the fresh resolution no longer picks a vulnerable version |
| [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) | `cross-spawn` | critical | `7.0.6` | `>=7.1.0` | New override `cross-spawn@>=7.0.0 <7.1.1`, `^7.1.2` (resolves 7.1.2) |
| [GHSA-m6qr-m48x-3xhh](https://github.com/advisories/GHSA-m6qr-m48x-3xhh) | `cross-spawn` | high | `7.0.6` | `>=7.1.0` | New override `cross-spawn@>=7.0.0 <7.1.1`, `^7.1.2` (resolves 7.1.2) |
| [GHSA-w3gc-668g-rf8f](https://github.com/advisories/GHSA-w3gc-668g-rf8f) | `cross-spawn` | high | `7.0.6` | `>=7.1.1` | New override `cross-spawn@>=7.0.0 <7.1.1`, `^7.1.2` (resolves 7.1.2) |
| [GHSA-7pqw-9j4j-h8q3](https://github.com/advisories/GHSA-7pqw-9j4j-h8q3) | `extract-zip` | high | `2.0.1` | — | `@lhci/cli` bump to 0.18.0: `extract-zip` leaves the tree with `@puppeteer/browsers` 3.3.3 |
| [GHSA-jmr9-qjv8-65gv](https://github.com/advisories/GHSA-jmr9-qjv8-65gv) | `extract-zip` | high | `2.0.1` | — | `@lhci/cli` bump to 0.18.0: `extract-zip` leaves the tree with `@puppeteer/browsers` 3.3.3 |
| [GHSA-3g3m-2fjr-6pw4](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4) | `glob` | moderate | `13.0.6` | `>=14.0.0` | New override `glob@>=13.0.0 <15.0.5`, `^15.0.5` (resolves 15.0.20) |
| [GHSA-ph72-6qx5-m2gq](https://github.com/advisories/GHSA-ph72-6qx5-m2gq) | `glob` | moderate | `13.0.6` | `>=15.0.5` | New override `glob@>=13.0.0 <15.0.5`, `^15.0.5` (resolves 15.0.20) |
| [GHSA-qxr8-q827-836c](https://github.com/advisories/GHSA-qxr8-q827-836c) | `glob` | moderate | `13.0.6` | `>=14.0.6` | New override `glob@>=13.0.0 <15.0.5`, `^15.0.5` (resolves 15.0.20) |
| [GHSA-2xrw-5p2q-h55j](https://github.com/advisories/GHSA-2xrw-5p2q-h55j) | `js-yaml` | high | `3.15.2` | `>=3.15.3` | `@lhci/cli` bump to 0.18.0: `js-yaml` 3.x leaves the tree |
| [GHSA-2xrw-5p2q-h55j](https://github.com/advisories/GHSA-2xrw-5p2q-h55j) | `js-yaml` | high | `4.3.2` | `>=4.3.3` | Raised override `js-yaml@>=4.0.0 <4.3.3`, `^4.3.3` (resolves 4.3.3) |
| [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4) | `minimatch` | moderate | `10.2.6` | `>=11.0.8` | Raised override `minimatch@>=10.0.0 <11.0.25`, `^11.0.25` (resolves 11.0.31) |
| [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) | `minimatch` | moderate | `10.2.6` | `>=11.0.1` | Raised override `minimatch@>=10.0.0 <11.0.25`, `^11.0.25` (resolves 11.0.31) |
| [GHSA-wp8c-jm64-5g84](https://github.com/advisories/GHSA-wp8c-jm64-5g84) | `parse5` | high | `8.0.1` | `>=8.1.1` | New override `parse5@>=8.0.0 <8.1.1`, `^8.1.1` (resolves 8.1.1) |
| [GHSA-25mm-r35j-6hgm](https://github.com/advisories/GHSA-25mm-r35j-6hgm) | `tar` | high | `7.5.22` | `>=8.0.0` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-343g-5v7x-x325](https://github.com/advisories/GHSA-343g-5v7x-x325) | `tar` | high | `7.5.22` | `>=8.0.0` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-3wwj-8j6r-q339](https://github.com/advisories/GHSA-3wwj-8j6r-q339) | `tar` | high | `7.5.22` | `>=8.0.0` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-4pf9-5fpx-xmr6](https://github.com/advisories/GHSA-4pf9-5fpx-xmr6) | `tar` | high | `7.5.22` | `>=8.0.0` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-5qxq-cgm8-6j7r](https://github.com/advisories/GHSA-5qxq-cgm8-6j7r) | `tar` | high | `7.5.22` | `>=8.0.0` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-6wwr-g865-f46r](https://github.com/advisories/GHSA-6wwr-g865-f46r) | `tar` | high | `7.5.22` | `>=8.0.0` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-72fp-85cc-g945](https://github.com/advisories/GHSA-72fp-85cc-g945) | `tar` | high | `7.5.22` | `>=8.0.0` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-7c32-79xj-j3jp](https://github.com/advisories/GHSA-7c32-79xj-j3jp) | `tar` | high | `7.5.22` | `>=8.0.2` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-9239-v992-p74f](https://github.com/advisories/GHSA-9239-v992-p74f) | `tar` | high | `7.5.22` | `>=8.0.0` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-98v3-7xjr-fg83](https://github.com/advisories/GHSA-98v3-7xjr-fg83) | `tar` | high | `7.5.22` | `>=8.0.0` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-9hmx-4f52-v64x](https://github.com/advisories/GHSA-9hmx-4f52-v64x) | `tar` | high | `7.5.22` | `>=8.0.0` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-ffhw-4r4q-5cwv](https://github.com/advisories/GHSA-ffhw-4r4q-5cwv) | `tar` | high | `7.5.22` | `>=8.0.0` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-gvrf-jx37-rjv5](https://github.com/advisories/GHSA-gvrf-jx37-rjv5) | `tar` | high | `7.5.22` | `>=8.0.0` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-hqgx-p3r3-2cfg](https://github.com/advisories/GHSA-hqgx-p3r3-2cfg) | `tar` | high | `7.5.22` | `>=8.0.0` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-jmj2-9c5q-vw73](https://github.com/advisories/GHSA-jmj2-9c5q-vw73) | `tar` | high | `7.5.22` | `>=8.0.0` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-mhqm-9wj8-w7r4](https://github.com/advisories/GHSA-mhqm-9wj8-w7r4) | `tar` | high | `7.5.22` | `>=8.0.0` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-mpg7-vg3p-wc3m](https://github.com/advisories/GHSA-mpg7-vg3p-wc3m) | `tar` | high | `7.5.22` | `>=8.0.0` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-ph3c-p786-j4rp](https://github.com/advisories/GHSA-ph3c-p786-j4rp) | `tar` | high | `7.5.22` | `>=7.5.24` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-qv2w-fc3h-pm27](https://github.com/advisories/GHSA-qv2w-fc3h-pm27) | `tar` | high | `7.5.22` | `>=8.0.0` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-rgjp-p5j7-w36x](https://github.com/advisories/GHSA-rgjp-p5j7-w36x) | `tar` | high | `7.5.22` | `>=8.0.0` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-wpwg-r92p-fjjh](https://github.com/advisories/GHSA-wpwg-r92p-fjjh) | `tar` | high | `7.5.22` | `>=8.0.0` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-xm6h-2993-3ch9](https://github.com/advisories/GHSA-xm6h-2993-3ch9) | `tar` | high | `7.5.22` | `>=8.0.0` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-2h56-6pjq-xv8m](https://github.com/advisories/GHSA-2h56-6pjq-xv8m) | `tar` | low | `7.5.22` | `>=8.1.6` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-9pfw-68pj-348w](https://github.com/advisories/GHSA-9pfw-68pj-348w) | `tar` | low | `7.5.22` | `>=8.1.3` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-hjrx-998g-jwmr](https://github.com/advisories/GHSA-hjrx-998g-jwmr) | `tar` | low | `7.5.22` | `>=8.1.1` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-q375-c72j-q2hj](https://github.com/advisories/GHSA-q375-c72j-q2hj) | `tar` | low | `7.5.22` | `>=8.2.1` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-5mp5-f8vr-fwgg](https://github.com/advisories/GHSA-5mp5-f8vr-fwgg) | `tar` | moderate | `7.5.22` | `>=8.0.4` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-5vw7-xqq4-x9hg](https://github.com/advisories/GHSA-5vw7-xqq4-x9hg) | `tar` | moderate | `7.5.22` | `>=8.1.4` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-8282-h5g3-523j](https://github.com/advisories/GHSA-8282-h5g3-523j) | `tar` | moderate | `7.5.22` | `>=8.0.5` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-844h-fxvq-x544](https://github.com/advisories/GHSA-844h-fxvq-x544) | `tar` | moderate | `7.5.22` | `>=8.0.5` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-fv35-hr65-fh5c](https://github.com/advisories/GHSA-fv35-hr65-fh5c) | `tar` | moderate | `7.5.22` | `>=8.0.0` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-p4w4-63wp-74wq](https://github.com/advisories/GHSA-p4w4-63wp-74wq) | `tar` | moderate | `7.5.22` | `>=8.0.5` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-p96f-8xj2-g85p](https://github.com/advisories/GHSA-p96f-8xj2-g85p) | `tar` | moderate | `7.5.22` | `>=8.0.0` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-qm2x-gh7j-rqqf](https://github.com/advisories/GHSA-qm2x-gh7j-rqqf) | `tar` | moderate | `7.5.22` | `>=8.0.3` | Raised override `tar@<8.2.2`, `^8.2.2` (resolves 8.2.3) |
| [GHSA-p4f5-76q4-ffq7](https://github.com/advisories/GHSA-p4f5-76q4-ffq7) | `vite` | critical | `8.3.5` | `>=8.3.7` | Raised override `vite@>=8.0.0 <8.3.7`, `^8.3.7` (resolves 8.4.6) |
| [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr) | `ws` | high | `7.5.13` | `>=7.5.14` | `@lhci/cli` bump to 0.18.0: `ws` 7.x leaves the tree |
| [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr) | `ws` | high | `8.22.0` | `>=8.23.0` | New override `ws@>=8.0.0 <8.23.2`, `^8.23.4` (resolves 8.23.4) |
| [GHSA-rx28-c24h-x234](https://github.com/advisories/GHSA-rx28-c24h-x234) | `ws` | high | `7.5.13` | `>=7.5.15` | `@lhci/cli` bump to 0.18.0: `ws` 7.x leaves the tree |
| [GHSA-rx28-c24h-x234](https://github.com/advisories/GHSA-rx28-c24h-x234) | `ws` | high | `8.22.0` | `>=8.23.2` | New override `ws@>=8.0.0 <8.23.2`, `^8.23.4` (resolves 8.23.4) |
| [GHSA-w7p6-25gg-jppr](https://github.com/advisories/GHSA-w7p6-25gg-jppr) | `ws` | high | `7.5.13` | `>=7.5.15` | `@lhci/cli` bump to 0.18.0: `ws` 7.x leaves the tree |
| [GHSA-w7p6-25gg-jppr](https://github.com/advisories/GHSA-w7p6-25gg-jppr) | `ws` | high | `8.22.0` | `>=8.23.2` | New override `ws@>=8.0.0 <8.23.2`, `^8.23.4` (resolves 8.23.4) |

The same GHSA appears on two rows when it affects two majors. `extract-zip` has no patched release.
