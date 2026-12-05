/* Occhietto "mostra/nascondi password" su tutti i campi password (anche quelli creati dopo). */
(function () {
  const EYE = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.9 17.9A10.6 10.6 0 0 1 12 19C5.6 19 2 12 2 12a18.5 18.5 0 0 1 5.1-5.9"/><path d="M9.9 4.2A9.8 9.8 0 0 1 12 4c6.4 0 10 8 10 8a18.6 18.6 0 0 1-2.2 3.2"/><path d="M14.1 14.1a3 3 0 1 1-4.2-4.2"/><path d="M2 2l20 20"/></svg>';
  const style = document.createElement("style");
  style.textContent = ".pw-wrap{position:relative;display:block}.pw-wrap>input{width:100%;box-sizing:border-box;padding-right:44px!important}" +
    ".pw-eye{position:absolute;right:6px;top:50%;transform:translateY(-50%);width:36px;height:36px;padding:0;border:0;border-radius:50%;background:transparent;color:#5b6670;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}" +
    ".pw-eye:hover,.pw-eye:focus-visible{background:rgba(0,0,0,.07);color:#1d252c;outline:none}.pw-eye:focus-visible{box-shadow:0 0 0 2px #2f7fb8}";
  document.head.appendChild(style);

  function enhance(input) {
    if (input.dataset.pwEye || input.closest(".pw-wrap")) return;
    input.dataset.pwEye = "1";
    const wrap = document.createElement("span");
    wrap.className = "pw-wrap";
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pw-eye";
    const paint = () => {
      const shown = input.type === "text";
      btn.innerHTML = shown ? EYE_OFF : EYE;
      btn.setAttribute("aria-label", shown ? "Nascondi password" : "Mostra password");
      btn.setAttribute("aria-pressed", shown ? "true" : "false");
    };
    btn.addEventListener("click", e => {
      e.preventDefault();
      input.type = input.type === "password" ? "text" : "password";
      paint();
      input.focus({ preventScroll: true });
    });
    /* Se il campo torna a "password" da altro codice (es. cambio schermata), riallinea l'icona. */
    new MutationObserver(paint).observe(input, { attributes: true, attributeFilter: ["type"] });
    paint();
    wrap.appendChild(btn);
  }
  const scan = root => (root || document).querySelectorAll("input[type=password]").forEach(enhance);
  const start = () => {
    scan();
    new MutationObserver(() => scan()).observe(document.body, { childList: true, subtree: true });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
