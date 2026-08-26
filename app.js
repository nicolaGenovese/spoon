/**
 * @file app.js
 * @description Compatibility loader for the modular application entry point.
 */
(function loadModularApp() {
  const script = document.createElement("script");
  script.type = "module";
  script.src = "js/main.js";
  document.currentScript.after(script);
})();
