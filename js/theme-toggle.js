/* Adaptive appearance: follows OS preference until the learner chooses manually. */
(() => {
  const storageKey = "skillTracker.appearance";
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const saved = (() => { try { return localStorage.getItem(storageKey); } catch { return null; } })();
  const apply = (mode) => {
    const resolved = mode === "system" ? (media.matches ? "dark" : "light") : mode;
    document.documentElement.dataset.theme = resolved;
    const button = document.getElementById("arena-theme-toggle");
    if (button) {
      const icon = button.querySelector(".arena-theme-icon");
      const label = button.querySelector(".arena-theme-label");
      const next = resolved === "dark" ? "light" : "dark";
      if (icon) icon.textContent = resolved === "dark" ? "☼" : "☾";
      if (label) label.textContent = resolved === "dark" ? "Light arena" : "Dark arena";
      button.setAttribute("aria-label", "Switch to " + next + " appearance");
      button.dataset.mode = next;
    }
  };
  let mode = saved === "dark" || saved === "light" ? saved : "system";
  apply(mode);
  const mount = () => {
    if (document.getElementById("arena-theme-toggle")) return;
    const button = document.createElement("button");
    button.id = "arena-theme-toggle";
    button.type = "button";
    button.innerHTML = '<span class="arena-theme-icon" aria-hidden="true">☾</span><span class="arena-theme-label">Dark arena</span>';
    button.addEventListener("click", () => {
      const current = document.documentElement.dataset.theme || "light";
      mode = current === "dark" ? "light" : "dark";
      try { localStorage.setItem(storageKey, mode); } catch {}
      apply(mode);
    });
    document.body.append(button);
    apply(mode);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount, { once: true });
  else mount();
  media.addEventListener?.("change", () => { if (mode === "system") apply("system"); });
})();
