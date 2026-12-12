import express from "express";
import { basePath } from "../base-path.js";
import { fileURLToPath } from "node:url";
import { basename, resolve } from "node:path";
import { integrations } from "./integrations.js";
import { cleanIntake, followUp, knowledgeAnswer } from "./qualification.js";
import {
  campaignContext,
  campaignFlow,
  campaignTemplates,
  cleanCampaigns,
  controlVisit,
} from "./campaigns.js";
import { matchingCampaign } from "../public/campaign-rules.js";
import {
  defaults,
  hash,
  insertMessage,
  openStore,
  passwordHash,
  passwordMatches,
  seedDemo,
  settings,
  text,
  transaction,
  uid,
} from "./store.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const day = 86400000;
const statuses = ["new", "open", "closed"];
const idPattern = /^[a-f0-9]{32}$/;
const actor = { id: "demo", name: "Никита", role: "admin", available: 1 };
const abort = (status, message) => {
  throw Object.assign(Error(message), { status });
};
const needText = (value, max, message = "Введите сообщение") =>
  text(value, max) || abort(400, message);
const trace = (value) =>
  typeof value === "string" && /^[\w-]{8,100}$/.test(value) ? value : "";
const contactValid = (value) =>
  /^\+?[\d() -]{7,32}$|^[^\s@]+@[^\s@]+\.[^\s@]+$|^@[a-zA-Z0-9_]{4,32}$/.test(
    value,
  );
const settingKeys = [
  "title",
  "greeting",
  "offline",
  "invite",
  "invitePath",
  "color",
  "timezone",
  "scheduleStart",
  "scheduleEnd",
];

function originValue(value) {
  const url = new URL(value);
  if (!["https:", "http:"].includes(url.protocol) || url.origin !== value)
    throw Error(
      "Укажите origin со схемой и доменом, без пути или завершающего слэша",
    );
  return url.origin;
}

function pageMeta(body = {}) {
  const path = text(body.path, 250).split(/[?#]/)[0];
  return {
    path: path.startsWith("/") && !path.startsWith("//") ? path : "/",
    source: text(body.source, 120),
    campaign: text(body.campaign, 120),
    clientId: trace(body.clientId),
  };
}

function inSchedule(setting) {
  if (!setting.scheduleStart || !setting.scheduleEnd) return true;
  const local = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: setting.timezone,
  }).format(new Date());
  const { scheduleStart: start, scheduleEnd: end } = setting;
  return start < end
    ? local >= start && local < end
    : local >= start || local < end;
}

