import { z } from "zod";
import { getConfig } from "../core/runtime";
import {
  practiceInput,
  reset,
  resetInput,
  sandbox,
  study,
  studyInput,
  submit,
  submitInput,
} from "../learning/lab";
import { tutor, tutorInput } from "../learning/tutor";
import { LabError } from "../learning/progress";
import { DashboardInputError, readOperationBody } from "./bounded-request";

export async function learningLabRoute(req: Request, action: string) {
  const send = (value: unknown, status = 200) =>
    Response.json(value, { status, headers: { "cache-control": "no-store" } });
  if (req.method !== "POST") return send({ error: "POST required" }, 405);
  if (req.headers.get("sec-fetch-site") === "cross-site")
    return send({ error: "Cross-origin operation denied" }, 403);
  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
    return send({ error: "JSON required" }, 415);
  if (getConfig().readOnly && (action === "submit" || action === "reset"))
    return send({ error: "Read-only mode. Try a practice answer." }, 403);
  try {
    const body: unknown = JSON.parse(await readOperationBody(req, 4096));
    switch (action) {
      case "study":
        return send(await study(studyInput.parse(body)));
      case "submit":
        return send(await submit(submitInput.parse(body)));
      case "reset":
        return send(await reset(resetInput.parse(body)));
      case "packet":
        return send(sandbox(practiceInput.parse(body)));
      case "tutor":
        return send(await tutor(tutorInput.parse(body)));
      default:
        return send({ error: "Unknown learning action" }, 404);
    }
  } catch (error) {
    if (error instanceof DashboardInputError) return send({ error: error.message }, error.status);
    if (error instanceof LabError) return send({ error: error.message }, 400);
    if (error instanceof SyntaxError || error instanceof z.ZodError)
      return send({ error: "Check the learning inputs and version format." }, 400);
    return send({ error: "Learning Lab is unavailable. Check workspace storage and retry." }, 500);
  }
}
