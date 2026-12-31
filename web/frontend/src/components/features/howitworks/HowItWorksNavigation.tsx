"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { BrandMark } from "@/components/brand/BrandMark";
import { Icon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { useReducedMotion } from "@/hooks/ui";

const links = [
  { label: "How it works", href: "/how-it-works", current: true },
  { label: "System status", href: "/status" },
  { label: "GitHub", href: "/github", external: true },
];

export function HowItWorksNavigation() {
  const [open, setOpen] = useState(false);
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return (
    <header className="sticky top-0 z-[120] flex min-h-[76px] items-center justify-between gap-6 border-b border-white/[0.07] bg-[rgba(5,5,5,.82)] px-[clamp(20px,5vw,72px)] backdrop-blur-[18px] [-webkit-backdrop-filter:blur(18px)] max-[700px]:min-h-[66px] max-[700px]:gap-3 max-[700px]:px-[17px]">
      <a className="inline-flex min-w-max items-center gap-[11px] text-inherit no-underline [&>span:last-child]:grid [&>span:last-child]:gap-[3px] [&_strong]:text-[10px] [&_strong]:font-extrabold [&_strong]:tracking-[.2em] [&_small]:font-mono [&_small]:text-[8px] [&_small]:tracking-[.12em] [&_small]:text-[#777] max-[700px]:[&_strong]:text-[9px] max-[700px]:[&_small]:text-[7px]" href="/login" aria-label="Lemegeton dashboard sign-in">
        <BrandMark size={32} />
        <span><strong>LEMEGETON</strong><small>COMMUNITY SYSTEMS</small></span>
      </a>
      <nav className="flex items-center justify-center gap-[clamp(16px,3vw,36px)] max-[700px]:hidden" aria-label="Main navigation">
        {links.map((link) => (
          <a key={link.href} className={cn("inline-flex min-h-11 items-center gap-[5px] text-[11px] text-[#919191] no-underline transition-colors duration-[180ms] hover:text-white", link.current && "text-white")} href={link.href}
            target={link.external ? "_blank" : undefined} rel={link.external ? "noreferrer" : undefined}>
            {link.label}{link.external ? <Icon name="arrow-up-right" size={12} /> : null}
          </a>
        ))}
      </nav>
      <a className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg border border-[#454545] bg-[#f2f2f2] px-[14px] text-[11px] font-semibold text-[#111] no-underline transition-[background-color,transform] duration-200 hover:-translate-y-px hover:bg-white max-[700px]:hidden" href="/login">Dashboard <Icon name="arrow-up-right" size={13} /></a>
      <button className="hidden h-[42px] w-[42px] place-items-center rounded-[9px] border border-[#383838] bg-[#101010] text-[#eee] cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-white focus-visible:outline-offset-3 max-[700px]:grid" type="button" aria-label={open ? "Close navigation" : "Open navigation"}
        aria-expanded={open} aria-controls="hiw-mobile-menu" onClick={() => setOpen((value) => !value)}>
        <Icon name={open ? "close" : "menu"} size={20} />
      </button>
      <AnimatePresence>
        {open ? (
          <motion.nav id="hiw-mobile-menu" className="absolute left-0 right-0 top-[calc(100%+1px)] flex min-h-[calc(100svh-66px)] flex-col border-b border-[#343434] bg-[rgba(5,5,5,.98)] px-[22px] pb-7 pt-[22px] backdrop-blur-[20px]" aria-label="Mobile navigation"
            initial={reducedMotion ? false : { opacity: 0, clipPath: "inset(0 0 100% 0)" }}
            animate={{ opacity: 1, clipPath: "inset(0 0 0% 0)" }}
            exit={reducedMotion ? undefined : { opacity: 0, clipPath: "inset(0 0 100% 0)" }}
            transition={{ duration: reducedMotion ? 0 : 0.42, ease: [0.2, 0.8, 0.2, 1] }}>
            <div className="flex items-center justify-between gap-[15px] border-b border-[#292929] pb-[19px] font-mono text-[8px] tracking-[.12em] text-[#777]"><span>LEMEGETON / NAVIGATION</span><button className="grid h-10 w-10 place-items-center rounded-lg border border-[#414141] bg-[#111] text-[#ddd] focus-visible:outline focus-visible:outline-2 focus-visible:outline-white focus-visible:outline-offset-3" type="button" onClick={() => setOpen(false)} aria-label="Close navigation"><Icon name="close" size={19} /></button></div>
            {links.map((link, index) => (
              <motion.a className="flex min-h-[82px] items-center justify-between border-b border-[#282828] text-[clamp(25px,7vw,37px)] font-medium tracking-[-.055em] text-[#e7e7e7] no-underline" key={link.href} href={link.href} target={link.external ? "_blank" : undefined}
                rel={link.external ? "noreferrer" : undefined} onClick={() => setOpen(false)}
                initial={reducedMotion ? false : { opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }}
                transition={{ delay: reducedMotion ? 0 : index * 0.07, duration: reducedMotion ? 0 : 0.42 }}>
                <span>{link.label}</span><Icon name="arrow-up-right" size={18} />
              </motion.a>
            ))}
            <a className="mt-auto flex min-h-12 items-center justify-center gap-[9px] rounded-lg border border-[#eee] bg-[#eee] text-[11px] font-semibold text-[#111] no-underline" href="/login" onClick={() => setOpen(false)}>Open dashboard <Icon name="arrow-up-right" size={15} /></a>
          </motion.nav>
        ) : null}
      </AnimatePresence>
    </header>
  );
}
