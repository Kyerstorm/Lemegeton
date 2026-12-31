"use client";

import { PickerMarkup } from "@/components/features/customroles/PickerMarkup";
import { PICKER_STYLES } from "@/components/features/customroles/PickerStyles";
import { useRoleStudio } from "@/hooks/role-studio";

export function RoleStudio() {
  const root = useRoleStudio();

  return <>
    <style dangerouslySetInnerHTML={{ __html: PICKER_STYLES }} />
    <div ref={root}><PickerMarkup /></div>
  </>;
}
