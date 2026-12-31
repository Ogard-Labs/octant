/** Each framework the host recognizes, as its own project writes it. */
const FRAMEWORK_NAMES: Readonly<Record<string, string>> = {
  astro: "Astro",
  django: "Django",
  expo: "Expo",
  fastapi: "FastAPI",
  flask: "Flask",
  gunicorn: "Gunicorn",
  next: "Next.js",
  nuxt: "Nuxt",
  rails: "Rails",
  remix: "Remix",
  storybook: "Storybook",
  uvicorn: "Uvicorn",
  vite: "Vite",
  vitest: "Vitest",
  webpack: "webpack",
};

/**
 * What a person knows a local server by: its framework, else the program that
 * listens. A framework only a newer host knows stands as the host wrote it.
 */
export function localServerName(server: {
  readonly framework?: string | undefined;
  readonly processName: string;
}): string {
  const { framework } = server;
  if (framework === undefined) return server.processName;
  return Object.hasOwn(FRAMEWORK_NAMES, framework)
    ? (FRAMEWORK_NAMES[framework] ?? framework)
    : framework;
}
