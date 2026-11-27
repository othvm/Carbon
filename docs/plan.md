# Carbon — Master Plan (greenfield)

> **القرار المعتمد:** بناء كربون من **الصفر** كتطبيق سطح مكتب حقيقي. **لا إعادة استخدام لأي كود أو ملف موجود**، ولا استيراد من النواة القديمة، ولا محاولة "تلبيس" واجهة على Hub لم يُصمَّم أصلًا لسطح المكتب.
>
> **المرجع البصري:** `D:\projects\Studios\ClipForge` (Monochrome Optical Prism Glass) · **الهدف:** أفضل منتج ممكن، لا أسرع ترميم.
>
> **المستودع الجديد:** `D:\projects\Carbon` (مستودع مستقل، git جديد).
> **المستودع القديم:** يبقى كما هو، للقراءة فقط. يُستخدم كمرجع أفكار وسلوك، ولا يُستورد منه سطر واحد. أي بيانات قديمة (ذاكرة/جلسات/مهارات) تُنقل — إن أردت — عبر **مُحوِّل بيانات** مستقل، لا عبر اعتماد كودي.

---

# 0. قاعدة الصفر (Ground Zero Rules)

| القاعدة | التفصيل |
|---|---|
| **لا كود قديم** | لا `import` من المستودع السابق، لا نسخ ملفات، لا "نعدّل الموجود". المشروع يبدأ بمجلد فارغ |
| **لا قيود موروثة** | لا Fastify، لا WebView2 script host، لا Singleton loop، لا مخطط SQLite قديم. كل قرار يُتخذ من جديد |
| **العقود أولًا** | كل حدود النظام (IPC، DB، الأدوات، الأحداث) تُعرَّف بـ TypeScript + Zod قبل التنفيذ |
| **قابل للاختبار من اليوم الأول** | كل طبقة لها اختبار وحدة، وكل مسار مستخدم له اختبار E2E واحد على الأقل |
| **لا ميزة بلا مسار** | أي زر في الواجهة مربوط بعقد backend مُنفَّذ، وإلا يُحذف |
| **البيانات ليست كودًا** | يمكن استيراد محتوى مهارة أو ذاكرة كملفات، لكن لا يُعاد استخدام منطقها |
| **كل الأسطح تُبنى جديدة** | البار العائم · الـ CLI · واجهة الصوت · تيليجرام · Canvas · مرآة المتصفح — كلها أسطح جديدة على النواة الجديدة. **لا يبقى أي سطح من النظام القديم** |

### لماذا الرفض الكامل للنواة القديمة؟

1. النواة القديمة بُنيت كـ **Hub HTTP + CLI**، ثم عُرضت في WebView. الحياة inside a browser view تفرض قيودًا على terminal، drag & drop، tray، hotkeys، multi-window، notifications.
2. **Singleton loop** واحد لا يصلح لـ Runs متوازية، ولا لاستئناف جلسات، ولا لعزل الأعطال.
3. الجلسات والذاكرة والأدوات ليست event-sourced، فتستحيل إعادة التشغيل والمراجعة.
4. الصلاحيات نصية/جزئية، وليست طبقة تنفيذ موحّدة لكل أداة.
5. كل إصلاح لاحق سيكون ترقيعًا. البناء من جديد أرخص من ترميم نظام لم يُصمَّم للغرض.

### ينطبق على كل فكرة، قديمة وجديدة

الرفض الكامل لا يفرّق بين "قديم" و"جديد": نقطة الصفر تنطبق على **الصوت، البار العائم، الـ CLI، تيليجرام، الموجات، Canvas، مرآة المتصفح، والمهارات**. لا نأخذ تجربة قديمة ونضعها فوق نواة جديدة، بل نعيد تصميم كل سطح كجزء أصلي من تطبيق سطح المكتب:

- **الصوت** يصبح طبقة دائمة في التطبيق (الجزء 9)، لا نافذة منفصلة ولا سكربت.
- **الـ CLI** يصبح عميلًا للنواة الجديدة (`carbon` binary)، لا واجهة أساسية.
- **تيليجرام وباقي القنوات** تصبح بوابات على Gateway واحد (8.7)، لا بوتًا مستقلًا.
- **الموجات والبار** تصبح مكوّنات UI في نفس التطبيق، لا نوافذ Win32 منفصلة.
- **المهارات** تُعاد صياغتها بمعايير Carbon، وتُستورد المحتويات فقط إن رغبت.

---

# 1. الرؤية

**Carbon = بيئة عمل وكيلية محلية (Agentic Workspace)**: عقل + ذاكرة + معرفة + أدوات + جلسات + مهام مجدولة + مراقبة حية، في تطبيق سطح مكتب واحد، يعمل محليًا أولًا، ويتصل بالسحابة عند الحاجة.

### 1.1 التموضع

لا نتنافس على ذكاء الموديل. نتنافس على **النظام**: كيف يُدار السياق، كيف تُنفَّذ الأدوات، كيف تُراقَب، كيف تُستأنف، كيف تُقاس الجودة، وكيف تُوسَّع.

### 1.2 طبقات التفوق (12)

| # | الطبقة | التفوق |
|---|---|---|
| 1 | Runtime معزول (Daemon) | لا تتجمد الواجهة، Runs متوازية، استئناف بعد الأعطال |
| 2 | Event-sourced Sessions | سجل كامل، Replay، بحث، استئناف حقيقي |
| 3 | Knowledge Engine | RAG محلي + هجين + اقتباسات + Attach vs Embed |
| 4 | Routines | مهام مجدولة كاملة القدرات بلا تدخل |
| 5 | Tracking | مشاهدة/تدخل/رجوع/إعادة تشغيل |
| 6 | Code Engine | فهرس، patch، اختبار، **Verifier**، worktrees |
| 7 | Checkpoints | رجوع نقطي لكل تغيير |
| 8 | Skills + Intelligent Tool Selection | أدوات غير محدودة بتوكنز أقل |
| 9 | MCP ذهابًا وإيابًا | تصدير/استيراد إعدادات 22 أداة |
| 10 | Connectors + CLI | 50+ خدمة + تثبيت وربط |
| 11 | Subagents + Eval + Plugins | جودة قابلة للقياس وتوسيع بلا تعديل النواة |
| 12 | السيادة المحلية | 0$ تشغيل، خصوصية، لا VRAM خامل |

---

# 2. المكدّس التقني (القرار والبديل)

| الطبقة | القرار | السبب |
|---|---|---|
| Shell | **Electron 34+** | Terminal/PTY، tray، hotkeys، multi-window، auto-update، Playwright — كلها ناضجة. Tauri يحتاج Rust + كتابة بدائل لـ PTY/child-process، ولا يقدّم مكسبًا وظيفيًا هنا |
| Renderer | **React 19 + TypeScript strict + Vite** | سرعة تطوير + نظام مكونات + HMR |
| State | **Zustand + TanStack Query** | حالة واجهة بسيطة + كاش IPC منظّم |
| Styling | **Tailwind v4 + CSS variables (Prism Glass tokens)** | هوية قابلة للتحكم من الإعدادات حيًا |
| Motion | **Motion (Framer)** | حركة ناعمة قابلة للإيقاف |
| Editor | **Monaco** | محرر + diff مدمج |
| Terminal | **xterm.js + node-pty** | طرفية حقيقية للمهام وBuild |
| DB | **SQLite (better-sqlite3) + Drizzle + WAL** | محلي، سريع، migrations واضحة |
| بحث | **FTS5 (BM25) + sqlite-vec** | بحث هجين بلا خدمة خارجية؛ LanceDB بديل موثّق |
| RPC | **loopback HTTP + WebSocket + Zod contracts** | Daemon معزول، CLI/جوال لاحقًا بلا إعادة كتابة |
| Logs | pino + ملفات دوّارة | تشخيص حقيقي |
| Tests | Vitest + Playwright (Electron) | وحدة + E2E |
| Packaging | electron-builder (NSIS + portable) + electron-updater | تثبيت وتحديث |
| Secrets | Electron `safeStorage` (DPAPI) | لا مفاتيح plaintext |
| Voice | whisper.cpp + openWakeWord + Kokoro/Piper | محلي، بلا إرسال صوت، wake word منخفض الاستهلاك |
| Terminal | node-pty + xterm.js + خلفيات | محلي / WSL / Docker / SSH |
| Channels | Gateway واحد + Adapters | عقل واحد وذاكرة واحدة لكل الأبواب |

