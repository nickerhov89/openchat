import assert from "node:assert/strict";
import test from "node:test";
import { createHmac } from "node:crypto";
import { createApp } from "../server/app.js";
import { openStore } from "../server/store.js";
import { controlVisit } from "../server/campaigns.js";

async function harness(t, { demo = false, env = {}, fetcher } = {}) {
  const db = openStore();
  const system = createApp({
    db,
    demo,
    env: {
      ADMIN_PASSWORD: "local-test-password",
      PUBLIC_ORIGIN: "http://localhost:3108",
      WIDGET_ORIGINS: "https://site.example.test",
      ...env,
    },
    fetcher,
  });
  const server = system.app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await system.integration.stop();
    db.close();
  });
  const base = "http://127.0.0.1:" + server.address().port;
  async function client(method, path, body, headers = {}) {
    const raw = Buffer.isBuffer(body);
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body
          ? {
              "content-type": raw
                ? "application/octet-stream"
                : "application/json",
            }
          : {}),
        ...headers,
      },
      ...(body
        ? {
            body: raw
              ? body
              : typeof body === "string"
                ? body
                : JSON.stringify(body),
          }
        : {}),
    });
    const payload = res.headers.get("content-type")?.includes("json")
      ? await res.json()
      : Buffer.from(await res.arrayBuffer());
    return {
      status: res.status,
      payload,
      headers: res.headers,
      cookie: res.headers.get("set-cookie")?.split(";")[0],
    };
  }
  const login = () =>
    client(
      "POST",
      demo ? "/api/demo" : "/api/login",
      demo ? {} : { login: "admin", password: "local-test-password" },
    );
  return { ...system, client, login };
}
const start = {
  text: "Сколько стоит подключение?",
  meta: {
    path: "/pricing?secret=yes",
    source: "yandex",
    campaign: "b2b",
    clientId: "visitor_qatest",
  },
};

