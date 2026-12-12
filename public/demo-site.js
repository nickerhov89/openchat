(async () => {
  const response = await fetch(new URL("api/demo", location.href), {
    method: "POST",
  });
  if (!response.ok) return;
  const script = document.createElement("script");
  script.src = new URL("embed.js", location.href).href;
  script.onload = () => {
    document.getElementById("open").onclick = () => window.OpenChat.open();
  };
  document.body.append(script);
})();