**لماذا Daemon منفصل؟** تشغيل طويل، مهام مجدولة، إعادة تشغيل الواجهة دون قتل المهام، عزل crash، وواجهات متعددة لاحقًا. يتصل به الـ Renderer عبر IPC الرقيق، والـ CLI عبر loopback بتوكن.

---

# 3. المعمارية

```
Carbon/                          (monorepo — pnpm workspaces)
├── apps/
│   ├── desktop/                 # Electron: main + preload + renderer
│   │   ├── src/main/            # نافذة، tray، hotkeys، updater، lifecycle
│   │   ├── src/preload/         # جسر IPC مُقفل (allowlist)
│   │   └── src/renderer/        # React app + Prism Glass UI
│   └── core/                    # Daemon (Node): العقل والتنفيذ
│       └── src/
│           ├── server/          # RPC + WS + auth token + routes
│           ├── runtime/         # Agent loop, context, budgets, cancellation
│           ├── providers/       # OpenAI-compat, Anthropic, Gemini, DeepSeek, Kimi, Qwen, Ollama…
│           ├── tools/           # registry, schema, sandbox, fs/shell/network
│           ├── skills/          # loader, retrieval, editor, versions
│           ├── knowledge/       # ingestion, chunking, embed, index, search, citations
│           ├── sessions/        # event store, threads, workspaces, search
│           ├── runs/            # durable runs, steps, cancellation, resume
│           ├── routines/        # cron, scheduler, unattended policy, notifications
│           ├── trace/           # recorder, replay, divergence, cost
│           ├── code/            # repo index, patch, tests, verifier, worktrees
│           ├── checkpoint/      # snapshots, restore, diff
│           ├── memory/          # items, scopes, extraction, review, forget
│           ├── connectors/      # OAuth broker, accounts, scopes
│           ├── mcp/             # client, server, presets, import/export
│           ├── cli-hub/         # discover, install, auth, run
│           ├── agents/          # subagents, budgets, trees
│           ├── hooks/           # pre/post tool, guards
│           ├── eval/            # suites, runners, reports
│           ├── plugins/         # host, manifest, capabilities
│           ├── voice/           # stt, tts, wake, barge-in, ducking, resume
│           ├── browser/         # Playwright + attach-CDP + credential-fill
│           ├── workbench/       # terminal (pty backends), explorer, editor, preview
│           ├── channels/        # gateway + telegram/discord/slack/… adapters
│           ├── security/        # permissions, rules, vault, audit, path guard
│           └── settings/        # schema, store, live broadcast
├── packages/
│   ├── protocol/                # كل العقود (Zod) + types مشتركة
│   ├── ui/                      # design system: Prism Glass components
│   ├── db/                      # schema + migrations + repositories
│   ├── config/                  # env, paths, feature flags
│   └── shared/                  # utils, errors, result types
├── plugins/                     # نماذج SDK + سوق محلي
├── assets/brand/                # شعار PNG شفاف + ico
└── docs/
```

### 3.1 تدفق الطلب

```
Renderer (composer) → IPC (typed) → Core RPC → RunEngine
   → ContextBuilder (workspace + memory + skills + knowledge)
   → Provider (stream) → Tool calls → PermissionEngine → Tool
   → Trace/Event store → streaming back to UI
```

### 3.2 عزل وأمان

- Renderer: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, CSP صارمة.
- Preload: allowlist صريحة، لا `ipcRenderer` خام.
- Daemon: loopback + **توكن عشوائي لكل تشغيل** يُسلَّم للـ renderer/CLI فقط.
- الأدوات: صلاحيات لكل أداة + مسارات مسموحة + شبكة مسموحة + حدود زمن/حجم.
- Plugin: Worker معزول + قدرات معلنة (fs/net/ui) يمنحها المستخدم.

---

# 4. الهوية البصرية — Prism Glass

## 4.1 القواعد
1. أحادية اللون صارمة (لا ألوان حالة، لا أيقونات ملوّنة).
2. زجاج مدخّن فوق فراغ أوبسيديان.
3. قوائم مخصصة (`PrismSelect`) — لا `<select>`.
4. أيقونات squircle بنسبة 22.5%، stroke 1.6.
5. حركة واحدة `cubic-bezier(0.22, 1, 0.36, 1)`، بسرعة من الإعدادات.
6. شعار PNG شفاف فقط.
7. RTL كامل + خط عربي واضح + أرقام لاتينية داخل النص العربي عند الحاجة.

## 4.2 التوكنز
```css
--bg-void:#050608; --bg-atmosphere:#0B0C10;
--glass-surface:rgba(14,15,19,.64); --glass-surface-strong:rgba(18,19,24,.84);
--glass-well:rgba(4,5,7,.62);
--bevel-top:rgba(255,255,255,.24); --bevel-edge:rgba(255,255,255,.10);
--crystal-bright:#F8FAFC; --crystal-mid:#CBD5E1; --crystal-muted:#71717A;
--sheen-angle:125deg;
```

## 4.3 المكونات الأساسية
`PrismCard` · `PrismSheen` · `PrismWell` · `PhotonEdge` · `GlassButton` · `GlassChip` · `PrismSelect` · `GlassModal` · `GlassToast` · `GlassTabs` · `GlassTooltip` · `SquircleIcon` · `Waveform` · `StatusOrb`

**مكوّنات iOS الأصلية:** `ToggleSwitch` · `SegmentedControl` · `BottomSheet` (مستويات 25/50/90%) · `GroupedList` · `Stepper` · `Slider` · `ActionSheet` · `ContextMenu` · `TabBar` · `LargeTitle + Back` · `SafeArea`.

## 4.4 إحساس iOS (لا تقليد أعمى)

- **الحركة:** كل تغيير حالة بحركة spring قصيرة (220–360ms) بلا ارتداد مبالغ فيه؛ السحب لإغلاق الـ Sheet يعطي مقاومة طبيعية.
- **اللمس:** هدف أدنى 44×44px، تباين حالة واضح، رد فعل فوري عند الضغط (scale 0.98).
- **السطح:** مجموعات بقوائم `GroupedList` بفواصل 1px، عنوان قسم صغير فوق المجموعة، خلفية `--glass-well` غائرة.
- **الطبقات:** Sheet من الأسفل، ActionSheet للتأكيدات الخطرة، ContextMenu بالضغط المطول.
- **التنقل:** LargeTitle يتقلص إلى شريط عند التمرير، سهم رجوع، انتقال انسيابي بين الداخل والخارج.
- **الرئيسية/المكتبة/المهارات:** شبكة Springboard — أيقونات squircle 76px + تسمية تحتها.
- **المفاتيح:** `ToggleSwitch` بنَبْضة بيضاء (لا أزرق)، `SegmentedControl` كبسولة زجاجية داخلية.
- **الخطوط:** لا تتوفر SF Pro على ويندوز؛ نستخدم Inter/Geist للإنجليزي و IBM Plex Sans Arabic/Noto Sans Arabic للعربي، بمقاييس iOS (LargeTitle 34، Body 17، Caption 13).
- **الحد الفاصل:** لا ألوان iOS الزرقاء ولا الخلفيات البيضاء — الهوية تبقى أحادية الزجاج المدخّن.

