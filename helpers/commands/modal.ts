import {
  ActionRowBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";

export interface TextInputModalField {
  id: string;
  label: string;
  paragraph?: boolean;
  style?: TextInputStyle;
  required?: boolean;
  max?: number;
  placeholder?: string;
  value?: string;
}

export function buildTextInputModal(
  customId: string,
  title: string,
  fields: readonly TextInputModalField[],
): ModalBuilder {
  const modal = new ModalBuilder()
    .setCustomId(customId)
    .setTitle(title.slice(0, 45));

  for (const field of fields.slice(0, 5)) {
    const input = new TextInputBuilder()
      .setCustomId(field.id)
      .setLabel(field.label.slice(0, 45))
      .setStyle(field.style ?? (field.paragraph ? TextInputStyle.Paragraph : TextInputStyle.Short))
      .setMaxLength(field.max ?? 200)
      .setRequired(field.required ?? false)
      .setPlaceholder(field.placeholder ?? "Optional");

    if (field.value) input.setValue(field.value);
    modal.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input));
  }

  return modal;
}
