import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (file: string) => readFileSync(`${process.cwd()}/${file}`, "utf8");
const pick = (source: string, name: string) => new RegExp(`${name}: "([^"]+)"`).exec(source)?.[1];

// 두 점검은 한 화면 틀을 함께 쓴다. 열쇠가 섞이거나 바뀌면 이미 답한 것이 사라진다.
it("두 점검의 답은 서로 다른 열쇠로 남고 6+1 의 열쇠는 그대로다", () => {
  const factory = pick(read("components/FactoryCheck.tsx"), "storageKey");
  const cold = pick(read("components/ColdCheck.tsx"), "storageKey");
  expect(factory).toBe("safeclaw:factory-check:2");
  expect(cold).toMatch(/^safeclaw:cold-check/);
});

it("함께 쓰는 화면 틀은 답을 서버로 보내지 않는다", () => {
  expect(read("components/CheckRunner.tsx")).not.toMatch(/\bfetch\(|sendBeacon|XMLHttpRequest|server action/i);
});
