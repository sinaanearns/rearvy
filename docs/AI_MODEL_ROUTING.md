# Rearvy AI model routing

The only model users and public API callers can select is **Rearvy** (`rearvy`).
Rearvy classifies each request, selects the strongest healthy internal route for
the situation, and falls back safely when a route is unavailable. Internal
provider/model IDs are implementation details; they are not additional Rearvy
models and are never returned by the public model catalog.

## Internal routing matrix

The following names are operator-facing routing details, not user-selectable
models. They explain how the single Rearvy model is served in each situation.

| Situation | Router task | Primary model | Model fallbacks |
| --- | --- | --- | --- |
| Everyday questions | `chat_assistant` | NVIDIA Nemotron 3.5 Lightning 30B A3B | Nemotron 3 Super, Gemma 4 31B |
| Summaries and recaps | `summary` | NVIDIA Nemotron 3.5 Lightning 30B A3B | Nemotron 3 Super |
| Email and message drafting | `email_draft` | NVIDIA Nemotron 3.5 Lightning 30B A3B | Gemma 4 31B |
| Memory metadata | `memory_tagging` | Nemotron 3.5 Lightning | Nemotron 3 Super |
| Analytics explanations | `analytics_explanation` | NVIDIA Nemotron 3.5 Lightning 30B A3B | Nemotron 3 Super, Nemotron 3 Ultra |
| Research and fact checking | `research_synthesis` | NVIDIA Nemotron 3 Ultra 550B A55B | Nemotron 3 Super |
| Scripts, articles, and posts | `content_creation` | NVIDIA Nemotron 3.5 Lightning 30B A3B | Gemma 4 31B, Nemotron 3 Super |
| Complex reasoning and tradeoffs | `deep_business_reasoning` | NVIDIA Nemotron 3 Ultra 550B A55B | Nemotron 3 Super |
| JSON extraction and classification | `json_classification` | Nemotron 3.5 Lightning | Nemotron 3 Super |
| Fast model selection | `route_selection` | Nemotron 3.5 Lightning | None within NVIDIA |
| Agents and multi-step workflows | `workflow_reasoning` | NVIDIA Nemotron 3 Super 120B A12B | Nemotron 3 Ultra, Nemotron 3.5 Lightning |
| Screens, images, video, or audio | `screen_analysis` | NVIDIA Nemotron 3 Nano Omni 30B A3B Reasoning | Llama 3.2 11B Vision |

With `FREE_CLOUD_AI_ENABLED=1`, text prefers Groq GPT-OSS 120B ahead of this
NVIDIA fallback matrix. See [the free-cloud profile](free-cloud-ai.md) for
its quotas, compact prompts and desktop tool-schema loading.

## Internal compatibility and support components

- **StepFun Step 3.7 Flash** is retired on NVIDIA as of August 28, 2026.
  Its endpoint returns `410 Gone`. Automatic policies exclude it and ignore
  old task environment overrides that still reference it.
- **Moonshot AI Kimi K2.6** remains cataloged for operator configuration and
  backward compatibility, but is hidden from the model selector. It is not an
  automatic primary while the configured NVIDIA hosted function returns `404`,
  even though it remains listed in NVIDIA's catalog.
- **Z.ai GLM 5.2** and **GLM 5.1** remain resolvable for old saved settings, but
  are excluded from Auto because the GLM 5.2 NVIDIA free endpoint is deprecated.
- **DeepSeek V4 Pro** remains resolvable for old saved settings and is excluded
  from automatic routing because the configured endpoint is retired.
- **NVIDIA Nemotron 3 Embed 1B** is assigned to embeddings, semantic search, and
  RAG. It is not a chat model.
- **NVIDIA Nemotron OCR v2** belongs to document ingestion and requires a
  compatible hosted or self-hosted NIM inference URL. It is not sent through the
  chat-completions router.
- **Mistral Small Latest** is the cross-provider fallback when NVIDIA is not
  usable and a Mistral key is configured.

## Operator controls

Every automatic assignment has an environment override:

`NVIDIA_CHAT_MODEL`, `NVIDIA_SUMMARY_MODEL`,
`NVIDIA_EMAIL_MODEL`, `NVIDIA_MEMORY_MODEL`, `NVIDIA_ANALYTICS_MODEL`,
`NVIDIA_RESEARCH_MODEL`, `NVIDIA_CONTENT_MODEL`, `NVIDIA_REASONING_MODEL`,
`NVIDIA_JSON_MODEL`, `NVIDIA_ROUTER_MODEL`, `NVIDIA_WORKFLOW_MODEL`, and
`NVIDIA_VISION_MODEL`.

The authenticated model-router health endpoint returns the catalog, assignment
matrix, configured primaries, ordered fallback candidates, and recent per-model
runtime status. Credentials and base URLs are never returned to the client.

Official model pages:

- [NVIDIA model catalog](https://build.nvidia.com/models)
- [StepFun Step 3.7 Flash](https://build.nvidia.com/stepfun-ai/step-3.7-flash)
- [NVIDIA Nemotron 3.5 Lightning](https://build.nvidia.com/nvidia/nemotron-3.5-lightning-30b-a3b)
- [NVIDIA Nemotron 3 Super](https://build.nvidia.com/nvidia/nemotron-3-super-120b-a12b)
- [NVIDIA Nemotron 3 Ultra](https://build.nvidia.com/nvidia/nemotron-3-ultra-550b-a55b)
- [Moonshot AI Kimi K2.6](https://build.nvidia.com/moonshotai/kimi-k2.6)
- [Z.ai GLM 5.2](https://build.nvidia.com/z-ai/glm-5.2)
