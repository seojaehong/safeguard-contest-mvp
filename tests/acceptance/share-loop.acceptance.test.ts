import { describe, it, expect } from "vitest";
import {
  buildShareLoopContent,
  validateShareLoopAck,
  summarizeShareLoopAcks,
  shareLoopParticipation,
} from "@/lib/risk-v0/share-loop";

const snapshot = {
  siteName: "가상사업장",
  cycleLabel: "제1회차",
  scheduleText: "2026-12-26 09:00",
  ownerEmail: "private-owner@example.invalid",
  ownerId: "private-owner-id",
  internalNote: "외부공유금지내부메모",
  rows: [
    {
      hazard: "바닥 미끄러짐",
      riskLevel: "높음",
      controls: "미끄럼 방지 매트 설치",
      completedAt: "2026-12-25T10:00:00+09:00",
      status: "완료",
    },
    {
      hazard: "통로 장애물",
      riskLevel: "보통",
      controls: "통로 정리",
      completedAt: null,
      status: "조치 중",
    },
    {
      hazard: "기계 끼임",
      riskLevel: null,
      controls: null,
      completedAt: null,
      status: null,
    },
  ],
};

const validBody = {
  displayName: "작업자가",
  hazardNote: null,
  newOrChanged: false,
};

const first = "2026-12-26T09:00:00+09:00";
const second = "2026-12-26T10:00:00+09:00";
const third = "2026-12-26T11:00:00+09:00";

const beforeLink = {
  id: "link-before",
  timing: "before",
} as const;

const afterLink = {
  id: "link-after",
  timing: "after",
} as const;

function ack(
  displayName: string,
  ackedAt: string,
  hazardNote: string | null = null,
  newOrChanged = false,
) {
  return { displayName, ackedAt, hazardNote, newOrChanged };
}

function expectInvalid(body: unknown, field?: string): void {
  const r = validateShareLoopAck(body);

  expect("errors" in r).toBe(true);
  expect("value" in r).toBe(false);

  if (!("errors" in r)) {
    throw new Error("검증 오류가 반환되어야 합니다.");
  }

  expect(Array.isArray(r.errors)).toBe(true);
  expect(r.errors.length).toBeGreaterThan(0);

  for (const error of r.errors) {
    expect(error).toStrictEqual({
      field: expect.any(String),
      message: expect.any(String),
    });
    expect(error.message.trim().length).toBeGreaterThan(0);
  }

  if (field !== undefined) {
    expect(r.errors.some((error) => error.field === field)).toBe(true);
  }
}

