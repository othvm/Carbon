# Project Carbon — System Architecture & Master Design
**المعمارية الشاملة لنظام تشغيل كربون الشخصي المستقل (JARVIS / Meta-Orchestrator)**

> **المالك والمتحكم الأساسي:** عثمان (Othman)  
> **الهوية:** النسخة الأصلية الكاملة والوحيدة لنظام Carbon  
> **الفلسفة الأساسية:** عقل محلي 100% (`Qwen2.5-7B` على RTX 3050 6GB)، ذاكرة إدراكية مستقلة (`node:sqlite`)، مهارات عامة ديناميكية دون حشو السيستم برومبت، خزنة أسرار مشفرة للتعامل مع أي API/CLI/MCP، وقدرة تنسيق متوازية للتعاون مع موديلات ووكلاء آخرين (مثل Gemini API وAntigravity SDK).

---

## 1. التقرير التحليلي المقارن (14 Leading Agents + Dots + Muse + Grok Bot vs Carbon)

تم فحص الأنظمة العالمية الرائدة وأحدث الوكلاء التنفيذيين ومقارنتهم ببنية Carbon:
1. **Claude Code / Codex CLI:** قوة عالية في الطرفية وتعديل الكود، لكنهما سحابيان بلا ذاكرة شخصية مستمرة أو واجهات صوتية/عائمة أو سيطرة على سطح مكتب ويندوز.
2. **OpenClaw / Hermes Agent & Desktop:** مبدأ المهارات الذاتية وحفظها في Markdown (`SKILL.md`) — مُدمج في `src/core/skills-engine/`.
3. **OpenCode / Copilot CLI / TT / Oh My Pi:** تعتمد غالباً على حشو كل الأدوات في السيستم برومبت أو تغليف نماذج سحابية. كربون يحل ذلك بـ `skills_list` / `skills_load` والانتقاء الديناميكي.
4. **Droid / Pi / Cline:** تجربة محادثة وتكامل MCP قوية؛ كربون يتبنى عميل وخادم MCP معاً ويبني خوادم MCP جديدة ذاتياً.
5. **DeepSeek Harness / Qwen Code:** قدرات استدلال وبرمجة قوية؛ يستثمرها كربون محلياً عبر `qwen2.5:7b` دون تكلفة، ويربطها بموديلات سحابية بالتوازي.
6. **OpenAI Dots:** يتميز بتشغيل مهام طويلة 24/7 في سحابة مستقلة حتى عند إغلاق اللابتوب مع قواعد صلاحيات (`Custom Rules`)؛ ويتفوق كربون عليه بالسيادة المحلية الكاملة وصفر اشتراك شهري مع إضافة `Proactive Cron + Custom Rules + Always-On Relay Node`.
7. **Meta Muse:** يتميز بالمشاهدة الحية لعمل المتصفح وتوليد مخرجات Canvas والصوت التفاعلي؛ ويتفوق كربون عليه بالخصوصية المطلقة وعدم إرسال رسائلك لشركات الإعلانات، مع إضافة `Live Browser Mirror & Workspace Canvas` محلياً.
8. **xAI Grok / Grok Bot:** يتميز بسرعة الصوت المباشر والبحث الموثق (`DeepSearch`)؛ ويتفوق كربون عليه بتجنب هلوسات التغريدات العشوائية، وامتلاك `Sub-800ms Streaming Voice TTS` + `DeepResearch Orchestra` متعدد المصادر بتكلفة تقارب الصفر.

