import { resolve } from "node:path";

// These are the binary targets in the pinned tsrs package. A broken install on
// a supported host must fail qualification instead of using another compiler.
const supportsTsrs =
  (process.platform === "linux" && ["arm64", "x64"].includes(process.arch)) ||
  (process.platform === "darwin" && process.arch === "arm64");

export const nativeCompiler = supportsTsrs ? "tsrs/bin/tsrs" : "typescript-native/bin/tsc";
export const nativeVersion = supportsTsrs
  ? "Version 7.1.0-dev.20260930.4 (tsrs 0.18.0-ts7.1.0-dev.20260929, microsoft/TypeScript@b85298b6a81f)"
  : "Version 7.1.0-dev.20261003.1";

export function nativeArguments(project, config) {
  return [
    resolve(project, "node_modules", nativeCompiler),
    "--noEmit",
    "-p",
    config,
    ...(config === "tsconfig.native.json" ? ["--runExternalCode"] : []),
  ];
}
