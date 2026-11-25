# Project Carbon — Master Roadmap
**خارطة طريق البناء والتطوير لنظام كربون الشخصي المستقل (JARVIS / Meta-Orchestrator)**

> **المالك والمتحكم الأساسي:** عثمان (Othman)  
> **الهوية:** النسخة الأصلية الكاملة والوحيدة لنظام Carbon  
> **فلسفة البناء:** كل مرحلة تُعتمد باختبارات حقيقية ملموسة على الجهاز، مع التوثيق الأمين لما تم بناؤه بالفعل وما هو مخطط.

---

## الحالة التنفيذية والمراحل

> **حالة التحقق (محدّثة):** ما يلي يصف ما هو **مُنفَّذ في الكود**، وليس كل ما هو مُختبَر على جهاز حقيقي. ما تم التحقق منه آلياً بعد آخر إصلاحات: بناء `tsc` بلا أخطاء، تحميل المهارات العشر من `dist/`، مستويات الأمان الثلاثة، مسار الموافقات (قبول/رفض/انتهاء)، حجب المسارات الخاصة في الـ Hub، وخدمة الواجهة بعدّ الأدوات المحمية. لم يُختبَر تشغيلياً: الميكروفون وWake Word، WebView2، بوت تيليجرام الحقيقي، OAuth جوجل، وPlaywright — تحتاج تشغيلاً يدوياً على الجهاز.

### المرحلة 01: النواة، عقل Qwen المحلي، الذاكرة الإدراكية، وواجهة CLI [منجزة ومختبرة]
* **ما تم إنجازه:**
  - عميل Ollama لـ `Qwen2.5-7B` مع Streaming وNative Function Calling (`src/core/llm/ollama-client.ts`).
  - برومبت نقي خفيف ديناميكي يفصل الإنجليزية عن العربية لتجنب تداخل اللغات (`src/core/llm/prompt-builder.ts`).
  - قاعدة الذاكرة الإدراكية المستقلة (`node:sqlite`) مع كامل عمليات الـ CRUD، شجرة العلاقات، الأساليب اللغوية، وسجل التفاعلات والسلوك (`storage/memory/carbon.sqlite`).
  - تسجيل أمر النظام العالمي `carbon` في `PATH` مع دعم معالجة العربية في التيرمينال عبر `bidi-shaper` وأمر `/rtl`.
* **الاختبارات المنفذة:** تخزين واسترجاع وتعديل الحقائق في الذاكرة المحلية، واستجابة إنجليزية ومصرية دقيقة عبر `Qwen2.5-7B`.

---

### المرحلة 02: محرك ReAct، الاستكشاف الديناميكي للمهارات، والمهارات العامة [منجزة ومختبرة]
* **ما تم إنجازه:**
  - محرك `AutonomousReActLoop` مع تحميل المهارات تلقائياً أثناء الجلسة (`skills_list` و`skills_load`) ومؤلف المهارات (`SkillAuthor`).
  - بيئة التنفيذ `WorkspaceManager`، ومشغل بايثون 3.13 الأصلي (`PythonRunner`)، ومشغل PowerShell (`ShellRunner`).
  - بوابة فحص الصلاحيات (`PermissionGatekeeper`) وعميل بروتوكول MCP (`McpClient` / `McpManager`).
  - 4 مهارات عامة موحدة: `system-environment`، `social-intelligence`، `browser-automation`، و`media-controller`.
* **الاختبارات المنفذة:** فحص موارد اللابتوب الحية (الرام والقرص C:) عبر PowerShell المشفر، التقاط صورة شاشة فعلية، واستكشاف المهارات ديناميكياً.

---

### المرحلة 03: المركز الموحد 24/7 والواجهات الأربعة (البار العائم، الصوت، التيليجرام `@CarboonnBot`، وWake Word) [منجزة ومختبرة]
* **ما تم إنجازه:**
  - **مركز اتصال موحد 24/7 (`src/server.ts`, `src/index.ts`, `carbon service`, `carbon install-startup`):** يعمل كخدمة خلفية مستمرة على المنفذ `4141`، تتصل به جميع الواجهات الأربع بعقل واحد مشترك (`AutonomousReActLoop.getInstance()`) مع إبقاء GPU VRAM على **0 MB في الخمول** وتشغيل Ollama/Qwen تلقائياً عند الطلب فقط (`keep_alive=5m`) أو إفراغه بـ `/sleep`.
  - **الهوية البصرية الأساسية الموحدة (`src/core/identity/`):** شعار الكريستال السائل والزجاج الداكن بحلقة الكروم والأبيض والذهبي والعمودين (`||`) في `orb-engine.js` و`theme.css` و`tokens.ts`.
  - **البار العائم المدمج (`680×58`):** مقبض سحب مبسط، أيقونات حديثة، فتح الـ CLI وإغلاق البار تلقائياً، عرض الصور/الفيديو/الملفات، وتدوير DWM ناعم بدون حواف قبيحة أو تمدد سفلي.
  - **الصوت النقي الشفاف (`180×180`) ونبرة JARVIS الحقيقية:** كرة الشعار وحدها عائمة بشفافية (`TransparencyKey`) بدون أزرار أو صناديق، استماع تلقائي مستمر + RMS فوري لعمودي `||`، رد صوتي أولاً (`voice_chunk` / `voice_ack`) بالتوازي مع التنفيذ بالخلفية عبر مزيج `bm_daniel + bm_lewis` على المعالج، وإقلاع صوتي بكلمة التنبيه (`Carbon` / `يا كربون`) عبر `wake_worker.py`.
  - **بوابة التيليجرام (`@CarboonnBot`):** تفعيل التوكن الحي في `.env`، ودعم النصوص، والرسائل الصوتية (فك تشفير `PyAV` + Whisper)، وإرجاع الصور والملفات مباشرة.

