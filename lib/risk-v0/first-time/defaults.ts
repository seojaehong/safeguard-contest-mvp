export type FirstTimeDefaults = { owner: string; due: string; conductedFrom: string; personInCharge: string };

export function firstTimeDefaults(name: string, now = Date.now()): FirstTimeDefaults {
  const day = (offset: number) => new Date(now + (9 + offset * 24) * 3600000).toISOString().slice(0, 10);
  const owner = name.trim().slice(0, 100);
  return { owner, due: day(14), conductedFrom: day(0), personInCharge: owner };
}

export function ownerKey(siteId: string) {
  return "safeclaw:first-time-owner:" + siteId;
}

export function preferredOwner(siteId: string, memberName: string) {
  try {
    return localStorage.getItem(ownerKey(siteId))?.trim() || memberName;
  } catch (error) {
    console.warn("Could not read site owner", error);
    return memberName;
  }
}
