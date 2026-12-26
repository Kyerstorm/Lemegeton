"use client";

import {
  useState,
  type ChangeEvent,
  type FormEvent,
  type RefObject,
} from "react";
import {
  AnimatePresence,
  LayoutGroup,
  motion,
  useReducedMotion,
} from "motion/react";
import { QRCodeSVG } from "qrcode.react";
import { OdometerNumber } from "./SlidingNumber";
import { Particles } from "./Particles";
import { Watcher } from "./Eye-Tracker";
import { TextEffect } from "./TextEffect";
import { TextRoll } from "./TextRoll";
import { TextShimmer } from "./TextShimmer";

export interface TwoFactorStatus {
  enabled: boolean;
  verified: boolean;
  recovery_codes_remaining: number;
  role?: string;
}

export interface TwoFactorEnrollment {
  secret: string;
  otpauth_uri: string;
  expires_in_seconds: number;
}

export type TwoFactorStage = "setup" | "verify" | "recovery";
export type TwoFactorVerificationState = "idle" | "checking" | "verified" | "rejected";
export type TwoFactorMode = "authenticator" | "recovery";

export interface TwoFactorMenuProps {
  status: TwoFactorStatus;
  stage: TwoFactorStage;
  enrollment: TwoFactorEnrollment | null;
  busy: boolean;
  error: string;
  notice: string;
  code: string;
  recoveryCode: string;
  recoveryCodes: string[];
  verificationState: TwoFactorVerificationState;
  mode: TwoFactorMode;
  saved: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  onCodeChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onRecoveryCodeChange: (value: string) => void;
  onRecoverySubmit: (event: FormEvent<HTMLFormElement>) => void;
  onModeChange: (mode: TwoFactorMode) => void;
  onSavedChange: (saved: boolean) => void;
  onContinueSetup: () => void;
  onRetryEnrollment: () => void;
  onCopy: (value: string, label: string) => void;
  onDownloadRecoveryCodes: () => void;
  onFinishRecovery: () => void;
}

const primaryButton =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-[10px] bg-white px-5 py-3 text-sm font-medium text-black transition-[background,opacity,transform] duration-150 hover:bg-neutral-200 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40";
const secondaryButton =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-[10px] border border-white/20 px-4 py-3 text-sm font-medium text-white transition-colors duration-150 hover:border-white/45 hover:bg-white/[0.04] disabled:cursor-not-allowed disabled:opacity-40";

function VerifiedMark() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="size-4 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m5 12 4 4L19 6" />
    </svg>
  );
}

function RejectedMark() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="size-4 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    >
      <path d="m7 7 10 10M17 7 7 17" />
    </svg>
  );
}

function Spinner() {
  return (
    <span
      aria-hidden="true"
      className="size-3 animate-spin rounded-full border border-white/30 border-t-white motion-reduce:animate-none"
    />
  );
}

