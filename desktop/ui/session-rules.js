export function domainFromInput(input) {
  const value = input.trim();
  try {
    const url = new URL(value.includes("://") ? value : "https://" + value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return "";
    const domain = url.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
    return domain.includes(".") && domain.length <= 253 ? domain : "";
  } catch {
    return "";
  }
}

export function appKey(value) {
  const key = value.trim().toLowerCase().replace(/\.exe$/, "").replace(/[^a-z0-9]/g, "");
  return { vscode: "code", visualstudiocode: "code", microsoftedge: "msedge", edge: "msedge",
    googlechrome: "chrome", fileexplorer: "explorer" }[key] ?? key;
}

const appLabels = {
  code: "VS Code", chrome: "Chrome", msedge: "Edge", explorer: "File Explorer",
  discord: "Discord", spotify: "Spotify", notepad: "Notepad", firefox: "Firefox",
};

export function newDesktopSessionId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function createActivity(invoke, rules, onChange, token) {
  const usage = new Map();
  const warned = new WeakSet();
  let previous = null;
  let editorSite = "";
  let visit = null;
  let timer;
  let armed;
  let stopped = false;

  function addUntil(now) {
    if (!previous) return;
    const elapsed = now - previous.when;
    if (elapsed <= 0 || elapsed > 2500) return;
    const saved = usage.get(previous.id);
    if (saved) saved.ms += elapsed;
    else usage.set(previous.id, { kind: previous.kind, name: previous.name, ms: elapsed });
  }

  function updateVisit() {
    if (!previous || previous.kind !== "site") {
      // An unreadable Chrome/Edge sample can occur while a user types a URL.
      // It does not prove the user left the site.
      if (previous && previous.key !== "chrome" && previous.key !== "msedge") visit = null;
      return;
    }
    const domain = previous.name;
    const rule = rules.find((item) => item.kind === "site"
      && (domain === item.key || domain.endsWith("." + item.key)));
    if (!rule) { visit = null; return; }
    if (visit?.rule === rule) return;

    const current = { rule, warning: "Close " + rule.label + "." };
    visit = current;
    if (!warned.has(rule)) {
      warned.add(rule);
      return;
    }

    void armed.then(async (ready) => {
      if (stopped || visit !== current || previous?.name !== domain || !rules.includes(rule)) return;
      let closed = false;
      if (ready) {
        try { closed = await invoke("close_desktop_site", { token, domain }); }
        catch (error) { console.debug("The tab close could not be verified:", error); }
      }
      if (stopped || visit !== current) return;
      current.warning = closed ? "Close requested for " + rule.label + "." : "Close " + rule.label + " manually.";
      onChange();
    });
  }

  async function sample() {
    const when = performance.now();
    addUntil(when);
    previous = null;
    let result;
    try { result = await invoke("desktop_foreground"); }
    catch (error) { console.debug("Unable to sample app activity:", error); }
    if (stopped) return;
    if (result) {
      const [process, domain] = result;
      editorSite = domain || "";
      const key = appKey(process);
      const name = domain || appLabels[key] || process.replace(/\.exe$/i, "").slice(0, 100);
      const kind = domain ? "site" : "app";
      previous = { id: kind + ":" + name.toLowerCase(), kind, name, when, key };
    } else {
      previous = null;
    }
    updateVisit();
    onChange();
    if (!stopped) timer = window.setTimeout(sample, 900);
  }

  return {
    start() {
      armed = invoke("set_desktop_site_session", { token, active: true }).then(() => true, () => false);
      void sample();
    },
    stop() {
      if (stopped) return;
      stopped = true;
      window.clearTimeout(timer);
      addUntil(performance.now());
      previous = null;
      if (armed) void armed.then(() => invoke("set_desktop_site_session", { token, active: false })).catch(console.error);
    },
    siteWarning() {
      return previous?.kind === "site" && visit
        && (previous.name === visit.rule.key || previous.name.endsWith("." + visit.rule.key))
        && rules.includes(visit.rule) ? visit.warning : null;
    },
    warning() {
      if (!previous) return null;
      const rule = rules.find(({ kind, key }) => kind === "app" && previous.key === key);
      return rule ? "Close " + rule.label + "." : null;
    },
    editorSite() { return editorSite; },
    siteDiagnostic() {
      return previous?.kind === "app" && (previous.key === "chrome" || previous.key === "msedge")
        ? previous.name + ": site unavailable" : "";
    },
    totals() {
      return [...usage.values()].sort((a, b) => b.ms - a.ms)
        .map((item) => ({ ...item, ms: Math.round(item.ms) }));
    },
  };
}

export function encodeRecap(recap) {
  function encode(value) {
    const bytes = new TextEncoder().encode(JSON.stringify(value));
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  const items = [];
  const other = { kind: "other", name: "Other", ms: 0 };
  for (const item of recap.activity) {
    if (items.length < 40 && encode({ ...recap, activity: [...items, item, { ...other, ms: Number.MAX_SAFE_INTEGER }] }).length <= 1600) {
      items.push(item);
    } else {
      other.ms += item.ms;
    }
  }
  return encode({ ...recap, activity: other.ms ? [...items, other] : items });
}

export function connectRuleEditor({ invoke, shape, root, onChange }) {
  const rules = [];
  const add = document.getElementById("focus-rule-add");
  const form = document.getElementById("focus-rule-editor");
  const input = document.getElementById("focus-rule-value");
  const status = document.getElementById("focus-rule-status");
  const list = document.getElementById("focus-rules");
  const apps = document.getElementById("focus-running-apps");
  const quick = document.getElementById("focus-site-quick-add");
  const unavailable = document.getElementById("focus-detected-site");
  let detectedDomain = "";

  const kind = () => form.querySelector('input[name="focus-rule-type"]:checked').value;
  const hasRule = (type, key) => rules.some((rule) => rule.kind === type && rule.key === key);

  function syncQuickAdd() {
    quick.hidden = !detectedDomain || rules.some(({ kind, key }) =>
      kind === "site" && (detectedDomain === key || detectedDomain.endsWith("." + key)));
    const label = "+ Add current site: " + detectedDomain;
    if (quick.textContent !== label) quick.textContent = label;
  }

  function renderRules() {
    list.replaceChildren();
    for (const rule of rules) {
      const item = document.createElement("li");
      const icon = document.createElement("span");
      icon.className = "rule-icon rule-icon-" + rule.kind;
      icon.setAttribute("aria-hidden", "true");
      const text = document.createElement("span");
      text.className = "rule-label";
      text.textContent = rule.label;
      const remove = document.createElement("button");
      remove.className = "close rule-remove";
      remove.type = "button";
      remove.textContent = "\u00d7";
      remove.setAttribute("aria-label", "Remove " + rule.label);
      remove.addEventListener("click", () => {
        rules.splice(rules.indexOf(rule), 1);
        renderRules();
        status.textContent = "Active for this session";
        onChange();
        input.focus();
      });
      item.append(icon, text, remove);
      list.append(item);
    }
    syncQuickAdd();
  }

  function addRule(type, value) {
    const label = type === "site" ? domainFromInput(value) : value.trim();
    const key = type === "site" ? label : appKey(label);
    if (!key) {
      status.textContent = type === "site" ? "Enter a website such as youtube.com." : "Enter an app name.";
      return false;
    }
    if (hasRule(type, key)) {
      status.textContent = "That rule is already on the list.";
      return false;
    }
    rules.push({ kind: type, key, label });
    status.textContent = "Active for this session";
    renderRules();
    onChange();
    return true;
  }

  let resizing = false;
  async function edit(expand) {
    if (resizing) return;
    resizing = true;
    try {
      await invoke("resize_desktop_editor", { expanded: expand, edge: root.dataset.dock ?? "free" });
      form.hidden = !expand;
      if (expand) root.dataset.editor = "open";
      else delete root.dataset.editor;
      add.setAttribute("aria-expanded", String(expand));
      shape.setEditing(expand);
      (expand ? input : add).focus();
    } catch (error) {
      console.error("Could not resize LOCKIN:", error);
    } finally {
      resizing = false;
    }
  }

  add.addEventListener("click", () => void edit(form.hidden));
  document.getElementById("focus-rule-dismiss").addEventListener("click", () => void edit(false));
  form.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      void edit(false);
    }
  });
  form.addEventListener("change", async (event) => {
    if (event.target.name !== "focus-rule-type") return;
    const isApp = kind() === "app";
    input.placeholder = isApp ? "e.g. Discord.exe" : "e.g. youtube.com";
    status.textContent = "Active for this session";
    if (!isApp) {
      input.removeAttribute("list");
      return;
    }
    input.setAttribute("list", "focus-running-apps");
    try {
      const running = await invoke("desktop_running_apps");
      if (kind() !== "app") return;
      apps.replaceChildren(...running.map((process) => {
        const option = document.createElement("option");
        option.value = process;
        option.label = appLabels[appKey(process)] ?? process;
        return option;
      }));
    } catch (error) {
      console.debug("Could not list running apps:", error);
    }
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (addRule(kind(), input.value)) input.value = "";
    input.focus();
  });
  quick.addEventListener("click", () => {
    if (detectedDomain && addRule("site", detectedDomain)) input.focus();
  });

  return {
    rules,
    setDetectedSite(domain, diagnostic = "") {
      if (domain !== detectedDomain) {
        detectedDomain = domain;
        syncQuickAdd();
      }
      unavailable.hidden = Boolean(domain) || !diagnostic;
      if (unavailable.textContent !== diagnostic) unavailable.textContent = diagnostic;
    },
  };
}
