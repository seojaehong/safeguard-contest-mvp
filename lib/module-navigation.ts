import { LAUNCH_HOME } from "./launch-home";

export type ModuleNavChild = {
  href: string;
  label: string;
};

export type ModulePrimaryNavItem = {
  href: string;
  code: string;
  label: string;
  hint: string;
  command: ModuleNavChild;
  aliases?: string[];
  children: ModuleNavChild[];
};

export const modulePrimaryNav = [
  {
    href: "/workspace",
    code: "01",
    label: "작업공간",
    hint: "입력 · 생성",
    command: { href: "/workspace", label: "새 작업 시작" },
    aliases: ["/why", "/preview", "/trust", "/roadmap"],
    children: [{ href: "/home", label: "대시보드" }]
  },
  {
    href: "/documents",
    code: "02",
    label: "문서",
    hint: "위험성평가 · TBM",
    command: { href: "/workspace", label: "새 문서팩 만들기" },
    children: [
      { href: "/tbm", label: "TBM 모드" },
      { href: "/workers", label: "작업자 · 교육" },
      { href: "/dispatch", label: "현장 전파" },
      { href: "/worker", label: "작업자 열람" }
    ]
  },
  {
    href: "/reports",
    code: "03",
    label: "리포트",
    hint: "주간 · 월간",
    command: { href: "/workspace", label: "개선 작업 열기" },
    children: []
  },
  {
    href: "/evidence",
    code: "04",
    label: "근거",
    hint: "DB · 온톨로지",
    command: { href: "/search", label: "근거 검색" },
    aliases: ["/ask", "/search"],
    children: [
      { href: "/knowledge", label: "지식 DB" },
      { href: "/ontology", label: "온톨로지" },
      { href: "/ops/api", label: "API 연결" }
    ]
  },
  {
    href: "/archive",
    code: "05",
    label: "이력",
    hint: "증빙 · 파일",
    command: { href: "/workspace", label: "새 작업 시작" },
    children: [{ href: "/evidence-file", label: "시행령 제4조 문서 모아보기" }]
  },
  {
    href: "/settings",
    code: "06",
    label: "설정",
    hint: "AI · 현장",
    command: { href: "/settings/ai-connect", label: "AI 연결 설정" },
    aliases: ["/dryrun"],
    children: [{ href: "/settings/ai-connect", label: "내 AI 연결" }]
  }
] satisfies ModulePrimaryNavItem[];

function isActiveModuleRoute(item: ModulePrimaryNavItem, activeHref?: string) {
  if (!activeHref) return false;
  return item.href === activeHref
    || item.aliases?.includes(activeHref)
    || item.children.some((child) => child.href === activeHref);
}

// 런칭 메뉴(261201) — 왼쪽 메뉴에는 위험성평가 하나만 보인다. 위 여섯 항목은 예전 화면을 주소로 열었을 때의
// 「관련」 하위 메뉴·주 명령을 정하는 데만 쓴다.
export const launchPrimaryNav = [
  {
    href: LAUNCH_HOME,
    code: "01",
    label: "위험성평가",
    hint: "만들기 · 점검",
    command: { href: LAUNCH_HOME, label: "평가표 열기" },
    children: []
  }
] satisfies ModulePrimaryNavItem[];

export function getModuleNavModel(activeHref?: string) {
  const launchSection = launchPrimaryNav.find((item) => isActiveModuleRoute(item, activeHref));
  const activeSection = launchSection
    ?? modulePrimaryNav.find((item) => isActiveModuleRoute(item, activeHref))
    ?? modulePrimaryNav[0];

  return {
    primaryItems: launchPrimaryNav.map((item) => ({
      ...item,
      isActive: isActiveModuleRoute(item, activeHref)
    })),
    activeSection,
    principalCommand: activeSection.command,
    secondaryItems: activeSection.children.map((child, index) => ({
      ...child,
      code: `${index + 1}`.padStart(2, "0"),
      isActive: child.href === activeHref
    }))
  };
}