describe("buildShareLoopContent 공유 내용 생성", () => {
  it("실시 전에는 사업장명과 회차 및 일정만 공개한다", () => {
    const r = buildShareLoopContent(snapshot, "before");

    expect(r).toStrictEqual({
      timing: "before",
      siteName: snapshot.siteName,
      cycleLabel: snapshot.cycleLabel,
      scheduleText: snapshot.scheduleText,
    });
  });

  it.each([null, "", "   "])(
    "실시 전 일정이 없으면 공유 내용을 만들지 않는다 (%j)",
    (scheduleText) => {
      let r: ReturnType<typeof buildShareLoopContent>;

      try {
        r = buildShareLoopContent(
          { ...snapshot, scheduleText },
          "before",
        );
      } catch (error) {
        // Both throwing and returning an error are permitted.
        expect(error).toBeDefined();
        return;
      }

      expect("error" in r).toBe(true);

      if (!("error" in r)) {
        throw new Error("일정 없는 실시 전 공유가 생성됐습니다.");
      }

      expect(r).toStrictEqual({ error: expect.any(String) });
      expect(r.error.trim().length).toBeGreaterThan(0);
    },
  );

  it("실시 후에는 위험요인별 네 가지 공개 항목을 정확히 반환한다", () => {
    const r = buildShareLoopContent(snapshot, "after");

    expect(r).toStrictEqual({
      timing: "after",
      siteName: snapshot.siteName,
      cycleLabel: snapshot.cycleLabel,
      items: [
        {
          hazard: "바닥 미끄러짐",
          riskLevel: "높음",
          controls: "미끄럼 방지 매트 설치",
          result: "2026-12-25",
        },
        {
          hazard: "통로 장애물",
          riskLevel: "보통",
          controls: "통로 정리",
          result: "진행 중",
        },
        {
          hazard: "기계 끼임",
          riskLevel: "-",
          controls: "-",
          result: "-",
        },
      ],
    });
  });

  it("실시 후에는 일정이 없어도 결과를 공유할 수 있다", () => {
    const r = buildShareLoopContent(
      { ...snapshot, scheduleText: null },
      "after",
    );

    expect(r).toStrictEqual(
      buildShareLoopContent(snapshot, "after"),
    );
    expect("error" in r).toBe(false);
  });

  it.each([
    ["2026-12-25", null, "2026-12-25"],
    ["2026-12-25", "조치 중", "2026-12-25"],
    ["2026-12-25T10:00:00+09:00", "완료", "2026-12-25"],
    [null, "조치 중", "진행 중"],
    [null, "완료", "진행 중"],
    [null, null, "-"],
    ["", "", "-"],
  ] as const)(
    "완료일 %j와 상태 %j에 따른 이행 결과는 %s이다",
    (completedAt, status, expected) => {
      const r = buildShareLoopContent(
        {
          ...snapshot,
          rows: [
            {
              hazard: "바닥 미끄러짐",
              riskLevel: "높음",
              controls: "바닥 정리",
              completedAt,
              status,
            },
          ],
        },
        "after",
      );

      expect(r).toStrictEqual({
        timing: "after",
        siteName: snapshot.siteName,
        cycleLabel: snapshot.cycleLabel,
        items: [
          {
            hazard: "바닥 미끄러짐",
            riskLevel: "높음",
            controls: "바닥 정리",
            result: expected,
          },
        ],
      });
    },
  );

  it("빈 위험요인명과 위험성 수준 및 개선대책은 붙임표로 표시한다", () => {
    const r = buildShareLoopContent(
      {
        ...snapshot,
        rows: [
          {
            hazard: "",
            riskLevel: "",
            controls: "",
            completedAt: null,
            status: null,
          },
        ],
      },
      "after",
    );

    expect(r).toStrictEqual({
      timing: "after",
      siteName: snapshot.siteName,
      cycleLabel: snapshot.cycleLabel,
      items: [
        {
          hazard: "-",
          riskLevel: "-",
          controls: "-",
          result: "-",
        },
      ],
    });
  });

  it("위험요인이 없으면 실시 후 항목은 빈 배열이다", () => {
    expect(
      buildShareLoopContent({ ...snapshot, rows: [] }, "after"),
    ).toStrictEqual({
      timing: "after",
      siteName: snapshot.siteName,
      cycleLabel: snapshot.cycleLabel,
      items: [],
    });
  });

  it.each(["before", "after"] as const)(
    "%s 공유 결과 전체에 소유자 정보와 내부 메모가 노출되지 않는다",
    (timing) => {
      const r = buildShareLoopContent(snapshot, timing);

      expect("error" in r).toBe(false);

      const serialized = JSON.stringify(r);

      for (const forbidden of [
        "ownerEmail",
        "ownerId",
        "internalNote",
        snapshot.ownerEmail,
        snapshot.ownerId,
        snapshot.internalNote,
      ]) {
        expect(serialized).not.toContain(forbidden);
      }
    },
  );
});

