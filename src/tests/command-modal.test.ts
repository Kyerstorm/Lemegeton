import assert from "node:assert/strict";
import test from "node:test";
import { TextInputStyle } from "discord.js";
import { buildTextInputModal } from "../../helpers/commands/modal.js";

type ModalFieldData = {
  custom_id: string;
  label: string;
  style: TextInputStyle;
  max_length: number;
  required: boolean;
  placeholder?: string;
  value?: string;
};

type ModalData = {
  title: string;
  components: Array<{ components: ModalFieldData[] }>;
};

function modalData(customId: string, title: string, fields: Parameters<typeof buildTextInputModal>[2]): ModalData {
  return buildTextInputModal(customId, title, fields).toJSON() as unknown as ModalData;
}

test("applies Discord modal limits and shared defaults", () => {
  const data = modalData("test:modal", "t".repeat(50), Array.from({ length: 6 }, (_, index) => ({
    id: `field-${index}`,
    label: "l".repeat(50),
  })));

  assert.equal(data.title, "t".repeat(45));
  assert.equal(data.components.length, 5);
  assert.equal(data.components[0]?.components[0]?.label, "l".repeat(45));
  assert.equal(data.components[0]?.components[0]?.style, TextInputStyle.Short);
  assert.equal(data.components[0]?.components[0]?.max_length, 200);
  assert.equal(data.components[0]?.components[0]?.required, false);
  assert.equal(data.components[0]?.components[0]?.placeholder, "Optional");
});

test("preserves field-specific style, validation and prefilled values", () => {
  const data = modalData("test:details", "Details", [{
    id: "details",
    label: "Describe the issue",
    paragraph: true,
    required: true,
    max: 500,
    placeholder: "Add details",
    value: "Existing details",
  }]);
  const field = data.components[0]?.components[0];

  assert.equal(field?.style, TextInputStyle.Paragraph);
  assert.equal(field?.required, true);
  assert.equal(field?.max_length, 500);
  assert.equal(field?.placeholder, "Add details");
  assert.equal(field?.value, "Existing details");
});
