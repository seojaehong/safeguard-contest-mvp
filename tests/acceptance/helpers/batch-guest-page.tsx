import { renderToStaticMarkup } from "react-dom/server";
import { LaunchShell } from "@/components/LaunchShell";

// Mount the existing guest browser harness inside the production page shell.
document.body.insertAdjacentHTML("afterbegin", renderToStaticMarkup(
  <LaunchShell title="위험성평가표를 처음 만들거나, 쓰던 표를 점검합니다."
    description="업종에 맞는 초안을 보거나, 쓰던 서식(xlsx)을 올려 고칠 칸을 점검받습니다.">
    <div id="root" />
  </LaunchShell>
));
void import("../../helpers/first-time-guest-page");
