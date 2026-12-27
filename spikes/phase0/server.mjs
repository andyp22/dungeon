// Starts the installed Foundry as a plain server on the disposable world, using its bundled Node.
import { spawn } from "node:child_process";
import path from "node:path";
import { APP_DIR, DATA_DIR, ID, PORT } from "./config.mjs";

export function startServer(stdio = "inherit") {
  return spawn(
    path.join(APP_DIR, "Foundry Virtual Tabletop.exe"),
    [
      "--require",
      path.join(import.meta.dirname, "headless.cjs"),
      path.join(APP_DIR, "resources", "app", "main.mjs"),
      `--dataPath=${DATA_DIR}`,
      `--world=${ID}`,
      `--port=${PORT}`,
      "--noupnp",
      "--noupdate",
      "--noipdiscovery",
    ],
    { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdio },
  );
}

if (process.argv[1] === import.meta.filename) {
  const child = startServer();
  child.on("exit", (code) => process.exit(code ?? 0));
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
}
