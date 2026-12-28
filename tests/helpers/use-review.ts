import { readFileSync } from "node:fs";

type Key = { industry: string; typeId: string; job: string; concept: string };
/** Approved additions and removals after the December 25 usability review. Reworded rows live in kosha261224/revisions.json. */
export const useReview: {
  addRows: (Key & { label: string; initial: boolean; hazard: string; measure: string; level: string })[];
  removeRows: (Key & { hazard: string })[];
  addJobs: { industry: string; typeId: string; label: string; codes: string[] }[];
  /** The first suggested level was too low for these harms. */
  levels: (Key & { hazard: string; level: string })[];
  removeJobs: { industry: string; typeId: string; label: string; codes: string[] }[];
} = JSON.parse(readFileSync("evaluation/use261225/changes.json", "utf8"));

export function reviewedLevel(at: { industry: string; typeId: string }, hazard: string | undefined, earlier: string | undefined | null) {
  return useReview.levels.find(l => l.industry === at.industry && l.typeId === at.typeId && l.hazard === hazard)?.level ?? earlier;
}

/** Turns the earlier legal text, which repeated the law name, into the grouped form. Every cited clause must survive. */
export function groupedLegal(earlier: string) {
  // The name of the lookup site is not part of the law name.
  const text = earlier.replaceAll("국가법령정보센터 ", "");
  if (!text.startsWith("(참고) ") || !text.includes(" — ")) return text;
  const laws: [string, [string, string, string[]][]][] = [];
  for (const part of text.slice(5).split(" · ")) {
    const [, law, article, clause, title] = /^(.+?) (제\d+조(?:의\d+)?)((?: 제\d+[항호])*) — (.+)$/u.exec(part) ?? (() => { throw Error("Unreadable legal text " + part); })();
    let group = laws.find(l => l[0] === law);
    if (!group) laws.push(group = [law, []]);
    let entry = group[1].find(a => a[0] === article && a[1] === title);
    if (!entry) group[1].push(entry = [article, title, []]);
    if (clause.trim() && !entry[2].includes(clause.trim())) entry[2].push(clause.trim());
  }
  const order = (a: string, b: string) => a.localeCompare(b, "ko", { numeric: true });
  return "(참고) " + laws.map(([law, articles]) => law + " " + articles.map(([article, title, clauses]) =>
    [article, clauses.sort(order).join("·")].filter(Boolean).join(" ") + `(${title})`).join(", ")).join(" / ");
}
