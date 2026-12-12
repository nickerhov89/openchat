(() => {
  const script = document.currentScript;
  if (!script || window.OpenChat) return;
  const origin = new URL(script.src).origin;
  const frame = document.createElement("iframe");
  const widget = new URL("widget.html", script.src);
  widget.searchParams.set("parent", location.origin);
  frame.src = widget.href;
  frame.title = "Чат с командой";
  const align = script.dataset.position === "left" ? "left" : "right";
  Object.assign(frame.style, {
    position: "fixed",
    bottom: "14px",
    [align]: "14px",
    width: "76px",
    height: "76px",
    border: "0",
    background: "transparent",
    zIndex: "2147483000",
    colorScheme: "light",
  });
  const emit = (message) =>
    frame.contentWindow?.postMessage({ openchat: true, ...message }, origin);
  const context = () => {
    const query = new URLSearchParams(location.search);
    let clientId = "";
    try {
      clientId = window.om?.("getClientId") || "";
    } catch {}
    return {
      path: location.pathname,
      source: query.get("utm_source") || "",
      campaign: query.get("utm_campaign") || "",
      clientId,
    };
  };
  let requested = false;
  window.OpenChat = {
    open() {
      requested = true;
      emit({ type: "open" });
    },
    close() {
      requested = false;
      emit({ type: "close" });
    },
    update() {
      emit({ type: "context", meta: context() });
    },
  };
  window.addEventListener("message", (event) => {
    if (
      event.source !== frame.contentWindow ||
      event.origin !== origin ||
      event.data?.openchat !== true
    )
      return;
    const { type } = event.data;
    if (type === "ready") {
      emit({ type: "context", meta: context() });
      if (requested) emit({ type: "open" });
    }
    if (type === "size") {
      const size = event.data.size;
      const dimensions =
        size === "panel"
          ? [
              "min(400px, calc(100vw - 28px))",
              "min(650px, calc(100dvh - 28px))",
            ]
          : size === "invite"
            ? ["min(320px, calc(100vw - 28px))", "155px"]
            : ["76px", "76px"];
      [frame.style.width, frame.style.height] = dimensions;
    }
    if (
      type === "conversion" &&
      script.dataset.metrikaEvents === "true" &&
      ["chat_started", "chat_contact"].includes(event.data.name)
    ) {
      try {
        window.om?.("event", event.data.name);
      } catch {}
    }
  });
  const mount = () => document.body.append(frame);
  if (document.body) mount();
  else document.addEventListener("DOMContentLoaded", mount, { once: true });
})();
