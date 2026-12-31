"use client";

/** 주소에 #이 붙으면 점검 단계의 뒤로 가기가 어긋난다. 자리만 옮긴다. */
export function FactoryStartLink({ className }: { className?: string }) {
  return <button type="button" className={className} onClick={() => {
    const title = document.querySelector<HTMLElement>("#check h2");
    title?.focus({ preventScroll: true });
    title?.scrollIntoView({ block: "start" });
  }}>우리 공장 점검하기</button>;
}
