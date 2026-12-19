import { InlineKeyboard, Keyboard } from "grammy";
import { ChoiceQuestion, SurveySession } from "./surveys.js";

export function createRetryKeyboard(session: SurveySession): InlineKeyboard {
  // Повтор доступен после ошибки передачи; штатная отправка автоматическая.
  return new InlineKeyboard()
    .text("Повторить отправку", `retry:${session.id}`)
    .row()
    .text("Назад", `back:${session.id}:${session.questionIndex}`)
    .text("Отменить", `cancel:${session.id}`);
}

export function createNewApplicationKeyboard(menuId: string): InlineKeyboard {
  return new InlineKeyboard().text("Новая заявка", `new-application:${menuId}`);
}

export function createDirectionKeyboard(menuId: string): InlineKeyboard {
  // menuId включён в callback, чтобы кнопки от старого меню нельзя было использовать повторно.
  return new InlineKeyboard()
    .text("SEO-продвижение", `direction:${menuId}:seo`)
    .row()
    .text("Услуги колл-центра", `direction:${menuId}:call-center`)
    .row()
    .text("Лиды", `direction:${menuId}:leads`);
}

export function createNavigationKeyboard(session: SurveySession): InlineKeyboard {
  // Идентификатор сессии и номер шага не дают старой кнопке менять новую анкету.
  return new InlineKeyboard()
    .text("Назад", `back:${session.id}:${session.questionIndex}`)
    .text("Отменить", `cancel:${session.id}`);
}

export function createContactKeyboard(): Keyboard {
  return new Keyboard()
    .requestContact("Поделиться контактом")
    .row()
    .text("Назад")
    .text("Отменить")
    .resized();
}

export function createChoiceKeyboard(session: SurveySession, options: ChoiceQuestion["options"]): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  // В callback передаём индекс варианта: обработчик сверяет его с вариантами текущего вопроса.
  for (const [optionIndex, option] of options.entries()) {
    keyboard.text(option.label, `answer:${session.id}:${session.questionIndex}:${optionIndex}`).row();
  }
  return keyboard
    .text("Назад", `back:${session.id}:${session.questionIndex}`)
    .text("Отменить", `cancel:${session.id}`);
}
