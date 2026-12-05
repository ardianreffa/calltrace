// Tests never touch the network: any fetch that is not injected fails fast.
globalThis.fetch = (async (input: unknown) => {
  throw new Error(`network disabled in tests: ${String(input).slice(0, 80)}`);
}) as typeof fetch;
