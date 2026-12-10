import { existsSync, mkdirSync, renameSync, writeFileSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Direction, SurveySession } from "./surveys.js";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const storeDirectory = resolve(projectRoot, "data");
const storePath = resolve(storeDirectory, "sessions.json");
export const SESSION_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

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
    (session.lastActivityAt === undefined || Number.isFinite(session.lastActivityAt)) &&
    !!session.answers &&
    typeof session.answers === "object" &&
    Object.values(session.answers).every((answer) => typeof answer === "string")
  );
}

export function loadSurveySessions(): { sessions: Map<number, SurveySession>; expiredUserIds: Set<number> } {
  if (!existsSync(storePath)) return { sessions: new Map(), expiredUserIds: new Set() };

  const parsed: unknown = JSON.parse(readFileSync(storePath, "utf8"));
  if (!Array.isArray(parsed)) {
    throw new Error("Файл сохранённых анкет имеет неверный формат.");
  }

  const sessions = new Map<number, SurveySession>();
  const expiredUserIds = new Set<number>();
  let migratedLegacyEntries = false;
  const now = Date.now();
  for (const entry of parsed) {
    if (
      !Array.isArray(entry) ||
      entry.length !== 2 ||
      !Number.isInteger(entry[0]) ||
      !isSurveySession(entry[1])
    ) {
      throw new Error("В файле сохранённых анкет найдена некорректная запись.");
    }

    const session = entry[1];
    // Старые сохранения без отметки активности начинаем считать активными с момента миграции.
    if (!Number.isFinite(session.lastActivityAt)) {
      session.lastActivityAt = now;
      migratedLegacyEntries = true;
    }

    if (now - session.lastActivityAt >= SESSION_RETENTION_MS) {
      expiredUserIds.add(entry[0] as number);
    } else {
      sessions.set(entry[0] as number, session);
    }
  }

  if (migratedLegacyEntries || expiredUserIds.size > 0) saveSurveySessions(sessions);
  return { sessions, expiredUserIds };
}

export function removeExpiredSurveySessions(
  sessions: Map<number, SurveySession>,
  now = Date.now(),
): number[] {
  const expiredUserIds: number[] = [];
  for (const [userId, session] of sessions) {
    if (now - session.lastActivityAt >= SESSION_RETENTION_MS) {
      sessions.delete(userId);
      expiredUserIds.push(userId);
    }
  }

  if (expiredUserIds.length > 0) saveSurveySessions(sessions);
  return expiredUserIds;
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
