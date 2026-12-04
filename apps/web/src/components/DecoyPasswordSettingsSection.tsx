// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { EyeOff, KeyRound, Loader2 } from "lucide-react";
import { fetchDecoyPassword, removeDecoyPassword, setDecoyPassword } from "@/lib/authApi";
import { qk } from "@/lib/queryKeys";
import { SettingsSection, settingsInputClass } from "./SettingsSection";

type Step = "idle" | "set" | "remove";

const primary =
  "inline-flex items-center gap-2 rounded-md bg-primary px-3.5 py-1.5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50";
const quiet =
  "inline-flex items-center gap-2 rounded-md border border-border px-3 py-1.5 text-sm transition-colors hover:bg-accent disabled:opacity-50";

const MIN_LENGTH = 8;

/**
 * A second password for when someone makes you open the app. Signing in with
 * it shows your name on an empty library, like a fresh install, and nothing
 * on screen says it is a decoy. Your real password, passkeys and recovery
 * still open the real library. Your password every time, like the
 * authenticator: it decides what that sign-in can reach.
 */
export function DecoyPasswordSettingsSection() {
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: qk.decoyPassword, queryFn: fetchDecoyPassword });
  const [step, setStep] = useState<Step>("idle");
  const [decoy, setDecoy] = useState("");
  const [password, setPassword] = useState("");

  const reset = () => {
    setStep("idle");
    setDecoy("");
    setPassword("");
  };
  const done = () => {
    reset();
    void queryClient.invalidateQueries({ queryKey: qk.decoyPassword });
  };

  const save = useMutation({ mutationFn: () => setDecoyPassword(decoy, password), onSuccess: done });
  const remove = useMutation({ mutationFn: () => removeDecoyPassword(password), onSuccess: done });

  const enabled = data?.enabled ?? false;
  const pending = save.isPending || remove.isPending;
  const error = step === "set" ? save.error : step === "remove" ? remove.error : null;
  const ready = step === "remove" ? password.length > 0 : decoy.length >= MIN_LENGTH && password.length > 0;

  return (
    <SettingsSection
      title="Decoy password"
      description="A second password for when someone makes you open Arc Light. It opens the disguise's working app (a notebook when the disguise is off), with your name on its account menu, and nothing of the library."
    >
      <p
        className={
          enabled
            ? "flex items-center gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3 py-2.5 text-[13px] text-emerald-300/90"
            : "flex items-center gap-2 rounded-lg border border-border bg-secondary/30 px-3 py-2.5 text-[13px] text-muted-foreground"
        }
      >
        {enabled ? <EyeOff className="size-4 shrink-0" /> : <KeyRound className="size-4 shrink-0" />}
        {enabled
          ? "On. Signing in with the decoy opens the disguise's app; no videos, people, folders or other profiles can be reached from it. Decoy sign-ins are marked in Activity."
          : "Not set. Your password is the only way in."}
      </p>

      {step === "idle" && (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setStep("set")} className={enabled ? quiet : primary}>
            <KeyRound className="size-4" />
            {enabled ? "Change decoy password" : "Set a decoy password"}
          </button>
          {enabled && (
            <button
              type="button"
              onClick={() => setStep("remove")}
              className={`${quiet} hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive`}
            >
              Remove
            </button>
          )}
        </div>
      )}

      {step !== "idle" && (
        <form
          className="space-y-3 rounded-lg border border-border bg-card/30 p-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!ready) return;
            if (step === "remove") remove.mutate();
            else save.mutate();
          }}
        >
          {step === "set" && (
            <label className="block space-y-1.5">
              <span className="text-xs font-medium">Decoy password</span>
              <input
                type="password"
                autoComplete="new-password"
                autoFocus
                value={decoy}
                onChange={(e) => setDecoy(e.target.value)}
                className={settingsInputClass}
              />
              <span className="block text-xs text-muted-foreground">
                At least {MIN_LENGTH} characters, and different from your real password.
              </span>
            </label>
          )}
          <label className="block space-y-1.5">
            <span className="text-xs font-medium">Your password</span>
            <input
              type="password"
              autoComplete="current-password"
              autoFocus={step === "remove"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={settingsInputClass}
            />
          </label>
          {error && <p className="text-xs text-destructive">{error.message}</p>}
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={!ready || pending}
              className={step === "remove" ? `${primary} bg-destructive text-white` : primary}
            >
              {pending && <Loader2 className="size-3.5 animate-spin" />}
              {step === "remove" ? "Remove decoy" : "Save"}
            </button>
            <button type="button" onClick={reset} className="px-2 text-xs text-muted-foreground hover:text-foreground">
              Cancel
            </button>
          </div>
        </form>
      )}
    </SettingsSection>
  );
}
