interface Env {
  NOTEBOOK: DurableObjectNamespace<import("./notebook.ts").Notebook>;
  ASSETS: Fetcher;
  APP_PASSWORD: string;
}
