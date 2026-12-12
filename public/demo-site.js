(async () => {
  const response = await fetch("/api/demo", { method: "POST" });
  if (!response.ok) return;
  const script = document.createElement("script");
  script.src = "/embed.js";
  script.onload = () => {
    document.getElementById("open").onclick = () => window.OpenChat.open();
  };
  document.body.append(script);
})();
