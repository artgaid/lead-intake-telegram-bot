// Загружаем настройки из локального файла .env.
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { Bot, Context, InlineKeyboard, Keyboard } from "grammy";
import {
  createSurveySession,
  Direction,
  getCurrentQuestion,
  moveSurveyBack,
  saveAnswer,
  SurveySession,
} from "./surveys.js";
import { loadSurveySessions, removeExpiredSurveySessions, saveSurveySessions } from "./sessionStore.js";

// Токен нужен для подключения к Telegram Bot API.
const token = process.env.BOT_TOKEN;

if (!token) {
  throw new Error("Не задан BOT_TOKEN. Скопируйте .env.example в .env и добавьте токен бота.");
}

const bot = new Bot(token);

// В памяти храним быстрый доступ, а файл восстанавливает анкеты после перезапуска.
const loadedSessions = loadSurveySessions();
const sessions = loadedSessions.sessions;
const expiredSessionUserIds = loadedSessions.expiredUserIds;
const activeMenuIds = new Map<number, string>();
const newApplicationMenuIds = new Map<number, string>();

function persistSessions(): void {
  saveSurveySessions(sessions);
}

function deleteSurveySession(userId: number): void {
  sessions.delete(userId);
  persistSessions();
}

// Показываем идентификатор группы для настройки MANAGERS_CHAT_ID.
bot.command("chatid", async (ctx) => {
  if (ctx.chat.type !== "group" && ctx.chat.type !== "supergroup") {
    await ctx.reply("Команда /chatid работает только в группе.");
    return;
  }

  await ctx.reply(`ID этой группы: ${ctx.chat.id}`);
});

// Преобразуем короткий ключ из callback-кнопки в тип направления анкеты.
const directionByKey: Record<string, Direction> = {
  seo: "seo",
  "call-center": "call-center",
  leads: "leads",
};

const directionByCommand: Record<string, Direction> = {
  seo: "seo",
  call_center: "call-center",
  leads: "leads",
};

const directionLabels: Record<Direction, string> = {
  seo: "SEO-продвижение",
  "call-center": "Услуги колл-центра",
  leads: "Лиды",
};

const answerLabels: Record<string, string> = {
  interest: "Что интересует",
  industry: "Направление деятельности",
  website: "Сайт",
  businessType: "Сфера компании",
  hasClientBase: "Своя база клиентов",
  serviceType: "Тип услуги",
  leadType: "Тип лидов",
  leadTemperature: "Температура лидов",
  budget: "Бюджет",
  description: "Описание задачи",
};

const freeTextAnswerKeys = new Set(["industry", "website", "budget", "description"]);

type FormattedApplication = {
  html: string;
  plainText: string;
};

