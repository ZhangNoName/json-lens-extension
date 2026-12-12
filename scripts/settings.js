import { getInitialLanguage, translate } from "./i18n.js";
import { bindPageDetection } from "./page-detection.js";

export const settings = {
  language: getInitialLanguage(localStorage.getItem("jsonLensLanguage"), navigator.language),
  indent: localStorage.getItem("jsonLensIndent") === "4" ? 4 : 2,
  fontSize: Number(localStorage.getItem("jsonLensFontSize")) || 13,
  theme: localStorage.getItem("jsonLensTheme") || "system",
  sourceVisible: localStorage.getItem("jsonLensSourceVisible") !== "false",
  syncScroll: localStorage.getItem("jsonLensSyncScroll") === "true"
};

export function t(key, values) {
  return translate(settings.language, key, values);
}

export function applyLanguage(ui) {
  const mod = /Mac/.test(navigator.platform) ? "⌘" : "Ctrl";
  document.documentElement.lang = settings.language === "zh" ? "zh-CN" : "en";
  document.querySelectorAll("[data-i18n]").forEach(el => el.textContent = t(el.dataset.i18n));
  document.querySelectorAll("[data-title]").forEach(el => {
    el.title = t(el.dataset.title);
    el.setAttribute("aria-label", el.title);
  });
  ui.searchInput.placeholder = t("search");
  ui.shortcutHint.textContent = t("shortcuts", { mod });
  ui.formatButton.title = mod + " + Enter";
  ui.saveButton.title = mod + " + S";
  ui.toggleSourceButton.textContent = t(settings.sourceVisible ? "hideSource" : "showSource");
}

export function bindSettings(ui, onChange, onError) {
  const dark = matchMedia("(prefers-color-scheme: dark)");
  function applyAppearance() {
    const useDark = settings.theme === "dark" || (settings.theme === "system" && dark.matches);
    document.documentElement.dataset.theme = useDark ? "dark" : "light";
    document.documentElement.style.setProperty("--code-size", settings.fontSize + "px");
  }
  dark.addEventListener("change", applyAppearance);

  function change(name, value) {
    settings[name] = value;
    localStorage.setItem("jsonLens" + name[0].toUpperCase() + name.slice(1), String(value));
    if (name === "theme" || name === "fontSize") applyAppearance();
    if (name === "language" || name === "sourceVisible") applyLanguage(ui);
    onChange(name);
  }
  for (const key of ["language", "indent", "fontSize", "theme"]) {
    const control = ui[key + "Select"];
    control.value = String(settings[key]);
    control.addEventListener("change", () => {
      change(key, typeof settings[key] === "number" ? Number(control.value) : control.value);
    });
  }
  ui.syncScrollCheckbox.checked = settings.syncScroll;
  ui.syncScrollCheckbox.addEventListener("change", () => change("syncScroll", ui.syncScrollCheckbox.checked));
  ui.toggleSourceButton.addEventListener("click", () => change("sourceVisible", !settings.sourceVisible));
  bindPageDetection({
    checkbox: ui.detectPages, label: ui.detectLabel, note: ui.detectNote,
    onError: () => onError("detectFailed")
  });
  applyAppearance();
  applyLanguage(ui);
}
