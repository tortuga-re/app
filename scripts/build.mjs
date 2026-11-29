import { spawn } from "node:child_process";
import path from "node:path";

const nextBin = path.join(process.cwd(), "node_modules", "next", "dist", "bin", "next");

const child = spawn(
  process.execPath,
  [nextBin, "build", "--webpack"],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: "1",
      UV_THREADPOOL_SIZE: process.env.UV_THREADPOOL_SIZE || "2",
      RAYON_NUM_THREADS: process.env.RAYON_NUM_THREADS || "2",
      TOKIO_WORKER_THREADS: process.env.TOKIO_WORKER_THREADS || "2",
    },
  },
);

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});
