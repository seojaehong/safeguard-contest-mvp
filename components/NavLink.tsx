"use client";

import Link from "next/link";
import { useState, type ComponentProps } from "react";

/**
 * 위·아래 메뉴의 링크. 새 화면을 받아 오는 동안 옛 화면의 맨 아래에 머무르지 않게 누르는 즉시 맨 위로 올린다.
 * 새 창으로 열 때는 onNavigate 가 불리지 않아 보던 자리가 그대로다.
 * 마우스를 올리거나 손을 대면 그때부터 미리 받는다(모든 링크를 미리 받지는 않는다).
 */
export function NavLink(props: Omit<ComponentProps<typeof Link>, "prefetch" | "onNavigate" | "onPointerEnter" | "onFocus">) {
  const [near, setNear] = useState(false);
  return <Link {...props} prefetch={near ? null : false}
    onPointerEnter={() => setNear(true)} onFocus={() => setNear(true)}
    onNavigate={() => window.scrollTo({ top: 0, behavior: "instant" })} />;
}
