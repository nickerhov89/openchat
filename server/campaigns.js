import { hash, text } from "./store.js";
import { cleanIntake } from "./qualification.js";

export const campaignTemplates = [
  {
    id: "price",
    name: "Расчёт стоимости",
    prompt: "Подсказать, сколько это будет стоить для вашей задачи?",
    button: "Рассчитать стоимость",
    questions: [
      "Что вам нужно?",
      "Какой объём или количество вы рассматриваете?",
      "К какому сроку нужен результат?",
    ],
  },
  {
    id: "demo",
    name: "Запись на демо",
    prompt: "Показать, как это работает на вашем примере?",
    button: "Записаться на демо",
    questions: ["Что вы хотите увидеть на демо?", "Когда планируете начать?"],
  },
  {
    id: "select",
    name: "Подбор решения",
    prompt: "Помочь выбрать подходящий вариант?",
    button: "Подобрать вариант",
    questions: [
      "Какую задачу хотите решить?",
      "Что для вас обязательно в решении?",
    ],
  },
  {
    id: "callback",
    name: "Обратный звонок",
    prompt: "Хотите, чтобы специалист вам перезвонил?",
    button: "Заказать звонок",
    questions: [
      "Когда вам удобно принять звонок? Укажите время и часовой пояс.",
    ],
  },
  {
    id: "form",
    name: "Помощь с заявкой",
    prompt: "Возник вопрос с заявкой? Помогу разобраться.",
    button: "Помогите с заявкой",
    questions: ["На каком шаге возник вопрос?"],
  },
  {
    id: "support",
    name: "Поддержка",
    prompt: "Подсказать, как решить ваш вопрос?",
    button: "Нужна помощь",
    questions: ["Что случилось?", "Есть номер заказа или обращения?"],
  },
];

const slug = /^[a-z][a-z0-9_-]{0,39}$/i;
const eventName = (value) => (slug.test(text(value, 41)) ? value : "");

export function campaignContext(meta, signals, online) {
  const bounded = (value, max) =>
    Math.min(max, Math.max(0, Number(value) || 0));
  return {
    path: meta.path,
    source: meta.source,
    utm: meta.campaign,
    online,
    seconds: bounded(signals?.seconds, 600),
    scroll: bounded(signals?.scroll, 100),
    events: Array.isArray(signals?.events)
      ? signals.events.slice(0, 20).filter(eventName)
      : [],
  };
}

export function cleanCampaigns(value, invalid) {
  if (!Array.isArray(value) || value.length > 12)
    invalid("Можно сохранить до 12 сценариев");
  const seen = new Set();
  const integer = (value, min, max) =>
    Number.isInteger(value) && value >= min && value <= max;
  return value.map((rule) => {
    if (!rule || !/^[a-f0-9]{32}$/.test(rule.id) || seen.has(rule.id))
      invalid("У сценария должен быть уникальный идентификатор");
    seen.add(rule.id);
    const fields = {
      name: text(rule.name, 80),
      prompt: text(rule.prompt, 250),
      button: text(rule.button, 60),
      path: text(rule.path, 200),
      source: text(rule.source, 120),
      utm: text(rule.utm, 120),
      event: eventName(rule.event),
      template: text(rule.template, 40),
    };
    if (
      !fields.name ||
      !fields.prompt ||
      !fields.button ||
      (fields.path && !/^\/(?!\/)[^?#\s]*$/.test(fields.path)) ||
      !["delay", "scroll", "event"].includes(rule.trigger) ||
      !["any", "online", "offline"].includes(rule.availability) ||
      !["invite", "open"].includes(rule.display) ||
      !integer(rule.delay, 0, 300) ||
      !integer(rule.depth, 1, 100) ||
      !integer(rule.control, 0, 50) ||
      (rule.trigger === "event" && !fields.event) ||
      (fields.template &&
        !campaignTemplates.some(({ id }) => id === fields.template))
    )
      invalid("Проверьте название, текст, условия показа и контрольную группу");
    return {
      ...fields,
      id: rule.id,
      enabled: rule.enabled === true,
      trigger: rule.trigger,
      availability: rule.availability,
      display: rule.display,
      delay: rule.delay,
      depth: rule.depth,
      control: rule.control,
      flow:
        rule.flow === undefined || rule.flow === null
          ? null
          : cleanIntake(rule.flow, invalid),
    };
  });
}

export function controlVisit(workspace, rule, visit) {
  return (
    parseInt(hash(workspace + ":" + rule.id + ":" + visit).slice(0, 8), 16) %
      100 <
    rule.control
  );
}

export function campaignFlow(rule, fallback, bookingUrl) {
  if (rule?.flow !== undefined && rule.flow !== null) return rule.flow;
  const template = campaignTemplates.find(({ id }) => id === rule?.template);
  if (!template) return fallback;
  const steps = template.questions.map((question) => ({
    question,
    options: [],
    targets: [],
  }));
  if (template.id === "demo" && bookingUrl)
    steps.push({
      question: "Подойдёт встреча с командой?",
      options: ["Выбрать время", "Связаться с менеджером"],
      targets: ["book", "handoff"],
    });
  return steps;
}
