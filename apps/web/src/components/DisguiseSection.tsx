// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { DISGUISES, REAL, disguiseFor, saveDisguise, useDisguise, type DisguiseId } from "@/lib/disguise";
import { useIsOwner } from "@/lib/profile";
import { cn } from "@/lib/utils";
import { SettingsSection, settingsInputClass } from "./SettingsSection";

/**
 * Disguise: what the browser tab calls the app, with a matching icon; what
 * the sign-in and lock screens look like; and which working app the decoy
 * password and the panic key open. One setting for the account, on every
 * device, so the owner's to change.
 */
export function DisguiseSection() {
  const isOwner = useIsOwner();
  const disguise = useDisguise();
  const [custom, setCustom] = useState(disguise.id === "custom" ? disguise.name : "");
  const save = useMutation({ mutationFn: saveDisguise });
  if (!isOwner) return null;

  const choose = (id: DisguiseId) => {
    if (id === "custom" && !custom.trim()) return;
    save.mutate(disguiseFor(id, custom));
  };
  const options: { id: DisguiseId; name: string; icon: string }[] = [{ id: "none", name: REAL.name, icon: REAL.icon }, ...DISGUISES];

  return (
    <SettingsSection
      title="Disguise"
      description="What the browser tab, its icon, and the sign-in and lock screens call this app, on every device. The decoy password and the panic key open a working app of this kind (a notebook when it's off)."
    >
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6" role="radiogroup" aria-label="Disguise">
        {options.map((option) => {
          const active = option.id === disguise.id;
          return (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={save.isPending}
              onClick={() => choose(option.id)}
              className={cn(
                "flex flex-col items-center gap-2 rounded-lg border px-2 py-3 text-xs font-medium transition-colors disabled:opacity-60",
                active ? "border-primary bg-primary/10 text-primary" : "border-border hover:bg-accent/50",
              )}
            >
              <img src={option.icon} alt="" className="size-8" />
              {option.id === "none" ? "Off" : option.name}
            </button>
          );
        })}
      </div>

      <form
        className="space-y-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          choose("custom");
        }}
      >
        <span className="block text-xs text-muted-foreground">Or any name</span>
        <div className="flex gap-2">
          <input
            value={custom}
            maxLength={40}
            onChange={(event) => setCustom(event.target.value)}
            placeholder="e.g. Budget 2027"
            aria-label="Custom disguise name"
            className={cn(settingsInputClass, disguise.id === "custom" && "border-primary/60")}
          />
          <button
            type="submit"
            disabled={!custom.trim() || save.isPending}
            className="shrink-0 rounded-md bg-secondary px-3 text-sm transition-colors hover:bg-accent disabled:opacity-50"
          >
            Use
          </button>
        </div>
      </form>

      {disguise.id !== "none" && (
        <p className="text-xs text-muted-foreground">
          The panic key opens the {disguise.name} app; hold its icon (top left) for three seconds to get back to the lock screen.
          Your browser's history keeps the name a page had when you visited it.
        </p>
      )}
      {save.error && <p className="text-xs text-destructive">{save.error.message}</p>}
    </SettingsSection>
  );
}