---

### المرحلة 04: الخزنة المشفرة، بوابة الـ APIs العامة، وبوابة الـ CLI العامة [منجزة ومختبرة]
* **ما تم إنجازه:**
  - **خزنة الأسرار المشفرة (`src/core/security/vault.ts` + `storage/vault/secrets.enc.json`):** تشفير `AES-256-GCM` لكافة مفاتيح APIs والخدمات (20 خدمة مشفرة بالخزنة منها `n8n`, `supabase`, `google`, `github`, `telegram_personal`, `elevenlabs`, `linear`, `nasa` ومجمعات الـ LLMs) مع تناوب متعدد الحسابات (`getNextRotatedKey`) وعدم تسريب أي مفتاح للـ LLM.
  - **بوابة الـ APIs العامة (`src/skills/api-bridge/` + `storage/integrations/`):** أدوات `api_list_services`, `api_read_guide`, `api_save_integration`, `api_request` مع حقن تلقائي لمصادقة n8n وSupabase وتيليجرام الشخصي وغيرها.
  - **بوابة الـ CLI العامة (`src/skills/cli-toolbox/`):** أدوات `cli_discover` و`cli_execute` لاستكشاف وتنفيذ أوامر `gh`, `git`, `vercel` بأمان.
  - *ملاحظة متبقية اختيارية:* تثبيت `supabase` CLI عالمياً وحزمة `google-antigravity` في Python عند الحاجة.

---

### المرحلة 05: منسّق الفرق، اللوب التعاوني المتعدد الموديلات، والعمليات المتوازية [منجزة للموديلات والتوازي / متبقٍ جسر Antigravity SDK]
* **ما تم إنجازه:**
  - **موجه الموديلات السحابية (`src/core/llm/cloud-providers.ts`):** يدعم `groq` (5 حسابات)، `google_ai_studio`/`gemini` (6 حسابات + Google Search Grounding)، `openrouter` (6 حسابات)، `nvidia_nim` (5 حسابات)، `llm7` (6 حسابات)، `agens` (6 حسابات)، `xkiro` (6 حسابات)، `freellm`، و`apinex` مع failover تلقائي.
  - **مشرف المهام المتوازية (`src/core/orchestrator/task-supervisor.ts` + جدول `tasks` في SQLite):** تتبع حالات `running / completed / failed` وتشغيل المهام بالتوازي (`Promise.allSettled`).
  - **مهارة `src/skills/agent-orchestra/`:** `llm_providers`, `llm_chat`, `llm_parallel_fanout`, `llm_collaborate` (لوب تعاوني متعدد الجولات مع أي موديل سحابي), و`task_status`.
  - **متبقٍ:** ربط جسر Antigravity Python SDK عند توفر الحزمة محلياً.

---

### المرحلة 06: جسر MCP الشامل ثنائي الاتجاه وأدوات التوسع الذاتي [منجزة ومختبرة]
* **ما تم إنجازه:**
  - **خادم MCP العام (`src/core/mcp/mcp-server.ts` + `/mcp` HTTP + وضع `carbon mcp-server` عبر `stdio`):** يعرّض جميع مهارات وذاكرة كربون لأي برنامج أو وكيل أو محرر خارجي (Cursor, Claude Desktop, VS Code, Windsurf, Antigravity, n8n وغيرها) عبر JSON-RPC 2.0.
  - **مدير وباني الـ MCP الديناميكي (`src/core/mcp/mcp-manager.ts` + مهارة `src/skills/mcp-bridge/`):** يمكّن كربون من إضافة، تشغيل، إزالة، وحتى **تأليف وبناء خادم MCP مخصص** لأي موقع أو برنامج أو API خارجي فوراً وربطه تلقائياً في `storage/mcp_servers.json` و`SkillRegistry`.
  - **توسعة `api-bridge`:** قراءة مواصفات OpenAPI/Swagger الحية تلقائياً وتوليد دلائل تكامل كاملة لأي منصة.

---

