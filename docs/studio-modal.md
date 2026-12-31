# Hosted Thumbnail Studio

Open /studio after signing in. A fresh project starts at Full HD (1920 × 1080). Existing drafts keep their original size. Changing between Landscape and Full HD scales layer positions and sizes. Switching formats does not recover details from an existing 720p image. Generate a fresh layer for native detail.

- Choose Generate image to send just the prompt, seed and dimensions. SDXL samples a 240 × 135 latent for Full HD and decodes it directly to 1920 × 1080. Tiled decoding reduces memory pressure. No super-resolution step runs.
- Inpaint selection sends a PNG of the rendered artwork and a black-and-white mask, cropped together for localized edits. Small selections use a 1080 × 1080 working square. The browser blends the result back into the original and clips the layer to the painted region.
- Apply as layer keeps the original editable layers. Close keeps the generation in the gallery. Remove from gallery deletes its local copy and leaves applied layers intact. Stop waiting does not cancel charges for work already queued. Save the project or export the image before clearing browser data.

## Operations

Modal requires a payment method for GPU deployments even when credits are available. Until the workspace is eligible, keep `STUDIO_GPU_ENABLED = False` in `modal_app.py`. Studio can still edit and export Full HD images. To enable AI, set the flag to True and deploy through main. Check /api/studio/status while signed in, then verify one authorized render. The status route itself uses no GPU.

The signed-in Node API validates the origin, dimensions, seed and upload limits. It queues one render at a time through a loopback bridge in the existing Modal web container. The bridge calls the private studio_render function. Its GPU image includes pinned ComfyUI core and the SHA-256 verified Stability AI SDXL 1.0 base checkpoint under the CreativeML Open RAIL++-M license. See [model card and license](https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0). No user workflows, publishing credentials or shared data Volume are mounted on the worker.

The web process holds job state and previews in memory until three minutes after completion. A web restart can lose a preview. Modal processes inputs and outputs under the workspace's retention settings. Prompt history is not written to the VidPush database. The single-container web limit is required for this first version.

Inspect **Modal → vidpush → studio_render** for calls, GPU runtime and failures. GPU settings are one L4, zero minimum containers, ten-second scale-down window and 300-second execution timeout. Status checks and project editing never invoke the GPU. Startup, idle time, CPU and memory can add cost. For cost accounting use Modal Usage, not preview latency.

Run the client and server test suites and build before deploying. To smoke-test, generate one synthetic landscape from a new Full HD project. Check preview dimensions, apply, export PNG and verify its pixel size. Do not retry automatically.

## Local generation gallery

Studio saves each completed image, thumbnail, prompt, seed, format and any inpainting patch, strength and source canvas snapshot in IndexedDB. The gallery spans projects in the same Studio account and browser profile on this site. The Mac launcher and hosted Studio have separate galleries. Opening a preview reads the full image locally without running the model. An edit requires the original artwork and mask to apply as a layer.

Clearing site data, browser eviction or ending private browsing can remove local copies. Download important images as PNGs. If a write fails, the card shows Unsaved and remains available only until you refresh or close Studio.
