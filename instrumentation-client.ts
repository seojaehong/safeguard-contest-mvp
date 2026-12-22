import * as Sentry from "@sentry/nextjs";
import { BrowserTraceTarget, scrubPath, sentryBaseOptions } from "@/lib/sentry-options";

Sentry.init({ ...sentryBaseOptions, tracePropagationTargets: [new BrowserTraceTarget()] });

export function onRouterTransitionStart(href: string, navigationType: string) {
  Sentry.captureRouterTransitionStart(scrubPath(href), navigationType);
}