## 4.5 الامتداد
كل الأسطح: Desktop · البار العائم · الموجات · CLI · Canvas · Tracking · Library. نفس الملفات (`packages/ui`) — لا نسخ تصميم.

---

# 5. الشل: النوافذ والدخول

## 5.1 التخطيط
```
Rail (64, ثابت) │ Sidebar (288, يطوى) │ Main │ Composer
```
- **Rail:** Home · Workspaces · Library · Routines · Tracking · Skills Hub · Settings.
- **Sidebar:** شعار → طي، New chat، Search، Workspaces، Chats.
- **Main:** منطقة العمل (chat / knowledge / library / routine / tracking / settings).
- **Composer:** ثابت أسفل.

## 5.2 اختصار سطح المكتب
| البند | القرار |
|---|---|
| الملف | `Carbon.lnk` |
| الهدف | `Carbon.exe` (لا سكربت، لا نافذة سوداء) |
| الأماكن | Desktop + Start Menu + اختياري Startup |
| الأيقونة | `assets/brand/carbon.ico` |
| الإقلاع | `singleInstanceLock` + splash + نافذة ≤ 2.5s |
| أوامر | `carbon shortcut` · `carbon shortcut --remove` · `carbon --minimized` |
| القبول | ضغطة مزدوجة → نافذة جاهزة ≤ 3s (بارد ≤ 6s) |

## 5.3 النوافذ الثانوية
Quick Bar عائم · Voice HUD · Run Mini-Monitor · Logs · Plugin Sandbox (اختياري).
Tray: الحالة، آخر Run، إيقاف طارئ، فتح، إيقاف الخدمة.

## 5.4 اختصارات
`Ctrl+K` palette · `Ctrl+N` جلسة · `Ctrl+B` sidebar · `Ctrl+Shift+R` Routines · `Ctrl+Shift+T` Tracking · `Ctrl+,` إعدادات · `Ctrl+Enter` إرسال · `Esc` إغلاق.

---

# 6. الـ Composer

```
[ Chat │ Forge ]   [+]  [permissions ▾]  [mode ▾]  [skills ▾]  [knowledge ▾]  [browser]  [🎙] [↑]
```

## 6.1 الإرفاق `[+]`
ملف · مجلد · صورة · فيديو · صوت · شاشة · **من المكتبة**.
- Drag&Drop + لصق.
- Chips: نوع، اسم، حجم، مصدر، إزالة، حالة الرفع.
- **نمطا الإرفاق (من AnythingLLM):**
  - **Attach** — للجلسة/الرسالة فقط، لا يُفهرَس، يُمرَّر كسياق مباشر.
  - **Embed** — يُضاف لمعرفة الـ Workspace ويُفهرَس ويُقتبَس لاحقًا.
  يظهر الخيار عند الإرفاق، والافتراضي Attach.
- الحدود: 500MB/ملف، 5000/مجلد، أنواع ممنوعة قابلة للتعديل.

## 6.2 الصلاحيات
| الوضع | التنفيذ |
|---|---|
| Read-only | كل أداة كتابة/تنفيذ مرفوضة في `PermissionEngine` |
| Ask | كل `critical` يفتح بطاقة موافقة (مع "اسمح لهذه الجلسة") |
| Auto | `safe` تلقائي، `critical` يستأذن |
| Full | كل شيء داخل workspace + حظر مسارات النظام والأسرار |
| Custom | Rules: أداة × مسار × نطاق × زمن، allow/ask/deny |

الوضع يُحفظ لكل Workspace ويُرسل مع كل Run. كل قرار يُسجَّل في `audit_log`.

## 6.3 المهارات
- الكتالوج الحقيقي (اسم/فئة/وصف/أدوات) مع بحث وعدّاد.
- **Intelligent Tool Selection:** فهرس وصفي للمهارات والأدوات يُسترجع منه أفضل 5–8 لكل رسالة + نواة دائمة صغيرة. الهدف: أدوات غير محدودة بتوكنز أقل.
- ثلاث حالات: تلقائي · مثبّت (يُحمَّل قسرًا) · معطّل.
- المهارات المثبتة تظهر chips.

## 6.4 المعرفة `[knowledge ▾]`
- تحديد Workspace Knowledge / جلسة / وثائق مرفقة.
- عرض عدد المقاطع والمصادر، وزر "اقتبس فقط من هذه".
- **Query mode** (المعرفة فقط) و**Chat mode** (معرفة + محادثة) و**Agent mode**.

## 6.5 المتصفح
- لوحة مدمجة (Playwright-managed أو **Attach إلى Chromeك** عبر CDP ليستخدم جلساتك المسجلة).
- أدوات: تنقّل/نقر/كتابة/تمرير/تبويبات/تنزيل/لقطة/JS.
- شريط: URL، رجوع، تحديث، "أرِني المؤشر"، "أعطِ التحكم".
- كل خطوة Trace + لقطة اختيارية.

## 6.6 الأوضاع — مستويان: المساحة ثم التنفيذ

### المستوى الأول: `Chat` ↔ `Forge`

| | **Chat** | **Forge** (الورشة) |
|---|---|---|
| الفكرة | كلّمني: سؤال، شرح، بحث، مساعدة سريعة | أعمل معك على مهمة حقيقية: كود، ملفات، طرفية، متصفح، مهام طويلة |
| الأدوات | قراءة، بحث، معرفة، ذاكرة، Canvas خفيف | كل الأدوات: كتابة، patch، shell/PTY، متصفح، Subagents |
| الصلاحيات | Read-only افتراضيًا | Ask افتراضيًا (قابل للتغيير) |
| الواجهة | نظيفة: محادثة + مرفقات + معرفة | Workbench يظهر (طرفية/ملفات/محرر/diff) + Tracking مصغّر |
| المنهج | رد فوري | خطة → تنفيذ → تحقق → تقرير |
| الأثر | بلا تعديل ملفات | Checkpoints + Runs + استئناف + مخرجات في المكتبة |
| الانتقال | زر **"حوّل إلى Forge"** ينقل نفس السياق والمرفقات | زر **"ارجع إلى Chat"** يبقي الملفات والنتائج |

**لماذا `Forge`؟** الكربون يُطرَق ويُشكَّل في الورشة؛ الاسم قصير، يُنطق عربيًا "فورج"، ويحمل معنى الصنع لا مجرد "عمل". بدائل رُفضت: `Work` (عام ويشبه Claude)، `Space` (غامض)، `Studio` (محجوز لاسم التطبيق). يُعرض في الواجهة كـ **Forge / الورشة**.

**التنفيذ الحقيقي:** تغيير الوضع يغيّر (1) برومبت النظام، (2) سياسة الأدوات في `PermissionEngine`، (3) تخطيط الواجهة، (4) حدود السياق والتحقق. ليس تبديلًا بصريًا.

### المستوى الثاني (داخل Forge فقط)

| الوضع | السلوك |
|---|---|
| Plan | كتابة/تنفيذ محجوبة في طبقة الصلاحيات؛ خطة + ملفات + مخاطر + زر تنفيذ |
| Build (افتراضي) | قراءة قبل الكتابة، patch صغير، فحص/اختبار، diff + تقرير |
| Mission | Run طويل: خطة → تنفيذ → تحقق → تقرير، Checkpoints، استئناف، إشعار |
| Research | بحث عميق متعدد المصادر + اقتباسات + تقرير (مستوحى من Gemini/OpenAI/Kimi) |

Chat بلا أوضاع فرعية؛ فيه فقط تبديل "بحث عادي / بحث عميق" ومصدر المعرفة.

## 6.7 الصوت
- ضغطة: استماع مستمر · مطوّلة: Push-to-talk · زر إيقاف فوري.
- زر الوضع الصوتي يشغّل **الطبقة الدائمة**: wake word يعمل دائمًا، مقاطعة فورية، واستكمال بعد المقاطعة.
- الموجات تتغير حجمًا ومكانًا حسب السياق (كلام / تفكير / تنفيذ) — التفصيل الكامل في **الجزء 9**.

