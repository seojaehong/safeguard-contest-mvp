import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { legalText } from "@/lib/risk-v0/first-time/draft";

const rule = "산업안전보건기준에 관한 규칙";
const ref = (article: string, paragraph: string | undefined, item: string | undefined, title: string, law = rule) => ({ law, article, paragraph, item, title });

it("같은 법과 같은 조 이름은 한 번만 적고 항·호는 모두 남긴다", () => {
  expect(legalText({ legalBasis: [ref("제316조", undefined, "제2호", "꽂음접속기"), ref("제316조", undefined, "제1호", "꽂음접속기"), ref("제13조", "제1항", "제3호", "안전난간")] as never }))
    .toBe(`(참고) ${rule} 제316조 제1호·제2호(꽂음접속기), 제13조 제1항 제3호(안전난간)`);
});

it("법이 다르면 나누어 적고, 일부만 있어도 있는 것만 적는다", () => {
  expect(legalText({ legalBasis: [ref("제3조", "제1항", undefined, "전도의 방지"), ref("제37조", undefined, undefined, "표지", "산업안전보건법")] as never }))
    .toBe(`(참고) ${rule} 제3조 제1항(전도의 방지) / 산업안전보건법 제37조(표지)`);
  expect(legalText({ legalBasis: [{ law: "산업안전보건법" }] as never })).toBe("(참고) 산업안전보건법");
  expect(legalText({ legalBasis: [{ title: "안전난간" }] as never })).toBe("(참고) 안전난간");
  expect(legalText({ legalBasis: [] })).toBe("");
});

it("법 이름과 조가 한 칸에 적힌 자료도 법 이름을 한 번만 적는다", () => {
  expect(legalText({ legalBasis: [{ law: rule + " 제619조의2" }, { law: rule + " 제620조 제1항" }, { law: "산업안전보건법 제41조" }] as never }))
    .toBe(`(참고) ${rule} 제619조의2, 제620조 제1항 / 산업안전보건법 제41조`);
  expect(legalText({ legalBasis: [{ law: "산업안전보건법 제38조", paragraph: "제1항", item: "제2호" }] as never })).toBe("(참고) 산업안전보건법 제38조 제1항 제2호");
});
