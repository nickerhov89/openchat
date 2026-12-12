import { matchingCampaign } from "./campaign-rules.js";

(() => {
  const $ = (id) => document.getElementById(id);
  const parentOrigin =
    new URLSearchParams(location.search).get("parent") || location.origin;
  const get = (key) => {
    try {
      return JSON.parse(
        sessionStorage.getItem("openchat:" + parentOrigin + ":" + key),
      );
    } catch {
      return null;
    }
  };
  const put = (key, value) => {
    try {
      sessionStorage.setItem(
        "openchat:" + parentOrigin + ":" + key,
        JSON.stringify(value),
      );
    } catch {}
  };
  const makeId = () => crypto.randomUUID().replaceAll("-", "");
  let conversation = get("conversation");
  let visitor = get("visitor") || makeId();
  put("visitor", visitor);
  let cfg,
    inviteTimer,
    opened = false,
    meta = {},
    rendered = "",
    busy = false;
  let offer = null;
  let offered = get("offer");
  let evaluating = false;
  let retryOfferAfter = 0;
  let since = Date.now();
  let receivedSignals = false;
  let signals = { scroll: 0, formActive: false, events: [] };
  const post = (message) =>
    parent.postMessage({ openchat: true, ...message }, parentOrigin);
  const size = (mode) => post({ type: "size", size: mode });
  const select = (node, value) => (node.hidden = !value);

  async function call(path, method = "GET", body, raw = false, headers = {}) {
    const response = await fetch(new URL("api/widget" + path, location.href), {
      method,
      credentials: "same-origin",
      headers: {
        ...(conversation
          ? { Authorization: "Bearer " + conversation.token }
          : {}),
        ...(body
          ? {
              "Content-Type": raw
                ? "application/octet-stream"
                : "application/json",
            }
          : {}),
        ...headers,
      },
      ...(body ? { body: raw ? body : JSON.stringify(body) } : {}),
    });
    if (!response.ok) {
      const problem = await response.json().catch(() => ({}));
      const error = Error(
        problem.error || "Сообщение не отправлено. Попробуйте ещё раз.",
      );
      error.status = response.status;
      throw error;
    }
    return response;
  }

  function open(value, focus = true) {
    opened = value;
    if (value) clearTimeout(inviteTimer);
    select($("panel"), value);
    select($("launcher"), !value);
    select($("invite"), false);
    size(value ? "panel" : "bubble");
    if (value) {
      if (!conversation) restoreWelcome();
      void refresh();
      if (focus) $("compose").elements.message.focus();
    }
  }

  function restoreWelcome() {
    if (!cfg || conversation) return;
    $("history").replaceChildren();
    $("history").append(
      renderMessage({
        kind: "bot",
        author: cfg.botName,
        avatar: cfg.botAvatar,
        body: offer?.prompt || (cfg.online ? cfg.greeting : cfg.offline),
      }),
    );
    select($("contact-toggle"), true);
    select($("contact").elements.question, true);
    $("quick").replaceChildren(
      ...(offer ? [offer.button] : cfg.quick).map((label) => {
        const button = document.createElement("button");
        button.textContent = label;
        button.onclick = () => void send(label, Boolean(offer));
        return button;
      }),
    );
  }

  function showInvite() {
    if (
      !cfg ||
      cfg.campaigns?.length ||
      conversation ||
      opened ||
      get("invited") ||
      !cfg.invite ||
      !cfg.inviteDelay ||
      (cfg.invitePath && !meta.path?.startsWith(cfg.invitePath))
    )
      return;
    clearTimeout(inviteTimer);
    inviteTimer = setTimeout(() => {
      if (opened || conversation || cfg.campaigns?.length) return;
      put("invited", true);
      $("invite-action").textContent = cfg.invite;
      select($("invite"), true);
      size("invite");
    }, cfg.inviteDelay * 1000);
  }

  async function evaluateOffer() {
    if (
      !cfg?.campaigns?.length ||
      !receivedSignals ||
      !meta.path ||
      conversation ||
      opened ||
      busy ||
      offered ||
      get("invited") ||
      signals.formActive ||
      document.hidden ||
      evaluating ||
      Date.now() < retryOfferAfter
    )
      return;
    const snapshot = { ...signals, seconds: (Date.now() - since) / 1000 };
    const rule = matchingCampaign(cfg.campaigns, {
      ...snapshot,
      path: meta.path,
      source: meta.source,
      utm: meta.campaign,
      online: cfg.online,
    });
    if (!rule) return;
    evaluating = true;
    try {
      const response = await (
        await call("/offer", "POST", {
          visit: visitor,
          meta,
          rule: rule.id,
          signals: snapshot,
        })
      ).json();
      if (!response) {
        retryOfferAfter = Date.now() + 30000;
        return;
      }
      offered = response.id;
      put("offer", offered);
      if (
        !response.visible ||
        opened ||
        conversation ||
        signals.formActive ||
        document.hidden
      )
        return;
      offer = rule;
      if (rule.display === "open") {
        open(true, false);
      } else {
        $("invite-action").textContent = rule.prompt;
        select($("invite"), true);
        size("invite");
      }
    } catch {
      retryOfferAfter = Date.now() + 30000;
    } finally {
      evaluating = false;
    }
  }

  async function saveFile(file) {
    if (!file || !conversation) return;
    if (file.size > 3 * 1024 * 1024)
      throw Error("Максимальный размер файла — 3 МБ");
    await call("/threads/" + conversation.id + "/files", "POST", file, true, {
      "X-File-Name": encodeURIComponent(file.name),
    });
    await refresh();
  }

  async function download(message) {
    try {
      const response = await call(
        "/threads/" + conversation.id + "/files/" + message.file_id,
      );
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = message.body.replace(/^Файл: /, "");
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      $("error").textContent = error.message;
    }
  }

  function renderMessage(message) {
    const el = document.createElement("article");
    el.className = "message " + message.kind;
    if (message.kind !== "visitor") {
      const name = document.createElement("small");
      name.className = "message-person";
      const initials = document.createElement("span");
      initials.className = "person-avatar";
      initials.textContent = (message.author || "Бот")
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part[0])
        .join("")
        .toUpperCase();
      if (message.avatar) {
        const image = document.createElement("img");
        image.alt = "";
        image.onload = () => initials.replaceChildren(image);
        image.src = message.avatar;
      }
      name.append(initials, message.author || "Бот");
      el.append(name);
    }
    const body = document.createElement(message.file_id ? "button" : "span");
    body.textContent = message.body;
    if (message.file_id) body.onclick = () => void download(message);
    el.append(body);
    if (message.bookingUrl) {
      const link = document.createElement("a");
      link.className = "booking-link";
      link.href = message.bookingUrl;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "Выбрать время";
      el.append(link);
    }
    return el;
  }

  function render(data) {
    const signature = JSON.stringify(data);
    if (signature === rendered) return;
    const history = $("history");
    const atBottom =
      history.scrollHeight - history.scrollTop - history.clientHeight < 80;
    const hadMessages = Boolean(rendered);
    rendered = signature;
    history.replaceChildren(...data.messages.map(renderMessage));
    if (atBottom || !hadMessages) history.scrollTop = history.scrollHeight;
    $("quick").replaceChildren(
      ...(data.options || []).map((label) => {
        const button = document.createElement("button");
        button.textContent = label;
        button.onclick = () => void send(label);
        return button;
      }),
    );
    select($("attach"), Boolean(cfg?.attachments));
    select($("contact-toggle"), !data.contact);
    select($("contact").elements.question, false);
    if (data.contact) select($("contact"), false);
    const rating = $("rating");
    rating.replaceChildren();
    select(rating, data.status === "closed");
    if (data.status === "closed") {
      const label = document.createElement("small");
      label.textContent = data.rating
        ? "Спасибо за оценку!"
        : "Как вам помогли?";
      rating.append(label);
      if (!data.rating)
        for (let n = 1; n <= 5; n++) {
          const star = document.createElement("button");
          star.textContent = String(n);
          star.setAttribute("aria-label", "Оценить на " + n);
          star.onclick = async () => {
            try {
              await call("/threads/" + conversation.id + "/rating", "POST", {
                rating: n,
              });
              await refresh();
            } catch (error) {
              $("error").textContent = error.message;
            }
          };
          rating.append(star);
        }
    }
  }

  async function refresh() {
    if (!conversation || !opened) return;
    try {
      render(await (await call("/threads/" + conversation.id)).json());
    } catch (error) {
      if (error.status === 404) {
        conversation = null;
        put("conversation", null);
        rendered = "";
        select($("attach"), false);
        select($("contact"), false);
        select($("contact-toggle"), false);
        restoreWelcome();
      }
    }
  }

  let messageDraft, key;
  let pendingConversation = get("pending");
  async function send(message, acceptOffer = false) {
    if (busy || !message.trim()) return;
    busy = true;
    $("error").textContent = "";
    try {
      if (message !== messageDraft) {
        messageDraft = message;
        key = makeId();
      }
      if (!conversation) {
        pendingConversation ||= { conversationId: makeId(), token: makeId() };
        put("pending", pendingConversation);
        const response = await call("/threads", "POST", {
          text: message,
          meta,
          requestId: key,
          visit: visitor,
          offerId: offered,
          acceptOffer,
          ...pendingConversation,
        });
        conversation = await response.json();
        put("conversation", conversation);
        put("pending", null);
        pendingConversation = null;
        post({ type: "conversion", name: "chat_started" });
      } else
        await call("/threads/" + conversation.id + "/messages", "POST", {
          text: message,
          requestId: key,
        });
      messageDraft = null;
      $("compose").reset();
      await refresh();
    } catch (error) {
      $("error").textContent = error.message;
    } finally {
      busy = false;
    }
  }

  async function loadConfig() {
    try {
      cfg = await (await call("/config")).json();
      if (!cfg.origins.includes(parentOrigin) && parent !== window) return;
      $("title").textContent = cfg.title;
      $("availability").textContent = cfg.online
        ? "На связи"
        : "Ответим, когда освободимся";
      document.documentElement.style.setProperty("--accent", cfg.color);
      post({ type: "ready" });
      if (opened) restoreWelcome();
    } catch (error) {
      $("error").textContent = error.message;
    }
  }

  window.addEventListener("message", (event) => {
    if (
      event.source !== parent ||
      event.origin !== parentOrigin ||
      event.data?.openchat !== true ||
      !cfg?.origins.includes(parentOrigin)
    )
      return;
    if (event.data.type === "open") open(true);
    if (event.data.type === "close") open(false);
    if (event.data.type === "context") {
      if (meta.path !== event.data.meta?.path) since = Date.now();
      meta = event.data.meta || {};
      showInvite();
      void evaluateOffer();
      void call("/presence", "POST", { visitor, meta }).catch(() => {});
    }
    if (event.data.type === "signals") {
      const { scroll, formActive, events } = event.data;
      signals = {
        scroll,
        formActive,
        events: Array.isArray(events) ? events : [],
      };
      receivedSignals = true;
      void evaluateOffer();
    }
  });

  $("launcher").onclick = () => open(true);
  function dismiss() {
    offer = null;
    open(false);
  }
  $("dismiss").onclick = dismiss;
  $("invite-dismiss").onclick = dismiss;
  $("invite-action").onclick = () => open(true);
  $("compose").onsubmit = (event) => {
    event.preventDefault();
    void send(event.currentTarget.elements.message.value);
  };
  $("compose").elements.message.onkeydown = (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      event.currentTarget.form.requestSubmit();
    }
  };
  $("attach").querySelector("input").onchange = (e) =>
    void saveFile(e.target.files?.[0]).catch((error) => {
      $("error").textContent = error.message;
    });
  $("contact-toggle").onclick = () => select($("contact"), $("contact").hidden);
  $("contact").onsubmit = async (event) => {
    event.preventDefault();
    try {
      const { question, ...contact } = Object.fromEntries(
        new FormData(event.currentTarget),
      );
      if (!conversation)
        await send(question?.trim() || "Хочу получить ответ менеджера.");
      if (!conversation) return;
      await call("/threads/" + conversation.id + "/contact", "POST", contact);
      post({ type: "conversion", name: "chat_contact" });
      await refresh();
    } catch (error) {
      $("error").textContent = error.message;
    }
  };
  void loadConfig();
  setInterval(refresh, 1800);
  setInterval(evaluateOffer, 1000);
  setInterval(() => {
    if (cfg && meta.path)
      void call("/presence", "POST", { visitor, meta }).catch(() => {});
  }, 30000);
  setInterval(loadConfig, 30000);
})();
