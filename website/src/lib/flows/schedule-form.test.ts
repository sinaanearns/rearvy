import assert from "node:assert/strict";
import test from "node:test";

import { cleanSchedule } from "./editor";
import { DEFAULT_FORM, describeForm, fromParams, toParams, type ScheduleForm } from "./schedule-form";

const forms: ScheduleForm[] = [
  { ...DEFAULT_FORM, frequency: "hourly" },
  { ...DEFAULT_FORM, frequency: "hourly", startHour: 9, endHour: 17, days: [1, 2, 3, 4, 5] },
  { ...DEFAULT_FORM, frequency: "hourly", startHour: 8, endHour: 8 },
  { ...DEFAULT_FORM, frequency: "daily", time: "07:30" },
  { ...DEFAULT_FORM, frequency: "weekly", days: [1, 4], time: "18:00" },
  { ...DEFAULT_FORM, frequency: "monthly", dayOfMonth: 15, time: "10:00" },
  { ...DEFAULT_FORM, frequency: "manual" },
];

test("every form round-trips through engine parameters the engine accepts", () => {
  for (const form of forms) {
    const params = toParams(form);
    if (params) assert.doesNotThrow(() => cleanSchedule(params), JSON.stringify(params));
    const back = fromParams(params);
    assert.ok(back, `could not read back ${JSON.stringify(params)}`);
    assert.equal(back.frequency, form.frequency);
    assert.deepEqual(toParams(back), params);
  }
});

test("hourly across the whole day and week is the plain hourly mode", () => {
  assert.deepEqual(toParams({ ...DEFAULT_FORM, frequency: "hourly" }), { mode: "hourly", minute: 0 });
  assert.deepEqual(toParams(forms[1]), { mode: "cron", cron: "0 9-17 * * 1,2,3,4,5" });
});

test("schedules the form cannot show come back as null so they are kept", () => {
  assert.equal(fromParams({ mode: "interval", everyMinutes: 30 }), null);
  assert.equal(fromParams({ mode: "cron", cron: "*/15 * * * *" }), null);
  assert.equal(fromParams({ mode: "hourly", minute: 30 }), null);
});

test("describeForm reads like the table column", () => {
  assert.equal(describeForm({ ...DEFAULT_FORM, frequency: "hourly" }), "Hourly, 12:00 AM–11:59 PM");
  assert.equal(describeForm(forms[1]), "Hourly on Weekdays, 9:00 AM–5:59 PM");
  assert.equal(describeForm(forms[4]), "Weekly on Mon, Thu at 6:00 PM");
});
