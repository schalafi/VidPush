import type LocalAI from "./LocalAI";
import { DraftConflict, openDraft, type Draft } from "./drafts";
import { useEffect, useRef, useState } from "react";
import type * as F from "./vendor/fabric";
import type { StudioProps } from "./Launch";
import { extras, loadFabric, output, raster, resize, snapshot, type Layer } from "./engine";
import { formats, History, library, snap, type Format, type Project } from "./projects";
import license from "./vendor/LICENSE?raw";
import "./studio.css";

const fonts = ["Impact", "Arial", "Arial Black", "Helvetica", "Georgia", "Verdana", "Courier New"];
const tools = ["Select", "Pan", "Draw", "Mask"] as const;
const presets = [
  { label: "Gaming", fill: "#ffe441", stroke: "#100d18", strokeWidth: 14, fontFamily: "Impact" },
  { label: "Clean", fill: "#ffffff", stroke: "#000000", strokeWidth: 0, fontFamily: "Arial" },
  { label: "Ice", fill: "#92f3ff", stroke: "#1d235a", strokeWidth: 10, fontFamily: "Arial Black" },
];
const shadow = { color: "rgba(0,0,0,.75)", blur: 15, offsetX: 6, offsetY: 8 };
const failure = (e: unknown) => e instanceof Error ? e.message : "Operation failed.";

function Slider({ label, value, change, min = 0, max = 100 }: {
  label: string; value: number; min?: number; max?: number; change: (n: number) => void;
}) {
  return <label className="st-slider">{label}<output>{Math.round(value)}</output>
    <input type="range" min={min} max={max} value={value} onChange={e => change(+e.target.value)} />
  </label>;
}