### مزايا التفوق الأساسية في Carbon
* **السيادة المحلية (< 300ms للذاكرة، 0$ تشغيل يومي):** النواة والذاكرة والتفكير الأساسي محلياً على جهازك، مع إقلاع خدمة المركز `carbon service` 24/7 بدون حجز كرت الشاشة (0 MB VRAM في الخمول) وتحميل `qwen2.5:7b` عند الطلب فقط (`keep_alive=5m`).
* **هوية بصرية موحدة (`src/core/identity/`):** تصميم Obsidian داكن بإطار كريستالي زجاجي متلألئ (`#f8fafc` / `#93c5fd` / `#ffd28a`) وعمودَي نبض صوتي (`||`) ينسحبان على البار العائم وواجهة الصوت النقية الشفافة.
* **التوجيه الصوتي أولاً والسرعة الفائقة (`Speak-First Sub-800ms JARVIS`):** استجابة فورية بمزيج صوتي بريطاني (`bm_daniel + bm_lewis` على المعالج)، والانتقال نحو بث الجملة الأولى فورياً (`Sentence-Level Streaming TTS`) مع مقاطعة ذكية (`Barge-in`) بالتوازي مع التنفيذ بالخلفية.
* **مركز اتصال موحد (Unified Hub 4141):** جميع الواجهات (الـ CLI، والبار العائم، وواجهة الصوت، وتيليجرام `@CarboonnBot`) تتصل بعقل واحد مشترك (`AutonomousReActLoop.getInstance()`).
* **سيستم برومبت فائق الخفة والنقاء:** خالٍ من حشو الأدوات؛ يلتزم بلغة المستخدم وتفهمه التلقائي لهوية كربون.
* **السيطرة الشاملة واللامحدودة (`Any API / MCP / CLI / Browser / Google`):** يتصل ويبني MCP مخصصاً لأي موقع أو برنامج، يستورد ملفات OpenAPI تلقائياً، يتحكم بأي متصفح مثبت أو مفتوح عبر CDP، ويدير كل خدمات Google Workspace المجانية دون حصر.
* **أمان الأسرار وقواعد التحكم (`Vault + Custom Rules Engine`):** تشفير `AES-256-GCM` لكل الأسرار في الخزنة + مخطط قواعد أمان مخصصة (`Custom Rules`) تحدد متى ينفذ كربون تلقائياً ومتى يستأذنك.
* **العمل المتوازي والبحث العميق (`Meta-Orchestrator & DeepResearch`):** يدير فرق وكلاء وموديلات سحابية متوازية (Groq, Gemini, OpenRouter, NVIDIA, LLM7...) للبحث العميق والتحقق متعدد المصادر.

---

## 2. الهيكل الحالي والمخطط الموحد للمشروع

> العلامة `[مبني]` تعني ملفاً موجوداً في المستودع حالياً، والعلامة `[مخطط]` تعني وحدة مدمجة في الخطة للتنفيذ في المراحل القادمة.