describe("validateShareLoopAck 근로자 확인 입력 검증", () => {
  it("이름 앞뒤 공백을 제거하고 정상 입력을 반환한다", () => {
    expect(
      validateShareLoopAck({
        displayName: "  작업자가  ",
        hazardNote: "통로가 미끄러워요",
        newOrChanged: true,
      }),
    ).toStrictEqual({
      value: {
        displayName: "작업자가",
        hazardNote: "통로가 미끄러워요",
        newOrChanged: true,
      },
    });
  });

  it("선택 항목을 생략하면 의견은 null이고 체크는 false이다", () => {
    expect(
      validateShareLoopAck({ displayName: "작업자가" }),
    ).toStrictEqual({ value: validBody });
  });

  it("이름이 누락되면 오류를 반환한다", () => {
    expectInvalid(
      { hazardNote: null, newOrChanged: false },
      "displayName",
    );
  });

  it.each(["", " ", "   ", "\t\n", "　"])(
    "이름이 비었거나 공백뿐이면 거부한다 (%j)",
    (displayName) => {
      expectInvalid({ ...validBody, displayName }, "displayName");
    },
  );

  it.each([
    ["한 글자", "가"],
    ["한글 스무 글자", "가".repeat(20)],
    ["이모지 포함 스무 코드포인트", "가".repeat(19) + "😀"],
    ["이모지 스무 코드포인트", "😀".repeat(20)],
  ])("%s 이름을 허용한다", (_label, displayName) => {
    expect(
      validateShareLoopAck({ ...validBody, displayName }),
    ).toStrictEqual({
      value: { ...validBody, displayName },
    });
  });

  it("공백 제거 후 정확히 스무 글자인 이름을 허용한다", () => {
    const displayName = "가".repeat(20);

    expect(
      validateShareLoopAck({
        ...validBody,
        displayName: `  ${displayName}  `,
      }),
    ).toStrictEqual({
      value: { ...validBody, displayName },
    });
  });

  it.each([
    ["한글 스물한 글자", "가".repeat(21)],
    ["이모지 포함 스물한 코드포인트", "가".repeat(20) + "😀"],
    ["결합 문자 포함 스물한 코드포인트", "가".repeat(19) + "e\u0301"],
  ])("%s 이름은 거부한다", (_label, displayName) => {
    expectInvalid({ ...validBody, displayName }, "displayName");
  });

  it.each([null, 123, true, {}, []])(
    "문자열이 아닌 이름은 거부한다 (%j)",
    (displayName) => {
      expectInvalid({ ...validBody, displayName }, "displayName");
    },
  );

  it.each([null, "", "   "])(
    "빈 의견은 null로 정리한다 (%j)",
    (hazardNote) => {
      expect(
        validateShareLoopAck({ ...validBody, hazardNote }),
      ).toStrictEqual({ value: validBody });
    },
  );

  it("의견이 정확히 300자이면 원문을 허용한다", () => {
    const hazardNote = "가".repeat(300);

    expect(
      validateShareLoopAck({ ...validBody, hazardNote }),
    ).toStrictEqual({
      value: { ...validBody, hazardNote },
    });
  });

  it("의견이 301자이면 오류를 반환한다", () => {
    expectInvalid(
      { ...validBody, hazardNote: "가".repeat(301) },
      "hazardNote",
    );
  });

  it.each([
    ["LF", "바닥이 젖었어요\n미끄러워요"],
    ["CRLF", "바닥이 젖었어요\r\n미끄러워요"],
  ])("%s 줄바꿈이 포함된 의견을 보존한다", (_label, hazardNote) => {
    expect(
      validateShareLoopAck({ ...validBody, hazardNote }),
    ).toStrictEqual({
      value: { ...validBody, hazardNote },
    });
  });

  it.each([
    ["주민등록번호 모양", "123456-1234567"],
    ["휴대전화 번호 모양", "010-1234-5678"],
    ["다른 휴대전화 식별번호 모양", "019-1234-5678"],
    ["전각 숫자 휴대전화 번호 모양", "０１０-１２３４-５６７８"],
  ])("이름에 %s이 포함되면 거부한다", (_label, value) => {
    expectInvalid(
      { ...validBody, displayName: `가${value}나` },
      "displayName",
    );
  });

  it.each([
    ["주민등록번호 모양", "123456-1234567"],
    ["휴대전화 번호 모양", "010-1234-5678"],
    ["다른 휴대전화 식별번호 모양", "019-1234-5678"],
    ["전각 숫자 휴대전화 번호 모양", "０１０-１２３４-５６７８"],
  ])("의견에 %s이 포함되면 거부한다", (_label, value) => {
    expectInvalid(
      {
        ...validBody,
        hazardNote: `위험해요\r\n${value} 확인해 주세요`,
      },
      "hazardNote",
    );
  });

  it("알 수 없는 키와 그 값은 무시한다", () => {
    expect(
      validateShareLoopAck({
        ...validBody,
        ownerId: "입력에없는키",
        unexpected: "010-1234-5678",
        ackedAt: first,
        metadata: { extra: true },
      }),
    ).toStrictEqual({ value: validBody });
  });

  it.each([null, undefined, 42, false, "작업자가", []])(
    "정상적인 입력 객체가 아니면 오류를 반환한다 (%j)",
    (body) => {
      expectInvalid(body);
    },
  );
});

