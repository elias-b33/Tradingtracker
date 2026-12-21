import { appendFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { JournalEvent, JournalSink } from "./types.ts";

/**
 * Local, git-ignored files under `.cache/bot/`: one journal per trading day
 * (`journal/YYYY-MM-DD.jsonl`, one event per line, appended as it happens),
 * reconciliation reports, and the STOP file that is the bot's kill switch.
 */
export function botDir(root: string = process.cwd()): string {
  return join(root, ".cache", "bot");
}

export function stopFile(dir: string): string {
  return join(dir, "STOP");
}

export class FileJournal implements JournalSink {
  private readonly dir: string;

  constructor(dir: string) {
    this.dir = join(dir, "journal");
  }

  async append(date: string, event: JournalEvent): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await appendFile(join(this.dir, `${date}.jsonl`), JSON.stringify(event) + "\n");
  }
}

/** In-memory journal, for tests. */
export class MemoryJournal implements JournalSink {
  readonly events = new Map<string, JournalEvent[]>();

  async append(date: string, event: JournalEvent): Promise<void> {
    const list = this.events.get(date) ?? [];
    list.push(event);
    this.events.set(date, list);
  }

  all(date: string): JournalEvent[] {
    return this.events.get(date) ?? [];
  }
}

export async function readJournal(dir: string, date: string): Promise<JournalEvent[]> {
  let text: string;
  try {
    text = await readFile(join(dir, "journal", `${date}.jsonl`), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const events: JournalEvent[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      events.push(JSON.parse(line) as JournalEvent);
    } catch {
      // A line cut short by a crash; the rest of the journal is still usable.
    }
  }
  return events;
}

/** Trading dates with a journal, oldest first. */
export async function journalDates(dir: string): Promise<string[]> {
  try {
    const names = await readdir(join(dir, "journal"));
    return names
      .filter((name) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name))
      .map((name) => name.slice(0, 10))
      .sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

export async function saveBotReport(dir: string, date: string, markdown: string): Promise<string> {
  const reports = join(dir, "reports");
  await mkdir(reports, { recursive: true });
  const file = join(reports, `${date}.md`);
  await writeFile(file, markdown);
  return file;
}