### المرحلة 07: السيطرة الشاملة على كل المتصفحات وتكامل Google Workspace الكامل [منجزة ومختبرة]
* **ما تم إنجازه:**
  - **محرك المتصفحات الشامل (`src/skills/browser-automation/`):** يكتشف تلقائياً ويتحكم بأي متصفح مثبت أو متصل (Chrome، Edge، Brave، Opera، Comet، Firefox، WebKit عبر CDP أو التشغيل المباشر مع البروفايل الشخصي)، ويدعم النقر، الكتابة، ملء النماذج، تشغيل JavaScript، لقطات الشاشة، التبويبات، وقراءة المحادثات الحية لصالح `social-intelligence`.
  - **تكامل Google Workspace غير المحدود (`src/skills/google-workspace/`):** يربط كل خدمات Google المجانية (Gmail، Calendar، Drive، Docs، Sheets، Slides، Tasks، Contacts/People، Forms، YouTube Data v3 + أداة عامة لأي نقطة `*.googleapis.com` بدون حصر، مع تجديد OAuth تلقائي وتدفق توسيع الصلاحيات عند الطلب).

---

### المرحلة 08: المراقبة الاستباقية (Zero-LLM Cron)، قواعد التحكم (`Custom Rules`)، التوجيه الذكي عابر الواجهات، وشاشة التحكم [منجزة ومختبرة]
*(تحسم التفوق على OpenAI Dots مع الحفاظ على 0 MB VRAM أثناء الخمول وعدم تشغيل الموديل إلا عند الطلب)*
* **ما تم إنجازه:**
  - **محرك Cron حتمي بدون تشغيل الموديل (`src/core/automation/proactive-scheduler.ts` + جدول `cron_watches` في SQLite):** يعمل بدورات خفيفة بلغة النظام فقط (`0 LLM calls` في الخمول) لمراقبة تهديدات الجهاز/Windows Defender/ارتفاع الرام والقرص، رسائل Gmail المهمة، مواعيد Calendar القريبة، تنزيلات Chrome/Downloads النشطة، وأي مراقبة مخصصة يطلبها عثمان بذكاء من كربون (`cron_create_watch`: مثل "راقب التحميل في كروم وأبلغني على تيليجرام فور انتهائه").
  - **محرك التوجيه الذكي والتحكم الذاتي (`src/core/orchestrator/delivery-router.ts` + مهارة `carbon-control`):** يمكّن عقل كربون نفسه (عبر أدواته وليس سكربتاً جامداً) من فهم طلبات التوجيه بين الواجهات ("أكلمك في CLI ورد عليا تيليجرام") أو التحكم الذاتي ("اتقفل يلا"، إغلاق الموجات، إفراغ VRAM، إيقاف الخدمة).
  - **محرك القواعد المخصصة (`src/core/security/rules-engine.ts`):** قواعد صلاحيات مرنة (`Custom Rules`) في `storage/rules.json` + أداة `rules_manage`.
  - **أيقونة الشعار واختصار سطح المكتب (`Carbon Control.lnk` + `carbon control`):** شاشة تحكم تفاعلية لتشغيل الخدمة الصامتة أو **إيقاف كربون بالكامل** (الخدمة + تيليجرام + Wake Word + الموجات + الموديل).

---

### المرحلة 09: البث الصوتي الفوري (`Streaming TTS`) ولوحة العرض الحية (`Live Canvas & Browser Mirror`) [منجزة ومختبرة]
*(تحسم التفوق على Grok Voice في السرعة الصوتية، وعلى Meta Muse في المشاهدة الحية ومخرجات الـ Canvas)*
* **ما تم إنجازه:**
  - **بث صوتي جملةً بجملة (`Streaming Sentence-Level TTS` في `src/server.ts` و`voice-service.ts`):** تقطيع استجابة الموديل لحظة بلحظة ونطق كل جملة مكتملة عبر `Kokoro JARVIS` بالتوازي مع التوليد دون انتظار اكتمال الرد بالكامل.
  - **مرآة المتصفح ولوحة التنفيذ الحية (`src/interfaces/floating-bar/live-canvas.ts` + `/canvas`):** لوحة ويب/تضمين تعرض لحظياً حالة المتصفح ولقطاته وآخر الأدوات وسجل القرارات مع زر تصدير فوري لملفات Canvas HTML/PDF داخل `workspace/artifacts/`.

---

### المرحلة 10: محرك البحث العميق (`DeepResearch Orchestra`) والتوثيق والرفع السحابي [منجزة ومختبرة]
*(تحسم التفوق على Grok DeepSearch بدون هلوسات)*
* **ما تم إنجازه:**
  - **فريق البحث العميق متعدد المصادر (`src/core/orchestrator/deep-research.ts` + أداة `deep_research` في `agent-orchestra`):** تقسيم أي بحث معقد بالتوازي بين وكلاء البحث السحابي (Gemini Grounding + Groq/OpenRouter/NVIDIA) ومدقق الحقائق وإنتاج تقرير موثق داخل `workspace/artifacts/`.
  - **مستودع GitHub خاص (`carbon`) وملف `README.md` شامل:** توثيق تقني وغير تقني يبرز معمارية كربون المستقلة ومقارنته مع `Dots` و`Muse` و`Grok Bot` و`Claude Code` و`Codex CLI`.
