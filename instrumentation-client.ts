import * as Sentry from "@sentry/nextjs";
import { scrubBrowserSentryEvent, sentryBaseOptions } from "@/lib/sentry-options";

Sentry.init({
  ...sentryBaseOptions,
  beforeSend: event => scrubBrowserSentryEvent(event),
  integrations: defaults => defaults.filter(integration => integration.name !== "BrowserTracing")
});

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
