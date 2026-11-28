// 재해형태 대응표(harm-lexicon) — 갈래별 양성·음성 문장. 문장은 전부 우리가 지은 합성 문장이다(라이브러리·KRAS 문장 아님).
import { describe, expect, it } from "vitest";
import { HARM_CODES, HARM_LEXICON_MEASURED, HARM_PRECISION_OK, HARM_RECALL_OK, matchHarms, mentionsHarms, type HarmCode } from "@/lib/risk-v0/harm-lexicon";

const CASES: Record<HarmCode, { yes: string; no: string }> = {
  FALL_HEIGHT: { yes: "사다리 위 작업 중 발을 헛디뎌 추락", no: "선반 위 공구가 떨어져 맞음" },
  CAUGHT_IN: { yes: "컨베이어 벨트에 손이 끼임", no: "바닥 기름에 미끄러져 넘어짐" },
  ELECTRIC: { yes: "분전반 충전부 접촉으로 감전", no: "용접 불티로 화재" },
  SLIP_TRIP: { yes: "젖은 바닥에서 미끄러져 넘어짐", no: "분전반 충전부 접촉으로 감전" },
  CUT: { yes: "절단기 날에 손가락 베임", no: "지게차에 부딪힘" },
  FIRE_EXPLOSION: { yes: "인화성 물질 근처 용접으로 폭발", no: "바닥 기름에 미끄러져 넘어짐" },
  ASPHYXIA: { yes: "맨홀 안 산소결핍으로 질식", no: "컨베이어 벨트에 손이 끼임" },
  COLLAPSE: { yes: "굴착면이 무너져 매몰", no: "분전반 충전부 접촉으로 감전" },
  OVERTURN: { yes: "지게차 전도로 운전원 깔림", no: "젖은 바닥에서 미끄러져 넘어짐" },
  STRUCK_FALLING: { yes: "선반 위 공구가 떨어져 맞음", no: "사다리 위 작업 중 추락" },
  TRAFFIC: { yes: "구내 도로 보행 중 차에 치임", no: "컨베이어 벨트에 손이 끼임" },
  BURN: { yes: "고온 배관 접촉으로 화상", no: "분전반 충전부 접촉으로 감전" },
  COLLISION: { yes: "이동 중 기둥에 부딪힘", no: "맨홀 안 산소결핍으로 질식" }
};

describe("재해형태 대응표 — matchHarms", () => {
  it.each(HARM_CODES.map((c) => [c]))("%s 양성 문장은 잡고 음성 문장은 잡지 않는다", (code) => {
    const c = CASES[code as HarmCode];
    expect(matchHarms(c.yes)).toContain(code);
    expect(matchHarms(c.no)).not.toContain(code);
  });

  it("「물체가 떨어져 맞음」은 떨어짐이 아니라 맞음 · 「추락」은 물체 낱말이 같이 있어도 떨어짐", () => {
    expect(matchHarms("상부에서 물체가 떨어져 맞음")).toEqual(["STRUCK_FALLING"]);
    expect(matchHarms("자재 운반 중 개구부로 떨어짐")).toContain("FALL_HEIGHT");
    expect(matchHarms("자재와 함께 추락")).toContain("FALL_HEIGHT");
  });

  it("빈 글·일반어는 빈 배열", () => {
    expect(matchHarms("")).toEqual([]);
    expect(matchHarms(null)).toEqual([]);
    expect(matchHarms("작업자 부주의")).toEqual([]);
  });

  it("측정값으로 거른 갈래 — 누락 판정용(재현율 0.85↑)·문장 짐작용(정밀도 0.9↑)", () => {
    expect(HARM_RECALL_OK).toEqual(["FALL_HEIGHT", "CAUGHT_IN", "ELECTRIC", "SLIP_TRIP", "CUT", "BURN"]);
    expect(HARM_PRECISION_OK).toEqual(["ELECTRIC", "FIRE_EXPLOSION", "ASPHYXIA"]);
    // 질식·깔림·교통은 재현율이 낮아 누락 판정에 쓰지 않는다
    for (const code of ["ASPHYXIA", "OVERTURN", "TRAFFIC"] as const) expect(HARM_LEXICON_MEASURED[code].recall).toBeLessThan(0.85);
  });

  it("mentionsHarms(누락 후보용)는 옛 낱말도 넓게 본다 — matchHarms(과소평가용)는 그대로", () => {
    expect(mentionsHarms("전도")).toContain("SLIP_TRIP");
    expect(mentionsHarms("절단")).toContain("CUT");
    expect(matchHarms("절단")).not.toContain("CUT");
    expect(mentionsHarms("")).toEqual([]);
  });
});
