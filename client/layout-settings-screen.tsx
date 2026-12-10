/**
 * Settings, Plugins, Mission Control, Layout tab: the "Specs only" switch. On (the default), only the
 * Specs tab shows and the Live, Office, Queue and Review tabs, the sidebar badge and the Watchdog and
 * Queue settings pages are hidden. The watchdog, queue and review keep running either way.
 */
import { useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsSection, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text } from "react-native";
import { layoutSettings } from "../shared/layout";

export function LayoutSettingsScreen({ theme }: PluginSurfaceProps) {
  const settings = useSettings(layoutSettings);
  const [message, setMessage] = useState<string | null>(null);

  if (settings.status === "invalid" || settings.status === "error") {
    return (
      <SettingsSection title="Layout">
        <SettingsCard>
          <SettingsAction
            label="Saved settings could not be read"
            hint={String(settings.error)}
            actionLabel="Reset to defaults"
            onPress={() => void settings.reset()}
          />
        </SettingsCard>
      </SettingsSection>
    );
  }
  if (settings.status !== "ready") {
    return <Text style={{ color: theme.colors.foregroundMuted }}>Loading…</Text>;
  }
  const ready = settings;
  return (
    <SettingsSection title="Layout">
      <SettingsCard>
        <SettingsSwitch
          label="Specs only"
          hint={
            message ??
            (ready.values.specsOnly
              ? "Only the Specs tab shows. Live, Office, Queue and Review are hidden; the watchdog and queue still run."
              : "All tabs show: Live, Specs, Office, Queue and Review.")
          }
          value={ready.values.specsOnly}
          disabled={ready.saving}
          onValueChange={(specsOnly) => {
            setMessage(null);
            void ready.save({ ...ready.values, specsOnly }, ready.revision).then((saved) => {
              if (!saved) setMessage(ready.saveError ? String(ready.saveError) : "Not saved: the settings changed elsewhere.");
            });
          }}
        />
      </SettingsCard>
    </SettingsSection>
  );
}
