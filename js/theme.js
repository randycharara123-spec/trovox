(function () {
  const key = "trovox-theme";
  let theme = "light";

  function apply(value) {
    theme = value === "dark" ? "dark" : "light";
    document.documentElement.dataset.theme = theme;
    const button = document.getElementById("themeToggle");
    const label = document.getElementById("themeLabel");
    if (!button || !label) return;
    const next = theme === "dark" ? "Light Mode" : "Dark Mode";
    button.setAttribute("aria-pressed", String(theme === "dark"));
    label.setAttribute("data-i18n", next);
    label.textContent = typeof uiTranslate === "function" ? uiTranslate(next) : next;
  }

  try {
    theme = localStorage.getItem(key) === "dark" ? "dark" : "light";
  } catch (error) {
    console.error("Could not load theme preference.", error);
  }
  apply(theme);

  document.addEventListener("DOMContentLoaded", () => {
    apply(theme);
    document.getElementById("themeToggle")?.addEventListener("click", () => {
      apply(theme === "dark" ? "light" : "dark");
      try {
        localStorage.setItem(key, theme);
      } catch (error) {
        console.error("Could not save theme preference.", error);
        if (typeof toast === "function") toast("Could not save theme preference.", "error");
      }
    });
  });
  window.addEventListener("storage", (event) => {
    if (event.key === key || event.key === null) apply(event.newValue);
  });
})();
