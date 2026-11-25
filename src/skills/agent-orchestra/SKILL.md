# Agent Orchestra (Multi-Model Parallel Execution & Collaboration)

## Overview
Enables Carbon to orchestrate multiple cloud LLM providers in parallel, talk to specific external models (Gemini with Google Search, Groq, OpenRouter, NVIDIA NIM, LLM7, Agens, xkiro), hold bounded multi-round collaborative debates/chats with another model, and track parallel background tasks in SQLite.

## Triggers
- gemini
- groq
- openrouter
- nvidia
- llm7
- agens
- xkiro
- model
- models
- parallel
- debate
- collaborate
- news
- search
- research
- deep research
- tasks
- تقرير
- بحث
- بحث عميق
- موديل
- موديلات
- توازي
- بالتوازي
- جيميني
- أخبار
- اسأل

## Tools
- `llm_providers`: Lists available cloud LLM providers and stored account pool counts.
- `llm_chat`: Sends a prompt to a specific cloud LLM provider (`google_ai_studio`/`gemini`, `groq`, `openrouter`, `nvidia_nim`, `llm7`, `agens`, `xkiro`), with optional Google Search Grounding on Gemini.
- `llm_parallel_fanout`: Runs multiple LLM prompts across multiple providers/models simultaneously in parallel using `TaskSupervisor`.
- `llm_collaborate`: Conducts a bounded multi-turn conversation between Carbon (local Qwen) and a target cloud model to co-plan, review, or reach consensus.
- `deep_research`: Launches parallel multi-agent research & cross-verification across Gemini Search Grounding, Groq, and OpenRouter, exporting cited Markdown + Canvas HTML reports.
- `task_status`: Lists active and recent parallel/background tasks tracked in SQLite.
