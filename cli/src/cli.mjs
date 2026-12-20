/** SPDX-License-Identifier: MIT */
import { runCommand } from "./core.mjs";

export { MAX_STDOUT_BYTES } from "./core.mjs";

export async function runCli(argv, io) {
  return (await runCommand(argv, io)).exitCode;
}

export { runCli as runBin };
