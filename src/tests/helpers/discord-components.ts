interface SerializedComponent {
  custom_id?: string;
  label?: string;
  required?: boolean;
  component?: SerializedComponent;
  components?: SerializedComponent[];
}

interface SerializedModal {
  custom_id?: string;
  components: SerializedComponent[];
}

export function componentCustomId(
  component: { toJSON(): unknown } | null | undefined,
): string | undefined {
  return (component?.toJSON() as SerializedComponent | undefined)?.custom_id;
}

export function modalComponents(
  modal: { components: unknown[] },
): SerializedComponent[] {
  return modal.components as SerializedComponent[];
}

export function modalInput(
  modal: { components: unknown[] },
  index: number,
): SerializedComponent | undefined {
  const component = modalComponents(modal)[index];
  return component?.component ?? component?.components?.[0] ?? component;
}
