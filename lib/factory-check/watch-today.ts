import { koreanToday } from "./result";

/** 화면을 열어 둔 채 날이 바뀌어도 날짜 안내가 따라오게 한다 */
export function watchToday(update: (today: string) => void) {
  const refresh = () => update(koreanToday());
  refresh();
  const timer = setInterval(refresh, 60_000);
  document.addEventListener("visibilitychange", refresh);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", refresh);
  };
}
