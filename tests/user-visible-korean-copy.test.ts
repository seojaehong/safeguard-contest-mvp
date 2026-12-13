import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();

function read(relativePath: string): string {
  return readFileSync(join(root, relativePath), "utf8");
}

const forbiddenUserFacingCopy: Record<string, readonly string[]> = {
  "components/CurrentWorkpackModules.tsx": [
    "Language preview",
    "작업자·전파 snapshot",
    "현재 작업공간 snapshot",
    "작업공간 전파 snapshot",
    "작업자 snapshot에서 재계산",
    "provider 결과",
    "브라우저 current snapshot",
    "브라우저 snapshot 없음",
    "전파 snapshot 없음"
  ],
  "components/WorkpackEditor.tsx": ["XLS(legacy)", "PDF/XLS(legacy)"],
  // UX PR-0 ⑤ (재홍님 결정 261026): 제품이 스스로를 「안전관리자」(산안법상 선임 직책)라 부르지 않는다. 면책문에 「자문」 금지.
  "components/ClawChat.tsx": ["전문가 자문", "안전관리자"],
  // UX PR-1(2026-10-27): HeroConsoleReplay 는 삭제됐고 첫 화면(SafeClawLanding)이 같은 금지를 잇는다.
  "components/SafeClawLanding.tsx": ["안전관리자", "문서팩 보기"],
  "app/page.tsx": ["안전관리자", "문서팩 보기", "빠진", "빠짐", "교체 필요"],
  "components/AiConnectPanel.tsx": [
    "AI 안전관리자",
    "SIF Embedding Gate",
    "Next approval",
    "Operator gate",
    "Runtime DB probe:",
    "table ready",
    "table missing",
    "Vision/OCR Harness",
    "<dt>Migration</dt>",
    "<dt>Canary</dt>",
    "<dt>Gate</dt>",
    "<dt>Verifier</dt>",
    "Preflight 자동 점검",
    "hash not recorded"
  ],
  "lib/reporting-downloads.ts": ["As-Is", "To-Be"],
  "components/ReportsDownloadCenter.tsx": ["As-Is", "To-Be", "Before/After"],
  "app/reports/page.tsx": ["As-Is", "To-Be"],
  "app/ontology/page.tsx": [
    "Graph unavailable",
    "Graph Ontology",
    "List Ontology",
    "Hover Cards",
    "<span>Nodes</span>",
    "<span>Edges</span>",
    "<span>Gate</span>",
    "<span>Fallback</span>",
    "Operation Memory",
    "<span>Workpack</span>",
    "<span>Evidence</span>",
    "<span>Improvement</span>",
    "<span>Ack</span>"
  ],
  "app/ontology/OntologyExplorer.tsx": [
    "Graph unavailable",
    "Graph Ontology",
    "List Ontology",
    "Hover Cards",
    "<span>Nodes</span>",
    "<span>Edges</span>",
    "<span>Gate</span>",
    "<span>Fallback</span>",
    "Operation Memory",
    "<span>Workpack</span>",
    "<span>Evidence</span>",
    "<span>Improvement</span>",
    "<span>Ack</span>",
    "그래프 JSON",
    "JSONL",
    "Obsidian",
    "API 계약 보기"
  ],
  "app/knowledge/page.tsx": [
    "Built-in Wiki",
    "Runtime Knowledge",
    "Knowledge Catalog",
    "KOSHA Technical Support",
    "KOSHA Reference Library",
    ">Index<",
    ">Hazards<",
    ">Forms<",
    ">Schema<"
  ]
};

// Brand names, file extensions, domain acronyms, paths, environment variables,
// API fields, and code identifiers are intentionally outside this copy contract.
const approvedTechnicalTerms = [
  "SafeClaw",
  "OpenAI",
  "PDF",
  "XLSX",
  "HWPX",
  "SIF",
  "TBM",
  "OCR",
  "API",
  "providerStatus",
  "SAFETY_REFERENCE_VECTOR_SEARCH"
] as const;

