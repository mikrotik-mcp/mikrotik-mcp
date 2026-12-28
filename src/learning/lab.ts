import { z } from "zod";
import { getConfig } from "../core/runtime";
import { installedVersion, lessons, profile } from "./lessons";
import type { Lesson, Profile, Step } from "./lessons";
import { packetInput, practicePacket } from "./practice";
import { LabError, workspaceStore } from "./progress";
import type { Scores } from "./progress";

const key = z.string().min(1).max(48);
const answer = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .describe("Use an option value or the requested practice input. Never include real router data.");
export const studyInput = z
  .object({
    ...profile,
    lesson: key.optional().describe("Lesson ID. Omit to resume the last unfinished lesson."),
    step: key
      .optional()
      .describe("Step ID for preview or review. Omit for the next unfinished step."),
    answer: answer.optional().describe("Try an answer without recording progress."),
    demo: z
      .boolean()
      .optional()
      .describe("Show a worked example with the expected outcome. Does not advance progress."),
  })
  .strict();
export const submitInput = z
  .object({
    ...profile,
    lesson: key,
    step: key,
    answer,
  })
  .strict();
export const resetInput = z.object({ ...profile, lesson: key, confirm: z.literal(true) }).strict();
export const practiceInput = z.object({ packet: packetInput }).strict();

function lookup(track: Lesson[], id: string) {
  const lesson = track.find((l) => l.id === id);
  if (!lesson) throw new LabError("Unknown lesson. Open the scenario library to see current IDs.");
  if (lesson.requires) throw new LabError(lesson.requires);
  return lesson;
}

function publicStep({ id, tool, prompt, hint, options, placeholder }: Step) {
  return { id, tool, prompt, hint, options, placeholder };
}

function report(p: Profile, track: Lesson[], scores: Scores, lesson: Lesson, step: Step) {
  const catalog = track.map((l) => ({
    id: l.id,
    title: l.title,
    level: l.level,
    requires: l.requires,
    total: l.steps.length,
    completed: scores[l.id]?.completed ?? 0,
    attempts: scores[l.id]?.attempts ?? 0,
    updated: scores[l.id]?.updated,
  }));
  const index = catalog.findIndex((l) => l.id === lesson.id);
  const selected = catalog[index];
  const next = lesson.steps[selected.completed];
  const nextLesson = [...catalog.slice(index + 1), ...catalog.slice(0, index)].find(
    (l) => !l.requires && l.completed < l.total,
  );
  return {
    profile: { learner: p.learner, routeros: p.routeros, mcp: p.mcp },
    installedVersion,
    catalog,
    lesson: {
      ...selected,
      context: lesson.context,
      guide: lesson.guide,
      steps: lesson.steps.map((s) => ({ id: s.id, tool: s.tool })),
    },
    step: publicStep(step),
    nextStep: next?.id,
    nextLesson: nextLesson?.id,
    canSave: !getConfig().readOnly,
  };
}

const storage = () => workspaceStore(getConfig().dashboard);

/** Read progress or evaluate a practice attempt without touching counters. */
export async function study(input: z.output<typeof studyInput>, store = storage()) {
  const track = lessons(input);
  const scores = await store.progress(input);
  const open = track.filter((l) => !l.requires && (scores[l.id]?.completed ?? 0) < l.steps.length);
  const lesson = input.lesson
    ? lookup(track, input.lesson)
    : (open.sort((a, b) => (scores[b.id]?.updated ?? 0) - (scores[a.id]?.updated ?? 0))[0] ??
      track[0]);
  const position = scores[lesson.id]?.completed ?? 0;
  const step = input.step
    ? lesson.steps.find((s) => s.id === input.step)
    : lesson.steps[Math.min(position, lesson.steps.length - 1)];
  if (!step) throw new LabError("Unknown step for this lesson.");
  if (input.demo && input.answer) throw new LabError("Choose demo or a practice answer.");
  const answer = input.demo ? step.demo : input.answer;
  return {
    ...report(input, track, scores, lesson, step),
    feedback: answer
      ? { ...step.check(answer), saved: false, demonstration: input.demo ? step.demo : undefined }
      : undefined,
  };
}

/** Only an answer to the current step can advance a learner. Preview and tutor calls never count. */
export async function submit(input: z.output<typeof submitInput>, store = storage()) {
  if (getConfig().readOnly)
    throw new LabError("Read-only mode. Use a practice answer without saving.");
  const track = lessons(input);
  const lesson = lookup(track, input.lesson);
  const expected = lesson.steps.findIndex((s) => s.id === input.step);
  if (expected < 0) throw new LabError("Unknown step for this lesson.");
  const step = lesson.steps[expected];
  const result = step.check(input.answer);
  const scores = await store.progress(input, { lesson: lesson.id, expected, pass: result.passed });
  return { ...report(input, track, scores, lesson, step), feedback: { ...result, saved: true } };
}

export async function reset(input: z.output<typeof resetInput>, store = storage()) {
  if (getConfig().readOnly || input.confirm !== true)
    throw new LabError("Reset requires write access and confirmation.");
  const track = lessons(input);
  const lesson = lookup(track, input.lesson);
  const scores = await store.progress(input, { lesson: lesson.id, reset: true });
  return report(input, track, scores, lesson, lesson.steps[0]);
}

export function sandbox(input: z.output<typeof practiceInput>) {
  return practicePacket(input.packet);
}
export type StudyReport = Awaited<ReturnType<typeof study>>;
