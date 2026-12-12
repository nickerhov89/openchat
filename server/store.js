import { DatabaseSync } from "node:sqlite";
import {
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { dirname, resolve } from "node:path";
import { mkdirSync } from "node:fs";

export const uid = () => randomBytes(16).toString("hex");
export const hash = (value) => createHash("sha256").update(value).digest("hex");
export const text = (value, limit = 200) =>
  typeof value === "string" ? value.trim().slice(0, limit) : "";
export const defaults = {
  title: "Команда продаж",
  greeting: "Здравствуйте! Что вы хотите узнать?",
  offline:
    "Вы можете оставить сообщение и контакт. Ответим, как только освободимся.",
  invite: "Подсказать что-нибудь по вашему вопросу?",
  inviteDelay: 18,
  invitePath: "",
  color: "#5345d8",
  bot: true,
  botName: "Бот",
  bookingUrl: "",
  qualificationPath: "",
  knowledge: [],
  campaigns: [],
  replyTarget: 0,
  maxOpenChats: 0,
  autoLead: false,
  autoAssign: false,
  timezone: "Europe/Moscow",
  scheduleStart: "",
  scheduleEnd: "",
  quick: ["Узнать стоимость", "Подобрать решение", "Позвать менеджера"],
  intake: [
    {
      question: "Какая задача у вас сейчас?",
      options: [
        "Собирать заявки",
        "Связать рекламу и продажи",
        "Общаться с клиентами",
      ],
    },
    {
      question: "Когда хочется запустить решение?",
      options: ["На этой неделе", "В этом месяце", "Пока изучаю варианты"],
    },
  ],
  rules: [
    {
      keywords: "стоимость,цена,сколько стоит,тариф",
      answer:
        "Чтобы подобрать вариант, расскажите, что вам нужно, и оставьте контакт для ответа.",
    },
    {
      keywords: "встреча,созвон,демо,позвоните",
      answer:
        "Оставьте контакт и удобное время. Менеджер договорится о встрече.",
    },
  ],
  replies: [
    "Здравствуйте! Расскажите подробнее о вашей задаче.",
    "Спасибо! Уточню детали и вернусь с ответом.",
  ],
};

export function openStore(filename = ":memory:") {
  if (filename !== ":memory:")
    mkdirSync(dirname(resolve(filename)), { recursive: true });
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS agents(id TEXT PRIMARY KEY, login TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
      password TEXT NOT NULL, role TEXT NOT NULL, available INTEGER NOT NULL DEFAULT 1, last_seen INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, agent_id TEXT REFERENCES agents(id) ON DELETE CASCADE,
      workspace TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS workspaces(id TEXT PRIMARY KEY, settings TEXT NOT NULL DEFAULT '{}', created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS threads(
      id TEXT PRIMARY KEY, workspace TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      visitor_token TEXT NOT NULL DEFAULT '', channel TEXT NOT NULL DEFAULT 'web',
      remote_id TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'new',
      assignee TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '', contact TEXT NOT NULL DEFAULT '',
      topic TEXT NOT NULL DEFAULT '', tag TEXT NOT NULL DEFAULT '', path TEXT NOT NULL DEFAULT '/',
      source TEXT NOT NULL DEFAULT '', campaign TEXT NOT NULL DEFAULT '', client_id TEXT NOT NULL DEFAULT '',
      created INTEGER NOT NULL, updated INTEGER NOT NULL, read_at INTEGER NOT NULL DEFAULT 0,
      rating INTEGER NOT NULL DEFAULT 0, crm_id TEXT NOT NULL DEFAULT '', deal_id TEXT NOT NULL DEFAULT '',
      intake_step INTEGER NOT NULL DEFAULT -1, qualifiers TEXT NOT NULL DEFAULT '[]', intake_flow TEXT NOT NULL DEFAULT '',
      outcome TEXT NOT NULL DEFAULT '', outcome_version INTEGER NOT NULL DEFAULT 0, amount REAL NOT NULL DEFAULT 0, handoff INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS threads_workspace_updated ON threads(workspace,updated DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS threads_remote ON threads(workspace,channel,remote_id) WHERE remote_id<>'';
    CREATE TABLE IF NOT EXISTS messages(
      id INTEGER PRIMARY KEY AUTOINCREMENT, thread TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      kind TEXT NOT NULL, author TEXT NOT NULL, body TEXT NOT NULL, ts INTEGER NOT NULL,
      request_id TEXT NOT NULL DEFAULT '', file_id TEXT NOT NULL DEFAULT '', author_id TEXT NOT NULL DEFAULT '');
    CREATE UNIQUE INDEX IF NOT EXISTS message_idempotency ON messages(thread,kind,request_id) WHERE request_id<>'';
    CREATE INDEX IF NOT EXISTS messages_thread ON messages(thread,id);
    CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, thread TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      name TEXT NOT NULL, payload BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS avatars(workspace TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      owner TEXT NOT NULL, image BLOB NOT NULL, version TEXT NOT NULL, PRIMARY KEY(workspace,owner));
    CREATE TABLE IF NOT EXISTS campaign_visits(
      id TEXT PRIMARY KEY, workspace TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      visit TEXT NOT NULL, rule TEXT NOT NULL, label TEXT NOT NULL, control INTEGER NOT NULL,
      created INTEGER NOT NULL, thread TEXT REFERENCES threads(id) ON DELETE SET NULL,
      UNIQUE(workspace,visit), UNIQUE(thread));
    CREATE INDEX IF NOT EXISTS campaign_visits_window ON campaign_visits(workspace,created);
    CREATE TABLE IF NOT EXISTS online(workspace TEXT REFERENCES workspaces(id) ON DELETE CASCADE,
      visitor TEXT NOT NULL, ts INTEGER NOT NULL, path TEXT NOT NULL, source TEXT NOT NULL, PRIMARY KEY(workspace,visitor));
    CREATE TABLE IF NOT EXISTS outbox(id TEXT PRIMARY KEY, thread TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      kind TEXT NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued',
      next INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '');
    CREATE INDEX IF NOT EXISTS outbox_work ON outbox(status,next);
    CREATE TABLE IF NOT EXISTS telegram_links(chat TEXT NOT NULL, message TEXT NOT NULL,
      thread TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE, PRIMARY KEY(chat,message));
  `);
  const columns = db
    .prepare("PRAGMA table_info(threads)")
    .all()
    .map((column) => column.name);
  if (!columns.includes("intake_step"))
    db.exec(
      "ALTER TABLE threads ADD COLUMN intake_step INTEGER NOT NULL DEFAULT -1",
    );
  if (!columns.includes("qualifiers"))
    db.exec(
      "ALTER TABLE threads ADD COLUMN qualifiers TEXT NOT NULL DEFAULT '[]'",
    );
  if (!columns.includes("intake_flow"))
    db.exec(
      "ALTER TABLE threads ADD COLUMN intake_flow TEXT NOT NULL DEFAULT ''",
    );
  if (
    !db
      .prepare("PRAGMA table_info(messages)")
      .all()
      .some((column) => column.name === "author_id")
  )
    db.exec(
      "ALTER TABLE messages ADD COLUMN author_id TEXT NOT NULL DEFAULT ''",
    );
  return db;
}

export function transaction(db, run) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = run();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function passwordHash(password) {
  const salt = uid();
  return salt + ":" + scryptSync(password, salt, 64).toString("hex");
}

export function sameSecret(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  return timingSafeEqual(
    Buffer.from(hash(a), "hex"),
    Buffer.from(hash(b), "hex"),
  );
}

export function passwordMatches(password, stored) {
  const [salt, digest] = (stored || "invalid:").split(":");
  const result = scryptSync(password, salt, 64).toString("hex");
  return sameSecret(result, digest);
}

export function settings(db, workspace) {
  return {
    ...defaults,
    ...JSON.parse(
      db.prepare("SELECT settings FROM workspaces WHERE id=?").get(workspace)
        ?.settings || "{}",
    ),
  };
}

export function insertMessage(
  db,
  thread,
  kind,
  author,
  body,
  requestId = "",
  fileId = "",
  ts = Date.now(),
  authorId = "",
) {
  const change = db
    .prepare(
      `INSERT OR IGNORE INTO messages(thread,kind,author,body,ts,request_id,file_id,author_id)
    VALUES (?,?,?,?,?,?,?,?)`,
    )
    .run(thread, kind, author, body, ts, requestId, fileId, authorId);
  if (!change.changes) return null;
  db.prepare("UPDATE threads SET updated=MAX(updated,?) WHERE id=?").run(
    ts,
    thread,
  );
  if (kind === "visitor")
    db.prepare(
      "UPDATE threads SET status='new',rating=0 WHERE id=? AND status='closed'",
    ).run(thread);
  return Number(change.lastInsertRowid);
}

export function seedDemo(db, workspace) {
  const items = [
    [
      "Анна Морозова",
      "anna@example.test",
      "Расчёт стоимости",
      "new",
      "Яндекс Директ",
      "Бренд · Поиск",
      "/pricing",
      "новый лид",
      [
        [
          "visitor",
          "Здравствуйте! Подскажите стоимость внедрения для команды из 12 человек?",
        ],
        [
          "bot",
          "Помогу разобраться. Расскажите, какие задачи хотите закрыть, и оставьте контакт для ответа.",
        ],
        [
          "visitor",
          "Хотим видеть, какие кампании дают лидов и сделки. Сейчас пользуемся amoCRM.",
        ],
      ],
    ],
    [
      "Дмитрий Ковалёв",
      "dmitry@example.test",
      "Демонстрация",
      "open",
      "Telegram",
      "Весенний запуск",
      "/demo",
      "демо",
      [
        ["visitor", "Добрый день! Можно записаться на демо на этой неделе?"],
        [
          "operator",
          "Добрый день! Да, на четверг есть несколько свободных слотов.",
        ],
      ],
    ],
    [
      "Студия «Бюро»",
      "studio@example.test",
      "Интеграции",
      "new",
      "Органика",
      "",
      "/integrations",
      "интеграции",
      [["visitor", "Есть ли API для отправки лидов из наших форм?"]],
    ],
    [
      "Елена Волкова",
      "elena@example.test",
      "Запрос КП",
      "open",
      "Яндекс Директ",
      "B2B · Поиск",
      "/pricing",
      "в работе",
      [
        ["visitor", "Нужен расчёт на два сайта."],
        ["operator", "Подготовлю предложение и вернусь сегодня."],
      ],
    ],
    [
      "Алексей Романов",
      "alex@example.test",
      "Доступ к демо",
      "closed",
      "Прямой переход",
      "",
      "/",
      "",
      [
        ["visitor", "Где можно посмотреть демо?"],
        ["operator", "Демо доступно на странице продукта."],
      ],
    ],
  ];
  transaction(db, () => {
    const exists = db
      .prepare(
        "INSERT OR IGNORE INTO workspaces(id,settings,created) VALUES (?,?,?)",
      )
      .run(
        workspace,
        JSON.stringify({
          title: "Polza Agency",
          inviteDelay: 8,
          campaigns: [
            {
              id: "fcab874d359e45fab42411b3019b760e",
              name: "Демо · расчёт стоимости",
              template: "price",
              enabled: true,
              prompt: "Помочь рассчитать стоимость под вашу задачу?",
              button: "Рассчитать стоимость",
              path: "",
              source: "openchat_demo",
              utm: "proactive",
              event: "",
              delay: 3,
              depth: 50,
              trigger: "delay",
              availability: "any",
              display: "invite",
              control: 0,
              flow: null,
            },
          ],
          knowledge: [
            {
              question: "Где хранятся переписки?",
              answer:
                "В собственной установке OpenChat переписки хранятся на вашем сервере.",
            },
          ],
          intake: defaults.intake.map((entry, index) =>
            index === 0 ? { ...entry, targets: ["", "", "handoff"] } : entry,
          ),
        }),
        Date.now(),
      );
    if (!exists.changes) return;
    items.forEach(
      (
        [name, contact, topic, status, source, campaign, path, tag, messages],
        index,
      ) => {
        const id = uid();
        const first = Date.now() - (index + 1) * 11 * 60000;
        db.prepare(
          `INSERT INTO threads(id,workspace,name,contact,topic,status,source,campaign,path,tag,created,updated,assignee)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        ).run(
          id,
          workspace,
          name,
          contact,
          topic,
          status,
          source,
          campaign,
          path,
          tag,
          first,
          first,
          status === "open" ? "demo" : "",
        );
        messages.forEach(([kind, body], n) =>
          insertMessage(
            db,
            id,
            kind,
            kind === "visitor" ? name : kind === "bot" ? "Бот" : "Никита",
            body,
            "",
            "",
            first + n * 7500,
          ),
        );
      },
    );
  });
}
