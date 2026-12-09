"use client";

import { useId, useState } from "react";
import { Input, Label, Select } from "@shoko/ui";
import { frequencies, monthlyPrice, pricing, type FrequencyId } from "../_lib/pricing";

const money = (n: number) => `$${n.toFixed(2)}`;

export function Calculator() {
  const gbId = useId();
  const freqId = useId();
  const [gb, setGb] = useState("2");
  const [frequency, setFrequency] = useState<FrequencyId>("daily");
  const size = Number(gb);
  const valid = gb.trim() !== "" && Number.isFinite(size) && size >= 0;
  const result = monthlyPrice(valid ? size : 0, frequency);

  return (
    <form className="bg-wash p-6 md:p-8" onSubmit={(e) => e.preventDefault()}>
      <div className="grid gap-6 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={gbId}>Extracted text, in GB</Label>
          <Input
            id={gbId}
            type="number"
            inputMode="decimal"
            min="0"
            step="0.1"
            value={gb}
            onChange={(e) => setGb(e.target.value)}
            className="h-10"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={freqId}>Sync frequency</Label>
          <Select
            id={freqId}
            value={frequency}
            onChange={(e) => setFrequency(e.target.value as FrequencyId)}
            className="h-10"
          >
            {frequencies.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label} (${f.rate} per GB)
              </option>
            ))}
          </Select>
        </div>
      </div>
      <div className="mt-8 border-t border-rule pt-6" aria-live="polite">
        {!valid ? (
          <p className="text-muted">Enter a size of zero or more.</p>
        ) : result.free ? (
          <>
            <p className="text-3xl font-semibold tracking-tight">$0 per month</p>
            <p className="mt-2 text-sm text-muted">
              Inside the free tier: up to {pricing.freeMegabytes} MB, synced every 5 minutes.
            </p>
          </>
        ) : (
          <>
            <p className="text-3xl font-semibold tracking-tight">
              {money(result.total)}{" "}
              <span className="text-lg font-normal tracking-normal">per month</span>
            </p>
            <p className="mt-2 text-sm text-muted">
              {size} GB × ${frequencies.find((f) => f.id === frequency)!.rate} ={" "}
              {money(result.usage)}.{" "}
              {result.minimumApplied
                ? `The $${pricing.minimumMonthly} monthly minimum applies.`
                : "Above the minimum."}
            </p>
          </>
        )}
        <p className="mt-4 text-xs text-muted">
          An estimate for a {pricing.daysPerMonth}-day month.{" "}
          {result.free
            ? `Past ${pricing.freeMegabytes} MB you need the paid plan, from $${pricing.minimumMonthly} a month.`
            : `The paid plan has no free part: the $${pricing.minimumMonthly} minimum covers the first GB at daily sync.`}
        </p>
      </div>
    </form>
  );
}
