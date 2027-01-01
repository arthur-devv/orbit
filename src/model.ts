import { z } from "zod";
import { openDB } from "idb";
const date = z.iso.date().refine((v) => v >= "1000-01-01");
const time = z.iso.time({ precision: -1 });
const base = {
  id: z.uuid(),
  title: z.string().trim().min(1).max(150),
  category: z.string().trim().max(48),
  notes: z.string().max(4000),
};
export const repeats = [
  "",
  "Daily",
  "Weekdays",
  "Weekly",
  "Monthly",
  "Yearly",
] as const;
export type Repeat = (typeof repeats)[number];
const amount = z.number().min(0).max(1e12);
export const itemSchema = z
  .discriminatedUnion("kind", [
    z.strictObject({
      ...base,
      kind: z.literal("Task"),
      date: date.or(z.literal("")),
      priority: z.enum(["Low", "Medium", "High"]),
      done: z.boolean(),
      // Added in 0.2.0. Optional so 0.1.0 backups still import.
      repeat: z.enum(repeats).default(""),
      // Added in 1.0.0. A checklist of smaller steps.
      steps: z
        .array(
          z.strictObject({
            id: z.uuid(),
            title: z.string().trim().min(1).max(150),
            done: z.boolean(),
          }),
        )
        .max(50)
        .default([]),
    }),
    z.strictObject({
      ...base,
      kind: z.literal("Goal"),
      date,
      target: amount.positive(),
      current: amount,
      unit: z.string().trim().min(1).max(32),
      plan: z.string().max(1000),
      reason: z.string().max(1000),
    }),
    z.strictObject({
      ...base,
      kind: z.literal("Event"),
      date,
      start: time.or(z.literal("")),
      end: time.or(z.literal("")),
    }),
  ])
  .refine(
    (v) =>
      v.kind !== "Event" ||
      (!v.start && !v.end) ||
      (!!v.start && v.start < v.end),
    "End time must be after start time.",
  );
export const schema = z
  .strictObject({
    version: z.literal(1),
    name: z.string().trim().max(40),
    theme: z.enum(["Dark", "Light", "System"]),
    monday: z.boolean(),
    clock24: z.boolean(),
    // Added in 1.0.0. The local date of the last JSON export.
    backedUp: date.or(z.literal("")).default(""),
    items: z.array(itemSchema),
  })
  .refine(
    (d) => new Set(d.items.map((i) => i.id)).size === d.items.length,
    "Duplicate IDs",
  );
