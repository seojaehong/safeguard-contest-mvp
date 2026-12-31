import { koreanToday } from "./result";

/** 화면을 열어 둔 채 날이 바뀌어도 날짜 안내가 따라오게 한다 */
export function watchToday(update: (today: string) => void) {
  const DAY = 86_400_000;
  let timer: ReturnType<typeof setTimeout>;
  const refresh = () => {
    // 날짜와 다음 시각을 같은 순간으로 셈해야 0시에 걸쳐도 하루가 밀리지 않는다
    const now = Date.now();
    update(koreanToday(now));
    clearTimeout(timer);
    // 다음 한국 시각 0시에 맞춘다. 화면 안의 안내가 모두 같은 순간에 바뀐다
    timer = setTimeout(refresh, DAY - ((now + 9 * 3_600_000) % DAY));
  };
  refresh();
  document.addEventListener("visibilitychange", refresh);
  return () => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", refresh);
  };
}
