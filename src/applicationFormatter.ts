import { Context } from "grammy";
import { getSurveyQuestions, SurveySession } from "./surveys.js";

export type FormattedApplication = {
  html: string;
  plainText: string;
};

// Переиспользуем форматтер даты между заявками, а не создаём его при каждой отправке.
const receivedAtFormatter = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Europe/Moscow",
  dateStyle: "short",
  timeStyle: "short",
});

function escapeHtml(value: string): string {
  // Экранируем текст пользователя перед вставкой в HTML-разметку Telegram.
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function formatApplication(
  session: SurveySession,
  ctx: Context,
  directionLabel: string,
): FormattedApplication {
  const user = ctx.from;
  const name = [user?.first_name, user?.last_name].filter(Boolean).join(" ");
  const receivedAt = receivedAtFormatter.format(new Date());
  const phoneLabel = getSurveyQuestions(session.direction)
    .find((question) => question.kind === "phone")?.answerLabel ?? "Телефон";

  const contacts = [
    name ? { label: "Имя", value: name } : undefined,
    user?.username ? { label: "Telegram", value: `@${user.username}` } : undefined,
    user?.id ? { label: "Telegram ID", value: String(user.id) } : undefined,
    { label: phoneLabel, value: session.answers.phone ?? "не указан" },
  ].filter((contact) => contact !== undefined);

  // Подпись и вид ответа берём из определения вопроса, чтобы не поддерживать отдельные списки.
  // Телефон уже показан в контактах, поэтому в блоке ответов оставляем только вопросы анкеты.
  const answers = getSurveyQuestions(session.direction)
    .filter((question) => question.kind !== "phone")
    .flatMap((question) => {
      const value = session.answers[question.key];
      if (value === undefined) return [];

      const isFreeText = question.kind === "text";
      return [{
        plainText: isFreeText
          ? `${question.answerLabel}:\n${value}`
          : `${question.answerLabel}: ${value}`,
        html: isFreeText
          ? `${escapeHtml(question.answerLabel)}:\n<blockquote>${escapeHtml(value)}</blockquote>`
          : `${escapeHtml(question.answerLabel)}: <b>${escapeHtml(value)}</b>`,
      }];
    });

  const plainText = [
    `📥 Новая заявка — ${directionLabel}`,
    `🕒 Поступила: ${receivedAt} (МСК)`,
    "",
    "👤 Контакты",
    contacts.map(({ label, value }) => `${label}: ${value}`).join("\n"),
    "",
    "📋 Ответы",
    answers.map((answer) => answer.plainText).join("\n\n"),
  ].join("\n");

  const html = [
    `<b>📥 Новая заявка — ${escapeHtml(directionLabel)}</b>`,
    `<b>🕒 Поступила:</b> ${escapeHtml(receivedAt)} (МСК)`,
    "",
    "<b>👤 Контакты</b>",
    contacts.map(({ label, value }) => `<b>${escapeHtml(label)}:</b> ${escapeHtml(value)}`).join("\n"),
    "",
    "<b>📋 Ответы</b>",
    answers.map((answer) => answer.html).join("\n\n"),
  ].join("\n");

  return { html, plainText };
}
