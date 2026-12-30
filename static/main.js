(() => {
  "use strict";

  const SR = 22050;
  const MAX_REC_SECONDS = 15;
  const MAX_AUDIO_SECONDS = 30;

  const MODES = {
    full: { name: "Toàn đoạn (tối đa 30s)", maxSec: 30 },
    "3s": { name: "Đoạn 3 giây giữa", maxSec: 3 },
    "10s": { name: "Đoạn 10 giây giữa", maxSec: 10 }
  };

  const STEPS = ["Input", "Tiền xử lý", "Tách HPSS", "57 Đặc trưng", "Scaler", "Phân loại", "Kết quả"];

  const GENRE_META = {
    blues:     { vi: "Nhạc Blues",        desc: "Giai điệu trầm lắng, cảm xúc, thang âm blue",      icon: "♫", bg: "#60a5fa" },
    classical: { vi: "Nhạc Cổ điển",      desc: "Dàn nhạc giao hưởng, piano, violin, dải động rộng", icon: "𝄞", bg: "#c084fc" },
    country:   { vi: "Nhạc Đồng quê",     desc: "Guitar acoustic, banjo, nhịp kể chuyện mộc mạc",    icon: "♪", bg: "#fbbf24" },
    disco:     { vi: "Nhạc Disco",        desc: "Tiết tấu 4/4 sôi động, bass nảy, không khí vũ trường", icon: "✦", bg: "#f472b6" },
    hiphop:    { vi: "Nhạc Hip-Hop",      desc: "Nhịp beat trống rõ, bass sâu, phần rap tiết tấu",   icon: "◈", bg: "#fb923c" },
    jazz:      { vi: "Nhạc Jazz",         desc: "Ngẫu hứng, kèn đồng, hợp âm phong phú và uyển chuyển", icon: "♭", bg: "#38bdf8" },
    metal:     { vi: "Nhạc Metal",        desc: "Guitar distortion dày, trống dồn dập, năng lượng cao", icon: "⚡", bg: "#f87171" },
    pop:       { vi: "Nhạc Pop",          desc: "Giai điệu bắt tai, cấu trúc gọn, cân bằng dễ nghe",  icon: "★", bg: "#4ddbe8" },
    reggae:    { vi: "Nhạc Reggae",       desc: "Nhịp phách lệch (off-beat), bass ấm, thư thái",     icon: "◉", bg: "#5be3a0" },
    rock:      { vi: "Nhạc Rock",         desc: "Guitar điện, trống mạnh mẽ, sắc thái bùng nổ",      icon: "▲", bg: "#a47bff" }
  };
  const GENRES = Object.keys(GENRE_META);

  const $ = (s) => document.querySelector(s);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clamp = (v, a = 0, b = 100) => Math.min(b, Math.max(a, v));
  const mmss = (s) => String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(Math.floor(s % 60)).padStart(2, "0");
  const fmtPct = (v) => (Number.isInteger(Math.round(v * 10) / 10) ? Math.round(v) : v.toFixed(1)) + "%";

  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === "text") n.textContent = v;
      else n.setAttribute(k, v);
    }
    kids.forEach((c) => n.append(c));
    return n;
  }

  function mulberry32(a) {
    return () => {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function genreMeta(name) {
    const key = String(name || "").toLowerCase();
    return GENRE_META[key] || { vi: "Thể loại nhạc", desc: "Phân loại từ đặc trưng âm thanh", icon: "♪", bg: "#7fe4d3" };
  }

  const S = { mode: "full", busy: false, recording: false, api: { reachable: false, ready: false } };

  const stepsEl = $("#steps");
  STEPS.forEach((name, i) => {
    stepsEl.append(
      el("li", { class: "step", "data-state": "pending" },
        el("span", { class: "dot num", text: String(i + 1) }),
        el("span", { text: name })
      )
    );
  });

  function setStep(n) {
    [...stepsEl.children].forEach((li, i) => {
      li.dataset.state = i < n ? "done" : i === n ? "active" : "pending";
    });
  }

  function drawDonut(list) {
    const svg = $("#donut");
    const legend = $("#donutLegend");
    svg.replaceChildren();
    legend.replaceChildren();

    const r = 66, C = 2 * Math.PI * r;
    const top3 = list.slice(0, 3);
    const otherVal = clamp(100 - top3.reduce((acc, x) => acc + x.confidence, 0), 0, 100);
    const palette = ["--cyan", "--pink", "--violet", "--bar-dim"];

    const segs = top3.map((item, i) => ({
      label: item.genre.charAt(0).toUpperCase() + item.genre.slice(1),
      sub: genreMeta(item.genre).vi,
      value: clamp(item.confidence, 0, 100),
      color: palette[i]
    }));
    if (otherVal > 0.05) {
      segs.push({
        label: "7 thể loại khác",
        sub: "Tổng xác suất còn lại",
        value: otherVal,
        color: "--bar-dim"
      });
    }

    let acc = 0;
    segs.forEach((seg) => {
      if (seg.value <= 0) return;
      const len = C * (seg.value / 100);
      const gap = segs.length > 1 && len > 3 ? 2 : 0;
      const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      c.setAttribute("cx", 100);
      c.setAttribute("cy", 100);
      c.setAttribute("r", r);
      c.setAttribute("stroke", `var(${seg.color})`);
      c.setAttribute("stroke-dasharray", `${Math.max(0.5, len - gap)} ${C - Math.max(0.5, len - gap)}`);
      c.setAttribute("stroke-dashoffset", String(-acc));
      svg.append(c);
      acc += len;
    });

    const top = list[0];
    $("#donutValue").textContent = top ? fmtPct(top.confidence) : "—";
    $("#donutLabel").textContent = top ? top.genre.toUpperCase() : "chưa có";

    segs.forEach((seg) => {
      const dot = el("i");
      dot.style.background = `var(${seg.color})`;
      const pct = el("b", { text: fmtPct(seg.value) });
      pct.style.color = seg.color === "--bar-dim" ? "var(--on-panel-soft)" : `var(${seg.color})`;
      legend.append(
        el("div", { class: "leg" },
          dot,
          el("strong", { text: seg.label }),
          pct,
          el("small", { text: seg.sub })
        )
      );
    });
  }

  let lastList = [];
  function drawChart(list) {
    lastList = list;
    const svg = $("#chart"), NS = "http://www.w3.org/2000/svg", box = svg.parentElement;
    svg.replaceChildren();

    const L = 38, R = 10, T = 22, B = 52;
    const W = Math.max(280, Math.round(box.clientWidth));
    const H = Math.max(220, Math.round(box.clientHeight));
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);

    const pw = W - L - R, ph = H - T - B;
    const items = list.slice(0, 10);
    const n = Math.max(1, items.length);
    const slot = pw / n, bw = slot * 0.66;

    const maxConf = items.reduce((m, x) => Math.max(m, x.confidence), 0);
    const yMax = maxConf <= 38 ? 40 : maxConf <= 58 ? 60 : maxConf <= 78 ? 80 : 100;
    const step = yMax / 4;
    const ticks = [0, step, step * 2, step * 3, yMax];
    const y = (v) => T + ph * (1 - clamp(v, 0, yMax) / yMax);

    const add = (tag, attrs, text) => {
      const e = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
      if (text != null) e.textContent = text;
      svg.append(e);
      return e;
    };

    ticks.forEach((t) => {
      add("line", { class: "gl", x1: L, x2: W - R, y1: y(t), y2: y(t) });
      add("text", { x: L - 6, y: y(t) + 4, "text-anchor": "end" }, `${t}%`);
    });

    items.forEach((item, i) => {
      const v = clamp(item.confidence, 0, 100);
      const x = L + slot * i + (slot - bw) / 2;
      const top = y(v);
      const cls = i === 0 ? "hi" : i < 3 ? "mid" : "rest";
      add("rect", { class: cls, x, y: top, width: bw, height: Math.max(0, y(0) - top), rx: 3 });
      add("text", { class: "val", x: x + bw / 2, y: top - 6, "text-anchor": "middle" }, Math.round(v) + "%");
      const lx = x + bw / 2 + 2;
      const ly = H - B + 12;
      add("text", {
        class: "gx",
        x: lx,
        y: ly,
        "text-anchor": "end",
        transform: `rotate(-32 ${lx} ${ly})`
      }, item.genre);
    });
  }

  function ytGenreLink(genre) {
    return "https://www.youtube.com/results?search_query=" + encodeURIComponent(genre + " music mix");
  }

  function renderResults(list, kind, extra) {
    const box = $("#list");
    box.replaceChildren();

    list.slice(0, 3).forEach((r, i) => {
      const meta = genreMeta(r.genre);
      const thumb = el("span", { class: "thumb", "aria-hidden": "true", text: meta.icon });
      thumb.style.background = meta.bg;

      const bar = el("i");
      bar.dataset.w = clamp(r.confidence, 0, 100);
      const confBar = el("div", { class: "gmeter" },
        el("div", { class: "gmeter-head" },
          el("span", { text: "Độ tin cậy dự đoán" }),
          el("b", { class: "num", text: r.confidence.toFixed(1) + "%" })
        ),
        el("span", { class: "track" }, bar)
      );

      const play = el("a", {
        class: "play",
        href: ytGenreLink(r.genre),
        target: "_blank",
        rel: "noopener",
        "aria-label": "Nghe nhạc thể loại " + r.genre + " trên YouTube"
      });
      play.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5Z"/></svg>';

      box.append(
        el("article", { class: "result", "data-rank": String(i + 1) },
          el("span", { class: "rank num", text: String(i + 1).padStart(2, "0") }),
          thumb,
          el("div", { class: "meta" },
            el("h3", { class: "song", text: r.genre.toUpperCase() }),
            el("p", { class: "artist", text: meta.vi + " · " + meta.desc })
          ),
          confBar,
          el("div", { class: "end" },
            el("div", { class: "score" },
              el("strong", { class: "num", text: Math.round(r.confidence) + "%" }),
              el("small", { text: "xác suất" })
            ),
            play
          )
        )
      );
    });

    requestAnimationFrame(() => requestAnimationFrame(() => {
      box.querySelectorAll(".track i").forEach((b) => { b.style.width = b.dataset.w + "%"; });
    }));

    drawDonut(list);
    drawChart(list);

    const badge = $("#badge");
    badge.dataset.kind = kind;
    if (kind === "model") badge.textContent = "Model · " + extra + " ms";
    else if (kind === "demo") badge.textContent = "Demo · kết quả mô phỏng";
    else badge.textContent = "Mẫu giao diện";
  }

  function sampleResults() {
    const preset = [
      ["rock", 46.5], ["metal", 18.0], ["blues", 11.5], ["country", 6.5], ["pop", 5.0],
      ["disco", 4.0], ["jazz", 3.5], ["reggae", 2.5], ["hiphop", 1.5], ["classical", 1.0]
    ];
    return preset.map(([genre, confidence]) => ({ genre, confidence }));
  }

  function demoClassify(samples) {
    let h = samples.length | 0;
    for (let i = 0; i < samples.length; i += 127) {
      h = (Math.imul(h, 31) + Math.floor((samples[i] + 1) * 1e4)) | 0;
    }
    const rng = mulberry32(h);
    const weights = GENRES.map((genre) => ({ genre, w: Math.pow(rng() + 0.05, 2.4) }));
    const total = weights.reduce((s, x) => s + x.w, 0);
    return weights
      .map((x) => ({ genre: x.genre, confidence: Math.round((x.w / total) * 1000) / 10 }))
      .sort((a, b) => b.confidence - a.confidence);
  }

  async function toMono22k(arrayBuffer) {
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = new AC();
    let buf;
    try { buf = await ctx.decodeAudioData(arrayBuffer.slice(0)); }
    finally { ctx.close && ctx.close(); }
    const duration = Math.min(buf.duration, MAX_AUDIO_SECONDS);
    const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(duration * SR)), SR);
    const src = off.createBufferSource();
    src.buffer = buf;
    src.connect(off.destination);
    src.start(0, 0, duration);
    const out = await off.startRendering();
    return out.getChannelData(0);
  }

  function sliceByMode(samples) {
    const maxLen = MODES[S.mode].maxSec * SR;
    if (samples.length <= maxLen) return samples;
    if (S.mode === "full") return samples.slice(0, maxLen);
    const start = Math.floor((samples.length - maxLen) / 2);
    return samples.slice(start, start + maxLen);
  }

  function encodeWav(f32) {
    const buf = new ArrayBuffer(44 + f32.length * 2), v = new DataView(buf);
    const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    w(0, "RIFF");
    v.setUint32(4, 36 + f32.length * 2, true);
    w(8, "WAVEfmt ");
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, SR, true);
    v.setUint32(28, SR * 2, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    w(36, "data");
    v.setUint32(40, f32.length * 2, true);
    for (let i = 0; i < f32.length; i++) {
      v.setInt16(44 + i * 2, Math.round(clamp(f32[i], -1, 1) * 32767), true);
    }
    return new Blob([buf], { type: "audio/wav" });
  }

  function preprocess(x) {
    let peak = 0;
    for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
    if (peak < 1e-4) return x;
    const g = 0.95 / peak;
    const y = x.map((s) => s * g);
    const F = Math.round(SR * 0.01);
    const thr = 0.02;
    const loud = (i) => {
      let m = 0;
      for (let k = i; k < Math.min(i + F, y.length); k++) m = Math.max(m, Math.abs(y[k]));
      return m > thr;
    };
    let a = 0, b = y.length;
    while (a < b - F && !loud(a)) a += F;
    while (b > a + F && !loud(b - F)) b -= F;
    return b - a > SR * 0.5 ? y.slice(a, b) : y;
  }

  function synthSample() {
    const dur = 3.6;
    const n = Math.round(dur * SR);
    const out = new Float32Array(n);
    const chords = [
      [110, 164.81, 220, 261.63],
      [87.31, 130.81, 174.61, 220],
      [98.00, 146.83, 196.00, 246.94],
      [110, 164.81, 220, 261.63]
    ];
    const barLen = n / chords.length;
    const beatLen = SR * 0.45;
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      const cIdx = Math.min(chords.length - 1, Math.floor(i / barLen));
      const notes = chords[cIdx];
      let val = 0;
      for (let k = 0; k < notes.length; k++) {
        val += Math.sin(2 * Math.PI * notes[k] * t) * (k === 0 ? 0.35 : 0.14);
      }
      const beatPos = (i % beatLen) / SR;
      const kickEnv = Math.exp(-beatPos * 18);
      const kick = Math.sin(2 * Math.PI * (55 + 90 * Math.exp(-beatPos * 28)) * beatPos) * kickEnv * 0.55;
      out[i] = clamp(val * 0.65 + kick, -0.95, 0.95);
    }
    return out;
  }

  const cv = $("#wave"), g = cv.getContext("2d");
  let env = (() => {
    const r = mulberry32(7);
    return Array.from({ length: 80 }, (_, i) => 0.2 + 0.7 * Math.abs(Math.sin(i / 5.5) * (0.5 + 0.5 * r())));
  })();

  function sizeCanvas() {
    const d = window.devicePixelRatio || 1, b = cv.getBoundingClientRect();
    cv.width = Math.max(1, Math.round(b.width * d));
    cv.height = Math.max(1, Math.round(b.height * d));
    draw();
  }
  function barCount() { return Math.max(10, Math.floor(cv.clientWidth / 7)); }
  function draw() {
    const d = window.devicePixelRatio || 1, w = cv.width, h = cv.height, n = barCount();
    g.clearRect(0, 0, w, h);
    g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--cyan").trim() || "#4ddbe8";
    const bw = 4 * d, gap = 3 * d, total = n * (bw + gap) - gap;
    let x = (w - total) / 2;
    for (let i = 0; i < n; i++) {
      const v = env.length ? env[Math.min(env.length - 1, Math.floor(i * env.length / n))] : 0.1;
      const bh = Math.max(4 * d, v * h * 0.92);
      g.beginPath();
      (g.roundRect ? g.roundRect(x, (h - bh) / 2, bw, bh, bw / 2) : g.rect(x, (h - bh) / 2, bw, bh));
      g.fill();
      x += bw + gap;
    }
  }
  function envelopeOf(samples, n = 96) {
    const out = [], step = Math.max(1, Math.floor(samples.length / n));
    for (let i = 0; i < n; i++) {
      let m = 0;
      for (let k = i * step; k < Math.min(samples.length, (i + 1) * step); k++) m = Math.max(m, Math.abs(samples[k]));
      out.push(m);
    }
    const mx = Math.max(...out, 1e-6);
    return out.map((v) => Math.max(0.06, v / mx));
  }
  new ResizeObserver(sizeCanvas).observe(cv);
  new ResizeObserver(() => { if (lastList.length) drawChart(lastList); }).observe($("#chart").parentElement);

  const micBtn = $("#micBtn"), stopBtn = $("#stopBtn"), clock = $("#clock");
  let stream = null, rec = null, chunks = [], t0 = 0, timer = 0, raf = 0, audioCtx = null;
  const notice = (t) => { $("#notice").textContent = t || ""; };

  function setBusy(b) {
    S.busy = b;
    [micBtn, stopBtn, $("#uploadBtn"), $("#sampleBtn")].forEach((x) => { x.disabled = b; });
    document.querySelectorAll(".mode").forEach((m) => { m.disabled = b; });
  }
  function setRecUi(on) {
    S.recording = on;
    $("#uploadBtn").disabled = on || S.busy;
    $("#sampleBtn").disabled = on || S.busy;
    document.querySelectorAll(".mode").forEach((m) => { m.disabled = on || S.busy; });
    micBtn.dataset.rec = on ? "1" : "0";
    clock.dataset.rec = on ? "1" : "0";
    micBtn.setAttribute("aria-label", on ? "Dừng ghi âm" : "Bắt đầu ghi âm");
    stopBtn.textContent = on ? "Dừng" : "Ghi âm";
  }

  async function startRec() {
    if (S.busy) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
      notice("Trình duyệt không hỗ trợ ghi âm trực tiếp. Hãy tải file âm thanh lên hoặc dùng mẫu.");
      return;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false } });
    } catch (e) {
      notice("Không mở được micro. Hãy kiểm tra quyền truy cập hoặc tải file âm thanh lên.");
      return;
    }
    notice("");
    chunks = [];
    rec = new MediaRecorder(stream);
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = onRecStop;

    const AC = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AC();
    const an = audioCtx.createAnalyser();
    an.fftSize = 1024;
    audioCtx.createMediaStreamSource(stream).connect(an);
    const buf = new Uint8Array(an.fftSize);
    let live = [], last = 0;

    const tick = (now) => {
      raf = requestAnimationFrame(tick);
      if (now - last < 45) return;
      last = now;
      an.getByteTimeDomainData(buf);
      let m = 0;
      for (let i = 0; i < buf.length; i++) m = Math.max(m, Math.abs(buf[i] - 128) / 128);
      live.push(Math.min(1, 0.08 + m * 2.2));
      const n = barCount();
      if (live.length > n) live = live.slice(-n);
      env = live;
      draw();
    };
    rec.start();
    t0 = performance.now();
    setRecUi(true);
    timer = setInterval(() => {
      const s = (performance.now() - t0) / 1000;
      $("#clockText").textContent = mmss(s);
      if (s >= MAX_REC_SECONDS) stopRec();
    }, 100);
    raf = requestAnimationFrame(tick);
  }

  function stopRec() {
    if (!rec || rec.state === "inactive") return;
    clearInterval(timer);
    cancelAnimationFrame(raf);
    rec.stop();
    stream.getTracks().forEach((t) => t.stop());
    audioCtx && audioCtx.close && audioCtx.close();
    setRecUi(false);
  }

  async function onRecStop() {
    const blob = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
    try { await analyse(await toMono22k(await blob.arrayBuffer())); }
    catch (e) { notice("Không đọc được bản ghi. Hãy thử lại."); setBusy(false); }
  }

  async function callApi(samples) {
    const fd = new FormData();
    fd.append("file", encodeWav(samples), "query.wav");
    const t = performance.now();
    const r = await fetch("/api/predict", { method: "POST", body: fd });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || "HTTP " + r.status);
    const j = await r.json();
    const list = (j.results || [])
      .map((x) => {
        const raw = Number(x.confidence);
        const pct = Number.isFinite(raw) ? (raw <= 1 && (j.confidence == null || j.confidence <= 1) ? raw * 100 : raw) : 0;
        return {
          genre: String(x.genre || "unknown").toLowerCase(),
          confidence: clamp(Math.round(pct * 100) / 100, 0, 100)
        };
      })
      .sort((a, b) => b.confidence - a.confidence);
    if (!list.length) throw new Error("Model không trả về kết quả thể loại.");
    return {
      list,
      ms: Math.round(j.latency_ms != null ? j.latency_ms : performance.now() - t)
    };
  }

  async function analyse(raw) {
    setBusy(true);
    notice("");

    const sliced = sliceByMode(raw);
    const dur = sliced.length / SR;
    $("#factAudio").textContent = dur.toFixed(1) + " s · 22.05 kHz · mono";
    $("#clockText").textContent = mmss(dur);
    env = envelopeOf(sliced);
    draw();

    setStep(0); await sleep(180);
    setStep(1);
    const clean = preprocess(sliced);
    await sleep(260);
    setStep(2);

    const pending = S.api.ready ? callApi(clean).then((v) => ({ ok: v }), (e) => ({ err: e })) : Promise.resolve(null);
    for (let s = 2; s <= 5; s++) { setStep(s); await sleep(320); }
    const res = await pending;
    setStep(6); await sleep(180);

    if (res && res.ok) {
      renderResults(res.ok.list, "model", res.ok.ms);
      $("#foot").textContent = `Dự đoán hoàn tất: ${res.ok.list[0].genre.toUpperCase()} (${res.ok.list[0].confidence.toFixed(1)}%) — trực tiếp từ mô hình RandomForest trên API Backend.`;
    } else {
      if (res && res.err) notice("Lỗi gọi API: " + res.err.message + ". Đang hiển thị kết quả mô phỏng.");
      renderResults(demoClassify(clean), "demo");
    }
    setStep(STEPS.length);
    setBusy(false);
  }

  micBtn.addEventListener("click", () => (S.recording ? stopRec() : startRec()));
  stopBtn.addEventListener("click", () => (S.recording ? stopRec() : startRec()));
  $("#sampleBtn").addEventListener("click", () => { if (!S.busy) analyse(synthSample()); });
  $("#uploadBtn").addEventListener("click", () => { if (!S.busy) $("#fileInput").click(); });
  $("#fileInput").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    try { await analyse(await toMono22k(await f.arrayBuffer())); }
    catch (err) { notice("Không đọc được file này. Hãy dùng file audio chuẩn (mp3, wav, m4a, flac)."); setBusy(false); }
  });
  document.querySelectorAll(".mode").forEach((b) => b.addEventListener("click", () => {
    S.mode = b.dataset.mode;
    document.querySelectorAll(".mode").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    $("#factMode").textContent = MODES[S.mode].name;
  }));

  setStep(STEPS.length);
  renderResults(sampleResults(), "sample");
  sizeCanvas();

  fetch("/api/health", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      if (!j) return;
      S.api.reachable = true;
      S.api.ready = !!j.model_ready;
      $("#status").classList.toggle("live", S.api.ready);
      $("#statusText").textContent = S.api.ready ? "Đã kết nối Model" : "Backend sẵn sàng · Chưa nạp model";
      if (S.api.ready) $("#foot").textContent = "Đã kết nối mô hình phân loại 10 thể loại nhạc (GTZAN · 57 đặc trưng âm thanh).";
    })
    .catch(() => {
      $("#statusText").textContent = "Mất kết nối Backend";
    });
})();
