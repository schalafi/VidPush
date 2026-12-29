import { useEffect, useRef, useState } from "react";
import { validateThumbnailFile } from "../thumbnail";

export interface StudioProps {
  owner: string;
  video?: File;
  start?: number;
  image?: File | null;
  apply?: (file: File) => void | Promise<void>;
}

export default function Launch({ disabled, owner, video, image, start, apply }: StudioProps & { disabled?: boolean }) {
  const tab = useRef<Window | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [id] = useState(() => video ? crypto.randomUUID() : "");

  useEffect(() => {
    if (!video) return;
    function receive(event: MessageEvent) {
      if (event.origin !== location.origin || !tab.current || event.source !== tab.current ||
          event.data?.id !== id || event.data?.owner !== owner) return;
      const { type, file, request } = event.data;
      if (type === "studio-ready") {
        tab.current.postMessage({ type: "studio-video", id, video, image, start }, location.origin);
      } else if (type === "studio-apply") {
        const ok = !!apply && !disabled && file instanceof File && !validateThumbnailFile(file);
        if (ok) apply!(file);
        tab.current.postMessage({ type: "studio-result", id, request, ok }, location.origin);
      }
    }
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [id, owner, video, image, start, apply, disabled]);

  function open() {
    if (tab.current && !tab.current.closed) {
      try {
        if (tab.current.location.pathname === "/studio") { tab.current.focus(); return; }
      } catch { /* The previous tab navigated away. */ }
    }
    tab.current = window.open(id ? "/studio#" + id : "/studio", "_blank");
    setBlocked(!tab.current);
  }

  return <>
    <button type="button" className="btn" disabled={disabled} onClick={open}>
      {video ? "Edit in Studio" : "Thumbnail Studio"}
    </button>
    {blocked && <small role="alert">Allow pop-ups for VidPush to open Studio in a new tab.</small>}
  </>;
}
