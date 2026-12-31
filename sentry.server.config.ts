import * as Sentry from "@sentry/nextjs";
import { initServerSentry } from "@/lib/sentry-options";

initServerSentry(Sentry.init);
