"use client";

import type { Dispatch, SetStateAction } from "react";
import { create } from "zustand";
import type { Toast } from "@/types/dashboard";

interface DashboardToastState {
  toasts: Toast[];
  setToasts: Dispatch<SetStateAction<Toast[]>>;
}

export const useDashboardToastStore = create<DashboardToastState>()(set => ({
  toasts: [],
  setToasts: update => set(state => ({
    toasts: typeof update === "function" ? update(state.toasts) : update,
  })),
}));
