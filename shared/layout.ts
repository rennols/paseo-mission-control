/**
 * Which parts of Mission Control show. "Specs only" (the default since 2026-12-10) shows the Specs
 * tab alone and hides the Live, Office, Queue and Review tabs, the sidebar's "need you" badge and the
 * Watchdog and Queue settings pages. It hides UI only: the watchdog, queue dispatcher, review inbox
 * and chat add-ons keep running on the server. Turn it off to bring everything back.
 */
import { defineSettings, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const layoutSettings = defineSettings({
  id: "layout",
  scope: "host",
  version: 1,
  schema: z.object({
    specsOnly: z.boolean().default(true),
  }),
});

export type LayoutSettings = z.output<typeof layoutSettings.schema>;
export const DEFAULT_LAYOUT_SETTINGS: LayoutSettings = layoutSettings.schema.parse({});

/** Streams the layout to the client entry, which adds or removes the Watchdog and Queue settings pages. */
export const layoutSettingsWatch = defineSubscription({
  name: "layout.settings.watch",
  input: z.object({}),
  event: z.object({ specsOnly: z.boolean() }),
});
