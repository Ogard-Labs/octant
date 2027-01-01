const RUNTIME_DISPATCHER = Symbol.for("undici.globalDispatcher.1");

interface RuntimeDispatcher {
  dispatch(options: object, handler: unknown): boolean;
}

function runtimeDispatcher(): RuntimeDispatcher | undefined {
  // Node loads its fetch, and this dispatcher with it, when one of fetch's
  // globals is first read. The first request of a process would find none.
  Reflect.get(globalThis, "Response");
  const found: unknown = Reflect.get(globalThis, RUNTIME_DISPATCHER);
  return typeof found === "object" &&
    found !== null &&
    "dispatch" in found &&
    typeof found.dispatch === "function"
    ? (found as RuntimeDispatcher)
    : undefined;
}

/**
 * The runtime's own `fetch`, without the five minutes after which the runtime
 * itself gives up a response that sends nothing. How long a model may be
 * silent is the person's choice and can be longer. Every endpoint that sends
 * through this keeps its own limits on the wait for the first byte and
 * between bytes.
 */
export function modelFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const dispatcher = runtimeDispatcher();
  const patient: RuntimeDispatcher | undefined =
    dispatcher === undefined
      ? undefined
      : {
          dispatch: (options, handler) =>
            dispatcher.dispatch({ ...options, headersTimeout: 0, bodyTimeout: 0 }, handler),
        };
  return globalThis.fetch(input, {
    ...init,
    // Bun has no dispatcher and reads this option instead. Node ignores it.
    timeout: false,
    ...(patient === undefined ? {} : { dispatcher: patient }),
  } as RequestInit);
}
