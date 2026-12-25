/* oxlint-disable -- one-off script for the launch video, not part of the app */
// Runs inside every app frame before the app: one clock, moved by hand, for timers, frames, CSS motion and media.
(() => {
  if (location.pathname.startsWith("/__brag")) return;
  const R = {
    now: performance.now.bind(performance),
    st: setTimeout.bind(window),
    si: setInterval.bind(window),
    fetch: window.fetch.bind(window),
  };
  const base = Date.now() - R.now();
  let frozen = false,
    v = 0;
  const now = () => (frozen ? v : R.now());
  performance.now = now;
  Date.now = () => Math.round(base + now());

  if (window.name === "status") {
    window.__pollMs = 60;
    window.__job = { stage: "separate", progress: 0.05 };
  }

  // The upload of the file that is dropped in: 0 to 100 % in half a second, on our clock
  if (window.name === "new")
    window.XMLHttpRequest = class extends EventTarget {
      upload = new EventTarget();
      open() {}
      setRequestHeader() {}
      abort() {}
      send(file) {
        let i = 0;
        const go = () => {
          this.upload.dispatchEvent(
            new ProgressEvent("progress", {
              lengthComputable: true,
              loaded: Math.min(1, ++i / 14) * file.size,
              total: file.size,
            }),
          );
          if (i < 14) setTimeout(go, 33);
        };
        setTimeout(go, 33);
      }
    };

  // Timers
  let id = 1e6;
  const timers = new Map(),
    rafs = new Map();
  const fix = (d) => {
    d = Math.max(0, +d || 0);
    return d === 1500 && window.__pollMs ? window.__pollMs : d;
  };
  window.setTimeout = (fn, d, ...a) => {
    timers.set(++id, { at: now() + fix(d), fn, a });
    return id;
  };
  window.setInterval = (fn, d, ...a) => {
    d = Math.max(4, fix(d));
    timers.set(++id, { at: now() + d, fn, a, every: d });
    return id;
  };
  window.clearTimeout = window.clearInterval = (i) => void timers.delete(i);
  window.requestAnimationFrame = (fn) => {
    rafs.set(++id, fn);
    return id;
  };
  window.cancelAnimationFrame = (i) => void rafs.delete(i);
  function pump() {
    for (let guard = 0; guard < 500; guard++) {
      let next = null,
        key = 0;
      for (const [k, t] of timers)
        if (t.at <= now() && (!next || t.at < next.at)) {
          next = t;
          key = k;
        }
      if (!next) return;
      if (next.every) next.at = Math.max(next.at + next.every, now() - next.every);
      else timers.delete(key);
      try {
        typeof next.fn === "function" && next.fn(...next.a);
      } catch (e) {
        console.error(e);
      }
    }
  }
  function frame() {
    const due = [...rafs.values()];
    rafs.clear();
    for (const fn of due)
      try {
        fn(now());
      } catch (e) {
        console.error(e);
      }
  }
  R.si(() => {
    if (!frozen) pump();
  }, 4);
  R.si(() => {
    if (!frozen) frame();
  }, 16);

  // alphaTab draws only what is on screen. Here the camera decides that.
  window.IntersectionObserver = class {
    constructor(cb) {
      this.cb = cb;
    }
    observe(target) {
      queueMicrotask(() =>
        this.cb(
          [
            {
              target,
              isIntersecting: true,
              intersectionRatio: 1,
              boundingClientRect: target.getBoundingClientRect(),
            },
          ],
          this,
        ),
      );
    }
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  };

  // Smooth scrolling
  const scrolls = new Map();
  const ease = (x) => 1 - Math.pow(1 - x, 3);
  const nativeScroll = Element.prototype.scrollTo;
  Element.prototype.scrollTo = function (a, b) {
    if (typeof a === "object" && a?.behavior === "smooth") {
      const old = scrolls.get(this);
      if (old && old.to === a.top) return;
      scrolls.set(this, { from: this.scrollTop, to: a.top ?? this.scrollTop, at: now(), ms: 380 });
    } else nativeScroll.call(this, a, b);
  };
  function scrollStep() {
    for (const [el, s] of scrolls) {
      const x = Math.min(1, (now() - s.at) / s.ms);
      el.scrollTop = s.from + (s.to - s.from) * ease(x);
      if (x >= 1) scrolls.delete(el);
    }
  }

  // CSS transitions and animations
  const seen = new WeakMap();
  function css() {
    for (const a of document.getAnimations()) {
      if (!seen.has(a)) {
        seen.set(a, v);
        a.pause();
        a.currentTime = 0;
        continue;
      }
      const t = v - seen.get(a),
        end = a.effect?.getComputedTiming().endTime ?? 0;
      if (t >= end && Number.isFinite(end)) {
        try {
          a.finish();
        } catch {}
      } else a.currentTime = t;
    }
  }

  // Media: position is a pure function of the clock
  const M = new WeakMap(),
    P = HTMLMediaElement.prototype,
    DUR = 41.25;
  const m = (el) => {
    let s = M.get(el);
    if (!s) M.set(el, (s = { src: "", ct: 0, at: 0, paused: true, rate: 1 }));
    return s;
  };
  const pos = (s) => (s.paused ? s.ct : Math.min(DUR, s.ct + ((now() - s.at) / 1000) * s.rate));
  const rebase = (s) => {
    s.ct = pos(s);
    s.at = now();
  };
  const fire = (el, ...names) =>
    queueMicrotask(() => names.forEach((n) => el.dispatchEvent(new Event(n))));
  const def = (k, d) => Object.defineProperty(P, k, { configurable: true, ...d });
  def("src", {
    get() {
      return m(this).src;
    },
    set(x) {
      m(this).src = x;
      if (x)
        fire(
          this,
          "loadstart",
          "durationchange",
          "loadedmetadata",
          "loadeddata",
          "canplay",
          "canplaythrough",
        );
    },
  });
  def("currentTime", {
    get() {
      return pos(m(this));
    },
    set(x) {
      const s = m(this);
      s.ct = x;
      s.at = now();
      fire(this, "seeking", "seeked", "timeupdate");
    },
  });
  def("duration", {
    get() {
      return m(this).src ? DUR : NaN;
    },
  });
  def("readyState", {
    get() {
      return m(this).src ? 4 : 0;
    },
  });
  def("paused", {
    get() {
      return m(this).paused;
    },
  });
  def("seeking", {
    get() {
      return false;
    },
  });
  def("playbackRate", {
    get() {
      return m(this).rate;
    },
    set(x) {
      const s = m(this);
      rebase(s);
      s.rate = x;
    },
  });
  P.load = function () {};
  P.play = function () {
    const s = m(this);
    if (s.paused) {
      s.at = now();
      s.paused = false;
      fire(this, "play", "playing");
    }
    return Promise.resolve();
  };
  P.pause = function () {
    const s = m(this);
    if (!s.paused) {
      rebase(s);
      s.paused = true;
      fire(this, "pause");
    }
  };

  // Tuner: a string whose pitch we choose
  if (navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia = async () =>
      new AudioContext().createMediaStreamDestination().stream;
  AnalyserNode.prototype.getFloatTimeDomainData = function (out) {
    const hz = window.__hz ?? 0,
      sr = this.context.sampleRate;
    for (let i = 0; i < out.length; i++)
      out[i] = hz
        ? 0.5 * Math.sin((2 * Math.PI * hz * i) / sr) + 0.2 * Math.sin((4 * Math.PI * hz * i) / sr)
        : 0;
  };

  // A few answers of the server
  window.fetch = async (url, init = {}) => {
    const path = new URL(url, location.href).pathname,
      method = init.method ?? "GET",
      cfg = window.parent.__mock ?? {};
    const json = (x) =>
      new Response(JSON.stringify(x), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    if (path === "/api/astra" && method === "GET")
      return json({ source: "server", keyHint: null, spentUsd: 0, capUsd: null, problem: null });
    if (path.endsWith("/lyrics") && cfg.lyrics)
      return json({ lines: cfg.lyrics, otherVersion: null });
    if (path.endsWith("/coach") && cfg.coach) {
      const { revision } = JSON.parse(init.body);
      await new Promise((ok) => (window.__answer = ok));
      return json({ ...cfg.coach, proposal: { ...cfg.coach.proposal, revision } });
    }
    const r = await R.fetch(url, init);
    if (window.__job && method === "GET" && /^\/api\/songs\/[\w-]+$/.test(path)) {
      const d = await r.json();
      return json({
        ...d,
        status: "processing",
        analysis: null,
        tracks: [],
        job: { id: "job", kind: "analyze", createdAt: d.createdAt, ...window.__job },
      });
    }
    return r;
  };

  const tick = () =>
    new Promise((ok) => {
      const c = new MessageChannel();
      c.port1.onmessage = ok;
      c.port2.postMessage(0);
    });
  const settle = async (n = 4) => {
    for (let i = 0; i < n; i++) {
      await tick();
      pump();
    }
  };
  window.__clock = {
    freeze() {
      v = R.now();
      frozen = true;
      css();
    },
    async step(ms) {
      v += ms;
      scrollStep();
      pump();
      await settle(2);
      frame();
      await settle(3);
      css();
    },
    async until(ok, limit = 8000) {
      const start = R.now();
      while (!ok()) {
        if (R.now() - start > limit) throw new Error("until: gave up on " + ok);
        pump();
        frame();
        await new Promise((r) => R.st(r, 8));
      }
      await settle(6);
      css();
    },
    settle,
  };
})();