```text
Carbon/
├── src/
│   ├── index.ts                              # [مبني] نقطة الإقلاع الرئيسية
│   ├── server.ts                             # [مبني] خادم Fastify المركزي (HTTP + WebSocket)
│   │
│   ├── core/
│   │   ├── llm/
│   │   │   ├── types.ts                      # [مبني] أنواع الرسائل والأدوات
│   │   │   ├── ollama-client.ts              # [مبني] عميل Ollama مع Streaming وTool Calling
│   │   │   ├── cloud-providers.ts            # [مبني] موجه الموديلات السحابية بالتناوب (Groq, Gemini, OpenRouter, NVIDIA, LLM7...)
│   │   │   └── prompt-builder.ts             # [مبني] برومبت ديناميكي نقي بدون حشو أدوات
│   │   │
│   │   ├── memory/
│   │   │   ├── database.ts                   # [مبني] جداول SQLite المدمجة (node:sqlite) + [مخطط] جدول المهام الخلفية
│   │   │   ├── cognitive-engine.ts           # [مبني] CRUD كامل، شجرة العلاقات، السلوك، والأساليب اللغوية
│   │   │   └── memory-tools.ts               # [مبني] أدوات الذاكرة التلقائية للـ LLM
│   │   │
│   │   ├── runtime/
│   │   │   ├── workspace-manager.ts          # [مبني] إدارة workspace/scratch و workspace/artifacts
│   │   │   ├── python-runner.ts              # [مبني] تشغيل بايثون 3.13 الأصلي على الجهاز
│   │   │   └── shell-runner.ts               # [مبني] تنفيذ أوامر PowerShell / CMD
│   │   │
│   │   ├── skills-engine/
│   │   │   ├── skill-types.ts                # [مبني] مخطط المهارات
│   │   │   ├── skill-loader.ts               # [مبني] تحميل المهارات من src/skills/
│   │   │   ├── skill-registry.ts             # [مبني] مطابقة التريجرز + الاكتشاف الحي (skills_list / skills_load)
│   │   │   └── skill-author.ts               # [مبني] التأليف الذاتي للمهارات الجديدة
│   │   │
│   │   ├── mcp/
│   │   │   ├── mcp-types.ts                  # [مبني] بروتوكول JSON-RPC 2.0 (stdio + HTTP/SSE + تعريف خوادم مخصصة)
│   │   │   ├── mcp-client.ts                 # [مبني] عميل خوادم MCP عبر stdio و HTTP
│   │   │   ├── mcp-manager.ts                # [مبني] إدارة حية لخوادم MCP (إضافة/حذف/ربط فوري/بناء خوادم MCP جديدة)
│   │   │   └── mcp-server.ts                 # [مبني] تعريض أدوات وذاكرة كربون كـ MCP Server (stdio + /mcp HTTP) لأي برنامج أو IDE أو وكيل (Cursor/Claude/Antigravity/VS Code/n8n)
│   │   │
│   │   ├── security/
│   │   │   ├── permissions.ts                # [مبني] فحص مخاطر الأوامر ومنع التدمير
│   │   │   ├── rules-engine.ts               # [مبني] قواعد تحكم وموافقات مخصصة (Custom Rules) لكل أداة وإجراء
│   │   │   └── vault.ts                      # [مبني] خزنة مشفرة AES-256-GCM لمفاتيح API والأسرار
│   │   │
│   │   ├── automation/                       # [مبني] المراقبة الاستباقية والأتمتة 24/7 دون تشغيل الموديل بالخلفية (Zero-VRAM Cron)
│   │   │   └── proactive-scheduler.ts        # [مبني] محرك Cron حتمي بدون LLM يراقب الأمان/الفيروسات/الإيميل/التقويم/التنزيلات + مراقبات يطلبها المستخدم
│   │   │
│   │   ├── orchestrator/
│   │   │   ├── react-loop.ts                 # [مبني] حلقة Think -> Act -> Observe الموحدة (Singleton Hub)
│   │   │   ├── delivery-router.ts            # [مبني] التوجيه الذكي العابر للواجهات (استقبال من CLI والرد في تيليجرام والعكس + تحكم ذاتي)
│   │   │   ├── context-manager.ts            # [مبني] إدارة تاريخ السياق
│   │   │   ├── task-supervisor.ts            # [مبني] إدارة المهام المتوازية والوكلاء بالخلفية وتتبعها في SQLite
│   │   │   └── deep-research.ts              # [مبني] فريق البحث العميق متعدد المصادر والتحقق المتوازي (Stage 10)
│   │   │
│   │   └── identity/                         # [مبني] الهوية البصرية الأساسية الموحدة (Smoked Obsidian + Liquid-Crystal Ring & Twin Pill)
│   │       ├── tokens.ts                     # [مبني] ثوابت الألوان وأبعاد النوافذ الموحدة
│   │       ├── theme.css                     # [مبني] قواعد الزجاج الداكن والتوهج الكرومي المشترك
│   │       ├── orb-engine.js                 # [مبني] محرك WebGL Liquid-Crystal Ring & Twin Pill (مع TransparencyKey و2D fallback)
│   │       └── carbon.ico                    # [مبني] أيقونة كربون الرسمية لسطح المكتب واختصار التحكم
│   │
│   ├── interfaces/
│   │   ├── cli/                              # [مبني] أمر النظام العالمي carbon (يتصل بـ Hub 4141 عند توفره + service / control / mcp-server)
│   │   │   ├── bin.ts                        # [مبني] نقطة التشغيل من أي مسار (cli / control / desktop / voice / service / install-startup / desktop-shortcut)
│   │   │   ├── control-center.ts             # [مبني] شاشة تحكم CLI التفاعلية (تشغيل/إيقاف شامل للخدمة والتيليجرام والـ Wake Word + الحالة)
│   │   │   ├── repl.ts                       # [مبني] الطرفية التفاعلية الموحدة + /rtl + /sleep لإفراغ الـ VRAM فوراً
│   │   │   └── bidi-formatter.ts             # [مبني] محرك UAX #9 وتشكيل العربي عبر bidi-shaper
│   │   ├── floating-bar/                     # [مبني] البار العائم على اللابتوب (Ctrl+Alt+C / Ctrl+Shift+Space)
│   │   │   ├── desktop_host.py               # [مبني] حاوية Edge WebView2 للبار + مستضيف الموجات الشفافة
│   │   │   ├── siri_wave_window.py           # [مبني] موجات Siri الشفافة Win32 ULW_ALPHA بدون خلفية + Barge-in ومهلة 1.35s
│   │   │   ├── hotkey-listener.ts            # [مبني] DesktopOverlayManager المشغّل للحاوية والمتحكم بها عبر stdin IPC
│   │   │   ├── live-canvas.ts                # [مبني] مرآة عرض المتصفح الحي وسجل التنفيذ + مُصدّر Workspace Canvas PDF/HTML (Stage 09)
│   │   │   └── ui/                           # [مبني] شريط مدمج (680x58) بمقبض سحب هادئ وأيقونات حديثة ودعم الوسائط
│   │   ├── voice-hud/                        # [مبني] الصوت الحي المستمر وكلمة التنبيه 24/7 (Win+Alt+C)
│   │   │   ├── voice-service.ts              # [مبني] جسر Node <-> بايثون المستمر + مخطط Streaming Sentence-Level TTS (< 0.8s)
│   │   │   ├── voice_worker.py               # [مبني] محرك Faster-Whisper CPU + PyAV (تيليجرام/WAV) + Kokoro JARVIS (`bm_daniel+bm_lewis`)
│   │   │   ├── wake-service.ts               # [مبني] مشرف Wake Word للخدمة الدائمة 24/7
│   │   │   ├── wake_worker.py                # [مبني] مصغي كلمة التنبيه عبر WinMM على mic[0] Realtek بدون VAD قاطع
│   │   │   └── ui/                           # [مبني] واجهة ويب بديلة للموجات (Siri lobes) على /voice
│   │   └── telegram/
│   │       └── bot.ts                        # [مبني] بوابة @CarboonnBot الموحدة (نصوص + فويس نوتس + إرسال الصور والملفات)
│   │
│   └── skills/                               # المهارات العامة الموحدة
│       ├── system-environment/               # [مبني] التقاط الشاشة، النافذة النشطة، العتاد، الصوت، التطبيقات
│       ├── social-intelligence/              # [مبني] تحليل محادثات التواصل عبر المنصات واستخراج العلاقات والأسلوب
│       ├── browser-automation/               # [مبني] السيطرة الشاملة على كل المتصفحات (Chrome/Edge/Brave/Firefox/Comet/WebKit + CDP + تفاعل كامل)
│       ├── media-controller/                 # [مبني] تشغيل الصوتيات والإذاعات
│       ├── api-bridge/                       # [مبني] ربط أي REST/GraphQL/OpenAPI + حقن مفاتيح AES-256 Vault
│       ├── cli-toolbox/                      # [مبني] استكشاف وتنفيذ أي CLI (--help) عبر كل المنصات
│       ├── mcp-bridge/                       # [مبني] إضافة وتوصيل وبناء خوادم MCP لأي برنامج أو موقع أو API ديناميكياً
│       ├── google-workspace/                 # [مبني] تكامل كامل لكل خدمات Google المجانية (Gmail/Calendar/Drive/Docs/Sheets/Slides/Tasks/Contacts/Forms/YouTube + Generic)
│       └── agent-orchestra/                  # [مبني] التوازي وتعدد الموديلات + اللوب التعاوني مع Gemini/Groq/OpenRouter/NVIDIA + تتبع المهام (متبقٍ: Antigravity Python SDK)
│
├── storage/
│   ├── memory/carbon.sqlite                  # [مبني] الذاكرة المحلية الحية
│   ├── mcp_servers.json                      # [مبني] إعدادات خوادم MCP
│   ├── integrations/                         # [مبني] أدلة المعرفة للخدمات (n8n.md, supabase.md, telegram-personal.md, services.md)
│   └── vault/                                # [مبني] الخزنة المشفرة AES-256-GCM (secrets.enc.json + .master.key)
│
├── workspace/
│   ├── scratch/                              # [مبني] التنفيذ المؤقت والسكربتات
│   └── artifacts/                            # [مبني] المخرجات الدائمة والصور الملتقطة
│
└── docs/
    ├── architecture.md                       # هذا الملف
    └── roadmap.md                            # خارطة الطريق المحدثة
```

---

## 3. تدفق البيانات والتعاون المتوازي (Meta-Orchestrator Flow)

```mermaid
flowchart TD
    User["عثمان"] -->|CLI / Bar / Voice / Telegram| Daemon["Carbon Core & ReAct Loop"]
    Daemon <-->|CRUD & Context| Memory["Cognitive Memory (SQLite)"]
    Daemon <-->|skills_list / skills_load| Skills["General Skills Pool"]
    Daemon -->|Injects Decrypted Key| Vault["Encrypted Vault (AES-256-GCM)"]

    Skills --> ApiBridge["api-bridge + storage/integrations/*.md"]
    Skills --> CliBox["cli-toolbox (gh, supabase, vercel...)"]
    Skills --> Orchestra["agent-orchestra (Parallel Supervisor)"]
    Skills --> Mcp["MCP Client / Server"]

    ApiBridge -->|HTTP| ExternalApis["n8n / Stripe / Any REST API"]
    Orchestra -->|Bounded Collaboration Loop| CloudModels["Gemini API (+Search) / Other LLMs"]
    Orchestra -->|Streaming Thoughts & Tools| Antigravity["Antigravity Python SDK (google-antigravity)"]
```
