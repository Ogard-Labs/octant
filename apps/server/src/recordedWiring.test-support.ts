/** What a running host handed each part a test records, and what it got back. */
export const wired = {
  inputs: new Map<string, any>(),
  results: new Map<string, any>(),
};

/** Mocks a module as itself, keeping what the named classes and functions are given. */
export const recording =
  (...names: ReadonlyArray<string>) =>
  async (original: () => Promise<Record<string, any>>) => {
    const module = await original();
    return {
      ...module,
      ...Object.fromEntries(
        names.map((name) => [
          name,
          /^[A-Z]/.test(name)
            ? class extends module[name] {
                constructor(input: unknown) {
                  super(input);
                  wired.inputs.set(name, input);
                  wired.results.set(name, this);
                }
              }
            : (...input: ReadonlyArray<unknown>) => {
                wired.inputs.set(name, input[0]);
                const result = module[name](...input);
                wired.results.set(name, result);
                return result;
              },
        ]),
      ),
    };
  };
