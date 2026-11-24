"use client";

import { useCallback, useEffect, useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { Loader2, Smartphone, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { usePushSubscription, type PushState } from "@/hooks/use-push-subscription";
import { listPushDevicesAction, removePushDeviceAction } from "@/server/actions";
import type { PushDeviceDTO } from "@/server/push";

const STATUS: Record<PushState, string> = {
  loading: "Checking this device…",
  unsupported:
    "This browser can't receive push notifications. Chrome or Edge work best; reminders still appear while WorkDesk is open.",
  "needs-install":
    "On iPhone and iPad, add WorkDesk to your Home Screen first (Share → Add to Home Screen, iOS 16.4 or later), open it from there, then turn this on.",
  unconfigured: "Push isn't set up on this server yet. Reminders appear while WorkDesk is open.",
  denied:
    "Notifications are blocked for this site. Allow them in your browser's site settings, then reload.",
  off: "Off on this device. Turn it on to get reminders even when WorkDesk is closed.",
  on: "On for this device. Reminders arrive even when WorkDesk is closed.",
};

/** Settings card: push reminders for this device, and the list of devices that get them. */
export function PushSettings() {
  const push = usePushSubscription();
  const [devices, setDevices] = useState<PushDeviceDTO[] | null>(null);
  const [busy, setBusy] = useState<"enable" | "disable" | "test" | string | null>(null);

  const loadDevices = useCallback(async () => {
    const res = await listPushDevicesAction(push.endpoint);
    if (res.ok) setDevices(res.data);
  }, [push.endpoint]);

  useEffect(() => {
    if (push.state === "loading") return;
    // Fetches from the server; the list arrives asynchronously.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadDevices();
  }, [push.state, loadDevices]);

  async function step(
    kind: string,
    fn: () => Promise<{ ok: boolean; error?: string }>,
    done: string,
  ) {
    setBusy(kind);
    try {
      const res = await fn();
      if (res.ok) toast.success(done);
      else toast.error(res.error ?? "Something went wrong");
    } finally {
      setBusy(null);
      void loadDevices();
    }
  }

  async function remove(device: PushDeviceDTO) {
    if (device.current) {
      await step(device.id, push.disable, "Push turned off for this device");
      return;
    }
    setBusy(device.id);
    const res = await removePushDeviceAction(device.id);
    setBusy(null);
    if (!res.ok) toast.error(res.error);
    else toast.success(`Removed ${device.deviceLabel}`);
    void loadDevices();
  }

  const spinner = (kind: string) =>
    busy === kind ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null;

  return (
    <div className="flex flex-col gap-3">
      <p role="status" className="text-body-sm">
        {STATUS[push.state]}
      </p>

      <div className="flex flex-wrap gap-2">
        {push.state === "off" && (
          <Button
            variant="accent"
            disabled={busy !== null}
            onClick={() => void step("enable", push.enable, "Push turned on for this device")}
          >
            {spinner("enable")} Enable on this device
          </Button>
        )}
        {push.state === "on" && (
          <>
            <Button
              variant="secondary"
              disabled={busy !== null}
              onClick={() =>
                void step("test", push.sendTest, "Sent. It should appear in a few seconds.")
              }
            >
              {spinner("test")} Send test notification
            </Button>
            <Button
              variant="utility"
              disabled={busy !== null}
              onClick={() => void step("disable", push.disable, "Push turned off for this device")}
            >
              {spinner("disable")} Turn off here
            </Button>
          </>
        )}
      </div>

      {devices && devices.length > 0 && (
        <div>
          <h3 className="text-caption text-muted-strong mb-1 font-semibold">
            Devices that get reminders
          </h3>
          <ul className="border-border divide-border divide-y rounded-2xl border">
            {devices.map((d) => (
              <li key={d.id} className="flex items-center gap-3 px-3 py-2">
                <Smartphone className="text-muted-strong size-4 shrink-0" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="text-body-sm truncate font-semibold">
                    {d.deviceLabel}
                    {d.current && (
                      <span className="text-muted-strong font-normal"> · this device</span>
                    )}
                  </p>
                  <p className="text-caption text-muted-strong">
                    {d.lastSuccessAt
                      ? `Last reached ${formatDistanceToNow(new Date(d.lastSuccessAt), { addSuffix: true })}`
                      : `Added ${formatDistanceToNow(new Date(d.createdAt), { addSuffix: true })}`}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="utility"
                  aria-label={`Remove ${d.deviceLabel}`}
                  disabled={busy !== null}
                  onClick={() => void remove(d)}
                >
                  {busy === d.id ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                  ) : (
                    <Trash2 className="size-4" aria-hidden />
                  )}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <details className="text-caption text-muted-strong">
        <summary className="cursor-pointer font-semibold">Not getting them?</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>
            Android: in the phone&apos;s notification settings for this site, choose{" "}
            <em>Pop on screen</em>, and turn off battery restriction for Chrome.
          </li>
          <li>
            Brave: turn on <em>Use Google services for push messaging</em> in{" "}
            <code>brave://settings/privacy</code>.
          </li>
          <li>iPhone and iPad: add WorkDesk to the Home Screen first and open it from there.</li>
          <li>Reminders can arrive up to about a minute late.</li>
        </ul>
      </details>
      <p className="text-caption text-muted-strong">
        Task titles travel through your browser&apos;s push service (for Chrome, Google), encrypted
        so only your device can read them.
      </p>
    </div>
  );
}
