const stopWords = new Set(
  "как что где или для это мне меня можно есть ваш ваша ваши вы нас про при если чем под еще уже кто хочу".split(
    " ",
  ),
);

function words(value) {
  return new Set(
    (
      value
        .toLocaleLowerCase("ru")
        .replaceAll("ё", "е")
        .match(/[\p{L}\p{N}]+/gu) || []
    )
      .filter((word) => word.length >= 3 && !stopWords.has(word))
      .map((word) => (word.length < 6 ? word : word.slice(0, 5))),
  );
}

export function knowledgeAnswer(entries, input) {
  const query = words(input);
  if (!query.size) return "";
  const ranked = entries
    .map(({ question, answer }) => {
      const terms = words(question);
      const overlap = [...terms].filter((term) => query.has(term)).length;
      return {
        answer,
        overlap,
        score: overlap / Math.max(terms.size, query.size),
      };
    })
    .sort((a, b) => b.score - a.score);
  const [best, second] = ranked;
  if (
    !best ||
    best.score < 0.5 ||
    (query.size > 1 && best.overlap < 2) ||
    (second && best.score === second.score)
  )
    return "";
  return best.answer;
}

export function followUp(intake, index, input) {
  const step = intake[index];
  const selected = step?.options.findIndex(
    (option) => option.toLocaleLowerCase("ru") === input,
  );
  const target = selected >= 0 ? step.targets?.[selected] : undefined;
  if (target === "book" || target === "handoff") return target;
  const next = Number.isInteger(target) && target > index ? target : index + 1;
  return intake[next] ? next : "handoff";
}
import { text } from "./store.js";

export function cleanIntake(value, invalid) {
  if (!Array.isArray(value)) invalid("Ожидаются вопросы бота");
  const flow = value.slice(0, 8).map((entry) => {
    const question = text(entry?.question, 350);
    const options = Array.isArray(entry?.options)
      ? entry.options.slice(0, 6).map((option) => text(option, 100))
      : [];
    if (
      !question ||
      options.some((item) => !item) ||
      new Set(options.map((item) => item.toLocaleLowerCase("ru"))).size !==
        options.length
    )
      invalid("Заполните вопрос и уникальные варианты ответа");
    return {
      question,
      options,
      targets: options.map((_, index) => entry.targets?.[index] ?? ""),
    };
  });
  flow.forEach(({ targets }, index) => {
    if (
      targets.some(
        (target) =>
          !["", "book", "handoff"].includes(target) &&
          !(Number.isInteger(target) && target > index && target < flow.length),
      )
    )
      invalid("Выберите следующий вопрос или действие");
  });
  return flow;
}
