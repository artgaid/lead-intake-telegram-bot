import { randomUUID } from "node:crypto";

// Внутренние ключи направлений используются в состоянии и callback-кнопках.
export type Direction = "seo" | "call-center" | "leads";

// Вопрос хранит текст для пользователя и подпись, под которой его ответ увидят менеджеры.
type QuestionBase = {
  key: string;
  prompt: string;
  answerLabel: string;
};

export type ChoiceQuestion = QuestionBase & {
  kind: "choice";
  options: { label: string; value: string }[];
};

type TextQuestion = QuestionBase & {
  kind: "text";
};

type PhoneQuestion = QuestionBase & {
  kind: "phone";
  key: "phone";
};

export type SurveyQuestion = ChoiceQuestion | TextQuestion | PhoneQuestion;
export type SurveyStatus = "filling" | "ready_to_submit";

// Сессия хранит прогресс одного пользователя, пока он заполняет анкету.
export type SurveySession = {
  id: string;
  direction: Direction;
  questionIndex: number;
  answers: Record<string, string>;
  status: SurveyStatus;
  lastActivityAt: number; // для автоматического удаления после периода без активности
};

// Анкеты описаны данными: общий обработчик показывает нужный вопрос и сохраняет ответ.
const surveys: Record<Direction, SurveyQuestion[]> = {
  // SEO: выбор услуги, сфера деятельности, сайт, бюджет и телефон.
  seo: [
    {
      kind: "choice",
      key: "interest",
      answerLabel: "Что интересует",
      prompt: "Что вас интересует?",
      options: [
        { label: "Продвижение", value: "Продвижение" },
        { label: "Накрутка (ПФ, боты)", value: "Накрутка (ПФ, боты)" },
      ],
    },
    {
      kind: "text",
      key: "industry",
      answerLabel: "Направление деятельности",
      prompt: "Какое у вас направление деятельности?",
    },
    { kind: "text", key: "website", answerLabel: "Сайт", prompt: "Пришлите ссылку на сайт." },
    { kind: "text", key: "budget", answerLabel: "Бюджет", prompt: "На какой бюджет рассчитываете?" },
    { kind: "phone", key: "phone", answerLabel: "Телефон", prompt: "Оставьте номер телефона для связи." },
  ],
  // Колл-центр: тип бизнеса, наличие базы, задача, бюджет, описание и телефон.
  "call-center": [
    {
      kind: "choice",
      key: "businessType",
      answerLabel: "Сфера компании",
      prompt: "В какой сфере работает ваша компания?",
      options: [
        { label: "B2B", value: "B2B" },
        { label: "B2C", value: "B2C" },
      ],
    },
    {
      kind: "choice",
      key: "hasClientBase",
      answerLabel: "Своя база клиентов",
      prompt: "У вас есть своя база клиентов?",
      options: [
        { label: "Да", value: "Да" },
        { label: "Нет", value: "Нет" },
      ],
    },
    {
      kind: "choice",
      key: "serviceType",
      answerLabel: "Тип услуги",
      prompt: "Что вам нужно?",
      options: [
        { label: "Привлечение новых клиентов", value: "Привлечение новых клиентов" },
        { label: "Работа с действующими", value: "Работа с действующими клиентами" },
      ],
    },
    {
      kind: "text",
      key: "budget",
      answerLabel: "Бюджет",
      prompt: "На какой бюджет рассчитываете?",
    },
    {
      kind: "text",
      key: "description",
      answerLabel: "Описание задачи",
      prompt: "Кратко опишите задачу.",
    },
    { kind: "phone", key: "phone", answerLabel: "Телефон", prompt: "Оставьте номер телефона для связи." },
  ],
  // Лиды: тип клиента, температура лида, бюджет, описание и телефон.
  leads: [
    {
      kind: "choice",
      key: "leadType",
      answerLabel: "Тип лидов",
      prompt: "Какие лиды вам нужны?",
      options: [
        { label: "B2B", value: "B2B" },
        { label: "B2C", value: "B2C" },
      ],
    },
    {
      kind: "choice",
      key: "leadTemperature",
      answerLabel: "Температура лидов",
      prompt: "Холодные или тёплые?",
      options: [
        { label: "Холодные", value: "Холодные" },
        { label: "Тёплые", value: "Тёплые" },
      ],
    },
    {
      kind: "text",
      key: "budget",
      answerLabel: "Бюджет",
      prompt: "На какой бюджет рассчитываете?",
    },
    {
      kind: "text",
      key: "description",
      answerLabel: "Описание задачи",
      prompt: "Кратко опишите задачу.",
    },
    { kind: "phone", key: "phone", answerLabel: "Телефон", prompt: "Оставьте номер телефона для связи." },
  ],
};

export function createSurveySession(direction: Direction): SurveySession {
  // Новый ID отличает текущую анкету от старых кнопок из предыдущей сессии.
  return {
    id: randomUUID(),
    direction,
    questionIndex: 0,
    answers: {},
    status: "filling",
    lastActivityAt: Date.now(),
  };
}

export function getCurrentQuestion(session: SurveySession): SurveyQuestion | undefined {
  // После последнего ответа текущего вопроса нет — показываем экран завершения.
  if (session.status !== "filling") return undefined;
  return surveys[session.direction][session.questionIndex];
}

export function getSurveyLength(direction: Direction): number {
  return surveys[direction].length;
}

export function getSurveyQuestions(direction: Direction): readonly SurveyQuestion[] {
  return surveys[direction];
}

export type SaveAnswerResult =
  | { ok: true }
  | { ok: false; reason: "question_complete" | "empty" | "invalid_choice" | "invalid_phone" };

// Сохраняем ответ только если он соответствует типу текущего вопроса.
export function saveAnswer(session: SurveySession, value: string): SaveAnswerResult {
  const question = getCurrentQuestion(session);
  const answer = value.trim();

  if (!question) return { ok: false, reason: "question_complete" };
  if (!answer) return { ok: false, reason: "empty" };

  if (question.kind === "choice" && !question.options.some((option) => option.value === answer)) {
    return { ok: false, reason: "invalid_choice" };
  }

  if (question.kind === "phone" && !isValidPhone(answer)) {
    return { ok: false, reason: "invalid_phone" };
  }

  // Продвигаемся дальше только после проверки ответа на текущем шаге.
  session.answers[question.key] = answer;
  session.questionIndex += 1;

  if (session.questionIndex >= getSurveyLength(session.direction)) {
    // Все вопросы отвечены; сессия ждёт следующего сценария завершения анкеты.
    session.status = "ready_to_submit";
  }

  session.lastActivityAt = Date.now();

  return { ok: true };
}

export function moveSurveyBack(session: SurveySession): boolean {
  if (session.questionIndex === 0) return false;

  const questions = surveys[session.direction];
  const previousIndex = session.questionIndex - 1;

  // При возврате удаляем ответ на изменяемом шаге и все ответы после него.
  for (const question of questions.slice(previousIndex)) {
    delete session.answers[question.key];
  }

  session.questionIndex = previousIndex;
  session.status = "filling";
  session.lastActivityAt = Date.now();
  return true;
}

function isValidPhone(value: string): boolean {
  const digits = value.replace(/\D/g, "");
  // Разрешаем привычные разделители, но проверяем число цифр в номере.
  return /^[+\d\s().-]+$/.test(value) && digits.length >= 7 && digits.length <= 15;
}
