(() => {
  // ../opt/pillowfort/web-kit/platform.ts
  var HOST_STORAGE_TIMEOUT_MS = 2e3;
  var timedOutStorages = /* @__PURE__ */ new WeakSet();
  function getPillowfort() {
    return globalThis.pillowfort;
  }
  function callHostStorage(storage, fn) {
    if (timedOutStorages.has(storage)) {
      return Promise.reject(new Error("Host storage timed out"));
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        timedOutStorages.add(storage);
        console.warn(
          "[web-kit] host storage timed out; falling back to localStorage for this session."
        );
        reject(new Error("Host storage timed out"));
      }, HOST_STORAGE_TIMEOUT_MS);
      Promise.resolve().then(fn).then(
        (value) => {
          clearTimeout(timer);
          if (!settled) {
            settled = true;
            resolve(value);
          }
        },
        (err) => {
          clearTimeout(timer);
          if (!settled) {
            settled = true;
            reject(err);
          }
        }
      );
    });
  }
  function readLocalStorage(key, defaultValue) {
    try {
      const raw = globalThis.localStorage?.getItem(key);
      if (raw === null || raw === void 0) return defaultValue;
      return JSON.parse(raw);
    } catch {
      return defaultValue;
    }
  }
  function writeLocalStorage(key, value) {
    try {
      if (value === void 0) {
        globalThis.localStorage?.removeItem(key);
        return;
      }
      const serialized = JSON.stringify(value);
      if (serialized !== void 0) {
        globalThis.localStorage?.setItem(key, serialized);
      }
    } catch {
    }
  }
  async function loadState(key, defaultValue) {
    const storage = getPillowfort()?.storage;
    if (storage?.get) {
      try {
        const value = await callHostStorage(
          storage,
          () => storage.get(key, defaultValue)
        );
        return value === null || value === void 0 ? defaultValue : value;
      } catch {
      }
    }
    return readLocalStorage(key, defaultValue);
  }
  async function saveState(key, value) {
    const storage = getPillowfort()?.storage;
    if (storage?.set) {
      try {
        return await callHostStorage(storage, () => storage.set(key, value));
      } catch {
      }
    }
    writeLocalStorage(key, value);
    return value;
  }
  function mirrorAutoSaveToLocalStorage(data, options) {
    if (data === void 0 || data === null) return;
    if (options.key) {
      writeLocalStorage(options.key, data);
    } else if (typeof data === "object" && !Array.isArray(data)) {
      for (const [k, v] of Object.entries(data)) {
        if (v !== void 0) writeLocalStorage(k, v);
      }
    }
  }
  async function persistAutoSaveResult(data, options) {
    if (data === void 0 || data === null) return;
    if (options.key) {
      await saveState(options.key, data);
    } else if (typeof data === "object" && !Array.isArray(data)) {
      await Promise.all(
        Object.entries(data).filter(([, v]) => v !== void 0).map(([k, v]) => saveState(k, v))
      );
    }
  }
  function registerAutoSave(callback, options = {}) {
    const storage = getPillowfort()?.storage;
    if (storage?.onAutoSave && !timedOutStorages.has(storage)) {
      return storage.onAutoSave(async (reason) => {
        const data = await callback(reason);
        if (timedOutStorages.has(storage)) {
          await persistAutoSaveResult(data, options);
          return void 0;
        }
        mirrorAutoSaveToLocalStorage(data, options);
        return data;
      }, options);
    }
    let disposed = false;
    const run = async (reason) => {
      if (disposed) return;
      try {
        const data = await callback(reason);
        await persistAutoSaveResult(data, options);
      } catch (error) {
        console.error("[web-kit] auto-save:", error);
      }
    };
    const abort = new AbortController();
    const listenerOpts = { signal: abort.signal };
    const doc = globalThis.document;
    const win = globalThis.window;
    doc?.addEventListener(
      "visibilitychange",
      () => {
        if (doc?.visibilityState === "hidden") void run("visibilitychange");
      },
      listenerOpts
    );
    win?.addEventListener("pagehide", () => void run("pagehide"), listenerOpts);
    const rawInterval = options.intervalMs ?? 1e4;
    let timer = null;
    if (Number.isFinite(rawInterval) && rawInterval > 0) {
      const clampedMs = Math.max(1e3, rawInterval);
      timer = setInterval(() => void run("interval"), clampedMs);
    }
    return () => {
      disposed = true;
      abort.abort();
      if (timer !== null) clearInterval(timer);
    };
  }

  // ../opt/pillowfort/web-kit/audio.ts
  function clamp01(v) {
    return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
  }
  async function readSavedMute(key) {
    const val = await loadState(key, null);
    return typeof val === "boolean" ? val : null;
  }
  function writeSavedMute(key, muted) {
    void saveState(key, muted);
  }
  function createAudio(options = {}) {
    let bgmVolume = clamp01(options.bgmVolume ?? 0.5);
    let sfxVolume = clamp01(options.sfxVolume ?? 0.8);
    let muted = Boolean(options.muted ?? false);
    const muteStorageKey = options.muteStorageKey;
    const defaultSfxMinGapMs = Math.max(0, options.defaultSfxMinGapMs ?? 40);
    const now = options.now ?? (() => performance.now());
    let ctx = null;
    let masterGain = null;
    let bgmGain = null;
    let sfxGain = null;
    let disposed = false;
    let muteExplicitlySet = false;
    const rawBytes = /* @__PURE__ */ new Map();
    const decoded = /* @__PURE__ */ new Map();
    const pendingLoads = /* @__PURE__ */ new Map();
    const registeredKeys = /* @__PURE__ */ new Set();
    const pendingDecodes = /* @__PURE__ */ new Map();
    const lastSfxAt = /* @__PURE__ */ new Map();
    let currentBgm = null;
    let pendingBgm = null;
    let loadingBgmKey = null;
    let bgmGeneration = 0;
    if (muteStorageKey) {
      void readSavedMute(muteStorageKey).then((saved) => {
        if (!disposed && !muteExplicitlySet && saved !== null) {
          muted = saved;
          syncGains();
        }
      });
    }
    function syncGains() {
      if (masterGain) masterGain.gain.value = muted ? 0 : 1;
      if (bgmGain) bgmGain.gain.value = bgmVolume;
      if (sfxGain) sfxGain.gain.value = sfxVolume;
    }
    function ensureContext() {
      if (disposed) return null;
      if (ctx) return ctx;
      const ctor = options.createContext ?? (() => {
        const AudioCtx = globalThis.AudioContext ?? globalThis.webkitAudioContext;
        if (!AudioCtx) throw new Error("AudioContext unavailable");
        return new AudioCtx();
      });
      try {
        ctx = ctor();
        masterGain = ctx.createGain();
        bgmGain = ctx.createGain();
        sfxGain = ctx.createGain();
        bgmGain.connect(masterGain);
        sfxGain.connect(masterGain);
        masterGain.connect(ctx.destination);
        syncGains();
        return ctx;
      } catch {
        ctx = null;
        return null;
      }
    }
    async function fetchBytes(url) {
      try {
        const res = await fetch(String(url));
        if (!res.ok) return null;
        return await res.arrayBuffer();
      } catch {
        return null;
      }
    }
    async function resolveBuffer(keyOrUrl) {
      if (disposed) return null;
      const cached = decoded.get(keyOrUrl);
      if (cached) return cached;
      const inflight = pendingDecodes.get(keyOrUrl);
      if (inflight) return inflight;
      const task = (async () => {
        try {
          const pendingLoad = pendingLoads.get(keyOrUrl);
          if (pendingLoad) {
            await pendingLoad;
            if (disposed) return null;
            const afterLoad = decoded.get(keyOrUrl);
            if (afterLoad) return afterLoad;
          }
          const audioCtx = ensureContext();
          if (!audioCtx) return null;
          let bytes = rawBytes.get(keyOrUrl);
          if (!bytes) {
            if (registeredKeys.has(keyOrUrl)) return null;
            const fetched = await fetchBytes(keyOrUrl);
            if (!fetched || disposed) return null;
            bytes = fetched;
          }
          const buf = await audioCtx.decodeAudioData(bytes.slice(0));
          if (disposed) return null;
          rawBytes.delete(keyOrUrl);
          decoded.set(keyOrUrl, buf);
          return buf;
        } catch {
          rawBytes.delete(keyOrUrl);
          return null;
        } finally {
          pendingDecodes.delete(keyOrUrl);
        }
      })();
      pendingDecodes.set(keyOrUrl, task);
      return task;
    }
    function stopBgm(fadeMs = 0) {
      bgmGeneration++;
      pendingBgm = null;
      loadingBgmKey = null;
      if (!currentBgm) return;
      const active = currentBgm;
      currentBgm = null;
      try {
        if (fadeMs > 0 && ctx && active.gain.gain.linearRampToValueAtTime) {
          const t = ctx.currentTime;
          active.gain.gain.cancelScheduledValues?.(t);
          active.gain.gain.setValueAtTime?.(active.gain.gain.value, t);
          active.gain.gain.linearRampToValueAtTime(0, t + fadeMs / 1e3);
          active.source.stop(t + fadeMs / 1e3);
        } else {
          active.source.stop();
        }
      } catch {
      }
    }
    function startBgmNow(key, opts, gen) {
      loadingBgmKey = key;
      void resolveBuffer(key).then((buffer) => {
        if (gen === bgmGeneration && loadingBgmKey === key) {
          loadingBgmKey = null;
        }
        if (disposed || gen !== bgmGeneration || !buffer || !ctx || !bgmGain) {
          return;
        }
        if (ctx.state === "suspended") {
          pendingBgm = { key, opts };
          return;
        }
        const source = ctx.createBufferSource();
        const gain = ctx.createGain();
        const targetVol = clamp01(opts.volume ?? 1);
        source.buffer = buffer;
        source.loop = opts.loop ?? true;
        source.connect(gain);
        gain.connect(bgmGain);
        const fadeMs = Math.max(0, opts.fadeMs ?? 0);
        if (fadeMs > 0 && gain.gain.linearRampToValueAtTime) {
          const t = ctx.currentTime;
          gain.gain.setValueAtTime?.(0, t);
          gain.gain.linearRampToValueAtTime(targetVol, t + fadeMs / 1e3);
        } else {
          gain.gain.value = targetVol;
        }
        source.onended = () => {
          if (currentBgm?.source === source) {
            currentBgm = null;
          }
        };
        source.start();
        currentBgm = { key, source, gain };
      });
    }
    function playBgm(keyOrUrl, opts = {}) {
      if (disposed) return;
      if (currentBgm?.key === keyOrUrl || loadingBgmKey === keyOrUrl) return;
      stopBgm(opts.fadeMs ?? 0);
      const gen = ++bgmGeneration;
      const audioCtx = ensureContext();
      if (!audioCtx || audioCtx.state === "suspended") {
        pendingBgm = { key: keyOrUrl, opts };
        return;
      }
      startBgmNow(keyOrUrl, opts, gen);
    }
    async function unlock() {
      if (disposed) return;
      const audioCtx = ensureContext();
      if (!audioCtx) return;
      if (audioCtx.state === "suspended") {
        try {
          await audioCtx.resume();
        } catch {
          return;
        }
      }
      if (audioCtx.state === "running") {
        abort.abort();
        if (pendingBgm && !disposed) {
          const { key, opts } = pendingBgm;
          pendingBgm = null;
          startBgmNow(key, opts, bgmGeneration);
        }
      }
    }
    const abort = new AbortController();
    const win = globalThis.window;
    if (win?.addEventListener) {
      const onGesture = () => {
        void unlock();
      };
      win.addEventListener("pointerdown", onGesture, { signal: abort.signal });
      win.addEventListener("keydown", onGesture, { signal: abort.signal });
    }
    return {
      get context() {
        return ctx;
      },
      get bgmGain() {
        return bgmGain;
      },
      get sfxGain() {
        return sfxGain;
      },
      unlock,
      async load(tracks) {
        if (disposed) return { loaded: [], failed: Object.keys(tracks) };
        const loaded2 = [];
        const failed = [];
        await Promise.all(
          Object.entries(tracks).map(([key, url]) => {
            registeredKeys.add(key);
            const task = (async () => {
              const bytes = await fetchBytes(url);
              if (!bytes || disposed) {
                failed.push(key);
                return;
              }
              if (ctx) {
                try {
                  const buf = await ctx.decodeAudioData(bytes.slice(0));
                  if (disposed) {
                    failed.push(key);
                    return;
                  }
                  decoded.set(key, buf);
                  loaded2.push(key);
                  return;
                } catch {
                  failed.push(key);
                  return;
                }
              }
              rawBytes.set(key, bytes);
              loaded2.push(key);
            })();
            const tracked = task.finally(() => {
              if (pendingLoads.get(key) === tracked) {
                pendingLoads.delete(key);
              }
            });
            pendingLoads.set(key, tracked);
            return tracked;
          })
        );
        return { loaded: loaded2, failed };
      },
      playBgm,
      stopBgm,
      playSfx(keyOrUrl, opts = {}) {
        if (disposed || muted) return;
        const audioCtx = ensureContext();
        if (!audioCtx || audioCtx.state === "suspended" || !sfxGain) return;
        const minGap = opts.minGapMs ?? defaultSfxMinGapMs;
        const t = now();
        const prev = lastSfxAt.get(keyOrUrl);
        if (minGap > 0 && prev !== void 0 && t - prev < minGap) return;
        lastSfxAt.set(keyOrUrl, t);
        void resolveBuffer(keyOrUrl).then((buffer) => {
          if (disposed || muted || !buffer || !ctx || !sfxGain) return;
          const source = ctx.createBufferSource();
          const gain = ctx.createGain();
          source.buffer = buffer;
          const baseRate = opts.rate ?? 1;
          const jitter = opts.jitter ?? 0;
          if (source.playbackRate) {
            source.playbackRate.value = jitter > 0 ? Math.max(0.25, baseRate + (Math.random() * 2 - 1) * jitter) : baseRate;
          }
          gain.gain.value = clamp01(opts.volume ?? 1);
          source.connect(gain);
          gain.connect(sfxGain);
          source.start();
        });
      },
      setMuted(next) {
        muteExplicitlySet = true;
        muted = Boolean(next);
        syncGains();
        if (muteStorageKey) writeSavedMute(muteStorageKey, muted);
      },
      toggleMute() {
        muteExplicitlySet = true;
        muted = !muted;
        syncGains();
        if (muteStorageKey) writeSavedMute(muteStorageKey, muted);
        return muted;
      },
      isMuted: () => muted,
      setBgmVolume(volume) {
        bgmVolume = clamp01(volume);
        syncGains();
      },
      setSfxVolume(volume) {
        sfxVolume = clamp01(volume);
        syncGains();
      },
      dispose() {
        disposed = true;
        stopBgm();
        abort.abort();
        const toClose = ctx;
        ctx = null;
        masterGain = null;
        bgmGain = null;
        sfxGain = null;
        void toClose?.close?.().catch(() => {
        });
      }
    };
  }

  // src/audio.ts
  var manager = createAudio({
    bgmVolume: 0.24,
    sfxVolume: 0.52,
    muteStorageKey: "apex_supply_muted",
    defaultSfxMinGapMs: 45
  });
  var loaded = false;
  var bgmStarted = false;
  async function initAudioAssets() {
    if (loaded) return;
    loaded = true;
    try {
      await manager.load({
        bgm: "assets/audio/bgm_corporate.mp3",
        click: "assets/audio/sfx_click.wav",
        cash: "assets/audio/sfx_cash.wav",
        build: "assets/audio/sfx_build.wav",
        contract: "assets/audio/sfx_contract.wav",
        research: "assets/audio/sfx_research.wav",
        error: "assets/audio/sfx_error.wav"
      });
    } catch {
    }
  }
  function unlockAndStartBgm() {
    try {
      manager.unlock();
      if (!bgmStarted) {
        bgmStarted = true;
        manager.playBgm("bgm", { loop: true, volume: 0.22, fadeMs: 600 });
      }
    } catch {
    }
  }
  function playSfx(key) {
    try {
      manager.playSfx(key, { jitter: 0.04 });
    } catch {
    }
  }
  function toggleMute() {
    return manager.toggleMute();
  }
  function isMuted() {
    return manager.isMuted();
  }

  // src/canvasBg.ts
  function startBackgroundCanvas(canvas) {
    const ctx = canvas.getContext("2d");
    if (!ctx) return () => {
    };
    let width = 0;
    let height = 0;
    let rafId = 0;
    let t = 0;
    const palette = ["#06b6d4", "#10b981", "#f59e0b", "#38bdf8"];
    const nodes = Array.from({ length: 24 }, (_, i) => ({
      x: i * 173 % 1e3 / 1e3,
      y: i * 293 % 1e3 / 1e3,
      vx: ((i % 5 - 2) * 4e-3 + 2e-3) * (i % 2 === 0 ? 1 : -1),
      vy: ((i % 3 - 1) * 3e-3 + 2e-3) * (i % 3 === 0 ? -1 : 1),
      color: palette[i % palette.length]
    }));
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);
    const draw = () => {
      t += 0.016;
      ctx.clearRect(0, 0, width, height);
      const grid = 48;
      ctx.strokeStyle = "rgba(36, 53, 84, 0.24)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 0; x < width; x += grid) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
      }
      for (let y = 0; y < height; y += grid) {
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
      }
      ctx.stroke();
      for (const n of nodes) {
        n.x = (n.x + n.vx * 0.016 + 1) % 1;
        n.y = (n.y + n.vy * 0.016 + 1) % 1;
      }
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        const ax = a.x * width;
        const ay = a.y * height;
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          const bx = b.x * width;
          const by = b.y * height;
          const dist = Math.hypot(ax - bx, ay - by);
          if (dist < 170) {
            const alpha = (1 - dist / 170) * 0.16;
            ctx.strokeStyle = `rgba(6, 182, 212, ${alpha.toFixed(3)})`;
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            ctx.stroke();
          }
        }
        ctx.fillStyle = a.color;
        ctx.globalAlpha = 0.35 + 0.15 * Math.sin(t * 2 + i);
        ctx.beginPath();
        ctx.arc(ax, ay, 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      rafId = requestAnimationFrame(draw);
    };
    rafId = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
    };
  }

  // src/data/industryData.ts
  var ITEM_ID_ALIASES = {
    Water: "water",
    Seeds: "seeds",
    Grain: "grain",
    Apples: "apples",
    Oranges: "oranges",
    Grapes: "grapes",
    "Coffee beans": "coffee_beans",
    Sugarcane: "sugar_cane",
    Cocoa: "cocoa",
    Flour: "flour",
    Sugar: "sugar",
    Bread: "bread",
    "Apple juice": "apple_juice",
    "Coffee powder": "coffee",
    Chocolate: "chocolate",
    "Agri-Research": "research"
  };
  function toItemId(name) {
    const trimmed = name.trim();
    if (ITEM_ID_ALIASES[trimmed]) return ITEM_ID_ALIASES[trimmed];
    return trimmed.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  }
  var CATEGORY_COLORS = {
    raw: "#38bdf8",
    agriculture: "#4ade80",
    food: "#f59e0b",
    materials: "#94a3b8",
    construction: "#fb923c",
    electronics: "#22d3ee",
    automotive: "#f43f5e",
    aerospace: "#818cf8",
    fashion: "#f472b6",
    seasonal: "#facc15",
    research: "#a78bfa"
  };
  var BUILDING_CATEGORY_COLORS = {
    Production: "#10b981",
    Research: "#a78bfa",
    Sales: "#ec4899",
    Seasonal: "#f59e0b",
    Recreation: "#22c55e",
    Other: "#06b6d4"
  };
  var RAW_BUILDINGS = [
    // ---- Existing Textured Core Facilities (preserved IDs for save compatibility) ----
    {
      id: "reservoir",
      name: "Water Reservoir",
      shortName: "Reservoir",
      category: "Production",
      description: "Produces Water using Power with zero transport cost.",
      buildTimeHrs: 2,
      wagePerHr: 345,
      constructionUnits: 6,
      notes: "0 transport",
      hasTexture: true
    },
    {
      id: "farm",
      name: "Farm",
      shortName: "Farm",
      category: "Production",
      description: "Grows crops, fruits, seeds, wood, cotton, coffee, cocoa, vegetables, and pumpkins.",
      buildTimeHrs: 1,
      wagePerHr: 103.5,
      constructionUnits: 2,
      notes: "Seasonal: Pumpkin",
      hasTexture: true
    },
    {
      id: "plantation",
      name: "Bio-Greenhouse",
      shortName: "Greenhouse",
      category: "Production",
      description: "Climate-controlled facility for Sugar Cane, Raw Cocoa, and Hybrid Agri-Seeds.",
      buildTimeHrs: 2,
      wagePerHr: 172.5,
      constructionUnits: 5,
      notes: "High-efficiency greenhouse",
      hasTexture: true
    },
    {
      id: "mill",
      name: "Mill",
      shortName: "Mill",
      category: "Production",
      description: "Grinds grain and coffee beans into flour, fodder, and coffee powder.",
      buildTimeHrs: 3,
      wagePerHr: 379.5,
      constructionUnits: 8,
      notes: "Standard production building",
      hasTexture: true
    },
    {
      id: "grocery",
      name: "Grocery Store",
      shortName: "Grocery",
      category: "Sales",
      description: "Retail store selling fresh produce, meat, eggs, drinks, and food items.",
      buildTimeHrs: 1,
      wagePerHr: 138,
      constructionUnits: 3,
      notes: "Retail; does not produce items",
      sells: [
        "Apple cider",
        "Apple juice",
        "Apple pie",
        "Apples",
        "Bread",
        "Cheese",
        "Chocolate",
        "Coffee powder",
        "Eggs",
        "Frozen pizza",
        "Ginger beer",
        "Grapes",
        "Orange juice",
        "Oranges",
        "Ramadan sweets",
        "Sausages",
        "Steak"
      ],
      hasTexture: true
    },
    {
      id: "rd_lab",
      name: "Agri-R&D Lab",
      shortName: "R&D Lab",
      category: "Research",
      description: "Generates Agri-Research units to unlock Q1\u2013Q5 quality tiers across your supply chain.",
      buildTimeHrs: 4,
      wagePerHr: 448.5,
      constructionUnits: 24,
      notes: "0 transport",
      hasTexture: true
    },
    // ---- Production Buildings (24 additional from dataset) ----
    {
      id: "aerospace_electronics",
      name: "Aerospace Electronics",
      shortName: "Aero Elec.",
      category: "Production",
      description: "Produces flight computers, cockpits, attitude controls, quadcopters, and satellites.",
      buildTimeHrs: 6,
      wagePerHr: 724.5,
      constructionUnits: 41,
      notes: "Standard production building"
    },
    {
      id: "aerospace_factory",
      name: "Aerospace Factory",
      shortName: "Aero Fact.",
      category: "Production",
      description: "Builds major airframe and rocket sections (fuselage, wing, tank, booster, starship).",
      buildTimeHrs: 6,
      wagePerHr: 586.5,
      constructionUnits: 31,
      notes: "Standard production building"
    },
    {
      id: "bakery",
      name: "Bakery",
      shortName: "Bakery",
      category: "Production",
      description: "Bakes bread, apple pie, and dough from flour, fruit, and dairy.",
      buildTimeHrs: 5,
      wagePerHr: 448.5,
      constructionUnits: 11,
      notes: "Standard production building"
    },
    {
      id: "beverage_factory",
      name: "Beverage Factory",
      shortName: "Beverage",
      category: "Production",
      description: "Produces juice, cider, ginger beer, and ethanol (biofuel).",
      buildTimeHrs: 2,
      wagePerHr: 241.5,
      constructionUnits: 4,
      notes: "Listed under Food & Energy"
    },
    {
      id: "car_factory",
      name: "Car Factory",
      shortName: "Car Fact.",
      category: "Production",
      description: "Manufactures interiors, car bodies, cars, trucks, and bulldozers.",
      buildTimeHrs: 6,
      wagePerHr: 448.5,
      constructionUnits: 27,
      notes: "Standard production building"
    },
    {
      id: "catering",
      name: "Catering",
      shortName: "Catering",
      category: "Production",
      description: "Prepares ready-made dishes, sauces, cocktails, salads, and soups for restaurants.",
      buildTimeHrs: 4,
      wagePerHr: 655.5,
      constructionUnits: 30,
      notes: "Primary supplier for Restaurants"
    },
    {
      id: "concrete_plant",
      name: "Concrete Plant",
      shortName: "Concrete",
      category: "Production",
      description: "Produces bricks, cement, and reinforced concrete for construction.",
      buildTimeHrs: 5,
      wagePerHr: 379.5,
      constructionUnits: 17,
      notes: "Standard production building"
    },
    {
      id: "construction_factory",
      name: "Construction Factory",
      shortName: "Const. Fact.",
      category: "Production",
      description: "Produces planks, steel beams, windows, and tools for construction and retail.",
      buildTimeHrs: 6,
      wagePerHr: 483,
      constructionUnits: 21,
      notes: "Standard production building"
    },
    {
      id: "electronics_factory",
      name: "Electronics Factory",
      shortName: "Elec. Fact.",
      category: "Production",
      description: "Produces chips, displays, batteries, consumer electronics, robots, and seasonal jack o'lanterns.",
      buildTimeHrs: 5,
      wagePerHr: 379.5,
      constructionUnits: 24,
      notes: "Includes seasonal Halloween item"
    },
    {
      id: "factory",
      name: "Factory",
      shortName: "Factory",
      category: "Production",
      description: "Produces silicon, chemicals, aluminium, steel, glass, gold bars, carbon composite, and Xmas items.",
      buildTimeHrs: 3,
      wagePerHr: 414,
      constructionUnits: 14,
      notes: "Includes seasonal Xmas items"
    },
    {
      id: "fashion_factory",
      name: "Fashion Factory",
      shortName: "Fashion",
      category: "Production",
      description: "Manufactures fabric, clothing, footwear, handbags, jewelry, and seasonal witch costumes.",
      buildTimeHrs: 2,
      wagePerHr: 138,
      constructionUnits: 4,
      notes: "Includes seasonal Halloween item"
    },
    {
      id: "food_processing_plant",
      name: "Food Processing Plant",
      shortName: "Food Plant",
      category: "Production",
      description: "Produces processed foods, dairy, sugar, chocolate, oil, and seasonal sweets.",
      buildTimeHrs: 6,
      wagePerHr: 379.5,
      constructionUnits: 25,
      notes: "Includes seasonal Easter/Ramadan/Summer items"
    },
    {
      id: "forest_nursery",
      name: "Forest Nursery",
      shortName: "Nursery",
      category: "Production",
      description: "Grows seasonal Christmas trees; longer growth duration increases quality.",
      buildTimeHrs: 2,
      wagePerHr: 79.35,
      constructionUnits: 5,
      notes: "Seasonal (X-mas)"
    },
    {
      id: "general_contractor",
      name: "General Contractor",
      shortName: "Contractor",
      category: "Production",
      description: "Manufactures construction units used to build and upgrade all buildings.",
      buildTimeHrs: 2,
      wagePerHr: 345,
      constructionUnits: 14,
      notes: "Standard production building"
    },
    {
      id: "hangar",
      name: "Hangar",
      shortName: "Hangar",
      category: "Production",
      description: "Assembles jumbo jets, luxury jets, and single engine planes.",
      buildTimeHrs: 3,
      wagePerHr: 759,
      constructionUnits: 29,
      notes: "Standard production building"
    },
    {
      id: "mine",
      name: "Mine",
      shortName: "Mine",
      category: "Production",
      description: "Extracts raw minerals, bauxite, iron ore, and gold ore from the ground.",
      buildTimeHrs: 4,
      wagePerHr: 276,
      constructionUnits: 7,
      notes: "Abundance affects output speed"
    },
    {
      id: "oil_rig",
      name: "Oil Rig",
      shortName: "Oil Rig",
      category: "Production",
      description: "Extracts crude oil and methane from underground wells.",
      buildTimeHrs: 4,
      wagePerHr: 517.5,
      constructionUnits: 20,
      notes: "Abundance affects output speed"
    },
    {
      id: "power_plant",
      name: "Power Plant",
      shortName: "Power Plant",
      category: "Production",
      description: "Generates electricity (Power) with zero raw material inputs and no transport cost.",
      buildTimeHrs: 3,
      wagePerHr: 414,
      constructionUnits: 15,
      notes: "No inputs; 0 transport"
    },
    {
      id: "propulsion_factory",
      name: "Propulsion Factory",
      shortName: "Propulsion",
      category: "Production",
      description: "Manufactures combustion/jet/rocket engines, electric motors, boosters, and ion drives.",
      buildTimeHrs: 7,
      wagePerHr: 621,
      constructionUnits: 30,
      notes: "Standard production building"
    },
    {
      id: "quarry",
      name: "Quarry",
      shortName: "Quarry",
      category: "Production",
      description: "Extracts sand, clay, and limestone from the ground.",
      buildTimeHrs: 3,
      wagePerHr: 276,
      constructionUnits: 7,
      notes: "Abundance affects output speed"
    },
    {
      id: "ranch",
      name: "Ranch",
      shortName: "Ranch",
      category: "Production",
      description: "Raises livestock and produces eggs, milk, leather, cows, and pigs.",
      buildTimeHrs: 2,
      wagePerHr: 138,
      constructionUnits: 3,
      notes: "Standard production building"
    },
    {
      id: "refinery",
      name: "Refinery",
      shortName: "Refinery",
      category: "Production",
      description: "Refines crude oil and methane into fuels, plastic, carbon fibers, and rocket fuel.",
      buildTimeHrs: 4,
      wagePerHr: 483,
      constructionUnits: 20,
      notes: "Standard production building"
    },
    {
      id: "shipping_depot",
      name: "Shipping Depot",
      shortName: "Shipping",
      category: "Production",
      description: "Produces Transport units required to ship physical goods on the Exchange/contracts.",
      buildTimeHrs: 3,
      wagePerHr: 310.5,
      constructionUnits: 15,
      notes: "Uses Power & Diesel"
    },
    {
      id: "slaughterhouse",
      name: "Slaughterhouse",
      shortName: "Slaughter.",
      category: "Production",
      description: "Processes livestock (cows, pigs) into meat products.",
      buildTimeHrs: 4,
      wagePerHr: 414,
      constructionUnits: 6,
      notes: "Standard production building"
    },
    {
      id: "vertical_integration_facility",
      name: "Vertical Integration Facility",
      shortName: "VIF",
      category: "Production",
      description: "Assembles complete sub-orbital rockets and BFRs from aerospace modules.",
      buildTimeHrs: 3,
      wagePerHr: 759,
      constructionUnits: 33,
      notes: "Standard production building"
    },
    // ---- Research Buildings (9 from dataset) ----
    {
      id: "automotive_rd",
      name: "Automotive R&D",
      shortName: "Auto R&D",
      category: "Research",
      description: "Produces Automotive research units to improve automotive product quality.",
      buildTimeHrs: 6,
      wagePerHr: 552,
      constructionUnits: 40,
      notes: "0 transport"
    },
    {
      id: "breeding_laboratory",
      name: "Breeding Laboratory",
      shortName: "Breeding Lab",
      category: "Research",
      description: "Produces Breeding research units to improve livestock and ranch product quality.",
      buildTimeHrs: 5,
      wagePerHr: 414,
      constructionUnits: 28,
      notes: "0 transport"
    },
    {
      id: "chemistry_laboratory",
      name: "Chemistry Laboratory",
      shortName: "Chem Lab",
      category: "Research",
      description: "Produces Chemistry research and Materials research units.",
      buildTimeHrs: 5,
      wagePerHr: 414,
      constructionUnits: 28,
      notes: "0 transport"
    },
    {
      id: "fashion_design",
      name: "Fashion & Design",
      shortName: "Fashion R&D",
      category: "Research",
      description: "Produces Fashion research units to improve fashion and apparel quality.",
      buildTimeHrs: 2,
      wagePerHr: 448.5,
      constructionUnits: 21,
      notes: "0 transport"
    },
    {
      id: "kitchen",
      name: "Kitchen",
      shortName: "Kitchen R&D",
      category: "Research",
      description: "Produces Recipes research units to improve food and beverage quality.",
      buildTimeHrs: 4,
      wagePerHr: 517.5,
      constructionUnits: 24,
      notes: "0 transport"
    },
    {
      id: "launch_pad",
      name: "Launch Pad",
      shortName: "Launch Pad",
      category: "Research",
      description: "Launches rockets to produce Aerospace research units.",
      buildTimeHrs: 9,
      wagePerHr: 517.5,
      constructionUnits: 36,
      notes: "Max level: 10; requires rocket launch"
    },
    {
      id: "physics_laboratory",
      name: "Physics Laboratory",
      shortName: "Physics Lab",
      category: "Research",
      description: "Produces Energy, Mining, and Electronics research units.",
      buildTimeHrs: 7,
      wagePerHr: 586.5,
      constructionUnits: 48,
      notes: "0 transport"
    },
    {
      id: "plant_research_center",
      name: "Plant Research Center",
      shortName: "Plant R&D",
      category: "Research",
      description: "Produces Plant research units to improve crop and farm product quality.",
      buildTimeHrs: 5,
      wagePerHr: 448.5,
      constructionUnits: 30,
      notes: "0 transport"
    },
    {
      id: "software_rd",
      name: "Software R&D",
      shortName: "Software R&D",
      category: "Research",
      description: "Produces Software research units used in advanced electronics and computing.",
      buildTimeHrs: 3,
      wagePerHr: 586.5,
      constructionUnits: 19,
      notes: "0 transport"
    },
    // ---- Sales Buildings (7 additional + Grocery Store above = 8 total) ----
    {
      id: "car_dealership",
      name: "Car Dealership",
      shortName: "Dealership",
      category: "Sales",
      description: "Retail dealership selling cars, e-cars, and trucks to end consumers.",
      buildTimeHrs: 3,
      wagePerHr: 379.5,
      constructionUnits: 6,
      notes: "Retail; does not produce items",
      sells: ["Economy car", "Economy e-car", "Luxury car", "Luxury e-car", "Truck"]
    },
    {
      id: "electronics_store",
      name: "Electronics Store",
      shortName: "Elec. Store",
      category: "Sales",
      description: "Retail store selling phones, tablets, laptops, monitors, TVs, and quadcopters.",
      buildTimeHrs: 1,
      wagePerHr: 172.5,
      constructionUnits: 5,
      notes: "Retail; does not produce items",
      sells: ["Laptops", "Monitors", "Quadcopter", "Smart phones", "Tablets", "Televisions"]
    },
    {
      id: "fashion_store",
      name: "Fashion Store",
      shortName: "Fashion St.",
      category: "Sales",
      description: "Retail store selling apparel, footwear, handbags, watches, and necklaces.",
      buildTimeHrs: 3,
      wagePerHr: 310.5,
      constructionUnits: 5,
      notes: "Retail; does not produce items",
      sells: ["Dress", "Gloves", "Handbags", "Luxury watch", "Necklace", "Sneakers", "Stiletto Heel", "Underwear"]
    },
    {
      id: "gas_station",
      name: "Gas Station",
      shortName: "Gas Station",
      category: "Sales",
      description: "Retail station selling petrol and diesel fuel to end consumers.",
      buildTimeHrs: 2,
      wagePerHr: 345,
      constructionUnits: 7,
      notes: "Retail; does not produce items",
      sells: ["Diesel", "Petrol"]
    },
    {
      id: "hardware_store",
      name: "Hardware Store",
      shortName: "Hardware",
      category: "Sales",
      description: "Retail store selling construction materials and tools to end consumers.",
      buildTimeHrs: 4,
      wagePerHr: 172.5,
      constructionUnits: 4,
      notes: "Retail; does not produce items",
      sells: ["Bricks", "Cement", "Planks", "Tools", "Windows"]
    },
    {
      id: "restaurant",
      name: "Restaurant",
      shortName: "Restaurant",
      category: "Sales",
      description: "Serves prepared dishes and beverages directly to diners; rating drives revenue.",
      buildTimeHrs: 3,
      wagePerHr: 690,
      constructionUnits: 26,
      notes: "Retail food service",
      sells: [
        "Apple cider",
        "Apple pie",
        "Bread",
        "Butter",
        "Cheese",
        "Cocktails",
        "Coffee powder",
        "Ginger beer",
        "Hamburger",
        "Lasagna",
        "Meat balls",
        "Milk",
        "Orange juice",
        "Pumpkin soup",
        "Salad",
        "Samosa"
      ]
    },
    {
      id: "sales_offices",
      name: "Sales Offices",
      shortName: "Sales Off.",
      category: "Sales",
      description: "Accepts and fulfills large B2B government/end-user orders for aerospace products.",
      buildTimeHrs: 2,
      wagePerHr: 586.5,
      constructionUnits: 18,
      notes: "Order-based aerospace sales",
      sells: ["BFR", "Jumbo jet", "Luxury jet", "Satellite", "Single engine plane", "Sub-orbital rocket"]
    },
    // ---- Seasonal Buildings (4) ----
    {
      id: "halloween_market",
      name: "Halloween Market",
      shortName: "Halloween",
      category: "Seasonal",
      description: "Seasonal retail stall selling Halloween items (Pumpkin, Jack o'lantern, Witch costume).",
      buildTimeHrs: 2,
      wagePerHr: 207,
      constructionUnits: 4,
      notes: "Seasonal retail",
      sells: ["Jack o'lantern", "Pumpkin", "Witch costume"]
    },
    {
      id: "pool_market",
      name: "Pool Market",
      shortName: "Pool Mkt",
      category: "Seasonal",
      description: "Seasonal summer retail stall selling ice cream (Chocolate & Apple ice cream).",
      buildTimeHrs: 2,
      wagePerHr: 241.5,
      constructionUnits: 3,
      notes: "Seasonal retail",
      sells: ["Apple icecream", "Chocolate icecream"]
    },
    {
      id: "spring_market",
      name: "Spring Market",
      shortName: "Spring Mkt",
      category: "Seasonal",
      description: "Seasonal spring retail stall selling Easter items (Easter Bunny, Cream egg).",
      buildTimeHrs: 1,
      wagePerHr: 241.5,
      constructionUnits: 2,
      notes: "Seasonal retail",
      sells: ["Cream egg", "Easter Bunny"]
    },
    {
      id: "xmas_market",
      name: "Xmas Market",
      shortName: "Xmas Mkt",
      category: "Seasonal",
      description: "Seasonal retail stall selling Christmas items (Xmas crackers, Xmas ornament, Tree).",
      buildTimeHrs: 2,
      wagePerHr: 241.5,
      constructionUnits: 5,
      notes: "Seasonal retail",
      sells: ["Tree", "Xmas crackers", "Xmas ornament"]
    },
    // ---- Recreation Buildings (3) ----
    {
      id: "lake",
      name: "Lake",
      shortName: "Lake",
      category: "Recreation",
      description: "Provides +3% per level company-wide production and sales speed bonus.",
      buildTimeHrs: 12,
      wagePerHr: 0,
      constructionUnits: 40,
      notes: "Adds recreation speed bonus",
      speedBonusPerLevel: 0.03
    },
    {
      id: "park",
      name: "Park",
      shortName: "Park",
      category: "Recreation",
      description: "Provides +3% per level company-wide production and sales speed bonus.",
      buildTimeHrs: 12,
      wagePerHr: 0,
      constructionUnits: 40,
      notes: "Adds recreation speed bonus",
      speedBonusPerLevel: 0.03
    },
    {
      id: "temple",
      name: "Temple",
      shortName: "Temple",
      category: "Recreation",
      description: "Provides +3% per level company-wide production and sales speed bonus.",
      buildTimeHrs: 12,
      wagePerHr: 0,
      constructionUnits: 40,
      notes: "Adds recreation speed bonus",
      speedBonusPerLevel: 0.03
    },
    // ---- Other Buildings (2) ----
    {
      id: "academy",
      name: "Academy",
      shortName: "Academy",
      category: "Other",
      description: "Trains executives faster and boosts executive bonuses by +2% per level.",
      buildTimeHrs: 8,
      wagePerHr: 0,
      constructionUnits: 19,
      notes: "Executive training facility",
      execBonusPerLevel: 0.02
    },
    {
      id: "bank",
      name: "Bank",
      shortName: "Bank",
      category: "Other",
      description: "Reduces accounting overhead and daily facility upkeep by 4% per level.",
      buildTimeHrs: 8,
      wagePerHr: 0,
      constructionUnits: 40,
      notes: "Reduces overhead & upkeep",
      upkeepReductionPerLevel: 0.04
    }
  ];
  var RAW_ITEMS = [
    // ---- Aerospace electronics (exact from JSON) ----
    { name: "Attitude control", buildingId: "aerospace_electronics", category: "aerospace", recipe: "Steel \xD73, Batteries \xD75, Electric motor \xD73", l1UnitsPerHour: 2.7158, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    { name: "Cockpit", buildingId: "aerospace_electronics", category: "aerospace", recipe: "High grade e-comps \xD74, Displays \xD78, Basic interior \xD71", l1UnitsPerHour: 2.2632, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    { name: "Flight computer", buildingId: "aerospace_electronics", category: "aerospace", recipe: "High grade e-comps \xD74, On-board computer \xD72", l1UnitsPerHour: 2.2632, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    { name: "Quadcopter", buildingId: "aerospace_electronics", category: "electronics", recipe: "On-board computer \xD71, Batteries \xD71, Electronic components \xD73, Plastic \xD72", l1UnitsPerHour: 12.4474, transportPerUnit: 2, soldAt: "Electronics store" },
    { name: "Satellite", buildingId: "aerospace_electronics", category: "aerospace", recipe: "Flight computer \xD74, Ion drive \xD71, High grade e-comps \xD78, Attitude control \xD72", l1UnitsPerHour: 0.1132, transportPerUnit: 10, soldAt: "Sales offices" },
    // ---- Aerospace factory (exact from JSON) ----
    { name: "Fuselage", buildingId: "aerospace_factory", category: "aerospace", recipe: "Carbon composite \xD740", l1UnitsPerHour: 3.3038, transportPerUnit: 2, soldAt: "Exchange / B2B Only" },
    { name: "Heat shield", buildingId: "aerospace_factory", category: "aerospace", recipe: "Steel \xD720, Silicon \xD730", l1UnitsPerHour: 12.0139, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    { name: "Orbital booster", buildingId: "aerospace_factory", category: "aerospace", recipe: "Fuselage \xD740, Propellant tank \xD716, Rocket engine \xD734", l1UnitsPerHour: 1.5017, transportPerUnit: 100, soldAt: "Non-retail" },
    { name: "Propellant tank", buildingId: "aerospace_factory", category: "aerospace", recipe: "Aluminium \xD750, Rocket fuel \xD7250", l1UnitsPerHour: 4.5052, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    { name: "Starship", buildingId: "aerospace_factory", category: "aerospace", recipe: "Cockpit \xD72, Heat shield \xD710, Attitude control \xD74, Propellant tank \xD76, Rocket engine \xD77", l1UnitsPerHour: 0.3003, transportPerUnit: 100, soldAt: "Non-retail" },
    { name: "Sub-orbital 2nd stage", buildingId: "aerospace_factory", category: "aerospace", recipe: "Fuselage \xD78, Propellant tank \xD72, Flight computer \xD72, Ion drive \xD74, Attitude control \xD72", l1UnitsPerHour: 3.0035, transportPerUnit: 20, soldAt: "Non-retail" },
    { name: "Wing", buildingId: "aerospace_factory", category: "aerospace", recipe: "Carbon composite \xD730, Aluminium \xD75", l1UnitsPerHour: 8.1094, transportPerUnit: 2, soldAt: "Exchange / B2B Only" },
    // ---- Bakery (exact from JSON) ----
    { name: "Apple pie", buildingId: "bakery", category: "food", recipe: "Dough \xD71, Apples \xD72, Sugar \xD72", l1UnitsPerHour: 5.979, transportPerUnit: 2, soldAt: "Grocery store; Restaurant" },
    { name: "Bread", buildingId: "bakery", category: "food", recipe: "Dough \xD71", l1UnitsPerHour: 11.958, transportPerUnit: 1, soldAt: "Grocery store; Restaurant", basePrice: 9.8 },
    { name: "Dough", buildingId: "bakery", category: "food", recipe: "Flour \xD72, Eggs \xD71, Butter \xD70.5", l1UnitsPerHour: 11.958, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    // ---- Beverage factory (exact from JSON) ----
    { name: "Apple cider", buildingId: "beverage_factory", category: "food", recipe: "Apples \xD78", l1UnitsPerHour: 36.5642, transportPerUnit: 1, soldAt: "Grocery store; Restaurant" },
    { name: "Apple juice", buildingId: "beverage_factory", category: "food", recipe: "Apples \xD75, Water \xD72", l1UnitsPerHour: 42, transportPerUnit: 1, soldAt: "Grocery store; Restaurant", basePrice: 12.5 },
    { name: "Ethanol", buildingId: "beverage_factory", category: "materials", recipe: "Power \xD720, Sugarcane \xD710", l1UnitsPerHour: 60.9403, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    { name: "Ginger beer", buildingId: "beverage_factory", category: "food", recipe: "Water \xD71, Vegetables \xD73, Sugar \xD72", l1UnitsPerHour: 73.1284, transportPerUnit: 1, soldAt: "Grocery store; Restaurant" },
    { name: "Orange juice", buildingId: "beverage_factory", category: "food", recipe: "Oranges \xD75, Sugar \xD71", l1UnitsPerHour: 91.4105, transportPerUnit: 1, soldAt: "Grocery store; Restaurant" },
    // ---- Car factory (exact from JSON) ----
    { name: "Basic interior", buildingId: "car_factory", category: "automotive", recipe: "Displays \xD72, Plastic \xD72, Fabric \xD75", l1UnitsPerHour: 31.888, transportPerUnit: 2, soldAt: "Exchange / B2B Only" },
    { name: "Bulldozer", buildingId: "car_factory", category: "automotive", recipe: "Steel \xD74, Car body \xD71, Combustion engine \xD72", l1UnitsPerHour: 5.5804, transportPerUnit: 5, soldAt: "Exchange / B2B Only" },
    { name: "Car body", buildingId: "car_factory", category: "automotive", recipe: "Aluminium \xD730, Glass \xD75, Steel \xD75", l1UnitsPerHour: 23.916, transportPerUnit: 2, soldAt: "Exchange / B2B Only" },
    { name: "Economy car", buildingId: "car_factory", category: "automotive", recipe: "Combustion engine \xD71, Basic interior \xD71, Car body \xD71, On-board computer \xD71", l1UnitsPerHour: 13.951, transportPerUnit: 5, soldAt: "Car dealership" },
    { name: "Economy e-car", buildingId: "car_factory", category: "automotive", recipe: "Electric motor \xD72, Basic interior \xD71, Car body \xD71, Batteries \xD715, On-board computer \xD71", l1UnitsPerHour: 19.93, transportPerUnit: 5, soldAt: "Car dealership" },
    { name: "Luxury car", buildingId: "car_factory", category: "automotive", recipe: "Combustion engine \xD72, Luxury car interior \xD71, Car body \xD71, On-board computer \xD72", l1UnitsPerHour: 1.993, transportPerUnit: 5, soldAt: "Car dealership" },
    { name: "Luxury car interior", buildingId: "car_factory", category: "automotive", recipe: "Displays \xD76, Aluminium \xD72, Leather \xD75", l1UnitsPerHour: 19.93, transportPerUnit: 2, soldAt: "Exchange / B2B Only" },
    { name: "Luxury e-car", buildingId: "car_factory", category: "automotive", recipe: "Electric motor \xD74, Luxury car interior \xD71, Car body \xD71, Batteries \xD730, On-board computer \xD72", l1UnitsPerHour: 3.986, transportPerUnit: 5, soldAt: "Car dealership" },
    { name: "Truck", buildingId: "car_factory", category: "automotive", recipe: "Combustion engine \xD76, Basic interior \xD71, Car body \xD71, Steel \xD710, On-board computer \xD71", l1UnitsPerHour: 4.7832, transportPerUnit: 5, soldAt: "Car dealership" },
    // ---- Catering (exact from JSON) ----
    { name: "Cocktails", buildingId: "catering", category: "food", recipe: "Orange juice \xD71, Apple cider \xD71, Ginger beer \xD72, Coffee powder \xD78", l1UnitsPerHour: 0.5214, transportPerUnit: 2, soldAt: "Restaurant" },
    { name: "Hamburger", buildingId: "catering", category: "food", recipe: "Steak \xD74, Vegetables \xD73, Butter \xD71, Bread \xD70.5, Vegetable oil \xD70.5", l1UnitsPerHour: 0.5214, transportPerUnit: 2, soldAt: "Restaurant" },
    { name: "Lasagna", buildingId: "catering", category: "food", recipe: "Steak \xD71, Cheese \xD70.5, Pasta \xD71, Sauce \xD71", l1UnitsPerHour: 1.5643, transportPerUnit: 2, soldAt: "Restaurant" },
    { name: "Meat balls", buildingId: "catering", category: "food", recipe: "Sausages \xD72, Bread \xD71, Sauce \xD71, Vegetable oil \xD70.5", l1UnitsPerHour: 1.0429, transportPerUnit: 2, soldAt: "Restaurant" },
    { name: "Pumpkin soup", buildingId: "catering", category: "food", recipe: "Butter \xD72, Pumpkin \xD710, Bread \xD70.5", l1UnitsPerHour: 2.0857, transportPerUnit: 2, soldAt: "Restaurant" },
    { name: "Salad", buildingId: "catering", category: "food", recipe: "Vegetables \xD75, Vegetable oil \xD70.5, Cheese \xD72", l1UnitsPerHour: 2.0857, transportPerUnit: 2, soldAt: "Restaurant" },
    { name: "Samosa", buildingId: "catering", category: "food", recipe: "Vegetables \xD75, Vegetable oil \xD71, Flour \xD74", l1UnitsPerHour: 1.825, transportPerUnit: 2, soldAt: "Restaurant" },
    { name: "Sauce", buildingId: "catering", category: "food", recipe: "Vegetables \xD72, Butter \xD70.5, Water \xD70.5", l1UnitsPerHour: 0.7822, transportPerUnit: 2, soldAt: "Exchange / B2B Only" },
    // ---- Concrete plant (exact from JSON) ----
    { name: "Bricks", buildingId: "concrete_plant", category: "construction", recipe: "Clay \xD70.5", l1UnitsPerHour: 367.3526, transportPerUnit: 1, soldAt: "Hardware store" },
    { name: "Cement", buildingId: "concrete_plant", category: "construction", recipe: "Limestone \xD73", l1UnitsPerHour: 298.474, transportPerUnit: 1, soldAt: "Hardware store" },
    { name: "Reinforced concrete", buildingId: "concrete_plant", category: "construction", recipe: "Cement \xD715, Sand \xD720, Water \xD720, Steel \xD75", l1UnitsPerHour: 188.2682, transportPerUnit: 10, soldAt: "Exchange / B2B Only" },
    // ---- Construction factory (exact from JSON) ----
    { name: "Beams", buildingId: "construction_factory", category: "construction", recipe: "Steel \xD71, Power \xD74", l1UnitsPerHour: 129.9803, transportPerUnit: 5, soldAt: "Exchange / B2B Only" },
    { name: "Planks", buildingId: "construction_factory", category: "construction", recipe: "Wood \xD70.5", l1UnitsPerHour: 115.1254, transportPerUnit: 1, soldAt: "Hardware store" },
    { name: "Tools", buildingId: "construction_factory", category: "construction", recipe: "Steel \xD70.5, Planks \xD70.5, Electronic components \xD71, Batteries \xD71", l1UnitsPerHour: 25.9961, transportPerUnit: 1, soldAt: "Hardware store" },
    { name: "Windows", buildingId: "construction_factory", category: "construction", recipe: "Aluminium \xD72, Glass \xD71", l1UnitsPerHour: 16.7118, transportPerUnit: 1, soldAt: "Hardware store" },
    // ---- Electronics factory (exact from JSON) ----
    { name: "Batteries", buildingId: "electronics_factory", category: "electronics", recipe: "Chemicals \xD74", l1UnitsPerHour: 25.2555, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    { name: "Displays", buildingId: "electronics_factory", category: "electronics", recipe: "Silicon \xD75, Chemicals \xD74", l1UnitsPerHour: 32.1434, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    { name: "Electronic components", buildingId: "electronics_factory", category: "electronics", recipe: "Silicon \xD73, Chemicals \xD71", l1UnitsPerHour: 41.3272, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    { name: "High grade e-comps", buildingId: "electronics_factory", category: "electronics", recipe: "Silicon \xD74, Chemicals \xD73, Golden bars \xD70.0625", l1UnitsPerHour: 1.8368, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    { name: "Jack o'lantern", buildingId: "electronics_factory", category: "seasonal", recipe: "Pumpkin \xD71, Electronic components \xD70.5", l1UnitsPerHour: 284.6983, transportPerUnit: 1, soldAt: "Halloween market" },
    { name: "Laptops", buildingId: "electronics_factory", category: "electronics", recipe: "Processors \xD74, Electronic components \xD73, Batteries \xD72, Displays \xD72, Plastic \xD73", l1UnitsPerHour: 9.1838, transportPerUnit: 2, soldAt: "Electronics store" },
    { name: "Monitors", buildingId: "electronics_factory", category: "electronics", recipe: "Electronic components \xD72, Displays \xD73, Plastic \xD73", l1UnitsPerHour: 18.3676, transportPerUnit: 2, soldAt: "Electronics store" },
    { name: "On-board computer", buildingId: "electronics_factory", category: "electronics", recipe: "Processors \xD72, Electronic components \xD73", l1UnitsPerHour: 13.7757, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    { name: "Processors", buildingId: "electronics_factory", category: "electronics", recipe: "Silicon \xD74, Chemicals \xD71", l1UnitsPerHour: 9.1838, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    { name: "Robots", buildingId: "electronics_factory", category: "electronics", recipe: "Electric motor \xD71, Processors \xD72, Plastic \xD710", l1UnitsPerHour: 2.296, transportPerUnit: 2, soldAt: "Exchange / B2B Only" },
    { name: "Smart phones", buildingId: "electronics_factory", category: "electronics", recipe: "Processors \xD72, Electronic components \xD71, Batteries \xD71, Displays \xD71, Aluminium \xD72", l1UnitsPerHour: 11.4798, transportPerUnit: 2, soldAt: "Electronics store" },
    { name: "Tablets", buildingId: "electronics_factory", category: "electronics", recipe: "Processors \xD72, Electronic components \xD71, Batteries \xD71, Displays \xD72, Aluminium \xD73", l1UnitsPerHour: 11.4798, transportPerUnit: 2, soldAt: "Electronics store" },
    { name: "Televisions", buildingId: "electronics_factory", category: "electronics", recipe: "Processors \xD71, Electronic components \xD74, Displays \xD74, Plastic \xD75", l1UnitsPerHour: 16.0717, transportPerUnit: 2, soldAt: "Electronics store" },
    // ---- Factory (exact from JSON) ----
    { name: "Aluminium", buildingId: "factory", category: "materials", recipe: "Power \xD715, Bauxite \xD71", l1UnitsPerHour: 119.7908, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    { name: "Carbon composite", buildingId: "factory", category: "materials", recipe: "Carbon fibers \xD78", l1UnitsPerHour: 68.4519, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    { name: "Chemicals", buildingId: "factory", category: "materials", recipe: "Power \xD70.2, Minerals \xD71", l1UnitsPerHour: 213.9121, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    { name: "Glass", buildingId: "factory", category: "materials", recipe: "Power \xD72, Silicon \xD71", l1UnitsPerHour: 128.3472, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    { name: "Golden bars", buildingId: "factory", category: "materials", recipe: "Power \xD740, Gold ore \xD7200", l1UnitsPerHour: 29.9477, transportPerUnit: 1e3, soldAt: "Exchange / B2B Only" },
    { name: "Silicon", buildingId: "factory", category: "materials", recipe: "Power \xD73, Sand \xD72", l1UnitsPerHour: 154.0167, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    { name: "Steel", buildingId: "factory", category: "materials", recipe: "Power \xD75, Iron ore \xD71, Chemicals \xD70.1", l1UnitsPerHour: 192.5209, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    { name: "Xmas crackers", buildingId: "factory", category: "seasonal", recipe: "Chemicals \xD70.5, Plastic \xD70.1", l1UnitsPerHour: 222.4685, transportPerUnit: 0.5, soldAt: "Xmas market" },
    { name: "Xmas ornament", buildingId: "factory", category: "seasonal", recipe: "Glass \xD70.5, Minerals \xD70.25, Aluminium \xD70.125", l1UnitsPerHour: 179.6861, transportPerUnit: 0.5, soldAt: "Xmas market" },
    // ---- Farm (exact from JSON + remaining farm crops) ----
    { name: "Apples", buildingId: "farm", category: "agriculture", recipe: "Water \xD73, Seeds \xD71", l1UnitsPerHour: 202.1884, transportPerUnit: 1, soldAt: "Grocery store", basePrice: 3.4 },
    { name: "Cocoa", buildingId: "farm", category: "agriculture", recipe: "Water \xD71, Seeds \xD71", l1UnitsPerHour: 169.8383, transportPerUnit: 0.1, soldAt: "Exchange / B2B Only", basePrice: 7.4 },
    { name: "Coffee beans", buildingId: "farm", category: "agriculture", recipe: "Water \xD70.5, Seeds \xD71", l1UnitsPerHour: 412.4644, transportPerUnit: 0.1, soldAt: "Exchange / B2B Only", basePrice: 6.5 },
    { name: "Cotton", buildingId: "farm", category: "agriculture", recipe: "Water \xD71, Seeds \xD71", l1UnitsPerHour: 258.8012, transportPerUnit: 0.5, soldAt: "Exchange / B2B Only" },
    { name: "Grain", buildingId: "farm", category: "agriculture", recipe: "Water \xD70.5, Seeds \xD71", l1UnitsPerHour: 808.7538, transportPerUnit: 0.1, soldAt: "Exchange / B2B Only", basePrice: 2.2 },
    { name: "Grapes", buildingId: "farm", category: "agriculture", recipe: "Water \xD74, Seeds \xD71", l1UnitsPerHour: 161.7508, transportPerUnit: 1, soldAt: "Grocery store", basePrice: 5.2 },
    { name: "Oranges", buildingId: "farm", category: "agriculture", recipe: "Water \xD73, Seeds \xD71", l1UnitsPerHour: 186.0134, transportPerUnit: 1, soldAt: "Grocery store", basePrice: 3.8 },
    { name: "Pumpkin", buildingId: "farm", category: "seasonal", recipe: "Water \xD78, Seeds \xD72", l1UnitsPerHour: 137.4881, transportPerUnit: 1, soldAt: "Halloween market" },
    { name: "Seeds", buildingId: "farm", category: "raw", recipe: "Water \xD70.5", l1UnitsPerHour: 420, transportPerUnit: 0.1, soldAt: "Exchange / B2B Only", basePrice: 1.6 },
    { name: "Sugarcane", buildingId: "farm", category: "agriculture", recipe: "Water \xD73, Seeds \xD71", l1UnitsPerHour: 240, transportPerUnit: 0.5, soldAt: "Exchange / B2B Only", basePrice: 2.6 },
    { name: "Vegetables", buildingId: "farm", category: "agriculture", recipe: "Water \xD72, Seeds \xD71", l1UnitsPerHour: 210, transportPerUnit: 0.5, soldAt: "Exchange / B2B Only" },
    { name: "Wood", buildingId: "farm", category: "agriculture", recipe: "Water \xD74, Seeds \xD71", l1UnitsPerHour: 145, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    // ---- Fashion factory ----
    { name: "Fabric", buildingId: "fashion_factory", category: "fashion", recipe: "Cotton \xD72, Power \xD71", l1UnitsPerHour: 120, transportPerUnit: 0.5, soldAt: "Exchange / B2B Only" },
    { name: "Underwear", buildingId: "fashion_factory", category: "fashion", recipe: "Fabric \xD71", l1UnitsPerHour: 95, transportPerUnit: 0.5, soldAt: "Fashion store" },
    { name: "Gloves", buildingId: "fashion_factory", category: "fashion", recipe: "Fabric \xD71, Leather \xD70.5", l1UnitsPerHour: 68, transportPerUnit: 0.5, soldAt: "Fashion store" },
    { name: "Dress", buildingId: "fashion_factory", category: "fashion", recipe: "Fabric \xD73, Plastic \xD70.5", l1UnitsPerHour: 52, transportPerUnit: 1, soldAt: "Fashion store" },
    { name: "Sneakers", buildingId: "fashion_factory", category: "fashion", recipe: "Plastic \xD71, Fabric \xD71, Leather \xD70.5", l1UnitsPerHour: 48, transportPerUnit: 1, soldAt: "Fashion store" },
    { name: "Stiletto Heel", buildingId: "fashion_factory", category: "fashion", recipe: "Leather \xD71, Plastic \xD70.5", l1UnitsPerHour: 36, transportPerUnit: 1, soldAt: "Fashion store" },
    { name: "Handbags", buildingId: "fashion_factory", category: "fashion", recipe: "Leather \xD72, Fabric \xD71", l1UnitsPerHour: 28, transportPerUnit: 1, soldAt: "Fashion store" },
    { name: "Luxury watch", buildingId: "fashion_factory", category: "fashion", recipe: "Electronic components \xD72, Glass \xD71, Golden bars \xD70.05", l1UnitsPerHour: 6.5, transportPerUnit: 1, soldAt: "Fashion store" },
    { name: "Necklace", buildingId: "fashion_factory", category: "fashion", recipe: "Golden bars \xD70.04, Minerals \xD72", l1UnitsPerHour: 9.5, transportPerUnit: 1, soldAt: "Fashion store" },
    { name: "Witch costume", buildingId: "fashion_factory", category: "seasonal", recipe: "Fabric \xD73, Plastic \xD71", l1UnitsPerHour: 54, transportPerUnit: 1, soldAt: "Halloween market" },
    // ---- Food processing plant ----
    { name: "Sugar", buildingId: "food_processing_plant", category: "food", recipe: "Sugarcane \xD72, Power \xD71", l1UnitsPerHour: 130, transportPerUnit: 0.5, soldAt: "Exchange / B2B Only", basePrice: 6.2 },
    { name: "Butter", buildingId: "food_processing_plant", category: "food", recipe: "Milk \xD73, Power \xD71", l1UnitsPerHour: 45, transportPerUnit: 0.5, soldAt: "Restaurant" },
    { name: "Cheese", buildingId: "food_processing_plant", category: "food", recipe: "Milk \xD74, Power \xD71", l1UnitsPerHour: 38, transportPerUnit: 1, soldAt: "Grocery store; Restaurant" },
    { name: "Vegetable oil", buildingId: "food_processing_plant", category: "food", recipe: "Vegetables \xD74, Power \xD71", l1UnitsPerHour: 64, transportPerUnit: 0.5, soldAt: "Exchange / B2B Only" },
    { name: "Pasta", buildingId: "food_processing_plant", category: "food", recipe: "Flour \xD72, Eggs \xD71, Water \xD71", l1UnitsPerHour: 58, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    { name: "Chocolate", buildingId: "food_processing_plant", category: "food", recipe: "Cocoa \xD72, Sugar \xD71, Milk \xD71", l1UnitsPerHour: 42, transportPerUnit: 1, soldAt: "Grocery store", basePrice: 24.5 },
    { name: "Frozen pizza", buildingId: "food_processing_plant", category: "food", recipe: "Dough \xD71, Cheese \xD71, Sauce \xD70.5", l1UnitsPerHour: 34, transportPerUnit: 1, soldAt: "Grocery store" },
    { name: "Apple icecream", buildingId: "food_processing_plant", category: "seasonal", recipe: "Apples \xD72, Milk \xD71, Sugar \xD71", l1UnitsPerHour: 52, transportPerUnit: 1, soldAt: "Pool market" },
    { name: "Chocolate icecream", buildingId: "food_processing_plant", category: "seasonal", recipe: "Chocolate \xD71, Milk \xD71, Sugar \xD71", l1UnitsPerHour: 46, transportPerUnit: 1, soldAt: "Pool market" },
    { name: "Cream egg", buildingId: "food_processing_plant", category: "seasonal", recipe: "Chocolate \xD71, Sugar \xD71, Eggs \xD71", l1UnitsPerHour: 56, transportPerUnit: 1, soldAt: "Spring market" },
    { name: "Easter Bunny", buildingId: "food_processing_plant", category: "seasonal", recipe: "Chocolate \xD72, Sugar \xD71", l1UnitsPerHour: 44, transportPerUnit: 1, soldAt: "Spring market" },
    { name: "Ramadan sweets", buildingId: "food_processing_plant", category: "seasonal", recipe: "Flour \xD72, Sugar \xD72, Butter \xD71", l1UnitsPerHour: 48, transportPerUnit: 1, soldAt: "Grocery store" },
    // ---- Forest nursery ----
    { name: "Tree", buildingId: "forest_nursery", category: "seasonal", recipe: "Water \xD75, Seeds \xD72", l1UnitsPerHour: 32, transportPerUnit: 2, soldAt: "Xmas market" },
    // ---- General contractor ----
    { name: "Construction units", buildingId: "general_contractor", category: "construction", recipe: "Reinforced concrete \xD71, Bricks \xD74, Planks \xD74, Beams \xD71, Tools \xD70.5", l1UnitsPerHour: 18, transportPerUnit: 5, soldAt: "Exchange / B2B Only" },
    // ---- Hangar ----
    { name: "Single engine plane", buildingId: "hangar", category: "aerospace", recipe: "Fuselage \xD71, Wing \xD72, Cockpit \xD71, Combustion engine \xD71", l1UnitsPerHour: 1.8, transportPerUnit: 20, soldAt: "Sales offices" },
    { name: "Luxury jet", buildingId: "hangar", category: "aerospace", recipe: "Fuselage \xD74, Wing \xD72, Cockpit \xD71, Jet engine \xD72, Luxury car interior \xD74", l1UnitsPerHour: 0.45, transportPerUnit: 50, soldAt: "Sales offices" },
    { name: "Jumbo jet", buildingId: "hangar", category: "aerospace", recipe: "Fuselage \xD712, Wing \xD74, Cockpit \xD72, Jet engine \xD74, Basic interior \xD712", l1UnitsPerHour: 0.22, transportPerUnit: 100, soldAt: "Sales offices" },
    // ---- Mill ----
    { name: "Flour", buildingId: "mill", category: "food", recipe: "Grain \xD72", l1UnitsPerHour: 110, transportPerUnit: 0.5, soldAt: "Exchange / B2B Only", basePrice: 5.6 },
    { name: "Fodder", buildingId: "mill", category: "agriculture", recipe: "Grain \xD72, Water \xD71", l1UnitsPerHour: 180, transportPerUnit: 0.5, soldAt: "Exchange / B2B Only" },
    { name: "Coffee powder", buildingId: "mill", category: "food", recipe: "Coffee beans \xD74, Power \xD71", l1UnitsPerHour: 65, transportPerUnit: 0.5, soldAt: "Grocery store; Restaurant", basePrice: 18 },
    // ---- Mine ----
    { name: "Minerals", buildingId: "mine", category: "raw", recipe: "Power \xD710, Water \xD72", l1UnitsPerHour: 135, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    { name: "Bauxite", buildingId: "mine", category: "raw", recipe: "Power \xD712, Water \xD71", l1UnitsPerHour: 120, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    { name: "Iron ore", buildingId: "mine", category: "raw", recipe: "Power \xD78, Water \xD71", l1UnitsPerHour: 175, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    { name: "Gold ore", buildingId: "mine", category: "raw", recipe: "Power \xD725, Water \xD74", l1UnitsPerHour: 45, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    // ---- Oil rig ----
    { name: "Crude oil", buildingId: "oil_rig", category: "raw", recipe: "Power \xD720", l1UnitsPerHour: 95, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    { name: "Methane", buildingId: "oil_rig", category: "raw", recipe: "Power \xD718", l1UnitsPerHour: 88, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    // ---- Power plant ----
    { name: "Power", buildingId: "power_plant", category: "raw", recipe: "", l1UnitsPerHour: 1200, transportPerUnit: 0, soldAt: "Exchange / B2B Only", basePrice: 0.24 },
    // ---- Propulsion factory ----
    { name: "Electric motor", buildingId: "propulsion_factory", category: "automotive", recipe: "Steel \xD72, Electronic components \xD73", l1UnitsPerHour: 24, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    { name: "Combustion engine", buildingId: "propulsion_factory", category: "automotive", recipe: "Steel \xD76, Aluminium \xD74, Electronic components \xD72", l1UnitsPerHour: 14, transportPerUnit: 2, soldAt: "Exchange / B2B Only" },
    { name: "Jet engine", buildingId: "propulsion_factory", category: "aerospace", recipe: "Aluminium \xD720, Steel \xD715, High grade e-comps \xD74", l1UnitsPerHour: 3.2, transportPerUnit: 5, soldAt: "Exchange / B2B Only" },
    { name: "Rocket engine", buildingId: "propulsion_factory", category: "aerospace", recipe: "Steel \xD725, Aluminium \xD720, High grade e-comps \xD76", l1UnitsPerHour: 2.1, transportPerUnit: 10, soldAt: "Exchange / B2B Only" },
    { name: "Solid fuel booster", buildingId: "propulsion_factory", category: "aerospace", recipe: "Aluminium \xD730, Chemicals \xD740, Rocket fuel \xD7100", l1UnitsPerHour: 4.5, transportPerUnit: 10, soldAt: "Exchange / B2B Only" },
    { name: "Ion drive", buildingId: "propulsion_factory", category: "aerospace", recipe: "High grade e-comps \xD78, Batteries \xD712, Carbon composite \xD710", l1UnitsPerHour: 1.4, transportPerUnit: 5, soldAt: "Exchange / B2B Only" },
    // ---- Quarry ----
    { name: "Sand", buildingId: "quarry", category: "raw", recipe: "Power \xD72", l1UnitsPerHour: 360, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    { name: "Clay", buildingId: "quarry", category: "raw", recipe: "Power \xD72", l1UnitsPerHour: 320, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    { name: "Limestone", buildingId: "quarry", category: "raw", recipe: "Power \xD73", l1UnitsPerHour: 280, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    // ---- Ranch ----
    { name: "Eggs", buildingId: "ranch", category: "agriculture", recipe: "Grain \xD71, Water \xD71", l1UnitsPerHour: 140, transportPerUnit: 0.5, soldAt: "Grocery store" },
    { name: "Milk", buildingId: "ranch", category: "agriculture", recipe: "Fodder \xD71, Water \xD72", l1UnitsPerHour: 110, transportPerUnit: 0.5, soldAt: "Restaurant" },
    { name: "Leather", buildingId: "ranch", category: "agriculture", recipe: "Fodder \xD72, Water \xD72", l1UnitsPerHour: 52, transportPerUnit: 0.5, soldAt: "Exchange / B2B Only" },
    { name: "Cows", buildingId: "ranch", category: "agriculture", recipe: "Fodder \xD74, Water \xD74", l1UnitsPerHour: 18, transportPerUnit: 2, soldAt: "Exchange / B2B Only" },
    { name: "Pigs", buildingId: "ranch", category: "agriculture", recipe: "Fodder \xD73, Water \xD73", l1UnitsPerHour: 26, transportPerUnit: 2, soldAt: "Exchange / B2B Only" },
    // ---- Refinery ----
    { name: "Petrol", buildingId: "refinery", category: "materials", recipe: "Crude oil \xD71, Ethanol \xD70.2, Power \xD75", l1UnitsPerHour: 85, transportPerUnit: 1, soldAt: "Gas station" },
    { name: "Diesel", buildingId: "refinery", category: "materials", recipe: "Crude oil \xD71, Ethanol \xD70.1, Power \xD75", l1UnitsPerHour: 90, transportPerUnit: 1, soldAt: "Gas station" },
    { name: "Plastic", buildingId: "refinery", category: "materials", recipe: "Crude oil \xD70.5, Power \xD75", l1UnitsPerHour: 135, transportPerUnit: 0.5, soldAt: "Exchange / B2B Only" },
    { name: "Carbon fibers", buildingId: "refinery", category: "materials", recipe: "Crude oil \xD71, Power \xD710", l1UnitsPerHour: 76, transportPerUnit: 0.5, soldAt: "Exchange / B2B Only" },
    { name: "Rocket fuel", buildingId: "refinery", category: "aerospace", recipe: "Methane \xD71, Power \xD78", l1UnitsPerHour: 95, transportPerUnit: 1, soldAt: "Exchange / B2B Only" },
    // ---- Shipping depot ----
    { name: "Transport", buildingId: "shipping_depot", category: "materials", recipe: "Power \xD72, Diesel \xD70.05", l1UnitsPerHour: 650, transportPerUnit: 0, soldAt: "Exchange / B2B Only", basePrice: 0.42 },
    // ---- Slaughterhouse ----
    { name: "Steak", buildingId: "slaughterhouse", category: "food", recipe: "Cows \xD70.5, Power \xD72", l1UnitsPerHour: 32, transportPerUnit: 1, soldAt: "Grocery store" },
    { name: "Sausages", buildingId: "slaughterhouse", category: "food", recipe: "Pigs \xD70.5, Power \xD72", l1UnitsPerHour: 44, transportPerUnit: 1, soldAt: "Grocery store" },
    // ---- Vertical integration facility ----
    { name: "Sub-orbital rocket", buildingId: "vertical_integration_facility", category: "aerospace", recipe: "Sub-orbital 2nd stage \xD71, Solid fuel booster \xD72, Flight computer \xD71", l1UnitsPerHour: 0.85, transportPerUnit: 50, soldAt: "Sales offices" },
    { name: "BFR", buildingId: "vertical_integration_facility", category: "aerospace", recipe: "Orbital booster \xD71, Starship \xD71", l1UnitsPerHour: 0.14, transportPerUnit: 200, soldAt: "Sales offices" },
    // ---- Water reservoir ----
    { name: "Water", buildingId: "reservoir", category: "raw", recipe: "", l1UnitsPerHour: 260, transportPerUnit: 0, soldAt: "Exchange / B2B Only", basePrice: 0.45 },
    // ---- Research units (all 9 Research buildings + legacy Agri-Research) ----
    { name: "Agri-Research", buildingId: "rd_lab", category: "research", recipe: "", l1UnitsPerHour: 3.5, transportPerUnit: 0, soldAt: "Exchange / B2B Only", basePrice: 85 },
    { name: "Automotive research", buildingId: "automotive_rd", category: "research", recipe: "", l1UnitsPerHour: 2.5, transportPerUnit: 0, soldAt: "Exchange / B2B Only", basePrice: 280 },
    { name: "Breeding research", buildingId: "breeding_laboratory", category: "research", recipe: "", l1UnitsPerHour: 3, transportPerUnit: 0, soldAt: "Exchange / B2B Only", basePrice: 210 },
    { name: "Chemistry research", buildingId: "chemistry_laboratory", category: "research", recipe: "", l1UnitsPerHour: 2.8, transportPerUnit: 0, soldAt: "Exchange / B2B Only", basePrice: 240 },
    { name: "Materials research", buildingId: "chemistry_laboratory", category: "research", recipe: "", l1UnitsPerHour: 2.8, transportPerUnit: 0, soldAt: "Exchange / B2B Only", basePrice: 235 },
    { name: "Fashion research", buildingId: "fashion_design", category: "research", recipe: "", l1UnitsPerHour: 3.4, transportPerUnit: 0, soldAt: "Exchange / B2B Only", basePrice: 195 },
    { name: "Recipes", buildingId: "kitchen", category: "research", recipe: "", l1UnitsPerHour: 3.2, transportPerUnit: 0, soldAt: "Exchange / B2B Only", basePrice: 220 },
    { name: "Aerospace research", buildingId: "launch_pad", category: "research", recipe: "Sub-orbital rocket \xD70.02", l1UnitsPerHour: 2.2, transportPerUnit: 0, soldAt: "Exchange / B2B Only", basePrice: 420 },
    { name: "Electronics research", buildingId: "physics_laboratory", category: "research", recipe: "", l1UnitsPerHour: 2.4, transportPerUnit: 0, soldAt: "Exchange / B2B Only", basePrice: 310 },
    { name: "Energy research", buildingId: "physics_laboratory", category: "research", recipe: "", l1UnitsPerHour: 3, transportPerUnit: 0, soldAt: "Exchange / B2B Only", basePrice: 250 },
    { name: "Mining research", buildingId: "physics_laboratory", category: "research", recipe: "", l1UnitsPerHour: 3, transportPerUnit: 0, soldAt: "Exchange / B2B Only", basePrice: 245 },
    { name: "Plant research", buildingId: "plant_research_center", category: "research", recipe: "", l1UnitsPerHour: 3.6, transportPerUnit: 0, soldAt: "Exchange / B2B Only", basePrice: 185 },
    { name: "Software", buildingId: "software_rd", category: "research", recipe: "", l1UnitsPerHour: 2.6, transportPerUnit: 0, soldAt: "Exchange / B2B Only", basePrice: 340 }
  ];
  function parseRecipeString(recipeStr) {
    if (!recipeStr || !recipeStr.trim()) return [];
    const parts = recipeStr.split(",");
    const inputs = [];
    for (const part of parts) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const match = trimmed.match(/^(.+?)\s*[×x]\s*([0-9.]+)$/i);
      if (!match) continue;
      const itemName = match[1].trim();
      const qty = parseFloat(match[2]);
      if (Number.isFinite(qty) && qty > 0) {
        inputs.push({ itemId: toItemId(itemName), qty });
      }
    }
    return inputs;
  }
  function buildCatalogData() {
    const buildingSpecMap = /* @__PURE__ */ new Map();
    for (const b of RAW_BUILDINGS) {
      buildingSpecMap.set(b.id, b);
    }
    const parsedItems = RAW_ITEMS.map((item) => ({
      ...item,
      id: item.id ?? toItemId(item.name),
      inputs: parseRecipeString(item.recipe)
    }));
    const priceMap = /* @__PURE__ */ new Map();
    for (const it of parsedItems) {
      if (it.basePrice !== void 0) {
        priceMap.set(it.id, it.basePrice);
      } else {
        const bSpec = buildingSpecMap.get(it.buildingId);
        const wagePerUnit = (bSpec?.wagePerHr ?? 250) / Math.max(0.05, it.l1UnitsPerHour);
        priceMap.set(it.id, Math.max(0.25, Math.round(wagePerUnit * 1.25 * 100) / 100));
      }
    }
    for (let pass = 0; pass < 6; pass++) {
      for (const it of parsedItems) {
        if (it.basePrice !== void 0) continue;
        const bSpec = buildingSpecMap.get(it.buildingId);
        const wagePerUnit = (bSpec?.wagePerHr ?? 250) / Math.max(0.05, it.l1UnitsPerHour);
        let inputSum = 0;
        for (const inp of it.inputs) {
          inputSum += (priceMap.get(inp.itemId) ?? 5) * inp.qty;
        }
        const transportCost = it.transportPerUnit * 0.35;
        const computed = Math.max(0.25, (inputSum + wagePerUnit + transportCost) * 1.14);
        priceMap.set(it.id, Math.round(computed * 100) / 100);
      }
    }
    const retailItems = /* @__PURE__ */ new Set();
    for (const b of RAW_BUILDINGS) {
      if (b.sells) {
        for (const name of b.sells) {
          retailItems.add(toItemId(name));
        }
      }
    }
    const resources = {};
    for (const it of parsedItems) {
      const basePrice = priceMap.get(it.id) ?? 10;
      const isRetail = retailItems.has(it.id) || Boolean(
        it.soldAt && !it.soldAt.toLowerCase().includes("b2b only") && !it.soldAt.toLowerCase().includes("non-retail")
      );
      const retailDemand = isRetail ? Math.max(0.4, Math.min(45, Math.round(75 / Math.sqrt(Math.max(1, basePrice)) * 10) / 10)) : 0;
      resources[it.id] = {
        id: it.id,
        name: it.name,
        category: it.category,
        basePrice,
        volatility: it.category === "research" ? 0.06 : it.category === "raw" ? 0.08 : 0.11,
        retailEligible: isRetail,
        retailBaseDemandPerHr: retailDemand,
        transportPerUnit: it.transportPerUnit,
        soldAt: it.soldAt,
        color: CATEGORY_COLORS[it.category] ?? "#38bdf8"
      };
    }
    const recipesByBuilding = /* @__PURE__ */ new Map();
    for (const it of parsedItems) {
      const bSpec = buildingSpecMap.get(it.buildingId);
      const wageHr = bSpec?.wagePerHr ?? 250;
      const hoursPerBatch = it.l1UnitsPerHour < 1 ? 6 : it.l1UnitsPerHour < 10 ? 4 : it.l1UnitsPerHour < 60 ? 3 : 2;
      const outputQty = it.l1UnitsPerHour * hoursPerBatch >= 10 ? Math.round(it.l1UnitsPerHour * hoursPerBatch) : Math.max(1, Math.round(it.l1UnitsPerHour * hoursPerBatch * 10) / 10);
      const batchInputs = it.inputs.map((inp) => ({
        itemId: inp.itemId,
        qty: Math.max(1, Math.round(inp.qty * outputQty))
      }));
      const recipe = {
        id: `make_${it.id}`,
        outputId: it.id,
        outputQty,
        inputs: batchInputs,
        hoursPerBatch,
        wageCostPerBatch: Math.max(40, Math.round(wageHr * hoursPerBatch * 0.45)),
        l1UnitsPerHour: it.l1UnitsPerHour
      };
      const arr = recipesByBuilding.get(it.buildingId) ?? [];
      arr.push(recipe);
      recipesByBuilding.set(it.buildingId, arr);
    }
    recipesByBuilding.set("plantation", [
      {
        id: "grow_seeds",
        outputId: "seeds",
        outputQty: 180,
        inputs: [{ itemId: "water", qty: 60 }],
        hoursPerBatch: 2,
        wageCostPerBatch: 75
      },
      {
        id: "grow_sugar_cane",
        outputId: "sugar_cane",
        outputQty: 140,
        inputs: [
          { itemId: "water", qty: 90 },
          { itemId: "seeds", qty: 20 }
        ],
        hoursPerBatch: 3,
        wageCostPerBatch: 110
      },
      {
        id: "grow_cocoa",
        outputId: "cocoa",
        outputQty: 85,
        inputs: [
          { itemId: "water", qty: 65 },
          { itemId: "seeds", qty: 20 }
        ],
        hoursPerBatch: 3,
        wageCostPerBatch: 130
      }
    ]);
    const resRecipes = recipesByBuilding.get("reservoir");
    if (resRecipes && resRecipes[0]) {
      resRecipes[0].id = "pump_water";
    }
    const buildings = {};
    for (const b of RAW_BUILDINGS) {
      const cu = Math.max(2, b.constructionUnits);
      const buildCost = Math.round((8e3 + cu * 2400) / 500) * 500;
      const upgradeBaseCost = Math.round(buildCost * 0.75 / 500) * 500;
      const dailyUpkeep = b.wagePerHr > 0 ? Math.round(b.wagePerHr * 1.15) : Math.round(cu * 18);
      const isRetail = b.category === "Sales" || b.category === "Seasonal";
      buildings[b.id] = {
        type: b.id,
        name: b.name,
        shortName: b.shortName ?? b.name.slice(0, 11),
        category: b.category,
        description: b.description,
        buildCost,
        upgradeBaseCost,
        dailyUpkeep,
        buildTimeHrs: b.buildTimeHrs,
        wagePerHr: b.wagePerHr,
        constructionUnits: b.constructionUnits,
        color: BUILDING_CATEGORY_COLORS[b.category] ?? "#10b981",
        recipes: recipesByBuilding.get(b.id) ?? [],
        isRetail,
        sellsItems: b.sells ? b.sells.map(toItemId) : void 0,
        hasTexture: Boolean(b.hasTexture),
        speedBonusPerLevel: b.speedBonusPerLevel,
        upkeepReductionPerLevel: b.upkeepReductionPerLevel,
        execBonusPerLevel: b.execBonusPerLevel,
        notes: b.notes
      };
    }
    return { resources, buildings };
  }

  // src/data/catalog.ts
  var built = buildCatalogData();
  var RESOURCES = built.resources;
  var RESOURCE_LIST = Object.values(RESOURCES);
  var BUILDINGS = built.buildings;
  var BUILDING_LIST = Object.values(BUILDINGS);
  var PARTNERS = [
    {
      id: "verdant",
      name: "Verdant Agro Holdings",
      specialty: "Fresh Crops & Orchards",
      preferredItems: ["grain", "apples", "oranges", "grapes", "sugar_cane", "cotton", "vegetables", "wood"],
      reliability: 96,
      priceBias: 1.05
    },
    {
      id: "meridian",
      name: "Meridian Foodworks",
      specialty: "Milled, Dairy & Food Processing",
      preferredItems: ["flour", "sugar", "grain", "cocoa", "coffee_beans", "dough", "butter", "cheese", "pasta"],
      reliability: 94,
      priceBias: 1.06
    },
    {
      id: "solstice",
      name: "Solstice Grocers Group",
      specialty: "Retail Groceries & Dining",
      preferredItems: ["bread", "apple_pie", "apple_cider", "coffee", "chocolate", "apples", "oranges", "steak", "sausages", "frozen_pizza"],
      reliability: 98,
      priceBias: 1.07
    },
    {
      id: "clearstream",
      name: "Clearstream Utilities",
      specialty: "Power, Water & Seeds",
      preferredItems: ["water", "power", "seeds", "transport"],
      reliability: 99,
      priceBias: 1.03
    },
    {
      id: "ironclad",
      name: "Ironclad Materials & Mining",
      specialty: "Ores, Metals & Construction",
      preferredItems: ["iron_ore", "bauxite", "steel", "aluminium", "silicon", "chemicals", "cement", "bricks", "reinforced_concrete", "beams"],
      reliability: 95,
      priceBias: 1.05
    },
    {
      id: "novatech",
      name: "NovaTech Circuits",
      specialty: "Electronics & Robotics",
      preferredItems: ["electronic_components", "processors", "displays", "batteries", "smart_phones", "laptops", "monitors", "robots"],
      reliability: 93,
      priceBias: 1.07
    },
    {
      id: "vanguard_auto",
      name: "Vanguard Mobility Corp",
      specialty: "Automotive & Propulsion",
      preferredItems: ["car_body", "basic_interior", "electric_motor", "combustion_engine", "economy_car", "economy_e_car", "luxury_e_car", "truck"],
      reliability: 94,
      priceBias: 1.06
    },
    {
      id: "orbital_dynamics",
      name: "Orbital Dynamics Group",
      specialty: "Aerospace & Launch Systems",
      preferredItems: ["carbon_composite", "fuselage", "wing", "cockpit", "flight_computer", "satellite", "single_engine_plane", "sub_orbital_rocket"],
      reliability: 91,
      priceBias: 1.09
    },
    {
      id: "atelier_luxe",
      name: "Atelier Luxe Retail",
      specialty: "Fashion & Apparel",
      preferredItems: ["fabric", "leather", "dress", "sneakers", "handbags", "luxury_watch", "necklace"],
      reliability: 95,
      priceBias: 1.06
    },
    {
      id: "crestline",
      name: "Crestline Wholesale",
      specialty: "Bulk Commodities & Fuels",
      preferredItems: ["water", "power", "crude_oil", "petrol", "diesel", "plastic", "grain", "flour", "bread"],
      reliability: 95,
      priceBias: 1.04
    }
  ];
  var EXECUTIVE_NAMES = [
    "Elena Vance",
    "Marcus Sterling",
    "Priya Nair",
    "Henrik Lindqvist",
    "Sora Takahashi",
    "Devon Morales",
    "Camille Laurent",
    "Tariq Al-Mansoor",
    "Nadia Kovacs",
    "Julian Mercer",
    "Mei-Ling Zhou",
    "Rafael Ocampo"
  ];
  var ROLE_META = {
    COO: {
      title: "Chief Operating Officer",
      shortEffect: "+7% production speed per skill level",
      color: "#10b981"
    },
    CFO: {
      title: "Chief Financial Officer",
      shortEffect: "-14% market fees & -5% upkeep per skill level",
      color: "#06b6d4"
    },
    CMO: {
      title: "Chief Marketing Officer",
      shortEffect: "+9% retail sales speed & +3% margin per skill level",
      color: "#f59e0b"
    },
    CTO: {
      title: "Chief Technology Officer",
      shortEffect: "+12% R&D speed & -6% R&D cost per skill level",
      color: "#a78bfa"
    }
  };
  function createExecutiveCandidate(id, role, skill, nameIdx) {
    const name = EXECUTIVE_NAMES[nameIdx % EXECUTIVE_NAMES.length];
    const dailySalary = 280 + skill * 220;
    const hireCost = 3500 + skill * 3800;
    const bios = {
      COO: "Streamlines multi-industry throughput and factory shift schedules.",
      CFO: "Optimizes exchange clearing fees and corporate overhead.",
      CMO: "Drives foot traffic and premium brand pricing across retail channels.",
      CTO: "Accelerates R&D labs and Q1\u2013Q5 product quality breakthroughs."
    };
    return {
      id,
      name,
      role,
      skill,
      dailySalary,
      hireCost,
      bio: bios[role]
    };
  }
  function qualityMultiplier(q) {
    return 1 + Math.max(0, q) * 0.18;
  }
  function researchCostForQuality(targetQuality) {
    const q = Math.max(1, Math.min(5, targetQuality));
    return {
      cash: Math.round(4500 * Math.pow(2.1, q - 1)),
      researchPts: Math.round(12 * Math.pow(1.9, q - 1)),
      hours: 6 + q * 4
    };
  }

  // src/sim/engine.ts
  var HOURS_PER_REAL_SEC = 1 / 1.5;
  function round2(n) {
    return Math.round(n * 100) / 100;
  }
  function buildOrderBook(mid, baseQty) {
    const bids = [];
    const asks = [];
    for (let i = 1; i <= 4; i++) {
      bids.push({
        price: round2(mid * (1 - i * 8e-3)),
        qty: Math.max(1, Math.round(baseQty * (0.7 + i * 0.45)))
      });
      asks.push({
        price: round2(mid * (1 + i * 8e-3)),
        qty: Math.max(1, Math.round(baseQty * (0.7 + i * 0.45)))
      });
    }
    return { bids, asks };
  }
  function createMarketEntryFor(r) {
    const history = [];
    let p = r.basePrice;
    for (let i = 0; i < 20; i++) {
      const drift = (r.basePrice - p) * 0.12 + Math.sin(i * 0.7 + r.basePrice) * r.volatility * r.basePrice * 0.25;
      p = Math.max(r.basePrice * 0.65, Math.min(r.basePrice * 1.45, p + drift));
      history.push(round2(p));
    }
    const last = history[history.length - 1];
    const prev = history[history.length - 2];
    const book = buildOrderBook(last, Math.max(12, Math.round(600 / Math.sqrt(Math.max(0.25, r.basePrice)))));
    return {
      itemId: r.id,
      price: last,
      prevPrice: prev,
      history,
      volume24h: Math.max(20, Math.round(1200 / Math.sqrt(Math.max(0.25, r.basePrice)))),
      bids: book.bids,
      asks: book.asks
    };
  }
  function createInitialMarket() {
    const market = {};
    for (const r of RESOURCE_LIST) {
      market[r.id] = createMarketEntryFor(r);
    }
    return market;
  }
  function createInitialCandidates(seed = 1) {
    const roles = ["COO", "CFO", "CMO", "CTO"];
    const list = [];
    for (let i = 0; i < 4; i++) {
      const skill = 1 + (seed + i) % 3;
      list.push(createExecutiveCandidate(`cand_${seed}_${i}`, roles[i], skill, seed * 3 + i));
    }
    return list;
  }
  function createInitialState() {
    const plots = Array.from({ length: 12 }, (_, index) => ({
      index,
      buildingType: null,
      level: 0,
      production: null,
      retail: null
    }));
    plots[0] = {
      index: 0,
      buildingType: "reservoir",
      level: 1,
      production: {
        recipeId: "pump_water",
        outputId: "water",
        quality: 0,
        batchesTotal: 3,
        batchesDone: 0,
        hoursElapsed: 0.6,
        hoursPerBatch: 2,
        unitCostEstimate: 0.21
      },
      retail: null
    };
    plots[1] = {
      index: 1,
      buildingType: "farm",
      level: 1,
      production: null,
      retail: null
    };
    plots[2] = {
      index: 2,
      buildingType: "grocery",
      level: 1,
      production: null,
      retail: null
    };
    const qualityUnlocks = {};
    for (const r of RESOURCE_LIST) {
      qualityUnlocks[r.id] = 0;
    }
    const market = createInitialMarket();
    const starterContracts = [
      {
        id: "CTR-101",
        partnerId: "solstice",
        direction: "buy_from_player",
        itemId: "apples",
        quality: 0,
        qty: 50,
        unitPrice: round2(market.apples.price * 1.09),
        status: "incoming",
        createdDay: 1,
        expiresInHours: 36,
        isOutgoing: false
      },
      {
        id: "CTR-102",
        partnerId: "clearstream",
        direction: "sell_to_player",
        itemId: "seeds",
        quality: 0,
        qty: 120,
        unitPrice: round2(market.seeds.price * 0.88),
        status: "incoming",
        createdDay: 1,
        expiresInHours: 36,
        isOutgoing: false
      },
      {
        id: "CTR-103",
        partnerId: "crestline",
        direction: "buy_from_player",
        itemId: "bread",
        quality: 0,
        qty: 25,
        unitPrice: round2(market.bread.price * 1.08),
        status: "incoming",
        createdDay: 1,
        expiresInHours: 48,
        isOutgoing: false
      }
    ];
    return {
      schemaVersion: 1,
      screen: "title",
      day: 1,
      hour: 8,
      totalHours: 8,
      speed: 1,
      cash: 75e3,
      lifetimeRevenue: 0,
      lifetimeProfit: 0,
      dailyRevenue: 0,
      dailyExpenses: 0,
      plots,
      inventory: [
        { itemId: "water", quality: 0, qty: 800, avgCost: 0.25 },
        { itemId: "seeds", quality: 0, qty: 300, avgCost: 1.45 },
        { itemId: "power", quality: 0, qty: 1e3, avgCost: 0.22 },
        { itemId: "apples", quality: 0, qty: 90, avgCost: 2.35 },
        { itemId: "bread", quality: 0, qty: 40, avgCost: 7.2 }
      ],
      market,
      contracts: starterContracts,
      contractHistory: [],
      qualityUnlocks,
      activeResearch: null,
      executives: { COO: null, CFO: null, CMO: null, CTO: null },
      candidates: createInitialCandidates(1),
      onboarding: {
        dismissed: false,
        startedProduction: false,
        startedRetail: false,
        tradedSpot: false,
        signedContract: false
      },
      selectedTab: "map",
      selectedPlot: 1,
      selectedMarketItem: "apples",
      selectedMarketQuality: 0,
      nextContractSeq: 104
    };
  }
  function hydrateState(raw) {
    const base = createInitialState();
    if (!raw || typeof raw !== "object") return base;
    const r = raw;
    if (r.schemaVersion !== 1) return base;
    const mergedMarket = { ...base.market };
    if (r.market && typeof r.market === "object") {
      for (const [k, v] of Object.entries(r.market)) {
        if (RESOURCES[k] && v && Number.isFinite(v.price)) {
          mergedMarket[k] = v;
        }
      }
    }
    const validInv = Array.isArray(r.inventory) ? r.inventory.filter((l) => l && RESOURCES[l.itemId] && Number.isFinite(l.qty) && l.qty > 0) : base.inventory;
    const validPlots = Array.isArray(r.plots) && r.plots.length === 12 ? r.plots.map((p, idx) => ({
      ...p,
      index: idx,
      buildingType: p.buildingType && BUILDINGS[p.buildingType] ? p.buildingType : null
    })) : base.plots;
    const selectedMarketItem = r.selectedMarketItem && RESOURCES[r.selectedMarketItem] ? r.selectedMarketItem : base.selectedMarketItem;
    return {
      ...base,
      ...r,
      screen: "title",
      cash: Number.isFinite(r.cash) ? r.cash : base.cash,
      day: Number.isFinite(r.day) ? Math.max(1, r.day) : base.day,
      hour: Number.isFinite(r.hour) ? r.hour : base.hour,
      totalHours: Number.isFinite(r.totalHours) ? r.totalHours : base.totalHours,
      plots: validPlots,
      inventory: validInv,
      market: mergedMarket,
      contracts: Array.isArray(r.contracts) ? r.contracts.filter((c) => c && RESOURCES[c.itemId]) : base.contracts,
      contractHistory: Array.isArray(r.contractHistory) ? r.contractHistory.filter((c) => c && RESOURCES[c.itemId]) : base.contractHistory,
      qualityUnlocks: r.qualityUnlocks ? { ...base.qualityUnlocks, ...r.qualityUnlocks } : base.qualityUnlocks,
      executives: r.executives ? { ...base.executives, ...r.executives } : base.executives,
      candidates: Array.isArray(r.candidates) && r.candidates.length > 0 ? r.candidates : base.candidates,
      onboarding: r.onboarding ? { ...base.onboarding, ...r.onboarding } : base.onboarding,
      selectedMarketItem
    };
  }
  function getRecreationSpeedBonus(s) {
    let bonus = 0;
    for (const p of s.plots) {
      if (!p.buildingType) continue;
      const def = BUILDINGS[p.buildingType];
      if (def?.speedBonusPerLevel) {
        bonus += def.speedBonusPerLevel * p.level;
      }
    }
    return Math.min(0.75, bonus);
  }
  function getAcademyExecBonus(s) {
    let bonus = 0;
    for (const p of s.plots) {
      if (!p.buildingType) continue;
      const def = BUILDINGS[p.buildingType];
      if (def?.execBonusPerLevel) {
        bonus += def.execBonusPerLevel * p.level;
      }
    }
    return Math.min(0.4, bonus);
  }
  function getBankUpkeepReduction(s) {
    let red = 0;
    for (const p of s.plots) {
      if (!p.buildingType) continue;
      const def = BUILDINGS[p.buildingType];
      if (def?.upkeepReductionPerLevel) {
        red += def.upkeepReductionPerLevel * p.level;
      }
    }
    return Math.min(0.5, red);
  }
  function getProductionSpeedMult(s) {
    const execBoost = 1 + getAcademyExecBonus(s);
    return 1 + (s.executives.COO?.skill ?? 0) * 0.07 * execBoost + getRecreationSpeedBonus(s);
  }
  function getMarketFeeRate(s) {
    const execBoost = 1 + getAcademyExecBonus(s);
    const cfoFactor = Math.max(0.2, 1 - (s.executives.CFO?.skill ?? 0) * 0.14 * execBoost);
    return Math.max(5e-3, 0.03 * cfoFactor * (1 - getBankUpkeepReduction(s) * 0.5));
  }
  function getUpkeepMult(s) {
    const execBoost = 1 + getAcademyExecBonus(s);
    const cfoRed = (s.executives.CFO?.skill ?? 0) * 0.05 * execBoost;
    return Math.max(0.35, 1 - cfoRed - getBankUpkeepReduction(s));
  }
  function getRetailSpeedMult(s) {
    const execBoost = 1 + getAcademyExecBonus(s);
    return 1 + (s.executives.CMO?.skill ?? 0) * 0.09 * execBoost + getRecreationSpeedBonus(s);
  }
  function getRetailMarginBonus(s) {
    const execBoost = 1 + getAcademyExecBonus(s);
    return 1 + (s.executives.CMO?.skill ?? 0) * 0.03 * execBoost;
  }
  function getRdSpeedMult(s) {
    const execBoost = 1 + getAcademyExecBonus(s);
    return 1 + (s.executives.CTO?.skill ?? 0) * 0.12 * execBoost;
  }
  function getRdCostMult(s) {
    const execBoost = 1 + getAcademyExecBonus(s);
    return Math.max(0.5, 1 - (s.executives.CTO?.skill ?? 0) * 0.06 * execBoost);
  }
  function getSpotPrice(s, itemId, quality = 0) {
    const entry = s.market[itemId];
    const base = entry ? entry.price : RESOURCES[itemId]?.basePrice ?? 1;
    return round2(base * qualityMultiplier(quality));
  }
  function getBuildingValue(s) {
    let total = 0;
    for (const p of s.plots) {
      if (!p.buildingType) continue;
      const def = BUILDINGS[p.buildingType];
      if (!def) continue;
      let invested = def.buildCost;
      for (let lvl = 2; lvl <= p.level; lvl++) {
        invested += Math.round(def.upgradeBaseCost * Math.pow(1.45, lvl - 2));
      }
      total += invested * 0.85;
    }
    return Math.round(total);
  }
  function getInventoryValue(s) {
    let total = 0;
    for (const lot of s.inventory) {
      total += lot.qty * getSpotPrice(s, lot.itemId, lot.quality);
    }
    return Math.round(total);
  }
  function getCompanyValue(s) {
    return Math.round(s.cash + getBuildingValue(s) + getInventoryValue(s));
  }
  function getNetWorth(s) {
    return getCompanyValue(s);
  }
  function getUpgradeCost(type, currentLevel) {
    const def = BUILDINGS[type];
    if (!def) return 1e4;
    return Math.round(def.upgradeBaseCost * Math.pow(1.45, Math.max(0, currentLevel - 1)));
  }
  function getStockQty(s, itemId, minQuality = 0) {
    let sum = 0;
    for (const lot of s.inventory) {
      if (lot.itemId === itemId && lot.quality >= minQuality) sum += lot.qty;
    }
    return round2(sum);
  }
  function getTotalResearchPoints(s) {
    let sum = 0;
    for (const lot of s.inventory) {
      if (RESOURCES[lot.itemId]?.category === "research") {
        sum += lot.qty;
      }
    }
    return Math.floor(sum);
  }
  function getLotQty(s, itemId, quality) {
    const lot = s.inventory.find((l) => l.itemId === itemId && l.quality === quality);
    return lot ? lot.qty : 0;
  }
  function addInventory(s, itemId, quality, qty, unitCost) {
    if (qty <= 0 || !RESOURCES[itemId]) return;
    const existing = s.inventory.find((l) => l.itemId === itemId && l.quality === quality);
    if (existing) {
      const totalQty = round2(existing.qty + qty);
      existing.avgCost = round2((existing.avgCost * existing.qty + unitCost * qty) / totalQty);
      existing.qty = totalQty;
    } else {
      s.inventory.push({ itemId, quality, qty: round2(qty), avgCost: round2(unitCost) });
      s.inventory.sort((a, b) => a.itemId.localeCompare(b.itemId) || a.quality - b.quality);
    }
  }
  function consumeInventoryExact(s, itemId, quality, qty) {
    const idx = s.inventory.findIndex((l) => l.itemId === itemId && l.quality === quality);
    if (idx < 0 || s.inventory[idx].qty < qty) return { ok: false, costBasis: 0 };
    const lot = s.inventory[idx];
    const costBasis = lot.avgCost * qty;
    lot.qty = round2(lot.qty - qty);
    if (lot.qty <= 1e-3) s.inventory.splice(idx, 1);
    return { ok: true, costBasis };
  }
  function consumeInventoryAnyQuality(s, itemId, qty) {
    if (getStockQty(s, itemId, 0) < qty) return { ok: false, costBasis: 0 };
    let rem = qty;
    let costBasis = 0;
    const matching = s.inventory.filter((l) => l.itemId === itemId).sort((a, b) => a.quality - b.quality);
    for (const lot of matching) {
      if (rem <= 0) break;
      const take = Math.min(lot.qty, rem);
      lot.qty = round2(lot.qty - take);
      costBasis += take * lot.avgCost;
      rem = round2(rem - take);
    }
    s.inventory = s.inventory.filter((l) => l.qty > 1e-3);
    return { ok: true, costBasis };
  }
  function consumeAnyResearchPoints(s, qty) {
    let rem = qty;
    const matching = s.inventory.filter((l) => RESOURCES[l.itemId]?.category === "research").sort((a, b) => a.quality - b.quality);
    for (const lot of matching) {
      if (rem <= 0) break;
      const take = Math.min(lot.qty, rem);
      lot.qty = round2(lot.qty - take);
      rem = round2(rem - take);
    }
    s.inventory = s.inventory.filter((l) => l.qty > 1e-3);
  }
  function checkOnboarding(s, key, cb) {
    if (key === "dismissed") return;
    if (!s.onboarding[key]) {
      s.onboarding[key] = true;
      const bonus = 2500;
      s.cash += bonus;
      s.lifetimeRevenue += bonus;
      cb?.onToast?.(`Milestone completed! +$${bonus.toLocaleString()} corporate grant.`, "good");
    }
  }
  function constructBuilding(s, plotIndex, type, cb) {
    const plot = s.plots[plotIndex];
    if (!plot || plot.buildingType) return false;
    const def = BUILDINGS[type];
    if (!def) return false;
    if (type === "bank" && s.plots.some((p) => p.buildingType === "bank")) {
      cb?.onSfx?.("error");
      cb?.onToast?.("Limit 1 Bank per company.", "warn");
      return false;
    }
    if (s.cash < def.buildCost) {
      cb?.onSfx?.("error");
      cb?.onToast?.(`Insufficient cash. Need $${def.buildCost.toLocaleString()}.`, "bad");
      return false;
    }
    s.cash = round2(s.cash - def.buildCost);
    s.dailyExpenses = round2(s.dailyExpenses + def.buildCost);
    plot.buildingType = type;
    plot.level = 1;
    plot.production = null;
    plot.retail = null;
    cb?.onSfx?.("build");
    cb?.onToast?.(`Constructed ${def.name} on Plot #${plotIndex + 1}.`, "good");
    return true;
  }
  function upgradeBuilding(s, plotIndex, cb) {
    const plot = s.plots[plotIndex];
    if (!plot || !plot.buildingType) return false;
    if (plot.level >= 8) {
      cb?.onToast?.("Facility is already at maximum Level 8.", "warn");
      return false;
    }
    const cost = getUpgradeCost(plot.buildingType, plot.level);
    if (s.cash < cost) {
      cb?.onSfx?.("error");
      cb?.onToast?.(`Need $${cost.toLocaleString()} to upgrade.`, "bad");
      return false;
    }
    s.cash = round2(s.cash - cost);
    s.dailyExpenses = round2(s.dailyExpenses + cost);
    plot.level += 1;
    cb?.onSfx?.("build");
    cb?.onToast?.(`Upgraded ${BUILDINGS[plot.buildingType].shortName} to Lv.${plot.level}!`, "good");
    return true;
  }
  function demolishBuilding(s, plotIndex, cb) {
    const plot = s.plots[plotIndex];
    if (!plot || !plot.buildingType) return false;
    const def = BUILDINGS[plot.buildingType];
    const refund = Math.round(def.buildCost * 0.4);
    s.cash = round2(s.cash + refund);
    plot.buildingType = null;
    plot.level = 0;
    plot.production = null;
    plot.retail = null;
    cb?.onSfx?.("click");
    cb?.onToast?.(`Cleared Plot #${plotIndex + 1} (+$${refund.toLocaleString()} salvage).`, "info");
    return true;
  }
  function startProduction(s, plotIndex, recipeId, batches, quality, cb) {
    const plot = s.plots[plotIndex];
    if (!plot || !plot.buildingType || plot.production) return false;
    const def = BUILDINGS[plot.buildingType];
    const recipe = def?.recipes.find((r) => r.id === recipeId);
    if (!recipe) return false;
    const unlockedQ = s.qualityUnlocks[recipe.outputId] ?? 0;
    const q = Math.max(0, Math.min(unlockedQ, quality));
    const count = Math.max(1, Math.min(20, Math.floor(batches)));
    const scale = plot.level;
    for (const inp of recipe.inputs) {
      const need = round2(inp.qty * scale * count);
      if (getStockQty(s, inp.itemId, 0) < need) {
        cb?.onSfx?.("error");
        cb?.onToast?.(`Need ${need} ${RESOURCES[inp.itemId]?.name ?? inp.itemId} in Warehouse.`, "bad");
        return false;
      }
    }
    const totalWage = Math.round(recipe.wageCostPerBatch * scale * count * (1 + q * 0.08));
    if (s.cash < totalWage) {
      cb?.onSfx?.("error");
      cb?.onToast?.(`Need $${totalWage.toLocaleString()} for shift wages.`, "bad");
      return false;
    }
    let inputCost = 0;
    for (const inp of recipe.inputs) {
      const res = consumeInventoryAnyQuality(s, inp.itemId, round2(inp.qty * scale * count));
      inputCost += res.costBasis;
    }
    s.cash = round2(s.cash - totalWage);
    s.dailyExpenses = round2(s.dailyExpenses + totalWage);
    const totalUnits = round2(recipe.outputQty * scale * count);
    plot.production = {
      recipeId: recipe.id,
      outputId: recipe.outputId,
      quality: q,
      batchesTotal: count,
      batchesDone: 0,
      hoursElapsed: 0,
      hoursPerBatch: recipe.hoursPerBatch,
      unitCostEstimate: round2((inputCost + totalWage) / Math.max(0.01, totalUnits))
    };
    cb?.onSfx?.("click");
    cb?.onToast?.(
      `Queued ${totalUnits} ${RESOURCES[recipe.outputId].name} (Q${q}) on Plot #${plotIndex + 1}.`,
      "info"
    );
    checkOnboarding(s, "startedProduction", cb);
    return true;
  }
  function startRetail(s, plotIndex, itemId, quality, qty, unitPrice, cb) {
    const plot = s.plots[plotIndex];
    if (!plot || !plot.buildingType || plot.retail) return false;
    const def = BUILDINGS[plot.buildingType];
    if (!def?.isRetail) return false;
    if (def.sellsItems && !def.sellsItems.includes(itemId)) return false;
    if (!RESOURCES[itemId]?.retailEligible) return false;
    const count = Math.max(1, Math.floor(qty));
    const price = Math.max(0.1, round2(unitPrice));
    const res = consumeInventoryExact(s, itemId, quality, count);
    if (!res.ok) {
      cb?.onSfx?.("error");
      cb?.onToast?.(`Not enough ${RESOURCES[itemId].name} (Q${quality}) in Warehouse.`, "bad");
      return false;
    }
    plot.retail = {
      itemId,
      quality,
      qtyRemaining: count,
      qtySold: 0,
      unitPrice: price,
      progress: 0
    };
    cb?.onSfx?.("click");
    cb?.onToast?.(
      `Stocked ${count} ${RESOURCES[itemId].name} (Q${quality}) at $${price.toFixed(2)} in ${def.name}.`,
      "info"
    );
    checkOnboarding(s, "startedRetail", cb);
    return true;
  }
  function cancelRetail(s, plotIndex, cb) {
    const plot = s.plots[plotIndex];
    if (!plot || !plot.retail) return;
    const r = plot.retail;
    if (r.qtyRemaining > 0) {
      addInventory(s, r.itemId, r.quality, r.qtyRemaining, getSpotPrice(s, r.itemId, r.quality) * 0.8);
    }
    plot.retail = null;
    cb?.onSfx?.("click");
    cb?.onToast?.("Returned unsold shelf stock to Warehouse.", "info");
  }
  function estimateRetailUnitsPerHour(s, plotLevel, itemId, quality, unitPrice) {
    const def = RESOURCES[itemId];
    const fairPrice = getSpotPrice(s, itemId, quality) * 1.18 * getRetailMarginBonus(s);
    const ratio = unitPrice / Math.max(0.1, fairPrice);
    const priceFactor = ratio <= 1 ? Math.pow(1 / Math.max(0.5, ratio), 1.35) : Math.pow(1 / ratio, 2.8);
    const levelMult = 1 + (plotLevel - 1) * 0.65;
    const qDemandBonus = 1 + quality * 0.1;
    return round2(
      Math.max(
        0.2,
        (def?.retailBaseDemandPerHr ?? 8) * priceFactor * levelMult * qDemandBonus * getRetailSpeedMult(s)
      )
    );
  }
  function marketBuy(s, itemId, quality, qty, cb) {
    const count = Math.max(1, Math.floor(qty));
    const unitPrice = getSpotPrice(s, itemId, quality);
    const feeRate = getMarketFeeRate(s);
    const totalCost = round2(unitPrice * count * (1 + feeRate));
    if (s.cash < totalCost) {
      cb?.onSfx?.("error");
      cb?.onToast?.(`Need $${totalCost.toLocaleString()} for market purchase.`, "bad");
      return false;
    }
    s.cash = round2(s.cash - totalCost);
    s.dailyExpenses = round2(s.dailyExpenses + totalCost);
    addInventory(s, itemId, quality, count, unitPrice * (1 + feeRate));
    const entry = s.market[itemId];
    if (entry) {
      entry.volume24h += count;
      entry.price = round2(
        Math.min(RESOURCES[itemId].basePrice * 1.65, entry.price * (1 + Math.min(0.025, count / 18e3)))
      );
    }
    cb?.onSfx?.("cash");
    cb?.onToast?.(`Bought ${count} ${RESOURCES[itemId].name} (Q${quality}) for $${totalCost.toLocaleString()}.`, "good");
    checkOnboarding(s, "tradedSpot", cb);
    return true;
  }
  function marketSell(s, itemId, quality, qty, cb) {
    const count = Math.max(1, Math.floor(qty));
    const res = consumeInventoryExact(s, itemId, quality, count);
    if (!res.ok) {
      cb?.onSfx?.("error");
      cb?.onToast?.(`Insufficient ${RESOURCES[itemId].name} (Q${quality}) to sell.`, "bad");
      return false;
    }
    const unitPrice = getSpotPrice(s, itemId, quality);
    const feeRate = getMarketFeeRate(s);
    const proceeds = round2(unitPrice * count * (1 - feeRate));
    s.cash = round2(s.cash + proceeds);
    s.dailyRevenue = round2(s.dailyRevenue + proceeds);
    s.lifetimeRevenue = round2(s.lifetimeRevenue + proceeds);
    s.lifetimeProfit = round2(s.lifetimeProfit + (proceeds - res.costBasis));
    const entry = s.market[itemId];
    if (entry) {
      entry.volume24h += count;
      entry.price = round2(
        Math.max(RESOURCES[itemId].basePrice * 0.55, entry.price * (1 - Math.min(0.025, count / 18e3)))
      );
    }
    cb?.onSfx?.("cash");
    cb?.onToast?.(`Sold ${count} ${RESOURCES[itemId].name} (Q${quality}) for $${proceeds.toLocaleString()}.`, "good");
    checkOnboarding(s, "tradedSpot", cb);
    return true;
  }
  function estimateContractAcceptance(s, partnerId, direction, itemId, quality, unitPrice) {
    const partner = PARTNERS.find((p) => p.id === partnerId) ?? PARTNERS[0];
    const spot = getSpotPrice(s, itemId, quality);
    const preferredBonus = partner.preferredItems.includes(itemId) ? partner.priceBias : 1;
    if (direction === "buy_from_player") {
      const ratio = unitPrice / (spot * preferredBonus);
      if (ratio <= 0.96) return 98;
      if (ratio <= 1.02) return 85;
      if (ratio <= 1.08) return 58;
      if (ratio <= 1.15) return 24;
      return 5;
    } else {
      const ratio = unitPrice / (spot / preferredBonus);
      if (ratio >= 1.04) return 98;
      if (ratio >= 0.98) return 82;
      if (ratio >= 0.92) return 52;
      if (ratio >= 0.85) return 20;
      return 5;
    }
  }
  function acceptIncomingContract(s, contractId, cb) {
    const idx = s.contracts.findIndex((c2) => c2.id === contractId && c2.status === "incoming");
    if (idx < 0) return false;
    const c = s.contracts[idx];
    const total = round2(c.qty * c.unitPrice);
    if (c.direction === "buy_from_player") {
      const res = consumeInventoryExact(s, c.itemId, c.quality, c.qty);
      if (!res.ok) {
        cb?.onSfx?.("error");
        cb?.onToast?.(
          `Need ${c.qty} ${RESOURCES[c.itemId].name} (Q${c.quality}) in Warehouse to fulfill ${c.id}.`,
          "bad"
        );
        return false;
      }
      s.cash = round2(s.cash + total);
      s.dailyRevenue = round2(s.dailyRevenue + total);
      s.lifetimeRevenue = round2(s.lifetimeRevenue + total);
      s.lifetimeProfit = round2(s.lifetimeProfit + (total - res.costBasis));
      cb?.onToast?.(`Fulfilled B2B ${c.id}: +$${total.toLocaleString()} (0% fee)!`, "good");
    } else {
      if (s.cash < total) {
        cb?.onSfx?.("error");
        cb?.onToast?.(`Need $${total.toLocaleString()} to accept ${c.id}.`, "bad");
        return false;
      }
      s.cash = round2(s.cash - total);
      s.dailyExpenses = round2(s.dailyExpenses + total);
      addInventory(s, c.itemId, c.quality, c.qty, c.unitPrice);
      cb?.onToast?.(`Purchased ${c.qty} ${RESOURCES[c.itemId].name} via B2B ${c.id}!`, "good");
    }
    c.status = "completed";
    s.contracts.splice(idx, 1);
    s.contractHistory.unshift(c);
    if (s.contractHistory.length > 25) s.contractHistory.pop();
    cb?.onSfx?.("contract");
    checkOnboarding(s, "signedContract", cb);
    return true;
  }
  function declineContract(s, contractId, cb) {
    const idx = s.contracts.findIndex((c2) => c2.id === contractId);
    if (idx < 0) return;
    const c = s.contracts[idx];
    c.status = "declined";
    s.contracts.splice(idx, 1);
    s.contractHistory.unshift(c);
    if (s.contractHistory.length > 25) s.contractHistory.pop();
    cb?.onSfx?.("click");
  }
  function sendOutgoingContract(s, partnerId, direction, itemId, quality, qty, unitPrice, cb) {
    const count = Math.max(1, Math.floor(qty));
    const price = Math.max(0.05, round2(unitPrice));
    if (direction === "buy_from_player" && getLotQty(s, itemId, quality) < count) {
      cb?.onSfx?.("error");
      cb?.onToast?.(`Not enough ${RESOURCES[itemId].name} (Q${quality}) in Warehouse.`, "bad");
      return false;
    }
    if (direction === "sell_to_player" && s.cash < count * price) {
      cb?.onSfx?.("error");
      cb?.onToast?.(`Insufficient cash for outgoing buy offer ($${round2(count * price).toLocaleString()}).`, "bad");
      return false;
    }
    const id = `CTR-${s.nextContractSeq++}`;
    const offer = {
      id,
      partnerId,
      direction,
      itemId,
      quality,
      qty: count,
      unitPrice: price,
      status: "pending_outgoing",
      createdDay: s.day,
      expiresInHours: 2,
      isOutgoing: true
    };
    s.contracts.unshift(offer);
    cb?.onSfx?.("click");
    cb?.onToast?.(`Sent B2B offer ${id} to partner. Awaiting response...`, "info");
    return true;
  }
  function spawnIncomingContract(s) {
    const incomingCount = s.contracts.filter((c) => c.status === "incoming").length;
    if (incomingCount >= 6) return;
    const partner = PARTNERS[Math.floor(Math.random() * PARTNERS.length)];
    const validItems = partner.preferredItems.filter((id) => Boolean(RESOURCES[id]));
    if (validItems.length === 0) return;
    const itemId = validItems[Math.floor(Math.random() * validItems.length)];
    const direction = Math.random() < 0.62 ? "buy_from_player" : "sell_to_player";
    const maxQ = s.qualityUnlocks[itemId] ?? 0;
    const quality = direction === "buy_from_player" ? Math.min(maxQ, Math.floor(Math.random() * (maxQ + 1))) : 0;
    const spot = getSpotPrice(s, itemId, quality);
    const priceFactor = direction === "buy_from_player" ? 1.03 + Math.random() * 0.08 : 0.86 + Math.random() * 0.08;
    const qty = Math.max(1, Math.round((20 + Math.random() * 60) * (12 / Math.max(2, Math.sqrt(spot)))));
    const contract = {
      id: `CTR-${s.nextContractSeq++}`,
      partnerId: partner.id,
      direction,
      itemId,
      quality,
      qty,
      unitPrice: round2(spot * priceFactor),
      status: "incoming",
      createdDay: s.day,
      expiresInHours: 24 + Math.floor(Math.random() * 24),
      isOutgoing: false
    };
    s.contracts.push(contract);
  }
  function startQualityResearch(s, itemId, cb) {
    if (s.activeResearch) {
      cb?.onSfx?.("error");
      cb?.onToast?.("Another R&D project is already in progress.", "warn");
      return false;
    }
    const currentQ = s.qualityUnlocks[itemId] ?? 0;
    if (currentQ >= 5) {
      cb?.onToast?.(`${RESOURCES[itemId].name} is already at maximum Q5.`, "info");
      return false;
    }
    const targetQ = currentQ + 1;
    const base = researchCostForQuality(targetQ);
    const costMult = getRdCostMult(s);
    const cashCost = Math.round(base.cash * costMult);
    const rpCost = Math.max(1, Math.round(base.researchPts * costMult));
    const rpOwned = getTotalResearchPoints(s);
    let extraCashForRp = 0;
    let rpToConsume = rpCost;
    if (rpOwned < rpCost) {
      const missing = rpCost - rpOwned;
      rpToConsume = rpOwned;
      extraCashForRp = Math.round(missing * getSpotPrice(s, "research", 0) * 1.05);
    }
    const totalCash = cashCost + extraCashForRp;
    if (s.cash < totalCash) {
      cb?.onSfx?.("error");
      cb?.onToast?.(`Need $${totalCash.toLocaleString()} (or build a Research Lab for Research Points).`, "bad");
      return false;
    }
    if (rpToConsume > 0) {
      consumeAnyResearchPoints(s, rpToConsume);
    }
    s.cash = round2(s.cash - totalCash);
    s.dailyExpenses = round2(s.dailyExpenses + totalCash);
    s.activeResearch = {
      itemId,
      targetQuality: targetQ,
      hoursTotal: base.hours,
      hoursElapsed: 0
    };
    cb?.onSfx?.("research");
    cb?.onToast?.(`Started Q${targetQ} R&D for ${RESOURCES[itemId].name}.`, "info");
    return true;
  }
  function hireExecutive(s, candidateId, cb) {
    const idx = s.candidates.findIndex((c) => c.id === candidateId);
    if (idx < 0) return false;
    const cand = s.candidates[idx];
    if (s.cash < cand.hireCost) {
      cb?.onSfx?.("error");
      cb?.onToast?.(`Need $${cand.hireCost.toLocaleString()} signing bonus.`, "bad");
      return false;
    }
    s.cash = round2(s.cash - cand.hireCost);
    s.dailyExpenses = round2(s.dailyExpenses + cand.hireCost);
    s.executives[cand.role] = cand;
    s.candidates.splice(idx, 1);
    s.candidates.push(
      createExecutiveCandidate(
        `cand_${s.day}_${Math.floor(Math.random() * 9999)}`,
        cand.role,
        1 + Math.floor(Math.random() * 4),
        Math.floor(Math.random() * 100)
      )
    );
    cb?.onSfx?.("contract");
    cb?.onToast?.(`Hired ${cand.name} as ${cand.role} (Skill Lv.${cand.skill}).`, "good");
    return true;
  }
  function dismissExecutive(s, role, cb) {
    const ex = s.executives[role];
    if (!ex) return;
    s.executives[role] = null;
    cb?.onSfx?.("click");
    cb?.onToast?.(`Dismissed ${ex.name} (${role}).`, "info");
  }
  function refreshCandidates(s, cb) {
    const fee = 1500;
    if (s.cash < fee) {
      cb?.onSfx?.("error");
      cb?.onToast?.(`Need $${fee.toLocaleString()} recruiting fee.`, "bad");
      return;
    }
    s.cash = round2(s.cash - fee);
    s.dailyExpenses = round2(s.dailyExpenses + fee);
    s.candidates = createInitialCandidates(s.day + Math.floor(Math.random() * 50) + 2);
    cb?.onSfx?.("click");
    cb?.onToast?.("Executive search complete: 4 new candidates available.", "info");
  }
  function tickMarketHour(s) {
    for (const r of RESOURCE_LIST) {
      const entry = s.market[r.id];
      if (!entry) continue;
      entry.prevPrice = entry.price;
      const reversion = (r.basePrice - entry.price) * 0.08;
      const shock = (Math.random() * 2 - 1) * r.volatility * r.basePrice * 0.35;
      const next = Math.max(r.basePrice * 0.6, Math.min(r.basePrice * 1.55, entry.price + reversion + shock));
      entry.price = round2(next);
      entry.history.push(entry.price);
      if (entry.history.length > 24) entry.history.shift();
      const book = buildOrderBook(
        entry.price,
        Math.max(12, Math.round(600 / Math.sqrt(Math.max(0.25, r.basePrice))))
      );
      entry.bids = book.bids;
      entry.asks = book.asks;
    }
  }
  function tickDailySettlement(s, cb) {
    let upkeep = 0;
    const upkeepMult = getUpkeepMult(s);
    for (const p of s.plots) {
      if (p.buildingType && BUILDINGS[p.buildingType]) {
        upkeep += BUILDINGS[p.buildingType].dailyUpkeep * (1 + (p.level - 1) * 0.45) * upkeepMult;
      }
    }
    let salaries = 0;
    for (const role of ["COO", "CFO", "CMO", "CTO"]) {
      const ex = s.executives[role];
      if (ex) salaries += ex.dailySalary;
    }
    const totalFixed = Math.round(upkeep + salaries);
    if (totalFixed > 0) {
      s.cash = round2(s.cash - totalFixed);
      s.dailyExpenses = round2(s.dailyExpenses + totalFixed);
      cb?.onToast?.(`Day ${s.day} overhead settled: -$${totalFixed.toLocaleString()} (upkeep & salaries).`, "info");
    }
    s.dailyRevenue = 0;
    s.dailyExpenses = 0;
    spawnIncomingContract(s);
  }
  function stepSimulation(s, realDtSeconds, cb) {
    if (s.screen !== "playing" || s.speed === 0 || realDtSeconds <= 0) return;
    const dtHours = realDtSeconds * HOURS_PER_REAL_SEC * s.speed;
    const prevHourFloor = Math.floor(s.totalHours);
    const prevDay = s.day;
    s.totalHours += dtHours;
    s.hour += dtHours;
    while (s.hour >= 24) {
      s.hour -= 24;
      s.day += 1;
    }
    const prodSpeed = getProductionSpeedMult(s);
    for (const plot of s.plots) {
      if (!plot.buildingType || !plot.production) continue;
      const order = plot.production;
      const def = BUILDINGS[plot.buildingType];
      const recipe = def?.recipes.find((r) => r.id === order.recipeId);
      if (!recipe) {
        plot.production = null;
        continue;
      }
      order.hoursElapsed += dtHours * prodSpeed;
      while (order.hoursElapsed >= order.hoursPerBatch && order.batchesDone < order.batchesTotal) {
        order.hoursElapsed -= order.hoursPerBatch;
        order.batchesDone += 1;
        const producedQty = round2(recipe.outputQty * plot.level);
        addInventory(s, order.outputId, order.quality, producedQty, order.unitCostEstimate);
        if (order.batchesDone >= order.batchesTotal) {
          cb?.onToast?.(
            `Plot #${plot.index + 1} finished ${RESOURCES[order.outputId].name} (Q${order.quality}).`,
            "good"
          );
          plot.production = null;
          break;
        }
      }
    }
    for (const plot of s.plots) {
      if (!plot.buildingType || !plot.retail) continue;
      const def = BUILDINGS[plot.buildingType];
      if (!def?.isRetail) continue;
      const r = plot.retail;
      const unitsPerHr = estimateRetailUnitsPerHour(s, plot.level, r.itemId, r.quality, r.unitPrice);
      r.progress += unitsPerHr * dtHours;
      const wholeSold = Math.min(r.qtyRemaining, Math.floor(r.progress));
      if (wholeSold > 0) {
        r.progress -= wholeSold;
        r.qtyRemaining -= wholeSold;
        r.qtySold += wholeSold;
        const rev = round2(wholeSold * r.unitPrice);
        s.cash = round2(s.cash + rev);
        s.dailyRevenue = round2(s.dailyRevenue + rev);
        s.lifetimeRevenue = round2(s.lifetimeRevenue + rev);
        if (r.qtyRemaining <= 0) {
          cb?.onSfx?.("cash");
          cb?.onToast?.(
            `${def.name} sold out ${r.qtySold} ${RESOURCES[r.itemId].name}!`,
            "good"
          );
          plot.retail = null;
        }
      }
    }
    if (s.activeResearch) {
      s.activeResearch.hoursElapsed += dtHours * getRdSpeedMult(s);
      if (s.activeResearch.hoursElapsed >= s.activeResearch.hoursTotal) {
        const done = s.activeResearch;
        s.qualityUnlocks[done.itemId] = done.targetQuality;
        s.activeResearch = null;
        cb?.onSfx?.("research");
        cb?.onToast?.(
          `R&D Breakthrough! ${RESOURCES[done.itemId].name} upgraded to Q${done.targetQuality}!`,
          "good"
        );
      }
    }
    const remainingContracts = [];
    for (const c of s.contracts) {
      c.expiresInHours -= dtHours;
      if (c.status === "pending_outgoing" && c.expiresInHours <= 0) {
        const chance = estimateContractAcceptance(s, c.partnerId, c.direction, c.itemId, c.quality, c.unitPrice);
        const accepted = Math.random() * 100 < chance;
        if (accepted) {
          const total = round2(c.qty * c.unitPrice);
          if (c.direction === "buy_from_player") {
            const res = consumeInventoryExact(s, c.itemId, c.quality, c.qty);
            if (res.ok) {
              s.cash = round2(s.cash + total);
              s.dailyRevenue = round2(s.dailyRevenue + total);
              s.lifetimeRevenue = round2(s.lifetimeRevenue + total);
              s.lifetimeProfit = round2(s.lifetimeProfit + (total - res.costBasis));
              c.status = "completed";
              cb?.onSfx?.("contract");
              cb?.onToast?.(`Partner accepted ${c.id}! +$${total.toLocaleString()}.`, "good");
              checkOnboarding(s, "signedContract", cb);
            } else {
              c.status = "expired";
              cb?.onToast?.(`Offer ${c.id} failed: warehouse stock no longer available.`, "warn");
            }
          } else {
            if (s.cash >= total) {
              s.cash = round2(s.cash - total);
              s.dailyExpenses = round2(s.dailyExpenses + total);
              addInventory(s, c.itemId, c.quality, c.qty, c.unitPrice);
              c.status = "completed";
              cb?.onSfx?.("contract");
              cb?.onToast?.(`Partner accepted ${c.id}! Delivered ${c.qty} ${RESOURCES[c.itemId].name}.`, "good");
              checkOnboarding(s, "signedContract", cb);
            } else {
              c.status = "expired";
              cb?.onToast?.(`Offer ${c.id} failed: insufficient cash.`, "warn");
            }
          }
        } else {
          c.status = "declined";
          cb?.onToast?.(`Partner declined outgoing offer ${c.id}. Try a closer price to spot.`, "warn");
        }
        s.contractHistory.unshift(c);
        if (s.contractHistory.length > 25) s.contractHistory.pop();
      } else if (c.status === "incoming" && c.expiresInHours <= 0) {
        c.status = "expired";
        s.contractHistory.unshift(c);
        if (s.contractHistory.length > 25) s.contractHistory.pop();
      } else {
        remainingContracts.push(c);
      }
    }
    s.contracts = remainingContracts;
    const newHourFloor = Math.floor(s.totalHours);
    if (newHourFloor > prevHourFloor) {
      const hoursPassed = Math.min(24, newHourFloor - prevHourFloor);
      for (let i = 0; i < hoursPassed; i++) {
        tickMarketHour(s);
        if (Math.random() < 0.22) spawnIncomingContract(s);
      }
    }
    if (s.day > prevDay) {
      tickDailySettlement(s, cb);
    }
  }

  // src/icons.ts
  function buildingIconSvg(type, size = 22) {
    const s = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"`;
    switch (type) {
      case "reservoir":
        return `<svg ${s} style="color:#38bdf8"><path d="M12 3C12 3 6 10 6 14a6 6 0 0 0 12 0c0-4-6-11-6-11z"/><path d="M9 15.5a3 3 0 0 0 3 2.5"/></svg>`;
      case "farm":
        return `<svg ${s} style="color:#10b981"><path d="M3 20h18"/><path d="M5 20V11l7-5 7 5v9"/><path d="M9 20v-5h6v5"/><path d="M12 6v4"/></svg>`;
      case "plantation":
      case "forest_nursery":
        return `<svg ${s} style="color:#4ade80"><path d="M4 20h16"/><path d="M5 20v-7a7 7 0 0 1 14 0v7"/><path d="M12 6v14"/><path d="M8 14c1.5-1 3-1 4 0 1-1 2.5-1 4 0"/></svg>`;
      case "mill":
      case "factory":
      case "refinery":
      case "concrete_plant":
      case "construction_factory":
        return `<svg ${s} style="color:#f59e0b"><path d="M3 20h18"/><path d="M4 20v-9l5 3v-3l5 3V8h6v12"/><path d="M16 4v4"/><path d="M19 5v3"/></svg>`;
      case "power_plant":
        return `<svg ${s} style="color:#facc15"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`;
      case "mine":
      case "quarry":
      case "oil_rig":
        return `<svg ${s} style="color:#94a3b8"><path d="M3 20h18"/><path d="M5 20L12 5l7 15"/><path d="M9 14h6"/></svg>`;
      case "aerospace_electronics":
      case "aerospace_factory":
      case "hangar":
      case "propulsion_factory":
      case "vertical_integration_facility":
      case "launch_pad":
        return `<svg ${s} style="color:#818cf8"><path d="M12 2c3 3 4 7 4 11l2 3-4-1-2 4-2-4-4 1 2-3c0-4 1-8 4-11z"/><circle cx="12" cy="10" r="1.5"/></svg>`;
      case "car_factory":
      case "car_dealership":
        return `<svg ${s} style="color:#f43f5e"><path d="M5 17h14v-5l-2-4H7l-2 4v5z"/><circle cx="7.5" cy="17.5" r="1.5"/><circle cx="16.5" cy="17.5" r="1.5"/></svg>`;
      case "electronics_factory":
      case "electronics_store":
        return `<svg ${s} style="color:#22d3ee"><rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/></svg>`;
      case "grocery":
      case "fashion_store":
      case "hardware_store":
      case "gas_station":
      case "restaurant":
      case "sales_offices":
        return `<svg ${s} style="color:#f472b6"><path d="M3 9l2-5h14l2 5"/><path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0"/><path d="M5 12v8h14v-8"/><path d="M10 20v-5h4v5"/></svg>`;
      case "rd_lab":
      case "automotive_rd":
      case "breeding_laboratory":
      case "chemistry_laboratory":
      case "fashion_design":
      case "kitchen":
      case "physics_laboratory":
      case "plant_research_center":
      case "software_rd":
        return `<svg ${s} style="color:#a78bfa"><path d="M9 3h6"/><path d="M10 3v5l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3"/><path d="M8 15h8"/></svg>`;
      case "lake":
      case "park":
      case "temple":
        return `<svg ${s} style="color:#22c55e"><path d="M12 3l6 8h-3l4 6H5l4-6H6l6-8z"/><path d="M12 17v4"/></svg>`;
      case "bank":
        return `<svg ${s} style="color:#06b6d4"><path d="M3 10h18L12 4 3 10z"/><path d="M5 10v8M9 10v8M15 10v8M19 10v8M3 18h18"/></svg>`;
      case "academy":
        return `<svg ${s} style="color:#38bdf8"><path d="M2 10l10-5 10 5-10 5-10-5z"/><path d="M6 12v5c0 1.5 2.7 3 6 3s6-1.5 6-3v-5"/></svg>`;
      default: {
        const def = BUILDINGS[type];
        const color = def?.color ?? "#38bdf8";
        if (def?.category === "Seasonal") {
          return `<svg ${s} style="color:#f59e0b"><polygon points="12 2 15 9 22 9 16.5 13.5 18.5 21 12 16.5 5.5 21 7.5 13.5 2 9 9 9 12 2"/></svg>`;
        }
        return `<svg ${s} style="color:${color}"><rect x="4" y="6" width="16" height="14" rx="2"/><path d="M9 20v-5h6v5"/><path d="M8 10h2M14 10h2"/></svg>`;
      }
    }
  }
  function resourceIconSvg(id, size = 18) {
    const s = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"`;
    switch (id) {
      case "water":
        return `<svg ${s} style="color:#38bdf8"><path d="M12 3s6 6.5 6 11a6 6 0 1 1-12 0c0-4.5 6-11 6-11z"/></svg>`;
      case "power":
        return `<svg ${s} style="color:#facc15"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`;
      case "seeds":
        return `<svg ${s} style="color:#a3e635"><path d="M12 20V9"/><path d="M12 13c-4 0-6-3-6-6 3 0 6 2 6 6z"/><path d="M12 11c4 0 6-3 6-6-3 0-6 2-6 6z"/></svg>`;
      case "grain":
        return `<svg ${s} style="color:#fbbf24"><path d="M12 21V3"/><path d="M12 7l4-2m-4 5l4-2m-4 5l4-2M12 7L8 5m4 5L8 8m4 5l-4-2"/></svg>`;
      case "apples":
        return `<svg ${s} style="color:#fb7185"><path d="M12 7c2.5-1.5 6 0 6 5 0 4.5-2.5 8-6 8s-6-3.5-6-8c0-5 3.5-6.5 6-5z"/><path d="M12 7V3m0 1c2 0 3-1 3-1"/></svg>`;
      case "oranges":
        return `<svg ${s} style="color:#fb923c"><circle cx="12" cy="13" r="7"/><path d="M12 6V3m0 2c2 0 3.5-1 3.5-1"/></svg>`;
      case "grapes":
        return `<svg ${s} style="color:#c084fc"><circle cx="9" cy="11" r="2.2"/><circle cx="15" cy="11" r="2.2"/><circle cx="12" cy="15" r="2.2"/><circle cx="12" cy="19" r="2"/><path d="M12 8V4m0 1h3"/></svg>`;
      case "coffee_beans":
        return `<svg ${s} style="color:#d97706"><ellipse cx="12" cy="12" rx="5.5" ry="7.5" transform="rotate(-25 12 12)"/><path d="M9 6.5c2 3.5 4 7.5 6 11"/></svg>`;
      case "sugar_cane":
        return `<svg ${s} style="color:#4ade80"><path d="M8 20L16 4"/><path d="M10 16l4 2m-2-6l4 2m-4-6l4 2"/></svg>`;
      case "cocoa":
        return `<svg ${s} style="color:#ca8a04"><ellipse cx="12" cy="12" rx="7" ry="5" transform="rotate(-30 12 12)"/><path d="M7 15l10-6"/></svg>`;
      case "flour":
        return `<svg ${s} style="color:#fde68a"><path d="M6 8h12l-1 12H7L6 8z"/><path d="M9 8V5h6v3"/><path d="M9 14h6"/></svg>`;
      case "sugar":
        return `<svg ${s} style="color:#e2e8f0"><rect x="5" y="5" width="6" height="6" rx="1"/><rect x="13" y="5" width="6" height="6" rx="1"/><rect x="9" y="13" width="6" height="6" rx="1"/></svg>`;
      case "bread":
        return `<svg ${s} style="color:#f59e0b"><path d="M4 13a8 5 0 0 1 16 0v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-4z"/><path d="M9 10l-1 3m4-3-1 3m4-3-1 3"/></svg>`;
      case "apple_juice":
      case "apple_cider":
      case "orange_juice":
      case "ginger_beer":
        return `<svg ${s} style="color:#facc15"><path d="M8 4h8v3l2 4v9H6v-9l2-4V4z"/><path d="M6 14h12"/></svg>`;
      case "coffee":
        return `<svg ${s} style="color:#f59e0b"><path d="M4 10h12v6a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4v-6z"/><path d="M16 11h2a2 2 0 0 1 0 4h-2"/><path d="M8 6V4m4 2V4"/></svg>`;
      case "chocolate":
        return `<svg ${s} style="color:#b45309"><rect x="5" y="4" width="14" height="16" rx="2"/><path d="M5 10h14M5 15h14M12 4v16"/></svg>`;
      default: {
        const def = RESOURCES[id];
        const color = def?.color ?? "#38bdf8";
        switch (def?.category) {
          case "research":
            return `<svg ${s} style="color:#a78bfa"><circle cx="12" cy="12" r="3"/><path d="M12 3v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2.1 2.1m8.6 8.6 2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/></svg>`;
          case "aerospace":
            return `<svg ${s} style="color:#818cf8"><path d="M12 3c2.5 2.5 3.5 6 3.5 9.5L18 15l-3.5-1-2.5 4-2.5-4L6 15l2.5-2.5C8.5 9 9.5 5.5 12 3z"/></svg>`;
          case "automotive":
            return `<svg ${s} style="color:#f43f5e"><path d="M4 16h16v-4l-2-4H6l-2 4v4z"/><circle cx="7.5" cy="17" r="1.5"/><circle cx="16.5" cy="17" r="1.5"/></svg>`;
          case "electronics":
            return `<svg ${s} style="color:#22d3ee"><rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4"/></svg>`;
          case "fashion":
            return `<svg ${s} style="color:#f472b6"><path d="M8 4l4 3 4-3 4 4-3 3v9H7v-9L4 8l4-4z"/></svg>`;
          case "construction":
            return `<svg ${s} style="color:#fb923c"><rect x="3" y="6" width="8" height="5" rx="1"/><rect x="13" y="6" width="8" height="5" rx="1"/><rect x="7" y="13" width="10" height="5" rx="1"/></svg>`;
          case "materials":
            return `<svg ${s} style="color:#94a3b8"><polygon points="12 3 20 7.5 20 16.5 12 21 4 16.5 4 7.5 12 3"/></svg>`;
          case "seasonal":
            return `<svg ${s} style="color:#facc15"><polygon points="12 2 15 9 22 9 16.5 13.5 18.5 21 12 16.5 5.5 21 7.5 13.5 2 9 9 9 12 2"/></svg>`;
          case "food":
            return `<svg ${s} style="color:#f59e0b"><circle cx="12" cy="13" r="7"/><path d="M8 13h8M12 6V4"/></svg>`;
          case "agriculture":
            return `<svg ${s} style="color:#4ade80"><path d="M12 20V8"/><path d="M12 13c-4 0-6-3-6-6 3 0 6 2 6 6z"/><path d="M12 11c4 0 6-3 6-6-3 0-6 2-6 6z"/></svg>`;
          default:
            return `<svg ${s} style="color:${color}"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5"/></svg>`;
        }
      }
    }
  }
  function sparklineSvg(history, positive) {
    if (history.length < 2) return "";
    const w = 140;
    const h = 36;
    const min = Math.min(...history);
    const max = Math.max(...history);
    const span = Math.max(1e-3, max - min);
    const pts = history.map((v, i) => {
      const x = i / (history.length - 1) * (w - 4) + 2;
      const y = h - 4 - (v - min) / span * (h - 8);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(" ");
    const stroke = positive ? "#10b981" : "#f43f5e";
    return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="display:block;overflow:visible">
    <polyline fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="${pts}" />
  </svg>`;
  }

  // src/ui/render.ts
  function createInitialDraft() {
    return {
      buildCategory: "All",
      buildSearch: "",
      prodBatches: 2,
      prodQuality: 0,
      retailItemKey: "apples:0",
      retailQty: 40,
      retailPrice: 4.1,
      marketCategory: "all",
      marketSearch: "",
      marketQty: 50,
      rdCategory: "all",
      rdSearch: "",
      contractPartner: PARTNERS[2].id,
      contractDirection: "buy_from_player",
      contractItem: "apples",
      contractQuality: 0,
      contractQty: 40,
      contractPrice: 3.65
    };
  }
  function fmtMoney(n) {
    const abs = Math.abs(n);
    const sign = n < 0 ? "-" : "";
    if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
    if (abs >= 1e4) return `${sign}$${Math.round(abs).toLocaleString()}`;
    return `${sign}$${abs.toLocaleString(void 0, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })}`;
  }
  function fmtClock(day, hour) {
    const h = Math.floor(hour) % 24;
    const m = Math.floor((hour - Math.floor(hour)) * 60);
    return `Day ${day} \xB7 ${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }
  function renderBuildingThumb(def, large = false) {
    if (def.hasTexture) {
      return `<img class="bldg-thumb ${large ? "lg" : ""}" src="assets/buildings/${def.type}.png" alt="${def.name}" />`;
    }
    return `<div class="bldg-thumb-icon ${large ? "lg" : ""}" style="border-color:${def.color}66;background:radial-gradient(circle at 50% 55%, ${def.color}28, rgba(7,11,20,0.92))">${buildingIconSvg(def.type, large ? 28 : 22)}</div>`;
  }
  var lastTopbarKey = "";
  var lastNavbarKey = "";
  var lastOnboardingKey = "";
  var lastInspectorKey = "";
  function resetRenderCaches() {
    lastTopbarKey = "";
    lastNavbarKey = "";
    lastOnboardingKey = "";
    lastInspectorKey = "";
  }
  function renderTopbar(el, s, muted) {
    const compVal = getCompanyValue(s);
    const netWorth = getNetWorth(s);
    const structKey = `${s.speed}:${muted ? 1 : 0}`;
    if (lastTopbarKey === structKey && el.querySelector("#tb-cash")) {
      const cashEl = el.querySelector("#tb-cash");
      const valEl = el.querySelector("#tb-val");
      const netEl = el.querySelector("#tb-net");
      const clkEl = el.querySelector("#tb-clock");
      if (cashEl) cashEl.textContent = fmtMoney(s.cash);
      if (valEl) valEl.textContent = fmtMoney(compVal);
      if (netEl) netEl.textContent = fmtMoney(netWorth);
      if (clkEl) clkEl.textContent = fmtClock(s.day, s.hour);
      return;
    }
    lastTopbarKey = structKey;
    el.innerHTML = `
    <div class="brand-group">
      <div class="brand-logo">A</div>
      <div>
        <div class="brand-name">APEX SUPPLY</div>
        <div class="brand-sub">Industrial &amp; Retail Exchange</div>
      </div>
    </div>

    <div class="metrics-strip">
      <div class="metric-pill">
        <span class="metric-label">Cash</span>
        <span class="metric-val cash" id="tb-cash">${fmtMoney(s.cash)}</span>
      </div>
      <div class="metric-pill">
        <span class="metric-label">Company Value</span>
        <span class="metric-val val" id="tb-val">${fmtMoney(compVal)}</span>
      </div>
      <div class="metric-pill">
        <span class="metric-label">Net Worth</span>
        <span class="metric-val net" id="tb-net">${fmtMoney(netWorth)}</span>
      </div>
    </div>

    <div class="controls-group">
      <div class="clock-box" id="tb-clock">${fmtClock(s.day, s.hour)}</div>
      <div class="speed-group" role="group" aria-label="Simulation Speed">
        <button class="speed-btn paused ${s.speed === 0 ? "active" : ""}" data-action="set-speed" data-speed="0" title="Pause">II</button>
        <button class="speed-btn ${s.speed === 1 ? "active" : ""}" data-action="set-speed" data-speed="1" title="1x Speed">1x</button>
        <button class="speed-btn ${s.speed === 2 ? "active" : ""}" data-action="set-speed" data-speed="2" title="2x Speed">2x</button>
        <button class="speed-btn ${s.speed === 4 ? "active" : ""}" data-action="set-speed" data-speed="4" title="4x Speed">4x</button>
      </div>
      <button class="icon-btn" data-action="toggle-mute" title="${muted ? "Unmute Audio" : "Mute Audio"}" aria-label="${muted ? "Unmute Audio" : "Mute Audio"}">${muted ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H2v6h4l5 4V5z"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>` : `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`}</button>
      <button class="icon-btn" data-action="toggle-guide" title="Quick-Start Guide">?</button>
    </div>
  `;
  }
  function renderNavbar(el, s) {
    const activePlots = s.plots.filter((p) => p.production || p.retail).length;
    const incomingContracts = s.contracts.filter((c) => c.status === "incoming").length;
    const execCount = Object.values(s.executives).filter(Boolean).length;
    const navKey = `${s.selectedTab}:${activePlots}:${s.inventory.length}:${incomingContracts}:${s.activeResearch ? 1 : 0}:${execCount}`;
    if (navKey === lastNavbarKey) return;
    lastNavbarKey = navKey;
    const tabs = [
      { id: "map", label: "Map (HQ)", badge: activePlots > 0 ? `${activePlots}` : void 0 },
      { id: "warehouse", label: "Warehouse", badge: `${s.inventory.length}` },
      { id: "market", label: "Spot Market" },
      {
        id: "contracts",
        label: "B2B Contracts",
        badge: incomingContracts > 0 ? `${incomingContracts}` : void 0,
        amber: true
      },
      { id: "rd", label: "R&D & Quality", badge: s.activeResearch ? "1" : void 0 },
      { id: "executives", label: "Executives", badge: `${execCount}/4` }
    ];
    el.innerHTML = tabs.map(
      (t) => `
      <button class="nav-tab ${s.selectedTab === t.id ? "active" : ""}" data-action="select-tab" data-tab="${t.id}">
        <span>${t.label}</span>
        ${t.badge ? `<span class="nav-badge ${t.amber ? "amber" : ""}">${t.badge}</span>` : ""}
      </button>
    `
    ).join("");
  }
  function renderOnboarding(el, s) {
    const ob = s.onboarding;
    const allDone = ob.startedProduction && ob.startedRetail && ob.tradedSpot && ob.signedContract;
    const obKey = `${ob.dismissed ? 1 : 0}:${ob.startedProduction ? 1 : 0}:${ob.startedRetail ? 1 : 0}:${ob.tradedSpot ? 1 : 0}:${ob.signedContract ? 1 : 0}`;
    if (obKey === lastOnboardingKey) return;
    lastOnboardingKey = obKey;
    if (ob.dismissed || allDone) {
      el.classList.add("hidden");
      return;
    }
    el.classList.remove("hidden");
    el.innerHTML = `
    <div class="onboarding-steps">
      <strong style="color:var(--cyan);font-size:12px;letter-spacing:0.05em;">QUICK-START ($2.5k each):</strong>
      <span class="ob-step ${ob.startedProduction ? "done" : ""}">${ob.startedProduction ? "\u2713" : "1."} Queue Production</span>
      <span class="ob-step ${ob.startedRetail ? "done" : ""}">${ob.startedRetail ? "\u2713" : "2."} Stock Retail</span>
      <span class="ob-step ${ob.tradedSpot ? "done" : ""}">${ob.tradedSpot ? "\u2713" : "3."} Trade Spot Market</span>
      <span class="ob-step ${ob.signedContract ? "done" : ""}">${ob.signedContract ? "\u2713" : "4."} Sign B2B Contract</span>
    </div>
    <button class="btn btn-sm" data-action="dismiss-guide">Dismiss</button>
  `;
  }
  function computeInspectorKey(s, plotIndex, draft2) {
    const plot = s.plots[plotIndex];
    if (!plot) return "none";
    if (!plot.buildingType) {
      const affordableCount = BUILDING_LIST.filter((b) => s.cash >= b.buildCost).length;
      return `empty:${plotIndex}:${draft2.buildCategory}:${draft2.buildSearch}:${affordableCount}`;
    }
    const def = BUILDINGS[plot.buildingType];
    const canUpg = plot.level < 8 && s.cash >= getUpgradeCost(plot.buildingType, plot.level) ? 1 : 0;
    if (plot.production) {
      return `prod:${plotIndex}:${plot.buildingType}:${plot.level}:${canUpg}:${plot.production.recipeId}:${plot.production.quality}:${plot.production.batchesTotal}`;
    }
    if (plot.retail) {
      return `retail:${plotIndex}:${plot.buildingType}:${plot.level}:${canUpg}:${plot.retail.itemId}:${plot.retail.quality}:${plot.retail.unitPrice}`;
    }
    if (def?.isRetail) {
      const allowed = def.sellsItems;
      const lotsSig = s.inventory.filter((l) => RESOURCES[l.itemId]?.retailEligible && (!allowed || allowed.includes(l.itemId)) && l.qty > 0).map((l) => `${l.itemId}:${l.quality}:${Math.floor(l.qty)}`).join(",");
      return `retail_idle:${plotIndex}:${plot.buildingType}:${plot.level}:${canUpg}:${draft2.retailItemKey}:${draft2.retailQty}:${draft2.retailPrice}:${lotsSig}`;
    }
    const invSig = def?.recipes.flatMap((r) => r.inputs.map((i) => `${i.itemId}:${Math.floor(getStockQty(s, i.itemId, 0))}`)).join(",");
    return `idle:${plotIndex}:${plot.buildingType}:${plot.level}:${canUpg}:${draft2.prodBatches}:${draft2.prodQuality}:${Math.floor(s.cash / 50)}:${invSig}`;
  }
  function renderMapTabShell(s, draft2) {
    const builtCount = s.plots.filter((p) => p.buildingType !== null).length;
    const bldgVal = getBuildingValue(s);
    const selectedPlot = s.plots[s.selectedPlot] ?? s.plots[0];
    lastInspectorKey = computeInspectorKey(s, selectedPlot.index, draft2);
    const inspectorHtml = renderPlotInspector(s, selectedPlot.index, draft2);
    return `
    <div class="map-layout">
      <section class="panel campus-panel">
        <div class="panel-header" id="campus-header">
          <div>
            <div class="panel-title">HQ Industrial Campus</div>
            <div class="panel-sub" id="campus-sub">${builtCount}/12 Plots Developed \xB7 Facility Assets: <span class="mono">${fmtMoney(bldgVal)}</span></div>
          </div>
          <span class="q-badge q2" id="campus-speed-badge">Prod Speed ${(getProductionSpeedMult(s) * 100).toFixed(0)}%</span>
        </div>
        <div class="campus-stage">
          <canvas id="campus-canvas" aria-label="Isometric HQ Industrial Campus"></canvas>
          <div class="campus-zoom-controls">
            <button class="zoom-btn" data-action="campus-zoom-in" title="Zoom In">+</button>
            <button class="zoom-btn" data-action="campus-zoom-out" title="Zoom Out">\u2212</button>
            <button class="zoom-btn" data-action="campus-zoom-reset" title="Reset View">1:1</button>
          </div>
          <div class="campus-hint">Click any plot to inspect or build \xB7 Scroll or use +/\u2212 to zoom</div>
        </div>
      </section>
      <aside class="panel" id="plot-inspector">${inspectorHtml}</aside>
    </div>
  `;
  }
  function updateMapTabInPlace(el, s, draft2) {
    const builtCount = s.plots.filter((p) => p.buildingType !== null).length;
    const bldgVal = getBuildingValue(s);
    const subEl = el.querySelector("#campus-sub");
    if (subEl) {
      subEl.innerHTML = `${builtCount}/12 Plots Developed \xB7 Facility Assets: <span class="mono">${fmtMoney(bldgVal)}</span>`;
    }
    const badgeEl = el.querySelector("#campus-speed-badge");
    if (badgeEl) {
      badgeEl.textContent = `Prod Speed ${(getProductionSpeedMult(s) * 100).toFixed(0)}%`;
    }
    const inspectorEl = el.querySelector("#plot-inspector");
    if (!inspectorEl) return;
    const selectedPlot = s.plots[s.selectedPlot] ?? s.plots[0];
    const nextKey = computeInspectorKey(s, selectedPlot.index, draft2);
    if (nextKey !== lastInspectorKey) {
      const prevList = inspectorEl.querySelector(".scroll-list");
      const prevScroll = prevList ? prevList.scrollTop : 0;
      lastInspectorKey = nextKey;
      inspectorEl.innerHTML = renderPlotInspector(s, selectedPlot.index, draft2);
      const nextList = inspectorEl.querySelector(".scroll-list");
      if (nextList && prevScroll > 0) nextList.scrollTop = prevScroll;
      return;
    }
    if (selectedPlot.production) {
      const ord = selectedPlot.production;
      const pct = Math.min(
        100,
        Math.round((ord.batchesDone + ord.hoursElapsed / Math.max(0.01, ord.hoursPerBatch)) / Math.max(1, ord.batchesTotal) * 100)
      );
      const bar = inspectorEl.querySelector("#insp-prod-bar");
      const batchesEl = inspectorEl.querySelector("#insp-prod-batches");
      if (bar) bar.style.width = `${pct}%`;
      if (batchesEl) batchesEl.textContent = `${ord.batchesDone}/${ord.batchesTotal}`;
    } else if (selectedPlot.retail) {
      const r = selectedPlot.retail;
      const total = r.qtyRemaining + r.qtySold;
      const pct = Math.min(100, Math.round(r.qtySold / Math.max(1, total) * 100));
      const bar = inspectorEl.querySelector("#insp-retail-bar");
      const soldEl = inspectorEl.querySelector("#insp-retail-sold");
      const revEl = inspectorEl.querySelector("#insp-retail-rev");
      if (bar) bar.style.width = `${pct}%`;
      if (soldEl) soldEl.textContent = `${r.qtySold} / ${total}`;
      if (revEl) revEl.textContent = fmtMoney(r.qtyRemaining * r.unitPrice);
    }
  }
  function renderPlotInspector(s, plotIndex, draft2) {
    const plot = s.plots[plotIndex];
    if (!plot.buildingType) {
      const bCats = [
        "All",
        "Production",
        "Sales",
        "Research",
        "Seasonal",
        "Recreation",
        "Other"
      ];
      const query = draft2.buildSearch.trim().toLowerCase();
      const filtered = BUILDING_LIST.filter((b) => {
        if (draft2.buildCategory !== "All" && b.category !== draft2.buildCategory) return false;
        if (query) {
          const hay = `${b.name} ${b.description} ${b.category}`.toLowerCase();
          if (!hay.includes(query)) return false;
        }
        return true;
      });
      const buildCards = filtered.length === 0 ? `<div class="muted" style="padding:16px;text-align:center;">No facilities match "${draft2.buildSearch}".</div>` : filtered.map((b) => {
        const canAfford = s.cash >= b.buildCost;
        const isBankLimit = b.type === "bank" && s.plots.some((p) => p.buildingType === "bank");
        return `
                <div class="sub-card">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                    <div class="item-cell">
                      ${renderBuildingThumb(b, false)}
                      <div>
                        <div>${b.name} <span class="cat-pill">${b.category}</span></div>
                        <div style="font-size:11px;color:var(--text-2)">Upkeep ${fmtMoney(b.dailyUpkeep)}/d \xB7 ${b.constructionUnits ?? 4} CU</div>
                      </div>
                    </div>
                    <button class="btn btn-primary btn-sm" ${canAfford && !isBankLimit ? "" : "disabled"} data-action="construct" data-plot="${plotIndex}" data-btype="${b.type}">
                      ${isBankLimit ? "Limit 1" : fmtMoney(b.buildCost)}
                    </button>
                  </div>
                  <div style="font-size:12px;color:var(--text-1);line-height:1.35">${b.description}</div>
                </div>
              `;
      }).join("");
      return `
      <div class="panel-header">
        <div>
          <div class="panel-title">Plot #${plotIndex + 1} \xB7 Construct Facility</div>
          <div class="panel-sub">${BUILDING_LIST.length} facilities available across 6 sectors</div>
        </div>
      </div>
      <div class="filter-row">
        ${bCats.map(
        (cat) => `<button class="btn btn-sm ${draft2.buildCategory === cat ? "btn-primary" : ""}" data-action="build-cat" data-cat="${cat}">${cat}</button>`
      ).join("")}
      </div>
      <input type="text" class="search-input" placeholder="Search 56 buildings (e.g. Refinery, Car, Bakery, Mine...)" value="${draft2.buildSearch.replace(/"/g, "&quot;")}" data-draft="buildSearch" />
      <div class="scroll-list" style="max-height:430px;display:flex;flex-direction:column;gap:8px;">${buildCards}</div>
    `;
    }
    const def = BUILDINGS[plot.buildingType];
    const upgCost = getUpgradeCost(plot.buildingType, plot.level);
    const canUpg = plot.level < 8 && s.cash >= upgCost;
    let bodyHtml = "";
    if (def.isRetail) {
      bodyHtml = renderRetailPanel(s, plotIndex, draft2, def);
    } else if (def.recipes.length === 0) {
      let bonusLine = def.description;
      if (def.speedBonusPerLevel) {
        bonusLine = `Active Bonus: +${Math.round(def.speedBonusPerLevel * plot.level * 100)}% company-wide production & retail speed (Total Recreation: +${Math.round(getRecreationSpeedBonus(s) * 100)}%).`;
      } else if (def.upkeepReductionPerLevel) {
        bonusLine = `Active Bonus: -${Math.round(def.upkeepReductionPerLevel * plot.level * 100)}% facility upkeep & accounting overhead (Total Bank Reduction: -${Math.round(getBankUpkeepReduction(s) * 100)}%).`;
      } else if (def.execBonusPerLevel) {
        bonusLine = `Active Bonus: +${Math.round(def.execBonusPerLevel * plot.level * 100)}% executive effectiveness across COO/CFO/CMO/CTO (Total Academy Boost: +${Math.round(getAcademyExecBonus(s) * 100)}%).`;
      }
      bodyHtml = `
      <div class="sub-card highlight">
        <div style="font-weight:700;color:var(--emerald)">Passive Corporate Facility Active</div>
        <div style="font-size:13px;color:var(--text-1);line-height:1.45">${bonusLine}</div>
        <div style="font-size:11px;color:var(--text-2)">Upgrade this facility to increase its company-wide bonus.</div>
      </div>
    `;
    } else if (plot.production) {
      const ord = plot.production;
      const pct = Math.min(
        100,
        Math.round((ord.batchesDone + ord.hoursElapsed / Math.max(0.01, ord.hoursPerBatch)) / Math.max(1, ord.batchesTotal) * 100)
      );
      bodyHtml = `
      <div class="sub-card highlight">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <div class="item-cell">
            <span class="item-ico">${resourceIconSvg(ord.outputId)}</span>
            <span>Producing ${RESOURCES[ord.outputId]?.name ?? ord.outputId}</span>
          </div>
          <span class="q-badge q${ord.quality}">Q${ord.quality}</span>
        </div>
        <div class="progress-track" style="height:10px;"><div class="progress-fill" id="insp-prod-bar" style="width:${pct}%"></div></div>
        <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--text-1)">
          <span>Batches: <strong class="mono" id="insp-prod-batches">${ord.batchesDone}/${ord.batchesTotal}</strong></span>
          <span>Est. Unit Cost: <strong class="mono">${fmtMoney(ord.unitCostEstimate)}</strong></span>
        </div>
      </div>
    `;
    } else {
      const batches = Math.max(1, Math.min(20, draft2.prodBatches));
      const recipesHtml = def.recipes.map((rec) => {
        const outDef = RESOURCES[rec.outputId];
        if (!outDef) return "";
        const maxQ = s.qualityUnlocks[rec.outputId] ?? 0;
        const useQ = Math.min(draft2.prodQuality, maxQ);
        const totalOut = Math.round(rec.outputQty * plot.level * batches * 100) / 100;
        const wage = Math.round(rec.wageCostPerBatch * plot.level * batches * (1 + useQ * 0.08));
        let hasInputs = s.cash >= wage;
        const inpPills = rec.inputs.map((inp) => {
          const need = Math.round(inp.qty * plot.level * batches * 100) / 100;
          const have = getStockQty(s, inp.itemId, 0);
          if (have < need) hasInputs = false;
          return `<span class="mono" style="font-size:11px;color:${have >= need ? "var(--text-1)" : "var(--rose)"}">${RESOURCES[inp.itemId]?.name ?? inp.itemId}: ${have}/${need}</span>`;
        }).join(" \xB7 ");
        return `
          <div class="sub-card">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <div class="item-cell">
                <span class="item-ico">${resourceIconSvg(rec.outputId)}</span>
                <div>
                  <div>${outDef.name} <span class="q-badge q${useQ}">Q${useQ}</span></div>
                  <div style="font-size:11px;color:var(--text-2)">+${totalOut} units \xB7 ${(rec.hoursPerBatch * batches / getProductionSpeedMult(s)).toFixed(1)}h \xB7 Wages ${fmtMoney(wage)}</div>
                </div>
              </div>
              <button class="btn btn-primary btn-sm" ${hasInputs ? "" : "disabled"} data-action="start-prod" data-plot="${plotIndex}" data-recipe="${rec.id}" data-quality="${useQ}">
                Produce
              </button>
            </div>
            ${inpPills ? `<div style="font-size:11px">${inpPills}</div>` : `<div style="font-size:11px;color:var(--emerald)">No raw material inputs required</div>`}
          </div>
        `;
      }).join("");
      bodyHtml = `
      <div class="form-row">
        <div class="field">
          <label>Batch Multiplier (Lv.${plot.level} = ${plot.level}x/batch)</label>
          <input type="number" min="1" max="20" value="${batches}" data-draft="prodBatches" />
        </div>
        <div class="field">
          <label>Target Quality (Up to Unlocked)</label>
          <select data-draft="prodQuality">
            ${[0, 1, 2, 3, 4, 5].map((q) => `<option value="${q}" ${draft2.prodQuality === q ? "selected" : ""}>Up to Q${q}</option>`).join("")}
          </select>
        </div>
      </div>
      <div class="scroll-list" style="max-height:420px;display:flex;flex-direction:column;gap:8px;">${recipesHtml}</div>
    `;
    }
    return `
    <div class="panel-header">
      <div class="item-cell">
        ${renderBuildingThumb(def, true)}
        <div>
          <div class="panel-title">${def.name} <span class="level-pill">Lv.${plot.level}</span></div>
          <div class="panel-sub">Plot #${plotIndex + 1} \xB7 Upkeep ${fmtMoney(def.dailyUpkeep * (1 + (plot.level - 1) * 0.45) * getUpkeepMult(s))}/day</div>
        </div>
      </div>
      <div style="display:flex;gap:6px;">
        <button class="btn btn-amber btn-sm" ${canUpg ? "" : "disabled"} data-action="upgrade" data-plot="${plotIndex}">
          ${plot.level >= 8 ? "Max Lv" : `Upgrade ${fmtMoney(upgCost)}`}
        </button>
        <button class="btn btn-danger btn-sm" data-action="demolish" data-plot="${plotIndex}" title="Demolish for 40% salvage">Clear</button>
      </div>
    </div>
    ${bodyHtml}
  `;
  }
  function renderRetailPanel(s, plotIndex, draft2, def) {
    const plot = s.plots[plotIndex];
    if (plot.retail) {
      const r = plot.retail;
      const rate2 = estimateRetailUnitsPerHour(s, plot.level, r.itemId, r.quality, r.unitPrice);
      const total = r.qtyRemaining + r.qtySold;
      const pct = Math.min(100, Math.round(r.qtySold / Math.max(1, total) * 100));
      return `
      <div class="sub-card highlight">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <div class="item-cell">
            <span class="item-ico">${resourceIconSvg(r.itemId)}</span>
            <span>Selling ${RESOURCES[r.itemId]?.name ?? r.itemId}</span>
          </div>
          <span class="q-badge q${r.quality}">Q${r.quality}</span>
        </div>
        <div class="progress-track" style="height:10px;"><div class="progress-fill amber" id="insp-retail-bar" style="width:${pct}%"></div></div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;font-size:12px;">
          <div>Shelf Price: <strong class="mono pos">${fmtMoney(r.unitPrice)}</strong></div>
          <div>Demand Rate: <strong class="mono">${rate2.toFixed(1)} u/hr</strong></div>
          <div>Sold: <strong class="mono" id="insp-retail-sold">${r.qtySold} / ${total}</strong></div>
          <div>Est. Revenue: <strong class="mono pos" id="insp-retail-rev">${fmtMoney(r.qtyRemaining * r.unitPrice)}</strong></div>
        </div>
        <button class="btn btn-danger btn-sm" data-action="cancel-retail" data-plot="${plotIndex}">Recall Unsold Stock</button>
      </div>
    `;
    }
    const allowed = def.sellsItems;
    const retailLots = s.inventory.filter(
      (l) => RESOURCES[l.itemId]?.retailEligible && (!allowed || allowed.includes(l.itemId)) && l.qty > 0
    );
    if (retailLots.length === 0) {
      const sampleNames = (allowed ?? []).slice(0, 6).map((id) => RESOURCES[id]?.name ?? id).join(", ");
      return `
      <div class="sub-card">
        <div style="font-weight:700;color:var(--amber)">No Matching Stock in Warehouse</div>
        <div style="font-size:12px;color:var(--text-1)">${def.name} sells: ${sampleNames || "eligible retail goods"}${allowed && allowed.length > 6 ? ", ..." : ""}. Produce them or buy stock on the Spot Market.</div>
        <button class="btn btn-sm" data-action="select-tab" data-tab="market">Open Spot Market</button>
      </div>
    `;
    }
    let selectedLot = retailLots.find((l) => `${l.itemId}:${l.quality}` === draft2.retailItemKey);
    if (!selectedLot) {
      selectedLot = retailLots[0];
      draft2.retailItemKey = `${selectedLot.itemId}:${selectedLot.quality}`;
      draft2.retailQty = Math.min(Math.floor(selectedLot.qty), 50);
      draft2.retailPrice = Math.round(getSpotPrice(s, selectedLot.itemId, selectedLot.quality) * 1.18 * 100) / 100;
    }
    const spot = getSpotPrice(s, selectedLot.itemId, selectedLot.quality);
    const minP = Math.max(0.5, Math.round(spot * 0.8 * 100) / 100);
    const maxP = Math.round(spot * 1.6 * 100) / 100;
    const maxQty = Math.max(1, Math.floor(selectedLot.qty));
    const qty = Math.max(1, Math.min(maxQty, draft2.retailQty));
    const price = Math.max(minP, Math.min(maxP, draft2.retailPrice));
    const rate = estimateRetailUnitsPerHour(s, plot.level, selectedLot.itemId, selectedLot.quality, price);
    const margin = price - selectedLot.avgCost;
    const step = spot > 100 ? 1 : 0.05;
    return `
    <div class="sub-card">
      <div style="font-size:12px;color:var(--text-2);margin-bottom:4px;">
        Retail Boost: <strong class="pos">${(getRetailSpeedMult(s) * 100).toFixed(0)}% speed</strong> \xB7 <strong class="pos">+${((getRetailMarginBonus(s) - 1) * 100).toFixed(0)}% margin</strong>
      </div>
      <div class="form-row">
        <div class="field">
          <label>Select Retail Lot</label>
          <select data-draft="retailItemKey">
            ${retailLots.map(
      (l) => `<option value="${l.itemId}:${l.quality}" ${`${l.itemId}:${l.quality}` === draft2.retailItemKey ? "selected" : ""}>${RESOURCES[l.itemId].name} (Q${l.quality}) \u2014 ${l.qty} in stock</option>`
    ).join("")}
          </select>
        </div>
        <div class="field" style="max-width:110px;">
          <label>Quantity</label>
          <input type="number" min="1" max="${maxQty}" value="${qty}" data-draft="retailQty" />
        </div>
      </div>

      <div class="field" style="margin-bottom:8px;">
        <label>Retail Price: <strong class="mono pos">${fmtMoney(price)}</strong> (Spot: ${fmtMoney(spot)} \xB7 Margin: <span class="${margin >= 0 ? "pos" : "neg"}">${fmtMoney(margin)}/u</span>)</label>
        <input type="range" min="${minP}" max="${maxP}" step="${step}" value="${price}" data-draft="retailPrice" />
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;margin-bottom:8px;">
        <span>Est. Demand: <strong class="mono">${rate.toFixed(1)} units/hr</strong></span>
        <span>Projected Sales: <strong class="mono pos">${fmtMoney(qty * price)}</strong></span>
      </div>

      <button class="btn btn-primary" data-action="start-retail" data-plot="${plotIndex}">
        Stock Shelves &amp; Open Sales
      </button>
    </div>
  `;
  }
  function renderWarehouseTab(s) {
    const invVal = getInventoryValue(s);
    const rows = s.inventory.length === 0 ? `<tr><td colspan="7" class="muted" style="text-align:center;padding:24px;">Warehouse is empty. Produce goods on the Map or buy from the Spot Market.</td></tr>` : s.inventory.map((lot) => {
      const def = RESOURCES[lot.itemId];
      if (!def) return "";
      const spot = getSpotPrice(s, lot.itemId, lot.quality);
      const totalVal = spot * lot.qty;
      const pnl = (spot - lot.avgCost) * lot.qty;
      return `
              <tr>
                <td>
                  <div class="item-cell">
                    <span class="item-ico">${resourceIconSvg(lot.itemId)}</span>
                    <span>${def.name}</span>
                  </div>
                </td>
                <td><span class="q-badge q${lot.quality}">Q${lot.quality}</span></td>
                <td class="mono">${lot.qty.toLocaleString()}</td>
                <td class="mono">${fmtMoney(lot.avgCost)}</td>
                <td class="mono">${fmtMoney(spot)}</td>
                <td class="mono ${pnl >= 0 ? "pos" : "neg"}">${fmtMoney(totalVal)} (${pnl >= 0 ? "+" : ""}${fmtMoney(pnl)})</td>
                <td>
                  <div style="display:flex;gap:6px;flex-wrap:wrap;">
                    <button class="btn btn-sm btn-primary" data-action="quick-sell-spot" data-item="${lot.itemId}" data-quality="${lot.quality}" data-qty="${Math.floor(lot.qty)}">Sell Spot</button>
                    <button class="btn btn-sm" data-action="quick-b2b" data-item="${lot.itemId}" data-quality="${lot.quality}" data-qty="${Math.floor(lot.qty)}">Send B2B</button>
                  </div>
                </td>
              </tr>
            `;
    }).join("");
    return `
    <section class="panel">
      <div class="panel-header">
        <div>
          <div class="panel-title">Central Warehouse Inventory</div>
          <div class="panel-sub">${s.inventory.length} Active SKUs \xB7 Total Market Valuation: <strong class="mono pos">${fmtMoney(invVal)}</strong></div>
        </div>
        <div style="font-size:12px;color:var(--text-2)">Spot Market Fee: <span class="mono">${(getMarketFeeRate(s) * 100).toFixed(2)}%</span> \xB7 B2B Fee: <span class="mono pos">0.00%</span></div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Product</th>
              <th>Quality</th>
              <th>Quantity</th>
              <th>Avg Cost</th>
              <th>Spot Price</th>
              <th>Market Value (P&amp;L)</th>
              <th>Quick Actions</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </section>
  `;
  }
  var MARKET_CATS = [
    { id: "all", label: "All" },
    { id: "raw", label: "Raw" },
    { id: "agriculture", label: "Agri" },
    { id: "food", label: "Food" },
    { id: "materials", label: "Materials" },
    { id: "construction", label: "Const." },
    { id: "electronics", label: "Elec." },
    { id: "automotive", label: "Auto" },
    { id: "aerospace", label: "Aero" },
    { id: "fashion", label: "Fashion" },
    { id: "seasonal", label: "Seasonal" },
    { id: "research", label: "R&D" }
  ];
  function renderMarketTab(s, draft2) {
    const query = draft2.marketSearch.trim().toLowerCase();
    const items = RESOURCE_LIST.filter((r) => {
      if (draft2.marketCategory !== "all" && r.category !== draft2.marketCategory) return false;
      if (query && !r.name.toLowerCase().includes(query)) return false;
      return true;
    });
    const selId = RESOURCES[s.selectedMarketItem] ? s.selectedMarketItem : RESOURCE_LIST[0].id;
    const selDef = RESOURCES[selId];
    const selEntry = s.market[selId];
    const selQ = s.selectedMarketQuality;
    const unitPrice = getSpotPrice(s, selId, selQ);
    const feeRate = getMarketFeeRate(s);
    const ownedQ = getLotQty(s, selId, selQ);
    const qty = Math.max(1, draft2.marketQty);
    const buyTotal = unitPrice * qty * (1 + feeRate);
    const sellTotal = unitPrice * qty * (1 - feeRate);
    const pctChange = (selEntry.price - selEntry.prevPrice) / Math.max(0.01, selEntry.prevPrice) * 100;
    const listRows = items.length === 0 ? `<tr><td colspan="4" class="muted" style="text-align:center;padding:18px;">No commodities match "${draft2.marketSearch}".</td></tr>` : items.map((r) => {
      const m = s.market[r.id];
      const chg = (m.price - m.prevPrice) / Math.max(0.01, m.prevPrice) * 100;
      const active = r.id === selId ? 'style="background:rgba(6,182,212,0.14);cursor:pointer;"' : 'style="cursor:pointer;"';
      return `
              <tr ${active} data-action="select-market-item" data-item="${r.id}">
                <td>
                  <div class="item-cell">
                    <span class="item-ico">${resourceIconSvg(r.id)}</span>
                    <span>${r.name}</span>
                  </div>
                </td>
                <td class="mono">${fmtMoney(m.price)}</td>
                <td class="mono ${chg >= 0 ? "pos" : "neg"}">${chg >= 0 ? "+" : ""}${chg.toFixed(1)}%</td>
                <td class="mono muted">${getStockQty(s, r.id, 0)}</td>
              </tr>
            `;
    }).join("");
    const bidsHtml = selEntry.bids.map(
      (b) => `<div style="display:flex;justify-content:space-between;font-size:12px;" class="mono"><span class="pos">${fmtMoney(b.price * qualityMultiplier(selQ))}</span><span class="muted">${b.qty}</span></div>`
    ).join("");
    const asksHtml = selEntry.asks.map(
      (a) => `<div style="display:flex;justify-content:space-between;font-size:12px;" class="mono"><span class="neg">${fmtMoney(a.price * qualityMultiplier(selQ))}</span><span class="muted">${a.qty}</span></div>`
    ).join("");
    return `
    <div class="split-2">
      <section class="panel">
        <div class="panel-header">
          <div>
            <div class="panel-title">Live Commodity Exchange</div>
            <div class="panel-sub">${items.length} of ${RESOURCE_LIST.length} commodities shown</div>
          </div>
        </div>
        <div class="filter-row">
          ${MARKET_CATS.map(
      (c) => `<button class="btn btn-sm ${draft2.marketCategory === c.id ? "btn-primary" : ""}" data-action="market-cat" data-cat="${c.id}">${c.label}</button>`
    ).join("")}
        </div>
        <input type="text" class="search-input" placeholder="Search commodities (e.g. Steel, Satellite, Apples, Petrol...)" value="${draft2.marketSearch.replace(/"/g, "&quot;")}" data-draft="marketSearch" />
        <div class="table-wrap scroll-list" style="max-height:480px;">
          <table>
            <thead>
              <tr><th>Commodity</th><th>Q0 Spot</th><th>1h Chg</th><th>Owned</th></tr>
            </thead>
            <tbody>${listRows}</tbody>
          </table>
        </div>
      </section>

      <aside class="panel">
        <div class="panel-header">
          <div class="item-cell">
            <span class="item-ico">${resourceIconSvg(selId, 24)}</span>
            <div>
              <div class="panel-title">${selDef.name}</div>
              <div class="panel-sub">24h Vol: <span class="mono">${selEntry.volume24h.toLocaleString()}</span> \xB7 Transport: <span class="mono">${selDef.transportPerUnit}</span> \xB7 Fee: <span class="mono">${(feeRate * 100).toFixed(2)}%</span></div>
            </div>
          </div>
          <div style="text-align:right;">
            <div class="mono" style="font-size:18px;font-weight:700;">${fmtMoney(unitPrice)}</div>
            <div class="mono ${pctChange >= 0 ? "pos" : "neg"}" style="font-size:12px;">${pctChange >= 0 ? "+" : ""}${pctChange.toFixed(2)}%</div>
          </div>
        </div>

        <div class="sub-card" style="margin-bottom:10px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span style="font-size:12px;color:var(--text-2);">24-Hour Price Trend (Q0 Base)</span>
            ${sparklineSvg(selEntry.history, pctChange >= 0)}
          </div>
          ${selDef.soldAt ? `<div style="font-size:11px;color:var(--text-2);">Channel: <strong style="color:var(--text-1)">${selDef.soldAt}</strong></div>` : ""}
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:12px;">
          <div class="sub-card">
            <div style="font-size:11px;text-transform:uppercase;color:var(--emerald);font-weight:700;">Order Book Bids</div>
            ${bidsHtml}
          </div>
          <div class="sub-card">
            <div style="font-size:11px;text-transform:uppercase;color:var(--rose);font-weight:700;">Order Book Asks</div>
            ${asksHtml}
          </div>
        </div>

        <div class="sub-card highlight">
          <div class="form-row">
            <div class="field">
              <label>Quality Tier</label>
              <select data-action="select-market-quality">
                ${[0, 1, 2, 3, 4, 5].map(
      (q) => `<option value="${q}" ${selQ === q ? "selected" : ""}>Q${q} (${fmtMoney(getSpotPrice(s, selId, q))}) \xB7 Owned: ${getLotQty(s, selId, q)}</option>`
    ).join("")}
              </select>
            </div>
            <div class="field" style="max-width:120px;">
              <label>Trade Qty</label>
              <input type="number" min="1" max="5000" value="${qty}" data-draft="marketQty" />
            </div>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
            <button class="btn btn-primary" ${s.cash >= buyTotal ? "" : "disabled"} data-action="market-buy">
              Buy \xB7 ${fmtMoney(buyTotal)}
            </button>
            <button class="btn btn-amber" ${ownedQ >= qty ? "" : "disabled"} data-action="market-sell">
              Sell \xB7 ${fmtMoney(sellTotal)}
            </button>
          </div>
        </div>
      </aside>
    </div>
  `;
  }
  function renderContractsTab(s, draft2) {
    const incoming = s.contracts.filter((c) => c.status === "incoming");
    const outgoing = s.contracts.filter((c) => c.status === "pending_outgoing");
    const incomingHtml = incoming.length === 0 ? `<div class="muted" style="padding:14px;">No active incoming partner requests. New offers arrive hourly.</div>` : incoming.map((c) => {
      const partner = PARTNERS.find((p) => p.id === c.partnerId) ?? PARTNERS[0];
      const total = c.qty * c.unitPrice;
      const isSellToAi = c.direction === "buy_from_player";
      const canFulfill = isSellToAi ? getLotQty(s, c.itemId, c.quality) >= c.qty : s.cash >= total;
      return `
              <div class="sub-card">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                  <div>
                    <strong>${partner.name}</strong>
                    <span class="muted" style="font-size:11px;margin-left:6px;">${partner.reliability}% Rel.</span>
                  </div>
                  <span class="q-badge ${isSellToAi ? "q2" : "q3"}">${isSellToAi ? "PARTNER BUYS" : "PARTNER SELLS"}</span>
                </div>
                <div style="display:flex;justify-content:space-between;align-items:center;font-size:13px;">
                  <div class="item-cell">
                    <span class="item-ico">${resourceIconSvg(c.itemId)}</span>
                    <span>${c.qty} \xD7 ${RESOURCES[c.itemId]?.name ?? c.itemId} <span class="q-badge q${c.quality}">Q${c.quality}</span></span>
                  </div>
                  <div class="mono"><strong>${fmtMoney(c.unitPrice)}</strong>/u \xB7 <span class="${isSellToAi ? "pos" : "warn"}">${fmtMoney(total)}</span></div>
                </div>
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                  <span style="font-size:11px;color:var(--text-2)">${c.id} \xB7 Expires in ${Math.max(1, Math.round(c.expiresInHours))}h \xB7 0% fee</span>
                  <div style="display:flex;gap:6px;">
                    <button class="btn btn-sm btn-primary" ${canFulfill ? "" : "disabled"} data-action="accept-contract" data-id="${c.id}">
                      ${isSellToAi ? "Deliver & Collect" : "Accept & Buy"}
                    </button>
                    <button class="btn btn-sm" data-action="decline-contract" data-id="${c.id}">Decline</button>
                  </div>
                </div>
              </div>
            `;
    }).join("");
    const spotRef = getSpotPrice(s, draft2.contractItem, draft2.contractQuality);
    const acceptChance = estimateContractAcceptance(
      s,
      draft2.contractPartner,
      draft2.contractDirection,
      draft2.contractItem,
      draft2.contractQuality,
      draft2.contractPrice
    );
    const totalOfferVal = draft2.contractQty * draft2.contractPrice;
    const canSend = draft2.contractDirection === "buy_from_player" ? getLotQty(s, draft2.contractItem, draft2.contractQuality) >= draft2.contractQty : s.cash >= totalOfferVal;
    const pendingHtml = outgoing.length === 0 ? "" : `
      <div style="margin-top:12px;">
        <div style="font-size:12px;font-weight:700;color:var(--cyan);margin-bottom:6px;">PENDING OUTGOING OFFERS</div>
        ${outgoing.map((c) => {
      const p = PARTNERS.find((x) => x.id === c.partnerId) ?? PARTNERS[0];
      return `<div class="sub-card" style="margin-bottom:6px;font-size:12px;">
              <div style="display:flex;justify-content:space-between;">
                <strong>${c.id} \u2192 ${p.name}</strong>
                <span class="warn">Reviewing (${Math.max(0.1, c.expiresInHours).toFixed(1)}h)</span>
              </div>
              <div>${c.direction === "buy_from_player" ? "Sell" : "Buy"} ${c.qty} ${RESOURCES[c.itemId]?.name ?? c.itemId} (Q${c.quality}) @ ${fmtMoney(c.unitPrice)}</div>
            </div>`;
    }).join("")}
      </div>
    `;
    const historyRows = s.contractHistory.slice(0, 8).map((c) => {
      const p = PARTNERS.find((x) => x.id === c.partnerId) ?? PARTNERS[0];
      return `
        <tr>
          <td class="mono">${c.id}</td>
          <td>${p.name}</td>
          <td>${RESOURCES[c.itemId]?.name ?? c.itemId} <span class="q-badge q${c.quality}">Q${c.quality}</span></td>
          <td class="mono">${c.qty} @ ${fmtMoney(c.unitPrice)}</td>
          <td><span class="q-badge ${c.status === "completed" ? "q2" : ""}">${c.status.toUpperCase()}</span></td>
        </tr>
      `;
    }).join("");
    const groupedOptions = MARKET_CATS.filter((c) => c.id !== "all").map((cat) => {
      const catItems = RESOURCE_LIST.filter((r) => r.category === cat.id);
      if (catItems.length === 0) return "";
      return `<optgroup label="${cat.label}">${catItems.map((r) => `<option value="${r.id}" ${draft2.contractItem === r.id ? "selected" : ""}>${r.name}</option>`).join("")}</optgroup>`;
    }).join("");
    return `
    <div class="split-2">
      <section class="panel">
        <div class="panel-header">
          <div>
            <div class="panel-title">Incoming B2B Partner Requests</div>
            <div class="panel-sub">Zero exchange fees \xB7 Instant wholesale settlement</div>
          </div>
          <span class="q-badge q4">${incoming.length} Open</span>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;">${incomingHtml}</div>
        ${pendingHtml}
      </section>

      <aside class="panel">
        <div class="panel-header">
          <div>
            <div class="panel-title">Send Outgoing B2B Offer</div>
            <div class="panel-sub">Negotiate custom wholesale trades directly with partners</div>
          </div>
        </div>
        <div class="sub-card highlight">
          <div class="form-row">
            <div class="field">
              <label>Partner Company</label>
              <select data-draft="contractPartner">
                ${PARTNERS.map(
      (p) => `<option value="${p.id}" ${draft2.contractPartner === p.id ? "selected" : ""}>${p.name} (${p.specialty})</option>`
    ).join("")}
              </select>
            </div>
            <div class="field">
              <label>Offer Type</label>
              <select data-draft="contractDirection">
                <option value="buy_from_player" ${draft2.contractDirection === "buy_from_player" ? "selected" : ""}>Sell to Partner</option>
                <option value="sell_to_player" ${draft2.contractDirection === "sell_to_player" ? "selected" : ""}>Buy from Partner</option>
              </select>
            </div>
          </div>
          <div class="form-row">
            <div class="field">
              <label>Product</label>
              <select data-draft="contractItem">${groupedOptions}</select>
            </div>
            <div class="field" style="max-width:90px;">
              <label>Quality</label>
              <select data-draft="contractQuality">
                ${[0, 1, 2, 3, 4, 5].map((q) => `<option value="${q}" ${draft2.contractQuality === q ? "selected" : ""}>Q${q}</option>`).join("")}
              </select>
            </div>
          </div>
          <div class="form-row">
            <div class="field">
              <label>Quantity (Owned Q${draft2.contractQuality}: ${getLotQty(s, draft2.contractItem, draft2.contractQuality)})</label>
              <input type="number" min="1" max="5000" value="${draft2.contractQty}" data-draft="contractQty" />
            </div>
            <div class="field">
              <label>Unit Price (Spot: ${fmtMoney(spotRef)})</label>
              <input type="number" min="0.05" step="0.05" value="${draft2.contractPrice}" data-draft="contractPrice" />
            </div>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;margin-bottom:6px;">
            <span>Total Value: <strong class="mono">${fmtMoney(totalOfferVal)}</strong></span>
            <span>Acceptance Odds: <strong class="mono ${acceptChance >= 70 ? "pos" : acceptChance >= 40 ? "warn" : "neg"}">${acceptChance}%</strong></span>
          </div>
          <button class="btn btn-primary" ${canSend ? "" : "disabled"} data-action="send-contract">Send B2B Contract Offer</button>
        </div>

        ${historyRows ? `<div style="margin-top:14px;">
                <div style="font-size:12px;font-weight:700;color:var(--text-2);margin-bottom:6px;">RECENT CONTRACT LEDGER</div>
                <div class="table-wrap"><table><thead><tr><th>ID</th><th>Partner</th><th>Item</th><th>Terms</th><th>Status</th></tr></thead><tbody>${historyRows}</tbody></table></div>
              </div>` : ""}
      </aside>
    </div>
  `;
  }
  function renderRdTab(s, draft2) {
    const rpOwned = getTotalResearchPoints(s);
    const costMult = getRdCostMult(s);
    const speedMult = getRdSpeedMult(s);
    const activeHtml = s.activeResearch ? (() => {
      const ar = s.activeResearch;
      const pct = Math.min(100, Math.round(ar.hoursElapsed / ar.hoursTotal * 100));
      return `
          <div class="sub-card highlight" style="margin-bottom:12px;">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <div class="item-cell">
                <span class="item-ico">${resourceIconSvg(ar.itemId, 22)}</span>
                <span>Researching <strong>${RESOURCES[ar.itemId]?.name ?? ar.itemId}</strong> \u2192 <span class="q-badge q${ar.targetQuality}">Q${ar.targetQuality}</span></span>
              </div>
              <span class="mono pos">${pct}%</span>
            </div>
            <div class="progress-track" style="height:10px;"><div class="progress-fill" style="width:${pct}%"></div></div>
          </div>
        `;
    })() : "";
    const query = draft2.rdSearch.trim().toLowerCase();
    const filtered = RESOURCE_LIST.filter((r) => {
      if (r.category === "research") return false;
      if (draft2.rdCategory !== "all" && r.category !== draft2.rdCategory) return false;
      if (query && !r.name.toLowerCase().includes(query)) return false;
      return true;
    });
    const cards = filtered.map((r) => {
      const curQ = s.qualityUnlocks[r.id] ?? 0;
      const isMax = curQ >= 5;
      const nextQ = curQ + 1;
      const req = researchCostForQuality(nextQ);
      const cashCost = Math.round(req.cash * costMult);
      const rpCost = Math.max(1, Math.round(req.researchPts * costMult));
      const missingRp = Math.max(0, rpCost - rpOwned);
      const totalCashIfDirect = cashCost + Math.round(missingRp * getSpotPrice(s, "research", 0) * 1.05);
      const canStart = !s.activeResearch && !isMax && s.cash >= totalCashIfDirect;
      return `
        <div class="sub-card">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <div class="item-cell">
              <span class="item-ico">${resourceIconSvg(r.id)}</span>
              <span>${r.name}</span>
            </div>
            <span class="q-badge q${curQ}">Q${curQ}</span>
          </div>
          <div style="font-size:12px;color:var(--text-2);">
            Value Multiplier: <strong class="mono pos">${(qualityMultiplier(curQ) * 100).toFixed(0)}%</strong>
          </div>
          ${isMax ? `<button class="btn btn-sm" disabled>Max Quality Q5 Unlocked</button>` : `<div style="font-size:11px;color:var(--text-1)">Next Q${nextQ}: <span class="mono">${fmtMoney(cashCost)}</span> + <span class="mono">${rpCost} RP</span>${missingRp > 0 ? ` <span class="warn">(or ${fmtMoney(totalCashIfDirect)} cash buyout)</span>` : ""}</div>
                 <button class="btn btn-sm btn-primary" ${canStart ? "" : "disabled"} data-action="start-research" data-item="${r.id}">
                   Research Q${nextQ}
                 </button>`}
        </div>
      `;
    }).join("");
    return `
    <section class="panel">
      <div class="panel-header">
        <div>
          <div class="panel-title">Quality Tiers &amp; Industrial R&amp;D</div>
          <div class="panel-sub">Each Quality Tier adds +18% market value &amp; higher retail demand \xB7 CTO Speed: <span class="mono pos">${(speedMult * 100).toFixed(0)}%</span></div>
        </div>
        <div class="metric-pill">
          <span class="metric-label">Total Research Pts</span>
          <span class="metric-val" style="color:var(--violet)">${rpOwned} RP</span>
        </div>
      </div>
      ${activeHtml}
      <div class="filter-row">
        ${MARKET_CATS.filter((c) => c.id !== "research").map(
      (c) => `<button class="btn btn-sm ${draft2.rdCategory === c.id ? "btn-primary" : ""}" data-action="rd-cat" data-cat="${c.id}">${c.label}</button>`
    ).join("")}
      </div>
      <input type="text" class="search-input" placeholder="Search products to research..." value="${draft2.rdSearch.replace(/"/g, "&quot;")}" data-draft="rdSearch" />
      <div class="grid-cards">${cards}</div>
    </section>
  `;
  }
  function renderExecutivesTab(s) {
    const roles = ["COO", "CFO", "CMO", "CTO"];
    const slotsHtml = roles.map((role) => {
      const meta = ROLE_META[role];
      const ex = s.executives[role];
      if (!ex) {
        return `
          <div class="sub-card" style="border-style:dashed;">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <strong style="color:${meta.color}">${role}</strong>
              <span class="muted" style="font-size:11px;">VACANT</span>
            </div>
            <div style="font-size:12px;font-weight:700">${meta.title}</div>
            <div style="font-size:12px;color:var(--text-2)">${meta.shortEffect}</div>
          </div>
        `;
      }
      return `
        <div class="sub-card highlight">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong style="color:${meta.color}">${role} \xB7 ${ex.name}</strong>
            <span class="q-badge q${ex.skill}">Skill Lv.${ex.skill}</span>
          </div>
          <div style="font-size:12px;color:var(--text-1)">${meta.shortEffect}</div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:4px;">
            <span class="mono warn" style="font-size:12px;">Salary: ${fmtMoney(ex.dailySalary)}/day</span>
            <button class="btn btn-sm btn-danger" data-action="dismiss-exec" data-role="${role}">Dismiss</button>
          </div>
        </div>
      `;
    }).join("");
    const candsHtml = s.candidates.map((c) => {
      const meta = ROLE_META[c.role];
      const canHire = s.cash >= c.hireCost;
      return `
        <div class="sub-card">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong>${c.name}</strong>
            <span class="q-badge q${c.skill}">${c.role} \xB7 Lv.${c.skill}</span>
          </div>
          <div style="font-size:12px;color:var(--text-2)">${c.bio}</div>
          <div style="font-size:11px;color:${meta.color}">${meta.shortEffect}</div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:4px;">
            <span class="mono" style="font-size:12px;">${fmtMoney(c.dailySalary)}/day</span>
            <button class="btn btn-sm btn-primary" ${canHire ? "" : "disabled"} data-action="hire-exec" data-id="${c.id}">
              Hire ${fmtMoney(c.hireCost)}
            </button>
          </div>
        </div>
      `;
    }).join("");
    return `
    <section class="panel">
      <div class="panel-header">
        <div>
          <div class="panel-title">Executive C-Suite</div>
          <div class="panel-sub">Assign skilled leadership to accelerate production, cut exchange fees, boost retail, and speed R&amp;D</div>
        </div>
      </div>
      <div class="grid-cards">${slotsHtml}</div>
    </section>

    <section class="panel">
      <div class="panel-header">
        <div>
          <div class="panel-title">Executive Recruitment Pool</div>
          <div class="panel-sub">Hiring a candidate replaces any current officer in that role</div>
        </div>
        <button class="btn btn-sm" ${s.cash >= 1500 ? "" : "disabled"} data-action="refresh-candidates">Refresh Pool ($1,500)</button>
      </div>
      <div class="grid-cards">${candsHtml}</div>
    </section>
  `;
  }
  function renderWorkspace(el, s, draft2) {
    switch (s.selectedTab) {
      case "map":
        if (el.querySelector("#campus-canvas")) {
          updateMapTabInPlace(el, s, draft2);
        } else {
          el.innerHTML = renderMapTabShell(s, draft2);
        }
        break;
      case "warehouse":
        el.innerHTML = renderWarehouseTab(s);
        break;
      case "market":
        el.innerHTML = renderMarketTab(s, draft2);
        break;
      case "contracts":
        el.innerHTML = renderContractsTab(s, draft2);
        break;
      case "rd":
        el.innerHTML = renderRdTab(s, draft2);
        break;
      case "executives":
        el.innerHTML = renderExecutivesTab(s);
        break;
    }
  }

  // src/ui/campusMap.ts
  var ISO_Y = 0.57735;
  var COLS = 4;
  var ROWS = 3;
  var PLOT_GAP = 0.22;
  var STEP = 1 + PLOT_GAP;
  var ROAD_PAD = 0.4;
  var LAWN_PAD = 0.34;
  var TEXTURED_BUILDINGS = [
    "reservoir",
    "farm",
    "plantation",
    "mill",
    "grocery",
    "rd_lab"
  ];
  var spriteCache = {};
  var assetsInitialized = false;
  function preloadCampusAssets() {
    if (assetsInitialized) return;
    assetsInitialized = true;
    for (const type of TEXTURED_BUILDINGS) {
      const img = new Image();
      img.src = `assets/buildings/${type}.png`;
      spriteCache[type] = img;
    }
    const tree = new Image();
    tree.src = "assets/buildings/tree_cluster.png";
    spriteCache.tree_cluster = tree;
  }
  var TREE_POSITIONS = [
    { gx: -0.62, gy: -0.55, scale: 0.54 },
    { gx: 0.55, gy: -0.62, scale: 0.48 },
    { gx: 1.9, gy: -0.62, scale: 0.52 },
    { gx: 3.25, gy: -0.62, scale: 0.5 },
    { gx: 4.45, gy: -0.58, scale: 0.55 },
    { gx: -0.64, gy: 0.65, scale: 0.5 },
    { gx: -0.64, gy: 2, scale: 0.54 },
    { gx: -0.62, gy: 3.35, scale: 0.52 },
    { gx: 5.28, gy: 0.55, scale: 0.52 },
    { gx: 5.28, gy: 1.9, scale: 0.5 },
    { gx: 5.24, gy: 3.25, scale: 0.54 },
    { gx: 0.55, gy: 4.08, scale: 0.48 },
    { gx: 4.2, gy: 4.08, scale: 0.51 }
  ];
  function shadeHex(hex, factor) {
    const clean = hex.replace("#", "");
    if (clean.length !== 6) return hex;
    const r = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(0, 2), 16) * factor)));
    const g = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(2, 4), 16) * factor)));
    const b = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(4, 6), 16) * factor)));
    return `rgb(${r}, ${g}, ${b})`;
  }
  function createCampusMapController(onSelectPlot) {
    preloadCampusAssets();
    let canvas = null;
    let ctx = null;
    let currentState = null;
    let hoveredPlot = null;
    let rafId = 0;
    let lastTs = 0;
    let animTime = 0;
    let cssWidth = 600;
    let cssHeight = 420;
    let zoom = 1;
    let panX = 0;
    let panY = 0;
    let isDragging = false;
    let dragMoved = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let dragOriginPanX = 0;
    let dragOriginPanY = 0;
    let transform = { u: 60, originX: 300, originY: 120, width: 600, height: 420 };
    let resizeObserver = null;
    const puffs = [];
    const vans = [
      { t: 0.08, speed: 0.032, color: "#38bdf8", lane: 0 },
      { t: 0.42, speed: 0.028, color: "#f8fafc", lane: 0 },
      { t: 0.74, speed: 0.035, color: "#34d399", lane: 0 },
      { t: 0.22, speed: 0.045, color: "#fbbf24", lane: 1 }
    ];
    const totalGridW = COLS * 1 + (COLS - 1) * PLOT_GAP;
    const totalGridH = ROWS * 1 + (ROWS - 1) * PLOT_GAP;
    function toScreen(gx, gy, tr = transform) {
      return {
        x: tr.originX + (gx - gy) * tr.u,
        y: tr.originY + (gx + gy) * tr.u * ISO_Y
      };
    }
    function toGrid(px, py, tr = transform) {
      const dx = (px - tr.originX) / tr.u;
      const dy = (py - tr.originY) / (tr.u * ISO_Y);
      return {
        gx: (dx + dy) * 0.5,
        gy: (dy - dx) * 0.5
      };
    }
    function clampPan() {
      const maxPanX = Math.max(0, (zoom - 0.9) * cssWidth * 0.45);
      const maxPanY = Math.max(0, (zoom - 0.9) * cssHeight * 0.45);
      panX = Math.max(-maxPanX, Math.min(maxPanX, panX));
      panY = Math.max(-maxPanY, Math.min(maxPanY, panY));
    }
    function computeTransform(width, height) {
      const minGx = -ROAD_PAD - LAWN_PAD;
      const maxGx = totalGridW + ROAD_PAD + LAWN_PAD;
      const minGy = -ROAD_PAD - LAWN_PAD;
      const maxGy = totalGridH + ROAD_PAD + LAWN_PAD;
      const spanX = maxGx - minGy - (minGx - maxGy);
      const spanY = (maxGx + maxGy - (minGx + minGy)) * ISO_Y + 0.92;
      const padX = Math.max(10, width * 0.02);
      const padY = Math.max(12, height * 0.03);
      const uX = (width - padX * 2) / spanX;
      const uY = (height - padY * 2) / spanY;
      const baseU = Math.max(24, Math.min(uX, uY));
      const u = baseU * zoom;
      const centerGx = totalGridW * 0.5;
      const centerGy = totalGridH * 0.5;
      const originX = width * 0.5 + panX - (centerGx - centerGy) * u;
      const originY = height * 0.525 + panY - (centerGx + centerGy) * u * ISO_Y;
      return { u, originX, originY, width, height };
    }
    function drawIsoDiamond(c, gx, gy, w, h) {
      const p0 = toScreen(gx, gy);
      const p1 = toScreen(gx + w, gy);
      const p2 = toScreen(gx + w, gy + h);
      const p3 = toScreen(gx, gy + h);
      c.beginPath();
      c.moveTo(p0.x, p0.y);
      c.lineTo(p1.x, p1.y);
      c.lineTo(p2.x, p2.y);
      c.lineTo(p3.x, p3.y);
      c.closePath();
    }
    function hitTestPlot(px, py) {
      if (!currentState) return null;
      const { gx, gy } = toGrid(px, py);
      for (let row = 0; row < ROWS; row++) {
        for (let col = 0; col < COLS; col++) {
          const x0 = col * STEP;
          const y0 = row * STEP;
          if (gx >= x0 - 0.04 && gx <= x0 + 1.04 && gy >= y0 - 0.04 && gy <= y0 + 1.04) {
            return row * COLS + col;
          }
        }
      }
      for (let sum = COLS + ROWS - 2; sum >= 0; sum--) {
        for (let row = ROWS - 1; row >= 0; row--) {
          const col = sum - row;
          if (col < 0 || col >= COLS) continue;
          const idx = row * COLS + col;
          const plot = currentState.plots[idx];
          if (!plot?.buildingType) continue;
          const bottom = toScreen(col * STEP + 1, row * STEP + 1);
          const halfW = transform.u * 0.85;
          const topY = bottom.y - transform.u * 1.65;
          if (px >= bottom.x - halfW && px <= bottom.x + halfW && py >= topY && py <= bottom.y) {
            return idx;
          }
        }
      }
      return null;
    }
    function resizeCanvas() {
      if (!canvas || !ctx) return;
      const rect = canvas.getBoundingClientRect();
      cssWidth = Math.max(240, rect.width);
      cssHeight = Math.max(220, rect.height);
      const renderDpr = Math.max(2, Math.min(window.devicePixelRatio || 1, 3));
      const targetW = Math.round(cssWidth * renderDpr);
      const targetH = Math.round(cssHeight * renderDpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      clampPan();
      transform = computeTransform(cssWidth, cssHeight);
    }
    function drawCampusGround(c) {
      const { width, height, u } = transform;
      const bgGrad = c.createRadialGradient(
        width * 0.5,
        height * 0.45,
        u * 0.8,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.78
      );
      bgGrad.addColorStop(0, "#14243e");
      bgGrad.addColorStop(0.55, "#0c1629");
      bgGrad.addColorStop(1, "#070d1a");
      c.fillStyle = bgGrad;
      c.fillRect(0, 0, width, height);
      const minX = -ROAD_PAD - LAWN_PAD;
      const minY = -ROAD_PAD - LAWN_PAD;
      const slabW = totalGridW + (ROAD_PAD + LAWN_PAD) * 2;
      const slabH = totalGridH + (ROAD_PAD + LAWN_PAD) * 2;
      const slabDepth = Math.max(10, u * 0.22);
      c.save();
      for (let i = 3; i >= 1; i--) {
        c.save();
        c.translate(0, slabDepth * (0.95 + i * 0.22));
        drawIsoDiamond(c, minX - i * 0.04, minY - i * 0.04, slabW + i * 0.08, slabH + i * 0.08);
        c.fillStyle = `rgba(0, 0, 0, ${(0.14 / i + 0.08).toFixed(3)})`;
        c.fill();
        c.restore();
      }
      c.restore();
      const pLeft = toScreen(minX, minY + slabH);
      const pBottom = toScreen(minX + slabW, minY + slabH);
      const pRight = toScreen(minX + slabW, minY);
      c.beginPath();
      c.moveTo(pLeft.x, pLeft.y);
      c.lineTo(pBottom.x, pBottom.y);
      c.lineTo(pBottom.x, pBottom.y + slabDepth);
      c.lineTo(pLeft.x, pLeft.y + slabDepth);
      c.closePath();
      c.fillStyle = "#1e2c42";
      c.fill();
      c.beginPath();
      c.moveTo(pBottom.x, pBottom.y);
      c.lineTo(pRight.x, pRight.y);
      c.lineTo(pRight.x, pRight.y + slabDepth);
      c.lineTo(pBottom.x, pBottom.y + slabDepth);
      c.closePath();
      c.fillStyle = "#121c2e";
      c.fill();
      drawIsoDiamond(c, minX, minY, slabW, slabH);
      const lawnTop = toScreen(minX, minY);
      const lawnBot = toScreen(minX + slabW, minY + slabH);
      const lawnGrad = c.createLinearGradient(lawnTop.x, lawnTop.y, lawnBot.x, lawnBot.y);
      lawnGrad.addColorStop(0, "#2a4d3f");
      lawnGrad.addColorStop(0.5, "#213f35");
      lawnGrad.addColorStop(1, "#1a332c");
      c.fillStyle = lawnGrad;
      c.fill();
      c.save();
      c.clip();
      c.strokeStyle = "rgba(255, 255, 255, 0.032)";
      c.lineWidth = Math.max(4, u * 0.14);
      for (let i = -2; i <= 10; i++) {
        const a = toScreen(minX + i * 0.65, minY);
        const b = toScreen(minX + i * 0.65, minY + slabH);
        c.beginPath();
        c.moveTo(a.x, a.y);
        c.lineTo(b.x, b.y);
        c.stroke();
      }
      c.restore();
      drawIsoDiamond(c, minX, minY, slabW, slabH);
      c.strokeStyle = "rgba(148, 163, 184, 0.35)";
      c.lineWidth = 1.5;
      c.stroke();
      const roadMinX = -ROAD_PAD;
      const roadMinY = -ROAD_PAD;
      const roadW = totalGridW + ROAD_PAD * 2;
      const roadH = totalGridH + ROAD_PAD * 2;
      drawIsoDiamond(c, roadMinX - 0.07, roadMinY - 0.07, roadW + 0.14, roadH + 0.14);
      c.fillStyle = "#526278";
      c.fill();
      drawIsoDiamond(c, roadMinX, roadMinY, roadW, roadH);
      c.fillStyle = "#253144";
      c.fill();
      c.strokeStyle = "rgba(148, 163, 184, 0.28)";
      c.lineWidth = 1;
      c.stroke();
      const entX = totalGridW * 0.5 - 0.28;
      drawIsoDiamond(c, entX - 0.06, totalGridH + ROAD_PAD, 0.68, LAWN_PAD + 0.02);
      c.fillStyle = "#526278";
      c.fill();
      drawIsoDiamond(c, entX, totalGridH + ROAD_PAD - 0.02, 0.56, LAWN_PAD + 0.04);
      c.fillStyle = "#253144";
      c.fill();
      c.save();
      c.strokeStyle = "rgba(226, 232, 240, 0.22)";
      c.lineWidth = Math.max(1, u * 0.018);
      c.setLineDash([Math.max(4, u * 0.09), Math.max(4, u * 0.09)]);
      const drawRoadLine = (gx1, gy1, gx2, gy2) => {
        const a = toScreen(gx1, gy1);
        const b = toScreen(gx2, gy2);
        c.beginPath();
        c.moveTo(a.x, a.y);
        c.lineTo(b.x, b.y);
        c.stroke();
      };
      const perimOff = ROAD_PAD * 0.5;
      drawRoadLine(-perimOff, -perimOff, totalGridW + perimOff, -perimOff);
      drawRoadLine(-perimOff, totalGridH + perimOff, totalGridW + perimOff, totalGridH + perimOff);
      drawRoadLine(-perimOff, -perimOff, -perimOff, totalGridH + perimOff);
      drawRoadLine(totalGridW + perimOff, -perimOff, totalGridW + perimOff, totalGridH + perimOff);
      for (let col = 1; col < COLS; col++) {
        const cx = col * STEP - PLOT_GAP * 0.5;
        drawRoadLine(cx, -perimOff, cx, totalGridH + perimOff);
      }
      for (let row = 1; row < ROWS; row++) {
        const ry = row * STEP - PLOT_GAP * 0.5;
        drawRoadLine(-perimOff, ry, totalGridW + perimOff, ry);
      }
      c.restore();
      for (let row = 0; row < ROWS; row++) {
        for (let col = 0; col < COLS; col++) {
          const px = col * STEP;
          const py = row * STEP;
          drawIsoDiamond(c, px - 0.05, py - 0.05, 1.1, 1.1);
          c.fillStyle = "#43536b";
          c.fill();
        }
      }
    }
    function getVanPos(van) {
      const p = ROAD_PAD * 0.5;
      if (van.lane === 0) {
        const w = totalGridW + p * 2;
        const h = totalGridH + p * 2;
        const perim = 2 * (w + h);
        let d = van.t % 1 * perim;
        if (d < w) return { gx: -p + d, gy: -p, dirX: 1, dirY: 0 };
        d -= w;
        if (d < h) return { gx: totalGridW + p, gy: -p + d, dirX: 0, dirY: 1 };
        d -= h;
        if (d < w) return { gx: totalGridW + p - d, gy: totalGridH + p, dirX: -1, dirY: 0 };
        d -= w;
        return { gx: -p, gy: totalGridH + p - d, dirX: 0, dirY: -1 };
      } else {
        const ry = STEP - PLOT_GAP * 0.5;
        const ping = van.t % 2;
        if (ping <= 1) {
          return { gx: -p + ping * (totalGridW + p * 2), gy: ry, dirX: 1, dirY: 0 };
        } else {
          return { gx: totalGridW + p - (ping - 1) * (totalGridW + p * 2), gy: ry, dirX: -1, dirY: 0 };
        }
      }
    }
    function drawDeliveryVans(c) {
      const { u } = transform;
      const len = Math.max(6, u * 0.14);
      const wid = Math.max(3.5, u * 0.075);
      for (const van of vans) {
        const pos = getVanPos(van);
        const sp = toScreen(pos.gx, pos.gy);
        const spAhead = toScreen(pos.gx + pos.dirX * 0.1, pos.gy + pos.dirY * 0.1);
        const angle = Math.atan2(spAhead.y - sp.y, spAhead.x - sp.x);
        c.save();
        c.translate(sp.x, sp.y);
        c.rotate(angle);
        c.fillStyle = "rgba(0,0,0,0.4)";
        c.fillRect(-len * 0.5, -wid * 0.4 + 2, len, wid);
        c.fillStyle = van.color;
        c.fillRect(-len * 0.5, -wid * 0.5, len, wid);
        c.fillStyle = "#0f172a";
        c.fillRect(len * 0.12, -wid * 0.42, len * 0.25, wid * 0.84);
        c.fillStyle = "#fef08a";
        c.fillRect(len * 0.46, -wid * 0.36, 1.5, 1.5);
        c.fillRect(len * 0.46, wid * 0.2, 1.5, 1.5);
        c.restore();
      }
    }
    function drawEmptyPlot(c, plot, col, row, isSelected, isHovered) {
      const px = col * STEP;
      const py = row * STEP;
      const { u } = transform;
      drawIsoDiamond(c, px, py, 1, 1);
      const baseGrad = c.createLinearGradient(
        toScreen(px, py).x,
        toScreen(px, py).y,
        toScreen(px + 1, py + 1).x,
        toScreen(px + 1, py + 1).y
      );
      if (isSelected) {
        baseGrad.addColorStop(0, "#17384f");
        baseGrad.addColorStop(1, "#10273b");
      } else if (isHovered) {
        baseGrad.addColorStop(0, "#1d374c");
        baseGrad.addColorStop(1, "#14283b");
      } else {
        baseGrad.addColorStop(0, "#182b3a");
        baseGrad.addColorStop(1, "#132230");
      }
      c.fillStyle = baseGrad;
      c.fill();
      c.save();
      c.strokeStyle = isSelected ? "rgba(56, 189, 248, 0.28)" : isHovered ? "rgba(56, 189, 248, 0.2)" : "rgba(148, 163, 184, 0.11)";
      c.lineWidth = 1;
      for (let k = 1; k <= 3; k++) {
        const f = k / 4;
        const a1 = toScreen(px + f, py);
        const a2 = toScreen(px + f, py + 1);
        c.beginPath();
        c.moveTo(a1.x, a1.y);
        c.lineTo(a2.x, a2.y);
        c.stroke();
        const b1 = toScreen(px, py + f);
        const b2 = toScreen(px + 1, py + f);
        c.beginPath();
        c.moveTo(b1.x, b1.y);
        c.lineTo(b2.x, b2.y);
        c.stroke();
      }
      c.restore();
      drawIsoDiamond(c, px, py, 1, 1);
      if (isSelected) {
        const pulse = 0.72 + 0.28 * Math.sin(animTime * 4.5);
        c.strokeStyle = `rgba(34, 211, 238, ${pulse.toFixed(2)})`;
        c.lineWidth = 2.4;
        c.stroke();
      } else if (isHovered) {
        c.strokeStyle = "rgba(56, 189, 248, 0.78)";
        c.lineWidth = 1.8;
        c.stroke();
      } else {
        c.strokeStyle = "rgba(100, 116, 139, 0.45)";
        c.lineWidth = 1.2;
        c.stroke();
      }
      const center = toScreen(px + 0.5, py + 0.5);
      const badgeR = Math.max(9, u * 0.17);
      c.save();
      c.beginPath();
      c.arc(center.x, center.y - 2, badgeR, 0, Math.PI * 2);
      c.fillStyle = isSelected ? "rgba(6, 182, 212, 0.28)" : isHovered ? "rgba(6, 182, 212, 0.2)" : "rgba(15, 23, 42, 0.65)";
      c.fill();
      c.strokeStyle = isSelected || isHovered ? "#22d3ee" : "rgba(148, 163, 184, 0.45)";
      c.lineWidth = 1.4;
      c.stroke();
      const arm = badgeR * 0.45;
      c.strokeStyle = isSelected || isHovered ? "#67e8f9" : "#94a3b8";
      c.lineWidth = 2;
      c.lineCap = "round";
      c.beginPath();
      c.moveTo(center.x - arm, center.y - 2);
      c.lineTo(center.x + arm, center.y - 2);
      c.moveTo(center.x, center.y - 2 - arm);
      c.lineTo(center.x, center.y - 2 + arm);
      c.stroke();
      const fontSize = Math.max(9, Math.min(12, Math.round(u * 0.15)));
      c.font = `700 ${fontSize}px "Chakra Petch", sans-serif`;
      c.textAlign = "center";
      c.textBaseline = "top";
      c.fillStyle = isSelected || isHovered ? "#e2e8f0" : "#94a3b8";
      c.fillText(
        isSelected || isHovered ? `BUILD #${plot.index + 1}` : `#${plot.index + 1}`,
        Math.round(center.x),
        Math.round(center.y + badgeR + 1)
      );
      c.restore();
    }
    function drawArchitecturalPlaceholder(c, def, px, py, liftY, isActive) {
      const { u } = transform;
      const pad = 0.12;
      const x0 = px + pad;
      const y0 = py + pad;
      const bw = 1 - pad * 2;
      const bh = 1 - pad * 2;
      drawIsoDiamond(c, px + 0.03, py + 0.03, 0.94, 0.94);
      c.fillStyle = "#1e293b";
      c.fill();
      c.strokeStyle = "rgba(148, 163, 184, 0.32)";
      c.lineWidth = 1;
      c.stroke();
      const heightScale = def.category === "Research" ? 0.68 : def.category === "Sales" ? 0.5 : def.category === "Recreation" ? 0.24 : def.category === "Other" ? 0.74 : 0.58;
      const wallH = u * heightScale;
      const pN = toScreen(x0, y0);
      const pE = toScreen(x0 + bw, y0);
      const pS = toScreen(x0 + bw, y0 + bh);
      const pW = toScreen(x0, y0 + bh);
      c.save();
      c.translate(0, liftY);
      c.beginPath();
      c.moveTo(pW.x, pW.y);
      c.lineTo(pS.x, pS.y);
      c.lineTo(pS.x, pS.y - wallH);
      c.lineTo(pW.x, pW.y - wallH);
      c.closePath();
      c.fillStyle = shadeHex(def.color, 0.55);
      c.fill();
      c.strokeStyle = "rgba(15, 23, 42, 0.6)";
      c.lineWidth = 1;
      c.stroke();
      c.beginPath();
      c.moveTo(pS.x, pS.y);
      c.lineTo(pE.x, pE.y);
      c.lineTo(pE.x, pE.y - wallH);
      c.lineTo(pS.x, pS.y - wallH);
      c.closePath();
      c.fillStyle = shadeHex(def.color, 0.36);
      c.fill();
      c.strokeStyle = "rgba(15, 23, 42, 0.6)";
      c.stroke();
      const bandY = wallH * 0.42;
      c.strokeStyle = isActive ? "rgba(254, 240, 138, 0.7)" : "rgba(226, 232, 240, 0.28)";
      c.lineWidth = Math.max(1.5, u * 0.04);
      c.beginPath();
      c.moveTo(pW.x + (pS.x - pW.x) * 0.18, pW.y - bandY + (pS.y - pW.y) * 0.18);
      c.lineTo(pW.x + (pS.x - pW.x) * 0.82, pW.y - bandY + (pS.y - pW.y) * 0.82);
      c.moveTo(pS.x + (pE.x - pS.x) * 0.18, pS.y - bandY + (pE.y - pS.y) * 0.18);
      c.lineTo(pS.x + (pE.x - pS.x) * 0.82, pS.y - bandY + (pE.y - pS.y) * 0.82);
      c.stroke();
      c.beginPath();
      c.moveTo(pN.x, pN.y - wallH);
      c.lineTo(pE.x, pE.y - wallH);
      c.lineTo(pS.x, pS.y - wallH);
      c.lineTo(pW.x, pW.y - wallH);
      c.closePath();
      c.fillStyle = shadeHex(def.color, 0.88);
      c.fill();
      c.strokeStyle = "rgba(255, 255, 255, 0.38)";
      c.lineWidth = 1.2;
      c.stroke();
      const roofCenter = {
        x: (pN.x + pS.x) * 0.5,
        y: (pN.y + pS.y) * 0.5 - wallH
      };
      const fSize = Math.max(8, Math.min(11, Math.round(u * 0.14)));
      c.font = `700 ${fSize}px "Chakra Petch", sans-serif`;
      c.textAlign = "center";
      c.textBaseline = "middle";
      const tag = def.shortName;
      const tw = c.measureText(tag).width;
      const tagW = tw + 10;
      const tagH = fSize + 6;
      roundRect(c, roofCenter.x - tagW * 0.5, roofCenter.y - tagH * 0.5, tagW, tagH, 4);
      c.fillStyle = "rgba(7, 13, 26, 0.82)";
      c.fill();
      c.fillStyle = "#f8fafc";
      c.fillText(tag, Math.round(roofCenter.x), Math.round(roofCenter.y + 0.5));
      c.restore();
    }
    function drawBuildingPlot(c, plot, col, row, isSelected, isHovered, s) {
      const btype = plot.buildingType;
      if (!btype) return;
      const def = BUILDINGS[btype];
      if (!def) return;
      const px = col * STEP;
      const py = row * STEP;
      const { u } = transform;
      const isActive = Boolean(
        plot.production || plot.retail || def.category === "Research" && s.activeResearch
      );
      if (isSelected || isHovered) {
        c.save();
        drawIsoDiamond(c, px - 0.04, py - 0.04, 1.08, 1.08);
        if (isSelected) {
          const pulse = 0.65 + 0.35 * Math.sin(animTime * 4.5);
          c.fillStyle = `rgba(6, 182, 212, ${(0.22 * pulse).toFixed(3)})`;
          c.fill();
          c.strokeStyle = `rgba(34, 211, 238, ${pulse.toFixed(2)})`;
          c.lineWidth = 2.6;
          c.stroke();
        } else {
          c.fillStyle = "rgba(56, 189, 248, 0.14)";
          c.fill();
          c.strokeStyle = "rgba(56, 189, 248, 0.72)";
          c.lineWidth = 1.8;
          c.stroke();
        }
        c.restore();
      }
      drawIsoDiamond(c, px + 0.02, py + 0.02, 1, 1);
      c.fillStyle = "rgba(0, 0, 0, 0.32)";
      c.fill();
      const bottomCorner = toScreen(px + 1, py + 1);
      const diamondW = 2 * u;
      const drawW = Math.round(diamondW * (512 / 504) * 1.045);
      const drawH = drawW;
      const liftY = isHovered && !isSelected ? -2.5 : isSelected ? -3.5 : 0;
      const drawX = Math.round(bottomCorner.x - drawW * 0.5);
      const drawY = Math.round(bottomCorner.y - drawH * 0.986 + liftY);
      const img = def.hasTexture ? spriteCache[btype] : void 0;
      if (img && img.complete && img.naturalWidth > 0) {
        c.save();
        c.imageSmoothingEnabled = true;
        c.imageSmoothingQuality = "high";
        c.drawImage(img, drawX, drawY, drawW, drawH);
        c.restore();
      } else {
        drawArchitecturalPlaceholder(c, def, px, py, liftY, isActive);
      }
      if (isActive && def.hasTexture) {
        drawBuildingEffects(c, btype, drawX, drawY, drawW, drawH);
      }
      const lvAnchor = toScreen(px + 0.92, py + 0.65);
      const badgeFont = Math.max(9, Math.min(11, Math.round(u * 0.145)));
      const lvText = `Lv.${plot.level}`;
      c.save();
      c.font = `700 ${badgeFont}px "Space Mono", monospace`;
      const tw = c.measureText(lvText).width;
      const bw = Math.round(tw + 10);
      const bh = Math.round(badgeFont + 6);
      const bx = Math.round(lvAnchor.x - bw * 0.5);
      const by = Math.round(lvAnchor.y - bh * 0.5 + liftY);
      roundRect(c, bx, by, bw, bh, 4);
      c.fillStyle = "rgba(7, 13, 26, 0.92)";
      c.fill();
      c.strokeStyle = isSelected ? "#22d3ee" : def.color;
      c.lineWidth = 1.2;
      c.stroke();
      c.fillStyle = "#f1f5f9";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(lvText, bx + bw * 0.5, by + bh * 0.5 + 0.5);
      c.restore();
      if (plot.production || plot.retail) {
        const topCenter = toScreen(px + 0.5, py + 0.5);
        const pillY = Math.round(drawY + drawH * 0.22 + liftY);
        let pct = 0;
        let label = "";
        let barColor1 = "#06b6d4";
        let barColor2 = "#10b981";
        if (plot.production) {
          const ord = plot.production;
          pct = Math.min(
            1,
            (ord.batchesDone + ord.hoursElapsed / Math.max(0.01, ord.hoursPerBatch)) / Math.max(1, ord.batchesTotal)
          );
          const resName = RESOURCES[ord.outputId]?.name ?? ord.outputId;
          const words = resName.split(" ");
          const shortRes = words[words.length - 1];
          label = `${shortRes} ${Math.round(pct * 100)}%`;
        } else if (plot.retail) {
          const ret = plot.retail;
          const total = Math.max(1, ret.qtyRemaining + ret.qtySold);
          pct = Math.min(1, ret.qtySold / total);
          label = `Selling \xB7 ${ret.qtyRemaining}`;
          barColor1 = "#d97706";
          barColor2 = "#fbbf24";
        }
        const pFont = Math.max(9, Math.min(11, Math.round(u * 0.14)));
        c.save();
        c.font = `700 ${pFont}px "Chakra Petch", sans-serif`;
        const pillW = Math.round(Math.max(66, Math.min(118, c.measureText(label).width + 16)));
        const pillH = Math.round(pFont + 13);
        const pillX = Math.round(topCenter.x - pillW * 0.5);
        roundRect(c, pillX, pillY - pillH * 0.5, pillW, pillH, 6);
        c.fillStyle = "rgba(7, 13, 26, 0.9)";
        c.fill();
        c.strokeStyle = plot.retail ? "rgba(245, 158, 11, 0.65)" : "rgba(16, 185, 129, 0.65)";
        c.lineWidth = 1.1;
        c.stroke();
        c.fillStyle = "#f8fafc";
        c.textAlign = "center";
        c.textBaseline = "top";
        c.fillText(label, Math.round(topCenter.x), Math.round(pillY - pillH * 0.5 + 3));
        const barPad = 6;
        const barW = pillW - barPad * 2;
        const barH = 4;
        const barX = pillX + barPad;
        const barY = Math.round(pillY + pillH * 0.5 - barH - 3.5);
        roundRect(c, barX, barY, barW, barH, 2);
        c.fillStyle = "rgba(148, 163, 184, 0.22)";
        c.fill();
        const fillW = Math.max(3, barW * pct);
        const grad = c.createLinearGradient(barX, barY, barX + barW, barY);
        grad.addColorStop(0, barColor1);
        grad.addColorStop(1, barColor2);
        roundRect(c, barX, barY, fillW, barH, 2);
        c.fillStyle = grad;
        c.fill();
        c.restore();
      }
    }
    function drawBuildingEffects(c, btype, drawX, drawY, drawW, drawH) {
      c.save();
      switch (btype) {
        case "reservoir": {
          const bx = drawX + drawW * 0.51;
          const by = drawY + drawH * 0.72;
          const phase = animTime * 0.9 % 1;
          c.strokeStyle = `rgba(186, 230, 253, ${(0.55 * (1 - phase)).toFixed(3)})`;
          c.lineWidth = 1.4;
          c.beginPath();
          c.ellipse(bx, by, drawW * (0.04 + phase * 0.07), drawH * (0.02 + phase * 0.038), 0, 0, Math.PI * 2);
          c.stroke();
          break;
        }
        case "plantation": {
          const fx = drawX + drawW * 0.62;
          const fy = drawY + drawH * 0.41;
          const r = Math.max(3, drawW * 0.025);
          c.save();
          c.translate(fx, fy);
          c.rotate(animTime * 6.5);
          c.strokeStyle = "rgba(226, 232, 240, 0.75)";
          c.lineWidth = 1.4;
          c.beginPath();
          c.moveTo(-r, 0);
          c.lineTo(r, 0);
          c.moveTo(0, -r);
          c.lineTo(0, r);
          c.stroke();
          c.restore();
          const glow = 0.12 + 0.1 * Math.sin(animTime * 3.2);
          c.fillStyle = `rgba(110, 231, 183, ${glow.toFixed(3)})`;
          c.beginPath();
          c.ellipse(drawX + drawW * 0.44, drawY + drawH * 0.62, drawW * 0.14, drawH * 0.07, -0.45, 0, Math.PI * 2);
          c.fill();
          break;
        }
        case "grocery": {
          const pulse = 0.22 + 0.16 * Math.sin(animTime * 3.8);
          const gx = drawX + drawW * 0.5;
          const gy = drawY + drawH * 0.72;
          const grad = c.createRadialGradient(gx, gy, 2, gx, gy, drawW * 0.18);
          grad.addColorStop(0, `rgba(251, 191, 36, ${pulse.toFixed(3)})`);
          grad.addColorStop(1, "rgba(251, 191, 36, 0)");
          c.fillStyle = grad;
          c.beginPath();
          c.arc(gx, gy, drawW * 0.18, 0, Math.PI * 2);
          c.fill();
          break;
        }
        case "rd_lab": {
          const dx = drawX + drawW * 0.58;
          const dy = drawY + drawH * 0.45;
          const pulse = 0.2 + 0.14 * Math.sin(animTime * 3.4);
          const grad = c.createRadialGradient(dx, dy, 2, dx, dy, drawW * 0.14);
          grad.addColorStop(0, `rgba(167, 139, 250, ${pulse.toFixed(3)})`);
          grad.addColorStop(0.5, `rgba(34, 211, 238, ${(pulse * 0.7).toFixed(3)})`);
          grad.addColorStop(1, "rgba(34, 211, 238, 0)");
          c.fillStyle = grad;
          c.beginPath();
          c.arc(dx, dy, drawW * 0.14, 0, Math.PI * 2);
          c.fill();
          const ping = animTime * 0.7 % 1;
          const rx = drawX + drawW * 0.48;
          const ry = drawY + drawH * 0.27;
          c.strokeStyle = `rgba(103, 232, 249, ${(0.65 * (1 - ping)).toFixed(3)})`;
          c.lineWidth = 1.3;
          c.beginPath();
          c.arc(rx, ry, 3 + ping * drawW * 0.08, 0, Math.PI * 2);
          c.stroke();
          break;
        }
        case "farm": {
          const shimmer = 0.16 + 0.12 * Math.sin(animTime * 2.8);
          c.fillStyle = `rgba(253, 224, 71, ${shimmer.toFixed(3)})`;
          c.beginPath();
          c.ellipse(drawX + drawW * 0.3, drawY + drawH * 0.66, drawW * 0.1, drawH * 0.05, 0.45, 0, Math.PI * 2);
          c.fill();
          break;
        }
        case "mill": {
          const glow = 0.16 + 0.12 * Math.sin(animTime * 4.2);
          c.fillStyle = `rgba(251, 146, 60, ${glow.toFixed(3)})`;
          c.beginPath();
          c.arc(drawX + drawW * 0.7, drawY + drawH * 0.68, drawW * 0.08, 0, Math.PI * 2);
          c.fill();
          break;
        }
      }
      c.restore();
    }
    function updateAndDrawParticles(c, dt, s) {
      const speedMult = s.speed === 0 ? 0 : Math.min(2, 0.7 + s.speed * 0.35);
      if (speedMult > 0 && puffs.length < 36) {
        for (const plot of s.plots) {
          if (!plot.buildingType) continue;
          const active = Boolean(plot.production || plot.retail);
          if (!active) continue;
          const chance = plot.buildingType === "mill" ? 0.12 : 0.045;
          if (Math.random() < chance * speedMult) {
            if (plot.buildingType === "mill") {
              puffs.push({
                plotIndex: plot.index,
                xOff: Math.random() < 0.5 ? 0.51 : 0.56,
                yOff: 0.22,
                age: 0,
                maxAge: 2.2 + Math.random() * 1.1,
                radius: 3.5 + Math.random() * 2.5,
                driftX: 6 + Math.random() * 7,
                speedY: 14 + Math.random() * 8,
                color: "rgba(226, 232, 240, 0.42)"
              });
            } else if (plot.buildingType === "reservoir") {
              puffs.push({
                plotIndex: plot.index,
                xOff: 0.32 + Math.random() * 0.14,
                yOff: 0.36,
                age: 0,
                maxAge: 1.8,
                radius: 2.8,
                driftX: 3,
                speedY: 10,
                color: "rgba(186, 230, 253, 0.35)"
              });
            } else if (plot.retail) {
              puffs.push({
                plotIndex: plot.index,
                xOff: 0.45 + Math.random() * 0.14,
                yOff: 0.64,
                age: 0,
                maxAge: 1.5,
                radius: 2.4,
                driftX: (Math.random() - 0.5) * 8,
                speedY: 16,
                color: "rgba(251, 191, 36, 0.65)"
              });
            }
          }
        }
      }
      const { u } = transform;
      const diamondW = 2 * u;
      const drawW = diamondW * (512 / 504) * 1.045;
      const drawH = drawW;
      for (let i = puffs.length - 1; i >= 0; i--) {
        const p = puffs[i];
        p.age += dt * (speedMult || 0.25);
        if (p.age >= p.maxAge) {
          puffs.splice(i, 1);
          continue;
        }
        const col = p.plotIndex % COLS;
        const row = Math.floor(p.plotIndex / COLS);
        const bottomCorner = toScreen(col * STEP + 1, row * STEP + 1);
        const drawX = bottomCorner.x - drawW * 0.5;
        const drawY = bottomCorner.y - drawH * 0.986;
        const prog = p.age / p.maxAge;
        const x = drawX + drawW * p.xOff + p.driftX * prog * (u / 65);
        const y = drawY + drawH * p.yOff - p.speedY * prog * (u / 65);
        const r = p.radius * (0.7 + prog * 1.1) * (u / 72);
        c.save();
        c.globalAlpha = Math.sin(prog * Math.PI);
        c.fillStyle = p.color;
        c.beginPath();
        c.arc(x, y, Math.max(1.5, r), 0, Math.PI * 2);
        c.fill();
        c.restore();
      }
    }
    function drawTreeCluster(c, gx, gy, scale) {
      const img = spriteCache.tree_cluster;
      if (!img || !img.complete || img.naturalWidth === 0) return;
      const pos = toScreen(gx, gy);
      const size = Math.round(transform.u * 1.12 * scale);
      c.save();
      c.imageSmoothingEnabled = true;
      c.imageSmoothingQuality = "high";
      c.drawImage(img, Math.round(pos.x - size * 0.5), Math.round(pos.y - size * 0.82), size, size);
      c.restore();
    }
    function drawHoverTooltip(c, s) {
      const idx = hoveredPlot;
      if (idx === null) return;
      const plot = s.plots[idx];
      if (!plot) return;
      const col = idx % COLS;
      const row = Math.floor(idx / COLS);
      const anchor = toScreen(col * STEP + 0.5, row * STEP);
      const text = plot.buildingType ? `${BUILDINGS[plot.buildingType]?.name ?? plot.buildingType} \xB7 Lv.${plot.level}` : `Plot #${idx + 1} \xB7 Click to Construct`;
      c.save();
      c.font = '700 12px "Chakra Petch", sans-serif';
      const tw = c.measureText(text).width;
      const padX = 10;
      const boxW = Math.round(tw + padX * 2);
      const boxH = 24;
      const bx = Math.round(Math.max(8, Math.min(transform.width - boxW - 8, anchor.x - boxW * 0.5)));
      const by = Math.round(Math.max(8, anchor.y - (plot.buildingType ? transform.u * 0.92 : 34)));
      roundRect(c, bx, by, boxW, boxH, 6);
      c.fillStyle = "rgba(7, 13, 26, 0.94)";
      c.fill();
      c.strokeStyle = "rgba(34, 211, 238, 0.75)";
      c.lineWidth = 1.2;
      c.stroke();
      c.fillStyle = "#f8fafc";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(text, bx + boxW * 0.5, by + boxH * 0.5 + 0.5);
      c.restore();
    }
    function drawFrame(now) {
      const dt = lastTs ? Math.min(0.08, Math.max(0, (now - lastTs) / 1e3)) : 0.016;
      lastTs = now;
      animTime += dt;
      if (canvas && ctx && currentState) {
        const scaleX = canvas.width / Math.max(1, cssWidth);
        const scaleY = canvas.height / Math.max(1, cssHeight);
        ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
        if (currentState.speed > 0) {
          const vanSpeedMult = 0.65 + currentState.speed * 0.35;
          for (const v of vans) {
            v.t += dt * v.speed * vanSpeedMult;
          }
        }
        drawCampusGround(ctx);
        drawDeliveryVans(ctx);
        const items = [];
        for (let i = 0; i < currentState.plots.length; i++) {
          const col = i % COLS;
          const row = Math.floor(i / COLS);
          items.push({
            kind: "plot",
            depth: col * STEP + 0.5 + row * STEP + 0.5,
            col,
            row,
            plot: currentState.plots[i]
          });
        }
        for (const tree of TREE_POSITIONS) {
          items.push({
            kind: "tree",
            depth: tree.gx + tree.gy,
            gx: tree.gx,
            gy: tree.gy,
            scale: tree.scale
          });
        }
        items.sort((a, b) => a.depth - b.depth);
        for (const item of items) {
          if (item.kind === "tree") {
            drawTreeCluster(ctx, item.gx, item.gy, item.scale);
          } else {
            const isSelected = item.plot.index === currentState.selectedPlot;
            const isHovered = item.plot.index === hoveredPlot;
            if (item.plot.buildingType) {
              drawBuildingPlot(ctx, item.plot, item.col, item.row, isSelected, isHovered, currentState);
            } else {
              drawEmptyPlot(ctx, item.plot, item.col, item.row, isSelected, isHovered);
            }
          }
        }
        updateAndDrawParticles(ctx, dt, currentState);
        drawHoverTooltip(ctx, currentState);
      }
      rafId = requestAnimationFrame(drawFrame);
    }
    function getPointerCoords(e) {
      if (!canvas) return { x: 0, y: 0 };
      const rect = canvas.getBoundingClientRect();
      return {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top
      };
    }
    const onPointerMove = (e) => {
      const { x, y } = getPointerCoords(e);
      if (isDragging) {
        const dx = x - dragStartX;
        const dy = y - dragStartY;
        if (Math.hypot(dx, dy) > 5) {
          dragMoved = true;
        }
        if (dragMoved && zoom > 1.01) {
          panX = dragOriginPanX + dx;
          panY = dragOriginPanY + dy;
          clampPan();
          transform = computeTransform(cssWidth, cssHeight);
          if (canvas) canvas.style.cursor = "grabbing";
          return;
        }
      }
      const hit = hitTestPlot(x, y);
      hoveredPlot = hit;
      if (canvas) {
        canvas.style.cursor = hit !== null ? "pointer" : zoom > 1.01 ? "grab" : "default";
      }
    };
    const onPointerLeave = () => {
      isDragging = false;
      hoveredPlot = null;
      if (canvas) canvas.style.cursor = "default";
    };
    const onPointerDown = (e) => {
      const { x, y } = getPointerCoords(e);
      isDragging = true;
      dragMoved = false;
      dragStartX = x;
      dragStartY = y;
      dragOriginPanX = panX;
      dragOriginPanY = panY;
    };
    const onPointerUp = (e) => {
      const wasDrag = dragMoved && zoom > 1.01;
      isDragging = false;
      dragMoved = false;
      if (wasDrag) return;
      const { x, y } = getPointerCoords(e);
      const hit = hitTestPlot(x, y);
      if (hit !== null) {
        hoveredPlot = hit;
        onSelectPlot(hit);
      }
    };
    const onWheel = (e) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.16 : -0.16;
      zoom = Math.max(0.85, Math.min(2.2, zoom + delta));
      clampPan();
      transform = computeTransform(cssWidth, cssHeight);
    };
    return {
      mount(el) {
        if (canvas === el) return;
        this.unmount();
        canvas = el;
        ctx = el.getContext("2d");
        resizeCanvas();
        el.addEventListener("pointermove", onPointerMove);
        el.addEventListener("pointerleave", onPointerLeave);
        el.addEventListener("pointerdown", onPointerDown);
        el.addEventListener("pointerup", onPointerUp);
        el.addEventListener("wheel", onWheel, { passive: false });
        if (typeof ResizeObserver !== "undefined") {
          resizeObserver = new ResizeObserver(() => resizeCanvas());
          resizeObserver.observe(el);
        }
        window.addEventListener("resize", resizeCanvas);
        lastTs = 0;
        rafId = requestAnimationFrame(drawFrame);
      },
      unmount() {
        if (rafId) cancelAnimationFrame(rafId);
        rafId = 0;
        if (canvas) {
          canvas.removeEventListener("pointermove", onPointerMove);
          canvas.removeEventListener("pointerleave", onPointerLeave);
          canvas.removeEventListener("pointerdown", onPointerDown);
          canvas.removeEventListener("pointerup", onPointerUp);
          canvas.removeEventListener("wheel", onWheel);
        }
        if (resizeObserver) {
          resizeObserver.disconnect();
          resizeObserver = null;
        }
        window.removeEventListener("resize", resizeCanvas);
        canvas = null;
        ctx = null;
        hoveredPlot = null;
        isDragging = false;
      },
      updateState(state2) {
        currentState = state2;
      },
      zoomBy(delta) {
        zoom = Math.max(0.85, Math.min(2.2, zoom + delta));
        clampPan();
        transform = computeTransform(cssWidth, cssHeight);
      },
      resetView() {
        zoom = 1;
        panX = 0;
        panY = 0;
        transform = computeTransform(cssWidth, cssHeight);
      }
    };
  }
  function roundRect(c, x, y, w, h, r) {
    const rad = Math.min(r, w * 0.5, h * 0.5);
    c.beginPath();
    c.moveTo(x + rad, y);
    c.arcTo(x + w, y, x + w, y + h, rad);
    c.arcTo(x + w, y + h, x, y + h, rad);
    c.arcTo(x, y + h, x, y, rad);
    c.arcTo(x, y, x + w, y, rad);
    c.closePath();
  }

  // src/main.ts
  var SAVE_KEY = "apex_supply_tycoon_v1";
  var state = createInitialState();
  var hasSavedRun = false;
  var draft = createInitialDraft();
  var toasts = [];
  var toastSeq = 1;
  var uiDirty = true;
  var lastUiRender = 0;
  var bgCanvas = document.getElementById("bg-canvas");
  var titleScreen = document.getElementById("title-screen");
  var appEl = document.getElementById("app");
  var btnStart = document.getElementById("btn-start");
  var btnContinue = document.getElementById("btn-continue");
  var topbarEl = document.getElementById("topbar");
  var navbarEl = document.getElementById("navbar");
  var onboardingEl = document.getElementById("onboarding");
  var workspaceEl = document.getElementById("workspace");
  var toastStackEl = document.getElementById("toast-stack");
  var campusMap = createCampusMapController((plotIndex) => {
    if (state.screen !== "playing") return;
    unlockAndStartBgm();
    state.selectedPlot = plotIndex;
    playSfx("click");
    uiDirty = true;
    renderAll(true);
    syncWindowGame();
  });
  function pushToast(text, tone = "info") {
    toasts.push({ id: toastSeq++, text, tone, ttl: 4.5 });
    if (toasts.length > 4) toasts.shift();
    renderToasts();
  }
  function renderToasts() {
    toastStackEl.innerHTML = toasts.map((t) => `<div class="toast ${t.tone}">${t.text}</div>`).join("");
  }
  var simCallbacks = {
    onToast: (text, tone) => pushToast(text, tone),
    onSfx: (sfx) => playSfx(sfx)
  };
  function syncWindowGame() {
    const compVal = getCompanyValue(state);
    const netWorth = getNetWorth(state);
    window.game = {
      state: {
        screen: state.screen,
        score: Math.round(netWorth),
        lives: 1,
        cash: Math.round(state.cash),
        companyValue: compVal,
        netWorth,
        day: state.day,
        hour: Math.round(state.hour * 10) / 10,
        speed: state.speed,
        tab: state.selectedTab,
        player: { x: state.selectedPlot, y: 0 }
      },
      sim(seconds) {
        const steps = Math.max(1, Math.ceil(seconds / 0.25));
        const dt = seconds / steps;
        for (let i = 0; i < steps; i++) {
          stepSimulation(state, dt);
        }
        uiDirty = true;
        renderAll(true);
        syncWindowGame();
      },
      pause() {
        state.speed = 0;
        uiDirty = true;
        renderAll(true);
      },
      resume() {
        if (state.speed === 0) state.speed = 1;
        uiDirty = true;
        renderAll(true);
      },
      selectTab(tab) {
        state.selectedTab = tab;
        uiDirty = true;
        renderAll(true);
      }
    };
  }
  function isUserEditingInput() {
    const active = document.activeElement;
    if (!active) return false;
    return workspaceEl.contains(active) && (active.tagName === "INPUT" || active.tagName === "SELECT" || active.tagName === "TEXTAREA");
  }
  function renderAll(forceWorkspace = false) {
    if (state.screen !== "playing") return;
    renderTopbar(topbarEl, state, isMuted());
    renderNavbar(navbarEl, state);
    renderOnboarding(onboardingEl, state);
    if (forceWorkspace || !isUserEditingInput()) {
      renderWorkspace(workspaceEl, state, draft);
    }
    if (state.selectedTab === "map") {
      const campusCanvas = workspaceEl.querySelector("#campus-canvas");
      if (campusCanvas) {
        campusMap.mount(campusCanvas);
        campusMap.updateState(state);
      }
    } else {
      campusMap.unmount();
    }
    uiDirty = false;
  }
  function enterGame(resumeExisting) {
    unlockAndStartBgm();
    playSfx("click");
    if (!resumeExisting) {
      state = createInitialState();
    }
    state.screen = "playing";
    resetRenderCaches();
    titleScreen.classList.add("hidden");
    appEl.classList.remove("hidden");
    uiDirty = true;
    renderAll(true);
    syncWindowGame();
    void saveState(SAVE_KEY, state);
  }
  btnStart.addEventListener("click", () => enterGame(false));
  btnContinue.addEventListener("click", () => enterGame(true));
  document.addEventListener("click", (e) => {
    const target = e.target?.closest("[data-action]");
    if (!target) return;
    if (state.screen !== "playing") return;
    unlockAndStartBgm();
    const action = target.dataset.action;
    switch (action) {
      case "set-speed": {
        const sp = Number(target.dataset.speed);
        state.speed = sp;
        playSfx("click");
        break;
      }
      case "toggle-mute": {
        toggleMute();
        break;
      }
      case "toggle-guide": {
        state.onboarding.dismissed = !state.onboarding.dismissed;
        playSfx("click");
        break;
      }
      case "dismiss-guide": {
        state.onboarding.dismissed = true;
        playSfx("click");
        break;
      }
      case "select-tab": {
        const tab = target.dataset.tab;
        state.selectedTab = tab;
        playSfx("click");
        break;
      }
      case "select-plot": {
        state.selectedPlot = Number(target.dataset.plot);
        playSfx("click");
        break;
      }
      case "construct": {
        const plot = Number(target.dataset.plot);
        const btype = target.dataset.btype;
        if (constructBuilding(state, plot, btype, simCallbacks)) {
          void saveState(SAVE_KEY, state);
        }
        break;
      }
      case "upgrade": {
        const plot = Number(target.dataset.plot);
        if (upgradeBuilding(state, plot, simCallbacks)) {
          void saveState(SAVE_KEY, state);
        }
        break;
      }
      case "demolish": {
        const plot = Number(target.dataset.plot);
        demolishBuilding(state, plot, simCallbacks);
        void saveState(SAVE_KEY, state);
        break;
      }
      case "start-prod": {
        const plot = Number(target.dataset.plot);
        const recipe = target.dataset.recipe ?? "";
        const q = Number(target.dataset.quality ?? 0);
        startProduction(state, plot, recipe, draft.prodBatches, q, simCallbacks);
        break;
      }
      case "start-retail": {
        const plot = Number(target.dataset.plot);
        const [itemId, qStr] = draft.retailItemKey.split(":");
        startRetail(state, plot, itemId, Number(qStr || 0), draft.retailQty, draft.retailPrice, simCallbacks);
        break;
      }
      case "cancel-retail": {
        const plot = Number(target.dataset.plot);
        cancelRetail(state, plot, simCallbacks);
        break;
      }
      case "quick-sell-spot": {
        const item = target.dataset.item;
        const q = Number(target.dataset.quality ?? 0);
        const qty = Number(target.dataset.qty ?? 1);
        marketSell(state, item, q, qty, simCallbacks);
        break;
      }
      case "quick-b2b": {
        const item = target.dataset.item;
        const q = Number(target.dataset.quality ?? 0);
        const qty = Number(target.dataset.qty ?? 1);
        draft.contractDirection = "buy_from_player";
        draft.contractItem = item;
        draft.contractQuality = q;
        draft.contractQty = qty;
        draft.contractPrice = Math.round(getSpotPrice(state, item, q) * 1.04 * 100) / 100;
        state.selectedTab = "contracts";
        playSfx("click");
        break;
      }
      case "build-cat": {
        draft.buildCategory = target.dataset.cat ?? "All";
        playSfx("click");
        break;
      }
      case "rd-cat": {
        draft.rdCategory = target.dataset.cat ?? "all";
        playSfx("click");
        break;
      }
      case "campus-zoom-in": {
        campusMap.zoomBy(0.22);
        playSfx("click");
        return;
      }
      case "campus-zoom-out": {
        campusMap.zoomBy(-0.22);
        playSfx("click");
        return;
      }
      case "campus-zoom-reset": {
        campusMap.resetView();
        playSfx("click");
        return;
      }
      case "market-cat": {
        draft.marketCategory = target.dataset.cat ?? "all";
        playSfx("click");
        break;
      }
      case "select-market-item": {
        state.selectedMarketItem = target.dataset.item;
        playSfx("click");
        break;
      }
      case "market-buy": {
        marketBuy(state, state.selectedMarketItem, state.selectedMarketQuality, draft.marketQty, simCallbacks);
        break;
      }
      case "market-sell": {
        marketSell(state, state.selectedMarketItem, state.selectedMarketQuality, draft.marketQty, simCallbacks);
        break;
      }
      case "accept-contract": {
        const id = target.dataset.id ?? "";
        acceptIncomingContract(state, id, simCallbacks);
        break;
      }
      case "decline-contract": {
        const id = target.dataset.id ?? "";
        declineContract(state, id, simCallbacks);
        break;
      }
      case "send-contract": {
        sendOutgoingContract(
          state,
          draft.contractPartner,
          draft.contractDirection,
          draft.contractItem,
          draft.contractQuality,
          draft.contractQty,
          draft.contractPrice,
          simCallbacks
        );
        break;
      }
      case "start-research": {
        const item = target.dataset.item;
        startQualityResearch(state, item, simCallbacks);
        break;
      }
      case "hire-exec": {
        const id = target.dataset.id ?? "";
        hireExecutive(state, id, simCallbacks);
        break;
      }
      case "dismiss-exec": {
        const role = target.dataset.role;
        dismissExecutive(state, role, simCallbacks);
        break;
      }
      case "refresh-candidates": {
        refreshCandidates(state, simCallbacks);
        break;
      }
    }
    uiDirty = true;
    renderAll(true);
    syncWindowGame();
  });
  document.addEventListener("change", (e) => {
    const el = e.target;
    if (!el) return;
    if (el.dataset.action === "select-market-quality") {
      state.selectedMarketQuality = Number(el.value);
      renderAll(true);
      return;
    }
    const key = el.dataset.draft;
    if (!key) return;
    switch (key) {
      case "prodBatches":
        draft.prodBatches = Math.max(1, Math.min(20, Number(el.value) || 1));
        break;
      case "prodQuality":
        draft.prodQuality = Number(el.value) || 0;
        break;
      case "retailItemKey": {
        draft.retailItemKey = el.value;
        const [itemId, qStr] = el.value.split(":");
        draft.retailPrice = Math.round(getSpotPrice(state, itemId, Number(qStr || 0)) * 1.18 * 100) / 100;
        break;
      }
      case "retailQty":
        draft.retailQty = Math.max(1, Number(el.value) || 1);
        break;
      case "retailPrice":
        draft.retailPrice = Math.max(0.1, Number(el.value) || 1);
        break;
      case "marketQty":
        draft.marketQty = Math.max(1, Number(el.value) || 1);
        break;
      case "contractPartner":
        draft.contractPartner = el.value;
        break;
      case "contractDirection":
        draft.contractDirection = el.value;
        break;
      case "contractItem": {
        draft.contractItem = el.value;
        draft.contractPrice = Math.round(getSpotPrice(state, draft.contractItem, draft.contractQuality) * 1.04 * 100) / 100;
        break;
      }
      case "contractQuality": {
        draft.contractQuality = Number(el.value) || 0;
        draft.contractPrice = Math.round(getSpotPrice(state, draft.contractItem, draft.contractQuality) * 1.04 * 100) / 100;
        break;
      }
      case "contractQty":
        draft.contractQty = Math.max(1, Number(el.value) || 1);
        break;
      case "contractPrice":
        draft.contractPrice = Math.max(0.05, Number(el.value) || 0.05);
        break;
    }
    renderAll(true);
  });
  document.addEventListener("input", (e) => {
    const el = e.target;
    if (!el) return;
    const key = el.dataset.draft;
    if (el.type === "range" && key === "retailPrice") {
      draft.retailPrice = Math.max(0.1, Number(el.value) || 1);
      renderAll(true);
      return;
    }
    if (key === "buildSearch" || key === "marketSearch" || key === "rdSearch") {
      const selStart = el.selectionStart ?? el.value.length;
      draft[key] = el.value;
      renderAll(true);
      const restored = workspaceEl.querySelector(`input[data-draft="${key}"]`);
      if (restored) {
        restored.focus();
        restored.setSelectionRange(selStart, selStart);
      }
    }
  });
  window.addEventListener("keydown", (e) => {
    if (state.screen !== "playing" || isUserEditingInput()) return;
    if (e.code === "Space") {
      e.preventDefault();
      state.speed = state.speed === 0 ? 1 : 0;
      uiDirty = true;
      renderAll(true);
    } else if (e.key === "1") {
      state.speed = 1;
      renderAll(true);
    } else if (e.key === "2") {
      state.speed = 2;
      renderAll(true);
    } else if (e.key === "3") {
      state.speed = 4;
      renderAll(true);
    }
  });
  async function boot() {
    startBackgroundCanvas(bgCanvas);
    preloadCampusAssets();
    void initAudioAssets();
    const saved = await loadState(SAVE_KEY, null);
    if (saved && saved.schemaVersion === 1 && Number.isFinite(saved.cash)) {
      state = hydrateState(saved);
      hasSavedRun = true;
      btnContinue.style.display = "inline-flex";
    }
    registerAutoSave(() => state.screen === "playing" ? state : null, {
      intervalMs: 12e3,
      key: SAVE_KEY
    });
    syncWindowGame();
    let lastTs = performance.now();
    const loop = (now) => {
      const dt = Math.min(0.1, Math.max(0, (now - lastTs) / 1e3));
      lastTs = now;
      if (state.screen === "playing") {
        stepSimulation(state, dt, simCallbacks);
      }
      if (toasts.length > 0) {
        let changed = false;
        for (const t of toasts) {
          t.ttl -= dt;
          if (t.ttl <= 0) changed = true;
        }
        if (changed) {
          toasts = toasts.filter((t) => t.ttl > 0);
          renderToasts();
        }
      }
      if (state.screen === "playing" && (uiDirty || now - lastUiRender >= 400)) {
        lastUiRender = now;
        renderAll(false);
        syncWindowGame();
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
  void boot();
})();
//# sourceMappingURL=data:application/json;base64,ewogICJ2ZXJzaW9uIjogMywKICAic291cmNlcyI6IFsiLi4vLi4vb3B0L3BpbGxvd2ZvcnQvd2ViLWtpdC9wbGF0Zm9ybS50cyIsICIuLi8uLi9vcHQvcGlsbG93Zm9ydC93ZWIta2l0L2F1ZGlvLnRzIiwgIi4uL3NyYy9hdWRpby50cyIsICIuLi9zcmMvY2FudmFzQmcudHMiLCAiLi4vc3JjL2RhdGEvaW5kdXN0cnlEYXRhLnRzIiwgIi4uL3NyYy9kYXRhL2NhdGFsb2cudHMiLCAiLi4vc3JjL3NpbS9lbmdpbmUudHMiLCAiLi4vc3JjL2ljb25zLnRzIiwgIi4uL3NyYy91aS9yZW5kZXIudHMiLCAiLi4vc3JjL3VpL2NhbXB1c01hcC50cyIsICIuLi9zcmMvbWFpbi50cyJdLAogICJzb3VyY2VzQ29udGVudCI6IFsiLyoqXG4gKiBAZmlsZW92ZXJ2aWV3IFBsYXRmb3JtIHN0b3JhZ2UsIGF1dG8tc2F2ZSwgYW5kIHRvdWNoLWdhbWVwYWQgaGVscGVycyBmb3JcbiAqIFBpbGxvd2ZvcnQgV2ViIGdhbWVzLlxuICpcbiAqIFdyYXBzIGB3aW5kb3cucGlsbG93Zm9ydD8uc3RvcmFnZWAgKHdpdGggYSBzYWZlIGBsb2NhbFN0b3JhZ2VgIGZhbGxiYWNrIGZvclxuICogbG9jYWwgcGxheXRlc3RzIGFuZCBzdGFuZGFsb25lIHByZXZpZXdzKSBhbmQgYHdpbmRvdy5waWxsb3dmb3J0Py5nYW1lcGFkYFxuICogc28gZ2FtZXMgZG8gbm90IG5lZWQgdG8gcmUtaW1wbGVtZW50IHBlcnNpc3RlbmNlIHBsdW1iaW5nIG9yIHJlYWQgU0RLIGAuZC50c2BcbiAqIGZpbGVzIG9uIGV2ZXJ5IGJ1aWxkLlxuICovXG5cbi8qKiBBIHRvdWNoLWdhbWVwYWQgYnV0dG9uIHNwZWMgbWF0Y2hpbmcgYHBpbGxvd2ZvcnQvZ2FtZXBhZC5kLnRzYC4gKi9cbmV4cG9ydCB0eXBlIEdhbWVwYWRCdXR0b24gPSB0cnVlIHwgc3RyaW5nIHwge2xhYmVsOiBzdHJpbmc7IGtleTogc3RyaW5nfTtcblxuLyoqIFRvdWNoLWdhbWVwYWQgY29udHJvbCBsYXlvdXQgbWF0Y2hpbmcgYHBpbGxvd2ZvcnQvZ2FtZXBhZC5kLnRzYC4gKi9cbmV4cG9ydCBpbnRlcmZhY2UgR2FtZXBhZENvbnRyb2xzIHtcbiAgZHBhZD86IHRydWUgfCAnYXJyb3dzJyB8ICd3YXNkJztcbiAgYT86IEdhbWVwYWRCdXR0b247XG4gIGI/OiBHYW1lcGFkQnV0dG9uO1xuICB4PzogR2FtZXBhZEJ1dHRvbjtcbiAgeT86IEdhbWVwYWRCdXR0b247XG4gIGxvb2s/OiAoZHg6IG51bWJlciwgZHk6IG51bWJlcikgPT4gdm9pZDtcbiAgem9vbT86IHRydWU7XG59XG5cbi8qKiBPcHRpb25zIGZvciByZWdpc3RlckF1dG9TYXZlKCksIG1hdGNoaW5nIGBwaWxsb3dmb3J0L3N0b3JhZ2UuZC50c2AuICovXG5leHBvcnQgaW50ZXJmYWNlIEF1dG9TYXZlT3B0aW9ucyB7XG4gIC8qKiBQZXJpb2RpYyBzYXZlIGludGVydmFsIGluIG1zIChkZWZhdWx0IDEwMDAwLCBtaW4gMTAwMDsgMCBkaXNhYmxlcykuICovXG4gIGludGVydmFsTXM/OiBudW1iZXI7XG4gIC8qKiBXaGVuIHNldCwgcGVyc2lzdHMgdGhlIGNhbGxiYWNrJ3MgcmV0dXJuIHZhbHVlIHVuZGVyIHRoaXMgc2luZ2xlIGtleS4gKi9cbiAga2V5Pzogc3RyaW5nO1xufVxuXG4vKiogQ2FsbGJhY2sgcGFzc2VkIHRvIHJlZ2lzdGVyQXV0b1NhdmUoKS4gKi9cbmV4cG9ydCB0eXBlIEF1dG9TYXZlQ2FsbGJhY2sgPSAoXG4gIHJlYXNvbjogc3RyaW5nLFxuKSA9PlxuICB8IFJlY29yZDxzdHJpbmcsIHVua25vd24+XG4gIHwgdW5rbm93blxuICB8IHZvaWRcbiAgfCBQcm9taXNlPFJlY29yZDxzdHJpbmcsIHVua25vd24+IHwgdW5rbm93biB8IHZvaWQ+O1xuXG5pbnRlcmZhY2UgUGlsbG93Zm9ydFN0b3JhZ2Uge1xuICBnZXQ8VCA9IHVua25vd24+KGtleTogc3RyaW5nLCBkZWZhdWx0VmFsdWU/OiBUKTogUHJvbWlzZTxUIHwgbnVsbD47XG4gIHNldDxUPihrZXk6IHN0cmluZywgdmFsdWU6IFQpOiBQcm9taXNlPFQ+O1xuICBkZWxldGUoa2V5OiBzdHJpbmcpOiBQcm9taXNlPHZvaWQ+O1xuICBvbkF1dG9TYXZlKGNhbGxiYWNrOiBBdXRvU2F2ZUNhbGxiYWNrLCBvcHRpb25zPzogQXV0b1NhdmVPcHRpb25zKTogKCkgPT4gdm9pZDtcbn1cblxuaW50ZXJmYWNlIFBpbGxvd2ZvcnRHbG9iYWwge1xuICBzdG9yYWdlPzogUGlsbG93Zm9ydFN0b3JhZ2U7XG4gIGdhbWVwYWQ/OiB7XG4gICAgc2V0Q29udHJvbHMoY29udHJvbHM6IEdhbWVwYWRDb250cm9scyB8IG51bGwpOiB2b2lkO1xuICB9O1xufVxuXG4vKipcbiAqIE1heCB0aW1lIChtcykgdG8gd2FpdCBmb3IgdGhlIHBhcmVudC1mcmFtZSBzdG9yYWdlIGJyaWRnZSBiZWZvcmUgZmFsbGluZyBiYWNrXG4gKiB0byBgbG9jYWxTdG9yYWdlYC4gUHJldmVudHMgMTVzIGZyZWV6ZXMgd2hlbiBhIGdhbWUgaXMgZW1iZWRkZWQgaW4gYW4gaWZyYW1lXG4gKiB3aXRob3V0IFBpbGxvd2ZvcnQncyBzdG9yYWdlIGhvc3QgKGUuZy4gWmlwbGluZSBTeFMgb3IgQ3Jvd2RQaXgpLlxuICovXG5jb25zdCBIT1NUX1NUT1JBR0VfVElNRU9VVF9NUyA9IDIwMDA7XG5cbi8qKiBTdG9yYWdlIGluc3RhbmNlcyB0aGF0IHRpbWVkIG91dCB3aXRoIG5vIGhvc3QgcmVzcG9uZGVyIChjaXJjdWl0IGJyZWFrZXIpLiAqL1xuY29uc3QgdGltZWRPdXRTdG9yYWdlcyA9IG5ldyBXZWFrU2V0PFBpbGxvd2ZvcnRTdG9yYWdlPigpO1xuXG5mdW5jdGlvbiBnZXRQaWxsb3dmb3J0KCk6IFBpbGxvd2ZvcnRHbG9iYWwgfCB1bmRlZmluZWQge1xuICByZXR1cm4gKGdsb2JhbFRoaXMgYXMge3BpbGxvd2ZvcnQ/OiBQaWxsb3dmb3J0R2xvYmFsfSkucGlsbG93Zm9ydDtcbn1cblxuZnVuY3Rpb24gY2FsbEhvc3RTdG9yYWdlPFQ+KFxuICBzdG9yYWdlOiBQaWxsb3dmb3J0U3RvcmFnZSxcbiAgZm46ICgpID0+IFByb21pc2U8VD4sXG4pOiBQcm9taXNlPFQ+IHtcbiAgaWYgKHRpbWVkT3V0U3RvcmFnZXMuaGFzKHN0b3JhZ2UpKSB7XG4gICAgcmV0dXJuIFByb21pc2UucmVqZWN0KG5ldyBFcnJvcignSG9zdCBzdG9yYWdlIHRpbWVkIG91dCcpKTtcbiAgfVxuICByZXR1cm4gbmV3IFByb21pc2U8VD4oKHJlc29sdmUsIHJlamVjdCkgPT4ge1xuICAgIGxldCBzZXR0bGVkID0gZmFsc2U7XG4gICAgY29uc3QgdGltZXIgPSBzZXRUaW1lb3V0KCgpID0+IHtcbiAgICAgIGlmIChzZXR0bGVkKSByZXR1cm47XG4gICAgICBzZXR0bGVkID0gdHJ1ZTtcbiAgICAgIHRpbWVkT3V0U3RvcmFnZXMuYWRkKHN0b3JhZ2UpO1xuICAgICAgY29uc29sZS53YXJuKFxuICAgICAgICAnW3dlYi1raXRdIGhvc3Qgc3RvcmFnZSB0aW1lZCBvdXQ7IGZhbGxpbmcgYmFjayB0byBsb2NhbFN0b3JhZ2UgZm9yIHRoaXMgc2Vzc2lvbi4nLFxuICAgICAgKTtcbiAgICAgIHJlamVjdChuZXcgRXJyb3IoJ0hvc3Qgc3RvcmFnZSB0aW1lZCBvdXQnKSk7XG4gICAgfSwgSE9TVF9TVE9SQUdFX1RJTUVPVVRfTVMpO1xuXG4gICAgUHJvbWlzZS5yZXNvbHZlKClcbiAgICAgIC50aGVuKGZuKVxuICAgICAgLnRoZW4oXG4gICAgICAgICh2YWx1ZSkgPT4ge1xuICAgICAgICAgIGNsZWFyVGltZW91dCh0aW1lcik7XG4gICAgICAgICAgaWYgKCFzZXR0bGVkKSB7XG4gICAgICAgICAgICBzZXR0bGVkID0gdHJ1ZTtcbiAgICAgICAgICAgIHJlc29sdmUodmFsdWUpO1xuICAgICAgICAgIH1cbiAgICAgICAgfSxcbiAgICAgICAgKGVycikgPT4ge1xuICAgICAgICAgIGNsZWFyVGltZW91dCh0aW1lcik7XG4gICAgICAgICAgaWYgKCFzZXR0bGVkKSB7XG4gICAgICAgICAgICBzZXR0bGVkID0gdHJ1ZTtcbiAgICAgICAgICAgIHJlamVjdChlcnIpO1xuICAgICAgICAgIH1cbiAgICAgICAgfSxcbiAgICAgICk7XG4gIH0pO1xufVxuXG5mdW5jdGlvbiByZWFkTG9jYWxTdG9yYWdlPFQ+KGtleTogc3RyaW5nLCBkZWZhdWx0VmFsdWU6IFQpOiBUIHtcbiAgdHJ5IHtcbiAgICBjb25zdCByYXcgPSBnbG9iYWxUaGlzLmxvY2FsU3RvcmFnZT8uZ2V0SXRlbShrZXkpO1xuICAgIGlmIChyYXcgPT09IG51bGwgfHwgcmF3ID09PSB1bmRlZmluZWQpIHJldHVybiBkZWZhdWx0VmFsdWU7XG4gICAgcmV0dXJuIEpTT04ucGFyc2UocmF3KSBhcyBUO1xuICB9IGNhdGNoIHtcbiAgICByZXR1cm4gZGVmYXVsdFZhbHVlO1xuICB9XG59XG5cbmZ1bmN0aW9uIHdyaXRlTG9jYWxTdG9yYWdlKGtleTogc3RyaW5nLCB2YWx1ZTogdW5rbm93bik6IHZvaWQge1xuICB0cnkge1xuICAgIGlmICh2YWx1ZSA9PT0gdW5kZWZpbmVkKSB7XG4gICAgICBnbG9iYWxUaGlzLmxvY2FsU3RvcmFnZT8ucmVtb3ZlSXRlbShrZXkpO1xuICAgICAgcmV0dXJuO1xuICAgIH1cbiAgICBjb25zdCBzZXJpYWxpemVkID0gSlNPTi5zdHJpbmdpZnkodmFsdWUpO1xuICAgIGlmIChzZXJpYWxpemVkICE9PSB1bmRlZmluZWQpIHtcbiAgICAgIGdsb2JhbFRoaXMubG9jYWxTdG9yYWdlPy5zZXRJdGVtKGtleSwgc2VyaWFsaXplZCk7XG4gICAgfVxuICB9IGNhdGNoIHtcbiAgICAvLyBPcGFxdWUgYmxvYjogaWZyYW1lcyBhbmQgcXVvdGEgZXJyb3JzIHRocm93OyBpZ25vcmUgc2FmZWx5LlxuICB9XG59XG5cbi8qKlxuICogUmVhZHMgcGVyc2lzdGVkIEpTT04gZm9yIGBrZXlgLCBmYWxsaW5nIGJhY2sgdG8gYGxvY2FsU3RvcmFnZWAgYW5kIHRoZW5cbiAqIGBkZWZhdWx0VmFsdWVgIHdoZW4gbWlzc2luZyBvciB1bnJlYWRhYmxlLlxuICovXG5leHBvcnQgYXN5bmMgZnVuY3Rpb24gbG9hZFN0YXRlPFQ+KGtleTogc3RyaW5nLCBkZWZhdWx0VmFsdWU6IFQpOiBQcm9taXNlPFQ+IHtcbiAgY29uc3Qgc3RvcmFnZSA9IGdldFBpbGxvd2ZvcnQoKT8uc3RvcmFnZTtcbiAgaWYgKHN0b3JhZ2U/LmdldCkge1xuICAgIHRyeSB7XG4gICAgICBjb25zdCB2YWx1ZSA9IGF3YWl0IGNhbGxIb3N0U3RvcmFnZShzdG9yYWdlLCAoKSA9PlxuICAgICAgICBzdG9yYWdlLmdldDxUPihrZXksIGRlZmF1bHRWYWx1ZSksXG4gICAgICApO1xuICAgICAgcmV0dXJuIHZhbHVlID09PSBudWxsIHx8IHZhbHVlID09PSB1bmRlZmluZWQgPyBkZWZhdWx0VmFsdWUgOiB2YWx1ZTtcbiAgICB9IGNhdGNoIHtcbiAgICAgIC8vIEZhbGwgdGhyb3VnaCB0byBsb2NhbFN0b3JhZ2UgZmFsbGJhY2suXG4gICAgfVxuICB9XG4gIHJldHVybiByZWFkTG9jYWxTdG9yYWdlKGtleSwgZGVmYXVsdFZhbHVlKTtcbn1cblxuLyoqXG4gKiBQZXJzaXN0cyBKU09OLXNlcmlhbGl6YWJsZSBgdmFsdWVgIHVuZGVyIGBrZXlgIHZpYSBwbGF0Zm9ybSBzdG9yYWdlLCBmYWxsaW5nXG4gKiBiYWNrIHRvIGBsb2NhbFN0b3JhZ2VgLiBOZXZlciB0aHJvd3Mgb24gc3RvcmFnZSB1bmF2YWlsYWJpbGl0eS5cbiAqL1xuZXhwb3J0IGFzeW5jIGZ1bmN0aW9uIHNhdmVTdGF0ZTxUPihrZXk6IHN0cmluZywgdmFsdWU6IFQpOiBQcm9taXNlPFQ+IHtcbiAgY29uc3Qgc3RvcmFnZSA9IGdldFBpbGxvd2ZvcnQoKT8uc3RvcmFnZTtcbiAgaWYgKHN0b3JhZ2U/LnNldCkge1xuICAgIHRyeSB7XG4gICAgICByZXR1cm4gYXdhaXQgY2FsbEhvc3RTdG9yYWdlKHN0b3JhZ2UsICgpID0+IHN0b3JhZ2Uuc2V0KGtleSwgdmFsdWUpKTtcbiAgICB9IGNhdGNoIHtcbiAgICAgIC8vIEZhbGwgdGhyb3VnaCB0byBsb2NhbFN0b3JhZ2UgZmFsbGJhY2suXG4gICAgfVxuICB9XG4gIHdyaXRlTG9jYWxTdG9yYWdlKGtleSwgdmFsdWUpO1xuICByZXR1cm4gdmFsdWU7XG59XG5cbi8qKiBEZWxldGVzIGBrZXlgIGZyb20gcGxhdGZvcm0gc3RvcmFnZSAob3IgYGxvY2FsU3RvcmFnZWAgZmFsbGJhY2spLiAqL1xuZXhwb3J0IGFzeW5jIGZ1bmN0aW9uIGRlbGV0ZVN0YXRlKGtleTogc3RyaW5nKTogUHJvbWlzZTx2b2lkPiB7XG4gIGNvbnN0IHN0b3JhZ2UgPSBnZXRQaWxsb3dmb3J0KCk/LnN0b3JhZ2U7XG4gIGlmIChzdG9yYWdlPy5kZWxldGUpIHtcbiAgICB0cnkge1xuICAgICAgYXdhaXQgY2FsbEhvc3RTdG9yYWdlKHN0b3JhZ2UsICgpID0+IHN0b3JhZ2UuZGVsZXRlKGtleSkpO1xuICAgICAgcmV0dXJuO1xuICAgIH0gY2F0Y2gge1xuICAgICAgLy8gRmFsbCB0aHJvdWdoIHRvIGxvY2FsU3RvcmFnZSBmYWxsYmFjay5cbiAgICB9XG4gIH1cbiAgdHJ5IHtcbiAgICBnbG9iYWxUaGlzLmxvY2FsU3RvcmFnZT8ucmVtb3ZlSXRlbShrZXkpO1xuICB9IGNhdGNoIHtcbiAgICAvLyBJZ25vcmUgaW4gb3BhcXVlIGlmcmFtZXMuXG4gIH1cbn1cblxuZnVuY3Rpb24gbWlycm9yQXV0b1NhdmVUb0xvY2FsU3RvcmFnZShcbiAgZGF0YTogdW5rbm93bixcbiAgb3B0aW9uczogQXV0b1NhdmVPcHRpb25zLFxuKTogdm9pZCB7XG4gIGlmIChkYXRhID09PSB1bmRlZmluZWQgfHwgZGF0YSA9PT0gbnVsbCkgcmV0dXJuO1xuICBpZiAob3B0aW9ucy5rZXkpIHtcbiAgICB3cml0ZUxvY2FsU3RvcmFnZShvcHRpb25zLmtleSwgZGF0YSk7XG4gIH0gZWxzZSBpZiAodHlwZW9mIGRhdGEgPT09ICdvYmplY3QnICYmICFBcnJheS5pc0FycmF5KGRhdGEpKSB7XG4gICAgZm9yIChjb25zdCBbaywgdl0gb2YgT2JqZWN0LmVudHJpZXMoZGF0YSBhcyBSZWNvcmQ8c3RyaW5nLCB1bmtub3duPikpIHtcbiAgICAgIGlmICh2ICE9PSB1bmRlZmluZWQpIHdyaXRlTG9jYWxTdG9yYWdlKGssIHYpO1xuICAgIH1cbiAgfVxufVxuXG5hc3luYyBmdW5jdGlvbiBwZXJzaXN0QXV0b1NhdmVSZXN1bHQoXG4gIGRhdGE6IHVua25vd24sXG4gIG9wdGlvbnM6IEF1dG9TYXZlT3B0aW9ucyxcbik6IFByb21pc2U8dm9pZD4ge1xuICBpZiAoZGF0YSA9PT0gdW5kZWZpbmVkIHx8IGRhdGEgPT09IG51bGwpIHJldHVybjtcbiAgaWYgKG9wdGlvbnMua2V5KSB7XG4gICAgYXdhaXQgc2F2ZVN0YXRlKG9wdGlvbnMua2V5LCBkYXRhKTtcbiAgfSBlbHNlIGlmICh0eXBlb2YgZGF0YSA9PT0gJ29iamVjdCcgJiYgIUFycmF5LmlzQXJyYXkoZGF0YSkpIHtcbiAgICBhd2FpdCBQcm9taXNlLmFsbChcbiAgICAgIE9iamVjdC5lbnRyaWVzKGRhdGEgYXMgUmVjb3JkPHN0cmluZywgdW5rbm93bj4pXG4gICAgICAgIC5maWx0ZXIoKFssIHZdKSA9PiB2ICE9PSB1bmRlZmluZWQpXG4gICAgICAgIC5tYXAoKFtrLCB2XSkgPT4gc2F2ZVN0YXRlKGssIHYpKSxcbiAgICApO1xuICB9XG59XG5cbi8qKlxuICogUmVnaXN0ZXJzIGFuIGF1dG8tc2F2ZSBjYWxsYmFjayB1c2luZyBgcGlsbG93Zm9ydC5zdG9yYWdlLm9uQXV0b1NhdmVgIHdoZW5cbiAqIGF2YWlsYWJsZSwgb3IgZmFsbHMgYmFjayB0byBgdmlzaWJpbGl0eWNoYW5nZWAsIGBwYWdlaGlkZWAsIGFuZCBhIHBlcmlvZGljXG4gKiB0aW1lciB3cml0aW5nIHRocm91Z2ggYHNhdmVTdGF0ZWAuIFJldHVybnMgYHVuc3Vic2NyaWJlKClgLlxuICovXG5leHBvcnQgZnVuY3Rpb24gcmVnaXN0ZXJBdXRvU2F2ZShcbiAgY2FsbGJhY2s6IEF1dG9TYXZlQ2FsbGJhY2ssXG4gIG9wdGlvbnM6IEF1dG9TYXZlT3B0aW9ucyA9IHt9LFxuKTogKCkgPT4gdm9pZCB7XG4gIGNvbnN0IHN0b3JhZ2UgPSBnZXRQaWxsb3dmb3J0KCk/LnN0b3JhZ2U7XG4gIGlmIChzdG9yYWdlPy5vbkF1dG9TYXZlICYmICF0aW1lZE91dFN0b3JhZ2VzLmhhcyhzdG9yYWdlKSkge1xuICAgIHJldHVybiBzdG9yYWdlLm9uQXV0b1NhdmUoYXN5bmMgKHJlYXNvbikgPT4ge1xuICAgICAgY29uc3QgZGF0YSA9IGF3YWl0IGNhbGxiYWNrKHJlYXNvbik7XG4gICAgICBpZiAodGltZWRPdXRTdG9yYWdlcy5oYXMoc3RvcmFnZSkpIHtcbiAgICAgICAgYXdhaXQgcGVyc2lzdEF1dG9TYXZlUmVzdWx0KGRhdGEsIG9wdGlvbnMpO1xuICAgICAgICByZXR1cm4gdW5kZWZpbmVkO1xuICAgICAgfVxuICAgICAgLy8gTWlycm9yIHRvIGxvY2FsU3RvcmFnZSAoY2F1Z2h0IG5vLW9wIGluIHJlYWwgUGlsbG93Zm9ydCBnYW1lIGlmcmFtZXMpXG4gICAgICAvLyBzbyBob3N0bGVzcyBpZnJhbWVzIHN0aWxsIHBlcnNpc3QgaWYgbm8gZWFybGllciByZWFkIHRpbWVkIG91dCwgd2hpbGVcbiAgICAgIC8vIHJldHVybmluZyBgZGF0YWAgcHJlc2VydmVzIHN0b3JhZ2UuanMncyBzZXRCYXRjaCArIGZsdXNoSW1tZWRpYXRlLlxuICAgICAgbWlycm9yQXV0b1NhdmVUb0xvY2FsU3RvcmFnZShkYXRhLCBvcHRpb25zKTtcbiAgICAgIHJldHVybiBkYXRhO1xuICAgIH0sIG9wdGlvbnMpO1xuICB9XG5cbiAgbGV0IGRpc3Bvc2VkID0gZmFsc2U7XG4gIGNvbnN0IHJ1biA9IGFzeW5jIChyZWFzb246IHN0cmluZykgPT4ge1xuICAgIGlmIChkaXNwb3NlZCkgcmV0dXJuO1xuICAgIHRyeSB7XG4gICAgICBjb25zdCBkYXRhID0gYXdhaXQgY2FsbGJhY2socmVhc29uKTtcbiAgICAgIGF3YWl0IHBlcnNpc3RBdXRvU2F2ZVJlc3VsdChkYXRhLCBvcHRpb25zKTtcbiAgICB9IGNhdGNoIChlcnJvcikge1xuICAgICAgY29uc29sZS5lcnJvcignW3dlYi1raXRdIGF1dG8tc2F2ZTonLCBlcnJvcik7XG4gICAgfVxuICB9O1xuXG4gIGNvbnN0IGFib3J0ID0gbmV3IEFib3J0Q29udHJvbGxlcigpO1xuICBjb25zdCBsaXN0ZW5lck9wdHMgPSB7c2lnbmFsOiBhYm9ydC5zaWduYWx9O1xuICBjb25zdCBkb2MgPSAoZ2xvYmFsVGhpcyBhcyB7ZG9jdW1lbnQ/OiBEb2N1bWVudH0pLmRvY3VtZW50O1xuICBjb25zdCB3aW4gPSAoZ2xvYmFsVGhpcyBhcyB7d2luZG93PzogV2luZG93fSkud2luZG93O1xuICBkb2M/LmFkZEV2ZW50TGlzdGVuZXIoXG4gICAgJ3Zpc2liaWxpdHljaGFuZ2UnLFxuICAgICgpID0+IHtcbiAgICAgIGlmIChkb2M/LnZpc2liaWxpdHlTdGF0ZSA9PT0gJ2hpZGRlbicpIHZvaWQgcnVuKCd2aXNpYmlsaXR5Y2hhbmdlJyk7XG4gICAgfSxcbiAgICBsaXN0ZW5lck9wdHMsXG4gICk7XG4gIHdpbj8uYWRkRXZlbnRMaXN0ZW5lcigncGFnZWhpZGUnLCAoKSA9PiB2b2lkIHJ1bigncGFnZWhpZGUnKSwgbGlzdGVuZXJPcHRzKTtcblxuICBjb25zdCByYXdJbnRlcnZhbCA9IG9wdGlvbnMuaW50ZXJ2YWxNcyA/PyAxMDAwMDtcbiAgbGV0IHRpbWVyOiBSZXR1cm5UeXBlPHR5cGVvZiBzZXRJbnRlcnZhbD4gfCBudWxsID0gbnVsbDtcbiAgaWYgKE51bWJlci5pc0Zpbml0ZShyYXdJbnRlcnZhbCkgJiYgcmF3SW50ZXJ2YWwgPiAwKSB7XG4gICAgY29uc3QgY2xhbXBlZE1zID0gTWF0aC5tYXgoMTAwMCwgcmF3SW50ZXJ2YWwpO1xuICAgIHRpbWVyID0gc2V0SW50ZXJ2YWwoKCkgPT4gdm9pZCBydW4oJ2ludGVydmFsJyksIGNsYW1wZWRNcyk7XG4gIH1cblxuICByZXR1cm4gKCkgPT4ge1xuICAgIGRpc3Bvc2VkID0gdHJ1ZTtcbiAgICBhYm9ydC5hYm9ydCgpO1xuICAgIGlmICh0aW1lciAhPT0gbnVsbCkgY2xlYXJJbnRlcnZhbCh0aW1lcik7XG4gIH07XG59XG5cbi8qKlxuICogU2hvd3Mgb3IgdXBkYXRlcyB0b3VjaCBjb250cm9scyBvbiBwaG9uZXMsIG9yIGhpZGVzIHRoZW0gd2hlbiBgbnVsbGAuXG4gKiBTYWZlIG5vLW9wIHdoZW4gdGhlIHRvdWNoLWdhbWVwYWQgc2NyaXB0IGlzIG5vdCBsb2FkZWQuXG4gKi9cbmV4cG9ydCBmdW5jdGlvbiBzZXRUb3VjaENvbnRyb2xzKGNvbnRyb2xzOiBHYW1lcGFkQ29udHJvbHMgfCBudWxsKTogdm9pZCB7XG4gIHRyeSB7XG4gICAgKFxuICAgICAgZ2xvYmFsVGhpcyBhcyB7cGlsbG93Zm9ydD86IFBpbGxvd2ZvcnRHbG9iYWx9XG4gICAgKS5waWxsb3dmb3J0Py5nYW1lcGFkPy5zZXRDb250cm9scyhjb250cm9scyk7XG4gIH0gY2F0Y2gge1xuICAgIC8vIElnbm9yZSBpZiB0b3VjaC1nYW1lcGFkIGhvc3Qgc2NyaXB0IGlzIHVuYXZhaWxhYmxlLlxuICB9XG59XG4iLCAiLyoqXG4gKiBAZmlsZW92ZXJ2aWV3IEVuZ2luZS1hZ25vc3RpYyBXZWIgQXVkaW8gcGx1bWJpbmcgZm9yIFBpbGxvd2ZvcnQgV2ViIGdhbWVzLlxuICpcbiAqIEhhbmRsZXMgZmlyc3QtZ2VzdHVyZSBBdWRpb0NvbnRleHQgdW5sb2NrLCBpZnJhbWUtc2FmZSBgZmV0Y2goc3RyaW5nKWAgYXVkaW9cbiAqIGxvYWRpbmcsIGxvb3BpbmcgQkdNIHdpdGggY3Jvc3NmYWRlL3N0b3AsIHJhdGUtbGltaXRlZCBvbmUtc2hvdCBTRlgsIHZvbHVtZVxuICogYnVzZXMsIGFuZCBvcHRpb25hbCBtdXRlIHBlcnNpc3RlbmNlLiBDb250YWlucyBubyBwcmVzZXQgc291bmRzOyBleHBvc2VzXG4gKiBgY29udGV4dGAgYW5kIGBzZnhHYWluYC9gYmdtR2FpbmAgc28gZ2FtZXMgd2l0aCBjdXN0b20gV2ViIEF1ZGlvIHN5bnRocyBjYW5cbiAqIGNvbm5lY3QgaW50byB0aGUgc2FtZSB1bmxvY2tlZCwgbXV0ZS1hd2FyZSBidXMuXG4gKi9cblxuaW1wb3J0IHtsb2FkU3RhdGUsIHNhdmVTdGF0ZX0gZnJvbSAnQHBpbGxvd2ZvcnQvd2ViLWtpdC9wbGF0Zm9ybSc7XG5cbi8qKiBPcHRpb25zIGZvciBjcmVhdGVBdWRpbygpLiAqL1xuZXhwb3J0IGludGVyZmFjZSBBdWRpb09wdGlvbnMge1xuICAvKiogSW5pdGlhbCBCR00gYnVzIGdhaW4gaW4gWzAsIDFdLiBEZWZhdWx0IDAuNS4gKi9cbiAgYmdtVm9sdW1lPzogbnVtYmVyO1xuICAvKiogSW5pdGlhbCBTRlggYnVzIGdhaW4gaW4gWzAsIDFdLiBEZWZhdWx0IDAuOC4gKi9cbiAgc2Z4Vm9sdW1lPzogbnVtYmVyO1xuICAvKiogSW5pdGlhbCBtdXRlIHN0YXRlIChvdmVycmlkZGVuIGlmIGBtdXRlU3RvcmFnZUtleWAgaGFzIGEgc2F2ZWQgdmFsdWUpLiAqL1xuICBtdXRlZD86IGJvb2xlYW47XG4gIC8qKiBXaGVuIHNldCwgbG9hZHMgYW5kIHBlcnNpc3RzIHRoZSBtdXRlIGJvb2xlYW4gdW5kZXIgdGhpcyBzdG9yYWdlIGtleS4gKi9cbiAgbXV0ZVN0b3JhZ2VLZXk/OiBzdHJpbmc7XG4gIC8qKiBEZWZhdWx0IG1pbmltdW0gbXMgYmV0d2VlbiBpZGVudGljYWwgU0ZYIHBsYXlzLiBEZWZhdWx0IDQwLiAqL1xuICBkZWZhdWx0U2Z4TWluR2FwTXM/OiBudW1iZXI7XG4gIC8qKiBUZXN0IGhvb2sgZm9yIHN1cHBseWluZyBhIGZha2UgQXVkaW9Db250ZXh0LiAqL1xuICBjcmVhdGVDb250ZXh0PzogKCkgPT4gQXVkaW9Db250ZXh0O1xuICAvKiogVGVzdCBob29rIGZvciB0aGUgbW9ub3RvbmljIGNsb2NrIChtcykuIERlZmF1bHRzIHRvIGBwZXJmb3JtYW5jZS5ub3dgLiAqL1xuICBub3c/OiAoKSA9PiBudW1iZXI7XG59XG5cbi8qKiBPcHRpb25zIGZvciBwbGF5QmdtKCkuICovXG5leHBvcnQgaW50ZXJmYWNlIEJnbVBsYXlPcHRpb25zIHtcbiAgbG9vcD86IGJvb2xlYW47XG4gIC8qKiBQZXItdHJhY2sgZ2FpbiBtdWx0aXBsaWVyIGluIFswLCAxXS4gRGVmYXVsdCAxLiAqL1xuICB2b2x1bWU/OiBudW1iZXI7XG4gIC8qKiBPcHRpb25hbCBmYWRlLWluL291dCBkdXJhdGlvbiBpbiBtcy4gRGVmYXVsdCAwLiAqL1xuICBmYWRlTXM/OiBudW1iZXI7XG59XG5cbi8qKiBPcHRpb25zIGZvciBwbGF5U2Z4KCkuICovXG5leHBvcnQgaW50ZXJmYWNlIFNmeFBsYXlPcHRpb25zIHtcbiAgLyoqIFBlci1wbGF5IGdhaW4gbXVsdGlwbGllciBpbiBbMCwgMV0uIERlZmF1bHQgMS4gKi9cbiAgdm9sdW1lPzogbnVtYmVyO1xuICAvKiogQmFzZSBwbGF5YmFjayByYXRlLiBEZWZhdWx0IDEuICovXG4gIHJhdGU/OiBudW1iZXI7XG4gIC8qKiBSYW5kb20gXHUwMEIxIHBsYXliYWNrIHJhdGUgc3ByZWFkIChlLmcuIDAuMDggXHUyMTkyIFtyYXRlLTAuMDgsIHJhdGUrMC4wOF0pLiAqL1xuICBqaXR0ZXI/OiBudW1iZXI7XG4gIC8qKiBNaW5pbXVtIG1zIGJldHdlZW4gcGxheXMgb2YgdGhlIHNhbWUga2V5LiBEZWZhdWx0cyB0byBgZGVmYXVsdFNmeE1pbkdhcE1zYC4gKi9cbiAgbWluR2FwTXM/OiBudW1iZXI7XG59XG5cbi8qKiBIYW5kbGUgcmV0dXJuZWQgYnkgY3JlYXRlQXVkaW8oKS4gKi9cbmV4cG9ydCBpbnRlcmZhY2UgQXVkaW9NYW5hZ2VyIHtcbiAgLyoqIFVubG9ja2VkIEF1ZGlvQ29udGV4dCAobnVsbCBiZWZvcmUgZmlyc3QgdW5sb2NrIG9yIHdoZW4gdW5zdXBwb3J0ZWQpLiAqL1xuICByZWFkb25seSBjb250ZXh0OiBBdWRpb0NvbnRleHQgfCBudWxsO1xuICAvKiogQkdNIGdhaW4gYnVzIGZvciBjdXN0b20gcm91dGluZy4gKi9cbiAgcmVhZG9ubHkgYmdtR2FpbjogR2Fpbk5vZGUgfCBudWxsO1xuICAvKiogU0ZYIGdhaW4gYnVzIGZvciBjdXN0b20gV2ViIEF1ZGlvIHN5bnRocy4gKi9cbiAgcmVhZG9ubHkgc2Z4R2FpbjogR2Fpbk5vZGUgfCBudWxsO1xuICAvKiogTGF6aWx5IGNyZWF0ZXMgYW5kIHJlc3VtZXMgdGhlIEF1ZGlvQ29udGV4dDsgc2FmZSB0byBjYWxsIHJlcGVhdGVkbHkuICovXG4gIHVubG9jaygpOiBQcm9taXNlPHZvaWQ+O1xuICAvKiogUHJlbG9hZHMgbmFtZWQgYXVkaW8gVVJMcyBpbiBwYXJhbGxlbDsgbmV2ZXIgcmVqZWN0cyBvbiBtaXNzaW5nIGZpbGVzLiAqL1xuICBsb2FkKFxuICAgIHRyYWNrczogUmVjb3JkPHN0cmluZywgc3RyaW5nIHwgVVJMPixcbiAgKTogUHJvbWlzZTx7bG9hZGVkOiBzdHJpbmdbXTsgZmFpbGVkOiBzdHJpbmdbXX0+O1xuICAvKiogUGxheXMgYSBwcmVsb2FkZWQga2V5IG9yIFVSTCBhcyBsb29waW5nIEJHTS4gKi9cbiAgcGxheUJnbShrZXlPclVybDogc3RyaW5nLCBvcHRpb25zPzogQmdtUGxheU9wdGlvbnMpOiB2b2lkO1xuICAvKiogU3RvcHMgYWN0aXZlIEJHTSAod2l0aCBvcHRpb25hbCBmYWRlLW91dCBpbiBtcykuICovXG4gIHN0b3BCZ20oZmFkZU1zPzogbnVtYmVyKTogdm9pZDtcbiAgLyoqIFBsYXlzIGEgcHJlbG9hZGVkIGtleSBvciBVUkwgYXMgYSBvbmUtc2hvdCBTRlguICovXG4gIHBsYXlTZngoa2V5T3JVcmw6IHN0cmluZywgb3B0aW9ucz86IFNmeFBsYXlPcHRpb25zKTogdm9pZDtcbiAgc2V0TXV0ZWQobXV0ZWQ6IGJvb2xlYW4pOiB2b2lkO1xuICB0b2dnbGVNdXRlKCk6IGJvb2xlYW47XG4gIGlzTXV0ZWQoKTogYm9vbGVhbjtcbiAgc2V0QmdtVm9sdW1lKHZvbHVtZTogbnVtYmVyKTogdm9pZDtcbiAgc2V0U2Z4Vm9sdW1lKHZvbHVtZTogbnVtYmVyKTogdm9pZDtcbiAgLyoqIFN0b3BzIGF1ZGlvLCByZW1vdmVzIGdlc3R1cmUgbGlzdGVuZXJzLCBhbmQgY2xvc2VzIHRoZSBBdWRpb0NvbnRleHQuICovXG4gIGRpc3Bvc2UoKTogdm9pZDtcbn1cblxuZnVuY3Rpb24gY2xhbXAwMSh2OiBudW1iZXIpOiBudW1iZXIge1xuICByZXR1cm4gTnVtYmVyLmlzRmluaXRlKHYpID8gTWF0aC5taW4oMSwgTWF0aC5tYXgoMCwgdikpIDogMDtcbn1cblxuYXN5bmMgZnVuY3Rpb24gcmVhZFNhdmVkTXV0ZShrZXk6IHN0cmluZyk6IFByb21pc2U8Ym9vbGVhbiB8IG51bGw+IHtcbiAgY29uc3QgdmFsID0gYXdhaXQgbG9hZFN0YXRlPGJvb2xlYW4gfCBudWxsPihrZXksIG51bGwpO1xuICByZXR1cm4gdHlwZW9mIHZhbCA9PT0gJ2Jvb2xlYW4nID8gdmFsIDogbnVsbDtcbn1cblxuZnVuY3Rpb24gd3JpdGVTYXZlZE11dGUoa2V5OiBzdHJpbmcsIG11dGVkOiBib29sZWFuKTogdm9pZCB7XG4gIHZvaWQgc2F2ZVN0YXRlKGtleSwgbXV0ZWQpO1xufVxuXG4vKiogQ3JlYXRlcyBhbiBlbmdpbmUtYWdub3N0aWMgV2ViIEF1ZGlvIG1hbmFnZXIgd2l0aCBhdXRvbWF0aWMgZ2VzdHVyZSB1bmxvY2suICovXG5leHBvcnQgZnVuY3Rpb24gY3JlYXRlQXVkaW8ob3B0aW9uczogQXVkaW9PcHRpb25zID0ge30pOiBBdWRpb01hbmFnZXIge1xuICBsZXQgYmdtVm9sdW1lID0gY2xhbXAwMShvcHRpb25zLmJnbVZvbHVtZSA/PyAwLjUpO1xuICBsZXQgc2Z4Vm9sdW1lID0gY2xhbXAwMShvcHRpb25zLnNmeFZvbHVtZSA/PyAwLjgpO1xuICBsZXQgbXV0ZWQgPSBCb29sZWFuKG9wdGlvbnMubXV0ZWQgPz8gZmFsc2UpO1xuICBjb25zdCBtdXRlU3RvcmFnZUtleSA9IG9wdGlvbnMubXV0ZVN0b3JhZ2VLZXk7XG4gIGNvbnN0IGRlZmF1bHRTZnhNaW5HYXBNcyA9IE1hdGgubWF4KDAsIG9wdGlvbnMuZGVmYXVsdFNmeE1pbkdhcE1zID8/IDQwKTtcbiAgY29uc3Qgbm93ID0gb3B0aW9ucy5ub3cgPz8gKCgpID0+IHBlcmZvcm1hbmNlLm5vdygpKTtcblxuICBsZXQgY3R4OiBBdWRpb0NvbnRleHQgfCBudWxsID0gbnVsbDtcbiAgbGV0IG1hc3RlckdhaW46IEdhaW5Ob2RlIHwgbnVsbCA9IG51bGw7XG4gIGxldCBiZ21HYWluOiBHYWluTm9kZSB8IG51bGwgPSBudWxsO1xuICBsZXQgc2Z4R2FpbjogR2Fpbk5vZGUgfCBudWxsID0gbnVsbDtcbiAgbGV0IGRpc3Bvc2VkID0gZmFsc2U7XG4gIGxldCBtdXRlRXhwbGljaXRseVNldCA9IGZhbHNlO1xuXG4gIGNvbnN0IHJhd0J5dGVzID0gbmV3IE1hcDxzdHJpbmcsIEFycmF5QnVmZmVyPigpO1xuICBjb25zdCBkZWNvZGVkID0gbmV3IE1hcDxzdHJpbmcsIEF1ZGlvQnVmZmVyPigpO1xuICBjb25zdCBwZW5kaW5nTG9hZHMgPSBuZXcgTWFwPHN0cmluZywgUHJvbWlzZTx2b2lkPj4oKTtcbiAgY29uc3QgcmVnaXN0ZXJlZEtleXMgPSBuZXcgU2V0PHN0cmluZz4oKTtcbiAgY29uc3QgcGVuZGluZ0RlY29kZXMgPSBuZXcgTWFwPHN0cmluZywgUHJvbWlzZTxBdWRpb0J1ZmZlciB8IG51bGw+PigpO1xuICBjb25zdCBsYXN0U2Z4QXQgPSBuZXcgTWFwPHN0cmluZywgbnVtYmVyPigpO1xuXG4gIGxldCBjdXJyZW50QmdtOiB7XG4gICAga2V5OiBzdHJpbmc7XG4gICAgc291cmNlOiBBdWRpb0J1ZmZlclNvdXJjZU5vZGU7XG4gICAgZ2FpbjogR2Fpbk5vZGU7XG4gIH0gfCBudWxsID0gbnVsbDtcbiAgbGV0IHBlbmRpbmdCZ206IHtrZXk6IHN0cmluZzsgb3B0czogQmdtUGxheU9wdGlvbnN9IHwgbnVsbCA9IG51bGw7XG4gIGxldCBsb2FkaW5nQmdtS2V5OiBzdHJpbmcgfCBudWxsID0gbnVsbDtcbiAgbGV0IGJnbUdlbmVyYXRpb24gPSAwO1xuXG4gIGlmIChtdXRlU3RvcmFnZUtleSkge1xuICAgIHZvaWQgcmVhZFNhdmVkTXV0ZShtdXRlU3RvcmFnZUtleSkudGhlbigoc2F2ZWQpID0+IHtcbiAgICAgIGlmICghZGlzcG9zZWQgJiYgIW11dGVFeHBsaWNpdGx5U2V0ICYmIHNhdmVkICE9PSBudWxsKSB7XG4gICAgICAgIG11dGVkID0gc2F2ZWQ7XG4gICAgICAgIHN5bmNHYWlucygpO1xuICAgICAgfVxuICAgIH0pO1xuICB9XG5cbiAgZnVuY3Rpb24gc3luY0dhaW5zKCk6IHZvaWQge1xuICAgIGlmIChtYXN0ZXJHYWluKSBtYXN0ZXJHYWluLmdhaW4udmFsdWUgPSBtdXRlZCA/IDAgOiAxO1xuICAgIGlmIChiZ21HYWluKSBiZ21HYWluLmdhaW4udmFsdWUgPSBiZ21Wb2x1bWU7XG4gICAgaWYgKHNmeEdhaW4pIHNmeEdhaW4uZ2Fpbi52YWx1ZSA9IHNmeFZvbHVtZTtcbiAgfVxuXG4gIGZ1bmN0aW9uIGVuc3VyZUNvbnRleHQoKTogQXVkaW9Db250ZXh0IHwgbnVsbCB7XG4gICAgaWYgKGRpc3Bvc2VkKSByZXR1cm4gbnVsbDtcbiAgICBpZiAoY3R4KSByZXR1cm4gY3R4O1xuICAgIGNvbnN0IGN0b3IgPVxuICAgICAgb3B0aW9ucy5jcmVhdGVDb250ZXh0ID8/XG4gICAgICAoKCkgPT4ge1xuICAgICAgICBjb25zdCBBdWRpb0N0eCA9XG4gICAgICAgICAgZ2xvYmFsVGhpcy5BdWRpb0NvbnRleHQgPz9cbiAgICAgICAgICAoZ2xvYmFsVGhpcyBhcyB7d2Via2l0QXVkaW9Db250ZXh0PzogdHlwZW9mIEF1ZGlvQ29udGV4dH0pXG4gICAgICAgICAgICAud2Via2l0QXVkaW9Db250ZXh0O1xuICAgICAgICBpZiAoIUF1ZGlvQ3R4KSB0aHJvdyBuZXcgRXJyb3IoJ0F1ZGlvQ29udGV4dCB1bmF2YWlsYWJsZScpO1xuICAgICAgICByZXR1cm4gbmV3IEF1ZGlvQ3R4KCk7XG4gICAgICB9KTtcbiAgICB0cnkge1xuICAgICAgY3R4ID0gY3RvcigpO1xuICAgICAgbWFzdGVyR2FpbiA9IGN0eC5jcmVhdGVHYWluKCk7XG4gICAgICBiZ21HYWluID0gY3R4LmNyZWF0ZUdhaW4oKTtcbiAgICAgIHNmeEdhaW4gPSBjdHguY3JlYXRlR2FpbigpO1xuICAgICAgYmdtR2Fpbi5jb25uZWN0KG1hc3RlckdhaW4pO1xuICAgICAgc2Z4R2Fpbi5jb25uZWN0KG1hc3RlckdhaW4pO1xuICAgICAgbWFzdGVyR2Fpbi5jb25uZWN0KGN0eC5kZXN0aW5hdGlvbik7XG4gICAgICBzeW5jR2FpbnMoKTtcbiAgICAgIHJldHVybiBjdHg7XG4gICAgfSBjYXRjaCB7XG4gICAgICBjdHggPSBudWxsO1xuICAgICAgcmV0dXJuIG51bGw7XG4gICAgfVxuICB9XG5cbiAgYXN5bmMgZnVuY3Rpb24gZmV0Y2hCeXRlcyh1cmw6IHN0cmluZyB8IFVSTCk6IFByb21pc2U8QXJyYXlCdWZmZXIgfCBudWxsPiB7XG4gICAgdHJ5IHtcbiAgICAgIC8vIFBsYWluIHN0cmluZyBmZXRjaCgpIHdvcmtzIGluc2lkZSB0aGUgYmxvYjogcHJldmlldyBpZnJhbWUgYnJpZGdlLlxuICAgICAgY29uc3QgcmVzID0gYXdhaXQgZmV0Y2goU3RyaW5nKHVybCkpO1xuICAgICAgaWYgKCFyZXMub2spIHJldHVybiBudWxsO1xuICAgICAgcmV0dXJuIGF3YWl0IHJlcy5hcnJheUJ1ZmZlcigpO1xuICAgIH0gY2F0Y2gge1xuICAgICAgcmV0dXJuIG51bGw7XG4gICAgfVxuICB9XG5cbiAgYXN5bmMgZnVuY3Rpb24gcmVzb2x2ZUJ1ZmZlcihrZXlPclVybDogc3RyaW5nKTogUHJvbWlzZTxBdWRpb0J1ZmZlciB8IG51bGw+IHtcbiAgICBpZiAoZGlzcG9zZWQpIHJldHVybiBudWxsO1xuICAgIGNvbnN0IGNhY2hlZCA9IGRlY29kZWQuZ2V0KGtleU9yVXJsKTtcbiAgICBpZiAoY2FjaGVkKSByZXR1cm4gY2FjaGVkO1xuICAgIGNvbnN0IGluZmxpZ2h0ID0gcGVuZGluZ0RlY29kZXMuZ2V0KGtleU9yVXJsKTtcbiAgICBpZiAoaW5mbGlnaHQpIHJldHVybiBpbmZsaWdodDtcblxuICAgIGNvbnN0IHRhc2sgPSAoYXN5bmMgKCkgPT4ge1xuICAgICAgdHJ5IHtcbiAgICAgICAgY29uc3QgcGVuZGluZ0xvYWQgPSBwZW5kaW5nTG9hZHMuZ2V0KGtleU9yVXJsKTtcbiAgICAgICAgaWYgKHBlbmRpbmdMb2FkKSB7XG4gICAgICAgICAgYXdhaXQgcGVuZGluZ0xvYWQ7XG4gICAgICAgICAgaWYgKGRpc3Bvc2VkKSByZXR1cm4gbnVsbDtcbiAgICAgICAgICBjb25zdCBhZnRlckxvYWQgPSBkZWNvZGVkLmdldChrZXlPclVybCk7XG4gICAgICAgICAgaWYgKGFmdGVyTG9hZCkgcmV0dXJuIGFmdGVyTG9hZDtcbiAgICAgICAgfVxuICAgICAgICBjb25zdCBhdWRpb0N0eCA9IGVuc3VyZUNvbnRleHQoKTtcbiAgICAgICAgaWYgKCFhdWRpb0N0eCkgcmV0dXJuIG51bGw7XG4gICAgICAgIGxldCBieXRlcyA9IHJhd0J5dGVzLmdldChrZXlPclVybCk7XG4gICAgICAgIGlmICghYnl0ZXMpIHtcbiAgICAgICAgICBpZiAocmVnaXN0ZXJlZEtleXMuaGFzKGtleU9yVXJsKSkgcmV0dXJuIG51bGw7XG4gICAgICAgICAgY29uc3QgZmV0Y2hlZCA9IGF3YWl0IGZldGNoQnl0ZXMoa2V5T3JVcmwpO1xuICAgICAgICAgIGlmICghZmV0Y2hlZCB8fCBkaXNwb3NlZCkgcmV0dXJuIG51bGw7XG4gICAgICAgICAgYnl0ZXMgPSBmZXRjaGVkO1xuICAgICAgICB9XG4gICAgICAgIC8vIFNsaWNlIHNvIGRlY29kZUF1ZGlvRGF0YSBkZXRhY2hpbmcgdGhlIGJ1ZmZlciBkb2VzIG5vdCBjb3JydXB0IGNhY2hlLlxuICAgICAgICBjb25zdCBidWYgPSBhd2FpdCBhdWRpb0N0eC5kZWNvZGVBdWRpb0RhdGEoYnl0ZXMuc2xpY2UoMCkpO1xuICAgICAgICBpZiAoZGlzcG9zZWQpIHJldHVybiBudWxsO1xuICAgICAgICByYXdCeXRlcy5kZWxldGUoa2V5T3JVcmwpO1xuICAgICAgICBkZWNvZGVkLnNldChrZXlPclVybCwgYnVmKTtcbiAgICAgICAgcmV0dXJuIGJ1ZjtcbiAgICAgIH0gY2F0Y2gge1xuICAgICAgICByYXdCeXRlcy5kZWxldGUoa2V5T3JVcmwpO1xuICAgICAgICByZXR1cm4gbnVsbDtcbiAgICAgIH0gZmluYWxseSB7XG4gICAgICAgIHBlbmRpbmdEZWNvZGVzLmRlbGV0ZShrZXlPclVybCk7XG4gICAgICB9XG4gICAgfSkoKTtcbiAgICBwZW5kaW5nRGVjb2Rlcy5zZXQoa2V5T3JVcmwsIHRhc2spO1xuICAgIHJldHVybiB0YXNrO1xuICB9XG5cbiAgZnVuY3Rpb24gc3RvcEJnbShmYWRlTXMgPSAwKTogdm9pZCB7XG4gICAgYmdtR2VuZXJhdGlvbisrO1xuICAgIHBlbmRpbmdCZ20gPSBudWxsO1xuICAgIGxvYWRpbmdCZ21LZXkgPSBudWxsO1xuICAgIGlmICghY3VycmVudEJnbSkgcmV0dXJuO1xuICAgIGNvbnN0IGFjdGl2ZSA9IGN1cnJlbnRCZ207XG4gICAgY3VycmVudEJnbSA9IG51bGw7XG4gICAgdHJ5IHtcbiAgICAgIGlmIChmYWRlTXMgPiAwICYmIGN0eCAmJiBhY3RpdmUuZ2Fpbi5nYWluLmxpbmVhclJhbXBUb1ZhbHVlQXRUaW1lKSB7XG4gICAgICAgIGNvbnN0IHQgPSBjdHguY3VycmVudFRpbWU7XG4gICAgICAgIGFjdGl2ZS5nYWluLmdhaW4uY2FuY2VsU2NoZWR1bGVkVmFsdWVzPy4odCk7XG4gICAgICAgIGFjdGl2ZS5nYWluLmdhaW4uc2V0VmFsdWVBdFRpbWU/LihhY3RpdmUuZ2Fpbi5nYWluLnZhbHVlLCB0KTtcbiAgICAgICAgYWN0aXZlLmdhaW4uZ2Fpbi5saW5lYXJSYW1wVG9WYWx1ZUF0VGltZSgwLCB0ICsgZmFkZU1zIC8gMTAwMCk7XG4gICAgICAgIGFjdGl2ZS5zb3VyY2Uuc3RvcCh0ICsgZmFkZU1zIC8gMTAwMCk7XG4gICAgICB9IGVsc2Uge1xuICAgICAgICBhY3RpdmUuc291cmNlLnN0b3AoKTtcbiAgICAgIH1cbiAgICB9IGNhdGNoIHtcbiAgICAgIC8vIFNvdXJjZSBtYXkgYWxyZWFkeSBoYXZlIGVuZGVkLlxuICAgIH1cbiAgfVxuXG4gIGZ1bmN0aW9uIHN0YXJ0QmdtTm93KGtleTogc3RyaW5nLCBvcHRzOiBCZ21QbGF5T3B0aW9ucywgZ2VuOiBudW1iZXIpOiB2b2lkIHtcbiAgICBsb2FkaW5nQmdtS2V5ID0ga2V5O1xuICAgIHZvaWQgcmVzb2x2ZUJ1ZmZlcihrZXkpLnRoZW4oKGJ1ZmZlcikgPT4ge1xuICAgICAgaWYgKGdlbiA9PT0gYmdtR2VuZXJhdGlvbiAmJiBsb2FkaW5nQmdtS2V5ID09PSBrZXkpIHtcbiAgICAgICAgbG9hZGluZ0JnbUtleSA9IG51bGw7XG4gICAgICB9XG4gICAgICBpZiAoZGlzcG9zZWQgfHwgZ2VuICE9PSBiZ21HZW5lcmF0aW9uIHx8ICFidWZmZXIgfHwgIWN0eCB8fCAhYmdtR2Fpbikge1xuICAgICAgICByZXR1cm47XG4gICAgICB9XG4gICAgICBpZiAoY3R4LnN0YXRlID09PSAnc3VzcGVuZGVkJykge1xuICAgICAgICBwZW5kaW5nQmdtID0ge2tleSwgb3B0c307XG4gICAgICAgIHJldHVybjtcbiAgICAgIH1cbiAgICAgIGNvbnN0IHNvdXJjZSA9IGN0eC5jcmVhdGVCdWZmZXJTb3VyY2UoKTtcbiAgICAgIGNvbnN0IGdhaW4gPSBjdHguY3JlYXRlR2FpbigpO1xuICAgICAgY29uc3QgdGFyZ2V0Vm9sID0gY2xhbXAwMShvcHRzLnZvbHVtZSA/PyAxKTtcbiAgICAgIHNvdXJjZS5idWZmZXIgPSBidWZmZXI7XG4gICAgICBzb3VyY2UubG9vcCA9IG9wdHMubG9vcCA/PyB0cnVlO1xuICAgICAgc291cmNlLmNvbm5lY3QoZ2Fpbik7XG4gICAgICBnYWluLmNvbm5lY3QoYmdtR2Fpbik7XG4gICAgICBjb25zdCBmYWRlTXMgPSBNYXRoLm1heCgwLCBvcHRzLmZhZGVNcyA/PyAwKTtcbiAgICAgIGlmIChmYWRlTXMgPiAwICYmIGdhaW4uZ2Fpbi5saW5lYXJSYW1wVG9WYWx1ZUF0VGltZSkge1xuICAgICAgICBjb25zdCB0ID0gY3R4LmN1cnJlbnRUaW1lO1xuICAgICAgICBnYWluLmdhaW4uc2V0VmFsdWVBdFRpbWU/LigwLCB0KTtcbiAgICAgICAgZ2Fpbi5nYWluLmxpbmVhclJhbXBUb1ZhbHVlQXRUaW1lKHRhcmdldFZvbCwgdCArIGZhZGVNcyAvIDEwMDApO1xuICAgICAgfSBlbHNlIHtcbiAgICAgICAgZ2Fpbi5nYWluLnZhbHVlID0gdGFyZ2V0Vm9sO1xuICAgICAgfVxuICAgICAgc291cmNlLm9uZW5kZWQgPSAoKSA9PiB7XG4gICAgICAgIGlmIChjdXJyZW50QmdtPy5zb3VyY2UgPT09IHNvdXJjZSkge1xuICAgICAgICAgIGN1cnJlbnRCZ20gPSBudWxsO1xuICAgICAgICB9XG4gICAgICB9O1xuICAgICAgc291cmNlLnN0YXJ0KCk7XG4gICAgICBjdXJyZW50QmdtID0ge2tleSwgc291cmNlLCBnYWlufTtcbiAgICB9KTtcbiAgfVxuXG4gIGZ1bmN0aW9uIHBsYXlCZ20oa2V5T3JVcmw6IHN0cmluZywgb3B0czogQmdtUGxheU9wdGlvbnMgPSB7fSk6IHZvaWQge1xuICAgIGlmIChkaXNwb3NlZCkgcmV0dXJuO1xuICAgIGlmIChjdXJyZW50QmdtPy5rZXkgPT09IGtleU9yVXJsIHx8IGxvYWRpbmdCZ21LZXkgPT09IGtleU9yVXJsKSByZXR1cm47XG4gICAgc3RvcEJnbShvcHRzLmZhZGVNcyA/PyAwKTtcbiAgICBjb25zdCBnZW4gPSArK2JnbUdlbmVyYXRpb247XG4gICAgY29uc3QgYXVkaW9DdHggPSBlbnN1cmVDb250ZXh0KCk7XG4gICAgaWYgKCFhdWRpb0N0eCB8fCBhdWRpb0N0eC5zdGF0ZSA9PT0gJ3N1c3BlbmRlZCcpIHtcbiAgICAgIHBlbmRpbmdCZ20gPSB7a2V5OiBrZXlPclVybCwgb3B0c307XG4gICAgICByZXR1cm47XG4gICAgfVxuICAgIHN0YXJ0QmdtTm93KGtleU9yVXJsLCBvcHRzLCBnZW4pO1xuICB9XG5cbiAgYXN5bmMgZnVuY3Rpb24gdW5sb2NrKCk6IFByb21pc2U8dm9pZD4ge1xuICAgIGlmIChkaXNwb3NlZCkgcmV0dXJuO1xuICAgIGNvbnN0IGF1ZGlvQ3R4ID0gZW5zdXJlQ29udGV4dCgpO1xuICAgIGlmICghYXVkaW9DdHgpIHJldHVybjtcbiAgICBpZiAoYXVkaW9DdHguc3RhdGUgPT09ICdzdXNwZW5kZWQnKSB7XG4gICAgICB0cnkge1xuICAgICAgICBhd2FpdCBhdWRpb0N0eC5yZXN1bWUoKTtcbiAgICAgIH0gY2F0Y2gge1xuICAgICAgICByZXR1cm47XG4gICAgICB9XG4gICAgfVxuICAgIGlmIChhdWRpb0N0eC5zdGF0ZSA9PT0gJ3J1bm5pbmcnKSB7XG4gICAgICBhYm9ydC5hYm9ydCgpO1xuICAgICAgaWYgKHBlbmRpbmdCZ20gJiYgIWRpc3Bvc2VkKSB7XG4gICAgICAgIGNvbnN0IHtrZXksIG9wdHN9ID0gcGVuZGluZ0JnbTtcbiAgICAgICAgcGVuZGluZ0JnbSA9IG51bGw7XG4gICAgICAgIHN0YXJ0QmdtTm93KGtleSwgb3B0cywgYmdtR2VuZXJhdGlvbik7XG4gICAgICB9XG4gICAgfVxuICB9XG5cbiAgY29uc3QgYWJvcnQgPSBuZXcgQWJvcnRDb250cm9sbGVyKCk7XG4gIGNvbnN0IHdpbiA9IChnbG9iYWxUaGlzIGFzIHt3aW5kb3c/OiBXaW5kb3d9KS53aW5kb3c7XG4gIGlmICh3aW4/LmFkZEV2ZW50TGlzdGVuZXIpIHtcbiAgICBjb25zdCBvbkdlc3R1cmUgPSAoKSA9PiB7XG4gICAgICB2b2lkIHVubG9jaygpO1xuICAgIH07XG4gICAgd2luLmFkZEV2ZW50TGlzdGVuZXIoJ3BvaW50ZXJkb3duJywgb25HZXN0dXJlLCB7c2lnbmFsOiBhYm9ydC5zaWduYWx9KTtcbiAgICB3aW4uYWRkRXZlbnRMaXN0ZW5lcigna2V5ZG93bicsIG9uR2VzdHVyZSwge3NpZ25hbDogYWJvcnQuc2lnbmFsfSk7XG4gIH1cblxuICByZXR1cm4ge1xuICAgIGdldCBjb250ZXh0KCkge1xuICAgICAgcmV0dXJuIGN0eDtcbiAgICB9LFxuICAgIGdldCBiZ21HYWluKCkge1xuICAgICAgcmV0dXJuIGJnbUdhaW47XG4gICAgfSxcbiAgICBnZXQgc2Z4R2FpbigpIHtcbiAgICAgIHJldHVybiBzZnhHYWluO1xuICAgIH0sXG4gICAgdW5sb2NrLFxuICAgIGFzeW5jIGxvYWQodHJhY2tzKSB7XG4gICAgICBpZiAoZGlzcG9zZWQpIHJldHVybiB7bG9hZGVkOiBbXSwgZmFpbGVkOiBPYmplY3Qua2V5cyh0cmFja3MpfTtcbiAgICAgIGNvbnN0IGxvYWRlZDogc3RyaW5nW10gPSBbXTtcbiAgICAgIGNvbnN0IGZhaWxlZDogc3RyaW5nW10gPSBbXTtcbiAgICAgIGF3YWl0IFByb21pc2UuYWxsKFxuICAgICAgICBPYmplY3QuZW50cmllcyh0cmFja3MpLm1hcCgoW2tleSwgdXJsXSkgPT4ge1xuICAgICAgICAgIHJlZ2lzdGVyZWRLZXlzLmFkZChrZXkpO1xuICAgICAgICAgIGNvbnN0IHRhc2sgPSAoYXN5bmMgKCkgPT4ge1xuICAgICAgICAgICAgY29uc3QgYnl0ZXMgPSBhd2FpdCBmZXRjaEJ5dGVzKHVybCk7XG4gICAgICAgICAgICBpZiAoIWJ5dGVzIHx8IGRpc3Bvc2VkKSB7XG4gICAgICAgICAgICAgIGZhaWxlZC5wdXNoKGtleSk7XG4gICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIGlmIChjdHgpIHtcbiAgICAgICAgICAgICAgdHJ5IHtcbiAgICAgICAgICAgICAgICBjb25zdCBidWYgPSBhd2FpdCBjdHguZGVjb2RlQXVkaW9EYXRhKGJ5dGVzLnNsaWNlKDApKTtcbiAgICAgICAgICAgICAgICBpZiAoZGlzcG9zZWQpIHtcbiAgICAgICAgICAgICAgICAgIGZhaWxlZC5wdXNoKGtleSk7XG4gICAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICAgICAgfVxuICAgICAgICAgICAgICAgIGRlY29kZWQuc2V0KGtleSwgYnVmKTtcbiAgICAgICAgICAgICAgICBsb2FkZWQucHVzaChrZXkpO1xuICAgICAgICAgICAgICAgIHJldHVybjtcbiAgICAgICAgICAgICAgfSBjYXRjaCB7XG4gICAgICAgICAgICAgICAgZmFpbGVkLnB1c2goa2V5KTtcbiAgICAgICAgICAgICAgICByZXR1cm47XG4gICAgICAgICAgICAgIH1cbiAgICAgICAgICAgIH1cbiAgICAgICAgICAgIHJhd0J5dGVzLnNldChrZXksIGJ5dGVzKTtcbiAgICAgICAgICAgIGxvYWRlZC5wdXNoKGtleSk7XG4gICAgICAgICAgfSkoKTtcbiAgICAgICAgICBjb25zdCB0cmFja2VkID0gdGFzay5maW5hbGx5KCgpID0+IHtcbiAgICAgICAgICAgIGlmIChwZW5kaW5nTG9hZHMuZ2V0KGtleSkgPT09IHRyYWNrZWQpIHtcbiAgICAgICAgICAgICAgcGVuZGluZ0xvYWRzLmRlbGV0ZShrZXkpO1xuICAgICAgICAgICAgfVxuICAgICAgICAgIH0pO1xuICAgICAgICAgIHBlbmRpbmdMb2Fkcy5zZXQoa2V5LCB0cmFja2VkKTtcbiAgICAgICAgICByZXR1cm4gdHJhY2tlZDtcbiAgICAgICAgfSksXG4gICAgICApO1xuICAgICAgcmV0dXJuIHtsb2FkZWQsIGZhaWxlZH07XG4gICAgfSxcbiAgICBwbGF5QmdtLFxuICAgIHN0b3BCZ20sXG4gICAgcGxheVNmeChrZXlPclVybCwgb3B0cyA9IHt9KSB7XG4gICAgICBpZiAoZGlzcG9zZWQgfHwgbXV0ZWQpIHJldHVybjtcbiAgICAgIGNvbnN0IGF1ZGlvQ3R4ID0gZW5zdXJlQ29udGV4dCgpO1xuICAgICAgaWYgKCFhdWRpb0N0eCB8fCBhdWRpb0N0eC5zdGF0ZSA9PT0gJ3N1c3BlbmRlZCcgfHwgIXNmeEdhaW4pIHJldHVybjtcbiAgICAgIGNvbnN0IG1pbkdhcCA9IG9wdHMubWluR2FwTXMgPz8gZGVmYXVsdFNmeE1pbkdhcE1zO1xuICAgICAgY29uc3QgdCA9IG5vdygpO1xuICAgICAgY29uc3QgcHJldiA9IGxhc3RTZnhBdC5nZXQoa2V5T3JVcmwpO1xuICAgICAgaWYgKG1pbkdhcCA+IDAgJiYgcHJldiAhPT0gdW5kZWZpbmVkICYmIHQgLSBwcmV2IDwgbWluR2FwKSByZXR1cm47XG4gICAgICBsYXN0U2Z4QXQuc2V0KGtleU9yVXJsLCB0KTtcblxuICAgICAgdm9pZCByZXNvbHZlQnVmZmVyKGtleU9yVXJsKS50aGVuKChidWZmZXIpID0+IHtcbiAgICAgICAgaWYgKGRpc3Bvc2VkIHx8IG11dGVkIHx8ICFidWZmZXIgfHwgIWN0eCB8fCAhc2Z4R2FpbikgcmV0dXJuO1xuICAgICAgICBjb25zdCBzb3VyY2UgPSBjdHguY3JlYXRlQnVmZmVyU291cmNlKCk7XG4gICAgICAgIGNvbnN0IGdhaW4gPSBjdHguY3JlYXRlR2FpbigpO1xuICAgICAgICBzb3VyY2UuYnVmZmVyID0gYnVmZmVyO1xuICAgICAgICBjb25zdCBiYXNlUmF0ZSA9IG9wdHMucmF0ZSA/PyAxO1xuICAgICAgICBjb25zdCBqaXR0ZXIgPSBvcHRzLmppdHRlciA/PyAwO1xuICAgICAgICBpZiAoc291cmNlLnBsYXliYWNrUmF0ZSkge1xuICAgICAgICAgIHNvdXJjZS5wbGF5YmFja1JhdGUudmFsdWUgPVxuICAgICAgICAgICAgaml0dGVyID4gMFxuICAgICAgICAgICAgICA/IE1hdGgubWF4KDAuMjUsIGJhc2VSYXRlICsgKE1hdGgucmFuZG9tKCkgKiAyIC0gMSkgKiBqaXR0ZXIpXG4gICAgICAgICAgICAgIDogYmFzZVJhdGU7XG4gICAgICAgIH1cbiAgICAgICAgZ2Fpbi5nYWluLnZhbHVlID0gY2xhbXAwMShvcHRzLnZvbHVtZSA/PyAxKTtcbiAgICAgICAgc291cmNlLmNvbm5lY3QoZ2Fpbik7XG4gICAgICAgIGdhaW4uY29ubmVjdChzZnhHYWluKTtcbiAgICAgICAgc291cmNlLnN0YXJ0KCk7XG4gICAgICB9KTtcbiAgICB9LFxuICAgIHNldE11dGVkKG5leHQpIHtcbiAgICAgIG11dGVFeHBsaWNpdGx5U2V0ID0gdHJ1ZTtcbiAgICAgIG11dGVkID0gQm9vbGVhbihuZXh0KTtcbiAgICAgIHN5bmNHYWlucygpO1xuICAgICAgaWYgKG11dGVTdG9yYWdlS2V5KSB3cml0ZVNhdmVkTXV0ZShtdXRlU3RvcmFnZUtleSwgbXV0ZWQpO1xuICAgIH0sXG4gICAgdG9nZ2xlTXV0ZSgpIHtcbiAgICAgIG11dGVFeHBsaWNpdGx5U2V0ID0gdHJ1ZTtcbiAgICAgIG11dGVkID0gIW11dGVkO1xuICAgICAgc3luY0dhaW5zKCk7XG4gICAgICBpZiAobXV0ZVN0b3JhZ2VLZXkpIHdyaXRlU2F2ZWRNdXRlKG11dGVTdG9yYWdlS2V5LCBtdXRlZCk7XG4gICAgICByZXR1cm4gbXV0ZWQ7XG4gICAgfSxcbiAgICBpc011dGVkOiAoKSA9PiBtdXRlZCxcbiAgICBzZXRCZ21Wb2x1bWUodm9sdW1lKSB7XG4gICAgICBiZ21Wb2x1bWUgPSBjbGFtcDAxKHZvbHVtZSk7XG4gICAgICBzeW5jR2FpbnMoKTtcbiAgICB9LFxuICAgIHNldFNmeFZvbHVtZSh2b2x1bWUpIHtcbiAgICAgIHNmeFZvbHVtZSA9IGNsYW1wMDEodm9sdW1lKTtcbiAgICAgIHN5bmNHYWlucygpO1xuICAgIH0sXG4gICAgZGlzcG9zZSgpIHtcbiAgICAgIGRpc3Bvc2VkID0gdHJ1ZTtcbiAgICAgIHN0b3BCZ20oKTtcbiAgICAgIGFib3J0LmFib3J0KCk7XG4gICAgICBjb25zdCB0b0Nsb3NlID0gY3R4O1xuICAgICAgY3R4ID0gbnVsbDtcbiAgICAgIG1hc3RlckdhaW4gPSBudWxsO1xuICAgICAgYmdtR2FpbiA9IG51bGw7XG4gICAgICBzZnhHYWluID0gbnVsbDtcbiAgICAgIHZvaWQgdG9DbG9zZT8uY2xvc2U/LigpLmNhdGNoKCgpID0+IHt9KTtcbiAgICB9LFxuICB9O1xufVxuIiwgImltcG9ydCB7IGNyZWF0ZUF1ZGlvIH0gZnJvbSAnQHBpbGxvd2ZvcnQvd2ViLWtpdC9hdWRpbyc7XG5cbmNvbnN0IG1hbmFnZXIgPSBjcmVhdGVBdWRpbyh7XG4gIGJnbVZvbHVtZTogMC4yNCxcbiAgc2Z4Vm9sdW1lOiAwLjUyLFxuICBtdXRlU3RvcmFnZUtleTogJ2FwZXhfc3VwcGx5X211dGVkJyxcbiAgZGVmYXVsdFNmeE1pbkdhcE1zOiA0NSxcbn0pO1xuXG5sZXQgbG9hZGVkID0gZmFsc2U7XG5sZXQgYmdtU3RhcnRlZCA9IGZhbHNlO1xuXG5leHBvcnQgYXN5bmMgZnVuY3Rpb24gaW5pdEF1ZGlvQXNzZXRzKCk6IFByb21pc2U8dm9pZD4ge1xuICBpZiAobG9hZGVkKSByZXR1cm47XG4gIGxvYWRlZCA9IHRydWU7XG4gIHRyeSB7XG4gICAgYXdhaXQgbWFuYWdlci5sb2FkKHtcbiAgICAgIGJnbTogJ2Fzc2V0cy9hdWRpby9iZ21fY29ycG9yYXRlLm1wMycsXG4gICAgICBjbGljazogJ2Fzc2V0cy9hdWRpby9zZnhfY2xpY2sud2F2JyxcbiAgICAgIGNhc2g6ICdhc3NldHMvYXVkaW8vc2Z4X2Nhc2gud2F2JyxcbiAgICAgIGJ1aWxkOiAnYXNzZXRzL2F1ZGlvL3NmeF9idWlsZC53YXYnLFxuICAgICAgY29udHJhY3Q6ICdhc3NldHMvYXVkaW8vc2Z4X2NvbnRyYWN0LndhdicsXG4gICAgICByZXNlYXJjaDogJ2Fzc2V0cy9hdWRpby9zZnhfcmVzZWFyY2gud2F2JyxcbiAgICAgIGVycm9yOiAnYXNzZXRzL2F1ZGlvL3NmeF9lcnJvci53YXYnLFxuICAgIH0pO1xuICB9IGNhdGNoIHtcbiAgICAvLyBOb24tZmF0YWwgaW4gaGVhZGxlc3MgZW52aXJvbm1lbnRzXG4gIH1cbn1cblxuZXhwb3J0IGZ1bmN0aW9uIHVubG9ja0FuZFN0YXJ0QmdtKCk6IHZvaWQge1xuICB0cnkge1xuICAgIG1hbmFnZXIudW5sb2NrKCk7XG4gICAgaWYgKCFiZ21TdGFydGVkKSB7XG4gICAgICBiZ21TdGFydGVkID0gdHJ1ZTtcbiAgICAgIG1hbmFnZXIucGxheUJnbSgnYmdtJywgeyBsb29wOiB0cnVlLCB2b2x1bWU6IDAuMjIsIGZhZGVNczogNjAwIH0pO1xuICAgIH1cbiAgfSBjYXRjaCB7XG4gICAgLy8gSWdub3JlIGF1dG9wbGF5IGVycm9yc1xuICB9XG59XG5cbmV4cG9ydCBmdW5jdGlvbiBwbGF5U2Z4KGtleTogJ2NsaWNrJyB8ICdjYXNoJyB8ICdidWlsZCcgfCAnY29udHJhY3QnIHwgJ3Jlc2VhcmNoJyB8ICdlcnJvcicpOiB2b2lkIHtcbiAgdHJ5IHtcbiAgICBtYW5hZ2VyLnBsYXlTZngoa2V5LCB7IGppdHRlcjogMC4wNCB9KTtcbiAgfSBjYXRjaCB7XG4gICAgLy8gSWdub3JlIGlmIGxvY2tlZFxuICB9XG59XG5cbmV4cG9ydCBmdW5jdGlvbiB0b2dnbGVNdXRlKCk6IGJvb2xlYW4ge1xuICByZXR1cm4gbWFuYWdlci50b2dnbGVNdXRlKCk7XG59XG5cbmV4cG9ydCBmdW5jdGlvbiBpc011dGVkKCk6IGJvb2xlYW4ge1xuICByZXR1cm4gbWFuYWdlci5pc011dGVkKCk7XG59XG4iLCAiaW50ZXJmYWNlIE5vZGVQdCB7XG4gIHg6IG51bWJlcjtcbiAgeTogbnVtYmVyO1xuICB2eDogbnVtYmVyO1xuICB2eTogbnVtYmVyO1xuICBjb2xvcjogc3RyaW5nO1xufVxuXG5leHBvcnQgZnVuY3Rpb24gc3RhcnRCYWNrZ3JvdW5kQ2FudmFzKGNhbnZhczogSFRNTENhbnZhc0VsZW1lbnQpOiAoKSA9PiB2b2lkIHtcbiAgY29uc3QgY3R4ID0gY2FudmFzLmdldENvbnRleHQoJzJkJyk7XG4gIGlmICghY3R4KSByZXR1cm4gKCkgPT4ge307XG5cbiAgbGV0IHdpZHRoID0gMDtcbiAgbGV0IGhlaWdodCA9IDA7XG4gIGxldCByYWZJZCA9IDA7XG4gIGxldCB0ID0gMDtcblxuICBjb25zdCBwYWxldHRlID0gWycjMDZiNmQ0JywgJyMxMGI5ODEnLCAnI2Y1OWUwYicsICcjMzhiZGY4J107XG4gIGNvbnN0IG5vZGVzOiBOb2RlUHRbXSA9IEFycmF5LmZyb20oeyBsZW5ndGg6IDI0IH0sIChfLCBpKSA9PiAoe1xuICAgIHg6ICgoaSAqIDE3MykgJSAxMDAwKSAvIDEwMDAsXG4gICAgeTogKChpICogMjkzKSAlIDEwMDApIC8gMTAwMCxcbiAgICB2eDogKCgoaSAlIDUpIC0gMikgKiAwLjAwNCArIDAuMDAyKSAqIChpICUgMiA9PT0gMCA/IDEgOiAtMSksXG4gICAgdnk6ICgoKGkgJSAzKSAtIDEpICogMC4wMDMgKyAwLjAwMikgKiAoaSAlIDMgPT09IDAgPyAtMSA6IDEpLFxuICAgIGNvbG9yOiBwYWxldHRlW2kgJSBwYWxldHRlLmxlbmd0aF0sXG4gIH0pKTtcblxuICBjb25zdCByZXNpemUgPSAoKSA9PiB7XG4gICAgY29uc3QgZHByID0gTWF0aC5taW4od2luZG93LmRldmljZVBpeGVsUmF0aW8gfHwgMSwgMik7XG4gICAgd2lkdGggPSB3aW5kb3cuaW5uZXJXaWR0aDtcbiAgICBoZWlnaHQgPSB3aW5kb3cuaW5uZXJIZWlnaHQ7XG4gICAgY2FudmFzLndpZHRoID0gTWF0aC5tYXgoMSwgTWF0aC5mbG9vcih3aWR0aCAqIGRwcikpO1xuICAgIGNhbnZhcy5oZWlnaHQgPSBNYXRoLm1heCgxLCBNYXRoLmZsb29yKGhlaWdodCAqIGRwcikpO1xuICAgIGN0eC5zZXRUcmFuc2Zvcm0oZHByLCAwLCAwLCBkcHIsIDAsIDApO1xuICB9O1xuXG4gIHJlc2l6ZSgpO1xuICB3aW5kb3cuYWRkRXZlbnRMaXN0ZW5lcigncmVzaXplJywgcmVzaXplKTtcblxuICBjb25zdCBkcmF3ID0gKCkgPT4ge1xuICAgIHQgKz0gMC4wMTY7XG4gICAgY3R4LmNsZWFyUmVjdCgwLCAwLCB3aWR0aCwgaGVpZ2h0KTtcblxuICAgIC8vIFN1YnRsZSBkYXJrIGNvcnBvcmF0ZSBncmlkXG4gICAgY29uc3QgZ3JpZCA9IDQ4O1xuICAgIGN0eC5zdHJva2VTdHlsZSA9ICdyZ2JhKDM2LCA1MywgODQsIDAuMjQpJztcbiAgICBjdHgubGluZVdpZHRoID0gMTtcbiAgICBjdHguYmVnaW5QYXRoKCk7XG4gICAgZm9yIChsZXQgeCA9IDA7IHggPCB3aWR0aDsgeCArPSBncmlkKSB7XG4gICAgICBjdHgubW92ZVRvKHgsIDApO1xuICAgICAgY3R4LmxpbmVUbyh4LCBoZWlnaHQpO1xuICAgIH1cbiAgICBmb3IgKGxldCB5ID0gMDsgeSA8IGhlaWdodDsgeSArPSBncmlkKSB7XG4gICAgICBjdHgubW92ZVRvKDAsIHkpO1xuICAgICAgY3R4LmxpbmVUbyh3aWR0aCwgeSk7XG4gICAgfVxuICAgIGN0eC5zdHJva2UoKTtcblxuICAgIC8vIFVwZGF0ZSAmIGRyYXcgc3VwcGx5LWNoYWluIG5ldHdvcmsgbm9kZXNcbiAgICBmb3IgKGNvbnN0IG4gb2Ygbm9kZXMpIHtcbiAgICAgIG4ueCA9IChuLnggKyBuLnZ4ICogMC4wMTYgKyAxKSAlIDE7XG4gICAgICBuLnkgPSAobi55ICsgbi52eSAqIDAuMDE2ICsgMSkgJSAxO1xuICAgIH1cblxuICAgIGZvciAobGV0IGkgPSAwOyBpIDwgbm9kZXMubGVuZ3RoOyBpKyspIHtcbiAgICAgIGNvbnN0IGEgPSBub2Rlc1tpXTtcbiAgICAgIGNvbnN0IGF4ID0gYS54ICogd2lkdGg7XG4gICAgICBjb25zdCBheSA9IGEueSAqIGhlaWdodDtcbiAgICAgIGZvciAobGV0IGogPSBpICsgMTsgaiA8IG5vZGVzLmxlbmd0aDsgaisrKSB7XG4gICAgICAgIGNvbnN0IGIgPSBub2Rlc1tqXTtcbiAgICAgICAgY29uc3QgYnggPSBiLnggKiB3aWR0aDtcbiAgICAgICAgY29uc3QgYnkgPSBiLnkgKiBoZWlnaHQ7XG4gICAgICAgIGNvbnN0IGRpc3QgPSBNYXRoLmh5cG90KGF4IC0gYngsIGF5IC0gYnkpO1xuICAgICAgICBpZiAoZGlzdCA8IDE3MCkge1xuICAgICAgICAgIGNvbnN0IGFscGhhID0gKDEgLSBkaXN0IC8gMTcwKSAqIDAuMTY7XG4gICAgICAgICAgY3R4LnN0cm9rZVN0eWxlID0gYHJnYmEoNiwgMTgyLCAyMTIsICR7YWxwaGEudG9GaXhlZCgzKX0pYDtcbiAgICAgICAgICBjdHguYmVnaW5QYXRoKCk7XG4gICAgICAgICAgY3R4Lm1vdmVUbyhheCwgYXkpO1xuICAgICAgICAgIGN0eC5saW5lVG8oYngsIGJ5KTtcbiAgICAgICAgICBjdHguc3Ryb2tlKCk7XG4gICAgICAgIH1cbiAgICAgIH1cbiAgICAgIGN0eC5maWxsU3R5bGUgPSBhLmNvbG9yO1xuICAgICAgY3R4Lmdsb2JhbEFscGhhID0gMC4zNSArIDAuMTUgKiBNYXRoLnNpbih0ICogMiArIGkpO1xuICAgICAgY3R4LmJlZ2luUGF0aCgpO1xuICAgICAgY3R4LmFyYyhheCwgYXksIDIuNSwgMCwgTWF0aC5QSSAqIDIpO1xuICAgICAgY3R4LmZpbGwoKTtcbiAgICAgIGN0eC5nbG9iYWxBbHBoYSA9IDE7XG4gICAgfVxuXG4gICAgcmFmSWQgPSByZXF1ZXN0QW5pbWF0aW9uRnJhbWUoZHJhdyk7XG4gIH07XG5cbiAgcmFmSWQgPSByZXF1ZXN0QW5pbWF0aW9uRnJhbWUoZHJhdyk7XG5cbiAgcmV0dXJuICgpID0+IHtcbiAgICBjYW5jZWxBbmltYXRpb25GcmFtZShyYWZJZCk7XG4gICAgd2luZG93LnJlbW92ZUV2ZW50TGlzdGVuZXIoJ3Jlc2l6ZScsIHJlc2l6ZSk7XG4gIH07XG59XG4iLCAiaW1wb3J0IHR5cGUge1xuICBCdWlsZGluZ0NhdGVnb3J5LFxuICBCdWlsZGluZ0RlZixcbiAgUHJvZHVjdGlvblJlY2lwZSxcbiAgUmVjaXBlSW5wdXQsXG4gIFJlc291cmNlQ2F0ZWdvcnksXG4gIFJlc291cmNlRGVmLFxuICBSZXNvdXJjZUlkLFxufSBmcm9tICcuLi90eXBlcyc7XG5cbmV4cG9ydCBpbnRlcmZhY2UgUmF3QnVpbGRpbmdTcGVjIHtcbiAgaWQ6IHN0cmluZztcbiAgbmFtZTogc3RyaW5nO1xuICBzaG9ydE5hbWU/OiBzdHJpbmc7XG4gIGNhdGVnb3J5OiBCdWlsZGluZ0NhdGVnb3J5O1xuICBkZXNjcmlwdGlvbjogc3RyaW5nO1xuICBidWlsZFRpbWVIcnM6IG51bWJlcjtcbiAgd2FnZVBlckhyOiBudW1iZXI7XG4gIGNvbnN0cnVjdGlvblVuaXRzOiBudW1iZXI7XG4gIG5vdGVzPzogc3RyaW5nO1xuICBzZWxscz86IHN0cmluZ1tdO1xuICBoYXNUZXh0dXJlPzogYm9vbGVhbjtcbiAgc3BlZWRCb251c1BlckxldmVsPzogbnVtYmVyO1xuICB1cGtlZXBSZWR1Y3Rpb25QZXJMZXZlbD86IG51bWJlcjtcbiAgZXhlY0JvbnVzUGVyTGV2ZWw/OiBudW1iZXI7XG59XG5cbmV4cG9ydCBpbnRlcmZhY2UgUmF3SXRlbVNwZWMge1xuICBuYW1lOiBzdHJpbmc7XG4gIGlkPzogc3RyaW5nO1xuICBidWlsZGluZ0lkOiBzdHJpbmc7XG4gIGNhdGVnb3J5OiBSZXNvdXJjZUNhdGVnb3J5O1xuICByZWNpcGU/OiBzdHJpbmc7IC8vIGUuZy4gXCJTdGVlbCBcdTAwRDczLCBCYXR0ZXJpZXMgXHUwMEQ3NVwiXG4gIGwxVW5pdHNQZXJIb3VyOiBudW1iZXI7XG4gIHRyYW5zcG9ydFBlclVuaXQ6IG51bWJlcjtcbiAgc29sZEF0Pzogc3RyaW5nO1xuICBiYXNlUHJpY2U/OiBudW1iZXI7XG59XG5cbi8vIExlZ2FjeSBJRCBhbGlhc2VzIHNvIGV4aXN0aW5nIHNhdmVzICYgc3RhcnRlciBmYWNpbGl0aWVzIHN0YXkgMTAwJSBjb21wYXRpYmxlXG5jb25zdCBJVEVNX0lEX0FMSUFTRVM6IFJlY29yZDxzdHJpbmcsIHN0cmluZz4gPSB7XG4gIFdhdGVyOiAnd2F0ZXInLFxuICBTZWVkczogJ3NlZWRzJyxcbiAgR3JhaW46ICdncmFpbicsXG4gIEFwcGxlczogJ2FwcGxlcycsXG4gIE9yYW5nZXM6ICdvcmFuZ2VzJyxcbiAgR3JhcGVzOiAnZ3JhcGVzJyxcbiAgJ0NvZmZlZSBiZWFucyc6ICdjb2ZmZWVfYmVhbnMnLFxuICBTdWdhcmNhbmU6ICdzdWdhcl9jYW5lJyxcbiAgQ29jb2E6ICdjb2NvYScsXG4gIEZsb3VyOiAnZmxvdXInLFxuICBTdWdhcjogJ3N1Z2FyJyxcbiAgQnJlYWQ6ICdicmVhZCcsXG4gICdBcHBsZSBqdWljZSc6ICdhcHBsZV9qdWljZScsXG4gICdDb2ZmZWUgcG93ZGVyJzogJ2NvZmZlZScsXG4gIENob2NvbGF0ZTogJ2Nob2NvbGF0ZScsXG4gICdBZ3JpLVJlc2VhcmNoJzogJ3Jlc2VhcmNoJyxcbn07XG5cbmV4cG9ydCBmdW5jdGlvbiB0b0l0ZW1JZChuYW1lOiBzdHJpbmcpOiBSZXNvdXJjZUlkIHtcbiAgY29uc3QgdHJpbW1lZCA9IG5hbWUudHJpbSgpO1xuICBpZiAoSVRFTV9JRF9BTElBU0VTW3RyaW1tZWRdKSByZXR1cm4gSVRFTV9JRF9BTElBU0VTW3RyaW1tZWRdO1xuICByZXR1cm4gdHJpbW1lZFxuICAgIC50b0xvd2VyQ2FzZSgpXG4gICAgLnJlcGxhY2UoL1snXHUyMDE5XS9nLCAnJylcbiAgICAucmVwbGFjZSgvW15hLXowLTldKy9nLCAnXycpXG4gICAgLnJlcGxhY2UoL15ffF8kL2csICcnKTtcbn1cblxuY29uc3QgQ0FURUdPUllfQ09MT1JTOiBSZWNvcmQ8UmVzb3VyY2VDYXRlZ29yeSwgc3RyaW5nPiA9IHtcbiAgcmF3OiAnIzM4YmRmOCcsXG4gIGFncmljdWx0dXJlOiAnIzRhZGU4MCcsXG4gIGZvb2Q6ICcjZjU5ZTBiJyxcbiAgbWF0ZXJpYWxzOiAnIzk0YTNiOCcsXG4gIGNvbnN0cnVjdGlvbjogJyNmYjkyM2MnLFxuICBlbGVjdHJvbmljczogJyMyMmQzZWUnLFxuICBhdXRvbW90aXZlOiAnI2Y0M2Y1ZScsXG4gIGFlcm9zcGFjZTogJyM4MThjZjgnLFxuICBmYXNoaW9uOiAnI2Y0NzJiNicsXG4gIHNlYXNvbmFsOiAnI2ZhY2MxNScsXG4gIHJlc2VhcmNoOiAnI2E3OGJmYScsXG59O1xuXG5jb25zdCBCVUlMRElOR19DQVRFR09SWV9DT0xPUlM6IFJlY29yZDxCdWlsZGluZ0NhdGVnb3J5LCBzdHJpbmc+ID0ge1xuICBQcm9kdWN0aW9uOiAnIzEwYjk4MScsXG4gIFJlc2VhcmNoOiAnI2E3OGJmYScsXG4gIFNhbGVzOiAnI2VjNDg5OScsXG4gIFNlYXNvbmFsOiAnI2Y1OWUwYicsXG4gIFJlY3JlYXRpb246ICcjMjJjNTVlJyxcbiAgT3RoZXI6ICcjMDZiNmQ0Jyxcbn07XG5cbmV4cG9ydCBjb25zdCBSQVdfQlVJTERJTkdTOiBSYXdCdWlsZGluZ1NwZWNbXSA9IFtcbiAgLy8gLS0tLSBFeGlzdGluZyBUZXh0dXJlZCBDb3JlIEZhY2lsaXRpZXMgKHByZXNlcnZlZCBJRHMgZm9yIHNhdmUgY29tcGF0aWJpbGl0eSkgLS0tLVxuICB7XG4gICAgaWQ6ICdyZXNlcnZvaXInLFxuICAgIG5hbWU6ICdXYXRlciBSZXNlcnZvaXInLFxuICAgIHNob3J0TmFtZTogJ1Jlc2Vydm9pcicsXG4gICAgY2F0ZWdvcnk6ICdQcm9kdWN0aW9uJyxcbiAgICBkZXNjcmlwdGlvbjogJ1Byb2R1Y2VzIFdhdGVyIHVzaW5nIFBvd2VyIHdpdGggemVybyB0cmFuc3BvcnQgY29zdC4nLFxuICAgIGJ1aWxkVGltZUhyczogMixcbiAgICB3YWdlUGVySHI6IDM0NSxcbiAgICBjb25zdHJ1Y3Rpb25Vbml0czogNixcbiAgICBub3RlczogJzAgdHJhbnNwb3J0JyxcbiAgICBoYXNUZXh0dXJlOiB0cnVlLFxuICB9LFxuICB7XG4gICAgaWQ6ICdmYXJtJyxcbiAgICBuYW1lOiAnRmFybScsXG4gICAgc2hvcnROYW1lOiAnRmFybScsXG4gICAgY2F0ZWdvcnk6ICdQcm9kdWN0aW9uJyxcbiAgICBkZXNjcmlwdGlvbjogJ0dyb3dzIGNyb3BzLCBmcnVpdHMsIHNlZWRzLCB3b29kLCBjb3R0b24sIGNvZmZlZSwgY29jb2EsIHZlZ2V0YWJsZXMsIGFuZCBwdW1wa2lucy4nLFxuICAgIGJ1aWxkVGltZUhyczogMSxcbiAgICB3YWdlUGVySHI6IDEwMy41LFxuICAgIGNvbnN0cnVjdGlvblVuaXRzOiAyLFxuICAgIG5vdGVzOiAnU2Vhc29uYWw6IFB1bXBraW4nLFxuICAgIGhhc1RleHR1cmU6IHRydWUsXG4gIH0sXG4gIHtcbiAgICBpZDogJ3BsYW50YXRpb24nLFxuICAgIG5hbWU6ICdCaW8tR3JlZW5ob3VzZScsXG4gICAgc2hvcnROYW1lOiAnR3JlZW5ob3VzZScsXG4gICAgY2F0ZWdvcnk6ICdQcm9kdWN0aW9uJyxcbiAgICBkZXNjcmlwdGlvbjogJ0NsaW1hdGUtY29udHJvbGxlZCBmYWNpbGl0eSBmb3IgU3VnYXIgQ2FuZSwgUmF3IENvY29hLCBhbmQgSHlicmlkIEFncmktU2VlZHMuJyxcbiAgICBidWlsZFRpbWVIcnM6IDIsXG4gICAgd2FnZVBlckhyOiAxNzIuNSxcbiAgICBjb25zdHJ1Y3Rpb25Vbml0czogNSxcbiAgICBub3RlczogJ0hpZ2gtZWZmaWNpZW5jeSBncmVlbmhvdXNlJyxcbiAgICBoYXNUZXh0dXJlOiB0cnVlLFxuICB9LFxuICB7XG4gICAgaWQ6ICdtaWxsJyxcbiAgICBuYW1lOiAnTWlsbCcsXG4gICAgc2hvcnROYW1lOiAnTWlsbCcsXG4gICAgY2F0ZWdvcnk6ICdQcm9kdWN0aW9uJyxcbiAgICBkZXNjcmlwdGlvbjogJ0dyaW5kcyBncmFpbiBhbmQgY29mZmVlIGJlYW5zIGludG8gZmxvdXIsIGZvZGRlciwgYW5kIGNvZmZlZSBwb3dkZXIuJyxcbiAgICBidWlsZFRpbWVIcnM6IDMsXG4gICAgd2FnZVBlckhyOiAzNzkuNSxcbiAgICBjb25zdHJ1Y3Rpb25Vbml0czogOCxcbiAgICBub3RlczogJ1N0YW5kYXJkIHByb2R1Y3Rpb24gYnVpbGRpbmcnLFxuICAgIGhhc1RleHR1cmU6IHRydWUsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2dyb2NlcnknLFxuICAgIG5hbWU6ICdHcm9jZXJ5IFN0b3JlJyxcbiAgICBzaG9ydE5hbWU6ICdHcm9jZXJ5JyxcbiAgICBjYXRlZ29yeTogJ1NhbGVzJyxcbiAgICBkZXNjcmlwdGlvbjogJ1JldGFpbCBzdG9yZSBzZWxsaW5nIGZyZXNoIHByb2R1Y2UsIG1lYXQsIGVnZ3MsIGRyaW5rcywgYW5kIGZvb2QgaXRlbXMuJyxcbiAgICBidWlsZFRpbWVIcnM6IDEsXG4gICAgd2FnZVBlckhyOiAxMzgsXG4gICAgY29uc3RydWN0aW9uVW5pdHM6IDMsXG4gICAgbm90ZXM6ICdSZXRhaWw7IGRvZXMgbm90IHByb2R1Y2UgaXRlbXMnLFxuICAgIHNlbGxzOiBbXG4gICAgICAnQXBwbGUgY2lkZXInLFxuICAgICAgJ0FwcGxlIGp1aWNlJyxcbiAgICAgICdBcHBsZSBwaWUnLFxuICAgICAgJ0FwcGxlcycsXG4gICAgICAnQnJlYWQnLFxuICAgICAgJ0NoZWVzZScsXG4gICAgICAnQ2hvY29sYXRlJyxcbiAgICAgICdDb2ZmZWUgcG93ZGVyJyxcbiAgICAgICdFZ2dzJyxcbiAgICAgICdGcm96ZW4gcGl6emEnLFxuICAgICAgJ0dpbmdlciBiZWVyJyxcbiAgICAgICdHcmFwZXMnLFxuICAgICAgJ09yYW5nZSBqdWljZScsXG4gICAgICAnT3JhbmdlcycsXG4gICAgICAnUmFtYWRhbiBzd2VldHMnLFxuICAgICAgJ1NhdXNhZ2VzJyxcbiAgICAgICdTdGVhaycsXG4gICAgXSxcbiAgICBoYXNUZXh0dXJlOiB0cnVlLFxuICB9LFxuICB7XG4gICAgaWQ6ICdyZF9sYWInLFxuICAgIG5hbWU6ICdBZ3JpLVImRCBMYWInLFxuICAgIHNob3J0TmFtZTogJ1ImRCBMYWInLFxuICAgIGNhdGVnb3J5OiAnUmVzZWFyY2gnLFxuICAgIGRlc2NyaXB0aW9uOiAnR2VuZXJhdGVzIEFncmktUmVzZWFyY2ggdW5pdHMgdG8gdW5sb2NrIFExXHUyMDEzUTUgcXVhbGl0eSB0aWVycyBhY3Jvc3MgeW91ciBzdXBwbHkgY2hhaW4uJyxcbiAgICBidWlsZFRpbWVIcnM6IDQsXG4gICAgd2FnZVBlckhyOiA0NDguNSxcbiAgICBjb25zdHJ1Y3Rpb25Vbml0czogMjQsXG4gICAgbm90ZXM6ICcwIHRyYW5zcG9ydCcsXG4gICAgaGFzVGV4dHVyZTogdHJ1ZSxcbiAgfSxcblxuICAvLyAtLS0tIFByb2R1Y3Rpb24gQnVpbGRpbmdzICgyNCBhZGRpdGlvbmFsIGZyb20gZGF0YXNldCkgLS0tLVxuICB7XG4gICAgaWQ6ICdhZXJvc3BhY2VfZWxlY3Ryb25pY3MnLFxuICAgIG5hbWU6ICdBZXJvc3BhY2UgRWxlY3Ryb25pY3MnLFxuICAgIHNob3J0TmFtZTogJ0Flcm8gRWxlYy4nLFxuICAgIGNhdGVnb3J5OiAnUHJvZHVjdGlvbicsXG4gICAgZGVzY3JpcHRpb246ICdQcm9kdWNlcyBmbGlnaHQgY29tcHV0ZXJzLCBjb2NrcGl0cywgYXR0aXR1ZGUgY29udHJvbHMsIHF1YWRjb3B0ZXJzLCBhbmQgc2F0ZWxsaXRlcy4nLFxuICAgIGJ1aWxkVGltZUhyczogNixcbiAgICB3YWdlUGVySHI6IDcyNC41LFxuICAgIGNvbnN0cnVjdGlvblVuaXRzOiA0MSxcbiAgICBub3RlczogJ1N0YW5kYXJkIHByb2R1Y3Rpb24gYnVpbGRpbmcnLFxuICB9LFxuICB7XG4gICAgaWQ6ICdhZXJvc3BhY2VfZmFjdG9yeScsXG4gICAgbmFtZTogJ0Flcm9zcGFjZSBGYWN0b3J5JyxcbiAgICBzaG9ydE5hbWU6ICdBZXJvIEZhY3QuJyxcbiAgICBjYXRlZ29yeTogJ1Byb2R1Y3Rpb24nLFxuICAgIGRlc2NyaXB0aW9uOiAnQnVpbGRzIG1ham9yIGFpcmZyYW1lIGFuZCByb2NrZXQgc2VjdGlvbnMgKGZ1c2VsYWdlLCB3aW5nLCB0YW5rLCBib29zdGVyLCBzdGFyc2hpcCkuJyxcbiAgICBidWlsZFRpbWVIcnM6IDYsXG4gICAgd2FnZVBlckhyOiA1ODYuNSxcbiAgICBjb25zdHJ1Y3Rpb25Vbml0czogMzEsXG4gICAgbm90ZXM6ICdTdGFuZGFyZCBwcm9kdWN0aW9uIGJ1aWxkaW5nJyxcbiAgfSxcbiAge1xuICAgIGlkOiAnYmFrZXJ5JyxcbiAgICBuYW1lOiAnQmFrZXJ5JyxcbiAgICBzaG9ydE5hbWU6ICdCYWtlcnknLFxuICAgIGNhdGVnb3J5OiAnUHJvZHVjdGlvbicsXG4gICAgZGVzY3JpcHRpb246ICdCYWtlcyBicmVhZCwgYXBwbGUgcGllLCBhbmQgZG91Z2ggZnJvbSBmbG91ciwgZnJ1aXQsIGFuZCBkYWlyeS4nLFxuICAgIGJ1aWxkVGltZUhyczogNSxcbiAgICB3YWdlUGVySHI6IDQ0OC41LFxuICAgIGNvbnN0cnVjdGlvblVuaXRzOiAxMSxcbiAgICBub3RlczogJ1N0YW5kYXJkIHByb2R1Y3Rpb24gYnVpbGRpbmcnLFxuICB9LFxuICB7XG4gICAgaWQ6ICdiZXZlcmFnZV9mYWN0b3J5JyxcbiAgICBuYW1lOiAnQmV2ZXJhZ2UgRmFjdG9yeScsXG4gICAgc2hvcnROYW1lOiAnQmV2ZXJhZ2UnLFxuICAgIGNhdGVnb3J5OiAnUHJvZHVjdGlvbicsXG4gICAgZGVzY3JpcHRpb246ICdQcm9kdWNlcyBqdWljZSwgY2lkZXIsIGdpbmdlciBiZWVyLCBhbmQgZXRoYW5vbCAoYmlvZnVlbCkuJyxcbiAgICBidWlsZFRpbWVIcnM6IDIsXG4gICAgd2FnZVBlckhyOiAyNDEuNSxcbiAgICBjb25zdHJ1Y3Rpb25Vbml0czogNCxcbiAgICBub3RlczogJ0xpc3RlZCB1bmRlciBGb29kICYgRW5lcmd5JyxcbiAgfSxcbiAge1xuICAgIGlkOiAnY2FyX2ZhY3RvcnknLFxuICAgIG5hbWU6ICdDYXIgRmFjdG9yeScsXG4gICAgc2hvcnROYW1lOiAnQ2FyIEZhY3QuJyxcbiAgICBjYXRlZ29yeTogJ1Byb2R1Y3Rpb24nLFxuICAgIGRlc2NyaXB0aW9uOiAnTWFudWZhY3R1cmVzIGludGVyaW9ycywgY2FyIGJvZGllcywgY2FycywgdHJ1Y2tzLCBhbmQgYnVsbGRvemVycy4nLFxuICAgIGJ1aWxkVGltZUhyczogNixcbiAgICB3YWdlUGVySHI6IDQ0OC41LFxuICAgIGNvbnN0cnVjdGlvblVuaXRzOiAyNyxcbiAgICBub3RlczogJ1N0YW5kYXJkIHByb2R1Y3Rpb24gYnVpbGRpbmcnLFxuICB9LFxuICB7XG4gICAgaWQ6ICdjYXRlcmluZycsXG4gICAgbmFtZTogJ0NhdGVyaW5nJyxcbiAgICBzaG9ydE5hbWU6ICdDYXRlcmluZycsXG4gICAgY2F0ZWdvcnk6ICdQcm9kdWN0aW9uJyxcbiAgICBkZXNjcmlwdGlvbjogJ1ByZXBhcmVzIHJlYWR5LW1hZGUgZGlzaGVzLCBzYXVjZXMsIGNvY2t0YWlscywgc2FsYWRzLCBhbmQgc291cHMgZm9yIHJlc3RhdXJhbnRzLicsXG4gICAgYnVpbGRUaW1lSHJzOiA0LFxuICAgIHdhZ2VQZXJIcjogNjU1LjUsXG4gICAgY29uc3RydWN0aW9uVW5pdHM6IDMwLFxuICAgIG5vdGVzOiAnUHJpbWFyeSBzdXBwbGllciBmb3IgUmVzdGF1cmFudHMnLFxuICB9LFxuICB7XG4gICAgaWQ6ICdjb25jcmV0ZV9wbGFudCcsXG4gICAgbmFtZTogJ0NvbmNyZXRlIFBsYW50JyxcbiAgICBzaG9ydE5hbWU6ICdDb25jcmV0ZScsXG4gICAgY2F0ZWdvcnk6ICdQcm9kdWN0aW9uJyxcbiAgICBkZXNjcmlwdGlvbjogJ1Byb2R1Y2VzIGJyaWNrcywgY2VtZW50LCBhbmQgcmVpbmZvcmNlZCBjb25jcmV0ZSBmb3IgY29uc3RydWN0aW9uLicsXG4gICAgYnVpbGRUaW1lSHJzOiA1LFxuICAgIHdhZ2VQZXJIcjogMzc5LjUsXG4gICAgY29uc3RydWN0aW9uVW5pdHM6IDE3LFxuICAgIG5vdGVzOiAnU3RhbmRhcmQgcHJvZHVjdGlvbiBidWlsZGluZycsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2NvbnN0cnVjdGlvbl9mYWN0b3J5JyxcbiAgICBuYW1lOiAnQ29uc3RydWN0aW9uIEZhY3RvcnknLFxuICAgIHNob3J0TmFtZTogJ0NvbnN0LiBGYWN0LicsXG4gICAgY2F0ZWdvcnk6ICdQcm9kdWN0aW9uJyxcbiAgICBkZXNjcmlwdGlvbjogJ1Byb2R1Y2VzIHBsYW5rcywgc3RlZWwgYmVhbXMsIHdpbmRvd3MsIGFuZCB0b29scyBmb3IgY29uc3RydWN0aW9uIGFuZCByZXRhaWwuJyxcbiAgICBidWlsZFRpbWVIcnM6IDYsXG4gICAgd2FnZVBlckhyOiA0ODMsXG4gICAgY29uc3RydWN0aW9uVW5pdHM6IDIxLFxuICAgIG5vdGVzOiAnU3RhbmRhcmQgcHJvZHVjdGlvbiBidWlsZGluZycsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2VsZWN0cm9uaWNzX2ZhY3RvcnknLFxuICAgIG5hbWU6ICdFbGVjdHJvbmljcyBGYWN0b3J5JyxcbiAgICBzaG9ydE5hbWU6ICdFbGVjLiBGYWN0LicsXG4gICAgY2F0ZWdvcnk6ICdQcm9kdWN0aW9uJyxcbiAgICBkZXNjcmlwdGlvbjogJ1Byb2R1Y2VzIGNoaXBzLCBkaXNwbGF5cywgYmF0dGVyaWVzLCBjb25zdW1lciBlbGVjdHJvbmljcywgcm9ib3RzLCBhbmQgc2Vhc29uYWwgamFjayBvXFwnbGFudGVybnMuJyxcbiAgICBidWlsZFRpbWVIcnM6IDUsXG4gICAgd2FnZVBlckhyOiAzNzkuNSxcbiAgICBjb25zdHJ1Y3Rpb25Vbml0czogMjQsXG4gICAgbm90ZXM6ICdJbmNsdWRlcyBzZWFzb25hbCBIYWxsb3dlZW4gaXRlbScsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2ZhY3RvcnknLFxuICAgIG5hbWU6ICdGYWN0b3J5JyxcbiAgICBzaG9ydE5hbWU6ICdGYWN0b3J5JyxcbiAgICBjYXRlZ29yeTogJ1Byb2R1Y3Rpb24nLFxuICAgIGRlc2NyaXB0aW9uOiAnUHJvZHVjZXMgc2lsaWNvbiwgY2hlbWljYWxzLCBhbHVtaW5pdW0sIHN0ZWVsLCBnbGFzcywgZ29sZCBiYXJzLCBjYXJib24gY29tcG9zaXRlLCBhbmQgWG1hcyBpdGVtcy4nLFxuICAgIGJ1aWxkVGltZUhyczogMyxcbiAgICB3YWdlUGVySHI6IDQxNCxcbiAgICBjb25zdHJ1Y3Rpb25Vbml0czogMTQsXG4gICAgbm90ZXM6ICdJbmNsdWRlcyBzZWFzb25hbCBYbWFzIGl0ZW1zJyxcbiAgfSxcbiAge1xuICAgIGlkOiAnZmFzaGlvbl9mYWN0b3J5JyxcbiAgICBuYW1lOiAnRmFzaGlvbiBGYWN0b3J5JyxcbiAgICBzaG9ydE5hbWU6ICdGYXNoaW9uJyxcbiAgICBjYXRlZ29yeTogJ1Byb2R1Y3Rpb24nLFxuICAgIGRlc2NyaXB0aW9uOiAnTWFudWZhY3R1cmVzIGZhYnJpYywgY2xvdGhpbmcsIGZvb3R3ZWFyLCBoYW5kYmFncywgamV3ZWxyeSwgYW5kIHNlYXNvbmFsIHdpdGNoIGNvc3R1bWVzLicsXG4gICAgYnVpbGRUaW1lSHJzOiAyLFxuICAgIHdhZ2VQZXJIcjogMTM4LFxuICAgIGNvbnN0cnVjdGlvblVuaXRzOiA0LFxuICAgIG5vdGVzOiAnSW5jbHVkZXMgc2Vhc29uYWwgSGFsbG93ZWVuIGl0ZW0nLFxuICB9LFxuICB7XG4gICAgaWQ6ICdmb29kX3Byb2Nlc3NpbmdfcGxhbnQnLFxuICAgIG5hbWU6ICdGb29kIFByb2Nlc3NpbmcgUGxhbnQnLFxuICAgIHNob3J0TmFtZTogJ0Zvb2QgUGxhbnQnLFxuICAgIGNhdGVnb3J5OiAnUHJvZHVjdGlvbicsXG4gICAgZGVzY3JpcHRpb246ICdQcm9kdWNlcyBwcm9jZXNzZWQgZm9vZHMsIGRhaXJ5LCBzdWdhciwgY2hvY29sYXRlLCBvaWwsIGFuZCBzZWFzb25hbCBzd2VldHMuJyxcbiAgICBidWlsZFRpbWVIcnM6IDYsXG4gICAgd2FnZVBlckhyOiAzNzkuNSxcbiAgICBjb25zdHJ1Y3Rpb25Vbml0czogMjUsXG4gICAgbm90ZXM6ICdJbmNsdWRlcyBzZWFzb25hbCBFYXN0ZXIvUmFtYWRhbi9TdW1tZXIgaXRlbXMnLFxuICB9LFxuICB7XG4gICAgaWQ6ICdmb3Jlc3RfbnVyc2VyeScsXG4gICAgbmFtZTogJ0ZvcmVzdCBOdXJzZXJ5JyxcbiAgICBzaG9ydE5hbWU6ICdOdXJzZXJ5JyxcbiAgICBjYXRlZ29yeTogJ1Byb2R1Y3Rpb24nLFxuICAgIGRlc2NyaXB0aW9uOiAnR3Jvd3Mgc2Vhc29uYWwgQ2hyaXN0bWFzIHRyZWVzOyBsb25nZXIgZ3Jvd3RoIGR1cmF0aW9uIGluY3JlYXNlcyBxdWFsaXR5LicsXG4gICAgYnVpbGRUaW1lSHJzOiAyLFxuICAgIHdhZ2VQZXJIcjogNzkuMzUsXG4gICAgY29uc3RydWN0aW9uVW5pdHM6IDUsXG4gICAgbm90ZXM6ICdTZWFzb25hbCAoWC1tYXMpJyxcbiAgfSxcbiAge1xuICAgIGlkOiAnZ2VuZXJhbF9jb250cmFjdG9yJyxcbiAgICBuYW1lOiAnR2VuZXJhbCBDb250cmFjdG9yJyxcbiAgICBzaG9ydE5hbWU6ICdDb250cmFjdG9yJyxcbiAgICBjYXRlZ29yeTogJ1Byb2R1Y3Rpb24nLFxuICAgIGRlc2NyaXB0aW9uOiAnTWFudWZhY3R1cmVzIGNvbnN0cnVjdGlvbiB1bml0cyB1c2VkIHRvIGJ1aWxkIGFuZCB1cGdyYWRlIGFsbCBidWlsZGluZ3MuJyxcbiAgICBidWlsZFRpbWVIcnM6IDIsXG4gICAgd2FnZVBlckhyOiAzNDUsXG4gICAgY29uc3RydWN0aW9uVW5pdHM6IDE0LFxuICAgIG5vdGVzOiAnU3RhbmRhcmQgcHJvZHVjdGlvbiBidWlsZGluZycsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2hhbmdhcicsXG4gICAgbmFtZTogJ0hhbmdhcicsXG4gICAgc2hvcnROYW1lOiAnSGFuZ2FyJyxcbiAgICBjYXRlZ29yeTogJ1Byb2R1Y3Rpb24nLFxuICAgIGRlc2NyaXB0aW9uOiAnQXNzZW1ibGVzIGp1bWJvIGpldHMsIGx1eHVyeSBqZXRzLCBhbmQgc2luZ2xlIGVuZ2luZSBwbGFuZXMuJyxcbiAgICBidWlsZFRpbWVIcnM6IDMsXG4gICAgd2FnZVBlckhyOiA3NTksXG4gICAgY29uc3RydWN0aW9uVW5pdHM6IDI5LFxuICAgIG5vdGVzOiAnU3RhbmRhcmQgcHJvZHVjdGlvbiBidWlsZGluZycsXG4gIH0sXG4gIHtcbiAgICBpZDogJ21pbmUnLFxuICAgIG5hbWU6ICdNaW5lJyxcbiAgICBzaG9ydE5hbWU6ICdNaW5lJyxcbiAgICBjYXRlZ29yeTogJ1Byb2R1Y3Rpb24nLFxuICAgIGRlc2NyaXB0aW9uOiAnRXh0cmFjdHMgcmF3IG1pbmVyYWxzLCBiYXV4aXRlLCBpcm9uIG9yZSwgYW5kIGdvbGQgb3JlIGZyb20gdGhlIGdyb3VuZC4nLFxuICAgIGJ1aWxkVGltZUhyczogNCxcbiAgICB3YWdlUGVySHI6IDI3NixcbiAgICBjb25zdHJ1Y3Rpb25Vbml0czogNyxcbiAgICBub3RlczogJ0FidW5kYW5jZSBhZmZlY3RzIG91dHB1dCBzcGVlZCcsXG4gIH0sXG4gIHtcbiAgICBpZDogJ29pbF9yaWcnLFxuICAgIG5hbWU6ICdPaWwgUmlnJyxcbiAgICBzaG9ydE5hbWU6ICdPaWwgUmlnJyxcbiAgICBjYXRlZ29yeTogJ1Byb2R1Y3Rpb24nLFxuICAgIGRlc2NyaXB0aW9uOiAnRXh0cmFjdHMgY3J1ZGUgb2lsIGFuZCBtZXRoYW5lIGZyb20gdW5kZXJncm91bmQgd2VsbHMuJyxcbiAgICBidWlsZFRpbWVIcnM6IDQsXG4gICAgd2FnZVBlckhyOiA1MTcuNSxcbiAgICBjb25zdHJ1Y3Rpb25Vbml0czogMjAsXG4gICAgbm90ZXM6ICdBYnVuZGFuY2UgYWZmZWN0cyBvdXRwdXQgc3BlZWQnLFxuICB9LFxuICB7XG4gICAgaWQ6ICdwb3dlcl9wbGFudCcsXG4gICAgbmFtZTogJ1Bvd2VyIFBsYW50JyxcbiAgICBzaG9ydE5hbWU6ICdQb3dlciBQbGFudCcsXG4gICAgY2F0ZWdvcnk6ICdQcm9kdWN0aW9uJyxcbiAgICBkZXNjcmlwdGlvbjogJ0dlbmVyYXRlcyBlbGVjdHJpY2l0eSAoUG93ZXIpIHdpdGggemVybyByYXcgbWF0ZXJpYWwgaW5wdXRzIGFuZCBubyB0cmFuc3BvcnQgY29zdC4nLFxuICAgIGJ1aWxkVGltZUhyczogMyxcbiAgICB3YWdlUGVySHI6IDQxNCxcbiAgICBjb25zdHJ1Y3Rpb25Vbml0czogMTUsXG4gICAgbm90ZXM6ICdObyBpbnB1dHM7IDAgdHJhbnNwb3J0JyxcbiAgfSxcbiAge1xuICAgIGlkOiAncHJvcHVsc2lvbl9mYWN0b3J5JyxcbiAgICBuYW1lOiAnUHJvcHVsc2lvbiBGYWN0b3J5JyxcbiAgICBzaG9ydE5hbWU6ICdQcm9wdWxzaW9uJyxcbiAgICBjYXRlZ29yeTogJ1Byb2R1Y3Rpb24nLFxuICAgIGRlc2NyaXB0aW9uOiAnTWFudWZhY3R1cmVzIGNvbWJ1c3Rpb24vamV0L3JvY2tldCBlbmdpbmVzLCBlbGVjdHJpYyBtb3RvcnMsIGJvb3N0ZXJzLCBhbmQgaW9uIGRyaXZlcy4nLFxuICAgIGJ1aWxkVGltZUhyczogNyxcbiAgICB3YWdlUGVySHI6IDYyMSxcbiAgICBjb25zdHJ1Y3Rpb25Vbml0czogMzAsXG4gICAgbm90ZXM6ICdTdGFuZGFyZCBwcm9kdWN0aW9uIGJ1aWxkaW5nJyxcbiAgfSxcbiAge1xuICAgIGlkOiAncXVhcnJ5JyxcbiAgICBuYW1lOiAnUXVhcnJ5JyxcbiAgICBzaG9ydE5hbWU6ICdRdWFycnknLFxuICAgIGNhdGVnb3J5OiAnUHJvZHVjdGlvbicsXG4gICAgZGVzY3JpcHRpb246ICdFeHRyYWN0cyBzYW5kLCBjbGF5LCBhbmQgbGltZXN0b25lIGZyb20gdGhlIGdyb3VuZC4nLFxuICAgIGJ1aWxkVGltZUhyczogMyxcbiAgICB3YWdlUGVySHI6IDI3NixcbiAgICBjb25zdHJ1Y3Rpb25Vbml0czogNyxcbiAgICBub3RlczogJ0FidW5kYW5jZSBhZmZlY3RzIG91dHB1dCBzcGVlZCcsXG4gIH0sXG4gIHtcbiAgICBpZDogJ3JhbmNoJyxcbiAgICBuYW1lOiAnUmFuY2gnLFxuICAgIHNob3J0TmFtZTogJ1JhbmNoJyxcbiAgICBjYXRlZ29yeTogJ1Byb2R1Y3Rpb24nLFxuICAgIGRlc2NyaXB0aW9uOiAnUmFpc2VzIGxpdmVzdG9jayBhbmQgcHJvZHVjZXMgZWdncywgbWlsaywgbGVhdGhlciwgY293cywgYW5kIHBpZ3MuJyxcbiAgICBidWlsZFRpbWVIcnM6IDIsXG4gICAgd2FnZVBlckhyOiAxMzgsXG4gICAgY29uc3RydWN0aW9uVW5pdHM6IDMsXG4gICAgbm90ZXM6ICdTdGFuZGFyZCBwcm9kdWN0aW9uIGJ1aWxkaW5nJyxcbiAgfSxcbiAge1xuICAgIGlkOiAncmVmaW5lcnknLFxuICAgIG5hbWU6ICdSZWZpbmVyeScsXG4gICAgc2hvcnROYW1lOiAnUmVmaW5lcnknLFxuICAgIGNhdGVnb3J5OiAnUHJvZHVjdGlvbicsXG4gICAgZGVzY3JpcHRpb246ICdSZWZpbmVzIGNydWRlIG9pbCBhbmQgbWV0aGFuZSBpbnRvIGZ1ZWxzLCBwbGFzdGljLCBjYXJib24gZmliZXJzLCBhbmQgcm9ja2V0IGZ1ZWwuJyxcbiAgICBidWlsZFRpbWVIcnM6IDQsXG4gICAgd2FnZVBlckhyOiA0ODMsXG4gICAgY29uc3RydWN0aW9uVW5pdHM6IDIwLFxuICAgIG5vdGVzOiAnU3RhbmRhcmQgcHJvZHVjdGlvbiBidWlsZGluZycsXG4gIH0sXG4gIHtcbiAgICBpZDogJ3NoaXBwaW5nX2RlcG90JyxcbiAgICBuYW1lOiAnU2hpcHBpbmcgRGVwb3QnLFxuICAgIHNob3J0TmFtZTogJ1NoaXBwaW5nJyxcbiAgICBjYXRlZ29yeTogJ1Byb2R1Y3Rpb24nLFxuICAgIGRlc2NyaXB0aW9uOiAnUHJvZHVjZXMgVHJhbnNwb3J0IHVuaXRzIHJlcXVpcmVkIHRvIHNoaXAgcGh5c2ljYWwgZ29vZHMgb24gdGhlIEV4Y2hhbmdlL2NvbnRyYWN0cy4nLFxuICAgIGJ1aWxkVGltZUhyczogMyxcbiAgICB3YWdlUGVySHI6IDMxMC41LFxuICAgIGNvbnN0cnVjdGlvblVuaXRzOiAxNSxcbiAgICBub3RlczogJ1VzZXMgUG93ZXIgJiBEaWVzZWwnLFxuICB9LFxuICB7XG4gICAgaWQ6ICdzbGF1Z2h0ZXJob3VzZScsXG4gICAgbmFtZTogJ1NsYXVnaHRlcmhvdXNlJyxcbiAgICBzaG9ydE5hbWU6ICdTbGF1Z2h0ZXIuJyxcbiAgICBjYXRlZ29yeTogJ1Byb2R1Y3Rpb24nLFxuICAgIGRlc2NyaXB0aW9uOiAnUHJvY2Vzc2VzIGxpdmVzdG9jayAoY293cywgcGlncykgaW50byBtZWF0IHByb2R1Y3RzLicsXG4gICAgYnVpbGRUaW1lSHJzOiA0LFxuICAgIHdhZ2VQZXJIcjogNDE0LFxuICAgIGNvbnN0cnVjdGlvblVuaXRzOiA2LFxuICAgIG5vdGVzOiAnU3RhbmRhcmQgcHJvZHVjdGlvbiBidWlsZGluZycsXG4gIH0sXG4gIHtcbiAgICBpZDogJ3ZlcnRpY2FsX2ludGVncmF0aW9uX2ZhY2lsaXR5JyxcbiAgICBuYW1lOiAnVmVydGljYWwgSW50ZWdyYXRpb24gRmFjaWxpdHknLFxuICAgIHNob3J0TmFtZTogJ1ZJRicsXG4gICAgY2F0ZWdvcnk6ICdQcm9kdWN0aW9uJyxcbiAgICBkZXNjcmlwdGlvbjogJ0Fzc2VtYmxlcyBjb21wbGV0ZSBzdWItb3JiaXRhbCByb2NrZXRzIGFuZCBCRlJzIGZyb20gYWVyb3NwYWNlIG1vZHVsZXMuJyxcbiAgICBidWlsZFRpbWVIcnM6IDMsXG4gICAgd2FnZVBlckhyOiA3NTksXG4gICAgY29uc3RydWN0aW9uVW5pdHM6IDMzLFxuICAgIG5vdGVzOiAnU3RhbmRhcmQgcHJvZHVjdGlvbiBidWlsZGluZycsXG4gIH0sXG5cbiAgLy8gLS0tLSBSZXNlYXJjaCBCdWlsZGluZ3MgKDkgZnJvbSBkYXRhc2V0KSAtLS0tXG4gIHtcbiAgICBpZDogJ2F1dG9tb3RpdmVfcmQnLFxuICAgIG5hbWU6ICdBdXRvbW90aXZlIFImRCcsXG4gICAgc2hvcnROYW1lOiAnQXV0byBSJkQnLFxuICAgIGNhdGVnb3J5OiAnUmVzZWFyY2gnLFxuICAgIGRlc2NyaXB0aW9uOiAnUHJvZHVjZXMgQXV0b21vdGl2ZSByZXNlYXJjaCB1bml0cyB0byBpbXByb3ZlIGF1dG9tb3RpdmUgcHJvZHVjdCBxdWFsaXR5LicsXG4gICAgYnVpbGRUaW1lSHJzOiA2LFxuICAgIHdhZ2VQZXJIcjogNTUyLFxuICAgIGNvbnN0cnVjdGlvblVuaXRzOiA0MCxcbiAgICBub3RlczogJzAgdHJhbnNwb3J0JyxcbiAgfSxcbiAge1xuICAgIGlkOiAnYnJlZWRpbmdfbGFib3JhdG9yeScsXG4gICAgbmFtZTogJ0JyZWVkaW5nIExhYm9yYXRvcnknLFxuICAgIHNob3J0TmFtZTogJ0JyZWVkaW5nIExhYicsXG4gICAgY2F0ZWdvcnk6ICdSZXNlYXJjaCcsXG4gICAgZGVzY3JpcHRpb246ICdQcm9kdWNlcyBCcmVlZGluZyByZXNlYXJjaCB1bml0cyB0byBpbXByb3ZlIGxpdmVzdG9jayBhbmQgcmFuY2ggcHJvZHVjdCBxdWFsaXR5LicsXG4gICAgYnVpbGRUaW1lSHJzOiA1LFxuICAgIHdhZ2VQZXJIcjogNDE0LFxuICAgIGNvbnN0cnVjdGlvblVuaXRzOiAyOCxcbiAgICBub3RlczogJzAgdHJhbnNwb3J0JyxcbiAgfSxcbiAge1xuICAgIGlkOiAnY2hlbWlzdHJ5X2xhYm9yYXRvcnknLFxuICAgIG5hbWU6ICdDaGVtaXN0cnkgTGFib3JhdG9yeScsXG4gICAgc2hvcnROYW1lOiAnQ2hlbSBMYWInLFxuICAgIGNhdGVnb3J5OiAnUmVzZWFyY2gnLFxuICAgIGRlc2NyaXB0aW9uOiAnUHJvZHVjZXMgQ2hlbWlzdHJ5IHJlc2VhcmNoIGFuZCBNYXRlcmlhbHMgcmVzZWFyY2ggdW5pdHMuJyxcbiAgICBidWlsZFRpbWVIcnM6IDUsXG4gICAgd2FnZVBlckhyOiA0MTQsXG4gICAgY29uc3RydWN0aW9uVW5pdHM6IDI4LFxuICAgIG5vdGVzOiAnMCB0cmFuc3BvcnQnLFxuICB9LFxuICB7XG4gICAgaWQ6ICdmYXNoaW9uX2Rlc2lnbicsXG4gICAgbmFtZTogJ0Zhc2hpb24gJiBEZXNpZ24nLFxuICAgIHNob3J0TmFtZTogJ0Zhc2hpb24gUiZEJyxcbiAgICBjYXRlZ29yeTogJ1Jlc2VhcmNoJyxcbiAgICBkZXNjcmlwdGlvbjogJ1Byb2R1Y2VzIEZhc2hpb24gcmVzZWFyY2ggdW5pdHMgdG8gaW1wcm92ZSBmYXNoaW9uIGFuZCBhcHBhcmVsIHF1YWxpdHkuJyxcbiAgICBidWlsZFRpbWVIcnM6IDIsXG4gICAgd2FnZVBlckhyOiA0NDguNSxcbiAgICBjb25zdHJ1Y3Rpb25Vbml0czogMjEsXG4gICAgbm90ZXM6ICcwIHRyYW5zcG9ydCcsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2tpdGNoZW4nLFxuICAgIG5hbWU6ICdLaXRjaGVuJyxcbiAgICBzaG9ydE5hbWU6ICdLaXRjaGVuIFImRCcsXG4gICAgY2F0ZWdvcnk6ICdSZXNlYXJjaCcsXG4gICAgZGVzY3JpcHRpb246ICdQcm9kdWNlcyBSZWNpcGVzIHJlc2VhcmNoIHVuaXRzIHRvIGltcHJvdmUgZm9vZCBhbmQgYmV2ZXJhZ2UgcXVhbGl0eS4nLFxuICAgIGJ1aWxkVGltZUhyczogNCxcbiAgICB3YWdlUGVySHI6IDUxNy41LFxuICAgIGNvbnN0cnVjdGlvblVuaXRzOiAyNCxcbiAgICBub3RlczogJzAgdHJhbnNwb3J0JyxcbiAgfSxcbiAge1xuICAgIGlkOiAnbGF1bmNoX3BhZCcsXG4gICAgbmFtZTogJ0xhdW5jaCBQYWQnLFxuICAgIHNob3J0TmFtZTogJ0xhdW5jaCBQYWQnLFxuICAgIGNhdGVnb3J5OiAnUmVzZWFyY2gnLFxuICAgIGRlc2NyaXB0aW9uOiAnTGF1bmNoZXMgcm9ja2V0cyB0byBwcm9kdWNlIEFlcm9zcGFjZSByZXNlYXJjaCB1bml0cy4nLFxuICAgIGJ1aWxkVGltZUhyczogOSxcbiAgICB3YWdlUGVySHI6IDUxNy41LFxuICAgIGNvbnN0cnVjdGlvblVuaXRzOiAzNixcbiAgICBub3RlczogJ01heCBsZXZlbDogMTA7IHJlcXVpcmVzIHJvY2tldCBsYXVuY2gnLFxuICB9LFxuICB7XG4gICAgaWQ6ICdwaHlzaWNzX2xhYm9yYXRvcnknLFxuICAgIG5hbWU6ICdQaHlzaWNzIExhYm9yYXRvcnknLFxuICAgIHNob3J0TmFtZTogJ1BoeXNpY3MgTGFiJyxcbiAgICBjYXRlZ29yeTogJ1Jlc2VhcmNoJyxcbiAgICBkZXNjcmlwdGlvbjogJ1Byb2R1Y2VzIEVuZXJneSwgTWluaW5nLCBhbmQgRWxlY3Ryb25pY3MgcmVzZWFyY2ggdW5pdHMuJyxcbiAgICBidWlsZFRpbWVIcnM6IDcsXG4gICAgd2FnZVBlckhyOiA1ODYuNSxcbiAgICBjb25zdHJ1Y3Rpb25Vbml0czogNDgsXG4gICAgbm90ZXM6ICcwIHRyYW5zcG9ydCcsXG4gIH0sXG4gIHtcbiAgICBpZDogJ3BsYW50X3Jlc2VhcmNoX2NlbnRlcicsXG4gICAgbmFtZTogJ1BsYW50IFJlc2VhcmNoIENlbnRlcicsXG4gICAgc2hvcnROYW1lOiAnUGxhbnQgUiZEJyxcbiAgICBjYXRlZ29yeTogJ1Jlc2VhcmNoJyxcbiAgICBkZXNjcmlwdGlvbjogJ1Byb2R1Y2VzIFBsYW50IHJlc2VhcmNoIHVuaXRzIHRvIGltcHJvdmUgY3JvcCBhbmQgZmFybSBwcm9kdWN0IHF1YWxpdHkuJyxcbiAgICBidWlsZFRpbWVIcnM6IDUsXG4gICAgd2FnZVBlckhyOiA0NDguNSxcbiAgICBjb25zdHJ1Y3Rpb25Vbml0czogMzAsXG4gICAgbm90ZXM6ICcwIHRyYW5zcG9ydCcsXG4gIH0sXG4gIHtcbiAgICBpZDogJ3NvZnR3YXJlX3JkJyxcbiAgICBuYW1lOiAnU29mdHdhcmUgUiZEJyxcbiAgICBzaG9ydE5hbWU6ICdTb2Z0d2FyZSBSJkQnLFxuICAgIGNhdGVnb3J5OiAnUmVzZWFyY2gnLFxuICAgIGRlc2NyaXB0aW9uOiAnUHJvZHVjZXMgU29mdHdhcmUgcmVzZWFyY2ggdW5pdHMgdXNlZCBpbiBhZHZhbmNlZCBlbGVjdHJvbmljcyBhbmQgY29tcHV0aW5nLicsXG4gICAgYnVpbGRUaW1lSHJzOiAzLFxuICAgIHdhZ2VQZXJIcjogNTg2LjUsXG4gICAgY29uc3RydWN0aW9uVW5pdHM6IDE5LFxuICAgIG5vdGVzOiAnMCB0cmFuc3BvcnQnLFxuICB9LFxuXG4gIC8vIC0tLS0gU2FsZXMgQnVpbGRpbmdzICg3IGFkZGl0aW9uYWwgKyBHcm9jZXJ5IFN0b3JlIGFib3ZlID0gOCB0b3RhbCkgLS0tLVxuICB7XG4gICAgaWQ6ICdjYXJfZGVhbGVyc2hpcCcsXG4gICAgbmFtZTogJ0NhciBEZWFsZXJzaGlwJyxcbiAgICBzaG9ydE5hbWU6ICdEZWFsZXJzaGlwJyxcbiAgICBjYXRlZ29yeTogJ1NhbGVzJyxcbiAgICBkZXNjcmlwdGlvbjogJ1JldGFpbCBkZWFsZXJzaGlwIHNlbGxpbmcgY2FycywgZS1jYXJzLCBhbmQgdHJ1Y2tzIHRvIGVuZCBjb25zdW1lcnMuJyxcbiAgICBidWlsZFRpbWVIcnM6IDMsXG4gICAgd2FnZVBlckhyOiAzNzkuNSxcbiAgICBjb25zdHJ1Y3Rpb25Vbml0czogNixcbiAgICBub3RlczogJ1JldGFpbDsgZG9lcyBub3QgcHJvZHVjZSBpdGVtcycsXG4gICAgc2VsbHM6IFsnRWNvbm9teSBjYXInLCAnRWNvbm9teSBlLWNhcicsICdMdXh1cnkgY2FyJywgJ0x1eHVyeSBlLWNhcicsICdUcnVjayddLFxuICB9LFxuICB7XG4gICAgaWQ6ICdlbGVjdHJvbmljc19zdG9yZScsXG4gICAgbmFtZTogJ0VsZWN0cm9uaWNzIFN0b3JlJyxcbiAgICBzaG9ydE5hbWU6ICdFbGVjLiBTdG9yZScsXG4gICAgY2F0ZWdvcnk6ICdTYWxlcycsXG4gICAgZGVzY3JpcHRpb246ICdSZXRhaWwgc3RvcmUgc2VsbGluZyBwaG9uZXMsIHRhYmxldHMsIGxhcHRvcHMsIG1vbml0b3JzLCBUVnMsIGFuZCBxdWFkY29wdGVycy4nLFxuICAgIGJ1aWxkVGltZUhyczogMSxcbiAgICB3YWdlUGVySHI6IDE3Mi41LFxuICAgIGNvbnN0cnVjdGlvblVuaXRzOiA1LFxuICAgIG5vdGVzOiAnUmV0YWlsOyBkb2VzIG5vdCBwcm9kdWNlIGl0ZW1zJyxcbiAgICBzZWxsczogWydMYXB0b3BzJywgJ01vbml0b3JzJywgJ1F1YWRjb3B0ZXInLCAnU21hcnQgcGhvbmVzJywgJ1RhYmxldHMnLCAnVGVsZXZpc2lvbnMnXSxcbiAgfSxcbiAge1xuICAgIGlkOiAnZmFzaGlvbl9zdG9yZScsXG4gICAgbmFtZTogJ0Zhc2hpb24gU3RvcmUnLFxuICAgIHNob3J0TmFtZTogJ0Zhc2hpb24gU3QuJyxcbiAgICBjYXRlZ29yeTogJ1NhbGVzJyxcbiAgICBkZXNjcmlwdGlvbjogJ1JldGFpbCBzdG9yZSBzZWxsaW5nIGFwcGFyZWwsIGZvb3R3ZWFyLCBoYW5kYmFncywgd2F0Y2hlcywgYW5kIG5lY2tsYWNlcy4nLFxuICAgIGJ1aWxkVGltZUhyczogMyxcbiAgICB3YWdlUGVySHI6IDMxMC41LFxuICAgIGNvbnN0cnVjdGlvblVuaXRzOiA1LFxuICAgIG5vdGVzOiAnUmV0YWlsOyBkb2VzIG5vdCBwcm9kdWNlIGl0ZW1zJyxcbiAgICBzZWxsczogWydEcmVzcycsICdHbG92ZXMnLCAnSGFuZGJhZ3MnLCAnTHV4dXJ5IHdhdGNoJywgJ05lY2tsYWNlJywgJ1NuZWFrZXJzJywgJ1N0aWxldHRvIEhlZWwnLCAnVW5kZXJ3ZWFyJ10sXG4gIH0sXG4gIHtcbiAgICBpZDogJ2dhc19zdGF0aW9uJyxcbiAgICBuYW1lOiAnR2FzIFN0YXRpb24nLFxuICAgIHNob3J0TmFtZTogJ0dhcyBTdGF0aW9uJyxcbiAgICBjYXRlZ29yeTogJ1NhbGVzJyxcbiAgICBkZXNjcmlwdGlvbjogJ1JldGFpbCBzdGF0aW9uIHNlbGxpbmcgcGV0cm9sIGFuZCBkaWVzZWwgZnVlbCB0byBlbmQgY29uc3VtZXJzLicsXG4gICAgYnVpbGRUaW1lSHJzOiAyLFxuICAgIHdhZ2VQZXJIcjogMzQ1LFxuICAgIGNvbnN0cnVjdGlvblVuaXRzOiA3LFxuICAgIG5vdGVzOiAnUmV0YWlsOyBkb2VzIG5vdCBwcm9kdWNlIGl0ZW1zJyxcbiAgICBzZWxsczogWydEaWVzZWwnLCAnUGV0cm9sJ10sXG4gIH0sXG4gIHtcbiAgICBpZDogJ2hhcmR3YXJlX3N0b3JlJyxcbiAgICBuYW1lOiAnSGFyZHdhcmUgU3RvcmUnLFxuICAgIHNob3J0TmFtZTogJ0hhcmR3YXJlJyxcbiAgICBjYXRlZ29yeTogJ1NhbGVzJyxcbiAgICBkZXNjcmlwdGlvbjogJ1JldGFpbCBzdG9yZSBzZWxsaW5nIGNvbnN0cnVjdGlvbiBtYXRlcmlhbHMgYW5kIHRvb2xzIHRvIGVuZCBjb25zdW1lcnMuJyxcbiAgICBidWlsZFRpbWVIcnM6IDQsXG4gICAgd2FnZVBlckhyOiAxNzIuNSxcbiAgICBjb25zdHJ1Y3Rpb25Vbml0czogNCxcbiAgICBub3RlczogJ1JldGFpbDsgZG9lcyBub3QgcHJvZHVjZSBpdGVtcycsXG4gICAgc2VsbHM6IFsnQnJpY2tzJywgJ0NlbWVudCcsICdQbGFua3MnLCAnVG9vbHMnLCAnV2luZG93cyddLFxuICB9LFxuICB7XG4gICAgaWQ6ICdyZXN0YXVyYW50JyxcbiAgICBuYW1lOiAnUmVzdGF1cmFudCcsXG4gICAgc2hvcnROYW1lOiAnUmVzdGF1cmFudCcsXG4gICAgY2F0ZWdvcnk6ICdTYWxlcycsXG4gICAgZGVzY3JpcHRpb246ICdTZXJ2ZXMgcHJlcGFyZWQgZGlzaGVzIGFuZCBiZXZlcmFnZXMgZGlyZWN0bHkgdG8gZGluZXJzOyByYXRpbmcgZHJpdmVzIHJldmVudWUuJyxcbiAgICBidWlsZFRpbWVIcnM6IDMsXG4gICAgd2FnZVBlckhyOiA2OTAsXG4gICAgY29uc3RydWN0aW9uVW5pdHM6IDI2LFxuICAgIG5vdGVzOiAnUmV0YWlsIGZvb2Qgc2VydmljZScsXG4gICAgc2VsbHM6IFtcbiAgICAgICdBcHBsZSBjaWRlcicsXG4gICAgICAnQXBwbGUgcGllJyxcbiAgICAgICdCcmVhZCcsXG4gICAgICAnQnV0dGVyJyxcbiAgICAgICdDaGVlc2UnLFxuICAgICAgJ0NvY2t0YWlscycsXG4gICAgICAnQ29mZmVlIHBvd2RlcicsXG4gICAgICAnR2luZ2VyIGJlZXInLFxuICAgICAgJ0hhbWJ1cmdlcicsXG4gICAgICAnTGFzYWduYScsXG4gICAgICAnTWVhdCBiYWxscycsXG4gICAgICAnTWlsaycsXG4gICAgICAnT3JhbmdlIGp1aWNlJyxcbiAgICAgICdQdW1wa2luIHNvdXAnLFxuICAgICAgJ1NhbGFkJyxcbiAgICAgICdTYW1vc2EnLFxuICAgIF0sXG4gIH0sXG4gIHtcbiAgICBpZDogJ3NhbGVzX29mZmljZXMnLFxuICAgIG5hbWU6ICdTYWxlcyBPZmZpY2VzJyxcbiAgICBzaG9ydE5hbWU6ICdTYWxlcyBPZmYuJyxcbiAgICBjYXRlZ29yeTogJ1NhbGVzJyxcbiAgICBkZXNjcmlwdGlvbjogJ0FjY2VwdHMgYW5kIGZ1bGZpbGxzIGxhcmdlIEIyQiBnb3Zlcm5tZW50L2VuZC11c2VyIG9yZGVycyBmb3IgYWVyb3NwYWNlIHByb2R1Y3RzLicsXG4gICAgYnVpbGRUaW1lSHJzOiAyLFxuICAgIHdhZ2VQZXJIcjogNTg2LjUsXG4gICAgY29uc3RydWN0aW9uVW5pdHM6IDE4LFxuICAgIG5vdGVzOiAnT3JkZXItYmFzZWQgYWVyb3NwYWNlIHNhbGVzJyxcbiAgICBzZWxsczogWydCRlInLCAnSnVtYm8gamV0JywgJ0x1eHVyeSBqZXQnLCAnU2F0ZWxsaXRlJywgJ1NpbmdsZSBlbmdpbmUgcGxhbmUnLCAnU3ViLW9yYml0YWwgcm9ja2V0J10sXG4gIH0sXG5cbiAgLy8gLS0tLSBTZWFzb25hbCBCdWlsZGluZ3MgKDQpIC0tLS1cbiAge1xuICAgIGlkOiAnaGFsbG93ZWVuX21hcmtldCcsXG4gICAgbmFtZTogJ0hhbGxvd2VlbiBNYXJrZXQnLFxuICAgIHNob3J0TmFtZTogJ0hhbGxvd2VlbicsXG4gICAgY2F0ZWdvcnk6ICdTZWFzb25hbCcsXG4gICAgZGVzY3JpcHRpb246ICdTZWFzb25hbCByZXRhaWwgc3RhbGwgc2VsbGluZyBIYWxsb3dlZW4gaXRlbXMgKFB1bXBraW4sIEphY2sgb1xcJ2xhbnRlcm4sIFdpdGNoIGNvc3R1bWUpLicsXG4gICAgYnVpbGRUaW1lSHJzOiAyLFxuICAgIHdhZ2VQZXJIcjogMjA3LFxuICAgIGNvbnN0cnVjdGlvblVuaXRzOiA0LFxuICAgIG5vdGVzOiAnU2Vhc29uYWwgcmV0YWlsJyxcbiAgICBzZWxsczogW1wiSmFjayBvJ2xhbnRlcm5cIiwgJ1B1bXBraW4nLCAnV2l0Y2ggY29zdHVtZSddLFxuICB9LFxuICB7XG4gICAgaWQ6ICdwb29sX21hcmtldCcsXG4gICAgbmFtZTogJ1Bvb2wgTWFya2V0JyxcbiAgICBzaG9ydE5hbWU6ICdQb29sIE1rdCcsXG4gICAgY2F0ZWdvcnk6ICdTZWFzb25hbCcsXG4gICAgZGVzY3JpcHRpb246ICdTZWFzb25hbCBzdW1tZXIgcmV0YWlsIHN0YWxsIHNlbGxpbmcgaWNlIGNyZWFtIChDaG9jb2xhdGUgJiBBcHBsZSBpY2UgY3JlYW0pLicsXG4gICAgYnVpbGRUaW1lSHJzOiAyLFxuICAgIHdhZ2VQZXJIcjogMjQxLjUsXG4gICAgY29uc3RydWN0aW9uVW5pdHM6IDMsXG4gICAgbm90ZXM6ICdTZWFzb25hbCByZXRhaWwnLFxuICAgIHNlbGxzOiBbJ0FwcGxlIGljZWNyZWFtJywgJ0Nob2NvbGF0ZSBpY2VjcmVhbSddLFxuICB9LFxuICB7XG4gICAgaWQ6ICdzcHJpbmdfbWFya2V0JyxcbiAgICBuYW1lOiAnU3ByaW5nIE1hcmtldCcsXG4gICAgc2hvcnROYW1lOiAnU3ByaW5nIE1rdCcsXG4gICAgY2F0ZWdvcnk6ICdTZWFzb25hbCcsXG4gICAgZGVzY3JpcHRpb246ICdTZWFzb25hbCBzcHJpbmcgcmV0YWlsIHN0YWxsIHNlbGxpbmcgRWFzdGVyIGl0ZW1zIChFYXN0ZXIgQnVubnksIENyZWFtIGVnZykuJyxcbiAgICBidWlsZFRpbWVIcnM6IDEsXG4gICAgd2FnZVBlckhyOiAyNDEuNSxcbiAgICBjb25zdHJ1Y3Rpb25Vbml0czogMixcbiAgICBub3RlczogJ1NlYXNvbmFsIHJldGFpbCcsXG4gICAgc2VsbHM6IFsnQ3JlYW0gZWdnJywgJ0Vhc3RlciBCdW5ueSddLFxuICB9LFxuICB7XG4gICAgaWQ6ICd4bWFzX21hcmtldCcsXG4gICAgbmFtZTogJ1htYXMgTWFya2V0JyxcbiAgICBzaG9ydE5hbWU6ICdYbWFzIE1rdCcsXG4gICAgY2F0ZWdvcnk6ICdTZWFzb25hbCcsXG4gICAgZGVzY3JpcHRpb246ICdTZWFzb25hbCByZXRhaWwgc3RhbGwgc2VsbGluZyBDaHJpc3RtYXMgaXRlbXMgKFhtYXMgY3JhY2tlcnMsIFhtYXMgb3JuYW1lbnQsIFRyZWUpLicsXG4gICAgYnVpbGRUaW1lSHJzOiAyLFxuICAgIHdhZ2VQZXJIcjogMjQxLjUsXG4gICAgY29uc3RydWN0aW9uVW5pdHM6IDUsXG4gICAgbm90ZXM6ICdTZWFzb25hbCByZXRhaWwnLFxuICAgIHNlbGxzOiBbJ1RyZWUnLCAnWG1hcyBjcmFja2VycycsICdYbWFzIG9ybmFtZW50J10sXG4gIH0sXG5cbiAgLy8gLS0tLSBSZWNyZWF0aW9uIEJ1aWxkaW5ncyAoMykgLS0tLVxuICB7XG4gICAgaWQ6ICdsYWtlJyxcbiAgICBuYW1lOiAnTGFrZScsXG4gICAgc2hvcnROYW1lOiAnTGFrZScsXG4gICAgY2F0ZWdvcnk6ICdSZWNyZWF0aW9uJyxcbiAgICBkZXNjcmlwdGlvbjogJ1Byb3ZpZGVzICszJSBwZXIgbGV2ZWwgY29tcGFueS13aWRlIHByb2R1Y3Rpb24gYW5kIHNhbGVzIHNwZWVkIGJvbnVzLicsXG4gICAgYnVpbGRUaW1lSHJzOiAxMixcbiAgICB3YWdlUGVySHI6IDAsXG4gICAgY29uc3RydWN0aW9uVW5pdHM6IDQwLFxuICAgIG5vdGVzOiAnQWRkcyByZWNyZWF0aW9uIHNwZWVkIGJvbnVzJyxcbiAgICBzcGVlZEJvbnVzUGVyTGV2ZWw6IDAuMDMsXG4gIH0sXG4gIHtcbiAgICBpZDogJ3BhcmsnLFxuICAgIG5hbWU6ICdQYXJrJyxcbiAgICBzaG9ydE5hbWU6ICdQYXJrJyxcbiAgICBjYXRlZ29yeTogJ1JlY3JlYXRpb24nLFxuICAgIGRlc2NyaXB0aW9uOiAnUHJvdmlkZXMgKzMlIHBlciBsZXZlbCBjb21wYW55LXdpZGUgcHJvZHVjdGlvbiBhbmQgc2FsZXMgc3BlZWQgYm9udXMuJyxcbiAgICBidWlsZFRpbWVIcnM6IDEyLFxuICAgIHdhZ2VQZXJIcjogMCxcbiAgICBjb25zdHJ1Y3Rpb25Vbml0czogNDAsXG4gICAgbm90ZXM6ICdBZGRzIHJlY3JlYXRpb24gc3BlZWQgYm9udXMnLFxuICAgIHNwZWVkQm9udXNQZXJMZXZlbDogMC4wMyxcbiAgfSxcbiAge1xuICAgIGlkOiAndGVtcGxlJyxcbiAgICBuYW1lOiAnVGVtcGxlJyxcbiAgICBzaG9ydE5hbWU6ICdUZW1wbGUnLFxuICAgIGNhdGVnb3J5OiAnUmVjcmVhdGlvbicsXG4gICAgZGVzY3JpcHRpb246ICdQcm92aWRlcyArMyUgcGVyIGxldmVsIGNvbXBhbnktd2lkZSBwcm9kdWN0aW9uIGFuZCBzYWxlcyBzcGVlZCBib251cy4nLFxuICAgIGJ1aWxkVGltZUhyczogMTIsXG4gICAgd2FnZVBlckhyOiAwLFxuICAgIGNvbnN0cnVjdGlvblVuaXRzOiA0MCxcbiAgICBub3RlczogJ0FkZHMgcmVjcmVhdGlvbiBzcGVlZCBib251cycsXG4gICAgc3BlZWRCb251c1BlckxldmVsOiAwLjAzLFxuICB9LFxuXG4gIC8vIC0tLS0gT3RoZXIgQnVpbGRpbmdzICgyKSAtLS0tXG4gIHtcbiAgICBpZDogJ2FjYWRlbXknLFxuICAgIG5hbWU6ICdBY2FkZW15JyxcbiAgICBzaG9ydE5hbWU6ICdBY2FkZW15JyxcbiAgICBjYXRlZ29yeTogJ090aGVyJyxcbiAgICBkZXNjcmlwdGlvbjogJ1RyYWlucyBleGVjdXRpdmVzIGZhc3RlciBhbmQgYm9vc3RzIGV4ZWN1dGl2ZSBib251c2VzIGJ5ICsyJSBwZXIgbGV2ZWwuJyxcbiAgICBidWlsZFRpbWVIcnM6IDgsXG4gICAgd2FnZVBlckhyOiAwLFxuICAgIGNvbnN0cnVjdGlvblVuaXRzOiAxOSxcbiAgICBub3RlczogJ0V4ZWN1dGl2ZSB0cmFpbmluZyBmYWNpbGl0eScsXG4gICAgZXhlY0JvbnVzUGVyTGV2ZWw6IDAuMDIsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2JhbmsnLFxuICAgIG5hbWU6ICdCYW5rJyxcbiAgICBzaG9ydE5hbWU6ICdCYW5rJyxcbiAgICBjYXRlZ29yeTogJ090aGVyJyxcbiAgICBkZXNjcmlwdGlvbjogJ1JlZHVjZXMgYWNjb3VudGluZyBvdmVyaGVhZCBhbmQgZGFpbHkgZmFjaWxpdHkgdXBrZWVwIGJ5IDQlIHBlciBsZXZlbC4nLFxuICAgIGJ1aWxkVGltZUhyczogOCxcbiAgICB3YWdlUGVySHI6IDAsXG4gICAgY29uc3RydWN0aW9uVW5pdHM6IDQwLFxuICAgIG5vdGVzOiAnUmVkdWNlcyBvdmVyaGVhZCAmIHVwa2VlcCcsXG4gICAgdXBrZWVwUmVkdWN0aW9uUGVyTGV2ZWw6IDAuMDQsXG4gIH0sXG5dO1xuXG4vLyBBbGwgMTUxKyBpdGVtczogZXhhY3QgcmVjaXBlcyAmIHJhdGVzIGZyb20gdGhlIHVzZXIncyBKU09OIGRhdGFzZXQsIHBsdXMgY29tcGxldGUgcmVjaXBlc1xuLy8gZm9yIHRoZSByZW1haW5pbmcgYnVpbGRpbmdzIGFmdGVyIHRoZSB0cnVuY2F0aW9uIHBvaW50IHNvIGV2ZXJ5IHNpbmdsZSBidWlsZGluZyAmIGNoYWluIHdvcmtzIVxuZXhwb3J0IGNvbnN0IFJBV19JVEVNUzogUmF3SXRlbVNwZWNbXSA9IFtcbiAgLy8gLS0tLSBBZXJvc3BhY2UgZWxlY3Ryb25pY3MgKGV4YWN0IGZyb20gSlNPTikgLS0tLVxuICB7IG5hbWU6ICdBdHRpdHVkZSBjb250cm9sJywgYnVpbGRpbmdJZDogJ2Flcm9zcGFjZV9lbGVjdHJvbmljcycsIGNhdGVnb3J5OiAnYWVyb3NwYWNlJywgcmVjaXBlOiAnU3RlZWwgXHUwMEQ3MywgQmF0dGVyaWVzIFx1MDBENzUsIEVsZWN0cmljIG1vdG9yIFx1MDBENzMnLCBsMVVuaXRzUGVySG91cjogMi43MTU4LCB0cmFuc3BvcnRQZXJVbml0OiAxLCBzb2xkQXQ6ICdFeGNoYW5nZSAvIEIyQiBPbmx5JyB9LFxuICB7IG5hbWU6ICdDb2NrcGl0JywgYnVpbGRpbmdJZDogJ2Flcm9zcGFjZV9lbGVjdHJvbmljcycsIGNhdGVnb3J5OiAnYWVyb3NwYWNlJywgcmVjaXBlOiAnSGlnaCBncmFkZSBlLWNvbXBzIFx1MDBENzQsIERpc3BsYXlzIFx1MDBENzgsIEJhc2ljIGludGVyaW9yIFx1MDBENzEnLCBsMVVuaXRzUGVySG91cjogMi4yNjMyLCB0cmFuc3BvcnRQZXJVbml0OiAxLCBzb2xkQXQ6ICdFeGNoYW5nZSAvIEIyQiBPbmx5JyB9LFxuICB7IG5hbWU6ICdGbGlnaHQgY29tcHV0ZXInLCBidWlsZGluZ0lkOiAnYWVyb3NwYWNlX2VsZWN0cm9uaWNzJywgY2F0ZWdvcnk6ICdhZXJvc3BhY2UnLCByZWNpcGU6ICdIaWdoIGdyYWRlIGUtY29tcHMgXHUwMEQ3NCwgT24tYm9hcmQgY29tcHV0ZXIgXHUwMEQ3MicsIGwxVW5pdHNQZXJIb3VyOiAyLjI2MzIsIHRyYW5zcG9ydFBlclVuaXQ6IDEsIHNvbGRBdDogJ0V4Y2hhbmdlIC8gQjJCIE9ubHknIH0sXG4gIHsgbmFtZTogJ1F1YWRjb3B0ZXInLCBidWlsZGluZ0lkOiAnYWVyb3NwYWNlX2VsZWN0cm9uaWNzJywgY2F0ZWdvcnk6ICdlbGVjdHJvbmljcycsIHJlY2lwZTogJ09uLWJvYXJkIGNvbXB1dGVyIFx1MDBENzEsIEJhdHRlcmllcyBcdTAwRDcxLCBFbGVjdHJvbmljIGNvbXBvbmVudHMgXHUwMEQ3MywgUGxhc3RpYyBcdTAwRDcyJywgbDFVbml0c1BlckhvdXI6IDEyLjQ0NzQsIHRyYW5zcG9ydFBlclVuaXQ6IDIsIHNvbGRBdDogJ0VsZWN0cm9uaWNzIHN0b3JlJyB9LFxuICB7IG5hbWU6ICdTYXRlbGxpdGUnLCBidWlsZGluZ0lkOiAnYWVyb3NwYWNlX2VsZWN0cm9uaWNzJywgY2F0ZWdvcnk6ICdhZXJvc3BhY2UnLCByZWNpcGU6ICdGbGlnaHQgY29tcHV0ZXIgXHUwMEQ3NCwgSW9uIGRyaXZlIFx1MDBENzEsIEhpZ2ggZ3JhZGUgZS1jb21wcyBcdTAwRDc4LCBBdHRpdHVkZSBjb250cm9sIFx1MDBENzInLCBsMVVuaXRzUGVySG91cjogMC4xMTMyLCB0cmFuc3BvcnRQZXJVbml0OiAxMCwgc29sZEF0OiAnU2FsZXMgb2ZmaWNlcycgfSxcblxuICAvLyAtLS0tIEFlcm9zcGFjZSBmYWN0b3J5IChleGFjdCBmcm9tIEpTT04pIC0tLS1cbiAgeyBuYW1lOiAnRnVzZWxhZ2UnLCBidWlsZGluZ0lkOiAnYWVyb3NwYWNlX2ZhY3RvcnknLCBjYXRlZ29yeTogJ2Flcm9zcGFjZScsIHJlY2lwZTogJ0NhcmJvbiBjb21wb3NpdGUgXHUwMEQ3NDAnLCBsMVVuaXRzUGVySG91cjogMy4zMDM4LCB0cmFuc3BvcnRQZXJVbml0OiAyLCBzb2xkQXQ6ICdFeGNoYW5nZSAvIEIyQiBPbmx5JyB9LFxuICB7IG5hbWU6ICdIZWF0IHNoaWVsZCcsIGJ1aWxkaW5nSWQ6ICdhZXJvc3BhY2VfZmFjdG9yeScsIGNhdGVnb3J5OiAnYWVyb3NwYWNlJywgcmVjaXBlOiAnU3RlZWwgXHUwMEQ3MjAsIFNpbGljb24gXHUwMEQ3MzAnLCBsMVVuaXRzUGVySG91cjogMTIuMDEzOSwgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScgfSxcbiAgeyBuYW1lOiAnT3JiaXRhbCBib29zdGVyJywgYnVpbGRpbmdJZDogJ2Flcm9zcGFjZV9mYWN0b3J5JywgY2F0ZWdvcnk6ICdhZXJvc3BhY2UnLCByZWNpcGU6ICdGdXNlbGFnZSBcdTAwRDc0MCwgUHJvcGVsbGFudCB0YW5rIFx1MDBENzE2LCBSb2NrZXQgZW5naW5lIFx1MDBENzM0JywgbDFVbml0c1BlckhvdXI6IDEuNTAxNywgdHJhbnNwb3J0UGVyVW5pdDogMTAwLCBzb2xkQXQ6ICdOb24tcmV0YWlsJyB9LFxuICB7IG5hbWU6ICdQcm9wZWxsYW50IHRhbmsnLCBidWlsZGluZ0lkOiAnYWVyb3NwYWNlX2ZhY3RvcnknLCBjYXRlZ29yeTogJ2Flcm9zcGFjZScsIHJlY2lwZTogJ0FsdW1pbml1bSBcdTAwRDc1MCwgUm9ja2V0IGZ1ZWwgXHUwMEQ3MjUwJywgbDFVbml0c1BlckhvdXI6IDQuNTA1MiwgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScgfSxcbiAgeyBuYW1lOiAnU3RhcnNoaXAnLCBidWlsZGluZ0lkOiAnYWVyb3NwYWNlX2ZhY3RvcnknLCBjYXRlZ29yeTogJ2Flcm9zcGFjZScsIHJlY2lwZTogJ0NvY2twaXQgXHUwMEQ3MiwgSGVhdCBzaGllbGQgXHUwMEQ3MTAsIEF0dGl0dWRlIGNvbnRyb2wgXHUwMEQ3NCwgUHJvcGVsbGFudCB0YW5rIFx1MDBENzYsIFJvY2tldCBlbmdpbmUgXHUwMEQ3NycsIGwxVW5pdHNQZXJIb3VyOiAwLjMwMDMsIHRyYW5zcG9ydFBlclVuaXQ6IDEwMCwgc29sZEF0OiAnTm9uLXJldGFpbCcgfSxcbiAgeyBuYW1lOiAnU3ViLW9yYml0YWwgMm5kIHN0YWdlJywgYnVpbGRpbmdJZDogJ2Flcm9zcGFjZV9mYWN0b3J5JywgY2F0ZWdvcnk6ICdhZXJvc3BhY2UnLCByZWNpcGU6ICdGdXNlbGFnZSBcdTAwRDc4LCBQcm9wZWxsYW50IHRhbmsgXHUwMEQ3MiwgRmxpZ2h0IGNvbXB1dGVyIFx1MDBENzIsIElvbiBkcml2ZSBcdTAwRDc0LCBBdHRpdHVkZSBjb250cm9sIFx1MDBENzInLCBsMVVuaXRzUGVySG91cjogMy4wMDM1LCB0cmFuc3BvcnRQZXJVbml0OiAyMCwgc29sZEF0OiAnTm9uLXJldGFpbCcgfSxcbiAgeyBuYW1lOiAnV2luZycsIGJ1aWxkaW5nSWQ6ICdhZXJvc3BhY2VfZmFjdG9yeScsIGNhdGVnb3J5OiAnYWVyb3NwYWNlJywgcmVjaXBlOiAnQ2FyYm9uIGNvbXBvc2l0ZSBcdTAwRDczMCwgQWx1bWluaXVtIFx1MDBENzUnLCBsMVVuaXRzUGVySG91cjogOC4xMDk0LCB0cmFuc3BvcnRQZXJVbml0OiAyLCBzb2xkQXQ6ICdFeGNoYW5nZSAvIEIyQiBPbmx5JyB9LFxuXG4gIC8vIC0tLS0gQmFrZXJ5IChleGFjdCBmcm9tIEpTT04pIC0tLS1cbiAgeyBuYW1lOiAnQXBwbGUgcGllJywgYnVpbGRpbmdJZDogJ2Jha2VyeScsIGNhdGVnb3J5OiAnZm9vZCcsIHJlY2lwZTogJ0RvdWdoIFx1MDBENzEsIEFwcGxlcyBcdTAwRDcyLCBTdWdhciBcdTAwRDcyJywgbDFVbml0c1BlckhvdXI6IDUuOTc5LCB0cmFuc3BvcnRQZXJVbml0OiAyLCBzb2xkQXQ6ICdHcm9jZXJ5IHN0b3JlOyBSZXN0YXVyYW50JyB9LFxuICB7IG5hbWU6ICdCcmVhZCcsIGJ1aWxkaW5nSWQ6ICdiYWtlcnknLCBjYXRlZ29yeTogJ2Zvb2QnLCByZWNpcGU6ICdEb3VnaCBcdTAwRDcxJywgbDFVbml0c1BlckhvdXI6IDExLjk1OCwgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnR3JvY2VyeSBzdG9yZTsgUmVzdGF1cmFudCcsIGJhc2VQcmljZTogOS44IH0sXG4gIHsgbmFtZTogJ0RvdWdoJywgYnVpbGRpbmdJZDogJ2Jha2VyeScsIGNhdGVnb3J5OiAnZm9vZCcsIHJlY2lwZTogJ0Zsb3VyIFx1MDBENzIsIEVnZ3MgXHUwMEQ3MSwgQnV0dGVyIFx1MDBENzAuNScsIGwxVW5pdHNQZXJIb3VyOiAxMS45NTgsIHRyYW5zcG9ydFBlclVuaXQ6IDEsIHNvbGRBdDogJ0V4Y2hhbmdlIC8gQjJCIE9ubHknIH0sXG5cbiAgLy8gLS0tLSBCZXZlcmFnZSBmYWN0b3J5IChleGFjdCBmcm9tIEpTT04pIC0tLS1cbiAgeyBuYW1lOiAnQXBwbGUgY2lkZXInLCBidWlsZGluZ0lkOiAnYmV2ZXJhZ2VfZmFjdG9yeScsIGNhdGVnb3J5OiAnZm9vZCcsIHJlY2lwZTogJ0FwcGxlcyBcdTAwRDc4JywgbDFVbml0c1BlckhvdXI6IDM2LjU2NDIsIHRyYW5zcG9ydFBlclVuaXQ6IDEsIHNvbGRBdDogJ0dyb2Nlcnkgc3RvcmU7IFJlc3RhdXJhbnQnIH0sXG4gIHsgbmFtZTogJ0FwcGxlIGp1aWNlJywgYnVpbGRpbmdJZDogJ2JldmVyYWdlX2ZhY3RvcnknLCBjYXRlZ29yeTogJ2Zvb2QnLCByZWNpcGU6ICdBcHBsZXMgXHUwMEQ3NSwgV2F0ZXIgXHUwMEQ3MicsIGwxVW5pdHNQZXJIb3VyOiA0MiwgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnR3JvY2VyeSBzdG9yZTsgUmVzdGF1cmFudCcsIGJhc2VQcmljZTogMTIuNSB9LFxuICB7IG5hbWU6ICdFdGhhbm9sJywgYnVpbGRpbmdJZDogJ2JldmVyYWdlX2ZhY3RvcnknLCBjYXRlZ29yeTogJ21hdGVyaWFscycsIHJlY2lwZTogJ1Bvd2VyIFx1MDBENzIwLCBTdWdhcmNhbmUgXHUwMEQ3MTAnLCBsMVVuaXRzUGVySG91cjogNjAuOTQwMywgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScgfSxcbiAgeyBuYW1lOiAnR2luZ2VyIGJlZXInLCBidWlsZGluZ0lkOiAnYmV2ZXJhZ2VfZmFjdG9yeScsIGNhdGVnb3J5OiAnZm9vZCcsIHJlY2lwZTogJ1dhdGVyIFx1MDBENzEsIFZlZ2V0YWJsZXMgXHUwMEQ3MywgU3VnYXIgXHUwMEQ3MicsIGwxVW5pdHNQZXJIb3VyOiA3My4xMjg0LCB0cmFuc3BvcnRQZXJVbml0OiAxLCBzb2xkQXQ6ICdHcm9jZXJ5IHN0b3JlOyBSZXN0YXVyYW50JyB9LFxuICB7IG5hbWU6ICdPcmFuZ2UganVpY2UnLCBidWlsZGluZ0lkOiAnYmV2ZXJhZ2VfZmFjdG9yeScsIGNhdGVnb3J5OiAnZm9vZCcsIHJlY2lwZTogJ09yYW5nZXMgXHUwMEQ3NSwgU3VnYXIgXHUwMEQ3MScsIGwxVW5pdHNQZXJIb3VyOiA5MS40MTA1LCB0cmFuc3BvcnRQZXJVbml0OiAxLCBzb2xkQXQ6ICdHcm9jZXJ5IHN0b3JlOyBSZXN0YXVyYW50JyB9LFxuXG4gIC8vIC0tLS0gQ2FyIGZhY3RvcnkgKGV4YWN0IGZyb20gSlNPTikgLS0tLVxuICB7IG5hbWU6ICdCYXNpYyBpbnRlcmlvcicsIGJ1aWxkaW5nSWQ6ICdjYXJfZmFjdG9yeScsIGNhdGVnb3J5OiAnYXV0b21vdGl2ZScsIHJlY2lwZTogJ0Rpc3BsYXlzIFx1MDBENzIsIFBsYXN0aWMgXHUwMEQ3MiwgRmFicmljIFx1MDBENzUnLCBsMVVuaXRzUGVySG91cjogMzEuODg4LCB0cmFuc3BvcnRQZXJVbml0OiAyLCBzb2xkQXQ6ICdFeGNoYW5nZSAvIEIyQiBPbmx5JyB9LFxuICB7IG5hbWU6ICdCdWxsZG96ZXInLCBidWlsZGluZ0lkOiAnY2FyX2ZhY3RvcnknLCBjYXRlZ29yeTogJ2F1dG9tb3RpdmUnLCByZWNpcGU6ICdTdGVlbCBcdTAwRDc0LCBDYXIgYm9keSBcdTAwRDcxLCBDb21idXN0aW9uIGVuZ2luZSBcdTAwRDcyJywgbDFVbml0c1BlckhvdXI6IDUuNTgwNCwgdHJhbnNwb3J0UGVyVW5pdDogNSwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScgfSxcbiAgeyBuYW1lOiAnQ2FyIGJvZHknLCBidWlsZGluZ0lkOiAnY2FyX2ZhY3RvcnknLCBjYXRlZ29yeTogJ2F1dG9tb3RpdmUnLCByZWNpcGU6ICdBbHVtaW5pdW0gXHUwMEQ3MzAsIEdsYXNzIFx1MDBENzUsIFN0ZWVsIFx1MDBENzUnLCBsMVVuaXRzUGVySG91cjogMjMuOTE2LCB0cmFuc3BvcnRQZXJVbml0OiAyLCBzb2xkQXQ6ICdFeGNoYW5nZSAvIEIyQiBPbmx5JyB9LFxuICB7IG5hbWU6ICdFY29ub215IGNhcicsIGJ1aWxkaW5nSWQ6ICdjYXJfZmFjdG9yeScsIGNhdGVnb3J5OiAnYXV0b21vdGl2ZScsIHJlY2lwZTogJ0NvbWJ1c3Rpb24gZW5naW5lIFx1MDBENzEsIEJhc2ljIGludGVyaW9yIFx1MDBENzEsIENhciBib2R5IFx1MDBENzEsIE9uLWJvYXJkIGNvbXB1dGVyIFx1MDBENzEnLCBsMVVuaXRzUGVySG91cjogMTMuOTUxLCB0cmFuc3BvcnRQZXJVbml0OiA1LCBzb2xkQXQ6ICdDYXIgZGVhbGVyc2hpcCcgfSxcbiAgeyBuYW1lOiAnRWNvbm9teSBlLWNhcicsIGJ1aWxkaW5nSWQ6ICdjYXJfZmFjdG9yeScsIGNhdGVnb3J5OiAnYXV0b21vdGl2ZScsIHJlY2lwZTogJ0VsZWN0cmljIG1vdG9yIFx1MDBENzIsIEJhc2ljIGludGVyaW9yIFx1MDBENzEsIENhciBib2R5IFx1MDBENzEsIEJhdHRlcmllcyBcdTAwRDcxNSwgT24tYm9hcmQgY29tcHV0ZXIgXHUwMEQ3MScsIGwxVW5pdHNQZXJIb3VyOiAxOS45MywgdHJhbnNwb3J0UGVyVW5pdDogNSwgc29sZEF0OiAnQ2FyIGRlYWxlcnNoaXAnIH0sXG4gIHsgbmFtZTogJ0x1eHVyeSBjYXInLCBidWlsZGluZ0lkOiAnY2FyX2ZhY3RvcnknLCBjYXRlZ29yeTogJ2F1dG9tb3RpdmUnLCByZWNpcGU6ICdDb21idXN0aW9uIGVuZ2luZSBcdTAwRDcyLCBMdXh1cnkgY2FyIGludGVyaW9yIFx1MDBENzEsIENhciBib2R5IFx1MDBENzEsIE9uLWJvYXJkIGNvbXB1dGVyIFx1MDBENzInLCBsMVVuaXRzUGVySG91cjogMS45OTMsIHRyYW5zcG9ydFBlclVuaXQ6IDUsIHNvbGRBdDogJ0NhciBkZWFsZXJzaGlwJyB9LFxuICB7IG5hbWU6ICdMdXh1cnkgY2FyIGludGVyaW9yJywgYnVpbGRpbmdJZDogJ2Nhcl9mYWN0b3J5JywgY2F0ZWdvcnk6ICdhdXRvbW90aXZlJywgcmVjaXBlOiAnRGlzcGxheXMgXHUwMEQ3NiwgQWx1bWluaXVtIFx1MDBENzIsIExlYXRoZXIgXHUwMEQ3NScsIGwxVW5pdHNQZXJIb3VyOiAxOS45MywgdHJhbnNwb3J0UGVyVW5pdDogMiwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScgfSxcbiAgeyBuYW1lOiAnTHV4dXJ5IGUtY2FyJywgYnVpbGRpbmdJZDogJ2Nhcl9mYWN0b3J5JywgY2F0ZWdvcnk6ICdhdXRvbW90aXZlJywgcmVjaXBlOiAnRWxlY3RyaWMgbW90b3IgXHUwMEQ3NCwgTHV4dXJ5IGNhciBpbnRlcmlvciBcdTAwRDcxLCBDYXIgYm9keSBcdTAwRDcxLCBCYXR0ZXJpZXMgXHUwMEQ3MzAsIE9uLWJvYXJkIGNvbXB1dGVyIFx1MDBENzInLCBsMVVuaXRzUGVySG91cjogMy45ODYsIHRyYW5zcG9ydFBlclVuaXQ6IDUsIHNvbGRBdDogJ0NhciBkZWFsZXJzaGlwJyB9LFxuICB7IG5hbWU6ICdUcnVjaycsIGJ1aWxkaW5nSWQ6ICdjYXJfZmFjdG9yeScsIGNhdGVnb3J5OiAnYXV0b21vdGl2ZScsIHJlY2lwZTogJ0NvbWJ1c3Rpb24gZW5naW5lIFx1MDBENzYsIEJhc2ljIGludGVyaW9yIFx1MDBENzEsIENhciBib2R5IFx1MDBENzEsIFN0ZWVsIFx1MDBENzEwLCBPbi1ib2FyZCBjb21wdXRlciBcdTAwRDcxJywgbDFVbml0c1BlckhvdXI6IDQuNzgzMiwgdHJhbnNwb3J0UGVyVW5pdDogNSwgc29sZEF0OiAnQ2FyIGRlYWxlcnNoaXAnIH0sXG5cbiAgLy8gLS0tLSBDYXRlcmluZyAoZXhhY3QgZnJvbSBKU09OKSAtLS0tXG4gIHsgbmFtZTogJ0NvY2t0YWlscycsIGJ1aWxkaW5nSWQ6ICdjYXRlcmluZycsIGNhdGVnb3J5OiAnZm9vZCcsIHJlY2lwZTogJ09yYW5nZSBqdWljZSBcdTAwRDcxLCBBcHBsZSBjaWRlciBcdTAwRDcxLCBHaW5nZXIgYmVlciBcdTAwRDcyLCBDb2ZmZWUgcG93ZGVyIFx1MDBENzgnLCBsMVVuaXRzUGVySG91cjogMC41MjE0LCB0cmFuc3BvcnRQZXJVbml0OiAyLCBzb2xkQXQ6ICdSZXN0YXVyYW50JyB9LFxuICB7IG5hbWU6ICdIYW1idXJnZXInLCBidWlsZGluZ0lkOiAnY2F0ZXJpbmcnLCBjYXRlZ29yeTogJ2Zvb2QnLCByZWNpcGU6ICdTdGVhayBcdTAwRDc0LCBWZWdldGFibGVzIFx1MDBENzMsIEJ1dHRlciBcdTAwRDcxLCBCcmVhZCBcdTAwRDcwLjUsIFZlZ2V0YWJsZSBvaWwgXHUwMEQ3MC41JywgbDFVbml0c1BlckhvdXI6IDAuNTIxNCwgdHJhbnNwb3J0UGVyVW5pdDogMiwgc29sZEF0OiAnUmVzdGF1cmFudCcgfSxcbiAgeyBuYW1lOiAnTGFzYWduYScsIGJ1aWxkaW5nSWQ6ICdjYXRlcmluZycsIGNhdGVnb3J5OiAnZm9vZCcsIHJlY2lwZTogJ1N0ZWFrIFx1MDBENzEsIENoZWVzZSBcdTAwRDcwLjUsIFBhc3RhIFx1MDBENzEsIFNhdWNlIFx1MDBENzEnLCBsMVVuaXRzUGVySG91cjogMS41NjQzLCB0cmFuc3BvcnRQZXJVbml0OiAyLCBzb2xkQXQ6ICdSZXN0YXVyYW50JyB9LFxuICB7IG5hbWU6ICdNZWF0IGJhbGxzJywgYnVpbGRpbmdJZDogJ2NhdGVyaW5nJywgY2F0ZWdvcnk6ICdmb29kJywgcmVjaXBlOiAnU2F1c2FnZXMgXHUwMEQ3MiwgQnJlYWQgXHUwMEQ3MSwgU2F1Y2UgXHUwMEQ3MSwgVmVnZXRhYmxlIG9pbCBcdTAwRDcwLjUnLCBsMVVuaXRzUGVySG91cjogMS4wNDI5LCB0cmFuc3BvcnRQZXJVbml0OiAyLCBzb2xkQXQ6ICdSZXN0YXVyYW50JyB9LFxuICB7IG5hbWU6ICdQdW1wa2luIHNvdXAnLCBidWlsZGluZ0lkOiAnY2F0ZXJpbmcnLCBjYXRlZ29yeTogJ2Zvb2QnLCByZWNpcGU6ICdCdXR0ZXIgXHUwMEQ3MiwgUHVtcGtpbiBcdTAwRDcxMCwgQnJlYWQgXHUwMEQ3MC41JywgbDFVbml0c1BlckhvdXI6IDIuMDg1NywgdHJhbnNwb3J0UGVyVW5pdDogMiwgc29sZEF0OiAnUmVzdGF1cmFudCcgfSxcbiAgeyBuYW1lOiAnU2FsYWQnLCBidWlsZGluZ0lkOiAnY2F0ZXJpbmcnLCBjYXRlZ29yeTogJ2Zvb2QnLCByZWNpcGU6ICdWZWdldGFibGVzIFx1MDBENzUsIFZlZ2V0YWJsZSBvaWwgXHUwMEQ3MC41LCBDaGVlc2UgXHUwMEQ3MicsIGwxVW5pdHNQZXJIb3VyOiAyLjA4NTcsIHRyYW5zcG9ydFBlclVuaXQ6IDIsIHNvbGRBdDogJ1Jlc3RhdXJhbnQnIH0sXG4gIHsgbmFtZTogJ1NhbW9zYScsIGJ1aWxkaW5nSWQ6ICdjYXRlcmluZycsIGNhdGVnb3J5OiAnZm9vZCcsIHJlY2lwZTogJ1ZlZ2V0YWJsZXMgXHUwMEQ3NSwgVmVnZXRhYmxlIG9pbCBcdTAwRDcxLCBGbG91ciBcdTAwRDc0JywgbDFVbml0c1BlckhvdXI6IDEuODI1LCB0cmFuc3BvcnRQZXJVbml0OiAyLCBzb2xkQXQ6ICdSZXN0YXVyYW50JyB9LFxuICB7IG5hbWU6ICdTYXVjZScsIGJ1aWxkaW5nSWQ6ICdjYXRlcmluZycsIGNhdGVnb3J5OiAnZm9vZCcsIHJlY2lwZTogJ1ZlZ2V0YWJsZXMgXHUwMEQ3MiwgQnV0dGVyIFx1MDBENzAuNSwgV2F0ZXIgXHUwMEQ3MC41JywgbDFVbml0c1BlckhvdXI6IDAuNzgyMiwgdHJhbnNwb3J0UGVyVW5pdDogMiwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScgfSxcblxuICAvLyAtLS0tIENvbmNyZXRlIHBsYW50IChleGFjdCBmcm9tIEpTT04pIC0tLS1cbiAgeyBuYW1lOiAnQnJpY2tzJywgYnVpbGRpbmdJZDogJ2NvbmNyZXRlX3BsYW50JywgY2F0ZWdvcnk6ICdjb25zdHJ1Y3Rpb24nLCByZWNpcGU6ICdDbGF5IFx1MDBENzAuNScsIGwxVW5pdHNQZXJIb3VyOiAzNjcuMzUyNiwgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnSGFyZHdhcmUgc3RvcmUnIH0sXG4gIHsgbmFtZTogJ0NlbWVudCcsIGJ1aWxkaW5nSWQ6ICdjb25jcmV0ZV9wbGFudCcsIGNhdGVnb3J5OiAnY29uc3RydWN0aW9uJywgcmVjaXBlOiAnTGltZXN0b25lIFx1MDBENzMnLCBsMVVuaXRzUGVySG91cjogMjk4LjQ3NCwgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnSGFyZHdhcmUgc3RvcmUnIH0sXG4gIHsgbmFtZTogJ1JlaW5mb3JjZWQgY29uY3JldGUnLCBidWlsZGluZ0lkOiAnY29uY3JldGVfcGxhbnQnLCBjYXRlZ29yeTogJ2NvbnN0cnVjdGlvbicsIHJlY2lwZTogJ0NlbWVudCBcdTAwRDcxNSwgU2FuZCBcdTAwRDcyMCwgV2F0ZXIgXHUwMEQ3MjAsIFN0ZWVsIFx1MDBENzUnLCBsMVVuaXRzUGVySG91cjogMTg4LjI2ODIsIHRyYW5zcG9ydFBlclVuaXQ6IDEwLCBzb2xkQXQ6ICdFeGNoYW5nZSAvIEIyQiBPbmx5JyB9LFxuXG4gIC8vIC0tLS0gQ29uc3RydWN0aW9uIGZhY3RvcnkgKGV4YWN0IGZyb20gSlNPTikgLS0tLVxuICB7IG5hbWU6ICdCZWFtcycsIGJ1aWxkaW5nSWQ6ICdjb25zdHJ1Y3Rpb25fZmFjdG9yeScsIGNhdGVnb3J5OiAnY29uc3RydWN0aW9uJywgcmVjaXBlOiAnU3RlZWwgXHUwMEQ3MSwgUG93ZXIgXHUwMEQ3NCcsIGwxVW5pdHNQZXJIb3VyOiAxMjkuOTgwMywgdHJhbnNwb3J0UGVyVW5pdDogNSwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScgfSxcbiAgeyBuYW1lOiAnUGxhbmtzJywgYnVpbGRpbmdJZDogJ2NvbnN0cnVjdGlvbl9mYWN0b3J5JywgY2F0ZWdvcnk6ICdjb25zdHJ1Y3Rpb24nLCByZWNpcGU6ICdXb29kIFx1MDBENzAuNScsIGwxVW5pdHNQZXJIb3VyOiAxMTUuMTI1NCwgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnSGFyZHdhcmUgc3RvcmUnIH0sXG4gIHsgbmFtZTogJ1Rvb2xzJywgYnVpbGRpbmdJZDogJ2NvbnN0cnVjdGlvbl9mYWN0b3J5JywgY2F0ZWdvcnk6ICdjb25zdHJ1Y3Rpb24nLCByZWNpcGU6ICdTdGVlbCBcdTAwRDcwLjUsIFBsYW5rcyBcdTAwRDcwLjUsIEVsZWN0cm9uaWMgY29tcG9uZW50cyBcdTAwRDcxLCBCYXR0ZXJpZXMgXHUwMEQ3MScsIGwxVW5pdHNQZXJIb3VyOiAyNS45OTYxLCB0cmFuc3BvcnRQZXJVbml0OiAxLCBzb2xkQXQ6ICdIYXJkd2FyZSBzdG9yZScgfSxcbiAgeyBuYW1lOiAnV2luZG93cycsIGJ1aWxkaW5nSWQ6ICdjb25zdHJ1Y3Rpb25fZmFjdG9yeScsIGNhdGVnb3J5OiAnY29uc3RydWN0aW9uJywgcmVjaXBlOiAnQWx1bWluaXVtIFx1MDBENzIsIEdsYXNzIFx1MDBENzEnLCBsMVVuaXRzUGVySG91cjogMTYuNzExOCwgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnSGFyZHdhcmUgc3RvcmUnIH0sXG5cbiAgLy8gLS0tLSBFbGVjdHJvbmljcyBmYWN0b3J5IChleGFjdCBmcm9tIEpTT04pIC0tLS1cbiAgeyBuYW1lOiAnQmF0dGVyaWVzJywgYnVpbGRpbmdJZDogJ2VsZWN0cm9uaWNzX2ZhY3RvcnknLCBjYXRlZ29yeTogJ2VsZWN0cm9uaWNzJywgcmVjaXBlOiAnQ2hlbWljYWxzIFx1MDBENzQnLCBsMVVuaXRzUGVySG91cjogMjUuMjU1NSwgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScgfSxcbiAgeyBuYW1lOiAnRGlzcGxheXMnLCBidWlsZGluZ0lkOiAnZWxlY3Ryb25pY3NfZmFjdG9yeScsIGNhdGVnb3J5OiAnZWxlY3Ryb25pY3MnLCByZWNpcGU6ICdTaWxpY29uIFx1MDBENzUsIENoZW1pY2FscyBcdTAwRDc0JywgbDFVbml0c1BlckhvdXI6IDMyLjE0MzQsIHRyYW5zcG9ydFBlclVuaXQ6IDEsIHNvbGRBdDogJ0V4Y2hhbmdlIC8gQjJCIE9ubHknIH0sXG4gIHsgbmFtZTogJ0VsZWN0cm9uaWMgY29tcG9uZW50cycsIGJ1aWxkaW5nSWQ6ICdlbGVjdHJvbmljc19mYWN0b3J5JywgY2F0ZWdvcnk6ICdlbGVjdHJvbmljcycsIHJlY2lwZTogJ1NpbGljb24gXHUwMEQ3MywgQ2hlbWljYWxzIFx1MDBENzEnLCBsMVVuaXRzUGVySG91cjogNDEuMzI3MiwgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScgfSxcbiAgeyBuYW1lOiAnSGlnaCBncmFkZSBlLWNvbXBzJywgYnVpbGRpbmdJZDogJ2VsZWN0cm9uaWNzX2ZhY3RvcnknLCBjYXRlZ29yeTogJ2VsZWN0cm9uaWNzJywgcmVjaXBlOiAnU2lsaWNvbiBcdTAwRDc0LCBDaGVtaWNhbHMgXHUwMEQ3MywgR29sZGVuIGJhcnMgXHUwMEQ3MC4wNjI1JywgbDFVbml0c1BlckhvdXI6IDEuODM2OCwgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScgfSxcbiAgeyBuYW1lOiBcIkphY2sgbydsYW50ZXJuXCIsIGJ1aWxkaW5nSWQ6ICdlbGVjdHJvbmljc19mYWN0b3J5JywgY2F0ZWdvcnk6ICdzZWFzb25hbCcsIHJlY2lwZTogJ1B1bXBraW4gXHUwMEQ3MSwgRWxlY3Ryb25pYyBjb21wb25lbnRzIFx1MDBENzAuNScsIGwxVW5pdHNQZXJIb3VyOiAyODQuNjk4MywgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnSGFsbG93ZWVuIG1hcmtldCcgfSxcbiAgeyBuYW1lOiAnTGFwdG9wcycsIGJ1aWxkaW5nSWQ6ICdlbGVjdHJvbmljc19mYWN0b3J5JywgY2F0ZWdvcnk6ICdlbGVjdHJvbmljcycsIHJlY2lwZTogJ1Byb2Nlc3NvcnMgXHUwMEQ3NCwgRWxlY3Ryb25pYyBjb21wb25lbnRzIFx1MDBENzMsIEJhdHRlcmllcyBcdTAwRDcyLCBEaXNwbGF5cyBcdTAwRDcyLCBQbGFzdGljIFx1MDBENzMnLCBsMVVuaXRzUGVySG91cjogOS4xODM4LCB0cmFuc3BvcnRQZXJVbml0OiAyLCBzb2xkQXQ6ICdFbGVjdHJvbmljcyBzdG9yZScgfSxcbiAgeyBuYW1lOiAnTW9uaXRvcnMnLCBidWlsZGluZ0lkOiAnZWxlY3Ryb25pY3NfZmFjdG9yeScsIGNhdGVnb3J5OiAnZWxlY3Ryb25pY3MnLCByZWNpcGU6ICdFbGVjdHJvbmljIGNvbXBvbmVudHMgXHUwMEQ3MiwgRGlzcGxheXMgXHUwMEQ3MywgUGxhc3RpYyBcdTAwRDczJywgbDFVbml0c1BlckhvdXI6IDE4LjM2NzYsIHRyYW5zcG9ydFBlclVuaXQ6IDIsIHNvbGRBdDogJ0VsZWN0cm9uaWNzIHN0b3JlJyB9LFxuICB7IG5hbWU6ICdPbi1ib2FyZCBjb21wdXRlcicsIGJ1aWxkaW5nSWQ6ICdlbGVjdHJvbmljc19mYWN0b3J5JywgY2F0ZWdvcnk6ICdlbGVjdHJvbmljcycsIHJlY2lwZTogJ1Byb2Nlc3NvcnMgXHUwMEQ3MiwgRWxlY3Ryb25pYyBjb21wb25lbnRzIFx1MDBENzMnLCBsMVVuaXRzUGVySG91cjogMTMuNzc1NywgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScgfSxcbiAgeyBuYW1lOiAnUHJvY2Vzc29ycycsIGJ1aWxkaW5nSWQ6ICdlbGVjdHJvbmljc19mYWN0b3J5JywgY2F0ZWdvcnk6ICdlbGVjdHJvbmljcycsIHJlY2lwZTogJ1NpbGljb24gXHUwMEQ3NCwgQ2hlbWljYWxzIFx1MDBENzEnLCBsMVVuaXRzUGVySG91cjogOS4xODM4LCB0cmFuc3BvcnRQZXJVbml0OiAxLCBzb2xkQXQ6ICdFeGNoYW5nZSAvIEIyQiBPbmx5JyB9LFxuICB7IG5hbWU6ICdSb2JvdHMnLCBidWlsZGluZ0lkOiAnZWxlY3Ryb25pY3NfZmFjdG9yeScsIGNhdGVnb3J5OiAnZWxlY3Ryb25pY3MnLCByZWNpcGU6ICdFbGVjdHJpYyBtb3RvciBcdTAwRDcxLCBQcm9jZXNzb3JzIFx1MDBENzIsIFBsYXN0aWMgXHUwMEQ3MTAnLCBsMVVuaXRzUGVySG91cjogMi4yOTYsIHRyYW5zcG9ydFBlclVuaXQ6IDIsIHNvbGRBdDogJ0V4Y2hhbmdlIC8gQjJCIE9ubHknIH0sXG4gIHsgbmFtZTogJ1NtYXJ0IHBob25lcycsIGJ1aWxkaW5nSWQ6ICdlbGVjdHJvbmljc19mYWN0b3J5JywgY2F0ZWdvcnk6ICdlbGVjdHJvbmljcycsIHJlY2lwZTogJ1Byb2Nlc3NvcnMgXHUwMEQ3MiwgRWxlY3Ryb25pYyBjb21wb25lbnRzIFx1MDBENzEsIEJhdHRlcmllcyBcdTAwRDcxLCBEaXNwbGF5cyBcdTAwRDcxLCBBbHVtaW5pdW0gXHUwMEQ3MicsIGwxVW5pdHNQZXJIb3VyOiAxMS40Nzk4LCB0cmFuc3BvcnRQZXJVbml0OiAyLCBzb2xkQXQ6ICdFbGVjdHJvbmljcyBzdG9yZScgfSxcbiAgeyBuYW1lOiAnVGFibGV0cycsIGJ1aWxkaW5nSWQ6ICdlbGVjdHJvbmljc19mYWN0b3J5JywgY2F0ZWdvcnk6ICdlbGVjdHJvbmljcycsIHJlY2lwZTogJ1Byb2Nlc3NvcnMgXHUwMEQ3MiwgRWxlY3Ryb25pYyBjb21wb25lbnRzIFx1MDBENzEsIEJhdHRlcmllcyBcdTAwRDcxLCBEaXNwbGF5cyBcdTAwRDcyLCBBbHVtaW5pdW0gXHUwMEQ3MycsIGwxVW5pdHNQZXJIb3VyOiAxMS40Nzk4LCB0cmFuc3BvcnRQZXJVbml0OiAyLCBzb2xkQXQ6ICdFbGVjdHJvbmljcyBzdG9yZScgfSxcbiAgeyBuYW1lOiAnVGVsZXZpc2lvbnMnLCBidWlsZGluZ0lkOiAnZWxlY3Ryb25pY3NfZmFjdG9yeScsIGNhdGVnb3J5OiAnZWxlY3Ryb25pY3MnLCByZWNpcGU6ICdQcm9jZXNzb3JzIFx1MDBENzEsIEVsZWN0cm9uaWMgY29tcG9uZW50cyBcdTAwRDc0LCBEaXNwbGF5cyBcdTAwRDc0LCBQbGFzdGljIFx1MDBENzUnLCBsMVVuaXRzUGVySG91cjogMTYuMDcxNywgdHJhbnNwb3J0UGVyVW5pdDogMiwgc29sZEF0OiAnRWxlY3Ryb25pY3Mgc3RvcmUnIH0sXG5cbiAgLy8gLS0tLSBGYWN0b3J5IChleGFjdCBmcm9tIEpTT04pIC0tLS1cbiAgeyBuYW1lOiAnQWx1bWluaXVtJywgYnVpbGRpbmdJZDogJ2ZhY3RvcnknLCBjYXRlZ29yeTogJ21hdGVyaWFscycsIHJlY2lwZTogJ1Bvd2VyIFx1MDBENzE1LCBCYXV4aXRlIFx1MDBENzEnLCBsMVVuaXRzUGVySG91cjogMTE5Ljc5MDgsIHRyYW5zcG9ydFBlclVuaXQ6IDEsIHNvbGRBdDogJ0V4Y2hhbmdlIC8gQjJCIE9ubHknIH0sXG4gIHsgbmFtZTogJ0NhcmJvbiBjb21wb3NpdGUnLCBidWlsZGluZ0lkOiAnZmFjdG9yeScsIGNhdGVnb3J5OiAnbWF0ZXJpYWxzJywgcmVjaXBlOiAnQ2FyYm9uIGZpYmVycyBcdTAwRDc4JywgbDFVbml0c1BlckhvdXI6IDY4LjQ1MTksIHRyYW5zcG9ydFBlclVuaXQ6IDEsIHNvbGRBdDogJ0V4Y2hhbmdlIC8gQjJCIE9ubHknIH0sXG4gIHsgbmFtZTogJ0NoZW1pY2FscycsIGJ1aWxkaW5nSWQ6ICdmYWN0b3J5JywgY2F0ZWdvcnk6ICdtYXRlcmlhbHMnLCByZWNpcGU6ICdQb3dlciBcdTAwRDcwLjIsIE1pbmVyYWxzIFx1MDBENzEnLCBsMVVuaXRzUGVySG91cjogMjEzLjkxMjEsIHRyYW5zcG9ydFBlclVuaXQ6IDEsIHNvbGRBdDogJ0V4Y2hhbmdlIC8gQjJCIE9ubHknIH0sXG4gIHsgbmFtZTogJ0dsYXNzJywgYnVpbGRpbmdJZDogJ2ZhY3RvcnknLCBjYXRlZ29yeTogJ21hdGVyaWFscycsIHJlY2lwZTogJ1Bvd2VyIFx1MDBENzIsIFNpbGljb24gXHUwMEQ3MScsIGwxVW5pdHNQZXJIb3VyOiAxMjguMzQ3MiwgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScgfSxcbiAgeyBuYW1lOiAnR29sZGVuIGJhcnMnLCBidWlsZGluZ0lkOiAnZmFjdG9yeScsIGNhdGVnb3J5OiAnbWF0ZXJpYWxzJywgcmVjaXBlOiAnUG93ZXIgXHUwMEQ3NDAsIEdvbGQgb3JlIFx1MDBENzIwMCcsIGwxVW5pdHNQZXJIb3VyOiAyOS45NDc3LCB0cmFuc3BvcnRQZXJVbml0OiAxMDAwLCBzb2xkQXQ6ICdFeGNoYW5nZSAvIEIyQiBPbmx5JyB9LFxuICB7IG5hbWU6ICdTaWxpY29uJywgYnVpbGRpbmdJZDogJ2ZhY3RvcnknLCBjYXRlZ29yeTogJ21hdGVyaWFscycsIHJlY2lwZTogJ1Bvd2VyIFx1MDBENzMsIFNhbmQgXHUwMEQ3MicsIGwxVW5pdHNQZXJIb3VyOiAxNTQuMDE2NywgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScgfSxcbiAgeyBuYW1lOiAnU3RlZWwnLCBidWlsZGluZ0lkOiAnZmFjdG9yeScsIGNhdGVnb3J5OiAnbWF0ZXJpYWxzJywgcmVjaXBlOiAnUG93ZXIgXHUwMEQ3NSwgSXJvbiBvcmUgXHUwMEQ3MSwgQ2hlbWljYWxzIFx1MDBENzAuMScsIGwxVW5pdHNQZXJIb3VyOiAxOTIuNTIwOSwgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScgfSxcbiAgeyBuYW1lOiAnWG1hcyBjcmFja2VycycsIGJ1aWxkaW5nSWQ6ICdmYWN0b3J5JywgY2F0ZWdvcnk6ICdzZWFzb25hbCcsIHJlY2lwZTogJ0NoZW1pY2FscyBcdTAwRDcwLjUsIFBsYXN0aWMgXHUwMEQ3MC4xJywgbDFVbml0c1BlckhvdXI6IDIyMi40Njg1LCB0cmFuc3BvcnRQZXJVbml0OiAwLjUsIHNvbGRBdDogJ1htYXMgbWFya2V0JyB9LFxuICB7IG5hbWU6ICdYbWFzIG9ybmFtZW50JywgYnVpbGRpbmdJZDogJ2ZhY3RvcnknLCBjYXRlZ29yeTogJ3NlYXNvbmFsJywgcmVjaXBlOiAnR2xhc3MgXHUwMEQ3MC41LCBNaW5lcmFscyBcdTAwRDcwLjI1LCBBbHVtaW5pdW0gXHUwMEQ3MC4xMjUnLCBsMVVuaXRzUGVySG91cjogMTc5LjY4NjEsIHRyYW5zcG9ydFBlclVuaXQ6IDAuNSwgc29sZEF0OiAnWG1hcyBtYXJrZXQnIH0sXG5cbiAgLy8gLS0tLSBGYXJtIChleGFjdCBmcm9tIEpTT04gKyByZW1haW5pbmcgZmFybSBjcm9wcykgLS0tLVxuICB7IG5hbWU6ICdBcHBsZXMnLCBidWlsZGluZ0lkOiAnZmFybScsIGNhdGVnb3J5OiAnYWdyaWN1bHR1cmUnLCByZWNpcGU6ICdXYXRlciBcdTAwRDczLCBTZWVkcyBcdTAwRDcxJywgbDFVbml0c1BlckhvdXI6IDIwMi4xODg0LCB0cmFuc3BvcnRQZXJVbml0OiAxLCBzb2xkQXQ6ICdHcm9jZXJ5IHN0b3JlJywgYmFzZVByaWNlOiAzLjQgfSxcbiAgeyBuYW1lOiAnQ29jb2EnLCBidWlsZGluZ0lkOiAnZmFybScsIGNhdGVnb3J5OiAnYWdyaWN1bHR1cmUnLCByZWNpcGU6ICdXYXRlciBcdTAwRDcxLCBTZWVkcyBcdTAwRDcxJywgbDFVbml0c1BlckhvdXI6IDE2OS44MzgzLCB0cmFuc3BvcnRQZXJVbml0OiAwLjEsIHNvbGRBdDogJ0V4Y2hhbmdlIC8gQjJCIE9ubHknLCBiYXNlUHJpY2U6IDcuNCB9LFxuICB7IG5hbWU6ICdDb2ZmZWUgYmVhbnMnLCBidWlsZGluZ0lkOiAnZmFybScsIGNhdGVnb3J5OiAnYWdyaWN1bHR1cmUnLCByZWNpcGU6ICdXYXRlciBcdTAwRDcwLjUsIFNlZWRzIFx1MDBENzEnLCBsMVVuaXRzUGVySG91cjogNDEyLjQ2NDQsIHRyYW5zcG9ydFBlclVuaXQ6IDAuMSwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScsIGJhc2VQcmljZTogNi41IH0sXG4gIHsgbmFtZTogJ0NvdHRvbicsIGJ1aWxkaW5nSWQ6ICdmYXJtJywgY2F0ZWdvcnk6ICdhZ3JpY3VsdHVyZScsIHJlY2lwZTogJ1dhdGVyIFx1MDBENzEsIFNlZWRzIFx1MDBENzEnLCBsMVVuaXRzUGVySG91cjogMjU4LjgwMTIsIHRyYW5zcG9ydFBlclVuaXQ6IDAuNSwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScgfSxcbiAgeyBuYW1lOiAnR3JhaW4nLCBidWlsZGluZ0lkOiAnZmFybScsIGNhdGVnb3J5OiAnYWdyaWN1bHR1cmUnLCByZWNpcGU6ICdXYXRlciBcdTAwRDcwLjUsIFNlZWRzIFx1MDBENzEnLCBsMVVuaXRzUGVySG91cjogODA4Ljc1MzgsIHRyYW5zcG9ydFBlclVuaXQ6IDAuMSwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScsIGJhc2VQcmljZTogMi4yIH0sXG4gIHsgbmFtZTogJ0dyYXBlcycsIGJ1aWxkaW5nSWQ6ICdmYXJtJywgY2F0ZWdvcnk6ICdhZ3JpY3VsdHVyZScsIHJlY2lwZTogJ1dhdGVyIFx1MDBENzQsIFNlZWRzIFx1MDBENzEnLCBsMVVuaXRzUGVySG91cjogMTYxLjc1MDgsIHRyYW5zcG9ydFBlclVuaXQ6IDEsIHNvbGRBdDogJ0dyb2Nlcnkgc3RvcmUnLCBiYXNlUHJpY2U6IDUuMiB9LFxuICB7IG5hbWU6ICdPcmFuZ2VzJywgYnVpbGRpbmdJZDogJ2Zhcm0nLCBjYXRlZ29yeTogJ2FncmljdWx0dXJlJywgcmVjaXBlOiAnV2F0ZXIgXHUwMEQ3MywgU2VlZHMgXHUwMEQ3MScsIGwxVW5pdHNQZXJIb3VyOiAxODYuMDEzNCwgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnR3JvY2VyeSBzdG9yZScsIGJhc2VQcmljZTogMy44IH0sXG4gIHsgbmFtZTogJ1B1bXBraW4nLCBidWlsZGluZ0lkOiAnZmFybScsIGNhdGVnb3J5OiAnc2Vhc29uYWwnLCByZWNpcGU6ICdXYXRlciBcdTAwRDc4LCBTZWVkcyBcdTAwRDcyJywgbDFVbml0c1BlckhvdXI6IDEzNy40ODgxLCB0cmFuc3BvcnRQZXJVbml0OiAxLCBzb2xkQXQ6ICdIYWxsb3dlZW4gbWFya2V0JyB9LFxuICB7IG5hbWU6ICdTZWVkcycsIGJ1aWxkaW5nSWQ6ICdmYXJtJywgY2F0ZWdvcnk6ICdyYXcnLCByZWNpcGU6ICdXYXRlciBcdTAwRDcwLjUnLCBsMVVuaXRzUGVySG91cjogNDIwLCB0cmFuc3BvcnRQZXJVbml0OiAwLjEsIHNvbGRBdDogJ0V4Y2hhbmdlIC8gQjJCIE9ubHknLCBiYXNlUHJpY2U6IDEuNiB9LFxuICB7IG5hbWU6ICdTdWdhcmNhbmUnLCBidWlsZGluZ0lkOiAnZmFybScsIGNhdGVnb3J5OiAnYWdyaWN1bHR1cmUnLCByZWNpcGU6ICdXYXRlciBcdTAwRDczLCBTZWVkcyBcdTAwRDcxJywgbDFVbml0c1BlckhvdXI6IDI0MCwgdHJhbnNwb3J0UGVyVW5pdDogMC41LCBzb2xkQXQ6ICdFeGNoYW5nZSAvIEIyQiBPbmx5JywgYmFzZVByaWNlOiAyLjYgfSxcbiAgeyBuYW1lOiAnVmVnZXRhYmxlcycsIGJ1aWxkaW5nSWQ6ICdmYXJtJywgY2F0ZWdvcnk6ICdhZ3JpY3VsdHVyZScsIHJlY2lwZTogJ1dhdGVyIFx1MDBENzIsIFNlZWRzIFx1MDBENzEnLCBsMVVuaXRzUGVySG91cjogMjEwLCB0cmFuc3BvcnRQZXJVbml0OiAwLjUsIHNvbGRBdDogJ0V4Y2hhbmdlIC8gQjJCIE9ubHknIH0sXG4gIHsgbmFtZTogJ1dvb2QnLCBidWlsZGluZ0lkOiAnZmFybScsIGNhdGVnb3J5OiAnYWdyaWN1bHR1cmUnLCByZWNpcGU6ICdXYXRlciBcdTAwRDc0LCBTZWVkcyBcdTAwRDcxJywgbDFVbml0c1BlckhvdXI6IDE0NSwgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScgfSxcblxuICAvLyAtLS0tIEZhc2hpb24gZmFjdG9yeSAtLS0tXG4gIHsgbmFtZTogJ0ZhYnJpYycsIGJ1aWxkaW5nSWQ6ICdmYXNoaW9uX2ZhY3RvcnknLCBjYXRlZ29yeTogJ2Zhc2hpb24nLCByZWNpcGU6ICdDb3R0b24gXHUwMEQ3MiwgUG93ZXIgXHUwMEQ3MScsIGwxVW5pdHNQZXJIb3VyOiAxMjAsIHRyYW5zcG9ydFBlclVuaXQ6IDAuNSwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScgfSxcbiAgeyBuYW1lOiAnVW5kZXJ3ZWFyJywgYnVpbGRpbmdJZDogJ2Zhc2hpb25fZmFjdG9yeScsIGNhdGVnb3J5OiAnZmFzaGlvbicsIHJlY2lwZTogJ0ZhYnJpYyBcdTAwRDcxJywgbDFVbml0c1BlckhvdXI6IDk1LCB0cmFuc3BvcnRQZXJVbml0OiAwLjUsIHNvbGRBdDogJ0Zhc2hpb24gc3RvcmUnIH0sXG4gIHsgbmFtZTogJ0dsb3ZlcycsIGJ1aWxkaW5nSWQ6ICdmYXNoaW9uX2ZhY3RvcnknLCBjYXRlZ29yeTogJ2Zhc2hpb24nLCByZWNpcGU6ICdGYWJyaWMgXHUwMEQ3MSwgTGVhdGhlciBcdTAwRDcwLjUnLCBsMVVuaXRzUGVySG91cjogNjgsIHRyYW5zcG9ydFBlclVuaXQ6IDAuNSwgc29sZEF0OiAnRmFzaGlvbiBzdG9yZScgfSxcbiAgeyBuYW1lOiAnRHJlc3MnLCBidWlsZGluZ0lkOiAnZmFzaGlvbl9mYWN0b3J5JywgY2F0ZWdvcnk6ICdmYXNoaW9uJywgcmVjaXBlOiAnRmFicmljIFx1MDBENzMsIFBsYXN0aWMgXHUwMEQ3MC41JywgbDFVbml0c1BlckhvdXI6IDUyLCB0cmFuc3BvcnRQZXJVbml0OiAxLCBzb2xkQXQ6ICdGYXNoaW9uIHN0b3JlJyB9LFxuICB7IG5hbWU6ICdTbmVha2VycycsIGJ1aWxkaW5nSWQ6ICdmYXNoaW9uX2ZhY3RvcnknLCBjYXRlZ29yeTogJ2Zhc2hpb24nLCByZWNpcGU6ICdQbGFzdGljIFx1MDBENzEsIEZhYnJpYyBcdTAwRDcxLCBMZWF0aGVyIFx1MDBENzAuNScsIGwxVW5pdHNQZXJIb3VyOiA0OCwgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnRmFzaGlvbiBzdG9yZScgfSxcbiAgeyBuYW1lOiAnU3RpbGV0dG8gSGVlbCcsIGJ1aWxkaW5nSWQ6ICdmYXNoaW9uX2ZhY3RvcnknLCBjYXRlZ29yeTogJ2Zhc2hpb24nLCByZWNpcGU6ICdMZWF0aGVyIFx1MDBENzEsIFBsYXN0aWMgXHUwMEQ3MC41JywgbDFVbml0c1BlckhvdXI6IDM2LCB0cmFuc3BvcnRQZXJVbml0OiAxLCBzb2xkQXQ6ICdGYXNoaW9uIHN0b3JlJyB9LFxuICB7IG5hbWU6ICdIYW5kYmFncycsIGJ1aWxkaW5nSWQ6ICdmYXNoaW9uX2ZhY3RvcnknLCBjYXRlZ29yeTogJ2Zhc2hpb24nLCByZWNpcGU6ICdMZWF0aGVyIFx1MDBENzIsIEZhYnJpYyBcdTAwRDcxJywgbDFVbml0c1BlckhvdXI6IDI4LCB0cmFuc3BvcnRQZXJVbml0OiAxLCBzb2xkQXQ6ICdGYXNoaW9uIHN0b3JlJyB9LFxuICB7IG5hbWU6ICdMdXh1cnkgd2F0Y2gnLCBidWlsZGluZ0lkOiAnZmFzaGlvbl9mYWN0b3J5JywgY2F0ZWdvcnk6ICdmYXNoaW9uJywgcmVjaXBlOiAnRWxlY3Ryb25pYyBjb21wb25lbnRzIFx1MDBENzIsIEdsYXNzIFx1MDBENzEsIEdvbGRlbiBiYXJzIFx1MDBENzAuMDUnLCBsMVVuaXRzUGVySG91cjogNi41LCB0cmFuc3BvcnRQZXJVbml0OiAxLCBzb2xkQXQ6ICdGYXNoaW9uIHN0b3JlJyB9LFxuICB7IG5hbWU6ICdOZWNrbGFjZScsIGJ1aWxkaW5nSWQ6ICdmYXNoaW9uX2ZhY3RvcnknLCBjYXRlZ29yeTogJ2Zhc2hpb24nLCByZWNpcGU6ICdHb2xkZW4gYmFycyBcdTAwRDcwLjA0LCBNaW5lcmFscyBcdTAwRDcyJywgbDFVbml0c1BlckhvdXI6IDkuNSwgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnRmFzaGlvbiBzdG9yZScgfSxcbiAgeyBuYW1lOiAnV2l0Y2ggY29zdHVtZScsIGJ1aWxkaW5nSWQ6ICdmYXNoaW9uX2ZhY3RvcnknLCBjYXRlZ29yeTogJ3NlYXNvbmFsJywgcmVjaXBlOiAnRmFicmljIFx1MDBENzMsIFBsYXN0aWMgXHUwMEQ3MScsIGwxVW5pdHNQZXJIb3VyOiA1NCwgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnSGFsbG93ZWVuIG1hcmtldCcgfSxcblxuICAvLyAtLS0tIEZvb2QgcHJvY2Vzc2luZyBwbGFudCAtLS0tXG4gIHsgbmFtZTogJ1N1Z2FyJywgYnVpbGRpbmdJZDogJ2Zvb2RfcHJvY2Vzc2luZ19wbGFudCcsIGNhdGVnb3J5OiAnZm9vZCcsIHJlY2lwZTogJ1N1Z2FyY2FuZSBcdTAwRDcyLCBQb3dlciBcdTAwRDcxJywgbDFVbml0c1BlckhvdXI6IDEzMCwgdHJhbnNwb3J0UGVyVW5pdDogMC41LCBzb2xkQXQ6ICdFeGNoYW5nZSAvIEIyQiBPbmx5JywgYmFzZVByaWNlOiA2LjIgfSxcbiAgeyBuYW1lOiAnQnV0dGVyJywgYnVpbGRpbmdJZDogJ2Zvb2RfcHJvY2Vzc2luZ19wbGFudCcsIGNhdGVnb3J5OiAnZm9vZCcsIHJlY2lwZTogJ01pbGsgXHUwMEQ3MywgUG93ZXIgXHUwMEQ3MScsIGwxVW5pdHNQZXJIb3VyOiA0NSwgdHJhbnNwb3J0UGVyVW5pdDogMC41LCBzb2xkQXQ6ICdSZXN0YXVyYW50JyB9LFxuICB7IG5hbWU6ICdDaGVlc2UnLCBidWlsZGluZ0lkOiAnZm9vZF9wcm9jZXNzaW5nX3BsYW50JywgY2F0ZWdvcnk6ICdmb29kJywgcmVjaXBlOiAnTWlsayBcdTAwRDc0LCBQb3dlciBcdTAwRDcxJywgbDFVbml0c1BlckhvdXI6IDM4LCB0cmFuc3BvcnRQZXJVbml0OiAxLCBzb2xkQXQ6ICdHcm9jZXJ5IHN0b3JlOyBSZXN0YXVyYW50JyB9LFxuICB7IG5hbWU6ICdWZWdldGFibGUgb2lsJywgYnVpbGRpbmdJZDogJ2Zvb2RfcHJvY2Vzc2luZ19wbGFudCcsIGNhdGVnb3J5OiAnZm9vZCcsIHJlY2lwZTogJ1ZlZ2V0YWJsZXMgXHUwMEQ3NCwgUG93ZXIgXHUwMEQ3MScsIGwxVW5pdHNQZXJIb3VyOiA2NCwgdHJhbnNwb3J0UGVyVW5pdDogMC41LCBzb2xkQXQ6ICdFeGNoYW5nZSAvIEIyQiBPbmx5JyB9LFxuICB7IG5hbWU6ICdQYXN0YScsIGJ1aWxkaW5nSWQ6ICdmb29kX3Byb2Nlc3NpbmdfcGxhbnQnLCBjYXRlZ29yeTogJ2Zvb2QnLCByZWNpcGU6ICdGbG91ciBcdTAwRDcyLCBFZ2dzIFx1MDBENzEsIFdhdGVyIFx1MDBENzEnLCBsMVVuaXRzUGVySG91cjogNTgsIHRyYW5zcG9ydFBlclVuaXQ6IDEsIHNvbGRBdDogJ0V4Y2hhbmdlIC8gQjJCIE9ubHknIH0sXG4gIHsgbmFtZTogJ0Nob2NvbGF0ZScsIGJ1aWxkaW5nSWQ6ICdmb29kX3Byb2Nlc3NpbmdfcGxhbnQnLCBjYXRlZ29yeTogJ2Zvb2QnLCByZWNpcGU6ICdDb2NvYSBcdTAwRDcyLCBTdWdhciBcdTAwRDcxLCBNaWxrIFx1MDBENzEnLCBsMVVuaXRzUGVySG91cjogNDIsIHRyYW5zcG9ydFBlclVuaXQ6IDEsIHNvbGRBdDogJ0dyb2Nlcnkgc3RvcmUnLCBiYXNlUHJpY2U6IDI0LjUgfSxcbiAgeyBuYW1lOiAnRnJvemVuIHBpenphJywgYnVpbGRpbmdJZDogJ2Zvb2RfcHJvY2Vzc2luZ19wbGFudCcsIGNhdGVnb3J5OiAnZm9vZCcsIHJlY2lwZTogJ0RvdWdoIFx1MDBENzEsIENoZWVzZSBcdTAwRDcxLCBTYXVjZSBcdTAwRDcwLjUnLCBsMVVuaXRzUGVySG91cjogMzQsIHRyYW5zcG9ydFBlclVuaXQ6IDEsIHNvbGRBdDogJ0dyb2Nlcnkgc3RvcmUnIH0sXG4gIHsgbmFtZTogJ0FwcGxlIGljZWNyZWFtJywgYnVpbGRpbmdJZDogJ2Zvb2RfcHJvY2Vzc2luZ19wbGFudCcsIGNhdGVnb3J5OiAnc2Vhc29uYWwnLCByZWNpcGU6ICdBcHBsZXMgXHUwMEQ3MiwgTWlsayBcdTAwRDcxLCBTdWdhciBcdTAwRDcxJywgbDFVbml0c1BlckhvdXI6IDUyLCB0cmFuc3BvcnRQZXJVbml0OiAxLCBzb2xkQXQ6ICdQb29sIG1hcmtldCcgfSxcbiAgeyBuYW1lOiAnQ2hvY29sYXRlIGljZWNyZWFtJywgYnVpbGRpbmdJZDogJ2Zvb2RfcHJvY2Vzc2luZ19wbGFudCcsIGNhdGVnb3J5OiAnc2Vhc29uYWwnLCByZWNpcGU6ICdDaG9jb2xhdGUgXHUwMEQ3MSwgTWlsayBcdTAwRDcxLCBTdWdhciBcdTAwRDcxJywgbDFVbml0c1BlckhvdXI6IDQ2LCB0cmFuc3BvcnRQZXJVbml0OiAxLCBzb2xkQXQ6ICdQb29sIG1hcmtldCcgfSxcbiAgeyBuYW1lOiAnQ3JlYW0gZWdnJywgYnVpbGRpbmdJZDogJ2Zvb2RfcHJvY2Vzc2luZ19wbGFudCcsIGNhdGVnb3J5OiAnc2Vhc29uYWwnLCByZWNpcGU6ICdDaG9jb2xhdGUgXHUwMEQ3MSwgU3VnYXIgXHUwMEQ3MSwgRWdncyBcdTAwRDcxJywgbDFVbml0c1BlckhvdXI6IDU2LCB0cmFuc3BvcnRQZXJVbml0OiAxLCBzb2xkQXQ6ICdTcHJpbmcgbWFya2V0JyB9LFxuICB7IG5hbWU6ICdFYXN0ZXIgQnVubnknLCBidWlsZGluZ0lkOiAnZm9vZF9wcm9jZXNzaW5nX3BsYW50JywgY2F0ZWdvcnk6ICdzZWFzb25hbCcsIHJlY2lwZTogJ0Nob2NvbGF0ZSBcdTAwRDcyLCBTdWdhciBcdTAwRDcxJywgbDFVbml0c1BlckhvdXI6IDQ0LCB0cmFuc3BvcnRQZXJVbml0OiAxLCBzb2xkQXQ6ICdTcHJpbmcgbWFya2V0JyB9LFxuICB7IG5hbWU6ICdSYW1hZGFuIHN3ZWV0cycsIGJ1aWxkaW5nSWQ6ICdmb29kX3Byb2Nlc3NpbmdfcGxhbnQnLCBjYXRlZ29yeTogJ3NlYXNvbmFsJywgcmVjaXBlOiAnRmxvdXIgXHUwMEQ3MiwgU3VnYXIgXHUwMEQ3MiwgQnV0dGVyIFx1MDBENzEnLCBsMVVuaXRzUGVySG91cjogNDgsIHRyYW5zcG9ydFBlclVuaXQ6IDEsIHNvbGRBdDogJ0dyb2Nlcnkgc3RvcmUnIH0sXG5cbiAgLy8gLS0tLSBGb3Jlc3QgbnVyc2VyeSAtLS0tXG4gIHsgbmFtZTogJ1RyZWUnLCBidWlsZGluZ0lkOiAnZm9yZXN0X251cnNlcnknLCBjYXRlZ29yeTogJ3NlYXNvbmFsJywgcmVjaXBlOiAnV2F0ZXIgXHUwMEQ3NSwgU2VlZHMgXHUwMEQ3MicsIGwxVW5pdHNQZXJIb3VyOiAzMiwgdHJhbnNwb3J0UGVyVW5pdDogMiwgc29sZEF0OiAnWG1hcyBtYXJrZXQnIH0sXG5cbiAgLy8gLS0tLSBHZW5lcmFsIGNvbnRyYWN0b3IgLS0tLVxuICB7IG5hbWU6ICdDb25zdHJ1Y3Rpb24gdW5pdHMnLCBidWlsZGluZ0lkOiAnZ2VuZXJhbF9jb250cmFjdG9yJywgY2F0ZWdvcnk6ICdjb25zdHJ1Y3Rpb24nLCByZWNpcGU6ICdSZWluZm9yY2VkIGNvbmNyZXRlIFx1MDBENzEsIEJyaWNrcyBcdTAwRDc0LCBQbGFua3MgXHUwMEQ3NCwgQmVhbXMgXHUwMEQ3MSwgVG9vbHMgXHUwMEQ3MC41JywgbDFVbml0c1BlckhvdXI6IDE4LCB0cmFuc3BvcnRQZXJVbml0OiA1LCBzb2xkQXQ6ICdFeGNoYW5nZSAvIEIyQiBPbmx5JyB9LFxuXG4gIC8vIC0tLS0gSGFuZ2FyIC0tLS1cbiAgeyBuYW1lOiAnU2luZ2xlIGVuZ2luZSBwbGFuZScsIGJ1aWxkaW5nSWQ6ICdoYW5nYXInLCBjYXRlZ29yeTogJ2Flcm9zcGFjZScsIHJlY2lwZTogJ0Z1c2VsYWdlIFx1MDBENzEsIFdpbmcgXHUwMEQ3MiwgQ29ja3BpdCBcdTAwRDcxLCBDb21idXN0aW9uIGVuZ2luZSBcdTAwRDcxJywgbDFVbml0c1BlckhvdXI6IDEuOCwgdHJhbnNwb3J0UGVyVW5pdDogMjAsIHNvbGRBdDogJ1NhbGVzIG9mZmljZXMnIH0sXG4gIHsgbmFtZTogJ0x1eHVyeSBqZXQnLCBidWlsZGluZ0lkOiAnaGFuZ2FyJywgY2F0ZWdvcnk6ICdhZXJvc3BhY2UnLCByZWNpcGU6ICdGdXNlbGFnZSBcdTAwRDc0LCBXaW5nIFx1MDBENzIsIENvY2twaXQgXHUwMEQ3MSwgSmV0IGVuZ2luZSBcdTAwRDcyLCBMdXh1cnkgY2FyIGludGVyaW9yIFx1MDBENzQnLCBsMVVuaXRzUGVySG91cjogMC40NSwgdHJhbnNwb3J0UGVyVW5pdDogNTAsIHNvbGRBdDogJ1NhbGVzIG9mZmljZXMnIH0sXG4gIHsgbmFtZTogJ0p1bWJvIGpldCcsIGJ1aWxkaW5nSWQ6ICdoYW5nYXInLCBjYXRlZ29yeTogJ2Flcm9zcGFjZScsIHJlY2lwZTogJ0Z1c2VsYWdlIFx1MDBENzEyLCBXaW5nIFx1MDBENzQsIENvY2twaXQgXHUwMEQ3MiwgSmV0IGVuZ2luZSBcdTAwRDc0LCBCYXNpYyBpbnRlcmlvciBcdTAwRDcxMicsIGwxVW5pdHNQZXJIb3VyOiAwLjIyLCB0cmFuc3BvcnRQZXJVbml0OiAxMDAsIHNvbGRBdDogJ1NhbGVzIG9mZmljZXMnIH0sXG5cbiAgLy8gLS0tLSBNaWxsIC0tLS1cbiAgeyBuYW1lOiAnRmxvdXInLCBidWlsZGluZ0lkOiAnbWlsbCcsIGNhdGVnb3J5OiAnZm9vZCcsIHJlY2lwZTogJ0dyYWluIFx1MDBENzInLCBsMVVuaXRzUGVySG91cjogMTEwLCB0cmFuc3BvcnRQZXJVbml0OiAwLjUsIHNvbGRBdDogJ0V4Y2hhbmdlIC8gQjJCIE9ubHknLCBiYXNlUHJpY2U6IDUuNiB9LFxuICB7IG5hbWU6ICdGb2RkZXInLCBidWlsZGluZ0lkOiAnbWlsbCcsIGNhdGVnb3J5OiAnYWdyaWN1bHR1cmUnLCByZWNpcGU6ICdHcmFpbiBcdTAwRDcyLCBXYXRlciBcdTAwRDcxJywgbDFVbml0c1BlckhvdXI6IDE4MCwgdHJhbnNwb3J0UGVyVW5pdDogMC41LCBzb2xkQXQ6ICdFeGNoYW5nZSAvIEIyQiBPbmx5JyB9LFxuICB7IG5hbWU6ICdDb2ZmZWUgcG93ZGVyJywgYnVpbGRpbmdJZDogJ21pbGwnLCBjYXRlZ29yeTogJ2Zvb2QnLCByZWNpcGU6ICdDb2ZmZWUgYmVhbnMgXHUwMEQ3NCwgUG93ZXIgXHUwMEQ3MScsIGwxVW5pdHNQZXJIb3VyOiA2NSwgdHJhbnNwb3J0UGVyVW5pdDogMC41LCBzb2xkQXQ6ICdHcm9jZXJ5IHN0b3JlOyBSZXN0YXVyYW50JywgYmFzZVByaWNlOiAxOC4wIH0sXG5cbiAgLy8gLS0tLSBNaW5lIC0tLS1cbiAgeyBuYW1lOiAnTWluZXJhbHMnLCBidWlsZGluZ0lkOiAnbWluZScsIGNhdGVnb3J5OiAncmF3JywgcmVjaXBlOiAnUG93ZXIgXHUwMEQ3MTAsIFdhdGVyIFx1MDBENzInLCBsMVVuaXRzUGVySG91cjogMTM1LCB0cmFuc3BvcnRQZXJVbml0OiAxLCBzb2xkQXQ6ICdFeGNoYW5nZSAvIEIyQiBPbmx5JyB9LFxuICB7IG5hbWU6ICdCYXV4aXRlJywgYnVpbGRpbmdJZDogJ21pbmUnLCBjYXRlZ29yeTogJ3JhdycsIHJlY2lwZTogJ1Bvd2VyIFx1MDBENzEyLCBXYXRlciBcdTAwRDcxJywgbDFVbml0c1BlckhvdXI6IDEyMCwgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScgfSxcbiAgeyBuYW1lOiAnSXJvbiBvcmUnLCBidWlsZGluZ0lkOiAnbWluZScsIGNhdGVnb3J5OiAncmF3JywgcmVjaXBlOiAnUG93ZXIgXHUwMEQ3OCwgV2F0ZXIgXHUwMEQ3MScsIGwxVW5pdHNQZXJIb3VyOiAxNzUsIHRyYW5zcG9ydFBlclVuaXQ6IDEsIHNvbGRBdDogJ0V4Y2hhbmdlIC8gQjJCIE9ubHknIH0sXG4gIHsgbmFtZTogJ0dvbGQgb3JlJywgYnVpbGRpbmdJZDogJ21pbmUnLCBjYXRlZ29yeTogJ3JhdycsIHJlY2lwZTogJ1Bvd2VyIFx1MDBENzI1LCBXYXRlciBcdTAwRDc0JywgbDFVbml0c1BlckhvdXI6IDQ1LCB0cmFuc3BvcnRQZXJVbml0OiAxLCBzb2xkQXQ6ICdFeGNoYW5nZSAvIEIyQiBPbmx5JyB9LFxuXG4gIC8vIC0tLS0gT2lsIHJpZyAtLS0tXG4gIHsgbmFtZTogJ0NydWRlIG9pbCcsIGJ1aWxkaW5nSWQ6ICdvaWxfcmlnJywgY2F0ZWdvcnk6ICdyYXcnLCByZWNpcGU6ICdQb3dlciBcdTAwRDcyMCcsIGwxVW5pdHNQZXJIb3VyOiA5NSwgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScgfSxcbiAgeyBuYW1lOiAnTWV0aGFuZScsIGJ1aWxkaW5nSWQ6ICdvaWxfcmlnJywgY2F0ZWdvcnk6ICdyYXcnLCByZWNpcGU6ICdQb3dlciBcdTAwRDcxOCcsIGwxVW5pdHNQZXJIb3VyOiA4OCwgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScgfSxcblxuICAvLyAtLS0tIFBvd2VyIHBsYW50IC0tLS1cbiAgeyBuYW1lOiAnUG93ZXInLCBidWlsZGluZ0lkOiAncG93ZXJfcGxhbnQnLCBjYXRlZ29yeTogJ3JhdycsIHJlY2lwZTogJycsIGwxVW5pdHNQZXJIb3VyOiAxMjAwLCB0cmFuc3BvcnRQZXJVbml0OiAwLCBzb2xkQXQ6ICdFeGNoYW5nZSAvIEIyQiBPbmx5JywgYmFzZVByaWNlOiAwLjI0IH0sXG5cbiAgLy8gLS0tLSBQcm9wdWxzaW9uIGZhY3RvcnkgLS0tLVxuICB7IG5hbWU6ICdFbGVjdHJpYyBtb3RvcicsIGJ1aWxkaW5nSWQ6ICdwcm9wdWxzaW9uX2ZhY3RvcnknLCBjYXRlZ29yeTogJ2F1dG9tb3RpdmUnLCByZWNpcGU6ICdTdGVlbCBcdTAwRDcyLCBFbGVjdHJvbmljIGNvbXBvbmVudHMgXHUwMEQ3MycsIGwxVW5pdHNQZXJIb3VyOiAyNCwgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScgfSxcbiAgeyBuYW1lOiAnQ29tYnVzdGlvbiBlbmdpbmUnLCBidWlsZGluZ0lkOiAncHJvcHVsc2lvbl9mYWN0b3J5JywgY2F0ZWdvcnk6ICdhdXRvbW90aXZlJywgcmVjaXBlOiAnU3RlZWwgXHUwMEQ3NiwgQWx1bWluaXVtIFx1MDBENzQsIEVsZWN0cm9uaWMgY29tcG9uZW50cyBcdTAwRDcyJywgbDFVbml0c1BlckhvdXI6IDE0LCB0cmFuc3BvcnRQZXJVbml0OiAyLCBzb2xkQXQ6ICdFeGNoYW5nZSAvIEIyQiBPbmx5JyB9LFxuICB7IG5hbWU6ICdKZXQgZW5naW5lJywgYnVpbGRpbmdJZDogJ3Byb3B1bHNpb25fZmFjdG9yeScsIGNhdGVnb3J5OiAnYWVyb3NwYWNlJywgcmVjaXBlOiAnQWx1bWluaXVtIFx1MDBENzIwLCBTdGVlbCBcdTAwRDcxNSwgSGlnaCBncmFkZSBlLWNvbXBzIFx1MDBENzQnLCBsMVVuaXRzUGVySG91cjogMy4yLCB0cmFuc3BvcnRQZXJVbml0OiA1LCBzb2xkQXQ6ICdFeGNoYW5nZSAvIEIyQiBPbmx5JyB9LFxuICB7IG5hbWU6ICdSb2NrZXQgZW5naW5lJywgYnVpbGRpbmdJZDogJ3Byb3B1bHNpb25fZmFjdG9yeScsIGNhdGVnb3J5OiAnYWVyb3NwYWNlJywgcmVjaXBlOiAnU3RlZWwgXHUwMEQ3MjUsIEFsdW1pbml1bSBcdTAwRDcyMCwgSGlnaCBncmFkZSBlLWNvbXBzIFx1MDBENzYnLCBsMVVuaXRzUGVySG91cjogMi4xLCB0cmFuc3BvcnRQZXJVbml0OiAxMCwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScgfSxcbiAgeyBuYW1lOiAnU29saWQgZnVlbCBib29zdGVyJywgYnVpbGRpbmdJZDogJ3Byb3B1bHNpb25fZmFjdG9yeScsIGNhdGVnb3J5OiAnYWVyb3NwYWNlJywgcmVjaXBlOiAnQWx1bWluaXVtIFx1MDBENzMwLCBDaGVtaWNhbHMgXHUwMEQ3NDAsIFJvY2tldCBmdWVsIFx1MDBENzEwMCcsIGwxVW5pdHNQZXJIb3VyOiA0LjUsIHRyYW5zcG9ydFBlclVuaXQ6IDEwLCBzb2xkQXQ6ICdFeGNoYW5nZSAvIEIyQiBPbmx5JyB9LFxuICB7IG5hbWU6ICdJb24gZHJpdmUnLCBidWlsZGluZ0lkOiAncHJvcHVsc2lvbl9mYWN0b3J5JywgY2F0ZWdvcnk6ICdhZXJvc3BhY2UnLCByZWNpcGU6ICdIaWdoIGdyYWRlIGUtY29tcHMgXHUwMEQ3OCwgQmF0dGVyaWVzIFx1MDBENzEyLCBDYXJib24gY29tcG9zaXRlIFx1MDBENzEwJywgbDFVbml0c1BlckhvdXI6IDEuNCwgdHJhbnNwb3J0UGVyVW5pdDogNSwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScgfSxcblxuICAvLyAtLS0tIFF1YXJyeSAtLS0tXG4gIHsgbmFtZTogJ1NhbmQnLCBidWlsZGluZ0lkOiAncXVhcnJ5JywgY2F0ZWdvcnk6ICdyYXcnLCByZWNpcGU6ICdQb3dlciBcdTAwRDcyJywgbDFVbml0c1BlckhvdXI6IDM2MCwgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScgfSxcbiAgeyBuYW1lOiAnQ2xheScsIGJ1aWxkaW5nSWQ6ICdxdWFycnknLCBjYXRlZ29yeTogJ3JhdycsIHJlY2lwZTogJ1Bvd2VyIFx1MDBENzInLCBsMVVuaXRzUGVySG91cjogMzIwLCB0cmFuc3BvcnRQZXJVbml0OiAxLCBzb2xkQXQ6ICdFeGNoYW5nZSAvIEIyQiBPbmx5JyB9LFxuICB7IG5hbWU6ICdMaW1lc3RvbmUnLCBidWlsZGluZ0lkOiAncXVhcnJ5JywgY2F0ZWdvcnk6ICdyYXcnLCByZWNpcGU6ICdQb3dlciBcdTAwRDczJywgbDFVbml0c1BlckhvdXI6IDI4MCwgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScgfSxcblxuICAvLyAtLS0tIFJhbmNoIC0tLS1cbiAgeyBuYW1lOiAnRWdncycsIGJ1aWxkaW5nSWQ6ICdyYW5jaCcsIGNhdGVnb3J5OiAnYWdyaWN1bHR1cmUnLCByZWNpcGU6ICdHcmFpbiBcdTAwRDcxLCBXYXRlciBcdTAwRDcxJywgbDFVbml0c1BlckhvdXI6IDE0MCwgdHJhbnNwb3J0UGVyVW5pdDogMC41LCBzb2xkQXQ6ICdHcm9jZXJ5IHN0b3JlJyB9LFxuICB7IG5hbWU6ICdNaWxrJywgYnVpbGRpbmdJZDogJ3JhbmNoJywgY2F0ZWdvcnk6ICdhZ3JpY3VsdHVyZScsIHJlY2lwZTogJ0ZvZGRlciBcdTAwRDcxLCBXYXRlciBcdTAwRDcyJywgbDFVbml0c1BlckhvdXI6IDExMCwgdHJhbnNwb3J0UGVyVW5pdDogMC41LCBzb2xkQXQ6ICdSZXN0YXVyYW50JyB9LFxuICB7IG5hbWU6ICdMZWF0aGVyJywgYnVpbGRpbmdJZDogJ3JhbmNoJywgY2F0ZWdvcnk6ICdhZ3JpY3VsdHVyZScsIHJlY2lwZTogJ0ZvZGRlciBcdTAwRDcyLCBXYXRlciBcdTAwRDcyJywgbDFVbml0c1BlckhvdXI6IDUyLCB0cmFuc3BvcnRQZXJVbml0OiAwLjUsIHNvbGRBdDogJ0V4Y2hhbmdlIC8gQjJCIE9ubHknIH0sXG4gIHsgbmFtZTogJ0Nvd3MnLCBidWlsZGluZ0lkOiAncmFuY2gnLCBjYXRlZ29yeTogJ2FncmljdWx0dXJlJywgcmVjaXBlOiAnRm9kZGVyIFx1MDBENzQsIFdhdGVyIFx1MDBENzQnLCBsMVVuaXRzUGVySG91cjogMTgsIHRyYW5zcG9ydFBlclVuaXQ6IDIsIHNvbGRBdDogJ0V4Y2hhbmdlIC8gQjJCIE9ubHknIH0sXG4gIHsgbmFtZTogJ1BpZ3MnLCBidWlsZGluZ0lkOiAncmFuY2gnLCBjYXRlZ29yeTogJ2FncmljdWx0dXJlJywgcmVjaXBlOiAnRm9kZGVyIFx1MDBENzMsIFdhdGVyIFx1MDBENzMnLCBsMVVuaXRzUGVySG91cjogMjYsIHRyYW5zcG9ydFBlclVuaXQ6IDIsIHNvbGRBdDogJ0V4Y2hhbmdlIC8gQjJCIE9ubHknIH0sXG5cbiAgLy8gLS0tLSBSZWZpbmVyeSAtLS0tXG4gIHsgbmFtZTogJ1BldHJvbCcsIGJ1aWxkaW5nSWQ6ICdyZWZpbmVyeScsIGNhdGVnb3J5OiAnbWF0ZXJpYWxzJywgcmVjaXBlOiAnQ3J1ZGUgb2lsIFx1MDBENzEsIEV0aGFub2wgXHUwMEQ3MC4yLCBQb3dlciBcdTAwRDc1JywgbDFVbml0c1BlckhvdXI6IDg1LCB0cmFuc3BvcnRQZXJVbml0OiAxLCBzb2xkQXQ6ICdHYXMgc3RhdGlvbicgfSxcbiAgeyBuYW1lOiAnRGllc2VsJywgYnVpbGRpbmdJZDogJ3JlZmluZXJ5JywgY2F0ZWdvcnk6ICdtYXRlcmlhbHMnLCByZWNpcGU6ICdDcnVkZSBvaWwgXHUwMEQ3MSwgRXRoYW5vbCBcdTAwRDcwLjEsIFBvd2VyIFx1MDBENzUnLCBsMVVuaXRzUGVySG91cjogOTAsIHRyYW5zcG9ydFBlclVuaXQ6IDEsIHNvbGRBdDogJ0dhcyBzdGF0aW9uJyB9LFxuICB7IG5hbWU6ICdQbGFzdGljJywgYnVpbGRpbmdJZDogJ3JlZmluZXJ5JywgY2F0ZWdvcnk6ICdtYXRlcmlhbHMnLCByZWNpcGU6ICdDcnVkZSBvaWwgXHUwMEQ3MC41LCBQb3dlciBcdTAwRDc1JywgbDFVbml0c1BlckhvdXI6IDEzNSwgdHJhbnNwb3J0UGVyVW5pdDogMC41LCBzb2xkQXQ6ICdFeGNoYW5nZSAvIEIyQiBPbmx5JyB9LFxuICB7IG5hbWU6ICdDYXJib24gZmliZXJzJywgYnVpbGRpbmdJZDogJ3JlZmluZXJ5JywgY2F0ZWdvcnk6ICdtYXRlcmlhbHMnLCByZWNpcGU6ICdDcnVkZSBvaWwgXHUwMEQ3MSwgUG93ZXIgXHUwMEQ3MTAnLCBsMVVuaXRzUGVySG91cjogNzYsIHRyYW5zcG9ydFBlclVuaXQ6IDAuNSwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScgfSxcbiAgeyBuYW1lOiAnUm9ja2V0IGZ1ZWwnLCBidWlsZGluZ0lkOiAncmVmaW5lcnknLCBjYXRlZ29yeTogJ2Flcm9zcGFjZScsIHJlY2lwZTogJ01ldGhhbmUgXHUwMEQ3MSwgUG93ZXIgXHUwMEQ3OCcsIGwxVW5pdHNQZXJIb3VyOiA5NSwgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScgfSxcblxuICAvLyAtLS0tIFNoaXBwaW5nIGRlcG90IC0tLS1cbiAgeyBuYW1lOiAnVHJhbnNwb3J0JywgYnVpbGRpbmdJZDogJ3NoaXBwaW5nX2RlcG90JywgY2F0ZWdvcnk6ICdtYXRlcmlhbHMnLCByZWNpcGU6ICdQb3dlciBcdTAwRDcyLCBEaWVzZWwgXHUwMEQ3MC4wNScsIGwxVW5pdHNQZXJIb3VyOiA2NTAsIHRyYW5zcG9ydFBlclVuaXQ6IDAsIHNvbGRBdDogJ0V4Y2hhbmdlIC8gQjJCIE9ubHknLCBiYXNlUHJpY2U6IDAuNDIgfSxcblxuICAvLyAtLS0tIFNsYXVnaHRlcmhvdXNlIC0tLS1cbiAgeyBuYW1lOiAnU3RlYWsnLCBidWlsZGluZ0lkOiAnc2xhdWdodGVyaG91c2UnLCBjYXRlZ29yeTogJ2Zvb2QnLCByZWNpcGU6ICdDb3dzIFx1MDBENzAuNSwgUG93ZXIgXHUwMEQ3MicsIGwxVW5pdHNQZXJIb3VyOiAzMiwgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnR3JvY2VyeSBzdG9yZScgfSxcbiAgeyBuYW1lOiAnU2F1c2FnZXMnLCBidWlsZGluZ0lkOiAnc2xhdWdodGVyaG91c2UnLCBjYXRlZ29yeTogJ2Zvb2QnLCByZWNpcGU6ICdQaWdzIFx1MDBENzAuNSwgUG93ZXIgXHUwMEQ3MicsIGwxVW5pdHNQZXJIb3VyOiA0NCwgdHJhbnNwb3J0UGVyVW5pdDogMSwgc29sZEF0OiAnR3JvY2VyeSBzdG9yZScgfSxcblxuICAvLyAtLS0tIFZlcnRpY2FsIGludGVncmF0aW9uIGZhY2lsaXR5IC0tLS1cbiAgeyBuYW1lOiAnU3ViLW9yYml0YWwgcm9ja2V0JywgYnVpbGRpbmdJZDogJ3ZlcnRpY2FsX2ludGVncmF0aW9uX2ZhY2lsaXR5JywgY2F0ZWdvcnk6ICdhZXJvc3BhY2UnLCByZWNpcGU6ICdTdWItb3JiaXRhbCAybmQgc3RhZ2UgXHUwMEQ3MSwgU29saWQgZnVlbCBib29zdGVyIFx1MDBENzIsIEZsaWdodCBjb21wdXRlciBcdTAwRDcxJywgbDFVbml0c1BlckhvdXI6IDAuODUsIHRyYW5zcG9ydFBlclVuaXQ6IDUwLCBzb2xkQXQ6ICdTYWxlcyBvZmZpY2VzJyB9LFxuICB7IG5hbWU6ICdCRlInLCBidWlsZGluZ0lkOiAndmVydGljYWxfaW50ZWdyYXRpb25fZmFjaWxpdHknLCBjYXRlZ29yeTogJ2Flcm9zcGFjZScsIHJlY2lwZTogJ09yYml0YWwgYm9vc3RlciBcdTAwRDcxLCBTdGFyc2hpcCBcdTAwRDcxJywgbDFVbml0c1BlckhvdXI6IDAuMTQsIHRyYW5zcG9ydFBlclVuaXQ6IDIwMCwgc29sZEF0OiAnU2FsZXMgb2ZmaWNlcycgfSxcblxuICAvLyAtLS0tIFdhdGVyIHJlc2Vydm9pciAtLS0tXG4gIHsgbmFtZTogJ1dhdGVyJywgYnVpbGRpbmdJZDogJ3Jlc2Vydm9pcicsIGNhdGVnb3J5OiAncmF3JywgcmVjaXBlOiAnJywgbDFVbml0c1BlckhvdXI6IDI2MCwgdHJhbnNwb3J0UGVyVW5pdDogMCwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScsIGJhc2VQcmljZTogMC40NSB9LFxuXG4gIC8vIC0tLS0gUmVzZWFyY2ggdW5pdHMgKGFsbCA5IFJlc2VhcmNoIGJ1aWxkaW5ncyArIGxlZ2FjeSBBZ3JpLVJlc2VhcmNoKSAtLS0tXG4gIHsgbmFtZTogJ0FncmktUmVzZWFyY2gnLCBidWlsZGluZ0lkOiAncmRfbGFiJywgY2F0ZWdvcnk6ICdyZXNlYXJjaCcsIHJlY2lwZTogJycsIGwxVW5pdHNQZXJIb3VyOiAzLjUsIHRyYW5zcG9ydFBlclVuaXQ6IDAsIHNvbGRBdDogJ0V4Y2hhbmdlIC8gQjJCIE9ubHknLCBiYXNlUHJpY2U6IDg1IH0sXG4gIHsgbmFtZTogJ0F1dG9tb3RpdmUgcmVzZWFyY2gnLCBidWlsZGluZ0lkOiAnYXV0b21vdGl2ZV9yZCcsIGNhdGVnb3J5OiAncmVzZWFyY2gnLCByZWNpcGU6ICcnLCBsMVVuaXRzUGVySG91cjogMi41LCB0cmFuc3BvcnRQZXJVbml0OiAwLCBzb2xkQXQ6ICdFeGNoYW5nZSAvIEIyQiBPbmx5JywgYmFzZVByaWNlOiAyODAgfSxcbiAgeyBuYW1lOiAnQnJlZWRpbmcgcmVzZWFyY2gnLCBidWlsZGluZ0lkOiAnYnJlZWRpbmdfbGFib3JhdG9yeScsIGNhdGVnb3J5OiAncmVzZWFyY2gnLCByZWNpcGU6ICcnLCBsMVVuaXRzUGVySG91cjogMy4wLCB0cmFuc3BvcnRQZXJVbml0OiAwLCBzb2xkQXQ6ICdFeGNoYW5nZSAvIEIyQiBPbmx5JywgYmFzZVByaWNlOiAyMTAgfSxcbiAgeyBuYW1lOiAnQ2hlbWlzdHJ5IHJlc2VhcmNoJywgYnVpbGRpbmdJZDogJ2NoZW1pc3RyeV9sYWJvcmF0b3J5JywgY2F0ZWdvcnk6ICdyZXNlYXJjaCcsIHJlY2lwZTogJycsIGwxVW5pdHNQZXJIb3VyOiAyLjgsIHRyYW5zcG9ydFBlclVuaXQ6IDAsIHNvbGRBdDogJ0V4Y2hhbmdlIC8gQjJCIE9ubHknLCBiYXNlUHJpY2U6IDI0MCB9LFxuICB7IG5hbWU6ICdNYXRlcmlhbHMgcmVzZWFyY2gnLCBidWlsZGluZ0lkOiAnY2hlbWlzdHJ5X2xhYm9yYXRvcnknLCBjYXRlZ29yeTogJ3Jlc2VhcmNoJywgcmVjaXBlOiAnJywgbDFVbml0c1BlckhvdXI6IDIuOCwgdHJhbnNwb3J0UGVyVW5pdDogMCwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScsIGJhc2VQcmljZTogMjM1IH0sXG4gIHsgbmFtZTogJ0Zhc2hpb24gcmVzZWFyY2gnLCBidWlsZGluZ0lkOiAnZmFzaGlvbl9kZXNpZ24nLCBjYXRlZ29yeTogJ3Jlc2VhcmNoJywgcmVjaXBlOiAnJywgbDFVbml0c1BlckhvdXI6IDMuNCwgdHJhbnNwb3J0UGVyVW5pdDogMCwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScsIGJhc2VQcmljZTogMTk1IH0sXG4gIHsgbmFtZTogJ1JlY2lwZXMnLCBidWlsZGluZ0lkOiAna2l0Y2hlbicsIGNhdGVnb3J5OiAncmVzZWFyY2gnLCByZWNpcGU6ICcnLCBsMVVuaXRzUGVySG91cjogMy4yLCB0cmFuc3BvcnRQZXJVbml0OiAwLCBzb2xkQXQ6ICdFeGNoYW5nZSAvIEIyQiBPbmx5JywgYmFzZVByaWNlOiAyMjAgfSxcbiAgeyBuYW1lOiAnQWVyb3NwYWNlIHJlc2VhcmNoJywgYnVpbGRpbmdJZDogJ2xhdW5jaF9wYWQnLCBjYXRlZ29yeTogJ3Jlc2VhcmNoJywgcmVjaXBlOiAnU3ViLW9yYml0YWwgcm9ja2V0IFx1MDBENzAuMDInLCBsMVVuaXRzUGVySG91cjogMi4yLCB0cmFuc3BvcnRQZXJVbml0OiAwLCBzb2xkQXQ6ICdFeGNoYW5nZSAvIEIyQiBPbmx5JywgYmFzZVByaWNlOiA0MjAgfSxcbiAgeyBuYW1lOiAnRWxlY3Ryb25pY3MgcmVzZWFyY2gnLCBidWlsZGluZ0lkOiAncGh5c2ljc19sYWJvcmF0b3J5JywgY2F0ZWdvcnk6ICdyZXNlYXJjaCcsIHJlY2lwZTogJycsIGwxVW5pdHNQZXJIb3VyOiAyLjQsIHRyYW5zcG9ydFBlclVuaXQ6IDAsIHNvbGRBdDogJ0V4Y2hhbmdlIC8gQjJCIE9ubHknLCBiYXNlUHJpY2U6IDMxMCB9LFxuICB7IG5hbWU6ICdFbmVyZ3kgcmVzZWFyY2gnLCBidWlsZGluZ0lkOiAncGh5c2ljc19sYWJvcmF0b3J5JywgY2F0ZWdvcnk6ICdyZXNlYXJjaCcsIHJlY2lwZTogJycsIGwxVW5pdHNQZXJIb3VyOiAzLjAsIHRyYW5zcG9ydFBlclVuaXQ6IDAsIHNvbGRBdDogJ0V4Y2hhbmdlIC8gQjJCIE9ubHknLCBiYXNlUHJpY2U6IDI1MCB9LFxuICB7IG5hbWU6ICdNaW5pbmcgcmVzZWFyY2gnLCBidWlsZGluZ0lkOiAncGh5c2ljc19sYWJvcmF0b3J5JywgY2F0ZWdvcnk6ICdyZXNlYXJjaCcsIHJlY2lwZTogJycsIGwxVW5pdHNQZXJIb3VyOiAzLjAsIHRyYW5zcG9ydFBlclVuaXQ6IDAsIHNvbGRBdDogJ0V4Y2hhbmdlIC8gQjJCIE9ubHknLCBiYXNlUHJpY2U6IDI0NSB9LFxuICB7IG5hbWU6ICdQbGFudCByZXNlYXJjaCcsIGJ1aWxkaW5nSWQ6ICdwbGFudF9yZXNlYXJjaF9jZW50ZXInLCBjYXRlZ29yeTogJ3Jlc2VhcmNoJywgcmVjaXBlOiAnJywgbDFVbml0c1BlckhvdXI6IDMuNiwgdHJhbnNwb3J0UGVyVW5pdDogMCwgc29sZEF0OiAnRXhjaGFuZ2UgLyBCMkIgT25seScsIGJhc2VQcmljZTogMTg1IH0sXG4gIHsgbmFtZTogJ1NvZnR3YXJlJywgYnVpbGRpbmdJZDogJ3NvZnR3YXJlX3JkJywgY2F0ZWdvcnk6ICdyZXNlYXJjaCcsIHJlY2lwZTogJycsIGwxVW5pdHNQZXJIb3VyOiAyLjYsIHRyYW5zcG9ydFBlclVuaXQ6IDAsIHNvbGRBdDogJ0V4Y2hhbmdlIC8gQjJCIE9ubHknLCBiYXNlUHJpY2U6IDM0MCB9LFxuXTtcblxuZnVuY3Rpb24gcGFyc2VSZWNpcGVTdHJpbmcocmVjaXBlU3RyPzogc3RyaW5nKTogUmVjaXBlSW5wdXRbXSB7XG4gIGlmICghcmVjaXBlU3RyIHx8ICFyZWNpcGVTdHIudHJpbSgpKSByZXR1cm4gW107XG4gIGNvbnN0IHBhcnRzID0gcmVjaXBlU3RyLnNwbGl0KCcsJyk7XG4gIGNvbnN0IGlucHV0czogUmVjaXBlSW5wdXRbXSA9IFtdO1xuICBmb3IgKGNvbnN0IHBhcnQgb2YgcGFydHMpIHtcbiAgICBjb25zdCB0cmltbWVkID0gcGFydC50cmltKCk7XG4gICAgaWYgKCF0cmltbWVkKSBjb250aW51ZTtcbiAgICBjb25zdCBtYXRjaCA9IHRyaW1tZWQubWF0Y2goL14oLis/KVxccypbXHUwMEQ3eF1cXHMqKFswLTkuXSspJC9pKTtcbiAgICBpZiAoIW1hdGNoKSBjb250aW51ZTtcbiAgICBjb25zdCBpdGVtTmFtZSA9IG1hdGNoWzFdLnRyaW0oKTtcbiAgICBjb25zdCBxdHkgPSBwYXJzZUZsb2F0KG1hdGNoWzJdKTtcbiAgICBpZiAoTnVtYmVyLmlzRmluaXRlKHF0eSkgJiYgcXR5ID4gMCkge1xuICAgICAgaW5wdXRzLnB1c2goeyBpdGVtSWQ6IHRvSXRlbUlkKGl0ZW1OYW1lKSwgcXR5IH0pO1xuICAgIH1cbiAgfVxuICByZXR1cm4gaW5wdXRzO1xufVxuXG5leHBvcnQgZnVuY3Rpb24gYnVpbGRDYXRhbG9nRGF0YSgpOiB7XG4gIHJlc291cmNlczogUmVjb3JkPFJlc291cmNlSWQsIFJlc291cmNlRGVmPjtcbiAgYnVpbGRpbmdzOiBSZWNvcmQ8c3RyaW5nLCBCdWlsZGluZ0RlZj47XG59IHtcbiAgY29uc3QgYnVpbGRpbmdTcGVjTWFwID0gbmV3IE1hcDxzdHJpbmcsIFJhd0J1aWxkaW5nU3BlYz4oKTtcbiAgZm9yIChjb25zdCBiIG9mIFJBV19CVUlMRElOR1MpIHtcbiAgICBidWlsZGluZ1NwZWNNYXAuc2V0KGIuaWQsIGIpO1xuICB9XG5cbiAgLy8gRmlyc3QgcGFzczogY29sbGVjdCBwYXJzZWQgaW5wdXRzIHBlciBpdGVtXG4gIGNvbnN0IHBhcnNlZEl0ZW1zID0gUkFXX0lURU1TLm1hcCgoaXRlbSkgPT4gKHtcbiAgICAuLi5pdGVtLFxuICAgIGlkOiBpdGVtLmlkID8/IHRvSXRlbUlkKGl0ZW0ubmFtZSksXG4gICAgaW5wdXRzOiBwYXJzZVJlY2lwZVN0cmluZyhpdGVtLnJlY2lwZSksXG4gIH0pKTtcblxuICAvLyBDb21wdXRlIHJlYWxpc3RpYyBib3R0b20tdXAgYmFzZSBwcmljZXMgdmlhIHRvcG9sb2dpY2FsIHJlbGF4YXRpb25cbiAgY29uc3QgcHJpY2VNYXAgPSBuZXcgTWFwPHN0cmluZywgbnVtYmVyPigpO1xuICBmb3IgKGNvbnN0IGl0IG9mIHBhcnNlZEl0ZW1zKSB7XG4gICAgaWYgKGl0LmJhc2VQcmljZSAhPT0gdW5kZWZpbmVkKSB7XG4gICAgICBwcmljZU1hcC5zZXQoaXQuaWQsIGl0LmJhc2VQcmljZSk7XG4gICAgfSBlbHNlIHtcbiAgICAgIGNvbnN0IGJTcGVjID0gYnVpbGRpbmdTcGVjTWFwLmdldChpdC5idWlsZGluZ0lkKTtcbiAgICAgIGNvbnN0IHdhZ2VQZXJVbml0ID0gKGJTcGVjPy53YWdlUGVySHIgPz8gMjUwKSAvIE1hdGgubWF4KDAuMDUsIGl0LmwxVW5pdHNQZXJIb3VyKTtcbiAgICAgIHByaWNlTWFwLnNldChpdC5pZCwgTWF0aC5tYXgoMC4yNSwgTWF0aC5yb3VuZCh3YWdlUGVyVW5pdCAqIDEuMjUgKiAxMDApIC8gMTAwKSk7XG4gICAgfVxuICB9XG5cbiAgLy8gUmVsYXggNiBwYXNzZXMgc28gZGVlcCBzdXBwbHkgY2hhaW5zIChlLmcuIE9yZSAtPiBTdGVlbCAtPiBFbmdpbmUgLT4gUm9ja2V0IC0+IEJGUikgcHJpY2UgYWNjdXJhdGVseVxuICBmb3IgKGxldCBwYXNzID0gMDsgcGFzcyA8IDY7IHBhc3MrKykge1xuICAgIGZvciAoY29uc3QgaXQgb2YgcGFyc2VkSXRlbXMpIHtcbiAgICAgIGlmIChpdC5iYXNlUHJpY2UgIT09IHVuZGVmaW5lZCkgY29udGludWU7XG4gICAgICBjb25zdCBiU3BlYyA9IGJ1aWxkaW5nU3BlY01hcC5nZXQoaXQuYnVpbGRpbmdJZCk7XG4gICAgICBjb25zdCB3YWdlUGVyVW5pdCA9IChiU3BlYz8ud2FnZVBlckhyID8/IDI1MCkgLyBNYXRoLm1heCgwLjA1LCBpdC5sMVVuaXRzUGVySG91cik7XG4gICAgICBsZXQgaW5wdXRTdW0gPSAwO1xuICAgICAgZm9yIChjb25zdCBpbnAgb2YgaXQuaW5wdXRzKSB7XG4gICAgICAgIGlucHV0U3VtICs9IChwcmljZU1hcC5nZXQoaW5wLml0ZW1JZCkgPz8gNSkgKiBpbnAucXR5O1xuICAgICAgfVxuICAgICAgY29uc3QgdHJhbnNwb3J0Q29zdCA9IGl0LnRyYW5zcG9ydFBlclVuaXQgKiAwLjM1O1xuICAgICAgY29uc3QgY29tcHV0ZWQgPSBNYXRoLm1heCgwLjI1LCAoaW5wdXRTdW0gKyB3YWdlUGVyVW5pdCArIHRyYW5zcG9ydENvc3QpICogMS4xNCk7XG4gICAgICBwcmljZU1hcC5zZXQoaXQuaWQsIE1hdGgucm91bmQoY29tcHV0ZWQgKiAxMDApIC8gMTAwKTtcbiAgICB9XG4gIH1cblxuICAvLyBEZXRlcm1pbmUgd2hpY2ggaXRlbXMgYXJlIHJldGFpbC1lbGlnaWJsZSBmcm9tIHNhbGVzL3NlYXNvbmFsIGJ1aWxkaW5nc1xuICBjb25zdCByZXRhaWxJdGVtcyA9IG5ldyBTZXQ8UmVzb3VyY2VJZD4oKTtcbiAgZm9yIChjb25zdCBiIG9mIFJBV19CVUlMRElOR1MpIHtcbiAgICBpZiAoYi5zZWxscykge1xuICAgICAgZm9yIChjb25zdCBuYW1lIG9mIGIuc2VsbHMpIHtcbiAgICAgICAgcmV0YWlsSXRlbXMuYWRkKHRvSXRlbUlkKG5hbWUpKTtcbiAgICAgIH1cbiAgICB9XG4gIH1cblxuICAvLyBCdWlsZCBSRVNPVVJDRVMgZGljdGlvbmFyeVxuICBjb25zdCByZXNvdXJjZXM6IFJlY29yZDxSZXNvdXJjZUlkLCBSZXNvdXJjZURlZj4gPSB7fTtcbiAgZm9yIChjb25zdCBpdCBvZiBwYXJzZWRJdGVtcykge1xuICAgIGNvbnN0IGJhc2VQcmljZSA9IHByaWNlTWFwLmdldChpdC5pZCkgPz8gMTA7XG4gICAgY29uc3QgaXNSZXRhaWwgPVxuICAgICAgcmV0YWlsSXRlbXMuaGFzKGl0LmlkKSB8fFxuICAgICAgQm9vbGVhbihcbiAgICAgICAgaXQuc29sZEF0ICYmXG4gICAgICAgICAgIWl0LnNvbGRBdC50b0xvd2VyQ2FzZSgpLmluY2x1ZGVzKCdiMmIgb25seScpICYmXG4gICAgICAgICAgIWl0LnNvbGRBdC50b0xvd2VyQ2FzZSgpLmluY2x1ZGVzKCdub24tcmV0YWlsJylcbiAgICAgICk7XG4gICAgY29uc3QgcmV0YWlsRGVtYW5kID0gaXNSZXRhaWxcbiAgICAgID8gTWF0aC5tYXgoMC40LCBNYXRoLm1pbig0NSwgTWF0aC5yb3VuZCgoNzUgLyBNYXRoLnNxcnQoTWF0aC5tYXgoMSwgYmFzZVByaWNlKSkpICogMTApIC8gMTApKVxuICAgICAgOiAwO1xuICAgIHJlc291cmNlc1tpdC5pZF0gPSB7XG4gICAgICBpZDogaXQuaWQsXG4gICAgICBuYW1lOiBpdC5uYW1lLFxuICAgICAgY2F0ZWdvcnk6IGl0LmNhdGVnb3J5LFxuICAgICAgYmFzZVByaWNlLFxuICAgICAgdm9sYXRpbGl0eTogaXQuY2F0ZWdvcnkgPT09ICdyZXNlYXJjaCcgPyAwLjA2IDogaXQuY2F0ZWdvcnkgPT09ICdyYXcnID8gMC4wOCA6IDAuMTEsXG4gICAgICByZXRhaWxFbGlnaWJsZTogaXNSZXRhaWwsXG4gICAgICByZXRhaWxCYXNlRGVtYW5kUGVySHI6IHJldGFpbERlbWFuZCxcbiAgICAgIHRyYW5zcG9ydFBlclVuaXQ6IGl0LnRyYW5zcG9ydFBlclVuaXQsXG4gICAgICBzb2xkQXQ6IGl0LnNvbGRBdCxcbiAgICAgIGNvbG9yOiBDQVRFR09SWV9DT0xPUlNbaXQuY2F0ZWdvcnldID8/ICcjMzhiZGY4JyxcbiAgICB9O1xuICB9XG5cbiAgLy8gR3JvdXAgcmVjaXBlcyBieSBidWlsZGluZ1xuICBjb25zdCByZWNpcGVzQnlCdWlsZGluZyA9IG5ldyBNYXA8c3RyaW5nLCBQcm9kdWN0aW9uUmVjaXBlW10+KCk7XG4gIGZvciAoY29uc3QgaXQgb2YgcGFyc2VkSXRlbXMpIHtcbiAgICBjb25zdCBiU3BlYyA9IGJ1aWxkaW5nU3BlY01hcC5nZXQoaXQuYnVpbGRpbmdJZCk7XG4gICAgY29uc3Qgd2FnZUhyID0gYlNwZWM/LndhZ2VQZXJIciA/PyAyNTA7XG4gICAgLy8gQ2hvb3NlIGEgY2xlYW4gcGxheWFibGUgYmF0Y2ggZHVyYXRpb24gKDJcdTIwMTM2aCkgc2NhbGVkIHRvIGl0ZW0gdGhyb3VnaHB1dFxuICAgIGNvbnN0IGhvdXJzUGVyQmF0Y2ggPVxuICAgICAgaXQubDFVbml0c1BlckhvdXIgPCAxID8gNiA6IGl0LmwxVW5pdHNQZXJIb3VyIDwgMTAgPyA0IDogaXQubDFVbml0c1BlckhvdXIgPCA2MCA/IDMgOiAyO1xuICAgIGNvbnN0IG91dHB1dFF0eSA9XG4gICAgICBpdC5sMVVuaXRzUGVySG91ciAqIGhvdXJzUGVyQmF0Y2ggPj0gMTBcbiAgICAgICAgPyBNYXRoLnJvdW5kKGl0LmwxVW5pdHNQZXJIb3VyICogaG91cnNQZXJCYXRjaClcbiAgICAgICAgOiBNYXRoLm1heCgxLCBNYXRoLnJvdW5kKGl0LmwxVW5pdHNQZXJIb3VyICogaG91cnNQZXJCYXRjaCAqIDEwKSAvIDEwKTtcbiAgICAvLyBTY2FsZSBpbnB1dHMgcHJvcG9ydGlvbmFsbHkgdG8gb3V0cHV0UXR5IHNvIDEgYmF0Y2ggY29uc3VtZXMgb3V0cHV0UXR5ICogcmVjaXBlSW5wdXRzXG4gICAgY29uc3QgYmF0Y2hJbnB1dHM6IFJlY2lwZUlucHV0W10gPSBpdC5pbnB1dHMubWFwKChpbnApID0+ICh7XG4gICAgICBpdGVtSWQ6IGlucC5pdGVtSWQsXG4gICAgICBxdHk6IE1hdGgubWF4KDEsIE1hdGgucm91bmQoaW5wLnF0eSAqIG91dHB1dFF0eSkpLFxuICAgIH0pKTtcbiAgICBjb25zdCByZWNpcGU6IFByb2R1Y3Rpb25SZWNpcGUgPSB7XG4gICAgICBpZDogYG1ha2VfJHtpdC5pZH1gLFxuICAgICAgb3V0cHV0SWQ6IGl0LmlkLFxuICAgICAgb3V0cHV0UXR5LFxuICAgICAgaW5wdXRzOiBiYXRjaElucHV0cyxcbiAgICAgIGhvdXJzUGVyQmF0Y2gsXG4gICAgICB3YWdlQ29zdFBlckJhdGNoOiBNYXRoLm1heCg0MCwgTWF0aC5yb3VuZCh3YWdlSHIgKiBob3Vyc1BlckJhdGNoICogMC40NSkpLFxuICAgICAgbDFVbml0c1BlckhvdXI6IGl0LmwxVW5pdHNQZXJIb3VyLFxuICAgIH07XG4gICAgY29uc3QgYXJyID0gcmVjaXBlc0J5QnVpbGRpbmcuZ2V0KGl0LmJ1aWxkaW5nSWQpID8/IFtdO1xuICAgIGFyci5wdXNoKHJlY2lwZSk7XG4gICAgcmVjaXBlc0J5QnVpbGRpbmcuc2V0KGl0LmJ1aWxkaW5nSWQsIGFycik7XG4gIH1cblxuICAvLyBLZWVwIEJpby1HcmVlbmhvdXNlIChwbGFudGF0aW9uKSBmdW5jdGlvbmFsIHdpdGggaXRzIGNsYXNzaWMgc2VlZHMvc3VnYXJjYW5lL2NvY29hIHJlY2lwZXNcbiAgcmVjaXBlc0J5QnVpbGRpbmcuc2V0KCdwbGFudGF0aW9uJywgW1xuICAgIHtcbiAgICAgIGlkOiAnZ3Jvd19zZWVkcycsXG4gICAgICBvdXRwdXRJZDogJ3NlZWRzJyxcbiAgICAgIG91dHB1dFF0eTogMTgwLFxuICAgICAgaW5wdXRzOiBbeyBpdGVtSWQ6ICd3YXRlcicsIHF0eTogNjAgfV0sXG4gICAgICBob3Vyc1BlckJhdGNoOiAyLFxuICAgICAgd2FnZUNvc3RQZXJCYXRjaDogNzUsXG4gICAgfSxcbiAgICB7XG4gICAgICBpZDogJ2dyb3dfc3VnYXJfY2FuZScsXG4gICAgICBvdXRwdXRJZDogJ3N1Z2FyX2NhbmUnLFxuICAgICAgb3V0cHV0UXR5OiAxNDAsXG4gICAgICBpbnB1dHM6IFtcbiAgICAgICAgeyBpdGVtSWQ6ICd3YXRlcicsIHF0eTogOTAgfSxcbiAgICAgICAgeyBpdGVtSWQ6ICdzZWVkcycsIHF0eTogMjAgfSxcbiAgICAgIF0sXG4gICAgICBob3Vyc1BlckJhdGNoOiAzLFxuICAgICAgd2FnZUNvc3RQZXJCYXRjaDogMTEwLFxuICAgIH0sXG4gICAge1xuICAgICAgaWQ6ICdncm93X2NvY29hJyxcbiAgICAgIG91dHB1dElkOiAnY29jb2EnLFxuICAgICAgb3V0cHV0UXR5OiA4NSxcbiAgICAgIGlucHV0czogW1xuICAgICAgICB7IGl0ZW1JZDogJ3dhdGVyJywgcXR5OiA2NSB9LFxuICAgICAgICB7IGl0ZW1JZDogJ3NlZWRzJywgcXR5OiAyMCB9LFxuICAgICAgXSxcbiAgICAgIGhvdXJzUGVyQmF0Y2g6IDMsXG4gICAgICB3YWdlQ29zdFBlckJhdGNoOiAxMzAsXG4gICAgfSxcbiAgXSk7XG5cbiAgLy8gS2VlcCBzdGFydGVyIFdhdGVyIFJlc2Vydm9pciByZWNpcGUgSUQgJ3B1bXBfd2F0ZXInIGZvciBzdGFydGVyIHN0YXRlIGNvbXBhdGliaWxpdHlcbiAgY29uc3QgcmVzUmVjaXBlcyA9IHJlY2lwZXNCeUJ1aWxkaW5nLmdldCgncmVzZXJ2b2lyJyk7XG4gIGlmIChyZXNSZWNpcGVzICYmIHJlc1JlY2lwZXNbMF0pIHtcbiAgICByZXNSZWNpcGVzWzBdLmlkID0gJ3B1bXBfd2F0ZXInO1xuICB9XG5cbiAgLy8gQnVpbGQgQlVJTERJTkdTIGRpY3Rpb25hcnlcbiAgY29uc3QgYnVpbGRpbmdzOiBSZWNvcmQ8c3RyaW5nLCBCdWlsZGluZ0RlZj4gPSB7fTtcbiAgZm9yIChjb25zdCBiIG9mIFJBV19CVUlMRElOR1MpIHtcbiAgICBjb25zdCBjdSA9IE1hdGgubWF4KDIsIGIuY29uc3RydWN0aW9uVW5pdHMpO1xuICAgIGNvbnN0IGJ1aWxkQ29zdCA9IE1hdGgucm91bmQoKDgwMDAgKyBjdSAqIDI0MDApIC8gNTAwKSAqIDUwMDtcbiAgICBjb25zdCB1cGdyYWRlQmFzZUNvc3QgPSBNYXRoLnJvdW5kKChidWlsZENvc3QgKiAwLjc1KSAvIDUwMCkgKiA1MDA7XG4gICAgY29uc3QgZGFpbHlVcGtlZXAgPSBiLndhZ2VQZXJIciA+IDAgPyBNYXRoLnJvdW5kKGIud2FnZVBlckhyICogMS4xNSkgOiBNYXRoLnJvdW5kKGN1ICogMTgpO1xuICAgIGNvbnN0IGlzUmV0YWlsID0gYi5jYXRlZ29yeSA9PT0gJ1NhbGVzJyB8fCBiLmNhdGVnb3J5ID09PSAnU2Vhc29uYWwnO1xuICAgIGJ1aWxkaW5nc1tiLmlkXSA9IHtcbiAgICAgIHR5cGU6IGIuaWQsXG4gICAgICBuYW1lOiBiLm5hbWUsXG4gICAgICBzaG9ydE5hbWU6IGIuc2hvcnROYW1lID8/IGIubmFtZS5zbGljZSgwLCAxMSksXG4gICAgICBjYXRlZ29yeTogYi5jYXRlZ29yeSxcbiAgICAgIGRlc2NyaXB0aW9uOiBiLmRlc2NyaXB0aW9uLFxuICAgICAgYnVpbGRDb3N0LFxuICAgICAgdXBncmFkZUJhc2VDb3N0LFxuICAgICAgZGFpbHlVcGtlZXAsXG4gICAgICBidWlsZFRpbWVIcnM6IGIuYnVpbGRUaW1lSHJzLFxuICAgICAgd2FnZVBlckhyOiBiLndhZ2VQZXJIcixcbiAgICAgIGNvbnN0cnVjdGlvblVuaXRzOiBiLmNvbnN0cnVjdGlvblVuaXRzLFxuICAgICAgY29sb3I6IEJVSUxESU5HX0NBVEVHT1JZX0NPTE9SU1tiLmNhdGVnb3J5XSA/PyAnIzEwYjk4MScsXG4gICAgICByZWNpcGVzOiByZWNpcGVzQnlCdWlsZGluZy5nZXQoYi5pZCkgPz8gW10sXG4gICAgICBpc1JldGFpbCxcbiAgICAgIHNlbGxzSXRlbXM6IGIuc2VsbHMgPyBiLnNlbGxzLm1hcCh0b0l0ZW1JZCkgOiB1bmRlZmluZWQsXG4gICAgICBoYXNUZXh0dXJlOiBCb29sZWFuKGIuaGFzVGV4dHVyZSksXG4gICAgICBzcGVlZEJvbnVzUGVyTGV2ZWw6IGIuc3BlZWRCb251c1BlckxldmVsLFxuICAgICAgdXBrZWVwUmVkdWN0aW9uUGVyTGV2ZWw6IGIudXBrZWVwUmVkdWN0aW9uUGVyTGV2ZWwsXG4gICAgICBleGVjQm9udXNQZXJMZXZlbDogYi5leGVjQm9udXNQZXJMZXZlbCxcbiAgICAgIG5vdGVzOiBiLm5vdGVzLFxuICAgIH07XG4gIH1cblxuICByZXR1cm4geyByZXNvdXJjZXMsIGJ1aWxkaW5ncyB9O1xufVxuIiwgImltcG9ydCB0eXBlIHtcbiAgQnVpbGRpbmdEZWYsXG4gIEJ1aWxkaW5nVHlwZSxcbiAgRXhlY3V0aXZlLFxuICBFeGVjdXRpdmVSb2xlLFxuICBQYXJ0bmVyQ29tcGFueSxcbiAgUmVzb3VyY2VEZWYsXG4gIFJlc291cmNlSWQsXG59IGZyb20gJy4uL3R5cGVzJztcbmltcG9ydCB7IGJ1aWxkQ2F0YWxvZ0RhdGEgfSBmcm9tICcuL2luZHVzdHJ5RGF0YSc7XG5cbmNvbnN0IGJ1aWx0ID0gYnVpbGRDYXRhbG9nRGF0YSgpO1xuXG5leHBvcnQgY29uc3QgUkVTT1VSQ0VTOiBSZWNvcmQ8UmVzb3VyY2VJZCwgUmVzb3VyY2VEZWY+ID0gYnVpbHQucmVzb3VyY2VzO1xuZXhwb3J0IGNvbnN0IFJFU09VUkNFX0xJU1Q6IFJlc291cmNlRGVmW10gPSBPYmplY3QudmFsdWVzKFJFU09VUkNFUyk7XG5cbmV4cG9ydCBjb25zdCBCVUlMRElOR1M6IFJlY29yZDxCdWlsZGluZ1R5cGUsIEJ1aWxkaW5nRGVmPiA9IGJ1aWx0LmJ1aWxkaW5ncztcbmV4cG9ydCBjb25zdCBCVUlMRElOR19MSVNUOiBCdWlsZGluZ0RlZltdID0gT2JqZWN0LnZhbHVlcyhCVUlMRElOR1MpO1xuXG5leHBvcnQgY29uc3QgUEFSVE5FUlM6IFBhcnRuZXJDb21wYW55W10gPSBbXG4gIHtcbiAgICBpZDogJ3ZlcmRhbnQnLFxuICAgIG5hbWU6ICdWZXJkYW50IEFncm8gSG9sZGluZ3MnLFxuICAgIHNwZWNpYWx0eTogJ0ZyZXNoIENyb3BzICYgT3JjaGFyZHMnLFxuICAgIHByZWZlcnJlZEl0ZW1zOiBbJ2dyYWluJywgJ2FwcGxlcycsICdvcmFuZ2VzJywgJ2dyYXBlcycsICdzdWdhcl9jYW5lJywgJ2NvdHRvbicsICd2ZWdldGFibGVzJywgJ3dvb2QnXSxcbiAgICByZWxpYWJpbGl0eTogOTYsXG4gICAgcHJpY2VCaWFzOiAxLjA1LFxuICB9LFxuICB7XG4gICAgaWQ6ICdtZXJpZGlhbicsXG4gICAgbmFtZTogJ01lcmlkaWFuIEZvb2R3b3JrcycsXG4gICAgc3BlY2lhbHR5OiAnTWlsbGVkLCBEYWlyeSAmIEZvb2QgUHJvY2Vzc2luZycsXG4gICAgcHJlZmVycmVkSXRlbXM6IFsnZmxvdXInLCAnc3VnYXInLCAnZ3JhaW4nLCAnY29jb2EnLCAnY29mZmVlX2JlYW5zJywgJ2RvdWdoJywgJ2J1dHRlcicsICdjaGVlc2UnLCAncGFzdGEnXSxcbiAgICByZWxpYWJpbGl0eTogOTQsXG4gICAgcHJpY2VCaWFzOiAxLjA2LFxuICB9LFxuICB7XG4gICAgaWQ6ICdzb2xzdGljZScsXG4gICAgbmFtZTogJ1NvbHN0aWNlIEdyb2NlcnMgR3JvdXAnLFxuICAgIHNwZWNpYWx0eTogJ1JldGFpbCBHcm9jZXJpZXMgJiBEaW5pbmcnLFxuICAgIHByZWZlcnJlZEl0ZW1zOiBbJ2JyZWFkJywgJ2FwcGxlX3BpZScsICdhcHBsZV9jaWRlcicsICdjb2ZmZWUnLCAnY2hvY29sYXRlJywgJ2FwcGxlcycsICdvcmFuZ2VzJywgJ3N0ZWFrJywgJ3NhdXNhZ2VzJywgJ2Zyb3plbl9waXp6YSddLFxuICAgIHJlbGlhYmlsaXR5OiA5OCxcbiAgICBwcmljZUJpYXM6IDEuMDcsXG4gIH0sXG4gIHtcbiAgICBpZDogJ2NsZWFyc3RyZWFtJyxcbiAgICBuYW1lOiAnQ2xlYXJzdHJlYW0gVXRpbGl0aWVzJyxcbiAgICBzcGVjaWFsdHk6ICdQb3dlciwgV2F0ZXIgJiBTZWVkcycsXG4gICAgcHJlZmVycmVkSXRlbXM6IFsnd2F0ZXInLCAncG93ZXInLCAnc2VlZHMnLCAndHJhbnNwb3J0J10sXG4gICAgcmVsaWFiaWxpdHk6IDk5LFxuICAgIHByaWNlQmlhczogMS4wMyxcbiAgfSxcbiAge1xuICAgIGlkOiAnaXJvbmNsYWQnLFxuICAgIG5hbWU6ICdJcm9uY2xhZCBNYXRlcmlhbHMgJiBNaW5pbmcnLFxuICAgIHNwZWNpYWx0eTogJ09yZXMsIE1ldGFscyAmIENvbnN0cnVjdGlvbicsXG4gICAgcHJlZmVycmVkSXRlbXM6IFsnaXJvbl9vcmUnLCAnYmF1eGl0ZScsICdzdGVlbCcsICdhbHVtaW5pdW0nLCAnc2lsaWNvbicsICdjaGVtaWNhbHMnLCAnY2VtZW50JywgJ2JyaWNrcycsICdyZWluZm9yY2VkX2NvbmNyZXRlJywgJ2JlYW1zJ10sXG4gICAgcmVsaWFiaWxpdHk6IDk1LFxuICAgIHByaWNlQmlhczogMS4wNSxcbiAgfSxcbiAge1xuICAgIGlkOiAnbm92YXRlY2gnLFxuICAgIG5hbWU6ICdOb3ZhVGVjaCBDaXJjdWl0cycsXG4gICAgc3BlY2lhbHR5OiAnRWxlY3Ryb25pY3MgJiBSb2JvdGljcycsXG4gICAgcHJlZmVycmVkSXRlbXM6IFsnZWxlY3Ryb25pY19jb21wb25lbnRzJywgJ3Byb2Nlc3NvcnMnLCAnZGlzcGxheXMnLCAnYmF0dGVyaWVzJywgJ3NtYXJ0X3Bob25lcycsICdsYXB0b3BzJywgJ21vbml0b3JzJywgJ3JvYm90cyddLFxuICAgIHJlbGlhYmlsaXR5OiA5MyxcbiAgICBwcmljZUJpYXM6IDEuMDcsXG4gIH0sXG4gIHtcbiAgICBpZDogJ3Zhbmd1YXJkX2F1dG8nLFxuICAgIG5hbWU6ICdWYW5ndWFyZCBNb2JpbGl0eSBDb3JwJyxcbiAgICBzcGVjaWFsdHk6ICdBdXRvbW90aXZlICYgUHJvcHVsc2lvbicsXG4gICAgcHJlZmVycmVkSXRlbXM6IFsnY2FyX2JvZHknLCAnYmFzaWNfaW50ZXJpb3InLCAnZWxlY3RyaWNfbW90b3InLCAnY29tYnVzdGlvbl9lbmdpbmUnLCAnZWNvbm9teV9jYXInLCAnZWNvbm9teV9lX2NhcicsICdsdXh1cnlfZV9jYXInLCAndHJ1Y2snXSxcbiAgICByZWxpYWJpbGl0eTogOTQsXG4gICAgcHJpY2VCaWFzOiAxLjA2LFxuICB9LFxuICB7XG4gICAgaWQ6ICdvcmJpdGFsX2R5bmFtaWNzJyxcbiAgICBuYW1lOiAnT3JiaXRhbCBEeW5hbWljcyBHcm91cCcsXG4gICAgc3BlY2lhbHR5OiAnQWVyb3NwYWNlICYgTGF1bmNoIFN5c3RlbXMnLFxuICAgIHByZWZlcnJlZEl0ZW1zOiBbJ2NhcmJvbl9jb21wb3NpdGUnLCAnZnVzZWxhZ2UnLCAnd2luZycsICdjb2NrcGl0JywgJ2ZsaWdodF9jb21wdXRlcicsICdzYXRlbGxpdGUnLCAnc2luZ2xlX2VuZ2luZV9wbGFuZScsICdzdWJfb3JiaXRhbF9yb2NrZXQnXSxcbiAgICByZWxpYWJpbGl0eTogOTEsXG4gICAgcHJpY2VCaWFzOiAxLjA5LFxuICB9LFxuICB7XG4gICAgaWQ6ICdhdGVsaWVyX2x1eGUnLFxuICAgIG5hbWU6ICdBdGVsaWVyIEx1eGUgUmV0YWlsJyxcbiAgICBzcGVjaWFsdHk6ICdGYXNoaW9uICYgQXBwYXJlbCcsXG4gICAgcHJlZmVycmVkSXRlbXM6IFsnZmFicmljJywgJ2xlYXRoZXInLCAnZHJlc3MnLCAnc25lYWtlcnMnLCAnaGFuZGJhZ3MnLCAnbHV4dXJ5X3dhdGNoJywgJ25lY2tsYWNlJ10sXG4gICAgcmVsaWFiaWxpdHk6IDk1LFxuICAgIHByaWNlQmlhczogMS4wNixcbiAgfSxcbiAge1xuICAgIGlkOiAnY3Jlc3RsaW5lJyxcbiAgICBuYW1lOiAnQ3Jlc3RsaW5lIFdob2xlc2FsZScsXG4gICAgc3BlY2lhbHR5OiAnQnVsayBDb21tb2RpdGllcyAmIEZ1ZWxzJyxcbiAgICBwcmVmZXJyZWRJdGVtczogWyd3YXRlcicsICdwb3dlcicsICdjcnVkZV9vaWwnLCAncGV0cm9sJywgJ2RpZXNlbCcsICdwbGFzdGljJywgJ2dyYWluJywgJ2Zsb3VyJywgJ2JyZWFkJ10sXG4gICAgcmVsaWFiaWxpdHk6IDk1LFxuICAgIHByaWNlQmlhczogMS4wNCxcbiAgfSxcbl07XG5cbmV4cG9ydCBjb25zdCBFWEVDVVRJVkVfTkFNRVMgPSBbXG4gICdFbGVuYSBWYW5jZScsXG4gICdNYXJjdXMgU3RlcmxpbmcnLFxuICAnUHJpeWEgTmFpcicsXG4gICdIZW5yaWsgTGluZHF2aXN0JyxcbiAgJ1NvcmEgVGFrYWhhc2hpJyxcbiAgJ0Rldm9uIE1vcmFsZXMnLFxuICAnQ2FtaWxsZSBMYXVyZW50JyxcbiAgJ1RhcmlxIEFsLU1hbnNvb3InLFxuICAnTmFkaWEgS292YWNzJyxcbiAgJ0p1bGlhbiBNZXJjZXInLFxuICAnTWVpLUxpbmcgWmhvdScsXG4gICdSYWZhZWwgT2NhbXBvJyxcbl07XG5cbmV4cG9ydCBjb25zdCBST0xFX01FVEE6IFJlY29yZDxcbiAgRXhlY3V0aXZlUm9sZSxcbiAgeyB0aXRsZTogc3RyaW5nOyBzaG9ydEVmZmVjdDogc3RyaW5nOyBjb2xvcjogc3RyaW5nIH1cbj4gPSB7XG4gIENPTzoge1xuICAgIHRpdGxlOiAnQ2hpZWYgT3BlcmF0aW5nIE9mZmljZXInLFxuICAgIHNob3J0RWZmZWN0OiAnKzclIHByb2R1Y3Rpb24gc3BlZWQgcGVyIHNraWxsIGxldmVsJyxcbiAgICBjb2xvcjogJyMxMGI5ODEnLFxuICB9LFxuICBDRk86IHtcbiAgICB0aXRsZTogJ0NoaWVmIEZpbmFuY2lhbCBPZmZpY2VyJyxcbiAgICBzaG9ydEVmZmVjdDogJy0xNCUgbWFya2V0IGZlZXMgJiAtNSUgdXBrZWVwIHBlciBza2lsbCBsZXZlbCcsXG4gICAgY29sb3I6ICcjMDZiNmQ0JyxcbiAgfSxcbiAgQ01POiB7XG4gICAgdGl0bGU6ICdDaGllZiBNYXJrZXRpbmcgT2ZmaWNlcicsXG4gICAgc2hvcnRFZmZlY3Q6ICcrOSUgcmV0YWlsIHNhbGVzIHNwZWVkICYgKzMlIG1hcmdpbiBwZXIgc2tpbGwgbGV2ZWwnLFxuICAgIGNvbG9yOiAnI2Y1OWUwYicsXG4gIH0sXG4gIENUTzoge1xuICAgIHRpdGxlOiAnQ2hpZWYgVGVjaG5vbG9neSBPZmZpY2VyJyxcbiAgICBzaG9ydEVmZmVjdDogJysxMiUgUiZEIHNwZWVkICYgLTYlIFImRCBjb3N0IHBlciBza2lsbCBsZXZlbCcsXG4gICAgY29sb3I6ICcjYTc4YmZhJyxcbiAgfSxcbn07XG5cbmV4cG9ydCBmdW5jdGlvbiBjcmVhdGVFeGVjdXRpdmVDYW5kaWRhdGUoXG4gIGlkOiBzdHJpbmcsXG4gIHJvbGU6IEV4ZWN1dGl2ZVJvbGUsXG4gIHNraWxsOiBudW1iZXIsXG4gIG5hbWVJZHg6IG51bWJlclxuKTogRXhlY3V0aXZlIHtcbiAgY29uc3QgbmFtZSA9IEVYRUNVVElWRV9OQU1FU1tuYW1lSWR4ICUgRVhFQ1VUSVZFX05BTUVTLmxlbmd0aF07XG4gIGNvbnN0IGRhaWx5U2FsYXJ5ID0gMjgwICsgc2tpbGwgKiAyMjA7XG4gIGNvbnN0IGhpcmVDb3N0ID0gMzUwMCArIHNraWxsICogMzgwMDtcbiAgY29uc3QgYmlvczogUmVjb3JkPEV4ZWN1dGl2ZVJvbGUsIHN0cmluZz4gPSB7XG4gICAgQ09POiAnU3RyZWFtbGluZXMgbXVsdGktaW5kdXN0cnkgdGhyb3VnaHB1dCBhbmQgZmFjdG9yeSBzaGlmdCBzY2hlZHVsZXMuJyxcbiAgICBDRk86ICdPcHRpbWl6ZXMgZXhjaGFuZ2UgY2xlYXJpbmcgZmVlcyBhbmQgY29ycG9yYXRlIG92ZXJoZWFkLicsXG4gICAgQ01POiAnRHJpdmVzIGZvb3QgdHJhZmZpYyBhbmQgcHJlbWl1bSBicmFuZCBwcmljaW5nIGFjcm9zcyByZXRhaWwgY2hhbm5lbHMuJyxcbiAgICBDVE86ICdBY2NlbGVyYXRlcyBSJkQgbGFicyBhbmQgUTFcdTIwMTNRNSBwcm9kdWN0IHF1YWxpdHkgYnJlYWt0aHJvdWdocy4nLFxuICB9O1xuICByZXR1cm4ge1xuICAgIGlkLFxuICAgIG5hbWUsXG4gICAgcm9sZSxcbiAgICBza2lsbCxcbiAgICBkYWlseVNhbGFyeSxcbiAgICBoaXJlQ29zdCxcbiAgICBiaW86IGJpb3Nbcm9sZV0sXG4gIH07XG59XG5cbmV4cG9ydCBmdW5jdGlvbiBxdWFsaXR5TXVsdGlwbGllcihxOiBudW1iZXIpOiBudW1iZXIge1xuICByZXR1cm4gMSArIE1hdGgubWF4KDAsIHEpICogMC4xODtcbn1cblxuZXhwb3J0IGZ1bmN0aW9uIHJlc2VhcmNoQ29zdEZvclF1YWxpdHkodGFyZ2V0UXVhbGl0eTogbnVtYmVyKToge1xuICBjYXNoOiBudW1iZXI7XG4gIHJlc2VhcmNoUHRzOiBudW1iZXI7XG4gIGhvdXJzOiBudW1iZXI7XG59IHtcbiAgY29uc3QgcSA9IE1hdGgubWF4KDEsIE1hdGgubWluKDUsIHRhcmdldFF1YWxpdHkpKTtcbiAgcmV0dXJuIHtcbiAgICBjYXNoOiBNYXRoLnJvdW5kKDQ1MDAgKiBNYXRoLnBvdygyLjEsIHEgLSAxKSksXG4gICAgcmVzZWFyY2hQdHM6IE1hdGgucm91bmQoMTIgKiBNYXRoLnBvdygxLjksIHEgLSAxKSksXG4gICAgaG91cnM6IDYgKyBxICogNCxcbiAgfTtcbn1cbiIsICJpbXBvcnQge1xuICBCVUlMRElOR1MsXG4gIFBBUlRORVJTLFxuICBSRVNPVVJDRV9MSVNULFxuICBSRVNPVVJDRVMsXG4gIGNyZWF0ZUV4ZWN1dGl2ZUNhbmRpZGF0ZSxcbiAgcXVhbGl0eU11bHRpcGxpZXIsXG4gIHJlc2VhcmNoQ29zdEZvclF1YWxpdHksXG59IGZyb20gJy4uL2RhdGEvY2F0YWxvZyc7XG5pbXBvcnQgdHlwZSB7XG4gIEIyQkNvbnRyYWN0LFxuICBCdWlsZGluZ1R5cGUsXG4gIENvbnRyYWN0RGlyZWN0aW9uLFxuICBFeGVjdXRpdmUsXG4gIEV4ZWN1dGl2ZVJvbGUsXG4gIEdhbWVTdGF0ZSxcbiAgTWFya2V0RW50cnksXG4gIE9yZGVyQm9va0xldmVsLFxuICBQbG90U3RhdGUsXG4gIFJlc291cmNlSWQsXG59IGZyb20gJy4uL3R5cGVzJztcblxuZXhwb3J0IGludGVyZmFjZSBTaW1DYWxsYmFja3Mge1xuICBvblRvYXN0PzogKHRleHQ6IHN0cmluZywgdG9uZTogJ2luZm8nIHwgJ2dvb2QnIHwgJ3dhcm4nIHwgJ2JhZCcpID0+IHZvaWQ7XG4gIG9uU2Z4PzogKHNmeDogJ2NsaWNrJyB8ICdjYXNoJyB8ICdidWlsZCcgfCAnY29udHJhY3QnIHwgJ3Jlc2VhcmNoJyB8ICdlcnJvcicpID0+IHZvaWQ7XG59XG5cbi8vIDEgaW4tZ2FtZSBob3VyID0gMS41IHJlYWwgc2Vjb25kcyBhdCAxeCBzcGVlZCAoMSBkYXkgPSAzNnMgYXQgMXgsIDlzIGF0IDR4KVxuZXhwb3J0IGNvbnN0IEhPVVJTX1BFUl9SRUFMX1NFQyA9IDEgLyAxLjU7XG5cbmZ1bmN0aW9uIHJvdW5kMihuOiBudW1iZXIpOiBudW1iZXIge1xuICByZXR1cm4gTWF0aC5yb3VuZChuICogMTAwKSAvIDEwMDtcbn1cblxuZnVuY3Rpb24gYnVpbGRPcmRlckJvb2sobWlkOiBudW1iZXIsIGJhc2VRdHk6IG51bWJlcik6IHtcbiAgYmlkczogT3JkZXJCb29rTGV2ZWxbXTtcbiAgYXNrczogT3JkZXJCb29rTGV2ZWxbXTtcbn0ge1xuICBjb25zdCBiaWRzOiBPcmRlckJvb2tMZXZlbFtdID0gW107XG4gIGNvbnN0IGFza3M6IE9yZGVyQm9va0xldmVsW10gPSBbXTtcbiAgZm9yIChsZXQgaSA9IDE7IGkgPD0gNDsgaSsrKSB7XG4gICAgYmlkcy5wdXNoKHtcbiAgICAgIHByaWNlOiByb3VuZDIobWlkICogKDEgLSBpICogMC4wMDgpKSxcbiAgICAgIHF0eTogTWF0aC5tYXgoMSwgTWF0aC5yb3VuZChiYXNlUXR5ICogKDAuNyArIGkgKiAwLjQ1KSkpLFxuICAgIH0pO1xuICAgIGFza3MucHVzaCh7XG4gICAgICBwcmljZTogcm91bmQyKG1pZCAqICgxICsgaSAqIDAuMDA4KSksXG4gICAgICBxdHk6IE1hdGgubWF4KDEsIE1hdGgucm91bmQoYmFzZVF0eSAqICgwLjcgKyBpICogMC40NSkpKSxcbiAgICB9KTtcbiAgfVxuICByZXR1cm4geyBiaWRzLCBhc2tzIH07XG59XG5cbmZ1bmN0aW9uIGNyZWF0ZU1hcmtldEVudHJ5Rm9yKHI6IHsgaWQ6IFJlc291cmNlSWQ7IGJhc2VQcmljZTogbnVtYmVyOyB2b2xhdGlsaXR5OiBudW1iZXIgfSk6IE1hcmtldEVudHJ5IHtcbiAgY29uc3QgaGlzdG9yeTogbnVtYmVyW10gPSBbXTtcbiAgbGV0IHAgPSByLmJhc2VQcmljZTtcbiAgZm9yIChsZXQgaSA9IDA7IGkgPCAyMDsgaSsrKSB7XG4gICAgY29uc3QgZHJpZnQgPVxuICAgICAgKHIuYmFzZVByaWNlIC0gcCkgKiAwLjEyICtcbiAgICAgIE1hdGguc2luKGkgKiAwLjcgKyByLmJhc2VQcmljZSkgKiByLnZvbGF0aWxpdHkgKiByLmJhc2VQcmljZSAqIDAuMjU7XG4gICAgcCA9IE1hdGgubWF4KHIuYmFzZVByaWNlICogMC42NSwgTWF0aC5taW4oci5iYXNlUHJpY2UgKiAxLjQ1LCBwICsgZHJpZnQpKTtcbiAgICBoaXN0b3J5LnB1c2gocm91bmQyKHApKTtcbiAgfVxuICBjb25zdCBsYXN0ID0gaGlzdG9yeVtoaXN0b3J5Lmxlbmd0aCAtIDFdO1xuICBjb25zdCBwcmV2ID0gaGlzdG9yeVtoaXN0b3J5Lmxlbmd0aCAtIDJdO1xuICBjb25zdCBib29rID0gYnVpbGRPcmRlckJvb2sobGFzdCwgTWF0aC5tYXgoMTIsIE1hdGgucm91bmQoNjAwIC8gTWF0aC5zcXJ0KE1hdGgubWF4KDAuMjUsIHIuYmFzZVByaWNlKSkpKSk7XG4gIHJldHVybiB7XG4gICAgaXRlbUlkOiByLmlkLFxuICAgIHByaWNlOiBsYXN0LFxuICAgIHByZXZQcmljZTogcHJldixcbiAgICBoaXN0b3J5LFxuICAgIHZvbHVtZTI0aDogTWF0aC5tYXgoMjAsIE1hdGgucm91bmQoMTIwMCAvIE1hdGguc3FydChNYXRoLm1heCgwLjI1LCByLmJhc2VQcmljZSkpKSksXG4gICAgYmlkczogYm9vay5iaWRzLFxuICAgIGFza3M6IGJvb2suYXNrcyxcbiAgfTtcbn1cblxuZnVuY3Rpb24gY3JlYXRlSW5pdGlhbE1hcmtldCgpOiBSZWNvcmQ8UmVzb3VyY2VJZCwgTWFya2V0RW50cnk+IHtcbiAgY29uc3QgbWFya2V0ID0ge30gYXMgUmVjb3JkPFJlc291cmNlSWQsIE1hcmtldEVudHJ5PjtcbiAgZm9yIChjb25zdCByIG9mIFJFU09VUkNFX0xJU1QpIHtcbiAgICBtYXJrZXRbci5pZF0gPSBjcmVhdGVNYXJrZXRFbnRyeUZvcihyKTtcbiAgfVxuICByZXR1cm4gbWFya2V0O1xufVxuXG5mdW5jdGlvbiBjcmVhdGVJbml0aWFsQ2FuZGlkYXRlcyhzZWVkID0gMSk6IEV4ZWN1dGl2ZVtdIHtcbiAgY29uc3Qgcm9sZXM6IEV4ZWN1dGl2ZVJvbGVbXSA9IFsnQ09PJywgJ0NGTycsICdDTU8nLCAnQ1RPJ107XG4gIGNvbnN0IGxpc3Q6IEV4ZWN1dGl2ZVtdID0gW107XG4gIGZvciAobGV0IGkgPSAwOyBpIDwgNDsgaSsrKSB7XG4gICAgY29uc3Qgc2tpbGwgPSAxICsgKChzZWVkICsgaSkgJSAzKTtcbiAgICBsaXN0LnB1c2goY3JlYXRlRXhlY3V0aXZlQ2FuZGlkYXRlKGBjYW5kXyR7c2VlZH1fJHtpfWAsIHJvbGVzW2ldLCBza2lsbCwgc2VlZCAqIDMgKyBpKSk7XG4gIH1cbiAgcmV0dXJuIGxpc3Q7XG59XG5cbmV4cG9ydCBmdW5jdGlvbiBjcmVhdGVJbml0aWFsU3RhdGUoKTogR2FtZVN0YXRlIHtcbiAgY29uc3QgcGxvdHM6IFBsb3RTdGF0ZVtdID0gQXJyYXkuZnJvbSh7IGxlbmd0aDogMTIgfSwgKF8sIGluZGV4KSA9PiAoe1xuICAgIGluZGV4LFxuICAgIGJ1aWxkaW5nVHlwZTogbnVsbCxcbiAgICBsZXZlbDogMCxcbiAgICBwcm9kdWN0aW9uOiBudWxsLFxuICAgIHJldGFpbDogbnVsbCxcbiAgfSkpO1xuXG4gIC8vIFN0YXJ0ZXIgZmFjaWxpdGllczogV2F0ZXIgUmVzZXJ2b2lyIChhY3RpdmVseSBwdW1waW5nKSwgRmFybSAocmVhZHkpLCBHcm9jZXJ5IFN0b3JlIChyZWFkeSlcbiAgcGxvdHNbMF0gPSB7XG4gICAgaW5kZXg6IDAsXG4gICAgYnVpbGRpbmdUeXBlOiAncmVzZXJ2b2lyJyxcbiAgICBsZXZlbDogMSxcbiAgICBwcm9kdWN0aW9uOiB7XG4gICAgICByZWNpcGVJZDogJ3B1bXBfd2F0ZXInLFxuICAgICAgb3V0cHV0SWQ6ICd3YXRlcicsXG4gICAgICBxdWFsaXR5OiAwLFxuICAgICAgYmF0Y2hlc1RvdGFsOiAzLFxuICAgICAgYmF0Y2hlc0RvbmU6IDAsXG4gICAgICBob3Vyc0VsYXBzZWQ6IDAuNixcbiAgICAgIGhvdXJzUGVyQmF0Y2g6IDIsXG4gICAgICB1bml0Q29zdEVzdGltYXRlOiAwLjIxLFxuICAgIH0sXG4gICAgcmV0YWlsOiBudWxsLFxuICB9O1xuICBwbG90c1sxXSA9IHtcbiAgICBpbmRleDogMSxcbiAgICBidWlsZGluZ1R5cGU6ICdmYXJtJyxcbiAgICBsZXZlbDogMSxcbiAgICBwcm9kdWN0aW9uOiBudWxsLFxuICAgIHJldGFpbDogbnVsbCxcbiAgfTtcbiAgcGxvdHNbMl0gPSB7XG4gICAgaW5kZXg6IDIsXG4gICAgYnVpbGRpbmdUeXBlOiAnZ3JvY2VyeScsXG4gICAgbGV2ZWw6IDEsXG4gICAgcHJvZHVjdGlvbjogbnVsbCxcbiAgICByZXRhaWw6IG51bGwsXG4gIH07XG5cbiAgY29uc3QgcXVhbGl0eVVubG9ja3MgPSB7fSBhcyBSZWNvcmQ8UmVzb3VyY2VJZCwgbnVtYmVyPjtcbiAgZm9yIChjb25zdCByIG9mIFJFU09VUkNFX0xJU1QpIHtcbiAgICBxdWFsaXR5VW5sb2Nrc1tyLmlkXSA9IDA7XG4gIH1cblxuICBjb25zdCBtYXJrZXQgPSBjcmVhdGVJbml0aWFsTWFya2V0KCk7XG5cbiAgY29uc3Qgc3RhcnRlckNvbnRyYWN0czogQjJCQ29udHJhY3RbXSA9IFtcbiAgICB7XG4gICAgICBpZDogJ0NUUi0xMDEnLFxuICAgICAgcGFydG5lcklkOiAnc29sc3RpY2UnLFxuICAgICAgZGlyZWN0aW9uOiAnYnV5X2Zyb21fcGxheWVyJyxcbiAgICAgIGl0ZW1JZDogJ2FwcGxlcycsXG4gICAgICBxdWFsaXR5OiAwLFxuICAgICAgcXR5OiA1MCxcbiAgICAgIHVuaXRQcmljZTogcm91bmQyKG1hcmtldC5hcHBsZXMucHJpY2UgKiAxLjA5KSxcbiAgICAgIHN0YXR1czogJ2luY29taW5nJyxcbiAgICAgIGNyZWF0ZWREYXk6IDEsXG4gICAgICBleHBpcmVzSW5Ib3VyczogMzYsXG4gICAgICBpc091dGdvaW5nOiBmYWxzZSxcbiAgICB9LFxuICAgIHtcbiAgICAgIGlkOiAnQ1RSLTEwMicsXG4gICAgICBwYXJ0bmVySWQ6ICdjbGVhcnN0cmVhbScsXG4gICAgICBkaXJlY3Rpb246ICdzZWxsX3RvX3BsYXllcicsXG4gICAgICBpdGVtSWQ6ICdzZWVkcycsXG4gICAgICBxdWFsaXR5OiAwLFxuICAgICAgcXR5OiAxMjAsXG4gICAgICB1bml0UHJpY2U6IHJvdW5kMihtYXJrZXQuc2VlZHMucHJpY2UgKiAwLjg4KSxcbiAgICAgIHN0YXR1czogJ2luY29taW5nJyxcbiAgICAgIGNyZWF0ZWREYXk6IDEsXG4gICAgICBleHBpcmVzSW5Ib3VyczogMzYsXG4gICAgICBpc091dGdvaW5nOiBmYWxzZSxcbiAgICB9LFxuICAgIHtcbiAgICAgIGlkOiAnQ1RSLTEwMycsXG4gICAgICBwYXJ0bmVySWQ6ICdjcmVzdGxpbmUnLFxuICAgICAgZGlyZWN0aW9uOiAnYnV5X2Zyb21fcGxheWVyJyxcbiAgICAgIGl0ZW1JZDogJ2JyZWFkJyxcbiAgICAgIHF1YWxpdHk6IDAsXG4gICAgICBxdHk6IDI1LFxuICAgICAgdW5pdFByaWNlOiByb3VuZDIobWFya2V0LmJyZWFkLnByaWNlICogMS4wOCksXG4gICAgICBzdGF0dXM6ICdpbmNvbWluZycsXG4gICAgICBjcmVhdGVkRGF5OiAxLFxuICAgICAgZXhwaXJlc0luSG91cnM6IDQ4LFxuICAgICAgaXNPdXRnb2luZzogZmFsc2UsXG4gICAgfSxcbiAgXTtcblxuICByZXR1cm4ge1xuICAgIHNjaGVtYVZlcnNpb246IDEsXG4gICAgc2NyZWVuOiAndGl0bGUnLFxuICAgIGRheTogMSxcbiAgICBob3VyOiA4LFxuICAgIHRvdGFsSG91cnM6IDgsXG4gICAgc3BlZWQ6IDEsXG4gICAgY2FzaDogNzUwMDAsXG4gICAgbGlmZXRpbWVSZXZlbnVlOiAwLFxuICAgIGxpZmV0aW1lUHJvZml0OiAwLFxuICAgIGRhaWx5UmV2ZW51ZTogMCxcbiAgICBkYWlseUV4cGVuc2VzOiAwLFxuICAgIHBsb3RzLFxuICAgIGludmVudG9yeTogW1xuICAgICAgeyBpdGVtSWQ6ICd3YXRlcicsIHF1YWxpdHk6IDAsIHF0eTogODAwLCBhdmdDb3N0OiAwLjI1IH0sXG4gICAgICB7IGl0ZW1JZDogJ3NlZWRzJywgcXVhbGl0eTogMCwgcXR5OiAzMDAsIGF2Z0Nvc3Q6IDEuNDUgfSxcbiAgICAgIHsgaXRlbUlkOiAncG93ZXInLCBxdWFsaXR5OiAwLCBxdHk6IDEwMDAsIGF2Z0Nvc3Q6IDAuMjIgfSxcbiAgICAgIHsgaXRlbUlkOiAnYXBwbGVzJywgcXVhbGl0eTogMCwgcXR5OiA5MCwgYXZnQ29zdDogMi4zNSB9LFxuICAgICAgeyBpdGVtSWQ6ICdicmVhZCcsIHF1YWxpdHk6IDAsIHF0eTogNDAsIGF2Z0Nvc3Q6IDcuMiB9LFxuICAgIF0sXG4gICAgbWFya2V0LFxuICAgIGNvbnRyYWN0czogc3RhcnRlckNvbnRyYWN0cyxcbiAgICBjb250cmFjdEhpc3Rvcnk6IFtdLFxuICAgIHF1YWxpdHlVbmxvY2tzLFxuICAgIGFjdGl2ZVJlc2VhcmNoOiBudWxsLFxuICAgIGV4ZWN1dGl2ZXM6IHsgQ09POiBudWxsLCBDRk86IG51bGwsIENNTzogbnVsbCwgQ1RPOiBudWxsIH0sXG4gICAgY2FuZGlkYXRlczogY3JlYXRlSW5pdGlhbENhbmRpZGF0ZXMoMSksXG4gICAgb25ib2FyZGluZzoge1xuICAgICAgZGlzbWlzc2VkOiBmYWxzZSxcbiAgICAgIHN0YXJ0ZWRQcm9kdWN0aW9uOiBmYWxzZSxcbiAgICAgIHN0YXJ0ZWRSZXRhaWw6IGZhbHNlLFxuICAgICAgdHJhZGVkU3BvdDogZmFsc2UsXG4gICAgICBzaWduZWRDb250cmFjdDogZmFsc2UsXG4gICAgfSxcbiAgICBzZWxlY3RlZFRhYjogJ21hcCcsXG4gICAgc2VsZWN0ZWRQbG90OiAxLFxuICAgIHNlbGVjdGVkTWFya2V0SXRlbTogJ2FwcGxlcycsXG4gICAgc2VsZWN0ZWRNYXJrZXRRdWFsaXR5OiAwLFxuICAgIG5leHRDb250cmFjdFNlcTogMTA0LFxuICB9O1xufVxuXG5leHBvcnQgZnVuY3Rpb24gaHlkcmF0ZVN0YXRlKHJhdzogdW5rbm93bik6IEdhbWVTdGF0ZSB7XG4gIGNvbnN0IGJhc2UgPSBjcmVhdGVJbml0aWFsU3RhdGUoKTtcbiAgaWYgKCFyYXcgfHwgdHlwZW9mIHJhdyAhPT0gJ29iamVjdCcpIHJldHVybiBiYXNlO1xuICBjb25zdCByID0gcmF3IGFzIFBhcnRpYWw8R2FtZVN0YXRlPjtcbiAgaWYgKHIuc2NoZW1hVmVyc2lvbiAhPT0gMSkgcmV0dXJuIGJhc2U7XG5cbiAgLy8gTWVyZ2UgbWFya2V0IGVudHJpZXMgc28gbmV3bHkgYWRkZWQgaXRlbXMgYWx3YXlzIGV4aXN0IG9uIG9sZGVyIHNhdmVzXG4gIGNvbnN0IG1lcmdlZE1hcmtldDogUmVjb3JkPFJlc291cmNlSWQsIE1hcmtldEVudHJ5PiA9IHsgLi4uYmFzZS5tYXJrZXQgfTtcbiAgaWYgKHIubWFya2V0ICYmIHR5cGVvZiByLm1hcmtldCA9PT0gJ29iamVjdCcpIHtcbiAgICBmb3IgKGNvbnN0IFtrLCB2XSBvZiBPYmplY3QuZW50cmllcyhyLm1hcmtldCkpIHtcbiAgICAgIGlmIChSRVNPVVJDRVNba10gJiYgdiAmJiBOdW1iZXIuaXNGaW5pdGUodi5wcmljZSkpIHtcbiAgICAgICAgbWVyZ2VkTWFya2V0W2tdID0gdjtcbiAgICAgIH1cbiAgICB9XG4gIH1cblxuICAvLyBGaWx0ZXIgaW52ZW50b3J5ICYgY29udHJhY3RzIHRvIHZhbGlkIGl0ZW1zXG4gIGNvbnN0IHZhbGlkSW52ID0gQXJyYXkuaXNBcnJheShyLmludmVudG9yeSlcbiAgICA/IHIuaW52ZW50b3J5LmZpbHRlcigobCkgPT4gbCAmJiBSRVNPVVJDRVNbbC5pdGVtSWRdICYmIE51bWJlci5pc0Zpbml0ZShsLnF0eSkgJiYgbC5xdHkgPiAwKVxuICAgIDogYmFzZS5pbnZlbnRvcnk7XG5cbiAgY29uc3QgdmFsaWRQbG90cyA9XG4gICAgQXJyYXkuaXNBcnJheShyLnBsb3RzKSAmJiByLnBsb3RzLmxlbmd0aCA9PT0gMTJcbiAgICAgID8gci5wbG90cy5tYXAoKHAsIGlkeCkgPT4gKHtcbiAgICAgICAgICAuLi5wLFxuICAgICAgICAgIGluZGV4OiBpZHgsXG4gICAgICAgICAgYnVpbGRpbmdUeXBlOiBwLmJ1aWxkaW5nVHlwZSAmJiBCVUlMRElOR1NbcC5idWlsZGluZ1R5cGVdID8gcC5idWlsZGluZ1R5cGUgOiBudWxsLFxuICAgICAgICB9KSlcbiAgICAgIDogYmFzZS5wbG90cztcblxuICBjb25zdCBzZWxlY3RlZE1hcmtldEl0ZW0gPVxuICAgIHIuc2VsZWN0ZWRNYXJrZXRJdGVtICYmIFJFU09VUkNFU1tyLnNlbGVjdGVkTWFya2V0SXRlbV0gPyByLnNlbGVjdGVkTWFya2V0SXRlbSA6IGJhc2Uuc2VsZWN0ZWRNYXJrZXRJdGVtO1xuXG4gIHJldHVybiB7XG4gICAgLi4uYmFzZSxcbiAgICAuLi5yLFxuICAgIHNjcmVlbjogJ3RpdGxlJyxcbiAgICBjYXNoOiBOdW1iZXIuaXNGaW5pdGUoci5jYXNoKSA/IChyLmNhc2ggYXMgbnVtYmVyKSA6IGJhc2UuY2FzaCxcbiAgICBkYXk6IE51bWJlci5pc0Zpbml0ZShyLmRheSkgPyBNYXRoLm1heCgxLCByLmRheSBhcyBudW1iZXIpIDogYmFzZS5kYXksXG4gICAgaG91cjogTnVtYmVyLmlzRmluaXRlKHIuaG91cikgPyAoci5ob3VyIGFzIG51bWJlcikgOiBiYXNlLmhvdXIsXG4gICAgdG90YWxIb3VyczogTnVtYmVyLmlzRmluaXRlKHIudG90YWxIb3VycykgPyAoci50b3RhbEhvdXJzIGFzIG51bWJlcikgOiBiYXNlLnRvdGFsSG91cnMsXG4gICAgcGxvdHM6IHZhbGlkUGxvdHMsXG4gICAgaW52ZW50b3J5OiB2YWxpZEludixcbiAgICBtYXJrZXQ6IG1lcmdlZE1hcmtldCxcbiAgICBjb250cmFjdHM6IEFycmF5LmlzQXJyYXkoci5jb250cmFjdHMpID8gci5jb250cmFjdHMuZmlsdGVyKChjKSA9PiBjICYmIFJFU09VUkNFU1tjLml0ZW1JZF0pIDogYmFzZS5jb250cmFjdHMsXG4gICAgY29udHJhY3RIaXN0b3J5OiBBcnJheS5pc0FycmF5KHIuY29udHJhY3RIaXN0b3J5KVxuICAgICAgPyByLmNvbnRyYWN0SGlzdG9yeS5maWx0ZXIoKGMpID0+IGMgJiYgUkVTT1VSQ0VTW2MuaXRlbUlkXSlcbiAgICAgIDogYmFzZS5jb250cmFjdEhpc3RvcnksXG4gICAgcXVhbGl0eVVubG9ja3M6IHIucXVhbGl0eVVubG9ja3MgPyB7IC4uLmJhc2UucXVhbGl0eVVubG9ja3MsIC4uLnIucXVhbGl0eVVubG9ja3MgfSA6IGJhc2UucXVhbGl0eVVubG9ja3MsXG4gICAgZXhlY3V0aXZlczogci5leGVjdXRpdmVzID8geyAuLi5iYXNlLmV4ZWN1dGl2ZXMsIC4uLnIuZXhlY3V0aXZlcyB9IDogYmFzZS5leGVjdXRpdmVzLFxuICAgIGNhbmRpZGF0ZXM6IEFycmF5LmlzQXJyYXkoci5jYW5kaWRhdGVzKSAmJiByLmNhbmRpZGF0ZXMubGVuZ3RoID4gMCA/IHIuY2FuZGlkYXRlcyA6IGJhc2UuY2FuZGlkYXRlcyxcbiAgICBvbmJvYXJkaW5nOiByLm9uYm9hcmRpbmcgPyB7IC4uLmJhc2Uub25ib2FyZGluZywgLi4uci5vbmJvYXJkaW5nIH0gOiBiYXNlLm9uYm9hcmRpbmcsXG4gICAgc2VsZWN0ZWRNYXJrZXRJdGVtLFxuICB9O1xufVxuXG4vLyAtLS0tLS0tLS0tIENhbXB1cyBGYWNpbGl0eSBCb251c2VzIChSZWNyZWF0aW9uLCBCYW5rLCBBY2FkZW15KSAtLS0tLS0tLS0tXG5cbmV4cG9ydCBmdW5jdGlvbiBnZXRSZWNyZWF0aW9uU3BlZWRCb251cyhzOiBHYW1lU3RhdGUpOiBudW1iZXIge1xuICBsZXQgYm9udXMgPSAwO1xuICBmb3IgKGNvbnN0IHAgb2Ygcy5wbG90cykge1xuICAgIGlmICghcC5idWlsZGluZ1R5cGUpIGNvbnRpbnVlO1xuICAgIGNvbnN0IGRlZiA9IEJVSUxESU5HU1twLmJ1aWxkaW5nVHlwZV07XG4gICAgaWYgKGRlZj8uc3BlZWRCb251c1BlckxldmVsKSB7XG4gICAgICBib251cyArPSBkZWYuc3BlZWRCb251c1BlckxldmVsICogcC5sZXZlbDtcbiAgICB9XG4gIH1cbiAgcmV0dXJuIE1hdGgubWluKDAuNzUsIGJvbnVzKTtcbn1cblxuZXhwb3J0IGZ1bmN0aW9uIGdldEFjYWRlbXlFeGVjQm9udXMoczogR2FtZVN0YXRlKTogbnVtYmVyIHtcbiAgbGV0IGJvbnVzID0gMDtcbiAgZm9yIChjb25zdCBwIG9mIHMucGxvdHMpIHtcbiAgICBpZiAoIXAuYnVpbGRpbmdUeXBlKSBjb250aW51ZTtcbiAgICBjb25zdCBkZWYgPSBCVUlMRElOR1NbcC5idWlsZGluZ1R5cGVdO1xuICAgIGlmIChkZWY/LmV4ZWNCb251c1BlckxldmVsKSB7XG4gICAgICBib251cyArPSBkZWYuZXhlY0JvbnVzUGVyTGV2ZWwgKiBwLmxldmVsO1xuICAgIH1cbiAgfVxuICByZXR1cm4gTWF0aC5taW4oMC40LCBib251cyk7XG59XG5cbmV4cG9ydCBmdW5jdGlvbiBnZXRCYW5rVXBrZWVwUmVkdWN0aW9uKHM6IEdhbWVTdGF0ZSk6IG51bWJlciB7XG4gIGxldCByZWQgPSAwO1xuICBmb3IgKGNvbnN0IHAgb2Ygcy5wbG90cykge1xuICAgIGlmICghcC5idWlsZGluZ1R5cGUpIGNvbnRpbnVlO1xuICAgIGNvbnN0IGRlZiA9IEJVSUxESU5HU1twLmJ1aWxkaW5nVHlwZV07XG4gICAgaWYgKGRlZj8udXBrZWVwUmVkdWN0aW9uUGVyTGV2ZWwpIHtcbiAgICAgIHJlZCArPSBkZWYudXBrZWVwUmVkdWN0aW9uUGVyTGV2ZWwgKiBwLmxldmVsO1xuICAgIH1cbiAgfVxuICByZXR1cm4gTWF0aC5taW4oMC41LCByZWQpO1xufVxuXG4vLyAtLS0tLS0tLS0tIEV4ZWN1dGl2ZSAmIENhbXB1cyBNdWx0aXBsaWVycyAtLS0tLS0tLS0tXG5cbmV4cG9ydCBmdW5jdGlvbiBnZXRQcm9kdWN0aW9uU3BlZWRNdWx0KHM6IEdhbWVTdGF0ZSk6IG51bWJlciB7XG4gIGNvbnN0IGV4ZWNCb29zdCA9IDEgKyBnZXRBY2FkZW15RXhlY0JvbnVzKHMpO1xuICByZXR1cm4gMSArIChzLmV4ZWN1dGl2ZXMuQ09PPy5za2lsbCA/PyAwKSAqIDAuMDcgKiBleGVjQm9vc3QgKyBnZXRSZWNyZWF0aW9uU3BlZWRCb251cyhzKTtcbn1cblxuZXhwb3J0IGZ1bmN0aW9uIGdldE1hcmtldEZlZVJhdGUoczogR2FtZVN0YXRlKTogbnVtYmVyIHtcbiAgY29uc3QgZXhlY0Jvb3N0ID0gMSArIGdldEFjYWRlbXlFeGVjQm9udXMocyk7XG4gIGNvbnN0IGNmb0ZhY3RvciA9IE1hdGgubWF4KDAuMiwgMSAtIChzLmV4ZWN1dGl2ZXMuQ0ZPPy5za2lsbCA/PyAwKSAqIDAuMTQgKiBleGVjQm9vc3QpO1xuICByZXR1cm4gTWF0aC5tYXgoMC4wMDUsIDAuMDMgKiBjZm9GYWN0b3IgKiAoMSAtIGdldEJhbmtVcGtlZXBSZWR1Y3Rpb24ocykgKiAwLjUpKTtcbn1cblxuZXhwb3J0IGZ1bmN0aW9uIGdldFVwa2VlcE11bHQoczogR2FtZVN0YXRlKTogbnVtYmVyIHtcbiAgY29uc3QgZXhlY0Jvb3N0ID0gMSArIGdldEFjYWRlbXlFeGVjQm9udXMocyk7XG4gIGNvbnN0IGNmb1JlZCA9IChzLmV4ZWN1dGl2ZXMuQ0ZPPy5za2lsbCA/PyAwKSAqIDAuMDUgKiBleGVjQm9vc3Q7XG4gIHJldHVybiBNYXRoLm1heCgwLjM1LCAxIC0gY2ZvUmVkIC0gZ2V0QmFua1Vwa2VlcFJlZHVjdGlvbihzKSk7XG59XG5cbmV4cG9ydCBmdW5jdGlvbiBnZXRSZXRhaWxTcGVlZE11bHQoczogR2FtZVN0YXRlKTogbnVtYmVyIHtcbiAgY29uc3QgZXhlY0Jvb3N0ID0gMSArIGdldEFjYWRlbXlFeGVjQm9udXMocyk7XG4gIHJldHVybiAxICsgKHMuZXhlY3V0aXZlcy5DTU8/LnNraWxsID8/IDApICogMC4wOSAqIGV4ZWNCb29zdCArIGdldFJlY3JlYXRpb25TcGVlZEJvbnVzKHMpO1xufVxuXG5leHBvcnQgZnVuY3Rpb24gZ2V0UmV0YWlsTWFyZ2luQm9udXMoczogR2FtZVN0YXRlKTogbnVtYmVyIHtcbiAgY29uc3QgZXhlY0Jvb3N0ID0gMSArIGdldEFjYWRlbXlFeGVjQm9udXMocyk7XG4gIHJldHVybiAxICsgKHMuZXhlY3V0aXZlcy5DTU8/LnNraWxsID8/IDApICogMC4wMyAqIGV4ZWNCb29zdDtcbn1cblxuZXhwb3J0IGZ1bmN0aW9uIGdldFJkU3BlZWRNdWx0KHM6IEdhbWVTdGF0ZSk6IG51bWJlciB7XG4gIGNvbnN0IGV4ZWNCb29zdCA9IDEgKyBnZXRBY2FkZW15RXhlY0JvbnVzKHMpO1xuICByZXR1cm4gMSArIChzLmV4ZWN1dGl2ZXMuQ1RPPy5za2lsbCA/PyAwKSAqIDAuMTIgKiBleGVjQm9vc3Q7XG59XG5cbmV4cG9ydCBmdW5jdGlvbiBnZXRSZENvc3RNdWx0KHM6IEdhbWVTdGF0ZSk6IG51bWJlciB7XG4gIGNvbnN0IGV4ZWNCb29zdCA9IDEgKyBnZXRBY2FkZW15RXhlY0JvbnVzKHMpO1xuICByZXR1cm4gTWF0aC5tYXgoMC41LCAxIC0gKHMuZXhlY3V0aXZlcy5DVE8/LnNraWxsID8/IDApICogMC4wNiAqIGV4ZWNCb29zdCk7XG59XG5cbi8vIC0tLS0tLS0tLS0gVmFsdWF0aW9uIC0tLS0tLS0tLS1cblxuZXhwb3J0IGZ1bmN0aW9uIGdldFNwb3RQcmljZShzOiBHYW1lU3RhdGUsIGl0ZW1JZDogUmVzb3VyY2VJZCwgcXVhbGl0eSA9IDApOiBudW1iZXIge1xuICBjb25zdCBlbnRyeSA9IHMubWFya2V0W2l0ZW1JZF07XG4gIGNvbnN0IGJhc2UgPSBlbnRyeSA/IGVudHJ5LnByaWNlIDogUkVTT1VSQ0VTW2l0ZW1JZF0/LmJhc2VQcmljZSA/PyAxO1xuICByZXR1cm4gcm91bmQyKGJhc2UgKiBxdWFsaXR5TXVsdGlwbGllcihxdWFsaXR5KSk7XG59XG5cbmV4cG9ydCBmdW5jdGlvbiBnZXRCdWlsZGluZ1ZhbHVlKHM6IEdhbWVTdGF0ZSk6IG51bWJlciB7XG4gIGxldCB0b3RhbCA9IDA7XG4gIGZvciAoY29uc3QgcCBvZiBzLnBsb3RzKSB7XG4gICAgaWYgKCFwLmJ1aWxkaW5nVHlwZSkgY29udGludWU7XG4gICAgY29uc3QgZGVmID0gQlVJTERJTkdTW3AuYnVpbGRpbmdUeXBlXTtcbiAgICBpZiAoIWRlZikgY29udGludWU7XG4gICAgbGV0IGludmVzdGVkID0gZGVmLmJ1aWxkQ29zdDtcbiAgICBmb3IgKGxldCBsdmwgPSAyOyBsdmwgPD0gcC5sZXZlbDsgbHZsKyspIHtcbiAgICAgIGludmVzdGVkICs9IE1hdGgucm91bmQoZGVmLnVwZ3JhZGVCYXNlQ29zdCAqIE1hdGgucG93KDEuNDUsIGx2bCAtIDIpKTtcbiAgICB9XG4gICAgdG90YWwgKz0gaW52ZXN0ZWQgKiAwLjg1O1xuICB9XG4gIHJldHVybiBNYXRoLnJvdW5kKHRvdGFsKTtcbn1cblxuZXhwb3J0IGZ1bmN0aW9uIGdldEludmVudG9yeVZhbHVlKHM6IEdhbWVTdGF0ZSk6IG51bWJlciB7XG4gIGxldCB0b3RhbCA9IDA7XG4gIGZvciAoY29uc3QgbG90IG9mIHMuaW52ZW50b3J5KSB7XG4gICAgdG90YWwgKz0gbG90LnF0eSAqIGdldFNwb3RQcmljZShzLCBsb3QuaXRlbUlkLCBsb3QucXVhbGl0eSk7XG4gIH1cbiAgcmV0dXJuIE1hdGgucm91bmQodG90YWwpO1xufVxuXG5leHBvcnQgZnVuY3Rpb24gZ2V0Q29tcGFueVZhbHVlKHM6IEdhbWVTdGF0ZSk6IG51bWJlciB7XG4gIHJldHVybiBNYXRoLnJvdW5kKHMuY2FzaCArIGdldEJ1aWxkaW5nVmFsdWUocykgKyBnZXRJbnZlbnRvcnlWYWx1ZShzKSk7XG59XG5cbmV4cG9ydCBmdW5jdGlvbiBnZXROZXRXb3J0aChzOiBHYW1lU3RhdGUpOiBudW1iZXIge1xuICByZXR1cm4gZ2V0Q29tcGFueVZhbHVlKHMpO1xufVxuXG5leHBvcnQgZnVuY3Rpb24gZ2V0VXBncmFkZUNvc3QodHlwZTogQnVpbGRpbmdUeXBlLCBjdXJyZW50TGV2ZWw6IG51bWJlcik6IG51bWJlciB7XG4gIGNvbnN0IGRlZiA9IEJVSUxESU5HU1t0eXBlXTtcbiAgaWYgKCFkZWYpIHJldHVybiAxMDAwMDtcbiAgcmV0dXJuIE1hdGgucm91bmQoZGVmLnVwZ3JhZGVCYXNlQ29zdCAqIE1hdGgucG93KDEuNDUsIE1hdGgubWF4KDAsIGN1cnJlbnRMZXZlbCAtIDEpKSk7XG59XG5cbi8vIC0tLS0tLS0tLS0gSW52ZW50b3J5IEhlbHBlcnMgLS0tLS0tLS0tLVxuXG5leHBvcnQgZnVuY3Rpb24gZ2V0U3RvY2tRdHkoczogR2FtZVN0YXRlLCBpdGVtSWQ6IFJlc291cmNlSWQsIG1pblF1YWxpdHkgPSAwKTogbnVtYmVyIHtcbiAgbGV0IHN1bSA9IDA7XG4gIGZvciAoY29uc3QgbG90IG9mIHMuaW52ZW50b3J5KSB7XG4gICAgaWYgKGxvdC5pdGVtSWQgPT09IGl0ZW1JZCAmJiBsb3QucXVhbGl0eSA+PSBtaW5RdWFsaXR5KSBzdW0gKz0gbG90LnF0eTtcbiAgfVxuICByZXR1cm4gcm91bmQyKHN1bSk7XG59XG5cbmV4cG9ydCBmdW5jdGlvbiBnZXRUb3RhbFJlc2VhcmNoUG9pbnRzKHM6IEdhbWVTdGF0ZSk6IG51bWJlciB7XG4gIGxldCBzdW0gPSAwO1xuICBmb3IgKGNvbnN0IGxvdCBvZiBzLmludmVudG9yeSkge1xuICAgIGlmIChSRVNPVVJDRVNbbG90Lml0ZW1JZF0/LmNhdGVnb3J5ID09PSAncmVzZWFyY2gnKSB7XG4gICAgICBzdW0gKz0gbG90LnF0eTtcbiAgICB9XG4gIH1cbiAgcmV0dXJuIE1hdGguZmxvb3Ioc3VtKTtcbn1cblxuZXhwb3J0IGZ1bmN0aW9uIGdldExvdFF0eShzOiBHYW1lU3RhdGUsIGl0ZW1JZDogUmVzb3VyY2VJZCwgcXVhbGl0eTogbnVtYmVyKTogbnVtYmVyIHtcbiAgY29uc3QgbG90ID0gcy5pbnZlbnRvcnkuZmluZCgobCkgPT4gbC5pdGVtSWQgPT09IGl0ZW1JZCAmJiBsLnF1YWxpdHkgPT09IHF1YWxpdHkpO1xuICByZXR1cm4gbG90ID8gbG90LnF0eSA6IDA7XG59XG5cbmV4cG9ydCBmdW5jdGlvbiBhZGRJbnZlbnRvcnkoXG4gIHM6IEdhbWVTdGF0ZSxcbiAgaXRlbUlkOiBSZXNvdXJjZUlkLFxuICBxdWFsaXR5OiBudW1iZXIsXG4gIHF0eTogbnVtYmVyLFxuICB1bml0Q29zdDogbnVtYmVyXG4pOiB2b2lkIHtcbiAgaWYgKHF0eSA8PSAwIHx8ICFSRVNPVVJDRVNbaXRlbUlkXSkgcmV0dXJuO1xuICBjb25zdCBleGlzdGluZyA9IHMuaW52ZW50b3J5LmZpbmQoKGwpID0+IGwuaXRlbUlkID09PSBpdGVtSWQgJiYgbC5xdWFsaXR5ID09PSBxdWFsaXR5KTtcbiAgaWYgKGV4aXN0aW5nKSB7XG4gICAgY29uc3QgdG90YWxRdHkgPSByb3VuZDIoZXhpc3RpbmcucXR5ICsgcXR5KTtcbiAgICBleGlzdGluZy5hdmdDb3N0ID0gcm91bmQyKChleGlzdGluZy5hdmdDb3N0ICogZXhpc3RpbmcucXR5ICsgdW5pdENvc3QgKiBxdHkpIC8gdG90YWxRdHkpO1xuICAgIGV4aXN0aW5nLnF0eSA9IHRvdGFsUXR5O1xuICB9IGVsc2Uge1xuICAgIHMuaW52ZW50b3J5LnB1c2goeyBpdGVtSWQsIHF1YWxpdHksIHF0eTogcm91bmQyKHF0eSksIGF2Z0Nvc3Q6IHJvdW5kMih1bml0Q29zdCkgfSk7XG4gICAgcy5pbnZlbnRvcnkuc29ydCgoYSwgYikgPT4gYS5pdGVtSWQubG9jYWxlQ29tcGFyZShiLml0ZW1JZCkgfHwgYS5xdWFsaXR5IC0gYi5xdWFsaXR5KTtcbiAgfVxufVxuXG5leHBvcnQgZnVuY3Rpb24gY29uc3VtZUludmVudG9yeUV4YWN0KFxuICBzOiBHYW1lU3RhdGUsXG4gIGl0ZW1JZDogUmVzb3VyY2VJZCxcbiAgcXVhbGl0eTogbnVtYmVyLFxuICBxdHk6IG51bWJlclxuKTogeyBvazogYm9vbGVhbjsgY29zdEJhc2lzOiBudW1iZXIgfSB7XG4gIGNvbnN0IGlkeCA9IHMuaW52ZW50b3J5LmZpbmRJbmRleCgobCkgPT4gbC5pdGVtSWQgPT09IGl0ZW1JZCAmJiBsLnF1YWxpdHkgPT09IHF1YWxpdHkpO1xuICBpZiAoaWR4IDwgMCB8fCBzLmludmVudG9yeVtpZHhdLnF0eSA8IHF0eSkgcmV0dXJuIHsgb2s6IGZhbHNlLCBjb3N0QmFzaXM6IDAgfTtcbiAgY29uc3QgbG90ID0gcy5pbnZlbnRvcnlbaWR4XTtcbiAgY29uc3QgY29zdEJhc2lzID0gbG90LmF2Z0Nvc3QgKiBxdHk7XG4gIGxvdC5xdHkgPSByb3VuZDIobG90LnF0eSAtIHF0eSk7XG4gIGlmIChsb3QucXR5IDw9IDAuMDAxKSBzLmludmVudG9yeS5zcGxpY2UoaWR4LCAxKTtcbiAgcmV0dXJuIHsgb2s6IHRydWUsIGNvc3RCYXNpcyB9O1xufVxuXG5leHBvcnQgZnVuY3Rpb24gY29uc3VtZUludmVudG9yeUFueVF1YWxpdHkoXG4gIHM6IEdhbWVTdGF0ZSxcbiAgaXRlbUlkOiBSZXNvdXJjZUlkLFxuICBxdHk6IG51bWJlclxuKTogeyBvazogYm9vbGVhbjsgY29zdEJhc2lzOiBudW1iZXIgfSB7XG4gIGlmIChnZXRTdG9ja1F0eShzLCBpdGVtSWQsIDApIDwgcXR5KSByZXR1cm4geyBvazogZmFsc2UsIGNvc3RCYXNpczogMCB9O1xuICBsZXQgcmVtID0gcXR5O1xuICBsZXQgY29zdEJhc2lzID0gMDtcbiAgY29uc3QgbWF0Y2hpbmcgPSBzLmludmVudG9yeVxuICAgIC5maWx0ZXIoKGwpID0+IGwuaXRlbUlkID09PSBpdGVtSWQpXG4gICAgLnNvcnQoKGEsIGIpID0+IGEucXVhbGl0eSAtIGIucXVhbGl0eSk7XG4gIGZvciAoY29uc3QgbG90IG9mIG1hdGNoaW5nKSB7XG4gICAgaWYgKHJlbSA8PSAwKSBicmVhaztcbiAgICBjb25zdCB0YWtlID0gTWF0aC5taW4obG90LnF0eSwgcmVtKTtcbiAgICBsb3QucXR5ID0gcm91bmQyKGxvdC5xdHkgLSB0YWtlKTtcbiAgICBjb3N0QmFzaXMgKz0gdGFrZSAqIGxvdC5hdmdDb3N0O1xuICAgIHJlbSA9IHJvdW5kMihyZW0gLSB0YWtlKTtcbiAgfVxuICBzLmludmVudG9yeSA9IHMuaW52ZW50b3J5LmZpbHRlcigobCkgPT4gbC5xdHkgPiAwLjAwMSk7XG4gIHJldHVybiB7IG9rOiB0cnVlLCBjb3N0QmFzaXMgfTtcbn1cblxuZnVuY3Rpb24gY29uc3VtZUFueVJlc2VhcmNoUG9pbnRzKHM6IEdhbWVTdGF0ZSwgcXR5OiBudW1iZXIpOiB2b2lkIHtcbiAgbGV0IHJlbSA9IHF0eTtcbiAgY29uc3QgbWF0Y2hpbmcgPSBzLmludmVudG9yeVxuICAgIC5maWx0ZXIoKGwpID0+IFJFU09VUkNFU1tsLml0ZW1JZF0/LmNhdGVnb3J5ID09PSAncmVzZWFyY2gnKVxuICAgIC5zb3J0KChhLCBiKSA9PiBhLnF1YWxpdHkgLSBiLnF1YWxpdHkpO1xuICBmb3IgKGNvbnN0IGxvdCBvZiBtYXRjaGluZykge1xuICAgIGlmIChyZW0gPD0gMCkgYnJlYWs7XG4gICAgY29uc3QgdGFrZSA9IE1hdGgubWluKGxvdC5xdHksIHJlbSk7XG4gICAgbG90LnF0eSA9IHJvdW5kMihsb3QucXR5IC0gdGFrZSk7XG4gICAgcmVtID0gcm91bmQyKHJlbSAtIHRha2UpO1xuICB9XG4gIHMuaW52ZW50b3J5ID0gcy5pbnZlbnRvcnkuZmlsdGVyKChsKSA9PiBsLnF0eSA+IDAuMDAxKTtcbn1cblxuLy8gLS0tLS0tLS0tLSBPbmJvYXJkaW5nIFJld2FyZCBIZWxwZXIgLS0tLS0tLS0tLVxuXG5mdW5jdGlvbiBjaGVja09uYm9hcmRpbmcoXG4gIHM6IEdhbWVTdGF0ZSxcbiAga2V5OiBrZXlvZiBHYW1lU3RhdGVbJ29uYm9hcmRpbmcnXSxcbiAgY2I/OiBTaW1DYWxsYmFja3Ncbik6IHZvaWQge1xuICBpZiAoa2V5ID09PSAnZGlzbWlzc2VkJykgcmV0dXJuO1xuICBpZiAoIXMub25ib2FyZGluZ1trZXldKSB7XG4gICAgcy5vbmJvYXJkaW5nW2tleV0gPSB0cnVlO1xuICAgIGNvbnN0IGJvbnVzID0gMjUwMDtcbiAgICBzLmNhc2ggKz0gYm9udXM7XG4gICAgcy5saWZldGltZVJldmVudWUgKz0gYm9udXM7XG4gICAgY2I/Lm9uVG9hc3Q/LihgTWlsZXN0b25lIGNvbXBsZXRlZCEgKyQke2JvbnVzLnRvTG9jYWxlU3RyaW5nKCl9IGNvcnBvcmF0ZSBncmFudC5gLCAnZ29vZCcpO1xuICB9XG59XG5cbi8vIC0tLS0tLS0tLS0gQWN0aW9ucyAtLS0tLS0tLS0tXG5cbmV4cG9ydCBmdW5jdGlvbiBjb25zdHJ1Y3RCdWlsZGluZyhcbiAgczogR2FtZVN0YXRlLFxuICBwbG90SW5kZXg6IG51bWJlcixcbiAgdHlwZTogQnVpbGRpbmdUeXBlLFxuICBjYj86IFNpbUNhbGxiYWNrc1xuKTogYm9vbGVhbiB7XG4gIGNvbnN0IHBsb3QgPSBzLnBsb3RzW3Bsb3RJbmRleF07XG4gIGlmICghcGxvdCB8fCBwbG90LmJ1aWxkaW5nVHlwZSkgcmV0dXJuIGZhbHNlO1xuICBjb25zdCBkZWYgPSBCVUlMRElOR1NbdHlwZV07XG4gIGlmICghZGVmKSByZXR1cm4gZmFsc2U7XG4gIGlmICh0eXBlID09PSAnYmFuaycgJiYgcy5wbG90cy5zb21lKChwKSA9PiBwLmJ1aWxkaW5nVHlwZSA9PT0gJ2JhbmsnKSkge1xuICAgIGNiPy5vblNmeD8uKCdlcnJvcicpO1xuICAgIGNiPy5vblRvYXN0Py4oJ0xpbWl0IDEgQmFuayBwZXIgY29tcGFueS4nLCAnd2FybicpO1xuICAgIHJldHVybiBmYWxzZTtcbiAgfVxuICBpZiAocy5jYXNoIDwgZGVmLmJ1aWxkQ29zdCkge1xuICAgIGNiPy5vblNmeD8uKCdlcnJvcicpO1xuICAgIGNiPy5vblRvYXN0Py4oYEluc3VmZmljaWVudCBjYXNoLiBOZWVkICQke2RlZi5idWlsZENvc3QudG9Mb2NhbGVTdHJpbmcoKX0uYCwgJ2JhZCcpO1xuICAgIHJldHVybiBmYWxzZTtcbiAgfVxuICBzLmNhc2ggPSByb3VuZDIocy5jYXNoIC0gZGVmLmJ1aWxkQ29zdCk7XG4gIHMuZGFpbHlFeHBlbnNlcyA9IHJvdW5kMihzLmRhaWx5RXhwZW5zZXMgKyBkZWYuYnVpbGRDb3N0KTtcbiAgcGxvdC5idWlsZGluZ1R5cGUgPSB0eXBlO1xuICBwbG90LmxldmVsID0gMTtcbiAgcGxvdC5wcm9kdWN0aW9uID0gbnVsbDtcbiAgcGxvdC5yZXRhaWwgPSBudWxsO1xuICBjYj8ub25TZng/LignYnVpbGQnKTtcbiAgY2I/Lm9uVG9hc3Q/LihgQ29uc3RydWN0ZWQgJHtkZWYubmFtZX0gb24gUGxvdCAjJHtwbG90SW5kZXggKyAxfS5gLCAnZ29vZCcpO1xuICByZXR1cm4gdHJ1ZTtcbn1cblxuZXhwb3J0IGZ1bmN0aW9uIHVwZ3JhZGVCdWlsZGluZyhzOiBHYW1lU3RhdGUsIHBsb3RJbmRleDogbnVtYmVyLCBjYj86IFNpbUNhbGxiYWNrcyk6IGJvb2xlYW4ge1xuICBjb25zdCBwbG90ID0gcy5wbG90c1twbG90SW5kZXhdO1xuICBpZiAoIXBsb3QgfHwgIXBsb3QuYnVpbGRpbmdUeXBlKSByZXR1cm4gZmFsc2U7XG4gIGlmIChwbG90LmxldmVsID49IDgpIHtcbiAgICBjYj8ub25Ub2FzdD8uKCdGYWNpbGl0eSBpcyBhbHJlYWR5IGF0IG1heGltdW0gTGV2ZWwgOC4nLCAnd2FybicpO1xuICAgIHJldHVybiBmYWxzZTtcbiAgfVxuICBjb25zdCBjb3N0ID0gZ2V0VXBncmFkZUNvc3QocGxvdC5idWlsZGluZ1R5cGUsIHBsb3QubGV2ZWwpO1xuICBpZiAocy5jYXNoIDwgY29zdCkge1xuICAgIGNiPy5vblNmeD8uKCdlcnJvcicpO1xuICAgIGNiPy5vblRvYXN0Py4oYE5lZWQgJCR7Y29zdC50b0xvY2FsZVN0cmluZygpfSB0byB1cGdyYWRlLmAsICdiYWQnKTtcbiAgICByZXR1cm4gZmFsc2U7XG4gIH1cbiAgcy5jYXNoID0gcm91bmQyKHMuY2FzaCAtIGNvc3QpO1xuICBzLmRhaWx5RXhwZW5zZXMgPSByb3VuZDIocy5kYWlseUV4cGVuc2VzICsgY29zdCk7XG4gIHBsb3QubGV2ZWwgKz0gMTtcbiAgY2I/Lm9uU2Z4Py4oJ2J1aWxkJyk7XG4gIGNiPy5vblRvYXN0Py4oYFVwZ3JhZGVkICR7QlVJTERJTkdTW3Bsb3QuYnVpbGRpbmdUeXBlXS5zaG9ydE5hbWV9IHRvIEx2LiR7cGxvdC5sZXZlbH0hYCwgJ2dvb2QnKTtcbiAgcmV0dXJuIHRydWU7XG59XG5cbmV4cG9ydCBmdW5jdGlvbiBkZW1vbGlzaEJ1aWxkaW5nKHM6IEdhbWVTdGF0ZSwgcGxvdEluZGV4OiBudW1iZXIsIGNiPzogU2ltQ2FsbGJhY2tzKTogYm9vbGVhbiB7XG4gIGNvbnN0IHBsb3QgPSBzLnBsb3RzW3Bsb3RJbmRleF07XG4gIGlmICghcGxvdCB8fCAhcGxvdC5idWlsZGluZ1R5cGUpIHJldHVybiBmYWxzZTtcbiAgY29uc3QgZGVmID0gQlVJTERJTkdTW3Bsb3QuYnVpbGRpbmdUeXBlXTtcbiAgY29uc3QgcmVmdW5kID0gTWF0aC5yb3VuZChkZWYuYnVpbGRDb3N0ICogMC40KTtcbiAgcy5jYXNoID0gcm91bmQyKHMuY2FzaCArIHJlZnVuZCk7XG4gIHBsb3QuYnVpbGRpbmdUeXBlID0gbnVsbDtcbiAgcGxvdC5sZXZlbCA9IDA7XG4gIHBsb3QucHJvZHVjdGlvbiA9IG51bGw7XG4gIHBsb3QucmV0YWlsID0gbnVsbDtcbiAgY2I/Lm9uU2Z4Py4oJ2NsaWNrJyk7XG4gIGNiPy5vblRvYXN0Py4oYENsZWFyZWQgUGxvdCAjJHtwbG90SW5kZXggKyAxfSAoKyQke3JlZnVuZC50b0xvY2FsZVN0cmluZygpfSBzYWx2YWdlKS5gLCAnaW5mbycpO1xuICByZXR1cm4gdHJ1ZTtcbn1cblxuZXhwb3J0IGZ1bmN0aW9uIHN0YXJ0UHJvZHVjdGlvbihcbiAgczogR2FtZVN0YXRlLFxuICBwbG90SW5kZXg6IG51bWJlcixcbiAgcmVjaXBlSWQ6IHN0cmluZyxcbiAgYmF0Y2hlczogbnVtYmVyLFxuICBxdWFsaXR5OiBudW1iZXIsXG4gIGNiPzogU2ltQ2FsbGJhY2tzXG4pOiBib29sZWFuIHtcbiAgY29uc3QgcGxvdCA9IHMucGxvdHNbcGxvdEluZGV4XTtcbiAgaWYgKCFwbG90IHx8ICFwbG90LmJ1aWxkaW5nVHlwZSB8fCBwbG90LnByb2R1Y3Rpb24pIHJldHVybiBmYWxzZTtcbiAgY29uc3QgZGVmID0gQlVJTERJTkdTW3Bsb3QuYnVpbGRpbmdUeXBlXTtcbiAgY29uc3QgcmVjaXBlID0gZGVmPy5yZWNpcGVzLmZpbmQoKHIpID0+IHIuaWQgPT09IHJlY2lwZUlkKTtcbiAgaWYgKCFyZWNpcGUpIHJldHVybiBmYWxzZTtcblxuICBjb25zdCB1bmxvY2tlZFEgPSBzLnF1YWxpdHlVbmxvY2tzW3JlY2lwZS5vdXRwdXRJZF0gPz8gMDtcbiAgY29uc3QgcSA9IE1hdGgubWF4KDAsIE1hdGgubWluKHVubG9ja2VkUSwgcXVhbGl0eSkpO1xuICBjb25zdCBjb3VudCA9IE1hdGgubWF4KDEsIE1hdGgubWluKDIwLCBNYXRoLmZsb29yKGJhdGNoZXMpKSk7XG4gIGNvbnN0IHNjYWxlID0gcGxvdC5sZXZlbDtcblxuICBmb3IgKGNvbnN0IGlucCBvZiByZWNpcGUuaW5wdXRzKSB7XG4gICAgY29uc3QgbmVlZCA9IHJvdW5kMihpbnAucXR5ICogc2NhbGUgKiBjb3VudCk7XG4gICAgaWYgKGdldFN0b2NrUXR5KHMsIGlucC5pdGVtSWQsIDApIDwgbmVlZCkge1xuICAgICAgY2I/Lm9uU2Z4Py4oJ2Vycm9yJyk7XG4gICAgICBjYj8ub25Ub2FzdD8uKGBOZWVkICR7bmVlZH0gJHtSRVNPVVJDRVNbaW5wLml0ZW1JZF0/Lm5hbWUgPz8gaW5wLml0ZW1JZH0gaW4gV2FyZWhvdXNlLmAsICdiYWQnKTtcbiAgICAgIHJldHVybiBmYWxzZTtcbiAgICB9XG4gIH1cbiAgY29uc3QgdG90YWxXYWdlID0gTWF0aC5yb3VuZChyZWNpcGUud2FnZUNvc3RQZXJCYXRjaCAqIHNjYWxlICogY291bnQgKiAoMSArIHEgKiAwLjA4KSk7XG4gIGlmIChzLmNhc2ggPCB0b3RhbFdhZ2UpIHtcbiAgICBjYj8ub25TZng/LignZXJyb3InKTtcbiAgICBjYj8ub25Ub2FzdD8uKGBOZWVkICQke3RvdGFsV2FnZS50b0xvY2FsZVN0cmluZygpfSBmb3Igc2hpZnQgd2FnZXMuYCwgJ2JhZCcpO1xuICAgIHJldHVybiBmYWxzZTtcbiAgfVxuXG4gIGxldCBpbnB1dENvc3QgPSAwO1xuICBmb3IgKGNvbnN0IGlucCBvZiByZWNpcGUuaW5wdXRzKSB7XG4gICAgY29uc3QgcmVzID0gY29uc3VtZUludmVudG9yeUFueVF1YWxpdHkocywgaW5wLml0ZW1JZCwgcm91bmQyKGlucC5xdHkgKiBzY2FsZSAqIGNvdW50KSk7XG4gICAgaW5wdXRDb3N0ICs9IHJlcy5jb3N0QmFzaXM7XG4gIH1cbiAgcy5jYXNoID0gcm91bmQyKHMuY2FzaCAtIHRvdGFsV2FnZSk7XG4gIHMuZGFpbHlFeHBlbnNlcyA9IHJvdW5kMihzLmRhaWx5RXhwZW5zZXMgKyB0b3RhbFdhZ2UpO1xuXG4gIGNvbnN0IHRvdGFsVW5pdHMgPSByb3VuZDIocmVjaXBlLm91dHB1dFF0eSAqIHNjYWxlICogY291bnQpO1xuICBwbG90LnByb2R1Y3Rpb24gPSB7XG4gICAgcmVjaXBlSWQ6IHJlY2lwZS5pZCxcbiAgICBvdXRwdXRJZDogcmVjaXBlLm91dHB1dElkLFxuICAgIHF1YWxpdHk6IHEsXG4gICAgYmF0Y2hlc1RvdGFsOiBjb3VudCxcbiAgICBiYXRjaGVzRG9uZTogMCxcbiAgICBob3Vyc0VsYXBzZWQ6IDAsXG4gICAgaG91cnNQZXJCYXRjaDogcmVjaXBlLmhvdXJzUGVyQmF0Y2gsXG4gICAgdW5pdENvc3RFc3RpbWF0ZTogcm91bmQyKChpbnB1dENvc3QgKyB0b3RhbFdhZ2UpIC8gTWF0aC5tYXgoMC4wMSwgdG90YWxVbml0cykpLFxuICB9O1xuXG4gIGNiPy5vblNmeD8uKCdjbGljaycpO1xuICBjYj8ub25Ub2FzdD8uKFxuICAgIGBRdWV1ZWQgJHt0b3RhbFVuaXRzfSAke1JFU09VUkNFU1tyZWNpcGUub3V0cHV0SWRdLm5hbWV9IChRJHtxfSkgb24gUGxvdCAjJHtwbG90SW5kZXggKyAxfS5gLFxuICAgICdpbmZvJ1xuICApO1xuICBjaGVja09uYm9hcmRpbmcocywgJ3N0YXJ0ZWRQcm9kdWN0aW9uJywgY2IpO1xuICByZXR1cm4gdHJ1ZTtcbn1cblxuZXhwb3J0IGZ1bmN0aW9uIHN0YXJ0UmV0YWlsKFxuICBzOiBHYW1lU3RhdGUsXG4gIHBsb3RJbmRleDogbnVtYmVyLFxuICBpdGVtSWQ6IFJlc291cmNlSWQsXG4gIHF1YWxpdHk6IG51bWJlcixcbiAgcXR5OiBudW1iZXIsXG4gIHVuaXRQcmljZTogbnVtYmVyLFxuICBjYj86IFNpbUNhbGxiYWNrc1xuKTogYm9vbGVhbiB7XG4gIGNvbnN0IHBsb3QgPSBzLnBsb3RzW3Bsb3RJbmRleF07XG4gIGlmICghcGxvdCB8fCAhcGxvdC5idWlsZGluZ1R5cGUgfHwgcGxvdC5yZXRhaWwpIHJldHVybiBmYWxzZTtcbiAgY29uc3QgZGVmID0gQlVJTERJTkdTW3Bsb3QuYnVpbGRpbmdUeXBlXTtcbiAgaWYgKCFkZWY/LmlzUmV0YWlsKSByZXR1cm4gZmFsc2U7XG4gIGlmIChkZWYuc2VsbHNJdGVtcyAmJiAhZGVmLnNlbGxzSXRlbXMuaW5jbHVkZXMoaXRlbUlkKSkgcmV0dXJuIGZhbHNlO1xuICBpZiAoIVJFU09VUkNFU1tpdGVtSWRdPy5yZXRhaWxFbGlnaWJsZSkgcmV0dXJuIGZhbHNlO1xuXG4gIGNvbnN0IGNvdW50ID0gTWF0aC5tYXgoMSwgTWF0aC5mbG9vcihxdHkpKTtcbiAgY29uc3QgcHJpY2UgPSBNYXRoLm1heCgwLjEsIHJvdW5kMih1bml0UHJpY2UpKTtcbiAgY29uc3QgcmVzID0gY29uc3VtZUludmVudG9yeUV4YWN0KHMsIGl0ZW1JZCwgcXVhbGl0eSwgY291bnQpO1xuICBpZiAoIXJlcy5vaykge1xuICAgIGNiPy5vblNmeD8uKCdlcnJvcicpO1xuICAgIGNiPy5vblRvYXN0Py4oYE5vdCBlbm91Z2ggJHtSRVNPVVJDRVNbaXRlbUlkXS5uYW1lfSAoUSR7cXVhbGl0eX0pIGluIFdhcmVob3VzZS5gLCAnYmFkJyk7XG4gICAgcmV0dXJuIGZhbHNlO1xuICB9XG4gIHBsb3QucmV0YWlsID0ge1xuICAgIGl0ZW1JZCxcbiAgICBxdWFsaXR5LFxuICAgIHF0eVJlbWFpbmluZzogY291bnQsXG4gICAgcXR5U29sZDogMCxcbiAgICB1bml0UHJpY2U6IHByaWNlLFxuICAgIHByb2dyZXNzOiAwLFxuICB9O1xuICBjYj8ub25TZng/LignY2xpY2snKTtcbiAgY2I/Lm9uVG9hc3Q/LihcbiAgICBgU3RvY2tlZCAke2NvdW50fSAke1JFU09VUkNFU1tpdGVtSWRdLm5hbWV9IChRJHtxdWFsaXR5fSkgYXQgJCR7cHJpY2UudG9GaXhlZCgyKX0gaW4gJHtkZWYubmFtZX0uYCxcbiAgICAnaW5mbydcbiAgKTtcbiAgY2hlY2tPbmJvYXJkaW5nKHMsICdzdGFydGVkUmV0YWlsJywgY2IpO1xuICByZXR1cm4gdHJ1ZTtcbn1cblxuZXhwb3J0IGZ1bmN0aW9uIGNhbmNlbFJldGFpbChzOiBHYW1lU3RhdGUsIHBsb3RJbmRleDogbnVtYmVyLCBjYj86IFNpbUNhbGxiYWNrcyk6IHZvaWQge1xuICBjb25zdCBwbG90ID0gcy5wbG90c1twbG90SW5kZXhdO1xuICBpZiAoIXBsb3QgfHwgIXBsb3QucmV0YWlsKSByZXR1cm47XG4gIGNvbnN0IHIgPSBwbG90LnJldGFpbDtcbiAgaWYgKHIucXR5UmVtYWluaW5nID4gMCkge1xuICAgIGFkZEludmVudG9yeShzLCByLml0ZW1JZCwgci5xdWFsaXR5LCByLnF0eVJlbWFpbmluZywgZ2V0U3BvdFByaWNlKHMsIHIuaXRlbUlkLCByLnF1YWxpdHkpICogMC44KTtcbiAgfVxuICBwbG90LnJldGFpbCA9IG51bGw7XG4gIGNiPy5vblNmeD8uKCdjbGljaycpO1xuICBjYj8ub25Ub2FzdD8uKCdSZXR1cm5lZCB1bnNvbGQgc2hlbGYgc3RvY2sgdG8gV2FyZWhvdXNlLicsICdpbmZvJyk7XG59XG5cbmV4cG9ydCBmdW5jdGlvbiBlc3RpbWF0ZVJldGFpbFVuaXRzUGVySG91cihcbiAgczogR2FtZVN0YXRlLFxuICBwbG90TGV2ZWw6IG51bWJlcixcbiAgaXRlbUlkOiBSZXNvdXJjZUlkLFxuICBxdWFsaXR5OiBudW1iZXIsXG4gIHVuaXRQcmljZTogbnVtYmVyXG4pOiBudW1iZXIge1xuICBjb25zdCBkZWYgPSBSRVNPVVJDRVNbaXRlbUlkXTtcbiAgY29uc3QgZmFpclByaWNlID0gZ2V0U3BvdFByaWNlKHMsIGl0ZW1JZCwgcXVhbGl0eSkgKiAxLjE4ICogZ2V0UmV0YWlsTWFyZ2luQm9udXMocyk7XG4gIGNvbnN0IHJhdGlvID0gdW5pdFByaWNlIC8gTWF0aC5tYXgoMC4xLCBmYWlyUHJpY2UpO1xuICBjb25zdCBwcmljZUZhY3RvciA9XG4gICAgcmF0aW8gPD0gMSA/IE1hdGgucG93KDEgLyBNYXRoLm1heCgwLjUsIHJhdGlvKSwgMS4zNSkgOiBNYXRoLnBvdygxIC8gcmF0aW8sIDIuOCk7XG4gIGNvbnN0IGxldmVsTXVsdCA9IDEgKyAocGxvdExldmVsIC0gMSkgKiAwLjY1O1xuICBjb25zdCBxRGVtYW5kQm9udXMgPSAxICsgcXVhbGl0eSAqIDAuMTtcbiAgcmV0dXJuIHJvdW5kMihcbiAgICBNYXRoLm1heChcbiAgICAgIDAuMixcbiAgICAgIChkZWY/LnJldGFpbEJhc2VEZW1hbmRQZXJIciA/PyA4KSAqIHByaWNlRmFjdG9yICogbGV2ZWxNdWx0ICogcURlbWFuZEJvbnVzICogZ2V0UmV0YWlsU3BlZWRNdWx0KHMpXG4gICAgKVxuICApO1xufVxuXG4vLyAtLS0tLS0tLS0tIFNwb3QgTWFya2V0IFRyYWRpbmcgLS0tLS0tLS0tLVxuXG5leHBvcnQgZnVuY3Rpb24gbWFya2V0QnV5KFxuICBzOiBHYW1lU3RhdGUsXG4gIGl0ZW1JZDogUmVzb3VyY2VJZCxcbiAgcXVhbGl0eTogbnVtYmVyLFxuICBxdHk6IG51bWJlcixcbiAgY2I/OiBTaW1DYWxsYmFja3Ncbik6IGJvb2xlYW4ge1xuICBjb25zdCBjb3VudCA9IE1hdGgubWF4KDEsIE1hdGguZmxvb3IocXR5KSk7XG4gIGNvbnN0IHVuaXRQcmljZSA9IGdldFNwb3RQcmljZShzLCBpdGVtSWQsIHF1YWxpdHkpO1xuICBjb25zdCBmZWVSYXRlID0gZ2V0TWFya2V0RmVlUmF0ZShzKTtcbiAgY29uc3QgdG90YWxDb3N0ID0gcm91bmQyKHVuaXRQcmljZSAqIGNvdW50ICogKDEgKyBmZWVSYXRlKSk7XG4gIGlmIChzLmNhc2ggPCB0b3RhbENvc3QpIHtcbiAgICBjYj8ub25TZng/LignZXJyb3InKTtcbiAgICBjYj8ub25Ub2FzdD8uKGBOZWVkICQke3RvdGFsQ29zdC50b0xvY2FsZVN0cmluZygpfSBmb3IgbWFya2V0IHB1cmNoYXNlLmAsICdiYWQnKTtcbiAgICByZXR1cm4gZmFsc2U7XG4gIH1cbiAgcy5jYXNoID0gcm91bmQyKHMuY2FzaCAtIHRvdGFsQ29zdCk7XG4gIHMuZGFpbHlFeHBlbnNlcyA9IHJvdW5kMihzLmRhaWx5RXhwZW5zZXMgKyB0b3RhbENvc3QpO1xuICBhZGRJbnZlbnRvcnkocywgaXRlbUlkLCBxdWFsaXR5LCBjb3VudCwgdW5pdFByaWNlICogKDEgKyBmZWVSYXRlKSk7XG5cbiAgY29uc3QgZW50cnkgPSBzLm1hcmtldFtpdGVtSWRdO1xuICBpZiAoZW50cnkpIHtcbiAgICBlbnRyeS52b2x1bWUyNGggKz0gY291bnQ7XG4gICAgZW50cnkucHJpY2UgPSByb3VuZDIoXG4gICAgICBNYXRoLm1pbihSRVNPVVJDRVNbaXRlbUlkXS5iYXNlUHJpY2UgKiAxLjY1LCBlbnRyeS5wcmljZSAqICgxICsgTWF0aC5taW4oMC4wMjUsIGNvdW50IC8gMTgwMDApKSlcbiAgICApO1xuICB9XG5cbiAgY2I/Lm9uU2Z4Py4oJ2Nhc2gnKTtcbiAgY2I/Lm9uVG9hc3Q/LihgQm91Z2h0ICR7Y291bnR9ICR7UkVTT1VSQ0VTW2l0ZW1JZF0ubmFtZX0gKFEke3F1YWxpdHl9KSBmb3IgJCR7dG90YWxDb3N0LnRvTG9jYWxlU3RyaW5nKCl9LmAsICdnb29kJyk7XG4gIGNoZWNrT25ib2FyZGluZyhzLCAndHJhZGVkU3BvdCcsIGNiKTtcbiAgcmV0dXJuIHRydWU7XG59XG5cbmV4cG9ydCBmdW5jdGlvbiBtYXJrZXRTZWxsKFxuICBzOiBHYW1lU3RhdGUsXG4gIGl0ZW1JZDogUmVzb3VyY2VJZCxcbiAgcXVhbGl0eTogbnVtYmVyLFxuICBxdHk6IG51bWJlcixcbiAgY2I/OiBTaW1DYWxsYmFja3Ncbik6IGJvb2xlYW4ge1xuICBjb25zdCBjb3VudCA9IE1hdGgubWF4KDEsIE1hdGguZmxvb3IocXR5KSk7XG4gIGNvbnN0IHJlcyA9IGNvbnN1bWVJbnZlbnRvcnlFeGFjdChzLCBpdGVtSWQsIHF1YWxpdHksIGNvdW50KTtcbiAgaWYgKCFyZXMub2spIHtcbiAgICBjYj8ub25TZng/LignZXJyb3InKTtcbiAgICBjYj8ub25Ub2FzdD8uKGBJbnN1ZmZpY2llbnQgJHtSRVNPVVJDRVNbaXRlbUlkXS5uYW1lfSAoUSR7cXVhbGl0eX0pIHRvIHNlbGwuYCwgJ2JhZCcpO1xuICAgIHJldHVybiBmYWxzZTtcbiAgfVxuICBjb25zdCB1bml0UHJpY2UgPSBnZXRTcG90UHJpY2UocywgaXRlbUlkLCBxdWFsaXR5KTtcbiAgY29uc3QgZmVlUmF0ZSA9IGdldE1hcmtldEZlZVJhdGUocyk7XG4gIGNvbnN0IHByb2NlZWRzID0gcm91bmQyKHVuaXRQcmljZSAqIGNvdW50ICogKDEgLSBmZWVSYXRlKSk7XG4gIHMuY2FzaCA9IHJvdW5kMihzLmNhc2ggKyBwcm9jZWVkcyk7XG4gIHMuZGFpbHlSZXZlbnVlID0gcm91bmQyKHMuZGFpbHlSZXZlbnVlICsgcHJvY2VlZHMpO1xuICBzLmxpZmV0aW1lUmV2ZW51ZSA9IHJvdW5kMihzLmxpZmV0aW1lUmV2ZW51ZSArIHByb2NlZWRzKTtcbiAgcy5saWZldGltZVByb2ZpdCA9IHJvdW5kMihzLmxpZmV0aW1lUHJvZml0ICsgKHByb2NlZWRzIC0gcmVzLmNvc3RCYXNpcykpO1xuXG4gIGNvbnN0IGVudHJ5ID0gcy5tYXJrZXRbaXRlbUlkXTtcbiAgaWYgKGVudHJ5KSB7XG4gICAgZW50cnkudm9sdW1lMjRoICs9IGNvdW50O1xuICAgIGVudHJ5LnByaWNlID0gcm91bmQyKFxuICAgICAgTWF0aC5tYXgoUkVTT1VSQ0VTW2l0ZW1JZF0uYmFzZVByaWNlICogMC41NSwgZW50cnkucHJpY2UgKiAoMSAtIE1hdGgubWluKDAuMDI1LCBjb3VudCAvIDE4MDAwKSkpXG4gICAgKTtcbiAgfVxuXG4gIGNiPy5vblNmeD8uKCdjYXNoJyk7XG4gIGNiPy5vblRvYXN0Py4oYFNvbGQgJHtjb3VudH0gJHtSRVNPVVJDRVNbaXRlbUlkXS5uYW1lfSAoUSR7cXVhbGl0eX0pIGZvciAkJHtwcm9jZWVkcy50b0xvY2FsZVN0cmluZygpfS5gLCAnZ29vZCcpO1xuICBjaGVja09uYm9hcmRpbmcocywgJ3RyYWRlZFNwb3QnLCBjYik7XG4gIHJldHVybiB0cnVlO1xufVxuXG4vLyAtLS0tLS0tLS0tIEIyQiBDb250cmFjdHMgLS0tLS0tLS0tLVxuXG5leHBvcnQgZnVuY3Rpb24gZXN0aW1hdGVDb250cmFjdEFjY2VwdGFuY2UoXG4gIHM6IEdhbWVTdGF0ZSxcbiAgcGFydG5lcklkOiBzdHJpbmcsXG4gIGRpcmVjdGlvbjogQ29udHJhY3REaXJlY3Rpb24sXG4gIGl0ZW1JZDogUmVzb3VyY2VJZCxcbiAgcXVhbGl0eTogbnVtYmVyLFxuICB1bml0UHJpY2U6IG51bWJlclxuKTogbnVtYmVyIHtcbiAgY29uc3QgcGFydG5lciA9IFBBUlRORVJTLmZpbmQoKHApID0+IHAuaWQgPT09IHBhcnRuZXJJZCkgPz8gUEFSVE5FUlNbMF07XG4gIGNvbnN0IHNwb3QgPSBnZXRTcG90UHJpY2UocywgaXRlbUlkLCBxdWFsaXR5KTtcbiAgY29uc3QgcHJlZmVycmVkQm9udXMgPSBwYXJ0bmVyLnByZWZlcnJlZEl0ZW1zLmluY2x1ZGVzKGl0ZW1JZCkgPyBwYXJ0bmVyLnByaWNlQmlhcyA6IDEuMDtcbiAgaWYgKGRpcmVjdGlvbiA9PT0gJ2J1eV9mcm9tX3BsYXllcicpIHtcbiAgICBjb25zdCByYXRpbyA9IHVuaXRQcmljZSAvIChzcG90ICogcHJlZmVycmVkQm9udXMpO1xuICAgIGlmIChyYXRpbyA8PSAwLjk2KSByZXR1cm4gOTg7XG4gICAgaWYgKHJhdGlvIDw9IDEuMDIpIHJldHVybiA4NTtcbiAgICBpZiAocmF0aW8gPD0gMS4wOCkgcmV0dXJuIDU4O1xuICAgIGlmIChyYXRpbyA8PSAxLjE1KSByZXR1cm4gMjQ7XG4gICAgcmV0dXJuIDU7XG4gIH0gZWxzZSB7XG4gICAgY29uc3QgcmF0aW8gPSB1bml0UHJpY2UgLyAoc3BvdCAvIHByZWZlcnJlZEJvbnVzKTtcbiAgICBpZiAocmF0aW8gPj0gMS4wNCkgcmV0dXJuIDk4O1xuICAgIGlmIChyYXRpbyA+PSAwLjk4KSByZXR1cm4gODI7XG4gICAgaWYgKHJhdGlvID49IDAuOTIpIHJldHVybiA1MjtcbiAgICBpZiAocmF0aW8gPj0gMC44NSkgcmV0dXJuIDIwO1xuICAgIHJldHVybiA1O1xuICB9XG59XG5cbmV4cG9ydCBmdW5jdGlvbiBhY2NlcHRJbmNvbWluZ0NvbnRyYWN0KHM6IEdhbWVTdGF0ZSwgY29udHJhY3RJZDogc3RyaW5nLCBjYj86IFNpbUNhbGxiYWNrcyk6IGJvb2xlYW4ge1xuICBjb25zdCBpZHggPSBzLmNvbnRyYWN0cy5maW5kSW5kZXgoKGMpID0+IGMuaWQgPT09IGNvbnRyYWN0SWQgJiYgYy5zdGF0dXMgPT09ICdpbmNvbWluZycpO1xuICBpZiAoaWR4IDwgMCkgcmV0dXJuIGZhbHNlO1xuICBjb25zdCBjID0gcy5jb250cmFjdHNbaWR4XTtcbiAgY29uc3QgdG90YWwgPSByb3VuZDIoYy5xdHkgKiBjLnVuaXRQcmljZSk7XG5cbiAgaWYgKGMuZGlyZWN0aW9uID09PSAnYnV5X2Zyb21fcGxheWVyJykge1xuICAgIGNvbnN0IHJlcyA9IGNvbnN1bWVJbnZlbnRvcnlFeGFjdChzLCBjLml0ZW1JZCwgYy5xdWFsaXR5LCBjLnF0eSk7XG4gICAgaWYgKCFyZXMub2spIHtcbiAgICAgIGNiPy5vblNmeD8uKCdlcnJvcicpO1xuICAgICAgY2I/Lm9uVG9hc3Q/LihcbiAgICAgICAgYE5lZWQgJHtjLnF0eX0gJHtSRVNPVVJDRVNbYy5pdGVtSWRdLm5hbWV9IChRJHtjLnF1YWxpdHl9KSBpbiBXYXJlaG91c2UgdG8gZnVsZmlsbCAke2MuaWR9LmAsXG4gICAgICAgICdiYWQnXG4gICAgICApO1xuICAgICAgcmV0dXJuIGZhbHNlO1xuICAgIH1cbiAgICBzLmNhc2ggPSByb3VuZDIocy5jYXNoICsgdG90YWwpO1xuICAgIHMuZGFpbHlSZXZlbnVlID0gcm91bmQyKHMuZGFpbHlSZXZlbnVlICsgdG90YWwpO1xuICAgIHMubGlmZXRpbWVSZXZlbnVlID0gcm91bmQyKHMubGlmZXRpbWVSZXZlbnVlICsgdG90YWwpO1xuICAgIHMubGlmZXRpbWVQcm9maXQgPSByb3VuZDIocy5saWZldGltZVByb2ZpdCArICh0b3RhbCAtIHJlcy5jb3N0QmFzaXMpKTtcbiAgICBjYj8ub25Ub2FzdD8uKGBGdWxmaWxsZWQgQjJCICR7Yy5pZH06ICskJHt0b3RhbC50b0xvY2FsZVN0cmluZygpfSAoMCUgZmVlKSFgLCAnZ29vZCcpO1xuICB9IGVsc2Uge1xuICAgIGlmIChzLmNhc2ggPCB0b3RhbCkge1xuICAgICAgY2I/Lm9uU2Z4Py4oJ2Vycm9yJyk7XG4gICAgICBjYj8ub25Ub2FzdD8uKGBOZWVkICQke3RvdGFsLnRvTG9jYWxlU3RyaW5nKCl9IHRvIGFjY2VwdCAke2MuaWR9LmAsICdiYWQnKTtcbiAgICAgIHJldHVybiBmYWxzZTtcbiAgICB9XG4gICAgcy5jYXNoID0gcm91bmQyKHMuY2FzaCAtIHRvdGFsKTtcbiAgICBzLmRhaWx5RXhwZW5zZXMgPSByb3VuZDIocy5kYWlseUV4cGVuc2VzICsgdG90YWwpO1xuICAgIGFkZEludmVudG9yeShzLCBjLml0ZW1JZCwgYy5xdWFsaXR5LCBjLnF0eSwgYy51bml0UHJpY2UpO1xuICAgIGNiPy5vblRvYXN0Py4oYFB1cmNoYXNlZCAke2MucXR5fSAke1JFU09VUkNFU1tjLml0ZW1JZF0ubmFtZX0gdmlhIEIyQiAke2MuaWR9IWAsICdnb29kJyk7XG4gIH1cblxuICBjLnN0YXR1cyA9ICdjb21wbGV0ZWQnO1xuICBzLmNvbnRyYWN0cy5zcGxpY2UoaWR4LCAxKTtcbiAgcy5jb250cmFjdEhpc3RvcnkudW5zaGlmdChjKTtcbiAgaWYgKHMuY29udHJhY3RIaXN0b3J5Lmxlbmd0aCA+IDI1KSBzLmNvbnRyYWN0SGlzdG9yeS5wb3AoKTtcblxuICBjYj8ub25TZng/LignY29udHJhY3QnKTtcbiAgY2hlY2tPbmJvYXJkaW5nKHMsICdzaWduZWRDb250cmFjdCcsIGNiKTtcbiAgcmV0dXJuIHRydWU7XG59XG5cbmV4cG9ydCBmdW5jdGlvbiBkZWNsaW5lQ29udHJhY3QoczogR2FtZVN0YXRlLCBjb250cmFjdElkOiBzdHJpbmcsIGNiPzogU2ltQ2FsbGJhY2tzKTogdm9pZCB7XG4gIGNvbnN0IGlkeCA9IHMuY29udHJhY3RzLmZpbmRJbmRleCgoYykgPT4gYy5pZCA9PT0gY29udHJhY3RJZCk7XG4gIGlmIChpZHggPCAwKSByZXR1cm47XG4gIGNvbnN0IGMgPSBzLmNvbnRyYWN0c1tpZHhdO1xuICBjLnN0YXR1cyA9ICdkZWNsaW5lZCc7XG4gIHMuY29udHJhY3RzLnNwbGljZShpZHgsIDEpO1xuICBzLmNvbnRyYWN0SGlzdG9yeS51bnNoaWZ0KGMpO1xuICBpZiAocy5jb250cmFjdEhpc3RvcnkubGVuZ3RoID4gMjUpIHMuY29udHJhY3RIaXN0b3J5LnBvcCgpO1xuICBjYj8ub25TZng/LignY2xpY2snKTtcbn1cblxuZXhwb3J0IGZ1bmN0aW9uIHNlbmRPdXRnb2luZ0NvbnRyYWN0KFxuICBzOiBHYW1lU3RhdGUsXG4gIHBhcnRuZXJJZDogc3RyaW5nLFxuICBkaXJlY3Rpb246IENvbnRyYWN0RGlyZWN0aW9uLFxuICBpdGVtSWQ6IFJlc291cmNlSWQsXG4gIHF1YWxpdHk6IG51bWJlcixcbiAgcXR5OiBudW1iZXIsXG4gIHVuaXRQcmljZTogbnVtYmVyLFxuICBjYj86IFNpbUNhbGxiYWNrc1xuKTogYm9vbGVhbiB7XG4gIGNvbnN0IGNvdW50ID0gTWF0aC5tYXgoMSwgTWF0aC5mbG9vcihxdHkpKTtcbiAgY29uc3QgcHJpY2UgPSBNYXRoLm1heCgwLjA1LCByb3VuZDIodW5pdFByaWNlKSk7XG4gIGlmIChkaXJlY3Rpb24gPT09ICdidXlfZnJvbV9wbGF5ZXInICYmIGdldExvdFF0eShzLCBpdGVtSWQsIHF1YWxpdHkpIDwgY291bnQpIHtcbiAgICBjYj8ub25TZng/LignZXJyb3InKTtcbiAgICBjYj8ub25Ub2FzdD8uKGBOb3QgZW5vdWdoICR7UkVTT1VSQ0VTW2l0ZW1JZF0ubmFtZX0gKFEke3F1YWxpdHl9KSBpbiBXYXJlaG91c2UuYCwgJ2JhZCcpO1xuICAgIHJldHVybiBmYWxzZTtcbiAgfVxuICBpZiAoZGlyZWN0aW9uID09PSAnc2VsbF90b19wbGF5ZXInICYmIHMuY2FzaCA8IGNvdW50ICogcHJpY2UpIHtcbiAgICBjYj8ub25TZng/LignZXJyb3InKTtcbiAgICBjYj8ub25Ub2FzdD8uKGBJbnN1ZmZpY2llbnQgY2FzaCBmb3Igb3V0Z29pbmcgYnV5IG9mZmVyICgkJHtyb3VuZDIoY291bnQgKiBwcmljZSkudG9Mb2NhbGVTdHJpbmcoKX0pLmAsICdiYWQnKTtcbiAgICByZXR1cm4gZmFsc2U7XG4gIH1cblxuICBjb25zdCBpZCA9IGBDVFItJHtzLm5leHRDb250cmFjdFNlcSsrfWA7XG4gIGNvbnN0IG9mZmVyOiBCMkJDb250cmFjdCA9IHtcbiAgICBpZCxcbiAgICBwYXJ0bmVySWQsXG4gICAgZGlyZWN0aW9uLFxuICAgIGl0ZW1JZCxcbiAgICBxdWFsaXR5LFxuICAgIHF0eTogY291bnQsXG4gICAgdW5pdFByaWNlOiBwcmljZSxcbiAgICBzdGF0dXM6ICdwZW5kaW5nX291dGdvaW5nJyxcbiAgICBjcmVhdGVkRGF5OiBzLmRheSxcbiAgICBleHBpcmVzSW5Ib3VyczogMixcbiAgICBpc091dGdvaW5nOiB0cnVlLFxuICB9O1xuICBzLmNvbnRyYWN0cy51bnNoaWZ0KG9mZmVyKTtcbiAgY2I/Lm9uU2Z4Py4oJ2NsaWNrJyk7XG4gIGNiPy5vblRvYXN0Py4oYFNlbnQgQjJCIG9mZmVyICR7aWR9IHRvIHBhcnRuZXIuIEF3YWl0aW5nIHJlc3BvbnNlLi4uYCwgJ2luZm8nKTtcbiAgcmV0dXJuIHRydWU7XG59XG5cbmZ1bmN0aW9uIHNwYXduSW5jb21pbmdDb250cmFjdChzOiBHYW1lU3RhdGUpOiB2b2lkIHtcbiAgY29uc3QgaW5jb21pbmdDb3VudCA9IHMuY29udHJhY3RzLmZpbHRlcigoYykgPT4gYy5zdGF0dXMgPT09ICdpbmNvbWluZycpLmxlbmd0aDtcbiAgaWYgKGluY29taW5nQ291bnQgPj0gNikgcmV0dXJuO1xuICBjb25zdCBwYXJ0bmVyID0gUEFSVE5FUlNbTWF0aC5mbG9vcihNYXRoLnJhbmRvbSgpICogUEFSVE5FUlMubGVuZ3RoKV07XG4gIGNvbnN0IHZhbGlkSXRlbXMgPSBwYXJ0bmVyLnByZWZlcnJlZEl0ZW1zLmZpbHRlcigoaWQpID0+IEJvb2xlYW4oUkVTT1VSQ0VTW2lkXSkpO1xuICBpZiAodmFsaWRJdGVtcy5sZW5ndGggPT09IDApIHJldHVybjtcbiAgY29uc3QgaXRlbUlkID0gdmFsaWRJdGVtc1tNYXRoLmZsb29yKE1hdGgucmFuZG9tKCkgKiB2YWxpZEl0ZW1zLmxlbmd0aCldO1xuICBjb25zdCBkaXJlY3Rpb246IENvbnRyYWN0RGlyZWN0aW9uID0gTWF0aC5yYW5kb20oKSA8IDAuNjIgPyAnYnV5X2Zyb21fcGxheWVyJyA6ICdzZWxsX3RvX3BsYXllcic7XG4gIGNvbnN0IG1heFEgPSBzLnF1YWxpdHlVbmxvY2tzW2l0ZW1JZF0gPz8gMDtcbiAgY29uc3QgcXVhbGl0eSA9IGRpcmVjdGlvbiA9PT0gJ2J1eV9mcm9tX3BsYXllcicgPyBNYXRoLm1pbihtYXhRLCBNYXRoLmZsb29yKE1hdGgucmFuZG9tKCkgKiAobWF4USArIDEpKSkgOiAwO1xuICBjb25zdCBzcG90ID0gZ2V0U3BvdFByaWNlKHMsIGl0ZW1JZCwgcXVhbGl0eSk7XG4gIGNvbnN0IHByaWNlRmFjdG9yID1cbiAgICBkaXJlY3Rpb24gPT09ICdidXlfZnJvbV9wbGF5ZXInXG4gICAgICA/IDEuMDMgKyBNYXRoLnJhbmRvbSgpICogMC4wOFxuICAgICAgOiAwLjg2ICsgTWF0aC5yYW5kb20oKSAqIDAuMDg7XG4gIGNvbnN0IHF0eSA9IE1hdGgubWF4KDEsIE1hdGgucm91bmQoKDIwICsgTWF0aC5yYW5kb20oKSAqIDYwKSAqICgxMiAvIE1hdGgubWF4KDIsIE1hdGguc3FydChzcG90KSkpKSk7XG4gIGNvbnN0IGNvbnRyYWN0OiBCMkJDb250cmFjdCA9IHtcbiAgICBpZDogYENUUi0ke3MubmV4dENvbnRyYWN0U2VxKyt9YCxcbiAgICBwYXJ0bmVySWQ6IHBhcnRuZXIuaWQsXG4gICAgZGlyZWN0aW9uLFxuICAgIGl0ZW1JZCxcbiAgICBxdWFsaXR5LFxuICAgIHF0eSxcbiAgICB1bml0UHJpY2U6IHJvdW5kMihzcG90ICogcHJpY2VGYWN0b3IpLFxuICAgIHN0YXR1czogJ2luY29taW5nJyxcbiAgICBjcmVhdGVkRGF5OiBzLmRheSxcbiAgICBleHBpcmVzSW5Ib3VyczogMjQgKyBNYXRoLmZsb29yKE1hdGgucmFuZG9tKCkgKiAyNCksXG4gICAgaXNPdXRnb2luZzogZmFsc2UsXG4gIH07XG4gIHMuY29udHJhY3RzLnB1c2goY29udHJhY3QpO1xufVxuXG4vLyAtLS0tLS0tLS0tIFImRCAmIFF1YWxpdHkgLS0tLS0tLS0tLVxuXG5leHBvcnQgZnVuY3Rpb24gc3RhcnRRdWFsaXR5UmVzZWFyY2goXG4gIHM6IEdhbWVTdGF0ZSxcbiAgaXRlbUlkOiBSZXNvdXJjZUlkLFxuICBjYj86IFNpbUNhbGxiYWNrc1xuKTogYm9vbGVhbiB7XG4gIGlmIChzLmFjdGl2ZVJlc2VhcmNoKSB7XG4gICAgY2I/Lm9uU2Z4Py4oJ2Vycm9yJyk7XG4gICAgY2I/Lm9uVG9hc3Q/LignQW5vdGhlciBSJkQgcHJvamVjdCBpcyBhbHJlYWR5IGluIHByb2dyZXNzLicsICd3YXJuJyk7XG4gICAgcmV0dXJuIGZhbHNlO1xuICB9XG4gIGNvbnN0IGN1cnJlbnRRID0gcy5xdWFsaXR5VW5sb2Nrc1tpdGVtSWRdID8/IDA7XG4gIGlmIChjdXJyZW50USA+PSA1KSB7XG4gICAgY2I/Lm9uVG9hc3Q/LihgJHtSRVNPVVJDRVNbaXRlbUlkXS5uYW1lfSBpcyBhbHJlYWR5IGF0IG1heGltdW0gUTUuYCwgJ2luZm8nKTtcbiAgICByZXR1cm4gZmFsc2U7XG4gIH1cbiAgY29uc3QgdGFyZ2V0USA9IGN1cnJlbnRRICsgMTtcbiAgY29uc3QgYmFzZSA9IHJlc2VhcmNoQ29zdEZvclF1YWxpdHkodGFyZ2V0USk7XG4gIGNvbnN0IGNvc3RNdWx0ID0gZ2V0UmRDb3N0TXVsdChzKTtcbiAgY29uc3QgY2FzaENvc3QgPSBNYXRoLnJvdW5kKGJhc2UuY2FzaCAqIGNvc3RNdWx0KTtcbiAgY29uc3QgcnBDb3N0ID0gTWF0aC5tYXgoMSwgTWF0aC5yb3VuZChiYXNlLnJlc2VhcmNoUHRzICogY29zdE11bHQpKTtcbiAgY29uc3QgcnBPd25lZCA9IGdldFRvdGFsUmVzZWFyY2hQb2ludHMocyk7XG5cbiAgbGV0IGV4dHJhQ2FzaEZvclJwID0gMDtcbiAgbGV0IHJwVG9Db25zdW1lID0gcnBDb3N0O1xuICBpZiAocnBPd25lZCA8IHJwQ29zdCkge1xuICAgIGNvbnN0IG1pc3NpbmcgPSBycENvc3QgLSBycE93bmVkO1xuICAgIHJwVG9Db25zdW1lID0gcnBPd25lZDtcbiAgICBleHRyYUNhc2hGb3JScCA9IE1hdGgucm91bmQobWlzc2luZyAqIGdldFNwb3RQcmljZShzLCAncmVzZWFyY2gnLCAwKSAqIDEuMDUpO1xuICB9XG4gIGNvbnN0IHRvdGFsQ2FzaCA9IGNhc2hDb3N0ICsgZXh0cmFDYXNoRm9yUnA7XG5cbiAgaWYgKHMuY2FzaCA8IHRvdGFsQ2FzaCkge1xuICAgIGNiPy5vblNmeD8uKCdlcnJvcicpO1xuICAgIGNiPy5vblRvYXN0Py4oYE5lZWQgJCR7dG90YWxDYXNoLnRvTG9jYWxlU3RyaW5nKCl9IChvciBidWlsZCBhIFJlc2VhcmNoIExhYiBmb3IgUmVzZWFyY2ggUG9pbnRzKS5gLCAnYmFkJyk7XG4gICAgcmV0dXJuIGZhbHNlO1xuICB9XG5cbiAgaWYgKHJwVG9Db25zdW1lID4gMCkge1xuICAgIGNvbnN1bWVBbnlSZXNlYXJjaFBvaW50cyhzLCBycFRvQ29uc3VtZSk7XG4gIH1cbiAgcy5jYXNoID0gcm91bmQyKHMuY2FzaCAtIHRvdGFsQ2FzaCk7XG4gIHMuZGFpbHlFeHBlbnNlcyA9IHJvdW5kMihzLmRhaWx5RXhwZW5zZXMgKyB0b3RhbENhc2gpO1xuICBzLmFjdGl2ZVJlc2VhcmNoID0ge1xuICAgIGl0ZW1JZCxcbiAgICB0YXJnZXRRdWFsaXR5OiB0YXJnZXRRLFxuICAgIGhvdXJzVG90YWw6IGJhc2UuaG91cnMsXG4gICAgaG91cnNFbGFwc2VkOiAwLFxuICB9O1xuICBjYj8ub25TZng/LigncmVzZWFyY2gnKTtcbiAgY2I/Lm9uVG9hc3Q/LihgU3RhcnRlZCBRJHt0YXJnZXRRfSBSJkQgZm9yICR7UkVTT1VSQ0VTW2l0ZW1JZF0ubmFtZX0uYCwgJ2luZm8nKTtcbiAgcmV0dXJuIHRydWU7XG59XG5cbi8vIC0tLS0tLS0tLS0gRXhlY3V0aXZlcyAtLS0tLS0tLS0tXG5cbmV4cG9ydCBmdW5jdGlvbiBoaXJlRXhlY3V0aXZlKHM6IEdhbWVTdGF0ZSwgY2FuZGlkYXRlSWQ6IHN0cmluZywgY2I/OiBTaW1DYWxsYmFja3MpOiBib29sZWFuIHtcbiAgY29uc3QgaWR4ID0gcy5jYW5kaWRhdGVzLmZpbmRJbmRleCgoYykgPT4gYy5pZCA9PT0gY2FuZGlkYXRlSWQpO1xuICBpZiAoaWR4IDwgMCkgcmV0dXJuIGZhbHNlO1xuICBjb25zdCBjYW5kID0gcy5jYW5kaWRhdGVzW2lkeF07XG4gIGlmIChzLmNhc2ggPCBjYW5kLmhpcmVDb3N0KSB7XG4gICAgY2I/Lm9uU2Z4Py4oJ2Vycm9yJyk7XG4gICAgY2I/Lm9uVG9hc3Q/LihgTmVlZCAkJHtjYW5kLmhpcmVDb3N0LnRvTG9jYWxlU3RyaW5nKCl9IHNpZ25pbmcgYm9udXMuYCwgJ2JhZCcpO1xuICAgIHJldHVybiBmYWxzZTtcbiAgfVxuICBzLmNhc2ggPSByb3VuZDIocy5jYXNoIC0gY2FuZC5oaXJlQ29zdCk7XG4gIHMuZGFpbHlFeHBlbnNlcyA9IHJvdW5kMihzLmRhaWx5RXhwZW5zZXMgKyBjYW5kLmhpcmVDb3N0KTtcbiAgcy5leGVjdXRpdmVzW2NhbmQucm9sZV0gPSBjYW5kO1xuICBzLmNhbmRpZGF0ZXMuc3BsaWNlKGlkeCwgMSk7XG4gIHMuY2FuZGlkYXRlcy5wdXNoKFxuICAgIGNyZWF0ZUV4ZWN1dGl2ZUNhbmRpZGF0ZShcbiAgICAgIGBjYW5kXyR7cy5kYXl9XyR7TWF0aC5mbG9vcihNYXRoLnJhbmRvbSgpICogOTk5OSl9YCxcbiAgICAgIGNhbmQucm9sZSxcbiAgICAgIDEgKyBNYXRoLmZsb29yKE1hdGgucmFuZG9tKCkgKiA0KSxcbiAgICAgIE1hdGguZmxvb3IoTWF0aC5yYW5kb20oKSAqIDEwMClcbiAgICApXG4gICk7XG4gIGNiPy5vblNmeD8uKCdjb250cmFjdCcpO1xuICBjYj8ub25Ub2FzdD8uKGBIaXJlZCAke2NhbmQubmFtZX0gYXMgJHtjYW5kLnJvbGV9IChTa2lsbCBMdi4ke2NhbmQuc2tpbGx9KS5gLCAnZ29vZCcpO1xuICByZXR1cm4gdHJ1ZTtcbn1cblxuZXhwb3J0IGZ1bmN0aW9uIGRpc21pc3NFeGVjdXRpdmUoczogR2FtZVN0YXRlLCByb2xlOiBFeGVjdXRpdmVSb2xlLCBjYj86IFNpbUNhbGxiYWNrcyk6IHZvaWQge1xuICBjb25zdCBleCA9IHMuZXhlY3V0aXZlc1tyb2xlXTtcbiAgaWYgKCFleCkgcmV0dXJuO1xuICBzLmV4ZWN1dGl2ZXNbcm9sZV0gPSBudWxsO1xuICBjYj8ub25TZng/LignY2xpY2snKTtcbiAgY2I/Lm9uVG9hc3Q/LihgRGlzbWlzc2VkICR7ZXgubmFtZX0gKCR7cm9sZX0pLmAsICdpbmZvJyk7XG59XG5cbmV4cG9ydCBmdW5jdGlvbiByZWZyZXNoQ2FuZGlkYXRlcyhzOiBHYW1lU3RhdGUsIGNiPzogU2ltQ2FsbGJhY2tzKTogdm9pZCB7XG4gIGNvbnN0IGZlZSA9IDE1MDA7XG4gIGlmIChzLmNhc2ggPCBmZWUpIHtcbiAgICBjYj8ub25TZng/LignZXJyb3InKTtcbiAgICBjYj8ub25Ub2FzdD8uKGBOZWVkICQke2ZlZS50b0xvY2FsZVN0cmluZygpfSByZWNydWl0aW5nIGZlZS5gLCAnYmFkJyk7XG4gICAgcmV0dXJuO1xuICB9XG4gIHMuY2FzaCA9IHJvdW5kMihzLmNhc2ggLSBmZWUpO1xuICBzLmRhaWx5RXhwZW5zZXMgPSByb3VuZDIocy5kYWlseUV4cGVuc2VzICsgZmVlKTtcbiAgcy5jYW5kaWRhdGVzID0gY3JlYXRlSW5pdGlhbENhbmRpZGF0ZXMocy5kYXkgKyBNYXRoLmZsb29yKE1hdGgucmFuZG9tKCkgKiA1MCkgKyAyKTtcbiAgY2I/Lm9uU2Z4Py4oJ2NsaWNrJyk7XG4gIGNiPy5vblRvYXN0Py4oJ0V4ZWN1dGl2ZSBzZWFyY2ggY29tcGxldGU6IDQgbmV3IGNhbmRpZGF0ZXMgYXZhaWxhYmxlLicsICdpbmZvJyk7XG59XG5cbi8vIC0tLS0tLS0tLS0gU2ltdWxhdGlvbiBUaWNrIC0tLS0tLS0tLS1cblxuZnVuY3Rpb24gdGlja01hcmtldEhvdXIoczogR2FtZVN0YXRlKTogdm9pZCB7XG4gIGZvciAoY29uc3QgciBvZiBSRVNPVVJDRV9MSVNUKSB7XG4gICAgY29uc3QgZW50cnkgPSBzLm1hcmtldFtyLmlkXTtcbiAgICBpZiAoIWVudHJ5KSBjb250aW51ZTtcbiAgICBlbnRyeS5wcmV2UHJpY2UgPSBlbnRyeS5wcmljZTtcbiAgICBjb25zdCByZXZlcnNpb24gPSAoci5iYXNlUHJpY2UgLSBlbnRyeS5wcmljZSkgKiAwLjA4O1xuICAgIGNvbnN0IHNob2NrID0gKE1hdGgucmFuZG9tKCkgKiAyIC0gMSkgKiByLnZvbGF0aWxpdHkgKiByLmJhc2VQcmljZSAqIDAuMzU7XG4gICAgY29uc3QgbmV4dCA9IE1hdGgubWF4KHIuYmFzZVByaWNlICogMC42LCBNYXRoLm1pbihyLmJhc2VQcmljZSAqIDEuNTUsIGVudHJ5LnByaWNlICsgcmV2ZXJzaW9uICsgc2hvY2spKTtcbiAgICBlbnRyeS5wcmljZSA9IHJvdW5kMihuZXh0KTtcbiAgICBlbnRyeS5oaXN0b3J5LnB1c2goZW50cnkucHJpY2UpO1xuICAgIGlmIChlbnRyeS5oaXN0b3J5Lmxlbmd0aCA+IDI0KSBlbnRyeS5oaXN0b3J5LnNoaWZ0KCk7XG4gICAgY29uc3QgYm9vayA9IGJ1aWxkT3JkZXJCb29rKFxuICAgICAgZW50cnkucHJpY2UsXG4gICAgICBNYXRoLm1heCgxMiwgTWF0aC5yb3VuZCg2MDAgLyBNYXRoLnNxcnQoTWF0aC5tYXgoMC4yNSwgci5iYXNlUHJpY2UpKSkpXG4gICAgKTtcbiAgICBlbnRyeS5iaWRzID0gYm9vay5iaWRzO1xuICAgIGVudHJ5LmFza3MgPSBib29rLmFza3M7XG4gIH1cbn1cblxuZnVuY3Rpb24gdGlja0RhaWx5U2V0dGxlbWVudChzOiBHYW1lU3RhdGUsIGNiPzogU2ltQ2FsbGJhY2tzKTogdm9pZCB7XG4gIGxldCB1cGtlZXAgPSAwO1xuICBjb25zdCB1cGtlZXBNdWx0ID0gZ2V0VXBrZWVwTXVsdChzKTtcbiAgZm9yIChjb25zdCBwIG9mIHMucGxvdHMpIHtcbiAgICBpZiAocC5idWlsZGluZ1R5cGUgJiYgQlVJTERJTkdTW3AuYnVpbGRpbmdUeXBlXSkge1xuICAgICAgdXBrZWVwICs9IEJVSUxESU5HU1twLmJ1aWxkaW5nVHlwZV0uZGFpbHlVcGtlZXAgKiAoMSArIChwLmxldmVsIC0gMSkgKiAwLjQ1KSAqIHVwa2VlcE11bHQ7XG4gICAgfVxuICB9XG4gIGxldCBzYWxhcmllcyA9IDA7XG4gIGZvciAoY29uc3Qgcm9sZSBvZiBbJ0NPTycsICdDRk8nLCAnQ01PJywgJ0NUTyddIGFzIEV4ZWN1dGl2ZVJvbGVbXSkge1xuICAgIGNvbnN0IGV4ID0gcy5leGVjdXRpdmVzW3JvbGVdO1xuICAgIGlmIChleCkgc2FsYXJpZXMgKz0gZXguZGFpbHlTYWxhcnk7XG4gIH1cbiAgY29uc3QgdG90YWxGaXhlZCA9IE1hdGgucm91bmQodXBrZWVwICsgc2FsYXJpZXMpO1xuICBpZiAodG90YWxGaXhlZCA+IDApIHtcbiAgICBzLmNhc2ggPSByb3VuZDIocy5jYXNoIC0gdG90YWxGaXhlZCk7XG4gICAgcy5kYWlseUV4cGVuc2VzID0gcm91bmQyKHMuZGFpbHlFeHBlbnNlcyArIHRvdGFsRml4ZWQpO1xuICAgIGNiPy5vblRvYXN0Py4oYERheSAke3MuZGF5fSBvdmVyaGVhZCBzZXR0bGVkOiAtJCR7dG90YWxGaXhlZC50b0xvY2FsZVN0cmluZygpfSAodXBrZWVwICYgc2FsYXJpZXMpLmAsICdpbmZvJyk7XG4gIH1cbiAgcy5kYWlseVJldmVudWUgPSAwO1xuICBzLmRhaWx5RXhwZW5zZXMgPSAwO1xuICBzcGF3bkluY29taW5nQ29udHJhY3Qocyk7XG59XG5cbmV4cG9ydCBmdW5jdGlvbiBzdGVwU2ltdWxhdGlvbihzOiBHYW1lU3RhdGUsIHJlYWxEdFNlY29uZHM6IG51bWJlciwgY2I/OiBTaW1DYWxsYmFja3MpOiB2b2lkIHtcbiAgaWYgKHMuc2NyZWVuICE9PSAncGxheWluZycgfHwgcy5zcGVlZCA9PT0gMCB8fCByZWFsRHRTZWNvbmRzIDw9IDApIHJldHVybjtcblxuICBjb25zdCBkdEhvdXJzID0gcmVhbER0U2Vjb25kcyAqIEhPVVJTX1BFUl9SRUFMX1NFQyAqIHMuc3BlZWQ7XG4gIGNvbnN0IHByZXZIb3VyRmxvb3IgPSBNYXRoLmZsb29yKHMudG90YWxIb3Vycyk7XG4gIGNvbnN0IHByZXZEYXkgPSBzLmRheTtcblxuICBzLnRvdGFsSG91cnMgKz0gZHRIb3VycztcbiAgcy5ob3VyICs9IGR0SG91cnM7XG4gIHdoaWxlIChzLmhvdXIgPj0gMjQpIHtcbiAgICBzLmhvdXIgLT0gMjQ7XG4gICAgcy5kYXkgKz0gMTtcbiAgfVxuXG4gIC8vIDEuIFByb2R1Y3Rpb24gT3JkZXJzXG4gIGNvbnN0IHByb2RTcGVlZCA9IGdldFByb2R1Y3Rpb25TcGVlZE11bHQocyk7XG4gIGZvciAoY29uc3QgcGxvdCBvZiBzLnBsb3RzKSB7XG4gICAgaWYgKCFwbG90LmJ1aWxkaW5nVHlwZSB8fCAhcGxvdC5wcm9kdWN0aW9uKSBjb250aW51ZTtcbiAgICBjb25zdCBvcmRlciA9IHBsb3QucHJvZHVjdGlvbjtcbiAgICBjb25zdCBkZWYgPSBCVUlMRElOR1NbcGxvdC5idWlsZGluZ1R5cGVdO1xuICAgIGNvbnN0IHJlY2lwZSA9IGRlZj8ucmVjaXBlcy5maW5kKChyKSA9PiByLmlkID09PSBvcmRlci5yZWNpcGVJZCk7XG4gICAgaWYgKCFyZWNpcGUpIHtcbiAgICAgIHBsb3QucHJvZHVjdGlvbiA9IG51bGw7XG4gICAgICBjb250aW51ZTtcbiAgICB9XG4gICAgb3JkZXIuaG91cnNFbGFwc2VkICs9IGR0SG91cnMgKiBwcm9kU3BlZWQ7XG4gICAgd2hpbGUgKG9yZGVyLmhvdXJzRWxhcHNlZCA+PSBvcmRlci5ob3Vyc1BlckJhdGNoICYmIG9yZGVyLmJhdGNoZXNEb25lIDwgb3JkZXIuYmF0Y2hlc1RvdGFsKSB7XG4gICAgICBvcmRlci5ob3Vyc0VsYXBzZWQgLT0gb3JkZXIuaG91cnNQZXJCYXRjaDtcbiAgICAgIG9yZGVyLmJhdGNoZXNEb25lICs9IDE7XG4gICAgICBjb25zdCBwcm9kdWNlZFF0eSA9IHJvdW5kMihyZWNpcGUub3V0cHV0UXR5ICogcGxvdC5sZXZlbCk7XG4gICAgICBhZGRJbnZlbnRvcnkocywgb3JkZXIub3V0cHV0SWQsIG9yZGVyLnF1YWxpdHksIHByb2R1Y2VkUXR5LCBvcmRlci51bml0Q29zdEVzdGltYXRlKTtcbiAgICAgIGlmIChvcmRlci5iYXRjaGVzRG9uZSA+PSBvcmRlci5iYXRjaGVzVG90YWwpIHtcbiAgICAgICAgY2I/Lm9uVG9hc3Q/LihcbiAgICAgICAgICBgUGxvdCAjJHtwbG90LmluZGV4ICsgMX0gZmluaXNoZWQgJHtSRVNPVVJDRVNbb3JkZXIub3V0cHV0SWRdLm5hbWV9IChRJHtvcmRlci5xdWFsaXR5fSkuYCxcbiAgICAgICAgICAnZ29vZCdcbiAgICAgICAgKTtcbiAgICAgICAgcGxvdC5wcm9kdWN0aW9uID0gbnVsbDtcbiAgICAgICAgYnJlYWs7XG4gICAgICB9XG4gICAgfVxuICB9XG5cbiAgLy8gMi4gUmV0YWlsIFNhbGVzIChhbGwgU2FsZXMgJiBTZWFzb25hbCBidWlsZGluZ3MpXG4gIGZvciAoY29uc3QgcGxvdCBvZiBzLnBsb3RzKSB7XG4gICAgaWYgKCFwbG90LmJ1aWxkaW5nVHlwZSB8fCAhcGxvdC5yZXRhaWwpIGNvbnRpbnVlO1xuICAgIGNvbnN0IGRlZiA9IEJVSUxESU5HU1twbG90LmJ1aWxkaW5nVHlwZV07XG4gICAgaWYgKCFkZWY/LmlzUmV0YWlsKSBjb250aW51ZTtcbiAgICBjb25zdCByID0gcGxvdC5yZXRhaWw7XG4gICAgY29uc3QgdW5pdHNQZXJIciA9IGVzdGltYXRlUmV0YWlsVW5pdHNQZXJIb3VyKHMsIHBsb3QubGV2ZWwsIHIuaXRlbUlkLCByLnF1YWxpdHksIHIudW5pdFByaWNlKTtcbiAgICByLnByb2dyZXNzICs9IHVuaXRzUGVySHIgKiBkdEhvdXJzO1xuICAgIGNvbnN0IHdob2xlU29sZCA9IE1hdGgubWluKHIucXR5UmVtYWluaW5nLCBNYXRoLmZsb29yKHIucHJvZ3Jlc3MpKTtcbiAgICBpZiAod2hvbGVTb2xkID4gMCkge1xuICAgICAgci5wcm9ncmVzcyAtPSB3aG9sZVNvbGQ7XG4gICAgICByLnF0eVJlbWFpbmluZyAtPSB3aG9sZVNvbGQ7XG4gICAgICByLnF0eVNvbGQgKz0gd2hvbGVTb2xkO1xuICAgICAgY29uc3QgcmV2ID0gcm91bmQyKHdob2xlU29sZCAqIHIudW5pdFByaWNlKTtcbiAgICAgIHMuY2FzaCA9IHJvdW5kMihzLmNhc2ggKyByZXYpO1xuICAgICAgcy5kYWlseVJldmVudWUgPSByb3VuZDIocy5kYWlseVJldmVudWUgKyByZXYpO1xuICAgICAgcy5saWZldGltZVJldmVudWUgPSByb3VuZDIocy5saWZldGltZVJldmVudWUgKyByZXYpO1xuICAgICAgaWYgKHIucXR5UmVtYWluaW5nIDw9IDApIHtcbiAgICAgICAgY2I/Lm9uU2Z4Py4oJ2Nhc2gnKTtcbiAgICAgICAgY2I/Lm9uVG9hc3Q/LihcbiAgICAgICAgICBgJHtkZWYubmFtZX0gc29sZCBvdXQgJHtyLnF0eVNvbGR9ICR7UkVTT1VSQ0VTW3IuaXRlbUlkXS5uYW1lfSFgLFxuICAgICAgICAgICdnb29kJ1xuICAgICAgICApO1xuICAgICAgICBwbG90LnJldGFpbCA9IG51bGw7XG4gICAgICB9XG4gICAgfVxuICB9XG5cbiAgLy8gMy4gQWN0aXZlIFImRCBSZXNlYXJjaFxuICBpZiAocy5hY3RpdmVSZXNlYXJjaCkge1xuICAgIHMuYWN0aXZlUmVzZWFyY2guaG91cnNFbGFwc2VkICs9IGR0SG91cnMgKiBnZXRSZFNwZWVkTXVsdChzKTtcbiAgICBpZiAocy5hY3RpdmVSZXNlYXJjaC5ob3Vyc0VsYXBzZWQgPj0gcy5hY3RpdmVSZXNlYXJjaC5ob3Vyc1RvdGFsKSB7XG4gICAgICBjb25zdCBkb25lID0gcy5hY3RpdmVSZXNlYXJjaDtcbiAgICAgIHMucXVhbGl0eVVubG9ja3NbZG9uZS5pdGVtSWRdID0gZG9uZS50YXJnZXRRdWFsaXR5O1xuICAgICAgcy5hY3RpdmVSZXNlYXJjaCA9IG51bGw7XG4gICAgICBjYj8ub25TZng/LigncmVzZWFyY2gnKTtcbiAgICAgIGNiPy5vblRvYXN0Py4oXG4gICAgICAgIGBSJkQgQnJlYWt0aHJvdWdoISAke1JFU09VUkNFU1tkb25lLml0ZW1JZF0ubmFtZX0gdXBncmFkZWQgdG8gUSR7ZG9uZS50YXJnZXRRdWFsaXR5fSFgLFxuICAgICAgICAnZ29vZCdcbiAgICAgICk7XG4gICAgfVxuICB9XG5cbiAgLy8gNC4gQjJCIENvbnRyYWN0IFRpbWVycyAmIE91dGdvaW5nIEV2YWx1YXRpb25zXG4gIGNvbnN0IHJlbWFpbmluZ0NvbnRyYWN0czogQjJCQ29udHJhY3RbXSA9IFtdO1xuICBmb3IgKGNvbnN0IGMgb2Ygcy5jb250cmFjdHMpIHtcbiAgICBjLmV4cGlyZXNJbkhvdXJzIC09IGR0SG91cnM7XG4gICAgaWYgKGMuc3RhdHVzID09PSAncGVuZGluZ19vdXRnb2luZycgJiYgYy5leHBpcmVzSW5Ib3VycyA8PSAwKSB7XG4gICAgICBjb25zdCBjaGFuY2UgPSBlc3RpbWF0ZUNvbnRyYWN0QWNjZXB0YW5jZShzLCBjLnBhcnRuZXJJZCwgYy5kaXJlY3Rpb24sIGMuaXRlbUlkLCBjLnF1YWxpdHksIGMudW5pdFByaWNlKTtcbiAgICAgIGNvbnN0IGFjY2VwdGVkID0gTWF0aC5yYW5kb20oKSAqIDEwMCA8IGNoYW5jZTtcbiAgICAgIGlmIChhY2NlcHRlZCkge1xuICAgICAgICBjb25zdCB0b3RhbCA9IHJvdW5kMihjLnF0eSAqIGMudW5pdFByaWNlKTtcbiAgICAgICAgaWYgKGMuZGlyZWN0aW9uID09PSAnYnV5X2Zyb21fcGxheWVyJykge1xuICAgICAgICAgIGNvbnN0IHJlcyA9IGNvbnN1bWVJbnZlbnRvcnlFeGFjdChzLCBjLml0ZW1JZCwgYy5xdWFsaXR5LCBjLnF0eSk7XG4gICAgICAgICAgaWYgKHJlcy5vaykge1xuICAgICAgICAgICAgcy5jYXNoID0gcm91bmQyKHMuY2FzaCArIHRvdGFsKTtcbiAgICAgICAgICAgIHMuZGFpbHlSZXZlbnVlID0gcm91bmQyKHMuZGFpbHlSZXZlbnVlICsgdG90YWwpO1xuICAgICAgICAgICAgcy5saWZldGltZVJldmVudWUgPSByb3VuZDIocy5saWZldGltZVJldmVudWUgKyB0b3RhbCk7XG4gICAgICAgICAgICBzLmxpZmV0aW1lUHJvZml0ID0gcm91bmQyKHMubGlmZXRpbWVQcm9maXQgKyAodG90YWwgLSByZXMuY29zdEJhc2lzKSk7XG4gICAgICAgICAgICBjLnN0YXR1cyA9ICdjb21wbGV0ZWQnO1xuICAgICAgICAgICAgY2I/Lm9uU2Z4Py4oJ2NvbnRyYWN0Jyk7XG4gICAgICAgICAgICBjYj8ub25Ub2FzdD8uKGBQYXJ0bmVyIGFjY2VwdGVkICR7Yy5pZH0hICskJHt0b3RhbC50b0xvY2FsZVN0cmluZygpfS5gLCAnZ29vZCcpO1xuICAgICAgICAgICAgY2hlY2tPbmJvYXJkaW5nKHMsICdzaWduZWRDb250cmFjdCcsIGNiKTtcbiAgICAgICAgICB9IGVsc2Uge1xuICAgICAgICAgICAgYy5zdGF0dXMgPSAnZXhwaXJlZCc7XG4gICAgICAgICAgICBjYj8ub25Ub2FzdD8uKGBPZmZlciAke2MuaWR9IGZhaWxlZDogd2FyZWhvdXNlIHN0b2NrIG5vIGxvbmdlciBhdmFpbGFibGUuYCwgJ3dhcm4nKTtcbiAgICAgICAgICB9XG4gICAgICAgIH0gZWxzZSB7XG4gICAgICAgICAgaWYgKHMuY2FzaCA+PSB0b3RhbCkge1xuICAgICAgICAgICAgcy5jYXNoID0gcm91bmQyKHMuY2FzaCAtIHRvdGFsKTtcbiAgICAgICAgICAgIHMuZGFpbHlFeHBlbnNlcyA9IHJvdW5kMihzLmRhaWx5RXhwZW5zZXMgKyB0b3RhbCk7XG4gICAgICAgICAgICBhZGRJbnZlbnRvcnkocywgYy5pdGVtSWQsIGMucXVhbGl0eSwgYy5xdHksIGMudW5pdFByaWNlKTtcbiAgICAgICAgICAgIGMuc3RhdHVzID0gJ2NvbXBsZXRlZCc7XG4gICAgICAgICAgICBjYj8ub25TZng/LignY29udHJhY3QnKTtcbiAgICAgICAgICAgIGNiPy5vblRvYXN0Py4oYFBhcnRuZXIgYWNjZXB0ZWQgJHtjLmlkfSEgRGVsaXZlcmVkICR7Yy5xdHl9ICR7UkVTT1VSQ0VTW2MuaXRlbUlkXS5uYW1lfS5gLCAnZ29vZCcpO1xuICAgICAgICAgICAgY2hlY2tPbmJvYXJkaW5nKHMsICdzaWduZWRDb250cmFjdCcsIGNiKTtcbiAgICAgICAgICB9IGVsc2Uge1xuICAgICAgICAgICAgYy5zdGF0dXMgPSAnZXhwaXJlZCc7XG4gICAgICAgICAgICBjYj8ub25Ub2FzdD8uKGBPZmZlciAke2MuaWR9IGZhaWxlZDogaW5zdWZmaWNpZW50IGNhc2guYCwgJ3dhcm4nKTtcbiAgICAgICAgICB9XG4gICAgICAgIH1cbiAgICAgIH0gZWxzZSB7XG4gICAgICAgIGMuc3RhdHVzID0gJ2RlY2xpbmVkJztcbiAgICAgICAgY2I/Lm9uVG9hc3Q/LihgUGFydG5lciBkZWNsaW5lZCBvdXRnb2luZyBvZmZlciAke2MuaWR9LiBUcnkgYSBjbG9zZXIgcHJpY2UgdG8gc3BvdC5gLCAnd2FybicpO1xuICAgICAgfVxuICAgICAgcy5jb250cmFjdEhpc3RvcnkudW5zaGlmdChjKTtcbiAgICAgIGlmIChzLmNvbnRyYWN0SGlzdG9yeS5sZW5ndGggPiAyNSkgcy5jb250cmFjdEhpc3RvcnkucG9wKCk7XG4gICAgfSBlbHNlIGlmIChjLnN0YXR1cyA9PT0gJ2luY29taW5nJyAmJiBjLmV4cGlyZXNJbkhvdXJzIDw9IDApIHtcbiAgICAgIGMuc3RhdHVzID0gJ2V4cGlyZWQnO1xuICAgICAgcy5jb250cmFjdEhpc3RvcnkudW5zaGlmdChjKTtcbiAgICAgIGlmIChzLmNvbnRyYWN0SGlzdG9yeS5sZW5ndGggPiAyNSkgcy5jb250cmFjdEhpc3RvcnkucG9wKCk7XG4gICAgfSBlbHNlIHtcbiAgICAgIHJlbWFpbmluZ0NvbnRyYWN0cy5wdXNoKGMpO1xuICAgIH1cbiAgfVxuICBzLmNvbnRyYWN0cyA9IHJlbWFpbmluZ0NvbnRyYWN0cztcblxuICAvLyA1LiBIb3VybHkgTWFya2V0IFRpY2tcbiAgY29uc3QgbmV3SG91ckZsb29yID0gTWF0aC5mbG9vcihzLnRvdGFsSG91cnMpO1xuICBpZiAobmV3SG91ckZsb29yID4gcHJldkhvdXJGbG9vcikge1xuICAgIGNvbnN0IGhvdXJzUGFzc2VkID0gTWF0aC5taW4oMjQsIG5ld0hvdXJGbG9vciAtIHByZXZIb3VyRmxvb3IpO1xuICAgIGZvciAobGV0IGkgPSAwOyBpIDwgaG91cnNQYXNzZWQ7IGkrKykge1xuICAgICAgdGlja01hcmtldEhvdXIocyk7XG4gICAgICBpZiAoTWF0aC5yYW5kb20oKSA8IDAuMjIpIHNwYXduSW5jb21pbmdDb250cmFjdChzKTtcbiAgICB9XG4gIH1cblxuICAvLyA2LiBEYWlseSBTZXR0bGVtZW50XG4gIGlmIChzLmRheSA+IHByZXZEYXkpIHtcbiAgICB0aWNrRGFpbHlTZXR0bGVtZW50KHMsIGNiKTtcbiAgfVxufVxuIiwgImltcG9ydCB7IEJVSUxESU5HUywgUkVTT1VSQ0VTIH0gZnJvbSAnLi9kYXRhL2NhdGFsb2cnO1xuaW1wb3J0IHR5cGUgeyBCdWlsZGluZ1R5cGUsIFJlc291cmNlSWQgfSBmcm9tICcuL3R5cGVzJztcblxuZXhwb3J0IGZ1bmN0aW9uIGJ1aWxkaW5nSWNvblN2Zyh0eXBlOiBCdWlsZGluZ1R5cGUsIHNpemUgPSAyMik6IHN0cmluZyB7XG4gIGNvbnN0IHMgPSBgd2lkdGg9XCIke3NpemV9XCIgaGVpZ2h0PVwiJHtzaXplfVwiIHZpZXdCb3g9XCIwIDAgMjQgMjRcIiBmaWxsPVwibm9uZVwiIHN0cm9rZT1cImN1cnJlbnRDb2xvclwiIHN0cm9rZS13aWR0aD1cIjEuOFwiIHN0cm9rZS1saW5lY2FwPVwicm91bmRcIiBzdHJva2UtbGluZWpvaW49XCJyb3VuZFwiYDtcbiAgc3dpdGNoICh0eXBlKSB7XG4gICAgY2FzZSAncmVzZXJ2b2lyJzpcbiAgICAgIHJldHVybiBgPHN2ZyAke3N9IHN0eWxlPVwiY29sb3I6IzM4YmRmOFwiPjxwYXRoIGQ9XCJNMTIgM0MxMiAzIDYgMTAgNiAxNGE2IDYgMCAwIDAgMTIgMGMwLTQtNi0xMS02LTExelwiLz48cGF0aCBkPVwiTTkgMTUuNWEzIDMgMCAwIDAgMyAyLjVcIi8+PC9zdmc+YDtcbiAgICBjYXNlICdmYXJtJzpcbiAgICAgIHJldHVybiBgPHN2ZyAke3N9IHN0eWxlPVwiY29sb3I6IzEwYjk4MVwiPjxwYXRoIGQ9XCJNMyAyMGgxOFwiLz48cGF0aCBkPVwiTTUgMjBWMTFsNy01IDcgNXY5XCIvPjxwYXRoIGQ9XCJNOSAyMHYtNWg2djVcIi8+PHBhdGggZD1cIk0xMiA2djRcIi8+PC9zdmc+YDtcbiAgICBjYXNlICdwbGFudGF0aW9uJzpcbiAgICBjYXNlICdmb3Jlc3RfbnVyc2VyeSc6XG4gICAgICByZXR1cm4gYDxzdmcgJHtzfSBzdHlsZT1cImNvbG9yOiM0YWRlODBcIj48cGF0aCBkPVwiTTQgMjBoMTZcIi8+PHBhdGggZD1cIk01IDIwdi03YTcgNyAwIDAgMSAxNCAwdjdcIi8+PHBhdGggZD1cIk0xMiA2djE0XCIvPjxwYXRoIGQ9XCJNOCAxNGMxLjUtMSAzLTEgNCAwIDEtMSAyLjUtMSA0IDBcIi8+PC9zdmc+YDtcbiAgICBjYXNlICdtaWxsJzpcbiAgICBjYXNlICdmYWN0b3J5JzpcbiAgICBjYXNlICdyZWZpbmVyeSc6XG4gICAgY2FzZSAnY29uY3JldGVfcGxhbnQnOlxuICAgIGNhc2UgJ2NvbnN0cnVjdGlvbl9mYWN0b3J5JzpcbiAgICAgIHJldHVybiBgPHN2ZyAke3N9IHN0eWxlPVwiY29sb3I6I2Y1OWUwYlwiPjxwYXRoIGQ9XCJNMyAyMGgxOFwiLz48cGF0aCBkPVwiTTQgMjB2LTlsNSAzdi0zbDUgM1Y4aDZ2MTJcIi8+PHBhdGggZD1cIk0xNiA0djRcIi8+PHBhdGggZD1cIk0xOSA1djNcIi8+PC9zdmc+YDtcbiAgICBjYXNlICdwb3dlcl9wbGFudCc6XG4gICAgICByZXR1cm4gYDxzdmcgJHtzfSBzdHlsZT1cImNvbG9yOiNmYWNjMTVcIj48cG9seWdvbiBwb2ludHM9XCIxMyAyIDMgMTQgMTIgMTQgMTEgMjIgMjEgMTAgMTIgMTAgMTMgMlwiLz48L3N2Zz5gO1xuICAgIGNhc2UgJ21pbmUnOlxuICAgIGNhc2UgJ3F1YXJyeSc6XG4gICAgY2FzZSAnb2lsX3JpZyc6XG4gICAgICByZXR1cm4gYDxzdmcgJHtzfSBzdHlsZT1cImNvbG9yOiM5NGEzYjhcIj48cGF0aCBkPVwiTTMgMjBoMThcIi8+PHBhdGggZD1cIk01IDIwTDEyIDVsNyAxNVwiLz48cGF0aCBkPVwiTTkgMTRoNlwiLz48L3N2Zz5gO1xuICAgIGNhc2UgJ2Flcm9zcGFjZV9lbGVjdHJvbmljcyc6XG4gICAgY2FzZSAnYWVyb3NwYWNlX2ZhY3RvcnknOlxuICAgIGNhc2UgJ2hhbmdhcic6XG4gICAgY2FzZSAncHJvcHVsc2lvbl9mYWN0b3J5JzpcbiAgICBjYXNlICd2ZXJ0aWNhbF9pbnRlZ3JhdGlvbl9mYWNpbGl0eSc6XG4gICAgY2FzZSAnbGF1bmNoX3BhZCc6XG4gICAgICByZXR1cm4gYDxzdmcgJHtzfSBzdHlsZT1cImNvbG9yOiM4MThjZjhcIj48cGF0aCBkPVwiTTEyIDJjMyAzIDQgNyA0IDExbDIgMy00LTEtMiA0LTItNC00IDEgMi0zYzAtNCAxLTggNC0xMXpcIi8+PGNpcmNsZSBjeD1cIjEyXCIgY3k9XCIxMFwiIHI9XCIxLjVcIi8+PC9zdmc+YDtcbiAgICBjYXNlICdjYXJfZmFjdG9yeSc6XG4gICAgY2FzZSAnY2FyX2RlYWxlcnNoaXAnOlxuICAgICAgcmV0dXJuIGA8c3ZnICR7c30gc3R5bGU9XCJjb2xvcjojZjQzZjVlXCI+PHBhdGggZD1cIk01IDE3aDE0di01bC0yLTRIN2wtMiA0djV6XCIvPjxjaXJjbGUgY3g9XCI3LjVcIiBjeT1cIjE3LjVcIiByPVwiMS41XCIvPjxjaXJjbGUgY3g9XCIxNi41XCIgY3k9XCIxNy41XCIgcj1cIjEuNVwiLz48L3N2Zz5gO1xuICAgIGNhc2UgJ2VsZWN0cm9uaWNzX2ZhY3RvcnknOlxuICAgIGNhc2UgJ2VsZWN0cm9uaWNzX3N0b3JlJzpcbiAgICAgIHJldHVybiBgPHN2ZyAke3N9IHN0eWxlPVwiY29sb3I6IzIyZDNlZVwiPjxyZWN0IHg9XCI2XCIgeT1cIjZcIiB3aWR0aD1cIjEyXCIgaGVpZ2h0PVwiMTJcIiByeD1cIjJcIi8+PHBhdGggZD1cIk05IDJ2NE0xNSAydjRNOSAxOHY0TTE1IDE4djRNMiA5aDRNMiAxNWg0TTE4IDloNE0xOCAxNWg0XCIvPjwvc3ZnPmA7XG4gICAgY2FzZSAnZ3JvY2VyeSc6XG4gICAgY2FzZSAnZmFzaGlvbl9zdG9yZSc6XG4gICAgY2FzZSAnaGFyZHdhcmVfc3RvcmUnOlxuICAgIGNhc2UgJ2dhc19zdGF0aW9uJzpcbiAgICBjYXNlICdyZXN0YXVyYW50JzpcbiAgICBjYXNlICdzYWxlc19vZmZpY2VzJzpcbiAgICAgIHJldHVybiBgPHN2ZyAke3N9IHN0eWxlPVwiY29sb3I6I2Y0NzJiNlwiPjxwYXRoIGQ9XCJNMyA5bDItNWgxNGwyIDVcIi8+PHBhdGggZD1cIk0zIDlhMyAzIDAgMCAwIDYgMCAzIDMgMCAwIDAgNiAwIDMgMyAwIDAgMCA2IDBcIi8+PHBhdGggZD1cIk01IDEydjhoMTR2LThcIi8+PHBhdGggZD1cIk0xMCAyMHYtNWg0djVcIi8+PC9zdmc+YDtcbiAgICBjYXNlICdyZF9sYWInOlxuICAgIGNhc2UgJ2F1dG9tb3RpdmVfcmQnOlxuICAgIGNhc2UgJ2JyZWVkaW5nX2xhYm9yYXRvcnknOlxuICAgIGNhc2UgJ2NoZW1pc3RyeV9sYWJvcmF0b3J5JzpcbiAgICBjYXNlICdmYXNoaW9uX2Rlc2lnbic6XG4gICAgY2FzZSAna2l0Y2hlbic6XG4gICAgY2FzZSAncGh5c2ljc19sYWJvcmF0b3J5JzpcbiAgICBjYXNlICdwbGFudF9yZXNlYXJjaF9jZW50ZXInOlxuICAgIGNhc2UgJ3NvZnR3YXJlX3JkJzpcbiAgICAgIHJldHVybiBgPHN2ZyAke3N9IHN0eWxlPVwiY29sb3I6I2E3OGJmYVwiPjxwYXRoIGQ9XCJNOSAzaDZcIi8+PHBhdGggZD1cIk0xMCAzdjVsLTUgOWEyIDIgMCAwIDAgMS43IDNoMTAuNmEyIDIgMCAwIDAgMS43LTNsLTUtOVYzXCIvPjxwYXRoIGQ9XCJNOCAxNWg4XCIvPjwvc3ZnPmA7XG4gICAgY2FzZSAnbGFrZSc6XG4gICAgY2FzZSAncGFyayc6XG4gICAgY2FzZSAndGVtcGxlJzpcbiAgICAgIHJldHVybiBgPHN2ZyAke3N9IHN0eWxlPVwiY29sb3I6IzIyYzU1ZVwiPjxwYXRoIGQ9XCJNMTIgM2w2IDhoLTNsNCA2SDVsNC02SDZsNi04elwiLz48cGF0aCBkPVwiTTEyIDE3djRcIi8+PC9zdmc+YDtcbiAgICBjYXNlICdiYW5rJzpcbiAgICAgIHJldHVybiBgPHN2ZyAke3N9IHN0eWxlPVwiY29sb3I6IzA2YjZkNFwiPjxwYXRoIGQ9XCJNMyAxMGgxOEwxMiA0IDMgMTB6XCIvPjxwYXRoIGQ9XCJNNSAxMHY4TTkgMTB2OE0xNSAxMHY4TTE5IDEwdjhNMyAxOGgxOFwiLz48L3N2Zz5gO1xuICAgIGNhc2UgJ2FjYWRlbXknOlxuICAgICAgcmV0dXJuIGA8c3ZnICR7c30gc3R5bGU9XCJjb2xvcjojMzhiZGY4XCI+PHBhdGggZD1cIk0yIDEwbDEwLTUgMTAgNS0xMCA1LTEwLTV6XCIvPjxwYXRoIGQ9XCJNNiAxMnY1YzAgMS41IDIuNyAzIDYgM3M2LTEuNSA2LTN2LTVcIi8+PC9zdmc+YDtcbiAgICBkZWZhdWx0OiB7XG4gICAgICBjb25zdCBkZWYgPSBCVUlMRElOR1NbdHlwZV07XG4gICAgICBjb25zdCBjb2xvciA9IGRlZj8uY29sb3IgPz8gJyMzOGJkZjgnO1xuICAgICAgaWYgKGRlZj8uY2F0ZWdvcnkgPT09ICdTZWFzb25hbCcpIHtcbiAgICAgICAgcmV0dXJuIGA8c3ZnICR7c30gc3R5bGU9XCJjb2xvcjojZjU5ZTBiXCI+PHBvbHlnb24gcG9pbnRzPVwiMTIgMiAxNSA5IDIyIDkgMTYuNSAxMy41IDE4LjUgMjEgMTIgMTYuNSA1LjUgMjEgNy41IDEzLjUgMiA5IDkgOSAxMiAyXCIvPjwvc3ZnPmA7XG4gICAgICB9XG4gICAgICByZXR1cm4gYDxzdmcgJHtzfSBzdHlsZT1cImNvbG9yOiR7Y29sb3J9XCI+PHJlY3QgeD1cIjRcIiB5PVwiNlwiIHdpZHRoPVwiMTZcIiBoZWlnaHQ9XCIxNFwiIHJ4PVwiMlwiLz48cGF0aCBkPVwiTTkgMjB2LTVoNnY1XCIvPjxwYXRoIGQ9XCJNOCAxMGgyTTE0IDEwaDJcIi8+PC9zdmc+YDtcbiAgICB9XG4gIH1cbn1cblxuZXhwb3J0IGZ1bmN0aW9uIHJlc291cmNlSWNvblN2ZyhpZDogUmVzb3VyY2VJZCwgc2l6ZSA9IDE4KTogc3RyaW5nIHtcbiAgY29uc3QgcyA9IGB3aWR0aD1cIiR7c2l6ZX1cIiBoZWlnaHQ9XCIke3NpemV9XCIgdmlld0JveD1cIjAgMCAyNCAyNFwiIGZpbGw9XCJub25lXCIgc3Ryb2tlPVwiY3VycmVudENvbG9yXCIgc3Ryb2tlLXdpZHRoPVwiMlwiIHN0cm9rZS1saW5lY2FwPVwicm91bmRcIiBzdHJva2UtbGluZWpvaW49XCJyb3VuZFwiYDtcbiAgc3dpdGNoIChpZCkge1xuICAgIGNhc2UgJ3dhdGVyJzpcbiAgICAgIHJldHVybiBgPHN2ZyAke3N9IHN0eWxlPVwiY29sb3I6IzM4YmRmOFwiPjxwYXRoIGQ9XCJNMTIgM3M2IDYuNSA2IDExYTYgNiAwIDEgMS0xMiAwYzAtNC41IDYtMTEgNi0xMXpcIi8+PC9zdmc+YDtcbiAgICBjYXNlICdwb3dlcic6XG4gICAgICByZXR1cm4gYDxzdmcgJHtzfSBzdHlsZT1cImNvbG9yOiNmYWNjMTVcIj48cG9seWdvbiBwb2ludHM9XCIxMyAyIDMgMTQgMTIgMTQgMTEgMjIgMjEgMTAgMTIgMTAgMTMgMlwiLz48L3N2Zz5gO1xuICAgIGNhc2UgJ3NlZWRzJzpcbiAgICAgIHJldHVybiBgPHN2ZyAke3N9IHN0eWxlPVwiY29sb3I6I2EzZTYzNVwiPjxwYXRoIGQ9XCJNMTIgMjBWOVwiLz48cGF0aCBkPVwiTTEyIDEzYy00IDAtNi0zLTYtNiAzIDAgNiAyIDYgNnpcIi8+PHBhdGggZD1cIk0xMiAxMWM0IDAgNi0zIDYtNi0zIDAtNiAyLTYgNnpcIi8+PC9zdmc+YDtcbiAgICBjYXNlICdncmFpbic6XG4gICAgICByZXR1cm4gYDxzdmcgJHtzfSBzdHlsZT1cImNvbG9yOiNmYmJmMjRcIj48cGF0aCBkPVwiTTEyIDIxVjNcIi8+PHBhdGggZD1cIk0xMiA3bDQtMm0tNCA1bDQtMm0tNCA1bDQtMk0xMiA3TDggNW00IDVMOCA4bTQgNWwtNC0yXCIvPjwvc3ZnPmA7XG4gICAgY2FzZSAnYXBwbGVzJzpcbiAgICAgIHJldHVybiBgPHN2ZyAke3N9IHN0eWxlPVwiY29sb3I6I2ZiNzE4NVwiPjxwYXRoIGQ9XCJNMTIgN2MyLjUtMS41IDYgMCA2IDUgMCA0LjUtMi41IDgtNiA4cy02LTMuNS02LThjMC01IDMuNS02LjUgNi01elwiLz48cGF0aCBkPVwiTTEyIDdWM20wIDFjMiAwIDMtMSAzLTFcIi8+PC9zdmc+YDtcbiAgICBjYXNlICdvcmFuZ2VzJzpcbiAgICAgIHJldHVybiBgPHN2ZyAke3N9IHN0eWxlPVwiY29sb3I6I2ZiOTIzY1wiPjxjaXJjbGUgY3g9XCIxMlwiIGN5PVwiMTNcIiByPVwiN1wiLz48cGF0aCBkPVwiTTEyIDZWM20wIDJjMiAwIDMuNS0xIDMuNS0xXCIvPjwvc3ZnPmA7XG4gICAgY2FzZSAnZ3JhcGVzJzpcbiAgICAgIHJldHVybiBgPHN2ZyAke3N9IHN0eWxlPVwiY29sb3I6I2MwODRmY1wiPjxjaXJjbGUgY3g9XCI5XCIgY3k9XCIxMVwiIHI9XCIyLjJcIi8+PGNpcmNsZSBjeD1cIjE1XCIgY3k9XCIxMVwiIHI9XCIyLjJcIi8+PGNpcmNsZSBjeD1cIjEyXCIgY3k9XCIxNVwiIHI9XCIyLjJcIi8+PGNpcmNsZSBjeD1cIjEyXCIgY3k9XCIxOVwiIHI9XCIyXCIvPjxwYXRoIGQ9XCJNMTIgOFY0bTAgMWgzXCIvPjwvc3ZnPmA7XG4gICAgY2FzZSAnY29mZmVlX2JlYW5zJzpcbiAgICAgIHJldHVybiBgPHN2ZyAke3N9IHN0eWxlPVwiY29sb3I6I2Q5NzcwNlwiPjxlbGxpcHNlIGN4PVwiMTJcIiBjeT1cIjEyXCIgcng9XCI1LjVcIiByeT1cIjcuNVwiIHRyYW5zZm9ybT1cInJvdGF0ZSgtMjUgMTIgMTIpXCIvPjxwYXRoIGQ9XCJNOSA2LjVjMiAzLjUgNCA3LjUgNiAxMVwiLz48L3N2Zz5gO1xuICAgIGNhc2UgJ3N1Z2FyX2NhbmUnOlxuICAgICAgcmV0dXJuIGA8c3ZnICR7c30gc3R5bGU9XCJjb2xvcjojNGFkZTgwXCI+PHBhdGggZD1cIk04IDIwTDE2IDRcIi8+PHBhdGggZD1cIk0xMCAxNmw0IDJtLTItNmw0IDJtLTQtNmw0IDJcIi8+PC9zdmc+YDtcbiAgICBjYXNlICdjb2NvYSc6XG4gICAgICByZXR1cm4gYDxzdmcgJHtzfSBzdHlsZT1cImNvbG9yOiNjYThhMDRcIj48ZWxsaXBzZSBjeD1cIjEyXCIgY3k9XCIxMlwiIHJ4PVwiN1wiIHJ5PVwiNVwiIHRyYW5zZm9ybT1cInJvdGF0ZSgtMzAgMTIgMTIpXCIvPjxwYXRoIGQ9XCJNNyAxNWwxMC02XCIvPjwvc3ZnPmA7XG4gICAgY2FzZSAnZmxvdXInOlxuICAgICAgcmV0dXJuIGA8c3ZnICR7c30gc3R5bGU9XCJjb2xvcjojZmRlNjhhXCI+PHBhdGggZD1cIk02IDhoMTJsLTEgMTJIN0w2IDh6XCIvPjxwYXRoIGQ9XCJNOSA4VjVoNnYzXCIvPjxwYXRoIGQ9XCJNOSAxNGg2XCIvPjwvc3ZnPmA7XG4gICAgY2FzZSAnc3VnYXInOlxuICAgICAgcmV0dXJuIGA8c3ZnICR7c30gc3R5bGU9XCJjb2xvcjojZTJlOGYwXCI+PHJlY3QgeD1cIjVcIiB5PVwiNVwiIHdpZHRoPVwiNlwiIGhlaWdodD1cIjZcIiByeD1cIjFcIi8+PHJlY3QgeD1cIjEzXCIgeT1cIjVcIiB3aWR0aD1cIjZcIiBoZWlnaHQ9XCI2XCIgcng9XCIxXCIvPjxyZWN0IHg9XCI5XCIgeT1cIjEzXCIgd2lkdGg9XCI2XCIgaGVpZ2h0PVwiNlwiIHJ4PVwiMVwiLz48L3N2Zz5gO1xuICAgIGNhc2UgJ2JyZWFkJzpcbiAgICAgIHJldHVybiBgPHN2ZyAke3N9IHN0eWxlPVwiY29sb3I6I2Y1OWUwYlwiPjxwYXRoIGQ9XCJNNCAxM2E4IDUgMCAwIDEgMTYgMHY0YTIgMiAwIDAgMS0yIDJINmEyIDIgMCAwIDEtMi0ydi00elwiLz48cGF0aCBkPVwiTTkgMTBsLTEgM200LTMtMSAzbTQtMy0xIDNcIi8+PC9zdmc+YDtcbiAgICBjYXNlICdhcHBsZV9qdWljZSc6XG4gICAgY2FzZSAnYXBwbGVfY2lkZXInOlxuICAgIGNhc2UgJ29yYW5nZV9qdWljZSc6XG4gICAgY2FzZSAnZ2luZ2VyX2JlZXInOlxuICAgICAgcmV0dXJuIGA8c3ZnICR7c30gc3R5bGU9XCJjb2xvcjojZmFjYzE1XCI+PHBhdGggZD1cIk04IDRoOHYzbDIgNHY5SDZ2LTlsMi00VjR6XCIvPjxwYXRoIGQ9XCJNNiAxNGgxMlwiLz48L3N2Zz5gO1xuICAgIGNhc2UgJ2NvZmZlZSc6XG4gICAgICByZXR1cm4gYDxzdmcgJHtzfSBzdHlsZT1cImNvbG9yOiNmNTllMGJcIj48cGF0aCBkPVwiTTQgMTBoMTJ2NmE0IDQgMCAwIDEtNCA0SDhhNCA0IDAgMCAxLTQtNHYtNnpcIi8+PHBhdGggZD1cIk0xNiAxMWgyYTIgMiAwIDAgMSAwIDRoLTJcIi8+PHBhdGggZD1cIk04IDZWNG00IDJWNFwiLz48L3N2Zz5gO1xuICAgIGNhc2UgJ2Nob2NvbGF0ZSc6XG4gICAgICByZXR1cm4gYDxzdmcgJHtzfSBzdHlsZT1cImNvbG9yOiNiNDUzMDlcIj48cmVjdCB4PVwiNVwiIHk9XCI0XCIgd2lkdGg9XCIxNFwiIGhlaWdodD1cIjE2XCIgcng9XCIyXCIvPjxwYXRoIGQ9XCJNNSAxMGgxNE01IDE1aDE0TTEyIDR2MTZcIi8+PC9zdmc+YDtcbiAgICBkZWZhdWx0OiB7XG4gICAgICBjb25zdCBkZWYgPSBSRVNPVVJDRVNbaWRdO1xuICAgICAgY29uc3QgY29sb3IgPSBkZWY/LmNvbG9yID8/ICcjMzhiZGY4JztcbiAgICAgIHN3aXRjaCAoZGVmPy5jYXRlZ29yeSkge1xuICAgICAgICBjYXNlICdyZXNlYXJjaCc6XG4gICAgICAgICAgcmV0dXJuIGA8c3ZnICR7c30gc3R5bGU9XCJjb2xvcjojYTc4YmZhXCI+PGNpcmNsZSBjeD1cIjEyXCIgY3k9XCIxMlwiIHI9XCIzXCIvPjxwYXRoIGQ9XCJNMTIgM3YzbTAgMTJ2M00zIDEyaDNtMTIgMGgzTTUuNiA1LjZsMi4xIDIuMW04LjYgOC42IDIuMSAyLjFNMTguNCA1LjZsLTIuMSAyLjFNNy43IDE2LjNsLTIuMSAyLjFcIi8+PC9zdmc+YDtcbiAgICAgICAgY2FzZSAnYWVyb3NwYWNlJzpcbiAgICAgICAgICByZXR1cm4gYDxzdmcgJHtzfSBzdHlsZT1cImNvbG9yOiM4MThjZjhcIj48cGF0aCBkPVwiTTEyIDNjMi41IDIuNSAzLjUgNiAzLjUgOS41TDE4IDE1bC0zLjUtMS0yLjUgNC0yLjUtNEw2IDE1bDIuNS0yLjVDOC41IDkgOS41IDUuNSAxMiAzelwiLz48L3N2Zz5gO1xuICAgICAgICBjYXNlICdhdXRvbW90aXZlJzpcbiAgICAgICAgICByZXR1cm4gYDxzdmcgJHtzfSBzdHlsZT1cImNvbG9yOiNmNDNmNWVcIj48cGF0aCBkPVwiTTQgMTZoMTZ2LTRsLTItNEg2bC0yIDR2NHpcIi8+PGNpcmNsZSBjeD1cIjcuNVwiIGN5PVwiMTdcIiByPVwiMS41XCIvPjxjaXJjbGUgY3g9XCIxNi41XCIgY3k9XCIxN1wiIHI9XCIxLjVcIi8+PC9zdmc+YDtcbiAgICAgICAgY2FzZSAnZWxlY3Ryb25pY3MnOlxuICAgICAgICAgIHJldHVybiBgPHN2ZyAke3N9IHN0eWxlPVwiY29sb3I6IzIyZDNlZVwiPjxyZWN0IHg9XCI2XCIgeT1cIjZcIiB3aWR0aD1cIjEyXCIgaGVpZ2h0PVwiMTJcIiByeD1cIjJcIi8+PHBhdGggZD1cIk05IDJ2NE0xNSAydjRNOSAxOHY0TTE1IDE4djRcIi8+PC9zdmc+YDtcbiAgICAgICAgY2FzZSAnZmFzaGlvbic6XG4gICAgICAgICAgcmV0dXJuIGA8c3ZnICR7c30gc3R5bGU9XCJjb2xvcjojZjQ3MmI2XCI+PHBhdGggZD1cIk04IDRsNCAzIDQtMyA0IDQtMyAzdjlIN3YtOUw0IDhsNC00elwiLz48L3N2Zz5gO1xuICAgICAgICBjYXNlICdjb25zdHJ1Y3Rpb24nOlxuICAgICAgICAgIHJldHVybiBgPHN2ZyAke3N9IHN0eWxlPVwiY29sb3I6I2ZiOTIzY1wiPjxyZWN0IHg9XCIzXCIgeT1cIjZcIiB3aWR0aD1cIjhcIiBoZWlnaHQ9XCI1XCIgcng9XCIxXCIvPjxyZWN0IHg9XCIxM1wiIHk9XCI2XCIgd2lkdGg9XCI4XCIgaGVpZ2h0PVwiNVwiIHJ4PVwiMVwiLz48cmVjdCB4PVwiN1wiIHk9XCIxM1wiIHdpZHRoPVwiMTBcIiBoZWlnaHQ9XCI1XCIgcng9XCIxXCIvPjwvc3ZnPmA7XG4gICAgICAgIGNhc2UgJ21hdGVyaWFscyc6XG4gICAgICAgICAgcmV0dXJuIGA8c3ZnICR7c30gc3R5bGU9XCJjb2xvcjojOTRhM2I4XCI+PHBvbHlnb24gcG9pbnRzPVwiMTIgMyAyMCA3LjUgMjAgMTYuNSAxMiAyMSA0IDE2LjUgNCA3LjUgMTIgM1wiLz48L3N2Zz5gO1xuICAgICAgICBjYXNlICdzZWFzb25hbCc6XG4gICAgICAgICAgcmV0dXJuIGA8c3ZnICR7c30gc3R5bGU9XCJjb2xvcjojZmFjYzE1XCI+PHBvbHlnb24gcG9pbnRzPVwiMTIgMiAxNSA5IDIyIDkgMTYuNSAxMy41IDE4LjUgMjEgMTIgMTYuNSA1LjUgMjEgNy41IDEzLjUgMiA5IDkgOSAxMiAyXCIvPjwvc3ZnPmA7XG4gICAgICAgIGNhc2UgJ2Zvb2QnOlxuICAgICAgICAgIHJldHVybiBgPHN2ZyAke3N9IHN0eWxlPVwiY29sb3I6I2Y1OWUwYlwiPjxjaXJjbGUgY3g9XCIxMlwiIGN5PVwiMTNcIiByPVwiN1wiLz48cGF0aCBkPVwiTTggMTNoOE0xMiA2VjRcIi8+PC9zdmc+YDtcbiAgICAgICAgY2FzZSAnYWdyaWN1bHR1cmUnOlxuICAgICAgICAgIHJldHVybiBgPHN2ZyAke3N9IHN0eWxlPVwiY29sb3I6IzRhZGU4MFwiPjxwYXRoIGQ9XCJNMTIgMjBWOFwiLz48cGF0aCBkPVwiTTEyIDEzYy00IDAtNi0zLTYtNiAzIDAgNiAyIDYgNnpcIi8+PHBhdGggZD1cIk0xMiAxMWM0IDAgNi0zIDYtNi0zIDAtNiAyLTYgNnpcIi8+PC9zdmc+YDtcbiAgICAgICAgZGVmYXVsdDpcbiAgICAgICAgICByZXR1cm4gYDxzdmcgJHtzfSBzdHlsZT1cImNvbG9yOiR7Y29sb3J9XCI+PGNpcmNsZSBjeD1cIjEyXCIgY3k9XCIxMlwiIHI9XCI3XCIvPjxjaXJjbGUgY3g9XCIxMlwiIGN5PVwiMTJcIiByPVwiMi41XCIvPjwvc3ZnPmA7XG4gICAgICB9XG4gICAgfVxuICB9XG59XG5cbmV4cG9ydCBmdW5jdGlvbiBzcGFya2xpbmVTdmcoaGlzdG9yeTogbnVtYmVyW10sIHBvc2l0aXZlOiBib29sZWFuKTogc3RyaW5nIHtcbiAgaWYgKGhpc3RvcnkubGVuZ3RoIDwgMikgcmV0dXJuICcnO1xuICBjb25zdCB3ID0gMTQwO1xuICBjb25zdCBoID0gMzY7XG4gIGNvbnN0IG1pbiA9IE1hdGgubWluKC4uLmhpc3RvcnkpO1xuICBjb25zdCBtYXggPSBNYXRoLm1heCguLi5oaXN0b3J5KTtcbiAgY29uc3Qgc3BhbiA9IE1hdGgubWF4KDAuMDAxLCBtYXggLSBtaW4pO1xuICBjb25zdCBwdHMgPSBoaXN0b3J5XG4gICAgLm1hcCgodiwgaSkgPT4ge1xuICAgICAgY29uc3QgeCA9IChpIC8gKGhpc3RvcnkubGVuZ3RoIC0gMSkpICogKHcgLSA0KSArIDI7XG4gICAgICBjb25zdCB5ID0gaCAtIDQgLSAoKHYgLSBtaW4pIC8gc3BhbikgKiAoaCAtIDgpO1xuICAgICAgcmV0dXJuIGAke3gudG9GaXhlZCgxKX0sJHt5LnRvRml4ZWQoMSl9YDtcbiAgICB9KVxuICAgIC5qb2luKCcgJyk7XG4gIGNvbnN0IHN0cm9rZSA9IHBvc2l0aXZlID8gJyMxMGI5ODEnIDogJyNmNDNmNWUnO1xuICByZXR1cm4gYDxzdmcgd2lkdGg9XCIke3d9XCIgaGVpZ2h0PVwiJHtofVwiIHZpZXdCb3g9XCIwIDAgJHt3fSAke2h9XCIgc3R5bGU9XCJkaXNwbGF5OmJsb2NrO292ZXJmbG93OnZpc2libGVcIj5cbiAgICA8cG9seWxpbmUgZmlsbD1cIm5vbmVcIiBzdHJva2U9XCIke3N0cm9rZX1cIiBzdHJva2Utd2lkdGg9XCIyXCIgc3Ryb2tlLWxpbmVjYXA9XCJyb3VuZFwiIHN0cm9rZS1saW5lam9pbj1cInJvdW5kXCIgcG9pbnRzPVwiJHtwdHN9XCIgLz5cbiAgPC9zdmc+YDtcbn1cbiIsICJpbXBvcnQge1xuICBCVUlMRElOR19MSVNULFxuICBCVUlMRElOR1MsXG4gIFBBUlRORVJTLFxuICBSRVNPVVJDRV9MSVNULFxuICBSRVNPVVJDRVMsXG4gIFJPTEVfTUVUQSxcbiAgcXVhbGl0eU11bHRpcGxpZXIsXG4gIHJlc2VhcmNoQ29zdEZvclF1YWxpdHksXG59IGZyb20gJy4uL2RhdGEvY2F0YWxvZyc7XG5pbXBvcnQgeyBidWlsZGluZ0ljb25TdmcsIHJlc291cmNlSWNvblN2Zywgc3BhcmtsaW5lU3ZnIH0gZnJvbSAnLi4vaWNvbnMnO1xuaW1wb3J0IHtcbiAgZXN0aW1hdGVDb250cmFjdEFjY2VwdGFuY2UsXG4gIGVzdGltYXRlUmV0YWlsVW5pdHNQZXJIb3VyLFxuICBnZXRBY2FkZW15RXhlY0JvbnVzLFxuICBnZXRCYW5rVXBrZWVwUmVkdWN0aW9uLFxuICBnZXRCdWlsZGluZ1ZhbHVlLFxuICBnZXRDb21wYW55VmFsdWUsXG4gIGdldEludmVudG9yeVZhbHVlLFxuICBnZXRMb3RRdHksXG4gIGdldE1hcmtldEZlZVJhdGUsXG4gIGdldE5ldFdvcnRoLFxuICBnZXRQcm9kdWN0aW9uU3BlZWRNdWx0LFxuICBnZXRSZENvc3RNdWx0LFxuICBnZXRSZFNwZWVkTXVsdCxcbiAgZ2V0UmVjcmVhdGlvblNwZWVkQm9udXMsXG4gIGdldFJldGFpbE1hcmdpbkJvbnVzLFxuICBnZXRSZXRhaWxTcGVlZE11bHQsXG4gIGdldFNwb3RQcmljZSxcbiAgZ2V0U3RvY2tRdHksXG4gIGdldFRvdGFsUmVzZWFyY2hQb2ludHMsXG4gIGdldFVwZ3JhZGVDb3N0LFxuICBnZXRVcGtlZXBNdWx0LFxufSBmcm9tICcuLi9zaW0vZW5naW5lJztcbmltcG9ydCB0eXBlIHtcbiAgQnVpbGRpbmdDYXRlZ29yeSxcbiAgQnVpbGRpbmdEZWYsXG4gIENvbnRyYWN0RGlyZWN0aW9uLFxuICBFeGVjdXRpdmVSb2xlLFxuICBHYW1lU3RhdGUsXG4gIFJlc291cmNlQ2F0ZWdvcnksXG4gIFJlc291cmNlSWQsXG4gIFRhYklkLFxufSBmcm9tICcuLi90eXBlcyc7XG5cbmV4cG9ydCBpbnRlcmZhY2UgVWlEcmFmdCB7XG4gIGJ1aWxkQ2F0ZWdvcnk6ICdBbGwnIHwgQnVpbGRpbmdDYXRlZ29yeTtcbiAgYnVpbGRTZWFyY2g6IHN0cmluZztcbiAgcHJvZEJhdGNoZXM6IG51bWJlcjtcbiAgcHJvZFF1YWxpdHk6IG51bWJlcjtcbiAgcmV0YWlsSXRlbUtleTogc3RyaW5nOyAvLyBgJHtpdGVtSWR9OiR7cXVhbGl0eX1gXG4gIHJldGFpbFF0eTogbnVtYmVyO1xuICByZXRhaWxQcmljZTogbnVtYmVyO1xuICBtYXJrZXRDYXRlZ29yeTogc3RyaW5nO1xuICBtYXJrZXRTZWFyY2g6IHN0cmluZztcbiAgbWFya2V0UXR5OiBudW1iZXI7XG4gIHJkQ2F0ZWdvcnk6IHN0cmluZztcbiAgcmRTZWFyY2g6IHN0cmluZztcbiAgY29udHJhY3RQYXJ0bmVyOiBzdHJpbmc7XG4gIGNvbnRyYWN0RGlyZWN0aW9uOiBDb250cmFjdERpcmVjdGlvbjtcbiAgY29udHJhY3RJdGVtOiBSZXNvdXJjZUlkO1xuICBjb250cmFjdFF1YWxpdHk6IG51bWJlcjtcbiAgY29udHJhY3RRdHk6IG51bWJlcjtcbiAgY29udHJhY3RQcmljZTogbnVtYmVyO1xufVxuXG5leHBvcnQgZnVuY3Rpb24gY3JlYXRlSW5pdGlhbERyYWZ0KCk6IFVpRHJhZnQge1xuICByZXR1cm4ge1xuICAgIGJ1aWxkQ2F0ZWdvcnk6ICdBbGwnLFxuICAgIGJ1aWxkU2VhcmNoOiAnJyxcbiAgICBwcm9kQmF0Y2hlczogMixcbiAgICBwcm9kUXVhbGl0eTogMCxcbiAgICByZXRhaWxJdGVtS2V5OiAnYXBwbGVzOjAnLFxuICAgIHJldGFpbFF0eTogNDAsXG4gICAgcmV0YWlsUHJpY2U6IDQuMSxcbiAgICBtYXJrZXRDYXRlZ29yeTogJ2FsbCcsXG4gICAgbWFya2V0U2VhcmNoOiAnJyxcbiAgICBtYXJrZXRRdHk6IDUwLFxuICAgIHJkQ2F0ZWdvcnk6ICdhbGwnLFxuICAgIHJkU2VhcmNoOiAnJyxcbiAgICBjb250cmFjdFBhcnRuZXI6IFBBUlRORVJTWzJdLmlkLFxuICAgIGNvbnRyYWN0RGlyZWN0aW9uOiAnYnV5X2Zyb21fcGxheWVyJyxcbiAgICBjb250cmFjdEl0ZW06ICdhcHBsZXMnLFxuICAgIGNvbnRyYWN0UXVhbGl0eTogMCxcbiAgICBjb250cmFjdFF0eTogNDAsXG4gICAgY29udHJhY3RQcmljZTogMy42NSxcbiAgfTtcbn1cblxuZXhwb3J0IGZ1bmN0aW9uIGZtdE1vbmV5KG46IG51bWJlcik6IHN0cmluZyB7XG4gIGNvbnN0IGFicyA9IE1hdGguYWJzKG4pO1xuICBjb25zdCBzaWduID0gbiA8IDAgPyAnLScgOiAnJztcbiAgaWYgKGFicyA+PSAxXzAwMF8wMDApIHJldHVybiBgJHtzaWdufSQkeyhhYnMgLyAxXzAwMF8wMDApLnRvRml4ZWQoMil9TWA7XG4gIGlmIChhYnMgPj0gMTBfMDAwKSByZXR1cm4gYCR7c2lnbn0kJHtNYXRoLnJvdW5kKGFicykudG9Mb2NhbGVTdHJpbmcoKX1gO1xuICByZXR1cm4gYCR7c2lnbn0kJHthYnMudG9Mb2NhbGVTdHJpbmcodW5kZWZpbmVkLCB7XG4gICAgbWluaW11bUZyYWN0aW9uRGlnaXRzOiAyLFxuICAgIG1heGltdW1GcmFjdGlvbkRpZ2l0czogMixcbiAgfSl9YDtcbn1cblxuZnVuY3Rpb24gZm10Q2xvY2soZGF5OiBudW1iZXIsIGhvdXI6IG51bWJlcik6IHN0cmluZyB7XG4gIGNvbnN0IGggPSBNYXRoLmZsb29yKGhvdXIpICUgMjQ7XG4gIGNvbnN0IG0gPSBNYXRoLmZsb29yKChob3VyIC0gTWF0aC5mbG9vcihob3VyKSkgKiA2MCk7XG4gIHJldHVybiBgRGF5ICR7ZGF5fSBcdTAwQjcgJHtTdHJpbmcoaCkucGFkU3RhcnQoMiwgJzAnKX06JHtTdHJpbmcobSkucGFkU3RhcnQoMiwgJzAnKX1gO1xufVxuXG5mdW5jdGlvbiByZW5kZXJCdWlsZGluZ1RodW1iKGRlZjogQnVpbGRpbmdEZWYsIGxhcmdlID0gZmFsc2UpOiBzdHJpbmcge1xuICBpZiAoZGVmLmhhc1RleHR1cmUpIHtcbiAgICByZXR1cm4gYDxpbWcgY2xhc3M9XCJibGRnLXRodW1iICR7bGFyZ2UgPyAnbGcnIDogJyd9XCIgc3JjPVwiYXNzZXRzL2J1aWxkaW5ncy8ke2RlZi50eXBlfS5wbmdcIiBhbHQ9XCIke2RlZi5uYW1lfVwiIC8+YDtcbiAgfVxuICByZXR1cm4gYDxkaXYgY2xhc3M9XCJibGRnLXRodW1iLWljb24gJHtsYXJnZSA/ICdsZycgOiAnJ31cIiBzdHlsZT1cImJvcmRlci1jb2xvcjoke2RlZi5jb2xvcn02NjtiYWNrZ3JvdW5kOnJhZGlhbC1ncmFkaWVudChjaXJjbGUgYXQgNTAlIDU1JSwgJHtkZWYuY29sb3J9MjgsIHJnYmEoNywxMSwyMCwwLjkyKSlcIj4ke2J1aWxkaW5nSWNvblN2ZyhkZWYudHlwZSwgbGFyZ2UgPyAyOCA6IDIyKX08L2Rpdj5gO1xufVxuXG4vLyBUcmFjayBzdHJ1Y3R1cmFsIHJlbmRlciBzaWduYXR1cmVzIHRvIGVsaW1pbmF0ZSBwZXJpb2RpYyBpbm5lckhUTUwgZmxpY2tlcmluZ1xubGV0IGxhc3RUb3BiYXJLZXkgPSAnJztcbmxldCBsYXN0TmF2YmFyS2V5ID0gJyc7XG5sZXQgbGFzdE9uYm9hcmRpbmdLZXkgPSAnJztcbmxldCBsYXN0SW5zcGVjdG9yS2V5ID0gJyc7XG5cbmV4cG9ydCBmdW5jdGlvbiByZXNldFJlbmRlckNhY2hlcygpOiB2b2lkIHtcbiAgbGFzdFRvcGJhcktleSA9ICcnO1xuICBsYXN0TmF2YmFyS2V5ID0gJyc7XG4gIGxhc3RPbmJvYXJkaW5nS2V5ID0gJyc7XG4gIGxhc3RJbnNwZWN0b3JLZXkgPSAnJztcbn1cblxuZXhwb3J0IGZ1bmN0aW9uIHJlbmRlclRvcGJhcihlbDogSFRNTEVsZW1lbnQsIHM6IEdhbWVTdGF0ZSwgbXV0ZWQ6IGJvb2xlYW4pOiB2b2lkIHtcbiAgY29uc3QgY29tcFZhbCA9IGdldENvbXBhbnlWYWx1ZShzKTtcbiAgY29uc3QgbmV0V29ydGggPSBnZXROZXRXb3J0aChzKTtcbiAgY29uc3Qgc3RydWN0S2V5ID0gYCR7cy5zcGVlZH06JHttdXRlZCA/IDEgOiAwfWA7XG4gIGlmIChsYXN0VG9wYmFyS2V5ID09PSBzdHJ1Y3RLZXkgJiYgZWwucXVlcnlTZWxlY3RvcignI3RiLWNhc2gnKSkge1xuICAgIGNvbnN0IGNhc2hFbCA9IGVsLnF1ZXJ5U2VsZWN0b3IoJyN0Yi1jYXNoJyk7XG4gICAgY29uc3QgdmFsRWwgPSBlbC5xdWVyeVNlbGVjdG9yKCcjdGItdmFsJyk7XG4gICAgY29uc3QgbmV0RWwgPSBlbC5xdWVyeVNlbGVjdG9yKCcjdGItbmV0Jyk7XG4gICAgY29uc3QgY2xrRWwgPSBlbC5xdWVyeVNlbGVjdG9yKCcjdGItY2xvY2snKTtcbiAgICBpZiAoY2FzaEVsKSBjYXNoRWwudGV4dENvbnRlbnQgPSBmbXRNb25leShzLmNhc2gpO1xuICAgIGlmICh2YWxFbCkgdmFsRWwudGV4dENvbnRlbnQgPSBmbXRNb25leShjb21wVmFsKTtcbiAgICBpZiAobmV0RWwpIG5ldEVsLnRleHRDb250ZW50ID0gZm10TW9uZXkobmV0V29ydGgpO1xuICAgIGlmIChjbGtFbCkgY2xrRWwudGV4dENvbnRlbnQgPSBmbXRDbG9jayhzLmRheSwgcy5ob3VyKTtcbiAgICByZXR1cm47XG4gIH1cbiAgbGFzdFRvcGJhcktleSA9IHN0cnVjdEtleTtcbiAgZWwuaW5uZXJIVE1MID0gYFxuICAgIDxkaXYgY2xhc3M9XCJicmFuZC1ncm91cFwiPlxuICAgICAgPGRpdiBjbGFzcz1cImJyYW5kLWxvZ29cIj5BPC9kaXY+XG4gICAgICA8ZGl2PlxuICAgICAgICA8ZGl2IGNsYXNzPVwiYnJhbmQtbmFtZVwiPkFQRVggU1VQUExZPC9kaXY+XG4gICAgICAgIDxkaXYgY2xhc3M9XCJicmFuZC1zdWJcIj5JbmR1c3RyaWFsICZhbXA7IFJldGFpbCBFeGNoYW5nZTwvZGl2PlxuICAgICAgPC9kaXY+XG4gICAgPC9kaXY+XG5cbiAgICA8ZGl2IGNsYXNzPVwibWV0cmljcy1zdHJpcFwiPlxuICAgICAgPGRpdiBjbGFzcz1cIm1ldHJpYy1waWxsXCI+XG4gICAgICAgIDxzcGFuIGNsYXNzPVwibWV0cmljLWxhYmVsXCI+Q2FzaDwvc3Bhbj5cbiAgICAgICAgPHNwYW4gY2xhc3M9XCJtZXRyaWMtdmFsIGNhc2hcIiBpZD1cInRiLWNhc2hcIj4ke2ZtdE1vbmV5KHMuY2FzaCl9PC9zcGFuPlxuICAgICAgPC9kaXY+XG4gICAgICA8ZGl2IGNsYXNzPVwibWV0cmljLXBpbGxcIj5cbiAgICAgICAgPHNwYW4gY2xhc3M9XCJtZXRyaWMtbGFiZWxcIj5Db21wYW55IFZhbHVlPC9zcGFuPlxuICAgICAgICA8c3BhbiBjbGFzcz1cIm1ldHJpYy12YWwgdmFsXCIgaWQ9XCJ0Yi12YWxcIj4ke2ZtdE1vbmV5KGNvbXBWYWwpfTwvc3Bhbj5cbiAgICAgIDwvZGl2PlxuICAgICAgPGRpdiBjbGFzcz1cIm1ldHJpYy1waWxsXCI+XG4gICAgICAgIDxzcGFuIGNsYXNzPVwibWV0cmljLWxhYmVsXCI+TmV0IFdvcnRoPC9zcGFuPlxuICAgICAgICA8c3BhbiBjbGFzcz1cIm1ldHJpYy12YWwgbmV0XCIgaWQ9XCJ0Yi1uZXRcIj4ke2ZtdE1vbmV5KG5ldFdvcnRoKX08L3NwYW4+XG4gICAgICA8L2Rpdj5cbiAgICA8L2Rpdj5cblxuICAgIDxkaXYgY2xhc3M9XCJjb250cm9scy1ncm91cFwiPlxuICAgICAgPGRpdiBjbGFzcz1cImNsb2NrLWJveFwiIGlkPVwidGItY2xvY2tcIj4ke2ZtdENsb2NrKHMuZGF5LCBzLmhvdXIpfTwvZGl2PlxuICAgICAgPGRpdiBjbGFzcz1cInNwZWVkLWdyb3VwXCIgcm9sZT1cImdyb3VwXCIgYXJpYS1sYWJlbD1cIlNpbXVsYXRpb24gU3BlZWRcIj5cbiAgICAgICAgPGJ1dHRvbiBjbGFzcz1cInNwZWVkLWJ0biBwYXVzZWQgJHtzLnNwZWVkID09PSAwID8gJ2FjdGl2ZScgOiAnJ31cIiBkYXRhLWFjdGlvbj1cInNldC1zcGVlZFwiIGRhdGEtc3BlZWQ9XCIwXCIgdGl0bGU9XCJQYXVzZVwiPklJPC9idXR0b24+XG4gICAgICAgIDxidXR0b24gY2xhc3M9XCJzcGVlZC1idG4gJHtzLnNwZWVkID09PSAxID8gJ2FjdGl2ZScgOiAnJ31cIiBkYXRhLWFjdGlvbj1cInNldC1zcGVlZFwiIGRhdGEtc3BlZWQ9XCIxXCIgdGl0bGU9XCIxeCBTcGVlZFwiPjF4PC9idXR0b24+XG4gICAgICAgIDxidXR0b24gY2xhc3M9XCJzcGVlZC1idG4gJHtzLnNwZWVkID09PSAyID8gJ2FjdGl2ZScgOiAnJ31cIiBkYXRhLWFjdGlvbj1cInNldC1zcGVlZFwiIGRhdGEtc3BlZWQ9XCIyXCIgdGl0bGU9XCIyeCBTcGVlZFwiPjJ4PC9idXR0b24+XG4gICAgICAgIDxidXR0b24gY2xhc3M9XCJzcGVlZC1idG4gJHtzLnNwZWVkID09PSA0ID8gJ2FjdGl2ZScgOiAnJ31cIiBkYXRhLWFjdGlvbj1cInNldC1zcGVlZFwiIGRhdGEtc3BlZWQ9XCI0XCIgdGl0bGU9XCI0eCBTcGVlZFwiPjR4PC9idXR0b24+XG4gICAgICA8L2Rpdj5cbiAgICAgIDxidXR0b24gY2xhc3M9XCJpY29uLWJ0blwiIGRhdGEtYWN0aW9uPVwidG9nZ2xlLW11dGVcIiB0aXRsZT1cIiR7bXV0ZWQgPyAnVW5tdXRlIEF1ZGlvJyA6ICdNdXRlIEF1ZGlvJ31cIiBhcmlhLWxhYmVsPVwiJHttdXRlZCA/ICdVbm11dGUgQXVkaW8nIDogJ011dGUgQXVkaW8nfVwiPiR7XG4gICAgICAgIG11dGVkXG4gICAgICAgICAgPyBgPHN2ZyB3aWR0aD1cIjE2XCIgaGVpZ2h0PVwiMTZcIiB2aWV3Qm94PVwiMCAwIDI0IDI0XCIgZmlsbD1cIm5vbmVcIiBzdHJva2U9XCJjdXJyZW50Q29sb3JcIiBzdHJva2Utd2lkdGg9XCIyXCIgc3Ryb2tlLWxpbmVjYXA9XCJyb3VuZFwiIHN0cm9rZS1saW5lam9pbj1cInJvdW5kXCI+PHBhdGggZD1cIk0xMSA1TDYgOUgydjZoNGw1IDRWNXpcIi8+PGxpbmUgeDE9XCIyM1wiIHkxPVwiOVwiIHgyPVwiMTdcIiB5Mj1cIjE1XCIvPjxsaW5lIHgxPVwiMTdcIiB5MT1cIjlcIiB4Mj1cIjIzXCIgeTI9XCIxNVwiLz48L3N2Zz5gXG4gICAgICAgICAgOiBgPHN2ZyB3aWR0aD1cIjE2XCIgaGVpZ2h0PVwiMTZcIiB2aWV3Qm94PVwiMCAwIDI0IDI0XCIgZmlsbD1cIm5vbmVcIiBzdHJva2U9XCJjdXJyZW50Q29sb3JcIiBzdHJva2Utd2lkdGg9XCIyXCIgc3Ryb2tlLWxpbmVjYXA9XCJyb3VuZFwiIHN0cm9rZS1saW5lam9pbj1cInJvdW5kXCI+PHBhdGggZD1cIk0xMSA1TDYgOUgydjZoNGw1IDRWNXpcIi8+PHBhdGggZD1cIk0xNS41NCA4LjQ2YTUgNSAwIDAgMSAwIDcuMDdcIi8+PHBhdGggZD1cIk0xOS4wNyA0LjkzYTEwIDEwIDAgMCAxIDAgMTQuMTRcIi8+PC9zdmc+YFxuICAgICAgfTwvYnV0dG9uPlxuICAgICAgPGJ1dHRvbiBjbGFzcz1cImljb24tYnRuXCIgZGF0YS1hY3Rpb249XCJ0b2dnbGUtZ3VpZGVcIiB0aXRsZT1cIlF1aWNrLVN0YXJ0IEd1aWRlXCI+PzwvYnV0dG9uPlxuICAgIDwvZGl2PlxuICBgO1xufVxuXG5leHBvcnQgZnVuY3Rpb24gcmVuZGVyTmF2YmFyKGVsOiBIVE1MRWxlbWVudCwgczogR2FtZVN0YXRlKTogdm9pZCB7XG4gIGNvbnN0IGFjdGl2ZVBsb3RzID0gcy5wbG90cy5maWx0ZXIoKHApID0+IHAucHJvZHVjdGlvbiB8fCBwLnJldGFpbCkubGVuZ3RoO1xuICBjb25zdCBpbmNvbWluZ0NvbnRyYWN0cyA9IHMuY29udHJhY3RzLmZpbHRlcigoYykgPT4gYy5zdGF0dXMgPT09ICdpbmNvbWluZycpLmxlbmd0aDtcbiAgY29uc3QgZXhlY0NvdW50ID0gT2JqZWN0LnZhbHVlcyhzLmV4ZWN1dGl2ZXMpLmZpbHRlcihCb29sZWFuKS5sZW5ndGg7XG4gIGNvbnN0IG5hdktleSA9IGAke3Muc2VsZWN0ZWRUYWJ9OiR7YWN0aXZlUGxvdHN9OiR7cy5pbnZlbnRvcnkubGVuZ3RofToke2luY29taW5nQ29udHJhY3RzfToke3MuYWN0aXZlUmVzZWFyY2ggPyAxIDogMH06JHtleGVjQ291bnR9YDtcbiAgaWYgKG5hdktleSA9PT0gbGFzdE5hdmJhcktleSkgcmV0dXJuO1xuICBsYXN0TmF2YmFyS2V5ID0gbmF2S2V5O1xuXG4gIGNvbnN0IHRhYnM6IHsgaWQ6IFRhYklkOyBsYWJlbDogc3RyaW5nOyBiYWRnZT86IHN0cmluZzsgYW1iZXI/OiBib29sZWFuIH1bXSA9IFtcbiAgICB7IGlkOiAnbWFwJywgbGFiZWw6ICdNYXAgKEhRKScsIGJhZGdlOiBhY3RpdmVQbG90cyA+IDAgPyBgJHthY3RpdmVQbG90c31gIDogdW5kZWZpbmVkIH0sXG4gICAgeyBpZDogJ3dhcmVob3VzZScsIGxhYmVsOiAnV2FyZWhvdXNlJywgYmFkZ2U6IGAke3MuaW52ZW50b3J5Lmxlbmd0aH1gIH0sXG4gICAgeyBpZDogJ21hcmtldCcsIGxhYmVsOiAnU3BvdCBNYXJrZXQnIH0sXG4gICAge1xuICAgICAgaWQ6ICdjb250cmFjdHMnLFxuICAgICAgbGFiZWw6ICdCMkIgQ29udHJhY3RzJyxcbiAgICAgIGJhZGdlOiBpbmNvbWluZ0NvbnRyYWN0cyA+IDAgPyBgJHtpbmNvbWluZ0NvbnRyYWN0c31gIDogdW5kZWZpbmVkLFxuICAgICAgYW1iZXI6IHRydWUsXG4gICAgfSxcbiAgICB7IGlkOiAncmQnLCBsYWJlbDogJ1ImRCAmIFF1YWxpdHknLCBiYWRnZTogcy5hY3RpdmVSZXNlYXJjaCA/ICcxJyA6IHVuZGVmaW5lZCB9LFxuICAgIHsgaWQ6ICdleGVjdXRpdmVzJywgbGFiZWw6ICdFeGVjdXRpdmVzJywgYmFkZ2U6IGAke2V4ZWNDb3VudH0vNGAgfSxcbiAgXTtcblxuICBlbC5pbm5lckhUTUwgPSB0YWJzXG4gICAgLm1hcChcbiAgICAgICh0KSA9PiBgXG4gICAgICA8YnV0dG9uIGNsYXNzPVwibmF2LXRhYiAke3Muc2VsZWN0ZWRUYWIgPT09IHQuaWQgPyAnYWN0aXZlJyA6ICcnfVwiIGRhdGEtYWN0aW9uPVwic2VsZWN0LXRhYlwiIGRhdGEtdGFiPVwiJHt0LmlkfVwiPlxuICAgICAgICA8c3Bhbj4ke3QubGFiZWx9PC9zcGFuPlxuICAgICAgICAke3QuYmFkZ2UgPyBgPHNwYW4gY2xhc3M9XCJuYXYtYmFkZ2UgJHt0LmFtYmVyID8gJ2FtYmVyJyA6ICcnfVwiPiR7dC5iYWRnZX08L3NwYW4+YCA6ICcnfVxuICAgICAgPC9idXR0b24+XG4gICAgYFxuICAgIClcbiAgICAuam9pbignJyk7XG59XG5cbmV4cG9ydCBmdW5jdGlvbiByZW5kZXJPbmJvYXJkaW5nKGVsOiBIVE1MRWxlbWVudCwgczogR2FtZVN0YXRlKTogdm9pZCB7XG4gIGNvbnN0IG9iID0gcy5vbmJvYXJkaW5nO1xuICBjb25zdCBhbGxEb25lID0gb2Iuc3RhcnRlZFByb2R1Y3Rpb24gJiYgb2Iuc3RhcnRlZFJldGFpbCAmJiBvYi50cmFkZWRTcG90ICYmIG9iLnNpZ25lZENvbnRyYWN0O1xuICBjb25zdCBvYktleSA9IGAke29iLmRpc21pc3NlZCA/IDEgOiAwfToke29iLnN0YXJ0ZWRQcm9kdWN0aW9uID8gMSA6IDB9OiR7b2Iuc3RhcnRlZFJldGFpbCA/IDEgOiAwfToke29iLnRyYWRlZFNwb3QgPyAxIDogMH06JHtvYi5zaWduZWRDb250cmFjdCA/IDEgOiAwfWA7XG4gIGlmIChvYktleSA9PT0gbGFzdE9uYm9hcmRpbmdLZXkpIHJldHVybjtcbiAgbGFzdE9uYm9hcmRpbmdLZXkgPSBvYktleTtcblxuICBpZiAob2IuZGlzbWlzc2VkIHx8IGFsbERvbmUpIHtcbiAgICBlbC5jbGFzc0xpc3QuYWRkKCdoaWRkZW4nKTtcbiAgICByZXR1cm47XG4gIH1cbiAgZWwuY2xhc3NMaXN0LnJlbW92ZSgnaGlkZGVuJyk7XG4gIGVsLmlubmVySFRNTCA9IGBcbiAgICA8ZGl2IGNsYXNzPVwib25ib2FyZGluZy1zdGVwc1wiPlxuICAgICAgPHN0cm9uZyBzdHlsZT1cImNvbG9yOnZhcigtLWN5YW4pO2ZvbnQtc2l6ZToxMnB4O2xldHRlci1zcGFjaW5nOjAuMDVlbTtcIj5RVUlDSy1TVEFSVCAoJDIuNWsgZWFjaCk6PC9zdHJvbmc+XG4gICAgICA8c3BhbiBjbGFzcz1cIm9iLXN0ZXAgJHtvYi5zdGFydGVkUHJvZHVjdGlvbiA/ICdkb25lJyA6ICcnfVwiPiR7b2Iuc3RhcnRlZFByb2R1Y3Rpb24gPyAnXHUyNzEzJyA6ICcxLid9IFF1ZXVlIFByb2R1Y3Rpb248L3NwYW4+XG4gICAgICA8c3BhbiBjbGFzcz1cIm9iLXN0ZXAgJHtvYi5zdGFydGVkUmV0YWlsID8gJ2RvbmUnIDogJyd9XCI+JHtvYi5zdGFydGVkUmV0YWlsID8gJ1x1MjcxMycgOiAnMi4nfSBTdG9jayBSZXRhaWw8L3NwYW4+XG4gICAgICA8c3BhbiBjbGFzcz1cIm9iLXN0ZXAgJHtvYi50cmFkZWRTcG90ID8gJ2RvbmUnIDogJyd9XCI+JHtvYi50cmFkZWRTcG90ID8gJ1x1MjcxMycgOiAnMy4nfSBUcmFkZSBTcG90IE1hcmtldDwvc3Bhbj5cbiAgICAgIDxzcGFuIGNsYXNzPVwib2Itc3RlcCAke29iLnNpZ25lZENvbnRyYWN0ID8gJ2RvbmUnIDogJyd9XCI+JHtvYi5zaWduZWRDb250cmFjdCA/ICdcdTI3MTMnIDogJzQuJ30gU2lnbiBCMkIgQ29udHJhY3Q8L3NwYW4+XG4gICAgPC9kaXY+XG4gICAgPGJ1dHRvbiBjbGFzcz1cImJ0biBidG4tc21cIiBkYXRhLWFjdGlvbj1cImRpc21pc3MtZ3VpZGVcIj5EaXNtaXNzPC9idXR0b24+XG4gIGA7XG59XG5cbi8vIC0tLS0tLS0tLS0gVGFiIDE6IE1hcCAmIEZhY2lsaXR5IEluc3BlY3RvciAtLS0tLS0tLS0tXG5cbmZ1bmN0aW9uIGNvbXB1dGVJbnNwZWN0b3JLZXkoczogR2FtZVN0YXRlLCBwbG90SW5kZXg6IG51bWJlciwgZHJhZnQ6IFVpRHJhZnQpOiBzdHJpbmcge1xuICBjb25zdCBwbG90ID0gcy5wbG90c1twbG90SW5kZXhdO1xuICBpZiAoIXBsb3QpIHJldHVybiAnbm9uZSc7XG4gIGlmICghcGxvdC5idWlsZGluZ1R5cGUpIHtcbiAgICAvLyBPbmx5IHJlYnVpbGQgZW1wdHkgcGxvdCBjYXRhbG9nIGlmIGNhc2ggY3Jvc3NlcyBhZmZvcmRhYmxlIHRocmVzaG9sZHMgb3IgZmlsdGVycyBjaGFuZ2VcbiAgICBjb25zdCBhZmZvcmRhYmxlQ291bnQgPSBCVUlMRElOR19MSVNULmZpbHRlcigoYikgPT4gcy5jYXNoID49IGIuYnVpbGRDb3N0KS5sZW5ndGg7XG4gICAgcmV0dXJuIGBlbXB0eToke3Bsb3RJbmRleH06JHtkcmFmdC5idWlsZENhdGVnb3J5fToke2RyYWZ0LmJ1aWxkU2VhcmNofToke2FmZm9yZGFibGVDb3VudH1gO1xuICB9XG4gIGNvbnN0IGRlZiA9IEJVSUxESU5HU1twbG90LmJ1aWxkaW5nVHlwZV07XG4gIGNvbnN0IGNhblVwZyA9IHBsb3QubGV2ZWwgPCA4ICYmIHMuY2FzaCA+PSBnZXRVcGdyYWRlQ29zdChwbG90LmJ1aWxkaW5nVHlwZSwgcGxvdC5sZXZlbCkgPyAxIDogMDtcbiAgaWYgKHBsb3QucHJvZHVjdGlvbikge1xuICAgIHJldHVybiBgcHJvZDoke3Bsb3RJbmRleH06JHtwbG90LmJ1aWxkaW5nVHlwZX06JHtwbG90LmxldmVsfToke2NhblVwZ306JHtwbG90LnByb2R1Y3Rpb24ucmVjaXBlSWR9OiR7cGxvdC5wcm9kdWN0aW9uLnF1YWxpdHl9OiR7cGxvdC5wcm9kdWN0aW9uLmJhdGNoZXNUb3RhbH1gO1xuICB9XG4gIGlmIChwbG90LnJldGFpbCkge1xuICAgIHJldHVybiBgcmV0YWlsOiR7cGxvdEluZGV4fToke3Bsb3QuYnVpbGRpbmdUeXBlfToke3Bsb3QubGV2ZWx9OiR7Y2FuVXBnfToke3Bsb3QucmV0YWlsLml0ZW1JZH06JHtwbG90LnJldGFpbC5xdWFsaXR5fToke3Bsb3QucmV0YWlsLnVuaXRQcmljZX1gO1xuICB9XG4gIGlmIChkZWY/LmlzUmV0YWlsKSB7XG4gICAgY29uc3QgYWxsb3dlZCA9IGRlZi5zZWxsc0l0ZW1zO1xuICAgIGNvbnN0IGxvdHNTaWcgPSBzLmludmVudG9yeVxuICAgICAgLmZpbHRlcigobCkgPT4gUkVTT1VSQ0VTW2wuaXRlbUlkXT8ucmV0YWlsRWxpZ2libGUgJiYgKCFhbGxvd2VkIHx8IGFsbG93ZWQuaW5jbHVkZXMobC5pdGVtSWQpKSAmJiBsLnF0eSA+IDApXG4gICAgICAubWFwKChsKSA9PiBgJHtsLml0ZW1JZH06JHtsLnF1YWxpdHl9OiR7TWF0aC5mbG9vcihsLnF0eSl9YClcbiAgICAgIC5qb2luKCcsJyk7XG4gICAgcmV0dXJuIGByZXRhaWxfaWRsZToke3Bsb3RJbmRleH06JHtwbG90LmJ1aWxkaW5nVHlwZX06JHtwbG90LmxldmVsfToke2NhblVwZ306JHtkcmFmdC5yZXRhaWxJdGVtS2V5fToke2RyYWZ0LnJldGFpbFF0eX06JHtkcmFmdC5yZXRhaWxQcmljZX06JHtsb3RzU2lnfWA7XG4gIH1cbiAgY29uc3QgaW52U2lnID0gZGVmPy5yZWNpcGVzXG4gICAgLmZsYXRNYXAoKHIpID0+IHIuaW5wdXRzLm1hcCgoaSkgPT4gYCR7aS5pdGVtSWR9OiR7TWF0aC5mbG9vcihnZXRTdG9ja1F0eShzLCBpLml0ZW1JZCwgMCkpfWApKVxuICAgIC5qb2luKCcsJyk7XG4gIHJldHVybiBgaWRsZToke3Bsb3RJbmRleH06JHtwbG90LmJ1aWxkaW5nVHlwZX06JHtwbG90LmxldmVsfToke2NhblVwZ306JHtkcmFmdC5wcm9kQmF0Y2hlc306JHtkcmFmdC5wcm9kUXVhbGl0eX06JHtNYXRoLmZsb29yKHMuY2FzaCAvIDUwKX06JHtpbnZTaWd9YDtcbn1cblxuZnVuY3Rpb24gcmVuZGVyTWFwVGFiU2hlbGwoczogR2FtZVN0YXRlLCBkcmFmdDogVWlEcmFmdCk6IHN0cmluZyB7XG4gIGNvbnN0IGJ1aWx0Q291bnQgPSBzLnBsb3RzLmZpbHRlcigocCkgPT4gcC5idWlsZGluZ1R5cGUgIT09IG51bGwpLmxlbmd0aDtcbiAgY29uc3QgYmxkZ1ZhbCA9IGdldEJ1aWxkaW5nVmFsdWUocyk7XG4gIGNvbnN0IHNlbGVjdGVkUGxvdCA9IHMucGxvdHNbcy5zZWxlY3RlZFBsb3RdID8/IHMucGxvdHNbMF07XG4gIGxhc3RJbnNwZWN0b3JLZXkgPSBjb21wdXRlSW5zcGVjdG9yS2V5KHMsIHNlbGVjdGVkUGxvdC5pbmRleCwgZHJhZnQpO1xuICBjb25zdCBpbnNwZWN0b3JIdG1sID0gcmVuZGVyUGxvdEluc3BlY3RvcihzLCBzZWxlY3RlZFBsb3QuaW5kZXgsIGRyYWZ0KTtcblxuICByZXR1cm4gYFxuICAgIDxkaXYgY2xhc3M9XCJtYXAtbGF5b3V0XCI+XG4gICAgICA8c2VjdGlvbiBjbGFzcz1cInBhbmVsIGNhbXB1cy1wYW5lbFwiPlxuICAgICAgICA8ZGl2IGNsYXNzPVwicGFuZWwtaGVhZGVyXCIgaWQ9XCJjYW1wdXMtaGVhZGVyXCI+XG4gICAgICAgICAgPGRpdj5cbiAgICAgICAgICAgIDxkaXYgY2xhc3M9XCJwYW5lbC10aXRsZVwiPkhRIEluZHVzdHJpYWwgQ2FtcHVzPC9kaXY+XG4gICAgICAgICAgICA8ZGl2IGNsYXNzPVwicGFuZWwtc3ViXCIgaWQ9XCJjYW1wdXMtc3ViXCI+JHtidWlsdENvdW50fS8xMiBQbG90cyBEZXZlbG9wZWQgXHUwMEI3IEZhY2lsaXR5IEFzc2V0czogPHNwYW4gY2xhc3M9XCJtb25vXCI+JHtmbXRNb25leShibGRnVmFsKX08L3NwYW4+PC9kaXY+XG4gICAgICAgICAgPC9kaXY+XG4gICAgICAgICAgPHNwYW4gY2xhc3M9XCJxLWJhZGdlIHEyXCIgaWQ9XCJjYW1wdXMtc3BlZWQtYmFkZ2VcIj5Qcm9kIFNwZWVkICR7KGdldFByb2R1Y3Rpb25TcGVlZE11bHQocykgKiAxMDApLnRvRml4ZWQoMCl9JTwvc3Bhbj5cbiAgICAgICAgPC9kaXY+XG4gICAgICAgIDxkaXYgY2xhc3M9XCJjYW1wdXMtc3RhZ2VcIj5cbiAgICAgICAgICA8Y2FudmFzIGlkPVwiY2FtcHVzLWNhbnZhc1wiIGFyaWEtbGFiZWw9XCJJc29tZXRyaWMgSFEgSW5kdXN0cmlhbCBDYW1wdXNcIj48L2NhbnZhcz5cbiAgICAgICAgICA8ZGl2IGNsYXNzPVwiY2FtcHVzLXpvb20tY29udHJvbHNcIj5cbiAgICAgICAgICAgIDxidXR0b24gY2xhc3M9XCJ6b29tLWJ0blwiIGRhdGEtYWN0aW9uPVwiY2FtcHVzLXpvb20taW5cIiB0aXRsZT1cIlpvb20gSW5cIj4rPC9idXR0b24+XG4gICAgICAgICAgICA8YnV0dG9uIGNsYXNzPVwiem9vbS1idG5cIiBkYXRhLWFjdGlvbj1cImNhbXB1cy16b29tLW91dFwiIHRpdGxlPVwiWm9vbSBPdXRcIj5cdTIyMTI8L2J1dHRvbj5cbiAgICAgICAgICAgIDxidXR0b24gY2xhc3M9XCJ6b29tLWJ0blwiIGRhdGEtYWN0aW9uPVwiY2FtcHVzLXpvb20tcmVzZXRcIiB0aXRsZT1cIlJlc2V0IFZpZXdcIj4xOjE8L2J1dHRvbj5cbiAgICAgICAgICA8L2Rpdj5cbiAgICAgICAgICA8ZGl2IGNsYXNzPVwiY2FtcHVzLWhpbnRcIj5DbGljayBhbnkgcGxvdCB0byBpbnNwZWN0IG9yIGJ1aWxkIFx1MDBCNyBTY3JvbGwgb3IgdXNlICsvXHUyMjEyIHRvIHpvb208L2Rpdj5cbiAgICAgICAgPC9kaXY+XG4gICAgICA8L3NlY3Rpb24+XG4gICAgICA8YXNpZGUgY2xhc3M9XCJwYW5lbFwiIGlkPVwicGxvdC1pbnNwZWN0b3JcIj4ke2luc3BlY3Rvckh0bWx9PC9hc2lkZT5cbiAgICA8L2Rpdj5cbiAgYDtcbn1cblxuZnVuY3Rpb24gdXBkYXRlTWFwVGFiSW5QbGFjZShlbDogSFRNTEVsZW1lbnQsIHM6IEdhbWVTdGF0ZSwgZHJhZnQ6IFVpRHJhZnQpOiB2b2lkIHtcbiAgY29uc3QgYnVpbHRDb3VudCA9IHMucGxvdHMuZmlsdGVyKChwKSA9PiBwLmJ1aWxkaW5nVHlwZSAhPT0gbnVsbCkubGVuZ3RoO1xuICBjb25zdCBibGRnVmFsID0gZ2V0QnVpbGRpbmdWYWx1ZShzKTtcbiAgY29uc3Qgc3ViRWwgPSBlbC5xdWVyeVNlbGVjdG9yKCcjY2FtcHVzLXN1YicpO1xuICBpZiAoc3ViRWwpIHtcbiAgICBzdWJFbC5pbm5lckhUTUwgPSBgJHtidWlsdENvdW50fS8xMiBQbG90cyBEZXZlbG9wZWQgXHUwMEI3IEZhY2lsaXR5IEFzc2V0czogPHNwYW4gY2xhc3M9XCJtb25vXCI+JHtmbXRNb25leShibGRnVmFsKX08L3NwYW4+YDtcbiAgfVxuICBjb25zdCBiYWRnZUVsID0gZWwucXVlcnlTZWxlY3RvcignI2NhbXB1cy1zcGVlZC1iYWRnZScpO1xuICBpZiAoYmFkZ2VFbCkge1xuICAgIGJhZGdlRWwudGV4dENvbnRlbnQgPSBgUHJvZCBTcGVlZCAkeyhnZXRQcm9kdWN0aW9uU3BlZWRNdWx0KHMpICogMTAwKS50b0ZpeGVkKDApfSVgO1xuICB9XG4gIGNvbnN0IGluc3BlY3RvckVsID0gZWwucXVlcnlTZWxlY3RvcignI3Bsb3QtaW5zcGVjdG9yJykgYXMgSFRNTEVsZW1lbnQgfCBudWxsO1xuICBpZiAoIWluc3BlY3RvckVsKSByZXR1cm47XG5cbiAgY29uc3Qgc2VsZWN0ZWRQbG90ID0gcy5wbG90c1tzLnNlbGVjdGVkUGxvdF0gPz8gcy5wbG90c1swXTtcbiAgY29uc3QgbmV4dEtleSA9IGNvbXB1dGVJbnNwZWN0b3JLZXkocywgc2VsZWN0ZWRQbG90LmluZGV4LCBkcmFmdCk7XG5cbiAgaWYgKG5leHRLZXkgIT09IGxhc3RJbnNwZWN0b3JLZXkpIHtcbiAgICAvLyBQcmVzZXJ2ZSBzY3JvbGwgcG9zaXRpb24gb2YgYW55IGludGVybmFsIHNjcm9sbGFibGUgbGlzdFxuICAgIGNvbnN0IHByZXZMaXN0ID0gaW5zcGVjdG9yRWwucXVlcnlTZWxlY3RvcignLnNjcm9sbC1saXN0JykgYXMgSFRNTEVsZW1lbnQgfCBudWxsO1xuICAgIGNvbnN0IHByZXZTY3JvbGwgPSBwcmV2TGlzdCA/IHByZXZMaXN0LnNjcm9sbFRvcCA6IDA7XG4gICAgbGFzdEluc3BlY3RvcktleSA9IG5leHRLZXk7XG4gICAgaW5zcGVjdG9yRWwuaW5uZXJIVE1MID0gcmVuZGVyUGxvdEluc3BlY3RvcihzLCBzZWxlY3RlZFBsb3QuaW5kZXgsIGRyYWZ0KTtcbiAgICBjb25zdCBuZXh0TGlzdCA9IGluc3BlY3RvckVsLnF1ZXJ5U2VsZWN0b3IoJy5zY3JvbGwtbGlzdCcpIGFzIEhUTUxFbGVtZW50IHwgbnVsbDtcbiAgICBpZiAobmV4dExpc3QgJiYgcHJldlNjcm9sbCA+IDApIG5leHRMaXN0LnNjcm9sbFRvcCA9IHByZXZTY3JvbGw7XG4gICAgcmV0dXJuO1xuICB9XG5cbiAgLy8gSW4tcGxhY2UgbGl2ZSB1cGRhdGVzIGZvciBhY3RpdmUgcHJvZHVjdGlvbiAvIHJldGFpbCBvcmRlcnMgKHplcm8gRE9NIHJlYnVpbGQsIHplcm8gaW1hZ2UgZmxpY2tlciEpXG4gIGlmIChzZWxlY3RlZFBsb3QucHJvZHVjdGlvbikge1xuICAgIGNvbnN0IG9yZCA9IHNlbGVjdGVkUGxvdC5wcm9kdWN0aW9uO1xuICAgIGNvbnN0IHBjdCA9IE1hdGgubWluKFxuICAgICAgMTAwLFxuICAgICAgTWF0aC5yb3VuZCgoKG9yZC5iYXRjaGVzRG9uZSArIG9yZC5ob3Vyc0VsYXBzZWQgLyBNYXRoLm1heCgwLjAxLCBvcmQuaG91cnNQZXJCYXRjaCkpIC8gTWF0aC5tYXgoMSwgb3JkLmJhdGNoZXNUb3RhbCkpICogMTAwKVxuICAgICk7XG4gICAgY29uc3QgYmFyID0gaW5zcGVjdG9yRWwucXVlcnlTZWxlY3RvcignI2luc3AtcHJvZC1iYXInKSBhcyBIVE1MRWxlbWVudCB8IG51bGw7XG4gICAgY29uc3QgYmF0Y2hlc0VsID0gaW5zcGVjdG9yRWwucXVlcnlTZWxlY3RvcignI2luc3AtcHJvZC1iYXRjaGVzJyk7XG4gICAgaWYgKGJhcikgYmFyLnN0eWxlLndpZHRoID0gYCR7cGN0fSVgO1xuICAgIGlmIChiYXRjaGVzRWwpIGJhdGNoZXNFbC50ZXh0Q29udGVudCA9IGAke29yZC5iYXRjaGVzRG9uZX0vJHtvcmQuYmF0Y2hlc1RvdGFsfWA7XG4gIH0gZWxzZSBpZiAoc2VsZWN0ZWRQbG90LnJldGFpbCkge1xuICAgIGNvbnN0IHIgPSBzZWxlY3RlZFBsb3QucmV0YWlsO1xuICAgIGNvbnN0IHRvdGFsID0gci5xdHlSZW1haW5pbmcgKyByLnF0eVNvbGQ7XG4gICAgY29uc3QgcGN0ID0gTWF0aC5taW4oMTAwLCBNYXRoLnJvdW5kKChyLnF0eVNvbGQgLyBNYXRoLm1heCgxLCB0b3RhbCkpICogMTAwKSk7XG4gICAgY29uc3QgYmFyID0gaW5zcGVjdG9yRWwucXVlcnlTZWxlY3RvcignI2luc3AtcmV0YWlsLWJhcicpIGFzIEhUTUxFbGVtZW50IHwgbnVsbDtcbiAgICBjb25zdCBzb2xkRWwgPSBpbnNwZWN0b3JFbC5xdWVyeVNlbGVjdG9yKCcjaW5zcC1yZXRhaWwtc29sZCcpO1xuICAgIGNvbnN0IHJldkVsID0gaW5zcGVjdG9yRWwucXVlcnlTZWxlY3RvcignI2luc3AtcmV0YWlsLXJldicpO1xuICAgIGlmIChiYXIpIGJhci5zdHlsZS53aWR0aCA9IGAke3BjdH0lYDtcbiAgICBpZiAoc29sZEVsKSBzb2xkRWwudGV4dENvbnRlbnQgPSBgJHtyLnF0eVNvbGR9IC8gJHt0b3RhbH1gO1xuICAgIGlmIChyZXZFbCkgcmV2RWwudGV4dENvbnRlbnQgPSBmbXRNb25leShyLnF0eVJlbWFpbmluZyAqIHIudW5pdFByaWNlKTtcbiAgfVxufVxuXG5mdW5jdGlvbiByZW5kZXJQbG90SW5zcGVjdG9yKHM6IEdhbWVTdGF0ZSwgcGxvdEluZGV4OiBudW1iZXIsIGRyYWZ0OiBVaURyYWZ0KTogc3RyaW5nIHtcbiAgY29uc3QgcGxvdCA9IHMucGxvdHNbcGxvdEluZGV4XTtcbiAgaWYgKCFwbG90LmJ1aWxkaW5nVHlwZSkge1xuICAgIGNvbnN0IGJDYXRzOiBBcnJheTwnQWxsJyB8IEJ1aWxkaW5nQ2F0ZWdvcnk+ID0gW1xuICAgICAgJ0FsbCcsXG4gICAgICAnUHJvZHVjdGlvbicsXG4gICAgICAnU2FsZXMnLFxuICAgICAgJ1Jlc2VhcmNoJyxcbiAgICAgICdTZWFzb25hbCcsXG4gICAgICAnUmVjcmVhdGlvbicsXG4gICAgICAnT3RoZXInLFxuICAgIF07XG4gICAgY29uc3QgcXVlcnkgPSBkcmFmdC5idWlsZFNlYXJjaC50cmltKCkudG9Mb3dlckNhc2UoKTtcbiAgICBjb25zdCBmaWx0ZXJlZCA9IEJVSUxESU5HX0xJU1QuZmlsdGVyKChiKSA9PiB7XG4gICAgICBpZiAoZHJhZnQuYnVpbGRDYXRlZ29yeSAhPT0gJ0FsbCcgJiYgYi5jYXRlZ29yeSAhPT0gZHJhZnQuYnVpbGRDYXRlZ29yeSkgcmV0dXJuIGZhbHNlO1xuICAgICAgaWYgKHF1ZXJ5KSB7XG4gICAgICAgIGNvbnN0IGhheSA9IGAke2IubmFtZX0gJHtiLmRlc2NyaXB0aW9ufSAke2IuY2F0ZWdvcnl9YC50b0xvd2VyQ2FzZSgpO1xuICAgICAgICBpZiAoIWhheS5pbmNsdWRlcyhxdWVyeSkpIHJldHVybiBmYWxzZTtcbiAgICAgIH1cbiAgICAgIHJldHVybiB0cnVlO1xuICAgIH0pO1xuXG4gICAgY29uc3QgYnVpbGRDYXJkcyA9XG4gICAgICBmaWx0ZXJlZC5sZW5ndGggPT09IDBcbiAgICAgICAgPyBgPGRpdiBjbGFzcz1cIm11dGVkXCIgc3R5bGU9XCJwYWRkaW5nOjE2cHg7dGV4dC1hbGlnbjpjZW50ZXI7XCI+Tm8gZmFjaWxpdGllcyBtYXRjaCBcIiR7ZHJhZnQuYnVpbGRTZWFyY2h9XCIuPC9kaXY+YFxuICAgICAgICA6IGZpbHRlcmVkXG4gICAgICAgICAgICAubWFwKChiKSA9PiB7XG4gICAgICAgICAgICAgIGNvbnN0IGNhbkFmZm9yZCA9IHMuY2FzaCA+PSBiLmJ1aWxkQ29zdDtcbiAgICAgICAgICAgICAgY29uc3QgaXNCYW5rTGltaXQgPSBiLnR5cGUgPT09ICdiYW5rJyAmJiBzLnBsb3RzLnNvbWUoKHApID0+IHAuYnVpbGRpbmdUeXBlID09PSAnYmFuaycpO1xuICAgICAgICAgICAgICByZXR1cm4gYFxuICAgICAgICAgICAgICAgIDxkaXYgY2xhc3M9XCJzdWItY2FyZFwiPlxuICAgICAgICAgICAgICAgICAgPGRpdiBzdHlsZT1cImRpc3BsYXk6ZmxleDthbGlnbi1pdGVtczpjZW50ZXI7anVzdGlmeS1jb250ZW50OnNwYWNlLWJldHdlZW47Z2FwOjhweDtcIj5cbiAgICAgICAgICAgICAgICAgICAgPGRpdiBjbGFzcz1cIml0ZW0tY2VsbFwiPlxuICAgICAgICAgICAgICAgICAgICAgICR7cmVuZGVyQnVpbGRpbmdUaHVtYihiLCBmYWxzZSl9XG4gICAgICAgICAgICAgICAgICAgICAgPGRpdj5cbiAgICAgICAgICAgICAgICAgICAgICAgIDxkaXY+JHtiLm5hbWV9IDxzcGFuIGNsYXNzPVwiY2F0LXBpbGxcIj4ke2IuY2F0ZWdvcnl9PC9zcGFuPjwvZGl2PlxuICAgICAgICAgICAgICAgICAgICAgICAgPGRpdiBzdHlsZT1cImZvbnQtc2l6ZToxMXB4O2NvbG9yOnZhcigtLXRleHQtMilcIj5VcGtlZXAgJHtmbXRNb25leShiLmRhaWx5VXBrZWVwKX0vZCBcdTAwQjcgJHtiLmNvbnN0cnVjdGlvblVuaXRzID8/IDR9IENVPC9kaXY+XG4gICAgICAgICAgICAgICAgICAgICAgPC9kaXY+XG4gICAgICAgICAgICAgICAgICAgIDwvZGl2PlxuICAgICAgICAgICAgICAgICAgICA8YnV0dG9uIGNsYXNzPVwiYnRuIGJ0bi1wcmltYXJ5IGJ0bi1zbVwiICR7Y2FuQWZmb3JkICYmICFpc0JhbmtMaW1pdCA/ICcnIDogJ2Rpc2FibGVkJ30gZGF0YS1hY3Rpb249XCJjb25zdHJ1Y3RcIiBkYXRhLXBsb3Q9XCIke3Bsb3RJbmRleH1cIiBkYXRhLWJ0eXBlPVwiJHtiLnR5cGV9XCI+XG4gICAgICAgICAgICAgICAgICAgICAgJHtpc0JhbmtMaW1pdCA/ICdMaW1pdCAxJyA6IGZtdE1vbmV5KGIuYnVpbGRDb3N0KX1cbiAgICAgICAgICAgICAgICAgICAgPC9idXR0b24+XG4gICAgICAgICAgICAgICAgICA8L2Rpdj5cbiAgICAgICAgICAgICAgICAgIDxkaXYgc3R5bGU9XCJmb250LXNpemU6MTJweDtjb2xvcjp2YXIoLS10ZXh0LTEpO2xpbmUtaGVpZ2h0OjEuMzVcIj4ke2IuZGVzY3JpcHRpb259PC9kaXY+XG4gICAgICAgICAgICAgICAgPC9kaXY+XG4gICAgICAgICAgICAgIGA7XG4gICAgICAgICAgICB9KVxuICAgICAgICAgICAgLmpvaW4oJycpO1xuXG4gICAgcmV0dXJuIGBcbiAgICAgIDxkaXYgY2xhc3M9XCJwYW5lbC1oZWFkZXJcIj5cbiAgICAgICAgPGRpdj5cbiAgICAgICAgICA8ZGl2IGNsYXNzPVwicGFuZWwtdGl0bGVcIj5QbG90ICMke3Bsb3RJbmRleCArIDF9IFx1MDBCNyBDb25zdHJ1Y3QgRmFjaWxpdHk8L2Rpdj5cbiAgICAgICAgICA8ZGl2IGNsYXNzPVwicGFuZWwtc3ViXCI+JHtCVUlMRElOR19MSVNULmxlbmd0aH0gZmFjaWxpdGllcyBhdmFpbGFibGUgYWNyb3NzIDYgc2VjdG9yczwvZGl2PlxuICAgICAgICA8L2Rpdj5cbiAgICAgIDwvZGl2PlxuICAgICAgPGRpdiBjbGFzcz1cImZpbHRlci1yb3dcIj5cbiAgICAgICAgJHtiQ2F0c1xuICAgICAgICAgIC5tYXAoXG4gICAgICAgICAgICAoY2F0KSA9PlxuICAgICAgICAgICAgICBgPGJ1dHRvbiBjbGFzcz1cImJ0biBidG4tc20gJHtkcmFmdC5idWlsZENhdGVnb3J5ID09PSBjYXQgPyAnYnRuLXByaW1hcnknIDogJyd9XCIgZGF0YS1hY3Rpb249XCJidWlsZC1jYXRcIiBkYXRhLWNhdD1cIiR7Y2F0fVwiPiR7Y2F0fTwvYnV0dG9uPmBcbiAgICAgICAgICApXG4gICAgICAgICAgLmpvaW4oJycpfVxuICAgICAgPC9kaXY+XG4gICAgICA8aW5wdXQgdHlwZT1cInRleHRcIiBjbGFzcz1cInNlYXJjaC1pbnB1dFwiIHBsYWNlaG9sZGVyPVwiU2VhcmNoIDU2IGJ1aWxkaW5ncyAoZS5nLiBSZWZpbmVyeSwgQ2FyLCBCYWtlcnksIE1pbmUuLi4pXCIgdmFsdWU9XCIke2RyYWZ0LmJ1aWxkU2VhcmNoLnJlcGxhY2UoL1wiL2csICcmcXVvdDsnKX1cIiBkYXRhLWRyYWZ0PVwiYnVpbGRTZWFyY2hcIiAvPlxuICAgICAgPGRpdiBjbGFzcz1cInNjcm9sbC1saXN0XCIgc3R5bGU9XCJtYXgtaGVpZ2h0OjQzMHB4O2Rpc3BsYXk6ZmxleDtmbGV4LWRpcmVjdGlvbjpjb2x1bW47Z2FwOjhweDtcIj4ke2J1aWxkQ2FyZHN9PC9kaXY+XG4gICAgYDtcbiAgfVxuXG4gIGNvbnN0IGRlZiA9IEJVSUxESU5HU1twbG90LmJ1aWxkaW5nVHlwZV07XG4gIGNvbnN0IHVwZ0Nvc3QgPSBnZXRVcGdyYWRlQ29zdChwbG90LmJ1aWxkaW5nVHlwZSwgcGxvdC5sZXZlbCk7XG4gIGNvbnN0IGNhblVwZyA9IHBsb3QubGV2ZWwgPCA4ICYmIHMuY2FzaCA+PSB1cGdDb3N0O1xuXG4gIGxldCBib2R5SHRtbCA9ICcnO1xuICBpZiAoZGVmLmlzUmV0YWlsKSB7XG4gICAgYm9keUh0bWwgPSByZW5kZXJSZXRhaWxQYW5lbChzLCBwbG90SW5kZXgsIGRyYWZ0LCBkZWYpO1xuICB9IGVsc2UgaWYgKGRlZi5yZWNpcGVzLmxlbmd0aCA9PT0gMCkge1xuICAgIC8vIFBhc3NpdmUgYm9udXMgYnVpbGRpbmcgKFJlY3JlYXRpb24sIEJhbmssIEFjYWRlbXkpXG4gICAgbGV0IGJvbnVzTGluZSA9IGRlZi5kZXNjcmlwdGlvbjtcbiAgICBpZiAoZGVmLnNwZWVkQm9udXNQZXJMZXZlbCkge1xuICAgICAgYm9udXNMaW5lID0gYEFjdGl2ZSBCb251czogKyR7TWF0aC5yb3VuZChkZWYuc3BlZWRCb251c1BlckxldmVsICogcGxvdC5sZXZlbCAqIDEwMCl9JSBjb21wYW55LXdpZGUgcHJvZHVjdGlvbiAmIHJldGFpbCBzcGVlZCAoVG90YWwgUmVjcmVhdGlvbjogKyR7TWF0aC5yb3VuZChnZXRSZWNyZWF0aW9uU3BlZWRCb251cyhzKSAqIDEwMCl9JSkuYDtcbiAgICB9IGVsc2UgaWYgKGRlZi51cGtlZXBSZWR1Y3Rpb25QZXJMZXZlbCkge1xuICAgICAgYm9udXNMaW5lID0gYEFjdGl2ZSBCb251czogLSR7TWF0aC5yb3VuZChkZWYudXBrZWVwUmVkdWN0aW9uUGVyTGV2ZWwgKiBwbG90LmxldmVsICogMTAwKX0lIGZhY2lsaXR5IHVwa2VlcCAmIGFjY291bnRpbmcgb3ZlcmhlYWQgKFRvdGFsIEJhbmsgUmVkdWN0aW9uOiAtJHtNYXRoLnJvdW5kKGdldEJhbmtVcGtlZXBSZWR1Y3Rpb24ocykgKiAxMDApfSUpLmA7XG4gICAgfSBlbHNlIGlmIChkZWYuZXhlY0JvbnVzUGVyTGV2ZWwpIHtcbiAgICAgIGJvbnVzTGluZSA9IGBBY3RpdmUgQm9udXM6ICske01hdGgucm91bmQoZGVmLmV4ZWNCb251c1BlckxldmVsICogcGxvdC5sZXZlbCAqIDEwMCl9JSBleGVjdXRpdmUgZWZmZWN0aXZlbmVzcyBhY3Jvc3MgQ09PL0NGTy9DTU8vQ1RPIChUb3RhbCBBY2FkZW15IEJvb3N0OiArJHtNYXRoLnJvdW5kKGdldEFjYWRlbXlFeGVjQm9udXMocykgKiAxMDApfSUpLmA7XG4gICAgfVxuICAgIGJvZHlIdG1sID0gYFxuICAgICAgPGRpdiBjbGFzcz1cInN1Yi1jYXJkIGhpZ2hsaWdodFwiPlxuICAgICAgICA8ZGl2IHN0eWxlPVwiZm9udC13ZWlnaHQ6NzAwO2NvbG9yOnZhcigtLWVtZXJhbGQpXCI+UGFzc2l2ZSBDb3Jwb3JhdGUgRmFjaWxpdHkgQWN0aXZlPC9kaXY+XG4gICAgICAgIDxkaXYgc3R5bGU9XCJmb250LXNpemU6MTNweDtjb2xvcjp2YXIoLS10ZXh0LTEpO2xpbmUtaGVpZ2h0OjEuNDVcIj4ke2JvbnVzTGluZX08L2Rpdj5cbiAgICAgICAgPGRpdiBzdHlsZT1cImZvbnQtc2l6ZToxMXB4O2NvbG9yOnZhcigtLXRleHQtMilcIj5VcGdyYWRlIHRoaXMgZmFjaWxpdHkgdG8gaW5jcmVhc2UgaXRzIGNvbXBhbnktd2lkZSBib251cy48L2Rpdj5cbiAgICAgIDwvZGl2PlxuICAgIGA7XG4gIH0gZWxzZSBpZiAocGxvdC5wcm9kdWN0aW9uKSB7XG4gICAgY29uc3Qgb3JkID0gcGxvdC5wcm9kdWN0aW9uO1xuICAgIGNvbnN0IHBjdCA9IE1hdGgubWluKFxuICAgICAgMTAwLFxuICAgICAgTWF0aC5yb3VuZCgoKG9yZC5iYXRjaGVzRG9uZSArIG9yZC5ob3Vyc0VsYXBzZWQgLyBNYXRoLm1heCgwLjAxLCBvcmQuaG91cnNQZXJCYXRjaCkpIC8gTWF0aC5tYXgoMSwgb3JkLmJhdGNoZXNUb3RhbCkpICogMTAwKVxuICAgICk7XG4gICAgYm9keUh0bWwgPSBgXG4gICAgICA8ZGl2IGNsYXNzPVwic3ViLWNhcmQgaGlnaGxpZ2h0XCI+XG4gICAgICAgIDxkaXYgc3R5bGU9XCJkaXNwbGF5OmZsZXg7anVzdGlmeS1jb250ZW50OnNwYWNlLWJldHdlZW47YWxpZ24taXRlbXM6Y2VudGVyO1wiPlxuICAgICAgICAgIDxkaXYgY2xhc3M9XCJpdGVtLWNlbGxcIj5cbiAgICAgICAgICAgIDxzcGFuIGNsYXNzPVwiaXRlbS1pY29cIj4ke3Jlc291cmNlSWNvblN2ZyhvcmQub3V0cHV0SWQpfTwvc3Bhbj5cbiAgICAgICAgICAgIDxzcGFuPlByb2R1Y2luZyAke1JFU09VUkNFU1tvcmQub3V0cHV0SWRdPy5uYW1lID8/IG9yZC5vdXRwdXRJZH08L3NwYW4+XG4gICAgICAgICAgPC9kaXY+XG4gICAgICAgICAgPHNwYW4gY2xhc3M9XCJxLWJhZGdlIHEke29yZC5xdWFsaXR5fVwiPlEke29yZC5xdWFsaXR5fTwvc3Bhbj5cbiAgICAgICAgPC9kaXY+XG4gICAgICAgIDxkaXYgY2xhc3M9XCJwcm9ncmVzcy10cmFja1wiIHN0eWxlPVwiaGVpZ2h0OjEwcHg7XCI+PGRpdiBjbGFzcz1cInByb2dyZXNzLWZpbGxcIiBpZD1cImluc3AtcHJvZC1iYXJcIiBzdHlsZT1cIndpZHRoOiR7cGN0fSVcIj48L2Rpdj48L2Rpdj5cbiAgICAgICAgPGRpdiBzdHlsZT1cImRpc3BsYXk6ZmxleDtqdXN0aWZ5LWNvbnRlbnQ6c3BhY2UtYmV0d2Vlbjtmb250LXNpemU6MTJweDtjb2xvcjp2YXIoLS10ZXh0LTEpXCI+XG4gICAgICAgICAgPHNwYW4+QmF0Y2hlczogPHN0cm9uZyBjbGFzcz1cIm1vbm9cIiBpZD1cImluc3AtcHJvZC1iYXRjaGVzXCI+JHtvcmQuYmF0Y2hlc0RvbmV9LyR7b3JkLmJhdGNoZXNUb3RhbH08L3N0cm9uZz48L3NwYW4+XG4gICAgICAgICAgPHNwYW4+RXN0LiBVbml0IENvc3Q6IDxzdHJvbmcgY2xhc3M9XCJtb25vXCI+JHtmbXRNb25leShvcmQudW5pdENvc3RFc3RpbWF0ZSl9PC9zdHJvbmc+PC9zcGFuPlxuICAgICAgICA8L2Rpdj5cbiAgICAgIDwvZGl2PlxuICAgIGA7XG4gIH0gZWxzZSB7XG4gICAgY29uc3QgYmF0Y2hlcyA9IE1hdGgubWF4KDEsIE1hdGgubWluKDIwLCBkcmFmdC5wcm9kQmF0Y2hlcykpO1xuICAgIGNvbnN0IHJlY2lwZXNIdG1sID0gZGVmLnJlY2lwZXNcbiAgICAgIC5tYXAoKHJlYykgPT4ge1xuICAgICAgICBjb25zdCBvdXREZWYgPSBSRVNPVVJDRVNbcmVjLm91dHB1dElkXTtcbiAgICAgICAgaWYgKCFvdXREZWYpIHJldHVybiAnJztcbiAgICAgICAgY29uc3QgbWF4USA9IHMucXVhbGl0eVVubG9ja3NbcmVjLm91dHB1dElkXSA/PyAwO1xuICAgICAgICBjb25zdCB1c2VRID0gTWF0aC5taW4oZHJhZnQucHJvZFF1YWxpdHksIG1heFEpO1xuICAgICAgICBjb25zdCB0b3RhbE91dCA9IE1hdGgucm91bmQocmVjLm91dHB1dFF0eSAqIHBsb3QubGV2ZWwgKiBiYXRjaGVzICogMTAwKSAvIDEwMDtcbiAgICAgICAgY29uc3Qgd2FnZSA9IE1hdGgucm91bmQocmVjLndhZ2VDb3N0UGVyQmF0Y2ggKiBwbG90LmxldmVsICogYmF0Y2hlcyAqICgxICsgdXNlUSAqIDAuMDgpKTtcbiAgICAgICAgbGV0IGhhc0lucHV0cyA9IHMuY2FzaCA+PSB3YWdlO1xuICAgICAgICBjb25zdCBpbnBQaWxscyA9IHJlYy5pbnB1dHNcbiAgICAgICAgICAubWFwKChpbnApID0+IHtcbiAgICAgICAgICAgIGNvbnN0IG5lZWQgPSBNYXRoLnJvdW5kKGlucC5xdHkgKiBwbG90LmxldmVsICogYmF0Y2hlcyAqIDEwMCkgLyAxMDA7XG4gICAgICAgICAgICBjb25zdCBoYXZlID0gZ2V0U3RvY2tRdHkocywgaW5wLml0ZW1JZCwgMCk7XG4gICAgICAgICAgICBpZiAoaGF2ZSA8IG5lZWQpIGhhc0lucHV0cyA9IGZhbHNlO1xuICAgICAgICAgICAgcmV0dXJuIGA8c3BhbiBjbGFzcz1cIm1vbm9cIiBzdHlsZT1cImZvbnQtc2l6ZToxMXB4O2NvbG9yOiR7aGF2ZSA+PSBuZWVkID8gJ3ZhcigtLXRleHQtMSknIDogJ3ZhcigtLXJvc2UpJ31cIj4ke1JFU09VUkNFU1tpbnAuaXRlbUlkXT8ubmFtZSA/PyBpbnAuaXRlbUlkfTogJHtoYXZlfS8ke25lZWR9PC9zcGFuPmA7XG4gICAgICAgICAgfSlcbiAgICAgICAgICAuam9pbignIFx1MDBCNyAnKTtcbiAgICAgICAgcmV0dXJuIGBcbiAgICAgICAgICA8ZGl2IGNsYXNzPVwic3ViLWNhcmRcIj5cbiAgICAgICAgICAgIDxkaXYgc3R5bGU9XCJkaXNwbGF5OmZsZXg7YWxpZ24taXRlbXM6Y2VudGVyO2p1c3RpZnktY29udGVudDpzcGFjZS1iZXR3ZWVuO2dhcDo4cHg7XCI+XG4gICAgICAgICAgICAgIDxkaXYgY2xhc3M9XCJpdGVtLWNlbGxcIj5cbiAgICAgICAgICAgICAgICA8c3BhbiBjbGFzcz1cIml0ZW0taWNvXCI+JHtyZXNvdXJjZUljb25TdmcocmVjLm91dHB1dElkKX08L3NwYW4+XG4gICAgICAgICAgICAgICAgPGRpdj5cbiAgICAgICAgICAgICAgICAgIDxkaXY+JHtvdXREZWYubmFtZX0gPHNwYW4gY2xhc3M9XCJxLWJhZGdlIHEke3VzZVF9XCI+USR7dXNlUX08L3NwYW4+PC9kaXY+XG4gICAgICAgICAgICAgICAgICA8ZGl2IHN0eWxlPVwiZm9udC1zaXplOjExcHg7Y29sb3I6dmFyKC0tdGV4dC0yKVwiPiske3RvdGFsT3V0fSB1bml0cyBcdTAwQjcgJHsoKHJlYy5ob3Vyc1BlckJhdGNoICogYmF0Y2hlcykgLyBnZXRQcm9kdWN0aW9uU3BlZWRNdWx0KHMpKS50b0ZpeGVkKDEpfWggXHUwMEI3IFdhZ2VzICR7Zm10TW9uZXkod2FnZSl9PC9kaXY+XG4gICAgICAgICAgICAgICAgPC9kaXY+XG4gICAgICAgICAgICAgIDwvZGl2PlxuICAgICAgICAgICAgICA8YnV0dG9uIGNsYXNzPVwiYnRuIGJ0bi1wcmltYXJ5IGJ0bi1zbVwiICR7aGFzSW5wdXRzID8gJycgOiAnZGlzYWJsZWQnfSBkYXRhLWFjdGlvbj1cInN0YXJ0LXByb2RcIiBkYXRhLXBsb3Q9XCIke3Bsb3RJbmRleH1cIiBkYXRhLXJlY2lwZT1cIiR7cmVjLmlkfVwiIGRhdGEtcXVhbGl0eT1cIiR7dXNlUX1cIj5cbiAgICAgICAgICAgICAgICBQcm9kdWNlXG4gICAgICAgICAgICAgIDwvYnV0dG9uPlxuICAgICAgICAgICAgPC9kaXY+XG4gICAgICAgICAgICAke2lucFBpbGxzID8gYDxkaXYgc3R5bGU9XCJmb250LXNpemU6MTFweFwiPiR7aW5wUGlsbHN9PC9kaXY+YCA6IGA8ZGl2IHN0eWxlPVwiZm9udC1zaXplOjExcHg7Y29sb3I6dmFyKC0tZW1lcmFsZClcIj5ObyByYXcgbWF0ZXJpYWwgaW5wdXRzIHJlcXVpcmVkPC9kaXY+YH1cbiAgICAgICAgICA8L2Rpdj5cbiAgICAgICAgYDtcbiAgICAgIH0pXG4gICAgICAuam9pbignJyk7XG5cbiAgICBib2R5SHRtbCA9IGBcbiAgICAgIDxkaXYgY2xhc3M9XCJmb3JtLXJvd1wiPlxuICAgICAgICA8ZGl2IGNsYXNzPVwiZmllbGRcIj5cbiAgICAgICAgICA8bGFiZWw+QmF0Y2ggTXVsdGlwbGllciAoTHYuJHtwbG90LmxldmVsfSA9ICR7cGxvdC5sZXZlbH14L2JhdGNoKTwvbGFiZWw+XG4gICAgICAgICAgPGlucHV0IHR5cGU9XCJudW1iZXJcIiBtaW49XCIxXCIgbWF4PVwiMjBcIiB2YWx1ZT1cIiR7YmF0Y2hlc31cIiBkYXRhLWRyYWZ0PVwicHJvZEJhdGNoZXNcIiAvPlxuICAgICAgICA8L2Rpdj5cbiAgICAgICAgPGRpdiBjbGFzcz1cImZpZWxkXCI+XG4gICAgICAgICAgPGxhYmVsPlRhcmdldCBRdWFsaXR5IChVcCB0byBVbmxvY2tlZCk8L2xhYmVsPlxuICAgICAgICAgIDxzZWxlY3QgZGF0YS1kcmFmdD1cInByb2RRdWFsaXR5XCI+XG4gICAgICAgICAgICAke1swLCAxLCAyLCAzLCA0LCA1XVxuICAgICAgICAgICAgICAubWFwKChxKSA9PiBgPG9wdGlvbiB2YWx1ZT1cIiR7cX1cIiAke2RyYWZ0LnByb2RRdWFsaXR5ID09PSBxID8gJ3NlbGVjdGVkJyA6ICcnfT5VcCB0byBRJHtxfTwvb3B0aW9uPmApXG4gICAgICAgICAgICAgIC5qb2luKCcnKX1cbiAgICAgICAgICA8L3NlbGVjdD5cbiAgICAgICAgPC9kaXY+XG4gICAgICA8L2Rpdj5cbiAgICAgIDxkaXYgY2xhc3M9XCJzY3JvbGwtbGlzdFwiIHN0eWxlPVwibWF4LWhlaWdodDo0MjBweDtkaXNwbGF5OmZsZXg7ZmxleC1kaXJlY3Rpb246Y29sdW1uO2dhcDo4cHg7XCI+JHtyZWNpcGVzSHRtbH08L2Rpdj5cbiAgICBgO1xuICB9XG5cbiAgcmV0dXJuIGBcbiAgICA8ZGl2IGNsYXNzPVwicGFuZWwtaGVhZGVyXCI+XG4gICAgICA8ZGl2IGNsYXNzPVwiaXRlbS1jZWxsXCI+XG4gICAgICAgICR7cmVuZGVyQnVpbGRpbmdUaHVtYihkZWYsIHRydWUpfVxuICAgICAgICA8ZGl2PlxuICAgICAgICAgIDxkaXYgY2xhc3M9XCJwYW5lbC10aXRsZVwiPiR7ZGVmLm5hbWV9IDxzcGFuIGNsYXNzPVwibGV2ZWwtcGlsbFwiPkx2LiR7cGxvdC5sZXZlbH08L3NwYW4+PC9kaXY+XG4gICAgICAgICAgPGRpdiBjbGFzcz1cInBhbmVsLXN1YlwiPlBsb3QgIyR7cGxvdEluZGV4ICsgMX0gXHUwMEI3IFVwa2VlcCAke2ZtdE1vbmV5KGRlZi5kYWlseVVwa2VlcCAqICgxICsgKHBsb3QubGV2ZWwgLSAxKSAqIDAuNDUpICogZ2V0VXBrZWVwTXVsdChzKSl9L2RheTwvZGl2PlxuICAgICAgICA8L2Rpdj5cbiAgICAgIDwvZGl2PlxuICAgICAgPGRpdiBzdHlsZT1cImRpc3BsYXk6ZmxleDtnYXA6NnB4O1wiPlxuICAgICAgICA8YnV0dG9uIGNsYXNzPVwiYnRuIGJ0bi1hbWJlciBidG4tc21cIiAke2NhblVwZyA/ICcnIDogJ2Rpc2FibGVkJ30gZGF0YS1hY3Rpb249XCJ1cGdyYWRlXCIgZGF0YS1wbG90PVwiJHtwbG90SW5kZXh9XCI+XG4gICAgICAgICAgJHtwbG90LmxldmVsID49IDggPyAnTWF4IEx2JyA6IGBVcGdyYWRlICR7Zm10TW9uZXkodXBnQ29zdCl9YH1cbiAgICAgICAgPC9idXR0b24+XG4gICAgICAgIDxidXR0b24gY2xhc3M9XCJidG4gYnRuLWRhbmdlciBidG4tc21cIiBkYXRhLWFjdGlvbj1cImRlbW9saXNoXCIgZGF0YS1wbG90PVwiJHtwbG90SW5kZXh9XCIgdGl0bGU9XCJEZW1vbGlzaCBmb3IgNDAlIHNhbHZhZ2VcIj5DbGVhcjwvYnV0dG9uPlxuICAgICAgPC9kaXY+XG4gICAgPC9kaXY+XG4gICAgJHtib2R5SHRtbH1cbiAgYDtcbn1cblxuZnVuY3Rpb24gcmVuZGVyUmV0YWlsUGFuZWwoXG4gIHM6IEdhbWVTdGF0ZSxcbiAgcGxvdEluZGV4OiBudW1iZXIsXG4gIGRyYWZ0OiBVaURyYWZ0LFxuICBkZWY6IEJ1aWxkaW5nRGVmXG4pOiBzdHJpbmcge1xuICBjb25zdCBwbG90ID0gcy5wbG90c1twbG90SW5kZXhdO1xuICBpZiAocGxvdC5yZXRhaWwpIHtcbiAgICBjb25zdCByID0gcGxvdC5yZXRhaWw7XG4gICAgY29uc3QgcmF0ZSA9IGVzdGltYXRlUmV0YWlsVW5pdHNQZXJIb3VyKHMsIHBsb3QubGV2ZWwsIHIuaXRlbUlkLCByLnF1YWxpdHksIHIudW5pdFByaWNlKTtcbiAgICBjb25zdCB0b3RhbCA9IHIucXR5UmVtYWluaW5nICsgci5xdHlTb2xkO1xuICAgIGNvbnN0IHBjdCA9IE1hdGgubWluKDEwMCwgTWF0aC5yb3VuZCgoci5xdHlTb2xkIC8gTWF0aC5tYXgoMSwgdG90YWwpKSAqIDEwMCkpO1xuICAgIHJldHVybiBgXG4gICAgICA8ZGl2IGNsYXNzPVwic3ViLWNhcmQgaGlnaGxpZ2h0XCI+XG4gICAgICAgIDxkaXYgc3R5bGU9XCJkaXNwbGF5OmZsZXg7anVzdGlmeS1jb250ZW50OnNwYWNlLWJldHdlZW47YWxpZ24taXRlbXM6Y2VudGVyO1wiPlxuICAgICAgICAgIDxkaXYgY2xhc3M9XCJpdGVtLWNlbGxcIj5cbiAgICAgICAgICAgIDxzcGFuIGNsYXNzPVwiaXRlbS1pY29cIj4ke3Jlc291cmNlSWNvblN2ZyhyLml0ZW1JZCl9PC9zcGFuPlxuICAgICAgICAgICAgPHNwYW4+U2VsbGluZyAke1JFU09VUkNFU1tyLml0ZW1JZF0/Lm5hbWUgPz8gci5pdGVtSWR9PC9zcGFuPlxuICAgICAgICAgIDwvZGl2PlxuICAgICAgICAgIDxzcGFuIGNsYXNzPVwicS1iYWRnZSBxJHtyLnF1YWxpdHl9XCI+USR7ci5xdWFsaXR5fTwvc3Bhbj5cbiAgICAgICAgPC9kaXY+XG4gICAgICAgIDxkaXYgY2xhc3M9XCJwcm9ncmVzcy10cmFja1wiIHN0eWxlPVwiaGVpZ2h0OjEwcHg7XCI+PGRpdiBjbGFzcz1cInByb2dyZXNzLWZpbGwgYW1iZXJcIiBpZD1cImluc3AtcmV0YWlsLWJhclwiIHN0eWxlPVwid2lkdGg6JHtwY3R9JVwiPjwvZGl2PjwvZGl2PlxuICAgICAgICA8ZGl2IHN0eWxlPVwiZGlzcGxheTpncmlkO2dyaWQtdGVtcGxhdGUtY29sdW1uczoxZnIgMWZyO2dhcDo4cHg7Zm9udC1zaXplOjEycHg7XCI+XG4gICAgICAgICAgPGRpdj5TaGVsZiBQcmljZTogPHN0cm9uZyBjbGFzcz1cIm1vbm8gcG9zXCI+JHtmbXRNb25leShyLnVuaXRQcmljZSl9PC9zdHJvbmc+PC9kaXY+XG4gICAgICAgICAgPGRpdj5EZW1hbmQgUmF0ZTogPHN0cm9uZyBjbGFzcz1cIm1vbm9cIj4ke3JhdGUudG9GaXhlZCgxKX0gdS9ocjwvc3Ryb25nPjwvZGl2PlxuICAgICAgICAgIDxkaXY+U29sZDogPHN0cm9uZyBjbGFzcz1cIm1vbm9cIiBpZD1cImluc3AtcmV0YWlsLXNvbGRcIj4ke3IucXR5U29sZH0gLyAke3RvdGFsfTwvc3Ryb25nPjwvZGl2PlxuICAgICAgICAgIDxkaXY+RXN0LiBSZXZlbnVlOiA8c3Ryb25nIGNsYXNzPVwibW9ubyBwb3NcIiBpZD1cImluc3AtcmV0YWlsLXJldlwiPiR7Zm10TW9uZXkoci5xdHlSZW1haW5pbmcgKiByLnVuaXRQcmljZSl9PC9zdHJvbmc+PC9kaXY+XG4gICAgICAgIDwvZGl2PlxuICAgICAgICA8YnV0dG9uIGNsYXNzPVwiYnRuIGJ0bi1kYW5nZXIgYnRuLXNtXCIgZGF0YS1hY3Rpb249XCJjYW5jZWwtcmV0YWlsXCIgZGF0YS1wbG90PVwiJHtwbG90SW5kZXh9XCI+UmVjYWxsIFVuc29sZCBTdG9jazwvYnV0dG9uPlxuICAgICAgPC9kaXY+XG4gICAgYDtcbiAgfVxuXG4gIGNvbnN0IGFsbG93ZWQgPSBkZWYuc2VsbHNJdGVtcztcbiAgY29uc3QgcmV0YWlsTG90cyA9IHMuaW52ZW50b3J5LmZpbHRlcihcbiAgICAobCkgPT5cbiAgICAgIFJFU09VUkNFU1tsLml0ZW1JZF0/LnJldGFpbEVsaWdpYmxlICYmXG4gICAgICAoIWFsbG93ZWQgfHwgYWxsb3dlZC5pbmNsdWRlcyhsLml0ZW1JZCkpICYmXG4gICAgICBsLnF0eSA+IDBcbiAgKTtcbiAgaWYgKHJldGFpbExvdHMubGVuZ3RoID09PSAwKSB7XG4gICAgY29uc3Qgc2FtcGxlTmFtZXMgPSAoYWxsb3dlZCA/PyBbXSlcbiAgICAgIC5zbGljZSgwLCA2KVxuICAgICAgLm1hcCgoaWQpID0+IFJFU09VUkNFU1tpZF0/Lm5hbWUgPz8gaWQpXG4gICAgICAuam9pbignLCAnKTtcbiAgICByZXR1cm4gYFxuICAgICAgPGRpdiBjbGFzcz1cInN1Yi1jYXJkXCI+XG4gICAgICAgIDxkaXYgc3R5bGU9XCJmb250LXdlaWdodDo3MDA7Y29sb3I6dmFyKC0tYW1iZXIpXCI+Tm8gTWF0Y2hpbmcgU3RvY2sgaW4gV2FyZWhvdXNlPC9kaXY+XG4gICAgICAgIDxkaXYgc3R5bGU9XCJmb250LXNpemU6MTJweDtjb2xvcjp2YXIoLS10ZXh0LTEpXCI+JHtkZWYubmFtZX0gc2VsbHM6ICR7c2FtcGxlTmFtZXMgfHwgJ2VsaWdpYmxlIHJldGFpbCBnb29kcyd9JHthbGxvd2VkICYmIGFsbG93ZWQubGVuZ3RoID4gNiA/ICcsIC4uLicgOiAnJ30uIFByb2R1Y2UgdGhlbSBvciBidXkgc3RvY2sgb24gdGhlIFNwb3QgTWFya2V0LjwvZGl2PlxuICAgICAgICA8YnV0dG9uIGNsYXNzPVwiYnRuIGJ0bi1zbVwiIGRhdGEtYWN0aW9uPVwic2VsZWN0LXRhYlwiIGRhdGEtdGFiPVwibWFya2V0XCI+T3BlbiBTcG90IE1hcmtldDwvYnV0dG9uPlxuICAgICAgPC9kaXY+XG4gICAgYDtcbiAgfVxuXG4gIGxldCBzZWxlY3RlZExvdCA9IHJldGFpbExvdHMuZmluZCgobCkgPT4gYCR7bC5pdGVtSWR9OiR7bC5xdWFsaXR5fWAgPT09IGRyYWZ0LnJldGFpbEl0ZW1LZXkpO1xuICBpZiAoIXNlbGVjdGVkTG90KSB7XG4gICAgc2VsZWN0ZWRMb3QgPSByZXRhaWxMb3RzWzBdO1xuICAgIGRyYWZ0LnJldGFpbEl0ZW1LZXkgPSBgJHtzZWxlY3RlZExvdC5pdGVtSWR9OiR7c2VsZWN0ZWRMb3QucXVhbGl0eX1gO1xuICAgIGRyYWZ0LnJldGFpbFF0eSA9IE1hdGgubWluKE1hdGguZmxvb3Ioc2VsZWN0ZWRMb3QucXR5KSwgNTApO1xuICAgIGRyYWZ0LnJldGFpbFByaWNlID0gTWF0aC5yb3VuZChnZXRTcG90UHJpY2Uocywgc2VsZWN0ZWRMb3QuaXRlbUlkLCBzZWxlY3RlZExvdC5xdWFsaXR5KSAqIDEuMTggKiAxMDApIC8gMTAwO1xuICB9XG5cbiAgY29uc3Qgc3BvdCA9IGdldFNwb3RQcmljZShzLCBzZWxlY3RlZExvdC5pdGVtSWQsIHNlbGVjdGVkTG90LnF1YWxpdHkpO1xuICBjb25zdCBtaW5QID0gTWF0aC5tYXgoMC41LCBNYXRoLnJvdW5kKHNwb3QgKiAwLjggKiAxMDApIC8gMTAwKTtcbiAgY29uc3QgbWF4UCA9IE1hdGgucm91bmQoc3BvdCAqIDEuNiAqIDEwMCkgLyAxMDA7XG4gIGNvbnN0IG1heFF0eSA9IE1hdGgubWF4KDEsIE1hdGguZmxvb3Ioc2VsZWN0ZWRMb3QucXR5KSk7XG4gIGNvbnN0IHF0eSA9IE1hdGgubWF4KDEsIE1hdGgubWluKG1heFF0eSwgZHJhZnQucmV0YWlsUXR5KSk7XG4gIGNvbnN0IHByaWNlID0gTWF0aC5tYXgobWluUCwgTWF0aC5taW4obWF4UCwgZHJhZnQucmV0YWlsUHJpY2UpKTtcbiAgY29uc3QgcmF0ZSA9IGVzdGltYXRlUmV0YWlsVW5pdHNQZXJIb3VyKHMsIHBsb3QubGV2ZWwsIHNlbGVjdGVkTG90Lml0ZW1JZCwgc2VsZWN0ZWRMb3QucXVhbGl0eSwgcHJpY2UpO1xuICBjb25zdCBtYXJnaW4gPSBwcmljZSAtIHNlbGVjdGVkTG90LmF2Z0Nvc3Q7XG4gIGNvbnN0IHN0ZXAgPSBzcG90ID4gMTAwID8gMSA6IDAuMDU7XG5cbiAgcmV0dXJuIGBcbiAgICA8ZGl2IGNsYXNzPVwic3ViLWNhcmRcIj5cbiAgICAgIDxkaXYgc3R5bGU9XCJmb250LXNpemU6MTJweDtjb2xvcjp2YXIoLS10ZXh0LTIpO21hcmdpbi1ib3R0b206NHB4O1wiPlxuICAgICAgICBSZXRhaWwgQm9vc3Q6IDxzdHJvbmcgY2xhc3M9XCJwb3NcIj4keyhnZXRSZXRhaWxTcGVlZE11bHQocykgKiAxMDApLnRvRml4ZWQoMCl9JSBzcGVlZDwvc3Ryb25nPiBcdTAwQjcgPHN0cm9uZyBjbGFzcz1cInBvc1wiPiskeygoZ2V0UmV0YWlsTWFyZ2luQm9udXMocykgLSAxKSAqIDEwMCkudG9GaXhlZCgwKX0lIG1hcmdpbjwvc3Ryb25nPlxuICAgICAgPC9kaXY+XG4gICAgICA8ZGl2IGNsYXNzPVwiZm9ybS1yb3dcIj5cbiAgICAgICAgPGRpdiBjbGFzcz1cImZpZWxkXCI+XG4gICAgICAgICAgPGxhYmVsPlNlbGVjdCBSZXRhaWwgTG90PC9sYWJlbD5cbiAgICAgICAgICA8c2VsZWN0IGRhdGEtZHJhZnQ9XCJyZXRhaWxJdGVtS2V5XCI+XG4gICAgICAgICAgICAke3JldGFpbExvdHNcbiAgICAgICAgICAgICAgLm1hcChcbiAgICAgICAgICAgICAgICAobCkgPT5cbiAgICAgICAgICAgICAgICAgIGA8b3B0aW9uIHZhbHVlPVwiJHtsLml0ZW1JZH06JHtsLnF1YWxpdHl9XCIgJHtcbiAgICAgICAgICAgICAgICAgICAgYCR7bC5pdGVtSWR9OiR7bC5xdWFsaXR5fWAgPT09IGRyYWZ0LnJldGFpbEl0ZW1LZXkgPyAnc2VsZWN0ZWQnIDogJydcbiAgICAgICAgICAgICAgICAgIH0+JHtSRVNPVVJDRVNbbC5pdGVtSWRdLm5hbWV9IChRJHtsLnF1YWxpdHl9KSBcdTIwMTQgJHtsLnF0eX0gaW4gc3RvY2s8L29wdGlvbj5gXG4gICAgICAgICAgICAgIClcbiAgICAgICAgICAgICAgLmpvaW4oJycpfVxuICAgICAgICAgIDwvc2VsZWN0PlxuICAgICAgICA8L2Rpdj5cbiAgICAgICAgPGRpdiBjbGFzcz1cImZpZWxkXCIgc3R5bGU9XCJtYXgtd2lkdGg6MTEwcHg7XCI+XG4gICAgICAgICAgPGxhYmVsPlF1YW50aXR5PC9sYWJlbD5cbiAgICAgICAgICA8aW5wdXQgdHlwZT1cIm51bWJlclwiIG1pbj1cIjFcIiBtYXg9XCIke21heFF0eX1cIiB2YWx1ZT1cIiR7cXR5fVwiIGRhdGEtZHJhZnQ9XCJyZXRhaWxRdHlcIiAvPlxuICAgICAgICA8L2Rpdj5cbiAgICAgIDwvZGl2PlxuXG4gICAgICA8ZGl2IGNsYXNzPVwiZmllbGRcIiBzdHlsZT1cIm1hcmdpbi1ib3R0b206OHB4O1wiPlxuICAgICAgICA8bGFiZWw+UmV0YWlsIFByaWNlOiA8c3Ryb25nIGNsYXNzPVwibW9ubyBwb3NcIj4ke2ZtdE1vbmV5KHByaWNlKX08L3N0cm9uZz4gKFNwb3Q6ICR7Zm10TW9uZXkoc3BvdCl9IFx1MDBCNyBNYXJnaW46IDxzcGFuIGNsYXNzPVwiJHttYXJnaW4gPj0gMCA/ICdwb3MnIDogJ25lZyd9XCI+JHtmbXRNb25leShtYXJnaW4pfS91PC9zcGFuPik8L2xhYmVsPlxuICAgICAgICA8aW5wdXQgdHlwZT1cInJhbmdlXCIgbWluPVwiJHttaW5QfVwiIG1heD1cIiR7bWF4UH1cIiBzdGVwPVwiJHtzdGVwfVwiIHZhbHVlPVwiJHtwcmljZX1cIiBkYXRhLWRyYWZ0PVwicmV0YWlsUHJpY2VcIiAvPlxuICAgICAgPC9kaXY+XG5cbiAgICAgIDxkaXYgc3R5bGU9XCJkaXNwbGF5OmZsZXg7anVzdGlmeS1jb250ZW50OnNwYWNlLWJldHdlZW47YWxpZ24taXRlbXM6Y2VudGVyO2ZvbnQtc2l6ZToxMnB4O21hcmdpbi1ib3R0b206OHB4O1wiPlxuICAgICAgICA8c3Bhbj5Fc3QuIERlbWFuZDogPHN0cm9uZyBjbGFzcz1cIm1vbm9cIj4ke3JhdGUudG9GaXhlZCgxKX0gdW5pdHMvaHI8L3N0cm9uZz48L3NwYW4+XG4gICAgICAgIDxzcGFuPlByb2plY3RlZCBTYWxlczogPHN0cm9uZyBjbGFzcz1cIm1vbm8gcG9zXCI+JHtmbXRNb25leShxdHkgKiBwcmljZSl9PC9zdHJvbmc+PC9zcGFuPlxuICAgICAgPC9kaXY+XG5cbiAgICAgIDxidXR0b24gY2xhc3M9XCJidG4gYnRuLXByaW1hcnlcIiBkYXRhLWFjdGlvbj1cInN0YXJ0LXJldGFpbFwiIGRhdGEtcGxvdD1cIiR7cGxvdEluZGV4fVwiPlxuICAgICAgICBTdG9jayBTaGVsdmVzICZhbXA7IE9wZW4gU2FsZXNcbiAgICAgIDwvYnV0dG9uPlxuICAgIDwvZGl2PlxuICBgO1xufVxuXG4vLyAtLS0tLS0tLS0tIFRhYiAyOiBXYXJlaG91c2UgLS0tLS0tLS0tLVxuXG5mdW5jdGlvbiByZW5kZXJXYXJlaG91c2VUYWIoczogR2FtZVN0YXRlKTogc3RyaW5nIHtcbiAgY29uc3QgaW52VmFsID0gZ2V0SW52ZW50b3J5VmFsdWUocyk7XG4gIGNvbnN0IHJvd3MgPVxuICAgIHMuaW52ZW50b3J5Lmxlbmd0aCA9PT0gMFxuICAgICAgPyBgPHRyPjx0ZCBjb2xzcGFuPVwiN1wiIGNsYXNzPVwibXV0ZWRcIiBzdHlsZT1cInRleHQtYWxpZ246Y2VudGVyO3BhZGRpbmc6MjRweDtcIj5XYXJlaG91c2UgaXMgZW1wdHkuIFByb2R1Y2UgZ29vZHMgb24gdGhlIE1hcCBvciBidXkgZnJvbSB0aGUgU3BvdCBNYXJrZXQuPC90ZD48L3RyPmBcbiAgICAgIDogcy5pbnZlbnRvcnlcbiAgICAgICAgICAubWFwKChsb3QpID0+IHtcbiAgICAgICAgICAgIGNvbnN0IGRlZiA9IFJFU09VUkNFU1tsb3QuaXRlbUlkXTtcbiAgICAgICAgICAgIGlmICghZGVmKSByZXR1cm4gJyc7XG4gICAgICAgICAgICBjb25zdCBzcG90ID0gZ2V0U3BvdFByaWNlKHMsIGxvdC5pdGVtSWQsIGxvdC5xdWFsaXR5KTtcbiAgICAgICAgICAgIGNvbnN0IHRvdGFsVmFsID0gc3BvdCAqIGxvdC5xdHk7XG4gICAgICAgICAgICBjb25zdCBwbmwgPSAoc3BvdCAtIGxvdC5hdmdDb3N0KSAqIGxvdC5xdHk7XG4gICAgICAgICAgICByZXR1cm4gYFxuICAgICAgICAgICAgICA8dHI+XG4gICAgICAgICAgICAgICAgPHRkPlxuICAgICAgICAgICAgICAgICAgPGRpdiBjbGFzcz1cIml0ZW0tY2VsbFwiPlxuICAgICAgICAgICAgICAgICAgICA8c3BhbiBjbGFzcz1cIml0ZW0taWNvXCI+JHtyZXNvdXJjZUljb25TdmcobG90Lml0ZW1JZCl9PC9zcGFuPlxuICAgICAgICAgICAgICAgICAgICA8c3Bhbj4ke2RlZi5uYW1lfTwvc3Bhbj5cbiAgICAgICAgICAgICAgICAgIDwvZGl2PlxuICAgICAgICAgICAgICAgIDwvdGQ+XG4gICAgICAgICAgICAgICAgPHRkPjxzcGFuIGNsYXNzPVwicS1iYWRnZSBxJHtsb3QucXVhbGl0eX1cIj5RJHtsb3QucXVhbGl0eX08L3NwYW4+PC90ZD5cbiAgICAgICAgICAgICAgICA8dGQgY2xhc3M9XCJtb25vXCI+JHtsb3QucXR5LnRvTG9jYWxlU3RyaW5nKCl9PC90ZD5cbiAgICAgICAgICAgICAgICA8dGQgY2xhc3M9XCJtb25vXCI+JHtmbXRNb25leShsb3QuYXZnQ29zdCl9PC90ZD5cbiAgICAgICAgICAgICAgICA8dGQgY2xhc3M9XCJtb25vXCI+JHtmbXRNb25leShzcG90KX08L3RkPlxuICAgICAgICAgICAgICAgIDx0ZCBjbGFzcz1cIm1vbm8gJHtwbmwgPj0gMCA/ICdwb3MnIDogJ25lZyd9XCI+JHtmbXRNb25leSh0b3RhbFZhbCl9ICgke3BubCA+PSAwID8gJysnIDogJyd9JHtmbXRNb25leShwbmwpfSk8L3RkPlxuICAgICAgICAgICAgICAgIDx0ZD5cbiAgICAgICAgICAgICAgICAgIDxkaXYgc3R5bGU9XCJkaXNwbGF5OmZsZXg7Z2FwOjZweDtmbGV4LXdyYXA6d3JhcDtcIj5cbiAgICAgICAgICAgICAgICAgICAgPGJ1dHRvbiBjbGFzcz1cImJ0biBidG4tc20gYnRuLXByaW1hcnlcIiBkYXRhLWFjdGlvbj1cInF1aWNrLXNlbGwtc3BvdFwiIGRhdGEtaXRlbT1cIiR7bG90Lml0ZW1JZH1cIiBkYXRhLXF1YWxpdHk9XCIke2xvdC5xdWFsaXR5fVwiIGRhdGEtcXR5PVwiJHtNYXRoLmZsb29yKGxvdC5xdHkpfVwiPlNlbGwgU3BvdDwvYnV0dG9uPlxuICAgICAgICAgICAgICAgICAgICA8YnV0dG9uIGNsYXNzPVwiYnRuIGJ0bi1zbVwiIGRhdGEtYWN0aW9uPVwicXVpY2stYjJiXCIgZGF0YS1pdGVtPVwiJHtsb3QuaXRlbUlkfVwiIGRhdGEtcXVhbGl0eT1cIiR7bG90LnF1YWxpdHl9XCIgZGF0YS1xdHk9XCIke01hdGguZmxvb3IobG90LnF0eSl9XCI+U2VuZCBCMkI8L2J1dHRvbj5cbiAgICAgICAgICAgICAgICAgIDwvZGl2PlxuICAgICAgICAgICAgICAgIDwvdGQ+XG4gICAgICAgICAgICAgIDwvdHI+XG4gICAgICAgICAgICBgO1xuICAgICAgICAgIH0pXG4gICAgICAgICAgLmpvaW4oJycpO1xuXG4gIHJldHVybiBgXG4gICAgPHNlY3Rpb24gY2xhc3M9XCJwYW5lbFwiPlxuICAgICAgPGRpdiBjbGFzcz1cInBhbmVsLWhlYWRlclwiPlxuICAgICAgICA8ZGl2PlxuICAgICAgICAgIDxkaXYgY2xhc3M9XCJwYW5lbC10aXRsZVwiPkNlbnRyYWwgV2FyZWhvdXNlIEludmVudG9yeTwvZGl2PlxuICAgICAgICAgIDxkaXYgY2xhc3M9XCJwYW5lbC1zdWJcIj4ke3MuaW52ZW50b3J5Lmxlbmd0aH0gQWN0aXZlIFNLVXMgXHUwMEI3IFRvdGFsIE1hcmtldCBWYWx1YXRpb246IDxzdHJvbmcgY2xhc3M9XCJtb25vIHBvc1wiPiR7Zm10TW9uZXkoaW52VmFsKX08L3N0cm9uZz48L2Rpdj5cbiAgICAgICAgPC9kaXY+XG4gICAgICAgIDxkaXYgc3R5bGU9XCJmb250LXNpemU6MTJweDtjb2xvcjp2YXIoLS10ZXh0LTIpXCI+U3BvdCBNYXJrZXQgRmVlOiA8c3BhbiBjbGFzcz1cIm1vbm9cIj4keyhnZXRNYXJrZXRGZWVSYXRlKHMpICogMTAwKS50b0ZpeGVkKDIpfSU8L3NwYW4+IFx1MDBCNyBCMkIgRmVlOiA8c3BhbiBjbGFzcz1cIm1vbm8gcG9zXCI+MC4wMCU8L3NwYW4+PC9kaXY+XG4gICAgICA8L2Rpdj5cbiAgICAgIDxkaXYgY2xhc3M9XCJ0YWJsZS13cmFwXCI+XG4gICAgICAgIDx0YWJsZT5cbiAgICAgICAgICA8dGhlYWQ+XG4gICAgICAgICAgICA8dHI+XG4gICAgICAgICAgICAgIDx0aD5Qcm9kdWN0PC90aD5cbiAgICAgICAgICAgICAgPHRoPlF1YWxpdHk8L3RoPlxuICAgICAgICAgICAgICA8dGg+UXVhbnRpdHk8L3RoPlxuICAgICAgICAgICAgICA8dGg+QXZnIENvc3Q8L3RoPlxuICAgICAgICAgICAgICA8dGg+U3BvdCBQcmljZTwvdGg+XG4gICAgICAgICAgICAgIDx0aD5NYXJrZXQgVmFsdWUgKFAmYW1wO0wpPC90aD5cbiAgICAgICAgICAgICAgPHRoPlF1aWNrIEFjdGlvbnM8L3RoPlxuICAgICAgICAgICAgPC90cj5cbiAgICAgICAgICA8L3RoZWFkPlxuICAgICAgICAgIDx0Ym9keT4ke3Jvd3N9PC90Ym9keT5cbiAgICAgICAgPC90YWJsZT5cbiAgICAgIDwvZGl2PlxuICAgIDwvc2VjdGlvbj5cbiAgYDtcbn1cblxuLy8gLS0tLS0tLS0tLSBUYWIgMzogTGl2ZSBTcG90IE1hcmtldCAtLS0tLS0tLS0tXG5cbmNvbnN0IE1BUktFVF9DQVRTOiBBcnJheTx7IGlkOiBzdHJpbmc7IGxhYmVsOiBzdHJpbmcgfT4gPSBbXG4gIHsgaWQ6ICdhbGwnLCBsYWJlbDogJ0FsbCcgfSxcbiAgeyBpZDogJ3JhdycsIGxhYmVsOiAnUmF3JyB9LFxuICB7IGlkOiAnYWdyaWN1bHR1cmUnLCBsYWJlbDogJ0FncmknIH0sXG4gIHsgaWQ6ICdmb29kJywgbGFiZWw6ICdGb29kJyB9LFxuICB7IGlkOiAnbWF0ZXJpYWxzJywgbGFiZWw6ICdNYXRlcmlhbHMnIH0sXG4gIHsgaWQ6ICdjb25zdHJ1Y3Rpb24nLCBsYWJlbDogJ0NvbnN0LicgfSxcbiAgeyBpZDogJ2VsZWN0cm9uaWNzJywgbGFiZWw6ICdFbGVjLicgfSxcbiAgeyBpZDogJ2F1dG9tb3RpdmUnLCBsYWJlbDogJ0F1dG8nIH0sXG4gIHsgaWQ6ICdhZXJvc3BhY2UnLCBsYWJlbDogJ0Flcm8nIH0sXG4gIHsgaWQ6ICdmYXNoaW9uJywgbGFiZWw6ICdGYXNoaW9uJyB9LFxuICB7IGlkOiAnc2Vhc29uYWwnLCBsYWJlbDogJ1NlYXNvbmFsJyB9LFxuICB7IGlkOiAncmVzZWFyY2gnLCBsYWJlbDogJ1ImRCcgfSxcbl07XG5cbmZ1bmN0aW9uIHJlbmRlck1hcmtldFRhYihzOiBHYW1lU3RhdGUsIGRyYWZ0OiBVaURyYWZ0KTogc3RyaW5nIHtcbiAgY29uc3QgcXVlcnkgPSBkcmFmdC5tYXJrZXRTZWFyY2gudHJpbSgpLnRvTG93ZXJDYXNlKCk7XG4gIGNvbnN0IGl0ZW1zID0gUkVTT1VSQ0VfTElTVC5maWx0ZXIoKHIpID0+IHtcbiAgICBpZiAoZHJhZnQubWFya2V0Q2F0ZWdvcnkgIT09ICdhbGwnICYmIHIuY2F0ZWdvcnkgIT09IGRyYWZ0Lm1hcmtldENhdGVnb3J5KSByZXR1cm4gZmFsc2U7XG4gICAgaWYgKHF1ZXJ5ICYmICFyLm5hbWUudG9Mb3dlckNhc2UoKS5pbmNsdWRlcyhxdWVyeSkpIHJldHVybiBmYWxzZTtcbiAgICByZXR1cm4gdHJ1ZTtcbiAgfSk7XG5cbiAgY29uc3Qgc2VsSWQgPSBSRVNPVVJDRVNbcy5zZWxlY3RlZE1hcmtldEl0ZW1dID8gcy5zZWxlY3RlZE1hcmtldEl0ZW0gOiBSRVNPVVJDRV9MSVNUWzBdLmlkO1xuICBjb25zdCBzZWxEZWYgPSBSRVNPVVJDRVNbc2VsSWRdO1xuICBjb25zdCBzZWxFbnRyeSA9IHMubWFya2V0W3NlbElkXTtcbiAgY29uc3Qgc2VsUSA9IHMuc2VsZWN0ZWRNYXJrZXRRdWFsaXR5O1xuICBjb25zdCB1bml0UHJpY2UgPSBnZXRTcG90UHJpY2Uocywgc2VsSWQsIHNlbFEpO1xuICBjb25zdCBmZWVSYXRlID0gZ2V0TWFya2V0RmVlUmF0ZShzKTtcbiAgY29uc3Qgb3duZWRRID0gZ2V0TG90UXR5KHMsIHNlbElkLCBzZWxRKTtcbiAgY29uc3QgcXR5ID0gTWF0aC5tYXgoMSwgZHJhZnQubWFya2V0UXR5KTtcbiAgY29uc3QgYnV5VG90YWwgPSB1bml0UHJpY2UgKiBxdHkgKiAoMSArIGZlZVJhdGUpO1xuICBjb25zdCBzZWxsVG90YWwgPSB1bml0UHJpY2UgKiBxdHkgKiAoMSAtIGZlZVJhdGUpO1xuICBjb25zdCBwY3RDaGFuZ2UgPSAoKHNlbEVudHJ5LnByaWNlIC0gc2VsRW50cnkucHJldlByaWNlKSAvIE1hdGgubWF4KDAuMDEsIHNlbEVudHJ5LnByZXZQcmljZSkpICogMTAwO1xuXG4gIGNvbnN0IGxpc3RSb3dzID1cbiAgICBpdGVtcy5sZW5ndGggPT09IDBcbiAgICAgID8gYDx0cj48dGQgY29sc3Bhbj1cIjRcIiBjbGFzcz1cIm11dGVkXCIgc3R5bGU9XCJ0ZXh0LWFsaWduOmNlbnRlcjtwYWRkaW5nOjE4cHg7XCI+Tm8gY29tbW9kaXRpZXMgbWF0Y2ggXCIke2RyYWZ0Lm1hcmtldFNlYXJjaH1cIi48L3RkPjwvdHI+YFxuICAgICAgOiBpdGVtc1xuICAgICAgICAgIC5tYXAoKHIpID0+IHtcbiAgICAgICAgICAgIGNvbnN0IG0gPSBzLm1hcmtldFtyLmlkXTtcbiAgICAgICAgICAgIGNvbnN0IGNoZyA9ICgobS5wcmljZSAtIG0ucHJldlByaWNlKSAvIE1hdGgubWF4KDAuMDEsIG0ucHJldlByaWNlKSkgKiAxMDA7XG4gICAgICAgICAgICBjb25zdCBhY3RpdmUgPSByLmlkID09PSBzZWxJZCA/ICdzdHlsZT1cImJhY2tncm91bmQ6cmdiYSg2LDE4MiwyMTIsMC4xNCk7Y3Vyc29yOnBvaW50ZXI7XCInIDogJ3N0eWxlPVwiY3Vyc29yOnBvaW50ZXI7XCInO1xuICAgICAgICAgICAgcmV0dXJuIGBcbiAgICAgICAgICAgICAgPHRyICR7YWN0aXZlfSBkYXRhLWFjdGlvbj1cInNlbGVjdC1tYXJrZXQtaXRlbVwiIGRhdGEtaXRlbT1cIiR7ci5pZH1cIj5cbiAgICAgICAgICAgICAgICA8dGQ+XG4gICAgICAgICAgICAgICAgICA8ZGl2IGNsYXNzPVwiaXRlbS1jZWxsXCI+XG4gICAgICAgICAgICAgICAgICAgIDxzcGFuIGNsYXNzPVwiaXRlbS1pY29cIj4ke3Jlc291cmNlSWNvblN2ZyhyLmlkKX08L3NwYW4+XG4gICAgICAgICAgICAgICAgICAgIDxzcGFuPiR7ci5uYW1lfTwvc3Bhbj5cbiAgICAgICAgICAgICAgICAgIDwvZGl2PlxuICAgICAgICAgICAgICAgIDwvdGQ+XG4gICAgICAgICAgICAgICAgPHRkIGNsYXNzPVwibW9ub1wiPiR7Zm10TW9uZXkobS5wcmljZSl9PC90ZD5cbiAgICAgICAgICAgICAgICA8dGQgY2xhc3M9XCJtb25vICR7Y2hnID49IDAgPyAncG9zJyA6ICduZWcnfVwiPiR7Y2hnID49IDAgPyAnKycgOiAnJ30ke2NoZy50b0ZpeGVkKDEpfSU8L3RkPlxuICAgICAgICAgICAgICAgIDx0ZCBjbGFzcz1cIm1vbm8gbXV0ZWRcIj4ke2dldFN0b2NrUXR5KHMsIHIuaWQsIDApfTwvdGQ+XG4gICAgICAgICAgICAgIDwvdHI+XG4gICAgICAgICAgICBgO1xuICAgICAgICAgIH0pXG4gICAgICAgICAgLmpvaW4oJycpO1xuXG4gIGNvbnN0IGJpZHNIdG1sID0gc2VsRW50cnkuYmlkc1xuICAgIC5tYXAoXG4gICAgICAoYikgPT5cbiAgICAgICAgYDxkaXYgc3R5bGU9XCJkaXNwbGF5OmZsZXg7anVzdGlmeS1jb250ZW50OnNwYWNlLWJldHdlZW47Zm9udC1zaXplOjEycHg7XCIgY2xhc3M9XCJtb25vXCI+PHNwYW4gY2xhc3M9XCJwb3NcIj4ke2ZtdE1vbmV5KGIucHJpY2UgKiBxdWFsaXR5TXVsdGlwbGllcihzZWxRKSl9PC9zcGFuPjxzcGFuIGNsYXNzPVwibXV0ZWRcIj4ke2IucXR5fTwvc3Bhbj48L2Rpdj5gXG4gICAgKVxuICAgIC5qb2luKCcnKTtcbiAgY29uc3QgYXNrc0h0bWwgPSBzZWxFbnRyeS5hc2tzXG4gICAgLm1hcChcbiAgICAgIChhKSA9PlxuICAgICAgICBgPGRpdiBzdHlsZT1cImRpc3BsYXk6ZmxleDtqdXN0aWZ5LWNvbnRlbnQ6c3BhY2UtYmV0d2Vlbjtmb250LXNpemU6MTJweDtcIiBjbGFzcz1cIm1vbm9cIj48c3BhbiBjbGFzcz1cIm5lZ1wiPiR7Zm10TW9uZXkoYS5wcmljZSAqIHF1YWxpdHlNdWx0aXBsaWVyKHNlbFEpKX08L3NwYW4+PHNwYW4gY2xhc3M9XCJtdXRlZFwiPiR7YS5xdHl9PC9zcGFuPjwvZGl2PmBcbiAgICApXG4gICAgLmpvaW4oJycpO1xuXG4gIHJldHVybiBgXG4gICAgPGRpdiBjbGFzcz1cInNwbGl0LTJcIj5cbiAgICAgIDxzZWN0aW9uIGNsYXNzPVwicGFuZWxcIj5cbiAgICAgICAgPGRpdiBjbGFzcz1cInBhbmVsLWhlYWRlclwiPlxuICAgICAgICAgIDxkaXY+XG4gICAgICAgICAgICA8ZGl2IGNsYXNzPVwicGFuZWwtdGl0bGVcIj5MaXZlIENvbW1vZGl0eSBFeGNoYW5nZTwvZGl2PlxuICAgICAgICAgICAgPGRpdiBjbGFzcz1cInBhbmVsLXN1YlwiPiR7aXRlbXMubGVuZ3RofSBvZiAke1JFU09VUkNFX0xJU1QubGVuZ3RofSBjb21tb2RpdGllcyBzaG93bjwvZGl2PlxuICAgICAgICAgIDwvZGl2PlxuICAgICAgICA8L2Rpdj5cbiAgICAgICAgPGRpdiBjbGFzcz1cImZpbHRlci1yb3dcIj5cbiAgICAgICAgICAke01BUktFVF9DQVRTLm1hcChcbiAgICAgICAgICAgIChjKSA9PlxuICAgICAgICAgICAgICBgPGJ1dHRvbiBjbGFzcz1cImJ0biBidG4tc20gJHtkcmFmdC5tYXJrZXRDYXRlZ29yeSA9PT0gYy5pZCA/ICdidG4tcHJpbWFyeScgOiAnJ31cIiBkYXRhLWFjdGlvbj1cIm1hcmtldC1jYXRcIiBkYXRhLWNhdD1cIiR7Yy5pZH1cIj4ke2MubGFiZWx9PC9idXR0b24+YFxuICAgICAgICAgICkuam9pbignJyl9XG4gICAgICAgIDwvZGl2PlxuICAgICAgICA8aW5wdXQgdHlwZT1cInRleHRcIiBjbGFzcz1cInNlYXJjaC1pbnB1dFwiIHBsYWNlaG9sZGVyPVwiU2VhcmNoIGNvbW1vZGl0aWVzIChlLmcuIFN0ZWVsLCBTYXRlbGxpdGUsIEFwcGxlcywgUGV0cm9sLi4uKVwiIHZhbHVlPVwiJHtkcmFmdC5tYXJrZXRTZWFyY2gucmVwbGFjZSgvXCIvZywgJyZxdW90OycpfVwiIGRhdGEtZHJhZnQ9XCJtYXJrZXRTZWFyY2hcIiAvPlxuICAgICAgICA8ZGl2IGNsYXNzPVwidGFibGUtd3JhcCBzY3JvbGwtbGlzdFwiIHN0eWxlPVwibWF4LWhlaWdodDo0ODBweDtcIj5cbiAgICAgICAgICA8dGFibGU+XG4gICAgICAgICAgICA8dGhlYWQ+XG4gICAgICAgICAgICAgIDx0cj48dGg+Q29tbW9kaXR5PC90aD48dGg+UTAgU3BvdDwvdGg+PHRoPjFoIENoZzwvdGg+PHRoPk93bmVkPC90aD48L3RyPlxuICAgICAgICAgICAgPC90aGVhZD5cbiAgICAgICAgICAgIDx0Ym9keT4ke2xpc3RSb3dzfTwvdGJvZHk+XG4gICAgICAgICAgPC90YWJsZT5cbiAgICAgICAgPC9kaXY+XG4gICAgICA8L3NlY3Rpb24+XG5cbiAgICAgIDxhc2lkZSBjbGFzcz1cInBhbmVsXCI+XG4gICAgICAgIDxkaXYgY2xhc3M9XCJwYW5lbC1oZWFkZXJcIj5cbiAgICAgICAgICA8ZGl2IGNsYXNzPVwiaXRlbS1jZWxsXCI+XG4gICAgICAgICAgICA8c3BhbiBjbGFzcz1cIml0ZW0taWNvXCI+JHtyZXNvdXJjZUljb25Tdmcoc2VsSWQsIDI0KX08L3NwYW4+XG4gICAgICAgICAgICA8ZGl2PlxuICAgICAgICAgICAgICA8ZGl2IGNsYXNzPVwicGFuZWwtdGl0bGVcIj4ke3NlbERlZi5uYW1lfTwvZGl2PlxuICAgICAgICAgICAgICA8ZGl2IGNsYXNzPVwicGFuZWwtc3ViXCI+MjRoIFZvbDogPHNwYW4gY2xhc3M9XCJtb25vXCI+JHtzZWxFbnRyeS52b2x1bWUyNGgudG9Mb2NhbGVTdHJpbmcoKX08L3NwYW4+IFx1MDBCNyBUcmFuc3BvcnQ6IDxzcGFuIGNsYXNzPVwibW9ub1wiPiR7c2VsRGVmLnRyYW5zcG9ydFBlclVuaXR9PC9zcGFuPiBcdTAwQjcgRmVlOiA8c3BhbiBjbGFzcz1cIm1vbm9cIj4keyhmZWVSYXRlICogMTAwKS50b0ZpeGVkKDIpfSU8L3NwYW4+PC9kaXY+XG4gICAgICAgICAgICA8L2Rpdj5cbiAgICAgICAgICA8L2Rpdj5cbiAgICAgICAgICA8ZGl2IHN0eWxlPVwidGV4dC1hbGlnbjpyaWdodDtcIj5cbiAgICAgICAgICAgIDxkaXYgY2xhc3M9XCJtb25vXCIgc3R5bGU9XCJmb250LXNpemU6MThweDtmb250LXdlaWdodDo3MDA7XCI+JHtmbXRNb25leSh1bml0UHJpY2UpfTwvZGl2PlxuICAgICAgICAgICAgPGRpdiBjbGFzcz1cIm1vbm8gJHtwY3RDaGFuZ2UgPj0gMCA/ICdwb3MnIDogJ25lZyd9XCIgc3R5bGU9XCJmb250LXNpemU6MTJweDtcIj4ke3BjdENoYW5nZSA+PSAwID8gJysnIDogJyd9JHtwY3RDaGFuZ2UudG9GaXhlZCgyKX0lPC9kaXY+XG4gICAgICAgICAgPC9kaXY+XG4gICAgICAgIDwvZGl2PlxuXG4gICAgICAgIDxkaXYgY2xhc3M9XCJzdWItY2FyZFwiIHN0eWxlPVwibWFyZ2luLWJvdHRvbToxMHB4O1wiPlxuICAgICAgICAgIDxkaXYgc3R5bGU9XCJkaXNwbGF5OmZsZXg7anVzdGlmeS1jb250ZW50OnNwYWNlLWJldHdlZW47YWxpZ24taXRlbXM6Y2VudGVyO1wiPlxuICAgICAgICAgICAgPHNwYW4gc3R5bGU9XCJmb250LXNpemU6MTJweDtjb2xvcjp2YXIoLS10ZXh0LTIpO1wiPjI0LUhvdXIgUHJpY2UgVHJlbmQgKFEwIEJhc2UpPC9zcGFuPlxuICAgICAgICAgICAgJHtzcGFya2xpbmVTdmcoc2VsRW50cnkuaGlzdG9yeSwgcGN0Q2hhbmdlID49IDApfVxuICAgICAgICAgIDwvZGl2PlxuICAgICAgICAgICR7c2VsRGVmLnNvbGRBdCA/IGA8ZGl2IHN0eWxlPVwiZm9udC1zaXplOjExcHg7Y29sb3I6dmFyKC0tdGV4dC0yKTtcIj5DaGFubmVsOiA8c3Ryb25nIHN0eWxlPVwiY29sb3I6dmFyKC0tdGV4dC0xKVwiPiR7c2VsRGVmLnNvbGRBdH08L3N0cm9uZz48L2Rpdj5gIDogJyd9XG4gICAgICAgIDwvZGl2PlxuXG4gICAgICAgIDxkaXYgc3R5bGU9XCJkaXNwbGF5OmdyaWQ7Z3JpZC10ZW1wbGF0ZS1jb2x1bW5zOjFmciAxZnI7Z2FwOjEwcHg7bWFyZ2luLWJvdHRvbToxMnB4O1wiPlxuICAgICAgICAgIDxkaXYgY2xhc3M9XCJzdWItY2FyZFwiPlxuICAgICAgICAgICAgPGRpdiBzdHlsZT1cImZvbnQtc2l6ZToxMXB4O3RleHQtdHJhbnNmb3JtOnVwcGVyY2FzZTtjb2xvcjp2YXIoLS1lbWVyYWxkKTtmb250LXdlaWdodDo3MDA7XCI+T3JkZXIgQm9vayBCaWRzPC9kaXY+XG4gICAgICAgICAgICAke2JpZHNIdG1sfVxuICAgICAgICAgIDwvZGl2PlxuICAgICAgICAgIDxkaXYgY2xhc3M9XCJzdWItY2FyZFwiPlxuICAgICAgICAgICAgPGRpdiBzdHlsZT1cImZvbnQtc2l6ZToxMXB4O3RleHQtdHJhbnNmb3JtOnVwcGVyY2FzZTtjb2xvcjp2YXIoLS1yb3NlKTtmb250LXdlaWdodDo3MDA7XCI+T3JkZXIgQm9vayBBc2tzPC9kaXY+XG4gICAgICAgICAgICAke2Fza3NIdG1sfVxuICAgICAgICAgIDwvZGl2PlxuICAgICAgICA8L2Rpdj5cblxuICAgICAgICA8ZGl2IGNsYXNzPVwic3ViLWNhcmQgaGlnaGxpZ2h0XCI+XG4gICAgICAgICAgPGRpdiBjbGFzcz1cImZvcm0tcm93XCI+XG4gICAgICAgICAgICA8ZGl2IGNsYXNzPVwiZmllbGRcIj5cbiAgICAgICAgICAgICAgPGxhYmVsPlF1YWxpdHkgVGllcjwvbGFiZWw+XG4gICAgICAgICAgICAgIDxzZWxlY3QgZGF0YS1hY3Rpb249XCJzZWxlY3QtbWFya2V0LXF1YWxpdHlcIj5cbiAgICAgICAgICAgICAgICAke1swLCAxLCAyLCAzLCA0LCA1XVxuICAgICAgICAgICAgICAgICAgLm1hcChcbiAgICAgICAgICAgICAgICAgICAgKHEpID0+XG4gICAgICAgICAgICAgICAgICAgICAgYDxvcHRpb24gdmFsdWU9XCIke3F9XCIgJHtzZWxRID09PSBxID8gJ3NlbGVjdGVkJyA6ICcnfT5RJHtxfSAoJHtmbXRNb25leShnZXRTcG90UHJpY2Uocywgc2VsSWQsIHEpKX0pIFx1MDBCNyBPd25lZDogJHtnZXRMb3RRdHkocywgc2VsSWQsIHEpfTwvb3B0aW9uPmBcbiAgICAgICAgICAgICAgICAgIClcbiAgICAgICAgICAgICAgICAgIC5qb2luKCcnKX1cbiAgICAgICAgICAgICAgPC9zZWxlY3Q+XG4gICAgICAgICAgICA8L2Rpdj5cbiAgICAgICAgICAgIDxkaXYgY2xhc3M9XCJmaWVsZFwiIHN0eWxlPVwibWF4LXdpZHRoOjEyMHB4O1wiPlxuICAgICAgICAgICAgICA8bGFiZWw+VHJhZGUgUXR5PC9sYWJlbD5cbiAgICAgICAgICAgICAgPGlucHV0IHR5cGU9XCJudW1iZXJcIiBtaW49XCIxXCIgbWF4PVwiNTAwMFwiIHZhbHVlPVwiJHtxdHl9XCIgZGF0YS1kcmFmdD1cIm1hcmtldFF0eVwiIC8+XG4gICAgICAgICAgICA8L2Rpdj5cbiAgICAgICAgICA8L2Rpdj5cbiAgICAgICAgICA8ZGl2IHN0eWxlPVwiZGlzcGxheTpncmlkO2dyaWQtdGVtcGxhdGUtY29sdW1uczoxZnIgMWZyO2dhcDo4cHg7XCI+XG4gICAgICAgICAgICA8YnV0dG9uIGNsYXNzPVwiYnRuIGJ0bi1wcmltYXJ5XCIgJHtzLmNhc2ggPj0gYnV5VG90YWwgPyAnJyA6ICdkaXNhYmxlZCd9IGRhdGEtYWN0aW9uPVwibWFya2V0LWJ1eVwiPlxuICAgICAgICAgICAgICBCdXkgXHUwMEI3ICR7Zm10TW9uZXkoYnV5VG90YWwpfVxuICAgICAgICAgICAgPC9idXR0b24+XG4gICAgICAgICAgICA8YnV0dG9uIGNsYXNzPVwiYnRuIGJ0bi1hbWJlclwiICR7b3duZWRRID49IHF0eSA/ICcnIDogJ2Rpc2FibGVkJ30gZGF0YS1hY3Rpb249XCJtYXJrZXQtc2VsbFwiPlxuICAgICAgICAgICAgICBTZWxsIFx1MDBCNyAke2ZtdE1vbmV5KHNlbGxUb3RhbCl9XG4gICAgICAgICAgICA8L2J1dHRvbj5cbiAgICAgICAgICA8L2Rpdj5cbiAgICAgICAgPC9kaXY+XG4gICAgICA8L2FzaWRlPlxuICAgIDwvZGl2PlxuICBgO1xufVxuXG4vLyAtLS0tLS0tLS0tIFRhYiA0OiBCMkIgQ29udHJhY3RzIC0tLS0tLS0tLS1cblxuZnVuY3Rpb24gcmVuZGVyQ29udHJhY3RzVGFiKHM6IEdhbWVTdGF0ZSwgZHJhZnQ6IFVpRHJhZnQpOiBzdHJpbmcge1xuICBjb25zdCBpbmNvbWluZyA9IHMuY29udHJhY3RzLmZpbHRlcigoYykgPT4gYy5zdGF0dXMgPT09ICdpbmNvbWluZycpO1xuICBjb25zdCBvdXRnb2luZyA9IHMuY29udHJhY3RzLmZpbHRlcigoYykgPT4gYy5zdGF0dXMgPT09ICdwZW5kaW5nX291dGdvaW5nJyk7XG5cbiAgY29uc3QgaW5jb21pbmdIdG1sID1cbiAgICBpbmNvbWluZy5sZW5ndGggPT09IDBcbiAgICAgID8gYDxkaXYgY2xhc3M9XCJtdXRlZFwiIHN0eWxlPVwicGFkZGluZzoxNHB4O1wiPk5vIGFjdGl2ZSBpbmNvbWluZyBwYXJ0bmVyIHJlcXVlc3RzLiBOZXcgb2ZmZXJzIGFycml2ZSBob3VybHkuPC9kaXY+YFxuICAgICAgOiBpbmNvbWluZ1xuICAgICAgICAgIC5tYXAoKGMpID0+IHtcbiAgICAgICAgICAgIGNvbnN0IHBhcnRuZXIgPSBQQVJUTkVSUy5maW5kKChwKSA9PiBwLmlkID09PSBjLnBhcnRuZXJJZCkgPz8gUEFSVE5FUlNbMF07XG4gICAgICAgICAgICBjb25zdCB0b3RhbCA9IGMucXR5ICogYy51bml0UHJpY2U7XG4gICAgICAgICAgICBjb25zdCBpc1NlbGxUb0FpID0gYy5kaXJlY3Rpb24gPT09ICdidXlfZnJvbV9wbGF5ZXInO1xuICAgICAgICAgICAgY29uc3QgY2FuRnVsZmlsbCA9IGlzU2VsbFRvQWkgPyBnZXRMb3RRdHkocywgYy5pdGVtSWQsIGMucXVhbGl0eSkgPj0gYy5xdHkgOiBzLmNhc2ggPj0gdG90YWw7XG4gICAgICAgICAgICByZXR1cm4gYFxuICAgICAgICAgICAgICA8ZGl2IGNsYXNzPVwic3ViLWNhcmRcIj5cbiAgICAgICAgICAgICAgICA8ZGl2IHN0eWxlPVwiZGlzcGxheTpmbGV4O2p1c3RpZnktY29udGVudDpzcGFjZS1iZXR3ZWVuO2FsaWduLWl0ZW1zOmNlbnRlcjtnYXA6OHB4O1wiPlxuICAgICAgICAgICAgICAgICAgPGRpdj5cbiAgICAgICAgICAgICAgICAgICAgPHN0cm9uZz4ke3BhcnRuZXIubmFtZX08L3N0cm9uZz5cbiAgICAgICAgICAgICAgICAgICAgPHNwYW4gY2xhc3M9XCJtdXRlZFwiIHN0eWxlPVwiZm9udC1zaXplOjExcHg7bWFyZ2luLWxlZnQ6NnB4O1wiPiR7cGFydG5lci5yZWxpYWJpbGl0eX0lIFJlbC48L3NwYW4+XG4gICAgICAgICAgICAgICAgICA8L2Rpdj5cbiAgICAgICAgICAgICAgICAgIDxzcGFuIGNsYXNzPVwicS1iYWRnZSAke2lzU2VsbFRvQWkgPyAncTInIDogJ3EzJ31cIj4ke2lzU2VsbFRvQWkgPyAnUEFSVE5FUiBCVVlTJyA6ICdQQVJUTkVSIFNFTExTJ308L3NwYW4+XG4gICAgICAgICAgICAgICAgPC9kaXY+XG4gICAgICAgICAgICAgICAgPGRpdiBzdHlsZT1cImRpc3BsYXk6ZmxleDtqdXN0aWZ5LWNvbnRlbnQ6c3BhY2UtYmV0d2VlbjthbGlnbi1pdGVtczpjZW50ZXI7Zm9udC1zaXplOjEzcHg7XCI+XG4gICAgICAgICAgICAgICAgICA8ZGl2IGNsYXNzPVwiaXRlbS1jZWxsXCI+XG4gICAgICAgICAgICAgICAgICAgIDxzcGFuIGNsYXNzPVwiaXRlbS1pY29cIj4ke3Jlc291cmNlSWNvblN2ZyhjLml0ZW1JZCl9PC9zcGFuPlxuICAgICAgICAgICAgICAgICAgICA8c3Bhbj4ke2MucXR5fSBcdTAwRDcgJHtSRVNPVVJDRVNbYy5pdGVtSWRdPy5uYW1lID8/IGMuaXRlbUlkfSA8c3BhbiBjbGFzcz1cInEtYmFkZ2UgcSR7Yy5xdWFsaXR5fVwiPlEke2MucXVhbGl0eX08L3NwYW4+PC9zcGFuPlxuICAgICAgICAgICAgICAgICAgPC9kaXY+XG4gICAgICAgICAgICAgICAgICA8ZGl2IGNsYXNzPVwibW9ub1wiPjxzdHJvbmc+JHtmbXRNb25leShjLnVuaXRQcmljZSl9PC9zdHJvbmc+L3UgXHUwMEI3IDxzcGFuIGNsYXNzPVwiJHtpc1NlbGxUb0FpID8gJ3BvcycgOiAnd2Fybid9XCI+JHtmbXRNb25leSh0b3RhbCl9PC9zcGFuPjwvZGl2PlxuICAgICAgICAgICAgICAgIDwvZGl2PlxuICAgICAgICAgICAgICAgIDxkaXYgc3R5bGU9XCJkaXNwbGF5OmZsZXg7anVzdGlmeS1jb250ZW50OnNwYWNlLWJldHdlZW47YWxpZ24taXRlbXM6Y2VudGVyO2dhcDo4cHg7XCI+XG4gICAgICAgICAgICAgICAgICA8c3BhbiBzdHlsZT1cImZvbnQtc2l6ZToxMXB4O2NvbG9yOnZhcigtLXRleHQtMilcIj4ke2MuaWR9IFx1MDBCNyBFeHBpcmVzIGluICR7TWF0aC5tYXgoMSwgTWF0aC5yb3VuZChjLmV4cGlyZXNJbkhvdXJzKSl9aCBcdTAwQjcgMCUgZmVlPC9zcGFuPlxuICAgICAgICAgICAgICAgICAgPGRpdiBzdHlsZT1cImRpc3BsYXk6ZmxleDtnYXA6NnB4O1wiPlxuICAgICAgICAgICAgICAgICAgICA8YnV0dG9uIGNsYXNzPVwiYnRuIGJ0bi1zbSBidG4tcHJpbWFyeVwiICR7Y2FuRnVsZmlsbCA/ICcnIDogJ2Rpc2FibGVkJ30gZGF0YS1hY3Rpb249XCJhY2NlcHQtY29udHJhY3RcIiBkYXRhLWlkPVwiJHtjLmlkfVwiPlxuICAgICAgICAgICAgICAgICAgICAgICR7aXNTZWxsVG9BaSA/ICdEZWxpdmVyICYgQ29sbGVjdCcgOiAnQWNjZXB0ICYgQnV5J31cbiAgICAgICAgICAgICAgICAgICAgPC9idXR0b24+XG4gICAgICAgICAgICAgICAgICAgIDxidXR0b24gY2xhc3M9XCJidG4gYnRuLXNtXCIgZGF0YS1hY3Rpb249XCJkZWNsaW5lLWNvbnRyYWN0XCIgZGF0YS1pZD1cIiR7Yy5pZH1cIj5EZWNsaW5lPC9idXR0b24+XG4gICAgICAgICAgICAgICAgICA8L2Rpdj5cbiAgICAgICAgICAgICAgICA8L2Rpdj5cbiAgICAgICAgICAgICAgPC9kaXY+XG4gICAgICAgICAgICBgO1xuICAgICAgICAgIH0pXG4gICAgICAgICAgLmpvaW4oJycpO1xuXG4gIGNvbnN0IHNwb3RSZWYgPSBnZXRTcG90UHJpY2UocywgZHJhZnQuY29udHJhY3RJdGVtLCBkcmFmdC5jb250cmFjdFF1YWxpdHkpO1xuICBjb25zdCBhY2NlcHRDaGFuY2UgPSBlc3RpbWF0ZUNvbnRyYWN0QWNjZXB0YW5jZShcbiAgICBzLFxuICAgIGRyYWZ0LmNvbnRyYWN0UGFydG5lcixcbiAgICBkcmFmdC5jb250cmFjdERpcmVjdGlvbixcbiAgICBkcmFmdC5jb250cmFjdEl0ZW0sXG4gICAgZHJhZnQuY29udHJhY3RRdWFsaXR5LFxuICAgIGRyYWZ0LmNvbnRyYWN0UHJpY2VcbiAgKTtcbiAgY29uc3QgdG90YWxPZmZlclZhbCA9IGRyYWZ0LmNvbnRyYWN0UXR5ICogZHJhZnQuY29udHJhY3RQcmljZTtcbiAgY29uc3QgY2FuU2VuZCA9XG4gICAgZHJhZnQuY29udHJhY3REaXJlY3Rpb24gPT09ICdidXlfZnJvbV9wbGF5ZXInXG4gICAgICA/IGdldExvdFF0eShzLCBkcmFmdC5jb250cmFjdEl0ZW0sIGRyYWZ0LmNvbnRyYWN0UXVhbGl0eSkgPj0gZHJhZnQuY29udHJhY3RRdHlcbiAgICAgIDogcy5jYXNoID49IHRvdGFsT2ZmZXJWYWw7XG5cbiAgY29uc3QgcGVuZGluZ0h0bWwgPVxuICAgIG91dGdvaW5nLmxlbmd0aCA9PT0gMFxuICAgICAgPyAnJ1xuICAgICAgOiBgXG4gICAgICA8ZGl2IHN0eWxlPVwibWFyZ2luLXRvcDoxMnB4O1wiPlxuICAgICAgICA8ZGl2IHN0eWxlPVwiZm9udC1zaXplOjEycHg7Zm9udC13ZWlnaHQ6NzAwO2NvbG9yOnZhcigtLWN5YW4pO21hcmdpbi1ib3R0b206NnB4O1wiPlBFTkRJTkcgT1VUR09JTkcgT0ZGRVJTPC9kaXY+XG4gICAgICAgICR7b3V0Z29pbmdcbiAgICAgICAgICAubWFwKChjKSA9PiB7XG4gICAgICAgICAgICBjb25zdCBwID0gUEFSVE5FUlMuZmluZCgoeCkgPT4geC5pZCA9PT0gYy5wYXJ0bmVySWQpID8/IFBBUlRORVJTWzBdO1xuICAgICAgICAgICAgcmV0dXJuIGA8ZGl2IGNsYXNzPVwic3ViLWNhcmRcIiBzdHlsZT1cIm1hcmdpbi1ib3R0b206NnB4O2ZvbnQtc2l6ZToxMnB4O1wiPlxuICAgICAgICAgICAgICA8ZGl2IHN0eWxlPVwiZGlzcGxheTpmbGV4O2p1c3RpZnktY29udGVudDpzcGFjZS1iZXR3ZWVuO1wiPlxuICAgICAgICAgICAgICAgIDxzdHJvbmc+JHtjLmlkfSBcdTIxOTIgJHtwLm5hbWV9PC9zdHJvbmc+XG4gICAgICAgICAgICAgICAgPHNwYW4gY2xhc3M9XCJ3YXJuXCI+UmV2aWV3aW5nICgke01hdGgubWF4KDAuMSwgYy5leHBpcmVzSW5Ib3VycykudG9GaXhlZCgxKX1oKTwvc3Bhbj5cbiAgICAgICAgICAgICAgPC9kaXY+XG4gICAgICAgICAgICAgIDxkaXY+JHtjLmRpcmVjdGlvbiA9PT0gJ2J1eV9mcm9tX3BsYXllcicgPyAnU2VsbCcgOiAnQnV5J30gJHtjLnF0eX0gJHtSRVNPVVJDRVNbYy5pdGVtSWRdPy5uYW1lID8/IGMuaXRlbUlkfSAoUSR7Yy5xdWFsaXR5fSkgQCAke2ZtdE1vbmV5KGMudW5pdFByaWNlKX08L2Rpdj5cbiAgICAgICAgICAgIDwvZGl2PmA7XG4gICAgICAgICAgfSlcbiAgICAgICAgICAuam9pbignJyl9XG4gICAgICA8L2Rpdj5cbiAgICBgO1xuXG4gIGNvbnN0IGhpc3RvcnlSb3dzID0gcy5jb250cmFjdEhpc3RvcnlcbiAgICAuc2xpY2UoMCwgOClcbiAgICAubWFwKChjKSA9PiB7XG4gICAgICBjb25zdCBwID0gUEFSVE5FUlMuZmluZCgoeCkgPT4geC5pZCA9PT0gYy5wYXJ0bmVySWQpID8/IFBBUlRORVJTWzBdO1xuICAgICAgcmV0dXJuIGBcbiAgICAgICAgPHRyPlxuICAgICAgICAgIDx0ZCBjbGFzcz1cIm1vbm9cIj4ke2MuaWR9PC90ZD5cbiAgICAgICAgICA8dGQ+JHtwLm5hbWV9PC90ZD5cbiAgICAgICAgICA8dGQ+JHtSRVNPVVJDRVNbYy5pdGVtSWRdPy5uYW1lID8/IGMuaXRlbUlkfSA8c3BhbiBjbGFzcz1cInEtYmFkZ2UgcSR7Yy5xdWFsaXR5fVwiPlEke2MucXVhbGl0eX08L3NwYW4+PC90ZD5cbiAgICAgICAgICA8dGQgY2xhc3M9XCJtb25vXCI+JHtjLnF0eX0gQCAke2ZtdE1vbmV5KGMudW5pdFByaWNlKX08L3RkPlxuICAgICAgICAgIDx0ZD48c3BhbiBjbGFzcz1cInEtYmFkZ2UgJHtjLnN0YXR1cyA9PT0gJ2NvbXBsZXRlZCcgPyAncTInIDogJyd9XCI+JHtjLnN0YXR1cy50b1VwcGVyQ2FzZSgpfTwvc3Bhbj48L3RkPlxuICAgICAgICA8L3RyPlxuICAgICAgYDtcbiAgICB9KVxuICAgIC5qb2luKCcnKTtcblxuICAvLyBHcm91cCByZXNvdXJjZXMgYnkgY2F0ZWdvcnkgZm9yIGNsZWFuIGRyb3Bkb3duXG4gIGNvbnN0IGdyb3VwZWRPcHRpb25zID0gTUFSS0VUX0NBVFMuZmlsdGVyKChjKSA9PiBjLmlkICE9PSAnYWxsJylcbiAgICAubWFwKChjYXQpID0+IHtcbiAgICAgIGNvbnN0IGNhdEl0ZW1zID0gUkVTT1VSQ0VfTElTVC5maWx0ZXIoKHIpID0+IHIuY2F0ZWdvcnkgPT09IChjYXQuaWQgYXMgUmVzb3VyY2VDYXRlZ29yeSkpO1xuICAgICAgaWYgKGNhdEl0ZW1zLmxlbmd0aCA9PT0gMCkgcmV0dXJuICcnO1xuICAgICAgcmV0dXJuIGA8b3B0Z3JvdXAgbGFiZWw9XCIke2NhdC5sYWJlbH1cIj4ke2NhdEl0ZW1zXG4gICAgICAgIC5tYXAoKHIpID0+IGA8b3B0aW9uIHZhbHVlPVwiJHtyLmlkfVwiICR7ZHJhZnQuY29udHJhY3RJdGVtID09PSByLmlkID8gJ3NlbGVjdGVkJyA6ICcnfT4ke3IubmFtZX08L29wdGlvbj5gKVxuICAgICAgICAuam9pbignJyl9PC9vcHRncm91cD5gO1xuICAgIH0pXG4gICAgLmpvaW4oJycpO1xuXG4gIHJldHVybiBgXG4gICAgPGRpdiBjbGFzcz1cInNwbGl0LTJcIj5cbiAgICAgIDxzZWN0aW9uIGNsYXNzPVwicGFuZWxcIj5cbiAgICAgICAgPGRpdiBjbGFzcz1cInBhbmVsLWhlYWRlclwiPlxuICAgICAgICAgIDxkaXY+XG4gICAgICAgICAgICA8ZGl2IGNsYXNzPVwicGFuZWwtdGl0bGVcIj5JbmNvbWluZyBCMkIgUGFydG5lciBSZXF1ZXN0czwvZGl2PlxuICAgICAgICAgICAgPGRpdiBjbGFzcz1cInBhbmVsLXN1YlwiPlplcm8gZXhjaGFuZ2UgZmVlcyBcdTAwQjcgSW5zdGFudCB3aG9sZXNhbGUgc2V0dGxlbWVudDwvZGl2PlxuICAgICAgICAgIDwvZGl2PlxuICAgICAgICAgIDxzcGFuIGNsYXNzPVwicS1iYWRnZSBxNFwiPiR7aW5jb21pbmcubGVuZ3RofSBPcGVuPC9zcGFuPlxuICAgICAgICA8L2Rpdj5cbiAgICAgICAgPGRpdiBzdHlsZT1cImRpc3BsYXk6ZmxleDtmbGV4LWRpcmVjdGlvbjpjb2x1bW47Z2FwOjhweDtcIj4ke2luY29taW5nSHRtbH08L2Rpdj5cbiAgICAgICAgJHtwZW5kaW5nSHRtbH1cbiAgICAgIDwvc2VjdGlvbj5cblxuICAgICAgPGFzaWRlIGNsYXNzPVwicGFuZWxcIj5cbiAgICAgICAgPGRpdiBjbGFzcz1cInBhbmVsLWhlYWRlclwiPlxuICAgICAgICAgIDxkaXY+XG4gICAgICAgICAgICA8ZGl2IGNsYXNzPVwicGFuZWwtdGl0bGVcIj5TZW5kIE91dGdvaW5nIEIyQiBPZmZlcjwvZGl2PlxuICAgICAgICAgICAgPGRpdiBjbGFzcz1cInBhbmVsLXN1YlwiPk5lZ290aWF0ZSBjdXN0b20gd2hvbGVzYWxlIHRyYWRlcyBkaXJlY3RseSB3aXRoIHBhcnRuZXJzPC9kaXY+XG4gICAgICAgICAgPC9kaXY+XG4gICAgICAgIDwvZGl2PlxuICAgICAgICA8ZGl2IGNsYXNzPVwic3ViLWNhcmQgaGlnaGxpZ2h0XCI+XG4gICAgICAgICAgPGRpdiBjbGFzcz1cImZvcm0tcm93XCI+XG4gICAgICAgICAgICA8ZGl2IGNsYXNzPVwiZmllbGRcIj5cbiAgICAgICAgICAgICAgPGxhYmVsPlBhcnRuZXIgQ29tcGFueTwvbGFiZWw+XG4gICAgICAgICAgICAgIDxzZWxlY3QgZGF0YS1kcmFmdD1cImNvbnRyYWN0UGFydG5lclwiPlxuICAgICAgICAgICAgICAgICR7UEFSVE5FUlMubWFwKFxuICAgICAgICAgICAgICAgICAgKHApID0+XG4gICAgICAgICAgICAgICAgICAgIGA8b3B0aW9uIHZhbHVlPVwiJHtwLmlkfVwiICR7ZHJhZnQuY29udHJhY3RQYXJ0bmVyID09PSBwLmlkID8gJ3NlbGVjdGVkJyA6ICcnfT4ke3AubmFtZX0gKCR7cC5zcGVjaWFsdHl9KTwvb3B0aW9uPmBcbiAgICAgICAgICAgICAgICApLmpvaW4oJycpfVxuICAgICAgICAgICAgICA8L3NlbGVjdD5cbiAgICAgICAgICAgIDwvZGl2PlxuICAgICAgICAgICAgPGRpdiBjbGFzcz1cImZpZWxkXCI+XG4gICAgICAgICAgICAgIDxsYWJlbD5PZmZlciBUeXBlPC9sYWJlbD5cbiAgICAgICAgICAgICAgPHNlbGVjdCBkYXRhLWRyYWZ0PVwiY29udHJhY3REaXJlY3Rpb25cIj5cbiAgICAgICAgICAgICAgICA8b3B0aW9uIHZhbHVlPVwiYnV5X2Zyb21fcGxheWVyXCIgJHtkcmFmdC5jb250cmFjdERpcmVjdGlvbiA9PT0gJ2J1eV9mcm9tX3BsYXllcicgPyAnc2VsZWN0ZWQnIDogJyd9PlNlbGwgdG8gUGFydG5lcjwvb3B0aW9uPlxuICAgICAgICAgICAgICAgIDxvcHRpb24gdmFsdWU9XCJzZWxsX3RvX3BsYXllclwiICR7ZHJhZnQuY29udHJhY3REaXJlY3Rpb24gPT09ICdzZWxsX3RvX3BsYXllcicgPyAnc2VsZWN0ZWQnIDogJyd9PkJ1eSBmcm9tIFBhcnRuZXI8L29wdGlvbj5cbiAgICAgICAgICAgICAgPC9zZWxlY3Q+XG4gICAgICAgICAgICA8L2Rpdj5cbiAgICAgICAgICA8L2Rpdj5cbiAgICAgICAgICA8ZGl2IGNsYXNzPVwiZm9ybS1yb3dcIj5cbiAgICAgICAgICAgIDxkaXYgY2xhc3M9XCJmaWVsZFwiPlxuICAgICAgICAgICAgICA8bGFiZWw+UHJvZHVjdDwvbGFiZWw+XG4gICAgICAgICAgICAgIDxzZWxlY3QgZGF0YS1kcmFmdD1cImNvbnRyYWN0SXRlbVwiPiR7Z3JvdXBlZE9wdGlvbnN9PC9zZWxlY3Q+XG4gICAgICAgICAgICA8L2Rpdj5cbiAgICAgICAgICAgIDxkaXYgY2xhc3M9XCJmaWVsZFwiIHN0eWxlPVwibWF4LXdpZHRoOjkwcHg7XCI+XG4gICAgICAgICAgICAgIDxsYWJlbD5RdWFsaXR5PC9sYWJlbD5cbiAgICAgICAgICAgICAgPHNlbGVjdCBkYXRhLWRyYWZ0PVwiY29udHJhY3RRdWFsaXR5XCI+XG4gICAgICAgICAgICAgICAgJHtbMCwgMSwgMiwgMywgNCwgNV1cbiAgICAgICAgICAgICAgICAgIC5tYXAoKHEpID0+IGA8b3B0aW9uIHZhbHVlPVwiJHtxfVwiICR7ZHJhZnQuY29udHJhY3RRdWFsaXR5ID09PSBxID8gJ3NlbGVjdGVkJyA6ICcnfT5RJHtxfTwvb3B0aW9uPmApXG4gICAgICAgICAgICAgICAgICAuam9pbignJyl9XG4gICAgICAgICAgICAgIDwvc2VsZWN0PlxuICAgICAgICAgICAgPC9kaXY+XG4gICAgICAgICAgPC9kaXY+XG4gICAgICAgICAgPGRpdiBjbGFzcz1cImZvcm0tcm93XCI+XG4gICAgICAgICAgICA8ZGl2IGNsYXNzPVwiZmllbGRcIj5cbiAgICAgICAgICAgICAgPGxhYmVsPlF1YW50aXR5IChPd25lZCBRJHtkcmFmdC5jb250cmFjdFF1YWxpdHl9OiAke2dldExvdFF0eShzLCBkcmFmdC5jb250cmFjdEl0ZW0sIGRyYWZ0LmNvbnRyYWN0UXVhbGl0eSl9KTwvbGFiZWw+XG4gICAgICAgICAgICAgIDxpbnB1dCB0eXBlPVwibnVtYmVyXCIgbWluPVwiMVwiIG1heD1cIjUwMDBcIiB2YWx1ZT1cIiR7ZHJhZnQuY29udHJhY3RRdHl9XCIgZGF0YS1kcmFmdD1cImNvbnRyYWN0UXR5XCIgLz5cbiAgICAgICAgICAgIDwvZGl2PlxuICAgICAgICAgICAgPGRpdiBjbGFzcz1cImZpZWxkXCI+XG4gICAgICAgICAgICAgIDxsYWJlbD5Vbml0IFByaWNlIChTcG90OiAke2ZtdE1vbmV5KHNwb3RSZWYpfSk8L2xhYmVsPlxuICAgICAgICAgICAgICA8aW5wdXQgdHlwZT1cIm51bWJlclwiIG1pbj1cIjAuMDVcIiBzdGVwPVwiMC4wNVwiIHZhbHVlPVwiJHtkcmFmdC5jb250cmFjdFByaWNlfVwiIGRhdGEtZHJhZnQ9XCJjb250cmFjdFByaWNlXCIgLz5cbiAgICAgICAgICAgIDwvZGl2PlxuICAgICAgICAgIDwvZGl2PlxuICAgICAgICAgIDxkaXYgc3R5bGU9XCJkaXNwbGF5OmZsZXg7anVzdGlmeS1jb250ZW50OnNwYWNlLWJldHdlZW47YWxpZ24taXRlbXM6Y2VudGVyO2ZvbnQtc2l6ZToxMnB4O21hcmdpbi1ib3R0b206NnB4O1wiPlxuICAgICAgICAgICAgPHNwYW4+VG90YWwgVmFsdWU6IDxzdHJvbmcgY2xhc3M9XCJtb25vXCI+JHtmbXRNb25leSh0b3RhbE9mZmVyVmFsKX08L3N0cm9uZz48L3NwYW4+XG4gICAgICAgICAgICA8c3Bhbj5BY2NlcHRhbmNlIE9kZHM6IDxzdHJvbmcgY2xhc3M9XCJtb25vICR7YWNjZXB0Q2hhbmNlID49IDcwID8gJ3BvcycgOiBhY2NlcHRDaGFuY2UgPj0gNDAgPyAnd2FybicgOiAnbmVnJ31cIj4ke2FjY2VwdENoYW5jZX0lPC9zdHJvbmc+PC9zcGFuPlxuICAgICAgICAgIDwvZGl2PlxuICAgICAgICAgIDxidXR0b24gY2xhc3M9XCJidG4gYnRuLXByaW1hcnlcIiAke2NhblNlbmQgPyAnJyA6ICdkaXNhYmxlZCd9IGRhdGEtYWN0aW9uPVwic2VuZC1jb250cmFjdFwiPlNlbmQgQjJCIENvbnRyYWN0IE9mZmVyPC9idXR0b24+XG4gICAgICAgIDwvZGl2PlxuXG4gICAgICAgICR7XG4gICAgICAgICAgaGlzdG9yeVJvd3NcbiAgICAgICAgICAgID8gYDxkaXYgc3R5bGU9XCJtYXJnaW4tdG9wOjE0cHg7XCI+XG4gICAgICAgICAgICAgICAgPGRpdiBzdHlsZT1cImZvbnQtc2l6ZToxMnB4O2ZvbnQtd2VpZ2h0OjcwMDtjb2xvcjp2YXIoLS10ZXh0LTIpO21hcmdpbi1ib3R0b206NnB4O1wiPlJFQ0VOVCBDT05UUkFDVCBMRURHRVI8L2Rpdj5cbiAgICAgICAgICAgICAgICA8ZGl2IGNsYXNzPVwidGFibGUtd3JhcFwiPjx0YWJsZT48dGhlYWQ+PHRyPjx0aD5JRDwvdGg+PHRoPlBhcnRuZXI8L3RoPjx0aD5JdGVtPC90aD48dGg+VGVybXM8L3RoPjx0aD5TdGF0dXM8L3RoPjwvdHI+PC90aGVhZD48dGJvZHk+JHtoaXN0b3J5Um93c308L3Rib2R5PjwvdGFibGU+PC9kaXY+XG4gICAgICAgICAgICAgIDwvZGl2PmBcbiAgICAgICAgICAgIDogJydcbiAgICAgICAgfVxuICAgICAgPC9hc2lkZT5cbiAgICA8L2Rpdj5cbiAgYDtcbn1cblxuLy8gLS0tLS0tLS0tLSBUYWIgNTogUiZEICYgUXVhbGl0eSAtLS0tLS0tLS0tXG5cbmZ1bmN0aW9uIHJlbmRlclJkVGFiKHM6IEdhbWVTdGF0ZSwgZHJhZnQ6IFVpRHJhZnQpOiBzdHJpbmcge1xuICBjb25zdCBycE93bmVkID0gZ2V0VG90YWxSZXNlYXJjaFBvaW50cyhzKTtcbiAgY29uc3QgY29zdE11bHQgPSBnZXRSZENvc3RNdWx0KHMpO1xuICBjb25zdCBzcGVlZE11bHQgPSBnZXRSZFNwZWVkTXVsdChzKTtcblxuICBjb25zdCBhY3RpdmVIdG1sID0gcy5hY3RpdmVSZXNlYXJjaFxuICAgID8gKCgpID0+IHtcbiAgICAgICAgY29uc3QgYXIgPSBzLmFjdGl2ZVJlc2VhcmNoO1xuICAgICAgICBjb25zdCBwY3QgPSBNYXRoLm1pbigxMDAsIE1hdGgucm91bmQoKGFyLmhvdXJzRWxhcHNlZCAvIGFyLmhvdXJzVG90YWwpICogMTAwKSk7XG4gICAgICAgIHJldHVybiBgXG4gICAgICAgICAgPGRpdiBjbGFzcz1cInN1Yi1jYXJkIGhpZ2hsaWdodFwiIHN0eWxlPVwibWFyZ2luLWJvdHRvbToxMnB4O1wiPlxuICAgICAgICAgICAgPGRpdiBzdHlsZT1cImRpc3BsYXk6ZmxleDtqdXN0aWZ5LWNvbnRlbnQ6c3BhY2UtYmV0d2VlbjthbGlnbi1pdGVtczpjZW50ZXI7XCI+XG4gICAgICAgICAgICAgIDxkaXYgY2xhc3M9XCJpdGVtLWNlbGxcIj5cbiAgICAgICAgICAgICAgICA8c3BhbiBjbGFzcz1cIml0ZW0taWNvXCI+JHtyZXNvdXJjZUljb25TdmcoYXIuaXRlbUlkLCAyMil9PC9zcGFuPlxuICAgICAgICAgICAgICAgIDxzcGFuPlJlc2VhcmNoaW5nIDxzdHJvbmc+JHtSRVNPVVJDRVNbYXIuaXRlbUlkXT8ubmFtZSA/PyBhci5pdGVtSWR9PC9zdHJvbmc+IFx1MjE5MiA8c3BhbiBjbGFzcz1cInEtYmFkZ2UgcSR7YXIudGFyZ2V0UXVhbGl0eX1cIj5RJHthci50YXJnZXRRdWFsaXR5fTwvc3Bhbj48L3NwYW4+XG4gICAgICAgICAgICAgIDwvZGl2PlxuICAgICAgICAgICAgICA8c3BhbiBjbGFzcz1cIm1vbm8gcG9zXCI+JHtwY3R9JTwvc3Bhbj5cbiAgICAgICAgICAgIDwvZGl2PlxuICAgICAgICAgICAgPGRpdiBjbGFzcz1cInByb2dyZXNzLXRyYWNrXCIgc3R5bGU9XCJoZWlnaHQ6MTBweDtcIj48ZGl2IGNsYXNzPVwicHJvZ3Jlc3MtZmlsbFwiIHN0eWxlPVwid2lkdGg6JHtwY3R9JVwiPjwvZGl2PjwvZGl2PlxuICAgICAgICAgIDwvZGl2PlxuICAgICAgICBgO1xuICAgICAgfSkoKVxuICAgIDogJyc7XG5cbiAgY29uc3QgcXVlcnkgPSBkcmFmdC5yZFNlYXJjaC50cmltKCkudG9Mb3dlckNhc2UoKTtcbiAgY29uc3QgZmlsdGVyZWQgPSBSRVNPVVJDRV9MSVNULmZpbHRlcigocikgPT4ge1xuICAgIGlmIChyLmNhdGVnb3J5ID09PSAncmVzZWFyY2gnKSByZXR1cm4gZmFsc2U7XG4gICAgaWYgKGRyYWZ0LnJkQ2F0ZWdvcnkgIT09ICdhbGwnICYmIHIuY2F0ZWdvcnkgIT09IGRyYWZ0LnJkQ2F0ZWdvcnkpIHJldHVybiBmYWxzZTtcbiAgICBpZiAocXVlcnkgJiYgIXIubmFtZS50b0xvd2VyQ2FzZSgpLmluY2x1ZGVzKHF1ZXJ5KSkgcmV0dXJuIGZhbHNlO1xuICAgIHJldHVybiB0cnVlO1xuICB9KTtcblxuICBjb25zdCBjYXJkcyA9IGZpbHRlcmVkXG4gICAgLm1hcCgocikgPT4ge1xuICAgICAgY29uc3QgY3VyUSA9IHMucXVhbGl0eVVubG9ja3Nbci5pZF0gPz8gMDtcbiAgICAgIGNvbnN0IGlzTWF4ID0gY3VyUSA+PSA1O1xuICAgICAgY29uc3QgbmV4dFEgPSBjdXJRICsgMTtcbiAgICAgIGNvbnN0IHJlcSA9IHJlc2VhcmNoQ29zdEZvclF1YWxpdHkobmV4dFEpO1xuICAgICAgY29uc3QgY2FzaENvc3QgPSBNYXRoLnJvdW5kKHJlcS5jYXNoICogY29zdE11bHQpO1xuICAgICAgY29uc3QgcnBDb3N0ID0gTWF0aC5tYXgoMSwgTWF0aC5yb3VuZChyZXEucmVzZWFyY2hQdHMgKiBjb3N0TXVsdCkpO1xuICAgICAgY29uc3QgbWlzc2luZ1JwID0gTWF0aC5tYXgoMCwgcnBDb3N0IC0gcnBPd25lZCk7XG4gICAgICBjb25zdCB0b3RhbENhc2hJZkRpcmVjdCA9IGNhc2hDb3N0ICsgTWF0aC5yb3VuZChtaXNzaW5nUnAgKiBnZXRTcG90UHJpY2UocywgJ3Jlc2VhcmNoJywgMCkgKiAxLjA1KTtcbiAgICAgIGNvbnN0IGNhblN0YXJ0ID0gIXMuYWN0aXZlUmVzZWFyY2ggJiYgIWlzTWF4ICYmIHMuY2FzaCA+PSB0b3RhbENhc2hJZkRpcmVjdDtcblxuICAgICAgcmV0dXJuIGBcbiAgICAgICAgPGRpdiBjbGFzcz1cInN1Yi1jYXJkXCI+XG4gICAgICAgICAgPGRpdiBzdHlsZT1cImRpc3BsYXk6ZmxleDtqdXN0aWZ5LWNvbnRlbnQ6c3BhY2UtYmV0d2VlbjthbGlnbi1pdGVtczpjZW50ZXI7XCI+XG4gICAgICAgICAgICA8ZGl2IGNsYXNzPVwiaXRlbS1jZWxsXCI+XG4gICAgICAgICAgICAgIDxzcGFuIGNsYXNzPVwiaXRlbS1pY29cIj4ke3Jlc291cmNlSWNvblN2ZyhyLmlkKX08L3NwYW4+XG4gICAgICAgICAgICAgIDxzcGFuPiR7ci5uYW1lfTwvc3Bhbj5cbiAgICAgICAgICAgIDwvZGl2PlxuICAgICAgICAgICAgPHNwYW4gY2xhc3M9XCJxLWJhZGdlIHEke2N1clF9XCI+USR7Y3VyUX08L3NwYW4+XG4gICAgICAgICAgPC9kaXY+XG4gICAgICAgICAgPGRpdiBzdHlsZT1cImZvbnQtc2l6ZToxMnB4O2NvbG9yOnZhcigtLXRleHQtMik7XCI+XG4gICAgICAgICAgICBWYWx1ZSBNdWx0aXBsaWVyOiA8c3Ryb25nIGNsYXNzPVwibW9ubyBwb3NcIj4keyhxdWFsaXR5TXVsdGlwbGllcihjdXJRKSAqIDEwMCkudG9GaXhlZCgwKX0lPC9zdHJvbmc+XG4gICAgICAgICAgPC9kaXY+XG4gICAgICAgICAgJHtcbiAgICAgICAgICAgIGlzTWF4XG4gICAgICAgICAgICAgID8gYDxidXR0b24gY2xhc3M9XCJidG4gYnRuLXNtXCIgZGlzYWJsZWQ+TWF4IFF1YWxpdHkgUTUgVW5sb2NrZWQ8L2J1dHRvbj5gXG4gICAgICAgICAgICAgIDogYDxkaXYgc3R5bGU9XCJmb250LXNpemU6MTFweDtjb2xvcjp2YXIoLS10ZXh0LTEpXCI+TmV4dCBRJHtuZXh0UX06IDxzcGFuIGNsYXNzPVwibW9ub1wiPiR7Zm10TW9uZXkoY2FzaENvc3QpfTwvc3Bhbj4gKyA8c3BhbiBjbGFzcz1cIm1vbm9cIj4ke3JwQ29zdH0gUlA8L3NwYW4+JHttaXNzaW5nUnAgPiAwID8gYCA8c3BhbiBjbGFzcz1cIndhcm5cIj4ob3IgJHtmbXRNb25leSh0b3RhbENhc2hJZkRpcmVjdCl9IGNhc2ggYnV5b3V0KTwvc3Bhbj5gIDogJyd9PC9kaXY+XG4gICAgICAgICAgICAgICAgIDxidXR0b24gY2xhc3M9XCJidG4gYnRuLXNtIGJ0bi1wcmltYXJ5XCIgJHtjYW5TdGFydCA/ICcnIDogJ2Rpc2FibGVkJ30gZGF0YS1hY3Rpb249XCJzdGFydC1yZXNlYXJjaFwiIGRhdGEtaXRlbT1cIiR7ci5pZH1cIj5cbiAgICAgICAgICAgICAgICAgICBSZXNlYXJjaCBRJHtuZXh0UX1cbiAgICAgICAgICAgICAgICAgPC9idXR0b24+YFxuICAgICAgICAgIH1cbiAgICAgICAgPC9kaXY+XG4gICAgICBgO1xuICAgIH0pXG4gICAgLmpvaW4oJycpO1xuXG4gIHJldHVybiBgXG4gICAgPHNlY3Rpb24gY2xhc3M9XCJwYW5lbFwiPlxuICAgICAgPGRpdiBjbGFzcz1cInBhbmVsLWhlYWRlclwiPlxuICAgICAgICA8ZGl2PlxuICAgICAgICAgIDxkaXYgY2xhc3M9XCJwYW5lbC10aXRsZVwiPlF1YWxpdHkgVGllcnMgJmFtcDsgSW5kdXN0cmlhbCBSJmFtcDtEPC9kaXY+XG4gICAgICAgICAgPGRpdiBjbGFzcz1cInBhbmVsLXN1YlwiPkVhY2ggUXVhbGl0eSBUaWVyIGFkZHMgKzE4JSBtYXJrZXQgdmFsdWUgJmFtcDsgaGlnaGVyIHJldGFpbCBkZW1hbmQgXHUwMEI3IENUTyBTcGVlZDogPHNwYW4gY2xhc3M9XCJtb25vIHBvc1wiPiR7KHNwZWVkTXVsdCAqIDEwMCkudG9GaXhlZCgwKX0lPC9zcGFuPjwvZGl2PlxuICAgICAgICA8L2Rpdj5cbiAgICAgICAgPGRpdiBjbGFzcz1cIm1ldHJpYy1waWxsXCI+XG4gICAgICAgICAgPHNwYW4gY2xhc3M9XCJtZXRyaWMtbGFiZWxcIj5Ub3RhbCBSZXNlYXJjaCBQdHM8L3NwYW4+XG4gICAgICAgICAgPHNwYW4gY2xhc3M9XCJtZXRyaWMtdmFsXCIgc3R5bGU9XCJjb2xvcjp2YXIoLS12aW9sZXQpXCI+JHtycE93bmVkfSBSUDwvc3Bhbj5cbiAgICAgICAgPC9kaXY+XG4gICAgICA8L2Rpdj5cbiAgICAgICR7YWN0aXZlSHRtbH1cbiAgICAgIDxkaXYgY2xhc3M9XCJmaWx0ZXItcm93XCI+XG4gICAgICAgICR7TUFSS0VUX0NBVFMuZmlsdGVyKChjKSA9PiBjLmlkICE9PSAncmVzZWFyY2gnKVxuICAgICAgICAgIC5tYXAoXG4gICAgICAgICAgICAoYykgPT5cbiAgICAgICAgICAgICAgYDxidXR0b24gY2xhc3M9XCJidG4gYnRuLXNtICR7ZHJhZnQucmRDYXRlZ29yeSA9PT0gYy5pZCA/ICdidG4tcHJpbWFyeScgOiAnJ31cIiBkYXRhLWFjdGlvbj1cInJkLWNhdFwiIGRhdGEtY2F0PVwiJHtjLmlkfVwiPiR7Yy5sYWJlbH08L2J1dHRvbj5gXG4gICAgICAgICAgKVxuICAgICAgICAgIC5qb2luKCcnKX1cbiAgICAgIDwvZGl2PlxuICAgICAgPGlucHV0IHR5cGU9XCJ0ZXh0XCIgY2xhc3M9XCJzZWFyY2gtaW5wdXRcIiBwbGFjZWhvbGRlcj1cIlNlYXJjaCBwcm9kdWN0cyB0byByZXNlYXJjaC4uLlwiIHZhbHVlPVwiJHtkcmFmdC5yZFNlYXJjaC5yZXBsYWNlKC9cIi9nLCAnJnF1b3Q7Jyl9XCIgZGF0YS1kcmFmdD1cInJkU2VhcmNoXCIgLz5cbiAgICAgIDxkaXYgY2xhc3M9XCJncmlkLWNhcmRzXCI+JHtjYXJkc308L2Rpdj5cbiAgICA8L3NlY3Rpb24+XG4gIGA7XG59XG5cbi8vIC0tLS0tLS0tLS0gVGFiIDY6IEV4ZWN1dGl2ZXMgLS0tLS0tLS0tLVxuXG5mdW5jdGlvbiByZW5kZXJFeGVjdXRpdmVzVGFiKHM6IEdhbWVTdGF0ZSk6IHN0cmluZyB7XG4gIGNvbnN0IHJvbGVzOiBFeGVjdXRpdmVSb2xlW10gPSBbJ0NPTycsICdDRk8nLCAnQ01PJywgJ0NUTyddO1xuXG4gIGNvbnN0IHNsb3RzSHRtbCA9IHJvbGVzXG4gICAgLm1hcCgocm9sZSkgPT4ge1xuICAgICAgY29uc3QgbWV0YSA9IFJPTEVfTUVUQVtyb2xlXTtcbiAgICAgIGNvbnN0IGV4ID0gcy5leGVjdXRpdmVzW3JvbGVdO1xuICAgICAgaWYgKCFleCkge1xuICAgICAgICByZXR1cm4gYFxuICAgICAgICAgIDxkaXYgY2xhc3M9XCJzdWItY2FyZFwiIHN0eWxlPVwiYm9yZGVyLXN0eWxlOmRhc2hlZDtcIj5cbiAgICAgICAgICAgIDxkaXYgc3R5bGU9XCJkaXNwbGF5OmZsZXg7anVzdGlmeS1jb250ZW50OnNwYWNlLWJldHdlZW47YWxpZ24taXRlbXM6Y2VudGVyO1wiPlxuICAgICAgICAgICAgICA8c3Ryb25nIHN0eWxlPVwiY29sb3I6JHttZXRhLmNvbG9yfVwiPiR7cm9sZX08L3N0cm9uZz5cbiAgICAgICAgICAgICAgPHNwYW4gY2xhc3M9XCJtdXRlZFwiIHN0eWxlPVwiZm9udC1zaXplOjExcHg7XCI+VkFDQU5UPC9zcGFuPlxuICAgICAgICAgICAgPC9kaXY+XG4gICAgICAgICAgICA8ZGl2IHN0eWxlPVwiZm9udC1zaXplOjEycHg7Zm9udC13ZWlnaHQ6NzAwXCI+JHttZXRhLnRpdGxlfTwvZGl2PlxuICAgICAgICAgICAgPGRpdiBzdHlsZT1cImZvbnQtc2l6ZToxMnB4O2NvbG9yOnZhcigtLXRleHQtMilcIj4ke21ldGEuc2hvcnRFZmZlY3R9PC9kaXY+XG4gICAgICAgICAgPC9kaXY+XG4gICAgICAgIGA7XG4gICAgICB9XG4gICAgICByZXR1cm4gYFxuICAgICAgICA8ZGl2IGNsYXNzPVwic3ViLWNhcmQgaGlnaGxpZ2h0XCI+XG4gICAgICAgICAgPGRpdiBzdHlsZT1cImRpc3BsYXk6ZmxleDtqdXN0aWZ5LWNvbnRlbnQ6c3BhY2UtYmV0d2VlbjthbGlnbi1pdGVtczpjZW50ZXI7XCI+XG4gICAgICAgICAgICA8c3Ryb25nIHN0eWxlPVwiY29sb3I6JHttZXRhLmNvbG9yfVwiPiR7cm9sZX0gXHUwMEI3ICR7ZXgubmFtZX08L3N0cm9uZz5cbiAgICAgICAgICAgIDxzcGFuIGNsYXNzPVwicS1iYWRnZSBxJHtleC5za2lsbH1cIj5Ta2lsbCBMdi4ke2V4LnNraWxsfTwvc3Bhbj5cbiAgICAgICAgICA8L2Rpdj5cbiAgICAgICAgICA8ZGl2IHN0eWxlPVwiZm9udC1zaXplOjEycHg7Y29sb3I6dmFyKC0tdGV4dC0xKVwiPiR7bWV0YS5zaG9ydEVmZmVjdH08L2Rpdj5cbiAgICAgICAgICA8ZGl2IHN0eWxlPVwiZGlzcGxheTpmbGV4O2p1c3RpZnktY29udGVudDpzcGFjZS1iZXR3ZWVuO2FsaWduLWl0ZW1zOmNlbnRlcjttYXJnaW4tdG9wOjRweDtcIj5cbiAgICAgICAgICAgIDxzcGFuIGNsYXNzPVwibW9ubyB3YXJuXCIgc3R5bGU9XCJmb250LXNpemU6MTJweDtcIj5TYWxhcnk6ICR7Zm10TW9uZXkoZXguZGFpbHlTYWxhcnkpfS9kYXk8L3NwYW4+XG4gICAgICAgICAgICA8YnV0dG9uIGNsYXNzPVwiYnRuIGJ0bi1zbSBidG4tZGFuZ2VyXCIgZGF0YS1hY3Rpb249XCJkaXNtaXNzLWV4ZWNcIiBkYXRhLXJvbGU9XCIke3JvbGV9XCI+RGlzbWlzczwvYnV0dG9uPlxuICAgICAgICAgIDwvZGl2PlxuICAgICAgICA8L2Rpdj5cbiAgICAgIGA7XG4gICAgfSlcbiAgICAuam9pbignJyk7XG5cbiAgY29uc3QgY2FuZHNIdG1sID0gcy5jYW5kaWRhdGVzXG4gICAgLm1hcCgoYykgPT4ge1xuICAgICAgY29uc3QgbWV0YSA9IFJPTEVfTUVUQVtjLnJvbGVdO1xuICAgICAgY29uc3QgY2FuSGlyZSA9IHMuY2FzaCA+PSBjLmhpcmVDb3N0O1xuICAgICAgcmV0dXJuIGBcbiAgICAgICAgPGRpdiBjbGFzcz1cInN1Yi1jYXJkXCI+XG4gICAgICAgICAgPGRpdiBzdHlsZT1cImRpc3BsYXk6ZmxleDtqdXN0aWZ5LWNvbnRlbnQ6c3BhY2UtYmV0d2VlbjthbGlnbi1pdGVtczpjZW50ZXI7XCI+XG4gICAgICAgICAgICA8c3Ryb25nPiR7Yy5uYW1lfTwvc3Ryb25nPlxuICAgICAgICAgICAgPHNwYW4gY2xhc3M9XCJxLWJhZGdlIHEke2Muc2tpbGx9XCI+JHtjLnJvbGV9IFx1MDBCNyBMdi4ke2Muc2tpbGx9PC9zcGFuPlxuICAgICAgICAgIDwvZGl2PlxuICAgICAgICAgIDxkaXYgc3R5bGU9XCJmb250LXNpemU6MTJweDtjb2xvcjp2YXIoLS10ZXh0LTIpXCI+JHtjLmJpb308L2Rpdj5cbiAgICAgICAgICA8ZGl2IHN0eWxlPVwiZm9udC1zaXplOjExcHg7Y29sb3I6JHttZXRhLmNvbG9yfVwiPiR7bWV0YS5zaG9ydEVmZmVjdH08L2Rpdj5cbiAgICAgICAgICA8ZGl2IHN0eWxlPVwiZGlzcGxheTpmbGV4O2p1c3RpZnktY29udGVudDpzcGFjZS1iZXR3ZWVuO2FsaWduLWl0ZW1zOmNlbnRlcjttYXJnaW4tdG9wOjRweDtcIj5cbiAgICAgICAgICAgIDxzcGFuIGNsYXNzPVwibW9ub1wiIHN0eWxlPVwiZm9udC1zaXplOjEycHg7XCI+JHtmbXRNb25leShjLmRhaWx5U2FsYXJ5KX0vZGF5PC9zcGFuPlxuICAgICAgICAgICAgPGJ1dHRvbiBjbGFzcz1cImJ0biBidG4tc20gYnRuLXByaW1hcnlcIiAke2NhbkhpcmUgPyAnJyA6ICdkaXNhYmxlZCd9IGRhdGEtYWN0aW9uPVwiaGlyZS1leGVjXCIgZGF0YS1pZD1cIiR7Yy5pZH1cIj5cbiAgICAgICAgICAgICAgSGlyZSAke2ZtdE1vbmV5KGMuaGlyZUNvc3QpfVxuICAgICAgICAgICAgPC9idXR0b24+XG4gICAgICAgICAgPC9kaXY+XG4gICAgICAgIDwvZGl2PlxuICAgICAgYDtcbiAgICB9KVxuICAgIC5qb2luKCcnKTtcblxuICByZXR1cm4gYFxuICAgIDxzZWN0aW9uIGNsYXNzPVwicGFuZWxcIj5cbiAgICAgIDxkaXYgY2xhc3M9XCJwYW5lbC1oZWFkZXJcIj5cbiAgICAgICAgPGRpdj5cbiAgICAgICAgICA8ZGl2IGNsYXNzPVwicGFuZWwtdGl0bGVcIj5FeGVjdXRpdmUgQy1TdWl0ZTwvZGl2PlxuICAgICAgICAgIDxkaXYgY2xhc3M9XCJwYW5lbC1zdWJcIj5Bc3NpZ24gc2tpbGxlZCBsZWFkZXJzaGlwIHRvIGFjY2VsZXJhdGUgcHJvZHVjdGlvbiwgY3V0IGV4Y2hhbmdlIGZlZXMsIGJvb3N0IHJldGFpbCwgYW5kIHNwZWVkIFImYW1wO0Q8L2Rpdj5cbiAgICAgICAgPC9kaXY+XG4gICAgICA8L2Rpdj5cbiAgICAgIDxkaXYgY2xhc3M9XCJncmlkLWNhcmRzXCI+JHtzbG90c0h0bWx9PC9kaXY+XG4gICAgPC9zZWN0aW9uPlxuXG4gICAgPHNlY3Rpb24gY2xhc3M9XCJwYW5lbFwiPlxuICAgICAgPGRpdiBjbGFzcz1cInBhbmVsLWhlYWRlclwiPlxuICAgICAgICA8ZGl2PlxuICAgICAgICAgIDxkaXYgY2xhc3M9XCJwYW5lbC10aXRsZVwiPkV4ZWN1dGl2ZSBSZWNydWl0bWVudCBQb29sPC9kaXY+XG4gICAgICAgICAgPGRpdiBjbGFzcz1cInBhbmVsLXN1YlwiPkhpcmluZyBhIGNhbmRpZGF0ZSByZXBsYWNlcyBhbnkgY3VycmVudCBvZmZpY2VyIGluIHRoYXQgcm9sZTwvZGl2PlxuICAgICAgICA8L2Rpdj5cbiAgICAgICAgPGJ1dHRvbiBjbGFzcz1cImJ0biBidG4tc21cIiAke3MuY2FzaCA+PSAxNTAwID8gJycgOiAnZGlzYWJsZWQnfSBkYXRhLWFjdGlvbj1cInJlZnJlc2gtY2FuZGlkYXRlc1wiPlJlZnJlc2ggUG9vbCAoJDEsNTAwKTwvYnV0dG9uPlxuICAgICAgPC9kaXY+XG4gICAgICA8ZGl2IGNsYXNzPVwiZ3JpZC1jYXJkc1wiPiR7Y2FuZHNIdG1sfTwvZGl2PlxuICAgIDwvc2VjdGlvbj5cbiAgYDtcbn1cblxuZXhwb3J0IGZ1bmN0aW9uIHJlbmRlcldvcmtzcGFjZShlbDogSFRNTEVsZW1lbnQsIHM6IEdhbWVTdGF0ZSwgZHJhZnQ6IFVpRHJhZnQpOiB2b2lkIHtcbiAgc3dpdGNoIChzLnNlbGVjdGVkVGFiKSB7XG4gICAgY2FzZSAnbWFwJzpcbiAgICAgIGlmIChlbC5xdWVyeVNlbGVjdG9yKCcjY2FtcHVzLWNhbnZhcycpKSB7XG4gICAgICAgIHVwZGF0ZU1hcFRhYkluUGxhY2UoZWwsIHMsIGRyYWZ0KTtcbiAgICAgIH0gZWxzZSB7XG4gICAgICAgIGVsLmlubmVySFRNTCA9IHJlbmRlck1hcFRhYlNoZWxsKHMsIGRyYWZ0KTtcbiAgICAgIH1cbiAgICAgIGJyZWFrO1xuICAgIGNhc2UgJ3dhcmVob3VzZSc6XG4gICAgICBlbC5pbm5lckhUTUwgPSByZW5kZXJXYXJlaG91c2VUYWIocyk7XG4gICAgICBicmVhaztcbiAgICBjYXNlICdtYXJrZXQnOlxuICAgICAgZWwuaW5uZXJIVE1MID0gcmVuZGVyTWFya2V0VGFiKHMsIGRyYWZ0KTtcbiAgICAgIGJyZWFrO1xuICAgIGNhc2UgJ2NvbnRyYWN0cyc6XG4gICAgICBlbC5pbm5lckhUTUwgPSByZW5kZXJDb250cmFjdHNUYWIocywgZHJhZnQpO1xuICAgICAgYnJlYWs7XG4gICAgY2FzZSAncmQnOlxuICAgICAgZWwuaW5uZXJIVE1MID0gcmVuZGVyUmRUYWIocywgZHJhZnQpO1xuICAgICAgYnJlYWs7XG4gICAgY2FzZSAnZXhlY3V0aXZlcyc6XG4gICAgICBlbC5pbm5lckhUTUwgPSByZW5kZXJFeGVjdXRpdmVzVGFiKHMpO1xuICAgICAgYnJlYWs7XG4gIH1cbn1cbiIsICJpbXBvcnQgeyBCVUlMRElOR1MsIFJFU09VUkNFUyB9IGZyb20gJy4uL2RhdGEvY2F0YWxvZyc7XG5pbXBvcnQgdHlwZSB7IEJ1aWxkaW5nRGVmLCBCdWlsZGluZ1R5cGUsIEdhbWVTdGF0ZSwgUGxvdFN0YXRlIH0gZnJvbSAnLi4vdHlwZXMnO1xuXG5jb25zdCBJU09fWSA9IDAuNTc3MzU7IC8vIHRhbigzMCBkZWcpIFx1MjAxNCBtYXRjaGVzIGdlbmVyYXRlZCBpc29tZXRyaWMgZGlhbW9uZCBiYXNlc1xuY29uc3QgQ09MUyA9IDQ7XG5jb25zdCBST1dTID0gMztcbmNvbnN0IFBMT1RfR0FQID0gMC4yMjtcbmNvbnN0IFNURVAgPSAxICsgUExPVF9HQVA7XG5jb25zdCBST0FEX1BBRCA9IDAuNDtcbmNvbnN0IExBV05fUEFEID0gMC4zNDtcblxuY29uc3QgVEVYVFVSRURfQlVJTERJTkdTOiBCdWlsZGluZ1R5cGVbXSA9IFtcbiAgJ3Jlc2Vydm9pcicsXG4gICdmYXJtJyxcbiAgJ3BsYW50YXRpb24nLFxuICAnbWlsbCcsXG4gICdncm9jZXJ5JyxcbiAgJ3JkX2xhYicsXG5dO1xuXG5jb25zdCBzcHJpdGVDYWNoZTogUmVjb3JkPHN0cmluZywgSFRNTEltYWdlRWxlbWVudD4gPSB7fTtcbmxldCBhc3NldHNJbml0aWFsaXplZCA9IGZhbHNlO1xuXG5leHBvcnQgZnVuY3Rpb24gcHJlbG9hZENhbXB1c0Fzc2V0cygpOiB2b2lkIHtcbiAgaWYgKGFzc2V0c0luaXRpYWxpemVkKSByZXR1cm47XG4gIGFzc2V0c0luaXRpYWxpemVkID0gdHJ1ZTtcbiAgZm9yIChjb25zdCB0eXBlIG9mIFRFWFRVUkVEX0JVSUxESU5HUykge1xuICAgIGNvbnN0IGltZyA9IG5ldyBJbWFnZSgpO1xuICAgIGltZy5zcmMgPSBgYXNzZXRzL2J1aWxkaW5ncy8ke3R5cGV9LnBuZ2A7XG4gICAgc3ByaXRlQ2FjaGVbdHlwZV0gPSBpbWc7XG4gIH1cbiAgY29uc3QgdHJlZSA9IG5ldyBJbWFnZSgpO1xuICB0cmVlLnNyYyA9ICdhc3NldHMvYnVpbGRpbmdzL3RyZWVfY2x1c3Rlci5wbmcnO1xuICBzcHJpdGVDYWNoZS50cmVlX2NsdXN0ZXIgPSB0cmVlO1xufVxuXG5pbnRlcmZhY2UgSXNvVHJhbnNmb3JtIHtcbiAgdTogbnVtYmVyO1xuICBvcmlnaW5YOiBudW1iZXI7XG4gIG9yaWdpblk6IG51bWJlcjtcbiAgd2lkdGg6IG51bWJlcjtcbiAgaGVpZ2h0OiBudW1iZXI7XG59XG5cbmludGVyZmFjZSBQdWZmUGFydGljbGUge1xuICBwbG90SW5kZXg6IG51bWJlcjtcbiAgeE9mZjogbnVtYmVyO1xuICB5T2ZmOiBudW1iZXI7XG4gIGFnZTogbnVtYmVyO1xuICBtYXhBZ2U6IG51bWJlcjtcbiAgcmFkaXVzOiBudW1iZXI7XG4gIGRyaWZ0WDogbnVtYmVyO1xuICBzcGVlZFk6IG51bWJlcjtcbiAgY29sb3I6IHN0cmluZztcbn1cblxuaW50ZXJmYWNlIERlbGl2ZXJ5VmFuIHtcbiAgdDogbnVtYmVyO1xuICBzcGVlZDogbnVtYmVyO1xuICBjb2xvcjogc3RyaW5nO1xuICBsYW5lOiBudW1iZXI7IC8vIDAgPSBvdXRlciBwZXJpbWV0ZXIgbG9vcCwgMSA9IGlubmVyIGNyb3NzLWF2ZW51ZVxufVxuXG5jb25zdCBUUkVFX1BPU0lUSU9OUzogQXJyYXk8eyBneDogbnVtYmVyOyBneTogbnVtYmVyOyBzY2FsZTogbnVtYmVyIH0+ID0gW1xuICB7IGd4OiAtMC42MiwgZ3k6IC0wLjU1LCBzY2FsZTogMC41NCB9LFxuICB7IGd4OiAwLjU1LCBneTogLTAuNjIsIHNjYWxlOiAwLjQ4IH0sXG4gIHsgZ3g6IDEuOSwgZ3k6IC0wLjYyLCBzY2FsZTogMC41MiB9LFxuICB7IGd4OiAzLjI1LCBneTogLTAuNjIsIHNjYWxlOiAwLjUgfSxcbiAgeyBneDogNC40NSwgZ3k6IC0wLjU4LCBzY2FsZTogMC41NSB9LFxuICB7IGd4OiAtMC42NCwgZ3k6IDAuNjUsIHNjYWxlOiAwLjUgfSxcbiAgeyBneDogLTAuNjQsIGd5OiAyLjAsIHNjYWxlOiAwLjU0IH0sXG4gIHsgZ3g6IC0wLjYyLCBneTogMy4zNSwgc2NhbGU6IDAuNTIgfSxcbiAgeyBneDogNS4yOCwgZ3k6IDAuNTUsIHNjYWxlOiAwLjUyIH0sXG4gIHsgZ3g6IDUuMjgsIGd5OiAxLjksIHNjYWxlOiAwLjUgfSxcbiAgeyBneDogNS4yNCwgZ3k6IDMuMjUsIHNjYWxlOiAwLjU0IH0sXG4gIHsgZ3g6IDAuNTUsIGd5OiA0LjA4LCBzY2FsZTogMC40OCB9LFxuICB7IGd4OiA0LjIsIGd5OiA0LjA4LCBzY2FsZTogMC41MSB9LFxuXTtcblxuZXhwb3J0IGludGVyZmFjZSBDYW1wdXNNYXBDb250cm9sbGVyIHtcbiAgbW91bnQoY2FudmFzOiBIVE1MQ2FudmFzRWxlbWVudCk6IHZvaWQ7XG4gIHVubW91bnQoKTogdm9pZDtcbiAgdXBkYXRlU3RhdGUoc3RhdGU6IEdhbWVTdGF0ZSk6IHZvaWQ7XG4gIHpvb21CeShkZWx0YTogbnVtYmVyKTogdm9pZDtcbiAgcmVzZXRWaWV3KCk6IHZvaWQ7XG59XG5cbmZ1bmN0aW9uIHNoYWRlSGV4KGhleDogc3RyaW5nLCBmYWN0b3I6IG51bWJlcik6IHN0cmluZyB7XG4gIGNvbnN0IGNsZWFuID0gaGV4LnJlcGxhY2UoJyMnLCAnJyk7XG4gIGlmIChjbGVhbi5sZW5ndGggIT09IDYpIHJldHVybiBoZXg7XG4gIGNvbnN0IHIgPSBNYXRoLm1heCgwLCBNYXRoLm1pbigyNTUsIE1hdGgucm91bmQocGFyc2VJbnQoY2xlYW4uc2xpY2UoMCwgMiksIDE2KSAqIGZhY3RvcikpKTtcbiAgY29uc3QgZyA9IE1hdGgubWF4KDAsIE1hdGgubWluKDI1NSwgTWF0aC5yb3VuZChwYXJzZUludChjbGVhbi5zbGljZSgyLCA0KSwgMTYpICogZmFjdG9yKSkpO1xuICBjb25zdCBiID0gTWF0aC5tYXgoMCwgTWF0aC5taW4oMjU1LCBNYXRoLnJvdW5kKHBhcnNlSW50KGNsZWFuLnNsaWNlKDQsIDYpLCAxNikgKiBmYWN0b3IpKSk7XG4gIHJldHVybiBgcmdiKCR7cn0sICR7Z30sICR7Yn0pYDtcbn1cblxuZXhwb3J0IGZ1bmN0aW9uIGNyZWF0ZUNhbXB1c01hcENvbnRyb2xsZXIoXG4gIG9uU2VsZWN0UGxvdDogKHBsb3RJbmRleDogbnVtYmVyKSA9PiB2b2lkXG4pOiBDYW1wdXNNYXBDb250cm9sbGVyIHtcbiAgcHJlbG9hZENhbXB1c0Fzc2V0cygpO1xuXG4gIGxldCBjYW52YXM6IEhUTUxDYW52YXNFbGVtZW50IHwgbnVsbCA9IG51bGw7XG4gIGxldCBjdHg6IENhbnZhc1JlbmRlcmluZ0NvbnRleHQyRCB8IG51bGwgPSBudWxsO1xuICBsZXQgY3VycmVudFN0YXRlOiBHYW1lU3RhdGUgfCBudWxsID0gbnVsbDtcbiAgbGV0IGhvdmVyZWRQbG90OiBudW1iZXIgfCBudWxsID0gbnVsbDtcbiAgbGV0IHJhZklkID0gMDtcbiAgbGV0IGxhc3RUcyA9IDA7XG4gIGxldCBhbmltVGltZSA9IDA7XG4gIGxldCBjc3NXaWR0aCA9IDYwMDtcbiAgbGV0IGNzc0hlaWdodCA9IDQyMDtcbiAgbGV0IHpvb20gPSAxO1xuICBsZXQgcGFuWCA9IDA7XG4gIGxldCBwYW5ZID0gMDtcbiAgbGV0IGlzRHJhZ2dpbmcgPSBmYWxzZTtcbiAgbGV0IGRyYWdNb3ZlZCA9IGZhbHNlO1xuICBsZXQgZHJhZ1N0YXJ0WCA9IDA7XG4gIGxldCBkcmFnU3RhcnRZID0gMDtcbiAgbGV0IGRyYWdPcmlnaW5QYW5YID0gMDtcbiAgbGV0IGRyYWdPcmlnaW5QYW5ZID0gMDtcblxuICBsZXQgdHJhbnNmb3JtOiBJc29UcmFuc2Zvcm0gPSB7IHU6IDYwLCBvcmlnaW5YOiAzMDAsIG9yaWdpblk6IDEyMCwgd2lkdGg6IDYwMCwgaGVpZ2h0OiA0MjAgfTtcbiAgbGV0IHJlc2l6ZU9ic2VydmVyOiBSZXNpemVPYnNlcnZlciB8IG51bGwgPSBudWxsO1xuXG4gIGNvbnN0IHB1ZmZzOiBQdWZmUGFydGljbGVbXSA9IFtdO1xuICBjb25zdCB2YW5zOiBEZWxpdmVyeVZhbltdID0gW1xuICAgIHsgdDogMC4wOCwgc3BlZWQ6IDAuMDMyLCBjb2xvcjogJyMzOGJkZjgnLCBsYW5lOiAwIH0sXG4gICAgeyB0OiAwLjQyLCBzcGVlZDogMC4wMjgsIGNvbG9yOiAnI2Y4ZmFmYycsIGxhbmU6IDAgfSxcbiAgICB7IHQ6IDAuNzQsIHNwZWVkOiAwLjAzNSwgY29sb3I6ICcjMzRkMzk5JywgbGFuZTogMCB9LFxuICAgIHsgdDogMC4yMiwgc3BlZWQ6IDAuMDQ1LCBjb2xvcjogJyNmYmJmMjQnLCBsYW5lOiAxIH0sXG4gIF07XG5cbiAgY29uc3QgdG90YWxHcmlkVyA9IENPTFMgKiAxICsgKENPTFMgLSAxKSAqIFBMT1RfR0FQO1xuICBjb25zdCB0b3RhbEdyaWRIID0gUk9XUyAqIDEgKyAoUk9XUyAtIDEpICogUExPVF9HQVA7XG5cbiAgZnVuY3Rpb24gdG9TY3JlZW4oZ3g6IG51bWJlciwgZ3k6IG51bWJlciwgdHI6IElzb1RyYW5zZm9ybSA9IHRyYW5zZm9ybSk6IHsgeDogbnVtYmVyOyB5OiBudW1iZXIgfSB7XG4gICAgcmV0dXJuIHtcbiAgICAgIHg6IHRyLm9yaWdpblggKyAoZ3ggLSBneSkgKiB0ci51LFxuICAgICAgeTogdHIub3JpZ2luWSArIChneCArIGd5KSAqIHRyLnUgKiBJU09fWSxcbiAgICB9O1xuICB9XG5cbiAgZnVuY3Rpb24gdG9HcmlkKHB4OiBudW1iZXIsIHB5OiBudW1iZXIsIHRyOiBJc29UcmFuc2Zvcm0gPSB0cmFuc2Zvcm0pOiB7IGd4OiBudW1iZXI7IGd5OiBudW1iZXIgfSB7XG4gICAgY29uc3QgZHggPSAocHggLSB0ci5vcmlnaW5YKSAvIHRyLnU7XG4gICAgY29uc3QgZHkgPSAocHkgLSB0ci5vcmlnaW5ZKSAvICh0ci51ICogSVNPX1kpO1xuICAgIHJldHVybiB7XG4gICAgICBneDogKGR4ICsgZHkpICogMC41LFxuICAgICAgZ3k6IChkeSAtIGR4KSAqIDAuNSxcbiAgICB9O1xuICB9XG5cbiAgZnVuY3Rpb24gY2xhbXBQYW4oKTogdm9pZCB7XG4gICAgY29uc3QgbWF4UGFuWCA9IE1hdGgubWF4KDAsICh6b29tIC0gMC45KSAqIGNzc1dpZHRoICogMC40NSk7XG4gICAgY29uc3QgbWF4UGFuWSA9IE1hdGgubWF4KDAsICh6b29tIC0gMC45KSAqIGNzc0hlaWdodCAqIDAuNDUpO1xuICAgIHBhblggPSBNYXRoLm1heCgtbWF4UGFuWCwgTWF0aC5taW4obWF4UGFuWCwgcGFuWCkpO1xuICAgIHBhblkgPSBNYXRoLm1heCgtbWF4UGFuWSwgTWF0aC5taW4obWF4UGFuWSwgcGFuWSkpO1xuICB9XG5cbiAgZnVuY3Rpb24gY29tcHV0ZVRyYW5zZm9ybSh3aWR0aDogbnVtYmVyLCBoZWlnaHQ6IG51bWJlcik6IElzb1RyYW5zZm9ybSB7XG4gICAgY29uc3QgbWluR3ggPSAtUk9BRF9QQUQgLSBMQVdOX1BBRDtcbiAgICBjb25zdCBtYXhHeCA9IHRvdGFsR3JpZFcgKyBST0FEX1BBRCArIExBV05fUEFEO1xuICAgIGNvbnN0IG1pbkd5ID0gLVJPQURfUEFEIC0gTEFXTl9QQUQ7XG4gICAgY29uc3QgbWF4R3kgPSB0b3RhbEdyaWRIICsgUk9BRF9QQUQgKyBMQVdOX1BBRDtcblxuICAgIGNvbnN0IHNwYW5YID0gKG1heEd4IC0gbWluR3kpIC0gKG1pbkd4IC0gbWF4R3kpO1xuICAgIGNvbnN0IHNwYW5ZID0gKChtYXhHeCArIG1heEd5KSAtIChtaW5HeCArIG1pbkd5KSkgKiBJU09fWSArIDAuOTI7XG5cbiAgICBjb25zdCBwYWRYID0gTWF0aC5tYXgoMTAsIHdpZHRoICogMC4wMik7XG4gICAgY29uc3QgcGFkWSA9IE1hdGgubWF4KDEyLCBoZWlnaHQgKiAwLjAzKTtcbiAgICBjb25zdCB1WCA9ICh3aWR0aCAtIHBhZFggKiAyKSAvIHNwYW5YO1xuICAgIGNvbnN0IHVZID0gKGhlaWdodCAtIHBhZFkgKiAyKSAvIHNwYW5ZO1xuICAgIGNvbnN0IGJhc2VVID0gTWF0aC5tYXgoMjQsIE1hdGgubWluKHVYLCB1WSkpO1xuICAgIGNvbnN0IHUgPSBiYXNlVSAqIHpvb207XG5cbiAgICBjb25zdCBjZW50ZXJHeCA9IHRvdGFsR3JpZFcgKiAwLjU7XG4gICAgY29uc3QgY2VudGVyR3kgPSB0b3RhbEdyaWRIICogMC41O1xuICAgIGNvbnN0IG9yaWdpblggPSB3aWR0aCAqIDAuNSArIHBhblggLSAoY2VudGVyR3ggLSBjZW50ZXJHeSkgKiB1O1xuICAgIGNvbnN0IG9yaWdpblkgPSBoZWlnaHQgKiAwLjUyNSArIHBhblkgLSAoY2VudGVyR3ggKyBjZW50ZXJHeSkgKiB1ICogSVNPX1k7XG5cbiAgICByZXR1cm4geyB1LCBvcmlnaW5YLCBvcmlnaW5ZLCB3aWR0aCwgaGVpZ2h0IH07XG4gIH1cblxuICBmdW5jdGlvbiBkcmF3SXNvRGlhbW9uZChcbiAgICBjOiBDYW52YXNSZW5kZXJpbmdDb250ZXh0MkQsXG4gICAgZ3g6IG51bWJlcixcbiAgICBneTogbnVtYmVyLFxuICAgIHc6IG51bWJlcixcbiAgICBoOiBudW1iZXJcbiAgKTogdm9pZCB7XG4gICAgY29uc3QgcDAgPSB0b1NjcmVlbihneCwgZ3kpO1xuICAgIGNvbnN0IHAxID0gdG9TY3JlZW4oZ3ggKyB3LCBneSk7XG4gICAgY29uc3QgcDIgPSB0b1NjcmVlbihneCArIHcsIGd5ICsgaCk7XG4gICAgY29uc3QgcDMgPSB0b1NjcmVlbihneCwgZ3kgKyBoKTtcbiAgICBjLmJlZ2luUGF0aCgpO1xuICAgIGMubW92ZVRvKHAwLngsIHAwLnkpO1xuICAgIGMubGluZVRvKHAxLngsIHAxLnkpO1xuICAgIGMubGluZVRvKHAyLngsIHAyLnkpO1xuICAgIGMubGluZVRvKHAzLngsIHAzLnkpO1xuICAgIGMuY2xvc2VQYXRoKCk7XG4gIH1cblxuICBmdW5jdGlvbiBoaXRUZXN0UGxvdChweDogbnVtYmVyLCBweTogbnVtYmVyKTogbnVtYmVyIHwgbnVsbCB7XG4gICAgaWYgKCFjdXJyZW50U3RhdGUpIHJldHVybiBudWxsO1xuICAgIGNvbnN0IHsgZ3gsIGd5IH0gPSB0b0dyaWQocHgsIHB5KTtcbiAgICBmb3IgKGxldCByb3cgPSAwOyByb3cgPCBST1dTOyByb3crKykge1xuICAgICAgZm9yIChsZXQgY29sID0gMDsgY29sIDwgQ09MUzsgY29sKyspIHtcbiAgICAgICAgY29uc3QgeDAgPSBjb2wgKiBTVEVQO1xuICAgICAgICBjb25zdCB5MCA9IHJvdyAqIFNURVA7XG4gICAgICAgIGlmIChneCA+PSB4MCAtIDAuMDQgJiYgZ3ggPD0geDAgKyAxLjA0ICYmIGd5ID49IHkwIC0gMC4wNCAmJiBneSA8PSB5MCArIDEuMDQpIHtcbiAgICAgICAgICByZXR1cm4gcm93ICogQ09MUyArIGNvbDtcbiAgICAgICAgfVxuICAgICAgfVxuICAgIH1cbiAgICBmb3IgKGxldCBzdW0gPSBDT0xTICsgUk9XUyAtIDI7IHN1bSA+PSAwOyBzdW0tLSkge1xuICAgICAgZm9yIChsZXQgcm93ID0gUk9XUyAtIDE7IHJvdyA+PSAwOyByb3ctLSkge1xuICAgICAgICBjb25zdCBjb2wgPSBzdW0gLSByb3c7XG4gICAgICAgIGlmIChjb2wgPCAwIHx8IGNvbCA+PSBDT0xTKSBjb250aW51ZTtcbiAgICAgICAgY29uc3QgaWR4ID0gcm93ICogQ09MUyArIGNvbDtcbiAgICAgICAgY29uc3QgcGxvdCA9IGN1cnJlbnRTdGF0ZS5wbG90c1tpZHhdO1xuICAgICAgICBpZiAoIXBsb3Q/LmJ1aWxkaW5nVHlwZSkgY29udGludWU7XG4gICAgICAgIGNvbnN0IGJvdHRvbSA9IHRvU2NyZWVuKGNvbCAqIFNURVAgKyAxLCByb3cgKiBTVEVQICsgMSk7XG4gICAgICAgIGNvbnN0IGhhbGZXID0gdHJhbnNmb3JtLnUgKiAwLjg1O1xuICAgICAgICBjb25zdCB0b3BZID0gYm90dG9tLnkgLSB0cmFuc2Zvcm0udSAqIDEuNjU7XG4gICAgICAgIGlmIChweCA+PSBib3R0b20ueCAtIGhhbGZXICYmIHB4IDw9IGJvdHRvbS54ICsgaGFsZlcgJiYgcHkgPj0gdG9wWSAmJiBweSA8PSBib3R0b20ueSkge1xuICAgICAgICAgIHJldHVybiBpZHg7XG4gICAgICAgIH1cbiAgICAgIH1cbiAgICB9XG4gICAgcmV0dXJuIG51bGw7XG4gIH1cblxuICBmdW5jdGlvbiByZXNpemVDYW52YXMoKTogdm9pZCB7XG4gICAgaWYgKCFjYW52YXMgfHwgIWN0eCkgcmV0dXJuO1xuICAgIGNvbnN0IHJlY3QgPSBjYW52YXMuZ2V0Qm91bmRpbmdDbGllbnRSZWN0KCk7XG4gICAgY3NzV2lkdGggPSBNYXRoLm1heCgyNDAsIHJlY3Qud2lkdGgpO1xuICAgIGNzc0hlaWdodCA9IE1hdGgubWF4KDIyMCwgcmVjdC5oZWlnaHQpO1xuICAgIC8vIFN1cGVyc2FtcGxlIGF0IGxlYXN0IDJ4ICh1cCB0byAzeCBvbiBIaURQSSkgZm9yIHJhem9yLXNoYXJwIGlzb21ldHJpYyBsaW5lcywgbGFiZWxzLCBhbmQgdGV4dHVyZXNcbiAgICBjb25zdCByZW5kZXJEcHIgPSBNYXRoLm1heCgyLCBNYXRoLm1pbih3aW5kb3cuZGV2aWNlUGl4ZWxSYXRpbyB8fCAxLCAzKSk7XG4gICAgY29uc3QgdGFyZ2V0VyA9IE1hdGgucm91bmQoY3NzV2lkdGggKiByZW5kZXJEcHIpO1xuICAgIGNvbnN0IHRhcmdldEggPSBNYXRoLnJvdW5kKGNzc0hlaWdodCAqIHJlbmRlckRwcik7XG4gICAgaWYgKGNhbnZhcy53aWR0aCAhPT0gdGFyZ2V0VyB8fCBjYW52YXMuaGVpZ2h0ICE9PSB0YXJnZXRIKSB7XG4gICAgICBjYW52YXMud2lkdGggPSB0YXJnZXRXO1xuICAgICAgY2FudmFzLmhlaWdodCA9IHRhcmdldEg7XG4gICAgfVxuICAgIGNsYW1wUGFuKCk7XG4gICAgdHJhbnNmb3JtID0gY29tcHV0ZVRyYW5zZm9ybShjc3NXaWR0aCwgY3NzSGVpZ2h0KTtcbiAgfVxuXG4gIGZ1bmN0aW9uIGRyYXdDYW1wdXNHcm91bmQoYzogQ2FudmFzUmVuZGVyaW5nQ29udGV4dDJEKTogdm9pZCB7XG4gICAgY29uc3QgeyB3aWR0aCwgaGVpZ2h0LCB1IH0gPSB0cmFuc2Zvcm07XG5cbiAgICBjb25zdCBiZ0dyYWQgPSBjLmNyZWF0ZVJhZGlhbEdyYWRpZW50KFxuICAgICAgd2lkdGggKiAwLjUsXG4gICAgICBoZWlnaHQgKiAwLjQ1LFxuICAgICAgdSAqIDAuOCxcbiAgICAgIHdpZHRoICogMC41LFxuICAgICAgaGVpZ2h0ICogMC41LFxuICAgICAgTWF0aC5tYXgod2lkdGgsIGhlaWdodCkgKiAwLjc4XG4gICAgKTtcbiAgICBiZ0dyYWQuYWRkQ29sb3JTdG9wKDAsICcjMTQyNDNlJyk7XG4gICAgYmdHcmFkLmFkZENvbG9yU3RvcCgwLjU1LCAnIzBjMTYyOScpO1xuICAgIGJnR3JhZC5hZGRDb2xvclN0b3AoMSwgJyMwNzBkMWEnKTtcbiAgICBjLmZpbGxTdHlsZSA9IGJnR3JhZDtcbiAgICBjLmZpbGxSZWN0KDAsIDAsIHdpZHRoLCBoZWlnaHQpO1xuXG4gICAgY29uc3QgbWluWCA9IC1ST0FEX1BBRCAtIExBV05fUEFEO1xuICAgIGNvbnN0IG1pblkgPSAtUk9BRF9QQUQgLSBMQVdOX1BBRDtcbiAgICBjb25zdCBzbGFiVyA9IHRvdGFsR3JpZFcgKyAoUk9BRF9QQUQgKyBMQVdOX1BBRCkgKiAyO1xuICAgIGNvbnN0IHNsYWJIID0gdG90YWxHcmlkSCArIChST0FEX1BBRCArIExBV05fUEFEKSAqIDI7XG4gICAgY29uc3Qgc2xhYkRlcHRoID0gTWF0aC5tYXgoMTAsIHUgKiAwLjIyKTtcblxuICAgIC8vIENyaXNwIGxheWVyZWQgYW1iaWVudCBkcm9wIHNoYWRvdyAoYXZvaWRzIGN0eC5maWx0ZXIgYmx1ciBzb2Z0bmVzcylcbiAgICBjLnNhdmUoKTtcbiAgICBmb3IgKGxldCBpID0gMzsgaSA+PSAxOyBpLS0pIHtcbiAgICAgIGMuc2F2ZSgpO1xuICAgICAgYy50cmFuc2xhdGUoMCwgc2xhYkRlcHRoICogKDAuOTUgKyBpICogMC4yMikpO1xuICAgICAgZHJhd0lzb0RpYW1vbmQoYywgbWluWCAtIGkgKiAwLjA0LCBtaW5ZIC0gaSAqIDAuMDQsIHNsYWJXICsgaSAqIDAuMDgsIHNsYWJIICsgaSAqIDAuMDgpO1xuICAgICAgYy5maWxsU3R5bGUgPSBgcmdiYSgwLCAwLCAwLCAkeygwLjE0IC8gaSArIDAuMDgpLnRvRml4ZWQoMyl9KWA7XG4gICAgICBjLmZpbGwoKTtcbiAgICAgIGMucmVzdG9yZSgpO1xuICAgIH1cbiAgICBjLnJlc3RvcmUoKTtcblxuICAgIGNvbnN0IHBMZWZ0ID0gdG9TY3JlZW4obWluWCwgbWluWSArIHNsYWJIKTtcbiAgICBjb25zdCBwQm90dG9tID0gdG9TY3JlZW4obWluWCArIHNsYWJXLCBtaW5ZICsgc2xhYkgpO1xuICAgIGNvbnN0IHBSaWdodCA9IHRvU2NyZWVuKG1pblggKyBzbGFiVywgbWluWSk7XG5cbiAgICBjLmJlZ2luUGF0aCgpO1xuICAgIGMubW92ZVRvKHBMZWZ0LngsIHBMZWZ0LnkpO1xuICAgIGMubGluZVRvKHBCb3R0b20ueCwgcEJvdHRvbS55KTtcbiAgICBjLmxpbmVUbyhwQm90dG9tLngsIHBCb3R0b20ueSArIHNsYWJEZXB0aCk7XG4gICAgYy5saW5lVG8ocExlZnQueCwgcExlZnQueSArIHNsYWJEZXB0aCk7XG4gICAgYy5jbG9zZVBhdGgoKTtcbiAgICBjLmZpbGxTdHlsZSA9ICcjMWUyYzQyJztcbiAgICBjLmZpbGwoKTtcblxuICAgIGMuYmVnaW5QYXRoKCk7XG4gICAgYy5tb3ZlVG8ocEJvdHRvbS54LCBwQm90dG9tLnkpO1xuICAgIGMubGluZVRvKHBSaWdodC54LCBwUmlnaHQueSk7XG4gICAgYy5saW5lVG8ocFJpZ2h0LngsIHBSaWdodC55ICsgc2xhYkRlcHRoKTtcbiAgICBjLmxpbmVUbyhwQm90dG9tLngsIHBCb3R0b20ueSArIHNsYWJEZXB0aCk7XG4gICAgYy5jbG9zZVBhdGgoKTtcbiAgICBjLmZpbGxTdHlsZSA9ICcjMTIxYzJlJztcbiAgICBjLmZpbGwoKTtcblxuICAgIGRyYXdJc29EaWFtb25kKGMsIG1pblgsIG1pblksIHNsYWJXLCBzbGFiSCk7XG4gICAgY29uc3QgbGF3blRvcCA9IHRvU2NyZWVuKG1pblgsIG1pblkpO1xuICAgIGNvbnN0IGxhd25Cb3QgPSB0b1NjcmVlbihtaW5YICsgc2xhYlcsIG1pblkgKyBzbGFiSCk7XG4gICAgY29uc3QgbGF3bkdyYWQgPSBjLmNyZWF0ZUxpbmVhckdyYWRpZW50KGxhd25Ub3AueCwgbGF3blRvcC55LCBsYXduQm90LngsIGxhd25Cb3QueSk7XG4gICAgbGF3bkdyYWQuYWRkQ29sb3JTdG9wKDAsICcjMmE0ZDNmJyk7XG4gICAgbGF3bkdyYWQuYWRkQ29sb3JTdG9wKDAuNSwgJyMyMTNmMzUnKTtcbiAgICBsYXduR3JhZC5hZGRDb2xvclN0b3AoMSwgJyMxYTMzMmMnKTtcbiAgICBjLmZpbGxTdHlsZSA9IGxhd25HcmFkO1xuICAgIGMuZmlsbCgpO1xuXG4gICAgYy5zYXZlKCk7XG4gICAgYy5jbGlwKCk7XG4gICAgYy5zdHJva2VTdHlsZSA9ICdyZ2JhKDI1NSwgMjU1LCAyNTUsIDAuMDMyKSc7XG4gICAgYy5saW5lV2lkdGggPSBNYXRoLm1heCg0LCB1ICogMC4xNCk7XG4gICAgZm9yIChsZXQgaSA9IC0yOyBpIDw9IDEwOyBpKyspIHtcbiAgICAgIGNvbnN0IGEgPSB0b1NjcmVlbihtaW5YICsgaSAqIDAuNjUsIG1pblkpO1xuICAgICAgY29uc3QgYiA9IHRvU2NyZWVuKG1pblggKyBpICogMC42NSwgbWluWSArIHNsYWJIKTtcbiAgICAgIGMuYmVnaW5QYXRoKCk7XG4gICAgICBjLm1vdmVUbyhhLngsIGEueSk7XG4gICAgICBjLmxpbmVUbyhiLngsIGIueSk7XG4gICAgICBjLnN0cm9rZSgpO1xuICAgIH1cbiAgICBjLnJlc3RvcmUoKTtcblxuICAgIGRyYXdJc29EaWFtb25kKGMsIG1pblgsIG1pblksIHNsYWJXLCBzbGFiSCk7XG4gICAgYy5zdHJva2VTdHlsZSA9ICdyZ2JhKDE0OCwgMTYzLCAxODQsIDAuMzUpJztcbiAgICBjLmxpbmVXaWR0aCA9IDEuNTtcbiAgICBjLnN0cm9rZSgpO1xuXG4gICAgY29uc3Qgcm9hZE1pblggPSAtUk9BRF9QQUQ7XG4gICAgY29uc3Qgcm9hZE1pblkgPSAtUk9BRF9QQUQ7XG4gICAgY29uc3Qgcm9hZFcgPSB0b3RhbEdyaWRXICsgUk9BRF9QQUQgKiAyO1xuICAgIGNvbnN0IHJvYWRIID0gdG90YWxHcmlkSCArIFJPQURfUEFEICogMjtcblxuICAgIGRyYXdJc29EaWFtb25kKGMsIHJvYWRNaW5YIC0gMC4wNywgcm9hZE1pblkgLSAwLjA3LCByb2FkVyArIDAuMTQsIHJvYWRIICsgMC4xNCk7XG4gICAgYy5maWxsU3R5bGUgPSAnIzUyNjI3OCc7XG4gICAgYy5maWxsKCk7XG5cbiAgICBkcmF3SXNvRGlhbW9uZChjLCByb2FkTWluWCwgcm9hZE1pblksIHJvYWRXLCByb2FkSCk7XG4gICAgYy5maWxsU3R5bGUgPSAnIzI1MzE0NCc7XG4gICAgYy5maWxsKCk7XG4gICAgYy5zdHJva2VTdHlsZSA9ICdyZ2JhKDE0OCwgMTYzLCAxODQsIDAuMjgpJztcbiAgICBjLmxpbmVXaWR0aCA9IDE7XG4gICAgYy5zdHJva2UoKTtcblxuICAgIGNvbnN0IGVudFggPSB0b3RhbEdyaWRXICogMC41IC0gMC4yODtcbiAgICBkcmF3SXNvRGlhbW9uZChjLCBlbnRYIC0gMC4wNiwgdG90YWxHcmlkSCArIFJPQURfUEFELCAwLjY4LCBMQVdOX1BBRCArIDAuMDIpO1xuICAgIGMuZmlsbFN0eWxlID0gJyM1MjYyNzgnO1xuICAgIGMuZmlsbCgpO1xuICAgIGRyYXdJc29EaWFtb25kKGMsIGVudFgsIHRvdGFsR3JpZEggKyBST0FEX1BBRCAtIDAuMDIsIDAuNTYsIExBV05fUEFEICsgMC4wNCk7XG4gICAgYy5maWxsU3R5bGUgPSAnIzI1MzE0NCc7XG4gICAgYy5maWxsKCk7XG5cbiAgICBjLnNhdmUoKTtcbiAgICBjLnN0cm9rZVN0eWxlID0gJ3JnYmEoMjI2LCAyMzIsIDI0MCwgMC4yMiknO1xuICAgIGMubGluZVdpZHRoID0gTWF0aC5tYXgoMSwgdSAqIDAuMDE4KTtcbiAgICBjLnNldExpbmVEYXNoKFtNYXRoLm1heCg0LCB1ICogMC4wOSksIE1hdGgubWF4KDQsIHUgKiAwLjA5KV0pO1xuXG4gICAgY29uc3QgZHJhd1JvYWRMaW5lID0gKGd4MTogbnVtYmVyLCBneTE6IG51bWJlciwgZ3gyOiBudW1iZXIsIGd5MjogbnVtYmVyKSA9PiB7XG4gICAgICBjb25zdCBhID0gdG9TY3JlZW4oZ3gxLCBneTEpO1xuICAgICAgY29uc3QgYiA9IHRvU2NyZWVuKGd4MiwgZ3kyKTtcbiAgICAgIGMuYmVnaW5QYXRoKCk7XG4gICAgICBjLm1vdmVUbyhhLngsIGEueSk7XG4gICAgICBjLmxpbmVUbyhiLngsIGIueSk7XG4gICAgICBjLnN0cm9rZSgpO1xuICAgIH07XG5cbiAgICBjb25zdCBwZXJpbU9mZiA9IFJPQURfUEFEICogMC41O1xuICAgIGRyYXdSb2FkTGluZSgtcGVyaW1PZmYsIC1wZXJpbU9mZiwgdG90YWxHcmlkVyArIHBlcmltT2ZmLCAtcGVyaW1PZmYpO1xuICAgIGRyYXdSb2FkTGluZSgtcGVyaW1PZmYsIHRvdGFsR3JpZEggKyBwZXJpbU9mZiwgdG90YWxHcmlkVyArIHBlcmltT2ZmLCB0b3RhbEdyaWRIICsgcGVyaW1PZmYpO1xuICAgIGRyYXdSb2FkTGluZSgtcGVyaW1PZmYsIC1wZXJpbU9mZiwgLXBlcmltT2ZmLCB0b3RhbEdyaWRIICsgcGVyaW1PZmYpO1xuICAgIGRyYXdSb2FkTGluZSh0b3RhbEdyaWRXICsgcGVyaW1PZmYsIC1wZXJpbU9mZiwgdG90YWxHcmlkVyArIHBlcmltT2ZmLCB0b3RhbEdyaWRIICsgcGVyaW1PZmYpO1xuXG4gICAgZm9yIChsZXQgY29sID0gMTsgY29sIDwgQ09MUzsgY29sKyspIHtcbiAgICAgIGNvbnN0IGN4ID0gY29sICogU1RFUCAtIFBMT1RfR0FQICogMC41O1xuICAgICAgZHJhd1JvYWRMaW5lKGN4LCAtcGVyaW1PZmYsIGN4LCB0b3RhbEdyaWRIICsgcGVyaW1PZmYpO1xuICAgIH1cbiAgICBmb3IgKGxldCByb3cgPSAxOyByb3cgPCBST1dTOyByb3crKykge1xuICAgICAgY29uc3QgcnkgPSByb3cgKiBTVEVQIC0gUExPVF9HQVAgKiAwLjU7XG4gICAgICBkcmF3Um9hZExpbmUoLXBlcmltT2ZmLCByeSwgdG90YWxHcmlkVyArIHBlcmltT2ZmLCByeSk7XG4gICAgfVxuICAgIGMucmVzdG9yZSgpO1xuXG4gICAgZm9yIChsZXQgcm93ID0gMDsgcm93IDwgUk9XUzsgcm93KyspIHtcbiAgICAgIGZvciAobGV0IGNvbCA9IDA7IGNvbCA8IENPTFM7IGNvbCsrKSB7XG4gICAgICAgIGNvbnN0IHB4ID0gY29sICogU1RFUDtcbiAgICAgICAgY29uc3QgcHkgPSByb3cgKiBTVEVQO1xuICAgICAgICBkcmF3SXNvRGlhbW9uZChjLCBweCAtIDAuMDUsIHB5IC0gMC4wNSwgMS4xLCAxLjEpO1xuICAgICAgICBjLmZpbGxTdHlsZSA9ICcjNDM1MzZiJztcbiAgICAgICAgYy5maWxsKCk7XG4gICAgICB9XG4gICAgfVxuICB9XG5cbiAgZnVuY3Rpb24gZ2V0VmFuUG9zKHZhbjogRGVsaXZlcnlWYW4pOiB7IGd4OiBudW1iZXI7IGd5OiBudW1iZXI7IGRpclg6IG51bWJlcjsgZGlyWTogbnVtYmVyIH0ge1xuICAgIGNvbnN0IHAgPSBST0FEX1BBRCAqIDAuNTtcbiAgICBpZiAodmFuLmxhbmUgPT09IDApIHtcbiAgICAgIGNvbnN0IHcgPSB0b3RhbEdyaWRXICsgcCAqIDI7XG4gICAgICBjb25zdCBoID0gdG90YWxHcmlkSCArIHAgKiAyO1xuICAgICAgY29uc3QgcGVyaW0gPSAyICogKHcgKyBoKTtcbiAgICAgIGxldCBkID0gKHZhbi50ICUgMSkgKiBwZXJpbTtcbiAgICAgIGlmIChkIDwgdykgcmV0dXJuIHsgZ3g6IC1wICsgZCwgZ3k6IC1wLCBkaXJYOiAxLCBkaXJZOiAwIH07XG4gICAgICBkIC09IHc7XG4gICAgICBpZiAoZCA8IGgpIHJldHVybiB7IGd4OiB0b3RhbEdyaWRXICsgcCwgZ3k6IC1wICsgZCwgZGlyWDogMCwgZGlyWTogMSB9O1xuICAgICAgZCAtPSBoO1xuICAgICAgaWYgKGQgPCB3KSByZXR1cm4geyBneDogdG90YWxHcmlkVyArIHAgLSBkLCBneTogdG90YWxHcmlkSCArIHAsIGRpclg6IC0xLCBkaXJZOiAwIH07XG4gICAgICBkIC09IHc7XG4gICAgICByZXR1cm4geyBneDogLXAsIGd5OiB0b3RhbEdyaWRIICsgcCAtIGQsIGRpclg6IDAsIGRpclk6IC0xIH07XG4gICAgfSBlbHNlIHtcbiAgICAgIGNvbnN0IHJ5ID0gU1RFUCAtIFBMT1RfR0FQICogMC41O1xuICAgICAgY29uc3QgcGluZyA9IHZhbi50ICUgMjtcbiAgICAgIGlmIChwaW5nIDw9IDEpIHtcbiAgICAgICAgcmV0dXJuIHsgZ3g6IC1wICsgcGluZyAqICh0b3RhbEdyaWRXICsgcCAqIDIpLCBneTogcnksIGRpclg6IDEsIGRpclk6IDAgfTtcbiAgICAgIH0gZWxzZSB7XG4gICAgICAgIHJldHVybiB7IGd4OiB0b3RhbEdyaWRXICsgcCAtIChwaW5nIC0gMSkgKiAodG90YWxHcmlkVyArIHAgKiAyKSwgZ3k6IHJ5LCBkaXJYOiAtMSwgZGlyWTogMCB9O1xuICAgICAgfVxuICAgIH1cbiAgfVxuXG4gIGZ1bmN0aW9uIGRyYXdEZWxpdmVyeVZhbnMoYzogQ2FudmFzUmVuZGVyaW5nQ29udGV4dDJEKTogdm9pZCB7XG4gICAgY29uc3QgeyB1IH0gPSB0cmFuc2Zvcm07XG4gICAgY29uc3QgbGVuID0gTWF0aC5tYXgoNiwgdSAqIDAuMTQpO1xuICAgIGNvbnN0IHdpZCA9IE1hdGgubWF4KDMuNSwgdSAqIDAuMDc1KTtcblxuICAgIGZvciAoY29uc3QgdmFuIG9mIHZhbnMpIHtcbiAgICAgIGNvbnN0IHBvcyA9IGdldFZhblBvcyh2YW4pO1xuICAgICAgY29uc3Qgc3AgPSB0b1NjcmVlbihwb3MuZ3gsIHBvcy5neSk7XG4gICAgICBjb25zdCBzcEFoZWFkID0gdG9TY3JlZW4ocG9zLmd4ICsgcG9zLmRpclggKiAwLjEsIHBvcy5neSArIHBvcy5kaXJZICogMC4xKTtcbiAgICAgIGNvbnN0IGFuZ2xlID0gTWF0aC5hdGFuMihzcEFoZWFkLnkgLSBzcC55LCBzcEFoZWFkLnggLSBzcC54KTtcblxuICAgICAgYy5zYXZlKCk7XG4gICAgICBjLnRyYW5zbGF0ZShzcC54LCBzcC55KTtcbiAgICAgIGMucm90YXRlKGFuZ2xlKTtcblxuICAgICAgYy5maWxsU3R5bGUgPSAncmdiYSgwLDAsMCwwLjQpJztcbiAgICAgIGMuZmlsbFJlY3QoLWxlbiAqIDAuNSwgLXdpZCAqIDAuNCArIDIsIGxlbiwgd2lkKTtcblxuICAgICAgYy5maWxsU3R5bGUgPSB2YW4uY29sb3I7XG4gICAgICBjLmZpbGxSZWN0KC1sZW4gKiAwLjUsIC13aWQgKiAwLjUsIGxlbiwgd2lkKTtcblxuICAgICAgYy5maWxsU3R5bGUgPSAnIzBmMTcyYSc7XG4gICAgICBjLmZpbGxSZWN0KGxlbiAqIDAuMTIsIC13aWQgKiAwLjQyLCBsZW4gKiAwLjI1LCB3aWQgKiAwLjg0KTtcblxuICAgICAgYy5maWxsU3R5bGUgPSAnI2ZlZjA4YSc7XG4gICAgICBjLmZpbGxSZWN0KGxlbiAqIDAuNDYsIC13aWQgKiAwLjM2LCAxLjUsIDEuNSk7XG4gICAgICBjLmZpbGxSZWN0KGxlbiAqIDAuNDYsIHdpZCAqIDAuMiwgMS41LCAxLjUpO1xuXG4gICAgICBjLnJlc3RvcmUoKTtcbiAgICB9XG4gIH1cblxuICBmdW5jdGlvbiBkcmF3RW1wdHlQbG90KFxuICAgIGM6IENhbnZhc1JlbmRlcmluZ0NvbnRleHQyRCxcbiAgICBwbG90OiBQbG90U3RhdGUsXG4gICAgY29sOiBudW1iZXIsXG4gICAgcm93OiBudW1iZXIsXG4gICAgaXNTZWxlY3RlZDogYm9vbGVhbixcbiAgICBpc0hvdmVyZWQ6IGJvb2xlYW5cbiAgKTogdm9pZCB7XG4gICAgY29uc3QgcHggPSBjb2wgKiBTVEVQO1xuICAgIGNvbnN0IHB5ID0gcm93ICogU1RFUDtcbiAgICBjb25zdCB7IHUgfSA9IHRyYW5zZm9ybTtcblxuICAgIGRyYXdJc29EaWFtb25kKGMsIHB4LCBweSwgMSwgMSk7XG4gICAgY29uc3QgYmFzZUdyYWQgPSBjLmNyZWF0ZUxpbmVhckdyYWRpZW50KFxuICAgICAgdG9TY3JlZW4ocHgsIHB5KS54LFxuICAgICAgdG9TY3JlZW4ocHgsIHB5KS55LFxuICAgICAgdG9TY3JlZW4ocHggKyAxLCBweSArIDEpLngsXG4gICAgICB0b1NjcmVlbihweCArIDEsIHB5ICsgMSkueVxuICAgICk7XG4gICAgaWYgKGlzU2VsZWN0ZWQpIHtcbiAgICAgIGJhc2VHcmFkLmFkZENvbG9yU3RvcCgwLCAnIzE3Mzg0ZicpO1xuICAgICAgYmFzZUdyYWQuYWRkQ29sb3JTdG9wKDEsICcjMTAyNzNiJyk7XG4gICAgfSBlbHNlIGlmIChpc0hvdmVyZWQpIHtcbiAgICAgIGJhc2VHcmFkLmFkZENvbG9yU3RvcCgwLCAnIzFkMzc0YycpO1xuICAgICAgYmFzZUdyYWQuYWRkQ29sb3JTdG9wKDEsICcjMTQyODNiJyk7XG4gICAgfSBlbHNlIHtcbiAgICAgIGJhc2VHcmFkLmFkZENvbG9yU3RvcCgwLCAnIzE4MmIzYScpO1xuICAgICAgYmFzZUdyYWQuYWRkQ29sb3JTdG9wKDEsICcjMTMyMjMwJyk7XG4gICAgfVxuICAgIGMuZmlsbFN0eWxlID0gYmFzZUdyYWQ7XG4gICAgYy5maWxsKCk7XG5cbiAgICBjLnNhdmUoKTtcbiAgICBjLnN0cm9rZVN0eWxlID0gaXNTZWxlY3RlZFxuICAgICAgPyAncmdiYSg1NiwgMTg5LCAyNDgsIDAuMjgpJ1xuICAgICAgOiBpc0hvdmVyZWRcbiAgICAgID8gJ3JnYmEoNTYsIDE4OSwgMjQ4LCAwLjIpJ1xuICAgICAgOiAncmdiYSgxNDgsIDE2MywgMTg0LCAwLjExKSc7XG4gICAgYy5saW5lV2lkdGggPSAxO1xuICAgIGZvciAobGV0IGsgPSAxOyBrIDw9IDM7IGsrKykge1xuICAgICAgY29uc3QgZiA9IGsgLyA0O1xuICAgICAgY29uc3QgYTEgPSB0b1NjcmVlbihweCArIGYsIHB5KTtcbiAgICAgIGNvbnN0IGEyID0gdG9TY3JlZW4ocHggKyBmLCBweSArIDEpO1xuICAgICAgYy5iZWdpblBhdGgoKTtcbiAgICAgIGMubW92ZVRvKGExLngsIGExLnkpO1xuICAgICAgYy5saW5lVG8oYTIueCwgYTIueSk7XG4gICAgICBjLnN0cm9rZSgpO1xuXG4gICAgICBjb25zdCBiMSA9IHRvU2NyZWVuKHB4LCBweSArIGYpO1xuICAgICAgY29uc3QgYjIgPSB0b1NjcmVlbihweCArIDEsIHB5ICsgZik7XG4gICAgICBjLmJlZ2luUGF0aCgpO1xuICAgICAgYy5tb3ZlVG8oYjEueCwgYjEueSk7XG4gICAgICBjLmxpbmVUbyhiMi54LCBiMi55KTtcbiAgICAgIGMuc3Ryb2tlKCk7XG4gICAgfVxuICAgIGMucmVzdG9yZSgpO1xuXG4gICAgZHJhd0lzb0RpYW1vbmQoYywgcHgsIHB5LCAxLCAxKTtcbiAgICBpZiAoaXNTZWxlY3RlZCkge1xuICAgICAgY29uc3QgcHVsc2UgPSAwLjcyICsgMC4yOCAqIE1hdGguc2luKGFuaW1UaW1lICogNC41KTtcbiAgICAgIGMuc3Ryb2tlU3R5bGUgPSBgcmdiYSgzNCwgMjExLCAyMzgsICR7cHVsc2UudG9GaXhlZCgyKX0pYDtcbiAgICAgIGMubGluZVdpZHRoID0gMi40O1xuICAgICAgYy5zdHJva2UoKTtcbiAgICB9IGVsc2UgaWYgKGlzSG92ZXJlZCkge1xuICAgICAgYy5zdHJva2VTdHlsZSA9ICdyZ2JhKDU2LCAxODksIDI0OCwgMC43OCknO1xuICAgICAgYy5saW5lV2lkdGggPSAxLjg7XG4gICAgICBjLnN0cm9rZSgpO1xuICAgIH0gZWxzZSB7XG4gICAgICBjLnN0cm9rZVN0eWxlID0gJ3JnYmEoMTAwLCAxMTYsIDEzOSwgMC40NSknO1xuICAgICAgYy5saW5lV2lkdGggPSAxLjI7XG4gICAgICBjLnN0cm9rZSgpO1xuICAgIH1cblxuICAgIGNvbnN0IGNlbnRlciA9IHRvU2NyZWVuKHB4ICsgMC41LCBweSArIDAuNSk7XG4gICAgY29uc3QgYmFkZ2VSID0gTWF0aC5tYXgoOSwgdSAqIDAuMTcpO1xuXG4gICAgYy5zYXZlKCk7XG4gICAgYy5iZWdpblBhdGgoKTtcbiAgICBjLmFyYyhjZW50ZXIueCwgY2VudGVyLnkgLSAyLCBiYWRnZVIsIDAsIE1hdGguUEkgKiAyKTtcbiAgICBjLmZpbGxTdHlsZSA9IGlzU2VsZWN0ZWRcbiAgICAgID8gJ3JnYmEoNiwgMTgyLCAyMTIsIDAuMjgpJ1xuICAgICAgOiBpc0hvdmVyZWRcbiAgICAgID8gJ3JnYmEoNiwgMTgyLCAyMTIsIDAuMiknXG4gICAgICA6ICdyZ2JhKDE1LCAyMywgNDIsIDAuNjUpJztcbiAgICBjLmZpbGwoKTtcbiAgICBjLnN0cm9rZVN0eWxlID0gaXNTZWxlY3RlZCB8fCBpc0hvdmVyZWQgPyAnIzIyZDNlZScgOiAncmdiYSgxNDgsIDE2MywgMTg0LCAwLjQ1KSc7XG4gICAgYy5saW5lV2lkdGggPSAxLjQ7XG4gICAgYy5zdHJva2UoKTtcblxuICAgIGNvbnN0IGFybSA9IGJhZGdlUiAqIDAuNDU7XG4gICAgYy5zdHJva2VTdHlsZSA9IGlzU2VsZWN0ZWQgfHwgaXNIb3ZlcmVkID8gJyM2N2U4ZjknIDogJyM5NGEzYjgnO1xuICAgIGMubGluZVdpZHRoID0gMjtcbiAgICBjLmxpbmVDYXAgPSAncm91bmQnO1xuICAgIGMuYmVnaW5QYXRoKCk7XG4gICAgYy5tb3ZlVG8oY2VudGVyLnggLSBhcm0sIGNlbnRlci55IC0gMik7XG4gICAgYy5saW5lVG8oY2VudGVyLnggKyBhcm0sIGNlbnRlci55IC0gMik7XG4gICAgYy5tb3ZlVG8oY2VudGVyLngsIGNlbnRlci55IC0gMiAtIGFybSk7XG4gICAgYy5saW5lVG8oY2VudGVyLngsIGNlbnRlci55IC0gMiArIGFybSk7XG4gICAgYy5zdHJva2UoKTtcblxuICAgIGNvbnN0IGZvbnRTaXplID0gTWF0aC5tYXgoOSwgTWF0aC5taW4oMTIsIE1hdGgucm91bmQodSAqIDAuMTUpKSk7XG4gICAgYy5mb250ID0gYDcwMCAke2ZvbnRTaXplfXB4IFwiQ2hha3JhIFBldGNoXCIsIHNhbnMtc2VyaWZgO1xuICAgIGMudGV4dEFsaWduID0gJ2NlbnRlcic7XG4gICAgYy50ZXh0QmFzZWxpbmUgPSAndG9wJztcbiAgICBjLmZpbGxTdHlsZSA9IGlzU2VsZWN0ZWQgfHwgaXNIb3ZlcmVkID8gJyNlMmU4ZjAnIDogJyM5NGEzYjgnO1xuICAgIGMuZmlsbFRleHQoXG4gICAgICBpc1NlbGVjdGVkIHx8IGlzSG92ZXJlZCA/IGBCVUlMRCAjJHtwbG90LmluZGV4ICsgMX1gIDogYCMke3Bsb3QuaW5kZXggKyAxfWAsXG4gICAgICBNYXRoLnJvdW5kKGNlbnRlci54KSxcbiAgICAgIE1hdGgucm91bmQoY2VudGVyLnkgKyBiYWRnZVIgKyAxKVxuICAgICk7XG4gICAgYy5yZXN0b3JlKCk7XG4gIH1cblxuICBmdW5jdGlvbiBkcmF3QXJjaGl0ZWN0dXJhbFBsYWNlaG9sZGVyKFxuICAgIGM6IENhbnZhc1JlbmRlcmluZ0NvbnRleHQyRCxcbiAgICBkZWY6IEJ1aWxkaW5nRGVmLFxuICAgIHB4OiBudW1iZXIsXG4gICAgcHk6IG51bWJlcixcbiAgICBsaWZ0WTogbnVtYmVyLFxuICAgIGlzQWN0aXZlOiBib29sZWFuXG4gICk6IHZvaWQge1xuICAgIGNvbnN0IHsgdSB9ID0gdHJhbnNmb3JtO1xuICAgIGNvbnN0IHBhZCA9IDAuMTI7XG4gICAgY29uc3QgeDAgPSBweCArIHBhZDtcbiAgICBjb25zdCB5MCA9IHB5ICsgcGFkO1xuICAgIGNvbnN0IGJ3ID0gMSAtIHBhZCAqIDI7XG4gICAgY29uc3QgYmggPSAxIC0gcGFkICogMjtcblxuICAgIC8vIEdyb3VuZCBjb25jcmV0ZSBwYWRcbiAgICBkcmF3SXNvRGlhbW9uZChjLCBweCArIDAuMDMsIHB5ICsgMC4wMywgMC45NCwgMC45NCk7XG4gICAgYy5maWxsU3R5bGUgPSAnIzFlMjkzYic7XG4gICAgYy5maWxsKCk7XG4gICAgYy5zdHJva2VTdHlsZSA9ICdyZ2JhKDE0OCwgMTYzLCAxODQsIDAuMzIpJztcbiAgICBjLmxpbmVXaWR0aCA9IDE7XG4gICAgYy5zdHJva2UoKTtcblxuICAgIC8vIEV4dHJ1c2lvbiBoZWlnaHQgdmFyaWVzIGJ5IGNhdGVnb3J5IGZvciBhcmNoaXRlY3R1cmFsIHZhcmlldHlcbiAgICBjb25zdCBoZWlnaHRTY2FsZSA9XG4gICAgICBkZWYuY2F0ZWdvcnkgPT09ICdSZXNlYXJjaCdcbiAgICAgICAgPyAwLjY4XG4gICAgICAgIDogZGVmLmNhdGVnb3J5ID09PSAnU2FsZXMnXG4gICAgICAgID8gMC41XG4gICAgICAgIDogZGVmLmNhdGVnb3J5ID09PSAnUmVjcmVhdGlvbidcbiAgICAgICAgPyAwLjI0XG4gICAgICAgIDogZGVmLmNhdGVnb3J5ID09PSAnT3RoZXInXG4gICAgICAgID8gMC43NFxuICAgICAgICA6IDAuNTg7XG4gICAgY29uc3Qgd2FsbEggPSB1ICogaGVpZ2h0U2NhbGU7XG5cbiAgICBjb25zdCBwTiA9IHRvU2NyZWVuKHgwLCB5MCk7XG4gICAgY29uc3QgcEUgPSB0b1NjcmVlbih4MCArIGJ3LCB5MCk7XG4gICAgY29uc3QgcFMgPSB0b1NjcmVlbih4MCArIGJ3LCB5MCArIGJoKTtcbiAgICBjb25zdCBwVyA9IHRvU2NyZWVuKHgwLCB5MCArIGJoKTtcblxuICAgIGMuc2F2ZSgpO1xuICAgIGMudHJhbnNsYXRlKDAsIGxpZnRZKTtcblxuICAgIC8vIExlZnQgKHNvdXRoLXdlc3QpIHdhbGxcbiAgICBjLmJlZ2luUGF0aCgpO1xuICAgIGMubW92ZVRvKHBXLngsIHBXLnkpO1xuICAgIGMubGluZVRvKHBTLngsIHBTLnkpO1xuICAgIGMubGluZVRvKHBTLngsIHBTLnkgLSB3YWxsSCk7XG4gICAgYy5saW5lVG8ocFcueCwgcFcueSAtIHdhbGxIKTtcbiAgICBjLmNsb3NlUGF0aCgpO1xuICAgIGMuZmlsbFN0eWxlID0gc2hhZGVIZXgoZGVmLmNvbG9yLCAwLjU1KTtcbiAgICBjLmZpbGwoKTtcbiAgICBjLnN0cm9rZVN0eWxlID0gJ3JnYmEoMTUsIDIzLCA0MiwgMC42KSc7XG4gICAgYy5saW5lV2lkdGggPSAxO1xuICAgIGMuc3Ryb2tlKCk7XG5cbiAgICAvLyBSaWdodCAoc291dGgtZWFzdCkgd2FsbCAoZGFya2VyIHNoYWRlZClcbiAgICBjLmJlZ2luUGF0aCgpO1xuICAgIGMubW92ZVRvKHBTLngsIHBTLnkpO1xuICAgIGMubGluZVRvKHBFLngsIHBFLnkpO1xuICAgIGMubGluZVRvKHBFLngsIHBFLnkgLSB3YWxsSCk7XG4gICAgYy5saW5lVG8ocFMueCwgcFMueSAtIHdhbGxIKTtcbiAgICBjLmNsb3NlUGF0aCgpO1xuICAgIGMuZmlsbFN0eWxlID0gc2hhZGVIZXgoZGVmLmNvbG9yLCAwLjM2KTtcbiAgICBjLmZpbGwoKTtcbiAgICBjLnN0cm9rZVN0eWxlID0gJ3JnYmEoMTUsIDIzLCA0MiwgMC42KSc7XG4gICAgYy5zdHJva2UoKTtcblxuICAgIC8vIFN1YnRsZSBnbG93aW5nIHdpbmRvdyBiYW5kIG9uIGJvdGggd2FsbHNcbiAgICBjb25zdCBiYW5kWSA9IHdhbGxIICogMC40MjtcbiAgICBjLnN0cm9rZVN0eWxlID0gaXNBY3RpdmUgPyAncmdiYSgyNTQsIDI0MCwgMTM4LCAwLjcpJyA6ICdyZ2JhKDIyNiwgMjMyLCAyNDAsIDAuMjgpJztcbiAgICBjLmxpbmVXaWR0aCA9IE1hdGgubWF4KDEuNSwgdSAqIDAuMDQpO1xuICAgIGMuYmVnaW5QYXRoKCk7XG4gICAgYy5tb3ZlVG8ocFcueCArIChwUy54IC0gcFcueCkgKiAwLjE4LCBwVy55IC0gYmFuZFkgKyAocFMueSAtIHBXLnkpICogMC4xOCk7XG4gICAgYy5saW5lVG8ocFcueCArIChwUy54IC0gcFcueCkgKiAwLjgyLCBwVy55IC0gYmFuZFkgKyAocFMueSAtIHBXLnkpICogMC44Mik7XG4gICAgYy5tb3ZlVG8ocFMueCArIChwRS54IC0gcFMueCkgKiAwLjE4LCBwUy55IC0gYmFuZFkgKyAocEUueSAtIHBTLnkpICogMC4xOCk7XG4gICAgYy5saW5lVG8ocFMueCArIChwRS54IC0gcFMueCkgKiAwLjgyLCBwUy55IC0gYmFuZFkgKyAocEUueSAtIHBTLnkpICogMC44Mik7XG4gICAgYy5zdHJva2UoKTtcblxuICAgIC8vIFJvb2YgZGlhbW9uZFxuICAgIGMuYmVnaW5QYXRoKCk7XG4gICAgYy5tb3ZlVG8ocE4ueCwgcE4ueSAtIHdhbGxIKTtcbiAgICBjLmxpbmVUbyhwRS54LCBwRS55IC0gd2FsbEgpO1xuICAgIGMubGluZVRvKHBTLngsIHBTLnkgLSB3YWxsSCk7XG4gICAgYy5saW5lVG8ocFcueCwgcFcueSAtIHdhbGxIKTtcbiAgICBjLmNsb3NlUGF0aCgpO1xuICAgIGMuZmlsbFN0eWxlID0gc2hhZGVIZXgoZGVmLmNvbG9yLCAwLjg4KTtcbiAgICBjLmZpbGwoKTtcbiAgICBjLnN0cm9rZVN0eWxlID0gJ3JnYmEoMjU1LCAyNTUsIDI1NSwgMC4zOCknO1xuICAgIGMubGluZVdpZHRoID0gMS4yO1xuICAgIGMuc3Ryb2tlKCk7XG5cbiAgICAvLyBDcmlzcCByb29mIHNob3J0LW5hbWUgdGFnXG4gICAgY29uc3Qgcm9vZkNlbnRlciA9IHtcbiAgICAgIHg6IChwTi54ICsgcFMueCkgKiAwLjUsXG4gICAgICB5OiAocE4ueSArIHBTLnkpICogMC41IC0gd2FsbEgsXG4gICAgfTtcbiAgICBjb25zdCBmU2l6ZSA9IE1hdGgubWF4KDgsIE1hdGgubWluKDExLCBNYXRoLnJvdW5kKHUgKiAwLjE0KSkpO1xuICAgIGMuZm9udCA9IGA3MDAgJHtmU2l6ZX1weCBcIkNoYWtyYSBQZXRjaFwiLCBzYW5zLXNlcmlmYDtcbiAgICBjLnRleHRBbGlnbiA9ICdjZW50ZXInO1xuICAgIGMudGV4dEJhc2VsaW5lID0gJ21pZGRsZSc7XG4gICAgY29uc3QgdGFnID0gZGVmLnNob3J0TmFtZTtcbiAgICBjb25zdCB0dyA9IGMubWVhc3VyZVRleHQodGFnKS53aWR0aDtcbiAgICBjb25zdCB0YWdXID0gdHcgKyAxMDtcbiAgICBjb25zdCB0YWdIID0gZlNpemUgKyA2O1xuICAgIHJvdW5kUmVjdChjLCByb29mQ2VudGVyLnggLSB0YWdXICogMC41LCByb29mQ2VudGVyLnkgLSB0YWdIICogMC41LCB0YWdXLCB0YWdILCA0KTtcbiAgICBjLmZpbGxTdHlsZSA9ICdyZ2JhKDcsIDEzLCAyNiwgMC44MiknO1xuICAgIGMuZmlsbCgpO1xuICAgIGMuZmlsbFN0eWxlID0gJyNmOGZhZmMnO1xuICAgIGMuZmlsbFRleHQodGFnLCBNYXRoLnJvdW5kKHJvb2ZDZW50ZXIueCksIE1hdGgucm91bmQocm9vZkNlbnRlci55ICsgMC41KSk7XG5cbiAgICBjLnJlc3RvcmUoKTtcbiAgfVxuXG4gIGZ1bmN0aW9uIGRyYXdCdWlsZGluZ1Bsb3QoXG4gICAgYzogQ2FudmFzUmVuZGVyaW5nQ29udGV4dDJELFxuICAgIHBsb3Q6IFBsb3RTdGF0ZSxcbiAgICBjb2w6IG51bWJlcixcbiAgICByb3c6IG51bWJlcixcbiAgICBpc1NlbGVjdGVkOiBib29sZWFuLFxuICAgIGlzSG92ZXJlZDogYm9vbGVhbixcbiAgICBzOiBHYW1lU3RhdGVcbiAgKTogdm9pZCB7XG4gICAgY29uc3QgYnR5cGUgPSBwbG90LmJ1aWxkaW5nVHlwZTtcbiAgICBpZiAoIWJ0eXBlKSByZXR1cm47XG4gICAgY29uc3QgZGVmID0gQlVJTERJTkdTW2J0eXBlXTtcbiAgICBpZiAoIWRlZikgcmV0dXJuO1xuXG4gICAgY29uc3QgcHggPSBjb2wgKiBTVEVQO1xuICAgIGNvbnN0IHB5ID0gcm93ICogU1RFUDtcbiAgICBjb25zdCB7IHUgfSA9IHRyYW5zZm9ybTtcbiAgICBjb25zdCBpc0FjdGl2ZSA9IEJvb2xlYW4oXG4gICAgICBwbG90LnByb2R1Y3Rpb24gfHwgcGxvdC5yZXRhaWwgfHwgKGRlZi5jYXRlZ29yeSA9PT0gJ1Jlc2VhcmNoJyAmJiBzLmFjdGl2ZVJlc2VhcmNoKVxuICAgICk7XG5cbiAgICBpZiAoaXNTZWxlY3RlZCB8fCBpc0hvdmVyZWQpIHtcbiAgICAgIGMuc2F2ZSgpO1xuICAgICAgZHJhd0lzb0RpYW1vbmQoYywgcHggLSAwLjA0LCBweSAtIDAuMDQsIDEuMDgsIDEuMDgpO1xuICAgICAgaWYgKGlzU2VsZWN0ZWQpIHtcbiAgICAgICAgY29uc3QgcHVsc2UgPSAwLjY1ICsgMC4zNSAqIE1hdGguc2luKGFuaW1UaW1lICogNC41KTtcbiAgICAgICAgYy5maWxsU3R5bGUgPSBgcmdiYSg2LCAxODIsIDIxMiwgJHsoMC4yMiAqIHB1bHNlKS50b0ZpeGVkKDMpfSlgO1xuICAgICAgICBjLmZpbGwoKTtcbiAgICAgICAgYy5zdHJva2VTdHlsZSA9IGByZ2JhKDM0LCAyMTEsIDIzOCwgJHtwdWxzZS50b0ZpeGVkKDIpfSlgO1xuICAgICAgICBjLmxpbmVXaWR0aCA9IDIuNjtcbiAgICAgICAgYy5zdHJva2UoKTtcbiAgICAgIH0gZWxzZSB7XG4gICAgICAgIGMuZmlsbFN0eWxlID0gJ3JnYmEoNTYsIDE4OSwgMjQ4LCAwLjE0KSc7XG4gICAgICAgIGMuZmlsbCgpO1xuICAgICAgICBjLnN0cm9rZVN0eWxlID0gJ3JnYmEoNTYsIDE4OSwgMjQ4LCAwLjcyKSc7XG4gICAgICAgIGMubGluZVdpZHRoID0gMS44O1xuICAgICAgICBjLnN0cm9rZSgpO1xuICAgICAgfVxuICAgICAgYy5yZXN0b3JlKCk7XG4gICAgfVxuXG4gICAgZHJhd0lzb0RpYW1vbmQoYywgcHggKyAwLjAyLCBweSArIDAuMDIsIDEuMCwgMS4wKTtcbiAgICBjLmZpbGxTdHlsZSA9ICdyZ2JhKDAsIDAsIDAsIDAuMzIpJztcbiAgICBjLmZpbGwoKTtcblxuICAgIGNvbnN0IGJvdHRvbUNvcm5lciA9IHRvU2NyZWVuKHB4ICsgMSwgcHkgKyAxKTtcbiAgICBjb25zdCBkaWFtb25kVyA9IDIgKiB1O1xuICAgIGNvbnN0IGRyYXdXID0gTWF0aC5yb3VuZChkaWFtb25kVyAqICg1MTIgLyA1MDQpICogMS4wNDUpO1xuICAgIGNvbnN0IGRyYXdIID0gZHJhd1c7XG4gICAgY29uc3QgbGlmdFkgPSBpc0hvdmVyZWQgJiYgIWlzU2VsZWN0ZWQgPyAtMi41IDogaXNTZWxlY3RlZCA/IC0zLjUgOiAwO1xuICAgIGNvbnN0IGRyYXdYID0gTWF0aC5yb3VuZChib3R0b21Db3JuZXIueCAtIGRyYXdXICogMC41KTtcbiAgICBjb25zdCBkcmF3WSA9IE1hdGgucm91bmQoYm90dG9tQ29ybmVyLnkgLSBkcmF3SCAqIDAuOTg2ICsgbGlmdFkpO1xuXG4gICAgY29uc3QgaW1nID0gZGVmLmhhc1RleHR1cmUgPyBzcHJpdGVDYWNoZVtidHlwZV0gOiB1bmRlZmluZWQ7XG4gICAgaWYgKGltZyAmJiBpbWcuY29tcGxldGUgJiYgaW1nLm5hdHVyYWxXaWR0aCA+IDApIHtcbiAgICAgIGMuc2F2ZSgpO1xuICAgICAgYy5pbWFnZVNtb290aGluZ0VuYWJsZWQgPSB0cnVlO1xuICAgICAgYy5pbWFnZVNtb290aGluZ1F1YWxpdHkgPSAnaGlnaCc7XG4gICAgICBjLmRyYXdJbWFnZShpbWcsIGRyYXdYLCBkcmF3WSwgZHJhd1csIGRyYXdIKTtcbiAgICAgIGMucmVzdG9yZSgpO1xuICAgIH0gZWxzZSB7XG4gICAgICBkcmF3QXJjaGl0ZWN0dXJhbFBsYWNlaG9sZGVyKGMsIGRlZiwgcHgsIHB5LCBsaWZ0WSwgaXNBY3RpdmUpO1xuICAgIH1cblxuICAgIGlmIChpc0FjdGl2ZSAmJiBkZWYuaGFzVGV4dHVyZSkge1xuICAgICAgZHJhd0J1aWxkaW5nRWZmZWN0cyhjLCBidHlwZSwgZHJhd1gsIGRyYXdZLCBkcmF3VywgZHJhd0gpO1xuICAgIH1cblxuICAgIC8vIERpZWdldGljIExldmVsIEJhZGdlXG4gICAgY29uc3QgbHZBbmNob3IgPSB0b1NjcmVlbihweCArIDAuOTIsIHB5ICsgMC42NSk7XG4gICAgY29uc3QgYmFkZ2VGb250ID0gTWF0aC5tYXgoOSwgTWF0aC5taW4oMTEsIE1hdGgucm91bmQodSAqIDAuMTQ1KSkpO1xuICAgIGNvbnN0IGx2VGV4dCA9IGBMdi4ke3Bsb3QubGV2ZWx9YDtcbiAgICBjLnNhdmUoKTtcbiAgICBjLmZvbnQgPSBgNzAwICR7YmFkZ2VGb250fXB4IFwiU3BhY2UgTW9ub1wiLCBtb25vc3BhY2VgO1xuICAgIGNvbnN0IHR3ID0gYy5tZWFzdXJlVGV4dChsdlRleHQpLndpZHRoO1xuICAgIGNvbnN0IGJ3ID0gTWF0aC5yb3VuZCh0dyArIDEwKTtcbiAgICBjb25zdCBiaCA9IE1hdGgucm91bmQoYmFkZ2VGb250ICsgNik7XG4gICAgY29uc3QgYnggPSBNYXRoLnJvdW5kKGx2QW5jaG9yLnggLSBidyAqIDAuNSk7XG4gICAgY29uc3QgYnkgPSBNYXRoLnJvdW5kKGx2QW5jaG9yLnkgLSBiaCAqIDAuNSArIGxpZnRZKTtcblxuICAgIHJvdW5kUmVjdChjLCBieCwgYnksIGJ3LCBiaCwgNCk7XG4gICAgYy5maWxsU3R5bGUgPSAncmdiYSg3LCAxMywgMjYsIDAuOTIpJztcbiAgICBjLmZpbGwoKTtcbiAgICBjLnN0cm9rZVN0eWxlID0gaXNTZWxlY3RlZCA/ICcjMjJkM2VlJyA6IGRlZi5jb2xvcjtcbiAgICBjLmxpbmVXaWR0aCA9IDEuMjtcbiAgICBjLnN0cm9rZSgpO1xuXG4gICAgYy5maWxsU3R5bGUgPSAnI2YxZjVmOSc7XG4gICAgYy50ZXh0QWxpZ24gPSAnY2VudGVyJztcbiAgICBjLnRleHRCYXNlbGluZSA9ICdtaWRkbGUnO1xuICAgIGMuZmlsbFRleHQobHZUZXh0LCBieCArIGJ3ICogMC41LCBieSArIGJoICogMC41ICsgMC41KTtcbiAgICBjLnJlc3RvcmUoKTtcblxuICAgIC8vIERpZWdldGljIFByb2R1Y3Rpb24gLyBSZXRhaWwgUHJvZ3Jlc3MgUGlsbFxuICAgIGlmIChwbG90LnByb2R1Y3Rpb24gfHwgcGxvdC5yZXRhaWwpIHtcbiAgICAgIGNvbnN0IHRvcENlbnRlciA9IHRvU2NyZWVuKHB4ICsgMC41LCBweSArIDAuNSk7XG4gICAgICBjb25zdCBwaWxsWSA9IE1hdGgucm91bmQoZHJhd1kgKyBkcmF3SCAqIDAuMjIgKyBsaWZ0WSk7XG4gICAgICBsZXQgcGN0ID0gMDtcbiAgICAgIGxldCBsYWJlbCA9ICcnO1xuICAgICAgbGV0IGJhckNvbG9yMSA9ICcjMDZiNmQ0JztcbiAgICAgIGxldCBiYXJDb2xvcjIgPSAnIzEwYjk4MSc7XG5cbiAgICAgIGlmIChwbG90LnByb2R1Y3Rpb24pIHtcbiAgICAgICAgY29uc3Qgb3JkID0gcGxvdC5wcm9kdWN0aW9uO1xuICAgICAgICBwY3QgPSBNYXRoLm1pbihcbiAgICAgICAgICAxLFxuICAgICAgICAgIChvcmQuYmF0Y2hlc0RvbmUgKyBvcmQuaG91cnNFbGFwc2VkIC8gTWF0aC5tYXgoMC4wMSwgb3JkLmhvdXJzUGVyQmF0Y2gpKSAvXG4gICAgICAgICAgICBNYXRoLm1heCgxLCBvcmQuYmF0Y2hlc1RvdGFsKVxuICAgICAgICApO1xuICAgICAgICBjb25zdCByZXNOYW1lID0gUkVTT1VSQ0VTW29yZC5vdXRwdXRJZF0/Lm5hbWUgPz8gb3JkLm91dHB1dElkO1xuICAgICAgICBjb25zdCB3b3JkcyA9IHJlc05hbWUuc3BsaXQoJyAnKTtcbiAgICAgICAgY29uc3Qgc2hvcnRSZXMgPSB3b3Jkc1t3b3Jkcy5sZW5ndGggLSAxXTtcbiAgICAgICAgbGFiZWwgPSBgJHtzaG9ydFJlc30gJHtNYXRoLnJvdW5kKHBjdCAqIDEwMCl9JWA7XG4gICAgICB9IGVsc2UgaWYgKHBsb3QucmV0YWlsKSB7XG4gICAgICAgIGNvbnN0IHJldCA9IHBsb3QucmV0YWlsO1xuICAgICAgICBjb25zdCB0b3RhbCA9IE1hdGgubWF4KDEsIHJldC5xdHlSZW1haW5pbmcgKyByZXQucXR5U29sZCk7XG4gICAgICAgIHBjdCA9IE1hdGgubWluKDEsIHJldC5xdHlTb2xkIC8gdG90YWwpO1xuICAgICAgICBsYWJlbCA9IGBTZWxsaW5nIFx1MDBCNyAke3JldC5xdHlSZW1haW5pbmd9YDtcbiAgICAgICAgYmFyQ29sb3IxID0gJyNkOTc3MDYnO1xuICAgICAgICBiYXJDb2xvcjIgPSAnI2ZiYmYyNCc7XG4gICAgICB9XG5cbiAgICAgIGNvbnN0IHBGb250ID0gTWF0aC5tYXgoOSwgTWF0aC5taW4oMTEsIE1hdGgucm91bmQodSAqIDAuMTQpKSk7XG4gICAgICBjLnNhdmUoKTtcbiAgICAgIGMuZm9udCA9IGA3MDAgJHtwRm9udH1weCBcIkNoYWtyYSBQZXRjaFwiLCBzYW5zLXNlcmlmYDtcbiAgICAgIGNvbnN0IHBpbGxXID0gTWF0aC5yb3VuZChNYXRoLm1heCg2NiwgTWF0aC5taW4oMTE4LCBjLm1lYXN1cmVUZXh0KGxhYmVsKS53aWR0aCArIDE2KSkpO1xuICAgICAgY29uc3QgcGlsbEggPSBNYXRoLnJvdW5kKHBGb250ICsgMTMpO1xuICAgICAgY29uc3QgcGlsbFggPSBNYXRoLnJvdW5kKHRvcENlbnRlci54IC0gcGlsbFcgKiAwLjUpO1xuXG4gICAgICByb3VuZFJlY3QoYywgcGlsbFgsIHBpbGxZIC0gcGlsbEggKiAwLjUsIHBpbGxXLCBwaWxsSCwgNik7XG4gICAgICBjLmZpbGxTdHlsZSA9ICdyZ2JhKDcsIDEzLCAyNiwgMC45KSc7XG4gICAgICBjLmZpbGwoKTtcbiAgICAgIGMuc3Ryb2tlU3R5bGUgPSBwbG90LnJldGFpbCA/ICdyZ2JhKDI0NSwgMTU4LCAxMSwgMC42NSknIDogJ3JnYmEoMTYsIDE4NSwgMTI5LCAwLjY1KSc7XG4gICAgICBjLmxpbmVXaWR0aCA9IDEuMTtcbiAgICAgIGMuc3Ryb2tlKCk7XG5cbiAgICAgIGMuZmlsbFN0eWxlID0gJyNmOGZhZmMnO1xuICAgICAgYy50ZXh0QWxpZ24gPSAnY2VudGVyJztcbiAgICAgIGMudGV4dEJhc2VsaW5lID0gJ3RvcCc7XG4gICAgICBjLmZpbGxUZXh0KGxhYmVsLCBNYXRoLnJvdW5kKHRvcENlbnRlci54KSwgTWF0aC5yb3VuZChwaWxsWSAtIHBpbGxIICogMC41ICsgMykpO1xuXG4gICAgICBjb25zdCBiYXJQYWQgPSA2O1xuICAgICAgY29uc3QgYmFyVyA9IHBpbGxXIC0gYmFyUGFkICogMjtcbiAgICAgIGNvbnN0IGJhckggPSA0O1xuICAgICAgY29uc3QgYmFyWCA9IHBpbGxYICsgYmFyUGFkO1xuICAgICAgY29uc3QgYmFyWSA9IE1hdGgucm91bmQocGlsbFkgKyBwaWxsSCAqIDAuNSAtIGJhckggLSAzLjUpO1xuXG4gICAgICByb3VuZFJlY3QoYywgYmFyWCwgYmFyWSwgYmFyVywgYmFySCwgMik7XG4gICAgICBjLmZpbGxTdHlsZSA9ICdyZ2JhKDE0OCwgMTYzLCAxODQsIDAuMjIpJztcbiAgICAgIGMuZmlsbCgpO1xuXG4gICAgICBjb25zdCBmaWxsVyA9IE1hdGgubWF4KDMsIGJhclcgKiBwY3QpO1xuICAgICAgY29uc3QgZ3JhZCA9IGMuY3JlYXRlTGluZWFyR3JhZGllbnQoYmFyWCwgYmFyWSwgYmFyWCArIGJhclcsIGJhclkpO1xuICAgICAgZ3JhZC5hZGRDb2xvclN0b3AoMCwgYmFyQ29sb3IxKTtcbiAgICAgIGdyYWQuYWRkQ29sb3JTdG9wKDEsIGJhckNvbG9yMik7XG4gICAgICByb3VuZFJlY3QoYywgYmFyWCwgYmFyWSwgZmlsbFcsIGJhckgsIDIpO1xuICAgICAgYy5maWxsU3R5bGUgPSBncmFkO1xuICAgICAgYy5maWxsKCk7XG4gICAgICBjLnJlc3RvcmUoKTtcbiAgICB9XG4gIH1cblxuICBmdW5jdGlvbiBkcmF3QnVpbGRpbmdFZmZlY3RzKFxuICAgIGM6IENhbnZhc1JlbmRlcmluZ0NvbnRleHQyRCxcbiAgICBidHlwZTogQnVpbGRpbmdUeXBlLFxuICAgIGRyYXdYOiBudW1iZXIsXG4gICAgZHJhd1k6IG51bWJlcixcbiAgICBkcmF3VzogbnVtYmVyLFxuICAgIGRyYXdIOiBudW1iZXJcbiAgKTogdm9pZCB7XG4gICAgYy5zYXZlKCk7XG4gICAgc3dpdGNoIChidHlwZSkge1xuICAgICAgY2FzZSAncmVzZXJ2b2lyJzoge1xuICAgICAgICBjb25zdCBieCA9IGRyYXdYICsgZHJhd1cgKiAwLjUxO1xuICAgICAgICBjb25zdCBieSA9IGRyYXdZICsgZHJhd0ggKiAwLjcyO1xuICAgICAgICBjb25zdCBwaGFzZSA9IChhbmltVGltZSAqIDAuOSkgJSAxO1xuICAgICAgICBjLnN0cm9rZVN0eWxlID0gYHJnYmEoMTg2LCAyMzAsIDI1MywgJHsoMC41NSAqICgxIC0gcGhhc2UpKS50b0ZpeGVkKDMpfSlgO1xuICAgICAgICBjLmxpbmVXaWR0aCA9IDEuNDtcbiAgICAgICAgYy5iZWdpblBhdGgoKTtcbiAgICAgICAgYy5lbGxpcHNlKGJ4LCBieSwgZHJhd1cgKiAoMC4wNCArIHBoYXNlICogMC4wNyksIGRyYXdIICogKDAuMDIgKyBwaGFzZSAqIDAuMDM4KSwgMCwgMCwgTWF0aC5QSSAqIDIpO1xuICAgICAgICBjLnN0cm9rZSgpO1xuICAgICAgICBicmVhaztcbiAgICAgIH1cbiAgICAgIGNhc2UgJ3BsYW50YXRpb24nOiB7XG4gICAgICAgIGNvbnN0IGZ4ID0gZHJhd1ggKyBkcmF3VyAqIDAuNjI7XG4gICAgICAgIGNvbnN0IGZ5ID0gZHJhd1kgKyBkcmF3SCAqIDAuNDE7XG4gICAgICAgIGNvbnN0IHIgPSBNYXRoLm1heCgzLCBkcmF3VyAqIDAuMDI1KTtcbiAgICAgICAgYy5zYXZlKCk7XG4gICAgICAgIGMudHJhbnNsYXRlKGZ4LCBmeSk7XG4gICAgICAgIGMucm90YXRlKGFuaW1UaW1lICogNi41KTtcbiAgICAgICAgYy5zdHJva2VTdHlsZSA9ICdyZ2JhKDIyNiwgMjMyLCAyNDAsIDAuNzUpJztcbiAgICAgICAgYy5saW5lV2lkdGggPSAxLjQ7XG4gICAgICAgIGMuYmVnaW5QYXRoKCk7XG4gICAgICAgIGMubW92ZVRvKC1yLCAwKTtcbiAgICAgICAgYy5saW5lVG8ociwgMCk7XG4gICAgICAgIGMubW92ZVRvKDAsIC1yKTtcbiAgICAgICAgYy5saW5lVG8oMCwgcik7XG4gICAgICAgIGMuc3Ryb2tlKCk7XG4gICAgICAgIGMucmVzdG9yZSgpO1xuXG4gICAgICAgIGNvbnN0IGdsb3cgPSAwLjEyICsgMC4xICogTWF0aC5zaW4oYW5pbVRpbWUgKiAzLjIpO1xuICAgICAgICBjLmZpbGxTdHlsZSA9IGByZ2JhKDExMCwgMjMxLCAxODMsICR7Z2xvdy50b0ZpeGVkKDMpfSlgO1xuICAgICAgICBjLmJlZ2luUGF0aCgpO1xuICAgICAgICBjLmVsbGlwc2UoZHJhd1ggKyBkcmF3VyAqIDAuNDQsIGRyYXdZICsgZHJhd0ggKiAwLjYyLCBkcmF3VyAqIDAuMTQsIGRyYXdIICogMC4wNywgLTAuNDUsIDAsIE1hdGguUEkgKiAyKTtcbiAgICAgICAgYy5maWxsKCk7XG4gICAgICAgIGJyZWFrO1xuICAgICAgfVxuICAgICAgY2FzZSAnZ3JvY2VyeSc6IHtcbiAgICAgICAgY29uc3QgcHVsc2UgPSAwLjIyICsgMC4xNiAqIE1hdGguc2luKGFuaW1UaW1lICogMy44KTtcbiAgICAgICAgY29uc3QgZ3ggPSBkcmF3WCArIGRyYXdXICogMC41O1xuICAgICAgICBjb25zdCBneSA9IGRyYXdZICsgZHJhd0ggKiAwLjcyO1xuICAgICAgICBjb25zdCBncmFkID0gYy5jcmVhdGVSYWRpYWxHcmFkaWVudChneCwgZ3ksIDIsIGd4LCBneSwgZHJhd1cgKiAwLjE4KTtcbiAgICAgICAgZ3JhZC5hZGRDb2xvclN0b3AoMCwgYHJnYmEoMjUxLCAxOTEsIDM2LCAke3B1bHNlLnRvRml4ZWQoMyl9KWApO1xuICAgICAgICBncmFkLmFkZENvbG9yU3RvcCgxLCAncmdiYSgyNTEsIDE5MSwgMzYsIDApJyk7XG4gICAgICAgIGMuZmlsbFN0eWxlID0gZ3JhZDtcbiAgICAgICAgYy5iZWdpblBhdGgoKTtcbiAgICAgICAgYy5hcmMoZ3gsIGd5LCBkcmF3VyAqIDAuMTgsIDAsIE1hdGguUEkgKiAyKTtcbiAgICAgICAgYy5maWxsKCk7XG4gICAgICAgIGJyZWFrO1xuICAgICAgfVxuICAgICAgY2FzZSAncmRfbGFiJzoge1xuICAgICAgICBjb25zdCBkeCA9IGRyYXdYICsgZHJhd1cgKiAwLjU4O1xuICAgICAgICBjb25zdCBkeSA9IGRyYXdZICsgZHJhd0ggKiAwLjQ1O1xuICAgICAgICBjb25zdCBwdWxzZSA9IDAuMiArIDAuMTQgKiBNYXRoLnNpbihhbmltVGltZSAqIDMuNCk7XG4gICAgICAgIGNvbnN0IGdyYWQgPSBjLmNyZWF0ZVJhZGlhbEdyYWRpZW50KGR4LCBkeSwgMiwgZHgsIGR5LCBkcmF3VyAqIDAuMTQpO1xuICAgICAgICBncmFkLmFkZENvbG9yU3RvcCgwLCBgcmdiYSgxNjcsIDEzOSwgMjUwLCAke3B1bHNlLnRvRml4ZWQoMyl9KWApO1xuICAgICAgICBncmFkLmFkZENvbG9yU3RvcCgwLjUsIGByZ2JhKDM0LCAyMTEsIDIzOCwgJHsocHVsc2UgKiAwLjcpLnRvRml4ZWQoMyl9KWApO1xuICAgICAgICBncmFkLmFkZENvbG9yU3RvcCgxLCAncmdiYSgzNCwgMjExLCAyMzgsIDApJyk7XG4gICAgICAgIGMuZmlsbFN0eWxlID0gZ3JhZDtcbiAgICAgICAgYy5iZWdpblBhdGgoKTtcbiAgICAgICAgYy5hcmMoZHgsIGR5LCBkcmF3VyAqIDAuMTQsIDAsIE1hdGguUEkgKiAyKTtcbiAgICAgICAgYy5maWxsKCk7XG5cbiAgICAgICAgY29uc3QgcGluZyA9IChhbmltVGltZSAqIDAuNykgJSAxO1xuICAgICAgICBjb25zdCByeCA9IGRyYXdYICsgZHJhd1cgKiAwLjQ4O1xuICAgICAgICBjb25zdCByeSA9IGRyYXdZICsgZHJhd0ggKiAwLjI3O1xuICAgICAgICBjLnN0cm9rZVN0eWxlID0gYHJnYmEoMTAzLCAyMzIsIDI0OSwgJHsoMC42NSAqICgxIC0gcGluZykpLnRvRml4ZWQoMyl9KWA7XG4gICAgICAgIGMubGluZVdpZHRoID0gMS4zO1xuICAgICAgICBjLmJlZ2luUGF0aCgpO1xuICAgICAgICBjLmFyYyhyeCwgcnksIDMgKyBwaW5nICogZHJhd1cgKiAwLjA4LCAwLCBNYXRoLlBJICogMik7XG4gICAgICAgIGMuc3Ryb2tlKCk7XG4gICAgICAgIGJyZWFrO1xuICAgICAgfVxuICAgICAgY2FzZSAnZmFybSc6IHtcbiAgICAgICAgY29uc3Qgc2hpbW1lciA9IDAuMTYgKyAwLjEyICogTWF0aC5zaW4oYW5pbVRpbWUgKiAyLjgpO1xuICAgICAgICBjLmZpbGxTdHlsZSA9IGByZ2JhKDI1MywgMjI0LCA3MSwgJHtzaGltbWVyLnRvRml4ZWQoMyl9KWA7XG4gICAgICAgIGMuYmVnaW5QYXRoKCk7XG4gICAgICAgIGMuZWxsaXBzZShkcmF3WCArIGRyYXdXICogMC4zLCBkcmF3WSArIGRyYXdIICogMC42NiwgZHJhd1cgKiAwLjEsIGRyYXdIICogMC4wNSwgMC40NSwgMCwgTWF0aC5QSSAqIDIpO1xuICAgICAgICBjLmZpbGwoKTtcbiAgICAgICAgYnJlYWs7XG4gICAgICB9XG4gICAgICBjYXNlICdtaWxsJzoge1xuICAgICAgICBjb25zdCBnbG93ID0gMC4xNiArIDAuMTIgKiBNYXRoLnNpbihhbmltVGltZSAqIDQuMik7XG4gICAgICAgIGMuZmlsbFN0eWxlID0gYHJnYmEoMjUxLCAxNDYsIDYwLCAke2dsb3cudG9GaXhlZCgzKX0pYDtcbiAgICAgICAgYy5iZWdpblBhdGgoKTtcbiAgICAgICAgYy5hcmMoZHJhd1ggKyBkcmF3VyAqIDAuNywgZHJhd1kgKyBkcmF3SCAqIDAuNjgsIGRyYXdXICogMC4wOCwgMCwgTWF0aC5QSSAqIDIpO1xuICAgICAgICBjLmZpbGwoKTtcbiAgICAgICAgYnJlYWs7XG4gICAgICB9XG4gICAgfVxuICAgIGMucmVzdG9yZSgpO1xuICB9XG5cbiAgZnVuY3Rpb24gdXBkYXRlQW5kRHJhd1BhcnRpY2xlcyhjOiBDYW52YXNSZW5kZXJpbmdDb250ZXh0MkQsIGR0OiBudW1iZXIsIHM6IEdhbWVTdGF0ZSk6IHZvaWQge1xuICAgIGNvbnN0IHNwZWVkTXVsdCA9IHMuc3BlZWQgPT09IDAgPyAwIDogTWF0aC5taW4oMiwgMC43ICsgcy5zcGVlZCAqIDAuMzUpO1xuXG4gICAgaWYgKHNwZWVkTXVsdCA+IDAgJiYgcHVmZnMubGVuZ3RoIDwgMzYpIHtcbiAgICAgIGZvciAoY29uc3QgcGxvdCBvZiBzLnBsb3RzKSB7XG4gICAgICAgIGlmICghcGxvdC5idWlsZGluZ1R5cGUpIGNvbnRpbnVlO1xuICAgICAgICBjb25zdCBhY3RpdmUgPSBCb29sZWFuKHBsb3QucHJvZHVjdGlvbiB8fCBwbG90LnJldGFpbCk7XG4gICAgICAgIGlmICghYWN0aXZlKSBjb250aW51ZTtcbiAgICAgICAgY29uc3QgY2hhbmNlID0gcGxvdC5idWlsZGluZ1R5cGUgPT09ICdtaWxsJyA/IDAuMTIgOiAwLjA0NTtcbiAgICAgICAgaWYgKE1hdGgucmFuZG9tKCkgPCBjaGFuY2UgKiBzcGVlZE11bHQpIHtcbiAgICAgICAgICBpZiAocGxvdC5idWlsZGluZ1R5cGUgPT09ICdtaWxsJykge1xuICAgICAgICAgICAgcHVmZnMucHVzaCh7XG4gICAgICAgICAgICAgIHBsb3RJbmRleDogcGxvdC5pbmRleCxcbiAgICAgICAgICAgICAgeE9mZjogTWF0aC5yYW5kb20oKSA8IDAuNSA/IDAuNTEgOiAwLjU2LFxuICAgICAgICAgICAgICB5T2ZmOiAwLjIyLFxuICAgICAgICAgICAgICBhZ2U6IDAsXG4gICAgICAgICAgICAgIG1heEFnZTogMi4yICsgTWF0aC5yYW5kb20oKSAqIDEuMSxcbiAgICAgICAgICAgICAgcmFkaXVzOiAzLjUgKyBNYXRoLnJhbmRvbSgpICogMi41LFxuICAgICAgICAgICAgICBkcmlmdFg6IDYgKyBNYXRoLnJhbmRvbSgpICogNyxcbiAgICAgICAgICAgICAgc3BlZWRZOiAxNCArIE1hdGgucmFuZG9tKCkgKiA4LFxuICAgICAgICAgICAgICBjb2xvcjogJ3JnYmEoMjI2LCAyMzIsIDI0MCwgMC40MiknLFxuICAgICAgICAgICAgfSk7XG4gICAgICAgICAgfSBlbHNlIGlmIChwbG90LmJ1aWxkaW5nVHlwZSA9PT0gJ3Jlc2Vydm9pcicpIHtcbiAgICAgICAgICAgIHB1ZmZzLnB1c2goe1xuICAgICAgICAgICAgICBwbG90SW5kZXg6IHBsb3QuaW5kZXgsXG4gICAgICAgICAgICAgIHhPZmY6IDAuMzIgKyBNYXRoLnJhbmRvbSgpICogMC4xNCxcbiAgICAgICAgICAgICAgeU9mZjogMC4zNixcbiAgICAgICAgICAgICAgYWdlOiAwLFxuICAgICAgICAgICAgICBtYXhBZ2U6IDEuOCxcbiAgICAgICAgICAgICAgcmFkaXVzOiAyLjgsXG4gICAgICAgICAgICAgIGRyaWZ0WDogMyxcbiAgICAgICAgICAgICAgc3BlZWRZOiAxMCxcbiAgICAgICAgICAgICAgY29sb3I6ICdyZ2JhKDE4NiwgMjMwLCAyNTMsIDAuMzUpJyxcbiAgICAgICAgICAgIH0pO1xuICAgICAgICAgIH0gZWxzZSBpZiAocGxvdC5yZXRhaWwpIHtcbiAgICAgICAgICAgIHB1ZmZzLnB1c2goe1xuICAgICAgICAgICAgICBwbG90SW5kZXg6IHBsb3QuaW5kZXgsXG4gICAgICAgICAgICAgIHhPZmY6IDAuNDUgKyBNYXRoLnJhbmRvbSgpICogMC4xNCxcbiAgICAgICAgICAgICAgeU9mZjogMC42NCxcbiAgICAgICAgICAgICAgYWdlOiAwLFxuICAgICAgICAgICAgICBtYXhBZ2U6IDEuNSxcbiAgICAgICAgICAgICAgcmFkaXVzOiAyLjQsXG4gICAgICAgICAgICAgIGRyaWZ0WDogKE1hdGgucmFuZG9tKCkgLSAwLjUpICogOCxcbiAgICAgICAgICAgICAgc3BlZWRZOiAxNixcbiAgICAgICAgICAgICAgY29sb3I6ICdyZ2JhKDI1MSwgMTkxLCAzNiwgMC42NSknLFxuICAgICAgICAgICAgfSk7XG4gICAgICAgICAgfVxuICAgICAgICB9XG4gICAgICB9XG4gICAgfVxuXG4gICAgY29uc3QgeyB1IH0gPSB0cmFuc2Zvcm07XG4gICAgY29uc3QgZGlhbW9uZFcgPSAyICogdTtcbiAgICBjb25zdCBkcmF3VyA9IGRpYW1vbmRXICogKDUxMiAvIDUwNCkgKiAxLjA0NTtcbiAgICBjb25zdCBkcmF3SCA9IGRyYXdXO1xuXG4gICAgZm9yIChsZXQgaSA9IHB1ZmZzLmxlbmd0aCAtIDE7IGkgPj0gMDsgaS0tKSB7XG4gICAgICBjb25zdCBwID0gcHVmZnNbaV07XG4gICAgICBwLmFnZSArPSBkdCAqIChzcGVlZE11bHQgfHwgMC4yNSk7XG4gICAgICBpZiAocC5hZ2UgPj0gcC5tYXhBZ2UpIHtcbiAgICAgICAgcHVmZnMuc3BsaWNlKGksIDEpO1xuICAgICAgICBjb250aW51ZTtcbiAgICAgIH1cbiAgICAgIGNvbnN0IGNvbCA9IHAucGxvdEluZGV4ICUgQ09MUztcbiAgICAgIGNvbnN0IHJvdyA9IE1hdGguZmxvb3IocC5wbG90SW5kZXggLyBDT0xTKTtcbiAgICAgIGNvbnN0IGJvdHRvbUNvcm5lciA9IHRvU2NyZWVuKGNvbCAqIFNURVAgKyAxLCByb3cgKiBTVEVQICsgMSk7XG4gICAgICBjb25zdCBkcmF3WCA9IGJvdHRvbUNvcm5lci54IC0gZHJhd1cgKiAwLjU7XG4gICAgICBjb25zdCBkcmF3WSA9IGJvdHRvbUNvcm5lci55IC0gZHJhd0ggKiAwLjk4NjtcblxuICAgICAgY29uc3QgcHJvZyA9IHAuYWdlIC8gcC5tYXhBZ2U7XG4gICAgICBjb25zdCB4ID0gZHJhd1ggKyBkcmF3VyAqIHAueE9mZiArIHAuZHJpZnRYICogcHJvZyAqICh1IC8gNjUpO1xuICAgICAgY29uc3QgeSA9IGRyYXdZICsgZHJhd0ggKiBwLnlPZmYgLSBwLnNwZWVkWSAqIHByb2cgKiAodSAvIDY1KTtcbiAgICAgIGNvbnN0IHIgPSBwLnJhZGl1cyAqICgwLjcgKyBwcm9nICogMS4xKSAqICh1IC8gNzIpO1xuXG4gICAgICBjLnNhdmUoKTtcbiAgICAgIGMuZ2xvYmFsQWxwaGEgPSBNYXRoLnNpbihwcm9nICogTWF0aC5QSSk7XG4gICAgICBjLmZpbGxTdHlsZSA9IHAuY29sb3I7XG4gICAgICBjLmJlZ2luUGF0aCgpO1xuICAgICAgYy5hcmMoeCwgeSwgTWF0aC5tYXgoMS41LCByKSwgMCwgTWF0aC5QSSAqIDIpO1xuICAgICAgYy5maWxsKCk7XG4gICAgICBjLnJlc3RvcmUoKTtcbiAgICB9XG4gIH1cblxuICBmdW5jdGlvbiBkcmF3VHJlZUNsdXN0ZXIoYzogQ2FudmFzUmVuZGVyaW5nQ29udGV4dDJELCBneDogbnVtYmVyLCBneTogbnVtYmVyLCBzY2FsZTogbnVtYmVyKTogdm9pZCB7XG4gICAgY29uc3QgaW1nID0gc3ByaXRlQ2FjaGUudHJlZV9jbHVzdGVyO1xuICAgIGlmICghaW1nIHx8ICFpbWcuY29tcGxldGUgfHwgaW1nLm5hdHVyYWxXaWR0aCA9PT0gMCkgcmV0dXJuO1xuICAgIGNvbnN0IHBvcyA9IHRvU2NyZWVuKGd4LCBneSk7XG4gICAgY29uc3Qgc2l6ZSA9IE1hdGgucm91bmQodHJhbnNmb3JtLnUgKiAxLjEyICogc2NhbGUpO1xuICAgIGMuc2F2ZSgpO1xuICAgIGMuaW1hZ2VTbW9vdGhpbmdFbmFibGVkID0gdHJ1ZTtcbiAgICBjLmltYWdlU21vb3RoaW5nUXVhbGl0eSA9ICdoaWdoJztcbiAgICBjLmRyYXdJbWFnZShpbWcsIE1hdGgucm91bmQocG9zLnggLSBzaXplICogMC41KSwgTWF0aC5yb3VuZChwb3MueSAtIHNpemUgKiAwLjgyKSwgc2l6ZSwgc2l6ZSk7XG4gICAgYy5yZXN0b3JlKCk7XG4gIH1cblxuICBmdW5jdGlvbiBkcmF3SG92ZXJUb29sdGlwKGM6IENhbnZhc1JlbmRlcmluZ0NvbnRleHQyRCwgczogR2FtZVN0YXRlKTogdm9pZCB7XG4gICAgY29uc3QgaWR4ID0gaG92ZXJlZFBsb3Q7XG4gICAgaWYgKGlkeCA9PT0gbnVsbCkgcmV0dXJuO1xuICAgIGNvbnN0IHBsb3QgPSBzLnBsb3RzW2lkeF07XG4gICAgaWYgKCFwbG90KSByZXR1cm47XG5cbiAgICBjb25zdCBjb2wgPSBpZHggJSBDT0xTO1xuICAgIGNvbnN0IHJvdyA9IE1hdGguZmxvb3IoaWR4IC8gQ09MUyk7XG4gICAgY29uc3QgYW5jaG9yID0gdG9TY3JlZW4oY29sICogU1RFUCArIDAuNSwgcm93ICogU1RFUCk7XG4gICAgY29uc3QgdGV4dCA9IHBsb3QuYnVpbGRpbmdUeXBlXG4gICAgICA/IGAke0JVSUxESU5HU1twbG90LmJ1aWxkaW5nVHlwZV0/Lm5hbWUgPz8gcGxvdC5idWlsZGluZ1R5cGV9IFx1MDBCNyBMdi4ke3Bsb3QubGV2ZWx9YFxuICAgICAgOiBgUGxvdCAjJHtpZHggKyAxfSBcdTAwQjcgQ2xpY2sgdG8gQ29uc3RydWN0YDtcblxuICAgIGMuc2F2ZSgpO1xuICAgIGMuZm9udCA9ICc3MDAgMTJweCBcIkNoYWtyYSBQZXRjaFwiLCBzYW5zLXNlcmlmJztcbiAgICBjb25zdCB0dyA9IGMubWVhc3VyZVRleHQodGV4dCkud2lkdGg7XG4gICAgY29uc3QgcGFkWCA9IDEwO1xuICAgIGNvbnN0IGJveFcgPSBNYXRoLnJvdW5kKHR3ICsgcGFkWCAqIDIpO1xuICAgIGNvbnN0IGJveEggPSAyNDtcbiAgICBjb25zdCBieCA9IE1hdGgucm91bmQoTWF0aC5tYXgoOCwgTWF0aC5taW4odHJhbnNmb3JtLndpZHRoIC0gYm94VyAtIDgsIGFuY2hvci54IC0gYm94VyAqIDAuNSkpKTtcbiAgICBjb25zdCBieSA9IE1hdGgucm91bmQoTWF0aC5tYXgoOCwgYW5jaG9yLnkgLSAocGxvdC5idWlsZGluZ1R5cGUgPyB0cmFuc2Zvcm0udSAqIDAuOTIgOiAzNCkpKTtcblxuICAgIHJvdW5kUmVjdChjLCBieCwgYnksIGJveFcsIGJveEgsIDYpO1xuICAgIGMuZmlsbFN0eWxlID0gJ3JnYmEoNywgMTMsIDI2LCAwLjk0KSc7XG4gICAgYy5maWxsKCk7XG4gICAgYy5zdHJva2VTdHlsZSA9ICdyZ2JhKDM0LCAyMTEsIDIzOCwgMC43NSknO1xuICAgIGMubGluZVdpZHRoID0gMS4yO1xuICAgIGMuc3Ryb2tlKCk7XG5cbiAgICBjLmZpbGxTdHlsZSA9ICcjZjhmYWZjJztcbiAgICBjLnRleHRBbGlnbiA9ICdjZW50ZXInO1xuICAgIGMudGV4dEJhc2VsaW5lID0gJ21pZGRsZSc7XG4gICAgYy5maWxsVGV4dCh0ZXh0LCBieCArIGJveFcgKiAwLjUsIGJ5ICsgYm94SCAqIDAuNSArIDAuNSk7XG4gICAgYy5yZXN0b3JlKCk7XG4gIH1cblxuICBmdW5jdGlvbiBkcmF3RnJhbWUobm93OiBudW1iZXIpOiB2b2lkIHtcbiAgICBjb25zdCBkdCA9IGxhc3RUcyA/IE1hdGgubWluKDAuMDgsIE1hdGgubWF4KDAsIChub3cgLSBsYXN0VHMpIC8gMTAwMCkpIDogMC4wMTY7XG4gICAgbGFzdFRzID0gbm93O1xuICAgIGFuaW1UaW1lICs9IGR0O1xuXG4gICAgaWYgKGNhbnZhcyAmJiBjdHggJiYgY3VycmVudFN0YXRlKSB7XG4gICAgICAvLyBFbnN1cmUgZXhhY3QgMToxIHBoeXNpY2FsLXBpeGVsIHRyYW5zZm9ybSBldmVyeSBmcmFtZSAocHJldmVudHMgYmx1ci9kcmlmdClcbiAgICAgIGNvbnN0IHNjYWxlWCA9IGNhbnZhcy53aWR0aCAvIE1hdGgubWF4KDEsIGNzc1dpZHRoKTtcbiAgICAgIGNvbnN0IHNjYWxlWSA9IGNhbnZhcy5oZWlnaHQgLyBNYXRoLm1heCgxLCBjc3NIZWlnaHQpO1xuICAgICAgY3R4LnNldFRyYW5zZm9ybShzY2FsZVgsIDAsIDAsIHNjYWxlWSwgMCwgMCk7XG5cbiAgICAgIGlmIChjdXJyZW50U3RhdGUuc3BlZWQgPiAwKSB7XG4gICAgICAgIGNvbnN0IHZhblNwZWVkTXVsdCA9IDAuNjUgKyBjdXJyZW50U3RhdGUuc3BlZWQgKiAwLjM1O1xuICAgICAgICBmb3IgKGNvbnN0IHYgb2YgdmFucykge1xuICAgICAgICAgIHYudCArPSBkdCAqIHYuc3BlZWQgKiB2YW5TcGVlZE11bHQ7XG4gICAgICAgIH1cbiAgICAgIH1cblxuICAgICAgZHJhd0NhbXB1c0dyb3VuZChjdHgpO1xuICAgICAgZHJhd0RlbGl2ZXJ5VmFucyhjdHgpO1xuXG4gICAgICB0eXBlIERyYXdJdGVtID1cbiAgICAgICAgfCB7IGtpbmQ6ICdwbG90JzsgZGVwdGg6IG51bWJlcjsgY29sOiBudW1iZXI7IHJvdzogbnVtYmVyOyBwbG90OiBQbG90U3RhdGUgfVxuICAgICAgICB8IHsga2luZDogJ3RyZWUnOyBkZXB0aDogbnVtYmVyOyBneDogbnVtYmVyOyBneTogbnVtYmVyOyBzY2FsZTogbnVtYmVyIH07XG5cbiAgICAgIGNvbnN0IGl0ZW1zOiBEcmF3SXRlbVtdID0gW107XG4gICAgICBmb3IgKGxldCBpID0gMDsgaSA8IGN1cnJlbnRTdGF0ZS5wbG90cy5sZW5ndGg7IGkrKykge1xuICAgICAgICBjb25zdCBjb2wgPSBpICUgQ09MUztcbiAgICAgICAgY29uc3Qgcm93ID0gTWF0aC5mbG9vcihpIC8gQ09MUyk7XG4gICAgICAgIGl0ZW1zLnB1c2goe1xuICAgICAgICAgIGtpbmQ6ICdwbG90JyxcbiAgICAgICAgICBkZXB0aDogY29sICogU1RFUCArIDAuNSArIHJvdyAqIFNURVAgKyAwLjUsXG4gICAgICAgICAgY29sLFxuICAgICAgICAgIHJvdyxcbiAgICAgICAgICBwbG90OiBjdXJyZW50U3RhdGUucGxvdHNbaV0sXG4gICAgICAgIH0pO1xuICAgICAgfVxuICAgICAgZm9yIChjb25zdCB0cmVlIG9mIFRSRUVfUE9TSVRJT05TKSB7XG4gICAgICAgIGl0ZW1zLnB1c2goe1xuICAgICAgICAgIGtpbmQ6ICd0cmVlJyxcbiAgICAgICAgICBkZXB0aDogdHJlZS5neCArIHRyZWUuZ3ksXG4gICAgICAgICAgZ3g6IHRyZWUuZ3gsXG4gICAgICAgICAgZ3k6IHRyZWUuZ3ksXG4gICAgICAgICAgc2NhbGU6IHRyZWUuc2NhbGUsXG4gICAgICAgIH0pO1xuICAgICAgfVxuICAgICAgaXRlbXMuc29ydCgoYSwgYikgPT4gYS5kZXB0aCAtIGIuZGVwdGgpO1xuXG4gICAgICBmb3IgKGNvbnN0IGl0ZW0gb2YgaXRlbXMpIHtcbiAgICAgICAgaWYgKGl0ZW0ua2luZCA9PT0gJ3RyZWUnKSB7XG4gICAgICAgICAgZHJhd1RyZWVDbHVzdGVyKGN0eCwgaXRlbS5neCwgaXRlbS5neSwgaXRlbS5zY2FsZSk7XG4gICAgICAgIH0gZWxzZSB7XG4gICAgICAgICAgY29uc3QgaXNTZWxlY3RlZCA9IGl0ZW0ucGxvdC5pbmRleCA9PT0gY3VycmVudFN0YXRlLnNlbGVjdGVkUGxvdDtcbiAgICAgICAgICBjb25zdCBpc0hvdmVyZWQgPSBpdGVtLnBsb3QuaW5kZXggPT09IGhvdmVyZWRQbG90O1xuICAgICAgICAgIGlmIChpdGVtLnBsb3QuYnVpbGRpbmdUeXBlKSB7XG4gICAgICAgICAgICBkcmF3QnVpbGRpbmdQbG90KGN0eCwgaXRlbS5wbG90LCBpdGVtLmNvbCwgaXRlbS5yb3csIGlzU2VsZWN0ZWQsIGlzSG92ZXJlZCwgY3VycmVudFN0YXRlKTtcbiAgICAgICAgICB9IGVsc2Uge1xuICAgICAgICAgICAgZHJhd0VtcHR5UGxvdChjdHgsIGl0ZW0ucGxvdCwgaXRlbS5jb2wsIGl0ZW0ucm93LCBpc1NlbGVjdGVkLCBpc0hvdmVyZWQpO1xuICAgICAgICAgIH1cbiAgICAgICAgfVxuICAgICAgfVxuXG4gICAgICB1cGRhdGVBbmREcmF3UGFydGljbGVzKGN0eCwgZHQsIGN1cnJlbnRTdGF0ZSk7XG4gICAgICBkcmF3SG92ZXJUb29sdGlwKGN0eCwgY3VycmVudFN0YXRlKTtcbiAgICB9XG5cbiAgICByYWZJZCA9IHJlcXVlc3RBbmltYXRpb25GcmFtZShkcmF3RnJhbWUpO1xuICB9XG5cbiAgZnVuY3Rpb24gZ2V0UG9pbnRlckNvb3JkcyhlOiBQb2ludGVyRXZlbnQpOiB7IHg6IG51bWJlcjsgeTogbnVtYmVyIH0ge1xuICAgIGlmICghY2FudmFzKSByZXR1cm4geyB4OiAwLCB5OiAwIH07XG4gICAgY29uc3QgcmVjdCA9IGNhbnZhcy5nZXRCb3VuZGluZ0NsaWVudFJlY3QoKTtcbiAgICByZXR1cm4ge1xuICAgICAgeDogZS5jbGllbnRYIC0gcmVjdC5sZWZ0LFxuICAgICAgeTogZS5jbGllbnRZIC0gcmVjdC50b3AsXG4gICAgfTtcbiAgfVxuXG4gIGNvbnN0IG9uUG9pbnRlck1vdmUgPSAoZTogUG9pbnRlckV2ZW50KSA9PiB7XG4gICAgY29uc3QgeyB4LCB5IH0gPSBnZXRQb2ludGVyQ29vcmRzKGUpO1xuICAgIGlmIChpc0RyYWdnaW5nKSB7XG4gICAgICBjb25zdCBkeCA9IHggLSBkcmFnU3RhcnRYO1xuICAgICAgY29uc3QgZHkgPSB5IC0gZHJhZ1N0YXJ0WTtcbiAgICAgIGlmIChNYXRoLmh5cG90KGR4LCBkeSkgPiA1KSB7XG4gICAgICAgIGRyYWdNb3ZlZCA9IHRydWU7XG4gICAgICB9XG4gICAgICBpZiAoZHJhZ01vdmVkICYmIHpvb20gPiAxLjAxKSB7XG4gICAgICAgIHBhblggPSBkcmFnT3JpZ2luUGFuWCArIGR4O1xuICAgICAgICBwYW5ZID0gZHJhZ09yaWdpblBhblkgKyBkeTtcbiAgICAgICAgY2xhbXBQYW4oKTtcbiAgICAgICAgdHJhbnNmb3JtID0gY29tcHV0ZVRyYW5zZm9ybShjc3NXaWR0aCwgY3NzSGVpZ2h0KTtcbiAgICAgICAgaWYgKGNhbnZhcykgY2FudmFzLnN0eWxlLmN1cnNvciA9ICdncmFiYmluZyc7XG4gICAgICAgIHJldHVybjtcbiAgICAgIH1cbiAgICB9XG4gICAgY29uc3QgaGl0ID0gaGl0VGVzdFBsb3QoeCwgeSk7XG4gICAgaG92ZXJlZFBsb3QgPSBoaXQ7XG4gICAgaWYgKGNhbnZhcykge1xuICAgICAgY2FudmFzLnN0eWxlLmN1cnNvciA9IGhpdCAhPT0gbnVsbCA/ICdwb2ludGVyJyA6IHpvb20gPiAxLjAxID8gJ2dyYWInIDogJ2RlZmF1bHQnO1xuICAgIH1cbiAgfTtcblxuICBjb25zdCBvblBvaW50ZXJMZWF2ZSA9ICgpID0+IHtcbiAgICBpc0RyYWdnaW5nID0gZmFsc2U7XG4gICAgaG92ZXJlZFBsb3QgPSBudWxsO1xuICAgIGlmIChjYW52YXMpIGNhbnZhcy5zdHlsZS5jdXJzb3IgPSAnZGVmYXVsdCc7XG4gIH07XG5cbiAgY29uc3Qgb25Qb2ludGVyRG93biA9IChlOiBQb2ludGVyRXZlbnQpID0+IHtcbiAgICBjb25zdCB7IHgsIHkgfSA9IGdldFBvaW50ZXJDb29yZHMoZSk7XG4gICAgaXNEcmFnZ2luZyA9IHRydWU7XG4gICAgZHJhZ01vdmVkID0gZmFsc2U7XG4gICAgZHJhZ1N0YXJ0WCA9IHg7XG4gICAgZHJhZ1N0YXJ0WSA9IHk7XG4gICAgZHJhZ09yaWdpblBhblggPSBwYW5YO1xuICAgIGRyYWdPcmlnaW5QYW5ZID0gcGFuWTtcbiAgfTtcblxuICBjb25zdCBvblBvaW50ZXJVcCA9IChlOiBQb2ludGVyRXZlbnQpID0+IHtcbiAgICBjb25zdCB3YXNEcmFnID0gZHJhZ01vdmVkICYmIHpvb20gPiAxLjAxO1xuICAgIGlzRHJhZ2dpbmcgPSBmYWxzZTtcbiAgICBkcmFnTW92ZWQgPSBmYWxzZTtcbiAgICBpZiAod2FzRHJhZykgcmV0dXJuO1xuICAgIGNvbnN0IHsgeCwgeSB9ID0gZ2V0UG9pbnRlckNvb3JkcyhlKTtcbiAgICBjb25zdCBoaXQgPSBoaXRUZXN0UGxvdCh4LCB5KTtcbiAgICBpZiAoaGl0ICE9PSBudWxsKSB7XG4gICAgICBob3ZlcmVkUGxvdCA9IGhpdDtcbiAgICAgIG9uU2VsZWN0UGxvdChoaXQpO1xuICAgIH1cbiAgfTtcblxuICBjb25zdCBvbldoZWVsID0gKGU6IFdoZWVsRXZlbnQpID0+IHtcbiAgICBlLnByZXZlbnREZWZhdWx0KCk7XG4gICAgY29uc3QgZGVsdGEgPSBlLmRlbHRhWSA8IDAgPyAwLjE2IDogLTAuMTY7XG4gICAgem9vbSA9IE1hdGgubWF4KDAuODUsIE1hdGgubWluKDIuMiwgem9vbSArIGRlbHRhKSk7XG4gICAgY2xhbXBQYW4oKTtcbiAgICB0cmFuc2Zvcm0gPSBjb21wdXRlVHJhbnNmb3JtKGNzc1dpZHRoLCBjc3NIZWlnaHQpO1xuICB9O1xuXG4gIHJldHVybiB7XG4gICAgbW91bnQoZWw6IEhUTUxDYW52YXNFbGVtZW50KSB7XG4gICAgICBpZiAoY2FudmFzID09PSBlbCkgcmV0dXJuO1xuICAgICAgdGhpcy51bm1vdW50KCk7XG4gICAgICBjYW52YXMgPSBlbDtcbiAgICAgIGN0eCA9IGVsLmdldENvbnRleHQoJzJkJyk7XG4gICAgICByZXNpemVDYW52YXMoKTtcbiAgICAgIGVsLmFkZEV2ZW50TGlzdGVuZXIoJ3BvaW50ZXJtb3ZlJywgb25Qb2ludGVyTW92ZSk7XG4gICAgICBlbC5hZGRFdmVudExpc3RlbmVyKCdwb2ludGVybGVhdmUnLCBvblBvaW50ZXJMZWF2ZSk7XG4gICAgICBlbC5hZGRFdmVudExpc3RlbmVyKCdwb2ludGVyZG93bicsIG9uUG9pbnRlckRvd24pO1xuICAgICAgZWwuYWRkRXZlbnRMaXN0ZW5lcigncG9pbnRlcnVwJywgb25Qb2ludGVyVXApO1xuICAgICAgZWwuYWRkRXZlbnRMaXN0ZW5lcignd2hlZWwnLCBvbldoZWVsLCB7IHBhc3NpdmU6IGZhbHNlIH0pO1xuICAgICAgaWYgKHR5cGVvZiBSZXNpemVPYnNlcnZlciAhPT0gJ3VuZGVmaW5lZCcpIHtcbiAgICAgICAgcmVzaXplT2JzZXJ2ZXIgPSBuZXcgUmVzaXplT2JzZXJ2ZXIoKCkgPT4gcmVzaXplQ2FudmFzKCkpO1xuICAgICAgICByZXNpemVPYnNlcnZlci5vYnNlcnZlKGVsKTtcbiAgICAgIH1cbiAgICAgIHdpbmRvdy5hZGRFdmVudExpc3RlbmVyKCdyZXNpemUnLCByZXNpemVDYW52YXMpO1xuICAgICAgbGFzdFRzID0gMDtcbiAgICAgIHJhZklkID0gcmVxdWVzdEFuaW1hdGlvbkZyYW1lKGRyYXdGcmFtZSk7XG4gICAgfSxcbiAgICB1bm1vdW50KCkge1xuICAgICAgaWYgKHJhZklkKSBjYW5jZWxBbmltYXRpb25GcmFtZShyYWZJZCk7XG4gICAgICByYWZJZCA9IDA7XG4gICAgICBpZiAoY2FudmFzKSB7XG4gICAgICAgIGNhbnZhcy5yZW1vdmVFdmVudExpc3RlbmVyKCdwb2ludGVybW92ZScsIG9uUG9pbnRlck1vdmUpO1xuICAgICAgICBjYW52YXMucmVtb3ZlRXZlbnRMaXN0ZW5lcigncG9pbnRlcmxlYXZlJywgb25Qb2ludGVyTGVhdmUpO1xuICAgICAgICBjYW52YXMucmVtb3ZlRXZlbnRMaXN0ZW5lcigncG9pbnRlcmRvd24nLCBvblBvaW50ZXJEb3duKTtcbiAgICAgICAgY2FudmFzLnJlbW92ZUV2ZW50TGlzdGVuZXIoJ3BvaW50ZXJ1cCcsIG9uUG9pbnRlclVwKTtcbiAgICAgICAgY2FudmFzLnJlbW92ZUV2ZW50TGlzdGVuZXIoJ3doZWVsJywgb25XaGVlbCk7XG4gICAgICB9XG4gICAgICBpZiAocmVzaXplT2JzZXJ2ZXIpIHtcbiAgICAgICAgcmVzaXplT2JzZXJ2ZXIuZGlzY29ubmVjdCgpO1xuICAgICAgICByZXNpemVPYnNlcnZlciA9IG51bGw7XG4gICAgICB9XG4gICAgICB3aW5kb3cucmVtb3ZlRXZlbnRMaXN0ZW5lcigncmVzaXplJywgcmVzaXplQ2FudmFzKTtcbiAgICAgIGNhbnZhcyA9IG51bGw7XG4gICAgICBjdHggPSBudWxsO1xuICAgICAgaG92ZXJlZFBsb3QgPSBudWxsO1xuICAgICAgaXNEcmFnZ2luZyA9IGZhbHNlO1xuICAgIH0sXG4gICAgdXBkYXRlU3RhdGUoc3RhdGU6IEdhbWVTdGF0ZSkge1xuICAgICAgY3VycmVudFN0YXRlID0gc3RhdGU7XG4gICAgfSxcbiAgICB6b29tQnkoZGVsdGE6IG51bWJlcikge1xuICAgICAgem9vbSA9IE1hdGgubWF4KDAuODUsIE1hdGgubWluKDIuMiwgem9vbSArIGRlbHRhKSk7XG4gICAgICBjbGFtcFBhbigpO1xuICAgICAgdHJhbnNmb3JtID0gY29tcHV0ZVRyYW5zZm9ybShjc3NXaWR0aCwgY3NzSGVpZ2h0KTtcbiAgICB9LFxuICAgIHJlc2V0VmlldygpIHtcbiAgICAgIHpvb20gPSAxO1xuICAgICAgcGFuWCA9IDA7XG4gICAgICBwYW5ZID0gMDtcbiAgICAgIHRyYW5zZm9ybSA9IGNvbXB1dGVUcmFuc2Zvcm0oY3NzV2lkdGgsIGNzc0hlaWdodCk7XG4gICAgfSxcbiAgfTtcbn1cblxuZnVuY3Rpb24gcm91bmRSZWN0KFxuICBjOiBDYW52YXNSZW5kZXJpbmdDb250ZXh0MkQsXG4gIHg6IG51bWJlcixcbiAgeTogbnVtYmVyLFxuICB3OiBudW1iZXIsXG4gIGg6IG51bWJlcixcbiAgcjogbnVtYmVyXG4pOiB2b2lkIHtcbiAgY29uc3QgcmFkID0gTWF0aC5taW4ociwgdyAqIDAuNSwgaCAqIDAuNSk7XG4gIGMuYmVnaW5QYXRoKCk7XG4gIGMubW92ZVRvKHggKyByYWQsIHkpO1xuICBjLmFyY1RvKHggKyB3LCB5LCB4ICsgdywgeSArIGgsIHJhZCk7XG4gIGMuYXJjVG8oeCArIHcsIHkgKyBoLCB4LCB5ICsgaCwgcmFkKTtcbiAgYy5hcmNUbyh4LCB5ICsgaCwgeCwgeSwgcmFkKTtcbiAgYy5hcmNUbyh4LCB5LCB4ICsgdywgeSwgcmFkKTtcbiAgYy5jbG9zZVBhdGgoKTtcbn1cbiIsICJpbXBvcnQgeyBsb2FkU3RhdGUsIHJlZ2lzdGVyQXV0b1NhdmUsIHNhdmVTdGF0ZSB9IGZyb20gJ0BwaWxsb3dmb3J0L3dlYi1raXQvcGxhdGZvcm0nO1xuaW1wb3J0IHsgaW5pdEF1ZGlvQXNzZXRzLCBpc011dGVkLCBwbGF5U2Z4LCB0b2dnbGVNdXRlLCB1bmxvY2tBbmRTdGFydEJnbSB9IGZyb20gJy4vYXVkaW8nO1xuaW1wb3J0IHsgc3RhcnRCYWNrZ3JvdW5kQ2FudmFzIH0gZnJvbSAnLi9jYW52YXNCZyc7XG5pbXBvcnQge1xuICBhY2NlcHRJbmNvbWluZ0NvbnRyYWN0LFxuICBjYW5jZWxSZXRhaWwsXG4gIGNvbnN0cnVjdEJ1aWxkaW5nLFxuICBjcmVhdGVJbml0aWFsU3RhdGUsXG4gIGRlY2xpbmVDb250cmFjdCxcbiAgZGVtb2xpc2hCdWlsZGluZyxcbiAgZGlzbWlzc0V4ZWN1dGl2ZSxcbiAgZ2V0Q29tcGFueVZhbHVlLFxuICBnZXROZXRXb3J0aCxcbiAgZ2V0U3BvdFByaWNlLFxuICBoaXJlRXhlY3V0aXZlLFxuICBoeWRyYXRlU3RhdGUsXG4gIG1hcmtldEJ1eSxcbiAgbWFya2V0U2VsbCxcbiAgcmVmcmVzaENhbmRpZGF0ZXMsXG4gIHNlbmRPdXRnb2luZ0NvbnRyYWN0LFxuICBzdGFydFByb2R1Y3Rpb24sXG4gIHN0YXJ0UXVhbGl0eVJlc2VhcmNoLFxuICBzdGFydFJldGFpbCxcbiAgc3RlcFNpbXVsYXRpb24sXG4gIHVwZ3JhZGVCdWlsZGluZyxcbiAgdHlwZSBTaW1DYWxsYmFja3MsXG59IGZyb20gJy4vc2ltL2VuZ2luZSc7XG5pbXBvcnQgdHlwZSB7XG4gIEFjdGl2aXR5VG9hc3QsXG4gIEJ1aWxkaW5nQ2F0ZWdvcnksXG4gIEJ1aWxkaW5nVHlwZSxcbiAgQ29udHJhY3REaXJlY3Rpb24sXG4gIEV4ZWN1dGl2ZVJvbGUsXG4gIEdhbWVTdGF0ZSxcbiAgUmVzb3VyY2VJZCxcbiAgVGFiSWQsXG59IGZyb20gJy4vdHlwZXMnO1xuaW1wb3J0IHtcbiAgY3JlYXRlSW5pdGlhbERyYWZ0LFxuICByZW5kZXJOYXZiYXIsXG4gIHJlbmRlck9uYm9hcmRpbmcsXG4gIHJlbmRlclRvcGJhcixcbiAgcmVuZGVyV29ya3NwYWNlLFxuICByZXNldFJlbmRlckNhY2hlcyxcbn0gZnJvbSAnLi91aS9yZW5kZXInO1xuaW1wb3J0IHsgY3JlYXRlQ2FtcHVzTWFwQ29udHJvbGxlciwgcHJlbG9hZENhbXB1c0Fzc2V0cyB9IGZyb20gJy4vdWkvY2FtcHVzTWFwJztcblxuY29uc3QgU0FWRV9LRVkgPSAnYXBleF9zdXBwbHlfdHljb29uX3YxJztcblxubGV0IHN0YXRlOiBHYW1lU3RhdGUgPSBjcmVhdGVJbml0aWFsU3RhdGUoKTtcbmxldCBoYXNTYXZlZFJ1biA9IGZhbHNlO1xuY29uc3QgZHJhZnQgPSBjcmVhdGVJbml0aWFsRHJhZnQoKTtcbmxldCB0b2FzdHM6IEFjdGl2aXR5VG9hc3RbXSA9IFtdO1xubGV0IHRvYXN0U2VxID0gMTtcbmxldCB1aURpcnR5ID0gdHJ1ZTtcbmxldCBsYXN0VWlSZW5kZXIgPSAwO1xuXG5jb25zdCBiZ0NhbnZhcyA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdiZy1jYW52YXMnKSBhcyBIVE1MQ2FudmFzRWxlbWVudDtcbmNvbnN0IHRpdGxlU2NyZWVuID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ3RpdGxlLXNjcmVlbicpIGFzIEhUTUxFbGVtZW50O1xuY29uc3QgYXBwRWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgnYXBwJykgYXMgSFRNTEVsZW1lbnQ7XG5jb25zdCBidG5TdGFydCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdidG4tc3RhcnQnKSBhcyBIVE1MQnV0dG9uRWxlbWVudDtcbmNvbnN0IGJ0bkNvbnRpbnVlID0gZG9jdW1lbnQuZ2V0RWxlbWVudEJ5SWQoJ2J0bi1jb250aW51ZScpIGFzIEhUTUxCdXR0b25FbGVtZW50O1xuY29uc3QgdG9wYmFyRWwgPSBkb2N1bWVudC5nZXRFbGVtZW50QnlJZCgndG9wYmFyJykgYXMgSFRNTEVsZW1lbnQ7XG5jb25zdCBuYXZiYXJFbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCduYXZiYXInKSBhcyBIVE1MRWxlbWVudDtcbmNvbnN0IG9uYm9hcmRpbmdFbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCdvbmJvYXJkaW5nJykgYXMgSFRNTEVsZW1lbnQ7XG5jb25zdCB3b3Jrc3BhY2VFbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCd3b3Jrc3BhY2UnKSBhcyBIVE1MRWxlbWVudDtcbmNvbnN0IHRvYXN0U3RhY2tFbCA9IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKCd0b2FzdC1zdGFjaycpIGFzIEhUTUxFbGVtZW50O1xuXG5jb25zdCBjYW1wdXNNYXAgPSBjcmVhdGVDYW1wdXNNYXBDb250cm9sbGVyKChwbG90SW5kZXgpID0+IHtcbiAgaWYgKHN0YXRlLnNjcmVlbiAhPT0gJ3BsYXlpbmcnKSByZXR1cm47XG4gIHVubG9ja0FuZFN0YXJ0QmdtKCk7XG4gIHN0YXRlLnNlbGVjdGVkUGxvdCA9IHBsb3RJbmRleDtcbiAgcGxheVNmeCgnY2xpY2snKTtcbiAgdWlEaXJ0eSA9IHRydWU7XG4gIHJlbmRlckFsbCh0cnVlKTtcbiAgc3luY1dpbmRvd0dhbWUoKTtcbn0pO1xuXG5mdW5jdGlvbiBwdXNoVG9hc3QodGV4dDogc3RyaW5nLCB0b25lOiAnaW5mbycgfCAnZ29vZCcgfCAnd2FybicgfCAnYmFkJyA9ICdpbmZvJyk6IHZvaWQge1xuICB0b2FzdHMucHVzaCh7IGlkOiB0b2FzdFNlcSsrLCB0ZXh0LCB0b25lLCB0dGw6IDQuNSB9KTtcbiAgaWYgKHRvYXN0cy5sZW5ndGggPiA0KSB0b2FzdHMuc2hpZnQoKTtcbiAgcmVuZGVyVG9hc3RzKCk7XG59XG5cbmZ1bmN0aW9uIHJlbmRlclRvYXN0cygpOiB2b2lkIHtcbiAgdG9hc3RTdGFja0VsLmlubmVySFRNTCA9IHRvYXN0c1xuICAgIC5tYXAoKHQpID0+IGA8ZGl2IGNsYXNzPVwidG9hc3QgJHt0LnRvbmV9XCI+JHt0LnRleHR9PC9kaXY+YClcbiAgICAuam9pbignJyk7XG59XG5cbmNvbnN0IHNpbUNhbGxiYWNrczogU2ltQ2FsbGJhY2tzID0ge1xuICBvblRvYXN0OiAodGV4dCwgdG9uZSkgPT4gcHVzaFRvYXN0KHRleHQsIHRvbmUpLFxuICBvblNmeDogKHNmeCkgPT4gcGxheVNmeChzZngpLFxufTtcblxuZnVuY3Rpb24gc3luY1dpbmRvd0dhbWUoKTogdm9pZCB7XG4gIGNvbnN0IGNvbXBWYWwgPSBnZXRDb21wYW55VmFsdWUoc3RhdGUpO1xuICBjb25zdCBuZXRXb3J0aCA9IGdldE5ldFdvcnRoKHN0YXRlKTtcbiAgd2luZG93LmdhbWUgPSB7XG4gICAgc3RhdGU6IHtcbiAgICAgIHNjcmVlbjogc3RhdGUuc2NyZWVuLFxuICAgICAgc2NvcmU6IE1hdGgucm91bmQobmV0V29ydGgpLFxuICAgICAgbGl2ZXM6IDEsXG4gICAgICBjYXNoOiBNYXRoLnJvdW5kKHN0YXRlLmNhc2gpLFxuICAgICAgY29tcGFueVZhbHVlOiBjb21wVmFsLFxuICAgICAgbmV0V29ydGgsXG4gICAgICBkYXk6IHN0YXRlLmRheSxcbiAgICAgIGhvdXI6IE1hdGgucm91bmQoc3RhdGUuaG91ciAqIDEwKSAvIDEwLFxuICAgICAgc3BlZWQ6IHN0YXRlLnNwZWVkLFxuICAgICAgdGFiOiBzdGF0ZS5zZWxlY3RlZFRhYixcbiAgICAgIHBsYXllcjogeyB4OiBzdGF0ZS5zZWxlY3RlZFBsb3QsIHk6IDAgfSxcbiAgICB9LFxuICAgIHNpbShzZWNvbmRzOiBudW1iZXIpIHtcbiAgICAgIGNvbnN0IHN0ZXBzID0gTWF0aC5tYXgoMSwgTWF0aC5jZWlsKHNlY29uZHMgLyAwLjI1KSk7XG4gICAgICBjb25zdCBkdCA9IHNlY29uZHMgLyBzdGVwcztcbiAgICAgIGZvciAobGV0IGkgPSAwOyBpIDwgc3RlcHM7IGkrKykge1xuICAgICAgICBzdGVwU2ltdWxhdGlvbihzdGF0ZSwgZHQpO1xuICAgICAgfVxuICAgICAgdWlEaXJ0eSA9IHRydWU7XG4gICAgICByZW5kZXJBbGwodHJ1ZSk7XG4gICAgICBzeW5jV2luZG93R2FtZSgpO1xuICAgIH0sXG4gICAgcGF1c2UoKSB7XG4gICAgICBzdGF0ZS5zcGVlZCA9IDA7XG4gICAgICB1aURpcnR5ID0gdHJ1ZTtcbiAgICAgIHJlbmRlckFsbCh0cnVlKTtcbiAgICB9LFxuICAgIHJlc3VtZSgpIHtcbiAgICAgIGlmIChzdGF0ZS5zcGVlZCA9PT0gMCkgc3RhdGUuc3BlZWQgPSAxO1xuICAgICAgdWlEaXJ0eSA9IHRydWU7XG4gICAgICByZW5kZXJBbGwodHJ1ZSk7XG4gICAgfSxcbiAgICBzZWxlY3RUYWIodGFiOiBUYWJJZCkge1xuICAgICAgc3RhdGUuc2VsZWN0ZWRUYWIgPSB0YWI7XG4gICAgICB1aURpcnR5ID0gdHJ1ZTtcbiAgICAgIHJlbmRlckFsbCh0cnVlKTtcbiAgICB9LFxuICB9O1xufVxuXG5mdW5jdGlvbiBpc1VzZXJFZGl0aW5nSW5wdXQoKTogYm9vbGVhbiB7XG4gIGNvbnN0IGFjdGl2ZSA9IGRvY3VtZW50LmFjdGl2ZUVsZW1lbnQ7XG4gIGlmICghYWN0aXZlKSByZXR1cm4gZmFsc2U7XG4gIHJldHVybiAoXG4gICAgd29ya3NwYWNlRWwuY29udGFpbnMoYWN0aXZlKSAmJlxuICAgIChhY3RpdmUudGFnTmFtZSA9PT0gJ0lOUFVUJyB8fCBhY3RpdmUudGFnTmFtZSA9PT0gJ1NFTEVDVCcgfHwgYWN0aXZlLnRhZ05hbWUgPT09ICdURVhUQVJFQScpXG4gICk7XG59XG5cbmZ1bmN0aW9uIHJlbmRlckFsbChmb3JjZVdvcmtzcGFjZSA9IGZhbHNlKTogdm9pZCB7XG4gIGlmIChzdGF0ZS5zY3JlZW4gIT09ICdwbGF5aW5nJykgcmV0dXJuO1xuICByZW5kZXJUb3BiYXIodG9wYmFyRWwsIHN0YXRlLCBpc011dGVkKCkpO1xuICByZW5kZXJOYXZiYXIobmF2YmFyRWwsIHN0YXRlKTtcbiAgcmVuZGVyT25ib2FyZGluZyhvbmJvYXJkaW5nRWwsIHN0YXRlKTtcbiAgaWYgKGZvcmNlV29ya3NwYWNlIHx8ICFpc1VzZXJFZGl0aW5nSW5wdXQoKSkge1xuICAgIHJlbmRlcldvcmtzcGFjZSh3b3Jrc3BhY2VFbCwgc3RhdGUsIGRyYWZ0KTtcbiAgfVxuICBpZiAoc3RhdGUuc2VsZWN0ZWRUYWIgPT09ICdtYXAnKSB7XG4gICAgY29uc3QgY2FtcHVzQ2FudmFzID0gd29ya3NwYWNlRWwucXVlcnlTZWxlY3RvcignI2NhbXB1cy1jYW52YXMnKSBhcyBIVE1MQ2FudmFzRWxlbWVudCB8IG51bGw7XG4gICAgaWYgKGNhbXB1c0NhbnZhcykge1xuICAgICAgY2FtcHVzTWFwLm1vdW50KGNhbXB1c0NhbnZhcyk7XG4gICAgICBjYW1wdXNNYXAudXBkYXRlU3RhdGUoc3RhdGUpO1xuICAgIH1cbiAgfSBlbHNlIHtcbiAgICBjYW1wdXNNYXAudW5tb3VudCgpO1xuICB9XG4gIHVpRGlydHkgPSBmYWxzZTtcbn1cblxuZnVuY3Rpb24gZW50ZXJHYW1lKHJlc3VtZUV4aXN0aW5nOiBib29sZWFuKTogdm9pZCB7XG4gIHVubG9ja0FuZFN0YXJ0QmdtKCk7XG4gIHBsYXlTZngoJ2NsaWNrJyk7XG4gIGlmICghcmVzdW1lRXhpc3RpbmcpIHtcbiAgICBzdGF0ZSA9IGNyZWF0ZUluaXRpYWxTdGF0ZSgpO1xuICB9XG4gIHN0YXRlLnNjcmVlbiA9ICdwbGF5aW5nJztcbiAgcmVzZXRSZW5kZXJDYWNoZXMoKTtcbiAgdGl0bGVTY3JlZW4uY2xhc3NMaXN0LmFkZCgnaGlkZGVuJyk7XG4gIGFwcEVsLmNsYXNzTGlzdC5yZW1vdmUoJ2hpZGRlbicpO1xuICB1aURpcnR5ID0gdHJ1ZTtcbiAgcmVuZGVyQWxsKHRydWUpO1xuICBzeW5jV2luZG93R2FtZSgpO1xuICB2b2lkIHNhdmVTdGF0ZShTQVZFX0tFWSwgc3RhdGUpO1xufVxuXG4vLyAtLS0tLS0tLS0tIEV2ZW50IERlbGVnYXRpb24gLS0tLS0tLS0tLVxuXG5idG5TdGFydC5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsICgpID0+IGVudGVyR2FtZShmYWxzZSkpO1xuYnRuQ29udGludWUuYWRkRXZlbnRMaXN0ZW5lcignY2xpY2snLCAoKSA9PiBlbnRlckdhbWUodHJ1ZSkpO1xuXG5kb2N1bWVudC5hZGRFdmVudExpc3RlbmVyKCdjbGljaycsIChlKSA9PiB7XG4gIGNvbnN0IHRhcmdldCA9IChlLnRhcmdldCBhcyBIVE1MRWxlbWVudCB8IG51bGwpPy5jbG9zZXN0KCdbZGF0YS1hY3Rpb25dJykgYXMgSFRNTEVsZW1lbnQgfCBudWxsO1xuICBpZiAoIXRhcmdldCkgcmV0dXJuO1xuICBpZiAoc3RhdGUuc2NyZWVuICE9PSAncGxheWluZycpIHJldHVybjtcblxuICB1bmxvY2tBbmRTdGFydEJnbSgpO1xuICBjb25zdCBhY3Rpb24gPSB0YXJnZXQuZGF0YXNldC5hY3Rpb247XG5cbiAgc3dpdGNoIChhY3Rpb24pIHtcbiAgICBjYXNlICdzZXQtc3BlZWQnOiB7XG4gICAgICBjb25zdCBzcCA9IE51bWJlcih0YXJnZXQuZGF0YXNldC5zcGVlZCkgYXMgMCB8IDEgfCAyIHwgNDtcbiAgICAgIHN0YXRlLnNwZWVkID0gc3A7XG4gICAgICBwbGF5U2Z4KCdjbGljaycpO1xuICAgICAgYnJlYWs7XG4gICAgfVxuICAgIGNhc2UgJ3RvZ2dsZS1tdXRlJzoge1xuICAgICAgdG9nZ2xlTXV0ZSgpO1xuICAgICAgYnJlYWs7XG4gICAgfVxuICAgIGNhc2UgJ3RvZ2dsZS1ndWlkZSc6IHtcbiAgICAgIHN0YXRlLm9uYm9hcmRpbmcuZGlzbWlzc2VkID0gIXN0YXRlLm9uYm9hcmRpbmcuZGlzbWlzc2VkO1xuICAgICAgcGxheVNmeCgnY2xpY2snKTtcbiAgICAgIGJyZWFrO1xuICAgIH1cbiAgICBjYXNlICdkaXNtaXNzLWd1aWRlJzoge1xuICAgICAgc3RhdGUub25ib2FyZGluZy5kaXNtaXNzZWQgPSB0cnVlO1xuICAgICAgcGxheVNmeCgnY2xpY2snKTtcbiAgICAgIGJyZWFrO1xuICAgIH1cbiAgICBjYXNlICdzZWxlY3QtdGFiJzoge1xuICAgICAgY29uc3QgdGFiID0gdGFyZ2V0LmRhdGFzZXQudGFiIGFzIFRhYklkO1xuICAgICAgc3RhdGUuc2VsZWN0ZWRUYWIgPSB0YWI7XG4gICAgICBwbGF5U2Z4KCdjbGljaycpO1xuICAgICAgYnJlYWs7XG4gICAgfVxuICAgIGNhc2UgJ3NlbGVjdC1wbG90Jzoge1xuICAgICAgc3RhdGUuc2VsZWN0ZWRQbG90ID0gTnVtYmVyKHRhcmdldC5kYXRhc2V0LnBsb3QpO1xuICAgICAgcGxheVNmeCgnY2xpY2snKTtcbiAgICAgIGJyZWFrO1xuICAgIH1cbiAgICBjYXNlICdjb25zdHJ1Y3QnOiB7XG4gICAgICBjb25zdCBwbG90ID0gTnVtYmVyKHRhcmdldC5kYXRhc2V0LnBsb3QpO1xuICAgICAgY29uc3QgYnR5cGUgPSB0YXJnZXQuZGF0YXNldC5idHlwZSBhcyBCdWlsZGluZ1R5cGU7XG4gICAgICBpZiAoY29uc3RydWN0QnVpbGRpbmcoc3RhdGUsIHBsb3QsIGJ0eXBlLCBzaW1DYWxsYmFja3MpKSB7XG4gICAgICAgIHZvaWQgc2F2ZVN0YXRlKFNBVkVfS0VZLCBzdGF0ZSk7XG4gICAgICB9XG4gICAgICBicmVhaztcbiAgICB9XG4gICAgY2FzZSAndXBncmFkZSc6IHtcbiAgICAgIGNvbnN0IHBsb3QgPSBOdW1iZXIodGFyZ2V0LmRhdGFzZXQucGxvdCk7XG4gICAgICBpZiAodXBncmFkZUJ1aWxkaW5nKHN0YXRlLCBwbG90LCBzaW1DYWxsYmFja3MpKSB7XG4gICAgICAgIHZvaWQgc2F2ZVN0YXRlKFNBVkVfS0VZLCBzdGF0ZSk7XG4gICAgICB9XG4gICAgICBicmVhaztcbiAgICB9XG4gICAgY2FzZSAnZGVtb2xpc2gnOiB7XG4gICAgICBjb25zdCBwbG90ID0gTnVtYmVyKHRhcmdldC5kYXRhc2V0LnBsb3QpO1xuICAgICAgZGVtb2xpc2hCdWlsZGluZyhzdGF0ZSwgcGxvdCwgc2ltQ2FsbGJhY2tzKTtcbiAgICAgIHZvaWQgc2F2ZVN0YXRlKFNBVkVfS0VZLCBzdGF0ZSk7XG4gICAgICBicmVhaztcbiAgICB9XG4gICAgY2FzZSAnc3RhcnQtcHJvZCc6IHtcbiAgICAgIGNvbnN0IHBsb3QgPSBOdW1iZXIodGFyZ2V0LmRhdGFzZXQucGxvdCk7XG4gICAgICBjb25zdCByZWNpcGUgPSB0YXJnZXQuZGF0YXNldC5yZWNpcGUgPz8gJyc7XG4gICAgICBjb25zdCBxID0gTnVtYmVyKHRhcmdldC5kYXRhc2V0LnF1YWxpdHkgPz8gMCk7XG4gICAgICBzdGFydFByb2R1Y3Rpb24oc3RhdGUsIHBsb3QsIHJlY2lwZSwgZHJhZnQucHJvZEJhdGNoZXMsIHEsIHNpbUNhbGxiYWNrcyk7XG4gICAgICBicmVhaztcbiAgICB9XG4gICAgY2FzZSAnc3RhcnQtcmV0YWlsJzoge1xuICAgICAgY29uc3QgcGxvdCA9IE51bWJlcih0YXJnZXQuZGF0YXNldC5wbG90KTtcbiAgICAgIGNvbnN0IFtpdGVtSWQsIHFTdHJdID0gZHJhZnQucmV0YWlsSXRlbUtleS5zcGxpdCgnOicpO1xuICAgICAgc3RhcnRSZXRhaWwoc3RhdGUsIHBsb3QsIGl0ZW1JZCBhcyBSZXNvdXJjZUlkLCBOdW1iZXIocVN0ciB8fCAwKSwgZHJhZnQucmV0YWlsUXR5LCBkcmFmdC5yZXRhaWxQcmljZSwgc2ltQ2FsbGJhY2tzKTtcbiAgICAgIGJyZWFrO1xuICAgIH1cbiAgICBjYXNlICdjYW5jZWwtcmV0YWlsJzoge1xuICAgICAgY29uc3QgcGxvdCA9IE51bWJlcih0YXJnZXQuZGF0YXNldC5wbG90KTtcbiAgICAgIGNhbmNlbFJldGFpbChzdGF0ZSwgcGxvdCwgc2ltQ2FsbGJhY2tzKTtcbiAgICAgIGJyZWFrO1xuICAgIH1cbiAgICBjYXNlICdxdWljay1zZWxsLXNwb3QnOiB7XG4gICAgICBjb25zdCBpdGVtID0gdGFyZ2V0LmRhdGFzZXQuaXRlbSBhcyBSZXNvdXJjZUlkO1xuICAgICAgY29uc3QgcSA9IE51bWJlcih0YXJnZXQuZGF0YXNldC5xdWFsaXR5ID8/IDApO1xuICAgICAgY29uc3QgcXR5ID0gTnVtYmVyKHRhcmdldC5kYXRhc2V0LnF0eSA/PyAxKTtcbiAgICAgIG1hcmtldFNlbGwoc3RhdGUsIGl0ZW0sIHEsIHF0eSwgc2ltQ2FsbGJhY2tzKTtcbiAgICAgIGJyZWFrO1xuICAgIH1cbiAgICBjYXNlICdxdWljay1iMmInOiB7XG4gICAgICBjb25zdCBpdGVtID0gdGFyZ2V0LmRhdGFzZXQuaXRlbSBhcyBSZXNvdXJjZUlkO1xuICAgICAgY29uc3QgcSA9IE51bWJlcih0YXJnZXQuZGF0YXNldC5xdWFsaXR5ID8/IDApO1xuICAgICAgY29uc3QgcXR5ID0gTnVtYmVyKHRhcmdldC5kYXRhc2V0LnF0eSA/PyAxKTtcbiAgICAgIGRyYWZ0LmNvbnRyYWN0RGlyZWN0aW9uID0gJ2J1eV9mcm9tX3BsYXllcic7XG4gICAgICBkcmFmdC5jb250cmFjdEl0ZW0gPSBpdGVtO1xuICAgICAgZHJhZnQuY29udHJhY3RRdWFsaXR5ID0gcTtcbiAgICAgIGRyYWZ0LmNvbnRyYWN0UXR5ID0gcXR5O1xuICAgICAgZHJhZnQuY29udHJhY3RQcmljZSA9IE1hdGgucm91bmQoZ2V0U3BvdFByaWNlKHN0YXRlLCBpdGVtLCBxKSAqIDEuMDQgKiAxMDApIC8gMTAwO1xuICAgICAgc3RhdGUuc2VsZWN0ZWRUYWIgPSAnY29udHJhY3RzJztcbiAgICAgIHBsYXlTZngoJ2NsaWNrJyk7XG4gICAgICBicmVhaztcbiAgICB9XG4gICAgY2FzZSAnYnVpbGQtY2F0Jzoge1xuICAgICAgZHJhZnQuYnVpbGRDYXRlZ29yeSA9ICh0YXJnZXQuZGF0YXNldC5jYXQgYXMgJ0FsbCcgfCBCdWlsZGluZ0NhdGVnb3J5KSA/PyAnQWxsJztcbiAgICAgIHBsYXlTZngoJ2NsaWNrJyk7XG4gICAgICBicmVhaztcbiAgICB9XG4gICAgY2FzZSAncmQtY2F0Jzoge1xuICAgICAgZHJhZnQucmRDYXRlZ29yeSA9IHRhcmdldC5kYXRhc2V0LmNhdCA/PyAnYWxsJztcbiAgICAgIHBsYXlTZngoJ2NsaWNrJyk7XG4gICAgICBicmVhaztcbiAgICB9XG4gICAgY2FzZSAnY2FtcHVzLXpvb20taW4nOiB7XG4gICAgICBjYW1wdXNNYXAuem9vbUJ5KDAuMjIpO1xuICAgICAgcGxheVNmeCgnY2xpY2snKTtcbiAgICAgIHJldHVybjtcbiAgICB9XG4gICAgY2FzZSAnY2FtcHVzLXpvb20tb3V0Jzoge1xuICAgICAgY2FtcHVzTWFwLnpvb21CeSgtMC4yMik7XG4gICAgICBwbGF5U2Z4KCdjbGljaycpO1xuICAgICAgcmV0dXJuO1xuICAgIH1cbiAgICBjYXNlICdjYW1wdXMtem9vbS1yZXNldCc6IHtcbiAgICAgIGNhbXB1c01hcC5yZXNldFZpZXcoKTtcbiAgICAgIHBsYXlTZngoJ2NsaWNrJyk7XG4gICAgICByZXR1cm47XG4gICAgfVxuICAgIGNhc2UgJ21hcmtldC1jYXQnOiB7XG4gICAgICBkcmFmdC5tYXJrZXRDYXRlZ29yeSA9IHRhcmdldC5kYXRhc2V0LmNhdCA/PyAnYWxsJztcbiAgICAgIHBsYXlTZngoJ2NsaWNrJyk7XG4gICAgICBicmVhaztcbiAgICB9XG4gICAgY2FzZSAnc2VsZWN0LW1hcmtldC1pdGVtJzoge1xuICAgICAgc3RhdGUuc2VsZWN0ZWRNYXJrZXRJdGVtID0gdGFyZ2V0LmRhdGFzZXQuaXRlbSBhcyBSZXNvdXJjZUlkO1xuICAgICAgcGxheVNmeCgnY2xpY2snKTtcbiAgICAgIGJyZWFrO1xuICAgIH1cbiAgICBjYXNlICdtYXJrZXQtYnV5Jzoge1xuICAgICAgbWFya2V0QnV5KHN0YXRlLCBzdGF0ZS5zZWxlY3RlZE1hcmtldEl0ZW0sIHN0YXRlLnNlbGVjdGVkTWFya2V0UXVhbGl0eSwgZHJhZnQubWFya2V0UXR5LCBzaW1DYWxsYmFja3MpO1xuICAgICAgYnJlYWs7XG4gICAgfVxuICAgIGNhc2UgJ21hcmtldC1zZWxsJzoge1xuICAgICAgbWFya2V0U2VsbChzdGF0ZSwgc3RhdGUuc2VsZWN0ZWRNYXJrZXRJdGVtLCBzdGF0ZS5zZWxlY3RlZE1hcmtldFF1YWxpdHksIGRyYWZ0Lm1hcmtldFF0eSwgc2ltQ2FsbGJhY2tzKTtcbiAgICAgIGJyZWFrO1xuICAgIH1cbiAgICBjYXNlICdhY2NlcHQtY29udHJhY3QnOiB7XG4gICAgICBjb25zdCBpZCA9IHRhcmdldC5kYXRhc2V0LmlkID8/ICcnO1xuICAgICAgYWNjZXB0SW5jb21pbmdDb250cmFjdChzdGF0ZSwgaWQsIHNpbUNhbGxiYWNrcyk7XG4gICAgICBicmVhaztcbiAgICB9XG4gICAgY2FzZSAnZGVjbGluZS1jb250cmFjdCc6IHtcbiAgICAgIGNvbnN0IGlkID0gdGFyZ2V0LmRhdGFzZXQuaWQgPz8gJyc7XG4gICAgICBkZWNsaW5lQ29udHJhY3Qoc3RhdGUsIGlkLCBzaW1DYWxsYmFja3MpO1xuICAgICAgYnJlYWs7XG4gICAgfVxuICAgIGNhc2UgJ3NlbmQtY29udHJhY3QnOiB7XG4gICAgICBzZW5kT3V0Z29pbmdDb250cmFjdChcbiAgICAgICAgc3RhdGUsXG4gICAgICAgIGRyYWZ0LmNvbnRyYWN0UGFydG5lcixcbiAgICAgICAgZHJhZnQuY29udHJhY3REaXJlY3Rpb24sXG4gICAgICAgIGRyYWZ0LmNvbnRyYWN0SXRlbSxcbiAgICAgICAgZHJhZnQuY29udHJhY3RRdWFsaXR5LFxuICAgICAgICBkcmFmdC5jb250cmFjdFF0eSxcbiAgICAgICAgZHJhZnQuY29udHJhY3RQcmljZSxcbiAgICAgICAgc2ltQ2FsbGJhY2tzXG4gICAgICApO1xuICAgICAgYnJlYWs7XG4gICAgfVxuICAgIGNhc2UgJ3N0YXJ0LXJlc2VhcmNoJzoge1xuICAgICAgY29uc3QgaXRlbSA9IHRhcmdldC5kYXRhc2V0Lml0ZW0gYXMgUmVzb3VyY2VJZDtcbiAgICAgIHN0YXJ0UXVhbGl0eVJlc2VhcmNoKHN0YXRlLCBpdGVtLCBzaW1DYWxsYmFja3MpO1xuICAgICAgYnJlYWs7XG4gICAgfVxuICAgIGNhc2UgJ2hpcmUtZXhlYyc6IHtcbiAgICAgIGNvbnN0IGlkID0gdGFyZ2V0LmRhdGFzZXQuaWQgPz8gJyc7XG4gICAgICBoaXJlRXhlY3V0aXZlKHN0YXRlLCBpZCwgc2ltQ2FsbGJhY2tzKTtcbiAgICAgIGJyZWFrO1xuICAgIH1cbiAgICBjYXNlICdkaXNtaXNzLWV4ZWMnOiB7XG4gICAgICBjb25zdCByb2xlID0gdGFyZ2V0LmRhdGFzZXQucm9sZSBhcyBFeGVjdXRpdmVSb2xlO1xuICAgICAgZGlzbWlzc0V4ZWN1dGl2ZShzdGF0ZSwgcm9sZSwgc2ltQ2FsbGJhY2tzKTtcbiAgICAgIGJyZWFrO1xuICAgIH1cbiAgICBjYXNlICdyZWZyZXNoLWNhbmRpZGF0ZXMnOiB7XG4gICAgICByZWZyZXNoQ2FuZGlkYXRlcyhzdGF0ZSwgc2ltQ2FsbGJhY2tzKTtcbiAgICAgIGJyZWFrO1xuICAgIH1cbiAgfVxuXG4gIHVpRGlydHkgPSB0cnVlO1xuICByZW5kZXJBbGwodHJ1ZSk7XG4gIHN5bmNXaW5kb3dHYW1lKCk7XG59KTtcblxuZG9jdW1lbnQuYWRkRXZlbnRMaXN0ZW5lcignY2hhbmdlJywgKGUpID0+IHtcbiAgY29uc3QgZWwgPSBlLnRhcmdldCBhcyBIVE1MSW5wdXRFbGVtZW50IHwgSFRNTFNlbGVjdEVsZW1lbnQgfCBudWxsO1xuICBpZiAoIWVsKSByZXR1cm47XG4gIGlmIChlbC5kYXRhc2V0LmFjdGlvbiA9PT0gJ3NlbGVjdC1tYXJrZXQtcXVhbGl0eScpIHtcbiAgICBzdGF0ZS5zZWxlY3RlZE1hcmtldFF1YWxpdHkgPSBOdW1iZXIoZWwudmFsdWUpO1xuICAgIHJlbmRlckFsbCh0cnVlKTtcbiAgICByZXR1cm47XG4gIH1cbiAgY29uc3Qga2V5ID0gZWwuZGF0YXNldC5kcmFmdDtcbiAgaWYgKCFrZXkpIHJldHVybjtcbiAgc3dpdGNoIChrZXkpIHtcbiAgICBjYXNlICdwcm9kQmF0Y2hlcyc6XG4gICAgICBkcmFmdC5wcm9kQmF0Y2hlcyA9IE1hdGgubWF4KDEsIE1hdGgubWluKDIwLCBOdW1iZXIoZWwudmFsdWUpIHx8IDEpKTtcbiAgICAgIGJyZWFrO1xuICAgIGNhc2UgJ3Byb2RRdWFsaXR5JzpcbiAgICAgIGRyYWZ0LnByb2RRdWFsaXR5ID0gTnVtYmVyKGVsLnZhbHVlKSB8fCAwO1xuICAgICAgYnJlYWs7XG4gICAgY2FzZSAncmV0YWlsSXRlbUtleSc6IHtcbiAgICAgIGRyYWZ0LnJldGFpbEl0ZW1LZXkgPSBlbC52YWx1ZTtcbiAgICAgIGNvbnN0IFtpdGVtSWQsIHFTdHJdID0gZWwudmFsdWUuc3BsaXQoJzonKTtcbiAgICAgIGRyYWZ0LnJldGFpbFByaWNlID0gTWF0aC5yb3VuZChnZXRTcG90UHJpY2Uoc3RhdGUsIGl0ZW1JZCBhcyBSZXNvdXJjZUlkLCBOdW1iZXIocVN0ciB8fCAwKSkgKiAxLjE4ICogMTAwKSAvIDEwMDtcbiAgICAgIGJyZWFrO1xuICAgIH1cbiAgICBjYXNlICdyZXRhaWxRdHknOlxuICAgICAgZHJhZnQucmV0YWlsUXR5ID0gTWF0aC5tYXgoMSwgTnVtYmVyKGVsLnZhbHVlKSB8fCAxKTtcbiAgICAgIGJyZWFrO1xuICAgIGNhc2UgJ3JldGFpbFByaWNlJzpcbiAgICAgIGRyYWZ0LnJldGFpbFByaWNlID0gTWF0aC5tYXgoMC4xLCBOdW1iZXIoZWwudmFsdWUpIHx8IDEpO1xuICAgICAgYnJlYWs7XG4gICAgY2FzZSAnbWFya2V0UXR5JzpcbiAgICAgIGRyYWZ0Lm1hcmtldFF0eSA9IE1hdGgubWF4KDEsIE51bWJlcihlbC52YWx1ZSkgfHwgMSk7XG4gICAgICBicmVhaztcbiAgICBjYXNlICdjb250cmFjdFBhcnRuZXInOlxuICAgICAgZHJhZnQuY29udHJhY3RQYXJ0bmVyID0gZWwudmFsdWU7XG4gICAgICBicmVhaztcbiAgICBjYXNlICdjb250cmFjdERpcmVjdGlvbic6XG4gICAgICBkcmFmdC5jb250cmFjdERpcmVjdGlvbiA9IGVsLnZhbHVlIGFzIENvbnRyYWN0RGlyZWN0aW9uO1xuICAgICAgYnJlYWs7XG4gICAgY2FzZSAnY29udHJhY3RJdGVtJzoge1xuICAgICAgZHJhZnQuY29udHJhY3RJdGVtID0gZWwudmFsdWUgYXMgUmVzb3VyY2VJZDtcbiAgICAgIGRyYWZ0LmNvbnRyYWN0UHJpY2UgPSBNYXRoLnJvdW5kKGdldFNwb3RQcmljZShzdGF0ZSwgZHJhZnQuY29udHJhY3RJdGVtLCBkcmFmdC5jb250cmFjdFF1YWxpdHkpICogMS4wNCAqIDEwMCkgLyAxMDA7XG4gICAgICBicmVhaztcbiAgICB9XG4gICAgY2FzZSAnY29udHJhY3RRdWFsaXR5Jzoge1xuICAgICAgZHJhZnQuY29udHJhY3RRdWFsaXR5ID0gTnVtYmVyKGVsLnZhbHVlKSB8fCAwO1xuICAgICAgZHJhZnQuY29udHJhY3RQcmljZSA9IE1hdGgucm91bmQoZ2V0U3BvdFByaWNlKHN0YXRlLCBkcmFmdC5jb250cmFjdEl0ZW0sIGRyYWZ0LmNvbnRyYWN0UXVhbGl0eSkgKiAxLjA0ICogMTAwKSAvIDEwMDtcbiAgICAgIGJyZWFrO1xuICAgIH1cbiAgICBjYXNlICdjb250cmFjdFF0eSc6XG4gICAgICBkcmFmdC5jb250cmFjdFF0eSA9IE1hdGgubWF4KDEsIE51bWJlcihlbC52YWx1ZSkgfHwgMSk7XG4gICAgICBicmVhaztcbiAgICBjYXNlICdjb250cmFjdFByaWNlJzpcbiAgICAgIGRyYWZ0LmNvbnRyYWN0UHJpY2UgPSBNYXRoLm1heCgwLjA1LCBOdW1iZXIoZWwudmFsdWUpIHx8IDAuMDUpO1xuICAgICAgYnJlYWs7XG4gIH1cbiAgcmVuZGVyQWxsKHRydWUpO1xufSk7XG5cbmRvY3VtZW50LmFkZEV2ZW50TGlzdGVuZXIoJ2lucHV0JywgKGUpID0+IHtcbiAgY29uc3QgZWwgPSBlLnRhcmdldCBhcyBIVE1MSW5wdXRFbGVtZW50IHwgbnVsbDtcbiAgaWYgKCFlbCkgcmV0dXJuO1xuICBjb25zdCBrZXkgPSBlbC5kYXRhc2V0LmRyYWZ0O1xuICBpZiAoZWwudHlwZSA9PT0gJ3JhbmdlJyAmJiBrZXkgPT09ICdyZXRhaWxQcmljZScpIHtcbiAgICBkcmFmdC5yZXRhaWxQcmljZSA9IE1hdGgubWF4KDAuMSwgTnVtYmVyKGVsLnZhbHVlKSB8fCAxKTtcbiAgICByZW5kZXJBbGwodHJ1ZSk7XG4gICAgcmV0dXJuO1xuICB9XG4gIGlmIChrZXkgPT09ICdidWlsZFNlYXJjaCcgfHwga2V5ID09PSAnbWFya2V0U2VhcmNoJyB8fCBrZXkgPT09ICdyZFNlYXJjaCcpIHtcbiAgICBjb25zdCBzZWxTdGFydCA9IGVsLnNlbGVjdGlvblN0YXJ0ID8/IGVsLnZhbHVlLmxlbmd0aDtcbiAgICBkcmFmdFtrZXldID0gZWwudmFsdWU7XG4gICAgcmVuZGVyQWxsKHRydWUpO1xuICAgIGNvbnN0IHJlc3RvcmVkID0gd29ya3NwYWNlRWwucXVlcnlTZWxlY3RvcihgaW5wdXRbZGF0YS1kcmFmdD1cIiR7a2V5fVwiXWApIGFzIEhUTUxJbnB1dEVsZW1lbnQgfCBudWxsO1xuICAgIGlmIChyZXN0b3JlZCkge1xuICAgICAgcmVzdG9yZWQuZm9jdXMoKTtcbiAgICAgIHJlc3RvcmVkLnNldFNlbGVjdGlvblJhbmdlKHNlbFN0YXJ0LCBzZWxTdGFydCk7XG4gICAgfVxuICB9XG59KTtcblxuLy8gS2V5Ym9hcmQgc2hvcnRjdXRzIChTcGFjZSA9IHRvZ2dsZSBwYXVzZSwgMS8yLzMgPSBzcGVlZClcbndpbmRvdy5hZGRFdmVudExpc3RlbmVyKCdrZXlkb3duJywgKGUpID0+IHtcbiAgaWYgKHN0YXRlLnNjcmVlbiAhPT0gJ3BsYXlpbmcnIHx8IGlzVXNlckVkaXRpbmdJbnB1dCgpKSByZXR1cm47XG4gIGlmIChlLmNvZGUgPT09ICdTcGFjZScpIHtcbiAgICBlLnByZXZlbnREZWZhdWx0KCk7XG4gICAgc3RhdGUuc3BlZWQgPSBzdGF0ZS5zcGVlZCA9PT0gMCA/IDEgOiAwO1xuICAgIHVpRGlydHkgPSB0cnVlO1xuICAgIHJlbmRlckFsbCh0cnVlKTtcbiAgfSBlbHNlIGlmIChlLmtleSA9PT0gJzEnKSB7XG4gICAgc3RhdGUuc3BlZWQgPSAxO1xuICAgIHJlbmRlckFsbCh0cnVlKTtcbiAgfSBlbHNlIGlmIChlLmtleSA9PT0gJzInKSB7XG4gICAgc3RhdGUuc3BlZWQgPSAyO1xuICAgIHJlbmRlckFsbCh0cnVlKTtcbiAgfSBlbHNlIGlmIChlLmtleSA9PT0gJzMnKSB7XG4gICAgc3RhdGUuc3BlZWQgPSA0O1xuICAgIHJlbmRlckFsbCh0cnVlKTtcbiAgfVxufSk7XG5cbi8vIC0tLS0tLS0tLS0gTWFpbiBMb29wICYgQm9vdHN0cmFwIC0tLS0tLS0tLS1cblxuYXN5bmMgZnVuY3Rpb24gYm9vdCgpOiBQcm9taXNlPHZvaWQ+IHtcbiAgc3RhcnRCYWNrZ3JvdW5kQ2FudmFzKGJnQ2FudmFzKTtcbiAgcHJlbG9hZENhbXB1c0Fzc2V0cygpO1xuICB2b2lkIGluaXRBdWRpb0Fzc2V0cygpO1xuXG4gIGNvbnN0IHNhdmVkID0gYXdhaXQgbG9hZFN0YXRlPEdhbWVTdGF0ZSB8IG51bGw+KFNBVkVfS0VZLCBudWxsKTtcbiAgaWYgKHNhdmVkICYmIHNhdmVkLnNjaGVtYVZlcnNpb24gPT09IDEgJiYgTnVtYmVyLmlzRmluaXRlKHNhdmVkLmNhc2gpKSB7XG4gICAgc3RhdGUgPSBoeWRyYXRlU3RhdGUoc2F2ZWQpO1xuICAgIGhhc1NhdmVkUnVuID0gdHJ1ZTtcbiAgICBidG5Db250aW51ZS5zdHlsZS5kaXNwbGF5ID0gJ2lubGluZS1mbGV4JztcbiAgfVxuXG4gIHJlZ2lzdGVyQXV0b1NhdmUoKCkgPT4gKHN0YXRlLnNjcmVlbiA9PT0gJ3BsYXlpbmcnID8gc3RhdGUgOiBudWxsKSwge1xuICAgIGludGVydmFsTXM6IDEyMDAwLFxuICAgIGtleTogU0FWRV9LRVksXG4gIH0pO1xuXG4gIHN5bmNXaW5kb3dHYW1lKCk7XG5cbiAgbGV0IGxhc3RUcyA9IHBlcmZvcm1hbmNlLm5vdygpO1xuICBjb25zdCBsb29wID0gKG5vdzogbnVtYmVyKSA9PiB7XG4gICAgY29uc3QgZHQgPSBNYXRoLm1pbigwLjEsIE1hdGgubWF4KDAsIChub3cgLSBsYXN0VHMpIC8gMTAwMCkpO1xuICAgIGxhc3RUcyA9IG5vdztcblxuICAgIGlmIChzdGF0ZS5zY3JlZW4gPT09ICdwbGF5aW5nJykge1xuICAgICAgc3RlcFNpbXVsYXRpb24oc3RhdGUsIGR0LCBzaW1DYWxsYmFja3MpO1xuICAgIH1cblxuICAgIC8vIEV4cGlyZSB0b2FzdHNcbiAgICBpZiAodG9hc3RzLmxlbmd0aCA+IDApIHtcbiAgICAgIGxldCBjaGFuZ2VkID0gZmFsc2U7XG4gICAgICBmb3IgKGNvbnN0IHQgb2YgdG9hc3RzKSB7XG4gICAgICAgIHQudHRsIC09IGR0O1xuICAgICAgICBpZiAodC50dGwgPD0gMCkgY2hhbmdlZCA9IHRydWU7XG4gICAgICB9XG4gICAgICBpZiAoY2hhbmdlZCkge1xuICAgICAgICB0b2FzdHMgPSB0b2FzdHMuZmlsdGVyKCh0KSA9PiB0LnR0bCA+IDApO1xuICAgICAgICByZW5kZXJUb2FzdHMoKTtcbiAgICAgIH1cbiAgICB9XG5cbiAgICBpZiAoc3RhdGUuc2NyZWVuID09PSAncGxheWluZycgJiYgKHVpRGlydHkgfHwgbm93IC0gbGFzdFVpUmVuZGVyID49IDQwMCkpIHtcbiAgICAgIGxhc3RVaVJlbmRlciA9IG5vdztcbiAgICAgIHJlbmRlckFsbChmYWxzZSk7XG4gICAgICBzeW5jV2luZG93R2FtZSgpO1xuICAgIH1cblxuICAgIHJlcXVlc3RBbmltYXRpb25GcmFtZShsb29wKTtcbiAgfTtcbiAgcmVxdWVzdEFuaW1hdGlvbkZyYW1lKGxvb3ApO1xufVxuXG52b2lkIGJvb3QoKTtcbiJdLAogICJtYXBwaW5ncyI6ICI7O0FBNERBLE1BQU0sMEJBQTBCO0FBR2hDLE1BQU0sbUJBQW1CLG9CQUFJLFFBQTJCO0FBRXhELFdBQVMsZ0JBQThDO0FBQ3JELFdBQVEsV0FBK0M7QUFBQSxFQUN6RDtBQUVBLFdBQVMsZ0JBQ1AsU0FDQSxJQUNZO0FBQ1osUUFBSSxpQkFBaUIsSUFBSSxPQUFPLEdBQUc7QUFDakMsYUFBTyxRQUFRLE9BQU8sSUFBSSxNQUFNLHdCQUF3QixDQUFDO0FBQUEsSUFDM0Q7QUFDQSxXQUFPLElBQUksUUFBVyxDQUFDLFNBQVMsV0FBVztBQUN6QyxVQUFJLFVBQVU7QUFDZCxZQUFNLFFBQVEsV0FBVyxNQUFNO0FBQzdCLFlBQUksUUFBUztBQUNiLGtCQUFVO0FBQ1YseUJBQWlCLElBQUksT0FBTztBQUM1QixnQkFBUTtBQUFBLFVBQ047QUFBQSxRQUNGO0FBQ0EsZUFBTyxJQUFJLE1BQU0sd0JBQXdCLENBQUM7QUFBQSxNQUM1QyxHQUFHLHVCQUF1QjtBQUUxQixjQUFRLFFBQVEsRUFDYixLQUFLLEVBQUUsRUFDUDtBQUFBLFFBQ0MsQ0FBQyxVQUFVO0FBQ1QsdUJBQWEsS0FBSztBQUNsQixjQUFJLENBQUMsU0FBUztBQUNaLHNCQUFVO0FBQ1Ysb0JBQVEsS0FBSztBQUFBLFVBQ2Y7QUFBQSxRQUNGO0FBQUEsUUFDQSxDQUFDLFFBQVE7QUFDUCx1QkFBYSxLQUFLO0FBQ2xCLGNBQUksQ0FBQyxTQUFTO0FBQ1osc0JBQVU7QUFDVixtQkFBTyxHQUFHO0FBQUEsVUFDWjtBQUFBLFFBQ0Y7QUFBQSxNQUNGO0FBQUEsSUFDSixDQUFDO0FBQUEsRUFDSDtBQUVBLFdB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
