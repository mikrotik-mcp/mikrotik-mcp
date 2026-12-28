import { defineTool, READ, WRITE, DESTRUCTIVE } from "../core/registry";
import type { ToolModule } from "../core/registry";
import {
  reset,
  resetInput,
  sandbox,
  practiceInput,
  study,
  studyInput,
  submit,
  submitInput,
} from "../learning/lab";
import { tutor, tutorInput } from "../learning/tutor";

function response(value: Record<string, unknown>) {
  return { text: JSON.stringify(value), structuredContent: value, hint: false as const };
}
export const learningLabTools: ToolModule = [
  defineTool({
    name: "learning_lab",
    title: "Explore Interactive Learning Lab",
    noDevice: true,
    hostOnly: true,
    annotations: READ,
    description:
      "List offline MikroTik lessons, resume progress or preview an answer. Start with no arguments. Use lesson and step IDs, then demo for a worked example. Never runs a router command.",
    inputSchema: studyInput.shape,
    async handler(args) {
      return response(await study(args));
    },
  }),
  defineTool({
    name: "learning_lab_packet",
    title: "Trace a practice packet",
    noDevice: true,
    hostOnly: true,
    annotations: READ,
    description:
      "Trace a synthetic TCP packet through a sample RouterOS firewall. LAN crosses the router, WAN targets the router. No live export or router connection.",
    inputSchema: practiceInput.shape,
    async handler(args) {
      return response(sandbox(args));
    },
  }),
  defineTool({
    name: "learning_lab_tutor",
    title: "Ask the learning tutor",
    noDevice: true,
    hostOnly: true,
    annotations: READ,
    description:
      "Ask about a practice step or an MCP tool. Retrieve lesson guidance and current schema fields. Only supply model when the user requests local Ollama inference. Never submit secrets. No router I/O.",
    inputSchema: tutorInput.shape,
    async handler(args, ctx) {
      return response(await tutor(args, ctx.tools));
    },
  }),
  defineTool({
    name: "learning_lab_submit",
    title: "Check a lesson step and save progress",
    noDevice: true,
    hostOnly: true,
    annotations: WRITE,
    description:
      "Validate one current step in order and save its attempt and completion counters in the selected workspace learner profile. Check feedback.passed. No router I/O.",
    inputSchema: submitInput.shape,
    async handler(args) {
      return response(await submit(args));
    },
  }),
  defineTool({
    name: "learning_lab_reset",
    title: "Reset a practice lesson",
    noDevice: true,
    hostOnly: true,
    annotations: DESTRUCTIVE,
    description:
      "Clear only the specified workspace learner’s lesson counters on this version track after explicit confirmation. No router I/O.",
    inputSchema: resetInput.shape,
    async handler(args) {
      return response(await reset(args));
    },
  }),
];
