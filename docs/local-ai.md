# Local AI for Rearvy development

Rearvy can run Qwen3.5 through a local Ollama service instead of a hosted chat API. This avoids hosted inference fees and provider quotas. Speed and capacity depend on the computer; electricity, hardware, and Rearvy's existing account limits still apply. This is an optional backend configuration and preserves the existing chat interface.

## Setup

Install Ollama from [the official Windows instructions](https://docs.ollama.com/windows) or the corresponding official installer for your platform. This workstation uses the standalone Windows distribution in `%LOCALAPPDATA%\Rearvy\ollama`; no administrator install is required. Set `LOCAL_AI_EXECUTABLE` if the executable is elsewhere.

Download the model with `ollama pull qwen3.5:4b`. The model occupies about 3.4 GB on disk. The tested workstation has an NVIDIA RTX 5060 Laptop GPU with 8 GB VRAM and 24 GB system memory. Smaller or CPU-only machines will have different performance.

Configure **website/.env.local**:

```dotenv
LOCAL_AI_ENABLED=1
LOCAL_AI_ONLY=1
LOCAL_AI_BASE_URL=http://127.0.0.1:11434/v1
LOCAL_AI_MODEL=qwen3.5:4b
LOCAL_AI_VISION_MODEL=qwen3.5:4b
AI_ROUTER_MODE=heuristic
# Optional compatibility switch used on the tested Windows GPU:
LOCAL_AI_DISABLE_CUDA_GRAPHS=1
```

Run `npm run dev:both` from the repository root. The startup hook starts Ollama or reuses an existing service, then starts the website and desktop application. It does not download models automatically. The local AI service remains running when development stops, with the model unloaded after 15 minutes of inactivity. Restart the service after changing its GPU or context settings; an already-running service retains its original settings.

The managed service binds to loopback on port 11434, disables Ollama cloud features, uses a 16,384-token context, and permits one parallel inference request to bound GPU memory use. Use `npm run test:local-ai` to verify the startup configuration.

## Routing, reliability, and privacy

- `LOCAL_AI_ONLY=1` prevents the shared model router from falling back to a hosted LLM, including when the local endpoint or model is unavailable. Endpoint configuration accepts HTTP loopback addresses only. Models marked as cloud models are rejected.
- Normal replies use the standard reasoning setting and disable extra model reasoning. Explicit Thinking mode enables it. Local-only mode bypasses the extra hosted AI routing request. Stream and response-header deadlines prevent an unavailable provider from waiting indefinitely; an intentional user Stop remains distinct from a provider timeout.
- Local chat inference bypasses AgentAds. Knowledge retrieval uses tenant-scoped keyword matching instead of a hosted query embedding and returns at most five matches. Semantic retrieval quality may differ from hosted vector search.
- The model's prompts and generated answers are processed by the local Ollama runtime. This does **not** make the whole application offline: Firebase authentication/storage, connected tools, and existing document-ingestion embedding services can still use external services. See [Ollama's privacy FAQ](https://docs.ollama.com/faq).
- The public model remains Rearvy Auto. Usage metadata reflects the local 16K context after the response begins. A small local model is not equivalent to a large hosted model; verify results and automation plans as usual.

## Operations and rollback

The chat model menu includes **Run local Rearvy AI** with a download icon under the existing Model row. It opens setup guidance and official Ollama/model download links. This action does not install software, alter the selected model, or connect a customer's local runtime to the hosted website. The setup dialog states this boundary explicitly. Keyboard selection opens the dialog, and closing it returns focus to the model menu button.

Inspect `%LOCALAPPDATA%\Rearvy\ollama\server.log`, `GET http://127.0.0.1:11434/api/version`, and `GET http://127.0.0.1:11434/api/ps` to check the service and GPU residency. Do not expose this unauthenticated local service publicly.

Set `LOCAL_AI_ENABLED=0` and `LOCAL_AI_ONLY=0` to restore the previously configured hosted routes. Provider credentials are preserved. Restart development after configuration changes if Next.js has not reloaded the environment.

Keep both local flags disabled on Vercel: a deployed function's localhost is not this laptop. This setup applies to Rearvy running on this computer and is not a production cloud deployment. The computer and local service must be running to serve local responses.