function StepProgress({ stage }: { stage: TwoFactorStage }) {
  const index = stage === "setup" ? 0 : stage === "verify" ? 1 : 2;
  const labels = ["SETUP", "VERIFY", "RECOVERY"];

  return (
    <div className="mb-12">
      <div className="flex items-center gap-3 text-[10px] font-medium uppercase tracking-[0.2em] text-white/45">
        <span className="text-white">STEP</span>
        <OdometerNumber
          value={index + 1}
          startValue={1}
          duration={240}
          className="text-sm font-semibold text-white"
        />
        <span>/ 03</span>
        <span className="mx-1 h-px flex-1 bg-white/10" />
        <span className="hidden sm:inline">{labels[index]}</span>
      </div>
      <div className="mt-4 flex items-center gap-2" aria-label="Setup progress">
        {labels.map((label, stepIndex) => (
          <div
            key={label}
            className="flex min-w-0 flex-1 items-center gap-2"
            aria-current={index === stepIndex ? "step" : undefined}
          >
            <span
              className={[
                "size-[5px] shrink-0 rounded-full transition-colors duration-200",
                stepIndex <= index ? "bg-white" : "bg-white/20",
              ].join(" ")}
            />
            <span
              className={[
                "truncate text-[9px] tracking-[0.14em] transition-colors duration-200",
                stepIndex === index ? "text-white" : "text-white/35",
              ].join(" ")}
            >
              {label}
            </span>
            {stepIndex < 2 ? (
              <span className="ml-auto h-px min-w-3 flex-1 bg-white/10" />
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * The six input slots are visual only. One real input receives typing,
 * paste, keyboard navigation and browser one-time-code autofill.
 * COSS UI's MIT-licensed Code Entry interaction is adapted locally.
 */
function CodeEntry({
  value,
  onChange,
  state,
  inputRef,
}: {
  value: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  state: TwoFactorVerificationState;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  const reduceMotion = useReducedMotion();
  const [focused, setFocused] = useState(false);

  return (
    <div className="mx-auto mt-8 w-full max-w-[390px]">
      <label htmlFor="admin-authenticator-code" className="sr-only">
        Authenticator code
      </label>
      <AnimatePresence mode="wait" initial={false}>
        {state === "checking" ? (
          <motion.div
            key="checking"
            initial={reduceMotion ? false : { opacity: 0, y: 8, filter: "blur(5px)" }}
            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            exit={{ opacity: 0, y: -5 }}
            transition={{ duration: reduceMotion ? 0 : 0.24 }}
            className="flex min-h-[72px] flex-col items-center justify-center gap-3"
            role="status"
            aria-live="polite"
          >
            <motion.span
              initial={reduceMotion ? false : { letterSpacing: "0.38em", opacity: 0.65 }}
              animate={{ letterSpacing: "0.13em", opacity: 1 }}
              transition={{ duration: reduceMotion ? 0 : 0.35 }}
              className="font-mono text-2xl font-medium tabular-nums text-white"
            >
              <TextRoll duration={0.28}>{value}</TextRoll>
            </motion.span>
            <span className="flex items-center gap-2 text-[10px] uppercase tracking-[0.2em] text-white/55">
              <Spinner />
              <TextRoll duration={0.24}>Checking authenticator</TextRoll>
            </span>
          </motion.div>
        ) : state === "verified" ? (
          <motion.div
            key="verified"
            initial={reduceMotion ? false : { opacity: 0, y: 8, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: reduceMotion ? 0 : 0.24 }}
            className="mx-auto flex min-h-11 w-fit items-center justify-center gap-2 rounded-full border border-white/25 px-5 py-3 text-[11px] font-medium uppercase tracking-[0.18em] text-white"
            role="status"
            aria-live="polite"
          >
            <VerifiedMark />
            <TextShimmer duration={1.4}>Verified</TextShimmer>
          </motion.div>
        ) : state === "rejected" ? (
          <motion.div
            key="rejected"
            initial={reduceMotion ? false : { opacity: 0, x: -7 }}
            animate={
              reduceMotion
                ? { opacity: 1, x: 0 }
                : { opacity: 1, x: [0, -7, 7, -4, 4, 0] }
            }
            transition={{ duration: reduceMotion ? 0 : 0.34 }}
            className="mx-auto flex min-h-11 w-fit items-center justify-center gap-2 rounded-full border border-white/20 px-5 py-3 text-[11px] font-medium uppercase tracking-[0.18em] text-white/65"
            role="status"
            aria-live="polite"
          >
            <RejectedMark />
            <TextRoll duration={0.24}>Not verified</TextRoll>
          </motion.div>
        ) : (
          <motion.div
            key="entry"
            initial={reduceMotion ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            className="relative"
          >
            <LayoutGroup id="admin-mfa-code">
              <div className="grid grid-cols-6 gap-2 sm:gap-3">
                {Array.from({ length: 6 }, (_, index) => (
                  <span
                    key={index}
                    className={[
                      "relative flex h-[68px] min-w-0 items-center justify-center border-b text-2xl font-medium tabular-nums transition-colors sm:h-[76px] sm:text-3xl",
                      value[index] ? "border-white/45 text-white" : "border-white/20 text-white/30",
                    ].join(" ")}
                    aria-hidden="true"
                  >
                    {value[index] || " "}
                    {focused && Math.min(value.length, 5) === index ? (
                      <motion.span
                        layoutId="admin-mfa-caret"
                        className="absolute inset-x-0 -bottom-px h-[2px] bg-white"
                        transition={
                          reduceMotion
                            ? { duration: 0 }
                            : { type: "spring", stiffness: 520, damping: 38 }
                        }
                      />
                    ) : null}
                  </span>
                ))}
              </div>
            </LayoutGroup>
            <input
              ref={inputRef}
              id="admin-authenticator-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              value={value}
              onChange={event => {
                onChange(event);
                setFocused(true);
              }}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              aria-label="Authenticator code"
              aria-describedby="admin-authenticator-hint"
              className="absolute inset-0 z-10 h-full w-full cursor-text opacity-0"
            />
          </motion.div>
        )}
      </AnimatePresence>
      <p
        id="admin-authenticator-hint"
        className="mt-4 text-center text-xs leading-6 text-white/45"
      >
        Enter or paste all six digits. Verification starts automatically.
      </p>
    </div>
  );
}

export function TwoFactorSettings({
  status,
  busy,
  error,
  onDisable,
}: {
  status: TwoFactorStatus;
  busy: boolean;
  error: string;
  onDisable: () => void;
}) {
  return (
    <section className="space-y-4" aria-label="Administrator two-factor settings">
      <div className="flex flex-wrap items-start justify-between gap-5">
        <div className="min-w-0">
          <p className="text-[10px] uppercase tracking-[0.2em] text-muted">
            ACCOUNT SECURITY
          </p>
          <h3 className="mt-2 text-base font-medium text-foreground">
            Two-factor authentication
          </h3>
          <p className="mt-1 text-sm leading-6 text-muted">
            An authenticator is protecting this administrator account.
          </p>
          <p className="mt-3 text-xs text-muted">
            <OdometerNumber
              value={status.recovery_codes_remaining}
              className="font-medium text-foreground"
            />{" "}
            recovery codes remaining
          </p>
        </div>
        <button
          type="button"
          className={secondaryButton}
          disabled={busy}
          onClick={onDisable}
        >
          {busy ? "Disabling…" : "Disable 2FA"}
        </button>
      </div>
      {error ? (
        <p className="text-sm text-white/75" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

export function TwoFactorMenu({
  status,
  stage,
  enrollment,
  busy,
  error,
  notice,
  code,
  recoveryCode,
  recoveryCodes,
  verificationState,
  mode,
  saved,
  inputRef,
  onCodeChange,
  onRecoveryCodeChange,
  onRecoverySubmit,
  onModeChange,
  onSavedChange,
  onContinueSetup,
  onRetryEnrollment,
  onCopy,
  onDownloadRecoveryCodes,
  onFinishRecovery,
}: TwoFactorMenuProps) {
  const reduceMotion = useReducedMotion();
  const stageTitle =
    stage === "setup"
      ? "Secure your account."
      : stage === "verify"
        ? "Verify your authenticator."
        : "Save your recovery codes.";
  const stageDescription =
    stage === "setup"
      ? "Add an authenticator to protect global administration."
      : stage === "verify"
        ? status.enabled
          ? "Enter the current code from your authenticator app."
          : "Enter the six-digit code generated by your authenticator."
        : "Keep these codes somewhere safe. Each one can be used once.";

  return (
    <main
      className="relative isolate min-h-svh overflow-hidden bg-[#090909] text-white"
      aria-label="Administrator two-factor authentication"
    >
      <Particles fullScreen reach={118} force={38} grain="Fine" />
      <div className="relative z-10 mx-auto flex min-h-svh w-full max-w-[1180px] flex-col justify-center px-5 py-10 sm:px-8 md:px-12">
        <div className="mx-auto w-full max-w-[850px]">
          <div className="mb-14 flex items-center justify-between gap-4 text-[10px] font-medium uppercase tracking-[0.24em] text-white/45">
            <div className="flex items-center gap-3">
              <Watcher
                size={36}
                shape="Ball"
                eyes="Dots"
                follow={38}
                bounce={22}
                quiet
                within='[aria-label="Administrator two-factor authentication"]'
              />
              <span className="text-white">LEMEGETON</span>
            </div>
            <span>GLOBAL ADMINISTRATION</span>
          </div>

          <StepProgress stage={stage} />

          <AnimatePresence mode="wait" initial={false}>
            <motion.section
              key={stage + ":" + mode}
              initial={
                reduceMotion
                  ? false
                  : { opacity: 0, y: 14, filter: "blur(8px)" }
              }
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              exit={
                reduceMotion
                  ? { opacity: 0 }
                  : { opacity: 0, y: -10, filter: "blur(6px)" }
              }
              transition={{
                duration: reduceMotion ? 0 : 0.34,
                ease: [0.16, 1, 0.3, 1],
              }}
            >
              <div className="mb-10">
                <h1 className="max-w-[720px] text-[clamp(2.2rem,6vw,4.35rem)] font-semibold leading-[1.03] tracking-[-0.055em]">
                  <TextEffect
                    as="span"
                    per="word"
                    preset="fade-in-blur"
                    speedReveal={1.3}
                    speedSegment={1.2}
                  >
                    {stageTitle}
                  </TextEffect>
                </h1>
                <p className="mt-4 max-w-[620px] text-sm leading-7 text-white/55 sm:text-base">
                  {stageDescription}
                </p>
              </div>

              {stage === "setup" ? (
                enrollment ? (
                  <div className="grid items-center gap-9 border-y border-white/12 py-8 md:grid-cols-[230px_minmax(0,1fr)] md:gap-12">
                    <div className="flex flex-col items-center">
                      <div className="bg-white p-3">
                        <QRCodeSVG
                          value={enrollment.otpauth_uri}
                          size={196}
                          level="M"
                          marginSize={3}
                          bgColor="#ffffff"
                          fgColor="#090909"
                          title="Authenticator enrollment QR code"
                        />
                      </div>
                      <p className="mt-3 text-[9px] uppercase tracking-[0.18em] text-white/45">
                        Scan with your authenticator
                      </p>
                    </div>

                    <div className="min-w-0">
                      <h2 className="text-xl font-medium tracking-tight">
                        Connect an app
                      </h2>
                      <p className="mt-2 max-w-[440px] text-sm leading-6 text-white/55">
                        Scan the QR code with an authenticator app that supports
                        time-based one-time passwords.
                      </p>
                      <p className="mt-5 text-xs uppercase tracking-[0.16em] text-white/40">
                        Manual setup key
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-3">
                        <code className="min-w-0 break-all font-mono text-sm tracking-[0.08em] text-white">
                          {enrollment.secret}
                        </code>
                        <button
                          type="button"
                          className="text-[10px] uppercase tracking-[0.16em] text-white/55 underline decoration-white/25 underline-offset-4 transition-colors hover:text-white"
                          onClick={() => onCopy(enrollment.secret, "Setup key")}
                        >
                          Copy key
                        </button>
                      </div>
                      <p className="mt-4 text-xs leading-5 text-white/40">
                        This setup key expires after{" "}
                        {Math.ceil(enrollment.expires_in_seconds / 60)} minutes.
                        Keep it private.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="border-y border-white/12 py-10" role="status">
                    <div className="flex items-center gap-3 text-sm text-white/60">
                      {busy ? <Spinner /> : null}
                      <TextRoll duration={0.24}>
                        {busy ? "Preparing authenticator setup" : "Setup is not available yet"}
                      </TextRoll>
                    </div>
                    {error ? (
                      <div className="mt-5 flex flex-wrap items-center gap-4">
                        <p className="text-sm text-white/70" role="alert">{error}</p>
                        <button
                          type="button"
                          className={secondaryButton}
                          disabled={busy}
                          onClick={onRetryEnrollment}
                        >
                          Try again
                        </button>
                      </div>
                    ) : null}
                  </div>
                )
              ) : null}

              {stage === "verify" ? (
                <div className="max-w-[620px]">
                  {mode === "authenticator" ? (
                    <>
                      <p className="text-xs uppercase tracking-[0.17em] text-white/45">
                        Six-digit authenticator code
                      </p>
                      <CodeEntry
                        value={code}
                        onChange={onCodeChange}
                        state={verificationState}
                        inputRef={inputRef}
                      />
                    </>
                  ) : (
                    <form
                      className="mt-7 max-w-[430px] space-y-4"
                      onSubmit={onRecoverySubmit}
                    >
                      <label
                        htmlFor="admin-recovery-code"
                        className="block text-xs uppercase tracking-[0.17em] text-white/45"
                      >
                        Unused recovery code
                      </label>
                      {verificationState === "checking" ||
                      verificationState === "verified" ||
                      verificationState === "rejected" ? (
                        <div className="flex min-h-14 items-center">
                          {verificationState === "checking" ? (
                            <span
                              className="flex items-center gap-3 text-sm text-white/70"
                              role="status"
                            >
                              <Spinner />
                              <TextRoll duration={0.24}>Validating recovery code</TextRoll>
                            </span>
                          ) : verificationState === "verified" ? (
                            <span className="flex items-center gap-2 text-sm" role="status">
                              <VerifiedMark />
                              <TextShimmer>Verified</TextShimmer>
                            </span>
                          ) : (
                            <span className="flex items-center gap-2 text-sm text-white/60" role="status">
                              <RejectedMark />
                              <TextRoll>Not verified</TextRoll>
                            </span>
                          )}
                        </div>
                      ) : (
                        <input
                          id="admin-recovery-code"
                          value={recoveryCode}
                          onChange={event => onRecoveryCodeChange(event.target.value)}
                          autoComplete="off"
                          spellCheck={false}
                          placeholder="xxxx-xxxx-xxxx-xxxx"
                          className="min-h-14 w-full border-b border-white/25 bg-transparent px-1 font-mono text-sm tracking-[0.08em] text-white outline-none transition-colors placeholder:text-white/25 focus:border-white"
                          required
                        />
                      )}
                      <button
                        type="submit"
                        className={primaryButton}
                        disabled={busy || !recoveryCode.trim()}
                      >
                        {busy ? "Checking…" : "Verify recovery code"}
                      </button>
                    </form>
                  )}

                  {status.enabled ? (
                    <div className="mt-9 flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-white/12 pt-5">
                      <span className="text-xs text-white/40">Can't access your authenticator?</span>
                      <button
                        type="button"
                        className="text-xs text-white/75 underline decoration-white/25 underline-offset-4 transition-colors hover:text-white"
                        onClick={() => onModeChange(mode === "authenticator" ? "recovery" : "authenticator")}
                      >
                        {mode === "authenticator" ? "Use a recovery code" : "Use authenticator instead"}
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {stage === "recovery" ? (
                <div className="max-w-[720px]">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="text-sm text-white/55">
                      These codes are shown once. Store them somewhere private.
                    </p>
                    <span className="text-[10px] uppercase tracking-[0.16em] text-white/40">
                      {recoveryCodes.length} one-time codes
                    </span>
                  </div>
                  <div className="mt-6 grid gap-x-10 sm:grid-cols-2">
                    {recoveryCodes.map((item, index) => (
                      <div
                        key={item}
                        className="flex items-center justify-between gap-4 border-b border-white/12 py-3"
                      >
                        <span className="w-5 shrink-0 text-[10px] tabular-nums text-white/30">
                          {String(index + 1).padStart(2, "0")}
                        </span>
                        <code className="min-w-0 flex-1 font-mono text-sm tracking-[0.06em] text-white">
                          {item}
                        </code>
                        <button
                          type="button"
                          className="text-[9px] uppercase tracking-[0.12em] text-white/40 hover:text-white"
                          onClick={() => onCopy(item, "Recovery code")}
                          aria-label={"Copy recovery code " + (index + 1)}
                        >
                          Copy
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="mt-6 flex flex-wrap gap-3">
                    <button
                      type="button"
                      className={secondaryButton}
                      onClick={() => onCopy(recoveryCodes.join("\n"), "Recovery codes")}
                    >
                      Copy all
                    </button>
                    <button
                      type="button"
                      className={secondaryButton}
                      onClick={onDownloadRecoveryCodes}
                    >
                      Download .txt
                    </button>
                  </div>

                  <label className="mt-8 flex cursor-pointer items-start gap-3 text-sm leading-6 text-white/65">
                    <input
                      type="checkbox"
                      checked={saved}
                      onChange={event => onSavedChange(event.target.checked)}
                      className="mt-1 size-4 accent-white"
                    />
                    <span>I have stored these recovery codes somewhere safe.</span>
                  </label>
                  <button
                    type="button"
                    className={primaryButton + " mt-5"}
                    disabled={!saved || busy}
                    onClick={onFinishRecovery}
                  >
                    Continue to administration
                  </button>
                </div>
              ) : null}

              {error ? (
                <p
                  className="mt-6 max-w-[620px] text-sm leading-6 text-white/75"
                  role="alert"
                  aria-live="assertive"
                >
                  {error}
                </p>
              ) : null}
              {notice ? (
                <p className="mt-4 text-xs text-white/55" role="status" aria-live="polite">
                  {notice}
                </p>
              ) : null}
            </motion.section>
          </AnimatePresence>

          {stage === "setup" && enrollment ? (
            <div className="mt-8 flex flex-wrap items-center gap-4 border-t border-white/12 pt-6">
              <button
                type="button"
                className={primaryButton}
                onClick={onContinueSetup}
              >
                Continue to verification
              </button>
              <span className="text-xs text-white/35">
                You will confirm the authenticator before recovery codes are created.
              </span>
            </div>
          ) : null}

          <div className="mt-14 flex items-center justify-between gap-4 text-[9px] uppercase tracking-[0.16em] text-white/30">
            <span>Private administrator access</span>
            <span>Verification is checked by the server</span>
          </div>
        </div>
      </div>
    </main>
  );
}
