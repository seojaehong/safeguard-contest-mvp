import * as Sentry from "@sentry/nextjs";
import { scrubPath, sentryBaseOptions } from "@/lib/sentry-options";

Sentry.init({ ...sentryBaseOptions });

export function onRouterTransitionStart(href: string, navigationType: string) {
  Sentry.captureRouterTransitionStart(scrubPath(href), navigationType);
}
