import { execFileSync } from "node:child_process";
import { join } from "node:path";

export function packWorkspace(producer, destination) {
  execFileSync("bun", ["pm", "pack", "--ignore-scripts", "--destination", destination], {
    cwd: join(producer, "packages/astromache"),
    stdio: "pipe",
  });
}