## 6.8 الإرسال
`Enter` إرسال · `Shift+Enter` سطر · أثناء التوليد Stop حقيقي · `Ctrl+Enter` إرسال قسري.

---

# 7. الـ Sidebar: Workspaces والجلسات

## 7.1 Workspace (المشروع) — مفهوم واحد لا اثنان
> دمجنا "Project" و"Workspace" في كيان واحد لتجنّب ازدواج الحاويات.

الحقول: اسم · وصف · **تعليمات** · مجلد عمل · أيقونة · **الوضع الافتراضي (Chat/Forge)** · صلاحيات · موديل افتراضي · معرفة مرتبطة · ذاكرة مرتبطة · قوالب.

صفحة الـ Workspace: Chats · Knowledge · Files · Artifacts · Memory · Instructions · Settings.

## 7.2 الشات
- New chat ينشئ Thread محفوظًا فورًا.
- Search فوري (FTS5) في كل الرسائل.
- Chats مجمّعة: اليوم/أمس/7 أيام/أقدم؛ تثبيت، إعادة تسمية، أرشفة، حذف ناعم، تصدير.
- **Incognito chat**: لا يُحفظ، لا يدخل الذاكرة (مستوحى من Temporary Chat).
- **ترقية الجلسة:** أي Chat يتحول إلى Forge بنفس السياق، والعكس — لا فقدان رسائل.

## 7.3 Session/Event Store
كل حدث: رسالة، بداية/نهاية أداة، موافقة، مرفق، تعديل ملف، checkpoint، تغيير وضع، خطأ.
الاستئناف يبني السياق من الأحداث + الذاكرة + المعرفة، مع تلخيص تدريجي عند تجاوز الميزانية.

## 7.4 الذاكرة
- **يدوية:** "تذكّر أن…" + محرر مباشر.
- **تلقائية:** استخراج بعد الجلسة إلى **مراجعة** (Review Queue) — لا تُحفظ صامتة.
- نطاقات: عام / Workspace / جلسة.
- تعارضات: كشف وتحديث بمصدر وزمن.
- نسيت: حذف فوري + "لماذا أتذكر هذا؟" (مصدر الذكرى).
- نافذة الذاكرة البصرية: كيانات، علاقات، حقائق، ثقة، آخر استخدام.

---

# 8. الأقسام (Rail)

## 8.1 Home
ترحيب + إدخال سريع · Runs الجارية · Routines القادمة · Approval Inbox موحّد · "أكمل من حيث توقفت" · بطاقات حالة (موديل، معرفة، MCP، اتصالات، مساحة، تحديث).

## 8.2 Library
كل الصور/الفيديو/الصوت/السكرينشوت/الملفات/الـ artifacts في شبكة زجاجية.
فلاتر: نوع، تاريخ، Workspace، مصدر (رفع/Routine/Run/Canvas/متصفح). معاينة، إعادة استخدام، تنزيل، تصدير، حذف، "افتح في مكانه".
تخزين content-addressed + thumbnails + بحث نصي.

## 8.3 Routines (المهام المجدولة)
> الاسم `Routines`. مستوحى من Scheduled Tasks في AnythingLLM + Tasks في ChatGPT، لكن بصلاحيات غير تفاعلية وسجل Runs كامل.

### الحقول
| الحقل | التفاصيل |
|---|---|
| التعليمات | برومبت كامل، يدعم `{{date}} {{time}} {{workspace}} {{last_run.summary}}` |
| التكرار | مرة · كل N دقيقة/ساعة · يومي · أسبوعي (أيام) · شهري · **Cron** · أيام العمل · مخصص |
| البداية/النهاية | تاريخ ووقت + نهاية اختيارية + المنطقة الزمنية |
| التعويض | تجاهل · نفّذ عند الاستيقاظ · اسألني |
| الإشعار | نجاح+فشل · فشل فقط · صامت · سجل فقط |
| القناة | Desktop · Telegram · كلاهما |
| الهدف | Workspace + مجلد + وضع (Mission/Build/Research/Plan) |
| الصلاحيات | Read-only · Auto · Full · "اسألني" → حجب وإبلاغ |
| الأدوات | قائمة مسموحة صريحة (افتراضي: كل الآمنة) |
| الحدود | مدة، تكلفة، توكنز، محاولات، منع تزامن |
| المخرج | Library/Artifacts/Workspace/تقرير فقط |
| التبعيات | بعد اكتمال Routine أخرى |

### التنفيذ
1. `RoutineScheduler` يحسب الاستحقاق (cron parser + DST + timezone).
2. ينشئ `routine_run` بحالة `queued` مع lease في SQLite.
3. يشغّل `RunEngine` بوضع غير تفاعلي وسياق معزول.
4. Checkpoint قبل + بعد كل تعديل.
5. أداة `critical` → `needs_approval` + إشعار، وانتظار أو إكمال الآمن.
6. `Verifier` يتحقق من النتيجة.
7. الإشعار حسب السياسة + المخرج في Library.
8. الحالات: `succeeded/failed/skipped/needs_approval/timed_out/interrupted`.

### الواجهة
قائمة + تقويم + Timeline · معاينة أقرب 5 مواعيد · Run now · Dry run (بدون تنفيذ) · نسخ · إيقاف · سجل Runs بالتفاصيل · قوالب: موجز صباحي، ملخص بريد، صحة repo، مراجعة معرفة، متابعة سوق، تنظيف تنزيلات، تقرير أسبوعي.

## 8.4 Tracking (غرفة التحكم)
| المكوّن | الوصف |
|---|---|
| Live Runs | كل ما يعمل الآن + المدة + الحالة |
| Timeline | فكرة → أداة → نتيجة → قرار، بمدة وحجم |
| Run Tree | الوكلاء الفرعيون وتوزيع العمل |
| Mirror | لقطات شاشة/متصفح حية (مطفأة افتراضيًا) |
| Diff | تعديلات الملفات + سببها |
| Artifacts | المخرجات لحظيًا |
| Ledger | توكنز/تكلفة/أدوات/انتظار |
| Checkpoints | نقاط الرجوع |
| Approvals | ما ينتظرك |

**القدرات:** Watch · Steer · Take over/Hand back · Step retry · Rollback · Cancel · Replay · Divergence Map · Verifier Score · Blast Radius · Alerts (مدة/تكلفة/فشل متكرر) · Narration اختياري · Export Run (HTML/MD/JSON).

**القبول:** Run يظهر حيًا، يُوجَّه، يُوقَف، يُرجَع لـ checkpoint، ويظل سجله كاملًا بعد إغلاق النافذة.

## 8.5 Workbench — كل شيء داخل الواجهة

> الهدف: لا تخرج من كربون أبدًا. الطرفية، الملفات، المحرر، المعاينة، المتصفح — كلها لوحات قابلة للإرساء داخل الـ Main.

### الطرفية (Terminal)
- تبويبات + تقسيم أفقي/رأسي، لكل تبويب PTY مستقل يبقى حيًا عند تبديل اللوحات.
- ملفات تعريف: PowerShell · Git Bash · WSL · CMD · SSH · Docker.
- **طرفية مشتركة مع الوكيل:** يظهر شريط "كربون يستخدم هذه الطرفية"، ويمكنك **Take over / Hand back** في أي لحظة.
- كل أمر من الوكيل يمر عبر `PermissionEngine` (وضع الطرفية يُعرض قبل التنفيذ).
- ميزات: بحث في السجل، نسخ الناتج إلى المحادثة، "شغّل التحديد"، إعادة تشغيل آخر أمر، مؤشر مدة، حجم تلقائي لـ RTL.
- سجل أوامر دائم لكل Workspace + الأوامر الخطرة تُعلَّم.

