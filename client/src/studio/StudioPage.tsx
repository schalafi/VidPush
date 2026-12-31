import StudioAI from "./LocalAI";
import { useEffect, useState } from "react";
import { getSession } from "../api";
import type { StudioProps } from "./Launch";
import Studio from "./Studio";

const id = location.hash.slice(1);
const origin = location.origin;

function exchange(owner: string, type: "studio-ready" | "studio-apply", file?: File) {
  return new Promise<MessageEvent["data"]>((resolve, reject) => {
    const parent = window.opener;
    const request = crypto.randomUUID();
    const timeout = setTimeout(() => finish(), 4000);
    function finish(data?: MessageEvent["data"]) {
      clearTimeout(timeout);
      window.removeEventListener("message", receive);
      if (data) resolve(data);
      else reject(new Error("The video tab is unavailable. Download the JPEG to attach it manually."));
    }
    function receive(event: MessageEvent) {
      const data = event.data;
      if (event.origin !== origin || event.source !== parent || data?.id !== id) return;
      if (type === "studio-ready" && data.type === "studio-video" && data.video instanceof File) finish(data);
      if (type === "studio-apply" && data.type === "studio-result" && data.request === request) {
        finish(data.ok ? data : undefined);
      }
    }
    if (!parent || parent.closed) return finish();
    window.addEventListener("message", receive);
    parent.postMessage({ type, owner, id, request, file }, origin);
  });
}

function closeStudio() {
  if (window.opener) window.close();
  else location.assign("/");
}

export default function StudioPage() {
  const [props, setProps] = useState<StudioProps>();
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    document.title = "Thumbnail Studio · VidPush";
    void getSession().then(async session => {
      if (cancelled) return;
      if (!session.authenticated) { location.replace("/"); return; }
      const owner = session.user?.email ?? "";
      const source = id ? await exchange(owner, "studio-ready").catch(() => null) : null;
      if (cancelled) return;
      setProps(source ? {
        owner, video: source.video, image: source.image, start: source.start,
        apply: async file => { await exchange(owner, "studio-apply", file); },
      } : { owner });
    }).catch(() => setError("Could not verify your session. Reload to try again."));
    return () => { cancelled = true; };
  }, []);
  if (!props) return <p className="page">{error || "Opening Thumbnail Studio…"}</p>;
  return <Studio {...props} cloud ai={StudioAI} draftId={id || "dashboard"} close={closeStudio} />;
}
