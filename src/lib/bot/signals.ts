/**
 * The ways a running bot gets told to stop by the operating system, all
 * handled like Ctrl-C: close the position, then exit.
 *
 * - SIGINT: Ctrl-C.
 * - SIGBREAK: Ctrl-Break (Windows).
 * - SIGHUP: the bot's window was closed. Windows then ends the process about
 *   10 seconds later whatever happens, which is enough to close a position.
 * - SIGTERM: the system or a process manager asked it to shut down.
 *
 * A power cut or a crash sends nothing; the protective stop at the broker
 * covers those until the close.
 */
export type StopSignal = "SIGINT" | "SIGBREAK" | "SIGHUP" | "SIGTERM";

export const STOP_SIGNALS: readonly StopSignal[] = ["SIGINT", "SIGBREAK", "SIGHUP", "SIGTERM"];

export function describeSignal(signal: StopSignal): string {
  switch (signal) {
    case "SIGINT":
      return "Ctrl-C";
    case "SIGBREAK":
      return "Ctrl-Break";
    case "SIGHUP":
      return "the bot's window was closed";
    case "SIGTERM":
      return "the system asked the bot to shut down";
  }
}

/** Typed loosely so tests can pass a plain EventEmitter instead of `process`. */
interface SignalTarget {
  on(event: string, listener: () => void): unknown;
  off(event: string, listener: () => void): unknown;
}

/**
 * Calls `onStop` on the first stop signal. Pressing Ctrl-C or Ctrl-Break a
 * second time calls `onForce` (exit without closing anything); a second
 * window-close or shutdown signal is ignored, as the first is already being
 * handled. Returns a function that removes the handlers.
 */
export function handleStopSignals(
  target: SignalTarget,
  onStop: (signal: StopSignal) => void,
  onForce: (signal: StopSignal) => void,
): () => void {
  let stopping = false;
  const listeners = STOP_SIGNALS.map((signal) => {
    const listener = () => {
      if (!stopping) {
        stopping = true;
        onStop(signal);
      } else if (signal === "SIGINT" || signal === "SIGBREAK") {
        onForce(signal);
      }
    };
    target.on(signal, listener);
    return { signal, listener };
  });
  return () => {
    for (const { signal, listener } of listeners) target.off(signal, listener);
  };
}
