import { existsSync, mkdirSync, renameSync, writeFileSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Direction, SurveySession } from "./surveys.js";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const storeDirectory = resolve(projectRoot, "data");
const storePath = resolve(storeDirectory, "sessions.json");

function isSurveySession(value: unknown): value is SurveySession {
  if (!value || typeof value !== "object") return false;

  const session = value as Partial<SurveySession>;
  const validDirections: Direction[] = ["seo", "call-center", "leads"];

  return (
    typeof session.id === "string" &&
    validDirections.includes(session.direction as Direction) &&
    Number.isInteger(session.questionIndex) &&
    (session.questionIndex ?? -1) >= 0 &&
    (session.status === "filling" || session.status === "ready_to_submit") &&
    !!session.answers &&
    typeof session.answers === "object" &&
    Object.values(session.answers).every((answer) => typeof answer === "string")
  );
}

export function loadSurveySessions(): Map<number, SurveySession> {
  if (!existsSync(storePath)) return new Map();

  const parsed: unknown = JSON.parse(readFileSync(storePath, "utf8"));
  if (!Array.isArray(parsed)) {
    throw new Error("Файл сохранённых анкет имеет неверный формат.");
  }

  const sessions = new Map<number, SurveySession>();
  for (const entry of parsed) {
    if (
      !Array.isArray(entry) ||
      entry.length !== 2 ||
      !Number.isInteger(entry[0]) ||
      !isSurveySession(entry[1])
    ) {
      throw new Error("В файле сохранённых анкет найдена некорректная запись.");
    }

    sessions.set(entry[0] as number, entry[1]);
  }

  return sessions;
}

export function saveSurveySessions(sessions: Map<number, SurveySession>): void {
  mkdirSync(storeDirectory, { recursive: true, mode: 0o700 });

  // Пишем временный файл и заменяем основной только после полной записи.
  const temporaryPath = `${storePath}.${process.pid}.tmp`;
  writeFileSync(temporaryPath, JSON.stringify([...sessions.entries()], null, 2), {
    encoding: "utf8",
    mode: 0o600,
  });
  renameSync(temporaryPath, storePath);
}