export type Data = z.infer<typeof schema>;
export type Item = z.infer<typeof itemSchema>;
export type Kind = Item["kind"];
export type Task = Extract<Item, { kind: "Task" }>;
export type Goal = Extract<Item, { kind: "Goal" }>;
export const fresh: Data = {
  version: 1,
  name: "",
  theme: "Dark",
  monday: true,
  clock24: false,
  backedUp: "",
  items: [],
};
export function day(d = new Date()) {
  return [
    String(d.getFullYear()).padStart(4, "0"),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
export const local = (s: string) => new Date(s + "T12:00:00");
export function shift(s: string, n: number, months = false) {
  const d = local(s);
  if (months) {
    const num = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + n);
    d.setDate(
      Math.min(num, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()),
    );
  } else d.setDate(d.getDate() + n);
  return day(d);
}
export function weekStart(s: string, monday: boolean) {
  return shift(s, -((local(s).getDay() + 7 - Number(monday)) % 7));
}
export const fmt = (
  s: string,
  opt: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" },
) => local(s).toLocaleDateString("en-US", opt);
export function suggestedTimes(date: string, now = new Date()) {
  const minutes = now.getHours() * 60 + now.getMinutes();
  const start =
    date === day(now)
      ? Math.min(1438, Math.max(540, Math.ceil(minutes / 30) * 30))
      : 540;
  const format = (m: number) =>
    String(Math.floor(m / 60)).padStart(2, "0") +
    ":" +
    String(m % 60).padStart(2, "0");
  return { start: format(start), end: format(Math.min(start + 60, 1439)) };
}
export function clock(s: string, h24: boolean) {
  if (!s) return "All day";
  const [h, m] = s.split(":");
  return h24 ? s : (+h % 12 || 12) + ":" + m + (+h >= 12 ? " PM" : " AM");
}
export const percent = (g: Goal) =>
  Math.min(
    g.current >= g.target ? 100 : 99,
    Math.round((g.current / g.target) * 100),
  );
export const priorities = { High: 3, Medium: 2, Low: 1 };
export function selectTasks(
  tasks: Task[],
  today: string,
  filter: string,
  query: string,
  cat: string,
  sort: string,
) {
  return tasks
    .filter(
      (t) =>
        (!cat || t.category === cat) &&
        [t.title, t.notes, t.category]
          .join(" ")
          .toLowerCase()
          .includes(query.toLowerCase()) &&
        (filter === "Completed"
          ? t.done
          : !t.done &&
            (filter === "All" ||
              (filter === "Today"
                ? t.date === today
                : filter === "Upcoming"
                  ? t.date > today
                  : !!t.date && t.date < today))),
    )
    .sort((a, b) =>
      sort === "Priority"
        ? priorities[b.priority] - priorities[a.priority]
        : sort === "Title"
          ? a.title.localeCompare(b.title)
          : (a.date || "z").localeCompare(b.date || "z"),
    );
}
export type RecordState = { revision: number; data: Data };
const connect = () =>
  openDB("orbit", 1, {
    upgrade(db) {
      db.createObjectStore("workspace");
    },
  });
let connection: ReturnType<typeof connect>;
export async function load(): Promise<RecordState> {
  const db = await (connection = connect());
  const rec = await db.get("workspace", 1);
  return rec
    ? { revision: rec.revision, data: schema.parse(rec.data) }
    : { revision: 0, data: fresh };
}
export async function save(data: Data, revision: number) {
  const next = { revision: revision + 1, data: schema.parse(data) };
  const tx = (await connection).transaction("workspace", "readwrite");
  if (((await tx.store.get(1))?.revision ?? 0) !== revision)
    throw Error("Orbit changed in another tab. Reload before editing.");
  await tx.store.put(next, 1);
  await tx.done;
  return next;
}

// The next due date of a recurring task after it is completed. It always lands
// after today, so completing an overdue daily task schedules it for tomorrow.
export function nextDate(date: string, repeat: Repeat, today: string) {
  if (!repeat) return date;
  const step = (d: string) => {
    if (repeat === "Daily") return shift(d, 1);
    if (repeat === "Weekly") return shift(d, 7);
    if (repeat === "Monthly") return shift(d, 1, true);
    if (repeat === "Yearly") return shift(d, 12, true);
    let n = shift(d, 1);
    while ([0, 6].includes(local(n).getDay())) n = shift(n, 1);
    return n;
  };
  let next = step(date || today);
  while (next <= today) next = step(next);
  return next;
}
const weekdays = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];
const months = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];
// Only real month names and their usual abbreviations, so ordinary words
// that merely start with one ("mars", "janitor", "decide") stay in the title.
const monthPattern =
  "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|" +
  "jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|" +
  "nov(?:ember)?|dec(?:ember)?";
