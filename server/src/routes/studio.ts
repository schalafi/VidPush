import { randomUUID } from "node:crypto";
import { Router } from "express";
import multer from "multer";
import { getSessionIdentity } from "../middleware/apiAuth.js";
import { studioJob } from "../studioJob.js";

const router = Router();
const port = process.env.STUDIO_BRIDGE_PORT;
const token = process.env.STUDIO_BRIDGE_TOKEN;
const upload = multer({ limits:{fileSize:12*1024*1024,files:2,fields:6,fieldSize:4096} })
  .fields([{name:"artwork",maxCount:1},{name:"mask",maxCount:1}]);

type Result = {owner:string; png?:Buffer; error?:string; seconds?:string};
const jobs = new Map<string,Result>();
let busy = false;

// The Modal web service has one container. Keep results only during the
// browser handoff. Never expose Modal function IDs or forward user workflows.
router.get("/status",(_req,res)=>{ res.json({ready:Boolean(port && token)}); });

router.post("/generate",(req,res)=>{
  const owner = getSessionIdentity(req)?.sub;
  if (!owner || !port || !token) { res.status(503).json({error:"Cloud rendering unavailable."}); return; }
  if (busy) { res.status(409).json({error:"A render is already running. Wait for it to finish."}); return; }
  busy = true;
  upload(req,res,async error=>{
    let id = "";
    try {
      if(error) throw error;
      const files=req.files as Record<string,Express.Multer.File[]> | undefined;
      const job=studioJob(req.body || {},{artwork:files?.artwork?.[0].buffer,mask:files?.mask?.[0].buffer});
      id=randomUUID();
      const result:Result={owner};
      jobs.set(id,result);
      res.status(202).json({id});
      const response=await fetch("http://127.0.0.1:"+port+"/render",{
        method:"POST",redirect:"error",signal:AbortSignal.timeout(420000),
        headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},
        body:JSON.stringify(job),
      });
      if(!response.ok) throw Error("Render failed");
      result.seconds=response.headers.get("X-Render-Seconds") ?? "";
      result.png=Buffer.from(await response.arrayBuffer());
    } catch {
      if (!id) res.status(400).json({error:"Invalid AI request. Check the prompt, images and settings."});
      else jobs.get(id)!.error="Cloud render failed. Check the studio_render logs in Modal.";
    } finally {
      busy=false;
      if(id) setTimeout(()=>jobs.delete(id),180000).unref();
    }
  });
});

router.get("/result/:id",(req,res)=>{
  const job=jobs.get(req.params.id);
  if(!job || job.owner!==getSessionIdentity(req)?.sub) {
    res.status(404).json({error:"Preview expired or unavailable."}); return;
  }
  if(job.error) { res.status(502).json({error:job.error}); return; }
  if(!job.png) { res.status(202).json({running:true}); return; }
  res.set("X-Render-Seconds",job.seconds || "").type("png").send(job.png);
});

export default router;