function escapeHtml(value: string): string {
  // Экранируем текст пользователя перед вставкой в HTML-разметку Telegram.
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function formatApplication(session: SurveySession, ctx: Context): FormattedApplication {
  const user = ctx.from;
  const name = [user?.first_name, user?.last_name].filter(Boolean).join(" ");
  // Явная зона времени сохраняет московское время независимо от настроек сервера.
  const receivedAt = new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow",
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date());

  const contacts = [
    name ? { label: "Имя", value: name } : undefined,
    user?.username ? { label: "Telegram", value: `@${user.username}` } : undefined,
    user?.id ? { label: "Telegram ID", value: String(user.id) } : undefined,
    { label: "Телефон", value: session.answers.phone ?? "не указан" },
  ].filter((contact) => contact !== undefined);

  const answers = Object.entries(session.answers)
    .filter(([key]) => key !== "phone")
    .map(([key, value]) => {
      const label = answerLabels[key] ?? key;
      const isFreeText = freeTextAnswerKeys.has(key);

      return {
        plainText: isFreeText ? `${label}:\n${value}` : `${label}: ${value}`,
        html: isFreeText
          ? `${escapeHtml(label)}:\n<blockquote>${escapeHtml(value)}</blockquote>`
          : `${escapeHtml(label)}: <b>${escapeHtml(value)}</b>`,
      };
    });

  const plainText = [
    `📥 Новая заявка — ${directionLabels[session.direction]}`,
    `🕒 Поступила: ${receivedAt} (МСК)`,
    "",
    "👤 Контакты",
    contacts.map(({ label, value }) => `${label}: ${value}`).join("\n"),
    "",
    "📋 Ответы",
    answers.map((answer) => answer.plainText).join("\n\n"),
  ].join("\n");

  const html = [
    `<b>📥 Новая заявка — ${escapeHtml(directionLabels[session.direction])}</b>`,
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

function createRetryKeyboard(session: SurveySession): InlineKeyboard {
  // Повтор доступен только после ошибки передачи; штатная отправка автоматическая.
  return new InlineKeyboard()
    .text("Повторить отправку", `retry:${session.id}`)
    .row()
    .text("Назад", `back:${session.id}:${session.questionIndex}`)
    .text("Отменить", `cancel:${session.id}`);
}

function createNewApplicationKeyboard(userId: number): InlineKeyboard {
  // Токен делает кнопку одноразовой и не даёт старому сообщению сбросить новую анкету.
  const menuId = randomUUID();
  newApplicationMenuIds.set(userId, menuId);
  return new InlineKeyboard().text("Новая заявка", `new-application:${menuId}`);
}

async function sendCompletedSurvey(ctx: Context, userId: number, session: SurveySession): Promise<void> {
  const managersChatId = process.env.MANAGERS_CHAT_ID?.trim();
  const application = formatApplication(session, ctx);

  if (!managersChatId) {
    await ctx.reply(
      "Анкета заполнена, но чат менеджеров ещё не настроен. Ответы сохранены — попробуйте отправить позже.",
      { reply_markup: createRetryKeyboard(session) },
    );
    return;
  }

  // Оставляем запас до лимита Telegram, чтобы заявка целиком помещалась в одно сообщение.
  if (application.plainText.length > 4000) {
    await ctx.reply(
      "Не удалось отправить заявку: ответ получился слишком длинным. Нажмите «Назад», чтобы сократить его.",
      { reply_markup: createRetryKeyboard(session) },
    );
    return;
  }

  try {
    await bot.api.sendMessage(managersChatId, application.html, { parse_mode: "HTML" });
  } catch (error) {
    // Не удаляем сессию: пользователь сможет повторить отправку после настройки чата.
    console.error("Не удалось отправить заявку менеджерам:", error);
    await ctx.reply(
      "Не получилось передать заявку менеджерам. Ответы сохранены — попробуйте ещё раз позже.",
      { reply_markup: createRetryKeyboard(session) },
    );
    return;
  }

  // Удаляем анкету после подтверждённого ответа Telegram, чтобы не отправить её повторно.
  deleteSurveySession(userId);
  await ctx.reply("Спасибо! Заявка отправлена менеджерам. Скоро с вами свяжутся.", {
    reply_markup: { remove_keyboard: true },
  });
  await ctx.reply("Хотите оставить ещё одну заявку?", {
    reply_markup: createNewApplicationKeyboard(userId),
  });
}

function createDirectionKeyboard(menuId: string): InlineKeyboard {
  // menuId включён в callback, чтобы кнопки из старого меню нельзя было использовать повторно.
  return new InlineKeyboard()
    .text("SEO-продвижение", `direction:${menuId}:seo`)
    .row()
    .text("Услуги колл-центра", `direction:${menuId}:call-center`)
    .row()
    .text("Лиды", `direction:${menuId}:leads`);
}

async function showDirectionMenu(ctx: Context, userId: number): Promise<void> {
  // Идентификатор меню делает кнопки от предыдущих /start или отмены недействительными.
  newApplicationMenuIds.delete(userId);
  const menuId = randomUUID();
  activeMenuIds.set(userId, menuId);

  await ctx.reply("Какое направление вас интересует?", {
    reply_markup: createDirectionKeyboard(menuId),
  });
}

function cleanupExpiredSessions(): void {
  for (const userId of removeExpiredSurveySessions(sessions)) {
    expiredSessionUserIds.add(userId);
  }
}

// Удаляем просроченные анкеты регулярно и при каждом обновлении от пользователя.
const sessionCleanupTimer = setInterval(cleanupExpiredSessions, 60 * 60 * 1000);
sessionCleanupTimer.unref();

bot.use(async (ctx, next) => {
  cleanupExpiredSessions();
  const userId = ctx.from?.id;
  if (!userId || ctx.chat?.type !== "private") return next();

  const messageText = ctx.message && "text" in ctx.message ? ctx.message.text ?? "" : "";
  const startsNewFlow = /^\/(?:start|seo|call_center|leads)(?:@\w+)?(?:\s|$)/.test(messageText);
  if (startsNewFlow) {
    expiredSessionUserIds.delete(userId);
    return next();
  }

  if (!expiredSessionUserIds.delete(userId)) return next();

  if (ctx.callbackQuery) {
    await ctx.answerCallbackQuery({ text: "Срок заполнения анкеты истёк." });
  }
  await ctx.reply("Срок заполнения анкеты истёк — незавершённые данные удалены. Выберите направление, чтобы начать заново.", {
    reply_markup: { remove_keyboard: true },
  });
  await showDirectionMenu(ctx, userId);
});

function createNavigationKeyboard(session: SurveySession): InlineKeyboard {
  // Идентификатор сессии и номер шага не дают старой кнопке менять новую анкету.
  return new InlineKeyboard()
    .text("Назад", `back:${session.id}:${session.questionIndex}`)
    .text("Отменить", `cancel:${session.id}`);
}

async function showCurrentQuestion(ctx: Context, session: SurveySession): Promise<void> {
  const question = getCurrentQuestion(session);

  // Завершённая анкета обрабатывается автоматически после последнего ответа.
  if (!question) {
    await ctx.reply("Анкета уже заполнена. Повторите отправку или нажмите «Назад».", {
      reply_markup: createRetryKeyboard(session),
    });
    return;
  }

  // Для вопросов с фиксированными вариантами создаём кнопку на каждый ответ.
  if (question.kind === "choice") {
    const keyboard = new InlineKeyboard();
    for (const [optionIndex, option] of question.options.entries()) {
      keyboard.text(option.label, `answer:${session.id}:${session.questionIndex}:${optionIndex}`).row();
    }
    keyboard.text("Назад", `back:${session.id}:${session.questionIndex}`)
      .text("Отменить", `cancel:${session.id}`);
    await ctx.reply(question.prompt, { reply_markup: keyboard });
    return;
  }

  if (question.kind === "phone") {
    // Telegram может сразу подставить номер пользователя; текстовый ввод остаётся запасным способом.
    const keyboard = new Keyboard()
      .requestContact("Поделиться телефоном")
      .row()
      .text("Назад")
      .text("Отменить")
      .resized();

    await ctx.reply(`${question.prompt}\nМожно поделиться контактом или ввести номер текстом.`, {
      reply_markup: keyboard,
    });
    return;
  }

  // Подсказка поясняет, что ответ нужно написать сообщением, а не ждать кнопки.
  await ctx.reply(`${question.prompt}\nНапишите ответ сообщением.`, {
    reply_markup: createNavigationKeyboard(session),
  });
}

async function startSurvey(ctx: Context, userId: number, direction: Direction): Promise<void> {
  // Любой новый выбор направления начинает чистую анкету и гасит старые меню.
  activeMenuIds.delete(userId);
  newApplicationMenuIds.delete(userId);
  expiredSessionUserIds.delete(userId);

  const session = createSurveySession(direction);
  sessions.set(userId, session);
  persistSessions();
  await ctx.reply(`Вы выбрали направление «${directionLabels[direction]}».`);
  await showCurrentQuestion(ctx, session);
}

async function cancelSurvey(ctx: Context, userId: number): Promise<void> {
  // Удаляем прогресс и сразу предлагаем начать заново с выбора направления.
  deleteSurveySession(userId);
  await ctx.reply("Заполнение отменено.\nВыберите направление, чтобы начать заново.", {
    reply_markup: { remove_keyboard: true },
  });
  await showDirectionMenu(ctx, userId);
}

async function returnToPreviousStep(
  ctx: Context,
  userId: number,
  session: SurveySession,
): Promise<void> {
  if (!moveSurveyBack(session)) {
    // У первого вопроса предыдущий экран — меню выбора направления.
    deleteSurveySession(userId);
    await ctx.reply("Вернулись к выбору направления.", { reply_markup: { remove_keyboard: true } });
    await showDirectionMenu(ctx, userId);
    return;
  }

  await ctx.reply("Вернулись к предыдущему вопросу.", { reply_markup: { remove_keyboard: true } });
  persistSessions();
  await showCurrentQuestion(ctx, session);
}

async function rejectStaleCallback(ctx: Context, userId: number): Promise<void> {
  // Callback может прийти от старой кнопки, если пользователь уже перешёл дальше.
  await ctx.answerCallbackQuery({ text: "Эта кнопка устарела. Продолжите с текущего вопроса." });
  const session = sessions.get(userId);
  if (session) await showCurrentQuestion(ctx, session);
}

async function rejectNonPrivateCallback(ctx: Context): Promise<boolean> {
  // Анкеты содержат телефон и описание проекта, поэтому обрабатываем их только в личке.
  if (ctx.chat?.type === "private") return false;
  await ctx.answerCallbackQuery({ text: "Откройте бота в личных сообщениях." });
  return true;
}

// /start сбрасывает предыдущую анкету и показывает приветствие с меню.
bot.command("start", async (ctx) => {
  if (ctx.chat.type !== "private") {
    await ctx.reply("Пожалуйста, откройте бота в личных сообщениях.");
    return;
  }
  const userId = ctx.from?.id;
  if (!userId) return;

  // Новый запуск сбрасывает незавершённую анкету и старое меню.
  deleteSurveySession(userId);
  await ctx.reply(
    "Здравствуйте!\nОтветьте на несколько вопросов — и мы подготовим заявку.",
    { reply_markup: { remove_keyboard: true } },
  );
  await showDirectionMenu(ctx, userId);
});

// Команды направлений позволяют перейти к анкете напрямую из меню Telegram.
for (const [command, direction] of Object.entries(directionByCommand)) {
  bot.command(command, async (ctx) => {
    if (ctx.chat.type !== "private") {
      await ctx.reply("Пожалуйста, откройте бота в личных сообщениях.");
      return;
    }

    const userId = ctx.from?.id;
    if (!userId) return;

    await startSurvey(ctx, userId, direction);
  });
}

// Одноразовая кнопка из подтверждения отправляет пользователя к выбору направления.
bot.callbackQuery(/^new-application:/, async (ctx) => {
  if (await rejectNonPrivateCallback(ctx)) return;

  const [, menuId] = ctx.callbackQuery.data.split(":");
  if (newApplicationMenuIds.get(ctx.from.id) !== menuId) {
    await rejectStaleCallback(ctx, ctx.from.id);
    return;
  }

  newApplicationMenuIds.delete(ctx.from.id);
  await ctx.answerCallbackQuery({ text: "Начинаем новую заявку." });
  await showDirectionMenu(ctx, ctx.from.id);
});

// Команда /cancel отменяет анкету и возвращает к выбору направления.
bot.command("cancel", async (ctx) => {
  if (ctx.chat.type !== "private") return;
  const userId = ctx.from?.id;
  if (!userId) return;

  if (!sessions.has(userId)) {
    await ctx.reply("Сейчас анкета не заполняется.", { reply_markup: { remove_keyboard: true } });
    await showDirectionMenu(ctx, userId);
    return;
  }

  await cancelSurvey(ctx, userId);
});

// Нажатие на направление создаёт новую сессию и показывает первый вопрос.
bot.callbackQuery(/^direction:/, async (ctx) => {
  if (await rejectNonPrivateCallback(ctx)) return;

  const [, menuId, directionKey] = ctx.callbackQuery.data.split(":");
  const direction = directionByKey[directionKey];

  if (!menuId || !direction || activeMenuIds.get(ctx.from.id) !== menuId) {
    await rejectStaleCallback(ctx, ctx.from.id);
    return;
  }

  activeMenuIds.delete(ctx.from.id);
  await ctx.answerCallbackQuery({ text: "Направление выбрано." });
  await startSurvey(ctx, ctx.from.id, direction);
});

// Обрабатываем выбор только для того шага и той сессии, где была показана кнопка.
bot.callbackQuery(/^answer:/, async (ctx) => {
  if (await rejectNonPrivateCallback(ctx)) return;

  const [, sessionId, stepText, optionText] = ctx.callbackQuery.data.split(":");
  const session = sessions.get(ctx.from.id);
  const question = session && getCurrentQuestion(session);
  const stepIndex = Number(stepText);
  const optionIndex = Number(optionText);

  if (
    !session ||
    session.id !== sessionId ||
    session.questionIndex !== stepIndex ||
    question?.kind !== "choice" ||
    !Number.isInteger(optionIndex) ||
    optionIndex < 0 ||
    optionIndex >= question.options.length
  ) {
    await rejectStaleCallback(ctx, ctx.from.id);
    return;
  }

  const answer = question.options[optionIndex].value;
  if (!saveAnswer(session, answer)) {
    await rejectStaleCallback(ctx, ctx.from.id);
    return;
  }

  persistSessions();
  await ctx.answerCallbackQuery({ text: "Ответ сохранён." });
  await showCurrentQuestion(ctx, session);
});

// Игнорируем кнопку отмены, если она относится к уже завершённой или другой анкете.
bot.callbackQuery(/^back:/, async (ctx) => {
  if (await rejectNonPrivateCallback(ctx)) return;

  const [, sessionId, stepText] = ctx.callbackQuery.data.split(":");
  const session = sessions.get(ctx.from.id);

  if (
    !session ||
    session.id !== sessionId ||
    session.questionIndex !== Number(stepText)
  ) {
    await rejectStaleCallback(ctx, ctx.from.id);
    return;
  }

  await ctx.answerCallbackQuery({ text: "Возвращаемся на шаг назад." });
  await returnToPreviousStep(ctx, ctx.from.id, session);
});

bot.callbackQuery(/^cancel:/, async (ctx) => {
  if (await rejectNonPrivateCallback(ctx)) return;

  const [, sessionId] = ctx.callbackQuery.data.split(":");
  const session = sessions.get(ctx.from.id);

  if (!session || session.id !== sessionId) {
    await rejectStaleCallback(ctx, ctx.from.id);
    return;
  }

  await ctx.answerCallbackQuery({ text: "Анкета отменена." });
  await cancelSurvey(ctx, ctx.from.id);
});

// Повторяем отправку только для той завершённой анкеты, откуда пришла кнопка.
bot.callbackQuery(/^retry:/, async (ctx) => {
  if (await rejectNonPrivateCallback(ctx)) return;

  const [, sessionId] = ctx.callbackQuery.data.split(":");
  const session = sessions.get(ctx.from.id);

  if (!session || session.id !== sessionId || session.status !== "ready_to_submit") {
    await rejectStaleCallback(ctx, ctx.from.id);
    return;
  }

  session.lastActivityAt = Date.now();
  persistSessions();
  await ctx.answerCallbackQuery({ text: "Повторяю отправку." });
  await sendCompletedSurvey(ctx, ctx.from.id, session);
});

// Текст сохраняем только на шагах свободного ввода или телефона.
bot.on("message:text", async (ctx) => {
  if (ctx.chat.type !== "private") return;

  const userId = ctx.from?.id;
  if (!userId) return;

  const text = ctx.message.text.trim();

  if (text === "Назад") {
    const session = sessions.get(userId);
    if (session) await returnToPreviousStep(ctx, userId, session);
    else await showDirectionMenu(ctx, userId);
    return;
  }

  if (text === "Отменить") {
    if (sessions.has(userId)) await cancelSurvey(ctx, userId);
    else await showDirectionMenu(ctx, userId);
    return;
  }

  const session = sessions.get(userId);
  if (!session) return;

  const question = getCurrentQuestion(session);
  if (!question) {
    await showCurrentQuestion(ctx, session);
    return;
  }

  if (question?.kind !== "text" && question?.kind !== "phone") {
    await ctx.reply("Выберите один из вариантов кнопкой.");
    await showCurrentQuestion(ctx, session);
    return;
  }

  if (!saveAnswer(session, text)) {
    const hint = question.kind === "phone"
      ? "Введите номер в международном формате, например +7 900 000-00-00."
      : "Ответ не должен быть пустым.";
    await ctx.reply(hint);
    await showCurrentQuestion(ctx, session);
    return;
  }

  persistSessions();
  if (question.kind === "phone") {
    await ctx.reply("Номер сохранён.", { reply_markup: { remove_keyboard: true } });
  }
  if (session.status === "ready_to_submit") {
    await sendCompletedSurvey(ctx, userId, session);
  } else {
    await showCurrentQuestion(ctx, session);
  }
});

// Контакт Telegram принимаем только на телефонном шаге текущей анкеты.
bot.on("message:contact", async (ctx) => {
  if (ctx.chat.type !== "private") return;

  const userId = ctx.from?.id;
  if (!userId) return;

  const session = sessions.get(userId);
  const question = session && getCurrentQuestion(session);

  if (!session) return;

  if (!question) {
    await showCurrentQuestion(ctx, session);
    return;
  }

  if (question.kind !== "phone") {
    await ctx.reply("Сейчас нужно ответить на вопрос текстом или выбрать вариант.");
    await showCurrentQuestion(ctx, session);
    return;
  }

  // Принимаем contact только если Telegram подтвердил, что он принадлежит отправителю.
  if (ctx.message.contact.user_id !== userId) {
    await ctx.reply("Поделитесь своим контактом или введите номер телефона вручную.");
    await showCurrentQuestion(ctx, session);
    return;
  }

  if (!saveAnswer(session, ctx.message.contact.phone_number)) {
    await ctx.reply("Не удалось принять номер. Введите его текстом.");
    await showCurrentQuestion(ctx, session);
    return;
  }

  persistSessions();
  await ctx.reply("Номер сохранён.", { reply_markup: { remove_keyboard: true } });
  if (session.status === "ready_to_submit") {
    await sendCompletedSurvey(ctx, userId, session);
  } else {
    await showCurrentQuestion(ctx, session);
  }
});

// Остальные типы сообщений не продвигают анкету; бот повторяет актуальный вопрос.
bot.on("message", async (ctx) => {
  if (ctx.chat.type !== "private") return;

  const userId = ctx.from?.id;
  if (!userId) return;

  const session = sessions.get(userId);
  if (!session) return;

  await ctx.reply("Пожалуйста, ответьте текстом или выберите вариант кнопкой.");
  await showCurrentQuestion(ctx, session);
});

// Ошибки Telegram API и обработчиков выводим в консоль процесса.
bot.catch((error) => {
  console.error("Ошибка при обработке обновления:", error);
});

// Команда отображается в меню Telegram; если обновить меню не удалось, бот всё равно запускается.
try {
  await bot.api.setMyCommands([
    { command: "start", description: "Начать новую заявку" },
    { command: "seo", description: "Заявка: SEO-продвижение" },
    { command: "call_center", description: "Заявка: услуги колл-центра" },
    { command: "leads", description: "Заявка: лиды" },
  ]);
} catch (error) {
  console.error("Не удалось обновить команды в меню Telegram:", error);
}

// Long polling получает обновления от Telegram без отдельного webhook-сервера.
bot.start({
  onStart: (botInfo) => {
    console.log(`Бот @${botInfo.username} запущен.`);
  },
});
