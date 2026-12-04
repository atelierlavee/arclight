// Copyright 2026 atelierlavee
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

type Op = "+" | "−" | "×" | "÷";

const apply = (a: number, b: number, op: Op) =>
  op === "+" ? a + b : op === "−" ? a - b : op === "×" ? a * b : b === 0 ? NaN : a / b;

/** Up to twelve significant digits, the way a calculator display rounds. */
const show = (value: number) =>
  Number.isNaN(value) || !Number.isFinite(value) ? "Error" : String(Number.parseFloat(value.toPrecision(12)));

/** A working four-function calculator, keyboard included. */
export function CalculatorCover() {
  const [display, setDisplay] = useState("0");
  const [stored, setStored] = useState<number | null>(null);
  const [op, setOp] = useState<Op | null>(null);
  const [fresh, setFresh] = useState(true);

  const digit = (d: string) => {
    if (fresh || display === "0" || display === "Error") setDisplay(d === "." ? "0." : d);
    else if (!(d === "." && display.includes(".")) && display.length < 14) setDisplay(display + d);
    setFresh(false);
  };
  const operator = (next: Op) => {
    const value = Number(display);
    if (stored !== null && op && !fresh) {
      const result = apply(stored, value, op);
      setDisplay(show(result));
      setStored(result);
    } else setStored(value);
    setOp(next);
    setFresh(true);
  };
  const equals = () => {
    if (stored === null || !op) return;
    setDisplay(show(apply(stored, Number(display), op)));
    setStored(null);
    setOp(null);
    setFresh(true);
  };
  const clear = () => {
    setDisplay("0");
    setStored(null);
    setOp(null);
    setFresh(true);
  };
  const percent = () => setDisplay(show(Number(display) / 100));
  const negate = () => setDisplay(show(-Number(display)));

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const { key } = event;
      if (/^[0-9.]$/.test(key)) digit(key);
      else if (key === "+") operator("+");
      else if (key === "-") operator("−");
      else if (key === "*") operator("×");
      else if (key === "/") operator("÷");
      else if (key === "Enter" || key === "=") equals();
      else if (key === "Escape" || key === "Backspace") clear();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const keys: { label: string; run: () => void; tone?: "op" | "fn"; wide?: boolean }[] = [
    { label: "AC", run: clear, tone: "fn" },
    { label: "±", run: negate, tone: "fn" },
    { label: "%", run: percent, tone: "fn" },
    { label: "÷", run: () => operator("÷"), tone: "op" },
    ...["7", "8", "9"].map((d) => ({ label: d, run: () => digit(d) })),
    { label: "×", run: () => operator("×"), tone: "op" as const },
    ...["4", "5", "6"].map((d) => ({ label: d, run: () => digit(d) })),
    { label: "−", run: () => operator("−"), tone: "op" as const },
    ...["1", "2", "3"].map((d) => ({ label: d, run: () => digit(d) })),
    { label: "+", run: () => operator("+"), tone: "op" as const },
    { label: "0", run: () => digit("0"), wide: true },
    { label: ".", run: () => digit(".") },
    { label: "=", run: equals, tone: "op" },
  ];

  return (
    <div className="flex flex-1 items-center justify-center p-4">
      <div className="w-full max-w-xs rounded-3xl bg-zinc-900 p-4 shadow-xl">
        <output className="block truncate px-2 pb-4 pt-8 text-right text-5xl font-light tabular-nums text-white" aria-live="polite">
          {display}
        </output>
        <div className="grid grid-cols-4 gap-2.5">
          {keys.map((key) => (
            <button
              key={key.label}
              type="button"
              onClick={key.run}
              className={cn(
                "flex h-16 items-center justify-center rounded-full text-2xl transition-[filter] active:brightness-125",
                key.wide && "col-span-2 justify-start pl-6",
                key.tone === "op"
                  ? cn("bg-orange-500 text-white", op === key.label && fresh && "bg-white text-orange-500")
                  : key.tone === "fn"
                    ? "bg-zinc-400 text-black"
                    : "bg-zinc-700 text-white",
              )}
            >
              {key.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