### مستكشف الملفات (Explorer)
- شجرة متعددة الجذور (Workspaces)، أيقونات حسب النوع، حالة Git (معدّل/جديد/متجاهل).
- عمليات: جديد، إعادة تسمية (F2)، نسخ/قص/لصق، حذف إلى سلة المحذوفات، نسخ المسار، كشف في المستكشف.
- **Quick Look** بالمسافة: صورة/PDF/فيديو/صوت/Markdown/كود مع تظليل.
- سحب ملف/مجلد إلى الـ Composer = إرفاق فوري.
- Breadcrumbs · بحث فوري في الأسماء · فلترة · إظهار المخفي · حماية الملفات الضخمة (>5MB لا تُفتح تلقائيًا).
- كل عملية كتابة تُنشئ **Checkpoint** تلقائيًا.

### المحرر والمعاينة (Editor & Preview)
- Monaco بتبويبات، تلوين، طيّ، بحث، diff مدمج (جانب بجانب/موحّد).
- حفظ → Checkpoint + سجل تغيير مع السبب (من الوكيل أم منك).
- معاينة Markdown/HTML/PDF/صور/فيديو/صوت داخل نفس اللوحة.

### التخطيط (Layouts)
- أوضاع جاهزة: Chat فقط · Chat + Workbench (مقسوم) · Workbench كامل · Focus (مخفي كل شيء عدا المحادثة).
- سحب الفواصل لتغيير النسب، وحفظ التخطيط لكل Workspace.
- الاختصارات: `` Ctrl+` `` طرفية · `Ctrl+Shift+E` مستكشف · `Ctrl+P` ملف سريع · `Ctrl+S` حفظ · `Space` Quick Look · `Alt+↑` صعود.

---

## 8.6 Skills Hub
تابات: **Skills · MCP · APIs · Connectors · CLI · Plugins**

### Skills
شجرة بالفئات · صفحة مهارة (وصف/تريجرز/أدوات/محرر) · حفظ فعلي + نسخ إصدارات + استعادة · مهارة جديدة من قالب أو من `SKILL.md`.
**بنية المهارة:** YAML frontmatter (name, description, category, triggers, tools, permissions) + `## How experts think` (Frame, Core tension, Diagnose, Options, Decide, Second-order, Novice trap, Creative move) + إجراءات.

### MCP
- إضافة stdio/HTTP/SSE + استيراد JSON.
- تصدير لـ: Claude Code, Cline, OpenCode, Codex CLI, Continue, Aider, Goose, Qwen Code, Roo Code, Kilo Code, Crush, DeepSeek Harness, MiMo Code, AtomCode, OpenClaw, Hermes Agent, Pi, Reasonix, ZCode, Zero, Cursor, Antigravity.
- **خادم MCP لكربون** يعرّض مهاراته/معرفته/جلساته لأي أداة خارجية (مع توكن وصلاحيات).
- إدارة اتصال، أدوات، أخطاء، إعادة.

### APIs
خدمة + مفتاح (Vault) + **سياسة لكل عملية**: تلقائي/يسأل/ممنوع + حدود + اختبار اتصال.

### Connectors
OAuth PKCE (متصفح النظام) → callback → token مشفّر → شارة متصل.
Full access + عرض الصلاحيات الفعلية + إعادة تفويض/فصل/سجل.
**الخدمات:** Gmail, Google Calendar, Google Drive, Google Contacts, Outlook Email, Outlook Calendar, SharePoint, Notion, Slack, GitHub, Supabase, Vercel, Render, Linear, Todoist, Trello, Airtable, Figma, Canva, Adobe, Dropbox, Spotify, Zoom, Atlassian, Shopify, Instagram, TikTok, LinkedIn, X, Metricool, vidIQ, HeyGen, Descript, Runway, Wix, Lovable, Firecrawl, Exa, Parallel, Consensus, Higgsfield, Windsor.ai, TinyFish, Daily Tarot, Public Equity Investing, Interactive Brokers, Hevy, Remote Desktop Commander, Product Design, Creative Production, Sales, Data, WPVibe.
ما لا يدعم OAuth (IBKR…) يُضاف بمفتاح ويُعلَّم "مفتاح".

### CLI
كتالوج + حالة + أمر تثبيت + أمر ربط + **تثبيت وربط** بضغطة + تحقق `--version`/`auth status`.

### Plugins
SDK: skill/tool/panel/provider/connector + manifest + قدرات + تثبيت محلي. سوق محلي أولًا.

## 8.7 Settings
المظهر (لون، زجاج، سرعة حركة، خط، كثافة) · الذاكرة (بصري + إعدادات) · النماذج والمزودون (ترتيب failover، تكلفة) · الصلاحيات · الصوت/الواجهات · **القنوات** · Routines الافتراضية · الاختصارات · متقدم (منفذ، مسارات، نسخ احتياطي، تصدير/استيراد، تشخيص).

**شكل الصفحة:** `GroupedList` بأسلوب iOS — مجموعات بعناوين صغيرة، صفوف 44px، مفتاح `ToggleSwitch` على اليمين، سهم للدخول، وقيم مختصرة على يسار الصف. البحث أعلى الصفحة، والمعاينة الحية بجانب الإعداد.

### القنوات (Channels) — أبواب كربون
> **عقل واحد، ذاكرة واحدة، أبواب كثيرة.** كل قناة ليست بوتًا مستقلًا؛ هي Adapter على Gateway واحد داخل الـ Daemon. مستوحى من Hermes (21+ قناة) لكن بحدود صلاحيات لكل باب.

**لكل قناة:** تشغيل/إيقاف · Token/Webhook · **Allowlist** (معرّفات مسموحة فقط) · رمز اقتران (Pairing) · Workspace افتراضي · **سقف صلاحيات** لا يتجاوزه حتى لو طلبت · الأدوات المتاحة · المرآة (إرسال الإشعارات) · الأوامر (`/new`, `/stop`, `/status`) · حد معدل · اختبار رسالة · سجل.

| الفئة | القنوات | الواقع التقني |
|---|---|---|
| **A — Token بوت (جاهزة)** | Telegram · Discord · Slack · Matrix · Mattermost · Google Chat · Microsoft Teams · Feishu/Lark · DingTalk · WeCom · QQ · IRC | تعمل بمفتاح بوت وصلاحيات قناة |
| **B — تحتاج حساب أعمال/موافقة** | WhatsApp Cloud API · SMS (Twilio) · Email (IMAP/SMTP) · X DM · Instagram/Messenger · LINE · Viber | تحتاج تطبيقًا ومراجعة/حسابًا تجاريًا؛ لا يمكن تجاوزها |
| **C — عبر جسر محلي** | Signal (signal-cli) · iMessage (BlueBubbles — ماك فقط) · Home Assistant · WeChat/Weixin | تحتاج جسرًا/جهازًا وسيطًا |

**أمان القنوات:**
1. أول رسالة من غريب = رمز اقتران يُعرض داخل التطبيق ولا يُقبل تلقائيًا.
2. Allowlist إلزامية؛ لا رد على غير المصرح لهم.
3. كل قناة لها سقف صلاحيات (مثلًا Discord = Read-only افتراضيًا).
4. لا تُرسل أسرار أو محتوى Vault إلى أي قناة.
5. إلغاء الوصول فوري + سجل تدقيق لكل رسالة واردة/صادرة.
6. "جلسة بعيدة" تظهر في Tracking كـ Run مستقل، ويمكن إيقافها من التطبيق.

---

# 9. طبقة الصوت (Voice Layer) — سطح دائم

> الصوت ليس "وضعًا" تفتحه وتغلقه؛ هو **طبقة تعمل دائمًا** فوق التطبيق، تسمعك حتى وأنت تقاطعها أو تعمل شيئًا آخر.

## 9.1 نموذج التفاعل

