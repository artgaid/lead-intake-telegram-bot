import { Bot, Context } from "grammy";
import { Direction, getCurrentQuestion, saveAnswer, SurveySession } from "./surveys.js";

type HandlerDependencies = {
  bot: Bot;
  directionByCommand: Record<string, Direction>;
  directionByKey: Record<string, Direction>;
  sessions: Map<number, SurveySession>;
  activeMenuIds: Map<number, string>;
  newApplicationMenuIds: Map<number, string>;
  persistSessions: () => void;
  deleteSurveySession: (userId: number) => void;
  showDirectionMenu: (ctx: Context, userId: number) => Promise<void>;
  startSurvey: (ctx: Context, userId: number, direction: Direction) => Promise<void>;
  cancelSurvey: (ctx: Context, userId: number) => Promise<void>;
  returnToPreviousStep: (ctx: Context, userId: number, session: SurveySession) => Promise<void>;
  rejectStaleCallback: (ctx: Context, userId: number) => Promise<void>;
  rejectNonPrivateCallback: (ctx: Context) => Promise<boolean>;
  showCurrentQuestion: (ctx: Context, session: SurveySession) => Promise<void>;
  sendCompletedSurvey: (ctx: Context, userId: number, session: SurveySession) => Promise<void>;
};

export function registerHandlers({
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
}: HandlerDependencies): void {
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
    const result = saveAnswer(session, answer);
    if (!result.ok) {
      await rejectStaleCallback(ctx, ctx.from.id);
      return;
    }

    persistSessions();
    await ctx.answerCallbackQuery({ text: "Ответ сохранён." });
    if (session.status === "ready_to_submit") {
      await sendCompletedSurvey(ctx, ctx.from.id, session);
    } else {
      await showCurrentQuestion(ctx, session);
    }
  });

  // Возвращаем назад только если кнопка относится к текущей анкете и шагу.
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

  // Текст принимаем и на шагах с вариантами; команды навигации обрабатываем отдельно.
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

    const result = saveAnswer(session, text);
    if (!result.ok) {
      await ctx.reply("Ответ не должен быть пустым.");
      await showCurrentQuestion(ctx, session);
      return;
    }

    persistSessions();
    if (question.kind === "text" && question.allowContact) {
      await ctx.reply("Ответ сохранён.", { reply_markup: { remove_keyboard: true } });
    }
    if (session.status === "ready_to_submit") {
      await sendCompletedSurvey(ctx, userId, session);
    } else {
      await showCurrentQuestion(ctx, session);
    }
  });

  // Telegram передаёт контакт отдельным сообщением; принимаем его на шаге выбора связи.
  bot.on("message:contact", async (ctx) => {
    if (ctx.chat.type !== "private") return;
    const userId = ctx.from?.id;
    if (!userId) return;

    const session = sessions.get(userId);
    if (!session) return;
    const question = getCurrentQuestion(session);

    if (question?.kind !== "text" || !question.allowContact) {
      await ctx.reply("Сейчас нужно ответить текстом или выбрать вариант.");
      await showCurrentQuestion(ctx, session);
      return;
    }

    // Проверяем владельца контакта по данным Telegram; формат номера не проверяем.
    if (ctx.message.contact.user_id !== userId) {
      await ctx.reply("Поделитесь своим контактом или напишите способ связи текстом.");
      await showCurrentQuestion(ctx, session);
      return;
    }

    const result = saveAnswer(session, ctx.message.contact.phone_number);
    if (!result.ok) {
      await ctx.reply("Не удалось сохранить ответ. Напишите способ связи текстом.");
      await showCurrentQuestion(ctx, session);
      return;
    }

    persistSessions();
    await ctx.reply("Контакт сохранён.", { reply_markup: { remove_keyboard: true } });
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
}
