// Headless integration check: generate a wav, load it on deck A, play it,
// set a cue, and assert the app stays error-free. Requires a running backend.
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const backendDir = path.join(root, "backend");
const libraryDir = path.join(root, "library");
const id = "smoke0000001";
const title = "Smoke Test Tone";
const wavPath = path.join(libraryDir, `${id}.wav`);
const url = process.env.DJ_URL || "http://127.0.0.1:8765";
const port = 9231;

const candidates = [
  process.env.CHROME_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter(Boolean);
const chromePath = candidates.find((p) => fs.existsSync(p));
if (!chromePath) {
  console.error("Chrome not found; set CHROME_PATH to its executable.");
  process.exit(1);
}
const health = await fetch(`${url}/api/health`).then((r) => r.json()).catch(() => null);
if (!health) {
  console.error(`Backend not reachable at ${url}. Start it first (launch-dj.ps1).`);
  process.exit(1);
}

function writeWav() {
  const rate = 44100;
  const samples = rate * 4;
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + samples * 2, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24);
  buffer.writeUInt32LE(rate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) {
    buffer.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 12000), 44 + i * 2);
  }
  fs.mkdirSync(libraryDir, { recursive: true });
  fs.writeFileSync(wavPath, buffer);
}

function addDbRow() {
  execFileSync("python", ["-c",
    `import db; db.upsert_track({'id': '${id}', 'title': '${title}', `
    + `'uploader': 'smoke', 'duration': 4.0, 'file': '${id}.wav'})`,
  ], { cwd: backendDir, stdio: "ignore" });
}

async function cleanup() {
  await fetch(`${url}/api/tracks/${id}`, { method: "DELETE" }).catch(() => {});
  try {
    execFileSync("python", ["-c", `import db; db.delete_track('${id}')`],
      { cwd: backendDir, stdio: "ignore" });
  } catch {}
  for (const suffix of [".wav", ".json"]) {
    fs.rmSync(path.join(libraryDir, `${id}${suffix}`), { force: true });
  }
  try {
    const session = await (await fetch(`${url}/api/session`)).json();
    if (session.cuesByTrack) {
      delete session.cuesByTrack[id];
      if (!Object.keys(session.cuesByTrack).length) delete session.cuesByTrack;
    }
    if (session.stems && !Object.keys(session.stems).length) delete session.stems;
    if (session.deckTracks) {
      const next = session.deckTracks.map((x) => (x === id ? null : x));
      if (next.every((x) => !x)) delete session.deckTracks;
      else session.deckTracks = next;
    }
    await fetch(`${url}/api/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(session),
    });
  } catch {}
}

const profile = path.join(process.env.TEMP || "/tmp", `youtubedj-smoke-${Date.now()}`);
const chrome = spawn(chromePath, [
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  "--headless=new", "--window-size=1440,900", "--no-first-run",
  "--no-default-browser-check", "--autoplay-policy=no-user-gesture-required", url,
], { stdio: "ignore" });
process.on("exit", () => { try { chrome.kill(); } catch {} });

async function connect() {
  for (let i = 0; i < 100; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch {}
    await sleep(200);
  }
  throw new Error("no Chrome page target");
}

let created = false;
let socket = null;
try {
  writeWav();
  addDbRow();
  created = true;

  const page = await connect();
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  socket = ws;
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let nextId = 0;
  const pending = new Map();
  const errors = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result);
    } else if (msg.method === "Runtime.exceptionThrown") {
      errors.push(msg.params.exceptionDetails?.text || "exception");
    } else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
      errors.push(msg.params.args?.map((a) => a.value || a.description).join(" "));
    }
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const mid = ++nextId;
    pending.set(mid, { res, rej });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", {
      expression, returnByValue: true, userGesture: true,
    });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result?.value;
  };
  const waitFor = async (expression) => {
    for (let i = 0; i < 120; i++) {
      if (await evaluate(expression)) return true;
      await sleep(200);
    }
    return false;
  };
  await send("Runtime.enable");

  const listed = await waitFor(
    `[...document.querySelectorAll('.library li')].some((li) => li.textContent.includes('${title}'))`
  );
  await evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => /enable audio/i.test(x.textContent));
    if (b) b.click();
  })()`);
  const loadedToA = await evaluate(`(() => {
    const li = [...document.querySelectorAll('.library li')]
      .find((x) => x.textContent.includes('${title}'));
    const b = li && [...li.querySelectorAll('button')].find((x) => x.textContent.trim() === 'TO A');
    if (!b) return false;
    b.click();
    return true;
  })()`);
  const deckLoaded = await waitFor(
    "!!document.querySelector('.deck-a') && !document.querySelector('.deck-a .deck-empty')"
  );
  const playButton = await evaluate(`(() => {
    const b = document.querySelector('.deck-a .transport-buttons .play');
    if (!b) return 'no-button';
    const before = { label: b.textContent.trim(), disabled: b.disabled };
    b.click();
    return before;
  })()`);
  await sleep(150);
  const playImmediate = await evaluate(
    "document.querySelector('.deck-a .transport-buttons .play')?.textContent.trim()"
  );
  await sleep(700);
  const playing = await evaluate(`(() => {
    const b = document.querySelector('.deck-a .transport-buttons .play');
    return { label: b?.textContent.trim(), className: b?.className, disabled: b?.disabled };
  })()`);
  await evaluate("document.querySelector('.deck-a .hotcues button')?.click()");
  await sleep(200);
  const cueSet = await evaluate(
    "document.querySelector('.deck-a .hotcues button')?.classList.contains('set')"
  );

  const deleteButton = `(() => {
    const li = [...document.querySelectorAll('.library li')]
      .find((x) => x.textContent.includes('${title}'));
    const b = li && [...li.querySelectorAll('button')].find((x) => /^(DEL|SURE\\?)$/.test(x.textContent.trim()));
    if (!b) return null;
    b.click();
    return true;
  })()`;
  await evaluate(deleteButton);
  await sleep(150);
  const confirm = await evaluate(`(() => {
    const li = [...document.querySelectorAll('.library li')]
      .find((x) => x.textContent.includes('${title}'));
    const b = li && [...li.querySelectorAll('button')].find((x) => /^(DEL|SURE\\?)$/.test(x.textContent.trim()));
    return { label: b?.textContent.trim(), stillListed: !!li };
  })()`);
  await evaluate(deleteButton);
  await sleep(600);
  const removed = await evaluate(
    `![...document.querySelectorAll('.library li')].some((li) => li.textContent.includes('${title}'))`
  );

  const ok = listed && loadedToA && deckLoaded && playing.label === "PAUSE" && cueSet
    && confirm.label === "SURE?" && confirm.stillListed && removed && !errors.length;
  console.log(JSON.stringify({
    listed, loadedToA, deckLoaded, playButton, playImmediate, playing, cueSet,
    confirm, removed, errors, ok,
  }, null, 2));
  process.exitCode = ok ? 0 : 1;
} catch (e) {
  console.error("smoke failed:", e);
  process.exitCode = 1;
} finally {
  if (socket && socket.readyState !== WebSocket.CLOSED) socket.close();
  chrome.kill();
  await sleep(800);
  if (created) await cleanup();
  process.exit();
}