```
Idle → (Wake Word / هوت-كي) → Listening → Transcribing → Thinking → Speaking
                                                              ↕ Barge-in
                                                     Interrupted → Listening
Working (background) ←→ يبقى الصوت متاحًا دائمًا في كل الحالات
```

| الحالة | ما يحدث |
|---|---|
| **Idle** | wake word يعمل، استهلاك منخفض، ولا تنشط الموجات إلا كتنفس خافت |
| **Wake** | تأكيد صوتي قصير (blip) + تمدد الموجة إلى المنتصف |
| **Listening** | موجة متفاعلة مع مستوى صوتك + نص جزئي حي |
| **Thinking** | حلقة/موجة دائرية هادئة + مؤشر الأداة الحالية |
| **Speaking** | موجة متزامنة مع مخرج TTS (Amplitude) |
| **Working** | الموجة تتقلص إلى **Pill** جانبي مع شريط نشاط (ما يفعله الآن) |
| **Interrupted** | خفض TTS فورًا + إلغاء الكلام + الاحتفاظ بسياق التوليد |

## 9.2 Wake Word والمقاطعة (Barge-in) والاستكمال

- **Wake word محلي** (openWakeWord): "يا كربون" / "Carbon"، يعمل حتى أثناء الكلام وحتى في Mission/Routine.
- **مقاطعة في أي لحظة:** عند كشف كلامك → خفض الصوت إلى 0 خلال ≤120ms، إلغاء TTS، وتوقيف التوليد أو تعليقه.
- **ثلاث حالات بعد المقاطعة:**
  1. تعليمات جديدة → تُنفَذ فورًا وينتهي الرد القديم.
  2. "كمّل" / صمت → **استئناف من نفس الجملة** مع الاحتفاظ بخطة التنفيذ وحالة الأدوات.
  3. "قف" / "إلغاء" → إلغاء حقيقي للـ Run مع تسجيل سبب الإلغاء.
- **المقاطعة أثناء العمل:** كربون لا يتوقف عن المهمة؛ يرد صوتيًا ويواصل، ويمكنك قوله "أوقف" فيتوقف فعلًا.
- **أثناء مكالمة/تسجيل شاشة:** يتوقف الاستماع تلقائيًا ويكمل بعد انتهائها (كشف جهاز الاتصال).
- **حفظ الاستمرارية:** Bookmark داخلي = آخر جملة منطوقة + الأداة الحالية + الخطوة التالية.

## 9.3 الموجات (اللغة البصرية والحركة)

> ليست "موجات صوتية في نافذة منفصلة" ولا الشكل القديم. كائن واحد حي داخل التطبيق، يتغير حجمًا ومكانًا حسب الحالة.

| الحالة | الشكل والحجم | الموضع |
|---|---|---|
| Idle | كرة زجاجية 36px بتوهج خافت | حافة الشاشة أو زر الـ Composer |
| Wake | تمدد إلى 120px + حلقة ضوئية | وسط أسفل الـ Main |
| Listening | 280px، أعمدة متفاعلة مع RMS | أسفل الـ Composer، لا تغطي النص |
| Thinking | 180px، حلقة مدارية بطيئة | منتصف أعلى قليلًا |
| Speaking | 240px، موجة متزامنة مع TTS | أسفل، قريبة من الحوار |
| Working | **Pill 64×160** مع شريط نشاط | حافة الجانب الأقرب للأداة/الطرفية |
| Error | اهتزاز خافت لمرة واحدة | نفس المكان |

**قواعد الحركة:**
- Spring dismissal: `stiffness 220 / damping 26`، مدى 280–420ms، بدون قفزات.
- تقليص عند العمل **لا يقطع المشهد**: تتقلص الموجة بانسيابية إلى Pill، وتُظهر آخر سطر نشاط ("تشغيل الاختبارات…").
- عند العودة للكلام: تتمدد من نفس النقطة (Origin-aware morph).
- `reduce motion` → تلاشي فقط، بلا حركة.
- GPU فقط (transform/opacity)، بلا ظلال ثقيلة ولا blur متحرك.

**الإرساء (Docking):**
- داخل التطبيق افتراضيًا (overlay على الـ Main)، ويمكن **تنفصل كنافذة HUD شفافة always-on-top** عند تصغير التطبيق.
- تتبع الشاشة النشطة في الأنظمة متعددة الشاشات، وتتذكر الموضع لكل شاشة.
- لا تغطي المحتوى الذي تعمل عليه: عند فتح طرفية/متصفح تنزاح للجانب.
- سحب يدوي للإرساء + double-click لفتح لوحة الصوت.

**تفاعل:** نقرة = ابدأ الكلام · ضغطة طويلة = Push-to-talk · يمين = الحالات · Hover = ترجمة نصية.

## 9.4 التقنية وميزانية الزمن

| المكوّن | القرار |
|---|---|
| VAD | Silero (محلي) |
| STT | whisper.cpp streaming (محلي) + خيار سحابي |
| TTS | Kokoro/Piper، بث جملة بجملة |
| Wake | openWakeWord، نماذج قابلة للتدريب |
| AEC/Ducking | WebRTC AEC + ducking فوري |
| التخزين | لا يُخزّن صوت افتراضيًا؛ النص فقط |

**ميزانية:** تنبيه Wake ≤ 300ms · أول توكن ≤ 500ms · أول صوت ≤ 800ms · إلغاء TTS ≤ 120ms.

## 9.5 أوامر صوتية
"افتح الإعدادات" · "اقفل" · "كمّل" · "قف" · "شغّل الاختبارات" · "أكبر الموجات" · "وضع صامت" — كلها تُترجم لأوامر UI حقيقية، لا محاكاة.

## 9.6 معايير القبول
1. تنطق Wake Word أثناء تحدث كربون نفسه فيتوقف ويستمع.
2. تقاطعه بجملة في منتصف الرد ثم تقول "كمّل" فيكمل من نفس الفكرة.
3. تطلب منه مهمة في الطرفية → تتقلص الموجة إلى Pill أنيق دون قفزة.
4. تبدأ مكالمة → يتوقف الاستماع، وتنتهي → يعود وحده.
5. تصغّر التطبيق → يبقى HUD يعمل (إن فُعّل) وإلا يتوقف الاستماع باحترام.

---

# 10. المعرفة (Knowledge Engine) — من AnythingLLM

## 10.1 الاستيعاب
PDF · DOCX · PPTX · XLSX/CSV · TXT/MD · HTML · JSON · كود · صور (OCR) · صوت (Whisper) · صفحات ويب/Scrape · YouTube transcript.

Pipeline: استخراج → تنظيف → تقسيم (recursive/token/semantic) → embeddings → فهرسة → اقتباسات (صفحة/قسم/رابط).

## 10.2 البحث
هجين: **BM25 (FTS5) + متجهات (sqlite-vec)** + إعادة ترتيب اختياري + MMR للتنوّع.
- اقتباسات مضمنة في الرد مع فتح المصدر.
- "لماذا هذا المصدر؟" يعرض المقطع.
- إعادة فهرسة عند تغيّر الوثيقة + مراقبة مجلدات.

## 10.3 التنظيم
Workspace Knowledge · Tags · Pinned · Document sets · Chunk settings لكل Workspace · إحصاءات (مقاطع/تكلفة/آخر فهرسة).

## 10.4 Attach vs Embed
Attach = سياق لحظي بلا فهرسة. Embed = معرفة دائمة قابلة للاقتباس.

---

# 11. محركات النواة

## 11.1 RunEngine
حالة، خطوات، إلغاء تعاوني، استئناف، budgets (زمن/توكنز/تكلفة/أدوات)، مهلة لكل أداة، إعادة محاولة مع backoff، ومسار "خطوة واحدة في كل مرة".

## 11.2 ContextBuilder
ترتيب: تعليمات النظام → قواعد (AGENTS.md) → Workspace → Memory → Knowledge → المرفقات → التاريخ → الرسالة.
تلخيص/ضغط عند تجاوز الميزانية + تثبيت ما لا يُحذف.

