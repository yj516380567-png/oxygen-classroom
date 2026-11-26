import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";
import "./motion.css";
import "./apple-studio.css";

// Synchronously initialize theme & reduced-motion before first React paint (CSP-safe)
(() => {
  const savedTheme = localStorage.getItem("miya-theme");
  const isDark = savedTheme
    ? savedTheme === "dark"
    : window.matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme = isDark ? "dark" : "light";
  const reduced =
    localStorage.getItem("miya-reduced-motion") === "true" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.documentElement.dataset.reducedMotion = reduced ? "true" : "false";
})();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
