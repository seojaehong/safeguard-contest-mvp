// 261208 단순판(재홍님 결정): 보관 30분 → 10분. 만료 값만 바꿈(Claude 직접)
import { describe, expect, it } from "vitest";
import {
  CARRY_KEY,
  CARRY_TTL_MS,
  clearCarry,
  hasCarry,
  readCarry,
  saveCarry,
} from "@/lib/risk-v0/first-time/carry";

type Answers = Parameters<typeof saveCarry>[1];

class MemoryStorage implements Storage {
  private readonly items = new Map<string, string>();

  get length(): number {
    return this.items.size;
  }

  clear(): void {
    this.items.clear();
  }

  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }

  key(index: number): string | null {
    return Array.from(this.items.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.items.delete(key);
  }

  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
}

const now = 1_800_000_000_000;
const minute = 60_000;
const requestId = expect.stringMatching(/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i);
const answers: Answers = {
  business: "QA-BUSINESS",
  jobs: ["QA-JOB"],
  customJob: "합성 정리 작업",
  customOnly: false,
  presence: {
    "QA-JOB:A": "no",
    "QA-JOB:B": "yes",
    "QA-JOB:C": "unknown",
  },
};

const allowed = (id: string) => id === answers.business;

/** The row answer shape introduced in v2 is retained in v3. */
function asRowAnswers(value: Answers) {
  const { presence, ...rest } = value as Answers & { presence: Record<string, "yes" | "no" | "unknown"> };
  return { ...rest, rowAnswers: Object.fromEntries(Object.entries(presence).map(([k, v]) =>
    [k, v === "unknown" ? { value: v, source: "question" } : { value: v, source: "proposal", legacy: true }])) };
}

function packet(value: unknown, version = 1): string {
  return JSON.stringify({ v: version, savedAt: now, ...(version === 3 ? { requestId: "8cbbc227-56f7-4bff-966f-ccb8e2690416" } : {}), answers: value });
}

function seeded(raw: string): MemoryStorage {
  const storage = new MemoryStorage();
  storage.setItem("qa-unrelated", "그대로");
  storage.setItem(CARRY_KEY, raw);
  return storage;
}

function expectConsumed(storage: MemoryStorage): void {
  expect(storage.getItem(CARRY_KEY)).toBeNull();
  expect(hasCarry(storage)).toBe(false);
  expect(storage.getItem("qa-unrelated")).toBe("그대로");
}

