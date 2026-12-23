import * as Sentry from "@sentry/nextjs";
import { sentryBaseOptions } from "@/lib/sentry-options";

Sentry.init({
  ...sentryBaseOptions,
  integrations: defaults => defaults.filter(integration => integration.name !== "BrowserTracing")
});

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
