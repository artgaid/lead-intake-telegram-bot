// Загружаем настройки из локального файла .env.
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { Bot, Context } from "grammy";
import {
  createSurveySession,
  Direction,
  getCurrentQuestion,
  moveSurveyBack,
  SurveySession,
} from "./surveys.js";
import { formatApplication } from "./applicationFormatter.js";
import { registerHandlers } from "./handlers.js";
import {
  createChoiceKeyboard,
  createContactKeyboard,
  createDirectionKeyboard,
  createNavigationKeyboard,
  createNewApplicationKeyboard,
  createRetryKeyboard,
} from "./keyboards.js";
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
// ID временно хранятся в памяти, чтобы при возвращении можно было сообщить об истечении срока.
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

async function sendCompletedSurvey(ctx: Context, userId: number, session: SurveySession): Promise<void> {
  const managersChatId = process.env.MANAGERS_CHAT_ID?.trim();
  const application = formatApplication(session, ctx, directionLabels[session.direction]);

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
  const menuId = randomUUID();
  newApplicationMenuIds.set(userId, menuId);
  await ctx.reply("Хотите оставить ещё одну заявку?", {
    reply_markup: createNewApplicationKeyboard(menuId),
  });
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
    // Команда сразу начинает чистый сценарий и делает отдельное сообщение о сроке лишним.
    expiredSessionUserIds.delete(userId);
    return next();
  }

  if (!expiredSessionUserIds.delete(userId)) return next();

  if (ctx.callbackQuery) {
    await ctx.answerCallbackQuery({ text: "Срок заполнения анкеты истёк." });
  }
  await ctx.reply(
    "Срок заполнения анкеты истёк — незавершённые данные удалены. Выберите направление, чтобы начать заново.",
    { reply_markup: { remove_keyboard: true } },
  );
  await showDirectionMenu(ctx, userId);
});

async function showCurrentQuestion(ctx: Context, session: SurveySession): Promise<void> {
  const question = getCurrentQuestion(session);

  // Завершённая анкета обрабатывается автоматически после последнего ответа.
  if (!question) {
    await ctx.reply("Анкета уже заполнена. Повторите отправку или нажмите «Назад».", {
      reply_markup: createRetryKeyboard(session),
    });
    return;
  }

  // Telegram выделяет только текст вопроса; подсказка остаётся обычным текстом.
  const questionEntities = [{ type: "bold" as const, offset: 0, length: question.prompt.length }];

  // Для вопросов с фиксированными вариантами создаём кнопку на каждый ответ.
  if (question.kind === "choice") {
    await ctx.reply(`${question.prompt}\nВыберите вариант или напишите ответ.`, {
      entities: questionEntities,
      reply_markup: createChoiceKeyboard(session, question.options),
    });
    return;
  }

  if (question.allowContact) {
    await ctx.reply(`${question.prompt}\nНапишите ответ или поделитесь контактом.`, {
      entities: questionEntities,
      reply_markup: createContactKeyboard(),
    });
    return;
  }

  // Подсказка поясняет, что ответ нужно написать сообщением, а не ждать кнопки.
  await ctx.reply(`${question.prompt}\nНапишите ответ сообщением.`, {
    entities: questionEntities,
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
  // Анкеты содержат контактные данные и описание проекта, поэтому обрабатываем их только в личке.
  if (ctx.chat?.type === "private") return false;
  await ctx.answerCallbackQuery({ text: "Откройте бота в личных сообщениях." });
  return true;
}

registerHandlers({
  bot,
  directionByCommand,
  directionByKey,
  sessions,
  activeMenuIds,
  newApplicationMenuIds,
  persistSessions,
  deleteSurveySession,
  showDirectionMenu,
  startSurvey,
  cancelSurvey,
  returnToPreviousStep,
  rejectStaleCallback,
  rejectNonPrivateCallback,
  showCurrentQuestion,
  sendCompletedSurvey,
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
