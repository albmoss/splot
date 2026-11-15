interface Env {
  NOTEBOOK: DurableObjectNamespace<import("./notebook.ts").Notebook>;
  ASSETS: Fetcher;
  FILES: R2Bucket;
  APP_PASSWORD: string;
}
