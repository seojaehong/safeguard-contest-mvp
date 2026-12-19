import { createElement } from "react";
import { createRoot } from "react-dom/client";
import "@/app/globals.css";
import LoginPage from "@/app/login/page";
import AuthCallbackPage from "@/app/auth/callback/page";

createRoot(document.getElementById("root")!).render(createElement(
  location.pathname === "/auth/callback" ? AuthCallbackPage : LoginPage
));
