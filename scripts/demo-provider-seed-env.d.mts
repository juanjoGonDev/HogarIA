export function createDemoProviderBrowserEnvironment(
  environment: NodeJS.ProcessEnv,
  options?: { demoMode?: boolean }
): NodeJS.ProcessEnv;

export function createDemoProviderSeedEnvironments(
  environments:
    | NodeJS.ProcessEnv
    | {
        server: NodeJS.ProcessEnv;
        browser: NodeJS.ProcessEnv;
        playwright: NodeJS.ProcessEnv;
      },
  options?: { demoMode?: boolean }
): {
  server: NodeJS.ProcessEnv;
  browser: NodeJS.ProcessEnv;
  playwright: NodeJS.ProcessEnv;
};
