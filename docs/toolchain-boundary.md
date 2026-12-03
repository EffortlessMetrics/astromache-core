# Toolchain and package boundary

| Piece                                         | Decision                     | Proof or constraint                                                                                                                                  |
| --------------------------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Test, lint and formatting runners             | Native replacement           | `vp test`, `vp lint`, `vp fmt`; test imports use `vite-plus/test`. No separate Vitest or Oxlint pin.                                                 |
| Application bundling                          | Required framework handling  | Astro 7 owns rendering and builds; its Vite dependency resolves to the pinned Vite+ core. `bun run build` dispatches the consumer workspace scripts. |
| Astro component packaging                     | Required adaptation          | Preserve `.astro` source for the consumer compiler; `bun pm pack` includes the allowlisted sources, fonts, licenses and public exports.              |
| Native Astro type checking                    | Required adaptation          | Pinned native TS7.1 compiler, content mapper and exact-version Astro source patch. A negative prop test must still fail with TS2322.                 |
| Document shell and metadata validation        | Reusable code                | Neutral identity is supplied by the consumer; workspace and independently installed archive output must match.                                       |
| Site route/content policy, assets and styling | Consumer responsibility      | Absent from this repository.                                                                                                                         |
| Search                                        | Independent library contract | Do not absorb a search implementation or its build into the publication package.                                                                     |
| Legacy PWA/worker/build workarounds           | Do not extract               | Desired offline/update behavior needs fresh qualification against the current framework. No service worker is included here.                         |

Bun 1.4.3 owns the root install, tasks and both workspace globs. The neutral consumer builds with Astro. `bun.lock` preserves the local offline archive, an exact Vite alias and the exact Astro patch. Clean installs qualify both patched file digests and test Vite resolution from Astro as well as from Vite+. Bun links the peers recorded in the migrated graph. These include TypeScript 6.0.3 for Astro diagnostics and `@emnapi/runtime@1.11.3` for the native mapper. The workspace has an empty lifecycle script allowlist.

The root, reusable package and neutral consumer form the workspace. The two exported fixture projects own their existing pnpm 10.28.0 locks. The root keeps that pinned executable to reproduce those installs, exercise stock Astro against the current archive and verify full consumer upgrades. Neither fixture needs Bun. No Python programs or Python project metadata are tracked.

The Vite+ 1.3.0 batch reports Vite 8.3.4, Rolldown 1.2.14, tsdown 0.23.1, Vitest 5.0.5, Oxlint 1.88.0, oxlint-tsgolint 7.0.2004 and Oxfmt 0.73.0. Vitest discovers the eight `packages/**/*.test.ts` files. The package scripts and qualification workflow separately run the Node test programs and Playwright/browser scenarios. `astro check` retains the framework's template diagnostics. The requested batch was compared with upstream versions on December 3, 2026, when the npm latest tags included Bun 1.4.5, Vite+ 1.9.0 and tsrs 7.1.0-beta.tsrs9.

Oxfmt's `astro: true` enables its bundled Prettier Astro formatter, which loads `@astrojs/compiler-rs@0.5.1` from the workspace. Source qualification checks all 35 Astro files under the reusable package, workspace consumer and export verification fixtures. The 16 Astro inputs under the independent starter and recipe retain their historical bytes and locks. Use isolated exported copies for formatter compatibility checks of those inputs.

Sources: [Vite+ migration rules](https://viteplus.dev/guide/migrate-rules), [Vite+ library packaging](https://viteplus.dev/guide/pack), [Astro content mapper](https://github.com/withastro/astro/tree/main/packages/language-tools/ts-content-mapper).

The workspace and the independently packed consumer both run the native content mapper on their full projects. Each must accept the valid sources and reject one numeric `Document.title` with exactly TS2322. The pinned tsrs 0.18.0 package provides Linux x64/arm64 and macOS arm64 binaries. Those targets use tsrs; Windows and other architectures use the existing official TypeScript 7.1.0-dev.20261003.1 compiler. The package scripts select one native compiler per project. The Astro language server used by `astro check` separately requires the stable TypeScript program API, supplied by TypeScript 6.0.3.

On Linux x64, tsrs 0.18.0-ts7.1.0-dev.20260929 and the matching official TypeScript 7.1.0-dev.20260930.4 (Microsoft commit `b85298b6a81f`) gave the same positive result and single TS2322 diagnostic on both workspace and packed programs at `0594dc4`. Repeating both controls with the existing official October 3 compiler produced the same results.

The Astro patch fixes a union property access and supplies the actual generated font module map type. It adds no diagnostic suppression or component exclusion. Its upstream license is retained in `patches/ASTRO-LICENSE.txt`. Remove the patch only after an upstream release passes the same required native and packed-consumer checks.

This source is public; registry publication remains a separate decision. No deployment workflow, credentials or consumer identity is included.
