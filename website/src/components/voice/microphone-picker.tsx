"use client";

import { useEffect, useId, useState } from "react";
import { getMicrophoneConstraints, saveSelectedMicrophone } from "@/lib/audio/microphone";
import { requireVoicePermission } from "@/lib/desktop/voice-permissions";

export function MicrophonePicker({ onBeforeChange, dark = false }: { onBeforeChange?: () => void; dark?: boolean }) {
  const id = useId();
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let mounted = true;
    const refresh = async () => {
      try {
        await requireVoicePermission("microphone");
        const [allDevices, constraints] = await Promise.all([navigator.mediaDevices.enumerateDevices(), getMicrophoneConstraints()]);
        if (!mounted) return;
        setDevices(allDevices.filter((device) => device.kind === "audioinput"));
        setSelected(typeof constraints.deviceId === "object" && "exact" in constraints.deviceId && typeof constraints.deviceId.exact === "string" ? constraints.deviceId.exact : "");
      } catch { if (mounted) setError("Allow microphone access in Rearvy voice setup to choose an input."); }
    };
    void refresh();
    navigator.mediaDevices?.addEventListener("devicechange", refresh);
    return () => { mounted = false; navigator.mediaDevices?.removeEventListener("devicechange", refresh); };
  }, []);

  async function choose(deviceId: string) {
    if (saving) return;
    onBeforeChange?.();
    setSaving(true);
    setError("");
    try {
      await window.electron?.voicePermissions?.selectMicrophone(deviceId);
      saveSelectedMicrophone(deviceId);
      setSelected(deviceId);
    } catch { setError("Could not select this microphone. Try again."); } finally { setSaving(false); }
  }

  return (
    <div className="space-y-2">
      <label htmlFor={id} className="text-sm">Microphone</label>
      <select id={id} value={selected} disabled={saving} onChange={(event) => void choose(event.target.value)} className={`h-10 w-full rounded-md border px-3 text-sm ${dark ? "border-white/20 bg-[#101216] text-white" : "border-slate-300 bg-white text-slate-900"}`}>
        <option value="">System default</option>
        {selected && !devices.some((device) => device.deviceId === selected) && <option value={selected}>Selected microphone unavailable</option>}
        {devices.filter((device) => device.deviceId && device.deviceId !== "default").map((device, index) => <option key={device.deviceId} value={device.deviceId}>{device.label || `Microphone ${index + 1}`}</option>)}
      </select>
      {error && <p className="text-xs" role="alert">{error}</p>}
    </div>
  );
}
