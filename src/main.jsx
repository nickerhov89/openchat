import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Campaigns } from "./campaigns.jsx";
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Bell,
  Bot,
  ChartNoAxesColumn,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  CircleUserRound,
  Clipboard,
  ExternalLink,
  Headphones,
  Inbox,
  LogOut,
  Menu,
  MessageCircle,
  MoreHorizontal,
  Paperclip,
  Plus,
  Search,
  Send,
  Settings2,
  Sparkles,
  Tag,
  Users,
  X,
} from "lucide-react";
import "./style.css";

const base = import.meta.env.BASE_URL;
const tabs = ["inbox", "metrics", "settings"];
const date = (time) =>
  new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long" }).format(
    time,
  );
const short = (time) =>
  new Intl.DateTimeFormat("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(time);
const money = (amount) =>
  new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "RUB",
    maximumFractionDigits: 0,
  }).format(amount || 0);
const statusLabel = { new: "Новый", open: "В работе", closed: "Закрыт" };
const outcomeLabel = {
  qualified: "Квалифицирован",
  meeting: "Встреча",
  won: "Выиграна",
  lost: "Потеряна",
};
const requestId = () => crypto.randomUUID().replaceAll("-", "");
const emptyInbox = { rows: [], counts: {} };
const channelName = {
  web: "Чат на сайте",
  telegram: "Telegram",
  vk: "ВКонтакте",
};
const person = (value) => value.name || "Посетитель";
const initials = (value) =>
  value
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0])
    .join("")
    .toUpperCase();
const shade = (value) =>
  Array.from(value).reduce((n, s) => n + s.charCodeAt(0), 0) % 5;

async function api(path, method = "GET", data, headers = {}) {
  const raw = data instanceof Blob;
  const response = await fetch(base + "api" + path, {
    method,
    headers: {
      ...(data
        ? {
            "Content-Type": raw
              ? "application/octet-stream"
              : "application/json",
          }
        : {}),
      ...headers,
    },
    ...(data ? { body: raw ? data : JSON.stringify(data) } : {}),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const error = Error(body.error || "Не удалось выполнить запрос");
    error.status = response.status;
    throw error;
  }
  return response.headers.get("Content-Type")?.includes("application/json")
    ? response.json()
    : response.blob();
}

function usePoll(path, delay = 2500, version = 0) {
  const [state, setState] = useState({ path: "", data: null, error: "" });
  useEffect(() => {
    if (!path) return;
    let active = true;
    let pending = false;
    const load = async () => {
      if (pending) return;
      pending = true;
      try {
        const data = await api(path);
        if (active) setState({ path, data, error: "" });
      } catch (error) {
        if (active)
          setState((previous) => ({
            path,
            data: previous.path === path ? previous.data : null,
            error: error.message,
          }));
      } finally {
        pending = false;
      }
    };
    void load();
    const timer = delay ? setInterval(load, delay) : null;
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [path, delay, version]);
  return state.path === path ? state : { data: null, error: "" };
}

function Avatar({ name, src, size = "normal" }) {
  const [failed, setFailed] = useState("");
  return (
    <span className={"avatar avatar-" + shade(name) + " avatar-" + size}>
      {src && failed !== src ? (
        <img src={src} alt="" onError={() => setFailed(src)} />
      ) : (
        initials(name)
      )}
    </span>
  );
}
function Brand() {
  return (
    <span className="brand">
      <span>
        <MessageCircle size={20} strokeWidth={2.6} />
      </span>
      <b>OpenChat</b>
    </span>
  );
}
function IconButton({ label, icon: Icon, onClick, className = "", children }) {
  return (
    <button
      className={"icon-button " + className}
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      {Icon ? <Icon size={18} /> : children}
    </button>
  );
}
function Empty({ title, children, icon: Icon = Inbox }) {
  return (
    <div className="empty">
      <span>
        <Icon size={25} />
      </span>
      <strong>{title}</strong>
      {children && <p>{children}</p>}
    </div>
  );
}

function App() {
  const [session, setSession] = useState(null);
  const [error, setError] = useState("");
  async function start() {
    try {
      let value = await api("/session");
      if (value.demo && !value.authenticated) {
        await api("/demo", "POST", {});
        value = await api("/session");
      }
      setSession(value);
    } catch (e) {
      setError(e.message);
    }
  }
  useEffect(() => {
    void start();
  }, []);
  if (!session)
    return (
      <div className="login-page">
        <Brand />
        {error || "Загружаем OpenChat…"}
      </div>
    );
  if (!session.authenticated)
    return (
      <main className="login-page">
        <div className="login-card">
          <Brand />
          <h1>Войти в OpenChat</h1>
          <p>Панель для работы с диалогами сайта.</p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setError("");
              try {
                await api(
                  "/login",
                  "POST",
                  Object.fromEntries(new FormData(e.currentTarget)),
                );
                await start();
              } catch (error) {
                setError(error.message);
              }
            }}
          >
            <label>
              Логин
              <input name="login" autoComplete="username" required />
            </label>
            <label>
              Пароль
              <input
                type="password"
                name="password"
                autoComplete="current-password"
                required
              />
            </label>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <button className="primary">
              Войти <ArrowRight size={16} />
            </button>
          </form>
        </div>
      </main>
    );
  return (
    <Workspace
      session={session}
      logout={async () => {
        await api("/team/logout", "POST", {});
        await start();
      }}
    />
  );
}

