import "./local.css";
import { useEffect, useRef, useState } from "react";
import type { Canvas } from "./vendor/fabric";
import { output, snapshot, type Layer } from "./engine";
import { region } from "./region";
import { formats, type Format } from "./projects";

type Props = {
  cloud?: boolean;
  canvas: Canvas;
  format: Format;
  paint: () => void;
  apply: (image: HTMLImageElement, name: string, masked: boolean) => void;
};
type Preview = { source: string; patch: HTMLImageElement; result: string; name: string; masked: boolean };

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

export default function LocalAI({ canvas, format, paint, apply, cloud=false }: Props) {
  const endpoint = cloud ? "/api/studio" : "/ai";
  const [ready, setReady] = useState(false);
  const [disabled, setDisabled] = useState(false);
  const [message, setMessage] = useState("Checking ComfyUI…");
  const [prompt, setPrompt] = useState("");
  const [whole, setWhole] = useState(cloud && !canvas.getObjects().length);
  const [seed, setSeed] = useState(randomSeed);
  const [strength, setStrength] = useState(100);
  const [preview, setPreview] = useState<Preview>();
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
    setRunning(true); setSeconds(0); setMessage(""); setPreview(undefined);
    try {
      canvas.discardActiveObject();
      const source = snapshot(canvas,format);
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
      const patch = new Image();
      patch.src = layer.canvas.toDataURL();
      await patch.decode();
      if (cloud) setMessage("Rendered "+rw+" × "+rh+" in "+response.headers.get("X-Render-Seconds")+"s including startup.");
      setPreview({source,patch,result:base.canvas.toDataURL(),name:"AI · "+prompt.trim().slice(0,40),masked:!whole});
    } catch(error) {
      setMessage(controller.signal.aborted ? "Stopped waiting. Rendering may continue." :
        error instanceof Error ? error.message : "Generation failed.");
    } finally { setRunning(false); }
  }
  if (disabled) return <section className="st-ai"><h3>AI Studio</h3><small>Cloud rendering is disabled. Editing and Full HD exports are available.</small></section>;
  return <section className="st-ai">
    <h3>AI Studio · {cloud?"Modal L4":"This Mac"}</h3>
    <small>{ready ? (cloud ? "SDXL · On demand" : "● ComfyUI connected") : message}</small>
    {!ready && <button onClick={check}>Reconnect</button>}
    {ready && <>
      <select aria-label="AI mode" disabled={running} value={whole?"full":"mask"} onChange={e=>{ setWhole(e.target.value==="full"); setPreview(undefined); }}>
        <option value="mask">Inpaint selection</option><option value="full">Generate image</option>
      </select>
      {cloud && <small>{whole ? "Native "+formats[format].join(" × ")+" · Prompt only" : "Sends prompt, selected artwork and mask to Modal."} Uses GPU credits.</small>}
      {!whole && <button onClick={paint}>{hasMask?"Edit mask":"Paint a mask"}</button>}
      <textarea aria-label="AI prompt" placeholder={whole?"Describe your image…":"Describe the replacement…"} rows={4} maxLength={800}
        value={prompt} disabled={running} onChange={e=>setPrompt(e.target.value)}/>
      <details><summary>Generation settings</summary>
        {!whole && <label>Strength · {strength}%<input type="range" min="10" max="100" value={strength} disabled={running} onChange={e=>setStrength(+e.target.value)}/></label>}
        <label>Seed<input inputMode="numeric" value={seed} disabled={running} onChange={e=>{ if (/^\d{0,9}$/.test(e.target.value)) setSeed(e.target.value); }}/></label>
        <button disabled={running} onClick={()=>setSeed(randomSeed())}>Randomize seed</button>
      </details>
      {running ? <><small role="status">Generating · {seconds}s</small><button onClick={()=>request.current?.abort()}>Stop waiting</button></> :
        <button className="st-primary" disabled={!prompt.trim() || !seed || (!whole && !hasMask)} onClick={generate}>Generate</button>}
      {message && <small role="status">{message}</small>}
      {preview && <div className="st-ai-preview">
        <img src={preview.result} alt="AI preview"/>
        <div className="st-row">
          <button onClick={()=>setPreview(undefined)}>Discard</button>
          <button className="st-primary" onClick={()=>{
            if(snapshot(canvas,format)!==preview.source) setMessage("Canvas changed. Generate again for your current edits.");
            else apply(preview.patch,preview.name,preview.masked);
            setPreview(undefined);
          }}>Apply as layer</button>
        </div>
      </div>}
    </>}
  </section>;
}
