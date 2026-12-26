import { ports, type Options, type Protocol } from "./types.ts";

export class ApiError extends Error {
  readonly english: string;
  constructor(zh: string, en: string) {
    super(zh);
    this.english = en;
  }
}

export function traceRequest(options: Options, protocol: Protocol) {
  const { target, mode, queries, maxHops } = options;
  const port =
    protocol === "icmp"
      ? undefined
      : mode === "compare"
        ? ports[protocol]
        : Number(options.port) || ports[protocol];
  const continuous = mode === "mtr";
  return {
    target,
    protocol,
    port,
    continuous,
    queries: continuous ? 1 : Number(queries),
    maxHops: Number(maxHops),
  };
}
