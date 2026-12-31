"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { needsCameraFrame } from "@/lib/desktop/chat-perception";

function cameraFrame(video: HTMLVideoElement | null): Promise<File> {
  if (!video || video.readyState < 2 || !video.videoWidth) throw Error("Wait for the camera preview.");
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 1024 / Math.max(video.videoWidth, video.videoHeight));
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  const context = canvas.getContext("2d");
  if (!context) throw Error("Camera frame unavailable.");
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob(blob => {
    if (blob) resolve(new File([blob], "rearvy-camera.jpg", { type: blob.type }));
    else reject(Error("Camera frame unavailable."));
  }, "image/jpeg", 0.84));
}

export function useWindowsVision() {
  const [active, setActive] = useState(false);
  const preview = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const pending = useRef<AbortController | null>(null);

  const release = useCallback(() => {
    pending.current?.abort();
    pending.current = null;
    stream.current?.getTracks().forEach(track => track.stop());
    stream.current = null;
  }, []);
  const stop = useCallback(() => {
    release();
    setActive(false);
  }, [release]);

  useEffect(() => {
    window.addEventListener("pagehide", stop);
    return () => {
      window.removeEventListener("pagehide", stop);
      release();
    };
  }, [release, stop]);

  async function capture() {
    if (pending.current) return null;
    const request = new AbortController();
    pending.current = request;
    setActive(true);
    const timer = setTimeout(stop, 30000);
    try {
      const camera = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1024 }, frameRate: { ideal: 10, max: 15 } }, audio: false,
      });
      if (request.signal.aborted || !preview.current) {
        camera.getTracks().forEach(track => track.stop());
        return null;
      }
      stream.current = camera;
      camera.getVideoTracks()[0].onended = stop;
      preview.current.srcObject = camera;
      await preview.current.play();
      // Allow exposure to settle and give the user time to cancel.
      await new Promise(resolve => setTimeout(resolve, 1500));
      if (request.signal.aborted) return null;
      const frame = await cameraFrame(preview.current);
      return request.signal.aborted ? null : frame;
    } catch {
      if (!request.signal.aborted) toast.error("No camera frame sent. Check Windows camera access.");
      return null;
    } finally {
      clearTimeout(timer);
      if (pending.current === request) stop();
    }
  }

  const panel = active && <div className="flex items-center gap-2 rounded-xl border p-2 text-sm">
    <video ref={preview} muted autoPlay playsInline className="w-24 rounded-lg" />
    <span role="status" className="flex-1">Sending one camera frame with this question. It may be saved in chat.</span>
    <Button type="button" size="sm" variant="outline" onClick={stop}>Cancel</Button>
  </div>;
  return {
    panel, capture,
    needsCamera: (text: string) => !!window.electron?.system?.readDocument && needsCameraFrame(text),
  };
}