function Workspace({ session, logout }) {
  const [version, bump] = useState(0);
  const reload = () => bump((v) => v + 1);
  const { data: me, error: meError } = usePoll("/team/me", 30000, version);
  const [view, setView] = useState(() =>
    tabs.includes(location.hash.slice(1)) ? location.hash.slice(1) : "inbox",
  );
  const [filter, setFilter] = useState("all");
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState(
    new URLSearchParams(location.search).get("chat") || "",
  );
  const [mobileChat, setMobileChat] = useState(
    Boolean(new URLSearchParams(location.search).get("chat")),
  );
  const [details, setDetails] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [modal, setModal] = useState("");
  const listPath =
    view === "inbox"
      ? "/team/inbox?filter=" + filter + "&q=" + encodeURIComponent(q)
      : null;
  const { data: list, error: listError } = usePoll(listPath, 2500, version);
  const { data: chat, error: chatError } = usePoll(
    view === "inbox" && selected ? "/team/threads/" + selected : null,
    2200,
    version,
  );
  const { data: metrics } = usePoll(
    view === "metrics" ? "/team/metrics" : null,
    5000,
    version,
  );
  const inbox = list || emptyInbox;
  const seen = useRef("");
  useEffect(() => {
    if (view === "inbox" && inbox.rows.length && !selected)
      setSelected(inbox.rows[0].id);
  }, [view, inbox.rows, selected]);
  useEffect(() => {
    if (!chat || chat.thread.id !== selected) return;
    const key = selected + ":" + (chat.messages.at(-1)?.id || 0);
    if (seen.current !== key) {
      seen.current = key;
      void api("/team/threads/" + selected + "/read", "POST", {}).catch(
        () => {},
      );
    }
  }, [selected, chat]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 4500);
    return () => clearTimeout(timer);
  }, [notice]);

  async function action(path, method, data, message, headers) {
    try {
      const result = await api(path, method, data, headers);
      if (message) setNotice(message);
      reload();
      return result;
    } catch (error) {
      setNotice(error.message);
      throw error;
    }
  }
  function changeFilter(next) {
    setFilter(next);
    setSelected("");
    setMobileChat(false);
    setDetails(false);
  }
  function pick(id) {
    setSelected(id);
    setMobileChat(true);
    setDetails(false);
  }
  function choose(next) {
    setView(next);
    setNavOpen(false);
  }
  if (!me)
    return (
      <main className="login-page">
        <Brand />
        {meError || "Открываем рабочее пространство…"}
      </main>
    );
  const thread = chat?.thread;
  const path = thread ? "/team/threads/" + thread.id : "";
  const tabInfo = [
    ["all", "Все"],
    ["new", "Новые"],
    ["mine", "Мои"],
    ["closed", "Закрытые"],
    ...(me.settings.replyTarget ? [["overdue", "Просрочены"]] : []),
  ];
  return (
    <div
      className={
        "workspace " +
        (navOpen ? "nav-open " : "") +
        (mobileChat ? "chat-open " : "") +
        (details ? "details-open" : "")
      }
    >
      <aside className="rail">
        <div className="rail-top">
          <Brand />
          <IconButton
            label="Закрыть меню"
            icon={X}
            onClick={() => setNavOpen(false)}
            className="close-menu"
          />
        </div>
        <div className="organization">
          <div className="org-symbol">P</div>
          <div>
            <b>{me.settings.title}</b>
            <small>Рабочее пространство</small>
          </div>
          <ChevronDown size={14} />
        </div>
        <nav aria-label="Разделы">
          <button
            className={view === "inbox" ? "active" : ""}
            onClick={() => choose("inbox")}
          >
            <Inbox size={19} />
            Диалоги{" "}
            {inbox.counts.unseen > 0 && <span>{inbox.counts.unseen}</span>}
          </button>
          <button
            className={view === "metrics" ? "active" : ""}
            onClick={() => choose("metrics")}
          >
            <ChartNoAxesColumn size={19} />
            Аналитика
          </button>
          <button
            className={view === "settings" ? "active" : ""}
            onClick={() => choose("settings")}
          >
            <Settings2 size={19} />
            Настройки
          </button>
        </nav>
        <div className="rail-bottom">
          {session.demo && (
            <a
              className="demo-link"
              href={base + "demo-site"}
              target="_blank"
              rel="noreferrer"
            >
              <MessageCircle size={18} />
              <span>
                Открыть демо-сайт<small>Виджет посетителя</small>
              </span>
              <ExternalLink size={14} />
            </a>
          )}
          <div className="operator">
            <Avatar name={me.user.name} src={me.user.avatar} />
            <div>
              <b>{me.user.name}</b>
              <button
                className="presence"
                onClick={() =>
                  void action(
                    "/team/me",
                    "PATCH",
                    { available: !me.user.available },
                    session.demo
                      ? "Демо работает в онлайн-режиме"
                      : "Статус обновлён",
                  ).catch(() => {})
                }
              >
                <i className={me.user.available ? "" : "off"} />
                {me.user.available ? "На связи" : "Офлайн"}
                <ChevronDown size={12} />
              </button>
            </div>
            {!session.demo && (
              <IconButton label="Выйти" icon={LogOut} onClick={logout} />
            )}
          </div>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <IconButton
            className="mobile-menu"
            label="Открыть меню"
            icon={Menu}
            onClick={() => setNavOpen(true)}
          />
          <div className="breadcrumb">
            {view === "inbox"
              ? "Диалоги"
              : view === "metrics"
                ? "Аналитика"
                : "Настройки"}
            {view === "inbox" && (
              <>
                <ChevronRight size={14} />
                <span>Входящие</span>
              </>
            )}
          </div>
          <div className="top-actions">
            {session.demo && (
              <span className="demo-badge">
                <i />
                Демо
              </span>
            )}
            <IconButton
              label="Новые диалоги"
              icon={Bell}
              onClick={() => {
                choose("inbox");
                changeFilter("new");
              }}
            />
          </div>
        </header>
        {view === "inbox" && (
          <div className="inbox-layout">
            <section className="list-pane">
              <div className="list-top">
                <div className="list-title">
                  <h1>Входящие</h1>
                  <span>{inbox.rows.length}</span>
                </div>
                <label className="search">
                  <Search size={17} />
                  <input
                    value={q}
                    onChange={(e) => {
                      setQ(e.target.value);
                      setSelected("");
                    }}
                    placeholder="Поиск по диалогам"
                    aria-label="Поиск по диалогам"
                  />
                  {q && (
                    <IconButton
                      label="Очистить поиск"
                      icon={X}
                      onClick={() => {
                        setQ("");
                        setSelected("");
                      }}
                    />
                  )}
                </label>
                <div className="filters">
                  {tabInfo.map(([value, label]) => (
                    <button
                      key={value}
                      className={filter === value ? "active" : ""}
                      onClick={() => changeFilter(value)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="thread-list">
                {inbox.rows.map((row) => (
                  <button
                    className={
                      "thread-row " + (row.id === selected ? "selected" : "")
                    }
                    key={row.id}
                    onClick={() => pick(row.id)}
                  >
                    <Avatar name={person(row)} />
                    <span className="thread-body">
                      <b>{person(row)}</b>
                      <small>{row.last || "Диалог начат"}</small>
                      {row.tag && <span className="thread-tag">{row.tag}</span>}
                      {Boolean(row.overdue) && (
                        <span className="thread-tag reply-overdue">
                          Ждёт ответа
                        </span>
                      )}
                    </span>
                    <span className="thread-meta">
                      <time>{short(row.updated)}</time>
                      {row.status !== "closed" && row.unread > 0 && (
                        <i>{row.unread}</i>
                      )}
                    </span>
                  </button>
                ))}
                {!inbox.rows.length && (
                  <Empty title={listError || "Здесь пока пусто"}>
                    {q
                      ? "Измените поисковый запрос."
                      : "Новые сообщения с сайта появятся здесь."}
                  </Empty>
                )}
              </div>
              <div className="list-foot">
                <span className="web-dot" />
                <span>
                  {[
                    "Сайт",
                    me.integrations.telegramCustomers ? "Telegram" : "",
                    me.integrations.vk ? "ВКонтакте" : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </div>
            </section>
            {thread && thread.id === selected ? (
              <Conversation
                key={thread.id}
                chat={chat}
                path={path}
                me={me}
                action={action}
                onBack={() => {
                  setMobileChat(false);
                  setDetails(false);
                }}
                onDetails={() => setDetails(!details)}
                onContact={() => setModal("contact")}
              />
            ) : (
              <section className="conversation">
                <Empty title={chatError || "Выберите диалог"}>
                  Здесь будет переписка с посетителем.
                </Empty>
              </section>
            )}
            {thread && thread.id === selected && (
              <Details
                thread={thread}
                path={path}
                me={me}
                action={action}
                onEdit={() => setModal("contact")}
                onClose={() => setDetails(false)}
              />
            )}
          </div>
        )}
        {view === "metrics" && <Metrics data={metrics} />}
        {view === "settings" && (
          <Settings key={me.user.id} me={me} action={action} />
        )}
      </div>
      {notice && (
        <div className="toast" role="status">
          {notice}
          <IconButton
            label="Закрыть уведомление"
            icon={X}
            onClick={() => setNotice("")}
          />
        </div>
      )}
      {modal === "contact" && thread && (
        <div className="overlay">
          <form
            className="dialog"
            onSubmit={async (e) => {
              e.preventDefault();
              await action(
                path,
                "PATCH",
                Object.fromEntries(new FormData(e.currentTarget)),
                "Карточка сохранена",
              )
                .then(() => setModal(""))
                .catch(() => {});
            }}
          >
            <div className="dialog-top">
              <h2>Данные клиента</h2>
              <IconButton
                label="Закрыть"
                icon={X}
                onClick={() => setModal("")}
              />
            </div>
            <label>
              Имя
              <input name="name" defaultValue={thread.name} maxLength="140" />
            </label>
            <label>
              Контакт
              <input
                name="contact"
                defaultValue={thread.contact}
                placeholder="Email, телефон или @username"
                maxLength="140"
              />
            </label>
            <label>
              Тема
              <input name="topic" defaultValue={thread.topic} maxLength="140" />
            </label>
            <label>
              Тег
              <input name="tag" defaultValue={thread.tag} maxLength="140" />
            </label>
            <button className="primary">Сохранить</button>
          </form>
        </div>
      )}
    </div>
  );
}

function Conversation({
  chat,
  path,
  me,
  action,
  onBack,
  onDetails,
  onContact,
}) {
  const { thread, messages } = chat;
  const [message, setMessage] = useState("");
  const [note, setNote] = useState(false);
  const [templates, setTemplates] = useState(false);
  const [menu, setMenu] = useState(false);
  const [sending, setSending] = useState(false);
  const input = useRef(null);
  const history = useRef(null);
  const delivery = useRef(null);
  const lastId = messages.at(-1)?.id;
  useEffect(() => {
    const node = history.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [thread.id, lastId]);
  async function send(e) {
    e?.preventDefault();
    if (sending || !message.trim()) return;
    setSending(true);
    const value = message;
    if (delivery.current?.value !== value || delivery.current?.note !== note)
      delivery.current = { value, note, id: requestId() };
    try {
      await action(path + "/messages", "POST", {
        text: value,
        note,
        requestId: delivery.current.id,
      });
      setMessage("");
      delivery.current = null;
    } catch {
    } finally {
      setSending(false);
      input.current?.focus();
    }
  }
  async function download(entry) {
    const payload = await api(path + "/files/" + entry.file_id);
    const url = URL.createObjectURL(payload);
    const a = document.createElement("a");
    a.href = url;
    a.download = entry.body.replace(/^Файл: /, "");
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <section className="conversation">
      <div className="conversation-head">
        <IconButton
          label="К списку диалогов"
          icon={ArrowLeft}
          onClick={onBack}
          className="back"
        />
        <Avatar name={person(thread)} size="small" />
        <div className="conversation-title">
          <h2>{person(thread)}</h2>
          <div>
            <i className={"status-dot " + thread.status} />
            {statusLabel[thread.status]}
            <span>·</span>
            {channelName[thread.channel]}
          </div>
        </div>
        <div className="conversation-actions">
          {thread.status !== "closed" ? (
            <button
              className="subtle close-thread"
              onClick={() =>
                void action(
                  path,
                  "PATCH",
                  { status: "closed" },
                  "Диалог закрыт",
                ).catch(() => {})
              }
            >
              <CheckCheck size={16} />
              Закрыть
            </button>
          ) : (
            <button
              className="subtle close-thread"
              onClick={() =>
                void action(
                  path,
                  "PATCH",
                  { status: "open" },
                  "Диалог открыт",
                ).catch(() => {})
              }
            >
              Переоткрыть
            </button>
          )}
          <IconButton
            label="Карточка клиента"
            icon={CircleUserRound}
            onClick={onDetails}
            className="show-details"
          />
          <div className="menu-box">
            <IconButton
              icon={MoreHorizontal}
              label="Ещё действия"
              onClick={() => setMenu(!menu)}
            />
            {menu && (
              <div className="popup">
                <button
                  onClick={() => {
                    setMenu(false);
                    onContact();
                  }}
                >
                  Контакты и тег
                </button>
                <button
                  onClick={() => {
                    setMenu(false);
                    void action(
                      path,
                      "PATCH",
                      { assignee: me.user.id },
                      "Диалог назначен вам",
                    ).catch(() => {});
                  }}
                >
                  Взять себе
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
      <div
        className="messages"
        ref={history}
        role="log"
        aria-label="История диалога"
      >
        <div className="date-divider">
          <span />
          {date(thread.created)}
          <span />
        </div>
        {messages.map((entry) => (
          <div key={entry.id} className={"message-row " + entry.kind}>
            {entry.kind !== "operator" &&
              (entry.kind === "bot" ? (
                entry.avatar ? (
                  <Avatar name={entry.author} src={entry.avatar} size="tiny" />
                ) : (
                  <span className="message-bot">
                    <Bot size={17} />
                  </span>
                )
              ) : entry.kind === "visitor" ? (
                <Avatar name={entry.author} size="tiny" />
              ) : null)}
            <div className="message-wrap">
              {entry.kind !== "operator" && (
                <div className="message-author">
                  {entry.kind === "note"
                    ? "Заметка · " + entry.author
                    : entry.author}
                </div>
              )}
              <div className="message-content">
                {entry.file_id ? (
                  <button onClick={() => void download(entry).catch(() => {})}>
                    <Paperclip size={15} />
                    {entry.body.replace(/^Файл: /, "")}
                  </button>
                ) : (
                  entry.body
                )}
              </div>
              <time>
                {short(entry.ts)}
                {entry.kind === "operator" && <CheckCheck size={12} />}
              </time>
            </div>
            {entry.kind === "operator" && (
              <Avatar name={entry.author} src={entry.avatar} size="tiny" />
            )}
          </div>
        ))}
      </div>
      <div className={"composer " + (note ? "is-note" : "")}>
        <div className="composer-tabs">
          <button
            className={!note ? "active" : ""}
            onClick={() => setNote(false)}
          >
            Ответ
          </button>
          <button
            className={note ? "active" : ""}
            onClick={() => setNote(true)}
          >
            Заметка
          </button>
        </div>
        <form onSubmit={send}>
          <textarea
            ref={input}
            aria-label={note ? "Заметка" : "Ответ клиенту"}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={
              note
                ? "Внутренний комментарий для команды…"
                : "Напишите ответ клиенту…"
            }
            rows={2}
            maxLength={4000}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <div className="composer-foot">
            <div>
              {thread.channel === "web" && !note && me.attachments && (
                <label className="icon-button upload" title="Прикрепить файл">
                  <Paperclip size={18} />
                  <input
                    type="file"
                    aria-label="Прикрепить файл"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (file)
                        void action(
                          path + "/files",
                          "POST",
                          file,
                          "Файл отправлен",
                          { "X-File-Name": encodeURIComponent(file.name) },
                        ).catch(() => {});
                    }}
                  />
                </label>
              )}
              <IconButton
                label="Быстрые ответы"
                icon={Sparkles}
                onClick={() => setTemplates(!templates)}
              />
            </div>
            <button className="primary" disabled={sending || !message.trim()}>
              {note ? "Сохранить заметку" : "Отправить"}
              <Send size={15} />
            </button>
          </div>
        </form>
        {templates && (
          <div className="templates">
            <strong>Быстрые ответы</strong>
            {me.settings.replies.map((reply) => (
              <button
                key={reply}
                onClick={() => {
                  setMessage((value) => (value ? value + " " + reply : reply));
                  setTemplates(false);
                  input.current?.focus();
                }}
              >
                {reply}
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function Details({ thread, path, me, action, onEdit, onClose }) {
  const pending = ["queued", "sending"].includes(thread.crm_delivery?.status);
  return (
    <aside className="details">
      <div className="details-title">
        <h2>Карточка клиента</h2>
        <IconButton
          label="Закрыть карточку"
          icon={X}
          className="close-details"
          onClick={onClose}
        />
        <IconButton
          label="Редактировать карточку"
          icon={MoreHorizontal}
          onClick={onEdit}
        />
      </div>
      <section className="profile">
        <Avatar name={person(thread)} size="large" />
        <div>
          <h3>{person(thread)}</h3>
          <p>{thread.contact || "Контакт не оставлен"}</p>
        </div>
      </section>
      <div className="detail-sections">
        <section>
          <h3>Обращение</h3>
          <dl>
            <div>
              <dt>Тема</dt>
              <dd>{thread.topic || "Не указана"}</dd>
            </div>
            <div>
              <dt>Канал</dt>
              <dd>
                <span className="tag channel">
                  <i />
                  {channelName[thread.channel]}
                </span>
              </dd>
            </div>
            <div>
              <dt>Менеджер</dt>
              <dd>
                <select
                  aria-label="Назначить менеджера"
                  value={thread.assignee}
                  onChange={(e) =>
                    void action(
                      path,
                      "PATCH",
                      { assignee: e.target.value },
                      "Менеджер обновлён",
                    ).catch(() => {})
                  }
                >
                  <option value="">Не назначен</option>
                  {me.members.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name}
                    </option>
                  ))}
                </select>
              </dd>
            </div>
            <div>
              <dt>Тег</dt>
              <dd>
                {thread.tag ? (
                  <button className="tag" onClick={onEdit}>
                    {thread.tag}
                  </button>
                ) : (
                  <button className="text-button" onClick={onEdit}>
                    <Plus size={13} />
                    Добавить
                  </button>
                )}
              </dd>
            </div>
            {thread.rating > 0 && (
              <div>
                <dt>Оценка</dt>
                <dd>{thread.rating} из 5</dd>
              </div>
            )}
          </dl>
        </section>
        <section>
          <h3>Источник</h3>
          <dl>
            <div>
              <dt>Переход</dt>
              <dd>{thread.source || "Прямой"}</dd>
            </div>
            <div>
              <dt>Кампания</dt>
              <dd>{thread.campaign || "—"}</dd>
            </div>
            <div>
              <dt>Страница</dt>
              <dd className="monospace">{thread.path}</dd>
            </div>
          </dl>
        </section>
        {thread.qualifiers?.length > 0 && (
          <section>
            <h3>Ответы на вопросы бота</h3>
            <div className="qualification">
              {thread.qualifiers.map((item, i) => (
                <div key={i}>
                  <small>{item.question}</small>
                  <p>{item.answer}</p>
                </div>
              ))}
            </div>
          </section>
        )}
        <section className="crm">
          <h3>
            <ArrowDownLeft size={15} />
            OpenCRM
          </h3>
          {thread.crm_id ? (
            <>
              <p>Заявка №{thread.crm_id}</p>
              {thread.deal_id && (
                <p>
                  Сделка №{thread.deal_id} ·{" "}
                  {outcomeLabel[thread.outcome] || "Открыта"}
                </p>
              )}
              {thread.outcome === "won" && (
                <strong>{money(thread.amount)}</strong>
              )}
              {me.demo && thread.outcome !== "won" && (
                <button
                  className="subtle"
                  onClick={() =>
                    void action(
                      path + "/demo-sale",
                      "POST",
                      {},
                      "Демо-сделка выиграна",
                    ).catch(() => {})
                  }
                >
                  Показать выигранную сделку <ArrowUpRight size={14} />
                </button>
              )}
            </>
          ) : (
            <>
              <p>
                {pending
                  ? "Отправляем заявку…"
                  : thread.crm_delivery?.status === "failed"
                    ? thread.crm_delivery.error
                    : "Передайте контакт и историю диалога в CRM."}
              </p>
              <button
                type="button"
                className="primary"
                disabled={pending || (!me.demo && !me.integrations.crm)}
                onClick={() =>
                  void action(
                    path +
                      (thread.crm_delivery?.status === "failed"
                        ? "/retry"
                        : "/crm"),
                    "POST",
                    {},
                    me.demo
                      ? "Создана демо-заявка"
                      : "Заявка поставлена в очередь",
                  ).catch(() => {})
                }
              >
                {thread.crm_delivery?.status === "failed"
                  ? "Повторить отправку"
                  : "Создать лид"}
                <ArrowUpRight size={15} />
              </button>
            </>
          )}
        </section>
      </div>
    </aside>
  );
}

function Metrics({ data }) {
  return (
    <section className="scroll-view">
      <div className="page-title">
        <h1>Аналитика диалогов</h1>
        <p>Последние 7 дней</p>
      </div>
      <div className="metric-grid">
        {[
          ["Диалоги", data?.threads, MessageCircle],
          ["Лиды в CRM", data?.leads, Users],
          ["Выигранные сделки", data?.won, CheckCheck],
          ["Сумма сделок", data ? money(data.amount) : null, ChartNoAxesColumn],
          [
            "Средний первый ответ",
            data?.responseMs == null
              ? "—"
              : Math.max(1, Math.round(data.responseMs / 1000)) + " сек",
            Headphones,
          ],
          [
            "Оценка диалога",
            data?.satisfaction == null
              ? "—"
              : data.satisfaction.toFixed(1) + " / 5",
            Sparkles,
          ],
        ].map(([label, value, Icon]) => (
          <div className="metric" key={label}>
            <span>
              <Icon size={19} />
            </span>
            <strong>{value ?? "—"}</strong>
            <p>{label}</p>
          </div>
        ))}
      </div>
      <div className="table-card">
        <h2>Лиды и сделки по источникам</h2>
        <table>
          <thead>
            <tr>
              <th>Источник</th>
              <th>Диалоги</th>
              <th>Лиды</th>
              <th>Сделки</th>
              <th>Сумма сделок</th>
            </tr>
          </thead>
          <tbody>
            {data?.sources.map((source) => (
              <tr key={source.name}>
                <td>{source.name}</td>
                <td>{source.threads}</td>
                <td>{source.leads}</td>
                <td>{source.won}</td>
                <td>{money(source.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="table-card">
        <h2>
          На сайте сейчас{" "}
          <span className="tag channel">{data?.online ?? 0}</span>
        </h2>
        {data?.visitors.length ? (
          <table>
            <thead>
              <tr>
                <th>Страница</th>
                <th>Источник</th>
                <th>Последняя активность</th>
              </tr>
            </thead>
            <tbody>
              {data.visitors.map((visitor, i) => (
                <tr key={i}>
                  <td className="monospace">{visitor.path}</td>
                  <td>{visitor.source || "Прямой переход"}</td>
                  <td>{short(visitor.ts)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted">Посетителей с активным виджетом нет.</p>
        )}
      </div>
    </section>
  );
}

function AvatarEditor({ owner, name, avatar, action }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(file) {
    setError("");
    setBusy(true);
    try {
      let image = "";
      if (file) {
        if (
          !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
          file.size > 8 * 1024 * 1024
        )
          throw Error("Выберите JPEG, PNG или WebP до 8 МБ");
        const bitmap = await createImageBitmap(file);
        try {
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 128;
          const context = canvas.getContext("2d");
          const side = Math.min(bitmap.width, bitmap.height);
          context.fillStyle = "#ffffff";
          context.fillRect(0, 0, 128, 128);
          context.drawImage(
            bitmap,
            (bitmap.width - side) / 2,
            (bitmap.height - side) / 2,
            side,
            side,
            0,
            0,
            128,
            128,
          );
          image = canvas.toDataURL("image/jpeg", 0.78).split(",")[1];
        } finally {
          bitmap.close();
        }
      }
      await action(
        "/team/avatars/" + owner,
        "PUT",
        { image },
        "Аватар обновлён",
      );
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="avatar-editor">
      <Avatar name={name} src={avatar} />
      <label>
        Фото для {name}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          disabled={busy}
          onChange={(event) => {
            const file = event.target.files[0];
            event.target.value = "";
            if (file) void save(file);
          }}
        />
      </label>
      {avatar && (
        <button
          className="subtle"
          type="button"
          disabled={busy}
          onClick={() => void save(null)}
        >
          Убрать фото
        </button>
      )}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}

function QualificationEditor({ steps, onChange }) {
  function edit(index, changes) {
    onChange(
      steps.map((step, i) => (i === index ? { ...step, ...changes } : step)),
    );
  }
  function remove(index) {
    onChange(
      steps
        .filter((_, i) => i !== index)
        .map((step) => ({
          ...step,
          targets: step.targets.map((target) =>
            target === index
              ? ""
              : Number.isInteger(target) && target > index
                ? target - 1
                : target,
          ),
        })),
    );
  }
  return (
    <section className="qualification-editor">
      <h3>Сценарий подбора решения</h3>
      {steps.map((step, index) => (
        <div className="flow-step" key={index}>
          <label>
            Вопрос {index + 1}
            <input
              required
              maxLength={350}
              value={step.question}
              onChange={(event) =>
                edit(index, { question: event.target.value })
              }
            />
          </label>
          {step.options.map((option, choice) => (
            <div className="flow-choice" key={choice}>
              <input
                required
                maxLength={100}
                aria-label="Вариант ответа"
                value={option}
                onChange={(event) =>
                  edit(index, {
                    options: step.options.map((item, i) =>
                      i === choice ? event.target.value : item,
                    ),
                  })
                }
              />
              <select
                aria-label="Переход после ответа"
                value={step.targets[choice] ?? ""}
                onChange={(event) => {
                  const target = event.target.value;
                  const targets = step.options.map((_, i) =>
                    i === choice
                      ? /^\d+$/.test(target)
                        ? Number(target)
                        : target
                      : (step.targets[i] ?? ""),
                  );
                  edit(index, { targets });
                }}
              >
                <option value="">Дальше по порядку</option>
                {steps.map(
                  (_, i) =>
                    i > index && (
                      <option key={i} value={i}>
                        К вопросу {i + 1}
                      </option>
                    ),
                )}
                <option value="handoff">Передать менеджеру</option>
                <option value="book">Предложить запись</option>
              </select>
              <button
                type="button"
                className="subtle"
                aria-label="Удалить вариант"
                onClick={() =>
                  edit(index, {
                    options: step.options.filter((_, i) => i !== choice),
                    targets: step.options
                      .map((_, i) => step.targets[i] ?? "")
                      .filter((_, i) => i !== choice),
                  })
                }
              >
                ×
              </button>
            </div>
          ))}
          <div className="flow-actions">
            <button
              type="button"
              className="subtle"
              disabled={step.options.length >= 6}
              onClick={() => edit(index, { options: [...step.options, ""] })}
            >
              Добавить вариант
            </button>
            <button
              type="button"
              className="subtle"
              onClick={() => remove(index)}
            >
              Удалить вопрос
            </button>
          </div>
        </div>
      ))}
      <button
        type="button"
        className="subtle"
        disabled={steps.length >= 8}
        onClick={() =>
          onChange([...steps, { question: "", options: [], targets: [] }])
        }
      >
        Добавить вопрос
      </button>
    </section>
  );
}

function Settings({ me, action }) {
  const [tab, setTab] = useState("widget");
  const [copied, setCopied] = useState(false);
  const cfg = me.settings;
  const [steps, setSteps] = useState(() =>
    cfg.intake.map((entry) => ({ ...entry, targets: entry.targets || [] })),
  );
  const [knowledge, setKnowledge] = useState(cfg.knowledge);
  const editable = me.user.role === "admin";
  const widgetCode =
    '<script defer src="' +
    location.origin +
    base.replace(/\/$/, "") +
    '/embed.js"></script>';
  async function save(e) {
    e.preventDefault();
    const form = Object.fromEntries(new FormData(e.currentTarget));
    if (tab === "widget") {
      form.inviteDelay = Number(form.inviteDelay);
      form.quick = form.quick
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
    }
    if (tab === "automation") {
      form.bot = form.bot === "on";
      form.autoLead = form.autoLead === "on";
      form.autoAssign = form.autoAssign === "on";
      form.replyTarget = Number(form.replyTarget);
      form.maxOpenChats = Number(form.maxOpenChats);
      form.rules = form.rules
        .split("\n")
        .map((line) => {
          const i = line.indexOf(" → ");
          return i < 0
            ? null
            : { keywords: line.slice(0, i), answer: line.slice(i + 3) };
        })
        .filter(Boolean);
      form.replies = form.replies.split("\n").filter(Boolean);
      form.intake = steps;
      form.knowledge = knowledge;
    }
    await action("/team/settings", "PUT", form, "Настройки сохранены").catch(
      () => {},
    );
  }
  return (
    <section className="scroll-view">
      <div className="page-title">
        <h1>Настройки</h1>
        <p>Виджет, автоматизация и подключение команды</p>
      </div>
      <div className="settings-tabs">
        {[
          ["widget", "Виджет"],
          ["automation", "Автоматизация"],
          ["campaigns", "Сценарии"],
          ["team", "Команда"],
          ["integrations", "Интеграции"],
        ].map(([id, label]) => (
          <button
            className={tab === id ? "active" : ""}
            key={id}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "widget" && (
        <div className="config-grid">
          <div className="config-card">
            <h2>Виджет на сайте</h2>
            <form onSubmit={save}>
              <fieldset disabled={!editable}>
                <label>
                  Название чата
                  <input name="title" defaultValue={cfg.title} required />
                </label>
                <label>
                  Приветствие
                  <textarea name="greeting" defaultValue={cfg.greeting} />
                </label>
                <label>
                  Сообщение вне рабочего времени
                  <textarea name="offline" defaultValue={cfg.offline} />
                </label>
                <label>
                  Текст приглашения
                  <input name="invite" defaultValue={cfg.invite} />
                </label>
                <div className="form-pair">
                  <label>
                    Задержка, сек
                    <input
                      name="inviteDelay"
                      type="number"
                      min="0"
                      max="300"
                      defaultValue={cfg.inviteDelay}
                    />
                  </label>
                  <label>
                    Цвет
                    <input name="color" type="color" defaultValue={cfg.color} />
                  </label>
                </div>
                <label>
                  Показывать приглашение на страницах с префиксом
                  <input
                    name="invitePath"
                    defaultValue={cfg.invitePath}
                    placeholder="/pricing"
                  />
                </label>
                <label>
                  Кнопки быстрого старта, по одной на строку
                  <textarea
                    name="quick"
                    rows={3}
                    defaultValue={cfg.quick.join("\n")}
                  />
                </label>
                <div className="form-pair">
                  <label>
                    Открываемся
                    <input
                      name="scheduleStart"
                      type="time"
                      defaultValue={cfg.scheduleStart}
                    />
                  </label>
                  <label>
                    Закрываемся
                    <input
                      name="scheduleEnd"
                      type="time"
                      defaultValue={cfg.scheduleEnd}
                    />
                  </label>
                </div>
                <label>
                  Часовой пояс
                  <input name="timezone" defaultValue={cfg.timezone} />
                </label>
                <button className="primary">Сохранить</button>
              </fieldset>
            </form>
          </div>
          <div className="config-card">
            <h2>Установка</h2>
            <p>
              Вставьте тег перед закрывающим тегом body на разрешённом сайте.
            </p>
            <pre>{widgetCode}</pre>
            <button
              className="subtle"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(widgetCode);
                  setCopied(true);
                } catch {
                  setCopied(false);
                }
              }}
            >
              <Clipboard size={16} />
              {copied ? "Скопировано" : "Скопировать код"}
            </button>
            <h3>Разрешённые сайты</h3>
            <ul>
              {me.origins.map((origin) => (
                <li key={origin}>{origin}</li>
              ))}
            </ul>
            {me.demo && (
              <a
                className="text-button"
                href={base + "demo-site"}
                target="_blank"
                rel="noreferrer"
              >
                Проверить виджет <ArrowUpRight size={14} />
              </a>
            )}
          </div>
        </div>
      )}
      {tab === "campaigns" && (
        <Campaigns
          settings={cfg}
          templates={me.campaignTemplates}
          editable={editable}
          read={api}
          save={(data) =>
            action("/team/settings", "PUT", data, "Сценарии сохранены")
          }
          Editor={QualificationEditor}
        />
      )}
      {tab === "automation" && (
        <div className="config-card">
          <h2>Автоответы и передача заявки</h2>
          <form onSubmit={save}>
            <fieldset disabled={!editable}>
              <label className="check">
                <input name="bot" type="checkbox" defaultChecked={cfg.bot} />
                Автоответчик до подключения оператора
              </label>
              <label className="check">
                <input
                  name="autoLead"
                  type="checkbox"
                  defaultChecked={cfg.autoLead}
                />
                Создавать лид после сохранения контакта
              </label>
              <label className="check">
                <input
                  name="autoAssign"
                  type="checkbox"
                  defaultChecked={cfg.autoAssign}
                />
                Назначать свободного оператора при передаче диалога
              </label>
              <label>
                Срок ответа оператора, минут
                <input
                  name="replyTarget"
                  type="number"
                  min="0"
                  max="1440"
                  defaultValue={cfg.replyTarget}
                  required
                />
                <small>
                  Просрочка появится во входящих. Ноль отключает срок.
                </small>
              </label>
              <label>
                Лимит активных диалогов на оператора
                <input
                  name="maxOpenChats"
                  type="number"
                  min="0"
                  max="100"
                  defaultValue={cfg.maxOpenChats}
                  required
                />
                <small>
                  Учитывается при автоназначении. Ноль означает без лимита.
                </small>
              </label>
              <label>
                Правила бота
                <textarea
                  name="rules"
                  rows={7}
                  defaultValue={cfg.rules
                    .map((r) => r.keywords + " → " + r.answer)
                    .join("\n")}
                />
                <small>
                  Одна строка на правило. Ключевые слова через запятую, затем
                  стрелка → и ответ.
                </small>
              </label>
              <label>
                Имя бота
                <input
                  name="botName"
                  required
                  maxLength={55}
                  defaultValue={cfg.botName}
                />
              </label>
              <label>
                Страница запуска подбора
                <input
                  name="qualificationPath"
                  placeholder="/pricing"
                  defaultValue={cfg.qualificationPath}
                />
                <small>
                  Сценарий запустится после первого сообщения на этой странице.
                  Везде доступна кнопка «Подобрать решение».
                </small>
              </label>
              <label>
                Ссылка на календарь для записи
                <input
                  name="bookingUrl"
                  type="url"
                  placeholder="https://..."
                  defaultValue={cfg.bookingUrl}
                />
              </label>
              <QualificationEditor steps={steps} onChange={setSteps} />
              <section className="qualification-editor">
                <h3>База знаний</h3>
                {knowledge.map((entry, index) => (
                  <div className="flow-step" key={index}>
                    <label>
                      Что может спросить клиент
                      <input
                        required
                        maxLength={250}
                        value={entry.question}
                        onChange={(event) =>
                          setKnowledge(
                            knowledge.map((item, i) =>
                              i === index
                                ? { ...item, question: event.target.value }
                                : item,
                            ),
                          )
                        }
                      />
                    </label>
                    <label>
                      Ответ
                      <textarea
                        required
                        maxLength={800}
                        value={entry.answer}
                        onChange={(event) =>
                          setKnowledge(
                            knowledge.map((item, i) =>
                              i === index
                                ? { ...item, answer: event.target.value }
                                : item,
                            ),
                          )
                        }
                      />
                    </label>
                    <button
                      type="button"
                      className="subtle"
                      onClick={() =>
                        setKnowledge(knowledge.filter((_, i) => i !== index))
                      }
                    >
                      Удалить ответ
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className="subtle"
                  disabled={knowledge.length >= 30}
                  onClick={() =>
                    setKnowledge([...knowledge, { question: "", answer: "" }])
                  }
                >
                  Добавить ответ
                </button>
              </section>
              <label>
                Быстрые ответы для команды
                <textarea
                  name="replies"
                  rows={4}
                  defaultValue={cfg.replies.join("\n")}
                />
              </label>
              <button className="primary">Сохранить</button>
            </fieldset>
          </form>
          {editable && (
            <AvatarEditor
              owner="bot"
              name={cfg.botName}
              avatar={me.botAvatar}
              action={action}
            />
          )}
        </div>
      )}
      {tab === "team" && (
        <div className="config-grid">
          <div className="config-card">
            <h2>Операторы</h2>
            {me.members.map((member) => (
              <div key={member.id} className="member">
                <Avatar name={member.name} src={member.avatar} />
                <div>
                  <b>{member.name}</b>
                  <small>
                    {member.role === "admin" ? "Администратор" : "Оператор"}
                  </small>
                </div>
                {!me.demo && editable && member.role === "operator" && (
                  <button
                    className="subtle"
                    onClick={() => {
                      if (confirm("Закрыть доступ этому оператору?"))
                        void action(
                          "/team/agents/" + member.id,
                          "DELETE",
                          {},
                          "Доступ закрыт",
                        ).catch(() => {});
                    }}
                  >
                    Удалить
                  </button>
                )}
              </div>
            ))}
            {me.members
              .filter((member) => editable || member.id === me.user.id)
              .map((member) => (
                <AvatarEditor
                  key={member.id}
                  owner={member.id}
                  name={member.name}
                  avatar={member.avatar}
                  action={action}
                />
              ))}
          </div>
          {!me.demo && editable && (
            <div className="config-card">
              <h2>Добавить оператора</h2>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  await action(
                    "/team/agents",
                    "POST",
                    Object.fromEntries(new FormData(form)),
                    "Оператор добавлен",
                  )
                    .then(() => form.reset())
                    .catch(() => {});
                }}
              >
                <label>
                  Имя
                  <input name="name" required />
                </label>
                <label>
                  Логин
                  <input name="login" required />
                </label>
                <label>
                  Пароль
                  <input
                    type="password"
                    name="password"
                    minLength={12}
                    required
                    autoComplete="new-password"
                  />
                </label>
                <button className="primary">Добавить</button>
              </form>
            </div>
          )}
        </div>
      )}
      {tab === "integrations" && (
        <div className="config-grid">
          {[
            [
              "Telegram для операторов",
              "Уведомления и ответ реплаем из закрытого чата.",
              me.integrations.telegram,
            ],
            [
              "Telegram для клиентов",
              "Личные сообщения боту попадают в общую очередь.",
              me.integrations.telegramCustomers,
            ],
            [
              "ВКонтакте",
              "Сообщения сообщества и ответы из общей очереди.",
              me.integrations.vk,
            ],
            [
              "OpenCRM",
              "Заявка с контактами, источником и историей диалога.",
              me.integrations.crm,
            ],
            [
              "OpenMetrika",
              "События воронки по идентификатору посетителя.",
              me.integrations.metrika,
            ],
            [
              "Вебхук событий",
              "Подписанные события начала диалога, получения контакта и закрытия.",
              me.integrations.events,
            ],
          ].map(([label, description, on]) => (
            <div className="config-card" key={label}>
              <h2>{label}</h2>
              <p>{description}</p>
              <span className={"tag " + (on ? "channel" : "")}>
                {on
                  ? "Подключено"
                  : me.demo
                    ? "Доступно в самохостинге"
                    : "Настраивается на сервере"}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

createRoot(document.getElementById("root")).render(<App />);
