import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { describeSignal, handleStopSignals, type StopSignal } from "./signals.ts";

function setup() {
  const target = new EventEmitter();
  const stops: StopSignal[] = [];
  const forces: StopSignal[] = [];
  const dispose = handleStopSignals(
    target,
    (s) => stops.push(s),
    (s) => forces.push(s),
  );
  return { target, stops, forces, dispose };
}

describe("stop signals", () => {
  it("treats a closed window and a shutdown like Ctrl-C", () => {
    for (const signal of ["SIGHUP", "SIGTERM", "SIGINT", "SIGBREAK"] as const) {
      const { target, stops, forces } = setup();
      target.emit(signal);
      expect(stops).toEqual([signal]);
      expect(forces).toEqual([]);
    }
    expect(describeSignal("SIGHUP")).toMatch(/window was closed/);
  });

  it("exits at once only on a second Ctrl-C or Ctrl-Break", () => {
    const { target, stops, forces } = setup();
    target.emit("SIGHUP");
    target.emit("SIGTERM");
    target.emit("SIGHUP");
    expect(forces).toEqual([]);
    target.emit("SIGINT");
    expect(stops).toEqual(["SIGHUP"]);
    expect(forces).toEqual(["SIGINT"]);
  });

  it("can be removed", () => {
    const { target, stops, dispose } = setup();
    dispose();
    target.emit("SIGINT");
    expect(stops).toEqual([]);
    expect(target.listenerCount("SIGINT")).toBe(0);
  });

  // Windows cannot send these signals to a process, so this runs elsewhere.
  it.skipIf(process.platform === "win32")(
    "keeps a real process alive to close its position when its window closes",
    () => {
      const module = pathToFileURL(fileURLToPath(new URL("./signals.ts", import.meta.url))).href;
      const script = `
        import { handleStopSignals } from ${JSON.stringify(module)};
        handleStopSignals(process, (s) => console.log("stop " + s), (s) => console.log("force " + s));
        const send = (s) => new Promise((r) => { process.kill(process.pid, s); setTimeout(r, 100); });
        await send("SIGHUP");
        await send("SIGTERM");
        await send("SIGINT");
        console.log("still running");
      `;
      const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
        encoding: "utf8",
        timeout: 20_000,
      });
      expect(result.signal).toBeNull();
      expect(result.status).toBe(0);
      expect(result.stdout.trim().split("\n")).toEqual([
        "stop SIGHUP",
        "force SIGINT",
        "still running",
      ]);
    },
  );
});
