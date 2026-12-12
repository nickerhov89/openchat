import { createHmac, randomInt } from "node:crypto";
import {
  insertMessage,
  sameSecret,
  settings,
  text,
  transaction,
} from "./store.js";

const outcomes = ["qualified", "meeting", "won", "lost"];
const stageMap = (value) =>
  Object.fromEntries(
    Object.entries(JSON.parse(value || "{}")).filter(
      ([id, stage]) => /^\d+$/.test(id) && outcomes.includes(stage),
    ),
  );
function serviceUrl(value) {
  if (!value) return "";
  const url = new URL(value);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["127.0.0.1", "localhost"].includes(url.hostname)
      ))
  )
    throw Error(
      "URL интеграции должен быть HTTPS, HTTP доступен только на localhost",
    );
  return url.href.replace(/\/$/, "");
}

export function integrations(db, env, { demo, fetcher = fetch } = {}) {
  const crm = demo ? "" : serviceUrl(env.OPENCRM_URL);
  const metrika = demo ? "" : serviceUrl(env.OPENMETRIKA_URL);
  const eventsUrl = demo ? "" : serviceUrl(env.OPENCHAT_EVENTS_URL);
  const eventKey = env.OPENCHAT_EVENTS_SECRET;
  const pipeline = Number(env.OPENCRM_PIPELINE);
  const hasCrm = Boolean(
    crm && env.OPENCRM_KEY && Number.isSafeInteger(pipeline) && pipeline > 0,
  );
  const hasMetrika = Boolean(
    metrika &&
    env.OPENMETRIKA_KEY &&
    /^[\w-]+$/.test(env.OPENMETRIKA_SITE || ""),
  );
  const telegramChat = /^-?\d+$/.test(env.TELEGRAM_OPERATOR_CHAT || "")
    ? env.TELEGRAM_OPERATOR_CHAT
    : "";
  const telegram =
    !demo &&
    /^[\w-]{20,128}$/.test(env.TELEGRAM_WEBHOOK_SECRET || "") &&
    /^\d+:[\w-]+$/.test(env.TELEGRAM_BOT_TOKEN || "");
  const allowedOperators = new Set(
    (env.TELEGRAM_OPERATOR_IDS || telegramChat)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
  const tgCustomers = telegram && env.TELEGRAM_CUSTOMERS === "1";
  const vk =
    !demo &&
    /^\d+$/.test(env.VK_GROUP_ID || "") &&
    Boolean(env.VK_GROUP_TOKEN) &&
    /^[\w-]{16,128}$/.test(env.VK_CALLBACK_SECRET || "") &&
    /^[\w-]{1,120}$/.test(env.VK_CALLBACK_CONFIRMATION || "");
  const crmHook = hasCrm && Boolean(env.OPENCRM_WEBHOOK_SECRET);
  const stages = crmHook ? stageMap(env.OPENCRM_STAGE_MAP) : {};
  const capabilities = {
    crm: hasCrm,
    metrika: hasMetrika,
    telegram: Boolean(telegram && telegramChat),
    telegramCustomers: tgCustomers,
    vk: Boolean(vk),
    crmOutcomes: crmHook,
    events: Boolean(eventsUrl && /^[\w-]{24,128}$/.test(eventKey || "")),
  };
  let job;
  let stopped = false;
  const threadById = (id) =>
    db.prepare("SELECT * FROM threads WHERE id=?").get(id);

  function enqueue(thread, kind, id, payload) {
    db.prepare(
      "INSERT OR IGNORE INTO outbox(id,thread,kind,payload,next) VALUES (?,?,?,?,?)",
    ).run(id, thread, kind, JSON.stringify(payload), Date.now());
  }
  function event(thread, type, key) {
    if (!capabilities.events) return;
    const id = "openchat:" + type + ":" + key;
    enqueue(thread.id, "event", id, {
      id,
      type,
      at: new Date().toISOString(),
      conversation: thread.id,
      channel: thread.channel,
    });
  }

  function alert(thread, messageId, body) {
    if (!capabilities.telegram) return;
    const preview =
      env.TELEGRAM_INCLUDE_TEXT === "1" ? "\n\n" + text(body, 1800) : "";
    enqueue(thread, "telegram-notify", "tg-notify:" + messageId, {
      chat_id: telegramChat,
      text: "Новое сообщение в OpenChat" + preview,
      link_preview_options: { is_disabled: true },
      protect_content: true,
      ...(env.PUBLIC_ORIGIN
        ? {
            reply_markup: {
              inline_keyboard: [
                [
                  {
                    text: "Открыть диалог",
                    url:
                      env.PUBLIC_ORIGIN.replace(/\/$/, "") + "/?chat=" + thread,
                  },
                ],
              ],
            },
          }
        : {}),
    });
  }

  function replyToCustomer(thread, messageId, body) {
    if (tgCustomers && thread.channel === "telegram")
      enqueue(thread.id, "telegram-reply", "tg-reply:" + messageId, {
        chat_id: thread.remote_id,
        text: body,
        link_preview_options: { is_disabled: true },
      });
    if (vk && thread.channel === "vk")
      enqueue(thread.id, "vk-reply", "vk-reply:" + messageId, {
        peer_id: thread.remote_id,
        message: body,
        random_id: randomInt(1, 2147483647),
      });
  }

  function lead(thread) {
    if (thread.crm_id) return;
    if (demo) {
      db.prepare("UPDATE threads SET crm_id=? WHERE id=?").run(
        "DEMO-" + thread.id.slice(0, 5).toUpperCase(),
        thread.id,
      );
      return;
    }
    if (!hasCrm)
      throw Object.assign(Error("Подключите OpenCRM в настройках сервера"), {
        status: 409,
      });
    if (!thread.contact && !thread.name)
      throw Object.assign(Error("Сначала сохраните контакт или имя клиента"), {
        status: 400,
      });
    const messages = db
      .prepare(
        "SELECT kind,body FROM messages WHERE thread=? AND kind<>'note' ORDER BY id DESC LIMIT 30",
      )
      .all(thread.id)
      .reverse();
    const details = messages
      .map(
        (entry) =>
          (entry.kind === "visitor"
            ? "Клиент"
            : entry.kind === "bot"
              ? "Бот"
              : "Оператор") +
          ": " +
          entry.body,
      )
      .join("\n");
    const isEmail =
      thread.contact.includes("@") && !thread.contact.startsWith("@");
    const isPhone = /^\+?[\d()\- ]{7,32}$/.test(thread.contact);
    enqueue(thread.id, "crm", "crm:" + thread.id, {
      pipeline_id: pipeline,
      title: text(thread.topic, 120) || "Входящий диалог OpenChat",
      contact_name: thread.name || (!isPhone && !isEmail ? thread.contact : ""),
      ...(isEmail ? { email: thread.contact } : {}),
      ...(isPhone ? { phone: thread.contact } : {}),
      source: text(
        ["OpenChat", thread.source, thread.campaign]
          .filter(Boolean)
          .join(" · "),
        255,
      ),
      message: text(
        "OpenChat: " +
          thread.id +
          "\nСтраница: " +
          thread.path +
          "\n\n" +
          JSON.parse(thread.qualifiers)
            .map((entry) => entry.question + " " + entry.answer)
            .join("\n") +
          "\n\n" +
          details,
        10000,
      ),
    });
  }

  function metric(thread, stage, eventId, ts) {
    if (!hasMetrika) return;
    // OpenMetrika receives only an analytics identifier and business stage, never the transcript.
    enqueue(thread.id, "metrika", "metrika:" + eventId, {
      events: [
        {
          event_id: eventId,
          lead_id: "openchat-" + thread.id,
          stage,
          ts,
          ...(thread.client_id ? { visitor: thread.client_id } : {}),
        },
      ],
    });
  }

  async function request(
    url,
    { method = "POST", body, key, id, signature } = {},
  ) {
    let response;
    try {
      response = await fetcher(url, {
        method,
        signal: AbortSignal.timeout(12000),
        redirect: "error",
        headers: {
          ...(body
            ? {
                "Content-Type":
                  body instanceof URLSearchParams
                    ? "application/x-www-form-urlencoded"
                    : "application/json",
              }
            : {}),
          ...(key ? { Authorization: "Bearer " + key } : {}),
          ...(id ? { "Idempotency-Key": id } : {}),
          ...(signature ? { "X-OpenChat-Signature": signature } : {}),
        },
        ...(body
          ? {
              body:
                body instanceof URLSearchParams ? body : JSON.stringify(body),
            }
          : {}),
      });
    } catch {
      throw Error("Сервис недоступен");
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw Object.assign(Error("Внешний сервис: HTTP " + response.status), {
        providerStatus: response.status,
      });
    }
    if (signature) {
      await response.body?.cancel();
      return;
    }
    return response.json().catch(() => {
      throw Error("Некорректный ответ внешнего сервиса");
    });
  }

  async function process(item) {
    const body = JSON.parse(item.payload);
    if (item.kind === "crm") {
      if (!hasCrm) throw Error("Подключение OpenCRM отключено");
      const result = await request(crm + "/api/v1/leads", {
        body,
        key: env.OPENCRM_KEY,
        id: "openchat-" + item.thread,
      });
      if (!Number.isSafeInteger(result.id) || result.id < 1)
        throw Error("OpenCRM не вернул номер заявки");
      transaction(db, () => {
        db.prepare("UPDATE threads SET crm_id=? WHERE id=?").run(
          String(result.id),
          item.thread,
        );
        const thread = threadById(item.thread);
        if (thread)
          metric(
            thread,
            "lead",
            "openchat-" + thread.id + "-lead",
            thread.created,
          );
        db.prepare("UPDATE outbox SET status='sent' WHERE id=?").run(item.id);
      });
      return;
    }
    if (item.kind === "event") {
      if (!capabilities.events) throw Error("Вебхук событий отключён");
      const signature =
        "sha256=" +
        createHmac("sha256", eventKey).update(item.payload).digest("hex");
      await request(eventsUrl, { body, id: item.id, signature });
    } else if (item.kind === "metrika") {
      if (!hasMetrika) throw Error("Подключение OpenMetrika отключено");
      await request(
        metrika + "/api/sites/" + env.OPENMETRIKA_SITE + "/business/import",
        { body, key: env.OPENMETRIKA_KEY },
      );
    } else if (item.kind === "vk-reply") {
      if (!vk) throw Error("Подключение ВКонтакте отключено");
      const result = await request("https://api.vk.com/method/messages.send", {
        body: new URLSearchParams({
          ...body,
          access_token: env.VK_GROUP_TOKEN,
          v: "5.199",
        }),
      });
      if (!Number.isSafeInteger(result.response) || result.response < 1)
        throw Object.assign(Error("ВКонтакте не подтвердил отправку"), {
          providerStatus: [6, 9, 29].includes(result.error?.error_code)
            ? 429
            : 400,
        });
    } else {
      if (!telegram) throw Error("Подключение Telegram отключено");
      const result = await request(
        "https://api.telegram.org/bot" +
          env.TELEGRAM_BOT_TOKEN +
          "/sendMessage",
        { body },
      );
      if (!result.ok || !Number.isSafeInteger(result.result?.message_id))
        throw Error("Telegram не подтвердил отправку");
      if (item.kind === "telegram-notify")
        db.prepare("INSERT OR IGNORE INTO telegram_links VALUES (?,?,?)").run(
          String(body.chat_id),
          String(result.result.message_id),
          item.thread,
        );
    }
    db.prepare("UPDATE outbox SET status='sent' WHERE id=?").run(item.id);
  }

  async function run() {
    if (demo) return;
    const now = Date.now();
    db.prepare(
      `UPDATE outbox SET status=CASE WHEN kind LIKE 'telegram-%' THEN 'failed' ELSE 'queued' END,
      error='Предыдущая отправка прервалась' WHERE status='sending' AND next<=?`,
    ).run(now);
    for (let n = 0; n < 12 && !stopped; n++) {
      const item = db
        .prepare(
          `UPDATE outbox SET status='sending', next=?, attempts=attempts+1 WHERE id=(
        SELECT id FROM outbox WHERE status='queued' AND next<=? ORDER BY next,id LIMIT 1)
        RETURNING *`,
        )
        .get(Date.now() + 60000, Date.now());
      if (!item) break;
      try {
        await process(item);
      } catch (error) {
        const telegramMessage = item.kind.startsWith("telegram-");
        const retryable =
          error.providerStatus === 429 ||
          (!telegramMessage &&
            (!error.providerStatus || error.providerStatus >= 500));
        const status = retryable && item.attempts < 6 ? "queued" : "failed";
        db.prepare("UPDATE outbox SET status=?,next=?,error=? WHERE id=?").run(
          status,
          Date.now() + Math.min(300000, 1500 * 3 ** item.attempts),
          error.message,
          item.id,
        );
      }
    }
  }

  function tick() {
    if (stopped) return Promise.resolve();
    job ||= run().finally(() => {
      job = null;
    });
    return job;
  }

  function telegramUpdate(secret, update, receiveCustomer) {
    if (!telegram || !sameSecret(secret, env.TELEGRAM_WEBHOOK_SECRET))
      throw Object.assign(Error("Недоступно"), { status: 404 });
    const m = update.message;
    const content = text(m?.text, 4000);
    if (!m || m.from?.is_bot || !content || !Number.isSafeInteger(m.message_id))
      return;
    const chat = String(m.chat?.id);
    if (chat === telegramChat) {
      if (!allowedOperators.has(String(m.from?.id)) || !m.reply_to_message)
        return;
      const target = db
        .prepare("SELECT thread FROM telegram_links WHERE chat=? AND message=?")
        .get(chat, String(m.reply_to_message.message_id));
      if (!target) return;
      transaction(db, () => {
        const thread = threadById(target.thread);
        const id = insertMessage(
          db,
          thread.id,
          "operator",
          text(m.from.first_name, 80) || "Менеджер",
          content,
          "tg:" + chat + ":" + m.message_id,
        );
        if (!id) return;
        db.prepare("UPDATE threads SET status='open',handoff=1 WHERE id=?").run(
          thread.id,
        );
        replyToCustomer(thread, id, content);
      });
    } else if (
      tgCustomers &&
      m.chat?.type === "private" &&
      /^\d+$/.test(chat)
    ) {
      receiveCustomer(
        "telegram",
        chat,
        text(m.from?.first_name, 100),
        content,
        "tg:" + m.message_id,
      );
    }
  }

  function vkUpdate(update, receiveCustomer) {
    if (!vk || String(update.group_id) !== env.VK_GROUP_ID)
      throw Object.assign(Error("Недоступно"), { status: 404 });
    if (update.type === "confirmation") return env.VK_CALLBACK_CONFIRMATION;
    if (!sameSecret(update.secret, env.VK_CALLBACK_SECRET))
      throw Object.assign(Error("Недоступно"), { status: 404 });
    if (update.type === "message_new") {
      const message = update.object?.message;
      const content = text(message?.text, 4000);
      const sequence = message?.conversation_message_id || message?.id;
      if (
        content &&
        Number.isSafeInteger(message.peer_id) &&
        message.peer_id === message.from_id &&
        message.peer_id > 0 &&
        !message.out &&
        Number.isSafeInteger(sequence) &&
        sequence > 0
      )
        receiveCustomer(
          "vk",
          String(message.peer_id),
          "",
          content,
          "vk:" + sequence,
        );
    }
    return "ok";
  }

  async function crmUpdate(headers, rawBody) {
    const ts = headers["x-opencrm-timestamp"];
    if (
      !crmHook ||
      typeof ts !== "string" ||
      !/^\d{10}$/.test(ts) ||
      Math.abs(Date.now() / 1000 - Number(ts)) > 300
    )
      throw Object.assign(Error("Недоступно"), { status: 404 });
    const expected =
      "sha256=" +
      createHmac("sha256", env.OPENCRM_WEBHOOK_SECRET)
        .update(ts + ".")
        .update(rawBody)
        .digest("hex");
    if (!sameSecret(expected, headers["x-opencrm-signature"]))
      throw Object.assign(Error("Недоступно"), { status: 404 });
    let event;
    try {
      event = JSON.parse(rawBody);
    } catch {
      throw Object.assign(Error("Некорректный JSON"), { status: 400 });
    }
    if (!["deal.created", "deal.stage_changed"].includes(event.type)) return;
    if (
      !Number.isSafeInteger(event.data?.id) ||
      event.data.id < 1 ||
      !Number.isSafeInteger(event.id) ||
      event.id < 1
    )
      return;
    const dealId = String(event.data.id);
    let thread = db
      .prepare("SELECT * FROM threads WHERE workspace='main' AND deal_id=?")
      .get(dealId);
    if (!thread) {
      const deal = await request(crm + "/api/v1/deals/" + dealId, {
        method: "GET",
        key: env.OPENCRM_KEY,
      });
      const marker = /^OpenChat: ([a-f0-9]{32})(?:\n|$)/.exec(
        deal.description || "",
      );
      if (!marker) return;
      thread = threadById(marker[1]);
      if (
        !thread ||
        thread.workspace !== "main" ||
        (thread.deal_id && thread.deal_id !== dealId)
      )
        return;
    }
    const stage = stages[event.data.stage_id];
    const created = Date.parse(
      String(event.created_at).replace(" ", "T") + "Z",
    );
    // Signed events are generated from OpenCRM's SQLite UTC timestamp.
    if (!Number.isFinite(created) || created > Date.now() + 60000) return;
    transaction(db, () => {
      db.prepare(
        "UPDATE threads SET deal_id=? WHERE id=? AND (deal_id='' OR deal_id=?)",
      ).run(dealId, thread.id, dealId);
      if (!stage) return;
      const updated = db
        .prepare(
          `UPDATE threads SET outcome=?,amount=?,outcome_version=?
        WHERE id=? AND deal_id=? AND outcome_version<?`,
        )
        .run(
          stage,
          stage === "won" ? Math.max(0, Number(event.data.amount) || 0) : 0,
          event.id,
          thread.id,
          dealId,
          event.id,
        );
      if (updated.changes || threadById(thread.id)?.deal_id === dealId)
        metric(thread, stage, "openchat-crm-" + event.id, created);
    });
  }

  return {
    capabilities,
    enqueue,
    event,
    alert,
    replyToCustomer,
    lead,
    tick,
    telegramUpdate,
    vkUpdate,
    crmUpdate,
    stop: async () => {
      stopped = true;
      await job;
    },
  };
}
