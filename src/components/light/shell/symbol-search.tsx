"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { SYMBOL_COMMAND_PATTERN, symbolHref } from "@/lib/terminal/nav";

/** Ô "Tìm mã": gõ 3–4 chữ cái rồi Enter để mở trang chi tiết mã. */
export function SymbolSearch() {
  const router = useRouter();
  const [value, setValue] = useState("");
  const symbol = value.trim().toUpperCase();
  const valid = SYMBOL_COMMAND_PATTERN.test(symbol);

  return (
    <form
      role="search"
      className="lt-search"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        router.push(symbolHref(symbol));
        setValue("");
      }}
    >
      <label htmlFor="lt-symbol-search" className="lt-skip">
        Tìm mã cổ phiếu
      </label>
      <input
        id="lt-symbol-search"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Tìm mã…"
        maxLength={4}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={value.length > 0 && !valid ? true : undefined}
      />
    </form>
  );
}