export type Quick = {
  title: string;
  date?: string;
  priority?: Task["priority"];
  category?: string;
  repeat?: Repeat;
  found: string[];
};
// Todoist-style quick add: pulls dates, priorities (p1–p3), #categories and
// "every …" repeats out of a task name.
export function parseQuick(text: string, today: string): Quick {
  const out: Quick = { title: text, found: [] };
  const take = (re: RegExp, use: (m: RegExpMatchArray) => boolean | void) => {
    const m = out.title.match(re);
    if (m && use(m) !== false) {
      out.title = out.title.replace(m[0], " ");
      out.found.push(m[0].trim());
    }
  };
  const word = (s: string) => new RegExp("(?:^|\\s)" + s + "(?=\\s|$)", "i");
  take(
    word(
      "(?:every\\s+(day|weekday|week|month|year)|(daily|weekly|monthly|yearly))",
    ),
    (m) => {
      const k = (m[1] ?? m[2]).toLowerCase();
      out.repeat = (
        {
          day: "Daily",
          daily: "Daily",
          weekday: "Weekdays",
          week: "Weekly",
          weekly: "Weekly",
          month: "Monthly",
          monthly: "Monthly",
          year: "Yearly",
          yearly: "Yearly",
        } as const
      )[k];
    },
  );
  take(word("p([1-3])"), (m) => {
    out.priority = (["High", "Medium", "Low"] as const)[+m[1] - 1];
  });
  take(/(?:^|\s)#([\p{L}\p{N}_-]{1,48})(?=\s|$)/u, (m) => {
    out.category = m[1];
  });
  take(word("(today|tod|tomorrow|tmr|next week)"), (m) => {
    const k = m[1].toLowerCase();
    out.date =
      k === "today" || k === "tod"
        ? today
        : k === "next week"
          ? shift(today, 7 - ((local(today).getDay() + 6) % 7))
          : shift(today, 1);
  });
  if (!out.date)
    take(word("in (\\d{1,3}) days?"), (m) => {
      out.date = shift(today, +m[1]);
    });
  if (!out.date)
    take(word("(?:on )?(" + weekdays.join("|") + ")"), (m) => {
      const target = weekdays.indexOf(m[1].toLowerCase());
      const gap = (target - local(today).getDay() + 7) % 7 || 7;
      out.date = shift(today, gap);
    });
  if (!out.date)
    take(
      word(
        "(?:(\\d{1,2})\\s+(" +
          monthPattern +
          ")|(" +
          monthPattern +
          ")\\s+(\\d{1,2}))",
      ),
      (m) => {
        const month =
          months.indexOf((m[2] ?? m[3]).toLowerCase().slice(0, 3)) + 1;
        const num = +(m[1] ?? m[4]);
        let year = +today.slice(0, 4);
        const make = (y: number) =>
          String(y).padStart(4, "0") +
          "-" +
          String(month).padStart(2, "0") +
          "-" +
          String(num).padStart(2, "0");
        if (num < 1 || num > new Date(year, month, 0).getDate()) return false;
        if (make(year) < today) year++;
        if (num > new Date(year, month, 0).getDate()) return false;
        out.date = make(year);
      },
    );
  out.title = out.title.replace(/\s+/g, " ").trim();
  out.found.sort((a, b) => text.indexOf(a) - text.indexOf(b));
  return out;
}

// Splits open tasks into Todoist-style day groups: Overdue, Today, Tomorrow,
// each later date in order, then tasks without a date.
export function groupTasks(tasks: Task[], today: string) {
  const groups = new Map<string, Task[]>();
  const key = (t: Task) =>
    !t.date ? "none" : t.date < today ? "overdue" : t.date;
  for (const t of tasks) {
    const k = key(t);
    groups.set(k, [...(groups.get(k) ?? []), t]);
  }
  const order = (k: string) =>
    k === "overdue" ? "0" : k === "none" ? "z" : "1" + k;
  return [...groups.entries()]
    .sort(([a], [b]) => order(a).localeCompare(order(b)))
    .map(([k, list]) => ({
      key: k,
      label:
        k === "overdue"
          ? "Overdue"
          : k === "none"
            ? "No date"
            : k === today
              ? "Today"
              : k === shift(today, 1)
                ? "Tomorrow"
                : fmt(k, { weekday: "long", month: "short", day: "numeric" }),
      tasks: list,
    }));
}
// Open task counts per category, for the sidebar's project list.
export function projects(items: Item[]) {
  const counts = new Map<string, number>();
  for (const i of items)
    if (i.kind === "Task" && i.category)
      counts.set(i.category, (counts.get(i.category) ?? 0) + (i.done ? 0 : 1));
  return [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, open]) => ({ name, open }));
}
// "today", "yesterday" or "N days ago"; "never" for an empty date.
export function ago(date: string, today: string) {
  if (!date) return "never";
  const days = Math.round(
    (local(today).getTime() - local(date).getTime()) / 864e5,
  );
  return days <= 0 ? "today" : days === 1 ? "yesterday" : days + " days ago";
}
