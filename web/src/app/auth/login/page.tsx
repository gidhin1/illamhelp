import { memberAuthConfig } from "@/lib/server/member-auth";
import LoginForm from "./LoginForm";

export default async function LoginPage({
  searchParams
}: { searchParams: Promise<{ signin?: string; next?: string }> }): Promise<JSX.Element> {
  const config = memberAuthConfig();
  const { signin, next } = await searchParams;
  return <LoginForm hosted={Boolean(config)} google={config?.google ?? false} facebook={config?.facebook ?? false}
    reset={config?.reset ?? false}
    initialFailure={signin === "retry" ? "interrupted" : signin === "verify-email" ? "verifyEmail"
      : signin === "email-unavailable" ? "emailUnavailable" : signin === "rate-limited" ? "rateLimited" : null}
    returnTo={next === "/delete-account" ? next : "/jobs/discover"} />;
}
