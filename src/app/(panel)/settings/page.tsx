"use client";
// draft-exempt: switches save the moment they are clicked.

import { Download, Lock } from "lucide-react";
import { Card } from "@/components/ui/card";
import { SecondaryButton, Toggle } from "@/components/ui/button";
import { usePwa } from "@/context/pwa-context";
import { PageHeader } from "@/components/ui/page";
import { usePreferences } from "@/context/preferences-context";
import { NotificationSettings } from "@/components/notifications/notification-settings";
import { useToast } from "@/components/ui/toast";
import { ASSIST_POS_RESET } from "@/components/assist/assist";

export default function SettingsPage() {
  const { prefs, update } = usePreferences();
  const toast = useToast();
  const { canInstall, install, installed } = usePwa();

  return (
    <div className="max-w-2xl space-y-4 pt-2 md:space-y-6 md:pt-4">
      <PageHeader title="Settings" subtitle="Personalize how your panel looks on this device." />

      <Card className="p-4 sm:p-5">
        <h3 className="mb-3 text-sm font-semibold text-ink">App</h3>
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-sm text-ink">{installed ? "Installed on this device" : "Install the panel as an app"}</p>
            <p className="text-xs text-ink-faint">{installed ? "You're using the installed app." : "Opens full screen from your home screen, like any other app."}</p>
          </div>
          {canInstall && <SecondaryButton onClick={install} className="shrink-0"><Download className="h-4 w-4" /> Install app</SecondaryButton>}
        </div>
      </Card>

      <NotificationSettings />

      <Card className="hidden p-4 sm:p-5 lg:block">
        <h3 className="mb-3 text-sm font-semibold text-ink">Sidebar</h3>
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm text-ink">Compact sidebar (icons only)</p>
            <p className="text-xs text-ink-faint">Icons with tooltips, no labels (desktop).</p>
          </div>
          <Toggle checked={prefs.compactSidebar} onChange={(v) => update({ compactSidebar: v })} />
        </div>
      </Card>

      <Card className="flex items-center justify-between gap-4 p-4 sm:p-5">
        <div>
          <p className="text-sm text-ink">Y2B Assist button</p>
          <p className="text-xs text-ink-faint">You can drag the button anywhere; this puts it back in the corner.</p>
        </div>
        <SecondaryButton className="shrink-0" onClick={() => { try { window.localStorage.removeItem("y2b-assist-pos"); } catch { /* blocked */ } window.dispatchEvent(new Event(ASSIST_POS_RESET)); toast("Assist button is back in the corner."); }}>
          Reset Assist button position
        </SecondaryButton>
      </Card>

      <Card className="flex items-center justify-between gap-4 p-4 sm:p-5">
        <div>
          <p className="text-sm text-ink">Role, department & module access</p>
          <p className="text-xs text-ink-faint">Managed by HR or Admin — not editable here. Change your password from your Profile.</p>
        </div>
        <Lock className="h-4 w-4 shrink-0 text-ink-faint" />
      </Card>
    </div>
  );
}
