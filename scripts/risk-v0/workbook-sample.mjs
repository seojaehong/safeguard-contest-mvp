// Run from the repository root: node scripts/risk-v0/workbook-sample.mjs [output-directory]
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { runnerImport } from "vite";

const { module: workbook } = await runnerImport(resolve("lib/risk-v0/workbook-spec.ts"), {
  configFile: false, envDir: false, resolve: { alias: { "@": process.cwd() } }
});
const { buildV0WorkbookSpec, PARTICIPATION_STEPS, PARTICIPATION_METHODS, SHARING_ITEMS, SHARING_METHODS } = workbook;
const examples = [
  ["입고", "하역", "후진하는 납품 차량과 벽 사이에 끼일 수 있다.", "상", "보행 구역을 표시하고 차량이 멈춘 뒤에만 접근한다."],
  ["입고", "상자 운반", "쌀 포대를 들다가 허리를 다칠 수 있다.", "중", "입구에 운반 대차를 두고 무거운 포대는 둘이 든다."],
  ["보관", "선반 정리", "위쪽 선반에서 통조림이 떨어져 발을 다칠 수 있다.", "중", "무거운 통조림은 아래쪽 선반으로 옮긴다."],
  ["보관", "냉장고 정리", "냉장고 문을 열다 지나가는 동료의 팔에 부딪힐 수 있다.", "하", "문이 열리는 범위를 바닥에 표시한다."],
  ["전처리", "채소 세척", "싱크대 앞에 물이 고여 미끄러질 수 있다.", "중", "배수구를 비우고 바닥에 미끄럼 방지 매트를 깐다."],
  ["전처리", "채소 썰기", "젖은 도마가 밀려 칼에 손가락을 벨 수 있다.", "중", "도마 아래에 미끄럼 방지 받침을 댄다."],
  ["전처리", "절단기 청소", "회전날이 멈추기 전에 찌꺼기를 빼다가 손을 다칠 수 있다.", "상", "전원을 분리하고 날이 완전히 멈췄는지 확인한다.\n찌꺼기는 전용 솔로 제거한다."],
  ["전처리", "포장 해체", "비닐을 뜯다가 손등이 상자 모서리에 긁힐 수 있다.", "하", "상자를 작업대 위에 고정하고 안전 커터를 쓴다."],
  ["조리", "튀김", "물기가 남은 재료를 넣으면 기름이 튀어 얼굴에 화상을 입을 수 있다.", "상", "재료를 채반에 받쳐 물기를 빼고 바구니를 천천히 내린다."],
  ["조리", "국 끓이기", "뚜껑을 열 때 뜨거운 증기가 손목에 닿을 수 있다.", "중", "긴 장갑을 끼고 몸에서 먼 쪽부터 뚜껑을 연다."],
  ["조리", "오븐 사용", "달궈진 팬을 맨손으로 잡아 손바닥을 델 수 있다.", "중", "오븐 손잡이 옆에 마른 방열 장갑을 둔다."],
  ["배식", "음식 나르기", "모퉁이에서 동료와 부딪혀 뜨거운 국을 쏟을 수 있다.", "중", "모퉁이에 반사경을 설치하고 이동 방향을 표시한다."],
  ["배식", "식기 정돈", "이가 깨진 그릇을 닦다가 손을 벨 수 있다.", "하", "손상된 그릇은 표시한 수거함에 분리한다."],
  ["홀", "의자 정리", "의자를 당길 때 손가락이 등받이 사이에 끼일 수 있다.", "하", "의자를 한 개씩 옮기고 간격을 둔다."],
  ["홀", "출입구 관리", "비 오는 날 우산에서 떨어진 물에 손님이나 직원이 넘어질 수 있다.", "중", "우산 받침과 흡수 매트를 놓고 젖은 매트는 교체한다."],
  ["세척", "식판 세척", "세제 원액을 따르다가 눈에 튈 수 있다.", "중", "정량 펌프를 붙이고 보안경을 착용한다."],
  ["세척", "건조대 정리", "선반 밖으로 나온 쟁반에 팔이 긁힐 수 있다.", "하", "쟁반이 선반 안에 들어가도록 칸막이를 조정한다."],
  ["마감", "쓰레기 분리", "봉투 속 유리 조각에 손이 찔릴 수 있다.", "중", "유리 조각은 단단한 전용 용기에 담는다."],
  ["마감", "청소도구 보관", "바닥에 놓인 밀대에 발이 걸려 넘어질 수 있다.", "하", "청소도구는 벽걸이에 걸어 통로를 비운다."]
];
const tasks = ["냉동고 점검", "해동", "가스레인지 점검", "배달 포장", "환기구 청소"];
const rows = [...examples, ...tasks.map(task => ["", task, "", "", ""])].map(
  ([process, task, hazard, level, controlMeasure], i) => ({
    process, task, hazard, controlMeasure, method: "3단계 판단", scaleId: "three_level_v1",
    raw: level ? { riskLevel: level } : {}, acceptable: !level ? "unknown" : level === "하" ? "acceptable" : "unacceptable",
    location: "", equipment: "", hazardCategory: "", cause: "", accidentType: "",
    identificationMethod: "", workerReported: null, currentControls: i === 5 ? "칼 전용 보관대 사용" : "",
    controlStage: null, legalRequirement: "", interimMeasure: "",
    owner: i < 8 ? (i < 4 ? "이봄결" : "한새별") : "", due: i < 8 ? "2026-12-28" : "",
    completedDate: "", verificationChecker: "", verificationDate: "", workerRepConfirmed: null
  })
);

const directory = resolve(process.argv[2] ?? ".tmp");
await mkdir(directory, { recursive: true });
for (const [file, status] of [["draft", { label: "초안" }], ["confirmed", { label: "확정", version: 1 }]]) {
  const spec = buildV0WorkbookSpec({
    siteName: "구름마루 식당 (가상)", cycle: "2026년 주방·홀 정기평가", period: "2026-12-14 ~ 2026-12-23",
    personInCharge: "한새별", basisAt: "2026-12-23", status,
    participation: [{ step: PARTICIPATION_STEPS[0], date: "2026-12-15", participants: "3명 · 조리 및 홀 직원",
      how: PARTICIPATION_METHODS[0], workerRep: "요구 예 · 참여 예", note: "배식 동선과 세척 구역 점검" }],
    sharing: [{ item: SHARING_ITEMS[0], date: "2026-12-11", how: SHARING_METHODS[2],
      audience: "전 직원 · 8명", newWorkers: "예", note: "휴게실 게시판에 일정 안내" }]
  }, rows);
  const path = resolve(directory, file + ".json");
  await writeFile(path, JSON.stringify(spec, null, 2) + "\n");
  console.log(path, spec.sheets.length, rows.length);
}
