import "./local.css";
import { useEffect, useReducer, useRef, useState } from "react";
import type { Canvas } from "./vendor/fabric";
import { output, snapshot, type Layer } from "./engine";
import { listGenerations, saveGeneration, readGeneration, removeGeneration } from "./generationStore";
import { gallery, applyWarning, type Summary, type Generation } from "./gallery";
import { region } from "./region";
import { formats, type Format } from "./projects";

type Props = {
  owner: string;
  cloud?: boolean;
  canvas: Canvas;
  format: Format;
  paint: () => void;
  apply: (image: HTMLImageElement, name: string, masked: boolean) => void;
};
function surface(width: number, height: number) {
  const c = document.createElement("canvas");
  c.width = width; c.height = height;
  return c.getContext("2d")!;
}

async function png(ctx: CanvasRenderingContext2D) {
  return new Promise<Blob>((resolve, reject) => ctx.canvas.toBlob(b => b ? resolve(b) : reject(Error("PNG export failed."))));
}

async function drawFile(ctx: CanvasRenderingContext2D, file: Blob) {
  const img = await createImageBitmap(file);
  try { ctx.drawImage(img, 0, 0, ctx.canvas.width, ctx.canvas.height); }
  finally { img.close(); }
}

const randomSeed = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000000);

export default function LocalAI({ owner, canvas, format, paint, apply, cloud=false }: Props) {
  const endpoint = cloud ? "/api/studio" : "/ai";
  const [ready, setReady] = useState(false);
  const [disabled, setDisabled] = useState(false);
  const [message, setMessage] = useState("Checking ComfyUI…");
  const [prompt, setPrompt] = useState("");
  const [whole, setWhole] = useState(cloud && !canvas.getObjects().length);
  const [seed, setSeed] = useState(randomSeed);
  const [strength, setStrength] = useState(100);
  const [{ items, preview }, dispatch] = useReducer(gallery, { items: [] });
  const [loading, setLoading] = useState(true);
  const [storageError, setStorageError] = useState("");
  const [previewError, setPreviewError] = useState("");
  useEffect(() => {
    let active = true;
    listGenerations(owner).then(items => {
      if (active) dispatch({ type: "restore", items });
    }).catch(() => {
      if (active) setStorageError("Could not load the local gallery. Try reopening Studio.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [owner]);

  async function openPreview(card: Summary) {
    setLoading(true);
    setPreviewError("");
    try {
      const item = card.temporary ?? await readGeneration(owner, card.id);
      if (item) dispatch({ type: "open", item });
      else setStorageError("Image no longer available. Reload to refresh the gallery.");
    } catch { setStorageError("Could not read this local image. Try again."); }
    finally { setLoading(false); }
  }

  async function remove(item: Generation) {
    setLoading(true);
    try {
      if (!items.find(card => card.id === item.id)?.temporary) await removeGeneration(owner, item.id);
      dispatch({ type: "remove", item });
    } catch { setPreviewError("Could not remove the local image. Try again."); }
    finally { setLoading(false); }
  }

  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (preview) dialog.current?.showModal();
  }, [preview]);
  const warning = preview && applyWarning(preview, format, () => snapshot(canvas, format));
  const [running, setRunning] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const request = useRef<AbortController>();
  const hasMask = canvas.getObjects().some((o:Layer) => o.mask && o.visible);
  async function check() {
    try {
      const response = await fetch(endpoint+"/status");
      const data = await response.json();
      setReady(!!data.ready);
      setDisabled(cloud && data.ready === false);
      setMessage(data.error || (data.ready ? "" : "AI generation unavailable."));
    } catch { setReady(false); setMessage(cloud ? "Cloud rendering unavailable." : "Restart the local Studio launcher."); }
  }
  useEffect(() => {
    void check();
    return () => request.current?.abort();
  }, []);
  useEffect(() => {
    if (!running) return;
    const interval = setInterval(() => setSeconds(s => s+1), 1000);
    return () => clearInterval(interval);
  }, [running]);

  async function generate() {
    const controller = request.current = new AbortController();
    setRunning(true); setSeconds(0); setMessage("");
    try {
      canvas.discardActiveObject();
      const source = whole ? "" : snapshot(canvas,format);
      const [w,h] = formats[format];
      const base = surface(w,h), mask = surface(w,h);
      if (whole) {
        base.fillStyle = "#222838"; base.fillRect(0,0,w,h);
        mask.fillStyle = "white"; mask.fillRect(0,0,w,h);
      } else {
        const [art, strokes] = await Promise.all([output(canvas,"png","art"),output(canvas,"mask","mask")]);
        await Promise.all([drawFile(base,art),drawFile(mask,strokes)]);
      }
      const alpha = mask.getImageData(0,0,w,h).data;
      const area = region(alpha,w,h);
      function uploadImage(ctx: CanvasRenderingContext2D) {
        if (!area.focus) return png(ctx);
        const crop = surface(1080,1080);
        crop.drawImage(ctx.canvas,area.x,area.y,area.w,area.h,0,0,1080,1080);
        return png(crop);
      }
      const body = new FormData();
      const rw = area.focus ? 1080 : w;
      const rh = area.focus ? 1080 : h;
      if (cloud) {
        body.append("mode",whole?"generate":"inpaint");
        body.append("width",String(rw)); body.append("height",String(rh));
      }
      if (!cloud || !whole) {
        body.append("artwork",await uploadImage(base),"art.png");
        body.append("mask",await uploadImage(mask),"mask.png");
      }
      body.append("prompt",prompt.trim()); body.append("seed",seed); body.append("strength",String(whole?100:strength));
      let response = await fetch(endpoint+"/generate",{method:"POST",body,signal:controller.signal});
      if (cloud && response.status===202) {
        const { id } = await response.json();
        const deadline = Date.now()+450000;
        do {
          if(Date.now()>deadline) throw Error("Preview timed out. Check the render before retrying.");
          await new Promise(resolve=>setTimeout(resolve,2000));
          response = await fetch(endpoint+"/result/"+encodeURIComponent(id),{signal:controller.signal});
        } while(response.status===202);
      }
      if (!response.ok) throw Error((await response.json()).error || "Generation failed.");
      const layer = surface(w,h);
      const generated = await createImageBitmap(await response.blob());
      try {
        if (cloud && (generated.width!==rw || generated.height!==rh)) throw Error("Unexpected cloud render dimensions.");
        if (cloud && whole) layer.drawImage(generated,0,0);
        else layer.drawImage(generated,area.x,area.y,area.w,area.h);
      }
      finally { generated.close(); }
      // Keep only the generated area. Original layers remain editable underneath.
      const pixels = layer.getImageData(0,0,w,h);
      if (!whole) {
        const soft = surface(w,h);
        soft.filter = "blur(6px)";
        soft.drawImage(mask.canvas,0,0);
        const blend = soft.getImageData(0,0,w,h).data;
        for (let i=0;i<alpha.length;i+=4) {
          // Feather inward, never exposing a generated pixel outside the mask.
          pixels.data[i+3] = Math.min(alpha[i],Math.max(0,2*blend[i]-255));
        }
      }
      layer.putImageData(pixels,0,0);
      base.drawImage(layer.canvas,0,0);
      const thumb = surface(180, Math.round(180*h/w));
      thumb.drawImage(base.canvas, 0, 0, thumb.canvas.width, thumb.canvas.height);
      if (cloud) setMessage("Rendered "+rw+" × "+rh+" in "+response.headers.get("X-Render-Seconds")+"s including startup.");
      const item: Generation = {
        id: crypto.randomUUID(), created: Date.now(),
        format, prompt: prompt.trim(), seed,
        thumbnail: thumb.canvas.toDataURL("image/jpeg", .85),
        result: base.canvas.toDataURL(),
        edit: whole ? undefined : { source, patch: layer.canvas.toDataURL(), strength }
      };
      setPreviewError("");
      try {
        await saveGeneration(owner, item);
        dispatch({ type: "generated", item });
      } catch {
        dispatch({ type: "generated", item, temporary: true });
      }
    } catch(error) {
      setMessage(controller.signal.aborted ? "Stopped waiting. Rendering may continue." :
        error instanceof Error ? error.message : "Generation failed.");
    } finally { setRunning(false); }
  }
  return <section className="st-ai">
    <h3>AI Studio · {cloud?"Modal L4":"This Mac"}</h3>
    <small>{disabled ? "Cloud rendering is disabled. Editing and exports are available." : ready ? (cloud ? "SDXL · On demand" : "● ComfyUI connected") : message}</small>
    {!ready && !disabled && <button onClick={check}>Reconnect</button>}
    {ready && <>
      <select aria-label="AI mode" disabled={running} value={whole?"full":"mask"} onChange={e=>{ setWhole(e.target.value==="full"); }}>
        <option value="mask">Inpaint selection</option><option value="full">Generate image</option>
      </select>
      {cloud && whole && <small>The AI generation resolution follows the selected canvas resolution.</small>}
      {cloud && <small>{whole ? "Native "+formats[format].join(" × ")+" · Prompt only." : "Sends prompt, selected artwork and mask to Modal."} Uses GPU credits.</small>}
      {!whole && <button onClick={paint}>{hasMask?"Edit mask":"Paint a mask"}</button>}
      <textarea aria-label="AI prompt" placeholder={whole?"Describe your image…":"Describe the replacement…"} rows={4} maxLength={800}
        value={prompt} disabled={running} onChange={e=>setPrompt(e.target.value)}/>
      <details><summary>Generation settings</summary>
        {!whole && <label>Strength · {strength}%<input type="range" min="10" max="100" value={strength} disabled={running} onChange={e=>setStrength(+e.target.value)}/></label>}
        <label>Seed<input inputMode="numeric" value={seed} disabled={running} onChange={e=>{ if (/^\d{0,9}$/.test(e.target.value)) setSeed(e.target.value); }}/></label>
        <button disabled={running} onClick={()=>setSeed(randomSeed())}>Randomize seed</button>
      </details>
      {running ? <><small role="status">Generating · {seconds}s</small><button onClick={()=>request.current?.abort()}>Stop waiting</button></> :
        <button className="st-primary" disabled={loading || !prompt.trim() || !seed || (!whole && !hasMask)} onClick={generate}>Generate</button>}
      {message && <small role="status">{message}</small>}
    </>}
    <section aria-label="Local generations">
      <h3>Generations · {items.length}</h3>
      <small>Saved in this browser. Clearing site data removes saved images.</small>
      {loading && <small role="status">Loading gallery…</small>}
      {storageError && <small role="alert">{storageError}</small>}
      <div className="st-gallery">
        {items.map((item, i) => <button key={item.id} disabled={running || loading}
          title={item.prompt} aria-label={`Preview generation ${items.length-i}: ${item.prompt}`}
          onClick={() => void openPreview(item)}>
          <img src={item.thumbnail} alt=""/>
          <span>{item.masked ? "Edit" : "Image"} {items.length-i}{item.temporary && " · Unsaved"}</span>
        </button>)}
      </div>
    </section>
    {preview && <dialog className="st-ai-preview" ref={dialog} aria-label="AI preview"
      onKeyDown={e => e.stopPropagation()}
      onCancel={e => { e.preventDefault(); e.stopPropagation(); if (!loading) dispatch({type:"close"}); }}>
      <img src={preview.result} alt="AI preview"/>
      <small>{formats[preview.format].join(" × ")} · Seed {preview.seed}{preview.edit && " · Strength "+preview.edit.strength+"%"}</small>
      <p>{preview.prompt}</p>
      {previewError && <small role="alert">{previewError}</small>}
      {items.some(card => card.id === preview.id && card.temporary) &&
        <small role="alert">Local save failed. Download this image before closing or refreshing Studio.</small>}
      {warning && <small role="status">{warning}</small>}
      <div className="st-row">
        <button disabled={loading} onClick={()=>dispatch({type:"close"})}>Close</button>
        <a className="st-button" download={`vidpush-${preview.seed}.png`} href={preview.result}>Download PNG</a>
        <button className="st-danger" disabled={loading} onClick={()=>void remove(preview)}>Remove from gallery</button>
        <button className="st-primary" disabled={loading || !!warning} onClick={async ()=>{
          const activeDialog = dialog.current;
          const img = new Image();
          img.src = preview.edit?.patch ?? preview.result;
          try { await img.decode(); }
          catch {
            if (activeDialog === dialog.current) {
              setStorageError("Could not open this image.");
              dispatch({type:"close"});
            }
            return;
          }
          if (!activeDialog?.open || activeDialog !== dialog.current) return;
          activeDialog.close();
          const problem = applyWarning(preview, format, () => snapshot(canvas,format));
          if (problem) setStorageError(problem);
          else apply(img,"AI · "+preview.prompt.slice(0,40),!!preview.edit);
          dispatch({type:"close"});
        }}>Apply as layer</button>
      </div>
    </dialog>}
  </section>;
}
