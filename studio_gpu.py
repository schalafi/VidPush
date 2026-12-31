"""Private, fixed ComfyUI workflow. No web listener, custom nodes or account secrets."""
import base64
from functools import lru_cache
import io
import time

SIZES = {(1920, 1080), (1280, 720), (1080, 1920), (1080, 1080)}
CHECKPOINT = "sd_xl_base_1.0.safetensors"


def validate(job):
    if (job["width"], job["height"]) not in SIZES:
        raise ValueError("Invalid output dimensions")
    if not isinstance(job["prompt"], str) or not 1 <= len(job["prompt"].strip()) <= 800:
        raise ValueError("Invalid prompt")
    if type(job["seed"]) is not int or not 0 <= job["seed"] < 10**9:
        raise ValueError("Invalid seed")
    if type(job["strength"]) is not int or not 1 <= job["strength"] <= 100:
        raise ValueError("Invalid strength")
    if job["mode"] not in ("generate", "inpaint"):
        raise ValueError("Invalid mode")


@lru_cache(maxsize=1)
def load():
    import sys
    sys.path.insert(0, "/opt/ComfyUI")
    import nodes
    return nodes, nodes.CheckpointLoaderSimple().load_checkpoint(CHECKPOINT)


def render(job):
    validate(job)
    import numpy as np
    import torch
    from PIL import Image

    started = time.monotonic()
    w, h = job["width"], job["height"]

    def read(key, mode):
        data = base64.b64decode(job[key], validate=True)
        with Image.open(io.BytesIO(data), formats=["PNG"]) as image:
            if image.size != (w, h):
                raise ValueError("Wrong input dimensions")
            return torch.from_numpy(np.array(image.convert(mode), dtype=np.float32) / 255)[None]

    with torch.inference_mode():
        nodes, (model, clip, vae) = load()
        encode = nodes.CLIPTextEncode().encode
        positive = encode(clip, job["prompt"])[0]
        negative = encode(clip, "blurry, duplicate objects, watermark, text, low quality")[0]
        strength = 1.0
        if job["mode"] == "generate":
            # 1920x1080 -> 240x135 latent. No image resizing or second pass.
            latent = nodes.EmptyLatentImage().generate(w, h, 1)[0]
        else:
            pixels, mask = read("artwork", "RGB"), read("mask", "L")
            if not torch.any(mask > 0.5):
                raise ValueError("Empty mask")
            strength = job["strength"] / 100
            # Retain source detail for low-strength edits.
            latent = nodes.VAEEncode().encode(vae, pixels)[0]
            latent["noise_mask"] = mask
        samples = nodes.KSampler().sample(
            model, job["seed"], 28, 6.5, "dpmpp_2m", "karras",
            positive, negative, latent, denoise=strength,
        )[0]
        pixels = nodes.VAEDecodeTiled().decode(vae, samples, 512, 64)[0][0]
        if tuple(pixels.shape[:2]) != (h, w) or not torch.isfinite(pixels).all():
            raise ValueError("Invalid decoded image")
        rgb = (pixels.clamp(0, 1) * 255).round().byte().cpu().numpy()
        if rgb.max() == rgb.min():
            raise ValueError("Empty output")
        out = io.BytesIO()
        Image.fromarray(rgb).save(out, format="PNG")
    print(f"SDXL {job['mode']} {w}x{h} in {time.monotonic()-started:.2f}s")
    return out.getvalue()
