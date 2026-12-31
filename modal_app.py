"""Deploy with: modal deploy modal_app.py (see docs/modal.md)."""

from pathlib import Path
import os
import subprocess

import modal

ROOT = Path(__file__).resolve().parent
app = modal.App("vidpush")
data = modal.Volume.from_name("vidpush-data", create_if_missing=True)

# Explicit source allowlist: never send local secrets, tokens, or videos.
image = (
    modal.Image.from_registry("node:22-bookworm-slim", add_python="3.12")
    .apt_install("build-essential")
    .workdir("/app")
    .add_local_file(ROOT / "package.json", "/app/package.json", copy=True)
    .add_local_file(ROOT / "package-lock.json", "/app/package-lock.json", copy=True)
    .add_local_file(ROOT / "client/package.json", "/app/client/package.json", copy=True)
    .add_local_file(ROOT / "server/package.json", "/app/server/package.json", copy=True)
    .run_commands("npm ci")
    .add_local_dir(ROOT / "client/src", "/app/client/src", copy=True)
    .add_local_dir(ROOT / "server/src", "/app/server/src", copy=True)
)
for filename in ("client/index.html", "client/vite.config.ts", "client/tsconfig.json",
                 "client/tsconfig.node.json", "server/tsconfig.json"):
    image = image.add_local_file(ROOT / filename, f"/app/{filename}", copy=True)
image = image.run_commands("npm run build").env({
    "NODE_ENV": "production",
    "PORT": "3000",
    "COOKIE_SECURE": "true",
    "APP_AUTH_PROVIDER": "google",
    "DATA_DIR": "/data",
})


# Package the verified checkpoint once in the GPU image. No model downloads
# or GPU work on dashboard loads, clock ticks or editor status checks.
gpu_image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("git", "curl", "libgl1", "libglib2.0-0")
    .run_commands(
        "git clone --depth 1 --branch v0.3.59 https://github.com/Comfy-Org/ComfyUI.git /opt/ComfyUI",
        "pip install torch==2.7.1 torchvision==0.22.1 torchaudio==2.7.1 --index-url https://download.pytorch.org/whl/cu128",
        "pip install -r /opt/ComfyUI/requirements.txt transformers==4.55.4 huggingface-hub==0.34.4 numpy==2.2.6",
        "cd /opt/ComfyUI/models/checkpoints && "
        "curl --fail --location --retry 3 --silent --show-error "
        "https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/resolve/main/sd_xl_base_1.0.safetensors "
        "-o sd_xl_base_1.0.safetensors && "
        "echo '31e35c80fc4829d14f90153f4c74cd59c90b779f6afe05a74cd6120b893f7e5b  sd_xl_base_1.0.safetensors' | sha256sum -c -",
    )
    .env({"HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1"})
    .add_local_file(ROOT / "studio_gpu.py", "/root/studio_gpu.py", copy=True)
)


# Enable after the Modal workspace is eligible for GPU deployments.
# Keep this value identical during deployment and remote module import.
STUDIO_GPU_ENABLED = False
if STUDIO_GPU_ENABLED:
    @app.function(image=gpu_image, gpu="L4", min_containers=0, max_containers=1,
                  scaledown_window=10, timeout=300, retries=0, cpu=2, memory=8192)
    def studio_render(job: dict) -> bytes:
        from studio_gpu import render
        return render(job)


def start_studio_bridge():
    """Only the authenticated Node API can reach this container-local bridge."""
    if not STUDIO_GPU_ENABLED:
        return {}
    import json
    import secrets
    import threading
    import time
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

    token = secrets.token_hex(32)

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            if self.path != "/render" or self.headers.get("Authorization") != "Bearer " + token:
                self.send_error(403)
                return
            length = int(self.headers.get("Content-Length", 0))
            if not 0 < length <= 34 * 1024 * 1024:
                self.send_error(413)
                return
            try:
                job = json.loads(self.rfile.read(length))
                start = time.monotonic()
                data = studio_render.remote(job)
            except Exception as exc:
                print("Studio render failed", type(exc).__name__, flush=True)
                self.send_error(502)
                return
            self.send_response(200)
            self.send_header("Content-Type", "image/png")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("X-Render-Seconds", str(round(time.monotonic()-start, 1)))
            self.end_headers()
            self.wfile.write(data)

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return {"STUDIO_BRIDGE_PORT": str(server.server_port), "STUDIO_BRIDGE_TOKEN": token}


@app.function(
    image=image,
    secrets=[modal.Secret.from_name("vidpush-config", required_keys=[
        "FRONTEND_URL", "GOOGLE_ALLOWED_EMAIL",
        "GOOGLE_LOGIN_CLIENT_ID", "GOOGLE_LOGIN_CLIENT_SECRET",
        "GOOGLE_LOGIN_REDIRECT_URI",
        "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REDIRECT_URI",
        "TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET", "TIKTOK_REDIRECT_URI",
        "FACEBOOK_APP_ID", "FACEBOOK_APP_SECRET", "FACEBOOK_REDIRECT_URI",
        "INSTAGRAM_APP_ID", "INSTAGRAM_APP_SECRET", "INSTAGRAM_REDIRECT_URI",
    ])],
    volumes={"/data": data},
    # Single writer (SQLite plus in-memory queue). Scale to zero when idle,
    # but keep idle containers up to 15 minutes so short clip uploads can
    # finish. Long videos may not survive scale-down; the UI warns over 500 MB.
    min_containers=0,
    max_containers=1,
    scaledown_window=900,
    cpu=0.5,
    memory=1024,
    timeout=3600,
)
@modal.concurrent(max_inputs=100)
@modal.web_server(3000, startup_timeout=60)
def web():
    subprocess.Popen(["node", "server/dist/index.js"], cwd="/app", env={**os.environ, **start_studio_bridge()})


# The clock never opens SQLite or receives publishing credentials. The web
# process is the only writer and also owns Instagram's short-lived file links.
clock_data = data.with_mount_options(read_only=True)
CLOCK_MINUTES = 10


def should_wake(marker: Path, now_ms: int) -> bool:
    try:
        value = marker.read_text(encoding="ascii").strip()
        if value == "idle":
            return False
        # Cover the next tick plus a minute for startup and scheduling jitter.
        return int(value) <= now_ms + (CLOCK_MINUTES + 1) * 60_000
    except (FileNotFoundError, ValueError):
        # Bootstrap existing deployments and repair a missing or invalid marker.
        return True


@app.function(
    schedule=modal.Cron(f"*/{CLOCK_MINUTES} * * * *"),
    volumes={"/data": clock_data},
    cpu=0.125,
    memory=128,
    min_containers=0,
    max_containers=1,
    scaledown_window=2,
    timeout=90,
)
def publishing_clock():
    import json
    import time
    from urllib.request import urlopen

    # A warm worker may still have the previous tick's Volume snapshot.
    clock_data.reload()
    if not should_wake(Path("/data/next-publish-ms"), int(time.time() * 1000)):
        return "idle"

    origin = web.get_web_url()
    if not origin:
        raise RuntimeError("VidPush web endpoint is unavailable")
    # No new privileged endpoint. Starting Node starts its due-row dispatcher;
    # while uploading, further ticks keep the existing container available.
    with urlopen(origin.rstrip("/") + "/api/health", timeout=60) as response:
        if json.load(response).get("ok") is not True:
            raise RuntimeError("VidPush did not become healthy")
    print("Scheduled publishing checked the VidPush web container")
    return "awake"