test("widget, bot, contact, team reply, file, rating and secret isolation", async (t) => {
  const { client, login, db } = await harness(t);
  assert.equal((await client("GET", "/api/team/inbox")).status, 401);
  const signed = await login();
  assert.equal(signed.status, 200);
  const team = { cookie: signed.cookie };
  const first = {
    ...start,
    conversationId: "1".repeat(32),
    token: "2".repeat(32),
    requestId: "first-msg-1",
  };
  const open = await client("POST", "/api/widget/threads", first);
  assert.equal(open.status, 201);
  assert.equal(
    (await client("POST", "/api/widget/threads", first)).status,
    200,
  );
  const ref = "/api/widget/threads/" + open.payload.id;
  const visitor = { authorization: "Bearer " + open.payload.token };
  assert.equal((await client("GET", ref)).status, 404);
  const replyRef = "/api/team/threads/" + open.payload.id;
  const messages = (await client("GET", ref, null, visitor)).payload.messages;
  assert.deepEqual(
    messages.map((m) => m.kind),
    ["visitor", "bot"],
  );
  assert.match(messages[1].body, /контакт/);
  assert.equal(
    (
      await client(
        "POST",
        ref + "/contact",
        { name: "Анна", contact: "anna@example.test" },
        visitor,
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await client(
        "POST",
        replyRef + "/messages",
        { text: "Внутренний комментарий", note: true, requestId: "note-12345" },
        team,
      )
    ).status,
    201,
  );
  assert.equal(
    (
      await client(
        "POST",
        replyRef + "/messages",
        { text: "Здравствуйте!", requestId: "reply-12345" },
        team,
      )
    ).status,
    201,
  );
  await client(
    "POST",
    replyRef + "/messages",
    { text: "Здравствуйте!", requestId: "reply-12345" },
    team,
  );
  const snapshot = (await client("GET", replyRef, null, team)).payload;
  assert.equal(
    snapshot.thread.assignee,
    (await client("GET", "/api/team/me", null, team)).payload.user.id,
  );
  assert.equal(snapshot.thread.path, "/pricing");
  assert.equal(snapshot.thread.source, "yandex");
  assert.equal(snapshot.thread.visitor_token, undefined);
  assert.equal(
    snapshot.messages.filter((m) => m.kind === "operator").length,
    1,
  );
  assert.equal(
    (await client("GET", ref, null, visitor)).payload.messages.some(
      (m) => m.kind === "note",
    ),
    false,
  );
  const upload = await client(
    "POST",
    replyRef + "/files",
    Buffer.from([1, 2, 3]),
    { ...team, "x-file-name": encodeURIComponent("Расчёт.pdf") },
  );
  assert.equal(upload.status, 201);
  const file = ref + "/files/" + upload.payload.id;
  assert.equal((await client("GET", file)).status, 404);
  const download = await client("GET", file, null, visitor);
  assert.match(download.headers.get("content-disposition"), /^attachment/);
  assert.deepEqual(download.payload, Buffer.from([1, 2, 3]));
  await client("PATCH", replyRef, { status: "closed" }, team);
  assert.equal(
    (await client("POST", ref + "/rating", { rating: 5 }, visitor)).status,
    200,
  );
  assert.equal(
    (await client("POST", ref + "/rating", { rating: 1 }, visitor)).status,
    400,
  );
  await client(
    "POST",
    ref + "/messages",
    { text: "Ещё вопрос", requestId: "second-visitor" },
    visitor,
  );
  assert.equal((await client("GET", ref, null, visitor)).payload.status, "new");
  assert.notEqual(
    db.prepare("SELECT visitor_token FROM threads").get().visitor_token,
    open.payload.token,
  );
  assert.equal(
    (
      await client(
        "POST",
        replyRef + "/messages",
        { text: "CSRF" },
        { ...team, origin: "https://elsewhere.example.test" },
      )
    ).status,
    403,
  );
  assert.match(
    (await client("GET", "/widget.html")).headers.get(
      "content-security-policy",
    ),
    /frame-ancestors .*https:\/\/site\.example\.test/,
  );
});

test("demo sessions are separate and exercise the CRM funnel without outbound services", async (t) => {
  const { client, login } = await harness(t, {
    demo: true,
    fetcher: () => assert.fail("demo requests must stay local"),
  });
  const a = { cookie: (await login()).cookie };
  const b = { cookie: (await login()).cookie };
  const list = (await client("GET", "/api/team/inbox", null, a)).payload.rows;
  assert.ok(list.length >= 3);
  const path = "/api/team/threads/" + list[0].id;
  assert.equal((await client("GET", path, null, b)).status, 404);
  assert.equal((await client("POST", path + "/crm", {}, a)).status, 202);
  assert.equal((await client("POST", path + "/demo-sale", {}, a)).status, 200);
  const metrics = (await client("GET", "/api/team/metrics", null, a)).payload;
  assert.equal(metrics.won, 1);
  assert.equal(metrics.amount, 48000);
  assert.equal(
    (await client("GET", "/api/team/metrics", null, b)).payload.won,
    0,
  );
});

test("CRM transfer, authenticated CRM outcome webhook, Telegram reply and privacy of analytics payloads", async (t) => {
  const calls = [];
  let description = "";
  const env = {
    OPENCRM_URL: "https://crm.example.test",
    OPENCRM_KEY: "crm-key",
    OPENCRM_PIPELINE: "1",
    OPENCRM_WEBHOOK_SECRET: "crm-signature-test",
    OPENCRM_STAGE_MAP: '{"7":"won"}',
    OPENMETRIKA_URL: "https://metrika.example.test",
    OPENMETRIKA_SITE: "site",
    OPENMETRIKA_KEY: "metrics-key",
    TELEGRAM_BOT_TOKEN: "123:fixture-token",
    TELEGRAM_WEBHOOK_SECRET: "unit-test-long-secret-secret",
    TELEGRAM_OPERATOR_CHAT: "-99",
    TELEGRAM_OPERATOR_IDS: "432",
    TELEGRAM_CUSTOMERS: "1",
  };
  const { client, login, integration } = await harness(t, {
    env,
    fetcher: async (url, init) => {
      const parsed = new URL(url);
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({
        host: parsed.hostname,
        path: parsed.pathname.replace(/bot[^/]+/, "bot-token"),
        body,
        headers: init.headers,
      });
      if (parsed.pathname === "/api/v1/leads") {
        description = body.message;
        return Response.json({ id: 91 });
      }
      if (parsed.pathname === "/api/v1/deals/73")
        return Response.json({ id: 73, description });
      if (parsed.hostname === "api.telegram.org")
        return Response.json({
          ok: true,
          result: { message_id: 71 + calls.length },
        });
      return Response.json({ ok: true });
    },
  });
  const team = { cookie: (await login()).cookie };
  const open = await client("POST", "/api/widget/threads", start);
  const path = "/api/widget/threads/" + open.payload.id;
  const visitor = { authorization: "Bearer " + open.payload.token };
  const thread = "/api/team/threads/" + open.payload.id;
  await client(
    "POST",
    path + "/contact",
    { name: "QA", contact: "person@example.test" },
    visitor,
  );
  await integration.tick();
  const telegram = calls.find((c) => c.host === "api.telegram.org");
  assert.equal(telegram.body.text, "Новое сообщение в OpenChat");
  const msg = 71 + calls.findIndex((c) => c.host === "api.telegram.org") + 1;
  const tgPayload = {
    message: {
      message_id: 33,
      chat: { id: -99 },
      from: { id: 432, first_name: "Аня" },
      reply_to_message: { message_id: msg },
      text: "Отвечаю из Telegram",
    },
  };
  assert.equal(
    (await client("POST", "/api/hooks/telegram", tgPayload)).status,
    404,
  );
  await client("POST", "/api/hooks/telegram", tgPayload, {
    "x-telegram-bot-api-secret-token": env.TELEGRAM_WEBHOOK_SECRET,
  });
  assert.match(
    (await client("GET", path, null, visitor)).payload.messages.at(-1).body,
    /Отвечаю/,
  );
  assert.equal((await client("POST", thread + "/crm", {}, team)).status, 202);
  await integration.tick();
  const crm = calls.find((c) => c.path === "/api/v1/leads");
  assert.equal(crm.body.email, "person@example.test");
  assert.match(crm.body.message, /Отвечаю из Telegram/);
  assert.match(crm.headers["Idempotency-Key"], /^openchat-[a-f0-9]{32}$/);
  const body = JSON.stringify({
    id: 10,
    type: "deal.stage_changed",
    created_at: new Date().toISOString().slice(0, 19).replace("T", " "),
    data: { id: 73, stage_id: 7, amount: 48000 },
  });
  const ts = String(Math.floor(Date.now() / 1000));
  const signature =
    "sha256=" +
    createHmac("sha256", env.OPENCRM_WEBHOOK_SECRET)
      .update(ts + "." + body)
      .digest("hex");
  assert.equal(
    (
      await client("POST", "/api/hooks/opencrm", body, {
        "x-opencrm-timestamp": ts,
        "x-opencrm-signature": signature,
      })
    ).status,
    200,
  );
  await integration.tick();
  const outcome = (await client("GET", thread, null, team)).payload.thread;
  assert.equal(outcome.deal_id, "73");
  assert.equal(outcome.amount, 48000);
  const analytics = calls
    .filter((c) => c.host === "metrika.example.test")
    .map((c) => c.body.events[0]);
  assert.deepEqual(
    analytics.map((x) => x.stage),
    ["lead", "won"],
  );
  assert.ok(analytics.every((x) => x.visitor === "visitor_qatest"));
  assert.doesNotMatch(
    JSON.stringify(analytics),
    /person@example|48000|Отвечаю/,
  );
});

test("qualification asks configured questions and hands the transcript to the operator", async (t) => {
  const { client, login } = await harness(t);
  const team = { cookie: (await login()).cookie };
  const open = await client("POST", "/api/widget/threads", {
    text: "Подобрать решение",
  });
  const id = open.payload.id;
  const widget = "/api/widget/threads/" + id;
  const visitor = { authorization: "Bearer " + open.payload.token };
  let conversation = (await client("GET", widget, null, visitor)).payload;
  assert.equal(conversation.options[0], "Собирать заявки");
  await client(
    "POST",
    widget + "/messages",
    { text: "Собирать заявки", requestId: "qualify-0001" },
    visitor,
  );
  conversation = (await client("GET", widget, null, visitor)).payload;
  assert.equal(conversation.options[0], "На этой неделе");
  await client(
    "POST",
    widget + "/messages",
    { text: "В этом месяце", requestId: "qualify-0002" },
    visitor,
  );
  conversation = (await client("GET", widget, null, visitor)).payload;
  assert.equal(conversation.handoff, true);
  assert.match(conversation.messages.at(-1).body, /Передал ответы менеджеру/);
  const result = await client("GET", "/api/team/threads/" + id, null, team);
  assert.deepEqual(
    result.payload.thread.qualifiers.map((item) => item.answer),
    ["Собирать заявки", "В этом месяце"],
  );
});

test("knowledge keeps the current question, branches skip steps and booking is offered on the selected branch", async (t) => {
  const { client, login } = await harness(t);
  const team = { cookie: (await login()).cookie };
  const bookingUrl = "https://calendar.example.test/demo";
  const update = {
    qualificationPath: "/pricing",
    bookingUrl,
    botName: "Помощник",
    intake: [
      {
        question: "Какая цель?",
        options: ["Встреча", "Вопрос"],
        targets: [2, "handoff"],
      },
      { question: "Пропускаемый вопрос", options: [] },
      { question: "Когда?", options: ["Скоро"], targets: ["book"] },
    ],
    knowledge: [
      { question: "Где хранятся переписки?", answer: "На вашем сервере." },
    ],
  };
  assert.equal(
    (await client("PUT", "/api/team/settings", update, team)).status,
    200,
  );
  assert.equal(
    (
      await client(
        "PUT",
        "/api/team/settings",
        { ...update, bookingUrl: "javascript:alert(1)" },
        team,
      )
    ).status,
    400,
  );
  const opened = await client("POST", "/api/widget/threads", {
    text: "Добрый день",
    meta: { path: "/pricing/teams" },
  });
  const ref = "/api/widget/threads/" + opened.payload.id;
  const visitor = { authorization: "Bearer " + opened.payload.token };
  const snapshot = async () =>
    (await client("GET", ref, null, visitor)).payload;
  assert.deepEqual((await snapshot()).options, ["Встреча", "Вопрос"]);
  await client(
    "POST",
    ref + "/messages",
    { text: "А где хранятся переписки?", requestId: "knowledge-01" },
    visitor,
  );
  assert.match(
    (await snapshot()).messages.at(-1).body,
    /На вашем сервере\.\s+Какая цель/,
  );
  await client(
    "POST",
    ref + "/messages",
    { text: "Встреча", requestId: "branch-001" },
    visitor,
  );
  assert.deepEqual((await snapshot()).options, ["Скоро"]);
  await client(
    "POST",
    ref + "/messages",
    { text: "Скоро", requestId: "booking-01" },
    visitor,
  );
  const result = await snapshot();
  assert.equal(result.handoff, true);
  assert.equal(result.messages.at(-1).author, "Помощник");
  assert.equal(result.messages.at(-1).bookingUrl, bookingUrl);
  const thread = (
    await client("GET", "/api/team/threads/" + opened.payload.id, null, team)
  ).payload.thread;
  assert.deepEqual(
    thread.qualifiers.map(({ answer }) => answer),
    ["Встреча", "Скоро"],
  );
});

test("the widget shows team avatars and public demo avatars stay scoped to the session", async (t) => {
  const { client, login } = await harness(t, {
    demo: true,
    env: { OPENCHAT_PUBLIC_DEMO: "1" },
  });
  const team = { cookie: (await login()).cookie };
  const anotherTeam = { cookie: (await login()).cookie };
  const image = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  for (const owner of ["bot", "demo"]) {
    const uploaded = await client(
      "PUT",
      "/api/team/avatars/" + owner,
      { image: image.toString("base64") },
      team,
    );
    assert.equal(uploaded.status, 200);
    const local = await client("GET", uploaded.payload.avatar, null, team);
    assert.deepEqual(local.payload, image);
    assert.match(local.headers.get("content-type"), /^image\/jpeg/);
    assert.equal(
      (await client("GET", uploaded.payload.avatar, null, anotherTeam)).status,
      404,
    );
  }
  const config = await client("GET", "/api/widget/config", null, team);
  assert.match(config.payload.botAvatar, /\/avatars\/bot\?v=/);
  const open = await client(
    "POST",
    "/api/widget/threads",
    { text: "Где хранятся переписки?" },
    team,
  );
  const ref = "/api/team/threads/" + open.payload.id;
  await client(
    "POST",
    ref + "/messages",
    { text: "Добрый день", requestId: "avatar-agent" },
    team,
  );
  const messages = (
    await client("GET", ref.replace("/team/", "/widget/"), null, {
      ...team,
      authorization: "Bearer " + open.payload.token,
    })
  ).payload.messages;
  assert.match(
    messages.find((message) => message.kind === "bot").avatar,
    /\/avatars\/bot\?v=/,
  );
  assert.match(
    messages.find((message) => message.kind === "operator").avatar,
    /\/avatars\/demo\?v=/,
  );
  assert.equal(
    (await client("PUT", "/api/team/avatars/demo", { image: "" }, team)).status,
    200,
  );
  assert.equal(
    (await client("GET", "/api/widget/avatars/demo", null, team)).status,
    404,
  );
});

test("VK Callback confirms the configured group, verifies secret and sends messages with a stable random ID", async (t) => {
  const calls = [];
  const { client, login, integration } = await harness(t, {
    env: {
      VK_GROUP_ID: "10",
      VK_GROUP_TOKEN: "test-community-token",
      VK_CALLBACK_SECRET: "secret-callback-test",
      VK_CALLBACK_CONFIRMATION: "confirmation-code",
    },
    fetcher: async (url, init) => {
      assert.equal(url, "https://api.vk.com/method/messages.send");
      assert.ok(init.body instanceof URLSearchParams);
      calls.push(Object.fromEntries(init.body));
      return Response.json({ response: 219 });
    },
  });
  const team = { cookie: (await login()).cookie };
  const callback = "/api/hooks/vk";
  const confirmation = await client("POST", callback, {
    group_id: 10,
    type: "confirmation",
  });
  assert.equal(confirmation.payload.toString(), "confirmation-code");
  const incoming = {
    type: "message_new",
    group_id: 10,
    secret: "secret-callback-test",
    object: {
      message: {
        id: 0,
        conversation_message_id: 15,
        peer_id: 999,
        from_id: 999,
        out: 0,
        text: "Привет из ВК",
      },
    },
  };
  assert.equal(
    (await client("POST", callback, { ...incoming, secret: "bad" })).status,
    404,
  );
  await client("POST", callback, incoming);
  await client("POST", callback, incoming);
  const list = (await client("GET", "/api/team/inbox", null, team)).payload
    .rows;
  assert.equal(list.length, 1);
  assert.equal(list[0].channel, "vk");
  assert.equal(list[0].unread, 1);
  await client(
    "POST",
    "/api/team/threads/" + list[0].id + "/messages",
    { text: "Ответ из панели", requestId: "answer-vk" },
    team,
  );
  await integration.tick();
  assert.equal(calls.at(-1).message, "Ответ из панели");
  assert.equal(calls.at(-1).peer_id, "999");
  assert.match(calls.at(-1).random_id, /^[1-9]\d+$/);
});

test("automatic routing sends handoffs to an available operator with the fewest open chats", async (t) => {
  const { client, login } = await harness(t);
  const team = { cookie: (await login()).cookie };
  const me = (await client("GET", "/api/team/me", null, team)).payload.user;
  await client(
    "POST",
    "/api/team/agents",
    {
      name: "Оператор",
      login: "operator",
      password: "operator-test-password",
    },
    team,
  );
  const agent = {
    cookie: (
      await client("POST", "/api/login", {
        login: "operator",
        password: "operator-test-password",
      })
    ).cookie,
  };
  const other = (await client("GET", "/api/team/me", null, agent)).payload.user;
  await client("PUT", "/api/team/settings", { autoAssign: true }, team);
  const first = await client("POST", "/api/widget/threads", {
    text: "Позвать менеджера",
  });
  const second = await client("POST", "/api/widget/threads", {
    text: "Позвать менеджера",
  });
  const results = await Promise.all(
    [first, second].map((row) =>
      client("GET", "/api/team/threads/" + row.payload.id, null, team),
    ),
  );
  assert.deepEqual(
    new Set(results.map((item) => item.payload.thread.assignee)),
    new Set([me.id, other.id]),
  );
});

test("campaign conditions, holdout, deduplication, custom flow and report work through the widget API", async (t) => {
  const { client, login, db } = await harness(t);
  const team = { cookie: (await login()).cookie };
  const rule = {
    id: "a".repeat(32),
    name: "Расчёт для рекламы",
    enabled: true,
    template: "price",
    prompt: "Посчитать стоимость?",
    button: "Посчитать",
    trigger: "event",
    event: "estimate_started",
    depth: 50,
    delay: 3,
    availability: "any",
    display: "invite",
    control: 35,
    path: "/price",
    source: "yandex",
    utm: "sales",
    flow: [{ question: "Какой объём?", options: [] }],
  };
  assert.equal(
    (await client("PUT", "/api/team/settings", { campaigns: [rule] }, team))
      .status,
    200,
  );
  const meta = { path: "/price/b2b", source: "yandex", campaign: "sales" };
  const signals = { seconds: 4, events: [rule.event] };
  const candidates = Array.from({ length: 30 }, (_, i) =>
    i.toString(16).padStart(32, "0"),
  );
  const treated = candidates.find(
    (visit) => !controlVisit("main", rule, visit),
  );
  const withheld = candidates.find((visit) =>
    controlVisit("main", rule, visit),
  );
  const giveOffer = (visit, extra = {}) =>
    client("POST", "/api/widget/offer", {
      meta,
      signals,
      visit,
      rule: rule.id,
      ...extra,
    });
  assert.equal(
    (await giveOffer(treated, { signals: { seconds: 1 } })).payload,
    null,
  );
  assert.equal(
    (await giveOffer(treated, { meta: { ...meta, path: "/priceless" } }))
      .payload,
    null,
  );
  const preview = await client(
    "POST",
    "/api/team/campaigns/preview",
    { rule, meta, signals },
    team,
  );
  assert.equal(preview.payload.matches, true);
  assert.equal(preview.payload.question.question, "Какой объём?");
  const offer = (await giveOffer(treated)).payload;
  const control = (await giveOffer(withheld)).payload;
  assert.equal(offer.visible, true);
  assert.equal(control.visible, false);
  assert.deepEqual((await giveOffer(treated)).payload, offer);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM threads").get().n, 0);
  const start = (visit, offerId) =>
    client("POST", "/api/widget/threads", {
      text: rule.button,
      meta,
      visit,
      offerId,
      acceptOffer: true,
    });
  const active = (await start(treated, offer.id)).payload;
  const ref = "/api/widget/threads/" + active.id;
  const guest = { authorization: "Bearer " + active.token };
  assert.match(
    (await client("GET", ref, null, guest)).payload.messages.at(-1).body,
    /Какой объём/,
  );
  await client(
    "POST",
    ref + "/contact",
    { contact: "lead@example.test" },
    guest,
  );
  const organic = (await start(withheld, control.id)).payload;
  assert.doesNotMatch(
    (
      await client("GET", "/api/widget/threads/" + organic.id, null, {
        authorization: "Bearer " + organic.token,
      })
    ).payload.messages.at(-1).body,
    /Какой объём/,
  );
  const report = (await client("GET", "/api/team/campaigns/report", null, team))
    .payload;
  assert.deepEqual(
    report.map(({ control, eligible, chats, contacts }) => [
      control,
      eligible,
      chats,
      contacts,
    ]),
    [
      [0, 1, 1, 1],
      [1, 1, 1, 0],
    ],
  );
});

test("overdue tickets wait for an operator reply and capped assignments resume after closing", async (t) => {
  const { client, login, db } = await harness(t);
  const team = { cookie: (await login()).cookie };
  assert.equal(
    (
      await client(
        "PUT",
        "/api/team/settings",
        { autoAssign: true, maxOpenChats: 1, replyTarget: 1 },
        team,
      )
    ).status,
    200,
  );
  const post = () =>
    client("POST", "/api/widget/threads", { text: "Позвать менеджера" });
  const first = (await post()).payload.id;
  const second = (await post()).payload.id;
  const info = async (id) =>
    (await client("GET", "/api/team/threads/" + id, null, team)).payload.thread;
  assert.ok((await info(first)).assignee);
  assert.equal((await info(second)).assignee, "");
  db.prepare("UPDATE messages SET ts=? WHERE thread=? AND kind='visitor'").run(
    Date.now() - 120000,
    second,
  );
  const overdue = async () =>
    (await client("GET", "/api/team/inbox?filter=overdue", null, team)).payload
      .rows;
  assert.deepEqual(
    (await overdue()).map(({ id }) => id),
    [second],
  );
  await client(
    "POST",
    "/api/team/threads/" + second + "/messages",
    { text: "Заметка", note: true },
    team,
  );
  assert.equal((await overdue()).length, 1);
  await client(
    "PATCH",
    "/api/team/threads/" + first,
    { status: "closed" },
    team,
  );
  assert.ok((await info(second)).assignee);
  await client(
    "POST",
    "/api/team/threads/" + second + "/messages",
    { text: "Здравствуйте!" },
    team,
  );
  assert.equal((await overdue()).length, 0);
});

test("open webhook signs lifecycle events, omits private fields and works with a 204 receiver", async (t) => {
  const received = [];
  const secret = "local-test-event-secret-123456";
  const { client, integration, login } = await harness(t, {
    env: {
      OPENCHAT_EVENTS_URL: "https://receiver.example.test/events",
      OPENCHAT_EVENTS_SECRET: secret,
    },
    fetcher: async (url, options) => {
      assert.equal(url, "https://receiver.example.test/events");
      const signature = createHmac("sha256", secret)
        .update(options.body)
        .digest("hex");
      assert.equal(
        options.headers["X-OpenChat-Signature"],
        "sha256=" + signature,
      );
      const body = JSON.parse(options.body);
      assert.equal(options.headers["Idempotency-Key"], body.id);
      received.push(body);
      return new Response(null, { status: 204 });
    },
  });
  const team = { cookie: (await login()).cookie };
  const started = (
    await client("POST", "/api/widget/threads", { text: "Личная переписка" })
  ).payload;
  const visitor = { authorization: "Bearer " + started.token };
  for (const contact of ["private@example.test", "updated@example.test"])
    await client(
      "POST",
      "/api/widget/threads/" + started.id + "/contact",
      { contact },
      visitor,
    );
  const path = "/api/team/threads/" + started.id;
  for (let i = 0; i < 2; i++)
    await client("PATCH", path, { status: "closed" }, team);
  await integration.tick();
  assert.equal(received.length, 3);
  assert.deepEqual(received.map(({ type }) => type).sort(), [
    "conversation.closed",
    "conversation.contact",
    "conversation.started",
  ]);
  assert.ok(
    received.every(
      (event) =>
        Object.keys(event).sort().join() === "at,channel,conversation,id,type",
    ),
  );
});

test("public demo scopes its cookie and disables uploaded files for both sides", async (t) => {
  const { client, login } = await harness(t, {
    demo: true,
    env: {
      OPENCHAT_BASE_PATH: "/openchat-demo/",
      OPENCHAT_PUBLIC_DEMO: "1",
      PUBLIC_ORIGIN: "https://site.example.test",
    },
  });
  const result = await login();
  assert.match(
    result.headers.get("set-cookie"),
    /Path=\/openchat-demo;.*HttpOnly; Secure/,
  );
  const team = { cookie: result.cookie };
  const config = await client("GET", "/api/widget/config", null, team);
  assert.equal(config.payload.attachments, false);
  const added = await client(
    "POST",
    "/api/widget/threads",
    { text: "Тест" },
    team,
  );
  const { id, token } = added.payload;
  const file = Buffer.from("test");
  const admin = await client(
    "POST",
    "/api/team/threads/" + id + "/files",
    file,
    team,
  );
  assert.equal(admin.status, 403);
  const visitor = await client(
    "POST",
    "/api/widget/threads/" + id + "/files",
    file,
    {
      ...team,
      authorization: "Bearer " + token,
    },
  );
  assert.equal(visitor.status, 403);
  assert.equal(
    (await client("GET", "/api/team/me", null, team)).payload.integrations
      .telegram,
    false,
  );
});