## 11.3 Code Engine
- **Repo Index:** tree-sitter للرموز، imports، خريطة ملف↔اختبار، حجم، تجاهل.
- **Patch:** unified diff، تحقق، تطبيق ذري، رفض تعارض.
- **Tests:** كشف الإطار وتشغيل الأمر المناسب.
- **Verifier:** ملف؟ فحص/اختبار؟ مطابقة الطلب؟ `pass/fail + سبب`، ولا "تم" بلا دليل.
- **Worktrees:** مساحات معزولة للمهام المتوازية.

## 11.4 Checkpoints
لقطة للملفات المتأثرة قبل كل تعديل، سلسلة، diff، رجوع لنقطة، "تراجع عن آخر N".

## 11.5 Skills Engine
تحميل تدريجي (progressive disclosure) + فهرس استرجاع + مثبّت + إصدارات + صلاحيات لكل مهارة.

## 11.6 Hooks
قبل/بعد كل أداة: تنسيق، فحص، منع لمس ملفات محمية، تسجيل، إشعار.

## 11.7 Subagents
وكلاء متخصصون (باحث، مراجع، مشغّل اختبارات، مدقق، كاتب) بمساحة وميزانية وسقف أدوات، يظهرون في شجرة Tracking.

## 11.8 Eval Harness
سيناريوهات (مهمة + ملفات + معيار) تُشغَّل على موديل/مهارة/برومبت وتقارن: نجاح، خطوات، تكلفة، زمن. لا اعتماد بلا قياس.

## 11.9 Plugin Host
Worker معزول، manifest، صلاحيات، تعطيل فوري، سجل أخطاء.

## 11.10 Provider Gateway
OpenAI-compatible · Anthropic · Gemini · DeepSeek · Kimi (Moonshot) · Qwen · Groq · OpenRouter · Ollama · LM Studio · llama.cpp.
Failover، تكلفة تقديرية، حدود، streaming موحّد، native tools + fallback نصي، رؤية، reasoning.

---

# 12. ما نأخذه من كل منتج (صراحةً)

| المصدر | نأخذ | نترك |
|---|---|---|
| **AnythingLLM** | Workspaces، Document pipeline، Attach vs Embed، LanceDB/متجهات، Chat/Query/Agent modes، Intelligent Tool Selection، Scheduled Tasks، Agent Flows (نسخة مبسطة)، MCP، API، All-in-one desktop | Multi-user/Docker وبطاقات الويب (لاحقًا اختياري)، ازدواج Project/Workspace |
| **Claude / Claude Code** | AGENTS.md هرمي، Skills + progressive disclosure، Subagents، Hooks، Plan mode، Permission modes، Checkpoints/Rewind، التفكير المرئي، Slash commands، MCP | الاعتماد على السحابة فقط |
| **ChatGPT** | Projects، Memory (مراجعة/نسيان)، Canvas، Tasks، Deep Research، Connectors، Voice، Temporary chat، Custom instructions | متجر GPTs العام، القفل على مزود واحد |
| **Gemini / Antigravity** | Gems (Personas)، Deep Research بمصادر، Canvas، Workspace integration، Agent Manager/Mission Control | ربط إجباري بحساب واحد |
| **DeepSeek** | شفافية التفكير، كفاءة التكلفة، FIM، أوزان مفتوحة → دعم محلي | — |
| **Kimi** | سياق طويل، وضع وكيل طويل المهام، تقارير وملفات، Researcher | — |
| **Qwen** | Tool calling قوي، Qwen Code، تشغيل محلي | — |
| **Hermes Agent** | حلقة تعلّم مغلقة (مهارات تُنشأ وتُحسَّن أثناء الاستخدام)، `MEMORY.md`/`USER.md`، اكتشاف ملفات السياق، مراجع `@`، جدولة بلغة طبيعية، تفويض Subagents، خلفيات طرفية متعددة، `browser_vault`، Star Map للذاكرة، 21+ قناة | الاعتماد على VPS كمصدر وحيد، ونمذجة المستخدم عبر خدمة خارجية |

**نسخة كربون من كل فكرة:** لا نقل حرفي؛ كل ميزة تُعاد صياغتها لتعمل محليًا وبصلاحيات واضحة وبقابلية استئناف.

## 12.1 من Hermes Agent — ما تبنّيناه بالتفصيل

| فكرة Hermes | نسخة كربون |
|---|---|
| **حلقة تعلّم مغلقة** | مهارة تُقترح تلقائيًا بعد مهمة ناجحة → تمر بـ **Eval + موافقتك** → تُحفظ كإصدار. لا تتحسن مهارة صامتة أبدًا |
| `MEMORY.md` + `USER.md` | ذاكرة محدودة مُنسَّقة (تفضيلات/بيئة/مشاريع) + ملف "من أنت" قابل للتحرير والمراجعة |
| اكتشاف ملفات السياق | `CARBON.md` · `AGENTS.md` · `CLAUDE.md` · `.cursorrules` · `SOUL.md` تُكتشف تلقائيًا بحسب التسلسل الهرمي للمجلد |
| مراجع `@` | `@ملف` · `@مجلد` · `@git-diff` · `@url` تُوسَّع قبل الإرسال مع عرض الحجم |
| جدولة بلغة طبيعية | "كل يوم 8 الصبح لخص بريدي" → Routine مع معاينة الـ cron قبل الحفظ |
| تفويض الوكلاء | `delegate_task` بسياق وأدوات وطرفية مستقلة، وسقف تزامن (3 افتراضيًا) |
| خلفيات طرفية | محلي · WSL · Docker · SSH · Sandbox (وليس VPS إجباريًا) |
| `browser_vault` | تعبئة بيانات دخول محفوظة داخل المتصفح بلا مرور الأسرار في المحادثة |
| Star Map | رسم بياني تفاعلي للذاكرة والمهارات مع شريط تشغيل زمني |
| 21+ قناة | Gateway واحد (8.7) بسقف صلاحيات لكل باب |
| فحص أمني للمهارات | كل مهارة مستوردة تُفحص قبل التثبيت + موافقة عند الكتابة |

## 12.2 أشياء لا نأخذها الآن (مؤجلة بوعي)
Agent Flows كاملة · سوق إضافات عام · Multi-user/LAN · تطبيق جوال · Widget موقع · متجر Personas.
تُدرج في Roadmap لاحقًا فقط بعد استقرار النواة.

---

# 13. البيانات والـ API

## 13.1 الجداول (SQLite)
`workspaces` · `threads` · `messages` · `events` · `runs` · `run_steps` · `artifacts` · `uploads` · `documents` · `doc_chunks` · `chunk_vectors` · `chunk_fts` · `routines` · `routine_runs` · `checkpoints` · `checkpoint_files` · `memory_items` · `memory_links` · `skills` · `skill_versions` · `mcp_servers` · `connectors` · `connector_accounts` · `oauth_states` · `api_policies` · `plugins` · `settings` · `audit_log` · `notifications` · `eval_suites` · `eval_runs` · `providers` · `usage_ledger` · `channels` · `channel_accounts` · `channel_messages` · `terminal_sessions` · `voice_sessions`.

كل `threads` يحمل `mode` (chat/forge)، وكل `runs` يحمل `mode` و`workspace_id` و`policy_snapshot` للتدقيق والفصل.

كل جدول: `id` (ULID)، `created_at`, `updated_at`، وفهارس على مفاتيح الاستعلام. WAL + migrations مرقّمة + نسخ احتياطي دوري.

