/** The phone client, served by the core over the local network. It stores only the
 *  device secret the machine issued; the password never leaves the pairing request. */
export const REMOTE_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="theme-color" content="#07090c" />
<title>Carbon Remote</title>
<style>
  :root { color-scheme: dark; --bg:#07090c; --panel:#10151c; --line:#1d242e; --text:#e8edf4; --muted:#8b98a9; --accent:#58c6ff; }
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  body { margin:0; font: 15px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; background:var(--bg); color:var(--text); }
  header { position:sticky; top:0; display:flex; align-items:center; gap:10px; padding:14px 16px; background:rgba(7,9,12,.9); backdrop-filter:blur(12px); border-bottom:1px solid var(--line); }
  header strong { font-weight:600; letter-spacing:.02em; }
  header small { color:var(--muted); margin-left:auto; }
  .dot { width:8px; height:8px; border-radius:50%; background:#3ad17a; box-shadow:0 0 10px #3ad17a; }
  main { padding:16px; padding-bottom:110px; }
  .card { background:var(--panel); border:1px solid var(--line); border-radius:16px; padding:16px; margin-bottom:14px; }
  h1 { font-size:19px; margin:0 0 6px; font-weight:600; }
  p.hint { color:var(--muted); margin:0 0 14px; font-size:13px; }
  label { display:block; font-size:12px; color:var(--muted); margin:12px 0 6px; }
  input, button { font:inherit; }
  input { width:100%; padding:12px 14px; border-radius:12px; border:1px solid var(--line); background:#0b1016; color:var(--text); }
  button { padding:12px 16px; border-radius:12px; border:0; background:var(--accent); color:#04121b; font-weight:600; width:100%; margin-top:14px; }
  button:disabled { opacity:.5; }
  .msg { max-width:88%; padding:10px 13px; border-radius:14px; margin:8px 0; white-space:pre-wrap; word-wrap:break-word; }
  .msg.user { margin-left:auto; background:#133146; }
  .msg.assistant { background:var(--panel); border:1px solid var(--line); }
  .msg.pending { color:var(--muted); font-style:italic; }
  .composer { position:fixed; left:0; right:0; bottom:0; display:flex; gap:8px; padding:12px 14px 20px; background:linear-gradient(transparent, #07090c 30%); }
  .composer input { flex:1; }
  .composer button { width:auto; margin:0; padding:12px 18px; }
  .row { display:flex; gap:8px; }
  .row button { flex:1; }
  .chip { display:inline-block; padding:4px 9px; border-radius:99px; border:1px solid var(--line); color:var(--muted); font-size:12px; margin:0 6px 6px 0; }
  .error { color:#ff8f8f; font-size:13px; margin-top:10px; min-height:18px; }
</style>
</head>
<body>
<header><span class="dot" id="dot" style="display:none"></span><strong>Carbon</strong><small id="who">not connected</small></header>
<main>
  <section id="gate" class="card">
    <h1>Pair this phone</h1>
    <p class="hint">Scan the QR code on the Carbon window, then confirm the password that protects this machine.</p>
    <label for="name">This device</label>
    <input id="name" placeholder="Phone" autocomplete="off" />
    <label for="password">Password</label>
    <input id="password" type="password" placeholder="Remote password" autocomplete="current-password" />
    <button id="connect">Connect</button>
    <div class="error" id="gateError"></div>
  </section>

  <section id="chat" style="display:none">
    <div class="card">
      <h1 id="threadTitle">New conversation</h1>
      <p class="hint" id="threadHint">Ask Carbon anything; replies use the same engine and memory as the desktop.</p>
      <div class="row">
        <button id="newChat" style="background:transparent;border:1px solid var(--line);color:var(--text)">New chat</button>
        <button id="forget" style="background:transparent;border:1px solid var(--line);color:#ff9c9c">Forget device</button>
      </div>
      <div class="error" id="chatError"></div>
    </div>
    <div id="messages"></div>
  </section>
</main>
<div class="composer" id="composer" style="display:none">
  <input id="text" placeholder="Message Carbon…" autocomplete="off" />
  <button id="send">Send</button>
</div>
<script>
(() => {
  const params = new URLSearchParams(location.search);
  const token = params.get("token") || "";
  const storeKey = "carbon.remote.device";
  const $ = (id) => document.getElementById(id);
  let device = null;
  try { device = JSON.parse(localStorage.getItem(storeKey) || "null"); } catch { device = null; }
  let threadId = null;
  let lastSignature = "";
  let timer = null;

  const headers = () => ({ "content-type": "application/json", "x-carbon-device": device.id, "x-carbon-secret": device.secret });

  const showChat = () => {
    $("gate").style.display = "none";
    $("chat").style.display = "block";
    $("composer").style.display = "flex";
    $("dot").style.display = "block";
    $("who").textContent = device.name;
    poll();
    timer = setInterval(poll, 1600);
  };

  const connect = async () => {
    $("gateError").textContent = "";
    if (!token) { $("gateError").textContent = "Open this page from the QR code so it carries a pairing token."; return; }
    $("connect").disabled = true;
    try {
      const res = await fetch("/api/remote/pair", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, name: $("name").value.trim() || "Phone", password: $("password").value }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Pairing failed");
      device = { id: data.id, secret: data.secret, name: $("name").value.trim() || "Phone" };
      localStorage.setItem(storeKey, JSON.stringify(device));
      history.replaceState(null, "", location.pathname);
      showChat();
    } catch (error) {
      $("gateError").textContent = error.message;
    } finally {
      $("connect").disabled = false;
    }
  };

  const render = (data) => {
    $("threadTitle").textContent = data.thread ? data.thread.title : "New conversation";
    const list = $("messages");
    const signature = JSON.stringify([data.messages.map((m) => m.id), data.running]);
    if (signature === lastSignature) return;
    lastSignature = signature;
    list.innerHTML = "";
    for (const message of data.messages) {
      if (message.role !== "user" && message.role !== "assistant") continue;
      const row = document.createElement("div");
      row.className = "msg " + message.role;
      row.textContent = message.content;
      list.appendChild(row);
    }
    if (data.running) {
      const row = document.createElement("div");
      row.className = "msg assistant pending";
      row.textContent = "Carbon is thinking…";
      list.appendChild(row);
    }
    window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" });
  };

  const poll = async () => {
    if (!device) return;
    try {
      let target = threadId;
      if (!target) {
        const res = await fetch("/api/remote/threads", { headers: headers() });
        if (res.status === 401) return forget();
        const threads = await res.json();
        target = Array.isArray(threads) && threads[0] ? threads[0].id : null;
      }
      if (!target) {
        $("threadTitle").textContent = "New conversation";
        $("messages").innerHTML = "";
        return;
      }
      const res = await fetch("/api/remote/threads/" + encodeURIComponent(target) + "/messages", { headers: headers() });
      if (res.status === 401) return forget();
      const data = await res.json();
      if (!data.thread) return;
      threadId = data.thread.id;
      render(data);
    } catch { /* a phone losing Wi-Fi is normal */ }
  };

  const send = async () => {
    const text = $("text").value.trim();
    if (!text || !device) return;
    $("text").value = "";
    $("chatError").textContent = "";
    $("send").disabled = true;
    try {
      const res = await fetch("/api/remote/send", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ text, ...(threadId ? { threadId } : {}) }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not send");
      threadId = data.threadId;
      lastSignature = "";
      poll();
    } catch (error) {
      $("chatError").textContent = error.message;
    } finally {
      $("send").disabled = false;
    }
  };

  const forget = () => {
    localStorage.removeItem(storeKey);
    device = null;
    threadId = null;
    clearInterval(timer);
    $("gate").style.display = "block";
    $("chat").style.display = "none";
    $("composer").style.display = "none";
    $("dot").style.display = "none";
    $("who").textContent = "not connected";
  };

  $("connect").addEventListener("click", connect);
  $("send").addEventListener("click", send);
  $("text").addEventListener("keydown", (event) => { if (event.key === "Enter") send(); });
  $("newChat").addEventListener("click", () => { threadId = null; lastSignature = ""; $("messages").innerHTML = ""; $("threadTitle").textContent = "New conversation"; });
  $("forget").addEventListener("click", forget);

  if (device) showChat();
})();
</script>
</body>
</html>
`;
