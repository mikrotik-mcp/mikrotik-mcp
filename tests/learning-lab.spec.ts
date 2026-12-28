import { existsSync } from "node:fs";
import { describe, expect, test } from "vite-plus/test";
import { lessons } from "../src/learning/lessons";
import { practicePacket } from "../src/learning/practice";
import { practiceInput, studyInput } from "../src/learning/lab";

const course = lessons(studyInput.parse({}));
const find = (id: string, step: string) =>
  course.find((l) => l.id === id)!.steps.find((s) => s.id === step)!;

describe("Interactive Learning Lab", () => {
  test("every example works and refers to a documented tool and lesson", () => {
    expect(new Set(course.map((l) => l.id)).size).toBe(10);
    expect(course.flatMap((l) => l.steps)).toHaveLength(25);
    for (const routeros of ["6.49.18", "7.0", "7.25.3"]) {
      for (const mcp of ["installed", "7.10.0", "7.19.0"] as const) {
        for (const lesson of lessons({ routeros, mcp })) {
          expect(existsSync(`docs/content/docs/${lesson.guide}.md`)).toBe(true);
          expect(new Set(lesson.steps.map((s) => s.id)).size).toBe(lesson.steps.length);
          for (const s of lesson.steps) {
            expect(existsSync(`schemas/tools/${s.tool}.json`)).toBe(true);
            expect(s.check(s.demo).passed).toBe(true);
            expect(s.check("invalid").passed).toBe(false);
            for (const o of s.options) {
              const grade = s.check(o.value);
              expect(grade.passed).toBe(o.value === s.demo);
              expect(grade.explanation).toBeTruthy();
            }
          }
        }
      }
    }
  });
  test("RouterOS and MCP change practice material and explain locks", () => {
    const old = lessons({ routeros: "6.49.18", mcp: "7.10.0" });
    expect(old.filter((l) => l.requires).map((l) => l.id)).toEqual(["wireguard", "workflow"]);
    expect(old.find((l) => l.id === "dns")!.steps.at(-1)!.demo).toBe("v6");
    expect(old.find((l) => l.id === "decision")!.steps.at(-1)!.id).toBe("legacy");
    expect(find("decision", "receipt").check("late").evidence).toBeDefined();
    expect(course.some((l) => l.requires)).toBe(false);
    for (const input of [
      { routeros: "7.x" },
      { mcp: "unknown" },
      { learner: "../West" },
      { device: "West" },
    ]) {
      expect(studyInput.safeParse(input).success).toBe(false);
    }
  });
  test("packet traces and grading require both flows to hold on the same policy", () => {
    const packet = { side: "WAN", port: 22, policy: "baseline" } as const;
    expect(practicePacket(packet)).toMatchObject({ path: "input", verdict: "drop" });
    expect(practicePacket({ ...packet, policy: "open-ssh" }).verdict).toBe("accept");
    expect(practicePacket({ ...packet, side: "LAN", port: 443 })).toMatchObject({
      path: "forward",
      verdict: "accept",
    });
    expect(find("firewall", "change").check("deny-web").explanation).toContain("HTTPS");
    expect(find("firewall", "change").check("open-ssh").explanation).toContain("WAN");
    for (const override of [
      { port: 0 },
      { port: 65536 },
      { config: "/export" },
      { device: "West" },
    ]) {
      expect(practiceInput.safeParse({ packet: { ...packet, ...override } }).success).toBe(false);
    }
  });
  test("typed answers are assessed against the exercise without executing supplied arguments", () => {
    const dns = find("dns", "record");
    expect(dns.check('{"name":"example.com"}').passed).toBe(true);
    for (const value of [
      "{",
      "null",
      '{"name":"example.com","type":"AAAA"}',
      '{"name":"example.com","server":"localhost"}',
      '{"name":"other.example"}',
    ]) {
      expect(dns.check(value).passed).toBe(false);
    }
    const reserve = find("capacity", "reserve");
    expect(reserve.check("39").explanation).toContain("1 Mbps");
    expect(reserve.check("41").passed).toBe(false);
    expect(reserve.check("0x28").passed).toBe(false);
    expect(reserve.check("40").passed).toBe(true);
  });
});
