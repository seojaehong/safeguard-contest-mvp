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

  it("mentionsHarms(누락 후보용) — 분류 칸(재해형태·위험 분류·원인)은 옛 낱말(「전도」=넘어짐 · 「절단」=베임)을 낱말째로만 더 본다", () => {
    expect(mentionsHarms("전도", "category")).toContain("SLIP_TRIP");
    expect(mentionsHarms("절단, 베임", "category")).toContain("CUT");
    expect(mentionsHarms("낙상", "category")).toContain("FALL_HEIGHT");
    expect(matchHarms("절단")).not.toContain("CUT");
    expect(mentionsHarms("", "category")).toEqual([]);
    // 위험요인 문장은 matchHarms 그대로 — 「굴착기 전도」는 장비 넘어짐(깔림)이지 사람 넘어짐이 아니다
    expect(mentionsHarms("굴착기 전도 위험", "sentence")).not.toContain("SLIP_TRIP");
    expect(mentionsHarms("절단기 날에 손가락 베임", "sentence")).toContain("CUT");
  });

  it("mentionsHarms 는 짧은 낱말 조각·제외 규칙 무시로 없는 재해형태를 있다고 보지 않는다", () => {
    const none: [string, HarmCode][] = [
      ["안전조끼 미착용", "CAUGHT_IN"],
      ["끼니 거름", "CAUGHT_IN"],
      ["발전기 소음", "ELECTRIC"],
      ["전기 드릴 소음", "ELECTRIC"],
      ["베어링 교체", "CUT"],
      ["베어링 마모", "CUT"],
      ["전도성 바닥", "SLIP_TRIP"],
      ["걸림돌 정리", "SLIP_TRIP"],
      ["고온 스팀 배관", "BURN"],
      ["고온", "BURN"],
      ["자재가 떨어져 맞음", "FALL_HEIGHT"],
      ["선반 위 공구가 떨어져 맞음", "FALL_HEIGHT"]
    ];
    for (const kind of ["sentence", "category"] as const) {
      for (const [text, code] of none) expect(mentionsHarms(text, kind), `${kind}: ${text}`).not.toContain(code);
    }
  });

  it("「컨베이어」·「베이스」의 「베이」는 베임이 아니다 — 「베여」·「베이다」는 그대로 베임", () => {
    expect(matchHarms("컨베이어 벨트 점검")).not.toContain("CUT");
    expect(matchHarms("베이스 플레이트 고정")).not.toContain("CUT");
    expect(mentionsHarms("컨베이어 벨트 점검", "category")).not.toContain("CUT");
    expect(matchHarms("칼날에 손이 베여 출혈")).toContain("CUT");
    expect(matchHarms("칼날에 손이 베이는 사고")).toContain("CUT");
  });
});
