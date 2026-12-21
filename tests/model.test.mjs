import test from "node:test";
import assert from "node:assert/strict";
import {
  schema,
  day,
  shift,
  weekStart,
  clock,
  selectTasks,
  percent,
  fresh,
} from "../src/model.ts";
const base = {
  id: crypto.randomUUID(),
  title: "Test",
  date: "2028-02-29",
  notes: "",
  category: "Work",
};
const event = { ...base, kind: "Event", start: "08:30", end: "09:00" };
const goal = {
  ...base,
  kind: "Goal",
  target: 100,
  current: 0,
  unit: "km",
  plan: "",
  reason: "",
};
const task = { ...base, kind: "Task", done: false, priority: "Low" };
function valid(...items) {
  return schema.safeParse({ ...fresh, items }).success;
}
test("local days and DST", () => {
  assert.equal(day(new Date(2025, 0, 1, 0, 30)), "2025-01-01");
  assert.equal(shift("2026-03-28", 2), "2026-03-30");
  assert.equal(shift("2026-10-26", -2), "2026-10-24");
});
// The clocks change on these Sundays in Los Angeles and Auckland.
for (const [zone, saturday, sunday, monday, week] of [
  ["Los Angeles", "2026-03-07", "2026-03-08", "2026-03-09", "2026-03-02"],
  ["Los Angeles", "2026-10-31", "2026-11-01", "2026-11-02", "2026-10-26"],
  ["Auckland", "2026-04-04", "2026-04-05", "2026-04-06", "2026-03-30"],
  ["Auckland", "2026-09-26", "2026-09-27", "2026-09-28", "2026-09-21"],
]) {
  test(`calendar days across the ${zone} clock change on ${sunday}`, () => {
    assert.equal(shift(saturday, 2), monday);
    assert.equal(shift(monday, -2), saturday);
    assert.equal(weekStart(sunday, true), week);
    assert.equal(ago(saturday, monday), "2 days ago");
    assert.equal(nextDate(saturday, "Daily", sunday), monday);
  });
}
test("clamp month ends and cross years", () => {
  assert.equal(shift("2028-01-31", 1, true), "2028-02-29");
  assert.equal(shift("2025-01-31", -1, true), "2024-12-31");
});
test("week boundaries", () => {
  assert.equal(weekStart("2026-01-04", true), "2025-12-29");
  assert.equal(weekStart("2026-01-04", false), "2026-01-04");
});
test("time formats", () => {
  assert.equal(clock("00:00", false), "12:00 AM");
  assert.equal(clock("12:30", false), "12:30 PM");
  assert.equal(clock("15:05", true), "15:05");
  assert.equal(clock("", true), "All day");
});
test("reject malformed and incompatible imports", () => {
  assert.ok(valid(task));
  assert.ok(valid({ ...task, date: "" }));
  assert.ok(!valid(task, task));
  assert.ok(!valid({ ...task, title: "  " }));
  assert.ok(!valid({ ...event, date: "2026-02-29" }));
  assert.ok(!schema.safeParse({ ...fresh, version: 2 }).success);
  assert.ok(!valid({ ...task, unknown: true }));
});
test("single day times must be paired and ordered", () => {
  assert.ok(valid(event));
  assert.ok(valid({ ...event, start: "", end: "" }));
  for (const end of ["", "08:30", "07:00", "25:30"])
    assert.ok(!valid({ ...event, end }));
});
test("goal progress cannot round up to completion", () => {
  assert.ok(valid(goal));
  assert.ok(!valid({ ...goal, target: 0 }));
  assert.ok(!valid({ ...goal, current: -1 }));
  assert.equal(percent({ ...goal, current: 99.9 }), 99);
  assert.equal(percent({ ...goal, current: 110 }), 100);
});
test("views, categories, query and priority", () => {
  const tasks = [
    task,
    { ...task, done: true },
    { ...task, date: "" },
    { ...task, date: "2028-02-28" },
    { ...task, date: "2028-03-01", category: "Home", priority: "High" },
  ];
  const list = (filter, query = "", cat = "", sort = "Due date") =>
    selectTasks(tasks, task.date, filter, query, cat, sort);
  assert.deepEqual(list("All"), [tasks[3], task, tasks[4], tasks[2]]);
  assert.deepEqual(list("Overdue"), [tasks[3]]);
  assert.deepEqual(list("Completed"), [tasks[1]]);
  assert.deepEqual(list("Upcoming"), [tasks[4]]);
  assert.deepEqual(list("Today", "tEsT", "Work"), [task]);
  assert.equal(list("All", "", "", "Priority")[0], tasks[4]);
  assert.equal(list("Today", "", "Home").length, 0);
});
import { suggestedTimes } from "../src/model.ts";
test("suggested event times stay on the selected day", () => {
  const now = new Date(2026, 5, 16, 14, 12);
  assert.deepEqual(suggestedTimes("2026-06-16", now), {
    start: "14:30",
    end: "15:30",
  });
  assert.deepEqual(suggestedTimes("2026-06-17", now), {
    start: "09:00",
    end: "10:00",
  });
  assert.deepEqual(
    suggestedTimes("2026-06-16", new Date(2026, 5, 16, 23, 55)),
    { start: "23:58", end: "23:59" },
  );
});
import { nextDate, parseQuick } from "../src/model.ts";
test("0.1.0 tasks import without a repeat and invalid repeats fail", () => {
  const parsed = schema.parse({ ...fresh, items: [task] });
  assert.equal(parsed.items[0].repeat, "");
  assert.ok(valid({ ...task, repeat: "Weekly" }));
  assert.ok(!valid({ ...task, repeat: "Hourly" }));
});
test("recurring tasks move past today", () => {
  const today = "2026-06-16"; // Tuesday
  assert.equal(nextDate("2026-06-16", "Daily", today), "2026-06-17");
  assert.equal(nextDate("2026-06-10", "Daily", today), "2026-06-17");
  assert.equal(nextDate("2026-06-16", "Weekly", today), "2026-06-23");
  assert.equal(nextDate("2026-06-30", "Weekly", today), "2026-07-07");
  assert.equal(nextDate("2026-01-31", "Monthly", "2026-01-31"), "2026-02-28");
  assert.equal(nextDate("2028-02-29", "Yearly", "2028-02-29"), "2029-02-28");
  assert.equal(nextDate("2026-06-19", "Weekdays", "2026-06-19"), "2026-06-22");
  assert.equal(nextDate("", "Daily", today), "2026-06-17");
  assert.equal(nextDate("2026-06-16", "", today), "2026-06-16");
});
test("quick add pulls details out of the task name", () => {
  const today = "2026-06-16"; // Tuesday
  assert.deepEqual(
    parseQuick("Call mum tomorrow p1 #Family every week", today),
    {
      title: "Call mum",
      date: "2026-06-17",
      priority: "High",
      category: "Family",
      repeat: "Weekly",
      found: ["tomorrow", "p1", "#Family", "every week"],
    },
  );
  assert.equal(parseQuick("Gym friday", today).date, "2026-06-19");
  assert.equal(parseQuick("Gym on Tuesday", today).date, "2026-06-23");
  assert.equal(parseQuick("Review next week", today).date, "2026-06-22");
  assert.equal(parseQuick("Pay rent in 3 days", today).date, "2026-06-19");
  assert.equal(parseQuick("Taxes 15 apr", today).date, "2027-04-15");
  assert.equal(parseQuick("Party Jun 20", today).date, "2026-06-20");
  assert.equal(parseQuick("Bad date feb 30", today).date, undefined);
  const plain = parseQuick("Write p10 report#draft todays", today);
  assert.deepEqual(plain, {
    title: "Write p10 report#draft todays",
    found: [],
  });
});
import { groupTasks, projects, ago } from "../src/model.ts";
test("1.0 fields default for older backups and are validated", () => {
  const parsed = schema.parse({ ...fresh, backedUp: undefined, items: [task] });
  assert.equal(parsed.backedUp, "");
  assert.deepEqual(parsed.items[0].steps, []);
  const step = { id: crypto.randomUUID(), title: "Step", done: false };
  assert.ok(valid({ ...task, steps: [step] }));
  assert.ok(!valid({ ...task, steps: [{ ...step, title: " " }] }));
  assert.ok(!valid({ ...task, steps: Array(51).fill(step) }));
  assert.ok(!schema.safeParse({ ...fresh, backedUp: "soon" }).success);
});
test("tasks group by day with overdue first and undated last", () => {
  const today = "2026-06-16";
  const at = (date, title = date) => ({ ...task, title, date });
  const groups = groupTasks(
    [
      at(""),
      at("2026-06-20"),
      at("2026-06-01"),
      at(today),
      at("2026-06-17"),
      at("2026-06-10"),
    ],
    today,
  );
  assert.deepEqual(
    groups.map((g) => [g.label, g.tasks.length]),
    [
      ["Overdue", 2],
      ["Today", 1],
      ["Tomorrow", 1],
      ["Saturday, Jun 20", 1],
      ["No date", 1],
    ],
  );
});
test("projects count open tasks per category", () => {
  assert.deepEqual(
    projects([
      task,
      { ...task, done: true },
      { ...task, category: "Home" },
      { ...task, category: "" },
      goal,
    ]),
    [
      { name: "Home", open: 1 },
      { name: "Work", open: 1 },
    ],
  );
});
test("backup age reads naturally", () => {
  assert.equal(ago("", "2026-06-16"), "never");
  assert.equal(ago("2026-06-16", "2026-06-16"), "today");
  assert.equal(ago("2026-06-15", "2026-06-16"), "yesterday");
  assert.equal(ago("2026-03-20", "2026-03-30"), "10 days ago");
});