## 13.2 RPC (مختصر)
```
sessions.create|list|get|search|rename|archive|delete
sessions.events|messages.send|messages.stop
workspaces.*            knowledge.ingest|search|remove|reindex
runs.get|list|cancel|resume|steer|steps|diff
routines.*  (run|pause|dryRun|history)
memory.list|search|create|update|forget|review
skills.list|get|save|create|restore|load
mcp.*  apis.*  connectors.*  cli.*  plugins.*
settings.get|patch|stream
checkpoints.list|restore|diff
traces.get|replay
workbench.terminal.create|write|resize|kill|list
workbench.fs.list|read|write|rename|delete|watch
workbench.editor.open|save|diff
voice.start|stop|mute|setWakeWord
channels.list|add|remove|test|linkCode
```
كل عقد في `packages/protocol` بـ Zod، وكل حدث streaming له schema موحّد.

---

# 14. المراحل والجدول الزمني

| المرحلة | المحتوى | معيار الإخراج |
|---|---|---|
| **Q0** | Monorepo، Electron shell، design system (Prism Glass + مكوّنات iOS)، protocol، packaging، أيقونة/اختصار، CI | تطبيق يفتح بهوية Prism Glass + shortcut |
| **Q1** | Daemon + DB + providers + chat streaming + إعداد أول تشغيل | محادثة حقيقية مع موديل محلي/سحابي |
| **Q2** | Composer كامل: **Chat/Forge**، إرفاق، صلاحيات، مهارات، أوضاع فرعية، Stop | إرسال ملف + مهارة + وضع Build داخل Forge |
| **Q3** | Sessions/Workspaces/Search/Memory | إغلاق كامل → استئناف كل شيء |
| **Q4** | **Workbench:** طرفية (PTY + خلفيات)، مستكشف، محرر، معاينة، تخطيطات | تنفيذ مهمة كاملة داخل التطبيق بلا خروجه |
| **Q5** | **Voice Layer:** wake دائم، barge-in، استكمال، موجات متغيرة، HUD | مقاطعة وسط الكلام ثم "كمّل" بنجاح |
| **Q6** | Knowledge Engine + اقتباسات + Attach/Embed | سؤال يُجاب من مستندك بمصدر |
| **Q7** | Library + Artifacts + Canvas | كل مخرج يظهر ويعاد استخدامه |
| **Q8** | Routines كاملة | Routine يومية تعمل وتُبلغ وتُسجّل |
| **Q9** | Tracking + Trace + Replay + Approvals | مراقبة Run حي + توجيه + Rollback |
| **Q10** | Skills Hub + MCP + APIs + CLI | تعديل مهارة يُحفظ + MCP يعمل |
| **Q11** | **Connectors + Channels** (Telegram/Discord/Slack/…) | خدمة OAuth متصلة + قناة تُكلّم كربون من الهاتف |
| **Q12** | Code Engine + Verifier + Checkpoints + Worktrees | مهمة برمجية تُنفَّذ وتُتحقَّق وتُرجَع |
| **Q13** | Subagents + Hooks + Eval + Plugins + Learning Loop | مهمة تُقسَّم + سيناريو تقييم يمر |
| **Q14** | Settings كاملة + Quick Bar + Auto-update + تلميع | كل الأسطح تعمل بهوية واحدة |
| **Q15** | (اختياري) Server/LAN + Web + Mobile | استخدام من جهاز آخر |

**الاعتماديات:** Q0→Q1→Q2→Q3 أساس. Q4 وQ5 بالتوازي مع Q6. Q7/Q8/Q9 بعد Q3. Q10/Q11 بعد Q2. Q12/Q13 بعد Q4.

### جدول التنفيذ الفعلي (جلسات، لا أسابيع)

> تنفيذ AI متوازٍ يضاعف السرعة أضعافًا، لكن لا يلغي **التحقق البشري، والتغليف، والاختبار على جهاز حقيقي، وموافقات الخدمات الخارجية**. لذلك الجدول بالأسفل هو الأسرع الواقعي، وأول تطبيق قابل للاستخدام يأتي في **يومين**.

| اليوم | التسليم |
|---|---|
| **1** | Q0 + Q1: تطبيق يفتح، اختصار، موديل يرد |
| **2** | Q2 + Q3: Composer كامل + جلسات محفوظة + ذاكرة |
| **3** | Q4: طرفية + مستكشف + محرر + معاينة |
| **4** | Q5: الطبقة الصوتية كاملة |
| **5** | Q6 + Q7: معرفة + مكتبة/Canvas |
| **6** | Q8 + Q9: Routines + Tracking |
| **7** | Q10: Skills/MCP/APIs/CLI |
| **8** | Q11: Connectors + Channels |
| **9** | Q12: Code Engine + Verifier + Checkpoints |
| **10** | Q13: Subagents/Eval/Plugins |
| **11** | Q14: إعدادات/تغليف/تحديث + E2E |
| **12–14** | تحصين، أداء، اختبارات جهاز حقيقي، وربط الخدمات التي تحتاج حساباتك |

**لماذا ليس يومين للكل؟** لأن ما يمكن أن ينهار في يومين هو *الواجهة والنواة* (Q0–Q3) — وهذا ما سأسلّمه فعلًا في أول يومين. أما الباقي فكل مرحلة فيه تحتاج تشغيلًا حقيقيًا (ميكروفون، طرفية، OAuth، تغليف) ولا يمكن اعتبارها "منتهية" بمجرد كتابة الكود.

### Definition of Done
1. `tsc --noEmit` = 0 · `lint` = 0 · `vitest` أخضر.
2. E2E واحد على الأقل لكل مسار رئيسي جديد.
3. لا TODO في مسار مستخدم.
4. تحديث هذا المستند + `docs/status.md` بحالة أمينة.
5. قياس أداء: فتح نافذة ≤ 3s، خمول ≤ 300MB، استعلام جلسة ≤ 50ms على 10k رسالة.

---

# 15. الحدود والمخاطر (بصراحة)

1. **Routines لا تعمل والحاسوب مغلق.** السياسة: تعويض عند الاستيقاظ أو تجاهل، مع إشعار واضح.
2. **OAuth يحتاج تطبيقًا مسجلًا لكل خدمة** (client id/secret). وغير الداعم يُضاف بمفتاح.
3. **الإشعارات:** Desktop + Telegram. البريد/Webhook إعداد إضافي.
4. **Playwright** يحمّل Chromium (~150MB)؛ يمكن استخدام Chrome المثبت بدلًا منه.
5. **التقاط الشاشة** مطفأ افتراضيًا ويحتاج تفعيلًا صريحًا.
6. **الذاكرة التلقائية** تحتاج مراجعة بشرية وإلا تتراكم أخطاء.
7. **الترحيل من النظام القديم** اختياري، بيانات فقط، وقد يفقد بعض الحقول غير القابلة للمعالجة.
8. **الجدول:** التنفيذ بالذكاء الاصطناعي يضغط العمل إلى **12–14 يوم عمل مركّز** (أو 6–8 أيام تقويمية بتشغيل وكلاء متوازيين)، وليس يومين لكل شيء. أول تطبيق قابل للاستخدام في يومين (Q0–Q3). ما يستهلك الوقت الحقيقي: التحقق على جهازك، تسجيل تطبيقات OAuth، تغليف/توقيع التطبيق، واختبار الميكروفون والقنوات.
9. **لا وعود ذكاء:** جودة النتائج تعتمد على الموديل المربوط؛ ما نضمنه هو النظام والتحكم والقابلية للاستئناف والقياس.

---

# 16. المسرد

| المصطلح | المعنى |
|---|---|
| Workspace | حاوية: تعليمات + معرفة + جلسات + ملفات + صلاحيات |
| Thread | محادثة داخل Workspace |
| Run | تنفيذ واحد (رسالة/Mission/Routine) |
| Routine | مهمة مجدولة |
| Tracking | غرفة المراقبة |
| Checkpoint | نقطة رجوع |
| Verifier | طبقة منع الادعاء الكاذب |
| Trace | سجل خطوات قابل للإعادة |
| Skill | حزمة خبرة/أدوات تُحمَّل عند الطلب |
| Plugin | امتداد خارجي معزول |
