try {
  const theme = localStorage.getItem("fretsight-theme");
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
} catch {
  // Storage can be blocked. The system theme applies.
}