describe("처음 만들어요 답 이어 쓰기", () => {
  it("공개 키와 유효기간을 사용하고 답과 저장 시각을 한 키에 기록한다", () => {
    expect(CARRY_KEY).toBe("safeclaw:first-time-carry");
    expect(CARRY_TTL_MS).toBe(10 * minute);

    const storage = new MemoryStorage();
    expect(hasCarry(storage)).toBe(false);
    saveCarry(storage, answers, now);

    expect(storage.length).toBe(1);
    expect(hasCarry(storage)).toBe(true);
    expect(JSON.parse(storage.getItem(CARRY_KEY)!)).toStrictEqual({
      v: 3, // delta_11 §18
      savedAt: now,
      requestId,
      answers: asRowAnswers(answers),
    });
  });

  it("직접 적은 일이 서른 자를 넘으면 앞 서른 자만 저장한다", () => {
    const storage = new MemoryStorage();
    const prefix = "가나다라마바사아자차".repeat(3);
    saveCarry(storage, { ...answers, customJob: `${prefix}끝` }, now);

    const expected = { ...answers, customJob: prefix };
    expect(JSON.parse(storage.getItem(CARRY_KEY)!)).toStrictEqual({
      v: 3, // delta_11 §18
      savedAt: now,
      requestId,
      answers: asRowAnswers(expected),
    });
    expect(readCarry(storage, now, allowed)).toStrictEqual(asRowAnswers(expected));
  });

  // delta_12 §2: valid legacy data expires at the rollout boundary too.
  it.each([[1, answers], [2, asRowAnswers(answers)]] as const)("유효시간 안의 v%i 답도 폐기한다", (version, original) => {
    const storage = seeded(packet(original, version));
    const ids: string[] = [];
    expect(readCarry(storage, now + 10 * minute - 1, allowed, id => ids.push(id))).toBeNull();
    expect(ids).toEqual([]);
    expectConsumed(storage);
  });

  it("현재 답은 저장을 마치기 전까지 같은 식별자와 시각으로 남는다", () => {
    const storage = new MemoryStorage();
    storage.setItem("qa-unrelated", "그대로");
    saveCarry(storage, answers, now);
    const raw = storage.getItem(CARRY_KEY)!;
    const ids: string[] = [];
    const readAt = now + 10 * minute - 1;
    for (let i = 0; i < 2; i++) {
      expect(readCarry(storage, readAt, allowed, id => ids.push(id))).toStrictEqual(asRowAnswers(answers));
    }
    expect(ids).toEqual([requestId, ids[0]]);
    expect(storage.getItem(CARRY_KEY)).toBe(raw);
    clearCarry(storage);
    expectConsumed(storage);
    expect(readCarry(storage, readAt, allowed)).toBeNull();
  });

  it("저장한 지 11분이 지난 답은 지우고 돌려주지 않는다", () => {
    const storage = seeded(packet(asRowAnswers(answers), 3));
    expect(readCarry(storage, now + 11 * minute, allowed)).toBeNull();
    expectConsumed(storage);
  });

  it.each([
    ["깨진 JSON", "{"],
    ["버전 2만 있는 값", '{"v":2}'],
    ["버전 1만 있는 값", '{"v":1}'],
    ["현재 행 답에 알 수 없는 버전을 붙인 값", packet(asRowAnswers(answers), 99)],
    ["시각은 있지만 답이 없는 값", JSON.stringify({ v: 3, savedAt: now })],
    ["업종이 문자열이 아닌 값", packet({ ...asRowAnswers(answers), business: 90101 }, 3)],
  ])("%s은 지우고 돌려주지 않는다", (_label, raw) => {
    const storage = seeded(raw);
    // A permissive predicate isolates packet validation from business eligibility.
    expect(readCarry(storage, now, () => true)).toBeNull();
    expectConsumed(storage);
  });

  it("사용자가 고를 수 없는 업종은 유효기간 안이어도 지운다", () => {
    const storage = seeded(packet(asRowAnswers({ ...answers, business: "QA-NOT-OFFERED" }), 3));
    expect(readCarry(storage, now, allowed)).toBeNull();
    expectConsumed(storage);
  });

  it.each([
    ["유효한 답", packet(asRowAnswers(answers), 3)],
    ["아직 검사하지 않은 깨진 값", "{"],
    ["빈 문자열 값", ""],
  ])("범위를 기다리며 %s의 키 존재만 확인하면 원문이 남는다", (_label, raw) => {
    const storage = seeded(raw);
    expect(hasCarry(storage)).toBe(true);
    expect(hasCarry(storage)).toBe(true);
    expect(storage.getItem(CARRY_KEY)).toBe(raw);
    expect(storage.length).toBe(2);
  });

  it.each([
    ["유효하면 복원한다", 9, answers],
    ["기다리는 동안 만료되면 폐기한다", 11, null],
  ] as const)("범위가 생긴 시각에 읽어 %s", (_label, minutes, expected) => {
    const storage = seeded(packet(asRowAnswers(answers), 3));
    expect(hasCarry(storage)).toBe(true);
    expect(readCarry(storage, now + minutes * minute, allowed)).toStrictEqual(expected && asRowAnswers(expected));
    if (expected === null) {
      expectConsumed(storage);
    } else {
      // delta_11 §12: waiting for scope must not consume an unsubmitted answer.
      expect(JSON.parse(storage.getItem(CARRY_KEY)!)).toStrictEqual({
        v: 3, savedAt: now, requestId, answers: asRowAnswers(expected),
      });
      expect(storage.getItem("qa-unrelated")).toBe("그대로");
      expect(hasCarry(storage)).toBe(true);
    }
  });
});