describe("summarizeShareLoopAcks 공유 기록 취합", () => {
  it.each([beforeLink, afterLink])(
    "$timing 링크에 확인이 없으면 null을 반환한다",
    (link) => {
      expect(summarizeShareLoopAcks([], link)).toBeNull();
    },
  );

  it("실시 전 첫 확인으로 전자적 공유 기록 한 건을 만든다", () => {
    const r = summarizeShareLoopAcks(
      [ack("작업자가", first)],
      beforeLink,
    );

    expect(r).toStrictEqual({
      timing: "before",
      method: "electronic",
      shared_at: first,
      audience: expect.any(String),
      audience_count: 1,
      for_new_or_changed_workers: false,
      evidence_refs: [{ shareLinkId: beforeLink.id }],
      note: expect.any(String),
    });
  });

  it("실시 후에는 링크 식별자와 결과 확인 근거를 모두 남긴다", () => {
    const r = summarizeShareLoopAcks(
      [
        ack("작업자가", first),
        ack("작업자나", second, null, true),
      ],
      afterLink,
    );

    expect(r).toStrictEqual({
      timing: "after",
      method: "electronic",
      shared_at: first,
      audience: expect.any(String),
      audience_count: 2,
      for_new_or_changed_workers: true,
      evidence_refs: expect.arrayContaining([
        { shareLinkId: afterLink.id },
        { resultConfirmed: true },
      ]),
      note: expect.any(String),
    });

    expect(r?.evidence_refs).toHaveLength(2);
  });

  it("확인이 시간 역순으로 들어와도 최초 확인 시각을 기록한다", () => {
    const r = summarizeShareLoopAcks(
      [
        ack("작업자다", third),
        ack("작업자나", second),
        ack("작업자가", first),
      ],
      afterLink,
    );

    expect(r?.shared_at).toBe(first);
    expect(r?.audience_count).toBe(3);
  });

  it("같은 사람이 앞뒤 공백을 달리해 두 번 확인해도 한 명이다", () => {
    const r = summarizeShareLoopAcks(
      [ack(" 작업자가 ", first), ack("작업자가", second)],
      beforeLink,
    );

    expect(r?.audience_count).toBe(1);
    expect(r?.shared_at).toBe(first);
  });

  it("이름의 대소문자와 앞뒤 공백을 무시해 인원을 센다", () => {
    const r = summarizeShareLoopAcks(
      [
        ack(" WorkerA ", first),
        ack("workera", second),
        ack("WORKERB", third),
      ],
      afterLink,
    );

    expect(r?.audience_count).toBe(2);
  });

  it("중복 확인 중 한 번이라도 신규 또는 작업 변경을 체크하면 반영한다", () => {
    const r = summarizeShareLoopAcks(
      [
        ack("작업자가", first, null, true),
        ack(" 작업자가 ", second, null, false),
      ],
      afterLink,
    );

    expect(r?.audience_count).toBe(1);
    expect(r?.for_new_or_changed_workers).toBe(true);
  });

  it("모든 확인자가 체크하지 않으면 신규 또는 작업 변경 여부는 false이다", () => {
    const r = summarizeShareLoopAcks(
      [
        ack("작업자가", first, "위험해요"),
        ack("작업자나", second),
      ],
      afterLink,
    );

    expect(r?.audience_count).toBe(2);
    expect(r?.for_new_or_changed_workers).toBe(false);
  });

  it("의견 유무와 관계없이 확인한 사람 전원을 공유 인원에 포함한다", () => {
    const r = summarizeShareLoopAcks(
      [
        ack("작업자가", first, "통로가 좁아요"),
        ack("작업자나", second),
        ack("작업자다", third),
      ],
      beforeLink,
    );

    expect(r?.audience_count).toBe(3);
  });
});