export function createApp({
  env = process.env,
  demo = false,
  db = openStore(env.OPENCHAT_DB || "./data/openchat.db"),
  fetcher,
} = {}) {
  const app = express();
  const prefix = basePath(env.OPENCHAT_BASE_PATH);
  const publicDemo = demo && env.OPENCHAT_PUBLIC_DEMO === "1";
  const demoLifetime = publicDemo ? 2 * 3600000 : day;
  const publicOrigin = originValue(
    env.PUBLIC_ORIGIN || "http://127.0.0.1:" + (env.PORT || 3108),
  );
  const widgetOrigins = [
    ...new Set([
      publicOrigin,
      ...(env.WIDGET_ORIGINS || "")
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean)
        .map(originValue),
    ]),
  ];
  const integration = integrations(
    db,
    { ...env, PUBLIC_ORIGIN: publicOrigin },
    { demo, fetcher },
  );
  const defaultPassword = env.ADMIN_PASSWORD;
  if (!demo) {
    db.prepare(
      "INSERT OR IGNORE INTO workspaces(id,created) VALUES ('main',?)",
    ).run(Date.now());
    if (!db.prepare("SELECT 1 FROM agents WHERE role='admin'").get()) {
      if (
        typeof defaultPassword !== "string" ||
        defaultPassword.length < 12 ||
        defaultPassword.length > 256
      )
        throw Error(
          "Задайте ADMIN_PASSWORD (от 12 до 256 символов) для первой настройки OpenChat",
        );
      db.prepare(
        "INSERT INTO agents(id,login,name,password,role) VALUES (?,?,?,?,?)",
      ).run(
        uid(),
        (env.ADMIN_LOGIN || "admin").trim().toLowerCase(),
        text(env.ADMIN_NAME, 100) || "Администратор",
        passwordHash(defaultPassword),
        "admin",
      );
    }
  }

  app.disable("x-powered-by");
  // Only trust the last proxy if explicitly enabled. Bind the service behind that proxy.
  if (env.OPENCHAT_PROXY === "1") app.set("trust proxy", 1);
  app.use((req, res, next) => {
    const frame = req.path === "/widget.html";
    res.set({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
      "Content-Security-Policy":
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors " +
        (frame ? widgetOrigins.join(" ") : "'none'"),
    });
    if (req.path.startsWith("/api") || demo)
      res.set("Cache-Control", "no-store");
    if (demo) res.set("X-Robots-Tag", "noindex, nofollow");
    next();
  });

  const rateMap = new Map();
  function rate(key, count, window = 60000) {
    const now = Date.now();
    if (rateMap.size >= 20000)
      for (const [k, v] of rateMap) if (v.until <= now) rateMap.delete(k);
    if (!rateMap.has(key) && rateMap.size >= 25000)
      abort(429, "Сервис занят. Повторите позже");
    let entry = rateMap.get(key);
    if (!entry || entry.until <= now) {
      entry = { hits: 0, until: now + window };
      rateMap.set(key, entry);
    }
    if (++entry.hits > count)
      abort(429, "Слишком много запросов. Повторите позже");
  }

  app.get("/health", (req, res) => res.json({ ok: true, demo }));
  app.post(
    "/api/hooks/opencrm",
    express.raw({ type: "application/json", limit: "64kb" }),
    async (req, res) => {
      rate("crm-hook:" + req.ip, 180);
      if (!Buffer.isBuffer(req.body)) abort(415, "Ожидается JSON");
      await integration.crmUpdate(req.headers, req.body);
      res.json({ ok: true });
    },
  );
  app.use("/api", (req, res, next) => {
    if (
      !req.path.startsWith("/hooks/") &&
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      req.get("origin") &&
      req.get("origin") !== publicOrigin
    )
      abort(403, "Недопустимый источник");
    next();
  });
  const settingsJson = express.json({ limit: "96kb" });
  const apiJson = express.json({ limit: "32kb" });
  app.use("/api", (req, res, next) =>
    (req.method === "PUT" && req.path === "/team/settings"
      ? settingsJson
      : apiJson)(req, res, next),
  );

  const cookieOptions = {
    httpOnly: true,
    sameSite: "lax",
    secure: publicOrigin.startsWith("https:"),
    path: prefix === "/" ? "/" : prefix.slice(0, -1),
  };
  function session(req) {
    const key = req.headers.cookie?.match(
      /(?:^|;\s*)oc_session=([a-f0-9]{32})(?:;|$)/,
    )?.[1];
    return (
      key &&
      db
        .prepare("SELECT * FROM sessions WHERE token=? AND expires>?")
        .get(hash(key), Date.now())
    );
  }

  function setSession(res, workspace, id, duration) {
    const key = uid();
    db.prepare("INSERT INTO sessions VALUES (?,?,?,?)").run(
      hash(key),
      id,
      workspace,
      Date.now() + duration,
    );
    res.cookie("oc_session", key, { ...cookieOptions, maxAge: duration });
  }

  app.post("/api/demo", (req, res) => {
    if (!demo) abort(404, "Демо здесь недоступно");
    if (!session(req)) {
      rate("demo:" + req.ip, publicDemo ? 120 : 12, publicDemo ? 3600000 : day);
      if (publicDemo) {
        prune();
        if (
          db.prepare("SELECT COUNT(*) count FROM workspaces").get().count >= 200
        )
          abort(429, "Сейчас в демо много участников. Загляните чуть позже.");
      }
      const workspace = uid();
      seedDemo(db, workspace);
      setSession(res, workspace, null, demoLifetime);
    }
    res.json({ ok: true });
  });

  app.post("/api/login", (req, res) => {
    if (demo) abort(404, "Доступно только в собственной установке");
    rate("login:" + req.ip, 12, 15 * 60000);
    const login = text(req.body?.login, 120).toLowerCase();
    const password =
      typeof req.body?.password === "string" && req.body.password.length <= 256
        ? req.body.password
        : "";
    const user = db.prepare("SELECT * FROM agents WHERE login=?").get(login);
    if (!passwordMatches(password, user?.password) || !user)
      abort(401, "Проверьте логин и пароль");
    const old = session(req);
    if (old) db.prepare("DELETE FROM sessions WHERE token=?").run(old.token);
    setSession(res, "main", user.id, 7 * day);
    res.json({ ok: true });
  });

  app.use("/api/team", (req, res, next) => {
    const live = session(req);
    if (!live) abort(401, "Войдите в OpenChat");
    req.workspace = live.workspace;
    req.agent = demo
      ? actor
      : db
          .prepare("SELECT id,name,role,available FROM agents WHERE id=?")
          .get(live.agent_id);
    if (!req.agent) abort(401, "Войдите в OpenChat");
    if (!demo)
      db.prepare("UPDATE agents SET last_seen=? WHERE id=?").run(
        Date.now(),
        req.agent.id,
      );
    next();
  });
  app.post("/api/team/logout", (req, res) => {
    db.prepare("DELETE FROM sessions WHERE token=?").run(session(req).token);
    res.clearCookie("oc_session", cookieOptions).json({ ok: true });
  });
  function avatarUrl(owner, version) {
    return version
      ? prefix + "api/widget/avatars/" + owner + "?v=" + version
      : "";
  }
  function avatarVersion(workspace, owner) {
    return db
      .prepare("SELECT version FROM avatars WHERE workspace=? AND owner=?")
      .get(workspace, owner)?.version;
  }
  const members = (workspace) =>
    (demo
      ? [actor, { id: "demo-2", name: "Анна", role: "operator", available: 1 }]
      : db
          .prepare("SELECT id,name,role,available FROM agents ORDER BY name")
          .all()
    ).map((member) => ({
      ...member,
      avatar: avatarUrl(member.id, avatarVersion(workspace, member.id)),
    }));

  app.get("/api/session", (req, res) =>
    res.json({ demo, authenticated: Boolean(session(req)) }),
  );
  app.get("/api/team/me", (req, res) =>
    res.json({
      user: {
        ...req.agent,
        avatar: avatarUrl(
          req.agent.id,
          avatarVersion(req.workspace, req.agent.id),
        ),
      },
      demo,
      members: members(req.workspace),
      integrations: integration.capabilities,
      attachments: !publicDemo,
      settings: settings(db, req.workspace),
      campaignTemplates,
      botAvatar: avatarUrl("bot", avatarVersion(req.workspace, "bot")),
      origins: req.agent.role === "admin" ? widgetOrigins : [],
    }),
  );
  app.patch("/api/team/me", (req, res) => {
    if (!demo)
      db.prepare("UPDATE agents SET available=? WHERE id=?").run(
        req.body?.available ? 1 : 0,
        req.agent.id,
      );
    if (req.body?.available) dispatchWaiting(req.workspace);
    res.json({ ok: true });
  });
  function admin(req, res, next) {
    if (req.agent.role !== "admin") abort(403, "Нужны права администратора");
    next();
  }
  app.put("/api/team/avatars/:owner", (req, res) => {
    const owner = req.params.owner;
    if (owner !== req.agent.id && req.agent.role !== "admin")
      abort(403, "Нужны права администратора");
    if (
      owner !== "bot" &&
      !members(req.workspace).some(({ id }) => id === owner)
    )
      abort(404, "Оператор не найден");
    rate("avatar:" + req.workspace + ":" + req.agent.id, 15);
    const value = req.body?.image;
    if (value === "") {
      db.prepare("DELETE FROM avatars WHERE workspace=? AND owner=?").run(
        req.workspace,
        owner,
      );
      return res.json({ avatar: "" });
    }
    if (
      typeof value !== "string" ||
      value.length > 24000 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(value)
    )
      abort(400, "Нужно изображение JPEG до 18 КБ");
    const bytes = Buffer.from(value, "base64");
    if (
      bytes.length < 4 ||
      bytes.readUInt16BE(0) !== 0xffd8 ||
      bytes.readUInt16BE(bytes.length - 2) !== 0xffd9
    )
      abort(400, "Неверный формат JPEG");
    const version = uid();
    db.prepare(
      `INSERT INTO avatars VALUES (?,?,?,?) ON CONFLICT(workspace,owner)
      DO UPDATE SET image=excluded.image,version=excluded.version`,
    ).run(req.workspace, owner, bytes, version);
    res.json({ avatar: avatarUrl(owner, version) });
  });

  app.post("/api/team/agents", admin, (req, res) => {
    if (demo)
      abort(403, "Создание операторов доступно в собственной установке");
    rate("agents:" + req.agent.id, 15);
    const { login, name, password } = req.body || {};
    if (
      !/^[\w@.\-]{3,120}$/.test(login || "") ||
      !text(name, 100) ||
      typeof password !== "string" ||
      password.length < 12 ||
      password.length > 256
    )
      abort(400, "Укажите имя, логин и пароль от 12 символов");
    if (
      db.prepare("SELECT 1 FROM agents WHERE login=?").get(login.toLowerCase())
    )
      abort(409, "Логин занят");
    const id = uid();
    db.prepare(
      "INSERT INTO agents(id,login,name,password,role) VALUES (?,?,?,?,'operator')",
    ).run(id, login.toLowerCase(), text(name, 100), passwordHash(password));
    res.status(201).json({ id });
  });
  app.delete("/api/team/agents/:id", admin, (req, res) => {
    if (demo) abort(403, "Удаление оператора доступно в собственной установке");
    transaction(db, () => {
      const removed = db
        .prepare("DELETE FROM agents WHERE id=? AND role='operator'")
        .run(req.params.id);
      if (!removed.changes) abort(404, "Оператор не найден");
      db.prepare(
        "UPDATE threads SET assignee='' WHERE workspace=? AND assignee=?",
      ).run(req.workspace, req.params.id);
      db.prepare("DELETE FROM avatars WHERE workspace=? AND owner=?").run(
        req.workspace,
        req.params.id,
      );
    });
    res.json({ ok: true });
  });

  app.put("/api/team/settings", admin, (req, res) => {
    const value = req.body || {};
    const current = settings(db, req.workspace);
    for (const key of settingKeys)
      if (key in value) current[key] = text(value[key], 450);
    if (
      !current.title ||
      !/^#[\da-f]{6}$/i.test(current.color) ||
      (current.invitePath &&
        (!current.invitePath.startsWith("/") ||
          current.invitePath.includes("?"))) ||
      Boolean(current.scheduleStart) !== Boolean(current.scheduleEnd) ||
      (current.scheduleStart &&
        ![current.scheduleStart, current.scheduleEnd].every((s) =>
          /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s),
        ))
    )
      abort(400, "Проверьте название, цвет, путь и расписание");
    try {
      new Intl.DateTimeFormat("en", { timeZone: current.timezone });
    } catch {
      abort(400, "Неверный часовой пояс");
    }
    if ("inviteDelay" in value) {
      const delay = Number(value.inviteDelay);
      if (!Number.isInteger(delay) || delay < 0 || delay > 300)
        abort(400, "Задержка от 0 до 300 секунд");
      current.inviteDelay = delay;
    }
    for (const key of ["quick", "replies"])
      if (key in value) {
        if (!Array.isArray(value[key]))
          abort(400, "Ожидается список вариантов");
        current[key] = value[key]
          .slice(0, 12)
          .map((s) => text(s, key === "quick" ? 70 : 600))
          .filter(Boolean);
      }
    if ("rules" in value) {
      if (!Array.isArray(value.rules)) abort(400, "Ожидаются правила бота");
      current.rules = value.rules
        .slice(0, 30)
        .map((rule) => ({
          keywords: text(rule?.keywords, 300),
          answer: text(rule?.answer, 1200),
        }))
        .filter((rule) => rule.keywords && rule.answer);
    }
    if ("intake" in value)
      current.intake = cleanIntake(value.intake, (message) =>
        abort(400, message),
      );
    if ("knowledge" in value) {
      if (!Array.isArray(value.knowledge)) abort(400, "Ожидается база ответов");
      current.knowledge = value.knowledge.slice(0, 30).map((entry) => ({
        question: needText(
          entry?.question,
          250,
          "Заполните вопрос в базе знаний",
        ),
        answer: needText(entry?.answer, 800, "Заполните ответ в базе знаний"),
      }));
    }
    if ("qualificationPath" in value) {
      current.qualificationPath = text(value.qualificationPath, 250);
      if (
        current.qualificationPath &&
        !/^\/(?!\/)[^?#\s]*$/.test(current.qualificationPath)
      )
        abort(400, "Укажите путь к странице, например /pricing");
    }
    if ("botName" in value)
      current.botName = needText(value.botName, 55, "Укажите имя бота");
    if ("bookingUrl" in value) {
      current.bookingUrl = text(value.bookingUrl, 500);
      if (current.bookingUrl) {
        try {
          const url = new URL(current.bookingUrl);
          if (url.protocol !== "https:" || url.username || url.password)
            throw Error();
          current.bookingUrl = url.href;
        } catch {
          abort(400, "Укажите HTTPS-ссылку на календарь");
        }
      }
    }
    if ("campaigns" in value)
      current.campaigns = cleanCampaigns(value.campaigns, (message) =>
        abort(400, message),
      );
    if ("replyTarget" in value) {
      if (
        !Number.isInteger(value.replyTarget) ||
        value.replyTarget < 0 ||
        value.replyTarget > 1440
      )
        abort(400, "Укажите срок ответа от 0 до 1440 минут");
      current.replyTarget = value.replyTarget;
    }
    if ("maxOpenChats" in value) {
      if (
        !Number.isInteger(value.maxOpenChats) ||
        value.maxOpenChats < 0 ||
        value.maxOpenChats > 100
      )
        abort(400, "Укажите лимит от 0 до 100 активных чатов");
      current.maxOpenChats = value.maxOpenChats;
    }
    for (const key of ["bot", "autoLead", "autoAssign"])
      if (key in value) current[key] = value[key] === true;
    db.prepare("UPDATE workspaces SET settings=? WHERE id=?").run(
      JSON.stringify(current),
      req.workspace,
    );
    if (current.autoAssign) dispatchWaiting(req.workspace);
    res.json(current);
  });

  const info = (workspace, id) =>
    db
      .prepare("SELECT * FROM threads WHERE workspace=? AND id=?")
      .get(workspace, id);
  const statusCrm = (id) =>
    db
      .prepare("SELECT status,error FROM outbox WHERE kind='crm' AND thread=?")
      .get(id);
  function noTokens(thread) {
    const {
      visitor_token,
      workspace,
      remote_id,
      outcome_version,
      intake_flow,
      ...safe
    } = thread;
    return {
      ...safe,
      qualifiers: JSON.parse(thread.qualifiers),
      crm_delivery: statusCrm(thread.id) || null,
    };
  }
  function teamThread(req, res, next) {
    req.thread = info(req.workspace, req.params.thread);
    if (!req.thread) abort(404, "Диалог не найден");
    next();
  }
  const messageRows = (id, after, notes) =>
    db
      .prepare(
        `SELECT m.id,m.kind,m.author,m.body,m.ts,m.file_id,a.owner,a.version
      FROM (SELECT * FROM messages WHERE thread=? AND id>? ${notes ? "" : "AND kind<>'note'"} ORDER BY id DESC LIMIT 250) m
      JOIN threads t ON t.id=m.thread LEFT JOIN avatars a ON a.workspace=t.workspace
        AND a.owner=CASE WHEN m.kind='bot' THEN 'bot' ELSE m.author_id END
      ORDER BY m.id`,
      )
      .all(id, after)
      .map(({ owner, version, ...message }) => ({
        ...message,
        avatar: avatarUrl(owner, version),
      }));

  app.get("/api/team/inbox", (req, res) => {
    const filter = ["all", "new", "mine", "closed", "overdue"].includes(
      req.query.filter,
    )
      ? req.query.filter
      : "all";
    const q = text(req.query.q, 120);
    const filters = [req.workspace];
    let where = "";
    if (filter === "mine") {
      where += " AND t.assignee=? AND t.status<>'closed'";
      filters.push(req.agent.id);
    } else if (filter === "all" || filter === "overdue")
      where += " AND t.status<>'closed'";
    else {
      where += " AND t.status=?";
      filters.push(filter);
    }
    if (q) {
      where +=
        " AND (instr(lower(t.name||' '||t.contact||' '||t.topic||' '||t.tag),lower(?))>0 OR EXISTS (SELECT 1 FROM messages x WHERE x.thread=t.id AND instr(lower(x.body),lower(?))>0))";
      filters.push(q, q);
    }
    const target = settings(db, req.workspace).replyTarget;
    const deadline = target ? Date.now() - target * 60000 : 0;
    const rows = db
      .prepare(
        `WITH queue AS (
      SELECT t.id,t.name,t.topic,t.status,t.channel,t.assignee,t.tag,t.contact,t.updated,
      COALESCE((SELECT body FROM messages m WHERE m.thread=t.id AND m.kind<>'note' ORDER BY id DESC LIMIT 1),'') last,
      (SELECT COUNT(*) FROM messages m WHERE m.thread=t.id AND m.kind='visitor' AND m.ts>t.read_at) unread,
      CASE WHEN t.status<>'closed' AND (t.handoff=1 OR t.assignee<>'' OR t.intake_step<0) THEN
        (SELECT MIN(v.ts) FROM messages v WHERE v.thread=t.id AND v.kind='visitor'
          AND v.id>COALESCE((SELECT MAX(o.id) FROM messages o WHERE o.thread=t.id AND o.kind='operator'),0))
      END pending_since
      FROM threads t WHERE t.workspace=? ${where})
      SELECT *,COALESCE(pending_since<=?,0) overdue FROM queue
      ${filter === "overdue" ? "WHERE pending_since<=? ORDER BY pending_since" : "ORDER BY updated DESC"}
      LIMIT 100`,
      )
      .all(...filters, deadline, ...(filter === "overdue" ? [deadline] : []));
    const counts = db
      .prepare(
        `SELECT COUNT(*) total,SUM(status='new') unseen,
      SUM(status='open' AND assignee=?) mine,SUM(status='closed') closed FROM threads WHERE workspace=?`,
      )
      .get(req.agent.id, req.workspace);
    res.json({ rows, counts });
  });

  app.get("/api/team/threads/:thread", teamThread, (req, res) =>
    res.json({
      thread: noTokens(req.thread),
      messages: messageRows(req.thread.id, 0, true),
    }),
  );
  app.post("/api/team/threads/:thread/read", teamThread, (req, res) => {
    db.prepare("UPDATE threads SET read_at=? WHERE id=?").run(
      Date.now(),
      req.thread.id,
    );
    res.json({ ok: true });
  });

  app.patch("/api/team/threads/:thread", teamThread, (req, res) => {
    const patch = req.body || {};
    const fields = ["name", "contact", "topic", "tag"];
    const next = { ...req.thread };
    for (const key of fields)
      if (key in patch) next[key] = text(patch[key], 140);
    if ("contact" in patch && next.contact && !contactValid(next.contact))
      abort(400, "Укажите email, телефон или @username");
    if ("status" in patch) {
      if (!statuses.includes(patch.status)) abort(400, "Неизвестный статус");
      next.status = patch.status;
    }
    if ("assignee" in patch) {
      if (
        patch.assignee !== "" &&
        !members(req.workspace).some((member) => member.id === patch.assignee)
      )
        abort(400, "Оператор не найден");
      next.assignee = patch.assignee;
      if (next.status === "new" && next.assignee) next.status = "open";
    }
    transaction(db, () => {
      db.prepare(
        "UPDATE threads SET name=?,contact=?,topic=?,tag=?,status=?,assignee=?,handoff=? WHERE id=?",
      ).run(
        next.name,
        next.contact,
        next.topic,
        next.tag,
        next.status,
        next.assignee,
        next.assignee || next.status === "open" ? 1 : next.handoff,
        next.id,
      );
      if (next.status === "closed" && req.thread.status !== "closed")
        integration.event(next, "conversation.closed", uid());
      if (next.contact && !req.thread.contact)
        integration.event(next, "conversation.contact", next.id);
    });
    if (next.status === "closed") dispatchWaiting(req.workspace);
    res.json({ thread: noTokens(info(req.workspace, next.id)) });
  });

  function limitDemoMessages(id) {
    if (
      publicDemo &&
      db.prepare("SELECT COUNT(*) count FROM messages WHERE thread=?").get(id)
        .count >= 40
    )
      abort(429, "В тестовом диалоге уже 40 сообщений.");
  }

  function agentReply(req, file = "") {
    limitDemoMessages(req.thread.id);
    const body = file
      ? "Файл: " + req.fileName
      : needText(req.body?.text, publicDemo ? 1000 : 4000);
    const kind = !file && req.body?.note ? "note" : "operator";
    return transaction(db, () => {
      const id = insertMessage(
        db,
        req.thread.id,
        kind,
        req.agent.name,
        body,
        trace(req.body?.requestId),
        file,
        Date.now(),
        req.agent.id,
      );
      if (id && kind === "operator") {
        db.prepare(
          "UPDATE threads SET status='open',handoff=1,assignee=CASE WHEN assignee='' THEN ? ELSE assignee END WHERE id=?",
        ).run(req.agent.id, req.thread.id);
        integration.replyToCustomer(req.thread, id, body);
      }
      return id;
    });
  }
  app.post("/api/team/threads/:thread/messages", teamThread, (req, res) => {
    rate("agent-reply:" + req.agent.id + ":" + req.workspace, 90);
    res.status(201).json({ id: agentReply(req) });
  });
  app.post("/api/team/threads/:thread/crm", teamThread, (req, res) => {
    integration.lead(req.thread);
    void integration.tick();
    res
      .status(202)
      .json({ thread: noTokens(info(req.workspace, req.thread.id)) });
  });
  app.post("/api/team/threads/:thread/retry", teamThread, (req, res) => {
    db.prepare(
      "UPDATE outbox SET status='queued',attempts=0,next=?,error='' WHERE kind='crm' AND thread=? AND status='failed'",
    ).run(Date.now(), req.thread.id);
    void integration.tick();
    res.json({ ok: true });
  });
  app.post("/api/team/threads/:thread/demo-sale", teamThread, (req, res) => {
    if (!demo || !req.thread.crm_id)
      abort(404, "Доступно только для демонстрационной заявки");
    db.prepare("UPDATE threads SET outcome='won',amount=48000 WHERE id=?").run(
      req.thread.id,
    );
    res.json({ thread: noTokens(info(req.workspace, req.thread.id)) });
  });

  app.get("/api/team/metrics", (req, res) => {
    const since = Date.now() - 7 * day;
    const counts = db
      .prepare(
        `SELECT COUNT(*) threads,SUM(crm_id<>'') leads,SUM(status='closed') closed,
      SUM(outcome='won') won,SUM(CASE WHEN outcome='won' THEN amount ELSE 0 END) amount,AVG(NULLIF(rating,0)) satisfaction
      FROM threads WHERE workspace=? AND created>=?`,
      )
      .get(req.workspace, since);
    const wait = db
      .prepare(
        `SELECT AVG(MAX(0, t.first_reply - t.created)) ms FROM (
      SELECT created,(SELECT MIN(ts) FROM messages WHERE thread=threads.id AND kind='operator') first_reply
      FROM threads WHERE workspace=? AND created>=?) t WHERE t.first_reply IS NOT NULL`,
      )
      .get(req.workspace, since);
    const sources = db
      .prepare(
        `SELECT CASE WHEN source='' THEN 'Прямой переход' ELSE source END name,
      COUNT(*) threads,SUM(crm_id<>'') leads,SUM(outcome='won') won,SUM(amount) amount
      FROM threads WHERE workspace=? AND created>=? GROUP BY source ORDER BY threads DESC LIMIT 30`,
      )
      .all(req.workspace, since);
    const online = db
      .prepare("SELECT COUNT(*) count FROM online WHERE workspace=? AND ts>?")
      .get(req.workspace, Date.now() - 90000);
    const visitors = db
      .prepare(
        "SELECT path,source,ts FROM online WHERE workspace=? AND ts>? ORDER BY ts DESC LIMIT 30",
      )
      .all(req.workspace, Date.now() - 90000);
    res.json({
      ...counts,
      responseMs: wait.ms,
      sources,
      online: online.count,
      visitors,
    });
  });

  function widgetWorkspace(req) {
    if (!demo) return "main";
    const current = session(req);
    if (!current) abort(401, "Сначала откройте демо OpenChat");
    return current.workspace;
  }
  function widgetThread(req, res, next) {
    req.workspace = widgetWorkspace(req);
    req.thread = info(req.workspace, req.params.thread);
    const token = req
      .get("authorization")
      ?.match(/^Bearer ([a-f0-9]{32})$/)?.[1];
    if (!token || !req.thread || hash(token) !== req.thread.visitor_token)
      abort(404, "Диалог недоступен");
    next();
  }
  app.get("/api/widget/avatars/:owner", (req, res) => {
    const row = db
      .prepare("SELECT image FROM avatars WHERE workspace=? AND owner=?")
      .get(widgetWorkspace(req), req.params.owner);
    if (!row) abort(404, "Аватар недоступен");
    res.type("image/jpeg").send(Buffer.from(row.image));
  });

  function operatorsOnline(cfg) {
    return (
      inSchedule(cfg) &&
      (demo ||
        Boolean(
          db
            .prepare(
              "SELECT 1 FROM agents WHERE available=1 AND last_seen>? LIMIT 1",
            )
            .get(Date.now() - 90000),
        ))
    );
  }
  app.get("/api/widget/config", (req, res) => {
    const workspace = widgetWorkspace(req);
    const cfg = settings(db, workspace);
    const {
      title,
      greeting,
      offline,
      invite,
      inviteDelay,
      invitePath,
      color,
      quick,
    } = cfg;
    res.json({
      title,
      greeting,
      offline,
      invite,
      inviteDelay,
      invitePath,
      color,
      quick,
      online: operatorsOnline(cfg),
      campaigns: cfg.bot
        ? cfg.campaigns
            .filter((rule) => rule.enabled)
            .map(
              ({ flow, template, control, name, ...publicRule }) => publicRule,
            )
        : [],
      botName: cfg.botName,
      botAvatar: avatarUrl("bot", avatarVersion(workspace, "bot")),
      origins: widgetOrigins,
      attachments: !publicDemo,
    });
  });
  const campaignVisit = (workspace, visit) =>
    db
      .prepare("SELECT * FROM campaign_visits WHERE workspace=? AND visit=?")
      .get(workspace, hash(visit));
  app.post("/api/widget/offer", (req, res) => {
    const workspace = widgetWorkspace(req);
    rate("campaign:" + req.ip, 90);
    const visit = text(req.body?.visit, 33);
    if (!idPattern.test(visit)) abort(400, "Неизвестный визит");
    const cfg = settings(db, workspace);
    const rule =
      cfg.bot &&
      matchingCampaign(
        cfg.campaigns,
        campaignContext(
          pageMeta(req.body?.meta),
          req.body?.signals,
          operatorsOnline(cfg),
        ),
      );
    if (!rule || req.body?.rule !== rule.id) return res.json(null);
    const result = transaction(db, () => {
      const existing = campaignVisit(workspace, visit);
      if (existing && (existing.rule !== rule.id || existing.thread))
        return null;
      if (existing) return existing;
      const id = uid();
      const control = Number(controlVisit(workspace, rule, visit));
      db.prepare(
        "INSERT INTO campaign_visits(id,workspace,visit,rule,label,control,created) VALUES (?,?,?,?,?,?,?)",
      ).run(
        id,
        workspace,
        hash(visit),
        rule.id,
        rule.name,
        control,
        Date.now(),
      );
      return { id, control };
    });
    res.json(result && { id: result.id, visible: !result.control });
  });
  app.get("/api/team/campaigns/report", (req, res) => {
    const names = new Map(
      settings(db, req.workspace).campaigns.map(({ id, name }) => [id, name]),
    );
    const rows = db
      .prepare(
        `SELECT v.rule,MAX(v.label) label,v.control,COUNT(*) eligible,COUNT(t.id) chats,
      COUNT(CASE WHEN t.contact<>'' THEN 1 END) contacts,
      COUNT(CASE WHEN t.outcome IN ('qualified','meeting','won') THEN 1 END) qualified,
      COUNT(CASE WHEN t.outcome IN ('meeting','won') THEN 1 END) meetings,
      COUNT(CASE WHEN t.outcome='won' THEN 1 END) won
      FROM campaign_visits v LEFT JOIN threads t ON t.id=v.thread
      WHERE v.workspace=? AND v.created>=? GROUP BY v.rule,v.control ORDER BY label,v.control`,
      )
      .all(req.workspace, Date.now() - 30 * day);
    res.json(
      rows.map((row) => ({ ...row, label: names.get(row.rule) || row.label })),
    );
  });
  app.post("/api/team/campaigns/preview", admin, (req, res) => {
    const [rule] = cleanCampaigns([req.body?.rule], (message) =>
      abort(400, message),
    );
    const cfg = settings(db, req.workspace);
    const ctx = campaignContext(
      pageMeta(req.body?.meta),
      req.body?.signals,
      req.body?.online === true,
    );
    const matches = Boolean(
      matchingCampaign([{ ...rule, enabled: true }], ctx),
    );
    const flow = campaignFlow(rule, cfg.intake, cfg.bookingUrl);
    const current = req.body?.step;
    const next =
      Number.isInteger(current) && current >= 0 && current < flow.length
        ? followUp(
            flow,
            current,
            text(req.body?.answer, 350).toLocaleLowerCase("ru"),
          )
        : flow.length
          ? 0
          : "handoff";
    res.json({
      matches,
      next,
      question: flow[next],
      canBook: Boolean(cfg.bookingUrl),
    });
  });
  app.post("/api/widget/presence", (req, res) => {
    const workspace = widgetWorkspace(req);
    const visitor = trace(req.body?.visitor);
    rate("presence:" + req.ip, 180);
    if (visitor) {
      const meta = pageMeta(req.body?.meta);
      db.prepare(
        `INSERT INTO online VALUES (?,?,?,?,?) ON CONFLICT(workspace,visitor)
        DO UPDATE SET ts=excluded.ts,path=excluded.path,source=excluded.source`,
      ).run(workspace, visitor, Date.now(), meta.path, meta.source);
    }
    res.json({ ok: true });
  });
  function bot(thread, content, messageId, offer) {
    if (thread.assignee || thread.handoff) return;
    const cfg = settings(db, thread.workspace);
    if (!cfg.bot) return;
    const input = content.toLocaleLowerCase("ru");
    function answer(message) {
      const id = insertMessage(
        db,
        thread.id,
        "bot",
        cfg.botName,
        message,
        "bot:" + messageId,
      );
      if (id) integration.replyToCustomer(thread, id, message);
    }
    const handoff =
      /^(?:оператор|менеджер)[.!]?$|позв(?:ать|ите) (?:менеджера|оператора)|(?:нужен|хочу) оператор|с человеком/.test(
        input,
      );
    if (handoff) {
      answer(
        "Передал диалог менеджеру. Можно оставить контакт, чтобы мы ответили, даже если вы уйдёте со страницы.",
      );
      db.prepare(
        "UPDATE threads SET handoff=1,intake_step=-1,topic=CASE WHEN topic='' THEN 'Связаться с менеджером' ELSE topic END WHERE id=?",
      ).run(thread.id);
      return;
    }
    const knowledge = knowledgeAnswer(cfg.knowledge, input);
    const book =
      thread.intake_step < 0 &&
      cfg.bookingUrl &&
      /^(записаться на встречу|забронировать встречу|выбрать время)$/.test(
        input,
      );
    if (book) {
      answer("Выберите удобное время: " + cfg.bookingUrl);
      return;
    }
    if (thread.intake_step >= 0) {
      const intake = thread.intake_flow
        ? JSON.parse(thread.intake_flow)
        : cfg.intake;
      const step = intake[thread.intake_step];
      const picked = step?.options.some(
        (option) => option.toLocaleLowerCase("ru") === input,
      );
      if (!picked && knowledge && step) {
        answer(knowledge + "\n\n" + step.question);
        return;
      }
      if (!picked && /\?\s*$/.test(input) && cfg.knowledge.length) {
        db.prepare(
          "UPDATE threads SET handoff=1,intake_step=-1 WHERE id=?",
        ).run(thread.id);
        answer(
          "Передал ваш вопрос и ответы менеджеру. Оставьте контакт для обратной связи.",
        );
        return;
      }
      const target = followUp(intake, thread.intake_step, input);
      const next = intake[target];
      const collected = JSON.parse(thread.qualifiers);
      if (step)
        collected.push({ question: step.question, answer: text(content, 350) });
      db.prepare(
        `UPDATE threads SET intake_step=?,qualifiers=?,handoff=?,tag=CASE
        WHEN tag='' AND ?=1 THEN 'подбор решения' ELSE tag END WHERE id=?`,
      ).run(
        next ? target : -1,
        JSON.stringify(collected),
        next ? 0 : 1,
        next ? 0 : 1,
        thread.id,
      );
      answer(
        next
          ? next.question
          : target === "book" && cfg.bookingUrl
            ? "Спасибо! Передал ответы менеджеру. Выберите удобное время: " +
              cfg.bookingUrl
            : "Спасибо! Передал ответы менеджеру. Оставьте контакт для обратной связи.",
      );
      return;
    }
    const first =
      db
        .prepare(
          "SELECT COUNT(*) n FROM messages WHERE thread=? AND kind='visitor'",
        )
        .get(thread.id).n === 1;
    const triggered =
      first &&
      cfg.qualificationPath &&
      thread.channel === "web" &&
      (thread.path === cfg.qualificationPath ||
        thread.path.startsWith(cfg.qualificationPath.replace(/\/$/, "") + "/"));
    const flow = offer
      ? campaignFlow(offer, cfg.intake, cfg.bookingUrl)
      : cfg.intake;
    if ((offer || input === "подобрать решение" || triggered) && flow.length) {
      db.prepare(
        "UPDATE threads SET intake_step=0,qualifiers='[]',intake_flow=? WHERE id=?",
      ).run(JSON.stringify(flow), thread.id);
      answer(
        knowledge ? knowledge + "\n\n" + flow[0].question : flow[0].question,
      );
      return;
    }
    const rule = cfg.rules.find(({ keywords }) =>
      keywords
        .split(",")
        .map((word) => word.trim().toLocaleLowerCase("ru"))
        .some((word) => word && input.includes(word)),
    );
    if (knowledge) {
      answer(knowledge);
      return;
    }
    if (!rule && cfg.knowledge.length) {
      db.prepare("UPDATE threads SET handoff=1,intake_step=-1 WHERE id=?").run(
        thread.id,
      );
      answer(
        "Передал ваш вопрос менеджеру. Оставьте контакт для обратной связи.",
      );
      return;
    }
    if (!rule && !first) return;
    answer(
      rule?.answer ||
        "Спасибо за сообщение! Менеджер увидит его. Если вам удобнее получить ответ вне чата, оставьте контакт.",
    );
    if (rule && !thread.topic)
      db.prepare("UPDATE threads SET topic=? WHERE id=?").run(
        text(content, 100),
        thread.id,
      );
  }

  function assignAvailable(thread, cfg) {
    if (
      !cfg.autoAssign ||
      !inSchedule(cfg) ||
      thread.assignee ||
      thread.status === "closed"
    )
      return false;
    const capacity = cfg.maxOpenChats || Number.MAX_SAFE_INTEGER;
    const operator = demo
      ? db
          .prepare(
            "SELECT ? id WHERE (SELECT COUNT(*) FROM threads WHERE workspace=? AND assignee=? AND status<>'closed')<?",
          )
          .get(actor.id, thread.workspace, actor.id, capacity)
      : db
          .prepare(
            `SELECT a.id FROM agents a
      LEFT JOIN threads t ON t.workspace=? AND t.assignee=a.id AND t.status<>'closed'
      WHERE a.available=1 AND a.last_seen>? GROUP BY a.id
      HAVING COUNT(t.id)<?
      ORDER BY COUNT(t.id), a.last_seen DESC, a.id LIMIT 1`,
          )
          .get(thread.workspace, Date.now() - 90000, capacity);
    return Boolean(
      operator &&
      db
        .prepare(
          "UPDATE threads SET assignee=?,status='open',handoff=1 WHERE id=? AND assignee=''",
        )
        .run(operator.id, thread.id).changes,
    );
  }
  function dispatchWaiting(workspace = "main") {
    const cfg = settings(db, workspace);
    if (!cfg.autoAssign || !operatorsOnline(cfg)) return;
    const waiting = db
      .prepare(
        `SELECT t.id,t.workspace,t.assignee,t.status FROM threads t
      WHERE t.workspace=? AND t.assignee='' AND t.status<>'closed' AND (t.handoff=1 OR ?=0)
        AND EXISTS (SELECT 1 FROM messages m WHERE m.thread=t.id AND m.kind='visitor')
      ORDER BY t.created,t.id LIMIT 100`,
      )
      .all(workspace, Number(cfg.bot));
    for (const thread of waiting) {
      if (!assignAvailable(thread, cfg)) break;
    }
  }

  function receive(thread, content, requestId, offer) {
    const id = insertMessage(
      db,
      thread.id,
      "visitor",
      thread.name || "Посетитель",
      content,
      requestId,
    );
    if (!id) return null;
    integration.alert(thread.id, id, content);
    bot(thread, content, id, offer);
    const cfg = settings(db, thread.workspace);
    if (cfg.autoAssign) {
      const current = info(thread.workspace, thread.id);
      if (!cfg.bot || current.handoff) assignAvailable(current, cfg);
    }
    return id;
  }
  app.post("/api/widget/threads", (req, res) => {
    const workspace = widgetWorkspace(req);
    rate("new:" + req.ip, publicDemo ? 90 : 15, 5 * 60000);
    if (
      publicDemo &&
      db
        .prepare("SELECT COUNT(*) count FROM threads WHERE workspace=?")
        .get(workspace).count >= 12
    )
      abort(429, "В этой демо-сессии уже 12 диалогов.");
    const content = needText(req.body?.text, publicDemo ? 1000 : 4000);
    const requestedId = req.body?.conversationId;
    const requestedToken = req.body?.token;
    const supplied =
      typeof requestedId === "string" &&
      idPattern.test(requestedId) &&
      typeof requestedToken === "string" &&
      idPattern.test(requestedToken);
    const id = supplied ? requestedId : uid();
    const token = supplied ? requestedToken : uid();
    const existing = db
      .prepare("SELECT workspace,visitor_token FROM threads WHERE id=?")
      .get(id);
    if (existing) {
      if (
        existing.workspace !== workspace ||
        existing.visitor_token !== hash(token)
      )
        abort(404, "Диалог недоступен");
      return res.json({ id, token });
    }
    const meta = pageMeta(req.body?.meta);
    transaction(db, () => {
      const now = Date.now();
      db.prepare(
        `INSERT INTO threads(id,workspace,visitor_token,path,source,campaign,client_id,created,updated)
        VALUES (?,?,?,?,?,?,?,?,?)`,
      ).run(
        id,
        workspace,
        hash(token),
        meta.path,
        meta.source,
        meta.campaign,
        meta.clientId,
        now,
        now,
      );
      let offer;
      const visit = text(req.body?.visit, 33);
      if (idPattern.test(visit)) {
        const exposure = campaignVisit(workspace, visit);
        if (
          exposure &&
          !exposure.thread &&
          now - exposure.created < day &&
          exposure.id === req.body?.offerId
        ) {
          db.prepare("UPDATE campaign_visits SET thread=? WHERE id=?").run(
            id,
            exposure.id,
          );
          if (!exposure.control && req.body?.acceptOffer === true)
            offer = settings(db, workspace).campaigns.find(
              (rule) => rule.id === exposure.rule && rule.enabled,
            );
        }
      }
      const thread = info(workspace, id);
      receive(thread, content, trace(req.body?.requestId), offer);
      integration.event(thread, "conversation.started", id);
    });
    void integration.tick();
    res.status(201).json({ id, token });
  });
  app.get("/api/widget/threads/:thread", widgetThread, (req, res) => {
    const { status, rating, contact, name, intake_step, intake_flow, handoff } =
      req.thread;
    const cfg = settings(db, req.workspace);
    const intake = intake_flow ? JSON.parse(intake_flow) : cfg.intake;
    const options = intake_step >= 0 ? intake[intake_step]?.options || [] : [];
    const messages = messageRows(req.thread.id, 0, false).map((message) => {
      const bookingSuffix = "Выберите удобное время: " + cfg.bookingUrl;
      if (
        cfg.bookingUrl &&
        message.kind === "bot" &&
        message.body.endsWith(bookingSuffix)
      )
        return {
          ...message,
          body:
            message.body.slice(0, -bookingSuffix.length).trimEnd() ||
            "Запись на встречу",
          bookingUrl: cfg.bookingUrl,
        };
      return message;
    });
    res.json({
      status,
      rating,
      contact,
      name,
      options,
      handoff: Boolean(handoff),
      messages,
    });
  });
  app.post("/api/widget/threads/:thread/messages", widgetThread, (req, res) => {
    rate("visitor:" + req.ip + ":" + req.thread.id, 22);
    limitDemoMessages(req.thread.id);
    const content = needText(req.body?.text, publicDemo ? 1000 : 4000);
    const id = transaction(db, () =>
      receive(req.thread, content, trace(req.body?.requestId)),
    );
    void integration.tick();
    res.status(201).json({ id });
  });
  app.post("/api/widget/threads/:thread/contact", widgetThread, (req, res) => {
    rate("contact:" + req.thread.id, 10);
    const name = text(req.body?.name, 100);
    const contact = text(req.body?.contact, 140);
    if (!contactValid(contact))
      abort(400, "Укажите email, телефон или @username");
    transaction(db, () => {
      db.prepare("UPDATE threads SET name=?,contact=? WHERE id=?").run(
        name,
        contact,
        req.thread.id,
      );
      const cfg = settings(db, req.workspace);
      const updated = info(req.workspace, req.thread.id);
      if (!req.thread.contact)
        integration.event(updated, "conversation.contact", updated.id);
      if (cfg.autoLead && (demo || integration.capabilities.crm))
        integration.lead(updated);
      if (updated.intake_step < 0) assignAvailable(updated, cfg);
    });
    void integration.tick();
    res.json({ ok: true });
  });
  app.post("/api/widget/threads/:thread/rating", widgetThread, (req, res) => {
    if (
      req.thread.status !== "closed" ||
      req.thread.rating ||
      !Number.isInteger(req.body?.rating) ||
      req.body.rating < 1 ||
      req.body.rating > 5
    )
      abort(400, "Оценка доступна один раз после закрытия диалога");
    db.prepare("UPDATE threads SET rating=? WHERE id=? AND rating=0").run(
      req.body.rating,
      req.thread.id,
    );
    res.json({ ok: true });
  });

  function allowFiles(req, res, next) {
    if (publicDemo) abort(403, "Вложения доступны в собственной установке");
    next();
  }
  const rawFile = express.raw({
    type: "application/octet-stream",
    limit: "3mb",
  });
  function file(req, res, guest) {
    rate("file:" + req.ip + ":" + req.thread.id, 6, 60000);
    if (req.thread.channel !== "web")
      abort(409, "Файлы доступны в чате на сайте");
    let suppliedName;
    try {
      suppliedName = decodeURIComponent(text(req.get("x-file-name"), 1500));
    } catch {
      abort(400, "Некорректное имя файла");
    }
    const name = text(
      basename(suppliedName.replaceAll("\\", "/")).replace(/[\r\n]/g, ""),
      150,
    );
    if (!name || !Buffer.isBuffer(req.body) || !req.body.length)
      abort(400, "Выберите файл до 3 МБ");
    const id = uid();
    transaction(db, () => {
      db.prepare("INSERT INTO files VALUES (?,?,?,?)").run(
        id,
        req.thread.id,
        name,
        req.body,
      );
      if (guest) {
        const messageId = insertMessage(
          db,
          req.thread.id,
          "visitor",
          req.thread.name || "Посетитель",
          "Файл: " + name,
          "",
          id,
        );
        integration.alert(req.thread.id, messageId, "Прикреплён файл");
      } else {
        req.fileName = name;
        const messageId = insertMessage(
          db,
          req.thread.id,
          "operator",
          req.agent.name,
          "Файл: " + name,
          "",
          id,
          Date.now(),
          req.agent.id,
        );
        if (messageId)
          db.prepare(
            "UPDATE threads SET status='open',handoff=1 WHERE id=?",
          ).run(req.thread.id);
      }
    });
    void integration.tick();
    res.status(201).json({ id });
  }
  function download(req, res) {
    const row = db
      .prepare("SELECT * FROM files WHERE id=? AND thread=?")
      .get(req.params.file, req.thread.id);
    if (!row) abort(404, "Файл не найден");
    res
      .attachment(row.name)
      .type("application/octet-stream")
      .send(Buffer.from(row.payload));
  }
  app.post(
    "/api/team/threads/:thread/files",
    teamThread,
    allowFiles,
    rawFile,
    (req, res) => file(req, res, false),
  );
  app.get("/api/team/threads/:thread/files/:file", teamThread, download);
  app.post(
    "/api/widget/threads/:thread/files",
    widgetThread,
    allowFiles,
    rawFile,
    (req, res) => file(req, res, true),
  );
  app.get("/api/widget/threads/:thread/files/:file", widgetThread, download);

  function receiveCustomer(channel, remoteId, name, content, messageId) {
    transaction(db, () => {
      let thread = db
        .prepare(
          "SELECT * FROM threads WHERE workspace='main' AND channel=? AND remote_id=?",
        )
        .get(channel, remoteId);
      if (!thread) {
        const id = uid();
        db.prepare(
          `INSERT INTO threads(id,workspace,channel,remote_id,source,name,created,updated)
          VALUES (?,'main',?,?,?,?,?,?)`,
        ).run(
          id,
          channel,
          remoteId,
          channel === "vk" ? "ВКонтакте" : "Telegram",
          name,
          Date.now(),
          Date.now(),
        );
        thread = info("main", id);
        integration.event(thread, "conversation.started", id);
      }
      if (channel === "telegram" && /^\/start(?:\s|$)/.test(content)) {
        const { greeting, botName } = settings(db, "main");
        const id = insertMessage(
          db,
          thread.id,
          "bot",
          botName,
          greeting,
          "start:" + messageId,
        );
        if (id) integration.replyToCustomer(thread, id, greeting);
      } else receive(thread, content, messageId);
    });
  }

  app.post("/api/hooks/telegram", (req, res) => {
    rate("tg-hook:" + req.ip, 300);
    integration.telegramUpdate(
      req.get("x-telegram-bot-api-secret-token"),
      req.body || {},
      receiveCustomer,
    );
    void integration.tick();
    res.json({ ok: true });
  });
  app.post("/api/hooks/vk", (req, res) => {
    rate("vk-hook:" + req.ip, 300);
    const result = integration.vkUpdate(req.body || {}, receiveCustomer);
    void integration.tick();
    res.type("text/plain").send(result);
  });

  app.use("/api", (req, res) =>
    res.status(404).json({ error: "Метод не найден" }),
  );
  app.get(["/demo-site", "/demo-site.html"], (req, res) =>
    demo
      ? res.sendFile(resolve(root, "public/demo-site.html"))
      : res.sendStatus(404),
  );
  app.use(express.static(resolve(root, "public"), { index: false }));
  app.use(express.static(resolve(root, "dist")));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status =
      error.status >= 400 && error.status < 600 ? error.status : 500;
    if (status === 500) console.error("OpenChat request failed:", error.name);
    res.status(status).json({
      error:
        status === 413
          ? "Превышен размер запроса"
          : status === 500
            ? "Ошибка сервера"
            : error.message,
    });
  });

  function prune() {
    const now = Date.now();
    db.prepare("DELETE FROM sessions WHERE expires<=?").run(now);
    db.prepare("DELETE FROM online WHERE ts<?").run(now - 5 * 60000);
    db.prepare("DELETE FROM campaign_visits WHERE created<?").run(
      now - 45 * day,
    );
    if (demo)
      db.prepare("DELETE FROM workspaces WHERE created<?").run(
        now - demoLifetime,
      );
  }
  return { app, db, integration, prune, dispatchWaiting };
}
