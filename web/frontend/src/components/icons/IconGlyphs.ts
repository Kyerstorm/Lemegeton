import type { ComponentType } from "react";
import { OverviewIcon, CommandsIcon, AtlasIcon, ExtensionsIcon, AuditIcon, DiagnosticsIcon, LogsIcon, IntegrationsIcon, DatabaseIcon, ArchiveIcon, SettingsIcon } from "@/components/icons/dashboard";
import { RefreshIcon, RetryIcon, SaveIcon, ResetIcon, UploadIcon, CopyIcon, CloseIcon, ArrowUpRightIcon, ExternalLinkIcon } from "@/components/icons/actions";
import { MenuIcon, HomeIcon, ChevronRightIcon, ChevronDownIcon, SearchIcon } from "@/components/icons/navigation";
import { ShieldCheckIcon, ShieldIcon, LockIcon } from "@/components/icons/security";
import { CheckIcon, CheckCircleIcon, AlertCircleIcon, ActivityIcon } from "@/components/icons/status";
import { ImageIcon, PaletteIcon, RoleIcon, ChannelIcon, ServerIcon, SparklesIcon } from "@/components/icons/media";
import type { IconName } from "@/components/icons/IconRegistry";

export const ICON_GLYPHS: Record<IconName, ComponentType> = {
  "overview": OverviewIcon,
  "archive": ArchiveIcon,
  "settings": SettingsIcon,
  "commands": CommandsIcon,
  "atlas": AtlasIcon,
  "extensions": ExtensionsIcon,
  "audit": AuditIcon,
  "diagnostics": DiagnosticsIcon,
  "logs": LogsIcon,
  "integrations": IntegrationsIcon,
  "database": DatabaseIcon,
  "refresh": RefreshIcon,
  "retry": RetryIcon,
  "save": SaveIcon,
  "reset": ResetIcon,
  "upload": UploadIcon,
  "copy": CopyIcon,
  "close": CloseIcon,
  "arrow-up-right": ArrowUpRightIcon,
  "external-link": ExternalLinkIcon,
  "menu": MenuIcon,
  "home": HomeIcon,
  "chevron-right": ChevronRightIcon,
  "chevron-down": ChevronDownIcon,
  "search": SearchIcon,
  "shield-check": ShieldCheckIcon,
  "shield": ShieldIcon,
  "lock": LockIcon,
  "check": CheckIcon,
  "check-circle": CheckCircleIcon,
  "alert-circle": AlertCircleIcon,
  "activity": ActivityIcon,
  "image": ImageIcon,
  "palette": PaletteIcon,
  "role": RoleIcon,
  "channel": ChannelIcon,
  "server": ServerIcon,
  "sparkles": SparklesIcon,
};
