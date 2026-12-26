import { expect, it, vi } from "vitest";
import { fixture, overlapWorkspaceDeletes } from "./helpers/delta11";

const firstSite = { status: 409, body: {
  code: "FIRST_SITE", message: "처음 만든 사업장은 지울 수 없어요. 이름을 바꿔 쓰세요.",
} };

// 5d44fc205: both DELETEs can remove a site, then the second tries to recreate one without a POST writer.
it("§1 겹친 두 DELETE에서 처음 만든 사업장을 한 번도 삭제하지 않는다", async () => {
  const f = fixture();
  f.sites.reverse();
  const { first, second, writes } = await overlapWorkspaceDeletes(f);
  expect.soft(first).toMatchObject(firstSite);
  expect.soft(second.status).toBe(200);
  expect.soft(writes).toEqual([f.second.siteId]);
  expect(f.sites.map(site => site.id)).toEqual([f.scope.siteId]);
  expect(await f.write("workspaces", f.scope, "DELETE")).toMatchObject({ status: 409, body: { code: "LAST_SITE" } });
});

// 5d44fc205: a deletable site is chosen by count alone, even if it has the earliest timestamp or tie-breaking ID.
it.each(["created_at", "id"])("§1 여러 회사에 걸쳐 %s 기준으로 처음 만든 곳을 지키고 마지막 한 곳은 LAST_SITE", async order => {
  const f = fixture();
  const older = { organizationId: "10000000-0000-4000-8000-000000000001", siteId: "10000000-0000-4000-8000-000000000002" };
  const later = { organizationId: f.scope.organizationId, siteId: "20000000-0000-4000-8000-000000000002" };
  f.organizations.push({ id: older.organizationId, owner_id: f.user, name: "QA 별도 회사" });
  f.sites.splice(0, 2,
    { id: later.siteId, organization_id: later.organizationId, name: "QA 나중", created_at: "2026-12-02T00:00:00Z" },
    { id: older.siteId, organization_id: older.organizationId, name: "QA 처음", created_at: order === "id" ? "2026-12-02T00:00:00Z" : "2026-12-01T00:00:00Z" },
  );
  if (order === "created_at") [f.sites[0].id, f.sites[1].id] = [f.sites[1].id, f.sites[0].id];
  const first = { ...older, siteId: f.sites[1].id };
  const second = { ...later, siteId: f.sites[0].id };
  expect(await f.write("workspaces", first, "DELETE")).toMatchObject(firstSite);
  expect((await f.write("workspaces", second, "DELETE")).status).toBe(200);
  expect(await f.write("workspaces", first, "DELETE")).toMatchObject({ status: 409, body: { code: "LAST_SITE" } });
  expect(f.sites.map(site => site.id)).toEqual([first.siteId]);
});

// 5d44fc205: once the write succeeds the final list can omit the site and PATCH still returns success.
it.each(["회사만", "사업장만", "둘 다"])("§2 %s 이름을 저장한 직후 대상 사업장이 지워지면 SITE_GONE", async change => {
  const f = fixture();
  const companyName = change !== "사업장만" ? "QA 변경 회사" : undefined;
  const siteName = change !== "회사만" ? "QA 변경 사업장" : undefined;
  const remove = async () => expect((await f.write("workspaces", f.second, "DELETE")).status).toBe(200);
  if (companyName) {
    const rename = f.db.store.renameOrganization.bind(f.db.store);
    f.db.store.renameOrganization = async (...args) => {
      const updated = await rename(...args);
      await remove();
      return updated;
    };
  } else {
    const rename = f.db.store.renameSite.bind(f.db.store);
    f.db.store.renameSite = async (...args) => {
      const updated = await rename(...args);
      await remove();
      return updated;
    };
  }
  expect(await f.write("workspaces", { ...f.second, companyName, siteName }, "PATCH"))
    .toMatchObject({ status: 409, body: { code: "SITE_GONE" } });
  expect(f.sites.map(site => site.id)).toEqual([f.scope.siteId]);
});

it("delta 16 §2 · 두 이름을 한 요청으로 보내 회사 저장이 실패하면 NAME_PARTIAL", async () => {
  const f = fixture();
  const updateSite = vi.spyOn(f.db.store, "renameSite");
  const namesAtCompanyWrite: string[] = [];
  const updateCompany = vi.spyOn(f.db.store, "renameOrganization").mockImplementation(async () => {
    namesAtCompanyWrite.push(f.sites[0].name);
    throw Error("QA company write failed");
  });
  const result = await f.write("workspaces", { companyName: "QA 변경 회사", siteName: "QA 변경 사업장" }, "PATCH");
  expect.soft(updateCompany).toHaveBeenCalledExactlyOnceWith(f.scope.organizationId, "QA 변경 회사");
  expect.soft(namesAtCompanyWrite).toEqual(["QA 변경 사업장"]);
  expect.soft(updateSite.mock.calls).toEqual([[f.scope, "QA 변경 사업장"]]);
  expect.soft(f.organizations[0].name).toBe("QA 회사");
  expect.soft(result).toMatchObject({ status: 409, body: {
    code: "NAME_PARTIAL", message: "사업장 이름만 바뀌고 회사 이름은 바꾸지 못했어요. 새로고침해 확인해 주세요.",
  } });
  expect(f.sites[0].name).toBe("QA 변경 사업장");
});