describe("user-visible Korean copy contract", () => {
  it("removes unintended English phrases from user-facing UI and exports", () => {
    for (const [relativePath, phrases] of Object.entries(forbiddenUserFacingCopy)) {
      const source = read(relativePath);
      for (const phrase of phrases) {
        expect(source, `${relativePath} still exposes ${phrase}`).not.toContain(phrase);
      }
    }
  });

  it("uses Korean numbering labels in document preview tables", () => {
    const source = read("components/WorkpackEditor.tsx");
    expect(source).not.toMatch(/<th>No\.<\/th>|<th>NO<\/th>/u);
  });

  it("keeps the allowlisted technical vocabulary out of the forbidden phrase list", () => {
    const forbiddenPhrases = Object.values(forbiddenUserFacingCopy).flat();
    for (const term of approvedTechnicalTerms) {
      expect(forbiddenPhrases).not.toContain(term);
    }
  });

  it("maps raw SIF gate identifiers and statuses only at the render boundary", () => {
    const source = read("components/AiConnectPanel.tsx");
    const presentation = read("lib/web-safe-presentation.ts");
    expect(presentation).toContain('"apply-sif-only-migration": "SIF 전용 마이그레이션 적용"');
    expect(presentation).toContain('"migration-required": "마이그레이션 필요"');
    expect(source).toContain("formatSifGateIdForPresentation(sifGate.operatorGate.gateId)");
    expect(source).toContain("formatSifRuntimeStatusForPresentation(sifGate.postMigrationVerification.status)");
    expect(source).toContain("formatSifRuntimeStatusForPresentation(sifGate.runtimeDbProbe.status)");
    expect(source).not.toContain("<dd>{sifGate.operatorGate.gateId}</dd>");
    expect(source).not.toContain("{sifGate.postMigrationVerification.status} ·");
    expect(source).not.toContain("운영 DB 점검: {sifGate.runtimeDbProbe.status}");
  });

  it("uses positive Korean labels on ontology and knowledge surfaces", () => {
    const ontologyPage = `${read("app/ontology/page.tsx")}\n${read("app/ontology/OntologyLivePage.tsx")}`;
    for (const label of ["운영 온톨로지", "작업과 근거의 연결.", "내장 검증자료를 표시합니다."]) {
      expect(ontologyPage).toContain(label);
    }

    const ontologyExplorer = read("app/ontology/OntologyExplorer.tsx");
    for (const label of ["검증된 안전지식", "검증된 연결", "근거 차단", "대체자료", "관계 탐색", "연결된 근거", "개선 기록"]) {
      expect(ontologyExplorer).toContain(`>${label}<`);
    }

    const knowledge = read("app/knowledge/page.tsx");
    for (const label of ["KOSHA 기술 지원", "KOSHA 참고 자료실", "색인", "위험요인", "서식", "스키마"]) {
      expect(knowledge).toContain(`>${label}<`);
    }
  });

  it("preserves allowlisted API fields, paths, brands, and acronyms in production source", () => {
    const aiConnect = read("components/AiConnectPanel.tsx");
    for (const token of ["gateId", "runtimeDbProbe", "postMigrationVerification", "SIF", "OCR", "RPC"]) {
      expect(aiConnect).toContain(token);
    }

    const currentWorkpack = read("components/CurrentWorkpackModules.tsx");
    expect(currentWorkpack).toContain("providerStatus");
    expect(currentWorkpack).toContain("formatDispatchProviderStatus(log.providerStatus)");
    expect(currentWorkpack).not.toContain('log.providerStatus || "상태 확인"');
    const fieldOperations = read("components/FieldOperationsWorkspace.tsx");
    expect(fieldOperations).toContain("fetch(`/api/workpacks/${encodeURIComponent(workpackId)}/operation-graph`");
  });

  it("uses Korean before-and-after labels on the Reports page and download center", () => {
    const page = read("app/reports/page.tsx");
    const center = read("components/ReportsDownloadCenter.tsx");
    expect(page).toContain("위험성평가 개선 전/개선 후");
    expect(center).toContain("위험 개선 전/개선 후");
    expect(center).toContain("개선 전/개선 후 사진 포함 승인 항목만");
    expect(center).toContain("개선 전/개선 후 사진 포함 승인");
  });

  it("does not promise server document export before runtime admission is ready", () => {
    const editor = read("components/WorkpackEditor.tsx");
    const fieldOperations = read("components/FieldOperationsWorkspace.tsx");

    expect(fieldOperations).not.toContain("PDF·XLS·HWPX 다운로드와 메일·문자 전파는 바로 사용할 수 있습니다");
    expect(fieldOperations).toContain("정식 서버 출력과 메일·문자 전파는 운영 보호 상태에 따라 잠길 수 있고");
    expect(editor).toContain("data-server-export-readiness");
    expect(editor).toContain("정식 출력 잠김 · PDF·호환 형식 사용");
    expect(editor).toContain('serverExportReadiness !== "ready"');
  });

  it("keeps workspace input usable when provider admission is unavailable", () => {
    const workspace = read("components/SafeGuardCommandCenter.tsx");
    const styles = read("app/globals.css");

    expect(workspace).toContain('fetch("/api/export/pdf"');
    expect(workspace).toContain('setProviderAdmissionState(ready ? "ready" : "unavailable")');
    expect(workspace).toContain('if (!ready) setAiMode("template")');
    expect(workspace).toContain('disabled={busy || (providerAdmissionState === "checking" && aiMode !== "template")}');
    expect(workspace).toContain('disabled={busy || providerAdmissionState !== "ready"}');
    expect(workspace).toContain("현재 빠른 생성 사용 가능 · 강화/풀 AI는 요청 보호 설정 후 사용할 수 있습니다.");
    expect(workspace).toContain('className="input-helper input-admission-status"');
    expect(workspace).toContain("setInputError(errorMessage)");
    expect(styles).toContain(".input-helper.input-admission-status");
    expect(styles).toContain("display: block;");
  });
});
