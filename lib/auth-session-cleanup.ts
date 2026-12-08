export const FIRST_TIME_CARRY_KEY = "safeclaw:first-time-carry";

export function clearCarry(storage?: Pick<Storage, "removeItem">): void {
  try {
    (storage ?? window.sessionStorage).removeItem(FIRST_TIME_CARRY_KEY);
  } catch (error) {
    console.warn("Could not clear first-time carry from session storage", error);
  }
}
