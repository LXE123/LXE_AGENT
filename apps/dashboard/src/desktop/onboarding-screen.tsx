import type { ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";
import { useUiText } from "../shared/i18n";
import { BrandMark } from "../shared/ui/brand-mark";
import { Button } from "../shared/ui/button";
import { Notice } from "../shared/ui/notice";
import { useCloudAccount, type AccountBridge } from "./use-cloud-account";

export function OnboardingScreen({ desktop, frameClassName, dragRegion, onContinue }: {
  desktop: AccountBridge;
  frameClassName: string;
  dragRegion: ReactNode;
  onContinue: () => void;
}) {
  const { desktop: { onboarding, account } } = useUiText();
  const { busy, error, run, cancel } = useCloudAccount(desktop, { interactiveOnly: true });
  const waiting = busy === "login";
  const signIn = async () => {
    if (await run("login")) onContinue();
  };

  return (
    <main className={`desktop-onboarding ${frameClassName}`} data-lxe-root-state="setup">
      {dragRegion}
      <section className="desktop-onboarding-welcome" aria-labelledby="welcome-title">
        <div className="desktop-onboarding-mark"><BrandMark animated /></div>
        <h1 id="welcome-title">{onboarding.title}</h1>
        <p className="desktop-onboarding-copy" role="status">{waiting ? account.waiting : onboarding.copy}</p>
        <div className="desktop-onboarding-actions">
          <Button size="lg" variant="primary" trailingIcon={waiting ? undefined : ArrowUpRight}
            loading={waiting} onClick={signIn}>
            {account.signIn}
          </Button>
          <Button variant="ghost" onClick={waiting ? cancel : onContinue}>
            {waiting ? account.cancel : onboarding.skip}
          </Button>
        </div>
        {error && <Notice className="desktop-onboarding-error" tone="danger">{error}</Notice>}
      </section>
    </main>
  );
}