describe("shareLoopParticipation 의견 참여 기록 취합", () => {
  it("확인이 없으면 참여 기록은 null이다", () => {
    expect(shareLoopParticipation([], afterLink)).toBeNull();
  });

  it("확인만 있고 의견이 없으면 참여 기록은 null이다", () => {
    expect(
      shareLoopParticipation(
        [
          ack("작업자가", first),
          ack("작업자나", second, null, true),
        ],
        afterLink,
      ),
    ).toBeNull();
  });

  it("빈 문자열과 공백뿐인 의견은 참여 인원으로 세지 않는다", () => {
    expect(
      shareLoopParticipation(
        [
          ack("작업자가", first, ""),
          ack("작업자나", second, "   "),
        ],
        afterLink,
      ),
    ).toBeNull();
  });

  it("의견 한 건으로 위험요인 파악 단계의 설문 참여 기록을 만든다", () => {
    const r = shareLoopParticipation(
      [ack("작업자가", first, "바닥이 미끄러워요")],
      afterLink,
    );

    expect(r).toStrictEqual({
      stage: "hazard_identification",
      method: "survey",
      method_detail: "SafeClaw 공유 링크 의견 회신",
      held_at: first,
      participant_count: 1,
      participant_roles: expect.any(String),
      walkthrough_exception_reason: null,
      worker_rep_requested: null,
      worker_rep_participated: null,
      note: expect.any(String),
    });
  });

  it("확인자 중 실제로 의견을 낸 사람만 참여 인원에 포함한다", () => {
    const r = shareLoopParticipation(
      [
        ack("작업자가", first),
        ack("작업자나", second, "통로가 좁아요"),
        ack("작업자다", third, "바닥이 젖었어요"),
      ],
      beforeLink,
    );

    expect(r?.participant_count).toBe(2);
    expect(r?.held_at).toBe(second);
  });

  it("의견 목록이 역순이어도 최초 의견 시각을 기록한다", () => {
    const r = shareLoopParticipation(
      [
        ack("작업자다", third, "바닥이 젖었어요"),
        ack("작업자나", second, "통로가 좁아요"),
        ack("작업자가", first),
      ],
      afterLink,
    );

    expect(r?.held_at).toBe(second);
  });

  it("같은 사람이 의견을 여러 번 보내도 참여 인원은 한 명이다", () => {
    const r = shareLoopParticipation(
      [
        ack(" WorkerA ", first, "통로가 좁아요"),
        ack("workera", second, "바닥이 젖었어요"),
      ],
      afterLink,
    );

    expect(r?.participant_count).toBe(1);
  });

  it("처음에는 확인만 하고 나중에 의견을 낸 사람도 포함한다", () => {
    const r = shareLoopParticipation(
      [
        ack("작업자가", first),
        ack(" 작업자가 ", second, "조명이 어두워요"),
      ],
      afterLink,
    );

    expect(r?.participant_count).toBe(1);
    expect(r?.held_at).toBe(second);
  });

  it("서로 다른 사람이 같은 의견을 내면 각각 참여자로 센다", () => {
    const r = shareLoopParticipation(
      [
        ack("작업자가", first, "통로가 좁아요"),
        ack("작업자나", second, "통로가 좁아요"),
      ],
      afterLink,
    );

    expect(r?.participant_count).toBe(2);
  });

  it("의견 회신을 순회 점검이나 순회 예외 사정으로 기록하지 않는다", () => {
    const r = shareLoopParticipation(
      [
        ack("작업자가", first, "현장을 확인했어요", true),
        ack("작업자나", second, "통로가 좁아요"),
      ],
      afterLink,
    );

    expect(r).not.toBeNull();
    expect(r?.stage).toBe("hazard_identification");
    expect(r?.method).toBe("survey");
    expect(r?.method).not.toBe("site_walkthrough");
    expect(r?.walkthrough_exception_reason).toBeNull();
    expect(r?.worker_rep_requested).toBeNull();
    expect(r?.worker_rep_participated).toBeNull();
  });

  it("참여 기록 본문 어디에도 확인자의 이름을 넣지 않는다", () => {
    const r = shareLoopParticipation(
      [
        ack("가상확인자갑", first, "바닥이 젖었어요"),
        ack("가상확인자을", second, "통로가 좁아요"),
      ],
      afterLink,
    );

    expect(r).not.toBeNull();

    const serialized = JSON.stringify(r);

    expect(serialized).not.toContain("가상확인자갑");
    expect(serialized).not.toContain("가상확인자을");
    expect(serialized).not.toContain("displayName");
  });
});
