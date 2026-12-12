import { useEffect, useState } from "react";

function CampaignPreview({ rule, read }) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [path, setPath] = useState(rule.path || "/");
  const [online, setOnline] = useState(rule.availability !== "offline");
  const [enabledEvent, setEnabledEvent] = useState(Boolean(rule.event));
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  async function simulate(useAnswer) {
    setBusy(true);
    setError("");
    try {
      setResult(
        await read("/team/campaigns/preview", "POST", {
          rule,
          meta: { path, source: rule.source, campaign: rule.utm },
          signals: {
            seconds: rule.delay,
            scroll: rule.depth,
            events: enabledEvent ? [rule.event] : [],
          },
          online,
          step: useAnswer ? result?.next : undefined,
          answer: useAnswer ? answer : undefined,
        }),
      );
      setAnswer("");
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="flow-step" aria-label="Предпросмотр сценария">
      <h3>Предпросмотр</h3>
      <div className="form-pair">
        <label>
          Путь для проверки
          <input
            value={path}
            onChange={(event) => setPath(event.target.value)}
          />
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={online}
            onChange={(event) => setOnline(event.target.checked)}
          />{" "}
          Операторы онлайн
        </label>
      </div>
      {rule.event && (
        <label className="check">
          <input
            type="checkbox"
            checked={enabledEvent}
            onChange={(event) => setEnabledEvent(event.target.checked)}
          />{" "}
          Событие произошло
        </label>
      )}
      <button
        type="button"
        className="subtle"
        disabled={busy}
        onClick={() => void simulate(false)}
      >
        Проверить запуск
      </button>
      {error && <small role="alert">{error}</small>}
      {result && (
        <p role="status">
          {result.matches
            ? "Правило сработало"
            : "Посетитель не подходит под условия показа"}
        </p>
      )}
      {result?.matches && (
        <>
          <p>{rule.prompt}</p>
          {result.question ? (
            <>
              <b>{result.question.question}</b>
              <label>
                Ответ посетителя
                {result.question.options.length ? (
                  <select
                    value={answer}
                    onChange={(event) => setAnswer(event.target.value)}
                  >
                    <option value="">Выбрать вариант</option>
                    {result.question.options.map((item) => (
                      <option key={item}>{item}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    maxLength={350}
                    value={answer}
                    onChange={(event) => setAnswer(event.target.value)}
                  />
                )}
              </label>
              <button
                type="button"
                className="subtle"
                disabled={busy || !answer.trim()}
                onClick={() => void simulate(true)}
              >
                Ответить
              </button>
            </>
          ) : (
            <p>
              {result.next === "book" && result.canBook
                ? "Бот предложит выбрать время в календаре"
                : "Бот передаст ответы оператору"}
            </p>
          )}
        </>
      )}
    </section>
  );
}

export function Campaigns({
  settings,
  templates,
  editable,
  save,
  read,
  Editor,
}) {
  const [rules, setRules] = useState(settings.campaigns);
  const [selected, setSelected] = useState("");
  const [templateId, setTemplateId] = useState(templates[0].id);
  const [report, setReport] = useState(null);
  const [reportError, setReportError] = useState("");
  const [saving, setSaving] = useState(false);
  const rule = rules.find(({ id }) => id === selected);
  const reloadReport = () =>
    read("/team/campaigns/report")
      .then((rows) => {
        setReport(rows);
        setReportError("");
      })
      .catch((failure) => setReportError(failure.message));
  useEffect(() => {
    void reloadReport();
  }, []);

  function add() {
    const template = templates.find(({ id }) => id === templateId);
    const id = crypto.randomUUID().replaceAll("-", "");
    setRules([
      ...rules,
      {
        id,
        template: template.id,
        name: template.name,
        prompt: template.prompt,
        button: template.button,
        path: "",
        source: "",
        utm: "",
        event: "",
        delay: 20,
        depth: 50,
        availability: "any",
        trigger: "delay",
        display: "invite",
        control: 10,
        enabled: false,
      },
    ]);
    setSelected(id);
  }
  function edit(key, value) {
    setRules(
      rules.map((item) =>
        item.id === selected ? { ...item, [key]: value } : item,
      ),
    );
  }
  function stepPriority(direction) {
    const index = rules.findIndex(({ id }) => id === selected);
    const reordered = [...rules];
    [reordered[index], reordered[index + direction]] = [
      reordered[index + direction],
      reordered[index],
    ];
    setRules(reordered);
  }
  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    try {
      await save({ campaigns: rules });
      await reloadReport();
    } catch {
      // The settings panel shows errors from save.
    } finally {
      setSaving(false);
    }
  }
  const template = templates.find(({ id }) => id === rule?.template);
  const templateFlow =
    template?.questions.map((question) => ({
      question,
      options: [],
      targets: [],
    })) || settings.intake;
  if (template?.id === "demo" && settings.bookingUrl)
    templateFlow.push({
      question: "Подойдёт встреча с командой?",
      options: ["Выбрать время", "Связаться с менеджером"],
      targets: ["book", "handoff"],
    });
  return (
    <div className="config-grid campaign-grid">
      <div className="config-card">
        <h2>Проактивные сценарии</h2>
        <form onSubmit={submit}>
          <fieldset disabled={!editable || saving}>
            <label>
              Шаблон
              <select
                value={templateId}
                onChange={(event) => setTemplateId(event.target.value)}
              >
                {templates.map(({ id, name }) => (
                  <option value={id} key={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="subtle"
              type="button"
              disabled={rules.length >= 12}
              onClick={add}
            >
              Создать из шаблона
            </button>
            {rules.length > 0 && (
              <label>
                Сценарий
                <select
                  value={selected}
                  onChange={(event) => setSelected(event.target.value)}
                >
                  <option value="">Выберите сценарий</option>
                  {rules.map((item, index) => (
                    <option value={item.id} key={item.id}>
                      {index + 1}. {item.name}
                      {item.enabled ? "" : " (черновик)"}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {rule && (
              <>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={rule.enabled}
                    onChange={(event) => edit("enabled", event.target.checked)}
                  />{" "}
                  Показывать посетителям
                </label>
                <label>
                  Название
                  <input
                    required
                    maxLength={80}
                    value={rule.name}
                    onChange={(event) => edit("name", event.target.value)}
                  />
                </label>
                <label>
                  Первая реплика
                  <textarea
                    required
                    maxLength={250}
                    value={rule.prompt}
                    onChange={(event) => edit("prompt", event.target.value)}
                  />
                </label>
                <label>
                  Кнопка
                  <input
                    required
                    maxLength={60}
                    value={rule.button}
                    onChange={(event) => edit("button", event.target.value)}
                  />
                </label>
                <div className="form-pair">
                  <label>
                    Условие запуска
                    <select
                      value={rule.trigger}
                      onChange={(event) => edit("trigger", event.target.value)}
                    >
                      <option value="delay">Время на странице</option>
                      <option value="scroll">Глубина прокрутки</option>
                      <option value="event">Событие сайта</option>
                    </select>
                  </label>
                  <label>
                    Задержка, секунды
                    <input
                      type="number"
                      min={0}
                      max={300}
                      required
                      value={rule.delay}
                      onChange={(event) =>
                        edit("delay", Number(event.target.value))
                      }
                    />
                  </label>
                </div>
                {rule.trigger === "scroll" && (
                  <label>
                    Прокрутка, %
                    <input
                      type="number"
                      min={1}
                      max={100}
                      required
                      value={rule.depth}
                      onChange={(event) =>
                        edit("depth", Number(event.target.value))
                      }
                    />
                  </label>
                )}
                {rule.trigger === "event" && (
                  <label>
                    Имя события
                    <input
                      required
                      maxLength={40}
                      value={rule.event}
                      onChange={(event) => edit("event", event.target.value)}
                      placeholder="form_paused"
                    />
                  </label>
                )}
                <div className="form-pair">
                  <label>
                    Префикс страницы
                    <input
                      placeholder="/pricing"
                      value={rule.path}
                      onChange={(event) => edit("path", event.target.value)}
                    />
                  </label>
                  <label>
                    Доступность команды
                    <select
                      value={rule.availability}
                      onChange={(event) =>
                        edit("availability", event.target.value)
                      }
                    >
                      <option value="any">Любая</option>
                      <option value="online">Онлайн</option>
                      <option value="offline">Офлайн</option>
                    </select>
                  </label>
                </div>
                <div className="form-pair">
                  <label>
                    UTM source
                    <input
                      value={rule.source}
                      onChange={(event) => edit("source", event.target.value)}
                    />
                  </label>
                  <label>
                    UTM campaign
                    <input
                      value={rule.utm}
                      onChange={(event) => edit("utm", event.target.value)}
                    />
                  </label>
                </div>
                <div className="form-pair">
                  <label>
                    Как показывать
                    <select
                      value={rule.display}
                      onChange={(event) => edit("display", event.target.value)}
                    >
                      <option value="invite">
                        Приглашение рядом с кнопкой
                      </option>
                      <option value="open">Открыть чат</option>
                    </select>
                  </label>
                  <label>
                    Не показывать контрольной группе, %
                    <input
                      type="number"
                      min={0}
                      max={50}
                      required
                      value={rule.control}
                      onChange={(event) =>
                        edit("control", Number(event.target.value))
                      }
                    />
                  </label>
                </div>
                <Editor
                  steps={
                    rule.flow ||
                    templateFlow.map((entry) => ({
                      ...entry,
                      targets: entry.targets || [],
                    }))
                  }
                  onChange={(flow) => edit("flow", flow)}
                />
                <div className="flow-actions">
                  <button
                    className="subtle"
                    type="button"
                    disabled={rule === rules[0]}
                    onClick={() => stepPriority(-1)}
                  >
                    Выше
                  </button>
                  <button
                    className="subtle"
                    type="button"
                    disabled={rule === rules.at(-1)}
                    onClick={() => stepPriority(1)}
                  >
                    Ниже
                  </button>
                  <button
                    className="subtle"
                    type="button"
                    onClick={() => {
                      setRules(rules.filter((item) => item.id !== selected));
                      setSelected("");
                    }}
                  >
                    Удалить сценарий
                  </button>
                </div>
              </>
            )}
            <button className="primary">Сохранить сценарии</button>
          </fieldset>
        </form>
      </div>
      <div className="config-card">
        {rule && editable && (
          <CampaignPreview key={selected} rule={rule} read={read} />
        )}
        <h2>Результаты за 30 дней</h2>
        {reportError && <small role="alert">{reportError}</small>}
        <button
          type="button"
          className="subtle"
          onClick={() => void reloadReport()}
        >
          Обновить отчёт
        </button>
        {report?.length ? (
          <div className="campaign-report">
            <table>
              <thead>
                <tr>
                  <th>Сценарий</th>
                  <th>Группа</th>
                  <th>Визиты</th>
                  <th>Чаты</th>
                  <th>Контакты</th>
                  <th>Целевые</th>
                  <th>Встречи</th>
                </tr>
              </thead>
              <tbody>
                {report.map((row) => (
                  <tr key={[row.rule, row.label, row.control].join(":")}>
                    <td>{row.label}</td>
                    <td>{row.control ? "Контроль" : "Приглашение"}</td>
                    <td>{row.eligible}</td>
                    <td>{row.chats}</td>
                    <td>{row.contacts}</td>
                    <td>{row.qualified}</td>
                    <td>{row.meetings}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          report && (
            <p>
              Здесь будут результаты, когда посетители подойдут под условия
              запуска.
            </p>
          )
        )}
      </div>
    </div>
  );
}
