import { ComboboxItem } from "@components/Shadcn/ComboBox/combobox";
import type { IComboBoxOption } from "@components/Shadcn/ComboBox/combo-box-options";

/** One entry of the list: greyed out and unselectable when disabled, its description under the label. */
export const ComboBoxOptionItem = ({ option }: { option: IComboBoxOption }) => (
    <ComboboxItem value={option.value} disabled={option.disabled}>
        {option.description ? (
            <span className="flex flex-col">
                <span>{option.label}</span>
                <span className="text-caption-1 text-text-secondary">{option.description}</span>
            </span>
        ) : (
            option.label
        )}
    </ComboboxItem>
);