export default function Studio({ owner, video, start, image, apply, close, draftId, ai: AI, cloud = false }: StudioProps & { cloud?: boolean; ai?: typeof LocalAI; draftId?: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  const history = useRef(new History()).current;
  const [editor, setEditor] = useState<{ c: F.Canvas; f: typeof F }>();
  const [title, setTitle] = useState(video?.name.replace(/\.[^.]+$/, "") || "Untitled");
  const [projects, setProjects] = useState<Project[]>([]);
  const [format, setFormat] = useState<Format>(cloud ? "Full HD" : "Landscape");
  const [size, setSize] = useState([800, 500]);
  const [zoom, setZoom] = useState(1);
  const [tool, setTool] = useState<typeof tools[number]>("Select");
  const [brush, setBrush] = useState(36);
  const [ink, setInk] = useState("#69e6ff");
  const [align, setAlign] = useState(true);
  const [guides, setGuides] = useState<number[]>([]);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [clip, setClip] = useState(video);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [extraFonts, setExtraFonts] = useState<string[]>([]);
  const [, redraw] = useState(0);
  const refresh = () => redraw(i => i + 1);
  const saved = useRef("");
  const draft = useRef<Awaited<ReturnType<typeof openDraft>>>();
  const [autosave, setAutosave] = useState("");
  const pending = useRef<Promise<void>>();
  const draftError = useRef(false);
  const lastDraft = useRef<Omit<Draft, "revision">>();
  const [width, height] = formats[format];
  const scale = Math.min(size[0] / width, size[1] / height) * zoom;

  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    let disposed = false;
    let instance: F.Canvas | undefined;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize([Math.max(1,width - 52), Math.max(1,height - 52)]);
    });
    observer.observe(stage.current!);
    library(owner).then(setProjects).catch(() => setStatus("Browser storage unavailable. Download your work before closing."));
    loadFabric().then(async f => {
      if (disposed) return;
      const store = draftId ? await openDraft(owner, draftId).catch(() => {
        setAutosave("Autosave unavailable");
        return undefined;
      }) : undefined;
      if (disposed) { store?.close(); return; }
      draft.current = store;
      const previous = store?.initial;
      const initial = !previous && image && await raster(image).catch(() => null);
      if (disposed) return;
      const c = instance = new f.Canvas(canvas.current!, {
        backgroundColor: "#222838", preserveObjectStacking: true,
        enableRetinaScaling: false, selectionColor: "rgba(110,231,255,.12)",
      });
      // A modal dialog makes body siblings inert, including Fabric's default text input.
      c.on("object:added", ({target}) => {
        if (target?.type === "i-text") Object.assign(target, { hiddenTextareaContainer: modal });
      });
      let mode: Format = format;
      if (previous) {
        const data = JSON.parse(previous.state);
        await new Promise<void>(resolve => c.loadFromJSON(data.canvas, () => resolve()));
        if (disposed) return;
        mode = data.format;
        setFormat(mode);
        setTitle(previous.title);
        setZoom(previous.zoom);
        setAlign(previous.align);
        setStatus("Restored your browser draft." + (draftId !== "dashboard" && !video ? " Reopen the source video to capture more frames." : ""));
      } else if (initial) {
        const ratio = Math.min(width / initial.width, height / initial.height);
        c.add(new f.Image(initial, { left: (width - initial.width * ratio)/2, top: (height - initial.height * ratio)/2 }).scale(ratio));
      } else if (image) setStatus("Could not read this thumbnail. Import a JPEG, PNG or WebP.");
      saved.current = snapshot(c, mode);
      if (previous) lastDraft.current = { ...previous, state: saved.current };
      history.push(saved.current);
      setEditor({ c, f });
    }).catch(e => setStatus(failure(e)));
    return () => { disposed = true; observer.disconnect(); draft.current?.close(); instance?.dispose(); modal.close(); };
  }, []);

  useEffect(() => {
    if (!clip || !editor || !player.current) return;
    const url = URL.createObjectURL(clip);
    player.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [clip, editor]);

  const { c, f } = editor ?? {};
  const active = c?.getActiveObject() as Layer | undefined;
  const layers: Layer[] = c?.getObjects() ?? [];
  const selection = active?.type === "activeSelection";
  const label = active as F.IText | undefined;
  const isText = active?.type === "i-text";
  const photo = active as F.Image | undefined;
  const dirty = () => !!c && snapshot(c, format) !== saved.current;
  const proceed = () => !dirty() || confirm("Discard unsaved edits?");
  // Only save committed canvas states. A render during JSON restoration must
  // never replace a draft with a half-loaded canvas.
  const state = history.states[history.index];
  useEffect(() => {
    const store = draft.current;
    if (!store || !state || busy || !c) return;
    const last = lastDraft.current;
    if (last && last.state === state && last.title === title && last.zoom === zoom && last.align === align) {
      if (!pending.current) setAutosave("Saved locally");
      return;
    }
    lastDraft.current = { title, state, zoom, align };
    setAutosave("Saving…");
    const write = store.write({ title, state, zoom, align }).then(() => {
      if (pending.current !== write) return;
      draftError.current = false;
      setAutosave("Saved locally");
    }).catch(error => {
      if (pending.current !== write) return;
      draftError.current = true;
      lastDraft.current = undefined;
      setAutosave("Draft not saved");
      setStatus(error instanceof DraftConflict ? error.message : "Autosave failed. Save a project or download your image.");
    });
    pending.current = write;
  }, [state, title, zoom, align, busy, c]);

  useEffect(() => {
    if (autosave !== "Saving…" && !draftError.current) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [autosave]);

  const exit = async () => {
    if (busy) return;
    await pending.current;
    if ((draft.current && !draftError.current) || proceed()) close();
  };
  const commit = (mode = format) => {
    if (!c) return;
    c.requestRenderAll();
    history.push(snapshot(c, mode));
    refresh();
  };
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setStatus("");
    try { await action(); } catch (e) { setStatus(failure(e)); } finally { setBusy(false); }
  }

  useEffect(() => {
    if (!c) return;
    resize(c, format, scale);
  }, [c, format, scale]);

  useEffect(() => {
    if (!c) return;
    const drawing = tool === "Draw" || tool === "Mask";
    c.isDrawingMode = drawing;
    c.freeDrawingBrush.width = brush;
    c.freeDrawingBrush.color = tool === "Mask" ? "#ff4081" : ink;
    if (drawing) c.discardActiveObject().requestRenderAll();
    const path = (e: F.IEvent & { path?: Layer }) => {
      if (tool === "Mask" && e.path) {
        e.path.mask = true;
        e.path.set("opacity", .55);
      }
      commit();
    };
    const moving = ({ target, e }: F.IEvent) => {
      if (!align || !target || (e as MouseEvent).altKey) { setGuides([]); return; }
      const box = target.getBoundingRect(true, true);
      const x = snap(box.left, box.width, width, 6 / scale);
      const y = snap(box.top, box.height, height, 6 / scale);
      target.set({ left: target.left! + (x?.offset ?? 0), top: target.top! + (y?.offset ?? 0) });
      setGuides([x?.guide ?? -1, y?.guide ?? -1]);
    };
    const handlers = {
      "selection:created": refresh, "selection:updated": refresh, "selection:cleared": refresh,
      "object:modified": () => commit(), "text:changed": () => commit(), "text:editing:exited": () => commit(),
      "path:created": path, "object:moving": moving, "mouse:up": () => setGuides([]),
    };
    for (const [event, handler] of Object.entries(handlers)) c.on(event, handler);
    return () => { c.off(handlers); };
  }, [c, scale, format, tool, brush, ink, align]);

  function restore(state: string, project?: Project) {
    if (!c) return;
    const data = JSON.parse(state);
    void run(async () => {
      c.discardActiveObject();
      await new Promise<void>(resolve => c.loadFromJSON(data.canvas, () => resolve()));
      setTool("Select");
      setFormat(data.format);
      if (project) {
        setTitle(project.title + (project.template ? " copy" : ""));
        saved.current = project.template ? "" : snapshot(c, data.format);
        history.states = [];
        history.index = -1;
        history.push(snapshot(c, data.format));
      }
      c.requestRenderAll();
    });
  }
  function undo(delta: number) {
    const index = history.index + delta;
    if (history.states[index]) {
      history.index = index;
      restore(history.states[index]);
    }
  }
  function remove() {
    if (!c) return;
    const objects = c.getActiveObjects();
    c.discardActiveObject();
    objects.forEach(o => c.remove(o));
    commit();
  }
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (busy || label?.isEditing || (e.target as HTMLElement).matches("input,select,textarea")) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        undo(e.shiftKey ? 1 : -1);
      } else if (["Delete","Backspace"].includes(e.key)) { e.preventDefault(); remove(); }
    }
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  });

  function save(template: boolean) {
    if (!c || !title.trim()) return;
    const name = title.trim();
    if (projects.some(p => p.title === name) && !confirm("Replace “" + name + "” in this browser?")) return;
    c.discardActiveObject().requestRenderAll();
    const state = snapshot(c, format);
    void run(async () => {
      setProjects(await library(owner, { title: name, template, owner, state }));
      saved.current = state;
      setStatus("Saved in this browser.");
    });
  }
  function add(o: F.Object) {
    if (!c) return;
    setTool("Select");
    c.discardActiveObject(); c.add(o); c.centerObject(o); c.setActiveObject(o);
    commit();
  }
  function insert(source: File | HTMLVideoElement) {
    if (!f) return;
    void run(async () => {
      const img = await raster(source);
      const layer: Layer = new f.Image(img).scale(Math.min(width/img.width, height/img.height));
      layer.name = source instanceof File ? source.name : "Frame " + source.currentTime.toFixed(1) + "s";
      add(layer);
    });
  }
  function change(fields: F.ITextOptions) {
    active?.set(fields);
    active?.setCoords();
    commit();
  }
  function adjust(name: string, value: number) {
    if (!photo || !active || !f) return;
    const values = active.adjustments = { ...active.adjustments, [name]: value };
    const filters = f.Image.filters;
    photo.filters = [
      new filters.Brightness({brightness: (values.Brightness || 0)/100}),
      new filters.Contrast({contrast: (values.Contrast || 0)/100}),
      new filters.Saturation({saturation: (values.Saturation || 0)/100}),
      new filters.Blur({blur: (values.Blur || 0)/100}),
    ];
    photo.applyFilters();
    commit();
  }
  function download(kind: "jpeg" | "png" | "mask", attach = false) {
    if (!c) return;
    void run(async () => {
      const file = await output(c, kind, title);
      if (attach && apply) {
        await apply(file);
        setStatus("Attached to the video. Save to keep editable layers.");
        return;
      }
      const link = document.createElement("a");
      link.href = URL.createObjectURL(file);
      link.download = file.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    });
  }

  return <dialog className="studio" ref={dialog} aria-label="Thumbnail Studio" onCancel={e => { e.preventDefault(); exit(); }}>
    <header>
      <strong>Thumbnail Studio</strong>
      <input aria-label="Project name" value={title} onChange={e => setTitle(e.target.value)} />
      <button disabled={!c || busy || !title.trim()} onClick={() => save(false)}>Save</button>
      <small role="status">{autosave}</small>
      <span className="st-space" />
      <button disabled={!c || busy} onClick={() => download("png")}>PNG</button>
      <button disabled={!c || busy} onClick={() => download("jpeg")}>JPEG</button>
      {apply && <button className="st-primary" disabled={!c || busy} onClick={() => download("jpeg", true)}>Use thumbnail</button>}
      <button aria-label="Close Studio" onClick={() => void exit()}>✕</button>
    </header>
    <div className="st-body" ref={el => { if (el) el.inert = busy; }}>
      <aside>
        {c && f && <>
          <h3>Insert</h3>
          <div className="st-row">
            <label className="st-button">+ Image<input hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={e => {
              const file = e.target.files?.[0]; if (file) insert(file); e.target.value = "";
            }}/></label>
            <button onClick={() => add(new f.IText("YOUR TITLE", { ...presets[0], fontSize: width / 9, fontWeight: "bold", paintFirst: "stroke" }))}>+ Text</button>
            <button onClick={() => add(new f.Rect({ width: width * .35, height: height * .2, fill: ink }))}>Rectangle</button>
            <button onClick={() => add(new f.Circle({ radius: width * .09, fill: ink }))}>Circle</button>
          </div>
          {AI && <AI key={owner} owner={owner} cloud={cloud} canvas={c} format={format} paint={()=>setTool("Mask")} apply={(img,name,masked)=>{
            if (masked) layers.filter(o=>o.mask && o.visible).forEach(o=>o.set("visible",false));
            const layer: Layer = new f.Image(img).scale(1);
            layer.name = name;
            add(layer);
          }} />}
          <h3>Video frames</h3>
          {clip && <>
            <video ref={player} muted playsInline preload="auto" onLoadedMetadata={e => {
              setDuration(e.currentTarget.duration);
              e.currentTarget.currentTime = clip === video ? start || 0 : 0;
            }} onSeeked={e => setTime(e.currentTarget.currentTime)} onError={() => setStatus("Unable to decode this video.")}/>
            <input aria-label="Frame time" type="range" min={0} max={duration || 0} step={.04} value={time} onChange={e => {
              setTime(+e.target.value); player.current!.currentTime = +e.target.value;
            }} />
            <button onClick={() => {
              const v = player.current!;
              if (v.seeking || v.readyState < 2) setStatus("Wait for the frame to load.");
              else insert(v);
            }}>+ Frame at {time.toFixed(2)}s</button>
          </>}
          <label className="st-button">{clip ? "Change video" : "Choose video"}<input hidden type="file" accept="video/*" onChange={e => {
            if (e.target.files?.[0]) { setClip(e.target.files[0]); setTime(0); setDuration(0); }
          }} /></label>
          <h3>Canvas</h3>
          <select aria-label="Format" value={format} onChange={e => {
            const mode = e.target.value as Format;
            if ((mode==="Full HD" && format==="Landscape") || (mode==="Landscape" && format==="Full HD")) {
              c.discardActiveObject();
              const ratio = formats[mode][0]/width;
              for (const o of c.getObjects()) {
                o.set({left:o.left!*ratio,top:o.top!*ratio,scaleX:o.scaleX!*ratio,scaleY:o.scaleY!*ratio});
                o.setCoords();
              }
            }
            setFormat(mode); setZoom(1); commit(mode);
          }}>{Object.keys(formats).filter(k=>cloud || k!=="Full HD").map(k => <option key={k} value={k}>{k} · {formats[k as Format].join(" × ")}</option>)}</select>
          <label>Background <input type="color" value={String(c.backgroundColor)} onChange={e => { c.backgroundColor = e.target.value; commit(); }}/></label>
          <label><input type="checkbox" checked={align} onChange={e => setAlign(e.target.checked)} /> Snap to canvas</label>
          <button onClick={() => { if (proceed()) {
            c.clear(); c.backgroundColor = "#222838"; setTitle("Untitled"); setTool("Select");
            history.states = []; history.index = -1; saved.current = snapshot(c, format); commit();
          } }}>New blank canvas</button>
          <h3>Projects &amp; templates</h3>
          <small>Stored in this browser only</small>
          <button disabled={!title.trim()} onClick={() => save(true)}>Save as template</button>
          {projects.map(p => <div className="st-row" key={p.title}>
            <button className="st-name" title={p.title} onClick={() => { if (proceed()) restore(p.state, p); }}>{p.template ? "☆ " : ""}{p.title}</button>
            <button aria-label={"Delete " + p.title} onClick={() => {
              if (confirm("Delete “" + p.title + "” from this browser?")) void run(async () => setProjects(await library(owner, undefined, p.title)));
            }}>×</button>
          </div>)}
          <details><summary>Fabric.js · MIT license</summary><small>{license}</small></details>
        </>}
      </aside>
      <main>
        <nav>
          <button disabled={history.index < 1} onClick={() => undo(-1)}>Undo</button>
          <button disabled={history.index >= history.states.length - 1} onClick={() => undo(1)}>Redo</button>
          {tools.map(t => <button key={t} aria-pressed={tool === t} onClick={() => setTool(t)}>{t}</button>)}
        </nav>
        <div className="st-stage" ref={stage} data-tool={tool}
          onPointerDown={e => { if (tool === "Pan") e.currentTarget.setPointerCapture(e.pointerId); }}
          onPointerMove={e => { if (tool === "Pan" && e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.scrollBy(-e.movementX,-e.movementY); }}
          onDragOver={e => e.preventDefault()} onDrop={e => {
            e.preventDefault(); const file = e.dataTransfer.files[0]; if (file?.type.startsWith("image/")) insert(file);
          }}>
          <div className="st-art" style={{width: width*scale, height: height*scale}}>
            <canvas ref={canvas}/>
            {guides[0] >= 0 && <i style={{left: guides[0]*scale, height: "100%", width: 1}} />}
            {guides[1] >= 0 && <i style={{top: guides[1]*scale, width: "100%", height: 1}} />}
          </div>
        </div>
        <footer>
          <small>{width} × {height}</small><span className="st-space" />
          <button onClick={() => setZoom(Math.max(.25,zoom-.25))}>−</button>
          <button onClick={() => setZoom(1)}>Fit · {Math.round(zoom*100)}%</button>
          <button onClick={() => setZoom(Math.min(4,zoom+.25))}>+</button>
        </footer>
      </main>
      <aside>
        {c && f && <>
          {(tool === "Draw" || tool === "Mask") && <>
            <h3>{tool} brush</h3>
            <Slider label="Size" min={1} max={240} value={brush} change={setBrush} />
            {tool === "Draw" ? <label>Ink <input type="color" value={ink} onChange={e => setInk(e.target.value)}/></label>
              : <small>Pink strokes mark the area to edit. They stay out of image exports.</small>}
          </>}
          {layers.some(o => o.mask) && <button onClick={() => download("mask")}>Download mask</button>}
          <h3>Layers · {layers.length}</h3>
          {!layers.length && <small>Drop an image on the canvas or insert a layer.</small>}
          <div className="st-layers">
            {layers.map((o,i) => <div key={i} className="st-row">
              <button className="st-name" disabled={!o.selectable || !o.visible} aria-pressed={c.getActiveObjects().includes(o)} onClick={() => {
                setTool("Select"); c.discardActiveObject().setActiveObject(o).requestRenderAll(); refresh();
              }}>{o.mask ? "Mask" : o.name || (o as F.IText).text || o.type}</button>
              <button onClick={() => { c.discardActiveObject(); o.set("visible", !o.visible); commit(); }}>{o.visible ? "Hide" : "Show"}</button>
              <button onClick={() => { c.discardActiveObject(); o.set({selectable: !o.selectable, evented: !o.selectable}); commit(); }}>{o.selectable ? "Lock" : "Unlock"}</button>
            </div>).reverse()}
          </div>
          {active ? <>
            <div className="st-row">
              {!selection && <>
                <button onClick={() => { c.bringForward(active); commit(); }}>Raise</button>
                <button onClick={() => { c.sendBackwards(active); commit(); }}>Lower</button>
                <button onClick={() => active.clone((clone: Layer) => {
                  clone.set({ left: active.left!+24, top: active.top!+24 });
                  c.add(clone); c.setActiveObject(clone); commit();
                }, extras)}>Duplicate</button>
              </>}
              {selection && !c.getActiveObjects().some((o:Layer) => o.mask) &&
                <button onClick={() => { (active as F.ActiveSelection).toGroup(); commit(); }}>Group</button>}
              {active.type === "group" && <button onClick={() => { (active as F.Group).toActiveSelection(); commit(); }}>Ungroup</button>}
              <button className="st-danger" onClick={remove}>Delete</button>
            </div>
            {!selection && <>
              <h3>Properties</h3>
              <Slider label="Opacity" value={100*active.opacity!} change={n => change({opacity: n/100})} />
              {!active.mask && <label><input type="checkbox" checked={!!active.shadow} onChange={e => change({shadow: e.target.checked ? new f.Shadow(shadow) : undefined})}/> Drop shadow</label>}
              {(isText || ["rect","circle"].includes(active.type!)) && <>
                <label>Fill <input type="color" value={String(active.fill)} onChange={e => change({fill:e.target.value})}/></label>
                <label>Outline <input type="color" value={String(active.stroke || "#000000")} onChange={e => change({stroke:e.target.value})}/></label>
                <Slider label="Outline width" value={active.strokeWidth!} max={40} change={n => change({strokeWidth:n})}/>
              </>}
              {isText && label && <>
                <label>Text<textarea aria-label="Layer text" value={label.text} onChange={e => {
                  label.set("text", e.target.value);
                  label.setCoords();
                  commit();
                }}/></label>
                <div className="st-row">{presets.map(({label:name,...style}) => <button key={name} onClick={() => change(style)}>{name}</button>)}</div>
                <select aria-label="Font" value={label.fontFamily} onChange={e => change({fontFamily:e.target.value})}>
                  {[...new Set([...fonts,...extraFonts,label.fontFamily!])].map(font => <option key={font}>{font}</option>)}
                </select>
                <button onClick={() => {
                  const font = prompt("Installed font family")?.trim();
                  if (font) { setExtraFonts(old => [...new Set([...old,font])]); change({fontFamily:font}); }
                }}>Use installed font</button>
                <div className="st-row">
                  <button aria-pressed={label.fontWeight === "bold"} onClick={() => change({fontWeight:label.fontWeight === "bold" ? "normal":"bold"})}>Bold</button>
                  <button aria-pressed={label.fontStyle === "italic"} onClick={() => change({fontStyle:label.fontStyle === "italic" ? "normal":"italic"})}>Italic</button>
                </div>
                <Slider label="Font size" min={10} max={320} value={label.fontSize!} change={n => change({fontSize:n})}/>
                <Slider label="Spacing" min={-100} max={400} value={label.charSpacing!} change={n => change({charSpacing:n})}/>
              </>}
              {active.type === "image" && photo && <>
                <div className="st-row">
                  {["Fit","Fill"].map(mode => <button key={mode} onClick={() => {
                    active.scale((mode === "Fit" ? Math.min : Math.max)(width/active.width!,height/active.height!));
                    c.centerObject(active); commit();
                  }}>{mode}</button>)}
                </div>
                <h3>Crop</h3>
                {(["X","Y"] as const).map(axis => {
                  const x = axis === "X";
                  const full = photo.getOriginalSize()[x ? "width":"height"];
                  const dimension = x ? "width":"height";
                  const key = x ? "cropX":"cropY";
                  const start = photo[key] || 0;
                  const end = full - start - photo[dimension]!;
                  return <div key={axis}>
                    <Slider label={x ? "Left":"Top"} value={start} max={full-end-1} change={n => change({[key]:n,[dimension]:full-end-n})}/>
                    <Slider label={x ? "Right":"Bottom"} value={end} max={full-start-1} change={n => change({[dimension]:full-start-n})}/>
                  </div>;
                })}
                <h3>Adjust</h3>
                {["Brightness","Contrast","Saturation","Blur"].map(name =>
                  <Slider key={name} label={name} min={name === "Blur" ? 0 : -100} value={active.adjustments?.[name] || 0} change={n => adjust(name,n)}/>)}
              </>}
            </>}
          </> : <small>Shift-click layers on the canvas to select several. Hold Alt to move freely.</small>}
        </>}
      </aside>
    </div>
    {(status || busy) && <div className="st-status" role="status">{busy ? "Working…" : status} {!busy && <button onClick={() => setStatus("")}>×</button>}</div>}
  </dialog>;
}
